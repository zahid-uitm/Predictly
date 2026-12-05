"""Unusual periods (left out of training) and drift warnings (sales outside the previous forecast's ranges)."""

from __future__ import annotations

import os
from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.data.synthetic import generate_sales
from app.db.session import reset_engine
from app.ml.drift import check_drift
from app.services.modeling import _same_history
from app.services.periods import apply_mask, mask_for


# ------------------------------------------------------------------------------------------------ unit
def _fc(days=7, yhat=100.0):
    d = pd.date_range("2025-06-01", periods=days, freq="D")
    return pd.DataFrame({"date": d, "yhat": yhat, "lower": yhat * 0.85, "upper": yhat * 1.15})


def test_drift_ok_when_sales_stay_in_range():
    f = _fc()
    actual = pd.Series([100, 95, 110, 90, 105, 120, 100.0], index=f["date"])  # one day above
    r = check_drift(f, actual)
    assert r["status"] == "ok" and r["outside"] == 1 and r["days_checked"] == 7 and r["direction"] is None


def test_drift_flags_a_slump():
    f = _fc()
    actual = pd.Series([95, 60, 55, 58, 100, 50, 52.0], index=f["date"])
    r = check_drift(f, actual)
    assert r["status"] == "drift" and r["direction"] == "lower" and r["below"] == 5 and r["gap_pct"] < -25
    assert len(r["points"]) == 7


def test_drift_flags_three_latest_days_outside():
    f = _fc(10)
    actual = pd.Series([100.0] * 7 + [150, 160, 170], index=f["date"])
    r = check_drift(f, actual)
    assert r["status"] == "drift" and r["direction"] == "higher"


def test_drift_needs_three_open_days():
    f = _fc(4)
    actual = pd.Series([40, np.nan, np.nan, 40.0], index=f["date"])
    assert check_drift(f, actual) is None


def _period(pid, start, end, label="Lockdown"):
    return SimpleNamespace(id=pid, start=date.fromisoformat(start), end=date.fromisoformat(end), label=label)


def test_mask_leaves_out_marked_days_only():
    y = pd.Series(100.0, index=pd.date_range("2025-01-01", "2025-06-30", freq="D"))
    info = mask_for([_period(1, "2025-03-01", "2025-03-10"), _period(2, "2024-12-01", "2025-01-02")], y)
    assert info["days_left_out"] == 12 and not info["recent_kept"]
    assert [p["days_left_out"] for p in info["periods"]] == [10, 2]
    m = apply_mask(y, info)
    assert m.isna().sum() == 12 and np.isnan(m["2025-03-05"]) and m["2025-03-11"] == 100


def test_recent_days_are_kept_when_too_few_would_remain():
    y = pd.Series(100.0, index=pd.date_range("2025-01-01", "2025-06-30", freq="D"))
    short = mask_for([_period(1, "2025-06-24", "2025-06-30")], y)      # last 7 days: 21 remain -> left out
    assert short["days_left_out"] == 7 and not short["recent_kept"]
    long = mask_for([_period(1, "2025-05-01", "2025-06-30")], y)       # covers the last 4 weeks -> kept
    assert long["recent_kept"] and long["days_left_out"] == 33          # May 1 - Jun 2 left out; Jun 3+ kept
    assert all(d < "2025-06-03" for d in long["dates"])


def test_same_history_guard():
    y = pd.Series([10.0, np.nan, 12.0], index=pd.date_range("2025-01-01", periods=3))
    rec = {"2025-01-01": 10.0, "2025-01-02": None, "2025-01-03": 12.0}
    assert _same_history(y, rec)
    assert not _same_history(y * 2, rec)
    assert not _same_history(y, {**rec, "2025-01-02": 5.0})


# ------------------------------------------------------------------------------------------------ journeys
@pytest.fixture
def env(tmp_path):
    mp = pytest.MonkeyPatch()
    db_url = os.environ.get("PREDICTLY_TEST_DATABASE_URL") or f"sqlite:///{(tmp_path / 'u.db').as_posix()}"
    mp.setenv("PREDICTLY_DATABASE_URL", db_url)
    mp.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp_path / "artifacts"))
    get_settings.cache_clear()
    reset_engine()
    from app.db import models  # noqa: F401
    from app.db.session import Base, get_engine

    Base.metadata.drop_all(get_engine())
    from app.main import create_app

    yield lambda: TestClient(create_app())
    Base.metadata.drop_all(get_engine())
    reset_engine()
    get_settings.cache_clear()
    mp.undo()


