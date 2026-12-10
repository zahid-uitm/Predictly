"""Request/response schemas."""

from __future__ import annotations

from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    business_name: str = Field(min_length=1, max_length=200)

    @field_validator("email")
    @classmethod
    def _lower(cls, v: str) -> str:
        return v.lower()


class GoogleLoginRequest(BaseModel):
    id_token: str = Field(min_length=20, max_length=4096)
    # Only needed the first time, when the Google account has no Predictly account yet.
    business_name: str | None = Field(default=None, min_length=1, max_length=200)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class BusinessOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str


class MeResponse(BaseModel):
    id: int
    email: str
    business: BusinessOut


class DatasetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    filename: str
    uploaded_at: datetime
    rows: int
    date_min: date | None
    date_max: date | None
    is_synthetic: bool


class TrainingJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    status: str
    model_name: str | None
    artifact_id: str | None
    error: str | None
    is_active: bool
    created_at: datetime
    finished_at: datetime | None


class ImportResponse(BaseModel):
    imported: bool
    dataset: DatasetOut | None = None
    summary: dict
    issues: list[dict]
    preview_rows: list[dict] = []
    training_job: TrainingJobOut | None = None
    # Which file column became which field: {fields, confidence, source, headers, unused}. See app/data/columns.py.
    columns: dict | None = None
    notes: list[str] = []


# ---------------------------------------------------------------- customer reviews
class ReviewImportResponse(BaseModel):
    imported: bool
    added: int = 0             # new reviews stored
    already_had: int = 0       # reviews in the file that were stored before (not added twice)
    summary: dict
    issues: list[dict]
    preview_rows: list[dict] = []
    columns: dict | None = None
    notes: list[str] = []


class ReviewOut(BaseModel):
    id: int
    review_date: date
    rating: float | None
    text: str | None
    source: str
    sentiment: str | None = None       # negative, neutral, positive (None until read)
    polarity: float | None = None      # -1 .. +1
    sentiment_method: str | None = None  # text, stars, blend
    aspects: list[dict] = []           # [{aspect, label, snippet}]: what the review talks about and how it feels


class ReviewList(BaseModel):
    total: int
    items: list[ReviewOut]


class ReviewSalesLink(BaseModel):
    has_sales: bool
    items: list[dict]          # menu items named in reviews: [{item, products, mentions, positive, neutral, negative,
                               #   avg_polarity, sales_28d, sales_change (%), rank, products_total, example_good,
                               #   example_bad}]
    weeks: list[dict]          # last 26 weeks with reviews: [{week, reviews, avg_polarity, negative, sales,
                               #   sales_vs_usual (%)}]
    link: dict | None          # {r, p_value, strength, direction, complaint_weeks, after_complaints, after_others}
    weeks_compared: int
    min_weeks: int


class ReviewSummary(BaseModel):
    total: int
    with_text: int
    with_rating: int
    avg_rating: float | None
    date_min: date | None
    date_max: date | None
    stars: dict[int, int]              # 1..5 -> how many reviews (ratings rounded to whole stars)
    by_source: list[dict]              # [{source, count, avg_rating}]
    monthly: list[dict]                # last 12 months with reviews: [{month, count, avg_rating, positive, neutral,
                                       #   negative, avg_polarity}]
    sentiment: dict                    # {positive, neutral, negative, avg_polarity, analysed, stars_only, pending,
                                       #   running, error, model}
    aspects: list[dict] = []           # most talked about first: [{aspect, mentions, positive, neutral, negative,
                                       #   avg_polarity, share (of reviews with text), example_good, example_bad}]
