"""Explanations must describe the deployed model exactly: parts add up to the forecast."""

from __future__ import annotations

import pandas as pd
import pytest

from app.data.preprocess import daily_outlet_sales
from app.data.synthetic import generate_sales
from app.ml.baselines import SeasonalMovingAverage, SeasonalNaive
from app.ml.explain import explain_forecast, sales_drivers
from app.ml.features import build_exog
from app.ml.models import SarimaForecaster, XGBoostForecaster
from app.ml.training import SARIMAX_EXOG


@pytest.fixture(scope="module")
def y():
    # Ends before Merdeka (31 Aug) so a public holiday falls inside a short horizon.
    return daily_outlet_sales(generate_sales("2024-01-01", "2025-08-25", seed=5))["net_sales"].asfreq("D")


def _meta(y):
    return {"data_range": {"start": str(y.index.min().date()), "end": str(y.index.max().date())}}


def _future(y, h):
    return pd.date_range(y.index.max() + pd.Timedelta(days=1), periods=h, freq="D")


def _parts(day):
    return day["base"]["value"] + sum(c["value"] for c in day["contributions"])


def test_xgboost_shap_adds_up_to_forecast(y):
    ex = build_exog(pd.date_range(y.index.min(), y.index.max() + pd.Timedelta(days=14)))
    m = XGBoostForecaster("B").fit(y, ex)
    e = explain_forecast(m, _meta(y), 14, y)
    pred = m.predict(_future(y, 14), ex)
    assert e["method"] == "shap" and len(e["days"]) == 14
    for day, p in zip(e["days"], pred):
        assert day["yhat"] == pytest.approx(p, rel=1e-4)
        if not day["clipped"]:
            assert _parts(day) == pytest.approx(day["yhat"], rel=1e-3)
        assert {c["key"] for c in day["contributions"]} <= {
            "recent_days", "recent_weeks", "last_year", "trend", "weekday", "season", "public_holiday",
            "ramadan_raya", "cny", "festive", "payday"}


def test_sarimax_effects_add_up_and_flag_holiday(y):
    ex = build_exog(pd.date_range(y.index.min(), y.index.max() + pd.Timedelta(days=10)))
    m = SarimaForecaster(exog_cols=SARIMAX_EXOG).fit(y, ex)
    e = explain_forecast(m, _meta(y), 10, y)
    pred = m.predict(_future(y, 10), ex)
    for day, p in zip(e["days"], pred):
        assert day["yhat"] == pytest.approx(p, abs=0.01)  # yhat is rounded to the cent
        assert _parts(day) == pytest.approx(day["yhat"], abs=0.05)
    merdeka = next(d for d in e["days"] if str(d["date"]) == "2025-08-31")
    assert "public_holiday" in {c["key"] for c in merdeka["contributions"]}
    assert "Public holiday" in merdeka["calendar_effects_pct"]


def test_weekday_average_lists_its_source_days(y):
    m = SeasonalMovingAverage(4).fit(y)
    e = explain_forecast(m, _meta(y), 7, y)
    pred = m.predict(_future(y, 7))
    for day, p in zip(e["days"], pred):
        assert len(day["sources"]) == 4
        assert all(pd.Timestamp(s["date"]).day_of_week == pd.Timestamp(day["date"]).day_of_week for s in day["sources"])
        assert day["yhat"] == pytest.approx(p, abs=0.01)
        assert day["yhat"] == pytest.approx(sum(s["value"] for s in day["sources"]) / 4, abs=0.01)


def test_seasonal_naive_points_at_last_week(y):
    m = SeasonalNaive(7).fit(y)
    e = explain_forecast(m, _meta(y), 7, y)
    for day, p in zip(e["days"], m.predict(_future(y, 7))):
        assert day["yhat"] == pytest.approx(p, abs=0.01)
        assert (pd.Timestamp(day["date"]) - pd.Timestamp(day["sources"][0]["date"])).days % 7 == 0


def test_sales_drivers_summary(y):
    ex = build_exog(y.index)
    m = XGBoostForecaster("B").fit(y, ex)
    d = sales_drivers(m, y, ex)
    assert [w["day"] for w in d["weekday_effects"]] == ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    assert sum(r["share_pct"] for r in d["importance"]) == pytest.approx(100, abs=0.5)
    weekend = [w["avg_effect_rm"] for w in d["weekday_effects"] if w["day"] in ("Sat", "Sun")]
    weekdays = [w["avg_effect_rm"] for w in d["weekday_effects"] if w["day"] not in ("Sat", "Sun")]
    assert min(weekend) > max(weekdays)  # the synthetic cafe sells more at weekends
    assert any(e["key"] == "is_public_holiday" and e["days"] > 0 for e in d["events"])
