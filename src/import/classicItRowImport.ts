/**
 * Classic IT ledger row format (user Excel headers):
 * Sl n | Name | Pan | Passwards | Filing da | Mob No | Amou | Receive |
 * Balanc | Bank/Ca | Date | % | Rference | Company Name
 */
import type ExcelJS from 'exceljs';
import { suggestColumnMapping } from './columnMapping.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import {
  parseItSheetsWithMapping,
  type ItParseResult,
  type ItSheetPlan,
  type ParsedItClient,
} from './itMappedParse.ts';
import type { ImportResolution } from './reconcile.ts';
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

export type ClassicItRowParseResult = {
  clients: ParsedItClient[];
  sheetNames: string[];
  years: string[];
  /** Full parse result including the audit (row-level source figures). */
  result: ItParseResult;
};

/**
 * Parse every worksheet that looks like the classic IT row ledger.
 * Sheet name is used as Assessment Year when the sheet has no AY column
 * (e.g. tabs named "2023-24" / "AY 2024-25").
 */
export function parseClassicItRowWorkbook(
  workbook: ExcelJS.Workbook,
  resolution?: ImportResolution
): ClassicItRowParseResult | null {
  const plans: ItSheetPlan[] = [];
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

    plans.push({
      sheetName: sheet.name,
      mapping: suggestColumnMapping('it', headings).mapping,
    });
    sheetNames.push(sheet.name);
    const sheetAy = normalizeAy(sheet.name);
    if (sheetAy) years.add(sheetAy);
  }
  if (!plans.length) return null;

  // One pass over every classic tab: repeated client+year rows (also across
  // tabs) are detected together instead of one tab silently overwriting another.
  const parsed = parseItSheetsWithMapping(workbook, plans, undefined, resolution);
  if (!parsed.clients.length) return null;
  for (const c of parsed.clients) for (const ay of Object.keys(c.filings)) years.add(ay);

  return {
    clients: parsed.clients,
    sheetNames,
    years: [...years],
    result: parsed,
  };
}