# Baseline validation results

> SYNTHETIC DATA — demonstrates the evaluation pipeline only.

| Period | Start | End |
|---|---|---|
| Train | 2023-01-01 | 2024-09-01 |
| Validation (rolling origins, step 7d) | 2024-09-02 | 2025-08-31 |
| Test (untouched) | 2025-09-01 | 2025-11-30 |

## Business-level daily net sales (RM)

### Horizon 7 days (52 origins)

| Model | MAE | RMSE | WAPE | Bias |
|---|---|---|---|---|
| seasonal_naive_7 | 599.8 | 776.5 | 12.9% | -11.3 |
| moving_average_28 | 707.9 | 869.9 | 15.2% | -17.0 |
| weekday_average_4w | 489.6 | 638.3 | 10.5% | -27.5 |

Best baseline by MAE: **weekday_average_4w**

### Horizon 30 days (48 origins)

| Model | MAE | RMSE | WAPE | Bias |
|---|---|---|---|---|
| seasonal_naive_7 | 617.7 | 801.8 | 13.4% | -31.5 |
| moving_average_28 | 716.3 | 891.3 | 15.5% | -17.9 |
| weekday_average_4w | 534.0 | 691.0 | 11.6% | -60.7 |

Best baseline by MAE: **weekday_average_4w**

## Product-level daily quantity (pooled over all products)

### Horizon 7 days

| Model | MAE | RMSE | WAPE | Bias |
|---|---|---|---|---|
| seasonal_naive_7 | 11.0 | 14.9 | 23.6% | -0.1 |
| moving_average_28 | 9.8 | 13.0 | 21.0% | -0.2 |
| weekday_average_4w | 9.3 | 12.5 | 20.0% | -0.3 |

### Horizon 30 days

| Model | MAE | RMSE | WAPE | Bias |
|---|---|---|---|---|
| seasonal_naive_7 | 11.6 | 15.6 | 25.1% | -0.3 |
| moving_average_28 | 10.2 | 13.7 | 22.0% | -0.2 |
| weekday_average_4w | 9.8 | 13.3 | 21.2% | -0.6 |

## Notes

- MAE/RMSE are in RM (business) or units (products); WAPE = Σ|error| / Σ|actual|.
- Bias > 0 means over-forecasting. Closed days are excluded from scoring.
- Any Step 3 model must be compared against the best baseline on the same origins.
