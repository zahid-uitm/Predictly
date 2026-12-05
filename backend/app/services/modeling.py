"""Background training jobs and forecast retrieval for a business."""

from __future__ import annotations

import logging
import math
import traceback
from datetime import datetime, timezone

import pandas as pd
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.data.calendar_my import PROVISIONAL_YEARS, build_calendar
from app.data.preprocess import daily_outlet_sales, product_catalog
from app.db.models import Dataset, TrainedModel
from app.db.session import new_session
from app.ml import registry
from app.ml.explain import explain_forecast
from app.ml.drift import check_drift
from app.ml.forecast import make_forecast
from app.ml.product_forecast import NotEnoughHistory, round_units, train_products
from app.ml.training import train_series
from app.services.periods import apply_mask, list_periods, mask_for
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
            y_raw = daily_outlet_sales(df)["net_sales"]
            unusual = mask_for(list_periods(db, job.business_id), y_raw)
            y = apply_mask(y_raw, unusual)
            model, meta = train_series(y, log=lambda m: log.info("[job %s] %s", job_id, m))
            synthetic = db.execute(select(Dataset.is_synthetic).where(Dataset.business_id == job.business_id)).scalars().all()
            meta["synthetic_data"] = bool(synthetic) and all(synthetic)
            meta["unusual_periods"] = unusual
            meta["recent_history"] = _recent_history(y_raw)
            meta["drift"] = _drift_vs_previous(db, job.business_id, y_raw, job_id)
            meta["products"] = _train_products(df, y, job.business_id, job_id, unusual["dates"])
            artifact_id = registry.save_model(model, meta, namespace=namespace(job.business_id))
            db.execute(update(TrainedModel).where(TrainedModel.business_id == job.business_id).values(is_active=False))
            job.status, job.artifact_id, job.model_name = "ready", artifact_id, model.name
            job.is_active, job.metadata_json = True, _public_meta(meta)
        except Exception as exc:  # report failure on the job instead of crashing the worker
            log.error("Training job %s failed: %s\n%s", job_id, exc, traceback.format_exc())
            job.status, job.error = "failed", str(exc)[:2000]
        job.finished_at = datetime.now(timezone.utc)
        try:
            db.commit()
        except Exception as exc:  # never leave the job stuck as "running" when saving fails
            log.error("Training job %s could not be saved: %s\n%s", job_id, exc, traceback.format_exc())
            db.rollback()
            db.execute(update(TrainedModel).where(TrainedModel.id == job_id).values(
                status="failed", error="Training finished but the result could not be saved. Retrain to try again.",
                is_active=False, finished_at=datetime.now(timezone.utc)))
            db.commit()
    finally:
        db.close()


RECENT_HISTORY_DAYS = 28


def _recent_history(y: pd.Series) -> dict:
    """Last 4 weeks of daily sales as trained on, to recognise the same history at the next training."""
    return {str(d.date()): (None if pd.isna(v) else round(float(v), 2)) for d, v in y.iloc[-RECENT_HISTORY_DAYS:].items()}


def _same_history(y: pd.Series, recent: dict) -> bool:
    for d, v in recent.items():
        now = y.get(pd.Timestamp(d))
        if v is None or now is None or pd.isna(now):
            if not ((v is None) and (now is None or pd.isna(now))):
                return False
        elif abs(float(now) - v) > max(0.01 * abs(v), 0.05):
            return False
    return True


def _drift_vs_previous(db: Session, business_id: int, y: pd.Series, job_id: int) -> dict | None:
    """Compare sales after the active model's data with that model's forecast ranges.

    Only when the new data continues the same history (an append, or a re-upload with more days): a different
    dataset says nothing about the old forecast. Never fails training."""
    try:
        prev = active_model(db, business_id)
        meta = (prev.metadata_json or {}) if prev else {}
        recent = meta.get("recent_history")
        if not prev or not prev.artifact_id or not recent or not _same_history(y, recent):
            return None
        old_end = pd.Timestamp(meta["data_range"]["end"])
        new_days = (y.index.max() - old_end).days
        if new_days < 1:
            return None
        model, full_meta = registry.load_model(prev.artifact_id, namespace=namespace(business_id))
        fc = make_forecast(model, full_meta, min(new_days, int(full_meta.get("max_horizon", 14))))
        return check_drift(fc, y)
    except Exception as exc:
        log.error("Drift check failed for job %s: %s", job_id, exc)
        return None


