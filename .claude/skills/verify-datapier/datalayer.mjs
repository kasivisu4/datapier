// The data layer: personal columns and counted or estimated distinct values in Build, a shared measure, a data contract,
// an expiry date, and one-click refresh from a new file and from a link.
import { hands } from './people.mjs';

export async function checkDataLayer(app, driver) {
  const { page, cloud, url } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { see, must, shot, click, labelled } = hands(app, driver);
  const tool = (id, args = {}, by = 'user') => page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById(${JSON.stringify(id)}, ${JSON.stringify(args)}, ${JSON.stringify(by)})).then((r) => { if (!r.ok) throw new Error(${JSON.stringify(id)} + ': ' + r.error); return r.result ?? null; })`);
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const card = (title) => `document.querySelector('section[aria-label=${JSON.stringify(title)}]')`;
  const textOf = (expr) => page.eval(`(${expr})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  const products = () => cloud.rpc('owner', 'list_products', { workspace: ws });
  /** A file made in the page, put in a file box as if it had been chosen. */
  const choose = (box, name, make) => page.eval(`(async () => { const text = await (${make}); const d = new DataTransfer(); d.items.add(new File([text], ${JSON.stringify(name)}, { type: 'text/csv' })); const i = document.querySelector(${JSON.stringify(box)}); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const loans = (change) => `fetch('/sample/loans.csv').then((r) => r.text()).then((t) => { const [head, ...rows] = t.trim().split('\\n'); return (${change})(head, rows).join('\\n'); })`;
  const promote = async (title) => {
    const made = await page.eval(`(async () => { const { run } = await import('/src/tools/index.ts'), { offerNow } = await import('/src/app/products.ts'), { firstChoice } = await import('/src/spec/promote.ts'); const r = await run('product.promote', { title: ${JSON.stringify(title)}, ...firstChoice(offerNow()) }); if (!r.ok) throw new Error(r.error); return r.result; })()`);
    await tool('product.openDraft', { product: made.productId });
    await see('Draft of version 1 by you', 30_000);
    return made.productId;
  };
  const publish = async () => {
    await tool('product.submit');
    for (const q of (await page.eval(`import('/src/app/store.ts').then((s) => s.useApp.getState().reviewed.map((q) => q.id))`))) await tool('product.check', { kind: 'question', item: q, ok: true });
    await tool('product.publish');
    await until('the published version', () => page.eval(`!!document.querySelector('section[aria-label="Published version"]')`), 30_000);
  };

  // ---------- Personal columns and distinct values ----------
  const people = (n) => `(async () => ['customer_id,email,region,amount', ...Array.from({ length: ${n} }, (_, i) => 'C' + i + ',p' + i + '@example.com,' + ['North', 'South', 'East'][i % 3] + ',' + (i % 997))].join('\\n'))()`;
  const schema = async (n, name) => {
    await page.eval(`(async () => { const { loadDataset } = await import('/src/app/store.ts'); await loadDataset(new File([await ${people(n)}], ${JSON.stringify(name)})); })()`);
    await tool('layout.openWorkspace', { workspace: 'build' });
    await tool('layout.openPanel', { panel: 'profile' });
    await until('the columns', () => page.eval(`document.querySelectorAll('[data-pii-badge]').length >= 2`), 40_000);
    return page.eval(`[...document.querySelectorAll('main table tbody tr')].find((r) => r.innerText.includes('customer_id'))?.innerText.replace(/\\s+/g, ' ')`);
  };
  const small = await schema(1000, 'small.csv');
  must(`personal columns are marked, and a small table is counted exactly (${small})`, /PII/.test(small) && /1,000/.test(small) && !/~/.test(small));
  await shot('1-small');
  const large = await schema(120_000, 'large.csv');
  must(`a large table's count is marked as an estimate (${large})`, /~[\d,]{6,}/.test(large));
  await shot('2-large');
  await tool('layout.openPanel', { panel: 'summary' });
  must('Build says which columns may say who someone is', /customer_id/.test(await textOf(`document.querySelector('[data-pii-here]')`)));
  await shot('3-pii');

  // ---------- A draft with a shared measure, a contract and a reviewed question ----------
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'indexeddb' });
  await page.send('Page.navigate', { url });
  await until('the app', () => page.eval(`!!document.querySelector('#root > *')`));
  await page.eval(IN_PAGE);
  await page.eval(`import('/src/app/store.ts').then((s) => s.closeData())`);
  await loadSample(page);
  const product = await promote('Loan book');
  await click('Define a measure');
  await until('the dialog', () => page.eval(`!!document.querySelector('dialog[open] input')`));
  await page.send('Input.insertText', { text: 'Loans counted' });
  await inDialog('Define it');
  await until('it on the list', () => page.eval(`!!document.querySelector('[data-measure="Loans counted"]')`));
  await clickOn(page, 'Use here', labelled('Use Loans counted'));
  await until('it used here', () => page.eval(`!!document.querySelector('[data-measure="Loans counted"] [data-used]')`));
  await click('Set a contract');
  await click('Suggest one from this data');
  await inDialog('Save the contract');
  await until('the contract to be kept', () => page.eval(`document.querySelector('[data-contract="kept"]') !== null`), 20_000);
  await shot('4-contract');
  await tool('answer.show', { question: 'Which state has the most loans?', title: 'Loans by state', explanation: 'Loans counted by state.', spec: { filter: [], mark: 'bar', x: { field: 'addr_state' }, y: { measure: 'loans' } } }, 'model');
  const answer = await page.eval(`import('/src/app/store.ts').then((s) => Object.keys(s.useApp.getState().answers)[0])`);
  await tool('product.keepQuestion', { answer });
  await tool('product.saveDraft');
  await publish();
  const v1 = await cloud.rpc('owner', 'get_published', { product });
  must('version 1 keeps its own copy of the shared measure', v1.metadata.measures?.[0]?.name === 'Loans counted');
  const [first] = await page.eval(`fetch('/sample/loans.csv').then((r) => r.text()).then((t) => [t.split('\\n')[1].trim()])`);
  must('metadata holds no row of the data', !JSON.stringify(v1.metadata).includes(first) && !JSON.stringify(v1.metadata).includes(first.split(',')[0] + ','));
  must('the list says which Data Product uses the measure', await page.eval(`/Loan book/.test(document.querySelector('[data-measure="Loans counted"] [data-used-by]')?.innerText ?? '')`) || (await cloud.rpc('owner', 'list_measures', { workspace: ws }))[0].usedBy.some((u) => u.productId === product));

  // ---------- A file without a column is refused ----------
  const openDialog = async () => { await click('Refresh data…'); await until('the dialog', () => page.eval(`!!document.querySelector('dialog[open] [data-drop]')`)); };
  const fromFile = async (name, change) => { await openDialog(); await choose('dialog[open] input[type=file]', name, loans(change)); await inDialog('Refresh from the file'); };
  await fromFile('broken.csv', `(head, rows) => { const at = head.split(',').indexOf('addr_state'); return [head, ...rows].map((r) => r.split(',').filter((_, i) => i !== at).join(',')); }`);
  await until('why it is refused', async () => /This data has no .*addr_state/.test(await textOf(`document.querySelector('dialog[open]')`)), 40_000);
  must('no draft was made', !(await products())[0].draft);
  await until('the published version again', () => page.eval(`!!document.querySelector('section[aria-label="Published version"]')`), 30_000);
  await shot('5-refused');
  await inDialog('Cancel');

  // ---------- New data: a draft, checked, and compared ----------
  await fromFile('next-month.csv', `(head, rows) => [head, ...rows.slice(0, Math.floor(rows.length * 0.9))]`);
  await until('what the refresh found', () => page.eval(`!!${card('What the refresh found')}`), 90_000);
  const found = await textOf(card('What the refresh found'));
  must(`it compares the rows with version 1 (${found})`, /Version 1 Draft/.test(found) && /57,282/.test(found) && /51,553/.test(found));
  must('it ran the contract and the reviewed question', /Data contract kept/.test(found) && /All 1 reviewed question ran/.test(found) && /New data/.test(found));
  const v2 = await cloud.rpc('owner', 'get_draft', { product });
  must('the draft is version 2, with the measure and the question, and version 1 is still what readers get', v2.version === 2 && v2.metadata.measures?.length === 1 && v2.metadata.questions.length === 1 && (await cloud.rpc('owner', 'get_published', { product })).version === 1);
  await shot('6-refreshed');

  // ---------- A broken contract stops publishing ----------
  await tool('product.deleteDraft', { product });
  await until('their own dashboard', () => page.eval(`[...document.querySelectorAll('button')].some((b) => b.textContent === 'Promote')`), 30_000);
  await tool('product.open', { product });
  await until('the version', () => page.eval(`!!document.querySelector('section[aria-label="Published version"]')`), 30_000);
  await fromFile('third.csv', `(head, rows) => [head, ...rows.slice(0, 20000)]`);
  await until('what the refresh found', () => page.eval(`!!${card('What the refresh found')}`), 90_000);
  const broken = await textOf(card('What the refresh found'));
  must(`the contract break is said, and stops publishing (${broken})`, /Data contract: 1 break/.test(broken) && /keeps? version 2 from being published/.test(broken));
  must('it is under Flags', await page.eval(`!!document.querySelector('[data-flag="check error open"]')`));
  await shot('7-blocked');
  await tool('product.deleteDraft', { product });
  await until('their own dashboard', () => page.eval(`[...document.querySelectorAll('button')].some((b) => b.textContent === 'Promote')`), 30_000);

  // ---------- Expiry ----------
  await tool('product.open', { product });
  await until('the version', () => page.eval(`!!document.querySelector('section[aria-label="Published version"]')`), 30_000);
  await tool('layout.openWorkspace', { workspace: 'build' });
  await click('Set a date');
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  await tool('product.expiry', { product, on: day(3) });
  await until('out of date in Build', () => page.eval(`/out of date for readers/.test(document.querySelector('[data-expiry]')?.innerText ?? '')`));
  await tool('layout.openWorkspace', { workspace: 'brief' });
  await see('Out of date: it expired on', 20_000);
  await shot('8-expired');

  // ---------- From a link: read again ----------
  await tool('product.close');
  await page.eval(`import('/src/app/store.ts').then((s) => { s.closeData(); return s.loadLink(${JSON.stringify(new URL('sample/loans.csv', url).href)}); })`);
  await until('the charts', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4`), 60_000);
  const linked = await promote('Loans by link');
  await publish();
  await openDialog();
  await until('where it came from', async () => /sample\/loans\.csv/.test(await textOf(`document.querySelector('dialog[open] [data-source]')`)));
  await shot('9-source');
  await inDialog('Read it again');
  await until('what the refresh found', () => page.eval(`!!${card('What the refresh found')}`), 90_000);
  const again = await cloud.rpc('owner', 'get_draft', { product: linked });
  must('the link was read again into a draft of version 2', again.version === 2 && again.metadata.datasets[0].pulled.from === 'link');
  await shot('10-from-link');

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
