# TypeScript Final Remediation Report

**Date:** 2026-12-09  
**Branch:** `feature/local-work` (unchanged)  
**Scope:** Fix all remaining `npm run lint` (`tsc --noEmit`) errors without weakening types, tests, Sonar settings, or runtime behavior.

---

## 1. Initial exact TypeScript errors

Captured from `npm run lint` before fixes (complete compiler output):

| File | Error |
|------|--------|
| `e2e/security-login-ratelimit.spec.ts(71,23)` | TS18047: `'last429' is possibly 'null'` |
| `e2e/security-login-ratelimit.spec.ts(72,23)` | TS18047: `'last429' is possibly 'null'` |
| `src/App.tsx(1350,13)` | TS2322: `Type 'unknown' is not assignable to type 'number \| undefined'` (`pendingPaymentsCount`) |
| `tests/pg-auth/helpers/pgAuthHttpServer.ts(33,17)` | TS2352: invalid cast `ChildProcessByStdio<null, Readable, Readable>` → `ChildProcessWithoutNullStreams` (stdin `null` vs `Writable`) |
| `tests/unit/gstFyDashboardTotals.test.ts` (5×) | TS2741: payment fixtures missing required `createdAt` on `GstPaymentEntry` |
| `tests/unit/importEngine.test.ts(405,24)` | TS2739: incomplete `ParsedGstFiling` (`month`, `total`, `totalImported`, `sourceRow`) |
| `tests/unit/importEngine.test.ts(652,9)` | TS2741: ledger `GstMonthlyFiling` missing `month` |
| `tests/unit/ledgerPgImport.test.ts(664,40)` / `(709,40)` | TS2339: `usesPaymentAccounting` missing from JSDoc-typed `perCompany` |
| `tests/unit/passwordResetStore.test.ts(43,26)` | TS2322: mock `query` returns incomplete `QueryResult` (missing `command`, `oid`, `fields`) |
| `tests/unit/pgAuthFixturesCleanup.test.ts` (5×) | TS2345: mock clients not assignable to `DbClient` (same incomplete `QueryResult`) |
| `tests/unit/sonarNewCoverageBoost.test.ts(36,3)` | TS2322: `referenceNumber` optional/`undefined` vs required `string` on `ClientRecord` |
| `tests/unit/sonarNewCoverageBoost.test.ts(160–162)` | TS2353: `level` / `code` are not `ImportIssue` properties |
| `tests/unit/sonarQgRemediation.test.ts(257,…)` | TS2352 / TS2493: unsafe cast on empty `vi.fn()` mock call tuple |
| `tests/unit/summaryUtils.test.ts(251,15)` | TS2741: payment fixture missing `createdAt` |

After first-pass fixes, two follow-on errors were also cleared:

- `src/App.tsx`: `unallocatedReceived` possibly `undefined` after shared `DashboardTotals` typing
- `tests/unit/importEngine.test.ts`: `ParsedGstCompany` missing `password` and `gstin`

---

## 2. Root cause and fix per error

### `src/App.tsx` — `pendingPaymentsCount` / `unallocatedReceived`

**Cause:** `totals` was a heterogeneous inferred union (`overallTotals` without `pendingPaymentsCount`, IT/GST summaries with it). Using `'pendingPaymentsCount' in totals` left the property typed as `unknown`.

**Fix:** Introduced an explicit `DashboardTotals` type with optional `pendingPaymentsCount` and `unallocatedReceived`. Annotated the related `useMemo` returns and `totals` with that type. Pass `totals.pendingPaymentsCount` directly; use `?? 0` where `unallocatedReceived` is compared/formatted. Runtime values unchanged.

### `e2e/security-login-ratelimit.spec.ts` — possible null

**Cause:** After `last429 = await res.json()`, TypeScript still treated `last429` as nullable because the outer binding is `| null`.

**Fix:** Bind the JSON body to a local non-null `body` and assert against `body`; still assign `last429 = body` for later use. Assertions preserved.

### `tests/pg-auth/helpers/pgAuthHttpServer.ts` — ChildProcess cast

**Cause:** `stdio: ['ignore', 'pipe', 'pipe']` yields stdin `null`, which is incompatible with `ChildProcessWithoutNullStreams`.

**Fix:** Type as `ChildProcess`, guard `child.stderr` before use, and throw if stderr is unavailable. No cast.

### GST payment fixtures (`gstFyDashboardTotals`, `summaryUtils`)

**Cause:** `GstPaymentEntry.createdAt` is required on the production interface; fixtures omitted it.

**Fix:** Added synthetic `createdAt` ISO timestamps on each payment object. Assertions unchanged.

### `tests/unit/importEngine.test.ts` — incomplete GST fixtures

**Cause:** Fixtures did not match `ParsedGstFiling` / `ParsedGstCompany` / `GstMonthlyFiling`.

**Fix:** Completed synthetic fields (`month`, `total`, `totalImported`, `sourceRow`, `password`, `gstin`) so fixtures match production types. Test intent unchanged (validation still rejects empty company identity).

### `scripts/ledger-pg-shared.mjs` — `usesPaymentAccounting`

**Cause:** Runtime already sets `usesPaymentAccounting` on `perCompany`, but the JSDoc type omitted it, so `tsc` rejected property access in unit tests.

**Fix:** Extended the JSDoc `perCompany` type with `usesPaymentAccounting: boolean`. No runtime logic change.

