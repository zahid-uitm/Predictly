"""'Continue with Google': token checks and the /auth/google endpoint (Google's keys replaced by a test key)."""

from __future__ import annotations

import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.core import google
from app.core.config import get_settings
from app.db.session import reset_engine

CLIENT_ID = "test-web-client.apps.googleusercontent.com"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def make_token(key=KEY, **over) -> str:
    now = int(time.time())
    claims = {
        "iss": "https://accounts.google.com",
        "aud": CLIENT_ID,
        "sub": "1234567890",
        "email": "Owner@Gmail.com",
        "email_verified": True,
        "iat": now,
        "exp": now + 3600,
    }
    claims.update(over)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test"})


@pytest.fixture(autouse=True)
def fake_google_keys(monkeypatch):
    fake = SimpleNamespace(get_signing_key_from_jwt=lambda _t: SimpleNamespace(key=KEY.public_key()))
    monkeypatch.setattr(google, "_jwks", lambda: fake)


def test_valid_token_gives_lowercased_email():
    who = google.verify_google_id_token(make_token(), [CLIENT_ID])
    assert who.email == "owner@gmail.com" and who.sub == "1234567890"


@pytest.mark.parametrize(
    "token",
    [
        make_token(aud="someone-else.apps.googleusercontent.com"),  # meant for another app
        make_token(iss="https://evil.example.com"),
        make_token(exp=int(time.time()) - 3600),  # expired
        make_token(email_verified=False),
        make_token(email=None),
        make_token(key=OTHER_KEY),  # not signed by Google
        "not-a-jwt-at-all-xxxxxxxx",
    ],
)
def test_bad_tokens_are_rejected(token):
    with pytest.raises(google.GoogleTokenError):
        google.verify_google_id_token(token, [CLIENT_ID])


def test_turned_off_without_client_ids():
    with pytest.raises(google.GoogleTokenError):
        google.verify_google_id_token(make_token(), [])


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PREDICTLY_DATABASE_URL", f"sqlite:///{(tmp_path / 'g.db').as_posix()}")
    monkeypatch.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp_path / "artifacts"))
    monkeypatch.setenv("PREDICTLY_GOOGLE_CLIENT_IDS", f'["{CLIENT_ID}"]')
    get_settings.cache_clear()
    reset_engine()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
    reset_engine()
    get_settings.cache_clear()


def test_new_google_user_needs_business_name_then_signs_in(client):
    r = client.post("/auth/google", json={"id_token": make_token()})
    assert r.status_code == 409 and r.json()["detail"] == "business_name_required"

    r = client.post("/auth/google", json={"id_token": make_token(), "business_name": "Kopi Google"})
    assert r.status_code == 200, r.text
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"}).json()
    assert me["email"] == "owner@gmail.com" and me["business"]["name"] == "Kopi Google"

    # Next time no business name is needed, and it is the same business.
    r2 = client.post("/auth/google", json={"id_token": make_token()})
    me2 = client.get("/auth/me", headers={"Authorization": f"Bearer {r2.json()['access_token']}"}).json()
    assert me2["business"]["id"] == me["business"]["id"]

    # A Google-only account cannot be entered with a password.
    r = client.post("/auth/login", data={"username": "owner@gmail.com", "password": "google-only"})
    assert r.status_code == 401


def test_google_signs_into_existing_password_account(client):
    r = client.post("/auth/register", json={"email": "owner@gmail.com", "password": "s3cret-pass", "business_name": "Kedai"})
    assert r.status_code == 201
    r = client.post("/auth/google", json={"id_token": make_token()})
    assert r.status_code == 200
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"}).json()
    assert me["business"]["name"] == "Kedai"


def test_bad_token_is_401(client):
    r = client.post("/auth/google", json={"id_token": make_token(key=OTHER_KEY), "business_name": "X"})
    assert r.status_code == 401


def test_endpoint_off_without_config(client, monkeypatch):
    monkeypatch.setenv("PREDICTLY_GOOGLE_CLIENT_IDS", "[]")
    get_settings.cache_clear()
    assert client.post("/auth/google", json={"id_token": make_token()}).status_code == 503
