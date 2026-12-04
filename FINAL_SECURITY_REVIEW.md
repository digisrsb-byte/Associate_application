# Final Security Review — SonarQube V1, V2, V3

**Date:** 2026-11-23  
**Scope:** Read-only review of `backupCrypto.ts` and `server.ts` after PATH hardening, ACL fail-closed behaviour, and Express `X-Powered-By` disable  
**Files modified in this review:** none (this document only)

---

## 1. SonarQube findings — addressed?

| ID | Rule | Location (original) | Status |
|----|------|---------------------|--------|
| **V1** | `typescript:S4036` | `backupCrypto.ts` ~79 — `spawnSync('icacls', …)` inheritance | **Addressed** |
| **V2** | `typescript:S4036` | `backupCrypto.ts` ~83 — `spawnSync('icacls', …)` grant | **Addressed** |
| **V3** | `typescript:S5689` | `server.ts` `express()` — `X-Powered-By` | **Addressed** |

### V1 / V2

Both ACL operations call `runIcacls(icacls, …)` where `icacls` is `path.join(SystemRoot, 'System32', 'icacls.exe')`. There is **no** remaining `spawnSync('icacls', …)` in `backupCrypto.ts`. `shell` is `false`. Missing binary throws; it does not fall back to PATH.

### V3

```1043:1050:Associate_application/server.ts
async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  // Only enable proxy trust when explicitly opted in. Never use trust proxy = true (blind).
  if (TRUST_PROXY) {
    app.set('trust proxy', 'loopback');
  }
  app.use(express.json({ limit: '20mb' }));
```

`app.disable('x-powered-by')` runs immediately after `express()`, before JSON parser, routes, and `listen`. Isolated `GET /api/health` previously returned **200** with **no** `X-Powered-By` header.

**Note:** SonarQube has not been re-scanned in this review. Closure in the UI is **NOT TESTED**.

---

## 2. Callers of `restrictKeyFileAccess`

| Caller | File | What happens on throw |
|--------|------|------------------------|
| `ensureBackupKeyFile` (existing file) | `backupCrypto.ts` ~151 | Throws **before** `{ created: false }`. Caller does not get a success return. |
| `ensureBackupKeyFile` (after create) | `backupCrypto.ts` ~159 | Key file may already be on disk; function **throws** and does **not** return `{ created: true }`. |
| `requireBackupEncryptionKey` | `server.ts` ~642 | Called only when `status.source === 'file'`. Throw happens **before** `return status.key`. Backup/import/restore that need the key **do not continue**. |

No other TypeScript callers.  
`scripts/e2e-prepare-data-dir.mjs` does **not** call `restrictKeyFileAccess`; it still uses short-name `icacls` (out of V1–V3 / this batch’s code scope).

---

## 3. Do callers continue after ACL failure?

**No, for the in-process API path.**

- Windows `restrictKeyFileAccess` **throws** on missing file, missing username, missing `icacls.exe`, `spawnSync.error`, or non-zero status (including grant failure after inheritance).
- `requireBackupEncryptionKey` does not return the key after that throw, so `backupLedgerFile` / restore cannot treat the key as successfully protected **and** proceed.
- Env-sourced keys (`BACKUP_ENCRYPTION_KEY`) skip file ACL by design (`source === 'env'`). That is not an ACL false-success; there is no key file to protect.

**Residual:** if `ensureBackupKeyFile` creates a file then ACL throws, a key file can remain on disk. The function still does not report success. The next successful call would retry ACL. Partial inheritance-removed state is surfaced in the error message.

---

## 4. Backup encryption / decryption compatibility

`encryptLedgerBackup` / `decryptLedgerBackup` are unchanged in algorithm:

- AES-256-GCM, 12-byte IV, 16-byte tag  
- Magic `ASSOCBK1`  
- Wrong key / tamper still throw  

Isolated in-memory round-trip (temp dummy payload, not live data) previously: round-trip match, wrong key rejected.

File format remains compatible with Stage 7C `.json.enc` backups.

---

## 5. Unix `chmod` behaviour

Non-Windows branch still:

```ts
try {
  fs.chmodSync(resolved, 0o600);
} catch {
  /* ignore — Linux/macOS behaviour unchanged */
}
```

Same mode (`0o600`), same swallow-on-error. **Unchanged** as required.

---

## 6. Express `X-Powered-By`

Disabled **before** any `app.use` / `app.get` / `app.post` / `listen`.  
Request handling cannot emit the default Express version header unless later middleware re-enables it (none found).

---

## 7. Remaining security risks

| Risk | Severity | Notes |
|------|----------|--------|
| `scripts/e2e-prepare-data-dir.mjs` still `spawnSync('icacls', …)` by short name | Medium (E2E prep only) | Not in Sonar `sonar.sources`; not fixed in this batch |
| Env backup key skips file ACL | Info | Expected; protect process env instead |
| Key file created then ACL throw | Low | File may exist with default or partial NTFS ACL; error is thrown |
| Partial ACL (inheritance stripped, grant failed) | Low | Thrown, not silent; file may be inaccessible until repaired |
| Username from `USERNAME`/`USER` | Low | Invalid names fail grant (tested status 1332); local account spoofing is a host issue |
| Unix chmod errors still ignored | Info | Explicitly preserved |
| Sonar UI not re-scanned | Info | V1–V3 closure unconfirmed in SonarQube |
| Playwright E2E not re-run | Info | Browser binary missing in last sandbox run |
| No `X-Powered-By` ≠ full fingerprinting defence | Info | Other headers/stack still observable |

This batch does **not** change login, sessions, cookies, or financial calculations.

---

## 8. Automated tests still missing

These were **not** executed as a checked-in suite in this review:

```powershell
# After: npx playwright install chromium
cd Associate_application

# Backup encrypt/decrypt + restore (data-e2e only)
npx playwright test e2e/security-backup-encryption.spec.ts e2e/security-backup.spec.ts --reporter=list

# Auth smoke (X-Powered-By does not break login)
npx playwright test e2e/auth.smoke.spec.ts --reporter=list

# Isolated health header (E2E server, not live data)
npm run e2e:server
# other terminal:
# Invoke-WebRequest http://127.0.0.1:3100/api/health | Select-Object StatusCode, Headers

# Re-scan SonarQube (token at CLI only; do not commit token)
npx sonar-scanner "-Dsonar.token=<token>"
```

There is **no** in-repo unit test file for `restrictKeyFileAccess` (temp-dir script was used once; not part of `npm test` / Playwright). Adding that would require a separate approval.

---

## Verdict

V1, V2, and V3 as implemented in `backupCrypto.ts` and `server.ts` **meet the approved security intent**: absolute `icacls`, fail-closed ACL errors, no PATH fallback, Express version header off before listen. Callers of `restrictKeyFileAccess` in application TypeScript **do not continue as if the key were protected** after failure.

Remaining work is operational (Playwright + Sonar re-scan) and the **out-of-scope** E2E prepare script still using short-name `icacls`.

---

## Stop point

Review complete. No application, data, Docker, env, or Git changes in this task.
