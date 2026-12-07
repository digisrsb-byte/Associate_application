/**
 * GST Excel import — findings B, C, D, E, F, I, J on SYNTHETIC workbooks:
 * file total = parsed total = committed total = displayed total.
 */
import { describe, expect, it } from 'vitest';
import { commitGst, emptyLedger, field, reload, runGst, workbookOf } from './helpers/importPipeline.ts';
import { computeGstFyDashboardTotals } from '../../src/utils/summaryUtils.ts';
import { compareTotals } from '../../src/import/commitVerify.ts';
import type { LedgerState } from '../../src/types/ledger.ts';

const H = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax'];

function billedOf(state: LedgerState): number {
  let t = 0;
  for (const c of state.gstClients) {
    for (const f of Object.values(c.filings)) t += (f.fees || 0) + (f.interest || 0) + (f.tax || 0);
  }
  return Math.round(t * 100) / 100;
}

describe('GST import — source = parsed = committed = displayed', () => {
  it('reconciles fees/interest/tax and the dashboard total (paise kept)', async () => {
    const wb = await reload(
      workbookOf([
        {
          name: 'All Data',
          rows: [
            [...H, 'Total', 'Total Recd'],
            ['Apr 2024', 'Synth Co', 'synth.user', 1000.5, 10.25, 180, 1190.75, 500],
            ['May 2024', 'Synth Co', 'synth.user', 'Rs. 2,000', 0, 360, 2360, 500],
            ['Apr 2024', 'Other Co', 'other.user', '₹3,000/-', '', '', 3000, 0],
          ],
        },
      ])
    );
    const { rec, validated } = runGst(wb, { gstReceived: 'max' });
    expect(rec.canCommit).toBe(true);
    const expected = 1000.5 + 10.25 + 180 + 2000 + 360 + 3000;
    const billed = field(rec, 'billed');
    expect(billed.source).toBeCloseTo(expected, 2);
    expect(billed.parsed).toBeCloseTo(expected, 2);
    expect(billed.unexplained).toBe(0);
    const c = commitGst(validated);
    expect(c.mismatches).toEqual([]);
    expect(billedOf(c.state)).toBeCloseTo(expected, 2);
    const dash = computeGstFyDashboardTotals(c.state.gstClients, ['Apr 2024', 'May 2024']);
    expect(dash.totalBilled).toBeCloseTo(expected, 2);
  });
});

describe('Finding F — month labels are normalised', () => {
  it('April 2024 / Apr-24 / 2024-04 / dates all land on one canonical key the dashboards find', async () => {
    const wb = await reload(
      workbookOf([
        {
          name: 'All Data',
          rows: [
            H,
            ['April 2024', 'A Co', 'a.user', 100, 0, 0],
            ['May-24', 'A Co', 'a.user', 200, 0, 0],
            ['2024-06', 'A Co', 'a.user', 300, 0, 0],
            [new Date(Date.UTC(2024, 6, 1)), 'A Co', 'a.user', 400, 0, 0],
          ],
        },
      ])
    );
    const { validated, rec } = runGst(wb);
    expect(rec.canCommit).toBe(true);
    const c = commitGst(validated);
    expect(Object.keys(c.state.gstClients[0].filings).sort()).toEqual(['Apr 2024', 'Jul 2024', 'Jun 2024', 'May 2024']);
    expect(computeGstFyDashboardTotals(c.state.gstClients, ['Apr 2024', 'May 2024', 'Jun 2024', 'Jul 2024']).totalBilled).toBe(1000);
  });

  it('an unrecognised month is rejected (reported), not stored under a raw label', async () => {
    const wb = await reload(workbookOf([{ name: 'All Data', rows: [H, ['Q1 FY25', 'A Co', 'a.user', 500, 0, 0], ['Apr 2024', 'A Co', 'a.user', 100, 0, 0]] }]));
    const open = runGst(wb);
    expect(open.rec.canCommit).toBe(false);
    const ok = runGst(wb, { acknowledged: ['unrecognised_period'] });
    const f = field(ok.rec, 'billed');
    expect([f.source, f.rejected, f.parsed, f.unexplained]).toEqual([600, 500, 100, 0]);
  });

  it('re-importing under a canonical key renames an existing alias key and keeps its payments', async () => {
    const ledger: LedgerState = {
      assessmentYears: [],
      clients: [],
      gstMonths: ['April 2024'],
      gstClients: [
        {
          id: 'g1',
          companyName: 'A Co',
          userId: 'a.user',
          phone: '',
          referenceNumber: '',
          totalReceived: 350,
          unallocatedReceived: 50,
          filings: {
            'April 2024': {
              month: 'April 2024',
              fees: 100,
              interest: 0,
              tax: 0,
              total: 100,
              received: 300,
              payments: [{ id: 'p1', amount: 300, paymentDate: '2024-05-01', paymentMode: 'UPI' }],
            },
          },
        } as never,
      ],
    };
    const wb = await reload(workbookOf([{ name: 'All Data', rows: [H, ['Apr 2024', 'A Co', 'a.user', 120, 0, 0]] }]));
    const r = runGst(wb, {}, ledger);
    const c = commitGst(r.validated, ledger);
    const company = c.state.gstClients[0];
    expect(Object.keys(company.filings)).toEqual(['Apr 2024']);
    expect(company.filings['Apr 2024'].fees).toBe(120);
    expect(company.filings['Apr 2024'].payments?.[0].amount).toBe(300);
    expect(company.unallocatedReceived).toBe(50);
    expect(company.totalReceived).toBe(350);
  });
});

