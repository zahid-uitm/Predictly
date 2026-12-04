# Predictly

> A mobile-based intelligent business analytics and sales forecasting system using machine learning, designed for Malaysian food and beverage (F&B) SMEs.

**Status:** Proposed project — features and architecture below are planned, not implemented.

## 1. Project overview

Predictly helps business owners understand historical performance, forecast future sales and product demand, and make informed operational decisions through a mobile application. It combines data analytics, machine learning, time-series forecasting, explainable AI and optional generative AI.

## 2. Problem statement

Small F&B businesses may rely on historical sales reports and manual estimates when planning stock, promotions and staffing. Demand can fluctuate with weekends, festivals, weather and promotions. Predictly aims to reduce uncertainty by providing accessible forecasts, explanations and decision-support tools. These assumptions should be validated with target users.

## 3. Objectives

- Visualize historical sales, revenue, transactions and product performance.
- Forecast daily sales and product demand over 7-, 30- and optionally 90-day horizons.
- Compare forecasting models against simple baselines using chronological backtesting.
- Investigate whether local holidays, weather and promotions improve forecasting accuracy.
- Explain predictions and communicate uncertainty through an accessible mobile interface.
- Support inventory planning and scenario analysis without presenting estimates as guarantees.

## 4. Target users

Malaysian restaurant, cafe and small food retail owners, outlet managers and inventory planners. Initial scope: one business or outlet with historical daily transaction data.

## 5. Core features

| Module | Functionality |
|---|---|
| Data import | Upload CSV sales records, validate columns, preview and report errors; optional POS integration later |
| Overview | Revenue, transaction count, average order value, growth and date filters |
| Sales analytics | Daily, weekly and monthly trends, peak periods, category and product breakdowns |
| Forecasting | Historical versus predicted sales, selectable horizons and prediction intervals |
| Product analytics | Best-selling items and predicted item-level demand |
| Model evaluation | Compare MAE, RMSE and WAPE where defined; show backtest periods and selected model |
| Recommendations | Demand-based stock suggestions when inventory and lead-time data are available |
| AI assistant (optional) | Natural-language questions answered using verified analytics and forecast outputs |

## 6. Potential differentiating features

These are proposed differentiators for the target market, not claims of global novelty. Validate them through a competitor review and user interviews.

| Feature | Proposed implementation | Dependency / limitation |
|---|---|---|
| Malaysian seasonal forecasting | Encode Ramadan, Hari Raya, Chinese New Year, Deepavali, public holidays and weekends as calendar features | Multiple historical seasonal cycles are desirable; effects vary by outlet |
| Weather-aware forecasting | Combine historical weather with sales; use available future weather forecasts for prediction | Location-aligned weather data; uncertainty grows with forecast horizon |
| Explainable AI (XAI) | Use SHAP for tree-based models to show influential features and their contribution to individual predictions | Feature contributions are not causal explanations |
| What-if simulator | Let owners explore alternative discounts, holidays and weather scenarios; compare estimated demand and revenue | Requires relevant historical variation; observational models do not establish causal promotion effects |
| Adaptive model selection | Select models per outlet or product based on rolling validation performance | Sufficient history and monitoring; avoid selecting on the final test set |
| Ingredient demand forecasting | Convert predicted menu item quantities into ingredient needs using recipe mappings | Requires recipes, yields, current stock and supplier lead times |
| Agentic AI insights | Generate proactive summaries and suggested actions using trusted analytics tools | Read-only by default; human approval for consequential actions |
| Forecast uncertainty | Display calibrated prediction intervals and flag low-confidence forecasts | Validate interval coverage on unseen time periods |

### Example scenario

A cafe owner selects a seven-day forecast before Hari Raya and explores a 10% promotion. Predictly displays estimated sales, uncertainty and ingredient requirements if recipe and inventory data exist. The owner compares scenarios and decides whether to adjust stock. This is a proposed workflow, not a validated prediction.

## 7. Analytics approach

| Type | Example |
|---|---|
| Descriptive | What were sales last month? |
| Diagnostic | Which days and products contributed most to changes? |
| Predictive | What is the expected demand next week? |
| Prescriptive | What stock quantity should be considered given demand and lead times? |

## 8. Proposed technology stack

| Layer | Technology |
|---|---|
| Mobile | React Native, Expo, TypeScript, Expo Router |
| State and charts | Redux Toolkit, React Native Gifted Charts |
| Backend | Python, FastAPI, Pydantic |
| Database | PostgreSQL / Supabase |
| Data processing | Pandas, NumPy |
| ML | Scikit-learn, XGBoost |
| Time-series | Statsmodels (SARIMA), Prophet |
| Explainability | SHAP |
| Optional generative AI | Gemini API |
| Deployment | Docker, hosted API and database |

## 9. System architecture

```mermaid
flowchart TD
    A[React Native mobile app] <-->|HTTPS REST API| B[FastAPI backend]
    B --> C[Analytics service]
    B --> D[Forecast inference service]
    B --> E[Optional AI assistant]
    C <--> F[(PostgreSQL)]
    D --> G[Versioned model artifacts]
    F --> H[Preprocessing and feature engineering]
    H --> I[Training and chronological backtesting]
    I --> G
    J[CSV / POS data] --> F
    K[Holiday and weather data] --> H
    E --> C
    E --> D
```

Training runs on the backend, separately from mobile requests. The mobile app consumes analytics and forecast results as JSON. Store model versions, training dates and evaluation results. Authenticate users and isolate each business's data.

## 10. Data requirements

Minimum CSV fields: `date`, `product_id`, `quantity`, `net_sales`. Useful optional fields: `transaction_id`, `outlet_id`, `category`, `unit_price`, `discount`, `promotion_flag`, `stock_on_hand`, `timestamp`.

