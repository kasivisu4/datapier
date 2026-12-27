// Who is speaking: a person has a round avatar, and the assistant has DataPier's own mark, never a face.
import { useAccount } from '../app/person';
import { avatarColor, initials } from '../core/people';

/** 28 in chat, 24 in lists, 18 in a trust line. Without an account it is a plain gray "You". */
export function Avatar({ person, size = 28, presence }: { person: { id: string; name: string } | null; size?: 18 | 24 | 28; /** Online: a solid ink dot when active, a hollow one when away. Not green, which means Verified. */ presence?: 'active' | 'away' }) {
  const [background, color] = person ? avatarColor(person.id) : ['var(--color-line)', 'var(--color-ink)'];
  const name = person?.name ?? 'You', says = presence ? `${name}, ${presence === 'active' ? 'online' : 'away'}` : name;
  return (
    <span role="img" aria-label={says} title={says} className="relative inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold" style={{ width: size, height: size, background, color, fontSize: size === 18 ? 8 : 11 }}>
      {person ? initials(person.name) : 'You'}
      {presence && <span aria-hidden data-presence={presence} className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-panel ${presence === 'active' ? 'bg-ink' : 'border border-ink bg-panel'}`} />}
    </span>
  );
}

export function MyAvatar({ size }: { size?: 18 | 24 | 28 }) {
  return <Avatar person={useAccount((s) => s.user)} size={size} />;
}

/** DataPier's one line about itself. index.html has it too, as the page's description. */
export const TAGLINE = 'Where data teams and decision-makers meet';

/**
 * DataPier's mark: a pier running out to the horizon. Beside an answer it says the assistant wrote it.
 * The gaps between its planks are holes, so it works on any background. public/favicon.svg and the docs' logo.svg are
 * the same shapes on a dark tile.
 */
export function Mark({ size, label }: { size: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <path d="M3 9Q16 3 29 9V11Q16 5 3 11Z" fill="var(--color-brand)" />
      <path fillRule="evenodd" d="M13 13H19L26 30H6ZM11.6 17H20.4L20.8 18H11.2ZM10.2 21H21.8L22.2 22H9.8ZM8.8 25H23.2L23.6 26H8.4Z" fill="var(--color-brand-ink)" />
    </svg>
  );
}

/** The name as it is always written: "Data" in ink, "Pier" in indigo. Read out as one word. */
export const Wordmark = () => (
  <span role="img" aria-label="DataPier" className="font-semibold tracking-[-0.03em] text-brand-ink">Data<span className="text-brand">Pier</span></span>
);
