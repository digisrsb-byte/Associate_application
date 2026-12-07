/**
 * Browser-safe helpers shared by the Custom Fields UI, the exports and the
 * tests: display formatting, form payloads, table columns and filters.
 *
 * Custom values are informational only; nothing here reads or writes any
 * financial field.
 */
import {
  CustomFieldError,
  type CustomEntityType,
  type CustomFieldDefinition,
  type CustomFieldType,
  type CustomValue,
  type StoredValueCell,
} from './types.ts';
import { hasRequiredValue, normalizeValue } from './validation.ts';

export type CustomValueMap = Record<string, CustomValue>;

/** Values a form wants stored for one record after the ledger save succeeds. */
export interface CustomSaveRequest {
  entityType: CustomEntityType;
  /** Assessment-year / month label for filing records. */
  periodLabel?: string;
  /** definitionId → raw value (null clears). Only changed fields. */
  values: Record<string, unknown>;
}

export const ENTITY_META: Record<
  CustomEntityType,
  { module: 'IT' | 'GST' | 'Others Work'; label: string; hint: string }
> = {
  it_client: { module: 'IT', label: 'IT client', hint: 'Stays with the client across all assessment years.' },
  it_filing: { module: 'IT', label: 'IT filing', hint: 'Stored separately for each assessment year.' },
  gst_company: { module: 'GST', label: 'GST company', hint: 'Stays with the company across all months.' },
  gst_filing: { module: 'GST', label: 'GST monthly filing', hint: 'Stored separately for each month.' },
  others_work: { module: 'Others Work', label: 'Others Work entry', hint: 'Stored on each Others Work entry.' },
};

export const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: 'Text',
  number: 'Number',
  decimal: 'Decimal',
  currency: 'Currency',
  date: 'Date',
  dropdown: 'Dropdown',
  checkbox: 'Checkbox',
  percentage: 'Percentage',
  longText: 'Long text',
  email: 'Email',
  phone: 'Phone',
  url: 'URL',
};

export function isNumericType(t: CustomFieldType): boolean {
  return t === 'number' || t === 'decimal' || t === 'currency' || t === 'percentage';
}

export function sortDefinitions<T extends CustomFieldDefinition>(defs: T[]): T[] {
  return [...defs].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
  );
}

export function activeDefinitions(defs: CustomFieldDefinition[], entityType: CustomEntityType): CustomFieldDefinition[] {
  return sortDefinitions(defs.filter((d) => d.entityType === entityType && d.status === 'active'));
}

// ------------------------------------------------------------ formatting

export function optionLabel(def: CustomFieldDefinition, id: unknown): string {
  const o = (def.config.options || []).find((x) => x.id === id);
  return o ? o.label : '';
}

export function formatIsoDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function formatCurrency(n: number, code: string | undefined): string {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: code || 'INR' }).format(n);
  } catch {
    return `${code ? `${code} ` : ''}${n.toFixed(2)}`;
  }
}

/** Human-readable text for a stored value (blank when there is none). */
export function formatCustomValue(def: CustomFieldDefinition, value: CustomValue | undefined): string {
  if (value === undefined || value === null) return '';
  switch (def.fieldType) {
    case 'checkbox':
      return value === true ? 'Yes' : 'No';
    case 'dropdown':
      return optionLabel(def, value);
    case 'date':
      return formatIsoDate(String(value));
    case 'currency':
      return formatCurrency(Number(value), def.config.currencyCode);
    case 'percentage':
      return `${value}%`;
    default:
      return String(value);
  }
}

/**
 * Value written to Excel/CSV: the same text a person sees for text-like
 * types, a real number for numeric types (so Excel can sum/sort), a label for
 * dropdowns and "Yes"/"No" for checkboxes.
 */
export function exportCustomValue(def: CustomFieldDefinition, value: CustomValue | undefined): string | number {
  if (value === undefined || value === null) return '';
  switch (def.fieldType) {
    case 'checkbox':
      return value === true ? 'Yes' : 'No';
    case 'dropdown':
      return optionLabel(def, value);
    case 'number':
    case 'decimal':
    case 'currency':
    case 'percentage':
      return Number(value);
    default:
      return String(value);
  }
}

export function customSearchText(def: CustomFieldDefinition, value: CustomValue | undefined): string {
  if (value === undefined) return '';
  return def.fieldType === 'currency' || def.fieldType === 'percentage'
    ? `${value} ${formatCustomValue(def, value)}`
    : formatCustomValue(def, value);
}

