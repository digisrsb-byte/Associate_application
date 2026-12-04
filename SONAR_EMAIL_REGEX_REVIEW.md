# SONAR GROUP D — EMAIL REGEX REVIEW (READ-ONLY)

**Project:** Associate_application  
**File:** `src/utils/fieldValidation.ts`  
**Function:** `validateOptionalEmail` (L139–156)  
**Flagged pattern (L152):** `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`  
**Sonar rule:** `typescript:S8786` (super-linear / catastrophic backtracking risk)  
**Date:** 23 November 2026  
**Mode:** Strict read-only. No application, data, or Git changes (this report only).

---

## 1. Complete current implementation

```139:156:src/utils/fieldValidation.ts
export function validateOptionalEmail(
  raw: unknown
): { ok: true; value: string } | { ok: false; error: string } {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!value) return { ok: true, value: '' };
  if (value.length > FIELD_LIMITS.email) {
    return {
      ok: false,
      error: `Email must be at most ${FIELD_LIMITS.email} characters.`,
    };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  return { ok: true, value };
}
```

**Pipeline (order matters):**

1. Coerce to string → `trim()` → `toLowerCase()`.  
2. Empty after trim → **accept** (`ok: true`, `value: ''`) — optional field.  
3. Length &gt; `FIELD_LIMITS.email` (**254**, L19) → **reject** length error.  
4. Regex test → fail → **reject** `'Enter a valid email address.'`  
5. Else → **accept** normalized `value`.

Related: `FIELD_LIMITS.email = 254` only; no other email helpers in this module.

---

## 2. Callers and usage

### 2.1 Direct references to `validateOptionalEmail`

| Location | Imports / uses `validateOptionalEmail`? |
|----------|----------------------------------------|
| `src/utils/fieldValidation.ts` | **Definition only** |
| Any `src/**/*.tsx` | **No** |
| `server.ts` | **No** (imports other helpers from the same module) |
| Scripts / e2e | **No** |

Project-wide search for the symbol `validateOptionalEmail` finds **only its definition**.

### 2.2 Indirect / related imports of `fieldValidation`

| File | What it imports | Uses email helper? |
|------|-----------------|-------------------|
| `server.ts` | `isValidPanFormat`, `normalizePanInput`, `validateOptionalPhone`, `validateOptionalText`, `validatePanValue`, `validateRequiredText` | **No** |
| `ClientModal.tsx` | `FIELD_LIMITS`, `isValidPanFormat`, `validateOptionalPhone` | **No** |
| `ClientEditDrawer.tsx` | same pattern | **No** |
| `GstCompanyModal.tsx` | `FIELD_LIMITS`, `validateOptionalPhone` | **No** |
| `ledgerUtils.ts` | `normalizePanInput` only | **No** |

### 2.3 Auth email path (separate)

Login / bootstrap / reset use `LoginPage.tsx` (`type="email"`, trim) and `server.ts` admin email checks — **not** `validateOptionalEmail`. Auth must not be assumed to share this helper until a future refactor wires it in.

### 2.4 Unused status

**Conclusion: unused in the live application today.**  
No form, API, or script calls it. Risk is **latent**: Sonar still flags the pattern; a future import would put the regex on a request path.

---

## 3. What the regex actually means

`^[^\s@]+@[^\s@]+\.[^\s@]+$`

| Part | Meaning |
|------|---------|
| `^…$` | Entire string |
| `[^\s@]+` (local) | One or more chars that are **not** whitespace and **not** `@` |
| `@` | Exactly one required separator in the pattern (extra `@` fails because they cannot sit in `[^\s@]`) |
| `[^\s@]+` (domain left) | Non-empty run without space/`@` (**dots allowed**) |
| `\.` | A literal dot |
| `[^\s@]+` (domain right) | Non-empty run without space/`@` (**dots allowed**) |

So “has `@`, has at least one `.` somewhere in the domain half such that both sides of some `\.` match are non-empty `[^\s@]+`.” It is **not** RFC 5322 and **not** HTML5 `type="email"`.

### 3.1 Observed accept / reject set (current function)

Probed via the same normalize + length + regex pipeline (read-only Node probe; no app files changed):

