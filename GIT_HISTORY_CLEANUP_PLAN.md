# GIT HISTORY CLEANUP PLAN (Phase 6D — NOT EXECUTED)

**Date:** 2026-11-20  
**Status:** Plan only — **awaiting separate approval**  
**Forbidden until approved:** `git filter-repo`, BFG, `filter-branch`, `reset --hard` of shared tips, rebase of published history, **force-push**

Related: `HISTORICAL_GIT_EXPOSURE_REPORT.md`, `REMOTE_BRANCH_IMPACT_REPORT.md`

---

## 1. Goals

1. Remove from **all reachable Git history** (local + `origin/main`):
   - Plaintext backup JSON under `data/backups/`
   - Sensitive portal password values inside historical `data/ledger.json` (replace with sanitized seed or encrypted-only export **without** shipping live PII if possible)
   - Historical demo seed password strings in old `server.ts` blobs (already fixed in tip of feature; must not remain on rewritten `main` ancestry)
2. Preserve application source history where possible (security commits `e82f0ae` / `b788ca8` should survive or be re-applied cleanly).
3. Keep live WT `data/ledger.json` / `auth.json` / `.env` **untouched** by rewrite tooling.
4. Assume credentials were exposed → **rotate portal passwords**.

---

## 2. Pre-cleanup inventory (already known)

| Object | Action in rewrite |
|--------|-------------------|
| `data/backups/ledger-20261119-175552.json` | Delete from all history |
| `data/backups/ledger-20261119-175639.json` | Delete from all history |
| `data/backups/ledger-20261119-175659.json` | Delete from all history |
| Other `data/backups/*` in history | Delete from all history |
| `data/ledger.json` historical blobs | Replace with sanitized fixture **or** strip `password` fields / remove file from history and stop tracking |
| `server.ts` @ `ecb6037` seed passwords | Ensure rewritten history only contains F-01b-clean version |
| Demo `data/*.xlsx` | Decide: keep, remove from history, or leave (PII risk) |

Offline encrypted copies of the five backups already exist outside the repo (Phase 6A). Verify again before rewrite.

---

## 3. Backup & recovery procedures (mandatory before rewrite)

### 3.1 Full mirror backup (recoverable)

```text
# Example pattern (DO NOT RUN until approved):
git clone --mirror <origin-url> Associate_application.git.mirror-YYYYMMDD
# Store mirror on offline / access-restricted media
# Also zip working tree EXCLUDING node_modules but INCLUDING .git if needed for dual backup
```

Verify mirror: `git --git-dir=... log --oneline -5` matches expected tips.

### 3.2 Tag current tips (local)

```text
# After approval only:
git tag pre-history-rewrite-main ecb6037
git tag pre-history-rewrite-feature b788ca8
```

### 3.3 Confirm Phase 6A quarantine

- `_SECURE_BACKUPS_OUTSIDE_GIT/encrypted-20261120/*.aes` (14 files)  
- `_SECURE_BACKUP_KEY/backup-archive.key`  
- Decrypt sample verify (counts only)

### 3.4 Rollback

If rewrite goes wrong **before** force-push:

- Reset local branches to `pre-history-rewrite-*` tags / mirror  

If rewrite was force-pushed:

- Force-push mirror’s previous `main` back (coordinated)  
- Notify all clones to reset  

---

## 4. Recommended cleanup approach (when approved)

### Option A — `git filter-repo` (preferred over BFG/filter-branch)

High-level steps (illustrative — **not run now**):

1. Work on a disposable clone from the mirror.  
2. `git filter-repo` path removal for `data/backups/**`.  
3. Either:
   - `--path data/ledger.json --invert-paths` (stop tracking entirely), **or**
   - blob callback / replace to strip password fields / substitute sanitized JSON.  
4. Re-apply or cherry-pick security commits if needed so tip matches intended secure codebase **without** reintroducing secrets.  
5. Verify:  
   - `git rev-list --all | while read c; do git grep -n '"password"' $c -- data/; done` shows no non-placeholder portal secrets  
   - No `data/backups/**` in any tree  
   - `server.ts` history lacks banned seed strings  
6. Force-push `main` with lease: `git push --force-with-lease origin main`  
7. Rebuild feature branch from cleaned `main`, cherry-pick security commits if absent, force-push feature if published.  
8. Expire reflogs / run `git gc --prune=now` locally; ask others to **re-clone**.

### Option B — Orphan new root (nuclear)

Create a new orphan branch with only the desired secure tree (no legacy blobs), make it `main`, force-push. Loses granular history; simplest purge.

### Option C — Accept history + rotate only (no rewrite)

Only if repo is private, tightly controlled, and business accepts residual Git exposure. **Not recommended** while `origin/main` still serves plaintext backups.

---

## 5. Verification checklist (post-rewrite, pre- and post-push)

| Check | Pass criteria |
|-------|---------------|
| No `data/backups/**` in any commit tree | `git log --all -- data/backups` empty |
| No non-placeholder portal passwords in historical JSON | Scripted count scan = 0 |
| No banned seed strings in historical `server.ts` | Scan = 0 |
| Live WT ledger/auth/.env unchanged | File hashes / mtimes checked |
| Feature security code present | Login, encrypt, bind, bootstrap, PAN, cookies still in tip |
| Mirror retained | Rollback possible |

---

## 6. Coordination & secrets rotation

1. Notify sole author / any collaborators: pause pushes.  
2. Rotate exposed **portal** passwords (and any reused credentials).  
3. Rotate `PORTAL_PASSWORD_ENCRYPTION_KEY` only with a planned re-encrypt of live ledger (separate change).  
4. After force-push: everyone re-clones; delete old local clones.  
5. Review GitHub: Actions artifacts, Packages, fork network (if any).

---

## 7. Explicit non-actions in this Stage 3 document

- No filter-repo / BFG / filter-branch executed  
- No force-push  
- No modification of live `data/ledger.json`  
- No push of feature branch  

---

## 8. Approval gate

Reply with what you approve, for example:

- [ ] Create mirror backup + tags only  
- [ ] Execute Option A filter-repo on disposable clone  
- [ ] Execute Option B orphan root  
- [ ] Force-push cleaned `main`  
- [ ] Rebuild feature branch onto cleaned history  
- [ ] Portal password rotation (operator)

**Default recommendation:** Mirror backup → Option A on disposable clone → verify → force-push `main` with lease → rebuild feature → rotate portal passwords.
