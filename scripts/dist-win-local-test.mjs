/**
 * Full-stack LOCAL TEST Windows installer.
 * Packages latest dist/ + server.mjs + Electron local-test main.
 * Never packages desktop-config.json, .env, or live data/.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const require = createRequire(import.meta.url);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staging = path.join(root, '.electron-local-test-build');
const outDir = path.join(root, 'release-local-test');
const builderConfigSrc = path.join(root, 'electron-builder.local-test.json');
const prodConfigPath = path.join(root, 'desktop-config.json');
const PROD_HOST = 'associate-web-836203758406.asia-south1.run.app';

function fail(msg) {
  console.error(`[dist:win:local-test] FAIL: ${msg}`);
  process.exit(1);
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function copyDir(src, dest, filterFn) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (filterFn && !filterFn(entry.name, path.join(src, entry.name))) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to, filterFn);
    else fs.copyFileSync(from, to);
  }
}

function copyRecursive(from, to) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) {
      copyRecursive(path.join(from, name), path.join(to, name));
    }
    return;
  }
  fs.copyFileSync(from, to);
}

function scanForNeedle(dir, needle, label) {
  if (!fs.existsSync(dir)) return;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const name of fs.readdirSync(cur)) {
      const p = path.join(cur, name);
      let st;
      try {
        st = fs.statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        stack.push(p);
        continue;
      }
      if (st.size > 30 * 1024 * 1024) continue;
      if (/\.(exe|dll|pak|bin|dat|map)$/i.test(name)) continue;
      try {
        const buf = fs.readFileSync(p);
        if (buf.includes(Buffer.from(needle))) {
          fail(`${label}: found ${needle} in ${path.relative(root, p)}`);
        }
      } catch {
        /* ignore */
      }
    }
  }
}

console.log('[dist:win:local-test] Building full-stack LOCAL TEST installer…');

if (!fs.existsSync(builderConfigSrc)) fail('missing electron-builder.local-test.json');
const prodHashBefore = fs.existsSync(prodConfigPath)
  ? sha256File(prodConfigPath)
  : null;

// Fresh frontend + server bundle from current branch sources
console.log('[dist:win:local-test] Running npm run build…');
const build = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['run', 'build'],
  { cwd: root, stdio: 'inherit', shell: true, env: process.env }
);
if (build.status !== 0) fail('npm run build failed');

if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  fail('dist/index.html missing after build');
}
if (!fs.existsSync(path.join(root, 'server.mjs'))) {
  fail('server.mjs missing after build');
}

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const testBuild = JSON.parse(fs.readFileSync(builderConfigSrc, 'utf8'));
const filesJson = JSON.stringify(testBuild);
if (filesJson.includes('desktop-config.json')) {
  fail('local-test builder config must not reference desktop-config.json');
}

fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });

copyDir(path.join(root, 'electron'), path.join(staging, 'electron'), (name) => {
  // Do not ship one-off bak files
  return !name.endsWith('.bak-pre-srsb') && name !== '.gitkeep';
});
copyDir(path.join(root, 'dist'), path.join(staging, 'dist'));
fs.copyFileSync(path.join(root, 'server.mjs'), path.join(staging, 'server.mjs'));

const stagingPkg = {
  name: 'associate-it-gst-ledger-local-test',
  private: true,
  version: rootPkg.version,
  description: 'LOCAL TEST full-stack — not for production',
  author: rootPkg.author,
  main: 'electron/main.local-test.cjs',
  productName: 'ASSOCIATE IT GST Ledger LOCAL TEST',
  type: 'module',
  dependencies: {
    dotenv: rootPkg.dependencies.dotenv,
    exceljs: rootPkg.dependencies.exceljs,
    express: rootPkg.dependencies.express,
    pg: rootPkg.dependencies.pg,
    xlsx: rootPkg.dependencies.xlsx,
  },
  devDependencies: {
    electron: rootPkg.devDependencies.electron,
    'electron-builder': rootPkg.devDependencies['electron-builder'],
  },
  build: testBuild,
};
fs.writeFileSync(
  path.join(staging, 'package.json'),
  JSON.stringify(stagingPkg, null, 2) + '\n',
  'utf8'
);

