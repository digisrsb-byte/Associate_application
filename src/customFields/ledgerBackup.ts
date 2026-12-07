/**
 * Paired (ledger + custom-fields companion) encrypted backup — JSON backend.
 *
 * Extracted from server.ts so tests run the production code. The caller MUST
 * hold the ledger lock (`runtime.ledgerLock`) or be inside a ledger mutation:
 * the ledger text and the companion's store text are read back to back with no
 * await in between, so the pair always reflects one logical state — never the
 * middle of a removal / import protocol.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  BACKUP_FILE_SUFFIX,
  encryptLedgerBackup,
  isRegularBackupFile,
  parseAndValidateLedgerJson,
} from '../../backupCrypto.ts';
import { pruneOrphanCompanions, writeCompanionBackup } from './backupPair.ts';

export function isBackupArtifactName(name: string): boolean {
  return name.startsWith('ledger-') && (name.endsWith(BACKUP_FILE_SUFFIX) || name.endsWith('.json'));
}

export interface PairedBackupOptions {
  backupDir: string;
  ledgerPath: string;
  storeFilePath: string;
  key: Buffer;
  label?: string;
  /** Text to back up when the ledger file does not exist yet. */
  ledgerFallbackText: () => string;
  now?: () => Date;
  /** Number of ledger backups kept (their companions follow). */
  keep?: number;
  /** Test hook: runs after the ledger text was read, before the companion reads the store. */
  afterLedgerRead?: () => void;
  /** Write the custom-fields companion (JSON backend). Defaults to true. */
  companion?: boolean;
}

export interface PairedBackupResult {
  backupFile: string;
  /** Exactly what was backed up (tests compare it with the companion). */
  ledgerText: string;
}

export function createPairedLedgerBackup(opts: PairedBackupOptions): PairedBackupResult {
  const { backupDir } = opts;
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const d = (opts.now ?? (() => new Date()))();
  const stamp =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}` +
    `-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  const suffix = opts.label ? `-${opts.label}` : '';
  const backupFile = `ledger-${stamp}${suffix}${BACKUP_FILE_SUFFIX}`;
  const dest = path.join(backupDir, backupFile);

  const plaintext = fs.existsSync(opts.ledgerPath) ? fs.readFileSync(opts.ledgerPath, 'utf-8') : opts.ledgerFallbackText();
  // Validate source JSON before encrypting (fail closed)
  parseAndValidateLedgerJson(plaintext);
  const encrypted = encryptLedgerBackup(plaintext, opts.key);

  // Write via temp in backup dir then rename — never leave a plaintext .json backup.
  const tmp = path.join(backupDir, `.tmp-${crypto.randomBytes(8).toString('hex')}${BACKUP_FILE_SUFFIX}`);
  try {
    fs.writeFileSync(tmp, encrypted);
    fs.renameSync(tmp, dest);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    throw err;
  }

  opts.afterLedgerRead?.();

  // Custom-fields companion (same key, paired by name + ledger SHA-256).
  // Fail closed: an unpaired backup is discarded rather than left behind.
  if (opts.companion !== false) {
    try {
      writeCompanionBackup({
        backupDir,
        ledgerBackupFile: backupFile,
        ledgerPlaintext: plaintext,
        storeFilePath: opts.storeFilePath,
        key: opts.key,
      });
    } catch (err) {
      try {
        fs.unlinkSync(dest);
      } catch {
        /* ignore */
      }
      throw new Error(
        `Custom-fields backup companion could not be written; ledger backup discarded. ${
          err instanceof Error ? err.message : ''
        }`.trim()
      );
    }
  }

  const files = fs
    .readdirSync(backupDir)
    .filter((f) => isBackupArtifactName(f))
    .filter((f) => isRegularBackupFile(path.join(backupDir, f)))
    .map((f) => ({ f, m: fs.lstatSync(path.join(backupDir, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  for (const extra of files.slice(opts.keep ?? 10)) {
    try {
      fs.unlinkSync(path.join(backupDir, extra.f));
    } catch {
      /* ignore */
    }
  }
  // Companions follow their ledger backup: remove those whose partner is gone.
  pruneOrphanCompanions(backupDir, new Set(fs.readdirSync(backupDir).filter((f) => isBackupArtifactName(f))));
  return { backupFile, ledgerText: plaintext };
}
