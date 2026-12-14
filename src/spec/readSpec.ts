// Turns edited YAML (or JSON, which is also YAML) into a spec, or says what is wrong and on which line.
import { parseDocument } from 'yaml';

export interface SpecProblem { message: string; line?: number }
export type ReadSpec = { ok: true; spec: Record<string, unknown> } | { ok: false; problem: SpecProblem };

/** The line a message such as "Unrecognized mark type: barZ" is about, when that name is in the text only once. */
export function lineNaming(text: string, message: string): number | undefined {
  const name = /: (\w+)$/.exec(message)?.[1];
  if (!name) return undefined;
  const at = text.split('\n').flatMap((l, i) => (new RegExp(`\\b${name}\\b`).test(l) ? [i + 1] : []));
  return at.length === 1 ? at[0] : undefined;
}

export function readSpec(text: string): ReadSpec {
  const doc = parseDocument(text);
  const error = doc.errors[0];
  if (error) return { ok: false, problem: { message: error.message.split(/ at line \d+|\n/)[0], line: error.linePos?.[0].line } };
  let spec: unknown;
  try {
    spec = doc.toJS();
  } catch (e) {
    return { ok: false, problem: { message: (e as Error).message } };
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { ok: false, problem: { message: 'A spec is a list of settings, such as "plot:".' } };
  // Both would load something new; only the data already open can be read.
  for (const key of ['data', 'config'] as const) {
    if (key in spec) {
      return { ok: false, problem: { message: `"${key}:" at the top can't be used here: charts read the data you already loaded.`, line: text.split('\n').findIndex((l) => new RegExp(`^["']?${key}["']?\\s*:`).test(l)) + 1 || undefined } };
    }
  }
  return { ok: true, spec: spec as Record<string, unknown> };
}
