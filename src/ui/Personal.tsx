// Which columns may say who someone is, where an engineer looks the data over: a mark beside each, and what was left out.
import { useMemo } from 'react';
import { useApp } from '../app/store';
import { leftOutPersonal, personalIn } from '../core/personal';

const list = (names: string[]) => names.map((n, i) => <span key={n}>{i > 0 && ', '}<code className="font-mono">{n}</code></span>);

/** The columns of the open data that may say who someone is, with why, and the ones left out when it was promoted. */
export function usePersonal() {
  const profile = useApp((s) => s.profile), product = useApp((s) => s.product);
  return useMemo(() => ({
    here: personalIn(profile?.columns ?? [], product?.at.metadata.datasets[0].columns),
    // Null when nothing is known about it: only drafts and versions say, and only to who may read a draft.
    leftOut: product?.at.origin?.leftOut ? leftOutPersonal(product.at.origin.leftOut) : null,
  }), [profile, product]);
}

export const PiiBadge = ({ why }: { why: string }) => <span data-pii-badge title={`May be ${why}, which can say who someone is`} className="ml-1.5 inline-flex rounded bg-warn-soft px-1.5 py-0.5 font-sans text-[11px] font-medium text-warn">PII</span>;

/** @guide checks 20 Personal data
 * [[Schema]] and [[Review]], in Build, mark each column that may say who someone is (**PII**), such as an email address, a phone number or a customer ID. DataPier guesses from the column's name and its values, so look at the others too. None of them becomes the main category or measure by itself. You can still choose one.
 *
 * In a draft or a version, a line there also names the personal columns that were left out when it was promoted.
 */
/** What a person should know before others read this data: which personal columns are in it, and which were kept out. */
export function PersonalNote({ className = '' }: { className?: string }) {
  const { here, leftOut } = usePersonal(), product = useApp((s) => s.product), names = [...here.keys()];
  if (!names.length && !leftOut?.length) return null;
  return (
    <div data-personal className={`space-y-1 text-[12px] ${className}`}>
      {names.length > 0 && <p data-pii-here className="text-warn">⚠ {names.length === 1 ? '1 column' : `${names.length} columns`} may say who someone is: {list(names)}. {product ? 'Everyone who can read this Data Product can read them.' : 'They start unticked when you promote.'}</p>}
      {!!leftOut?.length && <p data-pii-left-out className="text-ink-2"><span aria-hidden className="text-good">✓</span> Personal columns left out when this was promoted: {list(leftOut.map((c) => c.name))}.</p>}
    </div>
  );
}
