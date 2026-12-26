// Accounts and workspaces, as people use them: signing in, saved work here and on another computer, inviting, roles.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** What a person does on screen, and what they see. */
export function hands({ page, out, url, cloud }, { until, clickOn, button, IN_PAGE }) {
  const says = (t) => page.eval(`document.body.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(t)})`);
  const see = async (t, ms = 10_000) => { await until(`"${t}" on screen`, () => says(t), ms); console.log(`ok  sees "${t}"`); };
  const must = (what, ok) => { if (!ok) throw new Error(`Not true: ${what}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const click = (words) => clickOn(page, `"${words}"`, button(words));
  const labelled = (label) => `document.querySelector('[aria-label=${JSON.stringify(label)}]')`;
  const type = async (box, text) => { await clickOn(page, box, labelled(box)); await page.send('Input.insertText', { text }); };
  /** A reload keeps what the browser holds; the driver's own visits empty it. */
  const fresh = async () => { await page.eval(`window.__old = true; location.reload()`); await until('the page', () => page.eval(`!window.__old && !!document.querySelector('#root > *')`)); await page.eval(IN_PAGE); };
  const pick = (label, value) => page.eval(`(() => { const s = ${labelled(label)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const account = () => clickOn(page, 'the account line', `document.querySelector('aside button[aria-label*=". "][aria-expanded]:not([title^="Settings"])')`);
  /** Another computer: nothing this browser kept is there. */
  const otherComputer = async () => { await page.send('Page.navigate', { url: 'about:blank' }); await page.send('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' }); };
  const signIn = async (who) => { cloud.state.next = who; await page.send('Page.navigate', { url }); await see('Continue with GitHub'); await page.eval(IN_PAGE); await click('Continue with GitHub'); };
  return { says, see, must, shot, click, labelled, type, fresh, pick, account, otherComputer, signIn };
}

export async function checkPeople(app, driver) {
  const { page, cloud } = app, { until, clickOn, loadSample, IN_PAGE } = driver;
  const { says, see, must, shot, click, labelled, type, fresh, account, otherComputer, signIn } = hands(app, driver);
  const title = `document.querySelector('[data-tile]') && [...document.querySelectorAll('section[data-tile] h3')].map((h) => h.textContent).join('|')`;
  const workOf = async (who) => { const { id } = (await cloud.rpc(who, 'list_workspaces'))[0]; return cloud.rpc(who, 'get_work', { workspace: id }); };

  // ---------- The first time ----------
  must('nothing of the app shows before signing in', !(await says('Your data stays only')) && !(await page.eval(`!!document.querySelector('nav[aria-label="Workspaces"]')`)));
  must('only the ways in that are switched on are offered', !(await says('Continue with Google')));
  await shot('1-sign-in');
  await page.eval(IN_PAGE);
  await click('Continue with GitHub');
  await see('Name your workspace');
  await shot('2-name');
  await click('Create workspace');
  await see('Use sample lending data');
  await see("Owner's team");
  await loadSample(page);
  await shot('3-dashboard');

  // ---------- Saved work ----------
  await clickOn(page, 'Settings', `document.querySelector('button[title^="Settings. "]')`);
  await clickOn(page, 'the Workspace section', `document.querySelector('nav[aria-label="Settings"] button[aria-label="Workspace"]')`);
  await see('The only Owner');
  await click('Done');
  await clickOn(page, 'Default rate by grade', `window.__card('Default rate by grade').querySelector('[aria-label="Tile options"]')`);
  await clickOn(page, 'the Mark tab', `[...document.querySelectorAll('aside[data-for] [role=tab]')].find((t) => t.textContent.startsWith('Mark'))`);
  await clickOn(page, 'Dots', `[...window.__row('Default rate by grade', 'Chart').querySelectorAll('button')].find((b) => b.textContent === 'Dots')`);
  await until('the account to have the change', async () => JSON.stringify((await workOf('owner'))?.metadata.layout ?? '').includes('"point"'), 20_000);
  const saves = cloud.requests.filter((r) => r.path.endsWith('save_work'));
  must('changes made one after another are saved together', saves.length <= 2);
  must('the data was never sent', !cloud.requests.some((r) => r.path.startsWith('/storage/')) && cloud.snapshots.size === 0);
  const sent = saves.map((r) => r.sent).join();
  for (const word of ['56371', '56,371', '"rows":[', 'evidence', 'impact', 'distinct', 'nullPct', 'SELECT']) must(`what was saved has no ${word}`, !sent.includes(word));
  await fresh();
  await until('the dashboard to come back', () => page.eval(`!!window.__card?.('Default rate by grade')?.querySelector('.mosaic-chart circle')`), 20_000);
  console.log('ok  the work comes back after a reload');

  // ---------- Another computer ----------
  await otherComputer();
  await signIn('owner');
  await see('Pick up where you left off', 15_000);
  await see('loans.csv again and your dashboard comes back');
  await shot('4-another-computer');
  await page.eval(IN_PAGE);
  await loadSample(page);
  await until('the chart as it was changed', () => page.eval(`!!window.__card('Default rate by grade').querySelector('.mosaic-chart circle')`), 20_000);
  console.log('ok  on another computer, the same file brings the dashboard back');

  // ---------- People ----------
  await account();
  await shot('5-account-menu');
  await click('People and roles');
  await see('The only Owner');
  await type('Email address to invite', 'vera@example.com');
  await click('Invite');
  await see('vera@example.com can join now.');
  await shot('6-people');
  must('nobody else is told who is invited', (await cloud.rpc('someone', 'my_invites')).length === 0);

  await otherComputer();
  await signIn('vera');
  await see('You are invited');
  await see("Owner's team");
  await shot('7-invited');
  await click('Join');
  await see('Use sample lending data');
  must('a Viewer has no Build', !(await page.eval(`!!${labelled('Build')}`)) && await page.eval(`!!${labelled('Brief')}`));
  must('and sees nobody else\'s work', !(await says('Pick up where you left off')));
  await loadSample(page);
  await account();
  await click('About this workspace');
  await see('Reads what is published');
  must('and can\'t manage people', !(await page.eval(`!!${labelled('Email address to invite')}`)));
  await shot('8-viewer');

  // The Owner makes Vera an Engineer, then removes them.
  const ws = (await cloud.rpc('owner', 'list_workspaces'))[0].id, vera = (await cloud.account('vera')).who.userId;
  await cloud.act('owner', 'set_role', { workspace: ws, person: vera, new_role: 'engineer' });
  await fresh();
  await until('Build in the menu', () => page.eval(`!!${labelled('Build')}`));
  console.log('ok  a new role counts at the next visit');
  await cloud.act('owner', 'remove_member', { workspace: ws, person: vera });
  await fresh();
  await see('Name your workspace', 15_000);
  must('someone removed sees nothing of the workspace', !(await says("Owner's team")));
  await shot('9-removed');

  // ---------- Without a connection, and the end ----------
  await page.eval(`localStorage.clear()`);
  await page.eval(await cloud.signedIn('owner'));
  await fresh();
  await see('Use sample lending data');
  cloud.state.down = true;
  await fresh();
  await see("Owner's team");
  await page.eval(IN_PAGE);
  await loadSample(page);
  console.log('ok  someone who was in before works without a connection');
  cloud.state.down = false;
  await account();
  await click('Sign out');
  await see('Continue with GitHub');
  must('nothing of the work is left on screen', !(await page.eval(title)));
  const bad = page.errors.filter((e) => !/favicon|Failed to fetch|ERR_/.test(e));
  if (bad.length) throw new Error(`Console errors: ${bad.join(' | ').slice(0, 600)}`);
}
