/**
 * Removal lifecycle: keeps custom values from surviving (or being inherited
 * by a same-ID replacement of) a removed ledger record.
 *
 * PostgreSQL: the generation bump runs inside the SAME transaction as the
 * ledger save (see pgLedgerRepository `inTransaction`) — all-or-nothing.
 *
 * JSON: two files cannot commit atomically, so removal is hide-first:
 *   1. one atomic custom-fields write: bump generations + journal entry
 *      (with sha256 of the ledger text before / after the intended write)
 *   2. ledger write
 *   3a. success → delete journal entry, purge hidden rows
 *   3b. failure → restore generations, delete journal entry
 * A crash anywhere leaves the journal; startup recovery compares the real
 * ledger hash to decide confirm / rollback. Ambiguity fails closed
 * (`needs-review`: values stay hidden, writes to those records are refused).
 */
import crypto from 'crypto';
import {
  consoleLogger,
  type BumpItem,
  type CustomFieldDefinition,
  type Logger,
  type PendingImportIntent,
  type RemovalGuard,
  type RemovalJournalEntry,
} from './types.ts';
import type { LedgerState } from '../types/ledger.ts';
import { resolveImportPlan } from '../import/customColumnPlan.ts';
import type { CustomImportDraft } from '../import/customColumnImport.ts';
import {
  diffRemoved,
  fingerprintOf,
  ledgerRefId,
  recordKeyString,
  createLedgerResolver,
  type LedgerRefIndex,
  type RemovedRef,
} from './recordKeys.ts';
import type { CustomFieldsService } from './service.ts';
import type { KnownKey, StoreTx } from './storage.ts';
import { ENTITY_PERIOD_KIND } from './types.ts';

export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface LedgerSnapshot {
  hash: string;
  index: LedgerRefIndex;
  /** Parsed ledger; needed to roll a pending import forward after a restart. */
  ledger?: LedgerState;
}

export interface RemovalHandle {
  entryId: string;
  items: BumpItem[];
  hasImport?: boolean;
}

export interface RecoveryReport {
  confirmed: number;
  rolledBack: number;
  needsReview: number;
  untouched: number;
  /** Pending smart-import custom values applied (rolled forward) by this run. */
  importsApplied: number;
  /** Pending imports dropped because their ledger write never committed. */
  importsDiscarded: number;
  /** Pending imports whose apply failed again (retried on the next run). */
  importsFailed: number;
}

/** Outcome of the custom-value half of a ledger+custom import. Never partial. */
export type ImportApplyOutcome =
  | {
      applied: true;
      definitionsCreated: CustomFieldDefinition[];
      recordsWritten: number;
      valuesWritten: number;
      skipped: Array<{ parent: string; period?: string; reason: string }>;
    }
  | {
      applied: false;
      /** The ledger import IS saved; the custom values are durably queued for recovery. */
      state: 'pending-recovery';
      error: string;
    };

/** After this many failed apply attempts an entry needs an operator (fail closed). */
export const MAX_IMPORT_APPLY_ATTEMPTS = 3;

export interface ReconcileReport {
  hiddenOrphans: number;
  purged: number;
  /** >0 when a mass-hide safeguard tripped (readiness should be degraded). */
  skippedMassHide: number;
}

const MASS_HIDE_MIN = 20;
const MASS_HIDE_FRACTION = 0.5;

/** Hidden rows may still be needed by another in-flight removal's rollback. */
async function purgeIfNoPending(tx: StoreTx): Promise<void> {
  if ((await tx.listJournal()).length === 0) await tx.purgeStale();
}

export class RemovalLifecycle {
  private readonly logger: Logger;
  private readonly now: () => string;
  private readonly newId: () => string;

  constructor(
    private readonly service: CustomFieldsService,
    opts: { logger?: Logger; now?: () => string; newId?: () => string } = {}
  ) {
    this.logger = opts.logger ?? consoleLogger;
    this.now = opts.now ?? (() => new Date().toISOString());
    this.newId = opts.newId ?? (() => crypto.randomUUID());
  }

