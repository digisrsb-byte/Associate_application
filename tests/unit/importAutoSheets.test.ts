/**
 * No worksheet name is ever supplied by the caller: the workbook is inspected, every tab is classified,
 * data tabs are read together and every other tab is listed with the reason it was left out.
 * Synthetic workbooks only.
 */
import { describe, expect, it } from 'vitest';
import { analyzeWorkbook, parseGstSelection, parseItSelection } from '../../src/import/workbookAnalyze.ts';
import { detectUnknownAcrossSheets } from '../../src/import/customColumnImport.ts';
import { commitGst, commitIt, field, itTotalsOfLedger, reload, runGst, runIt, workbookOf } from './helpers/importPipeline.ts';

const IT_H = ['Client Name', 'PAN', 'AY', 'Professional Fees', 'Amount Recd'];
const GST_H = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax', 'Total', 'Total Recd'];
const PAN_A = 'ABCPD1234E';
const PAN_B = 'BBBPB2222B';
const PAN_C = 'CCCPC3333C';

const sheetRole = (rec: { sheets: Array<{ name: string; role: string; reason?: string }> }, name: string) =>
  rec.sheets.find((s) => s.name === name);

describe('one worksheet, any name', () => {
  for (const name of ['Sheet1', 'Ledger', 'My clients FY24', 'Data (final) v2']) {
    it(`"${name}" is found and imported without being named`, async () => {
      const wb = await reload(workbookOf([{ name, rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 1000, 400]] }]));
      const r = runIt(wb);
      expect(r.analysis.filter((a) => a.selected).map((a) => a.name)).toEqual([name]);
      expect(r.rec.canCommit).toBe(true);
      expect(sheetRole(r.rec, name)).toMatchObject({ role: 'imported', rowsImported: 1 });
      expect(itTotalsOfLedger(commitIt(r.validated).state)).toEqual({ fees: 1000, received: 400 });
    });
  }

  it('a GST workbook with one differently named tab', async () => {
    const wb = await reload(workbookOf([{ name: 'Returns', rows: [GST_H, ['Apr 2024', 'Co One', 'u.one', 1000, 0, 180, 1180, 0]] }]));
    const r = runGst(wb);
    expect(r.analysis.filter((a) => a.selected).map((a) => a.name)).toEqual(['Returns']);
    expect(r.rec.canCommit).toBe(true);
    expect(commitGst(r.validated).state.gstClients[0].filings['Apr 2024'].total).toBe(1180);
  });
});

describe('several IT tabs are combined; summary and notes tabs are explained, not imported', () => {
  const build = () =>
    reload(
      workbookOf([
        { name: 'AY 2023-24', rows: [IT_H, ['A', PAN_A, 'AY 2023-24', 1000, 400], ['B', PAN_B, 'AY 2023-24', 500, 500]] },
        { name: 'AY 2024-25', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 2000, 1000], ['C', PAN_C, 'AY 2024-25', 300, 0]] },
        { name: 'Client Summary', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 3000, 1400]] },
        { name: 'Notes', rows: [['Remark', 'Detail'], ['prepared by', 'someone'], ['see tabs', 'above']] },
      ])
    );

  it('reads every data tab and nothing else', async () => {
    const r = runIt(await build());
    expect(r.analysis.filter((a) => a.selected).map((a) => a.name)).toEqual(['AY 2023-24', 'AY 2024-25']);
    expect(r.rec.sheets.map((s) => `${s.name}:${s.role}`)).toEqual([
      'AY 2023-24:imported',
      'AY 2024-25:imported',
      'Client Summary:ignored',
      'Notes:ignored',
    ]);
  });

  it('explains why each ignored tab was left out', async () => {
    const r = runIt(await build());
    expect(sheetRole(r.rec, 'Client Summary')!.reason).toMatch(/twice/);
    expect(sheetRole(r.rec, 'Notes')!.reason).toMatch(/notes/i);
  });

  it('combines the records safely: earlier tabs are not overwritten and the totals add up', async () => {
    const r = runIt(await build());
    expect(r.rec.canCommit).toBe(true);
    expect(field(r.rec, 'fees')).toMatchObject({ source: 3800, parsed: 3800, unexplained: 0 });
    expect(field(r.rec, 'received')).toMatchObject({ source: 1900, parsed: 1900, unexplained: 0 });
    const c = commitIt(r.validated);
    expect(c.mismatches).toEqual([]);
    const a = c.state.clients.find((x) => x.pan === PAN_A)!;
    expect(Object.keys(a.filings).sort()).toEqual(['AY 2023-24', 'AY 2024-25']);
    expect(a.filings['AY 2023-24'].fees).toBe(1000);
    expect(a.filings['AY 2024-25'].fees).toBe(2000);
    expect(c.state.clients).toHaveLength(3);
    expect(itTotalsOfLedger(c.state)).toEqual({ fees: 3800, received: 1900 });
  });

  it('tab order and names do not matter', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'Zeta', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 2000, 1000]] },
        { name: 'Alpha', rows: [IT_H, ['A', PAN_A, 'AY 2023-24', 1000, 400]] },
        { name: 'Q', rows: [IT_H, ['B', PAN_B, 'AY 2023-24', 500, 500]] },
      ])
    );
    const r = runIt(wb);
    expect(r.analysis.every((a) => a.selected)).toBe(true);
    expect(itTotalsOfLedger(commitIt(r.validated).state)).toEqual({ fees: 3500, received: 1900 });
  });
});

