import {
  fieldsForDomain,
  type FieldDef,
  type ImportDomain,
} from './fieldCatalog.ts';

/** Map of target field key → Excel heading (exact heading text from sheet). */
export type ColumnMapping = Record<string, string | null>;

export type MappingSuggestion = {
  mapping: ColumnMapping;
  unmappedHeadings: string[];
  missingRequired: string[];
  fingerprint: string;
};

function norm(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Word list of a heading: lower-case, punctuation removed. */
function tokens(h: string): string[] {
  return norm(h)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * True when the field must not claim this heading on a loose match because
 * the heading names something else (e.g. "Amount Recd" is never a fees column,
 * "Total Fees" is never the GST total).
 */
function isExcluded(field: FieldDef, heading: string): boolean {
  if (!field.excludeTokens?.length) return false;
  const t = new Set(tokens(heading));
  return field.excludeTokens.some((x) => t.has(x));
}

/** Exact (normalised) alias match. */
function matchExact(
  headings: string[],
  field: FieldDef,
  used: Set<string>
): string | null {
  const byNorm = new Map(headings.map((h) => [norm(h), h]));
  for (const alias of [...field.aliases, ...(field.exactAliases ?? [])]) {
    const hit = byNorm.get(norm(alias));
    if (hit && !used.has(hit)) return hit;
  }
  return null;
}

/**
 * "Contains" alias match. When several aliases of the field match, the
 * longest (most specific) alias wins, and `claimed` lets the caller know how
 * specific the winning match was.
 */
function matchContains(
  headings: string[],
  field: FieldDef,
  used: Set<string>
): { heading: string; aliasLength: number } | null {
  let best: { heading: string; aliasLength: number } | null = null;
  for (const alias of field.aliases) {
    const a = norm(alias);
    for (const h of headings) {
      if (used.has(h) || isExcluded(field, h)) continue;
      if (norm(h).includes(a) && (!best || a.length > best.aliasLength)) {
        best = { heading: h, aliasLength: a.length };
      }
    }
  }
  return best;
}

/** Truncated Excel headers (e.g. "Filing da", "Amou", "Balanc", "Passwards"). */
function matchTruncated(
  headings: string[],
  field: FieldDef,
  used: Set<string>
): string | null {
  for (const alias of field.aliases) {
    const a = norm(alias);
    if (a.length < 3) continue;
    for (const h of headings) {
      if (used.has(h) || isExcluded(field, h)) continue;
      const hn = norm(h);
      if (hn.length < 3) continue;
      if (a.startsWith(hn) || hn.startsWith(a)) return h;
    }
  }
  return null;
}

/**
 * Three global passes, so a heading that is an exact alias of one field can
 * never be taken by another field's looser match (e.g. "Total Recd" must go to
 * totalReceived, not to `total` just because it contains the word "total"):
 *   1. exact alias matches, across ALL fields;
 *   2. "contains" matches, most specific alias first, across all fields;
 *   3. truncated-header (prefix) matches.
 */
export function suggestColumnMapping(
  domain: ImportDomain,
  headings: string[]
): MappingSuggestion {
  const fields = fieldsForDomain(domain);
  const mapping: ColumnMapping = {};
  const used = new Set<string>();
  for (const field of fields) mapping[field.key] = null;

  for (const field of fields) {
    const hit = matchExact(headings, field, used);
    if (hit) {
      mapping[field.key] = hit;
      used.add(hit);
    }
  }

  // Contains pass: repeatedly take the single most specific remaining match
  // (longest alias; ties broken by field order).
  for (;;) {
    let pick: {
      field: FieldDef;
      heading: string;
      aliasLength: number;
    } | null = null;
    for (const field of fields) {
      if (mapping[field.key]) continue;
      const m = matchContains(headings, field, used);
      if (m && (!pick || m.aliasLength > pick.aliasLength)) {
        pick = { field, heading: m.heading, aliasLength: m.aliasLength };
      }
    }
    if (!pick) break;
    mapping[pick.field.key] = pick.heading;
    used.add(pick.heading);
  }

  for (const field of fields) {
    if (mapping[field.key]) continue;
    const hit = matchTruncated(headings, field, used);
    if (hit) {
      mapping[field.key] = hit;
      used.add(hit);
    }
  }

  const mapped = new Set(
    Object.values(mapping).filter((v): v is string => Boolean(v))
  );
  const unmappedHeadings = headings.filter((h) => !mapped.has(h));
  const missingRequired = fields
    .filter((f) => f.required && !mapping[f.key])
    .map((f) => f.key);

  return {
    mapping,
    unmappedHeadings,
    missingRequired,
    fingerprint: mappingFingerprint(mapping),
  };
}

export function mappingFingerprint(mapping: ColumnMapping): string {
  const keys = Object.keys(mapping).sort((a, b) => a.localeCompare(b));
  return keys.map((k) => `${k}=${mapping[k] ?? ''}`).join('|');
}

export function validateMapping(
  domain: ImportDomain,
  mapping: ColumnMapping,
  headings: string[]
): { ok: true } | { ok: false; errors: string[] } {
  const fields = fieldsForDomain(domain);
  const headingSet = new Set(headings);
  const errors: string[] = [];
  for (const f of fields) {
    const h = mapping[f.key];
    if (f.required && !h) {
      errors.push(`Required field "${f.label}" is not mapped.`);
    }
    if (h && !headingSet.has(h)) {
      errors.push(`Mapped heading "${h}" for "${f.label}" is not on the sheet.`);
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true };
}

export function unmappedSourceHeadings(
  headings: string[],
  mapping: ColumnMapping
): string[] {
  const mapped = new Set(
    Object.values(mapping).filter((v): v is string => Boolean(v))
  );
  return headings.filter((h) => !mapped.has(h));
}
