# SONAR FINAL REMEDIATION REVIEW (Groups A–E)

**Project:** Associate_application  
**Date:** 23 November 2026  
**Mode:** Strict read-only. No application, data, or Git mutations (this report only).  
**Scope:** Accessibility / email Groups **A, B, C, D, E** as implemented.

### Evidence run this review

| Check | Result |
|-------|--------|
| `npx tsx scripts/email-validation-golden.mjs` | **36/36 PASS** |
| `autoFocus` under `src/components` (remediation targets) | **0 matches** |
| `tsc --noEmit` on remediation files | Clean; project fails only pre-existing `e2e/security-login-ratelimit.spec.ts` (`last429`) |
| Browser / Playwright / screen reader | **Not run** |

---

## Checklist results

| # | Check | Result |
|---|--------|--------|
| 1 | Form labels correctly reference controls | **PASS** |
| 2 | No duplicate control IDs | **PASS** |
| 3 | `useId()` used correctly | **PASS** |
| 4 | Password buttons: accessible names + pressed state | **PASS** |
| 5 | Computed balance/total semantic elements | **PASS** |
| 6 | Sidebar overlay keyboard-accessible / closes | **PASS** (manual confirm) |
| 7 | All three `autoFocus` attributes removed | **PASS** |
| 8 | Focus effects: deps + cleanup | **PASS** |
| 9 | Email golden parity 36/36 | **PASS** (re-run this review) |
| 10 | Email accept/reject behaviour preserved | **PASS** (via golden oracle) |
| 11 | No GST/IT calc / client data / import-export / auth / API / storage changes in A–E | **PASS** |
| 12 | B3–B5 CSS separated from a11y in this review | **PASS** (documented) |
| 13 | Unintended changes in every modified file | **PASS*** (see §13) |

---

## 1. Form labels → controls — **PASS**

Sampled pairing across remediation forms: every `htmlFor={`${uid}-…`}` / `${titleId}-…` has a matching control `id` (inputs, textareas, checkboxes, radios, file input, LimeSelect trigger, select).

| File | Notes |
|------|-------|
| `FilingQuickModal.tsx` | Dates, fees, received, payment-type ↔ LimeSelect `id` |
| `GstFilingQuickModal.tsx` | Fees / interest / tax |
| `ClientModal.tsx` / `GstCompanyModal.tsx` | Identity + optional filing fields; datalist ids aligned with `list=` |
| `ClientEditDrawer.tsx` / `GstCompanyEditDrawer.tsx` | Edit fields including remark textarea |
| `DataTransferModal.tsx` | Import opts, export flags, file, GST All Data, merge/replace, REPLACE, on-conflict |
| `ContinuousSheetTable.tsx` / `GstSheetTable.tsx` | `sr-only` labels for new year/month |

Computed captions correctly **not** wired with `htmlFor` (see §5).

---

## 2. No duplicate control IDs — **PASS**

- Per-instance uniqueness via React `useId()` / existing `titleId` prefixes.  
- Suffixes within a component are distinct (`-fees` vs `-received`, `-mode-merge` vs `-mode-replace`, etc.).  
- `DataTransferModal`: dialog title uses bare `titleId`; controls use suffixed ids — no collision.  
- Two Sidebar buttons share accessible **name** “Close menu”, not duplicate **ids** — acceptable.

---

## 3. `useId()` correct — **PASS**

| File | Call | Placement |
|------|------|-----------|
| Filing / GstFiling / Client / GstCompany modals & drawers | `const uid = useId()` | Top of component, unconditional |
| Continuous / Gst sheet tables | `const uid = useId()` | Top-level |
| DataTransferModal | `const titleId = useId()` | Pre-existing top-level |

No `useId` inside loops/conditionals. `optionCard` only concatenates `${titleId}-imp-${key}`.

---

## 4. Password buttons — **PASS**

| File | Lines (approx.) |
|------|-----------------|
| `ClientModal.tsx` | `aria-label={showPassword ? 'Hide password' : 'Show password'}`, `aria-pressed={showPassword}` |
| `GstCompanyModal.tsx` | Same |
| `ClientEditDrawer.tsx` | Same (+ existing `title`) |
| `GstCompanyEditDrawer.tsx` | Same |

Tracks the same `showPassword` state that switches input `type`.

---

## 5. Computed balance / total — **PASS**

| File | Caption | Amount |
|------|---------|--------|
| `FilingQuickModal.tsx` | `<p>Balance (₹)</p>` | Prior classes + `aria-live="polite"` |
| `ClientModal.tsx` | `<p>Balance Outstanding</p>` | Same styling + live region |
| `GstCompanyModal.tsx` | `<p>Total (₹)</p>` | Same + live region |
| `GstFilingQuickModal.tsx` | Existing non-label caption | Total span + `aria-live="polite"` |

`computeBalance` / `computeGstFilingTotal` / formatters unchanged in these hunks.

---

## 6. Sidebar overlay — **PASS** (+ **NEEDS MANUAL TEST**)

`Sidebar.tsx` ~L290–295: dimmer is `<button type="button" className="flex-1 …" aria-label="Close menu" onClick={onCloseMobile} />`.

| Concern | Static assessment |
|---------|-------------------|
| Click close | Same handler as before |
| Keyboard | Native button → Enter/Space |
| Form submit | `type="button"`; not in a form |
| Blocks sidebar | Flex sibling after sidebar column; does not cover aside |

**NEEDS MANUAL TEST:** mobile viewport — dimmer focus/activation; taps on nav still work.

