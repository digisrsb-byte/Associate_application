# TaxLedger — Manual Test Checklist

**App URL:** http://localhost:3000  
**Start:** `npm run dev` (from `Associate_application`)  
**Data file:** `data/ledger.json`  
**Backups:** `data/backups/`

**Tester:** Auto QA suite **Date:** 20 Nov 2026 **Build / branch:** local main  

**Latest run:** See `TEST_REPORT.md` and `TEST_RESULTS.json` (41 PASS, security NO-GO for LAN).  
Re-run: `node scripts/run-qa-suite.mjs`

**How to use**

- Mark each row: ✅ Pass · ❌ Fail · ⏭ Skip · ⚠ Partial  
- Severity for fails: **B** Blocker · **M** Major · **m** Minor  
- Before Import / Delete / Security wipe tests: copy `data/ledger.json` somewhere safe  
- Log fails in the **Bug Log** at the bottom

---

## Day 1 — Smoke + Core CRUD

### 1. Smoke (app boots)

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| S1 | App opens | Open http://localhost:3000 | UI loads, no blank page | | |
| S2 | Health API | Open http://localhost:3000/api/health | `{"status":"ok"}` | | |
| S3 | Ledger API | Open http://localhost:3000/api/ledger | JSON with clients / gstClients | | |
| S4 | Dashboard | Land on Year Summary / dashboard | Cards / summary visible | | |
| S5 | IT ↔ GST | Switch main section IT and GST | Correct menus and views | | |
| S6 | IT tabs | Year Summary, All Data, Client Summary, Mobile Summary | Each opens without crash | | |
| S7 | GST tabs | All Data, Company Summary | Each opens without crash | | |
| S8 | Simple / Sheet | Toggle Simple vs Sheet on All Data | Both render | | |
| S9 | Search | Type a known client/company name | List filters | | |
| S10 | Mobile menu | Narrow browser (~375px), open menu | Sidebar / drawer works | | |

### 2. IT — Client CRUD

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| IT1 | Add client | Add Client → name, PAN, password, phone, ref → Save | Client appears in All Data | | |
| IT2 | Validation | Save with empty name / PAN / password | Error; not saved | | |
| IT3 | Edit client | Open edit drawer → change name, phone, password → Save | Values updated | | |
| IT4 | Persist refresh | Refresh browser (F5) | Edits still present | | |
| IT5 | Delete client | Delete client → confirm | Gone from all IT views | | |
| IT6 | PAN format | Enter lowercase pan | Stored / shown uppercase (or accepted) | | |

### 3. IT — Filings & years

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| IT7 | Add year | Add assessment year (e.g. AY 2027-28) | Year column / option appears | | |
| IT8 | Add filing | Quick edit / filing modal: fees, received, payment type, dates | Filing saved | | |
| IT9 | Edit filing | Change fees / received | Totals update | | |
| IT10 | Balance | fees=10000, received=4000 | Balance / outstanding = 6000 | | |
| IT11 | Zero amounts | fees=0, received=0 | Saves; no NaN | | |
| IT12 | Delete filing | Delete one year filing | Filing removed; client remains | | |
| IT13 | Payment types | Try GPay, Cash, Pending, etc. | Each saves correctly | | |

### 4. GST — Company CRUD

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| G1 | Add company | Add company: name, userId, password, phone | Appears in GST All Data | | |
| G2 | Validation | Empty required fields | Error; not saved | | |
| G3 | Edit company | Change name / password / phone | Updates after refresh | | |
| G4 | Delete company | Delete → confirm | Gone from GST views | | |
| G5 | Add month | Add GST month (e.g. May 2027) | Month available for filings | | |
| G6 | Add filing | fees, interest, tax | total / row correct | | |
| G7 | Edit filing | Change interest / tax | Totals recalculate | | |
| G8 | Delete filing | Delete one month filing | Filing gone; company remains | | |

---

## Day 2 — Summaries, quality, UI

### 5. Calculations & consistency

