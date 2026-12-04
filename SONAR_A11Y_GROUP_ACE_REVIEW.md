# SONAR A11Y GROUP A / C / E — READ-ONLY REVIEW

**Project:** Associate_application  
**Date:** 23 November 2026  
**Mode:** Strict read-only. No application, data, or Git changes (this report only).  
**Scope:** Working-tree diffs for the 11 listed component files after Groups A, C, E.

**Static check run:** `tsc --noEmit` — no errors in any of the 11 files. Sole project errors remain pre-existing in `e2e/security-login-ratelimit.spec.ts` (`last429` possibly null). No live-data tests run.

---

## Verdict summary

| # | Check | Result |
|---|--------|--------|
| 1 | Every `htmlFor` → existing unique control `id` | **PASS** |
| 2 | `useId()` only at component top level | **PASS** |
| 3 | LimeSelect trigger `id` supports labels; callers without `id` OK | **PASS** (manual: accessible-name priority) |
| 4 | DataTransferModal radios / file / options associations | **PASS** |
| 5 | Password `aria-label` / `aria-pressed` dynamic accuracy | **PASS** |
| 6 | Computed balance/total styling + live announcements | **PASS** |
| 7 | Sidebar overlay button close / non-blocking / no form submit | **PASS** (manual: mobile tap) |
| 8 | No unrelated UI / state / validation / finance changes | **PASS*** (see note) |
| 9 | No duplicate IDs or wrong associations | **PASS** |

\*Check 8: ACE hunks themselves do not alter state, validation, or money math. The **same working-tree diffs** for `ContinuousSheetTable.tsx` and `GstSheetTable.tsx` also contain earlier Sonar **B3–B5** identical-CSS collapses (not part of A/C/E). See §8.

**Groups B and D:** Confirmed untouched in this review — `autoFocus` still present (ContinuousSheetTable ~L392, GstSheetTable ~L402, GstFilingQuickModal ~L135); `fieldValidation.ts` email regex unchanged (not in this file set).

---

## 1. Every `htmlFor` points to an existing, unique control ID — **PASS**

Paired associations verified in source:

| File | Label `htmlFor` | Control `id` | Lines (approx.) |
|------|-----------------|--------------|-----------------|
| `FilingQuickModal.tsx` | `${uid}-filing-date`, `-pay-date`, `-fees`, `-received`, `-payment-type` | Matching inputs / LimeSelect | L128–221 |
| `GstFilingQuickModal.tsx` | `${uid}-gst-fees`, `-gst-interest`, `-gst-tax` | Matching number inputs | L122–165 |
| `ClientModal.tsx` | `-name` … `-pay-date` (incl. add-filing, year, fees, etc.) | Matching controls | L217–476 |
| `GstCompanyModal.tsx` | `-company-name` … `-tax` | Matching controls | L204–435 |
| `ClientEditDrawer.tsx` | `-name` … `-remark` | Matching inputs/textarea | L192–308 |
| `GstCompanyEditDrawer.tsx` | `-company-name` … `-total-received` | Matching controls | L174–305 |
| `DataTransferModal.tsx` | `${titleId}-imp-*`, `-exp-*`, `-gst-exp-*`, `-file`, `-gst-all-data`, `-mode-merge/replace`, `-replace`, `-on-conflict` | Matching inputs/select | L572–1039 |
| `ContinuousSheetTable.tsx` | `${uid}-new-year` | Add-year input | L382–386 |
| `GstSheetTable.tsx` | `${uid}-new-month` | Add-month input | L392–396 |

Computed balance/total captions correctly use `<p>`, not `htmlFor` (FilingQuickModal L197–208; ClientModal L457–463; GstCompanyModal L447–453).

Uniqueness: each component uses one `useId()` / `titleId` prefix, so React instance prefixes prevent cross-instance collisions. Suffixes within a component are distinct (`-fees` vs `-received`, etc.).

---

## 2. `useId()` at component top level — **PASS**

| File | Call site | Conditional / loop? |
|------|-----------|---------------------|
| `FilingQuickModal.tsx` L25 | `const uid = useId();` after props | No |
| `GstFilingQuickModal.tsx` L26 | same | No |
| `ClientModal.tsx` L43 | same | No |
| `GstCompanyModal.tsx` L37 | same | No |
| `ClientEditDrawer.tsx` L44 | same | No |
| `GstCompanyEditDrawer.tsx` L39 | same | No |
| `DataTransferModal.tsx` L83 | `const titleId = useId();` (pre-existing) | No |
| `ContinuousSheetTable.tsx` L83 | `const uid = useId();` | No |
| `GstSheetTable.tsx` L97 | `const uid = useId();` | No |

