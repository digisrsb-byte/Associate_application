/**
 * Server-side glue for the required / invalid custom-field check of an Excel import.
 *
 * Builds the list of applicable records (what the import would create, update or
 * keep) and the values already stored for the ones that exist, then runs the pure
 * checker. Read-only: it never writes a ledger or custom-field value.
 */
import type { CustomEntityType, CustomFieldDefinition } from '../customFields/types.ts';
import { extractLedgerRefs } from '../customFields/recordKeys.ts';
import type { CustomFieldsService } from '../customFields/service.ts';
import type { LedgerState } from '../types/ledger.ts';
import { importEntityTypes, type CustomImportDomain, type CustomImportDraft, type CustomImportRow } from './customColumnImport.ts';
import { checkCustomImport, type ImportCheckResult, type ImportTarget } from './customRequiredCheck.ts';

interface FilingLike {
  updateOnly?: boolean;
  [key: string]: unknown;
}

/**
 * Filings the import would create or update. A filing that already exists and is
 * kept by "skip existing", and a zero-only placeholder (`updateOnly`) for a filing
 * that does not exist, are not applicable: the import writes nothing for them.
 */
function applicablePeriods(
  filings: Record<string, FilingLike> | undefined,
  existing: Record<string, unknown> | undefined,
  onConflict: 'update' | 'skip'
): string[] {
  const out: string[] = [];
  for (const [period, f] of Object.entries(filings ?? {})) {
    const has = Boolean(existing?.[period]);
    if (onConflict === 'skip' && has) continue;
    if (f?.updateOnly && !has) continue;
    out.push(period);
  }
  return out;
}

export function itImportTargets(
  clients: Array<{ pan: string; name?: string; filings: Record<string, FilingLike> }>,
  ledger: LedgerState,
  onConflict: 'update' | 'skip',
  label: (c: { pan: string; name?: string }, index: number) => string = () => ''
): ImportTarget[] {
  const byPan = new Map(ledger.clients.map((c) => [c.pan.toUpperCase(), c]));
  return clients.map((c, i) => ({
    parent: c.pan.toUpperCase(),
    label: label(c, i),
    position: i + 1,
    periods: applicablePeriods(c.filings, byPan.get(c.pan.toUpperCase())?.filings as Record<string, unknown> | undefined, onConflict),
  }));
}

export function gstImportTargets(
  companies: Array<{ userId: string; companyName?: string; filings: Record<string, FilingLike> }>,
  ledger: LedgerState,
  onConflict: 'update' | 'skip',
  label: (c: { userId: string; companyName?: string }, index: number) => string = () => ''
): ImportTarget[] {
  const byUser = new Map(ledger.gstClients.map((g) => [g.userId.toLowerCase(), g]));
  return companies.map((c, i) => ({
    parent: c.userId.toLowerCase(),
    label: label(c, i),
    position: i + 1,
    periods: applicablePeriods(c.filings, byUser.get(c.userId.toLowerCase())?.filings as Record<string, unknown> | undefined, onConflict),
  }));
}

export async function evaluateCustomImportChecks(args: {
  service: Pick<CustomFieldsService, 'listDefinitions' | 'listValuesForEntity'>;
  domain: CustomImportDomain;
  ledger: LedgerState;
  draft: CustomImportDraft | null;
  rows: CustomImportRow[];
  targets: ImportTarget[];
  definitions?: CustomFieldDefinition[];
}): Promise<ImportCheckResult> {
  const definitions = args.definitions ?? (await args.service.listDefinitions({ includeArchived: true }));
  const types = importEntityTypes(args.domain);
  const requiredTypes = new Set<CustomEntityType>(
    definitions
      .filter((d) => d.status === 'active' && d.config.required === true)
      .map((d) => d.entityType)
      .filter((t) => t === types.parent || t === types.period)
  );

  // Values already stored for records that exist (only fetched when something is required).
  const stored = new Map<string, Record<string, unknown>>();
  if (requiredTypes.size > 0) {
    const index = extractLedgerRefs(args.ledger);
    for (const entityType of requiredTypes) {
      for (const rec of await args.service.listValuesForEntity(entityType, index)) {
        stored.set(`${entityType}\u0001${rec.parentKey}\u0001${rec.periodLabel ?? ''}`, rec.values);
      }
    }
  }
  const idOf = new Map<string, string>();
  if (args.domain === 'it') for (const c of args.ledger.clients) idOf.set(c.pan.toUpperCase(), c.id);
  else for (const g of args.ledger.gstClients) idOf.set(g.userId.toLowerCase(), g.id);

  return checkCustomImport({
    domain: args.domain,
    definitions,
    draft: args.draft,
    rows: args.rows,
    targets: args.targets,
    stored: (entityType, parent, period) => {
      const id = idOf.get(parent);
      return id ? stored.get(`${entityType}\u0001${id}\u0001${period ?? ''}`) : undefined;
    },
  });
}
