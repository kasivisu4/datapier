import { useEffect, useRef, useState } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { sql, PostgreSQL } from '@codemirror/lang-sql';
import { useApp, usePack } from '../app/store';
import { run as runTool } from '../tools';
import { RAW_TABLE } from '../core/pack';
import { ResultTable } from './Charts';
import { CODE_COLORS } from './codeColors';
import { Button, Card, CheckBadge } from './primitives';

// Domain-neutral examples that show what the guard blocks.
const GUARD_EXAMPLES = [
  { label: 'Try: delete rows', sql: `DELETE FROM ${RAW_TABLE}` },
  { label: 'Try: read another file', sql: "SELECT * FROM read_csv('/etc/passwd')" },
];

/** @guide sql 20 Put a result on the dashboard
 * [[Pin as SQL tile]] adds it. SQL tiles are marked, because your query, not the Brief, says what they mean.
 */

export function SqlExplorer() {
  const sqlText = useApp((s) => s.sqlText);
  const run = useApp((s) => s.sqlRun);
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const examples = [...pack.sqlExamples(brief), ...GUARD_EXAMPLES];
  const derived = pack.derivedColumns;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const execute = async () => {
    setBusy(true);
    await runTool('sql.run', { sql: view.current?.state.doc.toString() ?? sqlText });
    setBusy(false);
  };

  useEffect(() => {
    const cols = profile?.columns.map((c) => c.name) ?? [];
    const schema = { [pack.viewName]: [...cols, ...derived.map((c) => c.name)], [RAW_TABLE]: cols };
    view.current = new EditorView({
      parent: host.current!,
      doc: useApp.getState().sqlText,
      extensions: [
        keymap.of([{ key: 'Mod-Enter', run: () => (void execute(), true) }]),
        CODE_COLORS,
        basicSetup,
        sql({ dialect: PostgreSQL, schema, upperCaseKeywords: true }),
        EditorView.updateListener.of((u) => u.docChanged && useApp.setState({ sqlText: u.state.doc.toString() })),
      ],
    });
    return () => view.current?.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setDoc = (text: string) => {
    view.current?.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: text } });
  };

  // The sql.setText Tool can change the text from outside the editor.
  useEffect(() => {
    if (view.current && view.current.state.doc.toString() !== sqlText) setDoc(sqlText);
  }, [sqlText]);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
      <div className="space-y-3">
        <div className="overflow-hidden rounded-lg border border-line bg-panel">
          <div ref={host} className="h-48" />
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
            <Button variant="primary" size="sm" onClick={() => void execute()} disabled={busy}>Run</Button>
            <span className="text-[11px] text-muted">⌘/Ctrl + Enter · read-only · loaded tables only</span>
            <div className="ml-auto flex flex-wrap gap-1">
              {examples.map((e) => <Button key={e.label} size="sm" variant="ghost" onClick={() => setDoc(e.sql)}>{e.label}</Button>)}
            </div>
          </div>
        </div>

        {run && !run.ok && (
          <div className={`rounded-md px-3 py-2 text-xs ${run.blocked ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn'}`}>
            <b>{run.blocked ? 'Blocked. ' : 'Error. '}</b>{run.reason}
          </div>
        )}
        {run?.ok && (
          <Card
            title={`${run.rows.length.toLocaleString()} row${run.rows.length === 1 ? '' : 's'} · ${run.ms.toFixed(0)} ms`}
            right={
              <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void runTool('sql.pin', { title }); setTitle(''); }}>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Tile title" className="h-7 w-36 rounded border border-line px-2 text-xs" />
                <Button size="sm" type="submit">Pin as SQL tile</Button>
              </form>
            }
          >
            <ResultTable rows={run.rows} columns={run.columns} />
            <div className="mt-2 flex items-center gap-2 text-[11px] text-muted"><CheckBadge status="nobrief" /> Pinned SQL tiles are marked as outside the Brief.</div>
          </Card>
        )}
      </div>

      <Card title="Tables you can read">
        <div className="space-y-3 text-xs">
          <div>
            <div className="font-mono font-medium">{pack.viewName}</div>
            <p className="text-[11px] text-muted">{derived.length ? 'The file plus columns the Brief computes:' : 'The file, as the Brief shapes it.'}</p>
            <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-accent">{derived.map((c) => <li key={c.name} title={c.meaning}>{c.name}</li>)}</ul>
          </div>
          <div>
            <div className="font-mono font-medium">{RAW_TABLE}</div>
            <p className="text-[11px] text-muted">The file as loaded. Never changed.</p>
            <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-ink-2">{profile?.columns.map((c) => <li key={c.name}>{c.name} <span className="text-muted">{c.type.toLowerCase()}</span></li>)}</ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
