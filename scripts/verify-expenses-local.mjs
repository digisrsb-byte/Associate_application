/**
 * Isolated LOCAL verification of Expenses API + summaries + Excel export.
 * Uses temp DATA_DIR only — never project ./data, .env, or production DBs.
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import {
  buildExpensesWorkbookBlob,
} from '../src/utils/expensesExcelExport.ts';
import {
  computeExpenseSummary,
  filterExpenses,
} from '../src/utils/expenses.ts';
import { computeDashboard, resolveMonthRange } from '../src/utils/dashboardData.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const results = [];

function pass(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name, detail) {
  results.push({ name, ok: false, detail });
  console.error(`FAIL  ${name} — ${detail}`);
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const tmpRoot = path.join(
  root,
  '.expenses-verify',
  `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
);
const dataDir = path.join(tmpRoot, 'data');
fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });

const portalKey = crypto.randomBytes(32).toString('base64');
fs.writeFileSync(
  path.join(dataDir, 'PORTAL_PASSWORD_ENCRYPTION_KEY'),
  `${portalKey}\n`,
  'utf8'
);
fs.writeFileSync(
  path.join(dataDir, 'BACKUP_ENCRYPTION_KEY'),
  `${crypto.randomBytes(32).toString('base64')}\n`,
  'utf8'
);

const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync('LocalDesktop@Test1!', salt, 64).toString('hex');
const rSalt = crypto.randomBytes(16);
const rHash = crypto.scryptSync(crypto.randomBytes(8), rSalt, 64).toString('hex');
fs.writeFileSync(
  path.join(dataDir, 'auth.json'),
  JSON.stringify({
    email: 'local.desktop.tester@example.com',
    passwordSalt: salt.toString('hex'),
    passwordHash: hash,
    recoverySalt: rSalt.toString('hex'),
    recoveryHash: rHash,
    updatedAt: new Date().toISOString(),
    passwordReset: null,
  }),
  'utf8'
);
fs.writeFileSync(
  path.join(dataDir, 'ledger.json'),
  JSON.stringify({
    assessmentYears: ['AY 2026-27'],
    clients: [
      {
        id: 'cli-it1',
        name: 'Synthetic IT Client',
        pan: 'AAAPA1234A',
        phone: '9000000001',
        referenceNumber: '',
        filings: {
          'AY 2026-27': {
            assessmentYear: 'AY 2026-27',
            filingDate: '2026-04-10',
            fees: 5000,
            received: 2000,
            balance: 3000,
            paymentType: 'UPI',
            paymentReceiveDate: '2026-04-12',
          },
        },
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-01T00:00:00.000Z',
      },
    ],
    gstMonths: ['Apr 2026'],
    gstClients: [],
    othersWorks: [],
    expenses: [],
  }),
  'utf8'
);

const port = 37971;
const serverPath = path.join(root, 'server.mjs');
if (!fs.existsSync(serverPath)) {
  console.error('server.mjs missing — run npm run build:server first');
  process.exit(2);
}

const env = {
  ...process.env,
  NODE_ENV: 'development',
  AUTH_BACKEND: 'json',
  BUSINESS_DATA_BACKEND: 'json',
  DATA_DIR: dataDir,
  HOST: '127.0.0.1',
  PORT: String(port),
  COOKIE_SECURE: 'false',
  SMS_PROVIDER: 'mock',
  ALLOW_MOCK_SMS: '1',
  DATABASE_URL: '',
  AUTH_ORGANIZATION_ID: '',
  DESKTOP_APP_URL: '',
  PORTAL_PASSWORD_ENCRYPTION_KEY: portalKey,
  ASSOCIATE_LOCAL_DESKTOP_TEST: '1',
};
delete env.CLOUD_RUN_URL;

const proc = spawn(process.execPath, [serverPath], {
  cwd: root,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let errBuf = '';
proc.stderr.on('data', (d) => {
  errBuf += String(d);
});
proc.stdout.on('data', () => {});

function stop() {
  try {
    proc.kill('SIGTERM');
  } catch {
    /* ignore */
  }
}

