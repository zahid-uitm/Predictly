import { t, type TKey } from '@/i18n';
import { serverMessage } from '@/lib/serverText';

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

/** A plain percentage without a sign, e.g. 12.3 -> "12%". */
export function pct0(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '–';
  return `${Math.round(Math.abs(value))}%`;
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return [y, m, d];
}

export function monthShort(m: number): string {
  return t(`mon.${m}` as TKey);
}

/** "2025-06-30" -> "30 Jun 2025" (BM: "30 Jun 2025", "30 Ogo 2025"); no timezone shift. */
export function formatDate(iso: string | null | undefined, withYear = true): string {
  if (!iso) return '–';
  const [y, m, d] = parts(iso);
  return withYear ? `${d} ${monthShort(m)} ${y}` : `${d} ${monthShort(m)}`;
}

/** Day of the week for a calendar date, 0 = Sunday. */
export function weekdayIndex(iso: string): number {
  const [y, m, d] = parts(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** "2025-06-30" -> "Monday". */
export function weekdayLong(iso: string): string {
  return t(`wdl.${weekdayIndex(iso)}` as TKey);
}

/** "2025-06-30" -> "Monday, 30 Jun". */
export function formatDayDate(iso: string): string {
  return `${weekdayLong(iso)}, ${formatDate(iso, false)}`;
}

/** Turn an RTK Query / fetch error into one readable sentence in the chosen language. */
export function errorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return t('err.generic');
  const e = err as { status?: unknown; data?: unknown; error?: string };
  if (e.status === 'FETCH_ERROR' || e.status === 'TIMEOUT_ERROR') {
    if (__DEV__) console.warn('[predictly] fetch failed:', e.error);
    return t('err.network');
  }
  const detail = (e.data as { detail?: unknown } | undefined)?.detail;
  if (typeof detail === 'string') return serverMessage(detail);
  if (Array.isArray(detail) && detail[0]) {
    const loc = Array.isArray(detail[0].loc) ? detail[0].loc : [];
    if (loc.includes('email') || loc.includes('username')) return t('err.email');
    return t('err.field');
  }
  if (err instanceof Error && err.message) return err.message;
  return t('err.generic');
}
