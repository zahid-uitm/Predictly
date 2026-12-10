from __future__ import annotations

import json

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.schemas import DatasetOut, ImportResponse, TrainingJobOut
from app.core.config import get_settings
from app.data.synthetic import generate_sales
from app.data.columns import FIELDS, signature
from app.data.validation import ValidationResult, read_sales_file, validate_sales, validate_sales_table
from app.db.models import ColumnLayout, Dataset, User
from app.db.session import get_db
from app.services import modeling
from app.services.sales_repo import ImportConflict, store_import

router = APIRouter(prefix="/datasets", tags=["datasets"])
MAX_ISSUES_RETURNED = 200


def _maybe_train(db: Session, user: User, background: BackgroundTasks, train: bool) -> TrainingJobOut | None:
    if not train:
        return None
    job = modeling.queue_training(db, user.business_id)
    background.add_task(modeling.run_training_job, job.id)
    return TrainingJobOut.model_validate(job)


def _owner_columns(raw: str | None) -> dict[str, str] | None:
    """The owner's choice of columns, sent as JSON {"date": "Tarikh", ...}; empty choices are left out."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "columns must be a JSON object")
    if not isinstance(data, dict) or not all(isinstance(k, str) and (v is None or isinstance(v, str))
                                             for k, v in data.items()):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "columns must map field names to column names")
    return {k: v for k, v in data.items() if v}


def _saved_columns(db: Session, business_id: int, sig: str, headers: list[str]) -> dict[str, str] | None:
    layout = db.execute(select(ColumnLayout).where(ColumnLayout.business_id == business_id,
                                                   ColumnLayout.signature == sig)).scalar_one_or_none()
    if layout and all(c in headers for c in layout.columns.values()) and all(f in FIELDS for f in layout.columns):
        return dict(layout.columns)
    return None


def _save_columns(db: Session, business_id: int, sig: str, fields: dict[str, str]) -> None:
    layout = db.execute(select(ColumnLayout).where(ColumnLayout.business_id == business_id,
                                                   ColumnLayout.signature == sig)).scalar_one_or_none()
    if layout is None:
        db.add(ColumnLayout(business_id=business_id, signature=sig, columns=dict(fields)))
    else:
        layout.columns = dict(fields)


def _report(result: ValidationResult) -> ImportResponse:
    head = result.data.head(10)
    return ImportResponse(
        imported=False, summary=result.summary(),
        issues=[i.to_dict() for i in result.issues[:MAX_ISSUES_RETURNED]],
        preview_rows=head.astype(object).where(head.notna(), None).to_dict(orient="records") if result.ok else [],
        columns=result.mapping, notes=result.notes,
    )


@router.post("/import", response_model=ImportResponse)
async def import_dataset(
    background: BackgroundTasks,
    file: UploadFile = File(..., description="Sales CSV from any POS; the columns are recognised automatically"),
    columns: str | None = Form(None, description='Owner\'s choice of columns as JSON, e.g. {"date": "Tarikh"}'),
    mode: str = Query("replace", pattern="^(replace|append)$"),
    preview: bool = Query(False, description="Validate and preview only; do not store"),
    train: bool = Query(True, description="Queue model training after import"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    limit = get_settings().max_upload_mb * 1024 * 1024
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File exceeds {get_settings().max_upload_mb} MB")
    chosen = _owner_columns(columns)

    table = read_sales_file(content)
    if isinstance(table, ValidationResult):
        return JSONResponse(status_code=422, content=_report(table).model_dump(mode="json"))
    headers = [str(h) for h in table.frame.columns]
    sig = signature(headers)
    if chosen is not None:
        result = validate_sales_table(table, columns=chosen, source="owner")
    else:
        saved = _saved_columns(db, user.business_id, sig, headers)
        result = validate_sales_table(table, columns=saved, source="saved" if saved else "detected")

    body = _report(result)
    if not result.ok:
        return JSONResponse(status_code=422, content=body.model_dump(mode="json"))
    if preview:
        return body
    try:
        ds = store_import(db, user.business_id, result, file.filename or "upload.csv", mode=mode)
    except ImportConflict as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc))
    # The owner saw these columns before uploading: remember them for the next file from the same POS.
    _save_columns(db, user.business_id, sig, result.mapping["fields"])
    db.commit()
    body.imported = True
    body.dataset = DatasetOut.model_validate(ds)
    body.training_job = _maybe_train(db, user, background, train)
    return body


@router.post("/demo", response_model=ImportResponse)
def load_demo_dataset(
    background: BackgroundTasks,
    train: bool = Query(True),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Replace this business's data with the SYNTHETIC demo cafe dataset."""
    result = validate_sales(generate_sales().astype(str))
    ds = store_import(db, user.business_id, result, "synthetic_demo_cafe.csv", mode="replace", is_synthetic=True)
    return ImportResponse(imported=True, dataset=DatasetOut.model_validate(ds), summary=result.summary(),
                          issues=[], training_job=_maybe_train(db, user, background, train))


@router.get("", response_model=list[DatasetOut])
def list_datasets(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(Dataset).where(Dataset.business_id == user.business_id)
                      .order_by(Dataset.uploaded_at.desc())).scalars().all()
    return [DatasetOut.model_validate(r) for r in rows]
