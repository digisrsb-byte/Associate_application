# BUG REMEDIATION AUDIT

**Project:** Associate_application (IT GST Management Application)  
**Scope:** All 8 currently open SonarQube Bugs (MAJOR)  
**Date:** 23 November 2026  
**Mode:** Read-only investigation plus a **proposal-only** patch addendum (section 8). No application, data, Docker, environment, or Git changes. No issue suppression. No fixes implemented.

Sources: current source at the listed paths/lines, plus Sonar UI screenshots (identical-ternary and unhandled-promise messages). Rule IDs below match the prior Sonar issue extract (`typescript:S9383`, `S3923`, `S3981`). The UI wording for B1/B2 is the Promise-must-be-handled rule (also published as `typescript:S6544` in some analyzer versions).

---

## Executive summary

None of the 8 open bugs sit on the server write path, ledger JSON, GST/IT balance formulas, or Excel **All Data** / **Client Summary** import that creates or updates client records.

| ID | File | Line | Rule | Sonar severity | Business impact | Affects records / GST / IT / balances / reports? |
|----|------|------|------|----------------|-----------------|--------------------------------------------------|
| B1 | `src/App.tsx` | 145 | S9383 / S6544 | MAJOR | Low (session bootstrap UX) | No stored records. Auth *status* fetch only. |
| B2 | `src/components/LoginPage.tsx` | 56 | S9383 / S6544 | MAJOR | Low (first-admin bootstrap UX) | No stored records. Setup-status fetch only. |
| B3 | `src/components/ContinuousSheetTable.tsx` | 454 | S3923 | MAJOR | Very low (IT year header CSS) | Display only. Totals still from `computeClientTotals`. |
| B4 | `src/components/ContinuousSheetTable.tsx` | 464 | S3923 | MAJOR | Very low (CURRENT badge CSS) | Display only. |
| B5 | `src/components/GstSheetTable.tsx` | 472 | S3923 | MAJOR | Very low (GST CURRENT badge CSS) | Display only. GST totals unchanged. |
| B6 | `src/components/MobileSummaryView.tsx` | 622 | S3923 | MAJOR | Very low (name-cell CSS) | Display only. Counts/amounts unchanged. |
| B7 | `src/components/OverallDashboard.tsx` | 166 | S3923 | MAJOR | Low (compact ₹…L label) | Display rounding only. KPI/ledger numbers use other formatters. |
| B8 | `src/utils/excelImport.ts` | 1100 | S3981 | MAJOR | Low (Review Needed UI grouping) | **Does not write** clients, filings, fees, GST, or IT balances. |

**Safest batch principle:** collapse dead branches and mark floating promises without changing control flow, rounding, import payloads, or auth state transitions.

---

## 1. Inventory (exact paths and lines)

Matches the eight OPEN Bug cards:

1. `src/components/ContinuousSheetTable.tsx` **L454** — identical ternary CSS (year column header).  
2. `src/components/OverallDashboard.tsx` **L166** — identical `toFixed(1)` on both sides.  
3. `src/components/ContinuousSheetTable.tsx` **L464** — identical CURRENT-badge CSS.  
4. `src/App.tsx` **L145** — async IIFE in `useEffect` not handled as a Promise.  
5. `src/utils/excelImport.ts` **L1100** — `current.rows.length >= 0` is always true.  
6. `src/components/MobileSummaryView.tsx` **L622** — identical name-span CSS.  
7. `src/components/GstSheetTable.tsx` **L472** — identical CURRENT-badge CSS.  
8. `src/components/LoginPage.tsx` **L56** — async IIFE in `useEffect` not handled as a Promise.

---

## 2. Per-issue analysis

### B1 — Unhandled Promise in session bootstrap

**Location:** `src/App.tsx` L143–175  
**Root cause:** `useEffect` starts `(async () => { … })()` and ignores the returned Promise. Sonar requires `await`, `.then` with a rejection handler, `.catch`, or an explicit `void` operator. The body already wraps `await apiFetch('/api/auth/me')` in `try/catch` and uses a `cancelled` flag. A second effect (L177–181) already uses `void fetchLedger()` correctly.

