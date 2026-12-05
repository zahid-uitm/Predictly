"""Versioned model artifact storage (Predictly.md §9: "Store model versions,
training dates and evaluation results").

Layout (``namespace`` isolates businesses, e.g. ``business_12``):
    artifacts/models[/<namespace>]/<model_id>/model.joblib
    artifacts/models[/<namespace>]/<model_id>/metadata.json
    artifacts/models[/<namespace>]/latest.json          -> {"model_id": ...}
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

import joblib

from app.core.config import get_settings

_SAFE = re.compile(r"^[A-Za-z0-9_.\-]+$")


def _check(part: str) -> str:
    if not _SAFE.match(part) or part in {".", ".."}:
        raise ValueError(f"Unsafe path component: {part!r}")
    return part


def models_dir(namespace: str | None = None) -> Path:
    d = get_settings().artifacts_dir / "models"
    if namespace:
        d = d / _check(namespace)
    d.mkdir(parents=True, exist_ok=True)
    return d


def save_model(model, metadata: dict, set_latest: bool = True, namespace: str | None = None) -> str:
    ts = datetime.now(timezone.utc)
    base_id = f"{model.name}-{ts.strftime('%Y%m%dT%H%M%S%fZ')}"
    folder = models_dir(namespace) / base_id
    folder.mkdir(parents=True, exist_ok=False)
    joblib.dump(model, folder / "model.joblib")
    meta = {"model_id": base_id, "model_name": model.name, "created_at": ts.isoformat(),
            "namespace": namespace, **metadata}
    (folder / "metadata.json").write_text(json.dumps(meta, indent=2, default=str), encoding="utf-8")
    if set_latest:
        (models_dir(namespace) / "latest.json").write_text(json.dumps({"model_id": base_id}), encoding="utf-8")
    return base_id


def latest_model_id(namespace: str | None = None) -> str:
    p = models_dir(namespace) / "latest.json"
    if not p.exists():
        raise FileNotFoundError("No trained model found. Run `python -m scripts.train` first.")
    return json.loads(p.read_text(encoding="utf-8"))["model_id"]


def load_metadata(model_id: str | None = None, namespace: str | None = None) -> dict:
    model_id = _check(model_id or latest_model_id(namespace))
    return json.loads((models_dir(namespace) / model_id / "metadata.json").read_text(encoding="utf-8"))


def load_model(model_id: str | None = None, namespace: str | None = None):
    model_id = _check(model_id or latest_model_id(namespace))
    folder = models_dir(namespace) / model_id
    return joblib.load(folder / "model.joblib"), load_metadata(model_id, namespace)


def list_models(namespace: str | None = None) -> list[dict]:
    out = []
    for f in sorted(models_dir(namespace).glob("*/metadata.json")):
        m = json.loads(f.read_text(encoding="utf-8"))
        out.append({k: m.get(k) for k in ("model_id", "model_name", "created_at", "feature_set")})
    return out
