#!/usr/bin/env node
// Drives DataPier the way a person does: starts its own dev server and headless Chrome, loads the sample
// loans, clicks the real tile menus, and compares what is drawn with numbers worked out from the CSV.
// No dependencies beyond the repo's own. Usage: see SKILL.md, or run with --help.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loansTruth } from '../../../scripts/loans-truth.mjs';
import { fakeCloud } from './fake-cloud.mjs';
import { checkPeople } from './people.mjs';
import { checkProducts } from './products.mjs';
import { checkPublishing } from './publish.mjs';
import { checkReading } from './read.mjs';
import { checkGovernance } from './govern.mjs';
import { checkDiscussion } from './discussion.mjs';
import { checkDataLayer } from './datalayer.mjs';
import { checkSources } from './sources.mjs';
import { checkOwning } from './own.mjs';
import { checkStory, readerModel } from './story.mjs';
import { checkDemo } from './demo.mjs';
import { fakeWeb } from './fake-web.mjs';
import { checkFiles, PARQUET } from './files.mjs';
import { checkEditor } from './edit.mjs';
import { checkZoom } from './zoom.mjs';
import { checkLoading, fakeModel } from './loading.mjs';
import { checkDatasets } from './datasets.mjs';
import { checkDashboard } from './dashboard.mjs';
import { benchLoad, summarise, machine } from './bench.mjs';
import { checkSmooth } from './smooth.mjs';
import { checkPalettes } from './palettes.mjs';
import { checkAgents } from './agents.mjs';
import { checkDocs, takePictures } from './docs.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CSV = join(REPO, 'public/sample/loans.csv');
const [command = 'help', ...rest] = process.argv.slice(2);
const opt = (name) => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Where a model may be listening: a run never talks to the person's own. */
const MODELS = ['*://localhost:1234/*', '*://localhost:11434/*', '*://localhost:8080/*'];

const CHARTS = {
  'Default rate by month': 'rate_by_month',
  'Default rate by grade': 'rate_by_grade',
  'Amount lent by state': 'lent_by_state',
  'Loans by interest rate': 'int_rate_hist',
};
/** Menu rows and their buttons, by the words on screen. The first is where each case starts from. */
const ROWS = {
  Chart: ['Bars', 'Dots'], Values: ['As is', 'vs average'], Scale: ['Linear', 'Square root', 'Log'],
  Show: ['All', 'Top 10', '15', '25'], Sort: ['Label', 'Value'], Labels: ['Auto', 'Rotate', 'Hide'],
};

/** A chart's number as it is written on it. */
const withUnit = (id, n) => (id === 'lent_by_state' ? `$${n}M` : id.startsWith('rate_') ? `${n}%` : n);

// ---------- Launch and teardown ----------

function findChrome() {
  const cache = join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : '.cache', 'ms-playwright');
  const shells = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).flatMap((d) =>
    readdirSync(join(cache, d)).map((p) => join(cache, d, p, 'chrome-headless-shell'))) : [];
  const found = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', ...shells].find((p) => p && existsSync(p));
  if (!found) throw new Error('No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.');
  return found;
}

const freePort = () => new Promise((ok, no) => {
  const s = createServer().on('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

const children = [];
const closers = [];
let profile;
async function stopAll() {
  await Promise.all(children.splice(0).map((c) => c.exitCode != null || c.signalCode ? null : new Promise((done) => {
    const hard = setTimeout(() => c.kill('SIGKILL'), 3000);
    c.once('exit', () => { clearTimeout(hard); done(); });
    c.kill('SIGTERM');
  })));
  for (const close of closers.splice(0)) close();
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => void stopAll().then(() => process.exit(130)));

async function until(what, fn, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(100);
  }
}

async function launch({ signedOut = false } = {}) {
  if (!existsSync(CSV)) throw new Error('public/sample/loans.csv is missing. Run: pnpm sample');
  if (!existsSync(join(REPO, 'public/duckdb/duckdb-base.wasm'))) throw new Error('public/duckdb is missing. Run: node scripts/setup-duckdb.mjs');
  const port = await freePort();
  // The published site can't use threads, so its engine is the single-threaded one.
  const url = `http://localhost:${port}/${rest.includes('--single-thread') ? '?single-thread' : ''}`;
  // Accounts, workspaces and sharing go to a stand-in on this machine: a run never reaches, or fills, the real project.
  const cloud = await fakeCloud();
  closers.push(cloud.close);
  const server = spawn(process.execPath, [join(REPO, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VITE_SUPABASE_URL: cloud.url, VITE_SUPABASE_KEY: 'test' } });
  children.push(server);
  let log = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; });
  await until(`the dev server on ${port}`, async () => {
    if (server.exitCode != null) throw new Error(log);
    return (await (await fetch(url)).text()).includes('<title>DataPier');
  }).catch((e) => { throw new Error(`${e.message}\n${log}`); });

  profile = mkdtempSync(join(tmpdir(), 'verify-datapier-chrome-'));
  const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-features=BackForwardCache', '--window-size=1280,1000', 'about:blank'], { stdio: 'ignore' });
  children.push(chrome);
  const cdpPort = await until('Chrome', () => readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const target = await until('a Chrome tab', async () => (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find((t) => t.type === 'page'));
  const page = await connect(target.webSocketDebuggerUrl);
  await page.send('Page.enable');
  // Colors and pictures don't depend on the theme of the computer this runs on.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await page.send('Runtime.enable');
  await page.send('Network.enable');
  // No model: the Brief is drafted by fixed rules, so every run starts from the same numbers.
  // `--model` lets it use the one running on this computer, to see what a real model does.
  if (!process.argv.includes('--model')) await page.send('Network.setBlockedURLs', { urls: MODELS });
  await page.send('Emulation.setDeviceMetricsOverride', { width: Number(opt('width') ?? 1280), height: Number(opt('height') ?? 1000), deviceScaleFactor: 1, mobile: false });
  // Someone who signed in earlier, in a workspace of their own. The people command signs in on screen instead.
  if (!signedOut) {
    await cloud.act('owner', 'create_workspace', { name: 'Test team' });
    // The account's copy of the work goes with the browser's.
    page.beforeVisit(() => cloud.db.query('delete from public.works'));
    await page.send('Page.navigate', { url: `${url}favicon.svg` });
    await until('the site', () => page.eval(`location.href.endsWith('favicon.svg')`));
    await page.eval(await cloud.signedIn('owner'));
  }
  await page.send('Page.navigate', { url });
  if (signedOut) await until('the sign-in screen', () => page.eval(`document.body.innerText.includes('Continue with')`));
  else await until('the start page', () => page.eval(`!!document.querySelector('button') && document.body.innerText.includes('Use sample lending data')`));
  return { page, url, cloud };
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Could not connect to Chrome.')); });
  let n = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? `${m.params.exceptionDetails.text} ${m.params.exceptionDetails.exception?.value ?? ''}`);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.description ?? a.value).join(' '));
    if (m.method === 'Target.attachedToTarget') void watch(m.params.sessionId).catch(() => {}).then(() => send('Runtime.runIfWaitingForDebugger', {}, m.params.sessionId)).catch(() => {});
    if (m.method === 'Network.requestWillBeSent' && /^(http|ws)/.test(m.params.request.url)) {
      if (m.sessionId) seen.workers.push(m.params.request.url);
      if (!['localhost', '127.0.0.1'].includes(new URL(m.params.request.url).hostname)) seen.others.push(m.params.request.url);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++n, { ok, no }); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
  // Addresses asked for: by workers, where DuckDB runs, and by anyone outside this machine.
  const seen = { workers: [], others: [] };
  // Workers start paused, so that none of their requests are missed.
  const watch = async (sessionId) => {
    await send('Network.enable', {}, sessionId);
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
  };
  // The app keeps its work in the browser. Every visit starts without it, so each check begins at the start page; a
  // reload (location.reload) keeps it. Left first, because the open page saves once more as it goes.
  let onVisit = async () => {};
  const visit = async (params) => {
    const { origin, protocol } = new URL(params.url);
    if (!protocol.startsWith('http')) return send('Page.navigate', params);
    await send('Page.navigate', { url: 'about:blank' });
    await sleep(150);
    await send('Storage.clearDataForOrigin', { origin, storageTypes: 'indexeddb' });
    await onVisit();
    return send('Page.navigate', params);
  };
  return {
    send: (method, params, sessionId) => (method === 'Page.navigate' ? visit(params) : send(method, params, sessionId)), errors, seen, watchHosts: () => watch(), beforeVisit: (fn) => { onVisit = fn; },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async click(x, y) {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
    },
  };
}

