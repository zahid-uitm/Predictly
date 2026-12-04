"""Feature engineering for daily sales forecasting.

Leakage rules (Predictly.md §11.3 & §11.6):
- Every target-derived feature uses data strictly BEFORE the row's date
  (``shift(>=1)``), so features at date t never contain y_t.
- Exogenous features (calendar, weather, promotions) must be *known at forecast
  time*. Calendar features always are. For weather, backtests use observed
  weather as a stand-in for a weather forecast -> treat weather results as an
  optimistic upper bound. Promotions are assumed to be planned in advance.

Feature sets implement the ablation experiment in Predictly.md §12:
    A = sales history + basic calendar
    B = A + Malaysian holidays / festivals
    C = B + weather
    D = C + promotions
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from app.data.calendar_my import build_calendar

LAGS = [1, 2, 3, 7, 14, 21, 28, 364]
ROLL_WINDOWS = [7, 28]

BASIC_CALENDAR = ["day_of_week", "is_weekend", "month", "day_of_month", "week_of_year"]
MY_CALENDAR = [
    "is_public_holiday", "is_ramadan", "is_hari_raya_eve_week", "is_cny_eve_week",
    "is_festive_period", "days_to_hari_raya", "days_to_cny", "is_payday_window",
]
WEATHER = ["rain_mm", "is_rainy", "temp_max_c"]
PROMO = ["promo_share"]

FEATURE_SETS: dict[str, list[str]] = {
    "A": BASIC_CALENDAR,
    "B": BASIC_CALENDAR + MY_CALENDAR,
    "C": BASIC_CALENDAR + MY_CALENDAR + WEATHER,
    "D": BASIC_CALENDAR + MY_CALENDAR + WEATHER + PROMO,
}


def build_exog(
    index: pd.DatetimeIndex,
    weather: pd.DataFrame | None = None,
    promo: pd.Series | None = None,
) -> pd.DataFrame:
    """Exogenous (non-target) features for every date in ``index``."""
    cal = build_calendar(index.min(), index.max()).reindex(index)
    ex = cal.drop(columns=["holiday_name"])
    if weather is not None:
        w = weather.copy()
        w.index = pd.to_datetime(w.pop("date")) if "date" in w else pd.to_datetime(w.index)
        w = w.reindex(index)
        ex["rain_mm"] = w["rain_mm"]
        ex["is_rainy"] = (w["rain_mm"] > 10).astype(float).where(w["rain_mm"].notna())
        ex["temp_max_c"] = w["temp_max_c"]
    if promo is not None:
        ex["promo_share"] = promo.reindex(index).fillna(0.0)
    return ex


def target_features(y: pd.Series) -> pd.DataFrame:
    """Lag and shifted-rolling features of the target. NaNs (closed days) propagate;
    tree models handle them natively."""
    f = pd.DataFrame(index=y.index)
    for k in LAGS:
        f[f"lag_{k}"] = y.shift(k)
    past = y.shift(1)
    for w in ROLL_WINDOWS:
        f[f"roll_mean_{w}"] = past.rolling(w, min_periods=max(2, w // 2)).mean()
        f[f"roll_std_{w}"] = past.rolling(w, min_periods=max(2, w // 2)).std()
    # Same-weekday mean over the last 4 weeks.
    f["dow_mean_4w"] = pd.concat([y.shift(7 * i) for i in range(1, 5)], axis=1).mean(axis=1)
    return f


def make_features(y: pd.Series, exog: pd.DataFrame, feature_set: str = "B") -> pd.DataFrame:
    """Full design matrix for every date in ``y.index``."""
    if feature_set not in FEATURE_SETS:
        raise ValueError(f"Unknown feature set {feature_set!r}; choose from {list(FEATURE_SETS)}")
    cols = [c for c in FEATURE_SETS[feature_set] if c in exog.columns]
    missing = set(FEATURE_SETS[feature_set]) - set(cols)
    if missing:
        raise ValueError(f"Feature set {feature_set} needs exogenous columns: {sorted(missing)}")
    X = target_features(y).join(exog[cols].reindex(y.index))
    return X.astype(float)


def feature_names(feature_set: str) -> list[str]:
    dummy = pd.Series(np.zeros(3), index=pd.date_range("2024-01-01", periods=3))
    return list(target_features(dummy).columns) + FEATURE_SETS[feature_set]
