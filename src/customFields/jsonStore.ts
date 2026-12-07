/**
 * JSON-backend custom-field store (single file beside — never inside —
 * ledger.json): `<dataDir>/custom-fields.json`.
 *
 * - every mutating transaction: acquire cross-process lock → read → mutate in
 *   memory → atomic write (temp + fsync + verify + rename) → release
 * - a failed/throwing callback persists nothing
 * - corrupt / unreadable / foreign-scope files fail closed (never auto-reset)
 */
import path from 'path';
import { recordKeyString } from './recordKeys.ts';
import {
  acquireFileLock,
  atomicWriteText,
  cleanupStaleTemps,
  nodeFsOps,
  type FsOps,
  type LockOptions,
} from './atomicJsonFile.ts';
import type {
  BumpRequest,
  CustomFieldStorage,
  KnownKey,
  StoreTx,
  WithTxOptions,
} from './storage.ts';
import {
  CUSTOM_ENTITY_TYPES,
  CustomFieldError,
  consoleLogger,
  type BumpItem,
  type CustomFieldDefinition,
  type Logger,
  type PeriodKind,
  type PeriodRow,
  type RecordKey,
  type RecordStateRow,
  type RemovalJournalEntry,
  type StoredValueCell,
  type StoredValueRow,
} from './types.ts';

export const CUSTOM_FIELDS_FILE_NAME = 'custom-fields.json';
const SCHEMA_VERSION = 1;

interface FileShape {
  schemaVersion: number;
  scope: string;
  revision: number;
  definitions: CustomFieldDefinition[];
  periods: PeriodRow[];
  states: RecordStateRow[];
  values: StoredValueRow[];
  removalJournal: RemovalJournalEntry[];
}

export class CustomFieldsCorruptError extends CustomFieldError {
  constructor(detail: string) {
    super('CUSTOM_FIELDS_CORRUPT', `Custom-field storage is unreadable (${detail}).`, 503);
    this.name = 'CustomFieldsCorruptError';
  }
}

export interface JsonStoreOptions {
  dataDir: string;
  scope?: string;
  fileName?: string;
  ops?: FsOps;
  logger?: Logger;
  lock?: LockOptions;
  now?: () => string;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
const isStr = (v: unknown): v is string => typeof v === 'string';

function validCell(c: unknown): c is StoredValueCell {
  if (!isObj(c)) return false;
  if (c.t === 'text' || c.t === 'date') return isStr(c.v);
  if (c.t === 'number') return typeof c.v === 'number' && Number.isFinite(c.v);
  if (c.t === 'bool') return typeof c.v === 'boolean';
  return false;
}

function validKey(r: Record<string, unknown>): boolean {
  return (
    (CUSTOM_ENTITY_TYPES as readonly string[]).includes(r.entityType as string) &&
    isStr(r.parentKey) &&
    isStr(r.periodId)
  );
}

function parseFile(text: string, scope: string): FileShape {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CustomFieldsCorruptError('invalid JSON');
  }
  if (!isObj(raw)) throw new CustomFieldsCorruptError('not an object');
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new CustomFieldsCorruptError(`unsupported schemaVersion ${String(raw.schemaVersion)}`);
  }
  if (raw.scope !== scope) throw new CustomFieldsCorruptError('scope mismatch');
  if (typeof raw.revision !== 'number') throw new CustomFieldsCorruptError('bad revision');
  for (const k of ['definitions', 'periods', 'states', 'values', 'removalJournal']) {
    if (!Array.isArray(raw[k])) throw new CustomFieldsCorruptError(`missing ${k}`);
  }
  for (const d of raw.definitions as unknown[]) {
    if (!isObj(d) || !isStr(d.id) || !isStr(d.fieldKey) || !isStr(d.fieldType) || !isObj(d.config)) {
      throw new CustomFieldsCorruptError('bad definition');
    }
  }
  for (const p of raw.periods as unknown[]) {
    if (!isObj(p) || !isStr(p.id) || !isStr(p.kind) || !isStr(p.label)) {
      throw new CustomFieldsCorruptError('bad period');
    }
  }
  for (const s of raw.states as unknown[]) {
    if (!isObj(s) || !validKey(s) || !Number.isInteger(s.generation) || (s.generation as number) < 1) {
      throw new CustomFieldsCorruptError('bad state');
    }
  }
  for (const v of raw.values as unknown[]) {
    if (
      !isObj(v) ||
      !validKey(v) ||
      !isStr(v.definitionId) ||
      !Number.isInteger(v.generation) ||
      !validCell(v.cell)
    ) {
      throw new CustomFieldsCorruptError('bad value');
    }
  }
  for (const j of raw.removalJournal as unknown[]) {
    if (!isObj(j) || !isStr(j.id) || !isStr(j.status) || !Array.isArray(j.items)) {
      throw new CustomFieldsCorruptError('bad journal entry');
    }
  }
  return raw as unknown as FileShape;
}

