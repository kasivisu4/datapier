// Phase 2's "Done when", told by the people in it: an Analyst promotes a draft, an Engineer previews it and publishes it,
// and a Viewer with no model reads the same numbers. With a model, their own question gets an answer nobody reviewed.
import { createServer } from 'node:http';
import { hands } from './people.mjs';

const ANSWER = { question: 'How many loans by state?', title: 'Loans by state', explanation: 'Loans by state.' };
/** Tries SQL first, as a model might, then asks as it should. */
export async function readerModel() {
  let steps = 0;
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', '*'); res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') return res.end();
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'stand-in-7b' }] }));
    if (!req.url.endsWith('/chat/completions')) { res.statusCode = 404; return res.end('{}'); }
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const say = (reply) => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
      if (JSON.parse(body).response_format?.json_schema?.name !== 'run_step') return say({});
      steps++;
      if (steps === 1) return say({ calls: [{ tool: 'answer.show', args: { ...ANSWER, sql: 'SELECT addr_state, count(*) FROM loans GROUP BY 1', chart: 'bar' } }], done: false, message: '', next: [] });
      if (steps === 2) return say({ calls: [{ tool: 'answer.show', args: { ...ANSWER, spec: { filter: [], mark: 'bar', x: { field: 'addr_state' }, y: { measure: 'loans' } } } }], done: false, message: '', next: [] });
      return say({ calls: [], done: true, message: 'California has the most.', next: [] });
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, steps: () => steps, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function checkStory(app, driver) {
  const { page, cloud, model, dark } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, account, otherComputer, signIn } = hands(app, driver);
  const refused = async (what, asking) => must(what, await asking.then(() => false, () => true));
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const inMenu = (title) => clickOn(page, `"${title}" in the menu`, `[...document.querySelectorAll('ul[aria-labelledby="products-title"] button')].find((b) => b.innerText.startsWith(${JSON.stringify(title)}))`);
  const run = (id, args, by = 'user') => page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById(${JSON.stringify(id)}, ${JSON.stringify(args)}, ${JSON.stringify(by)})).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  const drawn = () => until('every chart to be drawn', () => page.eval(`document.querySelectorAll('.reading .mosaic-chart svg:not(.sketch)').length >= 4 && !document.querySelector('.sketch')`), 25_000);
  /** Headline numbers and every sentence over a chart: what a reader would quote. */
  const numbers = () => page.eval(`(() => { let t = document.querySelector('.reading')?.innerText ?? ''; for (const e of document.querySelectorAll('[data-verified-by], [data-reading-foot]')) t = t.replace(e.innerText, ''); return (t.match(/[$]?\\d[\\d,.]*(?:%|[KMB]\\b)?/g) ?? []).join(' '); })()`);
  const as = async (who) => { await otherComputer(); await signIn(who); await see('Test team', 20_000); await page.eval(IN_PAGE); };
  if (dark) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  for (const [who, role] of [['ana', 'analyst'], ['priya', 'engineer'], ['vera', 'viewer']]) {
    await cloud.account(who);
    await cloud.act('owner', 'invite', { workspace: ws, address: `${who}@example.com`, new_role: role });
    await cloud.act(who, 'join_workspace', { invitation: (await cloud.rpc(who, 'my_invites'))[0].id });
  }

  // ---------- Ana, an Analyst ----------
  await as('ana');
  await loadSample(page);
  await click('Promote');
  await inDialog('Continue');
  await see('Check what leaves this browser', 20_000);
  await shot('1-ana-promotes');
  await inDialog('Upload and make the draft');
  await see('is a draft', 20_000);
  await inDialog('Open the draft in Build');
  await see('Draft of version 1 by you', 20_000);
  await run('answer.show', { question: 'Which grade has the most loans?', title: 'Loans by grade', explanation: 'Loans counted by grade.', spec: { filter: [], mark: 'bar', x: { field: 'grade' }, y: { measure: 'loans' } } }, 'model').then(({ answer }) => run('product.keepQuestion', { answer }));
  await click('Save changes');
  await see('Saved');
  must('an Analyst isn\'t offered to publish', !(await says('Approve & Publish')));
  const product = (await cloud.rpc('ana', 'list_products', { workspace: ws }))[0].id;
  await refused('and can\'t', cloud.act('ana', 'publish_draft', { product, revision: 2 }));
  await refused('a Viewer can\'t read the draft', cloud.rpc('vera', 'get_draft', { product }));
  await click('Submit for review…');
  await until('the review', () => page.eval(`document.querySelectorAll('dialog[open] [data-preflight]').length === 5`), 20_000);
  await inDialog('Submit for review');
  await see('Waiting for an Engineer');

  // ---------- Priya, an Engineer ----------
  await as('priya');
  await inMenu('loans');
  await see('Draft of version 1 by Ana', 25_000);
  await clickOn(page, 'the check of the question', `document.querySelector('[aria-label^="Check \\\\"Which grade"]')`);
  await until('it to be checked', () => page.eval(`document.querySelector('section[aria-label="4. Questions"]').innerText.includes('✓ Checked')`));
  await click('Preview');
  await see('What a Viewer will see once it is published');
  await drawn();
  const previewed = await numbers();
  must('the preview says it is a draft', await says('Draft — not verified'));
  await shot('2-priya-previews');
  await click('End preview');
  await click('Approve & Publish…');
  await see('Approve and publish version 1?');
  must('nothing says she wrote it herself', !(await says('You made this draft yourself')));
  await inDialog('Approve & Publish');
  await until('her name under the title', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Verified by Priya')`), 25_000);

  // ---------- Vera, who reads, and has no model ----------
  await as('vera');
  await see('What do you want to read?');
  await clickOn(page, 'the dashboard', `[...document.querySelectorAll('main button')].find((b) => b.innerText.startsWith('loans'))`);
  await until('who verified it', () => page.eval(`!!document.querySelector('[data-verified-by]')`), 25_000);
  await drawn();
  const read = await numbers();
  if (read !== previewed) console.log(`preview: ${previewed}\nreader:  ${read}`);
  must(`Vera reads the numbers of the preview (${read.split(' ').length} of them)`, read.split(' ').length > 15 && read === previewed);
  await shot('3-vera-reads');
  await click('Which grade has the most loans?');
  await until('the checked answer', () => page.eval(`[...document.querySelectorAll('aside article [data-trust="verified"]')].some((t) => t.innerText.startsWith('✓ Verified by Priya'))`), 15_000);
  must('and no model was asked', model.steps() === 0);
  await see('To ask your own', 2000).catch(() => {});
  await shot('4-vera-asks');

  // ---------- Vera connects a model ----------
  await page.eval(`import('/src/app/store.ts').then((s) => s.connectModel({ baseUrl: ${JSON.stringify(model.url)} }))`);
  await page.eval(`import('/src/app/prompt.ts').then((p) => p.prompt('How many loans are there by state?'))`);
  await until('an answer nobody reviewed', () => page.eval(`[...document.querySelectorAll('aside article [data-trust="unreviewed"]')].some((t) => t.innerText === 'Verified data v1 · this answer was not reviewed')`), 15_000);
  must('the SQL the model tried was refused, and its spec was used', model.steps() >= 2 && await page.eval(`import('/src/app/store.ts').then((s) => Object.values(s.useApp.getState().answers).every((a) => a.spec))`));
  for (const [id, args] of [['data.query', { sql: 'SELECT 1' }], ['sql.run', { sql: 'SELECT 1' }]]) await refused(`no other way for a model to run its own SQL here (${id})`, run(id, args, 'model'));
  await shot('5-vera-own-question');

  // ---------- A draft of version 2 ----------
  const before = await cloud.rpc('vera', 'get_published', { product });
  await cloud.act('ana', 'create_draft', { workspace: ws, product, metadata: { ...before.metadata, questions: [] }, files: before.snapshots });
  must('a draft of version 2 changes nothing for Vera', JSON.stringify(await cloud.rpc('vera', 'get_published', { product })) === JSON.stringify(before) && !JSON.stringify(await cloud.rpc('vera', 'list_products', { workspace: ws })).includes('draft'));
  await refused('Priya can\'t publish it before it is submitted', cloud.act('priya', 'publish_draft', { product, revision: 1 }));
  const second = { ...before.metadata, questions: [] }, tiles = second.layout.tiles.filter((t) => t.datasetId);
  const { artifact, sql } = await page.eval(`import('/src/core/reviewArtifact.ts').then(({ makeReview }) => makeReview({ metadata: ${JSON.stringify(second)}, sha256: ${JSON.stringify(before.snapshots[0].sha256)}, rows: 57282, nullPct: {}, parts: ${JSON.stringify(tiles.map((t) => ({ kind: 'chart', id: t.id, title: t.id, sql: 'SELECT 1', works: true })))}, views: [], checks: [], assumed: [], otherRows: new Set(), readAgain: new Set(), titleOf: (t) => t.id, labelOf: (id) => id }))`);
  await cloud.act('ana', 'submit_draft', { product, revision: 1, artifact, evidence: sql, flags: [] });
  await cloud.act('priya', 'publish_draft', { product, revision: 1 });
  must('publishing it does', (await cloud.rpc('vera', 'get_published', { product })).version === 2);

  // ---------- What was stored, and who is out ----------
  const stored = JSON.stringify((await cloud.db.query('select metadata from public.versions union all select metadata from public.works')).rows);
  for (const word of ['56371', '56,371', '951.7', '"rows":', 'SELECT ', 'evidence']) must(`the stored metadata has no ${word}`, !stored.includes(word));
  await cloud.act('owner', 'remove_member', { workspace: ws, person: (await cloud.rpc('owner', 'list_members', { workspace: ws })).find((m) => m.name === 'Vera').userId });
  await refused('Vera, removed, is refused at once', cloud.rpc('vera', 'get_published', { product }));

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
