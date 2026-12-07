import { createHash } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { DbPool } from '../../src/db/passwordResetStore.ts';
import {
  LedgerConflictError,
  mutateLedgerForOrganization,
  saveLedgerForOrganization,
} from '../../src/business/pgLedgerRepository.ts';
import {
  CustomFieldsRuntime,
  createLedgerResolver,
  diffRemoved,
  extractLedgerRefs,
} from '../../src/customFields/index.ts';
import type { LedgerState } from '../../src/types/ledger.ts';
import { T0, client, filing, ledgerOf, silentLogger } from './customFieldsHarness.ts';
import { createFakeCustomFieldsPg } from './customFieldsPgHarness.ts';

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REV = createHash('sha256').update('rev').digest('hex');

async function runtimeFor(fake: ReturnType<typeof createFakeCustomFieldsPg>, org: string, ledger: LedgerState) {
  const rt = new CustomFieldsRuntime({
    backend: 'postgres',
    pool: fake.pool,
    organizationId: org,
    logger: silentLogger,
    readLedgerSnapshot: async () => ({ hash: '', index: extractLedgerRefs(ledger) }),
  });
  await rt.start();
  return rt;
}

const baseLedger = () =>
  ledgerOf({ clients: [client('c1', T0, { '2024-25': filing('2024-25') }), client('c2')] });
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

