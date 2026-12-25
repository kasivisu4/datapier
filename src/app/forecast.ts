// A forecast, start to finish: read the measure's past from the Brief's view, let the model runner predict, show the
// card. No language model writes SQL or a number here: it only names the measure.
import { valueOf } from '../core/brief';
import { dateCastSql, dateTextSql } from '../core/dialect';
import { agesOn, csvOf, evenSeries, limitsOf, pointLines, valueText, type ForecastPoint } from '../core/forecast';
import { quoteIdent, type Measure } from '../core/pack';
import { guardedQuery } from '../engine/duckdb';
import { callRunner, saveSnapshot } from './runner';
import { answerScope, brief, pack, readableTables, showForecast, useApp } from './store';

interface Predicted { predicted: number; low: number; high: number }
interface SeriesResult { method: string; rows: Predicted[]; autogluon: 'ran' | 'failed' | 'too short'; test: { tried_on: number; typical_miss: number; typical_miss_of_last_value: number; typical_miss_of_autogluon?: number; typical_miss_of_simple?: number; simple?: string } }
interface AgeResult { rows: (Predicted & { age: number; seen: number | null })[]; groups: number; test: { typical_miss: number; typical_miss_of_overall_share: number } }

const num = (v: unknown) => (v == null ? null : Number(v));
const DAY = '%Y-%m-%d';
const numbers = (names: string[], rows: (number | null)[][]) => saveSnapshot(names.map((name) => ({ name, type: 'number' })), csvOf(rows));

async function rowsOf(sql: string, title: string, wrap?: (body: string) => string) {
  const r = await guardedQuery(sql, readableTables(), `Forecast: ${title}`, 5000, wrap);
  if (!r.ok) throw new Error(`The past values could not be read: ${r.reason}`);
  return r.rows;
}

/** The date column behind the pack's months, as a date. A definition may name the role that holds it. */
function dayOf(from: string): string | null {
  const b = brief(), named = valueOf(b, from);
  const column = named && b.fields[named] ? valueOf(b, named) : named;
  if (!column) return null;
  const type = useApp.getState().profile?.columns.find((c) => c.name === column)?.type ?? '';
  return dateCastSql(/DATE|TIMESTAMP/i.test(type) ? quoteIdent(column) : `CAST(${quoteIdent(column)} AS VARCHAR)`, true);
}

export async function forecast(question: string, id: string, periods: number) {
  const p = pack(), measure = p.measures(brief()).find((m) => m.id === id)!;
  const month = p.derivedColumns.find((c) => c.grain === 'month');
  if (!month || !dayOf(month.from[0])) throw new Error('This data has no date to follow over time, so nothing can be predicted.');
  return measure.matures ? byAge(question, measure, measure.matures, month.name) : ahead(question, measure, month.name, dayOf(month.from[0])!, periods);
}

