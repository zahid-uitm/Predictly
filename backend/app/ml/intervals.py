"""Empirical (split-conformal style) prediction intervals.

Method (documented per Predictly.md §16):
1. Run a rolling-origin backtest of the model on the VALIDATION window.
2. For each lead-time bucket (e.g. 1-7, 8-14, 15-30 days ahead), compute the
   multiplicative error ratio r = actual / forecast on open days.
3. The interval for a new forecast at lead h is
       [forecast * q_lo(bucket(h)), forecast * q_hi(bucket(h))]
   where q_lo / q_hi are the (1-c)/2 and 1-(1-c)/2 empirical quantiles of r.
4. Coverage is then checked on the untouched TEST window.

Assumes errors on future periods resemble validation errors (exchangeability);
coverage can degrade under drift, rare events or long horizons.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

DEFAULT_BUCKETS: tuple[tuple[int, int], ...] = ((1, 7), (8, 14), (15, 30), (31, 90))


@dataclass
class EmpiricalIntervals:
    coverage: float = 0.8
    buckets: tuple[tuple[int, int], ...] = DEFAULT_BUCKETS
    quantiles: dict[str, tuple[float, float]] = field(default_factory=dict)
    n_per_bucket: dict[str, int] = field(default_factory=dict)

    @staticmethod
    def _key(lo: int, hi: int) -> str:
        return f"{lo}-{hi}"

    def fit(self, preds: pd.DataFrame) -> "EmpiricalIntervals":
        p = preds[(preds["y_pred"] > 0) & preds["y_true"].notna()]
        ratio = p["y_true"] / p["y_pred"]
        a = (1 - self.coverage) / 2
        last = None
        for lo, hi in self.buckets:
            r = ratio[(p["h"] >= lo) & (p["h"] <= hi)]
            k = self._key(lo, hi)
            if len(r) >= 20:
                last = (float(np.quantile(r, a)), float(np.quantile(r, 1 - a)))
                self.n_per_bucket[k] = int(len(r))
            if last is not None:
                # buckets beyond the calibrated range reuse the widest (last) estimate
                self.quantiles[k] = last
        if not self.quantiles:
            raise ValueError("Not enough validation residuals to calibrate intervals.")
        return self

    def bounds_for(self, h: int) -> tuple[float, float]:
        for lo, hi in self.buckets:
            if lo <= h <= hi and self._key(lo, hi) in self.quantiles:
                return self.quantiles[self._key(lo, hi)]
        return list(self.quantiles.values())[-1]

    def apply(self, y_pred: pd.Series, h: pd.Series | np.ndarray) -> pd.DataFrame:
        q = np.array([self.bounds_for(int(x)) for x in np.asarray(h)])
        yp = np.asarray(y_pred, dtype=float)
        return pd.DataFrame({"lower": yp * q[:, 0], "upper": yp * q[:, 1]}, index=y_pred.index)

    def to_dict(self) -> dict:
        return {"method": "empirical multiplicative residual quantiles by lead-time bucket",
                "coverage": self.coverage, "buckets": [list(b) for b in self.buckets],
                "quantiles": self.quantiles, "n_per_bucket": self.n_per_bucket}

    @classmethod
    def from_dict(cls, d: dict) -> "EmpiricalIntervals":
        return cls(coverage=d["coverage"], buckets=tuple(tuple(b) for b in d["buckets"]),
                   quantiles={k: tuple(v) for k, v in d["quantiles"].items()},
                   n_per_bucket=d.get("n_per_bucket", {}))
