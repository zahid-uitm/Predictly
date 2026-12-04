"""Forecast evaluation metrics (Predictly.md §11 "Evaluation metrics").

All functions ignore positions where the actual value is NaN (closed / missing
days are not scored).
"""

from __future__ import annotations

import numpy as np


def _clean(y_true, y_pred) -> tuple[np.ndarray, np.ndarray]:
    t = np.asarray(y_true, dtype=float)
    p = np.asarray(y_pred, dtype=float)
    if t.shape != p.shape:
        raise ValueError(f"Shape mismatch: {t.shape} vs {p.shape}")
    mask = ~np.isnan(t) & ~np.isnan(p)
    return t[mask], p[mask]


def mae(y_true, y_pred) -> float:
    t, p = _clean(y_true, y_pred)
    return float(np.mean(np.abs(t - p))) if t.size else float("nan")


def rmse(y_true, y_pred) -> float:
    t, p = _clean(y_true, y_pred)
    return float(np.sqrt(np.mean((t - p) ** 2))) if t.size else float("nan")


def wape(y_true, y_pred) -> float | None:
    """sum|y - yhat| / sum|y|. Returns None when the denominator is zero (undefined)."""
    t, p = _clean(y_true, y_pred)
    denom = np.sum(np.abs(t))
    if t.size == 0 or denom == 0:
        return None
    return float(np.sum(np.abs(t - p)) / denom)


def bias(y_true, y_pred) -> float:
    """Mean forecast error (positive = over-forecasting)."""
    t, p = _clean(y_true, y_pred)
    return float(np.mean(p - t)) if t.size else float("nan")


def interval_coverage(y_true, lower, upper) -> dict:
    """Share of actuals inside [lower, upper] and mean interval width."""
    t = np.asarray(y_true, dtype=float)
    lo = np.asarray(lower, dtype=float)
    hi = np.asarray(upper, dtype=float)
    mask = ~np.isnan(t) & ~np.isnan(lo) & ~np.isnan(hi)
    if not mask.any():
        return {"coverage": None, "mean_width": None, "n": 0}
    t, lo, hi = t[mask], lo[mask], hi[mask]
    return {
        "coverage": float(np.mean((t >= lo) & (t <= hi))),
        "mean_width": float(np.mean(hi - lo)),
        "n": int(mask.sum()),
    }


def all_metrics(y_true, y_pred) -> dict:
    t, _ = _clean(y_true, y_pred)
    return {
        "mae": mae(y_true, y_pred),
        "rmse": rmse(y_true, y_pred),
        "wape": wape(y_true, y_pred),
        "bias": bias(y_true, y_pred),
        "n": int(t.size),
    }
