// Reading a published version, as a Viewer with no model: who verified it, a checked question, and what happens when
// they change something, when an answer wasn't reviewed, and when the file isn't the one that was published.
import { hands } from './people.mjs';

/** Publishes the sample, with one checked question, through the same Tools the screens use. Returns the product's id. */
export async function publishSample({ page }, { loadSample, until }, { title = 'Loan book' } = {}) {
  await loadSample(page);
  const made = await page.eval(`(async () => {
    const { runById } = await import('/src/tools/index.ts'), { useApp } = await import('/src/app/store.ts'), { offerNow } = await import('/src/app/products.ts'), { firstChoice } = await import('/src/spec/promote.ts');
    const run = async (id, args = {}, by = 'user') => { const r = await runById(id, args, by); if (!r.ok) throw new Error(id + ': ' + r.error); return r.result; };
    const { productId } = await run('product.promote', { title: ${JSON.stringify(title)}, ...firstChoice(offerNow()) });
    await run('product.openDraft', { product: productId });
    const { answer } = await run('answer.show', { question: 'Which grade has the most loans?', title: 'Loans by grade', explanation: 'Loans counted by grade.', spec: { filter: [], mark: 'bar', x: { field: 'grade' }, y: { measure: 'loans' } } }, 'model');
    await run('product.keepQuestion', { answer });
    await run('product.saveDraft');
    await run('product.check', { kind: 'question', item: answer, ok: true });
    for (const f of useApp.getState().product.at.metadata.brief) await run('product.check', { kind: 'definition', item: f.id, ok: true });
    await run('product.submit', { releaseNote: 'The first one' });
    await run('product.publish');
    return productId;
  })()`);
  await until('it to be published', () => page.eval(`!!document.querySelector('[data-verified-by]')`), 20_000);
  return made;
}

export async function checkReading(app, driver) {
  const { page, cloud, url } = app, { until, clickOn, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, otherComputer, signIn, fresh } = hands(app, driver);
  const foot = () => page.eval(`document.querySelector('[data-reading-foot]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  const drawn = () => until('every chart to be drawn', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4 && !document.querySelector('.sketch')`), 25_000);
  const numbers = () => page.eval(`document.querySelector('.reading')?.innerText.match(/Loans[^]*?\\d[\\d.,$%BMK]*[^]*?interest rate[^]*?\\d[\\d.,%]*/)?.[0].replace(/\\s+/g, ' ') ?? ''`);
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  await cloud.account('vera');
  await cloud.act('owner', 'invite', { workspace: ws, address: 'vera@example.com', new_role: 'viewer' });
  await cloud.act('vera', 'join_workspace', { invitation: (await cloud.rpc('vera', 'my_invites'))[0].id });

  await publishSample(app, driver);
  await drawn();
  const published = await numbers();

  // ---------- A Viewer, on another computer ----------
  await otherComputer();
  await signIn('vera');
  await see('What do you want to read?', 20_000);
  await see('Verified by Owner');
  await shot('1-home');
  await page.eval(IN_PAGE);
  await clickOn(page, 'the dashboard', `[...document.querySelectorAll('main button')].find((b) => b.innerText.startsWith('Loan book'))`);
  await until('who verified it', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Version 1')`), 25_000);
  await drawn();
  must(`the numbers are the ones that were published (${published})`, published && (await numbers()) === published);
  must('the foot says who verified it', /✓ Verified by Owner · Data through .* · v1/.test(await foot()));
  await shot('2-read');
  must('nothing says it is a draft', !(await says('Draft — not verified')));
  must('there is no Build, and nothing to promote or edit', !(await page.eval(`!!${labelled('Build')}`)) && !(await says('Promote')) && !(await says('Edit in a new version')));
  await page.eval(`document.querySelector('[data-reading-foot]').scrollIntoView()`);
  await clickOn(page, 'the foot', `document.querySelector('[data-reading-foot] [data-trust]')`);
  await see('verified this dashboard and published it');
  await see('Owner also wrote part of this version.');
  await shot('3-behind');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // ---------- A checked question, without a model ----------
  const models = () => page.eval(`performance.getEntriesByType('resource').filter((e) => /\\/v1\\/(chat|completions|responses)/.test(e.name)).length`);
  const asked = await models();
  await click('Which grade has the most loans?');
  await until('its answer, by name', () => page.eval(`[...document.querySelectorAll('aside article [data-trust="verified"]')].some((t) => t.innerText.startsWith('✓ Verified by Owner'))`), 15_000);
  must('no model was asked', (await models()) === asked);
  await shot('4-question');

  // ---------- A model's answer ----------
  const answer = (args) => page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById('answer.show', ${JSON.stringify({ question: 'How many loans by state?', title: 'Loans by state', explanation: 'Loans by state.', ...args })}, 'model')).then((r) => r.ok ? '' : r.error)`);
  must('it may not write SQL here', /Give spec, not sql/.test(await answer({ sql: 'SELECT count(*) FROM loans' })));
  must('it may give a spec', (await answer({ spec: { filter: [], mark: 'bar', x: { field: 'addr_state' }, y: { measure: 'loans' } } })) === '');
  await see('Verified data v1 · this answer was not reviewed');

  // ---------- What a reader changes is theirs ----------
  await clickOn(page, 'Explore', labelled('Explore'));
  await page.eval(IN_PAGE);
  await clickOn(page, 'Default rate by grade', `window.__card('Default rate by grade').querySelector('[aria-label="Tile options"]')`);
  await clickOn(page, 'the Mark tab', `[...document.querySelectorAll('aside[data-for] [role=tab]')].find((t) => t.textContent.startsWith('Mark'))`);
  await clickOn(page, 'Dots', `[...window.__row('Default rate by grade', 'Chart').querySelectorAll('button')].find((b) => b.textContent === 'Dots')`);
  await see('Changed on your screen');
  await clickOn(page, 'Brief', labelled('Brief'));
  await until('the foot to say so', async () => (await foot()).startsWith('Draft — not verified'));
  must('nobody\'s name stands under it', !(await page.eval(`!!document.querySelector('[data-verified-by]')`)));
  await click('Show it as published');
  await until('it as published', async () => (await foot()).startsWith('✓ Verified by Owner'), 25_000);
  must('nothing was saved for the workspace', !cloud.requests.some((r) => r.user === 'Vera' && /rpc\/(create_draft|save_draft|publish|save_work)/.test(r.path)));

  // ---------- Its address ----------
  must('the address is the dashboard\'s', (await page.eval('location.hash')).startsWith('#product='));
  await fresh();
  await until('it to open again after a reload', async () => (await foot()).startsWith('✓ Verified by Owner'), 25_000);
  await click('Close');
  await see('Use sample lending data', 15_000);
  must('and the address is let go', (await page.eval('location.hash')) === '');

  // ---------- Not the file that was published ----------
  for (const [name, held] of cloud.snapshots) { const other = Buffer.from(held.bytes ?? held); other[other.length - 5] ^= 1; cloud.snapshots.set(name, held.bytes ? { ...held, bytes: other } : other); }
  await clickOn(page, 'it, from the menu', `[...document.querySelectorAll('aside ul button')].find((b) => b.innerText.startsWith('Loan book'))`);
  await until('it to be refused', () => page.eval(`/data isn.t what was published/.test(document.body.innerText)`), 15_000);
  must('nothing of it is shown', !(await page.eval(`!!document.querySelector('[data-verified-by]')`)));
  await shot('5-damaged');

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
