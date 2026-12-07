/**
 * Custom-fields runtime: wires storage + service + removal lifecycle +
 * readiness gate for one backend. server.ts creates exactly one runtime.
 */
import path from 'path';
import type { DbPool } from '../db/passwordResetStore.ts';
import type { QueryClient } from '../business/pgLedgerRepository.ts';
import { JsonCustomFieldStorage, CUSTOM_FIELDS_FILE_NAME, validateCustomFieldsFileText } from './jsonStore.ts';
import {
  PgCustomFieldStorage,
  createPgTx,
  customFieldSchemaInstalled,
  lockCustomFields,
} from './pgStore.ts';
import { ReadinessGate } from './readiness.ts';
import {
  RemovalLifecycle,
  type ImportApplyOutcome,
  type LedgerSnapshot,
  type RecoveryReport,
  type RemovalHandle,
} from './removalLifecycle.ts';
import { LedgerLock } from './ledgerMutation.ts';
import type { LedgerState } from '../types/ledger.ts';
import { createLedgerResolver, type RemovedRef } from './recordKeys.ts';
import { CustomFieldsService, type ImportApplyPlan } from './service.ts';
import type { CustomFieldStorage } from './storage.ts';
import {
  consoleLogger,
  CustomFieldError,
  CustomFieldsNotReadyError,
  type Logger,
  type PendingImportIntent,
} from './types.ts';
import type { FsOps, LockOptions } from './atomicJsonFile.ts';

export { CustomFieldsService } from './service.ts';
export { ReadinessGate } from './readiness.ts';
export { RemovalLifecycle } from './removalLifecycle.ts';
export { JsonCustomFieldStorage, CUSTOM_FIELDS_FILE_NAME, validateCustomFieldsFileText } from './jsonStore.ts';
export { PgCustomFieldStorage } from './pgStore.ts';
export * from './types.ts';
export {
  extractLedgerRefs,
  diffRemoved,
  createLedgerResolver,
  type LedgerRefIndex,
  type RemovedRef,
  type ReplacedRecord,
} from './recordKeys.ts';
export { LedgerLock, mutateJsonLedger, type LedgerMutationContext } from './ledgerMutation.ts';
export type { ImportApplyOutcome, RecoveryReport } from './removalLifecycle.ts';

export interface RuntimeOptions {
  backend: 'json' | 'postgres';
  dataDir?: string;
  pool?: DbPool;
  organizationId?: string | null;
  logger?: Logger;
  ops?: FsOps;
  lock?: LockOptions;
  /** Current ledger hash + ref index; null when unreadable. */
  readLedgerSnapshot: () => Promise<LedgerSnapshot | null>;
}

export class CustomFieldsRuntime {
  readonly gate: ReadinessGate;
  readonly storage: CustomFieldStorage;
  readonly service: CustomFieldsService;
  readonly lifecycle: RemovalLifecycle;
  /** Serialises ledger mutations, backups, restore and custom-value writes. */
  readonly ledgerLock = new LedgerLock();
  readonly storeFilePath: string | null;
  private readonly logger: Logger;
  private restoring = false;
  private hardFailed = false;

  constructor(private readonly opts: RuntimeOptions) {
    this.logger = opts.logger ?? consoleLogger;
    this.gate = new ReadinessGate(this.logger);
    if (opts.backend === 'postgres') {
      if (!opts.pool || !opts.organizationId) {
        throw new Error('PostgreSQL custom fields need a pool and an organization id.');
      }
      this.storage = new PgCustomFieldStorage(opts.pool, opts.organizationId);
      this.storeFilePath = null;
    } else {
      if (!opts.dataDir) throw new Error('JSON custom fields need a data directory.');
      const js = new JsonCustomFieldStorage({
        dataDir: opts.dataDir,
        ops: opts.ops,
        logger: this.logger,
        lock: opts.lock,
      });
      this.storage = js;
      this.storeFilePath = js.filePath;
    }
    this.service = new CustomFieldsService({
      storage: this.storage,
      logger: this.logger,
      assertReady: () => this.gate.assertServing(),
    });
    this.lifecycle = new RemovalLifecycle(this.service, { logger: this.logger });
  }

  get jsonStorage(): JsonCustomFieldStorage | null {
    return this.storage instanceof JsonCustomFieldStorage ? this.storage : null;
  }

