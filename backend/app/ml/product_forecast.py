"""Per-product unit forecasts.

One *global* XGBoost model learns from every product of the business at once (slow sellers borrow patterns
from busy ones), predicting units sold per product per day. It is a *direct* multi-horizon model: each row is
(product, forecast origin, lead time h), described only by what is known at the origin, so it needs no
recursion and never sees future sales.

Features (all relative to the product's own recent level, so one model fits products of any size):
    h, log level (28-day mean units), 7-day mean / level, same-weekday 4-week mean / level,
    last same-weekday value / level, 28-day std / level, share of zero-sale open days,
    and the calendar of the target date (weekday, month, Malaysian holidays and festivals).
Target: units / level. Rows are weighted by level, so busy products matter more in absolute units.

Honesty rules, decided per product on a validation window that precedes an untouched test window:
    model          the global model beats the weekday rule (4-week same-weekday average) -> its forecast + range
    weekday        the weekday rule is at least as accurate -> the rule's forecast + range
    unpredictable  even the better of the two is off by more than UNPREDICTABLE_WAPE -> no forecast
    share          rare or recently added sellers -> top-down estimate: the business forecast (RM) times the
                   product's usual units per RM on that weekday (last 8 weeks); no range, labelled rough
    too_new        under 4 weeks of history -> no forecast
    inactive       nothing sold in the last 4 weeks -> no forecast
"""

from __future__ import annotations

import math
import warnings
from dataclasses import dataclass, field
from typing import Callable

import numpy as np
import pandas as pd
import xgboost as xgb

from app.data.preprocess import daily_product_sales
from app.ml.features import BASIC_CALENDAR, MY_CALENDAR, build_exog
from app.ml.intervals import EmpiricalIntervals
from app.ml.metrics import interval_coverage, wape

HORIZON = 14
MIN_DAYS = 120              # business history needed before product forecasts are trained
LEVEL_DAYS = 28
SHARE_DAYS = 56             # window for the top-down weekday ratios
MIN_PRODUCT_DAYS = 28       # product history below this -> too_new
FULL_PRODUCT_DAYS = 56      # product history below this -> share (top-down) instead of the model
RARE_ZERO_SHARE = 0.5       # sold on fewer than half of open days -> share
RARE_LEVEL = 1.0            # under one unit a day on average -> share
TRAIN_ORIGIN_DAYS = 730     # most recent origins used for training rows
TRAIN_STRIDE = 2            # every 2nd origin for training rows (eval windows use every origin)
COVERAGE = 0.8
UNPREDICTABLE_WAPE = 0.6    # typical daily error above 60% -> too irregular to forecast
BUCKETS = ((1, 7), (8, 14))
CAL_COLS = ["day_of_week", "is_weekend", "month"] + MY_CALENDAR
FEATURES = ["h", "log_level", "r_mean7", "r_dow4", "r_dow8", "r_last_dow", "r_std28", "zero_share28"] + CAL_COLS

XGB_PARAMS = dict(n_estimators=300, learning_rate=0.05, max_depth=5, subsample=0.8, colsample_bytree=0.8,
                  min_child_weight=5, reg_lambda=1.0, objective="reg:squarederror", tree_method="hist",
                  n_jobs=4, random_state=0)

assert set(CAL_COLS) <= set(BASIC_CALENDAR + MY_CALENDAR)


class NotEnoughHistory(ValueError):
    pass


# ----------------------------------------------------------------------------------------------- data shaping
def wide_units(df: pd.DataFrame) -> pd.DataFrame:
    """Dates x products of units sold: 0 on open days without a sale, NaN on closed days and before a
    product was first sold."""
    long = daily_product_sales(df)
    q = long.pivot(index="date", columns="product_id", values="quantity").sort_index()
    q = q.reindex(pd.date_range(q.index.min(), q.index.max(), freq="D"))
    first = pd.to_datetime(df.groupby("product_id")["date"].min())
    for pid, d in first.items():
        if pid in q:
            q.loc[q.index < d, pid] = np.nan
    return q.astype(float)


@dataclass
class _Stats:
    """Per-date, per-product statistics *as of* that date (inclusive), plus the target-date calendar."""
    q: np.ndarray        # T x P
    level: np.ndarray    # 28-day mean
    mean7: np.ndarray
    std28: np.ndarray
    zero28: np.ndarray
    dow4: np.ndarray     # mean of this date and the 3 same weekdays before it
    dow8: np.ndarray     # same over 8 weeks
    cal: np.ndarray      # (T + HORIZON) x C


