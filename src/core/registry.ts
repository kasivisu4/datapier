// The datasets of a Workspace, by name: raw sources and Silver, which only who may read a draft sees, and the Gold behind
// each Data Product, which a reader sees once it is verified. Only metadata: the rows are files in private storage, and
// never the ones a reader can open (ADR 0005). Pure: no DOM, no I/O.
import { PULLED_FROM, type Pulled } from './metadata';
import { PIPELINE_SCHEMA, PipelineError, readPipeline, type Pipeline } from './pipeline';
import { s, type Schema } from './schema';
import { columnType, only, text } from './share';
import type { Person } from './stores';

export const LAYERS = ['raw', 'silver', 'gold'] as const;
export type Layer = (typeof LAYERS)[number];
/** As people read them. */
export const LAYER_INFO: Record<Layer, { label: string; about: string }> = {
  raw: { label: 'Raw', about: 'As it was read. Only its owner and Engineers can open it' },
  silver: { label: 'Silver', about: 'One source, cleaned. Only its owner and Engineers can open it' },
  gold: { label: 'Gold', about: 'The table behind a Data Product. Readers can open it once a version with it is published' },
};
export const MAX_REGISTERED = 500;

export const LINEAGE_STEPS = ['cast', 'rename', 'keepRows', 'mapValues', 'dedupe', 'dropColumn', 'sql', 'union', 'lookup'] as const;
/** What it was made from: names, and the kinds of steps. A reader of verified Gold sees this, so it holds no column, value, address or SQL: those are in the pipeline, which they can't read. */
export interface Lineage { sources: { name: string; /** The dataset it is, when it came from here. */ dataset?: string }[]; steps: (typeof LINEAGE_STEPS)[number][] }

/** The file of a raw or Silver dataset, for who may read a draft of it. */
export interface SourceFile { sha256: string; bytes: number; columns: { name: string; type: string; personal?: true }[]; pulled: Pulled }

export interface Dataset {
  id: string;
  name: string;
  layer: Layer;
  /** The columns that together name one row. [] when nobody said. */
  grain: string[];
  /** When its rows were read where they came from. */
  readAt: string;
  updatedAt: string;
  owner: Person;
  lineage: Lineage;
  /** The newest published version of its Data Product is made of it. The database works this out: nobody can say so. */
  verified: boolean;
  /** Gold: the Data Product, and the file of its version. */
  snapshot?: { productId: string; sha256: string };
  /** Raw and Silver. */
  file?: SourceFile;
  /** How it was put together. Left out for who may only read the result. */
  pipeline?: Pipeline;
}

/** A raw or Silver dataset to keep. Its file is saved first. */
export interface NewDataset { name: string; layer: Exclude<Layer, 'gold'>; grain: string[]; lineage: Lineage; file: Omit<SourceFile, 'bytes'>; pipeline?: Pipeline }
/** What is known of the Gold in a draft, besides what its metadata says. */
export interface GoldFacts { grain: string[]; lineage: Lineage; pipeline?: Pipeline }

export class RegistryError extends Error {}

const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/, HASH = /^[0-9a-f]{64}$/, ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const like = (re: RegExp, what: string): Schema<string> => ({ json: { type: 'string', pattern: re.source }, parse: (v, path = '') => (typeof v === 'string' && re.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't ${what}.` }) });
const column = s.string({ minLength: 1, maxLength: 1000 });
const facts = {
  grain: s.array(column, { maxItems: 20 }),
  lineage: s.object({ sources: s.array(s.object({ name: s.string({ minLength: 1, maxLength: 200 }), dataset: like(ID, 'an id') }, ['dataset']), { maxItems: 12 }), steps: s.array(s.oneOf(LINEAGE_STEPS), { maxItems: 700 }) }),
};
const dataset = s.object({ name: s.string({ minLength: 1, maxLength: 200 }), layer: s.oneOf(['raw', 'silver']), ...facts });
const file = s.object({
  sha256: like(HASH, 'a SHA-256'), columns: s.array(s.object({ name: column, type: columnType, personal: only(true) }, ['personal']), { maxItems: 5000 }),
  pulled: s.object({ from: s.oneOf(PULLED_FROM), at: like(TIME, 'a time'), totalRows: s.int({ min: 1 }) }, ['totalRows']),
});
const gold = s.object(facts);
/** The same schemas as JSON, for the database to check by (supabase/migrations). */
export const REGISTRY_SCHEMAS = { dataset: dataset.json, sourceFile: file.json, gold: gold.json, pipeline: PIPELINE_SCHEMA };

function read<T>(schema: Schema<unknown>, given: unknown): T {
  const r = schema.parse(given, 'dataset');
  if (!r.ok) throw new RegistryError(`This dataset can't be kept: ${r.error}`);
  return r.value as T;
}
const pipelineOf = (given: Pipeline | undefined) => { try { return given && { pipeline: readPipeline(given) }; } catch (e) { throw e instanceof PipelineError ? new RegistryError(e.message) : e; } };
/** Throws, naming the field, on anything the schema doesn't list. */
export function readNewDataset({ file: given, pipeline, ...rest }: NewDataset): NewDataset {
  const spec = read<Omit<NewDataset, 'file' | 'pipeline'>>(dataset, rest), held = read<NewDataset['file']>(file, given);
  grainFits(spec.grain, held.columns);
  return { ...spec, file: held, ...pipelineOf(pipeline) };
}
export function readGoldFacts({ pipeline, ...rest }: GoldFacts, columns: readonly { name: string }[]): GoldFacts {
  const spec = read<GoldFacts>(gold, rest);
  grainFits(spec.grain, columns);
  return { ...spec, ...pipelineOf(pipeline) };
}
function grainFits(grain: string[], columns: readonly { name: string }[]) {
  const gone = grain.find((g) => !columns.some((c) => c.name === g));
  if (gone !== undefined) throw new RegistryError(`This dataset can't be kept: it has no column "${gone}".`);
}

/** What readers may know of how a pipeline made its Gold. `datasets`: which source is which registered dataset. */
export const lineageOf = (p: Pipeline, datasets: Record<string, string | undefined> = {}): Lineage => ({
  sources: p.sources.map((x) => ({ name: x.name.slice(0, 200) || x.id, ...(datasets[x.id] ? { dataset: datasets[x.id] } : {}) })),
  steps: [...p.silver.flatMap((x) => x.steps.map((step) => step.op)), ...p.gold.steps.map((step) => step.op)],
});
