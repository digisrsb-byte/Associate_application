/**
 * Stable business record keys for custom values.
 *
 * Identity rules (see docs in service.ts):
 *  - it_client / gst_company / others_work → the record's own id
 *  - it_filing / gst_filing → (parent id, period) where the period label is
 *    mapped to an opaque, stable period id by the period registry
 * Editable personal data and storage row identifiers are never part of a key.
 */
import crypto from 'crypto';
import type { LedgerState } from '../types/ledger.ts';
import {
  CustomFieldError,
  ENTITY_PERIOD_KIND,
  isCustomEntityType,
  type CustomEntityType,
  type RecordKey,
  type RecordRef,
  type RecordResolver,
  type ResolvedRecord,
} from './types.ts';

export const MAX_PARENT_KEY_LENGTH = 200;
export const MAX_PERIOD_LABEL_LENGTH = 64;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export { isCustomEntityType };

export function entityNeedsPeriod(entityType: CustomEntityType): boolean {
  return ENTITY_PERIOD_KIND[entityType] !== undefined;
}

export function isValidParentKey(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= MAX_PARENT_KEY_LENGTH &&
    v === v.trim() &&
    !CONTROL_CHARS.test(v)
  );
}

export function normalizePeriodLabel(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t || t.length > MAX_PERIOD_LABEL_LENGTH || CONTROL_CHARS.test(t)) return null;
  return t;
}

/** Validates an external record reference; returns a normalised copy. */
export function validateRecordRef(ref: RecordRef): RecordRef {
  if (!ref || !isCustomEntityType(ref.entityType)) {
    throw new CustomFieldError('INVALID_ENTITY_TYPE', 'Unsupported record type.');
  }
  if (!isValidParentKey(ref.parentKey)) {
    throw new CustomFieldError('INVALID_RECORD_KEY', 'Invalid record identifier.');
  }
  if (entityNeedsPeriod(ref.entityType)) {
    const label = normalizePeriodLabel(ref.periodLabel);
    if (!label) {
      throw new CustomFieldError(
        'INVALID_PERIOD',
        'This record type requires a valid period label.'
      );
    }
    return { entityType: ref.entityType, parentKey: ref.parentKey, periodLabel: label };
  }
  if (ref.periodLabel !== undefined && ref.periodLabel !== '') {
    throw new CustomFieldError('INVALID_PERIOD', 'This record type has no period.');
  }
  return { entityType: ref.entityType, parentKey: ref.parentKey };
}

export function recordKeyString(key: RecordKey): string {
  return `${key.entityType}\u0001${key.parentKey}\u0001${key.periodId}`;
}

/** Index id of a ledger record: period is the display label, not a period id. */
export function ledgerRefId(entityType: string, parentKey: string, label = ''): string {
  return `${entityType}\u0001${parentKey}\u0001${label}`;
}

export interface LedgerRecordRef {
  entityType: CustomEntityType;
  parentKey: string;
  periodLabel?: string;
  /** Parent record instance witness: ledger createdAt ('' when absent). */
  witness: string;
  /** Source object kept (not serialised) so fingerprints are computed lazily. */
  source?: unknown;
}

export interface LedgerRefIndex {
  refs: Map<string, LedgerRecordRef>;
  assessmentYears: Set<string>;
  gstMonths: Set<string>;
}

/** A record the mutation declares as replaced (a new instance under an existing id). */
export interface ReplacedRecord {
  entityType: CustomEntityType;
  parentKey: string;
  periodLabel?: string;
}

export interface RemovedRef {
  entityType: CustomEntityType;
  parentKey: string;
  periodLabel?: string;
  witness: string;
  fingerprint: string;
}

function witnessOf(createdAt: unknown): string {
  return typeof createdAt === 'string' ? createdAt : '';
}

