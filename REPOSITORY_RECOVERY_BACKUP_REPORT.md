# REPOSITORY RECOVERY BACKUP REPORT (Stage 3A)

**Date:** 2026-11-20  
**Stamp:** `20261120-163350`  
**Mode:** Preparation only — history **not** rewritten; nothing pushed

---

## 1. Git recovery artifacts created

| Artifact | Path |
|----------|------|
| Bare mirror clone | `C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate\_GIT_RECOVERY_BACKUPS\Associate_application.git.mirror-20261120-163350` |
| Bundle (`--all`) | `C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate\_GIT_RECOVERY_BACKUPS\Associate_application.all-20261120-163350.bundle` |
| Refs snapshot | `C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate\_GIT_RECOVERY_BACKUPS\refs-20261120-163350.txt` |
| Manifest JSON | `C:\Users\SRSB HR SOLUTIONS\OneDrive\Desktop\associate\_GIT_RECOVERY_BACKUPS\backup-manifest-20261120-163350.json` |

| Check | Result |
|-------|--------|
| Mirror `refs/heads/main` | `ecb603720deb6947171c8dcc38773e162ded1d05` |
| Mirror `refs/heads/security/phase1-password-reset` | `b788ca8ba70b0c2c8dedcf87006610f5de4c27ca` |
| Mirror size | ~1.6 MB |
| Bundle size | ~1.4 MB |
| Live ledger modified by backup step | **No** |

### Local recovery tags (not pushed)

| Tag | Target |
|-----|--------|
| `pre-history-rewrite-main` | `ecb6037` |
| `pre-history-rewrite-feature` | `b788ca8` |

---

## 2. External encrypted backup confirmation (Phase 6A)

| Item | Status |
|------|--------|
| Encrypted dir `..\_SECURE_BACKUPS_OUTSIDE_GIT\encrypted-20261120\` | **14** `.aes` files present |
| Raw quarantine `..\raw-20261120\` | **14** files present |
| Separate key `..\_SECURE_BACKUP_KEY\backup-archive.key` | **Present** (32-byte key material; outside repo) |
| Key co-located with ciphertext? | **No** |

These remain the authoritative offline copies of the sensitive backup JSON removed from the feature tip.

---

## 3. Working tree / live data

| Path | Status after Stage 3A prep |
|------|----------------------------|
| `data/ledger.json` | Untouched by this step |
| `data/auth.json` | Untouched |
| `.env` | Untouched |
| Current branch | `security/phase1-password-reset` @ `b788ca8` |
| `origin/main` | Still `ecb6037` (unchanged; **not** pushed to) |

---

## 4. How to restore from this backup (rollback)

### Restore branches from mirror (before any force-push)

```text
git fetch <mirror-path> refs/heads/*:refs/heads/*
# or reset a disposable clone:
git clone <mirror-path> Associate_application-restored
```

### Restore from bundle

```text
git clone Associate_application.all-20261120-163350.bundle Associate_application-from-bundle
```

### Restore tagged tips in current repo (local only)

```text
git checkout main
git reset --hard pre-history-rewrite-main
git checkout security/phase1-password-reset
git reset --hard pre-history-rewrite-feature
```

(**Do not run** reset until an approved rollback; listed here for recovery documentation only.)

---

## 5. Retention recommendation

Keep `_GIT_RECOVERY_BACKUPS\` and `_SECURE_*` folders on restricted storage until post-cleanup verification succeeds and portal-password rotation is complete. Do not commit these paths into the application repo.
