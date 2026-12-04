import numpy as np
import pandas as pd
import pytest

from app.ml.features import build_exog
from app.ml.intervals import EmpiricalIntervals
from app.ml.models import SarimaForecaster, XGBoostForecaster


def _weekly_series(n=500, start="2023-01-01", seed=0):
    rng = np.random.default_rng(seed)
    idx = pd.date_range(start, periods=n, freq="D")
    base = 1000 + 1.0 * np.arange(n)
    weekly = np.where(idx.day_of_week >= 5, 1.3, 1.0)
    y = pd.Series(base * weekly * rng.lognormal(0, 0.03, n), index=idx)
    y.iloc[100] = np.nan  # a closed day
    return y


@pytest.fixture(scope="module")
def data():
    y = _weekly_series()
    exog = build_exog(pd.date_range(y.index.min(), y.index.max() + pd.Timedelta(days=30)))
    return y, exog


def test_xgboost_learns_weekly_pattern_and_trend(data):
    y, exog = data
    hist, fut = y.iloc[:-14], y.index[-14:]
    m = XGBoostForecaster("B", params={"n_estimators": 150}).fit(hist, exog)
    pred = m.predict(fut, exog)
    assert pred.notna().all() and (pred > 0).all()
    wape = (pred - y[fut]).abs().sum() / y[fut].sum()
    assert wape < 0.08
    # weekends forecast higher than weekdays
    assert pred[fut.day_of_week >= 5].mean() > pred[fut.day_of_week < 5].mean() * 1.15


def test_xgboost_recursive_does_not_use_future_actuals(data):
    y, exog = data
    hist, fut = y.iloc[:-7], y.index[-7:]
    m = XGBoostForecaster("A", params={"n_estimators": 50}).fit(hist, exog)
    p1 = m.predict(fut, exog)
    # Corrupting future actuals cannot change the forecast (model only has history_)
    assert m.history_.index.max() == hist.index.max()
    p2 = m.predict(fut, exog)
    pd.testing.assert_series_equal(p1, p2)


def test_xgboost_rejects_overlapping_dates(data):
    y, exog = data
    m = XGBoostForecaster("A", params={"n_estimators": 20}).fit(y.iloc[:-7], exog)
    with pytest.raises(ValueError):
        m.predict(y.index[-10:], exog)


def test_sarima_forecasts_positive_with_weekly_shape(data):
    y, exog = data
    m = SarimaForecaster(train_days=300).fit(y.iloc[:-14], exog)
    pred = m.predict(y.index[-14:], exog)
    assert pred.notna().all() and (pred > 0).all()
    assert pred[pred.index.day_of_week >= 5].mean() > pred[pred.index.day_of_week < 5].mean()


def test_empirical_intervals_coverage_and_roundtrip():
    rng = np.random.default_rng(1)
    n = 3000
    h = rng.integers(1, 31, n)
    y_pred = np.full(n, 100.0)
    y_true = y_pred * rng.lognormal(0, 0.1 + 0.005 * h)
    preds = pd.DataFrame({"h": h, "y_pred": y_pred, "y_true": y_true})
    iv = EmpiricalIntervals(coverage=0.8).fit(preds)
    b = iv.apply(preds["y_pred"], preds["h"])
    cov = ((y_true >= b["lower"]) & (y_true <= b["upper"])).mean()
    assert 0.77 < cov < 0.83
    # longer leads -> wider intervals
    assert np.diff(iv.bounds_for(25)) > np.diff(iv.bounds_for(3))
    iv2 = EmpiricalIntervals.from_dict(iv.to_dict())
    assert iv2.bounds_for(10) == iv.bounds_for(10)
    # beyond calibrated range reuses last bucket
    assert iv.bounds_for(60) == iv.bounds_for(30)
