// Runs a pipeline (core/pipeline.ts) on whichever engine it is handed, counts what each step does, and refuses to land a
// table whose numbers would be wrong. What is open stays as it was until the new table is complete.
import { quoteIdent, RAW_TABLE } from '../core/pack';
import { compilePipeline, isPostJoin, joinedSql, lostSql, PipelineError, repeatsSql, rowsSql, sourceTable, truncated, unmatchedSql, type BuildReport, type Pipeline, type Stage, type StepReport } from '../core/pipeline';
import { sharedColumns, type SharedColumn } from '../core/share';
import { silverProblem } from '../core/silver';

interface Engine {
  query(sql: string, source: string): Promise<Record<string, unknown>[]>;
  exec(sql: string, source: string): Promise<void>;
  guardedQuery(sql: string, tables: string[], source: string, limit: number, scope: (body: string) => string): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false; reason: string }>;
}

/** Gold, until it takes the place of what is open. */
const NEXT = 'gold_next';
/** A typed query that makes more rows than this many times what it reads is a join gone wrong, and would fill the memory. */
const MOST_ROWS = 10;
const LOG = 'Pipeline';

export function pipelines({ query, exec, guardedQuery }: Engine) {
  const one = async (sql: string) => (await query(sql, LOG))[0] ?? {};
  const rowsOf = async (table: string) => Number((await one(rowsSql(table))).n);
  const shape = async (of: string): Promise<SharedColumn[]> => (await query(`DESCRIBE ${of}`, LOG)).map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
  const plain = (e: unknown) => (e instanceof PipelineError ? e.message : (e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, '').split('\n')[0]);

  /** The tables a pipeline reads are here, with the columns it was made for. */
  async function sources(p: Pipeline): Promise<BuildReport['sources']> {
    const out: BuildReport['sources'] = [];
    for (const src of p.sources) {
      const table = sourceTable(src.id), has = await shape(table).catch(() => { throw new PipelineError(`${src.name} isn't open. Open it again.`); });
      if (JSON.stringify(has.map((c) => [c.name, c.type])) !== JSON.stringify(src.columns.map((c) => [c.name, c.type]))) throw new PipelineError(`The columns of ${src.name} aren't the ones this was made for. Open it again.`);
      const rows = await rowsOf(table), cut = p.gold.steps.some((x) => !isPostJoin(x)) ? truncated(src, rows) : null;
      if (cut) throw new PipelineError(cut);
      out.push({ id: src.id, name: src.name, rows });
    }
    return out;
  }

  /** The SQL someone typed, on the rows of the step before it. It may read only those, and has to give back their columns. */
  async function guard(stage: Stage, rowsIn: number) {
    const input = `WITH "input" AS (SELECT * FROM ${quoteIdent(stage.reads[0])})`, whole = `${input} SELECT * FROM (\n${stage.typed}\n) AS q`;
    const checked = await guardedQuery(stage.typed!, ['input'], 'Pipeline query', 1, () => whole);
    if (!checked.ok) throw new PipelineError(checked.reason, stage.id);
    const problem = silverProblem(await shape(quoteIdent(stage.reads[0])), await shape(whole))?.replace('column of the file: start with SELECT * FROM raw', 'column: start with SELECT * FROM input').replace('of the file', 'it reads');
    if (problem) throw new PipelineError(problem, stage.id);
    const most = Math.max(rowsIn * MOST_ROWS, 1000);
    if (Number((await one(`SELECT count(*) AS n FROM (SELECT 1 FROM (${whole}) LIMIT ${most + 1})`)).n) > most) throw new PipelineError(`It makes more than ${MOST_ROWS} times the rows it reads. Look at its joins.`, stage.id);
  }

  /** Makes the view of each step, counting as it goes. Stops at the first that would give wrong numbers. `made`: the views, to close later. */
  async function run(stages: Stage[], report: BuildReport, made: string[]) {
    const rows = new Map<string, number>();
    const count = async (table: string) => { if (!rows.has(table)) rows.set(table, await rowsOf(table)); return rows.get(table)!; };
    for (const stage of stages) {
      const step: StepReport = { id: stage.id, op: stage.op, source: stage.source, says: stage.says, rowsIn: 0, rowsOut: 0, ...(stage.gaps?.length ? { gaps: stage.gaps } : {}) };
      const stop = (message: string) => { throw new PipelineError(message, stage.id, { ...report, steps: [...report.steps, step] }); };
      try {
        // A lookup never adds rows, so what goes in is the table it adds to.
        for (const t of stage.lookup ? [stage.lookup.left] : stage.reads) step.rowsIn += await count(t);
        if (stage.lookup) {
          const { left, right, on, expect } = stage.lookup;
          for (const [table, keys] of [[right, on.map((o) => o.right)], ...(expect === 'one-to-one' ? [[left, on.map((o) => o.left)]] : [])] as [string, string[]][]) {
            const r = await one(repeatsSql(table, keys));
            if (!Number(r.keys)) continue;
            // How many keys are repeated says little of the harm: what counts is the rows that find them.
            const joined = table === right ? Number((await one(joinedSql(stage.lookup))).n) : step.rowsIn, added = joined - step.rowsIn, said = (n: number) => n.toLocaleString('en-US');
            [step.repeated, step.extra, step.rowsOut] = [Number(r.keys), added, joined];
            const many = step.repeated === 1 ? '1 key is' : `${said(step.repeated)} keys are`;
            stop(table === right
              ? `${many} there more than once in the table looked up (${keys.join(' + ')})${added ? `, so ${said(step.rowsIn)} rows would become ${said(joined)} (+${said(added)}) and be counted twice` : '. No row finds one of them now, but one that does would be counted twice'}. Keep one row for each key first, or match on more columns.`
              : `${many} there more than once in the rows so far (${keys.join(' + ')}), but one row for each was expected. If several rows may find the same one, say so.`);
          }
          step.unmatched = Number((await one(unmatchedSql(stage.lookup))).n);
        }
        if (stage.typed) await guard(stage, step.rowsIn);
        if (stage.cast) step.lost = Number((await one(lostSql(stage.reads[0], stage.cast))).n);
        await exec(`CREATE OR REPLACE VIEW ${quoteIdent(stage.table)} AS ${stage.sql}`, LOG);
        made.push(stage.table);
        step.rowsOut = await count(stage.table);
        if (stage.lookup && step.rowsOut !== step.rowsIn) stop(`It would turn ${step.rowsIn.toLocaleString('en-US')} rows into ${step.rowsOut.toLocaleString('en-US')}.`);
        if (stage.op === 'union' && step.rowsOut !== step.rowsIn) stop('Rows went missing while they were added together.');
      } catch (e) {
        if (e instanceof PipelineError && e.report) throw e;
        stop(plain(e));
      }
      report.steps.push(step);
    }
  }
  /** The last view first, since it reads the ones before it. */
  const close = async (made: string[]) => { for (const v of [...made].reverse()) await exec(`DROP VIEW IF EXISTS ${quoteIdent(v)}`, LOG).catch(() => {}); };

  /** Builds Gold beside what is open. `landPipeline` puts it in place. */
  async function buildPipeline(p: Pipeline): Promise<BuildReport> {
    const compiled = compilePipeline(p), report: BuildReport = { sources: await sources(p), steps: [], rows: 0 }, made: string[] = [];
    try {
      await run(compiled.stages, report, made);
      await exec(`CREATE OR REPLACE TABLE ${NEXT} AS ${compiled.sql}`, 'Build the combined table');
      report.rows = await rowsOf(NEXT);
      if (!report.rows) throw new PipelineError('No rows are left.', undefined, report);
      if (p.gold.grain.length) {
        const r = await one(repeatsSql(NEXT, p.gold.grain)), n = Number(r.keys);
        if (n) throw new PipelineError(`${p.gold.grain.join(' + ')} doesn't name one row: ${n === 1 ? '1 value is' : `${n.toLocaleString('en-US')} values are`} there more than once.`, undefined, report);
      }
      return report;
    } catch (e) {
      await dropPipeline();
      throw e instanceof PipelineError ? e : new PipelineError(plain(e), undefined, report);
    } finally { await close(made); }
  }
  /** Gold takes the place of the table the charts read. */
  async function landPipeline(): Promise<void> {
    await exec(`DROP TABLE IF EXISTS ${RAW_TABLE}`, LOG);
    await exec(`ALTER TABLE ${NEXT} RENAME TO ${RAW_TABLE}`, LOG);
  }
  const dropPipeline = () => exec(`DROP TABLE IF EXISTS ${NEXT}`, LOG).catch(() => {});

  /** One source after its own steps, for as long as `use` takes: to count what they do, or to copy it. */
  async function withSilver<T>(p: Pipeline, source: string, use: (table: string, report: BuildReport) => Promise<T>): Promise<T> {
    const alone: Pipeline = { ...p, sources: p.sources.filter((x) => x.id === source), silver: p.silver.filter((x) => x.source === source), gold: { grain: [], from: source, steps: [], columns: [] } };
    const compiled = compilePipeline(alone), report: BuildReport = { sources: await sources(alone), steps: [], rows: 0 }, made: string[] = [];
    try {
      await run(compiled.stages, report, made);
      report.rows = await rowsOf(compiled.table);
      if (!report.rows) throw new PipelineError('No rows are left.', undefined, report);
      return await use(compiled.table, report);
    } finally { await close(made); }
  }

  /**
   * Keeps the rows of `from` as a source, beside the table the charts read. A type a kept copy can't carry (a list, a
   * struct) becomes text now, so that the source is the same after a reload.
   */
  async function holdSource(id: string, from: string = RAW_TABLE): Promise<SharedColumn[]> {
    const table = sourceTable(id), has = await shape(from), columns = sharedColumns(has);
    if (from !== table || columns.some((c, i) => c.type !== has[i].type)) {
      await exec(`CREATE OR REPLACE TABLE ${table} AS SELECT ${columns.map((c) => `CAST(${quoteIdent(c.name)} AS ${c.type}) AS ${quoteIdent(c.name)}`).join(', ')} FROM ${from}`, 'Keep a source');
    }
    return columns;
  }
  /** One source on its own takes the place of the table the charts read. */
  const landSource = (id: string) => exec(`CREATE OR REPLACE TABLE ${RAW_TABLE} AS SELECT * FROM ${sourceTable(id)}`, LOG);
  /** Lets go of every source but these. */
  async function dropSources(keep: readonly string[] = []): Promise<void> {
    const kept = new Set(keep.map(sourceTable));
    for (const { t } of await query("SELECT table_name AS t FROM duckdb_tables() WHERE starts_with(table_name, 'src_')", LOG)) {
      if (!kept.has(String(t))) await exec(`DROP TABLE IF EXISTS ${quoteIdent(String(t))}`, LOG);
    }
  }

  return { buildPipeline, landPipeline, dropPipeline, withSilver, holdSource, landSource, dropSources };
}
