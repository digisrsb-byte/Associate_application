import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyGstImportToLedger, applyItImportToLedger } from '../../src/import/applyImportToLedger.ts';
import { diffRemoved, extractLedgerRefs, type RemovedRef } from '../../src/customFields/index.ts';
import { nodeFsOps, type FsOps } from '../../src/customFields/atomicJsonFile.ts';
import { sha256Hex } from '../../src/customFields/removalLifecycle.ts';
import {
  T0,
  client,
  filing,
  gstCompany,
  ledgerOf,
  ledgerText,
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

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

const IT_REF = (id: string) => ({ entityType: 'it_client' as const, parentKey: id });

function itClient(id: string, pan: string, filings: Record<string, unknown> = {}) {
  return { ...client(id, T0, filings), pan, referenceNumber: '', remark: '', updatedAt: T0 };
}
function gstClient(id: string, userId: string, filings: Record<string, unknown> = {}) {
  return { ...gstCompany(id, T0, filings), userId, referenceNumber: '', remark: '', totalReceived: 0, updatedAt: T0 };
}

describe('replace-mode imports use the same safe removal lifecycle', () => {
  it('IT replace import hides values of removed clients only; kept clients and filings keep theirs', async () => {
    writeLedgerFile(
      tmp.dir,
      ledgerOf({
        clients: [
          itClient('c1', 'AAAAA1111A', { '2024-25': filing('2024-25') }),
          itClient('c2', 'BBBBB2222B', { '2024-25': filing('2024-25') }),
        ],
      })
    );
    const rt = await makeRuntime(tmp.dir);
    const cd = await rt.service.createDefinition({ entityType: 'it_client', label: 'C', fieldType: 'text' });
    const fd = await rt.service.createDefinition({ entityType: 'it_filing', label: 'F', fieldType: 'text' });
    for (const id of ['c1', 'c2']) {
      await rt.service.setRecordValues(IT_REF(id), { [cd.id]: `client-${id}` }, resolverOf(tmp.dir));
      await rt.service.setRecordValues(
        { entityType: 'it_filing', parentKey: id, periodLabel: '2024-25' },
        { [fd.id]: `filing-${id}` },
        resolverOf(tmp.dir)
      );
    }
    const original = readLedgerFile(tmp.dir);

    await mutateJson(rt, tmp.dir, (l) => {
      applyItImportToLedger(
        l,
        [{ pan: 'AAAAA1111A', name: 'Updated Name', phone: '', referenceNumber: '', remark: '', filings: { '2024-25': { assessmentYear: '2024-25', filingDate: '', fees: 777, received: 0, balance: 0, paymentType: '', paymentReceiveDate: '' } } } as never,
         { pan: 'CCCCC3333C', name: 'Brand New', phone: '', referenceNumber: '', remark: '', filings: {} } as never],
        { mode: 'replace', onConflict: 'update' },
        { now: '2026-01-01T00:00:00.000Z', newId: () => 'c-new' }
      );
      return l;
    });
    const after = readLedgerFile(tmp.dir);
    expect((after.clients as any[]).map((c) => c.id).sort()).toEqual(['c-new', 'c1']);

    // kept client + its (updated) filing keep their values
    expect((await rt.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir)))[0].value).toBe('client-c1');
    expect(
      (await rt.service.getRecordValues({ entityType: 'it_filing', parentKey: 'c1', periodLabel: '2024-25' }, resolverOf(tmp.dir)))[0].value
    ).toBe('filing-c1');

    // c2 removed → its values are gone even if it comes back identically
    await mutateJson(rt, tmp.dir, () => original);
    expect(await rt.service.getRecordValues(IT_REF('c2'), resolverOf(tmp.dir))).toEqual([]);
    expect(
      await rt.service.getRecordValues({ entityType: 'it_filing', parentKey: 'c2', periodLabel: '2024-25' }, resolverOf(tmp.dir))
    ).toEqual([]);
  });

  it('GST replace import: same behaviour', async () => {
    writeLedgerFile(
      tmp.dir,
      ledgerOf({ gstClients: [gstClient('g1', 'U1', { 'April 2024': { month: 'April 2024' } }), gstClient('g2', 'U2')] })
    );
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'gst_company', label: 'G', fieldType: 'text' });
    for (const id of ['g1', 'g2']) {
      await rt.service.setRecordValues({ entityType: 'gst_company', parentKey: id }, { [d.id]: `v-${id}` }, resolverOf(tmp.dir));
    }
    const original = readLedgerFile(tmp.dir);
    await mutateJson(rt, tmp.dir, (l) => {
      applyGstImportToLedger(
        l,
        [{ userId: 'U1', companyName: 'Synthetic GST g1', phone: '', referenceNumber: '', remark: '', totalReceived: 0, filings: {} } as never],
        { mode: 'replace', onConflict: 'update' },
        { now: '2026-01-01T00:00:00.000Z' }
      );
      return l;
    });
    expect((await rt.service.getRecordValues({ entityType: 'gst_company', parentKey: 'g1' }, resolverOf(tmp.dir)))[0].value).toBe('v-g1');
    await mutateJson(rt, tmp.dir, () => original);
    expect(await rt.service.getRecordValues({ entityType: 'gst_company', parentKey: 'g2' }, resolverOf(tmp.dir))).toEqual([]);
  });

  it('merge-mode imports and no-op saves never touch the journal or values', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [itClient('c1', 'AAAAA1111A')] }));
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'C', fieldType: 'text' });
    await rt.service.setRecordValues(IT_REF('c1'), { [d.id]: 'keep' }, resolverOf(tmp.dir));
    await mutateJson(rt, tmp.dir, (l) => {
      applyItImportToLedger(l, [{ pan: 'DDDDD4444D', name: 'N', phone: '', referenceNumber: '', remark: '', filings: {} } as never], { mode: 'merge', onConflict: 'update' }, { now: '2026-01-01T00:00:00.000Z', newId: () => 'c9' });
      return l;
    });
    expect((await rt.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir)))[0].value).toBe('keep');
    expect(await rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
  });
});

