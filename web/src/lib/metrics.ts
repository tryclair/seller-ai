import type { AdTotals } from '@/lib/api';

// Ratios come from the summed counts, never from averaging daily ratios.
export const ctr = (r: Partial<AdTotals>) => (r.impressions ? r.clicks! / r.impressions : null);
export const cvr = (r: Partial<AdTotals>) => (r.clicks ? r.orders! / r.clicks : null);
export const acos = (r: Partial<AdTotals>) => (r.sales ? r.spend! / r.sales : null);
export const pct = (v: number | null, digits = 1) =>
  v === null ? '–' : `${(v * 100).toFixed(digits)}%`;
export const num = (v: number) => v.toLocaleString();