def _stats(q: pd.DataFrame) -> _Stats:
    zeros = (q == 0).astype(float).where(q.notna())
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", category=RuntimeWarning)
        lags = np.stack([q.shift(7 * i).to_numpy() for i in range(8)])
        dow4 = np.nanmean(lags[:4], axis=0)
        dow8 = np.nanmean(lags, axis=0)
    future = pd.date_range(q.index.min(), q.index.max() + pd.Timedelta(days=HORIZON), freq="D")
    cal = build_exog(future)[CAL_COLS].to_numpy(dtype=float)
    return _Stats(
        q=q.to_numpy(),
        level=q.rolling(LEVEL_DAYS, min_periods=7).mean().to_numpy(),
        mean7=q.rolling(7, min_periods=3).mean().to_numpy(),
        std28=q.rolling(LEVEL_DAYS, min_periods=7).std().to_numpy(),
        zero28=zeros.rolling(LEVEL_DAYS, min_periods=7).mean().to_numpy(),
        dow4=dow4,
        dow8=dow8,
        cal=cal,
    )


def _rows(s: _Stats, origins: np.ndarray, horizon: int = HORIZON) -> dict[str, np.ndarray]:
    """Design rows for every (origin, h, product); flattened in that order."""
    T, P = s.q.shape
    o = origins[:, None, None]                         # n x 1 x 1
    h = np.arange(1, horizon + 1)[None, :, None]       # 1 x H x 1
    d = o + h                                          # target position
    src = (d - 7 * np.ceil(h / 7).astype(int))[..., 0]  # latest same weekday at or before the origin (n x H)
    d2 = d[..., 0]
    shape = (len(origins), horizon, P)

    level = np.broadcast_to(s.level[origins][:, None, :], shape)
    with np.errstate(divide="ignore", invalid="ignore"):
        safe = np.where(level > 0, level, np.nan)
        feats = {
            "h": np.broadcast_to(h, shape).astype(float),
            "log_level": np.log1p(level),
            "r_mean7": np.broadcast_to(s.mean7[origins][:, None, :], shape) / safe,
            "r_dow4": s.dow4[src] / safe,
            "r_dow8": s.dow8[src] / safe,
            "r_last_dow": s.q[src] / safe,
            "r_std28": np.broadcast_to(s.std28[origins][:, None, :], shape) / safe,
            "zero_share28": np.broadcast_to(s.zero28[origins][:, None, :], shape),
        }
    cal = s.cal[d2]                                    # n x H x C
    for j, c in enumerate(CAL_COLS):
        feats[c] = np.broadcast_to(cal[..., j][..., None], shape)

    y = np.where((d2 < T)[..., None], s.q[np.minimum(d2, T - 1)], np.nan)
    baseline = np.where(np.isnan(s.dow4[src]), level, s.dow4[src])
    out = {k: np.ascontiguousarray(v, dtype=float).reshape(-1) for k, v in feats.items()}
    out.update(
        y=np.ascontiguousarray(y, dtype=float).reshape(-1),
        level=np.ascontiguousarray(level, dtype=float).reshape(-1),
        baseline=np.ascontiguousarray(baseline, dtype=float).reshape(-1),
        product=np.broadcast_to(np.arange(P)[None, None, :], shape).reshape(-1),
        origin=np.broadcast_to(o, shape).reshape(-1),
        target=np.broadcast_to(d, shape).reshape(-1),
        hh=np.broadcast_to(h, shape).reshape(-1),
    )
    return out


def _take(r: dict[str, np.ndarray], mask: np.ndarray) -> dict[str, np.ndarray]:
    return {k: v[mask] for k, v in r.items()}


def _X(r: dict[str, np.ndarray]) -> np.ndarray:
    return np.column_stack([r[c] for c in FEATURES])


def _fit(r: dict[str, np.ndarray]) -> xgb.XGBRegressor:
    ok = ~np.isnan(r["y"]) & (np.nan_to_num(r["level"]) > 0)
    m = xgb.XGBRegressor(**XGB_PARAMS)
    m.fit(_X(r)[ok], r["y"][ok] / r["level"][ok], sample_weight=r["level"][ok])
    return m


def _predict(m: xgb.XGBRegressor, r: dict[str, np.ndarray]) -> np.ndarray:
    pred = m.predict(_X(r)).astype(float) * r["level"]
    pred = np.where(r["level"] > 0, pred, 0.0)
    return np.clip(np.nan_to_num(pred, nan=0.0), 0, None)


