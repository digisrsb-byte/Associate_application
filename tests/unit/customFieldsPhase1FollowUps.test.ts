/**
 * Phase 1 follow-ups documented as behaviour (synthetic data, temp storage):
 *  - legacy records without createdAt are handled deterministically;
 *  - a different record re-using an id (new createdAt) never inherits values;
 *  - an UNDECLARED replacement with the same id AND the same createdAt inside one
 *    mutation cannot be told apart from an edit, so values are kept. A mutation that
 *    replaces a record declares it (`ctx.replaced`); see customFieldsReplacement.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  T0,
  client,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  mutateJson,
  other,
  readLedgerFile,
  resolverOf,
  writeLedgerFile,
} from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

describe('legacy Others Work records without createdAt', () => {
  it('values can be saved and read back repeatedly (witness is deterministic)', async () => {
    const legacy = { ...other('ow1'), createdAt: undefined, updatedAt: undefined };
    writeLedgerFile(tmp.dir, ledgerOf({ othersWorks: [legacy] }));
    const rt = await makeRuntime(tmp.dir);
    const def = await rt.service.createDefinition({ entityType: 'others_work', label: 'Case Ref', fieldType: 'text' });
    const ref = { entityType: 'others_work' as const, parentKey: 'ow1' };
    await rt.service.setRecordValues(ref, { [def.id]: 'REF-1' }, resolverOf(tmp.dir));
    for (let i = 0; i < 3; i++) {
      const view = await rt.service.getRecordValues(ref, resolverOf(tmp.dir));
      expect(view.map((v) => v.value)).toEqual(['REF-1']);
    }
    // when the app later stamps a createdAt, the saved values stay visible
    const stamped = readLedgerFile(tmp.dir);
    (stamped.othersWorks![0] as unknown as { createdAt: string }).createdAt = T0;
    writeLedgerFile(tmp.dir, stamped);
    expect((await rt.service.getRecordValues(ref, resolverOf(tmp.dir))).map((v) => v.value)).toEqual(['REF-1']);
  });
});

describe('record identity', () => {
  it('a different record re-using an id (new createdAt) does not inherit the old values', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1', T0)] }));
    const rt = await makeRuntime(tmp.dir);
    const def = await rt.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    await rt.service.setRecordValues(ref, { [def.id]: 'old' }, resolverOf(tmp.dir));
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients = [client('c1', '2025-06-01T00:00:00.000Z')] as unknown as typeof l.clients;
      return l;
    });
    expect(await rt.service.getRecordValues(ref, resolverOf(tmp.dir))).toEqual([]);
  });

  it('same id and same createdAt in one mutation WITHOUT a declaration is an edit (values kept); declared replacements are covered in customFieldsReplacement.test.ts', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1', T0)] }));
    const rt = await makeRuntime(tmp.dir);
    const def = await rt.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    await rt.service.setRecordValues(ref, { [def.id]: 'kept' }, resolverOf(tmp.dir));
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients = [{ ...client('c1', T0), name: 'Replaced Name' }] as unknown as typeof l.clients;
      return l;
    });
    expect((await rt.service.getRecordValues(ref, resolverOf(tmp.dir))).map((v) => v.value)).toEqual(['kept']);
  });
});
