# E2E Failure Analysis — Playwright run (57 passed / 7 failed / 1 did not run)

**Date:** 2026-11-23  
**Project path:** `Associate_application` under **OneDrive** (`...\OneDrive\Desktop\associate\...`)  
**Mode:** READ-ONLY investigation (no code edits, no E2E re-run, no `data-e2e` reset, no live data/key changes)  
**Evidence:** terminal `npm run test:e2e` output, `test-results/*/error-context.md`, Playwright `trace.zip` / network + HTML error resources, `server.ts` / UI helpers / specs  

---

## Executive summary

| Theme | Finding |
|-------|---------|
| Dominant infrastructure issue | **`EPERM` on `fs.renameSync(*.tmp → final)`** for `data-e2e/ledger.json` and (reported) `data-e2e/auth.json` while the tree lives on **OneDrive** |
| Confirmed in trace | Finance IT filing second POST → **HTTP 500** HTML body: `EPERM: operation not permitted, rename '...ledger.json.tmp' -> '...ledger.json'` |
| Cascade | Persist failures explain delete menu stuck, filing API fail, and likely forgot/reset/auth writes |
| Separate issues | Duplicate PAN in polluted `data-e2e`; backup retention assertion; API message naming `PASSWORD_RESET_TOKEN`; Vite/SPA **HTTP 200** on `/data/...` |
| Did not run | `security-login-ratelimit` test **10** (serial suite aborted after test **9** failed) |

**Production impact of OneDrive locking:** High for any deploy/UAT that stores `DATA_DIR` on a synced desktop folder. Prefer local non-synced disk for server data.

---

## Cross-cutting: EPERM + OneDrive

### Evidence

- Trace resource HTML (finance-it failure):  
  `Error: EPERM: operation not permitted, rename '...\data-e2e\ledger.json.tmp' -> '...\data-e2e\ledger.json'` at `writeLedger` → `fs.renameSync`.
- Workspace path contains **`OneDrive`**.
- Atomic write pattern in `server.ts`: write `*.tmp` then `renameSync` for **ledger**, **auth**, and **PASSWORD_RESET_TOKEN** files.

### Why OneDrive can cause this

OneDrive (and Windows Search / AV) often briefly locks or virtualizes files under sync roots. `rename` replacing an existing `ledger.json` / `auth.json` is a common **EPERM** failure mode when another process has the destination open or the cloud client is hydrating/syncing it.

### Classification

**Environment / file-locking issue** (primary), with an application resilience gap (unhandled rename → 500; UI menus stay open when delete throws).

### Minimal fix (recommended; not applied)

1. **Ops:** Move `DATA_DIR` / E2E data off OneDrive (e.g. `%LOCALAPPDATA%\associate-data-e2e`) for tests and for production hosting.  
2. **Code (later):** Retry rename/replace on `EPERM`/`EBUSY` (short backoff); or use `fs.copyFileSync` + replace strategies that tolerate Windows locks; log clear “storage locked” errors.  
3. Re-run affected E2E after relocating data.

---

## Failure 1 — `e2e/auth.smoke.spec.ts`  
**forgot / reset password UI… token file accessible through `/data/PASSWORD_RESET_TOKEN.txt`**

| Item | Detail |
|------|--------|
| **Error** | `expect(leak.status()).not.toBe(200)` — GET `/data/PASSWORD_RESET_TOKEN.txt` returned **200** |
| **Root cause evidence** | E2E server runs **non-production** Express + **Vite middleware** (`server.ts`). Vite/SPA serves unknown paths as the app shell with **200**. Live `data/PASSWORD_RESET_TOKEN.txt` was **absent** at investigation time; E2E token lives under **`data-e2e/`**, so this URL does **not** map to `DATA_DIR`. Assertion only checks status, not body/Content-Type. |
| **Classification** | **Test expectation defect** (SPA/Vite 200 false positive), with **residual real risk**: if a file exists at project `./data/PASSWORD_RESET_TOKEN.txt`, Vite **can** serve it in dev — **actual security defect** in that case |
| **Severity / prod impact** | **Medium** for test noise; **High** if prod/dev ever statically exposes `./data`. Production `NODE_ENV=production` uses `dist` static + SPA `*` fallback (also 200 HTML, not the token file) |
| **Minimal fix** | Assert `status` is 404 **or** body is not the token / Content-Type is not `text/plain`; block Vite/`server.fs` from serving `data` & `data-e2e`; never put reset files under a URL-mapped folder |
| **Rerun** | `auth.smoke.spec.ts` (forgot/reset test); optionally `security-data` / static-leak checks |

