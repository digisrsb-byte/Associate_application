# Stage 5 — Security, Data Protection & Backup Test Report

**Date:** 2026-11-20  
**Scope:** Auth/session, single-admin authorization, portal crypto, data validation/leakage, backup/restore (temp only), config inspect  
**Environment:** `DATA_DIR=data-e2e`, `E2E_ISOLATION=1`, Playwright webServer `:3100`  
**Commits / push:** None  
**UI / security weakenings:** None  

---

## 1. Result summary

| Metric | Count |
|--------|-------|
| **Playwright passed** | **12** |
| **Playwright failed** | **0** |
| **Config inspect** | **14 PASS** |

```bash
npx playwright test --grep "Stage 5"
npm run e2e:stage5-config
```

Runtime (final green Playwright run): ~31.8s.

---

## 2. Test / inspect files

| File | Area |
|------|------|
| `e2e/helpers/security.ts` | Cookie parse, login helper, `data-e2e` paths |
| `e2e/security-auth.spec.ts` | 5A auth, session, reset tokens, logout |
| `e2e/security-z-ratelimit.spec.ts` | 5A forgot-password rate limit (runs last) |
| `e2e/security-data.spec.ts` | 5B single-admin + 5D validation/leakage |
| `e2e/security-portal.spec.ts` | 5C portal credential protection |
| `e2e/security-backup.spec.ts` | 5E backup integrity / temp restore / retention |
| `scripts/e2e-stage5-config-inspect.mjs` | 5F config (no secrets printed) |
| `package.json` → `e2e:stage5-config` | Config inspect script |

---

## 3. A — Authentication and session security

| Test | Result |
|------|--------|
| Invalid login → 401; no password echo | PASS |
| Protected APIs without auth (`/api/ledger`, `/api/auth/me`, reveal) → 401 | PASS |
| `tl_session` HttpOnly + SameSite=Lax; Max-Age = 12h | PASS |
| `expiresInMs` = 12h advertised (no 12h wall-clock wait) | PASS |
| Logout invalidates session (API + UI) | PASS |
| Session fixation: successive logins issue distinct opaque tokens (≥32 chars) | PASS |
| Forgot-password: raw token **not** in HTTP body fields | PASS |
| Reset requires token; email-only → 400 | PASS |
| Reset token single-use (replay → 401) | PASS |
| Expired reset token → 401 (`data-e2e/auth.json` only) | PASS |
| Forgot-password rate limit → 429 after burst (5 / 15 min) | PASS |
| Login rate limiting | **Not implemented** — finding (Medium) |
| Cookie `Secure` in E2E | Absent (expected: `COOKIE_SECURE=false` / loopback) |

---

## 4. B — Authorization (actual model)

Application has a **single admin** account; no multi-owner / multi-role APIs.

| Check | Result |
|-------|--------|
| Unauthenticated ledger / client access blocked | PASS |
| Invented `/api/admin/users` → 401/403/404 | PASS |
| No role-switch or secondary-owner endpoints assumed or invented | N/A (model verified as single-admin) |

---

## 5. C — Portal credential protection

| Check | Result |
|-------|--------|
| At rest in `data-e2e/ledger.json`: `enc:v1:` ciphertext | PASS |
| Plaintext portal password absent on disk client record | PASS |
| `/api/ledger` / create response strip `password` / `passwordEnc` | PASS |
| `hasPortalPassword` flag only (when set) | PASS |
| Reveal without session → 401 | PASS |
| Reveal with admin session returns plaintext once | PASS |
| Reveal response does not include encryption key material | PASS |
| CSV/Excel exclude portal passwords | PASS (verified Stage 4 export suite; not re-broken) |

Log/error printing of credentials: error JSON checked for portal password / env key / auth hash fields — PASS in Stage 5D.

---

## 6. D — Data security

| Check | Result |
|-------|--------|
| Invalid PAN rejected (400) without stack traces | PASS |
| Duplicate PAN → 409; create response strips secrets | PASS |
| Unauthorized access blocked | PASS |
| Error bodies do not leak `PORTAL_PASSWORD_ENCRYPTION_KEY`, salts, hashes | PASS |
| Forgot unknown email: generic success message (no E2E email echo) | PASS |
| File upload path security | Partial — import exercised via authenticated JSON API only; no arbitrary file-upload endpoint exercised beyond import |
| XSS / deep HTML sanitization | **Untested** (no rich HTML fields exercised) |

