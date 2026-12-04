# Model comparison & selection

> **SYNTHETIC DATA.** These results show the evaluation pipeline works. They are not evidence of accuracy on real Malaysian F&B data.

## Evaluation design

- Target: business-level daily net sales (RM). Closed days are excluded from scoring.
- Train ≤ 2024-09-01 · Validation 2024-09-02 → 2025-08-31 (48 weekly origins) · Test 2025-09-01 → 2025-11-30 (9 origins, evaluated once after selection).
- Each origin produces a 30-day forecast using data up to the origin only. Models are refit at every origin. 7-day metrics use lead times 1–7 of the same forecasts.
- Selection rule: lowest validation WAPE (lead 1–30) among deployable candidates.

## Validation results

| Model | Deployable | WAPE 1–7 | MAE 1–7 | WAPE 1–30 | MAE 1–30 | Bias 1–30 |
|---|---|---|---|---|---|---|
| sarimax ✅ | yes | 8.43% | 390 | 8.99% | 415 | -103 |
| xgboost_D | research only | 8.55% | 396 | 9.17% | 423 | +23 |
| xgboost_C | research only | 8.50% | 393 | 9.18% | 424 | +24 |
| xgboost_B | yes | 8.60% | 398 | 9.41% | 434 | +35 |
| sarima | yes | 9.57% | 443 | 10.42% | 481 | -216 |
| xgboost_A | yes | 9.78% | 452 | 10.67% | 492 | +54 |
| weekday_average_4w | yes | 10.61% | 491 | 11.57% | 534 | -61 |
| seasonal_naive_7 | yes | 12.74% | 589 | 13.38% | 618 | -31 |
| moving_average_28 | yes | 15.15% | 701 | 15.52% | 716 | -18 |

![WAPE by lead](model_selection/wape_by_lead.png)

## Feature ablation (research question, Predictly.md §12)

Same model (XGBoost, same hyper-parameters), same origins; only the feature set changes.

| Set | Features | WAPE 1–7 | WAPE 1–30 | Δ vs A (1–30) | Origins better than A | Origins better than baseline |
|---|---|---|---|---|---|---|
| A | sales + basic calendar | 9.78% | 10.67% | +0.0% | — | 71% |
| B | A + Malaysian holidays/festivals | 8.60% | 9.41% | -11.8% | 75% | 73% |
| C | B + weather (observed weather = oracle) | 8.50% | 9.18% | -14.0% | 90% | 81% |
| D | C + promotions (needs weather forecast) | 8.55% | 9.17% | -14.1% | 83% | 85% |

![Ablation](model_selection/ablation.png)

C and D use **observed** weather for future days, so they show the most weather could help, not what a deployed model would achieve. Promotions (D) are assumed to be planned in advance.

## Selected model

**sarimax**. Best baseline: **weekday_average_4w**.

| Window | Model | WAPE 1–7 | WAPE 1–30 | MAE 1–30 |
|---|---|---|---|---|
| Validation | sarimax | 8.43% | 8.99% | 415 |
| Validation | weekday_average_4w | 10.61% | 11.57% | 534 |
| Test | sarimax | 7.80% | 7.57% | 369 |
| Test | weekday_average_4w | 9.39% | 10.50% | 512 |

### Test results for all candidates (reported only — selection was fixed beforehand)

| Model | WAPE 1–7 | WAPE 1–30 |
|---|---|---|
| xgboost_C | 7.25% | 7.50% |
| xgboost_D | 7.23% | 7.50% |
| sarimax | 7.80% | 7.57% |
| xgboost_B | 7.42% | 7.82% |
| sarima | 9.23% | 9.00% |
| xgboost_A | 9.82% | 9.57% |
| weekday_average_4w | 9.39% | 10.50% |
| seasonal_naive_7 | 12.48% | 13.06% |
| moving_average_28 | 15.81% | 16.06% |

## Prediction intervals

Nominal coverage **80%**. Method: empirical quantiles of actual/forecast ratios from the validation backtest, computed separately for each lead-time bucket (see `app/ml/intervals.py`).

| Lead bucket | Lower × | Upper × | Residuals |
|---|---|---|---|
| 1-7 | 0.889 | 1.148 | 332 |
| 8-14 | 0.887 | 1.160 | 332 |
| 15-30 | 0.877 | 1.171 | 757 |
| 31-90 | 0.877 | 1.171 | reused |

| Window | Coverage | Mean width (RM) | n |
|---|---|---|---|
| Validation (calibration, in-sample) | 79.73% | 1,266 | 1421 |
| Test lead 1–7 | 80.95% | 1,285 | 63 |
| Test lead 1–30 | 82.96% | 1,378 | 270 |

![Test forecast](model_selection/test_forecast.png)

## Saved artifact

`artifacts/models/sarimax-20261204T063111Z/`: refit on all data (2023-01-01 → 2025-11-30). Metadata includes the feature list, parameters, evaluation plan, metrics and interval calibration.

## Limitations

- Synthetic data: the simulator's effects are exactly the features we test, so the gains here are optimistic.
- Only ~3 occurrences of each lunar festival; festival effects are estimated from very few events.
- Test window is 91 days (9 origins); metrics there have high variance.
- 90-day horizon not evaluated yet; the saved model is limited to 30 days.

_Runtime: 231s_