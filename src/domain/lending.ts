// Lending Domain pack. Every lending term in DataPier lives in this file.
// Pure: it produces SQL text and reads plain rows. The engine runs it.
import type { Brief, BriefField, DatasetProfile } from '../core/types';
import { valueOf } from '../core/brief';
import { argMaxSql, argMinSql, dateCastSql, nullDateSql, truncSql } from '../core/dialect';
import { RAW_TABLE, quoteIdent as q, type CheckSpec, type DomainPack, type Measure, type PackChart, type PredictTarget, type RoleSpec } from '../core/pack';
import { draftRoles, fmt, money, n, pct, roleFit } from './shared';

const VIEW = 'loans';

const ROLES: RoleSpec[] = [
  { id: 'loan_id', label: 'Loan ID', kind: 'any', patterns: [/^(loan_?)?id$/i, /loan.?(id|number|no)\b/i], affectsNumbers: false },
  { id: 'issue_date', label: 'Issue date', kind: 'date', patterns: [/issue|orig|funded.?(date|d)|disburs/i], affectsNumbers: true },
  { id: 'first_payment_date', label: 'First payment date', kind: 'date', patterns: [/first.?pay/i], affectsNumbers: true },
  { id: 'amount', label: 'Loan amount', kind: 'number', patterns: [/loan.?amo?u?n?t|principal|funded.?amo?u?n?t|^amount$/i], affectsNumbers: true },
  { id: 'status', label: 'Loan status', kind: 'text', patterns: [/status/i], affectsNumbers: true },
  { id: 'dpd', label: 'Days past due', kind: 'number', patterns: [/dpd|days.?past.?due|days.?late|delinq.*days/i], affectsNumbers: true },
  { id: 'grade', label: 'Grade', kind: 'text', patterns: [/grade|tier|band/i], affectsNumbers: false },
  { id: 'state', label: 'State', kind: 'text', patterns: [/^state$|addr.?state|region|province/i], affectsNumbers: false },
  { id: 'int_rate', label: 'Interest rate', kind: 'number', patterns: [/int.?rate|interest|apr\b/i], affectsNumbers: false },
];

const RATE = 'sum(default_weight) / nullif(sum(rate_weight), 0)';

function definitionFields(roles: Record<string, string | null>, profile: DatasetProfile): BriefField[] {
  const defaultOptions = [
    ...(roles.dpd
      ? [
          { id: 'dpd90', label: '90+ days past due, or charged off', detail: 'Common regulatory definition' },
          { id: 'dpd60', label: '60+ days past due, or charged off', detail: 'Earlier warning, higher rate' },
        ]
      : []),
    { id: 'chargeoff', label: 'Charged off only', detail: 'Only loans written off' },
  ];
  const cohortOptions = [
    ...(roles.issue_date ? [{ id: 'issue_date', label: `Issue date (${roles.issue_date})` }] : []),
    ...(roles.first_payment_date ? [{ id: 'first_payment_date', label: `First payment date (${roles.first_payment_date})` }] : []),
  ];
  const partial = latestMonthPartial(profile, roles.issue_date);
  return [
    {
      id: 'default_def', label: 'What counts as a default', kind: 'definition', affectsNumbers: true,
      value: defaultOptions[0].id, options: defaultOptions, status: 'open', source: 'rule',
      reason: roles.dpd ? `Found "${roles.dpd}", so days past due can be used.` : 'No days-past-due column, so only charge-offs can be counted.',
    },
    {
      id: 'rate_basis', label: 'Default rate is measured by', kind: 'definition', affectsNumbers: true,
      value: 'count', status: 'open', source: 'rule', reason: 'Counting loans is the simplest reading.',
      options: [
        { id: 'count', label: 'Number of loans', detail: 'Each loan counts once' },
        { id: 'amount', label: 'Amount lent', detail: 'Big loans count more' },
      ],
    },
    {
      id: 'cohort_date', label: 'Group loans into months by', kind: 'setting', affectsNumbers: true,
      value: cohortOptions[0]?.id ?? null, options: cohortOptions, status: 'open', source: 'rule',
      reason: 'Issue date is when the loan started.',
    },
    {
      id: 'partial_month', label: 'The latest month', kind: 'setting', affectsNumbers: true,
      value: partial ? 'exclude' : 'include', status: 'open', source: 'rule',
      reason: partial ? `The latest month only has data up to ${partial}.` : 'The latest month looks complete.',
      options: [
        { id: 'exclude', label: 'Leave it out until it is complete' },
        { id: 'include', label: 'Include it' },
      ],
    },
  ];
}

