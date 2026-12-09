import type { LedgerState } from '../types/ledger.ts';
import {
  isValidPanFormat,
  normalizePanInput,
  validateOptionalGstin,
} from '../utils/fieldValidation.ts';
import {
  computeBalance,
  computeGstFilingTotal,
} from '../utils/ledgerUtils.ts';
import type { ColumnMapping } from './columnMapping.ts';
import { unmappedSourceHeadings } from './columnMapping.ts';
import type { ImportDomain } from './fieldCatalog.ts';
import type { GstParseResult, ParsedGstCompany } from './gstMappedParse.ts';
import type { ItParseResult, ParsedItClient } from './itMappedParse.ts';
import {
  buildReconciliation,
  makeAckToken,
  isAcknowledged,
  maskIdentifier,
  type Adjustment,
  type Blocker,
  type BlockerDetail,
  type ImportResolution,
  type Reconciliation,
  type ReviewWarning,
  type UpdateChange,
  type UpdatePreview,
} from './reconcile.ts';
import { roundPaise } from './amounts.ts';
import { summariseGstReceived } from './gstReceived.ts';
import { findGstAliasConflicts, withoutConflictedMonths } from './gstAliasConflicts.ts';
import { canonicalGstMonthKey, findFilingByMonth } from './periods.ts';

export type ImportIssue = {
  level: 'error' | 'warn';
  code: string;
  row?: number;
  message: string;
};

export type ImportPolicies = {
  mode: 'merge' | 'replace';
  onConflict: 'update' | 'skip';
};

export type FinanceReconciliation = {
  itFees: number;
  itReceived: number;
  itCalculatedOutstanding: number;
  itImportedOutstanding: number | null;
  itBalanceDiscrepancies: number;
  gstFees: number;
  gstInterest: number;
  gstTax: number;
  gstCalculatedTotal: number;
  gstTotalDiscrepancies: number;
};

export type DiffCounts = {
  newClients: number;
  existingClients: number;
  filingsToAdd: number;
  filingsToUpdate: number;
  filingsToSkip: number;
  invalidRecords: number;
};

export type ValidatedItPayload = {
  domain: 'it';
  clients: ParsedItClient[];
  issues: ImportIssue[];
  unknownColumns: string[];
  finance: FinanceReconciliation;
  diff: DiffCounts;
  validClientCount: number;
  validFilingCount: number;
  /** Source vs parsed totals, blockers and the rows that did not make it. */
  reconciliation: Reconciliation;
};

export type ValidatedGstPayload = {
  domain: 'gst';
  companies: Array<Omit<ParsedGstCompany, 'password'> & { hasPassword: boolean }>;
  /** Passwords kept server-side only for commit — not for API responses. */
  passwordsByUserId: Record<string, string>;
  issues: ImportIssue[];
  unknownColumns: string[];
  finance: FinanceReconciliation;
  diff: DiffCounts;
  validCompanyCount: number;
  validFilingCount: number;
  reconciliation: Reconciliation;
};

const MAX_UPDATE_ROWS = 200;
const MAX_WARNING_ROWS = 50;

/** Collects "saved → file" amount changes for records the file updates. */
function updateCollector() {
  const rows: UpdateChange[] = [];
  let filings = 0;
  let changed = 0;
  let decreases = 0;
  return {
    /** One existing filing is being updated; `changes` are its amounts that differ. */
    filing(
      label: string,
      period: string,
      changes: Array<{ field: string; saved: number; incoming: number }>
    ): void {
      filings++;
      const real = changes.filter((c) => Math.abs(c.incoming - c.saved) > 0.004);
      if (real.length > 0) changed++;
      for (const c of real) {
        if (c.incoming < c.saved) decreases++;
        if (rows.length < MAX_UPDATE_ROWS) {
          rows.push({
            label,
            period,
            field: c.field,
            saved: roundPaise(c.saved),
            incoming: roundPaise(c.incoming),
          });
        }
      }
    },
    /** A single changed amount that is not tied to a filing row (e.g. a company-level total). */
    change(label: string, period: string, field: string, saved: number, incoming: number): void {
      filings++;
      if (Math.abs(incoming - saved) <= 0.004) return;
      changed++;
      if (incoming < saved) decreases++;
      if (rows.length < MAX_UPDATE_ROWS) {
        rows.push({ label, period, field, saved: roundPaise(saved), incoming: roundPaise(incoming) });
      }
    },
    build(): UpdatePreview | null {
      if (filings === 0) return null;
      return { filings, changed, decreases, rows, truncated: changed > 0 && rows.length >= MAX_UPDATE_ROWS };
    },
  };
}

