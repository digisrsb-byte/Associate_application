import crypto from 'crypto';
import type {
  ClientRecord,
  FilingRecord,
  GstClientRecord,
  GstMonthlyFiling,
  LedgerState,
} from '../types/ledger.ts';
import {
  computeBalance,
  computeGstFilingTotal,
  gstClientUsesPaymentAccounting,
  sortAssessmentYears,
  sortGstMonths,
} from '../utils/ledgerUtils.ts';
import { sanitizeGstFilingCharges } from '../utils/gstFilingSanitize.ts';
import type { ImportPolicies } from './validateImport.ts';
import type { ParsedItClient } from './itMappedParse.ts';
import { canonicalGstMonthKey, gstMonthAliasGroups } from './periods.ts';
import { planGstReceived } from './gstReceived.ts';

export type ImportApplyReport = {
  clientsCreated: number;
  clientsUpdated: number;
  filingsAdded: number;
  filingsUpdated: number;
  filingsSkipped: number;
  /** GST: existing filings whose month key was rewritten to the canonical "Mon YYYY" form. */
  monthKeysNormalised?: number;
  /** GST: companies whose file Received figure was NOT applied (payment-accounting or kept saved total). */
  receivedNotApplied?: number;
};

export type IncomingGstCompany = {
  userId: string;
  companyName: string;
  phone: string;
  referenceNumber: string;
  remark: string;
  totalReceived: number;
  filings: Record<
    string,
    {
      fees: number;
      interest: number;
      tax: number;
      total?: number;
      /** Charge fields that were blank / absent in the source row. */
      blankFields?: readonly string[];
    }
  >;
  /** Already encrypted ciphertext, or omit. */
  passwordEnc?: string;
};

function sanitizeFiling(
  year: string,
  input: {
    filingDate?: string;
    fees?: number;
    received?: number;
    paymentType?: string;
    paymentReceiveDate?: string;
    mobile?: string;
    reference?: string;
    companyName?: string;
  }
): FilingRecord {
  const fees = Math.max(0, Number(input.fees) || 0);
  const received = Math.max(0, Number(input.received) || 0);
  const mobile = String(input.mobile || '').trim();
  const reference = String(input.reference || '').trim();
  const companyName = String(input.companyName || '').trim();
  return {
    assessmentYear: year.trim(),
    filingDate: String(input.filingDate || '').trim(),
    fees,
    received,
    balance: computeBalance(fees, received),
    paymentType: String(input.paymentType || '').trim(),
    paymentReceiveDate: String(input.paymentReceiveDate || '').trim(),
    ...(mobile ? { mobile } : {}),
    ...(reference ? { reference } : {}),
    ...(companyName ? { companyName } : {}),
  };
}

type IncomingItFiling = Parameters<typeof sanitizeFiling>[1] & {
  /** See ParsedItFiling.blankFields. Undefined ⇒ treat 0 as blank. */
  blankFields?: readonly string[];
  /** See ParsedItFiling.updateOnly. */
  updateOnly?: boolean;
};

/**
 * "Update existing filing" merge for IT imports.
 *
 * Blank cells in the file never erase saved data: a field only overwrites the
 * existing value when the incoming row actually carried a value for it.
 *  - Amounts (fees / received): blank is whatever `blankFields` says. An
 *    explicit 0 typed into the file is a value and DOES overwrite. When the
 *    caller gave no `blankFields`, 0 is conservatively treated as blank.
 *  - Text / dates: an empty string is always blank.
 */
