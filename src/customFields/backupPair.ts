/**
 * Paired encrypted custom-fields companion backups.
 *
 *   ledger-<stamp>.json.enc      (existing artifact, unchanged format)
 *   cf-ledger-<stamp>.json.enc   (companion: custom-fields store snapshot)
 *
 * The companion records the SHA-256 of the paired ledger plaintext and the
 * ledger backup's file name, so a mismatched / swapped / tampered pair is
 * detected on restore. Companions never match the `ledger-` prefix, so
 * existing listing / retention code never treats them as ledger backups.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { decryptLedgerBackup, encryptLedgerBackup } from '../../backupCrypto.ts';
import { nodeFsOps, type FsOps } from './atomicJsonFile.ts';

export const COMPANION_PREFIX = 'cf-';
export const COMPANION_FORMAT = 'associate-custom-fields-backup';

export interface CompanionEnvelope {
  format: typeof COMPANION_FORMAT;
  version: 1;
  pairedLedgerFile: string;
  ledgerSha256: string;
  createdAt: string;
  /** Full text of custom-fields.json, or null when no store file existed. */
  storeText: string | null;
}

export const companionNameFor = (ledgerBackupFile: string) => `${COMPANION_PREFIX}${ledgerBackupFile}`;
export const isCompanionName = (name: string) => name.startsWith(`${COMPANION_PREFIX}ledger-`);
export const ledgerNameForCompanion = (name: string) => name.slice(COMPANION_PREFIX.length);

const sha256 = (t: string) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

export interface WriteCompanionInput {
  backupDir: string;
  ledgerBackupFile: string;
  ledgerPlaintext: string;
  /** Path of custom-fields.json (may not exist). */
  storeFilePath: string;
  key: Buffer;
  ops?: FsOps;
  now?: () => string;
  /** Test hook: runs after the temp file is written, before the rename. */
  beforeRename?: () => void;
}

/** Writes the companion atomically (temp + rename). Throws on any failure. */
export function writeCompanionBackup(input: WriteCompanionInput): string {
  const ops = input.ops ?? nodeFsOps;
  const storeText = ops.existsSync(input.storeFilePath) ? ops.readFileSync(input.storeFilePath, 'utf8') : null;
  const envelope: CompanionEnvelope = {
    format: COMPANION_FORMAT,
    version: 1,
    pairedLedgerFile: input.ledgerBackupFile,
    ledgerSha256: sha256(input.ledgerPlaintext),
    createdAt: (input.now ?? (() => new Date().toISOString()))(),
    storeText,
  };
  const name = companionNameFor(input.ledgerBackupFile);
  const dest = path.join(input.backupDir, name);
  const tmp = path.join(input.backupDir, `.tmp-${crypto.randomBytes(8).toString('hex')}.cf.enc`);
  const encrypted = encryptLedgerBackup(JSON.stringify(envelope), input.key);
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, encrypted);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    input.beforeRename?.();
    fs.renameSync(tmp, dest);
  } catch (e) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    throw e;
  }
  return name;
}

export class CompanionError extends Error {
  readonly code: 'MISSING' | 'INVALID' | 'MISMATCH';
  constructor(code: 'MISSING' | 'INVALID' | 'MISMATCH', message: string) {
    super(message);
    this.name = 'CompanionError';
    this.code = code;
  }
}

/**
 * Reads + verifies the companion for `ledgerBackupFile` against the already
 * decrypted ledger plaintext. Throws CompanionError(MISSING) when absent.
 */
export function readVerifiedCompanion(
  backupDir: string,
  ledgerBackupFile: string,
  ledgerPlaintext: string,
  key: Buffer,
  readFileBuffer: (p: string) => Buffer | null
): CompanionEnvelope {
  const p = path.join(backupDir, companionNameFor(ledgerBackupFile));
  const buf = readFileBuffer(p);
  if (!buf) throw new CompanionError('MISSING', 'No custom-fields companion for this backup.');
  let env: CompanionEnvelope;
  try {
    env = JSON.parse(decryptLedgerBackup(buf, key)) as CompanionEnvelope;
  } catch {
    throw new CompanionError('INVALID', 'Custom-fields companion could not be decrypted.');
  }
  if (
    !env ||
    env.format !== COMPANION_FORMAT ||
    env.version !== 1 ||
    typeof env.pairedLedgerFile !== 'string' ||
    typeof env.ledgerSha256 !== 'string' ||
    !(env.storeText === null || typeof env.storeText === 'string')
  ) {
    throw new CompanionError('INVALID', 'Custom-fields companion has an unexpected format.');
  }
  if (env.pairedLedgerFile !== ledgerBackupFile || env.ledgerSha256 !== sha256(ledgerPlaintext)) {
    throw new CompanionError('MISMATCH', 'Custom-fields companion does not belong to this ledger backup.');
  }
  return env;
}

/** Removes companions whose ledger backup is no longer kept. */
export function pruneOrphanCompanions(
  backupDir: string,
  keptLedgerFiles: Set<string>,
  ops: FsOps = nodeFsOps
): number {
  let removed = 0;
  let names: string[] = [];
  try {
    names = ops.readdirSync(backupDir);
  } catch {
    return 0;
  }
  for (const n of names) {
    if (!isCompanionName(n)) continue;
    if (keptLedgerFiles.has(ledgerNameForCompanion(n))) continue;
    try {
      ops.unlinkSync(path.join(backupDir, n));
      removed++;
    } catch {
      /* ignore */
    }
  }
  return removed;
}
