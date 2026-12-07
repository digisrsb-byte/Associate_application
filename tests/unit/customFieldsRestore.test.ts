import crypto from 'crypto';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encryptLedgerBackup } from '../../backupCrypto.ts';
import {
  COMPANION_PREFIX,
  CompanionError,
  companionNameFor,
  isCompanionName,
  pruneOrphanCompanions,
  readVerifiedCompanion,
  writeCompanionBackup,
} from '../../src/customFields/backupPair.ts';
import { nodeFsOps, type FsOps } from '../../src/customFields/atomicJsonFile.ts';
import { JsonCustomFieldStorage, validateCustomFieldsFileText } from '../../src/customFields/jsonStore.ts';
import {
  asidePath,
  performPairedRestore,
  recoverRestoreJournal,
  stagedPath,
  type CrashPoint,
  type RestorePaths,
} from '../../src/customFields/restoreJournal.ts';
import { CustomFieldsService } from '../../src/customFields/service.ts';
import { makeTempDir, silentLogger } from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const paths = (): RestorePaths => ({
  ledgerPath: path.join(tmp.dir, 'ledger.json'),
  storePath: path.join(tmp.dir, 'custom-fields.json'),
  journalPath: path.join(tmp.dir, 'restore-journal.json'),
});
const read = (p: string) => fs.readFileSync(p, 'utf8');

async function storeTextWith(label: string): Promise<string> {
  const sub = makeTempDir('cf-src-');
  try {
    const svc = new CustomFieldsService({ storage: new JsonCustomFieldStorage({ dataDir: sub.dir, logger: silentLogger }), logger: silentLogger });
    await svc.createDefinition({ entityType: 'it_client', label, fieldType: 'text' });
    return fs.readFileSync(path.join(sub.dir, 'custom-fields.json'), 'utf8');
  } finally {
    sub.cleanup();
  }
}

const OLD_LEDGER = JSON.stringify({ clients: [{ id: 'old' }] }, null, 2);
const NEW_LEDGER = JSON.stringify({ clients: [{ id: 'new' }] }, null, 2);
const validateLedger = (t: string) => {
  if (!Array.isArray(JSON.parse(t).clients)) throw new Error('bad ledger');
};

async function setupOld() {
  const oldStore = await storeTextWith('Old Field');
  fs.writeFileSync(paths().ledgerPath, OLD_LEDGER);
  fs.writeFileSync(paths().storePath, oldStore);
  return { oldStore, newStore: await storeTextWith('New Field') };
}

const input = (ledgerText: string, storeText: string | null) => ({
  paths: paths(),
  ledgerText,
  storeText,
  validateLedger,
  validateStore: (t: string) => validateCustomFieldsFileText(t),
  restoreId: 'testrestore',
});

const leftovers = () => fs.readdirSync(tmp.dir).filter((f) => /restore-new|\.tmp-/.test(f));

