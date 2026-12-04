# HISTORICAL GIT EXPOSURE REPORT

**Date:** 2026-11-20  
**Mode:** READ-ONLY investigation (no filter-repo / BFG / reset / rebase / force-push)  
**Rule:** Actual password / token / key values are **not** printed

---

## Executive summary

| Finding | Severity | Location |
|---------|----------|----------|
| Plaintext portal passwords in **3 tracked ledger backups** | **High** | Introduced in `ecb6037` (“second commit”); still on **`origin/main` / GitHub** |
| Plaintext portal password(s) in committed **`data/ledger.json`** (1 non-placeholder) | **High** | Same commit; still on **`origin/main`**, local `main`, and feature branch tip (ledger file was never rewritten in Stage 1–2 commits) |
| Demo seed portal password strings in historical **`server.ts`** | **Medium** | Present in `ecb6037` tree; **removed** in feature commit `e82f0ae` (not on `origin/main` until merge/push of cleaned history) |
| `.env` / `auth.json` / reset tokens in Git history | **None found** | Never tracked as live secrets (`.env.example` only) |

**Critical point:** Removing backups in Stage 2 (`b788ca8`) stops **future** tracking on the feature branch tip, but **does not erase** blobs reachable from `ecb6037` / `e82f0ae` / `origin/main`. Anyone with the GitHub repo (or a clone of `main`) can still recover the plaintext backup files and the historical ledger blob.

---

## 1. Repository map

| Ref | Tip | Notes |
|-----|-----|-------|
| `origin` | `https://github.com/digisrsb-byte/Associate_application.git` | Remote present |
| `origin/main` | `ecb6037` | Default remote branch |
| Local `main` | `ecb6037` | Tracks `origin/main` |
| `security/phase1-password-reset` (HEAD) | `b788ca8` | Ahead of main by 2 commits (`e82f0ae`, `b788ca8`) — **not pushed** |
| Local `dev` | Absent | |
| All commits (rev-list) | **4** | `860adb8` → `ecb6037` → `e82f0ae` → `b788ca8` |
| Authors (`git shortlog`) | 1 (`digisrsb-byte`, 4 commits) | Suggests single-contributor repo so far |

---

## 2. Affected commits (counts only — no secret values)

### `860adb8` — “first commit”
- Contents: essentially `README.md` only  
- **No** ledger / backups / credentials found  

### `ecb6037` — “second commit” ⚠️ **REMOTE EXPOSURE**
**Contained on:** `main`, `origin/main`, and ancestors of feature branch  

| Path | Exposure (counts) |
|------|-------------------|
| `data/backups/ledger-20261119-175552.json` | **8** non-placeholder plaintext `password` fields |
| `data/backups/ledger-20261119-175639.json` | **8** plaintext |
| `data/backups/ledger-20261119-175659.json` | **8** plaintext |
| `data/backups/ledger-20261120-103329.json` | 0 password fields |
| `data/backups/ledger-20261120-111418.json` | placeholders only (`NOT SET`) |
| `data/ledger.json` | **1** non-placeholder plaintext; 8 placeholders; **0** `passwordEnc` |
| `server.ts` | **3** banned demo seed password strings present in source |

Also introduced demo Excel workbooks under `data/*.xlsx` (not scanned for embedded secrets in this pass; treat as sensitive business files if shared).

### `e82f0ae` — “security: implement phases 1–6…” (local feature only)
**Contained on:** `security/phase1-password-reset` only (not on `origin/main`)  

| Path | Exposure |
|------|----------|
| Same three plaintext backup JSONs | Still in **tree** (parent of Stage 2) — **8+8+8** plaintext |
| `data/ledger.json` | Unchanged blob vs `ecb6037` — still **1** plaintext (live encrypted ledger was never committed) |
| `server.ts` | Demo seed passwords **removed** (F-01b) |

### `b788ca8` — “security: remove tracked plaintext backup files” (local feature tip)
**Contained on:** feature branch tip only  

| Path | Exposure |
|------|----------|
| Backup JSON paths | **Deleted from this commit’s tree** (blobs remain reachable via parents / `main`) |
| `data/ledger.json` | Still historical blob with **1** plaintext |

---

## 3. Branches vs remote

| Exposure class | Local feature tip `b788ca8` | Local `main` | **`origin/main` (GitHub)** |
|----------------|----------------------------|--------------|----------------------------|
| Plaintext backup files in **current tree** | No (deleted) | **Yes** | **Yes** |
| Plaintext backup blobs in **reachable history** | **Yes** (via `e82f0ae`/`ecb6037`) | **Yes** | **Yes** |
| Plaintext in committed `data/ledger.json` | **Yes** (old blob) | **Yes** | **Yes** |
| Demo seed strings in current `server.ts` tip | No | **Yes** (`ecb6037`) | **Yes** |
| Live `.env` / `auth.json` in Git | No | No | No |

**Conclusion:** Exposure is **not local-only**. It is present on the **GitHub remote default branch** `origin/main` at `ecb6037`.

---

## 4. Credentials / tokens / keys

| Artifact | In history? |
|----------|-------------|
| Live `.env` with encryption key | **Not found** tracked |
| `data/auth.json` password hashes | **Not found** tracked |
| `PASSWORD_RESET_TOKEN*` | **Not found** tracked |
| `.env.example` | Tracked; placeholders only (empty key) after Stage 1 |

---

## 5. What Stage 1–2 did **not** fix

1. **`origin/main` still serves plaintext backups + plaintext ledger password.**  
2. Feature branch tip still **commits** the pre-encryption `data/ledger.json` blob (because live encrypted ledger was correctly kept unstaged).  
3. History rewrite (6D) is required to purge remote/historical blobs; Stage 2 only updates the feature tip’s tree for backup paths.

---

## 6. Immediate operational recommendation (outside Git rewrite)

Treat any portal passwords that appeared in those backups / historical ledger as **compromised**:

- Rotate Income-tax / GST **portal** passwords for affected clients.  
- Do **not** assume deletion from the feature tip is sufficient.  
- Keep using the offline encrypted quarantine + separate key already created in Phase 6A.

---

## 7. Investigation limits

- `gh` CLI was not available in this environment; remote presence is confirmed via `git` remotes (`origin/main` = `ecb6037`) and the GitHub URL. Public vs private visibility should be confirmed in the GitHub UI.  
- Binary demo Excel files under `data/` were not content-scanned.  
- No destructive Git commands were run.

---

## Stop

See also: `GIT_HISTORY_CLEANUP_PLAN.md`, `REMOTE_BRANCH_IMPACT_REPORT.md`.  
**Awaiting approval before any history rewrite.**
