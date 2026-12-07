/**
 * PostgreSQL custom-field store. Every statement is scoped by organization_id
 * (taken from the constructor, never from a request).
 *
 * Tables carry no FKs to ledger tables (see migration 008). The removal
 * generation bump can run inside the ledger-save transaction through
 * `createPgTx(client, organizationId)`.
 */
import type { DbPool } from '../db/passwordResetStore.ts';
import type { QueryClient } from '../business/pgLedgerRepository.ts';
import { recordKeyString } from './recordKeys.ts';
import type {
  BumpRequest,
  CustomFieldStorage,
  KnownKey,
  StoreTx,
  WithTxOptions,
} from './storage.ts';
import {
  CustomFieldError,
  type BumpItem,
  type CustomEntityType,
  type CustomFieldDefinition,
  type PeriodKind,
  type PeriodRow,
  type RecordKey,
  type RecordStateRow,
  type RemovalJournalEntry,
  type StoredValueCell,
  type StoredValueRow,
} from './types.ts';

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

export const CUSTOM_FIELD_TABLES = [
  'custom_field_definitions',
  'custom_field_periods',
  'custom_record_state',
  'custom_field_values',
] as const;

export async function customFieldSchemaInstalled(client: QueryClient): Promise<boolean> {
  const res = await client.query(
    `SELECT to_regclass('custom_field_definitions') IS NOT NULL
        AND to_regclass('custom_field_periods') IS NOT NULL
        AND to_regclass('custom_record_state') IS NOT NULL
        AND to_regclass('custom_field_values') IS NOT NULL AS ok`
  );
  return res.rows[0]?.ok === true;
}

function mapDefinition(r: Record<string, unknown>): CustomFieldDefinition {
  return {
    id: String(r.id),
    entityType: r.entity_type as CustomEntityType,
    fieldKey: String(r.field_key),
    label: String(r.label),
    description: String(r.description ?? ''),
    fieldType: r.field_type as CustomFieldDefinition['fieldType'],
    config: (r.config ?? {}) as CustomFieldDefinition['config'],
    status: r.status as CustomFieldDefinition['status'],
    sortOrder: Number(r.sort_order),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    archivedAt: r.archived_at ? iso(r.archived_at) : null,
    rowVersion: Number(r.row_version),
  };
}

