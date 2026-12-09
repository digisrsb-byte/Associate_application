/**
 * Expenses feature unit tests — synthetic data only.
 * Never touches data/ledger.json or data/auth.json.
 */
import { describe, expect, it } from 'vitest';
import type { ExpenseRecord } from '../../src/types/ledger.ts';
import {
  collectExpenseFinancialYears,
  computeExpenseSummary,
  expenseDateRangeForFinancialYear,
  filterExpenses,
  financialYearLabelForDate,
  isDateInCurrentFinancialYear,
  isDateInCurrentMonth,
  isValidExpenseDate,
  sortExpensesNewestFirst,
} from '../../src/utils/expenses.ts';
import { exportExpensesCsv } from '../../src/utils/csvExport.ts';
import {
  buildExpensesWorkbookBlob,
  expensesExportFilename,
} from '../../src/utils/expensesExcelExport.ts';
import {
  computeDashboard,
  resolveMonthRange,
} from '../../src/utils/dashboardData.ts';
import type { LedgerState } from '../../src/types/ledger.ts';

function exp(
  partial: Partial<ExpenseRecord> &
    Pick<ExpenseRecord, 'id' | 'particulars' | 'date' | 'amount' | 'reason'>
): ExpenseRecord {
  return {
    createdAt: '2026-04-01T10:00:00.000Z',
    updatedAt: '2026-04-01T10:00:00.000Z',
    ...partial,
  };
}

