// What an Owner decides: going public, withdrawing, deleting data, the audit log, and deleting the workspace.
import { hands } from './people.mjs';
import { publishSample } from './read.mjs';

export async function checkOwning(app, driver) {
  const { page, cloud, url } = app, { until, clickOn, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, type, account, otherComputer, signIn } = hands(app, driver);
  const refused = async (what, asking) => must(what, await asking.then(() => false, () => true));
  const run = (id, args) => page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById(${JSON.stringify(id)}, ${JSON.stringify(args)}, 'user')).then((r) => { if (!r.ok) throw new Error(r.error); })`);
  const inProducts = (words) => clickOn(page, `"${words}" beside the product`, `[...document.querySelectorAll('[aria-label="Data Products and their versions"] button')].findLast((b) => b.textContent === ${JSON.stringify(words)} && !b.disabled && (!b.closest('ul ul') || b.closest('[role=alert]')))`);
  const top = (label) => page.eval(`${labelled(label)}?.scrollIntoView({ block: 'center' })`);
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  for (const [who, role] of [['vera', 'viewer'], ['eli', 'engineer']]) {
    await cloud.account(who);
    await cloud.act('owner', 'invite', { workspace: ws, address: `${who}@example.com`, new_role: role });
    await cloud.act(who, 'join_workspace', { invitation: (await cloud.rpc(who, 'my_invites'))[0].id });
  }
  await cloud.account('olga');
  await cloud.act('olga', 'create_workspace', { name: 'Elsewhere' });

  const product = await publishSample(app, driver);
  await page.eval(`(() => { const was = console.error; console.error = (...a) => { if (/same key/.test(String(a[0]))) (window.__dup ??= []).push(a.slice(1).join(' ').slice(0, 900) + new Error().stack.split('\\n').slice(2, 40).filter((l) => /src\\/ui/.test(l)).join('|')); was(...a); }; })()`);
  setTimeout(() => page.eval(`JSON.stringify([window.__dup?.[0], [...document.querySelectorAll('[role=dialog]')].length])`).then((x) => console.log('DUP', x)), 9000);
  // Version 2 is the same data again.
  await run('product.nextVersion', {});
  const item = (await cloud.rpc('owner', 'get_draft', { product })).metadata.questions[0].id;
  await run('product.check', { kind: 'question', item, ok: true });
  await run('product.submit', {});
  await run('product.publish', {});
  const version = (who) => cloud.rpc(who, 'get_published', { product }).then((p) => p.version);
  must('readers get version 2', (await version('vera')) === 2);

  // ---------- No share link from it ----------
  await run('layout.openSettings', { section: 'sharing' });
  await click('Your links');
  await see('A Data Product has its own link');
  must('no share link can be made of it', !(await says('Upload and create link')));
  must('nor by any other way', await page.eval(`import('/src/app/cloud.ts').then((c) => c.createShare('x')).then(() => false, (e) => /can't be made from a Data Product/.test(e.message))`));
  await clickOn(page, 'Close', `document.querySelector('[role=dialog][aria-label="Share"] [aria-label="Close"]')`);

  // ---------- Public ----------
  await refused('someone of another workspace can\'t read it', version('olga'));
  await run('layout.openSettings', { section: 'workspace' });
  await see('Data Products');
  await top('Data Products and their versions');
  await inProducts('Publish to public…');
  await see('every row of');
  await shot('1-public');
  must('it asks for the name first', await page.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Publish to public').disabled`));
  await type('Name of the Data Product', 'Loan book');
  await inProducts('Publish to public');
  await see('It is public.');
  must('now they can', (await version('olga')) === 2);
  await refused('but only its newest version', cloud.rpc('olga', 'get_published', { product, version: 1 }));
  for (const who of ['eli', 'vera']) await refused(`${who} can't decide that`, cloud.act(who, 'set_public', { product, is_public: false }));

  // ---------- Withdraw ----------
  await clickOn(page, 'Withdraw version 2', labelled('Withdraw version 2 of Loan book'));
  await see('They get version 1 instead.');
  await shot('2-withdraw');
  await inProducts('Withdraw');
  await see('Version 2 was withdrawn.', 20_000);
  must('readers get version 1', (await version('vera')) === 1);
  await refused('nobody opens version 2', cloud.rpc('vera', 'get_published', { product, version: 2 }));

  // ---------- Delete the data ----------
  await clickOn(page, 'the data of version 1', labelled('Delete the data of version 1 of Loan book'));
  await see('Nothing of it is left to read.');
  await inProducts('Delete data');
  await see('Its file stays, because another version uses it.', 20_000);
  must('the file stays while version 2 has it', cloud.snapshots.size === 1);
  await clickOn(page, 'the data of version 2', labelled('Delete the data of version 2 of Loan book'));
  await inProducts('Delete data');
  await see('The data of version 2 was deleted', 20_000);
  must('then it is gone', cloud.snapshots.size === 0);
  await clickOn(page, 'the sign-off of version 2', labelled('Sign-off of version 2 of Loan book'));
  await see('Checked their own work');
  const gone = await cloud.rpc('owner', 'get_review', { product, version: 2 });
  must('its sign-off and hashes stay, and its SQL is gone', gone.sql === null && gone.signOff.sqlSha256 === gone.sqlSha256 && gone.signOff.snapshotSha256.length === 64);
  must('and the record of both stays', await page.eval(`document.querySelector('[aria-label="Versions of Loan book"]').innerText.match(/its data deleted/g).length === 2`));

  // ---------- The audit log ----------
  await clickOn(page, 'the audit log', `[...document.querySelectorAll('button[aria-expanded]')].find((b) => b.textContent === 'Show')`);
  await see('Owner deleted the data of version 2 of Loan book');
  for (const t of ['Owner withdrew version 2 of Loan book', 'Owner made Loan book public', 'Owner published version 1 of Loan book']) await see(t);
  await page.eval(`document.querySelector('[aria-label="Audit log, newest first"]').scrollIntoView({ block: 'center' })`);
  await shot('3-audit');
  for (const who of ['eli', 'vera']) await refused(`${who} can't read it`, cloud.rpc(who, 'audit_log', { workspace: ws }));

  // ---------- A Viewer, with a link to what is gone ----------
  await otherComputer();
  await signIn('vera');
  await see('Nothing is published yet', 20_000).catch(async () => { await clickOn(page, 'Brief', labelled('Brief')); await see('Nothing is published yet'); });
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Page.navigate', { url: `${url}#product=${product}` });
  await see("isn't here, or you can't open it", 20_000);
  await shot('4-gone');
  await page.eval(IN_PAGE);
  await account();
  await click('About this workspace');
  await see('Leave this workspace…');
  must('a Viewer has none of an Owner\'s controls', !(await says('Audit log')) && !(await says('Delete this workspace')) && !(await page.eval(`!!${labelled('Data Products and their versions')}`)));
  for (const who of ['eli', 'vera']) await refused(`${who} can't delete the workspace`, cloud.act(who, 'delete_workspace', { workspace: ws }));

  // ---------- Deleting the workspace ----------
  await otherComputer();
  await signIn('owner');
  await see('Test team', 20_000);
  await page.eval(IN_PAGE);
  await account();
  await click('People and roles');
  await until('the page to settle', () => page.eval(`!!${labelled('Role of Eli')} && !!${labelled('Versions of Loan book')}`));
  await click('Delete this workspace…');
  await type('Name of the workspace', 'Test tea');
  must('its whole name is asked for', await page.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Delete workspace').disabled`));
  await page.send('Input.insertText', { text: 'm' });
  await shot('5-delete');
  await click('Delete workspace');
  await see('Name your workspace', 20_000);
  must('nobody is in it any more', (await cloud.rpc('vera', 'list_workspaces')).length === 0);

  const bad = page.errors.filter((e) => !/favicon|status of 4\d\d/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
