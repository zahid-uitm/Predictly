from datetime import date

import pandas as pd

from app.data.validation import validate_sales_csv

TODAY = date(2025, 12, 31)


def _csv(text: str) -> bytes:
    return text.strip().encode()


def test_valid_file_with_aliases_and_dayfirst_dates():
    res = validate_sales_csv(_csv("""
Date,SKU,Qty,Sales,Promo
2025-01-01,P1,3,10.50,yes
02/01/2025,P1,2,7.00,0
"""), today=TODAY)
    assert res.ok and res.summary()["valid_rows"] == 2
    assert res.data["date"].tolist() == [date(2025, 1, 1), date(2025, 1, 2)]
    assert res.data["promotion_flag"].tolist() == [1, 0]
    assert res.errors == []


def test_missing_required_column_is_fatal():
    res = validate_sales_csv(_csv("date,product_id,quantity\n2025-01-01,P1,3"), today=TODAY)
    assert res.fatal and not res.ok
    assert "net_sales" in res.errors[0].message


def test_invalid_rows_reported_with_line_numbers_and_excluded():
    res = validate_sales_csv(_csv("""
date,product_id,quantity,net_sales
2025-01-01,P1,3,10
not-a-date,P1,3,10
2025-01-03,,3,10
2025-01-04,P1,abc,10
2030-01-01,P1,1,5
"""), today=TODAY)
    lines = sorted({e.line for e in res.errors})
    assert lines == [3, 4, 5, 6]
    assert res.summary()["valid_rows"] == 1
    assert res.summary()["rejected_rows"] == 4


def test_returns_warn_and_duplicates_removed():
    res = validate_sales_csv(_csv("""
date,product_id,quantity,net_sales,discount
2025-01-01,P1,-1,-3.5,0
2025-01-01,P2,2,7,15
2025-01-01,P2,2,7,15
"""), today=TODAY)
    assert res.errors == []
    msgs = " ".join(w.message for w in res.warnings)
    assert "return" in msgs and "duplicate" in msgs and "percentage" in msgs
    assert len(res.data) == 2
    assert res.data.loc[res.data["product_id"] == "P2", "discount"].iloc[0] == 0.15


def test_empty_file():
    res = validate_sales_csv(b"", today=TODAY)
    assert res.fatal
