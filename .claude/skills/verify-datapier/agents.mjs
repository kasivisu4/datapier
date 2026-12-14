// AI agents over MCP: the real server file, started the way an agent starts it, working on the app in real Chrome.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const PORTS = [4517, 4518, 4519, 4520, 4521];

/** An agent of our own: starts the server and speaks MCP to it. */
async function agent(repo, name) {
  const server = spawn(process.execPath, [join(repo, 'mcp/datapier-mcp.mjs')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let n = 0;
  createInterface({ input: server.stdout }).on('line', (l) => { const r = JSON.parse(l); waiting.get(r.id)?.(r); });
  const port = await new Promise((ok) => server.stderr.on('data', (d) => { const m = /on port (\d+)/.exec(d); if (m) ok(Number(m[1])); }));
  const ask = (method, params = {}) => new Promise((done) => { waiting.set(++n, done); server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  await ask('initialize', { protocolVersion: '2025-06-18', clientInfo: { name } });
  return {
    port, stop: () => server.kill(),
    call: async (tool, args = {}) => { const r = await ask('tools/call', { name: tool, arguments: args }); if (r.error) throw new Error(r.error.message); return { ok: !r.result.isError, text: r.result.content[0].text }; },
  };
}

export async function checkAgents({ page, out, url, repo }, drive) {
  const { until, sleep, clickOn, loadSample, blocked, IN_PAGE } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const body = () => ev('document.body.innerText');
  const button = (words) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(words)}))`;
  const box = (words) => `[...document.querySelectorAll('label')].find((l) => l.textContent.includes(${JSON.stringify(words)}))`;
  const menu = () => clickOn(page, 'the settings menu', `document.querySelector('button[title^="Settings:"]')`);
  const rows = async () => (await body()).match(/([\d,]+)\s*loans/i)?.[1];

  // An agent the person really uses may be running: this tab must not take it over.
  const taken = (await Promise.all(PORTS.map((p) => fetch(`http://localhost:${p}/`).then(() => p, () => 0)))).filter(Boolean);
  await page.send('Network.setBlockedURLs', { urls: [...blocked, ...taken.map((p) => `*://localhost:${p}/*`)] });

  const one = await agent(repo, 'Agent One'), two = await agent(repo, 'Agent Two');
  try {
    await loadSample(page);
    must('nothing connects until it is turned on', (await one.call('dashboard_read')).text.includes('not connected'));
    await menu();
    await clickOn(page, 'the switch', box('Let AI agents use this tab'));
    await until('both agents', async () => { const t = await body(); return t.includes('Agent One') && t.includes('Agent Two'); }, 10_000);
    await shot('connected');
    await menu();
    console.log('ok  two agents connect at once, and the menu names them');

    const seen = await one.call('dashboard_read');
    writeFileSync(join(out, 'dashboard-read.txt'), seen.text);
    must('it reads the tiles, columns, measures and Brief', ['rate_by_grade', 'Columns:', 'Measures', 'Brief:', 'Chart spec:'].every((w) => seen.text.includes(w)), seen.text.slice(0, 300));

    const top = await one.call('chart_update', { tile: 'lent_by_state', spec: { x: { measure: 'default_rate' } } });
    must('it can use the file\'s own measures and tiles', top.ok && (await one.call('filter_set', { on: 'lent_by_state', column: 'state', drop: ['CA'] })).ok, top.text);
    for (let i = 0; i < 2; i++) { await clickOn(page, 'Undo', button('Undo').replace('.startsWith(', '.includes(')); await sleep(600); }

    const sql = 'SELECT grade, count(*) AS n FROM loans_view GROUP BY 1 ORDER BY 1';
    const view = /View "([^"]+)"/.exec(seen.text)[1];
    const hidden = await one.call('data_query', { sql: sql.replace('loans_view', view) });
    must('a query gives no values until they are allowed', hidden.ok && hidden.text.includes('rowCount') && !hidden.text.includes('"A"'), hidden.text);

    const before = await rows();
    const filtered = await one.call('filter_set', { on: 'dashboard', column: 'grade', keep: ['A'] });
    must('it can filter the dashboard', filtered.ok, filtered.text);
    await until('fewer loans', async () => (await rows()) !== before, 8000);
    await sleep(800);
    await shot('filtered');
    const wrong = await one.call('filter_set', { on: 'dashboard', column: 'grade', keep: ['Zebra'] });
    must('an error names no values from the data', !/include: [A-G]/.test(wrong.text), wrong.text);
    must('what it reads back does not name the filter\'s values', !(await one.call('dashboard_read')).text.includes('grade [A]'));
    await clickOn(page, 'Undo', button('Undo').replace('.startsWith(', '.includes('));
    await until('every loan again', async () => (await rows()) === before, 8000);
    console.log('ok  Undo takes back what an agent did');

    const brief = /(\w+)=([^\[;]+)\[(?:assumed|confirmed|open)\] \(options: (\w+)="([^"]+)", (\w+)="([^"]+)"/.exec(seen.text);
    const [, field, now, a, aLabel, b] = brief;
    const meaning = await two.call('brief_set', { field, value: now.trim() === aLabel ? b : a });
    must('a change of meaning waits for the person', meaning.ok && meaning.text.includes('approve'), meaning.text);
    await until('the proposal', async () => /Apply|Approve/.test(await body()), 5000);
    must('and nothing has changed yet', (await two.call('dashboard_read')).text.includes(`${field}=${now}`));
    await two.call('filter_set', { on: 'dashboard', column: 'grade', keep: ['A', 'B'] });
    const second = /rate_basis=[^\[]+\[\w+\] \(options: \w+="[^"]+", (\w+)="/.exec(seen.text)[1];
    must('a second one joins it', (await two.call('brief_set', { field: 'rate_basis', value: second })).text.includes('approve') && (await ev(`document.querySelectorAll('li input[type=checkbox]').length`)) === 2);
    await sleep(500);
    await shot('proposal');
    await clickOn(page, 'Apply', button('Apply'));
    await until('both changes', async () => { const t = (await two.call('dashboard_read')).text; return !t.includes(`${field}=${now}`) && /rate_basis=[^\[]+\[confirmed\]/.test(t); }, 8000);
    must('approving makes both, and keeps the filter set meanwhile', (await two.call('dashboard_read')).text.includes('grade: filtered'));
    await sleep(800);
    await shot('approved');

    const refused = await one.call('history_undo').then(() => 'allowed', (e) => e.message);
    must('it can\'t use what only a person may', refused.includes('no tool'), refused);

    await menu();
    await clickOn(page, 'the values switch', box('Show them values from my data'));
    await menu();
    const shown = await one.call('data_query', { sql: sql.replace('loans_view', view) });
    must('once allowed, a query gives its rows', shown.text.includes('"A"'), shown.text);

    await page.send('Page.navigate', { url });
    await until('the start page', async () => (await body()).includes('Use sample lending data'));
    must('a reload turns it off', (await one.call('dashboard_read')).text.includes('not connected'));
  } finally {
    one.stop(); two.stop();
  }

  // The docs page, from the link in the app.
  const docs = await ev(`[...document.querySelectorAll('a')].find((a) => a.textContent === 'Docs').href`);
  await page.send('Page.navigate', { url: docs });
  await until('the docs', async () => (await body()).includes('DataPier docs'));
  await ev(IN_PAGE);
  for (const [name, width] of [['docs', 1280], ['docs-phone', 390]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    must(`the docs fit a window ${width} wide`, await ev('document.documentElement.scrollWidth <= innerWidth'), await ev('document.documentElement.scrollWidth'));
    for (const at of ['', 'tools', 'mcp', 'versions']) { await ev(`document.documentElement.style.scrollBehavior = 'auto'; ${at ? `document.getElementById('${at}').scrollIntoView()` : 'scrollTo(0, 0)'}; true`); await sleep(150); await shot(`${name}-${at || 'top'}`); }
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await ev(`document.querySelector('#chart_update').open = true; document.querySelector('#chart_update').scrollIntoView(); true`);
  await shot('docs-tool');
  await clickOn(page, 'the search box', `document.querySelector('input[type=search]')`);
  await page.send('Input.insertText', { text: 'target line' });
  await until('the tool for a target line', async () => (await ev(`document.querySelector('#tools [aria-live] code')?.textContent`)) === 'chart.annotate', 3000);
  console.log('ok  searching the docs for "target line" finds chart.annotate');
  const file = await ev(`fetch(document.querySelector('a[download]').href).then((r) => r.text())`);
  must('the server file to download has the tools in it', file.includes('const BUILT_IN = {') && !file.includes('BUILT_IN = null'));
  // Mosaic says "Cleared" when a chart is replaced while its query runs: agents work faster than charts draw.
  const errors = page.errors.filter((e) => !/^(QueryError: |Uncaught \(in promise\) )Cleared/.test(e));
  if (errors.length) throw new Error(`console error: ${errors[0].slice(0, 300)}`);
}
