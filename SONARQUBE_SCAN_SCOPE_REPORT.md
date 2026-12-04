# SonarQube Scan Scope Report — IT / GST Management Application

**Date:** 2026-11-20  
**SonarQube project name:** IT GST Management Application  
**Project key:** `it-gst-management`  
**Server URL:** `http://localhost:9000`  
**Action taken:** Created `sonar-project.properties` only  
**Not done:** package install, scan, commit, push, deploy, code/logic changes  

---

## 1. Project structure inspection

### 1.1 Frontend

| Item | Detail |
|------|--------|
| Folder | `src/` |
| Languages | TypeScript / TSX, CSS |
| Entry | `src/main.tsx`, `src/App.tsx`, `index.html` |
| UI | `src/components/**` (React) |
| Utils / types | `src/utils/**`, `src/types/ledger.ts`, `src/motion/**` |
| Static | `public/` |
| Build tool | Vite (`vite.config.ts`) |

### 1.2 Backend

| Item | Detail |
|------|--------|
| Main server | `server.ts` (Express, TypeScript) |
| Crypto / policy | `portalCrypto.ts`, `backupCrypto.ts`, `passwordPolicy.ts` |
| Language | TypeScript (run via `tsx` / Node) |
| Storage | JSON files under `data/` (not application “source” for Sonar) |

### 1.3 Tests

| Item | Detail |
|------|--------|
| Framework | **Playwright** (`@playwright/test`) |
| Specs | `e2e/**/*.spec.ts` |
| Helpers | `e2e/helpers/**` |
| Config | `playwright.config.ts` |
| Other scripts | `scripts/e2e-*.mjs`, `scripts/phase*-tests.mjs`, `scripts/qa-audit-suite.mjs` (Node tooling; not unit tests) |
| Unit/Jest/Vitest | **Not present** |
| Coverage folder | **Not present** (`coverage/` gitignored but unused) |

### 1.4 Build outputs / dependencies / reports

| Path | Role |
|------|------|
| `node_modules/` | Dependencies |
| `dist/`, `build/` | Build outputs (gitignored) |
| `coverage/` | Coverage (gitignored; unused) |
| `playwright-report/`, `test-results/` | Playwright artifacts |
| `package-lock.json` | Lockfile (excluded from scan) |

### 1.5 Must NEVER be scanned (sensitive / data)

| Path / pattern | Why |
|----------------|-----|
| `.env`, `.env.*`, `.env.e2e` | Secrets / local config |
| `data/` incl. `ledger.json`, `auth.json`, `backups/`, reset tokens | Live ledger, credentials, PII |
| `data-e2e/` incl. key file, ledger, auth, backups | Isolated test data / keys |
| `BACKUP_ENCRYPTION_KEY*` | Encryption key material |
| `PASSWORD_RESET_TOKEN.txt*` | Reset secrets |
| `*.aes`, ledger pre-backup JSON | Sensitive backups |
| `scripts/fixtures/**` | Fixture payloads |
| `*_TEST_RESULTS.json`, `QA_AUDIT_RESULTS.json`, `TEST_RESULTS.json`, `STAGE5_CONFIG_INSPECT.json` | Result dumps (may echo env shapes) |

---

## 2. Proposed scan scope

### Included as **source** (`sonar.sources`)

- `src/**` (React frontend)
- `server.ts`, `portalCrypto.ts`, `backupCrypto.ts`, `passwordPolicy.ts`
- `vite.config.ts`, `index.html`, `public/`

### Included as **tests** (`sonar.tests`)

- `e2e/**/*.ts` (Playwright specs + helpers)

### Explicitly excluded

See `sonar.exclusions` in `sonar-project.properties` (node_modules, dist/build/coverage, Playwright reports, data/data-e2e, env/key/token files, fixtures, result JSON, `.git`, `.aistudio`, lockfile).

### Intentionally not in `sonar.sources` (for now)

| Path | Reason |
|------|--------|
| `scripts/**` | Ops/QA tooling; fixtures excluded; can add later if desired |
| `playwright.config.ts` | Config only; optional later |
| `*.md` reports | Documentation noise for quality gate |
| Root `PHASE*_TEST_RESULTS.json` etc. | Excluded via patterns |

---

## 3. Files changed

| File | Action |
|------|--------|
| `sonar-project.properties` | **Created** |
| `SONARQUBE_SCAN_SCOPE_REPORT.md` | **Created** (this report) |

No application, financial, auth, database, or test code modified.  
No packages installed. No scan run. No Git operations.

**Token:** not stored in properties (pass at scan time only).

---

## 4. Unresolved configuration questions

1. **Include `scripts/**/*.mjs` / `scripts/**/*.ts` as source?** Currently omitted (safer). Approve to add excluding `scripts/fixtures/**`.  
2. **Include `playwright.config.ts` as source?** Currently omitted.  
3. **Treat Playwright as Sonar “tests”?** Proposed yes (`sonar.tests=e2e`). Confirm or scan only production source.  
4. **Coverage:** no LCOV/unit coverage pipeline exists. Quality Gate “coverage on new code” may fail or be N/A until a unit-test coverage tool is added.  
5. **TypeScript type-checking / ESLint reports:** not wired (`sonar.typescript.tsconfigPath` could be set to `tsconfig.json` later if needed).  
6. **Local Docker PATH:** Cursor terminal may still not see `docker` until PATH/Docker Desktop is fixed — separate from this config file.  
7. **Scan command approval:** waiting — do not run until you approve.

---

## 5. Proposed next step (after your approval only)

```powershell
cd "C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate\Associate_application"
# Ensure SonarQube is up at http://localhost:9000, then:
npx --yes sonarqube-scanner "-Dsonar.token=YOUR_TOKEN_HERE"
```

Or install scanner CLI and run `sonar-scanner` with the same token.  
Never commit the token.

---

## 6. Stop point

**Configuration prepared. Awaiting approval before installing scanner packages or running an analysis.**
