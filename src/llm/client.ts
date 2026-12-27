// OpenAI-compatible chat client. Works with LM Studio, Ollama, llama.cpp, vLLM or a cloud endpoint.
import { classifyEndpoint, type Trust } from '../core/privacy';
import { logStart, type Thinking } from '../app/log';
import { ModelError, refusesFormat, refusesModel } from './problems';
import { splitThinking, streamReader, type Split } from './thinking';

/** @guide models 0
 * DataPier works without a model. With one, you can [ask questions](prompts). Any server that speaks OpenAI's protocol works, and one running on your computer is found by itself.
 *
 * For **LM Studio**, load a model and run:
 *
 * ```bash
 * lms server start --cors
 * ```
 *
 * For **Ollama** with the hosted site:
 *
 * ```bash
 * OLLAMA_ORIGINS=https://kasivisu4.github.io ollama serve
 * ```
 *
 * For any other, open [[Settings]] at the bottom left, click [[Connect a model…]], and enter its address.
 */

/** @guide models 10 If it doesn't connect
 * The server must allow other websites to call it, as the commands above do.
 *
 * In Chrome, a website also needs your permission to reach your own computer. If you see **Failed to fetch** while the server is running, open the site settings from the icon at the left of the address bar and allow **Local network** or **Apps on device**. Chrome managed by a company may block it altogether.
 *
 * If a question fails, the reply says what to do, such as loading the model in LM Studio, and [[Retry]] asks it again. The server's own words are under **Why**.
 *
 * Some browsers never allow it: try Chrome, or [run DataPier yourself](start#run-it-on-your-own-computer).
 */

export interface LlmSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Cloud only: allow sample values and statistics in prompts. */
  shareValues: boolean;
}

export const PRESETS = [
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
  { label: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  { label: 'llama.cpp', baseUrl: 'http://localhost:8080/v1' },
];

const KEY = 'datapier.llm';

export function loadSettings(): LlmSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { baseUrl: PRESETS[0].baseUrl, model: '', apiKey: '', shareValues: false, ...saved };
  } catch {
    return { baseUrl: PRESETS[0].baseUrl, model: '', apiKey: '', shareValues: false };
  }
}

