/**
 * IT All Data — year filtering for main list vs one selected client.
 * Pure helpers (unit-tested). No All Clients dropdown; client selection = one client in scope.
 */
import type { ClientRecord, FilingRecord } from '../types/ledger.ts';
import { computeBalance, sortAssessmentYears } from './ledgerUtils.ts';

export interface ItAllDataRow {
  client: ClientRecord;
  year: string;
  filing?: FilingRecord;
  sl: string;
}

export interface ItAllDataFilterInput {
  /** Search-filtered clients from All Data. Length 1 = individual client selected. */
  clients: ClientRecord[];
  /**
   * All Years is only allowed when exactly one client is selected.
   * On the main screen (0 or 2+ clients) this is forced off.
   */
  showAllYears: boolean;
  /** Active assessment year when not in All Years (Current FY / picked year). */
  activeYear: string;
}

export interface ItAllDataFilterResult {
  /** True when exactly one client is in scope (shows Current FY + All Years). */
  singleClientSelected: boolean;
  selectedClient: ClientRecord | null;
  /** Effective All Years after main-screen guard. */
  effectiveShowAllYears: boolean;
  scopedClients: ClientRecord[];
  rows: ItAllDataRow[];
  totals: {
    clientCount: number;
    totalReceived: number;
    outstandingTotal: number;
    totalBilled: number;
    rowCount: number;
  };
}

/** All Years control is only available with one selected client. */
export function canShowItAllYearsControl(clientCount: number): boolean {
  return clientCount === 1;
}

/**
 * Years for one client.
 * - All Years → that client's filing years only
 * - Current FY → active year only
 */
export function yearsForItAllDataClient(
  client: ClientRecord,
  showAllYears: boolean,
  activeYear: string
): string[] {
  if (showAllYears) {
    return sortAssessmentYears(Object.keys(client.filings || {}));
  }
  return activeYear ? [activeYear] : [];
}

function filingAmounts(filing: FilingRecord | undefined): {
  fees: number;
  received: number;
  balance: number;
} {
  if (!filing) return { fees: 0, received: 0, balance: 0 };
  const fees = Math.max(0, Number(filing.fees) || 0);
  const received = Math.max(0, Number(filing.received) || 0);
  const balance =
    typeof filing.balance === 'number' && !Number.isNaN(filing.balance)
      ? Math.max(0, filing.balance)
      : computeBalance(fees, received);
  return { fees, received, balance };
}

/**
 * Main screen (not one client): Current FY rows for every client in `clients`.
 * One client selected: Current FY or All Years for that client only — never mixes others.
 */
export function filterItAllData({
  clients,
  showAllYears,
  activeYear,
}: ItAllDataFilterInput): ItAllDataFilterResult {
  const singleClientSelected = clients.length === 1;
  const selectedClient = singleClientSelected ? clients[0] : null;
  const effectiveShowAllYears = singleClientSelected && showAllYears;
  const scopedClients = clients;

  const rows: ItAllDataRow[] = [];
  let totalReceived = 0;
  let outstandingTotal = 0;
  let totalBilled = 0;

  scopedClients.forEach((client, clientIndex) => {
    const years = yearsForItAllDataClient(
      client,
      effectiveShowAllYears,
      activeYear
    );
    years.forEach((year, yearIndex) => {
      const filing = year ? client.filings?.[year] : undefined;
      const { fees, received, balance } = filingAmounts(filing);
      totalBilled += fees;
      totalReceived += received;
      outstandingTotal += balance;
      rows.push({
        client,
        year,
        filing,
        sl: effectiveShowAllYears
          ? String(yearIndex + 1)
          : String(clientIndex + 1),
      });
    });
  });

  return {
    singleClientSelected,
    selectedClient,
    effectiveShowAllYears,
    scopedClients,
    rows,
    totals: {
      clientCount: scopedClients.length,
      totalReceived,
      outstandingTotal,
      totalBilled,
      rowCount: rows.length,
    },
  };
}

export function itAllDataPeriodLabel(args: {
  effectiveShowAllYears: boolean;
  activeYear: string;
  clientName?: string | null;
}): string {
  const { effectiveShowAllYears, activeYear, clientName } = args;
  if (effectiveShowAllYears) {
    return clientName ? `All years · ${clientName}` : 'All years';
  }
  return activeYear || '—';
}
