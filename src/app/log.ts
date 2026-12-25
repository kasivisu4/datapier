// Activity log: every request DataPier makes (to the model or to DuckDB) and what came back.
// Kept in memory only. It is cleared when the tab closes and never sent anywhere.
import { create } from 'zustand';

/** @guide privacy 10 See for yourself
 * [[Show logs]], in [[Settings]] under [[Logs]], has every request to a model and to the database, word for word. [[Privacy]], on the same page, sums it up. Logs are kept in memory only, and are gone when you close the tab.
 */

export type LogKind = 'model' | 'sql' | 'chart' | 'guard' | 'brief' | 'tool' | 'app';
export type LogStatus = 'pending' | 'ok' | 'error' | 'blocked';

export interface LogEntry {
  id: number;
  at: number;
  kind: LogKind;
  /** Who asked: e.g. "Draft the Brief", "Check: unique IDs", "SQL explorer". */
  source: string;
  title: string;
  status: LogStatus;
  ms?: number;
  /** What was sent. */
  request?: unknown;
  /** What came back. */
  response?: unknown;
  error?: string;
  /** The prompt or question this request was for: a run's chat id or an answer id. */
  run?: string;
  /** Model calls: what the model thought before it answered, when it said. Never part of the answer. */
  thinking?: Thinking;
}

export interface Thinking {
  text: string;
  /** From its first thought to the first word of its answer, when the reply was streamed. */
  ms?: number;
  /** As the server reported them. */
  tokens?: number;
}

const MAX = 1500;
let nextId = 1;

export const useLog = create<{ entries: LogEntry[]; open: boolean; paused: boolean }>(() => ({ entries: [], open: false, paused: false }));

export function logStart(e: Omit<LogEntry, 'id' | 'at' | 'status'> & { status?: LogStatus }): (done: Partial<LogEntry>) => void {
  if (useLog.getState().paused) return () => {};
  const id = nextId++;
  const t0 = performance.now();
  const entry: LogEntry = { id, at: Date.now(), status: 'pending', ...e };
  useLog.setState((s) => ({ entries: [...s.entries, entry].slice(-MAX) }));
  return (done) =>
    useLog.setState((s) => ({
      entries: s.entries.map((x) => (x.id === id ? { ...x, status: 'ok', ms: performance.now() - t0, ...done } : x)),
    }));
}

/** A one-off event with nothing to wait for. */
export function logEvent(e: Omit<LogEntry, 'id' | 'at'>) {
  if (useLog.getState().paused) return;
  useLog.setState((s) => ({ entries: [...s.entries, { id: nextId++, at: Date.now(), ...e }].slice(-MAX) }));
}

export const clearLog = () => useLog.setState({ entries: [] });
