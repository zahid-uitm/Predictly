"""Forecast explanations (Predictly.md §5 "explain predictions") and sales drivers.

Two different questions, kept apart on purpose:

1. *Why this forecast?* (``explain_forecast``) explains the model that actually
   produced the forecast:
   - XGBoost: exact TreeSHAP values (``pred_contribs``). The model predicts demand
     *relative* to the 28-day level, so each contribution is multiplied by that
     level to give RM; contributions + starting point add up to the forecast.
   - SARIMAX: a regression with seasonal-ARIMA errors on log sales. The calendar
     regressors' effects are exact in log space; they are converted to RM by
     splitting (forecast - forecast without calendar effects) in proportion to
     their log contributions. The rest is the time-series part (weekly pattern,
     recent level and trend).
   - Weekday average / same day last week: fully transparent; the source days.

2. *What drives your sales?* (``sales_drivers``) fits an XGBoost model to the
   business's history and summarises its SHAP values. This is a *surrogate*
   description of historical patterns. When the deployed forecaster is not
   XGBoost it is NOT the reasoning behind the forecast, and the API says so.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import xgboost as xgb

from app.ml.baselines import SeasonalMovingAverage, SeasonalNaive
from app.ml.features import build_exog
from app.ml.models import _TAIL_DAYS, SarimaForecaster, XGBoostForecaster

# ---------------------------------------------------------------- feature groups (plain language)
FEATURE_GROUPS: dict[str, tuple[str, list[str]]] = {
    "recent_days": ("Sales in the last few days", ["lag_1", "lag_2", "lag_3"]),
    "recent_weeks": ("Same weekday in recent weeks", ["lag_7", "lag_14", "lag_21", "lag_28", "dow_mean_4w"]),
    "last_year": ("Same time last year", ["lag_364"]),
    "trend": ("Recent trend and volatility", ["roll_mean_7", "roll_std_7", "roll_std_28"]),
    "weekday": ("Day of the week", ["day_of_week", "is_weekend"]),
    "season": ("Time of year", ["month", "week_of_year", "day_of_month"]),
    "public_holiday": ("Public holiday", ["is_public_holiday"]),
    "ramadan_raya": ("Ramadan and Hari Raya", ["is_ramadan", "is_hari_raya_eve_week", "days_to_hari_raya"]),
    "cny": ("Chinese New Year", ["is_cny_eve_week", "days_to_cny"]),
    "festive": ("Festive season", ["is_festive_period"]),
    "payday": ("Payday", ["is_payday_window"]),
    "weather": ("Weather", ["rain_mm", "is_rainy", "temp_max_c"]),
    "promotion": ("Promotions", ["promo_share"]),
}
_FEATURE_TO_GROUP = {f: g for g, (_, feats) in FEATURE_GROUPS.items() for f in feats}

SARIMAX_LABELS = {
    "is_public_holiday": ("public_holiday", "Public holiday"),
    "is_ramadan": ("ramadan_raya", "Ramadan"),
    "is_festive_period": ("festive", "Festive season"),
    "is_payday_window": ("payday", "Payday"),
}

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def group_of(feature: str) -> str:
    return _FEATURE_TO_GROUP.get(feature, "other")


def group_label(group: str) -> str:
    return FEATURE_GROUPS[group][0] if group in FEATURE_GROUPS else "Other"


# ---------------------------------------------------------------- XGBoost (TreeSHAP)
def _xgb_future_rows(model: XGBoostForecaster, future: pd.DatetimeIndex, exog: pd.DataFrame):
    """Replay the model's recursive forecast, returning the exact feature rows, levels and predictions."""
    last = model.history_.index.max()
    full_idx = pd.date_range(model.history_.index.min(), future.max(), freq="D")
    y_ext = model.history_.reindex(full_idx)
    rows, levels, preds = [], [], []
    for d in pd.date_range(last + pd.Timedelta(days=1), future.max(), freq="D"):
        tail = y_ext.loc[d - pd.Timedelta(days=_TAIL_DAYS): d]
        X, level = model._design(tail, exog.reindex(tail.index))
        row = X.loc[[d], model.feature_names_]
        lvl = float(level.loc[d]) if model.normalize else 1.0
        p = float(model.model_.predict(row)[0])
        yhat = max(p * lvl, 0.0)
        y_ext.loc[d] = yhat
        rows.append(row)
        levels.append(lvl)
        preds.append(yhat)
    return pd.concat(rows), np.array(levels), np.array(preds)


