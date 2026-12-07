/**
 * Crash-safe paired restore (ledger.json + custom-fields.json).
 *
 * Two files cannot be replaced atomically together, so restore is
 * stage → journal → roll-forward, with every step idempotent and keyed on
 * file content hashes:
 *
 *   1. both new files are fully staged as `<target>.restore-new` (fsynced,
 *      verified) — the live files are untouched so far
 *   2. an atomic journal records the target hashes
 *   3. ledger.json is replaced, then custom-fields.json is replaced (or moved
 *      aside when the backup had no custom data)
 *   4. the journal is deleted
 *
 * A crash at any point leaves the journal; `recoverRestoreJournal` (run
 * before the server accepts traffic) rolls FORWARD to the same final state.
 * If it cannot (staged file missing/corrupt) it fails closed.
 */
import crypto from 'crypto';
import { atomicWriteText, nodeFsOps, renameWithRetry, sleep, type FsOps } from './atomicJsonFile.ts';

export interface RestorePaths {
  ledgerPath: string;
  storePath: string;
  journalPath: string;
}

export type CrashPoint =
  | 'after-stage-ledger'
  | 'after-stage-store'
  | 'after-journal'
  | 'after-ledger-replace'
  | 'after-store-replace'
  | 'before-journal-delete';

export interface RestoreHooks {
  ops?: FsOps;
  /** Test hook: throw or hard-exit at a named point. */
  crash?: (point: CrashPoint) => void;
  sleepFn?: (ms: number) => Promise<void>;
}

export interface RestoreJournalFile {
  version: 1;
  id: string;
  createdAt: string;
  ledgerNewHash: string;
  /** null ⇒ backup had no custom-field data; current store is moved aside. */
  storeNewHash: string | null;
  ledgerOldHash: string | null;
  storeOldHash: string | null;
}

export const stagedPath = (target: string) => `${target}.restore-new`;
export const asidePath = (storePath: string, id: string) => `${storePath}.pre-restore-${id}`;

export const sha256Text = (t: string) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

function readIfExists(ops: FsOps, p: string): string | null {
  if (!ops.existsSync(p)) return null;
  return ops.readFileSync(p, 'utf8');
}

export function restoreJournalExists(paths: RestorePaths, ops: FsOps = nodeFsOps): boolean {
  return ops.existsSync(paths.journalPath);
}

export interface PairedRestoreInput {
  paths: RestorePaths;
  ledgerText: string;
  /** null ⇒ no custom data at backup time. */
  storeText: string | null;
  validateLedger: (text: string) => void;
  validateStore: (text: string) => void;
  restoreId?: string;
  now?: () => string;
}

export async function performPairedRestore(
  input: PairedRestoreInput,
  hooks: RestoreHooks = {}
): Promise<{ storeMovedAside: string | null; restoreId: string }> {
  const ops = hooks.ops ?? nodeFsOps;
  const crash = hooks.crash ?? (() => undefined);
  const { paths } = input;
  const id = input.restoreId ?? crypto.randomBytes(6).toString('hex');

  // Validate EVERYTHING before touching any file.
  input.validateLedger(input.ledgerText);
  if (input.storeText !== null) input.validateStore(input.storeText);
  if (ops.existsSync(paths.journalPath)) {
    throw new Error('A previous restore is still pending recovery.');
  }

  await atomicWriteText(stagedPath(paths.ledgerPath), input.ledgerText, { ops, sleepFn: hooks.sleepFn });
  crash('after-stage-ledger');
  if (input.storeText !== null) {
    await atomicWriteText(stagedPath(paths.storePath), input.storeText, { ops, sleepFn: hooks.sleepFn });
  }
  crash('after-stage-store');

  const journal: RestoreJournalFile = {
    version: 1,
    id,
    createdAt: (input.now ?? (() => new Date().toISOString()))(),
    ledgerNewHash: sha256Text(input.ledgerText),
    storeNewHash: input.storeText === null ? null : sha256Text(input.storeText),
    ledgerOldHash: (() => {
      const t = readIfExists(ops, paths.ledgerPath);
      return t === null ? null : sha256Text(t);
    })(),
    storeOldHash: (() => {
      const t = readIfExists(ops, paths.storePath);
      return t === null ? null : sha256Text(t);
    })(),
  };
  await atomicWriteText(paths.journalPath, JSON.stringify(journal, null, 2), { ops, sleepFn: hooks.sleepFn });
  crash('after-journal');

  const aside = await rollForward(journal, paths, hooks);
  return { storeMovedAside: aside, restoreId: id };
}

async function replaceFromStaged(
  ops: FsOps,
  target: string,
  expectedHash: string,
  hooks: RestoreHooks
): Promise<void> {
  const cur = readIfExists(ops, target);
  if (cur !== null && sha256Text(cur) === expectedHash) {
    // already in place; drop leftover staged copy
    try {
      if (ops.existsSync(stagedPath(target))) ops.unlinkSync(stagedPath(target));
    } catch {
      /* ignore */
    }
    return;
  }
  const staged = stagedPath(target);
  const text = readIfExists(ops, staged);
  if (text === null || sha256Text(text) !== expectedHash) {
    throw new Error(`Staged restore file for ${target} is missing or corrupt.`);
  }
  await renameWithRetry(ops, staged, target, 6, hooks.sleepFn ?? sleep);
}

async function rollForward(
  j: RestoreJournalFile,
  paths: RestorePaths,
  hooks: RestoreHooks
): Promise<string | null> {
  const ops = hooks.ops ?? nodeFsOps;
  const crash = hooks.crash ?? (() => undefined);

  await replaceFromStaged(ops, paths.ledgerPath, j.ledgerNewHash, hooks);
  crash('after-ledger-replace');

  let aside: string | null = null;
  if (j.storeNewHash !== null) {
    await replaceFromStaged(ops, paths.storePath, j.storeNewHash, hooks);
  } else if (ops.existsSync(paths.storePath)) {
    aside = asidePath(paths.storePath, j.id);
    await renameWithRetry(ops, paths.storePath, aside, 6, hooks.sleepFn ?? sleep);
  } else if (ops.existsSync(asidePath(paths.storePath, j.id))) {
    aside = asidePath(paths.storePath, j.id);
  }
  crash('after-store-replace');
  crash('before-journal-delete');
  ops.unlinkSync(paths.journalPath);
  return aside;
}

export type RecoveryStatus =
  | { status: 'none' }
  | { status: 'completed'; restoreId: string }
  | { status: 'failed'; reason: string };

/** Run before serving traffic. Never throws; reports status. */
export async function recoverRestoreJournal(
  paths: RestorePaths,
  hooks: RestoreHooks = {}
): Promise<RecoveryStatus> {
  const ops = hooks.ops ?? nodeFsOps;
  if (!ops.existsSync(paths.journalPath)) return { status: 'none' };
  let j: RestoreJournalFile;
  try {
    j = JSON.parse(ops.readFileSync(paths.journalPath, 'utf8')) as RestoreJournalFile;
    if (
      j.version !== 1 ||
      typeof j.id !== 'string' ||
      typeof j.ledgerNewHash !== 'string' ||
      !(j.storeNewHash === null || typeof j.storeNewHash === 'string')
    ) {
      throw new Error('bad journal shape');
    }
  } catch {
    return { status: 'failed', reason: 'restore-journal-unreadable' };
  }
  try {
    await rollForward(j, paths, hooks);
    return { status: 'completed', restoreId: j.id };
  } catch (e) {
    return { status: 'failed', reason: `restore-roll-forward-failed: ${(e as Error).message.slice(0, 160)}` };
  }
}
