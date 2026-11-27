export const pct = (n: number | null | undefined, digits = 2) => (n == null || !Number.isFinite(n) ? '–' : `${n.toFixed(digits)}%`);
export const int = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US'));
export const money = (n: number | null | undefined) => {
  if (n == null || !Number.isFinite(n)) return '–';
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n.toFixed(0)}`;
};
export const cell = (v: unknown) => {
  if (v == null) return '∅';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return String(v);
};
