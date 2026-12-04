/**
 * Phase 5D — READ-ONLY completeness scan of IT/GST Excel + ledger candidates.
 * Never prints names, PAN, GSTIN, phones, emails, passwords, or financial cell values.
 * Outputs aggregate counts / anonymized fingerprints only.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import ExcelJS from 'exceljs';
import { summarizeLedger } from './ledger-pg-shared.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outJson = path.join(root, 'docs', 'phase5d-source-completeness.json');

const IT_SELECTED =
  'C:\\Users\\SRSB HR SOLUTIONS\\Downloads\\Filing_Master_Report_2019-2026 - Copy.xlsx';
const IT_DESKTOP_XL =
  'C:\\Users\\SRSB HR SOLUTIONS\\OneDrive\\Desktop\\xl\\Filing_Master_Report_2019-2026 - Copy.xlsx';
const IT_2019_2027_19 =
  'C:\\Users\\SRSB HR SOLUTIONS\\Downloads\\Filing_Master_Report_2019-2027_2026-11-19.xlsx';
const IT_2019_2027_20 =
  'C:\\Users\\SRSB HR SOLUTIONS\\Downloads\\Filing_Master_Report_2019-2027_2026-11-20.xlsx';
const GST_APR_MAR =
  'C:\\Users\\SRSB HR SOLUTIONS\\Downloads\\GST_Filing_Master_Report_Apr2025-Mar2027_2026-11-20.xlsx';
const IT_DEMO = path.join(root, 'data', 'Filing_Master_Report_DEMO.xlsx');
const GST_DEMO = path.join(root, 'data', 'GST_Filing_Master_Report_DEMO.xlsx');
const LIVE_LEDGER = path.join(root, 'data', 'ledger.json');
const SECURE_RAW =
  'C:\\Users\\SRSB HR SOLUTIONS\\OneDrive\\Desktop\\associate\\_SECURE_BACKUPS_OUTSIDE_GIT\\raw-20261120';
const SECURE_MANIFEST =
  'C:\\Users\\SRSB HR SOLUTIONS\\OneDrive\\Desktop\\associate\\_SECURE_BACKUPS_OUTSIDE_GIT\\manifest-20261120.json';
const SECURE_HANDOVER =
  'C:\\Users\\SRSB HR SOLUTIONS\\OneDrive\\Desktop\\associate\\_SECURE_BACKUPS_OUTSIDE_GIT\\handover-fresh-20261120-165344\\ledger.json';
const GIT_RECOVERY =
  'C:\\Users\\SRSB HR SOLUTIONS\\OneDrive\\Desktop\\associate\\_GIT_RECOVERY_BACKUPS';
const PHASE5B = path.join(root, 'docs', 'phase5b-excel-structure-inspect.json');
const PHASE5C = path.join(root, 'docs', 'phase5c-excel-verify.json');
const PHASE5_AUDIT = path.join(root, 'docs', 'phase5-ledger-source-audit.json');

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(p) {
  return sha256Buf(fs.readFileSync(p));
}

function fileMeta(p, { hash = true } = {}) {
  if (!fs.existsSync(p)) return { path: p, exists: false };
  const st = fs.statSync(p);
  const out = {
    path: path.resolve(p),
    exists: true,
    bytes: st.size,
    mtimeIso: st.mtime.toISOString(),
  };
  if (hash) {
    try {
      out.sha256 = sha256File(p);
    } catch (e) {
      out.sha256 = null;
      out.hashError = String(e && e.code ? e.code : e.message || e).slice(0, 80);
    }
  }
  return out;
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

function isPopulated(v) {
  const k = cellKind(v);
  return (
    k === 'string' ||
    k === 'number' ||
    k === 'date' ||
    k === 'formula+result' ||
    k === 'other'
  );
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

function findHeaderRow(sheet, maxScan = 15) {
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
  for (const name of names) {
    const want = name.toLowerCase();
    const hit = headers.find((h) => h.heading.toLowerCase() === want);
    if (hit) return hit.col;
  }
  // fuzzy contains (safer second pass)
  for (const name of names) {
    const want = name.toLowerCase();
    const hit = headers.find((h) => h.heading.toLowerCase().includes(want));
    if (hit) return hit.col;
  }
  return null;
}

function blankColStats() {
  return {
    empty: 0,
    stored: 0,
    formulaCached: 0,
    formulaUncached: 0,
  };
}

function bumpCol(st, v) {
  const k = cellKind(v);
  if (k === 'empty') st.empty++;
  else if (k === 'formula-no-result') st.formulaUncached++;
  else if (k === 'formula+result') st.formulaCached++;
  else st.stored++;
}

function sheetOverview(wb) {
  return wb.worksheets.map((s) => {
    const hr = findHeaderRow(s);
    const headers = headersAt(s, hr).map((h) => h.heading);
    let nonEmptyRows = 0;
    s.eachRow({ includeEmpty: false }, () => {
      nonEmptyRows++;
    });
    return {
      name: s.name,
      nonEmptyRows,
      dataRowsApprox: Math.max(0, nonEmptyRows - 1),
      headerRow: hr,
      headers,
    };
  });
}

async function inspectItWorkbook(meta, role) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(meta.path);
  const sheets = sheetOverview(wb);
  const allData = wb.getWorksheet('All Data');
  const clientSummary = wb.getWorksheet('Client Summary');

  const result = {
    sourceId: role,
    kind: 'excel-it',
    meta,
    sheets,
    classification: null,
    allData: null,
    clientSummary: null,
    join: null,
  };

  if (!allData) {
    result.classification = 'unknown-it-shape-or-demo-variant';
    // try first sheet with many columns
    return result;
  }

  const adHr = findHeaderRow(allData);
  const adHeaders = headersAt(allData, adHr);
  const cols = {
    clientId: colByHeading(adHeaders, 'Client ID', 'Client ID (PAN)', 'PAN'),
    ay: colByHeading(adHeaders, 'Assessment Year'),
    name: colByHeading(adHeaders, 'Name'),
    pan: colByHeading(adHeaders, 'PAN'),
    mobile: colByHeading(adHeaders, 'Mobile (primary)', 'Mobile'),
    filingDate: colByHeading(adHeaders, 'Filing Date'),
    fees: colByHeading(adHeaders, 'Amount Billed', 'Fees', 'Fee'),
    received: colByHeading(adHeaders, 'Received'),
    outstanding: colByHeading(adHeaders, 'Outstanding', 'Balance'),
    paymentMode: colByHeading(adHeaders, 'Payment Mode'),
    paymentDate: colByHeading(adHeaders, 'Payment Date'),
  };

  const colStats = Object.fromEntries(
    Object.keys(cols).map((k) => [k, blankColStats()])
  );
  const clientIds = new Set();
  const ayValues = new Set();
  const pairs = new Set();
  let dataRows = 0;

  allData.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= adHr) return;
    dataRows++;
    for (const [key, col] of Object.entries(cols)) {
      if (!col) continue;
      bumpCol(colStats[key], row.getCell(col).value);
    }
    if (cols.clientId) {
      const id = fpScalar(row.getCell(cols.clientId).value);
      if (id) clientIds.add(id);
    }
    if (cols.ay) {
      const ay = fpScalar(row.getCell(cols.ay).value);
      if (ay) ayValues.add(ay);
    }
    if (cols.clientId && cols.ay) {
      const a = fpScalar(row.getCell(cols.clientId).value);
      const y = fpScalar(row.getCell(cols.ay).value);
      if (a && y) pairs.add(`${a}|${y}`);
    }
  });

  result.allData = {
    dataRows,
    distinctClientIds: clientIds.size,
    distinctAyFingerprints: ayValues.size,
    distinctClientAyPairs: pairs.size,
    headings: adHeaders.map((h) => h.heading),
    columnPopulation: colStats,
    criticalPopulated: {
      identityName:
        (colStats.name?.stored || 0) + (colStats.name?.formulaCached || 0),
      identityPan:
        (colStats.pan?.stored || 0) + (colStats.pan?.formulaCached || 0),
      filingDate:
        (colStats.filingDate?.stored || 0) +
        (colStats.filingDate?.formulaCached || 0),
      fees: (colStats.fees?.stored || 0) + (colStats.fees?.formulaCached || 0),
      received:
        (colStats.received?.stored || 0) + (colStats.received?.formulaCached || 0),
      outstanding:
        (colStats.outstanding?.stored || 0) +
        (colStats.outstanding?.formulaCached || 0),
    },
  };

  if (clientSummary) {
    const csHr = findHeaderRow(clientSummary);
    const csHeaders = headersAt(clientSummary, csHr);
    const csIdCol = colByHeading(
      csHeaders,
      'Client ID (PAN)',
      'Client ID',
      'PAN'
    );
    const csNameCol = colByHeading(
      csHeaders,
      'Client Name (latest)',
      'Name',
      'Client Name'
    );
    const csIds = new Set();
    let csRows = 0;
    let csWithId = 0;
    let csNameFilled = 0;
    clientSummary.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= csHr) return;
      csRows++;
      if (!csIdCol) return;
      const id = fpScalar(row.getCell(csIdCol).value);
      if (id) {
        csWithId++;
        csIds.add(id);
        if (csNameCol && isPopulated(row.getCell(csNameCol).value)) {
          csNameFilled++;
        }
      }
    });
    let inBoth = 0;
    let onlyAllData = 0;
    let onlySummary = 0;
    for (const id of clientIds) {
      if (csIds.has(id)) inBoth++;
      else onlyAllData++;
    }
    for (const id of csIds) {
      if (!clientIds.has(id)) onlySummary++;
    }
    result.clientSummary = {
      dataRows: csRows,
      rowsWithClientId: csWithId,
      distinctClientIds: csIds.size,
      nameFilledAmongIds: csNameFilled,
      headings: csHeaders.map((h) => h.heading),
    };
    result.join = {
      inBoth,
      onlyInAllData: onlyAllData,
      onlyInClientSummary: onlySummary,
    };
  }

  const crit = result.allData.criticalPopulated;
  const feesOk = crit.fees > 0;
  const idOk = crit.identityName > 0 || crit.identityPan > 0;
  if (dataRows >= 1000 && !feesOk && !idOk) {
    result.classification =
      'possible-original-structure-incomplete-all-data';
  } else if (dataRows > 0 && feesOk && idOk) {
    result.classification =
      dataRows < 50 ? 'export-or-demo-with-populated-fields' : 'possible-complete-export';
  } else if (dataRows > 0 && (feesOk || idOk)) {
    result.classification = 'partial-populated-export';
  } else if (dataRows === 0) {
    result.classification = 'empty-or-template';
  } else {
    result.classification = 'sparse-or-incomplete-export';
  }

  return result;
}

async function inspectGstWorkbook(meta, role) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(meta.path);
  const sheets = sheetOverview(wb);
  const result = {
    sourceId: role,
    kind: 'excel-gst',
    meta,
    sheets,
    classification: null,
    grain: null,
  };

  // Prefer All Data / Company Summary / similar
  const prefer = ['All Data', 'Filing Data', 'Company Summary', 'GST Data'];
  let sheet =
    prefer.map((n) => wb.getWorksheet(n)).find(Boolean) ||
    wb.worksheets.find((s) => /all\s*data|filing|company/i.test(s.name)) ||
    wb.worksheets[0];

  if (!sheet) {
    result.classification = 'empty-workbook';
    return result;
  }

  const hr = findHeaderRow(sheet);
  const headers = headersAt(sheet, hr);
  const cols = {
    companyId: colByHeading(
      headers,
      'Company ID',
      'GSTIN',
      'Client ID',
      'Company'
    ),
    companyName: colByHeading(headers, 'Company Name', 'Name', 'Trade Name'),
    gstin: colByHeading(headers, 'GSTIN', 'GSTIN / UIN'),
    period: colByHeading(
      headers,
      'GST Month',
      'Period',
      'Month',
      'Return Period'
    ),
    filingDate: colByHeading(headers, 'Filing Date', 'Date of Filing'),
    fees: colByHeading(headers, 'Amount Billed', 'Fees', 'Fee', 'Professional Fee'),
    received: colByHeading(headers, 'Received', 'Amount Received'),
    outstanding: colByHeading(headers, 'Outstanding', 'Balance'),
    interest: colByHeading(headers, 'Interest'),
    tax: colByHeading(headers, 'Tax'),
    total: colByHeading(headers, 'Total'),
  };

  const colStats = Object.fromEntries(
    Object.keys(cols).map((k) => [k, blankColStats()])
  );
  const companyIds = new Set();
  const periods = new Set();
  let dataRows = 0;

  sheet.eachRow({ includeEmpty: false }, (row, rn) => {
    if (rn <= hr) return;
    dataRows++;
    for (const [key, col] of Object.entries(cols)) {
      if (!col) continue;
      bumpCol(colStats[key], row.getCell(col).value);
    }
    if (cols.companyId) {
      const id = fpScalar(row.getCell(cols.companyId).value);
      if (id) companyIds.add(id);
    }
    if (cols.gstin) {
      const id = fpScalar(row.getCell(cols.gstin).value);
      if (id) companyIds.add(id);
    }
    if (cols.period) {
      const p = fpScalar(row.getCell(cols.period).value);
      if (p) periods.add(p);
    }
  });

  // Also inspect Company Summary if present
  let companySummary = null;
  const cs = wb.getWorksheet('Company Summary');
  if (cs) {
    const csHr = findHeaderRow(cs);
    const csHeaders = headersAt(cs, csHr);
    const idCol = colByHeading(
      csHeaders,
      'GSTIN',
      'Company ID',
      'Client ID'
    );
    const nameCol = colByHeading(csHeaders, 'Company Name', 'Name');
    const ids = new Set();
    let rows = 0;
    let withId = 0;
    let nameFilled = 0;
    cs.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= csHr) return;
      rows++;
      if (!idCol) return;
      const id = fpScalar(row.getCell(idCol).value);
      if (id) {
        withId++;
        ids.add(id);
        if (nameCol && isPopulated(row.getCell(nameCol).value)) nameFilled++;
      }
    });
    companySummary = {
      dataRows: rows,
      rowsWithId: withId,
      distinctIds: ids.size,
      nameFilledAmongIds: nameFilled,
      headings: csHeaders.map((h) => h.heading),
    };
  }

  result.grain = {
    sheetName: sheet.name,
    dataRows,
    distinctCompanyOrGstinFingerprints: companyIds.size,
    distinctPeriodFingerprints: periods.size,
    headings: headers.map((h) => h.heading),
    columnPopulation: colStats,
    criticalPopulated: {
      identityName:
        (colStats.companyName?.stored || 0) +
        (colStats.companyName?.formulaCached || 0),
      gstin: (colStats.gstin?.stored || 0) + (colStats.gstin?.formulaCached || 0),
      filingDate:
        (colStats.filingDate?.stored || 0) +
        (colStats.filingDate?.formulaCached || 0),
      fees: (colStats.fees?.stored || 0) + (colStats.fees?.formulaCached || 0),
      received:
        (colStats.received?.stored || 0) + (colStats.received?.formulaCached || 0),
      outstanding:
        (colStats.outstanding?.stored || 0) +
        (colStats.outstanding?.formulaCached || 0),
    },
    companySummary,
  };

  const crit = result.grain.criticalPopulated;
  if (dataRows >= 100 && crit.fees > 0 && (crit.identityName > 0 || crit.gstin > 0)) {
    result.classification = 'possible-complete-gst-export';
  } else if (dataRows > 0 && crit.fees > 0) {
    result.classification =
      dataRows < 40 ? 'export-or-demo-with-populated-fields' : 'partial-populated-gst-export';
  } else if (dataRows > 0) {
    result.classification = 'sparse-or-incomplete-gst-export';
  } else {
    result.classification = 'empty-or-template';
  }

  return result;
}

function analyzeLedgerFile(filePath, sourceId, role) {
  const meta = fileMeta(filePath);
  if (!meta.exists) {
    return { sourceId, kind: 'ledger-json', role, meta, ok: false };
  }
  let state;
  try {
    state = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {
      sourceId,
      kind: 'ledger-json',
      role,
      meta,
      ok: false,
      parseError: 'invalid-json',
    };
  }

  let summary = null;
  try {
    summary = summarizeLedger(state);
  } catch (e) {
    return {
      sourceId,
      kind: 'ledger-json',
      role,
      meta,
      ok: false,
      parseError: 'ledger-shape-invalid',
      detail: String(e.message || e).slice(0, 160),
    };
  }

  const clients = Array.isArray(state.clients) ? state.clients : [];
  const gstClients = Array.isArray(state.gstClients) ? state.gstClients : [];

  let itIdentity = { name: 0, pan: 0, phone: 0 };
  let itFilingFields = {
    filings: 0,
    filingDate: 0,
    fees: 0,
    received: 0,
    balance: 0,
  };
  let gstIdentity = { companyName: 0, userId: 0, phone: 0 };
  let gstFilingFields = {
    filings: 0,
    fees: 0,
    interest: 0,
    tax: 0,
    total: 0,
  };
  const aySet = new Set();
  const monthSet = new Set();
  let plaintextPassword = 0;
  let passwordEnc = 0;

  for (const c of clients) {
    if (c.name && String(c.name).trim()) itIdentity.name++;
    if (c.pan && String(c.pan).trim()) itIdentity.pan++;
    if (c.phone && String(c.phone).trim()) itIdentity.phone++;
    if (c.password && String(c.password).trim()) plaintextPassword++;
    if (c.passwordEnc && String(c.passwordEnc).trim()) passwordEnc++;
    for (const [ay, f] of Object.entries(c.filings || {})) {
      aySet.add(String(ay));
      itFilingFields.filings++;
      if (f && f.filingDate) itFilingFields.filingDate++;
      if (f && Number(f.fees)) itFilingFields.fees++;
      if (f && Number(f.received)) itFilingFields.received++;
      if (f && f.balance != null && f.balance !== '') itFilingFields.balance++;
    }
  }
  for (const c of gstClients) {
    if (c.companyName && String(c.companyName).trim()) gstIdentity.companyName++;
    if (c.userId && String(c.userId).trim()) gstIdentity.userId++;
    if (c.phone && String(c.phone).trim()) gstIdentity.phone++;
    if (c.password && String(c.password).trim()) plaintextPassword++;
    if (c.passwordEnc && String(c.passwordEnc).trim()) passwordEnc++;
    for (const [m, f] of Object.entries(c.filings || {})) {
      monthSet.add(String(m));
      gstFilingFields.filings++;
      if (f && Number(f.fees)) gstFilingFields.fees++;
      if (f && Number(f.interest)) gstFilingFields.interest++;
      if (f && Number(f.tax)) gstFilingFields.tax++;
      if (f && Number(f.total)) gstFilingFields.total++;
    }
  }

  const catalogYears = Array.isArray(state.assessmentYears)
    ? state.assessmentYears.length
    : 0;
  const catalogMonths = Array.isArray(state.gstMonths)
    ? state.gstMonths.length
    : 0;

  let classification = 'ledger-snapshot';
  if (clients.length === 0 && gstClients.length === 0) {
    classification = 'ledger-catalog-only-or-empty';
  } else if (clients.length <= 5 && gstClients.length <= 5) {
    classification = 'small-dev-or-demo-ledger';
  } else if (clients.length >= 100 || gstClients.length >= 50) {
    classification = 'possible-production-scale-ledger';
  } else {
    classification = 'medium-ledger-candidate';
  }

  return {
    sourceId,
    kind: 'ledger-json',
    role,
    meta,
    ok: true,
    classification,
    counts: {
      clients: clients.length,
      gstClients: gstClients.length,
      itFilings: summary.counts.itFilings,
      gstFilings: summary.counts.gstFilings,
      assessmentYearsCatalog: catalogYears,
      gstMonthsCatalog: catalogMonths,
      distinctAyInFilings: aySet.size,
      distinctMonthsInFilings: monthSet.size,
    },
    fieldPopulation: {
      itIdentity,
      itFilingFields,
      gstIdentity,
      gstFilingFields,
      plaintextPasswordFields: plaintextPassword,
      passwordEncFields: passwordEnc,
    },
    financeAggregates: {
      itFees: summary.finance.itFees,
      itRecv: summary.finance.itRecv,
      itBal: summary.finance.itBal,
      gstFees: summary.finance.gstFees,
      gstInt: summary.finance.gstInt,
      gstTax: summary.finance.gstTax,
      gstTotal: summary.finance.gstTotal,
      gstRecv: summary.finance.gstRecv,
    },
    idSetFingerprints: {
      it: crypto
        .createHash('sha256')
        .update(summary.itIdsSorted.join('|'))
        .digest('hex')
        .slice(0, 12),
      gst: crypto
        .createHash('sha256')
        .update(summary.gstIdsSorted.join('|'))
        .digest('hex')
        .slice(0, 12),
    },
  };
}

function gitHeadLedger() {
  try {
    const buf = execFileSync('git', ['show', 'HEAD:data/ledger.json'], {
      cwd: root,
      maxBuffer: 8 * 1024 * 1024,
    });
    const tmp = path.join(root, 'docs', '.phase5d-git-head-ledger.tmp.json');
    fs.writeFileSync(tmp, buf);
    const analyzed = analyzeLedgerFile(tmp, 'git-head-data-ledger', 'vcs_snapshot');
    fs.unlinkSync(tmp);
    analyzed.meta = {
      path: 'HEAD:data/ledger.json',
      exists: true,
      bytes: buf.length,
      sha256: sha256Buf(buf),
      mtimeIso: null,
    };
    return analyzed;
  } catch (e) {
    return {
      sourceId: 'git-head-data-ledger',
      kind: 'ledger-json',
      role: 'vcs_snapshot',
      ok: false,
      error: String(e.message || e).slice(0, 120),
    };
  }
}

function inventorySecureRaw() {
  if (!fs.existsSync(SECURE_RAW)) {
    return { exists: false, ledgers: [] };
  }
  const files = fs
    .readdirSync(SECURE_RAW)
    .filter((n) => /ledger/i.test(n) && n.endsWith('.json'))
    .map((n) => path.join(SECURE_RAW, n));
  return {
    exists: true,
    ledgerFileCount: files.length,
    ledgers: files.map((f) => {
      const base = path.basename(f);
      return analyzeLedgerFile(
        f,
        `secure-raw:${base}`,
        'secure_backup_raw_snapshot'
      );
    }),
  };
}

function inventoryGitRecovery() {
  if (!fs.existsSync(GIT_RECOVERY)) return { exists: false };
  const files = fs.readdirSync(GIT_RECOVERY).map((n) => {
    const p = path.join(GIT_RECOVERY, n);
    const st = fs.statSync(p);
    return {
      name: n,
      bytes: st.size,
      mtimeIso: st.mtime.toISOString(),
      looksLikeLedger: /ledger/i.test(n),
      looksLikeGitBundle: /\.bundle$/i.test(n),
    };
  });
  return {
    exists: true,
    note: 'Repo/git recovery artifacts — not a ledger SoR unless a ledger file is present.',
    files,
  };
}

function loadPrior(pathTo, key) {
  if (!fs.existsSync(pathTo)) return null;
  try {
    return { key, present: true, bytes: fs.statSync(pathTo).size };
  } catch {
    return { key, present: false };
  }
}

function classifyOverall(report) {
  const excel = report.excelCandidates || [];
  const ledgers = report.ledgerCandidates || [];

  const completeExcel = excel.filter((e) =>
    /possible-complete/.test(e.classification || '')
  );
  const prodScaleLedger = ledgers.filter((l) =>
    /possible-production-scale/.test(l.classification || '')
  );
  const mediumLedger = ledgers.filter((l) =>
    /medium-ledger-candidate/.test(l.classification || '')
  );

  // Scale vs Phase 5C incomplete original (~1164 clients / ~4500 filings)
  const maxClients = Math.max(0, ...ledgers.map((l) => l.counts?.clients || 0));
  const maxGst = Math.max(0, ...ledgers.map((l) => l.counts?.gstClients || 0));
  const maxItFilings = Math.max(0, ...ledgers.map((l) => l.counts?.itFilings || 0));

  let verdict = 'NO_COMPLETE_SOURCE_FOUND';
  let rationale = [];

  if (completeExcel.length && (maxClients >= 500 || maxItFilings >= 1000)) {
    verdict = 'COMPLETE_SOURCE_FOUND';
    rationale.push('Populated Excel export at production scale.');
  } else if (prodScaleLedger.length) {
    verdict = 'COMPLETE_SOURCE_FOUND';
    rationale.push('Ledger snapshot at production scale with populated fields.');
  } else if (
    completeExcel.length ||
    mediumLedger.length ||
    maxClients > 0 ||
    maxGst > 0
  ) {
    verdict = 'SOURCE_EXISTS_BUT_REQUIRES_RECONCILIATION';
    rationale.push(
      'Found populated demo/export or medium ledger snapshots, but none match the ~1,164–1,918 client / ~4,500 filing spine of the incomplete Filing Master.'
    );
  } else {
    verdict = 'NO_COMPLETE_SOURCE_FOUND';
    rationale.push('No candidate has complete populated IT+GST business records.');
  }

  // Stronger: if largest incomplete Excel still has blank fees and no ledger approaches that scale
  const incompleteMaster = excel.find(
    (e) => e.classification === 'possible-original-structure-incomplete-all-data'
  );
  if (incompleteMaster && maxClients < 200 && !completeExcel.length) {
    verdict = 'NO_COMPLETE_SOURCE_FOUND';
    rationale = [
      'Incomplete Filing Master (~4.5k All Data rows) remains the largest IT structure, but identity/fee columns are blank.',
      `Largest ledger snapshot has only ${maxClients} IT clients / ${maxGst} GST companies / ${maxItFilings} IT filings — far below Excel spine.`,
      'Nov 19/20 dated Excel exports are small (demo-scale), not replacements for the master.',
    ];
  }

  return { verdict, rationale, maxClients, maxGst, maxItFilings };
}

async function main() {
  const excelCandidates = [];

  // Known IT / GST paths
  const itTargets = [
    [IT_2019_2027_19, 'downloads-it-2019-2027-2026-11-19'],
    [IT_2019_2027_20, 'downloads-it-2019-2027-2026-11-20'],
    [IT_SELECTED, 'downloads-it-2019-2026-copy-selected'],
    [IT_DESKTOP_XL, 'desktop-xl-it-2019-2026-copy'],
    [IT_DEMO, 'app-data-it-demo'],
  ];
  for (const [p, id] of itTargets) {
    const meta = fileMeta(p);
    if (!meta.exists) {
      excelCandidates.push({ sourceId: id, kind: 'excel-it', meta, skipped: true });
      continue;
    }
    excelCandidates.push(await inspectItWorkbook(meta, id));
  }

  const gstTargets = [
    [GST_APR_MAR, 'downloads-gst-apr2025-mar2027-2026-11-20'],
    [GST_DEMO, 'app-data-gst-demo'],
  ];
  for (const [p, id] of gstTargets) {
    const meta = fileMeta(p);
    if (!meta.exists) {
      excelCandidates.push({ sourceId: id, kind: 'excel-gst', meta, skipped: true });
      continue;
    }
    excelCandidates.push(await inspectGstWorkbook(meta, id));
  }

  // Hash pairing notes
  const hashIndex = {};
  for (const e of excelCandidates) {
    if (e.meta?.sha256) {
      hashIndex[e.meta.sha256] = hashIndex[e.meta.sha256] || [];
      hashIndex[e.meta.sha256].push(e.sourceId);
    }
  }

  const ledgerCandidates = [];
  ledgerCandidates.push(
    analyzeLedgerFile(LIVE_LEDGER, 'live-data-ledger', 'current_live_json_default')
  );
  ledgerCandidates.push(gitHeadLedger());
  ledgerCandidates.push(
    analyzeLedgerFile(
      SECURE_HANDOVER,
      'secure-handover-fresh-ledger',
      'secure_handover_snapshot'
    )
  );

  const e2ePath = path.join(
    root,
    'data-e2e.onedrive-aside-20261123-173801',
    'ledger.json'
  );
  if (fs.existsSync(e2ePath)) {
    ledgerCandidates.push(
      analyzeLedgerFile(
        e2ePath,
        'e2e-aside-ledger',
        'e2e_isolation_aside_not_production'
      )
    );
  }

  const secure = inventorySecureRaw();
  for (const L of secure.ledgers || []) {
    ledgerCandidates.push(L);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    policy: {
      readOnly: true,
      secretsPrinted: false,
      piiPrinted: false,
      financialCellValuesPrinted: false,
      workbookModified: false,
      databaseTouched: false,
      importRun: false,
    },
    priorReports: {
      phase5MigrationPlan: loadPrior(
        path.join(root, 'docs', 'phase5-migration-plan.md'),
        'phase5-migration-plan'
      ),
      phase5b: loadPrior(PHASE5B, 'phase5b-json'),
      phase5c: loadPrior(PHASE5C, 'phase5c-json'),
      phase5Audit: loadPrior(PHASE5_AUDIT, 'phase5-audit'),
    },
    excelCandidates,
    identicalContentGroups: Object.entries(hashIndex)
      .filter(([, ids]) => ids.length > 1)
      .map(([sha256, sourceIds]) => ({ sha256, sourceIds })),
    ledgerCandidates,
    recoveryInventory: {
      gitRecovery: inventoryGitRecovery(),
      secureManifestPresent: fs.existsSync(SECURE_MANIFEST),
      secureRawLedgerCount: secure.ledgerFileCount || 0,
      ledgersImportPathEnvSet: Boolean(String(process.env.LEDGER_IMPORT_PATH || '').trim()),
    },
  };

  report.verdict = classifyOverall(report);

  fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify(
      {
        wrote: outJson,
        verdict: report.verdict.verdict,
        excelCount: excelCandidates.length,
        ledgerCount: ledgerCandidates.length,
        maxClients: report.verdict.maxClients,
        maxGst: report.verdict.maxGst,
        maxItFilings: report.verdict.maxItFilings,
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(String(e && e.stack ? e.stack : e).slice(0, 400));
  process.exit(1);
});
