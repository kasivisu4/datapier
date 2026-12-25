// The four chart palettes as a person meets them: picked in the settings menu, seen on every chart in light and dark, kept
// by a reload, and stepping back when a bar is clicked. `drive` holds drive.mjs's own helpers.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PALETTES = ['Minimal', 'Vibrant', 'Distinct', 'Editorial'];
const GRADE = 'Default rate by grade', STATE = 'Amount lent by state', MONTH = 'Default rate by month', RATE = 'Loans by interest rate';

export async function checkPalettes({ page, out }, drive) {
  const { sleep, until, clickOn, button, openMenu, IN_PAGE } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => { await sleep(400); writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  const theme = (value) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  const menu = async (open) => { if (!open) return clickOn(page, 'Explore', `[...document.querySelectorAll('nav[aria-label="Workspaces"] button')].find((b) => b.textContent.includes('Explore'))`).then(() => sleep(900)); if (!(await ev(`!!document.querySelector('nav[aria-label="Settings"] button[aria-label="Appearance"]')`))) await clickOn(page, 'Settings', `document.querySelector('button[title^="Settings. "]')`); await clickOn(page, 'Appearance', `document.querySelector('nav[aria-label="Settings"] button[aria-label="Appearance"]')`); };
  /** The color a variable stands for now, written as the browser writes the colors of what it draws. */
  const token = (name) => ev(`(() => { const e = document.createElement('i'); e.style.color = 'var(--chart-${name})'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`);
  /** The colors a chart's marks are drawn in, each once. */
  const drawn = (title, marks = 'g[aria-label=bar] rect, g[aria-label=rect] rect', paint = 'fill') => ev(`[...new Set([...window.__card(${JSON.stringify(title)}).querySelectorAll(${JSON.stringify(marks)})].map((e) => getComputedStyle(e).${paint}))]`);
  const grid = (title, ch) => ev(`window.__card(${JSON.stringify(title)}).querySelectorAll('[aria-label="${ch}-grid"] line').length`);
  const press = async (title, n, shift = false) => {
    const at = await ev(`(() => { const all = [...window.__card(${JSON.stringify(title)}).querySelectorAll('g[aria-label=bar] rect')]; const e = all[${n}]; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, modifiers: shift ? 8 : 0 });
    await sleep(700);
  };
  const picked = () => ev(`Object.fromEntries(['yes', 'no'].map((k) => [k, [...window.__card(${JSON.stringify(GRADE)}).querySelectorAll('[data-picked="' + k + '"]')].map((e) => getComputedStyle(e).fill)]))`);

  must('Minimal is what a new person sees', (await ev(`getComputedStyle(document.documentElement).getPropertyValue('--chart-primary')`)).includes('#3f3f46'));
  must('gridlines run across the page, and upright only on sideways bars', (await grid(GRADE, 'y')) > 0 && (await grid(GRADE, 'x')) === 0 && (await grid(MONTH, 'x')) === 0 && (await grid(RATE, 'x')) === 0 && (await grid(STATE, 'x')) > 0 && (await grid(STATE, 'y')) === 0);
  const ends = (title) => ev(`[...new Set([...window.__card(${JSON.stringify(title)}).querySelectorAll('g[aria-label=bar] rect')].map((e) => e.dataset.end + ' ' + getComputedStyle(e).clipPath))]`);
  must('bars are rounded at the top, and sideways ones at the right', (await ends(GRADE)).length === 1 && (await ends(GRADE))[0].startsWith('top inset(') && (await ends(STATE))[0].startsWith('right inset('), [await ends(GRADE), await ends(STATE)]);

  const seen = new Set();
  for (const name of PALETTES) {
    await menu(true);
    await clickOn(page, name, `[...document.querySelectorAll('[role=radiogroup][aria-label=Palette] button')].find((b) => b.textContent === ${JSON.stringify(name)})`);
    await until(`${name} to be on`, () => ev(`document.documentElement.dataset.palette === ${JSON.stringify(name.toLowerCase())}`), 3000);
    if (name === 'Distinct') await shot('settings-menu');
    await menu(false);
    for (const mode of ['light', 'dark']) {
      await theme(mode);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
      await sleep(300);
      const primary = await token('primary');
      seen.add(`${mode} ${primary}`);
      for (const title of [GRADE, STATE, RATE]) must(`${name}, ${mode}: ${title} is in its main color`, (await drawn(title)).join() === primary, [await drawn(title), primary]);
      must(`${name}, ${mode}: the line is in its line color`, (await drawn(MONTH, 'g[aria-label=line] path', 'stroke')).join() === (await token('line')));
      await shot(`${name.toLowerCase()}-${mode}`);
      await press(GRADE, 2);
      const p = await picked();
      must(`${name}, ${mode}: the clicked bar stands out and the others step back`, p.yes.join() === (await token('selected')) && p.no.length === 4 && new Set(p.no).size === 1 && p.no[0] === (await token('muted')), p);
      must(`${name}, ${mode}: charts it filters keep their main color`, (await drawn(STATE)).join() === primary, await drawn(STATE));
      await shot(`${name.toLowerCase()}-${mode}-selected`);
      await press(GRADE, 2);
      must(`${name}, ${mode}: clicked again, every bar is back`, (await picked()).no.length === 0 && (await drawn(GRADE)).join() === primary);
    }
  }
  must('every palette differs from the others in both themes', seen.size === 8, [...seen]);
  await theme('light');

  await ev('location.reload()');
  await sleep(500);
  await until('the saved work', () => ev(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length === 4 && !document.querySelector('.sketch')`), 60_000);
  await ev(IN_PAGE);
  await sleep(800);
  must('a reload keeps the palette', (await ev('document.documentElement.dataset.palette')) === 'editorial' && (await drawn(GRADE)).join() === (await token('primary')));

  // Shift adds a second bar.
  await press(GRADE, 1); await press(GRADE, 4, true);
  must('two bars can stand out', (await picked()).yes.length === 2, await picked());
  await press(GRADE, 1); await press(GRADE, 1);

  // Groups take the palette's colors in order, and a dimmed group keeps its color.
  await openMenu(page, STATE);
  // The chart's title says what colors it, so from here on it goes by its name on the page.
  const id = await ev(`window.__card(${JSON.stringify(STATE)}).closest('[data-tile]').dataset.tile`), chart = `document.querySelector('[data-tile="${id}"]')`;
  const groups = () => ev(`[...new Set([...${chart}.querySelectorAll('g[aria-label=bar] rect')].map((e) => getComputedStyle(e).fill))]`);
  const colorBy = `document.querySelector('aside[data-for] select[aria-label="Color"]')`;
  await until('the Color list', () => ev(`!!${colorBy}`), 5000);
  await ev(`(() => { const s = ${colorBy}; const o = [...s.options].find((x) => x.textContent === 'grade'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await openMenu(page, STATE, false);
  await until('the groups', async () => (await groups()).length === 5, 10_000);
  const want = []; for (let i = 1; i <= 5; i++) want.push(await token(i));
  must('groups take colors 1 to 5', JSON.stringify([...(await groups())].sort()) === JSON.stringify([...want].sort()), [await groups(), want]);
  const outer = await ev(`(() => { const all = [...${chart}.querySelectorAll('g[aria-label=bar] rect')]; const rows = new Map(); for (const e of all) { const y = Math.round(e.getAttribute('y')); rows.set(y, [...(rows.get(y) ?? []), e]); } return rows.size > 1 && [...rows.values()].every((r) => r.filter((e) => e.dataset.end === 'right').length === 1 && r.every((e) => !e.dataset.end || Number(e.getAttribute('x')) === Math.max(...r.map((x) => Number(x.getAttribute('x')))))); })()`);
  must('the outermost piece of each stack is rounded, and no other', outer);
  must('groups come with a legend', await ev(`[...${chart}.querySelectorAll('.legend [class*=swatch]')].length >= 5`));
  await ev(`${chart}.scrollIntoView({ block: 'end' })`);
  for (const name of PALETTES) { await ev(`document.documentElement.dataset.palette = ${JSON.stringify(name.toLowerCase())}`); for (const mode of ['light', 'dark']) { await theme(mode); await shot(`${name.toLowerCase()}-${mode}-groups`); } }
  await theme('light'); await ev(`document.documentElement.dataset.palette = 'editorial'`);

  // A color chosen by hand is not the palette's to change, not even blue, which used to be the default.
  await openMenu(page, GRADE); await drive.openTab(page, 'Style');
  await clickOn(page, 'blue', `document.querySelector('aside[data-for] button[aria-label="blue"]')`);
  await openMenu(page, GRADE, false);
  await until('blue bars', async () => (await drawn(GRADE)).join() === 'rgb(66, 105, 208)', 8000);
  await ev(`document.documentElement.dataset.palette = 'vibrant'`);
  await sleep(300);
  must('a color chosen by hand stays when the palette changes', (await drawn(GRADE)).join() === 'rgb(66, 105, 208)', await drawn(GRADE));
  await ev(`document.documentElement.dataset.palette = 'editorial'`);
  await openMenu(page, GRADE); await drive.openTab(page, 'Style');
  await clickOn(page, 'the palette color', `document.querySelector('aside[data-for] button[aria-label="palette"]')`);
  await openMenu(page, GRADE, false);
  await until('the palette on it again', async () => (await drawn(GRADE)).join() === (await token('primary')), 8000);
  console.log('ok  and it can follow the palette again');
}
