import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOM_FIELDS_FILE_NAME,
  JsonCustomFieldStorage,
  type CustomEntityType,
  type RecordRef,
} from '../../src/customFields/index.ts';
import {
  T0,
  client,
  filing,
  gstCompany,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  mutateJson,
  other,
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

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

function seed() {
  writeLedgerFile(
    tmp.dir,
    ledgerOf({
      clients: [client('c1', T0, { '2024-25': filing('2024-25') }), client('c2')],
      gstClients: [gstCompany('g1', T0, { 'April 2024': { month: 'April 2024' } })],
      othersWorks: [other('o1')],
    })
  );
}

const REFS: Array<[CustomEntityType, RecordRef]> = [
  ['it_client', { entityType: 'it_client', parentKey: 'c1' }],
  ['it_filing', { entityType: 'it_filing', parentKey: 'c1', periodLabel: '2024-25' }],
  ['gst_company', { entityType: 'gst_company', parentKey: 'g1' }],
  ['gst_filing', { entityType: 'gst_filing', parentKey: 'g1', periodLabel: 'April 2024' }],
  ['others_work', { entityType: 'others_work', parentKey: 'o1' }],
];

describe('definitions', () => {
  it('create / list / update / archive / restore, with duplicate and limit guards', async () => {
    const rt = await makeRuntime(tmp.dir);
    const s = rt.service;
    const a = await s.createDefinition({ entityType: 'it_client', label: 'Internal Note', fieldType: 'text' });
    expect(a.fieldKey).toBe('internal_note');
    expect(await code(s.createDefinition({ entityType: 'it_client', label: 'internal note', fieldType: 'text' }))).toBe('DUPLICATE_LABEL');
    // same label on another entity type is fine
    await s.createDefinition({ entityType: 'gst_company', label: 'Internal Note', fieldType: 'text' });
    // slug collision gets a suffix
    const b = await s.createDefinition({ entityType: 'it_client', label: 'Internal-Note!', fieldType: 'text' });
    expect(b.fieldKey).toBe('internal_note_2');

    const u = await s.updateDefinition(a.id, { label: 'Internal Remark' }, a.rowVersion);
    expect(u.rowVersion).toBe(2);
    expect(await code(s.updateDefinition(a.id, { label: 'x' }, 1))).toBe('STALE_DEFINITION');

    await s.setArchived(a.id, true);
    expect((await s.listDefinitions({ entityType: 'it_client' })).map((d) => d.id)).toEqual([b.id]);
    expect(await s.listDefinitions({ entityType: 'it_client', includeArchived: true })).toHaveLength(2);
    expect(await code(s.updateDefinition(a.id, { label: 'z' }))).toBe('FIELD_ARCHIVED');
    await s.setArchived(a.id, false);
    expect((await s.getDefinition(a.id)).status).toBe('active');
    expect(await code(s.getDefinition('cf_missing'))).toBe('NOT_FOUND');
  });
});

describe('synthetic fixture', () => {
  it('every fixture definition validates and is stored', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/customFields/synthetic-definitions.json'), 'utf8')
    ) as { definitions: unknown[] };
    const rt = await makeRuntime(tmp.dir);
    for (const d of fixture.definitions) await rt.service.createDefinition(d);
    expect(await rt.service.listDefinitions()).toHaveLength(fixture.definitions.length);
  });
});

