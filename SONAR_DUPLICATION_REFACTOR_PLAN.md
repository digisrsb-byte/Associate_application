# SonarQube code duplication — refactor plan (READ-ONLY audit)

**Date:** 2026-11-23  
**Project:** Associate_application (`AssocIate`)  
**Sonar New Code:** **5.31%** duplicated lines (gate ≤ **3%**)  
**Sonar inventory:** **19** duplicated files — **16** `src/components/**`, **2** `src/utils/**`, **1** `server.ts`  

**Method:** Cross-project token clone scan (jscpd, min ~8 lines / 40 tokens) over `src/components`, `src/utils`, and `server.ts`, plus manual confirmation of major pairs. Line counts are **approximate one-sided clone sizes**; Sonar CPD thresholds and “new code” windows can differ slightly.  

**Constraints for any future implementation (not done in this audit):**  
- No change to financial formulas, validation rules, auth/security, API contracts, or intentional UI design.  
- No edits to `data/`, backups, keys, credentials, `.env`, Sonar coverage exclusions, or coverage metrics.  
- Prefer shared **presentation chrome** and **pure helpers**; keep IT vs GST domain fields separate.

---

## 1. Executive summary

| Finding | Detail |
|---------|--------|
| Dominant cause | Parallel **IT vs GST** UI twins (modals, drawers, sheets, summaries) sharing markup/chrome with different domain props |
| Largest clusters | Summary views ≈ **1760** one-sided clone lines; sheet tables ≈ **720**; edit drawers ≈ **620**; create modals ≈ **500** |
| Utils | Shared CSV escaping / export scaffolding between `csvExport.ts` and `ledgerUtils.ts`; internal repeats in `summaryUtils.ts` / export helpers |
| `server.ts` | Local AY/month sort clones were already removed (now import `ledgerUtils`). Remaining IT↔GST route/`sanitize*` parallels are **structural**, not safe to merge as one function |
| Path to ≤3% | Extract **shared form controls, period navigator chrome, modal footers, CSV escape helper**, then thin the largest summary/table chrome — without merging fee/balance/GST total logic |

---

## 2. Files involved (aligned with Sonar’s 19)

### 2.1 Components (16 — primary Sonar set)

| # | File | Approx. dup lines in file (scan) | Main twin(s) |
|---|------|----------------------------------|--------------|
| 1 | `src/components/MobileSummaryView.tsx` | ~548 | `ClientSummaryView`, `GstSummaryViews`, `SummaryShared` |
| 2 | `src/components/ClientSummaryView.tsx` | ~374 | `MobileSummaryView`, `GstSummaryViews` |
| 3 | `src/components/GstSummaryViews.tsx` | ~251 | `MobileSummaryView`, `ClientSummaryView` |
| 4 | `src/components/ContinuousSheetTable.tsx` | ~343 | `GstSheetTable`, `SimpleClientTable` |
| 5 | `src/components/GstSheetTable.tsx` | ~376 | `ContinuousSheetTable`, `GstSimpleTable` |
| 6 | `src/components/SimpleClientTable.tsx` | ~356 | `ContinuousSheetTable`, `GstSimpleTable` |
| 7 | `src/components/GstSimpleTable.tsx` | ~329 | `GstSheetTable`, `SimpleClientTable` |
| 8 | `src/components/YearSummaryView.tsx` | ~296 | `GstDashboardView` |
| 9 | `src/components/GstDashboardView.tsx` | ~286 | `YearSummaryView` |
| 10 | `src/components/ClientEditDrawer.tsx` | ~238 | `GstCompanyEditDrawer`, `ClientModal` |
| 11 | `src/components/GstCompanyEditDrawer.tsx` | ~251 | `ClientEditDrawer`, `GstCompanyModal` |
| 12 | `src/components/ClientModal.tsx` | ~217 | `GstCompanyModal`, `FilingQuickModal` |
| 13 | `src/components/GstCompanyModal.tsx` | ~265 | `ClientModal`, drawers / filing modal |
| 14 | `src/components/FilingQuickModal.tsx` | ~100 | `GstFilingQuickModal` |
| 15 | `src/components/GstFilingQuickModal.tsx` | ~133 | `FilingQuickModal` |
| 16 | `src/components/SummaryShared.tsx` *(or `SummaryExplorer.tsx`)* | ~123 / ~16 | Shared summary chrome / explorer |

*Also shows clones but may be secondary for New Code:* `LoginPage.tsx` (internal), `LimeSelect.tsx` ↔ table cell chrome.

### 2.2 Utils (2)

