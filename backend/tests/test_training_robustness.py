"""A candidate that diverges (infinite forecasts) must not break training or saving the result."""

from __future__ import annotations

import json

import numpy as np
import pandas as pd

from app.ml import training
from app.ml.baselines import Forecaster, SeasonalMovingAverage, SeasonalNaive
from app.ml.backtest import EvaluationPlan
from app.services.modeling import _json_safe


class Diverging(Forecaster):
    name = "diverging"

    def fit(self, y, exog=None):
        return self

    def predict(self, future_index, exog=None):
        return pd.Series(np.inf, index=future_index)


def test_diverging_candidate_is_dropped(monkeypatch):
    tier = training.Tier(
        "small", 90, EvaluationPlan(test_days=28, val_days=42, step_days=7, min_train_days=20), 14,
        {"weekday_average_4w": lambda: SeasonalMovingAverage(4), "seasonal_naive_7": lambda: SeasonalNaive(7),
         "diverging": Diverging},
    )
    monkeypatch.setattr(training, "TIERS", [tier])
    idx = pd.date_range("2025-01-01", periods=120, freq="D")
    y = pd.Series(1000 + 200 * (idx.dayofweek >= 5) + np.random.default_rng(0).normal(0, 30, len(idx)), index=idx)
    logs: list[str] = []
    _, meta = training.train_series(y, log=logs.append)
    assert "diverging" not in meta["candidates"]
    assert any("diverging failed: unstable" in m for m in logs)
    json.dumps(meta["candidates"], allow_nan=False)


def test_json_safe_replaces_non_finite_numbers():
    v = {"a": float("inf"), "b": [1.5, float("nan"), {"c": -float("inf")}], "d": np.float64(2.0), "e": "x", "f": None}
    out = _json_safe(v)
    assert out == {"a": None, "b": [1.5, None, {"c": None}], "d": 2.0, "e": "x", "f": None}
    json.dumps(out, allow_nan=False)
