/**
 * Windows TEST installer build — never packages production desktop-config.json.
 *
 * Uses an isolated staging project so package.json "build.extraResources" from
 * the real app (which embeds the Cloud Run URL) cannot merge into this package.
 *
 * Does not modify production desktop-config.json.
 * Does not launch the installer.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staging = path.join(root, '.electron-test-build');
const outDir = path.join(root, 'release-test');
const prodConfigPath = path.join(root, 'desktop-config.json');
const testBuilderConfigPath = path.join(root, 'electron-builder.test.json');

function fail(msg) {
  console.error(`[dist:win:test] FAIL: ${msg}`);
  process.exit(1);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function assertNoProdUrlInText(label, text, prodHost) {
  if (String(text).includes(prodHost)) {
    fail(`${label} contains production host ${prodHost}`);
  }
}

function scanTreeForNeedle(dir, needle, label) {
  if (!fs.existsSync(dir)) return;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const name of fs.readdirSync(cur)) {
      const p = path.join(cur, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        stack.push(p);
        continue;
      }
      // Skip huge binary installer / blockmap for string scan of staging config only;
      // for post-build we still scan unpacked resources and asar.
      if (st.size > 40 * 1024 * 1024) continue;
      try {
        const buf = fs.readFileSync(p);
        if (buf.includes(Buffer.from(needle))) {
          fail(`${label}: production host found in ${path.relative(root, p)}`);
        }
      } catch {
        /* ignore unreadable */
      }
    }
  }
}

console.log('[dist:win:test] Preparing isolated TEST Windows installer (no production URL)…');

if (!fs.existsSync(prodConfigPath)) {
  fail('desktop-config.json missing — cannot verify production URL exclusion');
}
if (!fs.existsSync(testBuilderConfigPath)) {
  fail('electron-builder.test.json missing');
}

const prodRaw = fs.readFileSync(prodConfigPath, 'utf8');
const prodHashBefore = sha256File(prodConfigPath);
let prodHost = '';
try {
  const appUrl = String(JSON.parse(prodRaw).appUrl || '');
  prodHost = new URL(appUrl).hostname;
} catch {
  fail('Could not parse production desktop-config.json appUrl host');
}
if (!prodHost) fail('Production appUrl host empty');
console.log(`[dist:win:test] Production host to exclude: ${prodHost}`);

const testBuild = JSON.parse(fs.readFileSync(testBuilderConfigPath, 'utf8'));
const filesBlob = JSON.stringify(testBuild.files || []);
const extraBlob = JSON.stringify(testBuild.extraResources || []);
if (filesBlob.includes('desktop-config.json') || extraBlob.includes('desktop-config.json')) {
  fail('electron-builder.test.json must not reference desktop-config.json');
}
assertNoProdUrlInText('electron-builder.test.json', JSON.stringify(testBuild), prodHost);

// --- Safe URL / security checks (packaged mode) ---
const {
  resolveDesktopAppUrl,
} = require(path.join(root, 'electron/urlConfig.cjs'));

const missing = resolveDesktopAppUrl({
  packaged: true,
  env: {},
  userDataPath: path.join(staging, '_empty-user'),
  exeDir: path.join(staging, '_empty-exe'),
  resourcesPath: path.join(staging, '_empty-res'),
});
if (missing.ok || missing.reason !== 'missing') {
  fail(`Expected packaged missing URL → setup (got ok=${missing.ok} reason=${missing.reason})`);
}
console.log('[dist:win:test] OK — packaged missing URL → setup reason');

const http = resolveDesktopAppUrl({
  packaged: true,
  env: { DESKTOP_APP_URL: 'http://127.0.0.1:9' },
  userDataPath: path.join(staging, '_empty-user'),
});
if (http.ok || http.reason !== 'https_required') {
  fail(`Expected packaged HTTP reject (got ${http.reason})`);
}
console.log('[dist:win:test] OK — packaged HTTP rejected');

const localHttps = resolveDesktopAppUrl({
  packaged: true,
  env: { DESKTOP_APP_URL: 'https://127.0.0.1/app' },
  userDataPath: path.join(staging, '_empty-user'),
});
if (localHttps.ok || localHttps.reason !== 'localhost_forbidden') {
  fail(`Expected packaged localhost reject (got ${localHttps.reason})`);
}
console.log('[dist:win:test] OK — packaged localhost HTTPS rejected');

// Bundled resources without desktop-config.json must stay missing
const emptyRes = path.join(root, '.electron-test-build-empty-res');
fs.rmSync(emptyRes, { recursive: true, force: true });
fs.mkdirSync(emptyRes, { recursive: true });
fs.writeFileSync(
  path.join(emptyRes, 'desktop-config.example.json'),
  JSON.stringify({ appUrl: 'https://YOUR_HOSTED_ASSOCIATE_ORIGIN_HERE' }),
  'utf8'
);
const noBundled = resolveDesktopAppUrl({
  packaged: true,
  env: {},
  userDataPath: path.join(root, '.electron-test-build-empty-user'),
  resourcesPath: emptyRes,
});
fs.rmSync(emptyRes, { recursive: true, force: true });
fs.rmSync(path.join(root, '.electron-test-build-empty-user'), {
  recursive: true,
  force: true,
});
if (noBundled.ok || noBundled.reason !== 'missing') {
  fail('Example-only resources must not supply a live appUrl');
}
console.log('[dist:win:test] OK — example config is not used as live URL');

