# PAN Validation Fix Report (D1–D3)

**Date:** 2026-11-23  
**Source:** `PAN_VALIDATION_AUDIT.md` approved fixes  
**Constraint:** No live `data/` changes, no ITD/government APIs, no commit/push/deploy

---

## Summary

| Fix | Status |
|-----|--------|
| **D1** Placeholder / example PAN → `ABCPK1234D` | Done |
| **D2** Excel import uses same normalize + validate as API | Done (invalid rows skipped) |
| **D3** Frontend uses `validatePanValue` (shared errors with API) | Done |

Government-verification claims unchanged: structure checks only; messages still state no Income Tax Department verification.

---

## Changed files

### Application
- `src/utils/fieldValidation.ts` — `PAN_FORMAT_EXAMPLE = 'ABCPK1234D'`; shared length/format error text
- `src/components/ClientModal.tsx` — placeholder + `validatePanValue` on submit; title notes demo example
- `src/components/ClientEditDrawer.tsx` — same validation path + placeholder/title
- `src/utils/excelImport.ts` — removed loose `PAN_RE`; uses `validatePanValue`; **skips** invalid PAN rows (All Data + Client Summary)
- `src/utils/excelExport.ts` — data-quality `isValidPan` aligned to `isValidPanFormat`/`normalizePanInput`; sample template PAN → `PAN_FORMAT_EXAMPLE`

### Tests / E2E helpers / demos
- `tests/unit/fieldValidation.test.ts` — example + shared error assertions
- `tests/unit/excelImportPan.test.ts` — **new** contract tests for import/API PAN rules
- `tests/unit/csvHelpers.test.ts`, `tests/unit/ledgerUtils.test.ts` — example PAN updates
- `e2e/helpers/clients.ts`, `e2e/helpers/finance.ts`
- `e2e/clients-pan.spec.ts`, `e2e/clients-validation.spec.ts`
- `scripts/pan-api-isolated-demo.mjs`, `scripts/pan-validation-demo.mjs` (comment / assertion tweaks)

### Report
- `PAN_VALIDATION_FIX_REPORT.md` (this file)

**Not modified:** live `data/`, `auth.json`, encryption keys, Sonar config, financial calculations, GST forms (no PAN field).

---

## Behaviour notes

### D1
- Canonical example: `PAN_FORMAT_EXAMPLE` (`ABCPK1234D`) — syntactically valid under `PAN_REGEX`.
- Documented in code as **demo / format-example only**, not real or government-verified.
- UI `title` on PAN inputs reinforces the same.

### D2
- Excel import previously warned “Non-standard PAN — imported anyway” with loose `/^[A-Z]{5}[0-9]{4}[A-Z]$/`.
- Now: `validatePanValue` (trim, uppercase, strip junk, entity-type 4th char) — **reject / skip** with structure-only messaging.
- Unrelated import fields (amounts, years, phones, etc.) unchanged.

### D3
- Add/Edit Client UI calls `validatePanValue` when PAN changed (same required rules as `POST /api/clients`).
- Unchanged PAN on edit still grandfathered (matches server).
- Empty optional path remains `{ required: false }` → `{ ok: true, pan: '' }` for callers that need it; client create/edit keep `required: true`.

---

## Verification

| Command | Result |
|---------|--------|
| `npm run lint` | **Pre-existing fail only:** `e2e/security-login-ratelimit.spec.ts` `last429` possibly null (unchanged by this work) |
| `npm run test:coverage` | **Pass** — 5 files, **42** tests |
| `npm run build` | **Pass** |
| `node scripts/pan-validation-demo.mjs` | **Pass** — 9/9 |
| `node scripts/pan-api-isolated-demo.mjs` | **Pass** — 10/10; live data untouched; API errors include `ABCPK1234D` |
| Playwright E2E | **Not re-run** — Chromium still missing in this environment (`npx playwright install`) |

---

## Remaining limitations

1. **No ITD / government PAN verification** — intentional; portal “unrecognised” can still occur for structure-valid but unallotted PANs.
2. **Historical invalid PANs** may remain in live ledgers until edited (grandfather on unchanged edit; `GET /api/clients/pan-validation-report` still available).
3. **Excel import skip** is stricter than the old “import anyway” path — operators may see more skipped rows for entity-type `D` and other malformed PANs (desired for D2).
4. Playwright UI specs updated for the new placeholder but need browser install to execute here.

---

## Stop

Implementation and verification complete. No commit, push, or deploy performed.
