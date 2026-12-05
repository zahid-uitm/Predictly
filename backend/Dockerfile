# Predictly API: FastAPI + forecasting models.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    MPLCONFIGDIR=/tmp/matplotlib \
    PREDICTLY_ENVIRONMENT=production \
    PREDICTLY_ARTIFACTS_DIR=/data/artifacts \
    PREDICTLY_DATA_DIR=/data/files

# Small matrices: one linear-algebra thread is faster for SARIMAX and gives the same fit on every machine.
ENV OPENBLAS_NUM_THREADS=1

# XGBoost needs the OpenMP runtime.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
COPY scripts ./scripts

RUN useradd --create-home --uid 10001 predictly \
    && mkdir -p /data/artifacts /data/files \
    && chown -R predictly:predictly /data
USER predictly
VOLUME ["/data"]

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"

# One worker: training jobs run inside the API process (see README, "Deployment").
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
