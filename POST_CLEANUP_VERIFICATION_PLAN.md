# POST-CLEANUP VERIFICATION PLAN

**Date:** 2026-11-20  
**Status:** Plan only — run these checks **after** approved history rewrite on the disposable clone (and again after force-push).  
**Rule:** Do not print password / token / key values — use counts and presence checks only.

---

## 1. When to run

| Phase | Where |
|-------|--------|
| V1 — Local cleaned clone | `_HISTORY_CLEANUP_WORK\Associate_application-clean` after `git filter-repo` |
| V2 — After force-push | Fresh clone from `origin` |
| V3 — UAT working copy | Original `Associate_application` (confirm live data intact; optionally re-fetch cleaned remotes carefully) |

---

## 2. Structural checks (V1 / V2)

```powershell
# No backups path in any commit
git log --all --oneline -- data/backups
# Expect: empty

# No ledger.json in any commit (if removed from history)
git log --all --oneline -- data/ledger.json
# Expect: empty

# Tips
git rev-parse main
git rev-parse security/phase1-password-reset
git branch -a
```

---

## 3. Secret-count scan (V1 / V2)

Run a scanner equivalent to Stage 3 investigation (no value printing):

For every commit in `git rev-list --all`:

| Check | Pass criteria |
|-------|---------------|
| Files under `data/backups/` | **0** files in any tree |
| `"password"` fields in any remaining JSON under `data/` | **0** non-placeholder plaintext |
| `passwordEnc` / live client PII policy | Per product decision (prefer no real ledger in git) |
| `server.ts` contains `Ramesh@2026` / `Priya#456` / `Suresh@789` | **0** hits in any historical blob |
| `.env` with non-empty `PORTAL_PASSWORD_ENCRYPTION_KEY=` | **0** |
| `data/auth.json` tracked | **0** |

Example driver (illustrative):

```powershell
# After cleanup only — write results to a local report file with COUNTS only
node scripts/phase6-history-verify.mjs
# (script to be added at execution time if not present; must not echo secrets)
```

---

## 4. Functional smoke (V1 tip or V3 UAT)

Do **not** point disposable clone at live `data/` unless intentionally testing.

On the **real** UAT app directory (unchanged live ledger):

| Test | Pass |
|------|------|
| Server health | 200 |
| Admin login | 200 |
| Ledger API strips secrets | no `password` / `passwordEnc` in JSON |
| Disk live ledger plaintext portal passwords | 0 (encrypted only) |
| Phase 1–5 / 6B / F-01b suites | All pass (optional full regression) |

---

## 5. Remote verification after force-push (V2)

```powershell
git clone https://github.com/digisrsb-byte/Associate_application.git Associate_application-verify
cd Associate_application-verify
git log --oneline --all
git log --all -- data/backups   # empty
# Re-run secret-count scan
```

Confirm GitHub UI browse of `main` no longer lists `data/backups/*.json` or a sensitive `data/ledger.json`.

---

## 6. Live data integrity (V3)

In original UAT repo / machine:

| Check | Pass |
|-------|------|
| `data/ledger.json` still present & encrypted portal fields | Yes |
| `data/auth.json` present; login works | Yes |
| `.env` key unchanged unless rotation planned | Yes |
| Phase 6A encrypted quarantine still decrypts | 14/14 |
| Recovery mirror still readable | Yes |

---

## 7. Failure criteria → rollback

Trigger rollback (see `HISTORY_CLEANUP_EXECUTION_PLAN.md` §7) if:

- Any plaintext portal password remains in rewritten history scan  
- `data/backups/**` still appears in any commit  
- Security source tip missing critical modules (`portalCrypto.ts`, auth routes, etc.)  
- Live UAT ledger/auth damaged (should not occur if disposable clone used)  
- Force-push landed but verification clone still shows old `ecb6037` trees (wrong remote / cache)  

---

## 8. Sign-off template

```text
V1 local cleaned clone: PASS / FAIL
V2 fresh origin clone: PASS / FAIL / N/A
V3 live UAT data intact: PASS / FAIL
Portal password rotation: DONE / PENDING
Cleanup owner sign-off: _______________ date: _______________
```

---

## Stop

No verification scans against a rewritten repo were run in Stage 3A (rewrite not executed). Awaiting approval for Stage 3B execution.