/** Strict validation of a custom-fields store file's text (throws when invalid). */
export function validateCustomFieldsFileText(text: string, scope = 'default'): void {
  parseFile(text, scope);
}

function emptyFile(scope: string): FileShape {
  return {
    schemaVersion: SCHEMA_VERSION,
    scope,
    revision: 0,
    definitions: [],
    periods: [],
    states: [],
    values: [],
    removalJournal: [],
  };
}

const valueMapKey = (definitionId: string, key: RecordKey) =>
  `${definitionId}\u0002${recordKeyString(key)}`;
const periodMapKey = (kind: string, id: string) => `${kind}\u0002${id}`;

class JsonTx implements StoreTx {
  private defs: Map<string, CustomFieldDefinition>;
  private periods: Map<string, PeriodRow>;
  private states: Map<string, RecordStateRow>;
  private values: Map<string, StoredValueRow>;
  private journal: Map<string, RemovalJournalEntry>;
  dirty = false;

  constructor(
    private readonly file: FileShape,
    private readonly readOnly: boolean
  ) {
    this.defs = new Map(file.definitions.map((d) => [d.id, d]));
    this.periods = new Map(file.periods.map((p) => [periodMapKey(p.kind, p.id), p]));
    this.states = new Map(file.states.map((s) => [recordKeyString(s), s]));
    this.values = new Map(file.values.map((v) => [valueMapKey(v.definitionId, v), v]));
    this.journal = new Map(file.removalJournal.map((j) => [j.id, j]));
  }

  private guard(): void {
    if (this.readOnly) throw new CustomFieldError('READ_ONLY', 'Read-only transaction.', 500);
  }

  /** Definite write. */
  private mutating(): void {
    this.guard();
    this.dirty = true;
  }

  serialise(): FileShape {
    const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return {
      ...this.file,
      revision: this.file.revision + 1,
      definitions: [...this.defs.values()].sort((a, b) => byStr(a.id, b.id)),
      periods: [...this.periods.values()].sort((a, b) =>
        byStr(periodMapKey(a.kind, a.id), periodMapKey(b.kind, b.id))
      ),
      states: [...this.states.values()].sort((a, b) =>
        byStr(recordKeyString(a), recordKeyString(b))
      ),
      values: [...this.values.values()].sort((a, b) =>
        byStr(valueMapKey(a.definitionId, a), valueMapKey(b.definitionId, b))
      ),
      removalJournal: [...this.journal.values()].sort((a, b) => byStr(a.id, b.id)),
    };
  }

  private gen(key: RecordKey): number {
    return this.states.get(recordKeyString(key))?.generation ?? 1;
  }

  // definitions
  async listDefinitions() {
    return [...this.defs.values()].map((d) => structuredClone(d));
  }
  async getDefinition(id: string) {
    const d = this.defs.get(id);
    return d ? structuredClone(d) : null;
  }
  async saveDefinition(def: CustomFieldDefinition, isNew: boolean) {
    this.mutating();
    if (isNew && this.defs.has(def.id)) throw new CustomFieldError('CONFLICT', 'Duplicate id.', 409);
    if (!isNew && !this.defs.has(def.id)) throw new CustomFieldError('NOT_FOUND', 'Field not found.', 404);
    this.defs.set(def.id, structuredClone(def));
  }

