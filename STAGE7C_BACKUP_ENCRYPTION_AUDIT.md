# Stage 7C — Audit & Proposed Implementation (pre-change)

**Date:** 2026-11-20  
**Status:** Audit complete — implementation follows this document only.

---

## 1. Audit findings

### Current backup creation

| Item | Finding |
|------|---------|
| Function | `backupLedgerFile(label?)` in `server.ts` |
| Behaviour | `fs.copyFileSync(DATA_FILE → DATA_DIR/backups/ledger-YYYYMMDD-HHMMSS[-label].json)` — **plaintext** |
| Retention | Keep newest **10** files matching `ledger-*.json` |
| Call sites | (1) portal-password migration pre-backup, (2) `POST /api/import/it`, (3) `POST /api/import/gst` |
| Scheduled backups | **None** — no cron/timer |
| Manual restore API | **None** — Stage 5 restored by copying files in tests only |

### Existing AES implementation

| Item | Finding |
|------|---------|
| Module | `portalCrypto.ts` — AES-256-GCM, 12-byte IV, 16-byte tag, `enc:v1:` string blobs |
| Key | `PORTAL_PASSWORD_ENCRYPTION_KEY` (32-byte base64 or 64-hex) |
| Suitability | Algorithm proven; **must not reuse portal key** for backups (separation of purpose; user: do not rotate/replace production portal/backup keys) |

### Key / permissions

| Item | Finding |
|------|---------|
| Backup key today | **Does not exist** — backups are plaintext |
| Portal key | Env only; not in `backups/` |
| Windows ACL on keys | Not applied today |

### Existing tests

| File | Expectation |
|------|-------------|
| `e2e/security-backup.spec.ts` | Documents plaintext JSON as Stage 5 finding; temp restore by copy |
| Config inspect | Asserts `copyFileSync` plaintext backup |

### Constraints (from Stage 7C brief)

- No live `data/ledger.json` / `data/auth.json` changes  
- Do not delete existing backups  
- Do not restore into live `./data`  
- Do not rotate/replace an existing production backup key (none present; do not invent one under `./data`)  
- No silent plaintext fallback  

---

## 2. Proposed implementation

1. **New module `backupCrypto.ts`** — reuse AES-256-GCM parameters from portal crypto; binary container `ASSOCBK1` + IV + tag + ciphertext for ledger UTF-8 JSON. Separate key loader (`BACKUP_ENCRYPTION_KEY` / `BACKUP_ENCRYPTION_KEY_FILE`).
2. **Key storage** — never under `backups/`. Prefer env; optional file sibling to ledger: `{DATA_DIR}/BACKUP_ENCRYPTION_KEY` (E2E only auto-create). Apply Windows `icacls` inheritance-remove + current-user read (Unix `0600`).
3. **`backupLedgerFile`** — encrypt to `ledger-*.json.enc` via temp file outside/final rename; **throw** if key missing/invalid (no plaintext fallback). Retention includes `.json.enc` (and legacy `.json` for existing files — do not delete).
4. **Restore helpers + authenticated API** — decrypt → JSON parse → shape check → only then write; always create encrypted `pre-restore` backup of current ledger first; write via `.tmp` + rename; path traversal blocked (basename under `backups/` only). Tests restore only into `data-e2e` / OS temp.
5. **E2E** — prepare stable key file under `data-e2e/` (not live); server env points at it; update Stage 5 backup assertions; add Stage 7C encryption/negative tests.
6. **Docs** — `.env.example` key recovery notes; if key lost, encrypted backups are unrecoverable.

**Out of scope:** encrypting historical plaintext backups in place; production key generation under `./data`; other remediation stages.
