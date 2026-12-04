# Stage 0 — Test Data Isolation Report

**Date:** 2026-11-20  
**Scope:** DATA_DIR configuration + isolated `data-e2e/` + safety guards  
**Playwright:** Not installed (by design)  
**Commits / push:** None  

---

## 1. Files changed

| Path | Change |
|------|--------|
| `server.ts` | `resolveDataDir()`; `DATA_DIR` / `E2E_ISOLATION` env; fail-closed E2E guard; startup `[storage] DATA_DIR=…` log |
| `.gitignore` | Ignore `data-e2e/` and `.env.e2e` |
| `.env.example` | Document `DATA_DIR` / `E2E_ISOLATION` |
| `.env.e2e.example` | Sample E2E env (PORT 3100, `./data-e2e`) |
| `package.json` | Scripts: `e2e:prepare`, `e2e:assert-isolation`, `e2e:stage0-verify` |
| `scripts/e2e-prepare-data-dir.mjs` | Create fake admin + empty ledger under `data-e2e/` (no live copy) |
| `scripts/e2e-assert-isolation.mjs` | Pre-test fail-closed isolation checks |
| `scripts/e2e-stage0-regression.mjs` | Isolation + live hash regression |
| `scripts/e2e-stage0-server-smoke.mjs` | Process-level refuse / isolated listen smoke |
| `scripts/fixtures/e2e-dummy-client.json` | Optional fake client fixture (not auto-loaded) |
| `data-e2e/` | Created locally (gitignored) |

**Not modified:** UI, business logic beyond storage path resolution, `main`/`dev` remote branches, live `data/` contents, security policies.

---

## 2. DATA_DIR configuration behaviour

| Condition | Result |
|-----------|--------|
| `DATA_DIR` unset, `E2E_ISOLATION` unset/false | **Default:** `<app>/data` (same as historical hardcode) |
| `DATA_DIR` set, isolation off | Resolved absolute path used |
| `E2E_ISOLATION=1` and `DATA_DIR` unset | **Refuse start** (`process.exit(1)`) — no fallback to live `data/` |
| `E2E_ISOLATION=1` and basename ≠ `data-e2e` | **Refuse start** |
| `E2E_ISOLATION=1` and path equals live `data/` | **Refuse start** |
| `E2E_ISOLATION=1` and `DATA_DIR` → `…/data-e2e` | Use isolated directory |

Paths are resolved with `path.resolve` before storage init (`ledger.json`, `auth.json`, reset token, backups).

---

## 3. Test directory location

```text
Associate_application/data-e2e/
  E2E_ISOLATION_MARKER.txt
  auth.json          ← fake admin only (e2e.tester@example.com)
  ledger.json        ← empty clients / gstClients
  backups/           ← separate from data/backups/
```

- **No copy** of live ledger or auth into `data-e2e/`.
- Fake PAN / portal material only in optional fixture `scripts/fixtures/e2e-dummy-client.json` (`AAAAA0000A`, etc.).
- Prepare: `npm run e2e:prepare`  
- Assert before tests: `DATA_DIR=./data-e2e E2E_ISOLATION=1 npm run e2e:assert-isolation`  
- Full Stage 0 verify: `npm run e2e:stage0-verify`

Default E2E credentials (local/test only): `e2e.tester@example.com` / `E2eTest@Pass123!` (overridable via `E2E_EMAIL` / `E2E_PASSWORD` during prepare).

---

## 4. Isolation verification results

| Check | Result |
|-------|--------|
| Default resolves to live `data/` | PASS |
| Prepare creates `data-e2e` without copying live | PASS |
| Assert requires basename `data-e2e` + `E2E_ISOLATION=1` | PASS |
| Assert rejects `DATA_DIR=./data` under isolation | PASS |
| Server exits if isolation on + `DATA_DIR` unset | PASS |
| Server exits if isolation on + `DATA_DIR=./data` | PASS |
| Server starts with `DATA_DIR=./data-e2e` and logs path | PASS |
| Isolated auth/ledger/backup writes do not change live hashes | PASS |

---

## 5. Evidence — live files unchanged

SHA-256 **before and after** Stage 0 prepare / regression / server smoke:

| File | SHA-256 |
|------|---------|
| `data/ledger.json` | `4ec3bc2fee61344e8f4123d74605850a46754640a5a57d42e01ef9e1d045cc86` |
| `data/auth.json` | `ac3319749207d0199b1e3c8dbbdd1913e593a33eaebd0ba69baf3dde49393083` |

Live `data/backups/` tree unchanged (0 files before/after during regression).

---

## 6. Remaining risks

1. **Manual misconfiguration:** With `E2E_ISOLATION` *unset*, an operator can still set `DATA_DIR` to the live folder (or any path). Isolation is mandatory for automated E2E via `E2E_ISOLATION=1` + assert script; normal app default remains `./data`.
2. **Relative `DATA_DIR` depends on process cwd** — start the server from the app root (same as today for other relative envs).
3. **Existing Phase QA scripts** still target whatever server is listening; they must not be pointed at a process using live `data/` for destructive suites. Stage 0 does not rewrite those scripts.
4. **Playwright not yet present** — browser E2E must wait for Stage 1 approval; until then, rely on `e2e:assert-isolation` before any future runner.
5. **`data-e2e/` is local/gitignored** — each machine must run `e2e:prepare` before isolated runs.

---

## 7. Stop point

**Stage 0 complete.** Awaiting approval before Playwright install / browser automation (Stage 1+).
