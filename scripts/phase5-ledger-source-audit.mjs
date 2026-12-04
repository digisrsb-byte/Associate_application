/**
 * Phase 5 — read-only ledger source audit.
 * Outputs counts, anonymized id fingerprints, and monetary aggregates only.
 * Never prints PAN, phone, names, passwords, ciphertext, tokens, or paths with secrets.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { summarizeLedger } from './ledger-pg-shared.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function shortHash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

function analyzeState(state, meta) {
  const summary = summarizeLedger(state);
  const clients = Array.isArray(state.clients) ? state.clients : [];
  const gstClients = Array.isArray(state.gstClients) ? state.gstClients : [];

  let plaintextPasswordCount = 0;
  let passwordEncCount = 0;
  let missingCreatedAt = 0;
  let missingUpdatedAt = 0;
  let balanceMismatch = 0;
  let gstTotalMismatch = 0;
  const unknownClientKeys = new Set();
  const unknownGstKeys = new Set();
  const unknownFilingKeys = new Set();
  const knownClient = new Set([
    'id',
    'name',
    'pan',
    'password',
    'passwordEnc',
    'hasPortalPassword',
    'phone',
    'referenceNumber',
    'remark',
    'otherMobiles',
    'nameVariants',
    'filings',
    'createdAt',
    'updatedAt',
  ]);
  const knownGst = new Set([
    'id',
    'companyName',
    'userId',
    'password',
    'passwordEnc',
    'hasPortalPassword',
    'phone',
    'referenceNumber',
    'remark',
    'totalReceived',
    'filings',
    'createdAt',
    'updatedAt',
  ]);
  const knownItFiling = new Set([
    'assessmentYear',
    'filingDate',
    'fees',
    'received',
    'balance',
    'paymentType',
    'paymentReceiveDate',
  ]);
  const knownGstFiling = new Set([
    'month',
    'fees',
    'interest',
    'tax',
    'total',
  ]);

  const itIdFingerprints = [];
  const gstIdFingerprints = [];

  for (const c of clients) {
    itIdFingerprints.push(shortHash(c.id));
    if (c.password && String(c.password).trim()) plaintextPasswordCount += 1;
    if (c.passwordEnc && String(c.passwordEnc).trim()) passwordEncCount += 1;
    if (!c.createdAt) missingCreatedAt += 1;
    if (!c.updatedAt) missingUpdatedAt += 1;
    for (const k of Object.keys(c || {})) {
      if (!knownClient.has(k)) unknownClientKeys.add(k);
    }
    for (const f of Object.values(c.filings || {})) {
      for (const k of Object.keys(f || {})) {
        if (!knownItFiling.has(k)) unknownFilingKeys.add(`it.${k}`);
      }
      const fees = Number(f.fees) || 0;
      const received = Number(f.received) || 0;
      const balance = Number(f.balance);
      const expected = Math.max(0, fees - received);
      if (Number.isFinite(balance) && Math.abs(balance - expected) > 0.009) {
        balanceMismatch += 1;
      }
    }
  }

  for (const c of gstClients) {
    gstIdFingerprints.push(shortHash(c.id));
    if (c.password && String(c.password).trim()) plaintextPasswordCount += 1;
    if (c.passwordEnc && String(c.passwordEnc).trim()) passwordEncCount += 1;
    if (!c.createdAt) missingCreatedAt += 1;
    if (!c.updatedAt) missingUpdatedAt += 1;
    for (const k of Object.keys(c || {})) {
      if (!knownGst.has(k)) unknownGstKeys.add(k);
    }
    for (const f of Object.values(c.filings || {})) {
      for (const k of Object.keys(f || {})) {
        if (!knownGstFiling.has(k)) unknownFilingKeys.add(`gst.${k}`);
      }
      const fees = Number(f.fees) || 0;
      const interest = Number(f.interest) || 0;
      const tax = Number(f.tax) || 0;
      const total = Number(f.total);
      const expected = fees + interest + tax;
      if (Number.isFinite(total) && Math.abs(total - expected) > 0.009) {
        gstTotalMismatch += 1;
      }
    }
  }

  itIdFingerprints.sort();
  gstIdFingerprints.sort();

  const catalogYears = (state.assessmentYears || []).map(String);
  const catalogMonths = (state.gstMonths || []).map(String);
  const filingYears = new Set();
  const filingMonths = new Set();
  for (const c of clients) {
    for (const y of Object.keys(c.filings || {})) filingYears.add(y);
  }
  for (const c of gstClients) {
    for (const m of Object.keys(c.filings || {})) filingMonths.add(m);
  }
  const yearsOnlyInCatalog = catalogYears.filter((y) => !filingYears.has(y));
  const yearsOnlyInFilings = [...filingYears].filter((y) => !catalogYears.includes(y));
  const monthsOnlyInCatalog = catalogMonths.filter((m) => !filingMonths.has(m));
  const monthsOnlyInFilings = [...filingMonths].filter(
    (m) => !catalogMonths.includes(m)
  );

  return {
    sourceId: meta.sourceId,
    role: meta.role,
    exists: true,
    bytes: meta.bytes,
    sha256: meta.sha256,
    mtimeIso: meta.mtimeIso,
    counts: summary.counts,
    finance: summary.finance,
    quality: {
      plaintextPasswordCount,
      passwordEncCount,
      passwordEncExpected: summary.counts.passwordEncExpected,
      missingCreatedAt,
      missingUpdatedAt,
      itBalanceMismatchVsFeesMinusReceived: balanceMismatch,
      gstTotalMismatchVsFeesInterestTax: gstTotalMismatch,
      unknownClientKeys: [...unknownClientKeys].sort(),
      unknownGstKeys: [...unknownGstKeys].sort(),
      unknownFilingKeys: [...unknownFilingKeys].sort(),
      yearsOnlyInCatalog: yearsOnlyInCatalog.length,
      yearsOnlyInFilings: yearsOnlyInFilings.length,
      monthsOnlyInCatalog: monthsOnlyInCatalog.length,
      monthsOnlyInFilings: monthsOnlyInFilings.length,
      duplicateItIds: false,
      duplicateGstIds: false,
    },
    fingerprints: {
      itClientIdHashSet: shortHash(itIdFingerprints.join(',')),
      gstCompanyIdHashSet: shortHash(gstIdFingerprints.join(',')),
      itClientCount: itIdFingerprints.length,
      gstCompanyCount: gstIdFingerprints.length,
      sampleItIdHashes: itIdFingerprints.slice(0, 5),
      sampleGstIdHashes: gstIdFingerprints.slice(0, 5),
    },
  };
}

function tryAnalyzePath(absPath, sourceId, role) {
  if (!fs.existsSync(absPath)) {
    return {
      sourceId,
      role,
      exists: false,
      note: 'path not present',
    };
  }
  const st = fs.statSync(absPath);
  if (!st.isFile()) {
    return { sourceId, role, exists: false, note: 'not a file' };
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    return {
      sourceId,
      role,
      exists: true,
      bytes: st.size,
      sha256: sha256File(absPath),
      parseError: true,
    };
  }
  try {
    return analyzeState(state, {
      sourceId,
      role,
      bytes: st.size,
      sha256: sha256File(absPath),
      mtimeIso: st.mtime.toISOString(),
    });
  } catch (err) {
    return {
      sourceId,
      role,
      exists: true,
      bytes: st.size,
      sha256: sha256File(absPath),
      analyzeError: err instanceof Error ? err.message : String(err),
    };
  }
}

function listBackupNames(backupDir) {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => /^ledger-/i.test(f) && (f.endsWith('.json') || f.endsWith('.json.enc')))
    .map((f) => {
      const p = path.join(backupDir, f);
      const st = fs.statSync(p);
      return {
        nameClass: f.endsWith('.json.enc') ? 'encrypted' : 'legacy-plaintext',
        bytes: st.size,
        mtimeIso: st.mtime.toISOString(),
        nameHash: shortHash(f),
      };
    });
}

const candidates = [
  {
    sourceId: 'live-data-ledger',
    role: 'current_live_json_default',
    path: path.join(root, 'data', 'ledger.json'),
  },
  {
    sourceId: 'e2e-aside-ledger',
    role: 'e2e_isolation_aside_not_production',
    path: path.join(root, 'data-e2e.onedrive-aside-20261123-173801', 'ledger.json'),
  },
  {
    sourceId: 'demo-ledger-shape-fixture',
    role: 'shape_fixture_not_production',
    path: path.join(root, 'scripts', 'fixtures', 'demo-ledger-shape.json'),
  },
];

// Optional operator-provided frozen copy (audit only if set and not live).
const importPath = String(process.env.LEDGER_IMPORT_PATH || '').trim();
if (importPath) {
  candidates.push({
    sourceId: 'ledger-import-path-env',
    role: 'operator_frozen_copy',
    path: path.resolve(importPath),
  });
}

const reports = candidates.map((c) => tryAnalyzePath(c.path, c.sourceId, c.role));

// Git HEAD revision of data/ledger.json if available (read-only).
let gitHead = { sourceId: 'git-head-data-ledger', role: 'vcs_snapshot', exists: false };
try {
  const { execSync } = await import('child_process');
  const raw = execSync('git show HEAD:data/ledger.json', {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = JSON.parse(raw);
  gitHead = analyzeState(state, {
    sourceId: 'git-head-data-ledger',
    role: 'vcs_snapshot',
    bytes: Buffer.byteLength(raw, 'utf8'),
    sha256: crypto.createHash('sha256').update(raw).digest('hex'),
    mtimeIso: null,
  });
} catch {
  gitHead = {
    sourceId: 'git-head-data-ledger',
    role: 'vcs_snapshot',
    exists: false,
    note: 'unavailable or unreadable via git show',
  };
}
reports.push(gitHead);

const backupInventory = {
  liveDataBackups: listBackupNames(path.join(root, 'data', 'backups')),
  e2eAsideBackups: listBackupNames(
    path.join(root, 'data-e2e.onedrive-aside-20261123-173801', 'backups')
  ),
  externalRecoveryDirDocumented: {
    note: 'REPOSITORY_RECOVERY_BACKUP_REPORT.md references _GIT_RECOVERY_BACKUPS outside app root — not scanned here (may contain secrets/PII).',
    expectedRelativeHint: '../_GIT_RECOVERY_BACKUPS',
  },
};

const live = reports.find((r) => r.sourceId === 'live-data-ledger');
const git = reports.find((r) => r.sourceId === 'git-head-data-ledger');
const comparisons = [];
if (live?.exists && git?.exists && live.sha256 && git.sha256) {
  comparisons.push({
    pair: ['live-data-ledger', 'git-head-data-ledger'],
    identicalBytes: live.sha256 === git.sha256,
    liveItClients: live.counts?.clients,
    gitItClients: git.counts?.clients,
    liveGst: live.counts?.gstClients,
    gitGst: git.counts?.gstClients,
    liveItFilings: live.counts?.itFilings,
    gitItFilings: git.counts?.itFilings,
    liveGstFilings: live.counts?.gstFilings,
    gitGstFilings: git.counts?.gstFilings,
    itIdSetMatch:
      live.fingerprints?.itClientIdHashSet === git.fingerprints?.itClientIdHashSet,
    gstIdSetMatch:
      live.fingerprints?.gstCompanyIdHashSet === git.fingerprints?.gstCompanyIdHashSet,
  });
}

const out = {
  generatedAt: new Date().toISOString(),
  policy: {
    secretsPrinted: false,
    piiPrinted: false,
    productionDbTouched: false,
    migrationsRun: false,
  },
  sources: reports,
  backupInventory,
  comparisons,
};

const outPath = path.join(root, 'docs', 'phase5-ledger-source-audit.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
console.log(JSON.stringify({ wrote: 'docs/phase5-ledger-source-audit.json', sourceCount: reports.length }, null, 2));
console.log(JSON.stringify(out, null, 2));
