import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { CheckStatus, FieldStatus } from '../core/types';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Button({ variant = 'default', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md' }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap',
        size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
        variant === 'primary' && 'bg-accent text-white hover:bg-[#1f66bd]',
        variant === 'default' && 'border border-line bg-panel hover:bg-[#f4f3ef] text-ink',
        variant === 'ghost' && 'text-ink-2 hover:bg-[#f0efea]',
        variant === 'danger' && 'border border-bad/30 text-bad hover:bg-bad-soft',
        className,
      )}
    />
  );
}

export function Card({ title, right, children, className, tone }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; tone?: 'dashed' }) {
  return (
    <section className={cx('rounded-lg bg-panel border', tone === 'dashed' ? 'border-dashed border-[#c9c6bd]' : 'border-line', className)}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
          <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
          <div className="flex items-center gap-1.5">{right}</div>
        </header>
      )}
      <div className="px-4 pb-4 pt-1">{children}</div>
    </section>
  );
}

const STATUS: Record<FieldStatus, { label: string; cls: string; icon: string }> = {
  open: { label: 'Open', cls: 'bg-[#f0efea] text-ink-2', icon: '○' },
  assumed: { label: 'Assumed', cls: 'bg-warn-soft text-warn', icon: '◐' },
  confirmed: { label: 'Confirmed', cls: 'bg-good-soft text-good', icon: '●' },
};

export function StatusBadge({ status }: { status: FieldStatus }) {
  const s = STATUS[status];
  return <span className={cx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium', s.cls)}><span aria-hidden>{s.icon}</span>{s.label}</span>;
}

const CHECK: Record<CheckStatus | 'nobrief', { label: string; cls: string; icon: string }> = {
  unchecked: { label: 'Unchecked', cls: 'bg-[#f0efea] text-ink-2', icon: '…' },
  passed: { label: 'Passed', cls: 'bg-good-soft text-good', icon: '✓' },
  failed: { label: 'Failed', cls: 'bg-bad-soft text-bad', icon: '✕' },
  nobrief: { label: 'Outside the Brief', cls: 'bg-[#efeaf8] text-[#6a4fb0]', icon: '◇' },
};

export function CheckBadge({ status }: { status: CheckStatus | 'nobrief' }) {
  const s = CHECK[status];
  return <span className={cx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium', s.cls)}><span aria-hidden>{s.icon}</span>{s.label}</span>;
}

export function Tag({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'accent' }) {
  return (
    <span className={cx('inline-flex items-center rounded px-1.5 py-0.5 text-[11px]', tone === 'muted' && 'bg-[#f0efea] text-ink-2', tone === 'warn' && 'bg-warn-soft text-warn', tone === 'accent' && 'bg-accent-soft text-accent')}>
      {children}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line bg-[#f4f3ef] p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          onClick={() => onChange(o.id)}
          className={cx('h-6 rounded px-2.5 text-xs font-medium cursor-pointer', value === o.id ? 'bg-panel text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
