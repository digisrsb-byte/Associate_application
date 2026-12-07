/**
 * Parse wide / continuous IT sheets where assessment years are column headers
 * (e.g. Name | Passwords | Mob No | 19-20 | Recd | 20-21 | Recd | …).
 */
import type ExcelJS from 'exceljs';
import {
  cellText,
  isBlankAmountCell,
  normalizeAy,
  parseAmount,
  unwrapCell,
} from './excelCells.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import { readAmountCell, roundPaise } from './amounts.ts';
import { bump } from './reconcile.ts';
import { looksLikeTotalsLabel, readMoneyCell } from './rowReaders.ts';
import { resolveItIdentity, upsertItClient, type ItCollector } from './itMappedParse.ts';
import { isValidPanFormat, normalizePanInput } from '../utils/fieldValidation.ts';

export type WideImportClient = {
  pan: string;
  name: string;
  phone: string;
  otherMobiles: string;
  nameVariants: string;
  password?: string;
  referenceNumber?: string;
  remark?: string;
  filings: Record<
    string,
    {
      filingDate: string;
      fees: number;
      received: number;
      paymentType: string;
      paymentReceiveDate: string;
      /** Yearly Rference / Company Name (optional; saved on the filing row). */
      reference?: string;
      companyName?: string;
      /** Amount fields that were blank / absent in the source row (see ParsedItFiling). */
      blankFields?: Array<'fees' | 'received'>;
      /** Zero-only placeholder: may update an existing filing, never create one. */
      updateOnly?: boolean;
    }
  >;
};

/**
 * Build the filing for one year column pair, or null when the row has nothing
 * for that year. Rows where both cells are blank are skipped (as before).
 * Explicit zeros are kept as "updateOnly" placeholders so they can correct an
 * existing filing to 0 without ever fabricating a new year.
 */
export function wideYearFiling(
  feesRaw: unknown,
  receivedRaw: unknown
): WideImportClient['filings'][string] | null {
  // Strict read: "Rs. 1,00,000" etc. are understood; unreadable text is treated
  // as blank (never as a typed 0). The review pipeline reports such cells.
  const feesCell = readAmountCell(feesRaw);
  const receivedCell = readAmountCell(receivedRaw);
  const fees = feesCell.kind === 'value' ? feesCell.value : 0;
  const received = receivedCell.kind === 'value' ? receivedCell.value : 0;
  const blankFields: Array<'fees' | 'received'> = [
    ...(feesCell.kind !== 'value' ? (['fees'] as const) : []),
    ...(receivedCell.kind !== 'value' ? (['received'] as const) : []),
  ];
  if (fees <= 0 && received <= 0) {
    if (blankFields.length === 2) return null;
    return {
      filingDate: '',
      fees: 0,
      received: 0,
      paymentType: '',
      paymentReceiveDate: '',
      blankFields,
      updateOnly: true,
    };
  }
  return {
    filingDate: '',
    fees: fees > 0 ? fees : received,
    received,
    paymentType: '',
    paymentReceiveDate: '',
    blankFields,
  };
}

export type WideParseResult = {
  clients: WideImportClient[];
  sheetName: string;
  yearColumns: string[];
};

