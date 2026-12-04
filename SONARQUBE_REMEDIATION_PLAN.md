# SonarQube Remediation Plan — IT GST Management Application

**Date:** 2026-11-23  
**Project key:** `AssocIate`  
**Project name:** IT GST Management Application  
**Server:** `http://localhost:9000` (Community 26.10.0.133078, status UP)  
**Nature of this task:** Investigation only — **no application source, data, keys, or Git changes**  

---

## 1. Existing SonarQube configuration

File: `sonar-project.properties`

| Setting | Value |
|---------|--------|
| `sonar.projectKey` | `AssocIate` |
| `sonar.projectName` | IT GST Management Application |
| `sonar.host.url` | http://localhost:9000 |
| `sonar.sources` | `src`, `server.ts`, `portalCrypto.ts`, `backupCrypto.ts`, `passwordPolicy.ts`, `vite.config.ts`, `index.html`, `public` |
| `sonar.tests` | `e2e` (`e2e/**/*.ts`) |
| Exclusions | `node_modules`, `dist`/`build`/`coverage`, Playwright reports, `data/`, `data-e2e/`, `.env*`, backup/key/token files, fixtures, result JSON |

Last scanner task (`.scannerwork/report-task.txt`):

- Dashboard: http://localhost:9000/dashboard?id=AssocIate  
- CE task: `6cd8cf8c-f28b-474e-9546-c93ac3dc4d49`

**Note:** SonarQube stores this project’s issues on branch `security/phase1-password-reset` (component UUID `f656bb38-…`). The UI may show that branch name even though the analysed files match the current app tree.

Force authentication is **on**. Anonymous and default `admin:admin` API access both return **401**. A user token is required for the public Web API.

---

## 2. How to retrieve the findings

### UI (recommended)

1. Open http://localhost:9000 and sign in.  
2. Project **IT GST Management Application** (`AssocIate`).  
3. **Issues** — filter Type / Severity.  
4. **Security Hotspots** — none currently on this project.

### Web API (token required)

Do **not** put the token in `sonar-project.properties` or commit it.

```text
GET http://localhost:9000/api/issues/search?componentKeys=AssocIate&ps=500
GET http://localhost:9000/api/hotspots/search?projectKey=AssocIate&ps=500
GET http://localhost:9000/api/measures/component?component=AssocIate&metricKeys=bugs,vulnerabilities,code_smells,security_hotspots
```

Header: `Authorization: Bearer <SONAR_TOKEN>`

### This investigation

The Issues API was 401 without a token. Findings below were read **read-only** from the local SonarQube Postgres (`issues` + `rules` + `components`) for project `AssocIate`. No issue status was changed. No secrets were copied into the repo.

---

## 3. Count vs “57 Major and Minor”

Open issues on `AssocIate` right now: **74**.

| Type | Severity | Count |
|------|----------|-------|
| CODE_SMELL | MAJOR | 49 |
| CODE_SMELL | MINOR | 14 |
| BUG | MAJOR | 8 |
| VULNERABILITY | MINOR | 3 |
| SECURITY_HOTSPOT | — | **0** |

**57 = all OPEN MAJOR issues** (49 code smells + 8 bugs).  
**17 additional OPEN MINOR** issues (14 smells + 3 vulnerabilities).  

This plan covers **all 74 OPEN** findings so Minor vulnerabilities are not dropped.

---

## 4. Grouped findings

### 4.1 Security vulnerabilities (3)

| # | Severity | Rule | File | Line | Description | Recommended correction | Impact of correction |
|---|----------|------|------|------|-------------|------------------------|----------------------|
| V1 | MINOR | `typescript:S4036` | `backupCrypto.ts` | 79 | `spawnSync('icacls', …)` relies on `PATH` | Use an absolute Windows path (e.g. `%SystemRoot%\System32\icacls.exe`) after verifying the file exists; keep args as an array (already done) | Hardens key-ACL helper against PATH hijack. **Must not** change ACL semantics or write keys into `data/`. Low financial impact if ACL still grants current user read. |
| V2 | MINOR | `typescript:S4036` | `backupCrypto.ts` | 83 | Same `icacls` PATH issue on grant | Same as V1 | Same as V1 |
| V3 | MINOR | `typescript:S5689` | `server.ts` | 1044 | Express may send `X-Powered-By` (version disclosure) | `app.disable('x-powered-by')` immediately after `express()` | Information hiding only. Does **not** change auth, cookies, or ledger math. |

These are **former hotspots** tagged `cwe` / `former-hotspot`, not current Security Hotspot queue items.

### 4.2 Bugs (8)

