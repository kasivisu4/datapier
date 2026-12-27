// The bell: mentions, replies, drafts promoted to Build and new versions. It updates by itself (app/live.ts).
import { useState } from 'react';
import { useNotices } from '../app/discussion';
import type { Notice } from '../core/discussion';
import { run } from '../tools';
import { Icon } from './icons';
import { Avatar } from './People';
import { cx, useDismiss } from './primitives';
import { link } from './startStyle';

/** @guide products 54 The bell
 * [[Notifications]], in the menu, shows how many you haven't read: when someone mentions you, replies in a thread you are in, promotes a draft you can check, or publishes a version. It updates without a reload. Click one to go to the thread or version, or mark them all as read.
 */

const says = (n: Notice) => ({
  mention: `mentioned you on ${n.productTitle}`,
  reply: `replied on ${n.productTitle}`,
  promoted: `promoted ${n.productTitle} to Build, as a draft of v${n.version}`,
  published: `published ${n.productTitle} v${n.version}`,
})[n.kind];

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function Bell({ wide, item, onGo }: { wide: boolean; item: string; onGo: () => void }) {
  const { unread, items, problem } = useNotices();
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null), [error, setError] = useState('');
  const close = () => { setAt(null); setError(''); };
  const box = useDismiss<HTMLDivElement>(!!at, close);
  // Fixed, so that the menu's own scrolling doesn't cut it off.
  const toggle = (e: React.MouseEvent) => {
    if (at) return close();
    const r = e.currentTarget.getBoundingClientRect();
    setAt({ left: Math.min(r.right + 8, window.innerWidth - 336), bottom: Math.max(8, window.innerHeight - r.bottom) });
  };
  const open = (n: Notice) => void run('notification.open', { notification: n.id }).then((r) => { if (r.ok) { close(); onGo(); } else setError(r.error); });
  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <div ref={box}>
      <button className={cx(item, 'relative')} aria-label={label} aria-expanded={!!at} title={label} onClick={toggle}>
        <Icon name="bell" />{wide && 'Notifications'}
        {unread > 0 && <span data-unread className={cx('flex h-4 min-w-4 items-center justify-center rounded-full bg-ink px-1 text-[10px] font-semibold tabular-nums text-on-ink', wide ? 'ml-auto' : 'absolute right-1 top-0.5')}>{unread > 99 ? '99+' : unread}</span>}
      </button>
      {at && (
        <div role="dialog" aria-label="Notifications" style={at} className="menu fixed z-50 flex max-h-[min(28rem,80vh)] w-80 flex-col p-1">
          <div className="flex shrink-0 items-center gap-2 px-2 py-1">
            <h2 className="flex-1 text-[13px] font-semibold">Notifications</h2>
            {unread > 0 && <button className={cx(link, 'h-6! text-[12px]!')} onClick={() => void run('notification.markRead', {})}>Mark all read</button>}
          </div>
          {(problem || error) && <p role="alert" className="px-2 pb-1 text-[12px] text-bad">{error || `They can't be read. ${problem}`}</p>}
          {!items.length && !problem && <p className="px-2 pb-2 text-[13px] text-muted">Nothing yet. Mentions, replies, drafts and new versions show here.</p>}
          <ul className="min-h-0 overflow-y-auto">
            {items.map((n) => (
              <li key={n.id} data-notice={n.kind} data-read={n.read} className="flex items-start gap-1">
                <button className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-wash" onClick={() => open(n)}>
                  <Avatar person={{ id: n.by.userId, name: n.by.name }} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-[13px] leading-5', n.read ? 'text-muted' : 'text-ink')}><b className="font-medium">{n.by.name}</b> {says(n)}</span>
                    {n.text && <span className="block truncate text-[12px] text-muted">{n.text}</span>}
                    <span className="block text-[11px] text-muted">{when(n.at)}</span>
                  </span>
                </button>
                {!n.read && <button className="mt-1.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-wash hover:text-ink" aria-label="Mark as read" title="Mark as read" onClick={() => void run('notification.markRead', { notification: n.id })}><span aria-hidden className="h-2 w-2 rounded-full bg-ink" /></button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
