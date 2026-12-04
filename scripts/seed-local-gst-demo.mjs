/**
 * Seed local GST demo companies + monthly filings (legacy received mode).
 * LOCAL Postgres only (it_gst_management_dev). Does not touch IT tables or live.
 *
 * Usage: npx tsx scripts/seed-local-gst-demo.mjs
 */
import 'dotenv/config';
import pg from 'pg';
import { randomUUID } from 'crypto';
import {
  encryptPortalPassword,
  loadPortalEncryptionKey,
} from '../portalCrypto.ts';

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

const keyStatus = loadPortalEncryptionKey();
if (!keyStatus.ok) {
  console.error(
    `REFUSED: PORTAL_PASSWORD_ENCRYPTION_KEY is ${keyStatus.reason}`
  );
  process.exit(1);
}

const MONTHS = [
  'Apr 2025',
  'May 2025',
  'Jun 2025',
  'Jul 2025',
  'Aug 2025',
  'Sep 2025',
  'Oct 2025',
  'Nov 2025',
  'Dec 2025',
  'Jan 2026',
  'Feb 2026',
  'Mar 2026',
  'Apr 2026',
  'May 2026',
  'Jun 2026',
  'Jul 2026',
  'Aug 2026',
  'Sep 2026',
  'Oct 2026',
  'Nov 2026',
];

/**
 * @typedef {{
 *  companyName: string;
 *  userId: string;
 *  phone: string;
 *  referenceNumber: string;
 *  remark: string;
 *  password: string;
 *  filings: Array<{
 *    month: string;
 *    fees: number;
 *    interest: number;
 *    tax: number;
 *    received: number;
 *  }>;
 * }} DemoGstCompany
 */

/**
 * @param {string} companyName
 * @param {string} userId
 * @param {number} phoneSuffix
 * @param {string} remark
 * @param {Array<[string, number, number, number, number]>} monthRows
 *   [month, fees, interest, tax, received]
 * @returns {DemoGstCompany}
 */
function makeCompany(companyName, userId, phoneSuffix, remark, monthRows) {
  return {
    companyName,
    userId,
    phone: `98${String(76500000 + phoneSuffix).padStart(8, '0')}`,
    referenceNumber: `GST-REF-${String(phoneSuffix).padStart(2, '0')}`,
    remark,
    password: `GstDemo#${String(phoneSuffix).padStart(2, '0')}${userId.slice(0, 3)}`,
    filings: monthRows.map(([month, fees, interest, tax, received]) => ({
      month,
      fees,
      interest,
      tax,
      received,
    })),
  };
}

/** Spread a base fee/tax pattern across a month list with optional received ratios. */
function spanMonths(startIdx, count, fees, tax, receivedRatio, interestEvery = 0) {
  /** @type {Array<[string, number, number, number, number]>} */
  const rows = [];
  for (let i = 0; i < count; i++) {
    const month = MONTHS[startIdx + i];
    if (!month) break;
    const interest =
      interestEvery > 0 && (i + 1) % interestEvery === 0 ? 80 + i * 20 : 0;
    const fee = fees + (i % 3 === 0 ? 200 : 0);
    const taxAmt = tax + i * 150;
    const total = fee + interest + taxAmt;
    const received = Math.round(total * receivedRatio);
    rows.push([month, fee, interest, taxAmt, received]);
  }
  return rows;
}

/** @type {DemoGstCompany[]} */
const DEMO_COMPANIES = [
  makeCompany(
    'Sharma Traders Pvt Ltd',
    'sharma.traders',
    1,
    'Monthly GSTR-3B — regular filer',
    spanMonths(0, 20, 2000, 14500, 0.55, 4)
  ),
  makeCompany(
    'Nair Electronics',
    'nair.electronics',
    2,
    'All dues mostly cleared',
    spanMonths(7, 13, 1600, 7800, 0.9, 0)
  ),
  makeCompany(
    'Verma Logistics LLP',
    'verma.logistics',
    3,
    'Outstanding balance — follow up',
    spanMonths(12, 8, 3000, 24500, 0.25, 2)
  ),
  makeCompany(
    'Patel Agro Foods',
    'patel.agro',
    4,
    'Quarterly review client',
    spanMonths(3, 12, 1800, 9200, 0.7, 3)
  ),
  makeCompany(
    'Reddy Textiles',
    'reddy.textiles',
    5,
    'Seasonal spike in Oct–Dec',
    spanMonths(6, 14, 2500, 11200, 0.4, 5)
  ),
  makeCompany(
    'Kapoor Hardware Stores',
    'kapoor.hardware',
    6,
    'New GST registration — onboarding',
    spanMonths(14, 6, 1200, 5400, 0.5, 0)
  ),
  makeCompany(
    'Singh Pharma Distributors',
    'singh.pharma',
    7,
    'Priority — large tax line',
    spanMonths(0, 16, 3500, 28000, 0.65, 3)
  ),
  makeCompany(
    'Mehta Consulting Services',
    'mehta.consulting',
    8,
    'Service provider — low tax, steady fees',
    spanMonths(2, 15, 4000, 2100, 0.85, 0)
  ),
];

