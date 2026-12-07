import type ExcelJS from 'exceljs';
import { cellText, unwrapCell } from './excelCells.ts';
import type { ColumnMapping } from './columnMapping.ts';
import { unmappedSourceHeadings } from './columnMapping.ts';
import type { CustomImportRow } from './customColumnImport.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import { parseGstMonth } from './periods.ts';
import { roundPaise } from './amounts.ts';
import {
  bump,
  classifyDuplicateGroup,
  emptyAudit,
  resolveAmounts,
  type DuplicateGroupInfo,
  type ImportAudit,
  type ImportResolution,
} from './reconcile.ts';
import { checkControlTotals, looksLikeTotalsLabel, readMoneyCell } from './rowReaders.ts';
import { computeGstFilingTotal } from '../utils/ledgerUtils.ts';

export type ParsedGstFiling = {
  month: string;
  fees: number;
  interest: number;
  tax: number;
  total: number;
  totalImported: number | null;
  /**
   * Charge fields with no usable value in this row (column not mapped, cell
   * empty, or unparseable). On "update" the importer keeps the saved value for
   * these. A typed 0 is NOT blank and does overwrite. Undefined for filings
   * that did not come through this parser — apply then treats 0 as blank.
   */
  blankFields?: GstFilingBlankField[];
  sourceRow: number;
};

export type GstFilingBlankField = 'fees' | 'interest' | 'tax';

export type ParsedGstCompany = {
  userId: string;
  companyName: string;
  phone: string;
  referenceNumber: string;
  remark: string;
  /** Present only in memory during import — never returned in API preview. */
  password: string;
  totalReceived: number;
  gstin: string;
  filings: Record<string, ParsedGstFiling>;
};

export type GstParseIssue = {
  level: 'error' | 'warn';
  row?: number;
  code: string;
  message: string;
};

export type GstParseResult = {
  companies: ParsedGstCompany[];
  issues: GstParseIssue[];
  rowsRead: number;
  rowsSkipped: number;
  duplicateFilingRows: number;
  /** Raw cells of requested custom-field columns, one entry per accepted row (see ItParseResult). */
  customRows?: CustomImportRow[];
  /** Row-by-row record of what the sheet(s) said and what became of it. */
  audit: ImportAudit;
};

export type GstSheetPlan = {
  sheetName: string;
  mapping: ColumnMapping;
};

function colIndex(
  sheet: ExcelJS.Worksheet,
  headerRow: number,
  heading: string | null | undefined
): number | null {
  if (!heading) return null;
  let found: number | null = null;
  sheet.getRow(headerRow).eachCell({ includeEmpty: false }, (c, col) => {
    if (cellText(c.value) === heading) found = col;
  });
  return found;
}

type GstRowRec = {
  sheet: string;
  order: number;
  row: number;
  key: string;
  month: string;
  /** What would be stored from this row alone. */
  fees: number | null;
  interest: number | null;
  tax: number | null;
  billed: number;
  totalImported: number | null;
  received: number | null;
};

const GST_FIELDS = ['fees', 'interest', 'tax', 'billed'];

export function parseGstSheetWithMapping(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  mapping: ColumnMapping,
  /** Extra (custom-field) headings whose raw cells should be collected per row. */
  customHeadings?: string[],
  resolution?: ImportResolution
): GstParseResult {
  return parseGstSheetsWithMapping(
    workbook,
    [{ sheetName, mapping }],
    customHeadings,
    resolution
  );
}

/**
 * Parse one or more sheets. Repeated company+month rows (also across sheets)
 * are only collapsed according to the user's explicit choice; the per-row
 * "Received" column is read per company under `resolution.gstReceived`.
 */
