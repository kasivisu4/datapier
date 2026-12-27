// What a person sees between choosing a file and the last chart: the dashboard's place at once, sketches while the model
// reads the columns, then every chart, on the columns the model chose. Then Stop, halfway through a change. A stand-in on
// this machine plays the model server, so what it says and how long it takes are known. `drive` holds drive.mjs's own helpers.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SLOW = 4000;
const COLUMN = (csv, name) => readFileSync(csv, 'utf8').split('\n', 1)[0].trim().split(',').indexOf(name);

/** Every role's column, with one choice the column-name rules would not make: the first payment date as the issue date. */
const ROLES = { loan_id: 'loan_id', issue_date: 'first_payment_date', first_payment_date: 'first_payment_date', amount: 'loan_amount', status: 'loan_status', dpd: 'days_past_due', grade: 'grade', state: 'addr_state', int_rate: 'int_rate' };

/** A model server that takes its time to draft. Asked for a change, it makes one, says it isn't done, and then never answers. */
export async function fakeModel(roles = ROLES) {
  let drafts = 0, steps = 0;
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') return res.end();
    if (req.url.endsWith('/models') && req.url.startsWith('/v1')) return res.end(JSON.stringify({ data: [{ id: 'stand-in-7b' }] }));
    if (!req.url.endsWith('/chat/completions')) { res.statusCode = 404; return res.end('{}'); }
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const say = (reply) => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
      if (JSON.parse(body).response_format?.json_schema?.name === 'run_step') {
        if (++steps === 1) say({ calls: [{ tool: 'block.heading', args: { text: 'Half a job' } }], done: false, message: '', next: [] });
        // After Stop: refused once as LM Studio does, then answered.
        if (steps === 3) { res.statusCode = 400; res.end(JSON.stringify({ error: { message: 'Failed to load model "stand-in-7b". Error: Model loading aborted.' } })); }
        if (steps === 4) say({ calls: [], done: true, message: 'Nothing needed to change.', next: [] });
        return;
      }
      // It is also asked for filters and headline numbers, which are not drafts.
      if (JSON.parse(body).response_format?.json_schema?.name === 'brief_draft') drafts++;
      setTimeout(() => say({ roles, reasons: {} }), SLOW);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, drafts: () => drafts, steps: () => steps, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function checkLoading({ page, out, model, csv }, drive) {
  const { sleep, until, clickOn, button, IN_PAGE } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const text = () => ev('document.body.innerText');

  await ev(`localStorage.setItem('datapier.llm', ${JSON.stringify(JSON.stringify({ baseUrl: model.url }))})`);
  await page.send('Page.reload');
  await until('the model to connect', async () => ev(`!!document.querySelector('button[title^="Settings. "] .bg-good')`));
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
  await until('word that the model is reading', async () => /stand-in-7b is reading your columns/.test(await text()), 10_000);
  await shot('2-reading');
  await until('all four charts', () => ev(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length === 4 && !document.querySelector('.sketch')`), 30_000);
  const charts = await ev('window.__seen.at(-1).t');
  await shot('3-charts');
  const seen = await ev('window.__seen');
  writeFileSync(join(out, 'frames.json'), JSON.stringify(seen));
  const left = seen.findIndex((f) => !f.start);
  must(`the start page is gone within 300 ms (${seen[left].t} ms)`, seen[left].t < 300);
  must('from then on there are always sketches or charts', seen.slice(left).every((f) => f.sketches + f.charts > 0), seen.slice(left).find((f) => f.sketches + f.charts === 0));
  must('no card is ever empty', seen.every((f) => f.empty === 0), seen.find((f) => f.empty));
  must('no chart is drawn from a guess while the model is still reading', seen.every((f) => !f.charts || f.t >= SLOW), seen.find((f) => f.charts && f.t < SLOW));
  must(`the charts come within 5 s of its answer (${charts} ms in all)`, charts < SLOW + 5000);
  must('the words about reading are gone', !/is reading your columns/.test(await text()));
  // The first payment comes after the loan, so its last month is later, and complete: by issue date the line has two points fewer.
  const at = COLUMN(csv, 'first_payment_date');
  const months = [...new Set(readFileSync(csv, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')).map((r) => r[at].slice(0, 7)).filter(Boolean))].length;
  const points = await ev(`(document.querySelector('[data-tile="rate_by_month"] .mosaic-chart svg:not(.sketch) g[aria-label=line] path').getAttribute('d').match(/[ML]/g) ?? []).length`);
  must(`the charts use the column the model chose (${months} months)`, points === months, points);

  const ask = `[...document.querySelectorAll('button')].find((b) => /^Answer \\d/.test(b.textContent))`;
  await clickOn(page, 'the Draft menu', `document.querySelector('button[aria-label="Draft — not verified"]')`);
  await clickOn(page, 'the questions', ask);
  await until('the questions', async () => /They differ by/.test(await text()));
  must('the dashboard stays while questions are open', (await ev(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length`)) === 4);
  await shot('4-questions');
  await clickOn(page, 'Skip all', button('Skip all'));
  await until('the questions to go', async () => !/They differ by/.test(await text()));
  console.log('ok  questions are optional, and go when skipped');
  must('the model drafted once', model.drafts() === 1, model.drafts());

  // Stop, after one change is made and before the next: the dashboard goes back to how it was.
  await clickOn(page, 'the prompt box', `document.querySelector('[aria-label="Prompt"]')`);
  await page.send('Input.insertText', { text: 'Put a section heading above the charts and then rework how they are grouped' });
  await clickOn(page, 'Send', `document.querySelector('button[aria-label="Send"]')`);
  const heading = () => ev(`[...document.querySelectorAll('[data-tile]')].some((c) => c.textContent.includes('Half a job'))`);
  await until('the first change on the dashboard', heading, 10_000);
  await until('the model to be asked for the next', () => model.steps() === 2, 10_000);
  await shot('5-halfway');
  await clickOn(page, 'Stop', `document.querySelector('button[aria-label="Stop"]')`);
  await until('the change to be put back', async () => !(await heading()), 5000);
  await until('the prompt box to be ready again', () => ev(`!document.querySelector('button[aria-label="Stop"]') && !!document.querySelector('button[aria-label="Send"]')`), 5000);
  must('all four charts are still there', (await ev(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length`)) === 4);
  await sleep(1000);
  must('nothing more is asked after Stop', model.steps() === 2, model.steps());
  await shot('6-stopped');

  // The model isn't loaded: what to do is said, the server's words wait behind Why, and Retry asks the same again.
  await clickOn(page, 'the prompt box', `document.querySelector('[aria-label="Prompt"]')`);
  await page.send('Input.insertText', { text: 'Tell me whether these charts are grouped sensibly' });
  await clickOn(page, 'Send', `document.querySelector('button[aria-label="Send"]')`);
  await until('what to do about it', async () => /The model isn't loaded on its server\. Load it or pick another model\./.test(await text()), 10_000);
  must("the server's own words are folded away", !/answered 400/.test(await text()));
  must('it is asked once, not again in another format', model.steps() === 3, model.steps());
  await shot('7-not-loaded');
  await clickOn(page, 'Retry', button('Retry'));
  await until('the answer', async () => /Nothing needed to change/.test(await text()), 10_000);
  must('the failure is gone', !/isn't loaded/.test(await text()));
  await shot('8-retried');

  // A link that doesn't work comes back to the start page with the link still there.
  await page.send('Page.navigate', { url: await ev('location.href') });
  await until('the start page', async () => (await text()).includes('Use sample lending data'));
  await ev(IN_PAGE);
  await clickOn(page, 'Link', `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Link'))`);
  await until('the link box', () => ev(`!!document.querySelector('input[aria-label="Link to a data file"]')`), 5000);
  await ev(`(() => { const i = document.querySelector('input[aria-label="Link to a data file"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${model.url}/nothing.csv'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await clickOn(page, 'Open link', button('Open link'));
  await until('the reason', () => ev(`!!document.querySelector('.text-bad')`), 10_000);
  must('a link that fails is still there to correct', (await ev(`document.querySelector('input[aria-label="Link to a data file"]').value`)).endsWith('nothing.csv'));
}
