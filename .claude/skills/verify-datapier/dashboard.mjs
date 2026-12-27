// The full dashboard: what a headline number is compared with, the control bar, filters in the address, the share
// table, What's running, and PNG and CSV export. Every expected number is worked out here from the files' own lines.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cells = (csv) => { const [head, ...lines] = csv.trim().split(/\r?\n/); const names = head.split(','); return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [names[i], v]))); };

export async function checkDashboard({ page, out, url, csv }, { until, clickOn, button, sleep, IN_PAGE, loadSample, loadFile }) {
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const ev = page.eval;
  const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  const value = (kpi) => text(`[data-kpi="${kpi}"] [data-value]`);
  const is = (what, read, want) => until(what, async () => (await read()) === want, 15_000).then(() => console.log(`ok  ${what}: ${want}`), async () => { await shot('failed'); throw new Error(`${what}: expected ${want}, saw ${await read()}`); });
  const click = (what, expr) => clickOn(page, what, expr);
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const tool = (id, args) => ev(`(async () => { const { runById } = await import('/src/tools/index.ts'); const r = await runById(${JSON.stringify(id)}, ${JSON.stringify(args)}, 'user'); if (!r.ok) throw new Error(r.error); return r.result; })()`);
  const settled = () => until('the charts', () => ev(`!document.querySelector('.sketch') && !document.querySelector('[data-pending]')`), 30_000).then(() => sleep(600));
  const int = (n) => n.toLocaleString('en-US');
  await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: out });
  const downloaded = async (name) => { const path = join(out, name); await until(`the file ${name}`, () => existsSync(path) && readFileSync(path).length > 0, 20_000); return readFileSync(path); };

  // The sample's loans, less the latest month, which the drafted Brief leaves out.
  const all = cells(readFileSync(csv, 'utf8'));
  const lastMonth = all.reduce((m, r) => (r.issue_date.slice(0, 7) > m ? r.issue_date.slice(0, 7) : m), '');
  const loans = all.filter((r) => r.issue_date.slice(0, 7) !== lastMonth);
  const months = [...new Set(loans.map((r) => r.issue_date.slice(0, 7)))].sort();
  const inMonth = (m) => loans.filter((r) => r.issue_date.startsWith(m)).length;
  const arrow = (d) => `${d > 0 ? '▲' : '▼'} ${int(Math.abs(d))}`;

  await loadSample(page);
  await settled();

  // ---------- Headline numbers ----------
  const [before, last] = months.slice(-2);
  const change = inMonth(last) - inMonth(before);
  await until('the change over the last month', async () => (await text('[data-kpi="loans"] [data-compared="month"]')).includes(arrow(change)), 15_000);
  must(`with no filter, loans are compared with the month before (${arrow(change)})`, true);

  // ---------- The control bar ----------
  await click('the dashboard menu', q('[aria-label="More for this dashboard"]'));
  await click('Add control bar', q('[aria-label="Add control bar"]'));
  await until('the control bar', () => ev(`!!document.querySelector('[data-block="controls"] [data-control="chips"] button')`), 10_000);
  await settled();
  await click('Last 12 months', `[...document.querySelectorAll('[data-block="controls"] button')].find((b) => b.textContent === 'Last 12 months')`);
  const filtersNow = () => ev(`(async () => { const { readFilters } = await import('/src/core/filterLink.ts'); return readFilters(location.hash); })()`);
  await until('the filter in the address', async () => (await filtersNow())?.some((f) => f.min), 10_000);
  const from = (await filtersNow()).find((f) => f.min).min;
  // The period before is as long as the rows of this one: from the filter's start to the last loan kept.
  const DAY = 86_400_000, day = (d) => Date.parse(`${d}T00:00:00Z`), newest = loans.reduce((m, r) => (r.issue_date > m ? r.issue_date : m), '');
  const start = new Date(day(from) - (day(newest) - day(from) + DAY)).toISOString().slice(0, 10);
  const year = loans.filter((r) => r.issue_date >= from), earlier = loans.filter((r) => r.issue_date >= start && r.issue_date < from);
  await is('the control bar narrows the headline numbers', () => value('loans'), int(year.length));
  await until('the change over the period before', async () => (await text('[data-kpi="loans"] [data-compared="period"]')).includes(arrow(year.length - earlier.length)), 15_000);
  must(`under a date filter, loans are compared with the same number of days before (${arrow(year.length - earlier.length)})`, true);

  const pill = `document.querySelector('[data-block="controls"] [data-control="chips"] button[aria-pressed]')`;
  await until('a segment pill', () => ev(`!!${pill}`), 10_000);
  const [column, segment] = (await ev(`${pill}.getAttribute('aria-label')`)).split(': ');
  const csvColumn = column in all[0] ? column : Object.keys(all[0]).find((k) => k.toLowerCase() === column.toLowerCase().replace(/ /g, '_'));
  must(`the segment pills are of a column in the file (${column})`, !!csvColumn, Object.keys(all[0]));
  await click(`the pill ${segment}`, pill);
  const both = year.filter((r) => r[csvColumn] === segment).length;
  await is('a segment pill narrows them too', () => value('loans'), int(both));
  await settled();
  await is('every chart is drawn under both', () => ev(`String(document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4)`), 'true');
  await shot('1-control-bar');
  if (await ev(`!!document.querySelector('[data-rail-toggle][aria-expanded="false"]')`)) await click('the filters', q('[data-rail-toggle]'));
  must('the filters beside the charts show the same filters', (await ev(`document.querySelector('[aria-label^="Filters in use"]')?.getAttribute('aria-label')`)) === 'Filters in use (2)', await text('#filter-rail'));

  // ---------- The link ----------
  const hash = await ev('location.hash');
  must('the address holds the filters and no rows', hash.startsWith('#f=') && hash.length < 400, hash);
  await page.send('Page.navigate', { url: `${url}${hash}` });
  await until('the start page', () => ev(`document.body.innerText.includes('Use sample lending data')`), 30_000);
  await loadSample(page);
  await is('the link reopens the same view', () => value('loans'), int(both));
  await settled();

  // ---------- Reset ----------
  await tool('block.controls', {});
  await click('Reset', q('[data-block="controls"] [data-reset]'));
  await is('Reset shows every loan again', () => value('loans'), int(loans.length));
  must('and the address says there are none', (await filtersNow())?.length === 0, await ev('location.hash'));

  // ---------- The share table ----------
  await tool('chart.create', { title: 'Lent by grade', spec: { mark: 'table', x: { role: 'grade' }, y: { measure: 'amount_lent' } } });
  const card = `window.__card('Lent by grade')`;
  await ev(IN_PAGE);
  await until('the share table', () => ev(`!!${card}?.querySelector('[data-share-table] tbody tr')`), 20_000);
  const rows = await ev(`[...${card}.querySelectorAll('[data-share-table] tbody tr')].map((tr) => ({ grade: tr.cells[0].textContent, shares: [...tr.querySelectorAll('[data-share-bar]')].map((b) => parseFloat(b.style.width)) }))`);
  const total = loans.reduce((s, r) => s + Number(r.loan_amount), 0);
  const shareOf = (g) => (100 * loans.filter((r) => r.grade === g).reduce((s, r) => s + Number(r.loan_amount), 0)) / total;
  must('it has a row for each grade', rows.length === new Set(loans.map((r) => r.grade)).size, rows);
  must('each bar is its grade\'s share of the amount lent', rows.every((r) => Math.abs(r.shares[0] - shareOf(r.grade)) < 0.01), rows);
  await ev(`${card}.scrollIntoView({ block: 'center' })`);
  await sleep(500);
  await shot('2-share-table');

  // ---------- What's running ----------
  await click("What's running", q('[data-running] summary'));
  await until('every timing', () => ev(`(() => { const all = [...document.querySelectorAll('[data-running] [data-timing]')]; return all.length >= 5 && all.every((t) => t.textContent.includes(' ms')); })()`), 30_000);
  const timings = await ev(`[...document.querySelectorAll('[data-running-chart]')].map((d) => d.innerText.replace(/\\s+/g, ' '))`);
  const mine = timings.find((t) => t.startsWith('Lent by grade')) ?? '';
  must('each chart says its rows read, rows back and time', mine.includes(`${int(loans.length)} raw rows → ${rows.length} rollup rows`), timings);
  await ev(`document.querySelector('[data-running]').scrollIntoView({ block: 'start' })`);
  await sleep(300);
  await shot('3-whats-running');

  // ---------- Export ----------
  const menu = async (title, item) => {
    await ev(`window.__card(${JSON.stringify(title)}).scrollIntoView({ block: 'center' })`);
    await click(`the ⋯ of ${title}`, `window.__card(${JSON.stringify(title)}).querySelector('[aria-label="More for this chart"]')`);
    await click(item, button(item));
  };
  await menu('Lent by grade', 'Download CSV');
  const table = (await downloaded('Lent-by-grade.csv')).toString().trim().split(/\r?\n/);
  must('the CSV has the table\'s rows', table.length === rows.length + 1, table);
  must('and its numbers add up to the amount lent', Math.abs(table.slice(1).reduce((s, l) => s + Number(l.split(',').at(-1)), 0) - total / 1e6) < 0.001, table);
  await menu('Default rate by grade', 'Download PNG');
  const png = await downloaded('Default-rate-by-grade.png');
  must('the PNG is a picture', png.subarray(1, 4).toString() === 'PNG' && png.length > 5000, png.length);
  // The title is in the top strip: some of its pixels are far from the corner's colour.
  const inked = await ev(`(async () => {
    const i = new Image(); i.src = 'data:image/png;base64,${png.toString('base64')}'; await i.decode();
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0);
    const d = c.getImageData(0, 32, i.width, 28).data, [r, g, b] = c.getImageData(0, 0, 1, 1).data;
    let n = 0; for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - r) + Math.abs(d[k + 1] - g) + Math.abs(d[k + 2] - b) > 200) n++;
    return n;
  })()`);
  must('and its title can be read', inked > 100, inked);
  await click('the dashboard menu', q('[aria-label="More for this dashboard"]'));
  await click('Download rows (CSV)', q('[aria-label="Download rows (CSV)"]'));
  const lines = (await downloaded('loans.csv')).toString().trim().split(/\r?\n/);
  must(`the rows' CSV has every row the dashboard shows (${int(loans.length)})`, lines.length === loans.length + 1, lines.length);

  // ---------- Dark ----------
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await ev('scrollTo(0, 0); document.querySelector("main .overflow-y-auto").scrollTop = 0');
  await sleep(800);
  await shot('4-dark');
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  // ---------- A file with gaps and a column about people ----------
  const file = join(out, 'people.csv');
  writeFileSync(file, ['email,team,score', ...Array.from({ length: 60 }, (_, i) => `p${i}@example.com,${i % 3 ? 'blue' : 'red'},${i % 3 || i % 9 === 0 ? i : ''}`)].join('\n'));
  await page.send('Page.navigate', { url });
  await until('the start page', () => ev(`document.body.innerText.includes('Use sample lending data')`), 30_000);
  await loadFile(page, file);
  await tool('chart.create', { title: 'Score by team', spec: { mark: 'table', x: { field: 'team' }, y: { field: 'score', aggregate: 'sum' } } });
  await ev(IN_PAGE);
  const scores = `window.__card('Score by team')`;
  await until('the share table', () => ev(`!!${scores}?.querySelector('[data-share-table] tbody tr')`), 20_000);
  const few = await ev(`[...${scores}.querySelectorAll('[data-share-table] tbody tr')].map((tr) => [tr.cells[0].textContent, !!tr.querySelector('[data-few]')])`);
  must('a group where under half have a value is marked, and no other', JSON.stringify(few.sort()) === JSON.stringify([['blue', false], ['red', true]]), few);
  await ev(`${scores}.scrollIntoView({ block: 'center' })`);
  await sleep(400);
  await shot('5-few-measured');
  await tool('filter.set', { on: 'dashboard', column: 'email', keep: ['p1@example.com', 'p2@example.com'] });
  await until('the note', () => ev(`!!document.querySelector('[data-address-note]')`), 10_000);
  must('a filter on a column about people stays out of the address', !(await ev(`atob((location.hash.split('f=')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))`)).includes('example.com'), await ev('location.hash'));
  await click('the dashboard menu', q('[aria-label="More for this dashboard"]'));
  await click('Download rows (CSV)', q('[aria-label="Download rows (CSV)"]'));
  const kept = (await downloaded('people-filtered.csv')).toString();
  must('the rows\' CSV leaves that column out', !kept.includes('example.com') && kept.split(/\r?\n/)[0].startsWith('team,score') && !kept.includes('\\N'), kept.slice(0, 80));
  if (page.errors.length) throw new Error(`console error: ${page.errors[0].slice(0, 300)}`);
}
