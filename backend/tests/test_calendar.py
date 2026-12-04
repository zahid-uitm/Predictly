from datetime import date

import pytest

from app.data.calendar_my import build_calendar, public_holidays, ramadan_periods


def test_fixed_and_variable_holidays():
    hols = public_holidays(date(2024, 1, 1), date(2024, 12, 31))
    assert hols[date(2024, 8, 31)] == "National Day"
    assert hols[date(2024, 4, 10)] == "Hari Raya Aidilfitri"
    assert hols[date(2024, 2, 10)] == "Chinese New Year"
    assert hols[date(2024, 10, 31)] == "Deepavali"


def test_ramadan_ends_day_before_raya():
    for start, end in ramadan_periods():
        assert 28 <= (end - start).days + 1 <= 30


def test_calendar_features():
    cal = build_calendar("2024-03-01", "2024-04-30")
    assert cal.loc["2024-04-09", "is_ramadan"] == 1
    assert cal.loc["2024-04-10", "is_ramadan"] == 0
    assert cal.loc["2024-04-09", "days_to_hari_raya"] == 1
    assert cal.loc["2024-04-09", "is_hari_raya_eve_week"] == 1
    assert cal.loc["2024-03-02", "is_weekend"] == 1  # Saturday
    assert cal["is_public_holiday"].sum() >= 3


def test_out_of_range_rejected():
    with pytest.raises(ValueError):
        build_calendar("2020-01-01", "2020-02-01")
