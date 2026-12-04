/**
 * Parse wide / continuous IT sheets where assessment years are column headers
 * (e.g. Name | Passwords | Mob No | 19-20 | Recd | 20-21 | Recd | …).
 */
import type ExcelJS from 'exceljs';
import {
  cellText,
  normalizeAy,
  parseAmount,
  unwrapCell,
} from './excelCells.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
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
    }
  >;
};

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

function cellAmount(sheet: ExcelJS.Worksheet, row: number, col: number): number {
  return parseAmount(unwrapCell(sheet.getRow(row).getCell(col).value));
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
        const fees = cellAmount(sheet, rn, y.feesCol);
        const received = y.receivedCol
          ? cellAmount(sheet, rn, y.receivedCol)
          : 0;
        if (fees <= 0 && received <= 0) continue;
        const billed = fees > 0 ? fees : received;
        filings[y.ay] = {
          filingDate: '',
          fees: billed,
          received,
          paymentType: '',
          paymentReceiveDate: '',
        };
      }
      if (!Object.keys(filings).length && !name && !panRaw) return;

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