  /** Runs startup recovery + reconciliation. Never throws; sets the gate. */
  async start(): Promise<void> {
    if (this.hardFailed) return;
    this.gate.set('recovering', 'startup-recovery');
    try {
      if (this.opts.backend === 'postgres') {
        await this.startPostgres();
      } else {
        await this.startJson();
      }
    } catch (e) {
      const err = e as { code?: string; message?: string };
      const reason = err instanceof CustomFieldError ? err.code : 'startup-failed';
      this.logger.error('Custom fields startup failed; failing closed', { reason, message: err.message });
      this.gate.set('unavailable', String(reason).toLowerCase());
    }
  }

  private async startJson(): Promise<void> {
    await this.storage.open();
    const snap = await this.opts.readLedgerSnapshot();
    const report = await this.lifecycle.recoverJournal(async () => snap);
    let degradedReason: string | null = this.degradedReasonFor(report);
    if (snap) {
      const rec = await this.lifecycle.reconcile(snap.index);
      if (rec.skippedMassHide > 0) degradedReason = degradedReason ?? 'reconcile-safeguard';
    }
    this.gate.set(degradedReason ? 'degraded' : 'ready', degradedReason ?? 'ok');
  }

  private async startPostgres(): Promise<void> {
    const pg = this.storage as PgCustomFieldStorage;
    if (!(await pg.schemaInstalled())) {
      this.gate.set('ready', 'schema-not-installed', false);
      return;
    }
    const snap = await this.opts.readLedgerSnapshot();
    let degraded: string | null = null;
    if (snap) {
      const rec = await this.lifecycle.reconcile(snap.index);
      if (rec.skippedMassHide > 0) degraded = 'reconcile-safeguard';
    } else {
      degraded = 'ledger-unreadable';
    }
    this.gate.set(degraded ? 'degraded' : 'ready', degraded ?? 'ok');
  }

  // ---------------------------------------------------------- restore gate

  /** Unrecoverable condition (e.g. restore journal cannot roll forward): stay unavailable. */
  failHard(reason: string): void {
    this.hardFailed = true;
    this.restoring = false;
    this.gate.set('unavailable', reason);
  }

  /** Throws while a restore is in progress or an unresolved restore left files in doubt. */
  assertLedgerWritable(): void {
    if (this.restoring || this.hardFailed) {
      throw new CustomFieldsNotReadyError(
        this.hardFailed ? 'unavailable' : 'restoring',
        this.hardFailed ? this.gate.snapshot().reason : 'backup-restore',
        !this.hardFailed
      );
    }
  }

  isRestoring(): boolean {
    return this.restoring;
  }

  beginRestore(): void {
    this.restoring = true;
    this.gate.set('restoring', 'backup-restore');
  }

  /** Re-runs recovery after a restore attempt and re-opens the gate. */
  async endRestore(): Promise<void> {
    this.restoring = false;
    await this.start();
  }

  // ---------------------------------------------------------- removal hooks

  /** Throws a retryable/fatal 503 unless removals are safe. */
  assertRemovalAllowed(removed: RemovedRef[]): void {
    if (removed.length === 0) return;
    this.gate.assertRemovalSafe();
  }

  /** JSON backend: hide-first step. Returns null when nothing to protect. */
  async beginJsonRemoval(
    removed: RemovedRef[],
    hashBefore: string,
    hashAfter: string
  ): Promise<RemovalHandle | null> {
    this.assertRemovalAllowed(removed);
    return this.lifecycle.beginJsonRemoval(removed, hashBefore, hashAfter);
  }

  /**
   * JSON backend: runs `write` (the ledger file write) with the hide-first
   * removal protocol around it. Used by server.ts and tests so both exercise
   * the same code path.
   */
  async protectJsonLedgerWrite<T>(
    removed: RemovedRef[],
    hashBefore: string,
    hashAfter: string,
    write: () => T | Promise<T>
  ): Promise<T> {
    return (await this.protectJsonLedgerWriteWithImport({ removed, hashBefore, hashAfter, write })).result;
  }

