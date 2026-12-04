import type ExcelJS from 'exceljs';
import {
  cellText,
  normalizeAy,
  parseAmount,
  toIsoDate,
  unwrapCell,
} from './excelCells.ts';
import type { ColumnMapping } from './columnMapping.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';

export type ParsedItFiling = {
  assessmentYear: string;
  filingDate: string;
  fees: number;
  received: number;
  outstanding: number | null;
  paymentType: string;
  paymentReceiveDate: string;
  /** Yearly Mob No from the classic row. */
  mobile?: string;
  /** Yearly Rference. */
  reference?: string;
  /** Yearly Company Name. */
  companyName?: string;
  sourceRow: number;
};

export type ParsedItClient = {
  pan: string;
  name: string;
  phone: string;
  otherMobiles: string;
  nameVariants: string;
  /** Portal password from Excel (plaintext until server encrypts). */
  password?: string;
  /** Server-side encrypted portal password ready for ledger write. */
  passwordEnc?: string;
  referenceNumber?: string;
  remark?: string;
  filings: Record<string, ParsedItFiling>;
};

export type ItParseIssue = {
  level: 'error' | 'warn';
  row?: number;
  code: string;
  message: string;
};

export type ItParseResult = {
  clients: ParsedItClient[];
  issues: ItParseIssue[];
  rowsRead: number;
  rowsSkipped: number;
  duplicateFilingRows: number;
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

export function parseItSheetWithMapping(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  mapping: ColumnMapping
): ItParseResult {
  const sheet = workbook.worksheets.find(
    (s) => s.name.trim().toLowerCase() === sheetName.trim().toLowerCase()
  );
  if (!sheet) {
    return {
      clients: [],
      issues: [
        {
          level: 'error',
          code: 'sheet_missing',
          message: `Worksheet "${sheetName}" not found.`,
        },
      ],
      rowsRead: 0,
      rowsSkipped: 0,
      duplicateFilingRows: 0,
    };
  }

  const headerRow = findHeaderRow(sheet);
  const headings = headingsAt(sheet, headerRow);
  void headings;

  const cols = {
    pan: colIndex(sheet, headerRow, mapping.pan),
    name: colIndex(sheet, headerRow, mapping.name),
    ay: colIndex(sheet, headerRow, mapping.assessmentYear),
    phone: colIndex(sheet, headerRow, mapping.phone),
    otherMobiles: colIndex(sheet, headerRow, mapping.otherMobiles),
    nameVariants: colIndex(sheet, headerRow, mapping.nameVariants),
    password: colIndex(sheet, headerRow, mapping.password),
    referenceNumber: colIndex(sheet, headerRow, mapping.referenceNumber),
    companyName: colIndex(sheet, headerRow, mapping.companyName),
    filingDate: colIndex(sheet, headerRow, mapping.filingDate),
    fees: colIndex(sheet, headerRow, mapping.fees),
    received: colIndex(sheet, headerRow, mapping.received),
    outstanding: colIndex(sheet, headerRow, mapping.outstanding),
    paymentType: colIndex(sheet, headerRow, mapping.paymentType),
    paymentReceiveDate: colIndex(sheet, headerRow, mapping.paymentReceiveDate),
  };

  const byPan = new Map<string, ParsedItClient>();
  const issues: ItParseIssue[] = [];
  let rowsRead = 0;
  let rowsSkipped = 0;
  let duplicateFilingRows = 0;

  sheet.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= headerRow) return;
    rowsRead++;

    const panRaw = cols.pan ? cellText(row.getCell(cols.pan).value) : '';
    const name = cols.name ? cellText(row.getCell(cols.name).value) : '';
    const ayRaw = cols.ay ? cellText(row.getCell(cols.ay).value) : '';

    if (!panRaw && !name && !ayRaw) {
      rowsSkipped++;
      return;
    }

    let pan = panRaw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!pan) {
      // Permissive: keep the row with a stable placeholder id
      pan = `ROW${String(rn).padStart(6, '0')}X`.replace(/[^A-Z0-9]/g, '').slice(0, 10);
      // Valid-ish 10-char: letters+digits — pad to format AAAAP0000A via fallback name
      const seed = (name || `ROW${rn}`).toUpperCase().replace(/[^A-Z]/g, '') || 'ROWXX';
      const letters =
        (seed[0] || 'X') +
        (seed[1] || 'X') +
        (seed[2] || 'X') +
        'P' +
        (seed[3] || 'X');
      pan = `${letters}${String(rn).padStart(4, '0').slice(-4)}Z`;
      issues.push({
        level: 'warn',
        row: rn,
        code: 'missing_pan',
        message: 'Missing PAN / Client ID — auto-id assigned.',
      });
    }

    const sheetAy = normalizeAy(sheet.name);
    const ay = normalizeAy(ayRaw) || sheetAy || 'AY 2024-25';
    if (!normalizeAy(ayRaw)) {
      issues.push({
        level: 'warn',
        row: rn,
        code: 'invalid_ay',
        message: sheetAy
          ? `Missing Assessment Year — used sheet name (${sheetAy}).`
          : 'Missing Assessment Year — default AY 2024-25 used.',
      });
    }

    const password = cols.password
      ? cellText(row.getCell(cols.password).value)
      : '';
    const referenceNumber = cols.referenceNumber
      ? cellText(row.getCell(cols.referenceNumber).value)
      : '';
    const companyName = cols.companyName
      ? cellText(row.getCell(cols.companyName).value)
      : '';
    const remark = companyName || undefined;

    let client = byPan.get(pan);
    if (!client) {
      client = {
        pan,
        name: name || companyName || pan,
        phone: cols.phone ? cellText(row.getCell(cols.phone).value) : '',
        otherMobiles: cols.otherMobiles
          ? cellText(row.getCell(cols.otherMobiles).value)
          : '',
        nameVariants: cols.nameVariants
          ? cellText(row.getCell(cols.nameVariants).value)
          : '',
        password: password || undefined,
        referenceNumber: referenceNumber || undefined,
        remark,
        filings: {},
      };
      byPan.set(pan, client);
    } else {
      if (name) client.name = name;
      else if (companyName && (!client.name || client.name === pan)) {
        client.name = companyName;
      }
      if (cols.phone) {
        const p = cellText(row.getCell(cols.phone).value);
        if (p) client.phone = p;
      }
      if (cols.otherMobiles) {
        const p = cellText(row.getCell(cols.otherMobiles).value);
        if (p) client.otherMobiles = p;
      }
      if (cols.nameVariants) {
        const p = cellText(row.getCell(cols.nameVariants).value);
        if (p) client.nameVariants = p;
      }
      if (password) client.password = password;
      if (referenceNumber) client.referenceNumber = referenceNumber;
      if (remark) client.remark = remark;
    }

    const fees = cols.fees
      ? parseAmount(unwrapCell(row.getCell(cols.fees).value))
      : 0;
    const received = cols.received
      ? parseAmount(unwrapCell(row.getCell(cols.received).value))
      : 0;
    let outstanding: number | null = null;
    if (cols.outstanding) {
      const raw = unwrapCell(row.getCell(cols.outstanding).value);
      if (raw !== '' && raw != null) {
        outstanding = parseAmount(raw);
      }
    }

    const filingDateRaw = cols.filingDate
      ? unwrapCell(row.getCell(cols.filingDate).value)
      : '';
    const filingDateParsed = toIsoDate(filingDateRaw);
    if (filingDateRaw !== '' && filingDateRaw != null && !filingDateParsed.ok) {
      issues.push({
        level: 'warn',
        row: rn,
        code: 'invalid_filing_date',
        message: 'Filing date could not be parsed; left blank.',
      });
    }

    const payDateRaw = cols.paymentReceiveDate
      ? unwrapCell(row.getCell(cols.paymentReceiveDate).value)
      : '';
    const payDateParsed = toIsoDate(payDateRaw);

    if (client.filings[ay]) {
      duplicateFilingRows++;
      issues.push({
        level: 'warn',
        row: rn,
        code: 'duplicate_filing',
        message: 'Duplicate client+AY row — later row wins.',
      });
    }

    const rowMobile = cols.phone
      ? cellText(row.getCell(cols.phone).value)
      : '';

    client.filings[ay] = {
      assessmentYear: ay,
      filingDate: filingDateParsed.ok ? filingDateParsed.iso : '',
      fees,
      received,
      outstanding,
      paymentType: cols.paymentType
        ? cellText(row.getCell(cols.paymentType).value)
        : '',
      paymentReceiveDate: payDateParsed.ok ? payDateParsed.iso : '',
      ...(rowMobile ? { mobile: rowMobile } : {}),
      ...(referenceNumber ? { reference: referenceNumber } : {}),
      ...(companyName ? { companyName } : {}),
      sourceRow: rn,
    };
  });

  return {
    clients: [...byPan.values()],
    issues,
    rowsRead,
    rowsSkipped,
    duplicateFilingRows,
  };
}
