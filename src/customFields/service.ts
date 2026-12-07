/**
 * Custom-field service: definitions + typed values, backend-agnostic.
 *
 * Identity model
 *  - it_client / gst_company / others_work: keyed by the record's own id
 *  - it_filing / gst_filing: keyed by (parent id, stable period id)
 *  - same-ID deletion/replacement is handled by a per-key generation counter
 *    (primary) plus the parent `createdAt` instance witness (secondary)
 *
 * Custom values are informational only — nothing here touches financial
 * calculations, payments, balances or totals.
 */
import crypto from 'crypto';
import {
  CustomFieldError,
  ENTITY_PERIOD_KIND,
  consoleLogger,
  type BumpItem,
  type CustomEntityType,
  type CustomFieldDefinition,
  type Logger,
  type PeriodKind,
  type RecordKey,
  type RecordRef,
  type RecordResolver,
  type RecordValueView,
  type StoredValueCell,
} from './types.ts';
import { getOrCreatePeriod, lookupPeriod, renamePeriodLabel, type RenameOutcome } from './periods.ts';
import {
  recordKeyString,
  validateRecordRef,
  entityNeedsPeriod,
  isCustomEntityType,
  ledgerRefId,
  type LedgerRefIndex,
  type RemovedRef,
} from './recordKeys.ts';
import type { BumpRequest, CustomFieldStorage, StoreTx } from './storage.ts';
import {
  LIMITS,
  applyDefinitionPatch,
  cellMatchesFieldType,
  cleanLabel,
  hasRequiredValue,
  isValidFieldKey,
  normalizeValue,
  slugifyFieldKey,
  validateDefinitionInput,
  type DefinitionPatch,
} from './validation.ts';

export interface ServiceDeps {
  storage: CustomFieldStorage;
  logger?: Logger;
  now?: () => string;
  newId?: () => string;
  /** Throws CustomFieldsNotReadyError when the module may not serve requests. */
  assertReady?: () => void;
}

export interface ListDefinitionsOptions {
  entityType?: CustomEntityType;
  includeArchived?: boolean;
}

function periodKindFor(entityType: CustomEntityType): PeriodKind | undefined {
  return ENTITY_PERIOD_KIND[entityType];
}

/** One record's visible custom values (definitionId → stored value). */
export interface BulkRecordValues {
  parentKey: string;
  periodLabel?: string;
  values: Record<string, string | number | boolean>;
}

export interface ImportApplyPlan {
  /** Definitions to create, referenced from `records[].values` by `tempId`. */
  newDefinitions: Array<{ tempId: string; input: unknown }>;
  records: Array<{ ref: RecordRef; values: Record<string, unknown> }>;
}

export interface ApplyImportPlanOptions {
  /** Run inside this (already open) transaction instead of opening one. */
  tx?: StoreTx;
  /** Runs first, inside the same transaction (atomic with the writes). */
  prepare?: (tx: StoreTx) => Promise<void>;
  /** Recovery runs while the readiness gate is still closed. */
  skipReadyCheck?: boolean;
}

export interface ImportApplyResult {
  definitionsCreated: CustomFieldDefinition[];
  recordsWritten: number;
  valuesWritten: number;
}

export class CustomFieldsService {
  readonly storage: CustomFieldStorage;
  private readonly logger: Logger;
  private readonly now: () => string;
  private readonly newId: () => string;
  private readonly assertReady: () => void;

  constructor(deps: ServiceDeps) {
    this.storage = deps.storage;
    this.logger = deps.logger ?? consoleLogger;
    this.now = deps.now ?? (() => new Date().toISOString());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.assertReady = deps.assertReady ?? (() => undefined);
  }

  // ---------------------------------------------------------------- defs