def shap_contributions(model: XGBoostForecaster, X: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Exact TreeSHAP: (per-feature contributions [n, f], bias [n]) in the model's target units."""
    c = model.model_.get_booster().predict(xgb.DMatrix(X[model.feature_names_]), pred_contribs=True)
    return c[:, :-1], c[:, -1]


def _explain_xgb(model: XGBoostForecaster, future: pd.DatetimeIndex, exog: pd.DataFrame) -> list[dict]:
    X, levels, preds = _xgb_future_rows(model, future, exog)
    contrib, bias = shap_contributions(model, X)
    out = []
    for i, d in enumerate(X.index):
        lvl = levels[i]
        groups: dict[str, float] = {}
        feats = []
        for j, f in enumerate(model.feature_names_):
            rm = float(contrib[i, j] * lvl)
            groups[group_of(f)] = groups.get(group_of(f), 0.0) + rm
            feats.append({"feature": f, "value": None if pd.isna(X.iloc[i, j]) else float(X.iloc[i, j]),
                          "contribution": round(rm, 2)})
        feats.sort(key=lambda r: -abs(r["contribution"]))
        raw = float(bias[i] * lvl + sum(groups.values()))
        out.append({
            "date": d.date(),
            "yhat": round(float(preds[i]), 2),
            "base": {"label": "Average day at your recent sales level", "value": round(float(bias[i] * lvl), 2),
                     "level_28d": round(float(lvl), 2)},
            "contributions": _sorted_groups(groups),
            "top_features": feats[:8],
            # The model never forecasts below 0; if it had to clip, the parts no longer add up exactly.
            "clipped": bool(raw < 0),
        })
    return out


# ---------------------------------------------------------------- SARIMAX (regression with SARIMA errors)
def _explain_sarimax(model: SarimaForecaster, future: pd.DatetimeIndex, exog: pd.DataFrame) -> list[dict]:
    steps_idx = pd.date_range(model.last_ + pd.Timedelta(days=1), future.max(), freq="D")
    ex = exog.reindex(steps_idx)[model.exog_cols].astype(float) if model.exog_cols else None
    log_fc = np.asarray(model.res_.get_forecast(len(steps_idx), exog=ex).predicted_mean)
    params = model.res_.params
    out = []
    for i, d in enumerate(steps_idx):
        if d not in future:
            continue
        yhat = float(np.clip(np.expm1(log_fc[i]), 0, None))
        log_effects = {c: float(params[c] * ex.iloc[i][c]) for c in model.exog_cols} if ex is not None else {}
        active = {c: v for c, v in log_effects.items() if v != 0.0}
        base = float(np.clip(np.expm1(log_fc[i] - sum(active.values())), 0, None))
        total_log = sum(active.values())
        contribs = {}
        for c, v in active.items():
            g, _ = SARIMAX_LABELS.get(c, (c, c))
            share = v / total_log if total_log else 0.0
            contribs[g] = contribs.get(g, 0.0) + (yhat - base) * share
        out.append({
            "date": d.date(),
            "yhat": round(yhat, 2),
            "base": {"label": "Weekly pattern and recent sales level (time-series part)", "value": round(base, 2)},
            "contributions": _sorted_groups(contribs),
            "calendar_effects_pct": {SARIMAX_LABELS.get(c, (c, c))[1]: round((np.exp(v) - 1) * 100, 1)
                                     for c, v in active.items()},
        })
    return out


# ---------------------------------------------------------------- baselines (transparent)
def _explain_weekday_average(model: SeasonalMovingAverage, future: pd.DatetimeIndex, y: pd.Series) -> list[dict]:
    obs = y.dropna()
    out = []
    for d in future:
        same = obs[obs.index.day_of_week == d.day_of_week].iloc[-model.weeks:]
        if len(same):
            sources = [{"date": k.date(), "value": round(float(v), 2)} for k, v in same.items()]
            yhat = float(same.mean())
            note = f"Average of the last {len(same)} {WEEKDAYS[d.day_of_week]}s with sales."
        else:
            sources, yhat = [], float(obs.iloc[-28:].mean())
            note = "No recent days with this weekday; uses the average of the last 28 trading days."
        out.append({"date": d.date(), "yhat": round(yhat, 2), "base": None, "contributions": [],
                    "sources": sources, "note": note})
    return out


def _explain_seasonal_naive(model: SeasonalNaive, future: pd.DatetimeIndex, y: pd.Series) -> list[dict]:
    obs = y.dropna()
    last = y.index.max()
    out = []
    for d in future:
        k = max(int(np.ceil((d - last).days / model.season)), 1)
        src = None
        for kk in range(k, k + model.max_back):
            ref = d - pd.Timedelta(days=kk * model.season)
            if ref in obs.index:
                src = ref
                break
        sources = [{"date": src.date(), "value": round(float(obs[src]), 2)}] if src is not None else []
        out.append({"date": d.date(), "yhat": sources[0]["value"] if sources else None, "base": None,
                    "contributions": [], "sources": sources,
                    "note": "Equal to sales on the same weekday in the most recent week with data."})
    return out


def _sorted_groups(groups: dict[str, float]) -> list[dict]:
    rows = [{"key": g, "label": group_label(g), "value": round(v, 2)} for g, v in groups.items() if abs(v) >= 0.005]
    return sorted(rows, key=lambda r: -abs(r["value"]))


def explain_forecast(model, metadata: dict, horizon: int, y: pd.Series) -> dict:
    """Per-day explanation of the deployed model's forecast. ``y`` is the business's daily sales history."""
    last = pd.Timestamp(metadata["data_range"]["end"])
    start = pd.Timestamp(metadata["data_range"]["start"])
    future = pd.date_range(last + pd.Timedelta(days=1), periods=horizon, freq="D")
    exog = build_exog(pd.date_range(start, future.max(), freq="D"))

    if isinstance(model, XGBoostForecaster):
        method, days = "shap", _explain_xgb(model, future, exog)
        summary = ("Exact SHAP values from the XGBoost model: starting from an average day at your recent sales "
                   "level, each factor pushes the forecast up or down, and the parts add up to the forecast.")
    elif isinstance(model, SarimaForecaster):
        method, days = "sarimax_effects", _explain_sarimax(model, future, exog)
        summary = ("SARIMAX forecasts from your weekly pattern and recent sales level, then applies fitted "
                   "calendar effects (public holidays, Ramadan, festive season, paydays).")
    elif isinstance(model, SeasonalMovingAverage):
        method, days = "weekday_average", _explain_weekday_average(model, future, y.asfreq("D"))
        summary = "A simple, transparent rule: each day is the average of the same weekday over the last 4 weeks."
    elif isinstance(model, SeasonalNaive):
        method, days = "seasonal_naive", _explain_seasonal_naive(model, future, y.asfreq("D"))
        summary = "A simple rule: each day equals the same weekday in the most recent week."
    else:
        method, days, summary = "none", [], "No explanation is available for this model type."
    return {"method": method, "summary": summary, "days": days}


# ---------------------------------------------------------------- sales drivers (surrogate, global)
DRIVER_WINDOW_DAYS = 730
_EVENTS = [
    ("public_holiday", "is_public_holiday", "Public holidays"),
    ("ramadan_raya", "is_ramadan", "Ramadan"),
    ("ramadan_raya", "is_hari_raya_eve_week", "Week before Hari Raya"),
    ("cny", "is_cny_eve_week", "Week before Chinese New Year"),
    ("festive", "is_festive_period", "Festive season"),
    ("payday", "is_payday_window", "Payday window"),
]


def sales_drivers(model: XGBoostForecaster, y: pd.Series, exog: pd.DataFrame) -> dict:
    """Summarise SHAP values of an XGBoost model over the last ~2 years of history (in RM)."""
    y = y.asfreq("D")
    X, level = model._design(y, exog.reindex(y.index))
    X = X[model.feature_names_]
    keep = y.notna() & level.notna() & (level > 0)
    keep &= y.index >= y.index.max() - pd.Timedelta(days=DRIVER_WINDOW_DAYS - 1)
    X, lvl, ex = X[keep], level[keep].to_numpy(), exog.reindex(y.index)[keep]
    contrib, bias = shap_contributions(model, X)
    rm = contrib * lvl[:, None]
    pred = (contrib.sum(1) + bias) * lvl  # the model's in-sample prediction in RM for each day
    by_group = pd.DataFrame(rm, columns=model.feature_names_, index=X.index).T.groupby(group_of).sum().T

    importance = [
        {"key": g, "label": group_label(g), "mean_abs_rm": round(float(by_group[g].abs().mean()), 2)}
        for g in by_group.columns
    ]
    importance.sort(key=lambda r: -r["mean_abs_rm"])
    total = sum(r["mean_abs_rm"] for r in importance) or 1.0
    for r in importance:
        r["share_pct"] = round(r["mean_abs_rm"] / total * 100, 1)

    def effect(group: str, mask: pd.Series) -> dict | None:
        mask = mask.fillna(False).astype(bool).to_numpy()
        n = int(mask.sum())
        if n == 0 or group not in by_group:
            return None
        eff = by_group[group].to_numpy()[mask]
        return {"days": n, "avg_effect_rm": round(float(eff.mean()), 2),
                "avg_effect_pct": round(float(np.mean(eff / np.where(pred[mask] > 0, pred[mask], np.nan)) * 100), 1)}

    events = []
    for group, col, label in _EVENTS:
        if col in ex:
            e = effect(group, ex[col] == 1)
            if e:
                events.append({"key": col, "label": label, **e})

    weekday = []
    if "weekday" in by_group:
        for i, name in enumerate(WEEKDAYS):
            e = effect("weekday", pd.Series(X.index.day_of_week == i, index=X.index))
            if e:
                weekday.append({"day": name, **e})

    return {
        "model": model.name,
        "window": {"start": str(X.index.min().date()), "end": str(X.index.max().date()), "days": int(len(X))},
        "avg_daily_sales": round(float(np.nanmean(y[keep])), 2),
        "importance": importance,
        "weekday_effects": weekday,
        "events": events,
    }
