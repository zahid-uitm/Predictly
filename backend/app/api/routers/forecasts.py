from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.schemas import TrainingJobOut
from app.db.models import User
from app.db.session import get_db
from app.services import modeling
from app.services.sales_repo import has_sales

router = APIRouter(tags=["forecasting"])


@router.get("/forecasts")
def get_forecast(horizon: int = Query(7, ge=1, le=90), user: User = Depends(get_current_user),
                 db: Session = Depends(get_db)):
    try:
        return modeling.forecast_for_business(db, user.business_id, horizon)
    except LookupError:
        job = modeling.latest_job(db, user.business_id)
        detail = "No trained model yet." + (f" Latest training job is '{job.status}'." if job else
                                            " Import data or POST /models/train.")
        raise HTTPException(status.HTTP_409_CONFLICT, detail)


@router.get("/forecasts/explanation")
def get_explanation(horizon: int = Query(7, ge=1, le=90), user: User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    """Why the deployed model forecasts each day as it does (SHAP for XGBoost, calendar effects for SARIMAX,
    source days for the weekday rule)."""
    try:
        return modeling.explanation_for_business(db, user.business_id, horizon)
    except LookupError:
        raise HTTPException(status.HTTP_409_CONFLICT, "No trained model yet.")


@router.get("/forecasts/products")
def get_product_forecasts(horizon: int = Query(7, ge=1, le=14), user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """Units each product is expected to sell over the next ``horizon`` days, with the method used for it."""
    try:
        return modeling.product_forecasts_for_business(db, user.business_id, horizon)
    except LookupError:
        raise HTTPException(status.HTTP_409_CONFLICT, "No trained model yet.")
    except PermissionError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc))
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc))


@router.get("/forecasts/products/{product_id}")
def get_product_forecast(product_id: str, horizon: int = Query(7, ge=1, le=14),
                         user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Day-by-day unit forecast for one product, with an 80% range when the method has one."""
    try:
        return modeling.product_forecast_detail(db, user.business_id, product_id, horizon)
    except KeyError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown product: {product_id}")
    except LookupError:
        raise HTTPException(status.HTTP_409_CONFLICT, "No trained model yet.")
    except PermissionError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc))
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc))


@router.get("/models/drivers")
def get_drivers(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """SHAP summary of historical sales drivers (a surrogate XGBoost unless XGBoost is the forecaster)."""
    try:
        return modeling.drivers_for_business(db, user.business_id)
    except LookupError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No trained model yet.")
    except PermissionError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc))


@router.post("/models/train", response_model=TrainingJobOut, status_code=status.HTTP_202_ACCEPTED)
def train(background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not has_sales(db, user.business_id):
        raise HTTPException(status.HTTP_409_CONFLICT, "Import sales data before training.")
    job = modeling.latest_job(db, user.business_id)
    if job and job.status in {"queued", "running"}:
        return TrainingJobOut.model_validate(job)
    job = modeling.queue_training(db, user.business_id)
    background.add_task(modeling.run_training_job, job.id)
    return TrainingJobOut.model_validate(job)


@router.get("/models/status", response_model=TrainingJobOut)
def training_status(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    job = modeling.latest_job(db, user.business_id)
    if job is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No training jobs yet.")
    return TrainingJobOut.model_validate(job)


@router.get("/models/evaluation")
def evaluation(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    job = modeling.active_model(db, user.business_id)
    if job is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No trained model yet.")
    return {"artifact_id": job.artifact_id, "model_name": job.model_name, "trained_at": job.finished_at,
            **job.metadata_json}
