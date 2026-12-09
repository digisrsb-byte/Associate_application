/**
 * Isolated verification for LOCAL TEST portal encryption key lifecycle.
 * Uses temp DATA_DIR only — never project ./data or production .env.
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import {
  decryptPortalPassword,
  encryptPortalPassword,
  isEncryptedPortalPassword,
  loadPortalEncryptionKey,
} from '../portalCrypto.ts';

const require = createRequire(import.meta.url);
const {
  ensureLocalTestPortalEncryptionKey,
  isValidPortalKeyMaterial,
  PORTAL_KEY_FILENAME,
  BACKUP_KEY_FILENAME,
} = require('../electron/localTestPortalKey.cjs');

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
  '.local-test-portal-key-verify',
  `run-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
);
fs.rmSync(path.dirname(tmpRoot), { recursive: true, force: true });
fs.mkdirSync(tmpRoot, { recursive: true });

const dataDir = path.join(tmpRoot, 'data-local-test');
fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });

// Seed backup key first (must remain distinct from portal key)
const backupMaterial = crypto.randomBytes(32).toString('base64');
fs.writeFileSync(
  path.join(dataDir, BACKUP_KEY_FILENAME),
  `${backupMaterial}\n`,
  { encoding: 'utf8', mode: 0o600 }
);

try {
  // 1) First launch generates a valid key
  const first = ensureLocalTestPortalEncryptionKey({ dataDir });
  assert(first.created === true, 'expected created=true on first launch');
  assert(isValidPortalKeyMaterial(first.keyMaterial), 'generated key invalid');
  assert(
    loadPortalEncryptionKey(first.keyMaterial).ok === true,
    'portalCrypto rejects generated key'
  );
  assert(first.keyMaterial !== backupMaterial, 'portal key must not equal backup key');
  assert(
    fs.existsSync(path.join(dataDir, PORTAL_KEY_FILENAME)),
    'key file missing after generate'
  );
  pass('1.first_launch_generates_valid_key');

  // 2) Restart reuses exactly the same key
  const second = ensureLocalTestPortalEncryptionKey({ dataDir });
  assert(second.created === false, 'expected created=false on restart');
  assert(second.keyMaterial === first.keyMaterial, 'key changed on restart');
  pass('2.restart_reuses_same_key');

  // 3) Encrypt / decrypt round-trip
  const loaded = loadPortalEncryptionKey(first.keyMaterial);
  assert(loaded.ok, 'load failed');
  const blob = encryptPortalPassword('SyntheticPortal!1', loaded.key);
  assert(isEncryptedPortalPassword(blob), 'blob not encrypted');
  assert(
    decryptPortalPassword(blob, loaded.key) === 'SyntheticPortal!1',
    'decrypt mismatch'
  );
  pass('3.encrypt_decrypt_roundtrip');

  // 6) Invalid / missing handled safely
  let missingOk = false;
  try {
    const emptyDir = path.join(tmpRoot, 'empty-missing');
    fs.mkdirSync(emptyDir, { recursive: true });
    const g = ensureLocalTestPortalEncryptionKey({ dataDir: emptyDir });
    missingOk = g.created && isValidPortalKeyMaterial(g.keyMaterial);
  } catch (e) {
    missingOk = false;
    fail('6a.missing_generates', String(e));
  }
  if (missingOk) pass('6a.missing_generates_safely');

  const badDir = path.join(tmpRoot, 'bad-key');
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, PORTAL_KEY_FILENAME), 'not-a-valid-key\n', 'utf8');
  let threwInvalid = false;
  try {
    ensureLocalTestPortalEncryptionKey({ dataDir: badDir });
  } catch {
    threwInvalid = true;
  }
  assert(threwInvalid, 'invalid key file should throw (no auto-rotate)');
  const stillBad = fs.readFileSync(path.join(badDir, PORTAL_KEY_FILENAME), 'utf8').trim();
  assert(stillBad === 'not-a-valid-key', 'invalid key file was overwritten');
  pass('6b.invalid_key_fails_without_overwrite');

  // Same as backup → refuse when file already equals backup
  const collideDir = path.join(tmpRoot, 'collide');
  fs.mkdirSync(collideDir, { recursive: true });
  fs.writeFileSync(path.join(collideDir, BACKUP_KEY_FILENAME), `${backupMaterial}\n`, 'utf8');
  fs.writeFileSync(path.join(collideDir, PORTAL_KEY_FILENAME), `${backupMaterial}\n`, 'utf8');
  let threwReuse = false;
  try {
    ensureLocalTestPortalEncryptionKey({ dataDir: collideDir });
  } catch {
    threwReuse = true;
  }
  assert(threwReuse, 'reuse of backup key should throw');
  pass('6c.backup_key_reuse_refused');

  // 7) Source must not log/print key material
  const helperSrc = fs.readFileSync(
    path.join(root, 'electron', 'localTestPortalKey.cjs'),
    'utf8'
  );
  const mainSrc = fs.readFileSync(
    path.join(root, 'electron', 'main.local-test.cjs'),
    'utf8'
  );
  assert(!/console\.(log|info|debug|error|warn)\([^)]*keyMaterial/.test(helperSrc), 'helper logs key');
  assert(!/console\.(log|info|debug|error|warn)\([^)]*PORTAL_PASSWORD/.test(mainSrc), 'main logs key');
  assert(mainSrc.includes('ensureLocalTestPortalEncryptionKey'), 'main missing ensure call');
  assert(mainSrc.includes('PORTAL_PASSWORD_ENCRYPTION_KEY: portalKey.keyMaterial'), 'main missing env wire');
  pass('7.no_key_logging_in_sources');

  // 8) Import duplicate UI untouched
  const reviewSrc = fs.readFileSync(
    path.join(root, 'src', 'components', 'ImportReviewPanel.tsx'),
    'utf8'
  );
  assert(reviewSrc.includes('Exact repeats'), 'ImportReviewPanel unexpectedly changed');
  assert(reviewSrc.includes('Confirm and import'), 'ImportReviewPanel missing confirm');
  pass('8.import_duplicate_ui_unchanged');

  // 4–5) Server store via import API + restart decrypt (isolated)
  await runServerImportChecks(dataDir, first.keyMaterial);
} catch (err) {
  fail('fatal', err instanceof Error ? err.stack || err.message : String(err));
} finally {
  // Cleanup isolated temp (never project data)
  try {
    fs.rmSync(path.dirname(tmpRoot), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ ok: failed.length === 0, passed: results.filter((r) => r.ok).length, failed: failed.length, results }, null, 2));
process.exit(failed.length ? 1 : 0);

async function runServerImportChecks(dataDir, keyMaterial) {
  const serverPath = path.join(root, 'server.mjs');
  if (!fs.existsSync(serverPath)) {
    fail('4.excel_import_path', 'server.mjs missing — run npm run build first');
    return;
  }

  // Ensure synthetic auth/ledger for login + import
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
      clients: [],
      gstMonths: ['Apr 2026'],
      gstClients: [],
    }),
    'utf8'
  );

  const port = 37981;
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    ASSOCIATE_SERVE_DIST: '1',
    ASSOCIATE_LOCAL_DESKTOP_TEST: '1',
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
    PORTAL_PASSWORD_ENCRYPTION_KEY: keyMaterial,
  };
  // Do not leak ambient production URLs into child
  delete env.CLOUD_RUN_URL;

  const proc = spawn(process.execPath, [serverPath], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let errBuf = '';
  let outBuf = '';
  proc.stderr.on('data', (d) => {
    errBuf += String(d);
  });
  proc.stdout.on('data', (d) => {
    outBuf += String(d);
  });

  const stop = () => {
    try {
      proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  };

  try {
    await waitHealth(port, 45000);

    const login = await postJson(port, '/api/auth/login', {
      email: 'local.desktop.tester@example.com',
      password: 'LocalDesktop@Test1!',
    });
    assert(login.status === 200, `login failed status=${login.status}`);
    const cookieHeader = cookieHeaderFrom(login.headers);

    // Simulate Excel Password/Passwords column via direct IT import payload
    const importRes = await postJson(
      port,
      '/api/import/it',
      {
        mode: 'merge',
        onConflict: 'update',
        clients: [
          {
            name: 'Synthetic Portal Client',
            pan: 'AAAPA1234A',
            phone: '9000000001',
            password: 'ExcelPortalPass!9',
            filings: {
              'AY 2026-27': { fees: 1000, received: 500 },
            },
          },
        ],
      },
      cookieHeader
    );
    assert(
      importRes.status === 200 || importRes.status === 201,
      `import failed status=${importRes.status} body=${importRes.body.slice(0, 300)}`
    );
    assert(
      !/PORTAL_PASSWORD_ENCRYPTION_KEY/.test(importRes.body),
      'import response leaked key name with value context'
    );
    assert(!/"password"\s*:\s*"ExcelPortalPass/.test(importRes.body), 'plaintext password in response');

    const ledger1 = JSON.parse(fs.readFileSync(path.join(dataDir, 'ledger.json'), 'utf8'));
    const client1 = ledger1.clients.find((c) => c.pan === 'AAAPA1234A');
    assert(client1, 'imported client missing');
    assert(isEncryptedPortalPassword(client1.passwordEnc), 'passwordEnc missing after import');
    assert(!client1.password, 'plaintext password persisted after import');
    pass('4.excel_password_column_import_encrypts');

    // Reveal (authorized) proves decrypt works with same key
    const ledgerApi = await getJson(port, '/api/ledger', cookieHeader);
    assert(ledgerApi.status === 200, `ledger api status=${ledgerApi.status}`);
    assert(!String(ledgerApi.body).includes(keyMaterial), 'key leaked in ledger API');
    assert(!/"password"\s*:\s*"ExcelPortalPass/.test(ledgerApi.body), 'plaintext in ledger API');
    const listed = JSON.parse(ledgerApi.body);
    const row = (listed.clients || []).find((c) => c.pan === 'AAAPA1234A');
    assert(row && row.hasPortalPassword === true, 'hasPortalPassword not true');
    assert(!row.password && !row.passwordEnc, 'ciphertext/plaintext exposed to frontend list');

    const id = row.id;
    const reveal = await postJson(
      port,
      `/api/clients/${id}/reveal-portal-password`,
      {},
      cookieHeader
    );
    assert(reveal.status === 200, `reveal failed ${reveal.status} ${reveal.body.slice(0, 200)}`);
    const revealed = JSON.parse(reveal.body);
    assert(revealed.password === 'ExcelPortalPass!9', 'reveal mismatch');
    assert(!String(reveal.body).includes(keyMaterial), 'key in reveal response');
    pass('3b.server_encrypt_decrypt_via_api');
    pass('7b.no_key_in_api_responses');

    stop();
    await waitExit(proc, 5000);

    // 5) Restart with same key file — decrypt still works
    const reused = ensureLocalTestPortalEncryptionKey({ dataDir });
    assert(reused.keyMaterial === keyMaterial, 'key changed before restart boot');
    const loaded = loadPortalEncryptionKey(reused.keyMaterial);
    assert(loaded.ok, 'reload key failed');
    const ledger2 = JSON.parse(fs.readFileSync(path.join(dataDir, 'ledger.json'), 'utf8'));
    const client2 = ledger2.clients.find((c) => c.pan === 'AAAPA1234A');
    assert(
      decryptPortalPassword(client2.passwordEnc, loaded.key) === 'ExcelPortalPass!9',
      'post-restart decrypt failed'
    );
    pass('5.restart_preserves_decrypt');

    // Logs must not contain key material
    assert(!outBuf.includes(keyMaterial), 'stdout contained key');
    assert(!errBuf.includes(keyMaterial), 'stderr contained key');
    pass('7c.no_key_in_server_stdio');
  } catch (err) {
    fail(
      'server_checks',
      err instanceof Error ? err.message : String(err)
    );
  } finally {
    stop();
    await waitExit(proc, 3000).catch(() => {});
  }
}

function waitHealth(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve(true);
          return;
        }
        if (Date.now() > deadline) reject(new Error('health timeout'));
        else setTimeout(tick, 250);
      });
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('health timeout'));
        else setTimeout(tick, 250);
      });
    };
    tick();
  });
}

function postJson(port, pathname, json, cookie = '') {
  const body = JSON.stringify(json);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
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
    req.write(body);
    req.end();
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

function getJson(port, pathname, cookie = '') {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        headers: cookie ? { Cookie: cookie } : {},
        timeout: 10000,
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
  });
}

function waitExit(proc, ms) {
  return new Promise((resolve) => {
    if (proc.exitCode != null || proc.killed) {
      resolve();
      return;
    }
    const t = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, ms);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}
