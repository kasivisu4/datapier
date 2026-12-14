// Decides whether parsed SQL may run. Input is DuckDB's `json_serialize_sql` output,
// which only exists for SELECT statements, so writes never reach this point.

/** @guide sql 0
 * The [[SQL]] tab runs your own queries on the open file. They can only read: a query that would change data, or reach another file or website, is refused with the reason.
 *
 * Press ⌘ or Ctrl + Enter to run one.
 */

export type GuardResult = { ok: true } | { ok: false; reason: string };

const FAST_REFUSE: [RegExp, string][] = [
  [/\b(insert|update|delete|drop|create|alter|copy|attach|detach|install|load|pragma|truncate|export|import|set|call|checkpoint|vacuum)\b\s/i, 'Only reading is allowed here. This SQL tries to change data or settings.'],
  [/(https?|s3|gcs|az|hf):\/\//i, 'Only loaded datasets can be read. This SQL points to a URL.'],
];

/** Cheap text check before parsing, so obvious writes get a clear message. */
export function preCheck(sql: string): GuardResult {
  const body = stripComments(sql).trim().replace(/;\s*$/, '');
  if (!body) return { ok: false, reason: 'Write a query first.' };
  if (body.includes(';')) return { ok: false, reason: 'Run one statement at a time.' };
  if (!/^\s*(select|with|from|\()/i.test(body)) return { ok: false, reason: 'Only reading is allowed here. Start with SELECT, WITH or FROM.' };
  for (const [re, reason] of FAST_REFUSE) if (re.test(body)) return { ok: false, reason };
  return { ok: true };
}

export function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Walk the parsed tree: only allowed tables, CTEs and plain functions. */
export function guardAst(serialized: unknown, allowedTables: readonly string[]): GuardResult {
  const root = serialized as { error?: boolean; error_message?: string; statements?: unknown[] };
  if (!root || root.error) {
    return { ok: false, reason: `Only a single SELECT can run here.${root?.error_message ? ` (${root.error_message})` : ''}` };
  }
  if (!root.statements || root.statements.length !== 1) return { ok: false, reason: 'Run one statement at a time.' };

  const allowed = new Set(allowedTables.map((t) => t.toLowerCase()));
  collectCteNames(root.statements, allowed);

  let problem: string | null = null;
  walk(root.statements, (node) => {
    if (problem) return;
    const type = node.type;
    if (type === 'TABLE_FUNCTION') {
      problem = 'Reading files or table functions is not allowed. Query the loaded tables instead.';
    } else if (type === 'BASE_TABLE') {
      const name = String(node.table_name ?? '').toLowerCase();
      const schema = String(node.schema_name ?? '').toLowerCase();
      const catalog = String(node.catalog_name ?? '').toLowerCase();
      if (catalog && catalog !== 'memory') problem = `Only loaded datasets can be read, not the catalog "${catalog}".`;
      else if (schema && schema !== 'main') problem = `Only loaded datasets can be read, not "${schema}.${name}".`;
      else if (!allowed.has(name)) problem = `"${node.table_name}" is not a loaded dataset. You can read: ${[...allowedTables].join(', ')}.`;
    } else if (type === 'FUNCTION' && DENY_FUNCTIONS.has(String(node.function_name).toLowerCase())) {
      problem = `The function ${node.function_name} is not allowed here.`;
    }
  });
  return problem ? { ok: false, reason: problem } : { ok: true };
}

const DENY_FUNCTIONS = new Set(['read_text', 'read_blob', 'getenv', 'current_setting', 'duckdb_secrets']);

type Node = Record<string, unknown> & { type?: string };

function walk(value: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(value)) {
    for (const v of value) walk(v, visit);
  } else if (value && typeof value === 'object') {
    visit(value as Node);
    for (const v of Object.values(value)) walk(v, visit);
  }
}

function collectCteNames(value: unknown, into: Set<string>): void {
  walk(value, (node) => {
    const map = (node.cte_map as { map?: { key: string }[] } | undefined)?.map;
    if (Array.isArray(map)) for (const entry of map) into.add(String(entry.key).toLowerCase());
  });
}