# ------------------------------------------------------------------------------------------------ the model
@dataclass
class ProductForecaster:
    """Fitted product model plus everything needed to forecast from the end of the training data."""
    products: list[str]
    status: dict[str, str]
    model: xgb.XGBRegressor | None = None
    history: pd.DataFrame | None = None            # last ~2 months of wide units (enough for every feature)
    intervals: dict[str, dict] = field(default_factory=dict)
    share_ratio: dict[str, list[float]] = field(default_factory=dict)   # units per RM, Mon..Sun
    raw_history: pd.DataFrame | None = None        # same window before unusual days were left out (for display)
    name: str = "products_xgboost"

    @property
    def data_end(self) -> pd.Timestamp:
        return self.history.index.max()

    def predict(self, horizon: int, business_forecast: pd.Series | None = None) -> dict[str, pd.DataFrame]:
        """{product_id: DataFrame(date, h, yhat[, lower, upper])} for products that get a forecast."""
        if not 1 <= horizon <= HORIZON:
            raise ValueError(f"horizon must be between 1 and {HORIZON}")
        future = pd.date_range(self.data_end + pd.Timedelta(days=1), periods=horizon, freq="D")
        out: dict[str, pd.DataFrame] = {}
        if any(self.status[p] in ("model", "weekday") for p in self.products):
            s = _stats(self.history)
            r = _rows(s, np.array([len(self.history) - 1]), horizon)
            shape = (horizon, len(self.products))
            pred = _predict(self.model, r).reshape(shape) if self.model is not None else None
            rule = np.nan_to_num(r["baseline"], nan=0.0).reshape(shape)
            for j, pid in enumerate(self.products):
                if self.status[pid] not in ("model", "weekday"):
                    continue
                vals = pred[:, j] if self.status[pid] == "model" else rule[:, j]
                f = pd.DataFrame({"date": future, "h": range(1, horizon + 1), "yhat": vals})
                iv = EmpiricalIntervals.from_dict(self.intervals[pid])
                out[pid] = pd.concat([f, iv.apply(f["yhat"], f["h"])], axis=1)
        if business_forecast is not None:
            biz = business_forecast.reindex(future)
            for pid in self.products:
                if self.status[pid] != "share":
                    continue
                ratio = np.array([self.share_ratio[pid][d.day_of_week] for d in future])
                out[pid] = pd.DataFrame({"date": future, "h": range(1, horizon + 1),
                                         "yhat": np.clip(biz.to_numpy() * ratio, 0, None)})
        return out


def _intervals(val: dict[str, np.ndarray], pred: np.ndarray, j: int) -> dict:
    """80% range for one product from its own validation errors (raises ValueError if too few)."""
    m = val["product"] == j
    p = pd.DataFrame({"y_true": val["y"][m], "y_pred": pred[m], "h": val["hh"][m]})
    return EmpiricalIntervals(coverage=COVERAGE, buckets=BUCKETS).fit(p).to_dict()


def _status_at_end(s: _Stats, q: pd.DataFrame) -> dict[str, str]:
    end = len(q) - 1
    first_pos = q.notna().to_numpy().argmax(axis=0)
    status = {}
    for j, pid in enumerate(q.columns):
        age = end - first_pos[j] + 1
        level, zero = s.level[end, j], s.zero28[end, j]
        if not (level > 0):
            status[pid] = "inactive"
        elif age < MIN_PRODUCT_DAYS:
            status[pid] = "too_new"
        elif age < FULL_PRODUCT_DAYS or zero > RARE_ZERO_SHARE or level < RARE_LEVEL:
            status[pid] = "share"
        else:
            status[pid] = "model"   # provisional: confirmed or demoted by validation
    return status


def _share_ratios(q: pd.DataFrame, business_sales: pd.Series) -> dict[str, list[float]]:
    """Units per RM of business sales, by weekday, over the last SHARE_DAYS days (falls back to all weekdays)."""
    tail = q.iloc[-SHARE_DAYS:]
    biz = business_sales.reindex(tail.index)
    dow = tail.index.day_of_week
    out = {}
    for pid in q.columns:
        units = tail[pid]
        ok = units.notna() & biz.notna() & (biz > 0)
        overall = float(units[ok].sum() / biz[ok].sum()) if ok.any() and biz[ok].sum() > 0 else 0.0
        ratios = []
        for w in range(7):
            m = ok & (dow == w)
            ratios.append(float(units[m].sum() / biz[m].sum()) if m.sum() >= 2 and biz[m].sum() > 0 else overall)
        out[pid] = ratios
    return out


