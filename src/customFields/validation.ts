/**
 * Server-side validation and normalisation for custom-field definitions and
 * values. Pure functions — no I/O. Every write path must go through here.
 */
import { validateOptionalEmail } from '../utils/fieldValidation.ts';
import {
  CUSTOM_FIELD_TYPES,
  CustomFieldError,
  type CustomEntityType,
  type CustomFieldConfig,
  type CustomFieldDefinition,
  type CustomFieldType,
  type CustomValue,
  type DropdownOption,
  type StoredValueCell,
  isCustomEntityType,
} from './types.ts';

export const LIMITS = {
  LABEL_MAX: 80,
  DESCRIPTION_MAX: 200,
  FIELD_KEY_MAX: 40,
  TEXT_DEFAULT: 255,
  TEXT_MAX: 1000,
  LONG_TEXT_DEFAULT: 10_000,
  LONG_TEXT_MAX: 20_000,
  URL_MAX: 2048,
  EMAIL_MAX: 254,
  PHONE_MIN_DIGITS: 7,
  PHONE_MAX_DIGITS: 15,
  OPTIONS_MAX: 200,
  OPTION_LABEL_MAX: 80,
  SORT_ORDER_MAX: 1_000_000,
  DEFINITIONS_PER_ENTITY: 200,
  DEFINITIONS_PER_ORG: 1000,
  DATE_MIN_YEAR: 1900,
  DATE_MAX_YEAR: 2100,
  /** Significant digits a JS double represents exactly. */
  EXACT_DIGITS: 15,
} as const;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_WS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function isCustomFieldType(v: unknown): v is CustomFieldType {
  return typeof v === 'string' && (CUSTOM_FIELD_TYPES as readonly string[]).includes(v);
}

function fail(code: string, message: string, status = 400): never {
  throw new CustomFieldError(code, message, status);
}

export type StorageColumn = 'text' | 'number' | 'bool' | 'date';

export function storageColumnFor(fieldType: CustomFieldType): StorageColumn {
  switch (fieldType) {
    case 'number':
    case 'decimal':
    case 'currency':
    case 'percentage':
      return 'number';
    case 'checkbox':
      return 'bool';
    case 'date':
      return 'date';
    default:
      return 'text';
  }
}

export function cleanLabel(raw: unknown, what = 'Label'): string {
  if (typeof raw !== 'string') fail('INVALID_LABEL', `${what} is required.`);
  const t = raw.trim().replace(/\s+/g, ' ');
  if (!t) fail('INVALID_LABEL', `${what} is required.`);
  if (t.length > LIMITS.LABEL_MAX) {
    fail('INVALID_LABEL', `${what} must be at most ${LIMITS.LABEL_MAX} characters.`);
  }
  if (CONTROL.test(t)) fail('INVALID_LABEL', `${what} contains invalid characters.`);
  return t;
}

function trimUnderscores(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === '_') start++;
  while (end > start && s[end - 1] === '_') end--;
  return s.slice(start, end);
}

export function slugifyFieldKey(label: string): string {
  const lowered = label.toLowerCase().normalize('NFKD');
  let out = '';
  let prevUnderscore = false;
  for (const ch of lowered) {
    const code = ch.codePointAt(0) ?? 0;
    const isAlpha = code >= 97 && code <= 122;
    const isDigit = code >= 48 && code <= 57;
    if (isAlpha || isDigit) {
      out += ch;
      prevUnderscore = false;
    } else if (!prevUnderscore) {
      out += '_';
      prevUnderscore = true;
    }
  }
  let s = trimUnderscores(out);
  if (!s || !(s.charCodeAt(0) >= 97 && s.charCodeAt(0) <= 122)) {
    s = trimUnderscores(`f_${s}`);
  }
  if (s === 'f') s = 'f_field';
  return trimUnderscores(s.slice(0, LIMITS.FIELD_KEY_MAX)) || 'f_field';
}

const FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
export function isValidFieldKey(v: string): boolean {
  return FIELD_KEY_RE.test(v);
}

function cleanDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') fail('INVALID_DESCRIPTION', 'Description must be text.');
  const t = raw.trim();
  if (t.length > LIMITS.DESCRIPTION_MAX) {
    fail('INVALID_DESCRIPTION', `Description must be at most ${LIMITS.DESCRIPTION_MAX} characters.`);
  }
  if (CONTROL.test(t)) fail('INVALID_DESCRIPTION', 'Description contains invalid characters.');
  return t;
}

