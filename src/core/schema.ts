// Argument schemas for Tools. One definition gives both the JSON schema a model is
// constrained by and the check every call goes through, so the two can't disagree.

export type JsonSchema = Record<string, unknown>;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export interface Schema<T> {
  json: JsonSchema;
  parse(value: unknown, path?: string): Parsed<T>;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

const fail = (path: string, msg: string): Parsed<never> => ({ ok: false, error: `${path || 'arguments'} ${msg}` });

function string(opts: { minLength?: number; maxLength?: number; description?: string } = {}): Schema<string> {
  const { minLength = 0, maxLength, description } = opts;
  return {
    json: { type: 'string', ...(minLength ? { minLength } : {}), ...(maxLength ? { maxLength } : {}), ...(description ? { description } : {}) },
    parse: (v, path = '') => {
      if (typeof v !== 'string') return fail(path, 'must be text.');
      if (v.length < minLength) return fail(path, `must be at least ${minLength} characters.`);
      if (maxLength != null && v.length > maxLength) return fail(path, `must be at most ${maxLength} characters.`);
      return { ok: true, value: v };
    },
  };
}

function oneOf<const T extends string>(values: readonly T[], description?: string): Schema<T> {
  return {
    json: { type: 'string', enum: [...values], ...(description ? { description } : {}) },
    parse: (v, path = '') =>
      typeof v === 'string' && (values as readonly string[]).includes(v)
        ? { ok: true, value: v as T }
        : fail(path, values.length ? `must be one of: ${values.join(', ')}.` : 'has nothing to choose from right now.'),
  };
}

function int(opts: { min?: number; max?: number; description?: string } = {}): Schema<number> {
  const { min, max, description } = opts;
  return {
    json: { type: 'integer', ...(min != null ? { minimum: min } : {}), ...(max != null ? { maximum: max } : {}), ...(description ? { description } : {}) },
    parse: (v, path = '') => {
      if (typeof v !== 'number' || !Number.isInteger(v)) return fail(path, 'must be a whole number.');
      if (min != null && v < min) return fail(path, `must be at least ${min}.`);
      if (max != null && v > max) return fail(path, `must be at most ${max}.`);
      return { ok: true, value: v };
    },
  };
}

function number(opts: { description?: string } = {}): Schema<number> {
  return {
    json: { type: 'number', ...(opts.description ? { description: opts.description } : {}) },
    parse: (v, path = '') => (typeof v === 'number' && Number.isFinite(v) ? { ok: true, value: v } : fail(path, 'must be a number.')),
  };
}

/**
 * A number or text, read as text: the end of a range is 20000 or 2024-01-31. Held to text only, a model that means a
 * number writes a broken one.
 */
function amount(opts: { maxLength?: number; description?: string } = {}): Schema<string> {
  const { description, ...rest } = opts, text = string(rest);
  return {
    json: { anyOf: [{ type: 'number' }, text.json], ...(description ? { description } : {}) },
    parse: (v, path = '') => (typeof v === 'number' && Number.isFinite(v) ? { ok: true, value: String(v) } : text.parse(v, path)),
  };
}

function array<T>(item: Schema<T>, opts: { maxItems?: number; description?: string } = {}): Schema<T[]> {
  return {
    json: { type: 'array', items: item.json, ...(opts.maxItems ? { maxItems: opts.maxItems } : {}), ...(opts.description ? { description: opts.description } : {}) },
    parse: (v, path = '') => {
      if (!Array.isArray(v)) return fail(path, 'must be a list.');
      if (opts.maxItems && v.length > opts.maxItems) return fail(path, `may have at most ${opts.maxItems} items.`);
      const out: T[] = [];
      for (let i = 0; i < v.length; i++) {
        const r = item.parse(v[i], `${path}[${i}]`);
        if (!r.ok) return r;
        out.push(r.value);
      }
      return { ok: true, value: out };
    },
  };
}

function bool(description?: string): Schema<boolean> {
  return {
    json: { type: 'boolean', ...(description ? { description } : {}) },
    parse: (v, path = '') => (typeof v === 'boolean' ? { ok: true, value: v } : fail(path, 'must be true or false.')),
  };
}

/** The value, or null (which in a patch means "remove"). */
function nullable<T>(inner: Schema<T>): Schema<T | null> {
  return {
    json: { anyOf: [inner.json, { type: 'null' }] },
    parse: (v, path = '') => (v === null ? { ok: true, value: null } : inner.parse(v, path)),
  };
}

type Shape = Record<string, Schema<unknown>>;
type ObjectOf<P extends Shape, O extends keyof P> = { [K in Exclude<keyof P, O>]: Infer<P[K]> } & { [K in O]?: Infer<P[K]> };

function object<P extends Shape>(props: P): Schema<ObjectOf<P, never>>;
function object<P extends Shape, O extends keyof P>(props: P, optional: readonly O[]): Schema<ObjectOf<P, O>>;
function object<P extends Shape, O extends keyof P>(props: P, optional: readonly O[] = []): Schema<ObjectOf<P, O>> {
  const keys = Object.keys(props);
  const required = keys.filter((k) => !(optional as readonly string[]).includes(k));
  return {
    json: {
      type: 'object',
      additionalProperties: false,
      required,
      properties: Object.fromEntries(keys.map((k) => [k, props[k].json])),
    },
    parse: (v, path = '') => {
      if (v == null && required.length === 0) v = {};
      if (typeof v !== 'object' || v == null || Array.isArray(v)) return fail(path, 'must be an object.');
      const rec = v as Record<string, unknown>;
      const extra = Object.keys(rec).find((k) => !keys.includes(k));
      if (extra) return fail(path, `has an unknown field "${extra}".`);
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        const at = path ? `${path}.${k}` : k;
        if (rec[k] === undefined) {
          if (required.includes(k)) return fail(at, 'is required.');
          continue;
        }
        const r = props[k].parse(rec[k], at);
        if (!r.ok) return r;
        out[k] = r.value;
      }
      return { ok: true, value: out as ObjectOf<P, O> };
    },
  };
}

export const s = { string, int, number, amount, bool, array, oneOf, object, nullable };