describe('journal recovery by ledger hash', () => {
  async function setup() {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1'), client('c2')] }));
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(IT_REF('c1'), { [d.id]: 'v1' }, resolverOf(tmp.dir));
    const before = readLedgerFile(tmp.dir);
    const after = structuredClone(before);
    after.clients = (after.clients as any[]).filter((c) => c.id !== 'c1');
    const removed: RemovedRef[] = diffRemoved(extractLedgerRefs(before), extractLedgerRefs(after));
    return { rt, d, before, after, removed };
  }

  it('crash after hide, before the ledger write → restart rolls back (values visible)', async () => {
    const { rt, before, after, removed } = await setup();
    const handle = await rt.beginJsonRemoval(removed, sha256Hex(ledgerText(before)), sha256Hex(ledgerText(after)));
    expect(handle?.items).toHaveLength(1);
    expect(await rt.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir))).toEqual([]); // hidden meanwhile

    const rt2 = await makeRuntime(tmp.dir); // "restart": ledger.json still equals `before`
    expect(rt2.status().state).toBe('ready');
    expect((await rt2.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir)))[0].value).toBe('v1');
    expect(await rt2.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
  });

  it('crash after the ledger write, before confirm → restart confirms and purges', async () => {
    const { rt, before, after, removed } = await setup();
    await rt.beginJsonRemoval(removed, sha256Hex(ledgerText(before)), sha256Hex(ledgerText(after)));
    writeLedgerFile(tmp.dir, after);

    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status().state).toBe('ready');
    expect(await rt2.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
    // hidden rows were physically purged from the store file
    expect(fs.readFileSync(path.join(tmp.dir, 'custom-fields.json'), 'utf8')).not.toContain('"v1"');
    // re-adding the same id/createdAt later cannot resurrect the purged value
    writeLedgerFile(tmp.dir, before);
    expect(await rt2.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir))).toEqual([]);
  });

  it('ledger changed by something else, record absent → confirm', async () => {
    const { rt, before, after, removed } = await setup();
    await rt.beginJsonRemoval(removed, sha256Hex(ledgerText(before)), sha256Hex(ledgerText(after)));
    const other = structuredClone(after);
    (other.clients as any[]).push(client('c3'));
    writeLedgerFile(tmp.dir, other);
    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status().state).toBe('ready');
    expect(await rt2.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).toEqual([]);
  });

  it('ambiguous (ledger changed, identical instance present) → needs-review, stays hidden and blocked, resolvable', async () => {
    const { rt, d, before, after, removed } = await setup();
    await rt.beginJsonRemoval(removed, sha256Hex(ledgerText(before)), sha256Hex(ledgerText(after)));
    const other = structuredClone(before);
    (other.clients as any[]).push(client('c3')); // c1 still present & identical, hash differs from both
    writeLedgerFile(tmp.dir, other);

    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status()).toMatchObject({ state: 'degraded', reason: 'removal-needs-review' });
    expect(await rt2.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir))).toEqual([]);
    expect(await code(rt2.service.setRecordValues(IT_REF('c1'), { [d.id]: 'x' }, resolverOf(tmp.dir)))).toBe('RECORD_REMOVAL_PENDING');
    // other records still work in degraded mode
    expect(await code(rt2.service.setRecordValues(IT_REF('c2'), { [d.id]: 'ok' }, resolverOf(tmp.dir)))).toBeUndefined();

    const [entry] = await rt2.storage.withTx((tx) => tx.listJournal(), { readOnly: true });
    expect(entry.status).toBe('needs-review');
    expect(await rt2.lifecycle.resolveNeedsReview(entry.id, 'restore')).toBe(true);
    expect((await rt2.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir)))[0].value).toBe('v1');
  });

  it('rollback failure leaves a rollback-pending entry that restart resolves', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    let failRenames = false;
    const flaky: FsOps = {
      ...nodeFsOps,
      renameSync: (a, b) => {
        if (failRenames) throw Object.assign(new Error('boom'), { code: 'EIO' });
        nodeFsOps.renameSync(a, b);
      },
    };
    const rt = await makeRuntime(tmp.dir, { ops: flaky });
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(IT_REF('c1'), { [d.id]: 'v' }, resolverOf(tmp.dir));
    await expect(
      mutateJson(
        rt,
        tmp.dir,
        (l) => {
          l.clients = [];
          return l;
        },
        {
          afterBegin: () => {
            failRenames = true; // ledger write fails AND the rollback write fails
          },
          failWrite: true,
        }
      )
    ).rejects.toThrow(/simulated/);
    failRenames = false;
    const journal = await rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true });
    expect(journal).toHaveLength(1);
    expect(journal[0].status).toBe('bumped'); // marking rollback-pending also failed
    expect(await rt.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir))).toEqual([]); // still hidden: fail closed

    const rt2 = await makeRuntime(tmp.dir);
    expect((await rt2.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir)))[0].value).toBe('v');
  });

  it('removal is refused (503) while the gate is not ready', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1')] }));
    const rt = await makeRuntime(tmp.dir);
    await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    rt.gate.set('recovering', 'test');
    await expect(
      mutateJson(rt, tmp.dir, (l) => {
        l.clients = [];
        return l;
      })
    ).rejects.toMatchObject({ code: 'CUSTOM_FIELDS_NOT_READY', status: 503 });
    expect((readLedgerFile(tmp.dir).clients as any[]).length).toBe(1); // ledger untouched
    rt.gate.set('unavailable', 'store-corrupt');
    await expect(
      mutateJson(rt, tmp.dir, (l) => {
        l.clients = [];
        return l;
      })
    ).rejects.toMatchObject({ code: 'CUSTOM_FIELDS_UNAVAILABLE' });
    // non-removal saves are never gated
    rt.gate.set('recovering', 'test');
    await mutateJson(rt, tmp.dir, (l) => {
      (l.clients as any[])[0].name = 'renamed';
      return l;
    });
  });
});

