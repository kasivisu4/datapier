// The contract between the domain-neutral core and a Domain pack.
// Everything field-specific (names, Definitions, metrics, charts, prompts, sample data)
// lives behind this interface. The core, engine and UI never name a domain.
import type { Brief, BriefField, CheckResult, DatasetProfile } from './types';

/** The table every loaded file becomes. Never changed after loading. */
export const RAW_TABLE = 'raw';

export type ColumnKind = 'date' | 'number' | 'text' | 'any';

export interface RoleSpec {
  id: string;
  label: string;
  kind: ColumnKind;
  /** Column-name patterns used for the rule-based draft. */
  patterns: RegExp[];
  affectsNumbers: boolean;
}

export interface DerivedColumn {
  name: string;
  type: string;
  /** The Brief fields that decide it. */
  from: string[];
  meaning: string;
}

export interface CheckSpec {
  id: string;
  label: string;
  /** Returns one row. */
  sql: string;
  evaluate: (row: Record<string, unknown>) => Omit<CheckResult, 'id' | 'label'>;
}

/** A chart from the Chart catalog. The core turns it into a Mosaic spec. */
export type CatalogChart =
  | { type: 'line-over-time'; x: string; y: string; yLabel: string }
  | { type: 'bar-by-category'; x: string; y: string; yLabel: string }
  | { type: 'ranked-bars'; y: string; x: string; xLabel: string }
  | { type: 'histogram'; x: string; xLabel: string };

export interface PackChart {
  id: string;
  title: string;
  /** Brief fields this chart depends on, for its trust label. */
  uses: string[];
  chart: CatalogChart;
}

export interface Kpi {
  label: string;
  /** An aggregate SQL expression over the view. */
  sql: string;
  format: 'int' | 'money' | 'pct' | 'number';
}

export interface ImpactMetric {
  metric: string;
  unit: '%' | 'count';
  /** One row with a column `v`, read from the view. */
  sql: string;
}

export interface DomainPack {
  id: string;
  label: string;
  /** Name of the view compiled from the Brief, e.g. what one row is. */
  viewName: string;
  /** 0..1: how well this pack fits the profiled data. */
  fit(profile: DatasetProfile): number;
  roles: RoleSpec[];
  draftFields(profile: DatasetProfile): BriefField[];
  /** Definitions depend on which roles are mapped. */
  definitionFields(roles: Record<string, string | null>, profile: DatasetProfile): BriefField[];
  /** The SELECT behind the view. Every chart, Check and question reads the view. */
  compileSelect(brief: Brief): string;
  derivedColumns: DerivedColumn[];
  /** Brief fields that decide which rows are in the view at all. */
  viewFilters: string[];
  impactMetric(fieldId: string): ImpactMetric;
  checks(brief: Brief): CheckSpec[];
  charts(brief: Brief): PackChart[];
  kpis(brief: Brief): Kpi[];
  /** Plain-sentence summary: one query, then sentences built from its single row. */
  summary(brief: Brief): { sql: string; sentences: (row: Record<string, unknown>) => string[] };
  suggestedQuestions(brief: Brief): string[];
  sqlExamples(brief: Brief): { label: string; sql: string }[];
  /** Extra guidance for the model, e.g. which formula to use for a rate. */
  promptNotes: string;
  /** `url` is a path inside public/, without a leading slash. */
  samples: { label: string; description: string; fileName: string; url: string }[];
}

export const quoteIdent = (col: string) => `"${col.replaceAll('"', '""')}"`;
