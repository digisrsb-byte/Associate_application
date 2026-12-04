import 'dotenv/config';
import pg from 'pg';
import { buildPgClientConfig } from './scripts/db-safety.mjs';

const built = buildPgClientConfig(process.env.DATABASE_URL, {
  requireSsl: false
});

const pool = new pg.Pool({
  connectionString: built.connectionString,
  ...(built.ssl ? { ssl: built.ssl } : {}),
  connectionTimeoutMillis: 8000,
  max: 1
});

const tables = [
  'organizations',
  'users',
  'organization_members',
  'sessions',
  'it_clients',
  'it_filings',
  'gst_companies',
  'gst_filings',
  'gst_months',
  'gst_payments',
  'assessment_years'
];

try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');

    console.log('READ-ONLY RECORD COUNTS:');
    for (const table of tables) {
      const result = await client.query(
        `SELECT COUNT(*)::int AS total FROM public."${table}"`
      );
      console.log(`${table}: ${result.rows[0].total}`);
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  console.log('CHECK FAILED:', error.message);
} finally {
  await pool.end();
}