function emptyFinance(): FinanceReconciliation {
  return {
    itFees: 0,
    itReceived: 0,
    itCalculatedOutstanding: 0,
    itImportedOutstanding: null,
    itBalanceDiscrepancies: 0,
    gstFees: 0,
    gstInterest: 0,
    gstTax: 0,
    gstCalculatedTotal: 0,
    gstTotalDiscrepancies: 0,
  };
}

export function validateItImport(
  parsed: ItParseResult,
  ledger: LedgerState,
  policies: ImportPolicies,
  headings: string[],
  mapping: ColumnMapping,
  resolution: ImportResolution = {}
): ValidatedItPayload {
  const issues: ImportIssue[] = [...parsed.issues];
  const validClients: ParsedItClient[] = [];
  // Rows the parser refused (unrecognised year, no identity, excluded PAN): counted, never silent.
  let invalidRecords = parsed.audit.rows.filter((r) => r.rejected).length;
  const finance = emptyFinance();
  let importedOutstandingSum = 0;
  let hasImportedOutstanding = false;

  const existingPans = new Set(
    ledger.clients.map((c) => c.pan.toUpperCase())
  );
  const clientByPan = new Map(ledger.clients.map((c) => [c.pan.toUpperCase(), c] as const));
  const updates = updateCollector();
  const outstandingDiffs: Array<{ label: string; detail: string }> = [];
  let outstandingDiffCount = 0;

  let newClients = 0;
  let existingClients = 0;
  let filingsToAdd = 0;
  let filingsToUpdate = 0;
  let filingsToSkip = 0;
  let validFilingCount = 0;

  for (const c of parsed.clients) {
    const pan = normalizePanInput(c.pan);
    if (!pan || !isValidPanFormat(pan)) {
      // Safety net: the parser already swaps a bad PAN for a placeholder id.
      invalidRecords++;
      issues.push({
        level: 'error',
        code: 'invalid_pan',
        message: 'Invalid PAN format — client excluded.',
      });
      continue;
    }
    if (!c.name?.trim()) {
      invalidRecords++;
      issues.push({
        level: 'error',
        code: 'missing_name',
        message: 'Client name required — client excluded.',
      });
      continue;
    }

    const filings: ParsedItClient['filings'] = {};
    for (const [ay, f] of Object.entries(c.filings)) {
      const calculated = computeBalance(f.fees, f.received);
      finance.itFees += f.fees;
      finance.itReceived += f.received;
      finance.itCalculatedOutstanding += calculated;
      if (f.outstanding != null) {
        hasImportedOutstanding = true;
        importedOutstandingSum += f.outstanding;
        if (Math.abs(f.outstanding - calculated) > 0.009) {
          finance.itBalanceDiscrepancies++;
          outstandingDiffCount++;
          if (outstandingDiffs.length < MAX_WARNING_ROWS) {
            outstandingDiffs.push({
              label: `${maskIdentifier(pan)} · ${ay}${f.sourceRow ? ` · row ${f.sourceRow}` : ''}`,
              detail: `file outstanding ${f.outstanding.toFixed(2)}, fees − received = ${calculated.toFixed(2)}`,
            });
          }
          issues.push({
            level: 'warn',
            row: f.sourceRow,
            code: 'balance_mismatch',
            message:
              'Imported outstanding differs from fees − received; calculated balance will be stored on commit.',
          });
        }
      }
      filings[ay] = f;
      validFilingCount++;

      const app = clientByPan.get(pan);
      const prev = app?.filings?.[ay];
      if (!prev) {
        if (!f.updateOnly) filingsToAdd++;
      } else if (policies.onConflict === 'update') {
        filingsToUpdate++;
        // Old versus new: a blank cell keeps the saved value, a typed value (including 0) replaces it.
        const blank = (field: 'fees' | 'received') =>
          f.blankFields ? (f.blankFields as readonly string[]).includes(field) : f[field] === 0;
        updates.filing(
          maskIdentifier(pan),
          ay,
          (['fees', 'received'] as const).map((field) => ({
            field: field === 'fees' ? 'Fees' : 'Received',
            saved: Number(prev[field]) || 0,
            incoming: blank(field) ? Number(prev[field]) || 0 : f[field],
          }))
        );
      } else filingsToSkip++;
    }

    if (existingPans.has(pan)) existingClients++;
    else newClients++;

    validClients.push({
      ...c,
      pan,
      filings,
    });
  }

  if (hasImportedOutstanding) {
    finance.itImportedOutstanding = importedOutstandingSum;
  }

  const reconciliation = buildReconciliation({
    domain: 'it',
    audit: parsed.audit,
    fields: [
      { key: 'fees', label: 'Fees / amount billed' },
      { key: 'received', label: 'Received' },
    ],
    parsed: {
      fees: roundPaise(finance.itFees),
      received: roundPaise(finance.itReceived),
    },
    resolution,
    recordCount: validClients.length,
    updates: policies.onConflict === 'update' ? updates.build() : null,
    warnings:
      outstandingDiffCount > 0
        ? [
            {
              code: 'outstanding_differs',
              title: 'Outstanding in the file differs from Fees − Received',
              message:
                `${outstandingDiffCount} filing(s) carry an Outstanding value that is not Fees − Received. ` +
                'The file’s Outstanding column is NOT imported: the application always stores Fees − Received ' +
                '(never below 0). Check these rows if the file’s Outstanding is the figure you trust.',
              count: outstandingDiffCount,
              rows: outstandingDiffs,
              truncated: outstandingDiffCount > outstandingDiffs.length,
            } satisfies ReviewWarning,
          ]
        : [],
  });

  return {
    domain: 'it',
    clients: validClients,
    issues,
    unknownColumns: unmappedSourceHeadings(headings, mapping),
    finance,
    diff: {
      newClients,
      existingClients,
      filingsToAdd,
      filingsToUpdate,
      filingsToSkip,
      invalidRecords,
    },
    validClientCount: validClients.length,
    validFilingCount,
    reconciliation,
  };
}

