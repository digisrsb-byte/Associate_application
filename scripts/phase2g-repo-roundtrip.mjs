/**
 * Phase 2G — load imported synthetic data via pgLedgerRepository and compare.
 * Uses PG_AUTH_TEST_DATABASE_URL exclusively (never DATABASE_URL).
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import {
  assertSafeDatabaseTarget,
  projectRoot,
  redactDatabaseUrl,
} from './db-safety.mjs';
import { loadLedgerSnapshot } from '../src/business/pgLedgerRepository.ts';
import {
  computeGstClientSummaries,
  computeClientSummaries,
} from '../src/utils/summaryUtils.ts';

const CONFIRM = 'it_gst_management_test';
const FIXTURE = path.join(
  projectRoot(),
  'tests',
  'fixtures',
  'phase2g',
  'synthetic-ledger.json'
);

function nearlyEqual(a, b, eps = 1e-6) {
  return Math.abs(Number(a) - Number(b)) <= eps;
}

async function main() {
  const target = assertSafeDatabaseTarget(process.env.PG_AUTH_TEST_DATABASE_URL, {
    allowedDatabases: [CONFIRM],
    missingMessage:
      'PG_AUTH_TEST_DATABASE_URL is missing. Phase 2G round-trip never falls back to DATABASE_URL.',
  });
  if (target.database !== CONFIRM) {
    throw new Error(`Refusing: database "${target.database}" is not ${CONFIRM}.`);
  }

  console.info(
    `[phase2g:roundtrip] host=${target.host} database=${target.database} url=${redactDatabaseUrl(target.connectionString)}`
  );

  const source = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const pool = new pg.Pool(target.clientConfig);

  try {
    const orgRes = await pool.query(
      `SELECT id::text AS id FROM organizations ORDER BY created_at LIMIT 1`
    );
    if (!orgRes.rowCount) {
      throw new Error('No organization row found after import.');
    }
    const organizationId = orgRes.rows[0].id;
    const connected = await pool.query('SELECT current_database() AS db');
    if (connected.rows[0].db !== CONFIRM) {
      throw new Error(
        `Connected database is "${connected.rows[0].db}", expected "${CONFIRM}".`
      );
    }

    const snap1 = await loadLedgerSnapshot(pool, organizationId);
    const snap2 = await loadLedgerSnapshot(pool, organizationId);
    if (snap1.revision !== snap2.revision) {
      throw new Error('Revision fingerprint not stable across identical loads.');
    }
    console.info(`[phase2g:roundtrip] revision=${snap1.revision.slice(0, 16)}… (stable)`);

    const loaded = snap1.ledger;
    const failures = [];

    // IT scalar received
    const srcIt = source.clients[0];
    const gotIt = loaded.clients.find((c) => c.id === srcIt.id);
    if (!gotIt) failures.push('IT client missing');
    else {
      const f = gotIt.filings['AY 2024-25'];
      if (!f || f.received !== 2000 || f.fees !== 5000 || f.balance !== 3000) {
        failures.push(
          `IT filing mismatch received=${f?.received} fees=${f?.fees} balance=${f?.balance}`
        );
      }
    }

    // Pure legacy: payments omitted; received restored; zero vs missing
    const legacy = loaded.gstClients.find((c) => c.id === 'gst-syn-legacy-001');
    if (!legacy) failures.push('legacy company missing');
    else {
      if (legacy.totalReceived !== 1500) failures.push('legacy totalReceived');
      const apr = legacy.filings['Apr 2024'];
      const may = legacy.filings['May 2024'];
      const jun = legacy.filings['Jun 2024'];
      if (apr?.payments !== undefined) failures.push('legacy Apr should omit payments');
      if (apr?.received !== 1000) failures.push(`legacy Apr received=${apr?.received}`);
      if (may?.received !== 0) failures.push(`legacy May received=${may?.received}`);
      if (may?.payments !== undefined) failures.push('legacy May should omit payments');
      if (jun?.received !== undefined) failures.push('legacy Jun received should be omitted');
      if (jun?.payments !== undefined) failures.push('legacy Jun should omit payments');
    }

    // Pure payment-line
    const pay = loaded.gstClients.find((c) => c.id === 'gst-syn-pay-001');
    if (!pay) failures.push('payment company missing');
    else {
      if (pay.totalReceived !== 350) failures.push('pay totalReceived');
      const apr = pay.filings['Apr 2024'];
      if (!Array.isArray(apr?.payments) || apr.payments.length !== 2) {
        failures.push('pay Apr payments length');
      }
      if (apr?.received !== 250) failures.push(`pay Apr received=${apr?.received}`);
      if (apr?.payments?.[0]?.reference !== 'SYN-UTR-100') {
        failures.push('pay metadata reference');
      }
      if (apr?.payments?.[0]?.idempotencyKey !== 'syn-idem-a1') {
        failures.push('pay metadata idempotency');
      }
      if (apr?.payments?.[1]?.paymentMode !== 'Cash') {
        failures.push('pay metadata mode');
      }
    }

    // Mixed + empty []
    const mixed = loaded.gstClients.find((c) => c.id === 'gst-syn-mixed-001');
    if (!mixed) failures.push('mixed company missing');
    else {
      if (mixed.totalReceived !== 100) failures.push('mixed totalReceived');
      if (mixed.unallocatedReceived !== 20) failures.push('mixed unallocated');
      const apr = mixed.filings['Apr 2024'];
      const may = mixed.filings['May 2024'];
      const jun = mixed.filings['Jun 2024'];
      if (apr?.payments !== undefined) failures.push('mixed Apr should omit payments');
      if (apr?.received !== 50) failures.push(`mixed Apr received=${apr?.received}`);
      if (!Array.isArray(may?.payments) || may.payments.length !== 0) {
        failures.push('mixed May should be empty payments array');
      }
      if (may?.received !== 0) failures.push(`mixed May received=${may?.received}`);
      if (!Array.isArray(jun?.payments) || jun.payments.length !== 1) {
        failures.push('mixed Jun payments');
      }
      if (jun?.received !== 80) failures.push(`mixed Jun received=${jun?.received}`);
    }

    // Unallocated payment company
    const unalloc = loaded.gstClients.find((c) => c.id === 'gst-syn-unalloc-001');
    if (!unalloc) failures.push('unalloc company missing');
    else {
      if (unalloc.totalReceived !== 175) failures.push('unalloc totalReceived');
      if (unalloc.unallocatedReceived !== 75) failures.push('unalloc unallocated');
      if (unalloc.filings['Jul 2024']?.received !== 100) {
        failures.push('unalloc Jul received');
      }
    }

    // Financial summaries (Received / Outstanding)
    const gstSum = computeGstClientSummaries(
      loaded.gstClients,
      loaded.gstMonths
    );
    const byId = Object.fromEntries(gstSum.map((s) => [s.id, s]));
    if (!nearlyEqual(byId['gst-syn-legacy-001']?.totalReceived, 1500)) {
      failures.push('summary legacy totalReceived');
    }
    // Legacy billed Apr+May+Jun = 900+440+220 = 1560; outstanding = 1560-1500 = 60
    if (!nearlyEqual(byId['gst-syn-legacy-001']?.outstanding, 60)) {
      failures.push(
        `summary legacy outstanding=${byId['gst-syn-legacy-001']?.outstanding}`
      );
    }
    if (!nearlyEqual(byId['gst-syn-pay-001']?.totalReceived, 350)) {
      failures.push('summary pay totalReceived');
    }
    // Pay billed 560+330=890; outstanding 890-350=540
    if (!nearlyEqual(byId['gst-syn-pay-001']?.outstanding, 540)) {
      failures.push(`summary pay outstanding=${byId['gst-syn-pay-001']?.outstanding}`);
    }
    if (!nearlyEqual(byId['gst-syn-mixed-001']?.unallocatedReceived, 20)) {
      failures.push('summary mixed unallocated');
    }
    if (!nearlyEqual(byId['gst-syn-unalloc-001']?.totalReceived, 175)) {
      failures.push('summary unalloc totalReceived');
    }

    const itSum = computeClientSummaries(loaded.clients, loaded.assessmentYears);
    if (!nearlyEqual(itSum[0]?.totalReceived, 2000)) {
      failures.push(`IT summary received=${itSum[0]?.totalReceived}`);
    }
    if (!nearlyEqual(itSum[0]?.outstanding, 3000)) {
      failures.push(`IT summary outstanding=${itSum[0]?.outstanding}`);
    }

    // Marker presence in DB
    const markers = await pool.query(
      `SELECT gst_company_id, month, payments_present,
              legacy_received::float8 AS legacy_received
       FROM gst_filings
       ORDER BY gst_company_id, month`
    );
    const markerKey = (r) => `${r.gst_company_id}|${r.month}`;
    const markerMap = Object.fromEntries(
      markers.rows.map((r) => [markerKey(r), r])
    );
    const expect = {
      'gst-syn-legacy-001|Apr 2024': { p: false, l: 1000 },
      'gst-syn-legacy-001|May 2024': { p: false, l: 0 },
      'gst-syn-legacy-001|Jun 2024': { p: false, l: null },
      'gst-syn-pay-001|Apr 2024': { p: true, l: null },
      'gst-syn-mixed-001|Apr 2024': { p: false, l: 50 },
      'gst-syn-mixed-001|May 2024': { p: true, l: null },
      'gst-syn-mixed-001|Jun 2024': { p: true, l: null },
    };
    for (const [k, exp] of Object.entries(expect)) {
      const got = markerMap[k];
      if (!got) {
        failures.push(`marker missing ${k}`);
        continue;
      }
      if (Boolean(got.payments_present) !== exp.p) {
        failures.push(`payments_present ${k}`);
      }
      const lr = got.legacy_received == null ? null : Number(got.legacy_received);
      if (lr !== exp.l) failures.push(`legacy_received ${k}=${lr}`);
    }

    if (failures.length) {
      for (const f of failures) console.error(`[phase2g:roundtrip] FAIL ${f}`);
      throw new Error(`${failures.length} round-trip comparison failure(s).`);
    }

    console.info(
      `[phase2g:roundtrip] PASS companies=${loaded.gstClients.length} it=${loaded.clients.length} payments_ok markers_ok summaries_ok`
    );
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(
    `[phase2g:roundtrip] FAILED: ${err instanceof Error ? err.message : String(err)}`
  );
  process.exitCode = 1;
});
