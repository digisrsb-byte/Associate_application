/**
 * Backup ↔ ledger-mutation concurrency (JSON backend, synthetic data, temp storage).
 *
 * Contract under test: a paired backup (encrypted ledger + encrypted custom-fields
 * companion) is ALWAYS one consistent logical state — wholly before or wholly after
 * a removal / replace-mode import / custom-value update — never a mismatched pair.
 *
 * Mutations are paused deterministically at the two dangerous points of the
 * protocol (journal written + ledger not yet written; ledger written + custom
 * store not yet finalised) with gated promises; no timing assumptions.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptLedgerBackup } from '../../backupCrypto.ts';
import { applyItImportToLedger } from '../../src/import/applyImportToLedger.ts';
import { buildCustomImportDraft } from '../../src/import/customColumnImport.ts';
import { CompanionError, COMPANION_FORMAT, companionNameFor, readVerifiedCompanion } from '../../src/customFields/backupPair.ts';
import { createPairedLedgerBackup } from '../../src/customFields/ledgerBackup.ts';
import { nodeFsOps, type FsOps } from '../../src/customFields/atomicJsonFile.ts';
import { validateCustomFieldsFileText } from '../../src/customFields/jsonStore.ts';
import { performPairedRestore } from '../../src/customFields/restoreJournal.ts';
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

const KEY = crypto.randomBytes(32);
const IT = (id: string) => ({ entityType: 'it_client' as const, parentKey: id });
const PAN_C = 'CCCCC3333C';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
/** Lets queued microtasks / timers run so "has it started?" checks are meaningful. */
const settle = () => new Promise<void>((r) => setTimeout(r, 25));

function itClient(id: string, pan: string) {
  return { ...client(id, T0, { '2024-25': filing('2024-25') }), pan, referenceNumber: '', remark: '', updatedAt: T0 };
}

async function seed() {
  writeLedgerFile(tmp.dir, ledgerOf({ clients: [itClient('c1', 'AAAAA1111A')] }));
  const rt = await makeRuntime(tmp.dir);
  const region = await rt.service.createDefinition({ entityType: 'it_client', label: 'Region', fieldType: 'text' });
  await rt.service.setRecordValues(IT('c1'), { [region.id]: 'North' }, resolverOf(tmp.dir));
  return { rt, region };
}

const backupDir = () => path.join(tmp.dir, 'backups');
function takeBackup(label: string, hooks: { afterLedgerRead?: () => void } = {}) {
  return createPairedLedgerBackup({
    backupDir: backupDir(),
    ledgerPath: path.join(tmp.dir, 'ledger.json'),
    storeFilePath: path.join(tmp.dir, 'custom-fields.json'),
    key: KEY,
    label,
    ledgerFallbackText: () => '{}',
    ...hooks,
  });
}
/** Production usage: the backup is taken while holding the ledger lock. */
const lockedBackup = (rt: CustomFieldsRuntime, label: string, started?: () => void) =>
  rt.ledgerLock.run(() => {
    started?.();
    return takeBackup(label);
  });

function readPair(file: string) {
  const ledgerText = decryptLedgerBackup(fs.readFileSync(path.join(backupDir(), file)), KEY);
  const env = readVerifiedCompanion(backupDir(), file, ledgerText, KEY, (p) => (fs.existsSync(p) ? fs.readFileSync(p) : null));
  return { ledgerText, env, store: env.storeText ? JSON.parse(env.storeText) : null };
}