function cleanSortOrder(raw: unknown, fallback = 0): number {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || Math.abs(raw) > LIMITS.SORT_ORDER_MAX) {
    fail('INVALID_SORT_ORDER', 'Sort order must be a whole number.');
  }
  return raw;
}

function assertKeys(cfg: Record<string, unknown>, allowed: string[]): void {
  for (const k of Object.keys(cfg)) {
    if (!allowed.includes(k)) fail('INVALID_CONFIG', `Unsupported setting "${k}" for this field type.`);
  }
}

function cfgInt(raw: unknown, name: string, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    fail('INVALID_CONFIG', `${name} must be a whole number between ${min} and ${max}.`);
  }
  return raw;
}

function cfgBound(raw: unknown, name: string, decimals: number): number {
  const maxAbs = maxAbsFor(decimals);
  if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) >= maxAbs) {
    fail('INVALID_CONFIG', `${name} must be a number within range.`);
  }
  return raw;
}

function maxAbsFor(decimals: number): number {
  return 10 ** (LIMITS.EXACT_DIGITS - decimals);
}

export function buildOptions(
  raw: unknown,
  newOptionId: () => string,
  existing: DropdownOption[] = []
): DropdownOption[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail('INVALID_CONFIG', 'A dropdown needs at least one option.');
  }
  if (raw.length > LIMITS.OPTIONS_MAX) {
    fail('INVALID_CONFIG', `A dropdown can have at most ${LIMITS.OPTIONS_MAX} options.`);
  }
  const byId = new Map(existing.map((o) => [o.id, o]));
  const seenLabels = new Set<string>();
  const seenIds = new Set<string>();
  const out: DropdownOption[] = [];
  for (const item of raw) {
    let id: string | undefined;
    let label: unknown;
    let active = true;
    if (typeof item === 'string') {
      label = item;
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      id = typeof o.id === 'string' ? o.id : undefined;
      label = o.label;
      if (o.active !== undefined) {
        if (typeof o.active !== 'boolean') fail('INVALID_CONFIG', 'Option active flag must be true or false.');
        active = o.active;
      }
    } else {
      fail('INVALID_CONFIG', 'Invalid dropdown option.');
    }
    const clean = cleanLabel(label, 'Option label');
    if (clean.length > LIMITS.OPTION_LABEL_MAX) fail('INVALID_CONFIG', 'Option label too long.');
    const lower = clean.toLowerCase();
    if (seenLabels.has(lower)) fail('DUPLICATE_OPTION', `Duplicate option "${clean}".`, 409);
    seenLabels.add(lower);
    if (id !== undefined) {
      if (!byId.has(id)) fail('INVALID_CONFIG', 'Unknown dropdown option id.');
      if (seenIds.has(id)) fail('INVALID_CONFIG', 'Duplicate dropdown option id.');
    } else {
      id = newOptionId();
      while (byId.has(id) || seenIds.has(id)) id = newOptionId();
    }
    seenIds.add(id);
    out.push({ id, label: clean, active });
  }
  for (const e of existing) {
    if (!seenIds.has(e.id)) {
      fail('OPTION_REMOVAL_NOT_ALLOWED', 'Dropdown options cannot be removed; deactivate them instead.', 409);
    }
  }
  return out;
}

const FLAG_KEYS = ['required', 'showInTable'] as const;

/** Splits the type-independent flags (required / showInTable) from a raw config. */
function splitFlags(
  raw: unknown,
  current: CustomFieldConfig = {}
): { rest: Record<string, unknown>; flags: Pick<CustomFieldConfig, 'required' | 'showInTable'> } {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    fail('INVALID_CONFIG', 'Config must be an object.');
  }
  const rest = { ...((raw ?? {}) as Record<string, unknown>) };
  const flags: Pick<CustomFieldConfig, 'required' | 'showInTable'> = {};
  let required = current.required;
  let showInTable = current.showInTable;
  for (const k of FLAG_KEYS) {
    if (!(k in rest)) continue;
    const v = rest[k];
    delete rest[k];
    if (v !== undefined && typeof v !== 'boolean') fail('INVALID_CONFIG', `${k} must be true or false.`);
    if (k === 'required') required = v as boolean | undefined;
    else showInTable = v as boolean | undefined;
  }
  // Only the non-default values are stored.
  if (required === true) flags.required = true;
  if (showInTable === false) flags.showInTable = false;
  return { rest, flags };
}

