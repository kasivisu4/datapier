// The docs site: its pages, links, search and width; and the pictures in it, taken from the real app.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { leaveOthersAlone, startAgent } from './agents.mjs';

const settings = `document.querySelector('button[title^="Settings. "]')`, agents = `document.querySelector('nav[aria-label="Settings"] button[aria-label="AI agents"]')`;
const explore = `[...document.querySelectorAll('nav[aria-label="Workspaces"] button')].find((b) => b.textContent.includes('Explore'))`;
const label = (words) => `[...document.querySelectorAll('label')].find((l) => l.textContent.includes(${JSON.stringify(words)}))`;

/** Takes every picture the docs show, in the window size and state they need. Run after the app's look changes, then look at each one. */
export async function takePictures({ page, repo }, { until, sleep, clickOn, loadSample, openMenu, blocked }) {
  const save = async (name, clip) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    await sleep(900);
    const { data } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 88, ...(clip && { clip: { ...clip, scale: 1 } }) });
    writeFileSync(join(repo, 'docs/site/public', `${name}.webp`), Buffer.from(data, 'base64'));
    console.log(`ok  docs/site/public/${name}.webp`);
  };
  const size = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await size(1240, 860);
  await leaveOthersAlone(page, blocked);
  const claude = await startAgent(repo, 'Claude');
  try {
    await loadSample(page);
    await save('dashboard');
    await openMenu(page, 'Default rate by grade');
    await save('editor');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(400);
    await clickOn(page, 'Settings', settings);
    await clickOn(page, 'AI agents', agents);
    await clickOn(page, 'the switch', label('Let AI agents use this tab'));
    await until('the agent', () => page.eval(`document.body.innerText.includes('Connected:')`), 10_000);
    await save('agents', { x: 620, y: 0, width: 620, height: 600 });
    await clickOn(page, 'Explore', explore);
    await claude.call('chart_update', { tile: 'lent_by_state', spec: { y: { role: 'state', top: 5 } } });
    await claude.call('brief_set', { field: 'default_def', value: 'dpd60' });
    await until('the proposal', () => page.eval(`document.body.innerText.includes('CHANGES NUMBERS') || document.body.innerText.includes('changes numbers')`), 8000);
    await save('approval');
  } finally { claude.stop(); }
}

export async function checkDocs({ page, out, url }, { until, sleep, clickOn, IN_PAGE }) {
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const size = (width) => page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  const go = async (to, words) => { await page.send('Page.navigate', { url: to }); await until(words, async () => (await ev(`document.querySelector('.VPContent')?.innerText ?? ''`)).includes(words), 30_000); await ev(IN_PAGE); await sleep(300); };

  await ev(`document.querySelector('button[title^="Settings. "]').click()`); await sleep(400); await ev(`document.querySelector('nav[aria-label="Settings"] button[aria-label="Model"]').click()`);
  await until('the settings', () => ev(`[...document.querySelectorAll('a')].some((a) => a.textContent === 'Docs')`));
  const docs = await ev(`[...document.querySelectorAll('a')].find((a) => a.textContent === 'Docs').href`);
  await size(1440);
  await go(docs, 'Make your first dashboard');
  await shot('home');
  must('the front page shows its steps, each with a picture', (await ev(`document.querySelectorAll('.home .step .count').length`)) === 4 && (await ev(`document.querySelectorAll('.home .step img').length`)) === 4);
  await size(390);
  await sleep(300);
  must('the home page fits a phone', await ev('document.documentElement.scrollWidth <= innerWidth'));
  await shot('home-390');
  await size(1440);
  await go(`${docs}guide/start.html`, 'Your first dashboard');
  const pages = [...new Set(await ev(`[...document.querySelectorAll('.VPSidebar a')].map((a) => a.href)`))];
  must('the sidebar lists the guide and the tools', pages.length >= 24, pages.length);

  for (const width of [1440, 390]) {
    await size(width);
    for (const p of pages) {
      const name = p.slice(docs.length).replace(/\W+/g, '-').replace(/-html$|-$/, '') || 'home';
      await page.send('Page.navigate', { url: p });
      await until(`${name} at ${width}`, () => ev(`location.href === ${JSON.stringify(p)} && !!document.querySelector('.vp-doc h1')`), 20_000);
      await sleep(200);
      const seen = await ev(`(() => {
        const doc = document.querySelector('.vp-doc');
        return { wide: document.documentElement.scrollWidth - innerWidth, raw: /\\{\\{|\\[\\[|@guide|<Badge|&#\\d+;|@include|undefined/.test(doc.innerText), broken: [...document.images].filter((i) => i.complete && !i.naturalWidth).map((i) => i.src),
          lost: [...doc.querySelectorAll('a[href*="#"]')].filter((a) => a.pathname === location.pathname && a.hash && !document.getElementById(decodeURIComponent(a.hash.slice(1)))).map((a) => a.hash) };
      })()`);
      if (seen.wide > 0 || seen.raw || seen.broken.length || seen.lost.length) throw new Error(`${name} at ${width}: ${JSON.stringify(seen)}`);
      await shot(`${name}-${width}`);
    }
    console.log(`ok  all ${pages.length} pages show, fit a window ${width} wide, and have their pictures`);
  }

  await size(1440);
  await go(`${docs}tools/`, 'AI tools');
  await clickOn(page, 'chart.annotate', `[...document.querySelectorAll('.vp-doc a')].find((a) => a.textContent === 'chart.annotate')`);
  await until('its section', () => ev(`location.hash === '#chart-annotate' && !!document.getElementById('chart-annotate')`), 8000);
  console.log('ok  a tool in the list opens its own section');

  await clickOn(page, 'search', `document.querySelector('.VPNavBarSearch button')`);
  await until('the search box', () => ev(`!!document.querySelector('.VPLocalSearchBox input')`), 15_000);
  await ev(`document.querySelector('.VPLocalSearchBox input').focus()`);
  await page.send('Input.insertText', { text: 'brief.set' });
  await until('a tool in the results', () => ev(`[...document.querySelectorAll('.VPLocalSearchBox .result')].some((r) => r.textContent.includes('brief.set'))`), 10_000);
  await shot('search');
  console.log('ok  search finds a tool');

  await go(`${docs}guide/agents.html`, 'Connect Claude');
  const file = await ev(`fetch(document.querySelector('a[download]').href).then((r) => r.text())`);
  must('the server file to download has the tools in it', file.includes('const BUILT_IN = {') && !file.includes('BUILT_IN = null'));
  await clickOn(page, 'Open the app', `document.querySelector('.VPNavBar .open-app')`);
  await until('the app', () => ev(`document.body.innerText.includes('Use sample lending data')`), 20_000);
  console.log('ok  Open the app leads back to the app');
  const errors = page.errors.filter((e) => !/Cleared|favicon/.test(e));
  if (errors.length) throw new Error(`console error: ${errors[0].slice(0, 300)}`);
}
