# DEMO DATA CLEANUP REPORT

**Date:** 2026-11-20  
**Mode:** Classification + proposed cleanup (,**no business data deleted in this task**)  
**Branch:** `security/phase1-password-reset`

---

## Classification summary

| Class | Meaning | Action |
|-------|---------|--------|
| **A** | Must remove / neutralize before client delivery | Code/seed change after approval |
| **B** | Keep (config / baselines / product behaviour) | Retain |
| **C** | Dev/test only — never ship into production data | Keep in `scripts/`; exclude from prod package |
| **D** | Real or uncertain — preserve until verified | **Do not delete** without explicit approval |

---

## A — Remove / neutralize before delivery

| # | Location | Found | Why | Recommended action | Status |
|---|----------|-------|-----|--------------------|--------|
| A1 | `server.ts` → `createInitialLedger()` | Seeds `demo-1..3` clients with names, PANs, phones, fees, outstanding balances | Fresh install shows fake clients & fake money | Return **empty** `clients: []`, `gstClients: []`; keep `assessmentYears` / `gstMonths` baselines | **NEEDS APPROVAL** |
| A2 | `server.ts` catch/backup paths calling `createInitialLedger()` | Same seed written on parse failure / empty backup | Can reintroduce demo clients | After A1, automatically fixed | **NEEDS APPROVAL** (with A1) |
| A3 | Git `HEAD` / `origin/main` `data/ledger.json` | Older ledger blob with plaintext portal field(s); not encrypted | Contaminates clones / delivery zip if included | Stop tracking; ship empty ledger or omit file; history cleanup separate | **NEEDS APPROVAL** |
| A4 | `data/*DEMO*.xlsx` (repo trees) | Demo Excel masters | Looks like sample business files | Remove from delivery package or replace with blank templates | **NEEDS APPROVAL** |
| A5 | Login placeholder email | `LoginPage.tsx` shows example org email | Branding / confusion | Change to generic `admin@example.com` | **NEEDS APPROVAL** |

**Not done yet:** No irreversible wipe of live WT ledger.

---

## B — Retain

| Item | Location | Why |
|------|----------|-----|
| Assessment year / GST month baselines | `server.ts` | Required scaffolding for sheets |
| Auth bootstrap + password policy | `server.ts`, `passwordPolicy.ts` | Secure first admin |
| Portal encryption | `portalCrypto.ts` | Required security |
| Field/PAN validation | `fieldValidation.ts` | Data quality |
| Cookie Secure / HOST bind | `server.ts`, `.env.example` | Production posture |
| Empty sheet copy | `ContinuousSheetTable`, `GstSheetTable` | UX when empty |
| Export password blanking | `csvExport` / `gstExcelExport` | Security |

---

## C — Dev/test fixtures (keep offline from production data)

| Item | Location | Notes |
|------|----------|-------|
| `scripts/fixtures/demo-ledger-shape.json` | No portal passwords; not loaded by server | OK for tests |
| `scripts/phase*.mjs`, F-01b tests | Ephemeral passwords in requests | Never point at client prod data |
| In-memory export “Sample Client” / `sample.gst` | `excelExport.ts` / `gstExcelExport.ts` | Template generation only — confirm never persisted via API |

---

## D — Preserve until verified (live WT)

| Item | Evidence | Action |
|------|----------|--------|
| WT `data/ledger.json` | 6 IT + 4 GST; **0** `demo-*` IDs; encrypted portal fields; real filing volume | **Preserve**. Owner must confirm: hand off this data, or archive offline and deliver empty DB |
| `data/auth.json` | Existing admin for UAT | Preserve or re-bootstrap on clean install per client choice |
| Local runtime backups under `data/backups/` | gitignored; may contain sensitive snapshots | Do not ship; use Phase 6A encrypted quarantine |

---

## Proposed cleanup sequence (after approval)

1. **Backup** live `data/ledger.json` + `data/auth.json` to encrypted offline location (not Git).  
2. Implement A1: empty `createInitialLedger()`.  
3. Choose delivery mode:  
   - **Clean install:** omit/replace WT ledger with empty `{ clients:[], gstClients:[], assessmentYears:[...], gstMonths:[...] }`, omit auth → bootstrap on first run.  
   - **Data migration:** export/import agreed clients only; never commit.  
4. Remove A4 demo xlsx from delivery artifact.  
5. Optional A5 placeholder text.  
6. Verify: fresh folder + empty ledger → UI empty states; bootstrap works; no demo names.  
7. Do **not** commit live client data.

---

## Fresh-install acceptance criteria

| Check | Pass |
|-------|------|
| New `ledger.json` has 0 clients / 0 GST companies | Required |
| No demo outstanding / fees rows | Required |
| No sample portal passwords seeded | Required (already empty passwords in seed; remove clients entirely) |
| Dashboard totals = 0 until real data entered | Required |
| Empty sheet messages visible | Required |
| Existing WT business data still intact unless owner approved wipe | Required |

---

## Approval checklist

- [ ] A1 empty seed in `createInitialLedger`  
- [ ] Deliver **empty** database to client (archive current WT offline)  
- [ ] OR deliver **current WT data** as the client’s starting data  
- [ ] A4 remove demo xlsx from package  
- [ ] A5 genericize login placeholder  
- [ ] Untrack/sanitize Git `data/ledger.json` (separate from history rewrite)
