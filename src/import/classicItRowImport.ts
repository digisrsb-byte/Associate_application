/**
 * Classic IT ledger row format (user Excel headers):
 * Sl n | Name | Pan | Passwards | Filing da | Mob No | Amou | Receive |
 * Balanc | Bank/Ca | Date | % | Rference | Company Name
 */
import type ExcelJS from 'exceljs';
import { suggestColumnMapping } from './columnMapping.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import {
  parseItSheetWithMapping,
  type ParsedItClient,
} from './itMappedParse.ts';
import { normalizeAy } from './excelCells.ts';

function norm(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** True when sheet headers match the classic truncated IT ledger row. */
export function looksLikeClassicItRowHeaders(headings: string[]): boolean {
  const n = headings.map(norm);
  const has = (...needles: string[]) =>
    needles.some((needle) =>
      n.some(
        (h) =>
          h === needle ||
          h.includes(needle) ||
          (needle.length >= 3 && (h.startsWith(needle) || needle.startsWith(h)))
      )
    );

  const hasPan = has('pan');
  const hasPassword = has('passward', 'password', 'passwards');
  const hasAmount = has('amou', 'amount', 'fees');
  const hasReceive = has('receive', 'received', 'recd');
  const hasBank = has('bank/ca', 'bank/cash', 'bank');
  const hasRef = has('rference', 'reference');

  return hasPan && (hasPassword || hasAmount || hasReceive) && (hasBank || hasRef || hasReceive);
}

function mergeClassicClients(list: ParsedItClient[]): ParsedItClient[] {
  const byPan = new Map<string, ParsedItClient>();
  for (const c of list) {
    const key = c.pan.toUpperCase();
    const existing = byPan.get(key);
    if (!existing) {
      byPan.set(key, {
        ...c,
        filings: { ...c.filings },
      });
      continue;
    }
    if (c.name && c.name !== c.pan) existing.name = c.name;
    if (c.phone) existing.phone = c.phone;
    if (c.password) existing.password = c.password;
    if (c.referenceNumber) existing.referenceNumber = c.referenceNumber;
    if (c.remark) existing.remark = c.remark;
    if (c.otherMobiles) existing.otherMobiles = c.otherMobiles;
    if (c.nameVariants) existing.nameVariants = c.nameVariants;
    Object.assign(existing.filings, c.filings);
  }
  return [...byPan.values()];
}

export type ClassicItRowParseResult = {
  clients: ParsedItClient[];
  sheetNames: string[];
  years: string[];
};

/**
 * Parse every worksheet that looks like the classic IT row ledger.
 * Sheet name is used as Assessment Year when the sheet has no AY column
 * (e.g. tabs named "2023-24" / "AY 2024-25").
 */
export function parseClassicItRowWorkbook(
  workbook: ExcelJS.Workbook
): ClassicItRowParseResult | null {
  const all: ParsedItClient[] = [];
  const sheetNames: string[] = [];
  const years = new Set<string>();

  for (const sheet of workbook.worksheets) {
    const n = sheet.name.trim().toLowerCase();
    if (
      n === 'all data' ||
      n === 'client summary' ||
      n === 'mobile summary' ||
      n === 'year summary' ||
      n === 'notes' ||
      n.includes('review')
    ) {
      continue;
    }

    const headerRow = findHeaderRow(sheet);
    const headings = headingsAt(sheet, headerRow);
    if (!looksLikeClassicItRowHeaders(headings)) continue;

    const suggestion = suggestColumnMapping('it', headings);
    const parsed = parseItSheetWithMapping(
      workbook,
      sheet.name,
      suggestion.mapping
    );
    if (!parsed.clients.length) continue;

    sheetNames.push(sheet.name);
    const sheetAy = normalizeAy(sheet.name);
    if (sheetAy) years.add(sheetAy);

    for (const c of parsed.clients) {
      for (const ay of Object.keys(c.filings)) years.add(ay);
      all.push(c);
    }
  }

  if (!all.length) return null;

  const clients = mergeClassicClients(all);
  return {
    clients,
    sheetNames,
    years: [...years],
  };
}
