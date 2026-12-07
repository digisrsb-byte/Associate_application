/**
 * Independent post-apply check for an import commit.
 *
 * The apply step merges incoming rows into the ledger with blank-vs-zero,
 * skip-existing and payment-preserving rules. This module recomputes — from the
 * ledger BEFORE the change and the payload only — what the totals of the
 * touched filings must be, and compares that with the ledger AFTER the change.
 * Any difference means money was lost or invented; the caller aborts inside the
 * ledger mutation so nothing is saved.
 *
 * Pure functions, no I/O, no logging of customer data.
 */
import type { GstClientRecord, LedgerState } from '../types/ledger.ts';
import { gstClientUsesPaymentAccounting } from '../utils/ledgerUtils.ts';
import { parseGstMonth } from './periods.ts';
import { planGstReceived } from './gstReceived.ts';
import type { ImportPolicies } from './validateImport.ts';

export type Totals = Record<string, number>;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

type ItIncoming = {
  pan: string;
  filings: Record<
    string,
    {
      fees?: number;
      received?: number;
      blankFields?: readonly string[];
      updateOnly?: boolean;
    }
  >;
};

function isBlank(
  f: { blankFields?: readonly string[] },
  field: string,
  value: number
): boolean {
  return f.blankFields ? f.blankFields.includes(field) : value === 0;
}

/** What the filings of the file must add up to AFTER the import (IT). */
export function expectedItTotals(
  before: LedgerState,
  clients: ItIncoming[],
  policies: ImportPolicies
): Totals {
  let fees = 0;
  let received = 0;
  const byPan = new Map(before.clients.map((c) => [c.pan.toUpperCase(), c] as const));
  for (const inc of clients) {
    const existing = byPan.get(inc.pan.toUpperCase());
    for (const [ay, f] of Object.entries(inc.filings)) {
      const prev = existing?.filings?.[ay];
      const inFees = Math.max(0, Number(f.fees) || 0);
      const inRecd = Math.max(0, Number(f.received) || 0);
      if (!prev) {
        if (f.updateOnly) continue;
        fees += inFees;
        received += inRecd;
        continue;
      }
      if (policies.onConflict === 'skip') {
        fees += Number(prev.fees) || 0;
        received += Number(prev.received) || 0;
        continue;
      }
      fees += isBlank(f, 'fees', inFees) ? Number(prev.fees) || 0 : inFees;
      received += isBlank(f, 'received', inRecd) ? Number(prev.received) || 0 : inRecd;
    }
  }
  return { fees: r2(fees), received: r2(received) };
}

/** The same filings, read from the ledger after the import. */
export function actualItTotals(after: LedgerState, clients: ItIncoming[]): Totals {
  let fees = 0;
  let received = 0;
  const byPan = new Map(after.clients.map((c) => [c.pan.toUpperCase(), c] as const));
  for (const inc of clients) {
    const c = byPan.get(inc.pan.toUpperCase());
    for (const ay of Object.keys(inc.filings)) {
      const f = c?.filings?.[ay];
      if (!f) continue;
      fees += Number(f.fees) || 0;
      received += Number(f.received) || 0;
    }
  }
  return { fees: r2(fees), received: r2(received) };
}

type GstIncoming = {
  userId: string;
  totalReceived: number;
  filings: Record<
    string,
    { fees?: number; interest?: number; tax?: number; blankFields?: readonly string[] }
  >;
};

function canon(label: string): string {
  const p = parseGstMonth(label);
  return p.ok ? p.value : String(label).trim();
}

function findFiling(c: GstClientRecord | undefined, month: string) {
  if (!c?.filings) return undefined;
  const key = canon(month);
  if (c.filings[key]) return c.filings[key];
  for (const k of Object.keys(c.filings)) if (canon(k) === key) return c.filings[k];
  return undefined;
}

