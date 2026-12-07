/**
 * Real PostgreSQL custom-fields integration (it_gst_management_test ONLY).
 *
 * OPT-IN: skipped unless assertPgAuthTestTarget() accepts the environment AND
 * migration 008_custom_fields.sql has been applied to that disposable test DB.
 * It was NOT run as part of Phase 1 delivery (no real database was contacted);
 * running it requires separate approval.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { LedgerState } from '../../src/types/ledger.ts';
import { mutateLedgerForOrganization, loadLedgerForOrganization } from '../../src/business/pgLedgerRepository.ts';
import {
  CustomFieldsRuntime,
  createLedgerResolver,
  diffRemoved,
  extractLedgerRefs,
  type RemovedRef,
} from '../../src/customFields/index.ts';
import { customFieldSchemaInstalled } from '../../src/customFields/pgStore.ts';
import { assertPgAuthTestTarget } from './helpers/pgAuthSafety.ts';
import { closePgAuthTestPool, createPgAuthTestPool } from './helpers/pgAuthClient.ts';
import { cleanupTwoOwnerOrganization, seedTwoOwnerOrganization, type PgAuthTwoOwnerFixture } from './helpers/pgAuthFixtures.ts';

const canRun = (() => {
  try {
    assertPgAuthTestTarget(process.env);
    return true;
  } catch {
    return false;
  }
})();

const RUN_ID = `cf-${Date.now().toString(36)}`;
const silent = { error() {}, warn() {}, info() {} };

function ledgerWith(ids: string[]): LedgerState {
  return {
    assessmentYears: ['2024-25'],
    gstMonths: [],
    gstClients: [],
    othersWorks: [],
    clients: ids.map((id) => ({
      id,
      name: `Synthetic ${id}`,
      pan: `${id.toUpperCase().replace(/[^A-Z]/g, 'A').padEnd(5, 'A').slice(0, 5)}1234F`,
      phone: '',
      referenceNumber: '',
      remark: '',
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
      filings: {},
    })),
  } as unknown as LedgerState;
}

describe.skipIf(!canRun)('pg custom fields (real it_gst_management_test)', () => {
  let pool: pg.Pool;
  let orgA: PgAuthTwoOwnerFixture;
  let orgB: PgAuthTwoOwnerFixture;
  let installed = false;

  beforeAll(async () => {
    assertPgAuthTestTarget(process.env);
    pool = createPgAuthTestPool();
    const c = await pool.connect();
    try {
      installed = await customFieldSchemaInstalled(c as never);
    } finally {
      c.release();
    }
    if (!installed) return;
    orgA = await seedTwoOwnerOrganization(pool, {
      organizationName: `CF Org A ${RUN_ID}`,
      ownerAEmail: `cf-a1-${RUN_ID}@example.com`,
      ownerBEmail: `cf-a2-${RUN_ID}@example.com`,
      ownerAPassword: 'CfOwner-A1-Pass!99',
      ownerBPassword: 'CfOwner-A2-Pass!99',
    });
    orgB = await seedTwoOwnerOrganization(pool, {
      organizationName: `CF Org B ${RUN_ID}`,
      ownerAEmail: `cf-b1-${RUN_ID}@example.com`,
      ownerBEmail: `cf-b2-${RUN_ID}@example.com`,
      ownerAPassword: 'CfOwner-B1-Pass!99',
      ownerBPassword: 'CfOwner-B2-Pass!99',
    });
  });

  afterAll(async () => {
    if (installed) {
      for (const f of [orgA, orgB]) if (f) await cleanupTwoOwnerOrganization(pool, f);
    }
    await closePgAuthTestPool(pool);
  });

  async function runtimeFor(orgId: string, ledger: LedgerState) {
    const rt = new CustomFieldsRuntime({
      backend: 'postgres',
      pool: pool as never,
      organizationId: orgId,
      logger: silent,
      readLedgerSnapshot: async () => ({ hash: '', index: extractLedgerRefs(ledger) }),
    });
    await rt.start();
    return rt;
  }

  it('same-ID removal + replacement is atomic with the ledger save, and org-isolated', async (ctx) => {
    if (!installed) return ctx.skip();
    const base = ledgerWith(['c1', 'c2']);
    await mutateLedgerForOrganization(pool as never, orgA.organizationId, () => base);
    const rtA = await runtimeFor(orgA.organizationId, base);
    const rtB = await runtimeFor(orgB.organizationId, base);
    expect(rtA.status().state).toBe('ready');

    const d = await rtA.service.createDefinition({ entityType: 'it_client', label: 'Note', fieldType: 'text' });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    await rtA.service.setRecordValues(ref, { [d.id]: 'secret' }, createLedgerResolver(base));
    expect(await rtB.service.listDefinitions()).toEqual([]);

    // remove c1 through the ledger save with the in-transaction hook
    let removed: RemovedRef[] = [];
    await mutateLedgerForOrganization(
      pool as never,
      orgA.organizationId,
      (draft) => {
        const before = extractLedgerRefs(draft);
        draft.clients = draft.clients.filter((c) => c.id !== 'c1');
        removed = diffRemoved(before, extractLedgerRefs(draft));
        return draft;
      },
      { inTransaction: async (client) => (await rtA.pgRemovalHook(removed)!)(client) }
    );
    // re-create c1 with identical id/createdAt
    await mutateLedgerForOrganization(pool as never, orgA.organizationId, () => base);
    expect(await rtA.service.getRecordValues(ref, createLedgerResolver(base))).toEqual([]);

    // a failing hook rolls the ledger change back
    await expect(
      mutateLedgerForOrganization(
        pool as never,
        orgA.organizationId,
        (draft) => {
          draft.clients = [];
          return draft;
        },
        {
          inTransaction: async () => {
            throw new Error('bump failed');
          },
        }
      )
    ).rejects.toThrow('bump failed');
    expect((await loadLedgerForOrganization(pool as never, orgA.organizationId)).clients).toHaveLength(2);
  });
});
