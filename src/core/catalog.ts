// The catalog: every Tool as data, the same for every file that is open. The docs and the MCP server both
// read it, so neither keeps a list of its own. It is generated (see src/docs/catalog.test.ts), never edited.
import type { JsonSchema } from './schema';
import type { Effect } from './tool';

export interface CatalogTool {
  id: string;
  group: string;
  summary: string;
  effect: Effect;
  /** model: offered to a connected model and to MCP agents. agent: to MCP agents only. person: only you can do it. */
  who: 'model' | 'agent' | 'person';
  examples: { prompt: string; args: unknown }[];
  args: JsonSchema;
}

export interface Catalog { version: string; tools: CatalogTool[] }

/** The Tool an agent starts with: a connected model has this in its prompt, an agent has to ask. */
export const READ_DASHBOARD = 'dashboard.read';
export const READ_DASHBOARD_TOOL: CatalogTool = {
  id: READ_DASHBOARD, group: 'dashboard', effect: 'read', who: 'agent', examples: [], args: { type: 'object', additionalProperties: false, required: [], properties: {} },
  summary: 'Start here. Read what is on the dashboard now: its tiles with their ids, the filters, the Brief (what the numbers mean), the columns and the measures.',
};

/** Opens the file behind a link. Only agents have it: a connected model works on what is open. */
export const OPEN_LINK = 'data.open';
export const OPEN_LINK_TOOL: CatalogTool = {
  id: OPEN_LINK, group: 'data', effect: 'data', who: 'agent',
  summary: 'Open a data file from a link (CSV, TSV, JSON or Parquet), or a public Hugging Face dataset from its page, and make a dashboard of it. The browser downloads it, so the link must work without signing in; the address of a file\'s page on GitHub, Hugging Face, Kaggle and the like works too. A Hugging Face dataset loads its first million rows at most. If a dashboard is already open, the person is asked first, because the new data replaces it. A large file can take a minute.',
  examples: [
    { prompt: 'open https://example.com/orders.csv in DataPier', args: { link: 'https://example.com/orders.csv' } },
    { prompt: 'load the test split of huggingface.co/datasets/gvlassis/california_housing', args: { link: 'https://huggingface.co/datasets/gvlassis/california_housing', part: 'default/test' } },
  ],
  args: { type: 'object', additionalProperties: false, required: ['link'], properties: {
    link: { type: 'string', description: 'The address of one file, or of a Hugging Face dataset\'s page. Not a path on this computer.' },
    part: { type: 'string', description: 'Only for a Hugging Face dataset: which part to open, as config/split, such as "default/test". Leave it out to open the largest training part.' },
  } },
};

/** What only agents have. The app's own Tools are in src/tools. */
export const AGENT_TOOLS = [READ_DASHBOARD_TOOL, OPEN_LINK_TOOL];

/**
 * An argument schema that doesn't depend on the open file. It takes the Tool's schema with no file open and with one:
 * where the choices differ they are the file's (its tiles, columns, measures), so agents, who read schemas once, are told text.
 */
export function stableSchema(empty: JsonSchema, open: JsonSchema): JsonSchema {
  const walk = (a: unknown, b: unknown): unknown => {
    if (Array.isArray(a)) return a.map((v, i) => walk(v, (b as unknown[] | undefined)?.[i]));
    if (!a || typeof a !== 'object') return a;
    const x = a as Record<string, unknown>, y = (b ?? {}) as Record<string, unknown>;
    if (Array.isArray(x.enum) || Array.isArray(y.enum)) {
      const from = (x.enum ?? []) as unknown[], to = (y.enum ?? []) as unknown[];
      if (from.length && JSON.stringify(from) === JSON.stringify(to)) return x;
      const always = from.filter((v) => to.includes(v)).map((v) => `"${String(v)}"`);
      return { type: 'string', description: [x.description ?? y.description, `${always.length ? `${always.join(', ')} or one` : 'One'} of those ${READ_DASHBOARD} lists`].filter(Boolean).join('. ') };
    }
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, y[k])]));
  };
  return walk(empty, open) as JsonSchema;
}
