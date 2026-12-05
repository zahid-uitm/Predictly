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
  file?: File;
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
  interval: { coverage: number; method: string; test_coverage: number | null };
  warnings: string[];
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
  intervals: { method: string; coverage: number };
  interval_coverage: { test: { coverage?: number | null } | null };
}

export type ProductSort = 'revenue' | 'quantity' | 'growth';
