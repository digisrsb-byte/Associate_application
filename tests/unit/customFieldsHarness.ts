/**
 * Shared synthetic-data helpers for custom-field tests.
 * Everything here uses temp directories and invented records only.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { LedgerState } from '../../src/types/ledger.ts';
import {
  CustomFieldsRuntime,
  extractLedgerRefs,
  createLedgerResolver,
  mutateJsonLedger,
  type LedgerMutationContext,
} from '../../src/customFields/index.ts';
import { sha256Hex, type LedgerSnapshot } from '../../src/customFields/removalLifecycle.ts';
import type { Logger } from '../../src/customFields/types.ts';

export const silentLogger: Logger = { error() {}, warn() {}, info() {} };

export function makeTempDir(prefix = 'cf-test-'): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    cleanup: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    },
  };
}

export const T0 = '2024-01-01T00:00:00.000Z';

export function client(id: string, createdAt = T0, filings: Record<string, unknown> = {}) {
  return { id, name: `Synthetic ${id}`, pan: '', phone: '', email: '', createdAt, filings };
}
export function gstCompany(id: string, createdAt = T0, filings: Record<string, unknown> = {}) {
  return { id, companyName: `Synthetic GST ${id}`, phone: '', createdAt, filings };
}
export function other(id: string, createdAt = T0) {
  return { id, particular: 'GST', phone: '', email: '', date: '', time: '', paymentPaid: 0, pending: 0, createdAt, updatedAt: createdAt };
}
export function filing(year: string, extra: Record<string, unknown> = {}) {
  return { assessmentYear: year, fees: 100, received: 0, balance: 100, ...extra };
}

export function ledgerOf(parts: {
  clients?: unknown[];
  gstClients?: unknown[];
  othersWorks?: unknown[];
}): LedgerState {
  return {
    assessmentYears: ['2023-24', '2024-25'],
    clients: parts.clients ?? [],
    gstMonths: ['April 2024', 'May 2024'],
    gstClients: parts.gstClients ?? [],
    othersWorks: parts.othersWorks ?? [],
  } as unknown as LedgerState;
}

export const ledgerText = (l: LedgerState) => JSON.stringify(l, null, 2);

export function writeLedgerFile(dir: string, l: LedgerState): string {
  const text = ledgerText(l);
  fs.writeFileSync(path.join(dir, 'ledger.json'), text, 'utf-8');
  return text;
}

export function readLedgerFile(dir: string): LedgerState {
  return JSON.parse(fs.readFileSync(path.join(dir, 'ledger.json'), 'utf-8')) as LedgerState;
}

export function snapshotReader(dir: string): () => Promise<LedgerSnapshot | null> {
  return async () => {
    const p = path.join(dir, 'ledger.json');
    if (!fs.existsSync(p)) return null;
    try {
      const text = fs.readFileSync(p, 'utf-8');
      const ledger = JSON.parse(text) as LedgerState;
      return { hash: sha256Hex(text), index: extractLedgerRefs(ledger), ledger };
    } catch {
      return null;
    }
  };
}

export async function makeRuntime(dir: string, opts: Partial<ConstructorParameters<typeof CustomFieldsRuntime>[0]> = {}) {
  const rt = new CustomFieldsRuntime({
    backend: 'json',
    dataDir: dir,
    logger: silentLogger,
    readLedgerSnapshot: snapshotReader(dir),
    ...opts,
  });
  await rt.start();
  return rt;
}

export interface MutateHooks {
  failWrite?: boolean;
  /** Runs after the journal is written and before the ledger write (may be async to pause). */
  afterBegin?: () => void | Promise<void>;
  /** Runs right after the ledger file was written, before the protocol finishes. */
  afterWrite?: () => void | Promise<void>;
}

/**
 * Runs the PRODUCTION `mutateJsonLedger` (the same function server.ts uses)
 * over a temp ledger file.
 */
export async function mutateJsonFull(
  rt: CustomFieldsRuntime,
  dir: string,
  mutator: (l: LedgerState, ctx: LedgerMutationContext) => LedgerState | Promise<LedgerState>,
  hooks: MutateHooks = {},
  customImport?: { draft: unknown; keptFilings: Iterable<string> }
) {
  const file = path.join(dir, 'ledger.json');
  return mutateJsonLedger<LedgerState>({
    runtime: rt,
    readLedger: () => readLedgerFile(dir),
    readCurrentText: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''),
    normalize: (s) => s,
    mutator,
    customImport,
    write: async (next) => {
      await hooks.afterBegin?.();
      if (hooks.failWrite) throw new Error('simulated ledger write failure');
      fs.writeFileSync(file, ledgerText(next), 'utf-8');
      await hooks.afterWrite?.();
      return next;
    },
  });
}

export async function mutateJson(
  rt: CustomFieldsRuntime,
  dir: string,
  mutator: (l: LedgerState, ctx: LedgerMutationContext) => LedgerState | Promise<LedgerState>,
  hooks: MutateHooks = {}
): Promise<LedgerState> {
  return (await mutateJsonFull(rt, dir, mutator, hooks)).ledger;
}

export const resolverOf = (dir: string) => createLedgerResolver(readLedgerFile(dir));

export async function defineText(rt: CustomFieldsRuntime, entityType: string, label = 'Note') {
  return rt.service.createDefinition({ entityType, label, fieldType: 'text' });
}
