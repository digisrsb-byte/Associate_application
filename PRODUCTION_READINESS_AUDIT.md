# Production Readiness Audit — IT GST Management Application

**Date:** 2026-11-23  
**Mode:** READ-ONLY (no edits, migrations, live data access, commits, deploys)  
**Intended use:** Two owners · two laptops · two phones · Chrome/Edge · Android Chrome · iPhone Safari · free-provider HTTPS subdomain  

### Latest quality signals (operator-reported / prior evidence)

| Signal | Status |
|--------|--------|
| Unit tests | **81/81** passed (prior) |
| Playwright E2E | **65/65** passed (isolated `data-e2e`) |
| SonarQube Quality Gate | **PASSED** |

### Executive verdict

| Scenario | Ready? |
|----------|--------|
| Single admin, single writer, private/VPN or carefully hosted with persistent disk | **CONDITIONALLY** — ops hardening still required |
| **Two separate owners with data isolation** | **NOT READY** — **blocks hosting** |
| **Four devices concurrent edits** on one shared JSON ledger | **NOT READY** — **blocks hosting** |
| Public free-subdomain SaaS as-is | **NOT READY** — **blocks hosting** |

**Bottom line:** Automated quality is strong for a **single-tenant, single-process** app. The product architecture does **not** support two isolated owners or safe multi-device concurrent writes on free ephemeral hosts without a database, shared sessions, SMTP reset, and proper TLS/secrets ops.

---

## Findings by audit area

### 1. Authentication and separate owner-account readiness

#### F1.1 — Single administrator only  
**Severity: CRITICAL** · **Blocks hosting for two separate owners: YES**

| | |
|--|--|
| **Evidence** | `server.ts` `AuthRecord` is a single email/hash (`163:171:server.ts`); `sessions` map stores `{ email }` only (`106:106:server.ts`); `/api/auth/me` returns that one email (`1326:1333:server.ts`); bootstrap creates one admin (`1059:1121:server.ts`). No user table / roles. |
| **Risk** | Both “owners” would share one login and the entire ledger. No per-owner accounts. |
| **Fix** | Multi-user auth (users table), invite/bootstrap per owner, optional org membership. Until then: treat as one shared practice account only. |

#### F1.2 — Password reset is file-based, not email  
**Severity: HIGH** · **Blocks public hosting: YES** (usable on one PC only)

| | |
|--|--|
| **Evidence** | `RESET_TOKEN_FILE` under `DATA_DIR` (`98:98:server.ts`); `writeResetTokenFile` (`371:384:server.ts`); UI states token is “written to a local file… (not emailed)” (`420:427:src/components/LoginPage.tsx`). API message now generic (`386:387:server.ts`). |
| **Risk** | On a free cloud host, owners cannot retrieve reset tokens; lockout risk. UI still mentions `data/PASSWORD_RESET_TOKEN.txt` path for paste UX (`427:427:LoginPage.tsx`). |
| **Fix** | SMTP (or magic-link) for hosted mode; keep file delivery only for local/single-machine. |

#### F1.3 — In-memory sessions  
**Severity: CRITICAL** · **Blocks multi-instance / multi-device reliability: YES**

| | |
|--|--|
| **Evidence** | `const sessions = new Map...` (`106:106:server.ts`); create/clear/get session (`413:440:server.ts`). Lost on process restart; not shared across replicas. |
| **Risk** | Free hosts sleep/restart → all users logged out. Two Node instances → sessions don’t match. Phones/laptops cannot share auth state across instances. |
| **Fix** | Persist sessions (DB/Redis) or signed cookies; sticky sessions are a weak interim only. |

---

### 2. Authorization and data isolation

#### F2.1 — No per-owner data isolation  
**Severity: CRITICAL** · **Blocks two-owner isolation: YES**

| | |
|--|--|
| **Evidence** | After auth, `/api/ledger` returns the full sanitized ledger (`1344:1346:server.ts`). Middleware is binary auth (`1336:1342:server.ts`), not row-level ACL. |
| **Risk** | Either owner sees all clients, PANs, fees, GST companies of the other. |
| **Fix** | Tenant/ownerId on every record + query filters; or separate deployments/databases per owner. |

#### F2.2 — Authenticated restore can overwrite whole ledger  
**Severity: HIGH** · **Blocks careless hosting: YES** (ops risk)

