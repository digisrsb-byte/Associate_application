/**
 * Phase 5B — READ-ONLY structural inspection of a selected IT Excel workbook.
 * Never prints cell values, names, PAN, phones, credentials, or formula literals
 * that may embed confidential data.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import ExcelJS from 'exceljs';

const TARGET = String(process.env.PHASE5B_XLSX_PATH || '').trim();
if (!TARGET) {
  console.error('Set PHASE5B_XLSX_PATH to the exact workbook path.');
  process.exit(1);
}

const resolved = path.resolve(TARGET);
if (!fs.existsSync(resolved)) {
  console.error('File not found.');
  process.exit(1);
}
const st = fs.statSync(resolved);
if (!st.isFile()) {
  console.error('Not a file.');
  process.exit(1);
}

/** Redact possible secrets inside formula text; keep structure tokens. */
function redactFormula(f) {
  if (!f || typeof f !== 'string') return null;
  let s = f;
  s = s.replace(/"[^"]*"/g, '"…"');
  s = s.replace(/'[^']*'/g, "'…'");
  // Likely PAN / long alphanumeric literals
  s = s.replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi, '[ID]');
  s = s.replace(/\b\d{10}\b/g, '[NUM]');
  return s.length > 180 ? s.slice(0, 180) + '…' : s;
}

function cellKind(value) {
  if (value == null || value === '') return 'empty';
  if (value instanceof Date) return 'date';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) return 'formula';
    if ('richText' in value) return 'richText';
    if ('text' in value) return 'hyperlinkOrText';
    if ('result' in value) return 'formulaResultObj';
    if (value instanceof Date) return 'date';
  }
  return 'other';
}

function headerTexts(row) {
  const headers = [];
  row.eachCell({ includeEmpty: true }, (cell, col) => {
    const v = cell.value;
    let text = '';
    if (v == null) text = '';
    else if (typeof v === 'string' || typeof v === 'number') text = String(v).trim();
    else if (typeof v === 'object' && v && 'richText' in v) {
      text = (v.richText || []).map((t) => t.text || '').join('').trim();
    } else if (typeof v === 'object' && v && 'text' in v) {
      text = String(v.text || '').trim();
    } else if (typeof v === 'object' && v && 'result' in v) {
      text = v.result == null ? '' : String(v.result).trim();
    } else {
      text = '';
    }
    if (text) headers.push({ col, heading: text });
  });
  return headers;
}

/** Stable hash of a cell's displayable scalar — never emit the raw value. */
function valueFingerprint(value) {
  let norm = '';
  if (value == null || value === '') return null;
  if (value instanceof Date) norm = `D:${value.toISOString().slice(0, 10)}`;
  else if (typeof value === 'number') norm = `N:${value}`;
  else if (typeof value === 'boolean') norm = `B:${value}`;
  else if (typeof value === 'string') norm = `S:${value.trim().toUpperCase()}`;
  else if (typeof value === 'object' && value && 'formula' in value) {
    const r = value.result;
    if (r == null) return null;
    return valueFingerprint(r);
  } else if (typeof value === 'object' && value && 'richText' in value) {
    norm = `S:${(value.richText || []).map((t) => t.text || '').join('').trim().toUpperCase()}`;
  } else return null;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 10);
}

