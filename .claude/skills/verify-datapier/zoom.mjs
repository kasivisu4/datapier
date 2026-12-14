// Dates on bars, and zooming: real double-clicks, drags and clicks on a year and a half of daily prices, compared
// with totals worked out here from the same rows. `drive` holds drive.mjs's own helpers.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROWS = Array.from({ length: 546 }, (_, i) => ({ d: new Date(Date.UTC(2013, 6, 1 + i)), price: Math.round((70 + i / 12 + 6 * Math.sin(i / 9)) * 100) / 100 }))
  .filter((r) => r.d.getUTCDay() % 6 !== 0);
const inMonth = (m) => ROWS.filter((r) => r.d.toISOString().startsWith(m));

export async function checkZoom({ page, out }, drive) {
  const pickFrom = async (p, label, words) => { await openTab(p, 'Data'); await choose(p, label, words); };
  const { until, clickOn, button, sleep, pickFrom: choose, openMenu, openTab, loadFile } = drive;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const file = join(out, 'prices.csv');
  writeFileSync(file, ['Day,Price', ...ROWS.map((r) => `${r.d.toISOString().slice(0, 10)},${r.price}`)].join('\n'));
  await loadFile(page, file);
  const ev = page.eval;
  const idOf = (name) => ev(`window.__card(${JSON.stringify(name)}).dataset.tile`);
  const time = await idOf('Total Price by month'), hist = await idOf('Distribution of Price');
  const card = (id) => `document.querySelector('[data-tile="${id}"]')`;
  const text = (id) => ev(`${card(id)}.innerText.replace(/\\s+/g, ' ')`);
  const says = (id, words) => until(`"${words}" on the card`, async () => (await text(id)).includes(words), 8000).catch(async (e) => { await shot('failed'); throw new Error(`${e.message} Saw: ${await text(id)}`); }).then(() => console.log(`ok  it says "${words}"`));
  const BARS = 'g[aria-label="bar"] rect', BINS = 'g[aria-label="rect"] rect';
  const boxes = (id, sel) => ev(`[...${card(id)}.querySelectorAll('.mosaic-chart svg:not(.sketch) ${sel}')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height, w: r.width }; }).sort((a, b) => a.x - b.x)`);
  const count = (id, sel, n, what) => until(`${n} ${what}`, async () => (await boxes(id, sel)).length === n, 8000).then(() => console.log(`ok  ${n} ${what}`), async () => { await shot('failed'); throw new Error(`Expected ${n} ${what}, saw ${(await boxes(id, sel)).length}`); });
  const labels = (id) => ev(`[...${card(id)}.querySelectorAll('g[aria-label="x-axis tick label"] text')].map((t) => ({ t: [...t.childNodes].map((n) => n.textContent).join(' ').trim(), r: (({ left, right, bottom }) => ({ left, right, bottom }))(t.getBoundingClientRect()) })).filter((x) => x.t)`);
  const mouse = (type, x, y, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const click = async (p, n = 1) => { for (let i = 1; i <= n; i++) { await mouse('mousePressed', p.x, p.y, { clickCount: i }); await mouse('mouseReleased', p.x, p.y, { clickCount: i }); } };
  const center = async (id) => { await ev(`${card(id)}.scrollIntoView({ block: 'center' })`); await sleep(400); };
  const other = async () => Number((await ev(`document.body.innerText.match(/Rows\\s+([\\d,]+)/)[1]`)).replaceAll(',', ''));
  const tidy = async (id, what) => {
    const all = await labels(id);
    const edge = await ev(`${card(id)}.getBoundingClientRect().bottom`);
    must(`${what}: short labels that don't overlap (${all.slice(0, 4).map((l) => l.t).join(', ')}…)`, all.length > 2 && all.every((l, i) => l.t.length <= 12 && l.r.bottom < edge && (!i || l.r.left >= all[i - 1].r.right)), all);
  };

  // The chart from the report: bars by month, which once wrote a whole timestamp under each bar.
  await center(time);
  await openMenu(page, 'Total Price by month');
  await clickOn(page, 'Bars', `[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === 'Bars')`);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await count(time, BARS, 18, 'bars, one per month');
  await center(time);
  await tidy(time, 'months');
  const first = (await labels(time))[0].t;
  must('the first month is the first in the file', first === 'Jul 2013', first);
  await says(time, 'Double-click a month to see its days.');
  await shot('months');

  const june = (await boxes(time, BARS))[11];
  await click(june, 2);
  await says(time, 'All dates › Jun 2014 by day');
  await count(time, BARS, inMonth('2014-06').length, 'bars, one per day of June in the file');
  await sleep(500);
  await tidy(time, 'days');
  must('zooming filters no other chart', (await other()) === ROWS.length, await other());
  await shot('days');
  await clickOn(page, 'All dates', button('All dates'));
  await count(time, BARS, 18, 'months again');

  // One click filters the other charts, and offers the same zoom as a button.
  await center(time);
  await click((await boxes(time, BARS))[11]);
  await until('the other charts to filter', async () => (await other()) === inMonth('2014-06').length, 8000);
  await clickOn(page, 'Zoom in to Jun 2014', button('Zoom in to Jun 2014'));
  await says(time, 'All dates › Jun 2014');
  await until('the selection to clear', async () => (await other()) === ROWS.length, 8000);
  console.log('ok  the button zooms in too, and lets go of the selection');
  await clickOn(page, 'Undo', button('Undo'));
  await count(time, BARS, 18, 'months after Undo');

  // Two levels: years, months, days.
  await openMenu(page, 'Total Price by month').catch(() => openMenu(page, 'Total Price by Day (month)'));
  await pickFrom(page, 'X axis: group dates by', 'by year');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await count(time, BARS, 2, 'bars, one per year');
  await center(time);
  await click((await boxes(time, BARS))[1], 2);
  await says(time, 'All dates › 2014 by month');
  await says(time, 'Total Price by Day (month)');
  await count(time, BARS, 12, 'months of 2014');
  await center(time);
  await click((await boxes(time, BARS))[2], 2);
  await says(time, 'All dates › 2014 › Mar 2014 by day');
  await count(time, BARS, inMonth('2014-03').length, 'days of March');
  await clickOn(page, '2014', button('2014'));
  await count(time, BARS, 12, 'months of 2014 again');

  // A line: drag over part of it.
  await openMenu(page, await ev(`${card(time)}.querySelector('h3').textContent.trim()`));
  await clickOn(page, 'Line', `[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === 'Line')`);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await says(time, 'All dates › 2014 by month');
  await center(time);
  const [line] = await boxes(time, 'g[aria-label="line"] path');
  const at = (b, f) => ({ x: b.x - b.w / 2 + b.w * f, y: b.y });
  const drag = async (a, b) => { await mouse('mousePressed', a.x, a.y); for (let i = 1; i <= 5; i++) await mouse('mouseMoved', a.x + ((b.x - a.x) * i) / 5, a.y); await mouse('mouseReleased', b.x, a.y); };
  await drag(at(line, 0.25), at(line, 0.5));
  await sleep(800);
  await clickOn(page, 'Zoom in to the dragged months', button('Zoom in to Q2 2014'));
  await says(time, '2014 › Q2 2014 by day');
  const points = () => ev(`[...${card(time)}.querySelectorAll('g[aria-label="line"] path')].map((p) => p.getAttribute('d').split(/[ML]/).filter(Boolean).length).join()`);
  const want = String(inMonth('2014-04').length + inMonth('2014-05').length + inMonth('2014-06').length);
  await until(`${want} points`, async () => (await points()) === want, 8000).catch(async () => { throw new Error(`Expected ${want} points, saw ${await points()}`); });
  console.log(`ok  a dragged part of a line shows its ${want} days`);
  await shot('line');

  // The same line by quarter: Q1, Q2, not the month each starts in.
  await clickOn(page, 'All dates', button('All dates'));
  await openMenu(page, await ev(`${card(time)}.querySelector('h3').textContent.trim()`));
  await pickFrom(page, 'X axis: group dates by', 'by quarter');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until('quarters', async () => (await labels(time)).map((l) => l.t).join() === 'Q3 2013,Q4,Q1 2014,Q2,Q3,Q4', 8000).catch(async () => { await shot('failed'); throw new Error(`Expected Q3 2013, Q4, Q1 2014…, saw ${(await labels(time)).map((l) => l.t)}`); });
  console.log('ok  a line by quarter is labelled Q3 2013, Q4, Q1 2014, Q2…');
  await shot('quarters');

  // Numbers: one bar of the histogram, then a part of it.
  await center(hist);
  const bins = await boxes(hist, BINS);
  const tall = bins.reduce((a, b) => (b.h > a.h ? b : a));
  await click(tall, 2);
  await until('the zoomed histogram', async () => (await text(hist)).includes('All values ›'), 8000);
  const [, lo, hi] = (await text(hist)).match(/All values › ([\d.]+) to ([\d.]+)/).map(Number);
  const inside = ROWS.filter((r) => r.price >= lo && r.price < hi);
  await says(hist, 'Half are at');
  await until('finer bars', async () => (await boxes(hist, BINS)).length > 3, 8000);
  await shot('numbers');
  await sleep(500);
  const now = await boxes(hist, BINS);
  await drag({ x: now[0].x, y: tall.y }, { x: now.at(-1).x - 20, y: tall.y });
  await until('a button for the dragged range', () => ev(`[...${card(hist)}.querySelectorAll('button')].some((b) => /^Zoom in to [\\d.]+ to [\\d.]+$/.test(b.textContent))`), 8000);
  await shot('dragged');
  await clickOn(page, 'All values', button('All values'));
  await says(hist, 'Half are at');
  // A file whose dates are written as quarters.
  const quarterly = join(out, 'quarterly.csv');
  const QS = ['2025-Q3', '2025Q4', '2026-q1', 'Q2 2026', '2026 Q3', '2027Q2'];
  writeFileSync(quarterly, ['Period,Team,Sales', ...QS.flatMap((q, i) => ['North', 'South', 'West'].map((t, k) => `${q},${t},${(i + 1) * 10 + k}`))].join('\n'));
  const home = await ev('location.origin + location.pathname');
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Page.navigate', { url: home });
  await until('the start page', () => ev(`!!document.querySelector('input[type=file]')`), 20_000);
  await ev(drive.IN_PAGE);
  await loadFile(page, quarterly);
  const sales = await idOf('Total Sales by quarter');
  await until('quarters from the file', async () => (await labels(sales)).map((l) => l.t).join() === 'Q3 2025,Q4,Q1 2026,Q2,Q3,Q4,Q1 2027,Q2', 8000).catch(async () => { await shot('failed'); throw new Error(`Saw ${(await labels(sales)).map((l) => l.t)}`); });
  console.log('ok  2026-q1, 2027Q2 and the like are read as dates');
  must('it offers nothing finer than the file has', !(await text(sales)).includes('Double-click'), await text(sales));
  await openMenu(page, 'Total Sales by quarter');
  await openTab(page, 'Data');
  const offered = await ev(`[...document.querySelector('[role=dialog] [aria-label="X axis: group dates by"]').options].map((o) => o.textContent).join()`);
  must('grouping stops at quarters', /quarter/.test(offered) && !/month|week|day/.test(offered), offered);
  await clickOn(page, 'Bars', `[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === 'Bars')`);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await count(sales, BARS, QS.length, 'bars, one per quarter in the file');
  await shot('quarterly');
  const bad = page.errors.filter((e) => !/favicon/.test(e));
  must('the console has no errors', !bad.length, bad.join(' | ').slice(0, 600));
}
