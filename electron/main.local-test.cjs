/**
 * LOCAL TEST desktop shell — full stack on loopback.
 *
 * - Bundles/serves the latest frontend (dist/) + Express API (server.mjs)
 * - NEVER loads Cloud Run / DESKTOP_APP_URL / desktop-config.json
 * - Isolated userData + DATA_DIR (JSON auth/ledger only)
 * - Synthetic owner accounts; SMS mock allowed (non-production NODE_ENV)
 *
 * Production thin-client remains electron/main.cjs.
 */
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const http = require('http');
const {
  ensureLocalTestPortalEncryptionKey,
} = require('./localTestPortalKey.cjs');

const APP_NAME = 'ASSOCIATE IT GST Ledger LOCAL TEST';
const SYNTHETIC_EMAIL = 'local.desktop.tester@example.com';
const SYNTHETIC_PASSWORD = 'LocalDesktop@Test1!';

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {import('child_process').ChildProcess | null} */
let serverProc = null;
let serverPort = 0;
let lastLoadError = '';

app.setName(APP_NAME);

function iconPath() {
  const ico = path.join(__dirname, 'resources', 'icon.ico');
  const png = path.join(__dirname, 'resources', 'icon.png');
  if (fs.existsSync(ico)) return ico;
  if (fs.existsSync(png)) return png;
  return undefined;
}

/** Project / packaged app root (parent of electron/). */
function resolveAppRoot() {
  return path.resolve(__dirname, '..');
}

function scryptHash(secret, saltBuf) {
  return crypto.scryptSync(secret, saltBuf, 64).toString('hex');
}

function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString('hex'), hash: scryptHash(secret, salt) };
}

function ensureSyntheticDataDir(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const marker = path.join(dataDir, 'LOCAL_DESKTOP_TEST_MARKER.txt');
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(
      marker,
      'LOCAL DESKTOP TEST DATA ONLY — synthetic accounts, not production.\n',
      'utf8'
    );
  }

  const keyPath = path.join(dataDir, 'BACKUP_ENCRYPTION_KEY');
  if (!fs.existsSync(keyPath)) {
    const key = crypto.randomBytes(32).toString('base64');
    fs.writeFileSync(keyPath, `${key}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  const emptyLedger = {
    assessmentYears: [
      'AY 2019-20',
      'AY 2020-21',
      'AY 2021-22',
      'AY 2022-23',
      'AY 2023-24',
      'AY 2024-25',
      'AY 2025-26',
      'AY 2026-27',
    ],
    clients: [],
    gstMonths: [
      'Apr 2026',
      'May 2026',
      'Jun 2026',
      'Jul 2026',
      'Aug 2026',
      'Sep 2026',
      'Oct 2026',
      'Nov 2026',
      'Dec 2026',
      'Jan 2027',
      'Feb 2027',
      'Mar 2027',
    ],
    gstClients: [],
  };

  const ledgerPath = path.join(dataDir, 'ledger.json');
  if (!fs.existsSync(ledgerPath)) {
    fs.writeFileSync(ledgerPath, JSON.stringify(emptyLedger, null, 2), 'utf8');
  }

  const authPath = path.join(dataDir, 'auth.json');
  if (!fs.existsSync(authPath)) {
    const pwd = hashSecret(SYNTHETIC_PASSWORD);
    const recovery = hashSecret(crypto.randomBytes(16).toString('hex'));
    const auth = {
      email: SYNTHETIC_EMAIL,
      passwordSalt: pwd.salt,
      passwordHash: pwd.hash,
      recoverySalt: recovery.salt,
      recoveryHash: recovery.hash,
      updatedAt: new Date().toISOString(),
      passwordReset: null,
      _comment:
        'LOCAL DESKTOP TEST ONLY — synthetic owner. Not a production account.',
    };
    fs.writeFileSync(authPath, JSON.stringify(auth, null, 2), 'utf8');
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      s.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
    s.on('error', reject);
  });
}

function waitForHealth(port, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(
        { host: '127.0.0.1', port, path: '/api/health', timeout: 2000 },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
            resolve(true);
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error(`Health check failed status=${res.statusCode}`));
            return;
          }
          setTimeout(tryOnce, 250);
        }
      );
      req.on('error', () => {
        if (Date.now() > deadline) {
          reject(new Error('Timed out waiting for local server health'));
          return;
        }
        setTimeout(tryOnce, 250);
      });
    };
    tryOnce();
  });
}

async function startLocalServer() {
  const root = resolveAppRoot();
  const serverEntry = path.join(root, 'server.mjs');
  const distIndex = path.join(root, 'dist', 'index.html');
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`Missing server.mjs at ${serverEntry}`);
  }
  if (!fs.existsSync(distIndex)) {
    throw new Error(`Missing dist/index.html at ${distIndex}`);
  }

  const dataDir = path.join(app.getPath('userData'), 'data-local-test');
  // Hard isolation: never point at project ./data
  if (
    path.resolve(dataDir).toLowerCase().includes(`${path.sep}associate_application${path.sep}data`)
  ) {
    throw new Error('Refusing DATA_DIR that looks like project live data/');
  }
  ensureSyntheticDataDir(dataDir);

  // Isolated LOCAL TEST portal key (never production .env / never backup key).
  const portalKey = ensureLocalTestPortalEncryptionKey({ dataDir });

  serverPort = await findFreePort();
  if (!serverPort) throw new Error('Could not allocate loopback port');

  const env = {
    ...process.env,
    // Non-production so mock SMS remains allowed; ASSOCIATE_SERVE_DIST serves built UI.
    NODE_ENV: 'development',
    ASSOCIATE_SERVE_DIST: '1',
    ASSOCIATE_LOCAL_DESKTOP_TEST: '1',
    AUTH_BACKEND: 'json',
    BUSINESS_DATA_BACKEND: 'json',
    DATA_DIR: dataDir,
    HOST: '127.0.0.1',
    PORT: String(serverPort),
    COOKIE_SECURE: 'false',
    SMS_PROVIDER: 'mock',
    ALLOW_MOCK_SMS: '1',
    // Packaged process.execPath is Electron.exe — must run as Node to execute server.mjs.
    ELECTRON_RUN_AS_NODE: '1',
    // Runtime-generated LOCAL TEST key only (file under data-local-test).
    PORTAL_PASSWORD_ENCRYPTION_KEY: portalKey.keyMaterial,
    // Block dotenv from injecting a real DATABASE_URL from any ambient .env
    DATABASE_URL: '',
    AUTH_ORGANIZATION_ID: '',
    DESKTOP_APP_URL: '',
    PG_AUTH_TEST_DATABASE_URL: '',
    E2E_ISOLATION: '',
    PG_AUTH_HTTP_TEST: '',
  };

  // Never inherit a Cloud Run / remote URL into this process for navigation.
  delete env.CLOUD_RUN_URL;

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let stderrBuf = '';
  serverProc.stderr?.on('data', (chunk) => {
    stderrBuf += String(chunk);
    if (stderrBuf.length > 8000) stderrBuf = stderrBuf.slice(-8000);
  });
  serverProc.stdout?.on('data', () => {
    /* keep pipe draining */
  });

  serverProc.on('exit', (code) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      lastLoadError = `Local server exited (code=${code}). ${stderrBuf.slice(-500)}`;
    }
  });

  try {
    await waitForHealth(serverPort);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${msg}\n${stderrBuf.slice(-800)}`);
  }

  return `http://127.0.0.1:${serverPort}/`;
}