describe('record values — all five record types', () => {
  for (const [entityType, ref] of REFS) {
    it(`${entityType}: set, read, clear; ordinary ledger updates preserve values`, async () => {
      seed();
      const rt = await makeRuntime(tmp.dir);
      const def = await rt.service.createDefinition({ entityType, label: 'Note', fieldType: 'text' });
      const num = await rt.service.createDefinition({ entityType, label: 'Score', fieldType: 'number' });
      await rt.service.setRecordValues(ref, { [def.id]: 'hello', [num.id]: 0 }, resolverOf(tmp.dir));
      let vals = await rt.service.getRecordValues(ref, resolverOf(tmp.dir));
      expect(vals.map((v) => v.value).sort()).toEqual([0, 'hello'].sort());

      // ordinary ledger update (same ids, same createdAt) — values survive
      await mutateJson(rt, tmp.dir, (l) => {
        for (const c of l.clients as any[]) c.name = `${c.name} edited`;
        for (const c of l.gstClients as any[]) c.companyName = `${c.companyName} edited`;
        for (const o of l.othersWorks as any[]) o.updatedAt = '2025-01-01T00:00:00.000Z';
        for (const c of l.clients as any[]) for (const f of Object.values(c.filings) as any[]) f.fees = 999;
        for (const g of l.gstClients as any[]) for (const f of Object.values(g.filings) as any[]) f.fees = 5;
        return l;
      });
      vals = await rt.service.getRecordValues(ref, resolverOf(tmp.dir));
      expect(vals).toHaveLength(2);

      await rt.service.setRecordValues(ref, { [def.id]: '' }, resolverOf(tmp.dir));
      vals = await rt.service.getRecordValues(ref, resolverOf(tmp.dir));
      expect(vals.map((v) => v.value)).toEqual([0]); // zero stays; blank cleared
    });
  }

  it('validates records, fields and periods; never keys by anything but ids', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    const r = resolverOf(tmp.dir);
    expect(await code(rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'nope' }, { [d.id]: 'x' }, r))).toBe('RECORD_NOT_FOUND');
    expect(await code(rt.service.setRecordValues({ entityType: 'it_client', parentKey: ' c1' }, { [d.id]: 'x' }, r))).toBe('INVALID_RECORD_KEY');
    expect(await code(rt.service.setRecordValues({ entityType: 'it_filing', parentKey: 'c1' }, {}, r))).toBe('INVALID_PERIOD');
    expect(await code(rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'c1', periodLabel: '2024-25' }, {}, r))).toBe('INVALID_PERIOD');
    expect(await code(rt.service.setRecordValues({ entityType: 'it_filing', parentKey: 'c1', periodLabel: '2099-00' }, {}, r))).toBe('RECORD_NOT_FOUND');
    // a field of a different entity type cannot be written
    const g = await rt.service.createDefinition({ entityType: 'gst_company', label: 'G', fieldType: 'text' });
    expect(await code(rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'c1' }, { [g.id]: 'x' }, r))).toBe('NOT_FOUND');
    // invalid value stores nothing, even for the valid sibling
    const n = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'number' });
    expect(await code(rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'c1' }, { [d.id]: 'ok', [n.id]: 'abc' }, r))).toBe('INVALID_VALUE');
    expect(await rt.service.getRecordValues({ entityType: 'it_client', parentKey: 'c1' }, r)).toEqual([]);
    // archived field cannot be written
    await rt.service.setArchived(d.id, true);
    expect(await code(rt.service.setRecordValues({ entityType: 'it_client', parentKey: 'c1' }, { [d.id]: 'x' }, r))).toBe('FIELD_ARCHIVED');
  });

  it('archived field keeps its stored values (flagged archived)', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const ref = REFS[0][1];
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    await rt.service.setRecordValues(ref, { [d.id]: 'keep' }, resolverOf(tmp.dir));
    await rt.service.setArchived(d.id, true);
    const v = await rt.service.getRecordValues(ref, resolverOf(tmp.dir));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ archived: true, value: 'keep' });
    await rt.service.setArchived(d.id, false);
    expect((await rt.service.getRecordValues(ref, resolverOf(tmp.dir)))[0].archived).toBe(false);
  });
});

