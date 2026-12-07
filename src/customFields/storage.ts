/**
 * Storage port shared by the JSON and PostgreSQL adapters. The service is
 * written once against this interface; each adapter guarantees that a
 * `withTx` callback is atomic (all-or-nothing) and serialised per scope.
 *
 * Generation semantics (implemented by both adapters):
 *  - a record key has an optional state row; no row ⇒ generation 1
 *  - a value row is VISIBLE only when its generation equals the current one
 *  - bumping a key hides every older value instantly; purge deletes them
 */
import type {
  BumpItem,
  CustomFieldDefinition,
  PeriodKind,
  PeriodRow,
  RecordKey,
  RecordStateRow,
  RemovalJournalEntry,
  StoredValueCell,
  StoredValueRow,
} from './types.ts';

export interface BumpRequest extends RecordKey {
  fingerprint?: string;
  periodLabel?: string;
}

export interface KnownKey extends RecordKey {
  /** null when the key has visible values but no state row. */
  witness: string | null;
}

export interface StoreTx {
  // definitions
  listDefinitions(): Promise<CustomFieldDefinition[]>;
  getDefinition(id: string): Promise<CustomFieldDefinition | null>;
  saveDefinition(def: CustomFieldDefinition, isNew: boolean): Promise<void>;

  // period registry
  listPeriods(kind?: PeriodKind): Promise<PeriodRow[]>;
  getPeriodByLabel(kind: PeriodKind, label: string): Promise<PeriodRow | null>;
  getPeriodById(kind: PeriodKind, id: string): Promise<PeriodRow | null>;
  savePeriod(period: PeriodRow, isNew: boolean): Promise<void>;

  // record state
  getState(key: RecordKey): Promise<RecordStateRow | null>;
  saveState(state: RecordStateRow): Promise<void>;

  // values (visible = current generation)
  getVisibleValue(definitionId: string, key: RecordKey): Promise<StoredValueRow | null>;
  listVisibleValues(key: RecordKey): Promise<StoredValueRow[]>;
  listValuesForDefinition(definitionId: string): Promise<StoredValueRow[]>;
  upsertValue(
    definitionId: string,
    key: RecordKey,
    cell: StoredValueCell,
    nowIso: string
  ): Promise<void>;
  deleteValue(definitionId: string, key: RecordKey): Promise<void>;

  // lifecycle
  bumpKeys(keys: BumpRequest[], nowIso: string): Promise<BumpItem[]>;
  restoreGenerations(items: BumpItem[], nowIso: string): Promise<void>;
  purgeStale(): Promise<number>;
  listKnownKeys(): Promise<KnownKey[]>;

  // removal journal (JSON backend only; PostgreSQL removal is transactional)
  listJournal(): Promise<RemovalJournalEntry[]>;
  saveJournalEntry(entry: RemovalJournalEntry): Promise<void>;
  deleteJournalEntry(id: string): Promise<void>;
}

export interface WithTxOptions {
  readOnly?: boolean;
}

export interface CustomFieldStorage {
  readonly kind: 'json' | 'postgres';
  /** Verifies the store is readable / the schema is present. May throw. */
  open(): Promise<void>;
  withTx<T>(fn: (tx: StoreTx) => Promise<T>, opts?: WithTxOptions): Promise<T>;
  /** Cheap check: could this store hold any custom data? (false ⇒ safe to skip diffs) */
  mayHoldData(): boolean;
}