describe('several GST tabs are combined', () => {
  it('month tabs with different names, plus a summary', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'April', rows: [GST_H, ['Apr 2024', 'Co One', 'u.one', 1000, 0, 180, 1180, 0], ['Apr 2024', 'Co Two', 'u.two', 500, 0, 90, 590, 0]] },
        { name: 'May', rows: [GST_H, ['May 2024', 'Co One', 'u.one', 700, 10, 126, 836, 0]] },
        { name: 'Month Summary', rows: [GST_H, ['Apr 2024', 'Co One', 'u.one', 1000, 0, 180, 1180, 0]] },
      ])
    );
    const r = runGst(wb);
    expect(r.analysis.filter((a) => a.selected).map((a) => a.name)).toEqual(['April', 'May']);
    expect(sheetRole(r.rec, 'Month Summary')).toMatchObject({ role: 'ignored' });
    expect(r.rec.canCommit).toBe(true);
    const c = commitGst(r.validated);
    expect(c.mismatches).toEqual([]);
    const one = c.state.gstClients.find((x) => x.userId === 'u.one')!;
    expect(Object.keys(one.filings).sort()).toEqual(['Apr 2024', 'May 2024']);
    expect(c.state.gstClients).toHaveLength(2);
    expect(field(r.rec, 'fees')).toMatchObject({ source: 2200, parsed: 2200, unexplained: 0 });
  });
});

describe('a workbook holding both IT and GST data', () => {
  const build = () =>
    reload(
      workbookOf([
        { name: 'IT clients', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 1000, 400]] },
        { name: 'GST filings', rows: [GST_H, ['Apr 2024', 'Co One', 'u.one', 700, 0, 126, 826, 100]] },
        { name: 'Random', rows: [['Foo', 'Bar'], ['1', '2']] },
      ])
    );

  it('IT upload: the IT tab is imported, the GST tab is left out and says why', async () => {
    const r = runIt(await build());
    expect(r.analysis.filter((a) => a.selected).map((a) => a.name)).toEqual(['IT clients']);
    const gst = sheetRole(r.rec, 'GST filings')!;
    expect(gst.role).toBe('ignored');
    expect(gst.reason).toMatch(/GST \(User ID \+ month\)/);
    expect(gst.reason).toMatch(/Upload the workbook in the GST import/);
    expect(sheetRole(r.rec, 'Random')!.role).toBe('ignored');
    expect(field(r.rec, 'fees').parsed).toBe(1000);
  });

  it('GST upload: the GST tab is imported, the IT tab is left out and says why', async () => {
    const r = runGst(await build());
    expect(r.analysis.filter((a) => a.selected).map((a) => a.name)).toEqual(['GST filings']);
    const it = sheetRole(r.rec, 'IT clients')!;
    expect(it.role).toBe('ignored');
    expect(it.reason).toMatch(/IT \(PAN \+ assessment year\)/);
    expect(it.reason).toMatch(/Upload the workbook in the IT import/);
    expect(field(r.rec, 'fees').parsed).toBe(700);
  });
});

