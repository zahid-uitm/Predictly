"""Integration tests: whole user journeys across endpoints, and behaviour a deployment relies on
(restarts, persistence, URL formats). Each journey uses a fresh app on a temporary database.

Set PREDICTLY_TEST_DATABASE_URL to run against PostgreSQL instead of SQLite (see README).
"""

from __future__ import annotations

import os
from datetime import date, timedelta

import jwt
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.data.synthetic import generate_sales
from app.db.models import TrainedModel
from app.db.session import new_session, normalize_url, reset_engine

PASSWORD = "s3cret-pass"


def _drop_all() -> None:
    from app.db import models  # noqa: F401
    from app.db.session import Base, get_engine

    Base.metadata.drop_all(get_engine())


@pytest.fixture
def env(tmp_path):
    """Settings for a fresh database + artifacts dir; yields a factory of app clients that share them."""
    mp = pytest.MonkeyPatch()
    db_url = os.environ.get("PREDICTLY_TEST_DATABASE_URL") or f"sqlite:///{(tmp_path / 'it.db').as_posix()}"
    mp.setenv("PREDICTLY_DATABASE_URL", db_url)
    mp.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp_path / "artifacts"))
    get_settings.cache_clear()
    reset_engine()
    _drop_all()
    from app.main import create_app

    yield lambda: TestClient(create_app())
    _drop_all()
    reset_engine()
    get_settings.cache_clear()
    mp.undo()


