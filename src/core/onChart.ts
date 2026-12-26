// Where words placed on a chart go when nobody said where: the corner with the least drawn in it. Pure.
import { ON_CHART } from './chartSpec';
import type { ChartShape } from './chartShape';

type Place = { x: number; y: number };

/** Whether the corner depends on the values, in the order they are drawn. */
export const needsValues = (type: ChartShape['type'], sort?: 'value' | 'label') => type === 'line-over-time' || (type === 'bar-by-category' && sort === 'label');

/** `values`: what is drawn, from left to right. `sideways`: bars that run to the right, the longest on top. */
export function emptyCorner(sideways: boolean, values: (number | null)[] = []): Place {
  if (sideways) return { x: 100, y: 100 };
  const tallest = (part: (number | null)[]) => Math.max(...part.map((v) => v ?? -Infinity));
  const half = Math.ceil(values.length / 2);
  return values.length > 1 && tallest(values.slice(-half)) > tallest(values.slice(0, half)) ? { x: 0, y: 0 } : { ...ON_CHART };
}

/** The same place, or a little further in when other words are there already. */
export function besideOthers(at: Place, others: Place[]): Place {
  const step = at.y > 50 ? -20 : 20;
  let y = at.y;
  while (y + step >= 0 && y + step <= 100 && others.some((o) => o.x === at.x && Math.abs(o.y - y) < 20)) y += step;
  return { x: at.x, y };
}