const now = new Date().toISOString();
const client = new pg.Client({ connectionString: url });
await client.connect();

const countsSql = `
  SELECT
    (SELECT count(*)::int FROM gst_companies WHERE organization_id = $1::uuid) AS gst_companies,
    (SELECT count(*)::int FROM gst_filings WHERE organization_id = $1::uuid) AS gst_filings,
    (SELECT count(*)::int FROM gst_months WHERE organization_id = $1::uuid) AS gst_months,
    (SELECT count(*)::int FROM it_clients WHERE organization_id = $1::uuid) AS it_clients
`;

const before = await client.query(countsSql, [org]);
console.log('BEFORE', before.rows[0]);

await client.query('BEGIN');
try {
  for (const month of MONTHS) {
    await client.query(
      `INSERT INTO gst_months (organization_id, label)
       VALUES ($1::uuid, $2)
       ON CONFLICT DO NOTHING`,
      [org, month]
    );
  }

  let companiesUpserted = 0;
  let filingsUpserted = 0;

  for (const c of DEMO_COMPANIES) {
    const passwordEnc = encryptPortalPassword(c.password, keyStatus.key);
    const totalReceived = c.filings.reduce((s, f) => s + f.received, 0);

    const existing = await client.query(
      `SELECT id FROM gst_companies
       WHERE organization_id = $1::uuid AND portal_user_id = $2
       LIMIT 1`,
      [org, c.userId]
    );

    let companyId;
    if (existing.rows.length) {
      companyId = existing.rows[0].id;
      await client.query(
        `UPDATE gst_companies SET
           company_name = $3,
           phone = $4,
           reference_number = $5,
           remark = $6,
           total_received = $7,
           unallocated_received = 0,
           password_enc = $8,
           updated_at = $9::timestamptz
         WHERE organization_id = $1::uuid AND id = $2`,
        [
          org,
          companyId,
          c.companyName,
          c.phone,
          c.referenceNumber,
          c.remark,
          totalReceived,
          passwordEnc,
          now,
        ]
      );
      console.log(`UPDATED ${c.companyName} (${c.userId})`);
    } else {
      companyId = `demo-gst-${randomUUID().slice(0, 8)}`;
      await client.query(
        `INSERT INTO gst_companies (
           id, organization_id, company_name, portal_user_id, phone, reference_number,
           remark, total_received, unallocated_received, password_enc,
           created_at, updated_at, row_version
         ) VALUES (
           $1, $2::uuid, $3, $4, $5, $6, $7, $8, 0, $9, $10::timestamptz, $10::timestamptz, 1
         )`,
        [
          companyId,
          org,
          c.companyName,
          c.userId,
          c.phone,
          c.referenceNumber,
          c.remark,
          totalReceived,
          passwordEnc,
          now,
        ]
      );
      console.log(`INSERTED ${c.companyName} (${c.userId})`);
    }
    companiesUpserted += 1;

    for (const f of c.filings) {
      const total = f.fees + f.interest + f.tax;
      await client.query(
        `INSERT INTO gst_filings (
           organization_id, gst_company_id, month, fees, interest, tax, total,
           payments_present, legacy_received
         ) VALUES (
           $1::uuid, $2, $3, $4, $5, $6, $7, false, $8
         )
         ON CONFLICT (organization_id, gst_company_id, month) DO UPDATE SET
           fees = EXCLUDED.fees,
           interest = EXCLUDED.interest,
           tax = EXCLUDED.tax,
           total = EXCLUDED.total,
           payments_present = false,
           legacy_received = EXCLUDED.legacy_received`,
        [org, companyId, f.month, f.fees, f.interest, f.tax, total, f.received]
      );
      filingsUpserted += 1;
    }
  }

  await client.query('COMMIT');
  console.log(
    `Seeded ${companiesUpserted} GST companies · ${filingsUpserted} filings`
  );
} catch (err) {
  await client.query('ROLLBACK');
  console.error('ROLLBACK', err);
  process.exitCode = 1;
} finally {
  const after = await client.query(countsSql, [org]);
  console.log('AFTER', after.rows[0]);
  await client.end();
}
