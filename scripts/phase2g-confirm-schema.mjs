import 'dotenv/config';
import pg from 'pg';
import { assertSafeDatabaseTarget } from './db-safety.mjs';

const CONFIRM = 'it_gst_management_test';
const t = assertSafeDatabaseTarget(process.env.PG_AUTH_TEST_DATABASE_URL, {
  allowedDatabases: [CONFIRM],
  missingMessage: 'PG_AUTH_TEST_DATABASE_URL missing',
});
const c = new pg.Client(t.clientConfig);
await c.connect();
const db = (await c.query('SELECT current_database() AS db')).rows[0].db;
if (db !== CONFIRM) throw new Error(`wrong db ${db}`);
const m = await c.query('SELECT id FROM schema_migrations ORDER BY id');
console.log('schema_migrations=' + m.rows.map((r) => r.id).join(','));
const cols = await c.query(
  `SELECT column_name
   FROM information_schema.columns
   WHERE table_name = 'gst_filings'
     AND column_name IN ('payments_present', 'legacy_received')
   ORDER BY column_name`
);
console.log(
  'gst_filings_option_d_cols=' + cols.rows.map((r) => r.column_name).join(',')
);
const counts = await c.query(
  `SELECT
     (SELECT COUNT(*)::int FROM gst_companies) AS gst_companies,
     (SELECT COUNT(*)::int FROM gst_filings) AS gst_filings,
     (SELECT COUNT(*)::int FROM gst_payments) AS gst_payments,
     (SELECT COUNT(*)::int FROM it_clients) AS it_clients,
     (SELECT COUNT(*)::int FROM it_filings) AS it_filings`
);
console.log(JSON.stringify(counts.rows[0]));
await c.end();
