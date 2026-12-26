// From a draft to a published version, and to the next one: what an Engineer checks, and what readers get.
import { hands } from './people.mjs';

export async function checkPublishing(app, driver) {
  const { page, cloud } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled } = hands(app, driver);
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const card = (title) => `document.querySelector('section[aria-label=${JSON.stringify(title)}]')`;
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  const refused = async (what, asking) => must(what, await asking.then(() => false, () => true));
  /** A Viewer, who reads what is published. */
  await cloud.account('vera');
  await cloud.act('owner', 'invite', { workspace: ws, address: 'vera@example.com', new_role: 'viewer' });
  await cloud.act('vera', 'join_workspace', { invitation: (await cloud.rpc('vera', 'my_invites'))[0].id });

  // ---------- A draft with a question ----------
  await loadSample(page);
  await click('Promote');
  await inDialog('Continue');
  await see('Check what leaves this browser', 20_000);
  await inDialog('Upload and make the draft');
  await see('is a draft', 20_000);
  await inDialog('Open the draft in Build');
  await see('Draft of version 1 by you', 20_000);
  const product = (await cloud.rpc('owner', 'list_products', { workspace: ws }))[0].id;
  await refused('a Viewer can\'t open the draft', cloud.rpc('vera', 'get_draft', { product }));
  await clickOn(page, 'Brief', labelled('Brief'));
  await page.eval(IN_PAGE);
  // What a model does when it answers.
  await page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById('answer.show', { question: 'Which state has the most loans?', title: 'Loans by state', explanation: 'Loans counted by state.', spec: { filter: [], mark: 'bar', x: { field: 'addr_state' }, y: { measure: 'loans' } } }, 'model')).then((r) => { if (!r.ok) throw new Error(r.error); })`);
  await page.eval(`import('/src/app/store.ts').then((s) => { const c = s.useApp.getState().chat; s.useApp.setState({ chat: [{ kind: 'user', id: 'q', text: 'Which state has the most loans?' }, ...c], answersOpen: true }); })`);
  await click('Keep for readers');
  await see('Kept for readers');
  await click('Save changes');
  await see('Saved');

  // ---------- Checking it ----------
  await clickOn(page, 'Build', labelled('Build'));
  await see('Loans counted by state.');
  await until('the question\'s result', () => page.eval(`!!${card('4. Questions')}?.querySelector('svg')`), 15_000);
  must('its SQL is beside it', await page.eval(`/GROUP BY/i.test(${card('4. Questions')}.innerText)`));
  await shot('1-review');
  await click('Verify & Publish…');
  await see('Check “Which state has the most loans?” first.');
  must('it can\'t be published before its questions are checked', await page.eval(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Verify & Publish').disabled`));
  await shot('2-not-yet');
  await inDialog('Cancel');
  await clickOn(page, 'the check of the question', `document.querySelector('[aria-label^="Check \\\\"Which state"]')`);
  await until('it to be checked', () => page.eval(`${card('4. Questions')}.innerText.includes('✓ Checked')`));
  await clickOn(page, 'the check of a definition', `document.querySelector('[aria-label="Check What counts as a default"]')`);
  await until('it to be checked', () => page.eval(`${card('2. Definitions')}.innerText.includes('✓ Checked')`));

  // ---------- As a Viewer ----------
  await click('Preview');
  await see('What a Viewer will see once it is published');
  must('there is no Build', !(await page.eval(`!!${labelled('Build')}`)));
  must('and it is a draft', await says('Draft — not verified'));
  await shot('3-preview');
  await click('End preview');
  await until('Build again', () => page.eval(`!!${labelled('Build')}`));

  // ---------- Publishing ----------
  await click('Verify & Publish…');
  await see('You made this draft yourself');
  await shot('4-publish');
  await inDialog('Verify & Publish');
  await until('who verified it', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Verified by Owner')`), 25_000);
  await shot('5-published');
  const v1 = await cloud.rpc('vera', 'get_published', { product });
  must('a Viewer can read version 1, by name', v1.version === 1 && v1.publishedBy.name === 'Owner' && v1.ownWork === true);

  // ---------- The next version, on the same data ----------
  await click('Edit in a new version');
  await see('Draft of version 2 by you', 25_000);
  must('its checks start again', !(await page.eval(`${card('4. Questions')}?.innerText.includes('✓ Checked') ?? true`)));
  await clickOn(page, 'the removal of the question', `document.querySelector('[aria-label^="Remove \\\\"Which state"]')`);
  await click('Save changes');
  await see('Saved');
  const still = await cloud.rpc('vera', 'get_published', { product });
  must('a draft of version 2 changes nothing for readers', JSON.stringify(still) === JSON.stringify(v1));
  await click('Delete draft');
  await see("This can't be undone.");
  await clickOn(page, 'Delete draft, again', `[...document.querySelectorAll('[aria-label="Draft"] [role=alert] button')].find((b) => b.textContent === 'Delete draft')`);
  await until('their own dashboard to come back', () => page.eval(`[...document.querySelectorAll('button')].some((b) => b.textContent === 'Promote')`), 25_000);
  must('version 1 keeps its data', cloud.snapshots.size === 1);

  // ---------- New data, the same definitions ----------
  await click('Promote');
  await until('the version it can follow', () => page.eval(`!!document.querySelector('dialog[open] select')`));
  await page.eval(`(() => { const s = document.querySelector('dialog[open] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, s.options[1].value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await see('Only the data');
  await shot('6-new-data');
  await inDialog('Continue');
  await see('Check what leaves this browser', 20_000);
  await inDialog('Upload and make the draft');
  await see('is a draft', 20_000);
  const v2 = await cloud.rpc('owner', 'get_draft', { product });
  must('version 2 has the question, and nothing in it is confirmed', v2.version === 2 && v2.metadata.questions.length === 1 && v2.metadata.brief.every((f) => !f.confirmed) && v2.reviews.length === 0);
  await inDialog('Stay in Explore');

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
