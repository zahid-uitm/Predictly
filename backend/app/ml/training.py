"""Automatic per-business model training (used by the API).

A lighter version of ``scripts/train.py``:
- Only *deployable* candidates (no weather/promotion features, which are not
  known for future dates in production).
- The evaluation plan adapts to how much history the business has.
- Same principles: rolling-origin validation → select → calibrate intervals on
  validation → evaluate once on an untouched test window → refit on all data.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

from app.ml.backtest import BacktestResult, EvaluationPlan, rolling_origin
from app.ml.explain import sales_drivers
from app.ml.baselines import Forecaster, SeasonalMovingAverage, SeasonalNaive
from app.ml.features import build_exog
from app.ml.intervals import EmpiricalIntervals
from app.ml.metrics import all_metrics, interval_coverage
from app.ml.models import SarimaForecaster, XGBoostForecaster

SARIMAX_EXOG = ["is_public_holiday", "is_ramadan", "is_festive_period", "is_payday_window"]
COVERAGE = 0.8
INNER_COVERAGE = 0.5  # inner band of the fan chart
DRIVERS_MIN_TIER = {"full", "medium"}  # ~10+ months: enough history for a meaningful drivers model


class InsufficientHistory(ValueError):
    pass


@dataclass(frozen=True)
class Tier:
    name: str
    min_days: int
    plan: EvaluationPlan
    horizon: int
    candidates: dict[str, Callable[[], Forecaster]]


BASELINE_CANDIDATES = {
    "weekday_average_4w": lambda: SeasonalMovingAverage(4),
    "seasonal_naive_7": lambda: SeasonalNaive(7),
}
ML_CANDIDATES = {
    "weekday_average_4w": lambda: SeasonalMovingAverage(4),
    "sarimax": lambda: SarimaForecaster(exog_cols=SARIMAX_EXOG),
    "xgboost_B": lambda: XGBoostForecaster("B"),
}

TIERS = [
    Tier("full", 820, EvaluationPlan(test_days=91, val_days=364, step_days=28, min_train_days=365), 30, ML_CANDIDATES),
    Tier("medium", 300, EvaluationPlan(test_days=60, val_days=120, step_days=14, min_train_days=120), 30, ML_CANDIDATES),
    Tier("small", 90, EvaluationPlan(test_days=28, val_days=42, step_days=7, min_train_days=20), 14, BASELINE_CANDIDATES),
]


def choose_tier(n_days: int) -> Tier:
    for t in TIERS:
        if n_days >= t.min_days:
            return t
    raise InsufficientHistory(
        f"At least {TIERS[-1].min_days} days of sales history are needed to train a forecast; found {n_days}."
    )


def _lead(r: BacktestResult, max_h: int) -> dict:
    p = r.predictions[r.predictions["h"] <= max_h]
    return all_metrics(p["y_true"], p["y_pred"])


def train_series(y: pd.Series, log: Callable[[str], None] = lambda _: None) -> tuple[Forecaster, dict]:
    """Train/select a model for one daily sales series. Returns (fitted_model, metadata).

    Linear algebra runs on one thread: SARIMAX's matrices are small, so splitting them across cores costs more
    than it saves (about 35% faster on one thread), and multi-threaded sums round differently from run to run,
    which can tip a fit that has not converged into a diverging one. One thread gives the same fit every time."""
    with threadpool_limits(1, user_api="blas"):
        return _train_series(y, log)


def _train_series(y: pd.Series, log: Callable[[str], None]) -> tuple[Forecaster, dict]:
    y = y.asfreq("D")
    n_days = len(y)
    tier = choose_tier(n_days)
    H = tier.horizon
    exog = build_exog(y.index)
    plan = tier.plan
    periods = plan.periods(y.index)
    val_o, test_o = plan.origins(y.index, H, "val"), plan.origins(y.index, H, "test")
    log(f"tier={tier.name} days={n_days} val_origins={len(val_o)} test_origins={len(test_o)}")

    val: dict[str, BacktestResult] = {}
    for name, f in tier.candidates.items():
        try:
            val[name] = rolling_origin(y, f, H, val_o, exog=exog, period="val")
        except Exception as exc:  # a failing candidate must not break training
            log(f"candidate {name} failed: {exc}")
    for name in [n for n, r in val.items() if np.isinf(r.predictions["y_pred"].to_numpy(dtype=float)).any()]:
        log(f"candidate {name} failed: unstable forecasts (infinite values)")  # e.g. SARIMA diverging far ahead
        del val[name]
    if not val:
        raise RuntimeError("All candidate models failed during validation.")
    val_tbl = {n: {"h1_7": _lead(r, 7), f"h1_{H}": _lead(r, H)} for n, r in val.items()}
    key = f"h1_{H}"
    selected = min(val, key=lambda n: val_tbl[n][key]["wape"] if val_tbl[n][key]["wape"] is not None else float("inf"))
    baselines = [n for n in val if n in BASELINE_CANDIDATES]
    best_baseline = min(baselines, key=lambda n: val_tbl[n][key]["wape"] or float("inf"))
    log(f"selected={selected}")

    intervals = EmpiricalIntervals(coverage=COVERAGE).fit(val[selected].predictions)
    intervals_50 = EmpiricalIntervals(coverage=INNER_COVERAGE).fit(val[selected].predictions)

    test_tbl, cov, cov50 = {}, {}, {}
    for n in {selected, best_baseline}:
        r = rolling_origin(y, tier.candidates[n], H, test_o, exog=exog, period="test")
        test_tbl[n] = {"h1_7": _lead(r, 7), key: _lead(r, H)}
        if n == selected:
            tp = r.predictions.copy()
            tp[["lower", "upper"]] = intervals.apply(tp["y_pred"], tp["h"]).to_numpy()
            cov = interval_coverage(tp["y_true"], tp["lower"], tp["upper"])
            tp[["lower", "upper"]] = intervals_50.apply(tp["y_pred"], tp["h"]).to_numpy()
            cov50 = interval_coverage(tp["y_true"], tp["lower"], tp["upper"])

    final = tier.candidates[selected]()
    final.fit(y, exog)
    drivers = _drivers(final, tier, y, exog, val_tbl.get("xgboost_B", {}).get(key, {}).get("wape"), log)
    metadata = {
        "synthetic_data": False,
        "target": "daily net_sales (RM), business level",
        "tier": tier.name,
        "family": selected.split("_")[0],
        "feature_set": getattr(final, "feature_set", None),
        "feature_names": getattr(final, "feature_names_", None),
        "data_range": {"start": str(y.index.min().date()), "end": str(y.index.max().date())},
        "max_horizon": H,
        "evaluation_plan": {**plan.__dict__, "horizon": H, "val_origins": len(val_o), "test_origins": len(test_o),
                            "periods": {k: str(v.date()) for k, v in periods.items()}},
        "candidates": {n: {"validation": val_tbl[n], "test": test_tbl.get(n)} for n in val_tbl},
        "selected": selected,
        "validation": val_tbl[selected],
        "test": test_tbl[selected],
        "best_baseline": {"name": best_baseline, "validation": val_tbl[best_baseline], "test": test_tbl[best_baseline]},
        "intervals": intervals.to_dict(),
        "intervals_50": intervals_50.to_dict(),
        "interval_coverage": {"test": cov, "test_50": cov50},
        "drivers": drivers,
    }
    return final, metadata


def _drivers(final: Forecaster, tier: Tier, y: pd.Series, exog: pd.DataFrame, surrogate_wape: float | None,
             log: Callable[[str], None]) -> dict | None:
    """SHAP summary of an XGBoost model fitted to this history ("what drives your sales").

    Reuses the deployed model when it is XGBoost (then the drivers ARE the forecast's reasoning); otherwise fits
    a separate surrogate, flagged as such. Skipped for short histories, and never allowed to fail training.
    """
    if tier.name not in DRIVERS_MIN_TIER:
        return None
    try:
        is_deployed = isinstance(final, XGBoostForecaster)
        model = final if is_deployed else XGBoostForecaster("B").fit(y, exog)
        out = sales_drivers(model, y, exog)
        out["is_forecast_model"] = is_deployed
        out["surrogate_validation_wape"] = surrogate_wape
        return out
    except Exception as exc:  # explanations are optional; the forecast must still be saved
        log(f"sales drivers failed: {exc}")
        return None
