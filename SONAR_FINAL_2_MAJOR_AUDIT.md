# SONAR FINAL — 2 REMAINING MAJOR CODE SMELLS (READ-ONLY AUDIT)

**Project:** Associate_application  
**Date:** 23 November 2026  
**Mode:** Read-only. No code, data, or Git changes (this report only).  
**Source:** Sonar UI (2 Major Code Smells) + current `DataTransferModal.tsx`.

**Status:** Findings and recommendations only. **Do not implement until explicitly approved.**

---

## Inventory

| # | File | Line | Sonar message (UI) | Likely rule | Severity |
|---|------|------|--------------------|-------------|----------|
| M1 | `src/components/DataTransferModal.tsx` | **L621** | Avoid non-native interactive elements… | `typescript:S6848` | Major |
| M2 | `src/components/DataTransferModal.tsx` | **L843** | A form label must have accessible text. | `typescript:S6853` (accessible-name / label text) | Major |

Both are in the Import / Export modal. **0 Bugs / 0 Vulnerabilities** in the filtered Sonar view. The **14 Minor** `Number.parseInt` findings (`server.ts` / `ledgerUtils.ts`) are **out of scope** for this audit.

---

## M1 — Non-native interactive backdrop (`L621`)

### Exact location

```621:626:src/components/DataTransferModal.tsx
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/45"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
```

### Purpose

Full-screen dimmed overlay for the Import / Export dialog. Closing when the user presses on the **backdrop** (not the dialog panel) by comparing `event.target === event.currentTarget`. The inner panel (`role="dialog"`, ~L627–632) has its own Close button (`aria-label="Close"`, ~L638–645).

### Root cause

A plain `<div>` handles a pointer interaction (`onMouseDown`) without being a native interactive element (`<button>`, `<a>`, etc.) and without `role` / keyboard / focus support. Sonar `S6848` flags this pattern.

### Risk of change

| Area | Impact |
|------|--------|
| Financial calculations / GST / IT balances | **None** — chrome only |
| Client records / import merge-replace logic | **None** if `onClose` unchanged |
| Auth / security / backups / storage | **None** |
| UX | Low — must preserve “click outside closes”; avoid closing when interacting with the dialog |

### Smallest safe fix (proposed; not applied)

Prefer a native control, matching the Sidebar mobile dimmer pattern already used in Group E:

1. Keep the outer layout wrapper as a non-interactive positioning `div` **without** pointer handlers, **or** use a stacking approach:
2. Place `<button type="button" aria-label="Close" className="absolute inset-0 …" onClick={onClose} />` as the backdrop.
3. Give the dialog panel `relative z-10` (or equivalent) so it sits above the button and receives clicks.
4. Stop using `onMouseDown` + `target === currentTarget` unless still needed for a specific reason; `onClick` on the backdrop button is enough.
5. Do **not** add a focus trap or change import/export handlers in this fix.

**Avoid:** `div` + `role="button"` + `tabIndex={0}` if a real `<button>` fits (Sonar prefers native).

### Tests needed

1. Open Import / Export → click/tap dimmed area → modal closes.  
2. Click inside dialog (tabs, checkboxes, file chooser, Import) → modal stays open; no accidental close.  
3. Existing Close (X) still works.  
4. Keyboard: Tab can reach backdrop button **or** X; activating closes (document behaviour).  
5. IT vs GST domain toggles and import options unchanged.  
6. No import run against live `./data`.

---

## M2 — Form label without accessible text (`L843`)

### Exact location

```843:876:src/components/DataTransferModal.tsx
                  <label
                    htmlFor={`${titleId}-gst-all-data`}
                    className={`flex gap-3 items-start p-3 rounded-2xl border ${
                      gstDetected.some((s) => s.name === 'All Data')
                        ? 'bg-[var(--card)] border-[var(--line)]'
                        : 'bg-[var(--frost-100)] border-[var(--line)] opacity-70'
                    }`}
                  >
                    <input
                      id={`${titleId}-gst-all-data`}
                      type="checkbox"
                      className="mt-1 accent-[var(--blue-500)]"
                      checked={gstImportAllData}
                      disabled={!gstDetected.some((s) => s.name === 'All Data')}
                      onChange={() => setGstImportAllData((v) => !v)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--ink)]">
                          All Data
                        </span>
                        …
                      </div>
                      <p>…Writes GST company filings…</p>
                      <p>…Sheets found:…</p>
                    </div>
                  </label>
```

