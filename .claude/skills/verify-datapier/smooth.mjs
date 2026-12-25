// What the other charts do while someone drags across one: they must move, not start over. Frame by frame, their
// axes, order, place on the page and bars are written down during a real drag, and the last numbers are compared
// with the CSV. `drive` holds drive.mjs's own helpers.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkSmooth({ page, out, csv }, drive) {
  const { sleep, until, clickOn, button, openMenu } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const others = ['rate_by_month', 'rate_by_grade', 'lent_by_state'];
  const clients = () => ev(`(async () => { const url = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /vgplot\\.js/.test(n)); return (await import(url)).coordinator().clients.size; })()`);

  // Charts drawn again must not pile up behind the ones on screen.
  const start = await clients();
  for (const scale of ['Log', 'Linear', 'Log', 'Linear']) {
    await openMenu(page, 'Default rate by grade');
    await drive.openTab(page, 'Style'); await clickOn(page, scale, `[...document.querySelectorAll('aside[data-for] button')].find((b) => b.textContent === '${scale}')`);
    await sleep(500);
  }
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  // The editor's own picture lets go of its data as it closes.
  await until('the editor to let go', async () => (await clients()) === start, 3000).catch(() => {});
  must('a changed chart replaces the old one, which stops asking for data', (await clients()) === start, [start, await clients()]);

  await ev(`document.querySelector('[data-tile="int_rate_hist"]').scrollIntoView({ block: 'end' })`);
  await sleep(600);
  const picture = (id) => ev(`(() => { const s = document.querySelector('[data-tile="${id}"] .mosaic-chart svg:not(.sketch)').cloneNode(true); s.querySelectorAll('[aria-label="tip"], style').forEach((x) => x.remove()); return s.innerHTML.replace(/(plot|shade)-[\\w-]+/g, ''); })()`);
  const before = await Promise.all(others.map(picture));
  await ev(`(() => {
    const t0 = performance.now(); window.__frames = []; window.__watching = true;
    const frame = () => {
      const f = { t: Math.round(performance.now() - t0) };
      for (const id of ${JSON.stringify(others)}) {
        const card = document.querySelector('[data-tile="' + id + '"]'), svg = card.querySelector('.mosaic-chart svg:not(.sketch)'), r = card.getBoundingClientRect();
        const labels = (ch) => svg ? [...svg.querySelectorAll('g[aria-label="' + ch + '-axis tick label"] text')].map((t) => t.textContent) : null;
        f[id] = { box: [Math.round(r.top), Math.round(r.height)], x: labels('x'), y: labels('y'), ends: svg ? Object.fromEntries([...svg.querySelectorAll('g[aria-label="bar"] rect:not([data-leaving])')].map((b) => id === 'lent_by_state' ? [Math.round(+b.getAttribute('y')), +b.getAttribute('width')] : [Math.round(+b.getAttribute('x')), +b.getAttribute('height')])) : null };
      }
      window.__frames.push(f); if (window.__watching) requestAnimationFrame(frame);
    };
    frame();
  })()`);
  const box = await ev(`(() => { const r = [...document.querySelectorAll('[data-tile="int_rate_hist"] g[aria-label="rect"] rect')].map((e) => e.getBoundingClientRect()); return { l: Math.min(...r.map((x) => x.left)), r: Math.max(...r.map((x) => x.right)), y: Math.max(...r.map((x) => x.bottom)) - 5 }; })()`);
  const w = box.r - box.l;
  const mouse = (type, f, b = 1) => page.send('Input.dispatchMouseEvent', { type, x: box.l + w * f, y: box.y, button: 'left', buttons: b, clickCount: 1 });
  await mouse('mousePressed', 0.2);
  for (let i = 1; i <= 30; i++) { await mouse('mouseMoved', 0.2 + i * 0.015); await sleep(30); if (i === 15) await shot('during'); }
  await mouse('mouseReleased', 0.65, 0);
  await sleep(1000);
  await ev('window.__watching = false');
  const frames = await ev('window.__frames');
  writeFileSync(join(out, 'frames.json'), JSON.stringify(frames));
  await shot('after');

  const changes = (get) => frames.filter((f, i) => i && JSON.stringify(get(f)) !== JSON.stringify(get(frames[i - 1]))).length;
  must('no chart is ever blank', frames.every((f) => others.every((id) => f[id].x && f[id].y)));
  must('no chart moves on the page', others.every((id) => changes((f) => f[id].box) === 0), others.map((id) => changes((f) => f[id].box)));
  must('states keep their order, months and grades their places', changes((f) => f.lent_by_state.y) + changes((f) => f.rate_by_month.x) + changes((f) => f.rate_by_grade.x) === 0);
  const rescaled = [changes((f) => f.lent_by_state.x), changes((f) => f.rate_by_month.y), changes((f) => f.rate_by_grade.y)];
  must(`axes rarely rescale (${rescaled.join(', ')} times in 30 steps)`, rescaled.every((n) => n <= 6), rescaled);
  // Bars pass through sizes in between: many small moves, not a few big ones.
  const sizes = new Set(frames.map((f) => JSON.stringify(f.lent_by_state.ends)));
  must(`bars move between results (${sizes.size} different frames)`, sizes.size > 35, sizes.size);

  // What is on screen at the end is right: the amount lent in the biggest state, for the selected rates.
  const [head, ...lines] = readFileSync(csv, 'utf8').trim().split('\n').map((l) => l.split(','));
  const col = (n) => head.indexOf(n);
  const rows = Number((await ev(`document.body.innerText.match(/(?:Loans|Rows)\\s+\\?\\s+([\\d,]+)/)[1]`)).replaceAll(',', ''));
  const where = await ev(`document.querySelector('[title^="Selected on a chart"]').title`);
  const [, lo, hi] = where.match(/BETWEEN ([\d.]+) AND ([\d.]+)/).map(Number);
  // The Brief leaves out the latest month, which isn't complete.
  const month = (l) => l[col('issue_date')].slice(0, 7), last = lines.map(month).sort().at(-1);
  const inside = lines.filter((l) => month(l) !== last && Number(l[col('int_rate')]) >= lo && Number(l[col('int_rate')]) <= hi).length;
  must(`the loan count matches the CSV (${inside} from ${lo.toFixed(2)}% to ${hi.toFixed(2)}%)`, inside === rows && hi - lo > 8, { rows, inside, where });

  await clickOn(page, 'Clear the selection', `document.querySelector('[aria-label="Clear the selection"]')`);
  await until('every chart as it was', async () => (await Promise.all(others.map(picture))).every((p, i) => p === before[i]), 5000);
  console.log('ok  clearing the selection brings back exactly the same charts');

  // An axis with a set end cuts its bars off there. The card says so, and a click on a bar still selects it.
  await openMenu(page, 'Default rate by grade');
  const end = `document.querySelector('aside[data-for] [aria-label="Axis ends at"]')`;
  await drive.openTab(page, 'Style'); await clickOn(page, 'the end of the axis', end);
  await page.send('Input.insertText', { text: '8' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
  await sleep(800);
  await openMenu(page, 'Default rate by grade', false);
  await sleep(800);
  const grade = `document.querySelector('[data-tile="rate_by_grade"]')`;
  must('a card says when values are cut off', await ev(`${grade}.innerText.includes('Values above 8 are cut off.')`));
  await ev(`${grade}.scrollIntoView({ block: 'center' })`);
  const b = await ev(`(() => { const r = ${grade}.querySelectorAll('g[aria-label="bar"] rect')[1].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.click(b.x, b.y);
  await until('the selection', () => ev(`!!document.querySelector('[aria-label="Clear the selection"]')`), 5000);
  await shot('cut-off');
  console.log('ok  a click on a bar of such a chart still filters the others');
  const bad = page.errors.filter((e) => !/favicon/.test(e));
  must('the console has no errors', !bad.length, bad.join(' | ').slice(0, 600));
}
