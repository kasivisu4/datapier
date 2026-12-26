// AI agents over MCP: the real server file, started the way an agent starts it, working on the app in real Chrome.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const PORTS = [4517, 4518, 4519, 4520, 4521];

/** An agent the person really uses may be running: this tab must not take it over. */
export async function leaveOthersAlone(page, blocked) {
  const taken = (await Promise.all(PORTS.map((p) => fetch(`http://localhost:${p}/`).then(() => p, () => 0)))).filter(Boolean);
  await page.send('Network.setBlockedURLs', { urls: [...blocked, ...taken.map((p) => `*://localhost:${p}/*`)] });
}

/** An agent of our own: starts the server and speaks MCP to it. */
export async function startAgent(repo, name) {
  // A tab the person has open on the published site looks for agents too, and would turn itself off when ours moves to another tab.
  const server = spawn(process.execPath, [join(repo, 'mcp/datapier-mcp.mjs')], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, DATAPIER_ORIGINS: 'none' } });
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

/** A website with files to link to. */
async function fileSite() {
  const day = (i) => `2025-0${1 + (i % 6)}-1${i % 9}`;
  const files = {
    '/orders.csv': ['order_id,day,region,price', ...Array.from({ length: 300 }, (_, i) => `${i},${day(i)},${['North', 'South', 'East'][i % 3]},${10 + (i % 40)}`)].join('\n'),
    '/visits.csv': ['visit_id,seen_on,page,seconds', ...Array.from({ length: 120 }, (_, i) => `${i},${day(i)},${['Home', 'Docs'][i % 2]},${i % 70}`)].join('\n'),
  };
  const asked = [];
  const site = createServer((req, res) => {
    asked.push(req.url);
    if (req.url === '/slow.csv') return void setTimeout(() => res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end(files['/orders.csv']), 2500);
    res.writeHead(files[req.url] ? 200 : 404, { 'Access-Control-Allow-Origin': '*' }).end(files[req.url]);
  });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  return { asked, at: (name) => `http://localhost:${site.address().port}/${name}`, stop: () => site.close() };
}

