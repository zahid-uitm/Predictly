"""Persistence of validated sales data (always scoped by business_id)."""

from __future__ import annotations

import math

import pandas as pd
from sqlalchemy import delete, func, insert, select
from sqlalchemy.orm import Session

from app.data.validation import ValidationResult
from app.db.models import Dataset, SalesRecord

_COLUMNS = ["date", "outlet_id", "product_id", "product_name", "category", "quantity", "net_sales",
            "unit_price", "discount", "promotion_flag", "transaction_id"]


class ImportConflict(ValueError):
    pass


def _clean(v):
    if v is None or v is pd.NA or v is pd.NaT:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    return v


def store_import(
    db: Session, business_id: int, result: ValidationResult, filename: str,
    mode: str = "replace", is_synthetic: bool = False,
) -> Dataset:
    data = result.data
    if mode not in {"replace", "append"}:
        raise ValueError("mode must be 'replace' or 'append'")
    if mode == "append":
        lo, hi = db.execute(select(func.min(SalesRecord.date), func.max(SalesRecord.date))
                            .where(SalesRecord.business_id == business_id)).one()
        if lo is not None and not (data["date"].max() < lo or data["date"].min() > hi):
            raise ImportConflict(f"Appended data overlaps existing dates {lo}..{hi}. Use mode=replace or upload only new dates.")
    else:
        db.execute(delete(SalesRecord).where(SalesRecord.business_id == business_id))
        db.execute(delete(Dataset).where(Dataset.business_id == business_id))

    summary = result.summary()
    ds = Dataset(business_id=business_id, filename=filename[:300], rows=len(data),
                 date_min=data["date"].min(), date_max=data["date"].max(),
                 is_synthetic=is_synthetic, summary=summary)
    db.add(ds)
    db.flush()

    cols = [c for c in _COLUMNS if c in data.columns]
    records = []
    for row in data[cols].itertuples(index=False):
        rec = {c: _clean(v) for c, v in zip(cols, row)}
        rec["business_id"], rec["dataset_id"] = business_id, ds.id
        if rec.get("promotion_flag") is not None:
            rec["promotion_flag"] = int(rec["promotion_flag"])
        records.append(rec)
    for i in range(0, len(records), 5000):
        db.execute(insert(SalesRecord), records[i:i + 5000])
    db.commit()
    return ds


def load_sales(db: Session, business_id: int) -> pd.DataFrame:
    stmt = select(*[getattr(SalesRecord, c) for c in _COLUMNS]).where(SalesRecord.business_id == business_id)
    df = pd.DataFrame(db.execute(stmt).all(), columns=_COLUMNS)
    if df.empty:
        return df
    for c in ("transaction_id", "product_name", "category"):
        if df[c].isna().all():
            df = df.drop(columns=c)
    for c in ("unit_price", "discount", "promotion_flag"):
        if df[c].isna().all():
            df = df.drop(columns=c)
    return df


def has_sales(db: Session, business_id: int) -> bool:
    return db.execute(select(SalesRecord.id).where(SalesRecord.business_id == business_id).limit(1)).first() is not None
