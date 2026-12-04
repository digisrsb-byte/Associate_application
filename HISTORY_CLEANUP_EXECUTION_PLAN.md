# HISTORY CLEANUP EXECUTION PLAN (Stage 3A — PREP ONLY)

**Date:** 2026-11-20  
**Status:** Commands prepared — **NOT EXECUTED**  
**Working branch now:** `security/phase1-password-reset` @ `b788ca8`  
**Tooling note:** `git filter-repo` is **not installed** in this environment yet. Install before execution (see §3).

Recovery backup already created — see `REPOSITORY_RECOVERY_BACKUP_REPORT.md`.  
Verification design — see `POST_CLEANUP_VERIFICATION_PLAN.md`.

---

## 1. Objects / refs that must be cleaned

### Commits containing plaintext portal exposure

| Commit | Subject | On `origin/main`? | On feature? | Issue |
|--------|---------|-------------------|-------------|-------|
| `ecb6037` | second commit | **Yes** | ancestor | Plaintext backups (3×8) + ledger plaintext (1) + seed strings in `server.ts` |
| `e82f0ae` | security phases 1–6 | No (local only) | Yes | Still carries plaintext backup blobs + same ledger blob |
| `b788ca8` | remove tracked backups | No (local only) | tip | Backups deleted from tip tree; ledger blob still historical plaintext |
| `860adb8` | first commit | ancestor | ancestor | README only — no cleanup required |

### Branches / remotes to rewrite

| Ref | Current tip | Cleanup role |
|-----|-------------|--------------|
| `origin/main` / local `main` | `ecb6037` | Must be rewritten then force-pushed |
| `security/phase1-password-reset` | `b788ca8` | Rebuild onto cleaned `main` (preserve security code without secret blobs) |
| Tags `pre-history-rewrite-*` | local | Keep as rollback markers; do not push until cleanup succeeds (optional) |

### Paths to purge / sanitize in history

| Path | Action |
|------|--------|
| `data/backups/**` | Remove from **all** history |
| `data/ledger.json` | Remove from history **or** replace every blob with sanitized JSON (no portal passwords; prefer remove + stop tracking) |
| Historical `server.ts` demo seed passwords | Ensure final history only has F-01b-clean source (comes for free if rebuilt from cleaned tip) |

**Do not** rewrite live WT `data/ledger.json` / `data/auth.json` / `.env` as part of filter — keep them outside the disposable clone workflow.

---

## 2. Safe rewrite strategy (how both branches are handled)

### Principle

Never run filter-repo inside the only working copy. Use a **disposable clone** from the recovery mirror.

### Flow (approved execution later)

```text
1. Install git-filter-repo
2. Clone from recovery MIRROR into disposable directory
3. filter-repo: strip data/backups/** and data/ledger.json from all history
4. On cleaned repo: recreate main tip with desired secure tree:
   - Option recommended: orphan or reset main to a clean commit that contains
     the Stage 1 security tree WITHOUT data/ledger.json and WITHOUT backups
   - Practical approach below (§4) rebuilds from filter-repo result + cherry-picks
5. Verify (§ POST_CLEANUP_VERIFICATION_PLAN)
6. Force-push cleaned main with --force-with-lease (NOT run in 3A)
7. Rebuild feature branch from cleaned main; force-push feature only if/when publishing
8. Rotate portal passwords (operator)
```

### Why both `origin/main` and the feature branch?

- `origin/main` currently **serves** the plaintext files.  
- Feature branch history still **contains** those blobs in parents even after Stage 2 tip deletion.  
- Cleaning only the feature tip is insufficient; cleaning only `main` without rebuilding the feature leaves divergent secret-containing feature history.

---

## 3. Prerequisite — install `git-filter-repo` (not run in 3A as cleanup)

```powershell
# PREP / EXECUTION (when approved) — install tool only first if desired
python -m pip install git-filter-repo
git filter-repo --version
```

Alternative: BFG Repo-Cleaner — not preferred; commands below assume `git-filter-repo`.

---

## 4. Exact cleanup commands (DO NOT RUN until approved)

> Replace `STAMP` with `20261120-163350` (or current backup stamp).  
> Paths assume parent folder `...\associate\`.

### 4.1 Create disposable clone from mirror

```powershell
cd "C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate"
$MIRROR = ".\_GIT_RECOVERY_BACKUPS\Associate_application.git.mirror-20261120-163350"
$WORK = ".\_HISTORY_CLEANUP_WORK\Associate_application-clean"
Remove-Item -Recurse -Force $WORK -ErrorAction SilentlyContinue
git clone $MIRROR $WORK
cd $WORK
git checkout security/phase1-password-reset
```

### 4.2 Purge sensitive paths from all history

```powershell
# Removes path from every commit; rewrites commit hashes
git filter-repo --force --invert-paths `
  --path data/backups/ `
  --path data/ledger.json
