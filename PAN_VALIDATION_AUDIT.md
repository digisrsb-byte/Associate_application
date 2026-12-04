# PAN Validation Audit

**Date:** 2026-11-23  
**Scope:** Read-only investigation + isolated (`data-e2e` / in-memory) verification  
**Application:** IT/GST Management Application  
**Constraint:** No business-logic changes, no live `data/` writes, no ITD/government API calls, no commit/push/deploy

---

## 1. Executive verdict

| Question | Answer |
|----------|--------|
| Does create/update enforce Indian PAN **structure**? | **Yes** (strict regex + normalize) on API create; API update when PAN changes |
| Does the app verify PAN status with the Income Tax Department? | **No** — format/structure only; messages explicitly say so |
| Why might the Income Tax e-Filing portal say a PAN is unrecognised? | Portal checks **allotment / real registry**. This app never calls ITD. A structurally valid PAN (or a typo that still matches the pattern) can still be unknown to the portal. Synthetic/demo PANs will always fail on the real portal. |
| GST company forms | **No PAN field** — GST uses Company Name + User ID (and optional phone/ref/remark). `FIELD_LIMITS.gstin` exists but is unused in UI/API forms inspected. |

---

## 2. Files inspected

### Core validation
- `src/utils/fieldValidation.ts` — `PAN_REGEX`, `normalizePanInput`, `isValidPanFormat`, `validatePanValue`, `FIELD_LIMITS.pan = 10`
- `src/utils/ledgerUtils.ts` — `normalizePan()` delegates to `normalizePanInput`
- `server.ts` — `POST /api/clients`, `PUT /api/clients/:id`, import merge path, `GET /api/clients/pan-validation-report`

### UI (IT)
- `src/components/ClientModal.tsx` — Add/Edit Client modal
- `src/components/ClientEditDrawer.tsx` — Edit drawer
- `src/components/SimpleClientTable.tsx` / `ContinuousSheetTable.tsx` — display + copy PAN
- `src/components/ClientSummaryView.tsx` — summary search/display
- `src/components/FilingQuickModal.tsx` — displays PAN (read-only)
- `src/App.tsx` — search/filter includes `c.pan.toLowerCase()`

### UI (GST)
- `src/components/GstCompanyModal.tsx`, `GstCompanyEditDrawer.tsx`, GST tables — **no PAN**

### Import / export
- `src/utils/excelImport.ts` — looser `PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/`; non-standard PANs **imported with warning**
- `src/utils/excelExport.ts` — local `isValidPan` uses the **same loose** pattern (data-quality sheet only)
- `src/utils/csvExport.ts` — exports stored `client.pan`; Password column blank
- `src/utils/csvHelpers.ts` — escaping only
- Server Excel/CSV import apply path — uses **strict** `isValidPanFormat` and **skips** invalid PAN rows

### Tests / helpers / demos
- `tests/unit/fieldValidation.test.ts`, `ledgerUtils.test.ts`, `csvHelpers.test.ts`
- `e2e/clients-pan.spec.ts`, `clients-validation.spec.ts`, `security-data.spec.ts`, `export.spec.ts`, `filters-client.spec.ts`, `clients-search.spec.ts`
- `e2e/helpers/ids.ts` — `syntheticPan()` structure-valid only
- `scripts/pan-validation-demo.mjs` — in-memory matrix (this audit)
- `scripts/pan-api-isolated-demo.mjs` — API against `data-e2e` only (this audit)

---

## 3. Exact validation rules

### Authoritative structure (create API + changed PAN on update)

```text
PAN_REGEX = /^[A-Z]{3}[ABCFGHLJPT][A-Z][0-9]{4}[A-Z]$/
```

| Position | Rule |
|----------|------|
| 1–3 | Letters A–Z |
| 4 | Entity type **only** one of `A B C F G H L J P T` |
| 5 | Letter A–Z |
| 6–9 | Digits 0–9 |
| 10 | Letter A–Z |

### Normalization (`normalizePanInput` / UI `normalizePan`)

1. `trim()`
2. `toUpperCase()`
3. Strip non-alphanumeric (`[^A-Z0-9]`)
4. Slice to **10** characters (`FIELD_LIMITS.pan`)

