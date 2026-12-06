"""Checking Google ID tokens from "Continue with Google" in the app.

The app signs in with Google on the phone and sends us the ID token Google gave it. We check it ourselves:
signed by one of Google's published keys, issued by Google, meant for our OAuth client (the audience), not
expired, and for an email Google has verified. Only then do we trust the email in it.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import jwt

GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")


class GoogleTokenError(ValueError):
    pass


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str  # Google's stable account id
    email: str


@lru_cache
def _jwks() -> jwt.PyJWKClient:
    # Caches Google's signing keys; they rotate every few days and the client refetches unknown key ids.
    return jwt.PyJWKClient(GOOGLE_CERTS_URL, cache_keys=True, lifespan=3600)


def verify_google_id_token(token: str, client_ids: list[str]) -> GoogleIdentity:
    if not client_ids:
        raise GoogleTokenError("Google sign-in is not set up on the server.")
    try:
        key = _jwks().get_signing_key_from_jwt(token).key
        claims = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            audience=client_ids,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
            leeway=60,
        )
    except jwt.PyJWTError as exc:
        raise GoogleTokenError("The Google sign-in could not be verified. Please try again.") from exc
    if claims.get("iss") not in GOOGLE_ISSUERS:
        raise GoogleTokenError("The Google sign-in could not be verified. Please try again.")
    email = claims.get("email")
    if not email or claims.get("email_verified") not in (True, "true"):
        raise GoogleTokenError("Your Google account has no verified email address.")
    return GoogleIdentity(sub=str(claims["sub"]), email=str(email).lower())