def train_products(df: pd.DataFrame, business_sales: pd.Series, log: Callable[[str], None] = lambda _: None,
                   left_out: list[str] | None = None) -> tuple[ProductForecaster, dict]:
    """Train, validate and test the product model; returns (fitted forecaster, summary metadata).

    ``left_out``: ISO dates of unusual periods, treated as missing (like closed days)."""
    raw_q = wide_units(df)
    q = raw_q.copy()
    if left_out:
        q.loc[q.index.isin(pd.to_datetime(left_out))] = np.nan
    T = len(q)
    if T < MIN_DAYS:
        raise NotEnoughHistory(f"Product forecasts need at least {MIN_DAYS} days of sales history; found {T}.")
    test_days, val_days = 28, (56 if T >= 300 else 42)
    test_start, val_start = T - test_days, T - test_days - val_days
    s = _stats(q)
    products = list(q.columns)
    status = _status_at_end(s, q)

    first_origin = max(LEVEL_DAYS - 1, T - TRAIN_ORIGIN_DAYS)
    all_o = np.arange(first_origin, T - 1)
    r = _rows(s, all_o)
    stride_ok = ((r["origin"] - first_origin) % TRAIN_STRIDE) == 0
    train = _take(r, stride_ok & (r["target"] < val_start))
    val = _take(r, (r["origin"] >= val_start - 1) & (r["target"] < test_start))
    trval = _take(r, stride_ok & (r["target"] < test_start))
    test = _take(r, (r["origin"] >= test_start - 1) & (r["target"] < T))
    full = _take(r, stride_ok & (r["target"] < T))
    log(f"products={len(products)} rows train={len(train['y'])} val={len(val['y'])} test={len(test['y'])}")
    if np.isnan(train["y"]).all() or np.isnan(val["y"]).all():
        raise NotEnoughHistory("Not enough sales history to check product forecasts.")

    # 1) validation: is the model better than the weekday rule, product by product?
    m_val = _fit(train)
    pv = _predict(m_val, val)

    # 2) test: refit on train + validation, evaluate once on the untouched window
    m_test = _fit(trval)
    pt = _predict(m_test, test)

    summary: dict[str, dict] = {}
    intervals: dict[str, dict] = {}
    for j, pid in enumerate(products):
        mv, mt = val["product"] == j, test["product"] == j
        v_model, v_base = wape(val["y"][mv], pv[mv]), wape(val["y"][mv], val["baseline"][mv])
        t_model, t_base = wape(test["y"][mt], pt[mt]), wape(test["y"][mt], test["baseline"][mt])
        info = {"validation": {"wape": v_model, "baseline_wape": v_base},
                "test": {"wape": t_model, "baseline_wape": t_base}}
        if status[pid] == "model":
            if v_model is None or v_base is None:
                status[pid] = "unpredictable"
            else:
                status[pid] = "model" if v_model < v_base else "weekday"
                if min(v_model, v_base) > UNPREDICTABLE_WAPE:
                    status[pid] = "unpredictable"
            if status[pid] in ("model", "weekday"):
                pick_model = status[pid] == "model"
                try:
                    intervals[pid] = _intervals(val, pv if pick_model else val["baseline"], j)
                    iv = EmpiricalIntervals.from_dict(intervals[pid])
                    chosen = pt[mt] if pick_model else test["baseline"][mt]
                    b = iv.apply(pd.Series(chosen), test["hh"][mt])
                    info["test"]["chosen_wape"] = t_model if pick_model else t_base
                    info["test"]["coverage"] = interval_coverage(test["y"][mt], b["lower"], b["upper"])["coverage"]
                except ValueError:
                    status[pid] = "unpredictable"
        info["status"] = status[pid]
        summary[pid] = info

    # 3) final model on all rows, used for real forecasts
    model = _fit(full) if any(v == "model" for v in status.values()) else None
    keep = LEVEL_DAYS + 7 * 8 + 7
    fc = ProductForecaster(products=products, status=status, model=model, history=q.iloc[-keep:].copy(),
                           intervals=intervals, share_ratio=_share_ratios(q, business_sales),
                           raw_history=raw_q.iloc[-keep:].copy())

    # Overall test error of the forecasts actually shown (each product's chosen method) vs the weekday rule.
    use_model = np.array([status[p] == "model" for p in products])
    shown = np.isin(test["product"], [j for j, p in enumerate(products) if status[p] in ("model", "weekday")])
    chosen = np.where(use_model[test["product"]], pt, test["baseline"])
    overall = ({"wape": wape(test["y"][shown], chosen[shown]),
                "baseline_wape": wape(test["y"][shown], test["baseline"][shown])} if shown.any() else None)
    counts = {k: sum(1 for v in status.values() if v == k)
              for k in ("model", "weekday", "share", "unpredictable", "too_new", "inactive")}
    meta = {
        "method": "global XGBoost across products (direct multi-horizon), weekday-rule check per product",
        "max_horizon": HORIZON,
        "data_range": {"start": str(q.index.min().date()), "end": str(q.index.max().date())},
        "windows": {"validation_days": val_days, "test_days": test_days},
        "counts": counts,
        "test": overall,
        "products": summary,
    }
    log(f"product statuses: {counts}")
    return fc, meta


def round_units(v: float) -> float:
    return 0.0 if v is None or math.isnan(v) else round(float(v), 1)
