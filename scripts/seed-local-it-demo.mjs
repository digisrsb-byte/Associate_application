/**
 * Seed local IT demo clients + yearly fillings with full field data
 * (including encrypted portal passwords). Enough rows to test table scroll.
 * LOCAL Postgres only (it_gst_management_dev). Does not touch live.
 *
 * Usage: npx tsx scripts/seed-local-it-demo.mjs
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

const YEARS = ['AY 2023-24', 'AY 2024-25', 'AY 2025-26'];
const PAY_TYPES = ['GPay', 'PhonePe', 'Cash', 'BOB', 'NEFT'];

/** @typedef {{
 *  id: string;
 *  name: string;
 *  pan: string;
 *  phone: string;
 *  password: string;
 *  referenceNumber: string;
 *  remark: string;
 *  otherMobiles: string;
 *  nameVariants: string;
 *  filings: Record<string, {
 *    filingDate: string;
 *    mobile: string;
 *    fees: number;
 *    received: number;
 *    paymentType: string;
 *    paymentReceiveDate: string;
 *    reference: string;
 *    companyName: string;
 *  }>;
 * }} DemoClient */

/**
 * @param {string} name
 * @param {string} pan
 * @param {number} phoneSuffix
 * @param {Array<[string, number, number]>} yearFeesReceived
 * @returns {DemoClient}
 */
function makeClient(name, pan, phoneSuffix, yearFeesReceived) {
  const phone = `98765${String(phoneSuffix).padStart(5, '0')}`;
  const other = `98766${String(phoneSuffix).padStart(5, '0')}`;
  const first = name.split(' ')[0];
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
  /** @type {DemoClient['filings']} */
  const filings = {};
  for (const [year, fees, received] of yearFeesReceived) {
    const y = year.replace(/^AY\s+/i, '').replace('-', '').slice(2);
    const calYear = year.slice(3, 7);
    const month = year.includes('2023')
      ? '07'
      : year.includes('2024')
        ? '08'
        : '09';
    const day = String((phoneSuffix % 27) + 1).padStart(2, '0');
    const filingDate = `${calYear}-${month}-${day}`;
    const paid = received > 0;
    const payDay = String(Math.min(28, Number(day) + 2)).padStart(2, '0');
    filings[year] = {
      filingDate,
      mobile: phoneSuffix % 3 === 0 ? other : phone,
      fees,
      received,
      paymentType: PAY_TYPES[phoneSuffix % PAY_TYPES.length],
      paymentReceiveDate: paid ? `${calYear}-${month}-${payDay}` : '',
      reference: `REF-${initials}-${y}`,
      companyName: `${first} & Co.`,
    };
  }
  return {
    id: `demo-it-${randomUUID().slice(0, 8)}`,
    name,
    pan,
    phone,
    // Local-only demo passwords (not banned F-01b admin seeds)
    password: `ItDemo#${String(phoneSuffix).padStart(2, '0')}${pan.slice(0, 3)}`,
    referenceNumber: `IT-REF-${String(phoneSuffix).padStart(3, '0')}`,
    remark:
      phoneSuffix % 4 === 0
        ? 'Priority client — follow up outstanding'
        : phoneSuffix % 4 === 1
          ? 'WhatsApp preferred'
          : phoneSuffix % 4 === 2
            ? 'Office visit only'
            : 'Email docs before filing',
    otherMobiles: `${other}, 98767${String(phoneSuffix).padStart(5, '0')}`,
    nameVariants: `${first[0]}. ${name.split(' ').slice(1).join(' ')}`,
    filings,
  };
}

