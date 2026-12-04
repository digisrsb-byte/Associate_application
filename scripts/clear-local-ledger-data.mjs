/**
 * Clear imported business ledger data from LOCAL Postgres only.
 * Does not touch users/logins or any remote/live database.
 */
import 'dotenv/config';
import pg from 'pg';

const url = process.env.DATABASE_URL || '';
const org = process.env.AUTH_ORGANIZATION_ID || '';

if (!url.includes('localhost') && !url.includes('127.0.0.1')) {
  console.error('REFUSED: DATABASE_URL is not local');
  process.exit(1);
}
if (!url.includes('it_gst_management_dev')) {
  console.error('REFUSED: expected it_gst_management_dev');
  process.exit(1);
}
if (!org) {
  console.error('REFUSED: AUTH_ORGANIZATION_ID missing');
  process.exit(1);
}

const countsSql = `
  SELECT
    (SELECT count(*)::int FROM it_clients WHERE organization_id = $1::uuid) AS it_clients,
    (SELECT count(*)::int FROM it_filings WHERE organization_id = $1::uuid) AS it_filings,
    (SELECT count(*)::int FROM gst_companies WHERE organization_id = $1::uuid) AS gst_companies,
    (SELECT count(*)::int FROM gst_filings WHERE organization_id = $1::uuid) AS gst_filings,
    (SELECT count(*)::int FROM gst_payments WHERE organization_id = $1::uuid) AS gst_payments,
    (SELECT count(*)::int FROM others_works WHERE organization_id = $1::uuid) AS others_works
`;

const client = new pg.Client({ connectionString: url });
await client.connect();

const before = await client.query(countsSql, [org]);
console.log('BEFORE', before.rows[0]);

await client.query('BEGIN');
try {
  await client.query('DELETE FROM gst_payments WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM gst_filings WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM gst_companies WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM it_filings WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM it_clients WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM others_works WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM assessment_years WHERE organization_id = $1::uuid', [org]);
  await client.query('DELETE FROM gst_months WHERE organization_id = $1::uuid', [org]);
  await client.query('COMMIT');
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
}

const after = await client.query(countsSql, [org]);
const users = await client.query('SELECT count(*)::int AS users_kept FROM users');
console.log('AFTER', { ...after.rows[0], ...users.rows[0] });
await client.end();
console.log('DONE local clear only (live untouched)');