| | |
|--|--|
| **Evidence** | `POST /api/backups/restore` after `requireAuth` (`1376:server.ts` region). Any logged-in admin can restore. |
| **Risk** | Shared-admin mistake or session theft rewrites production data. |
| **Fix** | Confirm step, role separation, audit log; disable restore on public URL or require secondary secret. |

---

### 3. JSON storage and concurrent-write risks

#### F3.1 — Whole-file read-modify-write ledger  
**Severity: CRITICAL** · **Blocks concurrent 4-device edits: YES**

| | |
|--|--|
| **Evidence** | `writeLedger` serializes entire state then `writeFileSync` + `renameSync` (`928:971:server.ts`). No file lock / optimistic versioning. |
| **Risk** | Two devices save → last write wins; lost filings/payments. OneDrive-style locks caused EPERM in E2E previously. |
| **Fix** | Move to a real DB (Postgres/SQLite with locking) + transactions; until then enforce single-writer SOP. |

#### F3.2 — Rate limits are in-memory  
**Severity: MEDIUM** · **Blocks multi-instance hosting: conditional**

| | |
|--|--|
| **Evidence** | `rateLimitBuckets = new Map` (`155:155:server.ts`). |
| **Risk** | Limits reset on restart; ineffective across multiple dynos. |
| **Fix** | Shared store (Redis) or edge WAF rate limits. |

---

### 4. Database migration requirements

#### F4.1 — No DB; JSON is the system of record  
**Severity: CRITICAL** · **Blocks scalable/free multi-device hosting: YES**

| | |
|--|--|
| **Evidence** | `DATA_FILE` / `AUTH_FILE` under `DATA_DIR` (`94:96:server.ts`); `HOSTED_DEPLOYMENT_GUIDE.md` §5 still describes local JSON. |
| **Risk** | Free PaaS often uses **ephemeral disks** — data wiped on redeploy/sleep. |
| **Fix** | Mandatory before hosting: persistent volume **or** migrate to managed Postgres; migration plan for `ledger.json` → tables (owners, clients, filings, gst_*). |

#### F4.2 — Fresh install seed is empty (positive)  
**Severity: LOW** · **Blocks: NO**

| | |
|--|--|
| **Evidence** | `createInitialLedger` returns empty `clients` / `gstClients` (`507:513:server.ts`). |
| **Risk** | Low; older audits warned about demo seeds — current code is empty. |
| **Fix** | Keep empty; don’t reintroduce demo PII. |

---

### 5. Backup, encryption and disaster recovery

#### F5.1 — Encrypted backups implemented  
**Severity: LOW (positive control)** · **Blocks: NO** if keys escrowed

| | |
|--|--|
| **Evidence** | `backupLedgerFile` AES-GCM `.json.enc`, keep 10 (`623:678:server.ts`); `BACKUP_ENCRYPTION_KEY` docs in `.env.example` (`32:39:.env.example`). E2E Stage 7C / 65/65 suite green. |
| **Risk** | Key loss ⇒ backups unrecoverable (documented). |
| **Fix** | Offline escrow of backup + portal keys; scheduled restore drills on staging. |

#### F5.2 — No automated off-box backup / DR runbook enforced in app  
**Severity: HIGH** · **Blocks production go-live: YES** until ops filled

| | |
|--|--|
| **Evidence** | Retention is local `DATA_DIR/backups` only (`625:625:server.ts`). Guide checklist still open (`HOSTED_DEPLOYMENT_GUIDE.md` §8–10). |
| **Risk** | Disk failure / provider wipe loses ledger + local backups together. |
| **Fix** | Copy `.json.enc` + key escrow to separate storage; document RPO/RTO; test restore. |

#### F5.3 — Password-reset token file on disk  
**Severity: MEDIUM** · **Blocks: NO** if `/data` denied (done) and disk private

| | |
|--|--|
| **Evidence** | Token file under `DATA_DIR` (`98:98`, `371:384:server.ts`); HTTP deny for `/data` & `/data-e2e` before Vite/static (`2465:2467:server.ts`). |
| **Risk** | Anyone with disk access reads reset token during TTL. |
| **Fix** | Hosted: SMTP; tighten FS ACLs; short TTL already 15m (`105:105:server.ts`). |

---

### 6. API security and sensitive-data exposure

