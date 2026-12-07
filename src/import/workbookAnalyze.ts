/**
 * Whole-workbook analysis for imports: every tab is classified, none is
 * silently skipped, and the caller parses the SELECTED tabs together so that
 * repeated rows across tabs are caught.
 */
import type ExcelJS from 'exceljs';
import { cellText } from './excelCells.ts';
import {
  suggestColumnMapping,
  type ColumnMapping,
} from './columnMapping.ts';
import type { ImportDomain } from './fieldCatalog.ts';
import { findHeaderRow, headingsAt } from './workbookInspect.ts';
import {
  isWideCandidateSheetName,
  sheetLooksWideYear,
  collectItWideSheet,
} from './parseWideYearSheet.ts';
import {
  collectItMappedSheet,
  finalizeIt,
  newItCollector,
  type ItParseResult,
} from './itMappedParse.ts';
import {
  parseGstSheetsWithMapping,
  type GstParseResult,
} from './gstMappedParse.ts';
import type { ImportResolution, SheetSummary } from './reconcile.ts';

export type SheetKind = 'mapped' | 'wide' | 'ignored';

export type SheetAnalysis = {
  name: string;
  kind: SheetKind;
  /** Why the sheet is ignored by default (shown to the user). */
  reason?: string;
  dataRowCount: number;
  headerRow: number;
  headings: string[];
  /** Suggested mapping for `mapped` sheets (and for ignored ones, in case the user opts in). */
  mapping: ColumnMapping;
  unmappedHeadings: string[];
  missingRequired: string[];
  /** Assessment-year columns of a `wide` sheet. */
  yearColumns?: string[];
  /** Imported by default. */
  selected: boolean;
  /** Set when the tab holds the other module's data (IT tab in a GST upload or the reverse). */
  otherDomain?: ImportDomain;
};

export type SheetSelection = {
  name: string;
  /** Overrides the suggested mapping (mapped sheets only). */
  mapping?: ColumnMapping;
};

function isDerivedSheetName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n.includes('summary') || n === 'notes' || n.includes('note') || n.includes('review');
}

function countDataRows(sheet: ExcelJS.Worksheet, headerRow: number): number {
  let n = 0;
  sheet.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= headerRow) return;
    let has = false;
    row.eachCell({ includeEmpty: false }, (c) => {
      if (cellText(c.value)) has = true;
    });
    if (has) n++;
  });
  return n;
}

function dataBearing(domain: ImportDomain, mapping: ColumnMapping): boolean {
  if (domain === 'it') {
    return (
      Boolean(mapping.pan || mapping.name) &&
      Boolean(mapping.fees || mapping.received || mapping.assessmentYear)
    );
  }
  return (
    Boolean(mapping.userId || mapping.companyName) &&
    Boolean(mapping.month) &&
    Boolean(mapping.fees || mapping.total || mapping.interest || mapping.tax || mapping.totalReceived)
  );
}

/**
 * The tab belongs to the OTHER module: an IT upload that holds a GST tab (User ID + Month + amounts), or
 * a GST upload that holds an IT tab (PAN + year/amounts). Such a tab is left out and the reason says why,
 * instead of being forced into the wrong module or reported as "unrecognised".
 */
function otherDomainOf(domain: ImportDomain, headings: string[], own: ColumnMapping): ImportDomain | null {
  if (domain === 'it') {
    const g = suggestColumnMapping('gst', headings).mapping;
    const gstLike =
      Boolean(g.userId) &&
      Boolean(g.month) &&
      Boolean(g.fees || g.total || g.interest || g.tax || g.totalReceived);
    return gstLike && !own.pan ? 'gst' : null;
  }
  const i = suggestColumnMapping('it', headings).mapping;
  const itLike = Boolean(i.pan) && Boolean(i.assessmentYear || i.fees || i.received);
  return itLike && !own.userId ? 'it' : null;
}

const DOMAIN_LABEL: Record<ImportDomain, string> = { it: 'IT (PAN + assessment year)', gst: 'GST (User ID + month)' };

