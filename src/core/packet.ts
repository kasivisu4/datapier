// The compliance packet of a version: its review, flags, overrides, checks and sign-off, as one file to hand to someone who
// audits it. JSON for a system, and a page to print or save as a PDF. It holds names, counts and words people wrote, never
// a row of the data, and the SQL only as its hash. Pure: no DOM, no I/O.
import type { Flag } from './flags';
import { PREFLIGHT_WORDS, preflightWords, type ReviewArtifact } from './reviewArtifact';
import type { ProductMetadata } from './metadata';
import type { Review, Signed, SignOff } from './stores';

/** @guide products 58 Export the compliance packet
 * In [[Build]], over a version that was submitted or published, [[Compliance packet]] saves what stands behind it as one file: the review DataPier made, every flag and how it was settled, what an Owner overrode and why, who checked what, and the sign-off.
 *
 * - [[JSON]] is for another system.
 * - [[PDF]] opens your browser's print window. Choose **Save as PDF** there.
 *
 * It has no rows of your data. The SQL is in it as a fingerprint, which matches the one in the sign-off. Readers' questions aren't in it.
 */

export interface PacketFrom {
  product: { id: string; title: string };
  version: number;
  state: 'draft' | 'published';
  workspace: string;
  /** Whether the workspace requires a different reviewer now. */
  fourEyes: boolean;
  metadata: Pick<ProductMetadata, 'brief' | 'made'>;
  labelOf: (field: string) => { label: string; value: string };
  artifact: ReviewArtifact | null;
  sqlSha256: string | null;
  submission?: Signed & { releaseNote?: string };
  signOff: SignOff | null;
  reviews: Review[];
  flags: Flag[];
  at: string;
}

export function packetOf(from: PacketFrom) {
  const checkOf = (id: string) => from.reviews.find((r) => r.kind === 'definition' && r.item === id);
  return {
    kind: 'datapier.compliance-packet' as const, v: 1 as const, madeAt: from.at,
    workspace: from.workspace, product: from.product, version: from.version, state: from.state, differentReviewerRequired: from.fourEyes,
    signOff: from.signOff, submission: from.submission ?? null, artifact: from.artifact, sqlSha256: from.sqlSha256, compiler: from.metadata.made,
    definitions: from.metadata.brief.filter((f) => f.value !== null).map((f) => { const by = checkOf(f.id); return { id: f.id, ...from.labelOf(f.id), confirmed: f.confirmed, ...(by ? { checkedBy: by.by, checkedAt: by.at } : {}) }; }),
    checks: from.reviews.map(({ kind, item, by, at }) => ({ kind, item, by, at })),
    // A reader's question is theirs, and about the product, not this version.
    flags: from.flags.filter((f) => f.version === from.version && f.source !== 'reader_question').map(({ id, source, kind, severity, item, title, detail, status, by, at, resolved, override }) => ({ id, source, kind, severity, ...(item ? { item } : {}), title, ...(detail ? { detail } : {}), status, by, at, ...(resolved ? { resolved } : {}), ...(override ? { override } : {}) })),
  };
}
export type Packet = ReturnType<typeof packetOf>;

export const packetName = (p: Pick<Packet, 'product' | 'version'>) => `${p.product.title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).toLowerCase() || 'data-product'}-v${p.version}-compliance`;

const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const time = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const SOURCE = { check: 'Fixed check', ai: 'AI suggestion', person: 'Reviewer', reader_question: 'Reader' } as const;
const RESULT = { pass: 'Pass', warn: 'Warning', fail: 'Fail' } as const;

