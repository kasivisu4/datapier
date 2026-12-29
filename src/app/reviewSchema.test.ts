// The database checks what is stored by the same schemas as the app. `SCHEMA=write` writes them into the newest migration
// that has any, before it was ever run on a project; after that, a changed schema needs a new file, named here.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CONTRACT_SCHEMAS } from '../core/contract';
import { DISCUSSION_SCHEMAS } from '../core/discussion';
import { FLAG_SCHEMAS } from '../core/flags';
import { LEFT_OUT_SCHEMA, METADATA_SCHEMA } from '../core/metadata';
import { REGISTRY_SCHEMAS } from '../core/registry';
import { REVIEW_SCHEMAS } from '../core/reviewArtifact';
import { MEASURE_SCHEMAS } from '../core/sharedMeasures';

const FILE = 'supabase/migrations/20261228230000_datasets_registry.sql';
const PART = /-- schemas: start\n[^]*?-- schemas: end\n/;
const sql = `-- schemas: start
insert into private.metadata_schemas (v, schema) values (1, $schema$${JSON.stringify(METADATA_SCHEMA)}$schema$)
  on conflict (v) do update set schema = excluded.schema;
insert into private.review_schemas (name, schema) values
${Object.entries({ ...REVIEW_SCHEMAS, leftOut: LEFT_OUT_SCHEMA, ...FLAG_SCHEMAS, ...MEASURE_SCHEMAS, ...CONTRACT_SCHEMAS, ...DISCUSSION_SCHEMAS, ...REGISTRY_SCHEMAS }).map(([name, json]) => `  ('${name}', $schema$${JSON.stringify(json)}$schema$)`).join(',\n')}
  on conflict (name) do update set schema = excluded.schema;
-- schemas: end
`;

it('are the ones in the database', () => {
  const file = readFileSync(FILE, 'utf8');
  if (process.env.SCHEMA === 'write') writeFileSync(FILE, file.replace(PART, () => sql));
  expect(readFileSync(FILE, 'utf8').match(PART)?.[0]).toBe(sql);
});
