# DATABASE AND HOSTING REQUIREMENTS

**Date:** 2026-11-20  
**Question:** Can two owners use two laptops and two phones simultaneously on the current JSON/file store?

## Verdict

**No — not safely.** Current architecture is a **single-node, single-writer file ledger** with **in-memory sessions**. It is suitable for **one primary PC** (or carefully coordinated USB/sync with exclusive access), not concurrent multi-device production.

| Requirement | JSON/`ledger.json` today | Needed for 2×2×2 concurrent |
|-------------|--------------------------|-----------------------------|
| Concurrent edits | Last-write-wins / corruption risk | Row/document transactions or locking |
| Shared sessions | Memory only on one process | Redis/DB sessions or JWT + revocation |
| Phone access | Loopback blocks WAN | HTTPS hosted API |
| Multi-owner isolation | One shared admin/ledger | AuthZ + optional org/tenant_id |
| Backup while live | File copy races | Consistent snapshots / DB PITR |

**Status:** **FAIL** for stated multi-device goal · **PASS** for single-PC local UAT

---

## Current data model (logical)

Entities already implied by `LedgerState` / types:

- Assessment years, GST months  
- IT `clients` + nested `filings`  
- GST `gstClients` + nested monthly filings  
- Auth: single admin email + scrypt hash (+ reset state)  
- Portal secrets: `passwordEnc` (ciphertext)

### Suggested production schema (migration plan — **not executed**)

| Table | Purpose |
|-------|---------|
| `users` | id, email, password_hash, role (`owner`/`staff`), created_at |
| `sessions` | id, user_id, expires_at, revoked |
| `clients` | id, type (`IT`/`GST`), name, pan/gstin, phone, refs, remark, password_enc, timestamps |
| `it_filings` | client_id, assessment_year, fees, received, balance, dates, payment fields |
| `gst_filings` | client_id, month, fees, interest, tax, totals, payments |
| `audit_log` | actor, action, entity, at |

Migration approach (future approval):

1. Export WT ledger → JSON snapshot (encrypted archive).  
2. ETL into Postgres/SQLite (hosted) or cloud DB.  
3. Dual-run read-only validation of totals.  
4. Cutover; keep JSON as rollback freeze.

**Do not migrate in this task.**

---

## Hosting options

### Option 1 — Single practice PC (near-term handover)

- Run Node on one office PC; `HOST=127.0.0.1`  
- Owners use that PC (or remote desktop)  
- Encrypted daily backups of `data/` + key escrow  
- Apply demo-seed cleanup  

### Option 2 — Small team cloud (recommended for phones + 2 laptops)

- Managed Postgres (or SQLite on a single small VPS with caution)  
- Node behind Caddy/nginx TLS  
- `COOKIE_SECURE=true`, secrets in platform vault  
- Shared session store  
- Optional VPN  

### Option 3 — Full multi-tenant SaaS

- Beyond current product scope (billing, tenant isolation, SMTP, etc.)

---

## Secure DB connection (future)

- TLS to DB; private network only  
- Least-privilege DB user  
- Credentials only in env/secrets manager  
- Never commit connection strings  

## Backup / restore (future DB)

- Automated daily + pre-release snapshots  
- Encrypted offsite  
- Quarterly restore drill  
- Key material stored separately from DB dumps  

## Access control (future)

- At least `owner` vs `staff`  
- All ledger APIs scoped by authenticated user/org  
- Audit trail for portal credential reveal  

---

## Recommendation for this client conversation

1. **Short term:** deliver as **single-PC** system after demo-seed cleanup + empty or approved data.  
2. **Parallel track:** approve DB migration project if simultaneous multi-device is a hard requirement.  
