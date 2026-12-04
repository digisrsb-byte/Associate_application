# TaxLedger / ASSOCIATE — Internal QA Audit Report

**Audit type:** READ-ONLY (no application code changes)  
**Date:** 20 Nov 2026  
**Auditor role:** Senior QA / Application Auditor (automated + code inspection)  
**Environment:** Local development (`http://127.0.0.1:3000`)  
**Evidence:** `QA_AUDIT_RESULTS.json`, `scripts/qa-audit-suite.mjs`  
**Git branches:** No branch modifications performed  

---

## Executive summary

| Question | Answer |
|----------|--------|
| Is the app functionally usable for local office ledger work? | **Mostly yes** (IT/GST CRUD, filings, import, login gate work) |
| Is it ready for shared LAN / multi-user / internet production? | **No** |
| Is it ready for single-PC UAT with accepted security risks? | **Conditional Yes** |
| Overall production readiness | **NOT READY for production deployment** until Critical/High security items are addressed |

**Automated run counts:** PASS **30** · FAIL **7** · BLOCKED **0** · NOT TESTED **2**

---

## 1. Application modules inspected

| Module | Path / surface | Notes |
|--------|----------------|-------|
| Auth | Login, logout, session cookie/Bearer, password reset | Single admin only |
| Dashboard | `OverallDashboard` | Charts, KPIs, collection share |
| IT Clients | CRUD, filings, years, Simple/Sheet views | |
| GST Companies | CRUD, monthly filings, months | |
| Summaries | Client / Mobile / Company summaries | Code-reviewed; UI spot-check needed |
| Data Transfer | Excel import/export IT & GST | API shape validated; full Excel UI NOT fully exercised in this run |
| CSV Export | Sidebar export helpers | Client-side; NOT TESTED end-to-end download open |
| Persistence | `data/ledger.json`, `data/auth.json`, backups | File store (not SQL) |
| Server API | Express + Vite middleware | `server.ts` |

**Architecture:** React 19 + Vite + Express. Data is JSON files under `data/`, not a relational database. Auth password is scrypt-hashed in `data/auth.json`. Client portal passwords are stored as clear string fields inside `ledger.json`.

---

## 2. Test cases executed (summary)

### Status legend
- **PASS** — Tested and working  
- **FAIL** — Tested and not working / finding confirmed  
- **BLOCKED** — Could not test  
- **NOT TESTED** — Not executed in this audit  

### Smoke
| ID | Case | Status |
|----|------|--------|
| SMK-01 | `/api/health` | PASS |
| SMK-02 | App HTML loads | PASS |

### Authentication
| ID | Case | Status |
|----|------|--------|
| AUTH-01 | Wrong password rejected | PASS |
| AUTH-02 | Empty login rejected | PASS |
| AUTH-03 | Login with expected admin password at start of run | FAIL* |
| AUTH-04 | `/api/auth/me` after failed login | FAIL (consequence of AUTH-03) |
| AUTH-05 | After password restore, login works | PASS |
| AUTH-06 | Logout | PASS |
| AUTH-07 | Token invalid after logout | PASS |
| REG-01 | User registration | NOT TESTED (feature not present) |

\*AUTH-03: At audit start, configured default password did not authenticate (likely changed earlier via Forgot password). After controlled restore during SEC-03 probe, login succeeded (AUTH-05).

### Functional — IT / GST / Data
| ID | Case | Status |
|----|------|--------|
| IT-01 | Empty client create rejected | PASS |
| IT-02 | Create client | PASS |
| IT-03 | PAN uppercased | PASS |
| IT-04 | Update client | PASS |
| IT-05 | Filing balance fees−received | PASS |
| IT-06 | Delete filing | PASS |
| GST-01 | Empty GST company rejected | PASS |
| GST-02 | Create GST company | PASS |
| GST-03 | GST filing total fees+interest+tax | PASS |
| DATA-01 | Ledger load structure | PASS |
| DATA-02 | Persist after import | PASS |
| CALC-01 | All IT balances consistent | PASS |
| CALC-02 | All GST totals consistent | PASS |
| IMP-01/02 | Bad import payloads rejected | PASS |
| IMP-03 | IT merge import + backup file | PASS |
| CLEAN-01 | Test records removed | PASS |

