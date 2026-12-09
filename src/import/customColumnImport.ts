/**
 * Smart Excel import: custom-field columns.
 *
 * Pure helpers (browser + Node) that
 *  - detect Excel columns the app does not know (never silently dropped),
 *  - profile a column and suggest a field type (never "financial"),
 *  - coerce/validate cell values with the SAME rules the forms use,
 *  - turn the user's per-column decisions into an atomic apply plan.
 *
 * Custom values are informational only. Nothing here reads or writes fees,
 * received, balances, payments or any other financial field, and a blank cell
 * never overwrites a stored value (an explicit 0 is a real value).
 */
import {
  CustomFieldError,
  CUSTOM_FIELD_TYPES,
  type CustomEntityType,
  type CustomFieldDefinition,
  type CustomFieldType,
} from '../customFields/types.ts';
import { LIMITS, normalizeValue, validateDefinitionInput } from '../customFields/validation.ts';
import { toIsoDate } from './excelCells.ts';

export type CustomImportDomain = 'it' | 'gst';

export const CUSTOM_IMPORT_MAX_COLUMNS = 60;
export const CUSTOM_IMPORT_MAX_INVALID_REPORTED = 100;

/** Record types an import of this domain can write custom values to. */
export function importEntityTypes(domain: CustomImportDomain): { parent: CustomEntityType; period: CustomEntityType } {
  return domain === 'it'
    ? { parent: 'it_client', period: 'it_filing' }
    : { parent: 'gst_company', period: 'gst_filing' };
}

// ------------------------------------------------------------------ detection

