/**
 * Import audit + reconciliation (browser + Node, no I/O).
 *
 * Every parser records, for each source row, what the sheet said (`AuditRow`)
 * and what happened to it. `buildReconciliation` then proves
 *
 *     source total = rejected + explained adjustments + parsed total
 *
 * per money field, and turns every way money can fail to arrive (invalid
 * amount cells, rejected rows, unresolved duplicate rows, ...) into an
 * explicit `Blocker` the user must resolve or acknowledge before commit.
 *
 * No customer data is logged here; masked identifiers only.
 */
import { roundPaise } from './amounts.ts';

export type DuplicateMode = 'latest' | 'sum' | 'instalments' | 'unique';
export type DuplicateClass = 'identical' | 'instalments' | 'differing';

export const DUPLICATE_MODES: DuplicateMode[] = ['latest', 'sum', 'instalments', 'unique'];
export const DUPLICATE_CLASSES: DuplicateClass[] = ['identical', 'instalments', 'differing'];

/** The user's explicit decisions for one import. Part of the mapping fingerprint. */
export type ImportResolution = {
  /** How to treat repeated client+year (IT) / company+month (GST) rows, per class. */
  duplicates?: Partial<Record<DuplicateClass, DuplicateMode>>;
  /** GST per-row "Received" column: the company total repeated (max) or per-row amounts (sum). */
  gstReceived?: 'max' | 'sum';
  /** IT: assessment year to use ONLY for rows whose year cell is blank. */
  assumeYear?: string;
  /** IT: rows whose PAN is missing/invalid. */
  invalidPan?: 'placeholder' | 'exclude';
  /**
   * GST: an existing company whose saved (legacy-pool) Received differs from a positive figure in the
   * file. `keep` leaves the saved amount, `file` replaces it. Never decided silently.
   */
  gstSavedReceived?: 'keep' | 'file';
  /**
   * Acknowledgement tokens (`code:digest`). A token is bound to the exact counts, amounts and rows of
   * the blocker it accepts (see `makeAckToken`), so a changed file or changed choice invalidates it.
   */
  acknowledged?: string[];
};

