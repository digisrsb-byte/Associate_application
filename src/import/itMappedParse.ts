import type ExcelJS from 'exceljs';
import { cellText, toIsoDate, unwrapCell } from './excelCells.ts';
import type { ColumnMapping } from './columnMapping.ts';
import { unmappedSourceHeadings } from './columnMapping.ts';
import type { CustomImportRow } from './customColumnImport.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import { parseAssessmentYear, parseAssessmentYearFromSheetName } from './periods.ts';
import {
  bump,
  classifyDuplicateGroup,
  emptyAudit,
  resolveAmounts,
  type AuditRow,
  type DuplicateGroupInfo,
  type ImportAudit,
  type ImportResolution,
} from './reconcile.ts';
import { checkControlTotals, looksLikeTotalsLabel, makePlaceholderPan, readMoneyCell } from './rowReaders.ts';
import { roundPaise } from './amounts.ts';
import { isValidPanFormat, normalizePanInput } from '../utils/fieldValidation.ts';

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
  /**
   * Filing fields that carried no usable value in this row (column not mapped,
   * cell empty, or unparseable). On "update" the importer must keep the
   * existing saved value for these instead of overwriting with 0 / blank.
   * An explicit 0 in the file is NOT blank and does overwrite.
   * Absent on records that did not come from this parser (legacy callers);
   * the apply step then treats 0 / '' as blank.
   */
  blankFields?: ItFilingBlankField[];
  /**
   * Zero-only placeholder (e.g. an explicit 0 / 0 in a wide year column).
   * It may update an EXISTING filing to zero but must never create a new
   * filing or fabricate a year the client does not have.
   */
  updateOnly?: boolean;
  sourceRow: number;
};

export type ItFilingBlankField =
  | 'fees'
  | 'received'
  | 'filingDate'
  | 'paymentType'
  | 'paymentReceiveDate';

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
  /**
   * The file had no valid PAN for this client; `pan` is a generated
   * placeholder id. The user is told so before commit.
   */
  placeholderPan?: boolean;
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
  /**
   * Raw cells of the requested custom-field columns, one entry per accepted row
   * (only present when `customHeadings` were requested). Kept apart from the
   * client / filing records so they can never leak into the ledger.
   */
  customRows?: CustomImportRow[];
  /** Row-by-row record of what the sheet(s) said and what became of it. */
  audit: ImportAudit;
};