| # | File | Approx. dup | Twin / nature |
|---|------|-------------|----------------|
| 1 | `src/utils/csvExport.ts` | ~134 (incl. self-clones) | Repeated export row builders; `escapeCsvCell` ↔ `ledgerUtils` |
| 2 | `src/utils/ledgerUtils.ts` **or** `src/utils/summaryUtils.ts` | ~8 / ~44 | CSV escape clone; internal summary aggregation parallels |

*(Scan also saw `gstExcelExport.ts` clones; treat as follow-on if still in Sonar’s 2-file utils set after next analysis.)*

### 2.3 Server (1)

| # | File | Notes |
|---|------|--------|
| 1 | `server.ts` | Sort-key duplication with `ledgerUtils` already addressed. Residual: parallel IT/GST persist + `sanitizeFiling` / `sanitizeGstFiling` shapes and CRUD response patterns — **do not merge financial sanitizers**. |

---

## 3. Duplication patterns (grouped)

### Pattern A — Summary list / card chrome (highest volume)

**Pairs (approx. combined one-sided clone mass):**  
- `ClientSummaryView` ↔ `MobileSummaryView` (~1038 lines across clones)  
- `GstSummaryViews` ↔ `MobileSummaryView` (~890)  
- `ClientSummaryView` ↔ `GstSummaryViews` (~404)  
- `MobileSummaryView` / summaries ↔ `SummaryShared` (~140+)  

**Example blocks:**  
- `GstSummaryViews.tsx` ~119–298 ↔ `MobileSummaryView.tsx` ~350–502 (~180 lines) — list/filter/pagination “show more” UI  
- `ClientSummaryView.tsx` ~192–342 ↔ `MobileSummaryView.tsx` ~350–502 (~151 lines)  
- Footer / outstanding chips ~501–573 ↔ ~683–755 (~73 lines)

**Recommended shared pieces:**  
- `SummaryToolbar` (search + filter chips + page size)  
- `SummaryShowMore` / pagination footer  
- Reuse/extend existing `SummaryShared.tsx` instead of a third copy  

**Files to touch:** `MobileSummaryView.tsx`, `ClientSummaryView.tsx`, `GstSummaryViews.tsx`, `SummaryShared.tsx` (+ callers if props change)  

**Risk:** **Medium–High** (layout/regression). Keep IT vs GST **row data** computed via existing `summaryUtils` — only share chrome.  
**Tests:** Stage 4 dashboard/filters E2E; visual check mobile + desktop summary; outstanding totals unchanged.

---

### Pattern B — Edit drawers (IT client ↔ GST company)

**Pair:** `ClientEditDrawer.tsx` ↔ `GstCompanyEditDrawer.tsx` (~854 lines across ~15 clones)

**Example blocks:**  
- Backdrop + `role="dialog"` shell ~146–192 ↔ ~128–174 (~47 lines)  
- Account field grid ~229–264 ↔ ~210–245 (~36 lines); ~284–315 ↔ ~266–297 (~32 lines)  
- Password eye-toggle block ~250–342 ↔ ~231–299 (~93 lines)  
- Footer actions ~365–412 ↔ ~367–414 (~39+20 lines)

**Recommended shared pieces:**  
- `DrawerShell` (backdrop, header, close, aria labels via props)  
- `LabeledTextField` / `PasswordFieldWithToggle` (htmlFor/id, classes unchanged)  
- Optional `DrawerFormFooter` (Cancel / Save)

**Files:** both drawers; optionally extract under `src/components/form/` or `src/components/shared/`  

**Risk:** **Medium** (a11y ids/labels must stay unique per drawer).  
**Tests:** Stage 2 client edit E2E; GST company edit; password reveal; Escape/close; no portal password leakage.

---

### Pattern C — Create / edit modals (Client ↔ GstCompany)

**Pair:** `ClientModal.tsx` ↔ `GstCompanyModal.tsx` (~696 lines across ~11 clones)

**Example blocks:**  
- Password + phone + reference fields ~259–330 ↔ ~245–316 (~58–56 lines)  
- Remark / grid tail ~322–366 ↔ ~326–370 (~45 lines)  
- Footer / filing seed sections overlapping filing modals  

**Recommended shared pieces:**  
- Same `LabeledTextField` + `PasswordFieldWithToggle` as Pattern B  
- `ModalShell` (overlay + dialog + title + close) **without** changing visual tokens  

**Files:** `ClientModal.tsx`, `GstCompanyModal.tsx`  

**Risk:** **Medium** (create vs edit required-password rules differ — keep via props).  
**Tests:** Stage 2 create IT + GST; validation; PAN duplicate; password required/optional.

---

### Pattern D — Filing quick modals (IT ↔ GST)

