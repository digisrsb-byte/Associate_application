/**
 * Custom-field storage foundation — shared types (Phase 1).
 *
 * Custom values are INFORMATIONAL ONLY. They never feed financial totals,
 * outstanding balances, payment status or any existing calculation.
 */

export const CUSTOM_ENTITY_TYPES = [
  'it_client',
  'it_filing',
  'gst_company',
  'gst_filing',
  'others_work',
] as const;
export type CustomEntityType = (typeof CUSTOM_ENTITY_TYPES)[number];

export function isCustomEntityType(v: unknown): v is CustomEntityType {
  return typeof v === 'string' && (CUSTOM_ENTITY_TYPES as readonly string[]).includes(v);
}

export const CUSTOM_FIELD_TYPES = [
  'text',
  'number',
  'decimal',
  'currency',
  'date',
  'dropdown',
  'checkbox',
  'percentage',
  'longText',
  'email',
  'phone',
  'url',
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export type CustomFieldStatus = 'active' | 'archived';

export type PeriodKind = 'assessment_year' | 'gst_month';

/** Entities whose records are identified by (parent id, period). */
export const ENTITY_PERIOD_KIND: Partial<Record<CustomEntityType, PeriodKind>> = {
  it_filing: 'assessment_year',
  gst_filing: 'gst_month',
};

export interface DropdownOption {
  id: string;
  label: string;
  active: boolean;
}

export interface CustomFieldConfig {
  maxLength?: number;
  min?: number;
  max?: number;
  decimals?: number;
  currencyCode?: string;
  options?: DropdownOption[];
  /**
   * Form rule (all field types): a value must be present when the record's
   * custom fields are saved from a form. Imports report a missing value as a
   * warning instead of rejecting the row.
   */
  required?: boolean;
  /** Table display default (all field types). Absent ⇒ shown. */
  showInTable?: boolean;
}

export interface CustomFieldDefinition {
  id: string;
  entityType: CustomEntityType;
  /** Immutable slug, unique per organisation + entity type. */
  fieldKey: string;
  label: string;
  description: string;
  /** Immutable after creation. */
  fieldType: CustomFieldType;
  config: CustomFieldConfig;
  status: CustomFieldStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  rowVersion: number;
}

/** Typed storage cell: exactly one column is used per field type. */
export type StoredValueCell =
  | { t: 'text'; v: string }
  | { t: 'number'; v: number }
  | { t: 'bool'; v: boolean }
  | { t: 'date'; v: string };

/** Normalised value exposed by the service. */
export type CustomValue = string | number | boolean;

/**
 * External reference to a ledger record. Filings are referenced by their
 * display label; the service maps the label to a stable period id.
 */
export interface RecordRef {
  entityType: CustomEntityType;
  /** Client id, GST company id or Others Work id. Never PAN, never row ids. */
  parentKey: string;
  /** Assessment-year label or GST month label (filing entities only). */
  periodLabel?: string;
}

/** Internal storage key: periodId is '' for non-filing entities. */
export interface RecordKey {
  entityType: CustomEntityType;
  parentKey: string;
  periodId: string;
}

export interface PeriodRow {
  kind: PeriodKind;
  id: string;
  label: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecordStateRow extends RecordKey {
  generation: number;
  /** Parent record instance witness (ledger createdAt) at first write. */
  witness: string;
  updatedAt: string;
}

export interface StoredValueRow extends RecordKey {
  definitionId: string;
  generation: number;
  cell: StoredValueCell;
  createdAt: string;
  updatedAt: string;
}

/** One generation bump (used for rollback of an unconfirmed removal). */
export interface BumpItem extends RecordKey {
  fromGeneration: number;
  toGeneration: number;
  hadState: boolean;
  /** Fingerprint of the removed ledger instance (recovery only). */
  fingerprint?: string;
  periodLabel?: string;
}

export type RemovalJournalStatus = 'bumped' | 'rollback-pending' | 'needs-review';

export interface RemovalJournalEntry {
  id: string;
  createdAt: string;
  status: RemovalJournalStatus;
  /** sha256 of ledger.json text before / after the intended write. */
  ledgerHashBefore: string;
  ledgerHashAfter: string;
  items: BumpItem[];
  /**
   * Every record the removal touches (including ones with no values yet):
   * writes to these records are refused while the entry exists, closing the
   * check-then-write race between a delete and a concurrent value write.
   */
  guards: RemovalGuard[];
  lastError?: string;
  /**
   * Smart-import custom values that must be applied together with the ledger
   * change this entry protects. Written BEFORE the ledger write (durable intent);
   * applied and deleted in ONE store transaction after the ledger commits.
   */
  pendingImport?: PendingImportIntent;
}

export interface PendingImportIntent {
  kind: 'excel-custom-columns';
  /** JSON-serialisable `CustomImportDraft` (natural keys: PAN / user id). */
  draft: unknown;
  /** `${parent}\u0001${period}` filings the import left unchanged (skip existing). */
  keptFilings: string[];
  /** True once the ledger write is KNOWN to have committed (set by the writer). */
  committed?: boolean;
  /** Failed apply attempts (in-process + recovery). */
  attempts?: number;
}

export interface RemovalGuard {
  entityType: CustomEntityType;
  parentKey: string;
  periodLabel?: string;
}

/** Resolved state of a ledger record at call time. */
export interface ResolvedRecord {
  exists: boolean;
  /** Parent instance witness (createdAt). '' when the record has none. */
  witness: string;
}
export type RecordResolver = (ref: RecordRef) => ResolvedRecord | Promise<ResolvedRecord>;

export interface RecordValueView {
  definitionId: string;
  fieldKey: string;
  fieldType: CustomFieldType;
  archived: boolean;
  value: CustomValue;
  updatedAt: string;
}

export class CustomFieldError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CustomFieldError';
    this.code = code;
    this.status = status;
  }
}

export type CustomFieldsReadinessState =
  | 'initializing'
  | 'recovering'
  | 'ready'
  | 'degraded'
  | 'unavailable'
  | 'restoring';

export class CustomFieldsNotReadyError extends CustomFieldError {
  readonly state: CustomFieldsReadinessState;
  readonly reason: string;
  readonly retryable: boolean;
  constructor(state: CustomFieldsReadinessState, reason: string, retryable: boolean) {
    super(
      retryable ? 'CUSTOM_FIELDS_NOT_READY' : 'CUSTOM_FIELDS_UNAVAILABLE',
      retryable
        ? 'Custom fields are starting up. Please retry shortly.'
        : `Custom fields are unavailable (${reason}).`,
      503
    );
    this.name = 'CustomFieldsNotReadyError';
    this.state = state;
    this.reason = reason;
    this.retryable = retryable;
  }
}

export interface Logger {
  error(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
}

export const consoleLogger: Logger = {
  error: (m, meta) => console.error(`[custom-fields] ${m}`, meta ?? ''),
  warn: (m, meta) => console.warn(`[custom-fields] ${m}`, meta ?? ''),
  info: (m, meta) => console.info(`[custom-fields] ${m}`, meta ?? ''),
};
