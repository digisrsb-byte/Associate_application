/**
 * Phase 2G — failure-safety on disposable it_gst_management_test only.
 * Uses PG_AUTH_TEST_DATABASE_URL exclusively. Does not alter a successful dataset
 * when run on an empty migrated DB before the good import.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { loadPortalEncryptionKey } from '../portalCrypto.ts';
import {
  BUSINESS_TABLES,
  assertSafeDatabaseTarget,
  projectRoot,
  redactDatabaseUrl,
  tableExists,
} from './db-safety.mjs';
import { buildImportRows, summarizeLedger } from './ledger-pg-shared.mjs';

const CONFIRM = 'it_gst_management_test';
const FIXTURE_DIR = path.join(projectRoot(), 'tests', 'fixtures', 'phase2g');

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8'));
}

async function businessRowCounts(client) {
  const out = {};
  for (const table of BUSINESS_TABLES) {
    if (!(await tableExists(client, table))) {
      out[table] = 'MISSING';
      continue;
    }
    const n = Number(
      (await client.query(`SELECT COUNT(*)::bigint AS n FROM ${table}`)).rows[0].n
    );
    out[table] = n;
  }
  return out;
}

function assertAllEmpty(counts, label) {
  const bad = Object.entries(counts).filter(
    ([, n]) => n !== 0 && n !== 'MISSING'
  );
  if (bad.length) {
    throw new Error(
      `${label}: unexpected rows ${bad.map(([t, n]) => `${t}=${n}`).join(', ')}`
    );
  }
}

async function main() {
  const target = assertSafeDatabaseTarget(process.env.PG_AUTH_TEST_DATABASE_URL, {
    allowedDatabases: [CONFIRM],
    missingMessage:
      'PG_AUTH_TEST_DATABASE_URL is missing. Phase 2G failure-safety never falls back to DATABASE_URL.',
  });
  if (target.database !== CONFIRM) {
    throw new Error(`Refusing: database "${target.database}" is not ${CONFIRM}.`);
  }

  console.info(
    `[phase2g:fail] host=${target.host} database=${target.database} url=${redactDatabaseUrl(target.connectionString)}`
  );

  const keyStatus = loadPortalEncryptionKey();
  if (!keyStatus.ok) {
    throw new Error(`PORTAL_PASSWORD_ENCRYPTION_KEY is ${keyStatus.reason}.`);
  }

  const results = [];

  // 1) Duplicate payment IDs — fail closed before DB writes
  try {
    buildImportRows(loadJson('bad-duplicate-payment-id.json'), keyStatus.key, 'phase2g');
    results.push({ case: 'duplicate_payment_id', ok: false, detail: 'did not throw' });
  } catch (err) {
    results.push({
      case: 'duplicate_payment_id',
      ok: /Duplicate GST payment id/i.test(String(err.message || err)),
      detail: String(err.message || err).slice(0, 160),
    });
  }

  // 2) Duplicate idempotency keys
  try {
    buildImportRows(loadJson('bad-duplicate-idempotency.json'), keyStatus.key, 'phase2g');
    results.push({ case: 'duplicate_idempotency', ok: false, detail: 'did not throw' });
  } catch (err) {
    results.push({
      case: 'duplicate_idempotency',
      ok: /idempotency/i.test(String(err.message || err)),
      detail: String(err.message || err).slice(0, 160),
    });
  }

  // 3) Invalid company reconciliation
  try {
    summarizeLedger(loadJson('bad-reconciliation.json'));
    results.push({ case: 'bad_reconciliation', ok: false, detail: 'did not throw' });
  } catch (err) {
    results.push({
      case: 'bad_reconciliation',
      ok: /totalReceived/i.test(String(err.message || err)),
      detail: String(err.message || err).slice(0, 160),
    });
  }

  const client = new pg.Client(target.clientConfig);
  try {
    await client.connect();
    const db = (await client.query('SELECT current_database() AS db')).rows[0].db;
    if (db !== CONFIRM) {
      throw new Error(`Connected database is "${db}", expected "${CONFIRM}".`);
    }

    const before = await businessRowCounts(client);
    assertAllEmpty(before, 'pre-partial-insert');

    // 4) Simulated mid-import failure: insert then ROLLBACK; no partial data
    await client.query('BEGIN');
    try {
      await client.query(
        `INSERT INTO organizations (name) VALUES ('phase2g-partial')`
      );
      const orgId = (
        await client.query(`SELECT id FROM organizations LIMIT 1`)
      ).rows[0].id;
      await client.query(
        `INSERT INTO assessment_years (organization_id, label) VALUES ($1, 'AY 2099-00')`,
        [orgId]
      );
      throw new Error('phase2g intentional rollback');
    } catch (err) {
      await client.query('ROLLBACK');
      if (!/intentional rollback/i.test(String(err.message || err))) {
        throw err;
      }
    }

    const after = await businessRowCounts(client);
    assertAllEmpty(after, 'post-rollback');
    results.push({
      case: 'failed_import_no_partial',
      ok: true,
      detail: 'BEGIN/insert/ROLLBACK left all business tables empty',
    });
  } finally {
    await client.end().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.info(
      `[phase2g:fail] ${r.ok ? 'PASS' : 'FAIL'} case=${r.case} detail=${r.detail}`
    );
  }
  if (failed.length) {
    throw new Error(`${failed.length} failure-safety case(s) did not pass.`);
  }
  console.info('[phase2g:fail] All failure-safety cases passed.');
}

main().catch((err) => {
  console.error(`[phase2g:fail] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
