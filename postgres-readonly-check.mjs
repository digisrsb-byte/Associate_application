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

try {
  const result = await pool.query(
    "SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only"
  );

  console.log('POSTGRES CONNECTION: SUCCESS');
  console.log('DATABASE:', result.rows[0].database);
  console.log('READ ONLY:', result.rows[0].read_only);
} catch (error) {
  console.log('POSTGRES CONNECTION: FAILED');
  console.log('ERROR:', error.message);
} finally {
  await pool.end();
}