---

## Failure 2 — `e2e/clients-delete.spec.ts`  
**delete menu remains visible**

| Item | Detail |
|------|--------|
| **Error** | After confirm `Delete`, `expect(menu).toBeHidden()` timed out; snapshot still shows confirm UI (“Delete this client?”, Delete, Cancel) |
| **Root cause evidence** | `CompanyRowMenu` only closes after `await onDelete()` succeeds; on failure it rethrows and **leaves the menu open**. `handleDeleteClient` → `DELETE /api/clients/:id` → `writeLedger` → same **`renameSync` EPERM** class of failure. Matches EPERM pattern. |
| **Classification** | **Environment / file-locking issue** (primary) + minor UX: menu stays open on error (acceptable if toast shown) |
| **Severity / prod impact** | **High** on OneDrive-hosted data (deletes appear stuck / fail); **Low** as pure UI once storage is stable |
| **Minimal fix** | Fix storage path / rename retries (see cross-cutting). Optionally close menu and rely on toast on error |
| **Rerun** | `clients-delete.spec.ts`; smoke delete path in Stage 2 |

---

## Failure 3 — `e2e/filters-client.spec.ts`  
**Add Client dialog remains visible after save**

| Item | Detail |
|------|--------|
| **Error** | `createItClientViaUi` waits for dialog hidden; dialog stays open |
| **Root cause evidence** | Snapshot text: **`A client with PAN ZZAPA6618S already exists.`** Save correctly rejected as duplicate. `syntheticPan` / `nextSeq` can collide with **leftover `data-e2e` rows** from prior runs (suite does not wipe ledger between runs). |
| **Classification** | **Test expectation / test-data defect** (polluted isolated DB / non-unique PAN), not an Add Client UI bug |
| **Severity / prod impact** | **Low** for production (duplicate PAN guard is correct). **Medium** for CI flake rate if `data-e2e` accumulates |
| **Minimal fix** | Ensure unique PAN (stronger entropy); or prepare step that seeds clean clients without colliding; assert on error toast if collision expected |
| **Rerun** | `filters-client.spec.ts`; other specs using `createItClientViaUi` |

---

## Failure 4 — `e2e/finance-it.spec.ts`  
**IT filing API request failed**

| Item | Detail |
|------|--------|
| **Error** | `saveItFilingViaApi` → `expect(res.ok()).toBeTruthy()` false on **second** cumulative payment POST |
| **Root cause evidence** | Trace: first `POST .../filings` **200**; second **500** with HTML `EPERM` rename `ledger.json.tmp` → `ledger.json`. Classic OneDrive/lock interaction under write load. |
| **Classification** | **Environment / file-locking issue** |
| **Severity / prod impact** | **Critical** if live `DATA_DIR` is on OneDrive — intermittent save loss / 500s on filings |
| **Minimal fix** | Relocate `DATA_DIR` off synced folders; add rename retries; improve API error JSON (not HTML stack) for clients |
| **Rerun** | `finance-it.spec.ts` (esp. H/J/K/P); `finance-it-balance-trust.spec.ts`; `finance-gst.spec.ts` |

---

## Failure 5 — `e2e/security-auth.spec.ts`  
**forgot-password response exposes `PASSWORD_RESET_TOKEN` path/name**

| Item | Detail |
|------|--------|
| **Error** | `expect(JSON.stringify(forgotBody)).not.toMatch(/PASSWORD_RESET_TOKEN/)` failed |
| **Root cause evidence** | Server constant `GENERIC_FORGOT_MESSAGE` **intentionally** includes `data/PASSWORD_RESET_TOKEN.txt`. Response body matched that string. Token field itself is still omitted (`token` / `resetToken` undefined) — good. |
| **Classification** | **Actual application/security defect** relative to the security test’s no-path-leak rule; also **local UX by design**. Not a token-value leak. |
| **Severity / prod impact** | **Medium** info disclosure (helps attacker know filename if they gain FS or misconfigured static hosting). **Low** for single-PC local with file-based reset |
| **Minimal fix** | Generic API message without filesystem path; keep path only in local UI copy / docs. Align LoginPage helper text similarly for hosted mode |
| **Rerun** | `security-auth.spec.ts` (password reset test); `auth.smoke` forgot flow |