function norm(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

function syntheticPan(seed: string): string {
  const clean = seed.toUpperCase().replace(/[^A-Z]/g, '') || 'CLIENT';
  const letters =
    (clean[0] || 'X') +
    (clean[1] || 'X') +
    (clean[2] || 'X') +
    'P' +
    (clean[3] || 'X');
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const digits = String(hash % 10000).padStart(4, '0');
  const last = String.fromCharCode(65 + (hash % 26));
  return `${letters}${digits}${last}`;
}

function cellRaw(sheet: ExcelJS.Worksheet, row: number, col: number): unknown {
  return unwrapCell(sheet.getRow(row).getCell(col).value);
}

function detectIdentityCols(headings: string[]): {
  nameCol: number | null;
  panCol: number | null;
  phoneCol: number | null;
  passwordCol: number | null;
} {
  let nameCol: number | null = null;
  let panCol: number | null = null;
  let phoneCol: number | null = null;
  let passwordCol: number | null = null;
  headings.forEach((h, i) => {
    const n = norm(h);
    const col = i + 1;
    if (
      nameCol == null &&
      (n === 'name' || n === 'client name' || n.includes('client name'))
    ) {
      nameCol = col;
    }
    if (
      panCol == null &&
      (n === 'pan' ||
        n === 'client id' ||
        n.includes('client id') ||
        n === 'clientid')
    ) {
      panCol = col;
    }
    if (
      phoneCol == null &&
      (n.includes('mob') || n.includes('phone') || n.includes('mobile'))
    ) {
      phoneCol = col;
    }
    if (
      passwordCol == null &&
      (n.includes('password') || n.includes('passward'))
    ) {
      passwordCol = col;
    }
  });
  return { nameCol, panCol, phoneCol, passwordCol };
}

type YearCol = { ay: string; feesCol: number; receivedCol: number | null };

function detectYearColumns(headings: string[]): YearCol[] {
  const years: YearCol[] = [];
  for (let i = 0; i < headings.length; i++) {
    const ay = normalizeAy(headings[i]);
    if (!ay) continue;
    const feesCol = i + 1;
    let receivedCol: number | null = null;
    const next = headings[i + 1] ? norm(headings[i + 1]) : '';
    if (
      next === 'recd' ||
      next === 'received' ||
      next === 'receive' ||
      next === 're' ||
      next === 'rec'
    ) {
      receivedCol = i + 2;
    }
    years.push({ ay, feesCol, receivedCol });
  }
  return years;
}

export function sheetLooksWideYear(headings: string[]): boolean {
  const years = detectYearColumns(headings);
  const { nameCol, panCol } = detectIdentityCols(headings);
  return years.length >= 2 && (nameCol != null || panCol != null);
}

export function parseWideYearWorkbook(
  workbook: ExcelJS.Workbook
): WideParseResult | null {
  let best: WideParseResult | null = null;

  for (const sheet of workbook.worksheets) {
    const sheetName = sheet.name.trim().toLowerCase();
    // Client/Mobile Summary year columns are 0/1 "filed?" flags, not fees.
    if (
      sheetName === 'client summary' ||
      sheetName === 'mobile summary' ||
      sheetName === 'year summary' ||
      sheetName === 'notes' ||
      sheetName.includes('review')
    ) {
      continue;
    }
    const headerRow = findHeaderRow(sheet);
    const headings = headingsAt(sheet, headerRow);
    if (!sheetLooksWideYear(headings)) continue;

    const years = detectYearColumns(headings);
    const { nameCol, panCol, phoneCol, passwordCol } =
      detectIdentityCols(headings);
    const clients: WideImportClient[] = [];
    const usedPan = new Set<string>();

    sheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= headerRow) return;
      const name = nameCol ? cellText(row.getCell(nameCol).value) : '';
      const panRaw = panCol ? cellText(row.getCell(panCol).value) : '';
      const phone = phoneCol ? cellText(row.getCell(phoneCol).value) : '';
      const password = passwordCol
        ? cellText(row.getCell(passwordCol).value)
        : '';
      if (!name && !panRaw && !phone) return;

      let pan = normalizePanInput(panRaw);
      if (!pan || !isValidPanFormat(pan)) {
        pan = syntheticPan(`${name}|${phone}|${rn}`);
        // Ensure uniqueness within file
        let n = 0;
        let candidate = pan;
        while (usedPan.has(candidate)) {
          n += 1;
          candidate = syntheticPan(`${name}|${phone}|${rn}|${n}`);
        }
        pan = candidate;
      }
      usedPan.add(pan);

      const filings: WideImportClient['filings'] = {};
      for (const y of years) {
        const filing = wideYearFiling(
          cellRaw(sheet, rn, y.feesCol),
          y.receivedCol ? cellRaw(sheet, rn, y.receivedCol) : ''
        );
        if (filing) filings[y.ay] = filing;
      }
      const hasRealFiling = Object.values(filings).some((f) => !f.updateOnly);
      if (!hasRealFiling && !name && !panRaw) return;

      clients.push({
        pan,
        name: name || pan,
        phone,
        otherMobiles: '',
        nameVariants: '',
        password: password || undefined,
        filings,
      });
    });

    if (
      clients.length &&
      (!best || clients.length > best.clients.length)
    ) {
      best = {
        clients,
        sheetName: sheet.name,
        yearColumns: years.map((y) => y.ay),
      };
    }
  }

  return best;
}

/* ------------------------------------------------------------------ */
/* Strict collector (used by the review-before-commit import pipeline) */
/* ------------------------------------------------------------------ */

/** Sheets whose year columns hold fees/received (summary tabs are excluded). */
export function isWideCandidateSheetName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return !(
    n === 'client summary' ||
    n === 'mobile summary' ||
    n === 'year summary' ||
    n === 'notes' ||
    n.includes('review')
  );
}

