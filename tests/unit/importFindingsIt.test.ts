/**
 * IT Excel import — findings A, B, C, G, H, I (+ column-mapping regression), proven on
 * SYNTHETIC workbooks: file total = parsed total = committed total = displayed total.
 */
import { describe, expect, it } from 'vitest';
import {
  commitIt,
  emptyLedger,
  field,
  itTotalsOfLedger,
  reload,
  runIt,
  workbookOf,
} from './helpers/importPipeline.ts';
import { computeYearSummary } from '../../src/utils/summaryUtils.ts';
import { computeDashboard } from '../../src/utils/dashboardData.ts';

const HEAD = ['Client Name', 'PAN', 'AY', 'Professional Fees', 'Amount Recd'];

function displayed(state: ReturnType<typeof emptyLedger>) {
  const years = [...new Set(state.clients.flatMap((c) => Object.keys(c.filings)))];
  const s = computeYearSummary(state.clients, years);
  return { fees: Math.round(s.totalBilled * 100) / 100, received: Math.round(s.totalReceived * 100) / 100 };
}

describe('IT import — source = parsed = committed = displayed', () => {
  it('multi-year, multi-row workbook reconciles end to end (incl. paise and ₹ text)', async () => {
    const wb = await reload(
      workbookOf([
        {
          name: 'Ledger',
          rows: [
            HEAD,
            ['Synth One', 'AAAPA1234A', 'AY 2023-24', 1000.5, 400.25],
            ['Synth One', 'AAAPA1234A', 'AY 2024-25', 'Rs. 1,00,000', '₹50,000'],
            ['Synth Two', 'BBBPB1234B', 'AY 2024-25', '2,500/-', 2500],
          ],
        },
      ])
    );
    const { rec, validated } = runIt(wb);
    expect(rec.canCommit).toBe(true);
    const expectedFees = 1000.5 + 100000 + 2500;
    const expectedRecd = 400.25 + 50000 + 2500;
    // file (source) → parsed
    expect(field(rec, 'fees').source).toBeCloseTo(expectedFees, 2);
    expect(field(rec, 'fees').parsed).toBeCloseTo(expectedFees, 2);
    expect(field(rec, 'received').parsed).toBeCloseTo(expectedRecd, 2);
    expect(field(rec, 'fees').unexplained).toBe(0);
    expect(field(rec, 'received').unexplained).toBe(0);
    // → committed
    const c = commitIt(validated);
    expect(c.mismatches).toEqual([]);
    const stored = itTotalsOfLedger(c.state);
    expect(stored.fees).toBeCloseTo(expectedFees, 2);
    expect(stored.received).toBeCloseTo(expectedRecd, 2);
    // → displayed (dashboard summaries)
    const d = displayed(c.state);
    expect(d.fees).toBeCloseTo(expectedFees, 2);
    expect(d.received).toBeCloseTo(expectedRecd, 2);
    expect(computeDashboard(c.state as never, 'it' as never, { from: '', to: '' } as never)).toBeTruthy();
  });

  it('column-mapping regression: Professional Fees → fees, Amount Recd → received', async () => {
    const wb = await reload(workbookOf([{ name: 'Ledger', rows: [HEAD, ['A', 'AAAPA1234A', 'AY 2024-25', 900, 300]] }]));
    const { validated } = runIt(wb);
    const f = commitIt(validated).state.clients[0].filings['AY 2024-25'];
    expect(f.fees).toBe(900);
    expect(f.received).toBe(300);
  });
});