function normHeading(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Columns the app itself writes into its exports as derived / helper values.
 * They are not user data, so they are skipped automatically (and listed to the
 * user as "skipped automatically" rather than hidden).
 */
const DERIVED_HEADINGS = new Set(
  [
    'sl no',
    'sl n',
    'sl. no',
    'sl.no',
    's.no',
    's no',
    'sr no',
    'sr. no',
    'sr.no',
    'serial',
    'serial no',
    '#',
    '%',
    'receipt %',
    'receipt percent',
    'first mobile+client (helper)',
    'amount note',
    'filing note',
  ].map(normHeading)
);

export function isDerivedHeading(heading: string): boolean {
  return DERIVED_HEADINGS.has(normHeading(heading));
}

export interface UnknownColumns {
  /** Columns that need a decision. */
  unknown: string[];
  /** Columns skipped automatically because the app derives them. */
  derived: string[];
}

/** Sheet headings not covered by the app-field mapping (blank and duplicate headings removed). */
export function detectUnknownColumns(headings: string[], mapping: Record<string, string | null>): UnknownColumns {
  const mapped = new Set(Object.values(mapping).filter((v): v is string => Boolean(v)));
  const seen = new Set<string>();
  const unknown: string[] = [];
  const derived: string[] = [];
  for (const h of headings) {
    if (!h || !h.trim() || mapped.has(h) || seen.has(h)) continue;
    seen.add(h);
    (isDerivedHeading(h) ? derived : unknown).push(h);
  }
  return { unknown, derived };
}

export interface UnknownAcrossSheets extends UnknownColumns {
  /** Worksheets that carry each unknown heading. */
  sheetsByHeading: Record<string, string[]>;
  /** Every heading that some sheet maps to an app field (cannot also be a custom column). */
  mappedHeadings: string[];
  /**
   * Headings that one sheet maps to an app field but another sheet leaves unmapped. They are NOT offered
   * as custom columns (that would give one heading two meanings); the review reports them instead.
   */
  mixedHeadings: string[];
}

/**
 * Unknown columns of SEVERAL worksheets read together. A heading needs one decision, whichever sheets
 * carry it; a heading mapped to an app field on any sheet is never offered as a custom column.
 */
export function detectUnknownAcrossSheets(
  sheets: Array<{ name: string; headings: string[]; mapping: Record<string, string | null> }>
): UnknownAcrossSheets {
  const unknown: string[] = [];
  const derived: string[] = [];
  const sheetsByHeading: Record<string, string[]> = {};
  const mapped = new Set<string>();
  const perSheet = sheets.map((s) => ({ s, found: detectUnknownColumns(s.headings, s.mapping) }));
  for (const { s } of perSheet) {
    for (const v of Object.values(s.mapping)) if (v) mapped.add(v);
  }
  const mixed: string[] = [];
  for (const { s, found } of perSheet) {
    for (const h of found.derived) if (!derived.includes(h)) derived.push(h);
    for (const h of found.unknown) {
      if (mapped.has(h)) {
        if (!mixed.includes(h)) mixed.push(h);
        continue;
      }
      if (!unknown.includes(h)) unknown.push(h);
      (sheetsByHeading[h] ??= []).push(s.name);
    }
  }
  return { unknown, derived, sheetsByHeading, mappedHeadings: [...mapped], mixedHeadings: mixed };
}

/** A heading as the app exports a custom field whose label collides with a standard column. */
export function stripCustomSuffix(heading: string): string {
  const s = String(heading || '').trimEnd();
  const lower = s.toLowerCase();
  // Linear end scan for " (custom)" / " (custom N)" — no regex (S8786).
  const close = lower.lastIndexOf(')');
  if (close !== lower.length - 1) return s.trim();
  const open = lower.lastIndexOf('(custom');
  if (open < 0) return s.trim();
  const inside = lower.slice(open + '(custom'.length, close);
  const okInside =
    inside === '' ||
    (inside.startsWith(' ') &&
      inside.length >= 2 &&
      inside.length <= 7 &&
      [...inside.slice(1)].every((ch) => ch >= '0' && ch <= '9'));
  if (!okInside) return s.trim();
  let start = open;
  while (start > 0 && (s[start - 1] === ' ' || s[start - 1] === '\t')) start--;
  return s.slice(0, start).trim();
}

/**
 * Existing custom fields whose label equals the heading (case-insensitive).
 * Only active fields of the domain's record types are offered.
 */
export function suggestExistingDefinitions(
  heading: string,
  definitions: CustomFieldDefinition[],
  domain: CustomImportDomain
): CustomFieldDefinition[] {
  const types = importEntityTypes(domain);
  const key = normHeading(stripCustomSuffix(heading));
  return definitions.filter(
    (d) =>
      d.status === 'active' &&
      (d.entityType === types.parent || d.entityType === types.period) &&
      normHeading(d.label) === key
  );
}

// ------------------------------------------------------------------ profiling

export function isBlankCell(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
}

function validDate(v: unknown): v is Date {
  return v instanceof Date && !Number.isNaN(v.getTime());
}

/** Short, safe display text for a sample value. */
export function displayCell(raw: unknown): string {
  if (isBlankCell(raw)) return '';
  if (validDate(raw)) return toIsoDate(raw).iso;
  const s = typeof raw === 'string' ? raw.trim() : String(raw);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

const TRUE_WORDS = new Set(['yes', 'y', 'true', 'ticked', 'checked']);
const FALSE_WORDS = new Set(['no', 'n', 'false', 'unticked', 'unchecked']);

function boolWord(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const w = v.trim().toLowerCase();
    if (TRUE_WORDS.has(w)) return true;
    if (FALSE_WORDS.has(w)) return false;
  }
  return undefined;
}

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DATE_NUMERIC = /^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/;
const DATE_NAMED = /^\d{1,2}[-/\s][A-Za-z]{3}[-/\s]\d{4}$/;
const URL_START = /^https?:\/\/\S{1,2048}$/i;
const PHONE_HEADER = /phone|mobile|contact|whatsapp|tel\b/i;

function looksLikeEmail(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.length > 254 || s.includes(' ') || s.includes('\t')) return false;
  const at = s.indexOf('@');
  if (at <= 0 || at !== s.lastIndexOf('@')) return false;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (!local || !domain || domain.startsWith('.') || domain.endsWith('.')) return false;
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1;
}

