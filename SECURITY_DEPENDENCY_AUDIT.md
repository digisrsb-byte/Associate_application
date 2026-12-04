# Security Dependency Audit — IT GST Management Application

**Project:** `Associate_application`  
**Date:** 2026-11-23  
**Mode:** READ-ONLY (no install/update/`npm audit fix`/code or lockfile changes)  
**Evidence sources:** `package.json`, `package-lock.json`, `npm audit` / `npm audit --json`, `npm outdated`, `npm ls` / `npm explain`, registry metadata, GitHub Advisories  

| Tool | Result |
|------|--------|
| Node / npm | v22.23.3 / 10.9.9 |
| `npm audit` | **5 moderate** · **0 critical** · **0 high** · **0 low** |
| Lockfile | `lockfileVersion: 3` · packages resolve from `registry.npmjs.org` with integrity hashes |

---

## 1. Executive summary

| Question | Answer |
|----------|--------|
| Confirmed Critical/High CVEs? | **No** (npm advisory database for this tree) |
| Confirmed Moderate CVEs? | **Yes** — Vitest/`@vitest/mocker` (dev) and `uuid` via `exceljs` (production) |
| Safe to host from a *dependency CVE* standpoint? | **Mostly yes** — no Critical/High; remaining issues are Moderate with limited exploit paths |
| Hard hosting blocker from dependencies alone? | **No** |
| Soft / hygiene blockers before public hosting? | Remove unused `@google/genai`; plan `exceljs`/`uuid` override; keep Vitest patched in CI |

**Distinction used throughout this report**

| Class | Meaning |
|-------|---------|
| **Confirmed vulnerability** | Listed by `npm audit` with advisory ID/URL |
| **Outdated / deprecated warning** | Newer version or deprecation notice exists; **no** matching advisory in this audit run |
| **Supply-chain / hygiene risk** | Unused packages, large transitive trees, or parsing untrusted files — not a CVE claim |

---

## 2. Confirmed vulnerability table

Source: `npm audit` (2026-11-23). Severities are npm/GitHub advisory severities.

