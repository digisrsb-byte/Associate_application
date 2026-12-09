import { describe, expect, it, vi } from 'vitest';
import { isPlausibleEmailAddress } from '../../src/utils/fieldValidation.ts';
import { compactInr } from '../../src/components/dashboard/ui.tsx';
import { slugifyFieldKey } from '../../src/customFields/validation.ts';
import {
  findGstAliasConflicts,
  withoutConflictedMonths,
} from '../../src/import/gstAliasConflicts.ts';
import { planGstReceived } from '../../src/import/gstReceived.ts';
import {
  classifyDuplicateGroup,
  emptyAudit,
  isAcknowledged,
  makeAckToken,
  maskIdentifier,
  mergeAudits,
  resolveAmounts,
  suggestedMode,
} from '../../src/import/reconcile.ts';
import { recordAuthAuditEvent } from '../../src/db/authAuditStore.ts';
import type { DbPool } from '../../src/db/passwordResetStore.ts';
import type { GstClientRecord } from '../../src/types/ledger.ts';

describe('isPlausibleEmailAddress (S8786 replacement)', () => {
  it('accepts ordinary addresses and rejects malformed / adversarial text', () => {
    expect(isPlausibleEmailAddress('owner@example.com')).toBe(true);
    expect(isPlausibleEmailAddress('  Owner+tag@Example.COM ')).toBe(true);
    expect(isPlausibleEmailAddress('')).toBe(false);
    expect(isPlausibleEmailAddress('no-at-sign')).toBe(false);
    expect(isPlausibleEmailAddress('a@b')).toBe(false);
    expect(isPlausibleEmailAddress(`${'a'.repeat(300)}@x.com`)).toBe(false);
  });
});

describe('compactInr (S8786 trailing-zero trim)', () => {
  it('formats Cr / L / K without trailing zeros', () => {
    expect(compactInr(12_000_000)).toBe('₹1.2 Cr');
    expect(compactInr(150_000)).toBe('₹1.5 L');
    expect(compactInr(2_500)).toBe('₹2.5 K');
    expect(compactInr(999)).toBe('₹999');
    expect(compactInr(Number.NaN)).toBe('₹0');
  });
});

describe('slugifyFieldKey (S8786-safe)', () => {
  it('still produces stable keys for mixed labels', () => {
    expect(slugifyFieldKey('GST Number (Alt)')).toBe('gst_number_alt');
    expect(slugifyFieldKey('2024 plan')).toMatch(/^f_/);
    expect(slugifyFieldKey('___')).toMatch(/^f_/);
  });
});

describe('gstReceived planning', () => {
  it('sets file value for new companies and ignores payment-accounting clients', () => {
    expect(planGstReceived(undefined, 1000).action).toBe('set');
    expect(planGstReceived(undefined, 0).action).toBe('none');

    const paymentsClient = {
      id: 'g1',
      companyName: 'Pay Co',
      userId: 'payuser',
      phone: '',
      referenceNumber: '',
      remark: '',
      totalReceived: 50,
      unallocatedReceived: 10,
      filings: {
        'Apr 2026': {
          month: 'Apr 2026',
          fees: 100,
          interest: 0,
          tax: 0,
          total: 100,
          payments: [
            {
              id: 'p1',
              amount: 40,
              paymentDate: '2026-01-01',
              paymentMode: 'UPI',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        },
      },
      createdAt: '',
      updatedAt: '',
    } as GstClientRecord;

    const plan = planGstReceived(paymentsClient, 999, 'file');
    expect(plan.kind).toBe('payments');
    expect(plan.action).toBe('ignored');
    expect(plan.effective).toBe(0);
    expect(plan.conflict).toBe(false);
  });

  it('flags legacy pool conflicts when file differs from saved', () => {
    const legacy = {
      id: 'g2',
      companyName: 'Legacy Co',
      userId: 'legacy',
      phone: '',
      referenceNumber: '',
      remark: '',
      totalReceived: 100,
      filings: {},
      createdAt: '',
      updatedAt: '',
    } as GstClientRecord;
    const conflict = planGstReceived(legacy, 200, 'keep');
    expect(conflict.conflict).toBe(true);
    expect(conflict.action).toBe('keep');
    const takeFile = planGstReceived(legacy, 200, 'file');
    expect(takeFile.action).toBe('set');
    expect(takeFile.applied).toBe(200);
  });
});

describe('gst alias conflicts', () => {
  it('reports dual-spelling months and strips only touched conflicted filings', () => {
    const ledger = {
      gstClients: [
        {
          id: 'g1',
          companyName: 'Alias Co',
          userId: 'aliasuser',
          phone: '',
          referenceNumber: '',
          remark: '',
          totalReceived: 0,
          filings: {
            'Apr 2024': {
              month: 'Apr 2024',
              fees: 10,
              interest: 0,
              tax: 0,
              total: 10,
            },
            'April 2024': {
              month: 'April 2024',
              fees: 20,
              interest: 0,
              tax: 0,
              total: 20,
            },
          },
          createdAt: '',
          updatedAt: '',
        },
      ],
    };
    const incoming = [
      {
        userId: 'aliasuser',
        companyName: 'Alias Co',
        filings: { 'Apr 2024': { fees: 1 }, 'May 2024': { fees: 2 } },
      },
    ];
    const conflicts = findGstAliasConflicts(ledger, incoming);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].touchedByFile).toBe(true);
    const filtered = withoutConflictedMonths(incoming, conflicts);
    expect(Object.keys(filtered[0].filings)).toEqual(['May 2024']);
  });
});