/** Short, stable digest of the values an acknowledgement covers (not a security hash). */
function digest(parts: ReadonlyArray<string | number>): string {
  let h = 0x811c9dc5;
  const s = parts.join('\u0001');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** `code:digest` — what the user must send to accept a blocker with exactly these values. */
export function makeAckToken(code: string, parts: ReadonlyArray<string | number>): string {
  return `${code}:${digest(parts)}`;
}

export function isAcknowledged(resolution: ImportResolution, token: string): boolean {
  return (resolution.acknowledged ?? []).includes(token);
}

export type BlockerDetail = {
  label: string;
  period?: string;
  saved?: number | null;
  incoming?: number | null;
  note?: string;
};

/** One changed amount on a record that already exists in the ledger. */
export type UpdateChange = {
  label: string;
  period: string;
  field: string;
  saved: number;
  incoming: number;
};

export type UpdatePreview = {
  /** Existing filings the file will update. */
  filings: number;
  /** Of those, how many change at least one amount. */
  changed: number;
  /** Amount changes where the new value is lower than the saved one. */
  decreases: number;
  rows: UpdateChange[];
  truncated: boolean;
};

export type ReviewWarning = {
  code: string;
  title: string;
  message: string;
  count: number;
  rows: Array<{ label: string; detail: string }>;
  truncated: boolean;
};

export type GstReceivedLine = {
  company: string;
  kind: 'new' | 'payments' | 'legacy';
  /** What the ledger holds now (legacy pool, or payments + unallocated for payment companies). */
  saved: number;
  /** The figure in the file. */
  file: number;
  /** The figure that will actually be written to the company's received total. */
  applied: number;
  action: 'set' | 'same' | 'keep' | 'ignored' | 'none';
};

export type GstReceivedSummary = {
  counts: { new: number; payments: number; legacy: number };
  fileTotal: number;
  appliedTotal: number;
  notAppliedTotal: number;
  /** Companies whose saved legacy total differs from a positive file figure. */
  conflicts: number;
  lines: GstReceivedLine[];
  truncated: boolean;
};

export type AuditRow = {
  sheet: string;
  row: number;
  /** Client PAN / company user id (masked before it leaves the server). */
  parent: string;
  /** AY / month label, '' when the period could not be identified. */
  period: string;
  /** What the sheet said per money field. null = blank or invalid cell. */
  amounts: Record<string, number | null>;
  /** Set when the row is not imported; the reason code. */
  rejected?: string;
};

export type DuplicateRowInfo = {
  sheet: string;
  row: number;
  amounts: Record<string, number | null>;
};

export type DuplicateGroupInfo = {
  cls: DuplicateClass;
  parent: string;
  period: string;
  rows: DuplicateRowInfo[];
  /** Mode applied (null = unresolved). */
  mode: DuplicateMode | null;
  /** source − resolved, per field (what the chosen mode did not carry over). */
  adjustment: Record<string, number>;
};

export type Adjustment = {
  code: string;
  field: string;
  amount: number;
  note: string;
};

export type SheetSummary = {
  name: string;
  role: 'imported' | 'ignored';
  reason?: string;
  rowsRead: number;
  rowsImported: number;
  rowsRejected: number;
  rowsSkippedEmpty: number;
};

export type AuditIssue = {
  level: 'error' | 'warn' | 'info';
  code: string;
  message: string;
  sheet?: string;
  row?: number;
  column?: string;
  raw?: string;
  amount?: number;
};

export type ControlTotalRow = {
  sheet: string;
  row: number;
  amounts: Record<string, number | null>;
};

export type ImportAudit = {
  rows: AuditRow[];
  duplicates: DuplicateGroupInfo[];
  adjustments: Adjustment[];
  sheets: SheetSummary[];
  issues: AuditIssue[];
  controlTotals: ControlTotalRow[];
  unmappedColumns: Array<{ sheet: string; headings: string[] }>;
  /** GST: companies whose received cells disagree between their rows. */
  receivedAmbiguous: Array<{ parent: string; values: number[] }>;
  /** Rows rejected / invalid counts by code, for the blockers. */
  counters: Record<string, { count: number; amount: number }>;
};

export function emptyAudit(): ImportAudit {
  return {
    rows: [],
    duplicates: [],
    adjustments: [],
    sheets: [],
    issues: [],
    controlTotals: [],
    unmappedColumns: [],
    receivedAmbiguous: [],
    counters: {},
  };
}

export function mergeAudits(parts: ImportAudit[]): ImportAudit {
  const out = emptyAudit();
  for (const p of parts) {
    out.rows.push(...p.rows);
    out.duplicates.push(...p.duplicates);
    out.adjustments.push(...p.adjustments);
    out.sheets.push(...p.sheets);
    out.issues.push(...p.issues);
    out.controlTotals.push(...p.controlTotals);
    out.unmappedColumns.push(...p.unmappedColumns);
    out.receivedAmbiguous.push(...p.receivedAmbiguous);
    for (const [k, v] of Object.entries(p.counters)) {
      const c = (out.counters[k] ??= { count: 0, amount: 0 });
      c.count += v.count;
      c.amount = roundPaise(c.amount + v.amount);
    }
  }
  return out;
}

export function bump(audit: ImportAudit, code: string, amount = 0): void {
  const c = (audit.counters[code] ??= { count: 0, amount: 0 });
  c.count += 1;
  c.amount = roundPaise(c.amount + amount);
}

/* ------------------------------------------------------------------ */
/* Duplicate rows                                                      */
/* ------------------------------------------------------------------ */

type Amounts = Record<string, number | null>;

function sameAmounts(a: Amounts, b: Amounts, fields: string[]): boolean {
  return fields.every((f) => (a[f] ?? null) === (b[f] ?? null));
}

/**
 * identical   – every row carries the same amounts (a repeated record)
 * instalments – same bill, different received amounts (part payments)
 * differing   – the bill itself differs (separate filings or a revised row)
 */
export function classifyDuplicateGroup(
  rows: Amounts[],
  fields: string[],
  billFields: string[]
): DuplicateClass {
  if (rows.every((r) => sameAmounts(r, rows[0], fields))) return 'identical';
  if (
    billFields.length > 0 &&
    rows.every((r) => sameAmounts(r, rows[0], billFields)) &&
    rows.some((r) => billFields.some((f) => (r[f] ?? 0) > 0))
  ) {
    return 'instalments';
  }
  return 'differing';
}

function sumField(rows: Amounts[], f: string): number | null {
  let any = false;
  let t = 0;
  for (const r of rows) {
    const v = r[f];
    if (v != null) {
      any = true;
      t += v;
    }
  }
  return any ? roundPaise(t) : null;
}

/** Collapse a group of rows into one set of amounts under `mode`. */
export function resolveAmounts(
  mode: DuplicateMode,
  rows: Amounts[],
  fields: string[],
  billFields: string[]
): Amounts {
  const out: Amounts = {};
  if (mode === 'latest') {
    const last = rows[rows.length - 1];
    for (const f of fields) out[f] = last[f] ?? null;
    return out;
  }
  if (mode === 'unique') {
    const seen = new Set<string>();
    const distinct: Amounts[] = [];
    for (const r of rows) {
      const k = fields.map((f) => String(r[f] ?? 'null')).join('|');
      if (seen.has(k)) continue;
      seen.add(k);
      distinct.push(r);
    }
    for (const f of fields) out[f] = sumField(distinct, f);
    return out;
  }
  if (mode === 'instalments') {
    for (const f of fields) {
      if (billFields.includes(f)) {
        const vals = rows.map((r) => r[f]).filter((v): v is number => v != null);
        out[f] = vals.length ? Math.max(...vals) : null;
      } else {
        out[f] = sumField(rows, f);
      }
    }
    return out;
  }
  for (const f of fields) out[f] = sumField(rows, f);
  return out;
}

/** Default suggestion shown to the user for each class (never applied silently). */
export function suggestedMode(cls: DuplicateClass): DuplicateMode {
  if (cls === 'identical') return 'unique';
  if (cls === 'instalments') return 'instalments';
  return 'sum';
}

export function maskIdentifier(id: string): string {
  const s = String(id ?? '');
  if (s.length <= 4) return '••••';
  return `${s.slice(0, 3)}${'•'.repeat(Math.min(6, s.length - 4))}${s.slice(-1)}`;
}

/* ------------------------------------------------------------------ */
/* Reconciliation                                                      */
/* ------------------------------------------------------------------ */

export type BlockerKind = 'resolve' | 'acknowledge' | 'fatal';

export type Blocker = {
  code: string;
  kind: BlockerKind;
  title: string;
  message: string;
  count: number;
  amount?: number;
  resolved: boolean;
  /** For `acknowledge` blockers: the token that accepts exactly these values. */
  ackToken?: string;
  /** Records behind the blocker (capped), shown in the review. */
  details?: BlockerDetail[];
};

export type FieldReconciliation = {
  key: string;
  label: string;
  /** Sum of the amounts typed in the sheet (every read data row). */
  source: number;
  /** Money on rows that are not imported (rejected). */
  rejected: number;
  /** Money intentionally not carried over (duplicate rule, total mismatch). */
  adjusted: number;
  /** Total of the records the importer built. */
  parsed: number;
  /** source − rejected − adjusted − parsed; must be 0. */
  unexplained: number;
};

export type Reconciliation = {
  domain: 'it' | 'gst';
  fields: FieldReconciliation[];
  sheets: SheetSummary[];
  counts: {
    rowsRead: number;
    rowsImported: number;
    rowsRejected: number;
    rowsSkippedEmpty: number;
    invalidAmountCells: number;
    duplicateGroups: number;
  };
  duplicates: {
    byClass: Record<DuplicateClass, { groups: number; rows: number; modes: DuplicateMode | null }>;
    samples: Array<{
      cls: DuplicateClass;
      parent: string;
      period: string;
      mode: DuplicateMode | null;
      rows: DuplicateRowInfo[];
    }>;
  };
  controlTotals: ControlTotalRow[];
  unmappedColumns: Array<{ sheet: string; headings: string[] }>;
  issues: AuditIssue[];
  issuesTruncated: boolean;
  blockers: Blocker[];
  /** Old versus new amounts for records the file updates (null when nothing is updated). */
  updates: UpdatePreview | null;
  /** Non-blocking findings the user should see (e.g. imported outstanding ≠ fees − received). */
  warnings: ReviewWarning[];
  /** GST: what will really happen to each company's received total. */
  gstReceived: GstReceivedSummary | null;
  resolution: ImportResolution;
  /** True when nothing blocks commit (all blockers resolved/acknowledged). */
  canCommit: boolean;
  /** True when the sheet total reconciles with nothing excluded or adjusted. */
  clean: boolean;
};

export type ReconcileInput = {
  domain: 'it' | 'gst';
  audit: ImportAudit;
  fields: Array<{ key: string; label: string }>;
  /** Totals of the final payload built by the importer. */
  parsed: Record<string, number>;
  resolution: ImportResolution;
  /** Blockers detected outside the audit (e.g. layout problems). */
  extraBlockers?: Blocker[];
  updates?: UpdatePreview | null;
  warnings?: ReviewWarning[];
  gstReceived?: GstReceivedSummary | null;
  /** Number of records the importer ended up with (0 → nothing to import). */
  recordCount: number;
};

const MAX_ISSUES = 300;

export function buildReconciliation(input: ReconcileInput): Reconciliation {
  const { audit, resolution } = input;
  /**
   * Acknowledgements are bound to the blocker's exact counts, amounts and rows: the same code with
   * different values produces a different token, so an old acknowledgement never covers new data.
   */
  const ackFor = (
    code: string,
    count: number,
    amount: number | undefined,
    extra: ReadonlyArray<string | number> = []
  ): { ackToken: string; resolved: boolean } => {
    const rows = audit.issues
      .filter((i) => i.code === code)
      .map((i) => `${i.sheet ?? ''}!${i.row ?? ''}!${i.column ?? ''}!${i.raw ?? ''}`);
    const ackToken = makeAckToken(code, [count, roundPaise(amount ?? 0), ...rows, ...extra]);
    return { ackToken, resolved: isAcknowledged(resolution, ackToken) };
  };

  const fields: FieldReconciliation[] = input.fields.map((f) => {
    let source = 0;
    let rejected = 0;
    for (const r of audit.rows) {
      const v = r.amounts[f.key];
      if (v == null) continue;
      source += v;
      if (r.rejected) rejected += v;
    }
    const adjusted = audit.adjustments
      .filter((a) => a.field === f.key)
      .reduce((s, a) => s + a.amount, 0);
    const parsed = input.parsed[f.key] ?? 0;
    const unexplained = roundPaise(source - rejected - adjusted - parsed);
    return {
      key: f.key,
      label: f.label,
      source: roundPaise(source),
      rejected: roundPaise(rejected),
      adjusted: roundPaise(adjusted),
      parsed: roundPaise(parsed),
      unexplained: Math.abs(unexplained) < 0.005 ? 0 : unexplained,
    };
  });

  const byClass: Reconciliation['duplicates']['byClass'] = {
    identical: { groups: 0, rows: 0, modes: null },
    instalments: { groups: 0, rows: 0, modes: null },
    differing: { groups: 0, rows: 0, modes: null },
  };
  for (const g of audit.duplicates) {
    const c = byClass[g.cls];
    c.groups += 1;
    c.rows += g.rows.length;
    c.modes = g.mode;
  }

  const rowsRead = audit.sheets.reduce((s, x) => s + x.rowsRead, 0);
  const rowsRejected = audit.rows.filter((r) => r.rejected).length;
  const rowsSkippedEmpty = audit.sheets.reduce((s, x) => s + x.rowsSkippedEmpty, 0);
  const invalidCount = audit.counters['invalid_amount']?.count ?? 0;

  const blockers: Blocker[] = [...(input.extraBlockers ?? [])];

  if (invalidCount > 0) {
    blockers.push({
      code: 'invalid_amount',
      kind: 'acknowledge',
      title: 'Amounts that could not be read',
      message:
        `${invalidCount} amount cell(s) are not valid numbers (see the list below). ` +
        'They are treated as blank, never as a typed 0. For a record that already exists the saved ' +
        'value is kept. For a NEW record the amount is saved as 0 because there is nothing to keep. ' +
        'Fix the file and re-upload, or confirm that these cells can be left blank.',
      count: invalidCount,
      ...ackFor('invalid_amount', invalidCount, audit.counters['invalid_amount']?.amount),
    });
  }

  const periodRejected = audit.counters['unrecognised_period'];
  if (periodRejected && periodRejected.count > 0) {
    blockers.push({
      code: 'unrecognised_period',
      kind: 'acknowledge',
      title: 'Rows with an unrecognised year / month',
      message:
        `${periodRejected.count} row(s) have a year or month that is not recognised. ` +
        'They are NOT imported and are never filed under a default period. ' +
        'Fix the labels and re-upload, or confirm these rows may be left out.',
      count: periodRejected.count,
      amount: periodRejected.amount,
      ...ackFor('unrecognised_period', periodRejected.count, periodRejected.amount),
    });
  }

  const noIdentity = audit.counters['no_identity'];
  if (noIdentity && noIdentity.count > 0) {
    blockers.push({
      code: 'no_identity',
      kind: 'acknowledge',
      title: 'Rows that cannot be matched to a client',
      message:
        `${noIdentity.count} row(s) have amounts but no usable client / company identity. ` +
        'They are NOT imported. Fix the file, or confirm they may be left out.',
      count: noIdentity.count,
      amount: noIdentity.amount,
      ...ackFor('no_identity', noIdentity.count, noIdentity.amount),
    });
  }

  const badPan = audit.counters['invalid_pan'];
  if (badPan && badPan.count > 0) {
    const choice = resolution.invalidPan;
    blockers.push({
      code: 'invalid_pan',
      kind: 'resolve',
      title: 'Rows with a missing or invalid PAN',
      message:
        `${badPan.count} row(s) have a missing or malformed PAN. Choose: import them under a ` +
        'generated placeholder ID (you can correct the PAN afterwards), or leave them out.',
      count: badPan.count,
      amount: badPan.amount,
      resolved: choice === 'placeholder' || choice === 'exclude',
    });
  }

  const dupGroups = audit.duplicates;
  if (dupGroups.length > 0) {
    const unresolved = dupGroups.filter((g) => g.mode == null);
    const dupRows = dupGroups.reduce((s, g) => s + g.rows.length, 0);
    blockers.push({
      code: 'duplicates',
      kind: 'resolve',
      title: 'Repeated rows for the same client and period',
      message:
        `${dupGroups.length} client/period combination(s) appear on ${dupRows} rows. ` +
        'Rows are never added together automatically. Choose, for each kind, whether they are ' +
        'a repeated record, part-payment instalments, separate filings, or an updated row.',
      count: dupGroups.length,
      resolved: unresolved.length === 0,
    });
  }

  if (audit.receivedAmbiguous.length > 0) {
    blockers.push({
      code: 'gst_received',
      kind: 'resolve',
      title: 'Received amounts differ between a company’s rows',
      message:
        `${audit.receivedAmbiguous.length} company(ies) show different Received values on different rows. ` +
        'Choose whether the column holds each month’s receipt (add them up) or the company’s running ' +
        'total repeated on every row (use the largest).',
      count: audit.receivedAmbiguous.length,
      resolved: resolution.gstReceived === 'max' || resolution.gstReceived === 'sum',
    });
  }

  for (const [code, title, msg] of [
    [
      'gst_total_only',
      'Rows with a Total but no Fees / Interest / Tax breakdown',
      'The Total is stored under Fees (interest and tax left blank) so the billed, received and outstanding amounts stay correct. Only the Fees/Interest/Tax split is affected.',
    ],
    [
      'gst_total_mismatch',
      'Total differs from Fees + Interest + Tax',
      'The application always stores Fees + Interest + Tax as the billed total. For these rows the file’s Total is different, and that difference will NOT be imported.',
    ],
    [
      'fees_from_received',
      'Fees blank but an amount was received',
      'The sheet gives no billed amount for these years but shows money received, so Fees is set equal to Received (nothing outstanding). Check that this is right.',
    ],
    [
      'control_total_mismatch',
      'Sheet “Total” row does not match the imported rows',
      'The file has its own Total row and it differs from the sum of the rows that will be imported.',
    ],
  ] as const) {
    const c = audit.counters[code];
    if (c && c.count > 0) {
      blockers.push({
        code,
        kind: 'acknowledge',
        title,
        message: `${c.count} row(s). ${msg}`,
        count: c.count,
        amount: c.amount,
        ...ackFor(code, c.count, c.amount),
      });
    }
  }

  const unexplained = fields.filter((f) => f.unexplained !== 0);
  if (unexplained.length > 0) {
    blockers.push({
      code: 'unreconciled',
      kind: 'acknowledge',
      title: 'Imported totals do not match the file',
      message:
        'The totals that will be imported differ from the totals in the file by amounts no rule above accounts for: ' +
        unexplained.map((f) => `${f.label} ${f.unexplained > 0 ? 'short by' : 'over by'} ${Math.abs(f.unexplained).toFixed(2)}`).join('; ') +
        '. Review the file, or confirm this exception.',
      count: unexplained.length,
      amount: roundPaise(unexplained.reduce((s, f) => s + Math.abs(f.unexplained), 0)),
      ...ackFor(
        'unreconciled',
        unexplained.length,
        unexplained.reduce((s, f) => s + Math.abs(f.unexplained), 0),
        unexplained.map((f) => `${f.key}=${f.unexplained}`)
      ),
    });
  }

  if (input.recordCount === 0) {
    blockers.push({
      code: 'nothing_to_import',
      kind: 'fatal',
      title: 'Nothing to import',
      message: 'No importable records were found in the selected sheet(s).',
      count: 0,
      resolved: false,
    });
  }

  const issues = audit.issues.slice(0, MAX_ISSUES);
  const canCommit = blockers.every((b) => b.resolved);
  const clean =
    blockers.length === 0 &&
    audit.adjustments.length === 0 &&
    fields.every((f) => f.rejected === 0 && f.unexplained === 0);

  return {
    domain: input.domain,
    fields,
    sheets: audit.sheets,
    counts: {
      rowsRead,
      rowsImported: audit.sheets.reduce((s, x) => s + x.rowsImported, 0),
      rowsRejected,
      rowsSkippedEmpty,
      invalidAmountCells: invalidCount,
      duplicateGroups: dupGroups.length,
    },
    duplicates: {
      byClass,
      samples: dupGroups.slice(0, 25).map((g) => ({
        cls: g.cls,
        parent: maskIdentifier(g.parent),
        period: g.period,
        mode: g.mode,
        rows: g.rows,
      })),
    },
    controlTotals: audit.controlTotals,
    unmappedColumns: audit.unmappedColumns,
    issues,
    issuesTruncated: audit.issues.length > MAX_ISSUES,
    blockers,
    updates: input.updates ?? null,
    warnings: input.warnings ?? [],
    gstReceived: input.gstReceived ?? null,
    resolution,
    canCommit,
    clean,
  };
}
