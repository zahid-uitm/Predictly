from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.schemas import BusinessOut, GoogleLoginRequest, MeResponse, RegisterRequest, TokenResponse
from app.core.config import get_settings
from app.core.google import GoogleTokenError, verify_google_id_token
from app.core.security import GOOGLE_ONLY_PASSWORD, create_access_token, hash_password, verify_password
from app.db.models import Business, User
from app.db.session import get_db

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)) -> TokenResponse:
    if db.execute(select(User).where(User.email == body.email)).scalar_one_or_none():
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered")
    biz = Business(name=body.business_name.strip())
    db.add(biz)
    db.flush()
    user = User(email=body.email, password_hash=hash_password(body.password), business_id=biz.id)
    db.add(user)
    db.commit()
    return TokenResponse(access_token=create_access_token(user.id, biz.id))


@router.post("/login", response_model=TokenResponse)
def login(form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)) -> TokenResponse:
    user = db.execute(select(User).where(User.email == form.username.lower())).scalar_one_or_none()
    if user is None or not verify_password(form.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")
    return TokenResponse(access_token=create_access_token(user.id, user.business_id))


@router.post("/google", response_model=TokenResponse)
def google_login(body: GoogleLoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Sign in with a Google ID token. An existing account with the same (Google-verified) email is signed in;
    otherwise a new business is created, which needs ``business_name`` (409 ``business_name_required`` without it)."""
    client_ids = get_settings().google_client_ids
    if not client_ids:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Google sign-in is not set up on the server.")
    try:
        who = verify_google_id_token(body.id_token, client_ids)
    except GoogleTokenError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc)) from exc

    user = db.execute(select(User).where(User.email == who.email)).scalar_one_or_none()
    if user is None:
        name = (body.business_name or "").strip()
        if not name:
            raise HTTPException(status.HTTP_409_CONFLICT, "business_name_required")
        biz = Business(name=name)
        db.add(biz)
        db.flush()
        # No password: this account signs in with Google (it can never match a password login).
        user = User(email=who.email, password_hash=GOOGLE_ONLY_PASSWORD, business_id=biz.id)
        db.add(user)
        db.commit()
    return TokenResponse(access_token=create_access_token(user.id, user.business_id))


@router.get("/me", response_model=MeResponse)
def me(user: User = Depends(get_current_user)) -> MeResponse:
    return MeResponse(id=user.id, email=user.email, business=BusinessOut.model_validate(user.business))