---

## 7. E — Backup and recovery (isolated)

All operations under `data-e2e/` + OS temp dir. **Never restored into `./data`.**

| Step | Result |
|------|--------|
| Create backup via authenticated import (`backupLedgerFile`) | PASS |
| Backup is valid JSON ledger; includes seeded client PAN | PASS |
| Integrity: temp restore byte-hash matches backup file | PASS |
| Protection: backups are **plaintext JSON copies** (not AES) | Documented finding (Medium) |
| Restore target = `os.tmpdir()/associate-e2e-restore-*` only | PASS |
| Failed (garbage) parse aborts; `data-e2e/ledger.json` hash unchanged | PASS |
| Retention: after excess imports, ≤ 10 `ledger-*.json` kept | PASS |
| Safety assert: `DATA_DIR` ≠ resolved `./data` | PASS |

---

## 8. F — Configuration and deployment security

`npm run e2e:stage5-config` — **14 PASS** (secrets not printed).

| Topic | Observation |
|-------|-------------|
| `.env` | Present locally; gitignored; key **names** only referenced; values not printed |
| `.env.example` | Documents `HOST`, `COOKIE_SECURE`, `TRUST_PROXY`, empty `PORTAL_PASSWORD_ENCRYPTION_KEY`, `DATA_DIR` / `E2E_ISOLATION` |
| HOST | Defaults to `127.0.0.1` |
| COOKIE_SECURE | Documented; auto / true / false supported in server |
| TRUST_PROXY | Documented with caution; only when `=1` |
| HTTPS | Cookie Secure follows mode/proxy; production HTTPS expected via deployment, not forced in E2E |
| Backups | Max 10; plaintext copy |
| Login rate limit | Gap confirmed in source inspect |
| Error logging | Inspected via API responses; no secret echo in tested paths |
| Storage | JSON files under configurable `DATA_DIR` — no separate DB encryption layer |

---

## 9. Security findings and severity

| ID | Severity | Finding | Status |
|----|----------|---------|--------|
| S5-1 | **Medium** | **Login** endpoint has no `allowRateLimit` (forgot/reset are limited) | Open — documented; not weakened for tests |
| S5-2 | **Medium** | Ledger backups are **plaintext JSON** under `DATA_DIR/backups` (not AES-GCM) | Open — by design today; filesystem ACL / host security required |
| S5-3 | Low | E2E uses `COOKIE_SECURE=false` (expected on loopback); production must set Secure appropriately | Config note |
| S5-4 | Info | Single-admin model only — no multi-tenant authorization surface to test | Expected |

### Carried open blocker (Stage 3 — not fixed)

**IT `sanitizeFiling` trusts a finite client-supplied `balance`**, so API can persist `fees`/`received` inconsistent with `balance`. GST `total` is always recomputed.  
**Status: open production integrity issue — still open after Stage 5.**

---

## 10. Untested / out-of-scope security areas

- Destructive / aggressive penetration testing (forbidden).
- Full 12-hour session wall-clock expiry wait (TTL asserted via `expiresInMs` / Max-Age only).
- CSRF beyond SameSite=Lax cookie posture.
- Multi-user concurrent session abuse beyond fixation token refresh.
- Arbitrary multipart malware upload / path-traversal download beyond authenticated import JSON.
- Browser XSS / CSP deep audit.
- Production HTTPS termination / reverse-proxy misconfiguration live probe.
- Real `./data` client content (never read for content; hash-only verification).

---

## 11. Evidence of E2E data isolation

| Control | Evidence |
|---------|----------|
| Playwright webServer env | `DATA_DIR=data-e2e`, `E2E_ISOLATION=1` (existing e2e harness) |
| Auth / ledger / reset token / backups written | Under `data-e2e/` only |
| Backup restore destination | OS temp directory, deleted after test |
| Live `./data` mutation | Forbidden; hashes unchanged (below) |
| Rate-limit test ordered last | `security-z-ratelimit.spec.ts` filename |

---

## 12. Live ledger/auth hash verification

| File | SHA-256 (unchanged vs Stages 0–4) |
|------|----------------------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

Hash-only check; no live client records printed or modified.

---

## 13. Stop point

**Stage 5 complete.** Awaiting approval before Stage 6.
