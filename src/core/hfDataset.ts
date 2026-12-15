// A Hugging Face dataset page, and the parts it has. Pure apart from the `fetch` it is given.
// Hugging Face keeps a Parquet copy of every public dataset, split into parts (a configuration and a split, such as
// default/train), and its dataset API lists their files and sizes. app/store loads them.

/** A dataset page a person pasted, and the part its address points at, if any. */
export interface DatasetLink {
  /** owner/name, or a bare name for old datasets. */
  repo: string;
  config?: string;
  split?: string;
}

/** One part of a dataset: a configuration and a split, and its Parquet files in order. */
export interface DatasetPart {
  config: string;
  split: string;
  /** How DataPier names it, and what an agent passes as `part`: config/split. */
  id: string;
  urls: string[];
  rows: number;
  bytes: number;
}

/** How many rows to load from a dataset unless the person chooses otherwise. */
export const DEFAULT_ROW_CAP = 1_000_000;

const API = 'https://datasets-server.huggingface.co';

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * The dataset a link names, or null when it isn't a dataset's page. A file's page (…/blob/…, …/resolve/…) is not a
 * dataset page: it opens that one file, as before.
 */
export function datasetOf(text: string): DatasetLink | null {
  let u: URL;
  try {
    const given = text.trim();
    u = new URL(/^[a-z0-9]+:\/\//i.test(given) ? given : `https://${given}`);
  } catch {
    return null;
  }
  let p = u.pathname.split('/').filter(Boolean).map(decode);
  if (u.protocol === 'hf:') {
    if (u.hostname !== 'datasets') return null;
  } else if (u.hostname === 'huggingface.co' || u.hostname === 'www.huggingface.co') {
    if (p[0] !== 'datasets') return null;
    p = p.slice(1);
  } else {
    return null;
  }
  if (!p.length) return null;
  // Old datasets have a bare name; anything after the owner/name is a page of the dataset.
  const two = p.length > 1 && !PAGES.has(p[1]);
  const repo = (two ? p.slice(0, 2) : p.slice(0, 1)).join('/').split('@')[0];
  const rest = p.slice(two ? 2 : 1);
  if (rest[0] === 'blob' || rest[0] === 'resolve') return null;
  if (u.protocol === 'hf:' && rest.length) return null; // hf://datasets/owner/name/file.parquet is a file.
  if (rest[0] === 'viewer' && rest[1]) return { repo, config: rest[1], ...(rest[2] ? { split: rest[2] } : {}) };
  const config = u.searchParams.get('config') ?? undefined, split = u.searchParams.get('split') ?? undefined;
  return { repo, ...(config ? { config } : {}), ...(split ? { split } : {}) };
}

/** The pages of a dataset on Hugging Face, which follow its name. */
const PAGES = new Set(['viewer', 'tree', 'blob', 'resolve', 'discussions', 'commits', 'settings', 'sql-console']);

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Every part of a public dataset, largest training part first. Throws an Error, in words for the person, when there are none. */
export async function readParts(repo: string, get: Fetch): Promise<DatasetPart[]> {
  const ask = async (what: string) => {
    let res: Response;
    try {
      res = await get(`${API}/${what}?dataset=${encodeURIComponent(repo)}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch {
      throw new Error("Hugging Face couldn't be reached. Check your connection and try again.");
    }
    const body = await res.json().catch(() => ({})) as { error?: string };
    if (res.status === 401 || res.status === 404) throw new Error(`There is no public dataset called "${repo}" on Hugging Face. Check the name. Private and gated datasets can't be opened here.`);
    if (!res.ok) throw new Error(`Hugging Face couldn't list the files of "${repo}"${body.error ? `: ${body.error}` : ` (HTTP ${res.status})`}.`);
    return body;
  };
  const [files, size] = await Promise.all([
    ask('parquet') as Promise<{ parquet_files?: { config: string; split: string; url: string; filename: string; size: number }[] }>,
    // The sizes only add row counts; a dataset still opens without them.
    ask('size').catch(() => ({})) as Promise<{ size?: { splits?: { config: string; split: string; num_rows: number }[] } }>,
  ]);
  const rows = new Map((size.size?.splits ?? []).map((s) => [`${s.config}/${s.split}`, s.num_rows]));
  const parts = new Map<string, DatasetPart>();
  for (const f of [...(files.parquet_files ?? [])].sort((a, b) => a.filename.localeCompare(b.filename, 'en', { numeric: true }))) {
    const id = `${f.config}/${f.split}`;
    const part = parts.get(id) ?? { config: f.config, split: f.split, id, urls: [], rows: rows.get(id) ?? 0, bytes: 0 };
    part.urls.push(f.url);
    part.bytes += f.size;
    parts.set(id, part);
  }
  if (!parts.size) throw new Error(`Hugging Face hasn't made a Parquet copy of "${repo}", so it can't be opened as a whole. Open one of its data files instead, by the address of its page.`);
  const train = (p: DatasetPart) => (p.split === 'train' ? 1 : 0);
  return [...parts.values()].sort((a, b) => train(b) - train(a) || b.rows - a.rows || a.id.localeCompare(b.id));
}

/** The part a link points at, else the one to open first. Throws when the link names a part the dataset doesn't have. */
export function chosenPart(parts: DatasetPart[], wanted: { config?: string; split?: string; part?: string }): DatasetPart {
  const [config, split] = wanted.part ? wanted.part.split('/') : [wanted.config, wanted.split];
  if (!config && !split) return parts[0];
  const found = parts.find((p) => (!config || p.config === config) && (!split || p.split === split));
  if (!found) throw new Error(`This dataset has no part ${[config, split].filter(Boolean).join('/')}. Its parts are ${parts.map((p) => p.id).join(', ')}.`);
  return found;
}

/** "16,558,052 rows · 1.0 GB" */
export function aboutPart(p: DatasetPart): string {
  // In thousands, as Hugging Face's own pages count.
  const mb = p.bytes / 1e6;
  const size = mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : mb >= 1 ? `${Math.round(mb)} MB` : `${Math.max(1, Math.round(p.bytes / 1e3))} KB`;
  return `${p.rows ? `${p.rows.toLocaleString('en-US')} rows · ` : ''}${size}`;
}

/** @guide data 12 A Hugging Face dataset
 * Paste the address of a dataset's page, such as `https://huggingface.co/datasets/scikit-learn/adult-census-income`. If it has several parts, such as train and test, pick one. Only the rows you ask for are downloaded, a million at most unless you change it, and the dashboard says when it shows only the first rows.
 *
 * Only public datasets open. Private and gated ones need a sign-in, which DataPier doesn't ask for.
 */
