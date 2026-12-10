"""End-to-end API tests (temporary SQLite DB + artifacts dir)."""

from __future__ import annotations

import io
import json
import os
from datetime import date, timedelta

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.data.synthetic import generate_sales
from app.db.session import reset_engine


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("api")
    mp = pytest.MonkeyPatch()
    # Set PREDICTLY_TEST_DATABASE_URL (e.g. a throwaway PostgreSQL database) to run against it instead of SQLite.
    db_url = os.environ.get("PREDICTLY_TEST_DATABASE_URL") or f"sqlite:///{(tmp / 'test.db').as_posix()}"
    mp.setenv("PREDICTLY_DATABASE_URL", db_url)
    mp.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp / "artifacts"))
    get_settings.cache_clear()
    reset_engine()
    _drop_all()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
    _drop_all()
    reset_engine()
    get_settings.cache_clear()
    mp.undo()


def _drop_all():
    from app.db import models  # noqa: F401
    from app.db.session import Base, get_engine

    Base.metadata.drop_all(get_engine())


def _register(client, email, biz="Kopi Corner"):
    r = client.post("/auth/register", json={"email": email, "password": "s3cret-pass", "business_name": biz})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(scope="module")
def sales_df():
    # ~13 months -> "medium" training tier (keeps the test fast)
    return generate_sales("2024-06-01", "2025-06-30", seed=7)