export async function checkAgents({ page, out, url, repo }, drive) {
  const { until, sleep, clickOn, loadSample, helpers, blocked } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const body = () => ev('document.body.innerText');
  const button = (words) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(words)}))`;
  const box = (words) => `[...document.querySelectorAll('label')].find((l) => l.textContent.includes(${JSON.stringify(words)}))`;
  const menu = async () => { if (await ev(`!!document.querySelector('nav[aria-label="Settings"] button[aria-label="AI agents"]')?.getAttribute('aria-current')`)) return clickOn(page, 'Explore', `[...document.querySelectorAll('nav[aria-label="Workspaces"] button')].find((b) => b.textContent.includes('Explore'))`); if (!(await ev(`!!document.querySelector('nav[aria-label="Settings"] button[aria-label="AI agents"]')`))) await clickOn(page, 'Settings', `document.querySelector('button[title^="Settings. "]')`); await clickOn(page, 'AI agents', `document.querySelector('nav[aria-label="Settings"] button[aria-label="AI agents"]')`); };
  const rows = async () => (await body()).match(/Loans\s+\?\s+([\d,]+)/i)?.[1];

  await leaveOthersAlone(page, blocked);
  const one = await startAgent(repo, 'Agent One'), two = await startAgent(repo, 'Agent Two'), site = await fileSite();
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

    // A zoom narrows everything, from one part straight to another too, and only while its chart is in sight.
    const loans = readFileSync(join(process.cwd(), 'public/sample/loans.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[1]);
    const inMonth = (m) => loans.filter((d) => d.startsWith(m)).length.toLocaleString('en-US');
    const kpi = async () => (await body()).match(/\nLoans\s+\?\s+([\d,]+)/)?.[1];
    const all = await kpi();
    const at = async (n, what) => { await until(`${n} loans: ${what}`, async () => (await kpi()) === n, 8000).catch(async (e) => { await shot('failed'); throw new Error(`${e.message} Saw ${await kpi()}`); }); console.log(`ok  ${what}: ${n} loans`); };
    const month = /- (\S*month\S*) \|/.exec(seen.text)[1];
    const zoomTo = (min, max) => one.call('chart_zoom', { tile: month, min, max, keep: 0 });
    await zoomTo('2024-03-01', '2024-04-01');
    await at(inMonth('2024-03'), 'an agent zooms in on March');
    const asked = await one.call('data_query', { sql: sql.replace('loans_view', view) });
    must('what it is told does not name the part', asked.text.includes('filtered') && !/Mar 2024/.test(asked.text + (await one.call('dashboard_read')).text), asked.text);
    await one.call('chart_create', { title: 'One point', spec: { mark: 'line', x: { field: 'cohort_month' }, y: { measure: 'default_rate' } } });
    const point = `[...document.querySelectorAll('[data-tile]')].find((c) => c.querySelector('h3')?.textContent.includes('One point'))?.querySelector('g[aria-label="line"] path')`;
    await until('the new line', () => ev(`!!${point}`), 8000);
    await ev(`${point}.closest('[data-tile]').scrollIntoView({ block: 'start' })`); await sleep(600);
    must('a line left with one month shows it as a dot', (await ev(`parseFloat(getComputedStyle(${point}).strokeWidth)`)) >= 8, await ev(`${point}.getAttribute('d')`));
    await shot('one-point');
    const jump = await zoomTo('2024-05-01', '2024-06-01');
    must('it can go straight to another month', jump.ok, jump.text);
    await at(inMonth('2024-05'), 'from March straight to May');
    await one.call('tile_hide', { tile: month, hidden: 'yes' });
    await at(all, 'hiding the zoomed chart');
    await one.call('tile_hide', { tile: month, hidden: 'no' });
    await at(inMonth('2024-05'), 'showing it again');
    await one.call('filter_clear', { on: 'all' });
    await at(all, 'clearing everything');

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

    // A question as a spec: no SQL is sent, the numbers are those of the SQL, and once pinned it is a chart like any other.
    await one.call('filter_clear', { on: 'all' });
    const spec = { mark: 'bar', x: { role: 'grade' }, y: { measure: 'default_rate' }, filter: [{ column: 'state', keep: ['CA'] }] };
    const words = { question: 'Which grade defaults most in California?', title: 'California by grade', explanation: 'Defaults among loans in California, by grade.' };
    const answered = await one.call('answer_show', { ...words, spec });
    const rowsIn = (text) => { const r = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); return (r.result ?? r).rows.map((x) => Object.values(x).map((v) => (typeof v === 'number' ? Number(v.toPrecision(9)) : v))); };
    const written = await one.call('data_query', { sql: `SELECT grade, 100.0 * sum(default_weight) / sum(rate_weight) AS r FROM ${view} WHERE addr_state = 'CA' GROUP BY 1 ORDER BY 2 DESC` });
    must('a question asked as a spec gives the numbers of the same SQL', answered.ok && JSON.stringify(rowsIn(answered.text)) === JSON.stringify(rowsIn(written.text)), `${answered.text}\n${written.text}`);
    must('a value the data does not have is refused', !(await one.call('answer_show', { ...words, spec: { ...spec, filter: [{ column: 'state', keep: ['CA', 'Zebra'] }] } })).ok);
    const mean = await one.call('answer_show', { ...words, spec: { ...spec, y: { measure: 'amount_lent', aggregate: 'mean' } } });
    must('an average of a total is refused, with what to write instead', !mean.ok && mean.text.includes('loan_amount'), mean.text);
    const count = { filter: [], mark: 'bar', x: { role: 'grade' }, y: { measure: 'loans' } };
    must('a count under a title that says share is refused', !(await one.call('answer_show', { ...words, title: 'Share of loans by grade', spec: count })).ok);
    const share = await one.call('answer_show', { ...words, title: 'Share of loans by grade', spec: { ...count, y: { measure: 'loans', share: 'total' } } });
    must('a share adds up to 100', share.ok && Math.abs(rowsIn(share.text).reduce((sum, r) => sum + r[1], 0) - 100) < 1e-6, share.text);
    const id = answered.text.match(/"answer":\s*"([^"]+)"/)[1];
    const tileNamed = (t) => `[...document.querySelectorAll('section[data-tile]')].find((c) => c.querySelector('h3')?.textContent.includes(${JSON.stringify(t)}))`;
    must('it can be pinned', (await one.call('layout_pinAnswer', { answer: id })).ok);
    await until('the pinned question to be drawn', () => ev(`${tileNamed(words.title)}?.querySelectorAll('g[aria-label=bar] rect').length > 3`), 10_000);
    must('pinned, it is a chart with its own filter', (await ev(`${tileNamed(words.title)}.textContent`)).includes('This chart only:'));
    const bySql = await one.call('answer_show', { ...words, title: 'Asked in SQL', chart: 'bar', sql: `SELECT grade, count(*) AS n FROM ${view} GROUP BY 1` });
    await one.call('layout_pinAnswer', { answer: bySql.text.match(/"answer":\s*"([^"]+)"/)[1] });
    await until('the answer in SQL to say that it stays', () => ev(`${tileNamed('Asked in SQL')}?.textContent.includes("can't be part of a Data Product")`), 10_000);
    await ev(`${tileNamed('Asked in SQL')}.scrollIntoView({ block: 'end' })`);
    await sleep(500);
    await shot('questions');
    must('an answer in SQL says it can\'t be published, and a spec does not', !(await ev(`${tileNamed(words.title)}.textContent`)).includes('Data Product'));

    await page.send('Page.navigate', { url });
    await until('the start page', async () => (await body()).includes('Use sample lending data'));
    await until('opening the app again to turn it off', async () => (await one.call('dashboard_read')).text.includes('not connected'), 10_000);
    console.log('ok  opening the app again turns it off');

    // Opening a file from a link: at once when nothing is open, after the person agrees when something is.
    await ev(helpers);
    await menu();
    await clickOn(page, 'the switch', box('Let AI agents use this tab'));
    await until('both agents', async () => { const t = await body(); return t.includes('Agent One') && t.includes('Agent Two'); }, 10_000);
    await menu();
    must('with no file open it is told how to open one', (await one.call('dashboard_read')).text.includes('data_open'));
    must('a link that is none is refused', !(await one.call('data_open', { link: 'my data' })).ok && !(await one.call('data_open')).ok && site.asked.length === 0);
    const missing = await one.call('data_open', { link: site.at('nothing.csv') });
    must('a missing file is reported to the agent', !missing.ok && missing.text.includes('no file at this link'), missing.text);
    await until('the start page again', async () => (await body()).includes('Use sample lending data'));
    const opening = one.call('data_open', { link: site.at('slow.csv') });
    await sleep(900);
    must('meanwhile others are told it is loading', (await two.call('dashboard_read')).text.includes('still opening'));
    const opened = await opening;
    must('with no file open it opens the link, and gets the dashboard back', opened.ok && opened.text.includes('slow.csv') && opened.text.includes('region'), opened.text.slice(0, 200));
    must('without values from the data', !/North|South/.test(opened.text));
    await until('the file on screen', async () => (await body()).includes('slow.csv'));
    await sleep(800);
    await shot('opened-link');

    const asks = await two.call('data_open', { link: site.at('visits.csv') });
    must('with a file open it waits for the person', asks.ok && asks.text.startsWith('Not opened yet') && !site.asked.includes('/visits.csv'), asks.text);
    await until('the question', async () => (await body()).includes('asks to open'));
    await shot('asks-to-open');
    await clickOn(page, 'Keep this one', button('Keep this one'));
    await until('the answer', async () => (await body()).includes('You kept this file open'));
    must('saying no changes nothing', (await two.call('dashboard_read')).text.includes('File: slow.csv') && !site.asked.includes('/visits.csv'));

    await two.call('data_open', { link: site.at('gone.csv') });
    await clickOn(page, 'Replace and open', button('Replace and open'));
    await until('the problem', async () => (await body()).includes('no file at this link'));
    must('a link that fails leaves the dashboard as it was', (await two.call('dashboard_read')).text.includes('File: slow.csv'));

    await two.call('data_open', { link: site.at('gone.csv') });
    await two.call('data_open', { link: site.at('visits.csv') });
    must('asking again replaces the question', (await ev(`[...document.querySelectorAll('button')].filter((b) => b.textContent === 'Replace and open').length`)) === 1);
    await clickOn(page, 'Replace and open', button('Replace and open'));
    await until('the new file', async () => { const t = (await two.call('dashboard_read')).text; return t.includes('File: visits.csv') && t.includes('seconds') && !t.includes('region'); }, 15_000);
    must('it can go on with the new file', (await two.call('filter_set', { on: 'dashboard', column: 'page', keep: ['Home'] })).ok);
    await sleep(800);
    await shot('replaced');
    console.log('ok  after the person agrees, the new file replaces the old one');
  } finally {
    one.stop(); two.stop(); site.stop();
  }
  // Mosaic says "Cleared" when a chart is replaced while its query runs: agents work faster than charts draw.
  const errors = page.errors.filter((e) => !/^(QueryError: |Uncaught \(in promise\) )Cleared/.test(e));
  if (errors.length) throw new Error(`console error: ${errors[0].slice(0, 300)}`);
}
