"""The owner's choice of file columns: read it from a request, and remember it per business and file layout."""

from __future__ import annotations

import json

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import ColumnLayout


def owner_columns(raw: str | None) -> dict[str, str] | None:
    """The owner's choice of columns, sent as JSON {"date": "Tarikh", ...}; empty choices are left out."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "columns must be a JSON object")
    if not isinstance(data, dict) or not all(isinstance(k, str) and (v is None or isinstance(v, str))
                                             for k, v in data.items()):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "columns must map field names to column names")
    return {k: v for k, v in data.items() if v}


def saved_columns(db: Session, business_id: int, sig: str, headers: list[str], fields: list[str]) -> dict[str, str] | None:
    layout = db.execute(select(ColumnLayout).where(ColumnLayout.business_id == business_id,
                                                   ColumnLayout.signature == sig)).scalar_one_or_none()
    if layout and all(c in headers for c in layout.columns.values()) and all(f in fields for f in layout.columns):
        return dict(layout.columns)
    return None


def save_columns(db: Session, business_id: int, sig: str, fields: dict[str, str]) -> None:
    layout = db.execute(select(ColumnLayout).where(ColumnLayout.business_id == business_id,
                                                   ColumnLayout.signature == sig)).scalar_one_or_none()
    if layout is None:
        db.add(ColumnLayout(business_id=business_id, signature=sig, columns=dict(fields)))
    else:
        layout.columns = dict(fields)