function stopLocalServer() {
  if (!serverProc || serverProc.killed) return;
  try {
    serverProc.kill('SIGTERM');
  } catch {
    /* ignore */
  }
  serverProc = null;
}

function assertLoopbackOnly(url) {
  const u = new URL(url);
  if (u.protocol !== 'http:') {
    throw new Error('LOCAL TEST shell only allows http://127.0.0.1');
  }
  const host = u.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`Refusing non-loopback URL host: ${host}`);
  }
}

async function createWindow() {
  let localUrl;
  try {
    localUrl = await startLocalServer();
    assertLoopbackOnly(localUrl);
  } catch (err) {
    lastLoadError = err instanceof Error ? err.message : String(err);
    mainWindow = new BrowserWindow({
      width: 900,
      height: 640,
      title: APP_NAME,
      icon: iconPath(),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const failHtml = `data:text/html,${encodeURIComponent(
      `<h1>Local test server failed</h1><pre>${lastLoadError.replace(/[<>&]/g, '')}</pre>`
    )}`;
    void mainWindow.loadURL(failHtml);
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    icon: iconPath(),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  const origin = new URL(localUrl).origin;

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.origin === origin) return { action: 'allow' };
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      /* ignore */
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const u = new URL(url);
      if (u.origin !== origin) {
        event.preventDefault();
        if (u.protocol === 'https:' || u.protocol === 'http:') {
          void shell.openExternal(url);
        }
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(localUrl);
}

function registerIpc() {
  ipcMain.handle('desktop:get-shell-info', () => ({
    packaged: app.isPackaged,
    appName: APP_NAME,
    ok: Boolean(serverPort),
    mode: 'local-test-full-stack',
    appUrl: serverPort ? `http://127.0.0.1:${serverPort}/` : null,
    syntheticEmail: SYNTHETIC_EMAIL,
    loadError: lastLoadError || null,
    note: 'Does not use Cloud Run or production desktop-config.json',
  }));
  ipcMain.handle('desktop:retry-load', async () => {
    stopLocalServer();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    await createWindow();
    return { ok: true };
  });
  ipcMain.handle('desktop:open-external', (_evt, url) => {
    try {
      const u = new URL(String(url || ''));
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        void shell.openExternal(u.toString());
        return { ok: true };
      }
    } catch {
      /* ignore */
    }
    return { ok: false };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    registerIpc();
    await createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  });

  app.on('window-all-closed', () => {
    stopLocalServer();
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    stopLocalServer();
  });
}