**Severity:** Sonar MAJOR. Business: **Low**.  
**Financial / records:** Does not compute fees, received, outstanding, GST, or IT. On 401/error it only sets `loggedOut` and stops loading. Ledger load is a separate `void fetchLedger()` after `authStatus === 'loggedIn'`.

**Safest fix:** Keep the inner `try/catch` and `cancelled` logic. Prefix the IIFE with `void` and attach `.catch(() => {})` *or* extract a named async function and call `void loadMe()`. Do **not** change cookie handling, 401 behaviour, or when `fetchLedger` runs.

**Do not:** Swallow `/api/auth/me` failures by treating the user as logged in; do not drop the `cancelled` guard (Strict Mode double-mount).

---

### B2 — Unhandled Promise on login setup-status

**Location:** `src/components/LoginPage.tsx` L54–75  
**Root cause:** Same floating async IIFE. Fetches `GET /api/auth/setup-status` and, if `bootstrapRequired`, switches mode to `'bootstrap'`. Errors are already ignored so the login form still renders.

**Severity:** Sonar MAJOR. Business: **Low**.  
**Financial / records:** No ledger access. Worst case today is an unhandled-rejection *if* something escaped `try/catch` (it currently does not). Functional risk if a future edit removes the `catch` without handling the Promise.

**Safest fix:** Same as B1: `void (async () => { … })().catch(() => {})`. Do **not** change bootstrap API, login rate limit, or password-reset flows.

---

### B3 — Identical CSS branches on IT year header

**Location:** `src/components/ContinuousSheetTable.tsx` L451–457

```text
isCurrentCol && !showAllYears
  ? 'bg-[var(--navy-900)] text-white border-[var(--gold)]'
  : isCurrentCol
    ? 'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'  // same as else
    : 'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'
```

**Root cause:** Nested ternary `isCurrentCol ? A : A`. The **outer** gold-border branch for “current year, not all-years view” is distinct and is **not** the bug. The inner pair is dead.

**Severity:** Sonar MAJOR. Business: **Very low (visual)**.  
**Financial / records:** Header `className` only. Row money cells still use `computeClientTotals` / `computeBalance` from `ledgerUtils.ts`.

**Safest fix:** Drop the inner ternary:

```text
isCurrentCol && !showAllYears
  ? 'bg-[var(--navy-900)] text-white border-[var(--gold)]'
  : 'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'
```

That matches `GstSheetTable.tsx` L461–465 (already a two-way ternary). Optional later product change: distinct “current year in All years” styling — only after a visual sign-off; that would be a **behaviour change**, not the safest Sonar fix.

---

### B4 — Identical CSS on IT CURRENT badge

**Location:** `src/components/ContinuousSheetTable.tsx` L463–467

```text
!showAllYears
  ? 'bg-[var(--navy-900)] text-white'
  : 'bg-[var(--navy-900)] text-white'
```

**Root cause:** Both branches identical. The badge still only renders when `isCurrentCol`.

**Severity:** Sonar MAJOR. Business: **Very low**.  
**Financial / records:** None.

**Safest fix:** Single class string `'bg-[var(--navy-900)] text-white'`.

---

### B5 — Identical CSS on GST CURRENT badge

**Location:** `src/components/GstSheetTable.tsx` L471–475  

Same pattern as B4 (`!showAllMonths` vs `showAllMonths`, identical classes). GST **month header** highlight at L461–465 is already correct (gold vs navy-700).

**Severity:** Sonar MAJOR. Business: **Very low**.  
**Financial / records:** None. GST totals still from `computeGstClientTotals`.

**Safest fix:** Single class string, same as B4.

---

### B6 — Identical CSS on mobile-summary names

**Location:** `src/components/MobileSummaryView.tsx` L620–625

```text
row.namesLinked.length > 2
  ? 'text-[var(--ink)]'
  : 'text-[var(--ink)]'
```

**Root cause:** Both branches identical. The **content** still differs (`namesPreview` vs first two names + “+N more”), so grouping/truncation logic is fine.

