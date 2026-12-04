# Stage 7C — Backup Encryption and Recovery Hardening Report

**Date:** 2026-11-20  
**Scope:** Encrypt new ledger backups at rest; harden verify-then-restore  
**Environment:** `DATA_DIR=data-e2e`, `E2E_ISOLATION=1`  
**Commits / push / deploy:** None  
**Live `./data` ledger/auth:** Not modified  
**Pre-change audit:** `STAGE7C_BACKUP_ENCRYPTION_AUDIT.md`  

---

## 1. Audit findings (summary)

| Area | Finding |
|------|---------|
| Creation | `backupLedgerFile` previously `copyFileSync` → plaintext `ledger-*.json` |
| Call sites | Portal migration pre-backup; IT import; GST import (no scheduler) |
| Restore API | Did not exist (Stage 5 copied files in tests) |
| AES | `portalCrypto.ts` AES-256-GCM proven for portal passwords |
| Keys | No backup key existed; portal key must stay separate |
| Stage 5 test | Documented plaintext as Medium finding |

Full pre-change proposal: `STAGE7C_BACKUP_ENCRYPTION_AUDIT.md`.

---

## 2. Encryption method

| Item | Value |
|------|--------|
| Algorithm | **AES-256-GCM** (same parameters as portal crypto) |
| IV | 12 random bytes per backup |
| Auth tag | 16 bytes |
| File magic | `ASSOCBK1` (8 bytes) + IV + tag + ciphertext |
| Extension | `.json.enc` |
| Plaintext fallback | **None** — missing/invalid key → throw |

Module: `backupCrypto.ts` (separate from `portalCrypto.ts` / portal key).

---

## 3. Key storage and recovery procedure

### Storage

| Source | Location |
|--------|----------|
| Env | `BACKUP_ENCRYPTION_KEY` (32-byte base64 or 64-hex) |
| File | `BACKUP_ENCRYPTION_KEY_FILE`, or `{DATA_DIR}/BACKUP_ENCRYPTION_KEY` |
| Separation | Key file is **never** under `DATA_DIR/backups/` |
| Portal key | Unchanged; not reused |
| Live `./data` | **No** backup key file created (`Test-Path data/BACKUP_ENCRYPTION_KEY` → False) |
| E2E | `data-e2e/BACKUP_ENCRYPTION_KEY` created once by `e2e:prepare`; ACL restricted |

### Windows permissions

On create/reuse, `restrictKeyFileAccess` runs:

- `icacls <file> /inheritance:r`
- `icacls <file> /grant:r <USERNAME>:R`

(Unix: `chmod 0600`.)

### Key recovery

1. Keep an **offline copy** of `BACKUP_ENCRYPTION_KEY` (or the key file bytes) in a secure store.  
2. To decrypt a `.json.enc` backup: load the same 32-byte key and use `decryptLedgerBackup` / `POST /api/backups/restore`.  
3. **If the key is lost:** encrypted backups are **not recoverable**. The live working `ledger.json` is unrelated and remains readable. Historical plaintext `.json` backups (if any) are unaffected by key loss.  
4. Do not rotate/replace a production backup key without a planned re-encrypt of retained `.json.enc` files (not done in Stage 7C).

---

## 4. Files changed

| File | Change |
|------|--------|
| `backupCrypto.ts` | **New** — encrypt/decrypt/verify, key load, ACL helper |
| `server.ts` | Encrypted `backupLedgerFile`; restore helper; `GET /api/backups`; `POST /api/backups/restore` |
| `scripts/e2e-prepare-data-dir.mjs` | Create/reuse E2E backup key + ACL |
| `scripts/e2e-start-server.mjs` | `BACKUP_ENCRYPTION_KEY_FILE` → data-e2e |
| `playwright.config.ts` | Same E2E key file env |
| `.env.example` | Document backup key + recovery |
| `scripts/e2e-stage5-config-inspect.mjs` | Assert encrypted backups |
| `e2e/security-backup.spec.ts` | Expect `.json.enc` + decrypt for integrity |
| `e2e/security-backup-encryption.spec.ts` | **New** Stage 7C tests |
| `STAGE7C_BACKUP_ENCRYPTION_AUDIT.md` | Pre-change audit |
| `STAGE7C_BACKUP_ENCRYPTION_REPORT.md` | This report |

---

## 5. Test results

```bash
npm run e2e:prepare
npx playwright test e2e/security-backup-encryption.spec.ts e2e/security-backup.spec.ts e2e/auth.smoke.spec.ts e2e/finance-it.spec.ts e2e/finance-it-balance-trust.spec.ts
npm run e2e:stage5-config
```

| Suite | Passed | Failed |
|-------|--------|--------|
| Stage 7C backup encryption | **4** | 0 |
| Stage 5E backup (updated) | **1** | 0 |
| Stage 1 auth smoke | **6** | 0 |
| Stage 3 IT finance | **4** | 0 |
| Stage 7A balance trust | **3** | 0 |
| Config inspect | **16** PASS | 0 |
| **Total Playwright** | **18** | **0** |

Runtime: ~1.1 minutes.

### Requirement mapping

| # | Requirement | Result |
|---|-------------|--------|
| 1 | New backup encrypted | PASS |
| 2 | No plaintext twin for new backup | PASS |
| 3 | Correct key decrypts | PASS |
| 4 | Restored data matches seed | PASS |
| 5 | Wrong key rejected | PASS |
| 6 | Tampered backup rejected | PASS |
| 7 | Incomplete backup rejected | PASS |
| 8 | Failed restore does not damage e2e ledger | PASS |
| 9 | Key reload (restart simulation) still decrypts | PASS |
| 10 | Auth + financial regression | PASS |

---

## 6. Evidence — isolated backup directory

After Stage 7C run, `data-e2e/backups/` contains encrypted `ledger-*.json.enc` artifacts from this stage.

| Check | Result |
|-------|--------|
| New backups end with `.json.enc` + `ASSOCBK1` magic | Yes |
| Live `data/BACKUP_ENCRYPTION_KEY` created | **No** |
| E2E key at `data-e2e/BACKUP_ENCRYPTION_KEY` | Yes |
| Existing backups deleted by remediation | **No** (forbidden) |

**Legacy note:** One pre-Stage-7C plaintext file remains under retention (`ledger-20261120-174425.json`), kept because Stage 7C forbids deleting existing backups. It will age out via the normal keep-10 retention as newer encrypted backups accumulate. **No new plaintext backups** were written by the hardened `backupLedgerFile`.

---

## 7. Live-data isolation evidence

| File | SHA-256 (unchanged) |
|------|---------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

Restore API refused live `./data` under `E2E_ISOLATION=1`. Tests used `data-e2e/` and OS temp only.

---

## 8. Remaining risks

1. **Legacy plaintext backups** (if any under live or e2e) stay readable until aged out or manually archived offline — not auto-encrypted in place.  
2. **Production must set `BACKUP_ENCRYPTION_KEY` (or key file)** before import/migration backups; otherwise backup creation fails closed (no plaintext fallback).  
3. **Key loss** ⇒ encrypted backups unrecoverable.  
4. **In-memory / single-host** ops still apply; multi-instance key distribution is an ops concern.  
5. Historical restore of old `.json` plaintext backups is not via the new encrypted restore API (by design — only `.json.enc`).  

---

## 9. Stop point

**Stage 7C complete.** Awaiting approval before any further remediation stages.
