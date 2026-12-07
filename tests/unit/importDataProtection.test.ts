/**
 * Phase 0 regression tests — import "update" must never destroy saved data.
 *
 *  R1  GST update used to drop a month's payments[] / received and overwrite
 *      the company totalReceived with 0 when the Total Recd column was absent.
 *  R2  IT update used to overwrite saved fees / received / dates / payment type
 *      with 0 or blank when the cells (or columns) were empty.
 *
 * Synthetic data only. Never touches data/ledger.json, data/auth.json or any DB.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { LedgerState } from '../../src/types/ledger.ts';
import { suggestColumnMapping } from '../../src/import/columnMapping.ts';
import { parseItSheetWithMapping } from '../../src/import/itMappedParse.ts';
import { parseGstSheetWithMapping } from '../../src/import/gstMappedParse.ts';
import {
  applyGstImportToLedger,
  applyItImportToLedger,
  type IncomingGstCompany,
} from '../../src/import/applyImportToLedger.ts';
import {
  computeClientTotals,
  computeGstClientTotals,
  computeGstFilingOutstanding,
  computeGstFilingReceived,
} from '../../src/utils/ledgerUtils.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_FIXTURE = path.join(
  here,
  '..',
  'fixtures',
  'golden',
  'synthetic-financial-ledger.json'
);

const UPDATE = { mode: 'merge', onConflict: 'update' } as const;
const SKIP = { mode: 'merge', onConflict: 'skip' } as const;

function loadGolden(): LedgerState {
  return JSON.parse(fs.readFileSync(GOLDEN_FIXTURE, 'utf-8')) as LedgerState;
}

function sheet(headings: string[], rows: unknown[][]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('All Data');
  ws.addRow(headings);
  for (const r of rows) ws.addRow(r);
  return wb;
}

const IT_FULL = [
  'Assessment Year',
  'Client ID',
  'Name',
  'Filing Date',
  'Amount Billed',
  'Received',
  'Outstanding',
  'Payment Mode',
  'Payment Date',
];

function parseIt(headings: string[], rows: unknown[][]) {
  const wb = sheet(headings, rows);
  const { mapping } = suggestColumnMapping('it', headings);
  return parseItSheetWithMapping(wb, 'All Data', mapping).clients;
}

function seededItLedger(): LedgerState {
  return {
    assessmentYears: ['AY 2024-25', 'AY 2025-26'],
    gstMonths: [],
    gstClients: [],
    clients: [
      {
        id: 'cli-prot-1',
        name: 'Protect One',
        pan: 'ZZZPZ2001Z',
        phone: '9000040001',
        referenceNumber: 'P-REF',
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
            mobile: '9000040099',
            reference: 'P-YR-REF',
            companyName: 'Protect One Traders',
          },
        },
      },
      {
        id: 'cli-prot-2',
        name: 'Protect Two',
        pan: 'ZZZPZ2002Z',
        phone: '',
        referenceNumber: '',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
        filings: {
          'AY 2025-26': {
            assessmentYear: 'AY 2025-26',
            filingDate: '',
            fees: 500,
            received: 100,
            balance: 400,
            paymentType: '',
            paymentReceiveDate: '',
          },
        },
      },
    ],
  };
}

describe('R2 — IT import update never erases saved values with blanks', () => {
  it('blank cells in mapped columns keep fees, received, balance, dates and payment type', () => {
    const ledger = seededItLedger();
    const clients = parseIt(IT_FULL, [
      ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', '', '', '', '', '', ''],
    ]);
    const rep = applyItImportToLedger(ledger, clients, UPDATE);
    expect(rep.filingsUpdated).toBe(1);

    const f = ledger.clients[0].filings['AY 2025-26'];
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(400);
    expect(f.balance).toBe(600);
    expect(f.filingDate).toBe('2025-07-01');
    expect(f.paymentType).toBe('UPI');
    expect(f.paymentReceiveDate).toBe('2025-08-10');
    expect(f.mobile).toBe('9000040099');
    expect(f.reference).toBe('P-YR-REF');
    expect(f.companyName).toBe('Protect One Traders');
    expect(computeClientTotals(ledger.clients[0])).toEqual({
      totalReceived: 1200,
      outstandingTotal: 600,
    });
  });

  it('a file without the money / date columns at all changes nothing financial', () => {
    const ledger = seededItLedger();
    const before = JSON.stringify(ledger.clients[0].filings);
    const clients = parseIt(
      ['Assessment Year', 'Client ID', 'Name'],
      [
        ['AY 2024-25', 'ZZZPZ2001Z', 'Protect One'],
        ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One'],
      ]
    );
    applyItImportToLedger(ledger, clients, UPDATE);
    expect(JSON.stringify(ledger.clients[0].filings)).toBe(before);
  });

  it('unparseable amount text ("N/A") is treated as blank, not as 0', () => {
    const ledger = seededItLedger();
    const clients = parseIt(IT_FULL, [
      ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', 'not a date', 'N/A', 'n/a', '', '', ''],
    ]);
    applyItImportToLedger(ledger, clients, UPDATE);
    const f = ledger.clients[0].filings['AY 2025-26'];
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(400);
    expect(f.balance).toBe(600);
    expect(f.filingDate).toBe('2025-07-01');
  });

  it('real values in the file still update; untouched fields stay', () => {
    const ledger = seededItLedger();
    const clients = parseIt(IT_FULL, [
      // fees changed, received blank, new payment date only
      ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', '', 1500, '', '', '', '2025-09-01'],
    ]);
    applyItImportToLedger(ledger, clients, UPDATE);
    const f = ledger.clients[0].filings['AY 2025-26'];
    expect(f.fees).toBe(1500);
    expect(f.received).toBe(400); // blank → kept
    expect(f.balance).toBe(1100); // recomputed from the merged amounts
    expect(f.paymentReceiveDate).toBe('2025-09-01');
    expect(f.filingDate).toBe('2025-07-01'); // blank → kept
    expect(f.paymentType).toBe('UPI'); // blank → kept
  });

  it('an explicit 0 typed in the file is a value and DOES overwrite', () => {
    const ledger = seededItLedger();
    const clients = parseIt(IT_FULL, [
      ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', '', 1000, 0, '', '', ''],
    ]);
    applyItImportToLedger(ledger, clients, UPDATE);
    const f = ledger.clients[0].filings['AY 2025-26'];
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(0);
    expect(f.balance).toBe(1000);
  });

  it('full-value rows replace existing values (normal correction still works)', () => {
    const ledger = seededItLedger();
    const clients = parseIt(IT_FULL, [
      ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', '2025-07-02', 1200, 1200, 0, 'Cash', '2025-07-10'],
    ]);
    applyItImportToLedger(ledger, clients, UPDATE);
    const f = ledger.clients[0].filings['AY 2025-26'];
    expect(f.fees).toBe(1200);
    expect(f.received).toBe(1200);
    expect(f.balance).toBe(0);
    expect(f.filingDate).toBe('2025-07-02');
    expect(f.paymentType).toBe('Cash');
    expect(f.paymentReceiveDate).toBe('2025-07-10');
  });

  it('legacy callers without blankFields: 0 / "" never erase positive/non-empty saved values', () => {
    const ledger = seededItLedger();
    applyItImportToLedger(
      ledger,
      [
        {
          pan: 'ZZZPZ2001Z',
          name: 'Protect One',
          phone: '',
          otherMobiles: '',
          nameVariants: '',
          filings: {
            'AY 2025-26': {
              assessmentYear: 'AY 2025-26',
              filingDate: '',
              fees: 0,
              received: 0,
              outstanding: null,
              paymentType: '',
              paymentReceiveDate: '',
              sourceRow: 0,
            },
          },
        },
      ],
      UPDATE
    );
    const f = ledger.clients[0].filings['AY 2025-26'];
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(400);
    expect(f.balance).toBe(600);
    expect(f.filingDate).toBe('2025-07-01');
    expect(f.paymentType).toBe('UPI');
    expect(f.paymentReceiveDate).toBe('2025-08-10');

    // …while a real incoming value still wins.
    applyItImportToLedger(
      ledger,
      [
        {
          pan: 'ZZZPZ2001Z',
          name: 'Protect One',
          phone: '',
          otherMobiles: '',
          nameVariants: '',
          filings: {
            'AY 2025-26': {
              assessmentYear: 'AY 2025-26',
              filingDate: '',
              fees: 1100,
              received: 0,
              outstanding: null,
              paymentType: '',
              paymentReceiveDate: '',
              sourceRow: 0,
            },
          },
        },
      ],
      UPDATE
    );
    const g = ledger.clients[0].filings['AY 2025-26'];
    expect(g.fees).toBe(1100);
    expect(g.received).toBe(400);
    expect(g.balance).toBe(700);
  });

  it('other years, other clients and "skip" policy are untouched', () => {
    const ledger = seededItLedger();
    const snapshotOther = JSON.stringify([
      ledger.clients[0].filings['AY 2024-25'],
      ledger.clients[1],
    ]);
    const clients = parseIt(IT_FULL, [
      ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', '', '', '', '', '', ''],
    ]);
    applyItImportToLedger(ledger, clients, UPDATE);
    expect(
      JSON.stringify([
        ledger.clients[0].filings['AY 2024-25'],
        ledger.clients[1],
      ])
    ).toBe(snapshotOther);

    const skipLedger = seededItLedger();
    // (A client's own updatedAt is refreshed by name/contact merging — existing
    // behaviour, out of scope; the filings are what "skip" must protect.)
    const filingsOf = (l: LedgerState) =>
      JSON.stringify(l.clients.map((c) => c.filings));
    const before = filingsOf(skipLedger);
    const rep = applyItImportToLedger(
      skipLedger,
      parseIt(IT_FULL, [
        ['AY 2025-26', 'ZZZPZ2001Z', 'Protect One', '', 1, 1, 0, 'x', '2025-01-01'],
      ]),
      SKIP
    );
    expect(rep.filingsSkipped).toBe(1);
    expect(filingsOf(skipLedger)).toBe(before);
  });

  it('new filings for an existing client are still added normally', () => {
    const ledger = seededItLedger();
    const clients = parseIt(IT_FULL, [
      ['AY 2023-24', 'ZZZPZ2001Z', 'Protect One', '2023-08-01', 300, 300, 0, 'Cash', '2023-08-02'],
    ]);
    const rep = applyItImportToLedger(ledger, clients, UPDATE);
    expect(rep.filingsAdded).toBe(1);
    expect(ledger.clients[0].filings['AY 2023-24'].fees).toBe(300);
  });
});

/* ------------------------------------------------------------------ */

