import { describe, expect, it } from 'vitest';
import type {
  ClientRecord,
  GstClientRecord,
  LedgerState,
} from '../../src/types/ledger.ts';
import {
  ayToFy,
  collectDashboardFys,
  computeDashboard,
  monthInputToKey,
  monthKeyToInput,
  resolveMonthRange,
  type DashScope,
} from '../../src/utils/dashboardData.ts';
import {
  computeGstClientTotals,
  getMonthsForGstFinancialYear,
} from '../../src/utils/ledgerUtils.ts';
import {
  computeGstFyDashboardTotals,
  computeYearSummary,
} from '../../src/utils/summaryUtils.ts';

// "Today" = 20 Jul 2025 → current FY is FY 2025-26, current month is Jul 2025.
const NOW = new Date(2025, 6, 20, 10, 0, 0);

function filing(
  ay: string,
  p: Partial<ClientRecord['filings'][string]>
): ClientRecord['filings'][string] {
  return {
    assessmentYear: ay,
    filingDate: '',
    fees: 0,
    received: 0,
    balance: 0,
    paymentType: '',
    paymentReceiveDate: '',
    ...p,
  };
}

const clientA: ClientRecord = {
  id: 'a',
  name: 'Alpha',
  pan: 'AAAPA1111A',
  phone: '9000000001',
  referenceNumber: '',
  createdAt: '2025-04-10T08:00:00.000Z',
  updatedAt: '',
  filings: {
    'AY 2025-26': filing('AY 2025-26', {
      filingDate: '2025-07-01',
      fees: 1000,
      received: 400,
      balance: 600,
      paymentReceiveDate: '2025-08-10',
    }),
  },
};
// Entry saved but no filing date → "in progress"
const clientB: ClientRecord = {
  ...clientA,
  id: 'b',
  name: 'Bravo',
  pan: 'BBBPB2222B',
  filings: {
    'AY 2025-26': filing('AY 2025-26', { fees: 500, received: 0, balance: 500 }),
  },
};
// Registered before the FY, no AY 2025-26 entry → pending
const clientC: ClientRecord = {
  ...clientA,
  id: 'c',
  name: 'Charlie',
  pan: 'CCCPC3333C',
  createdAt: '2025-05-01T08:00:00.000Z',
  filings: {},
};
const clientD: ClientRecord = {
  ...clientA,
  id: 'd',
  name: 'Delta',
  pan: 'DDDPD4444D',
  createdAt: '2024-04-01T08:00:00.000Z',
  filings: {
    'AY 2024-25': filing('AY 2024-25', {
      filingDate: '2024-09-01',
      fees: 300,
      received: 300,
      balance: 0,
      paymentReceiveDate: '2024-09-05',
    }),
  },
};
// Imported later than the FY ended → must not be "pending" for old FYs
const clientLate: ClientRecord = {
  ...clientA,
  id: 'late',
  name: 'Late',
  pan: 'LLLPL5555L',
  createdAt: '2030-01-01T00:00:00.000Z',
  filings: {},
};

const g1: GstClientRecord = {
  id: 'g1',
  companyName: 'Gamma Pvt',
  userId: 'g1user',
  phone: '',
  referenceNumber: '',
  totalReceived: 0,
  createdAt: '2025-04-02T00:00:00.000Z',
  updatedAt: '',
  filings: {
    'Apr 2025': {
      month: 'Apr 2025',
      fees: 100,
      interest: 0,
      tax: 0,
      total: 100,
      payments: [
        {
          id: 'p1',
          amount: 60,
          paymentDate: '2025-05-15',
          paymentMode: 'UPI',
          createdAt: '',
        },
      ],
    },
    // Legacy month scalar (no payments array) → receipt has no date
    'May 2025': {
      month: 'May 2025',
      fees: 200,
      interest: 0,
      tax: 0,
      total: 200,
      received: 50,
    },
  },
};
const g2: GstClientRecord = {
  ...g1,
  id: 'g2',
  companyName: 'Delta GST',
  userId: 'g2user',
  unallocatedReceived: 30,
  filings: {},
};

const ledger: Pick<
  LedgerState,
  'assessmentYears' | 'clients' | 'gstMonths' | 'gstClients' | 'othersWorks'
> = {
  assessmentYears: ['AY 2024-25', 'AY 2025-26'],
  clients: [clientA, clientB, clientC, clientD, clientLate],
  gstMonths: ['Apr 2025', 'May 2025'],
  gstClients: [g1, g2],
  othersWorks: [],
};

const fy2526: DashScope = { kind: 'fy', fy: 'FY 2025-26' };
const range = (scope: DashScope) => resolveMonthRange(scope, 'full', null, NOW);

