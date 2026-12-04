# SONAR MAJOR ACCESSIBILITY AUDIT

**Project:** Associate_application (IT GST Management Application, React + TypeScript)  
**Date:** 23 November 2026  
**Mode:** Strict read-only. No application, data, Git, Sonar suppression, or financial-logic changes.

Sources: current JSX in the listed files; prior Sonar extract in `SONARQUBE_REMEDIATION_PLAN.md` (S6853, S9379, S6848, S8786); operator screenshot (ClientModal / GstSheetTable / FilingQuickModal).

**Inventory note:** There is **no `htmlFor` anywhere** under `src/components`. Association today is either wrapping (checkboxes/radios/file) or **none** (sibling `<label>` + control).

---

## 0. Mapping: operator list vs code vs Sonar extract

| Operator item | What the code actually contains | Sonar rule (extract / likely) |
|---------------|----------------------------------|-------------------------------|
| Labels on GstSheetTable / ContinuousSheetTable | **No `<label>` elements.** Add-year / add-month `<input>` is unlabeled (placeholder only). | **S9379 `autoFocus`** at L387 / L397, not S6853 |
| Labels on FilingQuickModal, drawers, ClientModal, GstCompanyModal, GstFilingQuickModal, DataTransferModal | Sibling labels without `htmlFor`/`id` (S6853). Some wrapping labels already associated. | **S6853** (44 issues in extract) |
| Labels on `fieldValidation.ts` | **No JSX.** `label` is an error-message string argument. | **S8786** email regex L152 |
| autoFocus on FilingQuickModal / ClientEditDrawer | **Neither file has `autoFocus`.** | Actual autoFocus: ContinuousSheetTable L387, GstSheetTable L397, **GstFilingQuickModal L130** |
| Regex on FilingQuickModal | **No regex** in that file. | Email ReDoS: `fieldValidation.ts` L152 |
| Non-native interactive ClientModal | Overlay is `motion.div` (no click). Password control is a native `<button>` **without accessible name**. | Likely **S6851** (icon button), not S6848 |
| Non-native Sidebar | Mobile dimmer `<div onClick>` L290 | **S6848** L290 |
| Label without accessible text, GstCompanyModal | All labels have visible words. Likely S6853 on unassociated siblings; Total (₹) labels a **div**, not a control. | **S6853** |

Do **not** suppress rules. Fixes must add real association / native controls / safer regex.

---

## 1. Finding catalogue (file / line)

### 1.1 S6853 — form `<label>` not associated with a control

Pattern: `<label>Text</label>` then a sibling `<input>` / custom select / display `<div>`, with **no `htmlFor` and no `id`**.

Use `const uid = useId()` in each component and prefix IDs so two dialogs cannot collide.

#### `src/components/FilingQuickModal.tsx` (IT filing amounts — associate only; do not change `computeBalance`)

| Line | Visible label | Intended control | Association today | Recommended `id` / `htmlFor` |
|------|---------------|------------------|-------------------|------------------------------|
| 126 | Filing Date | date input L129 | Missing | `htmlFor={`${uid}-filing-date`}` / `id={`${uid}-filing-date`}` |
| 138 | Payment Receive Date | date input L141 | Missing | `${uid}-pay-date` |
| 152 | Fees (₹) | number input L155 | Missing | `${uid}-fees` |
| 166 | Received (₹) | number input L169 | Missing | `${uid}-received` |
| 180 | Balance (₹) | **display `<div>` L183**, not labelable | Invalid label target | **Do not** `htmlFor` a div. Use `<p>`/`<span>` + `aria-live="polite"` on the amount. |
| 196 | Payment Type | `LimeSelect` button (L199) | Missing (`ariaLabel` only) | Pass `id={`${uid}-payment-type`}` into LimeSelect; `htmlFor` that id. Extend LimeSelect with optional `id` on the trigger `<button>` (buttons are labelable). |

#### `src/components/GstFilingQuickModal.tsx`

| Line | Label | Control | Association | ID |
|------|-------|---------|-------------|-----|
| 120 | Fees (₹) | number L123 (`autoFocus` L130) | Missing | `${uid}-gst-fees` |
| 135 | Interest (₹) | number L138 | Missing | `${uid}-gst-interest` |
| 149 | Tax (₹) | number L152 | Missing | `${uid}-gst-tax` |
| 163–169 | Total (Fees + Interest + Tax) | `<span>` readout | Not a `<label>` | Keep as text; optional `aria-live="polite"`. |