// ---------- Driving: find things by their words, click with real mouse events ----------

/** In the page: the card with this title, and a button's position after scrolling to it. */
const IN_PAGE = `
  window.__card = (title) => [...document.querySelectorAll('section')].find((s) => s.querySelector('h3')?.textContent.trim() === title);
  window.__at = (el) => {
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const top = document.elementFromPoint(x, y);
    return { x, y, covered: !(el === top || el.contains(top)) };
  };
  window.__editor = (title) => [...document.querySelectorAll('aside[data-for]')].find((d) => !title || d.dataset.for === window.__card(title)?.dataset.tile);
  // A histogram has a Scale for its numbers and one for its rows; the last is the one its bars are drawn on.
  window.__row = (title, row) => [...(window.__editor(title)?.querySelectorAll('span') ?? [])].findLast((s) => s.textContent === row)?.parentElement;
  window.__menu = (title) => Object.fromEntries(${JSON.stringify(Object.keys(ROWS))}.flatMap((row) => {
    const picked = [...(window.__row(title, row)?.querySelectorAll('button') ?? [])].find((b) => b.getAttribute('aria-pressed') === 'true');
    return window.__row(title, row) ? [[row, picked?.textContent ?? null]] : [];
  }));`;

async function clickOn(page, what, expr) {
  const p = await until(what, async () => { const q = await page.eval(`window.__at(${expr})`); return q && !q.covered && q; }, 8000);
  await page.click(p.x, p.y);
}
/** A button by its words, one on screen before a hidden twin. A leading symbol ("↶ Undo") doesn't count. */
const button = (text) => `(() => { const all = [...document.querySelectorAll('button, summary')].filter((b) => b.textContent.replace(/^[^\\p{L}\\p{N}]+/u, '').trim() === ${JSON.stringify(text)}); return all.find((b) => b.getClientRects().length) ?? all[0]; })()`;

/** Choose from a drop-down by its label and the words in it. */
const pickFrom = (page, label, choice) => page.eval(`(() => {
  const s = document.querySelector('select[aria-label=${JSON.stringify(label)}]');
  const o = s && [...s.options].find((x) => x.textContent === ${JSON.stringify(choice)});
  if (!o) throw new Error('No ' + ${JSON.stringify(`"${choice}" in "${label}"`)});
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value);
  s.dispatchEvent(new Event('change', { bubbles: true }));
})()`);

/** Every chart is drawn: none is still a sketch. */
const DRAWN = `!!document.querySelector('.mosaic-chart svg:not(.sketch)') && !document.querySelector('.sketch')`;

/** Load your own file instead of the sample, when `--file` names one. */
async function loadFile(page, path) {
  await page.eval(IN_PAGE);
  const { result } = await page.send('Runtime.evaluate', { expression: 'document.querySelector("input[type=file]")' });
  await page.send('DOM.setFileInputFiles', { files: [resolve(path)], objectId: result.objectId });
  await until('the dashboard', () => page.eval(DRAWN), 60_000);
  // --brief "Main measure=Price|Category=Region": fill the Brief's drop-downs first.
  for (const pair of (opt('brief') ?? '').split('|').filter(Boolean)) {
    const [label, choice] = pair.split('=').map((x) => x.trim());
    const list = `document.querySelector('select[aria-label=${JSON.stringify(label)}]')`;
    await until(`"${choice}" in "${label}"`, () => page.eval(`!!${list} && [...${list}.options].some((o) => o.textContent === ${JSON.stringify(choice)})`));
    await pickFrom(page, label, choice);
    await until(`"${label}" set to "${choice}"`, () => page.eval(`${list}?.selectedOptions[0]?.textContent === ${JSON.stringify(choice)}`));
    await sleep(800);
  }
  await until('the dashboard', () => page.eval(DRAWN), 60_000);
  await sleep(1500);
}

async function loadSample(page) {
  await page.eval(IN_PAGE);
  await clickOn(page, '"Use sample lending data"', button('Use sample lending data'));
  await until('the dashboard', () => page.eval(`${JSON.stringify(Object.keys(CHARTS))}.every((t) => window.__card(t)?.querySelector('.mosaic-chart svg:not(.sketch)')) && !document.querySelector('.sketch')`), 60_000);
}

/** Open a chart's editor on one tab, or close it. It covers the dashboard, so another chart's is closed first. */
async function openMenu(page, title, open = true, tab = 'Data') {
  const mine = `!!window.__editor(${JSON.stringify(title)})`, any = '!!window.__editor()';
  if ((await page.eval(any)) && !(open && (await page.eval(mine)))) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until('the open editor to close', async () => !(await page.eval(any)), 5000);
  }
  if (!open) return;
  if (!(await page.eval(mine))) {
    await clickOn(page, `the ${title} Edit button`, `window.__card(${JSON.stringify(title)}).querySelector('[aria-label="Tile options"]')`);
    await until('the editor', () => page.eval(mine), 5000);
  }
  await openTab(page, tab);
}

const TAB = (name) => `[...document.querySelectorAll('aside[data-for] [role=tab]')].find((t) => t.textContent.startsWith(${JSON.stringify(name)}))`;
async function openTab(page, name) {
  if (!(await page.eval(`!!${TAB(name)}`)) || (await page.eval(`${TAB(name)}.getAttribute('aria-selected') === 'true'`))) return;
  await clickOn(page, `the ${name} tab`, TAB(name));
  await until(`the ${name} tab`, () => page.eval(`${TAB(name)}.getAttribute('aria-selected') === 'true'`), 3000);
}
/** Turn to the tab of the open editor that has this control. */
async function reveal(page, expr) {
  for (const name of ['', 'Data', 'Mark', 'Style', 'Filter']) {
    if (name) await openTab(page, name);
    if (await page.eval(`!!(${expr})`)) return;
  }
}

const ROW_TAB = { Chart: 'Mark', Values: 'Data', Show: 'Data', Sort: 'Data', Scale: 'Style', Labels: 'Style' };
/** What every tab of the options shows as picked. */
async function readMenu(page, title) {
  const all = {};
  for (const tab of ['Mark', 'Data', 'Style']) { await openTab(page, tab); const m = await page.eval(`window.__menu(${JSON.stringify(title)})`); for (const [r, v] of Object.entries(m)) if (ROW_TAB[r] === tab) all[r] = v; }
  return all;
}

/** Pick options until the menu shows them. Rows a chart doesn't offer are reported, not skipped silently. */
async function choose(page, title, want) {
  await openMenu(page, title);
  const t = JSON.stringify(title);
  const missing = [];
  for (const [row, option] of Object.entries(want)) {
    await openTab(page, ROW_TAB[row]);
    const menu = await page.eval(`window.__menu(${t})`);
    if (!(row in menu)) { missing.push(row); continue; }
    if (menu[row] === option) continue;
    await clickOn(page, `${title} → ${row} → ${option}`, `[...window.__row(${t}, ${JSON.stringify(row)}).querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(option)})`);
    await sleep(60);
  }
  return missing;
}

/** What is on screen in one card: marks, axis names, the zero line, the legend and any error. */
const READ = (title) => `(() => {
  const card = window.__card(${JSON.stringify(title)});
  const svg = card.querySelector('.mosaic-chart svg:not(.sketch)');
  const text = card.innerText.replace(/\\s+/g, ' ');
  if (!svg) return { text, marks: [] };
  const o = svg.getBoundingClientRect();
  const box = (el) => { const r = el.getBoundingClientRect(); return { x0: r.left - o.left, x1: r.right - o.left, y0: r.top - o.top, y1: r.bottom - o.top }; };
  const all = (label, tag) => [...svg.querySelectorAll('g[aria-label="' + label + '"] ' + tag)];
  const names = (ch) => all(ch + '-axis tick label', 'text').map((e) => ({ text: e.textContent, ...box(e) }));
  const line = svg.querySelector('g[aria-label=line] path')?.getAttribute('d');
  const kind = all('dot', 'circle').length ? 'dot' : all('bar', 'rect').length ? 'bar' : all('rect', 'rect').length ? 'rect' : line ? 'line' : null;
  const marks = kind === 'line' ? [...line.matchAll(/(-?[\\d.]+),(-?[\\d.]+)/g)].map((m) => ({ x0: +m[1], x1: +m[1], y0: +m[2], y1: +m[2] }))
    : kind ? all(kind, kind === 'dot' ? 'circle' : 'rect').map(box) : [];
  return { text, kind, marks, width: o.width, height: o.height, x: names('x'), y: names('y'), rules: all('rule', 'line').map(box), labels: all('text', 'text').map((e) => ({ text: e.textContent, ...box(e) })) };
})()`;

