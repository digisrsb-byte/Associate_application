# SonarQube Security Fix Proposal — V1, V2, V3 only

**Date:** 2026-11-23  
**Source:** `SONARQUBE_REMEDIATION_PLAN.md` §4.1  
**Project key:** `AssocIate`  
**Status:** Preparation only — **no source, Docker, env, data, or Git changes in this step**

This document proposes patches for the three OPEN MINOR vulnerabilities. It does **not** execute them.

---

## Scope

| ID | Rule | File | Line | Type |
|----|------|------|------|------|
| **V1** | `typescript:S4036` | `backupCrypto.ts` | **79** | Vulnerability (MINOR) |
| **V2** | `typescript:S4036` | `backupCrypto.ts` | **83** | Vulnerability (MINOR) |
| **V3** | `typescript:S5689` | `server.ts` | **1044** | Vulnerability (MINOR) |

Out of scope for this proposal: bugs B1–B8, accessibility smells, `parseInt` smells, login/session logic, financial calculations, live `./data`, keys, Docker, and Git.

**Related (not in Sonar issue set):** `scripts/e2e-prepare-data-dir.mjs` also calls `spawnSync('icacls', …)` by short name. That file is excluded from `sonar.sources`. Do not change it in the V1–V3 patch unless separately approved.

---

## V1 — `icacls` invoked via PATH (`backupCrypto.ts` line 79)

### 1. Location

- File: `Associate_application/backupCrypto.ts`
- Function: `restrictKeyFileAccess`
- Line: **79** — first `spawnSync('icacls', …)` (`/inheritance:r`)
- Sonar: OS commands should not rely on PATH resolution (`S4036`, CWE, former hotspot)

### 2. Risk in simple language

On Windows the app runs `icacls` by **name only**. Windows then searches the `PATH` environment variable for a program called `icacls`.

If an attacker can put a fake `icacls.exe` (or `icacls.cmd`) in a folder that appears **earlier** on `PATH` than `C:\Windows\System32`, Node would run **their** program instead of Microsoft’s tool — with the same arguments, including the path to the backup encryption key file.

That could:

- Skip or weaken the intended ACL (key file left world-readable), or  
- Run attacker code in the account that starts the app.

This is **not** a remote web exploit by itself. It matters on a machine where untrusted software can change `PATH` or write into an early PATH directory. Severity MINOR is consistent with “local PATH hijack,” not internet brute-force.

Arguments are already passed as an **array** (`[resolved, '/inheritance:r']`), so this is **not** a shell-injection bug.

### 3. Existing code

```72:94:Associate_application/backupCrypto.ts
/** Restrict key-file ACLs: Windows icacls (current user read); Unix 0600. */
export function restrictKeyFileAccess(filePath: string): void {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return;
  if (process.platform === 'win32') {
    const user = process.env.USERNAME || process.env.USER || '';
    if (!user) return;
    spawnSync('icacls', [resolved, '/inheritance:r'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    spawnSync('icacls', [resolved, '/grant:r', `${user}:R`], {
      windowsHide: true,
      stdio: 'ignore',
    });
  } else {
    try {
      fs.chmodSync(resolved, 0o600);
    } catch {
      /* ignore */
    }
  }
}
```

### 4. Safest correction

Resolve a **fixed System32 path** and refuse to run a relative command:

```ts
function windowsIcaclsPath(): string | null {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const candidate = path.join(root, 'System32', 'icacls.exe');
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

export function restrictKeyFileAccess(filePath: string): void {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return;
  if (process.platform === 'win32') {
    const user = process.env.USERNAME || process.env.USER || '';
    if (!user) return;
    const icacls = windowsIcaclsPath();
    if (!icacls) return; // fail closed: do not spawn 'icacls' from PATH
    spawnSync(icacls, [resolved, '/inheritance:r'], {
      windowsHide: true,
      stdio: 'ignore',
      shell: false,
    });
    spawnSync(icacls, [resolved, '/grant:r', `${user}:R`], {
      windowsHide: true,
      stdio: 'ignore',
      shell: false,
    });
    return;
  }
  // Unix branch unchanged
}
```

**Keep:**

- Same ACL intent: disable inheritance, grant current user **read**.  
- `shell: false` (default) — never `cmd /c icacls`.  
- No overwrite of existing key files.  
- No writes under live `data/` unless the caller already pointed at that path (production callers must stay as today).  
- Unix `chmod 0600` unchanged.

**Do not:**

- Rotate or rewrite `BACKUP_ENCRYPTION_KEY`.  
- Call `icacls` with `shell: true` or concatenated strings.  
- Change grant from `:R` to broader rights.

### 5. Compatibility / functionality / deployment

| Concern | Effect |
|---------|--------|
| Windows | **Yes, this is Windows-only code.** Standard installs have `%SystemRoot%\System32\icacls.exe`. Custom `SystemRoot` is still honoured. |
| 32-bit Node on 64-bit Windows | Rare. If WOW64 redirection were an issue, `Sysnative\icacls.exe` could be a fallback; not required for typical 64-bit Node. |
| Missing `icacls` | Helper no-ops (same as today if spawn fails and stdio is ignored). Key file still exists; ACL may stay default. Fail closed vs PATH spawn is safer. |
| App features | ACL helper only. Encrypt/decrypt, restore, login, and fees **unchanged**. |
| Deployment | No Docker/env change. Linux hosts already use `chmod`. |

### 6. Test plan (after approval only; `data-e2e` only)