describe('PgCustomFieldStorage (statement-level emulation, no database)', () => {
  it('full value lifecycle over the SQL layer, including every field type', async () => {
    const fake = createFakeCustomFieldsPg();
    const ledger = baseLedger();
    const rt = await runtimeFor(fake, ORG_A, ledger);
    expect(rt.status().state).toBe('ready');
    const mk = (fieldType: string, label: string, config?: unknown) =>
      rt.service.createDefinition({ entityType: 'it_client', label, fieldType, config });
    const text = await mk('text', 'T');
    const num = await mk('number', 'N');
    const dec = await mk('decimal', 'D');
    const cur = await mk('currency', 'C');
    const date = await mk('date', 'Dt');
    const chk = await mk('checkbox', 'K');
    const dd = await mk('dropdown', 'Dd', { options: ['One', 'Two'] });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    const resolver = createLedgerResolver(ledger);
    await rt.service.setRecordValues(
      ref,
      { [text.id]: 'hi', [num.id]: 0, [dec.id]: '1.2500', [cur.id]: '99.10', [date.id]: '2024-04-01', [chk.id]: false, [dd.id]: dd.config.options![1].id },
      resolver
    );
    const vals = Object.fromEntries((await rt.service.getRecordValues(ref, resolver)).map((v) => [v.fieldKey, v.value]));
    expect(vals).toMatchObject({ t: 'hi', n: 0, d: 1.25, c: 99.1, dt: '2024-04-01', k: false });
    expect(vals.dd).toBe(dd.config.options![1].id);
    // clear + exactly-one-column CHECK emulation
    await rt.service.setRecordValues(ref, { [text.id]: '' }, resolver);
    expect((await rt.service.getRecordValues(ref, resolver)).some((v) => v.fieldKey === 't')).toBe(false);
  });

  it('removal inside the ledger transaction hides values; same id + identical createdAt does not inherit', async () => {
    const fake = createFakeCustomFieldsPg();
    const before = baseLedger();
    const rt = await runtimeFor(fake, ORG_A, before);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    const f = await rt.service.createDefinition({ entityType: 'it_filing', label: 'F', fieldType: 'text' });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    const fref = { entityType: 'it_filing' as const, parentKey: 'c1', periodLabel: '2024-25' };
    await rt.service.setRecordValues(ref, { [d.id]: 'old' }, createLedgerResolver(before));
    await rt.service.setRecordValues(fref, { [f.id]: 'old-f' }, createLedgerResolver(before));

    const after = structuredClone(before);
    after.clients = (after.clients as any[]).filter((c) => c.id !== 'c1');
    const removed = diffRemoved(extractLedgerRefs(before), extractLedgerRefs(after));
    expect(removed.map((r) => r.entityType).sort()).toEqual(['it_client', 'it_filing']);
    const hook = rt.pgRemovalHook(removed)!;
    await hook(fake.client as never);
    // stale rows already purged inside the same transaction
    expect(fake.db.values.filter((v) => v.parent_key === 'c1')).toHaveLength(0);

    // same id, same createdAt comes back
    expect(await rt.service.getRecordValues(ref, createLedgerResolver(before))).toEqual([]);
    expect(await rt.service.getRecordValues(fref, createLedgerResolver(before))).toEqual([]);
    await rt.service.setRecordValues(ref, { [d.id]: 'new' }, createLedgerResolver(before));
    expect((await rt.service.getRecordValues(ref, createLedgerResolver(before)))[0].value).toBe('new');
  });

  it('every statement is scoped to the store\'s organisation; two orgs never see each other', async () => {
    const fake = createFakeCustomFieldsPg();
    const ledger = baseLedger();
    const a = await runtimeFor(fake, ORG_A, ledger);
    const b = await runtimeFor(fake, ORG_B, ledger);
    const da = await a.service.createDefinition({ entityType: 'it_client', label: 'Shared Label', fieldType: 'text' });
    const db_ = await b.service.createDefinition({ entityType: 'it_client', label: 'Shared Label', fieldType: 'text' });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    await a.service.setRecordValues(ref, { [da.id]: 'A-only' }, createLedgerResolver(ledger));
    expect(await b.service.getRecordValues(ref, createLedgerResolver(ledger))).toEqual([]);
    expect(await code(b.service.setRecordValues(ref, { [da.id]: 'x' }, createLedgerResolver(ledger)))).toBe('NOT_FOUND'); // A's definition is invisible to B
    await b.service.setRecordValues(ref, { [db_.id]: 'B-only' }, createLedgerResolver(ledger));
    expect((await a.service.getRecordValues(ref, createLedgerResolver(ledger)))[0].value).toBe('A-only');
    expect((await b.service.getRecordValues(ref, createLedgerResolver(ledger)))[0].value).toBe('B-only');

    const scoped = fake.log.filter((l) => /custom_(field|record)_/.test(l.sql) && !/to_regclass/.test(l.sql));
    expect(scoped.length).toBeGreaterThan(20);
    for (const l of scoped) {
      expect([ORG_A, ORG_B], l.sql).toContain(l.values[0]);
      expect(l.sql, l.sql).toMatch(/organization_id/);
    }
    // no cross-org rows exist
    expect(new Set(fake.db.values.map((v) => v.organization_id))).toEqual(new Set([ORG_A, ORG_B]));
  });

  it('transactions: BEGIN → lock → work → COMMIT; ROLLBACK + release on failure; read-only never locks', async () => {
    const fake = createFakeCustomFieldsPg();
    const rt = await runtimeFor(fake, ORG_A, baseLedger());
    fake.log.length = 0;
    await rt.service.createDefinition({ entityType: 'it_client', label: 'X', fieldType: 'text' });
    const seq = fake.log.map((l) => l.sql.split(' ')[0]);
    expect(seq[0]).toBe('BEGIN');
    expect(fake.log[1].sql).toMatch(/pg_advisory_xact_lock/);
    expect(seq[seq.length - 1]).toBe('COMMIT');

    const rollbacks = fake.control.rollbacks;
    fake.control.failOn = /^INSERT INTO custom_field_definitions/;
    await expect(rt.service.createDefinition({ entityType: 'it_client', label: 'Y', fieldType: 'text' })).rejects.toThrow('injected');
    fake.control.failOn = null;
    expect(fake.control.rollbacks).toBe(rollbacks + 1);
    expect(fake.db.defs.map((d) => d.label)).toEqual(['X']);

    fake.log.length = 0;
    await rt.service.listDefinitions();
    expect(fake.log[0].sql).toBe('BEGIN READ ONLY');
    expect(fake.log.some((l) => /advisory/.test(l.sql))).toBe(false);
    expect(fake.control.released).toBeGreaterThan(0);
  });

  it('schema not installed (migration 008 not applied): custom fields off, ledger removals unaffected', async () => {
    const fake = createFakeCustomFieldsPg({ installed: false });
    const rt = await runtimeFor(fake, ORG_A, baseLedger());
    expect(rt.status()).toMatchObject({ state: 'ready', reason: 'schema-not-installed', installed: false });
    expect(await code(rt.service.listDefinitions())).toBe('CUSTOM_FIELDS_UNAVAILABLE');
    const removed = diffRemoved(extractLedgerRefs(baseLedger()), extractLedgerRefs(ledgerOf({})));
    expect(() => rt.assertRemovalAllowed(removed)).not.toThrow();
    fake.log.length = 0;
    await rt.pgRemovalHook(removed)!(fake.client as never);
    expect(fake.log).toHaveLength(1); // only the to_regclass probe; nothing else touched
    expect(fake.db.states).toHaveLength(0);
  });

  it('unavailable / not-ready runtimes refuse ledger removals before anything is written', async () => {
    const fake = createFakeCustomFieldsPg();
    const rt = await runtimeFor(fake, ORG_A, baseLedger());
    const removed = diffRemoved(extractLedgerRefs(baseLedger()), extractLedgerRefs(ledgerOf({})));
    rt.gate.set('recovering', 'test');
    expect(() => rt.pgRemovalHook(removed)).toThrowError(/starting up/);
    rt.gate.set('unavailable', 'x');
    expect(() => rt.assertRemovalAllowed(removed)).toThrowError(/unavailable/);
    expect(rt.pgRemovalHook([])).toBeUndefined(); // no removals → no hook, never gated
  });
});