**Pair:** `FilingQuickModal.tsx` ↔ `GstFilingQuickModal.tsx` (~194 lines across ~5 clones)

**Example blocks:**  
- Footer Remove / Cancel / Save ~232–270 ↔ ~195–233 (~39 lines)  
- Labeled number inputs + `aria-live` totals (structure similar; **fields differ**: balance vs fees+interest+tax)

**Recommended shared pieces:**  
- `QuickFilingModalShell` + `ModalFormFooter`  
- **Do not** merge balance vs GST total calculation UI into one financial component that hides domain differences  

**Files:** both filing quick modals  

**Risk:** **Medium** (must not alter `computeBalance` / GST total display semantics).  
**Tests:** Stage 3 finance-it / finance-gst; live balance/total; delete filing.

---

### Pattern E — Continuous / GST sheet tables (period navigator)

**Pairs:**  
- `ContinuousSheetTable` ↔ `GstSheetTable` (~444 lines)  
- Each ↔ simple tables (~462 / ~510)

**Example blocks:**  
- Prev / dropdown / Next + Current + All periods ~295–336 ↔ ~305–345 (~30–32 lines) — near-identical chrome (year vs month labels only)  
- Add-period input + `requestAnimationFrame` focus({ preventScroll: true }) (parallel hooks)  
- Row/menu styling shared with simple tables  

**Recommended shared pieces:**  
- `PeriodNavigator` (generic: `label`, `canPrev/Next`, `showAll`, `onPrev/Next`, `currentSlot`)  
- `useFocusOnMount(ref)` hook for rAF focus  
- Keep year vs month **data** wiring in parent tables  

**Files:** `ContinuousSheetTable.tsx`, `GstSheetTable.tsx` (then optionally simple tables)  

**Risk:** **Medium** (keyboard/focus and “all years/months” behaviour).  
**Tests:** Stage 4 year/month filters; add year/month; sheet navigation; Stage 3 financial cells still edit correctly.

---

### Pattern F — Simple tables (IT ↔ GST list)

**Pair:** `SimpleClientTable.tsx` ↔ `GstSimpleTable.tsx` (~368 lines)

**Example blocks:** Toolbar / search / row actions / portal password cell layout (~31–32 line clones with sheet tables)

**Recommended shared pieces:**  
- `ClientListToolbar`, shared row action menu wrapper  
- Continue using `PortalPasswordCell` (already shared)

**Risk:** **Medium**.  
**Tests:** Stage 2 search/delete; portal reveal auth.

---

### Pattern G — Dashboard / year summary twins

**Pair:** `GstDashboardView.tsx` ↔ `YearSummaryView.tsx` (~782 lines across ~17 clones; largest single blocks ~93 / ~52 / ~38 lines)

**Example blocks:**  
- ~203–295 ↔ ~215–307 (~93 lines) metric/section layout  
- ~320–371 ↔ ~332–383 (~52 lines)

**Recommended shared pieces:**  
- `SummaryMetricGrid` / section header + table shell  
- Keep GST vs IT summary **selectors and aggregates** separate (`summaryUtils` already split)

**Risk:** **High** if aggregates are moved carelessly — chrome-only extraction preferred.  
**Tests:** Stage 4 reports-dashboard; independent IT/GST totals vs ledger.

---

### Pattern H — Utils: CSV / summary helpers

| Clone | Locations | Est. lines | Recommendation |
|-------|-----------|------------|----------------|
| `escapeCsvCell` | `csvExport.ts` ~21–27; `ledgerUtils.ts` ~339–345 | ~7–8 each | Single `escapeCsvCell` in e.g. `src/utils/csvHelpers.ts`; both import it |
| Internal CSV builders | `csvExport.ts` self-clones | tens of lines | Parameterized `buildCsv(headers, rows)` only if exports stay bit-identical |
| Summary aggregations | `summaryUtils.ts` internal | ~44 | Optional private helpers for shared loop shapes — **do not** change totals formulas |

**Risk:** **Low** for escape helper; **Medium** for export builders.  
**Tests:** Stage 4E export (CSV password column blank); unit tests on escape; golden row counts if available.

---

### Pattern I — `server.ts` residual

| Topic | Assessment | Safe action |
|-------|------------|-------------|
| AY/month sort vs `ledgerUtils` | Already deduped via `sortAssessmentYears` / `sortGstMonths` | None further for that block |
| `sanitizeFiling` vs `sanitizeGstFiling` | Parallel clamp/recompute shape; **different fields/formulas** | **Do not merge** |
| IT vs GST CRUD handlers | Repeated auth/404/validation boilerplate | Optional tiny `jsonError(res, status, msg)` only — no behaviour change |
| Rate-limit helpers | Related but not clones of UI | Leave |

