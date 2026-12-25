// The DataPier end of MCP: while it is on, this tab takes Tool calls from agents on this computer, each through
// its own mcp/datapier-mcp.mjs, and runs them by the same rules as a connected model's.
import { create } from 'zustand';
import catalog from '../docs/tools.json';
import { OPEN_LINK, READ_DASHBOARD } from '../core/catalog';
import { withoutValues } from '../core/privacy';
import { describeDashboard, forModel } from '../llm/run';
import { agentCall, agentOpen } from './prompt';
import { useApp } from './store';

const PORTS = [4517, 4518, 4519, 4520, 4521];
const LOOK_EVERY = 4000;
/** An agent reads far more than the small local models `forModel` is sized for. */
const MOST = 12_000;

interface Agents {
  on: boolean;
  /** Agents may see values from the data. Off: names, types and counts only, as for a cloud model. */
  share: boolean;
  /** Who is connected, by port. */
  connected: Record<number, string>;
}

/** @guide agent-access 0
 * An agent may do what a connected model may, and never more.
 *
 * It sees the charts, the definitions, and the names, types and counts of columns. It doesn't see values from your data, not even in query results or error messages, until you turn on [[Show them values from my data]]. What it sees goes to the company behind it.
 */

/** Nothing is remembered: after a reload, the person turns it on again. */
export const useAgents = create<Agents>(() => ({ on: false, share: false, connected: {} }));

const offered = new Set(catalog.tools.filter((t) => t.who !== 'person').map((t) => t.id));

async function answer(agent: string, tool: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const { share } = useAgents.getState();
  if (!offered.has(tool)) return { ok: false, text: `There is no tool "${tool}" here. DataPier is version ${catalog.version}; the MCP server may be another one.` };
  const { phase, built, progress } = useApp.getState();
  if (phase === 'loading') return { ok: false, text: `DataPier is still opening a file (${progress}). Try again in a few seconds.` };
  try {
    if (tool === OPEN_LINK) {
      if (typeof args.link !== 'string') return { ok: false, text: 'Give the link to open as text, in "link".' };
      if (args.part != null && typeof args.part !== 'string') return { ok: false, text: 'Give the part as text, such as "default/train".' };
      const r = await agentOpen(agent, args.link, args.part as string | undefined);
      if (!r.ok) return { ok: false, text: share ? r.error : withoutValues(r.error, args) };
      if (r.waits) return { ok: true, text: 'Not opened yet: another file is open, so the person has to agree in DataPier first. Tell them it is waiting there, and do not call this again. Once they agree, dashboard_read shows the new file.' };
      return { ok: true, text: `Opened. The dashboard is ready:\n${describeDashboard(share)}` };
    }
    if (!built) return { ok: false, text: 'No file is open yet. Open one from a link with data_open, or ask the person to open one in DataPier.' };
    if (tool === READ_DASHBOARD) return { ok: true, text: describeDashboard(share) };
    const r = await agentCall(agent, tool, args);
    return r.ok ? { ok: true, text: forModel(tool, r.result, share, MOST) } : { ok: false, text: share ? r.error : withoutValues(r.error, args) };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { ok: false, text: share ? error : withoutValues(error, args) };
  }
}

const streams = new Map<number, EventSource>();
/** Keeps time in a worker: a hidden tab's own timers slow to one a minute, and this tab is hidden whenever the person is in their agent. */
let clock: Worker | null = null;
const setName = (port: number, name?: string) => useAgents.setState((s) => {
  const { [port]: _, ...rest } = s.connected;
  return { connected: name ? { ...rest, [port]: name } : rest };
});

function listen(port: number) {
  const base = `http://localhost:${port}`;
  const stream = new EventSource(`${base}/tab`);
  streams.set(port, stream);
  stream.onmessage = async ({ data }) => {
    const m = JSON.parse(data) as { type: 'agent'; name: string } | { type: 'replaced' } | { type: 'call'; id: number; tool: string; args: Record<string, unknown> };
    if (m.type === 'agent') return setName(port, m.name);
    // Another tab was turned on after this one; trying again would only take it back and forth.
    if (m.type === 'replaced') return disconnectAgents();
    const reply = await answer(useAgents.getState().connected[port] ?? 'An agent', m.tool, m.args);
    await fetch(`${base}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, ...reply }) }).catch(() => {});
  };
  stream.onerror = () => {
    stream.close();
    if (streams.get(port) !== stream) return;
    streams.delete(port);
    setName(port);
  };
}

/** @guide home 4 Bring your own AI
 * Claude can work on the dashboard you have open, with {{tools}} tools that are checked and can be undone. Your data's values stay hidden until you allow them. [Connect Claude](agents)
 *
 * ![The menu, with Claude connected](/agents.webp)
 */

/** @guide agents 20 2. Let it in
 * In DataPier, open [[Settings]] at the bottom left, then [[AI agents]], and turn on [[Let AI agents use this tab]]. You can open a file first, or let the agent open a link. If the browser asks to reach your local network, allow it. The page shows who is connected.
 *
 * ![The settings, with Claude connected](/agents.webp)
 *
 * Reloading the page turns it off again.
 */

/** @guide agents 35 Let it open a file
 * Give the agent a link: "open this CSV in DataPier: https://…". The [same links](data#from-a-link) work as on the start page, and your browser does the download.
 *
 * If a dashboard is already open, DataPier asks you first, in every [question mode](brief#how-much-datapier-asks), because the new file replaces it and [[Undo]] can't bring it back.
 *
 * An agent can't open a file from your computer. Drop that on the start page yourself.
 */

export function connectAgents() {
  if (useAgents.getState().on) return;
  useAgents.setState({ on: true });
  const look = () => PORTS.filter((p) => !streams.has(p)).forEach(listen);
  look();
  clock = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${LOOK_EVERY})`])));
  clock.onmessage = look;
}

export function disconnectAgents() {
  clock?.terminate();
  clock = null;
  const open = [...streams.values()];
  streams.clear();
  for (const s of open) s.close();
  useAgents.setState({ on: false, connected: {} });
}