/** @type {DemoClient[]} */
const DEMO_CLIENTS = [
  makeClient('Ramesh Kumar', 'ABCDE1234F', 1, [
    ['AY 2023-24', 10000, 10000],
    ['AY 2024-25', 12000, 8000],
    ['AY 2025-26', 13000, 6500],
  ]),
  makeClient('Priya Sharma', 'PQRST5678G', 2, [
    ['AY 2024-25', 15000, 5000],
    ['AY 2025-26', 18000, 0],
  ]),
  makeClient('Amit Patel', 'LMNOP9012H', 3, [
    ['AY 2024-25', 7500, 7500],
    ['AY 2025-26', 8500, 8500],
  ]),
  makeClient('Sneha Reddy', 'UVWXY3456J', 4, [
    ['AY 2023-24', 7000, 3000],
    ['AY 2024-25', 9000, 9000],
    ['AY 2025-26', 11000, 4000],
  ]),
  makeClient('Vikram Singh', 'AAAAA1001A', 5, [
    ['AY 2025-26', 12500, 5000],
    ['AY 2024-25', 11000, 11000],
  ]),
  makeClient('Neha Gupta', 'BBBBB1002B', 6, [
    ['AY 2025-26', 9500, 0],
    ['AY 2024-25', 9000, 4500],
  ]),
  makeClient('Rahul Mehta', 'CCCCC1003C', 7, [
    ['AY 2025-26', 14000, 14000],
    ['AY 2023-24', 8000, 8000],
  ]),
  makeClient('Ananya Iyer', 'DDDDD1004D', 8, [
    ['AY 2025-26', 16000, 8000],
    ['AY 2024-25', 15000, 7500],
  ]),
  makeClient('Karan Joshi', 'EEEEE1005E', 9, [
    ['AY 2025-26', 7200, 7200],
    ['AY 2024-25', 6800, 3400],
  ]),
  makeClient('Meera Nair', 'FFFFF1006F', 10, [
    ['AY 2025-26', 21000, 10000],
    ['AY 2024-25', 19000, 0],
  ]),
  makeClient('Arjun Desai', 'GGGGG1007G', 11, [
    ['AY 2025-26', 8800, 2000],
    ['AY 2023-24', 7500, 7500],
  ]),
  makeClient('Pooja Verma', 'HHHHH1008H', 12, [
    ['AY 2025-26', 13200, 13200],
    ['AY 2023-24', 6000, 6000],
  ]),
  makeClient('Siddharth Rao', 'IIIII1009I', 13, [
    ['AY 2025-26', 17500, 5000],
    ['AY 2024-25', 16000, 16000],
  ]),
  makeClient('Divya Krishnan', 'JJJJJ1010J', 14, [
    ['AY 2025-26', 9900, 9900],
    ['AY 2024-25', 8500, 4000],
  ]),
  makeClient('Rohan Kapoor', 'KKKKK1011K', 15, [
    ['AY 2025-26', 15000, 0],
    ['AY 2024-25', 14000, 7000],
  ]),
  makeClient('Ishita Banerjee', 'LLLLL1012L', 16, [
    ['AY 2025-26', 11200, 5600],
    ['AY 2024-25', 10000, 10000],
  ]),
  makeClient('Nikhil Chopra', 'MMMMM1013M', 17, [
    ['AY 2025-26', 7800, 7800],
    ['AY 2023-24', 6500, 3250],
  ]),
  makeClient('Kavya Menon', 'NNNNN1014N', 18, [
    ['AY 2025-26', 20500, 10250],
    ['AY 2024-25', 18000, 9000],
  ]),
  makeClient('Aditya Malhotra', 'OOOOO1015O', 19, [
    ['AY 2025-26', 13500, 3000],
    ['AY 2023-24', 9000, 4500],
  ]),
  makeClient('Shreya Pillai', 'PPPPP1016P', 20, [
    ['AY 2025-26', 6700, 0],
    ['AY 2024-25', 6200, 6200],
  ]),
  makeClient('Manish Agarwal', 'QQQQQ1017Q', 21, [
    ['AY 2025-26', 18800, 18800],
    ['AY 2024-25', 17000, 8500],
  ]),
  makeClient('Tanvi Shah', 'RRRRR1018R', 22, [
    ['AY 2025-26', 10200, 5100],
    ['AY 2024-25', 9200, 9200],
  ]),
  makeClient('Harsh Vardhan', 'SSSSS1019S', 23, [
    ['AY 2025-26', 14500, 0],
    ['AY 2023-24', 11000, 11000],
  ]),
  makeClient('Lakshmi Narayan', 'TTTTT1020T', 24, [
    ['AY 2025-26', 16800, 8400],
    ['AY 2024-25', 15000, 0],
  ]),
  makeClient('Yash Thakur', 'UUUUU1021U', 25, [
    ['AY 2025-26', 9100, 9100],
    ['AY 2024-25', 8000, 2000],
  ]),
  makeClient('Fatima Khan', 'VVVVV1022V', 26, [
    ['AY 2025-26', 12000, 4000],
    ['AY 2024-25', 11000, 11000],
  ]),
  makeClient('Dev Patel', 'WWWWW1023W', 27, [
    ['AY 2025-26', 15500, 15500],
    ['AY 2023-24', 12000, 6000],
  ]),
  makeClient('Ritu Saxena', 'XXXXX1024X', 28, [
    ['AY 2025-26', 8300, 1000],
    ['AY 2023-24', 7000, 7000],
  ]),
  makeClient('Mohit Bansal', 'YYYYY1025Y', 29, [
    ['AY 2025-26', 19700, 0],
    ['AY 2024-25', 18000, 9000],
  ]),
  makeClient('Aisha Qureshi', 'ZZZZZ1026Z', 30, [
    ['AY 2025-26', 11400, 11400],
    ['AY 2024-25', 10500, 5250],
  ]),
];