function latestMonthPartial(profile: DatasetProfile, issueCol: string | null): string | null {
  const max = profile.columns.find((c) => c.name === issueCol)?.max;
  if (!max) return null;
  const d = new Date(max);
  if (Number.isNaN(d.getTime())) return null;
  return d.getUTCDate() < 25 ? d.toISOString().slice(0, 10) : null;
}

function compileSelect(brief: Brief): string {
  const v = (id: string) => valueOf(brief, id);
  const status = v('status');
  const dpd = v('dpd');
  const amount = v('amount');
  const cohortCol = v(v('cohort_date') ?? 'issue_date') ?? v('issue_date');

  const chargedOff = status ? `regexp_matches(lower(CAST(${q(status)} AS VARCHAR)), 'charged|default|written|write.?off')` : 'FALSE';
  const days = (d: number) => (dpd ? `coalesce(${q(dpd)}, 0) >= ${d}` : 'FALSE');
  const isDefault = { dpd90: `(${days(90)} OR ${chargedOff})`, dpd60: `(${days(60)} OR ${chargedOff})`, chargeoff: chargedOff }[v('default_def') ?? 'chargeoff'] ?? chargedOff;
  const weight = v('rate_basis') === 'amount' && amount ? `CAST(${q(amount)} AS DOUBLE)` : '1.0';
  const cohort = cohortCol ? dateCastSql(truncSql('month', dateCastSql(q(cohortCol)))) : nullDateSql();
  const where = v('partial_month') === 'exclude' && cohortCol
    ? `WHERE ${cohort} < (SELECT ${truncSql('month', `max(${dateCastSql(q(cohortCol))})`)} FROM ${RAW_TABLE})`
    : '';

  return [
    'SELECT *,',
    `  CAST(${isDefault} AS INTEGER) AS is_default,`,
    `  ${weight} AS rate_weight,`,
    `  CAST(${isDefault} AS INTEGER) * ${weight} AS default_weight,`,
    `  ${cohort} AS cohort_month`,
    `FROM ${RAW_TABLE}`,
    where,
  ].filter(Boolean).join('\n');
}

