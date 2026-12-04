# Stage 7D — Registration Charges and Payment History Requirements Audit

**Date:** 2026-11-20  
**Scope:** Documentation only — understand current financial model; identify gaps and decisions for registration charges and payment history  
**Code / UI / data / git:** Unchanged  
**Sources:** `src/types/ledger.ts`, `server.ts` (`sanitizeFiling` / `sanitizeGstFiling`), `src/utils/ledgerUtils.ts`, CSV/Excel exporters, client/GST modals, Stage 3–4 E2E reports, `DATA_INTEGRITY_REPORT.md`, `FINAL_QA_AND_PRODUCTION_READINESS_REPORT.md`  

---

## 1. Current implementation

### 1.1 IT filing (`FilingRecord`)

| Field | Role today |
|-------|------------|
| `assessmentYear` | Key for the filing |
| `filingDate` | Optional date string |
| `fees` | Billed associate fee for that AY (the only IT charge line) |
| `received` | **Single cumulative** amount received for that AY |
| `balance` | Server-computed `max(0, fees − received)` (Stage 7A) |
| `paymentType` | Latest/only mode string (`PAYMENT_TYPES` + free text) |
| `paymentReceiveDate` | Latest/only payment date string |

**Not present:** registration charge, tax, interest, payment array, payment id, reference, per-payment remarks, reversals.

### 1.2 GST month (`GstMonthlyFiling`) + company (`GstClientRecord`)

| Field | Role today |
|-------|------------|
| Month `fees`, `interest`, `tax` | Charge components |
| Month `total` | Server-computed `fees + interest + tax` |
| Company `totalReceived` | **Single cumulative** payment for the whole company (not per month) |
| Outstanding | `max(0, Σ month totals − totalReceived)` |

**Not present:** registration charge, per-month received, payment history, payment mode/date/reference on GST.

### 1.3 Client create / edit APIs (financially relevant)

| API | Behaviour |
|-----|-----------|
| `POST /api/clients` | Optional nested `filings` → `sanitizeFiling` |
| `POST /api/clients/:id/filings` | Upsert one IT filing (overwrites prior year record) |
| `PUT /api/clients/:id` | Identity fields; filings via filing endpoint |
| `POST /api/gst/clients` / `PUT` | Company fields including cumulative `totalReceived` |
| `POST /api/gst/clients/:id/filings` | Upsert month charges (no payment lines) |
| IT/GST import | Maps Excel-ish rows into the same cumulative fields |

There is **no** `POST …/payments` append API.

### 1.4 Payment recording and outstanding (as coded)

| Domain | How payment is recorded | Outstanding |
|--------|-------------------------|-------------|
| IT | Overwrite `received` (+ overwrite `paymentType` / `paymentReceiveDate`) | `max(0, fees − received)` |
| GST | Overwrite company `totalReceived` | `max(0, Σ totals − totalReceived)` |

“Multiple payments” in practice = raising the cumulative total; prior instalments are **not** retained as rows.

### 1.5 Excel / CSV / reports

| Export | Charge / payment columns |
|--------|---------------------------|
| IT CSV / All Data | Amount Billed (`fees`), Received, Outstanding, Payment Mode, Payment Date — **one row per AY filing** |
| IT Client Summary Excel helpers | Per-AY Fees / Received / Balance; Total Received |
| GST Excel | Fees, Interest, Tax, Total, Total Recd, Outstanding — **no payment mode/date**; Total Recd is company-level repeated |

No registration column. No multi-row payment ledger sheet.

### 1.6 Existing financial E2E

| Suite | Coverage relevant to this audit |
|-------|----------------------------------|
| Stage 3 IT/GST | Fees/interest/tax/totals; cumulative pay; asserted **registration absent**; payment history = metadata only |
| Stage 7A | Server IT balance recomputation |
| Stage 4 | Dashboard/export totals from current cumulative model |

---

## 2. Answers to the Stage 7D questions

Answers distinguish **what the code does today** vs **what owners must decide**. Nothing below invents a business rule as settled product policy.