#### `src/components/ClientEditDrawer.tsx`

| Line | Label | Control | ID |
|------|-------|---------|-----|
| 190 | Name * | text L193 | `${uid}-name` |
| 202 | PAN * | text L205 | `${uid}-pan` |
| 215 | Password … | password L226 | `${uid}-password` |
| 250 | Phone | text L253 | `${uid}-phone` |
| 267 | Reference Number | text L270 | `${uid}-ref` |
| 278 | Remark | textarea L279 | `${uid}-remark` |

#### `src/components/GstCompanyEditDrawer.tsx`

| Line | Label | Control | ID |
|------|-------|---------|-----|
| 172 | Company Name * | text L175 | `${uid}-company-name` |
| 184 | Username * | text L187 | `${uid}-user-id` |
| 196 | Password … | password L207 | `${uid}-password` |
| 237 | Phone Number | text L240 | `${uid}-phone` |
| 249 | Reference Number | text L252 | `${uid}-ref` |
| 260 | Remark | textarea L261 | `${uid}-remark` |
| 269 | Total Received (₹) | number L272 | `${uid}-total-received` |

#### `src/components/ClientModal.tsx`

| Line | Label | Control | Notes | ID |
|------|-------|---------|-------|-----|
| 215 | Name * | text L218 | Missing | `${uid}-name` |
| 230 | PAN * | text L233 | Missing | `${uid}-pan` |
| 245 | Password … | password L256 | **Not in Sonar line list; same defect** | `${uid}-password` |
| 280 | Phone Number | text L283 | Missing | `${uid}-phone` |
| 293 | Reference No | text L296 | Missing | `${uid}-ref` |
| 306 | Remark | text L309 | Missing | `${uid}-remark` |
| 321 | Add Filing Date entry now | checkbox L322 **wrapped** | **Already associated** | Optional `${uid}-add-filing` |
| 334 | Year | text L337 + datalist `modal-years-list` | Missing | `${uid}-year` (keep datalist id unique via `uid`) |
| 353 | Filing Date | date L356 | Missing | `${uid}-filing-date` |
| 365 | Payment Type | LimeSelect L368 | Missing | `${uid}-payment-type` + LimeSelect `id` |
| 378 | Fees (₹) | number L381 | Missing | `${uid}-fees` |
| 392 | Received (₹) | number L395 | Missing | `${uid}-received` |
| 406 | Balance Outstanding | **display div L409** | Invalid | Replace `<label>` with `<p>` |
| 415 | Payment Receive Date | date L418 | Missing | `${uid}-pay-date` |

#### `src/components/GstCompanyModal.tsx`

| Line | Label | Control | Notes | ID |
|------|-------|---------|-------|-----|
| 202 | Company Name * | text L205 | Missing | `${uid}-company-name` |
| 217 | User ID * | text L220 | Missing | `${uid}-user-id` |
| 231 | Password … | password L242 | Same defect; has accessible text “Password” | `${uid}-password` |
| 266 | Phone Number | text L269 | Missing | `${uid}-phone` |
| 279 | Ref No | text L282 | Missing | `${uid}-ref` |
| 292 | Total Recd (₹) | number L295 | Missing | `${uid}-total-recd` |
| 306 | Remark | text L309 | Missing | `${uid}-remark` |
| 321 | Add Monthly Filing entry now | checkbox wrapped | **OK** | Optional id |
| 334 | Month | text L337 + datalist `gst-modal-months-list` | Missing | `${uid}-month` |
| 353 | Fees (₹) | number L356 | Missing | `${uid}-fees` |
| 367 | Interest (₹) | number L370 | Missing | `${uid}-interest` |
| 381 | Tax (₹) | number L384 | Missing | `${uid}-tax` |
| 395 | Total (₹) | **display div L398** | Invalid label; possible “not a control” / accessible-name confusion | Use `<p>`, not `<label>` |

**“Label without accessible text” (operator item 5):** GstCompanyModal labels all include words (`Company Name`, `Password`, `Total (₹)`, etc.). The password branch always starts with the text node `Password `. There is **no empty `<label>`**. Treat the Sonar card as S6853 on unassociated (or non-control) labels, not missing wording. Do not add hidden dummy text as a workaround.

#### `src/components/DataTransferModal.tsx`