function mergeItFilingForUpdate(
  year: string,
  prev: FilingRecord,
  incoming: IncomingItFiling
): FilingRecord {
  const next = sanitizeFiling(year, incoming);
  const explicitBlank = incoming.blankFields
    ? new Set<string>(incoming.blankFields)
    : null;
  const isBlank = (field: string, value: number | string): boolean => {
    if (typeof value === 'string') {
      return value === '' || (explicitBlank?.has(field) ?? false);
    }
    return explicitBlank ? explicitBlank.has(field) : value === 0;
  };

  const fees = isBlank('fees', next.fees) ? Number(prev.fees) || 0 : next.fees;
  const received = isBlank('received', next.received)
    ? Number(prev.received) || 0
    : next.received;
  const amountsProvided =
    !isBlank('fees', next.fees) || !isBlank('received', next.received);

  return {
    // Start from what is saved so nothing unknown is dropped.
    ...prev,
    assessmentYear: next.assessmentYear,
    fees,
    received,
    // Recompute the balance only when the file actually supplied an amount.
    balance: amountsProvided ? computeBalance(fees, received) : prev.balance,
    filingDate: isBlank('filingDate', next.filingDate)
      ? prev.filingDate
      : next.filingDate,
    paymentType: isBlank('paymentType', next.paymentType)
      ? prev.paymentType
      : next.paymentType,
    paymentReceiveDate: isBlank('paymentReceiveDate', next.paymentReceiveDate)
      ? prev.paymentReceiveDate
      : next.paymentReceiveDate,
    // Yearly Mob No / Reference / Company Name: blank never erases.
    ...(next.mobile ? { mobile: next.mobile } : {}),
    ...(next.reference ? { reference: next.reference } : {}),
    ...(next.companyName ? { companyName: next.companyName } : {}),
  };
}

type IncomingGstFiling = {
  fees?: number;
  interest?: number;
  tax?: number;
  total?: number;
  /** See ParsedGstFiling.blankFields. Undefined ⇒ treat 0 as blank. */
  blankFields?: readonly string[];
};

/**
 * "Update existing month" merge for GST imports.
 *
 * Fees / interest / tax only overwrite the saved value when the file actually
 * carried a value for them (explicit 0 overwrites; blank / absent keeps).
 * Payments, legacy received and any other saved properties are preserved.
 * The month total is recomputed (fees + interest + tax) only when at least
 * one charge was supplied; if nothing was supplied the month is left as is.
 */
function mergeGstFilingForUpdate(
  month: string,
  prev: GstMonthlyFiling,
  incoming: IncomingGstFiling
): GstMonthlyFiling {
  const explicitBlank = incoming.blankFields
    ? new Set<string>(incoming.blankFields)
    : null;
  const provided = (field: 'fees' | 'interest' | 'tax'): boolean => {
    const v = Math.max(0, Number(incoming[field]) || 0);
    return explicitBlank ? !explicitBlank.has(field) : v !== 0;
  };
  const pick = (field: 'fees' | 'interest' | 'tax'): number =>
    provided(field)
      ? Math.max(0, Number(incoming[field]) || 0)
      : Math.max(0, Number(prev[field]) || 0);

  if (!provided('fees') && !provided('interest') && !provided('tax')) {
    return prev;
  }
  return {
    ...prev,
    ...sanitizeGstFilingCharges(
      month,
      { fees: pick('fees'), interest: pick('interest'), tax: pick('tax') },
      prev
    ),
  };
}

/** Canonical GST month key ("Apr 2024") — unrecognised labels are kept trimmed. */
function canonicalMonthKey(label: string): string {
  return canonicalGstMonthKey(label);
}

/** Find the saved key for a month, whatever spelling it was stored under. */
function locateMonthKey(
  filings: Record<string, GstMonthlyFiling> | undefined,
  canonical: string
): string | undefined {
  if (!filings) return undefined;
  if (filings[canonical]) return canonical;
  for (const k of Object.keys(filings)) {
    if (canonicalMonthKey(k) === canonical) return k;
  }
  return undefined;
}

function sanitizeGstFiling(
  month: string,
  input: { fees?: number; interest?: number; tax?: number; total?: number }
): GstMonthlyFiling {
  const fees = Math.max(0, Number(input.fees) || 0);
  const interest = Math.max(0, Number(input.interest) || 0);
  const tax = Math.max(0, Number(input.tax) || 0);
  return {
    month: month.trim(),
    fees,
    interest,
    tax,
    total: computeGstFilingTotal(fees, interest, tax),
  };
}

