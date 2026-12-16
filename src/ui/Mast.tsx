import { useEffect, useState } from 'react';
import { useApp, usePack } from '../app/store';
import { setChapter } from '../app/store';
import { CHAPTERS, unsettledMeaning, type ChapterId } from '../core/chapters';
import { run } from '../tools';
import { PACKS } from '../domain';
import { query } from '../engine/duckdb';
import { cx } from './primitives';
import { int } from './format';

/** File name, file vs view counts, pack, and chapter words. */
export function Mast() {
  const fileName = useApp((s) => s.fileName);
  const profile = useApp((s) => s.profile);
  const pack = usePack();
  const packId = useApp((s) => s.packId);
  const chapter = useApp((s) => s.chapter);
  const brief = useApp((s) => s.history.present.brief);
  const checks = useApp((s) => s.checks);
  const version = useApp((s) => s.viewVersion);
  const [viewRows, setViewRows] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void query(`SELECT count(*) AS n FROM ${pack.viewName}`, 'Mast view count')
      .then(([r]) => { if (alive) setViewRows(Number(r?.n ?? 0)); })
      .catch(() => { if (alive) setViewRows(null); });
    return () => { alive = false; };
  }, [pack.viewName, version, brief.version]);

  if (!profile) return null;
  const fileRows = profile.rows;
  const unsettled = unsettledMeaning(brief).length;
  const failed = checks.some((c) => c.status === 'failed');
  const settleSkip = unsettled === 0 && !failed;

  return (
    <div className="mb-4">
      <h1 className="text-[22px] font-semibold leading-tight tracking-tight">{fileName || profile.fileName}</h1>
      <div className="mt-1.5 text-[13px] text-ink-2 tabular-nums">
        <span>{int(fileRows)} in the file</span>
        {' · '}
        <button
          type="button"
          className="cursor-pointer text-ink underline underline-offset-2"
          title="The Brief leaves out the latest month because it is incomplete. Checks still read the file."
          onClick={() => setChapter('settle')}
        >
          {viewRows != null ? `${int(viewRows)} in the view` : '… in the view'}
        </button>
        {' · '}
        <select
          aria-label="Domain pack"
          value={packId}
          onChange={(e) => void run('brief.switchPack', { pack: e.target.value })}
          className="cursor-pointer bg-transparent text-ink underline underline-offset-2 outline-none"
        >
          {PACKS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {' · '}
        <span>{profile.live ? 'Live · ClickHouse' : 'in this tab'}</span>
      </div>
      <nav className="mt-2.5 flex flex-wrap gap-4 text-[13px] text-muted" aria-label="Chapters">
        {CHAPTERS.filter((c) => c.id !== 'input').map((c) => {
          const here = chapter === c.id;
          const skipSettle = c.id === 'settle' && settleSkip;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setChapter(c.id as ChapterId)}
              className={cx('cursor-pointer', here ? 'font-medium text-ink' : 'hover:text-ink', skipSettle && !here && 'text-muted')}
              title={skipSettle ? 'Nothing to settle' : undefined}
            >
              {c.label}
              {skipSettle && !here && <em className="ml-1 not-italic text-[12px] text-muted">— nothing to settle</em>}
            </button>
          );
        })}
        <button type="button" className="cursor-pointer hover:text-ink" onClick={() => setChapter('input')} title="Back to Input">
          Input
        </button>
      </nav>
    </div>
  );
}
