import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReadinessGate } from '../../src/customFields/readiness.ts';
import type { CustomFieldsReadinessState } from '../../src/customFields/types.ts';
import { sha256Hex } from '../../src/customFields/removalLifecycle.ts';
import {
  T0,
  client,
  filing,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  mutateJson,
  readLedgerFile,
  resolverOf,
  silentLogger,
  writeLedgerFile,
} from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const throws = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return e as { code: string; status: number; retryable?: boolean };
  }
  return null;
};
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

describe('readiness gate', () => {
  const table: Array<[CustomFieldsReadinessState, boolean, boolean, boolean | null]> = [
    // state, serving allowed, removal allowed, retryable (null = n/a)
    ['initializing', false, false, true],
    ['recovering', false, false, true],
    ['restoring', false, false, true],
    ['ready', true, true, null],
    ['degraded', true, true, null],
    ['unavailable', false, false, false],
  ];
  for (const [state, serve, removal, retry] of table) {
    it(`${state}: serving=${serve} removal=${removal}`, () => {
      const g = new ReadinessGate(silentLogger);
      g.set(state, 'why');
      const s = throws(() => g.assertServing());
      const r = throws(() => g.assertRemovalSafe());
      expect(s === null).toBe(serve);
      expect(r === null).toBe(removal);
      if (!serve) {
        expect(s).toMatchObject({ status: 503, retryable: retry });
        expect(s!.code).toBe(retry ? 'CUSTOM_FIELDS_NOT_READY' : 'CUSTOM_FIELDS_UNAVAILABLE');
      }
    });
  }

  it('starts closed (initializing) until start() finishes', () => {
    expect(throws(() => new ReadinessGate(silentLogger).assertServing())).toMatchObject({ code: 'CUSTOM_FIELDS_NOT_READY' });
  });

  it('schema-not-installed serves nothing but never blocks removals', () => {
    const g = new ReadinessGate(silentLogger);
    g.set('ready', 'schema-not-installed', false);
    expect(throws(() => g.assertServing())).toMatchObject({ code: 'CUSTOM_FIELDS_UNAVAILABLE' });
    expect(throws(() => g.assertRemovalSafe())).toBeNull();
  });
});

describe('runtime startup and restore gating (JSON)', () => {
  it('clean start → ready; services are usable', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    const rt = await makeRuntime(tmp.dir);
    expect(rt.status()).toMatchObject({ state: 'ready', installed: true });
    await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
  });

  it('fresh install (no ledger.json, no store) is ready', async () => {
    const rt = await makeRuntime(tmp.dir);
    expect(rt.status().state).toBe('ready');
  });

  it('requests during recovery get a retryable 503 and nothing is served', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    const rt = await makeRuntime(tmp.dir);
    rt.gate.set('recovering', 'startup-recovery');
    expect(await code(rt.service.listDefinitions())).toBe('CUSTOM_FIELDS_NOT_READY');
    expect(await code(rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' }))).toBe('CUSTOM_FIELDS_NOT_READY');
    expect(fs.existsSync(path.join(tmp.dir, 'custom-fields.json'))).toBe(false); // nothing was written
  });

  it('restore window: gate closes, ledger writes are refused, then it reopens', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    const rt = await makeRuntime(tmp.dir);
    rt.beginRestore();
    expect(rt.status().state).toBe('restoring');
    expect(await code(rt.service.listDefinitions())).toBe('CUSTOM_FIELDS_NOT_READY');
    await expect(mutateJson(rt, tmp.dir, (l) => l)).rejects.toMatchObject({ status: 503 });
    await rt.endRestore();
    expect(rt.status().state).toBe('ready');
    await mutateJson(rt, tmp.dir, (l) => l);
  });

  it('unresolvable restore failure keeps everything closed even across start()', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    const rt = await makeRuntime(tmp.dir);
    rt.failHard('restore-recovery-failed');
    await rt.start(); // must not reopen
    expect(rt.status()).toMatchObject({ state: 'unavailable', reason: 'restore-recovery-failed' });
    await expect(mutateJson(rt, tmp.dir, (l) => l)).rejects.toMatchObject({ code: 'CUSTOM_FIELDS_UNAVAILABLE' });
    expect(await code(rt.service.listDefinitions())).toBe('CUSTOM_FIELDS_UNAVAILABLE');
  });

  it('degraded (ledger unreadable with a journal pending) still serves unaffected records', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1'), client('c2')] }));
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'c1' }, { [d.id]: 'v' }, resolverOf(tmp.dir));
    await rt.beginJsonRemoval(
      [{ entityType: 'it_client', parentKey: 'c1', witness: T0, fingerprint: T0 }],
      sha256Hex('a'),
      sha256Hex('b')
    );
    fs.writeFileSync(path.join(tmp.dir, 'ledger.json'), '{ broken', 'utf8');
    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status()).toMatchObject({ state: 'degraded', reason: 'ledger-unreadable-journal-pending' });
    // the broken ledger is never rewritten by recovery
    expect(fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf8')).toBe('{ broken');
    expect(await rt2.service.listDefinitions()).toHaveLength(1);
  });
});

