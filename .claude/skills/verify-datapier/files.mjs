// Every way to load data, in both engines: files from the computer, links, and what is refused.
// Everything is served from this machine. `drive` holds drive.mjs's own helpers.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PARQUET = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/types.parquet');

// Read from the file with the DuckDB command line, not from the app: each column's type, and how its range starts.
const TYPES = {
  id: ['INTEGER', '0 … 199'], amount: ['DECIMAL(12,2)', '0.00 … 248.75'], day: ['DATE', '2020-01-01 … 2020-07-18'],
  at: ['TIMESTAMP', '2020-01-01 10:00:00.123456'], at_zone: ['TIMESTAMP', '2020-01-02 04:30:00 …'], clock: ['TIME'], flag: ['BOOLEAN'],
  big: ['BIGINT', '0 … 1792432651693457607'], region: ['VARCHAR'], gap: ['VARCHAR'], list: ['BIGINT[]'],
  pair: ['STRUCT(a BIGINT, b VARCHAR)'], uid: ['UUID'], ratio: ['FLOAT'], small: ['UTINYINT'],
};
const ROWS = Array.from({ length: 90 }, (_, i) => ({ id: i, seen: new Date(Date.UTC(2024, 0, 1 + i, 12)).toISOString(), place: ['North', 'South'][i % 2], size: i * 1.5 }));
const ROWS_TYPES = { id: ['BIGINT', '0 … 89'], seen: ['TIMESTAMP', '2024-01-01 12:00:00 … 2024-03-30 12:00:00'], place: ['VARCHAR'], size: ['DOUBLE', '0.0 … 133.5'] };

// A first quote, decimal and word, each only after 75,000 plain rows: more than DuckDB looks at by itself.
const LATE = ['Date,Country,Confirmed,Recovered,Deaths',
  ...Array.from({ length: 75_888 }, (_, i) => `${new Date(Date.UTC(2020, 0, 22 + (i % 800))).toISOString().slice(0, 10)},Country${i % 90},${i % 1000},${i % 7},${i % 3}`),
  '2020-01-22,"Korea, South",1,0.5,none'].join('\n');
const LATE_TYPES = { Date: ['DATE'], Country: ['VARCHAR'], Confirmed: ['BIGINT', '0 … 999'], Recovered: ['DOUBLE', '0.0 … 6.0'], Deaths: ['VARCHAR'] };

