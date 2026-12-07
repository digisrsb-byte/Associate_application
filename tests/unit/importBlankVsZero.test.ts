/**
 * Phase 0 review fixes — synthetic regression tests.
 *
 *  1. GST update: blank / absent Fees, Interest, Tax keep the saved values;
 *     an explicit 0 still updates to zero. Payments / received are preserved.
 *  2. Direct import routes (/api/import/it, /api/import/gst): blank cells are
 *     told apart from a typed 0 (flags travel from the browser parsers through
 *     the route's flag reader into the apply step).
 *  3. Mapping: "Total Recd" maps to totalReceived (never to `total`) when the
 *     Total column is absent.
 *
 * Synthetic data only. Never touches data/ledger.json, data/auth.json or a DB.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { LedgerState } from '../../src/types/ledger.ts';
import { suggestColumnMapping } from '../../src/import/columnMapping.ts';
import { parseGstSheetWithMapping } from '../../src/import/gstMappedParse.ts';
import {
  applyGstImportToLedger,
  applyItImportToLedger,
  type IncomingGstCompany,
} from '../../src/import/applyImportToLedger.ts';
import {
  readBlankFields,
  readDirectGstFilingFlags,
  readDirectItFilingFlags,
  readUpdateOnly,
} from '../../src/import/directImportFlags.ts';
import { parseClassicItRowWorkbook } from '../../src/import/classicItRowImport.ts';
import { parseWideYearWorkbook } from '../../src/import/parseWideYearSheet.ts';
import { parsePermissiveItWorkbook } from '../../src/import/parsePermissiveIt.ts';
import type { ParsedItClient } from '../../src/import/itMappedParse.ts';
import { parseImport } from '../../src/utils/excelImport.ts';
import { parseGstAllData } from '../../src/utils/gstExcelImport.ts';
import {
  computeGstClientTotals,
  computeGstFilingOutstanding,
  computeGstFilingReceived,
} from '../../src/utils/ledgerUtils.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN = path.join(
  here,
  '..',
  'fixtures',
  'golden',
  'synthetic-financial-ledger.json'
);
const UPDATE = { mode: 'merge', onConflict: 'update' } as const;

function golden(): LedgerState {
  return JSON.parse(fs.readFileSync(GOLDEN, 'utf-8')) as LedgerState;
}

function wb(
  headings: string[],
  rows: unknown[][],
  sheetName = 'All Data'
): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheetName);
  ws.addRow(headings);
  for (const r of rows) ws.addRow(r);
  return book;
}

/* ================================================================== */
/* 3. Mapping                                                          */
/* ================================================================== */

describe('mapping — Total Recd goes to totalReceived, not total', () => {
  const base = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax'];

  it('"Total Recd" without a Total column → totalReceived, total unmapped', () => {
    const m = suggestColumnMapping('gst', [...base, 'Total Recd']).mapping;
    expect(m.totalReceived).toBe('Total Recd');
    expect(m.total).toBeNull();
  });

  it.each(['Total Received', 'Company Total Recd', 'Total Received Amount'])(
    'variant "%s" → totalReceived',
    (h) => {
      const m = suggestColumnMapping('gst', [...base, h]).mapping;
      expect(m.totalReceived).toBe(h);
      expect(m.total).toBeNull();
    }
  );

  it('both Total and Total Recd present → each to its own field', () => {
    const m = suggestColumnMapping('gst', [...base, 'Total', 'Total Recd']).mapping;
    expect(m.total).toBe('Total');
    expect(m.totalReceived).toBe('Total Recd');
  });

  it('Total alone still maps to total (and not to totalReceived)', () => {
    const m = suggestColumnMapping('gst', [...base, 'Total']).mapping;
    expect(m.total).toBe('Total');
    expect(m.totalReceived).toBeNull();
  });

  it('heading order does not matter', () => {
    const m = suggestColumnMapping('gst', [
      'Total Recd',
      'Tax',
      'Interest',
      'Fees',
      'User ID',
      'Company Name',
      'Month',
    ]).mapping;
    expect(m.totalReceived).toBe('Total Recd');
    expect(m.total).toBeNull();
  });

  it('parses the Total Recd column into the company totalReceived end-to-end', () => {
    const headings = [...base, 'Total Recd'];
    const book = wb(headings, [
      ['Apr 2025', 'Golden Legacy Traders', 'gold.legacy', 400, 20, 80, 800],
    ]);
    const { mapping } = suggestColumnMapping('gst', headings);
    const parsed = parseGstSheetWithMapping(book, 'All Data', mapping);
    expect(parsed.companies[0].totalReceived).toBe(800);
    // …and it is no longer misread as the month's imported Total.
    expect(parsed.companies[0].filings['Apr 2025'].totalImported).toBeNull();
    expect(parsed.companies[0].filings['Apr 2025'].total).toBe(500);
  });

  it('standard IT and GST header sets keep their established mappings', () => {
    const it = suggestColumnMapping('it', [
      'Assessment Year',
      'Client ID',
      'Name',
      'Filing Date',
      'Amount Billed',
      'Received',
      'Outstanding',
      'Payment Mode',
      'Payment Date',
    ]).mapping;
    expect(it).toMatchObject({
      assessmentYear: 'Assessment Year',
      pan: 'Client ID',
      name: 'Name',
      filingDate: 'Filing Date',
      fees: 'Amount Billed',
      received: 'Received',
      outstanding: 'Outstanding',
      paymentType: 'Payment Mode',
      paymentReceiveDate: 'Payment Date',
    });
    const gst = suggestColumnMapping('gst', [
      'Month',
      'Company Name',
      'User ID',
      'Password',
      'Phone',
      'Fees',
      'Interest',
      'Tax',
      'Total',
      'Total Recd',
    ]).mapping;
    expect(gst).toMatchObject({
      month: 'Month',
      companyName: 'Company Name',
      userId: 'User ID',
      fees: 'Fees',
      interest: 'Interest',
      tax: 'Tax',
      total: 'Total',
      totalReceived: 'Total Recd',
    });
  });
});

