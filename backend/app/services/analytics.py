"""Descriptive analytics computed from a business's validated sales rows.

Default reporting period = the last ``days`` days *of the data* (not of today),
so historical uploads still show meaningful dashboards.
"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

from app.data.calendar_my import build_calendar
from app.data.preprocess import daily_outlet_sales


def _period(df: pd.DataFrame, start: date | None, end: date | None, days: int) -> tuple[date, date]:
    data_end = df["date"].max()
    end = min(end or data_end, data_end)
    start = start or (end - timedelta(days=days - 1))
    if start > end:
        raise ValueError("start must be on or before end")
    return start, end


def _slice(df: pd.DataFrame, start: date, end: date) -> pd.DataFrame:
    return df[(df["date"] >= start) & (df["date"] <= end)]


def _kpis(d: pd.DataFrame) -> dict:
    revenue = float(d["net_sales"].sum())
    open_days = int(d["date"].nunique())
    tx = int(d["transaction_id"].nunique()) if "transaction_id" in d and d["transaction_id"].notna().any() else None
    return {
        "revenue": round(revenue, 2),
        "quantity": float(d["quantity"].sum()),
        "transactions": tx,
        "avg_order_value": round(revenue / tx, 2) if tx else None,
        "open_days": open_days,
        "avg_daily_revenue": round(revenue / open_days, 2) if open_days else None,
    }


def _growth(cur, prev):
    if cur is None or prev in (None, 0):
        return None
    return round((cur - prev) / abs(prev) * 100, 2)


def overview(df: pd.DataFrame, start: date | None = None, end: date | None = None, days: int = 30) -> dict:
    start, end = _period(df, start, end, days)
    length = (end - start).days + 1
    p_end = start - timedelta(days=1)
    p_start = p_end - timedelta(days=length - 1)
    cur, prev = _kpis(_slice(df, start, end)), _kpis(_slice(df, p_start, p_end))
    has_prev = prev["open_days"] > 0
    daily = daily_outlet_sales(_slice(df, start, end)) if len(_slice(df, start, end)) else pd.DataFrame()
    return {
        "period": {"start": start, "end": end, "days": length},
        "previous_period": {"start": p_start, "end": p_end},
        "data_range": {"start": df["date"].min(), "end": df["date"].max()},
        "kpis": cur,
        "previous_kpis": prev if has_prev else None,
        "growth_pct": {k: _growth(cur[k], prev[k]) for k in ("revenue", "quantity", "transactions",
                                                              "avg_order_value", "avg_daily_revenue")} if has_prev else None,
        "daily": [{"date": d.date(), "net_sales": None if np.isnan(v) else round(float(v), 2)}
                  for d, v in daily["net_sales"].items()] if len(daily) else [],
    }


def sales_trend(df: pd.DataFrame, granularity: str = "day", start: date | None = None,
                end: date | None = None, days: int = 90) -> dict:
    rule = {"day": "D", "week": "W-MON", "month": "MS"}.get(granularity)
    if rule is None:
        raise ValueError("granularity must be day, week or month")
    start, end = _period(df, start, end, days)
    d = _slice(df, start, end).copy()
    if d.empty:
        return {"period": {"start": start, "end": end}, "granularity": granularity, "series": [],
                "weekday_profile": [], "categories": [], "peak_day": None}
    d["date"] = pd.to_datetime(d["date"])
    daily = d.groupby("date")[["net_sales", "quantity"]].sum()
    if rule == "W-MON":
        series = daily.resample("W-MON", label="left", closed="left").sum()
    else:
        series = daily.resample(rule).sum()
    cal = build_calendar(daily.index.min(), daily.index.max())
    wd = daily.join(cal[["day_of_week"]]).groupby("day_of_week")["net_sales"].mean()
    names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    cats = []
    if "category" in d:
        c = d.groupby("category")["net_sales"].sum().sort_values(ascending=False)
        total = c.sum()
        cats = [{"category": k, "revenue": round(float(v), 2), "share_pct": round(float(v / total * 100), 2)}
                for k, v in c.items()]
    peak = daily["net_sales"].idxmax()
    return {
        "period": {"start": start, "end": end},
        "granularity": granularity,
        "series": [{"period_start": i.date(), "net_sales": round(float(r.net_sales), 2), "quantity": float(r.quantity)}
                   for i, r in series.iterrows()],
        "weekday_profile": [{"day": names[int(k)], "avg_net_sales": round(float(v), 2)} for k, v in wd.items()],
        "categories": cats,
        "peak_day": {"date": peak.date(), "net_sales": round(float(daily.loc[peak, "net_sales"]), 2)},
    }


def products(df: pd.DataFrame, start: date | None = None, end: date | None = None,
             days: int = 30, limit: int = 50, sort: str = "revenue") -> dict:
    if sort not in {"revenue", "quantity", "growth"}:
        raise ValueError("sort must be revenue, quantity or growth")
    start, end = _period(df, start, end, days)
    length = (end - start).days + 1
    p_end = start - timedelta(days=1)
    p_start = p_end - timedelta(days=length - 1)
    cur, prev = _slice(df, start, end), _slice(df, p_start, p_end)
    keys = ["product_id"] + [c for c in ("product_name", "category") if c in df]
    meta = df.sort_values("date").groupby("product_id")[keys[1:]].last() if len(keys) > 1 else None
    g = cur.groupby("product_id").agg(quantity=("quantity", "sum"), revenue=("net_sales", "sum"))
    pg = prev.groupby("product_id")["net_sales"].sum()
    total = g["revenue"].sum()
    g["share_pct"] = g["revenue"] / total * 100 if total else 0.0
    g["growth_pct"] = [(_growth(r, pg.get(i)) if i in pg.index else None) for i, r in g["revenue"].items()]
    if sort == "growth":
        g = g.sort_values("growth_pct", ascending=False, na_position="last")
    else:
        g = g.sort_values(sort, ascending=False)
    g["rank"] = range(1, len(g) + 1)
    if meta is not None:
        g = g.join(meta)
    items = []
    for pid, r in g.head(limit).iterrows():
        items.append({
            "product_id": pid,
            "product_name": r.get("product_name") if "product_name" in g else None,
            "category": r.get("category") if "category" in g else None,
            "quantity": float(r["quantity"]), "revenue": round(float(r["revenue"]), 2),
            "share_pct": round(float(r["share_pct"]), 2),
            "growth_pct": None if r["growth_pct"] is None or pd.isna(r["growth_pct"]) else float(r["growth_pct"]),
            "rank": int(r["rank"]),
        })
    return {"period": {"start": start, "end": end}, "previous_period": {"start": p_start, "end": p_end},
            "total_products": int(len(g)), "items": items}
