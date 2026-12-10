/**
 * The API answers in English with developer wording. These helpers turn its known messages into plain
 * owner-friendly text in the chosen language. Anything unrecognised is shown as the server sent it.
 */
import { t, type TKey } from '@/i18n';

const COLUMN_KEYS: Record<string, TKey> = {
  date: 'col.date',
  product_id: 'col.product_id',
  quantity: 'col.quantity',
  net_sales: 'col.net_sales',
};

function columnList(raw: string): string {
  return raw
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => (COLUMN_KEYS[c] ? t(COLUMN_KEYS[c]) : c))
    .join(', ');
}

/** Error "detail" strings from HTTP responses and failed training jobs. */
export function serverMessage(msg: string): string {
  const m = msg.trim();
  if (m === 'Incorrect email or password') return t('srv.badLogin');
  if (m === 'Email already registered') return t('srv.emailTaken');
  if (m === 'Google sign-in is not set up on the server.') return t('srv.googleOff');
  if (m === 'The Google sign-in could not be verified. Please try again.') return t('srv.googleBad');
  if (m === 'Your Google account has no verified email address.') return t('srv.googleNoEmail');
  if (m === 'Invalid or expired token' || m === 'Not authenticated') return t('srv.sessionEnded');
  if (m.startsWith('No sales data imported')) return t('srv.noData');
  if (m.startsWith('No trained model') || m.startsWith('No training jobs')) return t('srv.noModel');
  if (m.startsWith('Import sales data before training')) return t('srv.importFirst');
  if (m.startsWith('Sales drivers need')) return t('srv.driversNeedHistory');
  if (m.startsWith('This model was trained before sales drivers')) return t('srv.driversRetrain');
  if (m.startsWith('Interrupted by a server restart')) return t('srv.interrupted');
  if (m === 'Give the period a short name.') return t('srv.perName');
  if (m === 'The end date must be on or after the start date.') return t('srv.perOrder');
  if (m === 'The start date is too far in the past.') return t('srv.perOld');
  if (m === 'Unusual periods can only be marked up to today.') return t('srv.perFuture');
  if (m === 'Unusual period not found.') return t('srv.perGone');
  if (m.startsWith('This model was trained before product forecasts')) return t('srv.productsRetrain');
  if (m.startsWith('Product forecasts could not be trained')) return t('srv.productsFailed');
  if (m.startsWith('All candidate models failed')) return t('srv.allFailed');
  let x = /^File exceeds (\d+) MB/.exec(m);
  if (x) return t('srv.fileTooBig', { mb: x[1] });
  x = /needed to train a forecast; found (\d+)/.exec(m);
  if (x) return t('srv.needDays', { n: x[1] });
  x = /^Product forecasts need at least (\d+) days/.exec(m);
  if (x) return t('srv.productsNeedDays', { n: x[1] });
  x = /^horizon must be between 1 and (\d+)/.exec(m);
  if (x) return t('srv.horizon', { n: x[1] });
  return m;
}

/** One problem from the CSV check (backend/app/data/validation.py). */
export function issueMessage(msg: string): string {
  const m = msg.trim();
  if (m.startsWith('Invalid or missing date')) return t('iss.date');
  if (m === 'Date is in the future.') return t('iss.future');
  if (m === 'Missing product_id.') return t('iss.noItem');
  if (m === 'Quantity must be a number.') return t('iss.qtyNum');
  if (m === 'net_sales must be a number.') return t('iss.salesNum');
  if (m.startsWith('Negative net_sales')) return t('iss.negSales');
  if (m.startsWith('Negative quantity')) return t('iss.refund');
  if (m.startsWith('unit_price must')) return t('iss.price');
  if (m.startsWith('Discount > 1')) return t('iss.discPct');
  if (m.startsWith('Discount must')) return t('iss.disc');
  if (m.startsWith('promotion_flag must')) return t('iss.promo');
  if (m.startsWith('stock_on_hand must')) return t('iss.stock');
  if (m === 'Exact duplicate row removed.') return t('iss.dup');
  if (m === 'File contains no data rows.') return t('iss.empty');
  if (m.startsWith('Could not read CSV')) return t('iss.unreadable');
  let x = /^(\d+) exact duplicate row/.exec(m);
  if (x) return t('iss.dups', { n: x[1] });
  x = /^\.\.\. (\d+) more issue/.exec(m);
  if (x) return t('iss.more', { n: x[1] });
  x = /^Missing required column\(s\): (.*?)\. Required:/.exec(m);
  if (x) return t('iss.missingCols', { cols: columnList(x[1]) });
  x = /^(\d+) total line\(s\) skipped/.exec(m);
  if (x) return t('iss.totals', { n: x[1] });
  x = /^Column\(s\) not in this file: (.*)\.$/.exec(m);
  if (x) return t('iss.colGone', { cols: x[1] });
  if (m === 'The same column was chosen for two fields.') return t('iss.colTwice');
  if (m === 'Review has no text and no rating.') return t('iss.revEmpty');
  if (m === 'Rating must be between 1 and 5 stars.') return t('iss.revRating');
  if (m.startsWith('Review text cut to')) return t('iss.revLong');
  return m;
}

/** What the server worked out about the file (backend/app/data/columns.py and validation.py). */
export function noteMessage(msg: string): string {
  const m = msg.trim();
  if (m.startsWith('No item code column')) return t('note.byName');
  if (m.startsWith('No net sales column')) return t('note.gross');
  if (m.startsWith('No sales amount column')) return t('note.qtyPrice');
  if (m === 'Reviewer names are not stored.') return t('note.names');
  if (m.startsWith('Ratings out of 10')) return t('note.outOf10');
  const x = /^Skipped (\d+) title line/.exec(m);
  if (x) return t('note.titles', { n: x[1] });
  return m;
}

/** Public-holiday names from the Malaysian calendar. */
export function holidayName(name: string | null | undefined): string {
  if (!name) return '';
  const key = `hol.${name}` as TKey;
  const out = t(key);
  return out === key ? name : out;
}

/** "Mon".."Sun" from the API, in the chosen language. */
export function weekdayShort(day: string): string {
  const key = `wd.${day}` as TKey;
  const out = t(key);
  return out === key ? day : out;
}

/** Contribution, importance and event labels, by their stable keys. */
export function factorLabel(key: string, fallback: string): string {
  for (const k of [`f.${key}`, `ev.${key}`] as TKey[]) {
    const out = t(k);
    if (out !== k) return out;
  }
  return fallback;
}

/** SARIMAX calendar_effects_pct labels ("Public holiday", "Ramadan", …). */
export function calendarLabel(label: string): string {
  const map: Record<string, TKey> = {
    'Public holiday': 'f.public_holiday',
    Ramadan: 'ev.is_ramadan',
    'Festive season': 'f.festive',
    Payday: 'f.payday',
  };
  return map[label] ? t(map[label]) : label;
}
