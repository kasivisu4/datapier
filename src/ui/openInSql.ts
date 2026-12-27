import { run } from '../tools';

/** Put a query in the SQL tab and run it there. */
export async function openInSql(sql: string) {
  await run('sql.setText', { sql });
  await run('layout.openPanel', { panel: 'sql' });
  await run('sql.run', { sql });
}