  static diff(before: LedgerRefIndex, after: LedgerRefIndex): RemovedRef[] {
    return diffRemoved(before, after);
  }

  // ------------------------------------------------------------ PostgreSQL

  /** Call inside the ledger transaction (same client). All-or-nothing with the save. */
  async bumpWithinTransaction(tx: StoreTx, removed: RemovedRef[]): Promise<BumpItem[]> {
    if (removed.length === 0) return [];
    const items = await this.service.bumpRemovedInTx(tx, removed);
    // Safe to delete immediately: this transaction commits (or rolls back)
    // together with the ledger save, so there is no half-removed state.
    if (items.length > 0) await tx.purgeStale();
    return items;
  }

  // ------------------------------------------------------------------ JSON

  /** Step 1 (JSON). Returns null when there is nothing to protect. */
  async beginJsonRemoval(
    removed: RemovedRef[],
    ledgerHashBefore: string,
    ledgerHashAfter: string,
    pendingImport?: PendingImportIntent
  ): Promise<RemovalHandle | null> {
    if (removed.length === 0 && !pendingImport) return null;
    const storage = this.service.storage;
    // No store file ⇒ no definitions ⇒ no values to protect — unless an import is about to create some.
    if (!pendingImport && !storage.mayHoldData()) return null;
    const guards: RemovalGuard[] = removed.map((r) => ({
      entityType: r.entityType,
      parentKey: r.parentKey,
      ...(r.periodLabel !== undefined ? { periodLabel: r.periodLabel } : {}),
    }));
    return storage.withTx(async (tx) => {
      const items = await this.service.bumpRemovedInTx(tx, removed);
      const entry: RemovalJournalEntry = {
        id: `rem_${this.newId()}`,
        createdAt: this.now(),
        status: 'bumped',
        ledgerHashBefore,
        ledgerHashAfter,
        items,
        guards,
        ...(pendingImport ? { pendingImport: structuredClone(pendingImport) } : {}),
      };
      await tx.saveJournalEntry(entry);
      return { entryId: entry.id, items, ...(pendingImport ? { hasImport: true } : {}) };
    });
  }

  /**
   * Step 3a for an entry that also carries a pending import: ONE store transaction
   * deletes the journal entry (confirming the removal) and applies the custom values.
   * Never throws: on failure the entry stays (marked committed) for recovery and the
   * outcome says so.
   */
  async finalizeJsonImport(handle: RemovalHandle, ledger: LedgerState): Promise<ImportApplyOutcome> {
    const entry = (await this.service.storage.withTx((tx) => tx.listJournal(), { readOnly: true })).find(
      (j) => j.id === handle.entryId
    );
    if (!entry?.pendingImport) {
      return { applied: false, state: 'pending-recovery', error: 'The import journal entry could not be found.' };
    }
    return this.applyEntryImport(entry, ledger);
  }

