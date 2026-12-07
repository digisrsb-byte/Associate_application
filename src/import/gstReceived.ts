/**
 * What an import really does with a GST company's "Received" figure.
 *
 * A GST company records receipts in one of two ways, and the import must never mix them up:
 *
 *  - payment accounting  – receipts live in dated payment lines (+ an unallocated amount).
 *                          The file's company-level Received figure is NEVER applied; the
 *                          payment lines are left exactly as saved.
 *  - legacy pool         – one company-level `totalReceived`. The file figure is applied only
 *                          when it fills an empty total, or when the user explicitly chose to
 *                          replace a different saved amount (`resolution.gstSavedReceived`).
 *
 * New companies start in the legacy pool with the file figure.
 *
 * This module is the single source of truth: the preview, the apply step and the post-save
 * verification all call `planGstReceived`, so they cannot disagree.
 *
 * Pure, no I/O, no logging of customer data.
 */
import type { GstClientRecord, LedgerState } from '../types/ledger.ts';
import { gstClientUsesPaymentAccounting, sumGstClientPaymentLines } from '../utils/ledgerUtils.ts';
import { roundPaise } from './amounts.ts';
import { maskIdentifier } from './reconcile.ts';
import type { GstReceivedLine, GstReceivedSummary } from './reconcile.ts';

export type GstReceivedKind = 'new' | 'payments' | 'legacy';
export type GstReceivedAction = 'set' | 'same' | 'keep' | 'ignored' | 'none';

export type GstReceivedPlan = {
  kind: GstReceivedKind;
  /** What the ledger holds now (pool, or payment lines + unallocated). */
  saved: number;
  /** The figure in the file (0 when blank / absent). */
  file: number;
  /** The company-level `totalReceived` after the import. */
  applied: number;
  /** The part of the file figure that takes effect (what the review calls "will be applied"). */
  effective: number;
  action: GstReceivedAction;
  /** Saved pool differs from a positive file figure: needs the user's explicit choice. */
  conflict: boolean;
};

export function planGstReceived(
  existing: GstClientRecord | undefined,
  fileValue: number,
  choice: 'keep' | 'file' = 'keep'
): GstReceivedPlan {
  const n = Number(fileValue);
  const file = Number.isFinite(n) && n > 0 ? roundPaise(n) : 0;

  if (!existing) {
    return {
      kind: 'new',
      saved: 0,
      file,
      applied: file,
      effective: file,
      action: file > 0 ? 'set' : 'none',
      conflict: false,
    };
  }

  if (gstClientUsesPaymentAccounting(existing)) {
    const savedPayments = roundPaise(
      sumGstClientPaymentLines(existing) + (Number(existing.unallocatedReceived) || 0)
    );
    return {
      kind: 'payments',
      saved: savedPayments,
      file,
      applied: Number(existing.totalReceived) || 0,
      effective: 0,
      action: file > 0 ? 'ignored' : 'none',
      conflict: false,
    };
  }

  const saved = Number(existing.totalReceived) || 0;
  if (file === 0) {
    return { kind: 'legacy', saved, file, applied: saved, effective: 0, action: 'none', conflict: false };
  }
  if (Math.abs(file - saved) < 0.005) {
    return { kind: 'legacy', saved, file, applied: saved, effective: file, action: 'same', conflict: false };
  }
  if (!(saved > 0)) {
    return { kind: 'legacy', saved, file, applied: file, effective: file, action: 'set', conflict: false };
  }
  // A different, positive saved amount: only an explicit choice may replace it.
  if (choice === 'file') {
    return { kind: 'legacy', saved, file, applied: file, effective: file, action: 'set', conflict: true };
  }
  return { kind: 'legacy', saved, file, applied: saved, effective: 0, action: 'keep', conflict: true };
}

type IncomingReceived = { userId: string; companyName?: string; totalReceived: number };

const MAX_LINES = 100;

/** Plans for every company of the file, plus the summary shown in the review. */
export function summariseGstReceived(
  ledger: Pick<LedgerState, 'gstClients'>,
  companies: IncomingReceived[],
  choice: 'keep' | 'file' | undefined
): { summary: GstReceivedSummary; plans: Map<string, GstReceivedPlan> } {
  const byUser = new Map(ledger.gstClients.map((c) => [c.userId.toLowerCase(), c] as const));
  const plans = new Map<string, GstReceivedPlan>();
  const counts = { new: 0, payments: 0, legacy: 0 };
  const lines: GstReceivedLine[] = [];
  let fileTotal = 0;
  let appliedTotal = 0;
  let conflicts = 0;
  let truncated = false;
  for (const c of companies) {
    const key = c.userId.toLowerCase();
    const plan = planGstReceived(byUser.get(key), c.totalReceived, choice ?? 'keep');
    plans.set(key, plan);
    counts[plan.kind] += 1;
    fileTotal += plan.file;
    appliedTotal += plan.effective;
    if (plan.conflict) conflicts += 1;
    // Companies where the file says nothing and nothing changes are not listed.
    if (plan.action === 'none' && plan.file === 0) continue;
    if (lines.length >= MAX_LINES) {
      truncated = true;
      continue;
    }
    lines.push({
      company: maskIdentifier(c.userId),
      kind: plan.kind,
      saved: plan.saved,
      file: plan.file,
      applied: plan.kind === 'payments' ? 0 : plan.effective,
      action: plan.action,
    });
  }
  return {
    plans,
    summary: {
      counts,
      fileTotal: roundPaise(fileTotal),
      appliedTotal: roundPaise(appliedTotal),
      notAppliedTotal: roundPaise(fileTotal - appliedTotal),
      conflicts,
      lines,
      truncated,
    },
  };
}