  async listDefinitions(opts: ListDefinitionsOptions = {}): Promise<CustomFieldDefinition[]> {
    this.assertReady();
    if (opts.entityType !== undefined && !isCustomEntityType(opts.entityType)) {
      throw new CustomFieldError('INVALID_ENTITY_TYPE', 'Unsupported record type.');
    }
    const all = await this.storage.withTx((tx) => tx.listDefinitions(), { readOnly: true });
    return all
      .filter((d) => (!opts.entityType || d.entityType === opts.entityType))
      .filter((d) => opts.includeArchived || d.status === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  }

  async getDefinition(id: string): Promise<CustomFieldDefinition> {
    this.assertReady();
    const d = await this.storage.withTx((tx) => tx.getDefinition(String(id)), { readOnly: true });
    if (!d) throw new CustomFieldError('NOT_FOUND', 'Custom field not found.', 404);
    return d;
  }

  async createDefinition(input: unknown): Promise<CustomFieldDefinition> {
    this.assertReady();
    const v = validateDefinitionInput(input, () => `opt_${this.newId()}`);
    return this.storage.withTx((tx) => this.createDefinitionInTx(tx, v));
  }

  private async createDefinitionInTx(
    tx: StoreTx,
    v: ReturnType<typeof validateDefinitionInput>
  ): Promise<CustomFieldDefinition> {
    const all = await tx.listDefinitions();
    if (all.length >= LIMITS.DEFINITIONS_PER_ORG) {
      throw new CustomFieldError('LIMIT_EXCEEDED', 'Custom field limit reached.', 409);
    }
    const sameEntity = all.filter((d) => d.entityType === v.entityType);
    if (sameEntity.length >= LIMITS.DEFINITIONS_PER_ENTITY) {
      throw new CustomFieldError('LIMIT_EXCEEDED', 'Custom field limit reached for this record type.', 409);
    }
    const lower = v.label.toLowerCase();
    if (sameEntity.some((d) => d.label.toLowerCase() === lower)) {
      throw new CustomFieldError('DUPLICATE_LABEL', 'A field with this label already exists.', 409);
    }
    const keys = new Set(sameEntity.map((d) => d.fieldKey));
    const base = slugifyFieldKey(v.label);
    let fieldKey = base;
    for (let n = 2; keys.has(fieldKey); n++) {
      const suffix = `_${n}`;
      fieldKey = `${base.slice(0, LIMITS.FIELD_KEY_MAX - suffix.length)}${suffix}`;
    }
    if (!isValidFieldKey(fieldKey)) {
      throw new CustomFieldError('INVALID_LABEL', 'Label cannot be converted to a field key.');
    }
    const now = this.now();
    const def: CustomFieldDefinition = {
      id: `cf_${this.newId()}`,
      entityType: v.entityType,
      fieldKey,
      label: v.label,
      description: v.description,
      fieldType: v.fieldType,
      config: v.config,
      status: 'active',
      sortOrder: v.sortOrder,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      rowVersion: 1,
    };
    await tx.saveDefinition(def, true);
    return def;
  }

  /**
   * Persists a new display order for the given record type. `orderedIds` must
   * contain exactly the ids to place (active and archived ids may be mixed;
   * unlisted fields keep their relative order after the listed ones).
   */
  async reorderDefinitions(entityType: CustomEntityType, orderedIds: string[]): Promise<CustomFieldDefinition[]> {
    this.assertReady();
    if (!isCustomEntityType(entityType)) throw new CustomFieldError('INVALID_ENTITY_TYPE', 'Unsupported record type.');
    if (!Array.isArray(orderedIds) || orderedIds.some((i) => typeof i !== 'string')) {
      throw new CustomFieldError('INVALID_ORDER', 'orderedIds must be a list of field ids.');
    }
    if (new Set(orderedIds).size !== orderedIds.length) {
      throw new CustomFieldError('INVALID_ORDER', 'orderedIds contains duplicates.');
    }
    return this.storage.withTx(async (tx) => {
      const defs = (await tx.listDefinitions()).filter((d) => d.entityType === entityType);
      const byId = new Map(defs.map((d) => [d.id, d]));
      for (const id of orderedIds) {
        if (!byId.has(id)) throw new CustomFieldError('NOT_FOUND', 'Custom field not found for this record type.', 404);
      }
      const rest = defs
        .filter((d) => !orderedIds.includes(d.id))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
      const finalOrder = [...orderedIds.map((id) => byId.get(id) as CustomFieldDefinition), ...rest];
      const now = this.now();
      const out: CustomFieldDefinition[] = [];
      for (let i = 0; i < finalOrder.length; i++) {
        const d = finalOrder[i];
        const sortOrder = (i + 1) * 10;
        if (d.sortOrder === sortOrder) {
          out.push(d);
          continue;
        }
        const updated = { ...d, sortOrder, updatedAt: now, rowVersion: d.rowVersion + 1 };
        await tx.saveDefinition(updated, false);
        out.push(updated);
      }
      return out;
    });
  }

  async updateDefinition(
    id: string,
    patch: DefinitionPatch,
    expectedRowVersion?: number
  ): Promise<CustomFieldDefinition> {
    this.assertReady();
    return this.storage.withTx(async (tx) => {
      const def = await tx.getDefinition(String(id));
      if (!def) throw new CustomFieldError('NOT_FOUND', 'Custom field not found.', 404);
      if (def.status === 'archived') {
        throw new CustomFieldError('FIELD_ARCHIVED', 'Restore the field before editing it.', 409);
      }
      if (expectedRowVersion !== undefined && expectedRowVersion !== def.rowVersion) {
        throw new CustomFieldError('STALE_DEFINITION', 'This field was changed elsewhere.', 409);
      }
      const next = applyDefinitionPatch(def, patch, () => `opt_${this.newId()}`);
      if (next.label.toLowerCase() !== def.label.toLowerCase()) {
        const clash = (await tx.listDefinitions()).some(
          (d) => d.entityType === def.entityType && d.id !== def.id && d.label.toLowerCase() === next.label.toLowerCase()
        );
        if (clash) throw new CustomFieldError('DUPLICATE_LABEL', 'A field with this label already exists.', 409);
      }
      const updated: CustomFieldDefinition = {
        ...def,
        ...next,
        updatedAt: this.now(),
        rowVersion: def.rowVersion + 1,
      };
      await tx.saveDefinition(updated, false);
      return updated;
    });
  }

  /** Archive hides the field from edit surfaces; stored values are retained. */
  async setArchived(id: string, archived: boolean): Promise<CustomFieldDefinition> {
    this.assertReady();
    return this.storage.withTx(async (tx) => {
      const def = await tx.getDefinition(String(id));
      if (!def) throw new CustomFieldError('NOT_FOUND', 'Custom field not found.', 404);
      if ((def.status === 'archived') === archived) return def;
      const now = this.now();
      const updated: CustomFieldDefinition = {
        ...def,
        status: archived ? 'archived' : 'active',
        archivedAt: archived ? now : null,
        updatedAt: now,
        rowVersion: def.rowVersion + 1,
      };
      await tx.saveDefinition(updated, false);
      return updated;
    });
  }

  // -------------------------------------------------------------- values

  private async resolveKey(
    tx: StoreTx,
    ref: RecordRef,
    create: boolean
  ): Promise<RecordKey | null> {
    const kind = periodKindFor(ref.entityType);
    if (!kind) return { entityType: ref.entityType, parentKey: ref.parentKey, periodId: '' };
    const label = ref.periodLabel as string;
    const period = create
      ? await getOrCreatePeriod(tx, kind, label, () => this.newId(), this.now())
      : await lookupPeriod(tx, kind, label);
    return period ? { entityType: ref.entityType, parentKey: ref.parentKey, periodId: period.id } : null;
  }

  private async assertNotInJournal(tx: StoreTx, ref: RecordRef, key: RecordKey | null): Promise<void> {
    const ks = key ? recordKeyString(key) : null;
    for (const j of await tx.listJournal()) {
      const hit =
        (ks !== null && j.items.some((i) => recordKeyString(i) === ks)) ||
        (j.guards || []).some(
          (g) =>
            g.entityType === ref.entityType &&
            g.parentKey === ref.parentKey &&
            (g.periodLabel ?? '') === (ref.periodLabel ?? '')
        );
      if (hit) {
        throw new CustomFieldError(
          'RECORD_REMOVAL_PENDING',
          'A removal affecting this record is being finalised. Please retry shortly.',
          503
        );
      }
    }
  }

  /** Visible = same generation and instance witness (see module docs). */
  private witnessCompatible(stateWitness: string, currentWitness: string): boolean {
    return stateWitness === '' || currentWitness === '' || stateWitness === currentWitness;
  }

  async getRecordValues(ref: RecordRef, resolver: RecordResolver): Promise<RecordValueView[]> {
    this.assertReady();
    const r = validateRecordRef(ref);
    const resolved = await resolver(r);
    if (!resolved.exists) throw new CustomFieldError('RECORD_NOT_FOUND', 'Record not found.', 404);
    return this.storage.withTx(
      async (tx) => {
        const key = await this.resolveKey(tx, r, false);
        if (!key) return [];
        const state = await tx.getState(key);
        if (!state) return [];
        if (!this.witnessCompatible(state.witness, resolved.witness)) return [];
        const defs = new Map((await tx.listDefinitions()).map((d) => [d.id, d]));
        const out: RecordValueView[] = [];
        for (const row of await tx.listVisibleValues(key)) {
          const def = defs.get(row.definitionId);
          if (!def || def.entityType !== r.entityType) continue;
          out.push({
            definitionId: def.id,
            fieldKey: def.fieldKey,
            fieldType: def.fieldType,
            archived: def.status === 'archived',
            value: row.cell.v,
            updatedAt: row.updatedAt,
          });
        }
        return out.sort((a, b) => a.fieldKey.localeCompare(b.fieldKey));
      },
      { readOnly: true }
    );
  }

  /**
   * Sets/clears values for one record. `values` maps definitionId → raw value
   * (blank/null clears). The whole request is validated first and applied in
   * one atomic transaction — either every value is stored or none.
   */
  async setRecordValues(
    ref: RecordRef,
    values: Record<string, unknown>,
    resolver: RecordResolver,
    opts: { enforceRequired?: boolean } = {}
  ): Promise<RecordValueView[]> {
    this.assertReady();
    const r = validateRecordRef(ref);
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new CustomFieldError('INVALID_VALUE', 'values must be an object.');
    }
    const entries = Object.entries(values);
    if (entries.length > LIMITS.DEFINITIONS_PER_ENTITY) {
      throw new CustomFieldError('INVALID_VALUE', 'Too many values in one request.');
    }
    const resolved = await resolver(r);
    if (!resolved.exists) throw new CustomFieldError('RECORD_NOT_FOUND', 'Record not found.', 404);

    await this.storage.withTx((tx) => this.applyRecordValuesInTx(tx, r, entries, resolved, opts));
    return this.getRecordValues(r, resolver);
  }

