/**
 * Ultra-permissive IT spreadsheet parse: no required columns.
 * Any non-empty row becomes a client; year-like headers become filings;
 * missing PAN/year get safe defaults so data still shows in the app.
 */
import type ExcelJS from 'exceljs';
import {
  cellText,
  normalizeAy,
  parseAmount,
  unwrapCell,
} from './excelCells.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import {
  isValidPanFormat,
  normalizePanInput,
} from '../utils/fieldValidation.ts';
import type { WideImportClient } from './parseWideYearSheet.ts';
import { parseWideYearWorkbook } from './parseWideYearSheet.ts';

const DEFAULT_AY = 'AY 2024-25';

function norm(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function syntheticPan(seed: string): string {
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

function uniquePan(seed: string, used: Set<string>): string {
  let pan = syntheticPan(seed);
  let n = 0;
  while (used.has(pan)) {
    n += 1;
    pan = syntheticPan(`${seed}|${n}`);
  }
  used.add(pan);
  return pan;
}

function resolvePan(raw: string, seed: string, used: Set<string>): string {
  const pan = normalizePanInput(raw);
  if (pan && isValidPanFormat(pan) && !used.has(pan)) {
    used.add(pan);
    return pan;
  }
  return uniquePan(seed || raw || 'ROW', used);
}

function cellAmt(row: ExcelJS.Row, col: number): number {
  return parseAmount(unwrapCell(row.getCell(col).value));
}

function detectCols(headings: string[]) {
  let nameCol: number | null = null;
  let panCol: number | null = null;
  let phoneCol: number | null = null;
  let feesCol: number | null = null;
  let receivedCol: number | null = null;
  let ayCol: number | null = null;
  let filingDateCol: number | null = null;
  let payModeCol: number | null = null;
  let payDateCol: number | null = null;
  const yearCols: Array<{ ay: string; feesCol: number; receivedCol: number | null }> =
    [];

  headings.forEach((h, i) => {
    const n = norm(h);
    const col = i + 1;
    const asAy = normalizeAy(h);
    if (asAy) {
      const next = headings[i + 1] ? norm(headings[i + 1]) : '';
      const recv =
        next === 'recd' ||
        next === 'received' ||
        next === 're' ||
        next === 'rec'
          ? i + 2
          : null;
      yearCols.push({ ay: asAy, feesCol: col, receivedCol: recv });
      return;
    }
    if (
      nameCol == null &&
      (n === 'name' || n.includes('client name') || n === 'particular')
    ) {
      nameCol = col;
    } else if (
      panCol == null &&
      (n === 'pan' || n.includes('client id') || n === 'clientid')
    ) {
      panCol = col;
    } else if (
      phoneCol == null &&
      (n.includes('mob') || n.includes('phone'))
    ) {
      phoneCol = col;
    } else if (ayCol == null && (n.includes('assessment') || n === 'ay')) {
      ayCol = col;
    } else if (
      feesCol == null &&
      (n.includes('amount') || n.includes('fee') || n.includes('billed'))
    ) {
      feesCol = col;
    } else if (
      receivedCol == null &&
      (n.includes('received') || n === 'recd' || n === 're')
    ) {
      receivedCol = col;
    } else if (filingDateCol == null && n.includes('filing') && n.includes('date')) {
      filingDateCol = col;
    } else if (
      payModeCol == null &&
      (n.includes('payment mode') ||
        n.includes('bank/cash') ||
        n === 'mode' ||
        n.includes('bank cash'))
    ) {
      payModeCol = col;
    } else if (payDateCol == null && n.includes('payment') && n.includes('date')) {
      payDateCol = col;
    }
  });

  return {
    nameCol,
    panCol,
    phoneCol,
    feesCol,
    receivedCol,
    ayCol,
    filingDateCol,
    payModeCol,
    payDateCol,
    yearCols,
  };
}

function parseSheetPermissive(
  sheet: ExcelJS.Worksheet,
  usedPan: Set<string>
): WideImportClient[] {
  const headerRow = findHeaderRow(sheet);
  const headings = headingsAt(sheet, headerRow);
  if (!headings.length) return [];

  const cols = detectCols(headings);
  const clients: WideImportClient[] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= headerRow) return;

    const values: string[] = [];
    row.eachCell({ includeEmpty: false }, (c) => {
      const t = cellText(c.value);
      if (t) values.push(t);
    });
    if (!values.length) return;

    const name = cols.nameCol
      ? cellText(row.getCell(cols.nameCol).value)
      : values[0] || '';
    const panRaw = cols.panCol
      ? cellText(row.getCell(cols.panCol).value)
      : '';
    const phone = cols.phoneCol
      ? cellText(row.getCell(cols.phoneCol).value)
      : '';

    const pan = resolvePan(panRaw, `${name}|${phone}|${sheet.name}|${rn}`, usedPan);
    const filings: WideImportClient['filings'] = {};

    if (cols.yearCols.length) {
      for (const y of cols.yearCols) {
        const fees = cellAmt(row, y.feesCol);
        const received = y.receivedCol ? cellAmt(row, y.receivedCol) : 0;
        if (fees <= 0 && received <= 0) continue;
        filings[y.ay] = {
          filingDate: '',
          fees: fees > 0 ? fees : received,
          received,
          paymentType: '',
          paymentReceiveDate: '',
        };
      }
    } else {
      const ayRaw = cols.ayCol
        ? cellText(row.getCell(cols.ayCol).value)
        : '';
      const ay = normalizeAy(ayRaw) || DEFAULT_AY;
      const fees = cols.feesCol ? cellAmt(row, cols.feesCol) : 0;
      const received = cols.receivedCol ? cellAmt(row, cols.receivedCol) : 0;
      // If no amount columns, still create a zero filing so the client appears
      const hasMoneyCols = cols.feesCol != null || cols.receivedCol != null;
      if (hasMoneyCols || ayRaw || name || panRaw || phone) {
        filings[ay] = {
          filingDate: cols.filingDateCol
            ? cellText(row.getCell(cols.filingDateCol).value)
            : '',
          fees: fees > 0 ? fees : received,
          received,
          paymentType: cols.payModeCol
            ? cellText(row.getCell(cols.payModeCol).value)
            : '',
          paymentReceiveDate: cols.payDateCol
            ? cellText(row.getCell(cols.payDateCol).value)
            : '',
        };
      }
    }

    // Extra numeric cells not mapped → stash under default year as fees sum
    if (!Object.keys(filings).length) {
      let extra = 0;
      row.eachCell({ includeEmpty: false }, (c, colNumber) => {
        if (
          colNumber === cols.nameCol ||
          colNumber === cols.panCol ||
          colNumber === cols.phoneCol
        ) {
          return;
        }
        extra += parseAmount(unwrapCell(c.value));
      });
      filings[DEFAULT_AY] = {
        filingDate: '',
        fees: extra,
        received: 0,
        paymentType: '',
        paymentReceiveDate: '',
      };
    }

    clients.push({
      pan,
      name: name || panRaw || phone || pan,
      phone,
      otherMobiles: '',
      nameVariants: values.filter((v) => v !== name && v !== panRaw && v !== phone).slice(0, 8).join(' | '),
      filings,
    });
  });

  return clients;
}

