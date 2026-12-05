# Predictly

Mobile sales analytics and forecasting for Malaysian F&B SMEs. The full proposal is in [Predictly.md](Predictly.md).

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
  scripts/          CLI utilities (data generation, training)
  tests/            pytest suite
mobile/             React Native / Expo app (Expo Router, TypeScript, Redux Toolkit)
  src/app/          screens: (auth)/login, register; (app)/(tabs)/dashboard, forecast, products, import, account;
                    (app)/product/[id] (product demand), (app)/model (forecast accuracy)
  src/api/          RTK Query client + response types
  src/components/   UI kit, charts (incl. SVG forecast chart with range band), training status
```

## Backend quick start (Windows PowerShell)

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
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
- **Check the holiday dates.** `app/data/calendar_my.py` covers KL public holidays for 2023–2026. Islamic and lunar dates must be checked against the official gazette before you rely on them for research. Replacement holidays are not included.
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
- [ ] Step 8: Integration tests, docs, Docker deployment