function checks(brief: Brief): CheckSpec[] {
  const v = (id: string) => valueOf(brief, id);
  const id = v('loan_id');
  const status = v('status');
  const dpd = v('dpd');
  const amount = v('amount');
  const list: CheckSpec[] = [
    {
      id: 'rows',
      label: 'Every row in the file is accounted for',
      sql: `SELECT (SELECT count(*) FROM ${RAW_TABLE}) AS raw, (SELECT count(*) FROM ${VIEW}) AS kept`,
      evaluate: (r) => ({
        status: 'passed',
        detail: n(r.raw) === n(r.kept) ? `All ${fmt(n(r.raw))} rows are used.` : `${fmt(n(r.kept))} of ${fmt(n(r.raw))} rows used; ${fmt(n(r.raw) - n(r.kept))} left out by the "latest month" setting.`,
      }),
    },
  ];
  if (id) list.push({
    id: 'unique_id', label: 'Loan IDs are unique',
    sql: `SELECT count(*) - count(DISTINCT ${q(id)}) AS dupes FROM ${RAW_TABLE}`,
    evaluate: (r) => (n(r.dupes) === 0 ? { status: 'passed', detail: 'No duplicates.' } : { status: 'failed', detail: `${fmt(n(r.dupes))} duplicate IDs. Those loans may be counted twice.` }),
  });
  list.push({
    id: 'cohort_nulls', label: 'Every loan has a month',
    sql: `SELECT count(*) FILTER (WHERE cohort_month IS NULL) AS missing FROM ${VIEW}`,
    evaluate: (r) => (n(r.missing) === 0 ? { status: 'passed', detail: 'No missing dates.' } : { status: 'failed', detail: `${fmt(n(r.missing))} loans have no date and are missing from monthly charts.` }),
  });
  if (amount) list.push({
    id: 'amounts', label: 'Loan amounts are positive',
    sql: `SELECT count(*) FILTER (WHERE ${q(amount)} IS NULL OR ${q(amount)} <= 0) AS bad FROM ${VIEW}`,
    evaluate: (r) => (n(r.bad) === 0 ? { status: 'passed', detail: 'All amounts are above zero.' } : { status: 'failed', detail: `${fmt(n(r.bad))} loans have a missing or non-positive amount.` }),
  });
  if (status && dpd) list.push({
    id: 'status_dpd', label: 'Status agrees with days past due',
    sql: `SELECT count(*) FILTER (WHERE lower(${q(status)}) LIKE '%current%' AND coalesce(${q(dpd)},0) >= 90) AS odd, count(*) AS total FROM ${VIEW}`,
    evaluate: (r) => (n(r.odd) / Math.max(1, n(r.total)) < 0.001
      ? { status: 'passed', detail: 'Loans marked current are not 90+ days late.' }
      : { status: 'failed', detail: `${fmt(n(r.odd))} loans are marked current but 90+ days late.` }),
  });
  const cohortCol = v(v('cohort_date') ?? 'issue_date');
  if (v('partial_month') === 'include' && cohortCol) list.push({
    id: 'partial', label: 'Latest month is complete',
    sql: `SELECT max(${q(cohortCol)}) AS last FROM ${VIEW}`,
    evaluate: (r) => (new Date(String(r.last)).getUTCDate() >= 25
      ? { status: 'passed', detail: 'The latest month has a full set of loans.' }
      : { status: 'failed', detail: `The latest month only runs to ${String(r.last).slice(0, 10)}, so its rate looks too low.` }),
  });
  return list;
}

/** The governed numbers. Charts, answers and the model use these instead of rewriting the formulas. */
function measures(brief: Brief): Measure[] {
  const v = (id: string) => valueOf(brief, id);
  const amount = v('amount'), intRate = v('int_rate'), issued = v('issue_date');
  return [
    {
      id: 'default_rate', label: 'Default rate', axis: 'Default rate (%)', sql: `${RATE} * 100`, unit: '%', uses: ['default_def', 'rate_basis'],
      // The newest loan's date stands for the day the file was made: no column says it.
      ...(issued ? { matures: { base: 'sum(rate_weight)', hits: 'sum(default_weight)', asOf: { of: `max(${dateCastSql(q(issued))})`, from: RAW_TABLE },
        since: 'months since the loan was issued', note: 'Newer months look lower because their loans have had less time to default, not because lending got better.' } } : {}),
    },
    { id: 'loans', label: 'Loans', sql: 'count(*)', unit: 'count', additive: true, uses: [] },
    ...(amount ? [
      { id: 'amount_lent', label: 'Amount lent', axis: 'Millions of dollars', sql: `sum(${q(amount)}) / 1e6`, unit: 'number' as const, additive: true, uses: ['amount'] },
    ] : []),
    ...(intRate ? [
      { id: 'avg_int_rate', label: 'Average interest rate', axis: 'Average interest rate (%)', sql: `avg(${q(intRate)})`, unit: '%' as const, uses: [] },
    ] : []),
  ];
}

