/**
 * Ledger + custom-value import consistency (JSON backend, synthetic data, temp storage).
 *
 * The production protocol under test (`mutateJsonLedger`):
 *   1. durable journal entry (import intent + removal bump) in ONE atomic store write
 *   2. ledger write
 *   3. ONE atomic store write: apply custom values + delete the journal entry
 * Anything that goes wrong in between is resolved from the journal after a restart:
 * ledger unchanged ⇒ intent discarded; ledger committed ⇒ values rolled forward.
 */
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyItImportToLedger } from '../../src/import/applyImportToLedger.ts';
import type { ParsedItClient } from '../../src/import/itMappedParse.ts';
import { buildCustomImportDraft, type ColumnDecision, type CustomImportDraft } from '../../src/import/customColumnImport.ts';
import { nodeFsOps, type FsOps } from '../../src/customFields/atomicJsonFile.ts';
import type { CustomFieldsRuntime } from '../../src/customFields/index.ts';
import {
  T0,
  client,
  filing,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  mutateJsonFull,
  readLedgerFile,
  resolverOf,
  writeLedgerFile,
} from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const T1 = '2025-03-01T00:00:00.000Z';
const PAN_A = 'AAAAA1111A';
const PAN_C = 'CCCCC3333C';
const IT = (id: string) => ({ entityType: 'it_client' as const, parentKey: id });

function itClient(id: string, pan: string) {
  return {
    ...client(id, T0, { '2024-25': filing('2024-25') }),
    pan,
    referenceNumber: '',
    remark: '',
    updatedAt: T0,
  };
}

const incoming = (pan: string, name: string) =>
  ({
    pan,
    name,
    phone: '',
    referenceNumber: '',
    remark: '',
    filings: { '2024-25': { fees: 100, received: 0, blankFields: [] } },
  }) as unknown as ParsedItClient;

/** Switchable disk faults for the custom-fields store only (the ledger is written directly). */
function flakyOps() {
  const state = { failRenames: 0 as number | 'always' };
  const ops: FsOps = {
    ...nodeFsOps,
    renameSync: (a, b) => {
      if (state.failRenames === 'always') throw Object.assign(new Error('disk gone'), { code: 'EIO' });
      if (state.failRenames > 0) {
        state.failRenames--;
        throw Object.assign(new Error('disk hiccup'), { code: 'EIO' });
      }
      nodeFsOps.renameSync(a, b);
    },
  };
  return { ops, state };
}

async function seed(opts: { ops?: FsOps } = {}) {
  writeLedgerFile(tmp.dir, ledgerOf({ clients: [itClient('c1', PAN_A)] }));
  const rt = await makeRuntime(tmp.dir, opts.ops ? { ops: opts.ops } : {});
  const region = await rt.service.createDefinition({ entityType: 'it_client', label: 'Region', fieldType: 'text' });
  await rt.service.setRecordValues(IT('c1'), { [region.id]: 'North' }, resolverOf(tmp.dir));
  return { rt, region };
}

async function buildDraft(rt: CustomFieldsRuntime, regionId: string, priorityDecision?: ColumnDecision): Promise<CustomImportDraft> {
  const res = buildCustomImportDraft({
    domain: 'it',
    decisions: [
      { heading: 'Region', action: 'existing', definitionId: regionId },
      priorityDecision ?? { heading: 'Priority', action: 'new', label: 'Priority', fieldType: 'text', scope: 'parent' },
    ],
    unknownHeadings: ['Region', 'Priority'],
    mappedHeadings: [],
    definitions: await rt.service.listDefinitions({ includeArchived: true }),
    rows: [
      // existing client: blank Region must NOT erase "North"; Priority is new
      { row: 2, parent: PAN_A, period: '2024-25', cells: { Region: '', Priority: 'High' } },
      // client created by the import
      { row: 3, parent: PAN_C, period: '2024-25', cells: { Region: 'South', Priority: 'Low' } },
    ],
    isValidRecord: () => true,
  });
  if (!res.ok) throw new Error(res.errors.join(' '));
  return res.draft;
}

function runImport(
  rt: CustomFieldsRuntime,
  draft: CustomImportDraft,
  hooks: Parameters<typeof mutateJsonFull>[3] = {}
) {
  return mutateJsonFull(
    rt,
    tmp.dir,
    (l) => {
      applyItImportToLedger(l, [incoming(PAN_A, 'A'), incoming(PAN_C, 'C')], { mode: 'merge', onConflict: 'update' }, {
        now: T1,
        newId: () => 'c-new',
      });
      return l;
    },
    hooks,
    { draft, keptFilings: new Set<string>() }
  );
}

