// The prompt bar at the bottom of the canvas. Replies to the latest prompt pop up above it; the whole
// conversation opens on demand. Clicking a chart aims the bar at that chart.
import { useEffect, useMemo, useRef, useState } from 'react';
import { tileSpec, usePack, useApp, useTiles } from '../app/store';
import { prompt } from '../app/prompt';
import { run } from '../tools';
import type { QuestionMode } from '../core/types';
import { ChatItemView } from './Chat';
import { completeMention, mentionAt } from '../core/mentions';
import { cx } from './primitives';

const MODES: { id: QuestionMode; label: string; title: string }[] = [
  { id: 'hybrid', label: 'Hybrid', title: 'Changes to charts apply now; changes to what numbers mean wait for your OK' },
  { id: 'auto', label: 'Auto', title: 'Everything applies now; changes to meaning stay marked as assumptions' },
  { id: 'grill', label: 'Grill', title: 'Every change waits for your OK' },
];

const EXAMPLES = ['top 10', 'log scale', 'rotate labels', 'make it readable'];

export function CommandBar() {
  const chat = useApp((s) => s.chat);
  const mode = useApp((s) => s.mode);
  const selected = useApp((s) => s.selectedTile);
  const llmStatus = useApp((s) => s.llmStatus);
  const historyOpen = useApp((s) => s.historyOpen);
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const tiles = useTiles();
  const titles = useMemo(() => new Map(pack.charts(brief).map((c) => [c.id, c.title])), [pack, brief]);
  const target = selected ? tiles.find((t) => t.id === selected) : undefined;
  const targetTitle = target ? tileSpec(target).title || titles.get(target.id) || 'this chart' : null;
  const questions = useMemo(() => pack.suggestedQuestions(brief), [pack, brief]);

  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const replies = useRef<HTMLDivElement>(null);

  // The current exchange: everything after the last thing you typed, or what AI agents did if you typed nothing.
  const lastUser = chat.findLastIndex((c) => c.kind === 'user');
  const byAgents = chat.findIndex((c) => c.kind === 'run' && c.by);
  const current = lastUser >= 0 ? chat.slice(lastUser + 1) : byAgents >= 0 ? chat.slice(byAgents) : [];
  const lastId = current.at(-1)?.id;
  const busy = current.some((c) => c.kind === 'run' && c.status === 'running');
  const waiting = current.some((c) => (c.kind === 'run' && c.status === 'proposed') || (c.kind === 'choice' && !c.chosen));
  // With the conversation open, replies show there instead of over the canvas.
  const showReplies = current.length > 0 && (hiddenFor !== lastId || busy || waiting) && !historyOpen;
  // @ mentions: the chart being typed at the caret, and the charts it could mean.
  const charts = tiles.filter((t) => t.source.kind === 'brief' || t.source.kind === 'chart' || t.source.kind === 'sql' || t.source.kind === 'answer')
    .map((t) => ({ id: t.id, title: tileSpec(t).title || titles.get(t.id) || t.id }));
  const at = focused && !menuClosed ? mentionAt(text, caret) : null;
  const matches = at ? charts.filter((c) => c.title.toLowerCase().includes(at.query.toLowerCase())).slice(0, 8) : [];
  const complete = (title: string) => {
    if (!at) return;
    const next = completeMention(text, caret, at.start, title);
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => input.current?.setSelectionRange(next.caret, next.caret));
  };
  const showIdeas = focused && !text && !busy;

  // Keep the newest reply in view: an answer card arrives after the message and would sit below the fold.
  useEffect(() => {
    replies.current?.scrollTo({ top: replies.current.scrollHeight });
  }, [lastId, busy]);

  // Esc lets go of the chart the bar is aimed at; "/" jumps to the bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useApp.getState().selectedTile) useApp.setState({ selectedTile: null });
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const send = (t: string) => {
    if (!t.trim()) return;
    void prompt(t.trim(), selected ?? undefined);
    setText('');
    setHiddenFor(null);
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-4 pb-4">
      <div className="pointer-events-auto w-full max-w-3xl">
        {showReplies && !showIdeas && (
          <div ref={replies} className={cx('relative mb-2 max-h-[45vh] space-y-2 overflow-y-auto rounded-xl border border-line bg-[#f8fafc]/95 p-2 shadow-lg backdrop-blur', !busy && !waiting && 'pr-7')}>
            {!busy && !waiting && (
              <button className="absolute right-2 top-1.5 z-10 cursor-pointer px-1 text-xs text-muted hover:text-ink" aria-label="Hide reply" onClick={() => setHiddenFor(lastId ?? null)}>✕</button>
            )}
            {current.map((c) => <ChatItemView key={c.id} item={c} compact />)}
          </div>
        )}
        {matches.length > 0 && (
          <div className="mb-2 rounded-xl border border-line bg-panel p-1 shadow-lg" role="listbox" aria-label="Charts">
            <p className="px-2 pb-1 pt-0.5 text-[11px] text-muted">Charts</p>
            {matches.map((c, i) => (
              <button
                key={c.id} role="option" aria-selected={i === pick % matches.length}
                onMouseDown={(e) => e.preventDefault()} onClick={() => complete(c.title)}
                className={cx('block w-full cursor-pointer rounded-md px-2 py-1 text-left text-[12px]', i === pick % matches.length ? 'bg-[#edf1f5] text-ink' : 'text-ink-2 hover:bg-[#f5f7fa]')}
              >
                {c.title}
              </button>
            ))}
          </div>
        )}
        {showIdeas && (
          <div className="mb-2 rounded-xl border border-line bg-panel p-2 shadow-lg">
            <p className="px-1 pb-1 text-[11px] text-muted">{targetTitle ? `Try on "${targetTitle}"` : 'Ask a question'}</p>
            <div className="flex flex-wrap gap-1.5">
              {(targetTitle ? EXAMPLES : questions).map((q) => (
                <button key={q} onMouseDown={(e) => e.preventDefault()} onClick={() => send(q)} className="cursor-pointer rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:border-[#c3cbd5] hover:text-ink">{q}</button>
              ))}
            </div>
          </div>
        )}
        <form
          onSubmit={(e) => { e.preventDefault(); send(text); }}
          className="flex items-center gap-1.5 rounded-xl border border-line bg-panel px-2 py-1.5 shadow-[0_4px_16px_rgba(0,0,0,0.06)] focus-within:border-[#c3cbd5]"
        >
          <select
            value={mode} aria-label="Question mode" title={MODES.find((m) => m.id === mode)?.title}
            onChange={(e) => void run('questions.setMode', { mode: e.target.value as QuestionMode })}
            className="h-7 cursor-pointer rounded-md bg-[#f1f4f8] px-1.5 text-[11px] text-ink-2 outline-none"
          >
            {MODES.map((m) => <option key={m.id} value={m.id} title={m.title}>{m.label}</option>)}
          </select>
          {targetTitle && (
            <span className="flex max-w-[40%] shrink-0 items-center gap-1 rounded-md border border-line bg-[#f5f7fa] px-2 py-1 text-[11px] text-ink">
              <span className="truncate">{targetTitle}</span>
              <button type="button" className="cursor-pointer opacity-70 hover:opacity-100" aria-label="Stop aiming at this chart" onClick={() => useApp.setState({ selectedTile: null })}>✕</button>
            </span>
          )}
          <input
            ref={input} value={text}
            onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setPick(0); setMenuClosed(false); }}
            onSelect={(e) => setCaret((e.target as HTMLInputElement).selectionStart ?? 0)}
            onKeyDown={(e) => {
              if (!matches.length) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); }
              else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); complete(matches[pick % matches.length].title); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenuClosed(true); }
            }}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            placeholder={targetTitle ? `Change this chart: "top 10", "log scale"…` : llmStatus === 'ok' ? 'Ask a question, or change a chart… type @ to name one' : 'Change a chart: "top 10", "log scale"… type @ to name one'}
            aria-label="Prompt"
            className="h-8 min-w-0 flex-1 bg-transparent px-1.5 text-[13px] outline-none"
          />
          <button type="submit" disabled={!text.trim() || busy} className="h-7 cursor-pointer rounded-md bg-ink px-3 text-xs font-medium text-white disabled:cursor-default disabled:opacity-30">
            Send
          </button>
          <button
            type="button" title="The whole conversation"
            onClick={() => useApp.setState({ historyOpen: !historyOpen })}
            className={cx('h-7 cursor-pointer rounded-md px-2 text-[11px]', historyOpen ? 'bg-[#edf1f5] text-ink' : 'text-ink-2 hover:bg-[#f1f4f8]')}
          >
            History {chat.length > 0 && <span className="tabular-nums text-muted">{chat.filter((c) => c.kind === 'user' || (c.kind === 'run' && c.by)).length}</span>}
          </button>
        </form>
      </div>
    </div>
  );
}