def _train_products(df: pd.DataFrame, y: pd.Series, business_id: int, job_id: int,
                    left_out: list[str] | None = None) -> dict:
    """Product forecasts are an extra: a failure is recorded on the metadata, never fails the job."""
    try:
        fc, pmeta = train_products(df, y, log=lambda m: log.info("[job %s] %s", job_id, m), left_out=left_out)
        artifact_id = registry.save_model(fc, pmeta, set_latest=False, namespace=namespace(business_id))
        return {"artifact_id": artifact_id, **pmeta}
    except NotEnoughHistory as exc:
        return {"error": str(exc)}
    except Exception as exc:
        log.error("Product forecasts failed for job %s: %s\n%s", job_id, exc, traceback.format_exc())
        return {"error": "Product forecasts could not be trained this time. Retrain to try again."}


def _public_meta(meta: dict) -> dict:
    keys = ["synthetic_data", "target", "tier", "selected", "feature_set", "data_range", "max_horizon",
            "evaluation_plan", "candidates", "validation", "test", "best_baseline", "intervals", "intervals_50",
            "interval_coverage", "drivers", "products", "unusual_periods", "drift", "recent_history"]
    return _json_safe({k: meta.get(k) for k in keys})


def _json_safe(v):
    """Replace NaN / Infinity (not valid JSON; Postgres rejects them) with None, recursively."""
    if isinstance(v, float):
        return v if math.isfinite(v) else None
    if isinstance(v, dict):
        return {k: _json_safe(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_json_safe(x) for x in v]
    return v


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
        "drift": meta.get("drift"),
    }


def explanation_for_business(db: Session, business_id: int, horizon: int) -> dict:
    """Why the deployed model forecasts what it does, day by day, with the same ranges as /forecasts."""
    job = active_model(db, business_id)
    if job is None:
        raise LookupError("No trained model is available yet.")
    model, meta = registry.load_model(job.artifact_id, namespace=namespace(business_id))
    fc = make_forecast(model, meta, horizon).set_index("date")
    y = apply_mask(daily_outlet_sales(load_sales(db, business_id))["net_sales"], meta.get("unusual_periods"))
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


# ------------------------------------------------------------------------------------------ product forecasts
FORECAST_STATUSES = ("model", "weekday", "share")


def _product_model(db: Session, business_id: int):
    job = active_model(db, business_id)
    if job is None:
        raise LookupError("No trained model is available yet.")
    info = (job.metadata_json or {}).get("products")
    if info is None:
        raise PermissionError("This model was trained before product forecasts were added. Retrain to see them.")
    if info.get("error"):
        raise PermissionError(info["error"])
    fc, pmeta = registry.load_model(info["artifact_id"], namespace=namespace(business_id))
    return job, fc, pmeta


def _product_forecasts(db: Session, business_id: int, horizon: int):
    job, fc, pmeta = _product_model(db, business_id)
    if not 1 <= horizon <= pmeta["max_horizon"]:
        raise ValueError(f"horizon must be between 1 and {pmeta['max_horizon']}")
    biz = None
    if any(fc.status[p] == "share" for p in fc.products):
        model, meta = registry.load_model(job.artifact_id, namespace=namespace(business_id))
        b = make_forecast(model, meta, min(horizon, meta.get("max_horizon", horizon)))
        biz = b.set_index("date")["yhat"]
    return job, fc, pmeta, fc.predict(horizon, biz)


