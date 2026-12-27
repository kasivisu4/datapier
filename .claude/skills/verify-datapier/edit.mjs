// The chart editor, control by control, on a small file with known numbers. Tables are read as text and
// compared with totals worked out here, from the same rows, so a wrong X, Y or calculation can't pass.
// `drive` holds drive.mjs's own helpers.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PLACES = [['France', 'Europe', 1], ['Italy', 'Europe', 2], ['Korea, South', 'Asia', 5], ['Japan', 'Asia', 3], ['Peru', 'America', 4]];
const ROWS = PLACES.flatMap(([country, continent, k]) => Array.from({ length: 120 }, (_, i) => ({
  Date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), Country: country, Continent: continent, Confirmed: k * (i + 1), Deaths: ((k * i) % 7) + k,
})));
const text = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
/** The way a table writes a number. */
const inTable = (n) => n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) >= 1 ? 2 : 4 });
const groups = (key, rows = ROWS) => Object.entries(Object.groupBy(rows, (r) => (typeof key === 'function' ? key(r) : r[key])));
const sum = (rows, c) => rows.reduce((a, r) => a + r[c], 0);

export async function checkEditor({ page, out }, drive) {
  const { until, clickOn, button, sleep, pickFrom, openMenu, openTab, reveal, loadFile } = drive;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const file = join(out, 'places.csv');
  writeFileSync(file, ['Date,Country,Continent,Confirmed,Deaths', ...ROWS.map((r) => Object.values(r).map((v) => (String(v).includes(',') ? `"${v}"` : v)).join())].join('\n'));
  await loadFile(page, file);

  // The editor closes over a title that changes with the chart, so cards are found by their id.
  let tile;
  const card = () => `document.querySelector('[data-tile="${tile}"]')`;
  const title = () => page.eval(`${card()}.querySelector('h3').textContent.trim()`);
  const see = async (want) => { await until(`the title "${want}"`, async () => (await title()) === want, 8000).catch(async (e) => { throw new Error(`${e.message} Saw "${await title()}": ${(await page.eval(`${card()}.innerText`)).slice(0, 500)}`); }); console.log(`ok  it is now "${want}"`); };
  const start = async (name) => { tile = await page.eval(`window.__card(${JSON.stringify(name)}).dataset.tile`); await openMenu(page, name); };
  const rowOf = (row) => `[...document.querySelectorAll('aside[data-for] span')].find((s) => s.textContent === ${JSON.stringify(row)})`;
  const choice = async (row, words) => { await reveal(page, rowOf(row)); await clickOn(page, `${row} → ${words}`, `[...[...document.querySelectorAll('aside[data-for] span')].find((s) => s.textContent === ${JSON.stringify(row)}).parentElement.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(words)})`); };
  const pick = async (label, words) => { await reveal(page, `document.querySelector('aside[data-for] select[aria-label=${JSON.stringify(label)}]')`); return until(`"${words}" in "${label}"`, () => pickFrom(page, label, words).then(() => true, () => false), 5000); };
  const type = async (label, words) => {
    await reveal(page, `document.querySelector('aside[data-for] [aria-label=${JSON.stringify(label)}]')`);
    await clickOn(page, label, `document.querySelector('aside[data-for] [aria-label=${JSON.stringify(label)}]')`);
    await page.eval(`document.activeElement.select?.()`);
    if (words) await page.send('Input.insertText', { text: words });
    else await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  };
  const enter = () => page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
  const marks = (tag) => page.eval(`${card()}.querySelectorAll('.mosaic-chart svg:not(.sketch) ${tag}').length`);
  const drawn = (what, tag, n) => until(`${n} ${what}`, async () => (await marks(tag)) === n, 8000).then(() => console.log(`ok  ${n} ${what}`), async () => { throw new Error(`Expected ${n} ${what}, saw ${await marks(tag)}`); });
  const points = () => page.eval(`[...${card()}.querySelectorAll('g[aria-label="line"] path')].map((p) => p.getAttribute('d').split(/[ML]/).filter(Boolean).length).join()`);
  /** A table's rows, sorted by name, against the numbers worked out here. */
  const table = async (what, want) => {
    const now = () => page.eval(`[...${card()}.querySelectorAll('table tr')].slice(1).map((r) => [...r.cells].slice(0, 2).map((c) => (c.querySelector("[data-share-bar]")?.parentElement.previousElementSibling ?? c).textContent.trim()).join(" | ")).sort()`);
    const right = want.map((r) => r.join(' | ')).sort();
    await until(what, async () => (await now()).join('\n') === right.join('\n'), 8000).catch(async () => { throw new Error(`${what}: expected ${JSON.stringify(right)}, saw ${JSON.stringify(await now())}`); });
    console.log(`ok  ${what}`);
  };
  const BARS = 'g[aria-label="bar"] rect', BINS = 'g[aria-label="rect"] rect', DOTS = 'g[aria-label="dot"] circle';

  const { eval: ev } = page;
  must('a histogram says how to read it', await ev(`document.body.innerText.replace(/\\s+/g, ' ').includes('Taller bar, more rows with Confirmed in that range. Half are at')`));

  await start('Average Confirmed by Country');
  await openTab(page, 'Data');
  await until('the editor to show this chart', () => page.eval(`document.querySelector('aside[data-for]')?.innerText.includes('Average Confirmed by Country')`));
  const measured = async () => ((await page.eval(`document.querySelector('aside[data-for] select[aria-label="X axis"]').selectedOptions[0].textContent`)) .includes('Confirmed') ? 'X axis' : 'Y axis');
  await pick(await measured(), 'Deaths');
  await see('Average Deaths by Country');
  await choice('Chart', 'Table');
  await table('averages of another column match the file', groups('Country').map(([c, r]) => [c, inTable(sum(r, 'Deaths') / r.length)]));
  await pick('Value: how to combine', 'Total');
  await pick('Group by', 'Continent');
  await see('Total Deaths by Continent');
  await table('totals by another column match the file', groups('Continent').map(([c, r]) => [c, inTable(sum(r, 'Deaths'))]));

  await choice('Chart', 'Bars');
  await drawn('bars, one per continent', BARS, 3);
  const upright = () => ev(`(() => { const r = [...${card()}.querySelectorAll('${BARS}')].map((e) => e.getBoundingClientRect()); return new Set(r.map((b) => Math.round(b.bottom))).size === 1; })()`);
  const was = await upright();
  await openTab(page, 'Data'); await clickOn(page, 'Swap X and Y', button('Swap X and Y'));
  await until('the bars to turn', async () => (await marks(BARS)) === 3 && (await upright()) !== was, 8000);
  console.log('ok  Swap X and Y turns the bars');
  await pick('Color', 'Country');
  await drawn('colored pieces, one per country', BARS, 5);
  await shot('color');
  await pick('Color', 'One color');
  await drawn('bars again', BARS, 3);
  await choice('Chart', 'Dots');
  await drawn('dots', DOTS, 3);

  await choice('Chart', 'Line');
  await see('Total Deaths by Date (month)');
  await until('a point per month', async () => (await points()) === '4', 8000).catch(async () => { throw new Error(`Expected 4 points, saw ${await points()}`); });
  await pick('X axis: group dates by', 'by day');
  await until('a point per day', async () => (await points()) === '120', 8000).catch(async () => { throw new Error(`Expected 120 points, saw ${await points()}`); });
  console.log('ok  a line goes from months (4 points) to days (120)');
  await pick('Color', 'Continent');
  await until('a line per continent', async () => (await points()) === '120,120,120', 8000).catch(async () => { throw new Error(`Expected three lines, saw ${await points()}`); });
  console.log('ok  color splits it into three lines');
  await shot('line');

  await choice('Chart', 'Histogram');
  await see('Distribution of Deaths and Continent');
  await pick('Color', 'One color');
  await pick('X axis', 'Confirmed');
  await see('Distribution of Confirmed');
  await sleep(600);
  const auto = await marks(BINS);
  await choice('Bars', '50');
  await until('more, thinner bars', async () => (await marks(BINS)) > auto * 1.5, 8000).catch(async () => { throw new Error(`50 bars drew ${await marks(BINS)}, auto ${auto}`); });
  console.log(`ok  Bars 50 cuts it finer (${auto} → ${await marks(BINS)})`);

  await type('Title', 'Cases');
  await enter();
  await see('Cases');
  await type('Axis name', 'People');
  await enter();
  await until('the axis name', () => ev(`${card()}.querySelector('.mosaic-chart svg:not(.sketch)').textContent.includes('People')`), 8000);
  console.log('ok  the title and the axis take a new name');
  await choice('Chart', 'Number');
  await until('one number', () => ev(`${card()}.innerText.includes(${JSON.stringify(text(sum(ROWS, 'Confirmed') / ROWS.length))})`), 8000).catch(async () => { throw new Error(`Expected ${text(sum(ROWS, 'Confirmed') / ROWS.length)}, saw ${await ev(`${card()}.innerText`)}`); });
  console.log('ok  the number is the average over every row');

  await clickOn(page, 'Reset', `[...document.querySelectorAll('aside[data-for] button')].find((b) => b.textContent === 'Reset')`);
  await see('Average Confirmed by Country');

  // Drag a column onto an axis, with the mouse; then take it back with the editor's own Undo.
  const mid = (expr) => ev(`(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const mouse = (type, p, held) => page.send('Input.dispatchMouseEvent', { type, ...p, button: held ? 'left' : 'none', buttons: held && type !== 'mouseReleased' ? 1 : 0, clickCount: 1 });
  await reveal(page, `document.querySelector('[data-drop="Color"]')`);
  const value = (await ev(`document.querySelector('[data-drop="X axis"] select').selectedOptions[0].textContent`)) .includes('Confirmed') ? 'X axis' : 'Y axis';
  const drop = async (column, onto) => {
    const a = await mid(`[...document.querySelectorAll('aside[data-for] [draggable]')].find((c) => c.textContent.endsWith('${column}'))`), b = await mid(`document.querySelector('[data-drop="${onto}"]')`);
    // Chrome hands a real drag over to the system; intercepted, it can be carried on from here.
    await page.send('Input.setInterceptDrags', { enabled: true });
    await mouse('mouseMoved', a); await mouse('mousePressed', a, true);
    for (const k of [4, 12]) { await mouse('mouseMoved', { x: a.x + k, y: a.y - k }, true); await sleep(80); }
    await until('the places to drop it', () => ev(`!!document.querySelector('[data-drop].border-dashed')`), 3000);
    const data = { items: [{ mimeType: 'text/plain', data: column }], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver']) { await page.send('Input.dispatchDragEvent', { type, ...b, data }); await sleep(80); }
    await shot('dragging');
    await page.send('Input.dispatchDragEvent', { type: 'drop', ...b, data });
    await mouse('mouseReleased', b, true);
    await page.send('Input.setInterceptDrags', { enabled: false });
  };
  await drop('Deaths', value);
  await see('Average Deaths by Country');
  await clickOn(page, 'Undo in the editor', `[...document.querySelectorAll('aside[data-for] button')].find((b) => b.textContent.includes('Undo'))`);
  await see('Average Confirmed by Country');
  await drop('Date', 'Color');
  await until('a reason why not', () => ev(`document.querySelector('[role=alert]')?.textContent.includes("can't be told apart by color")`), 5000);
  console.log('ok  a column that can\'t be a color is refused, with the reason');

  // Notes and a filter on this chart alone.
  await openTab(page, 'Mark');
  await choice('Highlight', '3 highest');
  const faded = () => ev(`[...${card()}.querySelectorAll('${BARS}')].filter((r) => Number(getComputedStyle(r).fillOpacity) < 0.5).length`);
  await until('two faded bars', async () => (await faded()) === 2, 8000).catch(async () => { throw new Error(`Expected 2 faded bars, saw ${await faded()}`); });
  console.log('ok  highlighting the 3 highest fades the other 2');
  await type('Line value', '150');
  await type('Line name', 'Target');
  await clickOn(page, 'Add line', button('Add line'));
  await until('the line', () => ev(`${card()}.innerText.includes('Target · 150')`), 8000);
  await pick('Note on', 'Korea, South');
  await type('Note text', 'Our focus');
  await clickOn(page, 'Add note', button('Add note'));
  await until('the note', () => ev(`${card()}.querySelector('.mosaic-chart svg:not(.sketch)').textContent.includes('Our focus')`), 8000);
  console.log('ok  a line and a note are drawn');
  // Words on the plot: put there, dragged, moved with the arrows, and never outside the plot.
  await type('Text on the chart', 'Ports were shut in 2024');
  await clickOn(page, 'Add text', button('Add text'));
  await until('a number to be refused', () => ev(`document.querySelector('[role=alert]')?.textContent.includes("can't contain numbers")`), 8000);
  await type('Text on the chart', 'Most of these are ports');
  await clickOn(page, 'Add text', button('Add text'));
  const onPlot = () => ev(`(() => { const b = ${card()}.querySelector('[data-words] button'); if (!b) return null; const r = b.getBoundingClientRect(), p = b.parentElement.getBoundingClientRect(); return { text: b.textContent, x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left - p.left, top: r.top - p.top, inside: r.left >= p.left - 1 && r.right <= p.right + 1 && r.top >= p.top - 1 && r.bottom <= p.bottom + 1 }; })()`);
  await until('the words', async () => (await onPlot())?.text === 'Most of these are ports', 8000);
  await ev(`${card()}.querySelector('[data-words]').scrollIntoView({ block: 'center' })`);
  await sleep(400);
  const put = await onPlot();
  must('words go on the plot, inside it', put.inside, put);
  const pointer = (type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const dragBy = async (dx, dy) => { const w = await onPlot(); await pointer('mousePressed', w.x, w.y); for (const k of [0.3, 0.7, 1]) { await pointer('mouseMoved', w.x + dx * k, w.y + dy * k); await sleep(40); } await pointer('mouseReleased', w.x + dx, w.y + dy); await sleep(700); };
  await dragBy(-60, -40);
  const moved = await onPlot();
  must('they go where they are dragged', Math.abs(moved.left - put.left + 60) < 4 && Math.abs(moved.top - put.top + 40) < 4, [put, moved]);
  must('and nothing on the chart is selected or filtered by that', (await marks(BARS)) === 5 && !(await ev(`${card()}.innerText.includes('Zoom in to')`)));
  await dragBy(-2000, 2000);
  must('dragged far away they stop at the edge', (await onPlot()).inside && (await onPlot()).left < 2, await onPlot());
  await ev(`${card()}.querySelector('[data-words] button').focus()`);
  const startsAt = (await onPlot()).left;
  for (let i = 0; i < 3; i++) await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await sleep(1200);
  must('the arrows move them', (await onPlot()).left > startsAt + 2, await onPlot());
  await shot('words');
  await type('Line value', '99999999');
  await type('Line name', 'Far');
  await clickOn(page, 'Add line', button('Add line'));
  await until('a clear refusal', () => ev(`document.querySelector('[role=alert]')?.textContent.includes('far outside')`), 8000);
  console.log('ok  a line that would squash the chart is refused, with the reason');
  await shot('notes');
  await openTab(page, 'Filter');
  await pick('Filter column', 'Continent');
  await clickOn(page, 'Asia', `[...document.querySelectorAll('aside[data-for] label')].find((l) => l.textContent.trim() === 'Asia')?.querySelector('input')`);
  await shot('filter');
  await clickOn(page, 'Apply filter', button('Apply filter'));
  await drawn('bars left after keeping Asia', BARS, 2);
  must('the other charts are not filtered', await ev(`!!document.body.innerText.match(/Rows\\s+\\?\\s+600/)`));

  // Undo all puts back everything since the options were opened.
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  const fill = () => ev(`(() => { const r = ${card()}.querySelector('${BARS}'); return getComputedStyle(r).fill; })()`);
  await openMenu(page, await title());
  const blue = await fill();
  await openTab(page, 'Style'); await clickOn(page, 'the color green', `document.querySelector('aside[data-for] [aria-label="green"]')`);
  await until('green bars', async () => (await fill()) === 'rgb(43, 138, 62)' , 8000).catch(async () => { throw new Error(`Bars are ${await fill()}`); });
  await clickOn(page, 'Undo all', button('Undo all'));
  await until('the old color', async () => (await fill()) === blue, 8000);
  console.log('ok  a color changes the bars, and Undo all puts the old one back');

  // The theme: the computer's until one is chosen. Nothing is drawn again.
  const system = (value) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  const paper = () => ev('getComputedStyle(document.body).backgroundColor');
  const nav = (l) => `document.querySelector('nav[aria-label="Settings"] button[aria-label="${l}"]')`;
  const theme = async (name) => { if (!(await ev(`!!${nav('Appearance')}`))) await clickOn(page, 'Settings', `document.querySelector('button[title^="Settings. "]')`); await clickOn(page, 'Appearance', nav('Appearance')); await clickOn(page, name, `[...document.querySelectorAll('[role=radio]')].find((b) => b.textContent === '${name}')`); await clickOn(page, 'Explore', `[...document.querySelectorAll('nav[aria-label="Workspaces"] button')].find((b) => b.textContent.includes('Explore'))`); await sleep(1200); };
  const light = await paper();
  await ev(`(window.__drawn = ${card()}.querySelector('${BARS}'), 0)`);
  await system('dark');
  must('a dark computer gets dark paper and the lighter blue, on the same picture', (await paper()) !== light && (await fill()) !== blue && await ev(`window.__drawn.isConnected`), [await paper(), await fill()]);
  await shot('dark');
  await theme('Light');
  must('choosing Light wins over the computer', (await paper()) === light && (await fill()) === blue);
  await system('light');
  await theme('Dark');
  must('and so does Dark', (await paper()) !== light);
  await theme('System');
  must('System goes back to the computer\'s', (await paper()) === light);

  // Trying other kinds and coming back gives the chart it was, not one rebuilt from the last kind.
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  must('cards have no size buttons', await ev(`!document.querySelector('[aria-label^="Width: make it"], [aria-label^="Height: make it"]')`));
  await openMenu(page, await title());
  const named = await title(), path = () => ev(`[...${card()}.querySelectorAll('${BARS}')].map((r) => Math.round(r.getBoundingClientRect().width + r.getBoundingClientRect().height)).join()`);
  await sleep(500);
  const shape = await path();
  for (const kind of ['Histogram', 'Number', 'Table', 'Line', 'Dots']) { await choice('Chart', kind); await sleep(250); }
  await choice('Chart', 'Bars');
  await see(named);
  await until('the same bars', async () => (await path()) === shape, 8000).catch(async () => { throw new Error(`Bars were ${shape}, now ${await path()}`); });
  console.log('ok  after Histogram, Number, Table, Line and Dots, Bars is the chart it was');

  // The prompt box is aimed at the chart whose options are open. Every idea offered there does something, and Enter sends.
  const box = `document.querySelector('textarea[aria-label="Prompt"]')`, reply = `document.querySelector('[aria-label="Hide reply"]')`;
  const words = () => ev(`${reply}?.parentElement.innerText ?? ''`);
  const hideReply = async () => { if (await ev(`!!${reply}`)) { await clickOn(page, 'Hide reply', reply); await until('the reply to go', async () => !(await ev(`!!${reply}`)), 3000); } };
  const ask = async (text) => { await hideReply(); await clickOn(page, 'the prompt', box); await page.eval(`${box}.select()`); await page.send('Input.insertText', { text }); await enter(); };
  await ask('highlight the highest');
  await until('one bar to stand out', async () => (await faded()) === (await marks(BARS)) - 1, 8000).catch(async () => { throw new Error(`${await faded()} of ${await marks(BARS)} bars are faded. ${await words()}`); });
  must('the reply says which chart it was about', (await words()).includes(`(on "${await title()}")`), await words());
  console.log('ok  Enter sends, and "highlight the highest" leaves one bar standing out');
  await ask('make it readable');
  await until('a plain answer when nothing needs fixing', async () => (await words()).includes('needs no fixes'), 5000).catch(async () => { throw new Error(await words()); });
  const idea$ = `[...document.querySelectorAll('.menu button.rounded-full')]`;
  const showIdeas = async () => { await hideReply(); await ev(`document.activeElement?.blur()`); await clickOn(page, 'the prompt', box); await until('the ideas', () => ev(`${idea$}.length > 0`), 3000); };
  await showIdeas();
  const offered = await ev(`${idea$}.map((b) => b.textContent)`);
  must('there are ideas to try', offered.length > 1, offered);
  for (const idea of offered) {
    const undoable = () => ev(`[...document.querySelectorAll('aside[data-for] button')].find((b) => b.textContent.includes('Undo')).disabled === false`);
    await showIdeas();
    await clickOn(page, idea, `${idea$}.find((b) => b.textContent === ${JSON.stringify(idea)})`);
    await sleep(700);
    must(`the idea "${idea}" works`, (await undoable()) && !/nothing to choose|I tried|couldn't|can't/i.test(await words()), await words());
  }
  await shot('ideas');
  await hideReply();
  const id = tile;
  const openSpec = async () => {
    const more = `${card()}.querySelector('[aria-label="More for this chart"]')`;
    const at = await mid(card()); await mouse('mouseMoved', at);
    await clickOn(page, 'the chart menu', more);
    await clickOn(page, 'Edit as spec', `[...${card()}.querySelectorAll('.menu button')].find((b) => b.textContent.startsWith('Edit as spec'))`);
    await until('the spec', () => ev(`!!document.querySelector('[data-spec]')`), 3000);
  };
  await openSpec();
  await sleep(300);
  // The chart's own spec is text to change: Apply draws it, and a mistake is named with its line.
  const specWords = () => ev(`document.querySelector('[data-spec]').innerText`);
  const write = async (text) => { await clickOn(page, 'the spec', `document.querySelector('[data-spec] .cm-content')`); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', commands: ['selectAll'] }); await page.send('Input.insertText', { text }); };
  const says = (what, part) => until(what, () => ev(`document.querySelector('[data-spec] [role=alert]')?.textContent.includes(${JSON.stringify(part)})`), 5000).catch(async () => { throw new Error(`${what}: ${await specWords()}`); });
  await write('mark: bar\nx: { field: Country }\ny: { field: Deaths, aggregate: sum }\nscales:\n  value: { type: sqrt }');
  await clickOn(page, 'Apply', button('Apply'));
  await see('Total Deaths by Country');
  await write('mark: bar\nx: { field: Nowhere }\ny: { measure: rows }');
  await clickOn(page, 'Apply', button('Apply'));
  await says('a wrong column is refused, with its line', 'Line 2: x.field must be one of');
  await shot('spec');
  await clickOn(page, 'Reset text', button('Reset text'));
  await clickOn(page, 'Mosaic', `[...document.querySelectorAll('[data-spec] [role=radio]')].find((b) => b.textContent === 'Mosaic')`);
  await until('the Mosaic spec', async () => (await specWords()).includes('barY') || (await specWords()).includes('barX'), 5000);
  must('the Mosaic spec shows no second chart until the text is edited', await ev(`!document.querySelector('[data-spec] section[aria-label="Chart"]')`));

  await clickOn(page, 'Done', `[...document.querySelectorAll('[data-spec] button')].find((b) => b.textContent === 'Done')`);
  if (!(await ev(`document.querySelector('aside[data-for]')?.dataset.for === ${JSON.stringify(id)}`))) await openMenu(page, await title());

  // Scales: the axis' end, its spread, and colors by group and by number.
  const fills = () => ev(`[...new Set([...${card()}.querySelectorAll('${BARS}')].map((r) => getComputedStyle(r).fill))]`);
  const tops = () => ev(`[...${card()}.querySelectorAll('${BARS}')].map((r) => Math.round(r.getBoundingClientRect().height + r.getBoundingClientRect().width)).join()`);
  const scheme = async (name) => { await openTab(page, 'Style'); await clickOn(page, name, `document.querySelector('aside[data-for] [aria-label="Color scheme"] [aria-label="${name}"]')`); };
  await openTab(page, 'Data');
  await sleep(900);
  let ends = await tops();
  await choice('Scale', 'Linear');
  await until('longer or shorter bars', async () => (await tops()) !== ends, 8000);
  await sleep(900);
  ends = await tops();
  await type('Axis ends at', '9999999'); await enter();
  await until('shorter bars', async () => (await tops()) !== ends, 8000);
  must('bars always start at zero', await ev(`document.querySelector('aside[data-for] [aria-label="Axis starts at"]').disabled`));
  await type('Axis ends at', ''); await enter();
  await until('the automatic end', async () => (await tops()) === ends, 8000);
  console.log('ok  the axis ends where it is told to, and back at its own end when cleared');
  await pick('Color', 'Confirmed');
  await until('shades of blue', async () => (await fills()).length > 1, 8000);
  const blues = (await fills()).join();
  await scheme('viridis');
  await until('viridis', async () => (await fills()).join() !== blues, 8000);
  must('a number colors bars from low to high, with a legend that stays inside the card', await ev(`(() => { const c = ${card()}.querySelector('.mosaic-chart'), r = [...c.querySelectorAll('svg')].map((x) => x.getBoundingClientRect().bottom), b = c.closest('[data-tile]').getBoundingClientRect().bottom; return r.length > 1 && Math.max(...r) <= b + 1; })()`));
  await shot('scales');
  await pick('Color', 'Country');
  await until('a color each', async () => (await fills()).length > 1, 8000);
  const own = (await fills()).join();
  await scheme('tableau10');
  await until('Tableau colors', async () => (await fills()).join() !== own, 8000);
  console.log('ok  groups take the colors of a scheme');
  await clickOn(page, 'Undo all', button('Undo all'));
  await sleep(500);

  // A text selection that ends outside the panel leaves it open; Esc closes it.
  await openMenu(page, await title(), true, 'Style');
  const inBox = await mid(`document.querySelector('aside[data-for] [aria-label="Title"]')`);
  await mouse('mousePressed', inBox, true); await mouse('mouseMoved', { x: 600, y: 30 }, true); await mouse('mouseReleased', { x: 600, y: 30 });
  await sleep(200);
  must('selecting text past the edge leaves the options open', await ev(`!!document.querySelector('aside[data-for]')`));

  // A new chart, then all of it undone.
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  const before = await ev(`document.querySelectorAll('section[data-tile]').length`);
  await clickOn(page, 'the dashboard menu', `document.querySelector('button[aria-label="More for this dashboard"]')`);
  await clickOn(page, 'Add chart', `document.querySelector('button[aria-label="Add chart"]')`);
  await until('its editor to open', () => ev(`document.querySelectorAll('section[data-tile]').length === ${before + 1} && !!document.querySelector('aside[data-for]')`), 8000);
  tile = await ev(`document.querySelector('aside[data-for]').dataset.for`);
  await choice('Chart', 'Table');
  await pick('Group by', 'Country');
  await pick('Value', 'Confirmed');
  await pick('Value: how to combine', 'Highest');
  await see('Highest Confirmed by Country');
  await table('an added chart shows the right numbers', groups('Country').map(([c, r]) => [c, inTable(Math.max(...r.map((x) => x.Confirmed)))]));
  must('the options stay inside the window', await ev(`(() => { const r = document.querySelector('aside[data-for]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()`), await ev(`JSON.stringify(document.querySelector('aside[data-for]').getBoundingClientRect())`));
  await shot('added');
  await clickOn(page, 'Remove', `[...document.querySelectorAll('aside[data-for] button')].find((b) => b.textContent === 'Remove')`);
  await until('it to go', () => ev(`document.querySelectorAll('section[data-tile]').length === ${before}`), 8000);
  await clickOn(page, 'Undo', button('Undo'));
  await until('it to come back', () => ev(`document.querySelectorAll('section[data-tile]').length === ${before + 1}`), 8000);
  console.log('ok  Remove takes it away and Undo brings it back');
  const bad = page.errors.filter((e) => !/favicon/.test(e));
  must('the console has no errors', !bad.length, bad.join(' | ').slice(0, 600));
}
