// What publishing a draft does to the headline numbers: each one on the draft, beside the version readers have now.
// Worked out in this browser on the published snapshot, which is read beside the open data and dropped after.
import { useEffect, useState } from 'react';
import { quoteIdent, RAW_TABLE, SILVER_VIEW, type Kpi } from '../core/pack';
import { briefFrom } from '../core/share';
import type { PublishedVersion } from '../core/stores';
import { exec, loadShared, query } from '../engine/duckdb';
import { useLast } from './products';
import { pack, useApp } from './store';
import { stores } from './workspace';

export interface Moved { id: string; label: string; format: Kpi['format']; now: number | null; /** Undefined: that version doesn't have it. */ was?: number | null }
export interface Impact { version: number | null; numbers: Moved[]; /** Why they can't be compared. */ why?: string }

const number = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const read = (kpis: readonly Kpi[], from: string, before = '') => query(`${before}SELECT ${kpis.map((k, i) => `${k.sql} AS k${i}`).join(', ')} FROM ${quoteIdent(from)}`, 'Headline numbers').then(([r]) => new Map(kpis.map((k, i) => [k.id, number(r[`k${i}`])])));
const BESIDE = 'impact_rows';

export async function impactNow(last: PublishedVersion | null): Promise<Impact> {
  const s = useApp.getState(), p = pack(), { brief } = s.history.present, kpis = p.kpis(brief), now = kpis.length ? await read(kpis, p.viewName) : new Map<string, number | null>();
  const numbers: Moved[] = kpis.map((k) => ({ id: k.id, label: k.label, format: k.format, now: now.get(k.id) ?? null }));
  if (!last || !kpis.length) return { version: null, numbers };
  const none = (why: string): Impact => ({ version: last.version, numbers, why });
  if (last.metadata.made.pack.id !== p.id) return none('It was made for another kind of data.');
  const mine = s.product?.at.snapshots[0].sha256 === last.snapshots[0].sha256 && !s.repair?.landed;
  try {
    if (!mine) await loadShared(new Blob([(await stores().snapshots.open(last.workspaceId, last.snapshots[0].sha256)) as Uint8Array<ArrayBuffer>]), last.metadata.datasets[0].columns, BESIDE);
    const was = briefFrom(last.metadata, p, s.profile!), old = p.kpis(was);
    // Its own definitions over its own rows, under the names they are written for.
    const parts = [...(mine ? [] : [`${quoteIdent(RAW_TABLE)} AS (SELECT * FROM ${quoteIdent(BESIDE)})`]), ...(was.silver ? [`${quoteIdent(SILVER_VIEW)} AS (${was.silver}\n)`] : []), `${quoteIdent(p.viewName)} AS (${p.compileSelect(was)})`];
    const then = await read(old, p.viewName, `WITH ${parts.join(', ')} `);
    return { version: last.version, numbers: numbers.map((k) => (then.has(k.id) ? { ...k, was: then.get(k.id) } : k)) };
  } catch (e) { return none(e instanceof Error ? e.message : String(e)); } finally { if (!mine) await exec(`DROP TABLE IF EXISTS ${quoteIdent(BESIDE)}`, 'Close the last version').catch(() => {}); }
}
export function useImpact(): Impact | null {
  const last = useLast((s) => s.last), product = useApp((s) => s.product), brief = useApp((s) => s.history.present.brief), version = useApp((s) => s.viewVersion), ready = useApp((s) => s.phase === 'ready' && s.built);
  const [got, setGot] = useState<Impact | null>(null);
  useEffect(() => {
    if (!ready || (product?.kind === 'draft' && last === undefined)) return;
    let current = true;
    void impactNow(product?.kind === 'draft' ? last ?? null : null).then((i) => { if (current) setGot(i); }, () => {});
    return () => { current = false; };
    // `version` counts the times the rows under the numbers were made again; the Brief alone may change a moment before.
  }, [ready, last, product?.at.snapshots[0].sha256, version, brief.measures]);
  return got;
}