/** Restores a pair into a fresh data dir (the real restore routine) and starts a runtime on it ("restart"). */
async function restoreAndStart(file: string) {
  const { ledgerText, env } = readPair(file);
  const dir2 = makeTempDir('cf-restore-');
  try {
    await performPairedRestore({
      paths: {
        ledgerPath: path.join(dir2.dir, 'ledger.json'),
        storePath: path.join(dir2.dir, 'custom-fields.json'),
        journalPath: path.join(dir2.dir, 'restore-journal.json'),
      },
      ledgerText,
      storeText: env.storeText,
      validateLedger: (t) => JSON.parse(t),
      validateStore: (t) => validateCustomFieldsFileText(t),
    });
    const rt2 = await makeRuntime(dir2.dir);
    const journal = await rt2.storage.withTx((tx) => tx.listJournal(), { readOnly: true });
    const ledger = readLedgerFile(dir2.dir);
    const values = async (id: string) =>
      Object.fromEntries((await rt2.service.getRecordValues(IT(id), resolverOf(dir2.dir))).map((v) => [v.fieldKey, v.value]));
    const out = {
      state: rt2.status().state,
      journal,
      clientIds: ledger.clients.map((c) => c.id).sort(),
      values: Object.fromEntries(await Promise.all(ledger.clients.map(async (c) => [c.id, await values(c.id)] as const))),
    };
    return out;
  } finally {
    dir2.cleanup();
  }
}

const BEFORE = { clientIds: ['c1'], values: { c1: { region: 'North' } } };

describe('backup + record removal', () => {
  const removeC1 = (l: ReturnType<typeof readLedgerFile>) => {
    l.clients = [];
    return l;
  };

  it('paused after the journal is written: the backup waits and captures the AFTER state', async () => {
    const { rt } = await seed();
    const gate = deferred();
    const paused = deferred();
    const removal = mutateJsonFull(rt, tmp.dir, removeC1, {
      afterBegin: async () => {
        paused.resolve();
        await gate.promise;
      },
    });
    await paused.promise;
    let started = false;
    const backup = lockedBackup(rt, 'during', () => {
      started = true;
    });
    await settle();
    expect(started).toBe(false); // serialised behind the removal
    expect(fs.existsSync(backupDir())).toBe(false);
    gate.resolve();
    await removal;
    const { backupFile } = await backup;
    const pair = readPair(backupFile);
    expect(JSON.parse(pair.ledgerText).clients).toEqual([]); // ledger: after
    expect(pair.store.removalJournal).toEqual([]); // companion: no half-done protocol
    const restored = await restoreAndStart(backupFile);
    expect(restored).toMatchObject({ state: 'ready', clientIds: [], journal: [] });
  });

  it('paused after the ledger write but before the custom store is finalised: same guarantee', async () => {
    const { rt } = await seed();
    const gate = deferred();
    const paused = deferred();
    const removal = mutateJsonFull(rt, tmp.dir, removeC1, {
      afterWrite: async () => {
        paused.resolve();
        await gate.promise;
      },
    });
    await paused.promise;
    const backup = lockedBackup(rt, 'during2');
    await settle();
    expect(fs.existsSync(backupDir())).toBe(false);
    gate.resolve();
    await removal;
    const pair = readPair((await backup).backupFile);
    expect(JSON.parse(pair.ledgerText).clients).toEqual([]);
    expect(pair.store.removalJournal).toEqual([]);
    expect(await restoreAndStart((await backup).backupFile)).toMatchObject({ state: 'ready', clientIds: [], journal: [] });
  });

  it('queued BEFORE the removal: the backup is wholly the BEFORE state (values included)', async () => {
    const { rt } = await seed();
    const gate = deferred();
    const holder = rt.ledgerLock.run(() => gate.promise); // something else holds the lock
    const backup = lockedBackup(rt, 'first');
    const removal = mutateJsonFull(rt, tmp.dir, removeC1);
    gate.resolve();
    await holder;
    const { backupFile } = await backup;
    await removal;
    const pair = readPair(backupFile);
    expect(JSON.parse(pair.ledgerText).clients.map((c: { id: string }) => c.id)).toEqual(['c1']);
    expect(pair.store.removalJournal).toEqual([]);
    expect(await restoreAndStart(backupFile)).toMatchObject({ state: 'ready', ...BEFORE, journal: [] });
  });

  it('backup taken INSIDE the mutator (production pre-mutation backup) is the BEFORE state', async () => {
    const { rt } = await seed();
    let backupFile = '';
    await mutateJsonFull(rt, tmp.dir, (l) => {
      backupFile = takeBackup('pre-mutation').backupFile;
      return removeC1(l);
    });
    expect(await restoreAndStart(backupFile)).toMatchObject({ state: 'ready', ...BEFORE, journal: [] });
    // and the live system moved on
    expect(readLedgerFile(tmp.dir).clients).toEqual([]);
  });

  it('NEGATIVE CONTROL: an UNLOCKED backup mid-protocol is "in doubt", but restore + recovery still lands on a consistent state', async () => {
    const { rt } = await seed();
    const gate = deferred();
    const paused = deferred();
    const removal = mutateJsonFull(rt, tmp.dir, removeC1, {
      afterBegin: async () => {
        paused.resolve();
        await gate.promise;
      },
    });
    await paused.promise;
    const { backupFile } = takeBackup('unlocked'); // bypasses the lock on purpose
    const pair = readPair(backupFile);
    expect(JSON.parse(pair.ledgerText).clients).toHaveLength(1); // ledger: before…
    expect((pair.store.removalJournal).length).toBe(1); // …companion: protocol in flight (the mismatch the lock prevents)
    gate.resolve();
    await removal;
    // restoring that pair is NOT silently inconsistent: the journal resolves by ledger hash → rollback → values visible
    expect(await restoreAndStart(backupFile)).toMatchObject({ state: 'ready', ...BEFORE, journal: [] });
  });
});

