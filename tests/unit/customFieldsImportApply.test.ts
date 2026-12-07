/**
 * Smart Excel import → custom fields (synthetic data, isolated temp storage).
 * Covers parser additivity, draft → plan → atomic apply, dropdown label mapping,
 * period isolation, "skip existing" filings and rollback on failure.
 */
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractLedgerRefs } from '../../src/customFields/index.ts';
import { suggestColumnMapping } from '../../src/import/columnMapping.ts';
import { parseItSheetWithMapping } from '../../src/import/itMappedParse.ts';
import { parseGstSheetWithMapping } from '../../src/import/gstMappedParse.ts';
import {
  buildCustomImportDraft,
  detectUnknownColumns,
  type ColumnDecision,
} from '../../src/import/customColumnImport.ts';
import { resolveImportPlan } from '../../src/import/customColumnPlan.ts';
import {
  T0,
  client,
  filing,
  gstCompany,
  ledgerOf,
  makeRuntime,
  makeTempDir,
  readLedgerFile,
  resolverOf,
  writeLedgerFile,
} from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const PAN = 'ABCPE1234F';

function book(headings: string[], rows: unknown[][]): ExcelJS.Workbook {
  const b = new ExcelJS.Workbook();
  const ws = b.addWorksheet('All Data');
  ws.addRow(headings);
  for (const r of rows) ws.addRow(r);
  return b;
}

const IT_HEADINGS = ['PAN', 'Name', 'Assessment Year', 'Fees', 'Region', 'Score', 'Segment', 'Verified'];
const IT_ROWS: unknown[][] = [
  [PAN, 'Synthetic One', '2023-24', 1000, 'North', 0, 'Retail', 'Yes'],
  [PAN, 'Synthetic One', '2024-25', 2000, '', 7, 'Corporate', 'No'],
];

function seedIt(): void {
  writeLedgerFile(
    tmp.dir,
    ledgerOf({
      clients: [
        {
          ...client('c1', T0, { 'AY 2023-24': filing('AY 2023-24'), 'AY 2024-25': filing('AY 2024-25') }),
          pan: PAN,
        },
      ],
    })
  );
}

function itDraft(decisions: ColumnDecision[], defs: Awaited<ReturnType<ReturnType<typeof listDefs>>> = []) {
  const wb = book(IT_HEADINGS, IT_ROWS);
  const mapping = suggestColumnMapping('it', IT_HEADINGS).mapping;
  const { unknown } = detectUnknownColumns(IT_HEADINGS, mapping);
  const parsed = parseItSheetWithMapping(wb, 'All Data', mapping, unknown);
  const res = buildCustomImportDraft({
    domain: 'it',
    decisions,
    unknownHeadings: unknown,
    mappedHeadings: Object.values(mapping).filter((h): h is string => Boolean(h)),
    definitions: defs,
    rows: parsed.customRows ?? [],
    isValidRecord: (parent, period) => parent === PAN && (period === '' || ['AY 2023-24', 'AY 2024-25'].includes(period)),
  });
  return { res, unknown, parsed, mapping };
}
const listDefs = (rt: Awaited<ReturnType<typeof makeRuntime>>) => () => rt.service.listDefinitions({ includeArchived: true });

describe('parsers: custom rows are additive and never reach the ledger records', () => {
  it('IT: standard result identical with and without custom headings', () => {
    const mapping = suggestColumnMapping('it', IT_HEADINGS).mapping;
    const { unknown } = detectUnknownColumns(IT_HEADINGS, mapping);
    expect(unknown).toEqual(['Region', 'Score', 'Segment', 'Verified']);
    const plain = parseItSheetWithMapping(book(IT_HEADINGS, IT_ROWS), 'All Data', mapping);
    const withCustom = parseItSheetWithMapping(book(IT_HEADINGS, IT_ROWS), 'All Data', mapping, unknown);
    expect(plain.customRows).toBeUndefined();
    expect(withCustom.customRows).toHaveLength(2);
    const { customRows: _ignored, ...rest } = withCustom;
    expect(rest).toEqual(plain);
    expect(JSON.stringify(withCustom.clients)).not.toContain('North');
    expect(withCustom.customRows![0]).toMatchObject({ parent: PAN, period: 'AY 2023-24' });
    expect(withCustom.customRows![0].cells.Score).toBe(0);
  });

  it('rows (with Excel row numbers) are collected whenever a heading list is passed — even an empty one — so required fields can be checked', () => {
    const mapping = suggestColumnMapping('it', IT_HEADINGS).mapping;
    const none = parseItSheetWithMapping(book(IT_HEADINGS, IT_ROWS), 'All Data', mapping, []);
    expect(none.customRows!.map((r) => r.row)).toEqual([2, 3]);
    expect(none.customRows![0].cells).toEqual({});
    const standard = parseItSheetWithMapping(book(IT_HEADINGS, IT_ROWS), 'All Data', mapping);
    const { customRows: _c, ...rest } = none;
    expect(rest).toEqual(standard);

    const gh = ['User ID', 'Company Name', 'Month', 'Fees'];
    const gm = suggestColumnMapping('gst', gh).mapping;
    const g = parseGstSheetWithMapping(book(gh, [['U1', 'Co', 'Apr 2024', 5]]), 'All Data', gm, []);
    expect(g.customRows).toEqual([expect.objectContaining({ row: 2, parent: 'u1', period: 'Apr 2024', cells: {} })]);
  });

  it('GST: rows are keyed by lower-case User ID and month', () => {
    const headings = ['User ID', 'Company Name', 'Month', 'Fees', 'Interest', 'Tax', 'Tier'];
    const mapping = suggestColumnMapping('gst', headings).mapping;
    const parsed = parseGstSheetWithMapping(
      book(headings, [['USER-1', 'Synthetic Co', 'Apr 2024', 100, 0, 18, 'Gold']]),
      'All Data',
      mapping,
      ['Tier']
    );
    expect(parsed.customRows).toEqual([
      expect.objectContaining({ parent: 'user-1', period: 'Apr 2024', cells: { Tier: 'Gold' } }),
    ]);
  });
});

