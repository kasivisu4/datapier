// What a person sees between choosing a file and the last chart: the dashboard's place at once, sketches where charts
// will be, then each chart. And the model's draft, which comes later and is only offered. A stand-in on this machine
// plays the model server, so the draft and how long it takes are known. `drive` holds drive.mjs's own helpers.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SLOW = 4000;

/** A model server that takes its time, then picks the first payment date as the issue date. */
export async function fakeModel(roles) {
  let asked = 0;
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') return res.end();
    if (req.url.endsWith('/models') && req.url.startsWith('/v1')) return res.end(JSON.stringify({ data: [{ id: 'stand-in-7b' }] }));
    if (!req.url.endsWith('/chat/completions')) { res.statusCode = 404; return res.end('{}'); }
    asked++;
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ roles, reasons: {} }) } }] })), SLOW);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, asked: () => asked, close: () => server.close() };
}

export async function checkLoading({ page, out, model, csv }, drive) {
  const { sleep, until, clickOn, button, IN_PAGE } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const text = () => ev('document.body.innerText');

  await ev(`localStorage.setItem('datapier.llm', ${JSON.stringify(JSON.stringify({ baseUrl: model.url }))})`);
  await page.send('Page.reload');
  await until('the model to connect', async () => (await text()).includes('Model connected'));
  await ev(IN_PAGE);

  // Every frame: what is on screen, and when.
  await ev(`(() => {
    window.__seen = [];
    const t0 = performance.now();
    const frame = () => {
      const cards = [...document.querySelectorAll('section[data-tile]')];
      window.__seen.push({ t: Math.round(performance.now() - t0), start: document.body.innerText.includes('Use sample lending data'), sketches: document.querySelectorAll('.sketch').length, cards: cards.length,
        charts: document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length, empty: cards.filter((c) => !c.querySelector('.mosaic-chart svg')).length, status: document.querySelector('[role=status]')?.textContent ?? '' });
      if (window.__seen.length < 4000) requestAnimationFrame(frame);
    };
    document.addEventListener('click', frame, { once: true });
  })()`);
  await clickOn(page, 'the sample', button('Use sample lending data'));
  await sleep(120);
  await shot('1-at-once');
  await until('all four charts', () => ev(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length === 4 && !document.querySelector('.sketch')`), 30_000);
  const charts = await ev('window.__seen.at(-1).t');
  must('nothing is said about the model while it is still writing', !/reading your columns|suggests/.test(await text()));
  await shot('2-charts');
  const seen = await ev('window.__seen');
  writeFileSync(join(out, 'frames.json'), JSON.stringify(seen));
  const left = seen.findIndex((f) => !f.start);
  must(`the start page is gone within 300 ms (${seen[left].t} ms)`, seen[left].t < 300);
  must('from then on there are always sketches or charts', seen.slice(left).every((f) => f.sketches + f.charts > 0), seen.slice(left).find((f) => f.sketches + f.charts === 0));
  must('no card is ever empty', seen.every((f) => f.empty === 0), seen.find((f) => f.empty));
  must(`four charts took ${charts} ms, not waiting for the model`, charts < SLOW);

  const before = await ev(`document.querySelector('[data-tile="rate_by_month"] .mosaic-chart svg:not(.sketch) g[aria-label=line] path').getAttribute('d')`);
  const line = () => ev(`document.querySelector('[data-tile="rate_by_month"] .mosaic-chart svg:not(.sketch) g[aria-label=line] path')?.getAttribute('d')`);
  await until('the offer', async () => /stand-in-7b has now read your columns too, and suggests different choices for .* Your charts stay as they are unless you use them/.test(await text()), 15_000);
  must('the draft changed nothing by itself', (await line()) === before);
  await shot('3-offer');
  await clickOn(page, 'Review', button('Review'));
  await shot('3-review');
  await clickOn(page, 'Use it', `[...document.querySelectorAll('button')].find((b) => /^Use (it|them)$/.test(b.textContent.trim()))`);
  await until('the charts to follow', async () => { const d = await line(); return d && d !== before; }, 10_000);
  await shot('4-used');
  await clickOn(page, 'Undo', button('Undo'));
  await until('one Undo to put it back', async () => (await line()) === before, 10_000);
  console.log('ok  using it redraws the charts, and one Undo puts it back');

  const ask = `[...document.querySelectorAll('button')].find((b) => /^Answer \\d/.test(b.textContent))`;
  await clickOn(page, 'the questions', ask);
  await until('the questions', async () => /They differ by/.test(await text()));
  must('the dashboard stays while questions are open', (await ev(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length`)) === 4);
  await shot('5-questions');
  await clickOn(page, 'Skip all', button('Skip all'));
  await until('the questions to go', async () => !/They differ by/.test(await text()));
  console.log('ok  questions are optional, and go when skipped');
  must('the model was asked once', model.asked() === 1, model.asked());

  // A link that doesn't work comes back to the start page with the link still there.
  await page.send('Page.reload');
  await until('the start page', async () => (await text()).includes('Use sample lending data'));
  await ev(IN_PAGE);
  await ev(`(() => { const i = document.querySelector('input[aria-label="Link to a data file"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${model.url}/nothing.csv'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await clickOn(page, 'Open link', button('Open link'));
  await until('the reason', () => ev(`!!document.querySelector('p.text-bad')`), 10_000);
  must('a link that fails is still there to correct', (await ev(`document.querySelector('input[aria-label="Link to a data file"]').value`)).endsWith('nothing.csv'));
}
