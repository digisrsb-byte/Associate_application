# AUTOMATED TESTING IMPLEMENTATION PLAN

**Date:** 2026-11-20  
**Branch inspected:** `security/phase1-password-reset`  
**Mode:** Inspection + plan only — **no packages installed, no project code changes, no commits**

---

## 1. Inspection summary

### 1.1 Stack

| Layer | Technology | Notes |
|-------|------------|-------|
| Frontend | React 19 + Vite 8 + Tailwind 4 + Motion | SPA; **no React Router** — navigation is in-app state (`mainSection`, `activeTab` in `App.tsx` / `Sidebar`) |
| Backend | Express via `tsx server.ts` | Same process serves API + Vite middleware in dev |
| Storage | JSON files under `data/` | `ledger.json`, `auth.json`, reset token file, local backups |
| Auth | Single admin; cookie `tl_session` (+ JSON `token`); bootstrap; forgot/reset | No multi-role RBAC |
| Routing | Client-side section/tabs only; prod `GET *` → `index.html` | Deep links are not URL routes |

### 1.2 Existing testing infrastructure

| Kind | Present? | Location |
|------|----------|----------|
| Playwright / Cypress / Puppeteer | **No** | Not in `package.json` |
| Jest / Vitest / unit `*.test.*` | **No** | Zero unit/spec files found |
| API / security scripts | **Yes** | `scripts/phase1-…phase6*.mjs`, `qa-audit-suite.mjs`, `run-qa-suite.mjs` |
| Fixtures | Minimal | `scripts/fixtures/demo-ledger-shape.json` (shape only) |
| npm test script | **No** | Only `dev`, `build`, `lint`, etc. |

Existing scripts are **HTTP API / static checks**, not browser E2E. Many assume `QA_EMAIL` / `QA_PASSWORD` and hit `http://127.0.0.1:3000` — historically the **same** live UAT server/data directory.

### 1.3 API surface (auth-gated unless noted)

Public: `GET /api/health`, `GET /api/auth/setup-status`, `POST /api/auth/bootstrap|login|forgot-password|reset-password`  
Auth: `logout`, `me`, `GET /api/ledger`, PAN report, reveal portal password, CRUD clients/GST, filings, years/months, `POST /api/import/it|gst`

### 1.4 Data / isolation gap (critical)

**Stage 0 (2026-11-20) — implemented.** See `STAGE0_TEST_DATA_ISOLATION_REPORT.md`.

- Default (unset `DATA_DIR`) remains live `<app>/data`.
- E2E must set `DATA_DIR=./data-e2e` and `E2E_ISOLATION=1` (fail-closed; no silent fallback to live `data/`).
- Prepare/assert: `npm run e2e:prepare`, `npm run e2e:assert-isolation`, `npm run e2e:stage0-verify`.

### 1.5 Is Playwright suitable?

**Yes — recommended** for “test like a real user” in this app.

| Criterion | Assessment |
|-----------|------------|
| SPA + real browser | Playwright excels (Chromium/Firefox/WebKit) |
| Cookie auth | First-class storageState / context isolation |
| File download (Excel/CSV) | Built-in download APIs |
| Mobile viewports | Device descriptors / custom sizes |
| Parallel + headed/CI | Strong |
| No URL routes | Fine — drive UI via sidebar/buttons/roles |
| Alternatives | Cypress also viable; Playwright preferred for multi-browser + downloads + trace |

Keep existing Phase `scripts/*.mjs` as **API/security regression**; add Playwright for **UI E2E**.

---

## 2. Recommended architecture

```text
                    ┌─────────────────────────────┐
                    │  Playwright Test Runner      │
                    │  (e2e/*.spec.ts)              │
                    └──────────────┬──────────────┘
                                   │ browser
                    ┌──────────────▼──────────────┐
                    │  App under test             │
                    │  HOST=127.0.0.1 PORT=3100   │
                    │  DATA_DIR=./data-e2e        │  ← isolated (needs env support)
                    │  PORTAL_PASSWORD_…=test-key │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │  data-e2e/                  │
                    │  ledger.json (synthetic)    │
                    │  auth.json (test admin)     │
                    │  gitignored                 │
                    └─────────────────────────────┘

Parallel lane (no browser):
  scripts/phase*.mjs → same data-e2e instance or dedicated API port
```

### Tools (to install **only after approval**)

| Tool | Role |
|------|------|
| `@playwright/test` | E2E browser automation |
| Optional `@axe-core/playwright` | A11y smoke |
| Existing Node `fetch` scripts | API/security pack |
| `tsx` / Node | Seed & teardown helpers |

### Safety rules (always)

- Never point E2E at `./data` live WT ledger/auth.  
- `data-e2e/` gitignored; wiped/reseeded per run.  
- No real PANs/names from production; use synthetic PANs (valid format).  
- Mask passwords in traces; disable screenshot on failure for auth fields or use redaction.  
- Do not commit credentials; use `.env.e2e` (gitignored).  
- Stay on feature branch; no push/main/dev changes.

---

## 3. Test data strategy