**Risk:** **High** if sanitizers or routes are “DRY’d” incorrectly. Prefer **no server duplication churn** for the Quality Gate unless Sonar still attributes New Code CPD solely to server after UI extractions.

---

## 4. What is safe vs unsafe to share

| Safe (presentation / pure helpers) | Unsafe (do not collapse) |
|------------------------------------|---------------------------|
| Label+input className chrome, password eye toggle | `computeBalance`, GST `fees+interest+tax`, server `sanitize*` |
| Drawer/modal shell, footers, period navigator buttons | Auth, rate limits, backup/restore, portal crypto |
| `escapeCsvCell`, focus-on-mount hook | Changing validation accept/reject sets |
| Props-driven “required password” messaging | Merging IT and GST record shapes into one type-driven form that hides field differences |

---

## 5. Recommended shared inventory (target modules)

| New / extended module | Purpose | Patterns |
|-----------------------|---------|----------|
| `src/components/shared/LabeledField.tsx` | label + `htmlFor`/`id` + input | B, C, D |
| `src/components/shared/PasswordField.tsx` | show/hide + aria-pressed | B, C |
| `src/components/shared/DrawerShell.tsx` | backdrop + aside dialog | B |
| `src/components/shared/ModalShell.tsx` | overlay + dialog chrome | C, D |
| `src/components/shared/ModalFormFooter.tsx` | Cancel / Save / optional Delete | C, D |
| `src/components/shared/PeriodNavigator.tsx` | prev/next/current/all | E |
| `src/hooks/useRafFocus.ts` | rAF `focus({preventScroll})` | D, E |
| `src/components/shared/SummaryToolbar.tsx` (+ extend `SummaryShared`) | search/filter/paging chrome | A, G |
| `src/utils/csvHelpers.ts` | `escapeCsvCell` (+ optional `toCsvLines`) | H |

---

## 6. Implementation order (when approved)

| Step | Focus | Why first | Est. CPD impact | Risk |
|------|--------|-----------|-----------------|------|
| **0** | Re-confirm Sonar CPD file list in UI after next scan | Aligns work to New Code 5.31% | — | None |
| **1** | `escapeCsvCell` → `csvHelpers` | Tiny, touches Sonar utils files | Low–medium on utils | Low |
| **2** | `PasswordField` + `LabeledField`; apply to drawers then modals | Large twin markup; high clone density | High | Medium |
| **3** | `ModalFormFooter` + filing/modal shells | Filing quick + create modals | Medium | Medium |
| **4** | `PeriodNavigator` + `useRafFocus` on sheet tables | Removes repeated navigator blocks | Medium–high | Medium |
| **5** | Summary toolbar / show-more via `SummaryShared` | Largest line mass | Highest | Medium–high |
| **6** | Dashboard ↔ year summary chrome only | Large clones; careful | High | High |
| **7** | Simple table toolbars | Residual table CPD | Medium | Medium |
| **8** | `server.ts` only if still flagged | Prefer no financial merges | Low | High if mis-scoped |

After each step: run relevant Playwright on `data-e2e` only; optional `npm run test:unit` / `test:coverage`; **do not** change Sonar coverage exclusions to “fix” duplication.

---

## 7. Regression tests (required before calling a step done)

| Area | Tests / checks |
|------|----------------|
| Clients | `e2e/clients-create|edit|search|validation|pan|delete` |
| Finance | `e2e/finance-it`, `finance-gst`, `finance-it-balance-trust` |
| Filters / reports | `e2e/filters-*`, `reports-dashboard` |
| Export | `e2e/export` (blank password column) |
| Auth / portal | smoke + portal password reveal still auth-gated |
| Unit | Existing Vitest suites for `fieldValidation` / `ledgerUtils` / `passwordPolicy`; add cases for `csvHelpers` if extracted |
| Manual | Drawer/modal focus order; period navigator; mobile summary “show more” |

**Isolation:** `DATA_DIR=data-e2e`, `E2E_ISOLATION=1` only. Never against live `./data`.

---

## 8. Out of scope / non-goals

- Changing Quality Gate thresholds or `sonar.cpd.exclusions` to hide duplication  
- Manipulating coverage % or LCOV paths to compensate  
- Merging IT and GST financial domain models  
- Redesigning UI look-and-feel while extracting components  
- Implementing any of the above in this audit  

---

## 9. Approval gate

**Status:** Audit complete. Report only — **no production refactor implemented.**  

Await explicit approval before Step 1+ implementation.