**Severity:** Sonar MAJOR. Business: **Very low**.  
**Financial / records:** Name colour only. `clientsCount`, `yearsFiled`, billed/received on this view are separate cells.

**Safest fix:** Always `'text-[var(--ink)]'`. Optional later: mute colour when `length <= 2` — visual only, after UI sign-off.

---

### B7 — Compact lakh formatter: identical `toFixed(1)`

**Location:** `src/components/OverallDashboard.tsx` L157–173, flagged L166

```text
if (v < 10_000_000) {
  const lakh = v / 100_000;
  return `₹${lakh >= 10 ? lakh.toFixed(1) : lakh.toFixed(1)}L`.replace(/\.0L$/, 'L');
}
```

**Root cause:** Both sides of the condition call `lakh.toFixed(1)`. The thousands branch above **does** vary (`k >= 100 ? toFixed(0) : toFixed(1)`), so this looks like a copy-paste leftover, not a live calculation bug.

**Call sites:** compact labels on the overall dashboard (`compactInr(itSummary.totalReceived)`, `totalBilled`, GST billed/received). Large KPI figures use `CountUp` / `inr()`, not `compactInr`.

**Severity:** Sonar MAJOR. Business: **Low (display)**.  
**Financial / records:** **Does not** change stored fees, received, outstanding, GST, IT filings, or report Excel/CSV. A future “fix” that switches `>= 10` to `toFixed(0)` **would** change on-screen lakh labels (e.g. ₹12.3L vs ₹12L) without changing the ledger.

**Safest fix:** `return \`₹${lakh.toFixed(1)}L\`.replace(/\.0L$/, 'L');` — **no rounding change**.  
Do **not** invent `toFixed(0)` for `lakh >= 10` in this batch unless product explicitly wants different compact rounding, with screenshot tests.

---

### B8 — Excel `Review Needed` parser: tautological length check

**Location:** `src/utils/excelImport.ts` L1079–1135 (flagged L1100)

```text
if (!first && nonEmpty.length === 0) {
  if (current && current.rows.length >= 0) {
    // blank row ends section
    sections.push(current);
    current = null;
    expectHeader = false;
  }
  return;
}
```

**Root cause:** `Array.length >= 0` is always true. Runtime is already `if (current)`. Sonar `S3981`.

**How this function is used:**

- Called only from `DataTransferModal.runChecks` when the IT import option **Review Needed** is on (`DataTransferModal.tsx` ~L412–414).
- Results are rendered as collapsible “Review Needed” sections (~L1119–1151).
- `parseImport()` (**All Data** + **Client Summary**) does **not** call `parseReviewNeeded`.
- GST import uses `gstExcelImport.ts` / `parseGstAllData`, not this function.
- Server `/api/import` payloads are `clients` / GST `companies` from those parsers, not Review Needed rows.

**Export layout** (`excelExport.ts` `writeReviewNeeded`): numbered bold headings, header row, data or `"None"`, then a **blank row** between sections. Closing the current section on a blank row is intentional.

**If someone “fixed” this as `length > 0`:** empty sections (heading + header, no data rows yet) would not close on the first blank; grouping in the post-import UI could change. That would **not** change stored money, but it could hide or merge QA notes.

**Severity:** Sonar MAJOR. Business: **Low** for QA display; **none** for written client/GST/IT amounts **if** the tautology is removed without changing the predicate.

**Safest fix:** `if (current) { sections.push(current); … }` — equivalent to today.  
**Do not** change to `length > 0` in this batch.  
**Do not** suppress S3981.

---

## 3. Excel import validation and financial calculations (focus)

### What actually imports money and clients

| Path | Writes ledger? | Uses B8? |
|------|----------------|----------|
| `parseImport` → All Data (`parseAllDataSheet` / `buildClientsFromAllData`) | Yes (IT filings: fees, received, dates, PAN) | No |
| `parseImport` → Client Summary (name/phone merge) | Yes (identity fields; filings only if All Data present) | No |
| `checkYearSummary` / `checkMobileSummary` | No (compare file vs app after import) | No |
| `parseReviewNeeded` (B8) | No (UI sections) | Yes |
| GST `parseGstAllData` | Yes (GST companies) | No |