/* ================================================================== */
/* 1. GST update — blank vs explicit zero                              */
/* ================================================================== */

const GST_HEADINGS = [
  'Month',
  'Company Name',
  'User ID',
  'Fees',
  'Interest',
  'Tax',
];

function gstIncoming(
  headings: string[],
  rows: unknown[][]
): IncomingGstCompany[] {
  const book = wb(headings, rows);
  const { mapping } = suggestColumnMapping('gst', headings);
  return parseGstSheetWithMapping(book, 'All Data', mapping).companies.map(
    (c) => ({
      userId: c.userId,
      companyName: c.companyName,
      phone: c.phone,
      referenceNumber: c.referenceNumber,
      remark: c.remark,
      totalReceived: c.totalReceived,
      filings: c.filings,
    })
  );
}

function gstCo(ledger: LedgerState, id: string) {
  return ledger.gstClients.find((c) => c.id === id)!;
}

describe('GST update — blank / absent charges keep saved values', () => {
  it('blank Fees / Interest / Tax cells leave the month, payments and totals untouched', () => {
    const ledger = golden();
    const before = JSON.stringify(gstCo(ledger, 'gst-gold-pay'));
    const totalsBefore = computeGstClientTotals(gstCo(ledger, 'gst-gold-pay'));
    const incoming = gstIncoming(GST_HEADINGS, [
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', '', '', ''],
    ]);
    const rep = applyGstImportToLedger(ledger, incoming, UPDATE);
    expect(rep.filingsUpdated).toBe(1);
    const co = gstCo(ledger, 'gst-gold-pay');
    const apr = co.filings['Apr 2025'];
    expect(apr.fees).toBe(500);
    expect(apr.interest).toBe(10);
    expect(apr.tax).toBe(50);
    expect(apr.total).toBe(560);
    expect(apr.payments).toHaveLength(2);
    expect(computeGstFilingReceived(apr)).toBe(250);
    expect(computeGstClientTotals(co)).toEqual(totalsBefore);
    // company record is byte-identical except possibly updatedAt
    const strip = (s: string) => s.replace(/"updatedAt":"[^"]*"/, '');
    expect(strip(JSON.stringify(co))).toBe(strip(before));
  });

  it('a file with no Fees / Interest / Tax columns at all changes nothing in the month', () => {
    const ledger = golden();
    const before = JSON.stringify(
      gstCo(ledger, 'gst-gold-legacy').filings['Apr 2025']
    );
    const incoming = gstIncoming(
      ['Month', 'Company Name', 'User ID'],
      [['Apr 2025', 'Golden Legacy Traders', 'gold.legacy']]
    );
    applyGstImportToLedger(ledger, incoming, UPDATE);
    expect(
      JSON.stringify(gstCo(ledger, 'gst-gold-legacy').filings['Apr 2025'])
    ).toBe(before);
  });

  it('unparseable text ("N/A") is treated as blank, not as 0', () => {
    const ledger = golden();
    const incoming = gstIncoming(GST_HEADINGS, [
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 'N/A', 'n/a', '-x-'],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const apr = gstCo(ledger, 'gst-gold-pay').filings['Apr 2025'];
    expect([apr.fees, apr.interest, apr.tax, apr.total]).toEqual([500, 10, 50, 560]);
  });

  it('partial row: only the supplied charge changes, the rest keep their saved values', () => {
    const ledger = golden();
    const incoming = gstIncoming(GST_HEADINGS, [
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 600, '', ''],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = gstCo(ledger, 'gst-gold-pay');
    const apr = co.filings['Apr 2025'];
    expect(apr.fees).toBe(600);
    expect(apr.interest).toBe(10); // kept
    expect(apr.tax).toBe(50); // kept
    expect(apr.total).toBe(660);
    expect(apr.payments).toHaveLength(2);
    expect(computeGstFilingOutstanding(apr)).toBe(410);
    expect(co.totalReceived).toBe(350);
  });

  it('an explicit 0 DOES update the value to zero (payments still preserved)', () => {
    const ledger = golden();
    const incoming = gstIncoming(GST_HEADINGS, [
      // fees typed 0, interest typed 0, tax blank → tax kept
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 0, 0, ''],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = gstCo(ledger, 'gst-gold-pay');
    const apr = co.filings['Apr 2025'];
    expect(apr.fees).toBe(0);
    expect(apr.interest).toBe(0);
    expect(apr.tax).toBe(50); // blank → kept
    expect(apr.total).toBe(50);
    expect(apr.payments).toHaveLength(2);
    expect(computeGstFilingReceived(apr)).toBe(250);
    expect(co.totalReceived).toBe(350);
  });

  it('all three typed as 0 zeroes the charges of that month only', () => {
    const ledger = golden();
    const incoming = gstIncoming(GST_HEADINGS, [
      ['May 2025', 'Golden Payment Lines Co', 'gold.pay', 0, 0, 0],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = gstCo(ledger, 'gst-gold-pay');
    expect(co.filings['May 2025'].total).toBe(0);
    expect(co.filings['May 2025'].payments).toHaveLength(1);
    // Apr untouched
    expect(co.filings['Apr 2025'].total).toBe(560);
  });

  it('legacy callers without blankFields: 0 never erases a saved charge, a real value wins', () => {
    const ledger = golden();
    applyGstImportToLedger(
      ledger,
      [
        {
          userId: 'gold.pay',
          companyName: 'Golden Payment Lines Co',
          phone: '',
          referenceNumber: '',
          remark: '',
          totalReceived: 0,
          filings: { 'Apr 2025': { fees: 0, interest: 0, tax: 0 } },
        },
      ],
      UPDATE
    );
    const apr = gstCo(ledger, 'gst-gold-pay').filings['Apr 2025'];
    expect([apr.fees, apr.interest, apr.tax, apr.total]).toEqual([500, 10, 50, 560]);

    applyGstImportToLedger(
      ledger,
      [
        {
          userId: 'gold.pay',
          companyName: 'Golden Payment Lines Co',
          phone: '',
          referenceNumber: '',
          remark: '',
          totalReceived: 0,
          filings: { 'Apr 2025': { fees: 700, interest: 0, tax: 0 } },
        },
      ],
      UPDATE
    );
    const after = gstCo(ledger, 'gst-gold-pay').filings['Apr 2025'];
    expect([after.fees, after.interest, after.tax, after.total]).toEqual([700, 10, 50, 760]);
  });

  it('legacy-pool month keeps its scalar received when charges are blank or changed', () => {
    const ledger = golden();
    applyGstImportToLedger(
      ledger,
      gstIncoming(GST_HEADINGS, [
        ['Apr 2025', 'Golden Legacy Traders', 'gold.legacy', 450, '', ''],
      ]),
      UPDATE
    );
    const co = gstCo(ledger, 'gst-gold-legacy');
    expect(co.filings['Apr 2025'].fees).toBe(450);
    expect(co.filings['Apr 2025'].interest).toBe(20);
    expect(co.filings['Apr 2025'].received).toBe(300);
    expect(co.filings['Apr 2025'].payments).toBeUndefined();
    expect(co.totalReceived).toBe(700);
  });

  it('new months / new companies still import their values as before', () => {
    const ledger = golden();
    const rep = applyGstImportToLedger(
      ledger,
      gstIncoming(GST_HEADINGS, [
        ['Aug 2025', 'Golden Payment Lines Co', 'gold.pay', 50, 0, 5],
        ['Apr 2025', 'Brand New Co', 'brand.new', '', '', ''],
      ]),
      UPDATE
    );
    expect(rep.filingsAdded).toBe(2);
    const aug = gstCo(ledger, 'gst-gold-pay').filings['Aug 2025'];
    expect([aug.fees, aug.interest, aug.tax, aug.total]).toEqual([50, 0, 5, 55]);
    expect(
      ledger.gstClients.find((c) => c.userId === 'brand.new')!.filings['Apr 2025']
        .total
    ).toBe(0);
  });

  it('every company total is unchanged when all charge cells are blank', () => {
    const ledger = golden();
    const before = ledger.gstClients.map((c) => [c.id, computeGstClientTotals(c)]);
    const incoming = gstIncoming(
      GST_HEADINGS,
      ledger.gstClients.flatMap((c) =>
        Object.keys(c.filings).map((m) => [m, c.companyName, c.userId, '', '', ''])
      )
    );
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const after = ledger.gstClients.map((c) => [c.id, computeGstClientTotals(c)]);
    expect(after).toEqual(before);
  });
});

/* ================================================================== */
/* 2. Direct routes — blank vs explicit zero                           */
/* ================================================================== */

function itLedger(): LedgerState {
  return {
    assessmentYears: ['AY 2024-25', 'AY 2025-26'],
    gstMonths: [],
    gstClients: [],
    clients: [
      {
        id: 'cli-d-1',
        name: 'Direct One',
        pan: 'ZZZPZ3001Z',
        phone: '9000050001',
        referenceNumber: '',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
        filings: {
          'AY 2024-25': {
            assessmentYear: 'AY 2024-25',
            filingDate: '2024-08-01',
            fees: 800,
            received: 800,
            balance: 0,
            paymentType: 'Cash',
            paymentReceiveDate: '2024-08-05',
          },
          'AY 2025-26': {
            assessmentYear: 'AY 2025-26',
            filingDate: '2025-07-01',
            fees: 1000,
            received: 400,
            balance: 600,
            paymentType: 'UPI',
            paymentReceiveDate: '2025-08-10',
          },
        },
      },
    ],
  };
}

/**
 * What POST /api/import/it does with a body: JSON over the wire, per-filing
 * numeric clamp, and the flags read by readDirectItFilingFlags (the exact
 * helper the route calls). Mirrors server.ts field-for-field.
 */
function throughDirectItRoute(clientsFromBrowser: unknown[]): ParsedItClient[] {
  const wire = JSON.parse(JSON.stringify(clientsFromBrowser)) as Array<
    Record<string, unknown>
  >;
  return wire.map((c) => ({
    pan: String(c.pan),
    name: String(c.name || c.pan),
    phone: String(c.phone || ''),
    otherMobiles: '',
    nameVariants: '',
    filings: Object.fromEntries(
      Object.entries((c.filings || {}) as Record<string, Record<string, unknown>>).map(
        ([ay, f]) => [
          ay,
          {
            assessmentYear: ay,
            filingDate: String(f.filingDate || ''),
            fees: Math.max(0, Number(f.fees) || 0),
            received: Math.max(0, Number(f.received) || 0),
            outstanding: null,
            paymentType: String(f.paymentType || ''),
            paymentReceiveDate: String(f.paymentReceiveDate || ''),
            ...readDirectItFilingFlags(f),
            sourceRow: 0,
          },
        ]
      )
    ),
  }));
}

function filingOf(ledger: LedgerState, ay: string) {
  return ledger.clients[0].filings[ay];
}

describe('direct IT route — flag reader', () => {
  it('keeps only whitelisted field names, de-duplicated', () => {
    expect(readBlankFields(['fees', 'received', 'fees', 'evil', 5, null], ['fees', 'received'] as const)).toEqual(['fees', 'received']);
  });
  it('drops malformed hints so the safe fallback applies', () => {
    expect(readBlankFields('fees', ['fees'] as const)).toBeUndefined();
    expect(readBlankFields(undefined, ['fees'] as const)).toBeUndefined();
    expect(readDirectItFilingFlags({})).toEqual({});
    expect(readDirectItFilingFlags(null)).toEqual({});
    expect(readDirectItFilingFlags({ blankFields: 'x' })).toEqual({});
  });
  it('updateOnly is honoured only as literal true', () => {
    expect(readUpdateOnly(true)).toBe(true);
    expect(readUpdateOnly('true')).toBe(false);
    expect(readUpdateOnly(1)).toBe(false);
    expect(readDirectItFilingFlags({ updateOnly: 'yes' })).toEqual({});
    expect(readDirectItFilingFlags({ blankFields: ['fees'], updateOnly: true })).toEqual({
      blankFields: ['fees'],
      updateOnly: true,
    });
  });
  it('GST flag reader whitelists fees / interest / tax only', () => {
    expect(readDirectGstFilingFlags({ blankFields: ['fees', 'tax', 'total', 'x'] })).toEqual({
      blankFields: ['fees', 'tax'],
    });
    expect(readDirectGstFilingFlags({})).toEqual({});
  });
});

describe('direct IT route — blank vs typed zero (All Data parser)', () => {
  const H = ['Assessment Year', 'Client ID', 'Name', 'Amount Billed', 'Received'];
  async function run(rows: unknown[][]) {
    const preview = await parseImport(
      new File([], 'x.xlsx'),
      { allData: true, clientSummary: false },
      wb(H, rows)
    );
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(preview.clients), UPDATE);
    return ledger;
  }

  it('blank Amount Billed and Received keep the saved amounts', async () => {
    const ledger = await run([['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', '', '']]);
    const f = filingOf(ledger, 'AY 2025-26');
    expect([f.fees, f.received, f.balance]).toEqual([1000, 400, 600]);
    expect(f.paymentType).toBe('UPI');
  });

  it('typed 0 / 0 updates the saved amounts to zero', async () => {
    const ledger = await run([['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', 0, 0]]);
    const f = filingOf(ledger, 'AY 2025-26');
    expect([f.fees, f.received, f.balance]).toEqual([0, 0, 0]);
  });

  it('typed 0 in one cell and blank in the other changes only the typed one', async () => {
    const ledger = await run([['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', '', 0]]);
    const f = filingOf(ledger, 'AY 2025-26');
    expect(f.fees).toBe(1000); // blank → kept
    expect(f.received).toBe(0); // typed 0 → applied
    expect(f.balance).toBe(1000);
  });

  it('blank Amount Billed with a Received value keeps saved fees (no "fees = received" overwrite)', async () => {
    const ledger = await run([['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', '', 300]]);
    const f = filingOf(ledger, 'AY 2025-26');
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(300);
    expect(f.balance).toBe(700);
  });

  it('duplicate rows are blank only when every row was blank', async () => {
    const ledger = await run([
      ['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', '', ''],
      ['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', 200, 0],
    ]);
    const f = filingOf(ledger, 'AY 2025-26');
    expect(f.fees).toBe(200);
    expect(f.received).toBe(0);
  });

  it('blank Payment Mode never overwrites a saved mode with the derived "Pending"; a real mode still updates', async () => {
    const heads = [...H, 'Payment Mode'];
    const go = async (mode: unknown) => {
      const preview = await parseImport(
        new File([], 'x.xlsx'),
        { allData: true, clientSummary: false },
        wb(heads, [['AY 2025-26', 'ZZZPZ3001Z', 'Direct One', 1000, 0, mode]])
      );
      const ledger = itLedger();
      applyItImportToLedger(ledger, throughDirectItRoute(preview.clients), UPDATE);
      return filingOf(ledger, 'AY 2025-26');
    };
    expect((await go('')).paymentType).toBe('UPI'); // blank → kept
    expect((await go('Cash')).paymentType).toBe('Cash'); // typed → applied
  });

  it('a brand-new filing keeps the derived default payment mode', async () => {
    const preview = await parseImport(
      new File([], 'x.xlsx'),
      { allData: true, clientSummary: false },
      wb(H, [['AY 2023-24', 'ZZZPZ3001Z', 'Direct One', 100, 0]])
    );
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(preview.clients), UPDATE);
    expect(filingOf(ledger, 'AY 2023-24').paymentType).toBe('Pending');
  });

  it('a brand-new filing is still created with its values (and fees = received if billed blank)', async () => {
    const preview = await parseImport(
      new File([], 'x.xlsx'),
      { allData: true, clientSummary: false },
      wb(H, [['AY 2023-24', 'ZZZPZ3001Z', 'Direct One', '', 250]])
    );
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(preview.clients), UPDATE);
    const f = filingOf(ledger, 'AY 2023-24');
    expect([f.fees, f.received, f.balance]).toEqual([250, 250, 0]);
  });
});

describe('direct IT route — blank vs typed zero (classic row ledger)', () => {
  const H = [
    'Sl n', 'Name', 'Pan', 'Passwards', 'Filing da', 'Mob No', 'Amou', 'Receive',
    'Balanc', 'Bank/Ca', 'Date', '%', 'Rference', 'Company Name',
  ];
  function run(row: unknown[]) {
    const book = wb(H, [row], 'AY 2025-26');
    const classic = parseClassicItRowWorkbook(book);
    expect(classic?.clients.length).toBe(1);
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(classic!.clients), UPDATE);
    return ledger;
  }

  it('blank Amou / Receive keep saved amounts', () => {
    const f = filingOf(run([1, 'Direct One', 'ZZZPZ3001Z', '', '', '', '', '', '', '', '', '', '', '']), 'AY 2025-26');
    expect([f.fees, f.received, f.balance]).toEqual([1000, 400, 600]);
  });

  it('typed 0 in Amou / Receive updates to zero', () => {
    const f = filingOf(run([1, 'Direct One', 'ZZZPZ3001Z', '', '', '', 0, 0, '', '', '', '', '', '']), 'AY 2025-26');
    expect([f.fees, f.received, f.balance]).toEqual([0, 0, 0]);
  });
});

describe('direct IT route — blank vs typed zero (wide year sheet / permissive)', () => {
  const H = ['Name', 'PAN', 'Mob No', 'AY 2024-25', 'Recd', 'AY 2025-26', 'Recd'];

  function runWide(row: unknown[]) {
    const book = wb(H, [row], 'Ledger');
    const wide = parseWideYearWorkbook(book);
    expect(wide?.clients.length).toBe(1);
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(wide!.clients), UPDATE);
    return ledger;
  }

  it('typed 0 / 0 in a year updates that EXISTING filing to zero; the blank year is untouched', () => {
    const ledger = runWide(['Direct One', 'ZZZPZ3001Z', '', 0, 0, '', '']);
    const f24 = filingOf(ledger, 'AY 2024-25');
    expect([f24.fees, f24.received, f24.balance]).toEqual([0, 0, 0]);
    const f25 = filingOf(ledger, 'AY 2025-26');
    expect([f25.fees, f25.received, f25.balance]).toEqual([1000, 400, 600]);
    expect(f25.paymentType).toBe('UPI');
  });

  it('blank fees with a received value keeps saved fees', () => {
    const ledger = runWide(['Direct One', 'ZZZPZ3001Z', '', '', '', '', 300]);
    const f = filingOf(ledger, 'AY 2025-26');
    expect([f.fees, f.received, f.balance]).toEqual([1000, 300, 700]);
  });

  it('typed zeros never fabricate a year the client does not have', () => {
    const book = wb(H, [['Brand New', 'ZZZPZ3099Z', '', 0, 0, 0, 0]], 'Ledger');
    const wide = parseWideYearWorkbook(book)!;
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(wide.clients), UPDATE);
    const created = ledger.clients.find((c) => c.pan === 'ZZZPZ3099Z')!;
    expect(created).toBeDefined();
    expect(Object.keys(created.filings)).toEqual([]);
  });

  it('typed zeros on an existing client do not create a missing year either', () => {
    const ledger = itLedger();
    delete ledger.clients[0].filings['AY 2024-25'];
    const wide = parseWideYearWorkbook(
      wb(H, [['Direct One', 'ZZZPZ3001Z', '', 0, 0, '', '']], 'Ledger')
    )!;
    applyItImportToLedger(ledger, throughDirectItRoute(wide.clients), UPDATE);
    expect(Object.keys(ledger.clients[0].filings)).toEqual(['AY 2025-26']);
  });

  it('permissive catch-all (year columns) behaves the same', () => {
    // A heading row the wide parser rejects (only one year column) falls to
    // the permissive per-row logic.
    const clients = parsePermissiveItWorkbook(
      wb(
        ['Assessment Year', 'Name', 'PAN', 'Fees', 'Received'],
        [['AY 2025-26', 'Direct One', 'ZZZPZ3001Z', 0, '']],
        'Ledger'
      )
    );
    const ledger = itLedger();
    applyItImportToLedger(ledger, throughDirectItRoute(clients), UPDATE);
    const f = filingOf(ledger, 'AY 2025-26');
    expect(f.fees).toBe(0); // typed 0 applied
    expect(f.received).toBe(400); // blank kept
    expect(f.balance).toBe(0);
  });
});

