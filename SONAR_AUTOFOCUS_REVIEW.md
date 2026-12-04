# SONAR GROUP B — AUTOFOCUS REVIEW (READ-ONLY)

**Project:** Associate_application  
**Date:** 23 November 2026  
**Mode:** Strict read-only. No application, data, or Git changes (this report only).  
**Rule:** Sonar `typescript:S9379` — remove JSX `autoFocus`; preserve initial-focus UX via programmatic focus.

**Files with `autoFocus` today**

| File | Line | Control |
|------|------|---------|
| `src/components/GstFilingQuickModal.tsx` | **135** | Fees `type="number"` input |
| `src/components/ContinuousSheetTable.tsx` | **392** | New assessment year `type="text"` input |
| `src/components/GstSheetTable.tsx` | **402** | New GST month `type="text"` input |

`FilingQuickModal.tsx` has **no** `autoFocus` (out of scope).

---

## 1. Open / close / mount behaviour

### 1.1 `GstFilingQuickModal.tsx`

| Topic | Finding |
|-------|---------|
| **Open** | `App.tsx` sets `gstQuickEditTarget` from GST sheet `onEditCell` (~L974–975) or drawer `onEditFiling` (~L1050–1052). |
| **Close** | `onClose={() => setGstQuickEditTarget(null)}` (~L1058); also after successful save/delete inside the modal. |
| **Always in tree?** | Yes — `<GstFilingQuickModal target={…} />` is always rendered in `App.tsx` (~L1056–1061). |
| **DOM when closed?** | `if (!target) return null;` (**L48**) — dialog markup **unmounts** when closed. Hooks still run (they sit above the early return). |
| **Existing effects** | One `useEffect` (**L33–46**) depends on `[target]`: resets fees/interest/tax/error when `target` is set. **No focus refs today.** |
| **Focus library?** | None. Custom `role="dialog"` overlay only. No FocusTrap, Radix Dialog, Headless UI, etc. in app dependencies or these files. |

**Implication:** Opening is effectively `null → target` (input mounts with the dialog). Closing unmounts the input. Initial focus should run **once per open**, not on every parent re-render while the dialog stays open.

---

### 1.2 `ContinuousSheetTable.tsx`

| Topic | Finding |
|-------|---------|
| **Open** | “New Year” button (**L410–415**) sets `newYearInput` to `suggestedNextYear` then `setAddingYear(true)`. |
| **Close** | Cancel: `setAddingYear(false)` (**L403**). Success: `handleConfirmAddYear` sets `setAddingYear(false)` after `onAddYearColumn` (**L177**). |
| **Parent mount** | Table stays mounted while the IT sheet tab is shown. |
| **Input mount** | Input exists only when `addingYear` is true (**L380–408**). Button and form are mutually exclusive. |
| **Existing refs/effects** | `yearMenuRef` + menu dismiss effect only (**L90**, **L143–159**). No input focus ref. |
| **Trigger after close** | “New Year” button remounts; **focus is not restored** to it today (autoFocus never did that). |

---

### 1.3 `GstSheetTable.tsx`

Mirror of ContinuousSheetTable for GST months:

| Topic | Finding |
|-------|---------|
| **Open** | “New Month” (**L420–425**) → `setNewMonthInput(suggestedNextMonth)` + `setAddingMonth(true)`. |
| **Close** | Cancel **L413**; success **L185**. |
| **Input mount** | Only when `addingMonth` (**L390–418**). |
| **Existing refs** | `monthMenuRef` + menu effect only (**L104**, **L151–167**). |

---

## 2. Answers to inspection questions

| # | Question | Answer |
|---|----------|--------|
| 1 | How opened/closed? | See §1 — App state for GST modal; local `addingYear` / `addingMonth` for sheets. |
| 2 | Mount when opened vs stay mounted hidden? | **GstFilingQuickModal:** component instance stays mounted; **dialog DOM** unmounts when `target` is null. **Sheets:** table stays mounted; **inline form/input** mounts only while adding. |
| 3 | Existing refs / effects / cleanup? | Menu refs/effects only on sheets; form-reset effect on GST modal. No focus management. |
| 4 | Focus only on open vs every render? | Must focus **only when the focused control mounts / UI opens**, not on every render or every keystroke. |
| 5 | Scroll / mobile keyboard? | Programmatic `.focus()` on `type="number"` / `type="text"` can open the mobile keyboard **the same way `autoFocus` does**. Prefer `focus({ preventScroll: true })` to reduce page jump under the fixed dialog or sticky toolbar. |
| 6 | Return focus to trigger on close? | **Not implemented today.** Optional a11y improvement; **not required** to match current `autoFocus` behaviour. Recommend **defer** return-focus to a later pass so Group B stays minimal. |
| 7 | Existing focus-management library? | **No.** Do not introduce one for this fix. |

---

## 3. Recommended minimal implementation (do not apply yet)

### Shared rules

1. Remove JSX `autoFocus` only after attaching `ref` + open-gated `useEffect`.  
2. Call `inputRef.current?.focus({ preventScroll: true })`.  
3. Optional-chain if ref is null (safe fallback: no throw; user can Tab).  
4. Defer with `requestAnimationFrame` (or microtask) so focus runs after the input is committed to the DOM — especially important for `GstFilingQuickModal`, where the early `return null` means the input is absent until `target` is set.  
5. Cleanup: `cancelAnimationFrame` on effect cleanup / unmount.  
6. Do **not** change styling, validation, handlers, or calculations.  
7. Do **not** change `FilingQuickModal` (no autofocus finding).

