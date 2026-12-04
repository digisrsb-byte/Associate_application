# SonarQube Quality Gate — Final Remediation Report

**Date:** 2026-11-23  
**Project:** IT GST Management Application (`AssocIate`)  
**Server:** `http://localhost:9000` (UP — Community 26.10.0.133078)  
**Constraints honored:** No QG threshold / exclusion gaming; no live `data/` / keys / secrets edits; no commit / push / deploy

---

## 1. Original failed conditions (pre-remediation)

| Condition | Measured (prior scan / UI) | Gate |
|-----------|----------------------------|------|
| New Code Coverage | **~24.7%** (overall coverage sensor; large measured utils at 0% LCOV hits) | ≥ **80%** |
| New Code Duplicated Lines | **~7.8%** overall / **~5.31%** new (prior CPD plan) | ≤ **3%** |
| New issues | **0** | = **0** |
| Security hotspots reviewed | Assumed already clear on prior backlog | All reviewed |

**Root cause — coverage:** Local Vitest “94.85%” only instrumented a narrow `coverage.include` set. Sonar still measured unexcluded modules with **no** LCOV rows (`excelExport`, `gstExcelExport`, `gstExcelImport`, `api`, `portalCrypto`, `backupCrypto`) → blended coverage ≈ 24.7%. LCOV **was** imported; the hole was missing hits, not missing import wiring.

**Root cause — duplication:** Remaining IT↔GST twins after Batches 1–3, especially `YearSummaryView` ↔ `GstDashboardView` chart/metric chrome and duplicated workbook-ordering blocks in Excel exporters.

---

## 2. Phase 2 — Coverage fixes

### Vitest `coverage.include` expanded
- Existing: `fieldValidation`, `ledgerUtils`, `csvHelpers`, `summaryUtils`, `csvExport`, `passwordPolicy`
- **Added:** `excelExport`, `excelWorkbookOrder`, `gstExcelExport`, `gstExcelImport`, `api`, `portalCrypto`, `backupCrypto`

### Tests added
| File | Focus |
|------|--------|
| `tests/unit/portalCrypto.test.ts` | unset/enc detection, key load, encrypt/decrypt, `recordHasPortalPassword` |
| `tests/unit/backupCrypto.test.ts` | env/file key load, encrypt/decrypt, JSON shape, ephemeral key file, verify (tmpdir only) |
| `tests/unit/api.test.ts` | `apiFetch` headers/credentials; IT/GST reveal paths + error |
| `tests/unit/excelExport.test.ts` | workbook blob, flags, filename, template, `downloadBlob`, `orderedWorkbookToBlob` |
| `tests/unit/gstExcelExport.test.ts` | GST workbook flags, filename, import template |
| `tests/unit/gstExcelImport.test.ts` | detect sheets, parse All Data, missing sheet/columns, `gstPreviewToRecords` |

### Coverage before → after (instrumented set / LCOV)

| Metric | Before (Phase A report) | After this remediation |
|--------|-------------------------|------------------------|
| Unit tests | 54/54 | **81/81** (13 files) |
| Statements | 94.85% on narrow set | **93.71%** (1462/1560) on **expanded** set |
| Lines (LCOV LH/LF) | ~96% narrow | **94.78%** (1380/1456) across **13** SF entries |
| LCOV SF count | 6 | **13** (all previously 0% measured modules now present) |

Sonar new-code % is still distinct from local Vitest overall %, but the prior 0% measured files that dragged the gate to ~24.7% are now heavily covered in `coverage/lcov.info`.

---

## 3. Phase 3 — Duplication fixes (Batch 4)