---

## 7. `autoFocus` removed — **PASS**

Repo search: **no** `autoFocus` in `src/components`. Removals covered:

- `GstFilingQuickModal` fees input  
- `ContinuousSheetTable` new-year input  
- `GstSheetTable` new-month input  

---

## 8. Focus effects — **PASS**

| File | Deps | Gate | Cleanup |
|------|------|------|---------|
| `GstFilingQuickModal.tsx` | `[target]` | `if (!target) return` | `cancelAnimationFrame` |
| `ContinuousSheetTable.tsx` | `[addingYear]` | `if (!addingYear) return` | same |
| `GstSheetTable.tsx` | `[addingMonth]` | `if (!addingMonth) return` | same |

All use `ref.current?.focus({ preventScroll: true })` inside `requestAnimationFrame`. No return-focus / focus-trap added (per Group B scope).

**NEEDS MANUAL TEST:** Fees / New Year / New Month receive focus on open in a real browser (incl. React Strict Mode double-invoke).

---

## 9–10. Email golden parity & behaviour — **PASS**

Re-ran `scripts/email-validation-golden.mjs` this review: **ALL PASSED (36 cases)**.

Oracle = original `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` pipeline; implementation = `matchesOptionalEmailShape` in `fieldValidation.ts`. Covers empty, plus, Unicode, multi-dot, multi-`@`, spaces, 254/255, adversarial, empty local/domain, null/undefined/number.

Trim / lower / empty / length / error strings unchanged. **Not** HTML5-tightened. Function remains unused by forms/auth (latent hardening only).

---

## 11. No finance / auth / storage drift in A–E — **PASS**

A–E hunks are attributes, element-type swaps for readouts, focus plumbing, Sidebar button type, and email shape helper. No edits to:

- `computeBalance` / `computeGstFilingTotal` / ledger math  
- Import/export merge logic or API payloads  
- Auth routes / cookies / login rate limit  
- `ledger.json` / backups / keys  

`validateOptionalEmail` still has **no callers**.

---

## 12. B3–B5 CSS vs accessibility — **PASS** (separated here)

Same working-tree files as a11y, but **not** Groups A–E:

| File | Earlier Sonar bug-fix (S3923) |
|------|-------------------------------|
| `ContinuousSheetTable.tsx` | **B3** year-header identical ternary collapse; **B4** CURRENT badge single class |
| `GstSheetTable.tsx` | **B5** CURRENT badge single class |

These are display-only class-string cleanups. They do not change focus, labels, or money. **Commit hygiene:** land B3–B5 separately from A–E when committing.

---

## 13. Unintended / out-of-scope modified files — **PASS***

### In A–E remediation set (expected)

`LimeSelect.tsx`, `FilingQuickModal.tsx`, `GstFilingQuickModal.tsx`, `ClientModal.tsx`, `GstCompanyModal.tsx`, `ClientEditDrawer.tsx`, `GstCompanyEditDrawer.tsx`, `DataTransferModal.tsx`, `ContinuousSheetTable.tsx`, `GstSheetTable.tsx`, `Sidebar.tsx`, `fieldValidation.ts`, `scripts/email-validation-golden.mjs` (untracked).

### Also dirty in working tree but **not** Groups A–E

| File | Origin |
|------|--------|
| `LoginPage.tsx` | Earlier **B2** Promise `void`+`.catch` |
| `MobileSummaryView.tsx` | Earlier **B6** identical CSS |
| `OverallDashboard.tsx` | Earlier **B7** `compactInr` |
| `App.tsx` (if still dirty) | Earlier **B1** auth Promise handling |

\*For an “A–E only” commit, exclude B1–B7 files (and isolate B3–B5 hunks inside the sheet tables). No evidence those out-of-scope files were altered **by** A–E tasks beyond prior batches already reviewed.

Within A–E files, diffs show no unexpected handler/finance rewrites beyond the intended a11y/email/focus edits (+ B3–B5 CSS as above).

---

## Remaining risks

1. **Manual a11y QA not done** — screen reader name for LimeSelect (`aria-label` vs visible label); mobile Sidebar overlay; programmatic focus on GST modal / New Year / New Month.  
2. **No return-focus** after close (pre-existing; out of Group B).  
3. **GST quick modal** still lacks Escape-to-close / focus trap (pre-existing; out of scope).  
4. **`validateOptionalEmail` unused** — Sonar cleared for pattern; auth still uses separate checks. Wire carefully if reused.  
5. **Mixed working tree** — B1–B7 + B3–B5 + A–E share the tree; risk of over-broad commit.  
6. **Pre-existing tsc failure** — `e2e/security-login-ratelimit.spec.ts` `last429` — unrelated to remediation.  
7. **Sonar re-scan not run** this review — confirm S6853 / S9379 / S6848 / S8786 clear after next scan.

---

## Final verdict

| Area | Verdict |
|------|---------|
| Groups A, C, E (labels, password a11y, readouts, Sidebar) | **PASS** statically |
| Group B (autofocus → ref/effect) | **PASS** statically; manual focus QA pending |
| Group D (email linear shape + golden) | **PASS** (36/36 re-verified) |
| Finance / auth / storage safety for A–E | **PASS** |
| Production readiness of a11y batch alone | **Conditionally ready** after manual focus/overlay checks and clean Sonar re-scan; separate commits from B1–B7 / B3–B5 as needed |

**Status:** Final read-only review complete. No application files modified except this report.

---

*End of SONAR_FINAL_REMEDIATION_REVIEW.md*