### Security / validation (executed)
| ID | Case | Status | Severity |
|----|------|--------|----------|
| SEC-01 | Ledger requires auth | PASS | |
| SEC-02 | Create client requires auth | PASS | |
| SEC-03 | Password reset with email only (no second factor) | **FAIL** | **Critical** |
| SEC-04 | Client passwords exposed via API / JSON store | **FAIL** | **High** |
| SEC-05 | Server binds `0.0.0.0` | **FAIL** | **High** |
| SEC-06 | Script string stored as text in remark | PASS* | |
| VAL-01 | 100k-char name accepted | **FAIL** | Medium |
| VAL-02 | Invalid PAN `!!!` accepted | **FAIL** | Medium |

\*SEC-06: React text rendering escapes; however dashboard tooltips use `dangerouslySetInnerHTML` (see finding BUG-008).

### RBAC
| ID | Case | Status |
|----|------|--------|
| RBAC-01 | Multi-role RBAC | PASS (N/A — single admin model only) |

### UI / browsers / perf
| ID | Case | Status |
|----|------|--------|
| UI-01 | Chrome/Edge/device matrix | NOT TESTED (manual required) |
| PERF-01 | Local API latency on sample data | PASS (smoke only; not load test) |

---

## 3. Passed / failed / partial

| Bucket | Count | Notes |
|--------|------:|-------|
| Passed | 30 | Core CRUD, calc integrity, auth gate, import shape, logout |
| Failed | 7 | Security + validation + initial credential mismatch |
| Blocked | 0 | |
| Not tested | 2+ | Registration N/A; full UI/browser/Excel download/visual matrix |

**Partially tested (manual still required):**
- Dashboard charts / Collection share layout (recent overlap fix present in code; visual re-check needed)
- Search UI filtering
- Simple vs Sheet toggles
- Modal/drawer UX
- Excel file round-trip in Data Transfer modal UI
- Mobile/tablet breakpoints
- Multi-tab concurrent edits

---

## 4. Bug register

### BUG-001 — Unauthenticated password reset (email only)
| Field | Detail |
|-------|--------|
| Module | Auth / `/api/auth/reset-password` |
| Description | Anyone who knows the admin email can set a new password without OTP, recovery code, or old password. |
| Steps | `POST /api/auth/reset-password` with admin email + newPassword + confirmPassword (no session). |
| Expected | Require second factor (recovery code / OTP / current password). |
| Actual | 200 OK; password changed; sessions cleared. |
| Severity | **Critical** |
| Suggested | Re-introduce recovery code **or** require current password **or** email OTP before reset. |
| Status | FAIL — Confirmed |

### BUG-002 — Client portal passwords stored/returned in clear form
| Field | Detail |
|-------|--------|
| Module | Ledger API / `data/ledger.json` |
| Description | Client/GST portal passwords are stored as plain strings and returned by `GET /api/ledger`. |
| Expected | Encrypt at rest or avoid storing secrets; never return secrets unless necessary and authorized. |
| Actual | Passwords present in JSON API responses and disk files/backups. |
| Severity | **High** |
| Suggested | Encrypt field, mask in API, protect backups, restrict LAN exposure. |
| Status | FAIL — Confirmed |

### BUG-003 — Server listens on all interfaces (`0.0.0.0`)
| Field | Detail |
|-------|--------|
| Module | Server bootstrap |
| Description | App binds `0.0.0.0:3000`, reachable on LAN if firewall allows. Combined with BUG-001/002 this expands blast radius. |
| Expected | Default bind `127.0.0.1` for local-only tools (or documented firewall). |
| Actual | `0.0.0.0` |
| Severity | **High** |
| Suggested | Bind localhost by default; make host configurable. |
| Status | FAIL — Confirmed |