| Line | Markup | Association | Recommendation |
|------|--------|-------------|----------------|
| 573 | Import sheet option `<label>` wrapping checkbox | **Associated by wrapping** | Keep wrap; add `htmlFor`/`id={`${titleId}-imp-${key}`}` if Sonar still flags nested layout |
| 713 / 740 | Export sheet checkboxes, wrapping | **OK** | Optional explicit ids `${titleId}-exp-${key}` |
| 806 | “Choose .xlsx file” wrapping hidden file input | **OK** (label has visible text) | Add `id={`${titleId}-file`}` on input |
| 832 | GST “All Data” import wrapping checkbox | Wrapping **should** pass; listed as S6853 L832 in extract | Add `htmlFor`/`id={`${titleId}-gst-all-data`}` without changing `gstImportAllData` |
| 970 / 980 | Merge / Replace radios wrapping, `name="import-mode"` | **OK** | Optional ids |
| 993–1004 | REPLACE confirm: `<p>` + unlabeled text input | **No `<label>`** (may be unlisted) | `<label htmlFor={`${titleId}-replace`}>` wrapping the instruction + input. Do not change `replaceConfirm === 'REPLACE'` |
| 1008 | “If a filing already exists” wrapping `<select>` | **OK** | `${titleId}-on-conflict` |

#### `src/components/GstSheetTable.tsx` / `ContinuousSheetTable.tsx` (operator “labels”)

| File | Line | Control | Label? |
|------|------|---------|--------|
| ContinuousSheetTable | 381–388 | Add-year text input | **None** (placeholder `AY 2027-28`) |
| GstSheetTable | 391–398 | Add-month text input | **None** (placeholder `Apr 2027`) |

S6853 does not fire without a `<label>`. Accessibility gap remains: add a visually styled or `sr-only` label (`New assessment year` / `New GST month`) with `htmlFor`. Do not change `handleConfirmAddYear` / `handleConfirmAddMonth`.

#### `src/utils/fieldValidation.ts`

**Not an S6853 issue.** Functions `validateRequiredText(raw, label, key)` use `label` only in error strings (`PAN is required.`). No form control to associate.

---

### 1.2 S9379 — `autoFocus`

| File | Line | Control | In operator list? | Workflow |
|------|------|---------|-------------------|----------|
| `ContinuousSheetTable.tsx` | 387 | Add-year input | Listed under labels; **this is the real autoFocus** | After **New Year**, user types AY immediately |
| `GstSheetTable.tsx` | 397 | Add-month input | Same | After **New Month** |
| `GstFilingQuickModal.tsx` | 130 | Fees number | Not listed; **present** | Modal opens on cell click; first money field |
| `FilingQuickModal.tsx` | — | none | Listed | **No finding to fix** |
| `ClientEditDrawer.tsx` | — | none | Listed | **No finding to fix** |

**Is autoFocus essential?** Helpful, not required for correctness. Removing the attribute **without** moving focus leaves:

- Add-year/month: focus stays on **New Year** / **New Month** (the button that just unmounted or the next sibling). Keyboard users must Tab.
- GST filing modal: focus can remain on the sheet cell **under** the dialog (worse than autoFocus).

**Minimal fix (do not suppress S9379):** delete `autoFocus`. When the inline form / modal mounts, `useEffect` + `ref.current?.focus()`. Same user workflow; no HTML attribute. Do not auto-focus ClientEditDrawer or FilingQuickModal (they never had it).

---

### 1.3 Regex performance (S8786) — not in FilingQuickModal

**`FilingQuickModal.tsx`:** no `RegExp` literal. Fees/received use `Number(...)`. No change.

**Actual finding:** `src/utils/fieldValidation.ts` **L152**

```ts
/^[^\s@]+@[^\s@]+\.[^\s@]+$/
```

**Why Sonar flags it:** several greedy `[^\s@]+` quantifiers in sequence. On a long string **without** a valid `@` / `.` split, the engine can backtrack across those `+` groups (super-linear / ReDoS class). Input is already length-capped at 254 (`FIELD_LIMITS.email`), which lowers practical risk but does not satisfy the rule.

**Current accept/reject examples (must be preserved):**

