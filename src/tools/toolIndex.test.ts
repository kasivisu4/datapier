// The retrieval test set: prompts people type, and the Tool each needs. Runs without a model or a database.
// A new Tool with a vague summary or missing keywords fails here instead of confusing the model later.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../app/store', () => ({ onBuilt: () => {}, useApp: { getState: () => ({}) } }));
vi.mock('../engine/duckdb', () => ({}));
vi.mock('../domain', () => ({ PACKS: [] }));

const { RUN_TOOLS, toolIndex } = await import('./index');
const { searchTools } = await import('../core/toolIndex');

const CASES: [string, string][] = [
  ['only show the 10 biggest categories', 'tile.topN'],
  ['too many categories on this chart', 'tile.topN'],
  ['use a logarithmic scale', 'tile.scale'],
  ['a few huge values squash everything', 'tile.scale'],
  ['sort the bars largest first', 'tile.sort'],
  ['the axis labels overlap and are unreadable', 'tile.labels'],
  ['rename this chart to Models per year', 'tile.title'],
  ['make the timeline wider', 'tile.size'],
  ['divide these into 2 rows so they can increase size', 'tile.size'],
  ['hide the histogram', 'tile.hide'],
  ['put the monthly chart first', 'tile.move'],
  ['clean up the dashboard so it is readable', 'tile.applySuggestions'],
  ['which month had the most models', 'answer.show'],
  ['how many rows have no date', 'answer.show'],
  ['what is the average hardware quantity per notability', 'answer.show'],
  ['what is wrong with these charts', 'data.tileFacts'],
  ['how many distinct values does the notability column have', 'data.profileColumn'],
  ['open the trust panel', 'layout.openPanel'],
  ['view it as an executive', 'layout.setPersona'],
  ['pin that answer to the dashboard', 'layout.pinAnswer'],
  ['use notability as the main category instead of name', 'brief.set'],
  ['count a default from 60 days past due', 'brief.set'],
  ['measure by hardware quantity, not rows', 'brief.set'],
  ['group the charts by notability instead of name', 'brief.set'],
  ['put a query in the sql explorer and run it', 'sql.run'],
  ['pin that sql result as a tile', 'sql.pin'],
];

describe('Tool retrieval', () => {
  const index = toolIndex();
  it.each(CASES)('"%s" finds %s in the top 6', (prompt, tool) => {
    expect(searchTools(index, prompt, 6)).toContain(tool);
  });

  it('finds the right Tool in the top 6 for at least 90% of prompts, and first for most', () => {
    const top6 = CASES.filter(([p, t]) => searchTools(index, p, 6).includes(t)).length / CASES.length;
    const top1 = CASES.filter(([p, t]) => searchTools(index, p, 1)[0] === t).length / CASES.length;
    expect(top6).toBeGreaterThanOrEqual(0.9);
    expect(top1).toBeGreaterThanOrEqual(0.6);
  });

  it('only indexes Tools the model may call', () => {
    expect(RUN_TOOLS().every((t) => t.model)).toBe(true);
    expect(RUN_TOOLS().map((t) => t.id)).not.toContain('brief.confirm');
  });
});
