// What a Data Product's data has to be like, version after version: its columns, the key that tells rows apart, how many
// values may be missing, how many rows there are, and how new it is. An Engineer sets it, and it is checked on every
// refresh and before a version is published. It holds names and limits, never a value of the data. Pure: no DOM, no I/O.
import { countsExactly } from './distinct';
import type { FoundFlag } from './flags';
import { quoteIdent } from './pack';
import { s, type Infer } from './schema';
import type { DatasetProfile } from './types';

export class ContractError extends Error {}

export const CONTRACT_KINDS = ['number', 'date', 'text', 'other'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export const KIND_WORDS: Record<ContractKind, string> = { number: 'a number', date: 'a date', text: 'text', other: 'something else' };
export const MAX_KEY = 10, MAX_FRESH_DAYS = 3650;

const name = s.string({ minLength: 1, maxLength: 1000 }), count = s.int({ min: 0, max: 1_000_000_000_000 });
const contract = s.object({
  /** `missing`: the most of its values that may be, in percent. Left out: any share. */
  columns: s.array(s.object({ name, kind: s.oneOf(CONTRACT_KINDS), missing: s.int({ min: 0, max: 100 }) }, ['missing']), { maxItems: 5000 }),
  /** The columns that together are different on every row. */
  key: s.array(name, { maxItems: MAX_KEY }),
  rows: s.object({ min: count, max: count }, ['min', 'max']),
  /** How many days the data stays current: from the newest date in `column`, or from when it was read. */
  fresh: s.object({ days: s.int({ min: 1, max: MAX_FRESH_DAYS }), column: name }, ['column']),
}, ['key', 'rows', 'fresh']);
export type Contract = Infer<typeof contract>;
/** For a Tool to take one. */
export const contractSchema = contract;
/** The same schema as JSON, for the database to check by. */
export const CONTRACT_SCHEMAS = { contract: contract.json };

/** The contract of a product as it is stored. */
export interface HeldContract { contract: Contract; revision: number; by: { userId: string; name: string }; at: string }

/** A contract as it may be stored. */
export function readContract(given: unknown): Contract {
  const r = contract.parse(given, 'contract');
  if (!r.ok) throw new ContractError(`This contract can't be stored: ${r.error}`);
  const c = r.value, names = new Set(c.columns.map((x) => x.name));
  if (names.size !== c.columns.length) throw new ContractError('This contract names a column twice.');
  const unknown = [...(c.key ?? []), ...(c.fresh?.column === undefined ? [] : [c.fresh.column])].find((x) => !names.has(x));
  if (unknown !== undefined) throw new ContractError(`“${unknown}” has to be one of the contract's columns.`);
  if (c.key && (!c.key.length || new Set(c.key).size !== c.key.length)) throw new ContractError('Name each column of the key once.');
  if (c.fresh?.column !== undefined && c.columns.find((x) => x.name === c.fresh!.column)!.kind !== 'date') throw new ContractError(`“${c.fresh.column}” has to be a date.`);
  if (c.rows && c.rows.min === undefined && c.rows.max === undefined) throw new ContractError('Say the least or the most rows.');
  if (c.rows?.min !== undefined && c.rows.max !== undefined && c.rows.min > c.rows.max) throw new ContractError('The least rows are more than the most.');
  if (!c.columns.length && !c.rows && !c.fresh) throw new ContractError('Say at least one thing about the data.');
  return c;
}

export const kindIn = (type: string): ContractKind => (/DATE|TIME/i.test(type) ? 'date' : /INT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL/i.test(type) ? 'number' : /VARCHAR|TEXT|STRING|ENUM|UUID/i.test(type) ? 'text' : 'other');

/** What is measured on the data that is checked. */
export interface ContractFacts {
  columns: { name: string; type: string; nullPct: number }[];
  rows: number;
  /** Rows whose key another row has too, or that have none. */
  repeated?: number;
  /** The newest date in the contract's column, or when the data was read. Null when there is none. */
  newest?: string | null;
  now: string;
}
const n = (x: number) => x.toLocaleString('en-US'), rows = (x: number) => `${n(x)} ${x === 1 ? 'row' : 'rows'}`, q = (x: string) => `“${x.slice(0, 200)}”`;
export const daysBetween = (from: string, to: string) => Math.floor((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);

/** Where the data breaks the contract, each as an error that keeps the version from being published. */
export function checkContract(c: Contract, facts: ContractFacts): FoundFlag[] {
  const there = new Map(facts.columns.map((x) => [x.name, x])), out: FoundFlag[] = [];
  const broken = (item: string, title: string, detail: string) => out.push({ kind: 'contract', item: item.slice(0, 1000), severity: 'error', title: `Contract: ${title}`, detail });
  for (const x of c.columns) {
    const is = there.get(x.name);
    if (!is) { broken(`column ${x.name}`, `${q(x.name)} is missing`, 'The contract says the data has this column.'); continue; }
    if (kindIn(is.type) !== x.kind) broken(`column ${x.name}`, `${q(x.name)} is ${KIND_WORDS[kindIn(is.type)]}`, `The contract says it is ${KIND_WORDS[x.kind]}.`);
    // How much is missing is a statistic of the data, so only the limit is said.
    if (x.missing !== undefined && is.nullPct > x.missing) broken(`missing ${x.name}`, `${q(x.name)} has too many missing values`, x.missing ? `The contract allows up to ${x.missing}%.` : 'The contract allows none.');
  }
  if (c.key?.every((x) => there.has(x)) && facts.repeated) broken('key', `${rows(facts.repeated)} ${facts.repeated === 1 ? "doesn't" : "don't"} have a ${c.key.map(q).join(' and ')} of their own`, 'The contract says it is different on every row.');
  if (c.rows?.min !== undefined && facts.rows < c.rows.min) broken('rows', `the data has only ${rows(facts.rows)}`, `The contract says at least ${n(c.rows.min)}.`);
  if (c.rows?.max !== undefined && facts.rows > c.rows.max) broken('rows', `the data has ${rows(facts.rows)}`, `The contract says at most ${n(c.rows.max)}.`);
  if (c.fresh && (c.fresh.column === undefined || there.has(c.fresh.column))) {
    const { days, column } = c.fresh, within = days === 1 ? 'the last day' : `the last ${days} days`;
    if (facts.newest == null || daysBetween(facts.newest, facts.now) > days) broken('fresh', 'the data is out of date', column === undefined ? `The contract says it is read again within ${days === 1 ? 'a day' : `${days} days`}.` : `The contract says ${q(column)} has a date from ${within}.`);
  }
  return out;
}

/** How many rows have no key of their own, from a table or view. */
export const repeatedSql = (key: readonly string[], from: string) => {
  const list = key.map(quoteIdent), full = list.map((c) => `${c} IS NOT NULL`).join(' AND ');
  return `SELECT (SELECT count(*) FROM ${from}) - (SELECT count(*) FROM (SELECT DISTINCT ${list.join(', ')} FROM ${from} WHERE ${full}) AS k) AS n`;
};

const ID_NAME = /(^|[_\s])(id|uuid|guid|key|no|number)$/i;
/** A first contract from the data as it is now, for an Engineer to correct. */
export function suggestContract({ columns, rows: count }: Pick<DatasetProfile, 'columns' | 'rows'>): Contract {
  const key = countsExactly(count) && count > 1 ? columns.find((c) => ID_NAME.test(c.name.replace(/([a-z])([A-Z])/g, '$1_$2')) && !c.nullPct && c.distinct === count) : undefined;
  // Two digits are enough to say "about half of it".
  const half = Math.floor(count / 2), step = 10 ** Math.max(0, String(half).length - 2), min = Math.floor(half / step) * step;
  return {
    columns: columns.map((c) => ({ name: c.name, kind: kindIn(c.type), missing: c.nullPct ? Math.min(100, Math.ceil(c.nullPct) + 5) : 0 })),
    ...(key ? { key: [key.name] } : {}), ...(min > 0 ? { rows: { min } } : {}),
  };
}

/** The contract in a few lines, for who reads it. */
export function contractWords(c: Contract): string[] {
  const strict = c.columns.filter((x) => x.missing === 0).length;
  return [
    ...(c.columns.length ? [`${c.columns.length} ${c.columns.length === 1 ? 'column' : 'columns'} of the same kind${strict ? `, ${strict === c.columns.length ? (strict === 1 ? 'with nothing missing' : 'all with nothing missing') : `${strict} with nothing missing`}` : ''}`] : []),
    ...(c.key ? [`${c.key.map(q).join(' and ')} is different on every row`] : []),
    ...(c.rows ? [[c.rows.min !== undefined && `at least ${n(c.rows.min)}`, c.rows.max !== undefined && `at most ${n(c.rows.max)}`].filter(Boolean).join(' and ').replace(/^a/, 'A') + ' rows'] : []),
    ...(c.fresh ? [`No older than ${c.fresh.days === 1 ? 'a day' : `${c.fresh.days} days`}, by ${c.fresh.column === undefined ? 'when it was read' : q(c.fresh.column)}`] : []),
  ];
}
