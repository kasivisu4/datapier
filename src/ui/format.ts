import { HUGE, readable } from '../core/number';

export const pct = (n: number | null | undefined, digits = 2) => (n == null || !Number.isFinite(n) ? '–' : `${n.toFixed(digits)}%`);
export const int = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US'));
export const money = (n: number | null | undefined) => {
  if (n == null || !Number.isFinite(n)) return '–';
  if (Math.abs(n) >= 1e12) return `$${readable(n)}`;
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n.toFixed(0)}`;
};
export const cell = (v: unknown) => {
  if (v == null) return '∅';
  if (typeof v === 'number' && Math.abs(v) >= HUGE) return readable(v);
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 1 ? 2 : 4 });
  return String(v);
};
export const bytes = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} KB` : `${(n / 1e6).toFixed(1)} MB`);