describe('dashboardData helpers', () => {
  it('maps AY to FY and lists FYs from IT + GST data', () => {
    expect(ayToFy('AY 2025-26')).toBe('FY 2025-26');
    expect(ayToFy('garbage')).toBe('');
    expect(collectDashboardFys(ledger, NOW)).toEqual(['FY 2024-25', 'FY 2025-26']);
  });

  it('resolves month ranges (FY, last N, custom, month inputs)', () => {
    const full = resolveMonthRange(fy2526, 'full', null, NOW);
    expect(monthKeyToInput(full.startKey)).toBe('2025-04');
    expect(monthKeyToInput(full.endKey)).toBe('2026-03');
    const last3 = resolveMonthRange(fy2526, 'last3', null, NOW);
    expect(monthKeyToInput(last3.startKey)).toBe('2025-05');
    expect(monthKeyToInput(last3.endKey)).toBe('2025-07');
    const custom = resolveMonthRange(
      fy2526,
      'custom',
      { from: '2025-09', to: '2025-06' },
      NOW
    );
    expect(monthKeyToInput(custom.startKey)).toBe('2025-06');
    expect(monthKeyToInput(custom.endKey)).toBe('2025-09');
    expect(monthInputToKey('nope')).toBeNull();
  });
});

describe('computeDashboard — FY scope', () => {
  const m = computeDashboard(ledger, fy2526, range(fy2526), NOW);

  it('IT totals equal the existing IT summary for the FY AY', () => {
    const ref = computeYearSummary(ledger.clients, ['AY 2025-26']);
    expect(m.totals.it.billed).toBe(ref.totalBilled);
    expect(m.totals.it.received).toBe(ref.totalReceived);
    expect(m.totals.it.outstanding).toBe(ref.totalOutstanding);
    expect(m.totals.it).toMatchObject({
      billed: 1500,
      received: 400,
      outstanding: 1100,
      entries: 2,
    });
  });

  it('GST totals equal the existing FY totals; unallocated stays separate', () => {
    const ref = computeGstFyDashboardTotals(
      ledger.gstClients,
      getMonthsForGstFinancialYear('FY 2025-26')
    );
    expect(m.totals.gst.billed).toBe(ref.totalBilled);
    expect(m.totals.gst.received).toBe(ref.totalReceived);
    expect(m.totals.gst.outstanding).toBe(ref.totalOutstanding);
    expect(m.totals.gst).toMatchObject({
      billed: 300,
      received: 110,
      outstanding: 190,
      unallocated: 30,
      unallocatedExcluded: true,
    });
  });

  it('combines IT + GST once without double counting', () => {
    expect(m.totals.combined).toEqual({
      billed: 1800,
      received: 510,
      outstanding: 1290,
    });
    expect(m.totals.combined.billed - m.totals.combined.received).toBe(
      m.totals.combined.outstanding
    );
  });

  it('IT filing overview: filed / in progress / pending (registered by FY end)', () => {
    expect(m.it.completed).toBe(1); // Alpha has a filing date
    expect(m.it.inProgress).toBe(1); // Bravo: entry without date
    // Charlie + Delta registered by FY end and have no AY 2025-26 entry;
    // "Late" was registered after the FY ended and is not counted.
    expect(m.it.pendingClients.map((c) => c.name)).toEqual(['Charlie', 'Delta']);
    expect(m.it.pending).toBe(2);
    expect(m.it.totalClients).toBe(5);
    expect(m.it.withFilings).toBe(2);
    expect(Math.round(m.it.progressPct)).toBe(25);
  });

  it('IT year-wise table lists every AY with entries, newest first', () => {
    expect(m.it.yearRows.map((r) => r.ay)).toEqual(['AY 2025-26', 'AY 2024-25']);
    expect(m.it.yearRows[0]).toMatchObject({ entries: 2, completed: 1, outstanding: 1100 });
  });

  it('GST month progress counts months up to the current month only', () => {
    const rows = Object.fromEntries(m.gst.monthRows.map((r) => [r.month, r]));
    expect(rows['Apr 2025']).toMatchObject({ filed: 1, expected: 2, pending: 1 });
    expect(rows['May 2025']).toMatchObject({ filed: 1, pending: 1 });
    expect(rows['Jun 2025']).toMatchObject({ filed: 0, pending: 2 });
    expect(rows['Jul 2025']).toMatchObject({ isCurrent: true, pending: 2 });
    expect(rows['Aug 2025']).toMatchObject({ isFuture: true, pending: 0, expected: 0 });
    expect(m.gst.completed).toBe(2);
    expect(m.gst.pending).toBe(6);
    expect(m.gst.pendingCompanies[0].companyName).toBe('Delta GST');
    expect(m.gst.pendingCompanies[0].pendingMonths).toHaveLength(4);
  });

  it('monthly collections reconcile with the totals (placed + unplaced)', () => {
    const aug = m.analytics.monthly.find((x) => x.label === 'Aug 2025')!;
    const may = m.analytics.monthly.find((x) => x.label === 'May 2025')!;
    expect(aug.it).toBe(400);
    // May: dated payment line (60, paid in May for the Apr filing) + the legacy
    // May filing's receipt (50) which has no date and sits in its filing month.
    expect(may.gst).toBe(110);
    expect(m.analytics.gstByFilingMonth).toBe(50);
    const placedIt = m.analytics.monthly.reduce((s, x) => s + x.it, 0);
    const placedGst = m.analytics.monthly.reduce((s, x) => s + x.gst, 0);
    expect(placedIt + m.analytics.unplaced.it).toBe(m.totals.it.received);
    expect(placedGst + m.analytics.unplaced.gst).toBe(m.totals.gst.received);
    expect(m.analytics.unplaced.gst).toBe(0);
  });

  it('receipts outside the selected range are reported as unplaced, not lost', () => {
    const narrow = resolveMonthRange(fy2526, 'custom', { from: '2025-04', to: '2025-04' }, NOW);
    const n = computeDashboard(ledger, fy2526, narrow, NOW);
    const placedIt = n.analytics.monthly.reduce((s, x) => s + x.it, 0);
    const placedGst = n.analytics.monthly.reduce((s, x) => s + x.gst, 0);
    expect(placedIt + n.analytics.unplaced.it).toBe(n.totals.it.received);
    expect(placedGst + n.analytics.unplaced.gst).toBe(n.totals.gst.received);
    expect(n.analytics.unplaced.it).toBe(400);
  });

  it('outstanding list ranks real balances and flags unpaid vs partial', () => {
    const items = m.pending.outstandingItems;
    expect(items.map((i) => [i.name, i.outstanding, i.status])).toEqual([
      ['Alpha', 600, 'partial'],
      ['Bravo', 500, 'unpaid'],
      ['Gamma Pvt', 190, 'partial'],
    ]);
    expect(m.pending.outstandingItCount).toBe(2);
    expect(m.pending.outstandingGstCount).toBe(1);
  });

  it('reminders only describe real data conditions', () => {
    const ids = m.pending.reminders.map((r) => r.id);
    expect(ids).toContain('gst-unallocated');
    expect(ids).toContain('it-no-date');
    expect(ids).not.toContain('others-pending');
  });

  it('FY comparison rows reuse the same per-FY accounting', () => {
    const row = m.analytics.fyRows.find((r) => r.fy === 'FY 2025-26')!;
    expect(row.itReceived).toBe(400);
    expect(row.gstReceived).toBe(110);
    const prev = m.analytics.fyRows.find((r) => r.fy === 'FY 2024-25')!;
    expect(prev.itReceived).toBe(300);
    expect(prev.gstReceived).toBe(0);
  });

  it('recent activities come from record dates only (bulk days are grouped)', () => {
    const titles = m.activities.map((a) => a.title);
    expect(titles.some((t) => t.startsWith('New client added'))).toBe(true);
    // Never invents events beyond today.
    for (const a of m.activities) expect(a.ts).toBeLessThanOrEqual(NOW.getTime() + 864e5);
    // Sorted newest first.
    for (let i = 1; i < m.activities.length; i++) {
      expect(m.activities[i - 1].ts).toBeGreaterThanOrEqual(m.activities[i].ts);
    }
  });
});

