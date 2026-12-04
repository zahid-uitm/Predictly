import pandas as pd

from app.data.preprocess import daily_outlet_sales, daily_product_sales
from app.data.synthetic import MENU, generate_sales
from app.data.validation import validate_sales


def test_synthetic_roundtrip_through_validation():
    sales = generate_sales("2024-01-01", "2024-06-30", seed=1)
    assert set(sales["product_id"]) == {p.product_id for p in MENU}
    res = validate_sales(sales.astype(str))
    assert res.ok and res.errors == []
    assert len(res.data) == len(sales)


def test_closed_days_are_missing_not_zero():
    sales = generate_sales("2024-03-01", "2024-04-30", seed=1)
    daily = daily_outlet_sales(sales)
    # Hari Raya 2024-04-10/11 -> outlet closed in the simulator
    assert daily.loc["2024-04-10", "is_open"] == 0
    assert pd.isna(daily.loc["2024-04-10", "net_sales"])
    assert daily.loc["2024-04-09", "is_open"] == 1

    prod = daily_product_sales(sales)
    closed = prod[prod["date"] == "2024-04-10"]
    assert closed["quantity"].isna().all()
    open_ = prod[prod["date"] == "2024-04-09"]
    assert open_["quantity"].notna().all()