export function saveSettings(s: LlmSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export const trustOf = (s: LlmSettings): Trust => classifyEndpoint(s.baseUrl);

const headers = (s: LlmSettings) => ({
  'Content-Type': 'application/json',
  ...(s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {}),
});

interface CallResult {
  ok: boolean;
  status: number;
  data: any;
  /** Chat completions: the answer, with any thinking taken out. */
  split?: Split;
}

/** Every HTTP call to a model server goes through here, so the Logs panel shows it. Headers (API keys) are never logged. */
async function call(source: string, url: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; run?: string; onText?: (soFar: string) => void } = {}): Promise<CallResult> {
  const method = init.method ?? 'GET';
  const done = logStart({ kind: 'model', source, title: `${method} ${url}`, run: init.run, request: init.body === undefined ? { method, url } : { method, url, body: init.body } });
  try {
    const res = await fetch(url, {
      method,
      headers: init.headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
    let data: any;
    let split: Split | undefined;
    if (res.ok && res.body && /text\/event-stream/i.test(res.headers.get('content-type') ?? '')) {
      // A streamed reply is put back together as one, so the Logs read the same either way.
      const reader = streamReader();
      const decoder = new TextDecoder();
      for (const r = res.body.getReader(); ;) {
        const { done: end, value } = await r.read();
        if (end) break;
        reader.push(decoder.decode(value, { stream: true }));
        init.onText?.(reader.soFar());
      }
      reader.push(decoder.decode());
      ({ body: data, split } = reader.done());
    } else {
      const text = await res.text();
      data = text;
      try { data = JSON.parse(text); } catch { /* not JSON */ }
      const message = data?.choices?.[0]?.message;
      if (message) split = splitThinking(message);
    }
    const tokens = data?.usage?.completion_tokens_details?.reasoning_tokens;
    const thinking: Thinking | undefined = split?.thinking ? { text: split.thinking, ms: split.thinkingMs, tokens: typeof tokens === 'number' && tokens > 0 ? tokens : undefined } : undefined;
    done({ status: res.ok ? 'ok' : 'error', response: { status: res.status, body: data }, error: res.ok ? undefined : `HTTP ${res.status}`, thinking });
    return { ok: res.ok, status: res.status, data, split };
  } catch (e) {
    const message = e instanceof Error ? (e.name === 'TimeoutError' ? 'Timed out' : e.message) : String(e);
    done({ status: 'error', error: message });
    throw e;
  }
}

/** Chat models on the server, best first: loaded ones, then larger ones. */
export async function listModels(s: LlmSettings): Promise<string[]> {
  const base = s.baseUrl.replace(/\/$/, '');
  const res = await call('List models', `${base}/models`, { headers: headers(s), signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  const body = res.data;
  const ids: string[] = (body.data ?? []).map((m: { id: string }) => m.id).filter((id: string) => !/embed|whisper|tts|rerank/i.test(id));
  const loaded = await loadedModels(base);
  const size = (id: string) => {
    const m = id.match(/(\d+(?:\.\d+)?)\s*([bm])\b/i);
    return m ? Number(m[1]) / (m[2].toLowerCase() === 'm' ? 1000 : 1) : 7;
  };
  const rank = (id: string) => (loaded.has(id) && size(id) >= 1 ? 1000 : 0) + size(id);
  return ids.sort((a, b) => rank(b) - rank(a));
}

// LM Studio and Ollama can say which models are already in memory.
async function loadedModels(base: string): Promise<Set<string>> {
  const origin = base.replace(/\/v1$/, '');
  for (const [path, pick] of [
    ['/api/v0/models', (d: any) => (d.data ?? []).filter((m: any) => m.state === 'loaded' && m.type !== 'embeddings').map((m: any) => m.id)],
    ['/api/ps', (d: any) => (d.models ?? []).map((m: any) => m.name)],
  ] as const) {
    try {
      const r = await call('Which models are loaded', origin + path, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return new Set(pick(r.data));
    } catch { /* not this server */ }
  }
  return new Set();
}

/** Look for a local server on the usual ports. */
export async function discover(): Promise<string | null> {
  const candidates = ['http://localhost:1234/v1', 'http://localhost:1235/v1', 'http://localhost:11434/v1', 'http://localhost:8080/v1'];
  const found = await Promise.all(candidates.map(async (url) => {
    try {
      const r = await call('Find a local model server', `${url}/models`, { signal: AbortSignal.timeout(1500) });
      return r.ok ? url : null;
    } catch {
      return null;
    }
  }));
  return found.find(Boolean) ?? null;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Everything sent to a model is recorded, so the Privacy panel can show it. */
export type SentLog = { at: number; trust: Trust; model: string; messages: ChatMessage[] };
let lastSent: SentLog | null = null;
const listeners = new Set<(l: SentLog) => void>();
export const onSent = (fn: (l: SentLog) => void) => (listeners.add(fn), () => listeners.delete(fn));
export const getLastSent = () => lastSent;

/** Ask for JSON that matches a schema. Retries once with the parse error if the model slips. */
export async function chatJson<T>(s: LlmSettings, messages: ChatMessage[], schema: { name: string; schema: object }, opts: { purpose: string; signal?: AbortSignal; /** Tags the request in the Logs, so a reply can show its own prompt. */ run?: string; /** Hears the reply as it is written. */ onText?: (soFar: string) => void }): Promise<T> {
  let attempt = messages;
  for (let i = 0; i < 2; i++) {
    const text = await chat(s, attempt, schema, i === 0 ? opts.purpose : `${opts.purpose} (retry: invalid JSON)`, opts.signal, opts.run, opts.onText);
    try {
      return parseJson<T>(text);
    } catch (e) {
      attempt = [...messages, { role: 'assistant', content: text }, { role: 'user', content: `That was not valid JSON (${(e as Error).message}). Reply with only the JSON object.` }];
    }
  }
  throw new Error('The model did not return valid JSON.');
}

/** How a reply is asked for: held to a schema, only as JSON, or in words with the schema in the prompt. */
type Format = 'schema' | 'json' | 'text';
/** What a server and model took after they refused the schema. For as long as the page is open. */
const formats = new Map<string, Format>();
const said = (r: CallResult) => (typeof r.data === 'string' ? r.data : JSON.stringify(r.data) ?? '');
/** LM Studio: "'response_format.type' must be 'json_schema' or 'text'". */
const onlySchemaOrText = (text: string) => /must be .{0,4}json_schema.{0,8}or.{0,4}text/i.test(text);
/** With no format to hold the reply, the prompt says what it has to look like. */
const withSchema = (messages: ChatMessage[], schema: object): ChatMessage[] => {
  const ask = `Reply with only one JSON object that matches this JSON schema, and nothing else:\n${JSON.stringify(schema)}`, [first, ...rest] = messages;
  return first?.role === 'system' ? [{ ...first, content: `${first.content}\n\n${ask}` }, ...rest] : [{ role: 'system', content: ask }, ...messages];
};

async function chat(s: LlmSettings, messages: ChatMessage[], schema: { name: string; schema: object } | undefined, purpose: string, signal?: AbortSignal, run?: string, onText?: (soFar: string) => void): Promise<string> {
  if (!s.model) throw new Error('Choose a model in Model settings.');
  lastSent = { at: Date.now(), trust: trustOf(s), model: s.model, messages };
  listeners.forEach((fn) => fn(lastSent!));
  // Streamed, so how long the model thought is known; the reply is read whole all the same.
  const body: Record<string, unknown> = { model: s.model, messages, temperature: 0.1, stream: true, stream_options: { include_usage: true } };
  const url = `${s.baseUrl.replace(/\/$/, '')}/chat/completions`;
  // Local reasoning models can be slow, but never wait forever.
  const timeout = AbortSignal.timeout(180_000);
  signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const post = (why: string, body: unknown, onText?: (soFar: string) => void) => call(purpose + why, url, { method: 'POST', headers: headers(s), body, signal, run, onText });

  const { stream_options: _, ...rest } = body, plain = { ...rest, stream: false };
  const ways: Record<Format, () => Promise<CallResult>> = {
    schema: () => post('', { ...body, ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: schema.name, strict: true, schema: schema.schema } } } : {}) }, onText),
    json: () => post(' (retry: plain JSON mode)', { ...plain, response_format: { type: 'json_object' } }),
    text: () => post(' (retry: no reply format)', { ...plain, messages: withSchema(messages, schema!.schema) }),
  };
  const server = `${s.baseUrl} ${s.model}`;
  let format: Format = (schema && formats.get(server)) || 'schema';
  let res = await ways[format](), failure = res;
  // Some servers don't support json_schema (or streaming options) yet, and LM Studio refuses json_object. Each step down asks
  // for less. The failure told is the first that isn't about the format: a later one only says that the fallback wasn't liked.
  while (schema && (res.status === 400 || res.status === 422) && format !== 'text' && !refusesModel(said(res))) {
    const about = refusesFormat(said(res));
    format = format === 'schema' && !onlySchemaOrText(said(res)) ? 'json' : 'text';
    res = await ways[format]();
    if (!res.ok && refusesFormat(said(failure)) && !refusesFormat(said(res))) failure = res;
    // Known for the next question, so that it isn't refused first each time.
    if (res.ok && about) formats.set(server, format);
  }
  if (!res.ok) throw new ModelError(failure.status, failure.data);
  // A stream that began well can still end in an error.
  if (res.data?.error && !res.split?.answer && !res.split?.fieldThinking) throw new ModelError(res.status, res.data);
  // The answer alone: thinking never reaches the JSON parser.
  const split = res.split ?? splitThinking(res.data?.choices?.[0]?.message ?? {});
  // Some servers (LM Studio with reasoning models) put structured output in the reasoning field and leave content empty.
  return split.answer || split.fieldThinking;
}

export function parseJson<T>(text: string): T {
  // Reasoning models may think out loud first; code fences are fine too.
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON object found');
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}
