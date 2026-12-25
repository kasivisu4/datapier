// The colors of a scheme, as Observable Plot draws them, for the little strips to choose from.
import { scale } from '@observablehq/plot';
import { isRamp, rampRange, SERIES, type Scheme } from '../core/chartSpec';

const seen = new Map<string, readonly string[]>();

/** Left out: the palette's own colors, which follow the theme. */
export function schemeColors(scheme?: Scheme): readonly string[] {
  if (!scheme) return SERIES.map((_, i) => `var(--chart-${i + 1})`);
  const have = seen.get(scheme);
  if (have) return have;
  const steps = Array.from({ length: 8 }, (_, i) => i);
  const { apply } = isRamp(scheme) ? scale({ color: { type: 'linear', scheme, domain: [0, 7], range: rampRange(scheme) } }) : scale({ color: { type: 'ordinal', scheme, domain: steps } });
  const colors = steps.map((i) => String(apply(i)));
  seen.set(scheme, colors);
  return colors;
}