/** Does any custom value of the record match the (lower-case) search text? */
export function customValuesMatchSearch(
  defs: CustomFieldDefinition[],
  values: CustomValueMap | undefined,
  needle: string
): boolean {
  if (!values || !needle) return false;
  for (const d of defs) {
    const v = values[d.id];
    if (v === undefined) continue;
    if (customSearchText(d, v).toLowerCase().includes(needle)) return true;
  }
  return false;
}

// ------------------------------------------------------------ form payload

/** Form state: text for every type except checkbox (boolean). */
export type CustomFormValues = Record<string, string | boolean>;

function cellFor(def: CustomFieldDefinition, v: CustomValue | undefined): StoredValueCell | undefined {
  if (v === undefined) return undefined;
  if (def.fieldType === 'checkbox') return { t: 'bool', v: v === true };
  if (isNumericType(def.fieldType)) return { t: 'number', v: Number(v) };
  if (def.fieldType === 'date') return { t: 'date', v: String(v) };
  return { t: 'text', v: String(v) };
}

export function initialFormValues(defs: CustomFieldDefinition[], saved: CustomValueMap | undefined): CustomFormValues {
  const out: CustomFormValues = {};
  for (const d of defs) {
    const v = saved?.[d.id];
    out[d.id] = d.fieldType === 'checkbox' ? v === true : v === undefined ? '' : String(v);
  }
  return out;
}

export interface CustomSavePayload {
  /** definitionId → raw value to send (null clears). Only changed fields. */
  values: Record<string, unknown>;
  errors: Record<string, string>;
}

/**
 * Validates the form with the same rules the server applies and returns only
 * the values that changed. A blank field clears an existing value; a blank
 * field with nothing stored sends nothing.
 */
export function buildSavePayload(
  defs: CustomFieldDefinition[],
  form: CustomFormValues,
  saved: CustomValueMap | undefined
): CustomSavePayload {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const def of defs) {
    const rawForm = form[def.id];
    const savedValue = saved?.[def.id];
    const savedCell = cellFor(def, savedValue);
    let raw: unknown;
    if (def.fieldType === 'checkbox') {
      raw = rawForm === true;
    } else {
      const text = typeof rawForm === 'string' ? rawForm.trim() : '';
      raw = text === '' ? null : text;
    }
    let finalCell: StoredValueCell | undefined;
    let changed: boolean;
    try {
      const norm = normalizeValue(def, raw, savedCell);
      if (norm.kind === 'clear') {
        finalCell = undefined;
        changed = savedCell !== undefined;
      } else {
        finalCell = norm.cell;
        changed = !savedCell || savedCell.t !== norm.cell.t || savedCell.v !== norm.cell.v;
        // An untouched, unchecked checkbox with nothing stored is "no answer".
        if (def.fieldType === 'checkbox' && !savedCell && norm.cell.v === false) {
          finalCell = undefined;
          changed = false;
        }
      }
    } catch (err) {
      errors[def.id] = err instanceof CustomFieldError ? err.message : 'Invalid value.';
      continue;
    }
    if (def.config.required === true && !hasRequiredValue(def, finalCell)) {
      errors[def.id] =
        def.fieldType === 'checkbox' ? `"${def.label}" must be ticked.` : `"${def.label}" is required.`;
      continue;
    }
    if (changed) values[def.id] = raw;
  }
  return { values, errors };
}

// ------------------------------------------------------------ table columns

export interface TableColumnPrefs {
  /** Explicit visibility overrides: definitionId → visible. */
  visible?: Record<string, boolean>;
  /** User column order (definition ids). Unlisted columns follow in default order. */
  order?: string[];
}

export function resolveTableColumns(
  defs: CustomFieldDefinition[],
  prefs: TableColumnPrefs | undefined
): CustomFieldDefinition[] {
  const base = sortDefinitions(defs.filter((d) => d.status === 'active'));
  const order = prefs?.order || [];
  const rank = new Map(order.map((id, i) => [id, i]));
  const ordered = [...base].sort((a, b) => {
    const ra = rank.has(a.id) ? (rank.get(a.id) as number) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.id) ? (rank.get(b.id) as number) : Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
  return ordered.filter((d) => {
    const o = prefs?.visible?.[d.id];
    return o === undefined ? d.config.showInTable !== false : o;
  });
}

export function compareCustomValues(
  def: CustomFieldDefinition,
  a: CustomValue | undefined,
  b: CustomValue | undefined
): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1; // blanks last
  if (b === undefined) return -1;
  if (isNumericType(def.fieldType)) return Number(a) - Number(b);
  if (def.fieldType === 'checkbox') return Number(a === true) - Number(b === true);
  return formatCustomValue(def, a).localeCompare(formatCustomValue(def, b));
}

// ------------------------------------------------------------ filters