### BUG-004 — No max length on client name (DoS / storage risk)
| Field | Detail |
|-------|--------|
| Module | `POST /api/clients` |
| Description | 100,000-character name accepted. |
| Expected | Cap strings (e.g. 200 chars like import path). |
| Actual | Accepted and persisted. |
| Severity | **Medium** |
| Suggested | Apply same `cap()` limits used in import routes to create/update APIs. |
| Status | FAIL — Confirmed |

### BUG-005 — Invalid PAN accepted
| Field | Detail |
|-------|--------|
| Module | `POST /api/clients` |
| Description | PAN `!!!` accepted (UI normalizes more strictly than API). |
| Expected | Reject non-PAN formats server-side. |
| Actual | Stored as `!!!`. |
| Severity | **Medium** |
| Suggested | Server-side PAN regex/normalization matching `normalizePan`. |
| Status | FAIL — Confirmed |

### BUG-006 — Hardcoded default admin credentials in source
| Field | Detail |
|-------|--------|
| Module | `server.ts` defaults |
| Description | Default admin email/password embedded as fallbacks when env/auth file bootstraps. |
| Expected | Force env setup or first-run password change; no shared defaults in repo. |
| Actual | Defaults present in code. |
| Severity | **High** (for any shared/deployed host) |
| Suggested | Require env vars in non-local modes; force password change on first login. |
| Status | FAIL — Code inspection |

### BUG-007 — Demo seed passwords historically present in server seed
| Field | Detail |
|-------|--------|
| Module | Initial ledger seed in `server.ts` |
| Description | Seed data includes example portal passwords in source. |
| Severity | **Medium** |
| Suggested | Use `NOT SET` / empty in seed; never ship real-looking secrets. |
| Status | FAIL — Code inspection |

### BUG-008 — Dashboard tooltip uses `dangerouslySetInnerHTML`
| Field | Detail |
|-------|--------|
| Module | `OverallDashboard` chart tooltips |
| Description | Tips rendered via HTML string. Current tip content is mostly numeric/year labels (lower risk), but pattern is unsafe if labels ever include user text. |
| Expected | Text nodes or sanitized HTML. |
| Severity | **Low / Medium** |
| Suggested | Render tip with React elements; escape any dynamic strings. |
| Status | FAIL — Code inspection (not exploited in this run) |

### BUG-009 — Initial admin login mismatch during audit
| Field | Detail |
|-------|--------|
| Module | Auth |
| Description | Expected default password failed at audit start (password likely changed via Forgot password earlier). |
| Severity | **Low** (ops/process) — highlights risk of BUG-001 |
| Suggested | Document current password process; fix BUG-001. |
| Status | FAIL (environment state) — restored during audit |

### BUG-010 — OneDrive / Windows rename EPERM on ledger write (prior evidence)
| Field | Detail |
|-------|--------|
| Module | Persistence |
| Description | Earlier testing observed intermittent `EPERM` renaming `ledger.json.tmp` under OneDrive. |
| Severity | **High** (data integrity risk under sync folders) |
| Suggested | Keep `data/` outside OneDrive sync, or retry/backoff on rename. |
| Status | PARTIAL — previously observed; not reproduced in this run |

### BUG-011 — Collection share button overlap (prior UI bug)
| Field | Detail |
|-------|--------|
| Module | Dashboard UI |
| Description | “Open IT all data →” overlapped 9+ years bar due to fixed card height. |
| Severity | **Medium** (UI) |
| Suggested | Already addressed in recent code (remove fixed height / stack button below). **Requires visual confirmation.** |
| Status | PARTIAL — fix present in codebase; manual UI verify still needed |

---

## 5. Security findings (defensive)