function mapPeriod(r: Record<string, unknown>): PeriodRow {
  return {
    kind: r.kind as PeriodKind,
    id: String(r.id),
    label: String(r.label),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function mapState(r: Record<string, unknown>): RecordStateRow {
  return {
    entityType: r.entity_type as CustomEntityType,
    parentKey: String(r.parent_key),
    periodId: String(r.period_id),
    generation: Number(r.generation),
    witness: String(r.witness ?? ''),
    updatedAt: iso(r.updated_at),
  };
}

function cellOf(r: Record<string, unknown>): StoredValueCell {
  if (r.value_text !== null && r.value_text !== undefined) return { t: 'text', v: String(r.value_text) };
  if (r.value_number !== null && r.value_number !== undefined) return { t: 'number', v: Number(r.value_number) };
  if (r.value_bool !== null && r.value_bool !== undefined) return { t: 'bool', v: r.value_bool === true };
  return { t: 'date', v: String(r.value_date_text) };
}

function mapValue(r: Record<string, unknown>): StoredValueRow {
  return {
    entityType: r.entity_type as CustomEntityType,
    parentKey: String(r.parent_key),
    periodId: String(r.period_id),
    definitionId: String(r.definition_id),
    generation: Number(r.generation),
    cell: cellOf(r),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const VALUE_COLS = `v.definition_id, v.entity_type, v.parent_key, v.period_id, v.generation,
  v.value_text, v.value_number, v.value_bool, v.value_date::text AS value_date_text,
  v.created_at, v.updated_at`;

const VISIBLE_JOIN = `LEFT JOIN custom_record_state s
    ON s.organization_id = v.organization_id AND s.entity_type = v.entity_type
   AND s.parent_key = v.parent_key AND s.period_id = v.period_id`;

class PgTx implements StoreTx {
  constructor(
    private readonly client: QueryClient,
    private readonly org: string,
    private readonly readOnly: boolean
  ) {}

  private guardWrite(): void {
    if (this.readOnly) throw new CustomFieldError('READ_ONLY', 'Read-only transaction.', 500);
  }

  // definitions
  async listDefinitions() {
    const r = await this.client.query(
      `SELECT * FROM custom_field_definitions WHERE organization_id = $1::uuid`,
      [this.org]
    );
    return r.rows.map(mapDefinition);
  }
  async getDefinition(id: string) {
    const r = await this.client.query(
      `SELECT * FROM custom_field_definitions WHERE organization_id = $1::uuid AND id = $2`,
      [this.org, id]
    );
    return r.rows[0] ? mapDefinition(r.rows[0]) : null;
  }
  async saveDefinition(d: CustomFieldDefinition, isNew: boolean) {
    this.guardWrite();
    const params = [
      this.org,
      d.id,
      d.entityType,
      d.fieldKey,
      d.label,
      d.description,
      d.fieldType,
      JSON.stringify(d.config),
      d.status,
      d.sortOrder,
      d.rowVersion,
      d.createdAt,
      d.updatedAt,
      d.archivedAt,
    ];
    if (isNew) {
      await this.client.query(
        `INSERT INTO custom_field_definitions
           (organization_id, id, entity_type, field_key, label, description, field_type, config,
            status, sort_order, row_version, created_at, updated_at, archived_at)
         VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12::timestamptz,$13::timestamptz,$14::timestamptz)`,
        params
      );
      return;
    }
    const r = await this.client.query(
      `UPDATE custom_field_definitions
          SET label=$5, description=$6, config=$8::jsonb, status=$9, sort_order=$10,
              row_version=$11, updated_at=$13::timestamptz, archived_at=$14::timestamptz
        WHERE organization_id=$1::uuid AND id=$2`,
      params
    );
    if (!r.rowCount) throw new CustomFieldError('NOT_FOUND', 'Field not found.', 404);
  }

  // periods
  async listPeriods(kind?: PeriodKind) {
    const r = kind
      ? await this.client.query(
          `SELECT * FROM custom_field_periods WHERE organization_id=$1::uuid AND kind=$2`,
          [this.org, kind]
        )
      : await this.client.query(`SELECT * FROM custom_field_periods WHERE organization_id=$1::uuid`, [this.org]);
    return r.rows.map(mapPeriod);
  }
  async getPeriodByLabel(kind: PeriodKind, label: string) {
    const r = await this.client.query(
      `SELECT * FROM custom_field_periods WHERE organization_id=$1::uuid AND kind=$2 AND label=$3`,
      [this.org, kind, label]
    );
    return r.rows[0] ? mapPeriod(r.rows[0]) : null;
  }
  async getPeriodById(kind: PeriodKind, id: string) {
    const r = await this.client.query(
      `SELECT * FROM custom_field_periods WHERE organization_id=$1::uuid AND kind=$2 AND id=$3`,
      [this.org, kind, id]
    );
    return r.rows[0] ? mapPeriod(r.rows[0]) : null;
  }
  async savePeriod(p: PeriodRow, isNew: boolean) {
    this.guardWrite();
    if (isNew) {
      await this.client.query(
        `INSERT INTO custom_field_periods (organization_id, kind, id, label, created_at, updated_at)
         VALUES ($1::uuid,$2,$3,$4,$5::timestamptz,$6::timestamptz)`,
        [this.org, p.kind, p.id, p.label, p.createdAt, p.updatedAt]
      );
      return;
    }
    await this.client.query(
      `UPDATE custom_field_periods SET label=$4, updated_at=$5::timestamptz
        WHERE organization_id=$1::uuid AND kind=$2 AND id=$3`,
      [this.org, p.kind, p.id, p.label, p.updatedAt]
    );
  }

  // state
  async getState(key: RecordKey) {
    const r = await this.client.query(
      `SELECT * FROM custom_record_state
        WHERE organization_id=$1::uuid AND entity_type=$2 AND parent_key=$3 AND period_id=$4`,
      [this.org, key.entityType, key.parentKey, key.periodId]
    );
    return r.rows[0] ? mapState(r.rows[0]) : null;
  }
  async saveState(s: RecordStateRow) {
    this.guardWrite();
    await this.client.query(
      `INSERT INTO custom_record_state
         (organization_id, entity_type, parent_key, period_id, generation, witness, updated_at)
       VALUES ($1::uuid,$2,$3,$4,$5,$6,$7::timestamptz)
       ON CONFLICT (organization_id, entity_type, parent_key, period_id)
       DO UPDATE SET generation=EXCLUDED.generation, witness=EXCLUDED.witness, updated_at=EXCLUDED.updated_at`,
      [this.org, s.entityType, s.parentKey, s.periodId, s.generation, s.witness, s.updatedAt]
    );
  }

  // values
  async getVisibleValue(definitionId: string, key: RecordKey) {
    const r = await this.client.query(
      `SELECT ${VALUE_COLS} FROM custom_field_values v ${VISIBLE_JOIN}
        WHERE v.organization_id=$1::uuid AND v.definition_id=$2 AND v.entity_type=$3
          AND v.parent_key=$4 AND v.period_id=$5 AND v.generation = COALESCE(s.generation, 1)`,
      [this.org, definitionId, key.entityType, key.parentKey, key.periodId]
    );
    return r.rows[0] ? mapValue(r.rows[0]) : null;
  }
  async listVisibleValues(key: RecordKey) {
    const r = await this.client.query(
      `SELECT ${VALUE_COLS} FROM custom_field_values v ${VISIBLE_JOIN}
        WHERE v.organization_id=$1::uuid AND v.entity_type=$2 AND v.parent_key=$3
          AND v.period_id=$4 AND v.generation = COALESCE(s.generation, 1)`,
      [this.org, key.entityType, key.parentKey, key.periodId]
    );
    return r.rows.map(mapValue);
  }
  async listValuesForDefinition(definitionId: string) {
    const r = await this.client.query(
      `SELECT ${VALUE_COLS} FROM custom_field_values v ${VISIBLE_JOIN}
        WHERE v.organization_id=$1::uuid AND v.definition_id=$2 AND v.generation = COALESCE(s.generation, 1)`,
      [this.org, definitionId]
    );
    return r.rows.map(mapValue);
  }
  async upsertValue(definitionId: string, key: RecordKey, cell: StoredValueCell, nowIso: string) {
    this.guardWrite();
    const st = await this.getState(key);
    const gen = st?.generation ?? 1;
    const text = cell.t === 'text' ? cell.v : null;
    const num = cell.t === 'number' ? cell.v : null;
    const bool = cell.t === 'bool' ? cell.v : null;
    const date = cell.t === 'date' ? cell.v : null;
    await this.client.query(
      `INSERT INTO custom_field_values
         (organization_id, definition_id, entity_type, parent_key, period_id, generation,
          value_text, value_number, value_bool, value_date, created_at, updated_at)
       VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8::numeric,$9::boolean,$10::date,$11::timestamptz,$11::timestamptz)
       ON CONFLICT (organization_id, definition_id, entity_type, parent_key, period_id)
       DO UPDATE SET
         created_at = CASE WHEN custom_field_values.generation = EXCLUDED.generation
                           THEN custom_field_values.created_at ELSE EXCLUDED.created_at END,
         generation = EXCLUDED.generation,
         value_text = EXCLUDED.value_text, value_number = EXCLUDED.value_number,
         value_bool = EXCLUDED.value_bool, value_date = EXCLUDED.value_date,
         updated_at = EXCLUDED.updated_at`,
      [this.org, definitionId, key.entityType, key.parentKey, key.periodId, gen, text, num, bool, date, nowIso]
    );
  }
  async deleteValue(definitionId: string, key: RecordKey) {
    this.guardWrite();
    await this.client.query(
      `DELETE FROM custom_field_values
        WHERE organization_id=$1::uuid AND definition_id=$2 AND entity_type=$3 AND parent_key=$4 AND period_id=$5`,
      [this.org, definitionId, key.entityType, key.parentKey, key.periodId]
    );
  }

  // lifecycle
  async bumpKeys(keys: BumpRequest[], nowIso: string): Promise<BumpItem[]> {
    this.guardWrite();
    const items: BumpItem[] = [];
    const seen = new Set<string>();
    for (const k of keys) {
      const ks = recordKeyString(k);
      if (seen.has(ks)) continue;
      seen.add(ks);
      const vis = await this.listVisibleValues(k);
      if (vis.length === 0) continue;
      const prev = await this.getState(k);
      const from = prev?.generation ?? 1;
      await this.saveState({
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
    this.guardWrite();
    for (const it of items) {
      if (!it.hadState) {
        await this.client.query(
          `DELETE FROM custom_record_state
            WHERE organization_id=$1::uuid AND entity_type=$2 AND parent_key=$3 AND period_id=$4`,
          [this.org, it.entityType, it.parentKey, it.periodId]
        );
      } else {
        await this.client.query(
          `UPDATE custom_record_state SET generation=$5, updated_at=$6::timestamptz
            WHERE organization_id=$1::uuid AND entity_type=$2 AND parent_key=$3 AND period_id=$4`,
          [this.org, it.entityType, it.parentKey, it.periodId, it.fromGeneration, nowIso]
        );
      }
    }
  }
  async purgeStale() {
    this.guardWrite();
    const r = await this.client.query(
      `DELETE FROM custom_field_values v USING custom_record_state s
        WHERE v.organization_id=$1::uuid AND s.organization_id=v.organization_id
          AND s.entity_type=v.entity_type AND s.parent_key=v.parent_key AND s.period_id=v.period_id
          AND v.generation < s.generation`,
      [this.org]
    );
    return r.rowCount ?? 0;
  }
  async listKnownKeys(): Promise<KnownKey[]> {
    const st = await this.client.query(
      `SELECT entity_type, parent_key, period_id, witness FROM custom_record_state WHERE organization_id=$1::uuid`,
      [this.org]
    );
    const out = new Map<string, KnownKey>();
    for (const r of st.rows) {
      const k: KnownKey = {
        entityType: r.entity_type as CustomEntityType,
        parentKey: String(r.parent_key),
        periodId: String(r.period_id),
        witness: String(r.witness ?? ''),
      };
      out.set(recordKeyString(k), k);
    }
    const stateless = await this.client.query(
      `SELECT DISTINCT v.entity_type, v.parent_key, v.period_id
         FROM custom_field_values v ${VISIBLE_JOIN}
        WHERE v.organization_id=$1::uuid AND s.parent_key IS NULL AND v.generation = 1`,
      [this.org]
    );
    for (const r of stateless.rows) {
      const k: KnownKey = {
        entityType: r.entity_type as CustomEntityType,
        parentKey: String(r.parent_key),
        periodId: String(r.period_id),
        witness: null,
      };
      if (!out.has(recordKeyString(k))) out.set(recordKeyString(k), k);
    }
    return [...out.values()];
  }

  // journal — PostgreSQL removal is atomic with the ledger save; no journal.
  async listJournal(): Promise<RemovalJournalEntry[]> {
    return [];
  }
  async saveJournalEntry(): Promise<void> {
    throw new CustomFieldError('UNSUPPORTED', 'Removal journal is not used with PostgreSQL.', 500);
  }
  async deleteJournalEntry(): Promise<void> {
    /* nothing to delete */
  }
}

/** Build a StoreTx on an EXISTING transaction's client (e.g. the ledger save). */
export function createPgTx(client: QueryClient, organizationId: string): StoreTx {
  return new PgTx(client, organizationId, false);
}

/** Per-organisation advisory lock for custom-field transactions. */
export async function lockCustomFields(client: QueryClient, organizationId: string): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`custom_fields:${organizationId}`]);
}

export class PgCustomFieldStorage implements CustomFieldStorage {
  readonly kind = 'postgres' as const;
  constructor(
    private readonly pool: DbPool,
    private readonly organizationId: string
  ) {
    if (!organizationId) throw new Error('PgCustomFieldStorage requires an organization id.');
  }

  mayHoldData(): boolean {
    return true;
  }

  async schemaInstalled(): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      return await customFieldSchemaInstalled(client as unknown as QueryClient);
    } finally {
      client.release();
    }
  }

  async open(): Promise<void> {
    if (!(await this.schemaInstalled())) {
      throw new CustomFieldError('SCHEMA_NOT_INSTALLED', 'Custom field tables are not installed.', 503);
    }
  }

  async withTx<T>(fn: (tx: StoreTx) => Promise<T>, o: WithTxOptions = {}): Promise<T> {
    const client = (await this.pool.connect()) as unknown as QueryClient & { release: () => void };
    try {
      await client.query(o.readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
      try {
        if (!o.readOnly) await lockCustomFields(client, this.organizationId);
        const result = await fn(new PgTx(client, this.organizationId, !!o.readOnly));
        await client.query('COMMIT');
        return result;
      } catch (e) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* connection already unusable */
        }
        throw e;
      }
    } finally {
      client.release();
    }
  }
}