const now = new Date().toISOString();
const client = new pg.Client({ connectionString: url });
await client.connect();

const countsSql = `
  SELECT
    (SELECT count(*)::int FROM it_clients WHERE organization_id = $1::uuid) AS it_clients,
    (SELECT count(*)::int FROM it_filings WHERE organization_id = $1::uuid) AS it_filings,
    (SELECT count(*)::int FROM it_clients
       WHERE organization_id = $1::uuid
         AND password_enc IS NOT NULL AND password_enc <> '') AS with_password
`;

const before = await client.query(countsSql, [org]);
console.log('BEFORE', before.rows[0]);

await client.query('BEGIN');
try {
  for (const year of YEARS) {
    await client.query(
      `INSERT INTO assessment_years (organization_id, label)
       VALUES ($1::uuid, $2)
       ON CONFLICT DO NOTHING`,
      [org, year]
    );
  }

  for (const c of DEMO_CLIENTS) {
    const passwordEnc = encryptPortalPassword(c.password, keyStatus.key);
    const existing = await client.query(
      `SELECT id FROM it_clients
       WHERE organization_id = $1::uuid AND upper(pan) = upper($2)
       LIMIT 1`,
      [org, c.pan]
    );

    let clientId = c.id;
    if (existing.rows.length) {
      clientId = existing.rows[0].id;
      await client.query(
        `UPDATE it_clients SET
           name = $3,
           phone = $4,
           reference_number = $5,
           remark = $6,
           other_mobiles = $7,
           name_variants = $8,
           password_enc = $9,
           updated_at = $10::timestamptz
         WHERE organization_id = $1::uuid AND id = $2`,
        [
          org,
          clientId,
          c.name,
          c.phone,
          c.referenceNumber,
          c.remark,
          c.otherMobiles,
          c.nameVariants,
          passwordEnc,
          now,
        ]
      );
      console.log(`UPDATED ${c.name} (${c.pan}) · full fields + password`);
    } else {
      await client.query(
        `INSERT INTO it_clients (
           id, organization_id, name, pan, phone, reference_number, remark,
           other_mobiles, name_variants, password_enc, created_at, updated_at
         ) VALUES (
           $1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10,
           $11::timestamptz, $11::timestamptz
         )`,
        [
          clientId,
          org,
          c.name,
          c.pan,
          c.phone,
          c.referenceNumber,
          c.remark,
          c.otherMobiles,
          c.nameVariants,
          passwordEnc,
          now,
        ]
      );
      console.log(`ADDED ${c.name} (${c.pan}) · full fields + password`);
    }

    for (const [year, f] of Object.entries(c.filings)) {
      const balance = Math.max(0, f.fees - f.received);
      const filingExists = await client.query(
        `SELECT 1 FROM it_filings
         WHERE organization_id = $1::uuid
           AND it_client_id = $2
           AND assessment_year = $3
         LIMIT 1`,
        [org, clientId, year]
      );
      if (filingExists.rows.length) {
        await client.query(
          `UPDATE it_filings SET
             filing_date = $4,
             fees = $5,
             received = $6,
             balance = $7,
             payment_type = $8,
             payment_receive_date = $9,
             mobile = $10,
             reference_number = $11,
             company_name = $12
           WHERE organization_id = $1::uuid
             AND it_client_id = $2
             AND assessment_year = $3`,
          [
            org,
            clientId,
            year,
            f.filingDate,
            f.fees,
            f.received,
            balance,
            f.paymentType,
            f.paymentReceiveDate,
            f.mobile,
            f.reference,
            f.companyName,
          ]
        );
      } else {
        await client.query(
          `INSERT INTO it_filings (
             organization_id, it_client_id, assessment_year, filing_date,
             fees, received, balance, payment_type, payment_receive_date,
             mobile, reference_number, company_name
           ) VALUES (
             $1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
           )`,
          [
            org,
            clientId,
            year,
            f.filingDate,
            f.fees,
            f.received,
            balance,
            f.paymentType,
            f.paymentReceiveDate,
            f.mobile,
            f.reference,
            f.companyName,
          ]
        );
      }
    }
  }

  await client.query('COMMIT');
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
}

const after = await client.query(countsSql, [org]);
console.log('AFTER', after.rows[0]);
await client.end();
console.log('DONE local IT demo seed (live untouched) — passwords encrypted, not logged');