describe('backup + replace-mode import', () => {
  async function replaceImport(rt: CustomFieldsRuntime, region: { id: string }, hooks: Parameters<typeof mutateJsonFull>[3]) {
    const built = buildCustomImportDraft({
      domain: 'it',
      decisions: [{ heading: 'Region', action: 'existing', definitionId: region.id }],
      unknownHeadings: ['Region'],
      mappedHeadings: [],
      definitions: await rt.service.listDefinitions({ includeArchived: true }),
      rows: [{ row: 2, parent: PAN_C, period: '2024-25', cells: { Region: 'South' } }],
      isValidRecord: () => true,
    });
    if (!built.ok) throw new Error(built.errors.join(' '));
    return mutateJsonFull(
      rt,
      tmp.dir,
      (l) => {
        applyItImportToLedger(
          l,
          [
            {
              pan: PAN_C,
              name: 'C',
              phone: '',
              referenceNumber: '',
              remark: '',
              filings: { '2024-25': { fees: 1, received: 0, blankFields: [] } },
            } as never,
          ],
          { mode: 'replace', onConflict: 'update' },
          { now: '2025-03-01T00:00:00.000Z', newId: () => 'c-new' }
        );
        return l;
      },
      hooks,
      { draft: built.draft, keptFilings: [] }
    );
  }

  it.each([
    ['afterBegin', 'journal written, ledger not yet'],
    ['afterWrite', 'ledger written, custom values not yet'],
  ] as const)('paused at %s (%s): backup is wholly AFTER (ledger + values), never mixed', async (point, _where) => {
    const { rt, region } = await seed();
    const gate = deferred();
    const paused = deferred();
    const imp = replaceImport(rt, region, {
      [point]: async () => {
        paused.resolve();
        await gate.promise;
      },
    });
    await paused.promise;
    const backup = lockedBackup(rt, 'imp');
    await settle();
    expect(fs.existsSync(backupDir())).toBe(false);
    gate.resolve();
    expect((await imp).custom?.applied).toBe(true);
    const { backupFile } = await backup;
    const pair = readPair(backupFile);
    expect(JSON.parse(pair.ledgerText).clients.map((c: { id: string }) => c.id)).toEqual(['c-new']);
    expect(pair.store.removalJournal).toEqual([]);
    expect(await restoreAndStart(backupFile)).toMatchObject({
      state: 'ready',
      clientIds: ['c-new'],
      values: { 'c-new': { region: 'South' } },
      journal: [],
    });
  });

  it('backup queued before the import is wholly BEFORE (old client + its values, no imported value)', async () => {
    const { rt, region } = await seed();
    const gate = deferred();
    const holder = rt.ledgerLock.run(() => gate.promise);
    const backup = lockedBackup(rt, 'pre-imp');
    const imp = replaceImport(rt, region, {});
    gate.resolve();
    await holder;
    const { backupFile } = await backup;
    await imp;
    expect(await restoreAndStart(backupFile)).toMatchObject({ state: 'ready', ...BEFORE, journal: [] });
  });
});