def _product_item(pid: str, fc, pmeta: dict, preds: dict, catalog: dict, horizon: int) -> dict:
    status = fc.status[pid]
    f = preds.get(pid)
    if status in FORECAST_STATUSES and (f is None or f["yhat"].isna().any()):
        status = "unpredictable"  # e.g. the business forecast is shorter than the requested horizon
    raw = fc.raw_history if getattr(fc, "raw_history", None) is not None else fc.history
    recent = raw[pid].iloc[-horizon:]
    recent_total = float(recent.fillna(0).sum()) if recent.notna().any() else None
    total = float(f["yhat"].sum()) if status in FORECAST_STATUSES else None
    test = (pmeta["products"].get(pid) or {}).get("test") or {}
    c = catalog.get(pid, {})
    return {
        "product_id": pid,
        "product_name": c.get("product_name"),
        "category": c.get("category"),
        "status": status,
        "total": None if total is None else round_units(total),
        "recent_total": None if recent_total is None else round_units(recent_total),
        "change_pct": (round((total - recent_total) / recent_total * 100, 1)
                       if total is not None and recent_total else None),
        "typical_error_pct": (round(test["chosen_wape"] * 100, 1)
                              if status in ("model", "weekday") and test.get("chosen_wape") is not None else None),
        "rule_error_pct": (round(test["baseline_wape"] * 100, 1)
                           if status == "model" and test.get("baseline_wape") is not None else None),
    }


def _catalog(db: Session, business_id: int) -> dict:
    cat = product_catalog(load_sales(db, business_id))
    return {r["product_id"]: {k: (None if pd.isna(v) else v) for k, v in r.items() if k != "product_id"}
            for r in cat.to_dict("records")}


def product_forecasts_for_business(db: Session, business_id: int, horizon: int) -> dict:
    job, fc, pmeta, preds = _product_forecasts(db, business_id, horizon)
    catalog = _catalog(db, business_id)
    items = [_product_item(p, fc, pmeta, preds, catalog, horizon) for p in fc.products]
    items.sort(key=lambda i: (i["total"] is None, -(i["total"] or 0), i["product_id"]))
    meta = job.metadata_json or {}
    return {
        "horizon": horizon,
        "max_horizon": pmeta["max_horizon"],
        "data_end": fc.data_end.date(),
        "trained_at": job.finished_at,
        "synthetic_data": bool(meta.get("synthetic_data")),
        "unit": "units",
        "counts": pmeta["counts"],
        "test": pmeta.get("test"),
        "items": items,
    }


def product_forecast_detail(db: Session, business_id: int, product_id: str, horizon: int) -> dict:
    job, fc, pmeta, preds = _product_forecasts(db, business_id, horizon)
    if product_id not in fc.status:
        raise KeyError(product_id)
    item = _product_item(product_id, fc, pmeta, preds, _catalog(db, business_id), horizon)
    points = []
    if item["status"] in FORECAST_STATUSES:
        f = preds[product_id]
        cal = build_calendar(f["date"].min(), f["date"].max()).reindex(f["date"])
        for (_, r), hol in zip(f.iterrows(), cal["holiday_name"]):
            points.append({
                "date": r["date"].date(), "h": int(r["h"]), "yhat": round_units(r["yhat"]),
                **({"lower": round_units(r["lower"]), "upper": round_units(r["upper"])} if "lower" in f else {}),
                "holiday": hol or None,
            })
    raw = fc.raw_history if getattr(fc, "raw_history", None) is not None else fc.history
    hist = raw[product_id].iloc[-28:]
    return {
        **item,
        "horizon": horizon,
        "max_horizon": pmeta["max_horizon"],
        "data_end": fc.data_end.date(),
        "synthetic_data": bool((job.metadata_json or {}).get("synthetic_data")),
        "coverage": 0.8 if item["status"] in ("model", "weekday") else None,
        "test_coverage": ((pmeta["products"].get(product_id) or {}).get("test") or {}).get("coverage"),
        "forecast": points,
        "history": [{"date": d.date(), "actual": None if pd.isna(v) else float(v)} for d, v in hist.items()],
    }
