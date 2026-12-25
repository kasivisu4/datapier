// Simple Markdown drawn as React elements, for text blocks, notes and answers. Never HTML from the text itself.
import { markdown, type Inline } from '../core/markdown';
import { cx } from './primitives';

const Inlines = ({ of }: { of: Inline[] }) => of.map((x, i) =>
  x.kind === 'bold' ? <b key={i} className="font-semibold">{x.text}</b>
    : x.kind === 'italic' ? <i key={i}>{x.text}</i>
      : x.kind === 'code' ? <code key={i} className="rounded bg-wash px-1 font-mono text-[0.9em]">{x.text}</code>
        : x.kind === 'link' ? <a key={i} href={x.href} target="_blank" rel="noreferrer" className="underline decoration-edge underline-offset-2 hover:decoration-ink">{x.text}</a>
          : <span key={i}>{x.text}</span>);

/** `onTick` makes tick boxes work: it hears which one, counted from the top. */
export function Words({ text, className, onTick }: { text: string; className?: string; onTick?: (n: number) => void }) {
  let box = -1;
  return (
    <div className={cx('space-y-2 break-words', className)}>
      {markdown(text).map((b, i) => {
        if (b.kind === 'heading') return <p key={i} className="font-semibold"><Inlines of={b.text} /></p>;
        if (b.kind === 'paragraph') return <p key={i}><Inlines of={b.text} /></p>;
        const List = b.ordered ? 'ol' : 'ul';
        return (
          <List key={i} className={cx('space-y-0.5', b.ordered ? 'list-decimal pl-5' : b.items.every((x) => x.done !== undefined) ? '' : 'list-disc pl-5')}>
            {b.items.map((x, j) => {
              if (x.done === undefined) return <li key={j}><Inlines of={x.text} /></li>;
              const n = ++box;
              return (
                <li key={j} className="list-none">
                  <label className={cx('flex items-start gap-2', onTick && 'cursor-pointer', x.done && 'text-muted line-through')}>
                    <input type="checkbox" checked={x.done} disabled={!onTick} onChange={() => onTick?.(n)} className="mt-1 accent-[var(--color-ink)]" />
                    <span><Inlines of={x.text} /></span>
                  </label>
                </li>
              );
            })}
          </List>
        );
      })}
    </div>
  );
}
