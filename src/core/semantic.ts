// Semantic types: what kind of thing each field is, from the profile. Fixed rules, never the model.
// The compiler checks Chart specs against them and picks drawing defaults from them.
import type { DatasetProfile } from './types';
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
}

function fromSqlType(sqlType: string): 'time' | 'number' | 'text' {
  const t = sqlType.toUpperCase();
  if (/DATE|TIME/.test(t)) return 'time';
  if (/INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC|HUGEINT/.test(t)) return 'number';
  return 'text';
}

/** One entry per column of the Brief's view: the loaded file's columns plus the pack's derived ones. */
export function semanticTypes(profile: DatasetProfile, derived: DerivedColumn[] = []): Record<string, FieldInfo> {
  const out: Record<string, FieldInfo> = {};
  for (const c of profile.columns) {
    const base = fromSqlType(c.type);
    let type: SemanticType;
    if (base === 'time') type = 'time';
    else if (c.distinct === 2) type = 'flag';
    else if (base === 'number') type = 'number';
    else if (profile.rows > 20 && c.distinct >= profile.rows * 0.95) type = 'id';
    else type = 'category';
    out[c.name] = { name: c.name, type, distinct: c.distinct };
  }
  for (const d of derived) {
    const base = fromSqlType(d.type);
    out[d.name] = { name: d.name, type: base === 'text' ? 'category' : base };
  }
  return out;
}
