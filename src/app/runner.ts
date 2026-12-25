// The model runner: a small program on this computer that trains and predicts (runner/). DataPier saves data there over
// plain local HTTP, then calls its tools over MCP with only a reference to it (ADR 0003).
import { create } from 'zustand';
import type { DataRef, Job, SnapshotColumn } from '../core/training';
import { logStart } from './log';

const RUNNER = 'http://127.0.0.1:4531';
const CODE_KEY = 'datapier.runner.code';
const PROTOCOL = '2026-07-28';
declare const __PROJECT_FOLDER__: string;
/** The project's folder while developing, empty in a published build: then the command only works from that folder. */
export const FOLDER = __PROJECT_FOLDER__;
export const RUNNER_COMMAND = `uv run --project ${FOLDER ? `"${FOLDER}/runner"` : 'runner'} datapier-runner`;
export const DELETE_COMMAND = `${RUNNER_COMMAND} delete --all`;

/** Kept for this tab only: other pages of the same site could read a longer-lived one. */
let code = typeof sessionStorage === 'undefined' ? '' : sessionStorage.getItem(CODE_KEY) ?? '';

interface Runner {
  status: 'off' | 'checking' | 'ok';
  /** Why it isn't connected. */
  problem?: 'missing' | 'port' | 'code' | 'blocked';
  error?: string;
  /** Where it keeps training data and models on this computer. */
  folder?: string;
  /** How many snapshots, predictions and models are in that folder. */
  kept?: number;
  /** The model being trained, or the last one. */
  job?: Job;
}
export const useRunner = create<Runner>(() => ({ status: 'off' }));

/** @guide privacy 20 Predictions
 * Predictions are made by a model runner, a program you start on your own computer. For a forecast, DataPier sends it a number for each month, or a few for each group of rows, never the rows themselves, and the runner deletes them when it stops.
 */

/** @guide prompts 40 Predict what comes next
 * Ask "what will sales be in the next 3 months?" and the model runner works it out. The AI chooses what to predict, and the numbers never come from the AI.
 *
 * In a copy of DataPier's code, start the runner and leave it open:
 *
 * ```bash
 * uv run --project runner datapier-runner
 * ```
 *
 * The first start downloads about 1.3 GB, mostly AutoGluon. It prints a code. Paste it under [[Predictions]], in [[Settings]] with the AI agents. If the browser asks to reach your local network, allow it.
 *
 * Every prediction has a range, and says how far off the same method was on your own past data. Simple methods and AutoGluon are both tried there, and the closest one is used. The runner needs 12 whole periods, and predicts at most a third as many as it has.
 */

/**
 * Whether the browser lets this page reach programs on this computer. Chrome asks the person first, for a site that
 * isn't on this computer itself; a page should say so before that question appears.
 */
export async function mayReach(): Promise<'yes' | 'ask' | 'no'> {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return 'yes';
  for (const name of ['loopback-network', 'local-network-access']) {
    const state = await navigator.permissions.query({ name: name as PermissionName }).then((p) => p.state, () => null);
    if (state) return state === 'granted' ? 'yes' : state === 'denied' ? 'no' : 'ask';
  }
  return 'yes'; // a browser without this permission doesn't ask
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(RUNNER + path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') throw new Error('The model runner took too long to answer.');
    const blocked = await mayReach() !== 'yes';
    useRunner.setState({ status: 'off', problem: blocked ? 'blocked' : 'missing' });
    throw new Error(blocked ? 'The browser blocked access to programs on this computer.' : `No model runner answers on this computer. Start it with: ${RUNNER_COMMAND}`);
  }
  if (r.status === 401) {
    useRunner.setState({ status: 'off', problem: 'code' });
    throw new Error('That is not the code the model runner printed.');
  }
  if (!r.ok) throw new Error(`The model runner refused (${r.status}). ${(await r.text()).slice(0, 200)}`);
  return r;
}

export async function connectRunner(typed?: string): Promise<void> {
  if (typed != null) code = typed.trim();
  if (!code) return;
  useRunner.setState({ status: 'checking', error: undefined, problem: undefined });
  try {
    const { name, folder, kept } = await send('/hello').then((r) => r.json()).catch((e) => {
      // Something answered, but not as the runner does.
      if (!useRunner.getState().problem) useRunner.setState({ problem: 'port' });
      throw e;
    });
    if (name !== 'datapier-runner') {
      useRunner.setState({ problem: 'port' });
      throw new Error('Another program answers on the model runner\'s port.');
    }
    sessionStorage.setItem(CODE_KEY, code);
    useRunner.setState({ status: 'ok', folder, kept });
  } catch (e) {
    useRunner.setState({ status: 'off', error: e instanceof Error ? e.message : String(e) });
  }
}

export function disconnectRunner() {
  code = '';
  sessionStorage.removeItem(CODE_KEY);
  useRunner.setState({ status: 'off', problem: undefined, error: undefined, folder: undefined, kept: undefined });
}

/** After a reload: connect again if a code was pasted in this tab, unless that would make the browser ask something. */
export async function reconnectRunner(): Promise<void> {
  if (code && await mayReach() === 'yes') await connectRunner();
}

/** A reload keeps the code but not the connection, and the runner may have been restarted since. */
async function connected() {
  if (useRunner.getState().status !== 'ok') await connectRunner();
  if (useRunner.getState().status !== 'ok') {
    throw new Error(`No model runner is connected, so nothing can be predicted. The person can start one with the command under Predictions in Settings, at the bottom left, and paste the code it prints there.`);
  }
}

/** Save data beside the runner and get the reference that stands for it. Without `keep`, it is gone when the runner stops. */
export async function saveSnapshot(columns: SnapshotColumn[], csv: BlobPart, keep = false): Promise<DataRef> {
  await connected();
  const described = columns.map(({ name, type }) => ({ name, type }));
  const done = logStart({ kind: 'tool', source: 'Model runner', title: 'save data', request: { columns: described, kept: keep } });
  try {
    const ref: DataRef = await (await send(`/snapshots${keep ? '?keep=true' : ''}`, {
      method: 'POST', body: new Blob([csv]), headers: { 'Content-Type': 'text/csv', 'X-Columns': encodeURIComponent(JSON.stringify(described)) },
    })).json();
    if (keep) useRunner.setState((s) => ({ kept: (s.kept ?? 0) + 1 }));
    done({ response: ref });
    return ref;
  } catch (e) {
    done({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/** Run one of the runner's MCP tools. The log says what was asked and how it went, without values from the data. */
export async function callRunner<T>(tool: string, args: Record<string, unknown>): Promise<T> {
  await connected();
  const message = {
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: tool, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'datapier', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } },
  };
  const { row, ...plain } = args;
  const done = logStart({ kind: 'tool', source: 'Model runner (MCP)', title: tool, request: { tool, arguments: { ...plain, ...(row ? { row: '(one case, not logged)' } : {}) } } });
  try {
    const reply = await (await send('/mcp', {
      method: 'POST', body: JSON.stringify(message),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL, 'Mcp-Method': 'tools/call', 'Mcp-Name': tool },
    })).json();
    if (reply.error) throw new Error(reply.error.message);
    const text = reply.result.content?.[0]?.text ?? '';
    if (reply.result.isError) throw new Error(text.replace(/^Error executing tool \w+: /, ''));
    const result = reply.result.structuredContent ?? JSON.parse(text);
    done({ response: { fields: Object.keys(result) } });
    return result as T;
  } catch (e) {
    done({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}