  /**
   * Core of a record write, shared by single-record saves and bulk imports.
   * Runs inside the caller's transaction. Returns how many values were set.
   */
  private async applyRecordValuesInTx(
    tx: StoreTx,
    r: RecordRef,
    entries: Array<[string, unknown]>,
    resolved: { exists: boolean; witness: string },
    opts: { enforceRequired?: boolean } = {}
  ): Promise<number> {
    const nowIso = this.now();
    // Validate everything before any write.
    const plan: Array<{
      def: CustomFieldDefinition;
      norm: ReturnType<typeof normalizeValue>;
    }> = [];
    const existingByDef = new Map<string, StoredValueCell>();
    const peekKey = await this.resolveKey(tx, r, false);
    await this.assertNotInJournal(tx, r, peekKey);
    if (peekKey) {
      const st = await tx.getState(peekKey);
      if (st && this.witnessCompatible(st.witness, resolved.witness)) {
        for (const row of await tx.listVisibleValues(peekKey)) existingByDef.set(row.definitionId, row.cell);
      }
    }
    for (const [defId, raw] of entries) {
      const def = await tx.getDefinition(defId);
      if (!def || def.entityType !== r.entityType) {
        throw new CustomFieldError('NOT_FOUND', 'Custom field not found for this record type.', 404);
      }
      if (def.status === 'archived') {
        throw new CustomFieldError('FIELD_ARCHIVED', `"${def.label}" is archived.`, 409);
      }
      const norm = normalizeValue(def, raw, existingByDef.get(defId));
      if (norm.kind === 'set' && !cellMatchesFieldType(def.fieldType, norm.cell)) {
        throw new CustomFieldError('INVALID_VALUE', 'Value does not match the field type.');
      }
      plan.push({ def, norm });
    }

    if (opts.enforceRequired) {
      const planned = new Map(plan.map((p) => [p.def.id, p.norm]));
      const missing: string[] = [];
      for (const def of await tx.listDefinitions()) {
        if (def.entityType !== r.entityType || def.status !== 'active' || def.config.required !== true) continue;
        const norm = planned.get(def.id);
        const cell = norm ? (norm.kind === 'set' ? norm.cell : undefined) : existingByDef.get(def.id);
        if (!hasRequiredValue(def, cell)) missing.push(def.label);
      }
      if (missing.length > 0) {
        throw new CustomFieldError(
          'REQUIRED_FIELD_MISSING',
          missing.length === 1 ? `"${missing[0]}" is required.` : `Required fields are missing: ${missing.join(', ')}.`
        );
      }
    }

    const setCount = plan.filter((p) => p.norm.kind === 'set').length;
    const key = (await this.resolveKey(tx, r, setCount > 0))!;
    if (!key) return 0;
    await this.assertNotInJournal(tx, r, key);

    // Instance-witness layer: a replaced instance never inherits values.
    let state = await tx.getState(key);
    if (state && !this.witnessCompatible(state.witness, resolved.witness)) {
      this.logger.warn('Record instance changed without removal tracking; hiding old values', {
        entityType: key.entityType,
      });
      await tx.bumpKeys([key], nowIso);
      const bumped = await tx.getState(key);
      await tx.saveState({ ...(bumped as NonNullable<typeof bumped>), witness: resolved.witness, updatedAt: nowIso });
      state = await tx.getState(key);
    }
    if (!state) {
      if (setCount === 0) return 0;
      await tx.saveState({ ...key, generation: 1, witness: resolved.witness, updatedAt: nowIso });
    } else if (state.witness === '' && resolved.witness !== '') {
      await tx.saveState({ ...state, witness: resolved.witness, updatedAt: nowIso });
    }

    for (const { def, norm } of plan) {
      if (norm.kind === 'clear') await tx.deleteValue(def.id, key);
      else await tx.upsertValue(def.id, key, norm.cell, nowIso);
    }
    return setCount;
  }

