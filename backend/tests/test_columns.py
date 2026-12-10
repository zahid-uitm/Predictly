"""Sales exports in the shapes real POS systems produce must be recognised without renaming any column."""

from datetime import date

import pandas as pd
import pytest

from app.data.columns import detect_mapping, parse_dates, parse_number, read_table, signature
from app.data.validation import validate_sales_csv

TODAY = date(2026, 12, 31)


def _csv(text: str) -> bytes:
    return text.strip().encode()


def test_report_with_title_lines_rm_amounts_times_and_a_total_row():
    res = validate_sales_csv(_csv("""
Sales Report by Item
Kopi Corner (Bangsar),,,,,,,,,
Period: 01/12/2026 - 02/12/2026,,,,,,,,,
Date/Time,Receipt No,Item,SKU,Category,Qty,Unit Price (RM),Discount (RM),Gross Sales (RM),Net Sales (RM)
01/12/2026 08:15,R0001,Teh Tarik,TT01,Drinks,2,RM 4.00,RM 0.00,RM 8.00,RM 8.00
01/12/2026 12:40,R0002,Nasi Lemak Ayam,NL02,Food,1,RM 12.50,RM 1.25,RM 12.50,RM 11.25
02/12/2026 09:05 PM,R0003,Teh Tarik,TT01,Drinks,1,RM 4.00,RM 0.00,RM 4.00,RM 4.00
,,,,Total,4,,RM 1.25,"RM 1,224.50","RM 1,223.25"
"""), today=TODAY)
    assert res.ok, res.issues
    f = res.mapping["fields"]
    assert f == {
        "date": "Date/Time", "transaction_id": "Receipt No", "product_name": "Item", "product_id": "SKU",
        "category": "Category", "quantity": "Qty", "unit_price": "Unit Price (RM)", "gross_sales": "Gross Sales (RM)",
        "net_sales": "Net Sales (RM)",
    }
    assert "Discount (RM)" in res.mapping["unused"]   # money off in RM is not a discount rate
    assert all(c == "high" for c in res.mapping["confidence"].values())
    assert len(res.data) == 3 and res.errors == []
    assert res.data["net_sales"].tolist() == [11.25, 8.0, 4.0]   # sorted by date, then item code
    assert res.data["date"].tolist() == [date(2026, 12, 1), date(2026, 12, 1), date(2026, 12, 2)]
    assert any("total line" in w.message for w in res.warnings)
    assert res.summary()["total_rows"] == 3 and res.summary()["rejected_rows"] == 0   # the total line is not a sale
    assert any("title line" in n for n in res.notes)


def test_malay_headers_and_month_names_without_an_item_code():
    res = validate_sales_csv(_csv("""
Tarikh,Nama Item,Kuantiti,Jumlah (RM)
5 Ogos 2026,Roti Canai,30,"45.00"
5 Ogos 2026,Teh O Ais,22,"55.00"
10 Dis 2026,Roti Canai,28,"42.00"
"""), today=TODAY)
    assert res.ok, res.issues
    assert res.mapping["fields"] == {"date": "Tarikh", "product_name": "Nama Item", "quantity": "Kuantiti",
                                     "net_sales": "Jumlah (RM)"}
    assert res.data["date"].tolist() == [date(2026, 8, 5), date(2026, 8, 5), date(2026, 12, 10)]
    assert set(res.data["product_id"]) == {"Roti Canai", "Teh O Ais"}    # the name stands in for the code
    assert any("identified by their name" in n for n in res.notes)


def test_us_dates_semicolons_and_negative_discounts():
    res = validate_sales_csv(_csv("""
Date;Item;Qty;Gross Sales;Discounts;Net Sales
11/28/2026;Latte;3;$31.50;-1.50;30.00
11/29/2026;Latte;2;21.00;0.00;21.00
"""), today=TODAY)
    assert res.ok, res.issues
    assert res.data["date"].tolist() == [date(2026, 11, 28), date(2026, 11, 29)]
    assert "discount" not in res.mapping["fields"]
    assert res.mapping["fields"]["net_sales"] == "Net Sales"