describe('draft → plan → atomic apply', () => {
  it('creates fields and stores per-period values without overwriting other periods', async () => {
    seedIt();
    const rt = await makeRuntime(tmp.dir);
    const decisions: ColumnDecision[] = [
      { heading: 'Region', action: 'new', label: 'Region', fieldType: 'text', scope: 'parent' },
      { heading: 'Score', action: 'new', label: 'Score', fieldType: 'number', scope: 'period' },
      { heading: 'Segment', action: 'new', label: 'Segment', fieldType: 'dropdown', scope: 'period', config: { options: ['Retail', 'Corporate'] } },
      { heading: 'Verified', action: 'new', label: 'Verified', fieldType: 'checkbox', scope: 'period' },
    ];
    const { res } = itDraft(decisions);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const ledger = readLedgerFile(tmp.dir);
    const { plan, skipped } = resolveImportPlan({ draft: res.draft, saved: ledger, keptFilings: new Set() });
    expect(skipped).toEqual([]);
    const out = await rt.service.applyImportPlan(plan, resolverOf(tmp.dir));
    expect(out.definitionsCreated).toHaveLength(4);

    const defs = await rt.service.listDefinitions({ includeArchived: true });
    const byLabel = Object.fromEntries(defs.map((d) => [d.label, d]));
    const index = extractLedgerRefs(ledger);
    const filings = await rt.service.listValuesForEntity('it_filing', index);
    const y23 = filings.find((f) => f.periodLabel === 'AY 2023-24')!;
    const y24 = filings.find((f) => f.periodLabel === 'AY 2024-25')!;
    // explicit 0 and FALSE are real values; the blank Region on the second row wrote nothing
    expect(y23.values[byLabel.Score.id]).toBe(0);
    expect(y24.values[byLabel.Score.id]).toBe(7);
    expect(y23.values[byLabel.Verified.id]).toBe(true);
    expect(y24.values[byLabel.Verified.id]).toBe(false);
    // dropdown labels were mapped to the real option ids
    const opts = byLabel.Segment.config.options!;
    const retail = opts.find((o) => o.label === 'Retail')!.id;
    const corp = opts.find((o) => o.label === 'Corporate')!.id;
    expect(y23.values[byLabel.Segment.id]).toBe(retail);
    expect(y24.values[byLabel.Segment.id]).toBe(corp);
    // client-level field lives on the client, not on a filing
    const clients = await rt.service.listValuesForEntity('it_client', index);
    expect(clients).toHaveLength(1);
    expect(clients[0].values[byLabel.Region.id]).toBe('North');
    expect(y24.values[byLabel.Region.id]).toBeUndefined();
  });

  it('blank cells never overwrite saved values; mapped existing field is updated only where the file has data', async () => {
    seedIt();
    const rt = await makeRuntime(tmp.dir);
    const region = await rt.service.createDefinition({ entityType: 'it_client', label: 'Region', fieldType: 'text' });
    const ref = { entityType: 'it_client' as const, parentKey: 'c1' };
    await rt.service.setRecordValues(ref, { [region.id]: 'Saved Value' }, resolverOf(tmp.dir));

    const defs = await rt.service.listDefinitions();
    const decisions: ColumnDecision[] = [
      { heading: 'Region', action: 'existing', definitionId: region.id },
      { heading: 'Score', action: 'exclude' },
      { heading: 'Segment', action: 'exclude' },
      { heading: 'Verified', action: 'exclude' },
    ];
    // sheet where Region is blank on every row
    const blankRows = IT_ROWS.map((r) => r.map((v, i) => (i === 4 ? '' : v)));
    const wb = book(IT_HEADINGS, blankRows);
    const mapping = suggestColumnMapping('it', IT_HEADINGS).mapping;
    const parsed = parseItSheetWithMapping(wb, 'All Data', mapping, ['Region', 'Score', 'Segment', 'Verified']);
    const draft = buildCustomImportDraft({
      domain: 'it',
      decisions,
      unknownHeadings: ['Region', 'Score', 'Segment', 'Verified'],
      mappedHeadings: Object.values(mapping).filter((h): h is string => Boolean(h)),
      definitions: defs,
      rows: parsed.customRows ?? [],
      isValidRecord: () => true,
    });
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    const plan = resolveImportPlan({ draft: draft.draft, saved: readLedgerFile(tmp.dir), keptFilings: new Set() });
    await rt.service.applyImportPlan(plan.plan, resolverOf(tmp.dir));
    const view = await rt.service.getRecordValues(ref, resolverOf(tmp.dir));
    expect(view.find((v) => v.definitionId === region.id)?.value).toBe('Saved Value');
  });

  it('skips filings that already exist when "skip existing" keeps them unchanged', async () => {
    seedIt();
    const rt = await makeRuntime(tmp.dir);
    const decisions: ColumnDecision[] = [
      { heading: 'Region', action: 'exclude' },
      { heading: 'Score', action: 'new', label: 'Score', fieldType: 'number', scope: 'period' },
      { heading: 'Segment', action: 'exclude' },
      { heading: 'Verified', action: 'exclude' },
    ];
    const { res } = itDraft(decisions);
    if (!res.ok) throw new Error('draft failed');
    const kept = new Set([`${PAN}\u0001AY 2023-24`]);
    const { plan, skipped } = resolveImportPlan({ draft: res.draft, saved: readLedgerFile(tmp.dir), keptFilings: kept });
    expect(skipped).toEqual([expect.objectContaining({ period: 'AY 2023-24' })]);
    expect(plan.records).toHaveLength(1);
    expect(plan.records[0].ref.periodLabel).toBe('AY 2024-25');
    await rt.service.applyImportPlan(plan, resolverOf(tmp.dir));
    const filings = await rt.service.listValuesForEntity('it_filing', extractLedgerRefs(readLedgerFile(tmp.dir)));
    expect(filings.map((f) => f.periodLabel)).toEqual(['AY 2024-25']);
  });

  it('rolls back everything (including new definitions) when any record cannot be applied', async () => {
    seedIt();
    const rt = await makeRuntime(tmp.dir);
    const decisions: ColumnDecision[] = [
      { heading: 'Region', action: 'new', label: 'Region', fieldType: 'text', scope: 'parent' },
      { heading: 'Score', action: 'exclude' },
      { heading: 'Segment', action: 'exclude' },
      { heading: 'Verified', action: 'exclude' },
    ];
    const { res } = itDraft(decisions);
    if (!res.ok) throw new Error('draft failed');
    const { plan } = resolveImportPlan({ draft: res.draft, saved: readLedgerFile(tmp.dir), keptFilings: new Set() });
    plan.records.push({
      ref: { entityType: 'it_client', parentKey: 'does-not-exist' },
      values: { [plan.newDefinitions[0].tempId]: 'x' },
    });
    await expect(rt.service.applyImportPlan(plan, resolverOf(tmp.dir))).rejects.toThrow();
    expect(await rt.service.listDefinitions({ includeArchived: true })).toHaveLength(0);
    expect(await rt.service.listValuesForEntity('it_client', extractLedgerRefs(readLedgerFile(tmp.dir)))).toHaveLength(0);
  });

  it('GST: month-level values stay per month', async () => {
    writeLedgerFile(
      tmp.dir,
      ledgerOf({
        gstClients: [
          {
            ...gstCompany('g1', T0, { 'Apr 2024': { month: 'Apr 2024' }, 'May 2024': { month: 'May 2024' } }),
            userId: 'user-1',
          },
        ],
      })
    );
    const rt = await makeRuntime(tmp.dir);
    const headings = ['User ID', 'Company Name', 'Month', 'Fees', 'Interest', 'Tax', 'Tier'];
    const mapping = suggestColumnMapping('gst', headings).mapping;
    const parsed = parseGstSheetWithMapping(
      book(headings, [
        ['USER-1', 'Synthetic Co', 'Apr 2024', 100, 0, 18, 'Gold'],
        ['USER-1', 'Synthetic Co', 'May 2024', 100, 0, 18, 'Silver'],
      ]),
      'All Data',
      mapping,
      ['Tier']
    );
    const res = buildCustomImportDraft({
      domain: 'gst',
      decisions: [{ heading: 'Tier', action: 'new', label: 'Tier', fieldType: 'text', scope: 'period' }],
      unknownHeadings: ['Tier'],
      mappedHeadings: Object.values(mapping).filter((h): h is string => Boolean(h)),
      definitions: [],
      rows: parsed.customRows ?? [],
      isValidRecord: () => true,
    });
    if (!res.ok) throw new Error(res.errors.join(' '));
    const ledger = readLedgerFile(tmp.dir);
    const { plan } = resolveImportPlan({ draft: res.draft, saved: ledger, keptFilings: new Set() });
    await rt.service.applyImportPlan(plan, resolverOf(tmp.dir));
    const rows = await rt.service.listValuesForEntity('gst_filing', extractLedgerRefs(ledger));
    const tier = (await rt.service.listDefinitions())[0];
    expect(Object.fromEntries(rows.map((r) => [r.periodLabel, r.values[tier.id]]))).toEqual({
      'Apr 2024': 'Gold',
      'May 2024': 'Silver',
    });
  });
});