| Input | Today |
|-------|--------|
| `` (empty) | ok (optional) |
| `a@b.c` | ok |
| `a.b@c.d` | ok |
| `a@b.c.d` | ok |
| `ab.c` (no `@`) | reject |
| `a@b` (no `.` in domain side) | reject |
| `a b@c.d` | reject (space) |
| `a@b@c.d` | reject (second `@` sits in `[^\s@]` then extra `@` fails `$`) |

`validateOptionalEmail` is **not imported** by any other `src` file today (login uses its own email handling). Changing it still must not drift if bootstrap/login later shares it. **Do not** switch to a stricter HTML5-only charset (that would reject plus-tags or some valid locals the current pattern allows).

**Safer equivalent (same language, bounded / no nested overlap):**

```ts
function isSimpleEmail(value: string): boolean {
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@')) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const dot = domain.indexOf('.');
  if (dot <= 0 || dot === domain.length - 1) return false;
  if (local.includes(' ') || domain.includes(' ')) return false;
  return local.length > 0 && domain.length > 0;
}
```

This matches “non-space-non-@ local + `@` + domain containing a `.` + no `@` in domain”, which is what the regex encodes. Phone regex L123 (`/^[0-9+\-\s()]*$/`) is linear; leave it unless Sonar lists it.

**Do not** put a new regex in FilingQuickModal.

---

### 1.4 Non-native interactive elements (S6848) and related

| File | Line | Element | Handler | Keyboard / role today | Minimal fix |
|------|------|---------|---------|----------------------|-------------|
| `Sidebar.tsx` | 290 | `<div className="flex-1" onClick={onCloseMobile} />` | click only | Not focusable; no Enter/Space | `<button type="button" aria-label="Close menu" className="flex-1" onClick={onCloseMobile} />` (same as existing close icon L281–288) |
| `DataTransferModal.tsx` | 618–622 | overlay `<div onMouseDown>` | mouse only | Escape/close button exist; overlay not keyboard | Prefer backdrop `<button type="button" aria-label="Close" className="absolute inset-0" />` **or** keep mousedown on a `<button>` covering the inset. Do not change `onClose` / import state. |
| `ClientModal.tsx` | 177 | `motion.div` overlay | **no onClick** | — | **Not S6848.** No change required for overlay. |
| `ClientModal.tsx` | 269–275 | native `<button>` eye icon | click | Focusable; **no `aria-label`** | `aria-label={showPassword ? 'Hide password' : 'Show password'}` `aria-pressed={showPassword}`. Same pattern on GstCompanyModal L255, drawers L239 / L220. |

Do not use `div` + `role="button"` + `tabIndex={0}` if a real `<button>` fits (Sonar prefers native).

---

## 2. Recommended minimal fix (implementation later)

**Shared**

1. `const uid = useId();` per dialog/drawer/modal.  
2. Every sibling `<label>` gets `htmlFor={id}`; control gets matching `id`.  
3. Visible text, `required`, `maxLength`, `name`-less React state, `onChange`, and submit handlers **unchanged**.  
4. LimeSelect: add optional `id?: string` forwarded to the trigger button; keep `ariaLabel`.  
5. Computed Balance / Total: replace `<label>` with non-label heading; do not invent a hidden input.  
6. Icon password toggles: `aria-label` + `aria-pressed`.  
7. autoFocus → mount `ref.focus()`.  
8. Overlay dimmers → `<button type="button">`.  
9. Email: string split, not a new greedy regex.  
10. No NOSONAR.

**Must not change:** `computeBalance`, `computeGstFilingTotal`, PAN regex `PAN_REGEX`, fees/received/tax state, import `mode` / `onConflict` / `gstImportAllData`, export flag keys, auth APIs, ledger JSON.

---

## 3. Regression risks

| Fix | Risk | Mitigation |
|-----|------|------------|
| `htmlFor`/`id` | Duplicate IDs if hardcoded globally | Always `useId()` prefix |
| LimeSelect `id` | `htmlFor` points at button; clicking label opens select | Desired; test Payment Type |
| Balance `<label>` → `<p>` | Playwright `getByLabel('Balance')` would fail | E2E currently fills by index; update locators if any use getByLabel |
| autoFocus removal | Keyboard extra Tab | Programmatic focus on the same input |
| Overlay `<button>` | Nested buttons / double close | Backdrop button `absolute inset-0`, dialog `relative z-10`; already used in drawers |
| Email parser | Accidental reject of `a@b.c` | Golden tests below |
| REPLACE label | Could wrap wrong node and break typing REPLACE | Keep `value={replaceConfirm}` |

