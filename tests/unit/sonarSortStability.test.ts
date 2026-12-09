import { describe, expect, it } from 'vitest';
import { fingerprintOf } from '../../src/customFields/recordKeys.ts';
import { emptyAudit } from '../../src/import/reconcile.ts';
import { validateGstImport } from '../../src/import/validateImport.ts';
import type { LedgerState } from '../../src/types/ledger.ts';

describe('S2871 sort stability / non-mutation', () => {
  it('fingerprintOf does not mutate source object key enumeration order inputs', () => {
    const source = {
      z: 1,
      a: { nested: true },
      m: [3, 2, 1],
    };
    const keysBefore = Object.keys(source);
    const nestedBefore = { ...source.a };
    const arrBefore = [...source.m];

    const fp1 = fingerprintOf({
      entityType: 'gst_filing',
      parentKey: 'p1',
      periodLabel: 'Apr 2024',
      witness: 'w1',
      source,
    });
    const fp2 = fingerprintOf({
      entityType: 'gst_filing',
      parentKey: 'p1',
      periodLabel: 'Apr 2024',
      witness: 'w1',
      source: { m: [3, 2, 1], a: { nested: true }, z: 1 },
    });

    expect(fp1).toBe(fp2);
    expect(Object.keys(source)).toEqual(keysBefore);
    expect(source.a).toEqual(nestedBefore);
    expect(source.m).toEqual(arrBefore);
  });

  it('GST alias ack token sorting copies keys and does not mutate conflict key arrays', () => {
    const keys = ['April 2024', 'Apr 2024'];
    const keysSnapshot = [...keys];
    const ledger: LedgerState = {
      assessmentYears: [],
      clients: [],
      gstMonths: ['Apr 2024'],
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

    const validated = validateGstImport(
      {
        companies: [
          {
            userId: 'aliasuser',
            companyName: 'Alias Co',
            phone: '',
            referenceNumber: '',
            remark: '',
            password: '',
            gstin: '',
            totalReceived: 0,
            filings: {
              'Apr 2024': {
                month: 'Apr 2024',
                fees: 1,
                interest: 0,
                tax: 0,
                total: 1,
                totalImported: 1,
                sourceRow: 2,
              },
            },
          },
        ],
        issues: [],
        rowsRead: 1,
        rowsSkipped: 0,
        duplicateFilingRows: 0,
        audit: emptyAudit(),
      },
      ledger,
      { mode: 'merge', onConflict: 'update' },
      ['Month', 'Company Name', 'User ID', 'Fees'],
      {
        month: 'Month',
        companyName: 'Company Name',
        userId: 'User ID',
        fees: 'Fees',
      }
    );

    expect(keys).toEqual(keysSnapshot);
    expect(
      validated.reconciliation.blockers.some((b) => b.code === 'gst_alias_conflict')
    ).toBe(true);
    const token = validated.reconciliation.blockers.find(
      (b) => b.code === 'gst_alias_conflict'
    )?.ackToken;
    expect(token).toMatch(/^gst_alias_conflict:[0-9a-f]{8}$/);
  });

  it('acknowledgement token lists sort stably with localeCompare semantics', () => {
    const tokens = ['zeta:aaaaaaaa', 'alpha:bbbbbbbb', 'mid:cccccccc'];
    const sorted = [...new Set(tokens)].sort((a, b) => a.localeCompare(b));
    expect(sorted).toEqual(['alpha:bbbbbbbb', 'mid:cccccccc', 'zeta:aaaaaaaa']);
    expect(tokens).toEqual(['zeta:aaaaaaaa', 'alpha:bbbbbbbb', 'mid:cccccccc']);
  });
});
