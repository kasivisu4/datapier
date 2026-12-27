// Generic Domain pack: works on any table. Used when no other pack fits.
// It knows nothing about any field: it only picks a date, a measure and a category.
import type { Brief, BriefField, ColumnProfile, DatasetProfile } from '../core/types';
import { valueOf } from '../core/brief';
import { dateCastSql, makeDateSql, nullDateSql, truncSql } from '../core/dialect';
import { periodName } from '../core/period';
import { sourceOf, quoteIdent as q, type CheckSpec, type DomainPack, type Measure, type PackChart, type RoleSpec } from '../core/pack';
import { mayIdentify } from '../core/personal';
import { namesOf, wordsIn } from '../core/dataChecks';
import { columnsFor, fmt, n } from './shared';

const VIEW = 'data';

const ROLES: RoleSpec[] = [
  { id: 'date', label: 'Date to track over time', kind: 'date', patterns: [/date|time|day|month|_at$|created|updated|period/i], affectsNumbers: true },
  { id: 'measure', label: 'Main measure', kind: 'number', patterns: [/amount|value|price|total|revenue|sales|qty|quantity|cost|score|balance|count/i], affectsNumbers: true },
  { id: 'category', label: 'Main category', kind: 'text', patterns: [/type|category|segment|group|region|country|state|status|class|kind|grade|tier/i], affectsNumbers: false },
];

/** Money coming in or going out, by name. */
const MONEY = new Set('revenue sales mrr arr income amount amt spend spent cost costs fee fees payment payments salary wage wages budget usd eur gbp'.split(' '));
/** How long something took. "hour" and "day" alone are parts of a date. */
const DURATION = new Set('duration latency elapsed time hours hrs mins minutes secs seconds days ms'.split(' '));
/** For one of something, or a comparison: not an amount to lead with. */
const PER_ONE = new Set('price rate ratio pct percent avg average mean median per unit change delta discount'.split(' '));
/** An opinion on a fixed scale. Often only some people gave one. */
const SCORE = new Set('nps csat ces score scores rating ratings stars satisfaction'.split(' '));
/** From this share of missing values on, a column says too little about the rows to come before a complete one. */
const SPARSE_PCT = 5;

/** How well a number stands for the whole table, lowest first: money, then durations and other amounts, then scores, then the rest. A sparse amount comes after the complete ones. */
function measureRank(c: ColumnProfile, named: boolean): number {
  const words = wordsIn(c.name), has = (set: ReadonlySet<string>) => words.some((w) => set.has(w));
  if (has(SCORE) && words.at(-1) !== 'count') return 4;
  const leads = !has(PER_ONE), money = leads && has(MONEY);
  // "Time" alone is when, not how long.
  if (!money && !named && !(leads && has(DURATION) && words.join() !== 'time')) return NO_FIT;
  return (money ? 0 : 1) + (c.nullPct >= SPARSE_PCT ? 2 : 0);
}
const NO_FIT = 5;

/** Prefer a column whose name fits; otherwise any column of the right kind. */
function draftFields(profile: DatasetProfile): BriefField[] {
  const used = new Set<string>();
  return ROLES.map((r) => {
    let candidates = columnsFor(r.kind, profile.columns);
    // Years written as numbers are dates, not something to add up. A full date says more, so those come first.
    const years = profile.columns.filter((c) => c.grain === 'year');
    if (r.id === 'date') candidates = [...candidates, ...years];
    if (r.id === 'category') candidates = candidates.filter((c) => c.distinct > 1 && c.distinct <= 60);
    if (r.id === 'measure') candidates = candidates.filter((c) => c.distinct > 2 && !years.includes(c) && !/(^|_)id$/i.test(c.name));
    const named = candidates.filter((c) => r.patterns.some((p) => p.test(c.name)));
    const rank = (c: ColumnProfile) => measureRank(c, named.includes(c));
    // The first of the best: the order of the columns decides between equals.
    const ordered = r.id === 'measure' ? [...candidates].sort((a, b) => rank(a) - rank(b)) : [...named, ...candidates];
    // Who someone is isn't a group to compare by, nor an amount. A person can still choose it.
    const pick = ordered.find((c) => !used.has(c.name) && (r.id === 'date' || !mayIdentify(c))) ?? null;
    if (pick) used.add(pick.name);
    return {
      id: r.id, label: r.label, anyColumn: true, kind: 'role', affectsNumbers: r.affectsNumbers,
      value: pick?.name ?? null,
      options: candidates.filter((c) => r.id !== 'category' || !mayIdentify(c)).map((c) => ({ id: c.name, label: c.name, detail: c.type, ...(c.grain ? { grain: c.grain } : {}) })),
      status: 'open', source: pick ? 'rule' : undefined,
      reason: pick ? (named.includes(pick) || (r.id === 'measure' && rank(pick) < NO_FIT) ? `Column name "${pick.name}" fits.` : `First ${r.kind} column.`) : undefined,
    };
  });
}