describe('backup + custom-field value update', () => {
  it('a multi-step value update is never captured half-way', async () => {
    const { rt, region } = await seed();
    const note = await rt.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    const gate = deferred();
    const midway = deferred();
    const update = rt.ledgerLock.run(async () => {
      await rt.service.setRecordValues(IT('c1'), { [region.id]: 'East' }, resolverOf(tmp.dir));
      midway.resolve();
      await gate.promise; // paused between the two writes
      await rt.service.setRecordValues(IT('c1'), { [note.id]: 'second' }, resolverOf(tmp.dir));
    });
    await midway.promise;
    const backup = lockedBackup(rt, 'upd');
    await settle();
    expect(fs.existsSync(backupDir())).toBe(false);
    gate.resolve();
    await update;
    const restored = await restoreAndStart((await backup).backupFile);
    expect(restored).toMatchObject({ state: 'ready', clientIds: ['c1'] });
    expect(restored.values.c1).toEqual({ region: 'East', note: 'second' }); // both writes, or (queued earlier) neither
  });

  it('two overlapping ledger mutations serialise: no lost update', async () => {
    const { rt } = await seed();
    const gate = deferred();
    const paused = deferred();
    const first = mutateJsonFull(
      rt,
      tmp.dir,
      (l) => {
        l.clients = [itClient('c2', 'BBBBB2222B')] as never; // removes c1 -> protected, pausable
        return l;
      },
      {
        afterBegin: async () => {
          paused.resolve();
          await gate.promise;
        },
      }
    );
    await paused.promise;
    let secondRead: string[] | null = null;
    const second = mutateJsonFull(rt, tmp.dir, (l) => {
      secondRead = l.clients.map((c) => c.id); // what the second mutation starts from
      l.clients.push(itClient('c3', 'DDDDD4444D') as never);
      return l;
    });
    await settle();
    expect(secondRead).toBeNull(); // has not even started reading
    gate.resolve();
    await Promise.all([first, second]);
    expect(secondRead).toEqual(['c2']); // started from the first mutation's result
    expect(readLedgerFile(tmp.dir).clients.map((c) => c.id).sort()).toEqual(['c2', 'c3']);
  });
});

