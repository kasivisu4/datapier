// How long cross-filtering takes on the real dashboard, with 1 and 10 million rows. The rows are the synthetic sample's,
// repeated with their amounts and rates varied, so every chart, Check and headline number works as it does on the sample.
// A time runs from the mouse event, in the page, to the last change it made: to the other charts, and to anything.
import { writeFileSync } from 'node:fs';
import { cpus, totalmem, release } from 'node:os';
import { join } from 'node:path';

const QUIET = 1500;

/** In the page: note when a gesture starts and when the last change after it happened. */
const WATCH = `(async () => {
  const { useLog } = await import('/src/app/log.ts');
  const b = window.__bench = { t0: null, chart: null, all: null, from: 0, own: null };
  for (const type of ['pointermove', 'pointerdown', 'mousedown']) addEventListener(type, () => { if (b.armed && b.t0 === null) b.t0 = performance.now(); }, true);
  new MutationObserver((changes) => {
    if (b.t0 === null) return;
    const now = performance.now();
    for (const { target } of changes) {
      const el = target.nodeType === 1 ? target : target.parentElement;
      // The chart under the mouse only shows its own selection and tooltip.
      if (el?.closest('section') === b.own && b.own) continue;
      b.all = now;
      if (el?.closest('.mosaic-chart')) b.chart = now;
    }
  }).observe(document.querySelector('main'), { subtree: true, childList: true, attributes: true, characterData: true });
  b.arm = (title) => {
    b.own = title ? window.__card(title) : null;
    b.from = useLog.getState().entries.at(-1)?.id ?? 0;
    Object.assign(b, { armed: true, t0: null, chart: null, all: null, quiet: performance.now() });
  };
  b.state = () => {
    const asked = useLog.getState().entries.filter((e) => e.id > b.from && (e.kind === 'sql' || e.kind === 'chart'));
    const pending = asked.filter((e) => e.status === 'pending').length;
    const key = asked.length + ':' + pending + ':' + b.all;
    if (key !== b.key) { b.key = key; b.quiet = performance.now(); }
    return {
      done: b.t0 !== null && !pending && performance.now() - b.quiet > ${QUIET},
      charts: b.chart === null ? null : b.chart - b.t0, all: b.all === null ? null : b.all - b.t0,
      queries: asked.length, errors: asked.filter((e) => e.status === 'error').map((e) => e.error),
      slowest: asked.reduce((m, e) => Math.max(m, e.ms ?? 0), 0),
      preagg: asked.filter((e) => /preagg/i.test(e.title)).length,
    };
  };
})()`;

/** Every log entry is answered and nothing has asked for anything for a while. */
const IDLE = `(async () => {
  const { useLog } = await import('/src/app/log.ts');
  const { useApp } = await import('/src/app/store.ts');
  const all = useLog.getState().entries;
  const key = String(all.at(-1)?.id) + all.filter((e) => e.status === 'pending').length;
  if (key !== window.__idleKey) { window.__idleKey = key; window.__idleAt = performance.now(); }
  return !useApp.getState().measuring && !all.some((e) => e.status === 'pending') && !document.querySelector('.sketch') && performance.now() - window.__idleAt > 3000;
})()`;

/** Replace the sample's rows with `n` of them, the same every time. */
const grow = (n) => `(async () => {
  const { exec, query, getDB } = await import('/src/engine/duckdb.ts');
  const { refresh } = await import('/src/app/store.ts');
  await exec('CREATE TABLE bench_seed AS SELECT row_number() OVER (ORDER BY loan_id) - 1 AS k, * FROM raw', 'Benchmark');
  const [{ c }] = await query('SELECT count(*) AS c FROM bench_seed', 'Benchmark');
  const t0 = performance.now();
  await exec(\`CREATE OR REPLACE TABLE raw AS SELECT * EXCLUDE (k, i) REPLACE (
      'L' || i AS loan_id,
      loan_amount + CAST(hash(i) % 41 AS BIGINT) * 25 - 500 AS loan_amount,
      round(int_rate + (CAST(hash(i + 7) % 21 AS BIGINT) - 10) / 100.0, 2) AS int_rate)
    FROM range(${n}) r(i) JOIN bench_seed ON k = i % \${c} ORDER BY i\`, 'Benchmark');
  const made = performance.now() - t0;
  await exec('DROP TABLE bench_seed', 'Benchmark');
  const t1 = performance.now();
  await refresh(true);
  const [{ rows }] = await query('SELECT count(*) AS rows FROM raw', 'Benchmark');
  const [{ used }] = await query('SELECT count(*) AS used FROM loans', 'Benchmark');
  const engine = await getDB();
  return { rows, used, threads: engine.threads, version: await engine.db.getVersion(), generateMs: made, refreshMs: performance.now() - t1,
    isolated: crossOriginIsolated, userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency };
})()`;

const percentile = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)] : null; };
const round = (x) => (x == null ? null : Math.round(x * 10) / 10);

