// Helpers any Domain pack can use. Domain-neutral.
import type { Brief, BriefField, ColumnProfile, DatasetProfile } from '../core/types';
import { readable } from '../core/number';
import type { ColumnKind, DomainPack, RoleSpec } from '../core/pack';

export function kindOf(type: string): ColumnKind {
  const t = type.toUpperCase();
  if (/DATE|TIME/.test(t)) return 'date';
  if (/INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC|HUGEINT/.test(t)) return 'number';
  if (/VARCHAR|TEXT|STRING|ENUM/.test(t)) return 'text';
  return 'any';
}

export function columnsFor(kind: ColumnKind, columns: ColumnProfile[]): ColumnProfile[] {
  return kind === 'any' ? columns : columns.filter((c) => kindOf(c.type) === kind);
}

/** Map each role to the first unused column whose name matches. */
export function draftRoles(roles: RoleSpec[], profile: DatasetProfile): BriefField[] {
  const used = new Set<string>();
  return roles.map((r) => {
    const candidates = columnsFor(r.kind, profile.columns).filter((c) => r.patterns.some((p) => p.test(c.name)));
    const pick = candidates.find((c) => !used.has(c.name)) ?? null;
    if (pick) used.add(pick.name);
    return {
      id: r.id,
      label: r.label,
      kind: 'role',
      value: pick?.name ?? null,
      options: candidates.map((c) => ({ id: c.name, label: c.name, detail: c.type })),
      status: 'open',
      source: pick ? 'rule' : undefined,
      reason: pick ? `Column name "${pick.name}" matches ${r.label.toLowerCase()}.` : undefined,
      affectsNumbers: r.affectsNumbers,
    };
  });
}

/** Share of a pack's roles whose name patterns match some column. */
export function roleFit(roles: RoleSpec[], profile: DatasetProfile): number {
  if (!roles.length) return 0;
  const hit = roles.filter((r) => columnsFor(r.kind, profile.columns).some((c) => r.patterns.some((p) => p.test(c.name))));
  return hit.length / roles.length;
}

/** Which Brief fields a piece of SQL depends on, read from the SQL itself (a Tool, not the model). */
export function fieldsUsedBy(sql: string, brief: Brief, pack: DomainPack): string[] {
  const text = sql.toLowerCase();
  const mentions = (name: string) => new RegExp(`(^|[^a-z0-9_])"?${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?([^a-z0-9_]|$)`).test(text);
  const used = new Set<string>();
  for (const c of pack.derivedColumns) if (mentions(c.name)) c.from.forEach((f) => used.add(f));
  if (new RegExp(`\\b(from|join)\\s+"?${pack.viewName}\\b`).test(text)) pack.viewFilters.forEach((f) => used.add(f));
  for (const id of brief.order) {
    const f = brief.fields[id];
    if (f.kind === 'role' && f.value && mentions(f.value)) used.add(id);
  }
  return brief.order.filter((id) => used.has(id));
}

export const n = (x: unknown) => Number(x ?? 0);
export const fmt = (x: number) => readable(x);
export const pct = (x: unknown) => `${Number(x).toFixed(2)}%`;
export const money = (x: unknown) => {
  const v = Number(x);
  return Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${fmt(Math.round(v))}`;
};
