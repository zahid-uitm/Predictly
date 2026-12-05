import { t, type TKey } from '@/i18n';

/** Owner-friendly names for the backend's model ids (backend/app/ml/training.py). */
const KNOWN = new Set(['weekday_average_4w', 'seasonal_naive_7', 'sarimax', 'xgboost_B']);

export function modelName(id: string | null | undefined): string {
  if (!id) return t('model.unknown');
  return KNOWN.has(id) ? t(`model.${id}` as TKey) : id;
}

export function modelAbout(id: string | null | undefined): string | null {
  return id && KNOWN.has(id) ? t(`model.${id}.about` as TKey) : null;
}

/** The technical name, for the folded details. */
export function modelTechName(id: string | null | undefined): string {
  const names: Record<string, string> = {
    weekday_average_4w: 'Weekday average (4 weeks)',
    seasonal_naive_7: 'Seasonal naive (7 days)',
    sarimax: 'SARIMAX',
    xgboost_B: 'XGBoost (feature set B)',
  };
  return id ? (names[id] ?? id) : '–';
}

export function isBaseline(id: string): boolean {
  return id === 'weekday_average_4w' || id === 'seasonal_naive_7';
}

export function tierLabel(tier: string): string {
  return tier === 'full' || tier === 'medium' || tier === 'small' ? t(`tier.${tier}`) : tier;
}