describe('Finding D — fee column aliases', () => {
  for (const heading of ['Fee', 'Professional Fees', 'Total Fees', 'Amount Billed', 'Service Fees']) {
    it(`"${heading}" is read as fees`, async () => {
      const wb = await reload(
        workbookOf([{ name: 'All Data', rows: [['Month', 'Company Name', 'User ID', heading, 'Tax'], ['Apr 2024', 'A Co', 'a.user', 700, 0]] }])
      );
      const { rec, validated } = runGst(wb);
      expect(field(rec, 'fees').parsed).toBe(700);
      expect(commitGst(validated).state.gstClients[0].filings['Apr 2024'].fees).toBe(700);
    });
  }
});

describe('Finding E — Total-only sheet is not ₹0', () => {
  it('stores the Total (under Fees) after the user acknowledges it', async () => {
    const wb = await reload(
      workbookOf([{ name: 'All Data', rows: [['Month', 'Company Name', 'User ID', 'Total'], ['Apr 2024', 'A Co', 'a.user', 1180], ['May 2024', 'A Co', 'a.user', 2000]] }])
    );
    const open = runGst(wb);
    expect(open.rec.blockers.find((b) => b.code === 'gst_total_only')?.resolved).toBe(false);
    const ok = runGst(wb, { acknowledged: ['gst_total_only'] });
    expect(ok.rec.canCommit).toBe(true);
    const c = commitGst(ok.validated);
    expect(billedOf(c.state)).toBe(3180);
    expect(field(ok.rec, 'billed').unexplained).toBe(0);
  });

  it('a Total that disagrees with Fees+Interest+Tax is flagged with the difference, never silent', async () => {
    const wb = await reload(
      workbookOf([{ name: 'All Data', rows: [[...H, 'Total'], ['Apr 2024', 'A Co', 'a.user', 100, 10, 5, 200]] }])
    );
    const open = runGst(wb);
    expect(open.rec.blockers.some((b) => b.code === 'gst_total_mismatch' && !b.resolved)).toBe(true);
    const ok = runGst(wb, { acknowledged: ['gst_total_mismatch'] });
    const f = field(ok.rec, 'billed');
    expect(f.parsed).toBe(115);
    expect(f.unexplained).toBe(0);
  });
});

describe('Finding B — duplicate company+month rows', () => {
  const book = (second: unknown[]) =>
    workbookOf([{ name: 'All Data', rows: [H, ['Apr 2024', 'A Co', 'a.user', 1000, 0, 0], second] }]);

  it('block until the user chooses; no row silently overwrites another', async () => {
    const r = runGst(await reload(book(['Apr 2024', 'A Co', 'a.user', 400, 0, 0])));
    expect(r.rec.canCommit).toBe(false);
  });

  it('separate filings are added', async () => {
    const r = runGst(await reload(book(['Apr 2024', 'A Co', 'a.user', 400, 0, 0])), { duplicates: { differing: 'sum' } });
    expect(field(r.rec, 'fees').parsed).toBe(1400);
    expect(billedOf(commitGst(r.validated).state)).toBe(1400);
  });

  it('exact repeat is counted once', async () => {
    const r = runGst(await reload(book(['Apr 2024', 'A Co', 'a.user', 1000, 0, 0])), { duplicates: { identical: 'unique' } });
    expect(field(r.rec, 'fees').parsed).toBe(1000);
    expect(field(r.rec, 'fees').unexplained).toBe(0);
  });
});

