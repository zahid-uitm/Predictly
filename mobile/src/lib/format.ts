export function formatRM(value: number | null | undefined, decimals = 0): string {
  if (value == null || Number.isNaN(value)) return '–';
  return `RM ${value.toLocaleString('en-MY', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

export function formatNumber(value: number | null | undefined, decimals = 0): string {
  if (value == null || Number.isNaN(value)) return '–';
  return value.toLocaleString('en-MY', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function formatPct(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '–';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2025-06-30" -> "30 Jun 2025" (parsed as a calendar date, no timezone shift). */
export function formatDate(iso: string | null | undefined, withYear = true): string {
  if (!iso) return '–';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return withYear ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`;
}

/** Turn an RTK Query / fetch error into one readable sentence. */
export function errorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return 'Something went wrong.';
  const e = err as { status?: unknown; data?: unknown; error?: string };
  if (e.status === 'FETCH_ERROR') {
    if (__DEV__) console.warn('[predictly] fetch failed:', e.error);
    return 'Cannot reach the Predictly server. Is the backend running?';
  }
  const detail = (e.data as { detail?: unknown } | undefined)?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail[0]?.msg) {
    const field = Array.isArray(detail[0].loc) ? detail[0].loc[detail[0].loc.length - 1] : '';
    return field ? `${field}: ${detail[0].msg}` : detail[0].msg;
  }
  return e.error ?? 'Something went wrong.';
}
