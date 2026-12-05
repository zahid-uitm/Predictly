"""Background training jobs and forecast retrieval for a business."""

from __future__ import annotations

import logging
import traceback
from datetime import datetime, timezone

import pandas as pd
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.data.calendar_my import PROVISIONAL_YEARS, build_calendar
from app.data.preprocess import daily_outlet_sales
from app.db.models import Dataset, TrainedModel
from app.db.session import new_session
from app.ml import registry
from app.ml.explain import explain_forecast
from app.ml.forecast import make_forecast
from app.ml.training import train_series
from app.services.sales_repo import load_sales

log = logging.getLogger("predictly.training")
LOW_CONFIDENCE_REL_WIDTH = 0.5


def namespace(business_id: int) -> str:
    return f"business_{business_id}"


def queue_training(db: Session, business_id: int) -> TrainedModel:
    job = TrainedModel(business_id=business_id, status="queued")
    db.add(job)
    db.commit()
    return job


def recover_interrupted_jobs() -> int:
    """Mark jobs left queued/running by a previous process as failed (training runs in-process, so a
    restart or redeploy kills them). Called once at startup; returns how many were marked."""
    db = new_session()
    try:
        res = db.execute(
            update(TrainedModel)
            .where(TrainedModel.status.in_(("queued", "running")))
            .values(status="failed", error="Interrupted by a server restart. Retrain to try again.",
                    finished_at=datetime.now(timezone.utc))
        )
        db.commit()
        return res.rowcount or 0
    finally:
        db.close()


def run_training_job(job_id: int) -> None:
    """Executed in a background task with its own DB session."""
    db = new_session()
    try:
        job = db.get(TrainedModel, job_id)
        if job is None:
            return
        job.status = "running"
        db.commit()
        try:
            df = load_sales(db, job.business_id)
            if df.empty:
                raise ValueError("No sales data imported.")
            y = daily_outlet_sales(df)["net_sales"]
            model, meta = train_series(y, log=lambda m: log.info("[job %s] %s", job_id, m))
            synthetic = db.execute(select(Dataset.is_synthetic).where(Dataset.business_id == job.business_id)).scalars().all()
            meta["synthetic_data"] = bool(synthetic) and all(synthetic)
            artifact_id = registry.save_model(model, meta, namespace=namespace(job.business_id))
            db.execute(update(TrainedModel).where(TrainedModel.business_id == job.business_id).values(is_active=False))
            job.status, job.artifact_id, job.model_name = "ready", artifact_id, model.name
            job.is_active, job.metadata_json = True, _public_meta(meta)
        except Exception as exc:  # report failure on the job instead of crashing the worker
            log.error("Training job %s failed: %s\n%s", job_id, exc, traceback.format_exc())
            job.status, job.error = "failed", str(exc)[:2000]
        job.finished_at = datetime.now(timezone.utc)
        db.commit()
    finally:
        db.close()


def _public_meta(meta: dict) -> dict:
    keys = ["synthetic_data", "target", "tier", "selected", "feature_set", "data_range", "max_horizon",
            "evaluation_plan", "candidates", "validation", "test", "best_baseline", "intervals", "intervals_50",
            "interval_coverage", "drivers"]
    return {k: meta.get(k) for k in keys}


def active_model(db: Session, business_id: int) -> TrainedModel | None:
    return db.execute(select(TrainedModel).where(TrainedModel.business_id == business_id,
                                                 TrainedModel.is_active.is_(True))).scalars().first()


def latest_job(db: Session, business_id: int) -> TrainedModel | None:
    return db.execute(select(TrainedModel).where(TrainedModel.business_id == business_id)
                      .order_by(TrainedModel.id.desc())).scalars().first()


