/**
 * GST companies that already hold ONE month under TWO spellings ("Apr 2024" and "April 2024").
 *
 * That is two separate financial entries for the same month. An import must never pick one,
 * add them or delete one: such months are reported, left exactly as saved, and the file's row
 * for that month is not imported until the ledger is corrected by a person.
 *
 * Pure, no I/O.
 */
import type { LedgerState } from '../types/ledger.ts';
import { canonicalGstMonthKey, gstMonthAliasGroups } from './periods.ts';

export type GstAliasConflict = {
  userId: string;
  company: string;
  /** Canonical month ("Apr 2024"). */
  month: string;
  /** The spellings stored on the company. */
  keys: string[];
  /** The file carries a row for this month (so the import would have to pick one entry). */
  touchedByFile: boolean;
};

type IncomingForAlias = { userId: string; companyName?: string; filings: Record<string, unknown> };

export function findGstAliasConflicts(
  ledger: Pick<LedgerState, 'gstClients'>,
  companies: IncomingForAlias[]
): GstAliasConflict[] {
  const byUser = new Map(ledger.gstClients.map((c) => [c.userId.toLowerCase(), c] as const));
  const out: GstAliasConflict[] = [];
  const seen = new Set<string>();
  for (const inc of companies) {
    const uk = inc.userId.toLowerCase();
    if (seen.has(uk)) continue;
    seen.add(uk);
    const existing = byUser.get(uk);
    if (!existing) continue;
    const groups = gstMonthAliasGroups(existing.filings);
    if (groups.length === 0) continue;
    const touched = new Set(Object.keys(inc.filings).map((m) => canonicalGstMonthKey(m)));
    for (const g of groups) {
      out.push({
        userId: existing.userId,
        company: existing.companyName,
        month: g.month,
        keys: g.keys,
        touchedByFile: touched.has(g.month),
      });
    }
  }
  return out;
}

/** The payload without the months that sit in a conflict (those rows are not imported). */
export function withoutConflictedMonths<T extends IncomingForAlias>(
  companies: T[],
  conflicts: GstAliasConflict[]
): T[] {
  const blocked = new Set(
    conflicts.filter((c) => c.touchedByFile).map((c) => `${c.userId.toLowerCase()}\u0001${c.month}`)
  );
  if (blocked.size === 0) return companies;
  return companies.map((c) => {
    const uk = c.userId.toLowerCase();
    const filings: Record<string, unknown> = {};
    for (const [m, f] of Object.entries(c.filings)) {
      if (blocked.has(`${uk}\u0001${canonicalGstMonthKey(m)}`)) continue;
      filings[m] = f;
    }
    return { ...c, filings } as T;
  });
}
