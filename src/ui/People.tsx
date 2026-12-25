// Who is speaking: a person has a round avatar, and the assistant has DataPier's own mark, never a face.
import { useAccount } from '../app/cloud';
import { avatarColor, initials } from '../core/people';

/** 28 in chat, 24 in lists, 18 in a trust line. Without an account it is a plain gray "You". */
export function Avatar({ person, size = 28 }: { person: { id: string; name: string } | null; size?: 18 | 24 | 28 }) {
  const [background, color] = person ? avatarColor(person.id) : ['var(--color-line)', 'var(--color-ink)'];
  const name = person?.name ?? 'You';
  return (
    <span role="img" aria-label={name} title={name} className="inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold" style={{ width: size, height: size, background, color, fontSize: size === 18 ? 8 : 11 }}>
      {person ? initials(person.name) : 'You'}
    </span>
  );
}

export function MyAvatar({ size }: { size?: 18 | 24 | 28 }) {
  return <Avatar person={useAccount((s) => s.user)} size={size} />;
}

/** DataPier's mark. Beside an answer it says the assistant wrote it. */
export function Mark({ size, label }: { size: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <rect x="2" y="2" width="20" height="20" rx="5" fill="var(--color-ink)" />
      <path d="M6 16h12M8 16V9M12 16V6.5M16 16v-4.5" stroke="var(--color-on-ink)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