function charts(brief: Brief): PackChart[] {
  const v = (id: string) => valueOf(brief, id);
  const out: PackChart[] = [
    { id: 'rate_by_month', title: 'Default rate by month', uses: ['default_def', 'rate_basis', 'cohort_date', 'partial_month'], spec: { mark: 'line', x: { field: 'cohort_month' }, y: { measure: 'default_rate' }, look: { area: true } } },
  ];
  if (v('grade')) out.push({ id: 'rate_by_grade', title: 'Default rate by grade', uses: ['default_def', 'rate_basis'], spec: { mark: 'bar', x: { role: 'grade' }, y: { measure: 'default_rate' } } });
  if (v('state') && v('amount')) out.push({ id: 'lent_by_state', title: 'Amount lent by state', uses: ['amount'], spec: { mark: 'bar', y: { role: 'state' }, x: { measure: 'amount_lent' } } });
  if (v('int_rate')) out.push({ id: 'int_rate_hist', title: 'Loans by interest rate', uses: [], spec: { mark: 'histogram', x: { role: 'int_rate', label: 'Interest rate (%)' } } });
  return out;
}

/** Columns that only say something once a loan has gone well or badly. */
const AFTERWARDS = /recover|collection|settle|hardship|charge.?off|out.?(standing|prncp)|(total|last|next).?(rec|pay|pymnt)|(paid|payoff|closed).?(date|d|amount|amnt)?$/i;

/** Who someone is, or stands in for it. */
const PERSONAL = /^age$|birth|gender|(^|_)sex($|_)|race|ethnic|religio|national|marital|zip|postal/i;

/** The days in a month, on average. */
const MONTH = 30.4375;

function targets(brief: Brief, profile: DatasetProfile, asked?: number): PredictTarget[] {
  const v = (id: string) => valueOf(brief, id);
  const def = brief.fields.default_def, issued = v('issue_date'), status = v('status'), dpd = v('dpd'), state = v('state');
  const dates = profile.columns.find((c) => c.name === issued);
  if (!def || !issued || (!status && !dpd) || !dates?.min || !dates.max || profile.columns.some((c) => c.name.toLowerCase() === 'loan_age')) return [];
  // The file shows each loan on one day, but loans of every age: together they show how defaults build up.
  const span = (Date.parse(dates.max) - Date.parse(dates.min)) / 864e5 / MONTH;
  const choices = [6, 12, 18, 24, 36, 48, 60].filter((m) => m <= span - 1);
  if (!choices.length) return [];
  const months = asked ? choices.reduce((a, b) => (Math.abs(b - asked) < Math.abs(a - asked) ? b : a)) : choices.includes(12) ? 12 : choices.at(-1)!;
  const issue = dateCastSql(q(issued)), newest = `(SELECT max(${issue}) FROM ${RAW_TABLE})`;
  const day = new Date(dates.max).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const meaning = def.options.find((o) => o.id === def.value)?.label.toLowerCase() ?? 'in default';
  const others = profile.columns.filter((c) => c.name !== status && c.name !== dpd);
  return [{
    id: 'default', label: `which loans will be in default ${months} months after being issued`, outcome: 'in default', sql: 'is_default = 1', uses: ['default_def'],
    means: `The chance that a loan is ${meaning}, ${months} months after it was issued. Learned from how loans of every age look on ${day}, the newest loan's date.`,
    notInputs: [
      ...(status ? [{ column: status, why: 'This says whether the loan is in default.' }] : []),
      ...(dpd ? [{ column: dpd, why: 'This is how a default is defined.' }] : []),
      ...others.filter((c) => AFTERWARDS.test(c.name)).map((c) => ({ column: c.name, why: 'Only known after the loan has gone well or badly.' })),
    ],
    doubts: others.filter((c) => c.name === state || PERSONAL.test(c.name)).map((c) => ({ column: c.name, why: 'Can stand in for who the borrower is. Check that you may use it.' })),
    // Defaults build up quickly at first and then slower, so the logarithm fits a simple model better than the days.
    extra: [{ name: 'loan_age', label: 'Time since it was issued', sql: `ln(greatest(date_diff('day', ${issue}, ${newest}), 1))` }],
    time: issued,
    horizon: { months, choices, after: 'after being issued', input: 'loan_age', at: Math.log(months * MONTH), low: Math.log((months - 3) * MONTH), high: Math.log((months + 3) * MONTH) },
    // A first payment is due after a month, and 90 days late takes three more.
    enough: { sql: `${issue} <= ${newest} - INTERVAL 4 MONTH`, what: 'loans', why: 'issued in the last 4 months, too new to be in default' },
    assumes: 'It assumes new loans will behave like past ones. If lending has become stricter or looser, it will be off, and this file can\'t show that.',
  }];
}

