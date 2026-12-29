// One line for a part of a page that is looked at when it is needed: what it is, and how it stands now. The rest is a click away, and never folded a second time.
import { useState, type ReactNode } from 'react';
import { cx } from './primitives';

type Tone = 'bad' | 'warn' | 'good';
/** `says`: how it stands, live. `at`: open it by itself while it needs a look, until the person folds or opens it. `open` and `onOpen`: when something else decides it too. */
export function Fold({ label, says, tone, at = false, open: held, onOpen, id, className, children }: { label: string; says?: ReactNode; tone?: Tone; at?: boolean; open?: boolean; onOpen?: (open: boolean) => void; id?: string; className?: string; children: ReactNode }) {
  const [own, setOwn] = useState<boolean | null>(null), open = held ?? own ?? at;
  return (
    <section aria-label={label} id={id} data-fold={open ? 'open' : 'folded'} className={cx('border-b border-line', className)}>
      <button type="button" aria-expanded={open} aria-label={label} onClick={() => (onOpen ? onOpen(!open) : setOwn(!open))} className="flex min-h-10 w-full cursor-pointer items-center gap-2 text-left text-[13px] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select">
        <span aria-hidden className={cx('text-[11px] text-muted transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')}>▸</span>
        <span className="font-medium text-ink">{label}</span>
        {says && <span data-says className={cx('min-w-0 truncate text-[12px] tabular-nums', tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-muted')}><span aria-hidden>· </span>{tone === 'good' && <span className="text-good">✓ </span>}{says}</span>}
      </button>
      {open && <div className="pb-4 pt-1">{children}</div>}
    </section>
  );
}
