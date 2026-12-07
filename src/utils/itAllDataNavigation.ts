/**
 * IT All Data — one shared client-selection + Filling navigation policy.
 * List click and PAN search both resolve through the same helpers.
 */
import type { ClientRecord } from '../types/ledger.ts';
import { getNextAssessmentYear, sortAssessmentYears } from './ledgerUtils.ts';
import { matchesItClientSearch } from './recordSearch.ts';

export type ItAllDataSelectionSource = 'list-click' | 'pan-search';

/** Result of the shared client-selection handler (never opens Filling). */
export type ItAllDataClientSelection = {
  clientId: string;
  pan: string;
  name: string;
  source: ItAllDataSelectionSource;
};

/**
 * Always false: selecting a client (list or PAN) stays on All Data.
 * Filling opens only via the Filling button.
 */
export function shouldAutoOpenItFillingOnPanSearch(): boolean {
  return false;
}

/**
 * Shared selection handler payload for list click and PAN search.
 * Both sources produce the same shape so one details view can consume it.
 */
export function selectItAllDataClient(
  client: ClientRecord,
  source: ItAllDataSelectionSource
): ItAllDataClientSelection {
  return {
    clientId: client.id,
    pan: client.pan || '',
    name: client.name || '',
    source,
  };
}

/**
 * Resolve which clients the All Data table should show.
 * - selectedClientId set → that client only (common details view)
 * - else search matches → search pool (main list, or 1 match before sync)
 * - else all clients
 */
export function resolveItAllDataClients(args: {
  allClients: ClientRecord[];
  searchQuery: string;
  selectedClientId: string | null;
  /** Optional extra search match (custom-field values). */
  extraMatch?: (client: ClientRecord, normalizedQuery: string) => boolean;
}): ClientRecord[] {
  const { allClients, searchQuery, selectedClientId, extraMatch } = args;

  if (selectedClientId) {
    const selected = allClients.find((c) => c.id === selectedClientId);
    return selected ? [selected] : [];
  }

  const q = searchQuery.trim();
  if (!q) return allClients;
  return allClients.filter((c) => matchesItClientSearch(c, q, extraMatch));
}

/**
 * When search uniquely matches one client, mirror list-click selection.
 * Returns null when main list should stay (0 or 2+ matches).
 */
export function resolvePanSearchSelection(
  allClients: ClientRecord[],
  searchQuery: string,
  extraMatch?: (client: ClientRecord, normalizedQuery: string) => boolean
): ItAllDataClientSelection | null {
  const q = searchQuery.trim();
  if (!q) return null;
  const matches = allClients.filter((c) => matchesItClientSearch(c, q, extraMatch));
  if (matches.length !== 1) return null;
  return selectItAllDataClient(matches[0], 'pan-search');
}

/**
 * True when All Data is in the common single-client details view.
 */
export function isItAllDataClientDetailsView(
  selectedClientId: string | null
): boolean {
  return Boolean(selectedClientId);
}

export function resolveExplicitItFillingYear(
  client: ClientRecord,
  availableYears: string[]
): string {
  const clientYears = sortAssessmentYears(Object.keys(client.filings || {}));
  return getNextAssessmentYear(
    clientYears.length ? clientYears : availableYears
  );
}

export function buildItFillingNavigationContext(args: {
  client: ClientRecord;
  year: string;
  searchQuery: string;
  selectedClientId: string | null;
}): {
  clientId: string;
  pan: string;
  year: string;
  searchQuery: string;
  selectedClientId: string | null;
} {
  return {
    clientId: args.client.id,
    pan: args.client.pan || '',
    year: args.year,
    searchQuery: args.searchQuery,
    selectedClientId: args.selectedClientId ?? args.client.id,
  };
}
