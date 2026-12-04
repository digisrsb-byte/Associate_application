# TaxLedger — Automated Test Report

**Date:** 20 Nov 2026  
**Tester:** Auto QA suite (`scripts/run-qa-suite.mjs`)  
**App:** http://127.0.0.1:3000  
**Raw JSON:** `TEST_RESULTS.json`  
**Pre-test backup:** `data/ledger.pre-auto-test-backup.json`

## Verdict

| Area | Result |
|------|--------|
| Smoke / boot | **PASS** |
| IT CRUD + filings + balance math | **PASS** |
| GST CRUD + month filings + totals | **PASS** |
| IT import + backup | **PASS** |
| GST import | **PASS** (retry; see reliability note) |
| Ledger balance consistency (all rows) | **PASS** (`itBalOk`, `gstTotalOk`) |
| Security for public / office LAN | **NO-GO** |
| Security for single-PC localhost | **GO with accepted risks** |

**Overall for local office use on this PC only:** Ready, with security risks accepted.  
**Do not** expose port 3000 on Wi‑Fi / internet without login + hardening.

---

## Score (latest full run + GST retry)

| Status | Count |
|--------|-------|
| PASS | 41 (+ GST import on retry) |
| FAIL | 0 functional (1 intermittent file-lock during first GST import) |
| WARN | 5 (security / reliability) |

---

## What was tested

### Smoke
- App HTML loads (200)
- `/api/health` → ok
- `/api/ledger` returns clients, years, GST data

### IT
- Reject empty name/PAN/password
- Create client (PAN auto-uppercased)
- Edit + persist after re-fetch
- Add year, add/edit/delete filing
- Balance = fees − received (10000−4000→6000; after edit 10000−7000→3000)
- Zero fees/received OK
- Delete client

### GST
- Reject empty company fields
- Create / edit company
- Add month, add/edit/delete filing
- total = fees + interest + tax (650, then 900)
- Delete company

### Import / backup
- Bad IT payload rejected
- Empty IT import accepted
- IT merge import creates + updates; writes `data/backups/ledger-*.json`
- Duplicate PAN updates existing client
- GST import works (`companies` array); creates backup

### Data integrity (live ledger after cleanup)
| Metric | Value |
|--------|-------|
| IT clients | 5 |
| GST companies | 4 |
| IT fees / received / balance | 302700 / 241200 / 61500 |
| All IT balances match fees−received | Yes |
| All GST totals match fees+interest+tax | Yes |

### Security (findings — intentional risk confirmations)
| ID | Finding | Severity |
|----|---------|----------|
| SEC1 | `GET /api/ledger` has **no auth** and returns **passwords** | Blocker for network use |
| SEC2 | Anyone can `POST /api/clients` | Blocker for network use |
| SEC3 | Anyone can `DELETE /api/clients/:id` | Blocker for network use |
| SEC4 | Server listens on `0.0.0.0:3000` (LAN-reachable if firewall allows) | Major |
| SEC6 | Passwords stored **plaintext** in `data/ledger.json` | Major |
| SEC7 | Backups also store plaintext passwords | Major |
| SEC11 | 100,000-char name accepted on create (no length cap) | Minor |
| SEC9 | `<script>` stored in remark; React text rendering escapes (no `dangerouslySetInnerHTML` found) | OK if UI stays text-only |
| SEC12 | Known demo seed passwords not present (many are `NOT SET`) | Info |
| SEC14 | **NO-GO** for shared LAN / VPS without auth | Decision |

### Reliability note (Windows / OneDrive)
During one GST import, save failed with:

`EPERM: rename ledger.json.tmp → ledger.json`

Retry succeeded. This is a real risk when the project lives under **OneDrive**. Prefer a non-synced folder for production data, or close OneDrive sync on `data/` during heavy import.

---

## UI-only items (not click-tested in browser)

These need a quick human glance (5–10 min) while the app is open:

- [ ] Sidebar IT/GST tab labels and Simple/Sheet toggle
- [ ] Search box filters lists
- [ ] Mobile menu at ~375px width
- [ ] Toast banners after save
- [ ] Password show/hide + copy buttons
- [ ] Data Transfer modal Excel download opens in Excel
- [ ] Dashboard cards “look right” vs known clients

API + math underneath those screens already passed.

---

## Leftovers from testing

Harmless test years/months may remain in the ledger lists:

- `AY 2098-99`, `AY 2099-00`
- `Dec 2099`

Test clients/companies were deleted.  
Restore full pre-test data anytime from:

`data/ledger.pre-auto-test-backup.json` → copy over `data/ledger.json` and restart server.

---

## How to re-run anytime

```bash
cd Associate_application
npm run dev
# other terminal:
node scripts/run-qa-suite.mjs
```

---

## Recommended next fixes (priority)

1. Bind server to `127.0.0.1` only (or add login) before any LAN use  
2. Stop storing portal passwords in plaintext (or encrypt at rest)  
3. Cap string lengths on create/update (name, remark, password)  
4. Keep `data/` outside OneDrive or exclude from sync to avoid EPERM  
5. Optional: remove leftover QA years/months from the year/month lists  

---

## Sign-off suggestion

| Use case | Recommendation |
|----------|----------------|
| You alone on this PC | **OK to use** |
| Other PCs on office Wi‑Fi | **Not OK** until auth + bind localhost/firewall |
| Internet / VPS | **Not OK** |
