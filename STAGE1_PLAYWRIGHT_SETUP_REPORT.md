# Stage 1 — Playwright Setup Report

**Date:** 2026-11-20  
**Scope:** Install/configure Playwright (Chromium) + auth smoke tests on isolated `data-e2e/`  
**Commits / push:** None  
**UI / business logic:** Unchanged  

---

## 1. Packages installed

| Package | Version | Notes |
|---------|---------|-------|
| `@playwright/test` | `1.65.1` | Dev dependency (`npm install -D --legacy-peer-deps`) |
| Playwright Chromium | `159.0.8154.6` (browser build v1255) | `npx playwright install chromium` |
| FFmpeg / headless shell / winldd | bundled with Playwright install | Required for traces/screenshots |

Install note: corporate TLS interception required `NODE_TLS_REJECT_UNAUTHORIZED=0` **only for the browser download**. Test runs use local `http://127.0.0.1:3100` and do not need that flag.

---

## 2. Files created / updated

| Path | Role |
|------|------|
| `playwright.config.ts` | Chromium project; `baseURL` `:3100`; screenshots + traces on failure; HTML reporter; `webServer` with `DATA_DIR=…/data-e2e` + `E2E_ISOLATION=1` |
| `e2e/auth.smoke.spec.ts` | Auth smoke suite (6 tests) |
| `e2e/helpers/auth.ts` | Login/logout helpers (E2E account only) |
| `scripts/e2e-start-server.mjs` | Fail-closed E2E server launcher |
| `package.json` | Scripts: `e2e:server`, `test:e2e`, `test:e2e:headed`, `test:e2e:report` |
| `.gitignore` | `test-results/`, `playwright-report/`, `!.env.e2e.example` |

---

## 3. Commands

```bash
# Prepare + assert isolation + run headless Chromium suite
npm run test:e2e

# Same, headed browser
npm run test:e2e:headed

# Start isolated server only (DATA_DIR=data-e2e, E2E_ISOLATION=1, PORT=3100)
npm run e2e:server

# Open last HTML report
npm run test:e2e:report
```

Isolation is enforced by:

1. `e2e:prepare` / `e2e:assert-isolation` before tests  
2. `e2e:server` re-assert + hard-set `DATA_DIR` to absolute `data-e2e` + `E2E_ISOLATION=1`  
3. Server `resolveDataDir()` refuse-closed rules from Stage 0  

---

## 4. Test results

| Result | Count |
|--------|-------|
| **Passed** | **6** |
| Failed | 0 |
| Skipped | 0 |

Suite: `e2e/auth.smoke.spec.ts` (serial)

1. Application opens and login page renders  
2. Invalid login is rejected  
3. E2E admin can log in and dashboard loads  
4. Logout returns to login and clears session UI  
5. Unauthenticated users cannot access protected ledger API  
6. After logout, protected API stays unauthorized  

Runtime: ~20s (second run after selector fix). First run had 2 passed / 1 failed / 3 blocked due to asserting obsolete copy (`TaxLedger Dashboard`); home UI is OverallDashboard (“money picture”). Fixed without changing app UI.

---

## 5. Screenshots / traces / report locations

| Artifact | Location |
|----------|----------|
| HTML report | `playwright-report/` (`npm run test:e2e:report`) |
| Failure screenshots | `test-results/**/test-failed-*.png` (only on failure) |
| Failure traces | `test-results/**/trace.zip` (`npx playwright show-trace <path>`) |
| Config | `screenshot: 'only-on-failure'`, `trace: 'retain-on-failure'` |

Both artifact folders are gitignored.

---

## 6. Evidence — tests used only `data-e2e/`

| Check | Evidence |
|-------|----------|
| Assert before suite | `DATA_DIR=./data-e2e`, basename `data-e2e`, not live `data/` |
| Server launcher | Logs `Starting with DATA_DIR=<…>\data-e2e E2E_ISOLATION=1` |
| Playwright `webServer.env` | Absolute `DATA_DIR` → `…/data-e2e`, `E2E_ISOLATION=1` |
| Login identity in UI | `e2e.tester@example.com` (fake E2E admin) |
| Empty ledger in UI | 0 clients / 0 companies on dashboard after login |

### Live WT files unchanged (SHA-256)

| File | Before Stage 1 / after suite |
|------|------------------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

Hashes identical before and after `npm run test:e2e`.

---

## 7. Remaining risks / notes

1. Vite HMR websocket warning `Port 24678 is already in use` if another Vite/dev process is running — did not fail tests.  
2. Browser binary download may need a one-time TLS workaround on this network.  
3. `npm install` used `--legacy-peer-deps` due to existing Vite/esbuild peer range tension (unchanged app deps otherwise).  
4. Broader E2E (clients, PAN, payments, exports) not started — waiting for Stage 2+ approval.

---

## 8. Stop point

**Stage 1 complete.** Awaiting approval before expanding the test suite.