def test_sales_worked_out_from_quantity_and_price():
    res = validate_sales_csv(_csv("""
date,item,qty,price
2026-12-01,Kaya Toast,4,3.50
2026-12-01,Milo Ais,2,5.00
"""), today=TODAY)
    assert res.ok, res.issues
    assert res.data["net_sales"].tolist() == [14.0, 10.0]
    assert any("quantity x unit price" in n for n in res.notes)


def test_gross_sales_used_when_there_is_no_net_figure():
    res = validate_sales_csv(_csv("""
Business Date,Menu Item,Units Sold,Gross Sales
2026-12-01,Mee Goreng,10,85.00
"""), today=TODAY)
    assert res.ok, res.issues
    assert res.data["net_sales"].tolist() == [85.0]
    assert any("gross sales" in n for n in res.notes)


def test_keyword_matches_are_marked_for_the_owner_to_check():
    frame = read_table(_csv("""
When sold,Product sold today,Qty (pcs) out,Takings
2026-12-01,Kopi,3,7.50
2026-12-02,Kopi,4,10.00
""")).frame
    m = detect_mapping(frame)
    assert m.columns["date"] == "When sold" and m.confidence["date"] == "low"      # found by its dates
    assert m.columns["product_name"] == "Product sold today" and m.confidence["product_name"] == "low"
    assert m.columns["quantity"] == "Qty (pcs) out" and m.confidence["quantity"] == "low"
    assert "net_sales" not in m.columns        # "Takings" is not a name it knows: the owner picks it


def test_owner_choice_overrides_detection():
    content = _csv("""
When sold,Product sold today,Qty (pcs) out,Takings
2026-12-01,Kopi,3,7.50
""")
    assert validate_sales_csv(content, today=TODAY).fatal       # sales column unknown
    res = validate_sales_csv(content, today=TODAY, source="owner", columns={
        "date": "When sold", "product_name": "Product sold today", "quantity": "Qty (pcs) out", "net_sales": "Takings"})
    assert res.ok and res.mapping["source"] == "owner"
    assert res.data["net_sales"].tolist() == [7.5]


def test_owner_choice_must_name_real_columns_once():
    content = _csv("date,item,qty,sales\n2026-12-01,Kopi,3,7.50")
    assert validate_sales_csv(content, today=TODAY, columns={"date": "Day"}).fatal
    assert validate_sales_csv(content, today=TODAY, columns={"quantity": "qty", "net_sales": "qty"}).fatal
    assert validate_sales_csv(content, today=TODAY, columns={"colour": "item"}).fatal


def test_error_lines_point_at_the_file_after_title_lines():
    res = validate_sales_csv(_csv("""
My Cafe sales
date,item,qty,sales
2026-12-01,Kopi,3,7.50
2026-12-02,Kopi,lots,7.50
"""), today=TODAY)
    assert [e.line for e in res.errors] == [4]


@pytest.mark.parametrize("raw,expected", [
    ("RM 1,234.50", 1234.5), ("rm12", 12.0), ("(5.00)", -5.0), ("15%", 15.0), ("MYR 3", 3.0), ("", None),
    ("abc", None),
])
def test_parse_number(raw, expected):
    assert parse_number(raw) == expected


@pytest.mark.parametrize("raw,expected", [
    ("2026-12-10T14:30:00+08:00", date(2026, 12, 10)), ("10/12/2026 2:30 PM", date(2026, 12, 10)),
    ("10 Dec 2026, 14:30", date(2026, 12, 10)), ("Dec 10, 2026", date(2026, 12, 10)),
    ("10-Dec-26", date(2026, 12, 10)), ("1 Mac 2026", date(2026, 3, 1)), ("10.12.2026", date(2026, 12, 10)),
])
def test_parse_dates(raw, expected):
    assert parse_dates(pd.Series([raw])).iloc[0].date() == expected


def test_day_first_unless_the_data_proves_otherwise():
    assert parse_dates(pd.Series(["03/04/2026"])).iloc[0].date() == date(2026, 4, 3)
    us = parse_dates(pd.Series(["03/04/2026", "03/25/2026"]))
    assert [d.date() for d in us] == [date(2026, 3, 4), date(2026, 3, 25)]


def test_signature_ignores_order_case_and_units():
    assert signature(["Date", "Qty", "Net Sales (RM)"]) == signature(["net sales", "QTY", "date"])
    assert signature(["Date", "Qty"]) != signature(["Date", "Qty", "Item"])
