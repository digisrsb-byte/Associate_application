/**
 * Expenses helpers — summaries and filters.
 * Expenses are independent of IT/GST filing fees and client receipts.
 */
import type { ExpenseRecord } from '../types/ledger.ts';
import {
  getCurrentGstFinancialYearLabel,
  parseGstFinancialYearStart,
  shiftGstFinancialYear,
} from './ledgerUtils.ts';
export { shiftGstFinancialYear };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidExpenseDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map((x) => Number(x));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** Indian FY containing a YYYY-MM-DD date (Apr–Mar). */
export function financialYearLabelForDate(isoDate: string): string {
  if (!isValidExpenseDate(isoDate)) return '';
  const [y, m] = isoDate.split('-').map((x) => Number(x));
  const startYear = m >= 4 ? y : y - 1;
  const endShort = String(startYear + 1).slice(-2);
  return `FY ${startYear}-${endShort}`;
}

export function isDateInCurrentMonth(
  isoDate: string,
  now: Date = new Date()
): boolean {
  if (!isValidExpenseDate(isoDate)) return false;
  const [y, m] = isoDate.split('-').map((x) => Number(x));
  return y === now.getFullYear() && m === now.getMonth() + 1;
}

export function isDateInCurrentFinancialYear(
  isoDate: string,
  now: Date = new Date()
): boolean {
  const fy = financialYearLabelForDate(isoDate);
  if (!fy) return false;
  return fy === getCurrentGstFinancialYearLabel(now);
}

export type ExpenseSummary = {
  total: number;
  currentMonth: number;
  currentFinancialYear: number;
  count: number;
};

export function computeExpenseSummary(
  records: ExpenseRecord[],
  now: Date = new Date()
): ExpenseSummary {
  let total = 0;
  let currentMonth = 0;
  let currentFinancialYear = 0;
  for (const row of records) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    total += amount;
    if (isDateInCurrentMonth(row.date, now)) currentMonth += amount;
    if (isDateInCurrentFinancialYear(row.date, now)) {
      currentFinancialYear += amount;
    }
  }
  return {
    total,
    currentMonth,
    currentFinancialYear,
    count: records.length,
  };
}

export function sortExpensesNewestFirst(
  records: ExpenseRecord[]
): ExpenseRecord[] {
  return [...records].sort((a, b) => {
    const d = String(b.date || '').localeCompare(String(a.date || ''));
    if (d !== 0) return d;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

export function filterExpenses(
  records: ExpenseRecord[],
  opts: {
    query?: string;
    dateFrom?: string;
    dateTo?: string;
    /** When set, only rows whose date falls in this Indian FY (Apr–Mar). */
    financialYear?: string;
  }
): ExpenseRecord[] {
  const q = (opts.query || '').trim().toLowerCase();
  const from = (opts.dateFrom || '').trim();
  const to = (opts.dateTo || '').trim();
  const fy = (opts.financialYear || '').trim();
  const fyRange = fy ? expenseDateRangeForFinancialYear(fy) : null;
  return sortExpensesNewestFirst(records).filter((row) => {
    if (fyRange) {
      if (row.date < fyRange.from || row.date > fyRange.to) return false;
    }
    if (from && row.date < from) return false;
    if (to && row.date > to) return false;
    if (!q) return true;
    const hay = `${row.particulars} ${row.reason}`.toLowerCase();
    return hay.includes(q);
  });
}

/** Apr 1 of FY start → Mar 31 of next calendar year. */
export function expenseDateRangeForFinancialYear(
  fyLabel: string
): { from: string; to: string } | null {
  const start = parseGstFinancialYearStart(fyLabel);
  if (start == null) return null;
  return {
    from: `${start}-04-01`,
    to: `${start + 1}-03-31`,
  };
}

/** FY options from expense dates plus the current FY (newest first). */
export function collectExpenseFinancialYears(
  records: ExpenseRecord[],
  now: Date = new Date()
): string[] {
  const set = new Set<string>();
  set.add(getCurrentGstFinancialYearLabel(now));
  for (const row of records) {
    const fy = financialYearLabelForDate(row.date);
    if (fy) set.add(fy);
  }
  return [...set].sort((a, b) => {
    const sa = parseGstFinancialYearStart(a) ?? 0;
    const sb = parseGstFinancialYearStart(b) ?? 0;
    return sb - sa;
  });
}
