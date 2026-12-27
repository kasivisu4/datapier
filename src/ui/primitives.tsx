import { useEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { CheckStatus, FieldStatus } from '../core/types';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Closes a menu on a click outside it or Esc. Esc then does only that: what is under the menu stays open. */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const box = useRef<T>(null);
  const now = useRef(close);
  now.current = close;
  useEffect(() => {
    if (!open) return;
    const press = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) now.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); now.current(); } };
    document.addEventListener('mousedown', press);
    window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', press); window.removeEventListener('keydown', key, true); };
  }, [open]);
  return box;
}

/** How far left a menu opened from `opener`'s left edge has to move so its right edge stays in the window: 0 or less, in px. */
export const keptIn = (opener: Element, width: number) => Math.min(0, window.innerWidth - 16 - width - opener.getBoundingClientRect().left);

export function Button({ variant = 'default', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md' }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap',
        size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
        variant === 'primary' && 'bg-accent text-on-ink hover:opacity-85',
        variant === 'default' && 'border border-line bg-panel hover:bg-wash text-ink',
        variant === 'ghost' && 'text-ink-2 hover:bg-wash',
        variant === 'danger' && 'border border-bad/30 text-bad hover:bg-bad-soft',
        className,
      )}
    />
  );
}

/** A card on the dashboard: which Tile it is, its place in the grid, what a press on its header starts (a drag), and the edges to pull. Without those two it stays where it is. */
export interface CardTile { id: string; place?: CSSProperties; grab?: (e: PointerEvent) => void; edges?: ReactNode; /** The least height of its header, so the plots beside each other start level. */ head?: number; /** It fills the window (ui/fullView.ts). */ full?: boolean }

/**
 * A card. On the dashboard its header has the title, `info` beside it and the one-line `takeaway` under it; `actions`
 * float on its top edge while the pointer or the keyboard is on the card, so they take no room.
 */
export function Card({ title, right, children, className, tone, tile, info, takeaway, actions }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; tone?: 'dashed'; tile?: CardTile; info?: ReactNode; takeaway?: ReactNode; actions?: ReactNode }) {
  return (
    <section data-tile={tile?.id} data-full={tile?.full ? '' : undefined} role={tile?.full ? 'dialog' : undefined} aria-modal={tile?.full || undefined} style={tile?.place} className={cx(tile && 'group/card relative min-w-0', 'card', tone === 'dashed' && 'border-dashed! border-edge!', className)}>
      {(title || right) && (
        // On the dashboard, as Brief sets it: room above the title, and the same 16px on each side, which CARD_INSET counts.
        <header style={tile?.head ? { minHeight: tile.head } : undefined} className={cx('flex items-start justify-between gap-2 px-4', tile ? 'pt-[18px]' : 'pt-3 pb-1')}>
          {tile ? (
            <div className={cx('relative min-w-0 max-w-full shrink-0 grow', tile.grab && 'cursor-grab')} onPointerDown={tile.grab} title={tile.grab && 'Drag to move this chart'}>
              {tile.grab && <span data-grip aria-hidden className="grip absolute -left-3 top-0 flex h-6 w-3 touch-none items-center justify-center text-hint">
                <svg width="6" height="12" fill="currentColor">{[1, 5, 9].flatMap((y) => [0, 4].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="2" height="2" rx="1" />))}</svg>
              </span>}
              <div className="min-w-0 pt-0.5">
                <div className="flex items-start gap-1">
                  <h3 className="line-clamp-2 min-w-0 text-[16px] font-semibold leading-6 text-ink">{title}</h3>
                  {info}
                </div>
                {takeaway}
              </div>
            </div>
          ) : <h3 className="text-[13px] font-semibold text-ink">{title}</h3>}
          {/* What a card says about itself besides its title waits for the pointer or the keyboard, so a card at rest is calm. */}
          <div className={cx('flex min-h-6 items-center justify-end gap-1.5', tile ? 'calm min-w-0' : 'shrink-0')}>{right}</div>
        </header>
      )}
      {actions && <div className="quiet">{actions}</div>}
      <div className={cx('px-4', tile ? 'pb-[18px] pt-2' : 'pb-3 pt-1')} data-body>{children}</div>
      {tile?.edges}
    </section>
  );
}

const STATUS: Record<FieldStatus, { label: string; cls: string; icon: string }> = {
  open: { label: 'Open', cls: 'bg-wash text-ink-2', icon: '○' },
  assumed: { label: 'Assumed', cls: 'bg-warn-soft text-warn', icon: '◐' },
  confirmed: { label: 'Confirmed', cls: 'bg-good-soft text-good', icon: '●' },
};

export function StatusBadge({ status }: { status: FieldStatus }) {
  const s = STATUS[status];
  return <span className={cx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium', s.cls)}><span aria-hidden>{s.icon}</span>{s.label}</span>;
}

const CHECK: Record<CheckStatus | 'nobrief', { label: string; cls: string; icon: string }> = {
  unchecked: { label: 'Unchecked', cls: 'bg-wash text-ink-2', icon: '…' },
  passed: { label: 'Passed', cls: 'bg-good-soft text-good', icon: '✓' },
  warning: { label: 'Look at it', cls: 'bg-warn-soft text-warn', icon: '!' },
  failed: { label: 'Failed', cls: 'bg-bad-soft text-bad', icon: '✕' },
  nobrief: { label: 'Outside the Brief', cls: 'bg-wash text-ink-2', icon: '◇' },
};

export function CheckBadge({ status }: { status: CheckStatus | 'nobrief' }) {
  const s = CHECK[status];
  return <span className={cx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium', s.cls)}><span aria-hidden>{s.icon}</span>{s.label}</span>;
}

export function Tag({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'accent' }) {
  return (
    <span className={cx('inline-flex items-center rounded px-1.5 py-0.5 text-[11px]', tone === 'muted' && 'bg-wash text-ink-2', tone === 'warn' && 'bg-warn-soft text-warn', tone === 'accent' && 'bg-accent-soft text-accent')}>
      {children}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line bg-wash p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          onClick={() => onChange(o.id)}
          className={cx('h-6 whitespace-nowrap rounded px-2.5 text-xs font-medium cursor-pointer', value === o.id ? 'bg-panel text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
