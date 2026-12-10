# API reference

Interactive docs with request and response schemas: `/docs` (Swagger UI) on a running server.
All endpoints except `/health`, `/auth/register` and `/auth/login` need `Authorization: Bearer <token>`.

| Method | Path | Purpose | Notes |
|---|---|---|---|
| GET | `/health` | Liveness check | used by the Docker healthcheck |
| POST | `/auth/register` | Create business + owner, returns a token | JSON `{email, password, business_name}`; 409 if the email exists |
| POST | `/auth/login` | Returns a token | form fields `username` (email), `password` |
| GET | `/auth/me` | Current user and business | |
| POST | `/datasets/import` | Validate and import a sales CSV from any POS | multipart `file`; optional form field `columns` (JSON `{"date": "Tarikh", ...}`, the owner's choice); `?preview=true` validates only; `mode=replace\|append`; `train=true` queues training. The response's `columns` says which file column became which field (`fields`, `confidence` high/low, `source` detected/saved/owner, `headers`, `unused`, `samples`); `notes` says what was worked out. A successful import remembers the layout for the next file with the same column names |
| POST | `/datasets/demo` | Replace data with the synthetic demo cafe | flagged as synthetic everywhere |
| GET | `/datasets` | Import history | |
| POST | `/reviews/import` | Check and add customer reviews from any CSV (Google, Facebook, delivery apps, feedback forms) | multipart `file`; optional form field `columns` (JSON, fields `date`, `text`, `rating`, `review_id`, `platform`); `?preview=true` checks only. A row needs a date and text or a rating; ratings are converted to 1-5 stars (`4/5`, `8/10`, `★★★★☆`, scores out of 10). Reviewer names are never stored. Reviews already stored are skipped (`added`, `already_had`). New reviews' sentiment is read in the background |
| GET | `/reviews` | Reviews, newest first, each with `sentiment` (positive / neutral / negative), `polarity` (-1..1), `sentiment_method` (text / stars / blend) and `aspects` (`[{aspect, label, snippet}]`: food, drinks, service, waiting, price, portion, cleanliness, place) once read | `limit` (1-200), `offset`, `sentiment` to keep one kind, `aspect` to keep reviews about one aspect (with `sentiment`: that feel that way about it); `{total, items}` |
| GET | `/reviews/summary` | Count, average stars, star spread, by source, by month (last 12, with sentiment counts), `aspects` (most mentioned first: mentions, happy / okay / unhappy counts, average polarity, share of written reviews, the clearest good and bad example) and `sentiment`: counts, average polarity, how many are read / waiting, whether reading is running, the last error, the model version | Starts reading any reviews not read yet |
| GET | `/reviews/sales-link` | Reviews next to sales: menu items named in reviews (by the product names in the sales data) with mentions, happy / okay / unhappy, sales in the last 28 days, change against the 28 before and sales rank; and week by week, review mood against sales compared with the usual level, with the Spearman correlation between a week's mood and the next week's sales (none below 8 weeks) | `{has_sales, items, weeks, link, weeks_compared, min_weeks}` |
| DELETE | `/reviews/{id}` | Remove one review, e.g. an unwanted feedback-form answer | `{deleted}` |
| GET | `/feedback/link` | The business's customer feedback form: link, QR code (SVG), printable card, answers so far. Made on first use | `{token, url, active, qr_svg, poster_url, answers, last_answer}` |
| POST | `/feedback/link/new` | A new link and QR code; the old ones stop working | as above |
| PUT | `/feedback/link` | Pause or resume the form | `{active}` |
| GET | `/f/{token}` | **No sign-in.** The form's business name and whether it takes answers | `{business_name, active}`; 404 for an unknown link |
| POST | `/f/{token}` | **No sign-in.** A customer's answer, stored as a review from `feedback` and read for sentiment | `{rating (1-5), comment? (≤1000), website?}` (`website` must stay empty: filled in means a bot, which is thanked and ignored); 201, 410 when paused, 429 after 5 answers from one address in 10 minutes or 300 a day for the business |
| GET | `/f/{token}/poster.png` | **No sign-in.** Printable card with the business name and the QR code | PNG |
| POST | `/reviews/analyse` | Read the sentiment of reviews not read yet, e.g. after the model could not be downloaded | `{started, analysed, pending, ...}` |
| DELETE | `/reviews` | Remove all of this business's reviews | `{deleted}` |
| GET | `/analytics/overview` | KPIs, growth vs previous period, daily series | `days` (1–730) or `start`/`end` |
| GET | `/analytics/sales` | Trend by day/week/month, weekday profile, categories | `granularity`, `days` |
| GET | `/analytics/products` | Product ranking | `sort=revenue\|quantity\|growth`, `limit` |
| GET | `/analytics/products/{id}` | One product's demand | 404 for unknown products |
| POST | `/models/train` | Queue retraining | 202; returns the running job if one exists |
| GET | `/models/status` | Latest training job | `queued`, `running`, `ready`, `failed` (+ `error`) |
| GET | `/models/evaluation` | Tier, candidates, validation and test metrics, intervals and coverage | |
| GET | `/models/drivers` | SHAP sales drivers (weekday, events, importance) | 404 with a reason for small histories or old models |
| GET | `/forecasts` | Daily forecast with 80% (and 50%) ranges, recent history and `drift` (see below) | `horizon` up to the model's `max_horizon`, else 422; 409 without a model |
| GET | `/forecasts/explanation` | Per-day explanation of the same forecast | `method`: `shap`, `sarimax_effects`, `weekday_average`, `seasonal_naive` |
| GET | `/forecasts/products` | Expected units per product over the next `horizon` days (1-14), vs the last `horizon` days | `status` per product: `model`, `weekday`, `share` (rough top-down), `unpredictable`, `too_new`, `inactive`; 409 without a model or for models trained before product forecasts |
| GET | `/forecasts/products/{id}` | One product's day-by-day unit forecast with an 80% range (none for `share`) and its last 28 days | 404 for unknown products |
| GET | `/periods` | Unusual periods marked by the owner, whether each is applied to the active model, and `needs_retrain` | |
| POST | `/periods` | Mark `{start, end, label}` as not normal trading (left out of training at the next retrain) | 201; 422 with a plain message for bad dates or an empty name |
| DELETE | `/periods/{id}` | Remove a marked period | 404 for unknown or another business's period |

Errors are JSON `{"detail": "..."}` with a human-readable message the app shows as is.

### Drift

`drift` (on `/forecasts` and `/models/evaluation`) compares sales that arrived after the previous model's data with
that model's 80% ranges. It is `null` when there was nothing to compare (first training, or a different dataset), else
`{status: "drift" | "ok", start, end, days_checked, outside, above, below, direction, gap_pct, points}`. `drift` means at
least half the checked days (and at least 3) fell outside, or the 3 latest did.
