"""Customer reviews: upload them from any export, list them, summarise them, clear them."""

from __future__ import annotations

from collections import Counter, defaultdict

import pandas as pd

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.schemas import ReviewImportResponse, ReviewList, ReviewOut, ReviewSalesLink, ReviewSummary
from app.core.config import get_settings
from app.data.columns import signature
from app.data.reviews import REVIEW_FIELDS, ReviewCheck, check_reviews
from app.data.validation import ValidationResult, read_sales_file
from app.db.models import Review, ReviewAspect, ReviewSentiment, User
from app.ml import review_sales
from app.ml.aspects import ASPECTS
from app.db.session import get_db
from app.services import review_sentiment
from app.services.column_layouts import owner_columns, save_columns, saved_columns
from app.services.sales_repo import load_sales

router = APIRouter(prefix="/reviews", tags=["reviews"])
MAX_ISSUES_RETURNED = 200


def _report(check: ReviewCheck) -> ReviewImportResponse:
    head = check.data.head(10).drop(columns=["dedupe_key"], errors="ignore")
    return ReviewImportResponse(
        imported=False, summary=check.summary(),
        issues=[i.to_dict() for i in check.issues[:MAX_ISSUES_RETURNED]],
        preview_rows=head.astype(object).where(head.notna(), None).to_dict(orient="records") if check.ok else [],
        columns=check.mapping, notes=check.notes,
    )


def _store(db: Session, business_id: int, check: ReviewCheck) -> tuple[int, int]:
    """Add the file's reviews, skipping any this business already has. Returns (added, already_had)."""
    keys = list(check.data["dedupe_key"])
    have: set[str] = set()
    for i in range(0, len(keys), 500):
        chunk = keys[i:i + 500]
        have |= set(db.execute(select(Review.dedupe_key).where(Review.business_id == business_id,
                                                               Review.dedupe_key.in_(chunk))).scalars())
    added = 0
    for r in check.data.itertuples(index=False):
        if r.dedupe_key in have:
            continue
        db.add(Review(
            business_id=business_id, source=r.platform, external_id=None if r.review_id != r.review_id else r.review_id,
            dedupe_key=r.dedupe_key, review_date=r.date,
            rating=None if r.rating != r.rating else float(r.rating),
            text=None if r.text != r.text else r.text,
        ))
        have.add(r.dedupe_key)
        added += 1
    return added, len(keys) - added