export async function checkFiles({ page, url, out, web }, drive) {
  const { until, clickOn, button, sleep, IN_PAGE } = drive;
  const dir = join(out, 'data');
  mkdirSync(dir, { recursive: true });
  const write = (name, content) => { writeFileSync(join(dir, name), content); return join(dir, name); };
  const says = (t) => page.eval(`document.body.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(t)})`);
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const open = async (query) => {
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Page.navigate', { url: new URL(query, url).href });
    await until('the start page', () => says('Use sample lending data'));
    await page.eval(IN_PAGE);
  };
  const choose = async (file) => {
    const { root } = await page.send('DOM.getDocument');
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [file] });
  };
  const follow = async (link) => {
    await page.eval(`{ if (!document.querySelector('[aria-label="Link to a data file"]')) document.querySelector('section[aria-label="Link"] > button').click(); }`);
    await until('the link box', () => page.eval(`!!document.querySelector('[aria-label="Link to a data file"]')`));
    await clickOn(page, 'the link box', `document.querySelector('[aria-label="Link to a data file"]')`);
    await page.eval(`document.activeElement.select()`);
    await page.send('Input.insertText', { text: link });
    await clickOn(page, '"Open link"', button('Open link'));
  };
  const error = () => page.eval(`document.querySelector('p[role=alert]')?.innerText ?? null`);
  /** What the Schema tab says: its title, and each column's type, missing share, and range or top values. */
  const profiled = async () => {
    const bad = await until('the data to load', async () => (await error()) ?? ((await page.eval(`document.querySelector('nav[aria-label="Workspaces"] [aria-label="Build"]')?.disabled === false`)) && true), 60_000);
    if (bad !== true) throw new Error(`The file didn't load: ${bad}`);
    await clickOn(page, '"Build"', `document.querySelector('nav[aria-label="Workspaces"] [aria-label="Build"]')`);
    await clickOn(page, '"Schema"', button('Schema'));
    await until('the profile', () => page.eval(`!!document.querySelector('td.font-mono')`));
    return page.eval(`({
      title: document.querySelector('td.font-mono').closest('section').querySelector('h3').textContent,
      columns: Object.fromEntries([...document.querySelectorAll('tr')].filter((r) => r.querySelector('td.font-mono')).map((r) => {
        const c = [...r.cells].map((x) => x.textContent);
        return [c[0], { type: c[2], missing: c[3], range: c[5] }];
      })),
    })`);
  };
  const same = (what, seen, want) => must(what, Object.entries(want).every(([name, [type, range = '']]) => seen.columns[name]?.type === type && seen.columns[name].range.startsWith(range)), seen.columns);

  const texts = {
    'a CSV file with UTC times': write('times.csv', ['id,seen,place,size', ...ROWS.map((r) => Object.values(r).join())].join('\n')),
    'a JSON file': write('rows.json', JSON.stringify(ROWS)),
    'a JSON Lines file': write('rows.jsonl', ROWS.map((r) => JSON.stringify(r)).join('\n')),
  };

  await page.watchHosts();
  // The dev server sends each module on its own, and a page remembers only its first 250 downloads: make room for the engine's.
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'performance.setResourceTimingBufferSize(5000)' });
  for (const [engine, query, worker] of [['threaded', '/', 'threads'], ['single-threaded', '/?single-thread', 'base']]) {
    console.log(`\n${engine} engine`);
    page.seen.workers.length = 0;
    page.seen.others.length = 0;

    await open(query);
    await choose(PARQUET);
    const seen = await profiled();
    const workers = await page.eval(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.endsWith('.worker.js'))`);
    must(`this is the ${engine} engine`, workers[0]?.endsWith(`duckdb-browser-${worker}.worker.js`), workers);
    must('a Parquet file opens with all its rows', seen.title === 'types.parquet: 200 rows, 15 columns', seen.title);
    same('its column types and values are kept', seen, TYPES);
    must('missing text and empty text stay apart', seen.columns.gap.missing === '33.5%', seen.columns.gap);
    must('the Parquet extension came from this app', page.seen.workers.some((u) => u.startsWith(new URL('/duckdb-extensions/', url).href) && u.includes('parquet')), page.seen.workers);
    await shot(`parquet-${worker}`);

    for (const [what, file] of Object.entries(texts)) {
      await open(query);
      await choose(file);
      same(`${what} opens`, await profiled(), ROWS_TYPES);
      await clickOn(page, '"Explore"', `document.querySelector('nav[aria-label="Workspaces"] [aria-label="Explore"]')`);
      const drawn = `document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length`;
      await until('four charts', () => page.eval(`${drawn} === 4`), 60_000);
      await sleep(1000);
      const total = ROWS.reduce((sum, r) => sum + r.size, 0).toLocaleString('en-US');
      must(`  and shows 90 rows and a total of ${total}`, (await says('Rows ? 90')) && (await says(`Total size ? ${total}`)), (await page.eval('document.body.innerText')).slice(0, 400));
      // Three months in UTC, so the line has three points. Grouping times by month is what once failed.
      const line = await page.eval(`[...document.querySelectorAll('section')].find((s) => s.querySelector('h3')?.textContent.trim() === 'Total size by month')?.querySelector('g[aria-label="line"] path')?.getAttribute('d') ?? null`);
      must('  and its line by month has a point for each of the 3 months', line?.split(/[ML]/).filter(Boolean).length === 3, line);
    }
    await shot(`charts-${worker}`);

    await open(query);
    await choose(write('late.csv', LATE));
    const late = await profiled();
    must('a CSV file whose first quote is on line 75,890 opens with every row', late.title === 'late.csv: 75,889 rows, 5 columns', late.title);
    same('and columns that change that far down get the right type', late, LATE_TYPES);

    await open(query);
    await follow(`${web.url}/types.parquet`);
    same('a link to a Parquet file opens', await profiled(), TYPES);
    await open(query);
    await follow(`${web.url}/download`);
    same("so does a link that doesn't say what it is", await profiled(), TYPES);

    await open(query);
    const refuses = async (what, act, words) => {
      await act();
      await until(`"${words}"`, async () => (await error())?.includes(words), 15_000).catch(async (e) => { throw new Error(`${e.message} Saw ${await error()}`); });
      console.log(`ok  refuses ${what}: "${words}"`);
    };
    await refuses('a file that is not Parquet', () => choose(write('fake.parquet', 'a,b\n1,2')), 'it is not a Parquet file');
    await refuses('a link that opens a page', () => follow(`${web.url}/signin.csv`), 'This is a web page, not a data file.');
    await refuses('a link to nothing', () => follow(`${web.url}/gone.csv`), 'There is no file at this link');
    await refuses('a website that lets no other site read it', () => follow(`${web.url}/closed.csv`), "couldn't be downloaded");
    await refuses('a folder', () => follow('https://github.com/owner/repo/tree/main/data'), 'This GitHub link is not a file.');
    await refuses('a cut-off Parquet file', () => choose(write('cut.parquet', readFileSync(PARQUET).subarray(0, 4000))), "This Parquet file can't be read.");
    await refuses('a CSV file with a broken row', () => choose(write('broken.csv', `a,b\n${'1,2\n'.repeat(3000)}3\n${'1,2\n'.repeat(3000)}`)), "This CSV file can't be read. DuckDB says: CSV Error on Line: 3002");
    await shot(`refused-${worker}`);
    await choose(PARQUET);
    same('a good file still opens after those', await profiled(), TYPES);
    must('nothing outside this machine was contacted', page.seen.others.length === 0, page.seen.others);
  }
}