/** One page to print. Everything someone wrote is escaped, and it holds no script. */
export function packetHtml(p: Packet): string {
  const a = p.artifact, n = (x: number) => x.toLocaleString('en-US');
  const table = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const facts = (rows: [string, string | undefined][]) => `<dl>${rows.filter((r): r is [string, string] => !!r[1]).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const settled = (f: Packet['flags'][number]) => (f.override ? `Overridden by ${f.override.by.name}, ${time(f.override.at)}: ${f.override.note}`
    : f.resolved ? `${f.resolved.how === 'gone' ? 'Fixed' : f.resolved.how === 'checked' ? 'Settled by checking the definition' : 'Resolved'}${f.resolved.by ? ` by ${f.resolved.by.name}` : ''}, ${time(f.resolved.at)}${f.resolved.note ? `: ${f.resolved.note}` : ''}` : 'Open');
  const parts: [string, string][] = [
    ['Sign-off', p.signOff
      ? facts([['Maker', p.signOff.maker.name], ['Checker', p.signOff.checker.name], ['Approved', time(p.signOff.at)], ['Separate people', p.signOff.selfVerified ? 'No: the checker had also submitted or changed it' : 'Yes'], ['Release note', p.signOff.releaseNote], ['Data SHA-256', p.signOff.snapshotSha256], ['SQL SHA-256', p.signOff.sqlSha256]])
      : `<p><b>Not approved.</b> This is a draft.</p>${facts([['Submitted by', p.submission?.by.name], ['Submitted', p.submission ? time(p.submission.at) : undefined], ['Release note', p.submission?.releaseNote], ['SQL SHA-256', p.sqlSha256 ?? '']])}`],
    ['Flags', p.flags.length ? table(['Severity', 'From', 'What', 'How it was settled'], p.flags.map((f) => [f.severity, SOURCE[f.source], [f.title, f.detail].filter(Boolean).join('. '), settled(f)])) : '<p>None.</p>'],
    ['Definitions', p.definitions.length ? table(['Definition', 'Means', 'State'], p.definitions.map((d) => [d.label, d.value, d.checkedBy ? `Checked by ${d.checkedBy.name}` : d.confirmed ? 'Confirmed' : 'Assumed'])) : '<p>None.</p>'],
    ...(a ? [
      ['Data', facts([['Name', a.data.name], ['Rows', n(a.data.rows)], ['SHA-256', a.data.sha256], ['Rows at each step', a.steps && [`${n(a.steps.raw)} in the file`, ...(a.steps.silver === undefined ? [] : [`${n(a.steps.silver)} after cleaning`]), `${n(a.steps.brief)} in the charts`].join(', ')], ['Left out by', a.steps?.by.join(', ') || undefined]])],
      ['Columns', table(['Column', 'May say who someone is', 'Missing values'], a.columns.map((c) => [c.name, c.personal ? 'Yes' : 'No', RESULT[c.missing]]))],
      ...(a.leftOut?.length ? [['Columns left out', `<p>${a.leftOut.map((c) => esc(c.name) + (c.personal ? ' (personal)' : '')).join(', ')}</p>`]] : []),
      ['Pre-flight checks', table(['Check', 'Result', 'Items'], a.preflight.map((l) => [l.result === 'pass' ? PREFLIGHT_WORDS[l.id].pass : preflightWords(l), RESULT[l.result], l.items.join(', ')]))],
      ['Charts and questions', `<ul>${a.specs.map((s) => `<li>${s.kind === 'question' ? 'Question' : 'Chart'}: ${esc(s.title)}</li>`).join('')}</ul>`],
    ] as [string, string][] : [['Review', '<p>None: it was published before DataPier made reviews.</p>']] as [string, string][]),
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(packetName(p))}</title><style>
@page{margin:18mm 16mm}*{box-sizing:border-box}body{font:11px/1.5 system-ui,sans-serif;color:#111;background:#fff;margin:0}h1{font-size:19px;margin:0 0 2px}h2{font-size:13px;margin:18px 0 6px;border-top:1px solid #bbb;padding-top:10px;break-after:avoid}
p{margin:0 0 4px}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:4px 8px 4px 0;border-bottom:1px solid #ddd;overflow-wrap:anywhere;white-space:pre-wrap}thead{display:table-header-group}tr{break-inside:avoid}
dl{display:grid;grid-template-columns:120px 1fr;margin:0;gap:2px 12px}dt{color:#555}dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}ul{margin:0;padding-left:16px}
</style></head><body><h1>${esc(p.product.title)}, version ${p.version}</h1><p>Compliance packet from DataPier · ${esc(p.workspace)} · made ${esc(time(p.madeAt))}${p.differentReviewerRequired ? ' · a different reviewer is required' : ''}</p>${parts.map(([title, body]) => `<section><h2>${esc(title)}</h2>${body}</section>`).join('')}</body></html>`;
}