/** Validates + defaults config for a field type. */
export function buildConfig(
  fieldType: CustomFieldType,
  raw: unknown,
  newOptionId: () => string
): CustomFieldConfig {
  const { rest, flags } = splitFlags(raw);
  return { ...buildTypeConfig(fieldType, rest, newOptionId), ...flags };
}

function buildTypeConfig(
  fieldType: CustomFieldType,
  raw: unknown,
  newOptionId: () => string
): CustomFieldConfig {
  const cfg = (raw === undefined || raw === null ? {} : raw) as Record<string, unknown>;
  if (typeof cfg !== 'object' || Array.isArray(cfg)) fail('INVALID_CONFIG', 'Config must be an object.');
  switch (fieldType) {
    case 'text':
      assertKeys(cfg, ['maxLength']);
      return {
        maxLength:
          cfg.maxLength === undefined
            ? LIMITS.TEXT_DEFAULT
            : cfgInt(cfg.maxLength, 'maxLength', 1, LIMITS.TEXT_MAX),
      };
    case 'longText':
      assertKeys(cfg, ['maxLength']);
      return {
        maxLength:
          cfg.maxLength === undefined
            ? LIMITS.LONG_TEXT_DEFAULT
            : cfgInt(cfg.maxLength, 'maxLength', 1, LIMITS.LONG_TEXT_MAX),
      };
    case 'number': {
      assertKeys(cfg, ['min', 'max']);
      const out: CustomFieldConfig = {};
      if (cfg.min !== undefined) out.min = cfgInt(cfg.min, 'min', -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
      if (cfg.max !== undefined) out.max = cfgInt(cfg.max, 'max', -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
      checkRange(out);
      return out;
    }
    case 'decimal': {
      assertKeys(cfg, ['decimals', 'min', 'max']);
      const decimals = cfg.decimals === undefined ? 4 : cfgInt(cfg.decimals, 'decimals', 0, 6);
      const out: CustomFieldConfig = { decimals };
      if (cfg.min !== undefined) out.min = cfgBound(cfg.min, 'min', decimals);
      if (cfg.max !== undefined) out.max = cfgBound(cfg.max, 'max', decimals);
      checkRange(out);
      return out;
    }
    case 'currency': {
      assertKeys(cfg, ['currencyCode', 'min', 'max']);
      const code = cfg.currencyCode === undefined ? 'INR' : cfg.currencyCode;
      if (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)) {
        fail('INVALID_CONFIG', 'currencyCode must be a 3-letter uppercase code.');
      }
      const out: CustomFieldConfig = { currencyCode: code, decimals: 2 };
      if (cfg.min !== undefined) out.min = cfgBound(cfg.min, 'min', 2);
      if (cfg.max !== undefined) out.max = cfgBound(cfg.max, 'max', 2);
      checkRange(out);
      return out;
    }
    case 'percentage': {
      assertKeys(cfg, ['decimals', 'min', 'max']);
      const decimals = cfg.decimals === undefined ? 2 : cfgInt(cfg.decimals, 'decimals', 0, 4);
      const out: CustomFieldConfig = {
        decimals,
        min: cfg.min === undefined ? 0 : cfgBound(cfg.min, 'min', decimals),
        max: cfg.max === undefined ? 100 : cfgBound(cfg.max, 'max', decimals),
      };
      if (out.min! < -1000 || out.max! > 1000) fail('INVALID_CONFIG', 'Percentage range must stay within -1000..1000.');
      checkRange(out);
      return out;
    }
    case 'dropdown':
      assertKeys(cfg, ['options']);
      return { options: buildOptions(cfg.options, newOptionId) };
    default:
      assertKeys(cfg, []);
      return {};
  }
}

function checkRange(c: CustomFieldConfig): void {
  if (c.min !== undefined && c.max !== undefined && c.min > c.max) {
    fail('INVALID_CONFIG', 'min cannot be greater than max.');
  }
}

export interface ValidatedDefinitionInput {
  entityType: CustomEntityType;
  label: string;
  description: string;
  fieldType: CustomFieldType;
  config: CustomFieldConfig;
  sortOrder: number;
}

export function validateDefinitionInput(
  input: unknown,
  newOptionId: () => string
): ValidatedDefinitionInput {
  if (!input || typeof input !== 'object') fail('INVALID_DEFINITION', 'Definition is required.');
  const o = input as Record<string, unknown>;
  if (!isCustomEntityType(o.entityType)) fail('INVALID_ENTITY_TYPE', 'Unsupported record type.');
  if (!isCustomFieldType(o.fieldType)) fail('INVALID_FIELD_TYPE', 'Unsupported field type.');
  return {
    entityType: o.entityType,
    label: cleanLabel(o.label),
    description: cleanDescription(o.description),
    fieldType: o.fieldType,
    config: buildConfig(o.fieldType, o.config, newOptionId),
    sortOrder: cleanSortOrder(o.sortOrder),
  };
}

export interface DefinitionPatch {
  label?: unknown;
  description?: unknown;
  sortOrder?: unknown;
  config?: unknown;
}

/** Validates an edit; constraints may only be widened. */
export function applyDefinitionPatch(
  def: CustomFieldDefinition,
  patch: DefinitionPatch,
  newOptionId: () => string
): { label: string; description: string; sortOrder: number; config: CustomFieldConfig } {
  if (!patch || typeof patch !== 'object') fail('INVALID_DEFINITION', 'Update is required.');
  for (const k of Object.keys(patch)) {
    if (!['label', 'description', 'sortOrder', 'config'].includes(k)) {
      fail(
        'IMMUTABLE_FIELD',
        `"${k}" cannot be changed after creation.`,
        409
      );
    }
  }
  let config = def.config;
  if (patch.config !== undefined) {
    const raw = patch.config as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('INVALID_CONFIG', 'Config must be an object.');
    if (def.fieldType === 'dropdown') {
      const { rest, flags } = splitFlags(raw, def.config);
      assertKeys(rest, ['options']);
      const options =
        rest.options === undefined
          ? def.config.options || []
          : buildOptions(rest.options, newOptionId, def.config.options || []);
      config = { options, ...flags };
    } else {
      const { rest, flags } = splitFlags(raw, def.config);
      const { required: _r, showInTable: _s, ...typeCfg } = def.config;
      void _r;
      void _s;
      const merged: Record<string, unknown> = { ...typeCfg, ...rest };
      if (def.fieldType === 'currency' && merged.currencyCode !== def.config.currencyCode) {
        fail('IMMUTABLE_FIELD', 'Currency code cannot be changed.', 409);
      }
      if (def.fieldType === 'currency') delete merged.decimals;
      config = { ...buildTypeConfig(def.fieldType, merged, newOptionId), ...flags };
      assertWidening(def, config);
    }
  }
  return {
    label: patch.label === undefined ? def.label : cleanLabel(patch.label),
    description: patch.description === undefined ? def.description : cleanDescription(patch.description),
    sortOrder: patch.sortOrder === undefined ? def.sortOrder : cleanSortOrder(patch.sortOrder),
    config,
  };
}

function assertWidening(def: CustomFieldDefinition, next: CustomFieldConfig): void {
  const old = def.config;
  const narrow = (what: string): never =>
    fail('CONSTRAINT_NARROWING', `${what} can only be widened after creation.`, 409);
  if (old.maxLength !== undefined && (next.maxLength ?? 0) < old.maxLength) narrow('maxLength');
  if (old.decimals !== undefined && (next.decimals ?? 0) < old.decimals) narrow('decimals');
  if (old.min !== undefined && (next.min === undefined ? false : next.min > old.min)) narrow('min');
  if (old.max !== undefined && (next.max === undefined ? false : next.max < old.max)) narrow('max');
  if (old.min === undefined && next.min !== undefined) narrow('min');
  if (old.max === undefined && next.max !== undefined) narrow('max');
}

// ------------------------------- values -------------------------------

export type NormalizedValue =
  | { kind: 'clear' }
  | { kind: 'set'; cell: StoredValueCell; value: CustomValue };

function isBlank(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
}

function parseDecimal(raw: unknown, decimals: number, label: string): number {
  let s: string;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) fail('INVALID_VALUE', `${label} must be a finite number.`);
    s = String(raw);
  } else if (typeof raw === 'string') {
    s = raw.trim();
  } else {
    return fail('INVALID_VALUE', `${label} must be a number.`);
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) fail('INVALID_VALUE', `${label} must be a plain decimal number.`);
  const [, frac = ''] = s.split('.');
  let significantFrac = frac;
  while (significantFrac.endsWith('0')) {
    significantFrac = significantFrac.slice(0, -1);
  }
  if (significantFrac.length > decimals) {
    fail('INVALID_VALUE', `${label} allows at most ${decimals} decimal place(s).`);
  }
  const n = Number(s);
  if (!Number.isFinite(n) || Math.abs(n) >= maxAbsFor(decimals)) {
    fail('INVALID_VALUE', `${label} is out of range.`);
  }
  return n === 0 ? 0 : n;
}

