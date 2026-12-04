"""Preprocessing: turn validated line-level sales into clean daily series.

Key rule (Predictly.md §11.1): distinguish *missing observations* from *zero sales*.
    - A date with no rows at all for an outlet is treated as CLOSED / MISSING
      (``is_open = 0``); its sales are NaN, not 0.
    - On an open date, a product with no rows sold ZERO units.
"""

from __future__ import annotations

import pandas as pd


def daily_outlet_sales(df: pd.DataFrame, outlet_id: str | None = None) -> pd.DataFrame:
    """Business-level daily totals with a continuous date index.

    Columns: net_sales, quantity, transactions (if transaction_id present else NaN),
    is_open, promo_share (share of rows on promotion, if available).
    """
    d = _filter_outlet(df, outlet_id)
    d = d.assign(date=pd.to_datetime(d["date"]))
    agg = {"net_sales": ("net_sales", "sum"), "quantity": ("quantity", "sum")}
    if "transaction_id" in d and d["transaction_id"].notna().any():
        agg["transactions"] = ("transaction_id", "nunique")
    if "promotion_flag" in d:
        agg["promo_share"] = ("promotion_flag", "mean")
    daily = d.groupby("date").agg(**agg)

    full = pd.date_range(daily.index.min(), daily.index.max(), freq="D", name="date")
    daily = daily.reindex(full)
    daily["is_open"] = daily["net_sales"].notna().astype(int)
    if "transactions" not in daily:
        daily["transactions"] = float("nan")
    return daily


def daily_product_sales(df: pd.DataFrame, outlet_id: str | None = None) -> pd.DataFrame:
    """Long table (date, product_id) with zeros on open days and NaN on closed days."""
    d = _filter_outlet(df, outlet_id)
    d = d.assign(date=pd.to_datetime(d["date"]))
    cols = {"quantity": "sum", "net_sales": "sum"}
    if "promotion_flag" in d:
        cols["promotion_flag"] = "max"
    if "discount" in d:
        cols["discount"] = "max"
    g = d.groupby(["date", "product_id"]).agg(cols)

    dates = pd.date_range(g.index.get_level_values(0).min(), g.index.get_level_values(0).max(), freq="D")
    open_days = set(g.index.get_level_values(0).unique())
    products = sorted(g.index.get_level_values(1).unique())
    full = pd.MultiIndex.from_product([dates, products], names=["date", "product_id"])
    g = g.reindex(full)

    is_open = g.index.get_level_values(0).isin(open_days)
    fill_cols = [c for c in g.columns]
    g.loc[is_open, fill_cols] = g.loc[is_open, fill_cols].fillna(0)
    g["is_open"] = is_open.astype(int)
    return g.reset_index()


def product_catalog(df: pd.DataFrame) -> pd.DataFrame:
    """Latest known name/category/price per product."""
    cols = [c for c in ("product_name", "category", "unit_price") if c in df]
    d = df.sort_values("date")
    cat = d.groupby("product_id")[cols].last() if cols else pd.DataFrame(index=d["product_id"].unique())
    return cat.reset_index()


def _filter_outlet(df: pd.DataFrame, outlet_id: str | None) -> pd.DataFrame:
    if outlet_id is not None and "outlet_id" in df:
        df = df[df["outlet_id"] == outlet_id]
    if df.empty:
        raise ValueError("No sales rows for the requested outlet.")
    return df