| # | Severity | Rule | File | Line | Description | Recommended correction | Impact of correction |
|---|----------|------|------|------|-------------|------------------------|----------------------|
| B1 | MAJOR | `typescript:S9383` | `src/App.tsx` | 145 | Async IIFE in `useEffect` — promise not handled | Attach `.catch()` or `void` + inner try/catch (already has try); ensure abort/`cancelled` still used | Auth bootstrap/`/api/auth/me` already catches most errors. Adding rejection handling avoids unhandled-rejection noise; **do not** change session cookie or 401 behaviour. |
| B2 | MAJOR | `typescript:S9383` | `src/components/LoginPage.tsx` | 56 | Same pattern for `/api/auth/setup-status` | Same as B1 | Setup-status fetch only. **Do not** alter bootstrap or login APIs. |
| B3 | MAJOR | `typescript:S3923` | `src/components/ContinuousSheetTable.tsx` | 454 | Ternary both branches identical CSS | Collapse to one class string | **Visual only** (year header). No fees/received/balance change. |
| B4 | MAJOR | `typescript:S3923` | `src/components/ContinuousSheetTable.tsx` | 464 | Same for CURRENT badge | Collapse classes | Visual only |
| B5 | MAJOR | `typescript:S3923` | `src/components/GstSheetTable.tsx` | 472 | Same CURRENT badge pattern | Collapse classes | Visual only |
| B6 | MAJOR | `typescript:S3923` | `src/components/MobileSummaryView.tsx` | 622 | Identical branches | Inspect and collapse or restore intended difference | Likely styling. Re-test GST/IT mobile summary **on data-e2e** so totals are unchanged. |
| B7 | MAJOR | `typescript:S3923` | `src/components/OverallDashboard.tsx` | 166 | `lakh.toFixed(1)` both sides of ternary | Use a single `toFixed(1)` | **Display compact currency (`₹…L`) only**, not stored ledger amounts. |
| B8 | MAJOR | `typescript:S3981` | `src/utils/excelImport.ts` | 1100 | `current.rows.length >= 0` always true | Use `if (current)` only (drop length check) | Import **section splitting** on blank rows. Could affect Excel import grouping if logic was intended as `length > 0`. **Must regression-test import on data-e2e only — never live `data/`.** |

### 4.3 Security hotspots (0)

No OPEN `issue_type = SECURITY_HOTSPOT` rows for `AssocIate`.

Review the three MINOR vulnerabilities (V1–V3) in the Security Hotspots / Issues UI as former hotspots.

### 4.4 Code smells — accessibility labels (`typescript:S6853`, MAJOR, 44)

Rule: form `<label>` must have accessible text **and** be associated with a control (`htmlFor` / wrapping).

**Recommended correction (batch):** for each listed line, set `htmlFor` to the input `id` (or wrap the control) and keep visible label text. Stage 2 E2E already noted labels without `htmlFor` (helpers fill by index).

**Impact:** Accessibility / Playwright `getByLabel` reliability. **Must not** change field names, PAN rules, or monetary fields.

| File | Lines |
|------|-------|
| `src/components/ClientEditDrawer.tsx` | 190, 202, 250, 267, 278 |
| `src/components/ClientModal.tsx` | 215, 230, 280, 293, 306, 334, 353, 365, 378, 392, 406, 415 |
| `src/components/DataTransferModal.tsx` | 832 |
| `src/components/FilingQuickModal.tsx` | 126, 138, 152, 166, 180, 196 |
| `src/components/GstCompanyEditDrawer.tsx` | 172, 184, 237, 249, 260, 269 |
| `src/components/GstCompanyModal.tsx` | 202, 217, 266, 279, 292, 306, 334, 353, 367, 381, 395 |
| `src/components/GstFilingQuickModal.tsx` | 120, 135, 149 |

### 4.5 Code smells — other MAJOR (5)

| # | Rule | File | Line | Description | Recommended correction | Impact |
|---|------|------|------|-------------|------------------------|--------|
| S1 | `typescript:S9379` | `src/components/ContinuousSheetTable.tsx` | 387 | `autoFocus` on input | Remove `autoFocus` or add an a11y exception after review | UX focus on add-year; not financial |
| S2 | `typescript:S9379` | `src/components/GstSheetTable.tsx` | 397 | `autoFocus` add-month | Same | UX only |
| S3 | `typescript:S6848` | `src/components/DataTransferModal.tsx` | 618 | Click handler on non-interactive element | Use `<button>` / add `role`, keyboard handlers | Import/export modal UX; **do not** change import merge logic |
| S4 | `typescript:S6848` | `src/components/Sidebar.tsx` | 290 | Same | Same | Navigation only |
| S5 | `typescript:S8786` | `src/utils/fieldValidation.ts` | 152 | Email regex possible super-linear backtracking | Use a linear-safe email pattern or length-cap then a simpler regex | Optional email validation only (IT/GST client forms have **no email field** today). Auth uses separate email handling. Still worth hardening if bootstrap/login share this helper later. |

### 4.6 Code smells — MINOR `parseInt` (`typescript:S7773`, 14)

Prefer `Number.parseInt(..., 10)` over global `parseInt`.