  // ------------------------------------------------- bulk read (tables, export)

  /**
   * Every visible custom value for one record type, grouped by record.
   * Archived fields are included (flagged by their definition) so callers can
   * decide; values whose record no longer exists in the ledger are skipped.
   */
  async listValuesForEntity(
    entityType: CustomEntityType,
    index: LedgerRefIndex
  ): Promise<BulkRecordValues[]> {
    this.assertReady();
    if (!isCustomEntityType(entityType)) throw new CustomFieldError('INVALID_ENTITY_TYPE', 'Unsupported record type.');
    return this.storage.withTx(
      async (tx) => {
        const kind = periodKindFor(entityType);
        const periodLabels = new Map<string, string>(
          kind ? (await tx.listPeriods()).filter((p) => p.kind === kind).map((p) => [p.id, p.label]) : []
        );
        const defs = (await tx.listDefinitions()).filter((d) => d.entityType === entityType);
        const grouped = new Map<string, BulkRecordValues>();
        const stateCache = new Map<string, Awaited<ReturnType<StoreTx['getState']>>>();
        for (const def of defs) {
          for (const row of await tx.listValuesForDefinition(def.id)) {
            const label = kind ? periodLabels.get(row.periodId) : undefined;
            if (kind && !label) continue;
            const ks = recordKeyString(row);
            const witness = index.refs.get(ledgerRefId(entityType, row.parentKey, label ?? ''))?.witness;
            if (witness === undefined) continue; // record no longer exists
            if (!stateCache.has(ks)) stateCache.set(ks, await tx.getState(row));
            const st = stateCache.get(ks);
            if (!st || !this.witnessCompatible(st.witness, witness)) continue;
            let g = grouped.get(ks);
            if (!g) {
              g = { parentKey: row.parentKey, ...(label !== undefined ? { periodLabel: label } : {}), values: {} };
              grouped.set(ks, g);
            }
            g.values[def.id] = row.cell.v;
          }
        }
        return [...grouped.values()];
      },
      { readOnly: true }
    );
  }

