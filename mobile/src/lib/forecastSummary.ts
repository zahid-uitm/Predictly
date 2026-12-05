import type { ForecastPoint } from '@/api/types';

export interface ForecastSummary {
  total: number;
  avg: number;
  busiest: ForecastPoint;
  quietest: ForecastPoint;
  /** % above (busiest) and below (quietest) the average day. */
  busiestPct: number;
  quietestPct: number;
  holidays: ForecastPoint[];
}

export function summarise(points: ForecastPoint[]): ForecastSummary | null {
  if (points.length === 0) return null;
  const total = points.reduce((s, p) => s + p.yhat, 0);
  const avg = total / points.length;
  let busiest = points[0];
  let quietest = points[0];
  for (const p of points) {
    if (p.yhat > busiest.yhat) busiest = p;
    if (p.yhat < quietest.yhat) quietest = p;
  }
  return {
    total,
    avg,
    busiest,
    quietest,
    busiestPct: avg > 0 ? ((busiest.yhat - avg) / avg) * 100 : 0,
    quietestPct: avg > 0 ? ((avg - quietest.yhat) / avg) * 100 : 0,
    holidays: points.filter((p) => p.holiday),
  };
}
