import { describe, expect, it } from 'vitest';
import type { CustomEntityType, CustomFieldDefinition, CustomFieldType } from '../../src/customFields/types.ts';
import {
  buildCustomImportDraft,
  type ColumnDecision,
  type CustomImportRow,
} from '../../src/import/customColumnImport.ts';
import {
  checkCustomImport,
  IMPORT_CHECK_MAX_REPORTED,
  summarizeImportIssues,
  type ImportTarget,
} from '../../src/import/customRequiredCheck.ts';

const NOW = '2024-01-01T00:00:00.000Z';
const PAN = 'AAAAA1111A';
const PAN2 = 'BBBBB2222B';

function def(over: Partial<CustomFieldDefinition> & { id: string; fieldType: CustomFieldType; required?: boolean }): CustomFieldDefinition {
  const { required, ...rest } = over;
  return {
    entityType: 'it_client' as CustomEntityType,
    fieldKey: over.id,
    label: over.id,
    description: '',
    config: required ? { required: true } : {},
    status: 'active',
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    rowVersion: 1,
    ...rest,
  } as CustomFieldDefinition;
}

const region = def({ id: 'cf_region', label: 'Region', fieldType: 'text', required: true });
const score = def({ id: 'cf_score', label: 'Score', fieldType: 'number', required: true });
const flag = def({ id: 'cf_flag', label: 'Approved', fieldType: 'checkbox', required: true });
const remark = def({ id: 'cf_remark', label: 'Filing remark', fieldType: 'text', entityType: 'it_filing', required: true });
const optional = def({ id: 'cf_opt', label: 'Optional', fieldType: 'text' });

const rows = (items: Array<[number, string, string, Record<string, unknown>]>): CustomImportRow[] =>
  items.map(([row, parent, period, cells]) => ({ row, parent, period, cells }));

const targets = (...items: Array<[string, string[]]>): ImportTarget[] =>
  items.map(([parent, periods]) => ({ parent, label: parent, periods }));

const noStored = () => undefined;

function draftOf(definitions: CustomFieldDefinition[], decisions: ColumnDecision[], data: CustomImportRow[]) {
  const res = buildCustomImportDraft({
    domain: 'it',
    decisions,
    unknownHeadings: decisions.map((d) => d.heading),
    mappedHeadings: [],
    definitions,
    rows: data,
    isValidRecord: () => true,
  });
  if (!res.ok) throw new Error(res.errors.join(' '));
  return res.draft;
}

