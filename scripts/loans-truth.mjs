// What the sample loans should show, worked out from the CSV in plain JavaScript: no DuckDB, no app code.
// The chart tests and the browser driver compare the app with these numbers.
// Assumes the Brief a fresh load drafts without a model: default = 90+ days late or charged off,
// rate by number of loans, latest (partial) month left out.

const group = (rows, key) => {
  const out = new Map();
  for (const r of rows) {
    const k = key(r);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(r);
  }
  return out;
};
const rate = (rows) => (100 * rows.filter((r) => r.bad).length) / rows.length;
const lent = (rows) => rows.reduce((a, r) => a + r.amount, 0) / 1e6;
const valuesBy = (rows, key, value) => Object.fromEntries([...group(rows, key)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, g]) => [k, value(g)]));

export function loansTruth(csv) {
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  const at = Object.fromEntries(head.split(',').map((name, i) => [name, i]));
  const all = lines.map((l) => {
    const c = l.split(',');
    return {
      month: c[at.issue_date].slice(0, 7), amount: Number(c[at.loan_amount]), intRate: Number(c[at.int_rate]),
      grade: c[at.grade], state: c[at.addr_state], bad: Number(c[at.days_past_due]) >= 90 || c[at.loan_status] === 'Charged Off',
    };
  });
  const last = all.reduce((m, r) => (r.month > m ? r.month : m), '');
  const rows = all.filter((r) => r.month !== last);
  const byState = valuesBy(rows, (r) => r.state, lent);
  return {
    rows: rows.length,
    rate_by_month: { values: valuesBy(rows, (r) => r.month, rate), overall: rate(rows) },
    // A rate is compared with the rate over every loan; a sum with the average state.
    rate_by_grade: { values: valuesBy(rows, (r) => r.grade, rate), overall: rate(rows), zero: rate(rows) },
    lent_by_state: { values: byState, overall: lent(rows), zero: lent(rows) / Object.keys(byState).length },
    // One bar per whole percent. "from 05", not "5": JavaScript moves keys that look like numbers to the front.
    int_rate_hist: { values: valuesBy(rows, (r) => `from ${String(Math.floor(r.intRate)).padStart(2, '0')}`, (g) => g.length) },
  };
}
