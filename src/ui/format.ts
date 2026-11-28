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

/** A headline number that fits a card: exact up to a billion, then 9.06 × 10¹⁸ style. */
export const headline = (n: number) => {
  if (!Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a >= 1e9) {
    const exp = Math.floor(Math.log10(a));
    const sup = String(exp).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]);
    return `${(n / 10 ** exp).toFixed(2)} × 10${sup}`;
  }
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
