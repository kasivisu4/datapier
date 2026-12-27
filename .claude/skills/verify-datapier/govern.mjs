// Review and governance: the cleaning query and its rows, an error that stops a version and an Owner's override, readers'
// questions there and back, what is new since a visit, a different reviewer, and the compliance packet.
import { hands } from './people.mjs';

export async function checkGovernance(app, driver) {
  const { page, cloud } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, type, otherComputer, signIn } = hands(app, driver);
  const text = (sel) => page.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  const card = (title) => `section[aria-label=${JSON.stringify(title)}]`;
  const put = async (box, words) => { await clickOn(page, 'the box', `document.querySelector(${JSON.stringify(box)})`); await page.eval(`(() => { const t = document.querySelector(${JSON.stringify(box)}); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(words)}); t.dispatchEvent(new Event('input', { bubbles: true })); })()`); };
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const tool = (id, args = {}) => page.eval(`import('/src/tools/index.ts').then(({ run }) => run(${JSON.stringify(id)}, ${JSON.stringify(args)})).then((r) => { if (!r.ok) throw new Error(${JSON.stringify(id)} + ': ' + r.error); return r.result; })`);
  const steps = () => page.eval(`[...document.querySelectorAll('[data-step]')].map((x) => [x.dataset.step, x.querySelector('dd').innerText])`);
  const build = async () => { await clickOn(page, 'Build', labelled('Build')); await until('the rows at each step', async () => (await steps()).length > 1 && (await steps()).every(([, n]) => n !== '…'), 20_000); };
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  for (const [who, role] of [['vera', 'viewer'], ['erik', 'engineer']]) {
    await cloud.account(who);
    await cloud.act('owner', 'invite', { workspace: ws, address: `${who}@example.com`, new_role: role });
    await cloud.act(who, 'join_workspace', { invitation: (await cloud.rpc(who, 'my_invites'))[0].id });
  }

  // ---------- Two steps, then three ----------
  await loadSample(page);
  await build();
  const two = await steps();
  must(`two steps without a cleaning query (${two.join(' ')})`, two.length === 2 && two[0][1] === '57,282' && two[1][1] === '56,371');
  await shot('1-two-steps');
  await click('Add a cleaning query');
  await put(`${card('1. Rows kept at each step')} textarea`, 'SELECT grade FROM raw');
  await click('Use it');
  await see('Give back every column of the file');
  await shot('2-refused');
  await put(`${card('1. Rows kept at each step')} textarea`, "SELECT * FROM raw WHERE addr_state <> 'CA'");
  await click('Use it');
  await until('three steps', async () => { const s = await steps(); return s.length === 3 && s.every(([, n]) => n !== '…') && s[1][1] !== s[0][1]; }, 20_000);
  const three = await steps(), n = (t) => Number(t.replace(/\D/g, ''));
  must(`the rows only go down (${three.join(' ')})`, n(three[0][1]) > n(three[1][1]) && n(three[1][1]) > n(three[2][1]));
  await shot('3-three-steps');
  await clickOn(page, 'the rows left out', labelled('Show the rows the cleaning query leaves out'));
  await until('them in the SQL tab', () => page.eval(`/EXCEPT ALL/.test(document.body.innerText) && document.querySelectorAll('main table td').length > 10`), 20_000);
  must('every one of them is from California', await page.eval(`(() => { const t = document.querySelector('main table'), at = [...t.querySelectorAll('th')].findIndex((h) => h.innerText.trim().toLowerCase() === 'addr_state'); return at >= 0 && [...t.querySelectorAll('tbody tr')].every((r) => r.children[at].innerText.trim() === 'CA'); })()`));
  await shot('4-left-out');

  // ---------- Over 5% gone: an error ----------
  await tool('layout.openPanel', { panel: 'summary' });
  await clickOn(page, 'Explore', labelled('Explore'));
  await page.eval(IN_PAGE);
  const product = (await page.eval(`(async () => { const { run } = await import('/src/tools/index.ts'), { offerNow } = await import('/src/app/products.ts'), { firstChoice } = await import('/src/spec/promote.ts'); const r = await run('product.promote', { title: 'Loan book', ...firstChoice(offerNow()) }); if (!r.ok) throw new Error(r.error); await run('product.openDraft', { product: r.result.productId }); return r.result; })()`)).productId;
  await see('Draft of version 1 by you', 25_000);
  await click('Submit for review…');
  await until('the flags it will have', () => page.eval(`!!document.querySelector('dialog[open] [aria-label="Flags it will have"]')`), 25_000);
  await shot('5-submit');
  await inDialog('Submit for review');
  await see('Waiting for an Engineer to check it', 20_000);
  await until('the error', () => page.eval(`!!document.querySelector('[data-flag="check error open"]')`));
  await clickOn(page, 'the flag of a definition', `document.querySelector('[aria-label="Flag What counts as a default"]')`);
  await put(`[data-definition] textarea, ${card('2. Definitions')} textarea`, '90 days or 120?');
  await click('Raise the flag');
  await until('it among the flags', () => page.eval(`!!document.querySelector('[data-flag="person warning open"]')`));
  await shot('6-flags');
  await click('Approve & Publish…');
  await until('what stops it', () => page.eval(`!!document.querySelector('[data-blocker="rows_dropped"]')`));
  must('an error stops publishing', await page.eval(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Approve & Publish').disabled`));
  await shot('7-blocked');
  await inDialog('Cancel');
  const [error] = (await cloud.rpc('owner', 'list_flags', { product })).filter((f) => f.severity === 'error' && f.item === 'silver');
  const refused = async (what, asking) => must(what, await asking.then(() => false, () => true));
  await refused('nor by going around the app', cloud.act('erik', 'publish_draft', { product, revision: 1 }));
  await refused('an Engineer can\'t override it', cloud.act('erik', 'override_flag', { flag: error.id, note: 'Fine' }));
  must('a Viewer sees none of them', (await cloud.rpc('vera', 'list_flags', { product })).length === 0);
  // What the definition leaves out is explained once someone confirms it.
  await clickOn(page, 'Confirm', `document.querySelector('${card('2. Definitions')} [aria-label^="Confirm "][aria-label*="month"]')`);
  while (await page.eval(`!!document.querySelector('[data-flag="check error open"]')`)) {
    const left = await page.eval(`document.querySelectorAll('[data-flag="check error open"]').length`);
    await clickOn(page, 'Override…', `[...document.querySelectorAll('[data-flag="check error open"] button')].find((b) => b.textContent === 'Override…')`);
    await put('[data-flag="check error open"] textarea', 'California is reported by another team.');
    await clickOn(page, 'Override', `[...document.querySelectorAll('[data-flag="check error open"] form button')].find((b) => b.textContent === 'Override')`);
    await until('it to be overridden', async () => (await page.eval(`document.querySelectorAll('[data-flag="check error open"]').length`)) < left);
  }
  await shot('8-overridden');

  // ---------- A different reviewer ----------
  await tool('people.requireOtherReviewer', { on: true });
  await click('Approve & Publish…');
  await until('that someone else has to', () => page.eval(`!!document.querySelector('[data-blocker="reviewer"]')`));
  await shot('9-someone-else');
  await inDialog('Cancel');
  const { revision } = await cloud.rpc('owner', 'get_draft', { product });
  await refused('the database refuses it too', cloud.act('owner', 'publish_draft', { product, revision }));
  await cloud.act('erik', 'publish_draft', { product, revision });
  must('someone else publishes it', (await cloud.rpc('owner', 'get_review', { product, version: 1 })).signOff.selfVerified === false);
  await tool('product.close');
  await tool('people.requireOtherReviewer', { on: false });

  // ---------- The reader ----------
  await otherComputer();
  await signIn('vera');
  await see('What do you want to read?', 20_000);
  await page.eval(IN_PAGE);
  await clickOn(page, 'the dashboard', `[...document.querySelectorAll('main button')].find((b) => b.innerText.startsWith('Loan book'))`);
  await until('who verified it', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Verified by')`), 25_000);
  must('its title says there is a known error', /Published with (a|\d+) known error/.test(await text('[data-verified-by]')));
  // Takeaways above the foot arrive after their charts and push it down: a click made then lands beside it.
  await until('the page to stop growing', () => page.eval(`new Promise((done) => { const at = () => document.querySelector('.reading').scrollHeight, was = at(); setTimeout(() => done(document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4 && at() === was), 1000); })`), 25_000);
  await clickOn(page, 'the foot', `document.querySelector('[data-reading-foot] [data-trust]')`);
  await see('California is reported by another team.');
  await shot('10-override-note');
  must('there is no banner on a first visit', !(await page.eval(`!!document.querySelector('[data-since]')`)));
  await tool('layout.openAnswers', { open: true });
  await until('the box', () => page.eval(`!!document.querySelector('[data-answers-empty] label textarea')`));
  await put('[data-answers-empty] label textarea', 'Why is Texas so high?');
  await click('Send to Build');
  await see('Sent to the Engineers');
  await shot('11-sent');

  // ---------- Answered in Build ----------
  await otherComputer();
  await signIn('owner');
  await until('the question in the menu', () => says('1 to answer'), 25_000);
  await page.eval(IN_PAGE);
  await tool('product.open', { product });
  const { answer } = await page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById('answer.show', { question: 'Loans by state?', title: 'Loans by state', explanation: 'Loans counted by state.', spec: { filter: [], mark: 'bar', x: { field: 'addr_state' }, y: { measure: 'loans' } } }, 'model')).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  await build();
  await clickOn(page, 'Answer', `document.querySelector('${card('Questions from readers')} [aria-label^="Answer "]')`);
  await put(`${card('Questions from readers')} textarea`, 'It has the most new branches.');
  await page.eval(`(() => { const s = document.querySelector('${card('Questions from readers')} select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(answer)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await shot('12-answer');
  await click('Send the answer');
  await see('Every one is answered.');
  const packet = await page.eval(`import('/src/app/governance.ts').then(async ({ makePacket }) => { const { packetHtml } = await import('/src/core/packet.ts'); const p = await makePacket(); return { json: JSON.stringify(p), html: packetHtml(p) }; })`);
  must('the packet has the sign-off and the override, and no SQL or reader\'s question', /"signOff":\{/.test(packet.json) && /California is reported/.test(packet.json) && !/SELECT|Texas/.test(packet.json) && /California is reported/.test(packet.html));
  await page.eval(`(() => { window.__printed = 0; const add = document.body.append.bind(document.body); document.body.append = (x) => { add(x); x.addEventListener?.('load', () => { x.contentWindow.print = () => { window.__printed++; }; }, { capture: true }); }; })()`);
  await click('PDF');
  await until('the page to print', () => page.eval(`window.__printed === 1 && document.querySelector('[data-packet]').contentDocument.body.innerText.length > 500`));
  await click('JSON');
  await shot('13-packet');

  // ---------- The next version, without California left out ----------
  await click('Edit in a new version');
  await see('Draft of version 2 by you', 25_000);
  await until('what is the same', () => page.eval(`!!document.querySelector('[data-definition="unchanged"]')`));
  await tool('brief.clean');
  await click('Save changes');
  await see('Saved');
  await shot('14-same-definitions');
  await tool('product.submit', {});
  must('the reader\'s chart still works, and nothing else is wrong', (await cloud.rpc('owner', 'list_flags', { product })).filter((f) => f.version === 2 && f.status === 'open' && f.severity === 'error').length === 0);
  await tool('product.publish');
  await until('version 2', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Version 2')`), 25_000);

  await otherComputer();
  await signIn('vera');
  await see('What do you want to read?', 20_000);
  await page.eval(IN_PAGE);
  await clickOn(page, 'the dashboard', `[...document.querySelectorAll('main button')].find((b) => b.innerText.startsWith('Loan book'))`);
  await until('what is new', () => page.eval(`!!document.querySelector('[data-since="1"]')`), 25_000);
  await see('Version 2 since your last visit.');
  await see('It has the most new branches.');
  await shot('15-since');
  await until('the charts to be still', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4 && !document.querySelector('.sketch')`), 25_000);
  await click('Show the chart');
  await until('the chart of the answer', () => page.eval(`!!document.querySelector('[data-answers] svg')`), 20_000);
  await shot('16-answered');
  await click('Got it');
  await until('it to go', async () => !(await page.eval(`!!document.querySelector('[data-since]')`)));
  must('and it is remembered', (await cloud.rpc('vera', 'last_seen', { product })) === 2);

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