### `validatePanValue(raw, { required })`

- Empty after normalize → error `PAN is required.` if required; else `{ ok, pan: '' }`
- Length ≠ 10 → error citing exact length (example in message: `ABCPE1234F`)
- Fails `PAN_REGEX` → invalid format error; text states **this does not verify with the Income Tax Department**
- Success → `{ ok: true, pan }` normalized

### Frontend (ClientModal / ClientEditDrawer)

- Live input: `onChange` → `normalizePan(...)` + `maxLength={10}`
- Submit: requires non-empty name/PAN/password (password may be kept if already stored)
- Format check: `isValidPanFormat(cleanPan)` **only when PAN changed** (grandfather path mirrors server)
- Does **not** call `validatePanValue` (so length-specific vs format-specific messaging differs slightly from API)

### Backend create (`POST /api/clients`)

- `validatePanValue(..., { required: true })`
- Duplicate: case-insensitive `c.pan.toUpperCase() === panRes.pan` → **409**

### Backend update (`PUT /api/clients/:id`)

- If normalized incoming equals normalized existing → **grandfather**: keep existing PAN (trim + upper only; no re-run of entity-type regex)
- If changed → full `validatePanValue`
- Duplicate check excludes self → **409**

### Excel client-side parse (`excelImport.ts`)

- Looser: any 5 letters + 4 digits + 1 letter
- Invalid under loose regex: **still imported** with message `Non-standard PAN format — imported anyway`

### Server import apply

- Missing / failing **strict** `isValidPanFormat` → row skipped; existing ledger rows not deleted
- Reported in `invalidPanRows`

### Display / search / export

- Display: stored uppercase PAN string (as saved)
- Search: substring match on lowercased PAN (and name/phone/ref/remark)
- CSV/Excel export: writes stored PAN; portal password not exported in CSV password column

### Government verification

**Not supported.** No NSDL/UTIITSL/ITD API, no checksum digit algorithm beyond shape, no status (operative/inoperative) lookup.

---

## 4. Test cases and results

### 4.1 In-memory demo — `node scripts/pan-validation-demo.mjs`

| Case | Input (synthetic) | Result |
|------|-------------------|--------|
| Valid format | `ZZAPA0001Q` | Pass — accepted |
| Lowercase + spaces | ` zzapa0001q ` | Pass — `ZZAPA0001Q` |
| Overlong stripped | `ABCPE1234FEXTRA` | Pass — capped to `ABCPE1234F` |
| Empty required | `""` | Pass — rejected |
| Spaces only | `"   "` | Pass — rejected |
| Invalid length | `ABCPE123` | Pass — rejected |
| Invalid 4th char `D` | `ABCDE1234F` | Pass — rejected |
| Digit in letter slot | `ABC1E1234F` | Pass — rejected |
| Optional empty | `""` required:false | Pass — `pan: ''` |
| Duplicate key simulation | same PAN after normalize | Pass |
| CSV export shape | synthetic row | Pass — PAN present, password blank, commas escaped |

**Summary:** 9/9 validation cases + export/duplicate checks passed.

### 4.2 Isolated API demo — `node scripts/pan-api-isolated-demo.mjs` (`DATA_DIR=data-e2e`)

| Case | Result |
|------|--------|
| Reject `ABCDE1234F` (entity D) | Pass — 400 |
| Reject empty PAN | Pass — 400 |
| Reject short PAN | Pass — 400 |
| Create with lowercase PAN | Pass — 201, stored uppercase |
| Duplicate (spaces + lower) | Pass — 409 |
| Edit keep PAN + rename | Pass — 200 |
| Ledger find by PAN | Pass |
| CSV export contains PAN, not portal password | Pass |
| `GET /api/clients/pan-validation-report` | Pass |
| Live `data/ledger.json` untouched | Pass |

**Summary:** 10/10 passed. Synthetic PAN used: `ZZAPA4137Z` (not a real allotted PAN).

### 4.3 Automated unit tests

```text
npm run test:unit -- tests/unit/fieldValidation.test.ts tests/unit/ledgerUtils.test.ts tests/unit/csvHelpers.test.ts
→ 3 files, 34 tests passed
```

### 4.4 Playwright E2E (relevant specs)

