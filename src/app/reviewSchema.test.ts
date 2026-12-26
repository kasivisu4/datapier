// The database checks a submitted review by the same schemas as the app. `SCHEMA=write` writes them into the migration,
// before it was ever run on a project; after that, a changed schema needs a new file.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LEFT_OUT_SCHEMA } from '../core/metadata';
import { REVIEW_SCHEMAS } from '../core/reviewArtifact';

const FILE = 'supabase/migrations/20261226033000_maker_and_checker.sql';
const PART = /-- schemas: start\n[^]*?-- schemas: end\n/;
const sql = `-- schemas: start
insert into private.review_schemas (name, schema) values
${Object.entries({ ...REVIEW_SCHEMAS, leftOut: LEFT_OUT_SCHEMA }).map(([name, json]) => `  ('${name}', $schema$${JSON.stringify(json)}$schema$)`).join(',\n')};
-- schemas: end
`;

it('are the ones in the database', () => {
  const file = readFileSync(FILE, 'utf8');
  if (process.env.SCHEMA === 'write') writeFileSync(FILE, file.replace(PART, () => sql));
  expect(readFileSync(FILE, 'utf8').match(PART)?.[0]).toBe(sql);
});
