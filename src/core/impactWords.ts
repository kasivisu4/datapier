// How a headline number moved, in as few words as fit beside it. Which way is good isn't known, so none is said.
/** `points`: it is a percentage already, so its change is said in points. Null when there is nothing to compare. */
export function movedWords(now: number | null, was: number | null | undefined, points = false): string | null {
  if (was === undefined) return 'New';
  if (now === null || was === null) return now === was ? 'Same' : now === null ? 'Empty now' : 'Was empty';
  const by = now - was, sign = by > 0 ? '+' : '−';
  if (Math.abs(by) <= Math.abs(was) * 1e-9) return 'Same';
  if (points) return `${sign}${Math.abs(by) < 0.01 ? '<0.01' : Math.abs(by).toFixed(2)} pts`;
  if (!was) return `${sign}${Math.abs(by).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const pct = Math.abs((100 * by) / was);
  return `${sign}${pct < 0.1 ? '<0.1' : pct >= 1000 ? Math.round(pct).toLocaleString('en-US') : pct.toFixed(1)}%`;
}