describe('checkCustomImport — required fields', () => {
  it('is not blocked and checks nothing when no field is required', () => {
    const r = checkCustomImport({
      domain: 'it',
      definitions: [optional],
      draft: null,
      rows: rows([[2, PAN, '2024-25', {}]]),
      targets: targets([PAN, ['2024-25']]),
      stored: noStored,
    });
    expect(r).toMatchObject({ blocked: false, total: 0, issues: [], requiredFields: [] });
  });

  it('reports the Excel row, record, field and column for every missing value; filled rows pass', () => {
    const data = rows([
      [2, PAN, '2024-25', { Area: 'North' }],
      [3, PAN2, '2024-25', { Area: '' }],
    ]);
    const draft = draftOf([region], [{ heading: 'Area', action: 'existing', definitionId: 'cf_region' }], data);
    const r = checkCustomImport({
      domain: 'it',
      definitions: [region],
      draft,
      rows: data,
      targets: targets([PAN, ['2024-25']], [PAN2, ['2024-25']]),
      stored: noStored,
    });
    expect(r.blocked).toBe(true);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({
      kind: 'required-missing',
      row: 3,
      record: PAN2,
      field: 'Region',
      column: 'Area',
    });
    expect(r.issues[0].message).toContain('Row 3');
    expect(r.issues[0].message).toContain('"Region"');
    expect(r.issues[0].message).toContain('column "Area" is blank');
  });

  it('says so when no column is mapped to a required field (never silently skipped)', () => {
    const data = rows([[2, PAN, '2024-25', {}]]);
    const r = checkCustomImport({
      domain: 'it',
      definitions: [region],
      draft: null,
      rows: data,
      targets: targets([PAN, ['2024-25']]),
      stored: noStored,
    });
    expect(r.blocked).toBe(true);
    expect(r.issues[0].column).toBeUndefined();
    expect(r.issues[0].message).toContain('no column in the file is mapped');
  });

  it('checks filing-level required fields once per applicable filing (and only those filings)', () => {
    const data = rows([
      [2, PAN, '2023-24', { R: 'x' }],
      [3, PAN, '2024-25', { R: '' }],
      [4, PAN, '2022-23', { R: '' }],
    ]);
    const draft = draftOf([remark], [{ heading: 'R', action: 'existing', definitionId: 'cf_remark' }], data);
    // 2022-23 is not applicable (e.g. a filing kept by "skip existing")
    const r = checkCustomImport({
      domain: 'it',
      definitions: [remark],
      draft,
      rows: data,
      targets: targets([PAN, ['2023-24', '2024-25']]),
      stored: noStored,
    });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ row: 3, period: '2024-25', field: 'Filing remark' });
    expect(r.recordsChecked).toBe(3); // client + 2 filings
  });

  it('a value already stored on an existing record satisfies the requirement; a missing one does not', () => {
    const data = rows([
      [2, PAN, '2024-25', {}],
      [3, PAN2, '2024-25', {}],
    ]);
    const r = checkCustomImport({
      domain: 'it',
      definitions: [region],
      draft: null,
      rows: data,
      targets: targets([PAN, []], [PAN2, []]),
      stored: (_et, parent) => (parent === PAN ? { cf_region: 'East' } : undefined),
    });
    expect(r.issues.map((i) => i.record)).toEqual([PAN2]);
  });

  it('explicit 0 satisfies a required number; blank does not; required checkbox must be TRUE', () => {
    const data = rows([
      [2, PAN, '2024-25', { S: 0, A: true }],
      [3, PAN2, '2024-25', { S: '', A: false }],
    ]);
    const defs = [score, flag];
    const draft = draftOf(
      defs,
      [
        { heading: 'S', action: 'existing', definitionId: 'cf_score' },
        { heading: 'A', action: 'existing', definitionId: 'cf_flag' },
      ],
      data
    );
    const r = checkCustomImport({
      domain: 'it',
      definitions: defs,
      draft,
      rows: data,
      targets: targets([PAN, []], [PAN2, []]),
      stored: noStored,
    });
    const byRec = r.issues.map((i) => `${i.record}:${i.field}`).sort();
    expect(byRec).toEqual([`${PAN2}:Approved`, `${PAN2}:Score`]);
    expect(r.issues.find((i) => i.field === 'Approved')!.message).toContain('must be ticked');
  });

  it('invalid cells are reported with row, column and reason; for a required field they are merged into ONE line', () => {
    const data = rows([
      [2, PAN, '2024-25', { S: 'abc', O: 12 }],
      [3, PAN2, '2024-25', { S: 5, O: 'oops' }],
    ]);
    const optNum = def({ id: 'cf_opt', label: 'Optional', fieldType: 'number' });
    const defs = [score, optNum];
    const draft = draftOf(
      defs,
      [
        { heading: 'S', action: 'existing', definitionId: 'cf_score' },
        { heading: 'O', action: 'existing', definitionId: 'cf_opt' },
      ],
      data
    );
    expect(draft.stats.cellsInvalid).toBe(2);
    const r = checkCustomImport({
      domain: 'it',
      definitions: defs,
      draft,
      rows: data,
      targets: targets([PAN, []], [PAN2, []]),
      stored: noStored,
    });
    expect(r.total).toBe(2);
    expect(r.requiredMissing).toBe(1);
    expect(r.invalidValues).toBe(1);
    const req = r.issues.find((i) => i.kind === 'required-missing')!;
    expect(req).toMatchObject({ row: 2, field: 'Score', column: 'S' });
    expect(req.message).toMatch(/invalid/);
    const inv = r.issues.find((i) => i.kind === 'invalid-value')!;
    expect(inv).toMatchObject({ row: 3, field: 'Optional', column: 'O', record: PAN2 });
    expect(inv.message).toContain('Row 3');
  });

  it('optional fields are never reported when blank', () => {
    const data = rows([[2, PAN, '2024-25', { O: '' }]]);
    const draft = draftOf([optional], [{ heading: 'O', action: 'existing', definitionId: 'cf_opt' }], data);
    const r = checkCustomImport({
      domain: 'it',
      definitions: [optional],
      draft,
      rows: data,
      targets: targets([PAN, ['2024-25']]),
      stored: noStored,
    });
    expect(r.blocked).toBe(false);
  });

  it('a NEW field created as required by the import is checked too', () => {
    const data = rows([
      [2, PAN, '2024-25', { Tier: 'Gold' }],
      [3, PAN2, '2024-25', { Tier: '' }],
    ]);
    const draft = draftOf(
      [],
      [{ heading: 'Tier', action: 'new', label: 'Tier', fieldType: 'text', scope: 'parent', config: { required: true } }],
      data
    );
    const r = checkCustomImport({
      domain: 'it',
      definitions: [],
      draft,
      rows: data,
      targets: targets([PAN, []], [PAN2, []]),
      stored: noStored,
    });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ row: 3, field: 'Tier', column: 'Tier' });
  });

  it('ignores archived required fields and fields of another module', () => {
    const archived = def({ id: 'cf_arch', label: 'Old', fieldType: 'text', required: true, status: 'archived' });
    const gst = def({ id: 'cf_gst', label: 'Gst', fieldType: 'text', required: true, entityType: 'gst_company' });
    const r = checkCustomImport({
      domain: 'it',
      definitions: [archived, gst],
      draft: null,
      rows: rows([[2, PAN, '2024-25', {}]]),
      targets: targets([PAN, ['2024-25']]),
      stored: noStored,
    });
    expect(r.blocked).toBe(false);
    expect(r.requiredFields).toEqual([]);
  });

  it('layouts without Excel rows report the record position instead', () => {
    const r = checkCustomImport({
      domain: 'it',
      definitions: [region],
      draft: null,
      rows: [],
      targets: [{ parent: PAN, label: PAN, periods: [], position: 7 }],
      stored: noStored,
    });
    expect(r.issues[0].row).toBeNull();
    expect(r.issues[0].message).toContain('Record #7');
  });

  it('caps the reported list but keeps the exact total, ordered by row', () => {
    const many = Array.from({ length: 130 }, (_, i) => [i + 2, `AAAAA${String(i).padStart(4, '0')}A`, '2024-25', {}] as [number, string, string, Record<string, unknown>]);
    const data = rows(many);
    const r = checkCustomImport({
      domain: 'it',
      definitions: [region],
      draft: null,
      rows: data,
      targets: data.map((d) => ({ parent: d.parent, label: d.parent, periods: [] })),
      stored: noStored,
    });
    expect(r.total).toBe(130);
    expect(r.issues).toHaveLength(IMPORT_CHECK_MAX_REPORTED);
    expect(r.truncated).toBe(true);
    expect(r.issues[0].row).toBe(2);
    expect(summarizeImportIssues(r, 3).split('\n')).toHaveLength(4);
    expect(summarizeImportIssues(r, 3)).toContain('…and 127 more.');
  });

  it('GST domain uses gst entity types', () => {
    const gdef = def({ id: 'cf_g', label: 'Category', fieldType: 'text', entityType: 'gst_company', required: true });
    const r = checkCustomImport({
      domain: 'gst',
      definitions: [gdef, region],
      draft: null,
      rows: [{ row: 5, parent: 'user1', period: 'Apr-2024', cells: {} }],
      targets: [{ parent: 'user1', label: 'User1', periods: ['Apr-2024'] }],
      stored: noStored,
    });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ row: 5, record: 'User1', field: 'Category' });
  });
});