| Input (before normalize) | Result | Notes |
|--------------------------|--------|-------|
| `''`, whitespace-only | **Accept** `''` | Optional |
| `a@b.c` | Accept | Minimal |
| `a.b@c.d` | Accept | Dot in local |
| `a@b.c.d` | Accept | Multi-dot domain |
| `user+tag@example.com` | Accept | `+` allowed (`[^\s@]`) |
| `A@B.C` | Accept as `a@b.c` | Lowercased |
| `  a@b.c  ` | Accept | Trim |
| `a@b.c\n` / `\r` after trim | Accept `a@b.c` | Trim strips trailing newline |
| `.a@b.c`, `a.@b.c` | Accept | Leading/trailing dots in local OK |
| `a@b..c` | Accept | Consecutive dots in domain OK under `[^\s@]+` |
| `测试@example.com` | Accept | Unicode letters allowed |
| long local/domain ≤254 | Accept if shape OK | |
| `a@b` | **Reject** fmt | No `.` in domain |
| `ab.c` | Reject | No `@` |
| `@b.c`, `a@.c`, `a@b.` | Reject | Empty local/side of required `.` |
| `a@b@c.d`, `a@@b.c` | Reject | Multiple `@` |
| `a b@c.d`, `a@b c.d` | Reject | Whitespace inside |
| `x`×255 | Reject | Length &gt; 254 **before** regex |

**HTML5 tightening avoided:** a “proper” HTML5-ish pattern often rejects Unicode locals, or is stricter about dots. Any replacement must keep the rows above stable.

---

## 4. Backtracking / performance concern

### 4.1 Why Sonar flags S8786

The pattern chains **three greedy** `[^\s@]+` quantifiers separated by fixed `@` and `\.`. On a string that **almost** matches (or fails late), the JS regex engine may try many ways to split the same character runs across those `+` groups (classic nested-quantifier / ambiguous-partition backtracking).

Worst-case class of inputs: long strings of “safe” characters (no space, maybe with `@` / `.` placed to force failure after many partitions), especially **without** the length gate — or at the 254 cap still allowing thousands of partitions in theory.

### 4.2 Real exploitable impact **in this app today**

| Factor | Assessment |
|--------|------------|
| Callers | **None** — not on any HTTP or UI path |
| Length cap | **254** applied **before** regex — bounds work |
| Auth | Separate path — not this function |
| Practical ReDoS | **Very low today** — no attacker-controlled entry to this function |

**Residual risk:** copy-paste into login/bootstrap later without review; or tests that call it with crafted strings. Hardening is still justified for Sonar hygiene and future use, **if** behaviour is proven identical.

---

## 5. Proposed safer implementation (behaviour-preserving)

Prefer **linear string scans** over multiple competing `[^\s@]+` groups. Do **not** switch to HTML5/`type="email"` charset rules.

### 5.1 Recommended replacement body (for a future change only)

Keep the existing trim / lower / empty / length gates unchanged. Replace **only** the regex test with:

```ts
function matchesCurrentEmailShape(value: string): boolean {
  // Equivalent to /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@')) return false;

  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (!local.length || !domain.length) return false;
  if (/[\s@]/.test(local) || /[\s@]/.test(domain)) return false;

  // Need a '.' with at least one [^\s@] char on both sides
  // (dots may also appear inside those sides — same as the regex).
  for (let i = 1; i < domain.length - 1; i++) {
    if (domain[i] === '.') return true;
  }
  return false;
}
```

Then:

```ts
if (!matchesCurrentEmailShape(value)) {
  return { ok: false, error: 'Enter a valid email address.' };
}
```

**Why this matches the regex:**

- Single `@` with non-empty local/domain ↔ `@` and both `[^\s@]+` sides.  
- No whitespace/`@` in local or domain ↔ `[^\s@]`.  
- Domain contains `.` at index `1 … length-2` ↔ there exists a `\.` with non-empty `[^\s@]+` on both sides (because `[^\s@]` includes `.`, any internal `.` works, including `b..c`).

**Optional:** keep a **single** linear domain check `/^[^\s@]+\.[^\s@]+$/` only on the domain substring after splitting on `@` — fewer competing groups than the full three-part pattern; still preferably avoid if Sonar flags nested `+` on that substring alone. The loop above is fully linear and Sonar-clean.

