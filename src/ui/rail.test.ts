import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crowded, railShown, railStart, toggleRail } from './rail';

describe("Explore's filters, open or folded in place", () => {
  it('folds to a button between the numbers and the charts, with no column of its own, never to the line at the top', () => {
    const dashboard = readFileSync(new URL('./Dashboard.tsx', import.meta.url), 'utf8');
    // Either the filters beside the charts, or their button on the line just over them.
    expect(dashboard).toMatch(/\{rail && <div[^>]*><FilterRail onClose=\{toggleFilters\} \/><\/div>\}/);
    expect(dashboard).toContain('{numbers(!rail && <FilterTab onOpen={toggleFilters} />,');
    expect(dashboard).toContain("rail && 'lg:grid-cols-[232px_minmax(0,1fr)]'");
    const status = dashboard.slice(dashboard.indexOf('<TrustStatus'), dashboard.indexOf('const menuOf'));
    expect(status).not.toMatch(/Show the suggested filters|ilters<\/Button>/);
    const filters = readFileSync(new URL('./Filters.tsx', import.meta.url), 'utf8');
    expect(filters).toMatch(/data-rail-toggle aria-expanded="true"[^>]*aria-label="Hide the suggested filters"/);
    expect(filters).toMatch(/data-rail-toggle aria-expanded="false"[^>]*aria-label=\{`Show the suggested filters/);
    expect(filters).toMatch(/<aside id="filter-rail" aria-label="Suggested filters"/);
    expect(filters).toMatch(/<h2 [^>]*>Suggested filters<\/h2>/);
    expect(filters).toMatch(/<Icon name="filter" size=\{13\} \/>Suggested filters\n/);
    expect(filters).toContain('<div role="group" aria-label="Suggested filters"');
    expect(filters).not.toMatch(/["`]Filters["`]|>Filters<|(?:Hide|Show) the filters/);
    // The ones in use are over the suggested ones.
    expect(filters.indexOf('<InForce filters')).toBeLessThan(filters.indexOf('{of.list.map((c, i)'));
    expect(filters.indexOf('<InForce filters')).toBeGreaterThan(filters.indexOf('<h2 '));
    // Then the presets, then one column at a time with Choose.
    const rail = filters.slice(filters.indexOf('export function FilterRail'), filters.indexOf('export function FilterTab'));
    const order = ['>Suggested filters</h2>', '<InForce filters', '<Presets of=', '>Filter by column</h3>', '<Choose of=', '<Control {...c} />'].map((x) => rail.indexOf(x));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('shows each preset as a button that says its name, what it filters by and whether it is on, and applies it as one undo step', () => {
    const filters = readFileSync(new URL('./Filters.tsx', import.meta.url), 'utf8');
    const card = filters.slice(filters.indexOf('function Presets('), filters.indexOf('/** Every column that can be filtered by'));
    expect(card).toMatch(/data-preset aria-pressed=\{on\} title=\{`\$\{p\.detail\}/);
    expect(card).toContain('{p.name}');
    expect(card).toContain('{p.preview}');
    // The review is one quiet line under them, in the same place, and each decision goes through the Tool.
    expect(filters).toMatch(/<Presets of=\{presets\} \/>\s*<div[^\n]*<ReviewButton/);
    const panel = readFileSync(new URL('./PresetReview.tsx', import.meta.url), 'utf8');
    expect(panel).toContain("run('layout.presets', next)");
    for (const words of ['Confirm', 'Edit ${p.name}', 'Remove ${p.name}', '>Add one<']) expect(panel).toContain(words);
    const click = filters.slice(filters.indexOf('function clickPreset('), filters.indexOf('function Presets('));
    expect(click).toMatch(/turns\.together\(.*inOneStep\(.*'filter\.clear'.*'filter\.set'/s);
  });

  it('starts as saved, old saved words included, or open on a wide window', () => {
    expect(railStart('open', 800)).toBe(true);
    expect(railStart('closed', 1600)).toBe(false);
    expect(railStart(null, 1280)).toBe(true);
    expect(railStart(null, 1024)).toBe(false);
  });

  it('saves what the person chooses', () => {
    expect(toggleRail({ open: true, peek: false }, false)).toEqual({ open: false, peek: false, save: 'closed' });
    expect(toggleRail({ open: false, peek: false }, false)).toEqual({ open: true, peek: false, save: 'open' });
  });

  it("folds for a chart's options on a narrow window, and stays reachable without losing the saved choice", () => {
    expect(crowded(true, 1440)).toBe(true);
    expect(crowded(true, 1600)).toBe(false);
    expect(crowded(false, 1000)).toBe(false);
    const saved = { open: true, peek: false };
    expect(railShown(saved, true)).toBe(false);
    // Opened from the tab: shown over the options, nothing saved (it was open already).
    const peek = toggleRail(saved, true);
    expect(peek).toEqual({ open: true, peek: true });
    expect(railShown(peek, true)).toBe(true);
    // Folded again there: only the peek ends; the saved 'open' holds for when the options close.
    expect(toggleRail(peek, true)).toEqual({ open: true, peek: false });
    expect(railShown({ open: true, peek: false }, false)).toBe(true);
    // Saved closed, opened over the options: saves open and shows.
    expect(toggleRail({ open: false, peek: false }, true)).toEqual({ open: true, peek: true, save: 'open' });
  });
});
