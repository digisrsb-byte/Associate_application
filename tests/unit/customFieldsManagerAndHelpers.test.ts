/**
 * Phase 2–5 functional coverage (synthetic data, isolated temp storage):
 * definition manager API for all 12 types, per-period values, browser-side helpers
 * (form payload, filters, columns, search, export cells) and CSV exports.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOM_FIELD_TYPES,
  extractLedgerRefs,
  type CustomEntityType,
  type CustomFieldDefinition,
  type CustomFieldType,
} from '../../src/customFields/index.ts';
import {
  buildSavePayload,
  customExportCells,
  customExportColumns,
  customValuesMatchSearch,
  formatCustomValue,
  initialFormValues,
  matchesCustomFilters,
  resolveTableColumns,
  type CustomFieldSource,
  type CustomValueMap,
} from '../../src/customFields/clientHelpers.ts';
import { exportAllDataExcelCsv, exportOthersWorkCsv } from '../../src/utils/csvExport.ts';
import {
  T0,
  client,
  filing,
  gstCompany,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  other,
  readLedgerFile,
  resolverOf,
  writeLedgerFile,
} from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const INPUTS: Record<CustomFieldType, Record<string, unknown>> = {
  text: { config: { maxLength: 50 } },
  longText: {},
  number: { config: { min: 0, max: 1000 } },
  decimal: { config: { decimals: 2 } },
  currency: { config: { currencyCode: 'INR' } },
  percentage: {},
  date: {},
  dropdown: { config: { options: ['Alpha', 'Beta'] } },
  checkbox: {},
  email: {},
  phone: {},
  url: {},
};

const SAMPLE: Record<CustomFieldType, string | boolean> = {
  text: 'hello',
  longText: 'long text',
  number: '42',
  decimal: '3.14',
  currency: '1250.50',
  percentage: '12.5',
  date: '2024-05-01',
  dropdown: 'Alpha',
  checkbox: true,
  email: 'a@example.com',
  phone: '9876543210',
  url: 'https://example.com',
};

function seed() {
  writeLedgerFile(
    tmp.dir,
    ledgerOf({
      clients: [
        {
          ...client('c1', T0, {
            'AY 2023-24': filing('AY 2023-24', { fees: 1000, received: 400, balance: 600 }),
            'AY 2024-25': filing('AY 2024-25', { fees: 2000, received: 0, balance: 2000 }),
          }),
          pan: 'ABCPE1234F',
        },
      ],
      gstClients: [gstCompany('g1', T0, { 'Apr 2024': { month: 'Apr 2024' }, 'May 2024': { month: 'May 2024' } })],
      othersWorks: [other('o1'), other('o2')],
    })
  );
}

describe('definition manager: all 12 types', () => {
  it('creates every type with flags, lists in order, reorders, archives and restores', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const s = rt.service;
    const made: CustomFieldDefinition[] = [];
    for (const t of CUSTOM_FIELD_TYPES) {
      const extra = INPUTS[t];
      const cfg = { ...(extra.config as object | undefined), required: t === 'text', showInTable: t !== 'longText' };
      made.push(await s.createDefinition({ entityType: 'it_client', label: `F ${t}`, fieldType: t, config: cfg }));
    }
    expect(made).toHaveLength(12);
    expect(made.find((d) => d.fieldType === 'text')?.config.required).toBe(true);
    expect(made.find((d) => d.fieldType === 'longText')?.config.showInTable).toBe(false);

    const ids = made.map((d) => d.id);
    const reordered = await s.reorderDefinitions('it_client', [...ids].reverse());
    expect(reordered.map((d) => d.id)).toEqual([...ids].reverse());

    await s.setArchived(made[0].id, true);
    expect((await s.listDefinitions({ entityType: 'it_client' })).some((d) => d.id === made[0].id)).toBe(false);
    expect((await s.listDefinitions({ entityType: 'it_client', includeArchived: true })).some((d) => d.id === made[0].id)).toBe(true);
    await s.setArchived(made[0].id, false);
    expect((await s.getDefinition(made[0].id)).status).toBe('active');
  });

  it('stores a value of every type, keeps archived values, and enforces required only when asked', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const s = rt.service;
    const defs: CustomFieldDefinition[] = [];
    for (const t of CUSTOM_FIELD_TYPES) {
      defs.push(await s.createDefinition({ entityType: 'it_client', label: `F ${t}`, fieldType: t, ...INPUTS[t] }));
    }
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    const payload: Record<string, unknown> = {};
    for (const d of defs) {
      const v = SAMPLE[d.fieldType];
      payload[d.id] =
        d.fieldType === 'dropdown' ? d.config.options!.find((o) => o.label === 'Alpha')!.id : v;
    }
    await s.setRecordValues(ref, payload, resolverOf(tmp.dir));
    const view = await s.getRecordValues(ref, resolverOf(tmp.dir));
    expect(view).toHaveLength(12);

    await s.setArchived(defs[0].id, true);
    const afterArchive = await s.getRecordValues(ref, resolverOf(tmp.dir));
    expect(afterArchive.find((v) => v.definitionId === defs[0].id)?.archived).toBe(true);
    await s.setArchived(defs[0].id, false);
    expect((await s.getRecordValues(ref, resolverOf(tmp.dir))).find((v) => v.definitionId === defs[0].id)?.archived).toBe(false);

    const req = await s.createDefinition({ entityType: 'it_client', label: 'Needed', fieldType: 'text', config: { required: true } });
    // optional at the API unless the caller asks (forms enforce it client-side; imports only warn)
    await s.setRecordValues({ entityType: 'it_client', parentKey: 'c1' }, { [req.id]: 'x' }, resolverOf(tmp.dir));
    await expect(
      s.setRecordValues(ref, { [req.id]: null }, resolverOf(tmp.dir), { enforceRequired: true })
    ).rejects.toThrow();
  });

  it('keeps IT filing, GST month and Others Work values separate per period / record', async () => {
    seed();
    const rt = await makeRuntime(tmp.dir);
    const s = rt.service;
    const it = await s.createDefinition({ entityType: 'it_filing', label: 'Note', fieldType: 'text' });
    const gst = await s.createDefinition({ entityType: 'gst_filing', label: 'Note', fieldType: 'text' });
    const ow = await s.createDefinition({ entityType: 'others_work', label: 'Note', fieldType: 'text' });
    const r = resolverOf(tmp.dir);
    await s.setRecordValues({ entityType: 'it_filing', parentKey: 'c1', periodLabel: 'AY 2023-24' }, { [it.id]: 'A' }, r);
    await s.setRecordValues({ entityType: 'it_filing', parentKey: 'c1', periodLabel: 'AY 2024-25' }, { [it.id]: 'B' }, r);
    await s.setRecordValues({ entityType: 'gst_filing', parentKey: 'g1', periodLabel: 'Apr 2024' }, { [gst.id]: 'G1' }, r);
    await s.setRecordValues({ entityType: 'gst_filing', parentKey: 'g1', periodLabel: 'May 2024' }, { [gst.id]: 'G2' }, r);
    await s.setRecordValues({ entityType: 'others_work', parentKey: 'o1' }, { [ow.id]: 'W1' }, r);
    await s.setRecordValues({ entityType: 'others_work', parentKey: 'o2' }, { [ow.id]: 'W2' }, r);
    // update one period only
    await s.setRecordValues({ entityType: 'it_filing', parentKey: 'c1', periodLabel: 'AY 2023-24' }, { [it.id]: 'A2' }, r);

    const idx = extractLedgerRefs(readLedgerFile(tmp.dir));
    const byPeriod = Object.fromEntries((await s.listValuesForEntity('it_filing', idx)).map((v) => [v.periodLabel, v.values[it.id]]));
    expect(byPeriod).toEqual({ 'AY 2023-24': 'A2', 'AY 2024-25': 'B' });
    const gstBy = Object.fromEntries((await s.listValuesForEntity('gst_filing', idx)).map((v) => [v.periodLabel, v.values[gst.id]]));
    expect(gstBy).toEqual({ 'Apr 2024': 'G1', 'May 2024': 'G2' });
    const owBy = Object.fromEntries((await s.listValuesForEntity('others_work', idx)).map((v) => [v.parentKey, v.values[ow.id]]));
    expect(owBy).toEqual({ o1: 'W1', o2: 'W2' });
  });

  it('custom values never touch the ledger (financial data is byte-identical)', async () => {
    seed();
    const before = JSON.stringify(readLedgerFile(tmp.dir));
    const rt = await makeRuntime(tmp.dir);
    const s = rt.service;
    const amt = await s.createDefinition({ entityType: 'it_filing', label: 'Extra Amount', fieldType: 'currency' });
    await s.setRecordValues(
      { entityType: 'it_filing', parentKey: 'c1', periodLabel: 'AY 2023-24' },
      { [amt.id]: '99999' },
      resolverOf(tmp.dir)
    );
    expect(JSON.stringify(readLedgerFile(tmp.dir))).toBe(before);
  });
});

// ------------------------------------------------------------------ helpers

function mkDef(over: Partial<CustomFieldDefinition> & { id: string; fieldType: CustomFieldType }): CustomFieldDefinition {
  return {
    entityType: 'it_client',
    fieldKey: over.id,
    label: over.id,
    description: '',
    config: {},
    status: 'active',
    sortOrder: 0,
    createdAt: T0,
    updatedAt: T0,
    archivedAt: null,
    rowVersion: 1,
    ...over,
  };
}

describe('form payload (buildSavePayload)', () => {
  const num = mkDef({ id: 'n', fieldType: 'number', label: 'Num' });
  const req = mkDef({ id: 'r', fieldType: 'text', label: 'Req', config: { required: true } });
  const cb = mkDef({ id: 'c', fieldType: 'checkbox', label: 'Cb' });
  const defs = [num, req, cb];

  it('validates types, requires required fields, sends only changes', () => {
    const bad = buildSavePayload(defs, { n: 'abc', r: '', c: false }, undefined);
    expect(bad.errors.n).toBeTruthy();
    expect(bad.errors.r).toMatch(/required/);
    expect(bad.values).toEqual({});

    const ok = buildSavePayload(defs, { n: '5', r: 'x', c: false }, undefined);
    expect(ok.errors).toEqual({});
    expect(ok.values).toEqual({ n: '5', r: 'x' }); // untouched checkbox is not an answer

    const same = buildSavePayload(defs, { n: '5', r: 'x', c: false }, { n: 5, r: 'x' });
    expect(same.values).toEqual({});
  });

  it('a cleared field sends null; zero and an explicit false are real values', () => {
    const cleared = buildSavePayload([num], { n: '' }, { n: 5 });
    expect(cleared.values).toEqual({ n: null });
    const zero = buildSavePayload([num], { n: '0' }, undefined);
    expect(zero.values).toEqual({ n: '0' });
    const unticked = buildSavePayload([cb], { c: false }, { c: true });
    expect(unticked.values.c).toBe(false);
    expect(initialFormValues([num, cb], { n: 0, c: true })).toEqual({ n: '0', c: true });
  });
});

describe('filters, columns, search, formatting', () => {
  const amount = mkDef({ id: 'a', fieldType: 'number', label: 'Amount' });
  const flag = mkDef({ id: 'f', fieldType: 'checkbox', label: 'Flag' });
  const dd = mkDef({
    id: 'd',
    fieldType: 'dropdown',
    label: 'Seg',
    config: { options: [{ id: 'o1', label: 'Alpha', active: true }, { id: 'o2', label: 'Beta', active: true }] },
  });
  const txt = mkDef({ id: 't', fieldType: 'text', label: 'Txt' });
  const defs = [amount, flag, dd, txt];

  it('applies type-appropriate filters; blank is not zero', () => {
    const v = (m: CustomValueMap) => m;
    expect(matchesCustomFilters(defs, v({ a: 0 }), { a: { min: '0', max: '0' } })).toBe(true);
    expect(matchesCustomFilters(defs, v({}), { a: { min: '0', max: '0' } })).toBe(false);
    expect(matchesCustomFilters(defs, v({ a: 50 }), { a: { min: '10', max: '40' } })).toBe(false);
    expect(matchesCustomFilters(defs, v({ f: true }), { f: { bool: 'yes' } })).toBe(true);
    expect(matchesCustomFilters(defs, v({}), { f: { bool: 'no' } })).toBe(true);
    expect(matchesCustomFilters(defs, v({ d: 'o2' }), { d: { optionId: 'o1' } })).toBe(false);
    expect(matchesCustomFilters(defs, v({ t: 'Hello World' }), { t: { text: 'world' } })).toBe(true);
    expect(matchesCustomFilters(defs, v({ t: 'x' }), { a: {}, t: { text: '' } })).toBe(true);
  });

  it('orders and hides columns from prefs, archived fields never show', () => {
    const hiddenByDefault = mkDef({ id: 'h', fieldType: 'text', label: 'H', config: { showInTable: false } });
    const archived = mkDef({ id: 'z', fieldType: 'text', label: 'Z', status: 'archived' });
    const all = [amount, flag, hiddenByDefault, archived];
    expect(resolveTableColumns(all, undefined).map((d) => d.id)).toEqual(['a', 'f']);
    expect(resolveTableColumns(all, { order: ['f', 'a'], visible: { h: true, a: false } }).map((d) => d.id)).toEqual(['f', 'h']);
  });

  it('formats values by label and searches them', () => {
    expect(formatCustomValue(dd, 'o1')).toBe('Alpha');
    expect(formatCustomValue(flag, true)).toBe('Yes');
    expect(customValuesMatchSearch(defs, { d: 'o2' }, 'beta')).toBe(true);
    expect(customValuesMatchSearch(defs, { t: 'zzz' }, 'beta')).toBe(false);
  });
});

describe('exports', () => {
  const noteDef = mkDef({ id: 'nt', fieldType: 'text', label: 'Remark' }); // collides with nothing
  const dupDef = mkDef({ id: 'dp', fieldType: 'text', label: 'Name' }); // collides with a standard header
  const scoreDef = mkDef({ id: 'sc', fieldType: 'number', label: 'Score', entityType: 'it_filing' });
  const flagDef = mkDef({ id: 'fl', fieldType: 'checkbox', label: 'Flag', entityType: 'it_filing' });
  const segDef = mkDef({
    id: 'sg',
    fieldType: 'dropdown',
    label: 'Seg',
    entityType: 'it_filing',
    config: { options: [{ id: 'o1', label: 'Alpha', active: true }] },
  });
  const archived = mkDef({ id: 'ar', fieldType: 'text', label: 'Old', status: 'archived' });
  const all = [noteDef, dupDef, scoreDef, flagDef, segDef, archived];
  const store: Record<string, CustomValueMap> = {
    'it_client|c1|': { nt: 'client-level', dp: 'dup', ar: 'old value' },
    'it_filing|c1|AY 2023-24': { sc: 0, fl: false, sg: 'o1' },
    'it_filing|c1|AY 2024-25': { sc: 7 },
  };
  const source: CustomFieldSource = {
    activeFor: (t: CustomEntityType) => all.filter((d) => d.entityType === t && d.status === 'active'),
    valuesFor: (t, parent, period) => store[`${t}|${parent}|${period ?? ''}`],
  };

  const clients = [
    {
      ...client('c1', T0, {
        'AY 2023-24': filing('AY 2023-24', { fees: 1000, received: 400, balance: 600 }),
        'AY 2024-25': filing('AY 2024-25', { fees: 2000, received: 0, balance: 2000 }),
      }),
      pan: 'ABCPE1234F',
    },
    { ...client('c2'), pan: 'PQRPS2345T' }, // no filings, no custom values
  ] as unknown as Parameters<typeof exportAllDataExcelCsv>[0];

  const splitLine = (l: string) => l.split(',');

  it('appends configured labels after the standard columns; suffix on collision; archived omitted', () => {
    const cols = customExportColumns(source, ['it_client', 'it_filing'], ['Name']);
    expect(cols.map((c) => c.header)).toEqual(['Remark', 'Name (custom)', 'Score', 'Flag', 'Seg']);
  });

  it('keeps every standard column and financial value identical; custom columns appended', () => {
    const plain = exportAllDataExcelCsv(clients, ['AY 2023-24', 'AY 2024-25']).split(/\r?\n/).filter(Boolean);
    const withCustom = exportAllDataExcelCsv(clients, ['AY 2023-24', 'AY 2024-25'], source).split(/\r?\n/).filter(Boolean);
    expect(withCustom).toHaveLength(plain.length);
    const width = splitLine(plain[0]).length;
    for (let i = 0; i < plain.length; i++) {
      expect(splitLine(withCustom[i]).slice(0, width)).toEqual(splitLine(plain[i]));
    }
    expect(splitLine(withCustom[0]).slice(width)).toEqual(['Remark', 'Name (custom)', 'Score', 'Flag', 'Seg']);
    const row1 = splitLine(withCustom[1]).slice(width); // AY 2023-24
    expect(row1).toEqual(['client-level', 'dup', '0', 'No', 'Alpha']); // explicit 0 / No kept
    const row2 = splitLine(withCustom[2]).slice(width); // AY 2024-25 (other filing: own values)
    expect(row2).toEqual(['client-level', 'dup', '7', '', '']);
    const row3 = splitLine(withCustom[3]).slice(width); // client without filings or values
    expect(row3).toEqual(['', '', '', '', '']);
  });

  it('exports Others Work with its custom columns and works without any', () => {
    const owDef = mkDef({ id: 'ow', fieldType: 'text', label: 'Case Ref', entityType: 'others_work' });
    const src: CustomFieldSource = {
      activeFor: (t) => (t === 'others_work' ? [owDef] : []),
      valuesFor: (t, parent) => (t === 'others_work' && parent === 'o1' ? { ow: 'REF-1' } : undefined),
    };
    const records = [other('o1'), other('o2')] as unknown as Parameters<typeof exportOthersWorkCsv>[0];
    const withCols = exportOthersWorkCsv(records, src).split(/\r?\n/).filter(Boolean);
    expect(withCols[0].endsWith('Case Ref')).toBe(true);
    expect(withCols[1].endsWith('REF-1')).toBe(true);
    expect(withCols[2].endsWith(',')).toBe(true);
    const plain = exportOthersWorkCsv(records).split(/\r?\n/).filter(Boolean);
    expect(plain[0]).not.toContain('Case Ref');
  });

  it('customExportCells tolerates records with different fields', () => {
    const cols = customExportColumns(source, ['it_client', 'it_filing']);
    expect(customExportCells(source, cols, {})).toEqual(['', '', '', '', '']);
  });
});
