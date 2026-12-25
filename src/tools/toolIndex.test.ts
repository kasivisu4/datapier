// The retrieval test set: prompts people type, and the Tool each needs. Runs without a model or a database.
// A new Tool with a vague summary or missing keywords fails here instead of confusing the model later.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../app/store', () => ({ onBuilt: () => {}, useApp: { getState: () => ({}) } }));
vi.mock('../engine/duckdb', () => ({}));
vi.mock('../domain', () => ({ PACKS: [] }));

const { RUN_TOOLS, toolIndex } = await import('./index');
const { searchTools } = await import('../core/toolIndex');

const CASES: [string, string][] = [
  ['only show the 10 biggest categories', 'chart.update'],
  ['too many categories on this chart', 'chart.update'],
  ['use a logarithmic scale', 'chart.update'],
  ['a few huge values squash everything', 'chart.update'],
  ['sort the bars largest first', 'chart.update'],
  ['the axis labels overlap and are unreadable', 'chart.update'],
  ['rename this chart to Models per year', 'chart.update'],
  ['make the timeline wider', 'chart.update'],
  ['divide these into 2 rows so they can increase size', 'chart.update'],
  ['hide the histogram', 'tile.hide'],
  ['put the monthly chart first', 'tile.move'],
  ['put the state chart next to the grade chart', 'tile.place'],
  ['arrange the dashboard with two on top and one below', 'layout.arrange'],
  ['clean up the dashboard so it is readable', 'tile.applySuggestions'],
  ['which month had the most models', 'answer.show'],
  ['how many rows have no date', 'answer.show'],
  ['can you predict sales for the next 3 months', 'answer.forecast'],
  ['what will the total be next year', 'answer.forecast'],
  ['predict which customers will leave', 'model.propose'],
  ['train a model for this column', 'model.propose'],
  ['how good is the model', 'model.status'],
  ['what is the average hardware quantity per notability', 'answer.show'],
  ['what is wrong with these charts', 'data.tileFacts'],
  ['how many distinct values does the notability column have', 'data.profileColumn'],
  ['open the trust panel', 'layout.openPanel'],
  ['view it as an executive', 'layout.openWorkspace'],
  ['go to the build workspace', 'layout.openWorkspace'],
  ['show the answers beside the dashboard', 'layout.openAnswers'],
  ['open the settings', 'layout.openSettings'],
  ['turn on focus mode, I am sharing my screen', 'layout.focus'],
  ['use the vibrant palette', 'theme.palette'],
  ['make all the charts warmer', 'theme.palette'],
  ['call this dashboard Lending in 2025', 'layout.header'],
  ['let readers filter by grade and state on the left', 'layout.filterRail'],
  ['add a heading above the state chart', 'block.heading'],
  ['add a note with the action items from this meeting', 'block.text'],
  ['write a paragraph that explains the method', 'block.text'],
  ['add a takeaway under the title of the grade chart', 'chart.takeaway'],
  ['pin that answer to the dashboard', 'layout.pinAnswer'],
  ['can you change loans by interest rate to interest rate w.r.t state', 'chart.update'],
  ['show average citations instead of total', 'chart.update'],
  ['make it a line chart by year', 'chart.update'],
  ['color the bars by grade', 'chart.update'],
  ['add a new chart of models per domain', 'chart.create'],
  ['also show the total as a single number', 'chart.create'],
  ['put this chart back to the default', 'tile.reset'],
  ['its very difficult to understand the changes as all are 12, what could be better', 'chart.update'],
  ['which states are above or below the average', 'chart.update'],
  ['point out the highest and lowest state on the chart', 'chart.annotate'],
  ['add a target line at 13.7', 'chart.annotate'],
  ['highlight VA and OR', 'chart.annotate'],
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