---

### 3.1 `GstFilingQuickModal.tsx` (L135)

**Place hooks above `if (!target) return null`** (same region as existing `useEffect`).

```tsx
const feesInputRef = useRef<HTMLInputElement>(null);

useEffect(() => {
  if (!target) return;
  const frame = window.requestAnimationFrame(() => {
    feesInputRef.current?.focus({ preventScroll: true });
  });
  return () => window.cancelAnimationFrame(frame);
}, [target]);
```

On the Fees input (today L127–136): drop `autoFocus`, add `ref={feesInputRef}`.

**Dependency rationale:** `[target]` — focus when opening (`null` → object) or when switching target without an intermediate null. Matches “dialog content just became relevant.” While `target` is stable, parent re-renders do **not** re-run the effect → no focus thrashing.

**Avoid:** empty deps with a one-shot flag only on first mount of the *component* (component stays mounted when closed, so that would never focus on second open).

**Strict Mode:** effect may run twice in development; acceptable and similar to remounting with `autoFocus`.

**Imports:** add `useRef` next to existing `useEffect, useId, useState`.

---

### 3.2 `ContinuousSheetTable.tsx` (L392)

```tsx
const newYearInputRef = useRef<HTMLInputElement>(null);

useEffect(() => {
  if (!addingYear) return;
  const frame = window.requestAnimationFrame(() => {
    newYearInputRef.current?.focus({ preventScroll: true });
  });
  return () => window.cancelAnimationFrame(frame);
}, [addingYear]);
```

On the year input: remove `autoFocus`, set `ref={newYearInputRef}`.

**Dependency:** `[addingYear]` — focus only when transitioning into the add-year UI (`false` → `true`). While typing, `addingYear` stays `true` → effect does not re-fire.

`yearMenuRef` already exists; adding `newYearInputRef` is additive.

---

### 3.3 `GstSheetTable.tsx` (L402)

Same pattern with `newMonthInputRef` and `[addingMonth]`.

---

### 3.4 Optional (out of minimal Group B scope)

| Enhancement | Recommendation |
|-------------|----------------|
| Restore focus to “New Year” / “New Month” / sheet cell on close | Nice for keyboard users; **not** current behaviour. Defer. |
| Full focus trap + Escape closes GST modal | Dialog lacks Escape handler today; out of S9379 scope. |
| `preventScroll: false` | Only if QA shows preventScroll blocks needed scroll-into-view on tiny viewports. |

---

## 4. Risk matrix

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Effect runs before input mount | Low with rAF after open | `?.focus`; rAF deferral |
| Re-focus on every `target` object identity change mid-dialog | Low (UI usually nulls on close) | Acceptable; or gate with `wasOpenRef` if QA complains |
| Mobile keyboard opens | Same as today | Intentional parity with `autoFocus` |
| Page scroll jump under fixed overlay | Reduced | `preventScroll: true` |
| Focus lost after save/cancel on sheets | Same as today | Trigger button remounts unfocused |
| Accidental finance/state change | None if only ref/effect/autoFocus | Diff review |

---

## 5. Manual test cases (after a future implementation)

Run on `data-e2e` isolation only; do not write live `./data`.

### GstFilingQuickModal

1. GST sheet → click empty month cell → dialog opens → **Fees** focused (desktop).  
2. Edit existing filing → Fees focused; values still load from `target.existing`.  
3. Tab moves Fees → Interest → Tax → actions.  
4. Save / Cancel / X → dialog closes; open again → Fees focused again.  
5. Mobile (or DevTools device): keyboard may appear on Fees — same class of behaviour as today.  
6. Confirm no console errors if focus skipped (ref null).

### ContinuousSheetTable

7. Click **New Year** → year input focused; value = `suggestedNextYear`.  
8. Type / Tab to Add / Cancel — no refocus mid-edit.  
9. Cancel → **New Year** button returns; focus return **not** required.  
10. Add year successfully → form closes; year column still added as before.

### GstSheetTable

11–14. Same as 7–10 for **New Month** / `suggestedNextMonth`.

### Regression (untouched)

15. `FilingQuickModal` (IT) still opens without forced Fees focus.  
16. Fees/interest/tax totals and IT/GST save payloads unchanged.

---

## 6. Implementation checklist (for later approval)

- [ ] `GstFilingQuickModal.tsx` — `useRef` + `[target]` effect + remove L135 `autoFocus`  
- [ ] `ContinuousSheetTable.tsx` — `useRef` + `[addingYear]` effect + remove L392 `autoFocus`  
- [ ] `GstSheetTable.tsx` — `useRef` + `[addingMonth]` effect + remove L402 `autoFocus`  
- [ ] Diff review: only focus plumbing  
- [ ] Manual tests §5  
- [ ] Re-scan Sonar S9379 on these three files  

**Do not** implement in this task. **Do not** suppress S9379.

---

## 7. Conclusion

All three findings are local JSX `autoFocus` on controls that mount when their UI opens. There is no shared dialog focus library. The safe Sonar-compatible replacement is **`useRef` + open-gated `useEffect` + `focus({ preventScroll: true })` + rAF fallback**, with dependencies `[target]`, `[addingYear]`, and `[addingMonth]` respectively. Return-focus to triggers is optional and beyond current behaviour.

**Status:** Investigation complete. `autoFocus` **not** removed. No application files modified except this report.

---

*End of SONAR_AUTOFOCUS_REVIEW.md*
