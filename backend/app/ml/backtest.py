"""Chronological evaluation: rolling-origin backtesting (Predictly.md §11.5).

Timeline for a daily series:

    |------ train ------|---- validation (rolling origins) ----|---- test (untouched) ----|

- Model / feature selection uses ONLY the validation window.
- The final test window is evaluated once for the selected model(s).
- Each origin forecasts ``horizon`` days ahead using data up to and including
  the origin date. Forecast windows never cross into the next period.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import pandas as pd

from app.ml.baselines import Forecaster
from app.ml.metrics import all_metrics


@dataclass(frozen=True)
class EvaluationPlan:
    test_days: int = 91
    val_days: int = 364
    step_days: int = 7
    min_train_days: int = 365

    def periods(self, index: pd.DatetimeIndex) -> dict[str, pd.Timestamp]:
        end = index.max()
        test_start = end - pd.Timedelta(days=self.test_days - 1)
        val_end = test_start - pd.Timedelta(days=1)
        val_start = val_end - pd.Timedelta(days=self.val_days - 1)
        train_end = val_start - pd.Timedelta(days=1)
        if (train_end - index.min()).days + 1 < self.min_train_days:
            raise ValueError(
                f"Not enough history: need >= {self.min_train_days} training days before "
                f"{val_start.date()}, have {(train_end - index.min()).days + 1}."
            )
        return {"train_start": index.min(), "train_end": train_end, "val_start": val_start,
                "val_end": val_end, "test_start": test_start, "test_end": end}

    def origins(self, index: pd.DatetimeIndex, horizon: int, period: str = "val") -> list[pd.Timestamp]:
        p = self.periods(index)
        start, stop = p[f"{period}_start"], p[f"{period}_end"]
        origins, o = [], start - pd.Timedelta(days=1)
        while o + pd.Timedelta(days=horizon) <= stop:
            origins.append(o)
            o += pd.Timedelta(days=self.step_days)
        return origins


@dataclass
class BacktestResult:
    model: str
    horizon: int
    period: str
    predictions: pd.DataFrame  # origin, date, h, y_true, y_pred[, lower, upper]

    def metrics(self) -> dict:
        p = self.predictions
        return all_metrics(p["y_true"], p["y_pred"])

    def metrics_by_lead(self, buckets: tuple[tuple[int, int], ...] = ((1, 7), (8, 14), (15, 30), (31, 90))) -> dict:
        out = {}
        p = self.predictions
        for lo, hi in buckets:
            sub = p[(p["h"] >= lo) & (p["h"] <= hi)]
            if len(sub):
                out[f"h{lo}-{hi}"] = all_metrics(sub["y_true"], sub["y_pred"])
        return out

    def summary(self) -> dict:
        return {
            "model": self.model, "horizon": self.horizon, "period": self.period,
            "origins": int(self.predictions["origin"].nunique()),
            "first_origin": str(self.predictions["origin"].min().date()),
            "last_origin": str(self.predictions["origin"].max().date()),
            "overall": self.metrics(), "by_lead": self.metrics_by_lead(),
        }


def rolling_origin(
    y: pd.Series,
    model_factory: Callable[[], Forecaster],
    horizon: int,
    origins: list[pd.Timestamp],
    exog: pd.DataFrame | None = None,
    period: str = "val",
) -> BacktestResult:
    if not origins:
        raise ValueError("No forecast origins - check plan / horizon.")
    rows = []
    name = None
    for origin in origins:
        hist = y.loc[:origin]
        future = pd.date_range(origin + pd.Timedelta(days=1), periods=horizon, freq="D")
        model = model_factory()
        name = model.name
        model.fit(hist, None if exog is None else exog.loc[:origin])
        pred = model.predict(future, None if exog is None else exog)
        if isinstance(pred, pd.DataFrame):
            frame = pred.rename(columns={"yhat": "y_pred"})
        else:
            frame = pred.rename("y_pred").to_frame()
        frame = frame.reindex(future)
        frame["origin"] = origin
        frame["h"] = range(1, horizon + 1)
        frame["y_true"] = y.reindex(future).to_numpy()
        rows.append(frame)
    preds = pd.concat(rows).rename_axis("date").reset_index()
    cols = ["origin", "date", "h", "y_true", "y_pred"] + [c for c in ("lower", "upper") if c in preds]
    return BacktestResult(name, horizon, period, preds[cols])
