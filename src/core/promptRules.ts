// Prompt rules: common requests that need no model. Fixed rules, so they are fast, free, predictable
// and work offline. A rule only fires when it accounts for the whole prompt; anything it can't
// account for goes to the model, so a rule never silently drops part of what you asked.

/** @guide prompts 0
 * Type in the bar at the bottom. These work at once, without any AI:
 *
 * {{phrases}}
 *
 * If several charts fit, DataPier asks which you mean.
 */

import { HUE_NAMES } from './chartSpec';

const HUE = HUE_NAMES.join('|');

/** What a Tile can change by hand: the drawing options of its chart, or `chart` for SQL and answer tiles. */
export type RuleOption = 'scale' | 'topN' | 'sort' | 'labels' | 'chart' | 'dots' | 'relative' | 'highlight';

export interface RuleTile {
  id: string;
  title: string;
  /** View settings this Tile can draw (see TILE_OPTIONS), plus 'chart' for SQL and answer Tiles. */
  options: RuleOption[];
  hidden: boolean;
}

export interface RuleCall {
  tool: string;
  args: Record<string, unknown>;
}

export type RuleResult =
  /** Ready to run. */
  | { kind: 'calls'; calls: RuleCall[]; understood: string[] }
  /** Understood, but more than one Tile fits: ask which. Each option's calls are ready to run. */
  | { kind: 'choose'; understood: string[]; options: { tile: string; title: string; calls: RuleCall[] }[] }
  /** Understood, but no Tile can do it. */
  | { kind: 'none'; understood: string[]; reason: string };

interface Rule {
  re: RegExp;
  /** The setting the target Tile must support; null for changes any Tile accepts. */
  needs: RuleOption | null;
  call: (m: RegExpMatchArray) => { tool: string; args: Record<string, unknown> };
  say: (m: RegExpMatchArray) => string;
}

const RULES: Rule[] = [
  {
    re: /\bhighlight (?:the )?(?:(?:top|highest|largest|biggest)(?: (\d))?|(?:bottom|lowest|smallest)(?: (\d))?)\b/i, needs: 'highlight',
    call: (m) => ({ tool: 'chart.annotate', args: { notes: [{ kind: 'highlight', ...(/top|highest|largest|biggest/i.test(m[0]) ? { top: Number(m[1] ?? 1) } : { bottom: Number(m[2] ?? 1) }) }], clear: true } }),
    say: (m) => m[0].toLowerCase(),
  },
  { re: /\b(?:as )?(?:differences?|relative)(?: (?:from|to) (?:the )?(?:overall )?average)?\b|\b(?:vs|versus|compared (?:to|with)|relative to) (?:the )?(?:overall )?average\b/i, needs: 'relative', call: () => ({ tool: 'tile.relative', args: { relative: 'average' } }), say: () => 'show differences from the average' },
  { re: /\b(?:as )?(?:dots|a dot ?plot|dot ?chart)\b/i, needs: 'dots', call: () => ({ tool: 'tile.dots', args: { dots: 'yes' } }), say: () => 'draw it as dots' },
  { re: /\b(?:top|only(?: the)?(?: top)?|first|largest|biggest)\s+(\d{1,3})\b/i, needs: 'topN', call: (m) => ({ tool: 'tile.topN', args: { n: Number(m[1]) } }), say: (m) => `show the top ${m[1]}` },
  { re: /\blog(?:arithmic)?(?:[- ]scale)?\b/i, needs: 'scale', call: () => ({ tool: 'tile.scale', args: { scale: 'log' } }), say: () => 'use a log scale' },
  { re: /\b(?:square[- ]root|sqrt)(?:[- ]scale)?\b/i, needs: 'scale', call: () => ({ tool: 'tile.scale', args: { scale: 'sqrt' } }), say: () => 'use a square root scale' },
  { re: /\blinear(?:[- ]scale)?\b/i, needs: 'scale', call: () => ({ tool: 'tile.scale', args: { scale: 'linear' } }), say: () => 'use a linear scale' },
  { re: /\bsort(?:ed)? by (?:value|size|count)\b|\blargest first\b|\bdescending\b/i, needs: 'sort', call: () => ({ tool: 'tile.sort', args: { by: 'value' } }), say: () => 'sort by value' },
  { re: /\bsort(?:ed)? (?:by (?:name|label)|alphabetically)\b|\balphabetical(?:ly)?\b/i, needs: 'sort', call: () => ({ tool: 'tile.sort', args: { by: 'label' } }), say: () => 'sort by label' },
  { re: /\brotate (?:the )?(?:axis )?labels?\b/i, needs: 'labels', call: () => ({ tool: 'tile.labels', args: { labels: 'rotate' } }), say: () => 'rotate the labels' },
  { re: /\bhide (?:the )?(?:axis )?labels?\b/i, needs: 'labels', call: () => ({ tool: 'tile.labels', args: { labels: 'hide' } }), say: () => 'hide the labels' },
  { re: /\b(?:show|restore) (?:all )?(?:the )?(?:axis )?labels?\b/i, needs: 'labels', call: () => ({ tool: 'tile.labels', args: { labels: 'auto' } }), say: () => 'show the labels' },
  { re: /\b(?:show|all) (?:all|every)?\s*(?:the )?categor(?:y|ies)\b|\bshow all\b/i, needs: 'topN', call: () => ({ tool: 'tile.topN', args: {} }), say: () => 'show every category' },
  { re: /\bfull[- ]width\b|\b(?:bigger|wider|larger)\b/i, needs: null, call: () => ({ tool: 'tile.size', args: { width: 100 } }), say: () => 'make it full width' },
  { re: /\bhalf[- ]width\b|\b(?:smaller|narrower)\b/i, needs: null, call: () => ({ tool: 'tile.size', args: { width: 50 } }), say: () => 'make it half width' },
  { re: /\b(?:as an? |make (?:it |this )?an? )?(line|bar)(?: chart| graph)\b/i, needs: 'chart', call: (m) => ({ tool: 'tile.chart', args: { chart: m[1].toLowerCase() } }), say: (m) => `draw it as a ${m[1].toLowerCase()} chart` },
  { re: /\bas an? (table|number)\b/i, needs: 'chart', call: (m) => ({ tool: 'tile.chart', args: { chart: m[1].toLowerCase() } }), say: (m) => `show it as a ${m[1].toLowerCase()}` },
  { re: new RegExp(`\\b(?:in|color(?:ed)?|make (?:it|them|the (?:bars|line|dots|chart)))(?: (?:it|them|the (?:bars|line|dots|chart)))? (${HUE})\\b`, 'i'), needs: 'scale', call: (m) => ({ tool: 'chart.update', args: { spec: { look: { hue: m[1].toLowerCase() } } } }), say: (m) => `color it ${m[1].toLowerCase()}` },
  { re: /\b(?:no|hide|without|remove) (?:the )?grid(?: ?lines)?\b/i, needs: 'scale', call: () => ({ tool: 'chart.update', args: { spec: { look: { grid: false } } } }), say: () => 'leave out the grid lines' },
  { re: /^\s*(?:hide|remove)(?: (?:this|it|the))?(?: chart| tile| graph)?\s*$/i, needs: null, call: () => ({ tool: 'tile.hide', args: { hidden: 'yes' } }), say: () => 'hide it' },
  { re: /\b(?:fix (?:it|this|the (?:chart|dashboard))|make (?:it|this|the (?:chart|dashboard)) readable|clean (?:it|this) up|clean up)\b/i, needs: null, call: () => ({ tool: 'tile.applySuggestions', args: {} }), say: () => 'apply the suggested fixes' },
];

