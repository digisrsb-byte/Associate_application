# Recovery Runbook (Documentation)

**Status:** Operational guidance based on the current implementation and Stage 7C / hosting docs.  
**Not a claim of production readiness.** Unverified or incomplete areas are marked **PENDING**.

---

## 1. PURPOSE AND SCOPE

### Authoritative runtime storage

The application’s **authoritative live store** is JSON under `DATA_DIR` (default `./data`):

- `ledger.json` — business ledger  
- `auth.json` — single administrator credential store  

Encrypted ledger backups are written as `ledger-*.json.enc` under `DATA_DIR/backups/` (AES-256-GCM, Stage 7C).

### PostgreSQL Phase 1 / 2

Local PostgreSQL (`it_gst_management_dev`) holds a **foundation schema** and optional Phase 2 ledger **import** for development. It is **not** wired as the live application runtime database. The server continues to read/write JSON until a later cutover phase.

### Two different recovery problems

| Recovery type | What it restores | Restores the live JSON source of truth? |
|---------------|------------------|----------------------------------------|
| **Encrypted ledger backup** | A prior `ledger.json` snapshot from a `.json.enc` file | **Yes** — the JSON ledger is the live source of truth; recovery drills must use staging only. |
| **PostgreSQL dump** | A database dump into Postgres | **No** — PG is not the live SoR; **no verified dump/restore procedure documented** |

Do not treat Phase 1/2 imported Postgres rows as a substitute for restoring the live JSON ledger.

---

## 2. BACKUP ENCRYPTION KEY RECOVERY

### Configuration (from `.env.example` / Stage 7C)

| Variable | Role |
|----------|------|
| `BACKUP_ENCRYPTION_KEY` | 32-byte key as base64 **or** 64-char hex, supplied via environment / secret manager (**preferred for production**) |
| `BACKUP_ENCRYPTION_KEY_FILE` | Path to a file containing the same key material |

Rules already documented in the project:

- Prefer env/secret manager, **or** a protected file **outside** `DATA_DIR` and **outside** `DATA_DIR/backups/`.  
- Default `{DATA_DIR}/BACKUP_ENCRYPTION_KEY` is for **local development / E2E only**, not recommended production storage.  
- Never commit the real key (`.gitignore` includes `BACKUP_ENCRYPTION_KEY`).  
- Portal encryption key (`PORTAL_PASSWORD_ENCRYPTION_KEY`) is **separate** — do not reuse it as the backup key.

### Offline escrow and authorized access

1. Keep an **offline escrow copy** of the backup key (or the key file bytes) in a secure store with **authorized access only**.  
2. Store escrow **separately** from backup ciphertext (do not keep the only key copy inside `DATA_DIR/backups/`).  
3. **Dual-control escrow** (two people to retrieve the key) is a **recommended organizational policy**, not an already implemented project requirement or app feature.  
4. **PENDING:** Named escrow owners, dual-control checklist, and scheduled escrow retrieval drills are not fully specified in-repo beyond “keep an offline copy.”

### Configuring a recovered key (without displaying or committing it)

1. Retrieve the key from escrow through your organization’s secret process (do not paste into chat, tickets, or git).  
2. On the target host, set **either**:  
   - `BACKUP_ENCRYPTION_KEY` in the deployment environment / secret manager, **or**  
   - `BACKUP_ENCRYPTION_KEY_FILE` to a protected path outside `DATA_DIR` and `DATA_DIR/backups/`.  
3. Ensure file permissions can be enforced (Windows ACL / Unix `0600` fail-closed for file-sourced keys).  
4. While logged in, confirm `GET /api/backups` succeeds (lists artifacts) — **without** printing key material in logs.  
   There is **no** standalone “create backup” API. New encrypted backups are created as a **side effect** of existing operations (for example IT/GST import, portal-password migration pre-backup, or a restore’s pre-restore backup).

### If the key is lost

**Encrypted backups (`.json.enc`) are permanently unrecoverable.**  
The live working `ledger.json` does not depend on the backup key and remains readable if the disk/file is intact. Historical plaintext `.json` backups (if any remain) are outside the encrypted restore API.

### Key rotation

**Not documented as an implemented procedure.** Stage 7C states: do not rotate/replace a production backup key without a planned re-encrypt of retained `.json.enc` files — that re-encrypt flow was **not** delivered in Stage 7C. This runbook **does not invent** a rotation procedure. Mark rotation as **PENDING**.

