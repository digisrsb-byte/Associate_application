import { describe, expect, it } from 'vitest';
import type { CustomFieldDefinition, CustomFieldType } from '../../src/customFields/types.ts';
import {
  buildCustomImportDraft,
  coerceCell,
  detectUnknownColumns,
  draftPreview,
  isColumnDecision,
  profileColumns,
  suggestExistingDefinitions,
  suggestFieldType,
  type ColumnDecision,
  type CustomImportRow,
} from '../../src/import/customColumnImport.ts';

const NOW = '2024-01-01T00:00:00.000Z';

function def(over: Partial<CustomFieldDefinition> & { id: string; fieldType: CustomFieldType }): CustomFieldDefinition {
  return {
    entityType: 'it_client',
    fieldKey: over.id,
    label: over.id,
    description: '',
    config: {},
    status: 'active',
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    rowVersion: 1,
    ...over,
  };
}

const rows = (items: Array<[number, string, string, Record<string, unknown>]>): CustomImportRow[] =>
  items.map(([row, parent, period, cells]) => ({ row, parent, period, cells }));

describe('detectUnknownColumns', () => {
  it('lists unmapped headings, skips derived and blank/duplicate headings, never drops silently', () => {
    const headings = ['PAN', 'Name', 'Outstanding', 'Receipt %', 'Region', '', 'Region', 'Notes'];
    const mapping = { pan: 'PAN', name: 'Name', outstanding: 'Outstanding' };
    const { unknown, derived } = detectUnknownColumns(headings, mapping);
    expect(unknown).toEqual(['Region', 'Notes']);
    expect(derived).toContain('Receipt %');
    expect(unknown).not.toContain('PAN');
  });
});

describe('suggestFieldType', () => {
  it('suggests by values and never suggests currency / percentage', () => {
    expect(suggestFieldType('X', [100, 250, 300]).fieldType).toBe('number');
    expect(suggestFieldType('X', [10.5, 20.25]).fieldType).toBe('decimal');
    expect(suggestFieldType('X', ['Yes', 'no', 'YES']).fieldType).toBe('checkbox');
    expect(suggestFieldType('X', [new Date('2024-05-01T00:00:00Z')]).fieldType).toBe('date');
    expect(suggestFieldType('X', ['a@b.com', 'c@d.org']).fieldType).toBe('email');
    expect(suggestFieldType('X', ['https://example.com']).fieldType).toBe('url');
    expect(suggestFieldType('X', []).fieldType).toBe('text');
    const amountLike = suggestFieldType('Fees Pending', [1500, 2000, 3500.5]);
    expect(['currency', 'percentage']).not.toContain(amountLike.fieldType);
    const pct = suggestFieldType('Discount %', [10, 20, 30]);
    expect(['currency', 'percentage']).not.toContain(pct.fieldType);
  });

  it('suggests a dropdown for a few repeated values and carries the options', () => {
    const s = suggestFieldType('Segment', ['Retail', 'Retail', 'Corporate', 'Corporate', 'Retail', 'Corporate']);
    expect(s.fieldType).toBe('dropdown');
    expect(s.dropdownOptions).toEqual(expect.arrayContaining(['Retail', 'Corporate']));
  });
});

describe('coerceCell: blank vs zero vs invalid', () => {
  const number = def({ id: 'n', fieldType: 'number' });
  it('blank is a skip, explicit zero is a value', () => {
    expect(coerceCell(number, '')).toEqual({ kind: 'skip' });
    expect(coerceCell(number, null)).toEqual({ kind: 'skip' });
    expect(coerceCell(number, undefined)).toEqual({ kind: 'skip' });
    expect(coerceCell(number, '   ')).toEqual({ kind: 'skip' });
    const zero = coerceCell(number, 0);
    expect(zero.kind).toBe('value');
    const zeroText = coerceCell(number, '0');
    expect(zeroText.kind).toBe('value');
  });

  it('checkbox false is a real value, not a skip', () => {
    const cb = def({ id: 'c', fieldType: 'checkbox' });
    expect(coerceCell(cb, false)).toEqual({ kind: 'value', raw: false });
    expect(coerceCell(cb, 'No')).toEqual({ kind: 'value', raw: false });
    expect(coerceCell(cb, 'Yes')).toEqual({ kind: 'value', raw: true });
    expect(coerceCell(cb, 'maybe').kind).toBe('invalid');
  });

  it('reports invalid values clearly instead of coercing silently', () => {
    expect(coerceCell(number, 'abc').kind).toBe('invalid');
    expect(coerceCell(number, 12.5).kind).toBe('invalid'); // whole numbers only
    expect(coerceCell(def({ id: 'e', fieldType: 'email' }), 'not-an-email').kind).toBe('invalid');
    expect(coerceCell(def({ id: 'd', fieldType: 'date' }), 'not a date').kind).toBe('invalid');
    const bad = coerceCell(number, 'abc');
    expect(bad.kind === 'invalid' && bad.message.length > 0).toBe(true);
  });

  it('strips currency symbols/commas for numeric types and maps dropdown labels', () => {
    const cur = def({ id: 'cur', fieldType: 'currency', config: { decimals: 2 } });
    const r = coerceCell(cur, '₹1,250.50');
    expect(r.kind).toBe('value');
    const dd = def({
      id: 'dd',
      fieldType: 'dropdown',
      config: { options: [{ id: 'opt_1', label: 'Retail', active: true }] },
    });
    expect(coerceCell(dd, 'retail')).toEqual({ kind: 'value', raw: 'opt_1' });
    expect(coerceCell(dd, 'Unknown').kind).toBe('invalid');
  });
});

