"""Inference: produce a forecast with prediction intervals from a saved model."""

from __future__ import annotations

import pandas as pd

from app.ml.features import build_exog
from app.ml.intervals import EmpiricalIntervals


def make_forecast(
    model,
    metadata: dict,
    horizon: int,
    weather: pd.DataFrame | None = None,
    promo: pd.Series | None = None,
) -> pd.DataFrame:
    """Forecast ``horizon`` days after the end of the model's training history.

    Returns DataFrame(date, h, yhat, lower, upper[, lower_50, upper_50]).
    """
    if not 1 <= horizon <= metadata.get("max_horizon", 90):
        raise ValueError(f"horizon must be between 1 and {metadata.get('max_horizon', 90)}")
    last = pd.Timestamp(metadata["data_range"]["end"])
    start = pd.Timestamp(metadata["data_range"]["start"])
    future = pd.date_range(last + pd.Timedelta(days=1), periods=horizon, freq="D")
    exog = build_exog(pd.date_range(start, future.max(), freq="D"), weather=weather, promo=promo)
    yhat = model.predict(future, exog)
    out = pd.DataFrame({"date": future, "h": range(1, horizon + 1), "yhat": yhat.to_numpy()})
    iv = EmpiricalIntervals.from_dict(metadata["intervals"])
    bounds = iv.apply(out["yhat"], out["h"])
    out = pd.concat([out, bounds], axis=1)
    if metadata.get("intervals_50"):  # models trained before Step 7 have only the 80% range
        inner = EmpiricalIntervals.from_dict(metadata["intervals_50"]).apply(out["yhat"], out["h"])
        out[["lower_50", "upper_50"]] = inner.to_numpy()
    return out
