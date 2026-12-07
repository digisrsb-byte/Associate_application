/**
 * Period registry: maps an assessment-year / GST-month LABEL to an opaque,
 * stable period id (`per_<uuid>`). Custom values for filings are keyed by the
 * period id, so renaming a label never orphans or re-targets values.
 */
import { CustomFieldError, type PeriodKind, type PeriodRow } from './types.ts';
import { normalizePeriodLabel } from './recordKeys.ts';
import type { StoreTx } from './storage.ts';

export const PERIOD_ID_PREFIX = 'per_';

export function isPeriodId(v: unknown): v is string {
  return typeof v === 'string' && /^per_[0-9a-f-]{36}$/.test(v);
}

export function requireLabel(label: unknown): string {
  const l = normalizePeriodLabel(label);
  if (!l) throw new CustomFieldError('INVALID_PERIOD', 'Invalid period label.');
  return l;
}

export async function lookupPeriod(
  tx: StoreTx,
  kind: PeriodKind,
  label: string
): Promise<PeriodRow | null> {
  return tx.getPeriodByLabel(kind, requireLabel(label));
}

export async function getOrCreatePeriod(
  tx: StoreTx,
  kind: PeriodKind,
  label: string,
  newId: () => string,
  nowIso: string
): Promise<PeriodRow> {
  const l = requireLabel(label);
  const found = await tx.getPeriodByLabel(kind, l);
  if (found) return found;
  const row: PeriodRow = {
    kind,
    id: `${PERIOD_ID_PREFIX}${newId()}`,
    label: l,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await tx.savePeriod(row, true);
  return row;
}

export type RenameOutcome = 'renamed' | 'already-renamed' | 'no-custom-data' | 'unchanged';

/**
 * Atomic, idempotent label rename (single transaction at the caller).
 *  - old exists, new free      → rename (id and all values preserved)
 *  - old exists, new exists    → conflict (never merge two periods)
 *  - old missing, new exists   → already renamed (idempotent retry)
 *  - neither registered        → nothing to do
 */
export async function renamePeriodLabel(
  tx: StoreTx,
  kind: PeriodKind,
  oldLabel: string,
  newLabel: string,
  nowIso: string
): Promise<RenameOutcome> {
  const from = requireLabel(oldLabel);
  const to = requireLabel(newLabel);
  if (from === to) return 'unchanged';
  const oldRow = await tx.getPeriodByLabel(kind, from);
  const newRow = await tx.getPeriodByLabel(kind, to);
  if (oldRow && newRow) {
    throw new CustomFieldError(
      'PERIOD_LABEL_CONFLICT',
      'The target period label already has custom data.',
      409
    );
  }
  if (oldRow) {
    await tx.savePeriod({ ...oldRow, label: to, updatedAt: nowIso }, false);
    return 'renamed';
  }
  return newRow ? 'already-renamed' : 'no-custom-data';
}
