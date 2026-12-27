// The data as the model sees it: one line per column, with values when the person's privacy setting
// allows. Values are what let a model write `state = 'VA'` instead of guessing 'Virginia'. Pure.
import type { DatasetProfile } from '../core/types';
import type { FieldInfo } from '../core/semantic';

const approxTokens = (s: string) => Math.ceil(s.length / 4);

export interface ProfileTextOptions {
  /** Real values (ranges, top values) may be shown: a local model, or the person allowed it. */
  share: boolean;
  /** Columns that matter most for this prompt: they keep their detail when the rest has to shrink. */
  focus?: ReadonlySet<string>;
  /** Meanings of the pack's derived columns. */
  derived?: ReadonlyMap<string, string>;
  budget?: number;
}

const num = (v: string | number | undefined) => {
  const n = Number(v);
  if (v === undefined || !Number.isFinite(n)) return v === undefined ? '' : String(v);
  return Math.abs(n) >= 1000 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 100) / 100);
};
const day = (v?: string) => (v ? v.slice(0, 10) : '');

const typeOf = (f: FieldInfo) => (f.bool ? 'true/false' : f.type);

/** The short form: what kind of thing a column is, and how many values it has. */
function shortLine(f: FieldInfo, derived?: string): string {
  return `${f.name} (${typeOf(f)}${f.distinct ? ` · ${f.distinct}` : ''}${derived ? `: ${derived}` : ''})`;
}

/** The detailed form: the short form plus values (top values, a range) and how much is missing. */
function detailLine(f: FieldInfo, c: DatasetProfile['columns'][number] | undefined, share: boolean, derived?: string): string {
  const parts = [typeOf(f) + (f.distinct ? ` · ${f.distinct}` : '')];
  if (c && share) {
    if ((f.type === 'category' || f.type === 'flag') && c.top?.length) {
      parts.push(`${c.top.slice(0, f.distinct && f.distinct <= 8 ? 8 : 6).map((t) => t.value).join(', ')}${f.distinct && f.distinct > 6 ? ' …' : ''}`);
    } else if (f.type === 'number' && c.min !== undefined && c.max !== undefined) {
      parts.push(`${num(c.min)} to ${num(c.max)}${c.avg !== undefined ? `, avg ${num(c.avg)}` : ''}`);
    } else if (f.type === 'time' && c.min && c.max) {
      parts.push(`${day(c.min)} to ${day(c.max)}`);
    }
  }
  if (c && c.nullPct >= 5) parts.push(`${Math.round(c.nullPct)}% missing`);
  if (derived) parts.push(derived);
  return `${f.name} (${parts.join(' · ')})`;
}

/**
 * Every column of the view in one block. Each column gets its detailed line; when that runs over the
 * budget, columns outside the focus shrink to the short form, last ones first.
 */
export function profileText(view: string, profile: DatasetProfile, types: Record<string, FieldInfo>, o: ProfileTextOptions): string {
  const byName = new Map(profile.columns.map((c) => [c.name, c]));
  const fields = Object.values(types).slice(0, 70);
  const lines = fields.map((f) => detailLine(f, byName.get(f.name), o.share, o.derived?.get(f.name)));
  // The view can hold fewer: the Brief may leave rows out, such as a month that isn't complete.
  const head = `View "${view}", from a file with ${profile.rows.toLocaleString('en-US')} rows. Columns:`;
  const text = () => [head, ...lines.map((l) => `- ${l}`)].join('\n');
  const budget = o.budget ?? 700;
  for (let i = fields.length - 1; i >= 0 && approxTokens(text()) > budget; i--) {
    if (!o.focus?.has(fields[i].name)) lines[i] = shortLine(fields[i], o.derived?.get(fields[i].name));
  }
  return text();
}

/** Columns a prompt points at: named outright, or holding a value the prompt mentions ("North", "Paid in full"). */
export function columnsInPrompt(text: string, profile: DatasetProfile): Set<string> {
  const t = text.toLowerCase();
  const words = new Set(t.split(/[^\p{L}\p{N}_]+/u).filter(Boolean));
  const out = new Set<string>();
  for (const c of profile.columns) {
    const name = c.name.toLowerCase();
    if (t.includes(name) || t.includes(name.replace(/_/g, ' '))) out.add(c.name);
    else if (c.top?.some((v) => v.value.length > 1 && (words.has(v.value.toLowerCase()) || (v.value.includes(' ') && t.includes(v.value.toLowerCase()))))) out.add(c.name);
  }
  return out;
}