const journalOf = (rt: CustomFieldsRuntime) => rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true });
const labels = async (rt: CustomFieldsRuntime) =>
  (await rt.service.listDefinitions({ entityType: 'it_client', includeArchived: true })).map((d) => d.label).sort();
const valuesOf = async (rt: CustomFieldsRuntime, id: string) =>
  Object.fromEntries(
    (await rt.service.getRecordValues(IT(id), resolverOf(tmp.dir))).map((v) => [v.fieldKey, v.value])
  );

describe('success path', () => {
  it('commits the ledger and the custom values together and leaves no journal', async () => {
    const { rt, region } = await seed();
    const res = await runImport(rt, await buildDraft(rt, region.id));
    expect(res.custom?.applied).toBe(true);
    expect(readLedgerFile(tmp.dir).clients.map((c) => c.id).sort()).toEqual(['c-new', 'c1']);
    expect(await journalOf(rt)).toEqual([]);
    expect(await valuesOf(rt, 'c1')).toEqual({ region: 'North', priority: 'High' }); // blank kept North
    expect(await valuesOf(rt, 'c-new')).toEqual({ region: 'South', priority: 'Low' });
  });
});

describe('1. failure BEFORE the ledger commit', () => {
  it('changes nothing: ledger, definitions, values and journal are as before', async () => {
    const { rt, region } = await seed();
    const ledgerBefore = fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf-8');
    const draft = await buildDraft(rt, region.id);
    await expect(runImport(rt, draft, { failWrite: true })).rejects.toThrow(/simulated/);
    expect(fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf-8')).toBe(ledgerBefore);
    expect(await labels(rt)).toEqual(['Region']); // no "Priority" was created
    expect(await valuesOf(rt, 'c1')).toEqual({ region: 'North' });
    expect(await journalOf(rt)).toEqual([]);
  });

  it('a failure while writing the journal stops before the ledger is touched', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const ledgerBefore = fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf-8');
    const draft = await buildDraft(rt, region.id);
    state.failRenames = 'always';
    await expect(runImport(rt, draft)).rejects.toThrow();
    state.failRenames = 0;
    expect(fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf-8')).toBe(ledgerBefore);
    expect(await journalOf(rt)).toEqual([]);
    expect(await labels(rt)).toEqual(['Region']);
  });
});

describe('2. failure AFTER the ledger commit, BEFORE the custom commit', () => {
  it('reports the real state, keeps existing values, and queues the values for recovery', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    const res = await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 1; // the apply transaction cannot be written once
      },
    });
    expect(res.custom).toMatchObject({ applied: false, state: 'pending-recovery' });
    // ledger IS imported
    expect(readLedgerFile(tmp.dir).clients.map((c) => c.id).sort()).toEqual(['c-new', 'c1']);
    // …but nothing partial landed in the custom store, and old values are intact
    expect(await labels(rt)).toEqual(['Region']);
    expect(await valuesOf(rt, 'c1')).toEqual({ region: 'North' });
    expect(await valuesOf(rt, 'c-new')).toEqual({});
    const journal = await journalOf(rt);
    expect(journal).toHaveLength(1);
    expect(journal[0].pendingImport).toMatchObject({ committed: true, attempts: 1 });
  });

  it('an immediate on-demand recovery applies the values once the fault is gone', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 1;
      },
    });
    const report = await rt.recoverPending();
    expect(report.importsApplied).toBe(1);
    expect(await journalOf(rt)).toEqual([]);
    expect(await valuesOf(rt, 'c-new')).toEqual({ region: 'South', priority: 'Low' });
    expect(await valuesOf(rt, 'c1')).toEqual({ region: 'North', priority: 'High' });
  });
});