function unwrapForType(value) {
  if (value == null) return { kind: 'empty', sampleType: 'empty' };
  if (typeof value === 'object' && value && ('formula' in value || 'sharedFormula' in value)) {
    const r = value.result;
    return {
      kind: 'formula',
      resultKind: cellKind(r),
      numFmt: null,
    };
  }
  return { kind: cellKind(value) };
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(resolved);

const sheets = [];
for (const sheet of wb.worksheets) {
  const rowCount = sheet.rowCount || 0;
  const colCount = sheet.columnCount || 0;
  const actualRows = [];
  sheet.eachRow({ includeEmpty: false }, (row, n) => actualRows.push(n));
  const nonEmptyRowCount = actualRows.length;

  // Heuristic: header is first non-empty row
  const headerRowNum = actualRows[0] || 1;
  const headers = headerTexts(sheet.getRow(headerRowNum));

  const typeCounts = {
    empty: 0,
    string: 0,
    number: 0,
    date: 0,
    boolean: 0,
    formula: 0,
    richText: 0,
    other: 0,
  };
  const numFmts = new Map();
  const formulaPatterns = new Map();
  const formulaCount = { total: 0 };
  const perCol = new Map(); // col -> { heading, nonEmpty, empty, kinds, uniqueFp, dupEstimate }

  for (const h of headers) {
    perCol.set(h.col, {
      heading: h.heading,
      nonEmpty: 0,
      empty: 0,
      kinds: {},
      fps: new Set(),
      formulaCount: 0,
    });
  }

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === headerRowNum) return;
    const maxCol = Math.max(colCount, headers.length ? headers[headers.length - 1].col : 0);
    for (let c = 1; c <= maxCol; c++) {
      const cell = row.getCell(c);
      const raw = cell.value;
      const kind = cellKind(raw);
      typeCounts[kind] = (typeCounts[kind] || 0) + 1;

      if (cell.numFmt) {
        numFmts.set(cell.numFmt, (numFmts.get(cell.numFmt) || 0) + 1);
      }

      if (kind === 'formula' && typeof raw === 'object' && raw) {
        formulaCount.total += 1;
        const f = redactFormula(raw.formula || raw.sharedFormula || '');
        if (f) formulaPatterns.set(f, (formulaPatterns.get(f) || 0) + 1);
      }

      const colInfo = perCol.get(c);
      if (!colInfo) continue;
      const fp = valueFingerprint(raw);
      if (fp == null) {
        colInfo.empty += 1;
      } else {
        colInfo.nonEmpty += 1;
        colInfo.fps.add(fp);
        colInfo.kinds[kind] = (colInfo.kinds[kind] || 0) + 1;
        if (kind === 'formula') colInfo.formulaCount += 1;
      }
    }
  });

  const columns = [...perCol.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([col, info]) => {
      const unique = info.fps.size;
      const nonEmpty = info.nonEmpty;
      return {
        col,
        heading: info.heading,
        nonEmpty,
        empty: info.empty,
        uniqueValueFingerprints: unique,
        duplicateNonEmptyApprox: Math.max(0, nonEmpty - unique),
        kinds: info.kinds,
        formulaCells: info.formulaCount,
      };
    });

  const merges = [];
  const modelMerges = sheet._merges || sheet.model?.merges || {};
  if (typeof modelMerges === 'object') {
    for (const key of Object.keys(modelMerges)) {
      merges.push(String(key));
    }
  }

  const validations = [];
  // ExcelJS dataValidations
  const dvs = sheet.dataValidations?.model || sheet.dataValidations || {};
  const dvEntries =
    dvs && typeof dvs === 'object'
      ? Object.entries(dvs).filter(([k]) => k !== 'type')
      : [];
  for (const [range, rule] of dvEntries) {
    if (!rule || typeof rule !== 'object') continue;
    validations.push({
      range: String(range),
      type: rule.type || null,
      operator: rule.operator || null,
      allowBlank: rule.allowBlank ?? null,
      formulaeRedacted: Array.isArray(rule.formulae)
        ? rule.formulae.map((x) =>
            typeof x === 'string' ? redactFormula(x) : '[non-string]'
          )
        : null,
      showErrorMessage: !!rule.showErrorMessage,
      showInputMessage: !!rule.showInputMessage,
    });
  }

  // Auto filter / table names
  const tables = [];
  if (sheet.tables && typeof sheet.tables === 'object') {
    for (const [name, t] of Object.entries(sheet.tables)) {
      tables.push({
        name,
        ref: t?.tableRef || t?.ref || null,
      });
    }
  }

  sheets.push({
    name: sheet.name,
    state: sheet.state,
    dimensions: sheet.dimensions ? String(sheet.dimensions) : null,
    rowCountReported: rowCount,
    columnCountReported: colCount,
    nonEmptyRowCount,
    headerRowNum,
    headers: headers.map((h) => h.heading),
    headerColumns: headers,
    columns,
    typeCounts,
    numberFormatsTop: [...numFmts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([fmt, count]) => ({ fmt, count })),
    formula: {
      totalFormulaCells: formulaCount.total,
      distinctRedactedPatterns: formulaPatterns.size,
      topPatterns: [...formulaPatterns.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([pattern, count]) => ({ count, pattern })),
    },
    mergedRanges: merges.slice(0, 100),
    mergedRangeCount: merges.length,
    dataValidations: validations,
    tables,
  });
}

// App expected IT sheets / headers (from excelImport.ts)
const appExpectedSheets = [
  'All Data',
  'Client Summary',
  'Mobile Summary',
  'Year Summary',
  'Review Needed',
];

const allDataHeadersExpected = [
  'Sl No',
  'Assessment Year',
  'Client ID',
  'PAN',
  'Name',
  'Mobile (primary)',
  'Mobile',
  'Other Mobile(s)',
  'Filing Date',
  'Amount Billed',
  'Received',
  'Payment Mode',
  'Payment Date',
];

const report = {
  inspectedAt: new Date().toISOString(),
  file: {
    path: resolved,
    bytes: st.size,
    mtimeIso: st.mtime.toISOString(),
    sha256: crypto
      .createHash('sha256')
      .update(fs.readFileSync(resolved))
      .digest('hex'),
  },
  workbook: {
    sheetCount: wb.worksheets.length,
    sheetNames: wb.worksheets.map((s) => s.name),
  },
  sheets,
  appCompatibilityHints: {
    expectedSheetNames: appExpectedSheets,
    sheetsPresentMatchingExpected: appExpectedSheets.filter((n) =>
      wb.worksheets.some((s) => s.name.trim().toLowerCase() === n.toLowerCase())
    ),
    sheetsUnexpected: wb.worksheets
      .map((s) => s.name)
      .filter(
        (n) =>
          !appExpectedSheets.some((e) => e.toLowerCase() === n.trim().toLowerCase())
      ),
    allDataHeaderHints: allDataHeadersExpected,
  },
  privacy: {
    cellValuesPrinted: false,
    panPhoneNamesPrinted: false,
    formulasRedacted: true,
  },
};

const outDir = path.resolve('docs');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'phase5b-excel-structure-inspect.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log(
  JSON.stringify(
    {
      wrote: 'docs/phase5b-excel-structure-inspect.json',
      path: resolved,
      bytes: st.size,
      sheets: wb.worksheets.map((s) => s.name),
    },
    null,
    2
  )
);
