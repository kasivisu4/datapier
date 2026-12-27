// What stands between a draft and its readers besides the checks: its flags. The rules are in core/flags.ts, and the stores hold everyone to them.
import { create } from 'zustand';
import { blocking, type Flag, type FoundFlag } from '../core/flags';
import { useWorkspace } from './person';
import { draftNow } from './products';
import { useApp, type OpenProduct } from './store';
import { asked, stores } from './workspace';

const saidOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- Flags ----------

/** The flags of the product that is open. A reader has only the questions they sent. */
export const useFlagList = create<{ of: OpenProduct | null; flags: Flag[]; loaded: boolean; problem: string }>(() => ({ of: null, flags: [], loaded: false, problem: '' }));
/** Another workspace's public product has none that this person may see. */
const ours = (p: OpenProduct | null) => !!p && (p.kind === 'draft' || p.at.workspaceId === useWorkspace.getState().current?.id);

export async function loadFlags() {
  const { product } = useApp.getState();
  if (!product || !ours(product)) return void useFlagList.setState({ of: product, flags: [], loaded: true, problem: '' });
  const same = useFlagList.getState().of?.at.productId === product.at.productId;
  useFlagList.setState({ of: product, ...(same ? {} : { flags: [], loaded: false }), problem: '' });
  const got = await stores().metadata.listFlags(product.at.productId).then((flags) => ({ flags, loaded: true }), (e: unknown) => ({ problem: saidOf(e) }));
  // Another one may be open by now.
  if (useFlagList.getState().of === product) useFlagList.setState(got);
}
useApp.subscribe?.((s, was) => { if (s.product !== was.product) { void loadFlags(); } });

const flagIn = (id: string) => { const f = useFlagList.getState().flags.find((x) => x.id === id); if (!f) throw new Error("This flag isn't in what is open."); return f; };

/** `suggest`: a model or an agent does it, which never blocks anything. */
export async function raiseFlag(flag: FoundFlag, suggest = false) {
  const at = draftNow();
  await stores().metadata.raiseFlag(suggest ? { ...asked(), by: 'agent' } : asked(), at, { ...flag, source: suggest ? 'ai' : 'person' });
  await loadFlags();
}
export async function resolveFlag(id: string, note?: string) { flagIn(id); await stores().metadata.resolveFlag(asked(), id, note); await loadFlags(); }
export async function overrideFlag(id: string, note: string) { flagIn(id); await stores().metadata.overrideFlag(asked(), id, note); await loadFlags(); }

/** What keeps the open draft from being published now. */
export const blockersOf = (flags: Flag[], product: OpenProduct | null) => (product?.kind === 'draft' ? blocking(flags, product.at.version) : []);
