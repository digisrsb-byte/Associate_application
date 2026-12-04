# SonarQube Minor Code Smells — 14-Issue Audit (READ-ONLY)

**Date:** 2026-11-23  
**Scope:** All 14 remaining OPEN Minor code smells from the prior Sonar backlog (`SONARQUBE_REMEDIATION_PLAN.md` §4.6).  
**Constraint:** No source edits, no live data/backups/secrets changes, no Git operations. **Await approval before any fix.**

---

## Executive summary

| Item | Value |
|------|--------|
| Rule | **`typescript:S7773`** (same family as `javascript:S7773`) |
| Count | **14 / 14** — one rule only |
| Severity | Minor · Code Smell |
| Message | Prefer `Number.parseInt` over global `parseInt` |
| Files | `server.ts` (3) · `src/utils/ledgerUtils.ts` (11) |
| Radix today | **All 14 already pass radix `10`** |
| Behaviour of safe fix | **Identical** — `Number.parseInt(s, 10)` ≡ global `parseInt(s, 10)` |
| Classification | **Stylistic / convention**, not a correctness bug |
| Priority | **P3 hygiene** — one mechanical batch after Majors are reviewed |
| Finance / GST math / auth / storage | **No direct impact** if only the callee name changes and radix stays `10` |

There are **no other Minor rule IDs** in this remaining set. Prior plan items (a11y Majors, bugs, vulns) are out of scope here.

---

## Rule cluster

### Rule ID and description

| Field | Detail |
|-------|--------|
| **Rule ID** | `typescript:S7773` |
| **Description** | Prefer `Number.*` static methods over legacy globals. For these findings: replace `parseInt(...)` with `Number.parseInt(...)`. |
| **Why Sonar flags it** | ES2015 put numeric helpers on `Number` for clearer intent and less reliance on the global object. |
| **Important nuance** | For **`parseInt` → `Number.parseInt`**, behaviour matches. (Do **not** conflate with `isNaN` → `Number.isNaN`, which *can* change semantics — **none of these 14 are `isNaN`.**) |

### Genuine maintainability vs stylistic

| Verdict | Rationale |
|---------|-----------|
| **Primarily stylistic** | Call sites already use explicit radix `10`; no octal/ambiguity bug. |
| **Weak maintainability benefit** | Consistency with modern JS style; slightly clearer “number API” intent. |
| **Not a genuine defect** | No wrong radix, no missing radix, no money parsing via these calls. |

---

## Findings by file

### A. `server.ts` (3)

Used only for **label sort keys** when building/merging `assessmentYears` / `gstMonths` lists (e.g. baseline years, ledger state updates). Not used for fees, received, balance, GST totals, session cookies, or file I/O.

| # | Line | Function | Code (current) | Root cause | Safest minimal fix |
|---|------|----------|----------------|------------|--------------------|
| 1 | 472 | `extractYearOrderKey` | `parseInt(match[1], 10)` | Global `parseInt` | `Number.parseInt(match[1], 10)` |
| 2 | 474 | `extractYearOrderKey` | `2000 + parseInt(shortMatch[1], 10)` | Same | `2000 + Number.parseInt(shortMatch[1], 10)` |
| 3 | 503 | `extractMonthOrderKey` | `parseInt(match[2], 10)` | Same | `Number.parseInt(match[2], 10)` |

**Call sites of these helpers:** `sortYears` / `sortMonths` → ledger year/month list ordering (~L595–597, ~L1001–1003, year/month append paths ~L1513, ~L2207, ~L2237).

---

### B. `src/utils/ledgerUtils.ts` (11)

Client-side (and shared) **AY / GST month / FY label** normalize + sort helpers. Consumed by sheets, modals, drawers, `App.tsx`, and Excel import year sorting — **not** by `sanitizeFiling` fee arithmetic.