#### F6.1 — Portal secrets stripped from API (positive)  
**Severity: LOW (positive)** · **Blocks: NO**

| | |
|--|--|
| **Evidence** | `stripPublicSecrets` / `sanitizeLedgerForClient` (`749:768:server.ts`); reveal endpoints gated (`1425:1446:server.ts`). |
| **Risk** | Residual: reveal still available to the single admin session. |
| **Fix** | Audit logging on reveal; step-up auth for hosted. |

#### F6.2 — PII (PAN, names, phones) in every authenticated ledger payload  
**Severity: HIGH** · **Blocks public internet without TLS + access control: YES**

| | |
|--|--|
| **Evidence** | Full ledger JSON to client (`1344:1346:server.ts`). Exports include PAN (by design). |
| **Risk** | XSS/session theft = mass PII leak; legal/privacy exposure. |
| **Fix** | HTTPS everywhere; short sessions; CSP/helmet; minimize fields; consider field-level encryption for PAN at rest. |

#### F6.3 — `data/ledger.json` not gitignored  
**Severity: HIGH** · **Blocks unsafe git workflows: YES**

| | |
|--|--|
| **Evidence** | `.gitignore` lists `data/auth.json`, backups, tokens — **not** `data/ledger.json` (`.gitignore` `10:17`). |
| **Risk** | Accidental commit of live PII / financial data. |
| **Fix** | Add `data/ledger.json` to `.gitignore`; stop tracking; use empty sample fixture. |

#### F6.4 — No CORS package / same-origin assumption  
**Severity: MEDIUM** · **Blocks: NO** if UI and API same origin

| | |
|--|--|
| **Evidence** | No `cors` middleware in `server.ts` (grep); SPA served from same Express app (Vite/static). |
| **Risk** | Fine for monolith; breaks if frontend on another free subdomain without CORS. |
| **Fix** | Keep same-origin deploy; or explicit allowlist CORS. |

#### F6.5 — No security headers (Helmet/CSP)  
**Severity: MEDIUM** · **Blocks: preferred before public launch**

| | |
|--|--|
| **Evidence** | No helmet/CSP configuration in `server.ts`. |
| **Risk** | XSS impact amplified. |
| **Fix** | Add Helmet + CSP appropriate for Vite assets. |

---

### 7. HTTPS, cookies, CORS and deployment configuration

#### F7.1 — Cookie Secure / HttpOnly / SameSite present  
**Severity: LOW (positive with config)** · **Blocks: NO** if `COOKIE_SECURE=true` behind TLS

| | |
|--|--|
| **Evidence** | `HttpOnly; SameSite=Lax` + optional `Secure` (`143:151:server.ts`); auto rules (`124:140:server.ts`). |
| **Risk** | Mis-set `COOKIE_SECURE=false` on public HTTP leaks session. |
| **Fix** | Hosted: `COOKIE_SECURE=true`, `TRUST_PROXY=1` only behind known proxy (`116:116`, `1009:1011:server.ts`). |

#### F7.2 — Default bind is loopback  
**Severity: MEDIUM** · **Blocks phone access until hosted correctly**

| | |
|--|--|
| **Evidence** | `HOST` default `127.0.0.1` (`101:101:server.ts`); warn on `0.0.0.0` (`2484:2486:server.ts`). |
| **Risk** | Phones cannot reach loopback; binding `0.0.0.0` without TLS/firewall is dangerous. |
| **Fix** | Follow `HOSTED_DEPLOYMENT_GUIDE.md` §1–3: TLS edge → private Node. |

#### F7.3 — Free subdomain HTTPS is possible; app still needs persistent disk  
**Severity: CRITICAL (ops)** · **Blocks naive free PaaS: YES**

| | |
|--|--|
| **Evidence** | Guide assumes VM/proxy + durable `data/` (`HOSTED_DEPLOYMENT_GUIDE.md` §1–5). |
| **Risk** | Render/Railway/Fly free tiers often ephemeral FS or sleep — data loss. |
| **Fix** | Provider with **persistent volume** or external DB; accept sleep limits for free tier. |

---

### 8. Environment variables and secret handling

#### F8.1 — Secrets documented; `.env` gitignored  
**Severity: LOW (positive)** · **Blocks: NO** if operators follow docs

