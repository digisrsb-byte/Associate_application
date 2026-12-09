/**
 * Smoke: boot packaged server.mjs on loopback, health + synthetic login, then exit.
 * Env: DATA_DIR, PORT, and AUTH/BUSINESS json flags must already be set by caller.
 */
import http from 'http';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const serverPath = process.argv[2];
const appRoot = process.argv[3] || path.dirname(serverPath);
const port = Number(process.env.PORT || 0);
if (!serverPath || !port) {
  console.error('Usage: node smoke-local-desktop-server.mjs <server.mjs> <appRoot>');
  process.exit(1);
}

const proc = spawn(process.execPath, [serverPath], {
  cwd: appRoot,
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let errBuf = '';
proc.stderr.on('data', (d) => {
  errBuf += String(d);
  if (errBuf.length > 6000) errBuf = errBuf.slice(-6000);
});
proc.stdout.on('data', () => {});

function get(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: pathname, timeout: 3000 },
      (res) => {
        let body = '';
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => resolve({ status: res.statusCode || 0, body }));
      }
    );
    req.on('error', reject);
  });
}

function post(pathname, json) {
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
        },
        timeout: 5000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode || 0, body: data })
        );
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const deadline = Date.now() + 45000;
let healthy = false;
while (Date.now() < deadline) {
  try {
    const r = await get('/api/health');
    if (r.status > 0 && r.status < 500) {
      healthy = true;
      break;
    }
  } catch {
    /* retry */
  }
  await new Promise((r) => setTimeout(r, 300));
}

if (!healthy) {
  console.error('HEALTH_FAIL');
  console.error(errBuf.slice(-800));
  try {
    proc.kill('SIGTERM');
  } catch {
    /* ignore */
  }
  process.exit(2);
}

const login = await post('/api/auth/login', {
  email: 'local.desktop.tester@example.com',
  password: 'LocalDesktop@Test1!',
});

const index = await get('/').catch(() => ({ status: 0, body: '' }));
const hasAsset = index.body.includes('index-') && index.body.includes('.js');

// Confirm current-branch UI markers inside the served JS bundle when possible
let otpInBundle = false;
const assetMatch = index.body.match(/\/assets\/(index-[^"]+\.js)/);
if (assetMatch) {
  const asset = await get(`/assets/${assetMatch[1]}`).catch(() => ({
    status: 0,
    body: '',
  }));
  otpInBundle =
    asset.body.includes('otp-request') || asset.body.includes('otp-verify');
}

try {
  proc.kill('SIGTERM');
} catch {
  /* ignore */
}

if (login.status !== 200) {
  console.error('LOGIN_FAIL', login.status, login.body.slice(0, 300));
  console.error(errBuf.slice(-800));
  process.exit(3);
}

console.log(
  JSON.stringify({
    ok: true,
    health: true,
    login: true,
    spaHtml: index.status === 200,
    spaHasAsset: hasAsset,
    otpInBundle,
  })
);
