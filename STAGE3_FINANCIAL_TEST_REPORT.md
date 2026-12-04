# Stage 3 — Financial Calculations E2E Report

**Date:** 2026-11-20  
**Scope:** IT/GST financial records, payments, outstanding — Playwright on `data-e2e/` only  
**Commits / push:** None  
**Formulas / UI:** Unchanged  

---

## 1. Result summary

| Metric | Count |
|--------|-------|
| **Passed** | **7** |
| **Failed** | **0** |

```bash
npx playwright test e2e/finance-it.spec.ts e2e/finance-gst.spec.ts
# or: npm run test:e2e -- --grep "Stage 3"
```

---

## 2. Derived business rules (from implementation — not invented)

### 2.1 IT filings (`FilingRecord`)

| Concept in request | Actual field / behaviour |
|--------------------|---------------------------|
| Financial record | Per-assessment-year filing on IT client |
| “Tax payable” | **Not present.** IT billed amount is **`fees`** (associate fees) |
| “Interest payable” | **Not present** on IT |
| “Registration charges” | **Not present** anywhere in schema/UI |
| Total payable (IT) | Effectively **`fees`** for that year |
| Payment | Single cumulative **`received`** |
| Outstanding | **`balance = max(0, fees − received)`** after non-negative clamp |
| Payment history | **No history array.** Only `paymentType` + `paymentReceiveDate` on the filing |
| Multiple payments | Only by **overwriting** `received` with a new cumulative total |

Sources: `sanitizeFiling` in `server.ts`; `computeBalance` / UI `FilingQuickModal` / `ClientModal`.

### 2.2 GST monthly filings (`GstMonthlyFiling`)

| Concept | Actual behaviour |
|---------|------------------|
| Fees | `fees` |
| Interest payable | `interest` |
| Tax payable | `tax` |
| Registration | **Not present** |
| Total payable | **`total = fees + interest + tax`** (server always recomputes; ignores bogus client `total`) |
| Payment | Company-level cumulative **`totalReceived`** (not per-month) |
| Outstanding | **`max(0, Σ month totals − totalReceived)`** |

Sources: `sanitizeGstFiling`; `computeGstFilingTotal` / `computeGstClientTotals`.

### 2.3 Clamping / display

- Inputs: `Math.max(0, Number(x) \|\| 0)` — negatives and NaN become **0** (accepted, not 4xx-rejected).
- Display (`formatPlainNumber`): `en-IN` with **`maximumFractionDigits: 0`** (integer rounding for UI).
- Storage may retain fractional values from `type="number"`.

---

## 3. Independent expected helpers

`e2e/helpers/financeExpected.ts` reimplements the rules above **without** importing app `ledgerUtils`. Tests compare:

- Saved JSON via `/api/ledger`
- Displayed amounts via `expectDisplayAmount`
- Live modal balance before save

---

## 4. Scenarios covered

| ID | Scenario | Mapping / result |
|----|----------|------------------|
| A | Create financial record | IT filing create (UI) / GST month create |
| B | Tax payable | GST `tax` |
| C | Interest payable | GST `interest` |
| D | Registration charges | **N/A — field absent** (asserted `registration` undefined) |
| E | Total payable | GST `fees+interest+tax`; IT `fees` |
| F | Full payment | IT `received = fees`; GST `totalReceived = billed` |
| G | Partial payment | IT/GST cumulative partial |
| H | Multiple payments | Cumulative overwrite of `received` / `totalReceived` |
| I | Outstanding | Independent `expectItBalance` / `expectGstOutstanding` |
| J | Edit + recalc | IT fees change; GST month edit (server recomputes `total`) |
| K | Payment history | IT `paymentType` + `paymentReceiveDate` only |
| L | Zero amounts | Stored 0 |
| M | Negative amounts | Clamped to 0 (not rejected) |
| N | Decimals | Stored with fraction; display rounded to 0 dp |
| O | Large amounts | e.g. 99_999_999 / 50_000_000 OK |
| P | Persist after refresh | Reload + UI/API checks |
| Q | Invalid transactions | Negatives clamped; **IT balance trust gap** (below) |

---

## 5. Rounding / precision findings

1. UI amounts use **0 decimal places** (`en-IN`). Example: stored `90.2` displays as rounded integer.
2. GST modal total label uses `toLocaleString('en-IN')` (default fraction digits) while table uses `formatPlainNumber` (0 dp) — minor display inconsistency, not changed.
3. Floating values compared with `toBeCloseTo` where needed.

---

## 6. Bugs / integrity findings

| Finding | Severity | Notes |
|---------|----------|-------|
| IT `sanitizeFiling` **trusts client-supplied `balance`** when finite | Medium | Sending `fees=1000, received=0, balance=9999` stores **9999**. UI always sends consistent balance; API clients can desync. GST `total` is always recomputed (safer). |
| Negatives not rejected | Low / by design? | Clamped to 0 with HTTP 200 — “invalid” is coerced, not blocked. |
| No payment ledger / registration charges | Spec gap | Requested behaviours do not exist as first-class features. |

---

## 7. Unclear business rules (flagged — not assumed)

1. **Is IT `fees` meant to mean “tax payable”?** Implementation treats it as associate **fees**, not tax/interest/registration splits.
2. **Should server recompute IT `balance` always** (like GST `total`), or is trusting the client intentional?
3. **GST payments are company-level only** — no per-month received; is that the intended payment model?
4. **“Multiple payments” / “payment history”** — only cumulative fields + IT payment metadata; no append-only payment list.
5. **`DATA_INTEGRITY_REPORT.md` mentions registration charge paths** historically, but current code/types have no such field.

---

## 8. Screenshots / traces

- Config: `screenshot: only-on-failure`, `trace: retain-on-failure`
- Final green run: no failure artifacts
- Intermediate failure (UI edit before reload) → `test-results/finance-it-…` (fixed by `page.reload()` after API seed)

---

## 9. Live data isolation

| File | SHA-256 (unchanged before/after Stage 3) |
|------|------------------------------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

Isolation assert: `DATA_DIR` → `data-e2e`, `E2E_ISOLATION=1`.

---

## 10. Files added

- `e2e/helpers/financeExpected.ts`
- `e2e/helpers/finance.ts`
- `e2e/finance-it.spec.ts`
- `e2e/finance-gst.spec.ts`
- `STAGE3_FINANCIAL_TEST_REPORT.md`

---

## 11. Stop point

**Stage 3 complete.** Awaiting approval before any further testing stages.
