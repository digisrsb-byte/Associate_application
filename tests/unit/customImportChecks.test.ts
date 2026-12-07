/**
 * Server-side required-field check for imports: applicable records, stored values
 * of existing records, kept filings, update-only placeholders. Synthetic data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCustomImportDraft } from '../../src/import/customColumnImport.ts';
import { evaluateCustomImportChecks, gstImportTargets, itImportTargets } from '../../src/import/customImportChecks.ts';
import { T0, client, filing, gstCompany, ledgerOf, makeRuntime, makeTempDir, readLedgerFile, resolverOf, writeLedgerFile } from './customFieldsHarness.ts';

let tmp: ReturnType<typeof makeTempDir>;
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

const IT = (id: string, period?: string) => ({
  entityType: (period ? 'it_filing' : 'it_client') as 'it_filing' | 'it_client',
  parentKey: id,
  ...(period ? { periodLabel: period } : {}),
});
const itClient = (id: string, pan: string, years: string[]) => ({
  ...client(id, T0, Object.fromEntries(years.map((y) => [y, filing(y)]))),
  pan,
  name: id,
  referenceNumber: '',
  remark: '',
  updatedAt: T0,
});

async function seed() {
  writeLedgerFile(
    tmp.dir,
    ledgerOf({
      clients: [itClient('c1', 'AAAAA1111A', ['2023-24', '2024-25']), itClient('c2', 'BBBBB2222B', ['2024-25'])],
      gstClients: [{ ...gstCompany('g1', T0, { 'Apr-2024': filing('Apr-2024') }), userId: 'User1', companyName: 'G1' }] as never,
    })
  );
  const rt = await makeRuntime(tmp.dir);
  const region = await rt.service.createDefinition({
    entityType: 'it_client',
    label: 'Region',
    fieldType: 'text',
    config: { required: true },
  });
  const note = await rt.service.createDefinition({
    entityType: 'it_filing',
    label: 'Filing note',
    fieldType: 'text',
    config: { required: true },
  });
  const optional = await rt.service.createDefinition({ entityType: 'it_client', label: 'Optional', fieldType: 'text' });
  // c1 is complete: client value + a value on 2024-25 only
  await rt.service.setRecordValues(IT('c1'), { [region.id]: 'North' }, resolverOf(tmp.dir));
  await rt.service.setRecordValues(IT('c1', '2024-25'), { [note.id]: 'ok' }, resolverOf(tmp.dir));
  return { rt, region, note, optional };
}

const inc = (pan: string, years: string[], extra: Record<string, unknown> = {}) => ({
  pan,
  name: pan,
  filings: Object.fromEntries(years.map((y) => [y, { ...extra }])),
});

describe('evaluateCustomImportChecks (IT)', () => {
  it('existing records with stored values pass; new and incomplete ones are reported; optional fields never are', async () => {
    const { rt } = await seed();
    const ledger = readLedgerFile(tmp.dir);
    const targets = itImportTargets(
      [inc('AAAAA1111A', ['2024-25']), inc('BBBBB2222B', ['2024-25']), inc('CCCCC3333C', ['2024-25'])],
      ledger,
      'update'
    );
    const r = await evaluateCustomImportChecks({ service: rt.service, domain: 'it', ledger, draft: null, rows: [], targets });
    const lines = r.issues.map((i) => `${i.position}:${i.period ?? '-'}:${i.field}`).sort();
    expect(lines).toEqual([
      '2:-:Region',
      '2:2024-25:Filing note',
      '3:-:Region',
      '3:2024-25:Filing note',
    ]);
    expect(r.blocked).toBe(true);
    expect(r.requiredFields.sort()).toEqual(['Filing note', 'Region']);
    expect(r.issues.every((i) => !i.message.includes('AAAAA') && !i.message.includes('BBBBB') && !i.message.includes('CCCCC'))).toBe(true);
  });

  it('a filing without a stored value is reported even for a complete client (2023-24 has no note)', async () => {
    const { rt } = await seed();
    const ledger = readLedgerFile(tmp.dir);
    const r = await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'it',
      ledger,
      draft: null,
      rows: [],
      targets: itImportTargets([inc('AAAAA1111A', ['2023-24', '2024-25'])], ledger, 'update'),
    });
    expect(r.issues.map((i) => `${i.period}:${i.field}`)).toEqual(['2023-24:Filing note']);
  });

  it('"skip existing" does not check filings that are kept unchanged; update-only placeholders are not applicable', async () => {
    const { rt } = await seed();
    const ledger = readLedgerFile(tmp.dir);
    const skip = await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'it',
      ledger,
      draft: null,
      rows: [],
      targets: itImportTargets([inc('AAAAA1111A', ['2023-24', '2024-25'])], ledger, 'skip'),
    });
    expect(skip.blocked).toBe(false); // both filings exist and are kept

    const placeholder = await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'it',
      ledger,
      draft: null,
      rows: [],
      // 2025-26 does not exist and is only a zero placeholder: nothing is created for it
      targets: itImportTargets([inc('AAAAA1111A', ['2024-25']), { ...inc('AAAAA1111A', ['2025-26'], { updateOnly: true }) }], ledger, 'update'),
    });
    expect(placeholder.blocked).toBe(false);
  });

  it('the import itself can satisfy a requirement (mapped column with a value) — row numbers come from the file', async () => {
    const { rt, region } = await seed();
    const ledger = readLedgerFile(tmp.dir);
    const defs = await rt.service.listDefinitions({ includeArchived: true });
    const rows = [
      { row: 4, parent: 'BBBBB2222B', period: '2024-25', cells: { Area: 'West', Note: 'n' } },
      { row: 5, parent: 'CCCCC3333C', period: '2024-25', cells: { Area: '', Note: 'n' } },
    ];
    const built = buildCustomImportDraft({
      domain: 'it',
      decisions: [
        { heading: 'Area', action: 'existing', definitionId: region.id },
        { heading: 'Note', action: 'existing', definitionId: defs.find((d) => d.label === 'Filing note')!.id },
      ],
      unknownHeadings: ['Area', 'Note'],
      mappedHeadings: [],
      definitions: defs,
      rows,
      isValidRecord: () => true,
    });
    if (!built.ok) throw new Error(built.errors.join(' '));
    const r = await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'it',
      ledger,
      draft: built.draft,
      rows,
      targets: itImportTargets([inc('BBBBB2222B', ['2024-25']), inc('CCCCC3333C', ['2024-25'])], ledger, 'update'),
    });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ row: 5, field: 'Region', column: 'Area' });
    expect(r.issues[0].message).toContain('Row 5: required field "Region"');
  });

  it('the check is read-only: ledger and custom store are untouched', async () => {
    const { rt } = await seed();
    const ledger = readLedgerFile(tmp.dir);
    const before = JSON.stringify([ledger, await rt.service.listDefinitions({ includeArchived: true })]);
    await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'it',
      ledger,
      draft: null,
      rows: [],
      targets: itImportTargets([inc('CCCCC3333C', ['2024-25'])], ledger, 'update'),
    });
    expect(JSON.stringify([readLedgerFile(tmp.dir), await rt.service.listDefinitions({ includeArchived: true })])).toBe(before);
  });
});

describe('evaluateCustomImportChecks (GST)', () => {
  it('uses lower-cased User IDs and gst entity types', async () => {
    const { rt } = await seed();
    const cat = await rt.service.createDefinition({
      entityType: 'gst_company',
      label: 'Category',
      fieldType: 'dropdown',
      config: { options: ['A', 'B'], required: true },
    });
    const ledger = readLedgerFile(tmp.dir);
    const r = await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'gst',
      ledger,
      draft: null,
      rows: [{ row: 9, parent: 'user1', period: 'Apr-2024', cells: {} }],
      targets: gstImportTargets([{ userId: 'USER1', companyName: 'X', filings: { 'Apr-2024': {} } }], ledger, 'update'),
    });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ row: 9, field: 'Category' });
    // once a value exists it passes
    await rt.service.setRecordValues({ entityType: 'gst_company', parentKey: 'g1' }, { [cat.id]: cat.config.options![0].id }, resolverOf(tmp.dir));
    const r2 = await evaluateCustomImportChecks({
      service: rt.service,
      domain: 'gst',
      ledger,
      draft: null,
      rows: [],
      targets: gstImportTargets([{ userId: 'USER1', companyName: 'X', filings: {} }], ledger, 'update'),
    });
    expect(r2.blocked).toBe(false);
  });
});
