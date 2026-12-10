"""Database tables. Every business-owned row carries ``business_id`` for isolation."""

from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Business(Base):
    __tablename__ = "businesses"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    users: Mapped[list["User"]] = relationship(back_populates="business")


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(300))
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    business: Mapped[Business] = relationship(back_populates="users")


class Dataset(Base):
    __tablename__ = "datasets"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    filename: Mapped[str] = mapped_column(String(300))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    rows: Mapped[int] = mapped_column(Integer)
    date_min: Mapped[date | None] = mapped_column(Date)
    date_max: Mapped[date | None] = mapped_column(Date)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=False)
    summary: Mapped[dict] = mapped_column(JSON, default=dict)


class SalesRecord(Base):
    __tablename__ = "sales_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"))
    dataset_id: Mapped[int] = mapped_column(ForeignKey("datasets.id", ondelete="CASCADE"))
    date: Mapped[date] = mapped_column(Date)
    outlet_id: Mapped[str] = mapped_column(String(64), default="DEFAULT")
    product_id: Mapped[str] = mapped_column(String(128))
    product_name: Mapped[str | None] = mapped_column(String(300))
    category: Mapped[str | None] = mapped_column(String(200))
    quantity: Mapped[float] = mapped_column(Float)
    net_sales: Mapped[float] = mapped_column(Float)
    unit_price: Mapped[float | None] = mapped_column(Float)
    discount: Mapped[float | None] = mapped_column(Float)
    promotion_flag: Mapped[int | None] = mapped_column(Integer)
    transaction_id: Mapped[str | None] = mapped_column(String(128))

    __table_args__ = (Index("ix_sales_business_date", "business_id", "date"),)


class TrainedModel(Base):
    __tablename__ = "trained_models"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="queued")  # queued|running|ready|failed
    artifact_id: Mapped[str | None] = mapped_column(String(200))
    model_name: Mapped[str | None] = mapped_column(String(100))
    error: Mapped[str | None] = mapped_column(String(2000))
    is_active: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    metadata_json: Mapped[dict] = mapped_column(JSON, default=dict)


class UnusualPeriod(Base):
    """Dates the owner marked as not normal trading (lockdown, renovation, roadworks...). Left out of training."""
    __tablename__ = "unusual_periods"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date] = mapped_column(Date)
    label: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class ColumnLayout(Base):
    """Which column of a POS export is which field, as the owner confirmed it. Matched by the file's set of column
    names, so the next export from the same POS needs no questions."""
    __tablename__ = "column_layouts"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"))
    signature: Mapped[str] = mapped_column(String(40))
    columns: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
    __table_args__ = (Index("ix_layout_business_signature", "business_id", "signature", unique=True),)


class Review(Base):
    """One customer review or piece of feedback. Who wrote it is never stored: only when, how many stars, what they
    said and where it came from."""
    __tablename__ = "reviews"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"))
    source: Mapped[str] = mapped_column(String(30))                    # google, facebook, ... or "upload"
    external_id: Mapped[str | None] = mapped_column(String(200))       # the platform's own review id, if given
    dedupe_key: Mapped[str] = mapped_column(String(40))                # the same review is only stored once
    review_date: Mapped[date] = mapped_column(Date)
    rating: Mapped[float | None] = mapped_column(Float)                # 1-5 stars
    text: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    __table_args__ = (
        Index("ix_reviews_business_key", "business_id", "dedupe_key", unique=True),
        Index("ix_reviews_business_date", "business_id", "review_date"),
    )


class ReviewSentiment(Base):
    """How positive or negative a review is, as worked out by app/ml/sentiment.py. One row per review; ``version``
    says which model and slang list produced it, so reviews are read again when either changes."""
    __tablename__ = "review_sentiments"
    review_id: Mapped[int] = mapped_column(ForeignKey("reviews.id", ondelete="CASCADE"), primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(10))               # negative, neutral, positive
    polarity: Mapped[float] = mapped_column(Float)               # -1 .. +1
    confidence: Mapped[float | None] = mapped_column(Float)      # the text model's top probability
    method: Mapped[str] = mapped_column(String(10))              # text, stars, blend
    version: Mapped[str] = mapped_column(String(60))
    analysed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class ReviewAspect(Base):
    """Something a review talks about (food, service, price...) and how the customer feels about it, from
    app/ml/aspects.py. Rewritten whenever the review is read again."""
    __tablename__ = "review_aspects"
    __table_args__ = (Index("ix_review_aspects_business_aspect", "business_id", "aspect"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    review_id: Mapped[int] = mapped_column(ForeignKey("reviews.id", ondelete="CASCADE"), index=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"))
    aspect: Mapped[str] = mapped_column(String(20))
    label: Mapped[str] = mapped_column(String(10))
    polarity: Mapped[float] = mapped_column(Float)
    snippet: Mapped[str] = mapped_column(String(200))


class FeedbackLink(Base):
    """The business's own feedback form: customers open /f/<token> (usually from a QR code on the table) and leave
    stars and a comment without signing in. A new token stops the old link and QR code from working."""
    __tablename__ = "feedback_links"
    id: Mapped[int] = mapped_column(primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), unique=True)
    token: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
