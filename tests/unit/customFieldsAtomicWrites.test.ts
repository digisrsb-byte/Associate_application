import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acquireFileLock,
  atomicWriteText,
  cleanupStaleTemps,
  nodeFsOps,
  type FsOps,
} from '../../src/customFields/atomicJsonFile.ts';
import { JsonCustomFieldStorage } from '../../src/customFields/jsonStore.ts';
import { CustomFieldsService } from '../../src/customFields/service.ts';
import { makeTempDir, silentLogger } from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const target = () => path.join(tmp.dir, 'data.json');
const tmpFiles = () => fs.readdirSync(tmp.dir).filter((f) => f.includes('.tmp-'));

function faulty(method: keyof FsOps, opts: { times?: number; code?: string } = {}): FsOps {
  let n = 0;
  const ops = { ...nodeFsOps } as Record<string, unknown>;
  const real = (nodeFsOps as unknown as Record<string, (...a: unknown[]) => unknown>)[method];
  ops[method] = (...a: unknown[]) => {
    if (n++ < (opts.times ?? Infinity)) throw Object.assign(new Error(`injected ${method}`), { code: opts.code ?? 'EIO' });
    return real(...a);
  };
  return ops as unknown as FsOps;
}

describe('atomicWriteText', () => {
  it('replaces the file and leaves no temp file', async () => {
    fs.writeFileSync(target(), 'old');
    await atomicWriteText(target(), 'new');
    expect(fs.readFileSync(target(), 'utf8')).toBe('new');
    expect(tmpFiles()).toEqual([]);
  });

  for (const step of ['openSync', 'writeSync', 'fsyncSync', 'renameSync'] as const) {
    it(`a failure at ${step} leaves the previous file byte-identical and cleans up`, async () => {
      fs.writeFileSync(target(), 'old-content');
      await expect(atomicWriteText(target(), 'new', { ops: faulty(step), renameRetries: 0 })).rejects.toThrow(/injected/);
      expect(fs.readFileSync(target(), 'utf8')).toBe('old-content');
      expect(tmpFiles()).toEqual([]);
    });
  }

  it('verification mismatch or validator rejection keeps the old file', async () => {
    fs.writeFileSync(target(), 'old');
    const lying: FsOps = { ...nodeFsOps, readFileSync: (p, e) => (p.includes('.tmp-') ? 'corrupted' : nodeFsOps.readFileSync(p, e)) };
    await expect(atomicWriteText(target(), 'new', { ops: lying })).rejects.toThrow(/verification/);
    await expect(
      atomicWriteText(target(), 'new', {
        validate: () => {
          throw new Error('invalid');
        },
      })
    ).rejects.toThrow('invalid');
    expect(fs.readFileSync(target(), 'utf8')).toBe('old');
  });

  it('retries transient EPERM/EBUSY renames (Windows/OneDrive) then succeeds', async () => {
    fs.writeFileSync(target(), 'old');
    await atomicWriteText(target(), 'new', { ops: faulty('renameSync', { times: 2, code: 'EPERM' }), sleepFn: async () => {} });
    expect(fs.readFileSync(target(), 'utf8')).toBe('new');
  });

  it('a crash that skips cleanup leaves a temp file that cleanupStaleTemps removes; target intact', async () => {
    fs.writeFileSync(target(), 'old');
    const noCleanup: FsOps = { ...faulty('renameSync', { code: 'EIO' }), unlinkSync: () => { throw new Error('crashed'); } };
    await expect(atomicWriteText(target(), 'new', { ops: noCleanup, renameRetries: 0 })).rejects.toThrow();
    expect(fs.readFileSync(target(), 'utf8')).toBe('old');
    expect(tmpFiles()).toHaveLength(1);
    expect(cleanupStaleTemps(tmp.dir, 'data.json', 0)).toBe(1);
    expect(tmpFiles()).toEqual([]);
  });
});