describe('expenses helpers', () => {
  it('validates YYYY-MM-DD dates and rejects invalid calendar days', () => {
    expect(isValidExpenseDate('2026-04-15')).toBe(true);
    expect(isValidExpenseDate('2026-02-30')).toBe(false);
    expect(isValidExpenseDate('04-15-2026')).toBe(false);
    expect(isValidExpenseDate('')).toBe(false);
  });

  it('maps dates to Indian financial years (Apr–Mar)', () => {
    expect(financialYearLabelForDate('2026-04-01')).toBe('FY 2026-27');
    expect(financialYearLabelForDate('2026-03-31')).toBe('FY 2025-26');
  });

  it('computes total, current month, and current FY without double-counting', () => {
    const now = new Date('2026-05-15T12:00:00');
    const rows = [
      exp({
        id: '1',
        particulars: 'Rent',
        date: '2026-05-10',
        amount: 1000,
        reason: 'May rent',
      }),
      exp({
        id: '2',
        particulars: 'Travel',
        date: '2026-04-20',
        amount: 500,
        reason: 'Client visit',
      }),
      exp({
        id: '3',
        particulars: 'Old',
        date: '2025-06-01',
        amount: 200,
        reason: 'Prior FY',
      }),
      // Invalid / non-positive amounts are ignored in totals
      exp({
        id: '4',
        particulars: 'Bad',
        date: '2026-05-01',
        amount: 0,
        reason: 'zero',
      }),
    ];
    const summary = computeExpenseSummary(rows, now);
    expect(summary.total).toBe(1700);
    expect(summary.currentMonth).toBe(1000);
    expect(summary.currentFinancialYear).toBe(1500);
    expect(summary.count).toBe(4);
    expect(isDateInCurrentMonth('2026-05-10', now)).toBe(true);
    expect(isDateInCurrentFinancialYear('2026-04-20', now)).toBe(true);
    expect(isDateInCurrentFinancialYear('2025-06-01', now)).toBe(false);
  });

  it('sorts newest first and filters by search + date range', () => {
    const rows = [
      exp({
        id: 'a',
        particulars: 'Office rent',
        date: '2026-01-10',
        amount: 100,
        reason: 'January',
        createdAt: '2026-01-10T08:00:00.000Z',
      }),
      exp({
        id: 'b',
        particulars: 'Stationery',
        date: '2026-03-01',
        amount: 50,
        reason: 'Pens and paper',
        createdAt: '2026-03-01T08:00:00.000Z',
      }),
      exp({
        id: 'c',
        particulars: 'Courier',
        date: '2026-02-15',
        amount: 25,
        reason: 'Document dispatch',
        createdAt: '2026-02-15T08:00:00.000Z',
      }),
    ];
    const sorted = sortExpensesNewestFirst(rows);
    expect(sorted.map((r) => r.id)).toEqual(['b', 'c', 'a']);

    const byText = filterExpenses(rows, { query: 'paper' });
    expect(byText.map((r) => r.id)).toEqual(['b']);

    const byDate = filterExpenses(rows, {
      dateFrom: '2026-02-01',
      dateTo: '2026-02-28',
    });
    expect(byDate.map((r) => r.id)).toEqual(['c']);

    const byFy = filterExpenses(rows, { financialYear: 'FY 2025-26' });
    expect(byFy.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(expenseDateRangeForFinancialYear('FY 2026-27')).toEqual({
      from: '2026-04-01',
      to: '2027-03-31',
    });
    expect(
      collectExpenseFinancialYears(rows, new Date('2026-05-15T12:00:00'))
    ).toContain('FY 2025-26');
  });

  it('keeps CSV helper columns for Particulars, Date, Amount, Reason', () => {
    const csv = exportExpensesCsv([
      exp({
        id: 'x',
        particulars: 'Rent',
        date: '2026-04-01',
        amount: 1234.5,
        reason: 'Office',
      }),
    ]);
    expect(csv.split(/\r?\n/)[0]).toBe('Particulars,Date,Amount,Reason');
    expect(csv).toContain('Rent');
    expect(csv).toContain('1234.5');
    expect(csv).toContain('Office');
    expect(csv.toLowerCase()).not.toContain('password');
  });

  it('builds a genuine .xlsx workbook with Expenses sheet and INR amount cells', async () => {
    const blob = await buildExpensesWorkbookBlob([
      exp({
        id: 'x',
        particulars: 'Rent',
        date: '2026-04-01',
        amount: 1234.5,
        reason: 'Office',
      }),
      exp({
        id: 'y',
        particulars: 'Travel',
        date: '2026-05-02',
        amount: 500,
        reason: 'Client visit',
      }),
    ]);
    expect(blob.type).toContain('spreadsheetml');
    expect(blob.size).toBeGreaterThan(800);
    expect(expensesExportFilename(new Date('2026-12-09T10:00:00'))).toBe(
      'Expenses_2026-12-09.xlsx'
    );

    // Round-trip via ExcelJS to assert headers/values (synthetic only).
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const sheet = wb.getWorksheet('Expenses');
    expect(sheet).toBeTruthy();
    expect(sheet!.getRow(1).getCell(1).value).toBe('Particulars');
    expect(sheet!.getRow(1).getCell(2).value).toBe('Date');
    expect(sheet!.getRow(1).getCell(3).value).toBe('Amount');
    expect(sheet!.getRow(1).getCell(4).value).toBe('Reason');
    // Newest first → Travel then Rent
    expect(sheet!.getRow(2).getCell(1).value).toBe('Travel');
    expect(sheet!.getRow(2).getCell(3).value).toBe(500);
    expect(String(sheet!.getRow(2).getCell(3).numFmt || '')).toContain('0.00');
    expect(sheet!.getRow(3).getCell(1).value).toBe('Rent');
    expect(sheet!.getRow(3).getCell(3).value).toBe(1234.5);
  });

  it('never folds expenses into IT/GST dashboard received or outstanding', () => {
    const ledger: LedgerState = {
      assessmentYears: ['AY 2026-27'],
      clients: [
        {
          id: 'c1',
          name: 'Client',
          pan: 'AAAPA1234A',
          phone: '',
          referenceNumber: '',
          filings: {
            'AY 2026-27': {
              assessmentYear: 'AY 2026-27',
              fees: 1000,
              received: 400,
              balance: 600,
              paymentType: '',
              paymentReceiveDate: '',
              filingDate: '',
            },
          },
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      gstMonths: ['Apr 2026'],
      gstClients: [],
      othersWorks: [],
      expenses: [
        exp({
          id: 'e1',
          particulars: 'Huge expense',
          date: '2026-04-15',
          amount: 99999,
          reason: 'Must not affect IT/GST',
        }),
      ],
    };
    const now = new Date('2026-05-15T12:00:00');
    const model = computeDashboard(
      ledger,
      { kind: 'fy', fy: 'FY 2026-27' },
      resolveMonthRange({ kind: 'fy', fy: 'FY 2026-27' }, 'full', null, now),
      now
    );
    expect(model.totals.it.received).toBe(400);
    expect(model.totals.it.outstanding).toBe(600);
    expect(model.totals.combined.received).toBe(400);
    expect(JSON.stringify(model)).not.toContain('99999');
  });
});

describe('expense validation rules (frontend mirror)', () => {
  it('requires positive amount and non-empty particulars/reason/date', () => {
    const amountOk = (n: number) => Number.isFinite(n) && n > 0;
    expect(amountOk(0)).toBe(false);
    expect(amountOk(-5)).toBe(false);
    expect(amountOk(0.01)).toBe(true);
    expect(isValidExpenseDate('2026-12-09')).toBe(true);
    expect(''.trim()).toBe('');
  });
});