function checkBounds(n: number, cfg: CustomFieldConfig, label: string): void {
  if (cfg.min !== undefined && n < cfg.min) fail('INVALID_VALUE', `${label} must be at least ${cfg.min}.`);
  if (cfg.max !== undefined && n > cfg.max) fail('INVALID_VALUE', `${label} must be at most ${cfg.max}.`);
}

export function isRealIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < LIMITS.DATE_MIN_YEAR || y > LIMITS.DATE_MAX_YEAR) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function normalizeUrl(raw: unknown): string {
  if (typeof raw !== 'string') fail('INVALID_VALUE', 'URL must be text.');
  const s = raw.trim();
  if (s.length > LIMITS.URL_MAX) fail('INVALID_VALUE', `URL must be at most ${LIMITS.URL_MAX} characters.`);
  if (/\s/.test(s) || CONTROL.test(s)) fail('INVALID_VALUE', 'URL must not contain spaces or control characters.');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return fail('INVALID_VALUE', 'Enter a valid URL.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    fail('INVALID_VALUE', 'Only http and https URLs are allowed.');
  }
  if (u.username || u.password) fail('INVALID_VALUE', 'URLs with embedded credentials are not allowed.');
  if (!u.hostname) fail('INVALID_VALUE', 'Enter a valid URL.');
  return s;
}