export function validateGstImport(
  parsed: GstParseResult,
  ledger: LedgerState,
  policies: ImportPolicies,
  headings: string[],
  mapping: ColumnMapping,
  resolution: ImportResolution = {}
): ValidatedGstPayload {
  const issues: ImportIssue[] = [...parsed.issues];
  const validCompanies: ValidatedGstPayload['companies'] = [];
  const passwordsByUserId: Record<string, string> = {};
  let invalidRecords = parsed.audit.rows.filter((r) => r.rejected).length;
  let receivedTotal = 0;
  const finance = emptyFinance();

  const existingUsers = new Set(
    ledger.gstClients.map((c) => c.userId.toLowerCase())
  );
  const gstByUser = new Map(ledger.gstClients.map((c) => [c.userId.toLowerCase(), c] as const));
  const updates = updateCollector();
  const extraAdjustments: Adjustment[] = [];

  // Companies that already hold one month under two spellings: those months are reported and
  // left exactly as saved; the file's row for them is not imported.
  const aliasConflicts = findGstAliasConflicts(ledger, parsed.companies);
  const blockedMonths = new Set(
    aliasConflicts
      .filter((a) => a.touchedByFile)
      .map((a) => `${a.userId.toLowerCase()}\u0001${a.month}`)
  );
  const skippedByAlias = { fees: 0, interest: 0, tax: 0, billed: 0 };

  let newClients = 0;
  let existingClients = 0;
  let filingsToAdd = 0;
  let filingsToUpdate = 0;
  let filingsToSkip = 0;
  let validFilingCount = 0;

  for (const c of parsed.companies) {
    if (!c.userId?.trim() || !c.companyName?.trim()) {
      invalidRecords++;
      issues.push({
        level: 'error',
        code: 'missing_company_identity',
        message: 'Company name and User ID required — company excluded.',
      });
      continue;
    }

    if (c.gstin) {
      const g = validateOptionalGstin(c.gstin);
      if (!g.ok) {
        issues.push({
          level: 'warn',
          code: 'invalid_gstin',
          message: g.error,
        });
      }
    }

    const filings: ParsedGstCompany['filings'] = {};
    const savedCompany = gstByUser.get(c.userId.toLowerCase());
    for (const [month, f] of Object.entries(c.filings)) {
      const calculated = computeGstFilingTotal(f.fees, f.interest, f.tax);
      if (blockedMonths.has(`${c.userId.toLowerCase()}\u0001${canonicalGstMonthKey(month)}`)) {
        skippedByAlias.fees += f.fees;
        skippedByAlias.interest += f.interest;
        skippedByAlias.tax += f.tax;
        skippedByAlias.billed += calculated;
        continue;
      }
      finance.gstFees += f.fees;
      finance.gstInterest += f.interest;
      finance.gstTax += f.tax;
      finance.gstCalculatedTotal += calculated;
      if (f.totalImported != null && Math.abs(f.totalImported - calculated) > 0.009) {
        finance.gstTotalDiscrepancies++;
        issues.push({
          level: 'warn',
          row: f.sourceRow,
          code: 'gst_total_mismatch',
          message:
            'Imported total differs from fees+interest+tax; calculated total will be stored on commit.',
        });
      }
      filings[month] = f;
      validFilingCount++;

      // Saved month under ANY spelling (so "to add" is not claimed for a month that exists as an alias).
      const prev = findFilingByMonth(savedCompany?.filings, month);
      if (!prev) filingsToAdd++;
      else if (policies.onConflict === 'update') {
        filingsToUpdate++;
        const provided = (field: 'fees' | 'interest' | 'tax') =>
          f.blankFields ? !f.blankFields.includes(field) : f[field] !== 0;
        const any = provided('fees') || provided('interest') || provided('tax');
        updates.filing(
          maskIdentifier(c.userId),
          canonicalGstMonthKey(month),
          (['fees', 'interest', 'tax'] as const).map((field) => ({
            field: field === 'fees' ? 'Fees' : field === 'interest' ? 'Interest' : 'Tax',
            saved: Math.max(0, Number(prev[field]) || 0),
            incoming: any && provided(field) ? f[field] : Math.max(0, Number(prev[field]) || 0),
          }))
        );
      } else filingsToSkip++;
    }

    const key = c.userId.toLowerCase();
    if (existingUsers.has(key)) existingClients++;
    else newClients++;

    receivedTotal += c.totalReceived;
    if (c.password) passwordsByUserId[c.userId] = c.password;

    validCompanies.push({
      userId: c.userId,
      companyName: c.companyName,
      phone: c.phone,
      referenceNumber: c.referenceNumber,
      remark: c.remark,
      totalReceived: c.totalReceived,
      gstin: c.gstin,
      filings,
      hasPassword: Boolean(c.password),
    });
  }

  // ---- Received: what will REALLY be applied to each company's received total ----
  const { summary: receivedSummary, plans: receivedPlans } = summariseGstReceived(
    ledger,
    validCompanies,
    resolution.gstSavedReceived
  );
  if (receivedSummary.notAppliedTotal > 0.004) {
    extraAdjustments.push({
      code: 'received_not_applied',
      field: 'received',
      amount: receivedSummary.notAppliedTotal,
      note:
        'Received in the file that is not written: payment-accounting companies keep their payment lines, ' +
        'and a different saved total is kept unless you choose to replace it.',
    });
  }
  for (const c of validCompanies) {
    const plan = receivedPlans.get(c.userId.toLowerCase());
    // A positive saved total replaced by a different file figure is shown as an old → new change.
    if (plan && plan.kind === 'legacy' && plan.action === 'set' && plan.saved > 0) {
      updates.change(maskIdentifier(c.userId), 'Company total', 'Received', plan.saved, plan.applied);
    }
  }

  // ---- Months saved under two spellings ----
  const blockers: Blocker[] = [];
  const warnings: ReviewWarning[] = [];
  const touchedConflicts = aliasConflicts.filter((a) => a.touchedByFile);
  const untouchedConflicts = aliasConflicts.filter((a) => !a.touchedByFile);
  if (touchedConflicts.length > 0) {
    extraAdjustments.push(
      ...(['fees', 'interest', 'tax', 'billed'] as const)
        .filter((k) => skippedByAlias[k] > 0.004)
        .map((k) => ({
          code: 'gst_alias_conflict',
          field: k,
          amount: roundPaise(skippedByAlias[k]),
          note: 'Month already saved under two spellings — the file row is not imported.',
        }))
    );
    const details: BlockerDetail[] = touchedConflicts.slice(0, MAX_WARNING_ROWS).map((a) => ({
      label: maskIdentifier(a.userId),
      period: a.month,
      note: `saved twice as ${a.keys.join(' and ')}`,
    }));
    const token = makeAckToken('gst_alias_conflict', [
      touchedConflicts.length,
      roundPaise(skippedByAlias.billed),
      ...touchedConflicts.map(
        (a) =>
          `${a.userId.toLowerCase()}|${a.month}|${[...a.keys]
            .sort((x, y) => x.localeCompare(y))
            .join('/')}`
      ),
    ]);
    blockers.push({
      code: 'gst_alias_conflict',
      kind: 'acknowledge',
      title: 'Months already saved twice under different spellings',
      message:
        `${touchedConflicts.length} company month(s) are already saved twice in the ledger (for example “Apr 2024” and ` +
        '“April 2024”). They are two separate financial entries. The import will NOT merge, replace or delete either: ' +
        'the file rows for these months are left out and the saved entries stay exactly as they are. ' +
        'Correct the duplicate months in the ledger, then import again. Confirm to import everything else.',
      count: touchedConflicts.length,
      amount: roundPaise(skippedByAlias.billed),
      resolved: isAcknowledged(resolution, token),
      ackToken: token,
      details,
    });
  }
  if (untouchedConflicts.length > 0) {
    warnings.push({
      code: 'gst_alias_saved_twice',
      title: 'Companies in this file already hold a month twice',
      message:
        `${untouchedConflicts.length} month(s) of companies in this file are saved under two spellings. ` +
        'This import does not touch them, but the saved totals for those months may be double counted.',
      count: untouchedConflicts.length,
      rows: untouchedConflicts.slice(0, MAX_WARNING_ROWS).map((a) => ({
        label: `${maskIdentifier(a.userId)} · ${a.month}`,
        detail: `saved as ${a.keys.join(' and ')}`,
      })),
      truncated: untouchedConflicts.length > MAX_WARNING_ROWS,
    });
  }

  // ---- Saved legacy total vs a different file figure: an explicit choice, never silent ----
  if (receivedSummary.conflicts > 0) {
    const details: BlockerDetail[] = [];
    for (const c of validCompanies) {
      const plan = receivedPlans.get(c.userId.toLowerCase());
      if (plan?.conflict && details.length < MAX_WARNING_ROWS) {
        details.push({
          label: maskIdentifier(c.userId),
          period: 'Company total received',
          saved: plan.saved,
          incoming: plan.file,
        });
      }
    }
    blockers.push({
      code: 'gst_saved_received',
      kind: 'resolve',
      title: 'Saved Received total differs from the file',
      message:
        `${receivedSummary.conflicts} existing company(ies) already have a saved Received total and the file ` +
        'shows a different positive figure. Choose whether to keep the saved total or replace it with the file’s. ' +
        'Companies that record receipts as dated payments are never changed.',
      count: receivedSummary.conflicts,
      resolved: resolution.gstSavedReceived === 'keep' || resolution.gstSavedReceived === 'file',
      details,
    });
  }

  const reconciliation = buildReconciliation({
    domain: 'gst',
    audit: { ...parsed.audit, adjustments: [...parsed.audit.adjustments, ...extraAdjustments] },
    fields: [
      { key: 'fees', label: 'Fees' },
      { key: 'interest', label: 'Interest' },
      { key: 'tax', label: 'Tax' },
      { key: 'billed', label: 'Total billed' },
      { key: 'received', label: 'Received (applied to company totals)' },
    ],
    parsed: {
      fees: roundPaise(finance.gstFees),
      interest: roundPaise(finance.gstInterest),
      tax: roundPaise(finance.gstTax),
      billed: roundPaise(finance.gstCalculatedTotal),
      received: receivedSummary.appliedTotal,
    },
    resolution,
    recordCount: validCompanies.length,
    extraBlockers: blockers,
    updates: policies.onConflict === 'update' ? updates.build() : null,
    warnings,
    gstReceived: receivedSummary,
  });

  return {
    domain: 'gst',
    companies: validCompanies,
    passwordsByUserId,
    issues,
    unknownColumns: unmappedSourceHeadings(headings, mapping),
    finance,
    diff: {
      newClients,
      existingClients,
      filingsToAdd,
      filingsToUpdate,
      filingsToSkip,
      invalidRecords,
    },
    validCompanyCount: validCompanies.length,
    validFilingCount,
    reconciliation,
  };
}

export function canCommit(
  domain: ImportDomain,
  payload: ValidatedItPayload | ValidatedGstPayload
): boolean {
  const errors = payload.issues.filter((i) => i.level === 'error');
  // Every blocker (unreadable amounts, rejected rows, unresolved repeated rows,
  // unreconciled totals ...) must be resolved or explicitly acknowledged first.
  if (!payload.reconciliation.canCommit) return false;
  if (domain === 'it') {
    return (payload as ValidatedItPayload).validClientCount > 0;
  }
  return (payload as ValidatedGstPayload).validCompanyCount > 0 && errors.every(
    (e) => e.code !== 'sheet_missing'
  );
}