IT/GST **balances** for sheet rows live in `src/utils/ledgerUtils.ts` (`computeClientTotals`, `computeGstClientTotals`, `computeBalance`). B3–B5 only style headers around those cells. B7 only formats already-computed dashboard totals for compact labels.

Year Summary / Mobile Summary **mismatches** use `numClose` (±0.51) in `excelImport.ts`. Untouched by these 8 bugs.

### Could any bug affect client records, GST, IT, balances, or reports?

| Area | Affected by the 8 bugs? |
|------|-------------------------|
| Client master (PAN, name, phone) | No |
| IT filings (fees, received, payment, dates) | No |
| GST filings / companies | No |
| Outstanding / balance formulas | No |
| Excel/CSV export of All Data, summaries | No (export writer not in this set) |
| Dashboard KPI stored math | No |
| Dashboard compact ₹…L **labels** | B7 display only (no change if safest fix) |
| Post-import **Review Needed** panel | B8 grouping tautology only |
| Auth session cookie / login rate limit | No (B1/B2 Promise wrapping only) |
| Server `ledger.json` / backups / keys | No |

---

## 4. Recommended safest fixes (do not implement in this task)

| ID | Recommended change | Must not change |
|----|--------------------|-----------------|
| B1 | `void` + `.catch` on the `/api/auth/me` IIFE; keep `cancelled` | Session cookie, 401, `fetchLedger` trigger |
| B2 | Same for `/api/auth/setup-status` | Bootstrap API, login POST, rate limit |
| B3 | Collapse inner identical year-header classes to match GST header pattern | Gold-border branch; any filing cell |
| B4 | Single CURRENT badge class string | When the badge is shown (`isCurrentCol`) |
| B5 | Same as B4 for GST | Month gold-border header |
| B6 | Single `text-[var(--ink)]` class | Truncation / “+N more” content |
| B7 | Single `lakh.toFixed(1)` | Do not switch to `toFixed(0)`; do not touch `inr()` / `CountUp` |
| B8 | `if (current)` instead of `current && current.rows.length >= 0` | Do not use `> 0`; do not wire Review Needed into `parseImport` |

No NOSONAR, no rule disable, no test-only stubs that hide the issue.

---

## 5. Regression tests still required (before/after any future fix)

Run only against isolated `DATA_DIR=data-e2e` (or equivalent). **Never** import into live `./data`, rotate keys, or restore backups into production data.

### Auth (B1, B2)

1. Cold load: unauthenticated → login page; no unhandled rejection in console.  
2. Valid session cookie → `/api/auth/me` succeeds → ledger loads.  
3. 401 / network error on `/api/auth/me` → logged-out UI, not a hung spinner.  
4. Login page: `setup-status` `bootstrapRequired: true` → bootstrap mode.  
5. `setup-status` failure → normal login form still usable.

### IT / GST sheet UI (B3–B5)

6. IT sheet: current assessment year, **single-year** view — gold border on current column.  
7. IT sheet: **All years** — CURRENT badge still present on current year; non-current years unchanged.  
8. GST sheet: current month gold header; CURRENT badge; `showAllMonths` toggle.  
9. Spot-check one client: Total Received / Outstanding match pre-fix values (same `data-e2e` ledger).

### Mobile summary (B6)

10. Rows with 1–2 names and rows with 3+ names: text and “+N more” unchanged; billed/count columns unchanged.

### Dashboard compact currency (B7)

11. Unit tests for `compactInr` (extract if needed) at boundaries: `0`, `999`, `12_300`, `99_999`, `1_50_000` (1.5L), `10_00_000` (10.0L → 10L after `.0L` strip), `1_20_00_000` (1.2Cr).  
12. Screenshot or assert overall dashboard compact labels **equal** to pre-fix (safest fix must not change strings).  
13. Confirm full `inr()` / CountUp KPIs still match `itSummary` / `gstSummary` totals.

### Excel — financial import (must prove B8 does not leak)