  // periods
  async listPeriods(kind?: PeriodKind) {
    return [...this.periods.values()].filter((p) => !kind || p.kind === kind).map((p) => ({ ...p }));
  }
  async getPeriodByLabel(kind: PeriodKind, label: string) {
    for (const p of this.periods.values()) if (p.kind === kind && p.label === label) return { ...p };
    return null;
  }
  async getPeriodById(kind: PeriodKind, id: string) {
    const p = this.periods.get(periodMapKey(kind, id));
    return p ? { ...p } : null;
  }
  async savePeriod(period: PeriodRow, isNew: boolean) {
    this.mutating();
    for (const p of this.periods.values()) {
      if (p.kind === period.kind && p.label === period.label && p.id !== period.id) {
        throw new CustomFieldError('PERIOD_LABEL_CONFLICT', 'Period label in use.', 409);
      }
    }
    const k = periodMapKey(period.kind, period.id);
    if (isNew && this.periods.has(k)) throw new CustomFieldError('CONFLICT', 'Duplicate id.', 409);
    this.periods.set(k, { ...period });
  }

  // state
  async getState(key: RecordKey) {
    const s = this.states.get(recordKeyString(key));
    return s ? { ...s } : null;
  }
  async saveState(state: RecordStateRow) {
    this.mutating();
    this.states.set(recordKeyString(state), { ...state });
  }

  // values
  async getVisibleValue(definitionId: string, key: RecordKey) {
    const v = this.values.get(valueMapKey(definitionId, key));
    return v && v.generation === this.gen(key) ? structuredClone(v) : null;
  }
  async listVisibleValues(key: RecordKey) {
    const g = this.gen(key);
    const ks = recordKeyString(key);
    const out: StoredValueRow[] = [];
    for (const v of this.values.values()) {
      if (v.generation === g && recordKeyString(v) === ks) out.push(structuredClone(v));
    }
    return out;
  }
  async listValuesForDefinition(definitionId: string) {
    const out: StoredValueRow[] = [];
    for (const v of this.values.values()) {
      if (v.definitionId === definitionId && v.generation === this.gen(v)) out.push(structuredClone(v));
    }
    return out;
  }
  async upsertValue(definitionId: string, key: RecordKey, cell: StoredValueCell, nowIso: string) {
    this.mutating();
    const g = this.gen(key);
    const mk = valueMapKey(definitionId, key);
    const prev = this.values.get(mk);
    this.values.set(mk, {
      entityType: key.entityType,
      parentKey: key.parentKey,
      periodId: key.periodId,
      definitionId,
      generation: g,
      cell: structuredClone(cell),
      createdAt: prev && prev.generation === g ? prev.createdAt : nowIso,
      updatedAt: nowIso,
    });
  }
  async deleteValue(definitionId: string, key: RecordKey) {
    this.guard();
    if (this.values.delete(valueMapKey(definitionId, key))) this.dirty = true;
  }

  // lifecycle
  async bumpKeys(keys: BumpRequest[], nowIso: string): Promise<BumpItem[]> {
    this.guard();
    const items: BumpItem[] = [];
    const seen = new Set<string>();
    for (const k of keys) {
      const ks = recordKeyString(k);
      if (seen.has(ks)) continue;
      seen.add(ks);
      if ((await this.listVisibleValues(k)).length === 0) continue;
      const prev = this.states.get(ks);
      const from = prev?.generation ?? 1;
      this.dirty = true;
      this.states.set(ks, {
        entityType: k.entityType,
        parentKey: k.parentKey,
        periodId: k.periodId,
        generation: from + 1,
        witness: prev?.witness ?? '',
        updatedAt: nowIso,
      });
      items.push({
        entityType: k.entityType,
        parentKey: k.parentKey,
        periodId: k.periodId,
        fromGeneration: from,
        toGeneration: from + 1,
        hadState: !!prev,
        ...(k.fingerprint !== undefined ? { fingerprint: k.fingerprint } : {}),
        ...(k.periodLabel !== undefined ? { periodLabel: k.periodLabel } : {}),
      });
    }
    return items;
  }
  async restoreGenerations(items: BumpItem[], nowIso: string) {
    this.guard();
    for (const it of items) {
      const ks = recordKeyString(it);
      const cur = this.states.get(ks);
      if (!cur) continue;
      this.dirty = true;
      if (!it.hadState) this.states.delete(ks);
      else this.states.set(ks, { ...cur, generation: it.fromGeneration, updatedAt: nowIso });
    }
  }
  async purgeStale() {
    this.guard();
    let n = 0;
    for (const [k, v] of [...this.values]) {
      if (v.generation < this.gen(v)) {
        this.values.delete(k);
        n++;
      }
    }
    if (n > 0) this.dirty = true;
    return n;
  }
  async listKnownKeys(): Promise<KnownKey[]> {
    const out = new Map<string, KnownKey>();
    for (const s of this.states.values()) {
      out.set(recordKeyString(s), {
        entityType: s.entityType,
        parentKey: s.parentKey,
        periodId: s.periodId,
        witness: s.witness,
      });
    }
    for (const v of this.values.values()) {
      const ks = recordKeyString(v);
      if (!out.has(ks) && v.generation === this.gen(v)) {
        out.set(ks, {
          entityType: v.entityType,
          parentKey: v.parentKey,
          periodId: v.periodId,
          witness: null,
        });
      }
    }
    return [...out.values()];
  }

