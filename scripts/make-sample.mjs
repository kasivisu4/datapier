// Writes public/sample/loans.csv: a synthetic consumer-loan book (no real people).
// Deterministic, so every run gives the same numbers.
import { mkdirSync, writeFileSync } from 'node:fs';

let seed = 20251012;
const rand = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (pairs) => { let r = rand() * pairs.reduce((s, p) => s + p[1], 0); for (const [v, w] of pairs) if ((r -= w) <= 0) return v; return pairs[0][0]; };
const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

const SNAPSHOT = new Date(Date.UTC(2025, 9, 12));
const GRADES = [['A', 22], ['B', 30], ['C', 25], ['D', 15], ['E', 8]];
const HAZARD = { A: 0.0011, B: 0.0022, C: 0.0038, D: 0.0060, E: 0.0090 };
const RATE = { A: 7.5, B: 11.2, C: 15.1, D: 19.4, E: 24.6 };
const STATES = [['CA', 14], ['TX', 10], ['NY', 9], ['FL', 8], ['IL', 5], ['PA', 5], ['OH', 4], ['GA', 4], ['NC', 4], ['MI', 3], ['NJ', 3], ['VA', 3], ['WA', 3], ['AZ', 3], ['MA', 3], ['CO', 2], ['TN', 2], ['MN', 2], ['OR', 2], ['NV', 2]];

const iso = (d) => d.toISOString().slice(0, 10);
const rows = [];
let id = 100000;

for (let m = 0; m < 34; m++) {
  const start = new Date(Date.UTC(2023, m, 1));
  const daysInMonth = new Date(Date.UTC(2023, m + 1, 0)).getUTCDate();
  const isLast = m === 33;
  const days = isLast ? SNAPSHOT.getUTCDate() : daysInMonth;
  const volume = Math.round((1100 + m * 38) * (days / daysInMonth));
  // Newer vintages are underwritten more tightly.
  const vintage = 1.35 - m * 0.018;

  for (let i = 0; i < volume; i++) {
    const issue = new Date(start.getTime() + Math.floor(rand() * days) * 864e5);
    const firstPay = new Date(issue.getTime() + (28 + Math.floor(rand() * 18)) * 864e5);
    const grade = pick(GRADES);
    const term = rand() < 0.72 ? 36 : 60;
    const amount = Math.round(Math.min(40000, Math.max(1000, Math.exp(9.5 + 0.55 * normal()) * (term === 60 ? 1.4 : 1))) / 25) * 25;
    const rate = Math.max(5, RATE[grade] + normal() * 1.3).toFixed(2);
    const months = Math.max(0, (SNAPSHOT - firstPay) / (30.4 * 864e5));
    // Bigger loans default a little more often.
    const h = HAZARD[grade] * vintage * (0.75 + amount / 40000);
    const pDefault = 1 - Math.pow(1 - h, Math.max(0, months - 3));
    const pPaid = Math.min(0.9, months / term * 0.55 + (months > 12 ? 0.08 : 0));

    let status = 'Current', dpd = 0;
    const r = rand();
    if (r < pDefault) { status = 'Charged Off'; dpd = 121 + Math.floor(rand() * 200); }
    else if (r < pDefault + pPaid) { status = 'Fully Paid'; }
    else if (months > 2) {
      const late = rand();
      const scale = h / 0.003;
      if (late < 0.010 * scale) { status = 'Late (91-120 days)'; dpd = 91 + Math.floor(rand() * 29); }
      else if (late < 0.022 * scale) { status = 'Late (61-90 days)'; dpd = 61 + Math.floor(rand() * 29); }
      else if (late < 0.045 * scale) { status = 'Late (31-60 days)'; dpd = 31 + Math.floor(rand() * 29); }
      else if (late < 0.07 * scale) { status = 'In Grace Period'; dpd = 1 + Math.floor(rand() * 14); }
    }
    rows.push([`L${id++}`, iso(issue), iso(firstPay), amount, term, rate, grade, pick(STATES), status, dpd]);
  }
}

// A data-quality problem for the Checks to find: a few loans exported twice.
for (let k = 0; k < 7; k++) rows.push([...rows[Math.floor(rand() * rows.length)]]);

const header = 'loan_id,issue_date,first_payment_date,loan_amount,term_months,int_rate,grade,addr_state,loan_status,days_past_due';
mkdirSync('public/sample', { recursive: true });
writeFileSync('public/sample/loans.csv', [header, ...rows.map((r) => r.join(','))].join('\n') + '\n');
console.log(`Wrote ${rows.length} loans to public/sample/loans.csv`);