describe('Finding C/G — every tab is imported', () => {
  it('one tab per assessment year (year from the tab name) — none is skipped', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'AY 2022-23', rows: [['Client Name', 'PAN', 'Fees', 'Received'], ['A', 'AAAPA1234A', 100, 40]] },
        { name: 'AY 2023-24', rows: [['Client Name', 'PAN', 'Fees', 'Received'], ['A', 'AAAPA1234A', 200, 80], ['B', 'BBBPB1234B', 300, 300]] },
        { name: 'AY 2024-25', rows: [['Client Name', 'PAN', 'Fees', 'Received'], ['B', 'BBBPB1234B', 400, 0]] },
      ])
    );
    const { rec, validated, analysis } = runIt(wb);
    expect(analysis.filter((a) => a.selected).map((a) => a.name)).toEqual(['AY 2022-23', 'AY 2023-24', 'AY 2024-25']);
    expect(field(rec, 'fees').parsed).toBe(1000);
    expect(field(rec, 'received').parsed).toBe(420);
    const c = commitIt(validated);
    expect(itTotalsOfLedger(c.state)).toEqual({ fees: 1000, received: 420 });
    expect(displayed(c.state)).toEqual({ fees: 1000, received: 420 });
    expect(Object.keys(c.state.clients.find((x) => x.pan === 'AAAPA1234A')!.filings).sort()).toEqual([
      'AY 2022-23',
      'AY 2023-24',
    ]);
  });

  it('summary / notes tabs are listed as ignored with a reason, and their numbers are not imported', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'Ledger', rows: [HEAD, ['A', 'AAAPA1234A', 'AY 2024-25', 100, 50]] },
        { name: 'Notes', rows: [['Remark'], ['hello']] },
      ])
    );
    const { rec } = runIt(wb);
    const notes = rec.sheets.find((s) => s.name === 'Notes');
    expect(notes?.role).toBe('ignored');
    expect(notes?.reason).toBeTruthy();
    expect(field(rec, 'fees').parsed).toBe(100);
  });

  it('wide-year workbook with several year tabs imports ALL tabs (not just the largest)', async () => {
    const H = ['Name', 'PAN', 'Mob No', 'AY 2023-24', 'Recd', 'AY 2024-25', 'Recd'];
    const wb = await reload(
      workbookOf([
        { name: 'Group A', rows: [H, ['One', 'AAAPA1234A', '', 100, 60, 200, 100], ['Two', 'BBBPB1234B', '', 300, 300, '', '']] },
        { name: 'Group B', rows: [H, ['Three', 'CCCPC1234C', '', 50, 0, 70, 70]] },
      ])
    );
    const { rec, validated } = runIt(wb);
    expect(field(rec, 'fees').parsed).toBe(720);
    expect(field(rec, 'received').parsed).toBe(530);
    const c = commitIt(validated);
    expect(c.state.clients.map((x) => x.pan).sort()).toEqual(['AAAPA1234A', 'BBBPB1234B', 'CCCPC1234C']);
    expect(itTotalsOfLedger(c.state)).toEqual({ fees: 720, received: 530 });
  });
});

describe('Finding A — unrecognised assessment year', () => {
  it('FY / unknown labels are rejected, never filed as AY 2024-25, and block until acknowledged', async () => {
    const wb = await reload(
      workbookOf([
        {
          name: 'Ledger',
          rows: [
            HEAD,
            ['A', 'AAAPA1234A', 'A.Y. 2020-21', 100, 0],
            ['B', 'BBBPB1234B', 'AY 20-21', 200, 0],
            ['C', 'CCCPC1234C', 'FY 2019-20', 700, 0],
          ],
        },
      ])
    );
    const open = runIt(wb);
    expect(open.rec.canCommit).toBe(false);
    expect(open.rec.blockers.find((b) => b.code === 'unrecognised_period')?.resolved).toBe(false);
    expect(open.validated.clients.flatMap((c) => Object.keys(c.filings))).not.toContain('AY 2024-25');

    const ack = runIt(wb, { acknowledged: ['unrecognised_period'] });
    expect(ack.rec.canCommit).toBe(true);
    const f = field(ack.rec, 'fees');
    expect(f.source).toBe(1000);
    expect(f.rejected).toBe(700);
    expect(f.parsed).toBe(300);
    expect(f.unexplained).toBe(0);
    const c = commitIt(ack.validated);
    expect(Object.keys(c.state.clients.find((x) => x.pan === 'AAAPA1234A')!.filings)).toEqual(['AY 2020-21']);
    expect(c.state.clients.find((x) => x.pan === 'CCCPC1234C')).toBeUndefined();
  });

  it('a year placed ONLY on blank year cells can be supplied explicitly (assumeYear)', async () => {
    const wb = await reload(workbookOf([{ name: 'Ledger', rows: [HEAD, ['A', 'AAAPA1234A', '', 100, 10]] }]));
    expect(runIt(wb).rec.canCommit).toBe(false);
    const r = runIt(wb, { assumeYear: 'AY 2022-23', acknowledged: ['unrecognised_period'] });
    expect(r.validated.clients[0]?.filings['AY 2022-23']?.fees).toBe(100);
  });
});