  // ----------------------------------------------------------- bulk import

  /**
   * Atomically creates new definitions and applies per-record values. If any
   * step fails nothing is stored. `values` keys may be an existing definition
   * id or a `plan.newDefinitions[].tempId`.
   */
  async applyImportPlan(
    plan: ImportApplyPlan,
    resolveRecord: RecordResolver,
    opts: ApplyImportPlanOptions = {}
  ): Promise<ImportApplyResult> {
    if (!opts.skipReadyCheck) this.assertReady();
    const prepared = plan.newDefinitions.map((d) => ({
      tempId: d.tempId,
      v: validateDefinitionInput(d.input, () => `opt_${this.newId()}`),
    }));
    const resolvedRecords: Array<{ ref: RecordRef; values: Record<string, unknown>; witness: string }> = [];
    for (const rec of plan.records) {
      const ref = validateRecordRef(rec.ref);
      const resolved = await resolveRecord(ref);
      if (!resolved.exists) throw new CustomFieldError('RECORD_NOT_FOUND', 'Record not found.', 404);
      resolvedRecords.push({ ref, values: rec.values, witness: resolved.witness });
    }
    const body = async (tx: StoreTx): Promise<ImportApplyResult> => {
      // Same transaction as the writes below: e.g. deleting the journal entry that made
      // this apply durable, so "applied" and "no longer pending" are ONE commit.
      if (opts.prepare) await opts.prepare(tx);
      const tempToId = new Map<string, string>();
      const tempDefs = new Map<string, CustomFieldDefinition>();
      const created: CustomFieldDefinition[] = [];
      for (const p of prepared) {
        const def = await this.createDefinitionInTx(tx, p.v);
        tempToId.set(p.tempId, def.id);
        tempDefs.set(p.tempId, def);
        created.push(def);
      }
      let valuesWritten = 0;
      let recordsWritten = 0;
      for (const rec of resolvedRecords) {
        const entries: Array<[string, unknown]> = Object.entries(rec.values).map(([k, v]) => {
          const tempDef = tempDefs.get(k);
          // Values for a NEW dropdown arrive as option labels; the option ids only exist now.
          if (tempDef && tempDef.fieldType === 'dropdown' && typeof v === 'string') {
            const opt = (tempDef.config.options || []).find((o) => o.label.toLowerCase() === v.trim().toLowerCase());
            return [tempDef.id, opt ? opt.id : v];
          }
          return [tempToId.get(k) ?? k, v];
        });
        if (entries.length === 0) continue;
        const n = await this.applyRecordValuesInTx(tx, rec.ref, entries, { exists: true, witness: rec.witness });
        valuesWritten += n;
        if (n > 0) recordsWritten++;
      }
      return { definitionsCreated: created, recordsWritten, valuesWritten };
    };
    // PostgreSQL: the caller passes the ledger transaction so both commit together.
    return opts.tx ? body(opts.tx) : this.storage.withTx(body);
  }

