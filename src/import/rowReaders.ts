/**
 * Row-level helpers shared by the IT and GST sheet parsers.
 */
import type ExcelJS from 'exceljs';
import { readAmountCell, unwrapAmountSource } from './amounts.ts';
import { bump, type ImportAudit } from './reconcile.ts';

/** "Total", "Grand Total", "Sub-total", "Totals:" — a sheet's own control row. */
export function looksLikeTotalsLabel(text: string): boolean {
  return /^(grand\s*|sub[\s-]*|net\s*)?totals?\s*[:.\-]?$/i.test(text.trim());
}

/**
 * Stable placeholder PAN for rows without a usable PAN. Derived from the name
 * (or the bad PAN text) only, so re-importing the same file yields the same id
 * and rows of the same client stay together. Format passes the PAN structure
 * check (5th char of the first block = 'P' entity type).
 */
export function makePlaceholderPan(seed: string): string {
  const letters = seed.toUpperCase().replace(/[^A-Z]/g, '') || 'CLIENT';
  const head =
    (letters[0] || 'X') + (letters[1] || 'X') + (letters[2] || 'X') + 'P' + (letters[3] || 'X');
  // FNV-1a over the whole seed → 4 digits + check letter.
  let h = 0x811c9dc5;
  const s = seed.toUpperCase().trim();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const digits = String(h % 10000).padStart(4, '0');
  const last = String.fromCharCode(65 + (Math.floor(h / 10000) % 26));
  return `${head}${digits}${last}`;
}

/**
 * Compare a sheet's own "Total" row with the sum of the rows that follow the
 * same columns. A difference means rows were hidden, mis-typed or the total is
 * stale — either way the user is told before anything is imported.
 */
export function checkControlTotals(audit: ImportAudit, fields: string[]): void {
  for (const ctrl of audit.controlTotals) {
    for (const f of fields) {
      const stated = ctrl.amounts[f];
      if (stated == null) continue;
      let sum = 0;
      for (const r of audit.rows) {
        if (r.sheet !== ctrl.sheet) continue;
        sum += r.amounts[f] ?? 0;
      }
      const diff = Math.round((stated - sum) * 100) / 100;
      if (Math.abs(diff) > 0.005) {
        bump(audit, 'control_total_mismatch', Math.abs(diff));
        audit.issues.push({
          level: 'error',
          code: 'control_total_mismatch',
          sheet: ctrl.sheet,
          row: ctrl.row,
          message: `The sheet’s own Total row says ${f} = ${stated.toFixed(2)}, but the rows add up to ${sum.toFixed(2)} (difference ${diff.toFixed(2)}).`,
          amount: Math.abs(diff),
        });
      }
    }
  }
}

export type MoneyRead = {
  /** Parsed amount, or null when the cell is blank or invalid. */
  value: number | null;
  blank: boolean;
  invalid: boolean;
};

/**
 * Read one money cell. Invalid cells are recorded as an audit issue (sheet,
 * row, column heading, offending text) and counted; they are returned as
 * `null` — never as 0.
 */
export function readMoneyCell(
  sheet: ExcelJS.Worksheet,
  row: ExcelJS.Row,
  rowNumber: number,
  col: number | null,
  heading: string,
  audit: ImportAudit,
  opts?: { countInvalid?: boolean }
): MoneyRead {
  if (!col) return { value: null, blank: true, invalid: false };
  const cell = readAmountCell(unwrapAmountSource(row.getCell(col).value));
  if (cell.kind === 'value') return { value: cell.value, blank: false, invalid: false };
  if (cell.kind === 'blank') return { value: null, blank: true, invalid: false };
  const count = opts?.countInvalid !== false;
  audit.issues.push({
    level: count ? 'error' : 'warn',
    code: 'invalid_amount',
    sheet: sheet.name,
    row: rowNumber,
    column: heading,
    raw: cell.raw,
    message: `“${cell.raw}” in column “${heading}” is not a valid amount (${cell.reason}).`,
  });
  if (count) bump(audit, 'invalid_amount');
  return { value: null, blank: true, invalid: true };
}