  // journal
  async listJournal() {
    return [...this.journal.values()].map((j) => structuredClone(j));
  }
  async saveJournalEntry(entry: RemovalJournalEntry) {
    this.mutating();
    this.journal.set(entry.id, structuredClone(entry));
  }
  async deleteJournalEntry(id: string) {
    this.guard();
    if (this.journal.delete(id)) this.dirty = true;
  }
}

export class JsonCustomFieldStorage implements CustomFieldStorage {
  readonly kind = 'json' as const;
  readonly filePath: string;
  readonly lockPath: string;
  private readonly ops: FsOps;
  private readonly scope: string;
  private readonly logger: Logger;
  private readonly lockOpts: LockOptions;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: JsonStoreOptions) {
    this.ops = opts.ops ?? nodeFsOps;
    this.scope = opts.scope ?? 'default';
    this.logger = opts.logger ?? consoleLogger;
    this.filePath = path.join(opts.dataDir, opts.fileName ?? CUSTOM_FIELDS_FILE_NAME);
    this.lockPath = `${this.filePath}.lock`;
    this.lockOpts = { ...(opts.lock ?? {}), ops: this.ops };
  }

  mayHoldData(): boolean {
    return this.ops.existsSync(this.filePath);
  }

  private load(): FileShape {
    if (!this.ops.existsSync(this.filePath)) return emptyFile(this.scope);
    let text: string;
    try {
      text = this.ops.readFileSync(this.filePath, 'utf8');
    } catch (e) {
      throw new CustomFieldsCorruptError(`unreadable: ${(e as { code?: string }).code ?? 'error'}`);
    }
    return parseFile(text, this.scope);
  }

  async open(): Promise<void> {
    this.load();
    cleanupStaleTemps(path.dirname(this.filePath), path.basename(this.filePath), 60_000, this.ops);
  }

  /**
   * Runs `fn` while holding the in-process queue AND the cross-process lock,
   * without loading the file (used by restore to replace the file safely).
   */
  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const dir = path.dirname(this.filePath);
      if (!this.ops.existsSync(dir)) this.ops.mkdirSync(dir, { recursive: true });
      const release = await acquireFileLock(this.lockPath, this.lockOpts);
      try {
        return await fn();
      } finally {
        release();
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async withTx<T>(fn: (tx: StoreTx) => Promise<T>, o: WithTxOptions = {}): Promise<T> {
    if (o.readOnly) {
      const tx = new JsonTx(this.load(), true);
      return fn(tx);
    }
    const run = async (): Promise<T> => {
      if (!this.ops.existsSync(path.dirname(this.filePath))) {
        this.ops.mkdirSync(path.dirname(this.filePath), { recursive: true });
      }
      const release = await acquireFileLock(this.lockPath, {
        ...this.lockOpts,
        onStaleBroken: (i) => this.logger.warn('Broke stale custom-fields lock', { pid: i.pid }),
      });
      try {
        const tx = new JsonTx(this.load(), false);
        const result = await fn(tx);
        if (tx.dirty) {
          const next = tx.serialise();
          const text = JSON.stringify(next, null, 2);
          await atomicWriteText(this.filePath, text, {
            ops: this.ops,
            keepLastGood: true,
            validate: (t) => {
              parseFile(t, this.scope);
            },
          });
        }
        return result;
      } finally {
        release();
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