const dateOption = (brief: Brief) => brief.fields.date?.options.find((o) => o.id === brief.fields.date.value);
/** How the main date is grouped: by month, or by quarter or year when that is all it has. */
const unitOf = (brief: Brief) => dateOption(brief)?.grain ?? 'month';

/** The main date as a date. Any column can be chosen for it: a number is read as a year, and what isn't a date is left empty. */
function asDate(brief: Brief, column: string): string {
  const option = dateOption(brief);
  if (option && option.grain !== 'year') return dateCastSql(q(column));
  const text = `CAST(${q(column)} AS VARCHAR)`, year = `TRY_CAST(${text} AS INTEGER)`;
  return `coalesce(${dateCastSql(text, true)}, CASE WHEN ${year} BETWEEN 1500 AND 2199 THEN ${makeDateSql(year, '1', '1')} END)`;
}

/** Numbers that mean something as an average, not added up: nobody asks for the total of a rate. */
const averaged = (measure: string) => /rate|ratio|percent|pct|average|avg|mean|median|expectancy|life_?exp|per_?cap|index|score|rating|temperature|(^|_)age$/i.test(measure);

function compileSelect(brief: Brief): string {
  const date = valueOf(brief, 'date');
  return [
    'SELECT *,',
    `  ${date ? dateCastSql(truncSql('month', asDate(brief, date))) : nullDateSql()} AS period_month`,
    `FROM ${sourceOf(brief)}`,
  ].join('\n');
}

/** The governed numbers: rows, and the total and average of the main measure. */
function measures(brief: Brief): Measure[] {
  const measure = valueOf(brief, 'measure');
  return [
    { id: 'rows', label: 'Rows', sql: 'count(*)', unit: 'count', additive: true, uses: [] },
    ...(measure ? [
      { id: 'total', label: `Total ${measure}`, sql: `sum(${q(measure)})`, unit: 'number' as const, additive: true, uses: ['measure'] },
      { id: 'average', label: `Average ${measure}`, sql: `avg(${q(measure)})`, unit: 'number' as const, uses: ['measure'] },
    ] : []),
  ];
}

function charts(brief: Brief): PackChart[] {
  const date = valueOf(brief, 'date'), measure = valueOf(brief, 'measure'), category = valueOf(brief, 'category');
  const out: PackChart[] = [];
  if (date) out.push({ id: 'rows_by_month', title: measure ? `${averaged(measure) ? 'Average' : 'Total'} ${measure} by ${unitOf(brief)}` : `Rows by ${unitOf(brief)}`, uses: ['date', 'measure'], spec: { mark: 'line', x: { field: 'period_month' }, y: { measure: !measure ? 'rows' : averaged(measure) ? 'average' : 'total' }, look: { area: true } } });
  if (category) out.push({ id: 'by_category', title: `Rows by ${category}`, uses: ['category'], spec: { mark: 'bar', y: { role: 'category' }, x: { measure: 'rows' } } });
  if (category && measure) out.push({ id: 'avg_by_category', title: `Average ${measure} by ${category}`, uses: ['category', 'measure'], spec: { mark: 'bar', x: { role: 'category' }, y: { measure: 'average' } } });
  if (measure) out.push({ id: 'measure_hist', title: `Distribution of ${measure}`, uses: ['measure'], spec: { mark: 'histogram', x: { role: 'measure', label: measure } } });
  return out;
}

