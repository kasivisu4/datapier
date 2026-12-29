// The prompt box, the same in Brief and over the dashboard: + on the left, a round send button on the right.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { completeMention, mentionAt } from '../core/mentions';
import { loadLink, useApp } from '../app/store';
import { openFiles } from '../app/sources';
import { useConnection } from '../app/connection';
import { Icon } from './icons';
import { cx, useDismiss } from './primitives';

export const focusPrompt = () => document.querySelector<HTMLTextAreaElement>('[data-prompt]')?.focus();

export function PromptBox({ onSend, onStop, busy = false, placeholder, charts = [], start, end, autoFocus, onIdle }: {
  onSend: (text: string) => void;
  /** Stops what is running. Given only while something is: the send button becomes this one. */
  onStop?: () => void;
  busy?: boolean;
  placeholder: string;
  /** Charts that can be named with @. */
  charts?: { id: string; title: string }[];
  /** Beside the text, before and after it. */
  start?: ReactNode; end?: ReactNode;
  autoFocus?: boolean;
  /** Whether it has the cursor and nothing is typed: the moment to offer ideas. */
  onIdle?: (idle: boolean) => void;
}) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [focused, setFocused] = useState(false);
  const [menuClosed, setMenuClosed] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  // As tall as what is typed, up to eight lines.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 184)}px`;
  }, [text]);
  useEffect(() => onIdle?.(focused && !text), [focused, text, onIdle]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const on = document.activeElement as HTMLElement | null;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || on?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(on?.tagName ?? '')) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const at = focused && !menuClosed ? mentionAt(text, caret) : null;
  const matches = at ? charts.filter((c) => c.title.toLowerCase().includes(at.query.toLowerCase())).slice(0, 8) : [];
  const complete = (title: string) => {
    if (!at) return;
    const next = completeMention(text, caret, at.start, title);
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => input.current?.setSelectionRange(next.caret, next.caret));
  };
  const send = () => {
    if (!text.trim() || busy) return;
    onSend(text.trim());
    setText('');
  };

  return (
    <div className="relative">
      {matches.length > 0 && (
        <div className="menu absolute inset-x-0 bottom-full z-20 mb-2 p-1" role="listbox" aria-label="Charts">
          <p className="px-2 pb-1 pt-0.5 text-[12px] text-muted">Charts</p>
          {matches.map((c, i) => (
            <button
              key={c.id} role="option" aria-selected={i === pick % matches.length}
              onMouseDown={(e) => e.preventDefault()} onClick={() => complete(c.title)}
              className={cx('block w-full cursor-pointer rounded-md px-2 py-1 text-left text-[13px]', i === pick % matches.length ? 'bg-wash text-ink' : 'text-ink-2 hover:bg-faint')}
            >
              {c.title}
            </button>
          ))}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="prompt-box flex items-end gap-1.5 p-2">
        <PlusMenu />
        {start}
        <textarea
          ref={input} data-prompt rows={1} value={text} autoFocus={autoFocus} aria-label="Prompt" placeholder={placeholder}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setPick(0); setMenuClosed(false); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            // Enter that ends a word being composed (Japanese, Chinese) isn't meant to send.
            if (e.nativeEvent.isComposing) return;
            if (matches.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return; }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); complete(matches[pick % matches.length].title); return; }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenuClosed(true); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
          }}
          className="max-h-46 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[15px] leading-5 outline-none placeholder:truncate placeholder:text-hint"
        />
        {end}
        {onStop ? (
          <button type="button" onClick={onStop} aria-label="Stop" title="Stop" className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-ink text-on-ink">
            <span aria-hidden className="h-2.5 w-2.5 rounded-[2px] bg-current" />
          </button>
        ) : <button type="submit" disabled={!text.trim() || busy} aria-label="Send" title="Send (Enter)" className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-ink text-on-ink transition-opacity duration-[120ms] disabled:cursor-default disabled:opacity-30">
          <Icon name="send" />
        </button>}
      </form>
    </div>
  );
}

/** Other data to ask about: a file, a link or ClickHouse. Each replaces what is open, and says so first. */
function PlusMenu() {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const close = () => { setOpen(false); setLink(null); };
  const box = useDismiss<HTMLDivElement>(open, close);
  const item = 'flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-wash';
  const openLink = () => {
    if (!link?.trim()) return;
    close();
    // If the link doesn't work, the source picker says why and keeps it, to be corrected.
    useApp.setState({ choosing: true });
    void loadLink(link.trim());
  };
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" aria-label="Open other data" title="Open other data" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition-colors duration-[120ms] hover:bg-wash hover:text-ink">
        <Icon name="plus" />
      </button>
      <input ref={picker} type="file" multiple accept={ACCEPTED_FILES} aria-label="Other data file" className="sr-only" tabIndex={-1} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; close(); if (files.length) openFiles(files); }} />
      {open && (
        <div className="menu absolute bottom-10 left-0 z-30 w-72 p-1.5">
          <p className="px-2 pb-1 pt-0.5 text-[12px] text-muted">Open other data. One file replaces what is open; several go beside it.</p>
          <button type="button" className={item} onClick={() => picker.current?.click()}><Icon name="file" />Add files</button>
          {link === null ? <button type="button" className={item} onClick={() => setLink('')}><Icon name="link" />Link</button> : (
            <div className="flex items-center gap-1.5 px-2 py-1">
              <input autoFocus aria-label="Link to other data" value={link} placeholder="https://…" onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openLink(); } }} className="h-8 min-w-0 flex-1 rounded-md border border-edge bg-transparent px-2 text-[13px]" />
              <button type="button" disabled={!link.trim()} onClick={openLink} className="h-8 cursor-pointer rounded-md px-2 text-[13px] font-medium hover:bg-wash disabled:cursor-default disabled:opacity-40">Open</button>
            </div>
          )}
          <button type="button" className={item} onClick={() => { close(); useApp.setState({ choosing: true }); useConnection.setState({ step: useConnection.getState().status === 'ok' ? 'explore' : 'connect', failed: '' }); }}><Icon name="server" />ClickHouse</button>
        </div>
      )}
    </div>
  );
}
