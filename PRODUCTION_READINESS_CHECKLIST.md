# PRODUCTION READINESS CHECKLIST (Client handover)

**Date:** 2026-11-20  
**Branch:** `security/phase1-password-reset`  
Legend: `[x]` OK for intended mode · `[ ]` open · `[~]` conditional

---

## A. Security

| # | Item | Status | Notes |
|---|------|--------|-------|
| A1 | No hardcoded admin password | `[x]` | Bootstrap + policy |
| A2 | Portal passwords encrypted at rest (live WT) | `[x]` | AES-256-GCM |
| A3 | API strips portal secrets | `[x]` | |
| A4 | Password reset (token) | `[~]` | Local file OK for single PC; SMTP needed for hosted |
| A5 | Session cookie Secure in HTTPS | `[~]` | Set `COOKIE_SECURE=true` |
| A6 | Loopback default bind | `[x]` | Change only behind proxy |
| A7 | Git history free of plaintext secrets | `[ ]` | `origin/main` still exposed — Stage 3B |
| A8 | Demo seed clients removed | `[ ]` | Needs approval |
| A9 | Multi-user RBAC / data isolation | `[ ]` | Single shared admin ledger |

## B. Data & demo

| # | Item | Status |
|---|------|--------|
| B1 | Fresh install empty DB | `[ ]` until A1 seed change |
| B2 | Live WT preserved pending decision | `[x]` audit posture |
| B3 | Test fixtures not auto-loaded | `[x]` |
| B4 | Export blanks passwords | `[x]` |

## C. Application functions (spot / prior regression)

| # | Item | Status |
|---|------|--------|
| C1 | Startup / health | `[x]` local |
| C2 | Login / logout / me | `[x]` |
| C3 | Client create/edit + PAN validation | `[x]` |
| C4 | IT / GST filings & outstanding maths | `[x]` prior phases |
| C5 | Filters / search / reports / export | `[x]` |
| C6 | Empty states | `[x]` sheets |
| C7 | Mobile responsive polish | `[~]` usable; validate on real phones after hosting |
| C8 | Production `vite build` verified for handover package | `[ ]` re-run at package time |

## D. Ops / hosting

| # | Item | Status |
|---|------|--------|
| D1 | HTTPS terminator | `[ ]` |
| D2 | Secrets manager / `.env` escrow | `[ ]` |
| D3 | Encrypted backups + restore drill | `[~]` Phase 6A quarantine exists |
| D4 | Multi-device concurrent JSON store | `[ ]` **FAIL** — see DB report |
| D5 | Monitoring / support contact | `[ ]` |

---

## Go / No-go

| Delivery mode | Verdict |
|---------------|---------|
| Single PC, one admin, empty or approved data, loopback/VPN | **CONDITIONALLY READY** after seed cleanup + packaging |
| Two owners, two laptops, two phones, simultaneous edits | **NOT READY** without shared DB + auth redesign |
| Public internet SaaS | **NOT READY** (TLS, history, sessions, SMTP reset, multi-tenant) |
