// Mirrors backend/app/api/schemas.py and backend/app/services/analytics.py.
// Dates arrive as ISO strings ("YYYY-MM-DD"); datetimes as ISO timestamps.

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export interface Me {
  id: number;
  email: string;
  business: { id: number; name: string };
}

export interface Dataset {
  id: number;
  filename: string;
  uploaded_at: string;
  rows: number;
  date_min: string | null;
  date_max: string | null;
  is_synthetic: boolean;
}

export type TrainingStatus = 'queued' | 'running' | 'ready' | 'failed';

export interface TrainingJob {
  id: number;
  status: TrainingStatus;
  model_name: string | null;
  artifact_id: string | null;
  error: string | null;
  is_active: boolean;
  created_at: string;
  finished_at: string | null;
}

export interface ImportIssue {
  severity: 'error' | 'warning';
  message: string;
  line?: number; // CSV line number (header is line 1)
  column?: string;
  value?: string;
}

/** Fields a file column can be matched to (backend/app/data/columns.py FIELDS). */
export type ColumnField =
  | 'date'
  | 'product_id'
  | 'product_name'
  | 'quantity'
  | 'net_sales'
  | 'gross_sales'
  | 'unit_price'
  | 'discount'
  | 'category'
  | 'outlet_id'
  | 'transaction_id'
  | 'promotion_flag'
  | 'stock_on_hand';

/** How the file's columns were matched: detected, a layout saved from an earlier upload, or chosen by the owner. */
export interface ColumnInfo<F extends string = string> {
  fields: Partial<Record<F, string>>;
  confidence: Partial<Record<F, 'high' | 'low'>>;
  source: 'detected' | 'saved' | 'owner';
  headers: string[];
  unused: string[];
  /** First filled-in value of each column, keyed by column name. */
  samples?: Record<string, string>;
}

export interface ImportSummary {
  ok: boolean;
  fatal: boolean;
  total_rows: number;
  valid_rows: number;
  rejected_rows: number;
  error_count: number;
  warning_count: number;
  date_min: string | null;
  date_max: string | null;
  products: number;
  columns: string[];
}

export interface ImportResponse {
  imported: boolean;
  dataset: Dataset | null;
  summary: ImportSummary;
  issues: ImportIssue[];
  preview_rows: Record<string, unknown>[];
  training_job: TrainingJob | null;
  columns?: ColumnInfo<ColumnField> | null;
  notes?: string[];
}

export interface Kpis {
  revenue: number;
  quantity: number;
  transactions: number | null;
  avg_order_value: number | null;
  open_days: number;
  avg_daily_revenue: number | null;
}

type GrowthKey = 'revenue' | 'quantity' | 'transactions' | 'avg_order_value' | 'avg_daily_revenue';

export interface Overview {
  period: { start: string; end: string; days: number };
  previous_period: { start: string; end: string };
  data_range: { start: string; end: string };
  kpis: Kpis;
  previous_kpis: Kpis | null;
  growth_pct: Record<GrowthKey, number | null> | null;
  daily: { date: string; net_sales: number | null }[];
}

export interface SalesTrend {
  period: { start: string; end: string };
  granularity: 'day' | 'week' | 'month';
  series: { period_start: string; net_sales: number; quantity: number }[];
  weekday_profile: { day: string; avg_net_sales: number }[];
  categories: { category: string; revenue: number; share_pct: number }[];
  peak_day: { date: string; net_sales: number } | null;
}

export interface ProductItem {
  product_id: string;
  product_name: string | null;
  category: string | null;
  quantity: number;
  revenue: number;
  share_pct: number;
  growth_pct: number | null;
  rank: number;
}

export interface Products {
  period: { start: string; end: string };
  previous_period: { start: string; end: string };
  total_products: number;
  items: ProductItem[];
}

/** A CSV chosen with expo-document-picker. On web the picker also gives a File object. */
export interface PickedFile {
  uri: string;
  name: string;
  mimeType?: string | null;
  /** Web: the browser's File. */
  file?: File;
  /** iOS/Android: reads the picked file's contents at upload time. */
  bytes?: () => Promise<Uint8Array>;
}

export interface ProductDetailKpis {
  quantity: number;
  revenue: number;
  avg_daily_quantity: number | null;
  avg_price: number | null;
  revenue_share_pct: number | null;
  open_days?: number;
  days_sold?: number;
  revenue_rank?: number | null;
  products_in_period?: number;
}

export interface ProductDetail {
  product_id: string;
  product_name: string | null;
  category: string | null;
  unit_price: number | null;
  period: { start: string; end: string; days: number };
  previous_period: { start: string; end: string };
  first_sold: string;
  last_sold: string;
  kpis: ProductDetailKpis;
  previous_kpis: ProductDetailKpis | null;
  growth_pct: { quantity: number | null; revenue: number | null; avg_daily_quantity: number | null } | null;
  daily: { date: string; quantity: number | null; net_sales: number | null }[];
  weekday_profile: { day: string; avg_quantity: number }[];
}

