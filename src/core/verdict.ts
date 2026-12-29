// Whether what is open is ready to stand behind, in four gates and one line. Pure: what it is told was counted elsewhere.
import { dropped, type Steps } from './flags';

export type GateResult = 'pass' | 'look' | 'stop' | 'waiting';
export interface Gate { id: 'rows' | 'joins' | 'personal' | 'flags'; label: string; result: GateResult; says: string }
export interface Seen {
  /** Null while they are counted. */
  steps: Steps | null;
  /** How the data was joined. Null while it is counted. `unmatched`: null when only who made it can count them. */
  joins: { lookups: number; repeated: number; unmatched: number | null } | null;
  personal: number;
  /** What stops publishing, and what only needs a look. */
  stops: number; open: number;
  /** It is a draft or a version, rather than someone's own dashboard. */
  product: boolean;
}
const int = (n: number) => n.toLocaleString('en-US'), some = (n: number, one: string) => `${int(n)} ${one}${n === 1 ? '' : 's'}`;

export function gatesOf({ steps, joins, personal, stops, open, product }: Seen): Gate[] {
  const d = steps && dropped(steps), funnel = steps ? [steps.raw, ...(steps.silver === undefined ? [] : [steps.silver]), steps.brief].map(int).join(' → ') : '';
  const odd = !!d && (d.byCleaning > 0 || d.added > 0 || (d.byBrief > 0 && !d.explained));
  return [
    { id: 'rows', label: 'Row funnel', result: !steps ? 'waiting' : odd ? 'look' : 'pass', says: steps ? `${funnel} rows` : 'Counting…' },
    { id: 'joins', label: 'Join duplicates', result: !joins ? 'waiting' : joins.repeated ? 'stop' : joins.unmatched ? 'look' : 'pass', says: !joins ? 'Counting…' : !joins.lookups ? 'No lookups' : joins.repeated ? `${some(joins.repeated, 'key')} there again` : `None in ${some(joins.lookups, 'lookup')}${joins.unmatched ? ` · ${some(joins.unmatched, 'row')} found no match` : ''}` },
    { id: 'personal', label: 'PII', result: personal ? 'look' : 'pass', says: personal ? some(personal, 'column') : 'None found' },
    { id: 'flags', label: product ? 'Blocking flags' : 'Failed checks', result: stops ? 'stop' : open ? 'look' : 'pass', says: stops ? `${int(stops)} open${open ? `, ${int(open)} to look at` : ''}` : open ? `None, ${int(open)} to look at` : 'None' },
  ];
}
/** All four in a line. Passing is no proof, so it never says it is right. */
export function verdictWords(gates: readonly Gate[]): { result: GateResult; words: string } {
  const n = (r: GateResult) => gates.filter((g) => g.result === r).length, stop = n('stop'), look = n('look');
  if (n('waiting')) return { result: 'waiting', words: 'Looking it over…' };
  return stop ? { result: 'stop', words: `${stop === 1 ? 'One gate is' : `${stop} gates are`} closed` } : look ? { result: 'look', words: `Nothing stops it, ${look} to look at` } : { result: 'pass', words: 'Nothing stops it' };
}
