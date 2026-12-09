/**
 * Expenses Excel (.xlsx) export — ExcelJS, matching IT/GST export conventions.
 */
import ExcelJS from 'exceljs';
import type { ExpenseRecord } from '../types/ledger.ts';
import { sortExpensesNewestFirst } from './expenses.ts';
import { downloadBlob } from './excelExport.ts';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1F4E78' },
};
const HEADER_FONT: Partial<ExcelJS.Font> = {
  name: 'Arial',
  size: 10,
  bold: true,
  color: { argb: 'FFFFFFFF' },
};
const BODY_FONT: Partial<ExcelJS.Font> = { name: 'Arial', size: 10 };
/** Indian grouping with paise — INR amounts. */
const AMOUNT_FMT =
  '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
const DATE_FMT = 'dd\\-mmm\\-yyyy';

function parseIsoDate(iso: string): Date | null {
  if (!iso || !iso.trim()) return null;
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

/**
 * Build an Expenses workbook blob (single sheet).
 * Columns: Particulars | Date | Amount | Reason
 */
export async function buildExpensesWorkbookBlob(
  records: ExpenseRecord[]
): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ASSOCIATE';
  wb.calcProperties.fullCalcOnLoad = true;

  const sheet = wb.addWorksheet('Expenses', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: 'Particulars', key: 'particulars', width: 36 },
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Amount', key: 'amount', width: 16 },
    { header: 'Reason', key: 'reason', width: 48 },
  ];

  const header = sheet.getRow(1);
  header.height = 28;
  header.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = {
      horizontal: 'center',
      vertical: 'middle',
      wrapText: true,
    };
  });

  const rows = sortExpensesNewestFirst(records);
  let r = 2;
  for (const item of rows) {
    const row = sheet.getRow(r);
    row.getCell(1).value = item.particulars || '';
    row.getCell(1).font = BODY_FONT;
    row.getCell(1).alignment = { vertical: 'middle', wrapText: true };

    const d = parseIsoDate(item.date);
    if (d) {
      row.getCell(2).value = d;
      row.getCell(2).numFmt = DATE_FMT;
    } else {
      row.getCell(2).value = item.date || '';
    }
    row.getCell(2).font = BODY_FONT;
    row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };

    const amount = Number(item.amount);
    row.getCell(3).value = Number.isFinite(amount) ? amount : 0;
    row.getCell(3).numFmt = AMOUNT_FMT;
    row.getCell(3).font = BODY_FONT;
    row.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };

    row.getCell(4).value = item.reason || '';
    row.getCell(4).font = BODY_FONT;
    row.getCell(4).alignment = { vertical: 'middle', wrapText: true };

    row.height = 18;
    r += 1;
  }

  if (rows.length > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: rows.length + 1, column: 4 },
    };
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function expensesExportFilename(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `Expenses_${yyyy}-${mm}-${dd}.xlsx`;
}

export async function downloadExpensesExcel(
  records: ExpenseRecord[],
  filename?: string
): Promise<void> {
  const blob = await buildExpensesWorkbookBlob(records);
  downloadBlob(blob, filename || expensesExportFilename());
}