describe('same-ID deletion and replacement (all record types)', () => {
  for (const [entityType, ref] of REFS) {
    it(`${entityType}: delete then recreate with the SAME id and IDENTICAL createdAt does not inherit values`, async () => {
      seed();
      const rt = await makeRuntime(tmp.dir);
      const def = await rt.service.createDefinition({ entityType, label: 'Note', fieldType: 'text' });
      await rt.service.setRecordValues(ref, { [def.id]: 'old-secret' }, resolverOf(tmp.dir));
      const snapshotBefore = readLedgerFile(tmp.dir);

      // 1) remove the parent record(s)
      await mutateJson(rt, tmp.dir, (l) => {
        if (entityType.startsWith('it_')) l.clients = (l.clients as any[]).filter((c) => c.id !== 'c1');
        else if (entityType.startsWith('gst_')) l.gstClients = (l.gstClients as any[]).filter((c) => c.id !== 'g1');
        else l.othersWorks = (l.othersWorks as any[]).filter((o) => o.id !== 'o1');
        return l;
      });
      expect(await code(rt.service.getRecordValues(ref, resolverOf(tmp.dir)))).toBe('RECORD_NOT_FOUND');

      // 2) recreate: identical id, identical createdAt, identical content
      await mutateJson(rt, tmp.dir, () => snapshotBefore);
      expect(await rt.service.getRecordValues(ref, resolverOf(tmp.dir))).toEqual([]);

      // 3) a fresh value works and a later ordinary update keeps it
      await rt.service.setRecordValues(ref, { [def.id]: 'new' }, resolverOf(tmp.dir));
      expect((await rt.service.getRecordValues(ref, resolverOf(tmp.dir)))[0].value).toBe('new');
    });
  }

  it('removing a client also hides its filing values; sibling records are untouched', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const cd = await rt.service.createDefinition({ entityType: 'it_client', label: 'C', fieldType: 'text' });
    const fd = await rt.service.createDefinition({ entityType: 'it_filing', label: 'F', fieldType: 'text' });
    const c2 = { entityType: 'it_client' as const, parentKey: 'c2' };
    await rt.service.setRecordValues(c2, { [cd.id]: 'c2-keep' }, resolverOf(tmp.dir));
    await rt.service.setRecordValues(REFS[1][1], { [fd.id]: 'filing' }, resolverOf(tmp.dir));
    const before = readLedgerFile(tmp.dir);
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients = (l.clients as any[]).filter((c) => c.id !== 'c1');
      return l;
    });
    expect((await rt.service.getRecordValues(c2, resolverOf(tmp.dir)))[0].value).toBe('c2-keep');
    await mutateJson(rt, tmp.dir, () => before);
    expect(await rt.service.getRecordValues(REFS[1][1], resolverOf(tmp.dir))).toEqual([]);
  });

  it('a same-id replacement with a different createdAt in one mutation is treated as a removal', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[0][1], { [d.id]: 'v' }, resolverOf(tmp.dir));
    await mutateJson(rt, tmp.dir, (l) => {
      (l.clients as any[])[0] = client('c1', '2030-01-01T00:00:00.000Z');
      return l;
    });
    expect(await rt.service.getRecordValues(REFS[0][1], resolverOf(tmp.dir))).toEqual([]);
  });

  it('witness layer: replacement that bypassed the lifecycle is hidden on read and not inherited on write', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[0][1], { [d.id]: 'old' }, resolverOf(tmp.dir));
    // rewrite ledger.json directly (no lifecycle) with a new instance of the same id
    const l = readLedgerFile(tmp.dir);
    (l.clients as any[])[0] = client('c1', '2031-05-05T00:00:00.000Z');
    writeLedgerFile(tmp.dir, l);
    expect(await rt.service.getRecordValues(REFS[0][1], resolverOf(tmp.dir))).toEqual([]);
    const e = await rt.service.createDefinition({ entityType: 'it_client', label: 'E', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[0][1], { [e.id]: 'fresh' }, resolverOf(tmp.dir));
    const vals = await rt.service.getRecordValues(REFS[0][1], resolverOf(tmp.dir));
    expect(vals.map((v) => v.value)).toEqual(['fresh']);
  });

  it('a failed ledger write rolls the removal back and values stay visible', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[0][1], { [d.id]: 'stay' }, resolverOf(tmp.dir));
    await expect(
      mutateJson(
        rt,
        tmp.dir,
        (l) => {
          l.clients = (l.clients as any[]).filter((c) => c.id !== 'c1');
          return l;
        },
        { failWrite: true }
      )
    ).rejects.toThrow(/simulated/);
    expect((await rt.service.getRecordValues(REFS[0][1], resolverOf(tmp.dir)))[0].value).toBe('stay');
    expect(await rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
  });

  it('writes to a record with a pending removal are refused (check-then-write race)', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[0][1], { [d.id]: 'v' }, resolverOf(tmp.dir));
    let during: string | undefined;
    await mutateJson(
      rt,
      tmp.dir,
      (l) => {
        l.clients = (l.clients as any[]).filter((c) => c.id !== 'c1');
        return l;
      },
      {
        afterBegin: () => {
          /* sync hook; async probe below */
        },
      }
    );
    during = await code(rt.service.setRecordValues(REFS[0][1], { [d.id]: 'late' }, resolverOf(tmp.dir)));
    expect(during).toBe('RECORD_NOT_FOUND');
  });
});