/**
 * The cards as a person sees them: rows, each with its columns, each with its charts from top to bottom.
 * Cards that overlap up and down are in one row; in a row, cards with the same left edge are a column.
 */
const CARDS = `
  const grid = document.querySelector('section[data-tile]').parentElement;
  const g = grid.getBoundingClientRect();
  const cards = [...grid.querySelectorAll(':scope > section[data-tile]')].map((el) => ({ title: el.querySelector('h3').textContent, r: el.getBoundingClientRect(), svg: el.querySelector('.mosaic-chart svg:not(.sketch)')?.getBoundingClientRect(), w: el.clientWidth }))
    .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
  const rows = [];
  for (const c of cards) {
    const row = rows.at(-1);
    if (row && c.r.top < Math.max(...row.map((x) => x.r.bottom)) - 2) row.push(c); else rows.push([c]);
  }
  const seen = rows.map((row) => {
    const columns = new Map();
    for (const c of row) { const at = [...columns.keys()].find((x) => Math.abs(x - c.r.left) < 2) ?? c.r.left; columns.set(at, [...(columns.get(at) ?? []), c]); }
    return [...columns.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  });`;

/** "A + B over C / D": B sits over C beside A, then D in a row of its own. */
const ROWS_SHOWN = `(() => { ${CARDS}
  return seen.map((row) => row.map((c) => c.map((x) => x.title).join(' over ')).join(' + ')).join(' / ');
})()`;

/** What is wrong with how the cards sit: on each other, floating, off the page, or side by side with plots that aren't level. Empty spaces are allowed. */
const ARRANGED = `(() => { ${CARDS}
  const out = [];
  for (const c of cards) {
    if (c.r.left < g.left - 1 || c.r.right > g.right + 1) out.push('off the page: ' + c.title);
    if (c.svg && c.svg.right > c.r.right + 1) out.push('a plot wider than its card: ' + c.title);
    if (c.svg && c.svg.bottom > c.r.bottom + 1) out.push('a plot taller than its card: ' + c.title);
    const over = cards.filter((o) => o !== c && o.r.left < c.r.right - 2 && c.r.left < o.r.right - 2);
    for (const o of over) if (o.r.top < c.r.bottom - 2 && c.r.top < o.r.bottom - 2) out.push(c.title + ' covers ' + o.title);
    if (Math.abs(c.r.top - g.top) > 2 && !over.some((o) => Math.abs(c.r.top - o.r.bottom - 16) < 2)) out.push('floating: ' + c.title);
    for (const o of cards) if (o !== c && o.svg && c.svg && Math.abs(o.r.top - c.r.top) < 2 && Math.abs(o.r.bottom - c.r.bottom) < 2 && (Math.abs(o.svg.top - c.svg.top) > 1.5 || Math.abs(o.svg.bottom - c.svg.bottom) > 1.5)) out.push('plots that do not line up: ' + c.title + ' + ' + o.title);
  }
  return out;
})()`;
/** Each card's size, to tell which ones a gesture changed. */
const SIZES = `(() => Object.fromEntries([...document.querySelectorAll('section[data-tile]')].map((el) => { const r = el.getBoundingClientRect(), p = el.querySelector('.mosaic-chart svg:not(.sketch)')?.getBoundingClientRect(); return [el.querySelector('h3').textContent, [r.width, r.height, p?.width, p?.height].map((x) => Math.round(x ?? 0)).join('x')]; })))()`;

// ---------- Checks ----------

const symlog = (v) => Math.sign(v) * Math.log1p(Math.abs(v));

/** The largest distance, in pixels, between where marks are and where a straight scale would put them. */
function misfit(px, v) {
  const n = v.length, mx = v.reduce((a, b) => a + b, 0) / n, my = px.reduce((a, b) => a + b, 0) / n;
  const k = v.reduce((a, x, i) => a + (x - mx) * (px[i] - my), 0) / v.reduce((a, x) => a + (x - mx) ** 2, 0);
  return { k, off: Math.max(...v.map((x, i) => Math.abs(px[i] - (my + k * (x - mx))))) };
}

function problems(title, want, seen, menu, truth) {
  const out = [];
  const id = CHARTS[title];
  const t = truth[id];
  if (/could not be drawn|can.t be drawn/.test(seen.text)) return [`the card shows an error: ${seen.text.slice(0, 300)}`];
  if (!seen.marks.length) return ['nothing is drawn'];
  for (const [row, option] of Object.entries(want)) if (row in menu && menu[row] !== option) out.push(`the menu shows ${row}: ${menu[row]} after picking ${option}`);

  const category = id === 'rate_by_grade' || id === 'lent_by_state';
  const relative = category && want.Values === 'vs average';
  const dots = category && want.Chart === 'Dots';
  // Dots don't need a zero, so theirs is a true log, unless they are differences.
  const spread = want.Scale === 'Log' ? (dots && !relative ? Math.log10 : symlog) : want.Scale === 'Square root' ? (x) => Math.sign(x) * Math.sqrt(Math.abs(x)) : (x) => x;
  if (category && seen.kind !== (dots ? 'dot' : 'bar')) out.push(`drawn as ${seen.kind}, not ${dots ? 'dots' : 'bars'}`);

  // Nothing may leave the drawing: a bar that does runs over the legend and the next card.
  const spill = seen.marks.filter((m) => m.x0 < -1 || m.y0 < -1 || m.x1 > seen.width + 1 || m.y1 > seen.height + 1).length;
  if (spill) out.push(`${spill} of ${seen.marks.length} marks run outside the chart`);

  const zero = relative ? t.zero : 0;
  const ranked = Object.entries(t.values).map(([c, v]) => [c, v - zero]);
  let expected = ranked;
  const limit = category ? { 'Top 10': 10, 15: 15, 25: 25 }[want.Show] : undefined;
  if (limit) expected = [...ranked].sort((a, b) => b[1] - a[1]).slice(0, limit);
  if (seen.marks.length !== expected.length) return [...out, `${seen.marks.length} marks drawn, expected ${expected.length}`];

  // Rotate turns the labels; it doesn't turn the bars.
  const sideways = category && (dots || id === 'lent_by_state');
  const mid = (m) => (sideways ? (m.y0 + m.y1) / 2 : (m.x0 + m.x1) / 2);
  const marks = [...seen.marks].sort((a, b) => mid(a) - mid(b));
  const names = (sideways ? seen.y : seen.x).map((n) => ({ ...n, at: sideways ? (n.y0 + n.y1) / 2 : (n.x0 + n.x1) / 2 }));
  const byValue = [...expected].sort((a, b) => b[1] - a[1]);
  const inOrder = !category ? expected : sideways || want.Sort === 'Value' ? byValue : expected;

  if (category && want.Labels !== 'Hide') {
    const shown = marks.map((m) => names.reduce((best, n) => (Math.abs(n.at - mid(m)) < Math.abs(best.at - mid(m)) ? n : best), names[0])?.text);
    if (shown.join() !== inOrder.map(([c]) => c).join()) out.push(`categories read ${shown.join(' ')}, expected ${inOrder.map(([c]) => c).join(' ')}`);
  }
  if (category && want.Labels === 'Hide' && names.length) out.push('category labels are still there after Hide');

  // Where each mark ends must follow its value, on the scale that was picked.
  const rule = relative ? seen.rules[0] : null;
  if (relative && !rule) return [...out, 'no zero line'];
  const base = rule ? (sideways ? rule.x0 : rule.y0) : sideways ? Math.min(...marks.map((m) => m.x0)) : Math.max(...marks.map((m) => m.y1));
  const end = (m) => {
    if (seen.kind === 'dot') return (m.x0 + m.x1) / 2;
    const [a, b] = sideways ? [m.x0, m.x1] : [m.y0, m.y1];
    return Math.abs(a - base) > Math.abs(b - base) ? a : b;
  };
  const px = marks.map(end), v = inOrder.map(([, x]) => spread(x));
  const fit = misfit(px, v);
  if (fit.off > 2.5) out.push(`marks are up to ${fit.off.toFixed(1)}px from their values`);
  if (sideways ? fit.k < 0 : fit.k > 0) out.push('larger values point the wrong way');
  if (relative) {
    const beyond = (m) => (sideways ? end(m) - base : base - end(m));
    const wrong = marks.filter((m, i) => Math.abs(inOrder[i][1]) > 0.5 && Math.sign(beyond(m)) !== Math.sign(inOrder[i][1])).length;
    if (wrong) out.push(`${wrong} marks are on the wrong side of zero`);
  }

  if (category) {
    const num = (x) => x.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (!relative) {
      const at = `┄ Average ${withUnit(id, num(t.zero))}`;
      const line = seen.labels.find((l) => l.text === at);
      if (!line) out.push(`no line labelled "${at}" on the chart (found: ${seen.labels.map((l) => l.text).join(', ') || 'none'})`);
      else if (line.x0 < -1 || line.x1 > seen.width + 1 || line.y0 < -1) out.push('the average label runs outside the chart');
      // The line must sit where its value belongs on the marks' own scale.
      const rl = seen.rules[0], x = spread(t.zero);
      const mv = v.reduce((a, b) => a + b, 0) / v.length, mp = px.reduce((a, b) => a + b, 0) / px.length;
      const where = mp + fit.k * (x - mv);
      if (rl && Math.abs((sideways ? rl.x0 : rl.y0) - where) > 2.5) out.push(`the average line is ${Math.abs((sideways ? rl.x0 : rl.y0) - where).toFixed(1)}px from its value`);
    }
    const legend = relative ? `Zero is the ${id === 'lent_by_state' ? 'average per addr_state' : 'overall value'} · ${withUnit(id, num(t.zero))}` : null;
    if (legend && !seen.text.includes(legend)) out.push(`the legend doesn't say "${legend}"`);
    const total = ranked.length;
    const note = limit && limit < total ? `The ${limit} largest of ${total} categories.` : null;
    if (note && !seen.text.includes(note)) out.push(`the card doesn't say "${note}"`);
    if (!note && / largest of /.test(seen.text)) out.push('the card says some categories are left out, but all are drawn');
  }
  return out;
}