if (fs.existsSync(path.join(staging, 'desktop-config.json'))) {
  fail('staging must not contain desktop-config.json');
}
if (fs.existsSync(path.join(staging, '.env'))) {
  fail('staging must not contain .env');
}
if (fs.existsSync(path.join(staging, 'data'))) {
  fail('staging must not contain data/');
}

console.log('[dist:win:local-test] npm install --omit=dev in staging…');
const install = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['install', '--omit=dev', '--no-audit', '--no-fund'],
  { cwd: staging, stdio: 'inherit', shell: true, env: process.env }
);
if (install.status !== 0) fail('staging npm install failed');

// electron + electron-builder needed as devDeps for packaging
const installDev = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  [
    'install',
    '--no-save',
    '--no-audit',
    '--no-fund',
    `electron@${rootPkg.devDependencies.electron}`,
    `electron-builder@${rootPkg.devDependencies['electron-builder']}`,
  ],
  { cwd: staging, stdio: 'inherit', shell: true, env: process.env }
);
if (installDev.status !== 0) fail('staging electron tooling install failed');

fs.rmSync(outDir, { recursive: true, force: true });

console.log('[dist:win:local-test] electron-builder…');
const builderCli = path.join(staging, 'node_modules', 'electron-builder', 'cli.js');
const run = spawnSync(process.execPath, [builderCli, '--win', 'nsis', '--x64'], {
  cwd: staging,
  stdio: 'inherit',
  env: {
    ...process.env,
    DESKTOP_APP_URL: '',
    DATABASE_URL: '',
  },
});
if (run.status !== 0) fail(`electron-builder exited ${run.status}`);

const stagingOut = path.join(staging, 'release-local-test');
if (!fs.existsSync(stagingOut)) fail('staging release-local-test missing');
fs.mkdirSync(outDir, { recursive: true });
for (const name of fs.readdirSync(stagingOut)) {
  const from = path.join(stagingOut, name);
  const to = path.join(outDir, name);
  fs.rmSync(to, { recursive: true, force: true });
  copyRecursive(from, to);
}

if (prodHashBefore) {
  const after = sha256File(prodConfigPath);
  if (after !== prodHashBefore) fail('production desktop-config.json was modified');
}