```

Notes:

- `--force` needed because the clone is not a fresh GitHub clone URL in some setups.  
- This deletes `data/ledger.json` from history entirely (recommended vs trying to edit JSON blobs). Live encrypted ledger remains only in the real UAT working tree (never re-add unless sanitized policy).  
- After this, security commits’ hashes change; tips move.

### 4.3 Ensure `.gitignore` still ignores secrets (from rewritten tip)

Confirm rewritten tip still contains Stage 1 `.gitignore` rules for `data/backups/`, etc. If filter-repo dropped commits oddly, re-apply from known good tree:

```powershell
# Only if needed after inspection — DO NOT RUN in 3A
# git checkout pre-filter security files from backup bundle documentation
```

### 4.4 Rebuild branch tips cleanly (recommended explicit model)

After path filtering, expected state:

- `main` lineage no longer has backups/ledger files.  
- Feature commits rewritten; tip should still have security source from `e82f0ae`/`b788ca8` equivalents.

If the tip is messy, preferred explicit rebuild:

```powershell
# ILLUSTRATIVE — run only after filter-repo + inspection
# 1) Create orphan clean main from current feature tip tree (security code, no ledger/backups)
git checkout --orphan main-clean
git reset
# add only intended paths (path-by-path), excluding data/ledger.json and backups
# git add -- <safe paths...>
# git commit -m "security: clean root without historical plaintext ledger/backups"
# git branch -M main
```

Prefer path-filter alone if verification passes without orphan.

### 4.5 Point local remotes for push prep (no push in 3A)

```powershell
git remote -v
# ensure origin is https://github.com/digisrsb-byte/Associate_application.git
```

---

## 5. Force-push commands (**IDENTIFIED — NOT EXECUTED**)

```powershell
# AFTER verification passes on disposable clone:

# Update origin/main (requires admin rights on GitHub)
git push --force-with-lease=refs/heads/main:ecb603720deb6947171c8dcc38773e162ded1d05 origin main

# Publish cleaned feature branch (optional; only if you want remote feature)
git push --force-with-lease origin security/phase1-password-reset
```

`--force-with-lease` compares to expected old tip `ecb6037` for `main` to avoid clobbering unexpected remote updates.

**Do not run these in Stage 3A.**

---

## 6. How verification will work

See `POST_CLEANUP_VERIFICATION_PLAN.md` for the full scripted checklist (no plaintext counts in backups/ledger across `git rev-list --all`, branch tips, and remote after push).

---

## 7. Rollback if cleanup/verification fails

### Before any force-push

```powershell
# Abandon disposable WORK directory
Remove-Item -Recurse -Force ".\_HISTORY_CLEANUP_WORK\Associate_application-clean"

# Real app repo untouched — continue on:
#   main = pre-history-rewrite-main (ecb6037)
#   feature = pre-history-rewrite-feature (b788ca8)
```

### After accidental local rewrite of the real repo (should not happen if using disposable clone)

```powershell
cd "C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate\Associate_application"
git fetch "..\_GIT_RECOVERY_BACKUPS\Associate_application.git.mirror-20261120-163350" "+refs/heads/*:refs/heads/*"
git checkout security/phase1-password-reset
git reset --hard pre-history-rewrite-feature
git checkout main
git reset --hard pre-history-rewrite-main
```

### After force-push (emergency)

```powershell
# From mirror:
git push --force origin refs/heads/main:refs/heads/main
# where main in mirror is still ecb6037
# OR: git push --force origin ecb6037:main
```

Then notify all clones to reset/re-clone.

---

## 8. Live data protection rules during future execution

| Rule | Enforcement |
|------|-------------|
| Do not run filter-repo in the live UAT working tree | Use disposable clone only |
| Do not delete/overwrite live `data/ledger.json` | Keep UAT directory separate |
| Do not commit `.env` / `auth.json` | Keep gitignore |
| Rotate portal passwords after remote purge | Operator checklist |

---

## 9. Approval checklist for Stage 3B (execution)

- [ ] Install `git-filter-repo`  
- [ ] Run disposable clone + filter-repo path purge  
- [ ] Run post-cleanup verification locally  
- [ ] Force-push cleaned `main` with lease  
- [ ] Rebuild/push feature branch as needed  
- [ ] Operator: rotate exposed portal passwords  
- [ ] Re-clone all working copies  

**Stage 3A stops here — no filter, no rewrite, no push performed beyond creating recovery backups/tags.**
