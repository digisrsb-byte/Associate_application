/**
 * Strict period parsing for imports (browser + Node).
 *
 * Unlike the lenient helpers elsewhere, these return `null` for anything they
 * cannot identify with certainty, so the caller can reject / surface the row
 * instead of silently filing the money under a guessed period.
 */

export type PeriodParse =
  | { ok: true; value: string; viaDate?: boolean; dayNotFirst?: boolean }
  | { ok: false; reason: string };

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const MONTH_LOOKUP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function monthLabel(mIdx: number, year: number): string {
  return `${MONTH_ABBR[mIdx]} ${year}`;
}

function fullYear(y: string): number {
  const n = Number.parseInt(y, 10);
  return y.length <= 2 ? 2000 + n : n;
}

function serialToDate(n: number): Date | null {
  if (!(n > 20000 && n < 80000)) return null;
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Canonical GST month label `Mon YYYY` (e.g. "Apr 2024") from any of:
 * `April 2024`, `Apr-24`, `Apr'24`, `APR 2024`, `April, 2024`, `2024-04`,
 * `04/2024`, `4-2024`, an Excel date cell, or an Excel date serial.
 */
export function parseGstMonth(raw: unknown): PeriodParse {
  if (raw == null || raw === '') return { ok: false, reason: 'month is blank' };

  const fromDate = (d: Date): PeriodParse => {
    if (Number.isNaN(d.getTime())) return { ok: false, reason: 'invalid date' };
    return {
      ok: true,
      value: monthLabel(d.getUTCMonth(), d.getUTCFullYear()),
      viaDate: true,
      dayNotFirst: d.getUTCDate() !== 1,
    };
  };
  if (raw instanceof Date) return fromDate(raw);
  if (typeof raw === 'number') {
    const d = serialToDate(raw);
    return d ? fromDate(d) : { ok: false, reason: 'number is not a month' };
  }
  if (typeof raw !== 'string') return { ok: false, reason: 'not a month label' };

  const s = raw.trim();
  if (!s) return { ok: false, reason: 'month is blank' };
  // Bound adversarial length before any pattern work.
  if (s.length > 64) return { ok: false, reason: 'not a recognisable month' };

  let m = s.match(/^(\d{4})\s*[-/.]\s*(\d{1,2})$/);
  if (m) {
    const mi = Number.parseInt(m[2], 10) - 1;
    if (mi >= 0 && mi <= 11) return { ok: true, value: monthLabel(mi, Number.parseInt(m[1], 10)) };
  }
  m = s.match(/^(\d{1,2})\s*[-/.]\s*(\d{4})$/);
  if (m) {
    const mi = Number.parseInt(m[1], 10) - 1;
    if (mi >= 0 && mi <= 11) return { ok: true, value: monthLabel(mi, Number.parseInt(m[2], 10)) };
  }
  // Month name + year: prefer glued form, then single-separator forms (linear).
  m = s.match(/^([A-Za-z]{3,9})(\d{4})$/) ?? s.match(/^([A-Za-z]{3,9})(\d{2})$/);
  if (!m) {
    m =
      s.match(/^([A-Za-z]{3,9})[\s\-,'’./]+(\d{4})$/) ??
      s.match(/^([A-Za-z]{3,9})[\s\-,'’./]+(\d{2})$/);
  }
  if (m) {
    const mi = MONTH_LOOKUP[m[1].toLowerCase()];
    if (mi !== undefined) return { ok: true, value: monthLabel(mi, fullYear(m[2])) };
  }
  // ISO date / datetime text (2024-04-01, 2024-04-01T00:00:00Z).
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].{0,32})?$/);
  if (m) {
    const mi = Number.parseInt(m[2], 10) - 1;
    if (mi >= 0 && mi <= 11) {
      return {
        ok: true,
        value: monthLabel(mi, Number.parseInt(m[1], 10)),
        viaDate: true,
        dayNotFirst: m[3] !== '01',
      };
    }
  }
  return { ok: false, reason: 'not a recognisable month' };
}

/**
 * Canonical assessment year `AY YYYY-YY`.
 *
 * Accepted: `AY 2020-21`, `A.Y. 2020-21`, `A.Y 2020-21`, `AY2020-21`,
 * `AY-2020-21`, `Assessment Year 2020-21`, `2020-21`, `2020-2021`, `2020–21`,
 * `20-21`, `AY 20-21`, `AY 2020-2021`. The two years must be consecutive.
 *
 * NOT accepted (ambiguous, so reported instead of guessed): `FY ...` labels
 * (a financial year is one year earlier than its assessment year), Excel dates
 * and bare numbers.
 */
export function parseAssessmentYear(raw: unknown): PeriodParse {
  if (raw == null || raw === '') return { ok: false, reason: 'year is blank' };
  if (raw instanceof Date) {
    return { ok: false, reason: 'a date was found where an assessment year was expected' };
  }
  if (typeof raw === 'number') {
    return { ok: false, reason: 'a bare number is not an assessment year' };
  }
  if (typeof raw !== 'string') return { ok: false, reason: 'not a year label' };
  const s = raw.trim();
  if (!s) return { ok: false, reason: 'year is blank' };
  if (s.length > 64) return { ok: false, reason: 'not a recognisable assessment year' };

  if (/^f\.?\s*y\.?(?![a-z])/i.test(s) || /^financial\s+year/i.test(s)) {
    return {
      ok: false,
      reason:
        'financial-year (FY) label — an assessment year is one year after the financial year, so it is not converted automatically',
    };
  }

  // Strip optional AY / Assessment Year prefix without nested optional groups.
  let body = s;
  const ayPrefix = body.match(/^(a\.?\s*y\.?)\s*[:\-]?\s*/i);
  if (ayPrefix) {
    body = body.slice(ayPrefix[0].length);
  } else if (/^assessment\s+year\s*[:\-]?\s*/i.test(body)) {
    body = body.replace(/^assessment\s+year\s*[:\-]?\s*/i, '');
  }

  const m = body.match(/^(\d{4}|\d{2})\s*[-–—/]\s*(\d{4}|\d{2})$/);
  if (!m) return { ok: false, reason: 'not a recognisable assessment year' };

  const start = fullYear(m[1]);
  const end = m[2].length === 2 ? Math.floor(start / 100) * 100 + Number.parseInt(m[2], 10) : Number.parseInt(m[2], 10);
  const endAdj = m[2].length === 2 && end < start ? end + 100 : end;
  if (endAdj !== start + 1) {
    return { ok: false, reason: 'the two years are not consecutive' };
  }
  return { ok: true, value: `AY ${start}-${String(endAdj).slice(-2)}` };
}

/** Canonical GST month key ("Apr 2024"); an unrecognised label is returned trimmed. */
export function canonicalGstMonthKey(label: string): string {
  const p = parseGstMonth(label);
  return p.ok ? p.value : String(label ?? '').trim();
}

/**
 * The saved filing for a month under ANY spelling ("Apr 2024", "April 2024", "Apr-24" ...).
 * The canonical key wins when a record holds more than one spelling.
 */
export function findFilingByMonth<T>(
  filings: Record<string, T> | undefined,
  month: string
): T | undefined {
  if (!filings) return undefined;
  const key = canonicalGstMonthKey(month);
  if (filings[key] !== undefined) return filings[key];
  for (const k of Object.keys(filings)) {
    if (canonicalGstMonthKey(k) === key) return filings[k];
  }
  return undefined;
}

/**
 * Months saved under more than one spelling in the same record. Such a record holds two
 * separate financial entries for one month; they are reported, never merged automatically.
 */
export function gstMonthAliasGroups(
  filings: Record<string, unknown> | undefined
): Array<{ month: string; keys: string[] }> {
  const byMonth = new Map<string, string[]>();
  for (const k of Object.keys(filings ?? {})) {
    const c = canonicalGstMonthKey(k);
    const list = byMonth.get(c);
    if (list) list.push(k);
    else byMonth.set(c, [k]);
  }
  return [...byMonth.entries()]
    .filter(([, keys]) => keys.length > 1)
    .map(([month, keys]) => ({ month, keys }));
}

/** `AY 2020-21` or a bare `2020-21`, nothing else (used for sheet names). */
export function parseAssessmentYearFromSheetName(name: string): string | null {
  const p = parseAssessmentYear(name);
  return p.ok ? p.value : null;
}
