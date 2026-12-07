/**
 * Record identity lifecycle — what a custom value is allowed to survive.
 * Runs the PRODUCTION `mutateJsonLedger` over synthetic data in temp storage.
 *
 *  A. ordinary update             → values kept
 *  B. delete, then create (2 mutations, even same id + same createdAt) → values gone
 *  C. delete + create in ONE mutation with a different createdAt         → values gone
 *  D. same id + same createdAt in one mutation
 *       - undeclared: indistinguishable from an edit by design → values kept
 *       - declared via ctx.replaced(): a replacement → values hidden
 *  E. replace-mode import: absent records hidden, present records keep values,
 *     records created by the import start empty
 *  F. crash / failure while a declared replacement is in flight
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyItImportToLedger } from '../../src/import/applyImportToLedger.ts';
import type { ParsedItClient } from '../../src/import/itMappedParse.ts';
import { nodeFsOps, type FsOps } from '../../src/customFields/atomicJsonFile.ts';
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
  writeLedgerFile,
} from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const IT = (id: string) => ({ entityType: 'it_client' as const, parentKey: id });
const FIL = (id: string, label = '2024-25') => ({ entityType: 'it_filing' as const, parentKey: id, periodLabel: label });
const T1 = '2025-03-01T00:00:00.000Z';

function itClient(id: string, pan: string, createdAt = T0, filings: Record<string, unknown> = { '2024-25': filing('2024-25') }) {
  return { ...client(id, createdAt, filings), pan, referenceNumber: '', remark: '', updatedAt: createdAt };
}

async function seed(clients = [itClient('c1', 'AAAAA1111A'), itClient('c2', 'BBBBB2222B')]) {
  writeLedgerFile(tmp.dir, ledgerOf({ clients }));
  const rt = await makeRuntime(tmp.dir);
  const cd = await rt.service.createDefinition({ entityType: 'it_client', label: 'Client Note', fieldType: 'text' });
  const fd = await rt.service.createDefinition({ entityType: 'it_filing', label: 'Filing Note', fieldType: 'text' });
  for (const c of clients) {
    await rt.service.setRecordValues(IT(c.id), { [cd.id]: `client-${c.id}` }, resolverOf(tmp.dir));
    await rt.service.setRecordValues(FIL(c.id), { [fd.id]: `filing-${c.id}` }, resolverOf(tmp.dir));
  }
  const vals = async (ref: ReturnType<typeof IT> | ReturnType<typeof FIL>) =>
    (await rt.service.getRecordValues(ref, resolverOf(tmp.dir))).map((v) => v.value);
  return { rt, cd, fd, vals };
}

describe('A. ordinary update keeps custom values', () => {
  it('editing the client and its filing amounts never hides values', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l) => {
      const c = l.clients[0] as unknown as { name: string; filings: Record<string, { fees: number }> };
      c.name = 'Edited Name';
      c.filings['2024-25'].fees = 999;
      return l;
    });
    expect(await vals(IT('c1'))).toEqual(['client-c1']);
    expect(await vals(FIL('c1'))).toEqual(['filing-c1']);
  });

  it('rebuilding the record object (spread copy) with the same id/createdAt is still an update', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients[0] = { ...l.clients[0], name: 'Spread Copy' };
      return l;
    });
    expect(await vals(IT('c1'))).toEqual(['client-c1']);
  });
});

describe('B. delete then create in separate mutations', () => {
  it('a re-created record with the SAME id and the SAME createdAt does not inherit values', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients = l.clients.filter((c) => c.id !== 'c1');
      return l;
    });
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients.push(itClient('c1', 'AAAAA1111A', T0) as unknown as (typeof l.clients)[number]);
      return l;
    });
    expect(await vals(IT('c1'))).toEqual([]);
    expect(await vals(FIL('c1'))).toEqual([]);
    expect(await vals(IT('c2'))).toEqual(['client-c2']);
  });
});

describe('C. delete + create inside ONE mutation', () => {
  it('different createdAt ⇒ treated as a replacement', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients = l.clients.filter((c) => c.id !== 'c1');
      l.clients.push(itClient('c1', 'AAAAA1111A', T1) as unknown as (typeof l.clients)[number]);
      return l;
    });
    expect(await vals(IT('c1'))).toEqual([]);
    expect(await vals(FIL('c1'))).toEqual([]);
  });
});

describe('D. same id AND same createdAt inside ONE mutation', () => {
  it('UNDECLARED: indistinguishable from an edit (documented, values kept)', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients = l.clients.filter((c) => c.id !== 'c1');
      l.clients.push({ ...itClient('c1', 'AAAAA1111A', T0), name: 'Maybe a replacement' } as unknown as (typeof l.clients)[number]);
      return l;
    });
    expect(await vals(IT('c1'))).toEqual(['client-c1']);
  });

  it('DECLARED with ctx.replaced(): the replacement hides the client values AND every filing under it', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l, ctx) => {
      l.clients = l.clients.filter((c) => c.id !== 'c1');
      l.clients.push({ ...itClient('c1', 'AAAAA1111A', T0), name: 'Real replacement' } as unknown as (typeof l.clients)[number]);
      ctx.replaced({ entityType: 'it_client', parentKey: 'c1' });
      return l;
    });
    expect(await vals(IT('c1'))).toEqual([]);
    expect(await vals(FIL('c1'))).toEqual([]);
    // an unrelated record is untouched
    expect(await vals(IT('c2'))).toEqual(['client-c2']);
    expect(await vals(FIL('c2'))).toEqual(['filing-c2']);
    // the journal is clean and the new instance can hold new values
    expect(await rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
    const defs = await rt.service.listDefinitions({ entityType: 'it_client' });
    await rt.service.setRecordValues(IT('c1'), { [defs[0].id]: 'fresh' }, resolverOf(tmp.dir));
    expect(await vals(IT('c1'))).toEqual(['fresh']);
  });

  it('DECLARED replacement of ONE filing hides only that filing', async () => {
    const { rt, vals } = await seed([
      itClient('c1', 'AAAAA1111A', T0, { '2023-24': filing('2023-24'), '2024-25': filing('2024-25') }),
    ]);
    const fd = (await rt.service.listDefinitions({ entityType: 'it_filing' }))[0];
    await rt.service.setRecordValues(FIL('c1', '2023-24'), { [fd.id]: 'old-year' }, resolverOf(tmp.dir));
    await mutateJson(rt, tmp.dir, (l, ctx) => {
      const c = l.clients[0] as unknown as { filings: Record<string, unknown> };
      c.filings['2024-25'] = filing('2024-25', { fees: 5 });
      ctx.replaced({ entityType: 'it_filing', parentKey: 'c1', periodLabel: '2024-25' });
      return l;
    });
    expect(await vals(FIL('c1', '2024-25'))).toEqual([]);
    expect(await vals(FIL('c1', '2023-24'))).toEqual(['old-year']);
    expect(await vals(IT('c1'))).toEqual(['client-c1']);
  });

  it('declaring a record that does not exist (or has no values) is harmless', async () => {
    const { rt, vals } = await seed();
    await mutateJson(rt, tmp.dir, (l, ctx) => {
      ctx.replaced({ entityType: 'it_client', parentKey: 'ghost' });
      ctx.replaced({ entityType: 'gst_company', parentKey: 'c1' });
      return l;
    });
    expect(await vals(IT('c1'))).toEqual(['client-c1']);
  });
});

describe('E. replace-mode import (real import code)', () => {
  const incoming = (pan: string, name: string) =>
    ({
      pan,
      name,
      phone: '',
      referenceNumber: '',
      remark: '',
      filings: { '2024-25': { fees: 100, received: 0, blankFields: [] } },
    }) as unknown as ParsedItClient;

  it('removes absent clients, keeps merged ones (values intact), new ones start empty', async () => {
    const { rt, vals } = await seed([
      itClient('c1', 'AAAAA1111A'),
      itClient('c2', 'BBBBB2222B'),
    ]);
    let n = 0;
    await mutateJson(rt, tmp.dir, (l) => {
      // file has A (existing) and C (new); B is absent ⇒ removed by replace mode
      applyItImportToLedger(l, [incoming('AAAAA1111A', 'A'), incoming('CCCCC3333C', 'C')], { mode: 'replace', onConflict: 'update' }, {
        now: T1,
        newId: () => `new-${++n}`,
      });
      return l;
    });
    const after = readLedgerFile(tmp.dir);
    expect(after.clients.map((c) => c.id).sort()).toEqual(['c1', 'new-1']);
    expect(await vals(IT('c1'))).toEqual(['client-c1']); // merged client keeps values
    expect(await vals(FIL('c1'))).toEqual(['filing-c1']);
    expect(await vals(IT('new-1'))).toEqual([]); // created by the import ⇒ starts empty
    // the removed client's values are hidden and stay hidden if the id is reused later
    await mutateJson(rt, tmp.dir, (l) => {
      l.clients.push(itClient('c2', 'BBBBB2222B', T0) as unknown as (typeof l.clients)[number]);
      return l;
    });
    expect(await vals(IT('c2'))).toEqual([]);
    expect(await vals(FIL('c2'))).toEqual([]);
  });
});

describe('F. failure or crash while a declared replacement is in flight', () => {
  it('a failed ledger write rolls the hide back: values are visible again', async () => {
    const { rt, vals } = await seed();
    await expect(
      mutateJson(
        rt,
        tmp.dir,
        (l, ctx) => {
          l.clients[0] = { ...l.clients[0], name: 'x' };
          ctx.replaced({ entityType: 'it_client', parentKey: 'c1' });
          return l;
        },
        { failWrite: true }
      )
    ).rejects.toThrow(/simulated/);
    expect(await vals(IT('c1'))).toEqual(['client-c1']);
    expect(await vals(FIL('c1'))).toEqual(['filing-c1']);
    expect(await rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
  });

  it('a crash BEFORE the ledger write is rolled back on restart; AFTER it, confirmed (idempotent)', async () => {
    let failRenames = false;
    const flaky: FsOps = {
      ...nodeFsOps,
      renameSync: (a, b) => {
        if (failRenames) throw Object.assign(new Error('disk gone'), { code: 'EIO' });
        nodeFsOps.renameSync(a, b);
      },
    };
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [itClient('c1', 'AAAAA1111A'), itClient('c2', 'BBBBB2222B')] }));
    const rt1 = await makeRuntime(tmp.dir, { ops: flaky });
    const cd = await rt1.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    await rt1.service.setRecordValues(IT('c1'), { [cd.id]: 'keep-me' }, resolverOf(tmp.dir));
    await rt1.service.setRecordValues(IT('c2'), { [cd.id]: 'other' }, resolverOf(tmp.dir));

    // crash before the ledger write: journal written, then every further write fails
    await expect(
      mutateJson(
        rt1,
        tmp.dir,
        (l, ctx) => {
          l.clients[0] = { ...l.clients[0], name: 'replaced' };
          ctx.replaced({ entityType: 'it_client', parentKey: 'c1' });
          return l;
        },
        {
          afterBegin: () => {
            failRenames = true;
          },
          failWrite: true,
        }
      )
    ).rejects.toThrow();
    failRenames = false;

    // "restart": a fresh runtime over the same files recovers from the journal
    const rt2 = await makeRuntime(tmp.dir);
    expect((await rt2.service.getRecordValues(IT('c1'), resolverOf(tmp.dir))).map((v) => v.value)).toEqual(['keep-me']);
    expect(await rt2.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
    expect(rt2.status().state).toBe('ready');

    // crash AFTER the ledger write: ledger changed, confirm never ran
    let failAfter = false;
    const flaky2: FsOps = {
      ...nodeFsOps,
      renameSync: (a, b) => {
        if (failAfter) throw Object.assign(new Error('disk gone'), { code: 'EIO' });
        nodeFsOps.renameSync(a, b);
      },
    };
    const rt3 = await makeRuntime(tmp.dir, { ops: flaky2 });
    await mutateJson(
      rt3,
      tmp.dir,
      (l, ctx) => {
        l.clients[0] = { ...l.clients[0], name: 'replaced again' };
        ctx.replaced({ entityType: 'it_client', parentKey: 'c1' });
        return l;
      },
      {
        afterWrite: () => {
          failAfter = true; // the confirm write (after the ledger write) will fail
        },
      }
    );
    failAfter = false;
    const rt4 = await makeRuntime(tmp.dir); // restart #1 confirms
    expect(await rt4.service.getRecordValues(IT('c1'), resolverOf(tmp.dir))).toEqual([]);
    expect((await rt4.service.getRecordValues(IT('c2'), resolverOf(tmp.dir))).map((v) => v.value)).toEqual(['other']);
    const rt5 = await makeRuntime(tmp.dir); // restart #2 changes nothing
    expect(await rt5.service.getRecordValues(IT('c1'), resolverOf(tmp.dir))).toEqual([]);
    expect(await rt5.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
  });
});