  private async applyEntryImport(entry: RemovalJournalEntry, ledger: LedgerState): Promise<ImportApplyOutcome> {
    const intent = entry.pendingImport as PendingImportIntent;
    try {
      const { plan, skipped } = resolveImportPlan({
        draft: intent.draft as CustomImportDraft,
        saved: ledger,
        keptFilings: new Set(intent.keptFilings),
      });
      const r = await this.service.applyImportPlan(plan, createLedgerResolver(ledger), {
        skipReadyCheck: true,
        prepare: async (tx) => {
          await tx.deleteJournalEntry(entry.id);
          if (entry.items.length > 0) await purgeIfNoPending(tx);
        },
      });
      return {
        applied: true,
        definitionsCreated: r.definitionsCreated,
        recordsWritten: r.recordsWritten,
        valuesWritten: r.valuesWritten,
        skipped,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Custom fields could not be applied.';
      this.logger.error('Pending import apply failed; kept for recovery', { entryId: entry.id, error: message });
      await this.noteImportFailure(entry.id, message);
      return { applied: false, state: 'pending-recovery', error: message };
    }
  }

  private async noteImportFailure(entryId: string, message: string): Promise<void> {
    try {
      await this.service.storage.withTx(async (tx) => {
        const cur = (await tx.listJournal()).find((j) => j.id === entryId);
        if (!cur?.pendingImport) return;
        const attempts = (cur.pendingImport.attempts ?? 0) + 1;
        await tx.saveJournalEntry({
          ...cur,
          status: attempts >= MAX_IMPORT_APPLY_ATTEMPTS ? 'needs-review' : cur.status,
          lastError: message.slice(0, 200),
          pendingImport: { ...cur.pendingImport, attempts, committed: true },
        });
      });
    } catch {
      /* journal stays as written; recovery retries */
    }
  }

  /** Step 3a: the ledger write committed. */
  async confirmJsonRemoval(handle: RemovalHandle): Promise<void> {
    await this.service.storage.withTx(async (tx) => {
      await tx.deleteJournalEntry(handle.entryId);
      if (handle.items.length > 0) await purgeIfNoPending(tx);
    });
  }

  /** Step 3b: the ledger write failed — make the values visible again. */
  async rollbackJsonRemoval(handle: RemovalHandle): Promise<void> {
    try {
      await this.service.storage.withTx(async (tx) => {
        await tx.restoreGenerations(handle.items, this.now());
        await tx.deleteJournalEntry(handle.entryId);
      });
    } catch (e) {
      this.logger.error('Removal rollback failed; marking entry rollback-pending', {
        entryId: handle.entryId,
        error: (e as Error).message,
      });
      try {
        await this.service.storage.withTx(async (tx) => {
          const entry = (await tx.listJournal()).find((j) => j.id === handle.entryId);
          if (entry) {
            await tx.saveJournalEntry({
              ...entry,
              status: 'rollback-pending',
              lastError: (e as Error).message.slice(0, 200),
            });
          }
        });
      } catch {
        /* journal stays as-is; startup recovery will resolve it */
      }
      throw e;
    }
  }

  /**
   * Startup / on-demand recovery. `readLedger` returns the CURRENT ledger
   * file's hash and ref index (null when unreadable ⇒ entries left untouched).
   */
  async recoverJournal(readLedger: () => Promise<LedgerSnapshot | null>): Promise<RecoveryReport> {
    const report: RecoveryReport = {
      confirmed: 0,
      rolledBack: 0,
      needsReview: 0,
      untouched: 0,
      importsApplied: 0,
      importsDiscarded: 0,
      importsFailed: 0,
    };
    const entries = await this.service.storage.withTx((tx) => tx.listJournal(), { readOnly: true });
    if (entries.length === 0) return report;
    const snap = await readLedger();
    for (const entry of entries) {
      if (!snap) {
        report.untouched++;
        continue;
      }
      if (entry.status === 'needs-review') {
        report.needsReview++;
        continue;
      }
      const outcome = this.decide(entry, snap);
      if (entry.pendingImport && outcome === 'confirm') {
        // Roll the import forward: the ledger change is committed, so its custom
        // values must land too. One transaction applies them and deletes the entry.
        if (!snap.ledger) {
          report.needsReview++;
          await this.service.storage.withTx((tx) => tx.saveJournalEntry({ ...entry, status: 'needs-review' }));
          continue;
        }
        const res = await this.applyEntryImport(entry, snap.ledger);
        if (res.applied) {
          report.confirmed++;
          report.importsApplied++;
        } else {
          report.importsFailed++;
        }
        this.logger.info('Pending import resolved', { entryId: entry.id, applied: res.applied });
        continue;
      }
      if (entry.pendingImport && outcome === 'rollback') report.importsDiscarded++;
      await this.service.storage.withTx(async (tx) => {
        if (outcome === 'rollback') {
          await tx.restoreGenerations(entry.items, this.now());
          await tx.deleteJournalEntry(entry.id);
        } else if (outcome === 'confirm') {
          await tx.deleteJournalEntry(entry.id);
          await purgeIfNoPending(tx);
        } else {
          await tx.saveJournalEntry({ ...entry, status: 'needs-review' });
        }
      });
      if (outcome === 'rollback') report.rolledBack++;
      else if (outcome === 'confirm') report.confirmed++;
      else report.needsReview++;
      this.logger.info('Removal journal entry resolved', { entryId: entry.id, outcome });
    }
    return report;
  }

  private decide(entry: RemovalJournalEntry, snap: LedgerSnapshot): 'confirm' | 'rollback' | 'review' {
    // The writer saw the ledger commit: nothing later in the ledger can undo that fact.
    if (entry.pendingImport?.committed) return 'confirm';
    if (snap.hash === entry.ledgerHashBefore && snap.hash !== entry.ledgerHashAfter) return 'rollback';
    // A pending import is only rolled forward when the ledger is provably in the
    // "after" state; any other ledger content is ambiguous ⇒ fail closed.
    if (entry.pendingImport && snap.hash !== entry.ledgerHashAfter) return 'review';
    if (snap.hash === entry.ledgerHashAfter && entry.status !== 'rollback-pending') return 'confirm';
    // Ledger changed by something else: decide per item, fail closed on ambiguity.
    for (const it of entry.items) {
      const kind = ENTITY_PERIOD_KIND[it.entityType];
      if (kind && !it.periodLabel) return 'review';
      const ref = snap.index.refs.get(ledgerRefId(it.entityType, it.parentKey, it.periodLabel ?? ''));
      if (ref && it.fingerprint !== undefined && fingerprintOf(ref) === it.fingerprint) return 'review';
      if (ref && it.fingerprint === undefined) return 'review';
    }
    return 'confirm';
  }

  /** Manual resolution of a needs-review entry (operator action). */
  async resolveNeedsReview(entryId: string, action: 'keep-removed' | 'restore'): Promise<boolean> {
    return this.service.storage.withTx(async (tx) => {
      const entry = (await tx.listJournal()).find((j) => j.id === entryId);
      if (!entry) return false;
      if (action === 'restore') await tx.restoreGenerations(entry.items, this.now());
      await tx.deleteJournalEntry(entry.id);
      if (action === 'keep-removed') await purgeIfNoPending(tx);
      return true;
    });
  }

  // -------------------------------------------------------- reconciliation

  /**
   * Hides values whose parent record no longer exists or is a different
   * instance (crash before journalling, external edits), then purges rows
   * from superseded generations. Idempotent.
   */
  async reconcile(index: LedgerRefIndex): Promise<ReconcileReport> {
    return this.service.storage.withTx(async (tx) => {
      const journal = await tx.listJournal();
      const pendingKeys = new Set(journal.flatMap((j) => j.items.map((i) => recordKeyString(i))));
      const labels = new Map((await tx.listPeriods()).map((p) => [p.id, p.label]));
      const toBump: KnownKey[] = [];
      for (const k of await tx.listKnownKeys()) {
        if (pendingKeys.has(recordKeyString(k))) continue;
        const kind = ENTITY_PERIOD_KIND[k.entityType];
        const label = kind ? labels.get(k.periodId) : '';
        if (kind && label === undefined) {
          toBump.push(k);
          continue;
        }
        const ref = index.refs.get(ledgerRefId(k.entityType, k.parentKey, label ?? ''));
        if (!ref) {
          toBump.push(k);
        } else if (k.witness && ref.witness && k.witness !== ref.witness) {
          toBump.push(k);
        }
      }
      // Purge rows hidden by EARLIER runs first; rows hidden below get one
      // full restart cycle of grace before they are deleted.
      let purged = 0;
      if (pendingKeys.size === 0) purged = await tx.purgeStale();
      let hidden = 0;
      let skippedMassHide = 0;
      if (toBump.length > 0) {
        const known = (await tx.listKnownKeys()).length;
        if (toBump.length > MASS_HIDE_MIN && toBump.length > known * MASS_HIDE_FRACTION) {
          skippedMassHide = toBump.length;
          this.logger.error('Reconcile refused to hide a suspiciously large share of custom values', {
            candidates: toBump.length,
            known,
          });
        } else {
          hidden = (await tx.bumpKeys(toBump.map((k) => ({ ...k })), this.now())).length;
        }
      }
      return { hiddenOrphans: hidden, purged, skippedMassHide };
    });
  }
}