/** Prompts to try, each with what it does. promptRules.test.ts runs them all. */
export const RULE_EXAMPLES: { say: string; does: string }[] = [
  { say: 'top 10', does: 'Shows the ten largest categories' },
  { say: 'log scale', does: 'Changes the value axis' },
  { say: 'rotate labels', does: 'Turns the axis labels' },
  { say: 'make it readable', does: 'Applies the suggested fixes' },
  { say: 'sort by value', does: 'Puts the largest first' },
  { say: 'compared to the average', does: 'Shows each difference from the average' },
  { say: 'highlight the highest', does: 'Marks the largest category' },
  { say: 'make it green', does: 'Changes the color of the chart' },
  { say: 'no grid lines', does: 'Leaves out the lines behind the chart' },
  { say: 'as dots', does: 'Draws dots on an axis zoomed to the data' },
];

/** Words that carry no meaning of their own in these requests. */
const FILLER = new Set(
  ('please pls can you could would just only show me use make set put turn the a an it this that these chart charts graph tile tiles ' +
    'and also then with to of on for in by scale scales labels label categories category values value bars bar instead now ' +
    'i want like dashboard everything all every so they is be').split(' '),
);

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

/**
 * Match a prompt to Tool calls. `target` is the Tile the prompt was typed on, if any.
 * Returns null when the prompt needs the model: nothing matched, or words were left that no rule explains.
 */
export function matchRules(text: string, tiles: RuleTile[], target?: string): RuleResult | null {
  let rest = ` ${text} `;
  const hits: { rule: Rule; m: RegExpMatchArray }[] = [];
  for (const rule of RULES) {
    const m = rest.match(rule.re);
    if (!m) continue;
    hits.push({ rule, m });
    rest = rest.replace(m[0], ' ');
  }
  if (!hits.length) return null;

  // Left-over words must name a Tile (when there is no target), or be filler. Otherwise the model decides.
  const left = words(rest).filter((w) => !FILLER.has(w) && !/^\d+$/.test(w));
  const named = left.length && !target ? tiles.filter((t) => left.every((w) => words(t.title).some((tw) => tw.startsWith(w) || w.startsWith(tw)))) : [];
  if (left.length && !named.length) return null;

  const understood = hits.map((h) => h.rule.say(h.m));
  const needs = hits.map((h) => h.rule.needs).filter((n): n is RuleOption => n != null);
  const fits = (t: RuleTile) => needs.every((n) => t.options.includes(n));
  const callsFor = (tile: string) => hits.map((h) => {
    const c = h.rule.call(h.m);
    return { tool: c.tool, args: { tile, ...c.args } };
  });

  if (target) {
    const t = tiles.find((x) => x.id === target);
    if (!t || !fits(t)) return { kind: 'none', understood, reason: "This chart can't do that." };
    return { kind: 'calls', calls: callsFor(t.id), understood };
  }
  const pool = (named.length ? named : tiles).filter((t) => !t.hidden || hits.some((h) => h.rule.call(h.m).tool === 'tile.hide'));
  const candidates = pool.filter(fits);
  // "Fix it" with no chart named means the whole dashboard.
  if (hits.length === 1 && hits[0].rule.call(hits[0].m).tool === 'tile.applySuggestions' && !named.length) {
    return { kind: 'calls', calls: [{ tool: 'tile.applySuggestions', args: {} }], understood };
  }
  if (!candidates.length) return { kind: 'none', understood, reason: named.length ? "That chart can't do that." : 'No chart on the dashboard can do that.' };
  if (candidates.length === 1) return { kind: 'calls', calls: callsFor(candidates[0].id), understood };
  return { kind: 'choose', understood, options: candidates.map((t) => ({ tile: t.id, title: t.title, calls: callsFor(t.id) })) };
}