### 5.2 Alternatives rejected for this batch

| Approach | Why not |
|----------|---------|
| HTML5 / “strict” email regex | Would **silently tighten** (Unicode, `+`, edge dots) — forbidden |
| Delete unused function | Fixes Sonar by deletion but loses shared helper for future; product call |
| NOSONAR / suppress | Forbidden by project rules |
| Unbounded recursive regex | No improvement |

### 5.3 Parity probe (read-only)

A Node probe comparing current regex pipeline vs the split/loop logic on 32 normal/edge samples reported **PARITY OK**. Long failing input (`'a'×250 + '@'`, length 251) over 10k iterations: regex ~11 ms vs split ~2 ms on the probe machine (illustrative only; not a formal benchmark).

---

## 6. Compatibility test plan (original vs proposed)

Run as pure unit tests (no live `./data`, no imports into production ledger). Keep the **existing** function as `validateOptionalEmailCurrent` (or snapshot table) and assert equality of `{ ok, value|error }` for:

### 6.1 Normal accepts

- `a@b.c`, `user+tag@example.com`, `a.b@c.d`, `a@b.c.d`, `a@b.c.d.e`  
- `  A@B.C  ` → `a@b.c`  
- Unicode: `测试@example.com`  
- Local/domain dots: `.a@b.c`, `a.@b.c`, `a@b..c`

### 6.2 Rejects (format)

- `a@b`, `ab.c`, `@b.c`, `a@.c`, `a@b.`, `a@b@c.d`, `a@@b.c`  
- `a b@c.d`, `a@b c.d`  
- `@`, `a@`, `@a.b`, `notanemail`

### 6.3 Empty / whitespace / newlines

- `''`, `'   '` → ok empty  
- `'a@b.c\n'`, `'a@b.c\r'` → ok `a@b.c` after trim

### 6.4 Length

- Exactly 254 valid-shaped → accept if shape OK  
- 255+ → length error (same message), **never** regex  

### 6.5 Long / adversarial (performance + parity)

- `'a'.repeat(200) + '@b.c'` — both accept  
- `'a'.repeat(250) + '@'` — both reject fmt (under 254)  
- `'a'.repeat(100) + '@' + 'b'.repeat(100)` — no dot → reject  
- Timed: N iterations of worst-case under 254; proposed should stay near-linear and not regress accepts  

### 6.6 Non-string inputs

- `null`, `undefined`, `123` — same `String(raw)` behaviour  

**Pass criterion:** for every fixture, `ok` matches and (`value` or `error` string) matches exactly.

---

## 7. Risk assessment summary

| Dimension | Rating | Notes |
|-----------|--------|-------|
| Sonar finding validity | Real pattern class | S8786 appropriately raised |
| Live exploitability now | **Negligible** | Function unused; 254 cap |
| Future exploitability | Low–moderate if wired to auth without review | Harden before reuse |
| Financial / GST / IT impact | **None** | No ledger callers |
| Behaviour-change risk if replaced carelessly | **High** | Must not adopt HTML5 rules |
| Safe to fix with golden tests | **Yes** | Split/loop preserves observed set |

---

## 8. Recommendation

| Option | Recommendation |
|--------|----------------|
| **Do nothing until needed** | Acceptable for **runtime** risk (unused). Does **not** clear Sonar. |
| **Replace regex with linear shape check + golden tests** | **Preferred** when Group D is approved — clears S8786, preserves accept/reject set, no form/caller edits (none exist). |
| **Delete unused export** | Only if product agrees the helper will not be used; still need Sonar disposition. |
| **Suppress Sonar** | **Do not.** |

**Implementation order (future task):** (1) lock golden table from §6 against current function, (2) swap L152 for linear matcher, (3) re-run golden + long cases, (4) re-scan Sonar. Touch **only** `fieldValidation.ts` (and new tests if added). Do not change Login/server email handling in the same change.

---

## 9. Explicit non-actions (this investigation)

- Did **not** edit `fieldValidation.ts` or any caller.  
- Did **not** change validation behaviour in the repo.  
- Did **not** modify live data, backups, keys, or Git state.  
- Did **not** implement Group D.

**Status:** Investigation complete. Report only.

---

*End of SONAR_EMAIL_REGEX_REVIEW.md*