`optionCard` in DataTransferModal (L572) only **derives** `` `${titleId}-imp-${key}` ``; it does not call `useId` inside the helper/map.

---

## 3. LimeSelect trigger ID — **PASS** (+ manual note)

**Code:** `LimeSelect.tsx` L11 optional `id?: string`; L35 destructured; L155 `id={id}` on the trigger `<button>`. `ariaLabel` / listbox behaviour unchanged (L161, L110).

**Callers with `id`:** `FilingQuickModal.tsx` L220–221; `ClientModal.tsx` L410–411.  
**Callers without `id`:** `MobileSummaryView`, `GstSummaryViews`, `ClientSummaryView`, `SummaryExplorer`, `SimpleClientTable` — still valid; `id` remains optional.

**Label support:** Visible `<label htmlFor={…}>` points at the button `id`. Clicking the label focuses/activates the control via native association.

**NEEDS MANUAL TEST:** When both `htmlFor` and `aria-label` are present on the same button, many browsers prefer `aria-label` as the accessible name (“Payment type”) over the visible label text. Association and activation still work; confirm with a screen reader that the announced name is acceptable.

---

## 4. DataTransferModal associations — **PASS**

| Control | Association | Lines |
|---------|-------------|-------|
| IT import sheet checkboxes (`optionCard`) | `htmlFor={optId}` + `id={optId}` | L572–584 |
| GST / IT export checkboxes | `htmlFor` + `id` with `-gst-exp-` / `-exp-` | L718–751 |
| File chooser | `htmlFor={`${titleId}-file`}` wraps/points at hidden file input | L814–819 |
| GST All Data import | `htmlFor` + `id` `-gst-all-data` | L844–852 |
| Merge / Replace radios | Distinct ids; shared `name="import-mode"` | L984–1005 |
| REPLACE confirm | Label text + `htmlFor` → text input (was unlabeled `<p>`) | L1015–1024 |
| On-conflict select | `htmlFor` + `id` `-on-conflict` | L1034–1039 |

`titleId` on `<h2>` (L635) does not collide with control ids, which all use a suffix after `titleId`.

Import/export state handlers (`toggleOpt`, `setMode`, `setReplaceConfirm`, `setOnConflict`) are unchanged in the diff.

---

## 5. Password buttons — **PASS**

| File | Lines | Behaviour |
|------|-------|-----------|
| `ClientModal.tsx` | L285–286 | `aria-label={showPassword ? 'Hide password' : 'Show password'}` + `aria-pressed={showPassword}` |
| `GstCompanyModal.tsx` | L271–272 | Same |
| `ClientEditDrawer.tsx` | L255–256 | Same (title attribute retained) |
| `GstCompanyEditDrawer.tsx` | L236–237 | Same |

Values track `showPassword` state used for `type={showPassword ? 'text' : 'password'}`. Toggle handlers unchanged.

---

## 6. Computed balance / total — **PASS**

| File | Caption | Amount node | Styling | Announcement |
|------|---------|-------------|---------|--------------|
| `FilingQuickModal.tsx` L197–208 | `<p>Balance (₹)</p>` | Same conditional className on amount `div` | Preserved | `aria-live="polite"` on amount |
| `ClientModal.tsx` L457–463 | `<p>Balance Outstanding</p>` | Same frost/mono classes | Preserved | `aria-live="polite"` |
| `GstCompanyModal.tsx` L447–453 | `<p>Total (₹)</p>` | Same classes | Preserved | `aria-live="polite"` |
| `GstFilingQuickModal.tsx` L175–185 | Existing span caption (was never a bad `<label>`) | Total span | Preserved | `aria-live="polite"` added |

`computeBalance` / `computeGstFilingTotal` / `formatPlainNumber` / `toLocaleString` usage not altered.

---

## 7. Sidebar overlay button — **PASS** (+ manual)

**Before:** `<div className="flex-1" onClick={onCloseMobile} />`  
**After:** `Sidebar.tsx` L290–295:

```tsx
<button
  type="button"
  className="flex-1 border-0 bg-transparent p-0 cursor-pointer"
  aria-label="Close menu"
  onClick={onCloseMobile}
/>
```