// ---------- Commands ----------

/** Chart × Values × Scale in full, and every other option on top of each of those. */
function cases(title) {
  const base = Object.fromEntries(Object.entries(ROWS).map(([k, v]) => [k, v[0]]));
  const category = title === 'Default rate by grade' || title === 'Amount lent by state';
  const rows = category ? Object.keys(ROWS).filter((r) => r !== 'Sort' || title === 'Default rate by grade') : ['Scale'];
  const start = Object.fromEntries(rows.map((r) => [r, base[r]]));
  const out = [];
  for (const Chart of category ? ROWS.Chart : [null]) for (const Values of category ? ROWS.Values : [null]) for (const Scale of ROWS.Scale) {
    const core = { ...start, ...(category ? { Chart, Values } : {}), Scale };
    out.push(core);
    // Dots are always ranked, so their menu has no Sort.
    for (const r of rows.filter((x) => !['Chart', 'Values', 'Scale'].includes(x) && !(Chart === 'Dots' && x === 'Sort'))) for (const o of ROWS[r].slice(1)) out.push({ ...core, [r]: o });
  }
  return out;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function shoot(page, title, file) {
  await openMenu(page, title, false);
  // The dashboard scrolls inside its own panel, so bring the card into the window and picture the whole window.
  await page.eval(`window.__card(${JSON.stringify(title)}).scrollIntoView({ block: 'center' })`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none' });
  await sleep(300);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(file, Buffer.from(data, 'base64'));
}

async function check(page, title, want, truth) {
  const before = page.errors.length;
  const missing = await choose(page, title, want);
  const t = JSON.stringify(title);
  let seen, menu, bad;
  // Charts redraw after a query: keep looking until the picture is right, or time is up.
  for (const end = Date.now() + 4000; ;) {
    [seen, menu] = [await page.eval(READ(title)), await readMenu(page, title)];
    const allowed = want.Chart === 'Dots' ? ['Scale', 'Sort'] : [];
    const gone = missing.filter((r) => !allowed.includes(r));
    bad = [...problems(title, want, seen, menu, truth), ...(await page.eval(ARRANGED)), ...(gone.length ? [`the menu has no ${gone.join(', ')} row`] : [])];
    if (!bad.length || Date.now() > end) break;
    await sleep(80);
  }
  for (const e of page.errors.slice(before)) bad.push(`console error: ${e.slice(0, 300)}`);
  return { chart: title, options: want, ok: !bad.length, problems: bad, menu, marks: seen.marks.length, text: seen.text };
}

async function withApp(fn, how) {
  const out = resolve(opt('out') ?? join(tmpdir(), 'verify-datapier', new Date().toISOString().replace(/[:.]/g, '-')));
  mkdirSync(out, { recursive: true });
  try {
    const app = await launch(how);
    return await fn({ ...app, out, truth: loansTruth(readFileSync(CSV, 'utf8')) });
  } finally {
    await stopAll();
  }
}

const mouse = (page, type, p, held) => page.send('Input.dispatchMouseEvent', { type, ...p, button: type === 'mouseMoved' && !held ? 'none' : 'left', buttons: held ? 1 : 0, clickCount: 1 });
async function press(page, at) {
  await mouse(page, 'mouseMoved', at, false);
  await mouse(page, 'mousePressed', at, true);
}

const label = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(', ');

const commands = {
  async bench() {
    const sizes = String(opt('rows') ?? '1000000,10000000').split(',').map(Number), loads = Number(opt('loads') ?? 3);
    const out = resolve(opt('out') ?? join(tmpdir(), 'verify-datapier', 'bench'));
    mkdirSync(out, { recursive: true });
    const engine = rest.includes('--single-thread') ? 'single-threaded' : 'multi-threaded';
    for (const rows of sizes) {
      const done = [];
      for (let i = 0; i < loads; i++) {
        // A new server, browser and engine each time, so the first gesture of each is cold.
        try {
          const app = await launch();
          await app.page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
          done.push(await benchLoad({ page: app.page, rows, out }, { until, clickOn, button, sleep, loadSample }));
        } finally { await stopAll(); }
        const result = { rows, engine, at: new Date().toISOString(), machine: machine(), loads: done, summary: summarise(done) };
        writeFileSync(join(out, `bench-${rows}-${engine}.json`), JSON.stringify(result, null, 1));
        console.log(`load ${i + 1} of ${loads}, ${rows} rows, ${engine}\n${JSON.stringify(done.at(-1).data)}\n${result.summary.map((s) => JSON.stringify(s)).join('\n')}`);
        if (done.at(-1).problems.length) console.log('problems', done.at(-1).problems.slice(0, 5));
      }
    }
  },
  async doctor() {
    await withApp(async ({ page, url, truth }) => {
      await loadSample(page);
      const text = await page.eval('document.body.innerText');
      const rows = truth.rows.toLocaleString('en-US');
      if (!text.includes(rows)) throw new Error(`The dashboard doesn't show ${rows} loans: the sample or the drafted Brief has changed.`);
      console.log(`ok  app ready at ${url} from ${REPO}\nok  Chrome: ${findChrome()}\nok  dashboard shows ${rows} loans, as the CSV says`);
    });
  },
  async matrix() {
    const only = opt('chart');
    const titles = Object.keys(CHARTS).filter((t) => !only || t.toLowerCase().includes(only.toLowerCase()));
    if (!titles.length) throw new Error(`No chart matches "${only}". Charts: ${Object.keys(CHARTS).join(', ')}`);
    await withApp(async ({ page, out, truth }) => {
      await loadSample(page);
      const results = [];
      for (const title of titles) {
        for (const want of cases(title)) {
          const r = await check(page, title, want, truth);
          results.push(r);
          if (!r.ok) {
            r.screenshot = join(out, `FAIL-${String(results.length).padStart(3, '0')}-${slug(title)}.png`);
            await shoot(page, title, r.screenshot);
            console.log(`FAIL  ${title}: ${label(want)}\n      ${r.problems.join('\n      ')}\n      ${r.screenshot}`);
          }
        }
        const mine = results.filter((r) => r.chart === title);
        await shoot(page, title, join(out, `last-${slug(title)}.png`));
        console.log(`${mine.every((r) => r.ok) ? 'ok  ' : 'FAIL'}  ${title}: ${mine.filter((r) => r.ok).length}/${mine.length} combinations`);
        await choose(page, title, { ...cases(title)[0] });
        await openMenu(page, title, false);
      }
      writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
      const failed = results.filter((r) => !r.ok).length;
      console.log(`\n${results.length - failed} passed, ${failed} failed. Evidence: ${out}`);
      if (failed) process.exitCode = 1;
    });
  },
  async show() {
    const title = Object.keys(CHARTS).find((t) => t.toLowerCase().includes((opt('chart') ?? '').toLowerCase()));
    const picks = Object.fromEntries((opt('set') ?? '').split(',').filter(Boolean).map((p) => p.split('=').map((s) => s.trim())));
    for (const [r, o] of Object.entries(picks)) if (!ROWS[r]?.includes(o)) throw new Error(`Unknown option ${r}=${o}. Options: ${JSON.stringify(ROWS)}`);
    await withApp(async ({ page, out, truth }) => {
      await loadSample(page);
      await shoot(page, title, join(out, 'before.png'));
      const r = await check(page, title, { ...cases(title)[0], ...picks }, truth);
      await shoot(page, title, join(out, 'after.png'));
      writeFileSync(join(out, 'results.json'), JSON.stringify([r], null, 1));
      console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${title}: ${label(r.options)}${r.problems.map((p) => `\n      ${p}`).join('')}\nEvidence: ${out}`);
      if (!r.ok) process.exitCode = 1;
    });
  },
  /** Sign in, share, open the link as a guest, delete it: against the stand-in sharing server. */
  async share() {
    await withApp(async ({ page, url, cloud, out }) => {
      const says = (t) => page.eval(`document.body.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(t)})`);
      const see = async (t, ms = 10_000) => { await until(`"${t}" on screen`, () => says(t), ms); console.log(`ok  sees "${t}"`); };
      const must = (what, ok) => { if (!ok) throw new Error(`Not true: ${what}`); console.log(`ok  ${what}`); };
      const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      const click = (words) => clickOn(page, `"${words}"`, button(words));
      // What the numbers and the charts say, and how wide each card is.
      const dashboard = () => page.eval(`JSON.stringify([...document.querySelectorAll('section[data-tile]')].map((el) => [el.querySelector('h3').textContent, Math.round(el.getBoundingClientRect().width), [...el.querySelectorAll('.mosaic-chart svg:not(.sketch) rect, .mosaic-chart svg:not(.sketch) circle')].map((r) => [r.getAttribute('width'), r.getAttribute('height'), r.getAttribute('x'), r.getAttribute('y'), r.getAttribute('cx'), r.getAttribute('cy')].map((v) => v && Number(v).toFixed(1)).join()).sort(), [...el.querySelectorAll('label:has(input[type=checkbox])')].map((l) => l.innerText.replace(/\\s+/g, ' '))]))`);
      const settled = async () => { let last; return until('the dashboard to settle', async () => { const now = await dashboard(); const same = now === last && now.includes(','); last = now; await sleep(700); return same && now; }, 60_000); };
      try {
        await loadSample(page);
        must('no file was sent before sharing', !cloud.requests.some((r) => r.path.startsWith('/storage/')));
        await choose(page, 'Default rate by grade', { Chart: 'Dots' });
        // The top 10 states, drawn as a list: a list must survive the link too (#19).
        await choose(page, 'Amount lent by state', { Show: 'Top 10', Chart: 'List' });
        await openMenu(page, 'Amount lent by state', false);
        const listRows = `[...window.__card('Amount lent by state').querySelectorAll('label:has(input[type=checkbox])')]`;
        await until('the list to be drawn', () => page.eval(`${listRows}.length > 1`), 20_000);
        const before = await settled();

        await click('Share');
        await see('This uploads a copy of your data.');
        await shot('create');
        must('still nothing uploaded', cloud.files.size === 0);

        await see('The owner of this site can see it too.');
        cloud.state.full = true;
        await click('Upload and create link');
        await see('Sharing is full right now');
        must('a refused upload leaves nothing behind', cloud.files.size === 0 && cloud.shares.size === 0);
        cloud.state.full = false;
        await click('Upload and create link');
        await see('Your link is ready.', 30_000);
        await shot('made');
        must('one file and one link are stored', cloud.files.size === 1 && cloud.shares.size === 1);
        console.log(`    ${([...cloud.files.values()][0].length / 1024 / 1024).toFixed(1)} MB uploaded`);
        const made = await page.eval(`document.querySelector('[aria-label="Link"]').value`);
        const link = `${url}${new URL(made).hash}`;

        // Someone else, on a computer of their own. They sign in first, like everyone.
        cloud.state.next = 'guest';
        await page.eval(`localStorage.clear()`);
        await page.send('Page.navigate', { url: 'about:blank' });
        cloud.requests.length = 0;
        await page.send('Page.navigate', { url: link });
        await see('A dashboard was shared with you');
        await page.eval(IN_PAGE);
        await click('Continue with GitHub');
        await see('Name your workspace');
        await click('Create workspace');
        await until('the shared dashboard', () => page.eval(`document.body.innerText.includes('was shared with you')`), 60_000);
        await page.eval(IN_PAGE);
        const after = await settled();
        await shot('guest');
        must('the link is fetched once', cloud.requests.filter((r) => r.path.endsWith('open_share')).length === 1);
        if (before !== after) throw new Error(`The shared dashboard differs.\nbefore ${before.slice(0, 600)}\nafter  ${after.slice(0, 600)}`);
        console.log('ok  the guest sees the same charts, marks and sizes');
        must('the guest sees the list, with its 10 states', (await page.eval(`${listRows}.length`)) === 10);
        const box = await page.eval(`(() => { const r = ${listRows}[0].querySelector('input').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await page.click(box.x, box.y);
        await until('the selection line', () => page.eval(`!!document.querySelector('[aria-label="Clear the selection"]')`), 10_000);
        console.log('ok  ticking a row of the list selects it for the guest');
        await shot('guest-ticked');

        // The owner comes back and deletes it.
        await page.eval(`localStorage.clear()`);
        await page.eval(await cloud.signedIn('owner'));
        await page.send('Page.navigate', { url: 'about:blank' });
        await page.send('Page.navigate', { url });
        await until('the start page', () => page.eval(`document.body.innerText.includes('Use sample lending data')`));
        await page.eval(IN_PAGE);
        await clickOn(page, 'Settings', `document.querySelector('button[title^="Settings. "]')`); await clickOn(page, 'Sharing', `document.querySelector('nav[aria-label="Settings"] button[aria-label="Sharing"]')`);
        await click('Your links');
        await see('loans.csv');
        await click('Delete');
        await shot('delete');
        await click('Delete link and data');
        await until('no link in the list', () => page.eval(`document.querySelector('[role=dialog][aria-label="Share"]')?.innerText.includes('None yet.')`));
        must('the file and the link are gone', cloud.files.size === 0 && cloud.shares.size === 0);
        await page.send('Page.navigate', { url: 'about:blank' });
        await page.send('Page.navigate', { url: link });
        await see("This link doesn't work any more.");
        await page.send('Page.navigate', { url: 'about:blank' });
        await page.send('Page.navigate', { url: link.slice(0, -5) });
        await see('This link is incomplete.');
        const bad = page.errors.filter((e) => !/favicon/.test(e));
        if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        await shot('FAIL');
        console.log(`FAIL  ${e.message}\n      requests: ${cloud.requests.map((r) => `${r.method} ${r.path} ${r.status}`).join('; ').slice(0, 900)}\nEvidence: ${out}`);
        process.exitCode = 1;
      }
    });
  },
  /** Accounts: a first sign-in, saved work, another computer, inviting people and their roles. The checks are in people.mjs. */
  async people() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkPeople({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    }, { signedOut: true });
  },
  /** The app without an account, on a site that has them, with `--dark` in the dark theme. The checks are in demo.mjs. */
  async demo() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkDemo({ page, out, url, cloud, dark: process.argv.includes('--dark') }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    }, { signedOut: true });
  },
  /** Data Products: from a dashboard to a draft, and on. The checks are in products.mjs. */
  async products() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkProducts({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** Checking a draft, publishing it, and the next version. The checks are in publish.mjs. */
  async publish() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkPublishing({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** What a Viewer gets of a published version. The checks are in read.mjs. */
  async read() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkReading({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** The cleaning query, flags, overrides, readers' questions and the packet. The checks are in govern.mjs. */
  async govern() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkGovernance({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** Threads, chart cards, mentions, the bell and who is here. The checks are in discussion.mjs. */
  async discussion() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkDiscussion({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** Personal columns, distinct values, shared measures, contracts, expiry and refresh. The checks are in datalayer.mjs. */
  async datalayer() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkDataLayer({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** Several sources: combining them, the Datasets tab and the registry, with `--dark` in the dark theme. The checks are in sources.mjs. */
  async sources() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkSources({ page, out, url, cloud, dark: process.argv.includes('--dark') }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** What an Owner decides: versions, public, the audit log, the workspace. The checks are in own.mjs. */
  async own() {
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkOwning({ page, out, url, cloud }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** From an Analyst's draft to an executive's screen, with `--dark` in the dark theme. The checks are in story.mjs. */
  async story() {
    const model = await readerModel();
    closers.push(model.close);
    await withApp(async ({ page, out, url, cloud }) => {
      try {
        await checkStory({ page, out, url, cloud, model, dark: process.argv.includes('--dark') }, { until, clickOn, button, sleep, loadSample, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\n      last requests: ${cloud.requests.slice(-8).map((r) => `${r.path} ${r.status}`).join('; ')}\nEvidence: ${out}`);
      }
    });
  },
  /** Load data every way a person can, in both engines. The checks are in files.mjs. */
  async files() {
    const file = readFileSync(PARQUET);
    const web = await fakeWeb({ '/types.parquet': file, '/download': file, '/signin.csv': '<!DOCTYPE html><html>Sign in</html>', '/closed.csv': 'a,b\n1,2' });
    closers.push(web.close);
    await withApp(async ({ page, url, out }) => {
      try {
        await checkFiles({ page, url, out, web }, { until, clickOn, button, sleep, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** Every control of the chart editor, against numbers worked out from a small file. The checks are in edit.mjs. */
  async edit() {
    await withApp(async ({ page, out }) => {
      try {
        await checkEditor({ page, out }, { until, clickOn, button, sleep, pickFrom, openMenu, openTab, reveal, loadFile });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** Dates on bars, and zooming in on dates and numbers, against totals worked out from a small file. The checks are in zoom.mjs. */
  async zoom() {
    await withApp(async ({ page, out }) => {
      try {
        await checkZoom({ page, out }, { until, clickOn, button, sleep, pickFrom, openMenu, openTab, reveal, loadFile, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  async agents() {
    await withApp(async ({ page, out, url }) => {
      try {
        await checkAgents({ page, out, url, repo: REPO }, { until, clickOn, sleep, loadSample, helpers: IN_PAGE, blocked: MODELS });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** The docs site; with --pictures, takes the pictures in it again first. Both are in docs.mjs. */
  async docs() {
    await withApp(async ({ page, out, url }) => {
      try {
        if (rest.includes('--pictures')) { await takePictures({ page, repo: REPO }, { until, sleep, clickOn, loadSample, openMenu, blocked: MODELS }); await page.send('Page.navigate', { url }); await until('the start page', () => page.eval(`document.body.innerText.includes('Use sample lending data')`)); await page.eval(IN_PAGE); }
        await checkDocs({ page, out, url }, { until, sleep, clickOn, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** Hugging Face datasets from their page: examples, parts, the row cap, refusals and agents. Needs the internet. The checks are in datasets.mjs. */
  async datasets() {
    await withApp(async ({ page, out, url }) => {
      try {
        await checkDatasets({ page, out, url, repo: REPO }, { until, clickOn, button, sleep, IN_PAGE, blocked: MODELS });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** From choosing a file to the last chart, drafted by a slow model, and Stop halfway through a change. The checks are in loading.mjs. */
  async loading() {
    const model = await fakeModel();
    closers.push(model.close);
    await withApp(async ({ page, out }) => {
      try {
        await checkLoading({ page, out, model, csv: CSV }, { until, clickOn, button, sleep, IN_PAGE });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** Headline comparisons, the control bar, filter links, the share table, What's running and export. The checks are in dashboard.mjs. */
  async dashboard() {
    await withApp(async ({ page, out, url }) => {
      try {
        await checkDashboard({ page, out, url, csv: CSV }, { until, clickOn, button, sleep, IN_PAGE, loadSample, loadFile });
        console.log(`\nPassed. Evidence: ${out}`);
      } catch (e) {
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw new Error(`${e.message}\n      console: ${page.errors.join(' | ').slice(0, 600) || 'no errors'}\nEvidence: ${out}`);
      }
    });
  },
  /** The four chart palettes, in both themes, with a picture of each. The checks are in palettes.mjs. */
  async palettes() {
    await withApp(async ({ page, out }) => {
      await loadSample(page);
      await checkPalettes({ page, out }, { until, clickOn, button, sleep, openMenu, openTab, IN_PAGE });
      if (page.errors.length) throw new Error(`console error: ${page.errors[0].slice(0, 300)}`);
      console.log(`\nPassed. Evidence: ${out}`);
    });
  },
  /** Whether the other charts move smoothly while someone drags across one. The checks are in smooth.mjs. */
  async smooth() {
    await withApp(async ({ page, out }) => {
      await loadSample(page);
      await checkSmooth({ page, out, csv: CSV }, { until, clickOn, button, sleep, openMenu, openTab });
      console.log(`\nPassed. Evidence: ${out}`);
    });
  },
  /** Growing, filling, dragging and pulling charts by hand, as steps. After each one the cards must sit properly. */
  async layout() {
    const M = 'Default rate by month', G = 'Default rate by grade', A = 'Amount lent by state', H = 'Loans by interest rate';
    const start = `rows ${M} + ${G} / ${A} + ${H}`;
    rest.push(
      start,
      // Growing one chart changes only that chart, and the ones beside it rise into the space: three in two columns.
      `alone ${M} | bottom | 400`, 'arranged', 'shot three-in-two-columns', 'click Undo', start,
      `alone ${G} | bottom | 160`, 'arranged', 'click Undo', start,
      // A space that opens can be filled by any chart.
      `pull ${A} | right | 700`, `alone ${M} | bottom | 360`, 'spaces 2', `drag ${H} | space | 1`, 'arranged', 'shot filled', 'click Undo', 'spaces 2', 'click Undo', 'click Undo', start,
      // The other ways to move a chart, and its corner.
      ...['left', 'right', 'above', 'below', 'middle'].flatMap((side) => [`drag ${M} | ${side} | ${H}`, 'arranged', 'click Undo', start]),
      `pull ${G} | corner | -200`, 'arranged', 'click Undo', start,
      // Esc in the middle of a drag leaves everything as it was.
      `hold ${G} | left | ${A}`, 'shot held', 'key Escape', start,
    );
    await commands.steps();
  },
  /** A script of user actions after the sample is loaded. Each "see" is a check; the first failure stops it. */
  async steps() {
    const list = rest.filter((x, i) => !x.startsWith('--') && (!rest[i - 1]?.startsWith('--') || ['--empty', '--model'].includes(rest[i - 1])));
    if (!list.length) throw new Error('Give at least one step. See help.');
    await withApp(async ({ page, out }) => {
      // --empty: start where a person does, with no data open.
      await (rest.includes('--empty') ? page.eval(IN_PAGE) : opt('file') ? loadFile(page, opt('file')) : loadSample(page));
      const card = (t) => `window.__card(${JSON.stringify(t)})`;
      const says = (t) => page.eval(`document.body.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(t)})`);
      const log = [];
      try {
        for (const step of list) {
          const [, verb, arg] = step.match(/^(\w+)\s*(.*)$/s) ?? [];
          if (verb === 'click') await clickOn(page, `the button "${arg}"`, button(arg));
          else if (verb === 'menu') { await until(`the chart "${arg}"`, () => page.eval(`!!${card(arg)}`), 5000); await openMenu(page, arg); }
          else if (verb === 'tab') await openTab(page, arg);
          // "go Build": a workspace, in the menu on the left. "label Fold the menu": a button known by its label.
          else if (verb === 'go') {
            // On a phone the workspaces are behind the menu button.
            const nav = `[...document.querySelectorAll('nav[aria-label="Workspaces"] [aria-label="${arg}"]')].find((b) => b.getClientRects().length)`, menu = `[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Open the menu' && b.getClientRects().length)`;
            if (!(await page.eval(`!!${nav}`)) && (await page.eval(`!!${menu}`))) { await clickOn(page, 'the menu button', menu); await sleep(400); }
            await clickOn(page, `the workspace ${arg}`, nav);
          }
          else if (verb === 'label') await clickOn(page, `the button "${arg}"`, `[...document.querySelectorAll('button, input')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(arg)} && b.getClientRects().length)`);
          else if (verb === 'type') await page.send('Input.insertText', { text: arg });
          else if (verb === 'press') { const code = { Enter: 13, Escape: 27 }[arg]; await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: arg, code: arg, windowsVirtualKeyCode: code, ...(arg === 'Enter' ? { text: '\r' } : {}) }); await sleep(300); }
          else if (verb === 'reload') { await sleep(1500); await page.eval('location.reload()'); await sleep(500); await until('the saved work', () => page.eval(`document.querySelector('nav[aria-label="Workspaces"] [aria-label="Build"]')?.disabled === false && !document.querySelector('.sketch')`), 60_000); await page.eval(IN_PAGE); await sleep(1500); }
          else if (verb === 'wait') await sleep(Number(arg));
          else if (verb === 'set') {
            // "set Axis ends at | 5": types into a box of the open editor.
            const [label, value] = arg.split('|').map((x) => x.trim()), box = `document.querySelector('aside[data-for] [aria-label="${label}"]')`;
            await clickOn(page, label, box);
            await page.eval(`${box}.select()`);
            await page.send('Input.insertText', { text: value });
            await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
            await sleep(600);
          } else if (verb === 'theme') await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: arg }] });
          else if (verb === 'prompt') {
            await clickOn(page, 'the prompt box', `document.querySelector('[aria-label="Prompt"]')`);
            await page.send('Input.insertText', { text: arg });
            await clickOn(page, 'Send', `document.querySelector('button[aria-label="Send"]')`);
          } else if (verb === 'drag' || verb === 'hold') {
            // "drag A | left | B": by A's title, onto that part of B. "hold" doesn't let go.
            const [from, side, to] = arg.split('|').map((x) => x.trim());
            const spot = { left: [0.1, 0.5], right: [0.9, 0.5], above: [0.5, 0.15], below: [0.5, 0.85], middle: [0.5, 0.5], space: [0.5, 0.5] }[side];
            // "drag A | space | 1": into the first empty space.
            if (!spot || !to) throw new Error(`Write "${verb} <chart> | left, right, above, below or middle | <chart>", or "${verb} <chart> | space | <which>".`);
            const onto = side === 'space' ? `document.querySelectorAll('[data-hole]')[${Number(to) - 1}]` : card(to);
            if (side === 'space') await until(`empty space ${to}`, () => page.eval(`!!${onto}`), 3000);
            await page.eval(`${card(from)}.scrollIntoView({ block: 'nearest' })`);
            const a = await page.eval(`(() => { const r = ${card(from)}.querySelector('h3').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
            // The part of it that is on screen, clear of the prompt bar and the edges where the page scrolls.
            const aim = () => page.eval(`(() => { const r = ${onto}.getBoundingClientRect(); return { x: r.left + r.width * ${spot[0]}, y: Math.max(r.top + 8, Math.min(Math.min(innerHeight - 140, r.bottom - 8), Math.max(115, r.top + r.height * ${spot[1]}))) }; })()`);
            await press(page, a);
            await mouse(page, 'mouseMoved', { x: a.x + 8, y: a.y + 4 }, true);
            await sleep(120);
            // Out of sight: hold the pointer at that edge until the page has scrolled there, like a person would.
            const scrolls = () => page.eval(`(() => { const r = ${onto}?.getBoundingClientRect(); return !r ? 0 : r.bottom < 130 ? -1 : r.top > innerHeight - 160 ? 1 : 0; })()`);
            for (let i = 0, way; i < 60 && (way = await scrolls()); i++) { await mouse(page, 'mouseMoved', { x: 30 + (i % 2), y: way < 0 ? 62 : (await page.eval('innerHeight')) - 20 }, true); await sleep(50); }
            const b = await aim();
            // Over a moment, like a hand; then a small move on arrival, since charts make room as it goes.
            for (const p of [b, { x: b.x + 3, y: b.y + 2 }]) { await mouse(page, 'mouseMoved', p, true); await sleep(120); }
            if (verb === 'drag') { await mouse(page, 'mouseReleased', b, false); await sleep(400); }
          } else if (verb === 'pull' || verb === 'tug' || verb === 'alone') {
            // "pull A | right | -120": move that edge of A by so many pixels. "tug" doesn't let go. "alone" also checks that no other chart changed size.
            const [title, edge, by] = arg.split('|').map((x) => x.trim());
            const sep = edge === 'corner' ? `${card(title)}?.querySelector('[data-corner]')` : `${card(title)}?.querySelector('[role=separator][aria-orientation=${edge === 'bottom' ? 'horizontal' : 'vertical'}]')`;
            const sizes = await page.eval(SIZES);
            await until(`the ${edge} edge of "${title}"`, () => page.eval(`!!${sep}`), 3000);
            await page.eval(`${card(title)}.scrollIntoView({ block: 'nearest' })`);
            const a = await page.eval(`(() => { const r = ${sep}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
            const to = (k) => ({ x: a.x + (edge === 'bottom' ? 0 : by * k), y: a.y + (edge === 'right' ? 0 : by * k) });
            await press(page, a);
            for (let i = 1; i <= 10; i++) { await mouse(page, 'mouseMoved', to(i / 10), true); await sleep(30); }
            if (verb !== 'tug') { await mouse(page, 'mouseReleased', to(1), false); await sleep(600); }
            if (verb === 'alone') {
              // Cards only: charts side by side share the room around their plots, and pulling one of them lets the other have its own.
              const cardOf = (x) => x?.split('x').slice(0, 2).join('x');
              const now = await page.eval(SIZES), changed = Object.keys(sizes).filter((k) => cardOf(now[k]) !== cardOf(sizes[k]));
              if (changed.join() !== title) throw new Error(`only "${title}" should change size, but these did: ${changed.map((k) => `${k} (${sizes[k]} to ${now[k]})`).join(', ') || 'none'}`);
            }
          } else if (verb === 'brush') {
            // Select the middle of a chart by dragging across it. "brush Spec editor" is the (first) chart there.
            const b = await page.eval(`(() => { const r = ${arg === 'Spec editor' ? `document.querySelector('section[aria-label=Chart]')` : card(arg)}.querySelector('.mosaic-chart svg:not(.sketch)').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`);
            await press(page, { x: b.x + b.w * 0.4, y: b.y });
            for (const k of [0.5, 0.6, 0.65]) { await mouse(page, 'mouseMoved', { x: b.x + b.w * k, y: b.y }, true); await sleep(60); }
            await mouse(page, 'mouseReleased', { x: b.x + b.w * 0.65, y: b.y }, false);
          } else if (verb === 'bar') {
            // "bar A | 2": click the second bar of a chart, in the order they are seen: left to right, or top to bottom.
            const [title, n] = arg.split('|').map((x) => x.trim());
            const b = await page.eval(`(() => { const all = [...${card(title)}.querySelectorAll('.mosaic-chart g[aria-label=bar] rect')].map((e) => ({ e, r: e.getBoundingClientRect() })); const flat = all.every((a) => Math.abs(a.r.left - all[0].r.left) < 1); all.sort((a, b) => (flat ? a.r.top - b.r.top : a.r.left - b.r.left)); const { e } = all[${n - 1}]; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
            await page.click(b.x, b.y);
          } else if (verb === 'tick') {
            // "tick A | CA": tick (or untick) the row named CA of a chart drawn as a list.
            const [title, name] = arg.split('|').map((x) => x.trim());
            const box = `[...${card(title)}.querySelectorAll('label')].find((l) => l.querySelector('input[type=checkbox]') && l.querySelector('span')?.textContent === ${JSON.stringify(name)})?.querySelector('input')`;
            await until(`the row "${name}" of "${title}"`, () => page.eval(`!!${box}`), 5000);
            await page.eval(`${box}.scrollIntoView({ block: 'nearest' })`);
            const b = await page.eval(`(() => { const r = ${box}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
            await page.click(b.x, b.y);
          } else if (verb === 'pick') {
            // "pick Chart to edit | Whole dashboard": choose from a drop-down by its label.
            const [label, choice] = arg.split('|').map((x) => x.trim());
            await pickFrom(page, label, choice);
          } else if (verb === 'retype') {
            // "retype barY => dot": select that text in the editor with the mouse and type over it.
            const [from, to] = arg.split(' => ');
            const where = `(() => {
              for (const line of document.querySelectorAll('.cm-line')) {
                const at = line.textContent.indexOf(${JSON.stringify(from)});
                if (at < 0) continue;
                line.scrollIntoView({ block: 'nearest' });
                const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
                const range = document.createRange(); const end = at + ${from.length};
                for (let n = 0, t; (t = walk.nextNode()); n += t.length) {
                  if (at >= n && at < n + t.length) range.setStart(t, at - n);
                  if (end > n && end <= n + t.length) range.setEnd(t, end - n);
                }
                const r = range.getBoundingClientRect();
                return { x: r.left, x2: r.right, y: r.top + r.height / 2 };
              }
            })()`;
            await until(`"${from}" in the editor`, () => page.eval(`!!${where}`), 8000);
            const r = await page.eval(where);
            await press(page, { x: r.x + 0.5, y: r.y });
            for (const x of [(r.x + r.x2) / 2, r.x2]) { await mouse(page, 'mouseMoved', { x, y: r.y }, true); await sleep(40); }
            await mouse(page, 'mouseReleased', { x: r.x2, y: r.y }, false);
            await page.send('Input.insertText', { text: to });
          } else if (verb === 'focus') {
            const [title, edge] = arg.split('|').map((x) => x.trim());
            await page.eval(`${card(title)}.querySelector('[role=separator][aria-orientation=${edge === 'bottom' ? 'horizontal' : 'vertical'}]').focus()`);
          } else if (verb === 'widths') {
            // "widths A 70 / B 30": shares of the row, within a percent or two.
            for (const part of arg.split('/')) {
              const [, title, pct] = part.trim().match(/^(.*) (\d+)$/);
              const share = `(() => { const c = ${card(title)}.getBoundingClientRect(); const row = [...document.querySelectorAll('section[data-tile]')].map((e) => e.getBoundingClientRect()).filter((r) => Math.abs(r.top - c.top) < 2); return Math.round((100 * c.width) / row.reduce((a, r) => a + r.width, 0)); })()`;
              await until(`"${title}" to be ${pct}% wide`, async () => Math.abs((await page.eval(share)) - pct) <= 1, 3000).catch(async (e) => { throw new Error(`${e.message}. It is ${await page.eval(share)}%`); });
            }
          } else if (verb === 'key') {
            for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: arg, code: arg });
            await mouse(page, 'mouseReleased', { x: 2, y: 2 }, false);
            await sleep(350); // Charts slide back into place.
          } else if (verb === 'rows') {
            // "rows A + B / C": the charts on each row, left to right.
            await until(`the rows "${arg}"`, async () => (await page.eval(ROWS_SHOWN)) === arg, 5000).catch(async (e) => { throw new Error(`${e.message}. Rows are "${await page.eval(ROWS_SHOWN)}"`); });
            const uneven = await until('the charts to settle', async () => { const u = await page.eval(ARRANGED); return u.length ? false : 'ok'; }, 4000).catch(async () => (await page.eval(ARRANGED)).join('; '));
            if (uneven !== 'ok') throw new Error(uneven);
          } else if (verb === 'arranged') {
            const wrong = await until('the cards to settle', async () => { const w = await page.eval(ARRANGED); return w.length ? null : 'fine'; }, 3000).then(() => [], () => page.eval(ARRANGED));
            if (wrong.length) throw new Error(wrong.join('; '));
          } else if (verb === 'spaces') {
            // "spaces 1": how many empty spaces a chart could go in.
            const n = () => page.eval(`document.querySelectorAll('[data-hole]').length`);
            await until(`${arg} empty spaces`, async () => (await n()) === Number(arg), 4000).catch(async (e) => { throw new Error(`${e.message} There are ${await n()}.`); });
          } else if (verb === 'see') await until(`"${arg}" on the page`, () => says(arg), 8000);
          else if (verb === 'answered') await until('the reply', () => page.eval(`!document.querySelector('[aria-busy="true"], .working')`), 90_000);
          // "cut": the model stops answering, to see what a person reads then.
          else if (verb === 'cut') await page.send('Network.setBlockedURLs', { urls: ['*/chat/completions'] });
          else if (verb === 'drawn') {
            // Every chart on the dashboard has marks in it, not only a frame.
            const blank = `[...document.querySelectorAll('section[data-tile]')].filter((c) => c.querySelector('.mosaic-chart') && !c.querySelector('.mosaic-chart svg:not(.sketch) :is(rect, path, circle, line)')).map((c) => c.querySelector('h3')?.textContent ?? c.dataset.tile)`;
            await until('every chart to be drawn', async () => (await page.eval(`document.querySelectorAll('.mosaic-chart').length`)) > 0 && !(await page.eval(blank)).length, 8000).catch(async (e) => { throw new Error(`${e.message} Blank: ${(await page.eval(blank)).join(', ')}`); });
          }
          else if (verb === 'gone') await until(`"${arg}" to go`, async () => !(await says(arg)), 8000);
          else if (verb === 'shot') { await sleep(400); writeFileSync(join(out, `${slug(arg)}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
          else throw new Error(`Unknown step "${step}". Steps: click, menu, tab, set, theme, wait, prompt, drag, hold, pull, alone, tug, spaces, arranged, focus, brush, bar, pick, retype, key, rows, widths, see, gone, drawn, answered, cut, shot.`);
          log.push({ step, ok: true });
          console.log(`ok    ${step}`);
        }
        if (page.errors.length) throw new Error(`console error: ${page.errors[0].slice(0, 300)}`);
      } catch (e) {
        log.push({ ok: false, error: e.message });
        writeFileSync(join(out, 'FAIL.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        throw e;
      } finally {
        writeFileSync(join(out, 'steps.json'), JSON.stringify(log, null, 1));
        console.log(`Evidence: ${out}`);
      }
    });
  },
  async help() {
    console.log(`node .claude/skills/verify-datapier/drive.mjs <command>
  doctor                                   start, load the sample, check the loan count, stop
  matrix [--chart grade]                   every chart (or one) through its menu options
  show --chart grade --set "Values=vs average,Scale=Log"   one combination, with before and after pictures
  edit                                     every control of the chart editor
  layout                                   grow, fill, drag and pull charts by hand, and check where every card ends up
  zoom                                     dates on bars, and zooming in and out of dates and numbers
  loading                                  from choosing a file to the last chart with a slow model, and Stop halfway through a change
  agents                                   two AI agents over MCP: what they see, change and may not
  docs [--pictures]                        every page of the docs site; --pictures takes its pictures again
  smooth                                   drag across one chart and watch how the others move, frame by frame
  palettes                                 the four chart palettes in light and dark: colors, a clicked bar, reload, with a picture of each
  files                                    load Parquet, JSON, CSV and links, in both engines
  sources [--dark]                         several sources: three years in one trend, a lookup, Build's Datasets tab and the registry
  datasets                                 Hugging Face datasets from their page: parts, row cap, refusals, agents (needs the internet)
  steps "menu Default rate by grade" "click Dots" "see ┄ Average 5.58%" "shot dots"
                                           a script of actions: click, menu, prompt, go, label, type, press, reload, drag, hold, pull, alone, tug, spaces, arranged, focus, brush, bar, tick, pick, retype, key, rows, widths, see, gone, drawn, answered, cut, shot
  steps "drag Default rate by month | left | Loans by interest rate" "rows A + B / C"   move a chart, check the rows
  --width <px> --height <px>                window size (default 1280 × 1000); a tall one pictures the whole dashboard
  --out <dir>                              where evidence goes (default: a new folder under the system temp folder)`);
  },
};

if (!commands[command]) { console.error(`Unknown command "${command}".`); await commands.help(); process.exit(2); }
try {
  await commands[command]();
} catch (e) {
  console.error(`FAIL  ${e.message}`);
  process.exitCode = 1;
}
process.exit();