export function expectedGstTotals(
  before: LedgerState,
  companies: GstIncoming[],
  policies: ImportPolicies,
  receivedChoice?: 'keep' | 'file'
): Totals {
  const t = { fees: 0, interest: 0, tax: 0 };
  // Received (company-level pool): only companies on the legacy pool carry it. Payment-accounting
  // companies are measured separately (their payment lines must not change at all).
  let receivedPool = 0;
  const seen = new Set<string>();
  const byUser = new Map(before.gstClients.map((c) => [c.userId.toLowerCase(), c] as const));
  for (const inc of companies) {
    const existing = byUser.get(inc.userId.toLowerCase());
    const uk = inc.userId.toLowerCase();
    if (!seen.has(uk)) {
      seen.add(uk);
      const plan = planGstReceived(existing, inc.totalReceived, receivedChoice ?? 'keep');
      if (plan.kind !== 'payments') receivedPool += plan.applied;
    }
    for (const [m, f] of Object.entries(inc.filings)) {
      const prev = findFiling(existing, m);
      const incoming = {
        fees: Math.max(0, Number(f.fees) || 0),
        interest: Math.max(0, Number(f.interest) || 0),
        tax: Math.max(0, Number(f.tax) || 0),
      };
      if (!prev) {
        t.fees += incoming.fees;
        t.interest += incoming.interest;
        t.tax += incoming.tax;
        continue;
      }
      if (policies.onConflict === 'skip') {
        t.fees += Number(prev.fees) || 0;
        t.interest += Number(prev.interest) || 0;
        t.tax += Number(prev.tax) || 0;
        continue;
      }
      const provided = (field: 'fees' | 'interest' | 'tax') =>
        f.blankFields ? !f.blankFields.includes(field) : incoming[field] !== 0;
      if (!provided('fees') && !provided('interest') && !provided('tax')) {
        t.fees += Number(prev.fees) || 0;
        t.interest += Number(prev.interest) || 0;
        t.tax += Number(prev.tax) || 0;
        continue;
      }
      for (const field of ['fees', 'interest', 'tax'] as const) {
        t[field] += provided(field) ? incoming[field] : Math.max(0, Number(prev[field]) || 0);
      }
    }
  }
  return {
    fees: r2(t.fees),
    interest: r2(t.interest),
    tax: r2(t.tax),
    billed: r2(t.fees + t.interest + t.tax),
    receivedPool: r2(receivedPool),
  };
}

export function actualGstTotals(after: LedgerState, companies: GstIncoming[]): Totals {
  const t = { fees: 0, interest: 0, tax: 0, billed: 0 };
  let receivedPool = 0;
  const seen = new Set<string>();
  const byUser = new Map(after.gstClients.map((c) => [c.userId.toLowerCase(), c] as const));
  for (const inc of companies) {
    const c = byUser.get(inc.userId.toLowerCase());
    const uk = inc.userId.toLowerCase();
    if (c && !seen.has(uk)) {
      seen.add(uk);
      if (!gstClientUsesPaymentAccounting(c)) receivedPool += Number(c.totalReceived) || 0;
    }
    for (const m of Object.keys(inc.filings)) {
      const f = findFiling(c, m);
      if (!f) continue;
      t.fees += Number(f.fees) || 0;
      t.interest += Number(f.interest) || 0;
      t.tax += Number(f.tax) || 0;
      t.billed += Number(f.total) || 0;
    }
  }
  return {
    fees: r2(t.fees),
    interest: r2(t.interest),
    tax: r2(t.tax),
    billed: r2(t.billed),
    receivedPool: r2(receivedPool),
  };
}

export function compareTotals(
  expected: Totals,
  actual: Totals,
  labels: Record<string, string> = {}
): string[] {
  const out: string[] = [];
  for (const k of Object.keys(expected)) {
    if (Math.abs((expected[k] ?? 0) - (actual[k] ?? 0)) > 0.005) {
      out.push(
        `${labels[k] ?? k}: expected ${expected[k].toFixed(2)} after import, ledger has ${(actual[k] ?? 0).toFixed(2)}`
      );
    }
  }
  return out;
}

/* ---- GST: payments and received are never lost ---------------------------- */

