/**
 * Atomic file writes + cross-process lock for the JSON custom-fields store.
 *
 * Guarantees:
 *  - the target file is only ever replaced by a fully written, fsynced and
 *    re-read temp file (same directory rename) — a failure at any step leaves
 *    the previous valid file byte-identical
 *  - writers are mutually exclusive across processes via an exclusive lock file
 *  - all fs access goes through FsOps so tests can inject faults
 */
import crypto from 'crypto';
import fs from 'fs';
import { CustomFieldError } from './types.ts';

export interface FsOps {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: 'utf8'): string;
  openSync(p: string, flags: string): number;
  writeSync(fd: number, data: string): number;
  fsyncSync(fd: number): void;
  closeSync(fd: number): void;
  renameSync(from: string, to: string): void;
  unlinkSync(p: string): void;
  copyFileSync(from: string, to: string): void;
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  readdirSync(p: string): string[];
  statSync(p: string): { mtimeMs: number; size: number };
}

export const nodeFsOps: FsOps = {
  existsSync: (p) => fs.existsSync(p),
  readFileSync: (p, enc) => fs.readFileSync(p, enc),
  openSync: (p, flags) => fs.openSync(p, flags),
  writeSync: (fd, data) => fs.writeSync(fd, data),
  fsyncSync: (fd) => fs.fsyncSync(fd),
  closeSync: (fd) => fs.closeSync(fd),
  renameSync: (a, b) => fs.renameSync(a, b),
  unlinkSync: (p) => fs.unlinkSync(p),
  copyFileSync: (a, b) => fs.copyFileSync(a, b),
  mkdirSync: (p, o) => {
    fs.mkdirSync(p, o);
  },
  readdirSync: (p) => fs.readdirSync(p),
  statSync: (p) => {
    const s = fs.statSync(p);
    return { mtimeMs: s.mtimeMs, size: s.size };
  },
};

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function errCode(e: unknown): string {
  return (e as { code?: string })?.code ?? '';
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM ⇒ process exists but belongs to someone else
    return errCode(e) === 'EPERM';
  }
}

export interface LockOptions {
  ops?: FsOps;
  staleMs?: number;
  timeoutMs?: number;
  retryMs?: number;
  pid?: number;
  isPidAlive?: (pid: number) => boolean;
  now?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  onStaleBroken?: (info: { lockPath: string; pid: number | null }) => void;
}

/** Acquire an exclusive lock file; resolves with a release function. */
export async function acquireFileLock(
  lockPath: string,
  options: LockOptions = {}
): Promise<() => void> {
  const ops = options.ops ?? nodeFsOps;
  const staleMs = options.staleMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const retryMs = options.retryMs ?? 20;
  const pid = options.pid ?? process.pid;
  const alive = options.isPidAlive ?? defaultIsPidAlive;
  const now = options.now ?? Date.now;
  const wait = options.sleepFn ?? sleep;
  const token = crypto.randomBytes(8).toString('hex');
  const started = now();

  for (;;) {
    try {
      const fd = ops.openSync(lockPath, 'wx');
      try {
        ops.writeSync(fd, JSON.stringify({ pid, token, startedAt: new Date(now()).toISOString() }));
      } finally {
        ops.closeSync(fd);
      }
      return () => {
        try {
          const cur = JSON.parse(ops.readFileSync(lockPath, 'utf8')) as { token?: string };
          if (cur.token === token) ops.unlinkSync(lockPath);
        } catch {
          /* lock already gone */
        }
      };
    } catch (e) {
      if (errCode(e) !== 'EEXIST') throw e;
    }

    // Lock held: break only when stale AND the owner process is dead.
    try {
      const st = ops.statSync(lockPath);
      if (now() - st.mtimeMs > staleMs) {
        let ownerPid: number | null = null;
        try {
          ownerPid = Number((JSON.parse(ops.readFileSync(lockPath, 'utf8')) as { pid?: number }).pid);
        } catch {
          ownerPid = null; // unreadable lock content: treat owner as dead once stale
        }
        if (ownerPid === null || !alive(ownerPid)) {
          try {
            ops.unlinkSync(lockPath);
            options.onStaleBroken?.({ lockPath, pid: ownerPid });
          } catch {
            /* someone else broke it */
          }
          continue;
        }
      }
    } catch {
      continue; // lock vanished between attempts
    }

    if (now() - started > timeoutMs) {
      throw new CustomFieldError(
        'LOCK_TIMEOUT',
        'Custom-field storage is busy. Please retry.',
        503
      );
    }
    await wait(retryMs);
  }
}

export interface AtomicWriteOptions {
  ops?: FsOps;
  /** Throws when the serialised text is not acceptable. */
  validate?: (text: string) => void;
  keepLastGood?: boolean;
  renameRetries?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

export async function renameWithRetry(
  ops: FsOps,
  from: string,
  to: string,
  retries: number,
  wait: (ms: number) => Promise<void>
): Promise<void> {
  let delay = 20;
  for (let attempt = 0; ; attempt++) {
    try {
      ops.renameSync(from, to);
      return;
    } catch (e) {
      const c = errCode(e);
      const transient = c === 'EPERM' || c === 'EBUSY' || c === 'EACCES';
      if (!transient || attempt >= retries) throw e;
      await wait(delay);
      delay = Math.min(delay * 2, 400);
    }
  }
}

/** Write `text` to `target` atomically. Leaves the old file intact on failure. */
export async function atomicWriteText(
  target: string,
  text: string,
  options: AtomicWriteOptions = {}
): Promise<void> {
  const ops = options.ops ?? nodeFsOps;
  const wait = options.sleepFn ?? sleep;
  const tmp = `${target}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  try {
    const fd = ops.openSync(tmp, 'w');
    try {
      ops.writeSync(fd, text);
      ops.fsyncSync(fd);
    } finally {
      ops.closeSync(fd);
    }
    const back = ops.readFileSync(tmp, 'utf8');
    if (back !== text) throw new Error('Temp file verification failed.');
    options.validate?.(back);
    if (options.keepLastGood && ops.existsSync(target)) {
      try {
        ops.copyFileSync(target, `${target}.last-good`);
      } catch {
        /* best effort */
      }
    }
    await renameWithRetry(ops, tmp, target, options.renameRetries ?? 6, wait);
  } catch (e) {
    try {
      if (ops.existsSync(tmp)) ops.unlinkSync(tmp);
    } catch {
      /* leave for cleanupStaleTemps */
    }
    throw e;
  }
}

/** Remove abandoned `<base>.tmp-*` files older than `olderThanMs`. */
export function cleanupStaleTemps(
  dir: string,
  baseName: string,
  olderThanMs: number,
  ops: FsOps = nodeFsOps,
  now: () => number = Date.now
): number {
  let removed = 0;
  let names: string[] = [];
  try {
    names = ops.readdirSync(dir);
  } catch {
    return 0;
  }
  for (const n of names) {
    if (!n.startsWith(`${baseName}.tmp-`)) continue;
    const p = `${dir}/${n}`;
    try {
      if (now() - ops.statSync(p).mtimeMs >= olderThanMs) {
        ops.unlinkSync(p);
        removed++;
      }
    } catch {
      /* ignore */
    }
  }
  return removed;
}