describe('3 + 4. process interruption between the two operations, recovery after restart', () => {
  it('crash AFTER the ledger write (store dead, nothing can even be marked): restart rolls the values forward', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 'always'; // apply fails AND the failure cannot be recorded = a crash
      },
    });
    state.failRenames = 0;
    const journal = await journalOf(rt);
    expect(journal[0].pendingImport?.committed).toBeUndefined(); // truly a bare "crash" state
    expect(await valuesOf(rt, 'c-new')).toEqual({});

    const rt2 = await makeRuntime(tmp.dir); // restart
    expect(rt2.status().state).toBe('ready');
    expect(await journalOf(rt2)).toEqual([]);
    expect(await valuesOf(rt2, 'c-new')).toEqual({ region: 'South', priority: 'Low' });
    expect(await valuesOf(rt2, 'c1')).toEqual({ region: 'North', priority: 'High' });
    expect(await labels(rt2)).toEqual(['Priority', 'Region']);
  });

  it('crash BEFORE the ledger write: restart discards the intent — no definitions, no values', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const ledgerBefore = fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf-8');
    const draft = await buildDraft(rt, region.id);
    await expect(
      runImport(rt, draft, {
        afterBegin: () => {
          state.failRenames = 'always'; // the process "dies": rollback cannot be written either
        },
        failWrite: true,
      })
    ).rejects.toThrow();
    state.failRenames = 0;
    expect(await journalOf(rt)).toHaveLength(1); // intent is durable
    expect(fs.readFileSync(path.join(tmp.dir, 'ledger.json'), 'utf-8')).toBe(ledgerBefore);

    const rt2 = await makeRuntime(tmp.dir);
    expect(await journalOf(rt2)).toEqual([]);
    expect(await labels(rt2)).toEqual(['Region']);
    expect(await valuesOf(rt2, 'c1')).toEqual({ region: 'North' });
    expect(rt2.status().state).toBe('ready');
  });

  it('a ledger changed by someone else while an UNMARKED intent is pending fails closed (needs-review, nothing applied)', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 'always';
      },
    });
    state.failRenames = 0;
    // an unrelated edit lands in the ledger before the restart
    const l = readLedgerFile(tmp.dir);
    (l.clients[0] as unknown as { name: string }).name = 'Edited by hand';
    writeLedgerFile(tmp.dir, l);

    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status().state).toBe('degraded');
    expect((await journalOf(rt2))[0].status).toBe('needs-review');
    expect(await labels(rt2)).toEqual(['Region']);
    expect(await valuesOf(rt2, 'c-new')).toEqual({});
  });

  it('a MARKED (known committed) intent still rolls forward after later ledger edits', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 1; // apply fails once, the failure IS recorded (committed:true)
      },
    });
    const l = readLedgerFile(tmp.dir);
    (l.clients[0] as unknown as { name: string }).name = 'Edited later';
    writeLedgerFile(tmp.dir, l);
    const rt2 = await makeRuntime(tmp.dir);
    expect(rt2.status().state).toBe('ready');
    expect(await valuesOf(rt2, 'c-new')).toEqual({ region: 'South', priority: 'Low' });
  });
});

describe('5. repeated recovery is idempotent', () => {
  it('restarting and recovering again changes nothing', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 'always';
      },
    });
    state.failRenames = 0;
    const rt2 = await makeRuntime(tmp.dir);
    const snap1 = JSON.stringify([await valuesOf(rt2, 'c1'), await valuesOf(rt2, 'c-new'), await labels(rt2)]);
    const storeText1 = fs.readFileSync(path.join(tmp.dir, 'custom-fields.json'), 'utf-8');
    const again = await rt2.recoverPending();
    expect(again).toMatchObject({ confirmed: 0, rolledBack: 0, importsApplied: 0, importsDiscarded: 0, importsFailed: 0 });
    const rt3 = await makeRuntime(tmp.dir);
    const rt4 = await makeRuntime(tmp.dir);
    expect(JSON.stringify([await valuesOf(rt4, 'c1'), await valuesOf(rt4, 'c-new'), await labels(rt4)])).toBe(snap1);
    expect(rt3.status().state).toBe('ready');
    expect(fs.readFileSync(path.join(tmp.dir, 'custom-fields.json'), 'utf-8')).toBe(storeText1);
  });

  it('a deterministic apply failure is retried a bounded number of times, then fails closed without partial data', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    const draft = await buildDraft(rt, region.id);
    await runImport(rt, draft, {
      afterWrite: () => {
        state.failRenames = 1;
      },
    });
    // someone creates "Priority" by hand: re-applying the import's "new field Priority" can never succeed
    await rt.service.createDefinition({ entityType: 'it_client', label: 'Priority', fieldType: 'text' });
    for (let i = 0; i < 4; i++) await rt.recoverPending();
    const journal = await journalOf(rt);
    expect(journal).toHaveLength(1);
    expect(journal[0].status).toBe('needs-review');
    expect(rt.status().state).toBe('degraded');
    // nothing partial: no values from the import, existing value intact
    expect(await valuesOf(rt, 'c-new')).toEqual({});
    expect(await valuesOf(rt, 'c1')).toEqual({ region: 'North' });
    // an operator can discard the stuck intent; the ledger stays imported
    expect(await rt.lifecycle.resolveNeedsReview(journal[0].id, 'keep-removed')).toBe(true);
    expect(await journalOf(rt)).toEqual([]);
    expect(readLedgerFile(tmp.dir).clients).toHaveLength(2);
  });
});

