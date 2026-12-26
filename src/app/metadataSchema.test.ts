// The database checks what is stored by the same schema as the app. `SCHEMA=write` makes its file again, before it was
// ever run on a project; after that, a changed schema needs a new file.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { METADATA_SCHEMA } from '../core/metadata';

const FILE = 'supabase/migrations/20261226010100_metadata_schema.sql';
const sql = `-- What the metadata of a Data Product may hold. Written from src/core/metadata.ts by src/app/metadataSchema.test.ts.
insert into private.metadata_schemas (v, schema) values (1, $schema$${JSON.stringify(METADATA_SCHEMA)}$schema$)
on conflict (v) do update set schema = excluded.schema;
`;

it('is the one in the database', () => {
  if (process.env.SCHEMA === 'write') writeFileSync(FILE, sql);
  expect(readFileSync(FILE, 'utf8')).toBe(sql);
});
