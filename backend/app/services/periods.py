"""Unusual periods marked by the owner, and how they are left out of training.

Marked days are treated like closed days (missing, not zero): models skip them, and accuracy checks do not score
them. One guard keeps forecasts working: forecasts start from the latest sales, so if leaving days out would leave
fewer than MIN_RECENT_DAYS usable days in the final RECENT_DAYS, days in that final window are kept.
"""

from __future__ import annotations

from datetime import date

import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import UnusualPeriod

RECENT_DAYS = 28
MIN_RECENT_DAYS = 14


def list_periods(db: Session, business_id: int) -> list[UnusualPeriod]:
    return list(db.execute(select(UnusualPeriod).where(UnusualPeriod.business_id == business_id)
                           .order_by(UnusualPeriod.start, UnusualPeriod.id)).scalars())


def add_period(db: Session, business_id: int, start: date, end: date, label: str) -> UnusualPeriod:
    p = UnusualPeriod(business_id=business_id, start=start, end=end, label=label.strip())
    db.add(p)
    db.commit()
    return p


def delete_period(db: Session, business_id: int, period_id: int) -> bool:
    p = db.get(UnusualPeriod, period_id)
    if p is None or p.business_id != business_id:
        return False
    db.delete(p)
    db.commit()
    return True


def key(start, end, label) -> str:
    return f"{start}|{end}|{label}"


def mask_for(periods: list[UnusualPeriod], y: pd.Series) -> dict:
    """Which dates of daily series ``y`` to leave out, and a summary to store with the trained model."""
    idx = y.index
    dates: set[pd.Timestamp] = set()
    for p in periods:
        lo, hi = max(pd.Timestamp(p.start), idx.min()), min(pd.Timestamp(p.end), idx.max())
        if lo <= hi:
            dates |= set(pd.date_range(lo, hi, freq="D"))
    mask = pd.DatetimeIndex(sorted(dates))
    recent = idx[-RECENT_DAYS:]
    usable = int((y.loc[recent].notna() & ~recent.isin(mask)).sum())
    recent_kept = bool(usable < MIN_RECENT_DAYS and mask.isin(recent).any())
    if recent_kept:
        mask = mask[~mask.isin(recent)]
    items = []
    for p in periods:
        inside = mask[(mask >= pd.Timestamp(p.start)) & (mask <= pd.Timestamp(p.end))]
        items.append({"id": p.id, "label": p.label, "start": str(p.start), "end": str(p.end),
                      "days_left_out": int(len(inside)), "key": key(p.start, p.end, p.label)})
    return {"periods": items, "days_left_out": int(len(mask)), "recent_kept": recent_kept,
            "dates": [str(d.date()) for d in mask]}


def apply_mask(y: pd.Series, info: dict | None) -> pd.Series:
    """``y`` with the stored left-out dates set to missing."""
    if not info or not info.get("dates"):
        return y
    out = y.copy()
    out.loc[out.index.isin(pd.to_datetime(info["dates"]))] = float("nan")
    return out
