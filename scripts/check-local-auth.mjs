import 'dotenv/config';
import pg from 'pg';

const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const tables = await c.query(
  `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`
);
console.log('tables:', tables.rows.map((r) => r.table_name).join(', '));

try {
  const o = await c.query('SELECT id, name FROM organizations');
  console.log('orgs:', o.rows);
} catch (e) {
  console.log('orgs err:', e.message);
}

try {
  const m = await c.query(
    `SELECT m.organization_id, m.user_id, m.role, u.email
     FROM organization_members m
     JOIN users u ON u.id = m.user_id`
  );
  console.log('members:', m.rows);
} catch (e) {
  console.log('members err:', e.message);
}

const org = process.env.AUTH_ORGANIZATION_ID;
console.log('AUTH_ORGANIZATION_ID', org);
await c.end();