export interface ForecastPoint {
  date: string;
  h: number;
  yhat: number;
  lower: number;
  upper: number;
  lower_50?: number; // inner (50%) range; absent for models trained before Step 7
  upper_50?: number;
  holiday: string | null;
  low_confidence: boolean;
}

export interface Forecast {
  model: { artifact_id: string; name: string; trained_at: string | null; data_end: string; synthetic_data: boolean };
  horizon: number;
  unit: string;
  history: { date: string; actual: number | null }[];
  forecast: ForecastPoint[];
  total_yhat: number;
  interval: {
    coverage: number;
    method: string;
    test_coverage: number | null;
    inner_coverage?: number | null;
    inner_test_coverage?: number | null;
  };
  warnings: string[];
  drift?: Drift | null;
}

export interface Metrics {
  mae: number | null;
  rmse: number | null;
  wape: number | null; // 0.08 = 8%
  bias: number | null; // + means forecasts were too high on average
  n: number;
}

/** Keys are "h1_7" and "h1_<max_horizon>". */
export type LeadMetrics = Record<string, Metrics>;

export interface Evaluation {
  artifact_id: string;
  model_name: string;
  trained_at: string | null;
  synthetic_data: boolean;
  target: string;
  unusual_periods?: {
    days_left_out: number;
    recent_kept: boolean;
    periods: { label: string; start: string; end: string; days_left_out: number }[];
  } | null;
  tier: 'full' | 'medium' | 'small';
  selected: string;
  feature_set: string | null;
  data_range: { start: string; end: string };
  max_horizon: number;
  evaluation_plan: {
    test_days: number;
    val_days: number;
    horizon: number;
    val_origins: number;
    test_origins: number;
    periods: Record<'train_start' | 'train_end' | 'val_start' | 'val_end' | 'test_start' | 'test_end', string>;
  };
  candidates: Record<string, { validation: LeadMetrics; test: LeadMetrics | null }>;
  validation: LeadMetrics;
  test: LeadMetrics;
  best_baseline: { name: string; validation: LeadMetrics; test: LeadMetrics };
  intervals: IntervalSpec;
  intervals_50?: IntervalSpec | null;
  interval_coverage: { test: { coverage?: number | null } | null; test_50?: { coverage?: number | null } | null };
}

export type ProductSort = 'revenue' | 'quantity' | 'growth';

export interface IntervalSpec {
  method: string;
  coverage: number;
  buckets: [number, number][];
  quantiles: Record<string, [number, number]>; // "1-7" -> [low ratio, high ratio] of actual / forecast
}

export interface Contribution {
  key: string;
  label: string;
  value: number; // RM; + pushes the forecast up
}

export type ExplanationMethod = 'shap' | 'sarimax_effects' | 'weekday_average' | 'seasonal_naive' | 'none';

export interface DayExplanation {
  date: string;
  h: number;
  yhat: number;
  forecast: number;
  lower: number;
  upper: number;
  lower_50?: number;
  upper_50?: number;
  holiday: string | null;
  base: { label: string; value: number; level_28d?: number } | null;
  contributions: Contribution[];
  sources?: { date: string; value: number }[];
  note?: string;
  clipped?: boolean;
  calendar_effects_pct?: Record<string, number>;
}

export interface Explanation {
  model: { name: string; artifact_id: string; synthetic_data: boolean };
  interval: { coverage: number; inner_coverage: number | null };
  method: ExplanationMethod;
  summary: string;
  days: DayExplanation[];
}

export interface DriverEffect {
  days: number;
  avg_effect_rm: number;
  avg_effect_pct: number;
}

export interface SalesDrivers {
  synthetic_data: boolean;
  forecast_model: string;
  model: string;
  is_forecast_model: boolean;
  surrogate_validation_wape: number | null;
  window: { start: string; end: string; days: number };
  avg_daily_sales: number;
  importance: { key: string; label: string; mean_abs_rm: number; share_pct: number }[];
  weekday_effects: ({ day: string } & DriverEffect)[];
  events: ({ key: string; label: string } & DriverEffect)[];
}

/** How a product's forecast was made (backend/app/ml/product_forecast.py). */
export type ProductForecastStatus = 'model' | 'weekday' | 'share' | 'unpredictable' | 'too_new' | 'inactive';

export interface ProductForecastItem {
  product_id: string;
  product_name: string | null;
  category: string | null;
  status: ProductForecastStatus;
  total: number | null;
  recent_total: number | null;
  change_pct: number | null;
  typical_error_pct: number | null;
  rule_error_pct: number | null;
}