@router.post("/import", response_model=ReviewImportResponse)
async def import_reviews(
    background: BackgroundTasks,
    file: UploadFile = File(..., description="Reviews CSV from any platform or feedback form"),
    columns: str | None = Form(None, description='Owner\'s choice of columns as JSON, e.g. {"text": "Ulasan"}'),
    preview: bool = Query(False, description="Check and preview only; do not store"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    limit = get_settings().max_upload_mb * 1024 * 1024
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File exceeds {get_settings().max_upload_mb} MB")
    chosen = owner_columns(columns)

    table = read_sales_file(content)
    if isinstance(table, ValidationResult):
        body = ReviewImportResponse(imported=False, summary={"ok": False, "fatal": True, "total_rows": 0,
                                                             "valid_rows": 0, "rejected_rows": 0, "error_count": 1,
                                                             "warning_count": 0},
                                    issues=[i.to_dict() for i in table.issues])
        return JSONResponse(status_code=422, content=body.model_dump(mode="json"))
    headers = [str(h) for h in table.frame.columns]
    sig = signature(headers, kind="reviews")
    if chosen is not None:
        check = check_reviews(table, columns=chosen, source="owner")
    else:
        saved = saved_columns(db, user.business_id, sig, headers, REVIEW_FIELDS)
        check = check_reviews(table, columns=saved, source="saved" if saved else "detected")

    body = _report(check)
    if not check.ok:
        return JSONResponse(status_code=422, content=body.model_dump(mode="json"))
    if preview:
        return body
    body.added, body.already_had = _store(db, user.business_id, check)
    save_columns(db, user.business_id, sig, check.mapping["fields"])
    db.commit()
    body.imported = True
    if body.added:
        review_sentiment.start(background, user.business_id, retry=True)   # read the new reviews' sentiment
    return body


@router.get("", response_model=ReviewList)
def list_reviews(
    limit: int = Query(20, ge=1, le=200),
    offset: int = Query(0, ge=0),
    sentiment: str | None = Query(None, pattern="^(positive|neutral|negative)$"),
    aspect: str | None = Query(None, pattern="^(" + "|".join(ASPECTS) + ")$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Newest first. ``sentiment`` keeps positive, neutral or negative reviews; with ``aspect`` it keeps the reviews
    that feel that way about that aspect ("negative" + "service": unhappy about the service)."""
    q = (select(Review, ReviewSentiment)
         .outerjoin(ReviewSentiment, ReviewSentiment.review_id == Review.id)
         .where(Review.business_id == user.business_id))
    if aspect:
        about = select(ReviewAspect.review_id).where(ReviewAspect.business_id == user.business_id,
                                                     ReviewAspect.aspect == aspect)
        if sentiment:
            about = about.where(ReviewAspect.label == sentiment)
        q = q.where(Review.id.in_(about))
    elif sentiment:
        q = q.where(ReviewSentiment.label == sentiment)
    total = db.execute(select(func.count()).select_from(q.subquery())).scalar_one()
    rows = db.execute(q.order_by(Review.review_date.desc(), Review.id.desc()).limit(limit).offset(offset)).all()
    found: dict[int, list[dict]] = defaultdict(list)
    for a in db.execute(select(ReviewAspect).where(ReviewAspect.review_id.in_([r.id for r, _ in rows]))).scalars():
        found[a.review_id].append({"aspect": a.aspect, "label": a.label, "snippet": a.snippet})
    order = list(ASPECTS)
    return ReviewList(total=total, items=[
        ReviewOut(id=r.id, review_date=r.review_date, rating=r.rating, text=r.text, source=r.source,
                  sentiment=s.label if s else None, polarity=s.polarity if s else None,
                  sentiment_method=s.method if s else None,
                  aspects=sorted(found[r.id], key=lambda x: order.index(x["aspect"])))
        for r, s in rows])


@router.get("/summary", response_model=ReviewSummary)
def review_summary(
    background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db),
):
    rows = db.execute(select(Review.review_date, Review.rating, Review.source, Review.text, ReviewSentiment.label,
                             ReviewSentiment.polarity)
                      .outerjoin(ReviewSentiment, ReviewSentiment.review_id == Review.id)
                      .where(Review.business_id == user.business_id)).all()
    rated = [r.rating for r in rows if r.rating is not None]
    stars = Counter(min(5, max(1, int(r + 0.5))) for r in rated)
    by_source: dict[str, list] = defaultdict(list)
    months: dict[str, list] = defaultdict(list)
    for r in rows:
        by_source[r.source].append(r.rating)
        months[r.review_date.strftime("%Y-%m")].append(r)

    def avg(xs: list) -> float | None:
        xs = [x for x in xs if x is not None]
        return round(sum(xs) / len(xs), 2) if xs else None

    return ReviewSummary(
        total=len(rows),
        with_text=sum(1 for r in rows if r.text),
        with_rating=len(rated),
        avg_rating=avg(rated),
        date_min=min((r.review_date for r in rows), default=None),
        date_max=max((r.review_date for r in rows), default=None),
        stars={s: stars.get(s, 0) for s in range(1, 6)},
        by_source=sorted(({"source": s, "count": len(v), "avg_rating": avg(v)} for s, v in by_source.items()),
                         key=lambda x: -x["count"]),
        monthly=[_month(m, v, avg) for m, v in sorted(months.items())[-12:]],
        sentiment=_sentiment(db, background, user.business_id, rows, avg),
        aspects=_aspects(db, user.business_id, sum(1 for r in rows if r.text), avg),
    )


def _aspects(db: Session, business_id: int, with_text: int, avg) -> list[dict]:
    """Each aspect customers mention: how often, how they feel, and the clearest good and bad example."""
    by: dict[str, list] = defaultdict(list)
    for a in db.execute(select(ReviewAspect).where(ReviewAspect.business_id == business_id)).scalars():
        by[a.aspect].append(a)
    out = []
    for aspect, hits in by.items():
        labels = Counter(h.label for h in hits)
        best, worst = max(hits, key=lambda h: h.polarity), min(hits, key=lambda h: h.polarity)
        out.append({"aspect": aspect, "mentions": len(hits), "positive": labels.get("positive", 0),
                    "neutral": labels.get("neutral", 0), "negative": labels.get("negative", 0),
                    "avg_polarity": avg([h.polarity for h in hits]),
                    "share": round(len(hits) / with_text, 3) if with_text else 0.0,
                    "example_good": best.snippet if best.label == "positive" else None,
                    "example_bad": worst.snippet if worst.label == "negative" else None})
    return sorted(out, key=lambda x: (-x["mentions"], list(ASPECTS).index(x["aspect"])))


def _month(month: str, rows: list, avg) -> dict:
    labels = Counter(r.label for r in rows if r.label)
    return {"month": month, "count": len(rows), "avg_rating": avg([r.rating for r in rows]),
            "positive": labels.get("positive", 0), "neutral": labels.get("neutral", 0),
            "negative": labels.get("negative", 0), "avg_polarity": avg([r.polarity for r in rows])}


def _sentiment(db: Session, background: BackgroundTasks, business_id: int, rows: list, avg) -> dict:
    """Totals of the reviews read so far; starts reading any that are not read yet."""
    state = review_sentiment.counts(db, business_id)
    if state["pending"] and not state["running"]:
        state["running"] = review_sentiment.start(background, business_id)
    labels = Counter(r.label for r in rows if r.label)
    return {"positive": labels.get("positive", 0), "neutral": labels.get("neutral", 0),
            "negative": labels.get("negative", 0), "avg_polarity": avg([r.polarity for r in rows]),
            "model": review_sentiment.VERSION, **state}


@router.get("/sales-link", response_model=ReviewSalesLink)
def sales_link(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Menu items customers mention with how they sell, and weekly review mood against sales
    (see app/ml/review_sales.py)."""
    sales = load_sales(db, user.business_id)
    rows = db.execute(select(Review.id, Review.review_date, Review.text, ReviewSentiment.polarity,
                             ReviewSentiment.label)
                      .outerjoin(ReviewSentiment, ReviewSentiment.review_id == Review.id)
                      .where(Review.business_id == user.business_id)).all()
    reviews = pd.DataFrame(rows, columns=["id", "review_date", "text", "polarity", "label"])
    if sales.empty:
        return ReviewSalesLink(has_sales=False, items=[], weeks=[], link=None, weeks_compared=0,
                               min_weeks=review_sales.MIN_WEEKS)
    reviews["polarity"] = pd.to_numeric(reviews["polarity"])
    weekly = review_sales.weekly_link(reviews, sales)
    return ReviewSalesLink(has_sales=True, items=review_sales.menu_mentions(reviews, sales), **weekly)


@router.post("/analyse")
def analyse_reviews(background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Read the sentiment of reviews not read yet (e.g. after the model could not be downloaded)."""
    started = review_sentiment.start(background, user.business_id, retry=True)
    return {"started": started, **review_sentiment.counts(db, user.business_id)}


@router.delete("/{review_id}")
def delete_review(review_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Remove one review, e.g. an unwanted answer to the feedback form."""
    review = db.get(Review, review_id)
    if review is None or review.business_id != user.business_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Review not found.")
    db.execute(delete(ReviewAspect).where(ReviewAspect.review_id == review_id))
    db.execute(delete(ReviewSentiment).where(ReviewSentiment.review_id == review_id))
    db.delete(review)
    db.commit()
    return {"deleted": 1}


@router.delete("")
def clear_reviews(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Remove every review of this business (for starting over after a wrong upload)."""
    db.execute(delete(ReviewAspect).where(ReviewAspect.business_id == user.business_id))
    db.execute(delete(ReviewSentiment).where(ReviewSentiment.business_id == user.business_id))
    n = db.execute(delete(Review).where(Review.business_id == user.business_id)).rowcount
    db.commit()
    return {"deleted": n}