export async function benchLoad({ page, rows, out }, { until, clickOn, button, sleep, loadSample }) {
  const ev = page.eval;
  const mouse = (type, p, held) => page.send('Input.dispatchMouseEvent', { type, ...p, button: type === 'mouseMoved' && !held ? 'none' : 'left', buttons: held ? 1 : 0, clickCount: 1 });
  const click = (what, expr) => clickOn(page, what, expr);
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const idle = () => until('the dashboard to be idle', () => ev(IDLE), 900_000);
  // No animations: a time ends when the new picture is there, not when it has finished moving.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await loadSample(page);
  await idle();
  const data = await ev(grow(rows));
  if (data.rows !== rows) throw new Error(`Made ${data.rows} rows, not ${rows}.`);
  await idle();
  await ev(WATCH);

  const samples = [], problems = [];
  const measure = async (kind, temp, own, gesture) => {
    await ev(`window.__bench.arm(${JSON.stringify(own)})`);
    await gesture();
    const got = await until(`${kind} to finish`, async () => { const s = await ev('window.__bench.state()'); return s.done && s; }, 600_000);
    delete got.done;
    if (got.errors.length) problems.push(...got.errors);
    samples.push({ kind, temp, ...got });
  };
  const settle = async () => { await sleep(300); await idle(); };

  // ---------- A click on a bar ----------
  const STATE = 'Amount lent by state';
  const bar = async (i) => {
    await ev(`window.__card(${JSON.stringify(STATE)}).scrollIntoView({ block: 'center' })`);
    return ev(`(() => { const all = [...window.__card(${JSON.stringify(STATE)}).querySelectorAll('.mosaic-chart g[aria-label="bar"] rect')]
      .map((r) => r.getBoundingClientRect()).sort((a, b) => a.y - b.y); const r = all[${i}]; return { x: r.x + 4, y: r.y + r.height / 2 }; })()`);
  };
  // 20 states, then the first 10 again. The first click is cold: the chart has no pre-aggregated tables yet. A state
  // clicked again is answered from Mosaic's memory of the query, so it is counted apart.
  let at = 0;
  for (let n = 0; n < 30; n++) {
    at = n % 20;
    const p = await bar(at);
    await measure('click', n === 0 ? 'cold' : n < 20 ? 'warm' : 'repeat', STATE, () => page.click(p.x, p.y));
  }
  const last = await bar(at);
  await page.click(last.x, last.y);
  await settle();

  // ---------- A drag across dates ----------
  const MONTH = 'Default rate by month';
  await ev(`window.__card(${JSON.stringify(MONTH)}).scrollIntoView({ block: 'center' })`);
  const plot = await ev(`(() => { const r = window.__card(${JSON.stringify(MONTH)}).querySelector('.mosaic-chart svg').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const across = (part) => ({ x: plot.x + plot.w * part, y: plot.y + plot.h * 0.6 });
  await measure('drag', 'cold', MONTH, async () => {
    await mouse('mouseMoved', across(0.2), false);
    await mouse('mousePressed', across(0.2), true);
    await mouse('mouseMoved', across(0.4), true);
  });
  for (let n = 1; n <= 20; n++) await measure('drag', 'warm', MONTH, () => mouse('mouseMoved', across(0.4 + n * 0.02), true));
  await mouse('mouseReleased', across(0.8), true);
  await page.click(across(0.05).x, across(0.05).y);
  await settle();

  // ---------- A filter from the control bar ----------
  await ev('document.querySelector("main .overflow-y-auto").scrollTop = 0');
  await click('the dashboard menu', q('[aria-label="More for this dashboard"]'));
  await click('Add control bar', q('[aria-label="Add control bar"]'));
  await until('the control bar', () => ev(`!!document.querySelector('[data-block="controls"] [data-control="chips"] button')`), 120_000);
  await settle();
  const pills = `[...document.querySelectorAll('[data-block="controls"] [data-control="chips"] button[aria-pressed]')]`;
  for (let n = 0; n < 11; n++) {
    // One pill at a time: the one before is taken off, untimed.
    const pill = `${pills}[${n % 5}]`;
    const p = await until('a segment pill', () => ev(`window.__at(${pill})`), 60_000);
    await measure('filter', n === 0 ? 'cold' : n < 5 ? 'warm' : 'repeat', null, () => page.click(p.x, p.y));
    await click('Reset', q('[data-reset]'));
    await settle();
  }
  writeFileSync(join(out, `bench-${rows}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  return { data, samples, problems, pageErrors: page.errors };
}

/** p50 and p95 of each kind of gesture, over every load. */
export function summarise(loads) {
  const groups = new Map();
  for (const s of loads.flatMap((l) => l.samples)) groups.set(`${s.kind} ${s.temp}`, [...(groups.get(`${s.kind} ${s.temp}`) ?? []), s]);
  return [...groups].map(([key, all]) => {
    const [kind, temp] = key.split(' ');
    const of = (name) => { const xs = all.map((s) => s[name]).filter((x) => x != null); return { n: xs.length, p50: round(percentile(xs, 50)), p95: round(percentile(xs, 95)), max: round(xs.length ? Math.max(...xs) : null) }; };
    return { kind, temp, samples: all.length, charts: of('charts'), all: of('all'), queries: percentile(all.map((s) => s.queries), 50), preagg: all.reduce((n, s) => n + s.preagg, 0) };
  });
}

export const machine = () => ({ cpu: cpus()[0].model, cores: cpus().length, memoryGB: Math.round(totalmem() / 1024 ** 3), os: `${process.platform} ${release()}`, node: process.version });