export interface ProductForecasts {
  horizon: number;
  max_horizon: number;
  data_end: string;
  trained_at: string | null;
  synthetic_data: boolean;
  unit: 'units';
  counts: Record<ProductForecastStatus, number>;
  test: { wape: number | null; baseline_wape: number | null } | null;
  items: ProductForecastItem[];
}

export interface ProductForecastDetail extends ProductForecastItem {
  horizon: number;
  max_horizon: number;
  data_end: string;
  synthetic_data: boolean;
  coverage: number | null;
  test_coverage: number | null;
  forecast: { date: string; h: number; yhat: number; lower?: number; upper?: number; holiday: string | null }[];
  history: { date: string; actual: number | null }[];
}

/** Sales after the previous model's data compared with its forecast ranges (backend/app/ml/drift.py). */
export interface Drift {
  status: 'drift' | 'ok';
  start: string;
  end: string;
  days_checked: number;
  outside: number;
  above: number;
  below: number;
  direction: 'lower' | 'higher' | null;
  gap_pct: number;
  points: { date: string; actual: number; yhat: number; lower: number; upper: number }[];
}

export interface UnusualPeriod {
  id: number;
  start: string;
  end: string;
  label: string;
  days: number;
  applied: boolean;
  days_left_out: number | null;
}

export interface UnusualPeriods {
  items: UnusualPeriod[];
  has_model: boolean;
  needs_retrain: boolean;
  days_left_out: number;
  recent_kept: boolean;
}

// ---------------------------------------------------------------- customer reviews (backend/app/api/routers/reviews.py)
export type ReviewField = 'date' | 'text' | 'rating' | 'review_id' | 'platform';

export interface ReviewImportSummary {
  ok: boolean;
  fatal: boolean;
  total_rows: number;
  valid_rows: number;
  rejected_rows: number;
  error_count: number;
  warning_count: number;
  date_min?: string | null;
  date_max?: string | null;
  with_text?: number;
  with_rating?: number;
  avg_rating?: number | null;
}

export interface ReviewImportResponse {
  imported: boolean;
  added: number;
  already_had: number;
  summary: ReviewImportSummary;
  issues: ImportIssue[];
  preview_rows: Record<string, unknown>[];
  columns?: ColumnInfo<ReviewField> | null;
  notes?: string[];
}

export interface Review {
  id: number;
  review_date: string;
  rating: number | null;
  text: string | null;
  source: string;
  sentiment?: Sentiment | null;
  polarity?: number | null;
  sentiment_method?: 'text' | 'stars' | 'blend' | null;
  aspects?: { aspect: Aspect; label: Sentiment; snippet: string }[];
}

export type Aspect = 'food' | 'drinks' | 'service' | 'waiting' | 'price' | 'portion' | 'cleanliness' | 'place';

export interface AspectSummary {
  aspect: Aspect;
  mentions: number;
  positive: number;
  neutral: number;
  negative: number;
  avg_polarity: number | null;
  share: number;
  example_good: string | null;
  example_bad: string | null;
}

export type Sentiment = 'positive' | 'neutral' | 'negative';

export interface SentimentState {
  positive: number;
  neutral: number;
  negative: number;
  avg_polarity: number | null;
  analysed: number;
  stars_only: number;
  pending: number;
  running: boolean;
  error: string | null;
  model: string;
}

export interface ReviewList {
  total: number;
  items: Review[];
}

export interface MenuMention {
  item: string;
  products: number;
  mentions: number;
  positive: number;
  neutral: number;
  negative: number;
  avg_polarity: number | null;
  sales_28d: number;
  sales_change: number | null;
  rank: number | null;
  products_total: number;
  example_good: string | null;
  example_bad: string | null;
}

export interface ReviewSalesLink {
  has_sales: boolean;
  items: MenuMention[];
  weeks: { week: string; reviews: number; avg_polarity: number; negative: number; sales: number | null; sales_vs_usual: number | null }[];
  link: {
    r: number;
    p_value: number;
    strength: 'none' | 'weak' | 'moderate' | 'strong';
    direction: 'together' | 'opposite';
    complaint_weeks: number;
    after_complaints: number | null;
    after_others: number | null;
  } | null;
  weeks_compared: number;
  min_weeks: number;
}

export interface FeedbackLink {
  token: string;
  url: string;
  active: boolean;
  qr_svg: string;
  poster_url: string;
  answers: number;
  last_answer: string | null;
}

export interface FeedbackFormInfo {
  business_name: string;
  active: boolean;
}

export interface ReviewSummary {
  total: number;
  with_text: number;
  with_rating: number;
  avg_rating: number | null;
  date_min: string | null;
  date_max: string | null;
  stars: Record<string, number>;
  by_source: { source: string; count: number; avg_rating: number | null }[];
  monthly: {
    month: string;
    count: number;
    avg_rating: number | null;
    positive: number;
    neutral: number;
    negative: number;
    avg_polarity: number | null;
  }[];
  sentiment: SentimentState;
  aspects: AspectSummary[];
}