export function analyzeWorkbook(
  domain: ImportDomain,
  workbook: ExcelJS.Workbook
): SheetAnalysis[] {
  const out: SheetAnalysis[] = [];
  for (const sheet of workbook.worksheets) {
    const headerRow = findHeaderRow(sheet);
    const headings = headingsAt(sheet, headerRow);
    const dataRowCount = countDataRows(sheet, headerRow);
    const suggestion = suggestColumnMapping(domain, headings);
    const base = {
      name: sheet.name,
      dataRowCount,
      headerRow,
      headings,
      mapping: suggestion.mapping,
      unmappedHeadings: suggestion.unmappedHeadings,
      missingRequired: suggestion.missingRequired,
    };
    if (dataRowCount === 0 || headings.length < 2) {
      out.push({ ...base, kind: 'ignored', reason: 'No data rows.', selected: false });
      continue;
    }
    if (isDerivedSheetName(sheet.name)) {
      out.push({
        ...base,
        kind: 'ignored',
        reason:
          'Summary / notes tab — it repeats figures from the data tabs, so importing it would count them twice.',
        selected: false,
      });
      continue;
    }
    const other = otherDomainOf(domain, headings, suggestion.mapping);
    if (other) {
      out.push({
        ...base,
        kind: 'ignored',
        otherDomain: other,
        reason: `This tab holds ${DOMAIN_LABEL[other]} data, so it is left out of the ${domain === 'it' ? 'IT' : 'GST'} import. Upload the workbook in the ${other === 'it' ? 'IT' : 'GST'} import to read it.`,
        selected: false,
      });
      continue;
    }
    if (domain === 'it' && isWideCandidateSheetName(sheet.name) && sheetLooksWideYear(headings)) {
      const years = headings.filter((h) => /\d/.test(h));
      out.push({ ...base, kind: 'wide', yearColumns: years, selected: true });
      continue;
    }
    if (dataBearing(domain, suggestion.mapping)) {
      out.push({ ...base, kind: 'mapped', selected: true });
      continue;
    }
    out.push({
      ...base,
      kind: 'ignored',
      reason:
        'No recognisable client / amount columns. Map the columns manually if this tab should be imported.',
      selected: false,
    });
  }
  return out;
}

function ignoredSummary(a: SheetAnalysis): SheetSummary {
  return {
    name: a.name,
    role: 'ignored',
    reason: a.reason,
    rowsRead: a.dataRowCount,
    rowsImported: 0,
    rowsRejected: 0,
    rowsSkippedEmpty: 0,
  };
}

function resolveSelections(
  analysis: SheetAnalysis[],
  selections: SheetSelection[] | undefined
): Array<{ a: SheetAnalysis; mapping: ColumnMapping }> {
  const chosen = selections?.length
    ? selections
    : analysis.filter((s) => s.selected).map((s) => ({ name: s.name }) as SheetSelection);
  const out: Array<{ a: SheetAnalysis; mapping: ColumnMapping }> = [];
  for (const sel of chosen) {
    const a = analysis.find((x) => x.name.toLowerCase() === sel.name.trim().toLowerCase());
    if (!a) continue;
    out.push({ a, mapping: sel.mapping ?? a.mapping });
  }
  return out;
}

/** Parse the selected IT tabs together (wide and column-per-field layouts mixed freely). */
export function parseItSelection(
  workbook: ExcelJS.Workbook,
  analysis: SheetAnalysis[],
  selections: SheetSelection[] | undefined,
  customHeadings?: string[],
  resolution: ImportResolution = {}
): ItParseResult {
  const c = newItCollector(resolution, customHeadings);
  const chosen = resolveSelections(analysis, selections);
  const used = new Set<string>();
  for (const { a, mapping } of chosen) {
    used.add(a.name);
    const wide = a.kind === 'wide' || (a.kind === 'ignored' && sheetLooksWideYear(a.headings) && !selections?.find((s) => s.name === a.name)?.mapping);
    if (wide) collectItWideSheet(workbook, c, a.name);
    else collectItMappedSheet(workbook, c, { sheetName: a.name, mapping });
  }
  for (const a of analysis) {
    if (!used.has(a.name)) {
      c.audit.sheets.push(ignoredSummary({ ...a, reason: a.reason ?? 'Not selected.' }));
    }
  }
  return finalizeIt(c);
}

export function parseGstSelection(
  workbook: ExcelJS.Workbook,
  analysis: SheetAnalysis[],
  selections: SheetSelection[] | undefined,
  customHeadings?: string[],
  resolution: ImportResolution = {}
): GstParseResult {
  const chosen = resolveSelections(analysis, selections);
  const parsed = parseGstSheetsWithMapping(
    workbook,
    chosen.map(({ a, mapping }) => ({ sheetName: a.name, mapping })),
    customHeadings,
    resolution
  );
  const used = new Set(chosen.map((x) => x.a.name));
  for (const a of analysis) {
    if (!used.has(a.name)) {
      parsed.audit.sheets.push(ignoredSummary({ ...a, reason: a.reason ?? 'Not selected.' }));
    }
  }
  return parsed;
}