---

## 3. ENCRYPTED LEDGER RESTORE — STAGING ONLY

Use this section for **recovery drills and staging restores**. Never point a drill at production `DATA_DIR`.

### Prerequisites

- Staging (or disposable) machine with the app and a non-production `DATA_DIR` (for automated tests, `data-e2e` + `E2E_ISOLATION=1` is the isolated pattern).  
- Backup encryption key configured (Section 2).  
- At least one `ledger-*.json.enc` artifact available under that environment’s `backups/` directory.  
- Operator login for the single admin account.  
- **Never use production `DATA_DIR` for a recovery drill.**

### Authentication requirement

`GET /api/backups` and `POST /api/backups/restore` are behind the shared `/api` session middleware (`requireAuth`). Unauthenticated requests receive **401** with an Unauthorized error. You must be logged in before listing or restoring.

### Backup selection and restore confirmation

1. Log in to the staging app.  
2. `GET /api/backups` — note the `file` name of the encrypted artifact to restore (`encrypted: true`, `.json.enc`).  
   - Listing is subject to the **keep-10** retention policy (newest matching artifacts retained).  
   - The list may include **legacy plaintext** `ledger-*.json` entries (`encrypted: false`) as well as `ledger-*.json.enc`.  
3. `POST /api/backups/restore` with body `{ "file": "<exact-name>.json.enc", "confirm": true }`.  
   - Omitting `confirm: true` or `file` yields **400**.  
4. Only `.json.enc` files are accepted by the restore path. Legacy plaintext `.json` backups are **not** restored through this API.  
5. There is **no public standalone verify-only API**. Encrypted artifact checks (magic/GCM decrypt + JSON shape) run as part of restore processing before the ledger is replaced.

### Pre-restore backup verification

When the target ledger **already exists**, the server creates an encrypted **pre-restore** backup of the current ledger **before** attempting replacement. The API response includes `preRestoreBackup` (a `.json.enc` filename in that case).  

If the target ledger **did not previously exist**, `preRestoreBackup` may be **`null`**.  

When `preRestoreBackup` is a filename, it should appear among listed backup artifacts after the operation (subject to keep-10 retention).

### Post-restore application and data-count checks

Without exporting personal data into tickets:

- [ ] Restore API returned `ok: true`.  
- [ ] If a ledger existed before restore: `preRestoreBackup` is a `.json.enc` name; if not, `preRestoreBackup` may be `null`.  
- [ ] Application loads after restore (login still works).  
- [ ] Ledger shape is valid (clients array present).  
- [ ] **Counts only** (e.g. number of IT clients / GST clients / assessment years) match the expected staging snapshot — **do not** paste PANs, names, phones, or passwords into logs or tickets.

### Windows / OneDrive rename `EPERM`

Restore writes via a same-directory temp file then `rename` over the target. On Windows trees synced by OneDrive (and when the target file is locked), `rename` can fail with **`EPERM`**.  

**Safe response:**

- Treat the restore as **failed**; the previous target should remain if rename did not succeed.  
- Note: if a pre-restore backup was created **before** the failed replacement, that new `.json.enc` may still remain under `backups/`.  
- Retry after closing locks / avoiding OneDrive sync for the staging `DATA_DIR`, or use a non-synced disk for drills.  
- Do **not** delete the existing ledger before replacement.  
- This runbook does **not** claim rename is atomic on all Windows/OneDrive layouts.

### Staging isolation reminder

With `E2E_ISOLATION=1`, the server refuses to restore into the live `./data` ledger path. Production drills must still use an explicit non-production `DATA_DIR` — do not rely on E2E flags alone for ops discipline.

---

## 4. POSTGRESQL RECOVERY

**PENDING — not operationally documented.**

- There is **no** verified `pg_dump` / `pg_restore` (or equivalent) procedure in this repository’s docs or scripts as of this runbook.  
- Phase 1 documents migrate/rollback for the local foundation schema only.  
- Phase 2 documents JSON → Postgres **import/verify** for development — that is **not** a dump-restore DR path and **not** the live application database.  

**Do not invent restore commands here.** Until a dump/restore runbook is written and tested, PostgreSQL must not be treated as the disaster-recovery source of truth.

---

## 5. RECOVERY VERIFICATION

Distinguish these two checks:

