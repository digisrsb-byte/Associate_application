# Stage 7A — IT Balance Trust Remediation Report

**Date:** 2026-11-20  
**Scope:** Fix IT `sanitizeFiling` so the server always computes `balance`; never trusts client-supplied values  
**Environment:** `DATA_DIR=data-e2e`, `E2E_ISOLATION=1`  
**Commits / push / deploy:** None  
**GST / UI / unrelated logic:** Unchanged  

---

## 1. Root cause

`sanitizeFiling` in `server.ts` treated a finite client-supplied `balance` as authoritative:

```ts
// BEFORE (vulnerable)
const balance =
  typeof input.balance === 'number' && Number.isFinite(input.balance)
    ? Math.max(0, input.balance)
    : Math.max(0, fees - received);
```

An API client could POST inconsistent values (e.g. `fees=1000`, `received=0`, `balance=9999` or `balance=1`) and the server would persist the forged outstanding amount. GST already avoided this by always recomputing `total = fees + interest + tax`.

---

## 2. Proposed change (recorded before edit)

| Item | Decision |
|------|----------|
| Formula | `balance = max(0, fees - received)` after non-negative clamp of `fees` / `received` |
| Client `balance` | **Ignore** (not reject) — same pattern as GST ignoring bogus `total`; preserves API shape |
| Paths | All IT create/update already call `sanitizeFiling` — single function fix |
| GST | No change |
| UI | No change (already uses `computeBalance`) |
| Live data | No migration; only new writes get corrected balances |

### API paths covered (all via `sanitizeFiling`)

1. `POST /api/clients` — optional `filings` on create  
2. `POST /api/clients/:id/filings` — create/update IT filing  
3. `POST /api/import/it` — import create/update filings  

---

## 3. Exact calculation enforced

```ts
const fees = Math.max(0, Number(input.fees) || 0);
const received = Math.max(0, Number(input.received) || 0);
const balance = Math.max(0, fees - received);
```

| Case | Result |
|------|--------|
| Normal | `fees - received` when positive |
| Overpayment | `0` (never negative) |
| Zero | `0` |
| Client low/high `balance` | Ignored; server value wins |

---

## 4. Files changed

| File | Change |
|------|--------|
| `server.ts` | `sanitizeFiling`: always recompute `balance`; ignore `input.balance` |
| `e2e/finance-it-balance-trust.spec.ts` | **New** Stage 7A trust/recalc tests |
| `e2e/finance-it.spec.ts` | Stage 3 Q assertion updated: forged `9999` → expect `expectItBalance(1000, 0)` |
| `STAGE7A_IT_BALANCE_REMEDIATION_REPORT.md` | This report |

---

## 5. Tests added and results

### Stage 7A (`e2e/finance-it-balance-trust.spec.ts`) — 3 tests

| Requirement | Covered | Result |
|-------------|---------|--------|
| 1. Artificially low balance ignored | Yes | PASS |
| 2. Artificially high balance ignored | Yes | PASS |
| 3. Server calculates correct balance | Yes | PASS |
| 4. Updating fees recalculates | Yes | PASS |
| 5. Updating received recalculates | Yes | PASS |
| 6. Zero and overpayment → 0 | Yes | PASS |
| 7. Existing record shape / unrelated fields compatible | Yes | PASS |

### Regression (Stage 3 IT + GST)

| Suite | Passed | Failed |
|-------|--------|--------|
| Stage 7A balance trust | 3 | 0 |
| Stage 3 IT (`finance-it.spec.ts`) | 4 | 0 |
| Stage 3 GST (`finance-gst.spec.ts`) | 3 | 0 |
| **Total this run** | **10** | **0** |

```bash
npx playwright test e2e/finance-it-balance-trust.spec.ts e2e/finance-it.spec.ts e2e/finance-gst.spec.ts
```

Runtime: ~48.1s.

---

## 6. Live-data isolation evidence

| Check | Result |
|-------|--------|
| Tests ran against Playwright webServer with `DATA_DIR=data-e2e` | Yes |
| Live `data/ledger.json` / `data/auth.json` not modified by remediation | Hash-verified |
| No live migration / rewrite of existing production filings | Confirmed |

| File | SHA-256 (unchanged) |
|------|---------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

---

## 7. Remaining risks

1. **Pre-existing inconsistent IT balances on disk** (if any) are **not** auto-rewritten until that filing is saved again through an API path that calls `sanitizeFiling`. No live migration was run (by design).  
2. **Read-side UI aggregators** (`computeClientTotals`, table helpers) still prefer a stored finite `balance` when displaying already-loaded records. New/updated writes are correct; stale forged values would only appear until re-saved.  
3. **Priority 2+ remediations** (login rate limit, plaintext backups, etc.) are intentionally untouched.  
4. Import with `onConflict: 'skip'` leaves an existing filing unchanged — including any historically bad balance — until a future overwrite.

---

## 8. Stop point

**Stage 7A complete.** Awaiting approval before any further remediation (Priority 2+).
