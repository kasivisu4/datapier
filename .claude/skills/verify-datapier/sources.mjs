// Several sources open at once: three years of a file stacked into one trend, a lookup that keeps every row and total, a
// repeated key that is refused, Pipeline & Sources in Build, a reload, and what the workspace's registry gives to whom.
import { hands } from './people.mjs';

const BRANCHES = ['b1', 'b2', 'b3', 'b4'], ROWS = 1200, YEARS = [2023, 2024, 2025];
const sales = (y) => ['order_id,sold_on,branch,amount', ...Array.from({ length: ROWS }, (_, i) => `${y}-${i},${y}-${String((i % 12) + 1).padStart(2, '0')}-05,${BRANCHES[i % 4]},${(y - 2000) * 10 + (i % 50)}`)].join('\n');
/** b4 has no branch, so a quarter of the rows find nothing. */
const branches = (extra = '') => `branch,region,contact_email\nb1,North,ann@example.com\nb2,South,bob@example.com\nb3,West,cy@example.com\n${extra}`;
const total = YEARS.reduce((n, y) => n + Array.from({ length: ROWS }, (_, i) => (y - 2000) * 10 + (i % 50)).reduce((a, b) => a + b, 0), 0);

export async function checkSources(app, driver) {
  const { page, cloud, dark } = app, { until, clickOn, sleep, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, pick, fresh } = hands(app, driver);
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const inDrawer = (words) => clickOn(page, `"${words}" in data sources`, `[...document.querySelectorAll('aside[aria-label="Data sources"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const textOf = (expr) => page.eval(`(${expr})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  /** Files put in a file box as if they had been chosen. */
  const choose = (box, files) => page.eval(`(() => { const d = new DataTransfer(); for (const [n, t] of ${JSON.stringify(files)}) d.items.add(new File([t], n, { type: 'text/csv' })); const i = ${labelled(box)}; i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const one = (sql) => page.eval(`import('/src/engine/duckdb.ts').then(({ query }) => query(${JSON.stringify(sql)})).then((r) => r[0])`);
  const state = (of) => page.eval(`import('/src/app/store.ts').then(({ useApp }) => { const s = useApp.getState(); return ${of}; })`);
  const drawn = () => until('the charts', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 2 && !document.querySelector('.sketch')`), 40_000);
  const idle = () => until('the sources to be ready', () => page.eval(`import('/src/app/sources.ts').then((s) => !s.useSources.getState().busy)`), 40_000);
  const openSources = () => clickOn(page, 'Data sources', `document.querySelector('[data-workspace-line] button[aria-label="Data sources"]')`);
  const closeSources = async () => { if (await page.eval(`!!document.querySelector('aside[aria-label="Data sources"]')`)) await clickOn(page, 'Close data sources', `document.querySelector('button[aria-label="Close data sources"]')`); };
  const go = (workspace) => clickOn(page, workspace, `document.querySelector('nav[aria-label="Workspaces"] button[aria-label="${workspace}"]')`);
  const tab = (name) => clickOn(page, name, `[...document.querySelectorAll('nav[aria-label="Panels"] button')].find((b) => b.textContent === ${JSON.stringify(name)})`);
  const lookAt = (layer, source) => clickOn(page, `${layer} ${source}`, `document.querySelector('[data-node="${layer} ${source}"]')`);
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  if (dark) { await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await sleep(600); }

  // ---------- Three years, one trend ----------
  await page.eval(IN_PAGE);
  await choose('Data file', YEARS.map((y) => [`sales_${y}.csv`, sales(y)]));
  await until('the three files waiting to be combined', () => page.eval(`document.querySelectorAll('section[aria-label="Files to combine"] li[data-source]').length === 3`), 40_000);
  await idle();
  must('nothing is on the dashboard yet', (await state('s.phase')) === 'empty');
  await shot('1-three-open');
  await clickOn(page, 'Safety checks', `[...document.querySelectorAll('section[aria-label="Files to combine"] button')].find((b) => b.textContent.includes('Safety checks'))`);
  await page.eval(`document.querySelector('section[aria-label="Files to combine"] section[aria-label="Combine"] input[type=checkbox]').click()`);
  await click('Combine & open dashboard');
  await until('the combined dashboard', () => state(`s.phase === 'ready' && s.profile.rows === ${3 * ROWS}`), 40_000);
  await idle();
  const now = await one("SELECT count(*) AS n, CAST(sum(amount) AS DOUBLE) AS total, count(DISTINCT date_trunc('year', sold_on)) AS years, count(DISTINCT source) AS files FROM raw");
  must(`every row and all ${total.toLocaleString('en-US')} are there (${JSON.stringify(now)})`, now.n === 3 * ROWS && now.total === total && now.years === 3 && now.files === 3);
  await drawn();
  must('the dashboard is about all three', /sales_2023.csv \+ 2 more/.test(await textOf(`document.querySelector('[data-workspace-line]')`)));
  await shot('2-combined');
  await shot('3-trend');

  // ---------- A lookup, and a key that is there twice ----------
  await openSources();
  await choose('Files to add', [['branches.csv', branches('b1,East,dee@example.com\n')]]);
  await until('the lookup file', () => page.eval(`!!document.querySelector('aside[aria-label="Data sources"] [data-use="branches"]')`), 20_000);
  await idle();
  must('it starts as a lookup by the column both have', (await page.eval(`${labelled('What to do with branches.csv')}.value + ' ' + ${labelled('Column of branches.csv')}.value`)) === 'columns branch');
  await until('the match', () => page.eval(`/\\d+\\.\\d% · \\d[\\d,]*\\/\\d[\\d,]* matched/.test(document.querySelector('aside[aria-label="Data sources"]')?.innerText ?? '')`), 20_000);
  await see('more than once');
  await inDrawer('Combine again');
  await see('there more than once in the table looked up', 20_000);
  must('nothing changed: a repeated branch would count its rows twice', (await one('SELECT count(*) AS n FROM raw')).n === 3 * ROWS && !(await state('s.combined.pipeline.sources.some((x) => x.id === "branches")')));
  await see('How far it got');
  await shot('4-repeated-key');
  await closeSources();

  // ---------- Build: clean it there ----------
  await go('Build');
  await tab('Pipeline & Sources');
  await see('How this data is made');
  await lookAt('silver', 'branches');
  await clickOn(page, 'Add a step to branches.csv', `[...document.querySelectorAll('main [data-source="branches"] button')].find((b) => b.textContent === 'Add a step')`);
  const inForm = (label, value) => page.eval(`(() => { const l = [...document.querySelectorAll('main form label')].find((x) => x.childNodes[0].textContent === ${JSON.stringify(label)}); const s = l.querySelector('select'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await inForm('Step', 'dedupe');
  await until('the key', () => page.eval(`!!${labelled('One row for each')}`));
  await pick('One row for each', 'branch');
  await inForm('Keep the latest by', 'contact_email');
  await shot('5-step');
  await click('Add the step');
  await until('the step', () => page.eval(`!!document.querySelector('[data-source="branches"] li[data-step="dedupe"]')`), 20_000);
  must('it says how many rows went in and came out', /4 → 3 rows/.test(await textOf(`document.querySelector('[data-source="branches"] li[data-step="dedupe"]')`)));
  await click('Combine…');
  await inDrawer('Combine again');
  await until('the lookup', () => page.eval(`!!document.querySelector('aside[aria-label="Data sources"] tr[data-step="lookup"]')`), 40_000);
  await idle();
  const joined = await one('SELECT count(*) AS n, CAST(sum(amount) AS DOUBLE) AS total, count(region) AS found FROM raw');
  must(`a lookup keeps the rows and the total (${JSON.stringify(joined)})`, joined.n === 3 * ROWS && joined.total === total && joined.found === (3 * ROWS * 3) / 4);
  must('the rows that found nothing are counted', /900 rows found no match/.test(await textOf(`document.querySelector('aside[aria-label="Data sources"] tr[data-step="lookup"]')`)));
  await closeSources();
  await tab('Schema & Governance');
  must('the email address is still marked after the lookup', await page.eval(`[...document.querySelectorAll('main tbody tr')].some((r) => r.innerText.includes('contact_email') && r.querySelector('[data-pii-badge]'))`));

  // ---------- The registry ----------
  await tab('Pipeline & Sources');
  await lookAt('silver', 'branches');
  await clickOn(page, 'Save branches.csv', `[...document.querySelectorAll('main [data-source="branches"] button')].find((b) => b.textContent === 'Save to workspace')`);
  await see("Viewers can't open it or see that it is there");
  await see('may say who someone is');
  await shot('6-save');
  await inDialog('Upload and save');
  await clickOn(page, 'Curated datasets', `[...document.querySelectorAll('main button')].find((b) => b.textContent.includes('Curated datasets'))`);
  await until('it in the registry', () => page.eval(`!!document.querySelector('tr[data-layer="silver"]')`), 20_000);
  await lookAt('silver', 'sales_2024');
  await clickOn(page, 'Save sales_2024.csv', `[...document.querySelectorAll('main [data-source="sales_2024"] button')].find((b) => b.textContent === 'Save to workspace')`);
  await inDialog('Upload and save');
  await until('the raw one', () => page.eval(`!!document.querySelector('tr[data-layer="raw"]')`), 20_000);
  await page.eval(`(async () => { const { run } = await import('/src/tools/index.ts'), { offerNow } = await import('/src/app/products.ts'), { firstChoice } = await import('/src/spec/promote.ts'); const r = await run('product.promote', { title: 'Sales by region', ...firstChoice(offerNow()) }); if (!r.ok) throw new Error(r.error); await (await import('/src/app/sources.ts')).loadDatasets(); })()`);
  await until('the Gold behind the draft', () => page.eval(`!!document.querySelector('tr[data-layer="gold"]')`), 20_000);
  must('it says what it was made of', /sales_2023.csv.*branches.csv.*3 steps/.test(await textOf(`document.querySelector('tr[data-layer="gold"]')`)));
  await clickOn(page, 'the Gold', `document.querySelector('tr[data-layer="gold"] button')`);
  await see('Look up region, contact_email in branches.csv');
  await page.eval(`document.querySelector('[data-build]')?.scrollTo(0, 0)`);
  await shot('7-registry');
  await page.eval(`document.querySelector('table[aria-label="What each step did"]')?.scrollIntoView({ block: 'center' })`);
  await shot('8-how-it-was-made');

  // ---------- A Viewer ----------
  await cloud.act('owner', 'invite', { workspace: ws, address: 'vera@example.com', new_role: 'viewer' });
  await cloud.act('vera', 'join_workspace', { invitation: (await cloud.rpc('vera', 'my_invites'))[0].id });
  must('a Viewer is told of none of them: nothing is verified yet', (await cloud.rpc('vera', 'list_datasets', { workspace: ws })).length === 0);
  const files = (await cloud.rpc('owner', 'list_datasets', { workspace: ws })).map((d) => d.file?.sha256 ?? d.snapshot?.sha256);
  must(`the Owner is told of all three (${files.length})`, files.length === 3 && files.every(Boolean));
  /** Straight from storage, past the app: how it answers for each file. */
  const asks = async (who) => { const { session } = await cloud.account(who); return Promise.all(files.map(async (f) => (await fetch(`${cloud.url}/storage/v1/object/authenticated/snapshots/${ws}/${f}`, { headers: { authorization: `Bearer ${session.access_token}` } })).ok)); };
  const [owner, vera] = [await asks('owner'), await asks('vera')];
  must(`the Owner can download each file, and the Viewer none (${owner} / ${vera})`, owner.every(Boolean) && !vera.some(Boolean));

  // ---------- Coming back ----------
  await until('the work to be saved', () => page.eval(`import('/src/app/autosave.ts').then((a) => a.useAutosave.getState().status === 'saved')`), 30_000);
  await fresh();
  await until('the work to come back', () => state(`s.phase === 'ready' && s.sources.length`), 40_000);
  must('all four sources and the combined rows are back', (await state('s.sources.length')) === 4 && (await one('SELECT count(*) AS n FROM raw')).n === 3 * ROWS && (await one('SELECT count(*) AS n FROM src_branches')).n === 4);
  await go('Explore');
  await openSources();
  await inDrawer('Take them apart');
  await see('The dashboard goes back to sales_2023.csv alone');
  await clickOn(page, 'yes', `document.querySelector('aside[aria-label="Data sources"] [role=alert] button')`);
  await until('the first file alone', () => state(`s.phase === 'ready' && s.profile.rows === ${ROWS} && !s.combined`), 40_000);
  await idle();
  await closeSources();
  await drawn();

  // ---------- From the registry ----------
  await page.eval(`import('/src/app/store.ts').then((s) => s.closeData())`);
  await see('Silver dataset');
  await shot('9-start');
  await clickOn(page, 'the raw dataset', `[...document.querySelectorAll('section[aria-labelledby="from-workspace"] button')].find((b) => /Raw dataset/.test(b.innerText))`);
  await until('it on the dashboard', () => state(`s.phase === 'ready' && s.fileName === 'sales_2024' && s.profile.rows === ${ROWS}`), 40_000);
  await drawn();
  must('no error is on screen', !(await says("couldn't")));

  // Mosaic says "Cleared" when a chart is replaced while its query runs, as when the data is closed.
  const bad = page.errors.filter((e) => !/favicon|Cleared/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
