# KNOWN ISSUES AND BLOCKERS (Client handover)

**Date:** 2026-11-20  
**Branch:** `security/phase1-password-reset`

Severity: **Blocker** = stops real-client production as requested · **High** · **Medium** · **Low**

---

## Blockers

| ID | Issue | Location | Why | Action | Status |
|----|-------|----------|-----|--------|--------|
| B1 | Fresh install still seeds 3 demo IT clients with fake fees/outstanding | `server.ts` `createInitialLedger()` | Client would see fake business data | Empty seed (approval) | **FAIL** |
| B2 | JSON + in-memory sessions cannot safely support 2 owners × 2 laptops × 2 phones concurrently | `server.ts` data/session model | Data loss / overwrite / no shared login state | DB + session store project | **FAIL** |
| B3 | `origin/main` still hosts historical plaintext portal passwords in backups/ledger | GitHub remote @ `ecb6037` | Credential leak via clone | History cleanup Stage 3B + rotate portals | **FAIL** |
| B4 | Live WT ledger is uncertain real data (6+4 clients, not `demo-*`) | `data/ledger.json` | Accidental wipe destroys business data | Owner chooses: archive+empty vs migrate | **NEEDS APPROVAL** |

---

## High

| ID | Issue | Location | Action | Status |
|----|-------|----------|--------|--------|
| H1 | Committed Git `data/ledger.json` is older/plaintext-shaped vs encrypted WT | Git tree | Untrack; never ship committed blob | **NEEDS APPROVAL** |
| H2 | Password reset uses local token file | `server.ts` / `data/PASSWORD_RESET_TOKEN.txt` | SMTP for hosted users | **FAIL** (hosted) / **PASS** (single PC) |
| H3 | Single shared admin — no per-owner isolation | Auth model | Roles/tenancy if two practices | **FAIL** (if required) |
| H4 | Login returns session `token` in JSON (XSS surface) | Login API | Cookie-only (F-03) | **NEEDS APPROVAL** |

---

## Medium

| ID | Issue | Action | Status |
|----|-------|--------|--------|
| M1 | `git filter-repo` not installed for history cleanup | `pip install` when executing 3B | Open |
| M2 | npm moderate advisories (exceljs/uuid) historically noted | Audit/upgrade before public host | Open |
| M3 | Demo Excel template helpers still embed sample rows in export utilities | Confirm never persisted; optional sanitize | **PASS**/watch |
| M4 | Login placeholder shows example email | Genericize | **NEEDS APPROVAL** |
| M5 | Invalid historical PANs (2) in WT | Correct via UI | Low data quality |

---

## Low / accepted for single-PC

| ID | Issue | Status |
|----|-------|--------|
| L1 | Rate limits in-memory (reset on restart) | Accept single-node |
| L2 | Motion/UI extras unrelated to handover | Retain (no redesign) |

---

## Already mitigated (do not re-open without cause)

- Hardcoded admin `Admin@123` runtime default removed  
- Portal password AES at rest (WT)  
- Seed **portal password strings** emptied (F-01b) — **clients themselves still seeded**  
- Cookie Secure env-aware  
- PAN validation on write  
- Tracked backup files removed on feature tip (history still dirty on `main`)  

---

## Approval queue (handover)

1. Empty `createInitialLedger` clients (**A1**)  
2. Decision on live WT data (wipe-to-empty vs keep/migrate)  
3. Hosting mode: single-PC only vs fund DB multi-device  
4. Execute Git history cleanup + portal rotation  
5. Package build without secrets / without demo xlsx  

Until 1–2 are decided, **do not** claim the app is ready for an unrestricted real-client production rollout.
