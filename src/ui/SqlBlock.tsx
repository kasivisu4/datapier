// SQL shown for reading and reuse: laid out by clause, keywords marked, with Copy and Open in SQL.
import { useMemo, useState } from 'react';
import { SQL_STAYS, type QuestionSpec } from '../core/questionSpec';
import { formatSql } from '../core/sqlFormat';
import { specYaml } from '../spec/specYaml';
import { roleIn, seesBuild, useWorkspace } from '../app/person';
import { run } from '../tools';
import { cx } from './primitives';

const KEYWORDS = /\b(WITH|SELECT|FROM|WHERE|GROUP BY|HAVING|ORDER BY|LIMIT|OFFSET|JOIN|LEFT JOIN|INNER JOIN|ON|AS|AND|OR|NOT|IN|IS|NULL|DISTINCT|CASE|WHEN|THEN|ELSE|END|DESC|ASC|UNION|ALL|BETWEEN|LIKE|OVER|PARTITION BY|FILTER)\b/gi;
const TOKEN = /('(?:[^']|'')*')|("(?:[^"]|"")*")|(\b\d+(?:\.\d+)?\b)/g;

/** Keywords, strings, quoted names and numbers, each in its own quiet style. */
function highlight(line: string) {
  const out: React.ReactNode[] = [];
  let last = 0;
  const push = (text: string) => {
    let k = 0;
    text.replace(KEYWORDS, (m, _g, i: number) => {
      out.push(text.slice(k, i), <span key={`${out.length}k`} className="font-semibold text-ink">{m}</span>);
      k = i + m.length;
      return m;
    });
    out.push(text.slice(k));
  };
  line.replace(TOKEN, (m, str, ident, num, i: number) => {
    push(line.slice(last, i));
    out.push(<span key={`${out.length}t`} className={str ? 'text-code-text' : ident ? 'text-ink' : 'text-code-word'}>{m}</span>);
    last = i + m.length;
    return m;
  });
  push(line.slice(last));
  return out;
}

/** What an answer was made from: its spec beside the SQL DataPier wrote from it, or the SQL a model wrote. */
export function AnswerSource({ spec, sql, className }: { spec?: QuestionSpec; sql: string; className?: string }) {
  if (!spec) return <div className={className}><SqlBlock sql={sql} />{sql && <p data-stays className="mt-1 text-[11px] text-muted">{SQL_STAYS}</p>}</div>;
  const { mark, x, y, color, filter } = spec.chart;
  const text = specYaml(JSON.parse(JSON.stringify({ mark, x, y, color, filter })) as Record<string, unknown>);
  return (
    <div className={cx('@container', className)}>
      <div className="grid gap-2 @lg:grid-cols-2">
        <div data-answer-spec className="min-w-0 rounded-md border border-line bg-faint">
          <p className="border-b border-line px-2 py-1 text-[10px] font-medium text-muted" title="What was asked. DataPier writes the SQL from it, with the Brief's definitions">Spec</p>
          <pre className="max-h-48 overflow-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-2">{text}</pre>
        </div>
        <SqlBlock sql={sql} className="min-w-0" />
      </div>
    </div>
  );
}

export function SqlBlock({ sql, className }: { sql: string; className?: string }) {
  const text = useMemo(() => formatSql(sql), [sql]);
  const build = useWorkspace((s) => seesBuild(roleIn(s)));
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const open = async () => {
    await run('sql.setText', { sql: text });
    await run('layout.openPanel', { panel: 'sql' });
  };
  return (
    <div className={cx('rounded-md border border-line bg-faint', className)}>
      <div className="flex items-center gap-2 border-b border-line px-2 py-1 text-[10px] text-muted">
        <span className="font-medium uppercase tracking-wide">SQL</span>
        <span className="flex-1" />
        <button className="cursor-pointer hover:text-ink" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
        {build && <button className="cursor-pointer hover:text-ink" onClick={() => void open()} title="Open this query in the SQL explorer to change and run it">Open in SQL</button>}
      </div>
      <pre className="max-h-48 overflow-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-2">
        {text.split('\n').map((line, i) => <div key={i}>{highlight(line)}</div>)}
      </pre>
    </div>
  );
}