function checks(brief: Brief): CheckSpec[] {
  const measure = valueOf(brief, 'measure'), date = valueOf(brief, 'date');
  const list: CheckSpec[] = [
    {
      id: 'duplicates', label: 'No fully duplicated rows',
      sql: `SELECT (SELECT count(*) FROM ${sourceOf(brief)}) - (SELECT count(*) FROM (SELECT DISTINCT * FROM ${sourceOf(brief)})) AS dupes`,
      evaluate: (r) => (n(r.dupes) === 0 ? { status: 'passed', detail: 'Every row is unique.' } : { status: 'failed', detail: `${fmt(n(r.dupes))} rows are exact copies of another row.` }),
      rows: { sql: `SELECT *, count(*) AS copies\nFROM ${sourceOf(brief)}\nGROUP BY ALL\nHAVING count(*) > 1`, say: namesOf },
    },
  ];
  if (date) list.push({
    id: 'date_nulls', label: 'Every row has a date',
    sql: `SELECT count(*) FILTER (WHERE period_month IS NULL) AS missing FROM ${VIEW}`,
    evaluate: (r) => (n(r.missing) === 0 ? { status: 'passed', detail: 'No missing dates.' } : { status: 'failed', detail: `${fmt(n(r.missing))} rows have no date and are missing from charts over time.` }),
  });
  if (measure) list.push({
    id: 'measure_nulls', label: `${measure} is filled in`,
    sql: `SELECT count(*) FILTER (WHERE ${q(measure)} IS NULL) AS missing FROM ${VIEW}`,
    evaluate: (r) => (n(r.missing) === 0 ? { status: 'passed', detail: 'No missing values.' } : { status: 'failed', detail: `${fmt(n(r.missing))} rows have no ${measure}; totals leave them out.` }),
  });
  return list;
}

export const genericPack: DomainPack = {
  id: 'generic',
  version: 1,
  label: 'Any data',
  viewName: VIEW,
  // Always usable, but any specific pack that fits wins.
  fit: () => 0.15,
  roles: ROLES,
  draftFields,
  definitionFields: () => [],
  compileSelect,
  derivedColumns: [{ name: 'period_month', type: 'DATE', from: ['date'], meaning: 'First day of the month of the date column', grain: 'month' }],
  // Coordinates and parts of a date: a high one is not a lot of anything.
  notAmounts: '(^|[_\\s-])(lat|lng|lon|latitude|longitude|year|month|day|week|hour)$',
  viewFilters: [],
  impactMetric: () => ({ metric: 'Rows', unit: 'count', sql: `SELECT count(*) AS v FROM ${VIEW}` }),
  checks,
  measures,
  charts,
  kpis(brief) {
    const measure = valueOf(brief, 'measure');
    return [
      { id: 'rows', label: 'Rows', sql: 'count(*)', format: 'int', means: 'How many rows there are.', formula: 'Count of rows', grain: 'One row of the file', uses: [] },
      ...(measure ? [
        ...(averaged(measure) ? [] : [{ id: 'total', label: `Total ${measure}`, sql: `sum(${q(measure)})`, format: 'number' as const, means: `Every ${measure} added up.`, formula: `Sum of ${measure}`, grain: 'One row of the file', uses: ['measure'] }]),
        { id: 'average', label: `Average ${measure}`, sql: `avg(${q(measure)})`, format: 'number' as const, means: `The ${measure} of a typical row. Rows without one are left out.`, formula: `Sum of ${measure} ÷ rows that have one`, grain: 'One row of the file', uses: ['measure'] },
      ] : []),
    ];
  },
  suggestedQuestions(brief) {
    const date = valueOf(brief, 'date'), measure = valueOf(brief, 'measure'), category = valueOf(brief, 'category');
    return [
      ...(date ? [`How has ${measure ? `${averaged(measure) ? 'average' : 'total'} ${measure}` : 'the number of rows'} changed over time?`] : []),
      ...(category && measure ? [`Which ${category} has the highest ${averaged(measure) ? 'average' : 'total'} ${measure}?`] : []),
      ...(measure ? [`Are there unusual values of ${measure}?`] : []),
    ];
  },
  sqlExamples(brief) {
    const measure = valueOf(brief, 'measure'), category = valueOf(brief, 'category');
    return category
      ? [{ label: `Rows by ${category}`, sql: `SELECT ${q(category)}, count(*) AS rows${measure ? `,\n  round(sum(${q(measure)}), 2) AS total` : ''}\nFROM ${VIEW}\nGROUP BY 1\nORDER BY 2 DESC` }]
      : [{ label: 'First rows', sql: `SELECT *\nFROM ${VIEW}\nLIMIT 20` }];
  },
  promptNotes: '',
  samples: [],
};