export type GstProtected = {
  /** Σ payments per canonical month. */
  paymentsByMonth: Record<string, { count: number; sum: number }>;
  unallocated: number;
  totalReceived: number;
  usesPayments: boolean;
};

export function snapshotGstProtected(
  state: LedgerState,
  companies: Array<{ userId: string }>
): Map<string, GstProtected> {
  const wanted = new Set(companies.map((c) => c.userId.toLowerCase()));
  const out = new Map<string, GstProtected>();
  for (const c of state.gstClients) {
    const key = c.userId.toLowerCase();
    if (!wanted.has(key)) continue;
    const paymentsByMonth: GstProtected['paymentsByMonth'] = {};
    for (const [m, f] of Object.entries(c.filings || {})) {
      const list = f.payments ?? [];
      const k = canon(m);
      const cur = paymentsByMonth[k] ?? { count: 0, sum: 0 };
      cur.count += list.length;
      cur.sum = r2(cur.sum + list.reduce((s, p) => s + (Number(p.amount) || 0), 0));
      paymentsByMonth[k] = cur;
    }
    out.set(key, {
      paymentsByMonth,
      unallocated: Number(c.unallocatedReceived) || 0,
      totalReceived: Number(c.totalReceived) || 0,
      usesPayments: gstClientUsesPaymentAccounting(c),
    });
  }
  return out;
}

/** Violations of "an import never loses payments, legacy received or unallocated receipts". */
export function verifyGstProtected(
  before: Map<string, GstProtected>,
  after: LedgerState,
  companies: GstIncoming[],
  receivedChoice?: 'keep' | 'file'
): string[] {
  const out: string[] = [];
  const byUser = new Map(after.gstClients.map((c) => [c.userId.toLowerCase(), c] as const));
  for (const inc of companies) {
    const key = inc.userId.toLowerCase();
    const was = before.get(key);
    if (!was) continue;
    const c = byUser.get(key);
    if (!c) {
      out.push('A GST company that existed before the import is missing afterwards.');
      continue;
    }
    const nowByMonth: GstProtected['paymentsByMonth'] = {};
    for (const [m, f] of Object.entries(c.filings || {})) {
      const list = f.payments ?? [];
      const k = canon(m);
      const cur = nowByMonth[k] ?? { count: 0, sum: 0 };
      cur.count += list.length;
      cur.sum = r2(cur.sum + list.reduce((s, p) => s + (Number(p.amount) || 0), 0));
      nowByMonth[k] = cur;
    }
    for (const [m, w] of Object.entries(was.paymentsByMonth)) {
      const n = nowByMonth[m] ?? { count: 0, sum: 0 };
      if (n.count !== w.count || Math.abs(n.sum - w.sum) > 0.005) {
        out.push(`Payments recorded against ${m} changed (${w.count} → ${n.count}).`);
      }
    }
    if (Math.abs((Number(c.unallocatedReceived) || 0) - was.unallocated) > 0.005) {
      out.push('Unallocated received amount changed.');
    }
    if (was.usesPayments) {
      // Payment lines + unallocated were verified above; the legacy pool must not move either,
      // and the company must still be on payment accounting.
      if (!gstClientUsesPaymentAccounting(c)) {
        out.push('A payment-accounting company lost its payment lines.');
      }
      if (Math.abs((Number(c.totalReceived) || 0) - was.totalReceived) > 0.005) {
        out.push('A payment-accounting company\u2019s saved received total changed.');
      }
    } else {
      // Same single rule the apply step uses (gstReceived.ts), evaluated on the ledger BEFORE the import.
      const expected = planGstReceived(
        { totalReceived: was.totalReceived, filings: {} } as unknown as GstClientRecord,
        inc.totalReceived,
        receivedChoice ?? 'keep'
      ).applied;
      if (Math.abs((Number(c.totalReceived) || 0) - expected) > 0.005) {
        out.push(
          `Company total received: expected ${expected.toFixed(2)} after import, ledger has ${(
            Number(c.totalReceived) || 0
          ).toFixed(2)}.`
        );
      }
    }
  }
  return out;
}
