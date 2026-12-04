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
  const result = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);

  console.log('DATABASE TABLES:');
  for (const row of result.rows) console.log(row.table_name);
} catch (error) {
  console.log('QUERY FAILED:', error.message);
} finally {
  await pool.end();
}