@pytest.fixture(scope="module")
def owner(client, sales_df):
    """A business with imported data and a trained model."""
    h = _register(client, "owner@cafe.my")
    csv = sales_df.to_csv(index=False).encode()
    r = client.post("/datasets/import", headers=h, files={"file": ("sales.csv", csv, "text/csv")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["imported"] and body["dataset"]["rows"] == len(sales_df)
    assert body["training_job"]["status"] == "queued"
    return h


# ---------------------------------------------------------------- auth
def test_health(client):
    assert client.get("/health").json()["status"] == "ok"


def test_auth_flow(client):
    h = _register(client, "Auth@Test.my", "Auth Cafe")
    me = client.get("/auth/me", headers=h).json()
    assert me["email"] == "auth@test.my" and me["business"]["name"] == "Auth Cafe"
    assert client.post("/auth/register", json={"email": "auth@test.my", "password": "another-pass",
                                               "business_name": "x"}).status_code == 409
    assert client.post("/auth/login", data={"username": "auth@test.my", "password": "wrong-pass"}).status_code == 401
    ok = client.post("/auth/login", data={"username": "AUTH@test.my", "password": "s3cret-pass"})
    assert ok.status_code == 200 and ok.json()["access_token"]


def test_requires_auth(client):
    assert client.get("/analytics/overview").status_code == 401
    assert client.get("/analytics/overview", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_register_validation(client):
    r = client.post("/auth/register", json={"email": "bad", "password": "short", "business_name": ""})
    assert r.status_code == 422


# ---------------------------------------------------------------- import
def test_import_preview_reports_invalid_rows(client):
    h = _register(client, "preview@cafe.my")
    csv = b"date,product_id,quantity,net_sales\n2025-01-01,P1,3,10\nbad,P1,3,10\n2025-01-02,P2,x,5\n"
    r = client.post("/datasets/import?preview=true", headers=h, files={"file": ("s.csv", csv, "text/csv")})
    assert r.status_code == 200
    body = r.json()
    assert body["imported"] is False
    assert body["summary"]["valid_rows"] == 1 and body["summary"]["rejected_rows"] == 2
    assert sorted(i["line"] for i in body["issues"] if i["severity"] == "error") == [3, 4]
    assert len(body["preview_rows"]) == 1
    assert client.get("/datasets", headers=h).json() == []  # nothing stored


def test_import_fatal_missing_columns(client):
    h = _register(client, "fatal@cafe.my")
    r = client.post("/datasets/import", headers=h, files={"file": ("s.csv", b"date,qty\n2025-01-01,1\n", "text/csv")})
    assert r.status_code == 422
    assert "Missing required column" in r.json()["issues"][0]["message"]


POS_EXPORT = b"""Kopi Corner daily items
When sold,Product sold today,Qty (pcs) out,Takings
2025-01-01,Kopi,3,7.50
2025-01-02,Kopi,4,10.00
"""
OWNER_COLUMNS = {"date": "When sold", "product_name": "Product sold today", "quantity": "Qty (pcs) out",
                 "net_sales": "Takings", "category": None}


def test_import_reports_columns_and_remembers_the_owners_choice(client):
    h = _register(client, "pos@cafe.my")
    f = lambda: {"file": ("export.csv", POS_EXPORT, "text/csv")}  # noqa: E731

    # The sales column has a name Predictly does not know: the check says so and lists the file's columns.
    r = client.post("/datasets/import?preview=true", headers=h, files=f())
    assert r.status_code == 422
    cols = r.json()["columns"]
    assert cols["source"] == "detected" and "net_sales" not in cols["fields"]
    assert cols["headers"] == ["When sold", "Product sold today", "Qty (pcs) out", "Takings"]
    assert cols["confidence"]["quantity"] == "low"

    # The owner picks it, checks again, then uploads.
    picked = {"columns": json.dumps(OWNER_COLUMNS)}
    r = client.post("/datasets/import?preview=true", headers=h, files=f(), data=picked)
    assert r.status_code == 200 and r.json()["columns"]["source"] == "owner"
    assert r.json()["summary"]["valid_rows"] == 2
    r = client.post("/datasets/import?train=false", headers=h, files=f(), data=picked)
    assert r.status_code == 200 and r.json()["imported"]

    # The next export from the same POS is recognised straight away.
    r = client.post("/datasets/import?preview=true", headers=h, files=f())
    assert r.status_code == 200
    assert r.json()["columns"]["source"] == "saved"
    assert r.json()["columns"]["fields"]["net_sales"] == "Takings"

    # Another business does not see it.
    other = _register(client, "pos2@cafe.my")
    assert client.post("/datasets/import?preview=true", headers=other, files=f()).status_code == 422


def test_import_rejects_malformed_column_choice(client):
    h = _register(client, "badcols@cafe.my")
    r = client.post("/datasets/import?preview=true", headers=h, files={"file": ("s.csv", POS_EXPORT, "text/csv")},
                    data={"columns": "not json"})
    assert r.status_code == 400


def test_append_overlap_rejected(client, owner, sales_df):
    csv = sales_df.head(5).to_csv(index=False).encode()
    r = client.post("/datasets/import?mode=append&train=false", headers=owner, files={"file": ("a.csv", csv, "text/csv")})
    assert r.status_code == 409


# ---------------------------------------------------------------- analytics
def test_overview_matches_data(client, owner, sales_df):
    r = client.get("/analytics/overview?days=30", headers=owner)
    assert r.status_code == 200
    o = r.json()
    end = sales_df["date"].max()
    start = end - timedelta(days=29)
    expected = sales_df[(sales_df["date"] >= start) & (sales_df["date"] <= end)]["net_sales"].sum()
    assert o["kpis"]["revenue"] == pytest.approx(expected, rel=1e-6)
    assert o["period"]["end"] == str(end)
    assert len(o["daily"]) == 30
    assert o["growth_pct"]["revenue"] is not None
    assert o["kpis"]["transactions"] is None  # demo data has no transaction_id


def test_sales_trend_and_products(client, owner, sales_df):
    s = client.get("/analytics/sales?granularity=week&days=84", headers=owner).json()
    assert len(s["weekday_profile"]) == 7 and s["categories"]
    assert sum(c["share_pct"] for c in s["categories"]) == pytest.approx(100, abs=0.1)
    p = client.get("/analytics/products?days=30&limit=5", headers=owner).json()
    assert len(p["items"]) == 5 and p["total_products"] == sales_df["product_id"].nunique()
    revs = [i["revenue"] for i in p["items"]]
    assert revs == sorted(revs, reverse=True) and p["items"][0]["rank"] == 1
    assert client.get("/analytics/sales?granularity=year", headers=owner).status_code == 422


def test_product_detail(client, owner, sales_df):
    top = client.get("/analytics/products?days=30&limit=1", headers=owner).json()["items"][0]
    r = client.get(f"/analytics/products/{top['product_id']}?days=30", headers=owner)
    assert r.status_code == 200, r.text
    d = r.json()
    end = sales_df["date"].max()
    start = end - timedelta(days=29)
    rows = sales_df[(sales_df["product_id"] == top["product_id"]) & (sales_df["date"] >= start) & (sales_df["date"] <= end)]
    assert d["kpis"]["quantity"] == pytest.approx(rows["quantity"].sum())
    assert d["kpis"]["revenue"] == pytest.approx(top["revenue"], abs=0.01)
    assert d["kpis"]["revenue_rank"] == 1
    assert len(d["daily"]) == 30 and len(d["weekday_profile"]) == 7
    # open days without this product's rows are 0, never null
    open_days = set(sales_df[(sales_df["date"] >= start) & (sales_df["date"] <= end)]["date"].astype(str))
    assert all(p["quantity"] is not None for p in d["daily"] if p["date"] in open_days)
    assert d["growth_pct"] is not None
    assert client.get("/analytics/products/NOPE", headers=owner).status_code == 404


# ---------------------------------------------------------------- training & forecasts
def test_training_completed_and_forecast(client, owner, sales_df):
    st = client.get("/models/status", headers=owner).json()
    assert st["status"] == "ready", st
    r = client.get("/forecasts?horizon=7", headers=owner)
    assert r.status_code == 200, r.text
    f = r.json()
    assert len(f["forecast"]) == 7 and len(f["history"]) == 28
    first = date.fromisoformat(f["forecast"][0]["date"])
    assert first == sales_df["date"].max() + timedelta(days=1)
    for p in f["forecast"]:
        assert p["lower"] <= p["yhat"] <= p["upper"]
    assert f["interval"]["coverage"] == 0.8
    assert f["model"]["synthetic_data"] is False  # uploaded via CSV, flagged as real


def test_forecast_beyond_validated_horizon_rejected(client, owner):
    assert client.get("/forecasts?horizon=60", headers=owner).status_code == 422


def test_evaluation_endpoint(client, owner):
    e = client.get("/models/evaluation", headers=owner).json()
    assert e["tier"] == "medium"
    assert e["selected"] in e["candidates"]
    assert e["best_baseline"]["name"] in ("weekday_average_4w", "seasonal_naive_7")
    assert e["validation"]["h1_30"]["wape"] is not None


def test_forecast_has_nested_ranges(client, owner):
    f = client.get("/forecasts?horizon=7", headers=owner).json()
    assert f["interval"]["inner_coverage"] == 0.5
    for p in f["forecast"]:
        assert p["lower"] <= p["lower_50"] <= p["yhat"] <= p["upper_50"] <= p["upper"]


def test_explanation_matches_forecast(client, owner):
    f = client.get("/forecasts?horizon=7", headers=owner).json()
    r = client.get("/forecasts/explanation?horizon=7", headers=owner)
    assert r.status_code == 200, r.text
    e = r.json()
    assert e["method"] in ("shap", "sarimax_effects", "weekday_average", "seasonal_naive")
    assert [d["date"] for d in e["days"]] == [p["date"] for p in f["forecast"]]
    for d, p in zip(e["days"], f["forecast"]):
        assert d["forecast"] == pytest.approx(p["yhat"], abs=0.01)
        assert d["yhat"] == pytest.approx(p["yhat"], rel=1e-3)
        if d["base"] is not None and not d.get("clipped"):
            parts = d["base"]["value"] + sum(c["value"] for c in d["contributions"])
            assert parts == pytest.approx(d["yhat"], rel=1e-3, abs=0.1)
    assert client.get("/forecasts/explanation?horizon=60", headers=owner).status_code == 422


def test_sales_drivers(client, owner):
    r = client.get("/models/drivers", headers=owner)
    assert r.status_code == 200, r.text  # owner has ~13 months -> medium tier
    d = r.json()
    st = client.get("/models/status", headers=owner).json()
    assert d["is_forecast_model"] == st["model_name"].startswith("xgboost")
    assert len(d["weekday_effects"]) == 7 and d["importance"]
    assert d["window"]["days"] > 300


def test_product_forecasts(client, owner, sales_df):
    r = client.get("/forecasts/products?horizon=7", headers=owner)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["horizon"] == 7 and body["max_horizon"] == 14
    assert body["data_end"] == str(sales_df["date"].max())
    assert {i["product_id"] for i in body["items"]} == set(sales_df["product_id"].unique())
    shown = [i for i in body["items"] if i["status"] in ("model", "weekday", "share")]
    assert len(shown) >= len(body["items"]) - 2
    totals = [i["total"] for i in shown]
    assert totals == sorted(totals, reverse=True)
    names = sales_df.groupby("product_id")["product_name"].last().to_dict()
    for i in body["items"]:
        assert i["product_name"] == names[i["product_id"]]

    pid = shown[0]["product_id"]
    d = client.get(f"/forecasts/products/{pid}?horizon=7", headers=owner).json()
    assert d["status"] == shown[0]["status"] and len(d["forecast"]) == 7 and len(d["history"]) == 28
    assert d["forecast"][0]["date"] == str(sales_df["date"].max() + timedelta(days=1))
    assert sum(p["yhat"] for p in d["forecast"]) == pytest.approx(d["total"], abs=0.5)
    for p in d["forecast"]:
        assert p["lower"] <= p["yhat"] <= p["upper"]
    last = sales_df[sales_df["product_id"] == pid].groupby("date")["quantity"].sum()
    assert d["history"][-1]["actual"] == pytest.approx(float(last.iloc[-1]))

    assert client.get("/forecasts/products/NOPE", headers=owner).status_code == 404
    assert client.get("/forecasts/products?horizon=30", headers=owner).status_code == 422


# ---------------------------------------------------------------- isolation
def test_business_data_isolation(client, owner):
    other = _register(client, "other@cafe.my", "Other Cafe")
    assert client.get("/analytics/overview", headers=other).status_code == 404
    assert client.get("/forecasts?horizon=7", headers=other).status_code == 409
    assert client.get("/models/evaluation", headers=other).status_code == 404
    assert client.get("/forecasts/explanation", headers=other).status_code == 409
    assert client.get("/models/drivers", headers=other).status_code == 404
    assert client.get("/forecasts/products", headers=other).status_code == 409
    pid = client.get("/analytics/products?limit=1", headers=owner).json()["items"][0]["product_id"]
    assert client.get(f"/analytics/products/{pid}", headers=other).status_code == 404
    assert client.get("/datasets", headers=other).json() == []
    assert client.post("/models/train", headers=other).status_code == 409
    # owner is unaffected
    assert client.get("/analytics/overview", headers=owner).status_code == 200


def test_insufficient_history_job_fails_cleanly(client):
    h = _register(client, "tiny@cafe.my")
    df = generate_sales("2025-05-01", "2025-06-15", seed=3)  # 46 days < 90
    r = client.post("/datasets/import", headers=h, files={"file": ("t.csv", df.to_csv(index=False).encode(), "text/csv")})
    assert r.status_code == 200
    st = client.get("/models/status", headers=h).json()
    assert st["status"] == "failed" and "90 days" in st["error"]