export function parseGstSheetsWithMapping(
  workbook: ExcelJS.Workbook,
  plans: GstSheetPlan[],
  customHeadings?: string[],
  resolution: ImportResolution = {}
): GstParseResult {
  const audit = emptyAudit();
  const issues: GstParseIssue[] = [];
  const customRows: CustomImportRow[] = [];
  const recs: GstRowRec[] = [];
  const byUser = new Map<string, ParsedGstCompany>();
  let rowsRead = 0;
  let rowsSkipped = 0;
  let order = 0;

  for (const plan of plans) {
    const sheet = workbook.worksheets.find(
      (s) => s.name.trim().toLowerCase() === plan.sheetName.trim().toLowerCase()
    );
    if (!sheet) {
      issues.push({
        level: 'error',
        code: 'sheet_missing',
        message: `Worksheet "${plan.sheetName}" not found.`,
      });
      continue;
    }
    const mapping = plan.mapping;
    const headerRow = findHeaderRow(sheet);
    const headings = headingsAt(sheet, headerRow);
    const cols = {
      userId: colIndex(sheet, headerRow, mapping.userId),
      companyName: colIndex(sheet, headerRow, mapping.companyName),
      month: colIndex(sheet, headerRow, mapping.month),
      phone: colIndex(sheet, headerRow, mapping.phone),
      referenceNumber: colIndex(sheet, headerRow, mapping.referenceNumber),
      remark: colIndex(sheet, headerRow, mapping.remark),
      password: colIndex(sheet, headerRow, mapping.password),
      fees: colIndex(sheet, headerRow, mapping.fees),
      interest: colIndex(sheet, headerRow, mapping.interest),
      tax: colIndex(sheet, headerRow, mapping.tax),
      total: colIndex(sheet, headerRow, mapping.total),
      totalReceived: colIndex(sheet, headerRow, mapping.totalReceived),
      gstin: colIndex(sheet, headerRow, mapping.gstin),
    };
    const customCols = (customHeadings ?? [])
      .map((heading) => ({ heading, col: colIndex(sheet, headerRow, heading) }))
      .filter((c): c is { heading: string; col: number } => c.col !== null);

    const unmapped = unmappedSourceHeadings(headings, mapping);
    if (unmapped.length) audit.unmappedColumns.push({ sheet: sheet.name, headings: unmapped });

    let sheetRead = 0;
    let sheetImported = 0;
    let sheetRejected = 0;
    let sheetSkipped = 0;

    sheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= headerRow) return;
      sheetRead++;
      rowsRead++;

      const userId = cols.userId ? cellText(row.getCell(cols.userId).value) : '';
      const companyName = cols.companyName
        ? cellText(row.getCell(cols.companyName).value)
        : '';
      const monthCell = cols.month ? unwrapCell(row.getCell(cols.month).value) : '';
      const monthBlank =
        monthCell == null || (typeof monthCell === 'string' && monthCell.trim() === '');

      const fees = readMoneyCell(sheet, row, rn, cols.fees, mapping.fees ?? 'Fees', audit);
      const interest = readMoneyCell(
        sheet, row, rn, cols.interest, mapping.interest ?? 'Interest', audit
      );
      const tax = readMoneyCell(sheet, row, rn, cols.tax, mapping.tax ?? 'Tax', audit);
      const total = readMoneyCell(sheet, row, rn, cols.total, mapping.total ?? 'Total', audit);
      const recvd = readMoneyCell(
        sheet, row, rn, cols.totalReceived, mapping.totalReceived ?? 'Received', audit
      );

      const chargeSum =
        fees.value != null || interest.value != null || tax.value != null
          ? roundPaise((fees.value ?? 0) + (interest.value ?? 0) + (tax.value ?? 0))
          : null;
      // What the sheet says this row bills.
      const billedSrc = total.value != null ? total.value : chargeSum;
      const srcAmounts = {
        fees: fees.value,
        interest: interest.value,
        tax: tax.value,
        billed: billedSrc,
        received: recvd.value,
      };
      const hasMoney = Object.values(srcAmounts).some((v) => v != null) ||
        fees.invalid || interest.invalid || tax.invalid || total.invalid || recvd.invalid;
      const moneyHere = roundPaise(billedSrc ?? 0);

      let totalsLabel = false;
      row.eachCell({ includeEmpty: false }, (c) => {
        if (looksLikeTotalsLabel(cellText(c.value))) totalsLabel = true;
      });
      if (!userId && totalsLabel && hasMoney) {
        audit.controlTotals.push({ sheet: sheet.name, row: rn, amounts: srcAmounts });
        sheetSkipped++;
        rowsSkipped++;
        return;
      }

      if (!userId && !companyName && monthBlank) {
        if (!hasMoney) {
          sheetSkipped++;
          rowsSkipped++;
          return;
        }
      }

      const reject = (code: string, message: string, period = '') => {
        bump(audit, code, moneyHere);
        audit.issues.push({
          level: 'error',
          code,
          sheet: sheet.name,
          row: rn,
          message,
          amount: moneyHere,
        });
        audit.rows.push({
          sheet: sheet.name,
          row: rn,
          parent: userId,
          period,
          amounts: srcAmounts,
          rejected: code,
        });
        sheetRejected++;
        rowsSkipped++;
      };

      if (!userId) {
        if (!hasMoney && !companyName && monthBlank) {
          sheetSkipped++;
          rowsSkipped++;
          return;
        }
        reject('no_identity', 'Row has no User ID — it cannot be matched to a company. Not imported.');
        return;
      }

      const mp = parseGstMonth(monthCell);
      if (!mp.ok) {
        const shown =
          monthCell instanceof Date ? 'a date' : monthBlank ? '(blank)' : `“${String(monthCell).slice(0, 40)}”`;
        reject(
          'unrecognised_period',
          `GST month ${shown} is not recognised (${mp.reason}). Not imported.`
        );
        return;
      }
      const month = mp.value;
      if (mp.viaDate && mp.dayNotFirst) {
        audit.issues.push({
          level: 'warn',
          code: 'month_from_date',
          sheet: sheet.name,
          row: rn,
          message: `Month taken from the date in the cell (${month}); the day of the month was ignored.`,
        });
      }

      const key = userId.toLowerCase();
      if (customHeadings) {
        const cells: Record<string, unknown> = {};
        for (const c of customCols) cells[c.heading] = unwrapCell(row.getCell(c.col).value);
        customRows.push({ sheet: sheet.name, row: rn, parent: key, period: month, cells });
      }

      let company = byUser.get(key);
      if (!company) {
        company = {
          userId,
          companyName: companyName || userId,
          phone: cols.phone ? cellText(row.getCell(cols.phone).value) : '',
          referenceNumber: cols.referenceNumber
            ? cellText(row.getCell(cols.referenceNumber).value)
            : '',
          remark: cols.remark ? cellText(row.getCell(cols.remark).value) : '',
          password: cols.password ? cellText(row.getCell(cols.password).value) : '',
          totalReceived: 0,
          gstin: cols.gstin ? cellText(row.getCell(cols.gstin).value) : '',
          filings: {},
        };
        byUser.set(key, company);
      } else {
        if (companyName) company.companyName = companyName;
        if (cols.password) {
          const p = cellText(row.getCell(cols.password).value);
          if (p) company.password = p;
        }
        if (cols.phone) {
          const p = cellText(row.getCell(cols.phone).value);
          if (p) company.phone = p;
        }
        if (cols.referenceNumber) {
          const r = cellText(row.getCell(cols.referenceNumber).value);
          if (r) company.referenceNumber = r;
        }
        if (cols.remark) {
          const r = cellText(row.getCell(cols.remark).value);
          if (r) company.remark = r;
        }
        if (cols.gstin) {
          const g = cellText(row.getCell(cols.gstin).value);
          if (g) company.gstin = g;
        }
      }

      // --- what this row would store ----------------------------------------
      let effFees = fees.value;
      const effInterest = interest.value;
      const effTax = tax.value;
      let billedEff: number;
      const totalOnly =
        fees.value == null &&
        interest.value == null &&
        tax.value == null &&
        total.value != null &&
        total.value > 0;
      if (totalOnly) {
        // Only a Total was given: keep it as the billed amount (under Fees) so
        // billed / received / outstanding stay right.
        effFees = total.value;
        billedEff = total.value as number;
        bump(audit, 'gst_total_only', billedEff);
        audit.adjustments.push({
          code: 'gst_total_only',
          field: 'fees',
          amount: -billedEff,
          note: 'Total with no breakdown stored under Fees.',
        });
        audit.issues.push({
          level: 'warn',
          code: 'gst_total_only',
          sheet: sheet.name,
          row: rn,
          message: 'Only a Total was given (no Fees / Interest / Tax); it is stored under Fees.',
          amount: billedEff,
        });
      } else {
        billedEff = computeGstFilingTotal(effFees ?? 0, effInterest ?? 0, effTax ?? 0);
        if (
          total.value != null &&
          chargeSum != null &&
          Math.abs(total.value - billedEff) > 0.005
        ) {
          const diff = roundPaise(total.value - billedEff);
          bump(audit, 'gst_total_mismatch', Math.abs(diff));
          audit.adjustments.push({
            code: 'gst_total_mismatch',
            field: 'billed',
            amount: diff,
            note: 'File Total differs from Fees + Interest + Tax.',
          });
          audit.issues.push({
            level: 'warn',
            code: 'gst_total_mismatch',
            sheet: sheet.name,
            row: rn,
            message: `Total ${total.value.toFixed(2)} differs from Fees + Interest + Tax ${billedEff.toFixed(2)}; the calculated amount is stored.`,
            amount: Math.abs(diff),
          });
        }
      }

      recs.push({
        sheet: sheet.name,
        order: order++,
        row: rn,
        key,
        month,
        fees: effFees,
        interest: effInterest,
        tax: effTax,
        billed: billedEff,
        totalImported: total.value,
        received: recvd.value,
      });
      audit.rows.push({
        sheet: sheet.name,
        row: rn,
        parent: userId,
        period: month,
        amounts: srcAmounts,
      });
      sheetImported++;
    });

    audit.sheets.push({
      name: sheet.name,
      role: 'imported',
      rowsRead: sheetRead,
      rowsImported: sheetImported,
      rowsRejected: sheetRejected,
      rowsSkippedEmpty: sheetSkipped,
    });
  }

  // --- group repeated company + month rows ---------------------------------
  const groups = new Map<string, GstRowRec[]>();
  for (const r of recs) {
    const k = `${r.key}|${r.month}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }

  let duplicateFilingRows = 0;
  for (const [, g] of groups) {
    const company = byUser.get(g[0].key)!;
    const last = g[g.length - 1];
    let fees: number | null;
    let interest: number | null;
    let tax: number | null;
    let totalImported: number | null = last.totalImported;
    if (g.length === 1) {
      fees = g[0].fees;
      interest = g[0].interest;
      tax = g[0].tax;
    } else {
      duplicateFilingRows += g.length - 1;
      const amounts = g.map((r) => ({
        fees: r.fees,
        interest: r.interest,
        tax: r.tax,
        billed: r.billed,
      }));
      const cls = classifyDuplicateGroup(amounts, GST_FIELDS, []);
      const mode = resolution.duplicates?.[cls] ?? null;
      const effMode = mode === 'instalments' ? 'latest' : mode ?? 'latest';
      const resolved = resolveAmounts(effMode, amounts, GST_FIELDS, []);
      fees = resolved.fees;
      interest = resolved.interest;
      tax = resolved.tax;
      const adjustment: Record<string, number> = {};
      for (const f of GST_FIELDS) {
        const srcSum = roundPaise(
          amounts.reduce((s, a) => s + ((a as Record<string, number | null>)[f] ?? 0), 0)
        );
        const adj = roundPaise(srcSum - (resolved[f] ?? 0));
        adjustment[f] = adj;
        if (Math.abs(adj) > 0.004) {
          audit.adjustments.push({
            code: 'duplicate',
            field: f,
            amount: adj,
            note:
              mode == null
                ? 'Repeated rows (no choice made yet).'
                : `Repeated rows resolved as “${effMode}”.`,
          });
        }
      }
      const info: DuplicateGroupInfo = {
        cls,
        parent: g[0].key,
        period: g[0].month,
        rows: g.map((r) => ({
          sheet: r.sheet,
          row: r.row,
          amounts: {
            fees: r.fees,
            interest: r.interest,
            tax: r.tax,
            billed: r.billed,
          },
        })),
        mode: mode === 'instalments' ? 'latest' : mode,
        adjustment,
      };
      audit.duplicates.push(info);
      totalImported = null;
    }

    const blankFields: GstFilingBlankField[] = [];
    if (fees == null) blankFields.push('fees');
    if (interest == null) blankFields.push('interest');
    if (tax == null) blankFields.push('tax');
    const f = fees ?? 0;
    const i = interest ?? 0;
    const t = tax ?? 0;
    company.filings[last.month] = {
      month: last.month,
      fees: f,
      interest: i,
      tax: t,
      total: computeGstFilingTotal(f, i, t),
      totalImported,
      blankFields,
      sourceRow: last.row,
    };
  }

  for (const d of audit.duplicates) {
    issues.push({
      level: 'warn',
      row: d.rows[d.rows.length - 1].row,
      code: 'duplicate_filing',
      message: `Repeated company+month rows (${d.rows.length} rows, ${d.cls}).`,
    });
  }

  // --- company "Received" -------------------------------------------------
  const receivedByCompany = new Map<string, number[]>();
  for (const r of recs) {
    if (r.received == null) continue;
    const arr = receivedByCompany.get(r.key);
    if (arr) arr.push(r.received);
    else receivedByCompany.set(r.key, [r.received]);
  }
  for (const [key, values] of receivedByCompany) {
    const company = byUser.get(key)!;
    const distinct = new Set(values.map((v) => v.toFixed(2)));
    const sum = roundPaise(values.reduce((s, v) => s + v, 0));
    const max = Math.max(...values);
    let chosen: number;
    if (distinct.size > 1) {
      audit.receivedAmbiguous.push({ parent: company.userId, values: [...new Set(values)] });
      chosen = resolution.gstReceived === 'sum' ? sum : max;
    } else {
      chosen = resolution.gstReceived === 'sum' ? sum : max;
    }
    company.totalReceived = chosen;
    const adj = roundPaise(sum - chosen);
    if (Math.abs(adj) > 0.004) {
      audit.adjustments.push({
        code: 'gst_received',
        field: 'received',
        amount: adj,
        note: 'Received read as the company total repeated on each row (largest used).',
      });
      if (distinct.size === 1) {
        audit.issues.push({
          level: 'warn',
          code: 'gst_received_repeated',
          message: `A company’s Received value repeats on ${values.length} rows; it is read as the company total (not added up). Choose “add up” if each row is a separate receipt.`,
          amount: adj,
        });
      }
    }
  }

  checkControlTotals(audit, ['fees', 'interest', 'tax', 'billed']);

  for (const i of audit.issues) {
    if (i.level === 'error') {
      issues.push({ level: 'error', row: i.row, code: i.code, message: i.message });
    }
  }

  return {
    companies: [...byUser.values()],
    issues,
    rowsRead,
    rowsSkipped,
    duplicateFilingRows,
    audit,
    ...(customHeadings ? { customRows } : {}),
  };
}