export function applyItImportToLedger(
  state: LedgerState,
  clients: ParsedItClient[],
  policies: ImportPolicies,
  options?: {
    now?: string;
    newId?: () => string;
    /** Extra assessment-year labels to keep visible in the UI (e.g. from Client Summary headers). */
    seedYears?: string[];
  }
): ImportApplyReport {
  const now = options?.now || new Date().toISOString();
  const newId =
    options?.newId ||
    (() => `cli-${crypto.randomUUID().slice(0, 8)}`);

  const byPan = new Map(
    state.clients.map((c) => [c.pan.toUpperCase(), c] as const)
  );
  const filePans = new Set(clients.map((c) => c.pan.toUpperCase()));
  const importedYears = new Set<string>();

  let clientsCreated = 0;
  let clientsUpdated = 0;
  let filingsAdded = 0;
  let filingsUpdated = 0;
  let filingsSkipped = 0;

  for (const inc of clients) {
    const pan = inc.pan.toUpperCase();
    const existing = byPan.get(pan);
    if (!existing) {
      const filings: Record<string, FilingRecord> = {};
      for (const [ay, f] of Object.entries(inc.filings)) {
        // Zero-only placeholders may update an existing filing, never create one.
        if ((f as IncomingItFiling).updateOnly) continue;
        filings[ay] = sanitizeFiling(ay, f);
        importedYears.add(ay);
        filingsAdded++;
      }
      const created: ClientRecord = {
        id: newId(),
        name: inc.name || pan,
        pan,
        phone: inc.phone || '',
        referenceNumber: inc.referenceNumber || '',
        remark: inc.remark || '',
        otherMobiles: inc.otherMobiles || undefined,
        nameVariants: inc.nameVariants || undefined,
        filings,
        createdAt: now,
        updatedAt: now,
      };
      if (inc.passwordEnc) created.passwordEnc = inc.passwordEnc;
      state.clients.push(created);
      byPan.set(pan, created);
      clientsCreated++;
      continue;
    }

    let changed = false;
    if (inc.name) {
      existing.name = inc.name;
      changed = true;
    }
    if (inc.phone) {
      existing.phone = inc.phone;
      changed = true;
    }
    if (inc.otherMobiles) {
      existing.otherMobiles = inc.otherMobiles;
      changed = true;
    }
    if (inc.nameVariants) {
      existing.nameVariants = inc.nameVariants;
      changed = true;
    }
    if (inc.referenceNumber && inc.referenceNumber !== existing.referenceNumber) {
      existing.referenceNumber = inc.referenceNumber;
      changed = true;
    }
    if (inc.remark && inc.remark !== existing.remark) {
      existing.remark = inc.remark;
      changed = true;
    }
    if (inc.passwordEnc && inc.passwordEnc !== existing.passwordEnc) {
      existing.passwordEnc = inc.passwordEnc;
      delete existing.password;
      changed = true;
    }

    for (const [ay, f] of Object.entries(inc.filings)) {
      if (!existing.filings?.[ay] && (f as IncomingItFiling).updateOnly) continue;
      importedYears.add(ay);
      if (existing.filings?.[ay]) {
        if (policies.onConflict === 'skip') {
          filingsSkipped++;
        } else {
          // Blank cells never erase saved fees / received / dates / payment
          // type / yearly Mob No / Reference / Company Name.
          existing.filings[ay] = mergeItFilingForUpdate(
            ay,
            existing.filings[ay],
            f
          );
          filingsUpdated++;
          changed = true;
        }
      } else {
        existing.filings = existing.filings || {};
        existing.filings[ay] = sanitizeFiling(ay, f);
        filingsAdded++;
        changed = true;
      }
    }

    if (changed) {
      existing.updatedAt = now;
      clientsUpdated++;
    }
  }

  if (policies.mode === 'replace') {
    state.clients = state.clients.filter((c) =>
      filePans.has(c.pan.toUpperCase())
    );
  }

  // Keep every imported / seeded year in the ledger year list so the UI
  // can navigate all assessment years (not only the previously stored ones).
  const yearSet = new Set<string>(state.assessmentYears || []);
  for (const y of importedYears) yearSet.add(y);
  for (const y of options?.seedYears || []) {
    const t = String(y || '').trim();
    if (t) yearSet.add(t);
  }
  state.assessmentYears = sortAssessmentYears([...yearSet]);

  return {
    clientsCreated,
    clientsUpdated,
    filingsAdded,
    filingsUpdated,
    filingsSkipped,
  };
}

