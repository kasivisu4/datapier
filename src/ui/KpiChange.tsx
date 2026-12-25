/**
 * How far a headline number is from all rows: "▲ 0.47 pts vs 5.58%". Only the arrow and the change take a color, green
 * up and red down, by sign alone: what the baseline is stays in the line's own gray, and so does the number above it.
 */
export function KpiChange({ change, amount, base }: { change: number; amount: string; base: string }) {
  const up = change > 0;
  return <><span data-change={up ? 'up' : 'down'} className={up ? 'text-up' : 'text-down'}>{up ? '▲' : '▼'} {amount}</span> vs {base}</>;
}