### `tests/unit/passwordResetStore.test.ts` — mock `DbClient`

**Cause:** Mocks returned `{ rows, rowCount }` only; `DbClient.query` requires `pg.QueryResult`.

**Fix:** Added `queryResult()` helper returning a full `QueryResult`, typed the mock client as `DbClient & { release }`, and wrapped handler partials into complete results. All existing assertions kept.

### `tests/unit/pgAuthFixturesCleanup.test.ts` — mock `DbClient` / `DbPool`

**Cause:** Same incomplete `QueryResult`; also used `pool as any`.

**Fix:** Exported `DbClient` / `DbPool` from `pgAuthFixtures.ts`. Built typed mocks with full `QueryResult` helpers and removed `as any`. Assertions preserved.

### `tests/unit/sonarNewCoverageBoost.test.ts`

**Cause:** `client()` helper omitted required `referenceNumber`; `summarizeImportIssues` fixtures used non-existent `ImportIssue` fields (`level`/`code`).

**Fix:** Default `referenceNumber: ''`. Built valid `ImportIssue` objects (`kind`, `row`, `rows`, `record`, `field`, `message`). Truncation assertion unchanged.

### `tests/unit/sonarQgRemediation.test.ts`

**Cause:** Untyped `vi.fn()` produced empty call tuples; values were forced with unsafe casts / `as unknown as DbPool`.

**Fix:** Typed `DbPool` doubles that record `{ text, values }` in an array and return a full `QueryResult`-shaped object. Assert on recorded values without casts.

---

## 3. Files changed during this cycle

| File | Change |
|------|--------|
| `src/App.tsx` | `DashboardTotals` typing; safe `pendingPaymentsCount` / `unallocatedReceived` access |
| `e2e/security-login-ratelimit.spec.ts` | Non-null local body for 429 JSON |
| `tests/pg-auth/helpers/pgAuthHttpServer.ts` | Correct `ChildProcess` + stderr guard |
| `tests/pg-auth/helpers/pgAuthFixtures.ts` | Export `DbClient` / `DbPool` |
| `scripts/ledger-pg-shared.mjs` | JSDoc includes `usesPaymentAccounting` |
| `tests/unit/gstFyDashboardTotals.test.ts` | `createdAt` on payment fixtures |
| `tests/unit/summaryUtils.test.ts` | `createdAt` on payment fixture |
| `tests/unit/importEngine.test.ts` | Complete `ParsedGst*` / `GstMonthlyFiling` fixtures |
| `tests/unit/passwordResetStore.test.ts` | Typed `QueryResult` mock pool |
| `tests/unit/pgAuthFixturesCleanup.test.ts` | Typed mocks; removed `any` |
| `tests/unit/sonarNewCoverageBoost.test.ts` | `referenceNumber` + real `ImportIssue` fixtures |
| `tests/unit/sonarQgRemediation.test.ts` | Typed audit-store pool double |

**New report file:** `TYPESCRIPT_FINAL_REMEDIATION_REPORT.md` (this file).

---

## 4. Lint result

```
npm run lint  →  tsc --noEmit
Exit code: 0
(no TypeScript errors)
```

---

## 5. Unit test result

```
npm run test:unit
Test Files  91 passed (91)
Tests       931 passed | 4 skipped (935)
Duration    ~18.22s
Exit code: 0
```

---

## 6. Coverage result

```
npm run test:coverage
Exit code: 0

Coverage summary:
  Statements : 87.93% (7257/8253)
  Branches   : 76.21% (5085/6672)
  Functions  : 90.66% (1166/1286)
  Lines      : 90.32% (6545/7246)
```

---

## 7. Build result

```
npm run build  →  vite build && node scripts/build-server.mjs
Exit code: 0
Client build OK; server.mjs written.
Non-blocking notes only:
  - Vite configLoader native warning about __dirname
  - Chunk size > 500 kB advisory
```

---

## 8. Electron verification result

```
npm run electron:verify
Exit code: 0
{ "ok": true, results: [
  "packaged missing URL → setup reason",
  "packaged HTTP rejected",
  "packaged HTTPS accepted",
  "Electron launched against mock …",
  "Electron setup page launch OK"
]}
```

---

## 9. Remaining errors or warnings

- **TypeScript:** none (`tsc --noEmit` clean).
- **Build advisories only:** Vite native configLoader warning; large JS chunk size warning. Neither fails the build.
- **No remaining test failures** in unit / coverage / electron verify.

---

## 10. Safety confirmations

- Did **not** read, modify, or delete `data/ledger.json` or `data/auth.json` during this cycle (pre-existing dirty status of `data/ledger.json` was left untouched).
- Did **not** read or modify any `.env` files (pre-existing `.env.example` dirty status left untouched).
- Did **not** connect to PostgreSQL or run migrations.
- Did **not** change owner accounts, passwords, sessions, production settings, or GCP resources.
- Did **not** use live data as fixtures; only synthetic values.
- Did **not** use `any`, `@ts-ignore`, `@ts-nocheck`, or weakened `tsconfig` / Sonar thresholds to silence errors.
- Did **not** stage, commit, push, merge, switch branches, reset, stash, restore, rebase, or clean.
- Branch remained **`feature/local-work`**.
- All pre-existing modified and untracked files were preserved; this cycle only added/edited the remediation files listed above (plus this report).
