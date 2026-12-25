// A chart spec as text a person can change: YAML in, a patch out. Its place on the dashboard, filters, notes and
// zoom are set elsewhere, so they are left out here. Pure: no DOM, no I/O.
import { isNode, LineCounter, parseDocument } from 'yaml';
import type { ChartPatch, ChartSpec, Look, Scales } from '../core/chartSpec';
import { lineNaming, type SpecProblem } from './readSpec';
import { specYaml } from './specYaml';

const KEYS = ['mark', 'title', 'x', 'y', 'color', 'scales', 'look'] as const;
const LOOK = ['labels', 'hue', 'area', 'curve', 'grid'] as const;
/** Every scale setting at its default. */
const AUTOMATIC: Scales = { value: { type: 'linear', min: null, max: null, zero: null }, rows: { type: 'linear', max: null }, color: { scheme: null } };

export function chartYaml(spec: ChartSpec): string {
  const look = Object.fromEntries(LOOK.flatMap((k) => (spec.look?.[k] === undefined || (k === 'area' && !spec.look.area) ? [] : [[k, spec.look[k]]])));
  const whole = { ...spec, look: Object.keys(look).length ? look : undefined };
  return specYaml(Object.fromEntries(KEYS.flatMap((k) => (whole[k] === undefined ? [] : [[k, whole[k]]]))));
}

/** The patch that makes `spec` what the text says. What the text leaves out goes back to its default. */
export function readChartYaml(text: string, spec: ChartSpec): { ok: true; patch: ChartPatch } | { ok: false; problem: SpecProblem } {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  const bad = doc.errors[0];
  if (bad) return { ok: false, problem: { message: bad.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '.'), line: lines.linePos(bad.pos[0]).line } };
  const said: unknown = doc.toJS();
  if (!said || typeof said !== 'object' || Array.isArray(said)) return { ok: false, problem: { message: 'Write a chart spec, starting with its mark: for example "mark: bar".' } };
  const given = said as Record<string, unknown>;
  const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const { scales, look } = given;
  const merged = !isMap(scales) ? scales ?? AUTOMATIC : Object.fromEntries(Object.entries({ ...AUTOMATIC, ...scales }).map(([k, v]) => [k, isMap(v) || v == null ? { ...AUTOMATIC[k as keyof Scales], ...(v as object) } : v]));
  const plain: Look = { labels: 'auto', ...(given.color ? {} : { hue: 'palette' as const }), curve: 'straight', grid: true, ...(spec.look?.area ? { area: false } : {}) };
  // A new title is taken as written. An old one left on a chart that now shows something else is left out, so that it gets a title that fits.
  const { title, ...rest } = given;
  const same = (['mark', 'x', 'y', 'color'] as const).every((k) => JSON.stringify(given[k] ?? null) === JSON.stringify(spec[k] ?? null));
  const named = same || (title != null && title !== spec.title) ? { title: title ?? null } : {};
  // What isn't known is passed on, so that the one check every change goes through says so.
  return { ok: true, patch: { x: null, y: null, color: null, ...rest, ...named, scales: merged, look: isMap(look) || look == null ? { ...plain, ...(look as object) } : look } as ChartPatch };
}

/** Why the change was refused, with the line it is about: "spec.x.field must be…" is about `field` under `x`. */
export function problemIn(text: string, error: string): SpecProblem {
  const [, path, says] = /^spec\.([\w.]+)( .*)$/s.exec(error) ?? [];
  if (!path) return { message: error, line: lineNaming(text, error) };
  const lines = new LineCounter(), doc = parseDocument(text, { lineCounter: lines });
  for (let keys = path.split('.'); keys.length; keys = keys.slice(0, -1)) {
    const node = doc.getIn(keys, true);
    if (isNode(node) && node.range) return { message: path + says, line: lines.linePos(node.range[0]).line };
  }
  return { message: path + says };
}