function isDateText(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.length > 32) return false;
  return DATE_ISO.test(s) || DATE_NUMERIC.test(s) || DATE_NAMED.test(s);
}

function trimTrailingZeros(frac: string): string {
  let end = frac.length;
  while (end > 0 && frac[end - 1] === '0') end--;
  return frac.slice(0, end);
}

export interface FieldTypeSuggestion {
  fieldType: CustomFieldType;
  /** Extra config for the suggested type (e.g. decimals, maxLength). */
  config?: Record<string, unknown>;
  /** Distinct values for a suggested dropdown. */
  dropdownOptions?: string[];
  reason: string;
}

/**
 * Suggests a field type from a column's values. It never suggests currency or
 * percentage: whether a number is a financial amount is the user's call.
 */
export function suggestFieldType(heading: string, values: unknown[]): FieldTypeSuggestion {
  const vals = values.filter((v) => !isBlankCell(v));
  if (vals.length === 0) return { fieldType: 'text', reason: 'No values in the file' };

  if (vals.every((v) => boolWord(v) !== undefined)) {
    return { fieldType: 'checkbox', reason: 'Yes/No or TRUE/FALSE values' };
  }
  if (vals.every(validDate)) return { fieldType: 'date', reason: 'Excel date cells' };
  if (
    vals.every((v) => typeof v === 'string' && isDateText(v) && toIsoDate(v.trim()).ok && toIsoDate(v.trim()).iso !== '')
  ) {
    return { fieldType: 'date', reason: 'Date text' };
  }

  if (vals.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    const nums = vals as number[];
    const allInt = nums.every((n) => Number.isSafeInteger(n));
    if (allInt && PHONE_HEADER.test(heading) && nums.every((n) => n >= 1e6 && n < 1e15)) {
      return { fieldType: 'phone', reason: 'Numbers under a phone-like heading' };
    }
    if (allInt) return { fieldType: 'number', reason: 'Whole numbers' };
    const decimals = Math.max(
      ...nums.map((n) => {
        const frac = String(n).split('.')[1] ?? '';
        return trimTrailingZeros(frac).length;
      })
    );
    if (decimals <= 6) {
      return { fieldType: 'decimal', config: { decimals: Math.max(2, decimals) }, reason: 'Numbers with decimals' };
    }
    return { fieldType: 'text', reason: 'Numbers with too many decimals' };
  }

  const strings = vals.every((v) => typeof v === 'string') ? (vals as string[]).map((s) => s.trim()) : null;
  if (strings) {
    if (strings.every((s) => looksLikeEmail(s))) return { fieldType: 'email', reason: 'Email addresses' };
    if (strings.every((s) => URL_START.test(s))) return { fieldType: 'url', reason: 'Web addresses' };
    if (PHONE_HEADER.test(heading) && strings.every((s) => /^\+?[\d\s().-]{7,20}$/.test(s))) {
      return { fieldType: 'phone', reason: 'Phone-like values' };
    }
    const distinct = new Map<string, string>();
    for (const s of strings) if (!distinct.has(s.toLowerCase())) distinct.set(s.toLowerCase(), s);
    if (
      strings.length >= 4 &&
      distinct.size >= 2 &&
      distinct.size <= 10 &&
      distinct.size * 2 <= strings.length &&
      [...distinct.values()].every((s) => s.length <= LIMITS.OPTION_LABEL_MAX)
    ) {
      return {
        fieldType: 'dropdown',
        dropdownOptions: [...distinct.values()],
        reason: `${distinct.size} repeated values`,
      };
    }
    const longest = Math.max(...strings.map((s) => s.length));
    if (strings.some((s) => s.includes('\n')) || longest > LIMITS.TEXT_MAX) {
      return { fieldType: 'longText', reason: 'Long or multi-line text' };
    }
    if (longest > LIMITS.TEXT_DEFAULT) {
      return { fieldType: 'text', config: { maxLength: LIMITS.TEXT_MAX }, reason: 'Text' };
    }
    return { fieldType: 'text', reason: 'Text' };
  }
  return { fieldType: 'text', reason: 'Mixed values' };
}

