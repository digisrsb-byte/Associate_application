/**
 * Smart Excel import (server side): turns a validated custom-column draft into
 * one atomic custom-field apply plan, after the ledger import is saved.
 *
 * Imports crypto-backed record keys, so keep it out of browser bundles.
 */
import type { ImportApplyPlan } from '../customFields/service.ts';
import { extractLedgerRefs, ledgerRefId } from '../customFields/recordKeys.ts';
import type { LedgerState } from '../types/ledger.ts';
import type { CustomImportDraft } from './customColumnImport.ts';

export interface ResolvedImportPlan {
  plan: ImportApplyPlan;
  /** Draft records that could not be applied, with the reason. */
  skipped: Array<{ parent: string; period?: string; reason: string }>;
}

/**
 * Maps natural keys (PAN / User ID + period) to record ids and drops records
 * that do not exist after the import (e.g. a filing kept as-is by "skip
 * existing"). Everything left is applied in ONE atomic custom-field transaction.
 */
export function resolveImportPlan(args: {
  draft: CustomImportDraft;
  saved: LedgerState;
  /** `${parent}\u0001${period}` of filings that existed before and are kept unchanged. */
  keptFilings: Set<string>;
}): ResolvedImportPlan {
  const { draft, saved } = args;
  const index = extractLedgerRefs(saved);
  const idOf = new Map<string, string>();
  if (draft.domain === 'it') {
    for (const c of saved.clients) idOf.set(c.pan.toUpperCase(), c.id);
  } else {
    for (const g of saved.gstClients) idOf.set(g.userId.toLowerCase(), g.id);
  }
  const plan: ImportApplyPlan = {
    newDefinitions: draft.newDefinitions.map((d) => ({ tempId: d.tempId, input: d.input })),
    records: [],
  };
  const skipped: ResolvedImportPlan['skipped'] = [];
  for (const rec of draft.records) {
    const id = idOf.get(rec.parent);
    if (!id) {
      skipped.push({ parent: rec.parent, period: rec.period, reason: 'The record was not created by this import.' });
      continue;
    }
    if (rec.period !== undefined) {
      if (args.keptFilings.has(`${rec.parent}\u0001${rec.period}`)) {
        skipped.push({
          parent: rec.parent,
          period: rec.period,
          reason: 'Existing filing kept unchanged (skip existing).',
        });
        continue;
      }
      if (!index.refs.has(ledgerRefId(rec.entityType, id, rec.period))) {
        skipped.push({ parent: rec.parent, period: rec.period, reason: 'The filing was not created by this import.' });
        continue;
      }
      plan.records.push({
        ref: { entityType: rec.entityType, parentKey: id, periodLabel: rec.period },
        values: rec.values,
      });
    } else {
      plan.records.push({ ref: { entityType: rec.entityType, parentKey: id }, values: rec.values });
    }
  }
  return { plan, skipped };
}
