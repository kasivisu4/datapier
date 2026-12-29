// Threads, chart cards, @mentions, the bell and who is here: an executive asks an engineer about a chart, the engineer's
// bell shows it without a reload and the card opens the same version and filters, and a Viewer can't see a draft's card.
import { hands } from './people.mjs';

export async function checkDiscussion(app, driver) {
  const { page, cloud } = app, { until, clickOn, loadSample, sleep, IN_PAGE } = driver;
  const { see, must, shot, click, labelled, otherComputer, signIn } = hands(app, driver);
  const tool = (id, args = {}) => page.eval(`import('/src/tools/index.ts').then(({ run }) => run(${JSON.stringify(id)}, ${JSON.stringify(args)})).then((r) => { if (!r.ok) throw new Error(${JSON.stringify(id)} + ': ' + r.error); return r.result; })`);
  const exists = (sel) => page.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
  const text = (sel) => page.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  const bell = () => page.eval(`Number(document.querySelector('[data-unread]')?.innerText ?? 0)`);
  const dark = (on) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
  const both = async (name) => { await shot(name); await dark(true); await sleep(400); await shot(`${name}-dark`); await dark(false); await sleep(200); };
  const write = async (box, words) => { await clickOn(page, box, labelled(box)); await page.send('Input.insertText', { text: words }); };
  const attach = (title) => page.eval(`(() => { const s = document.querySelector('[data-discussion] select[aria-label="Attach a chart"]'), o = [...s.options].find((x) => x.text.startsWith(${JSON.stringify(title)})); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const send = () => clickOn(page, 'Comment or Reply', `[...document.querySelectorAll('[data-discussion] form button[type=submit]')].find((b) => !b.disabled)`);
  const chartButton = (title) => clickOn(page, `Discuss ${title}`, `window.__card(${JSON.stringify(title)}).querySelector('[aria-label="Discuss this chart"]')`);
  const drawn = () => until('the card to be drawn', () => exists('[data-card] figcaption ~ div svg'), 25_000);
  const openProduct = async (who) => {
    await otherComputer();
    await signIn(who);
    await until('the product offered', () => page.eval(`[...document.querySelectorAll('main button')].some((b) => b.innerText.startsWith('Loan book'))`), 20_000);
    await page.eval(IN_PAGE);
    await clickOn(page, 'the dashboard', `[...document.querySelectorAll('main button')].find((b) => b.innerText.startsWith('Loan book'))`);
    await until('the charts', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4`), 25_000);
  };

  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id;
  for (const [who, role] of [['vera', 'viewer'], ['erik', 'engineer']]) {
    await cloud.account(who);
    await cloud.act('owner', 'invite', { workspace: ws, address: `${who}@example.com`, new_role: role });
    await cloud.act(who, 'join_workspace', { invitation: (await cloud.rpc(who, 'my_invites'))[0].id });
  }
  const id = async (who) => (await cloud.account(who)).who.userId;

  // ---------- A published product ----------
  await loadSample(page);
  must('work that was never promoted has no thread', !(await exists('[aria-label="Discuss"]')) && !(await exists('[aria-label="Discuss this chart"]')));
  await page.eval(IN_PAGE);
  const product = (await page.eval(`(async () => { const { run } = await import('/src/tools/index.ts'), { offerNow } = await import('/src/app/products.ts'), { firstChoice } = await import('/src/spec/promote.ts'); const r = await run('product.promote', { title: 'Loan book', ...firstChoice(offerNow()) }); if (!r.ok) throw new Error(r.error); await run('product.openDraft', { product: r.result.productId }); return r.result; })()`)).productId;
  await see('Draft of version 1 by you', 25_000);
  await tool('product.submit', {});
  await tool('product.publish');
  await until('version 1', () => page.eval(`document.querySelector('[data-verified-by]')?.innerText.includes('Version 1')`), 25_000);

  // ---------- An executive asks an engineer ----------
  cloud.realtime.there(/:(online|presence):/, { userId: await id('erik'), name: 'Erik' });
  await openProduct('vera');
  await until('who is viewing', () => page.eval(`/Erik/.test(document.querySelector('[data-viewing]')?.getAttribute('aria-label') ?? '')`), 20_000);
  console.log('ok  the header says who else is viewing');
  await tool('filter.set', { on: 'dashboard', column: 'grade', drop: ['E'] });
  await chartButton('Default rate by grade');
  await until('the drawer', () => exists('[data-discussion]'));
  const box = 'New thread about “Default rate by grade”';
  await write(box, 'Why is this so high? @Er');
  await until('Erik offered', () => exists('[aria-label="Mention someone"]'));
  await both('1-mention');
  await clickOn(page, 'Erik', `[...document.querySelectorAll('[aria-label="Mention someone"] button')].find((b) => b.innerText.includes('Erik'))`);
  await attach('Default rate by grade');
  await send();
  await until('the comment, saved', () => page.eval(`!!document.querySelector('[data-comment] [data-mention]') && !document.querySelector('[data-unsent]')`), 15_000);
  await drawn();
  const stamped = await text('[data-card]');
  must(`the card says its product, version and filters (${stamped.slice(0, 90)})`, /Loan book · v1/.test(stamped) && /grade/i.test(stamped));
  must('a filtered view is not called verified', (await text('[data-card] [data-trust-stamp]')) === 'Draft');
  const cards = (await cloud.db.query('select card from public.comment_cards')).rows;
  must('the card holds settings and filters, never rows', cards.length === 1 && !/"rows"|56371|56,371/.test(JSON.stringify(cards)));
  await until('the chart to say it has a comment', () => exists('[data-chart-threads]'));
  await both('2-card');
  must('commenting verified nothing', (await cloud.rpc('owner', 'get_review', { product, version: 1 })).signOff.selfVerified === true);

  // ---------- The engineer ----------
  await openProduct('erik');
  await until('the unread count', async () => (await bell()) >= 1, 15_000);
  const before = await bell();
  console.log(`ok  the engineer's bell shows ${before}`);
  await tool('filter.clear', { on: 'all' });
  await clickOn(page, 'the bell', `document.querySelector('[aria-label^="Notifications"]')`);
  await until('the mention', () => exists('[data-notice="mention"]'));
  await both('3-bell');
  await clickOn(page, 'the mention', `document.querySelector('[data-notice="mention"] button')`);
  await until('the thread', () => exists('[data-discussion] [data-thread] [data-card]'), 20_000);
  await until('it to be read', async () => (await bell()) === before - 1, 10_000);
  await drawn();
  await click('Open v1 with these filters');
  await until('the same filters', () => page.eval(`import('/src/app/store.ts').then(({ useApp }) => { const s = useApp.getState(); return s.product.at.version === 1 && JSON.stringify(s.history.present.layout.filters ?? []).includes('"grade"'); })`), 15_000);
  console.log('ok  the card opens the same version and filters');
  await shot('4-opened');

  // Arrives by itself: well inside the 30 seconds of the fallback that looks again.
  const [thread] = await cloud.rpc('vera', 'list_threads', { product });
  const unread = await bell();
  await cloud.act('vera', 'add_comment', { product, version: 1, body: '@Erik one more thing', mentions: [await id('erik')], thread: thread.id });
  await until('the bell, without a reload', async () => (await bell()) === unread + 1, 8_000);
  console.log('ok  a new mention reaches the bell without a reload');
  await until('the reply in the open thread', () => page.eval(`document.querySelector('[data-discussion]').innerText.includes('one more thing')`), 8_000);
  await clickOn(page, 'Reply', `[...document.querySelectorAll('[data-thread] button')].find((b) => b.textContent === 'Reply')`);
  await write('Reply', 'Grade E is left out of it.');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until('the reply, saved', () => page.eval(`document.querySelectorAll('[data-comment]').length === 3 && !document.querySelector('[data-unsent]')`), 15_000);
  must('the asker is told of the reply', (await cloud.rpc('vera', 'list_notifications', { workspace: ws })).items.some((n) => n.kind === 'reply'));

  // ---------- A draft ----------
  await otherComputer();
  await signIn('owner');
  await see('From your workspace', 20_000);
  await page.eval(IN_PAGE);
  await tool('product.open', { product });
  await click('Edit in a new version');
  await see('Draft of version 2 by you', 25_000);
  await tool('discussion.open', {});
  await until('the thread in Build', () => exists('[data-discussion] [data-thread]'), 20_000);
  console.log('ok  the same thread shows in Build');
  await clickOn(page, 'Explore', labelled('Explore'));
  await page.eval(IN_PAGE);
  await until('the charts', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4`), 25_000);
  await until('the threads in Explore', () => exists('[data-discussion] [data-thread]'), 20_000);
  await clickOn(page, 'Reply', `[...document.querySelectorAll('[data-thread] button')].find((b) => b.textContent === 'Reply')`);
  await write('Reply', 'Here it is in the draft.');
  await page.eval(`(() => { const s = document.querySelector('[data-thread] form select'), o = [...s.options].find((x) => x.text.startsWith('Default rate by grade')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await clickOn(page, 'Reply', `document.querySelector('[data-thread] form button[type=submit]')`);
  await until('the draft card to be drawn', () => exists('[data-card="draft"] figcaption ~ div svg'), 25_000);
  console.log('ok  a card of a draft draws from the draft, for who can open it');
  await write('New thread', 'Is this right, @Vera ?');
  await until('a warning that Vera cannot see it', () => page.eval(`/Vera can.t open this draft/.test(document.querySelector('[data-discussion]').innerText)`));
  await attach('Default rate by grade');
  await send();
  await until('the draft thread', () => exists('[data-draft-thread]'), 15_000);
  await shot('5-draft-thread');

  // ---------- What the Viewer gets ----------
  await openProduct('vera');
  await tool('discussion.open', {});
  await until('the published thread', () => exists('[data-thread]'), 20_000);
  await drawn();
  must('a Viewer sees no thread of the draft', await page.eval(`document.querySelectorAll('[data-thread]').length === 1 && !document.querySelector('[data-discussion]').innerText.includes('Is this right')`));
  must('and of its card only that there is one', /A draft was attached/.test(await text('[data-card="draft"]')));
  await shot('6-viewer');
  must('nor are they told about it', !(await cloud.rpc('vera', 'list_notifications', { workspace: ws })).items.some((n) => n.text?.includes('Is this right')));
  must('a published version is announced to them', (await cloud.rpc('vera', 'list_notifications', { workspace: ws })).items.some((n) => n.kind === 'published') || (await cloud.rpc('erik', 'list_notifications', { workspace: ws })).items.some((n) => n.kind === 'published'));
  await page.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  await shot('7-narrow');

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
