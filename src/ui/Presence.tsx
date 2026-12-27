// Who else is here: a dot on the avatar of someone online, and who is viewing the published Data Product that is open.
// Only the workspace's members see either, and neither is recorded.
import { usePresence } from '../app/discussion';
import { Avatar } from './People';

/** The dot for a person: none when they aren't online. */
export function useDot() {
  const online = usePresence((s) => s.online);
  return (userId: string) => { const p = online.find((x) => x.userId === userId); return p && (p.away ? 'away' as const : 'active' as const); };
}

const SHOWN = 4;
/** In the header of a published Data Product, quietly: never on the trust line. */
export function ViewingNow() {
  const people = usePresence((s) => s.viewing);
  if (!people.length) return null;
  const more = people.length - SHOWN;
  return (
    <span data-viewing role="group" aria-label={`Viewing now: ${people.map((p) => p.name).join(', ')}`} title="Viewing now. Only your workspace sees this, and it isn't recorded" className="flex shrink-0 items-center gap-1.5 max-md:hidden">
      {people.slice(0, SHOWN).map((p) => <Avatar key={p.userId} person={{ id: p.userId, name: p.name }} size={18} presence={p.away ? 'away' : 'active'} />)}
      {more > 0 && <span className="text-[11px] text-muted">+{more}</span>}
    </span>
  );
}
