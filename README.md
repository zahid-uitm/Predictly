# Predictly

Mobile sales analytics and forecasting for Malaysian F&B SMEs. The full proposal is in [Predictly.md](Predictly.md).

## Repository layout

```
backend/            Python (FastAPI + ML)
  app/core/         settings
  app/data/         Malaysian calendar, CSV validation, preprocessing, synthetic data
  app/ml/           metrics, features (A-D sets), baselines, models, backtesting, intervals, registry
  reports/          generated EDA + evaluation reports
  scripts/          CLI utilities (data generation, training)
  tests/            pytest suite
mobile/             React Native / Expo app   (coming in a later step)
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
- [ ] Step 4: FastAPI, database, model serving, auth
- [ ] Step 5: Expo mobile app: import + dashboard
- [ ] Step 6: Forecast screen, product analytics, evaluation
- [ ] Step 7: SHAP explanations and uncertainty visualisation
- [ ] Step 8: Integration tests, docs, Docker deployment
