/**
 * Golden-master financial regression (Phase 0).
 *
 * Runs ONE synthetic ledger (tests/fixtures/golden/synthetic-financial-ledger.json)
 * through every financial calculation path, summary, dashboard roll-up, CSV/XLSX
 * export and import-validation reconciliation, and compares the result to a
 * committed snapshot. Any later change (custom fields, import fixes, refactors)
 * must leave this snapshot byte-for-byte identical unless the difference is
 * explained and approved.
 *
 * Synthetic data only — never reads data/ledger.json, data/auth.json or any DB.
 *
 * Regenerate deliberately (and review the diff!) with:
 *   $env:UPDATE_FINANCIAL_GOLDEN='1'; npx vitest run tests/unit/financialGolden.test.ts
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type {
  ClientRecord,
  GstClientRecord,
  LedgerState,
} from '../../src/types/ledger.ts';
import {
  computeClientTotals,
  computeGstClientTotals,
  computeGstFilingOutstanding,
  computeGstFilingReceived,
  getGstFilingCollectibleTotal,
  getMonthsForGstFinancialYear,
  gstFilingHasOverReceipt,
} from '../../src/utils/ledgerUtils.ts';
import {
  computeClientSummaries,
  computeGstClientSummaries,
  computeGstFyDashboardTotals,
  computeGstMonthSummary,
  computeMobileSummaries,
  computeYearSummary,
} from '../../src/utils/summaryUtils.ts';
import {
  computeDashboard,
  resolveMonthRange,
  type DashScope,
} from '../../src/utils/dashboardData.ts';
import {
  exportAllDataExcelCsv,
  exportClientSummaryExcelCsv,
  exportContinuousSheetExcelCsv,
  exportGstAllDataExcelCsv,
  exportGstClientSummaryExcelCsv,
  exportGstContinuousSheetExcelCsv,
  exportGstMonthSummaryExcelCsv,
  exportMobileSummaryExcelCsv,
  exportYearSummaryExcelCsv,
} from '../../src/utils/csvExport.ts';
import { buildWorkbookBlob } from '../../src/utils/excelExport.ts';
import { buildGstWorkbookBlob } from '../../src/utils/gstExcelExport.ts';
import { suggestColumnMapping } from '../../src/import/columnMapping.ts';
import { parseItSheetWithMapping } from '../../src/import/itMappedParse.ts';
import { parseGstSheetWithMapping } from '../../src/import/gstMappedParse.ts';
import {
  validateGstImport,
  validateItImport,
} from '../../src/import/validateImport.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(
  here,
  '..',
  'fixtures',
  'golden',
  'synthetic-financial-ledger.json'
);
const SNAPSHOT = path.join(
  here,
  '..',
  'fixtures',
  'golden',
  'financial-golden.snapshot.json'
);

// "Today" is fixed so the dashboard is deterministic: 20 Jul 2025.
const NOW = new Date(2025, 6, 20, 10, 0, 0);

function loadLedger(): LedgerState {
  return JSON.parse(fs.readFileSync(FIXTURE, 'utf-8')) as LedgerState;
}

/** JSON round-trip: strips undefined, normalises NaN → null, drops functions. */
function plain<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

async function dumpWorkbook(blob: Blob): Promise<unknown> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await blob.arrayBuffer());
  const out: Record<string, unknown[][]> = {};
  for (const sheet of wb.worksheets) {
    // Notes carries free text only (no figures) — excluded from the baseline.
    if (sheet.name === 'Notes') continue;
    const rows: unknown[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: unknown[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => {
        const v = cell.value as unknown;
        if (v instanceof Date) cells.push(v.toISOString());
        else if (v && typeof v === 'object' && 'formula' in (v as object)) {
          const f = v as { formula: string; result?: unknown };
          cells.push({ formula: f.formula, result: f.result ?? null });
        } else cells.push(v ?? null);
      });
      rows.push(cells);
    });
    out[sheet.name] = rows;
  }
  return out;
}

