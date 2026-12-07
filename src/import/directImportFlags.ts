/**
 * Validation of the optional "blank vs. typed zero" hints that the direct
 * import routes (/api/import/it, /api/import/gst) accept from the browser
 * parsers.
 *
 * A filing may carry `blankFields`: the amount fields that were empty / absent
 * in the source row. Anything listed keeps the saved value on update; anything
 * NOT listed is an explicit value (including a typed 0) and overwrites.
 * When `blankFields` is missing or malformed the hint is dropped (returns
 * undefined) and the apply step falls back to its conservative rule
 * (0 is treated as blank), so a client that does not send hints can never
 * erase saved amounts.
 */

/**
 * IT fields a direct-route client may flag as blank. Amounts need the flag
 * (0 vs blank is otherwise ambiguous); paymentType needs it because the All
 * Data parser derives a placeholder ("Pending") when the cell is empty.
 * Empty dates / text are always treated as blank by the apply step.
 */
export const IT_AMOUNT_FIELDS = ['fees', 'received', 'paymentType'] as const;
export const GST_CHARGE_FIELDS = ['fees', 'interest', 'tax'] as const;

export function readBlankFields<T extends string>(
  raw: unknown,
  allowed: readonly T[]
): T[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const allow = new Set<string>(allowed);
  const out: T[] = [];
  for (const v of raw) {
    if (typeof v === 'string' && allow.has(v) && !out.includes(v as T)) {
      out.push(v as T);
    }
  }
  return out;
}

/** `updateOnly` is honoured only as a literal boolean true. */
export function readUpdateOnly(raw: unknown): boolean {
  return raw === true;
}

/**
 * Flags to forward for one IT filing received by /api/import/it.
 * Returns {} when the client sent no (valid) hints.
 */
export function readDirectItFilingFlags(filing: unknown): {
  blankFields?: Array<(typeof IT_AMOUNT_FIELDS)[number]>;
  updateOnly?: true;
} {
  const f = (filing && typeof filing === 'object' ? filing : {}) as {
    blankFields?: unknown;
    updateOnly?: unknown;
  };
  const blankFields = readBlankFields(f.blankFields, IT_AMOUNT_FIELDS);
  return {
    ...(blankFields ? { blankFields } : {}),
    ...(readUpdateOnly(f.updateOnly) ? { updateOnly: true as const } : {}),
  };
}

/** Flags to forward for one GST month received by /api/import/gst. */
export function readDirectGstFilingFlags(filing: unknown): {
  blankFields?: Array<(typeof GST_CHARGE_FIELDS)[number]>;
} {
  const f = (filing && typeof filing === 'object' ? filing : {}) as {
    blankFields?: unknown;
  };
  const blankFields = readBlankFields(f.blankFields, GST_CHARGE_FIELDS);
  return blankFields ? { blankFields } : {};
}