describe('computeDashboard — all-years scope', () => {
  const all: DashScope = { kind: 'all' };
  const m = computeDashboard(ledger, all, range(all), NOW);

  it('uses company-wide GST totals (unallocated included in received)', () => {
    let received = 0;
    let outstanding = 0;
    for (const c of ledger.gstClients) {
      const t = computeGstClientTotals(c);
      received += t.totalReceived;
      outstanding += t.outstandingTotal;
    }
    expect(m.totals.gst.received).toBe(received);
    expect(m.totals.gst.outstanding).toBe(outstanding);
    expect(m.totals.gst.unallocatedExcluded).toBe(false);
  });

  it('IT totals span every assessment year', () => {
    const ref = computeYearSummary(ledger.clients, ['AY 2024-25', 'AY 2025-26']);
    expect(m.totals.it.received).toBe(ref.totalReceived);
    expect(m.totals.it.outstanding).toBe(ref.totalOutstanding);
  });

  it('pending clients are those with no filing at all', () => {
    expect(m.it.pendingClients.map((c) => c.name).sort()).toEqual(['Charlie', 'Late']);
  });
});

describe('computeDashboard — empty and future states', () => {
  it('handles an empty ledger without NaN or crashes', () => {
    const empty = computeDashboard(
      { assessmentYears: [], clients: [], gstMonths: [], gstClients: [], othersWorks: [] },
      fy2526,
      range(fy2526),
      NOW
    );
    expect(empty.totals.combined).toEqual({ billed: 0, received: 0, outstanding: 0 });
    expect(empty.totals.collectionPct).toBe(0);
    expect(empty.it.progressPct).toBe(0);
    expect(empty.gst.progressPct).toBe(0);
    expect(empty.activities).toEqual([]);
    expect(empty.pending.alertCount).toBe(0);
  });

  it('a future FY has no pending filings (nothing is due yet)', () => {
    const future: DashScope = { kind: 'fy', fy: 'FY 2030-31' };
    const m = computeDashboard(ledger, future, range(future), NOW);
    expect(m.it.upcoming).toBe(true);
    expect(m.it.pending).toBe(0);
    expect(m.gst.pending).toBe(0);
  });
});