export type ItSheetPlan = {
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

export type ItRowRec = {
  sheet: string;
  order: number;
  row: number;
  pan: string;
  ay: string;
  fees: number | null;
  received: number | null;
  outstanding: number | null;
  filingDate: string;
  paymentType: string;
  paymentReceiveDate: string;
  mobile: string;
  reference: string;
  companyName: string;
  /** Wide sheets: explicit 0 / 0 placeholder (updates an existing filing, never creates one). */
  updateOnly?: boolean;
};

const IT_FIELDS = ['fees', 'received'];
const IT_BILL_FIELDS = ['fees'];

/** Working state shared by every sheet collected into one IT import. */
export type ItCollector = {
  audit: ImportAudit;
  issues: ItParseIssue[];
  customRows: CustomImportRow[];
  customHeadings?: string[];
  recs: ItRowRec[];
  byPan: Map<string, ParsedItClient>;
  resolution: ImportResolution;
  assumeYear: string | null;
  rowsRead: number;
  rowsSkipped: number;
  order: number;
};

export function newItCollector(
  resolution: ImportResolution = {},
  customHeadings?: string[]
): ItCollector {
  const p = resolution.assumeYear ? parseAssessmentYear(resolution.assumeYear) : null;
  return {
    audit: emptyAudit(),
    issues: [],
    customRows: [],
    customHeadings,
    recs: [],
    byPan: new Map(),
    resolution,
    assumeYear: p && p.ok ? p.value : null,
    rowsRead: 0,
    rowsSkipped: 0,
    order: 0,
  };
}

/** Reject-or-placeholder decision for a row's PAN. */
export function resolveItIdentity(
  c: ItCollector,
  args: { panRaw: string; name: string; fallbackSeed: string; money: number; sheet: string; row: number }
): { pan: string; placeholder: boolean; excluded: boolean } {
  const pan = normalizePanInput(args.panRaw);
  if (pan && isValidPanFormat(pan)) return { pan, placeholder: false, excluded: false };
  const placeholderPan = makePlaceholderPan(args.name || args.panRaw || args.fallbackSeed);
  bump(c.audit, 'invalid_pan', args.money);
  c.audit.issues.push({
    level: 'warn',
    code: 'invalid_pan',
    sheet: args.sheet,
    row: args.row,
    message: args.panRaw ? 'PAN is malformed.' : 'PAN is missing.',
    amount: args.money,
  });
  return {
    pan: placeholderPan,
    placeholder: true,
    excluded: c.resolution.invalidPan === 'exclude',
  };
}

/** Create or update the client record for a row (first-seen values kept, later non-blank values win). */
export function upsertItClient(
  c: ItCollector,
  pan: string,
  placeholder: boolean,
  fields: {
    name: string;
    companyName: string;
    panRaw: string;
    phone: string;
    otherMobiles: string;
    nameVariants: string;
    password: string;
    referenceNumber: string;
  }
): void {
  const remark = fields.companyName || undefined;
  let client = c.byPan.get(pan);
  if (!client) {
    client = {
      pan,
      name: fields.name || fields.companyName || (placeholder ? fields.panRaw : '') || pan,
      phone: fields.phone,
      otherMobiles: fields.otherMobiles,
      nameVariants: fields.nameVariants,
      password: fields.password || undefined,
      referenceNumber: fields.referenceNumber || undefined,
      remark,
      ...(placeholder ? { placeholderPan: true } : {}),
      filings: {},
    };
    c.byPan.set(pan, client);
    return;
  }
  if (fields.name) client.name = fields.name;
  else if (fields.companyName && (!client.name || client.name === pan)) {
    client.name = fields.companyName;
  }
  if (fields.phone) client.phone = fields.phone;
  if (fields.otherMobiles) client.otherMobiles = fields.otherMobiles;
  if (fields.nameVariants) client.nameVariants = fields.nameVariants;
  if (fields.password) client.password = fields.password;
  if (fields.referenceNumber) client.referenceNumber = fields.referenceNumber;
  if (remark) client.remark = remark;
}

/** One sheet, one mapping. Thin wrapper over {@link parseItSheetsWithMapping}. */
export function parseItSheetWithMapping(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  mapping: ColumnMapping,
  /** Extra (custom-field) headings whose raw cells should be collected per row. */
  customHeadings?: string[],
  resolution?: ImportResolution
): ItParseResult {
  return parseItSheetsWithMapping(
    workbook,
    [{ sheetName, mapping }],
    customHeadings,
    resolution
  );
}

/**
 * Parse one or more sheets into a single client set. Repeated client+year
 * rows — within a sheet or ACROSS sheets — are detected together and only
 * collapsed according to the user's explicit `resolution.duplicates` choice.
 */
export function parseItSheetsWithMapping(
  workbook: ExcelJS.Workbook,
  plans: ItSheetPlan[],
  customHeadings?: string[],
  resolution: ImportResolution = {}
): ItParseResult {
  const c = newItCollector(resolution, customHeadings);
  for (const plan of plans) collectItMappedSheet(workbook, c, plan);
  return finalizeIt(c);
}

/** Read every data row of one mapped sheet into the collector. */
export function collectItMappedSheet(
  workbook: ExcelJS.Workbook,
  c: ItCollector,
  plan: ItSheetPlan
): void {
  const { audit, resolution, customHeadings } = c;
  const sheet = workbook.worksheets.find(
    (s) => s.name.trim().toLowerCase() === plan.sheetName.trim().toLowerCase()
  );
  if (!sheet) {
    c.issues.push({
      level: 'error',
      code: 'sheet_missing',
      message: `Worksheet "${plan.sheetName}" not found.`,
    });
    return;
  }
  const mapping = plan.mapping;
  const headerRow = findHeaderRow(sheet);
  const headings = headingsAt(sheet, headerRow);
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
  const customCols = (customHeadings ?? [])
    .map((heading) => ({ heading, col: colIndex(sheet, headerRow, heading) }))
    .filter((x): x is { heading: string; col: number } => x.col !== null);

  const unmapped = unmappedSourceHeadings(headings, mapping);
  if (unmapped.length) audit.unmappedColumns.push({ sheet: sheet.name, headings: unmapped });

  const feesHeading = mapping.fees ?? 'Fees';
  const receivedHeading = mapping.received ?? 'Received';
  const outstandingHeading = mapping.outstanding ?? 'Outstanding';
  const sheetAy = parseAssessmentYearFromSheetName(sheet.name);

  let sheetRead = 0;
  let sheetImported = 0;
  let sheetRejected = 0;
  let sheetSkipped = 0;

  sheet.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= headerRow) return;
    sheetRead++;
    c.rowsRead++;

    const panRaw = cols.pan ? cellText(row.getCell(cols.pan).value) : '';
    const name = cols.name ? cellText(row.getCell(cols.name).value) : '';
    const ayCellRaw = cols.ay ? unwrapCell(row.getCell(cols.ay).value) : '';
    const ayBlank =
      ayCellRaw == null || (typeof ayCellRaw === 'string' && ayCellRaw.trim() === '');

    const fees = readMoneyCell(sheet, row, rn, cols.fees, feesHeading, audit);
    const received = readMoneyCell(sheet, row, rn, cols.received, receivedHeading, audit);
    const outstandingRead = readMoneyCell(
      sheet,
      row,
      rn,
      cols.outstanding,
      outstandingHeading,
      audit,
      { countInvalid: false }
    );
    const hasMoney =
      fees.value != null || received.value != null || fees.invalid || received.invalid;
    const rowAmounts = { fees: fees.value, received: received.value };
    const moneyHere = roundPaise((fees.value ?? 0) + (received.value ?? 0));

    // The sheet's own "Total" row is a control figure, not a client.
    let totalsLabel = false;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (looksLikeTotalsLabel(cellText(cell.value))) totalsLabel = true;
    });
    if (!panRaw && totalsLabel && (fees.value != null || received.value != null)) {
      audit.controlTotals.push({ sheet: sheet.name, row: rn, amounts: rowAmounts });
      sheetSkipped++;
      c.rowsSkipped++;
      return;
    }

    const reject = (code: string, parent: string, message: string) => {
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
        parent,
        period: '',
        amounts: rowAmounts,
        rejected: code,
      });
      sheetRejected++;
    };

    if (!panRaw && !name && ayBlank) {
      if (!hasMoney) {
        sheetSkipped++;
        c.rowsSkipped++;
        return;
      }
      // Amounts with nobody to attach them to: never dropped silently.
      reject('no_identity', '', 'Row has amounts but no PAN or name — it cannot be matched to a client.');
      c.rowsSkipped++;
      return;
    }

    // --- identity (PAN) -----------------------------------------------------
    const id = resolveItIdentity(c, {
      panRaw,
      name,
      fallbackSeed: `ROW${rn}`,
      money: moneyHere,
      sheet: sheet.name,
      row: rn,
    });
    if (id.excluded) {
      audit.rows.push({
        sheet: sheet.name,
        row: rn,
        parent: id.pan,
        period: '',
        amounts: rowAmounts,
        rejected: 'invalid_pan',
      });
      sheetRejected++;
      return;
    }
    const pan = id.pan;

    // --- assessment year ----------------------------------------------------
    let ay = '';
    if (!ayBlank) {
      const p = parseAssessmentYear(ayCellRaw);
      if (p.ok) ay = p.value;
      else {
        const shown =
          ayCellRaw instanceof Date ? 'a date' : `“${String(ayCellRaw).slice(0, 40)}”`;
        reject(
          'unrecognised_period',
          pan,
          `Assessment year ${shown} is not recognised (${p.reason}). The row was not imported.`
        );
        return;
      }
    } else if (sheetAy) {
      ay = sheetAy;
    } else if (c.assumeYear) {
      ay = c.assumeYear;
    } else {
      reject(
        'unrecognised_period',
        pan,
        'Row has no assessment year, and the sheet name is not a year. The row was not imported.'
      );
      return;
    }

    const password = cols.password ? cellText(row.getCell(cols.password).value) : '';
    const referenceNumber = cols.referenceNumber
      ? cellText(row.getCell(cols.referenceNumber).value)
      : '';
    const companyName = cols.companyName
      ? cellText(row.getCell(cols.companyName).value)
      : '';

    if (customHeadings) {
      const cells: Record<string, unknown> = {};
      for (const cc of customCols) cells[cc.heading] = unwrapCell(row.getCell(cc.col).value);
      c.customRows.push({ sheet: sheet.name, row: rn, parent: pan, period: ay, cells });
    }

    upsertItClient(c, pan, id.placeholder, {
      name,
      companyName,
      panRaw,
      phone: cols.phone ? cellText(row.getCell(cols.phone).value) : '',
      otherMobiles: cols.otherMobiles ? cellText(row.getCell(cols.otherMobiles).value) : '',
      nameVariants: cols.nameVariants ? cellText(row.getCell(cols.nameVariants).value) : '',
      password,
      referenceNumber,
    });

    const filingDateRaw = cols.filingDate
      ? unwrapCell(row.getCell(cols.filingDate).value)
      : '';
    const filingDateParsed = toIsoDate(filingDateRaw);
    if (filingDateRaw !== '' && filingDateRaw != null && !filingDateParsed.ok) {
      c.issues.push({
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

    c.recs.push({
      sheet: sheet.name,
      order: c.order++,
      row: rn,
      pan,
      ay,
      fees: fees.value,
      received: received.value,
      outstanding: outstandingRead.value,
      filingDate: filingDateParsed.ok ? filingDateParsed.iso : '',
      paymentType: cols.paymentType ? cellText(row.getCell(cols.paymentType).value) : '',
      paymentReceiveDate: payDateParsed.ok ? payDateParsed.iso : '',
      mobile: cols.phone ? cellText(row.getCell(cols.phone).value) : '',
      reference: referenceNumber,
      companyName,
    });
    audit.rows.push({
      sheet: sheet.name,
      row: rn,
      parent: pan,
      period: ay,
      amounts: rowAmounts,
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

/** Group repeated client+year rows, apply the user's choices, build the clients. */
export function finalizeIt(c: ItCollector): ItParseResult {
  const { audit, resolution } = c;
  const groups = new Map<string, ItRowRec[]>();
  for (const r of c.recs) {
    const k = `${r.pan}|${r.ay}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }

  let duplicateFilingRows = 0;
  for (const [, g] of groups) {
    const client = c.byPan.get(g[0].pan)!;
    const last = g[g.length - 1];
    let fees: number | null;
    let received: number | null;
    if (g.length === 1) {
      fees = g[0].fees;
      received = g[0].received;
    } else {
      duplicateFilingRows += g.length - 1;
      const amounts = g.map((r) => ({ fees: r.fees, received: r.received }));
      const cls = classifyDuplicateGroup(amounts, IT_FIELDS, IT_BILL_FIELDS);
      const mode = resolution.duplicates?.[cls] ?? null;
      const resolved = resolveAmounts(mode ?? 'latest', amounts, IT_FIELDS, IT_BILL_FIELDS);
      fees = resolved.fees;
      received = resolved.received;
      const adjustment: Record<string, number> = {};
      for (const f of IT_FIELDS) {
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
                : `Repeated rows resolved as “${mode}”.`,
          });
        }
      }
      const info: DuplicateGroupInfo = {
        cls,
        parent: g[0].pan,
        period: g[0].ay,
        rows: g.map((r) => ({
          sheet: r.sheet,
          row: r.row,
          amounts: { fees: r.fees, received: r.received },
        })),
        mode,
        adjustment,
      };
      audit.duplicates.push(info);
    }

    const pick = (f: (r: ItRowRec) => string): string => {
      for (let i = g.length - 1; i >= 0; i--) {
        const v = f(g[i]);
        if (v) return v;
      }
      return '';
    };
    const filingDate = pick((r) => r.filingDate);
    const paymentType = pick((r) => r.paymentType);
    const paymentReceiveDate = pick((r) => r.paymentReceiveDate);
    const mobile = pick((r) => r.mobile);
    const reference = pick((r) => r.reference);
    const companyName = pick((r) => r.companyName);
    let outstanding: number | null = null;
    for (let i = g.length - 1; i >= 0; i--) {
      if (g[i].outstanding != null) {
        outstanding = g[i].outstanding;
        break;
      }
    }

    const blankFields: ItFilingBlankField[] = [];
    if (fees == null) blankFields.push('fees');
    if (received == null) blankFields.push('received');
    if (!filingDate) blankFields.push('filingDate');
    if (!paymentType) blankFields.push('paymentType');
    if (!paymentReceiveDate) blankFields.push('paymentReceiveDate');

    client.filings[last.ay] = {
      assessmentYear: last.ay,
      filingDate,
      fees: fees ?? 0,
      received: received ?? 0,
      outstanding,
      paymentType,
      paymentReceiveDate,
      ...(mobile ? { mobile } : {}),
      ...(reference ? { reference } : {}),
      ...(companyName ? { companyName } : {}),
      blankFields,
      ...(g.every((r) => r.updateOnly) ? { updateOnly: true } : {}),
      sourceRow: last.row,
    };
  }

  for (const d of audit.duplicates) {
    c.issues.push({
      level: 'warn',
      row: d.rows[d.rows.length - 1].row,
      code: 'duplicate_filing',
      message: `Repeated client+year rows (${d.rows.length} rows, ${d.cls}).`,
    });
  }

  checkControlTotals(audit, ['fees', 'received']);

  // Surface audit errors to the legacy issue list (row numbers only).
  for (const i of audit.issues) {
    if (i.level === 'error') {
      c.issues.push({ level: 'error', row: i.row, code: i.code, message: i.message });
    }
  }

  return {
    clients: [...c.byPan.values()],
    issues: c.issues,
    rowsRead: c.rowsRead,
    rowsSkipped: c.rowsSkipped,
    duplicateFilingRows,
    audit,
    ...(c.customHeadings ? { customRows: c.customRows } : {}),
  };
}