describe('companion hash validation + consistent-pair restore', () => {
  it('a quiescent pair restores with its values; a pair from different moments is refused', async () => {
    const { rt, region } = await seed();
    const one = (await lockedBackup(rt, 'one')).backupFile;
    await rt.service.setRecordValues(IT('c1'), { [region.id]: 'West' }, resolverOf(tmp.dir));
    const l = readLedgerFile(tmp.dir);
    (l.clients[0] as unknown as { name: string }).name = 'Renamed';
    writeLedgerFile(tmp.dir, l);
    const two = (await lockedBackup(rt, 'two')).backupFile;

    // each consistent pair restores to its own moment
    expect(await restoreAndStart(one)).toMatchObject({ state: 'ready', values: { c1: { region: 'North' } } });
    expect(await restoreAndStart(two)).toMatchObject({ state: 'ready', values: { c1: { region: 'West' } } });

    // swap companions: companion(two) next to ledger(one) → MISMATCH, nothing restored
    fs.copyFileSync(path.join(backupDir(), companionNameFor(two)), path.join(backupDir(), companionNameFor(one)));
    expect(() => readPair(one)).toThrow(CompanionError);
    try {
      readPair(one);
    } catch (e) {
      expect((e as CompanionError).code).toBe('MISMATCH');
    }
  });

  it('missing, corrupt and foreign companions are detected', async () => {
    const { rt } = await seed();
    const file = (await lockedBackup(rt, 'x')).backupFile;
    const comp = path.join(backupDir(), companionNameFor(file));
    const good = fs.readFileSync(comp);
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as CompanionError).code;
      }
      return 'none';
    };
    expect(readPair(file).env.format).toBe(COMPANION_FORMAT);

    fs.writeFileSync(comp, Buffer.concat([good.subarray(0, good.length - 5), Buffer.from('XXXXX')]));
    expect(code(() => readPair(file))).toBe('INVALID');

    fs.writeFileSync(comp, crypto.randomBytes(64));
    expect(code(() => readPair(file))).toBe('INVALID');

    fs.unlinkSync(comp);
    expect(code(() => readPair(file))).toBe('MISSING');

    // tampered ledger backup text no longer matches the companion's recorded SHA-256
    fs.writeFileSync(comp, good);
    const tampered = JSON.stringify({ ...JSON.parse(readPair(file).ledgerText), extra: 1 });
    expect(code(() => readVerifiedCompanion(backupDir(), file, tampered, KEY, (p) => fs.readFileSync(p)))).toBe('MISMATCH');
  });

  it('backup failure leaves no half-pair: a companion write failure discards the ledger backup', async () => {
    await seed();
    // the companion cannot read its "store" (a directory) -> the whole backup fails closed
    expect(() =>
      createPairedLedgerBackup({
        backupDir: backupDir(),
        ledgerPath: path.join(tmp.dir, 'ledger.json'),
        storeFilePath: tmp.dir,
        key: KEY,
        ledgerFallbackText: () => '{}',
      })
    ).toThrow(/companion could not be written/);
    const names = fs.readdirSync(backupDir());
    expect(names.filter((n) => n.startsWith('ledger-') || n.startsWith('cf-ledger-') || n.startsWith('.tmp-'))).toEqual([]);
  });
});

describe('recovery after interrupted operations (restore of the live pair)', () => {
  it('a removal interrupted after the ledger write: a backup taken BEFORE the restart is in doubt but resolves on restore; the live restart agrees', async () => {
    let failRenames = false;
    const ops: FsOps = {
      ...nodeFsOps,
      renameSync: (a, b) => {
        if (failRenames) throw Object.assign(new Error('disk gone'), { code: 'EIO' });
        nodeFsOps.renameSync(a, b);
      },
    };
    writeLedgerFile(tmp.dir, ledgerOf({ clients: [itClient('c1', 'AAAAA1111A')] }));
    const rt = await makeRuntime(tmp.dir, { ops });
    const region = await rt.service.createDefinition({ entityType: 'it_client', label: 'Region', fieldType: 'text' });
    await rt.service.setRecordValues(IT('c1'), { [region.id]: 'North' }, resolverOf(tmp.dir));
    await mutateJsonFull(
      rt,
      tmp.dir,
      (l) => {
        l.clients = [];
        return l;
      },
      {
        afterWrite: () => {
          failRenames = true; // process "dies" right after the ledger write
        },
      }
    );
    failRenames = false;
    expect((await rt.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).length).toBe(1);
    const { backupFile } = await rt.ledgerLock.run(() => takeBackup('in-doubt'));
    expect(readPair(backupFile).store.removalJournal.length).toBe(1); // the pair carries the pending journal
    expect(await restoreAndStart(backupFile)).toMatchObject({ state: 'ready', clientIds: [], journal: [] });
    const rt2 = await makeRuntime(tmp.dir); // live restart
    expect(rt2.status().state).toBe('ready');
    const clean = (await rt2.ledgerLock.run(() => takeBackup('clean'))).backupFile;
    expect(readPair(clean).store.removalJournal).toEqual([]);
    expect(await restoreAndStart(clean)).toMatchObject({ state: 'ready', clientIds: [], journal: [] });
  });
});