describe('direct GST route — blank vs typed zero', () => {
  const H = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax'];

  /** Mirrors server.ts /api/import/gst for one parsed company set. */
  function throughDirectGstRoute(
    companies: ReturnType<typeof parseGstAllData>['companies']
  ): IncomingGstCompany[] {
    const wire = JSON.parse(JSON.stringify(companies)) as typeof companies;
    return wire.map((c) => ({
      userId: c.userId,
      companyName: c.companyName,
      phone: c.phone,
      referenceNumber: c.referenceNumber,
      remark: c.remark,
      totalReceived: Math.max(0, Number(c.totalReceived) || 0),
      filings: Object.fromEntries(
        Object.entries(c.filings).map(([m, f]) => {
          const fees = Math.max(0, Number(f.fees) || 0);
          const interest = Math.max(0, Number(f.interest) || 0);
          const tax = Math.max(0, Number(f.tax) || 0);
          return [
            m,
            {
              fees,
              interest,
              tax,
              total: Math.max(0, Number(f.total) || fees + interest + tax),
              ...readDirectGstFilingFlags(f),
            },
          ];
        })
      ),
    }));
  }

  function run(rows: unknown[][], headings = H) {
    const preview = parseGstAllData(wb(headings, rows));
    const ledger = golden();
    applyGstImportToLedger(ledger, throughDirectGstRoute(preview.companies), UPDATE);
    return ledger;
  }

  it('blank cells keep saved charges, payments and company received', () => {
    const ledger = run([['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', '', '', '']]);
    const co = gstCo(ledger, 'gst-gold-pay');
    const apr = co.filings['Apr 2025'];
    expect([apr.fees, apr.interest, apr.tax, apr.total]).toEqual([500, 10, 50, 560]);
    expect(apr.payments).toHaveLength(2);
    expect(co.totalReceived).toBe(350);
  });

  it('absent charge columns keep saved charges', () => {
    const ledger = run(
      [['Apr 2025', 'Golden Payment Lines Co', 'gold.pay']],
      ['Month', 'Company Name', 'User ID']
    );
    const apr = gstCo(ledger, 'gst-gold-pay').filings['Apr 2025'];
    expect([apr.fees, apr.interest, apr.tax, apr.total]).toEqual([500, 10, 50, 560]);
  });

  it('typed 0 updates that charge to zero; payments preserved', () => {
    const ledger = run([['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 0, 0, '']]);
    const apr = gstCo(ledger, 'gst-gold-pay').filings['Apr 2025'];
    expect([apr.fees, apr.interest, apr.tax, apr.total]).toEqual([0, 0, 50, 50]);
    expect(apr.payments).toHaveLength(2);
  });

  it('all three typed 0 zeroes the month charges', () => {
    const ledger = run([['May 2025', 'Golden Payment Lines Co', 'gold.pay', 0, 0, 0]]);
    const may = gstCo(ledger, 'gst-gold-pay').filings['May 2025'];
    expect(may.total).toBe(0);
    expect(may.payments).toHaveLength(1);
  });

  it('forged / malformed blankFields cannot erase anything (falls back to safe rule)', () => {
    const preview = parseGstAllData(
      wb(H, [['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 0, 0, 0]])
    );
    const wire = JSON.parse(JSON.stringify(preview.companies));
    (wire[0].filings['Apr 2025'] as Record<string, unknown>).blankFields = 'nonsense';
    const incoming = throughDirectGstRoute(wire);
    expect(incoming[0].filings['Apr 2025'].blankFields).toBeUndefined();
    const ledger = golden();
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const apr = gstCo(ledger, 'gst-gold-pay').filings['Apr 2025'];
    expect([apr.fees, apr.interest, apr.tax, apr.total]).toEqual([500, 10, 50, 560]);
  });
});
