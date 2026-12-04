/**
 * Phase 5C — READ-ONLY verify Excel source + investigate missing All Data fields.
 * Never prints names, PAN, phones, credentials, or financial cell values.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import ExcelJS from 'exceljs';

const SELECTED =
  'C:\\Users\\SRSB HR SOLUTIONS\\Downloads\\Filing_Master_Report_2019-2026 - Copy.xlsx';
const OTHER =
  'C:\\Users\\SRSB HR SOLUTIONS\\OneDrive\\Desktop\\xl\\Filing_Master_Report_2019-2026 - Copy.xlsx';
const PHASE5B_JSON = path.resolve('docs/phase5b-excel-structure-inspect.json');

function fileMeta(p) {
  if (!fs.existsSync(p)) return { path: p, exists: false };
  const st = fs.statSync(p);
  const buf = fs.readFileSync(p);
  return {
    path: path.resolve(p),
    exists: true,
    bytes: st.size,
    mtimeIso: st.mtime.toISOString(),
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim();
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text || '').join('').trim();
    if (v.text != null) return String(v.text).trim();
    if (v.result != null) return String(v.result).trim();
  }
  return '';
}

function cellKind(v) {
  if (v == null || v === '') return 'empty';
  if (v instanceof Date) return 'date';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'string') return v.trim() === '' ? 'empty' : 'string';
  if (typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)) {
    return v.result != null && v.result !== ''
      ? 'formula+result'
      : 'formula-no-result';
  }
  return 'other';
}

function fpScalar(v) {
  let norm = '';
  if (v == null || v === '') return null;
  if (v instanceof Date) norm = `D:${v.toISOString().slice(0, 10)}`;
  else if (typeof v === 'number') norm = `N:${v}`;
  else if (typeof v === 'string') norm = `S:${v.trim().toUpperCase()}`;
  else if (typeof v === 'object' && 'formula' in v) {
    if (v.result == null || v.result === '') return null;
    return fpScalar(v.result);
  } else if (typeof v === 'object' && v.richText) {
    norm = `S:${v.richText.map((t) => t.text || '').join('').trim().toUpperCase()}`;
  } else return null;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 12);
}

function redactFormula(f) {
  if (!f || typeof f !== 'string') return null;
  let s = f;
  s = s.replace(/"[^"]*"/g, '"…"');
  s = s.replace(/'[^']*'([^!]*)!/g, "'…'!$1!"); // sheet refs keep structure poorly — simplify:
  s = s.replace(/'[^']*'/g, "'…'");
  s = s.replace(/\[[^\]]+\]/g, '[EXT]');
  s = s.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[ID]');
  // Normalize row numbers in patterns for aggregation
  const pattern = s.replace(/\$?[A-Z]{1,3}\$?\d+/gi, (m) =>
    m.replace(/\d+/g, 'N')
  );
  return { rawRedacted: s.length > 160 ? s.slice(0, 160) + '…' : s, pattern };
}

function findHeaderRow(sheet, maxScan = 12) {
  for (let r = 1; r <= Math.min(maxScan, sheet.rowCount || maxScan); r++) {
    let texts = 0;
    sheet.getRow(r).eachCell({ includeEmpty: false }, (c) => {
      if (cellText(c.value)) texts++;
    });
    if (texts >= 3) return r;
  }
  return 1;
}

function headersAt(sheet, headerRow) {
  const headers = [];
  sheet.getRow(headerRow).eachCell({ includeEmpty: false }, (c, col) => {
    const t = cellText(c.value);
    if (t) headers.push({ col, heading: t });
  });
  return headers;
}

function colByHeading(headers, ...names) {
  // Prefer caller name order (do not match earlier columns like bare "PAN"
  // before "Client ID").
  for (const name of names) {
    const want = name.toLowerCase();
    const hit = headers.find((h) => h.heading.toLowerCase() === want);
    if (hit) return hit.col;
  }
  return null;
}

async function loadWorkbook(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  return wb;
}

function sheetSkeleton(wb) {
  return wb.worksheets.map((s) => {
    const hr = findHeaderRow(s);
    const headers = headersAt(s, hr).map((h) => h.heading);
    let nonEmpty = 0;
    s.eachRow({ includeEmpty: false }, () => {
      nonEmpty++;
    });
    return {
      name: s.name,
      nonEmptyRows: nonEmpty,
      headerRow: hr,
      headers,
    };
  });
}

function analyzeSelected(wb) {
  const notes = {
    externalLinkHints: [],
    formulaSheetRefs: {},
    brokenRefHints: 0,
    formulaPatterns: {},
  };

  function trackFormula(f) {
    if (!f) return;
    const red = redactFormula(f);
    if (!red) return;
    notes.formulaPatterns[red.pattern] =
      (notes.formulaPatterns[red.pattern] || 0) + 1;
    // External workbook: [path] or http
    if (/\[[^\]]+\]/.test(f) || /https?:/i.test(f)) {
      notes.externalLinkHints.push(red.rawRedacted);
    }
    if (/#REF!/i.test(f)) notes.brokenRefHints += 1;
    // Cross-sheet refs Sheet!A1 or 'Sheet'!A1
    const sheetRef = f.match(/(?:'([^']+)'|([A-Za-z0-9 _]+))!/g);
    if (sheetRef) {
      for (const m of sheetRef) {
        const name = m.replace(/!$/, '').replace(/^'|'$/g, '');
        notes.formulaSheetRefs[name] = (notes.formulaSheetRefs[name] || 0) + 1;
      }
    }
  }

  // Scan formulas across all sheets (structure only)
  for (const sheet of wb.worksheets) {
    sheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const v = cell.value;
        if (v && typeof v === 'object' && (v.formula || v.sharedFormula)) {
          trackFormula(String(v.formula || v.sharedFormula));
        }
      });
    });
  }

  // Dedupe external hints
  notes.externalLinkHints = [...new Set(notes.externalLinkHints)].slice(0, 20);
  notes.topFormulaPatterns = Object.entries(notes.formulaPatterns)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([pattern, count]) => ({ count, pattern }));
  delete notes.formulaPatterns;

  const allData = wb.getWorksheet('All Data');
  const clientSummary = wb.getWorksheet('Client Summary');
  const mobileSummary = wb.getWorksheet('Mobile Summary');
  const yearSummary = wb.getWorksheet('Year Summary');
  const reviewNeeded = wb.getWorksheet('Review Needed');
  const notesSheet = wb.getWorksheet('Notes');

  const adHr = findHeaderRow(allData);
  const adHeaders = headersAt(allData, adHr);
  const csHr = findHeaderRow(clientSummary);
  const csHeaders = headersAt(clientSummary, csHr);

  const adClientCol = colByHeading(adHeaders, 'Client ID', 'Client ID (PAN)', 'PAN');
  const adAyCol = colByHeading(adHeaders, 'Assessment Year');
  const adNameCol = colByHeading(adHeaders, 'Name');
  const adPanCol = colByHeading(adHeaders, 'PAN');
  const adFeesCol = colByHeading(adHeaders, 'Amount Billed');
  const adRecvCol = colByHeading(adHeaders, 'Received');
  const adBalCol = colByHeading(adHeaders, 'Outstanding');
  const adFileCol = colByHeading(adHeaders, 'Filing Date');
  const adPayModeCol = colByHeading(adHeaders, 'Payment Mode');
  const adPayDateCol = colByHeading(adHeaders, 'Payment Date');
  const adMobileCol = colByHeading(adHeaders, 'Mobile (primary)', 'Mobile');

  const csIdCol = colByHeading(csHeaders, 'Client ID (PAN)', 'Client ID', 'PAN');
  const csNameCol = colByHeading(csHeaders, 'Client Name (latest)', 'Name');

  const adClientIds = new Set();
  const adPairs = new Set();
  let adRows = 0;
  const adColStats = {};
  const trackCols = {
    clientId: adClientCol,
    ay: adAyCol,
    name: adNameCol,
    pan: adPanCol,
    mobile: adMobileCol,
    filingDate: adFileCol,
    fees: adFeesCol,
    received: adRecvCol,
    outstanding: adBalCol,
    paymentMode: adPayModeCol,
    paymentDate: adPayDateCol,
  };
  for (const k of Object.keys(trackCols)) {
    adColStats[k] = {
      empty: 0,
      stored: 0,
      formulaCached: 0,
      formulaUncached: 0,
      date: 0,
      number: 0,
      string: 0,
    };
  }

  allData.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= adHr) return;
    adRows++;
    for (const [key, col] of Object.entries(trackCols)) {
      if (!col) continue;
      const k = cellKind(row.getCell(col).value);
      const st = adColStats[key];
      if (k === 'empty') st.empty++;
      else if (k === 'formula-no-result') st.formulaUncached++;
      else if (k === 'formula+result') st.formulaCached++;
      else if (k === 'date') {
        st.date++;
        st.stored++;
      } else if (k === 'number') {
        st.number++;
        st.stored++;
      } else if (k === 'string') {
        st.string++;
        st.stored++;
      } else st.stored++;
    }
    if (adClientCol) {
      const idFp = fpScalar(row.getCell(adClientCol).value);
      if (idFp) adClientIds.add(idFp);
    }
    if (adClientCol && adAyCol) {
      const a = fpScalar(row.getCell(adClientCol).value);
      const y = fpScalar(row.getCell(adAyCol).value);
      if (a && y) adPairs.add(`${a}|${y}`);
    }
  });

  const csIds = new Set();
  let csRowsWithId = 0;
  let csRows = 0;
  let csNameFilled = 0;
  clientSummary.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= csHr) return;
    csRows++;
    if (!csIdCol) return;
    const idFp = fpScalar(row.getCell(csIdCol).value);
    if (idFp) {
      csRowsWithId++;
      csIds.add(idFp);
      if (csNameCol && cellKind(row.getCell(csNameCol).value) !== 'empty') {
        csNameFilled++;
      }
    }
  });

  let onlyInAllData = 0;
  let onlyInClientSummary = 0;
  let inBoth = 0;
  for (const id of adClientIds) {
    if (csIds.has(id)) inBoth++;
    else onlyInAllData++;
  }
  for (const id of csIds) {
    if (!adClientIds.has(id)) onlyInClientSummary++;
  }

  // Duplicate Client ID+AY in All Data
  const pairCounts = new Map();
  allData.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= adHr) return;
    if (!adClientCol || !adAyCol) return;
    const a = fpScalar(row.getCell(adClientCol).value);
    const y = fpScalar(row.getCell(adAyCol).value);
    if (!a || !y) return;
    const k = `${a}|${y}`;
    pairCounts.set(k, (pairCounts.get(k) || 0) + 1);
  });
  let duplicateClientAyPairs = 0;
  for (const c of pairCounts.values()) {
    if (c > 1) duplicateClientAyPairs += c - 1;
  }

  // Financial presence elsewhere: any stored number in amount-like columns across sheets
  const moneyHeadingRe =
    /billed|received|outstanding|fees|amount|total billed|total received/i;
  const moneyPresence = [];
  for (const sheet of wb.worksheets) {
    const hr = findHeaderRow(sheet);
    const headers = headersAt(sheet, hr);
    for (const h of headers) {
      if (!moneyHeadingRe.test(h.heading)) continue;
      let storedNum = 0;
      let formulaCached = 0;
      let formulaUncached = 0;
      let empty = 0;
      sheet.eachRow({ includeEmpty: false }, (row, rn) => {
        if (rn <= hr) return;
        const k = cellKind(row.getCell(h.col).value);
        if (k === 'number' || (k === 'string' && false)) storedNum++;
        else if (k === 'number') storedNum++;
        else if (k === 'formula+result') {
          const r = row.getCell(h.col).value?.result;
          if (typeof r === 'number') formulaCached++;
          else formulaCached++;
        } else if (k === 'formula-no-result') formulaUncached++;
        else if (k === 'empty') empty++;
        else if (k === 'number') storedNum++;
      });
      // recount properly
      storedNum = 0;
      formulaCached = 0;
      formulaUncached = 0;
      empty = 0;
      let storedOther = 0;
      sheet.eachRow({ includeEmpty: false }, (row, rn) => {
        if (rn <= hr) return;
        const v = row.getCell(h.col).value;
        const k = cellKind(v);
        if (k === 'empty') empty++;
        else if (k === 'number') storedNum++;
        else if (k === 'formula+result') formulaCached++;
        else if (k === 'formula-no-result') formulaUncached++;
        else storedOther++;
      });
      moneyPresence.push({
        sheet: sheet.name,
        heading: h.heading,
        storedNumber: storedNum,
        formulaCached,
        formulaUncached,
        empty,
        storedOther,
      });
    }
  }

  // Review Needed / Notes — heading-only + row counts (no cell content)
  function sheetDocMeta(sheet, name) {
    if (!sheet) return { present: false };
    const hr = findHeaderRow(sheet);
    const headers = headersAt(sheet, hr).map((h) => h.heading);
    let rows = 0;
    sheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn > hr) rows++;
    });
    return { present: true, name, headerRow: hr, headers, dataRows: rows };
  }

  // Workbook calc props
  const calcProperties = {
    fullCalcOnLoad: wb.calcProperties?.fullCalcOnLoad ?? null,
  };

  return {
    allData: {
      headerRow: adHr,
      headers: adHeaders.map((h) => h.heading),
      dataRows: adRows,
      distinctClientIdFingerprints: adClientIds.size,
      distinctClientAyPairFingerprints: adPairs.size,
      duplicateExtraClientAyRows: duplicateClientAyPairs,
      columnPopulation: adColStats,
    },
    clientSummary: {
      headerRow: csHr,
      headers: csHeaders.map((h) => h.heading),
      dataRows: csRows,
      rowsWithClientId: csRowsWithId,
      distinctClientIdFingerprints: csIds.size,
      rowsWithIdAndName: csNameFilled,
    },
    join: {
      clientIdsInBoth: inBoth,
      clientIdsOnlyInAllData: onlyInAllData,
      clientIdsOnlyInClientSummary: onlyInClientSummary,
      joinKey: 'fingerprint(All Data Client ID) ∩ fingerprint(Client Summary Client ID (PAN))',
      reliableExactCover: onlyInAllData === 0 && onlyInClientSummary === 0,
    },
    moneyPresence,
    reviewNeeded: sheetDocMeta(reviewNeeded, 'Review Needed'),
    notesSheet: sheetDocMeta(notesSheet, 'Notes'),
    mobileSummary: sheetDocMeta(mobileSummary, 'Mobile Summary'),
    yearSummary: sheetDocMeta(yearSummary, 'Year Summary'),
    formulaDeps: notes,
    calcProperties,
  };
}

const selectedMeta = fileMeta(SELECTED);
const otherMeta = fileMeta(OTHER);

let phase5b = null;
if (fs.existsSync(PHASE5B_JSON)) {
  const j = JSON.parse(fs.readFileSync(PHASE5B_JSON, 'utf8'));
  phase5b = {
    path: j.file?.path,
    bytes: j.file?.bytes,
    mtimeIso: j.file?.mtimeIso,
    sha256: j.file?.sha256,
    inspectedAt: j.inspectedAt,
  };
}

const sameFile =
  selectedMeta.exists &&
  otherMeta.exists &&
  selectedMeta.sha256 === otherMeta.sha256;

const wbSelected = await loadWorkbook(SELECTED);
const skeletonSelected = sheetSkeleton(wbSelected);
let skeletonOther = null;
if (otherMeta.exists && !sameFile) {
  const wbOther = await loadWorkbook(OTHER);
  skeletonOther = sheetSkeleton(wbOther);
} else if (sameFile) {
  skeletonOther = { identicalToSelected: true };
}

const analysis = analyzeSelected(wbSelected);

const changedSince5b = phase5b
  ? {
      sha256Changed: phase5b.sha256 !== selectedMeta.sha256,
      bytesChanged: phase5b.bytes !== selectedMeta.bytes,
      mtimeChanged: phase5b.mtimeIso !== selectedMeta.mtimeIso,
      previous: phase5b,
    }
  : { note: 'phase5b json missing' };

// Migration suitability logic
const feesEmpty =
  analysis.allData.columnPopulation.fees.stored === 0 &&
  analysis.allData.columnPopulation.fees.formulaCached === 0;
const identityEmptyOnAllData =
  analysis.allData.columnPopulation.name.stored === 0 &&
  analysis.allData.columnPopulation.pan.stored === 0;
const hasClientMaster =
  analysis.clientSummary.rowsWithIdAndName > 0 &&
  analysis.clientSummary.distinctClientIdFingerprints > 0;
const joinPartial = analysis.join.clientIdsOnlyInAllData > 0;
const moneyElsewhereStored = analysis.moneyPresence.some(
  (m) => m.storedNumber > 0
);
const moneyOnlyUncached = analysis.moneyPresence.every(
  (m) => m.storedNumber === 0
) && analysis.moneyPresence.some((m) => m.formulaUncached > 0);

let verdict = 'INCOMPLETE SOURCE — ORIGINAL DATA REQUIRED';
let evidence = [];
if (!feesEmpty && !identityEmptyOnAllData && analysis.join.reliableExactCover) {
  verdict = 'COMPLETE SOURCE FOUND';
  evidence.push('All Data has stored identity and financial values; client sets align');
} else if (
  hasClientMaster &&
  analysis.allData.dataRows > 0 &&
  analysis.allData.distinctClientIdFingerprints > 0 &&
  (feesEmpty || identityEmptyOnAllData || joinPartial || moneyOnlyUncached)
) {
  verdict = 'SOURCE EXISTS BUT REQUIRES RECONCILIATION';
  evidence.push('Client Summary has client master rows');
  evidence.push('All Data has filing spine (AY + Client ID) but empty fees/identity columns');
  if (joinPartial) {
    evidence.push(
      `Client ID set mismatch: onlyInAllData=${analysis.join.clientIdsOnlyInAllData}, onlyInClientSummary=${analysis.join.clientIdsOnlyInClientSummary}`
    );
  }
  if (feesEmpty) evidence.push('No stored Amount Billed/Received on All Data');
  if (moneyOnlyUncached) {
    evidence.push('Money columns elsewhere are formula-uncached — Excel recalc may be needed for summaries, not a substitute for All Data fees');
  }
} else {
  evidence.push('Cannot reconstruct complete IT filings without guessing');
}

const report = {
  generatedAt: new Date().toISOString(),
  privacy: {
    cellValuesPrinted: false,
    panPhoneNamesPrinted: false,
    financialValuesPrinted: false,
  },
  task1: {
    selected: selectedMeta,
    otherCandidate: otherMeta,
    sameBytesAndHash: sameFile,
    changedSincePhase5b: changedSince5b,
    skeletonSelected,
    skeletonOther,
  },
  task2: analysis,
  task3: {
    externalLinksDetected: analysis.formulaDeps.externalLinkHints.length > 0,
    externalLinkSamplesRedacted: analysis.formulaDeps.externalLinkHints,
    brokenRefFormulaCount: analysis.formulaDeps.brokenRefHints,
    crossSheetRefCounts: analysis.formulaDeps.formulaSheetRefs,
    topFormulaPatterns: analysis.formulaDeps.topFormulaPatterns,
    fullCalcOnLoad: analysis.calcProperties.fullCalcOnLoad,
    recalcRequiredForCachedSummaries:
      moneyOnlyUncached ||
      analysis.allData.columnPopulation.fees.formulaUncached > 0,
    note: 'This script does not open Excel or recalculate/save the workbook.',
  },
  task4: {
    canReconstructWithoutGuessing: verdict === 'COMPLETE SOURCE FOUND',
    verdict,
    evidence,
    nextRecommendedAction:
      verdict === 'COMPLETE SOURCE FOUND'
        ? 'Proceed to frozen-copy import rehearsal on it_gst_management_dev after operator approval.'
        : verdict === 'SOURCE EXISTS BUT REQUIRES RECONCILIATION'
          ? 'Obtain a complete All Data export (with fees/identity) or an Excel-recalculated saved copy; reconcile Client ID sets; do not import this file as-is into PostgreSQL.'
          : 'Locate the original complete IT master workbook or encrypted backup containing populated All Data financial/identity columns.',
  },
};

const outPath = path.resolve('docs/phase5c-excel-verify.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log(
  JSON.stringify(
    {
      wrote: 'docs/phase5c-excel-verify.json',
      verdict,
      selectedSha: selectedMeta.sha256,
      otherSha: otherMeta.sha256,
      sameFile,
      changedSince5b: changedSince5b.sha256Changed,
      join: analysis.join,
      adFeesStored: analysis.allData.columnPopulation.fees.stored,
      adClientIds: analysis.allData.distinctClientIdFingerprints,
      csClientIds: analysis.clientSummary.distinctClientIdFingerprints,
    },
    null,
    2
  )
);
