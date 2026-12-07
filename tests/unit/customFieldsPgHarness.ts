/**
 * In-memory emulation of the custom-field SQL (statement-dispatch mock).
 * No PostgreSQL connection of any kind. It emulates exactly the statements
 * issued by src/customFields/pgStore.ts and records every statement so tests
 * can assert organisation scoping and transaction structure.
 */
import { vi } from 'vitest';
import type { DbPool } from '../../src/db/passwordResetStore.ts';

type Row = Record<string, any>;

export interface Logged {
  sql: string;
  values: unknown[];
}

export function createFakeCustomFieldsPg(opts: { installed?: boolean } = {}) {
  const db = {
    defs: [] as Row[],
    periods: [] as Row[],
    states: [] as Row[],
    values: [] as Row[],
  };
  const log: Logged[] = [];
  const control = { installed: opts.installed ?? true, failOn: null as RegExp | null, released: 0, begins: 0, commits: 0, rollbacks: 0 };
  const same = (a: Row, b: Row, keys: string[]) => keys.every((k) => a[k] === b[k]);
  const K = ['organization_id', 'entity_type', 'parent_key', 'period_id'];

  const stateOf = (r: Row) => db.states.find((s) => same(s, r, K));
  const visible = (v: Row) => v.generation === (stateOf(v)?.generation ?? 1);
  const shapeVal = (v: Row) => ({ ...v, value_date_text: v.value_date ?? null });

  const query = vi.fn(async (text: string, values: unknown[] = []) => {
    const sql = text.replace(/\s+/g, ' ').trim();
    log.push({ sql, values });
    if (control.failOn && control.failOn.test(sql)) throw new Error('injected db failure');
    const org = values[0] as string;
    const res = (rows: Row[] = [], rowCount?: number) => ({ rows, rowCount: rowCount ?? rows.length });

    if (/^BEGIN/i.test(sql)) { control.begins++; return res(); }
    if (/^COMMIT/i.test(sql)) { control.commits++; return res(); }
    if (/^ROLLBACK/i.test(sql)) { control.rollbacks++; return res(); }
    if (/pg_advisory_xact_lock/i.test(sql)) return res([{ x: '' }]);
    if (/to_regclass/i.test(sql)) return res([{ ok: control.installed }]);

    // definitions
    if (/^SELECT \* FROM custom_field_definitions WHERE organization_id = \$1::uuid AND id = \$2/.test(sql))
      return res(db.defs.filter((d) => d.organization_id === org && d.id === values[1]).map((d) => ({ ...d })));
    if (/^SELECT \* FROM custom_field_definitions/.test(sql))
      return res(db.defs.filter((d) => d.organization_id === org).map((d) => ({ ...d })));
    if (/^INSERT INTO custom_field_definitions/.test(sql)) {
      const [o, id, entity, key, label, desc, type, cfg, status, sort, rv, c, u, a] = values as any[];
      if (db.defs.some((d) => d.organization_id === o && d.id === id)) throw new Error('duplicate definition');
      db.defs.push({ organization_id: o, id, entity_type: entity, field_key: key, label, description: desc, field_type: type, config: JSON.parse(cfg), status, sort_order: sort, row_version: rv, created_at: new Date(c), updated_at: new Date(u), archived_at: a ? new Date(a) : null });
      return res([], 1);
    }
    if (/^UPDATE custom_field_definitions/.test(sql)) {
      const [o, id, , , label, desc, , cfg, status, sort, rv, , u, a] = values as any[];
      const d = db.defs.find((x) => x.organization_id === o && x.id === id);
      if (!d) return res([], 0);
      Object.assign(d, { label, description: desc, config: JSON.parse(cfg), status, sort_order: sort, row_version: rv, updated_at: new Date(u), archived_at: a ? new Date(a) : null });
      return res([], 1);
    }

    // periods
    if (/^SELECT \* FROM custom_field_periods WHERE organization_id=\$1::uuid AND kind=\$2 AND label=\$3/.test(sql))
      return res(db.periods.filter((p) => p.organization_id === org && p.kind === values[1] && p.label === values[2]).map((p) => ({ ...p })));
    if (/^SELECT \* FROM custom_field_periods WHERE organization_id=\$1::uuid AND kind=\$2 AND id=\$3/.test(sql))
      return res(db.periods.filter((p) => p.organization_id === org && p.kind === values[1] && p.id === values[2]).map((p) => ({ ...p })));
    if (/^SELECT \* FROM custom_field_periods WHERE organization_id=\$1::uuid AND kind=\$2/.test(sql))
      return res(db.periods.filter((p) => p.organization_id === org && p.kind === values[1]).map((p) => ({ ...p })));
    if (/^SELECT \* FROM custom_field_periods/.test(sql))
      return res(db.periods.filter((p) => p.organization_id === org).map((p) => ({ ...p })));
    if (/^INSERT INTO custom_field_periods/.test(sql)) {
      const [o, kind, id, label, c, u] = values as any[];
      if (db.periods.some((p) => p.organization_id === o && p.kind === kind && p.label === label)) throw new Error('duplicate period label');
      db.periods.push({ organization_id: o, kind, id, label, created_at: new Date(c), updated_at: new Date(u) });
      return res([], 1);
    }
    if (/^UPDATE custom_field_periods/.test(sql)) {
      const [o, kind, id, label, u] = values as any[];
      const p = db.periods.find((x) => x.organization_id === o && x.kind === kind && x.id === id);
      if (p) Object.assign(p, { label, updated_at: new Date(u) });
      return res([], p ? 1 : 0);
    }

    // state
    if (/^SELECT \* FROM custom_record_state/.test(sql)) {
      const [o, e, p, per] = values as any[];
      return res(db.states.filter((s) => same(s, { organization_id: o, entity_type: e, parent_key: p, period_id: per }, K)).map((s) => ({ ...s })));
    }
    if (/^INSERT INTO custom_record_state/.test(sql)) {
      const [o, e, p, per, gen, w, u] = values as any[];
      const key = { organization_id: o, entity_type: e, parent_key: p, period_id: per };
      const ex = stateOf(key);
      if (ex) Object.assign(ex, { generation: gen, witness: w, updated_at: new Date(u) });
      else db.states.push({ ...key, generation: gen, witness: w, updated_at: new Date(u) });
      return res([], 1);
    }
    if (/^DELETE FROM custom_record_state/.test(sql)) {
      const [o, e, p, per] = values as any[];
      const before = db.states.length;
      db.states = db.states.filter((s) => !same(s, { organization_id: o, entity_type: e, parent_key: p, period_id: per }, K));
      return res([], before - db.states.length);
    }
    if (/^UPDATE custom_record_state SET generation/.test(sql)) {
      const [o, e, p, per, gen, u] = values as any[];
      const s = stateOf({ organization_id: o, entity_type: e, parent_key: p, period_id: per });
      if (s) Object.assign(s, { generation: gen, updated_at: new Date(u) });
      return res([], s ? 1 : 0);
    }
    if (/^SELECT entity_type, parent_key, period_id, witness FROM custom_record_state/.test(sql))
      return res(db.states.filter((s) => s.organization_id === org).map((s) => ({ ...s })));
    if (/^SELECT DISTINCT v\.entity_type/.test(sql))
      return res(db.values.filter((v) => v.organization_id === org && !stateOf(v) && v.generation === 1).map((v) => ({ entity_type: v.entity_type, parent_key: v.parent_key, period_id: v.period_id })));

    // values
    if (/^SELECT .* FROM custom_field_values v LEFT JOIN/.test(sql)) {
      if (/v\.definition_id=\$2 AND v\.entity_type=\$3/.test(sql)) {
        const [o, def, e, p, per] = values as any[];
        return res(db.values.filter((v) => v.organization_id === o && v.definition_id === def && v.entity_type === e && v.parent_key === p && v.period_id === per && visible(v)).map(shapeVal));
      }
      if (/v\.definition_id=\$2 AND v\.generation/.test(sql)) {
        const [o, def] = values as any[];
        return res(db.values.filter((v) => v.organization_id === o && v.definition_id === def && visible(v)).map(shapeVal));
      }
      const [o, e, p, per] = values as any[];
      return res(db.values.filter((v) => v.organization_id === o && v.entity_type === e && v.parent_key === p && v.period_id === per && visible(v)).map(shapeVal));
    }
    if (/^INSERT INTO custom_field_values/.test(sql)) {
      const [o, def, e, p, per, gen, t, n, b, d, now] = values as any[];
      const ex = db.values.find((v) => v.organization_id === o && v.definition_id === def && same(v, { organization_id: o, entity_type: e, parent_key: p, period_id: per }, K));
      const next = { organization_id: o, definition_id: def, entity_type: e, parent_key: p, period_id: per, generation: gen, value_text: t, value_number: n === null ? null : String(n), value_bool: b, value_date: d, updated_at: new Date(now) };
      const nonNull = [t, n, b, d].filter((x) => x !== null && x !== undefined).length;
      if (nonNull !== 1) throw new Error('check violation: exactly one value column');
      if (ex) Object.assign(ex, next, { created_at: ex.generation === gen ? ex.created_at : new Date(now) });
      else db.values.push({ ...next, created_at: new Date(now) });
      return res([], 1);
    }
    if (/^DELETE FROM custom_field_values v USING/.test(sql)) {
      const before = db.values.length;
      db.values = db.values.filter((v) => !(v.organization_id === org && v.generation < (stateOf(v)?.generation ?? 1)));
      return res([], before - db.values.length);
    }
    if (/^DELETE FROM custom_field_values/.test(sql)) {
      const [o, def, e, p, per] = values as any[];
      const before = db.values.length;
      db.values = db.values.filter((v) => !(v.organization_id === o && v.definition_id === def && same(v, { organization_id: o, entity_type: e, parent_key: p, period_id: per }, K)));
      return res([], before - db.values.length);
    }
    throw new Error(`Unhandled SQL in fake: ${sql.slice(0, 120)}`);
  });

  const client = { query, release: vi.fn(() => { control.released++; }) };
  const pool = { connect: vi.fn(async () => client), query } as unknown as DbPool;
  return { db, log, pool, client, control };
}
