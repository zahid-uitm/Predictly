from __future__ import annotations

from datetime import date

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_db
from app.services import analytics
from app.services.sales_repo import load_sales

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _sales(user: User, db: Session) -> pd.DataFrame:
    df = load_sales(db, user.business_id)
    if df.empty:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No sales data imported yet.")
    return df


@router.get("/overview")
def overview(start: date | None = None, end: date | None = None, days: int = Query(30, ge=1, le=730),
             user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return analytics.overview(_sales(user, db), start, end, days)


@router.get("/sales")
def sales(granularity: str = Query("day", pattern="^(day|week|month)$"), start: date | None = None,
          end: date | None = None, days: int = Query(90, ge=1, le=1100),
          user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return analytics.sales_trend(_sales(user, db), granularity, start, end, days)


@router.get("/products")
def products(start: date | None = None, end: date | None = None, days: int = Query(30, ge=1, le=730),
             limit: int = Query(50, ge=1, le=500), sort: str = Query("revenue", pattern="^(revenue|quantity|growth)$"),
             user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return analytics.products(_sales(user, db), start, end, days, limit, sort)


@router.get("/products/{product_id}")
def product_detail(product_id: str, start: date | None = None, end: date | None = None,
                   days: int = Query(90, ge=1, le=730),
                   user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        return analytics.product_detail(_sales(user, db), product_id, start, end, days)
    except LookupError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc))