| Asset | Strategy |
|-------|----------|
| Admin | Bootstrap once per suite into `data-e2e/auth.json` with strong test password from env |
| IT clients | Synthetic: e.g. `AAAAA1111A`-style valid PANs, unique per test |
| GST companies | Synthetic userIds / empty or test portal secrets encrypted with test key |
| Filings / payments | Deterministic fees/received for assertion of outstanding |
| Seed script | `e2e/fixtures/seed.mjs` writes empty or known ledger **only** under `DATA_DIR` |
| Teardown | Delete `data-e2e` contents (not `data/`) after suite or reset between files |
| Backup/restore tests | Copy fixture zip inside `data-e2e` only |

**Prerequisite (Stage 0 — needs your approval to implement later):**

```text
DATA_DIR=./data-e2e   # server reads ledger/auth from here when set
```

Until then, E2E must not run against the default server.

---

## 4. Test case map (Playwright + API)

### A. Authentication
- Bootstrap when auth missing; reject second bootstrap  
- Login success / wrong password / empty fields  
- Session persists (`/api/auth/me` + UI)  
- Logout clears access to ledger  
- Forgot + reset with token file under **test** DATA_DIR  
- Weak password rejected  

### B. Client create / edit / search
- Add IT client via UI; appears in sheet  
- Edit name/phone/remark  
- Search box filters  
- Delete client (confirm dialog if any)  

### C. PAN validation / duplicates
- Invalid PAN → inline/API error  
- Duplicate PAN → 409 / UI message  
- Lowercase PAN normalized  

### D. GST & IT records
- Add GST company  
- Add/edit IT filing by AY  
- Add/edit GST monthly filing  

### E. Payments & outstanding
- fees − received = balance (IT)  
- GST billed − received / totals consistency  

### F. Monthly / yearly filters
- Dashboard year window / hide empty  
- GST month filters if exposed in UI  

### G. PAN / client-wise reports
- Open client summary / export paths that scope by client  

### H. Excel / CSV exports
- Trigger export; assert download starts; password columns blank  
- Import happy path + invalid PAN row reported (API or UI Data Transfer)  

### I. Dashboard calculations
- With seeded filings, summary cards / year rows match expected totals  

### J. Form validation
- Required fields, phone length, overlong name  

### K. Mobile responsiveness
- Viewport 390×844: sidebar drawer, add client, login  

### L. Persistence / backup
- Create client → reload page → still present (same DATA_DIR)  
- Backup file appears under test `data-e2e/backups` after mutation (if backup runs)  
- Restore fixture into DATA_DIR → UI reflects fixture counts  

---

## 5. Setup requirements (after approval)

1. Approve **Stage 0**: `DATA_DIR` (and maybe `AUTH_FILE` path) env support in `server.ts` — minimal change, no UI/business formula changes. **Done.**  
2. Add `data-e2e/` to `.gitignore`. **Done.**  
3. `npm i -D @playwright/test` && `npx playwright install`. **Stage 1 done** — see `STAGE1_PLAYWRIGHT_SETUP_REPORT.md`.  
4. Add `e2e/` specs, `playwright.config.ts` (baseURL `http://127.0.0.1:3100`, webServer command with env). **Stage 1–4 done** — auth, clients, financials, filters/reports/export (`STAGE4_REPORTS_AND_FILTERS_TEST_REPORT.md`).  
5. `.env.e2e.example` with placeholders only. **Done (Stage 0/1).**  
6. npm scripts: `test:e2e`, `test:e2e:headed`, `test:e2e:report`, `e2e:server`. **Done.** API pack (`test:api`) still pending later stage.  

---

## 6. Implementation stages

| Stage | Work | Risk to live data | Needs approval |
|-------|------|-------------------|----------------|
| **0** | `DATA_DIR` env + gitignore `data-e2e` | None if unused | **Yes** |
| **1** | Install Playwright; config + webServer on port 3100 | None if DATA_DIR set | **Yes** |
| **2** | Auth E2E (A) + seed/teardown helpers | Isolated dir only | **Yes** |
| **3** | Clients / PAN / filings (B–E) | Isolated | **Yes** |
| **4** | Filters / dashboard / exports (F–I) | Isolated | **Yes** |
| **5** | Validation / mobile / persistence (J–L) | Isolated | **Yes** |
| **6** | Wire CI (optional) + docs | None | **Yes** |

Parallel: keep Phase 1–6 API scripts; point them at the e2e server.

---

## 7. What not to do

- Do not run destructive E2E on `./data` (current live/fresh WT).  
- Do not reuse real client PANs/passwords.  
- Do not commit traces/videos with visible secrets.  
- Do not replace Phase security API tests with UI-only coverage.  

---

## 8. Verdict

| Question | Answer |
|----------|--------|
| Playwright suitable? | **Yes** |
| Ready to install now? | **No** — awaiting approval; Stage 0 DATA_DIR first |
| Current gaps | No browser E2E; no unit tests; API tests not isolated from live `data/` |

---

## Stop

No packages installed. No application code modified. No commits/pushes.

**Awaiting your approval** to proceed with Stage 0 (`DATA_DIR` isolation) and/or Stage 1 (Playwright install).
