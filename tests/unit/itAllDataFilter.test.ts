import { describe, expect, it } from 'vitest';
import type { ClientRecord, FilingRecord } from '../../src/types/ledger.ts';
import {
  canShowItAllYearsControl,
  filterItAllData,
  itAllDataPeriodLabel,
  yearsForItAllDataClient,
} from '../../src/utils/itAllDataFilter.ts';

function filing(
  year: string,
  fees: number,
  received: number
): FilingRecord {
  return {
    assessmentYear: year,
    filingDate: '2025-08-01',
    fees,
    received,
    balance: Math.max(0, fees - received),
    paymentType: 'GPay',
    paymentReceiveDate: received > 0 ? '2025-08-02' : '',
  };
}

function client(
  id: string,
  name: string,
  filings: Record<string, FilingRecord>
): ClientRecord {
  return {
    id,
    name,
    pan: `${id.toUpperCase().padEnd(5, 'X').slice(0, 5)}1234A`,
    phone: '9876500000',
    referenceNumber: '',
    filings,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
}

const CURRENT = 'AY 2025-26';

const clientA = client('a', 'Client A', {
  'AY 2024-25': filing('AY 2024-25', 10000, 10000),
  'AY 2025-26': filing('AY 2025-26', 12000, 4000),
});

const clientB = client('b', 'Client B', {
  'AY 2023-24': filing('AY 2023-24', 5000, 0),
  'AY 2025-26': filing('AY 2025-26', 8000, 8000),
});

const clients = [clientA, clientB];

describe('canShowItAllYearsControl', () => {
  it('hides All Years on the main screen (0 or 2+ clients)', () => {
    expect(canShowItAllYearsControl(0)).toBe(false);
    expect(canShowItAllYearsControl(2)).toBe(false);
    expect(canShowItAllYearsControl(30)).toBe(false);
  });

  it('shows All Years only when one client is selected', () => {
    expect(canShowItAllYearsControl(1)).toBe(true);
  });
});

describe('yearsForItAllDataClient', () => {
  it('Current FY returns only the active year', () => {
    expect(yearsForItAllDataClient(clientA, false, CURRENT)).toEqual([CURRENT]);
  });

  it('All Years returns every filing year for that client only', () => {
    expect(yearsForItAllDataClient(clientA, true, CURRENT)).toEqual([
      'AY 2024-25',
      'AY 2025-26',
    ]);
  });
});

describe('filterItAllData — main screen', () => {
  it('main screen + Current FY → current year rows for all clients in list', () => {
    const result = filterItAllData({
      clients,
      showAllYears: false,
      activeYear: CURRENT,
    });
    expect(result.singleClientSelected).toBe(false);
    expect(result.effectiveShowAllYears).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((r) => [r.client.id, r.year])).toEqual([
      ['a', CURRENT],
      ['b', CURRENT],
    ]);
    expect(result.totals.totalReceived).toBe(12000);
    expect(result.totals.outstandingTotal).toBe(8000);
  });

  it('main screen ignores All Years request (never mixes years across all clients)', () => {
    const result = filterItAllData({
      clients,
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(result.effectiveShowAllYears).toBe(false);
    expect(result.rows.every((r) => r.year === CURRENT)).toBe(true);
    expect(result.rows).toHaveLength(2);
  });
});

describe('filterItAllData — individual client', () => {
  it('Client A + Current FY → only A current year', () => {
    const result = filterItAllData({
      clients: [clientA],
      showAllYears: false,
      activeYear: CURRENT,
    });
    expect(result.singleClientSelected).toBe(true);
    expect(canShowItAllYearsControl(result.scopedClients.length)).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].client.id).toBe('a');
    expect(result.rows[0].year).toBe(CURRENT);
    expect(result.totals.totalReceived).toBe(4000);
    expect(result.totals.outstandingTotal).toBe(8000);
  });

  it('Client A + All Years → all years of A only (no Client B)', () => {
    const result = filterItAllData({
      clients: [clientA],
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(result.effectiveShowAllYears).toBe(true);
    expect(result.rows.map((r) => r.year)).toEqual([
      'AY 2024-25',
      'AY 2025-26',
    ]);
    expect(result.rows.every((r) => r.client.id === 'a')).toBe(true);
    expect(result.totals.totalReceived).toBe(14000);
    expect(result.totals.outstandingTotal).toBe(8000);
  });

  it('Client B + Current FY / All Years never includes Client A', () => {
    const current = filterItAllData({
      clients: [clientB],
      showAllYears: false,
      activeYear: CURRENT,
    });
    const allYears = filterItAllData({
      clients: [clientB],
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(current.rows.every((r) => r.client.id === 'b')).toBe(true);
    expect(allYears.rows.every((r) => r.client.id === 'b')).toBe(true);
    expect(allYears.rows.map((r) => r.year)).toEqual([
      'AY 2023-24',
      'AY 2025-26',
    ]);
  });

  it('switching Current FY ↔ All Years refreshes totals for that client', () => {
    const current = filterItAllData({
      clients: [clientA],
      showAllYears: false,
      activeYear: CURRENT,
    });
    const allYears = filterItAllData({
      clients: [clientA],
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(current.totals.totalReceived).toBe(4000);
    expect(allYears.totals.totalReceived).toBe(14000);
    expect(current.totals.outstandingTotal).toBe(8000);
    expect(allYears.totals.outstandingTotal).toBe(8000);
  });

  it('returning to main screen (multiple clients) drops All Years totals scope', () => {
    const individual = filterItAllData({
      clients: [clientA],
      showAllYears: true,
      activeYear: CURRENT,
    });
    const main = filterItAllData({
      clients,
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(individual.effectiveShowAllYears).toBe(true);
    expect(main.effectiveShowAllYears).toBe(false);
    expect(main.totals.totalReceived).toBe(12000);
  });
});

describe('itAllDataPeriodLabel', () => {
  it('labels main Current FY vs client All Years', () => {
    expect(
      itAllDataPeriodLabel({
        effectiveShowAllYears: false,
        activeYear: CURRENT,
      })
    ).toBe(CURRENT);
    expect(
      itAllDataPeriodLabel({
        effectiveShowAllYears: true,
        activeYear: CURRENT,
        clientName: 'Client A',
      })
    ).toBe('All years · Client A');
  });
});
