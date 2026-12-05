/** Plain-language names for the backend's model ids (backend/app/ml/training.py). */
const MODEL_LABELS: Record<string, { name: string; about: string }> = {
  weekday_average_4w: {
    name: 'Weekday average',
    about: 'Predicts each day from the average of the same weekday over the last 4 weeks.',
  },
  seasonal_naive_7: {
    name: 'Same day last week',
    about: 'Predicts each day as equal to the same weekday one week earlier.',
  },
  sarimax: {
    name: 'SARIMAX time-series model',
    about: 'A statistical model of weekly patterns, trend and Malaysian holidays, Ramadan and paydays.',
  },
  xgboost_B: {
    name: 'XGBoost machine-learning model',
    about: 'A gradient-boosted tree model using recent sales, weekday patterns and the Malaysian calendar.',
  },
};

export function modelName(id: string | null | undefined): string {
  if (!id) return 'Unknown model';
  return MODEL_LABELS[id]?.name ?? id;
}

export function modelAbout(id: string | null | undefined): string | null {
  return id ? (MODEL_LABELS[id]?.about ?? null) : null;
}

export function isBaseline(id: string): boolean {
  return id === 'weekday_average_4w' || id === 'seasonal_naive_7';
}

export const TIER_LABEL: Record<string, string> = {
  full: 'Full (over 2 years of history)',
  medium: 'Medium (about 10 months to 2 years)',
  small: 'Small (3 to 10 months; simple models only)',
};
