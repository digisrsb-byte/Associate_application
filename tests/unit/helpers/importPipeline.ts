/**
 * Test harness that runs a synthetic workbook through the SAME steps the server's
 * /api/import/session → /validate → /commit routes use, without a server.
 * Only synthetic data is ever built here.
 */
import ExcelJS from 'exceljs';
import { analyzeWorkbook, parseGstSelection, parseItSelection } from '../../../src/import/workbookAnalyze.ts';
import { validateGstImport, validateItImport } from '../../../src/import/validateImport.ts';
import type { ImportPolicies } from '../../../src/import/validateImport.ts';
import { applyGstImportToLedger, applyItImportToLedger } from '../../../src/import/applyImportToLedger.ts';
import {
  actualGstTotals,
  actualItTotals,
  compareTotals,
  expectedGstTotals,
  expectedItTotals,
} from '../../../src/import/commitVerify.ts';
import type { ImportResolution, Reconciliation } from '../../../src/import/reconcile.ts';
import type { LedgerState } from '../../../src/types/ledger.ts';

export const POLICY: ImportPolicies = { mode: 'merge', onConflict: 'update' };

export function emptyLedger(): LedgerState {
  return { assessmentYears: [], clients: [], gstMonths: [], gstClients: [] };
}

export type SheetSpec = { name: string; rows: unknown[][] };

export function workbookOf(sheets: SheetSpec[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const r of s.rows) ws.addRow(r);
  }
  return wb;
}

/** Round-trips through real .xlsx bytes, like an uploaded file. */
export async function reload(wb: ExcelJS.Workbook): Promise<ExcelJS.Workbook> {
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const out = new ExcelJS.Workbook();
  await out.xlsx.load(buf as unknown as ArrayBuffer);
  return out;
}

/**
 * Acknowledgements are bound to the exact values of a blocker (`code:digest`). Tests may pass a plain
 * blocker code: it is translated to the token of the matching blocker from a first, un-acknowledged run.
 */
function bindAcks(resolution: ImportResolution, firstRec: () => Reconciliation): ImportResolution {
  const acks = resolution.acknowledged ?? [];
  if (!acks.some((a) => !a.includes(':'))) return resolution;
  const rec = firstRec();
  const tokens = acks.flatMap((a) =>
    a.includes(':') ? [a] : rec.blockers.filter((b) => b.code === a && b.ackToken).map((b) => b.ackToken!)
  );
  return { ...resolution, acknowledged: tokens };
}

export function runIt(wb: ExcelJS.Workbook, resolution: ImportResolution = {}, ledger: LedgerState = emptyLedger()) {
  return runItOnce(wb, bindAcks(resolution, () => runItOnce(wb, resolution, ledger).rec), ledger);
}

function runItOnce(wb: ExcelJS.Workbook, resolution: ImportResolution, ledger: LedgerState) {
  const analysis = analyzeWorkbook('it', wb);
  const parsed = parseItSelection(wb, analysis, undefined, undefined, resolution);
  const first = analysis.find((a) => a.selected);
  const validated = validateItImport(parsed, ledger, POLICY, first?.headings ?? [], first?.mapping ?? {}, resolution);
  return { analysis, parsed, validated, rec: validated.reconciliation };
}

export function runGst(wb: ExcelJS.Workbook, resolution: ImportResolution = {}, ledger: LedgerState = emptyLedger()) {
  return runGstOnce(wb, bindAcks(resolution, () => runGstOnce(wb, resolution, ledger).rec), ledger);
}

function runGstOnce(wb: ExcelJS.Workbook, resolution: ImportResolution, ledger: LedgerState) {
  const analysis = analyzeWorkbook('gst', wb);
  const parsed = parseGstSelection(wb, analysis, undefined, undefined, resolution);
  const first = analysis.find((a) => a.selected);
  const validated = validateGstImport(parsed, ledger, POLICY, first?.headings ?? [], first?.mapping ?? {}, resolution);
  return { analysis, parsed, validated, rec: validated.reconciliation };
}

/** Commit exactly as the server does (apply → verify), on a COPY of the ledger. */
export function commitIt(validated: ReturnType<typeof runIt>['validated'], ledger: LedgerState = emptyLedger()) {
  const state = structuredClone(ledger);
  const clients = validated.clients.map((c) => ({ ...c })) as never[];
  const expected = expectedItTotals(state, clients, POLICY);
  const report = applyItImportToLedger(state, clients, POLICY, { newId: (() => { let n = 0; return () => `c${++n}`; })() });
  const committed = actualItTotals(state, clients);
  return { state, report, expected, committed, mismatches: compareTotals(expected, committed) };
}

export function commitGst(validated: ReturnType<typeof runGst>['validated'], ledger: LedgerState = emptyLedger()) {
  const state = structuredClone(ledger);
  const companies = validated.companies.map((c) => ({ ...c })) as never[];
  // The user's explicit choice travels inside the validated reconciliation, exactly as on the server.
  const receivedChoice = validated.reconciliation.resolution.gstSavedReceived ?? 'keep';
  const expected = expectedGstTotals(state, companies, POLICY, receivedChoice);
  const report = applyGstImportToLedger(state, companies, POLICY, {
    newId: (() => { let n = 0; return () => `g${++n}`; })(),
    receivedChoice,
  });
  const committed = actualGstTotals(state, companies);
  return { state, report, expected, committed, mismatches: compareTotals(expected, committed) };
}

export function itTotalsOfLedger(state: LedgerState): { fees: number; received: number } {
  let fees = 0;
  let received = 0;
  for (const c of state.clients) {
    for (const f of Object.values(c.filings || {})) {
      fees += Number(f.fees) || 0;
      received += Number(f.received) || 0;
    }
  }
  return { fees: Math.round(fees * 100) / 100, received: Math.round(received * 100) / 100 };
}

export function field(rec: { fields: Array<{ key: string; source: number; parsed: number; rejected: number; adjusted: number; unexplained: number }> }, key: string) {
  const f = rec.fields.find((x) => x.key === key);
  if (!f) throw new Error(`no reconciliation field ${key}`);
  return f;
}
