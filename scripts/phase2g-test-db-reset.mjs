/**
 * Phase 2G — reset disposable it_gst_management_test schema only.
 * Uses PG_AUTH_TEST_DATABASE_URL exclusively (never DATABASE_URL).
 * DROP SCHEMA public CASCADE + recreate; does not DROP DATABASE.
 */
import 'dotenv/config';
import pg from 'pg';
import {
  assertSafeDatabaseTarget,
  redactDatabaseUrl,
} from './db-safety.mjs';

const CONFIRM = 'it_gst_management_test';

async function main() {
  const target = assertSafeDatabaseTarget(process.env.PG_AUTH_TEST_DATABASE_URL, {
    allowedDatabases: [CONFIRM],
    missingMessage:
      'PG_AUTH_TEST_DATABASE_URL is missing. Phase 2G reset never falls back to DATABASE_URL.',
  });
  if (target.database !== CONFIRM) {
    throw new Error(
      `Refusing reset: database "${target.database}" is not ${CONFIRM}.`
    );
  }

  console.info(
    `[phase2g:reset] host=${target.host} database=${target.database} url=${redactDatabaseUrl(target.connectionString)}`
  );

  const client = new pg.Client(target.clientConfig);
  try {
    await client.connect();
    const db = (await client.query('SELECT current_database() AS db')).rows[0].db;
    if (db !== CONFIRM) {
      throw new Error(`Connected database is "${db}", expected "${CONFIRM}".`);
    }
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    await client.query('GRANT ALL ON SCHEMA public TO PUBLIC');
    console.info('[phase2g:reset] public schema recreated (empty).');
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(`[phase2g:reset] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