export interface ColumnProfile {
  heading: string;
  nonBlank: number;
  blank: number;
  distinct: number;
  samples: string[];
  suggestion: FieldTypeSuggestion;
}

export interface CustomImportRow {
  /** Worksheet the row was read from (several worksheets can be imported together). */
  sheet?: string;
  /** 1-based worksheet row. */
  row: number;
  /** IT: normalised PAN. GST: lower-case User ID. */
  parent: string;
  /** IT: assessment year label. GST: month label. */
  period: string;
  /** Raw cell value per custom heading. */
  cells: Record<string, unknown>;
}

export function profileColumns(headings: string[], rows: CustomImportRow[]): ColumnProfile[] {
  return headings.map((heading) => {
    const values = rows.map((r) => r.cells[heading]);
    const nonBlankValues = values.filter((v) => !isBlankCell(v));
    const distinct = new Set(nonBlankValues.map((v) => displayCell(v).toLowerCase()));
    const samples: string[] = [];
    for (const v of nonBlankValues) {
      const d = displayCell(v);
      if (!samples.includes(d)) samples.push(d);
      if (samples.length >= 5) break;
    }
    return {
      heading,
      nonBlank: nonBlankValues.length,
      blank: values.length - nonBlankValues.length,
      distinct: distinct.size,
      samples,
      suggestion: suggestFieldType(heading, values),
    };
  });
}

// ------------------------------------------------------------------ coercion

export type CoerceResult =
  | { kind: 'skip' }
  | { kind: 'value'; raw: unknown }
  | { kind: 'invalid'; message: string };

type DefLike = Pick<CustomFieldDefinition, 'fieldType' | 'config' | 'label'>;

function cleanNumberText(s: string, stripPercent: boolean): string {
  let t = s.trim().replace(/[₹$€£,\s]/g, '');
  if (stripPercent) t = t.replace(/%$/, '');
  return t;
}

/**
 * Turns an Excel cell into the raw value the shared validator expects, then
 * validates it with `normalizeValue`. A blank cell is `skip` (never a clear):
 * importing must not erase saved custom values. An explicit 0 / FALSE is a value.
 */
export function coerceCell(def: DefLike, cell: unknown): CoerceResult {
  if (isBlankCell(cell)) return { kind: 'skip' };
  const fail = (message: string): CoerceResult => ({ kind: 'invalid', message });
  let raw: unknown;

  switch (def.fieldType) {
    case 'checkbox': {
      const b = boolWord(cell);
      if (b !== undefined) raw = b;
      else if (cell === 1 || cell === '1') raw = true;
      else if (cell === 0 || cell === '0') raw = false;
      else return fail(`"${displayCell(cell)}" is not Yes/No or TRUE/FALSE.`);
      break;
    }
    case 'number':
      if (typeof cell === 'number') raw = cell;
      else if (typeof cell === 'string') raw = cleanNumberText(cell, false);
      else return fail('Not a whole number.');
      break;
    case 'decimal':
    case 'currency':
    case 'percentage':
      if (typeof cell === 'number') raw = cell;
      else if (typeof cell === 'string') raw = cleanNumberText(cell, def.fieldType === 'percentage');
      else return fail('Not a number.');
      break;
    case 'date': {
      const d = toIsoDate(cell);
      if (!d.ok || !d.iso) return fail(`"${displayCell(cell)}" is not a recognised date.`);
      raw = d.iso;
      break;
    }
    case 'dropdown': {
      const text = (typeof cell === 'string' ? cell : String(cell)).trim().toLowerCase();
      const opt = (def.config.options || []).find((o) => o.label.toLowerCase() === text || o.id === String(cell).trim());
      if (!opt) return fail(`"${displayCell(cell)}" is not one of the options.`);
      raw = opt.id;
      break;
    }
    default: {
      if (validDate(cell)) raw = toIsoDate(cell).iso;
      else if (typeof cell === 'boolean') raw = cell ? 'Yes' : 'No';
      else if (typeof cell === 'number') {
        if (!Number.isFinite(cell)) return fail('Not a valid value.');
        raw = Number.isInteger(cell) ? cell.toFixed(0) : String(cell);
      } else raw = String(cell).trim();
    }
  }

  try {
    normalizeValue(def, raw);
  } catch (err) {
    return fail(err instanceof CustomFieldError ? err.message : 'Invalid value.');
  }
  return { kind: 'value', raw };
}

