// The prompt bar at the bottom of the canvas. Replies to the latest prompt pop up above it; the whole
// conversation opens on demand. Clicking a chart aims the bar at that chart.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePack, useApp, useTiles } from '../app/store';
import { prompt } from '../app/prompt';
import { run } from '../tools';
import type { QuestionMode } from '../core/types';
import { ChatItemView } from './Chat';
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
  const targetTitle = target ? target.view.title || titles.get(target.id) || 'this chart' : null;
  const questions = useMemo(() => pack.suggestedQuestions(brief), [pack, brief]);

  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // The current exchange: everything after the last thing you typed.
  const lastUser = chat.findLastIndex((c) => c.kind === 'user');
  const current = lastUser >= 0 ? chat.slice(lastUser + 1) : [];
  const busy = current.some((c) => c.kind === 'run' && c.status === 'running');
  const waiting = current.some((c) => (c.kind === 'run' && c.status === 'proposed') || (c.kind === 'choice' && !c.chosen));
  // With the conversation open, replies show there instead of over the canvas.
  const showReplies = current.length > 0 && (hiddenFor !== chat[lastUser]?.id || busy || waiting) && !historyOpen;
  const showIdeas = focused && !text && !busy;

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
          <div className={cx('relative mb-2 max-h-[45vh] space-y-2 overflow-y-auto rounded-xl border border-line bg-[#fbfaf7]/95 p-2 shadow-lg backdrop-blur', !busy && !waiting && 'pr-7')}>
            {!busy && !waiting && (
              <button className="absolute right-2 top-1.5 z-10 cursor-pointer px-1 text-xs text-muted hover:text-ink" aria-label="Hide reply" onClick={() => setHiddenFor(chat[lastUser].id)}>✕</button>
            )}
            {current.map((c) => <ChatItemView key={c.id} item={c} compact />)}
          </div>
        )}
        {showIdeas && (
          <div className="mb-2 rounded-xl border border-line bg-panel p-2 shadow-lg">
            <p className="px-1 pb-1 text-[11px] text-muted">{targetTitle ? `Try on "${targetTitle}"` : 'Ask a question'}</p>
            <div className="flex flex-wrap gap-1.5">
              {(targetTitle ? EXAMPLES : questions).map((q) => (
                <button key={q} onMouseDown={(e) => e.preventDefault()} onClick={() => send(q)} className="cursor-pointer rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:border-[#c9c6bd] hover:text-ink">{q}</button>
              ))}
            </div>
          </div>
        )}
        <form
          onSubmit={(e) => { e.preventDefault(); send(text); }}
          className="flex items-center gap-1.5 rounded-xl border border-line bg-panel px-2 py-1.5 shadow-[0_4px_16px_rgba(0,0,0,0.06)] focus-within:border-[#c9c6bd]"
        >
          <select
            value={mode} aria-label="Question mode" title={MODES.find((m) => m.id === mode)?.title}
            onChange={(e) => void run('questions.setMode', { mode: e.target.value as QuestionMode })}
            className="h-7 cursor-pointer rounded-md bg-[#f4f3ef] px-1.5 text-[11px] text-ink-2 outline-none"
          >
            {MODES.map((m) => <option key={m.id} value={m.id} title={m.title}>{m.label}</option>)}
          </select>
          {targetTitle && (
            <span className="flex max-w-[40%] shrink-0 items-center gap-1 rounded-md border border-line bg-[#f6f5f1] px-2 py-1 text-[11px] text-ink">
              <span className="truncate">{targetTitle}</span>
              <button type="button" className="cursor-pointer opacity-70 hover:opacity-100" aria-label="Stop aiming at this chart" onClick={() => useApp.setState({ selectedTile: null })}>✕</button>
            </span>
          )}
          <input
            ref={input} value={text} onChange={(e) => setText(e.target.value)}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            placeholder={targetTitle ? `Change this chart: "top 10", "log scale"…` : llmStatus === 'ok' ? 'Ask a question, or change a chart…  ( / )' : 'Change a chart: "top 10", "log scale"…  ( / )'}
            aria-label="Prompt"
            className="h-8 min-w-0 flex-1 bg-transparent px-1.5 text-[13px] outline-none"
          />
          <button type="submit" disabled={!text.trim() || busy} className="h-7 cursor-pointer rounded-md bg-ink px-3 text-xs font-medium text-white disabled:cursor-default disabled:opacity-30">
            Send
          </button>
          <button
            type="button" title="The whole conversation"
            onClick={() => useApp.setState({ historyOpen: !historyOpen })}
            className={cx('h-7 cursor-pointer rounded-md px-2 text-[11px]', historyOpen ? 'bg-[#efeee9] text-ink' : 'text-ink-2 hover:bg-[#f4f3ef]')}
          >
            History {chat.length > 0 && <span className="tabular-nums text-muted">{chat.filter((c) => c.kind === 'user').length}</span>}
          </button>
        </form>
      </div>
    </div>
  );
}