describe('cross-process lock', () => {
  const lockPath = () => path.join(tmp.dir, 'x.lock');

  it('is exclusive and releases only its own token', async () => {
    const release = await acquireFileLock(lockPath());
    await expect(acquireFileLock(lockPath(), { timeoutMs: 80, retryMs: 10 })).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    release();
    expect(fs.existsSync(lockPath())).toBe(false);
    const r2 = await acquireFileLock(lockPath());
    // an old release function must not delete someone else's lock
    release();
    expect(fs.existsSync(lockPath())).toBe(true);
    r2();
  });

  it('breaks a stale lock only when its owner process is dead', async () => {
    fs.writeFileSync(lockPath(), JSON.stringify({ pid: 999999, token: 't' }));
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(lockPath(), old, old);
    const broke: unknown[] = [];
    const rel = await acquireFileLock(lockPath(), { staleMs: 1000, isPidAlive: () => false, onStaleBroken: (i) => broke.push(i) });
    expect(broke).toHaveLength(1);
    rel();

    fs.writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, token: 't' }));
    fs.utimesSync(lockPath(), old, old);
    await expect(
      acquireFileLock(lockPath(), { staleMs: 1000, isPidAlive: () => true, timeoutMs: 60, retryMs: 10 })
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    expect(fs.existsSync(lockPath())).toBe(true);
  });
});

describe('JsonCustomFieldStorage atomicity', () => {
  it('a throwing callback persists nothing; a failed write keeps the old file', async () => {
    const storage = new JsonCustomFieldStorage({ dataDir: tmp.dir, logger: silentLogger });
    const svc = new CustomFieldsService({ storage, logger: silentLogger });
    await svc.createDefinition({ entityType: 'it_client', label: 'One', fieldType: 'text' });
    const file = path.join(tmp.dir, 'custom-fields.json');
    const before = fs.readFileSync(file, 'utf8');
    await expect(
      storage.withTx(async (tx) => {
        await tx.savePeriod({ kind: 'gst_month', id: 'per_x', label: 'L', createdAt: '', updatedAt: '' }, true);
        throw new Error('abort');
      })
    ).rejects.toThrow('abort');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);

    const failing = new JsonCustomFieldStorage({ dataDir: tmp.dir, logger: silentLogger, ops: faulty('renameSync', { code: 'EIO' }) });
    await expect(
      new CustomFieldsService({ storage: failing, logger: silentLogger }).createDefinition({ entityType: 'it_client', label: 'Two', fieldType: 'text' })
    ).rejects.toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(fs.existsSync(`${file}.lock`)).toBe(false); // lock released on failure
  });

  it('keeps a .last-good copy and rejects an unsupported schema version', async () => {
    const storage = new JsonCustomFieldStorage({ dataDir: tmp.dir, logger: silentLogger });
    const svc = new CustomFieldsService({ storage, logger: silentLogger });
    await svc.createDefinition({ entityType: 'it_client', label: 'A', fieldType: 'text' });
    await svc.createDefinition({ entityType: 'it_client', label: 'B', fieldType: 'text' });
    const file = path.join(tmp.dir, 'custom-fields.json');
    expect(fs.existsSync(`${file}.last-good`)).toBe(true);
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    doc.schemaVersion = 99;
    fs.writeFileSync(file, JSON.stringify(doc));
    await expect(storage.open()).rejects.toMatchObject({ code: 'CUSTOM_FIELDS_CORRUPT' });
  });

  it('real concurrent writer PROCESSES lose no definition and leave a valid file', async () => {
    const run = (prefix: string) =>
      new Promise<number>((resolve) => {
        const child = spawn(
          process.execPath,
          ['--import', 'tsx', path.resolve('tests/unit/helpers/customFieldsChild.ts'), JSON.stringify({ mode: 'writers', dir: tmp.dir, prefix, count: 5 })],
          { stdio: 'ignore', cwd: path.resolve('.') }
        );
        child.on('exit', (c) => resolve(c ?? -1));
      });
    const codes = await Promise.all([run('P1'), run('P2'), run('P3')]);
    expect(codes).toEqual([0, 0, 0]);
    const storage = new JsonCustomFieldStorage({ dataDir: tmp.dir, logger: silentLogger });
    const defs = await new CustomFieldsService({ storage, logger: silentLogger }).listDefinitions();
    expect(defs).toHaveLength(15);
    expect(new Set(defs.map((d) => d.label)).size).toBe(15);
    expect(fs.existsSync(path.join(tmp.dir, 'custom-fields.json.lock'))).toBe(false);
  }, 60_000);
});