// ------------------------------------------------------------------ decisions

export type ColumnDecision =
  | { heading: string; action: 'existing'; definitionId: string }
  | {
      heading: string;
      action: 'new';
      label: string;
      fieldType: CustomFieldType;
      /** parent = client / company; period = each assessment-year / month filing. */
      scope: 'parent' | 'period';
      description?: string;
      /** Extra type config (e.g. { options: ['A','B'] } for a dropdown). */
      config?: Record<string, unknown>;
    }
  | { heading: string; action: 'exclude' };

export function isColumnDecision(v: unknown): v is ColumnDecision {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (typeof o.heading !== 'string' || !o.heading) return false;
  if (o.action === 'exclude') return true;
  if (o.action === 'existing') return typeof o.definitionId === 'string' && o.definitionId.length > 0;
  if (o.action === 'new') {
    return (
      typeof o.label === 'string' &&
      typeof o.fieldType === 'string' &&
      (CUSTOM_FIELD_TYPES as readonly string[]).includes(o.fieldType) &&
      (o.scope === 'parent' || o.scope === 'period')
    );
  }
  return false;
}

export interface DraftColumn {
  heading: string;
  target: 'existing' | 'new';
  label: string;
  fieldType: CustomFieldType;
  entityType: CustomEntityType;
  definitionId?: string;
  tempId?: string;
  valuesRead: number;
  invalid: number;
  conflicts: number;
}

export interface DraftRecord {
  entityType: CustomEntityType;
  parent: string;
  period?: string;
  /** definitionId | tempId → value (dropdown values of NEW fields are option labels). */
  values: Record<string, unknown>;
  sourceRows: number[];
}

export interface CustomImportDraft {
  domain: CustomImportDomain;
  newDefinitions: Array<{ tempId: string; input: Record<string, unknown>; heading: string }>;
  records: DraftRecord[];
  columns: DraftColumn[];
  invalid: Array<{ sheet?: string; row: number; heading: string; message: string }>;
  excluded: string[];
  stats: {
    cellsRead: number;
    cellsBlank: number;
    cellsInvalid: number;
    /** Same record + field given different values by different rows (last one wins). */
    conflicts: number;
    recordsTouched: number;
    valuesToWrite: number;
  };
}

export type DraftResult = { ok: true; draft: CustomImportDraft } | { ok: false; errors: string[] };

/**
 * Validates the user's decisions and turns the parsed rows into a draft of
 * per-record values. Rows whose parent/period is not in `validRecords` (excluded
 * by the ledger validation) are ignored. Later rows win for the same cell;
 * blank cells never replace an earlier non-blank value.
 */
