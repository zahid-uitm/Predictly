import numpy as np
import pandas as pd
import pytest

from app.core.config import get_settings
from app.ml import registry
from app.ml.features import build_exog
from app.ml.forecast import make_forecast
from app.ml.intervals import EmpiricalIntervals
from app.ml.models import XGBoostForecaster


@pytest.fixture
def tmp_artifacts(tmp_path, monkeypatch):
    monkeypatch.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp_path))
    get_settings.cache_clear()
    yield tmp_path
    get_settings.cache_clear()


def test_save_load_and_forecast_roundtrip(tmp_artifacts):
    idx = pd.date_range("2024-01-01", periods=420, freq="D")
    rng = np.random.default_rng(0)
    y = pd.Series(1000 * np.where(idx.day_of_week >= 5, 1.3, 1.0) * rng.lognormal(0, 0.03, len(idx)), index=idx)
    model = XGBoostForecaster("B", params={"n_estimators": 50}).fit(y, build_exog(idx))
    iv = EmpiricalIntervals(quantiles={"1-7": (0.9, 1.1), "8-14": (0.85, 1.15)}, buckets=((1, 7), (8, 14)))
    meta = {"data_range": {"start": "2024-01-01", "end": str(idx.max().date())},
            "max_horizon": 14, "intervals": iv.to_dict(), "feature_set": "B"}

    model_id = registry.save_model(model, meta)
    assert registry.latest_model_id() == model_id
    assert (tmp_artifacts / "models" / model_id / "model.joblib").exists()

    loaded, md = registry.load_model()
    fc = make_forecast(loaded, md, horizon=10)
    assert list(fc.columns) == ["date", "h", "yhat", "lower", "upper"]
    assert fc["date"].iloc[0] == idx.max() + pd.Timedelta(days=1)
    assert (fc["lower"] < fc["yhat"]).all() and (fc["yhat"] < fc["upper"]).all()
    assert fc.loc[fc.h == 9, "upper"].iloc[0] / fc.loc[fc.h == 9, "yhat"].iloc[0] == pytest.approx(1.15)

    with pytest.raises(ValueError):
        make_forecast(loaded, md, horizon=30)  # beyond max_horizon


def test_missing_model_raises(tmp_artifacts):
    with pytest.raises(FileNotFoundError):
        registry.latest_model_id()