| File | Lines |
|------|-------|
| `server.ts` | 472, 474, 503 |
| `src/utils/ledgerUtils.ts` | 112, 114, 130, 198, 199, 207, 208, 218, 232, 269, 277 |

**Impact:** Style / radix clarity. `ledgerUtils` uses these for **year/month sort keys**, not `fees − received`. Still re-run Stage 3/4 E2E on `data-e2e` after any change. **Do not** alter `sanitizeFiling` / GST `total` while doing this.

---

## 5. Duplicate / related clusters

| Cluster | Rule | Count | Treat as |
|---------|------|-------|----------|
| Unassociated `<label>` | S6853 | 44 | One a11y pass across client/GST/filing modals |
| `parseInt` vs `Number.parseInt` | S7773 | 14 | Mechanical replace with radix 10 |
| Identical ternary CSS / format | S3923 | 5 | Collapse dead branches; confirm intended style |
| Unhandled async `useEffect` | S9383 | 2 | Shared auth-status fetch pattern |
| `autoFocus` | S9379 | 2 | Same UX choice |
| Non-button click handlers | S6848 | 2 | Same a11y pattern |
| `icacls` PATH | S4036 | 2 | One backup-crypto change |

Unique one-offs: S3981 (import), S8786 (email regex), S5689 (Express header).

---

## 6. Findings that could touch finance, auth, integrity, or backups

| Area | Issues | Risk if “fixed” carelessly | Guidance |
|------|--------|----------------------------|----------|
| **Financial calculations** | None directly on `sanitizeFiling` / GST `total` | N/A | Stage 7A server balance recompute is **not** in this issue set |
| **Money display** | B7 `OverallDashboard` S3923 | Compact `₹…L` rounding only | Keep stored numbers; snapshot dashboard on `data-e2e` |
| **Excel import / data integrity** | B8 `excelImport.ts` S3981 | Blank-row section end always true — changing it can regroup imported filings | Isolate tests; never import into `./data` |
| **Auth / session** | B1, B2 S9383 | Unhandled promise on `/api/auth/me` and setup-status | Catch only; **do not** change cookies, rate limits, or reset tokens |
| **Backups / keys** | V1, V2 S4036 | ACL helper for `BACKUP_ENCRYPTION_KEY` | Absolute `icacls` path only; **do not** rotate/replace live or E2E keys; **do not** restore to `./data` |
| **Year/month ordering** | S7773 in `ledgerUtils.ts` | Sort key parse | Keep radix 10; re-run filter E2E |
| **Email ReDoS** | S5 S8786 | CPU on crafted email string | Harden regex; not PAN/fees |

No Sonar issue in this set rewrites `balance`, `received`, portal AES, or login rate limits.

---

## 7. Prioritized remediation plan

**Do not start coding until separately approved.** Work only on `data-e2e` for tests. No live ledger/auth/backup mutation.

### P0 — Review (no behaviour change required to “pass security”)

1. Confirm V3: disable `X-Powered-By` (tiny, safe).  
2. Confirm V1–V2: absolute `icacls` path; re-run Stage 7C backup tests on `data-e2e` only.

### P1 — Bugs with possible behaviour (still not core tax math)

3. B8 Excel import `length >= 0` — decide `if (current)` vs `length > 0`; E2E import fixtures in isolation.  
4. B1–B2 unhandled auth fetch promises.  
5. B3–B7 identical ternaries — collapse after visual check of IT/GST tables and dashboard compact amounts.

### P2 — Accessibility (largest volume: 44 + 4)

6. Batch S6853 `htmlFor`/`id` on IT/GST/filing forms (unblocks `getByLabel` E2E).  
7. S6848 buttons; S9379 autofocus product decision.

### P3 — Hygiene

8. S7773 `Number.parseInt` in `server.ts` + `ledgerUtils.ts`.  
9. S8786 email regex if that helper stays.

### P4 — Out of scope for this issue set

- Login rate limit, backup encryption, IT balance trust (already remediated in 7A–7C; not in these 74).  
- Registration charges / payment history (Stage 7D — product, not Sonar).  
- Coverage Quality Gate (no unit LCOV configured).

### Suggested verification after any approved fix batch

```text
DATA_DIR=data-e2e  E2E_ISOLATION=1
npx playwright test e2e/auth.smoke.spec.ts e2e/finance-it.spec.ts e2e/finance-gst.spec.ts e2e/export.spec.ts e2e/security-backup-encryption.spec.ts
```

Then re-scan SonarQube (token at CLI only) and confirm issue counts drop. **Never mark unexecuted tests as passed.**

---

## 8. Files changed in this task

| File | Action |
|------|--------|
| `SONARQUBE_REMEDIATION_PLAN.md` | Created (this report) |

No application, test, data, env, or Git modifications.

---

## 9. Stop point

Investigation complete. **Awaiting approval** before any remediation edits or a new Sonar scan.
