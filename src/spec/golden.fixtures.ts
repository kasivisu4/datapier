// The settings the golden test draws under, expressed through today's Tile shape.
// When the Tile shape changes, only this file changes: the recorded output must not.
import type { Brief } from '../core/types';
import type { DomainPack } from '../core/pack';
import { emptyLayout, reduceLayout, resolveTiles, type Tile } from '../core/layout';
import type { Channel, ChartPatch, ChartSpec } from '../core/chartSpec';

export type GoldenSetting = 'default' | 'top10' | 'all' | 'log' | 'rotate' | 'hideLabels' | 'full' | 'sortValue' | 'sortLabel' | 'titled' | 'hidden';

/** The category channel of a bar chart: the one with no measure and no aggregate. */
function categoryOf(spec: ChartSpec): 'x' | 'y' | null {
  if (spec.mark !== 'bar') return null;
  const isDim = (c?: Channel) => !!c && !('measure' in c) && !c.aggregate;
  return isDim(spec.x) ? 'x' : isDim(spec.y) ? 'y' : null;
}

function patchFor(spec: ChartSpec, setting: GoldenSetting): ChartPatch {
  const cat = categoryOf(spec);
  const onCategory = (change: Partial<Channel>): ChartPatch => (cat ? { [cat]: { ...spec[cat]!, ...change } as Channel } : {});
  switch (setting) {
    case 'default': return {};
    case 'top10': return onCategory({ top: 10 });
    case 'all': return onCategory({ top: 0 });
    case 'log': return { scales: { [spec.mark === 'histogram' ? 'rows' : 'value']: { type: 'log' } } };
    case 'rotate': return { look: { labels: 'rotate' } };
    case 'hideLabels': return { look: { labels: 'hide' } };
    case 'full': return { look: { width: 100 } };
    // Sorting by label is the default for upright bars; sideways bars always rank by value.
    case 'sortValue': return cat === 'x' ? onCategory({ sort: 'value' }) : {};
    case 'sortLabel': return cat === 'x' ? onCategory({ sort: 'label' }) : {};
    case 'titled': return { title: 'Renamed' };
    case 'hidden': return { look: { hidden: true } };
  }
}

/** Every pack chart with the same setting applied. */
export function goldenTiles(pack: DomainPack, brief: Brief, setting: GoldenSetting): Tile[] {
  const charts = pack.charts(brief);
  const ids = charts.map((c) => c.id);
  let layout = emptyLayout();
  for (const c of charts) layout = reduceLayout(layout, { type: 'spec', tile: c.id, patch: patchFor(c.spec, setting) }, resolveTiles(layout, ids));
  return resolveTiles(layout, ids);
}