| ID | Package | Installed | Severity | Advisory | Dependency path | Scope | Fix available? |
|----|---------|-----------|----------|----------|-----------------|-------|----------------|
| V1 | `@vitest/mocker` | **5.0.2** | **Moderate** | [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) — code injection via unauthenticated manual mock registration (CVSS 4.7) | `vitest@5.0.2` → `@vitest/mocker@5.0.2` | **Dev / unit tests only** (`"dev": true` in lockfile) | Yes — upgrade Vitest ≥ **5.0.3** (wanted/latest **5.1.1**) |
| V2 | `@vitest/mocker` | **5.0.2** | **Moderate** | [GHSA-xp26-3454-mjgp](https://github.com/advisories/GHSA-xp26-3454-mjgp) — Windows backslash traversal bypasses mocker redirect allowlist (CVSS 5.9) | same as V1 | **Dev / unit tests only** | Yes — same as V1 |
| V3 | `vitest` | **5.0.2** | **Moderate** | Via V1/V2 (and mutual link with coverage package) | direct `devDependency` | **Dev / unit tests only** | Yes — `vitest@5.1.1` |
| V4 | `@vitest/coverage-v8` | **5.0.2** | **Moderate** | Via `vitest` (no separate advisory body; npm marks package moderate) | direct `devDependency` ↔ `vitest@5.0.2` | **Dev / coverage only** | Yes — `@vitest/coverage-v8@5.1.1` |
| V5 | `uuid` | **8.3.2** | **Moderate** | [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) / CVE-2026-41907 — missing buffer bounds check in **`v3()` / `v5()` / `v6()`** when caller supplies `buf` (CVSS 7.5 vector; advisory severity Moderate) | `exceljs@4.4.0` → `uuid@8.3.2` | **Production** (`exceljs` is a runtime dependency) | Partial — see §4 (do **not** use `npm audit fix --force`) |
| V6 | `exceljs` | **4.4.0** | **Moderate** | Marked vulnerable **only because** it depends on vulnerable `uuid` (no separate exceljs advisory in this audit) | direct `dependency` | **Production** (Excel import/export) | No clean upstream release; latest exceljs still depends on `uuid@^8.3.0` |

### Exploitability notes (evidence-based)

**Vitest (V1–V4)**  
- Affects the test runner / mocker, not the Express production server.  
- Not shipped to browsers as app UI code.  
- Risk: CI or developer machines running Vitest with an attacker-influenced mock registration path.  
- **Does not block hosting** of the GST app itself.

**uuid via exceljs (V5–V6)**  
- Confirmed present: `npm ls` → `exceljs@4.4.0` → `uuid@8.3.2`; lockfile marks `uuid@8.3.2` **deprecated**.  
- Code inspection: exceljs uses **only** `const {v4: uuidv4} = require('uuid')` in `node_modules/exceljs/lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js`.  
- Advisory affects **`v3`/`v5`/`v6` with a caller-provided buffer**, not `v4()`.  
- **Conclusion:** Advisory is **confirmed in the tree**; **practical exploit via this app’s exceljs call sites is unlikely**. Still remediate for policy/compliance and future exceljs changes.

---

## 3. Production vs development vs E2E impact

| Finding | Production runtime | Build (`vite build`) | Unit tests (Vitest) | E2E (Playwright) |
|---------|--------------------|----------------------|---------------------|------------------|
| Vitest / `@vitest/mocker` / coverage | No | No | **Yes — confirmed** | No (Playwright separate; `@playwright/test@1.65.1` not in audit findings) |
| `uuid` / `exceljs` | **Yes** (import/export paths) | Bundled where Excel utils are imported | Used in unit/E2E Excel tests | Used in `e2e/export.spec.ts` |
| Unused `@google/genai` | Installed if `npm ci` includes deps | Not referenced in app source | N/A | N/A |

**Production dependency surface (direct, from `package.json` `dependencies`):**  
`@google/genai`, `@tailwindcss/vite`, `@vitejs/plugin-react`, `dotenv`, `exceljs`, `express`, `lucide-react`, `motion`, `react`, `react-dom`, `vite`

Note: `vite` / `@vitejs/plugin-react` / `@tailwindcss/vite` are required for build; at runtime with `NODE_ENV=production`, `server.ts` serves `dist/` static files and does **not** load Vite middleware (`server.ts` ~2469–2481). They still install on production `npm ci` unless the host uses a build/omit strategy.

---

## 4. Recommended remediation (do later — not run in this audit)

### 4.1 Vitest Moderate advisories — **safe, preferred first**

Upgrade within Vitest 5.x (patched ≥ 5.0.3; registry latest **5.1.1**):

```bash
cd Associate_application
npm install -D vitest@5.1.1 @vitest/coverage-v8@5.1.1
npm run test:unit
npm run test:coverage
npm audit
```

**Breaking changes:** Unlikely for 5.0.2 → 5.1.1 (same major). Re-run unit suite and Sonar coverage upload.

**Avoid:** Leaving Vitest at 5.0.2 after a known mocker advisory.

### 4.2 uuid / exceljs — **do not use force-downgrade**

`npm audit` suggests `npm audit fix --force` would install **`exceljs@3.4.0`** (SemVer **major downgrade**). That is **unsafe** for this app (Excel import/export depends on 4.x APIs).

**Preferred later approach — npm override to a patched uuid:**

```bash
cd Associate_application
# Add to package.json (manually or):
npm pkg set "overrides.uuid=11.1.1"
npm install
npm run test:unit
npm run test:e2e
npm audit
```

| Item | Detail |
|------|--------|
| Patched uuid | ≥ **11.1.1** (also 12.0.1 / 13.0.1 / 14.x per advisory) |
| Breaking risk | uuid 8 → 11 may change ESM/CJS export shape; **must** regression-test Excel export/import |
| Upstream | `exceljs@4.4.0` is still latest (modified 2024-12-20) and still declares `uuid@^8.3.0` — override is the realistic fix until exceljs releases |

**Alternative (larger change):** replace `exceljs` with another maintained spreadsheet library — high app-code impact; not required solely for uuid if override works.

### 4.3 Commands that were **not** run (and should be used carefully later)

| Command | Status in this audit | Guidance |
|---------|----------------------|----------|
| `npm audit` | Ran (read-only) | Re-run after upgrades |
| `npm audit fix` | **Not run** | Dry-run hit `ERESOLVE` with `esbuild` peerOptional vs Vite; may not fix uuid without force |
| `npm audit fix --force` | **Not run** | **Do not** — would downgrade `exceljs` to 3.4.0 |
| `npm outdated` | Ran (read-only) | Informational |

---

## 5. Outdated packages (not confirmed vulnerabilities)

From `npm outdated` — **newer versions exist; no CVE claimed unless listed in §2**.

| Package | Current | Wanted (semver range) | Latest | Type | Notes |
|---------|---------|----------------------|--------|------|-------|
| `vitest` | 5.0.2 | 5.1.1 | 5.1.1 | Dev | **Also confirmed vulnerable** (§2) |
| `@vitest/coverage-v8` | 5.0.2 | 5.1.1 | 5.1.1 | Dev | **Also confirmed vulnerable** (§2) |
| `autoprefixer` | 10.6.2 | 10.7.0 | 10.7.0 | Dev | Patch/minor hygiene |
| `@google/genai` | 2.32.0 | 2.32.0 | **3.6.1** | Prod | Major available; package appears **unused** in app source |
| `dotenv` | 17.4.2 | 17.4.2 | **18.0.10** | Prod | Major; review changelog before upgrade |
| `express` | 4.22.3 | 4.22.3 | **5.3.0** | Prod | Express 5 breaking; stay on 4.x until planned migration |
| `esbuild` | 0.25.12 | 0.25.12 | **0.28.2** | Dev | Vite 8.3.8 peerOptional wants `^0.27 \|\| ^0.28` — install hygiene |
| `lucide-react` | 0.546.0 | 0.546.0 | **1.78.0** | Prod | Major icon API churn |
| `motion` | 12.43.0 | 12.43.0 | **14.14.0** | Prod | Major; UI regression risk |
| `@types/node` | 22.20.5 | 22.20.5 | 26.x | Dev | Align with runtime Node major |
| `@types/express` | 4.17.25 | 4.17.25 | 5.x | Dev | Only if moving to Express 5 |
| `vite` | 8.3.8 | (within ^8.3.0) | 8.3.8 | Prod | Current within range |
| `typescript` | (dev ^7.0.2) | — | 7.0.2 | Dev | Current |
| `@playwright/test` | 1.65.1 | — | 1.65.1 | Dev/E2E | Current; **no audit finding** |

**Safe later upgrade batch (low break risk):**

```bash
npm install -D vitest@5.1.1 @vitest/coverage-v8@5.1.1 autoprefixer@10.7.0
npm install -D esbuild@^0.28.0
```

**Defer without security urgency:** Express 5, dotenv 18, lucide-react 1.x, motion 14, `@google/genai` 3.x (prefer **removal** instead — §7).

---

## 6. Deprecated / unsupported transitive packages

**Not listed as vulnerabilities by this `npm audit` run.** Treat as unsupported/outdated warnings.

| Package | Version | Deprecation notice (lockfile) | Path (summary) |
|---------|---------|-------------------------------|----------------|
| `uuid` | 8.3.2 | uuid@10 and below no longer supported | `exceljs` → `uuid` (**also** confirmed advisory §2) |
| `fstream` | 1.0.12 | no longer supported | `exceljs` → `unzipper` → `fstream` |
| `glob` | 7.2.3 | old glob unsupported; maintainer warns of historical vulns | `exceljs` → `archiver` / `rimraf` → `glob` |
| `inflight` | 1.0.6 | unsupported; memory leak | via old `glob` |
| `rimraf` | 2.7.1 | versions prior to v4 unsupported | `fstream` → `rimraf` |
| `lodash.isequal` | 4.5.0 | use `node:util.isDeepStrictEqual` | `exceljs` → `fast-csv` → `@fast-csv/format` |
| `node-domexception` | 1.0.0 | use native DOMException | `@google/genai` → `google-auth-library` → … → `node-fetch` |

**Risk:** Maintenance dead-ends under `exceljs` (and unused `@google/genai`). Prefer uuid override + eventual exceljs successor; remove `@google/genai` to drop its tree.

---

## 7. Supply-chain and sensitive-data exposure risks

| ID | Finding | Evidence | Risk | Confirmed CVE? |
|----|---------|----------|------|----------------|
| S1 | **Unused production dependency `@google/genai`** | In `package.json` / lockfile; **no** imports in `src/`, `server.ts`, tests, or scripts (grep) | Unnecessary attack surface (auth/network transitive deps: `google-auth-library`, `gaxios`, `node-fetch`, etc.); future compromise of that package would still install | **No** — hygiene |
| S2 | **Excel parse of untrusted user uploads** | App uses `exceljs` for import (`excelImport.ts`, `gstExcelImport.ts`, Data Transfer UI) | Classic zip/XML resource exhaustion / parser bugs class; depends on validating uploads and size limits in app code | **No** specific CVE in this audit |
| S3 | **Lockfile integrity present** | 494 `resolved` + 494 `integrity` entries; registry.npmjs.org | Good baseline against tampered tarballs when using `npm ci` | N/A (control) |
| S4 | **No suspicious typosquat names** | Direct deps are well-known (`express`, `react`, `vite`, `exceljs`, `vitest`, …) | None observed | N/A |
| S5 | **No `overrides` yet** | `npm pkg get overrides` → `{}` | Cannot pin patched `uuid` until override added | N/A |
| S6 | **Build tooling in `dependencies`** | `vite`, plugins listed under `dependencies` | Increases production `node_modules` size; acceptable if host builds on same image; prefer `npm ci` + build then prune if hardening | **No** |
| S7 | **Secrets in dependencies** | N/A — audit did not read `.env`, keys, or live data | App still must keep secrets out of client bundles (`dotenv` server-side only) | N/A |

**Later removal of unused genai (recommended hygiene):**

```bash
npm uninstall @google/genai
npm run lint
npm run test:unit
npm audit
```

---

## 8. Hosting blockers (dependency-specific)

| Item | Blocks public hosting? | Rationale |
|------|------------------------|-----------|
| Vitest Moderate (V1–V4) | **No** | Dev/CI only |
| uuid/exceljs Moderate (V5–V6) | **No** (soft: remediate soon) | Present in prod tree; exceljs only calls `v4()`; still fix via override for compliance |
| Outdated Express 4 vs 5 | **No** | Express 4.22.3 current for 4.x line; no audit finding |
| Unused `@google/genai` | **No** (soft hygiene) | Remove before hardening production images |
| Deprecated exceljs transitives | **No** | Unsupported, not flagged as vulns this run |
| `npm audit fix --force` exceljs downgrade | **Would block quality** if applied | Do not apply |

**Overall dependency verdict for hosting:** **Not a hard blocker.** Address Vitest upgrades and uuid override in a controlled change window; do not treat “outdated major available” as a CVE.

---

## 9. Exact safe command playbook (for a future remediation PR)

```bash
# 0) Baseline (read-only)
cd Associate_application
npm audit
npm outdated
git status

# 1) Fix Vitest advisories (low risk)
npm install -D vitest@5.1.1 @vitest/coverage-v8@5.1.1
npm run test:unit
npm run test:coverage

# 2) Optional: align esbuild with Vite peerOptional
npm install -D esbuild@^0.28.0

# 3) uuid override (test Excel heavily)
npm pkg set "overrides.uuid=11.1.1"
npm install
npm run test:unit
npm run test:e2e

# 4) Remove unused AI SDK surface
npm uninstall @google/genai

# 5) Re-audit
npm audit
npm outdated

# DO NOT:
# npm audit fix --force
# (would downgrade exceljs to 3.4.0)
```

After changes: commit lockfile + `package.json` together; re-run Sonar if coverage tooling versions change.

---

## 10. Summary counts

| Category | Count |
|----------|-------|
| Confirmed Critical | **0** |
| Confirmed High | **0** |
| Confirmed Moderate (npm packages flagged) | **5** packages (`@vitest/mocker`, `vitest`, `@vitest/coverage-v8`, `uuid`, `exceljs`) covering **3** distinct advisories + 1 inherited |
| Confirmed Low | **0** |
| Outdated direct packages (`npm outdated`) | **11** |
| Deprecated transitive (lockfile notices) | **7** named (see §6) |
| Suspicious / typosquat packages | **0** observed |
| Hard hosting blockers from dependencies | **0** |

---

## 11. What this audit did not do

- Install, uninstall, or update packages  
- Modify `package.json` or `package-lock.json`  
- Run `npm audit fix` / `--force`  
- Modify application code  
- Access live data, backups, encryption keys, tokens, or `.env` secrets  
- Commit or push  

*End of SECURITY_DEPENDENCY_AUDIT.md*