| Check | Meaning | How it is supported today |
|-------|---------|---------------------------|
| **A. Backup artifact verification** | The `.json.enc` file is complete, decrypts with the configured key, and JSON has a valid ledger shape | Performed **inside restore processing** (and in unit/E2E tooling). **No** public standalone verify-only API. |
| **B. Application restore verification** | After `POST /api/backups/restore`, the running app’s ledger is the intended snapshot and still usable | `ok: true`; `preRestoreBackup` when a prior ledger existed; login works; **counts** match expected staging snapshot |

Passing **A** (implicitly, when restore accepts the file) does not by itself prove **B** until post-restore checks pass. Passing **B** on staging does not prove production DR until a production-approved drill is completed (**PENDING**).

### Minimal checklist (no PII)

- [ ] Key configured from escrow (not committed).  
- [ ] Staging `DATA_DIR` ≠ production data directory.  
- [ ] Authenticated `GET /api/backups` shows the intended `.json.enc` (list may also show legacy `.json`; subject to keep-10).  
- [ ] Restore with `confirm: true` succeeded (artifact checks ran as part of restore).  
- [ ] `preRestoreBackup` recorded when a prior ledger existed (`null` is OK if it did not).  
- [ ] Post-restore counts / login smoke (B) succeeded.  
- [ ] No secrets or personal data copied into tickets.

---

## 6. LIMITATIONS AND ESCALATION

| Situation | Guidance |
|-----------|----------|
| **Missing key escrow** | Encrypted `.json.enc` history cannot be decrypted. Protect and recover live `ledger.json` if still intact. Escalate to security owner; do not invent a new key and expect old ciphertext to open. |
| **Failed restore** | Do not delete the current ledger. Inspect API error; check Windows/`EPERM`/locks; confirm filename and `confirm: true`. If replacement failed after a pre-restore backup was written, that new `.json.enc` may still be present. Use a pre-restore artifact if recovering from a mistaken **successful** prior restore. |
| **Missing or damaged backup** | Restore API rejects missing, incomplete, tampered, or wrong-key files. Locate another retained matching artifact: retention keeps the newest **10** `ledger-*` backups that are either `.json.enc` or legacy plaintext `.json`. Prefer an encrypted `.json.enc` for API restore. Offsite retention detail is **PENDING**. |
| **PostgreSQL recovery** | **Not yet operationally documented.** Do not present Phase 1/2 DB as live DR. Escalate to engineering for a future dump/restore runbook after runtime cutover planning. |
| **Key rotation needed** | **PENDING** — no in-repo rotation/re-encrypt procedure. Escalate; do not ad-hoc replace the production backup key. |

---

## Staging Encrypted Restore Drill — 2026-11-24

**Scope:** Staging / E2E drill only. **Not** a production recovery verification. **Not** a claim of production readiness.

### Execution

| Item | Result |
|------|--------|
| E2E suite | `e2e/security-backup-encryption.spec.ts` |
| Outcome | **6 passed**, **0 failed**, ~**25.4 seconds** |
| Target store | Isolated `data-e2e` (`DATA_DIR` + `E2E_ISOLATION=1` via Playwright / `e2e:server`) |
| Playwright port | **3100** (`E2E_PORT=3100`) |

### Verified behaviors

- Restore API successfully restored an encrypted `.json.enc` backup into **`data-e2e`** (test 10).  
- `preRestoreBackup` was returned and matched the E2E assertion (`.json.enc`).  
- Unauthenticated `GET /api/backups` and `POST /api/backups/restore` returned **401**.  
- Wrong-key, tampered, and incomplete backup failure scenarios passed; failed restore left the e2e ledger undamaged per those tests.  
- Post-drill safety audit confirmed E2E configuration targeted **`data-e2e`**, not normal `data/`.  
- Live application on port **3000** was **not** the Playwright restore target.  
- Vite WebSocket port **24678** “already in use” was an **HMR** conflict with the concurrent live/dev process — **not** a restore failure (suite still 6/6).

### Explicit limitations (unchanged)

1. This was a **staging/E2E drill only**.  
2. **Production recovery remains unverified.**  
3. **PostgreSQL backup restoration remains unverified.**  
4. **Offline backup-key escrow remains an operational requirement.**  
5. The **staging ledger** and **staging backup retention** under `data-e2e` were **mutated as expected** by a successful restore (including pre-restore artifact / keep-10 effects).

---

*End of runbook. Documentation only — no claim that production DR drills have been executed.*