| | |
|--|--|
| **Evidence** | `.env.example` documents keys (`1:43:.env.example`); `.gitignore` `.env*` (`7:9:.gitignore`). |
| **Risk** | Keys only in `.env` on a free host without secrets UI get lost on redeploy. |
| **Fix** | Platform secret store; never bake keys into images. |

#### F8.2 — Two required encryption keys  
**Severity: HIGH** · **Blocks production without escrow: YES**

| | |
|--|--|
| **Evidence** | Portal key required for portal passwords (`783:827:server.ts` region); backup key required or backup fails closed (`601:601:server.ts`). |
| **Risk** | Lost keys = cannot reveal portals / cannot restore `.json.enc`. |
| **Fix** | Dual offline backups of both keys; rotation runbook. |

---

### 9. Browser and mobile compatibility

#### F9.1 — E2E covers Desktop Chromium only  
**Severity: HIGH** · **Blocks claiming mobile-ready: YES**

| | |
|--|--|
| **Evidence** | Playwright `projects` → Desktop Chrome only (`31:36:playwright.config.ts`). Viewport meta exists (`4:4:index.html`). |
| **Risk** | iPhone Safari / Android Chrome quirks (cookie `Secure`, viewport, file download) unproven. |
| **Fix** | Add WebKit/mobile projects; real-device UAT on staging HTTPS. |

#### F9.2 — Responsive UI likely OK, not certified  
**Severity: MEDIUM** · **Blocks: soft**

| | |
|--|--|
| **Evidence** | Tailwind responsive classes used widely; manual checklist only. |
| **Risk** | Dense tables/modals hard on phones. |
| **Fix** | Phone UAT checklist for IT/GST sheets, login, export. |

---

### 10. Logging, monitoring and error handling

#### F10.1 — Console logging only; no metrics/alerts  
**Severity: HIGH** · **Blocks production ops: YES**

| | |
|--|--|
| **Evidence** | `console.info/warn/error/log` for security/import/listen (`1121`, `1965`, `2492:2494:server.ts`). No APM/health alerting beyond `/api/health`. |
| **Risk** | Silent outages; no 429/5xx alerts. |
| **Fix** | Structured logs to platform; uptime on `/api/health`; alert on crash/disk. |

#### F10.2 — Some import failures log errors (good); stacks must stay free of secrets  
**Severity: LOW** · **Blocks: NO** with continued discipline

| | |
|--|--|
| **Evidence** | `console.error('IT import failed', err)` (`1965:server.ts`). |
| **Risk** | Mis-logging could leak paths/PII. |
| **Fix** | Sanitize error logs; never log tokens/keys/passwords. |

---

### 11. Build, tests and SonarQube status

#### F11.1 — Strong automated quality bar (positive)  
**Severity: LOW (positive)** · **Blocks: NO**

| | |
|--|--|
| **Evidence** | Operator: unit **81/81**, E2E **65/65**, Sonar QG **PASSED**; scripts in `package.json` (`18:23:package.json`). |
| **Risk** | Quality ≠ multi-tenant readiness. |
| **Fix** | Keep CI green; add mobile browsers later. |

#### F11.2 — `npm start` runs `node server.ts`  
**Severity: MEDIUM** · **Blocks naive Node host: YES**

| | |
|--|--|
| **Evidence** | `"start": "node server.ts"` (`8:8:package.json`) while source is TypeScript (`server.ts`). Dev uses `tsx` (`7:7:package.json`). |
| **Risk** | Production start fails unless host uses `tsx`/compile step. |
| **Fix** | Compile to JS or `node --import tsx` / change start script; document host build. |

#### F11.3 — Vite `__dirname` warning  
**Severity: LOW** · **Blocks: NO**

| | |
|--|--|
| **Evidence** | Observed in E2E webServer logs; `vite.config.ts` uses `__dirname`. |
| **Risk** | Future Vite breakage. |
| **Fix** | Migrate to `import.meta.dirname` when convenient. |

---

### 12. Hosting readiness and free-subdomain options

#### F12.1 — Architecture mismatch with free multi-device goals  
**Severity: CRITICAL** · **Blocks intended deployment: YES**

| | |
|--|--|
| **Evidence** | Combined F1.1, F1.3, F2.1, F3.1, F4.1. |
| **Risk** | Data loss, lost updates, shared PII, session breakage. |
| **Fix** | Either (A) **two separate deployments** (one owner each) with persistent disk, or (B) redesign multi-tenant DB + sessions before one shared URL. |

