// The start page's controls.
// Two kinds: one filled ink button per step, and links for everything else. Both are ink; only focus is blue.
import type { ReactNode } from 'react';

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select';
/** The one filled action of a step. */
export const primary = `inline-flex h-8 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium bg-button text-on-ink hover:bg-button-hover disabled:cursor-not-allowed disabled:opacity-40 ${focus}`;
/** Every other action: ink text, underlined under the pointer. */
export const link = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-[13px] font-medium text-accent hover:text-accent-hover hover:underline hover:underline-offset-[3px] disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40 ${focus}`;
/** Cancel, Close, Back. */
export const linkMuted = `inline-flex h-8 shrink-0 cursor-pointer items-center whitespace-nowrap text-[13px] font-medium text-muted hover:text-ink hover:underline hover:underline-offset-[3px] ${focus}`;
/** A text box. */
export const field = 'h-8 w-full rounded-md border border-edge bg-transparent px-2.5 text-[13px] text-ink placeholder:text-hint focus:border-select focus:outline-none focus:shadow-[0_0_0_2px_var(--color-accent-ring)]';
/** A field's name, above it. */
export const fieldLabel = 'mb-1.5 block text-[13px] font-medium text-ink';

export const external = (
  <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 2.5H2.75a.75.75 0 0 0-.75.75v6c0 .41.34.75.75.75h6c.41 0 .75-.34.75-.75V7M7 2h3v3M10 2 5.5 6.5" />
  </svg>
);

/** `text` with each place `query` appears marked, for search hits. */
export function Marked({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase();
  if (!q) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (let i = text.toLowerCase().indexOf(q); i >= 0; i = text.toLowerCase().indexOf(q, at)) {
    parts.push(text.slice(at, i), <mark key={i}>{text.slice(i, i + q.length)}</mark>);
    at = i + q.length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
