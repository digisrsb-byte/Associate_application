/**
 * GST "Received": preview = what is applied = what is verified after saving.
 *
 *  - NEW company                    → the file figure becomes its received total.
 *  - EXISTING, dated payment lines  → the file figure is NEVER applied; payments stay as saved.
 *  - EXISTING, one legacy total     → a different positive file figure replaces the saved total only
 *                                     on an explicit choice; blank / 0 never wipes it.
 * Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import type { GstClientRecord, LedgerState } from '../../src/types/ledger.ts';
import { commitGst, emptyLedger, field, POLICY, reload, runGst, workbookOf } from './helpers/importPipeline.ts';
import { planGstReceived } from '../../src/import/gstReceived.ts';
import { applyGstImportToLedger } from '../../src/import/applyImportToLedger.ts';
import {
  actualGstTotals,
  compareTotals,
  expectedGstTotals,
  snapshotGstProtected,
  verifyGstProtected,
} from '../../src/import/commitVerify.ts';

const H = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax', 'Total', 'Total Recd'];

function company(p: Partial<GstClientRecord> & { id: string; userId: string }): GstClientRecord {
  return {
    companyName: `Synth ${p.userId}`,
    phone: '',
    referenceNumber: '',
    remark: '',
    totalReceived: 0,
    filings: {},
    createdAt: '',
    updatedAt: '',
    ...p,
  };
}

const payment = (amount: number) => ({
  id: `p${amount}`,
  amount,
  paymentDate: '2024-05-01',
  paymentMode: 'UPI',
  createdAt: '',
});

function ledgerWith(...clients: GstClientRecord[]): LedgerState {
  return { ...emptyLedger(), gstMonths: ['Apr 2024'], gstClients: clients };
}

async function fileOf(rows: unknown[][]) {
  return reload(workbookOf([{ name: 'All Data', rows: [H, ...rows] }]));
}

describe('planGstReceived — one rule for preview, apply and verification', () => {
  const legacy = company({ id: 'l', userId: 'legacy', totalReceived: 700 });
  const paying = company({
    id: 'p',
    userId: 'paying',
    totalReceived: 250,
    unallocatedReceived: 20,
    filings: { 'Apr 2024': { month: 'Apr 2024', fees: 1000, interest: 0, tax: 0, total: 1000, payments: [payment(250)] } },
  });

  it('new company: the file figure is applied', () => {
    expect(planGstReceived(undefined, 500)).toMatchObject({ kind: 'new', applied: 500, effective: 500, action: 'set', conflict: false });
    expect(planGstReceived(undefined, 0)).toMatchObject({ kind: 'new', applied: 0, action: 'none' });
  });

  it('payment company: never applied, saved is payments + unallocated', () => {
    const p = planGstReceived(paying, 900, 'file');
    expect(p).toMatchObject({ kind: 'payments', saved: 270, file: 900, effective: 0, action: 'ignored', conflict: false });
    expect(p.applied).toBe(250); // its legacy field is untouched even when the user chose "file"
  });

  it('legacy company: blank / zero keeps, equal is a no-op, a different amount is a conflict that defaults to keep', () => {
    expect(planGstReceived(legacy, 0)).toMatchObject({ action: 'none', applied: 700, effective: 0 });
    expect(planGstReceived(legacy, 700)).toMatchObject({ action: 'same', applied: 700 });
    expect(planGstReceived(legacy, 800)).toMatchObject({ action: 'keep', applied: 700, effective: 0, conflict: true });
    expect(planGstReceived(legacy, 800, 'file')).toMatchObject({ action: 'set', applied: 800, effective: 800, conflict: true });
  });

  it('legacy company with nothing saved: the file fills it without needing a choice', () => {
    const empty = company({ id: 'e', userId: 'empty', totalReceived: 0 });
    expect(planGstReceived(empty, 450)).toMatchObject({ action: 'set', applied: 450, conflict: false });
  });
});

describe('new companies', () => {
  it('received is previewed, applied and verified; the reconciliation row balances', async () => {
    const wb = await fileOf([
      ['Apr 2024', 'New Co', 'new.user', 1000, 0, 180, 1180, 600],
      ['May 2024', 'New Co', 'new.user', 500, 0, 90, 590, 600],
    ]);
    const { rec, validated } = runGst(wb, { gstReceived: 'max' });
    expect(rec.canCommit).toBe(true);
    expect(rec.gstReceived).toMatchObject({ counts: { new: 1, legacy: 0, payments: 0 }, fileTotal: 600, appliedTotal: 600, notAppliedTotal: 0, conflicts: 0 });
    const r = field(rec, 'received');
    expect([r.source, r.adjusted, r.parsed, r.unexplained]).toEqual([1200, 600, 600, 0]);
    const c = commitGst(validated);
    expect(c.mismatches).toEqual([]);
    expect(c.state.gstClients[0].totalReceived).toBe(600);
    expect(c.expected.receivedPool).toBe(600);
    expect(c.committed.receivedPool).toBe(600);
  });

  it('post-save verification catches a wrong received total on a new company', async () => {
    const wb = await fileOf([['Apr 2024', 'New Co', 'new.user', 1000, 0, 0, 1000, 600]]);
    const { validated } = runGst(wb);
    const state = structuredClone(emptyLedger());
    const companies = validated.companies.map((c) => ({ ...c })) as never[];
    const expected = expectedGstTotals(state, companies, POLICY);
    applyGstImportToLedger(state, companies, POLICY);
    state.gstClients[0].totalReceived = 6000; // simulate a corrupted write
    const bad = compareTotals(expected, actualGstTotals(state, companies), { receivedPool: 'Received (company totals)' });
    expect(bad).toEqual(['Received (company totals): expected 600.00 after import, ledger has 6000.00']);
  });
});

describe('existing companies that record dated payments', () => {
  const ledger = () =>
    ledgerWith(
      company({
        id: 'p',
        userId: 'paying',
        totalReceived: 250,
        unallocatedReceived: 20,
        filings: { 'Apr 2024': { month: 'Apr 2024', fees: 1000, interest: 0, tax: 0, total: 1000, payments: [payment(250)] } },
      })
    );

  it('the file figure is shown as NOT applied; no choice is needed; payments are untouched', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth paying', 'paying', 1200, 0, 0, 1200, 900]]);
    const { rec, validated } = runGst(wb, {}, ledger());
    expect(rec.canCommit).toBe(true);
    expect(rec.blockers.map((b) => b.code)).not.toContain('gst_saved_received');
    expect(rec.gstReceived).toMatchObject({ counts: { payments: 1 }, fileTotal: 900, appliedTotal: 0, notAppliedTotal: 900 });
    expect(rec.gstReceived!.lines[0]).toMatchObject({ kind: 'payments', saved: 270, file: 900, applied: 0, action: 'ignored' });
    const r = field(rec, 'received');
    expect([r.source, r.adjusted, r.parsed, r.unexplained]).toEqual([900, 900, 0, 0]);
    const c = commitGst(validated, ledger());
    expect(c.mismatches).toEqual([]);
    const co = c.state.gstClients[0];
    expect(co.filings['Apr 2024'].payments).toHaveLength(1);
    expect(co.filings['Apr 2024'].payments![0].amount).toBe(250);
    expect(co.totalReceived).toBe(250);
    expect(co.unallocatedReceived).toBe(20);
    expect(c.report.receivedNotApplied).toBe(1);
    // The charges did change (that is what the file is for).
    expect(co.filings['Apr 2024'].fees).toBe(1200);
  });

  it('verification fails if an import would drop a payment or move the saved received total', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth paying', 'paying', 1200, 0, 0, 1200, 900]]);
    const { validated } = runGst(wb, {}, ledger());
    const companies = validated.companies.map((c) => ({ ...c })) as never[];
    const make = (tamper: (s: LedgerState) => void) => {
      const state = ledger();
      const before = snapshotGstProtected(state, companies);
      applyGstImportToLedger(state, companies, POLICY);
      tamper(state);
      return verifyGstProtected(before, state, companies);
    };
    expect(make(() => undefined)).toEqual([]);
    expect(make((s) => (s.gstClients[0].filings['Apr 2024'].payments = []))).toEqual(
      expect.arrayContaining([expect.stringContaining('Payments recorded against Apr 2024 changed')])
    );
    expect(make((s) => (s.gstClients[0].totalReceived = 900))).toEqual([
      'A payment-accounting company\u2019s saved received total changed.',
    ]);
    expect(make((s) => (s.gstClients[0].unallocatedReceived = 0))).toEqual(['Unallocated received amount changed.']);
  });

  it('even an explicit "file" choice cannot overwrite payment records', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth paying', 'paying', 1200, 0, 0, 1200, 900]]);
    const { validated } = runGst(wb, { gstSavedReceived: 'file' }, ledger());
    const c = commitGst(validated, ledger());
    expect(c.mismatches).toEqual([]);
    expect(c.state.gstClients[0].totalReceived).toBe(250);
    expect(c.state.gstClients[0].filings['Apr 2024'].payments![0].amount).toBe(250);
  });
});

describe('existing companies with a legacy received total', () => {
  const ledger = (saved = 700) => ledgerWith(company({ id: 'l', userId: 'legacy', totalReceived: saved, filings: { 'Apr 2024': { month: 'Apr 2024', fees: 1000, interest: 0, tax: 0, total: 1000 } } }));

  it('a different positive figure blocks until the user chooses; the saved amount is shown beside the file amount', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, 800]]);
    const open = runGst(wb, {}, ledger());
    expect(open.rec.canCommit).toBe(false);
    const b = open.rec.blockers.find((x) => x.code === 'gst_saved_received')!;
    expect(b.kind).toBe('resolve');
    expect(b.resolved).toBe(false);
    expect(b.count).toBe(1);
    expect(b.details![0]).toMatchObject({ saved: 700, incoming: 800 });
    expect(open.rec.gstReceived).toMatchObject({ conflicts: 1, appliedTotal: 0, notAppliedTotal: 800 });
  });

  it('choice "keep": the saved total stays and the file amount is reported as not applied', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, 800]]);
    const { rec, validated } = runGst(wb, { gstSavedReceived: 'keep' }, ledger());
    expect(rec.canCommit).toBe(true);
    const r = field(rec, 'received');
    expect([r.parsed, r.adjusted, r.unexplained]).toEqual([0, 800, 0]);
    expect(rec.updates?.rows.some((x) => x.field === 'Received')).toBe(false);
    const c = commitGst(validated, ledger());
    expect(c.mismatches).toEqual([]);
    expect(c.state.gstClients[0].totalReceived).toBe(700);
  });

  it('choice "file": the file amount replaces it, old → new is shown, and the verification agrees', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, 800]]);
    const { rec, validated } = runGst(wb, { gstSavedReceived: 'file' }, ledger());
    expect(rec.canCommit).toBe(true);
    const r = field(rec, 'received');
    expect([r.parsed, r.adjusted, r.unexplained]).toEqual([800, 0, 0]);
    expect(rec.updates!.rows).toContainEqual(expect.objectContaining({ field: 'Received', period: 'Company total', saved: 700, incoming: 800 }));
    const c = commitGst(validated, ledger());
    expect(c.mismatches).toEqual([]);
    expect(c.state.gstClients[0].totalReceived).toBe(800);
    expect(c.expected.receivedPool).toBe(800);
  });

  it('a lower file figure is also a conflict (it would reduce the saved amount)', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, 300]]);
    const open = runGst(wb, {}, ledger());
    expect(open.rec.canCommit).toBe(false);
    const chosen = runGst(wb, { gstSavedReceived: 'file' }, ledger());
    expect(chosen.rec.updates!.decreases).toBeGreaterThanOrEqual(1);
  });

  it('blank, zero or equal received never needs a choice and never changes the total', async () => {
    for (const recd of ['', 0, 700]) {
      const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, recd]]);
      const { rec, validated } = runGst(wb, {}, ledger());
      expect(rec.canCommit).toBe(true);
      expect(rec.blockers.map((b) => b.code)).not.toContain('gst_saved_received');
      const c = commitGst(validated, ledger());
      expect(c.mismatches).toEqual([]);
      expect(c.state.gstClients[0].totalReceived).toBe(700);
    }
  });

  it('a saved total of 0 is simply filled by the file (nothing is being replaced)', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, 450]]);
    const { rec, validated } = runGst(wb, {}, ledger(0));
    expect(rec.canCommit).toBe(true);
    const c = commitGst(validated, ledger(0));
    expect(c.mismatches).toEqual([]);
    expect(c.state.gstClients[0].totalReceived).toBe(450);
  });

  it('verification fails when the legacy total is not what the chosen rule produces', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth legacy', 'legacy', 1000, 0, 0, 1000, 800]]);
    const { validated } = runGst(wb, { gstSavedReceived: 'keep' }, ledger());
    const companies = validated.companies.map((c) => ({ ...c })) as never[];
    const state = ledger();
    const before = snapshotGstProtected(state, companies);
    applyGstImportToLedger(state, companies, POLICY, { receivedChoice: 'keep' });
    expect(verifyGstProtected(before, state, companies, 'keep')).toEqual([]);
    state.gstClients[0].totalReceived = 800; // the apply step "replaced" it although the user chose keep
    expect(verifyGstProtected(before, state, companies, 'keep')).toEqual([
      'Company total received: expected 700.00 after import, ledger has 800.00.',
    ]);
  });
});

describe('mixed file: all three company kinds in one import', () => {
  it('each is handled by its own rule and the totals still reconcile', async () => {
    const state0 = ledgerWith(
      company({ id: 'l', userId: 'legacy', totalReceived: 700 }),
      company({
        id: 'p',
        userId: 'paying',
        totalReceived: 250,
        filings: { 'Apr 2024': { month: 'Apr 2024', fees: 1000, interest: 0, tax: 0, total: 1000, payments: [payment(250)] } },
      })
    );
    const wb = await fileOf([
      ['Apr 2024', 'New Co', 'new.user', 100, 0, 0, 100, 60],
      ['Apr 2024', 'Synth legacy', 'legacy', 100, 0, 0, 100, 800],
      ['Apr 2024', 'Synth paying', 'paying', 100, 0, 0, 100, 900],
    ]);
    const { rec, validated } = runGst(wb, { gstSavedReceived: 'keep' }, state0);
    expect(rec.gstReceived).toMatchObject({ counts: { new: 1, legacy: 1, payments: 1 }, fileTotal: 1760, appliedTotal: 60, notAppliedTotal: 1700 });
    const r = field(rec, 'received');
    expect([r.source, r.adjusted, r.parsed, r.unexplained]).toEqual([1760, 1700, 60, 0]);
    const c = commitGst(validated, state0);
    expect(c.mismatches).toEqual([]);
    const by = Object.fromEntries(c.state.gstClients.map((x) => [x.userId, x.totalReceived]));
    expect(by).toEqual({ legacy: 700, paying: 250, 'new.user': 60 });
  });
});