Pick **1 IT client** and **1 GST company** with known numbers. Compare across screens.

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| Q1 | IT Year Summary | Same client fees / received / balance | Matches All Data | | |
| Q2 | IT Client Summary | Totals for that client | Matches All Data | | |
| Q3 | IT Mobile Summary | Phone / client rows | Correct phone & links to client | | |
| Q4 | GST Company Summary | Fees, interest, tax, received, outstanding | Matches All Data | | |
| Q5 | Dashboard cards | Top / overall totals | Sum of underlying rows | | |
| Q6 | Year sort | Multiple AYs | Sorted in sensible order | | |
| Q7 | Month sort | Multiple months | Chronological order | | |
| Q8 | Special chars | Name with `' " & < >` and emoji | Saves; UI doesn’t break | | |
| Q9 | Long remark | Very long remark text | Saves; layout OK | | |
| Q10 | Empty state | Filter search with nonsense | Empty list, no crash | | |

### 6. UI / UX

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| U1 | Toast success | After add/edit/delete | Success toast | | |
| U2 | Toast error | Force error (invalid save) | Error toast / message | | |
| U3 | Modal close | Open modal → X / outside / Esc | Closes cleanly | | |
| U4 | Password reveal | Show / hide password | Toggles; copy works if present | | |
| U5 | Double click | Rapid double-click Save | One record only (or safe retry) | | |
| U6 | API down | Stop server → reload / action | Clear load/error message | | |
| U7 | Mobile layout | 375px and 768px | Usable; no clipped primary actions | | |

---

## Day 3 — Import / Export / Data Transfer

**Before this section:** copy `data/ledger.json` to e.g. `ledger.pre-import-backup.json`.

### 7. Export

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| E1 | IT Export CSV | Sidebar Export | File downloads; opens in Excel | | |
| E2 | GST Export CSV | GST section Export | File downloads; correct GST columns | | |
| E3 | Data Transfer export | Open Data Transfer → Export sheets | Workbook downloads | | |
| E4 | Export content | Spot-check 3 rows vs UI | Values match | | |
| E5 | Template download | Download import template | Template opens; headers present | | |

### 8. Import

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| I1 | Happy path IT | Export → re-import same file | Preview OK; apply; data consistent | | |
| I2 | Happy path GST | Export GST → re-import | Same | | |
| I3 | Backup created | After successful import | New file under `data/backups/` | | |
| I4 | Empty file | Import blank / empty xlsx | Clear error; ledger unchanged | | |
| I5 | Wrong sheet | Import unrelated Excel | Error / no sheets detected; no wipe | | |
| I6 | Duplicate PAN | Import client with existing PAN | Merge/update or clear message (document actual) | | |
| I7 | Partial sheets | Import with only Client Summary checked | Only intended data changes | | |
| I8 | Cancel import | Preview then close without apply | No data change | | |
| I9 | After import UI | Close modal; refresh | UI matches `ledger.json` | | |

---

## Day 4 — Security

**Assumption:** local office tool. Failures here decide if it is safe to share on LAN / internet.

### 9. Access & data exposure

| # | Test | Steps | Expected / note | Result | Sev |
|---|------|-------|-----------------|--------|-----|
| SEC1 | Unauthenticated ledger | Browser: `/api/ledger` | **Risk:** full data + passwords visible with no login | | |
| SEC2 | Create via API | `POST /api/clients` with JSON body (no UI) | **Risk:** anyone on network can create | | |
| SEC3 | Delete via API | `DELETE /api/clients/:id` | **Risk:** unauthenticated delete | | |
| SEC4 | Bind address | Note server log `0.0.0.0:3000` | Reachable on LAN if firewall allows | | |
| SEC5 | LAN check | From another device on Wi‑Fi open `http://<PC-IP>:3000` | Document if reachable | | |
| SEC6 | Plaintext passwords | Open `data/ledger.json` | Passwords readable in clear text | | |
| SEC7 | Backup secrets | Open a `data/backups/ledger-*.json` | Also contains passwords | | |
| SEC8 | Password in UI | Client / Company summary | Show/hide works; not logged to console | | |
| SEC9 | XSS name | Set client name to `<script>alert(1)</script>` | Shown as text, not executed | | |
| SEC10 | XSS remark | Same in remark field | No script execution | | |
| SEC11 | Huge payload | Very long string (~100k chars) in name via API | Rejected or handled; server stays up | | |
| SEC12 | Demo seed passwords | Fresh data / seed clients | Change/remove before real use | | |
| SEC13 | .env secrets | Check no API keys committed | `.env.local` not in git | | |
| SEC14 | Production rule | Before any public/VPS host | **Must have auth + localhost-only or HTTPS + access control** | | |