async function importWorkbooks(): Promise<{
  it: ExcelJS.Workbook;
  gst: ExcelJS.Workbook;
  itHeadings: string[];
  gstHeadings: string[];
}> {
  const itHeadings = [
    'Assessment Year',
    'Client ID',
    'Name',
    'Filing Date',
    'Amount Billed',
    'Received',
    'Outstanding',
    'Payment Mode',
    'Payment Date',
  ];
  const itWb = new ExcelJS.Workbook();
  const itSheet = itWb.addWorksheet('All Data');
  itSheet.addRow(itHeadings);
  itSheet.addRow([
    'AY 2025-26', 'ZZZPZ1001Z', 'Golden Alpha', '2025-07-01', 1000, 400, 600, 'UPI', '2025-08-10',
  ]);
  // Outstanding disagrees with fees − received → reconciliation discrepancy.
  itSheet.addRow([
    'AY 2025-26', 'ZZZPZ1002Z', 'Golden Bravo', '', 500, 100, 999, 'Cash', '',
  ]);
  // New client, new year.
  itSheet.addRow([
    'AY 2024-25', 'ZZZPZ1099Z', 'Golden Newcomer', '2024-08-01', 250, 250, 0, 'GPay', '2024-08-02',
  ]);

  const gstHeadings = [
    'Month',
    'Company Name',
    'User ID',
    'Phone',
    'Fees',
    'Interest',
    'Tax',
    'Total',
    'Total Recd',
  ];
  const gstWb = new ExcelJS.Workbook();
  const gstSheet = gstWb.addWorksheet('All Data');
  gstSheet.addRow(gstHeadings);
  gstSheet.addRow(['Apr 2025', 'Golden Legacy Traders', 'gold.legacy', '9000020001', 400, 20, 80, 500, 700]);
  // Imported total disagrees with fees + interest + tax.
  gstSheet.addRow(['May 2025', 'Golden Legacy Traders', 'gold.legacy', '9000020001', 300, 0, 30, 999, 700]);
  gstSheet.addRow(['Apr 2025', 'Golden Fresh Co', 'gold.fresh', '9000029999', 100, 5, 10, 115, 0]);

  return { it: itWb, gst: gstWb, itHeadings, gstHeadings };
}

async function buildFingerprint(ledger: LedgerState) {
  const years = ledger.assessmentYears;
  const months = ledger.gstMonths;
  const fy2526 = getMonthsForGstFinancialYear('FY 2025-26');
  const scopeFy: DashScope = { kind: 'fy', fy: 'FY 2025-26' };
  const scopeAll: DashScope = { kind: 'all' };

  const itClients = ledger.clients.map((c: ClientRecord) => ({
    id: c.id,
    totals: computeClientTotals(c),
  }));

  const gstCompanies = ledger.gstClients.map((c: GstClientRecord) => ({
    id: c.id,
    totals: computeGstClientTotals(c),
    filings: Object.fromEntries(
      Object.entries(c.filings || {}).map(([m, f]) => [
        m,
        {
          collectible: getGstFilingCollectibleTotal(f),
          received: computeGstFilingReceived(f),
          outstanding: computeGstFilingOutstanding(f),
          overReceipt: gstFilingHasOverReceipt(f),
        },
      ])
    ),
  }));

  const dashboard = (
    scope: DashScope,
    preset: 'full' | 'last3' | 'last6'
  ) => computeDashboard(ledger, scope, resolveMonthRange(scope, preset, null, NOW), NOW);

  const { it: itWb, gst: gstWb, itHeadings, gstHeadings } = await importWorkbooks();
  const itMap = suggestColumnMapping('it', itHeadings).mapping;
  const gstMap = suggestColumnMapping('gst', gstHeadings).mapping;
  const itValidated = validateItImport(
    parseItSheetWithMapping(itWb, 'All Data', itMap),
    ledger,
    { mode: 'merge', onConflict: 'update' },
    itHeadings,
    itMap
  );
  const gstValidated = validateGstImport(
    parseGstSheetWithMapping(gstWb, 'All Data', gstMap),
    ledger,
    { mode: 'merge', onConflict: 'update' },
    gstHeadings,
    gstMap
  );

  const itFlags = {
    yearSummary: true,
    allData: true,
    clientSummary: true,
    mobileSummary: true,
    reviewNeeded: true,
  };
  const gstFlags = {
    monthSummary: true,
    allData: true,
    sheetView: true,
    companySummary: true,
  };

  return plain({
    itClients,
    gstCompanies,
    summaries: {
      itYear: computeYearSummary(ledger.clients, years),
      itClients: computeClientSummaries(ledger.clients, years),
      itMobile: computeMobileSummaries(ledger.clients, years),
      gstMonth: computeGstMonthSummary(ledger.gstClients, months),
      gstClients: computeGstClientSummaries(ledger.gstClients, months),
      gstFy2526: computeGstFyDashboardTotals(ledger.gstClients, fy2526),
    },
    dashboard: {
      fyFull: dashboard(scopeFy, 'full'),
      fyLast3: dashboard(scopeFy, 'last3'),
      fyLast6: dashboard(scopeFy, 'last6'),
      all: dashboard(scopeAll, 'full'),
    },
    csv: {
      itAllData: exportAllDataExcelCsv(ledger.clients, years),
      itSheet: exportContinuousSheetExcelCsv(ledger.clients, years),
      itYearSummary: exportYearSummaryExcelCsv(ledger.clients, years),
      itClientSummary: exportClientSummaryExcelCsv(ledger.clients, years),
      itMobileSummary: exportMobileSummaryExcelCsv(ledger.clients, years),
      gstAllData: exportGstAllDataExcelCsv(ledger.gstClients, months),
      gstSheet: exportGstContinuousSheetExcelCsv(ledger.gstClients, months),
      gstMonthSummary: exportGstMonthSummaryExcelCsv(ledger.gstClients, months),
      gstClientSummary: exportGstClientSummaryExcelCsv(ledger.gstClients, months),
    },
    xlsx: {
      it: await dumpWorkbook((await buildWorkbookBlob(ledger, itFlags)).blob),
      gst: await dumpWorkbook(await buildGstWorkbookBlob(ledger, gstFlags)),
    },
    importReconciliation: {
      it: {
        finance: itValidated.finance,
        diff: itValidated.diff,
        issueCodes: itValidated.issues.map((i) => i.code).sort(),
      },
      gst: {
        finance: gstValidated.finance,
        diff: gstValidated.diff,
        issueCodes: gstValidated.issues.map((i) => i.code).sort(),
      },
    },
  }) as Record<string, unknown>;
}

