"""The customer feedback form: a link and QR code per business, answers without signing in, and limits on misuse."""

from __future__ import annotations

import os
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.db.session import reset_engine
from app.ml import sentiment as sm
from app.services import feedback as fb
from app.services import review_sentiment
from tests.test_reviews import FakeModel


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("feedback")
    mp = pytest.MonkeyPatch()
    db_url = os.environ.get("PREDICTLY_TEST_DATABASE_URL") or f"sqlite:///{(tmp / 'test.db').as_posix()}"
    mp.setenv("PREDICTLY_DATABASE_URL", db_url)
    mp.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp / "artifacts"))
    mp.setenv("PREDICTLY_DATA_DIR", str(tmp / "files"))
    mp.setenv("PREDICTLY_PUBLIC_WEB_URL", "https://app.predictly.test/")
    get_settings.cache_clear()
    reset_engine()
    _drop_all()
    sm.set_model(FakeModel())
    review_sentiment.reset()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
    sm.set_model(None)
    review_sentiment.reset()
    _drop_all()
    reset_engine()
    get_settings.cache_clear()
    mp.undo()


@pytest.fixture(autouse=True)
def fresh_limits():
    fb.limiter.reset()
    yield
    fb.limiter.reset()


def _drop_all():
    from app.db import models  # noqa: F401
    from app.db.session import Base, get_engine

    Base.metadata.drop_all(get_engine())


def _register(client, email, name="Kopitiam Selera"):
    r = client.post("/auth/register", json={"email": email, "password": "s3cret-pass", "business_name": name})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_each_business_gets_one_link_with_a_qr_code(client):
    h = _register(client, "qr@cafe.my")
    a = client.get("/feedback/link", headers=h).json()
    assert a == client.get("/feedback/link", headers=h).json()             # made once
    assert a["url"] == f"https://app.predictly.test/f/{a['token']}" and len(a["token"]) == 12
    assert a["qr_svg"].startswith("<svg") and a["active"] and a["answers"] == 0
    other = client.get("/feedback/link", headers=_register(client, "qr2@cafe.my")).json()
    assert other["token"] != a["token"]
    assert client.get("/feedback/link").status_code == 401                 # owners only


def test_customers_answer_without_signing_in(client):
    h = _register(client, "answers@cafe.my", "Restoran Mak Long")
    token = client.get("/feedback/link", headers=h).json()["token"]
    assert client.get(f"/f/{token}").json() == {"business_name": "Restoran Mak Long", "active": True}
    assert client.post(f"/f/{token}", json={"rating": 5, "comment": "  Nasi   lemak sedap!  "}).status_code == 201
    assert client.post(f"/f/{token}", json={"rating": 2}).status_code == 201          # stars only is fine

    items = client.get("/reviews", headers=h).json()["items"]
    assert {(i["rating"], i["text"], i["source"]) for i in items} == {(5.0, "Nasi lemak sedap!", "feedback"),
                                                                      (2.0, None, "feedback")}
    assert items[0]["review_date"] == fb.today().isoformat()
    assert {i["sentiment"] for i in items} == {"positive", "negative"}               # read straight away
    link = client.get("/feedback/link", headers=h).json()
    assert link["answers"] == 2 and link["last_answer"] == fb.today().isoformat()


@pytest.mark.parametrize("body", [{"rating": 0}, {"rating": 6}, {"comment": "no stars"},
                                  {"rating": 4, "comment": "x" * 1001}])
def test_answers_are_checked(client, body):
    token = client.get("/feedback/link", headers=_register(client, f"check-{uuid.uuid4().hex[:8]}@cafe.my")).json()["token"]
    assert client.post(f"/f/{token}", json=body).status_code == 422


def test_bots_floods_and_old_links_are_turned_away(client):
    h = _register(client, "spam@cafe.my")
    token = client.get("/feedback/link", headers=h).json()["token"]
    # A filled-in hidden field: thanked, not stored.
    assert client.post(f"/f/{token}", json={"rating": 1, "website": "http://spam"}).status_code == 201
    assert client.get("/reviews", headers=h).json()["total"] == 0
    # At most 5 answers from one phone in 10 minutes.
    codes = [client.post(f"/f/{token}", json={"rating": 4}).status_code for _ in range(6)]
    assert codes == [201] * 5 + [429]
    # Paused: customers are told; a new link stops the old one.
    assert client.put("/feedback/link", headers=h, json={"active": False}).json()["active"] is False
    fb.limiter.reset()
    assert client.get(f"/f/{token}").json()["active"] is False
    assert client.post(f"/f/{token}", json={"rating": 5}).status_code == 410
    new = client.post("/feedback/link/new", headers=h).json()
    assert new["token"] != token and new["active"] and new["answers"] == 5
    assert client.get(f"/f/{token}").status_code == 404
    assert client.post(f"/f/{new['token']}", json={"rating": 5}).status_code == 201
    assert client.get("/f/not-a-link").status_code == 404


def test_poster_and_removing_one_answer(client):
    h = _register(client, "poster@cafe.my")
    link = client.get("/feedback/link", headers=h).json()
    r = client.get(link["poster_url"])
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content[:4] == b"\x89PNG"

    client.post(f"/f/{link['token']}", json={"rating": 1, "comment": "rubbish rubbish"})
    review_id = client.get("/reviews", headers=h).json()["items"][0]["id"]
    other = _register(client, "poster2@cafe.my")
    assert client.delete(f"/reviews/{review_id}", headers=other).status_code == 404   # not theirs
    assert client.delete(f"/reviews/{review_id}", headers=h).json() == {"deleted": 1}
    assert client.get("/reviews", headers=h).json()["total"] == 0
    assert client.delete(f"/reviews/{review_id}", headers=h).status_code == 404
