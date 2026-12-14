// An argument schema in words, for the docs. Pure.
import type { JsonSchema } from '../core/schema';

type Node = JsonSchema & { type?: string; enum?: unknown[]; anyOf?: Node[]; items?: Node; properties?: Record<string, Node>; required?: string[]; description?: string; minimum?: number; maximum?: number; maxItems?: number };
export interface Arg { path: string; type: string; required: boolean; about: string }

/** "text", "whole number, 1 to 20", "bar, line or point", "list of text". */
export function typeText(n: Node): string {
  if (n.anyOf) {
    const some = n.anyOf.filter((x) => x.type !== 'null').map(typeText).join(' or ');
    return n.anyOf.some((x) => x.type === 'null') ? `${some}, or null to remove it` : some;
  }
  if (n.enum) return n.enum.map(String).join(' | ');
  if (n.type === 'array') return `list of ${n.items?.type === 'object' ? 'objects' : typeText(n.items ?? {})}${n.maxItems ? `, at most ${n.maxItems}` : ''}`;
  const range = n.minimum != null && n.maximum != null ? `, ${n.minimum} to ${n.maximum}` : n.minimum != null ? `, at least ${n.minimum}` : n.maximum != null ? `, at most ${n.maximum}` : '';
  return `${({ string: 'text', integer: 'whole number', number: 'number', boolean: 'true or false', object: 'object' } as Record<string, string>)[n.type ?? ''] ?? 'value'}${range}`;
}

/** Every argument, those inside objects by their path: `spec.x.field`, `rows[].tiles`. One shaped like its neighbour points to it. */
export function argsOf(schema: JsonSchema, at = ''): Arg[] {
  const { properties = {}, required = [] } = schema as Node;
  const shapes = new Map<string, string>();
  return Object.entries(properties).flatMap(([name, node]) => {
    const path = at + name;
    const arg = { path, type: typeText(node), required: required.includes(name), about: node.description ?? '' };
    const list = node.type === 'array';
    const inner = node.anyOf?.find((x) => x.type === 'object') ?? (list ? node.items : node);
    if (inner?.type !== 'object') return [arg];
    const shape = JSON.stringify(inner), same = shapes.get(shape);
    if (same) return [{ ...arg, about: [arg.about, `Takes the same as \`${same}\`.`].filter(Boolean).join(' ') }];
    shapes.set(shape, path);
    return [arg, ...argsOf(inner, `${path}${list ? '[]' : ''}.`)];
  });
}