1. Do **not** touch `data/ledger.json`, `data/auth.json`, or live backups.  
2. On Windows E2E: `DATA_DIR=data-e2e` `E2E_ISOLATION=1`.  
3. Trigger key ACL path (prepare or `ensureBackupKeyFile` / import backup) so `restrictKeyFileAccess` runs on `data-e2e/BACKUP_ENCRYPTION_KEY` only.  
4. Confirm spawn target is `...\System32\icacls.exe` (unit assertion or debugger), not the string `'icacls'`.  
5. Re-run existing Stage 7C tests: `e2e/security-backup-encryption.spec.ts` and `e2e/security-backup.spec.ts`.  
6. Confirm live SHA-256 of `data/ledger.json` and `data/auth.json` unchanged.  
7. Re-scan Sonar: V1 and V2 on lines 79/83 should close.

---

## V2 — second `icacls` via PATH (`backupCrypto.ts` line 83)

### 1. Location

- File: `Associate_application/backupCrypto.ts`
- Line: **83** — `spawnSync('icacls', [resolved, '/grant:r', \`${user}:R\`])`
- Same rule `typescript:S4036`

### 2. Risk in simple language

Same PATH-hijack risk as V1, on the **grant** call. A fake `icacls` could skip granting the intended user read, grant extra users, or run malware. Still local, still MINOR, still not shell injection (args are an array).

`${user}:R` uses `USERNAME` / `USER`. That is existing behaviour; the proposal does **not** change how the account name is chosen.

### 3. Existing code

See snippet under V1 (line 83 is the second `spawnSync`).

### 4. Safest correction

**One shared `windowsIcaclsPath()`** used by both V1 and V2 (do not leave one call on PATH). Same absolute executable, same `/grant:r` arguments.

### 5. Compatibility / functionality / deployment

Identical to V1. Grant must remain **read-only** for the current user. Changing `:R` to `:F` would weaken or over-permission the key file — **out of scope**.

### 6. Test plan

Covered by V1’s plan (both calls in one function). After the patch, neither line should spawn an unqualified `'icacls'`.

---

## V3 — Express version disclosure (`server.ts` line 1044)

### 1. Location

- File: `Associate_application/server.ts`
- Function: `startServer`
- Line: **1044** — `const app = express();`
- Sonar: `typescript:S5689` — frameworks should not disclose version information (Express `X-Powered-By`)

Sonar flags the `express()` constructor because the default app sends a response header such as `X-Powered-By: Express`.

### 2. Risk in simple language

Every HTTP response can tell a scanner “this is Express.” That does **not** by itself break login or leak client PAN/passwords. It helps an attacker pick Express-specific tricks.

This is **information disclosure**, not an authentication bypass. Severity MINOR is appropriate for a loopback-first app, but disabling the header is cheap and standard.

### 3. Existing code

```1043:1049:Associate_application/server.ts
async function startServer() {
  const app = express();
  // Only enable proxy trust when explicitly opted in. Never use trust proxy = true (blind).
  if (TRUST_PROXY) {
    app.set('trust proxy', 'loopback');
  }
  app.use(express.json({ limit: '20mb' }));
```

There is currently **no** `app.disable('x-powered-by')`.

### 4. Safest correction

Immediately after creating the app (before routes and `listen`):

```ts
async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  // existing TRUST_PROXY and json parser unchanged
```

**Do not:**

- Change `TRUST_PROXY`, cookie flags, rate limits, or `HOST`.  
- Add helmet or other middleware in this patch (would expand scope).  
- Alter CORS or HTTPS settings.

### 5. Compatibility / functionality / deployment

| Concern | Effect |
|---------|--------|
| Windows / Linux | None — Express setting only |
| Functionality | Clients and Playwright ignore `X-Powered-By`. Login, ledger APIs, and UI unchanged |
| Deployment | No Docker/env/`HOST` change. Reverse proxies that looked for this header (unusual) would stop seeing it — not used by this app |
| Auth | Unaffected |

### 6. Test plan (after approval; `data-e2e` / isolated server on :3100)

1. Start E2E server only (`DATA_DIR=data-e2e`, `E2E_ISOLATION=1`).  
2. `GET /api/health` **without** requiring a session.  
3. Assert response headers do **not** include `X-Powered-By` (case-insensitive).  
4. Assert status still 200 and JSON body unchanged in shape.  
5. Regression: `e2e/auth.smoke.spec.ts` (login, logout, unauthenticated ledger 401).  
6. Do not weaken login tests.  
7. Re-scan Sonar: V3 on `server.ts` ~1044 should close.

Optional one-liner after approval (not run now):

```powershell
# Isolated health check only — do not point at live data
Invoke-WebRequest http://127.0.0.1:3100/api/health | Select-Object -ExpandProperty Headers
```

---

## Combined patch (when approved)

| File | Change |
|------|--------|
| `backupCrypto.ts` | Absolute `icacls.exe` for both spawn calls; skip if binary missing |
| `server.ts` | `app.disable('x-powered-by')` right after `express()` |

**Not in this patch:** `scripts/e2e-prepare-data-dir.mjs` duplicate `icacls` PATH usage, any UI/finance/auth logic, Docker, `.env`, Git.

---

## Safety constraints (execution phase, if approved later)

- Isolated `data-e2e` only for backup/key ACL tests.  
- Never restore into `./data`.  
- Never rotate production or live backup keys.  
- Do not commit/push unless explicitly requested.  
- Do not mark tests passed unless executed.

---

## Stop point

**Proposal complete. Awaiting approval before any file edits or test runs.**
