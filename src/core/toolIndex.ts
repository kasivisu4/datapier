// Find the Tools a prompt probably needs, in the browser, before any model call. BM25 over each Tool's
// id, keywords and summary. Only the top few get their full schemas sent, so the prompt stays small
// however many Tools exist; the model can search for more with `tools.search`.

export interface IndexedTool {
  id: string;
  group: string;
  summary: string;
  keywords: string[];
  examples?: { prompt: string }[];
}

interface Doc {
  id: string;
  tf: Map<string, number>;
  length: number;
}

export interface ToolIndex {
  docs: Doc[];
  df: Map<string, number>;
  avgLength: number;
}

const STOP = new Set('a an the this that these it its to of on in for by and or with me my please can you could would show make use set put i want so is be as at from'.split(' '));

/** Lowercase words with a light stem, so "categories" finds "category" and "sorted" finds "sort". */
export function tokens(text: string): string[] {
  const split = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return split.filter((w) => !STOP.has(w)).map(stem);
}

function stem(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('es') && /(s|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function buildIndex(tools: IndexedTool[]): ToolIndex {
  const docs = tools.map((t) => {
    // Names and keywords count twice: they are what people say; summaries are how we describe it.
    const words = [...tokens(t.id), ...tokens(t.id), ...t.keywords.flatMap((k) => [...tokens(k), ...tokens(k)]), ...tokens(t.summary), ...(t.examples ?? []).flatMap((e) => tokens(e.prompt))];
    const tf = new Map<string, number>();
    for (const w of words) tf.set(w, (tf.get(w) ?? 0) + 1);
    return { id: t.id, tf, length: words.length };
  });
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  const avgLength = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  return { docs, df, avgLength };
}

/** Tool ids ranked for a query, best first. Tools with no word in common are left out. */
export function searchTools(index: ToolIndex, query: string, k: number, exclude: ReadonlySet<string> = new Set()): string[] {
  const q = [...new Set(tokens(query))];
  const N = index.docs.length;
  const K1 = 1.2, B = 0.75;
  return index.docs
    .filter((d) => !exclude.has(d.id))
    .map((d) => {
      let score = 0;
      for (const w of q) {
        const f = d.tf.get(w);
        if (!f) continue;
        const n = index.df.get(w) ?? 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.length) / index.avgLength)));
      }
      return { id: d.id, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.id);
}
