import type { Brief, DatasetProfile } from './types';

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The first date column the Brief uses, or null: what the dashboard's trends run along. */
export function dateColumn(brief: Brief, profile: DatasetProfile | null): string | null {
  for (const id of brief.order) {
    const f = brief.fields[id];
    const c = f.kind === 'role' && f.value ? profile?.columns.find((x) => x.name === f.value) : undefined;
    if (c && /^(DATE|TIMESTAMP)/.test(c.type) && c.max) return c.name;
  }
  return null;
}

/** The last day the data covers, "Oct 12, 2025", by the first date column the Brief uses. Null when it uses none. */
export function dataThrough(brief: Brief, profile: DatasetProfile | null): string | null {
  for (const id of brief.order) {
    const f = brief.fields[id];
    const c = f.kind === 'role' && f.value ? profile?.columns.find((x) => x.name === f.value) : undefined;
    if (!c || !/^(DATE|TIMESTAMP)/.test(c.type) || !c.max) continue;
    const at = new Date(`${c.max.slice(0, 10)}T00:00:00Z`);
    if (!Number.isNaN(at.getTime())) return DAY.format(at);
  }
  return null;
}
