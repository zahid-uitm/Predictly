"""Predictly FastAPI application.

Run (from backend/):
    .venv\\Scripts\\uvicorn app.main:app --reload
Docs: http://127.0.0.1:8000/docs
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import __version__
from app.api.routers import analytics, auth, datasets, forecasts
from app.core.config import get_settings
from app.db.session import init_db
from app.ml.training import InsufficientHistory

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings().validate_for_production()
    init_db()
    yield


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title=s.app_name, version=__version__, lifespan=lifespan,
                  description="Sales analytics and forecasting for Malaysian F&B SMEs.")
    app.add_middleware(CORSMiddleware, allow_origins=s.cors_origins, allow_credentials=False,
                       allow_methods=["*"], allow_headers=["*"])

    @app.exception_handler(InsufficientHistory)
    async def _insufficient(_: Request, exc: InsufficientHistory):
        return JSONResponse(status_code=422, content={"detail": str(exc)})

    @app.exception_handler(ValueError)
    async def _value_error(_: Request, exc: ValueError):
        return JSONResponse(status_code=422, content={"detail": str(exc)})

    @app.get("/health", tags=["meta"])
    def health():
        return {"status": "ok", "version": __version__}

    for r in (auth.router, datasets.router, analytics.router, forecasts.router):
        app.include_router(r)
    return app


app = create_app()