// --- Isolated staging project (avoids merging production build.extraResources) ---
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });

copyDir(path.join(root, 'electron'), path.join(staging, 'electron'));
fs.copyFileSync(
  path.join(root, 'desktop-config.example.json'),
  path.join(staging, 'desktop-config.example.json')
);

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// Thin client only — no express/pg/exceljs. Empty dependencies avoids packing
// server libs and sidesteps electron-builder node-module collector failures.
const stagingPkg = {
  name: `${rootPkg.name}-test-shell`,
  private: true,
  version: rootPkg.version,
  description: 'TEST build — ASSOCIATE IT GST Ledger (no hosted URL)',
  author: rootPkg.author,
  main: 'electron/main.cjs',
  productName: 'ASSOCIATE IT GST Ledger TEST',
  scripts: {},
  dependencies: {},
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
  fail('Staging must not contain desktop-config.json');
}
assertNoProdUrlInText(
  'staging package.json',
  fs.readFileSync(path.join(staging, 'package.json'), 'utf8'),
  prodHost
);
scanTreeForNeedle(path.join(staging, 'electron'), prodHost, 'staging electron');

// Junction/symlink to root node_modules (avoid reinstall)
const nmLink = path.join(staging, 'node_modules');
const nmTarget = path.join(root, 'node_modules');
if (!fs.existsSync(nmTarget)) fail('root node_modules missing — run npm install first');
try {
  fs.symlinkSync(nmTarget, nmLink, 'junction');
} catch (err) {
  fail(`Could not link node_modules into staging: ${err instanceof Error ? err.message : err}`);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

console.log('[dist:win:test] Running electron-builder in isolated staging…');
const builderCli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const run = spawnSync(
  process.execPath,
  [builderCli, '--win', 'nsis', '--x64'],
  {
    cwd: staging,
    env: {
      ...process.env,
      // Do not inherit a machine DESKTOP_APP_URL into any bake step (shell is runtime-only anyway).
      DESKTOP_APP_URL: '',
    },
    stdio: 'inherit',
    shell: false,
  }
);
if (run.status !== 0) {
  fail(`electron-builder exited with code ${run.status}`);
}

// Copy artifacts from staging/release-test → root/release-test
// (rename can EPERM on OneDrive-locked win-unpacked directories)
const stagingOut = path.join(staging, 'release-test');
if (!fs.existsSync(stagingOut)) fail('staging release-test output missing');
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
for (const name of fs.readdirSync(stagingOut)) {
  const from = path.join(stagingOut, name);
  const to = path.join(outDir, name);
  fs.rmSync(to, { recursive: true, force: true });
  copyRecursive(from, to);
}

// Production config must be untouched
const prodHashAfter = sha256File(prodConfigPath);
if (prodHashAfter !== prodHashBefore) {
  fail('Production desktop-config.json was modified during test build');
}
console.log('[dist:win:test] OK — production desktop-config.json unchanged');

// Post-build: no production host in unpacked resources / asar / yml
const unpacked = path.join(outDir, 'win-unpacked');
if (fs.existsSync(path.join(unpacked, 'resources', 'desktop-config.json'))) {
  fail('Packaged TEST build must not include resources/desktop-config.json');
}
scanTreeForNeedle(path.join(unpacked, 'resources'), prodHost, 'win-unpacked/resources');
const asarPath = path.join(unpacked, 'resources', 'app.asar');
if (fs.existsSync(asarPath)) {
  const asarBuf = fs.readFileSync(asarPath);
  if (asarBuf.includes(Buffer.from(prodHost))) {
    fail('Production host found inside app.asar');
  }
  console.log('[dist:win:test] OK — app.asar has no production host');
}

const exeName = `ASSOCIATE-IT-GST-Ledger-TEST-Setup-${rootPkg.version}-x64.exe`;
const exePath = path.join(outDir, exeName);
if (!fs.existsSync(exePath)) {
  const found = fs.readdirSync(outDir).filter((n) => n.endsWith('.exe'));
  fail(`Expected ${exeName}; found: ${found.join(', ') || '(none)'}`);
}
const exeStat = fs.statSync(exePath);
console.log('[dist:win:test] SUCCESS');
console.log(`  exe: ${exePath}`);
console.log(`  size_bytes: ${exeStat.size}`);
console.log(`  product: ASSOCIATE IT GST Ledger TEST`);
console.log('  note: Installer was not launched. Manual install/test next.');
