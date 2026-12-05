"""Unusual periods: dates the owner marks as not normal trading, left out of training at the next retrain."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_db
from app.services import modeling, periods

router = APIRouter(prefix="/periods", tags=["unusual periods"])


class PeriodIn(BaseModel):
    start: date
    end: date
    label: str = Field(max_length=100)


def _problem(body: PeriodIn) -> str | None:
    """Plain-language reason a period cannot be saved (returned as a string ``detail`` the app can show)."""
    if not body.label.strip():
        return "Give the period a short name."
    if body.end < body.start:
        return "The end date must be on or after the start date."
    if body.start < date(2000, 1, 1):
        return "The start date is too far in the past."
    if body.end > date.today():
        return "Unusual periods can only be marked up to today."
    return None


def _state(db: Session, business_id: int) -> dict:
    items = periods.list_periods(db, business_id)
    job = modeling.active_model(db, business_id)
    info = ((job.metadata_json or {}).get("unusual_periods") or {}) if job else {}
    applied = {p["key"]: p for p in info.get("periods", [])}
    current = {periods.key(p.start, p.end, p.label) for p in items}
    return {
        "items": [{
            "id": p.id, "start": p.start, "end": p.end, "label": p.label, "days": (p.end - p.start).days + 1,
            "applied": periods.key(p.start, p.end, p.label) in applied,
            "days_left_out": applied.get(periods.key(p.start, p.end, p.label), {}).get("days_left_out"),
        } for p in items],
        "has_model": job is not None,
        "needs_retrain": job is not None and current != set(applied),
        "days_left_out": info.get("days_left_out", 0),
        "recent_kept": bool(info.get("recent_kept")),
    }


@router.get("")
def list_periods(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _state(db, user.business_id)


@router.post("", status_code=status.HTTP_201_CREATED)
def add_period(body: PeriodIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    problem = _problem(body)
    if problem:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, problem)
    periods.add_period(db, user.business_id, body.start, body.end, body.label)
    return _state(db, user.business_id)


@router.delete("/{period_id}")
def delete_period(period_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not periods.delete_period(db, user.business_id, period_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unusual period not found.")
    return _state(db, user.business_id)