describe('Finding B — duplicate client+year rows are never overwritten or blindly summed', () => {
  const rows = (second: unknown[]) =>
    workbookOf([{ name: 'Ledger', rows: [HEAD, ['A', 'AAAPA1234A', 'AY 2024-25', 1000, 400], second] }]);

  it('unresolved duplicates block the import', async () => {
    const r = runIt(await reload(rows(['A', 'AAAPA1234A', 'AY 2024-25', 500, 0])));
    expect(r.rec.canCommit).toBe(false);
    expect(r.rec.blockers.find((b) => b.code === 'duplicates')?.resolved).toBe(false);
  });

  it('separate filings (differing bills) → add together; every rupee reconciles', async () => {
    const r = runIt(await reload(rows(['A', 'AAAPA1234A', 'AY 2024-25', 500, 0])), { duplicates: { differing: 'sum', instalments: 'sum' } });
    expect(r.rec.canCommit).toBe(true);
    expect(field(r.rec, 'fees').parsed).toBe(1500);
    expect(field(r.rec, 'fees').unexplained).toBe(0);
    expect(commitIt(r.validated).state.clients[0].filings['AY 2024-25'].fees).toBe(1500);
  });

  it('updated row → keep the last, and the replaced amount is reported as "not carried over"', async () => {
    const r = runIt(await reload(rows(['A', 'AAAPA1234A', 'AY 2024-25', 500, 0])), { duplicates: { differing: 'latest', instalments: 'latest' } });
    const f = field(r.rec, 'fees');
    expect(f.parsed).toBe(500);
    expect(f.adjusted).toBe(1000);
    expect(f.unexplained).toBe(0);
  });

  it('instalments: same bill, extra received → bill once, received added', async () => {
    const r = runIt(await reload(rows(['A', 'AAAPA1234A', 'AY 2024-25', 1000, 300])), { duplicates: { instalments: 'instalments' } });
    expect(r.rec.canCommit).toBe(true);
    const c = commitIt(r.validated);
    const f = c.state.clients[0].filings['AY 2024-25'];
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(700);
    expect(f.balance).toBe(300);
  });

  it('exact repeat → counted once', async () => {
    const r = runIt(await reload(rows(['A', 'AAAPA1234A', 'AY 2024-25', 1000, 400])), { duplicates: { identical: 'unique' } });
    expect(field(r.rec, 'fees').parsed).toBe(1000);
    expect(field(r.rec, 'fees').unexplained).toBe(0);
  });
});