def forecast_for_business(db: Session, business_id: int, horizon: int, history_days: int = 28) -> dict:
    job = active_model(db, business_id)
    if job is None:
        raise LookupError("No trained model is available yet.")
    model, meta = registry.load_model(job.artifact_id, namespace=namespace(business_id))
    fc = make_forecast(model, meta, horizon)
    cal = build_calendar(fc["date"].min(), fc["date"].max()).reindex(fc["date"])
    rel_width = (fc["upper"] - fc["lower"]) / fc["yhat"].where(fc["yhat"] > 0)

    df = load_sales(db, business_id)
    daily = daily_outlet_sales(df)["net_sales"]
    hist = daily.iloc[-history_days:]

    warnings = []
    if meta.get("synthetic_data"):
        warnings.append("Model trained on SYNTHETIC demo data - not a real business forecast.")
    if any(d.year in PROVISIONAL_YEARS for d in fc["date"]):
        warnings.append("Some holiday dates in this forecast are provisional (not yet gazetted).")
    if horizon > 14:
        warnings.append("Uncertainty grows with horizon; treat later days as rough guidance.")
    data_end = pd.Timestamp(meta["data_range"]["end"]).date()

    points = []
    for (_, r), (_, c), rw in zip(fc.iterrows(), cal.iterrows(), rel_width):
        hol = c["holiday_name"] or None
        points.append({
            "date": r["date"].date(), "h": int(r["h"]),
            "yhat": round(float(r["yhat"]), 2), "lower": round(float(r["lower"]), 2), "upper": round(float(r["upper"]), 2),
            **({"lower_50": round(float(r["lower_50"]), 2), "upper_50": round(float(r["upper_50"]), 2)}
               if "lower_50" in fc else {}),
            "holiday": hol,
            "low_confidence": bool((rw is not None and rw > LOW_CONFIDENCE_REL_WIDTH) or hol is not None),
        })
    cov = (meta.get("interval_coverage") or {}).get("test") or {}
    cov50 = (meta.get("interval_coverage") or {}).get("test_50") or {}
    return {
        "model": {"artifact_id": job.artifact_id, "name": job.model_name, "trained_at": job.finished_at,
                  "data_end": data_end, "synthetic_data": bool(meta.get("synthetic_data"))},
        "horizon": horizon, "unit": "RM",
        "history": [{"date": d.date(), "actual": None if pd.isna(v) else round(float(v), 2)} for d, v in hist.items()],
        "forecast": points,
        "total_yhat": round(float(fc["yhat"].sum()), 2),
        "interval": {"coverage": meta["intervals"]["coverage"], "method": meta["intervals"]["method"],
                     "test_coverage": cov.get("coverage"),
                     "inner_coverage": (meta.get("intervals_50") or {}).get("coverage"),
                     "inner_test_coverage": cov50.get("coverage")},
        "warnings": warnings,
    }


def explanation_for_business(db: Session, business_id: int, horizon: int) -> dict:
    """Why the deployed model forecasts what it does, day by day, with the same ranges as /forecasts."""
    job = active_model(db, business_id)
    if job is None:
        raise LookupError("No trained model is available yet.")
    model, meta = registry.load_model(job.artifact_id, namespace=namespace(business_id))
    fc = make_forecast(model, meta, horizon).set_index("date")
    y = daily_outlet_sales(load_sales(db, business_id))["net_sales"]
    exp = explain_forecast(model, meta, horizon, y)
    cal = build_calendar(fc.index.min(), fc.index.max())
    for day in exp["days"]:
        r = fc.loc[pd.Timestamp(day["date"])]
        day.update({"h": int(r["h"]), "forecast": round(float(r["yhat"]), 2),
                    "lower": round(float(r["lower"]), 2), "upper": round(float(r["upper"]), 2),
                    "holiday": cal.loc[pd.Timestamp(day["date"]), "holiday_name"] or None})
        if "lower_50" in fc:
            day.update({"lower_50": round(float(r["lower_50"]), 2), "upper_50": round(float(r["upper_50"]), 2)})
    return {
        "model": {"name": job.model_name, "artifact_id": job.artifact_id, "synthetic_data": bool(meta.get("synthetic_data"))},
        "interval": {"coverage": meta["intervals"]["coverage"],
                     "inner_coverage": (meta.get("intervals_50") or {}).get("coverage")},
        **exp,
    }


def drivers_for_business(db: Session, business_id: int) -> dict:
    job = active_model(db, business_id)
    if job is None:
        raise LookupError("No trained model is available yet.")
    meta = job.metadata_json or {}
    drivers = meta.get("drivers")
    if drivers is None:
        tier = meta.get("tier")
        if tier == "small":
            raise PermissionError("Sales drivers need about 10 months of history; import more data to see them.")
        raise PermissionError("This model was trained before sales drivers were added. Retrain to see them.")
    return {"synthetic_data": bool(meta.get("synthetic_data")), "forecast_model": job.model_name, **drivers}
