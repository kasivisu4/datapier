// The docs page. Tools come from the catalog and versions from CHANGELOG.md, so it can't fall behind the app.
import { StrictMode, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import './docs.css';
import catalogJson from './tools.json';
import changelog from '../../CHANGELOG.md?raw';
import { buildIndex, searchTools } from '../core/toolIndex';
import type { Catalog, CatalogTool } from '../core/catalog';
import { FEATURES, GROUPS } from './content';
import { argsOf } from './schemaText';

const catalog = catalogJson as unknown as Catalog;
const forAI = catalog.tools.filter((t) => t.who !== 'person'), forPeople = catalog.tools.filter((t) => t.who === 'person');
const index = buildIndex(forAI.map((t) => ({ ...t, keywords: [] })));
const app = import.meta.env.BASE_URL;
const server = new URL(`${app}datapier-mcp.mjs`, location.href).href;
const nameOf = (t: CatalogTool) => t.id.replace('.', '_');

const EFFECT = {
  read: { label: 'Only reads', tone: 'bg-good-soft text-good', about: 'changes nothing' },
  view: { label: 'Changes the view', tone: 'bg-[#e6f3ff] text-[#005bab]', about: 'how things look or are arranged, and which rows are shown' },
  meaning: { label: 'Changes meaning', tone: 'bg-warn-soft text-warn', about: 'what a number stands for. In Hybrid, the usual mode, it waits for your approval' },
} as const;

/** `code` and **bold**, the only marks the changelog uses inside a line. */
const inline = (text: string): ReactNode[] => text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((p, i) => (p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p));

function Code({ children, label }: { children: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { await navigator.clipboard.writeText(children); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return <div className="doc-code"><pre>{children}</pre><button onClick={() => void copy()} aria-label={`Copy ${label}`}>{copied ? 'Copied' : 'Copy'}</button></div>;
}

function Tool({ t }: { t: CatalogTool }) {
  const args = argsOf(t.args);
  return (
    <details className="doc-tool" id={nameOf(t)}>
      <summary>
        <code className="doc-name">{t.id}</code>
        <span className={`doc-tag ${EFFECT[t.effect].tone}`}>{EFFECT[t.effect].label}</span>
        {t.who === 'agent' && <span className="doc-tag bg-[#edf1f5] text-ink-2">MCP only</span>}
        <p>{t.summary}</p>
      </summary>
      <div className="doc-more">
        {t.who !== 'person' && <p>In MCP: <code>{nameOf(t)}</code></p>}
        {args.length ? (
          <div className="overflow-x-auto"><table>
            <thead><tr><th>Argument</th><th>Takes</th><th>Notes</th></tr></thead>
            <tbody>{args.map((a, i) => (
              <tr key={i}><td style={{ paddingLeft: 8 + a.depth * 16 }}><code>{a.name}</code>{!a.required && <span className="text-muted"> optional</span>}</td><td>{a.type}</td><td>{a.about}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <p>Takes no arguments.</p>}
        {t.examples.map((e) => <div key={e.prompt}><p>“{e.prompt}”</p><Code label="the example">{JSON.stringify(e.args, null, 2)}</Code></div>)}
      </div>
    </details>
  );
}

function Tools() {
  const [find, setFind] = useState('');
  const q = find.trim().toLowerCase();
  // Words people use, then plain letters, so half a name finds it too.
  const hits = q ? [...new Set([...searchTools(index, q, 8), ...forAI.filter((t) => t.id.toLowerCase().includes(q)).map((t) => t.id)])] : [];
  const groups = Object.keys(GROUPS).filter((g) => forAI.some((t) => t.group === g));
  return (
    <>
      <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a tool" placeholder={'Find a tool: "sort", "target line", "pin"…'} className="doc-find" />
      {q ? (
        <div aria-live="polite">{hits.length ? hits.map((id) => <Tool key={id} t={forAI.find((t) => t.id === id)!} />) : <p>No tool matches “{find}”.</p>}</div>
      ) : groups.map((g) => (
        <section key={g} id={`tools-${g}`}>
          <h3>{GROUPS[g].title}</h3>
          <p>{GROUPS[g].about}</p>
          {forAI.filter((t) => t.group === g).map((t) => <Tool key={t.id} t={t} />)}
        </section>
      ))}
    </>
  );
}

function Versions() {
  const [about, ...versions] = changelog.split(/^## /m);
  return (
    <>
      {about.split('\n').slice(1).filter((l) => l.trim() && !l.startsWith('What changed')).map((l) => (l.startsWith('- ') ? <li key={l}>{inline(l.slice(2))}</li> : <p key={l}>{inline(l)}</p>))}
      {versions.map((v, i) => {
        const [head, ...lines] = v.split('\n');
        const [version, date] = head.split(' — ');
        return (
          <section key={version} id={`v${version}`}>
            <h3>{version} <span className="font-normal text-muted">{date}{i === 0 && ' · this version'}</span></h3>
            {lines.join('\n').split(/^### /m).filter((x) => x.trim()).map((part) => {
              const [kind, ...items] = part.trim().split('\n');
              return <div key={kind}><h4>{kind}</h4><ul>{items.filter((x) => x.startsWith('- ')).map((x) => <li key={x}>{inline(x.slice(2))}</li>)}</ul></div>;
            })}
          </section>
        );
      })}
    </>
  );
}

const NAV = [['start', 'Get started'], ['features', 'Features'], ['tools', 'AI tools'], ['people', 'Only you can'], ['mcp', 'Connect with MCP'], ['versions', 'Versions']] as const;

function Docs() {
  return (
    <div className="doc">
      <header>
        <a href={app} className="font-semibold text-ink">DataPier</a><span>Docs</span>
        <a href="#versions" className="doc-tag bg-[#edf1f5] text-ink-2">v{catalog.version}</a>
        <a href={app} className="doc-open">Open the app</a>
      </header>
      <nav aria-label="On this page">{NAV.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
      <main>
        <h1>DataPier docs</h1>
        <p className="doc-lead">Load a file, get a linked dashboard, and change it by hand, in words, or with an AI agent. Your data stays in your browser unless you choose to share it.</p>

        <section id="start">
          <h2>Get started</h2>
          <ol>
            <li><a href={app}>Open the app</a> and drop in a file, paste a link, or use the sample.</li>
            <li>The first charts appear at once. Drag them, pull their edges, or click the pencil on one to change it.</li>
            <li>Type at the bottom to change something in words: “top 10”, “log scale”. For questions, connect a model from the menu at the top right.</li>
          </ol>
        </section>

        <section id="features">
          <h2>Features</h2>
          {FEATURES.map((f) => (
            <section key={f.title}><h3>{f.title}</h3><dl>{f.items.map(([name, what]) => <div key={name}><dt>{name}</dt><dd>{what}</dd></div>)}</dl></section>
          ))}
        </section>

        <section id="tools">
          <h2>AI tools</h2>
          <p>Everything an AI can do in DataPier is one of these {forAI.length} tools. The built-in model and MCP agents use the same ones, with the same checks, and you can undo any change they make to the dashboard.</p>
          <ul>{Object.values(EFFECT).map((e) => <li key={e.label}><span className={`doc-tag ${e.tone}`}>{e.label}</span> {e.about}.</li>)}</ul>
          <Tools />
        </section>

        <section id="people">
          <h2>Only you can</h2>
          <p>No AI is offered these, and one that asks is refused.</p>
          <dl>{forPeople.map((t) => <div key={t.id}><dt><code>{t.id}</code></dt><dd>{t.summary}</dd></div>)}</dl>
          <p>Loading a file, sharing, and the model, privacy and MCP settings aren’t tools at all.</p>
        </section>

        <section id="mcp">
          <h2>Connect with MCP</h2>
          <p>MCP lets an AI agent such as Claude use an app’s tools. DataPier’s MCP server is one small file that runs on your computer and passes the agent’s calls to the DataPier tab you have open. It works in desktop browsers; Chrome is the one it is tested in.</p>
          <p className="doc-flow">Claude → <b>datapier-mcp.mjs</b> on your computer → your open DataPier tab</p>
          <h3>Set it up</h3>
          <ol>
            <li><p><a href={server} download>Download datapier-mcp.mjs</a>. It needs <a href="https://nodejs.org">Node</a> 18 or newer, and nothing else. Or from a terminal:</p><Code label="the download command">{`curl -o ~/datapier-mcp.mjs ${server}`}</Code></li>
            <li>
              <p>Add it to your agent. For <b>Claude Code</b>:</p>
              <Code label="the Claude Code command">{'claude mcp add --scope user datapier -- node ~/datapier-mcp.mjs'}</Code>
              <p>For <b>Claude Desktop</b> and most others, add this to the MCP settings file, with the full path to where you saved it:</p>
              <Code label="the settings">{JSON.stringify({ mcpServers: { datapier: { command: 'node', args: ['/full/path/to/datapier-mcp.mjs'] } } }, null, 2)}</Code>
            </li>
            <li>In DataPier, load a file, open the menu at the top right, and turn on <b>Let AI agents use this tab</b>. If the browser asks to reach your local network, allow it.</li>
            <li>Ask your agent something like “What’s on my DataPier dashboard?”</li>
          </ol>
          <h3>What an agent can see and do</h3>
          <ul>
            <li>It can use the AI tools above, under the names shown as “In MCP”. The menu shows which agents are connected.</li>
            <li>It sees column names, types and counts, but no values from your data, unless you also turn on <b>Show them values from my data</b>. What it sees goes to the company behind the agent.</li>
            <li>Its changes follow your Question mode, as the built-in model’s do. Anything that needs your approval waits above the prompt bar.</li>
            <li>Both settings turn off when you reload the page.</li>
          </ul>
          <h3>If it doesn’t connect</h3>
          <ul>
            <li>Restart the agent after adding the server. The server starts with it.</li>
            <li>Keep the DataPier tab open. Only the tab turned on last is used.</li>
            <li>Some browsers don’t let a website reach your own computer. Try Chrome, or run DataPier locally.</li>
            <li>After DataPier gets a new version, download the file again so both know the same tools.</li>
          </ul>
        </section>

        <section id="versions"><h2>Versions</h2><Versions /></section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Docs /></StrictMode>);
