/**
 * Strict money-cell reader for the import pipeline (browser + Node).
 *
 * The legacy `parseAmount` in excelCells.ts turns anything it cannot read into
 * 0, which silently loses money. This reader never does that: every cell is
 * classified as
 *   - blank    (nothing to import; the existing saved value is kept on update)
 *   - value    (a non-negative amount with paise preserved)
 *   - invalid  (something is there but it is not a trustworthy amount)
 * and the caller must surface `invalid` cells to the user.
 *
 * Never logs or returns anything beyond the raw text of the offending cell.
 */
import type ExcelJS from 'exceljs';
import { unwrapCell } from './excelCells.ts';

export type AmountCell =
  | { kind: 'blank' }
  | { kind: 'value'; value: number }
  | { kind: 'invalid'; raw: string; reason: string };

/** Marker for a formula cell that has no cached result. */
export const UNCACHED_FORMULA = Symbol('uncached-formula');

/**
 * Like `unwrapCell`, but a formula with no cached result is reported as
 * UNCACHED_FORMULA instead of an empty string (which would look like a blank
 * cell and silently import as nothing). Error values (#N/A, #REF!, ...) are
 * returned as `{ error }`.
 */
export function unwrapAmountSource(value: ExcelJS.CellValue): unknown {
  if (value != null && typeof value === 'object' && !(value instanceof Date)) {
    const v = value as {
      formula?: unknown;
      sharedFormula?: unknown;
      result?: unknown;
      error?: unknown;
    };
    if (typeof v.error === 'string') return { error: v.error };
    if (v.formula !== undefined || v.sharedFormula !== undefined) {
      if (v.result === undefined || v.result === null) return UNCACHED_FORMULA;
      if (
        typeof v.result === 'object' &&
        v.result !== null &&
        typeof (v.result as { error?: unknown }).error === 'string'
      ) {
        return { error: (v.result as { error: string }).error };
      }
    }
  }
  return unwrapCell(value);
}

/** Text that means "no amount here" (kept blank, never turned into 0). */
const NO_AMOUNT = new Set(['-', '--', '---', '–', '—', 'na', 'n/a', 'nil', 'n.a.', 'n.a']);

export function roundPaise(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function describe(raw: unknown): string {
  if (typeof raw === 'string') return raw.length > 40 ? `${raw.slice(0, 40)}…` : raw;
  if (raw instanceof Date) return 'a date';
  if (raw && typeof raw === 'object') return 'a non-numeric value';
  return String(raw);
}

/**
 * Classify one raw cell value (already unwrapped through unwrapAmountSource).
 *
 * Accepted text forms: `1500`, `1,50,000`, `100,000.50`, `₹50,000`,
 * `Rs. 1,00,000`, `Rs 1,00,000/-`, `INR 1,00,000`, `1,00,000/-`,
 * `1,00,000 only`. Everything else that is not an obvious "no amount"
 * placeholder is `invalid` — including negatives, `1.00.000`, `1.5L`,
 * dates, error values and formulas with no calculated result.
 */
export function readAmountCell(raw: unknown): AmountCell {
  if (raw === UNCACHED_FORMULA) {
    return {
      kind: 'invalid',
      raw: '(formula)',
      reason:
        'formula has no calculated value — open the file in Excel, recalculate and save it again',
    };
  }
  if (raw == null) return { kind: 'blank' };
  if (typeof raw === 'object' && !(raw instanceof Date)) {
    const e = (raw as { error?: unknown }).error;
    if (typeof e === 'string') {
      return { kind: 'invalid', raw: e, reason: 'Excel error value' };
    }
    return { kind: 'invalid', raw: describe(raw), reason: 'not a number' };
  }
  if (raw instanceof Date) {
    return { kind: 'invalid', raw: 'a date', reason: 'date found in an amount column' };
  }
  if (typeof raw === 'boolean') {
    return { kind: 'invalid', raw: String(raw), reason: 'not a number' };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { kind: 'invalid', raw: String(raw), reason: 'not a finite number' };
    }
    if (raw < 0) {
      return { kind: 'invalid', raw: String(raw), reason: 'negative amount' };
    }
    return { kind: 'value', value: roundPaise(raw) };
  }

  let s = String(raw).trim();
  if (!s) return { kind: 'blank' };
  if (NO_AMOUNT.has(s.toLowerCase())) return { kind: 'blank' };
  const original = s;

  // Currency decoration.
  s = s
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
    .replace(/\s*(?:\/-|-\/|\/=)\s*$/i, '')
    .replace(/\s*only\s*$/i, '')
    .replace(/\s*(?:₹|rs\.?)\s*$/i, '')
    .trim();
  if (!s) return { kind: 'invalid', raw: original, reason: 'no digits' };

  if (/^\(.*\)$/.test(s) || /^[-−–]/.test(s)) {
    return { kind: 'invalid', raw: original, reason: 'negative amount' };
  }

  // Digit grouping: Indian (1,00,000) or western (100,000) only. Odd groupings
  // such as 12,34 or 5,0,000 could be a decimal comma or a typo, so they are
  // reported instead of guessed.
  if (
    /^\d+(\.\d+)?$/.test(s) ||
    /^\.\d+$/.test(s) ||
    /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ||
    /^\d{1,2}(,\d{2})+,\d{3}(\.\d+)?$/.test(s)
  ) {
    const n = Number(s.replace(/,/g, ''));
    if (Number.isFinite(n)) return { kind: 'value', value: roundPaise(n) };
  }

  if (/^\d+(\.\d+){2,}$/.test(s)) {
    return {
      kind: 'invalid',
      raw: original,
      reason: 'ambiguous separators (more than one decimal point)',
    };
  }
  return { kind: 'invalid', raw: original, reason: 'not a recognisable amount' };
}

export function amountOf(cell: AmountCell): number {
  return cell.kind === 'value' ? cell.value : 0;
}

export function formatInr(n: number): string {
  const neg = n < 0;
  const abs = Math.abs(n);
  const fixed = abs.toFixed(2);
  const [intPart, frac] = fixed.split('.');
  let head = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    head = `${rest},${last3}`;
  }
  return `${neg ? '-' : ''}₹${head}${frac === '00' ? '' : `.${frac}`}`;
}