describe('Finding H — malformed PAN is never silently dropped', () => {
  const wb = () =>
    workbookOf([
      {
        name: 'Ledger',
        rows: [HEAD, ['Good', 'AAAPA1234A', 'AY 2024-25', 100, 10], ['No PAN', '', 'AY 2024-25', 200, 20], ['Bad PAN', 'XYZ', 'AY 2024-25', 300, 30]],
      },
    ]);

  it('blocks until the user chooses', async () => {
    const r = runIt(await reload(wb()));
    expect(r.rec.canCommit).toBe(false);
    expect(r.rec.blockers.find((b) => b.code === 'invalid_pan')?.resolved).toBe(false);
  });

  it('placeholder: every rupee is imported', async () => {
    const r = runIt(await reload(wb()), { invalidPan: 'placeholder' });
    expect(r.rec.canCommit).toBe(true);
    expect(field(r.rec, 'fees').parsed).toBe(600);
    const c = commitIt(r.validated);
    expect(c.state.clients).toHaveLength(3);
    expect(itTotalsOfLedger(c.state)).toEqual({ fees: 600, received: 60 });
  });

  it('exclude: left-out money is shown as rejected and the sums still reconcile', async () => {
    const r = runIt(await reload(wb()), { invalidPan: 'exclude' });
    const f = field(r.rec, 'fees');
    expect([f.source, f.rejected, f.parsed, f.unexplained]).toEqual([600, 500, 100, 0]);
  });
});

describe('Finding I — amount formats', () => {
  it('unreadable amounts are reported (never 0) and block until acknowledged; blank stays blank', async () => {
    const wb = await reload(
      workbookOf([
        {
          name: 'Ledger',
          rows: [HEAD, ['A', 'AAAPA1234A', 'AY 2024-25', '1.00.000', 100], ['B', 'BBBPB1234B', 'AY 2024-25', 500, '']],
        },
      ])
    );
    const open = runIt(wb);
    expect(open.rec.canCommit).toBe(false);
    expect(open.rec.counts.invalidAmountCells).toBe(1);
    expect(open.rec.issues.some((i) => i.code === 'invalid_amount' && i.raw === '1.00.000')).toBe(true);
    const ok = runIt(wb, { acknowledged: ['invalid_amount'] });
    expect(ok.rec.canCommit).toBe(true);
    const c = commitIt(ok.validated);
    const a = c.state.clients.find((x) => x.pan === 'AAAPA1234A')!.filings['AY 2024-25'];
    expect(a.received).toBe(100);
  });

  it('typed 0 is a real 0 (not "invalid")', async () => {
    const wb = await reload(workbookOf([{ name: 'Ledger', rows: [HEAD, ['A', 'AAAPA1234A', 'AY 2024-25', 0, 0]] }]));
    expect(runIt(wb).rec.counts.invalidAmountCells).toBe(0);
  });
});

describe('Re-import idempotency, existing data, cancellation', () => {
  const build = () => workbookOf([{ name: 'Ledger', rows: [HEAD, ['A', 'AAAPA1234A', 'AY 2024-25', 1000.5, 400.25], ['B', 'BBBPB1234B', 'AY 2024-25', 300, 300]] }]);

  it('importing the same file twice leaves identical totals and no duplicate records', async () => {
    const wb = await reload(build());
    const first = commitIt(runIt(wb).validated);
    const second = commitIt(runIt(wb, {}, first.state).validated, first.state);
    expect(second.mismatches).toEqual([]);
    expect(second.state.clients).toHaveLength(2);
    expect(itTotalsOfLedger(second.state)).toEqual(itTotalsOfLedger(first.state));
  });

  it('existing clients and their other years are preserved', async () => {
    const base = emptyLedger();
    const first = commitIt(runIt(await reload(build())).validated, base);
    const withOld = structuredClone(first.state);
    withOld.clients[0].filings['AY 2019-20'] = { ...withOld.clients[0].filings['AY 2024-25'], fees: 777, received: 7, balance: 770 } as never;
    const again = commitIt(runIt(await reload(build()), {}, withOld).validated, withOld);
    expect(again.state.clients[0].filings['AY 2019-20'].fees).toBe(777);
  });

  it('cancelling (not committing) writes nothing: validating never mutates the ledger', async () => {
    const ledger = emptyLedger();
    const snapshot = JSON.stringify(ledger);
    runIt(await reload(build()), {}, ledger);
    expect(JSON.stringify(ledger)).toBe(snapshot);
  });
});