def _register(c: TestClient, email: str) -> dict:
    r = c.post("/auth/register", json={"email": email, "password": PASSWORD, "business_name": "Warung Test"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _import(c: TestClient, h: dict, df: pd.DataFrame, **params) -> dict:
    q = "&".join(f"{k}={v}" for k, v in params.items())
    r = c.post(f"/datasets/import?{q}", headers=h, files={"file": ("sales.csv", df.to_csv(index=False).encode(), "text/csv")})
    assert r.status_code == 200, r.text
    return r.json()


def _small_history(start="2025-01-01", end="2025-05-31", seed=11) -> pd.DataFrame:
    """~5 months: the 'small' tier (baselines only, horizon capped at 14 days)."""
    return generate_sales(start, end, seed=seed)


# ------------------------------------------------------------------ journeys
def test_messy_pos_export_journey(env):
    """A POS export with aliased headers, DD/MM/YYYY dates and bad rows: preview, import, then every
    analytics figure must agree with the valid rows only."""
    df = _small_history()
    pos = pd.DataFrame({
        "sale_date": pd.to_datetime(df["date"]).dt.strftime("%d/%m/%Y"),
        "sku": df["product_id"],
        "item_name": df["product_name"],
        "qty": df["quantity"].astype(str),
        "sales": df["net_sales"].round(2).astype(str),
    })
    bad = pd.DataFrame({
        "sale_date": ["31/02/2025", "15/03/2025", "16/03/2025"],  # impossible date, then two bad values
        "sku": ["P01", "", "P02"],
        "item_name": ["x", "y", "z"],
        "qty": ["1", "2", "lots"],
        "sales": ["5", "5", "5"],
    })
    messy = pd.concat([pos.iloc[:100], bad, pos.iloc[100:]], ignore_index=True)

    with env() as c:
        h = _register(c, "pos@warung.my")
        prev = _import(c, h, messy, preview="true")
        assert prev["imported"] is False
        assert prev["summary"]["valid_rows"] == len(pos) and prev["summary"]["rejected_rows"] == 3
        assert sorted(i["line"] for i in prev["issues"] if i["severity"] == "error") == [102, 103, 104]
        assert c.get("/datasets", headers=h).json() == []

        body = _import(c, h, messy, train="false")
        assert body["dataset"]["rows"] == len(pos)
        assert body["dataset"]["date_min"] == str(df["date"].min()) and body["dataset"]["date_max"] == str(df["date"].max())

        days = (df["date"].max() - df["date"].min()).days + 1
        o = c.get(f"/analytics/overview?days={days}", headers=h).json()
        assert o["kpis"]["revenue"] == pytest.approx(pos["sales"].astype(float).sum(), rel=1e-6)
        assert o["kpis"]["quantity"] == pytest.approx(pos["qty"].astype(float).sum(), rel=1e-6)
        p = c.get(f"/analytics/products?days={days}&limit=500", headers=h).json()
        assert p["total_products"] == df["product_id"].nunique()
        assert sum(i["revenue"] for i in p["items"]) == pytest.approx(o["kpis"]["revenue"], rel=1e-6)
        names = {i["product_id"]: i["product_name"] for i in p["items"]}
        assert names == df.groupby("product_id")["product_name"].first().to_dict()


def test_small_business_journey(env):
    """Five months of data: trains, deploys the best simple rule, caps the horizon, explains with source days,
    and says drivers need more history."""
    df = _small_history()
    with env() as c:
        h = _register(c, "small@warung.my")
        assert _import(c, h, df)["training_job"]["status"] == "queued"
        st = c.get("/models/status", headers=h).json()
        assert st["status"] == "ready", st

        e = c.get("/models/evaluation", headers=h).json()
        assert e["tier"] == "small" and e["max_horizon"] == 14
        assert c.get("/forecasts?horizon=30", headers=h).status_code == 422

        f = c.get("/forecasts?horizon=14", headers=h).json()
        assert len(f["forecast"]) == 14
        assert f["forecast"][0]["date"] == str(df["date"].max() + timedelta(days=1))
        for p in f["forecast"]:
            assert 0 <= p["lower"] <= p["yhat"] <= p["upper"]

        x = c.get("/forecasts/explanation?horizon=14", headers=h).json()
        assert x["method"] in ("weekday_average", "seasonal_naive")
        daily = df.groupby("date")["net_sales"].sum()
        for d in x["days"]:
            assert d["sources"], d
            for s in d["sources"]:  # every source day is a real day from the import
                assert daily[date.fromisoformat(s["date"])] == pytest.approx(s["value"], abs=0.01)
            assert d["yhat"] == pytest.approx(sum(s["value"] for s in d["sources"]) / len(d["sources"]), abs=0.01)

        r = c.get("/models/drivers", headers=h)
        assert r.status_code == 404 and "10 months" in r.json()["detail"]


def test_reimport_retrains_and_replaces_model(env):
    """Replacing the data trains a new model that becomes the only active one and forecasts from the new end."""
    first, second = _small_history(), _small_history("2025-02-01", "2025-07-15", seed=12)
    with env() as c:
        h = _register(c, "again@warung.my")
        _import(c, h, first)
        job1 = c.get("/models/status", headers=h).json()
        assert job1["status"] == "ready"

        _import(c, h, second, mode="replace")
        job2 = c.get("/models/status", headers=h).json()
        assert job2["status"] == "ready" and job2["id"] != job1["id"]
        assert len(c.get("/datasets", headers=h).json()) == 1

        f = c.get("/forecasts?horizon=7", headers=h).json()
        assert f["forecast"][0]["date"] == str(second["date"].max() + timedelta(days=1))
        db = new_session()
        try:
            active = db.query(TrainedModel).filter(TrainedModel.is_active.is_(True)).all()
            assert [m.id for m in active] == [job2["id"]]
        finally:
            db.close()


# ------------------------------------------------------------------ deployment behaviour
def test_data_and_models_survive_restart(env):
    """A new app process on the same database and artifacts volume serves the same forecast and login."""
    df = _small_history()
    make_app = env
    with make_app() as c:
        h = _register(c, "persist@warung.my")
        _import(c, h, df)
        before = c.get("/forecasts?horizon=7", headers=h).json()

    reset_engine()  # as if the container restarted
    with make_app() as c:
        r = c.post("/auth/login", data={"username": "persist@warung.my", "password": PASSWORD})
        assert r.status_code == 200
        h2 = {"Authorization": f"Bearer {r.json()['access_token']}"}
        after = c.get("/forecasts?horizon=7", headers=h2).json()
        assert [p["yhat"] for p in after["forecast"]] == [p["yhat"] for p in before["forecast"]]
        assert c.get("/forecasts?horizon=7", headers=h).status_code == 200  # old token still valid


def test_restart_marks_interrupted_training_failed(env):
    """Training runs inside the API process; a job cut off by a restart must not stay 'running' forever."""
    make_app = env
    with make_app() as c:
        h = _register(c, "restart@warung.my")
        _import(c, h, _small_history(), train="false")
        bid = c.get("/auth/me", headers=h).json()["business"]["id"]

    db = new_session()
    try:
        db.add(TrainedModel(business_id=bid, status="running"))
        db.commit()
    finally:
        db.close()

    reset_engine()
    with make_app() as c:
        st = c.get("/models/status", headers=h).json()
        assert st["status"] == "failed" and "restart" in st["error"]
        assert c.post("/models/train", headers=h).status_code == 202
        assert c.get("/models/status", headers=h).json()["status"] == "ready"


def test_rejects_forged_and_expired_tokens(env):
    with env() as c:
        h = _register(c, "auth@warung.my")
        claims = jwt.decode(h["Authorization"].split()[1], options={"verify_signature": False})
        forged = jwt.encode({**claims, "bid": claims["bid"] + 1}, "not-the-server-key", algorithm="HS256")
        expired = jwt.encode({**claims, "exp": 1}, get_settings().secret_key, algorithm="HS256")
        for tok in (forged, expired, "garbage"):
            assert c.get("/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401


def test_production_requires_secret_key(monkeypatch):
    monkeypatch.setenv("PREDICTLY_ENVIRONMENT", "production")
    monkeypatch.delenv("PREDICTLY_SECRET_KEY", raising=False)
    get_settings.cache_clear()
    try:
        with pytest.raises(RuntimeError, match="SECRET_KEY"):
            get_settings().validate_for_production()
    finally:
        get_settings.cache_clear()


@pytest.mark.parametrize(
    "url,expected",
    [
        ("postgres://u:p@db:5432/predictly", "postgresql+psycopg://u:p@db:5432/predictly"),
        ("postgresql://u:p@db/predictly", "postgresql+psycopg://u:p@db/predictly"),
        ("postgresql+psycopg://u@db/x", "postgresql+psycopg://u@db/x"),
        ("sqlite:///./predictly.db", "sqlite:///./predictly.db"),
    ],
)
def test_database_url_normalisation(url, expected):
    assert normalize_url(url) == expected
