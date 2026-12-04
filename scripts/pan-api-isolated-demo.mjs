/**
 * Isolated API PAN demo — writes ONLY under data-e2e (never live data/).
 * Idempotent: uses unique synthetic PANs each run; does not call ITD.
 *
 * Usage: node scripts/pan-api-isolated-demo.mjs
 */
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { exportAllDataExcelCsv } from '../src/utils/csvExport.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LIVE = path.resolve(ROOT, 'data');
const E2E = path.resolve(ROOT, 'data-e2e');
const PORT = process.env.PAN_DEMO_PORT || '3107';
const BASE = `http://127.0.0.1:${PORT}`;
const EMAIL = process.env.E2E_EMAIL || 'e2e.tester@example.com';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTest@Pass123!';
const PORTAL = 'E2ePortal@Test99';

if (path.resolve(E2E) === path.resolve(LIVE)) {
  console.error('[pan-api-demo] Refusing: data-e2e resolves to live data/');
  process.exit(1);
}

const prep = spawnSync(process.execPath, [path.join(__dirname, 'e2e-prepare-data-dir.mjs')], {
  cwd: ROOT,
  encoding: 'utf8',
});
if (prep.status !== 0) {
  console.error(prep.stdout, prep.stderr);
  process.exit(1);
}

const assert = spawnSync(process.execPath, [path.join(__dirname, 'e2e-assert-isolation.mjs')], {
  cwd: ROOT,
  encoding: 'utf8',
  env: { ...process.env, DATA_DIR: E2E, E2E_ISOLATION: '1' },
});
if (assert.status !== 0) {
  console.error(assert.stdout, assert.stderr);
  process.exit(1);
}

const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: ROOT,
  shell: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT,
    DATA_DIR: E2E,
    E2E_ISOLATION: '1',
    COOKIE_SECURE: 'false',
    BACKUP_ENCRYPTION_KEY_FILE: path.join(E2E, 'BACKUP_ENCRYPTION_KEY'),
  },
});

function killServer() {
  try {
    child.kill('SIGTERM');
  } catch {
    /* ignore */
  }
}

process.on('exit', killServer);
process.on('SIGINT', () => {
  killServer();
  process.exit(130);
});

async function waitHealth(ms = 60000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('E2E server health timeout');
}

function cookieJar(res, prior = '') {
  const raw = res.headers.getSetCookie?.() || [];
  const parts = raw.map((c) => c.split(';')[0]);
  const map = new Map();
  for (const p of (prior ? prior.split('; ') : []).concat(parts)) {
    if (!p) continue;
    const i = p.indexOf('=');
    if (i > 0) map.set(p.slice(0, i), p);
  }
  return [...map.values()].join('; ');
}

async function main() {
  await waitHealth();
  let cookie = '';

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  cookie = cookieJar(login, cookie);
  if (!login.ok) throw new Error(`login failed ${login.status}`);

  const n = Date.now() % 100000;
  const pan = `ZZAPA${String(n % 10000).padStart(4, '0')}Z`;
  const name = `E2E PanAudit ${n}`;

  const results = [];

  const bad = await fetch(`${BASE}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name: `${name} Bad`,
      pan: 'ABCDE1234F',
      password: PORTAL,
    }),
  });
  const badBody = await bad.json().catch(() => ({}));
  results.push({
    id: 'api-reject-invalid-entity-D',
    status: bad.status,
    pass:
      bad.status === 400 &&
      String(badBody.error || '').includes('ABCPK1234D') &&
      String(badBody.error || '').match(/Income Tax Department/i) != null,
    body: badBody,
  });

  const empty = await fetch(`${BASE}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name, pan: '', password: PORTAL }),
  });
  results.push({
    id: 'api-reject-empty',
    status: empty.status,
    pass: empty.status === 400,
  });

  const short = await fetch(`${BASE}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name, pan: 'ABCPE123', password: PORTAL }),
  });
  results.push({
    id: 'api-reject-short',
    status: short.status,
    pass: short.status === 400,
  });

  const created = await fetch(`${BASE}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name,
      pan: pan.toLowerCase(),
      password: PORTAL,
      phone: '9876543210',
      remark: 'PAN_AUDIT_SYNTHETIC_ONLY',
    }),
  });
  const createdBody = await created.json().catch(() => ({}));
  results.push({
    id: 'api-create-lowercase-normalized',
    status: created.status,
    pass: created.status === 201 && createdBody.client?.pan === pan,
    savedPan: createdBody.client?.pan,
  });

  const clientId = createdBody.client?.id;

  const dup = await fetch(`${BASE}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name: `${name} Dup`,
      pan: ` ${pan.toLowerCase()} `,
      password: PORTAL,
    }),
  });
  results.push({
    id: 'api-reject-duplicate',
    status: dup.status,
    pass: dup.status === 409,
  });

  if (clientId) {
    const edited = await fetch(`${BASE}/api/clients/${clientId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: `${name} Edited`,
        pan,
        phone: '9876543210',
        remark: 'PAN_AUDIT_EDITED',
      }),
    });
    const editedBody = await edited.json().catch(() => ({}));
    results.push({
      id: 'api-edit-keep-pan',
      status: edited.status,
      pass: edited.ok && editedBody.client?.pan === pan && editedBody.client?.name?.includes('Edited'),
    });
  }

  const ledgerRes = await fetch(`${BASE}/api/ledger`, {
    headers: { Cookie: cookie },
  });
  const ledger = await ledgerRes.json();
  const found = (ledger.clients || []).find((c) => c.pan === pan);
  results.push({
    id: 'ledger-search-by-pan',
    pass: !!found && found.remark === 'PAN_AUDIT_EDITED',
  });

  const csv = exportAllDataExcelCsv(ledger.clients || [], ledger.assessmentYears || []);
  results.push({
    id: 'csv-export-contains-pan',
    pass: csv.includes(pan) && !csv.includes(PORTAL),
  });

  const report = await fetch(`${BASE}/api/clients/pan-validation-report`, {
    headers: { Cookie: cookie },
  });
  const reportBody = await report.json().catch(() => ({}));
  results.push({
    id: 'pan-validation-report-ok',
    status: report.status,
    pass: report.ok && typeof reportBody.invalidCount === 'number',
    invalidCount: reportBody.invalidCount,
  });

  // Confirm live ledger untouched (mtime or absence of synthetic name)
  const liveLedger = path.join(LIVE, 'ledger.json');
  let liveUntouched = true;
  if (fs.existsSync(liveLedger)) {
    const liveText = fs.readFileSync(liveLedger, 'utf8');
    liveUntouched = !liveText.includes('PAN_AUDIT_SYNTHETIC_ONLY') && !liveText.includes(name);
  }
  results.push({ id: 'live-data-untouched', pass: liveUntouched });

  const failed = results.filter((r) => !r.pass);
  console.log(
    JSON.stringify(
      {
        note: 'Isolated data-e2e API PAN demo. No ITD calls. Live data/ not modified.',
        dataDir: E2E,
        syntheticPan: pan,
        results,
        summary: { total: results.length, passed: results.length - failed.length, failed: failed.length },
      },
      null,
      2
    )
  );

  killServer();
  await new Promise((r) => setTimeout(r, 500));
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  killServer();
  process.exit(1);
});
