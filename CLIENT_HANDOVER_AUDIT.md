# CLIENT HANDOVER AUDIT

**Date:** 2026-11-20  
**Branch:** `security/phase1-password-reset` @ `b788ca8`  
**Mode:** Read-only audit + cleanup **plan** (no irreversible data deletion performed)  
**Rule:** No passwords, tokens, PAN values, or secrets printed

---

## Overall handover verdict

| Question | Answer |
|----------|--------|
| Ready for a real client **today** as a shared multi-device production system? | **No** |
| Ready for **single-PC local** use after approved demo-seed cleanup + empty DB handoff? | **CONDITIONALLY** — after approvals below |
| Blocking themes | Demo seed on fresh install; live UAT data must not be wiped blindly; JSON storage unsuitable for 2 owners × 2 laptops × 2 phones; GitHub `origin/main` still has historical plaintext exposure; no multi-role RBAC |

---

## 1. Stack & storage inspection

| Area | Location | Finding | Why it matters | Recommended action | Status |
|------|----------|---------|----------------|--------------------|--------|
| Frontend | `src/**` React + Vite | Production UI for IT/GST ledger, login, reports | Core product | Retain | **PASS** |
| Backend | `server.ts` Express | JSON file API + auth + crypto | Single-process server | Retain; harden for hosted | **PASS** (local) |
| Data store | `data/ledger.json` | File-based ledger (IT + GST) | Not multi-writer safe | See DB report | **NEEDS APPROVAL** (migrate later) |
| Auth store | `data/auth.json` (gitignored) | Single admin scrypt hash | One admin model | Bootstrap already exists | **PASS** |
| Sessions | In-memory `Map` in `server.ts` | Lost on restart; not shared across machines | Blocks multi-device concurrent use | Shared session store or DB auth | **FAIL** (multi-device) |
| Bind | `HOST` default `127.0.0.1` | Loopback-only by default | Good for single PC; blocks phone access unless hosted | Hosted HTTPS + proxy | **NEEDS APPROVAL** |
| Cookies | `COOKIE_SECURE` auto/true/false | Implemented (Phase 6B) | HTTPS production ready at app layer | Set `COOKIE_SECURE=true` behind TLS | **PASS** |
| Encryption | `portalCrypto.ts` + env key | AES-256-GCM portal passwords | Key loss = cannot decrypt | Escrow key for client | **PASS** / ops |

---

## 2. Live working-tree data (treat as **uncertain / preserve**)

| Metric | Count (no identities printed) |
|--------|-------------------------------|
| IT clients | 6 |
| GST clients | 4 |
| IT filings | 29 |
| GST filings | 38 |
| IDs starting with `demo-` | **0** |
| Portal passwords plaintext on disk | **0** |
| Portal passwords encrypted | Present (small count) |
| Invalid PAN format (historical) | 2 IT |

**Classification: Category D** — does **not** match seed `demo-1/2/3` IDs. Appears to be real UAT / business data. **Do not delete without explicit client/owner approval.**

Committed `HEAD:data/ledger.json` still differs (older, pre-encryption shape) — Git hygiene issue, not a reason to wipe WT.

---

## 3. Demo / sample data sources found

| Source | Module | What | Category | Status |
|--------|--------|------|----------|--------|
| `createInitialLedger()` | `server.ts` | Seeds 3 fake IT clients (`demo-1..3`, names Ramesh/Priya/Suresh) + filings/fees when `ledger.json` missing | **A** | **FAIL** for client delivery |
| Empty GST seed | same | `gstClients: []` | **B** (OK empty) | **PASS** |
| Baseline AY / GST month lists | `server.ts` | Calendar scaffolding | **B** | **PASS** |
| Excel export template helpers | `src/utils/excelExport.ts`, `gstExcelExport.ts` | In-memory “Sample Client” / `sample.gst` for template workbook generation only | **C** | **PASS** if not written to DB |
| Test fixture | `scripts/fixtures/demo-ledger-shape.json` | Shape-only, no passwords | **C** | **PASS** |
| Phase test scripts | `scripts/phase*.mjs` | Ephemeral API test passwords | **C** | **PASS** (dev only) |
| Login email placeholder | `LoginPage.tsx` | Example email string in UI placeholder | **B**/cosmetic | **NEEDS APPROVAL** to genericize |
| Demo Excel files | `data/*DEMO*.xlsx` (if present on disk/git) | Sample workbooks | **A/D** verify | **NEEDS APPROVAL** |
| Local `data/backups/*` | runtime | May recreate; gitignored | Ops | Keep encrypted quarantine; don’t ship plaintext |

---

## 4. Authentication & first-time setup (current)

| Check | Result | Status |
|-------|--------|--------|
| Hardcoded runtime admin password | Removed (Phase 4) | **PASS** |
| One-time `/api/auth/bootstrap` + strong policy | Present | **PASS** |
| Token password reset (local file) | Present; not email SMTP | **PASS** local / **FAIL** hosted email UX |
| Session HttpOnly + SameSite=Lax + Secure flag | Present | **PASS** |
| Multi-role RBAC | Single admin only | **FAIL** if two owners need isolation |
| Per-user data isolation | N/A — one shared ledger | **FAIL** for two separate practices |

---

## 5. What is already ready

1. Security remediations Phases 1–6B committed on feature branch (auth, crypto, bind, validation, cookies, F-01b seed passwords emptied).  
2. Live disk portal passwords encrypted (WT).  
3. Bootstrap + strong password policy for new installs.  
4. Empty-sheet UI messages exist for IT/GST sheets.  
5. Export paths blank portal password columns.  
6. Local loopback default reduces accidental LAN exposure.

## 6. What needs approval before cleanup

1. Replace `createInitialLedger()` with **empty** clients/gstClients (keep year/month baselines).  
2. Decision on **live** 6+4 client ledger: ship empty DB vs migrate real data offline.  
3. Stop tracking / sanitize committed `data/ledger.json` in Git.  
4. Hosting model: single PC vs shared cloud DB.  
5. Git history cleanup (Stage 3B) for `origin/main` plaintext — separate approval.  
6. Portal password rotation for any historically exposed credentials.

---

## Companion documents

- `DEMO_DATA_CLEANUP_REPORT.md`  
- `PRODUCTION_READINESS_CHECKLIST.md`  
- `CLIENT_INITIAL_SETUP_GUIDE.md`  
- `DATABASE_AND_HOSTING_REQUIREMENTS.md`  
- `KNOWN_ISSUES_AND_BLOCKERS.md`  