14. Fixture workbook: **All Data** + **Client Summary** round-trip import on `data-e2e` — PAN, AY, fees, received, outstanding unchanged vs current parser.  
15. Year Summary check: mismatch list unchanged for the same file + ledger.  
16. Mobile Summary check: same.  
17. GST All Data import fixture: company count, monthly fees/received unchanged.

### Excel — Review Needed parser (B8)

18. Parse an app-exported **Review Needed** sheet: section count, titles, row counts match export (`writeReviewNeeded` blank-row separators).  
19. Heading with `"None"` data row still one section.  
20. Extra blank rows between sections do not duplicate or drop later sections.  
21. Malformed sheet (heading, then blank, then another heading): behaviour **identical** to today (`length >= 0` ≡ `if (current)`).  
22. Toggle Review Needed in Data Transfer: still **View only / check only**; import payload must not include review rows.

### Negative / non-goals

- No live `ledger.json` / `auth.json` mutation.  
- No Sonar issue “Won’t Fix” / suppress.  
- No Playwright against production `:data`.

---

## 6. Remaining risks (outside these 8 bugs)

- Other OPEN Sonar items (accessibility S6853, `parseInt` S7773, remaining smells) are **not** in this audit.  
- Excel **All Data** validation gaps (PAN, amounts, duplicate client-year) are in `parseAllDataSheet` / `parseImport`, not B8.  
- GST import lives in `gstExcelImport.ts`, not reviewed as a Sonar bug here.  
- Compact lakh **intent** (`toFixed(0)` for ≥10L) remains ambiguous; leaving `toFixed(1)` avoids silent report-label drift.

---

## 7. Conclusion

The eight OPEN MAJOR bugs are real static findings. Seven are identical-branch UI/formatters or unhandled Promise *shape*. One (B8) is a tautology on a **read-only** Review Needed parser used after import for operator QA.

**None of the eight, as currently written, alter client records, GST calculations, IT calculations, stored balances, or financial reports.** The highest-care fix is B8: remove `>= 0` without tightening to `> 0`. The highest-care display fix is B7: do not change lakh rounding while clearing the ternary.

**Status:** Investigation complete. Minimal patches proposed in section 8. **Fixes not implemented.**

---

## 8. Minimal implementation proposal (B1–B8)

This section is the approved-style patch plan. It is documentation only. Do not apply until a later explicit implementation task.

**Batch constraints**

- Edit only the eight sites below.
- No NOSONAR, no rule disable, no Sonar “Won’t Fix”.
- No changes to `ledgerUtils.ts`, import write APIs, export writers, `server.ts`, cookies, rate limits, or Git.
- Tests against `DATA_DIR=data-e2e` only. Never import into live `./data`.

**Financial / records confirmation (all eight):** the proposed diffs do not touch PAN/name writes, IT/GST filing amounts, `computeBalance` / `computeClientTotals` / `computeGstClientTotals`, Year/Mobile summary math, Excel/CSV export builders, or `/api/import` payloads.

---

### B1 — `src/App.tsx` (~L143–175)

**Current**

```tsx
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (cancelled) return;
        if (!res.ok) {
          setAuthStatus('loggedOut');
          setLoading(false);
          return;
        }
        const data = (await res.json()) as {
          authenticated?: boolean;
          email?: string;
        };
        if (data.authenticated) {
          setUserEmail(data.email || null);
          setAuthStatus('loggedIn');
        } else {
          setAuthStatus('loggedOut');
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setAuthStatus('loggedOut');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
```

**Proposed**

```tsx
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (cancelled) return;
        if (!res.ok) {
          setAuthStatus('loggedOut');
          setLoading(false);
          return;
        }
        const data = (await res.json()) as {
          authenticated?: boolean;
          email?: string;
        };
        if (data.authenticated) {
          setUserEmail(data.email || null);
          setAuthStatus('loggedIn');
        } else {
          setAuthStatus('loggedOut');
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setAuthStatus('loggedOut');
          setLoading(false);
        }
      }
    })().catch(() => {
      if (!cancelled) {
        setAuthStatus('loggedOut');
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
```