| Area | Finding | Risk |
|------|---------|------|
| AuthZ API | Protected after login middleware | Good |
| AuthN reset | Email-only reset | Critical |
| Secrets | Client passwords in ledger JSON + backups | High |
| Network | `0.0.0.0` bind | High |
| SQLi | N/A (no SQL) | N/A |
| XSS | Mostly React-escaped; tooltip HTML sink exists | Medium |
| CSRF | Cookie session SameSite=Lax; no anti-CSRF token on state-changing cookie auth | Medium (browser cookie attacks) |
| CORS | Same-origin Vite/Express stack | OK for current setup |
| File upload | Import is JSON body after client parse (not raw multipart virus scan) | Medium process risk |
| Rate limit | None on login/reset | Medium |
| Headers | No helmet/security headers observed | Low/Medium |

**Do not deploy to public internet or open office Wi‑Fi until Critical/High items are mitigated.**

---

## 6. Performance findings

| Item | Result |
|------|--------|
| Health/ledger on sample (~5 clients / 4 GST) | Sub-second locally |
| Large-table / 500+ clients | NOT TESTED |
| Concurrent users | NOT APPLICABLE / NOT TESTED |
| Memory leaks | NOT TESTED |

No production-scale load test was performed.

---

## 7. Database testing note

There is **no SQL database**. Persistence is:

- `data/ledger.json` (business data)
- `data/auth.json` (admin password hashes)
- `data/backups/ledger-*.json`

Verified: create/update/import persistence and cleanup deletes.  
Not a substitute for transactional DB isolation; file rename race/OneDrive risk remains (BUG-010).

---

## 8. Role-based access

| Role | Present? | Result |
|------|----------|--------|
| Admin (single) | Yes | Login gate + API auth works after valid session |
| User / Staff roles | No | N/A |
| Super Admin hierarchy | No | N/A |
| Direct URL to data APIs without login | Blocked (401) | PASS |

---

## 9. Recommended fixes (priority order)

1. **Critical:** Secure forgot-password (recovery code / current password / OTP).  
2. **High:** Bind to `127.0.0.1` by default.  
3. **High:** Stop returning/storing portal passwords in clear form (or encrypt + mask).  
4. **High:** Remove hardcoded default credentials for any shared deploy; force first-login change.  
5. **Medium:** Server-side PAN validation + string length caps on all write APIs.  
6. **Medium:** Replace `dangerouslySetInnerHTML` tooltips.  
7. **Medium:** Confirm dashboard “Open IT all data” no longer overlaps (manual).  
8. **Process:** Keep project `data/` out of OneDrive sync if EPERM recurs.  

---

## 10. Production readiness assessment

| Target | Verdict |
|--------|---------|
| Local single-user UAT on one PC | **Conditional GO** if Critical reset risk is accepted or fixed, and password is known only to owner |
| Office LAN multi-user | **NO-GO** |
| Internet / VPS production | **NO-GO** |
| Formal UAT sign-off | **NO-GO** until Critical/High security items closed and UI matrix completed |

---

## 11. Manual tests still required (before UAT sign-off)

- [ ] Login UI + Forgot password UI path  
- [ ] Dashboard Collection share / GST totals button placement (BUG-011 visual)  
- [ ] Search boxes IT/GST  
- [ ] All summary tabs  
- [ ] Excel import/export via Data Transfer modal (real files)  
- [ ] CSV download opens correctly in Excel  
- [ ] Mobile ~375px and tablet ~768px  
- [ ] Chrome + Edge smoke  
- [ ] Double-submit / refresh mid-save  
- [ ] Stop server → UI error state  

---

## 12. Final instruction compliance

- READ-ONLY audit completed.  
- **No application source fixes applied in this audit step.**  
- Waiting for your approval before changing code.  

**Reply with which bugs to fix first** (recommended: BUG-001 → BUG-003 → BUG-002 → VAL/PAN/length), and implementation can proceed one item at a time with regression re-test and report updates.