  // --------------------------------------------------------------- periods

  async renamePeriod(kind: PeriodKind, oldLabel: string, newLabel: string): Promise<RenameOutcome> {
    this.assertReady();
    return this.storage.withTx((tx) => renamePeriodLabel(tx, kind, oldLabel, newLabel, this.now()));
  }

  // --------------------------------------------------------------- removal

  /**
   * Maps removed ledger records to custom-value keys and bumps their
   * generation inside the supplied transaction. Records with no custom
   * values are skipped (nothing to hide).
   */
  async bumpRemovedInTx(tx: StoreTx, removed: RemovedRef[]): Promise<BumpItem[]> {
    const requests: BumpRequest[] = [];
    for (const r of removed) {
      const kind = periodKindFor(r.entityType);
      let periodId = '';
      if (kind) {
        if (!r.periodLabel) continue;
        const p = await tx.getPeriodByLabel(kind, r.periodLabel);
        if (!p) continue; // never had custom data
        periodId = p.id;
      }
      requests.push({
        entityType: r.entityType,
        parentKey: r.parentKey,
        periodId,
        fingerprint: r.fingerprint,
        ...(r.periodLabel !== undefined ? { periodLabel: r.periodLabel } : {}),
      });
    }
    if (requests.length === 0) return [];
    return tx.bumpKeys(requests, this.now());
  }

  /** Label for a period id (diagnostics / reconciliation). */
  async periodLabelIndex(tx: StoreTx): Promise<Map<string, string>> {
    return new Map((await tx.listPeriods()).map((p) => [p.id, p.label]));
  }
}

export { entityNeedsPeriod, cleanLabel };