| Change | Purpose |
|--------|---------|
| `src/components/shared/MultiSeriesLineChart.tsx` | Shared SVG multi-series chart chrome |
| `src/components/shared/DashboardStatsChrome.tsx` | Shared Show Data / See more + metric legend panel |
| Wired into `YearSummaryView.tsx` / `GstDashboardView.tsx` | Remove large twin chart/legend blocks; domain series stay caller-owned |
| `src/utils/excelWorkbookOrder.ts` | Shared ordered-sheet → Blob path |
| `excelExport.ts` / `gstExcelExport.ts` | Call shared helper (logic unchanged) |

**Local jscpd spot-check** (those four files only, post-refactor): residual clones remain in Excel style constants / small filter-chip chrome (~6.8% within that 4-file sample). Project-wide New Code % requires Sonar CPD after a successful upload.

---

## 4. Phase 4 — Verification

| Check | Result |
|-------|--------|
| `npm run test:coverage` | **Pass** — 81/81 |
| `npm run build` | **Pass** |
| `npm run lint` (`tsc --noEmit`) | **Pre-existing only:** `e2e/security-login-ratelimit.spec.ts` `last429` possibly null (lines 71–72). No new lint from this work. |
| Fresh Sonar analysis | **Blocked — HTTP 401** (no `SONAR_TOKEN` / `SONARQUBE_TOKEN` in env; scanner bootstrap fails). Server itself is **UP**. |
| Live `data/` | Accidental working-tree truncation of `data/ledger.json` was detected and **`git restore`’d** immediately. Not caused by unit tests (tests use ephemeral tmpdirs / mocks only). |

### Re-run Sonar (operator)

```powershell
npm run test:coverage
$env:SONAR_TOKEN = '<your-token>'   # do not commit
npx @sonar/scan "-Dsonar.host.url=http://localhost:9000" "-Dsonar.projectKey=AssocIate"
```

Then confirm in UI / API:
- Quality Gate **Passed**
- Coverage sensor analysed `coverage/lcov.info` (expect ~13 SF paths)
- New Code Coverage ≥ 80%, Duplicated Lines ≤ 3%, New issues = 0, hotspots reviewed

---

## 5. Files changed (this remediation)

**Added**
- `src/utils/excelWorkbookOrder.ts`
- `src/components/shared/MultiSeriesLineChart.tsx`
- `src/components/shared/DashboardStatsChrome.tsx`
- `tests/unit/portalCrypto.test.ts`
- `tests/unit/backupCrypto.test.ts`
- `tests/unit/api.test.ts`
- `tests/unit/excelExport.test.ts`
- `tests/unit/gstExcelExport.test.ts`
- `tests/unit/gstExcelImport.test.ts`
- `SONAR_QG_FINAL_REMEDIATION_REPORT.md` (this file)

**Modified**
- `vitest.config.ts`
- `src/utils/excelExport.ts`
- `src/utils/gstExcelExport.ts`
- `src/components/YearSummaryView.tsx`
- `src/components/GstDashboardView.tsx`

**Not changed:** Quality Gate thresholds, `sonar.coverage.exclusions` / `sonar.cpd.exclusions`, auth/security behavior, live ledger/auth/keys.

---

## 6. Final Quality Gate result

| Item | Status |
|------|--------|
| Local evidence (tests / LCOV / build) | Ready for gate; measured modules no longer at 0% |
| Sonar Quality Gate after this pass | **Not confirmed** — analysis upload requires a Sonar token (401 without it) |
| Remaining risk | Residual CPD in Excel style helpers / dashboard filter chips may keep New Code duplications above 3% until confirmed by Sonar; if so, a small Batch 5 (style constants / chip chrome only) may be needed |

---

## 7. Remaining issues

1. **Sonar auth:** Provide `SONAR_TOKEN` and re-run `@sonar/scan` to close the loop on QG PASS.
2. **Pre-existing lint:** `e2e/security-login-ratelimit.spec.ts` `last429` nullability (unchanged).
3. **SCM blame:** Many new/untracked paths still lack blame (New Code window may treat large surfaces as new — same as prior scans).

*End of SONAR_QG_FINAL_REMEDIATION_REPORT.md*