### Security decision (fill in)

| Question | Answer |
|----------|--------|
| Will this run only on one PC (localhost)? | Yes / No |
| Will staff open it over office Wi‑Fi? | Yes / No |
| Is plaintext portal password storage acceptable for your policy? | Yes / No |
| **Go / No-Go for shared network use** | **GO / NO-GO** |

If **NO-GO**: do not expose port 3000; keep localhost-only until auth + encryption are added.

---

## Day 5 — Reliability, performance, regression

### 10. Data safety

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| D1 | Persist all CRUD | Create/edit/delete → F5 | Matches disk | | |
| D2 | Restart server | Stop `npm run dev`, start again | Data intact | | |
| D3 | Corrupt recovery | (Optional) bad JSON → restore from backup | App recovers or clear error | | |
| D4 | Backup rotation | Trigger several imports | Recent backups kept; folder not unbounded | | |

### 11. Performance (optional scale)

| # | Test | Steps | Expected | Result | Sev |
|---|------|-------|----------|--------|-----|
| P1 | Many clients | ~100+ clients (import or seed) | List scroll / search usable | | |
| P2 | Many years | Client with filings across all AYs | Sheet still usable | | |
| P3 | Large export | Export full ledger | Completes; file opens | | |
| P4 | Large import | Re-import large file | Completes or clear timeout/error | | |

### 12. Full regression (quick pass)

Re-run after any bugfix: **S1–S10, IT1–IT4, IT8–IT10, G1–G3, G6, Q1–Q5, E1, I1, SEC1, SEC6**.

| Pass set | Result | Notes |
|----------|--------|-------|
| Smoke | | |
| IT core | | |
| GST core | | |
| Summaries | | |
| Export/Import | | |
| Security notes | | |

---

## Sign-off

| Role | Name | Date | Sign |
|------|------|------|------|
| Tester | | | |
| Reviewer | | | |

**Release recommendation:** Ready for local use only · Ready for office LAN (only if SEC mitigated) · Not ready

**Known accepted risks:**

1. _______________________________________________  
2. _______________________________________________  

---

## Bug Log

| ID | Date | Area | Steps | Expected | Actual | Sev | Status |
|----|------|------|-------|----------|--------|-----|--------|
| B1 | | | | | | | Open |
| B2 | | | | | | | |
| B3 | | | | | | | |
| B4 | | | | | | | |
| B5 | | | | | | | |
| B6 | | | | | | | |
| B7 | | | | | | | |
| B8 | | | | | | | |

---

## Quick API helpers (security / API checks)

Health:

```text
GET http://localhost:3000/api/health
```

Ledger (exposes all data):

```text
GET http://localhost:3000/api/ledger
```

Example create client (PowerShell) — **only on your machine for testing**:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/clients `
  -ContentType 'application/json' `
  -Body '{"name":"Test User","pan":"ABCDE1234F","password":"Temp@123","phone":"9999999999"}'
```

---

## Suggested schedule

| Day | Focus | Checklist sections |
|-----|--------|--------------------|
| 1 | Smoke + IT/GST CRUD | 1–4 |
| 2 | Summaries + UI | 5–6 |
| 3 | Import / Export | 7–8 |
| 4 | Security | 9 |
| 5 | Reliability + regression | 10–12 + Bug Log |

**Start now:** Section 1 (Smoke) on http://localhost:3000, then IT1.
