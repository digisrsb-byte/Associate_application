/**
 * The single choke point for JSON-backend ledger mutations.
 *
 * server.ts and the tests both run THIS code, so the removal / replacement /
 * import-consistency protocol that is tested is the protocol that ships.
 *
 *  - `LedgerLock` serialises every operation that reads or writes the ledger and
 *    the custom-fields companion as ONE logical state: mutations, backups,
 *    restore and custom-value writes. Without it a backup could read the ledger
 *    between the steps of a removal, and two overlapping mutations could lose an
 *    update (the protocol has awaits between its read and its write).
 *  - `LedgerMutationContext.replaced()` lets a mutation declare that it replaced
 *    a record under an existing id. Same id + same createdAt cannot be told from
 *    an edit by looking at the final state, so intent is explicit.
 *  - `customImport` carries smart-import custom values that must commit together
 *    with the ledger change (journalled first, applied atomically afterwards).
 */
import type { LedgerState } from '../types/ledger.ts';
import { diffRemoved, extractLedgerRefs, type ReplacedRecord } from './recordKeys.ts';
import { sha256Hex, type ImportApplyOutcome } from './removalLifecycle.ts';
import type { PendingImportIntent } from './types.ts';
import type { CustomFieldsRuntime } from './index.ts';

/** FIFO async mutex. Not re-entrant: never call `run` from inside `run`. */
export class LedgerLock {
  private tail: Promise<unknown> = Promise.resolve();
  private active = 0;

  run<T>(fn: () => Promise<T> | T): Promise<T> {
    const result = this.tail.then(async () => {
      this.active++;
      try {
        return await fn();
      } finally {
        this.active--;
      }
    });
    this.tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  /** True while an operation holds the lock (diagnostics / tests). */
  isHeld(): boolean {
    return this.active > 0;
  }
}

export interface LedgerMutationContext {
  /**
   * Declares that this mutation replaced the record (removed + re-created it),
   * possibly with the same id and the same createdAt. Its custom values are
   * hidden exactly as for a removal; replacing a client/company also replaces
   * every filing under it.
   */
  replaced(ref: ReplacedRecord): void;
}

export interface CustomImportRequest {
  /** JSON-serialisable CustomImportDraft. */
  draft: unknown;
  keptFilings: Iterable<string>;
}

export interface JsonLedgerMutationArgs<R> {
  runtime: CustomFieldsRuntime;
  /** Defaults to `runtime.ledgerLock`. */
  lock?: LedgerLock;
  /** Reads the current ledger (fresh object every call). */
  readLedger: () => LedgerState;
  /** Text of the ledger file as it is on disk right now ('' when absent). */
  readCurrentText: () => string;
  /** Persistence normalisation applied before diffing and writing. */
  normalize: (state: LedgerState) => LedgerState;
  /** Performs the ledger write for `next` and returns the caller's view of it. */
  write: (next: LedgerState) => R | Promise<R>;
  mutator: (state: LedgerState, ctx: LedgerMutationContext) => LedgerState | Promise<LedgerState>;
  customImport?: CustomImportRequest;
}

export interface JsonLedgerMutationResult<R> {
  ledger: R;
  /** Present only when `customImport` was supplied. */
  custom?: ImportApplyOutcome;
}

export async function mutateJsonLedger<R>(args: JsonLedgerMutationArgs<R>): Promise<JsonLedgerMutationResult<R>> {
  const lock = args.lock ?? args.runtime.ledgerLock;
  return lock.run(async () => {
    const cf = args.runtime;
    cf.assertLedgerWritable();
    const state0 = args.readLedger();
    const state = structuredClone(state0);
    const replaced: ReplacedRecord[] = [];
    const ctx: LedgerMutationContext = {
      replaced: (ref) => {
        replaced.push({ ...ref });
      },
    };
    const next = await args.mutator(state, ctx);
    const normalizedNext = args.normalize(next);
    const removed = diffRemoved(extractLedgerRefs(state0), extractLedgerRefs(normalizedNext), replaced);

    if (removed.length === 0 && !args.customImport) {
      cf.assertLedgerWritable();
      return { ledger: await args.write(next) };
    }

    const hashBefore = sha256Hex(args.readCurrentText());
    const hashAfter = sha256Hex(JSON.stringify(normalizedNext, null, 2));
    const intent: PendingImportIntent | undefined = args.customImport
      ? {
          kind: 'excel-custom-columns',
          draft: args.customImport.draft,
          keptFilings: [...args.customImport.keptFilings],
        }
      : undefined;
    const out = await cf.protectJsonLedgerWriteWithImport({
      removed,
      hashBefore,
      hashAfter,
      write: () => args.write(next),
      importIntent: intent,
      ledgerAfter: normalizedNext,
    });
    return { ledger: out.result, ...(out.custom ? { custom: out.custom } : {}) };
  });
}
