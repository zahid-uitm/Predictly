"""Work out the sentiment of a business's reviews in the background, and keep it up to date.

Reviews are read after each upload, and whenever the summary finds reviews not read yet (or read by an older model
or slang list). Without the text model (no internet for the first download) star ratings are still read; those are
marked ``stars-only`` and read again once the model is available.
"""

from __future__ import annotations

import logging
import threading

from fastapi import BackgroundTasks
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.db.models import Review, ReviewAspect, ReviewSentiment
from app.db.session import new_session
from app.ml import aspects as asp
from app.ml import sentiment as sm

log = logging.getLogger("predictly.sentiment")
STARS_ONLY = "stars-only"
# What a reading was made with: the model, the slang list and the aspect lists. Reviews read with anything else
# are read again.
VERSION = f"{sm.VERSION}+asp{asp.VERSION}"
CHUNK = 200

_running: set[int] = set()
_errors: dict[int, str] = {}
_lock = threading.Lock()


def _not_current(business_id: int):
    """Reviews with no sentiment yet, or one from another model version."""
    return (select(Review.id)
            .outerjoin(ReviewSentiment, ReviewSentiment.review_id == Review.id)
            .where(Review.business_id == business_id,
                   or_(ReviewSentiment.review_id.is_(None), ReviewSentiment.version != VERSION)))


def counts(db: Session, business_id: int) -> dict:
    total = db.execute(select(func.count()).select_from(Review).where(Review.business_id == business_id)).scalar_one()
    current = db.execute(select(func.count()).select_from(ReviewSentiment).where(
        ReviewSentiment.business_id == business_id, ReviewSentiment.version == VERSION)).scalar_one()
    stars_only = db.execute(select(func.count()).select_from(ReviewSentiment).where(
        ReviewSentiment.business_id == business_id, ReviewSentiment.version == STARS_ONLY)).scalar_one()
    return {"analysed": current, "stars_only": stars_only, "pending": total - current,
            "running": is_running(business_id), "error": _errors.get(business_id)}


def is_running(business_id: int) -> bool:
    with _lock:
        return business_id in _running


def start(background: BackgroundTasks, business_id: int, retry: bool = False) -> bool:
    """Queue a run unless one is going. After a failed run, only ``retry`` starts another (no endless retries)."""
    with _lock:
        if business_id in _running or (business_id in _errors and not retry):
            return False
        _running.add(business_id)
        _errors.pop(business_id, None)
    background.add_task(run, business_id)
    return True


def run(business_id: int) -> None:
    """Read every review of the business that has no current reading: its sentiment and, when the text model is
    available, its aspects. Runs with its own DB session."""
    db = new_session()
    try:
        try:
            model: sm.TextModel | None = sm.get_model()
        except sm.SentimentUnavailable as exc:
            log.warning("business %s: %s", business_id, exc)
            _errors[business_id] = str(exc)
            model = None
        version = VERSION if model is not None else STARS_ONLY

        ids = list(db.execute(_not_current(business_id).order_by(Review.id)).scalars())
        for i in range(0, len(ids), CHUNK):
            reviews = db.execute(select(Review).where(Review.id.in_(ids[i:i + CHUNK]))).scalars().all()
            texts, stars = [r.text for r in reviews], [r.rating for r in reviews]
            results = sm.analyse(texts, stars, model)
            found = asp.analyse_aspects(texts, stars, model) if model is not None else None
            if found is not None:
                db.execute(delete(ReviewAspect).where(ReviewAspect.review_id.in_([r.id for r in reviews])))
                db.add_all(ReviewAspect(review_id=r.id, business_id=business_id, aspect=h.aspect, label=h.label,
                                        polarity=h.polarity, snippet=h.snippet)
                           for r, hits in zip(reviews, found) for h in hits)
            for r, s in zip(reviews, results):
                if s is None:          # written review, but no model to read it: stays waiting
                    continue
                db.merge(ReviewSentiment(review_id=r.id, business_id=business_id, label=s.label,
                                         polarity=s.polarity, confidence=s.confidence, method=s.method,
                                         version=version))
            db.commit()
        log.info("business %s: read %d reviews (%s)", business_id, len(ids), version)
    except Exception as exc:  # noqa: BLE001 - recorded for the app; the next upload or retry tries again
        log.exception("business %s: sentiment run failed", business_id)
        _errors[business_id] = str(exc)
        db.rollback()
    finally:
        db.close()
        with _lock:
            _running.discard(business_id)


def reset() -> None:
    """Forget running jobs and errors (tests)."""
    with _lock:
        _running.clear()
        _errors.clear()