/** Merge clients by PAN (later filings overwrite same AY). */
function mergeClients(list: WideImportClient[]): WideImportClient[] {
  const byPan = new Map<string, WideImportClient>();
  for (const c of list) {
    const existing = byPan.get(c.pan);
    if (!existing) {
      byPan.set(c.pan, { ...c, filings: { ...c.filings } });
      continue;
    }
    if (c.name && c.name !== c.pan) existing.name = c.name;
    if (c.phone) existing.phone = c.phone;
    if (c.nameVariants) {
      existing.nameVariants = [existing.nameVariants, c.nameVariants]
        .filter(Boolean)
        .join(' | ')
        .slice(0, 500);
    }
    Object.assign(existing.filings, c.filings);
  }
  return [...byPan.values()];
}

export function parsePermissiveItWorkbook(
  workbook: ExcelJS.Workbook
): WideImportClient[] {
  const wide = parseWideYearWorkbook(workbook);
  if (wide?.clients.length) {
    return wide.clients;
  }

  const used = new Set<string>();
  const all: WideImportClient[] = [];
  for (const sheet of workbook.worksheets) {
    // Skip obvious summary/notes-only sheets when other data sheets exist
    const n = sheet.name.trim().toLowerCase();
    if (n === 'notes' || n.includes('review needed')) continue;
    all.push(...parseSheetPermissive(sheet, used));
  }
  return mergeClients(all);
}