| Question | Current product behaviour | Owner decision needed? |
|----------|---------------------------|-------------------------|
| **Is registration charge applicable to IT, GST or both?** | **Neither.** No `registration` field on IT or GST types/UI/API. `DATA_INTEGRITY_REPORT.md` mentions “registration charge paths” historically, but Stage 3 verified the field is absent. | **Yes** — IT only / GST only / both / not required |
| **One-time client charge or filing-wise?** | N/A (unimplemented). Closest analogues: IT charges are **filing-wise (per AY)**; GST charge lines are **per month**; GST money received is **company-level**. | **Yes** |
| **Should payment history record multiple payments against one filing?** | **No** today — one cumulative number (+ latest mode/date on IT only). | **Yes** |
| **Should each payment have date, amount, mode, reference and remarks?** | Partially on IT only: amount (via cumulative `received`), mode, date. **No** reference or per-payment remarks. GST payments have **none** of these. | **Yes** (which fields are mandatory) |
| **Can payments be edited or reversed?** | Only by **editing the cumulative total** (and IT mode/date). No reverse/void of an instalment; no audit trail of prior values. | **Yes** |
| **Should outstanding = total charges − all recorded payments?** | **Conceptually yes**, but “all payments” is a **single cumulative** today: IT `fees − received`; GST `Σ month totals − totalReceived`. Not a sum of a payment array. | **Yes** if moving to line-item payments (and whether registration enters “total charges”) |
| **How should historical records without payment history be handled?** | All current records are cumulative-only. No migration path exists. | **Yes** — see §6 |
| **Should reports show individual transactions and total outstanding?** | Reports show **filing/month aggregates** + outstanding; **not** individual payment transactions. | **Yes** |

---

## 3. Missing capabilities

1. Registration charge field(s) and UI/API validation for IT and/or GST.  
2. Append-only (or explicitly versioned) **payment history** collections.  
3. Per-payment: id, date, amount, mode, reference, remarks; optional link to filing/month.  
4. GST per-period or allocated payments (today only company pool).  
5. Edit / reverse / void rules with audit trail.  
6. Derived totals: `received` / `totalReceived` / `balance` / outstanding from payment lines (and registration if added).  
7. Reports/exports listing transactions + outstanding.  
8. Import/export mapping for new columns without breaking existing Excel masters.  
9. Migration of legacy cumulative-only filings/companies.

---

## 4. Proposed data model (for owner review — not implemented)

Illustrative only; implement only after approval of §5 questions.

### 4.1 Optional registration charge

**Option A — Filing/month charge (aligns with IT AY / GST month billing):**

```ts
// IT FilingRecord addition
registrationCharge?: number; // default 0

// GST GstMonthlyFiling addition
registrationCharge?: number; // default 0
// total = fees + interest + tax + registrationCharge
```

**Option B — One-time client/company charge:**

```ts
// ClientRecord / GstClientRecord
registrationCharge?: number;
registrationChargeDate?: string;
registrationChargePaid?: boolean; // or fold into payment history
```

### 4.2 Payment history (recommended direction if feature is approved)

```ts
interface PaymentEntry {
  id: string;
  date: string;
  amount: number;
  mode: string;       // reuse PAYMENT_TYPES + free text
  reference?: string;
  remarks?: string;
  createdAt: string;
  voidedAt?: string;  // if reversals are soft-voids
}

// IT: on FilingRecord
payments?: PaymentEntry[];
// received becomes derived: sum(active payment amounts)
// balance = max(0, (fees + registrationCharge?) - received)

// GST: either on company or on month — owner must choose
payments?: PaymentEntry[];
// totalReceived derived from sum(active payments)
```

Keep legacy `received` / `totalReceived` / IT `paymentType` / `paymentReceiveDate` as **derived or compatibility mirrors** during transition (see §6).

---

## 5. Proposed calculation rules (pending approval)

