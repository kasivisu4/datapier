// The demo: from the sign-in screen to a published dashboard without an account, and not one request to the project.
import { hands } from './people.mjs';

export async function checkDemo(app, driver) {
  const { page, cloud, dark } = app, { until, clickOn, IN_PAGE } = driver;
  const { says, see, must, shot, click } = hands(app, driver);
  const inDialog = (words) => clickOn(page, `"${words}" in the dialog`, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled)`);
  const ready = async () => { await until('the sample dashboard', () => page.eval(`document.querySelectorAll('.mosaic-chart svg:not(.sketch)').length >= 4 && !document.querySelector('.sketch')`), 30_000); await page.eval(IN_PAGE); };
  const asked = () => cloud.requests.length;
  if (dark) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

  await page.eval(IN_PAGE);
  await see('Try the demo');
  // The theme changes with a fade.
  await driver.sleep(600);
  await shot('1-sign-in');
  // Work kept in this browser from before there were accounts belongs to whoever signs in first, not to the demo.
  await page.eval(`new Promise((ok) => { const r = indexedDB.open('datapier', 1); r.onupgradeneeded = () => r.result.createObjectStore('work'); r.onsuccess = () => { const t = r.result.transaction('work', 'readwrite'); t.objectStore('work').put({ v: 1, mark: 'someone else' }, 'doc'); t.oncomplete = () => { r.result.close(); ok(); }; }; })`);
  const kept = () => page.eval(`new Promise((ok) => { const r = indexedDB.open('datapier', 1); r.onsuccess = () => { const q = r.result.transaction('work').objectStore('work').getAllKeys(); q.onsuccess = () => { r.result.close(); ok(q.result.join()); }; }; })`);

  const before = asked();
  await click('Try the demo');
  await ready();
  await see('Nothing here is kept');
  must('it is in a workspace called Demo', await page.eval(`!!document.querySelector('button[aria-label="Demo. You, Owner"]')`));
  must('no link can be shared from it', !(await page.eval(`!!document.querySelector('button[aria-label="Share"]')`)));
  await shot('2-demo');

  await click('Promote');
  await inDialog('Continue');
  await see('This is the demo, so nothing is uploaded', 20_000);
  await inDialog('Make the draft');
  await see('is a draft', 20_000);
  await inDialog('Open the draft in Build');
  await see('Draft of version 1 by you', 20_000);
  await click('Submit for review…');
  await see('so nothing is uploaded');
  await until('the review to be made', () => page.eval(`document.querySelectorAll('dialog[open] [data-preflight]').length === 5`), 20_000);
  await inDialog('Submit for review');
  await click('Approve & Publish…');
  await inDialog('Approve & Publish');
  await until('the published version', () => page.eval(`!!document.querySelector('[data-verified-by]')`), 25_000);
  must('it has no link to copy: nobody else could open it', !(await says('Copy link')));
  await shot('3-published');
  await click('Close');
  await ready();
  must('closing it brings the dashboard back', !(await says('Verified by You')));

  // Their own data is open again, unverified. Brief is for what was published from it.
  await clickOn(page, 'Brief', `document.querySelector('nav[aria-label="Workspaces"] button[aria-label="Brief"]')`);
  await until('the published version in Brief', () => page.eval(`!!document.querySelector('[data-verified-by]')`), 25_000);
  await see('Version 1');
  await shot('3b-brief');
  await click('Close');
  await ready();

  // Leaving loses it, so it is asked about: from the menu, and from the settings.
  await click('Sign in');
  await see('Leave the demo?');
  await shot('4-leave');
  await inDialog('Stay');
  must('staying keeps it', await says('Nothing here is kept') && !(await page.eval(`!!document.querySelector('dialog[open]')`)));
  await page.eval(`import('/src/tools/index.ts').then(({ runById }) => runById('layout.openSettings', { section: 'workspace' }, 'user'))`);
  await clickOn(page, 'Sign in, in the settings', `document.querySelector('main button:not([aria-label]):is(button)') && [...document.querySelectorAll('main button')].find((b) => b.textContent === 'Sign in')`);
  await see('Leave the demo?');
  await inDialog('Stay');

  await page.eval('location.reload()');
  await until('the page to go', () => page.eval(`!document.querySelector('.mosaic-chart svg')`));
  await ready();
  must('a reload is a new demo, with nothing published', await says('None yet'));
  must('nothing of it is on the disk, and the work that was there still is', await kept() === 'doc');
  must(`not one request went to the project (${asked() - before})`, asked() === before);

  // Someone sent a link needs an account, also in this tab.
  await page.eval(`location.hash = 'share=00000000-0000-4000-8000-000000000001'; location.reload()`);
  await see('A dashboard was shared with you', 20_000);
  await see('Continue with GitHub');
  must('the demo isn\'t offered to someone sent a link', !(await says('Try the demo')));

  await page.eval(`location.hash = ''; location.reload()`);
  await see('Try the demo', 20_000);
  await page.eval(IN_PAGE);
  await click('Try the demo');
  await ready();
  // Nothing was done in this one, and it is asked all the same.
  await click('Sign in');
  await see('Leave the demo?');
  must('nothing ends before it is answered', await page.eval(`sessionStorage.getItem('datapier.demo') === 'on'`) && await says('Nothing here is kept'));
  await shot('5-leave-untouched');
  await inDialog('Leave demo');
  await see('Continue with GitHub', 20_000);
  must('signing in leaves the demo', !(await says('Nothing here is kept')) && await page.eval(`sessionStorage.getItem('datapier.demo') === null`));

  // Supabase drops our own mark from the way back when only the plain address is allowed.
  cloud.state.plainReturn = true;
  await page.eval(IN_PAGE);
  await click('Continue with GitHub');
  await see('Name your workspace', 20_000);

  const bad = page.errors.filter((e) => !/favicon/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
