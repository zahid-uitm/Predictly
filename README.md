# Predictly

Mobile sales analytics and forecasting for Malaysian F&B SMEs. The full proposal is in [Predictly.md](Predictly.md).

Docs: [architecture](docs/ARCHITECTURE.md) · [API reference](docs/API.md) · [deployment](docs/DEPLOYMENT.md)

## Run everything with Docker

```powershell
Copy-Item .env.example .env    # then set PREDICTLY_SECRET_KEY and POSTGRES_PASSWORD in .env
docker compose up --build -d
docker compose exec api python -m scripts.smoke_test
```

Web app: http://localhost:8080 · API docs: http://localhost:8000/docs. Details, hosting and phone builds: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Repository layout

```
backend/            Python (FastAPI + ML)
  app/core/         settings
  app/data/         Malaysian calendar, CSV validation, preprocessing, synthetic data
  app/ml/           metrics, features (A-D sets), baselines, models, backtesting, intervals, registry
  app/api/          FastAPI routers, schemas, auth dependency
  app/db/           SQLAlchemy models + session (SQLite by default, PostgreSQL via PREDICTLY_DATABASE_URL)
  app/services/     analytics, per-business training, sales persistence
  reports/          generated EDA + evaluation reports
  scripts/          CLI utilities (data generation, training, smoke_test for a running deployment)
  tests/            pytest suite (unit, API, integration journeys)
  Dockerfile        API image
mobile/             React Native / Expo app (Expo Router, TypeScript, Redux Toolkit)
  src/app/          screens: (auth)/login, register; (app)/(tabs)/dashboard, forecast, products, import, account;
                    (app)/product/[id] (product demand), (app)/model (forecast accuracy)
                    (app)/day/[date] (why this forecast), (app)/drivers (what drives your sales)
  src/api/          RTK Query client + response types
  src/components/   UI kit, charts (incl. SVG fan chart with 50%/80% bands), explanation charts, training status
  Dockerfile        web build served by nginx
docs/               architecture, API reference, deployment
docker-compose.yml  PostgreSQL + API + web app
```

## Backend quick start (Windows PowerShell)

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest
.venv\Scripts\python -m scripts.generate_synthetic_data   # writes data/generated/*.csv
.venv\Scripts\python -m scripts.eda                       # EDA report -> reports/eda/
.venv\Scripts\python -m scripts.run_baselines             # baseline validation -> reports/baselines.md
.venv\Scripts\python -m scripts.train                     # compare, select, test, save model (~4 min)
```

## Run the API (Windows PowerShell)

Run these from the `backend` folder, not the repository root:

```powershell
cd backend
.venv\Scripts\uvicorn app.main:app --reload --host 0.0.0.0
```

API docs: http://127.0.0.1:8000/docs. `--host 0.0.0.0` lets a phone on the same Wi-Fi reach it; drop it if you only use the web app or an emulator. Outside development, set `PREDICTLY_SECRET_KEY`.

## Tests

```powershell
cd backend
.venv\Scripts\python -m pytest                                  # all tests on SQLite (~20 s)
.venv\Scripts\python -m pytest tests/test_integration.py        # user journeys and deployment behaviour
```

The API and integration tests also run against PostgreSQL. Point `PREDICTLY_TEST_DATABASE_URL` at an empty,
throwaway database; the tests drop all tables in it. Without Docker, `pgserver` (in `requirements-dev.txt`) starts a
local PostgreSQL:

```powershell
.venv\Scripts\python -c "import pgserver; s = pgserver.get_server('.pgtest', cleanup_mode=None); s.psql('CREATE DATABASE predictly_test;'); print(s.get_uri('predictly_test'))"
$env:PREDICTLY_TEST_DATABASE_URL = "<the printed URI>"
.venv\Scripts\python -m pytest tests/test_api.py tests/test_integration.py
```

To check a running server end to end: `.venv\Scripts\python -m scripts.smoke_test http://127.0.0.1:8000`.

## Mobile app quick start

Needs **Node.js 22.13 or newer** (Expo SDK 58). With `fnm`: `fnm install 22`, then `fnm use 22`.

```powershell
cd mobile
npm install
npx expo start
```