const GST_NO_RECD_COLUMN = [
  'Month',
  'Company Name',
  'User ID',
  'Fees',
  'Interest',
  'Tax',
];

const GST_WITH_RECD_COLUMN = [...GST_NO_RECD_COLUMN, 'Total', 'Total Recd'];

function parseGstToIncoming(
  headings: string[],
  rows: unknown[][]
): IncomingGstCompany[] {
  const wb = sheet(headings, rows);
  const { mapping } = suggestColumnMapping('gst', headings);
  const parsed = parseGstSheetWithMapping(wb, 'All Data', mapping);
  return parsed.companies.map((c) => ({
    userId: c.userId,
    companyName: c.companyName,
    phone: c.phone,
    referenceNumber: c.referenceNumber,
    remark: c.remark,
    totalReceived: c.totalReceived,
    filings: c.filings,
  }));
}

describe('R1 — GST import update never drops payments or zeroes totals', () => {
  it('payment-line company: charges update, payments[] / received / totals survive', () => {
    const ledger = loadGolden();
    const before = computeGstClientTotals(
      ledger.gstClients.find((c) => c.id === 'gst-gold-pay')!
    );
    const incoming = parseGstToIncoming(GST_NO_RECD_COLUMN, [
      // same charges as the saved Apr 2025 month; no Total Recd column at all
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 500, 10, 50],
    ]);
    expect(incoming[0].totalReceived).toBe(0); // the trap: absent column ⇒ 0

    const rep = applyGstImportToLedger(ledger, incoming, UPDATE);
    expect(rep.filingsUpdated).toBe(1);

    const co = ledger.gstClients.find((c) => c.id === 'gst-gold-pay')!;
    const apr = co.filings['Apr 2025'];
    expect(apr.payments).toHaveLength(2);
    expect(apr.payments!.map((p) => p.id)).toEqual([
      'gold-pay-a1',
      'gold-pay-a2',
    ]);
    expect(apr.payments![0].reference).toBe('GOLD-UTR-100');
    expect(apr.payments![1].idempotencyKey).toBe('gold-idem-a2');
    expect(computeGstFilingReceived(apr)).toBe(250);
    expect(co.totalReceived).toBe(350);
    expect(computeGstClientTotals(co)).toEqual(before);
    // The other month was not in the file and is untouched.
    expect(co.filings['May 2025'].payments).toHaveLength(1);
  });

  it('changed charges recompute the total but keep the payments and outstanding stays right', () => {
    const ledger = loadGolden();
    const incoming = parseGstToIncoming(GST_NO_RECD_COLUMN, [
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 600, 10, 50],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = ledger.gstClients.find((c) => c.id === 'gst-gold-pay')!;
    const apr = co.filings['Apr 2025'];
    expect(apr.total).toBe(660);
    expect(apr.payments).toHaveLength(2);
    expect(computeGstFilingReceived(apr)).toBe(250);
    expect(computeGstFilingOutstanding(apr)).toBe(410);
    expect(co.totalReceived).toBe(350);
    expect(computeGstClientTotals(co).totalReceived).toBe(350);
  });

  it('mixed company keeps its unallocated amount and payment lines', () => {
    const ledger = loadGolden();
    const incoming = parseGstToIncoming(GST_NO_RECD_COLUMN, [
      ['Jun 2025', 'Golden Mixed Mode Co', 'gold.mixed', 200, 5, 20],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = ledger.gstClients.find((c) => c.id === 'gst-gold-mixed')!;
    expect(co.unallocatedReceived).toBe(20);
    expect(co.totalReceived).toBe(100);
    expect(co.filings['Jun 2025'].payments).toHaveLength(1);
    expect(computeGstClientTotals(co).totalReceived).toBe(100);
  });

  it('legacy-pool company: saved month received and company total survive an absent Total Recd column', () => {
    const ledger = loadGolden();
    const before = computeGstClientTotals(
      ledger.gstClients.find((c) => c.id === 'gst-gold-legacy')!
    );
    const incoming = parseGstToIncoming(GST_NO_RECD_COLUMN, [
      ['Apr 2025', 'Golden Legacy Traders', 'gold.legacy', 400, 20, 80],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = ledger.gstClients.find((c) => c.id === 'gst-gold-legacy')!;
    expect(co.filings['Apr 2025'].received).toBe(300);
    expect(co.filings['Apr 2025'].payments).toBeUndefined();
    expect(co.totalReceived).toBe(700);
    expect(computeGstClientTotals(co)).toEqual(before);
  });

  it('legacy-pool company: a different positive Total Recd replaces the saved pool ONLY on an explicit choice', () => {
    const incoming = parseGstToIncoming(GST_WITH_RECD_COLUMN, [
      ['Apr 2025', 'Golden Legacy Traders', 'gold.legacy', 400, 20, 80, 500, 800],
    ]);
    expect(incoming[0].totalReceived).toBe(800);
    // Default: the saved amount is never silently replaced by a different file amount.
    const kept = loadGolden();
    applyGstImportToLedger(kept, incoming, UPDATE);
    expect(kept.gstClients.find((c) => c.id === 'gst-gold-legacy')!.totalReceived).toBe(700);
    // Explicit choice: the file's figure replaces it.
    const replaced = loadGolden();
    applyGstImportToLedger(replaced, incoming, UPDATE, { receivedChoice: 'file' });
    expect(replaced.gstClients.find((c) => c.id === 'gst-gold-legacy')!.totalReceived).toBe(800);
  });

  it('legacy-pool company: an explicit zero Total Recd never wipes a positive saved total', () => {
    const ledger = loadGolden();
    const incoming = parseGstToIncoming(GST_WITH_RECD_COLUMN, [
      ['Apr 2025', 'Golden Legacy Traders', 'gold.legacy', 400, 20, 80, 500, 0],
    ]);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    expect(
      ledger.gstClients.find((c) => c.id === 'gst-gold-legacy')!.totalReceived
    ).toBe(700);
  });

  it('payment-line company ignores a (stale) Total Recd figure from the file', () => {
    const ledger = loadGolden();
    const incoming = parseGstToIncoming(GST_WITH_RECD_COLUMN, [
      ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 500, 10, 50, 560, 9999],
    ]);
    expect(incoming[0].totalReceived).toBe(9999);
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const co = ledger.gstClients.find((c) => c.id === 'gst-gold-pay')!;
    expect(co.totalReceived).toBe(350);
    expect(computeGstClientTotals(co).totalReceived).toBe(350);
  });

  it('re-importing every saved month with identical charges leaves every company total unchanged', () => {
    const ledger = loadGolden();
    const before = ledger.gstClients.map((c) => [
      c.id,
      computeGstClientTotals(c),
    ]);
    const incoming: IncomingGstCompany[] = ledger.gstClients.map((c) => ({
      userId: c.userId,
      companyName: c.companyName,
      phone: c.phone || '',
      referenceNumber: c.referenceNumber || '',
      remark: c.remark || '',
      totalReceived: 0, // as produced by a file with no Total Recd column
      filings: Object.fromEntries(
        Object.entries(c.filings).map(([m, f]) => [
          m,
          { fees: f.fees, interest: f.interest, tax: f.tax },
        ])
      ),
    }));
    applyGstImportToLedger(ledger, incoming, UPDATE);
    const after = ledger.gstClients.map((c) => [
      c.id,
      computeGstClientTotals(c),
    ]);
    // Golden "edge" company stores total 120 for 100 fees; the import
    // recomputes total = fees+interest+tax, so it is the only legitimate delta.
    const strip = (rows: typeof before) =>
      rows.filter(([id]) => id !== 'gst-gold-edge');
    expect(strip(after)).toEqual(strip(before));
    const edge = ledger.gstClients.find((c) => c.id === 'gst-gold-edge')!;
    expect(edge.filings['Jun 2025'].payments).toHaveLength(1);
    expect(edge.totalReceived).toBe(150);
  });

  it('skip policy and brand-new companies/months are unaffected by the fix', () => {
    const ledger = loadGolden();
    const before = JSON.stringify(ledger.gstClients);
    const rep = applyGstImportToLedger(
      ledger,
      parseGstToIncoming(GST_NO_RECD_COLUMN, [
        ['Apr 2025', 'Golden Payment Lines Co', 'gold.pay', 1, 1, 1],
      ]),
      SKIP
    );
    expect(rep.filingsSkipped).toBe(1);
    expect(JSON.stringify(ledger.gstClients)).toBe(before);

    const rep2 = applyGstImportToLedger(
      ledger,
      parseGstToIncoming(GST_NO_RECD_COLUMN, [
        ['Aug 2025', 'Golden Payment Lines Co', 'gold.pay', 50, 0, 5],
        ['Apr 2025', 'Brand New Co', 'brand.new', 70, 0, 7],
      ]),
      UPDATE
    );
    expect(rep2.filingsAdded).toBe(2);
    expect(rep2.clientsCreated).toBe(1);
    expect(
      ledger.gstClients.find((c) => c.id === 'gst-gold-pay')!.filings['Apr 2025']
        .payments
    ).toHaveLength(2);
  });
});
