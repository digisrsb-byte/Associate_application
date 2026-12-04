# CLIENT INITIAL SETUP GUIDE

**Audience:** Implementer handing over a clean install  
**App:** TaxLedger / Associate application  
**Do not** paste real passwords into tickets or chat logs

---

## 1. What the client receives (recommended clean package)

After approved cleanup:

- Application source or built package **without** live UAT `data/ledger.json` / `data/auth.json` / `.env`  
- `.env.example` only  
- Empty data directory **or** first-run creates empty ledger (once seed fix A1 is applied)  
- This setup guide + backup instructions  

---

## 2. Machine prerequisites

- Node.js 20+ (or version used in UAT)  
- Write access to an application `data/` folder  
- For single-PC: run on localhost only  
- For hosted: reverse proxy with HTTPS (see hosting doc)

---

## 3. First-time administrator (bootstrap)

Current product behaviour (already implemented):

1. Ensure `data/auth.json` is **absent**.  
2. Start app: `npm install` then `npm run dev` (or production start after `npm run build`).  
3. Open the app URL (local: `http://127.0.0.1:3000`).  
4. Complete **one-time bootstrap**: email + strong password (policy enforced: length, upper, lower, number, special).  
5. Bootstrap endpoint closes after success (HTTP 409 if retried).  

**Do not** ship a shared default password.

---

## 4. Encryption key

1. Generate:  
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`  
2. Set `PORTAL_PASSWORD_ENCRYPTION_KEY` in `.env` (never commit).  
3. Store a sealed offline copy for disaster recovery.  
4. Without this key, portal password reveal will not work after restore.

---

## 5. Network & cookies

| Mode | Settings |
|------|----------|
| Single PC | `HOST=127.0.0.1`, `COOKIE_SECURE=auto` or `false` |
| HTTPS production | `HOST=127.0.0.1` behind proxy, `COOKIE_SECURE=true`, `TRUST_PROXY=1` only if proxy is trusted loopback |

---

## 6. Password reset

- Local/single-PC: “Forgot password” writes a short-lived token to `data/PASSWORD_RESET_TOKEN.txt` on the server machine.  
- Hosted multi-user: plan SMTP/out-of-band delivery before go-live (current file method is insufficient for remote users).

---

## 7. First business data

1. Create IT / GST clients via UI (PAN validated).  
2. Enter filings and payments.  
3. Dashboard and reports reflect entered data only.  
4. Do not import untrusted Excel without reviewing invalid-PAN reports.

---

## 8. Backup (minimum)

Daily copy (encrypted preferred):

- `data/ledger.json`  
- `data/auth.json`  
- Separate copy of encryption key  

Test restore on a spare folder before relying on it.

---

## 9. Roles / two owners

Today: **one shared administrator** and **one shared ledger**.  
Two owners on separate devices editing simultaneously is **not** supported on JSON files — see `DATABASE_AND_HOSTING_REQUIREMENTS.md`.
