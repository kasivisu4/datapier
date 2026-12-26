// Data Products, as people use them: promoting a dashboard, and working on the draft.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { hands } from './people.mjs';

export async function checkProducts(app, driver) {
  const { page, cloud } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, fresh } = hands(app, driver);
  const tick = (name) => clickOn(page, `the box of ${name}`, `[...document.querySelectorAll('dialog[open] label')].find((l) => l.innerText.split('\\n')[0].trim() === ${JSON.stringify(name)})?.querySelector('input')`);
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const titles = () => page.eval(`[...document.querySelectorAll('section[data-tile] h3')].map((h) => h.textContent).join('|')`);
  const id = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  const log = async () => (await cloud.rpc('owner', 'audit_log', { workspace: id, after: 0, most: 200 })).map((e) => e.action);

  // ---------- Promoting ----------
  await see('List a ClickHouse server');
  await loadSample(page);
  const before = await titles(), whole = cloud.requests.length;
  await click('Promote');
  await see('Promote to a Data Product');
  await shot('1-choose');
  await tick('addr_state');
  await until('a chart that needs it to be left out', () => says('Needs “addr_state”'));
  await tick('int_rate');
  await shot('2-left-out');
  await inDialog('Continue');
  await see('Check what leaves this browser', 20_000);
  must('nothing was uploaded to get here', !cloud.requests.slice(whole).some((r) => r.path.startsWith('/storage/') || /draft/.test(r.path)));
  must('it says what stays', await page.eval(`[...document.querySelectorAll('dialog[open] dt')].find((d) => d.textContent === 'Stays here').nextSibling.innerText.includes('addr_state')`));
  await shot('3-check');
  await inDialog('Upload and make the draft');
  await see('is a draft', 20_000);
  must('one file was uploaded', cloud.snapshots.size === 1);
  const file = [...cloud.snapshots.values()][0], rows = gunzipSync(Buffer.from(file.bytes ?? file)).toString().trim().split('\n').map((r) => r.split(','));
  must(`every row has only the chosen columns, such as ${rows[0].join()}`, rows.length === 57282 && rows.every((r) => r.length === 8));
  must('no state and no rate is in it', !rows.some((r) => r.some((v) => /^"([A-Z]{2}|\d+\.\d+)"$/.test(v))));
  // The names of the columns left out go to the Engineers, and nothing else about them.
  const names = '"leftOut":[{"name":"int_rate"},{"name":"addr_state"}]', all = cloud.requests.slice(whole).map((r) => r.sent).join();
  must('the names of the columns left out were sent, and only the names', all.includes(names));
  const sent = cloud.requests.slice(whole).filter((r) => r.path.endsWith('create_draft')).map((r) => r.sent).join()
    .replace('{"id":"int_rate","value":null', '').replace(names, ''); // The lending pack's own name for a role, which is empty here.
  for (const word of ['addr_state', 'int_rate', 'SELECT', '"rows":[', 'nullPct', 'evidence']) must(`what was saved with it has no ${word}`, !sent.includes(word));
  await shot('4-made');

  // ---------- The draft ----------
  await inDialog('Open the draft in Build');
  await see('Draft of version 1 by you', 20_000);
  await see('Draft of v1');
  await clickOn(page, 'Explore', labelled('Explore'));
  await until('its charts', () => page.eval(`document.querySelectorAll('section[data-tile] .mosaic-chart').length >= 2`), 20_000);
  must('the chart that was left out is not in it', !/state/i.test(await titles()));
  await shot('5-draft');
  await page.eval(IN_PAGE);
  await clickOn(page, 'Default rate by grade', `window.__card('Default rate by grade').querySelector('[aria-label="Tile options"]')`);
  await clickOn(page, 'the Mark tab', `[...document.querySelectorAll('aside[data-for] [role=tab]')].find((t) => t.textContent.startsWith('Mark'))`);
  await clickOn(page, 'Dots', `[...window.__row('Default rate by grade', 'Chart').querySelectorAll('button')].find((b) => b.textContent === 'Dots')`);
  await see('Changes not saved');
  await click('Close');
  await see("Your changes aren't saved.");
  await click('Stay');
  await click('Save changes');
  await see('Saved.');
  await shot('6-saved');
  await click('Submit for review…');
  await until('the review', () => page.eval(`document.querySelectorAll('dialog[open] [data-preflight]').length === 5`), 20_000);
  await clickOn(page, 'Submit for review, in the dialog', `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Submit for review' && !b.disabled)`);
  await see('Waiting for an Engineer to check it');
  await click('Close');
  await until("the person's own dashboard to come back", async () => (await titles()) === before, 20_000);
  await page.eval(IN_PAGE);
  must('as it was', !(await page.eval(`!!window.__card('Default rate by grade').querySelector('.mosaic-chart circle')`)));
  await fresh();
  await until('the same after a reload', async () => (await titles()) === before, 20_000);
  const drawn = () => until('every chart to be drawn', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4 && !document.querySelector('.sketch')`), 20_000);
  await drawn();

  // ---------- Deleting it ----------
  await clickOn(page, 'the draft in the menu', `[...document.querySelectorAll('aside ul button')].find((b) => b.textContent.includes('In review'))`);
  await see('Draft of version 1 by you', 20_000);
  await clickOn(page, 'Explore', labelled('Explore'));
  await until('the change that was saved', () => page.eval(`!!window.__card('Default rate by grade')?.querySelector('.mosaic-chart circle')`), 20_000);
  await click('Delete draft');
  await see("This can't be undone.");
  await shot('7-delete');
  await clickOn(page, 'Delete draft, again', `[...document.querySelectorAll('[aria-label="Draft"] [role=alert] button')].find((b) => b.textContent === 'Delete draft')`);
  await until("the person's own dashboard to come back", async () => (await titles()) === before, 20_000);
  must('its data is gone too', cloud.snapshots.size === 0);
  await see('None yet');
  const said = await log();
  for (const action of ['draft.create', 'draft.save', 'draft.submit', 'draft.delete']) must(`the log has ${action}`, said.includes(action));

  // ---------- Rows on their way from ClickHouse ----------
  // The stream is what a server would send, made by DuckDB: only the chosen columns are kept, and what is open stays open.
  const copied = await page.eval(`(async () => {
    const { getDB, writeSnapshot } = await import('/src/engine/duckdb.ts'), { con } = await getDB();
    const count = async () => Number((await con.query('SELECT count(*) AS n FROM raw')).toArray()[0].n);
    const was = await count(), bytes = await con.useUnsafe((db, id) => db.runQuery(id, "SELECT range::INTEGER AS number, 'b' AS name FROM range(5)"));
    const { columns, rows, data } = await writeSnapshot(['name'], { name: 'live', stream: new Blob([bytes]).stream() });
    return { columns, rows, csv: await new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).text(), same: was === await count(), left: (await con.query("SELECT 1 FROM duckdb_tables() WHERE table_name = 'snapshot_rows'")).numRows };
  })()`);
  must('rows from ClickHouse are copied without the other columns', copied.rows === 5 && copied.columns.map((c) => c.name).join() === 'name' && copied.csv.trim() === Array(5).fill('"b"').join('\n'));
  must('beside the data that is open', copied.same && copied.left === 0);

  // ---------- Columns that may say who someone is ----------
  await page.send('Page.navigate', { url: app.url });
  await see('Use sample lending data');
  await page.eval(IN_PAGE);
  const file2 = join(app.out, 'people.csv');
  writeFileSync(file2, `customer_email,region,amount\n${Array.from({ length: 60 }, (_, i) => `p${i}@example.com,${['North', 'South', 'East'][i % 3]},${10 + (i * 7) % 90}`).join('\n')}\n`);
  const { root } = await page.send('DOM.getDocument'), { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [file2] });
  await until('its charts', () => page.eval(`document.querySelectorAll('section[data-tile] .mosaic-chart').length > 0`), 30_000);
  await click('Promote');
  await see('These may say who someone is');
  must('they start unticked', !(await page.eval(`[...document.querySelectorAll('dialog[open] label')].find((l) => l.innerText.startsWith('customer_email')).querySelector('input').checked`)));
  await tick('customer_email');
  await see('will be able to read every value of “customer_email”');
  await shot('8-personal');
  await inDialog('Include it');
  await inDialog('Continue');
  await see('“customer_email” may say who someone is.', 20_000);
  await inDialog('Upload and make the draft');
  await see('is a draft', 20_000);
  const last = (await cloud.rpc('owner', 'audit_log', { workspace: id, after: 0, most: 200 })).filter((e) => e.action === 'draft.create').at(-1);
  must('the log counts them, and names none', JSON.stringify(last.details).includes('"personal":1') && !JSON.stringify(last).includes('customer_email'));
  await inDialog('Stay in Explore');

  // ---------- A server for everyone ----------
  await page.send('Page.navigate', { url: app.url });
  await see('Use sample lending data');
  await page.eval(IN_PAGE);
  await click('List a ClickHouse server…');
  await page.send('Input.insertText', { text: 'Orders' });
  await clickOn(page, 'the address', `[...document.querySelectorAll('label')].find((l) => l.innerText.startsWith('Address')).querySelector('input')`);
  await page.send('Input.insertText', { text: 'https://ch.example.com:8443' });
  await click('List it');
  await see('your own sign-in');
  await shot('9-server');
  await clickOn(page, 'the server', `[...document.querySelectorAll('button')].find((b) => b.innerText.startsWith('Orders'))`);
  await until('its address to be filled in', () => page.eval(`${labelled('Server address')}?.value === 'https://ch.example.com:8443' && ${labelled('Password')}?.value === ''`));
  console.log('ok  a listed server fills in its address, and nothing about signing in');

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