describe('paired restore — normal flow', () => {
  it('replaces both files, removes the journal and staged copies', async () => {
    const { newStore } = await setupOld();
    const r = await performPairedRestore(input(NEW_LEDGER, newStore));
    expect(r.storeMovedAside).toBeNull();
    expect(read(paths().ledgerPath)).toBe(NEW_LEDGER);
    expect(read(paths().storePath)).toBe(newStore);
    expect(fs.existsSync(paths().journalPath)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('a backup with no custom data moves the current store aside (never deletes it)', async () => {
    const { oldStore } = await setupOld();
    const r = await performPairedRestore(input(NEW_LEDGER, null));
    expect(r.storeMovedAside).toBe(asidePath(paths().storePath, 'testrestore'));
    expect(fs.existsSync(paths().storePath)).toBe(false);
    expect(read(r.storeMovedAside as string)).toBe(oldStore);
    expect(read(paths().ledgerPath)).toBe(NEW_LEDGER);
  });

  it('invalid ledger or store is rejected before ANY live file is touched', async () => {
    const { oldStore, newStore } = await setupOld();
    await expect(performPairedRestore(input('not json', newStore))).rejects.toThrow();
    await expect(performPairedRestore(input(NEW_LEDGER, '{"schemaVersion":1}'))).rejects.toThrow();
    expect(read(paths().ledgerPath)).toBe(OLD_LEDGER);
    expect(read(paths().storePath)).toBe(oldStore);
    expect(fs.existsSync(paths().journalPath)).toBe(false);
  });

  it('refuses to start while a previous restore awaits recovery', async () => {
    const { newStore } = await setupOld();
    fs.writeFileSync(paths().journalPath, '{}');
    await expect(performPairedRestore(input(NEW_LEDGER, newStore))).rejects.toThrow(/pending recovery/);
  });
});

describe('paired restore — interruption between file replacements', () => {
  it('an I/O failure after the ledger replaced is rolled forward by recovery', async () => {
    const { newStore } = await setupOld();
    let renames = 0;
    const flaky: FsOps = {
      ...nodeFsOps,
      renameSync: (a, b) => {
        // 1,2 = staging temp→staged ; 3 = journal temp→journal ; 4 = ledger ; 5 = store (fail)
        if (++renames === 5) throw Object.assign(new Error('EIO on store replace'), { code: 'EIO' });
        nodeFsOps.renameSync(a, b);
      },
    };
    await expect(performPairedRestore(input(NEW_LEDGER, newStore), { ops: flaky, sleepFn: async () => {} })).rejects.toThrow(/EIO/);
    expect(read(paths().ledgerPath)).toBe(NEW_LEDGER); // new ledger, OLD store: inconsistent window
    expect(fs.existsSync(paths().journalPath)).toBe(true); // …but journalled
    expect(await recoverRestoreJournal(paths())).toEqual({ status: 'completed', restoreId: 'testrestore' });
    expect(read(paths().storePath)).toBe(newStore);
    expect(fs.existsSync(paths().journalPath)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  const POINTS: CrashPoint[] = [
    'after-stage-ledger',
    'after-stage-store',
    'after-journal',
    'after-ledger-replace',
    'after-store-replace',
    'before-journal-delete',
  ];
  for (const point of POINTS) {
    it(`hard process exit at "${point}" → recovery yields a consistent pair`, async () => {
      const { oldStore, newStore } = await setupOld();
      const newLedgerFile = path.join(tmp.dir, '_new-ledger.src');
      const newStoreFile = path.join(tmp.dir, '_new-store.src');
      fs.writeFileSync(newLedgerFile, NEW_LEDGER);
      fs.writeFileSync(newStoreFile, newStore);
      const child = spawnSync(
        process.execPath,
        ['--import', 'tsx', path.resolve('tests/unit/helpers/customFieldsChild.ts'),
          JSON.stringify({ mode: 'restore', dir: tmp.dir, newLedgerFile, newStoreFile, crashAt: point })],
        { cwd: path.resolve('.'), encoding: 'utf8' }
      );
      expect(child.status).toBe(137); // really died mid-restore

      const rec = await recoverRestoreJournal(paths());
      if (point === 'after-stage-ledger' || point === 'after-stage-store') {
        // died before the journal: live files must still be the complete OLD pair
        expect(rec.status).toBe('none');
        expect(read(paths().ledgerPath)).toBe(OLD_LEDGER);
        expect(read(paths().storePath)).toBe(oldStore);
      } else {
        expect(rec.status).toBe('completed');
        expect(read(paths().ledgerPath)).toBe(NEW_LEDGER);
        expect(read(paths().storePath)).toBe(newStore);
        expect(fs.existsSync(paths().journalPath)).toBe(false);
        expect(fs.existsSync(stagedPath(paths().ledgerPath))).toBe(false);
        expect(fs.existsSync(stagedPath(paths().storePath))).toBe(false);
      }
      validateCustomFieldsFileText(read(paths().storePath));
    }, 60_000);
  }

  it('hard exit mid-restore of a backup WITHOUT custom data → store moved aside on recovery', async () => {
    const { oldStore } = await setupOld();
    const newLedgerFile = path.join(tmp.dir, '_new-ledger.src');
    fs.writeFileSync(newLedgerFile, NEW_LEDGER);
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', path.resolve('tests/unit/helpers/customFieldsChild.ts'),
        JSON.stringify({ mode: 'restore', dir: tmp.dir, newLedgerFile, crashAt: 'after-ledger-replace' })],
      { cwd: path.resolve('.'), encoding: 'utf8' }
    );
    expect(child.status).toBe(137);
    expect((await recoverRestoreJournal(paths())).status).toBe('completed');
    expect(read(paths().ledgerPath)).toBe(NEW_LEDGER);
    expect(fs.existsSync(paths().storePath)).toBe(false);
    expect(read(asidePath(paths().storePath, 'testrestore'))).toBe(oldStore);
  }, 60_000);

  it('recovery fails closed (and changes nothing further) when a staged file is missing or corrupt', async () => {
    const { newStore } = await setupOld();
    await expect(
      performPairedRestore(input(NEW_LEDGER, newStore), { crash: (p) => { if (p === 'after-journal') throw new Error('stop'); } })
    ).rejects.toThrow('stop');
    fs.writeFileSync(stagedPath(paths().ledgerPath), 'tampered');
    const rec = await recoverRestoreJournal(paths());
    expect(rec.status).toBe('failed');
    expect(read(paths().ledgerPath)).toBe(OLD_LEDGER); // nothing replaced
    expect(fs.existsSync(paths().journalPath)).toBe(true); // stays for the operator

    fs.writeFileSync(paths().journalPath, 'garbage');
    expect(await recoverRestoreJournal(paths())).toMatchObject({ status: 'failed', reason: 'restore-journal-unreadable' });
  });

  it('recovery is idempotent (second run is a no-op)', async () => {
    const { newStore } = await setupOld();
    await performPairedRestore(input(NEW_LEDGER, newStore));
    expect(await recoverRestoreJournal(paths())).toEqual({ status: 'none' });
  });
});

describe('paired encrypted companion backups', () => {
  const key = crypto.randomBytes(32);
  const LEDGER_A = 'ledger-a-plaintext';
  const readBuf = (dir: string) => (p: string) => (fs.existsSync(p) ? fs.readFileSync(p) : null);

  it('round-trips and is bound to its ledger backup', async () => {
    const store = await storeTextWith('F');
    fs.writeFileSync(path.join(tmp.dir, 'custom-fields.json'), store);
    const name = writeCompanionBackup({ backupDir: tmp.dir, ledgerBackupFile: 'ledger-1.json.enc', ledgerPlaintext: LEDGER_A, storeFilePath: path.join(tmp.dir, 'custom-fields.json'), key });
    expect(name).toBe('cf-ledger-1.json.enc');
    expect(name.startsWith('ledger-')).toBe(false); // never mistaken for a ledger backup
    expect(isCompanionName(name)).toBe(true);
    expect(fs.readFileSync(path.join(tmp.dir, name)).includes(Buffer.from('Field'))).toBe(false); // encrypted at rest
    const env = readVerifiedCompanion(tmp.dir, 'ledger-1.json.enc', LEDGER_A, key, readBuf(tmp.dir));
    expect(env.storeText).toBe(store);
  });

  it('detects missing, swapped, mismatched, tampered and wrong-key companions', async () => {
    const sp = path.join(tmp.dir, 'custom-fields.json');
    fs.writeFileSync(sp, await storeTextWith('F'));
    writeCompanionBackup({ backupDir: tmp.dir, ledgerBackupFile: 'ledger-1.json.enc', ledgerPlaintext: LEDGER_A, storeFilePath: sp, key });
    writeCompanionBackup({ backupDir: tmp.dir, ledgerBackupFile: 'ledger-2.json.enc', ledgerPlaintext: 'ledger-b', storeFilePath: sp, key });
    const code = (fn: () => unknown) => {
      try { fn(); } catch (e) { return (e as CompanionError).code; }
      return undefined;
    };
    expect(code(() => readVerifiedCompanion(tmp.dir, 'ledger-9.json.enc', LEDGER_A, key, readBuf(tmp.dir)))).toBe('MISSING');
    expect(code(() => readVerifiedCompanion(tmp.dir, 'ledger-1.json.enc', 'different plaintext', key, readBuf(tmp.dir)))).toBe('MISMATCH');
    // swap files: companion of backup 2 presented as backup 1's
    fs.copyFileSync(path.join(tmp.dir, 'cf-ledger-2.json.enc'), path.join(tmp.dir, 'cf-ledger-1.json.enc'));
    expect(code(() => readVerifiedCompanion(tmp.dir, 'ledger-1.json.enc', LEDGER_A, key, readBuf(tmp.dir)))).toBe('MISMATCH');
    // tamper
    const p = path.join(tmp.dir, 'cf-ledger-2.json.enc');
    const buf = fs.readFileSync(p);
    buf[buf.length - 3] ^= 0xff;
    fs.writeFileSync(p, buf);
    expect(code(() => readVerifiedCompanion(tmp.dir, 'ledger-2.json.enc', 'ledger-b', key, readBuf(tmp.dir)))).toBe('INVALID');
    expect(code(() => readVerifiedCompanion(tmp.dir, 'ledger-2.json.enc', 'ledger-b', crypto.randomBytes(32), readBuf(tmp.dir)))).toBe('INVALID');
    // wrong format payload
    fs.writeFileSync(p, encryptLedgerBackup(JSON.stringify({ hello: 1 }), key));
    expect(code(() => readVerifiedCompanion(tmp.dir, 'ledger-2.json.enc', 'ledger-b', key, readBuf(tmp.dir)))).toBe('INVALID');
  });

  it('records "no custom data" (null) when the store file does not exist', () => {
    writeCompanionBackup({ backupDir: tmp.dir, ledgerBackupFile: 'ledger-1.json.enc', ledgerPlaintext: LEDGER_A, storeFilePath: path.join(tmp.dir, 'nope.json'), key });
    expect(readVerifiedCompanion(tmp.dir, 'ledger-1.json.enc', LEDGER_A, key, readBuf(tmp.dir)).storeText).toBeNull();
  });

  it('a failure before the rename leaves neither a temp file nor a companion', () => {
    expect(() =>
      writeCompanionBackup({
        backupDir: tmp.dir, ledgerBackupFile: 'ledger-1.json.enc', ledgerPlaintext: LEDGER_A,
        storeFilePath: path.join(tmp.dir, 'x'), key, beforeRename: () => { throw new Error('disk full'); },
      })
    ).toThrow('disk full');
    expect(fs.readdirSync(tmp.dir)).toEqual([]);
  });

  it('retention: companions follow their ledger backup; unrelated files are untouched', () => {
    for (const n of ['ledger-1.json.enc', 'ledger-2.json.enc', 'ledger-3.json.enc']) {
      fs.writeFileSync(path.join(tmp.dir, n), 'x');
      fs.writeFileSync(path.join(tmp.dir, companionNameFor(n)), 'x');
    }
    fs.writeFileSync(path.join(tmp.dir, 'cf-notes.txt'), 'keep me');
    fs.rmSync(path.join(tmp.dir, 'ledger-1.json.enc'));
    expect(pruneOrphanCompanions(tmp.dir, new Set(['ledger-2.json.enc', 'ledger-3.json.enc']))).toBe(1);
    const left = fs.readdirSync(tmp.dir).sort();
    expect(left).toEqual(['cf-ledger-2.json.enc', 'cf-ledger-3.json.enc', 'cf-notes.txt', 'ledger-2.json.enc', 'ledger-3.json.enc']);
    expect(COMPANION_PREFIX).toBe('cf-');
  });
});
