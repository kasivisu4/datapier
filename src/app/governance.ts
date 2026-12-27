// What stands between a draft and its readers besides the checks: its flags, what readers ask and are answered, what is new
// since someone last read it, and the packet for an audit. The rules are in core/flags.ts, and the stores hold everyone to them.
import { create } from 'zustand';
import { optionLabel } from '../core/brief';
import { blocking, MAX_FLAG_TITLE, type Flag, type FoundFlag } from '../core/flags';
import { packetHtml, packetName, packetOf, type Packet } from '../core/packet';
import { questionFields, type QuestionSpec } from '../core/questionSpec';
import { changesSince, type Since } from '../core/reviewArtifact';
import type { Tile } from '../core/layout';
import { iMay, useAccount, useWorkspace } from './person';
import { chartTitle, draftNow, loadProducts } from './products';
import { addChat, newId, openAnswers, showAnswer, useApp, type OpenProduct } from './store';
import { asked, loadWorkspaces, stores } from './workspace';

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
useApp.subscribe?.((s, was) => { if (s.product !== was.product) { void loadFlags(); void lookSince(); } });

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

// ---------- Readers' questions ----------

/** Sends what a reader typed in Brief to the Engineers of the version they are reading. */
export async function sendQuestion(question: string) {
  const { product } = useApp.getState();
  if (product?.kind !== 'published' || !ours(product)) throw new Error("Open a published version of your workspace first.");
  const text = question.trim();
  if (text.length > MAX_FLAG_TITLE) throw new Error(`A question can be ${MAX_FLAG_TITLE.toLocaleString('en-US')} characters long.`);
  await stores().metadata.sendQuestion(asked(), product.at.productId, product.at.version, text);
  await loadFlags();
}

/** The questions on screen that can go with an answer: the ones kept with the product, and what was asked here and worked out from a spec. */
export function answersToGive(): { id: string; spec: QuestionSpec }[] {
  const s = useApp.getState();
  const kept = s.reviewed.map((q) => ({ id: q.id, spec: questionFields(q) }));
  return [...kept, ...Object.values(s.answers).filter((a) => a.status === 'done' && a.spec && !a.keptAs && !a.forecast && !kept.some((k) => k.id === a.id)).map((a) => ({ id: a.id, spec: questionFields(a.spec!) }))];
}
/** `answer`: which of `answersToGive` shows it. Only how it is worked out is kept, never its result. */
export async function answerQuestion(id: string, text: string, answer?: string) {
  flagIn(id);
  const spec = answer ? answersToGive().find((a) => a.id === answer)?.spec : undefined;
  if (answer && !spec) throw new Error("This answer isn't on screen any more.");
  await stores().metadata.answerQuestion(asked(), id, { text, ...(spec ? { question: spec } : {}) });
  await Promise.all([loadFlags(), loadProducts()]);
}
/** Works an engineer's answer out on the version that is open. */
export async function showReply(id: string) {
  const q = flagIn(id).reply?.question;
  if (!q) throw new Error('This answer has no chart.');
  addChat({ kind: 'user', id: newId(), text: flagIn(id).title }, 'brief');
  openAnswers(true);
  await showAnswer(q.question, q.title, q.explanation, { spec: q.chart }, { talk: 'brief' });
}

// ---------- Since your last visit ----------

/** What is new to this person in the version that is open. `since` is null when the version they saw can't be read any more. */
export const useSince = create<{ of: OpenProduct | null; seen: number; since: Since | null }>(() => ({ of: null, seen: 0, since: null }));
async function lookSince() {
  const { product } = useApp.getState();
  useSince.setState({ of: null, seen: 0, since: null });
  if (product?.kind !== 'published' || !ours(product)) return;
  const { at } = product, { metadata } = stores();
  try {
    const seen = await metadata.lastSeen(at.productId);
    // The first visit has nothing to compare with.
    if (seen === null) return await metadata.markSeen(at.productId, at.version);
    if (seen >= at.version) return;
    const last = await metadata.getPublished(at.productId, seen).catch(() => null);
    if (useApp.getState().product !== product) return;
    const { fields } = useApp.getState().history.present.brief;
    const since = last && changesSince({ version: seen, metadata: last.metadata, sha256: last.snapshots[0].sha256 }, { metadata: at.metadata, sha256: at.snapshots[0].sha256, titleOf: (t) => chartTitle(t as Tile), labelOf: (id) => fields[id]?.label ?? id });
    useSince.setState({ of: product, seen, since });
  } catch { /* It is asked again next time. Reading goes on without it. */ }
}
/** They have read what is new. */
export async function markSeen() {
  const { product } = useApp.getState();
  if (product?.kind !== 'published') throw new Error('Open a published version first.');
  await stores().metadata.markSeen(product.at.productId, product.at.version);
  useSince.setState({ of: null, seen: 0, since: null });
}

// ---------- The workspace's rule, and the packet ----------

export async function setFourEyes(on: boolean) {
  const { current } = useWorkspace.getState();
  if (!current) throw new Error('Open a workspace first.');
  await stores().metadata.setFourEyes(asked(), current.id, on);
  await loadWorkspaces();
}

export async function makePacket(): Promise<Packet> {
  const { product, history } = useApp.getState(), { current } = useWorkspace.getState();
  if (!product || !ours(product) || !iMay('draft.read', { own: product.at.author.userId === useAccount.getState().user?.id })) throw new Error('Open a draft or a version of your workspace first.');
  if (product.kind === 'draft' && !product.at.submitted) throw new Error('Submit the draft first: its review is made then.');
  const { at } = product, { metadata } = stores(), submission = product.kind === 'draft' ? product.at.submission : undefined;
  const [{ artifact, sqlSha256, signOff }, flags] = await Promise.all([metadata.getReview(at.productId, at.version), metadata.listFlags(at.productId)]);
  const { fields } = history.present.brief;
  return packetOf({
    product: { id: at.productId, title: product.title }, version: at.version, state: product.kind, workspace: current!.name, fourEyes: !!current!.fourEyes,
    metadata: at.metadata, artifact, sqlSha256, signOff, reviews: at.reviews, flags, at: new Date().toISOString(),
    ...(submission ? { submission } : {}),
    labelOf: (id) => { const f = fields[id], was = at.metadata.brief.find((x) => x.id === id)!; return { label: f?.label ?? id, value: f && f.value === was.value ? optionLabel(f) : was.value! }; },
  });
}
export async function exportPacket(as: 'json' | 'pdf') {
  const packet = await makePacket(), name = packetName(packet);
  if (as === 'json') {
    const url = URL.createObjectURL(new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' })), a = document.createElement('a');
    a.href = url; a.download = `${name}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  // The browser makes the PDF. The page can't run a script, whatever someone wrote in a title.
  const page = document.createElement('iframe'), title = document.title;
  page.setAttribute('sandbox', 'allow-same-origin allow-modals');
  page.dataset.packet = '';
  page.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  await new Promise<void>((done) => { page.onload = () => done(); page.srcdoc = packetHtml(packet); document.querySelector('[data-packet]')?.remove(); document.body.append(page); });
  // Browsers name the file after the page it is printed from.
  document.title = name;
  try { page.contentWindow!.focus(); page.contentWindow!.print(); } finally { document.title = title; }
}