Attempted: `clients-pan`, `clients-validation`, `security-data`, `export`, `filters-client`, `clients-search`.

**Result:** All failed to launch — Chromium binary missing in this environment (`npx playwright install` required).  
**Not a PAN logic failure.** Specs already encode: valid synthetic accept, invalid format reject, missing PAN, duplicate, search by PAN, CSV export with blank password.

---

## 5. Defects / inconsistencies found

| ID | Severity | Finding |
|----|----------|---------|
| D1 | **Medium (UX)** | Add Client placeholder and several error examples use **`ABCDE1234F`**, but 4th character **`D` is invalid** under the authoritative regex. Users may copy the example and get a validation error. Backend length-error example correctly uses `ABCPE1234F`. |
| D2 | **Medium (import vs API)** | `excelImport.ts` / `excelExport.ts` use **looser** `/^[A-Z]{5}[0-9]{4}[A-Z]$/` (any 5th-letter class). Client-side import can accept PANs that **API create would reject**; server apply then skips strict-invalid rows. Operators may see “imported anyway” warnings then silent skip on apply. |
| D3 | **Low** | Frontend validate path uses `isValidPanFormat` only (not `validatePanValue`), so short PANs get a generic “Invalid PAN format (e.g. ABCDE1234F)” rather than the API’s length-specific message — and the example in that string is itself invalid (ties to D1). |
| D4 | **Info (by design)** | Historical invalid PANs are **grandfathered** on edit if unchanged. Report endpoint lists them without mutating data. |
| D5 | **Info** | No PAN check-digit / ITD status validation — expected; explain portal “unrecognised” cases. |
| D6 | **Info** | GST has no PAN field; Income Tax e-Filing portal login uses IT PAN, not GST User ID — do not confuse the two systems. |

No evidence (in this audit) that create path stores lowercase or untrimmed PANs when going through normal UI/API normalization.

---

## 6. Government / portal “PAN unrecognised” analysis

**This application does not verify PAN with the Income Tax Department.**

Likely reasons a portal rejects a PAN that “looks fine” in this app:

1. **Structure-valid but never allotted** (including all synthetic/`ZZAPA…` test PANs).
2. **Typo** that still matches the regex (wrong letter/digit that remains structurally legal).
3. **Wrong entity type letter** that happens to be in `[ABCFGHLJPT]` but does not match the person/entity.
4. **Historical grandfathered** invalid PAN still shown in the ledger — would fail both app re-validation (if edited) and the portal.
5. **User confusion with GST User ID** — GST module does not store PAN.

The app’s own error copy already states structure checks are not ITD verification.

---

## 7. Recommended fixes (await approval — not implemented)

1. **Replace placeholder / error examples** `ABCDE1234F` → a structure-valid example such as `ABCPE1234F` (still clearly labelled as format example, not a real PAN) in `ClientModal`, `ClientEditDrawer`, and any matching e2e placeholders.
2. **Align Excel import quality regex** with `isValidPanFormat` / `PAN_REGEX`, or clearly separate “loose parse warning” vs “will be rejected on server apply”.
3. **Optional:** Frontend submit should call `validatePanValue` for message parity with the API.
4. **Optional:** Surface `GET /api/clients/pan-validation-report` in Import/Export UI so operators can find grandfathered invalid PANs.
5. **Do not** add unofficial scrapers or third-party “PAN verify” services without an approved official integration and legal review.
6. After `npx playwright install`, re-run `e2e/clients-pan.spec.ts` and export/search specs on `data-e2e`.

---

## 8. What was not changed

- No application business logic updates (UI/server validation left as-is)
- No edits to live `data/ledger.json`, `data/auth.json`, encryption keys, or Sonar settings
- No real PAN numbers used in fixtures (only synthetic `ZZAPA…` / documented invalid shapes)
- No external government calls
- No commit / push / deploy

**Audit artifacts added (non-production logic):**
- `PAN_VALIDATION_AUDIT.md` (this file)
- `scripts/pan-validation-demo.mjs`
- `scripts/pan-api-isolated-demo.mjs`

---

## 9. Stop point

Investigation and reporting complete. **Await explicit approval** before changing application code to address D1–D3 or other recommendations.