/** Continue the measure month by month (or by quarter or year, when that is all the data has). */
async function ahead(question: string, m: Measure, month: string, day: string, periods: number) {
  const sql = `SELECT ${dateTextSql(month, DAY)} AS period, ${m.sql} AS value, ${dateTextSql(`max(${day})`, DAY)} AS last_day\nFROM ${p()}\nWHERE ${month} IS NOT NULL\nGROUP BY 1\nORDER BY 1`;
  const scope = answerScope(sql, true), percent = m.unit === '%';
  const read = await rowsOf(sql, m.label, scope.wrap);
  const s = evenSeries(read.map((r) => ({ month: String(r.period), value: num(r.value), last: r.last_day == null ? null : String(r.last_day) })), !!m.additive);
  const r = await callRunner<SeriesResult>('forecast', { data: await numbers(['value'], s.values.map((v) => [v])), periods, season: s.season, ...limitsOf(s.values, percent) });

  // A count has no decimals; its range is rounded outwards.
  const whole = m.unit === 'count';
  const next = r.rows.map(({ predicted, low, high }, i): ForecastPoint => ({ x: s.next(i + 1), ...(whole ? { predicted: Math.round(predicted), low: Math.floor(low), high: Math.ceil(high) } : { predicted, low, high }) }));
  // Enough of the past to judge by, and few enough that the predicted part stays readable.
  const points = [...s.labels.map((x, i): ForecastPoint => ({ x, ...(s.values[i] == null ? {} : { actual: s.values[i]! }) })).slice(-Math.max(24, 2 * periods)), ...next];
  const plain = r.method === 'last value';
  const how = plain ? 'Nothing did better on the past than repeating the last value, so that is the prediction.' : `Predicted from the past values by ${r.method}.`;
  const left = s.leftOut ? ` ${s.leftOut} is unfinished and was left out.` : '';
  const off = (name: string, miss?: number) => (miss == null ? [] : [`${name}: ${valueText(miss, percent)}`]);
  const others = [
    ...(r.method === 'AutoGluon' ? off(r.test.simple!, r.test.typical_miss_of_simple) : off('AutoGluon', r.test.typical_miss_of_autogluon)),
    ...(plain || r.test.simple === 'last value' ? [] : off('repeating the last value', r.test.typical_miss_of_last_value)),
  ];
  const test = `Tried on ${r.test.tried_on} past points, it was typically off by ${valueText(r.test.typical_miss, percent)}.${others.length ? ` How far off the others were: ${others.join('; ')}.` : ''}${r.autogluon === 'failed' ? ' AutoGluon could not run.' : ''}`;
  const unit = ({ 1: 'month', 3: 'quarter', 12: 'year' } as Record<number, string>)[s.step] ?? 'period';
  const answer = showForecast(question, {
    title: `${m.label}: next ${periods === 1 ? unit : `${periods} ${unit}s`}, predicted`, sql, explanation: how + left,
    forecast: { points, xLabel: unit, yLabel: m.axis ?? m.label, percent, test }, filtered: scope.filtered,
  });
  const sum = (list: (number | null)[]) => list.reduce<number>((t, v) => t + (v ?? 0), 0);
  return {
    answer, note: `${how} The range in brackets should hold 8 times out of 10.`, ...(scope.filtered ? { filtered: scope.filtered } : {}),
    rows: [
      `Last actual, ${s.labels.at(-1)}: ${valueText(s.values.at(-1)!, percent)}`,
      ...(m.additive && periods > 1 ? [`All ${periods} predicted together: ${valueText(sum(next.map((x) => x.predicted!)), percent)}; the ${periods} before them: ${valueText(sum(s.values.slice(-periods)), percent)}`] : []),
      test, ...(left ? [left.trim()] : []), ...pointLines(next, percent),
    ],
  };
}

const AGES = [3, 6, 9, 12, 18, 24, 36, 48, 60];

/** A measure that grows as rows get older: what a new group will show at each age, never "the next month's value". */
async function byAge(question: string, m: Measure, { base, hits, asOf, since }: NonNullable<Measure['matures']>, month: string) {
  const sql = `SELECT ${dateTextSql(month, DAY)} AS period, ${base} AS base, ${hits} AS hits\nFROM ${p()}\nWHERE ${month} IS NOT NULL\nGROUP BY 1\nORDER BY 1`;
  const scope = answerScope(sql, true);
  const [read, [made]] = await Promise.all([rowsOf(sql, m.label, scope.wrap), rowsOf(`SELECT ${dateTextSql(asOf.of, DAY)} AS day FROM ${asOf.from}`, 'the day the data was made')]);
  if (made?.day == null) throw new Error('The day this data was made is unknown, so its ages are too.');
  const ages = agesOn(String(made.day), read.map((r) => String(r.period)));
  const r = await callRunner<AgeResult>('rate_by_age', { data: await numbers(['age', 'base', 'hits'], read.map((x, i) => [ages[i], num(x.base), num(x.hits)])), ages: AGES });

  const points = r.rows.map((x): ForecastPoint => ({ x: `${x.age} months`, predicted: x.predicted * 100, low: x.low * 100, high: x.high * 100, ...(x.seen == null ? {} : { actual: x.seen * 100 }) }));
  const how = `Newer months only look lower because less time has passed, so this goes by ${since}, learned from all months together. It assumes new ones will behave like past ones, which this data can't show.`;
  const test = `For a month it had not seen, it was typically off by ${(r.test.typical_miss * 100).toFixed(1)} points; using one overall rate for every month would be off by ${(r.test.typical_miss_of_overall_share * 100).toFixed(1)} points.`;
  const answer = showForecast(question, {
    title: `${m.label} by ${since}, predicted`, sql, explanation: how,
    forecast: { points, xLabel: since, yLabel: m.axis ?? m.label, percent: true, test }, filtered: scope.filtered,
  });
  return {
    answer, note: `By ${since}, not by calendar month or year: "12 months" is what a new month's rows will show once they are 12 months old. ${how}`, ...(scope.filtered ? { filtered: scope.filtered } : {}),
    rows: pointLines(points.filter((x) => [6, 12, 24, 36, 60].includes(parseInt(x.x))), true).concat(test),
  };
}

const p = () => pack().viewName;