  /**
   * Same protocol, optionally carrying smart-import custom values:
   *   1. ONE atomic store write: hide removed values + durable import intent
   *   2. ledger write            (failure ⇒ undo step 1; custom store untouched)
   *   3. ONE atomic store write: confirm removal + apply custom values + delete journal
   * A crash after (1) is resolved by `recoverJournal` from the ledger hash:
   * ledger unchanged ⇒ rolled back, ledger committed ⇒ values rolled forward.
   */
  async protectJsonLedgerWriteWithImport<T>(args: {
    removed: RemovedRef[];
    hashBefore: string;
    hashAfter: string;
    write: () => T | Promise<T>;
    importIntent?: PendingImportIntent;
    /** Normalised ledger as written (needed to resolve the import to record ids). */
    ledgerAfter?: LedgerState;
  }): Promise<{ result: T; custom?: ImportApplyOutcome }> {
    this.assertLedgerWritable();
    this.assertRemovalAllowed(args.removed);
    const handle = await this.lifecycle.beginJsonRemoval(
      args.removed,
      args.hashBefore,
      args.hashAfter,
      args.importIntent
    );
    let result: T;
    try {
      this.assertLedgerWritable();
      result = await args.write();
    } catch (err) {
      if (handle) {
        try {
          await this.lifecycle.rollbackJsonRemoval(handle);
        } catch {
          /* journal retained as rollback-pending; startup recovery resolves it */
        }
      }
      throw err;
    }
    if (!handle) return { result };
    if (handle.hasImport && args.ledgerAfter) {
      const custom = await this.lifecycle.finalizeJsonImport(handle, args.ledgerAfter);
      return { result, custom };
    }
    try {
      await this.lifecycle.confirmJsonRemoval(handle);
    } catch (err) {
      // Ledger already committed; the journal stays and startup recovery confirms by hash.
      this.logger.error('Removal confirm deferred to recovery', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return { result };
  }

  /**
   * On-demand recovery of journal entries (pending removals / imports) against
   * the CURRENT ledger. Used by the admin recovery route; startup runs the same.
   */
  async recoverPending(): Promise<RecoveryReport> {
    return this.ledgerLock.run(async () => {
      const snap = await this.opts.readLedgerSnapshot();
      const report = await this.lifecycle.recoverJournal(async () => snap);
      const degraded = this.degradedReasonFor(report);
      if (!this.restoring && !this.hardFailed && this.gate.snapshot().state !== 'unavailable') {
        this.gate.set(degraded ? 'degraded' : 'ready', degraded ?? 'ok');
      }
      return report;
    });
  }

  private degradedReasonFor(report: RecoveryReport): string | null {
    if (report.needsReview > 0) return 'removal-needs-review';
    if (report.importsFailed > 0) return 'import-recovery-pending';
    if (report.untouched > 0) return 'ledger-unreadable-journal-pending';
    return null;
  }

  /**
   * PostgreSQL backend: hook for `mutateLedgerForOrganization({inTransaction})`.
   * Runs inside the ledger transaction; tolerates a not-yet-installed schema.
   */
  pgRemovalHook(removed: RemovedRef[]): ((client: QueryClient) => Promise<void>) | undefined {
    if (removed.length === 0) return undefined;
    this.assertRemovalAllowed(removed);
    const org = this.opts.organizationId as string;
    return async (client) => {
      if (!(await customFieldSchemaInstalled(client))) return;
      await lockCustomFields(client, org);
      await this.lifecycle.bumpWithinTransaction(createPgTx(client, org), removed);
    };
  }

  /**
   * PostgreSQL backend: applies smart-import custom values INSIDE the ledger
   * transaction (same client), so ledger rows and custom values commit or roll
   * back together. Throws (⇒ whole transaction rolls back) when anything is wrong.
   * Statically reviewed only: it needs a disposable PostgreSQL to be exercised.
   */
  async pgApplyImport(client: QueryClient, plan: ImportApplyPlan, ledger: LedgerState) {
    const org = this.opts.organizationId as string;
    if (!(await customFieldSchemaInstalled(client))) {
      throw new CustomFieldError('SCHEMA_NOT_INSTALLED', 'Custom field tables are not installed.', 503);
    }
    await lockCustomFields(client, org);
    return this.service.applyImportPlan(plan, createLedgerResolver(ledger), { tx: createPgTx(client, org) });
  }

  /** Cheap status for diagnostics / smoke tests. */
  status() {
    return this.gate.snapshot();
  }

  static storeFileName(): string {
    return CUSTOM_FIELDS_FILE_NAME;
  }

  static storePathIn(dataDir: string): string {
    return path.join(dataDir, CUSTOM_FIELDS_FILE_NAME);
  }
}