| Rule | Proposed default (needs sign-off) |
|------|-----------------------------------|
| IT charges | `totalCharges = fees + (registrationCharge \|\| 0)` |
| GST month charges | `total = fees + interest + tax + (registrationCharge \|\| 0)` |
| Active payments | Sum amounts where `voidedAt` is empty |
| IT outstanding | `max(0, totalCharges − Σ payments)` |
| GST outstanding | If company-level payments: `max(0, Σ month totals − Σ payments)`; if per-month payments: sum of per-month outstandings |
| Server authority | Always recompute derived `received` / `balance` / `total` / `totalReceived` (extend Stage 7A pattern) |
| Overpayment | Outstanding floors at 0; optional credit flag — **owner decision** |

---

## 6. Questions requiring owner approval

1. **Scope of registration:** IT, GST, both, or drop from requirements?  
2. **Registration granularity:** one-time per client/company vs per AY / per GST month?  
3. **Is registration part of “billed” for outstanding**, or billed separately / informational only?  
4. **Payment history required for:** IT only, GST only, or both?  
5. **GST payment allocation:** company pool (current), per month, or both?  
6. **Mandatory payment fields:** date, amount, mode, reference, remarks — which required?  
7. **Edits:** allow edit in place, append-only + void, or admin-only reverse?  
8. **Historical backfill:**  
   - (a) Leave legacy as cumulative-only; new payments use history going forward; or  
   - (b) Synthesize one synthetic payment row from existing `received` / `totalReceived` on first edit; or  
   - (c) Freeze legacy and dual-read forever.  
9. **Reports:** new “Payment ledger” sheet/CSV vs extend All Data with repeated rows per payment?  
10. **Excel import:** how to treat masters that only have cumulative Received / Total Recd?  
11. **Confirm IT `fees` remains associate fees** (not Income-Tax “tax payable”) — Stage 3 ambiguity.  

---

## 7. Migration and backward-compatibility risks

| Risk | Severity | Notes |
|------|----------|-------|
| Existing `ledger.json` / backups lack `payments[]` and `registrationCharge` | High | Readers must default missing → `[]` / `0` |
| Dual meaning of `received` during transition | High | If both cumulative and Σ payments exist, they can diverge |
| GST company `totalReceived` vs new per-month payments | High | Outstanding formulas and dashboards break if mixed without rules |
| Excel/CSV column layout change | Medium | Downstream spreadsheet users / import templates |
| Encrypted backups (Stage 7C) of old shape | Medium | Restore still valid JSON; new code must accept old shape |
| UI/E2E assumptions (Stage 3–4, 7A) | Medium | Full finance regression rewrite needed after implementation |
| Soft-void vs hard-delete of payments | Medium | Audit/compliance expectation unknown |
| Overwrite behaviour of current UI | Low–Medium | Users may expect “edit received” to remain; history UX is different |

**Do not migrate or rewrite live records in this stage** (per brief). Any future migration must be explicit, backed up, and reversible.

---

## 8. Recommended implementation sequence (after approval)

1. **Owner decisions** on §6 (especially registration scope + payment history scope + GST allocation + legacy backfill).  
2. **Freeze calculation rules** in a short signed spec (charges, outstanding, void rules).  
3. **Schema + server sanitizers** (derive totals; never trust client outstanding).  
4. **APIs:** append payment, list payments, void/edit per policy; keep identity APIs stable.  
5. **Compatibility layer:** read legacy cumulative fields; optional one-time synthetic payment on upgrade path (if approved).  
6. **UI:** payment history panel; registration inputs where approved.  
7. **Exports/reports** for transactions + outstanding.  
8. **Import mapping** for old Excel masters.  
9. **E2E:** extend Stage 3/4/7A coverage; isolated `data-e2e/` only.  
10. **Staging UAT** with real-device owners before touching production ledger.

**Explicit non-goals until approved:** code/UI/database changes, live ledger edits, deleting historical records.

---

## 9. Traceability to prior stages

| Finding ID | Status after this audit |
|------------|-------------------------|
| FINAL_QA **F1** — registration + payment history not implemented | **Confirmed** — still absent; requirements unresolved |
| Stage 3 registration N/A / payment history metadata-only | **Confirmed** |
| Stage 7A IT balance server recompute | Remains the pattern to extend if payment lines are added |

---

## 10. Stop point

**Stage 7D complete (audit only).** No application or data changes were made.  

Awaiting owner answers to §6 and approval before any implementation of registration charges or payment history.
