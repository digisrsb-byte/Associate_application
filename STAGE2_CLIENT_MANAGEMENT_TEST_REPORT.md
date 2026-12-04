# Stage 2 — Client Management E2E Test Report

**Date:** 2026-11-20  
**Scope:** Playwright client management (create / edit / PAN / search / validation / delete) on `data-e2e/` only  
**Commits / push:** None  
**UI / business logic / security:** Unchanged  

---

## 1. Result summary

| Metric | Count |
|--------|-------|
| **Passed** | **16** |
| **Failed** | **0** |
| Skipped | 0 |

Command:

```bash
npm run test:e2e -- --grep "Stage 2"
```

Runtime: ~1.3 minutes (final green run).

---

## 2. Test files added

| File | Coverage |
|------|----------|
| `e2e/clients-create.spec.ts` | 2A IT + GST create; UI + `/api/ledger` field checks |
| `e2e/clients-edit.spec.ts` | 2B edit name/phone/remark; persist after reload |
| `e2e/clients-pan.spec.ts` | 2C valid / invalid / missing / duplicate PAN |
| `e2e/clients-search.spec.ts` | 2D name+PAN search, empty state, IT≠GST isolation |
| `e2e/clients-validation.spec.ts` | 2E required/whitespace, phone, length cap, no email, password |
| `e2e/clients-delete.spec.ts` | 2F confirm → cancel → delete dummy IT client |
| `e2e/helpers/ids.ts` | Synthetic PAN/name/phone generators |
| `e2e/helpers/nav.ts` | IT/GST All Data navigation (idempotent) |
| `e2e/helpers/clients.ts` | Create/edit/delete helpers + ledger fetch |

---

## 3. Passed cases (by area)

### A. Creation
- Dummy IT client created; name/PAN/phone/ref/remark match ledger JSON.
- Dummy GST company created; company/userId/phone/ref/remark match ledger JSON.

### B. Editing
- Name, phone, remark updated via Edit Details drawer.
- Values verified in UI and `/api/ledger` after page reload.

### C. PAN
- Valid synthetic structure accepted (`ZZAPA####L`, entity type `P`).
- Invalid structure (`ABCDD1234F`) shows Invalid PAN message.
- Missing PAN blocked by HTML `required`.
- Duplicate PAN returns “already exists” and does not create a second row.

### D. Search
- Filter by name and by PAN.
- No-match shows “No client records yet”.
- Searching GST name on IT list / IT PAN on GST list does not mix categories.

### E. Form validation
- Whitespace-only name rejected.
- Invalid phone characters rejected.
- Too-few digits rejected (8–15 rule).
- Name `maxLength` capped at 120.
- **Email:** no email field on IT/GST client forms (asserted N/A).
- Missing portal password blocked.

### F. Delete
- Existing behaviour is **hard delete** (no deactivate).
- Confirmation “Delete this client?”; Cancel keeps record; Delete removes only the targeted dummy row.
- Sibling dummy client retained; ledger API confirms.

---

## 4. Failed tests

**Final run: none.**

Earlier failures (fixed in helpers, not product bugs):

| Issue | Cause | Fix |
|-------|-------|-----|
| Edit/Delete timeout on `ALL DATA` | Re-clicking sidebar **IT** toggled the section closed | `goItAllData` no-ops when search already visible; re-open if needed |
| Edit could not `getByLabel('Name')` | Drawer labels lack `htmlFor` association | Fill `#it-client-edit-form` inputs by index |

---

## 5. Screenshots / traces

Config unchanged from Stage 1:

- Failures → `test-results/**/test-failed-*.png` + `trace.zip`
- HTML report → `playwright-report/` (`npm run test:e2e:report`)

Final green run produced no new failure artifacts.

---

## 6. Bugs discovered in application

**None** that block Stage 2. Observations (not defects introduced by tests):

1. Client create/edit forms have **no email field** — email validation N/A for this workflow.
2. Row action control `title="Company actions"` is shared for IT clients (cosmetic naming).
3. Delete is permanent hard-delete with in-menu confirmation (by design).

---

## 7. Live data isolation evidence

| Check | Result |
|-------|--------|
| `e2e:assert-isolation` before suite | PASS (`DATA_DIR` → `data-e2e`, not live `data/`) |
| Synthetic only | Names `E2E …`, PANs `ZZAPA…`, emails `@example.test` |
| Live SHA-256 before suite | ledger `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` · auth `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |
| Live SHA-256 after suite | **Identical** |

---

## 8. Stop point

**Stage 2 complete.** Do not start financial / payment / outstanding calculation E2E until separately approved.