#### F12.2 — Free HTTPS subdomain options (guidance only)

| Provider | Free HTTPS subdomain | Fit for this app |
|----------|----------------------|------------------|
| **Render** | `*.onrender.com` | Needs **persistent disk** (paid) or external DB; free web service disk is ephemeral / sleeps |
| **Railway** | `*.up.railway.app` | Trial/limits; use volume or DB |
| **Fly.io** | `*.fly.dev` | Possible with volume; not truly “always free” at scale |
| **Cyclic / Glitch-class** | varies | Poor for durable JSON |
| **Cloudflare Tunnel + home PC** | trycloudflare / named tunnel | Possible for single writer; not two-owner isolation |

**None** of these fix missing multi-user isolation by themselves.

#### F12.3 — Hosted checklist still incomplete  
**Severity: HIGH** · **Blocks go-live: YES**

| | |
|--|--|
| **Evidence** | Open items in `HOSTED_DEPLOYMENT_GUIDE.md` §10; `PRODUCTION_READINESS_CHECKLIST.md` D1–D5. |
| **Risk** | Deploy without TLS/secrets/backups. |
| **Fix** | Complete guide checklist before DNS cutover. |

---

## Summary matrix

| ID | Area | Severity | Blocks hosting for stated goal? |
|----|------|----------|----------------------------------|
| F1.1 | Single admin | CRITICAL | YES (two owners) |
| F1.2 | File reset / no SMTP | HIGH | YES (public hosted) |
| F1.3 | In-memory sessions | CRITICAL | YES (multi-device/instance) |
| F2.1 | No data isolation | CRITICAL | YES (two owners) |
| F2.2 | Auth’d full restore | HIGH | YES (ops) |
| F3.1 | JSON race | CRITICAL | YES (4 devices) |
| F3.2 | In-memory rate limit | MEDIUM | Multi-instance |
| F4.1 | No DB / ephemeral risk | CRITICAL | YES (free PaaS) |
| F4.2 | Empty seed | LOW | NO |
| F5.1 | Encrypted backups | LOW+ | NO if escrow |
| F5.2 | No off-box DR | HIGH | YES |
| F5.3 | Reset file on disk | MEDIUM | Soft |
| F6.1 | Strip secrets | LOW+ | NO |
| F6.2 | PII in API | HIGH | Without TLS/ACL |
| F6.3 | ledger.json trackable | HIGH | Git risk |
| F6.4 | No CORS | MEDIUM | If split origin |
| F6.5 | No Helmet/CSP | MEDIUM | Soft |
| F7.1 | Cookie flags | LOW+ | Config |
| F7.2 | Loopback default | MEDIUM | Soft |
| F7.3 | Free PaaS disk | CRITICAL | YES |
| F8.1 | .env hygiene | LOW+ | Ops |
| F8.2 | Key escrow | HIGH | YES |
| F9.1 | Chromium-only E2E | HIGH | Mobile claim |
| F9.2 | Responsive uncertified | MEDIUM | Soft |
| F10.1 | No monitoring | HIGH | Ops |
| F10.2 | Error logging | LOW | Discipline |
| F11.1 | Tests + Sonar | LOW+ | NO |
| F11.2 | `node server.ts` start | MEDIUM | YES naive start |
| F11.3 | Vite warning | LOW | NO |
| F12.1 | Goal mismatch | CRITICAL | YES |
| F12.2 | Free host options | — | Guidance |
| F12.3 | Hosted checklist | HIGH | YES |

---

## Recommended path (no code changes in this audit)

1. **Decide product model:** (A) two **separate** single-admin deployments, or (B) build multi-tenant DB + users.  
2. If A: one persistent volume each, `COOKIE_SECURE=true`, TLS subdomain, SMTP or operator-assisted reset, key escrow, ignore/stop tracking `ledger.json`.  
3. If B: schema + authz + shared sessions **before** any public URL.  
4. Do **not** put both owners on one JSON file on a free ephemeral host.  
5. Keep unit/E2E/Sonar gates; add WebKit/mobile E2E before claiming phone support.

---

## What this audit did not do

- Edit code or config  
- Run migrations or deploys  
- Read live secrets, `.env` values, or token/key contents  
- Commit / push / branch changes  

*End of PRODUCTION_READINESS_AUDIT.md*