Then press `w` for the web version, `a` for an Android emulator, or scan the QR code with Expo Go on a phone. The app finds the API automatically (phone: your PC's LAN IP from Expo; Android emulator: `10.0.2.2`; web and iOS simulator: `localhost`). To point it elsewhere, copy `mobile/.env.example` to `mobile/.env.local` and set `EXPO_PUBLIC_API_URL`.

Checks: `npm run typecheck` and `npm run lint`.

## Data notes

- **The demo data is synthetic.** `app/data/synthetic.py` simulates a Kuala Lumpur cafe, and the weekend, Ramadan, festive, rain and promotion effects are assumptions written into the simulator. Models trained on it show that the pipeline works. They say nothing about real businesses.
- **Check the holiday dates.** `app/data/calendar_my.py` covers KL public holidays for 2023–2027 (2027 provisional). Islamic and lunar dates must be checked against the official gazette before you rely on them for research. Replacement holidays are not included.
- **Closed days vs. zero sales.** A date with no rows at all counts as closed or missing, and its value is NaN. On an open date, a product with no rows sold 0 units.

## CSV format

Required: `date`, `product_id`, `quantity`, `net_sales`.
Optional: `transaction_id`, `outlet_id`, `product_name`, `category`, `unit_price`, `discount`, `promotion_flag`, `stock_on_hand`, `timestamp`.
Dates can be `YYYY-MM-DD` or `DD/MM/YYYY`. Common aliases such as `qty`, `sku` and `sales` are accepted.

## Build progress

- [x] Step 1: Data foundation (calendar, validation, preprocessing, synthetic data, tests)
- [x] Step 2: EDA, feature engineering, baselines, rolling-origin backtesting (see `backend/reports/`)
- [x] Step 3: XGBoost / SARIMA(X) comparison, A-D ablation, prediction intervals, model registry (see `backend/reports/model_selection.md`)
- [x] Step 4: FastAPI, database, model serving, auth
- [x] Step 5: Expo mobile app: login, CSV import with validation preview, dashboard
- [x] Step 6: Forecast screen with 80% ranges, product list + demand detail (`GET /analytics/products/{id}`), plain-language model evaluation
- [x] Step 7: Explanations and uncertainty (`backend/app/ml/explain.py`). "Why this forecast" (`GET /forecasts/explanation`, tap a day on the Forecast tab) explains the model actually in use: exact TreeSHAP for XGBoost, fitted calendar effects for SARIMAX, the averaged source days for baseline rules. "What drives your sales" (`GET /models/drivers`) is SHAP on an XGBoost fitted to the history, labelled as a surrogate when it is not the forecast model (needs about 10 months of data). Forecasts now carry nested 50% and 80% ranges, shown as a fan chart and per-day range bar; the accuracy screen shows the range by distance ahead and tested coverage of both. Models trained before this step need a retrain to get drivers and the 50% range.
- [x] Step 8: Integration tests (`tests/test_integration.py`; API and integration suites also pass on PostgreSQL 16), restart recovery for interrupted training, Docker Compose deployment (PostgreSQL + API + web), smoke test, docs
- [x] Product forecasts (`backend/app/ml/product_forecast.py`, `GET /forecasts/products`): expected units per product for the next 7 or 14 days with 80% ranges, shown on each product page and in a "Next 7 days" view of the Products tab. Each product uses whichever of the global XGBoost model and the weekday rule tested better; rare items get a rough share of the business forecast. Models trained before this need a retrain.
- [x] Unusual periods and drift warnings (`GET/POST/DELETE /periods`, `app/ml/drift.py`): owners mark one-off periods (PKP, renovation, roadworks) that are left out of training and accuracy checks at the next retrain; after an upload, sales that fall outside the previous forecast's ranges raise a warning on Home and Forecast with a shortcut to mark them.

## MVP acceptance criteria (Predictly.md §16)

| Criterion | Where it is met | Evidence |
|---|---|---|
| Import a valid CSV and report invalid rows clearly | Import tab, `POST /datasets/import` | `test_import_preview_reports_invalid_rows`, `test_messy_pos_export_journey` |
| Analytics consistent with imported data | Dashboard, Products | `test_overview_matches_data`, `test_product_detail`, `test_messy_pos_export_journey` |
| 7- and 30-day forecasts from a trained model | Forecast tab | `test_training_completed_and_forecast`, smoke test |
| ≥ 2 candidate models vs a seasonal-naive baseline on unseen data | `backend/reports/model_selection.md`, accuracy screen | SARIMAX, XGBoost and baselines on a held-out test period |
| Prediction intervals with documented method and coverage | Forecast tab, accuracy screen | empirical 80%/50% intervals; coverage on test reported per model |
| SHAP explanations of tree-model predictions | Forecast day detail, Sales drivers | `test_explain.py` (SHAP sums exactly to the prediction) |
| Mobile app on authenticated API endpoints | the Expo app | `test_requires_auth`, `test_rejects_forged_and_expired_tokens`, `test_business_data_isolation` |
| Reproducible training, limitations, deployment | this README, `docs/` | seeded synthetic data, `scripts/train.py`, [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

## Limitations

- **Accuracy figures come from synthetic data.** They show the pipeline works, not how well it forecasts a real cafe.
- **Too little history limits what is possible.** Businesses with under 90 days get no forecast. Under about 10
  months, only the simple weekday rules are used, forecasts reach 14 days, and there are no sales drivers.
- **SHAP and calendar effects are associations, not causes.** A holiday effect includes anything else that tends
  to happen on those days.
- **Forecasts are business-level daily sales.** Product-level forecasts, stock recommendations and weather
  forecasts are not included.
- **Training runs inside the API.** Deploy one API worker. A restart interrupts training (the job is marked failed
  and can be retried). Scaling out would need a job queue.
- **No database migrations yet.** Tables are created at startup. Schema changes to an existing database need
  Alembic or a manual migration.
- **Holiday dates for 2027 are provisional** (forecasts touching them are flagged) until checked against the official gazette.
