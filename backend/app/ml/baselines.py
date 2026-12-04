"""Baseline forecasters (Predictly.md §11.4).

Common interface used by the backtester and later models:

    model.fit(y_history: pd.Series, exog: pd.DataFrame | None = None) -> self
    model.predict(future_index: pd.DatetimeIndex, exog: pd.DataFrame | None = None) -> pd.Series

``y_history`` is a daily series with a continuous DatetimeIndex; NaN means the
outlet was closed / the value is missing. Baselines never see future actuals.
"""

from __future__ import annotations

from abc import ABC, abstractmethod

import numpy as np
import pandas as pd


class Forecaster(ABC):
    name: str = "forecaster"

    @abstractmethod
    def fit(self, y: pd.Series, exog: pd.DataFrame | None = None) -> "Forecaster": ...

    @abstractmethod
    def predict(self, future_index: pd.DatetimeIndex, exog: pd.DataFrame | None = None) -> pd.Series: ...

    def __repr__(self) -> str:
        return self.name


class SeasonalNaive(Forecaster):
    """y_hat(t) = most recent observed value at t - k*season (k = 1, 2, ...).

    Skips back additional seasons when that day was closed/missing.
    """

    def __init__(self, season: int = 7, max_back: int = 8):
        self.season = season
        self.max_back = max_back
        self.name = f"seasonal_naive_{season}"

    def fit(self, y, exog=None):
        self._y = y.dropna()
        self._last = y.index.max()
        return self

    def predict(self, future_index, exog=None):
        out = []
        for d in future_index:
            # smallest k such that d - k*season is in the (observed) history
            k = int(np.ceil((d - self._last).days / self.season))
            val = np.nan
            for kk in range(max(k, 1), max(k, 1) + self.max_back):
                ref = d - pd.Timedelta(days=kk * self.season)
                if ref in self._y.index:
                    val = self._y[ref]
                    break
            out.append(val)
        return pd.Series(out, index=future_index, name=self.name)


class MovingAverage(Forecaster):
    """Flat forecast = mean of the last ``window`` observed (open) days."""

    def __init__(self, window: int = 28):
        self.window = window
        self.name = f"moving_average_{window}"

    def fit(self, y, exog=None):
        self._level = float(y.dropna().iloc[-self.window:].mean())
        return self

    def predict(self, future_index, exog=None):
        return pd.Series(self._level, index=future_index, name=self.name)


class SeasonalMovingAverage(Forecaster):
    """Mean of the same weekday over the last ``weeks`` observed occurrences."""

    def __init__(self, weeks: int = 4):
        self.weeks = weeks
        self.name = f"weekday_average_{weeks}w"

    def fit(self, y, exog=None):
        obs = y.dropna()
        self._by_dow = obs.groupby(obs.index.day_of_week).apply(lambda s: s.iloc[-self.weeks:].mean())
        self._fallback = float(obs.iloc[-28:].mean())
        return self

    def predict(self, future_index, exog=None):
        vals = [self._by_dow.get(d.day_of_week, self._fallback) for d in future_index]
        return pd.Series(vals, index=future_index, name=self.name)


BASELINES = {
    "seasonal_naive_7": lambda: SeasonalNaive(7),
    "moving_average_28": lambda: MovingAverage(28),
    "weekday_average_4w": lambda: SeasonalMovingAverage(4),
}