**Financial / records:** none of these diffs write PAN, fees, GST totals, or export workbooks if limited to attributes and element types.

---

## 4. Suggested focused tests (`DATA_DIR=data-e2e` only)

1. ClientModal: `getByLabel('Name')`, PAN, Phone; save still requires PAN format; fees/received/balance display unchanged.  
2. ClientModal “Add Filing”: Year, Fees, Received, Payment Type via label; saved filing amounts match typed values.  
3. FilingQuickModal: Fees / Received labels; balance still `computeBalance`; Save payload unchanged.  
4. GstFilingQuickModal: Fees, Interest, Tax; total still fees+interest+tax; first field focused on open **without** `autoFocus` attribute.  
5. Both drawers: Name/PAN/Company/Username save; password leave-blank still keeps stored flag.  
6. GstCompanyModal Total Recd: number still submitted; Total (₹) readout not editable.  
7. Data Transfer: checkboxes still toggle same `importOpts` / export flags; MERGE/REPLACE radios; REPLACE typing; on-conflict select; GST All Data checkbox.  
8. New Year / New Month: after click, input focused; adding AY/month still calls existing handlers.  
9. Sidebar mobile: overlay click **and** Enter on overlay button close the menu; nav tabs unchanged.  
10. `validateOptionalEmail` table (empty, `a@b.c`, `a@b`, no `@`, spaces, 255 chars).  
11. Do **not** run imports against live `./data`.

---

## 5. Group findings by safety

### Group A — Safe (a11y attributes only)

Wire `htmlFor`/`id` on real inputs/textareas/selects/checkboxes/radios listed in §1.1.  
Add `aria-label` on icon password buttons.  
Visually hidden labels on add-year / add-month inputs.  
DataTransfer wrapping labels: add ids if required; logic already correct.

**No GST/IT calculation, client record shape, or export builder changes.**

### Group B — Safe with UX replacement (do not leave a hole)

| Item | Safe approach |
|------|----------------|
| S9379 add-year / add-month / GST fees `autoFocus` | Remove attribute; `useEffect`+`ref.focus()` when UI appears |
| FilingQuickModal / ClientEditDrawer autoFocus | **No code** — not present |

### Group C — Safe native control swap

| Item | Safe approach |
|------|----------------|
| Sidebar L290 dimmer | `<button type="button" aria-label="Close menu">` |
| DataTransfer overlay L618 | Backdrop button (same `onClose`) |

### Group D — Needs care (validation behavior)

| Item | Care |
|------|------|
| `fieldValidation.ts` L152 email | Replace regex with split logic **only after** golden tests. Unused by IT/GST forms today, but must not tighten charset. |
| FilingQuickModal “regex” | **No code** |

### Group E — Display-only “labels” (safe if not turned into inputs)

FilingQuickModal Balance, ClientModal Balance Outstanding, GstCompanyModal Total (₹): change `<label>` → `<p>`/`<span>`. **Do not** bind a fake input that could be submitted.

### Group F — Already compliant / not in code

- Wrapping checkboxes: Add Filing, Add Monthly Filing, most DataTransfer options.  
- `fieldValidation.ts` “form labels”.  
- ClientModal overlay S6848.  
- Empty-text GstCompanyModal label (text is present).

---

## 6. Suggested implementation order (when a later task approves it)

1. Group A identity fields (ClientModal, drawers, company modal) — unblocks `getByLabel`.  
2. Group A money fields + Group E display labels — screenshot balances.  
3. LimeSelect `id` + Payment Type labels.  
4. Group B focus.  
5. Group C overlays.  
6. Group D email tests then parser.

Do not combine this with import/export or `ledgerUtils` math PRs.

---

## 7. Conclusion

The Major smells in this batch are **accessibility and regex-shape**, not ledger math. Almost every listed form uses a visual `<label>` that is **not programmatically tied** to its control. Sheet tables were listed as label issues but are actually **unlabeled inputs + `autoFocus`**. autoFocus on FilingQuickModal / ClientEditDrawer **does not exist**; GST filing modal and add-year/month **do**. The regex finding belongs in `fieldValidation.ts`, not FilingQuickModal. Overlay `div` click lives on Sidebar (and DataTransfer), not ClientModal.

**Status:** Audit only. No files modified except this report.

---

*End of SONAR_MAJOR_ACCESSIBILITY_AUDIT.md*
