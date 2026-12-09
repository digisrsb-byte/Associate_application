import { describe, expect, it } from 'vitest';
import type { ClientRecord } from '../../src/types/ledger.ts';
import {
  canShowItAllYearsControl,
  filterItAllData,
  itAllDataPeriodLabel,
  yearsForItAllDataClient,
} from '../../src/utils/itAllDataFilter.ts';
import {
  resolveItAllDataClients,
  resolvePanSearchSelection,
  selectItAllDataClient,
  shouldAutoOpenItFillingOnPanSearch,
} from '../../src/utils/itAllDataNavigation.ts';
import {
  isWideCandidateSheetName,
  sheetLooksWideYear,
  wideYearFiling,
} from '../../src/import/parseWideYearSheet.ts';
import { summarizeImportIssues } from '../../src/import/customRequiredCheck.ts';
import {
  mimeForSpreadsheetExtension,
  replaceFilenameExtension,
  sheetJsBookType,
} from '../../src/import/spreadsheetFormats.ts';
import { syntheticPan } from '../../src/import/parsePermissiveIt.ts';
import {
  actualItTotals,
  compareTotals,
  expectedItTotals,
} from '../../src/import/commitVerify.ts';
import { directAmount } from '../../src/import/directPayload.ts';
import type { LedgerState } from '../../src/types/ledger.ts';

function client(partial: Partial<ClientRecord> & { id: string; name: string }): ClientRecord {
  return {
    pan: 'ABCDE1234F',
    phone: '',
    referenceNumber: '',
    otherMobiles: '',
    nameVariants: '',
    filings: {},
    createdAt: '',
    updatedAt: '',
    ...partial,
  };
}

describe('parseWideYearSheet helpers', () => {
  it('builds filings for values, blanks, and update-only zeros', () => {
    expect(wideYearFiling(1000, 500)?.fees).toBe(1000);
    expect(wideYearFiling(1000, 500)?.received).toBe(500);
    expect(wideYearFiling('', '')).toBeNull();
    const zero = wideYearFiling(0, 0);
    expect(zero?.updateOnly).toBe(true);
    expect(zero?.fees).toBe(0);
    expect(wideYearFiling('Rs. 1,00,000', 'N/A')?.fees).toBe(100000);
  });

  it('detects wide-year heading layouts and candidate sheet names', () => {
    expect(
      sheetLooksWideYear(['Name', 'PAN', '19-20', 'Recd', '20-21', 'Recd'])
    ).toBe(true);
    expect(sheetLooksWideYear(['Name', 'PAN', 'Fees'])).toBe(false);
    expect(isWideCandidateSheetName('All Data')).toBe(true);
    expect(isWideCandidateSheetName('Client Summary')).toBe(false);
  });
});

describe('IT All Data filter / navigation', () => {
  const a = client({
    id: 'c1',
    name: 'Alpha',
    pan: 'AAAAA1111A',
    filings: {
      'AY 2024-25': {
        assessmentYear: 'AY 2024-25',
        filingDate: '',
        fees: 100,
        received: 40,
        balance: 60,
        paymentType: '',
        paymentReceiveDate: '',
      },
      'AY 2025-26': {
        assessmentYear: 'AY 2025-26',
        filingDate: '',
        fees: 200,
        received: 0,
        balance: 200,
        paymentType: '',
        paymentReceiveDate: '',
      },
    },
  });
  const b = client({ id: 'c2', name: 'Beta', pan: 'BBBBB2222B' });

  it('guards All Years and scopes rows to one client when selected', () => {
    expect(canShowItAllYearsControl(1)).toBe(true);
    expect(canShowItAllYearsControl(2)).toBe(false);
    expect(yearsForItAllDataClient(a, true, 'AY 2024-25')).toEqual([
      'AY 2024-25',
      'AY 2025-26',
    ]);
    expect(yearsForItAllDataClient(a, false, 'AY 2024-25')).toEqual([
      'AY 2024-25',
    ]);

    const main = filterItAllData({
      clients: [a, b],
      showAllYears: true,
      activeYear: 'AY 2024-25',
    });
    expect(main.effectiveShowAllYears).toBe(false);
    // Main list: one Current-FY row per client in scope (All Years forced off).
    expect(main.rows).toHaveLength(2);
    expect(main.rows.every((r) => r.year === 'AY 2024-25')).toBe(true);

    const one = filterItAllData({
      clients: [a],
      showAllYears: true,
      activeYear: 'AY 2024-25',
    });
    expect(one.effectiveShowAllYears).toBe(true);
    expect(one.rows).toHaveLength(2);
    expect(one.totals.totalBilled).toBe(300);
    expect(itAllDataPeriodLabel({
      effectiveShowAllYears: true,
      activeYear: 'AY 2024-25',
      clientName: 'Alpha',
    })).toContain('All years');
  });

  it('resolves selection and PAN search without auto-opening Filling', () => {
    expect(shouldAutoOpenItFillingOnPanSearch()).toBe(false);
    expect(selectItAllDataClient(a, 'list-click')).toEqual({
      clientId: 'c1',
      pan: 'AAAAA1111A',
      name: 'Alpha',
      source: 'list-click',
    });
    expect(
      resolveItAllDataClients({
        allClients: [a, b],
        searchQuery: '',
        selectedClientId: 'c1',
      })
    ).toHaveLength(1);
    expect(
      resolvePanSearchSelection([a, b], 'AAAAA1111A')?.clientId
    ).toBe('c1');
    expect(resolvePanSearchSelection([a, b], 'nope')).toBeNull();
  });
});