**Why this shape:** Sonar requires the Promise to be `void`-marked **or** given a rejection handler. Using both matches the existing inner `try/catch` (network/`json` failures already log the user out) and covers any rejection that escaped the IIFE. The outer `.catch` uses the same `cancelled` + `loggedOut` transition as the inner `catch`, so it does **not** invent a new auth path and does **not** treat failures as logged-in.

**Preserve:** `cancelled` cleanup; `!res.ok` → logged out; `authenticated` → `setUserEmail` + `loggedIn` (ledger still loaded by the following `void fetchLedger()` effect); inner catch does not set logged-in.

**Behavioral impact:** None on successful bootstrap. Rejected promises become handled (no unhandled-rejection). Auth state machine unchanged.

**Does not change:** cookies, `COOKIE_SECURE`, login POST, rate limit, ledger fetch contents, financial calculations, client records, GST/IT balances, export.

**Regression tests**

1. No session → login UI; no unhandled rejection.
2. Valid session → `/api/auth/me` 200 `authenticated: true` → logged in → ledger load.
3. `/api/auth/me` 401 / 500 / network error → logged out, spinner clears.
4. Unmount mid-request (React Strict Mode) → no state update after `cancelled`.

---

### B2 — `src/components/LoginPage.tsx` (~L54–75)

**Current**

```tsx
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/setup-status', {
          credentials: 'include',
        });
        const data = (await res.json().catch(() => ({}))) as {
          bootstrapRequired?: boolean;
        };
        if (!cancelled && data.bootstrapRequired) {
          setBootstrapRequired(true);
          setMode('bootstrap');
        }
      } catch {
        // ignore — login form still usable if status fails
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
```

**Proposed**

```tsx
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/auth/setup-status', {
          credentials: 'include',
        });
        const data = (await res.json().catch(() => ({}))) as {
          bootstrapRequired?: boolean;
        };
        if (!cancelled && data.bootstrapRequired) {
          setBootstrapRequired(true);
          setMode('bootstrap');
        }
      } catch {
        // ignore — login form still usable if status fails
      }
    })().catch(() => {
      // ignore — login form still usable if status fails
    });
    return () => {
      cancelled = true;
    };
  }, []);
```

**Why this shape:** Same Promise handling as B1. Outer `.catch` stays **empty** (comment only), matching today’s inner catch: setup-status failure must **not** force bootstrap and must **not** block login.

**Preserve:** `credentials: 'include'`; switch to bootstrap **only** when `data.bootstrapRequired` is true and `!cancelled`; JSON parse already has `.catch(() => ({}))`.

**Behavioral impact:** None for bootstrap-required and bootstrap-not-required. Rejected fetch is handled instead of floating.

**Does not change:** login/forgot/reset/bootstrap POST bodies, rate limit, session cookie, ledger, GST/IT, export.

**Regression tests**

1. `bootstrapRequired: true` → bootstrap form.
2. `bootstrapRequired` absent/false → normal login.
3. HTTP/network failure → login form still usable; no unhandled rejection.
4. Unmount during fetch → no `setMode` after cancel.

---

### B3 — `src/components/ContinuousSheetTable.tsx` (~L451–457)

**Identical-branch check:** The **inner** ternary both resolve to `'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'`. The **outer** gold-border branch (`isCurrentCol && !showAllYears`) is **different** and must be kept.

**Current**

```tsx
                    className={`px-2.5 py-2 font-medium border-r min-w-[152px] whitespace-nowrap ${
                      isCurrentCol && !showAllYears
                        ? 'bg-[var(--navy-900)] text-white border-[var(--gold)]'
                        : isCurrentCol
                          ? 'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'
                          : 'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'
                    }`}
```

**Proposed** (matches GST month header at `GstSheetTable.tsx` L461–465)

```tsx
                    className={`px-2.5 py-2 font-medium border-r min-w-[152px] whitespace-nowrap ${
                      isCurrentCol && !showAllYears
                        ? 'bg-[var(--navy-900)] text-white border-[var(--gold)]'
                        : 'bg-[var(--navy-700)] text-[var(--sidebar-text)] border-white/15'
                    }`}
```

**Behavioral impact:** Computed `className` strings are identical for every `(isCurrentCol, showAllYears)` pair. No cell values change.