export function buildCustomImportDraft(args: {
  domain: CustomImportDomain;
  decisions: ColumnDecision[];
  /** Headings that need a decision (from `detectUnknownColumns`). */
  unknownHeadings: string[];
  /** Headings already mapped to app fields (cannot also be custom columns). */
  mappedHeadings: string[];
  definitions: CustomFieldDefinition[];
  rows: CustomImportRow[];
  /** Records the ledger validation accepted; `period` is '' for parent-level. */
  isValidRecord: (parent: string, period: string) => boolean;
}): DraftResult {
  const { domain, decisions, definitions, rows } = args;
  const types = importEntityTypes(domain);
  const errors: string[] = [];

  if (decisions.filter((d) => d.action !== 'exclude').length > CUSTOM_IMPORT_MAX_COLUMNS) {
    return { ok: false, errors: [`At most ${CUSTOM_IMPORT_MAX_COLUMNS} columns can be imported as custom fields at once.`] };
  }

  const byHeading = new Map<string, ColumnDecision>();
  for (const d of decisions) {
    if (byHeading.has(d.heading)) errors.push(`Column "${d.heading}" has more than one decision.`);
    byHeading.set(d.heading, d);
  }
  const unknown = new Set(args.unknownHeadings);
  const mapped = new Set(args.mappedHeadings);
  for (const d of decisions) {
    if (mapped.has(d.heading)) errors.push(`Column "${d.heading}" is already mapped to an app field.`);
    else if (!unknown.has(d.heading) && !isDerivedHeading(d.heading)) {
      errors.push(`Column "${d.heading}" is not an unknown column of this sheet.`);
    }
  }
  for (const h of args.unknownHeadings) {
    if (!byHeading.has(h)) errors.push(`Column "${h}" needs a decision (map it, create a field, or exclude it).`);
  }
  if (errors.length > 0) return { ok: false, errors };

  const defsById = new Map(definitions.map((d) => [d.id, d]));
  const columns: DraftColumn[] = [];
  const newDefinitions: CustomImportDraft['newDefinitions'] = [];
  /** Per heading: how to coerce + where values go. */
  const targets = new Map<
    string,
    { def: DefLike; entityType: CustomEntityType; key: string; scope: 'parent' | 'period'; column: DraftColumn; isNewDropdown: boolean }
  >();
  const excluded: string[] = [];
  const newLabels = new Set<string>();
  let tempN = 0;

  for (const d of decisions) {
    if (d.action === 'exclude') {
      excluded.push(d.heading);
      continue;
    }
    if (d.action === 'existing') {
      const def = defsById.get(d.definitionId);
      if (!def) {
        errors.push(`Column "${d.heading}": the chosen custom field no longer exists.`);
        continue;
      }
      if (def.status !== 'active') {
        errors.push(`Column "${d.heading}": "${def.label}" is archived. Restore it or choose another field.`);
        continue;
      }
      if (def.entityType !== types.parent && def.entityType !== types.period) {
        errors.push(`Column "${d.heading}": "${def.label}" belongs to another module.`);
        continue;
      }
      const column: DraftColumn = {
        heading: d.heading,
        target: 'existing',
        label: def.label,
        fieldType: def.fieldType,
        entityType: def.entityType,
        definitionId: def.id,
        valuesRead: 0,
        invalid: 0,
        conflicts: 0,
      };
      columns.push(column);
      targets.set(d.heading, {
        def,
        entityType: def.entityType,
        key: def.id,
        scope: def.entityType === types.parent ? 'parent' : 'period',
        column,
        isNewDropdown: false,
      });
      continue;
    }
    // new field
    const entityType = d.scope === 'parent' ? types.parent : types.period;
    const input: Record<string, unknown> = {
      entityType,
      label: d.label,
      description: d.description ?? '',
      fieldType: d.fieldType,
      config: d.config ?? {},
    };
    let validated;
    try {
      validated = validateDefinitionInput(input, () => `opt_tmp_${tempN++}`);
    } catch (err) {
      errors.push(`Column "${d.heading}": ${err instanceof CustomFieldError ? err.message : 'invalid field definition.'}`);
      continue;
    }
    const labelKey = `${entityType}\u0001${validated.label.toLowerCase()}`;
    if (newLabels.has(labelKey)) {
      errors.push(`Column "${d.heading}": another new field already uses the label "${validated.label}".`);
      continue;
    }
    newLabels.add(labelKey);
    if (definitions.some((x) => x.entityType === entityType && x.label.toLowerCase() === validated.label.toLowerCase())) {
      errors.push(
        `Column "${d.heading}": a custom field named "${validated.label}" already exists. Map the column to it instead.`
      );
      continue;
    }
    const tempId = `new_${newDefinitions.length}`;
    newDefinitions.push({ tempId, input, heading: d.heading });
    // Validation def: dropdown option ids = labels so values can be checked before ids exist.
    const config =
      validated.fieldType === 'dropdown'
        ? { ...validated.config, options: (validated.config.options || []).map((o) => ({ ...o, id: o.label })) }
        : validated.config;
    const column: DraftColumn = {
      heading: d.heading,
      target: 'new',
      label: validated.label,
      fieldType: validated.fieldType,
      entityType,
      tempId,
      valuesRead: 0,
      invalid: 0,
      conflicts: 0,
    };
    columns.push(column);
    targets.set(d.heading, {
      def: { fieldType: validated.fieldType, config, label: validated.label },
      entityType,
      key: tempId,
      scope: d.scope,
      column,
      isNewDropdown: validated.fieldType === 'dropdown',
    });
  }
  if (errors.length > 0) return { ok: false, errors };

  const invalid: CustomImportDraft['invalid'] = [];
  const recordMap = new Map<string, DraftRecord>();
  let cellsRead = 0;
  let cellsBlank = 0;
  let cellsInvalid = 0;
  let conflicts = 0;

  for (const r of rows) {
    for (const [heading, t] of targets) {
      const cell = r.cells[heading];
      const periodKey = t.scope === 'period' ? r.period : '';
      if (!args.isValidRecord(r.parent, periodKey)) continue;
      cellsRead++;
      const res = coerceCell(t.def, cell);
      if (res.kind === 'skip') {
        cellsBlank++;
        continue;
      }
      t.column.valuesRead++;
      if (res.kind === 'invalid') {
        cellsInvalid++;
        t.column.invalid++;
        if (invalid.length < CUSTOM_IMPORT_MAX_INVALID_REPORTED) {
          invalid.push({ ...(r.sheet ? { sheet: r.sheet } : {}), row: r.row, heading, message: res.message });
        }
        continue;
      }
      // New dropdown fields store the option LABEL here; the service maps it to the new option id.
      const stored: unknown = t.isNewDropdown
        ? ((t.def.config.options || []).find((o) => o.id === res.raw)?.label ?? res.raw)
        : res.raw;
      const rk = `${t.entityType}\u0001${r.parent}\u0001${periodKey}`;
      let rec = recordMap.get(rk);
      if (!rec) {
        rec = {
          entityType: t.entityType,
          parent: r.parent,
          ...(t.scope === 'period' ? { period: r.period } : {}),
          values: {},
          sourceRows: [],
        };
        recordMap.set(rk, rec);
      }
      // Several rows can feed one record (e.g. a client-level column on every filing row).
      // The last non-blank value wins; differing values are counted so the preview can warn.
      if (t.key in rec.values && rec.values[t.key] !== stored) {
        conflicts++;
        t.column.conflicts++;
      }
      rec.values[t.key] = stored;
      if (!rec.sourceRows.includes(r.row)) rec.sourceRows.push(r.row);
    }
  }

  const records = [...recordMap.values()];
  const valuesToWrite = records.reduce((n, rec) => n + Object.keys(rec.values).length, 0);
  return {
    ok: true,
    draft: {
      domain,
      newDefinitions,
      records,
      columns,
      invalid,
      excluded,
      stats: { cellsRead, cellsBlank, cellsInvalid, conflicts, recordsTouched: records.length, valuesToWrite },
    },
  };
}

// ------------------------------------------------------------------ preview

/** JSON for the preview screen: no cell values beyond what the user needs to verify. */
export function draftPreview(draft: CustomImportDraft) {
  return {
    columns: draft.columns.map((c) => ({
      heading: c.heading,
      target: c.target,
      label: c.label,
      fieldType: c.fieldType,
      entityType: c.entityType,
      valuesRead: c.valuesRead,
      invalid: c.invalid,
      conflicts: c.conflicts,
    })),
    excluded: draft.excluded,
    newFields: draft.newDefinitions.length,
    stats: draft.stats,
    invalid: draft.invalid,
    invalidTruncated: draft.stats.cellsInvalid > draft.invalid.length,
  };
}