describe('custom required check summary + spreadsheet formats', () => {
  it('summarizes import issues with truncation', () => {
    const text = summarizeImportIssues(
      {
        issues: [
          {
            kind: 'required-missing',
            row: 2,
            rows: [2],
            record: 'Alpha',
            field: 'pan',
            message: 'one',
          },
          {
            kind: 'required-missing',
            row: 3,
            rows: [3],
            record: 'Beta',
            field: 'pan',
            message: 'two',
          },
          {
            kind: 'invalid-value',
            row: 4,
            rows: [4],
            record: 'Gamma',
            field: 'fees',
            message: 'three',
          },
        ],
        total: 5,
        truncated: true,
      },
      2
    );
    expect(text).toContain('one');
    expect(text).toContain('…and 3 more');
  });

  it('maps spreadsheet extensions to writers and filenames', () => {
    expect(replaceFilenameExtension('ledger.xlsx', 'xls')).toBe('ledger.xls');
    expect(mimeForSpreadsheetExtension('xlsx')).toContain('spreadsheet');
    expect(sheetJsBookType('csv')).toBe('csv');
  });
});

describe('permissive IT / commit verify / direct payload helpers', () => {
  it('builds synthetic PANs deterministically', () => {
    const a = syntheticPan('Alpha Co');
    const b = syntheticPan('Alpha Co');
    const c = syntheticPan('Beta Co');
    expect(a).toMatch(/^[A-Z]{5}\d{4}[A-Z]$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('computes expected vs actual IT totals and compares them', () => {
    const empty: LedgerState = {
      assessmentYears: ['AY 2024-25'],
      clients: [],
      gstMonths: [],
      gstClients: [],
    };
    const incoming = [
      {
        pan: 'AAAAA1111A',
        filings: {
          'AY 2024-25': { fees: 100, received: 40 },
        },
      },
    ];
    const expected = expectedItTotals(empty, incoming, {
      mode: 'merge',
      onConflict: 'update',
    });
    expect(expected).toEqual({ fees: 100, received: 40 });

    const after: LedgerState = {
      ...empty,
      clients: [
        client({
          id: '1',
          name: 'A',
          pan: 'AAAAA1111A',
          filings: {
            'AY 2024-25': {
              assessmentYear: 'AY 2024-25',
              filingDate: '',
              fees: 100,
              received: 40,
              balance: 60,
              paymentType: '',
              paymentReceiveDate: '',
            },
          },
        }),
      ],
    };
    const actual = actualItTotals(after, incoming);
    expect(compareTotals(expected, actual)).toEqual([]);
    expect(compareTotals(expected, { fees: 99, received: 40 }).length).toBeGreaterThan(0);
  });

  it('parses direct amounts and records invalid cells', () => {
    const problems: string[] = [];
    expect(directAmount(1250.5, problems, 'row 1 fees')).toBe(1250.5);
    expect(directAmount('', problems, 'row 1 fees')).toBe(0);
    expect(directAmount('abc', problems, 'row 1 fees')).toBe(0);
    expect(problems.some((p) => /row 1 fees/.test(p))).toBe(true);
  });
});