describe('isColumnDecision', () => {
  it('accepts well-formed decisions only', () => {
    expect(isColumnDecision({ heading: 'A', action: 'exclude' })).toBe(true);
    expect(isColumnDecision({ heading: 'A', action: 'existing', definitionId: 'cf_1' })).toBe(true);
    expect(isColumnDecision({ heading: 'A', action: 'new', label: 'A', fieldType: 'text', scope: 'parent' })).toBe(true);
    expect(isColumnDecision({ heading: 'A', action: 'new', label: 'A', fieldType: 'bogus', scope: 'parent' })).toBe(false);
    expect(isColumnDecision({ heading: 'A', action: 'existing' })).toBe(false);
    expect(isColumnDecision({ heading: '', action: 'exclude' })).toBe(false);
    expect(isColumnDecision(null)).toBe(false);
  });
});

describe('suggestExistingDefinitions', () => {
  it('matches active definitions of the domain by label, ignoring a "(custom)" suffix', () => {
    const defs = [
      def({ id: 'a', fieldType: 'text', label: 'Region' }),
      def({ id: 'b', fieldType: 'text', label: 'Region', entityType: 'gst_company' }),
      def({ id: 'c', fieldType: 'text', label: 'Region', status: 'archived' }),
    ];
    expect(suggestExistingDefinitions('Region (custom)', defs, 'it').map((d) => d.id)).toEqual(['a']);
    expect(suggestExistingDefinitions('region', defs, 'gst').map((d) => d.id)).toEqual(['b']);
  });
});