**Does not change:** `computeClientTotals`, outstanding, year data, export.

**Regression tests:** IT sheet single-year current column still gold; All-years view still navy-700 for all year headers including current; one client Total Received / Outstanding unchanged.

---

### B4 — `src/components/ContinuousSheetTable.tsx` (~L461–467)

**Identical-branch check:** `!showAllYears` and `showAllYears` both use `'bg-[var(--navy-900)] text-white'`. Genuinely identical.

**Current**

```tsx
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide ${
                            !showAllYears
                              ? 'bg-[var(--navy-900)] text-white'
                              : 'bg-[var(--navy-900)] text-white'
                          }`}
                        >
```

**Proposed**

```tsx
                        <span
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide bg-[var(--navy-900)] text-white"
                        >
```

**Behavioral impact:** Same classes. Badge still gated by `{isCurrentCol && (`.

**Does not change:** financial cells, GST, export.

**Regression tests:** CURRENT badge visible only on current IT year in both year views.

---

### B5 — `src/components/GstSheetTable.tsx` (~L469–475)

**Identical-branch check:** Same as B4 (`!showAllMonths` vs else). GST **header** gold vs navy at L461–465 is already a two-way ternary — **do not edit L461–465**.

**Current**

```tsx
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide ${
                            !showAllMonths
                              ? 'bg-[var(--navy-900)] text-white'
                              : 'bg-[var(--navy-900)] text-white'
                          }`}
                        >
```

**Proposed**

```tsx
                        <span
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide bg-[var(--navy-900)] text-white"
                        >
```

**Behavioral impact:** Same badge CSS. Month gold header unchanged.

**Does not change:** `computeGstClientTotals`, GST balances, GST Excel export.

**Regression tests:** Current GST month gold header + CURRENT badge; All-months toggle; one company totals unchanged.

---

### B6 — `src/components/MobileSummaryView.tsx` (~L620–625)

**Identical-branch check:** `'text-[var(--ink)]'` on both sides of `row.namesLinked.length > 2`. The **children** (preview vs “+N more”) stay as they are.

**Current**

```tsx
                        <span
                          className={
                            row.namesLinked.length > 2
                              ? 'text-[var(--ink)]'
                              : 'text-[var(--ink)]'
                          }
                        >
```

**Proposed**

```tsx
                        <span className="text-[var(--ink)]">
```

**Behavioral impact:** Same colour. Truncation logic unchanged.

**Does not change:** `clientsCount`, billed/received, IT/GST ledgers, export.

**Regression tests:** 1–2 names vs 3+ names text; numeric columns unchanged.

---

### B7 — `src/components/OverallDashboard.tsx` (~L164–170)

**Constraint:** Keep `lakh.toFixed(1)` and the `.replace(/\.0L$/, 'L')` strip **exactly**. Do **not** introduce `toFixed(0)` for `lakh >= 10`.

**Current**

```ts
  if (v < 10_000_000) {
    const lakh = v / 100_000;
    return `₹${lakh >= 10 ? lakh.toFixed(1) : lakh.toFixed(1)}L`.replace(
      /\.0L$/,
      'L'
    );
  }
```

**Proposed**

```ts
  if (v < 10_000_000) {
    const lakh = v / 100_000;
    return `₹${lakh.toFixed(1)}L`.replace(
      /\.0L$/,
      'L'
    );
  }
```

**Behavioral impact:** Every input in `[100_000, 10_000_000)` produces the same string as today, because both ternary arms already called `toFixed(1)`. Thousands (`k`) and crore branches are untouched.

**Does not change:** stored totals, `inr()` / CountUp KPIs, Excel/CSV report numbers, GST/IT balances.

**Regression tests (labels must equal pre-fix):**

| n | expected (unchanged) |
|---|----------------------|
| 0 | `₹0` (other branch) |
| 999 | `₹999` |
| 12_300 | existing `k` branch |
| 1_50_000 | `₹1.5L` |
| 10_00_000 | `₹10L` (`.0L` strip) |
| 99_99_999 | `₹100.0L` then strip only if `.0L` — `toFixed(1)` of 99.99999 → confirm exact current string |
| 1_20_00_000 | existing `Cr` branch |

Also confirm dashboard compact labels for IT received/billed and GST billed/received match pre-fix snapshots.

---

### B8 — `src/utils/excelImport.ts` (~L1099–1106)

#### Grouping logic verification (must keep)

`parseReviewNeeded` walks **Review Needed** with `includeEmpty: true`. A row is a section break when column A is blank **and** every cell is empty.

| Condition | Today | After `if (current)` | After `length > 0` (rejected) |
|-----------|-------|----------------------|-------------------------------|
| `current === null` | no-op | no-op | no-op |
| `current` set, `rows.length === 0` | **push** (because `>= 0`) | **push** | **do not push** — **behavior change** |
| `current` set, `rows.length > 0` | push | push | push |

`current.rows` is always created as `[]`, so `length >= 0` is always true whenever `current` is non-null. Runtime today **is** `if (current)`.

Other grouping (unchanged by this patch):

- Numbered or long bold first cell starts a section (`if (current) sections.push(current)` then new `current`).
- Next row becomes `headers` while `expectHeader`.
- Later non-empty rows append to `current.rows`.
- Trailing `if (current) sections.push(current)` after the loop.
- Rows after a blank, with `current === null` and no new heading, are dropped (`if (current) { … push row }`). That is **current** behaviour; `if (current)` on blank keeps it. `length > 0` would keep an empty `current` open across blanks and could attach later orphan rows — **not allowed**.

Export (`writeReviewNeeded`) inserts a blank row after each section (including `"None"`). Closing on blank with `if (current)` matches that layout the same way `>= 0` does.

`parseReviewNeeded` is **not** called by `parseImport` or GST `parseGstAllData`. It only feeds the Data Transfer “Review Needed” panel.

**Current**

```ts
    if (!first && nonEmpty.length === 0) {
      if (current && current.rows.length >= 0) {
        // blank row ends section
        sections.push(current);
        current = null;
        expectHeader = false;
      }
      return;
    }
```

**Proposed**

```ts
    if (!first && nonEmpty.length === 0) {
      if (current) {
        // blank row ends section
        sections.push(current);
        current = null;
        expectHeader = false;
      }
      return;
    }
```

**Behavioral impact:** Identical section titles, headers, and row arrays for every workbook. Tautology removed only.

**Does not change:** All Data / Client Summary import, GST import, Year/Mobile summary checks, ledger writes, balances, Excel export files.

**Regression tests**

1. App-exported Review Needed sheet: section count, titles, row counts identical before/after.
2. Section with `"None"`: still one section.
3. Extra blank rows between sections: no duplicate/drop.
4. Heading then blank then heading: same as today (empty first section still closed).
5. `parseImport` fixture: PAN, AY, fees, received unchanged (proves no leak into write path).
6. GST All Data fixture unchanged.
7. Data Transfer Review Needed remains view/check-only.

---

### 8.1 Cross-check: nothing financial changes

| Surface | Touched by proposed diffs? |
|---------|----------------------------|
| Client records (PAN, name, phone) | No |
| IT filings / fees / received / dates | No |
| GST companies / monthly filings | No |
| `computeBalance` / client or GST totals | No |
| Year Summary / Mobile Summary check math | No |
| Excel/CSV export builders (`excelExport.ts`, `gstExcelExport.ts`, `csvExport.ts`) | No |
| `/api/import` JSON body | No |
| Dashboard `inr()` / CountUp stored totals | No |
| Compact `₹…L` strings | No (B7 algebraically same) |
| Auth cookie / login / bootstrap APIs | No (B1/B2 Promise wrapping only) |

---

### 8.2 Implementation order (when approved)

1. B3–B6 (pure CSS collapse).  
2. B7 (formatter algebra).  
3. B8 (`if (current)`).  
4. B1–B2 (auth Promise handling last; re-test login before any import tests).

Re-scan Sonar after the batch; do not suppress remaining issues.

---

*End of BUG_REMEDIATION_AUDIT.md*