describe('6. re-import after recovery', () => {
  it('is idempotent: no duplicate fields, same values; changed cells update, blanks never clear', async () => {
    const { ops, state } = flakyOps();
    const { rt, region } = await seed({ ops });
    await runImport(rt, await buildDraft(rt, region.id), {
      afterWrite: () => {
        state.failRenames = 'always';
      },
    });
    state.failRenames = 0;
    const rt2 = await makeRuntime(tmp.dir); // recovery created the "Priority" field

    // the user re-uploads the same file: "Priority" now exists, so it is mapped to the existing field
    const priority = (await rt2.service.listDefinitions({ entityType: 'it_client' })).find((d) => d.label === 'Priority')!;
    const again = await buildDraft(rt2, region.id, { heading: 'Priority', action: 'existing', definitionId: priority.id });
    const res = await runImport(rt2, again);
    expect(res.custom?.applied).toBe(true);
    expect(await labels(rt2)).toEqual(['Priority', 'Region']);
    expect(await valuesOf(rt2, 'c1')).toEqual({ region: 'North', priority: 'High' });
    expect(await valuesOf(rt2, 'c-new')).toEqual({ region: 'South', priority: 'Low' });
    expect(readLedgerFile(tmp.dir).clients).toHaveLength(2);
    expect(await journalOf(rt2)).toEqual([]);

    // re-importing "new field Priority" is refused up-front (label exists) instead of duplicating it
    const clash = buildCustomImportDraft({
      domain: 'it',
      decisions: [{ heading: 'Priority', action: 'new', label: 'Priority', fieldType: 'text', scope: 'parent' }],
      unknownHeadings: ['Priority'],
      mappedHeadings: [],
      definitions: await rt2.service.listDefinitions({ includeArchived: true }),
      rows: [],
      isValidRecord: () => true,
    });
    expect(clash.ok).toBe(false);
  });
});

describe('7. existing custom values survive every failed operation', () => {
  it('explicit zero / FALSE are real values, blank never clears — also through recovery', async () => {
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [itClient('c1', PAN_A)] }));
    const { ops, state } = flakyOps();
    const rt = await makeRuntime(tmp.dir, { ops });
    const score = await rt.service.createDefinition({ entityType: 'it_client', label: 'Score', fieldType: 'number' });
    const flag = await rt.service.createDefinition({ entityType: 'it_client', label: 'Flag', fieldType: 'checkbox' });
    await rt.service.setRecordValues(IT('c1'), { [score.id]: 7, [flag.id]: true }, resolverOf(tmp.dir));
    const res = buildCustomImportDraft({
      domain: 'it',
      decisions: [
        { heading: 'Score', action: 'existing', definitionId: score.id },
        { heading: 'Flag', action: 'existing', definitionId: flag.id },
      ],
      unknownHeadings: ['Score', 'Flag'],
      mappedHeadings: [],
      definitions: await rt.service.listDefinitions({ includeArchived: true }),
      rows: [{ row: 2, parent: PAN_A, period: '2024-25', cells: { Score: 0, Flag: false } }],
      isValidRecord: () => true,
    });
    if (!res.ok) throw new Error(res.errors.join(' '));
    await mutateJsonFull(
      rt,
      tmp.dir,
      (l) => {
        applyItImportToLedger(l, [incoming(PAN_A, 'A')], { mode: 'merge', onConflict: 'update' }, { now: T1 });
        return l;
      },
      {
        afterWrite: () => {
          state.failRenames = 'always';
        },
      },
      { draft: res.draft, keptFilings: [] }
    );
    state.failRenames = 0;
    // before recovery: the old values are still exactly as saved
    expect(await valuesOf(rt, 'c1')).toEqual({ score: 7, flag: true });
    const rt2 = await makeRuntime(tmp.dir);
    // explicit 0 and FALSE overwrote 7 / true (they are values, not blanks)
    expect(await valuesOf(rt2, 'c1')).toEqual({ score: 0, flag: false });
  });
});
