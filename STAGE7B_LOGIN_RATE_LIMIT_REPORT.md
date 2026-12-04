# Stage 7B — Login Rate Limiting Report

**Date:** 2026-11-20  
**Scope:** Protect `POST /api/auth/login` against brute-force guessing without permanent admin lockout  
**Environment:** `DATA_DIR=data-e2e`, `E2E_ISOLATION=1`  
**Commits / push / deploy:** None  
**UI / password policy / GST / ledger:** Unchanged  

---

## 1. Root cause

Stage 5 documented that **forgot-password** (5 / 15 min) and **reset-password** (10 / 15 min) used `allowRateLimit`, but **login had no rate limit**. An attacker could attempt unlimited password guesses against the single admin account.

---

## 2. Proposed approach (recorded before implementation)

| Decision | Choice |
|----------|--------|
| Reuse | Existing in-memory `rateLimitBuckets` + helpers; no new dependencies |
| When to count | **Failed** logins only (successful login does not deplete budget) |
| Keys | Dual: `login-ip:{ip}` **and** `login-account:{normalizedEmail}` |
| Lockout | Temporary sliding window only — **no permanent lockout** |
| Admin recovery | Successful login **clears** the account failure bucket |
| Errors | Keep generic `Invalid email or password.` (no enumeration) |
| Over-limit | HTTP **429** + `Retry-After` header + `retryAfterSec` body field |
| IP trust | New `requestClientIp()` — honour `X-Forwarded-For` **only** if `TRUST_PROXY=1` |
| Existing limits | Forgot/reset unchanged (still use `allowRateLimit` / `clientKey`) |

---

## 3. Rate-limiting strategy and thresholds

### Production defaults

| Key | Max failed attempts | Window |
|-----|---------------------|--------|
| `login-ip:{ip}` | **20** | **15 minutes** |
| `login-account:{email}` | **10** | **15 minutes** |

Either key exceeding its limit → **429**.

Env overrides (for isolated E2E only):

- `LOGIN_RATE_IP_MAX`
- `LOGIN_RATE_ACCOUNT_MAX`
- `LOGIN_RATE_WINDOW_MS`

### E2E harness overrides (`e2e:server` / Playwright `webServer`)

| Variable | E2E value | Purpose |
|----------|-----------|---------|
| `TRUST_PROXY` | `1` | Allow TEST-NET `X-Forwarded-For` differentiation |
| `LOGIN_RATE_IP_MAX` | `5` | Faster exhaustion tests |
| `LOGIN_RATE_ACCOUNT_MAX` | `5` | Faster exhaustion tests |
| `LOGIN_RATE_WINDOW_MS` | `3000` | Window-expiry test without 15 min wait |

### Behaviour notes

- Failed attempt → record both IP and account keys.  
- Success → `clearRateLimitKey(accountKey)`; IP bucket left as-is (limits spray volume).  
- Unknown emails use the same generic 401 and still consume budgets (no existence oracle).

---

## 4. Files changed

| File | Change |
|------|--------|
| `server.ts` | `requestClientIp`, peek/record/clear/retry helpers; login dual-key rate limit; `clientKey` uses trusted IP helper |
| `scripts/e2e-start-server.mjs` | E2E env for TRUST_PROXY + login rate overrides |
| `playwright.config.ts` | Same E2E env on webServer |
| `scripts/e2e-stage5-config-inspect.mjs` | Assert login rate limit present; XFF gated by TRUST_PROXY |
| `e2e/security-login-ratelimit.spec.ts` | **New** Stage 7B tests |
| `STAGE7B_LOGIN_RATE_LIMIT_REPORT.md` | This report |

---

## 5. Test results

```bash
npx playwright test e2e/security-login-ratelimit.spec.ts e2e/auth.smoke.spec.ts e2e/security-auth.spec.ts
npm run e2e:stage5-config
```

| Suite | Passed | Failed |
|-------|--------|--------|
| Stage 7B login rate limit | **9** (covers requirements 1–10) | 0 |
| Stage 1 auth smoke | **6** | 0 |
| Stage 5A auth/session | **6** | 0 |
| Config inspect | **15** PASS | 0 |
| **Total Playwright this run** | **21** | **0** |

Runtime: ~37.1s.

### Requirement mapping

| # | Requirement | Result |
|---|-------------|--------|
| 1 | Normal successful login | PASS |
| 2 | Incorrect password | PASS (401 generic) |
| 3 | Rate limit reached | PASS |
| 4 | Requests after limit | PASS (429) |
| 5 | Retry after window expires | PASS |
| 6 | Different IP addresses | PASS (TEST-NET XFF) |
| 7 | Different account identifiers | PASS |
| 8 | Generic errors / no enumeration | PASS |
| 9 | Forgot rate limit still works | PASS |
| 10 | Auth/session regression | PASS |

---

## 6. Limitations

1. **In-memory buckets** — cleared on process restart; not shared across multiple Node instances / hosts. Multi-instance deployments need a shared store (Redis, etc.) later.  
2. **Temporary soft lockout** — an attacker who knows the admin email can still force a short account-key cooldown (default 10 failures / 15 min). Mitigated by: temporary window, clear-on-success, and separate IP budget. Not a permanent lockout DoS.  
3. **Without `TRUST_PROXY=1`**, all clients behind a NAT share one IP budget (by design — forwarded headers are not trusted blindly).  
4. **E2E uses shorter/lower limits** than production defaults — production operators should rely on the 20/10/15min defaults unless they intentionally override env.  
5. Backup encryption and other remediations were **not** started (per Stage 7B scope).

---

## 7. Live-data isolation evidence

| Check | Result |
|-------|--------|
| Suite used `DATA_DIR=data-e2e` + `E2E_ISOLATION=1` | Yes |
| Live auth/ledger not modified for rate-limit state (memory only) | Yes |
| No migration / auth password rewrite | Yes |

| File | SHA-256 (unchanged) |
|------|---------------------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

---

## 8. Stop point

**Stage 7B complete.** Awaiting approval before backup encryption or any further remediation.