| # | Line | Function | Code (current) | Root cause | Safest minimal fix |
|---|------|----------|----------------|------------|--------------------|
| 4 | 112 | `extractYearOrderKey` | `parseInt(match[1], 10)` | Global `parseInt` | `Number.parseInt(match[1], 10)` |
| 5 | 114 | `extractYearOrderKey` | `2000 + parseInt(shortMatch[1], 10)` | Same | `2000 + Number.parseInt(shortMatch[1], 10)` |
| 6 | 130 | `normalizeAssessmentYearLabel` | `parseInt(trimmed, 10)` | Same | `Number.parseInt(trimmed, 10)` |
| 7 | 198 | `normalizeGstMonthLabel` | `parseInt(isoMatch[1], 10)` | Same | `Number.parseInt(isoMatch[1], 10)` |
| 8 | 199 | `normalizeGstMonthLabel` | `parseInt(isoMatch[2], 10) - 1` | Same | `Number.parseInt(isoMatch[2], 10) - 1` |
| 9 | 207 | `normalizeGstMonthLabel` | `parseInt(slashMatch[1], 10) - 1` | Same | `Number.parseInt(slashMatch[1], 10) - 1` |
| 10 | 208 | `normalizeGstMonthLabel` | `parseInt(slashMatch[2], 10)` | Same | `Number.parseInt(slashMatch[2], 10)` |
| 11 | 218 | `normalizeGstMonthLabel` | `parseInt(textMatch[2], 10)` | Same | `Number.parseInt(textMatch[2], 10)` |
| 12 | 232 | `extractMonthOrderKey` | `parseInt(match[2], 10)` | Same | `Number.parseInt(match[2], 10)` |
| 13 | 269 | `parseGstFinancialYearStart` | `parseInt(match[1], 10)` | Same | `Number.parseInt(match[1], 10)` |
| 14 | 277 | `getGstFinancialYearLabel` | `parseInt(match[2], 10)` | Same | `Number.parseInt(match[2], 10)` |

---

## Impact matrix (all 14)

| Area | Impact of approved mechanical fix | Risk if “fixed” carelessly |
|------|-----------------------------------|----------------------------|
| **Financial calculations** (`fees − received`, balance) | **None** — these calls are not on money fields | Changing radix, switching to `Number(x)` / `+x`, or editing nearby sanitize logic |
| **GST / IT tax math** | **None** — month/FY **labels and order**, not tax amounts | Altering FY Apr–Mar start-year logic while “touching” L269/L277 |
| **Authentication / sessions** | **None** — `parseInt` sites are far from `requireAuth` / cookies | Drive-by edits in `server.ts` auth block |
| **Client records content** | **None** for stored fees/PAN; sort/normalize of **year/month keys only** | Rewriting normalize regexes or sort comparators |
| **Backups / encryption / keys** | **None** | N/A for this rule |
| **Data storage (`./data`, ledger JSON shape)** | **None** if behaviour preserved | Do not run imports or write ledger while verifying |

---

## Prioritized safe-fix plan (await approval)

### Priority: **single batch — all Safe**

All 14 share the same lowest-risk fix. No ordering among them beyond file locality.

| Priority | Group | Action | Notes |
|----------|-------|--------|-------|
| **P0 (safe)** | All 14 × S7773 | Replace `parseInt(` → `Number.parseInt(` **only**; keep second arg `10` | No refactors, no shared helper extraction required |
| **Do not** | — | Change radix, drop radix, use `Number()`, rewrite regexes, merge `server.ts` duplicates into `ledgerUtils` in this batch | Out of scope; increases review surface |
| **Do not** | — | Touch `sanitizeFiling`, GST `total`, auth, backup, or import merge logic | Separate concerns |

**Suggested apply order (if approved):**

1. `src/utils/ledgerUtils.ts` (11) — primary shared utils.  
2. `server.ts` (3) — mirror the same pattern in local sort helpers.

---

## Tests needed (after approval; `DATA_DIR=data-e2e` only)

No source changes in this audit. When a fix batch is approved:

| Layer | What to verify |
|-------|----------------|
| **Static** | `rg "\bparseInt\s*\("` in those two files → zero hits (or only intentional non-flagged contexts); TypeScript check clean for touched files |
| **Unit / smoke (preferred if present)** | AY normalize: `"2024"` → `AY 2024-25`; GST normalize: `2024-4`, `4/2024`, `Apr 24` → `Apr 2024`; FY: Apr → same calendar start year, Jan–Mar → prior FY start |
| **UI / E2E isolation** | IT sheet year order; GST month order; add-next-year / add-next-month; client/company drawers year/month lists; Excel import year list order unchanged |
| **Regression guard** | Spot-check one IT balance and one GST total on `data-e2e` fixtures — should be **bit-identical** (proves no accidental math edit) |
| **Explicitly skip** | Live `./data` imports, backup restore, auth/rate-limit, Sonar rescan until user reviews |

---

## Out of scope / non-findings

- No remaining Minor issues under other rule IDs in the documented “14 Minor” backlog.  
- Duplicate `extractYearOrderKey` / `extractMonthOrderKey` between `server.ts` and `ledgerUtils.ts` is **pre-existing duplication**, not an S7773 finding — **do not** consolidate in this Minor batch unless separately approved.  
- Major/Bug/Vulnerability items already remediated or audited elsewhere are not re-opened here.

---

## Approval gate

**Status:** Audit complete. **No code or data modified.**

Await explicit approval before applying the mechanical `Number.parseInt(..., 10)` replacements.
