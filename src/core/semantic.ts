// Semantic types: what kind of thing each field is, from the profile. Fixed rules, never the model.
// The compiler checks Chart specs against them and picks drawing defaults from them.
import type { Brief, DatasetProfile } from './types';
import { coarser } from './period';
import type { TimeUnit } from './chartSpec';
import type { DerivedColumn } from './pack';

export type SemanticType =
  /** Dates and times. */
  | 'time'
  /** Measured values. */
  | 'number'
  /** Names to group by. */
  | 'category'
  /** Nearly every value unique, like an id: never grouped or aggregated as a number. */
  | 'id'
  /** Two values, like yes/no. */
  | 'flag';

export interface FieldInfo {
  name: string;
  type: SemanticType;
  /** How many different values, when known. */
  distinct?: number;
  /** A flag stored as a number, such as 0 and 1, so it can be added up. Other flags can't. */
  numeric?: true;
  /** True or false, whatever its values are: how often it is true is a rate. */
  bool?: true;
  /** A date with a time of day. */
  clock?: true;
  /** A date already cut to the start of a period, or a number that is a year: which. */
  grain?: TimeUnit;
}

const isBool = (sqlType: string) => /^(Nullable\()?BOOL/i.test(sqlType);

function fromSqlType(sqlType: string): 'time' | 'number' | 'text' {
  const t = sqlType.toUpperCase();
  if (/DATE|TIME/.test(t)) return 'time';
  if (/INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC|HUGEINT/.test(t)) return 'number';
  return 'text';
}

/** One entry per column of the Brief's view: the loaded file's columns plus the pack's derived ones. */
export function semanticTypes(profile: DatasetProfile, derived: DerivedColumn[] = [], brief?: Brief): Record<string, FieldInfo> {
  const out: Record<string, FieldInfo> = {};
  for (const c of profile.columns) {
    const base = fromSqlType(c.type);
    let type: SemanticType;
    if (base === 'time') type = 'time';
    else if (c.distinct === 2) type = 'flag';
    else if (base === 'number') type = 'number';
    else if (profile.rows > 20 && c.distinct >= profile.rows * 0.95) type = 'id';
    else type = 'category';
    out[c.name] = { name: c.name, type, distinct: c.distinct, ...(type === 'flag' && base === 'number' ? { numeric: true as const } : {}), ...(isBool(c.type) ? { bool: true as const } : {}), ...(base === 'time' && !c.grain && /TIMESTAMP|DATETIME/i.test(c.type) ? { clock: true as const } : {}), ...(c.grain && base !== 'text' ? { grain: c.grain } : {}) };
  }
  for (const d of derived) {
    const base = fromSqlType(d.type);
    out[d.name] = { name: d.name, type: base === 'text' ? 'category' : base, ...(isBool(d.type) ? { bool: true as const } : {}), ...(d.grain ? { grain: coarser(d.grain, d.from.map((r) => out[brief?.fields[r]?.value ?? '']?.grain).find(Boolean)) } : {}) };
  }
  return out;
}
