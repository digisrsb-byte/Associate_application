/**
 * Stage 0 — Fail closed if E2E would touch live data/.
 * Usage: node scripts/e2e-assert-isolation.mjs
 * Env: DATA_DIR (required), E2E_ISOLATION should be 1
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildE2eServerEnv,
  findE2eDatabaseViolations,
  findExplicitPostgresBackends,
} from './e2e-db-guard.mjs';
import {
  E2E_PORT,
  occupiedPortMessage,
  probePort,
  resolveE2ePort,
} from './e2e-port-guard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LIVE = path.resolve(ROOT, 'data');

// Defaults for `npm run e2e:assert-isolation` — still fail-closed against live data/.
if (!(process.env.DATA_DIR || '').trim()) {
  process.env.DATA_DIR = './data-e2e';
}
if (
  process.env.E2E_ISOLATION !== '1' &&
  String(process.env.E2E_ISOLATION || '').toLowerCase() !== 'true'
) {
  process.env.E2E_ISOLATION = '1';
}

const raw = (process.env.DATA_DIR || '').trim();
if (!raw) {
  console.error('FAIL: DATA_DIR is required for E2E isolation assert');
  process.exit(1);
}

const resolved = path.resolve(raw);
const base = path.basename(resolved).toLowerCase();

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

check('DATA_DIR is set', !!raw, raw);
check('DATA_DIR basename is data-e2e', base === 'data-e2e', base);
check('DATA_DIR is not live data/', resolved !== LIVE, resolved);
check(
  'E2E_ISOLATION enabled',
  process.env.E2E_ISOLATION === '1' ||
    String(process.env.E2E_ISOLATION || '').toLowerCase() === 'true',
  process.env.E2E_ISOLATION || '(unset)'
);
check('data-e2e directory exists', fs.existsSync(resolved), resolved);
check(
  'isolation marker present',
  fs.existsSync(path.join(resolved, 'E2E_ISOLATION_MARKER.txt'))
);

// Database isolation — E2E must never be able to reach the dev/live PostgreSQL DB.
const explicitPg = findExplicitPostgresBackends(process.env);
check(
  'AUTH_BACKEND is not PostgreSQL (caller environment)',
  !explicitPg.some((v) => v.startsWith('AUTH_BACKEND')),
  process.env.AUTH_BACKEND || '(unset → json)'
);
check(
  'BUSINESS_DATA_BACKEND is not PostgreSQL (caller environment)',
  !explicitPg.some((v) => v.startsWith('BUSINESS_DATA_BACKEND')),
  process.env.BUSINESS_DATA_BACKEND || '(unset → json)'
);
{
  // What the E2E server process will actually be given (after the launcher's pinning).
  let childViolations = ['(launcher refused)'];
  try {
    const childEnv = buildE2eServerEnv(process.env, { dataDir: resolved });
    childViolations = findE2eDatabaseViolations(childEnv);
  } catch {
    /* explicit PostgreSQL in the caller env — already reported above */
  }
  check(
    'E2E server environment has no PostgreSQL backend and no DATABASE_URL',
    childViolations.length === 0,
    childViolations.join('; ')
  );
}
{
  // Informational only (names + backend kinds, never URLs/passwords): the dev .env
  // may select PostgreSQL. That is fine only because the launcher pins JSON +
  // blank DATABASE_URL, and server.ts / pool.ts refuse to use a database under
  // E2E_ISOLATION=1.
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const kinds = {};
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = /^\s*(AUTH_BACKEND|BUSINESS_DATA_BACKEND)\s*=\s*(\S*)/.exec(line);
      if (m) kinds[m[1]] = m[2].replace(/^["']|["']$/g, '').toLowerCase();
    }
    const pgInEnv = Object.entries(kinds).filter(([, v]) => /^postgres(ql)?$/.test(v));
    if (pgInEnv.length) {
      console.log(
        `INFO — .env selects PostgreSQL (${pgInEnv
          .map(([k]) => k)
          .join(', ')}); neutralised for E2E by the launcher and refused by server/pool guards`
      );
    }
  }
}

// Port isolation — E2E must use its own port (3100), never the dev server's (3000), and
// must never attach to a process that is already running. Report-only: nothing is killed.
{
  const { port, errors } = resolveE2ePort(process.env);
  check(
    `E2E port is the isolated port ${E2E_PORT} (not the dev server port 3000)`,
    errors.length === 0,
    errors.length ? errors.join(' ') : String(port)
  );
  if (errors.length === 0) {
    const reason = await probePort(port);
    check(
      `E2E port ${port} is free (nothing already listening)`,
      reason === null,
      reason === null ? '' : occupiedPortMessage(port, reason)
    );
  } else {
    console.log('INFO — skipped the port-occupancy check because the E2E port is invalid');
  }
}

const liveLedger = path.join(LIVE, 'ledger.json');
const liveAuth = path.join(LIVE, 'auth.json');
check('live ledger.json still exists (not deleted)', fs.existsSync(liveLedger));
check('live auth.json still exists (not deleted)', fs.existsSync(liveAuth));

const failed = checks.some((c) => !c.ok);
if (failed) {
  console.error('Isolation assert failed — refusing to continue.');
  process.exit(1);
}
console.log('ALL ISOLATION CHECKS PASSED');
process.exit(0);