---

## Failure 6 — `e2e/security-backup.spec.ts`  
**backup count did not increase; retention already 10**

| Item | Detail |
|------|--------|
| **Error** | `expect(afterBackups.length).toBeGreaterThan(beforeBackups.length)` — both **10** |
| **Root cause evidence** | Investigation: `data-e2e/backups` file count **10**. Server retention keeps newest **10** (`files.slice(10)` delete). New backup replaces oldest → **count stays 10**. Test assumes monotonic growth. Import still reported a `backupFile` name (assertion passed earlier). |
| **Classification** | **Test expectation / test-data defect** |
| **Severity / prod impact** | **None** for retention behavior (working as designed). Test fragility only |
| **Minimal fix** | Assert new `backupFile` exists and is newest / hash changed / encrypted; do **not** require `length` increase when `before >= 10` |
| **Rerun** | `security-backup.spec.ts`; `security-backup-encryption.spec.ts` |

---

## Failure 7 — `e2e/security-login-ratelimit.spec.ts`  
**forgot-password rate-limit test failed**

| Item | Detail |
|------|--------|
| **Error** | In burst loop, `expect(res.ok()).toBeTruthy()` received **false** before observing 429 (or instead of 200) |
| **Root cause evidence** | Forgot handler calls `writeAuth` + `writeResetTokenFile` (both **renameSync**). Same OneDrive **EPERM** class yields **500**, which fails `ok()`. Suite is **`mode: 'serial'`**. Forgot limit is 5/15min per IP (`IP_FORGOT`); less likely exhausted solely by this test’s first iterations unless prior 500/partial writes confused state. |
| **Classification** | **Environment / file-locking issue** (primary); secondary: test brittle if non-200/non-429 occurs |
| **Severity / prod impact** | **High** if auth writes fail under sync locks; rate-limit feature itself historically tested green |
| **Minimal fix** | Storage relocation / rename retries; test should treat 500 as fail with clear message, and only require 429 after successful 200s |
| **Rerun** | Full `security-login-ratelimit.spec.ts` (tests 1–10); `security-z-ratelimit.spec.ts` |

---

## Did not run (1)

| Item | Detail |
|------|--------|
| Likely test | Stage 7B test **10 — auth/session regression** (`security-login-ratelimit.spec.ts`) |
| Reason | Parent describe uses `test.describe.configure({ mode: 'serial' })`; failure of test **9** skips later tests in the file |
| Action | Re-run entire Stage 7B file after fixes |

---

## Classification tally

| Classification | Failures |
|----------------|----------|
| Environment / file-locking (OneDrive + rename) | **#2, #4, #7** (and contributes to any persist path) |
| Test expectation / test-data | **#3, #6** (+ primary reading of **#1** status===200) |
| Actual app/security defect | **#5** (path in API message); conditional **#1** if `./data` is FS-served |
| Possible flaky UI | Secondary only (#2 menu stays open **because** delete threw — not pure flake) |
| Undetermined | None after trace HTML EPERM confirmation |

---

## Recommended fix order (minimal → broader)

1. **Move E2E (and ideally all) `DATA_DIR` off OneDrive** for the next test run.  
2. Soften backup count assertion (#6).  
3. Harden forgot message / static `/data` serving expectations (#5, #1).  
4. Unique PAN strategy or controlled seed (#3).  
5. Optional: rename retry wrapper in `writeLedger` / `writeAuth` / `writeResetTokenFile`.

## Tests to rerun after fixes

```text
npm run test:e2e -- e2e/auth.smoke.spec.ts e2e/security-auth.spec.ts
npm run test:e2e -- e2e/clients-delete.spec.ts e2e/filters-client.spec.ts
npm run test:e2e -- e2e/finance-it.spec.ts e2e/finance-it-balance-trust.spec.ts
npm run test:e2e -- e2e/security-backup.spec.ts e2e/security-backup-encryption.spec.ts
npm run test:e2e -- e2e/security-login-ratelimit.spec.ts e2e/security-z-ratelimit.spec.ts
```

Then a full `npm run test:e2e` once the above are green.

---

## What this investigation did not do

- Edit application or test files  
- Re-run the E2E suite  
- Delete/reset `data-e2e`  
- Touch live `data/`, backups, credentials, or encryption keys  
- Change SonarQube or git state  

*End of E2E_FAILURE_ANALYSIS.md*
