"""The customer feedback form: owners get a link and QR code; customers answer it without signing in."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.data.reviews import dedupe_key
from app.db.models import Business, FeedbackLink, Review, User
from app.db.session import get_db
from app.services import feedback as fb
from app.services import review_sentiment

owner = APIRouter(prefix="/feedback", tags=["feedback"])
public = APIRouter(prefix="/f", tags=["feedback form"])


class LinkOut(BaseModel):
    token: str
    url: str
    active: bool
    qr_svg: str
    poster_url: str             # relative to the API: GET it to download the printable card
    answers: int                # answers received through the form
    last_answer: str | None     # date of the latest one


class LinkUpdate(BaseModel):
    active: bool


def _out(db: Session, link: FeedbackLink) -> LinkOut:
    n, last = db.execute(select(func.count(), func.max(Review.review_date))
                         .where(Review.business_id == link.business_id, Review.source == fb.SOURCE)).one()
    url = fb.form_url(link.token)
    return LinkOut(token=link.token, url=url, active=link.active, qr_svg=fb.qr_svg(url),
                   poster_url=f"/f/{link.token}/poster.png", answers=n, last_answer=last.isoformat() if last else None)


@owner.get("/link", response_model=LinkOut)
def get_link(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The business's feedback link, made the first time it is asked for."""
    return _out(db, fb.get_or_create(db, user.business_id))


@owner.post("/link/new", response_model=LinkOut)
def new_link(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """A new link and QR code; the old ones stop working (e.g. after unwanted answers)."""
    link = fb.get_or_create(db, user.business_id)
    link.token, link.active = fb.new_token(), True
    db.commit()
    return _out(db, link)


@owner.put("/link", response_model=LinkOut)
def set_link(body: LinkUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Pause or resume the form. While paused, customers see that it is not taking answers."""
    link = fb.get_or_create(db, user.business_id)
    link.active = body.active
    db.commit()
    return _out(db, link)


# ---------------------------------------------------------------- public: no sign-in
class FormInfo(BaseModel):
    business_name: str
    active: bool


class Answer(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=fb.MAX_COMMENT)
    website: str | None = None          # hidden in the form: people leave it empty, simple bots fill it in


def _link(db: Session, token: str) -> FeedbackLink:
    link = db.execute(select(FeedbackLink).where(FeedbackLink.token == token)).scalar_one_or_none()
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This feedback link does not exist.")
    return link


@public.get("/{token}", response_model=FormInfo)
def form_info(token: str, db: Session = Depends(get_db)):
    link = _link(db, token)
    return FormInfo(business_name=db.get(Business, link.business_id).name, active=link.active)


@public.post("/{token}", status_code=status.HTTP_201_CREATED)
def answer(token: str, body: Answer, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    link = _link(db, token)
    if not link.active:
        raise HTTPException(status.HTTP_410_GONE, "This feedback form is not taking answers right now.")
    if body.website:                    # a bot: say thanks, store nothing
        return {"ok": True}
    address = request.client.host if request.client else "unknown"
    if not fb.limiter.allow(token, address, link.business_id):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many answers. Please try again later.")
    text = " ".join((body.comment or "").split()) or None
    answer_id = uuid.uuid4().hex
    db.add(Review(business_id=link.business_id, source=fb.SOURCE, external_id=answer_id,
                  dedupe_key=dedupe_key(fb.SOURCE, answer_id, fb.today(), body.rating, text),
                  review_date=fb.today(), rating=float(body.rating), text=text))
    db.commit()
    if text:
        review_sentiment.start(background, link.business_id, retry=True)
    else:
        review_sentiment.start(background, link.business_id)
    return {"ok": True}


@public.get("/{token}/poster.png")
def poster(token: str, db: Session = Depends(get_db)):
    """The printable card with the QR code. The token is printed on it anyway, so this needs no sign-in."""
    link = _link(db, token)
    png = fb.poster_png(db.get(Business, link.business_id).name, fb.form_url(link.token))
    return Response(png, media_type="image/png",
                    headers={"Content-Disposition": 'inline; filename="predictly-feedback-qr.png"'})
