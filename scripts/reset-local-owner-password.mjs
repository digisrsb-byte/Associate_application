/**
 * LOCAL ONLY: reset owner password to .env QA_PASSWORD (or LOCAL_PG_DEV file).
 * Refuses non-localhost databases.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { hashSecret } from '../authCrypto.ts';

const url = process.env.DATABASE_URL || '';
const org = process.env.AUTH_ORGANIZATION_ID || '';
const email = (process.env.QA_EMAIL || 'admin@srsbassociate.com').trim().toLowerCase();
const password = String(process.env.QA_PASSWORD || '').trim();

if (!url.includes('localhost') && !url.includes('127.0.0.1')) {
  console.error('REFUSED: DATABASE_URL is not local');
  process.exit(1);
}
if (!url.includes('it_gst_management_dev')) {
  console.error('REFUSED: expected it_gst_management_dev');
  process.exit(1);
}
if (!password) {
  console.error('REFUSED: QA_PASSWORD missing in .env');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();

const cols = await client.query(
  `SELECT column_name FROM information_schema.columns
   WHERE table_schema='public' AND table_name='users'
   ORDER BY ordinal_position`
);
console.log('users columns:', cols.rows.map((r) => r.column_name).join(', '));

const users = await client.query(
  `SELECT id, email, created_at, updated_at FROM users ORDER BY email`
);
console.log('users before:', users.rows);

const hashed = hashSecret(password);
const colNames = new Set(cols.rows.map((r) => r.column_name));

let sql;
let params;
if (colNames.has('password_hash') && colNames.has('password_salt')) {
  const clearLock = colNames.has('failed_login_count')
    ? ', failed_login_count = 0, locked_until = NULL'
    : '';
  sql = `UPDATE users
          SET password_hash = $1, password_salt = $2, updated_at = NOW()
          ${clearLock}
          WHERE lower(email) = $3
          RETURNING id, email`;
  params = [hashed.hash, hashed.salt, email];
} else {
  console.error('Unknown users password columns');
  await client.end();
  process.exit(1);
}

const updated = await client.query(sql, params);
console.log('updated:', updated.rows);
if (!updated.rowCount) {
  console.error('No user matched email', email);
  await client.end();
  process.exit(1);
}

// Keep local owners file in sync for humans
const ownersPath = path.join('data', 'LOCAL_PG_DEV_OWNERS.txt');
const body = [
  'LOCAL PostgreSQL development owners (gitignored).',
  'database=it_gst_management_dev',
  `organization_id=${org}`,
  `owner_a_email=${email}`,
  `owner_a_password=${password}`,
  'Do not commit this file.',
  '',
].join('\n');
fs.writeFileSync(ownersPath, body, 'utf8');
console.log('Wrote', ownersPath);
console.log('DONE local password reset only (live untouched)');
await client.end();
