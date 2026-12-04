import numpy as np
import pandas as pd
import pytest

from app.ml.backtest import EvaluationPlan, rolling_origin
from app.ml.baselines import MovingAverage, SeasonalMovingAverage, SeasonalNaive
from app.ml.features import build_exog, make_features, target_features
from app.ml.metrics import interval_coverage, mae, rmse, wape


# ---------------- metrics
def test_metrics_basic_and_nan_ignored():
    t = [10, 20, np.nan, 30]
    p = [12, 18, 99, 30]
    assert mae(t, p) == pytest.approx(4 / 3)
    assert rmse(t, p) == pytest.approx(np.sqrt(8 / 3))
    assert wape(t, p) == pytest.approx(4 / 60)


def test_wape_undefined_when_zero_denominator():
    assert wape([0, 0], [1, 2]) is None


def test_interval_coverage():
    c = interval_coverage([1, 5, 10], [0, 6, 9], [2, 7, 11])
    assert c["coverage"] == pytest.approx(2 / 3) and c["mean_width"] == pytest.approx(5 / 3)


# ---------------- features: no leakage
def _series(n=400, start="2023-01-01"):
    idx = pd.date_range(start, periods=n, freq="D")
    return pd.Series(np.arange(n, dtype=float), index=idx)


def test_target_features_use_only_past():
    y = _series()
    f = target_features(y)
    t = y.index[100]
    assert f.loc[t, "lag_1"] == y.iloc[99]
    assert f.loc[t, "lag_7"] == y.iloc[93]
    assert f.loc[t, "roll_mean_7"] == pytest.approx(y.iloc[93:100].mean())
    # changing y_t must not change any feature at t
    y2 = y.copy()
    y2.iloc[100] = 1e9
    pd.testing.assert_series_equal(target_features(y2).loc[t], f.loc[t])


def test_feature_sets_and_missing_exog():
    y = _series()
    ex = build_exog(y.index)
    X = make_features(y, ex, "B")
    assert "is_ramadan" in X and "rain_mm" not in X
    with pytest.raises(ValueError):
        make_features(y, ex, "C")  # needs weather


# ---------------- baselines
def test_seasonal_naive_skips_closed_days():
    idx = pd.date_range("2024-01-01", periods=21, freq="D")
    y = pd.Series(np.arange(21, dtype=float), index=idx)
    y.iloc[14] = np.nan  # closed exactly one week before the forecast date
    m = SeasonalNaive(7).fit(y)
    pred = m.predict(pd.date_range("2024-01-22", periods=2))
    assert pred.iloc[0] == y.iloc[7]   # skipped back 2 weeks
    assert pred.iloc[1] == y.iloc[15]


def test_seasonal_naive_long_horizon_repeats_last_week():
    idx = pd.date_range("2024-01-01", periods=14, freq="D")
    y = pd.Series(np.arange(14, dtype=float), index=idx)
    pred = SeasonalNaive(7).fit(y).predict(pd.date_range("2024-01-15", periods=14))
    assert list(pred) == list(y.iloc[7:]) * 2


def test_moving_averages():
    idx = pd.date_range("2024-01-01", periods=28, freq="D")
    y = pd.Series(np.arange(28, dtype=float), index=idx)
    assert MovingAverage(7).fit(y).predict(idx[:1]).iloc[0] == pytest.approx(y.iloc[-7:].mean())
    swa = SeasonalMovingAverage(2).fit(y).predict(pd.date_range("2024-01-29", periods=1))
    assert swa.iloc[0] == pytest.approx((y.iloc[21] + y.iloc[14]) / 2)


# ---------------- backtest
def test_plan_periods_and_origins_do_not_overlap_test():
    y = _series(n=900)
    plan = EvaluationPlan(test_days=91, val_days=364, step_days=7, min_train_days=365)
    p = plan.periods(y.index)
    assert p["test_end"] == y.index.max()
    assert (p["test_start"] - p["val_end"]).days == 1
    for h in (7, 30):
        origins = plan.origins(y.index, h, "val")
        assert origins[0] == p["val_start"] - pd.Timedelta(days=1)
        assert max(origins) + pd.Timedelta(days=h) <= p["val_end"]


def test_plan_rejects_short_history():
    with pytest.raises(ValueError):
        EvaluationPlan().periods(_series(n=300).index)


def test_rolling_origin_never_sees_future():
    y = _series(n=60)

    class Spy(MovingAverage):
        seen = []

        def fit(self, hist, exog=None):
            Spy.seen.append(hist.index.max())
            return super().fit(hist)

    origins = [y.index[30], y.index[40]]
    res = rolling_origin(y, lambda: Spy(7), 5, origins)
    assert Spy.seen == origins
    assert len(res.predictions) == 10
    assert res.predictions["h"].tolist() == [1, 2, 3, 4, 5] * 2
    assert (res.predictions["date"] > res.predictions["origin"]).all()