describe('unknown / custom columns across tabs', () => {
  const wb = () =>
    reload(
      workbookOf([
        { name: 'One', rows: [[...IT_H, 'Region', 'Branch Code'], ['A', PAN_A, 'AY 2023-24', 1000, 400, 'North', 'SMS']] },
        { name: 'Two', rows: [[...IT_H, 'Region'], ['A', PAN_A, 'AY 2024-25', 2000, 1000, 'North']] },
      ])
    );

  it('are detected once across every tab, with the tabs that carry them', async () => {
    const book = await wb();
    const analysis = analyzeWorkbook('it', book);
    const found = detectUnknownAcrossSheets(analysis.map((a) => ({ name: a.name, headings: a.headings, mapping: a.mapping })));
    expect(found.unknown.sort()).toEqual(['Branch Code', 'Region']);
    expect(found.sheetsByHeading['Region']).toEqual(['One', 'Two']);
    expect(found.sheetsByHeading['Branch Code']).toEqual(['One']);
    expect(found.mixedHeadings).toEqual([]);
  });

  it('their cells are collected from every tab, tagged with the tab they came from', async () => {
    const book = await wb();
    const analysis = analyzeWorkbook('it', book);
    const parsed = parseItSelection(book, analysis, undefined, ['Region', 'Branch Code']);
    expect(parsed.customRows!.map((r) => [r.sheet, r.period, r.cells['Region']])).toEqual([
      ['One', 'AY 2023-24', 'North'],
      ['Two', 'AY 2024-25', 'North'],
    ]);
  });

  it('a heading that one tab maps to an app field is never offered as a custom column', () => {
    const found = detectUnknownAcrossSheets([
      { name: 'One', headings: ['PAN', 'Fees'], mapping: { pan: 'PAN', fees: 'Fees' } },
      { name: 'Two', headings: ['PAN', 'Fees', 'Notes2'], mapping: { pan: 'PAN' } },
    ]);
    expect(found.mixedHeadings).toEqual(['Fees']);
    expect(found.unknown).toEqual(['Notes2']);
  });

  it('GST custom cells carry their tab as well', async () => {
    const book = await reload(
      workbookOf([
        { name: 'A', rows: [[...GST_H, 'Branch'], ['Apr 2024', 'Co One', 'u.one', 1, 0, 0, 1, 0, 'Pune']] },
        { name: 'B', rows: [[...GST_H, 'Branch'], ['May 2024', 'Co One', 'u.one', 2, 0, 0, 2, 0, 'Pune']] },
      ])
    );
    const parsed = parseGstSelection(book, analyzeWorkbook('gst', book), undefined, ['Branch']);
    expect(parsed.customRows!.map((r) => [r.sheet, r.period])).toEqual([['A', 'Apr 2024'], ['B', 'May 2024']]);
  });
});

describe('duplicate periods and instalments across tabs use the existing reconciliation rules', () => {
  it('the same client + year on two tabs is a duplicate that has to be resolved, never overwritten', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'First', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 1000, 300]] },
        { name: 'Second', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 1000, 400]] },
      ])
    );
    const open = runIt(wb);
    expect(open.rec.canCommit).toBe(false);
    expect(open.rec.blockers.find((b) => b.code === 'duplicates')?.resolved).toBe(false);
    const solved = runIt(wb, { duplicates: { instalments: 'instalments' } });
    expect(solved.rec.canCommit).toBe(true);
    const f = commitIt(solved.validated).state.clients[0].filings['AY 2024-25'];
    expect(f.fees).toBe(1000);
    expect(f.received).toBe(700);
  });

  it('the same company + month on two tabs is a duplicate for GST too', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'X', rows: [GST_H, ['Apr 2024', 'Co One', 'u.one', 1000, 0, 180, 1180, 0]] },
        { name: 'Y', rows: [GST_H, ['Apr 2024', 'Co One', 'u.one', 1000, 0, 180, 1180, 0]] },
      ])
    );
    const open = runGst(wb);
    expect(open.rec.canCommit).toBe(false);
    expect(open.rec.blockers.find((b) => b.code === 'duplicates')?.resolved).toBe(false);
  });
});

describe('invalid or ambiguous formats are explained, never guessed', () => {
  it('no tab can be identified: nothing is selected and every tab is listed with a reason', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'Sheet1', rows: [['Foo', 'Bar'], ['1', '2']] },
        { name: 'Sheet2', rows: [['Alpha', 'Beta', 'Gamma'], ['x', 'y', 'z']] },
        { name: 'Empty', rows: [] },
      ])
    );
    for (const d of ['it', 'gst'] as const) {
      const a = analyzeWorkbook(d, wb);
      expect(a.some((s) => s.selected)).toBe(false);
      expect(a.every((s) => s.kind === 'ignored' && !!s.reason)).toBe(true);
    }
  });

  it('an unidentified tab next to data tabs is listed as left out, with the reason', async () => {
    const wb = await reload(
      workbookOf([
        { name: 'Clients', rows: [IT_H, ['A', PAN_A, 'AY 2024-25', 1000, 400]] },
        { name: 'Sheet2', rows: [['Alpha', 'Beta'], ['x', 'y']] },
      ])
    );
    const r = runIt(wb);
    expect(sheetRole(r.rec, 'Sheet2')).toMatchObject({ role: 'ignored' });
    expect(sheetRole(r.rec, 'Sheet2')!.reason).toMatch(/No recognisable/);
  });

  it('an IT tab without a year column cannot be imported silently: the year must be decided', async () => {
    const wb = await reload(
      workbookOf([{ name: 'Clients', rows: [['Client Name', 'PAN', 'Professional Fees', 'Amount Recd'], ['A', PAN_A, 1000, 400]] }])
    );
    const r = runIt(wb);
    expect(r.rec.canCommit).toBe(false);
  });
});