describe('ledger and payment data are untouched by custom fields', () => {
  it('custom-field operations never change ledger.json bytes', async () => {
    const ledger = ledgerOf({ clients: [client('c1', T0, { '2024-25': filing('2024-25', { fees: 1234, received: 100, balance: 1134, paymentType: 'UPI' }) })] });
    const original = writeLedgerFile(tmp.dir, ledger);
    const rt = await makeRuntime(tmp.dir);
    const money = await rt.service.createDefinition({ entityType: 'it_filing', label: 'Fees note', fieldType: 'currency' });
    const ref = { entityType: 'it_filing' as const, parentKey: 'c1', periodLabel: '2024-25' };
    await rt.service.setRecordValues(ref, { [money.id]: '999999.99' }, resolverOf(tmp.dir));
    await rt.service.renamePeriod('assessment_year', '2024-25', '2024-2025');
    await rt.service.setArchived(money.id, true);
    expect(fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf8')).toBe(original);
    const f = (readLedgerFile(tmp.dir).clients as any[])[0].filings['2024-25'];
    expect(f).toMatchObject({ fees: 1234, received: 100, balance: 1134, paymentType: 'UPI' });
  });

  it('ordinary ledger saves leave the custom store file byte-identical; the ledger never embeds custom data', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'SecretLabel', fieldType: 'text' });
    await rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'c1' }, { [d.id]: 'SecretValue' }, resolverOf(tmp.dir));
    const storePath = path.join(tmp.dir, 'custom-fields.json');
    const storeBefore = fs.readFileSync(storePath, 'utf8');
    await mutateJson(rt, tmp.dir, (l) => {
      (l.clients as any[])[0].name = 'Renamed';
      return l;
    });
    expect(fs.readFileSync(storePath, 'utf8')).toBe(storeBefore);
    const ledgerFile = fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf8');
    expect(ledgerFile).not.toContain('SecretValue');
    expect(ledgerFile).not.toContain('SecretLabel');
  });
});

describe('migration 008 is additive and isolated from ledger tables', () => {
  const root = path.resolve(__dirname, '../..');
  const up = fs.readFileSync(path.join(root, 'db/migrations/008_custom_fields.sql'), 'utf8');
  const down = fs.readFileSync(path.join(root, 'db/migrations/008_custom_fields_down.sql'), 'utf8');
  const code_ = up.replace(/--.*$/gm, '');

  it('only creates custom_* tables/indexes', () => {
    const stmts = code_.split(';').map((s) => s.trim()).filter(Boolean);
    expect(stmts.length).toBeGreaterThan(0);
    for (const s of stmts) expect(s).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX)/);
    for (const m of code_.matchAll(/CREATE TABLE (\w+)/g)) expect(m[1]).toMatch(/^custom_/);
    expect(code_.replace(/ON DELETE CASCADE/gi, '')).not.toMatch(/\b(ALTER|DROP|TRUNCATE|UPDATE|DELETE|INSERT|GRANT)\b/i);
  });

  it('has no foreign keys into ledger tables (they are fully replaced on every save)', () => {
    const refs = [...code_.matchAll(/REFERENCES\s+(\w+)/gi)].map((m) => m[1].toLowerCase());
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(['organizations', 'custom_field_definitions']).toContain(r);
    for (const t of ['it_clients', 'it_filings', 'gst_companies', 'gst_filings', 'gst_payments', 'others_works', 'assessment_years', 'gst_months']) {
      expect(code_).not.toMatch(new RegExp(`REFERENCES\\s+${t}\\b`, 'i'));
    }
  });

  it('every table is organisation-scoped and the down script refuses to drop data silently', () => {
    for (const t of ['custom_field_definitions', 'custom_field_periods', 'custom_record_state', 'custom_field_values']) {
      const block = code_.slice(code_.indexOf(`CREATE TABLE ${t}`));
      expect(block.slice(0, block.indexOf(');'))).toMatch(/organization_id\s+UUID NOT NULL/);
    }
    expect(down).toMatch(/allow_destroy/);
    expect(down).toMatch(/RAISE EXCEPTION/);
  });

  it('numeric column preserves the validated precision (decimals<=6, |v|<10^15)', () => {
    expect(up).toMatch(/value_number\s+NUMERIC\(24, 6\)/);
  });
});
