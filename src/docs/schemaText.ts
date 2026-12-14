// An argument schema in words, for the docs page. Pure.
import type { JsonSchema } from '../core/schema';

type Node = JsonSchema & { type?: string; enum?: unknown[]; anyOf?: Node[]; items?: Node; properties?: Record<string, Node>; required?: string[]; description?: string; minimum?: number; maximum?: number; maxItems?: number };
export interface Arg { name: string; type: string; required: boolean; about: string; depth: number }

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

/** Every argument, those inside objects indented under them. */
export function argsOf(schema: JsonSchema, depth = 0): Arg[] {
  const { properties = {}, required = [] } = schema as Node;
  return Object.entries(properties).flatMap(([name, node]) => {
    const inner = node.anyOf?.find((x) => x.type === 'object') ?? (node.type === 'array' ? node.items : node);
    return [{ name, type: typeText(node), required: required.includes(name), about: node.description ?? '', depth }, ...(inner?.type === 'object' ? argsOf(inner, depth + 1) : [])];
  });
}
