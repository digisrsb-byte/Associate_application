import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  applyDefinitionPatch,
  buildConfig,
  isRealIsoDate,
  normalizeValue,
  slugifyFieldKey,
  validateDefinitionInput,
} from '../../src/customFields/validation.ts';
import type { CustomFieldDefinition, CustomFieldType } from '../../src/customFields/types.ts';

let n = 0;
const id = () => `opt_${++n}`;

function def(fieldType: CustomFieldType, config: Record<string, unknown> = {}): CustomFieldDefinition {
  return {
    id: 'cf_1',
    entityType: 'it_client',
    fieldKey: 'x',
    label: 'X',
    description: '',
    fieldType,
    config: buildConfig(fieldType, config, id),
    status: 'active',
    sortOrder: 0,
    createdAt: '',
    updatedAt: '',
    archivedAt: null,
    rowVersion: 1,
  };
}
const val = (d: CustomFieldDefinition, raw: unknown) => normalizeValue(d, raw);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

describe('definition validation', () => {
  it('accepts a valid definition for every entity and field type', () => {
    for (const entityType of ['it_client', 'it_filing', 'gst_company', 'gst_filing', 'others_work']) {
      const v = validateDefinitionInput({ entityType, label: '  Internal  note ', fieldType: 'text' }, id);
      expect(v.label).toBe('Internal note');
    }
    for (const t of ['text', 'number', 'decimal', 'currency', 'date', 'checkbox', 'percentage', 'longText', 'email', 'phone', 'url']) {
      expect(() => buildConfig(t as CustomFieldType, undefined, id)).not.toThrow();
    }
    expect(buildConfig('dropdown', { options: ['A', 'B'] }, id).options).toHaveLength(2);
  });

  it('rejects bad entity type, field type, label, config keys', () => {
    expect(code(() => validateDefinitionInput({ entityType: 'nope', label: 'a', fieldType: 'text' }, id))).toBe('INVALID_ENTITY_TYPE');
    expect(code(() => validateDefinitionInput({ entityType: 'it_client', label: 'a', fieldType: 'formula' }, id))).toBe('INVALID_FIELD_TYPE');
    expect(code(() => validateDefinitionInput({ entityType: 'it_client', label: '   ', fieldType: 'text' }, id))).toBe('INVALID_LABEL');
    expect(code(() => validateDefinitionInput({ entityType: 'it_client', label: 'x'.repeat(81), fieldType: 'text' }, id))).toBe('INVALID_LABEL');
    expect(code(() => buildConfig('text', { evil: 1 }, id))).toBe('INVALID_CONFIG');
    expect(code(() => buildConfig('number', { min: 5, max: 1 }, id))).toBe('INVALID_CONFIG');
    expect(code(() => buildConfig('dropdown', { options: [] }, id))).toBe('INVALID_CONFIG');
    expect(code(() => buildConfig('dropdown', { options: ['A', 'a'] }, id))).toBe('DUPLICATE_OPTION');
    expect(code(() => buildConfig('currency', { currencyCode: 'inr' }, id))).toBe('INVALID_CONFIG');
  });

  it('field key slugs are safe identifiers', () => {
    expect(slugifyFieldKey('GST Number (Alt)')).toBe('gst_number_alt');
    expect(slugifyFieldKey('2024 plan')).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(slugifyFieldKey('日本語')).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('fieldType and entityType are immutable; constraints may only widen', () => {
    const d = def('text', { maxLength: 50 });
    expect(code(() => applyDefinitionPatch(d, { fieldType: 'number' } as never, id))).toBe('IMMUTABLE_FIELD');
    expect(code(() => applyDefinitionPatch(d, { entityType: 'gst_company' } as never, id))).toBe('IMMUTABLE_FIELD');
    expect(code(() => applyDefinitionPatch(d, { config: { maxLength: 10 } }, id))).toBe('CONSTRAINT_NARROWING');
    expect(applyDefinitionPatch(d, { config: { maxLength: 100 } }, id).config.maxLength).toBe(100);
    const num = def('number', { min: 0, max: 10 });
    expect(code(() => applyDefinitionPatch(num, { config: { min: 5 } }, id))).toBe('CONSTRAINT_NARROWING');
    expect(applyDefinitionPatch(num, { config: { min: -5, max: 20 } }, id).config).toEqual({ min: -5, max: 20 });
    const cur = def('currency');
    expect(code(() => applyDefinitionPatch(cur, { config: { currencyCode: 'USD' } }, id))).toBe('IMMUTABLE_FIELD');
  });

  it('dropdown options can be added/deactivated but never removed', () => {
    const d = def('dropdown', { options: ['A', 'B'] });
    const [a, b] = d.config.options!;
    expect(code(() => applyDefinitionPatch(d, { config: { options: [{ id: a.id, label: 'A' }] } }, id))).toBe('OPTION_REMOVAL_NOT_ALLOWED');
    const next = applyDefinitionPatch(
      d,
      { config: { options: [{ id: a.id, label: 'A' }, { id: b.id, label: 'B', active: false }, 'C'] } },
      id
    );
    expect(next.config.options).toHaveLength(3);
    expect(next.config.options!.find((o) => o.id === b.id)!.active).toBe(false);
  });
});

describe('value normalisation', () => {
  it('blank clears; zero is a real value (blank-vs-zero)', () => {
    const d = def('number');
    expect(val(d, '')).toEqual({ kind: 'clear' });
    expect(val(d, null)).toEqual({ kind: 'clear' });
    expect(val(d, '   ')).toEqual({ kind: 'clear' });
    expect(val(d, 0)).toMatchObject({ kind: 'set', cell: { t: 'number', v: 0 } });
    expect(val(d, '0')).toMatchObject({ kind: 'set', cell: { t: 'number', v: 0 } });
    expect(val(def('decimal'), '0.0')).toMatchObject({ kind: 'set', cell: { v: 0 } });
    expect(val(def('checkbox'), false)).toMatchObject({ kind: 'set', cell: { t: 'bool', v: false } });
    expect(val(def('checkbox'), null)).toEqual({ kind: 'clear' });
  });

  it('text and longText respect length and control characters', () => {
    expect(val(def('text', { maxLength: 3 }), 'abc')).toMatchObject({ kind: 'set' });
    expect(code(() => val(def('text', { maxLength: 3 }), 'abcd'))).toBe('INVALID_VALUE');
    expect(code(() => val(def('text'), 'a\u0000b'))).toBe('INVALID_VALUE');
    expect(code(() => val(def('text'), 5))).toBe('INVALID_VALUE');
    expect(val(def('longText'), 'a\r\nb')).toMatchObject({ cell: { v: 'a\nb' } });
  });

  it('numbers: integer, decimal precision, range, no exponent, no overflow', () => {
    expect(code(() => val(def('number'), 1.5))).toBe('INVALID_VALUE');
    expect(code(() => val(def('number'), '1e3'))).toBe('INVALID_VALUE');
    expect(code(() => val(def('number'), 2 ** 60))).toBe('INVALID_VALUE');
    expect(code(() => val(def('number', { min: 1 }), 0))).toBe('INVALID_VALUE');
    expect(code(() => val(def('decimal', { decimals: 2 }), '1.234'))).toBe('INVALID_VALUE');
    expect(val(def('decimal', { decimals: 2 }), '1.230')).toMatchObject({ cell: { v: 1.23 } });
    expect(code(() => val(def('decimal'), 1e21))).toBe('INVALID_VALUE');
    expect(code(() => val(def('decimal'), 'NaN'))).toBe('INVALID_VALUE');
    expect(code(() => val(def('decimal'), Infinity))).toBe('INVALID_VALUE');
    expect(code(() => val(def('currency'), '10.001'))).toBe('INVALID_VALUE');
    expect(val(def('currency'), '1234567.89')).toMatchObject({ cell: { v: 1234567.89 } });
    // precision rule: |v| < 10^(15 - decimals)
    expect(code(() => val(def('currency'), '10000000000000'))).toBe('INVALID_VALUE');
    expect(val(def('currency'), '999999999999.99')).toMatchObject({ kind: 'set' });
    expect(val(def('number'), -0)).toMatchObject({ cell: { v: 0 } });
  });

  it('percentage defaults to 0-100', () => {
    expect(val(def('percentage'), '12.5')).toMatchObject({ cell: { v: 12.5 } });
    expect(code(() => val(def('percentage'), 101))).toBe('INVALID_VALUE');
    expect(code(() => val(def('percentage'), -1))).toBe('INVALID_VALUE');
  });

  it('dates must be real calendar dates', () => {
    expect(isRealIsoDate('2024-02-29')).toBe(true);
    expect(isRealIsoDate('2023-02-29')).toBe(false);
    expect(isRealIsoDate('2024-13-01')).toBe(false);
    expect(isRealIsoDate('1800-01-01')).toBe(false);
    expect(val(def('date'), '2024-04-01')).toMatchObject({ cell: { t: 'date', v: '2024-04-01' } });
    expect(code(() => val(def('date'), '01/04/2024'))).toBe('INVALID_VALUE');
    expect(code(() => val(def('date'), '2024-02-30'))).toBe('INVALID_VALUE');
  });

  it('dropdown: only known active options; unchanged inactive value tolerated', () => {
    const d = def('dropdown', { options: ['A', 'B'] });
    const [a] = d.config.options!;
    expect(val(d, a.id)).toMatchObject({ kind: 'set' });
    expect(code(() => val(d, 'opt_missing'))).toBe('INVALID_VALUE');
    const inactive = { ...d, config: { options: [{ ...a, active: false }, d.config.options![1]] } };
    expect(code(() => normalizeValue(inactive, a.id))).toBe('INVALID_VALUE');
    expect(normalizeValue(inactive, a.id, { t: 'text', v: a.id }).kind).toBe('set');
  });

  it('email, phone and url are normalised and safe', () => {
    expect(val(def('email'), ' User@Example.COM ')).toMatchObject({ cell: { v: 'user@example.com' } });
    expect(code(() => val(def('email'), 'not-an-email'))).toBe('INVALID_VALUE');
    expect(val(def('phone'), '+91 (98765) 43210')).toMatchObject({ cell: { v: '+919876543210' } });
    expect(code(() => val(def('phone'), '12'))).toBe('INVALID_VALUE');
    expect(code(() => val(def('phone'), 'call me'))).toBe('INVALID_VALUE');
    expect(val(def('url'), 'https://example.com/a?b=1')).toMatchObject({ kind: 'set' });
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'https://u:p@example.com', 'https://exa mple.com', 'example.com']) {
      expect(code(() => val(def('url'), bad))).toBe('INVALID_VALUE');
    }
  });
});

describe('custom-field sources never use PAN as an identifier', () => {
  it('has no `.pan` property access in any custom-fields module', () => {
    const dir = path.resolve(__dirname, '../../src/customFields');
    for (const f of fs.readdirSync(dir)) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(text, f).not.toMatch(/\.pan\b/);
      expect(text, f).not.toMatch(/\bpan:/i);
    }
  });
});
