# Sonar Quality Gate Remediation Report

**Date:** 2026-11-23  
**Target failures:** Coverage **24.7%** and Duplications **7.8%** (Open Issues were already **0**)  
**Constraints:** No QG threshold / `sonar.cpd.exclusions` / coverage-exclusion gaming; no live `data/` edits; no commit/push/deploy

---

## Phase A — Coverage

### Changes
- [vitest.config.ts](vitest.config.ts) — `coverage.include` expanded to:
  - `fieldValidation.ts`, `ledgerUtils.ts`, `passwordPolicy.ts` (existing)
  - `csvHelpers.ts`, `summaryUtils.ts`, `csvExport.ts` (**new**)
- New tests:
  - [tests/unit/summaryUtils.test.ts](tests/unit/summaryUtils.test.ts)
  - [tests/unit/csvExport.test.ts](tests/unit/csvExport.test.ts)
- Existing [tests/unit/csvHelpers.test.ts](tests/unit/csvHelpers.test.ts) now counted in LCOV

### Local coverage (Vitest LCOV after this pass)

| Scope | Result |
|-------|--------|
| Test files | **7** passed |
| Tests | **54** passed |
| Statements | **94.85%** (571/602) on instrumented set |
| Lines | **96.2%** |
| Functions | **99%** |

**Before:** Sonar overall Coverage **24.7%** (many measured utils had no LCOV hits).  
**After (local instrumented utils):** ~95% statements on the expanded include set. Sonar % after rescan will still blend remaining non-excluded untested files (`excelExport`, `gstExcel*`, `api.ts`, `portalCrypto`, `backupCrypto`, etc.).

### Residual coverage gaps (documented, not gamed)
- `portalCrypto.ts` / `backupCrypto.ts` — deferred (key/file safety)
- `excelExport.ts`, `gstExcelExport.ts`, `gstExcelImport.ts`, `api.ts` — not yet unit-tested
- UI / `server.ts` / `excelImport.ts` — intentionally Sonar coverage-excluded (Playwright)

---

## Phase B — Duplications (Batch 3 / Pattern A)

### Changes
- [src/components/SummaryShared.tsx](src/components/SummaryShared.tsx)
  - Added `SummaryToolbar` (search + `FilterChips` + sort slot + count)
  - Added `SummaryShowMore` (linked-list “show more” chrome)
  - Reused existing `SummaryCard`, `PaginationBar`, `FilterChips`, `moneyPlain`
- Wired chrome (data/filter logic unchanged):
  - [ClientSummaryView.tsx](src/components/ClientSummaryView.tsx)
  - [MobileSummaryView.tsx](src/components/MobileSummaryView.tsx)
  - [GstSummaryViews.tsx](src/components/GstSummaryViews.tsx)

### Expected CPD impact
Removes repeated search/filter/sort toolbar and pagination footers across three large summary views. Exact Sonar duplication % requires a fresh scan (previous **7.8%**, gate target ≤**3%**). Further batches (dashboard/year summary) may still be needed if CPD remains above gate.

---

## Phase C — Verification

| Command | Result |
|---------|--------|
| `npm run lint` | Pre-existing only: `e2e/security-login-ratelimit.spec.ts` `last429` possibly null |
| `npm run test:coverage` | **Pass** — 54/54 |
| `npm run build` | **Pass** |

---

## What you need to do next

1. Re-run Sonar analysis with your token (do not commit tokens):
   ```bash
   npm run test:coverage
   npx @sonar/scan "-Dsonar.host.url=http://localhost:9000" "-Dsonar.projectKey=AssocIate" ...
   ```
2. Confirm Quality Gate conditions for **Coverage** and **Duplicated lines**.
3. If duplications still fail, approve Batch 4 (dashboard ↔ year summary chrome) from `SONAR_DUPLICATION_REFACTOR_PLAN.md`.

---

## Out of scope / not changed

- Sonar Quality Gate thresholds
- `sonar.coverage.exclusions` / `sonar.cpd.exclusions`
- Live `data/`, auth, encryption keys
- Financial formulas / IT–GST domain merges
- Commit, push, deploy