describe('buildCustomImportDraft', () => {
  const regionDef = def({ id: 'cf_region', fieldType: 'text', label: 'Region' });
  const periodDef = def({ id: 'cf_remark', fieldType: 'text', label: 'Remark2', entityType: 'it_filing' });
  const base = {
    domain: 'it' as const,
    mappedHeadings: ['PAN', 'AY'],
    definitions: [regionDef, periodDef],
    isValidRecord: (parent: string, period: string) =>
      parent === 'AAAAA1111A' && (period === '' || period === '2024-25' || period === '2023-24'),
  };
  const data = rows([
    [2, 'AAAAA1111A', '2023-24', { Region: 'North', Score: 0, Flag: 'yes' }],
    [3, 'AAAAA1111A', '2024-25', { Region: '', Score: '', Flag: '' }],
    [4, 'ZZZZZ9999Z', '2024-25', { Region: 'South', Score: 5, Flag: 'no' }],
  ]);

  it('requires a decision for every unknown column and rejects decisions on mapped columns', () => {
    const missing = buildCustomImportDraft({
      ...base,
      decisions: [{ heading: 'Region', action: 'existing', definitionId: 'cf_region' }],
      unknownHeadings: ['Region', 'Score'],
      rows: data,
    });
    expect(missing.ok).toBe(false);

    const mapped = buildCustomImportDraft({
      ...base,
      decisions: [
        { heading: 'Region', action: 'exclude' },
        { heading: 'PAN', action: 'exclude' },
      ],
      unknownHeadings: ['Region'],
      rows: data,
    });
    expect(mapped.ok).toBe(false);
  });

  it('rejects archived / wrong-module existing fields and duplicate or colliding new labels', () => {
    const archived = def({ id: 'cf_old', fieldType: 'text', label: 'Old', status: 'archived' });
    const gst = def({ id: 'cf_gst', fieldType: 'text', label: 'G', entityType: 'gst_company' });
    for (const d of [archived, gst]) {
      const res = buildCustomImportDraft({
        ...base,
        definitions: [...base.definitions, d],
        decisions: [{ heading: 'Region', action: 'existing', definitionId: d.id }],
        unknownHeadings: ['Region'],
        rows: data,
      });
      expect(res.ok).toBe(false);
    }
    const clash = buildCustomImportDraft({
      ...base,
      decisions: [{ heading: 'Region', action: 'new', label: 'region', fieldType: 'text', scope: 'parent' }],
      unknownHeadings: ['Region'],
      rows: data,
    });
    expect(clash.ok).toBe(false);
    const dup = buildCustomImportDraft({
      ...base,
      decisions: [
        { heading: 'Region', action: 'new', label: 'Same', fieldType: 'text', scope: 'parent' },
        { heading: 'Score', action: 'new', label: 'same', fieldType: 'number', scope: 'parent' },
      ],
      unknownHeadings: ['Region', 'Score'],
      rows: data,
    });
    expect(dup.ok).toBe(false);
  });

  it('builds per-record values: blanks skipped, zero and false kept, unknown records ignored', () => {
    const decisions: ColumnDecision[] = [
      { heading: 'Region', action: 'existing', definitionId: 'cf_region' },
      { heading: 'Score', action: 'new', label: 'Score', fieldType: 'number', scope: 'period' },
      { heading: 'Flag', action: 'new', label: 'Flag', fieldType: 'checkbox', scope: 'period' },
    ];
    const res = buildCustomImportDraft({ ...base, decisions, unknownHeadings: ['Region', 'Score', 'Flag'], rows: data });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const d = res.draft;
    expect(d.newDefinitions).toHaveLength(2);
    const [score, flag] = d.newDefinitions;
    // 2023-24 filing: Score 0 and Flag true are real values; Region goes to the parent record
    const f2023 = d.records.find((r) => r.period === '2023-24');
    expect(f2023?.values[score.tempId]).toBe(0);
    expect(f2023?.values[flag.tempId]).toBe(true);
    const parent = d.records.find((r) => r.period === undefined);
    expect(parent?.values.cf_region).toBe('North');
    // 2024-25 filing row is entirely blank → no record, nothing cleared
    expect(d.records.find((r) => r.period === '2024-25')).toBeUndefined();
    // unknown parent row never appears
    expect(d.records.some((r) => r.parent === 'ZZZZZ9999Z')).toBe(false);
    expect(d.stats.cellsInvalid).toBe(0);
    const preview = draftPreview(d);
    expect(preview.newFields).toBe(2);
    expect(JSON.stringify(preview)).not.toContain('AAAAA1111A');
  });

  it('reports invalid cells with row and heading and does not write them', () => {
    const bad = rows([[7, 'AAAAA1111A', '2024-25', { Score: 'abc', Region: 'North' }]]);
    const res = buildCustomImportDraft({
      ...base,
      decisions: [
        { heading: 'Score', action: 'new', label: 'Score', fieldType: 'number', scope: 'period' },
        { heading: 'Region', action: 'existing', definitionId: 'cf_region' },
      ],
      unknownHeadings: ['Score', 'Region'],
      rows: bad,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.draft.invalid).toEqual([expect.objectContaining({ row: 7, heading: 'Score' })]);
    expect(res.draft.stats.cellsInvalid).toBe(1);
    const filing = res.draft.records.find((r) => r.period === '2024-25');
    expect(filing).toBeUndefined();
    expect(res.draft.records.find((r) => r.period === undefined)?.values.cf_region).toBe('North');
  });

  it('counts differing client-level values from several rows instead of hiding them', () => {
    const multi = rows([
      [2, 'AAAAA1111A', '2023-24', { Region: 'North' }],
      [3, 'AAAAA1111A', '2024-25', { Region: 'South' }],
      [4, 'AAAAA1111A', '2025-26', { Region: 'South' }],
    ]);
    const res = buildCustomImportDraft({
      ...base,
      isValidRecord: () => true,
      decisions: [{ heading: 'Region', action: 'existing', definitionId: 'cf_region' }],
      unknownHeadings: ['Region'],
      rows: multi,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // North -> South is a conflict; South -> South is not.
    expect(res.draft.stats.conflicts).toBe(1);
    expect(res.draft.records.find((r) => r.period === undefined)?.values.cf_region).toBe('South');
    expect(draftPreview(res.draft).columns[0].conflicts).toBe(1);

    const same = buildCustomImportDraft({
      ...base,
      isValidRecord: () => true,
      decisions: [{ heading: 'Region', action: 'existing', definitionId: 'cf_region' }],
      unknownHeadings: ['Region'],
      rows: rows([
        [2, 'AAAAA1111A', '2023-24', { Region: 'North' }],
        [3, 'AAAAA1111A', '2024-25', { Region: 'North' }],
      ]),
    });
    expect(same.ok && same.draft.stats.conflicts).toBe(0);
  });

  it('exclusions need no values and are listed', () => {
    const res = buildCustomImportDraft({
      ...base,
      decisions: [{ heading: 'Region', action: 'exclude' }],
      unknownHeadings: ['Region'],
      rows: data,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.draft.excluded).toEqual(['Region']);
      expect(res.draft.records).toHaveLength(0);
    }
  });
});

describe('profileColumns', () => {
  it('counts blanks and keeps a few samples', () => {
    const p = profileColumns(['A'], rows([[2, 'x', 'y', { A: 'one' }], [3, 'x', 'y', { A: '' }], [4, 'x', 'y', { A: 'two' }]]));
    expect(p[0].nonBlank).toBe(2);
    expect(p[0].blank).toBe(1);
    expect(p[0].samples).toEqual(['one', 'two']);
  });
});