/** @guide start 10 1. Open the sample
 * <AppLink>Open the app</AppLink> and click [[Use sample lending data]]. It is a file of made-up loans. The dashboard appears at once: headline numbers on top, charts below.
 *
 * ![The sample's dashboard](/dashboard.webp)
 */

/** @guide brief 10 For example
 * In the sample, these are up to you. Each one changes the default rate:
 *
 * {{definitions}}
 *
 * Its last month is incomplete, so the Brief starts by leaving that out. That is why the dashboard shows fewer loans than the file has.
 */

/** @guide checks 10 On the sample
 * {{checks}}
 *
 * The sample has a few problems on purpose, so one of these fails.
 */

export const lendingPack: DomainPack = {
  id: 'lending',
  label: 'Lending',
  viewName: VIEW,
  fit: (profile) => roleFit(ROLES, profile),
  roles: ROLES,
  draftFields(profile) {
    const roleFields = draftRoles(ROLES, profile);
    return [...roleFields, ...definitionFields(Object.fromEntries(roleFields.map((f) => [f.id, f.value])), profile)];
  },
  definitionFields,
  compileSelect,
  derivedColumns: [
    { name: 'is_default', type: 'INTEGER', from: ['default_def'], meaning: '1 if the loan counts as a default under the Brief' },
    { name: 'rate_weight', type: 'DOUBLE', from: ['rate_basis'], meaning: '1 per loan, or the loan amount' },
    { name: 'default_weight', type: 'DOUBLE', from: ['default_def', 'rate_basis'], meaning: 'is_default * rate_weight' },
    { name: 'cohort_month', type: 'DATE', from: ['cohort_date'], meaning: 'First day of the month the loan is grouped in', grain: 'month' },
  ],
  viewFilters: ['partial_month'],
  impactMetric(fieldId) {
    switch (fieldId) {
      case 'partial_month':
        return { metric: 'Loans in the latest month shown', unit: 'count', sql: `SELECT count(*) AS v FROM ${VIEW} WHERE cohort_month = (SELECT max(cohort_month) FROM ${VIEW})` };
      case 'cohort_date':
        return { metric: 'Default rate in the latest 6 months', unit: '%', sql: `SELECT ${RATE} * 100 AS v FROM ${VIEW} WHERE cohort_month > (SELECT max(cohort_month) - INTERVAL 6 MONTH FROM ${VIEW})` };
      default:
        return { metric: 'Overall default rate', unit: '%', sql: `SELECT ${RATE} * 100 AS v FROM ${VIEW}` };
    }
  },
  checks,
  measures,
  charts,
  targets,
  kpis(brief) {
    const amount = valueOf(brief, 'amount'), intRate = valueOf(brief, 'int_rate');
    return [
      { label: 'Loans', sql: 'count(*)', format: 'int' },
      ...(amount ? [{ label: 'Amount lent', sql: `sum(${q(amount)})`, format: 'money' as const }] : []),
      { label: `Default rate (${valueOf(brief, 'rate_basis') === 'amount' ? 'by amount' : 'by count'})`, sql: `${RATE} * 100`, format: 'pct' },
      ...(intRate ? [{ label: 'Avg interest rate', sql: `avg(${q(intRate)})`, format: 'pct' as const }] : []),
    ];
  },
  summary(brief) {
    const amount = valueOf(brief, 'amount');
    const grade = valueOf(brief, 'grade');
    const def = brief.fields.default_def;
    const defLabel = def?.options.find((o) => o.id === def.value)?.label.toLowerCase() ?? '–';
    const sql = `
      WITH m AS (SELECT max(cohort_month) AS last FROM ${VIEW})
      ${grade ? `, g AS (SELECT ${q(grade)} AS g, ${RATE} * 100 AS rate FROM ${VIEW} GROUP BY 1)` : ''}
      SELECT count(*) AS rows, ${amount ? `sum(${q(amount)})` : 'NULL'} AS lent,
        min(cohort_month) AS first_month, max(cohort_month) AS last_month, ${RATE} * 100 AS rate,
        (SELECT ${RATE} * 100 FROM ${VIEW}, m WHERE cohort_month > m.last - INTERVAL 6 MONTH) AS recent,
        (SELECT ${RATE} * 100 FROM ${VIEW}, m WHERE cohort_month <= m.last - INTERVAL 6 MONTH AND cohort_month > m.last - INTERVAL 12 MONTH) AS before
        ${grade ? `, (SELECT ${argMaxSql('g', 'rate')} FROM g) AS worst_g, (SELECT max(rate) FROM g) AS worst_r, (SELECT ${argMinSql('g', 'rate')} FROM g) AS best_g, (SELECT min(rate) FROM g) AS best_r` : ''}
      FROM ${VIEW}`;
    return {
      sql,
      sentences: (r) => [
        `${fmt(n(r.rows))} loans${amount ? `, ${money(r.lent)} lent` : ''}, grouped by month from ${String(r.first_month).slice(0, 7)} to ${String(r.last_month).slice(0, 7)}.`,
        `${pct(r.rate)} of ${valueOf(brief, 'rate_basis') === 'amount' ? 'the amount lent' : 'loans'} defaulted, counting a default as “${defLabel}”.`,
        ...(r.recent != null && r.before != null
          ? [`Loans from the latest 6 months default at ${pct(r.recent)}, against ${pct(r.before)} for the 6 months before. Newer loans have had less time to default, so this gap is expected to shrink.`]
          : []),
        ...(grade && r.worst_g != null ? [`Grade ${r.worst_g} has the highest default rate (${pct(r.worst_r)}); grade ${r.best_g} the lowest (${pct(r.best_r)}).`] : []),
      ],
    };
  },
  suggestedQuestions: (brief) => [
    'Is the default rate rising?',
    ...(valueOf(brief, 'state') ? ['Which 5 states have the highest default rate?'] : []),
    ...(valueOf(brief, 'int_rate') ? ['How does the default rate change with interest rate?'] : []),
    ...(valueOf(brief, 'grade') && valueOf(brief, 'amount') ? ['What share of the amount lent is in each grade?'] : []),
  ],
  sqlExamples(brief) {
    const by = valueOf(brief, 'state') ?? valueOf(brief, 'grade');
    const status = valueOf(brief, 'status');
    return [
      ...(by ? [{ label: `Default rate by ${by}`, sql: `SELECT ${q(by)}, count(*) AS loans,\n  round(${RATE} * 100, 2) AS default_rate_pct\nFROM ${VIEW}\nGROUP BY 1\nORDER BY 3 DESC` }] : []),
      ...(status ? [{ label: 'Raw statuses (outside the Brief)', sql: `SELECT ${q(status)}, count(*) AS loans\nFROM ${RAW_TABLE}\nGROUP BY 1\nORDER BY 2 DESC` }] : []),
    ];
  },
  promptNotes: `The default rate is ${RATE.replace(' / nullif(', ' / (').replace(', 0)', ')')}. Always use that formula for default rates, never avg(is_default). Each loan's status is as of the day the file was made, so newer loans have had less time to default: a lower rate in recent months or years does not mean lending got better, and recent months can't be compared with older ones. A forecast of it goes by loan age.`,
  samples: [{
    label: 'Sample lending data',
    description: '57,000 synthetic loans, Jan 2023 to Oct 2025',
    fileName: 'loans.csv',
    url: 'sample/loans.csv',
    intake: {
      meta: '57,282 rows · 10 columns · synthetic · stays in this tab',
      packLine: 'Pack — Lending',
      assumes: [
        { label: 'What counts as a default', value: '90+ days past due, or charged off' },
        { label: 'Default rate is measured by', value: 'number of loans' },
        { label: 'Group loans into months by', value: 'issue date' },
        { label: 'The latest month', value: 'leave it out until it is complete' },
      ],
      notes: [
        'The view will be smaller than the file, because that month is incomplete.',
        'One check fails on purpose.',
      ],
    },
  }],
};