describe('financial golden master (synthetic ledger)', () => {
  it('is deterministic across two runs on the same input', async () => {
    const a = await buildFingerprint(loadLedger());
    const b = await buildFingerprint(loadLedger());
    expect(b).toEqual(a);
  });

  it('does not mutate the ledger it is given', async () => {
    const ledger = loadLedger();
    const before = JSON.stringify(ledger);
    await buildFingerprint(ledger);
    expect(JSON.stringify(ledger)).toBe(before);
  });

  it('matches the committed golden snapshot', async () => {
    const actual = await buildFingerprint(loadLedger());

    if (process.env.UPDATE_FINANCIAL_GOLDEN === '1') {
      fs.writeFileSync(SNAPSHOT, JSON.stringify(actual, null, 2) + '\n', 'utf-8');
    }

    expect(
      fs.existsSync(SNAPSHOT),
      'Golden snapshot missing — generate it deliberately with UPDATE_FINANCIAL_GOLDEN=1.'
    ).toBe(true);
    const golden = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf-8')) as Record<
      string,
      unknown
    >;

    // Section by section so a failure points at the exact calculation path.
    for (const key of Object.keys(golden)) {
      expect(actual[key], `section "${key}" changed`).toEqual(golden[key]);
    }
    expect(Object.keys(actual).sort()).toEqual(Object.keys(golden).sort());
  });

  it('pins key hand-checked figures independent of the snapshot', () => {
    const ledger = loadLedger();
    const byId = (id: string) => ledger.gstClients.find((c) => c.id === id)!;

    // Payment-line company: 250 + 100 allocated, nothing unallocated.
    const pay = computeGstClientTotals(byId('gst-gold-pay'));
    expect(pay.totalBilled).toBe(890);
    expect(pay.allocatedReceived).toBe(350);
    expect(pay.totalReceived).toBe(350);
    expect(pay.outstandingTotal).toBe(540);

    // Mixed mode: allocated 80 + unallocated 20 = 100; billed 165+132+225.
    const mixed = computeGstClientTotals(byId('gst-gold-mixed'));
    expect(mixed.allocatedReceived).toBe(80);
    expect(mixed.unallocatedReceived).toBe(20);
    expect(mixed.totalReceived).toBe(100);
    expect(mixed.outstandingTotal).toBe(422);

    // Pure legacy pool: totalReceived is the pool; billed 500+330.
    const legacy = computeGstClientTotals(byId('gst-gold-legacy'));
    expect(legacy.totalReceived).toBe(700);
    expect(legacy.outstandingTotal).toBe(130);

    // Over-receipt month floors outstanding at 0 and is flagged.
    const edge = byId('gst-gold-edge').filings['Jun 2025'];
    expect(computeGstFilingOutstanding(edge)).toBe(0);
    expect(gstFilingHasOverReceipt(edge)).toBe(true);

    // IT: stored balance wins; missing balance falls back to fees − received.
    const it = (id: string) =>
      computeClientTotals(ledger.clients.find((c) => c.id === id)!);
    expect(it('cli-gold-001').outstandingTotal).toBe(600);
    expect(it('cli-gold-004').outstandingTotal).toBe(0);
    expect(it('cli-gold-005').outstandingTotal).toBe(450);
  });
});