const unpacked = path.join(outDir, 'win-unpacked');
const resourcesApp = path.join(unpacked, 'resources', 'app');
if (!fs.existsSync(path.join(resourcesApp, 'server.mjs'))) {
  fail('packaged resources/app/server.mjs missing');
}
if (!fs.existsSync(path.join(resourcesApp, 'dist', 'index.html'))) {
  fail('packaged resources/app/dist/index.html missing');
}
if (!fs.existsSync(path.join(resourcesApp, 'electron', 'main.local-test.cjs'))) {
  fail('packaged main.local-test.cjs missing');
}
if (!fs.existsSync(path.join(resourcesApp, 'electron', 'localTestPortalKey.cjs'))) {
  fail('packaged localTestPortalKey.cjs missing');
}
const packagedMain = fs.readFileSync(
  path.join(resourcesApp, 'electron', 'main.local-test.cjs'),
  'utf8'
);
if (!packagedMain.includes('ensureLocalTestPortalEncryptionKey')) {
  fail('packaged main.local-test.cjs missing portal key ensure');
}
if (!packagedMain.includes('ELECTRON_RUN_AS_NODE')) {
  fail('packaged main.local-test.cjs missing ELECTRON_RUN_AS_NODE');
}
// Runtime generation only — installer must not embed a fixed 32-byte portal key constant.
if (/PORTAL_PASSWORD_ENCRYPTION_KEY:\s*['"][A-Za-z0-9+/=]{40,}['"]/.test(packagedMain)) {
  fail('packaged main appears to embed a fixed PORTAL_PASSWORD_ENCRYPTION_KEY');
}
if (fs.existsSync(path.join(resourcesApp, 'desktop-config.json'))) {
  fail('packaged desktop-config.json must not exist');
}
if (fs.existsSync(path.join(unpacked, 'resources', 'desktop-config.json'))) {
  fail('extraResources desktop-config.json must not exist');
}

scanForNeedle(resourcesApp, PROD_HOST, 'packaged app');
scanForNeedle(path.join(unpacked, 'resources'), PROD_HOST, 'packaged resources');

// Smoke: boot packaged server briefly with isolated temp DATA_DIR
const smokeDir = path.join(root, '.local-desktop-test-smoke-data');
fs.rmSync(smokeDir, { recursive: true, force: true });
fs.mkdirSync(path.join(smokeDir, 'backups'), { recursive: true });
const smokePort = 37991;
const {
  ensureLocalTestPortalEncryptionKey,
} = require(path.join(root, 'electron', 'localTestPortalKey.cjs'));
const smokePortal = ensureLocalTestPortalEncryptionKey({ dataDir: smokeDir });
const smokeEnv = {
  ...process.env,
  NODE_ENV: 'development',
  ASSOCIATE_SERVE_DIST: '1',
  ASSOCIATE_LOCAL_DESKTOP_TEST: '1',
  AUTH_BACKEND: 'json',
  BUSINESS_DATA_BACKEND: 'json',
  DATA_DIR: smokeDir,
  HOST: '127.0.0.1',
  PORT: String(smokePort),
  COOKIE_SECURE: 'false',
  SMS_PROVIDER: 'mock',
  ALLOW_MOCK_SMS: '1',
  DATABASE_URL: '',
  AUTH_ORGANIZATION_ID: '',
  DESKTOP_APP_URL: '',
  PORTAL_PASSWORD_ENCRYPTION_KEY: smokePortal.keyMaterial,
};

const seed = spawnSync(
  process.execPath,
  [
    '-e',
    `const fs=require('fs');const crypto=require('crypto');const path=require('path');
const dir=process.env.DATA_DIR;
const salt=crypto.randomBytes(16);const hash=crypto.scryptSync('LocalDesktop@Test1!',salt,64).toString('hex');
const rSalt=crypto.randomBytes(16);const rHash=crypto.scryptSync(crypto.randomBytes(16),rSalt,64).toString('hex');
fs.writeFileSync(path.join(dir,'auth.json'), JSON.stringify({
  email:'local.desktop.tester@example.com', passwordSalt:salt.toString('hex'), passwordHash:hash,
  recoverySalt:rSalt.toString('hex'), recoveryHash:rHash, updatedAt:new Date().toISOString(), passwordReset:null
},null,2));
fs.writeFileSync(path.join(dir,'ledger.json'), JSON.stringify({
  assessmentYears:['AY 2026-27'], clients:[], gstMonths:['Apr 2026'], gstClients:[]
},null,2));`,
  ],
  { env: smokeEnv, encoding: 'utf8' }
);
if (seed.status !== 0) fail(`smoke seed failed: ${seed.stderr || seed.stdout}`);

const serverPath = path.join(resourcesApp, 'server.mjs');
const smokeScript = path.join(root, 'scripts', 'smoke-local-desktop-server.mjs');
const smokeProc = spawnSync(
  process.execPath,
  [smokeScript, serverPath, resourcesApp],
  {
    cwd: resourcesApp,
    env: smokeEnv,
    encoding: 'utf8',
    timeout: 90000,
  }
);
console.log(smokeProc.stdout || '');
if (smokeProc.status !== 0) {
  console.error(smokeProc.stderr || '');
  fail(`packaged server smoke failed code=${smokeProc.status}`);
}

fs.rmSync(smokeDir, { recursive: true, force: true });

const exeName = `ASSOCIATE-IT-GST-Ledger-LOCAL-TEST-Setup-${rootPkg.version}-x64.exe`;
const exePath = path.join(outDir, exeName);
if (!fs.existsSync(exePath)) fail(`missing ${exeName}`);
const st = fs.statSync(exePath);
console.log('[dist:win:local-test] SUCCESS');
console.log(`  exe: ${exePath}`);
console.log(`  size_bytes: ${st.size}`);
console.log(`  product: ASSOCIATE IT GST Ledger LOCAL TEST`);
console.log(`  synthetic_login: ${'local.desktop.tester@example.com'} / LocalDesktop@Test1!`);
console.log('  storage: %APPDATA%/ASSOCIATE IT GST Ledger LOCAL TEST/data-local-test');
console.log('  note: Installer was not launched.');