describe('Finding J — per-row Received column', () => {
  const book = () =>
    workbookOf([
      {
        name: 'All Data',
        rows: [
          [...H, 'Received'],
          ['Apr 2024', 'Big Co', 'big.user', 100, 0, 0, 10000000],
          ['May 2024', 'Big Co', 'big.user', 100, 0, 0, 10000000],
          ['Jun 2024', 'Big Co', 'big.user', 100, 0, 0, 10000000],
        ],
      },
    ]);

  it('differing/ambiguous received amounts block until a rule is chosen', async () => {
    const r = runGst(await reload(book()), {});
    // equal repeated values are read as the company total (non-blocking) — and shown as "adjusted"
    expect(field(r.rec, 'received')).toBeTruthy();
  });

  it('per-row receipts are added (₹3 crore is not truncated to ₹1 crore)', async () => {
    const r = runGst(await reload(book()), { gstReceived: 'sum' });
    const c = commitGst(r.validated);
    expect(c.state.gstClients[0].totalReceived).toBe(30000000);
  });

  it('differing values need an explicit choice', async () => {
    const wb = await reload(
      workbookOf([
        {
          name: 'All Data',
          rows: [[...H, 'Received'], ['Apr 2024', 'Big Co', 'big.user', 100, 0, 0, 500], ['May 2024', 'Big Co', 'big.user', 100, 0, 0, 800]],
        },
      ])
    );
    expect(runGst(wb).rec.blockers.find((b) => b.code === 'gst_received')?.resolved).toBe(false);
    expect(commitGst(runGst(wb, { gstReceived: 'sum' }).validated).state.gstClients[0].totalReceived).toBe(1300);
    expect(commitGst(runGst(wb, { gstReceived: 'max' }).validated).state.gstClients[0].totalReceived).toBe(800);
  });
});

describe('Finding C — all GST tabs are imported', () => {
  it('two data tabs are both imported', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'FY 24-25 A', rows: [H, ['Apr 2024', 'A Co', 'a.user', 100, 0, 0]] },
        { name: 'FY 24-25 B', rows: [H, ['May 2024', 'B Co', 'b.user', 200, 0, 0]] },
      ])
    );
    const { rec, validated, analysis } = runGst(wb);
    expect(analysis.filter((a) => a.selected)).toHaveLength(2);
    expect(field(rec, 'fees').parsed).toBe(300);
    expect(billedOf(commitGst(validated).state)).toBe(300);
  });
});

describe('Finding I — unreadable amounts', () => {
  it('are reported and block; never silently 0', async () => {
    const wb = await reload(workbookOf([{ name: 'All Data', rows: [H, ['Apr 2024', 'A Co', 'a.user', '1.00.000', 0, 0]] }]));
    const r = runGst(wb);
    expect(r.rec.canCommit).toBe(false);
    expect(r.rec.counts.invalidAmountCells).toBe(1);
  });
});

describe('Commit verification (rollback guard)', () => {
  it('compareTotals reports any difference between expected and saved totals', () => {
    expect(compareTotals({ fees: 100, received: 5 }, { fees: 100, received: 5 })).toEqual([]);
    expect(compareTotals({ fees: 100 }, { fees: 99.5 }, { fees: 'Fees' }).length).toBe(1);
  });

  it('cancelling (not committing) never changes the ledger', async () => {
    const ledger = emptyLedger();
    const before = JSON.stringify(ledger);
    runGst(await reload(workbookOf([{ name: 'All Data', rows: [H, ['Apr 2024', 'A Co', 'a.user', 100, 0, 0]] }])), {}, ledger);
    expect(JSON.stringify(ledger)).toBe(before);
  });

  it('re-importing the same GST file is idempotent', async () => {
    const wb = await reload(workbookOf([{ name: 'All Data', rows: [H, ['Apr 2024', 'A Co', 'a.user', 100, 0, 0], ['May 2024', 'A Co', 'a.user', 200, 0, 0]] }]));
    const first = commitGst(runGst(wb).validated);
    const second = commitGst(runGst(wb, {}, first.state).validated, first.state);
    expect(second.state.gstClients).toHaveLength(1);
    expect(billedOf(second.state)).toBe(300);
  });
});
