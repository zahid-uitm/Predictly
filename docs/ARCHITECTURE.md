# Architecture

```mermaid
flowchart TD
    M[Expo app: Android, iOS, web] <-->|HTTPS + JWT| A[FastAPI API]
    A --> AN[Analytics service]
    A --> MS[Modeling service]
    AN <--> DB[(PostgreSQL / SQLite)]
    MS <--> DB
    MS -->|background job| T[Training: tiers, rolling-origin backtests, selection, intervals]
    T --> R[Model registry: /data/artifacts/models/business_N]
    MS -->|load active model| R
    MS --> F[Forecast + nested 50%/80% ranges]
    MS --> X[Explanations: TreeSHAP / SARIMAX effects / source days]
    CSV[CSV / POS export] -->|validate, preview, import| A
    CAL[Malaysian calendar: holidays, Ramadan, festive, payday] --> T
```

## Request flow

1. **Auth.** `POST /auth/register` creates a business and its owner; tokens are HS256 JWTs carrying the user id and
   business id. Every data query is filtered by the caller's `business_id`, so one business never sees another's
   rows, models or forecasts (tested in `test_api.py::test_business_data_isolation`).
2. **Import.** `POST /datasets/import` validates the CSV (`app/data/validation.py`): aliases, date formats, numeric
   checks, row-level errors with line numbers. `?preview=true` validates without storing. Valid rows go to
   `sales_records`; invalid rows are reported and skipped.
3. **Training.** An import queues a training job (`trained_models` row, status `queued`). It runs in the API
   process as a FastAPI background task (`app/services/modeling.py::run_training_job`):
   - the history length picks a **tier** (`app/ml/training.py`):

     | Tier | History | Candidates | Max horizon | Sales drivers |
     |---|---|---|---|---|
     | full | ≥ 820 days | weekday average, SARIMAX, XGBoost (feature set B) | 30 | yes |
     | medium | ≥ 300 days | same | 30 | yes |
     | small | ≥ 90 days | weekday average, seasonal naive | 14 | no |

   - each candidate is scored by rolling-origin backtests on a validation period; the lowest WAPE wins;
   - the winner and the best baseline are then scored once on a held-out test period;
   - empirical 80% and 50% intervals are fitted on validation residuals by lead time and their coverage is checked on test;
   - the final model is refit on all data and saved to the registry with its metadata; it becomes the active model.
   - unusual periods (`app/services/periods.py`): days the owner marked (lockdown, renovation...) are set to missing
     before training, like closed days, so models skip them and accuracy checks do not score them. If that would leave
     fewer than 14 usable days in the latest 4 weeks, days in that window are kept (forecasts start from them).
   - drift (`app/ml/drift.py`): before the new model replaces the old one, sales after the old model's data are checked
     against its 80% ranges, only when the data continues the same history (last 4 weeks unchanged). The result is stored
     with the new model and shown in the app with the two readings: a one-off to mark, or a lasting change.
   - product forecasts (`app/ml/product_forecast.py`, needs 120+ days): one global XGBoost across all products predicts
     units 1-14 days ahead (direct multi-horizon, features relative to each product's 28-day level). Per product, on a
     validation window, it keeps whichever of the model and the 4-week weekday rule was more accurate, and flags the
     product `unpredictable` if even that is off by over 60%. Rare or recently added items get a rough top-down estimate
     (business forecast x usual units per RM on that weekday). 80% ranges come from each product's validation errors;
     error and coverage are reported on an untouched test window. Saved next to the business model; a failure here never
     fails the training job.
4. **Serving.** `GET /forecasts` loads the active model, forecasts from the day after the latest data, and applies
   the intervals. `GET /forecasts/explanation` explains the same numbers; `GET /models/drivers` returns the stored
   SHAP summary; `GET /models/evaluation` returns the backtest results in full.

## Storage

| What | Where | Notes |
|---|---|---|
| Users, businesses, datasets, sales rows, training jobs + metadata | database (`PREDICTLY_DATABASE_URL`) | tables created at startup (`create_all`) |
| Fitted models | `PREDICTLY_ARTIFACTS_DIR/models/business_N/<id>/` | joblib + metadata JSON; must be on a persistent volume |

## Design decisions

- **Training inside the API process.** Keeps the deployment to one service. The cost: run a single API worker,
  and a restart interrupts running jobs. On startup any job left `queued`/`running` is marked failed with a
  "retrain" message (`recover_interrupted_jobs`). A larger deployment would move training to a worker queue.
- **Explain the deployed model, not a convenient one.** SHAP is exact only for the tree model, so the per-day
  explanation matches whatever is deployed (TreeSHAP for XGBoost, additive calendar effects for SARIMAX, the
  averaged days for baselines). The "sales drivers" view uses an XGBoost fitted to the history and is labelled as
  a separate model when it is not the forecast model.
- **Empirical intervals.** Multiplicative residual quantiles by lead-time bucket: simple, model-agnostic, and
  their coverage is reported on unseen data instead of assumed.