def _register(c, email):
    r = c.post("/auth/register", json={"email": email, "password": "s3cret-pass", "business_name": "Kedai Ujian"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _import(c, h, df, **params):
    q = "&".join(f"{k}={v}" for k, v in params.items())
    r = c.post(f"/datasets/import?{q}", headers=h, files={"file": ("s.csv", df.to_csv(index=False).encode(), "text/csv")})
    assert r.status_code == 200, r.text
    return r.json()


def _scale(df, start, end, factor):
    d = df.copy()
    m = (d["date"] >= date.fromisoformat(start)) & (d["date"] <= date.fromisoformat(end))
    d.loc[m, "quantity"] = (d.loc[m, "quantity"] * factor).round()
    d.loc[m, "net_sales"] = (d.loc[m, "net_sales"] * factor).round(2)
    return d[d["quantity"] > 0]


def test_marking_a_lockdown_leaves_it_out_after_retraining(env):
    df = _scale(generate_sales("2025-01-01", "2025-06-15", seed=4), "2025-03-01", "2025-03-21", 0.3)
    with env() as c:
        h = _register(c, "lock@kedai.my")
        _import(c, h, df)
        s = c.get("/periods", headers=h).json()
        assert s == {"items": [], "has_model": True, "needs_retrain": False, "days_left_out": 0, "recent_kept": False}

        bad = c.post("/periods", headers=h, json={"start": "2025-03-21", "end": "2025-03-01", "label": "PKP"})
        assert bad.status_code == 422 and bad.json()["detail"].startswith("The end date")
        future = (date.today() + timedelta(days=3)).isoformat()
        assert c.post("/periods", headers=h, json={"start": "2025-03-01", "end": future, "label": "x"}).status_code == 422
        assert c.post("/periods", headers=h, json={"start": "2025-03-01", "end": "2025-03-02", "label": "  "}).status_code == 422

        s = c.post("/periods", headers=h, json={"start": "2025-03-01", "end": "2025-03-21", "label": "PKP"})
        assert s.status_code == 201, s.text
        s = s.json()
        assert s["needs_retrain"] and s["items"][0]["applied"] is False and s["items"][0]["days"] == 21

        assert c.post("/models/train", headers=h).status_code == 202
        s = c.get("/periods", headers=h).json()
        assert not s["needs_retrain"] and s["items"][0]["applied"] and s["items"][0]["days_left_out"] == 21
        assert s["days_left_out"] == 21
        e = c.get("/models/evaluation", headers=h).json()
        assert e["unusual_periods"]["days_left_out"] == 21
        assert c.get("/forecasts?horizon=7", headers=h).status_code == 200
        assert c.get("/forecasts/explanation?horizon=7", headers=h).status_code == 200
        assert c.get("/forecasts/products?horizon=7", headers=h).status_code == 200

        # isolation and deletion
        other = _register(c, "other@kedai.my")
        pid = s["items"][0]["id"]
        assert c.get("/periods", headers=other).json()["items"] == []
        assert c.delete(f"/periods/{pid}", headers=other).status_code == 404
        s = c.delete(f"/periods/{pid}", headers=h).json()
        assert s["items"] == [] and s["needs_retrain"]


def test_slump_after_upload_raises_a_drift_warning(env):
    full = generate_sales("2025-01-01", "2025-06-30", seed=8)
    first = full[full["date"] <= date(2025, 6, 23)]
    slump = _scale(full[full["date"] > date(2025, 6, 23)], "2025-06-24", "2025-06-30", 0.5)
    with env() as c:
        h = _register(c, "drift@kedai.my")
        _import(c, h, first)
        assert c.get("/forecasts?horizon=7", headers=h).json()["drift"] is None   # nothing to compare yet

        _import(c, h, slump, mode="append")
        d = c.get("/forecasts?horizon=7", headers=h).json()["drift"]
        assert d["status"] == "drift" and d["direction"] == "lower", d
        assert d["start"] == "2025-06-24" and d["end"] == "2025-06-30" and d["days_checked"] == 7
        assert c.get("/models/evaluation", headers=h).json()["drift"]["status"] == "drift"


def test_normal_week_after_upload_is_not_drift(env):
    full = generate_sales("2025-01-01", "2025-06-30", seed=9)
    with env() as c:
        h = _register(c, "steady@kedai.my")
        _import(c, h, full[full["date"] <= date(2025, 6, 23)])
        _import(c, h, full[full["date"] > date(2025, 6, 23)], mode="append")
        d = c.get("/forecasts?horizon=7", headers=h).json()["drift"]
        assert d is not None and d["status"] == "ok", d


def test_different_dataset_is_not_compared(env):
    with env() as c:
        h = _register(c, "swap@kedai.my")
        _import(c, h, generate_sales("2025-01-01", "2025-06-23", seed=1))
        _import(c, h, generate_sales("2025-01-01", "2025-06-30", seed=2), mode="replace")
        assert c.get("/forecasts?horizon=7", headers=h).json()["drift"] is None
