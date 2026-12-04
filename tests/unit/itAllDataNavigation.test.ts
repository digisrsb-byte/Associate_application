import { describe, expect, it } from 'vitest';
import type { ClientRecord } from '../../src/types/ledger.ts';
import {
  buildItFillingNavigationContext,
  isItAllDataClientDetailsView,
  resolveExplicitItFillingYear,
  resolveItAllDataClients,
  resolvePanSearchSelection,
  selectItAllDataClient,
  shouldAutoOpenItFillingOnPanSearch,
} from '../../src/utils/itAllDataNavigation.ts';
import { filterItAllData } from '../../src/utils/itAllDataFilter.ts';

function client(
  id: string,
  name: string,
  pan: string,
  years: string[]
): ClientRecord {
  const filings: ClientRecord['filings'] = {};
  for (const year of years) {
    filings[year] = {
      assessmentYear: year,
      filingDate: '2025-08-01',
      fees: id === 'a' ? 12000 : 8000,
      received: id === 'a' ? 4000 : 8000,
      balance: id === 'a' ? 8000 : 0,
      paymentType: 'GPay',
      paymentReceiveDate: '2025-08-02',
    };
  }
  return {
    id,
    name,
    pan,
    phone: '9876500000',
    referenceNumber: '',
    filings,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
}

const clientA = client('a', 'Client A', 'AAAAA1001A', [
  'AY 2024-25',
  'AY 2025-26',
]);
const clientB = client('b', 'Client B', 'BBBBB1002B', [
  'AY 2023-24',
  'AY 2025-26',
]);
const allClients = [clientA, clientB];
const CURRENT = 'AY 2025-26';

describe('shared client selection (list click + PAN search)', () => {
  it('list click and PAN search produce the same selection payload for Client A', () => {
    const fromClick = selectItAllDataClient(clientA, 'list-click');
    const fromSearch = resolvePanSearchSelection(allClients, 'AAAAA1001A');
    expect(fromSearch).not.toBeNull();
    expect(fromClick.clientId).toBe(fromSearch!.clientId);
    expect(fromClick.pan).toBe(fromSearch!.pan);
    expect(fromClick.name).toBe(fromSearch!.name);
    expect(fromClick.source).toBe('list-click');
    expect(fromSearch!.source).toBe('pan-search');
  });

  it('both methods open the same All Data details clients array', () => {
    const fromClick = selectItAllDataClient(clientA, 'list-click');
    const fromSearch = resolvePanSearchSelection(allClients, 'AAAAA1001A')!;

    const clickClients = resolveItAllDataClients({
      allClients,
      searchQuery: fromClick.pan,
      selectedClientId: fromClick.clientId,
    });
    const searchClients = resolveItAllDataClients({
      allClients,
      searchQuery: 'AAAAA1001A',
      selectedClientId: fromSearch.clientId,
    });

    expect(clickClients).toEqual(searchClients);
    expect(clickClients).toHaveLength(1);
    expect(clickClients[0].id).toBe('a');
    expect(isItAllDataClientDetailsView(fromClick.clientId)).toBe(true);
  });

  it('both methods show identical Current FY records and totals', () => {
    const selection = selectItAllDataClient(clientA, 'list-click');
    const viaClick = filterItAllData({
      clients: resolveItAllDataClients({
        allClients,
        searchQuery: selection.pan,
        selectedClientId: selection.clientId,
      }),
      showAllYears: false,
      activeYear: CURRENT,
    });
    const viaSearch = filterItAllData({
      clients: resolveItAllDataClients({
        allClients,
        searchQuery: 'AAAAA1001A',
        selectedClientId: resolvePanSearchSelection(allClients, 'AAAAA1001A')!
          .clientId,
      }),
      showAllYears: false,
      activeYear: CURRENT,
    });

    expect(viaClick.rows).toEqual(viaSearch.rows);
    expect(viaClick.totals).toEqual(viaSearch.totals);
    expect(viaClick.totals.totalReceived).toBe(4000);
    expect(viaClick.totals.outstandingTotal).toBe(8000);
  });

  it('both methods show identical All Years records and totals', () => {
    const id = selectItAllDataClient(clientA, 'list-click').clientId;
    const viaClick = filterItAllData({
      clients: resolveItAllDataClients({
        allClients,
        searchQuery: 'AAAAA1001A',
        selectedClientId: id,
      }),
      showAllYears: true,
      activeYear: CURRENT,
    });
    const viaSearch = filterItAllData({
      clients: [clientA],
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(viaClick.effectiveShowAllYears).toBe(true);
    expect(viaClick.rows.map((r) => r.year)).toEqual(
      viaSearch.rows.map((r) => r.year)
    );
    expect(viaClick.totals.totalReceived).toBe(viaSearch.totals.totalReceived);
    expect(viaClick.rows.every((r) => r.client.id === 'a')).toBe(true);
    expect(viaClick.rows.some((r) => r.client.id === 'b')).toBe(false);
  });
});

describe('main list vs details + Filling', () => {
  it('main screen (no selection) lists all clients for Current FY only', () => {
    const main = resolveItAllDataClients({
      allClients,
      searchQuery: '',
      selectedClientId: null,
    });
    expect(main).toHaveLength(2);
    expect(isItAllDataClientDetailsView(null)).toBe(false);
    expect(shouldAutoOpenItFillingOnPanSearch()).toBe(false);
  });

  it('PAN search does not auto-open Filling', () => {
    const sel = resolvePanSearchSelection(allClients, 'BBBBB1002B');
    expect(sel?.clientId).toBe('b');
    expect(shouldAutoOpenItFillingOnPanSearch()).toBe(false);
  });

  it('explicit Filling preserves identity; restore keeps same details view', () => {
    const selection = selectItAllDataClient(clientA, 'pan-search');
    const year = resolveExplicitItFillingYear(clientA, [
      'AY 2024-25',
      'AY 2025-26',
    ]);
    const ctx = buildItFillingNavigationContext({
      client: clientA,
      year,
      searchQuery: selection.pan,
      selectedClientId: selection.clientId,
    });
    expect(ctx.pan).toBe('AAAAA1001A');
    expect(ctx.selectedClientId).toBe('a');

    const restored = resolveItAllDataClients({
      allClients,
      searchQuery: ctx.searchQuery,
      selectedClientId: ctx.selectedClientId,
    });
    expect(restored).toHaveLength(1);
    expect(restored[0].pan).toBe('AAAAA1001A');
    const view = filterItAllData({
      clients: restored,
      showAllYears: true,
      activeYear: CURRENT,
    });
    expect(view.singleClientSelected).toBe(true);
    expect(view.rows.every((r) => r.client.id === 'a')).toBe(true);
  });
});
