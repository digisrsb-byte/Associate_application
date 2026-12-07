/**
 * GST month-alias integrity: one month, one canonical key.
 *
 *  - an alias key rewritten to its canonical key leaves no stale label in `gstMonths`
 *  - a company that already holds BOTH spellings is reported; nothing is merged or deleted
 *  - dashboards do not count an aliased month as pending
 * Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import type { GstClientRecord, LedgerState } from '../../src/types/ledger.ts';
import { commitGst, emptyLedger, field, POLICY, reload, runGst, workbookOf } from './helpers/importPipeline.ts';
import { applyGstImportToLedger } from '../../src/import/applyImportToLedger.ts';
import { findGstAliasConflicts, withoutConflictedMonths } from '../../src/import/gstAliasConflicts.ts';
import { findFilingByMonth, gstMonthAliasGroups } from '../../src/import/periods.ts';
import { computeDashboard, resolveMonthRange, type DashScope } from '../../src/utils/dashboardData.ts';
import { computeGstMonthSummary } from '../../src/utils/summaryUtils.ts';

const H = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax'];

function company(p: Partial<GstClientRecord> & { id: string; userId: string }): GstClientRecord {
  return {
    companyName: `Synth ${p.userId}`,
    phone: '',
    referenceNumber: '',
    remark: '',
    totalReceived: 0,
    filings: {},
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '',
    ...p,
  };
}
const filing = (month: string, fees: number, extra: object = {}) => ({ month, fees, interest: 0, tax: 0, total: fees, ...extra });

async function fileOf(rows: unknown[][]) {
  return reload(workbookOf([{ name: 'All Data', rows: [H, ...rows] }]));
}

describe('renaming an alias key keeps gstMonths clean', () => {
  it('"April 2024" is rewritten to "Apr 2024" and the stale label leaves gstMonths', () => {
    const state: LedgerState = {
      ...emptyLedger(),
      gstMonths: ['April 2024', 'May 2024'],
      gstClients: [company({ id: 'a', userId: 'a.user', filings: { 'April 2024': filing('April 2024', 100, { payments: [{ id: 'p', amount: 40, paymentDate: '2024-05-01', paymentMode: 'UPI', createdAt: '' }] }) } })],
    };
    const report = applyGstImportToLedger(
      state,
      [{ userId: 'a.user', companyName: 'Synth a.user', phone: '', referenceNumber: '', remark: '', totalReceived: 0, filings: { 'Apr 2024': { fees: 150, interest: 0, tax: 0 } } }],
      POLICY
    );
    expect(report.monthKeysNormalised).toBe(1);
    const co = state.gstClients[0];
    expect(Object.keys(co.filings)).toEqual(['Apr 2024']);
    expect(co.filings['Apr 2024'].fees).toBe(150);
    expect(co.filings['Apr 2024'].payments).toHaveLength(1); // payments survive the rename
    expect(state.gstMonths).toContain('Apr 2024');
    expect(state.gstMonths).not.toContain('April 2024');
    expect(state.gstMonths).toContain('May 2024'); // unrelated labels are not touched
  });

  it('another company that still stores the alias key is left untouched; the month list holds ONE label', () => {
    const state: LedgerState = {
      ...emptyLedger(),
      gstMonths: ['April 2024'],
      gstClients: [
        company({ id: 'a', userId: 'a.user', filings: { 'April 2024': filing('April 2024', 100) } }),
        company({ id: 'b', userId: 'b.user', filings: { 'April 2024': filing('April 2024', 200) } }),
      ],
    };
    applyGstImportToLedger(
      state,
      [{ userId: 'a.user', companyName: 'x', phone: '', referenceNumber: '', remark: '', totalReceived: 0, filings: { 'Apr 2024': { fees: 150, interest: 0, tax: 0 } } }],
      POLICY
    );
    // b was not in the file: its own record is exactly as it was.
    expect(Object.keys(state.gstClients[1].filings)).toEqual(['April 2024']);
    expect(state.gstClients[1].filings['April 2024'].fees).toBe(200);
    // The month list shows one entry for the month, never both spellings.
    expect(state.gstMonths).toEqual(['Apr 2024']);
  });
});

describe('a company that already holds both spellings', () => {
  const ledger = () => ({
    ...emptyLedger(),
    gstMonths: ['Apr 2024', 'April 2024', 'May 2024'],
    gstClients: [
      company({
        id: 'd',
        userId: 'dup.user',
        filings: { 'Apr 2024': filing('Apr 2024', 100), 'April 2024': filing('April 2024', 250), 'May 2024': filing('May 2024', 300) },
      }),
    ],
  });

  it('helpers detect the pair and pick the canonical entry only for lookups', () => {
    const groups = gstMonthAliasGroups(ledger().gstClients[0].filings);
    expect(groups).toEqual([{ month: 'Apr 2024', keys: ['Apr 2024', 'April 2024'] }]);
    expect(findFilingByMonth(ledger().gstClients[0].filings, 'April 2024')!.fees).toBe(100);
    expect(findGstAliasConflicts(ledger(), [{ userId: 'DUP.USER', filings: { 'Apr-24': {} } }])).toEqual([
      expect.objectContaining({ month: 'Apr 2024', touchedByFile: true, keys: ['Apr 2024', 'April 2024'] }),
    ]);
  });

  it('apply refuses outright rather than pick one entry (defence in depth)', () => {
    const state = ledger();
    expect(() =>
      applyGstImportToLedger(
        state,
        [{ userId: 'dup.user', companyName: 'x', phone: '', referenceNumber: '', remark: '', totalReceived: 0, filings: { 'Apr 2024': { fees: 1, interest: 0, tax: 0 } } }],
        POLICY
      )
    ).toThrow(/under more than one spelling/);
    // Nothing was merged or deleted before the refusal.
    expect(Object.keys(state.gstClients[0].filings).sort()).toEqual(['Apr 2024', 'April 2024', 'May 2024']);
  });

  it('review: blocker with details; no commit until acknowledged; the month is left out, everything else imports', async () => {
    const wb = await fileOf([
      ['Apr 2024', 'Synth dup.user', 'dup.user', 999, 0, 0],
      ['May 2024', 'Synth dup.user', 'dup.user', 400, 0, 0],
      ['Apr 2024', 'Other Co', 'other.user', 70, 0, 0],
    ]);
    const open = runGst(wb, {}, ledger());
    expect(open.rec.canCommit).toBe(false);
    const b = open.rec.blockers.find((x) => x.code === 'gst_alias_conflict')!;
    expect(b.kind).toBe('acknowledge');
    expect(b.resolved).toBe(false);
    expect(b.count).toBe(1);
    expect(b.details![0].period).toBe('Apr 2024');
    expect(b.details![0].note).toContain('Apr 2024 and April 2024');
    expect(b.message).toMatch(/will NOT merge, replace or delete/);
    // The skipped month is explained, not unexplained.
    expect(field(open.rec, 'fees').unexplained).toBe(0);
    expect(field(open.rec, 'fees').adjusted).toBe(999);

    const ok = runGst(wb, { acknowledged: ['gst_alias_conflict'] }, ledger());
    expect(ok.rec.canCommit).toBe(true);
    const c = commitGst(ok.validated, ledger());
    expect(c.mismatches).toEqual([]);
    const dup = c.state.gstClients.find((x) => x.userId === 'dup.user')!;
    // Both saved entries are exactly as before; May was imported; the other company was created.
    expect(dup.filings['Apr 2024'].fees).toBe(100);
    expect(dup.filings['April 2024'].fees).toBe(250);
    expect(dup.filings['May 2024'].fees).toBe(400);
    expect(c.state.gstClients.find((x) => x.userId === 'other.user')!.filings['Apr 2024'].fees).toBe(70);
  });

  it('an acknowledgement given for one set of conflicts does not cover a different set', async () => {
    const wb = await fileOf([['Apr 2024', 'Synth dup.user', 'dup.user', 999, 0, 0]]);
    const first = runGst(wb, {}, ledger());
    const token = first.rec.blockers.find((x) => x.code === 'gst_alias_conflict')!.ackToken!;
    // Same file, but a second company now also holds both spellings → different conflict set.
    const more = ledger();
    more.gstClients.push(company({ id: 'e', userId: 'e.user', filings: { 'Apr 2024': filing('Apr 2024', 1), 'Apr-24': filing('Apr-24', 2) } }));
    const wb2 = await fileOf([
      ['Apr 2024', 'Synth dup.user', 'dup.user', 999, 0, 0],
      ['Apr 2024', 'Synth e.user', 'e.user', 5, 0, 0],
    ]);
    const stale = runGst(wb2, { acknowledged: [token] }, more);
    expect(stale.rec.canCommit).toBe(false);
  });

  it('a conflict in a month the file does not touch is only a warning, and stays untouched', async () => {
    const wb = await fileOf([['May 2024', 'Synth dup.user', 'dup.user', 450, 0, 0]]);
    const { rec, validated } = runGst(wb, {}, ledger());
    expect(rec.canCommit).toBe(true);
    expect(rec.blockers.map((b) => b.code)).not.toContain('gst_alias_conflict');
    expect(rec.warnings.map((w) => w.code)).toContain('gst_alias_saved_twice');
    const c = commitGst(validated, ledger());
    expect(c.mismatches).toEqual([]);
    expect(c.state.gstClients[0].filings['April 2024'].fees).toBe(250);
    expect(c.state.gstClients[0].filings['May 2024'].fees).toBe(450);
  });

  it('withoutConflictedMonths only removes touched conflicts', () => {
    const conflicts = findGstAliasConflicts(ledger(), [{ userId: 'dup.user', filings: { 'Apr 2024': {}, 'May 2024': {} } }]);
    const out = withoutConflictedMonths([{ userId: 'dup.user', filings: { 'Apr 2024': 1, 'May 2024': 2 } as Record<string, unknown> }], conflicts);
    expect(Object.keys(out[0].filings)).toEqual(['May 2024']);
  });
});

describe('dashboards do not count an aliased month as pending', () => {
  const NOW = new Date(2025, 6, 20, 10, 0, 0);
  const fy: DashScope = { kind: 'fy', fy: 'FY 2025-26' };
  const base = (filings: GstClientRecord['filings']): LedgerState => ({
    ...emptyLedger(),
    gstMonths: ['Apr 2025', 'May 2025'],
    gstClients: [company({ id: 'g', userId: 'g.user', createdAt: '2025-04-02T00:00:00.000Z', filings })],
  });

  it('a filing saved as "April 2025" counts as filed, exactly like "Apr 2025"', () => {
    const canonical = computeDashboard(base({ 'Apr 2025': filing('Apr 2025', 100), 'May 2025': filing('May 2025', 100) }) as never, fy, resolveMonthRange(fy, 'full', null, NOW), NOW);
    const aliased = computeDashboard(base({ 'April 2025': filing('April 2025', 100), 'May-25': filing('May-25', 100) }) as never, fy, resolveMonthRange(fy, 'full', null, NOW), NOW);
    expect(aliased.gst.pending).toBe(canonical.gst.pending);
    expect(aliased.gst.completed).toBe(canonical.gst.completed);
    const apr = aliased.gst.monthRows.find((r) => r.month === 'Apr 2025')!;
    expect(apr).toMatchObject({ filed: 1, pending: 0 });
  });

  it('the month summary has one row per month even if gstMonths lists two spellings', () => {
    const clients = base({ 'Apr 2025': filing('Apr 2025', 100) }).gstClients;
    const s = computeGstMonthSummary(clients, ['Apr 2025', 'April 2025']);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ month: 'Apr 2025', companies: 1, fees: 100 });
    expect(s.totalFees).toBe(100); // not double counted
  });

  it('a company holding both spellings is counted once (the canonical entry), never summed', () => {
    const clients = base({ 'Apr 2025': filing('Apr 2025', 100), 'April 2025': filing('April 2025', 250) }).gstClients;
    const s = computeGstMonthSummary(clients, ['Apr 2025']);
    expect(s.totalFees).toBe(100);
    expect(s.totalEntries).toBe(1);
  });
});