describe('reconcile helpers', () => {
  it('builds stable ack tokens and masks identifiers', () => {
    const token = makeAckToken('gst_alias_conflict', [1, 2, 'a|b']);
    expect(token).toMatch(/^gst_alias_conflict:[0-9a-f]{8}$/);
    expect(isAcknowledged({ acknowledged: [token] }, token)).toBe(true);
    expect(isAcknowledged({}, token)).toBe(false);
    expect(maskIdentifier('ABCDEFGH')).toContain('•');
  });

  it('classifies duplicate groups and resolves amounts by mode', () => {
    const fields = ['fees', 'received'];
    const bill = ['fees'];
    expect(
      classifyDuplicateGroup(
        [
          { fees: 100, received: 50 },
          { fees: 100, received: 50 },
        ],
        fields,
        bill
      )
    ).toBe('identical');
    expect(
      classifyDuplicateGroup(
        [
          { fees: 100, received: 40 },
          { fees: 100, received: 60 },
        ],
        fields,
        bill
      )
    ).toBe('instalments');
    expect(
      classifyDuplicateGroup(
        [
          { fees: 100, received: 50 },
          { fees: 200, received: 50 },
        ],
        fields,
        bill
      )
    ).toBe('differing');
    expect(suggestedMode('identical')).toBe('unique');
    expect(suggestedMode('instalments')).toBe('instalments');
    const summed = resolveAmounts(
      'sum',
      [
        { fees: 10, received: 1 },
        { fees: 20, received: 2 },
      ],
      fields,
      bill
    );
    expect(summed.fees).toBe(30);
    expect(summed.received).toBe(3);
    const latest = resolveAmounts(
      'latest',
      [
        { fees: 10, received: 1 },
        { fees: 20, received: 2 },
      ],
      fields,
      bill
    );
    expect(latest.fees).toBe(20);
  });

  it('merges empty audits', () => {
    const merged = mergeAudits([emptyAudit(), emptyAudit()]);
    expect(merged.rows).toEqual([]);
    expect(merged.duplicates).toEqual([]);
  });
});

describe('authAuditStore', () => {
  it('inserts a redacted audit row and never throws on query failure', async () => {
    const release = vi.fn();
    const queryCalls: { text: string; values?: unknown[] }[] = [];
    const query = async (text: string, values?: unknown[]) => {
      queryCalls.push({ text, values });
      return {
        rows: [] as Record<string, unknown>[],
        rowCount: 1,
        command: '',
        oid: 0,
        fields: [],
      };
    };
    const pool: DbPool = {
      connect: async () => ({ query, release }),
    };

    await recordAuthAuditEvent(pool, {
      organizationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      actorEmail: ' Owner@Example.com ',
      eventType: 'login_success',
      ip: '127.0.0.1',
      detail: 'x'.repeat(600),
    });
    expect(queryCalls.length).toBeGreaterThan(0);
    const values = queryCalls[0]?.values;
    expect(values).toBeDefined();
    expect(values?.[2]).toBe('owner@example.com');
    expect(String(values?.[5]).length).toBe(500);
    expect(release).toHaveBeenCalled();

    const failing: DbPool = {
      connect: async () => ({
        query: async () => {
          throw new Error('relation missing');
        },
        release: vi.fn(),
      }),
    };
    await expect(
      recordAuthAuditEvent(failing, { eventType: 'logout' })
    ).resolves.toBeUndefined();
  });
});