/** O(records) key extraction — no hashing here. */
export function extractLedgerRefs(ledger: LedgerState): LedgerRefIndex {
  const refs = new Map<string, LedgerRecordRef>();
  for (const c of ledger.clients || []) {
    const w = witnessOf(c.createdAt);
    refs.set(ledgerRefId('it_client', c.id), {
      entityType: 'it_client',
      parentKey: c.id,
      witness: w,
    });
    for (const [label, filing] of Object.entries(c.filings || {})) {
      refs.set(ledgerRefId('it_filing', c.id, label), {
        entityType: 'it_filing',
        parentKey: c.id,
        periodLabel: label,
        witness: w,
        source: filing,
      });
    }
  }
  for (const g of ledger.gstClients || []) {
    const w = witnessOf(g.createdAt);
    refs.set(ledgerRefId('gst_company', g.id), {
      entityType: 'gst_company',
      parentKey: g.id,
      witness: w,
    });
    for (const [label, filing] of Object.entries(g.filings || {})) {
      refs.set(ledgerRefId('gst_filing', g.id, label), {
        entityType: 'gst_filing',
        parentKey: g.id,
        periodLabel: label,
        witness: w,
        source: filing,
      });
    }
  }
  for (const o of ledger.othersWorks || []) {
    refs.set(ledgerRefId('others_work', o.id), {
      entityType: 'others_work',
      parentKey: o.id,
      witness: witnessOf(o.createdAt),
    });
  }
  return {
    refs,
    assessmentYears: new Set(ledger.assessmentYears || []),
    gstMonths: new Set(ledger.gstMonths || []),
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const o = value as Record<string, unknown>;
  const keys = Object.keys(o);
  // Copy + localeCompare: do not mutate shared key order unexpectedly (S2871).
  const sortedKeys = [...keys].sort((a, b) => a.localeCompare(b));
  return `{${sortedKeys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

/** Instance fingerprint: parent createdAt, plus a content hash for filings. */
export function fingerprintOf(ref: LedgerRecordRef): string {
  if (ref.source === undefined) return ref.witness;
  const h = crypto.createHash('sha256').update(stableStringify(ref.source)).digest('hex');
  return `${ref.witness}|${h.slice(0, 32)}`;
}

/**
 * Records present in `before` that are gone from `after` — or replaced by a
 * different instance with the same id (both parent `createdAt` values present
 * and different). Content edits alone are never removals.
 */
export function diffRemoved(
  before: LedgerRefIndex,
  after: LedgerRefIndex,
  /**
   * Records the mutation explicitly replaced (removed and re-created in the same
   * mutation, possibly with the same id AND the same createdAt). The final state
   * alone cannot tell such a replacement from an edit, so intent is declared.
   * Replacing a parent record also replaces every filing under it.
   */
  replaced: ReplacedRecord[] = []
): RemovedRef[] {
  const removed: RemovedRef[] = [];
  const declared = new Set<string>();
  for (const r of replaced) {
    declared.add(ledgerRefId(r.entityType, r.parentKey, r.periodLabel ?? ''));
    if (r.entityType === 'it_client' || r.entityType === 'gst_company') {
      const filingType = r.entityType === 'it_client' ? 'it_filing' : 'gst_filing';
      for (const [id, ref] of before.refs) {
        if (ref.entityType === filingType && ref.parentKey === r.parentKey) declared.add(id);
      }
    }
  }
  for (const [id, ref] of before.refs) {
    const now = after.refs.get(id);
    if (now && !declared.has(id) && !(ref.witness && now.witness && ref.witness !== now.witness)) continue;
    removed.push({
      entityType: ref.entityType,
      parentKey: ref.parentKey,
      ...(ref.periodLabel !== undefined ? { periodLabel: ref.periodLabel } : {}),
      witness: ref.witness,
      fingerprint: fingerprintOf(ref),
    });
  }
  return removed;
}

/** Resolver over an in-memory ledger snapshot (caller supplies a fresh one). */
export function createLedgerResolver(ledger: LedgerState): RecordResolver {
  const index = extractLedgerRefs(ledger);
  return (ref: RecordRef): ResolvedRecord => {
    const hit = index.refs.get(ledgerRefId(ref.entityType, ref.parentKey, ref.periodLabel ?? ''));
    return hit ? { exists: true, witness: hit.witness } : { exists: false, witness: '' };
  };
}
