// Hugging Face datasets, opened from their page: the examples on the start page, picking a part, loading only the
// first rows, what is refused, and an agent opening a part over MCP. This talks to the real Hugging Face, so it
// needs the internet. `drive` holds drive.mjs's own helpers.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { leaveOthersAlone, startAgent } from './agents.mjs';

const CENSUS = 'https://huggingface.co/datasets/scikit-learn/adult-census-income';
const HOUSING = 'https://huggingface.co/datasets/gvlassis/california_housing';
const COMPLAINTS = 'https://huggingface.co/datasets/Mouwiya/cfpb-consumer-complaints';
/** Rows each has, as Hugging Face's dataset API says. */
const ROWS = { census: 32_561, housingTest: 2_000, complaints: 16_558_052 };

export async function checkDatasets({ page, out, url, repo }, drive) {
  const { until, clickOn, button, sleep, IN_PAGE, blocked } = drive;
  const ev = page.eval;
  const must = (what, ok, saw) => { if (!ok) throw new Error(`Not true: ${what}${saw === undefined ? '' : `. Saw ${JSON.stringify(saw)}`}`); console.log(`ok  ${what}`); };
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const body = () => ev(`document.body.innerText.replace(/\\s+/g, ' ')`);
  const n = (x) => x.toLocaleString('en-US');
  const fresh = async () => {
    await page.send('Page.navigate', { url });
    await until('the start page', async () => (await body()).includes('Use sample lending data'));
    await ev(IN_PAGE);
  };
  const typeLink = async (link) => {
    await page.eval(`{ if (!document.querySelector('[aria-label="Link to a data file"]')) document.querySelector('section[aria-label="Link"] > button').click(); }`);
    await until('the link box', () => page.eval(`!!document.querySelector('[aria-label="Link to a data file"]')`));
    await clickOn(page, 'the link box', `document.querySelector('[aria-label="Link to a data file"]')`);
    await ev(`document.activeElement.select()`);
    await page.send('Input.insertText', { text: link });
    await clickOn(page, '"Open link"', button('Open link'));
  };
  const ready = (what, ms = 60_000) => until(what, async () => (await ev(`!!document.querySelector('nav[aria-label="Workspaces"]') && !!document.querySelector('.mosaic-chart svg')`)), ms);
  /** What the Schema panel's title says about the rows: "32,561 rows" or "first 50,000 of 16,558,052 rows". */
  const rowsSaid = async () => {
    await clickOn(page, 'the Build workspace', `document.querySelector('nav[aria-label="Workspaces"] [aria-label="Build"]')`);
    await clickOn(page, 'the Schema panel', button('Schema'));
    const said = await until('the profile', async () => / ((?:first )?[\d,]+(?: of [\d,]+)? rows), \d+ columns/.exec(await body())?.[1]);
    await clickOn(page, 'the Explore workspace', `document.querySelector('nav[aria-label="Workspaces"] [aria-label="Explore"]')`);
    return said;
  };
  const error = () => ev(`document.querySelector('p[role=alert]')?.innerText ?? null`);

  await leaveOthersAlone(page, blocked);
  await fresh();

  // One click on a small example: no questions, every row.
  const t0 = Date.now();
  await page.eval(`document.querySelector('section[aria-label="Link"] > button').click()`);
  await until('the examples', () => page.eval(`document.body.innerText.includes('Census income')`));
  await clickOn(page, 'the Census income example', button('Census income'));
  await ready('the census dashboard');
  let text = await body();
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  let rows = await rowsSaid();
  must(`the census example opens in one click with all ${n(ROWS.census)} rows (${seconds} s)`, rows === `${n(ROWS.census)} rows`, rows);
  must('and says nothing about only some rows', !text.includes('First '));
  must('it is named after the dataset and its part', await ev(`!!document.querySelector('[title="scikit-learn/adult-census-income (default/train)"]')`));
  await sleep(1500);
  await shot('census');

  // Several parts: the picker, with the training part chosen first.
  await fresh();
  await typeLink(HOUSING);
  await until('the picker', async () => (await body()).includes('It has 3 parts'));
  text = await body();
  must('a dataset with several parts asks which one', ['default/train', 'default/validation', 'default/test'].every((p) => text.includes(p)), text.slice(0, 600));
  must('the training part is picked first', await ev(`[...document.querySelectorAll('input[name=dataset-part]')].find((r) => r.checked)?.parentElement.textContent.includes('default/train')`));
  must('each part says its rows and size', text.includes('16,640 rows ·') && text.includes('2,000 rows ·'));
  await shot('picker');
  await clickOn(page, 'the test part', `[...document.querySelectorAll('input[name=dataset-part]')].find((r) => r.parentElement.textContent.includes('default/test'))`);
  await clickOn(page, 'Open', button('Open'));
  await ready('the housing dashboard');
  text = await body();
  rows = await rowsSaid();
  must(`the chosen part opens: ${n(ROWS.housingTest)} rows`, rows === `${n(ROWS.housingTest)} rows` && await ev(`!!document.querySelector('[title$="(default/test)"]')`), [rows, text.slice(0, 200)]);

  // Far more rows than a tab holds: only the first ones, and the dashboard says so.
  await fresh();
  await typeLink(COMPLAINTS);
  await until('the picker', async () => (await body()).includes('Load at most'));
  must('a single large part still asks how many rows', (await body()).includes(`${n(ROWS.complaints)} rows`));
  await clickOn(page, 'the row box', `document.querySelector('[aria-label="Most rows to load"]')`);
  await ev(`document.activeElement.select()`);
  await page.send('Input.insertText', { text: 'lots' });
  must('a row count that is no number is refused', await ev(`${button('Open')}.disabled`));
  await ev(`document.activeElement.select()`);
  await page.send('Input.insertText', { text: '50,000' });
  await sleep(200);
  await shot('row-cap');
  const t1 = Date.now();
  await clickOn(page, 'Open', button('Open'));
  await ready('the complaints dashboard', 120_000);
  text = await body();
  const took = ((Date.now() - t1) / 1000).toFixed(1);
  rows = await rowsSaid();
  must(`only the first 50,000 of ${n(ROWS.complaints)} rows load (${took} s)`, rows === `first 50,000 of ${n(ROWS.complaints)} rows`, rows);
  must('the header says so', text.includes(`First 50,000 of ${n(ROWS.complaints)} rows`));
  await sleep(2000);
  await shot('complaints');

  // What is refused, in words.
  await fresh();
  await typeLink('https://huggingface.co/datasets/bigcode/the-stack');
  await until('the problem', async () => !!(await error()));
  must('a gated dataset is refused in words', (await error()).includes('There is no public dataset called "bigcode/the-stack"'), await error());
  must('the link stays to be corrected', (await ev(`document.querySelector('[aria-label="Link to a data file"]').value`)) === 'https://huggingface.co/datasets/bigcode/the-stack');

  // An agent: a part by name, and one the dataset doesn't have.
  await clickOn(page, 'Settings', `document.querySelector('button[title^="Settings. "]')`); await clickOn(page, 'AI agents', `document.querySelector('nav[aria-label="Settings"] button[aria-label="AI agents"]')`);
  const agent = await startAgent(repo, 'Dataset Agent');
  try {
    await clickOn(page, 'the agents switch', `[...document.querySelectorAll('label')].find((l) => l.textContent.includes('Let AI agents use this tab'))`);
    await until('the agent', async () => (await body()).includes('Dataset Agent'), 10_000);
    await clickOn(page, 'Explore', `[...document.querySelectorAll('nav[aria-label="Workspaces"] button')].find((b) => b.textContent.includes('Explore'))`);
    const wrong = await agent.call('data_open', { link: HOUSING, part: 'default/holdout' });
    must('an agent asking for a part that is not there is told which there are', !wrong.ok && wrong.text.includes('Its parts are default/train, default/test, default/validation'), wrong.text);
    // Still on the start page (a reload would turn agents off), so it opens at once.
    const opened = await agent.call('data_open', { link: HOUSING, part: 'default/validation' });
    must('an agent opens the part it names, without the picker', opened.ok && opened.text.includes('gvlassis/california_housing (default/validation)'), opened.text.slice(0, 300));
    await ready('the dashboard the agent opened');
    must('2,000 rows of it', (await rowsSaid()) === '2,000 rows');
    const notPart = await agent.call('data_open', { link: CENSUS.replace('huggingface.co/datasets', 'huggingface.co/datasets') + '/resolve/main/adult.csv', part: 'default/train' });
    must('"part" on a single file is refused', !notPart.ok && notPart.text.includes('only for a Hugging Face dataset page'), notPart.text);
    await shot('agent');
  } finally {
    agent.stop();
  }
}