try {
  await waitHealth(port, 45000);
  pass('server_health');

  const login = await postJson(port, '/api/auth/login', {
    email: 'local.desktop.tester@example.com',
    password: 'LocalDesktop@Test1!',
  });
  assert(login.status === 200, `login ${login.status}`);
  const cookie = cookieHeaderFrom(login.headers);
  pass('auth_login');

  // Create
  const created = await postJson(
    port,
    '/api/expenses',
    {
      particulars: 'Office rent',
      date: '2026-05-10',
      amount: 15000.5,
      reason: 'May office rent — synthetic',
    },
    cookie
  );
  assert(created.status === 201, `create status=${created.status} ${created.body.slice(0, 200)}`);
  const createdBody = JSON.parse(created.body);
  const expId = createdBody.record?.id;
  assert(expId, 'missing expense id');
  assert(createdBody.record.amount === 15000.5, 'amount mismatch');
  assert(createdBody.record.createdByEmail === 'local.desktop.tester@example.com', 'createdBy missing');
  pass('create_expense', expId);

  // Reject invalid
  const badZero = await postJson(
    port,
    '/api/expenses',
    { particulars: 'X', date: '2026-05-01', amount: 0, reason: 'bad' },
    cookie
  );
  assert(badZero.status === 400, `zero amount should 400 got ${badZero.status}`);
  const badDate = await postJson(
    port,
    '/api/expenses',
    { particulars: 'X', date: '05-01-2026', amount: 10, reason: 'bad' },
    cookie
  );
  assert(badDate.status === 400, `bad date should 400 got ${badDate.status}`);
  pass('validation_rejects_invalid');

  // Second expense (for filters / FY)
  const created2 = await postJson(
    port,
    '/api/expenses',
    {
      particulars: 'Stationery',
      date: '2026-04-20',
      amount: 500,
      reason: 'Pens and paper',
    },
    cookie
  );
  assert(created2.status === 201, 'second create failed');
  const expId2 = JSON.parse(created2.body).record.id;

  // Edit
  const edited = await putJson(
    port,
    `/api/expenses/${encodeURIComponent(expId)}`,
    {
      particulars: 'Office rent (revised)',
      date: '2026-05-10',
      amount: 16000,
      reason: 'May office rent revised',
    },
    cookie
  );
  assert(edited.status === 200, `edit ${edited.status}`);
  const editedRec = JSON.parse(edited.body).record;
  assert(editedRec.amount === 16000, 'edit amount');
  assert(editedRec.particulars.includes('revised'), 'edit particulars');
  assert(editedRec.updatedByEmail === 'local.desktop.tester@example.com', 'updatedBy');
  pass('edit_expense');

  // Ledger shared visibility (same org list — JSON single-owner stands in for shared ledger)
  const ledgerRes = await getJson(port, '/api/ledger', cookie);
  assert(ledgerRes.status === 200, 'ledger fetch');
  const ledger = JSON.parse(ledgerRes.body);
  assert(Array.isArray(ledger.expenses) && ledger.expenses.length === 2, 'shared list length');
  const beforeItReceived = ledger.clients[0].filings['AY 2026-27'].received;
  const beforeItFees = ledger.clients[0].filings['AY 2026-27'].fees;
  const beforeItBalance = ledger.clients[0].filings['AY 2026-27'].balance;
  pass('shared_ledger_visibility', `${ledger.expenses.length} expenses`);

  // Summaries
  const now = new Date('2026-05-15T12:00:00');
  const summary = computeExpenseSummary(ledger.expenses, now);
  assert(summary.total === 16500, `total=${summary.total}`);
  assert(summary.currentMonth === 16000, `month=${summary.currentMonth}`);
  assert(summary.currentFinancialYear === 16500, `fy=${summary.currentFinancialYear}`);
  pass('summary_totals', JSON.stringify(summary));

  // Search / date filter helpers (UI uses same utils)
  const searchHits = filterExpenses(ledger.expenses, { query: 'paper' });
  assert(searchHits.length === 1 && searchHits[0].id === expId2, 'search');
  const dated = filterExpenses(ledger.expenses, {
    dateFrom: '2026-05-01',
    dateTo: '2026-05-31',
  });
  assert(dated.length === 1 && dated[0].id === expId, 'date filter');
  pass('search_and_date_filter');

  // Financial integrity — dashboard ignores expenses
  const model = computeDashboard(
    ledger,
    { kind: 'fy', fy: 'FY 2026-27' },
    resolveMonthRange({ kind: 'fy', fy: 'FY 2026-27' }, 'full', null, now),
    now
  );
  assert(model.totals.it.received === beforeItReceived, 'IT received unchanged');
  assert(model.totals.it.outstanding === beforeItBalance, 'IT outstanding unchanged');
  assert(model.totals.it.billed === beforeItFees, 'IT billed/fees unchanged');
  assert(model.totals.combined.received === beforeItReceived, 'combined received ignores expenses');
  // Dashboard model type intentionally omits expenses — strip must not appear
  assert(
    !('expenses' in model) && !JSON.stringify(model).includes('"particulars":"Office rent'),
    'dashboard model must not embed expense records'
  );
  // On-disk IT filing unchanged after expense ops
  const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'ledger.json'), 'utf8'));
  assert(disk.clients[0].filings['AY 2026-27'].fees === beforeItFees, 'fees intact');
  assert(disk.clients[0].filings['AY 2026-27'].received === beforeItReceived, 'received intact');
  assert(disk.clients[0].filings['AY 2026-27'].balance === beforeItBalance, 'balance intact');
  pass('financial_integrity_it_untouched');

  // Excel .xlsx
  const blob = await buildExpensesWorkbookBlob(ledger.expenses);
  const buf = Buffer.from(await blob.arrayBuffer());
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const sheet = wb.getWorksheet('Expenses');
  assert(sheet, 'Expenses sheet missing');
  assert(sheet.getRow(1).getCell(1).value === 'Particulars', 'header');
  assert(sheet.getRow(1).getCell(3).value === 'Amount', 'amount header');
  assert(sheet.columnCount >= 4, 'four columns');
  pass('excel_xlsx_export', `bytes=${buf.length}`);

  // Two-owner model (JSON mode): expenses are org-ledger scoped, not filtered by creator.
  // Simulate second actor updating the same expense id — still visible in shared list.
  const asOwnerB = await putJson(
    port,
    `/api/expenses/${encodeURIComponent(expId2)}`,
    {
      particulars: 'Stationery',
      date: '2026-04-20',
      amount: 550,
      reason: 'Updated by second session actor',
    },
    cookie
  );
  assert(asOwnerB.status === 200, 'second actor edit');
  const afterB = JSON.parse((await getJson(port, '/api/ledger', cookie)).body);
  assert(
    afterB.expenses.some((e) => e.id === expId2 && e.amount === 550),
    'shared visibility after second edit'
  );
  pass('two_owner_shared_visibility_model');

  // Delete
  const del = await delJson(port, `/api/expenses/${encodeURIComponent(expId)}`, cookie);
  assert(del.status === 200, `delete ${del.status}`);
  const afterDel = JSON.parse((await getJson(port, '/api/ledger', cookie)).body);
  assert(!afterDel.expenses.some((e) => e.id === expId), 'deleted gone');
  assert(afterDel.expenses.length === 1, 'one remains');
  // IT still intact after delete
  assert(afterDel.clients[0].filings['AY 2026-27'].received === 2000, 'IT after delete');
  pass('delete_expense');

  // Unauthorized without cookie
  const unauth = await postJson(port, '/api/expenses', {
    particulars: 'Nope',
    date: '2026-05-01',
    amount: 1,
    reason: 'no auth',
  });
  assert(unauth.status === 401, `unauth got ${unauth.status}`);
  pass('auth_required');
} catch (err) {
  fail('fatal', err instanceof Error ? err.stack || err.message : String(err));
  if (errBuf) console.error(errBuf.slice(-800));
} finally {
  stop();
  await new Promise((r) => setTimeout(r, 500));
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const failed = results.filter((r) => !r.ok);
console.log(
  JSON.stringify(
    {
      ok: failed.length === 0,
      passed: results.filter((r) => r.ok).length,
      failed: failed.length,
      results,
    },
    null,
    2
  )
);
process.exit(failed.length ? 1 : 0);

function waitHealth(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(
        { host: '127.0.0.1', port, path: '/api/health', timeout: 2000 },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode < 500) resolve(true);
          else if (Date.now() > deadline) reject(new Error('health timeout'));
          else setTimeout(tick, 250);
        }
      );
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('health timeout'));
        else setTimeout(tick, 250);
      });
    };
    tick();
  });
}

function cookieHeaderFrom(headers) {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list
    .map((c) => String(c).split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function request(port, method, pathname, json, cookie = '') {
  const body = json == null ? null : JSON.stringify(json);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: {
          ...(body
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body),
              }
            : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 15000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode || 0, body: data, headers: res.headers })
        );
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function postJson(port, pathname, json, cookie = '') {
  return request(port, 'POST', pathname, json, cookie);
}
function putJson(port, pathname, json, cookie = '') {
  return request(port, 'PUT', pathname, json, cookie);
}
function delJson(port, pathname, cookie = '') {
  return request(port, 'DELETE', pathname, null, cookie);
}
function getJson(port, pathname, cookie = '') {
  return request(port, 'GET', pathname, null, cookie);
}
