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
