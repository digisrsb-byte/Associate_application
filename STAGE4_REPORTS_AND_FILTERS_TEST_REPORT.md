# Stage 4 — Reports, Filters & Export E2E Report

**Date:** 2026-11-20  
**Scope:** Client/year/month filters, dashboard totals, CSV/Excel export on `data-e2e/` only  
**Commits / push:** None  
**UI / formulas:** Unchanged  

---

## 1. Result summary

| Metric | Count |
|--------|-------|
| **Passed** | **7** |
| **Failed** | **0** |

```bash
npm run test:e2e -- --grep "Stage 4"
```

Runtime: ~1.8 minutes (final green run).

---

## 2. Test files

| File | Area |
|------|------|
| `e2e/filters-client.spec.ts` | 4A PAN search + View History isolation |
| `e2e/filters-year.spec.ts` | 4B AY 2019-20 … 2026-27 |
| `e2e/filters-month.spec.ts` | 4C GST months Apr 2026–Mar 2027 |
| `e2e/reports-dashboard.spec.ts` | 4D independent totals vs ledger/UI |
| `e2e/export.spec.ts` | 4E CSV + Excel; PDF N/A |
| `e2e/helpers/reportsExpected.ts` | Independent summary expectations |
| `e2e/helpers/filters.ts` | Year/month/history navigation helpers |

---

## 3. Filter accuracy

### A. Client-specific
- PAN search shows only matching client; switching PAN clears the previous match.
- **View History** drawer shows only the selected client’s name/filings; switching clients updates the drawer.
- There is no separate “client picker” control beyond search / history — tested existing supported UX only.

### B. Financial years
All eight AYs exercised via year listbox:

`AY 2019-20` … `AY 2026-27`

For each filter, expanded filings show that year’s label and unique fees amount. **All years** shows every AY row.

### C. Monthly (GST)
- Apr: two companies billed (independent sum verified).
- May: single-company filing.
- Jun: empty (`totalBilled = 0`).
- Jul: expanded row shows ₹777.
- Aug–Mar: selectable; independent empty totals = 0.
- **All months** control works.

---

## 4. Financial total verification (independent)

`e2e/helpers/reportsExpected.ts` reimplements year/client/GST month aggregates **without** importing `summaryUtils`.

Verified against `/api/ledger` + UI:

| Check | Result |
|-------|--------|
| IT total billed / received / outstanding | Match independent sums |
| AY 2026-27 year row (2 entries, ₹7000 billed) | Pass |
| Client-specific IT totals on All Data row | Pass |
| Client Summary lists synthetic name/PAN | Pass |
| GST outstanding = Σ month totals − `totalReceived` | Pass |

---

## 5. Export verification

| Export | Supported? | Verification |
|--------|------------|--------------|
| CSV (`Export CSV` → `all-data.csv`) | Yes | Parsed download: name, PAN, AY, fees/received/outstanding correct; **Password column empty** |
| Excel (`Import / Export` → Download `.xlsx`) | Yes | Parsed with ExcelJS: **All Data** sheet has **no Password column**; row contains name/PAN/AY; no portal password string |
| PDF | **No** | No PDF control/copy in UI — documented N/A (not invented) |

Sensitive value checks: export text/xlsx must not contain `E2ePortal@Test99` / E2E admin password material.

---

## 6. Bugs discovered (Stage 4)

None blocking Stage 4 filters/exports.

### Carried unresolved production blocker (Stage 3 — do not ignore)

**IT `sanitizeFiling` trusts a finite client-supplied `balance`**, so API can persist `fees`/`received` inconsistent with `balance` (e.g. fees=1000, received=0, balance=9999). GST `total` is always recomputed.  
**Status: open production integrity issue — not fixed in Stage 4 (per instruction).**

---

## 7. Screenshots / traces

- Failure artifacts only on failure (`test-results/`, `trace: retain-on-failure`).
- Final green run: no new failures.
- Intermediate fixes: history Close strict-mode; GST Jul amount requires row expand.

---

## 8. Live ledger/auth hash verification

| File | SHA-256 (unchanged) |
|------|---------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

Isolation: `DATA_DIR=data-e2e`, `E2E_ISOLATION=1` before suite.

---

## 9. Stop point

**Stage 4 complete.** Awaiting approval before further stages.