### Purpose

GST import option: toggle `gstImportAllData` for the **All Data** sheet. Visible copy includes “All Data”, badge “Updates data”, and helper text. Wired in Group A with `htmlFor` / `id={`${titleId}-gst-all-data`}`.

### Root cause

Sonar reports **“A form label must have accessible text”** on the `<label>` at L843. Visually there *is* text (“All Data”), but it sits nested inside `<div>` → `<span>`, after a checkbox, inside a complex card. The analyzer’s accessible-name computation for this label often treats the name as missing or insufficient when markup is nested this way (especially with both wrapping and `htmlFor`).

This is **not** a missing association (`htmlFor`/`id` are present). It is the **accessible text / name** half of label rules (`S6853` family).

### Risk of change

| Area | Impact |
|------|--------|
| `gstImportAllData` state / GST import payload | **None** if `checked` / `onChange` / `disabled` unchanged |
| IT import paths | **None** — this block is `domain === 'gst' && gstDetected` only |
| Auth / backups / ledger math | **None** |
| UX | Low — keep visible “All Data” and click-to-toggle on the card |

### Smallest safe fix (proposed; not applied)

Pick **one** of these (prefer A):

**A. Explicit name on the control (minimal, preserves layout)**  
- Keep visible “All Data” as today.  
- Add `aria-label="All Data"` on the checkbox (same wording as the visible title).  
- Optionally keep `htmlFor`/`id` for click-to-focus association.  
- Does not change `setGstImportAllData`.

**B. Flatten label text for the analyzer**  
- Ensure a labeling text node/`span` is a clearer direct child of `<label>` (e.g. title `span` not buried only after nested wrappers in a way Sonar skips).  
- Higher chance of layout churn — only if A does not clear Sonar.

**C. Do not**  
- Remove visible text and rely on `aria-label` alone.  
- Suppress with NOSONAR.  
- Change when GST import writes companies/filings.

### Tests needed

1. GST Import / Export → All Data sheet present → checkbox toggles `gstImportAllData` (label click and box click).  
2. All Data sheet missing → checkbox remains disabled; styles still muted.  
3. Import with All Data checked still posts the same company payload shape (on `data-e2e` only).  
4. Screen reader / accessibility tree: control exposed as “All Data” (or equivalent).  
5. IT domain import options unchanged.

---

## Cross-cutting

| Topic | Note |
|-------|------|
| Finance / GST calculations | Neither issue sits on fee/tax/balance math |
| Client / company records | M2 only gates a boolean for which sheet to import; fix must not alter `onChange` semantics |
| Related prior work | Group E fixed Sidebar dimmer similarly to M1; Group A added `htmlFor` on this GST label (M2 residual) |
| Minor `parseInt` (14) | Separate batch; `ledgerUtils` / `server` — not these two Majors |

---

## Implementation readiness (after approval only)

| ID | Effort (Sonar) | Safe to fix in isolation? | Suggested order |
|----|----------------|---------------------------|-----------------|
| M1 | ~5 min | Yes | First (overlay pattern known) |
| M2 | ~5 min | Yes | Second (verify Sonar clears with `aria-label`) |

**Do not implement until approved.**

---

## Summary

| ID | Issue | Root cause | Smallest safe fix |
|----|-------|------------|-------------------|
| M1 | L621 backdrop `div` + `onMouseDown` | Non-native interactive (`S6848`) | Backdrop `<button type="button" aria-label="Close">`; dialog above it |
| M2 | L843 GST All Data `<label>` | Accessible name not detected on nested label text (`S6853`) | `aria-label="All Data"` on checkbox (or flatten label text); keep state handlers |

**Waiting for approval before any code changes.**

---

*End of SONAR_FINAL_2_MAJOR_AUDIT.md*
