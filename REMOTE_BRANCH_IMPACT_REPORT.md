# REMOTE BRANCH IMPACT REPORT

**Date:** 2026-11-20  
**Mode:** Read-only  
**Remote:** `origin` → `https://github.com/digisrsb-byte/Associate_application.git`

---

## 1. Remote refs observed

| Ref | Tip | Contains plaintext backups in **tree**? | Contains plaintext in committed `data/ledger.json`? |
|-----|-----|------------------------------------------|-----------------------------------------------------|
| `origin/main` | `ecb6037` | **Yes** (3 files × 8 passwords) | **Yes** (1 non-placeholder) |
| `origin/HEAD` | → `origin/main` | Yes | Yes |
| Feature branch on remote | **Not published** | N/A | N/A |

Local-only refs with additional history:

| Ref | Tip | Notes |
|-----|-----|-------|
| `security/phase1-password-reset` | `b788ca8` | Not pushed; tip tree has backups removed; ledger blob still historical; parents still hold plaintext backup blobs |

---

## 2. Does GitHub currently contain the exposed data?

**Yes — via `origin/main` @ `ecb6037`.**

Anyone who can clone or browse that commit on GitHub can access:

- `data/backups/ledger-20261119-175552.json`  
- `data/backups/ledger-20261119-175639.json`  
- `data/backups/ledger-20261119-175659.json`  
- `data/ledger.json` (includes at least one non-placeholder portal password field)  
- Historical `server.ts` demo seed password strings  

Stage 1–2 feature commits are **local only** and do **not** remove objects from `origin/main`.

---

## 3. Would a history rewrite affect other contributors / branches?

| Factor | Observation | Impact if rewrite + force-push |
|--------|-------------|-------------------------------|
| Contributor count (`git shortlog`) | **1** author (`digisrsb-byte`) | Lower coordination cost, but not zero |
| Other remote branches | Only `origin/main` observed | Rewrite mainly targets `main` lineage |
| Local feature branch | Based on `ecb6037` + 2 commits | Must be **rebased or recreated** onto cleaned history |
| Other clones / CI / forks | Unknown (confirm in GitHub UI: collaborators, forks, Actions caches) | Any clone that fetched `ecb6037` retains objects until re-cloned |
| Forks | Not enumerated (no `gh` in PATH here) | If public forks exist, force-push to origin **does not** purge forks |

**Assessment:** Rewrite is **operationally feasible** for a single-maintainer private repo, but still requires:

1. Explicit approval (Phase 6D)  
2. Force-push to `origin/main`  
3. Rebuild/repoint of `security/phase1-password-reset`  
4. Password rotation (assume leak)  
5. Communication to anyone who cloned  

If the GitHub repo is **public**, treat exposure as Internet-wide until rewrite + rotation + cache considerations are handled.

---

## 4. What remains safe without rewrite

| Item | Status |
|------|--------|
| Live WT `data/ledger.json` (encrypted portal fields) | Operational; **uncommitted** relative to historical blob |
| Live `data/auth.json` / `.env` | Gitignored; not in history scan |
| Offline encrypted quarantine | Outside repo; intact |
| Feature tip backup path deletions | Good for **future** trees once pushed **after** history cleanup (pushing only `b788ca8` onto dirty `main` history is insufficient) |

---

## 5. Recommended remote posture before cleanup

1. Confirm GitHub visibility (private vs public) in the UI.  
2. Confirm collaborators / deploy keys / forks.  
3. Do **not** merge feature → `main` until history cleanup strategy is chosen (otherwise you publish security code while leaving plaintext blobs on `main`).  
4. Prefer: clean history (or replace `main` tip with sanitized tree + accept old blobs until rewrite) — see `GIT_HISTORY_CLEANUP_PLAN.md`.

---

## Stop

No remote changes were made. Awaiting approval for any cleanup execution.
