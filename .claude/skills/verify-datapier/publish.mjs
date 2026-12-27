// From a draft to a published version, and to the next one: what an Engineer checks, and what readers get.
import { hands } from './people.mjs';

export async function checkPublishing(app, driver) {
  const { page, cloud } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled } = hands(app, driver);
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const card = (title) => `document.querySelector('section[aria-label=${JSON.stringify(title)}]')`;
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  const submit = async (note) => {
    await click('Submit for review…');
    await until('the pre-flight checks', () => page.eval(`document.querySelectorAll('dialog[open] [data-preflight]').length === 5`), 20_000);
    must('it says what is uploaded and who reads it', await page.eval(`/Uploaded already:.*rows.*Who can read it:/s.test(document.querySelector('[data-disclosure]').innerText)`));
    await page.eval(`(() => { const t = document.querySelector('dialog[open] textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(note)}); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await shot('0-submit');
    await inDialog('Submit for review');
    await see('Waiting for an Engineer to check it', 20_000);
  };
  const refused = async (what, asking) => must(what, await asking.then(() => false, () => true));
  /** A Viewer, who reads what is published. */
  await cloud.account('vera');
  await cloud.act('owner', 'invite', { workspace: ws, address: 'vera@example.com', new_role: 'viewer' });
  await cloud.act('vera', 'join_workspace', { invitation: (await cloud.rpc('vera', 'my_invites'))[0].id });

  // ---------- A draft with a question ----------
  await loadSample(page);
  await click('Promote');
  // A chart left out stays out, and the review is still of what is in the draft.
  await clickOn(page, 'the tick of a chart', `[...document.querySelectorAll('dialog[open] label')].find((l) => l.innerText.includes('Default rate by grade'))?.querySelector('input')`);
  await inDialog('Continue');
  await see('Check what leaves this browser', 20_000);
  await inDialog('Upload and make the draft');
  await see('is a draft', 20_000);
  await inDialog('Open the draft in Build');
  await see('Draft of version 1 by you', 20_000);
  must('the chart left out is not in Build', !(await says('Default rate by grade')));
  const product = (await cloud.rpc('owner', 'list_products', { workspace: ws }))[0].id;
  await refused('a Viewer can\'t open the draft', cloud.rpc('vera', 'get_draft', { product }));
  await clickOn(page, 'Brief', labelled('Brief'));
  await page.eval(IN_PAGE);
  await see('Default rate by month', 20_000);
  must('nor in Brief', !(await says('Default rate by grade')));
  // What a model does when it answers.
  await page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById('answer.show', { question: 'Which state has the most loans?', title: 'Loans by state', explanation: 'Loans counted by state.', spec: { filter: [], mark: 'bar', x: { field: 'addr_state' }, y: { measure: 'loans' } } }, 'model')).then((r) => { if (!r.ok) throw new Error(r.error); })`);
  await page.eval(`import('/src/app/store.ts').then((s) => { const c = s.useApp.getState().chat; s.useApp.setState({ chat: [{ kind: 'user', talk: 'brief', id: 'q', text: 'Which state has the most loans?' }, ...c], answersOpen: true }); })`);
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
  must('it can\'t be published before it is submitted', !(await says('Approve & Publish')));
  await refused('nor by going around the app', cloud.act('owner', 'publish_draft', { product, revision: 2 }));
  await submit('The first one');
  await see('Review of version 1');
  must('the review has its checks, its columns and its SQL', await page.eval(`(() => { const t = document.querySelector('[aria-label="Review of this version"]'); return t.querySelectorAll('[data-preflight]').length === 5 && /addr_state/.test(t.innerText) && t.querySelectorAll('details pre').length > 5 && [...t.querySelectorAll('details pre')].every((x) => x.textContent.length > 5 && !/No SQL/.test(x.textContent)); })()`));
  must('and its charts work', await page.eval(`!!document.querySelector('[data-preflight="charts pass"]')`));
  await shot('1b-artifact');

  // ---------- Sent back, and submitted again ----------
  await click('Request changes…');
  await clickOn(page, 'the note', `document.querySelector('dialog[open] textarea')`);
  await page.send('Input.insertText', { text: 'Say what a default is.' });
  await shot('1c-request');
  await inDialog('Send it back');
  await see('You asked for changes');
  await see('Say what a default is.');
  must('it is out of review', !(await says('Approve & Publish')));
  await shot('1d-returned');

  // ---------- Fixed in Explore, and promoted again ----------
  await click('Fix it in Explore');
  await until('the draft in Explore, with the note', () => page.eval(`document.querySelector('[data-changes]')?.innerText.includes('Say what a default is.') && !!document.querySelector('[data-tile] .mosaic-chart svg')`), 20_000);
  await shot('1e-draft-in-explore');
  await click('go back to your own dashboard');
  await until('the note over their own dashboard', () => page.eval(`document.querySelector('[data-sent-back]')?.innerText.includes('Say what a default is.')`), 25_000);
  await until('its charts', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4`), 25_000);
  await page.eval(IN_PAGE);
  await shot('1f-sent-back');
  const was = await cloud.rpc('owner', 'get_draft', { product });
  await click('Promote again…');
  await until('the draft to be chosen, with the note', () => page.eval(`document.querySelector('dialog[open] select')?.value === ${JSON.stringify(product)} && document.querySelector('[data-sent-back-note]')?.innerText.includes('Say what a default is.')`));
  must('the chart left out before is still left out', await page.eval(`(() => { const on = (t) => [...document.querySelectorAll('dialog[open] label')].find((l) => l.innerText.includes(t))?.querySelector('input').checked; return on('Default rate by month') === true && on('Default rate by grade') === false; })()`));
  await shot('1g-promote-again');
  // The question is kept only in the draft, so only its data is replaced.
  await clickOn(page, 'Only the data', `[...document.querySelectorAll('dialog[open] label')].find((l) => l.innerText.startsWith('Only the data'))?.querySelector('input')`);
  await inDialog('Continue');
  await see('Takes the place of', 20_000);
  await inDialog('Upload and make the draft');
  await see('It took the place of the draft that was sent back', 20_000);
  const fixed = await cloud.rpc('owner', 'get_draft', { product }), all = await cloud.rpc('owner', 'list_products', { workspace: ws });
  must('it is the same Data Product, changed, with the note and the question', all.length === 1 && fixed.version === 1 && fixed.revision === was.revision + 1 && fixed.changes.note === 'Say what a default is.' && fixed.metadata.questions.length === 1);
  await inDialog('Open the draft in Build');
  await see('Draft of version 1 by you', 25_000);
  await see('Loans counted by state.', 20_000);
  await submit('With the definition');
  await click('Approve & Publish…');
  await see('Check “Which state has the most loans?” first.');
  must('it can\'t be published before its questions are checked', await page.eval(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Approve & Publish').disabled`));
  await shot('2-not-yet');
  await inDialog('Cancel');
  await clickOn(page, 'the check of the question', `document.querySelector('[aria-label^="Check \\\\"Which state"]')`);
  await until('it to be checked', () => page.eval(`${card('4. Questions')}.innerText.includes('✓ Checked')`));
  await clickOn(page, 'the check of a definition', `document.querySelector('[aria-label="Confirm What counts as a default"]')`);
  await until('it to be confirmed', () => page.eval(`${card('2. Definitions')}.innerText.includes('✓ Confirmed')`));

  // ---------- As a Viewer ----------
  await click('Preview');
  await see('What a Viewer will see once it is published');
  must('there is no Build', !(await page.eval(`!!${labelled('Build')}`)));
  must('and it is a draft', await says('Draft — not verified'));
  await shot('3-preview');
  await click('End preview');
  await until('Build again', () => page.eval(`!!${labelled('Build')}`));

  // ---------- Publishing ----------
  await click('Approve & Publish…');
  await see('You made this draft yourself');
  await until('the line that says what is published', () => page.eval(`!!document.querySelector('[data-publishing]')`));
  const said = await page.eval(`document.querySelector('[data-publishing]').innerText`);
  must(`one line says what is published (${said})`, /^Publishing v1 to .+ · \d+ PII columns? excluded · 1 reviewed Q&A spec$/.test(said));
  await shot('4-publish');
  await inDialog('Approve & Publish');
  await until('who verified it', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Verified by Owner')`), 25_000);
  await shot('5-published');
  const v1 = await cloud.rpc('vera', 'get_published', { product });
  must('a Viewer can read version 1, by name', v1.version === 1 && v1.publishedBy.name === 'Owner' && v1.ownWork === true);
  const { signOff, sql } = await cloud.rpc('owner', 'get_review', { product, version: 1 });
  must('it is signed off, by one person who did both', signOff.selfVerified && signOff.releaseNote === 'With the definition' && /^[0-9a-f]{64}$/.test(signOff.sqlSha256) && /SELECT/i.test(sql));
  await refused('a Viewer can\'t read the review', cloud.rpc('vera', 'get_review', { product, version: 1 }));

  // ---------- A published version in Build is only read ----------
  const foot = await page.eval(`document.querySelector('[data-reading-foot]')?.innerText.match(/(\\d+) assumed/)?.[1]`);
  await page.eval(`document.querySelector('[data-trust="verified"]').click()`);
  const behind = await page.eval(`document.querySelector('[aria-label="What this rests on"]').innerText.match(/(\\d+) assumed/)?.[1]`);
  await clickOn(page, 'Build', labelled('Build'));
  await until('the review', () => page.eval(`!!document.querySelector('[data-read-only]')`));
  const line = await page.eval(`document.querySelector('[data-workspace-line]').innerText.replace(/\\s+/g, ' ')`);
  must(`the line at the top says Published (${line})`, /Published/.test(line) && !/Draft/.test(line));
  must('nothing in Build changes it', await page.eval(`![...document.querySelectorAll('main button')].some((b) => /^(Confirm|Flag|Check|Remove|Resolve|Override…)$/.test(b.textContent)) && !document.querySelector('main section select')`));
  const build = await page.eval(`document.querySelector('[data-assumed]').innerText.match(/(\\d+) assumed/)?.[1]`);
  must(`Build, Brief and the trust line count the same (${build}, ${foot}, ${behind})`, +build > 0 && build === foot && foot === behind);
  await shot('5b-build');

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
  must('version 2 has the question, with nothing checked, and only what was confirmed in version 1 stays confirmed', v2.version === 2 && v2.metadata.questions.length === 1 && JSON.stringify(v2.metadata.brief.filter((f) => f.confirmed).map((f) => f.id)) === JSON.stringify(v1.reviews.filter((r) => r.kind === 'definition').map((r) => r.item)) && v2.reviews.length === 0);
  await inDialog('Stay in Explore');

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
