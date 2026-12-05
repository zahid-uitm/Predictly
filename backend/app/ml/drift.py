"""Drift check: did sales after the previous model's data land inside its forecast ranges?

With well-calibrated 80% ranges about 2 days in 10 fall outside by chance. Drift is flagged when at least half of
the checked days (and at least 3) fall outside, or the 3 most recent checked days all do. For 7 checked days the
first rule fires by chance only about 3% of the time.
"""

from __future__ import annotations

import pandas as pd

MIN_DAYS = 3
SHARE_OUTSIDE = 0.5


def check_drift(forecast: pd.DataFrame, actual: pd.Series) -> dict | None:
    """``forecast``: DataFrame(date, yhat, lower, upper) from the previous model; ``actual``: daily sales.

    Returns None when fewer than MIN_DAYS open days can be checked."""
    f = forecast.set_index("date")
    a = actual.reindex(f.index)
    ok = a.notna()
    if ok.sum() < MIN_DAYS:
        return None
    f, a = f[ok], a[ok]
    above = a > f["upper"]
    below = a < f["lower"]
    outside = above | below
    n, n_out = int(len(a)), int(outside.sum())
    gap = float(((a - f["yhat"]) / f["yhat"].where(f["yhat"] > 0)).mean() * 100)
    drift = (n_out >= MIN_DAYS and n_out / n >= SHARE_OUTSIDE) or bool(outside.iloc[-MIN_DAYS:].all())
    return {
        "status": "drift" if drift else "ok",
        "start": str(a.index.min().date()),
        "end": str(a.index.max().date()),
        "days_checked": n,
        "outside": n_out,
        "above": int(above.sum()),
        "below": int(below.sum()),
        "direction": ("lower" if gap < 0 else "higher") if drift else None,
        "gap_pct": round(gap, 1),
        "points": [{"date": str(d.date()), "actual": round(float(a[d]), 2), "yhat": round(float(f.at[d, "yhat"]), 2),
                    "lower": round(float(f.at[d, "lower"]), 2), "upper": round(float(f.at[d, "upper"]), 2)}
                   for d in a.index],
    }
