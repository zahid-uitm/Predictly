from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.schemas import DatasetOut, ImportResponse, TrainingJobOut
from app.core.config import get_settings
from app.data.synthetic import generate_sales
from app.data.validation import validate_sales, validate_sales_csv
from app.db.models import Dataset, User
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


@router.post("/import", response_model=ImportResponse)
async def import_dataset(
    background: BackgroundTasks,
    file: UploadFile = File(..., description="CSV with date, product_id, quantity, net_sales"),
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
    result = validate_sales_csv(content)
    body = ImportResponse(
        imported=False, summary=result.summary(),
        issues=[i.to_dict() for i in result.issues[:MAX_ISSUES_RETURNED]],
        preview_rows=result.data.head(10).astype(object).where(result.data.head(10).notna(), None)
        .to_dict(orient="records") if result.ok else [],
    )
    if not result.ok:
        return JSONResponse(status_code=422, content=body.model_dump(mode="json"))
    if preview:
        return body
    try:
        ds = store_import(db, user.business_id, result, file.filename or "upload.csv", mode=mode)
    except ImportConflict as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc))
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