/** EVERY sheet laid out as client rows × assessment-year columns (not just the biggest). */
export function listWideYearSheets(workbook: ExcelJS.Workbook): string[] {
  const out: string[] = [];
  for (const sheet of workbook.worksheets) {
    if (!isWideCandidateSheetName(sheet.name)) continue;
    const headerRow = findHeaderRow(sheet);
    if (sheetLooksWideYear(headingsAt(sheet, headerRow))) out.push(sheet.name);
  }
  return out;
}

/** Heading that looks like a year column but is not a recognised assessment year. */
function looksLikeYearHeading(h: string): boolean {
  return /\d{2,4}\s*[-–/]\s*\d{2,4}/.test(h);
}

/**
 * Read one wide sheet into the shared IT collector: every year column becomes
 * a row record (so repeated client+year entries are detected), invalid amount
 * cells are reported, and money under unrecognised year headings is rejected
 * visibly instead of vanishing.
 */
export function collectItWideSheet(
  workbook: ExcelJS.Workbook,
  c: ItCollector,
  sheetName: string
): void {
  const sheet = workbook.worksheets.find(
    (s) => s.name.trim().toLowerCase() === sheetName.trim().toLowerCase()
  );
  if (!sheet) {
    c.issues.push({
      level: 'error',
      code: 'sheet_missing',
      message: `Worksheet "${sheetName}" not found.`,
    });
    return;
  }
  const { audit } = c;
  const headerRow = findHeaderRow(sheet);
  const headings = headingsAt(sheet, headerRow);
  const years = detectYearColumns(headings);
  const { nameCol, panCol, phoneCol, passwordCol } = detectIdentityCols(headings);
  const yearCols = new Set<number>();
  for (const y of years) {
    yearCols.add(y.feesCol);
    if (y.receivedCol) yearCols.add(y.receivedCol);
  }
  const unknownYearCols: Array<{ col: number; heading: string }> = [];
  headings.forEach((h, i) => {
    if (!h || yearCols.has(i + 1)) return;
    if (!years.some((y) => y.feesCol === i + 1) && looksLikeYearHeading(h) && !normalizeAy(h)) {
      unknownYearCols.push({ col: i + 1, heading: h });
      audit.issues.push({
        level: 'error',
        code: 'unrecognised_period',
        sheet: sheet.name,
        column: h,
        message: `Column “${h}” looks like a year but is not a recognised assessment year (use e.g. “AY 2024-25”). Its amounts are not imported.`,
      });
    }
  });
  const identityCols = new Set<number>(
    [nameCol, panCol, phoneCol, passwordCol].filter((x): x is number => x != null)
  );
  const unmapped = headings.filter((h, i) => h && !yearCols.has(i + 1) && !identityCols.has(i + 1));
  if (unmapped.length) audit.unmappedColumns.push({ sheet: sheet.name, headings: unmapped });

  let sheetRead = 0;
  let sheetImported = 0;
  let sheetRejected = 0;
  let sheetSkipped = 0;

  sheet.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= headerRow) return;
    sheetRead++;
    c.rowsRead++;
    const name = nameCol ? cellText(row.getCell(nameCol).value) : '';
    const panRaw = panCol ? cellText(row.getCell(panCol).value) : '';
    const phone = phoneCol ? cellText(row.getCell(phoneCol).value) : '';
    const password = passwordCol ? cellText(row.getCell(passwordCol).value) : '';

    type Cell = {
      ay: string;
      fees: number | null;
      received: number | null;
      invalid: boolean;
    };
    const cells: Cell[] = [];
    for (const y of years) {
      const fees = readMoneyCell(sheet, row, rn, y.feesCol, headings[y.feesCol - 1] || y.ay, audit);
      const received = y.receivedCol
        ? readMoneyCell(sheet, row, rn, y.receivedCol, headings[y.receivedCol - 1] || `${y.ay} Recd`, audit)
        : { value: null, blank: true, invalid: false };
      cells.push({
        ay: y.ay,
        fees: fees.value,
        received: received.value,
        invalid: fees.invalid || received.invalid,
      });
    }
    const unknownCells = unknownYearCols.map((u) => ({
      u,
      read: readMoneyCell(sheet, row, rn, u.col, u.heading, audit),
    }));
    const hasMoney =
      cells.some((x) => x.fees != null || x.received != null || x.invalid) ||
      unknownCells.some((x) => x.read.value != null || x.read.invalid);

    let totalsLabel = false;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (looksLikeTotalsLabel(cellText(cell.value))) totalsLabel = true;
    });
    if (!panRaw && totalsLabel && hasMoney) {
      audit.controlTotals.push({
        sheet: sheet.name,
        row: rn,
        amounts: {
          fees: roundPaise(cells.reduce((s, x) => s + (x.fees ?? 0), 0)),
          received: roundPaise(cells.reduce((s, x) => s + (x.received ?? 0), 0)),
        },
      });
      sheetSkipped++;
      c.rowsSkipped++;
      return;
    }

    // Money under year headings we cannot read: visible, never silently dropped.
    for (const { u, read } of unknownCells) {
      if (read.value == null) continue;
      bump(audit, 'unrecognised_period', read.value);
      audit.rows.push({
        sheet: sheet.name,
        row: rn,
        parent: panRaw || name,
        period: '',
        amounts: { fees: read.value, received: null },
        rejected: 'unrecognised_period',
      });
      void u;
      sheetRejected++;
    }

    if (!name && !panRaw && !phone) {
      if (!hasMoney) {
        sheetSkipped++;
        c.rowsSkipped++;
        return;
      }
      const amt = roundPaise(cells.reduce((s, x) => s + (x.fees ?? 0) + (x.received ?? 0), 0));
      bump(audit, 'no_identity', amt);
      audit.issues.push({
        level: 'error',
        code: 'no_identity',
        sheet: sheet.name,
        row: rn,
        message: 'Row has amounts but no PAN or name — it cannot be matched to a client.',
        amount: amt,
      });
      for (const x of cells) {
        if (x.fees == null && x.received == null) continue;
        audit.rows.push({
          sheet: sheet.name,
          row: rn,
          parent: '',
          period: x.ay,
          amounts: { fees: x.fees, received: x.received },
          rejected: 'no_identity',
        });
      }
      sheetRejected++;
      c.rowsSkipped++;
      return;
    }

    const rowMoney = roundPaise(cells.reduce((s, x) => s + (x.fees ?? 0) + (x.received ?? 0), 0));
    const id = resolveItIdentity(c, {
      panRaw,
      name,
      fallbackSeed: `${phone}|${sheet.name}|${rn}`,
      money: rowMoney,
      sheet: sheet.name,
      row: rn,
    });
    if (id.excluded) {
      for (const x of cells) {
        if (x.fees == null && x.received == null) continue;
        audit.rows.push({
          sheet: sheet.name,
          row: rn,
          parent: id.pan,
          period: x.ay,
          amounts: { fees: x.fees, received: x.received },
          rejected: 'invalid_pan',
        });
      }
      sheetRejected++;
      return;
    }

    let any = false;
    for (const x of cells) {
      const feesVal = x.fees;
      const recVal = x.received;
      if (feesVal == null && recVal == null) continue;
      // Same rule as wideYearFiling: explicit zeros only update an existing filing.
      const zeroOnly = (feesVal ?? 0) <= 0 && (recVal ?? 0) <= 0;
      let fees = feesVal;
      if (!zeroOnly && (feesVal ?? 0) <= 0 && (recVal ?? 0) > 0) {
        // Billed amount missing but money was received: the application bills what was received.
        fees = recVal;
        bump(audit, 'fees_from_received', recVal as number);
        audit.adjustments.push({
          code: 'fees_from_received',
          field: 'fees',
          amount: -(recVal as number),
          note: 'Fees blank/zero with an amount received: fees set equal to received.',
        });
        audit.issues.push({
          level: 'warn',
          code: 'fees_from_received',
          sheet: sheet.name,
          row: rn,
          message: `${x.ay}: no fees but ${(recVal as number).toFixed(2)} received — fees set equal to received.`,
          amount: recVal as number,
        });
      }
      c.recs.push({
        sheet: sheet.name,
        order: c.order++,
        row: rn,
        pan: id.pan,
        ay: x.ay,
        fees,
        received: recVal,
        outstanding: null,
        filingDate: '',
        paymentType: '',
        paymentReceiveDate: '',
        mobile: '',
        reference: '',
        companyName: '',
        ...(zeroOnly ? { updateOnly: true } : {}),
      });
      audit.rows.push({
        sheet: sheet.name,
        row: rn,
        parent: id.pan,
        period: x.ay,
        amounts: { fees: feesVal, received: recVal },
      });
      any = true;
    }
    if (any || name || panRaw) {
      upsertItClient(c, id.pan, id.placeholder, {
        name,
        companyName: '',
        panRaw,
        phone,
        otherMobiles: '',
        nameVariants: '',
        password,
        referenceNumber: '',
      });
      sheetImported++;
    } else {
      sheetSkipped++;
    }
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