| Concern | Assessment |
|---------|------------|
| Click-to-close | Same `onClick={onCloseMobile}` |
| Form submit | `type="button"`; not inside a `<form>` |
| Blocks sidebar controls? | Layout unchanged: sidebar in preceding `relative h-full` sibling; overlay is flex sibling (`flex-1`), not covering the aside |
| Accessible name | `aria-label="Close menu"` (same wording as X control L284; duplicate name OK, not duplicate id) |

**NEEDS MANUAL TEST:** Mobile viewport — tap dimmer closes menu; tap nav / Add / Import still receives events; keyboard activation of overlay button.

---

## 8. No unrelated UI / state / validation / finance — **PASS*** (qualified)

**ACE-related hunks only:** diffs are attributes (`htmlFor`, `id`, `aria-*`), element type swaps (`label`→`p` for readouts), LimeSelect optional `id`, Sidebar `div`→`button`, and `sr-only` labels on add-year/month. No changes to:

- `onSave` / `handleSubmit` bodies  
- fees/received/tax/balance formulas  
- PAN validation  
- import merge/replace/conflict logic  
- auth or APIs  

**Working-tree caveat (not ACE, but present in the same file diffs):**

| File | Extra diff content |
|------|--------------------|
| `ContinuousSheetTable.tsx` | Prior B3/B4 identical year-header / CURRENT-badge CSS collapse |
| `GstSheetTable.tsx` | Prior B5 CURRENT-badge CSS collapse |

Those are display-only Sonar bug fixes from an earlier batch; they do not change finance. For a pure “ACE-only diff” audit, they are **unrelated to A/C/E** and should be separated at commit time.

---

## 9. No duplicate IDs or incorrect associations — **PASS**

- Within each component, id suffixes are unique.  
- Cross-component uniqueness relies on React `useId()` prefixes.  
- Datalist ids moved to `${uid}-years-list` / `${uid}-months-list` and match `list=` on the year/month inputs (`ClientModal` L372–380; `GstCompanyModal` L376–384).  
- No `htmlFor` targets a display-only balance/total `div`.  
- Wrapping labels that also set `htmlFor` to the nested control (checkboxes/radios/file) remain consistent (same id).

---

## File-by-file ACE change summary

| File | ACE changes reviewed |
|------|----------------------|
| `LimeSelect.tsx` | Optional `id` on trigger button |
| `FilingQuickModal.tsx` | `useId`, field associations, Balance → `<p>` + live region |
| `GstFilingQuickModal.tsx` | `useId`, fee/interest/tax associations; total `aria-live`; autoFocus **kept** |
| `ClientModal.tsx` | Full field associations; password a11y; Balance Outstanding → `<p>` |
| `GstCompanyModal.tsx` | Full field associations; password a11y; Total → `<p>` |
| `ClientEditDrawer.tsx` | Field associations; password a11y |
| `GstCompanyEditDrawer.tsx` | Field associations; password a11y |
| `DataTransferModal.tsx` | Explicit ids for options, file, radios, REPLACE, conflict |
| `ContinuousSheetTable.tsx` | `sr-only` new-year label (+ prior B3/B4 CSS in same diff) |
| `GstSheetTable.tsx` | `sr-only` new-month label (+ prior B5 CSS in same diff) |
| `Sidebar.tsx` | Dimmer → native `type="button"` overlay |

---

## Manual tests still recommended (not run)

1. Screen reader: Payment Type label + LimeSelect (`aria-label` vs visible label).  
2. Mobile: Sidebar dimmer button close + sidebar control hit targets.  
3. Data Transfer: click labels for merge/replace/REPLACE/file/sheet options.  
4. Client/GST modals: click labels to focus fields; toggle show/hide password announcements.  
5. Add Year / Add Month: `sr-only` label present; autoFocus behaviour unchanged (Group B not in scope).

Do **not** import against live `./data` for these checks.

---

## Conclusion

Groups **A**, **C**, and **E** pass static review for association correctness, `useId` placement, password naming, readout semantics, and Sidebar overlay semantics. Two items warrant manual verification (LimeSelect accessible name; mobile overlay). Separate prior B3–B5 CSS edits remain mixed into the sheet-table working-tree diffs and should not be attributed to A/C/E when committing.

**Status:** Review complete. No files modified except this report.

---

*End of SONAR_A11Y_GROUP_ACE_REVIEW.md*