/** Minimal client that satisfies pgLedgerRepository's save path without a database. */
function ledgerSavePool() {
  const events: string[] = [];
  const query = vi.fn(async (text: string) => {
    const sql = text.replace(/\s+/g, ' ').trim();
    if (/^BEGIN|^COMMIT|^ROLLBACK/i.test(sql)) events.push(sql.split(' ')[0].toUpperCase());
    else if (/^DELETE FROM it_clients/i.test(sql)) events.push('LEDGER-ROWS-REPLACED');
    if (/FROM organizations/i.test(sql)) return { rowCount: 1, rows: [{ id: ORG_A }] };
    if (/string_agg/i.test(sql)) return { rowCount: 1, rows: [{ fingerprint: 'rev' }] };
    return { rowCount: 0, rows: [] };
  });
  const client = { query, release: vi.fn() };
  return { events, pool: { connect: vi.fn(async () => client), query } as unknown as DbPool };
}

describe('pgLedgerRepository inTransaction hook (atomic removal)', () => {
  it('runs after the ledger rows are replaced and before COMMIT', async () => {
    const { events, pool } = ledgerSavePool();
    await saveLedgerForOrganization(pool, ORG_A, ledgerOf({}), {
      expectedRevision: REV,
      inTransaction: async () => {
        events.push('HOOK');
      },
    });
    const i = (e: string) => events.indexOf(e);
    expect(i('BEGIN')).toBeLessThan(i('LEDGER-ROWS-REPLACED'));
    expect(i('LEDGER-ROWS-REPLACED')).toBeLessThan(i('HOOK'));
    expect(i('HOOK')).toBeLessThan(i('COMMIT'));
  });

  it('a failing hook rolls the whole ledger save back (no COMMIT)', async () => {
    const { events, pool } = ledgerSavePool();
    await expect(
      saveLedgerForOrganization(pool, ORG_A, ledgerOf({}), {
        expectedRevision: REV,
        inTransaction: async () => {
          throw new Error('custom-fields bump failed');
        },
      })
    ).rejects.toThrow('custom-fields bump failed');
    expect(events).toContain('ROLLBACK');
    expect(events).not.toContain('COMMIT');
  });

  it('is optional: existing callers behave exactly as before', async () => {
    const { events, pool } = ledgerSavePool();
    await saveLedgerForOrganization(pool, ORG_A, ledgerOf({}), { expectedRevision: REV });
    expect(events).toContain('COMMIT');
    expect(events).not.toContain('HOOK');
  });

  it('mutateLedgerForOrganization passes the hook on every attempt (conflict retry)', async () => {
    const { pool } = ledgerSavePool();
    const hook = vi.fn(async () => {});
    let attempts = 0;
    // First attempt: revision mismatch ⇒ LedgerConflictError; second succeeds.
    const origConnect = (pool as unknown as { connect: () => Promise<{ query: (t: string) => Promise<unknown> }> }).connect;
    let revCalls = 0;
    (pool as unknown as { connect: unknown }).connect = vi.fn(async () => {
      const c = await origConnect();
      const q = c.query;
      c.query = async (t: string) => {
        if (/string_agg/i.test(t)) {
          revCalls++;
          // load(1) rev, save(attempt1) rev differs → conflict; then stable
          return { rowCount: 1, rows: [{ fingerprint: revCalls === 2 ? 'changed' : 'rev' }] };
        }
        return q(t);
      };
      return c;
    });
    await mutateLedgerForOrganization(
      pool,
      ORG_A,
      (l) => {
        attempts++;
        return l;
      },
      { inTransaction: hook }
    );
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(hook).toHaveBeenCalledTimes(1); // only the attempt that passed the revision check reaches the hook
    expect(LedgerConflictError).toBeDefined();
  });
});