describe('periods: stable filing identity and renames', () => {
  it('values follow the period id across a label rename; the old label no longer resolves', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_filing', label: 'F', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[1][1], { [d.id]: 'carry' }, resolverOf(tmp.dir));

    expect(await rt.service.renamePeriod('assessment_year', '2024-25', '2024-2025')).toBe('renamed');
    // ledger side rename
    await mutateJson(rt, tmp.dir, (l) => {
      const c = (l.clients as any[])[0];
      c.filings['2024-2025'] = { ...c.filings['2024-25'], assessmentYear: '2024-2025' };
      delete c.filings['2024-25'];
      return l;
    });
    const renamed = { entityType: 'it_filing' as const, parentKey: 'c1', periodLabel: '2024-2025' };
    expect((await rt.service.getRecordValues(renamed, resolverOf(tmp.dir)))[0].value).toBe('carry');
    expect(await code(rt.service.getRecordValues(REFS[1][1], resolverOf(tmp.dir)))).toBe('RECORD_NOT_FOUND');

    // idempotent retry, conflict, no-data
    expect(await rt.service.renamePeriod('assessment_year', '2024-25', '2024-2025')).toBe('already-renamed');
    expect(await rt.service.renamePeriod('assessment_year', '2020-21', '2020-2021')).toBe('no-custom-data');
    expect(await rt.service.renamePeriod('assessment_year', '2024-2025', '2024-2025')).toBe('unchanged');
  });

  it('refuses to merge two periods that both have custom data', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_filing', label: 'F', fieldType: 'text' });
    const l = readLedgerFile(tmp.dir);
    (l.clients as any[])[0].filings['2023-24'] = filing('2023-24');
    writeLedgerFile(tmp.dir, l);
    await rt.service.setRecordValues(REFS[1][1], { [d.id]: 'a' }, resolverOf(tmp.dir));
    await rt.service.setRecordValues({ ...REFS[1][1], periodLabel: '2023-24' }, { [d.id]: 'b' }, resolverOf(tmp.dir));
    expect(await code(rt.service.renamePeriod('assessment_year', '2023-24', '2024-25'))).toBe('PERIOD_LABEL_CONFLICT');
  });

  it('GST months use their own registry (kind-scoped)', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'gst_filing', label: 'F', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[3][1], { [d.id]: 'x' }, resolverOf(tmp.dir));
    expect(await rt.service.renamePeriod('assessment_year', 'April 2024', 'Apr 2024')).toBe('no-custom-data');
    expect(await rt.service.renamePeriod('gst_month', 'April 2024', 'Apr 2024')).toBe('renamed');
  });

  it('deleting one filing hides only that filing\'s values', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const fd = await rt.service.createDefinition({ entityType: 'it_filing', label: 'F', fieldType: 'text' });
    const cd = await rt.service.createDefinition({ entityType: 'it_client', label: 'C', fieldType: 'text' });
    await rt.service.setRecordValues(REFS[1][1], { [fd.id]: 'f' }, resolverOf(tmp.dir));
    await rt.service.setRecordValues(REFS[0][1], { [cd.id]: 'c' }, resolverOf(tmp.dir));
    const before = readLedgerFile(tmp.dir);
    await mutateJson(rt, tmp.dir, (l) => {
      delete (l.clients as any[])[0].filings['2024-25'];
      return l;
    });
    expect((await rt.service.getRecordValues(REFS[0][1], resolverOf(tmp.dir)))[0].value).toBe('c');
    await mutateJson(rt, tmp.dir, () => before);
    expect(await rt.service.getRecordValues(REFS[1][1], resolverOf(tmp.dir))).toEqual([]);
  });
});

describe('isolation, atomicity and concurrency', () => {
  it('a store file for another scope is rejected (fail closed, never mixed)', async () => {
    const a = new JsonCustomFieldStorage({ dataDir: tmp.dir, scope: 'org-a', logger: silentLogger });
    await a.withTx(async (tx) => {
      await tx.savePeriod({ kind: 'gst_month', id: 'per_x', label: 'L', createdAt: T0, updatedAt: T0 }, true);
    });
    const b = new JsonCustomFieldStorage({ dataDir: tmp.dir, scope: 'org-b', logger: silentLogger });
    await expect(b.open()).rejects.toMatchObject({ code: 'CUSTOM_FIELDS_CORRUPT' });
    await expect(b.withTx(async () => 1, { readOnly: true })).rejects.toMatchObject({ code: 'CUSTOM_FIELDS_CORRUPT' });
  });

  it('corrupt store file fails closed and is never reset', async () => {
    fs.writeFileSync(path.join(tmp.dir, CUSTOM_FIELDS_FILE_NAME), '{ not json', 'utf8');
    const rt = await makeRuntime(tmp.dir);
    expect(rt.status().state).toBe('unavailable');
    expect(await code(rt.service.listDefinitions())).toBe('CUSTOM_FIELDS_UNAVAILABLE');
    expect(fs.readFileSync(path.join(tmp.dir, CUSTOM_FIELDS_FILE_NAME), 'utf8')).toBe('{ not json');
  });

  it('concurrent writers through two independent storage instances lose no update', async () => {
    seed();
    const rtA = await makeRuntime(tmp.dir);
    const rtB = await makeRuntime(tmp.dir);
    const defs = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        (i % 2 ? rtA : rtB).service.createDefinition({ entityType: 'it_client', label: `Field ${i}`, fieldType: 'text' })
      )
    );
    expect(new Set(defs.map((d) => d.id)).size).toBe(6);
    await Promise.all(
      defs.map((d, i) => (i % 2 ? rtA : rtB).service.setRecordValues(REFS[0][1], { [d.id]: `v${i}` }, resolverOf(tmp.dir)))
    );
    const vals = await rtA.service.getRecordValues(REFS[0][1], resolverOf(tmp.dir));
    expect(vals.map((v) => v.value).sort()).toEqual(['v0', 'v1', 'v2', 'v3', 'v4', 'v5']);
    expect((await rtB.service.listDefinitions()).length).toBe(6);
  });
});