export interface CustomFilter {
  text?: string;
  min?: string;
  max?: string;
  from?: string;
  to?: string;
  optionId?: string;
  /** 'yes' | 'no' | '' */
  bool?: string;
}
export type CustomFilters = Record<string, CustomFilter>;

export function isFilterActive(f: CustomFilter | undefined): boolean {
  if (!f) return false;
  return Boolean(
    (f.text && f.text.trim()) || f.min?.trim() || f.max?.trim() || f.from || f.to || f.optionId || f.bool
  );
}

export function hasActiveCustomFilters(filters: CustomFilters): boolean {
  return Object.values(filters).some(isFilterActive);
}

export function matchesCustomFilter(
  def: CustomFieldDefinition,
  value: CustomValue | undefined,
  f: CustomFilter
): boolean {
  if (!isFilterActive(f)) return true;
  switch (def.fieldType) {
    case 'checkbox':
      if (f.bool === 'yes') return value === true;
      if (f.bool === 'no') return value !== true;
      return true;
    case 'dropdown':
      return !f.optionId || value === f.optionId;
    case 'date': {
      if (value === undefined) return false;
      const v = String(value);
      if (f.from && v < f.from) return false;
      if (f.to && v > f.to) return false;
      return true;
    }
    case 'number':
    case 'decimal':
    case 'currency':
    case 'percentage': {
      const hasMin = f.min !== undefined && f.min.trim() !== '' && Number.isFinite(Number(f.min));
      const hasMax = f.max !== undefined && f.max.trim() !== '' && Number.isFinite(Number(f.max));
      if (!hasMin && !hasMax) return true;
      if (value === undefined) return false; // blank is not zero
      const n = Number(value);
      if (hasMin && n < Number(f.min)) return false;
      if (hasMax && n > Number(f.max)) return false;
      return true;
    }
    default: {
      const t = (f.text || '').trim().toLowerCase();
      if (!t) return true;
      return value !== undefined && String(value).toLowerCase().includes(t);
    }
  }
}

export function matchesCustomFilters(
  defs: CustomFieldDefinition[],
  values: CustomValueMap | undefined,
  filters: CustomFilters
): boolean {
  for (const d of defs) {
    const f = filters[d.id];
    if (!isFilterActive(f)) continue;
    if (!matchesCustomFilter(d, values?.[d.id], f)) return false;
  }
  return true;
}

// ------------------------------------------------------------ lookups

export function recordLookupKey(parentKey: string, periodLabel?: string): string {
  return `${parentKey}\u0001${periodLabel ?? ''}`;
}

// ------------------------------------------------------------ exports

/** What the exports need from the custom-fields store (satisfied by the React context). */
export interface CustomFieldSource {
  activeFor: (entityType: CustomEntityType) => CustomFieldDefinition[];
  valuesFor: (entityType: CustomEntityType, parentKey: string, periodLabel?: string) => CustomValueMap | undefined;
}

export interface CustomExportColumn {
  def: CustomFieldDefinition;
  /** Configured label; disambiguated when it would collide with another header. */
  header: string;
}

/**
 * Export columns for the active custom fields of the given record types, in
 * display order. Headers are the configured labels; a label that repeats (or
 * equals a standard header, case-insensitively) gets a suffix so a re-import
 * can tell the columns apart. Archived fields are not exported.
 */
export function customExportColumns(
  source: CustomFieldSource | undefined,
  entityTypes: CustomEntityType[],
  reservedHeaders: string[] = []
): CustomExportColumn[] {
  if (!source) return [];
  const taken = new Set(reservedHeaders.map((h) => h.trim().toLowerCase()));
  const defs = entityTypes.flatMap((t) => source.activeFor(t));
  const out: CustomExportColumn[] = [];
  for (const def of defs) {
    let header = def.label;
    if (taken.has(header.trim().toLowerCase())) {
      header = `${def.label} (custom)`;
      let n = 2;
      while (taken.has(header.trim().toLowerCase())) header = `${def.label} (custom ${n++})`;
    }
    taken.add(header.trim().toLowerCase());
    out.push({ def, header });
  }
  return out;
}

/** Cell values for one record, aligned with `columns` (blank when no value is stored). */
export function customExportCells(
  source: CustomFieldSource | undefined,
  columns: CustomExportColumn[],
  refs: Partial<Record<CustomEntityType, { parentKey: string; periodLabel?: string } | undefined>>
): Array<string | number> {
  return columns.map(({ def }) => {
    const ref = refs[def.entityType];
    if (!source || !ref) return '';
    const v = source.valuesFor(def.entityType, ref.parentKey, ref.periodLabel)?.[def.id];
    return exportCustomValue(def, v);
  });
}