External features: holiday calendar, day of week, month, weather and planned promotions. Ingredient planning additionally requires recipe quantities, units, yields and lead times.

Potential sources (availability and licensing to be checked):

- [Corporación Favorita Store Sales dataset](https://www.kaggle.com/competitions/store-sales-time-series-forecasting)
- [UCI Online Retail](https://archive.ics.uci.edu/dataset/352/online+retail)
- [Malaysia Open Data](https://data.gov.my/)
- [Open-Meteo](https://open-meteo.com/) for weather data, subject to usage terms.
- Consented, anonymized Malaysian F&B transaction records for local validation.

Public overseas retail datasets can demonstrate the pipeline but cannot establish performance for Malaysian F&B businesses. Do not attach Malaysian holidays to unrelated foreign sales data as if they were local observations. Aim for at least a year of daily data, preferably multiple years for annual seasonality; actual requirements depend on the model and series.

## 11. Machine learning methodology

1. Validate data, handle missing dates, returns, closures and duplicates; distinguish missing observations from zero sales.
2. Perform exploratory data analysis and identify seasonality, trends and anomalies.
3. Create lag features, shifted rolling statistics, calendar indicators and available external features without future leakage.
4. Train seasonal-naive and moving-average baselines, then compare XGBoost, SARIMA and optionally Prophet. Random Forest is an additional candidate, not a requirement.
5. Use rolling-origin validation and an untouched chronological test set. Evaluate each forecast horizon separately.
6. For multi-step ML forecasts, use recursive or direct horizon-specific predictions without accessing future actual sales. Only use external features known or forecast at prediction time.
7. Select the model based on validation performance, assess test performance and interval coverage, and save the model with metadata.
8. Monitor forecast error and data drift; retrain when justified by new data.

### Evaluation metrics

- MAE: average absolute forecast error.
- RMSE: emphasizes larger errors.
- WAPE: total absolute error divided by total absolute actual demand; undefined when the denominator is zero.
- Prediction interval coverage: proportion of observations within the stated interval, alongside interval width.

## 12. Potential research contribution

**Research question:** Does incorporating Malaysian calendar events, weather and promotional information improve sales forecasting accuracy for Malaysian F&B SMEs compared with historical-sales-only models?

| Experiment | Features |
|---|---|
| A | Historical sales and basic calendar features |
| B | A + Malaysian holidays and festivals |
| C | B + weather |
| D | C + promotions |

Use the same model family, forecast horizons and chronological evaluation windows for a fair feature-ablation comparison. Compare against a seasonal-naive baseline and report results even if additional features do not improve accuracy. This experiment depends on obtaining suitable local data.

## 13. Mobile screens

- Login / business setup and CSV import
- Home dashboard and historical analytics
- Forecast screen with horizon selection, uncertainty and model information
- Product demand details
- Prediction explanations
- What-if simulator (advanced)
- Inventory and ingredient recommendations (advanced)
- AI assistant and settings (optional)

## 14. Proposed API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/datasets/import` | Validate and import sales data |
| GET | `/analytics/overview` | Summary KPIs |
| GET | `/analytics/products` | Product analytics |
| GET | `/forecasts?horizon=7` | Retrieve sales forecast and intervals |
| GET | `/forecasts/{id}/explanation` | Prediction explanation |
| GET | `/models/evaluation` | Backtest metrics and model metadata |
| POST | `/scenarios` | Estimate a hypothetical scenario |
| GET | `/inventory/recommendations` | Demand-based inventory suggestions |
| POST | `/assistant/query` | Optional grounded AI response |

Endpoints are illustrative and require authentication, authorization and input validation.

## 15. Development roadmap

| Phase | Deliverable |
|---|---|
| Week 1 | Dataset selection, requirements and EDA |
| Week 2 | Preprocessing, features and baseline models |
| Week 3 | XGBoost and time-series model comparison |
| Week 4 | FastAPI, database and model serving |
| Week 5 | Mobile dashboard and data import |
| Week 6 | Forecast screen, product analytics and evaluation |
| Week 7 | SHAP and uncertainty visualization |
| Week 8 | Integration tests, documentation and deployment |
| Future iterations | Local external features, scenario simulation, ingredients and agentic AI |

This is an indicative eight-week MVP plan, not a fixed delivery commitment.

## 16. MVP scope and acceptance criteria

- [ ] Import a valid CSV and report invalid rows clearly.
- [ ] Display analytics consistent with imported data.
- [ ] Generate 7- and 30-day forecasts from a trained model.
- [ ] Compare at least two candidate models with a seasonal-naive baseline on unseen chronological data.
- [ ] Display prediction intervals with documented methodology and coverage.
- [ ] Explain selected tree-model predictions using SHAP.
- [ ] Integrate the mobile application with authenticated API endpoints.
- [ ] Document reproducible training, limitations and deployment steps.

A model need not beat the baseline to complete the evaluation; deploy the better validated approach and report the outcome transparently.

## 17. Limitations and responsible use

- Cold-start businesses and sparse product histories may not support reliable forecasts.
- Unexpected events, changing customer behavior and stockouts can distort estimates.
- Long-horizon forecasts and hypothetical scenarios carry additional uncertainty.
- Promotion correlations and SHAP explanations do not prove causation.
- Inventory recommendations require current stock, lead times and recipe data.
- Protect business records through access control, encryption in transit, retention policies and consent; avoid unnecessary customer identifiers.
- AI-generated summaries must use verified numerical outputs and must not invent forecasts or automatically place orders.

## 18. Expected outcome

A functional mobile decision-support application that demonstrates data engineering, analytics, machine learning, time-series forecasting, model evaluation, explainable AI and full-stack mobile development. Its practical value and forecasting accuracy will be established through testing rather than assumed.
