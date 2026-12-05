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
