/**
 * Review improvements: acknowledgements bound to exact values, old → new amounts, IT outstanding
 * warnings, accurate blank-vs-zero wording. Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import type { LedgerState } from '../../src/types/ledger.ts';
import { commitIt, emptyLedger, field, POLICY, reload, runGst, runIt, workbookOf } from './helpers/importPipeline.ts';
import { validateItImport } from '../../src/import/validateImport.ts';
import { isAcknowledged, makeAckToken } from '../../src/import/reconcile.ts';

const HEAD = ['Client Name', 'PAN', 'AY', 'Professional Fees', 'Amount Recd'];

function savedLedger(): LedgerState {
  const l = emptyLedger();
  l.clients.push({
    id: 'c1',
    name: 'Synth One',
    pan: 'AAAPA1234A',
    phone: '',
    referenceNumber: '',
    createdAt: '',
    updatedAt: '',
    filings: {
      'AY 2024-25': { assessmentYear: 'AY 2024-25', filingDate: '', fees: 1000, received: 400, balance: 600, paymentType: '', paymentReceiveDate: '' },
    },
  });
  return l;
}

async function itFile(rows: unknown[][], head: string[] = HEAD) {
  return reload(workbookOf([{ name: 'Ledger', rows: [head, ...rows] }]));
}

describe('acknowledgements are bound to the exact values they accept', () => {
  it('a plain blocker code does not acknowledge anything; its token does', async () => {
    const wb = await itFile([['Synth One', 'AAAPA1234A', 'AY 2024-25', 'abc', 100]]);
    const first = runIt(wb);
    const blocker = first.rec.blockers.find((b) => b.code === 'invalid_amount')!;
    expect(blocker.kind).toBe('acknowledge');
    expect(blocker.ackToken).toMatch(/^invalid_amount:[0-9a-f]{8}$/);
    const head = first.analysis.find((a) => a.selected)!;
    const plain = validateItImport(first.parsed, emptyLedger(), POLICY, head.headings, head.mapping, { acknowledged: ['invalid_amount'] });
    expect(plain.reconciliation.canCommit).toBe(false);
    const bound = validateItImport(first.parsed, emptyLedger(), POLICY, head.headings, head.mapping, { acknowledged: [blocker.ackToken!] });
    expect(bound.reconciliation.canCommit).toBe(true);
  });

  it('the same code with different values (another file) needs a fresh acknowledgement', async () => {
    const one = runIt(await itFile([['Synth One', 'AAAPA1234A', 'AY 2024-25', 'abc', 100]]));
    const two = runIt(
      await itFile([
        ['Synth One', 'AAAPA1234A', 'AY 2024-25', 'abc', 100],
        ['Synth Two', 'BBBPB2222B', 'AY 2024-25', 'xyz', 5],
      ])
    );
    const t1 = one.rec.blockers.find((b) => b.code === 'invalid_amount')!.ackToken!;
    const t2 = two.rec.blockers.find((b) => b.code === 'invalid_amount')!.ackToken!;
    expect(t1).not.toBe(t2);
    // Acknowledging the first file does not acknowledge the second.
    const stale = runIt(await itFile([
      ['Synth One', 'AAAPA1234A', 'AY 2024-25', 'abc', 100],
      ['Synth Two', 'BBBPB2222B', 'AY 2024-25', 'xyz', 5],
    ]), { acknowledged: [t1] });
    expect(stale.rec.canCommit).toBe(false);
    const fresh = runIt(await itFile([
      ['Synth One', 'AAAPA1234A', 'AY 2024-25', 'abc', 100],
      ['Synth Two', 'BBBPB2222B', 'AY 2024-25', 'xyz', 5],
    ]), { acknowledged: [t2] });
    expect(fresh.rec.canCommit).toBe(true);
  });

  it('makeAckToken / isAcknowledged: any change to a covered value changes the token', () => {
    const a = makeAckToken('unreconciled', [1, 50, 'fees=50']);
    expect(a).toBe(makeAckToken('unreconciled', [1, 50, 'fees=50']));
    expect(a).not.toBe(makeAckToken('unreconciled', [1, 5000, 'fees=5000']));
    expect(isAcknowledged({ acknowledged: [a] }, a)).toBe(true);
    expect(isAcknowledged({ acknowledged: ['unreconciled'] }, a)).toBe(false);
  });
});

describe('old versus new values for records the file updates', () => {
  it('IT: only changed amounts are listed; a blank cell keeps the saved value; decreases are counted', async () => {
    const wb = await itFile([
      ['Synth One', 'AAAPA1234A', 'AY 2024-25', 1200, ''],
      ['Synth One', 'AAAPA1234A', 'AY 2025-26', 500, 0],
    ]);
    const { rec } = runIt(wb, {}, savedLedger());
    expect(rec.updates).toMatchObject({ filings: 1, changed: 1, decreases: 0 });
    expect(rec.updates!.rows).toEqual([
      { label: expect.stringContaining('•'), period: 'AY 2024-25', field: 'Fees', saved: 1000, incoming: 1200 },
    ]);
  });

  it('IT: a typed lower amount (including 0) is shown as a decrease', async () => {
    const wb = await itFile([['Synth One', 'AAAPA1234A', 'AY 2024-25', 1000, 0]]);
    const { rec } = runIt(wb, {}, savedLedger());
    expect(rec.updates).toMatchObject({ filings: 1, changed: 1, decreases: 1 });
    expect(rec.updates!.rows).toEqual([expect.objectContaining({ field: 'Received', saved: 400, incoming: 0 })]);
  });

  it('IT: nothing is listed when the file matches what is saved, and "skip existing" updates nothing', async () => {
    const same = runIt(await itFile([['Synth One', 'AAAPA1234A', 'AY 2024-25', 1000, 400]]), {}, savedLedger());
    expect(same.rec.updates).toMatchObject({ filings: 1, changed: 0, decreases: 0, rows: [] });
    const first = runIt(await itFile([['Synth One', 'AAAPA1234A', 'AY 2024-25', 5000, 400]]), {}, savedLedger());
    const head = first.analysis.find((a) => a.selected)!;
    const skipped = validateItImport(first.parsed, savedLedger(), { mode: 'merge', onConflict: 'skip' }, head.headings, head.mapping, {});
    expect(skipped.reconciliation.updates).toBeNull();
  });

  it('GST: changed fees / interest / tax show saved → file; untouched blank charges do not', async () => {
    const led = emptyLedger();
    led.gstClients.push({
      id: 'g', companyName: 'Synth g', userId: 'g.user', phone: '', referenceNumber: '', remark: '', totalReceived: 0, createdAt: '', updatedAt: '',
      filings: { 'Apr 2024': { month: 'Apr 2024', fees: 100, interest: 10, tax: 18, total: 128 } },
    });
    const wb = await reload(
      workbookOf([{ name: 'All Data', rows: [['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax'], ['April 2024', 'Synth g', 'g.user', 150, '', 18]] }])
    );
    const { rec } = runGst(wb, {}, led);
    expect(rec.updates).toMatchObject({ filings: 1, changed: 1, decreases: 0 });
    expect(rec.updates!.rows).toEqual([expect.objectContaining({ period: 'Apr 2024', field: 'Fees', saved: 100, incoming: 150 })]);
  });
});

describe('IT outstanding differences are shown as warnings, never imported', () => {
  const HEAD_OUT = [...HEAD, 'Outstanding'];

  it('a file Outstanding that is not Fees − Received is a non-blocking warning naming the row', async () => {
    const wb = await itFile(
      [
        ['Synth One', 'AAAPA1234A', 'AY 2024-25', 1000, 400, 500],
        ['Synth Two', 'BBBPB2222B', 'AY 2024-25', 800, 300, 500],
      ],
      HEAD_OUT
    );
    const { rec, validated } = runIt(wb);
    expect(rec.canCommit).toBe(true);
    const w = rec.warnings.find((x) => x.code === 'outstanding_differs')!;
    expect(w).toBeTruthy();
    expect(w.count).toBe(1);
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0].label).toContain('row 2');
    expect(w.rows[0].label).toContain('AY 2024-25');
    expect(w.rows[0].detail).toBe('file outstanding 500.00, fees − received = 600.00');
    expect(w.message).toMatch(/NOT imported/);
    // The application's rule wins: stored balance is fees − received.
    const c = commitIt(validated);
    const one = c.state.clients.find((x) => x.pan === 'AAAPA1234A')!;
    expect(one.filings['AY 2024-25'].balance).toBe(600);
  });

  it('no warning when the file Outstanding agrees', async () => {
    const wb = await itFile([['Synth One', 'AAAPA1234A', 'AY 2024-25', 1000, 400, 600]], HEAD_OUT);
    expect(runIt(wb).rec.warnings).toEqual([]);
  });
});

describe('blank versus zero: the wording matches what really happens', () => {
  it('an unreadable amount keeps the saved value on an existing record and is 0 on a NEW record — and the review says so', async () => {
    const wb = await itFile([
      ['Synth One', 'AAAPA1234A', 'AY 2024-25', 'abc', 100], // existing filing: fees must stay 1000
      ['Synth Two', 'BBBPB2222B', 'AY 2024-25', 'xyz', 50], // new client: nothing to keep → 0
    ]);
    const open = runIt(wb, {}, savedLedger());
    const b = open.rec.blockers.find((x) => x.code === 'invalid_amount')!;
    expect(b.message).toMatch(/saved\s+value is kept/);
    expect(b.message).toMatch(/NEW record the amount is saved as 0/);
    const ok = runIt(wb, { acknowledged: ['invalid_amount'] }, savedLedger());
    expect(ok.rec.canCommit).toBe(true);
    const c = commitIt(ok.validated, savedLedger());
    expect(c.mismatches).toEqual([]);
    expect(c.state.clients.find((x) => x.pan === 'AAAPA1234A')!.filings['AY 2024-25'].fees).toBe(1000);
    expect(c.state.clients.find((x) => x.pan === 'BBBPB2222B')!.filings['AY 2024-25'].fees).toBe(0);
    expect(field(ok.rec, 'fees').unexplained).toBe(0);
  });
});
