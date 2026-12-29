// An Audit event as an Owner reads it. The log itself holds only IDs: names are looked up as they are now. Pure.
import type { AuditAction, AuditEvent } from './audit';
import { ROLE_INFO, type Role } from './roles';

export interface Names { people: Record<string, string>; products: Record<string, string> }

const roleName = (r: unknown) => ROLE_INFO[r as Role]?.label ?? String(r);
const count = (n: unknown, one: string) => `${Number(n).toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

export function eventWords(e: AuditEvent, names: Names): { what: string; more: string } {
  const d = e.details, who = e.actor.id === null ? 'DataPier' : names.people[e.actor.id] ?? 'Someone who has left';
  const product = names.products[e.target.id] ?? 'a deleted Data Product', version = `version ${e.target.version} of ${product}`;
  const member = names.people[e.target.id] ?? 'someone who has left', self = e.target.id === e.actor.id;
  const holds = () => [count(d.charts, 'chart'), count(d.questions, 'question'), count(d.columns, 'column'), ...(d.personal ? [`${d.personal} that may say who someone is`] : [])].join(', ');
  const say: Record<AuditAction, () => string | [string, string]> = {
    'workspace.create': () => 'made the workspace',
    'workspace.settings': () => (d.fourEyes ? 'made a different reviewer required for every version' : 'let people approve their own drafts'),
    'workspace.delete': () => 'deleted the workspace',
    'member.invite': () => `invited someone as ${roleName(d.role)}`,
    'member.uninvite': () => 'canceled an invitation',
    'member.add': () => `joined as ${roleName(d.role)}`,
    'member.role': () => `made ${self ? 'themselves' : member} ${roleName(d.to)}, from ${roleName(d.from)}`,
    'member.remove': () => (d.left ? 'left the workspace' : `removed ${member}, who was ${roleName(d.role)}`),
    'work.save': () => ['saved their own work', holds()],
    'work.delete': () => 'deleted their saved work',
    'connection.add': () => 'listed a ClickHouse server',
    'connection.remove': () => 'took a ClickHouse server off the list',
    'measure.add': () => 'defined a shared measure',
    'measure.change': () => ['changed a shared measure', d.products ? `${count(d.products, 'Data Product')} used it` : ''],
    'measure.remove': () => ['removed a shared measure', d.products ? `${count(d.products, 'Data Product')} used it` : ''],
    'dataset.register': () => [d.layer === 'gold' ? 'wrote down what a Gold dataset was made from' : `added a ${d.layer} dataset to the workspace`, [count(d.sources, 'source'), count(d.columns, 'column')].join(', ')],
    'dataset.remove': () => `removed a ${d.layer} dataset from the workspace`,
    'draft.create': () => [`made a draft of ${version}`, holds()],
    'draft.save': () => [`saved the draft of ${version}`, [holds(), ...(d.checksDropped ? [`${count(d.checksDropped, 'check')} to do again`] : [])].join('. ')],
    'draft.submit': () => [`submitted the draft of ${version} for review`, [...(d.releaseNote ? ['With a release note'] : []), ...(d.errors ? [`${count(d.errors, 'error')} found`] : []), ...(d.warnings ? [`${count(d.warnings, 'warning')} found`] : [])].join('. ')],
    'draft.return': () => `asked for changes to the draft of ${version}`,
    'draft.delete': () => `deleted the draft of ${version}`,
    'review.record': () => `${d.ok ? 'checked' : 'took back a check of'} a ${d.kind} in ${version}`,
    'flag.raise': () => `${d.source === 'ai' ? 'suggested' : 'raised'} a flag on ${version}`,
    'flag.resolve': () => `resolved a flag on ${version}`,
    'flag.override': () => [`overrode an error on ${version}`, 'Their note is shown to readers'],
    'comment.add': () => `commented on ${version}`,
    'question.send': () => `sent a question about ${version}`,
    'question.answer': () => [`answered a reader's question about ${version}`, d.chart ? 'With a chart' : ''],
    'version.publish': () => [`published ${version}`, [holds(), ...(d.ownWork ? ['They also wrote part of it'] : d.selfVerified ? ['They also submitted it'] : []), ...(d.overrides ? [`${count(d.overrides, 'error')} overridden`] : []), ...(d.expires ? [`Expires on ${d.expires}`] : [])].join('. ')],
    'version.withdraw': () => `withdrew ${version}`,
    'version.purge': () => [`deleted the data of ${version}`, d.filesKept ? 'Another version still uses the same file, so it was kept' : ''],
    'contract.set': () => [`set the data contract of ${product}`, count(d.columns, 'column')],
    'contract.remove': () => `removed the data contract of ${product}`,
    'product.expiry': () => (d.on ? `set ${product} to expire on ${d.on}` : `took the expiry date off ${product}`),
    'product.public': () => `made ${product} ${d.public ? 'public' : 'private'}`,
  };
  const said = say[e.action](), [what, more] = typeof said === 'string' ? [said, ''] : said;
  return { what: `${who}${e.actor.kind === 'agent' ? ', through an AI agent,' : ''} ${what}`, more };
}