function normalizePhone(raw: unknown): string {
  if (typeof raw !== 'string') fail('INVALID_VALUE', 'Phone must be text.');
  const s = raw.trim();
  if (!/^\+?[\d\s().-]+$/.test(s)) fail('INVALID_VALUE', 'Enter a valid phone number.');
  const plus = s.startsWith('+') ? '+' : '';
  const digits = s.replace(/\D/g, '');
  if (digits.length < LIMITS.PHONE_MIN_DIGITS || digits.length > LIMITS.PHONE_MAX_DIGITS) {
    fail('INVALID_VALUE', `Phone must have ${LIMITS.PHONE_MIN_DIGITS}-${LIMITS.PHONE_MAX_DIGITS} digits.`);
  }
  return `${plus}${digits}`;
}

/**
 * Normalises a raw value for a definition. Blank / null / undefined clears.
 * `existing` lets an unchanged dropdown value stay valid after its option
 * was deactivated.
 */
export function normalizeValue(
  def: Pick<CustomFieldDefinition, 'fieldType' | 'config' | 'label'>,
  raw: unknown,
  existing?: StoredValueCell
): NormalizedValue {
  if (def.fieldType === 'checkbox') {
    if (raw === null || raw === undefined) return { kind: 'clear' };
    if (typeof raw !== 'boolean') fail('INVALID_VALUE', 'Checkbox value must be true or false.');
    return { kind: 'set', cell: { t: 'bool', v: raw }, value: raw };
  }
  if (isBlank(raw)) return { kind: 'clear' };
  const cfg = def.config;
  const label = def.label;
  switch (def.fieldType) {
    case 'text': {
      if (typeof raw !== 'string') fail('INVALID_VALUE', `${label} must be text.`);
      const s = raw.trim();
      if (CONTROL.test(s)) fail('INVALID_VALUE', `${label} contains invalid characters.`);
      if (s.length > (cfg.maxLength ?? LIMITS.TEXT_DEFAULT)) {
        fail('INVALID_VALUE', `${label} must be at most ${cfg.maxLength ?? LIMITS.TEXT_DEFAULT} characters.`);
      }
      return { kind: 'set', cell: { t: 'text', v: s }, value: s };
    }
    case 'longText': {
      if (typeof raw !== 'string') fail('INVALID_VALUE', `${label} must be text.`);
      const s = raw.replace(/\r\n?/g, '\n').trim();
      if (CONTROL_EXCEPT_WS.test(s)) fail('INVALID_VALUE', `${label} contains invalid characters.`);
      if (s.length > (cfg.maxLength ?? LIMITS.LONG_TEXT_DEFAULT)) {
        fail('INVALID_VALUE', `${label} must be at most ${cfg.maxLength ?? LIMITS.LONG_TEXT_DEFAULT} characters.`);
      }
      return { kind: 'set', cell: { t: 'text', v: s }, value: s };
    }
    case 'number': {
      let n: number;
      if (typeof raw === 'number') {
        if (!Number.isSafeInteger(raw)) fail('INVALID_VALUE', `${label} must be a whole number.`);
        n = raw;
      } else if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
        n = Number(raw.trim());
        if (!Number.isSafeInteger(n)) fail('INVALID_VALUE', `${label} is out of range.`);
      } else {
        return fail('INVALID_VALUE', `${label} must be a whole number.`);
      }
      n = n === 0 ? 0 : n;
      checkBounds(n, cfg, label);
      return { kind: 'set', cell: { t: 'number', v: n }, value: n };
    }
    case 'decimal':
    case 'currency':
    case 'percentage': {
      const decimals = def.fieldType === 'currency' ? 2 : cfg.decimals ?? (def.fieldType === 'percentage' ? 2 : 4);
      const n = parseDecimal(raw, decimals, label);
      checkBounds(n, cfg, label);
      return { kind: 'set', cell: { t: 'number', v: n }, value: n };
    }
    case 'date': {
      if (typeof raw !== 'string' || !isRealIsoDate(raw.trim())) {
        fail('INVALID_VALUE', `${label} must be a valid date (YYYY-MM-DD).`);
      }
      const s = (raw as string).trim();
      return { kind: 'set', cell: { t: 'date', v: s }, value: s };
    }
    case 'dropdown': {
      if (typeof raw !== 'string') fail('INVALID_VALUE', `${label} must be an option id.`);
      const id = raw.trim();
      const opt = (cfg.options || []).find((o) => o.id === id);
      if (!opt) fail('INVALID_VALUE', `${label}: unknown option.`);
      const unchanged = existing && existing.t === 'text' && existing.v === id;
      if (!opt.active && !unchanged) fail('INVALID_VALUE', `${label}: option is no longer available.`);
      return { kind: 'set', cell: { t: 'text', v: id }, value: id };
    }
    case 'email': {
      if (typeof raw !== 'string') fail('INVALID_VALUE', `${label} must be text.`);
      const r = validateOptionalEmail(raw);
      if (!r.ok) fail('INVALID_VALUE', r.error);
      if (r.value.length > LIMITS.EMAIL_MAX) fail('INVALID_VALUE', 'Email is too long.');
      return { kind: 'set', cell: { t: 'text', v: r.value }, value: r.value };
    }
    case 'phone': {
      const s = normalizePhone(raw);
      return { kind: 'set', cell: { t: 'text', v: s }, value: s };
    }
    case 'url': {
      const s = normalizeUrl(raw);
      return { kind: 'set', cell: { t: 'text', v: s }, value: s };
    }
    default:
      return fail('INVALID_FIELD_TYPE', 'Unsupported field type.');
  }
}

/** A required field is satisfied by any stored value; a checkbox must be ticked. */
export function hasRequiredValue(
  def: Pick<CustomFieldDefinition, 'fieldType'>,
  cell: StoredValueCell | undefined
): boolean {
  if (!cell) return false;
  if (def.fieldType === 'checkbox') return cell.v === true;
  return true;
}

export function cellToValue(cell: StoredValueCell): CustomValue {
  return cell.v;
}

/** Defensive check used by storage adapters before persisting a cell. */
export function cellMatchesFieldType(fieldType: CustomFieldType, cell: StoredValueCell): boolean {
  const col = storageColumnFor(fieldType);
  return col === cell.t;
}