describe('reconciliation', () => {
  it('hides orphaned values and purges them on the next run (grace cycle)', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1'), client('c2')] }));
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    await rt.service.setRecordValues(IT_REF('c1'), { [d.id]: 'a' }, resolverOf(tmp.dir));
    await rt.service.setRecordValues(IT_REF('c2'), { [d.id]: 'b' }, resolverOf(tmp.dir));
    // ledger edited outside the lifecycle: c1 vanishes
    const l = readLedgerFile(tmp.dir);
    l.clients = (l.clients as any[]).filter((c) => c.id !== 'c1');
    writeLedgerFile(tmp.dir, l);
    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status().state).toBe('ready');
    // c1 returns identically: its old value must NOT be visible
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [client('c1'), client('c2')] }));
    expect(await rt2.service.getRecordValues(IT_REF('c1'), resolverOf(tmp.dir))).toEqual([]);
    expect((await rt2.service.getRecordValues(IT_REF('c2'), resolverOf(tmp.dir)))[0].value).toBe('b');
  });

  it('mass-hide safeguard: refuses to hide a suspiciously large share and degrades', async () => {
    const clients = Array.from({ length: 30 }, (_, i) => client(`c${i}`));
    writeLedgerFile(tmp.dir, ledgerOf({ clients }));
    const rt = await makeRuntime(tmp.dir);
    const d = await rt.service.createDefinition({ entityType: 'it_client', label: 'N', fieldType: 'text' });
    for (const c of clients) await rt.service.setRecordValues(IT_REF(c.id), { [d.id]: 'v' }, resolverOf(tmp.dir));
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [] })); // e.g. wrong/empty ledger file
    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status()).toMatchObject({ state: 'degraded', reason: 'reconcile-safeguard' });
    // values were NOT hidden/destroyed: restoring the real ledger shows them again
    writeLedgerFile(tmp.dir, ledgerOf({ clients }));
    expect((await rt2.service.getRecordValues(IT_REF('c3'), resolverOf(tmp.dir)))[0].value).toBe('v');
  });
});