export function applyGstImportToLedger(
  state: LedgerState,
  companies: IncomingGstCompany[],
  policies: ImportPolicies,
  options?: {
    now?: string;
    newId?: () => string;
    /** What to do when a saved legacy Received total differs from a positive file figure (default keep). */
    receivedChoice?: 'keep' | 'file';
  }
): ImportApplyReport {
  const now = options?.now || new Date().toISOString();
  const newId =
    options?.newId ||
    (() => `gst-${crypto.randomUUID().slice(0, 8)}`);
  let receivedNotApplied = 0;
  /** Legacy spellings of a month that were rewritten to the canonical key during this import. */
  const renamedAliases = new Set<string>();

  const byUser = new Map(
    state.gstClients.map((c) => [c.userId.toLowerCase(), c] as const)
  );
  const fileUsers = new Set(companies.map((c) => c.userId.toLowerCase()));

  let clientsCreated = 0;
  let clientsUpdated = 0;
  let filingsAdded = 0;
  let filingsUpdated = 0;
  let filingsSkipped = 0;
  let monthKeysNormalised = 0;
  const monthsSet = new Set(state.gstMonths);

  for (const incRaw of companies) {
    const key = incRaw.userId.toLowerCase();
    const existing = byUser.get(key);
    // Month keys are stored canonically ("Apr 2024") whatever the file called them,
    // so FY dashboards and month grids (exact-key lookups) always find them.
    const incFilings: IncomingGstCompany['filings'] = {};
    for (const [m, f] of Object.entries(incRaw.filings)) {
      const ck = canonicalMonthKey(m);
      // Two spellings of one month in the same incoming company must be resolved BEFORE apply
      // (the parsers / direct route do); a later one silently overwriting an earlier one is a loss.
      if (incFilings[ck]) {
        throw new Error(
          `GST import refused: month ${ck} appears more than once for the same company in the payload.`
        );
      }
      incFilings[ck] = f;
    }
    const inc: IncomingGstCompany = { ...incRaw, filings: incFilings };
    Object.keys(inc.filings).forEach((m) => monthsSet.add(m));

    if (!existing) {
      const filings: Record<string, GstMonthlyFiling> = {};
      for (const [m, f] of Object.entries(inc.filings)) {
        filings[m] = sanitizeGstFiling(m, f);
        filingsAdded++;
      }
      const created: GstClientRecord = {
        id: newId(),
        companyName: inc.companyName,
        userId: inc.userId,
        phone: inc.phone || '',
        referenceNumber: inc.referenceNumber || '',
        remark: inc.remark || '',
        totalReceived: inc.totalReceived,
        filings,
        createdAt: now,
        updatedAt: now,
      };
      if (inc.passwordEnc) created.passwordEnc = inc.passwordEnc;
      state.gstClients.push(created);
      byUser.set(key, created);
      clientsCreated++;
      continue;
    }

    let changed = false;
    if (inc.companyName && inc.companyName !== existing.companyName) {
      existing.companyName = inc.companyName;
      changed = true;
    }
    if (inc.passwordEnc && inc.passwordEnc !== existing.passwordEnc) {
      existing.passwordEnc = inc.passwordEnc;
      delete existing.password;
      changed = true;
    }
    if (inc.phone && inc.phone !== existing.phone) {
      existing.phone = inc.phone;
      changed = true;
    }
    if (
      inc.referenceNumber &&
      inc.referenceNumber !== existing.referenceNumber
    ) {
      existing.referenceNumber = inc.referenceNumber;
      changed = true;
    }
    if (inc.remark && inc.remark !== (existing.remark || '')) {
      existing.remark = inc.remark;
      changed = true;
    }
    // Company "Total Received" — one shared rule (see gstReceived.ts):
    //  - Payment-line companies: never touched; their payments[] stay exactly as saved.
    //  - Legacy-pool companies: the file figure fills an empty total, or replaces a different
    //    positive saved amount ONLY when the caller passed an explicit 'file' choice. An absent,
    //    blank or zero column never wipes a saved total.
    const receivedPlan = planGstReceived(
      existing,
      inc.totalReceived,
      options?.receivedChoice ?? 'keep'
    );
    if (receivedPlan.kind === 'legacy' && receivedPlan.applied !== (Number(existing.totalReceived) || 0)) {
      existing.totalReceived = receivedPlan.applied;
      changed = true;
    }
    if (receivedPlan.action === 'keep' || receivedPlan.action === 'ignored') receivedNotApplied++;

    for (const [m, f] of Object.entries(inc.filings)) {
      const savedKey = locateMonthKey(existing.filings, m);
      if (
        policies.onConflict !== 'skip' &&
        gstMonthAliasGroups(existing.filings).some((g) => g.month === m)
      ) {
        // The record already holds this month under two spellings (two separate financial
        // entries). Merging or picking one would silently change money: refuse instead.
        throw new Error(
          `GST import refused: a company already holds month ${m} under more than one spelling. ` +
            'Resolve the duplicate month in the ledger first.'
        );
      }
      if (savedKey !== undefined && existing.filings?.[savedKey]) {
        if (policies.onConflict === 'skip') {
          filingsSkipped++;
        } else {
          // Charges (fees / interest / tax / total) come from the file; the
          // saved payments[] and legacy received are preserved, never dropped.
          const merged = mergeGstFilingForUpdate(m, existing.filings[savedKey], f);
          if (savedKey !== m) {
            // Same month saved under another spelling: keep ONE filing, under the canonical key.
            delete existing.filings[savedKey];
            renamedAliases.add(savedKey);
            monthKeysNormalised++;
          }
          existing.filings[m] = savedKey !== m ? { ...merged, month: m } : merged;
          filingsUpdated++;
          changed = true;
        }
      } else {
        existing.filings = existing.filings || {};
        existing.filings[m] = sanitizeGstFiling(m, f);
        filingsAdded++;
        changed = true;
      }
    }

    if (changed) {
      existing.updatedAt = now;
      clientsUpdated++;
    }
  }

  if (policies.mode === 'replace') {
    state.gstClients = state.gstClients.filter((c) =>
      fileUsers.has(c.userId.toLowerCase())
    );
  }

  // A legacy spelling that was rewritten to its canonical key must not linger in the month list
  // (it would show as an empty extra month). Keep it only if some company still stores it.
  if (renamedAliases.size > 0) {
    const stillStored = new Set<string>();
    for (const c of state.gstClients) for (const k of Object.keys(c.filings || {})) stillStored.add(k);
    for (const alias of renamedAliases) if (!stillStored.has(alias)) monthsSet.delete(alias);
  }
  state.gstMonths = sortGstMonths([...monthsSet]);

  return {
    clientsCreated,
    clientsUpdated,
    filingsAdded,
    filingsUpdated,
    filingsSkipped,
    ...(monthKeysNormalised ? { monthKeysNormalised } : {}),
    ...(receivedNotApplied ? { receivedNotApplied } : {}),
  };
}
