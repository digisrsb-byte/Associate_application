/**
 * Direct JSON import API (/api/import/it, /api/import/gst) — strict payload reading.
 *
 * Every assertion is on the ACTUAL message text: it must name the record number, identifier, year /
 * month and field, never just report a status. Synthetic data only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  directAmount,
  prepareDirectGstCompanies,
  prepareDirectItClients,
} from '../../src/import/directPayload.ts';

const GOOD_PAN = 'ABCPD1234E';
const OTHER_PAN = 'BBBPB2222B';

describe('direct IT payload — messages locate the problem', () => {
  it('an unreadable amount names the client number, PAN, year and field', () => {
    const r = prepareDirectItClients([
      { pan: GOOD_PAN, name: 'Synth A', filings: { 'AY 2024-25': { fees: 1000 } } },
      { pan: OTHER_PAN, name: 'Synth B', filings: { 'AY 2024-25': { fees: 'abc', received: 500 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    const msg = r.problems[0];
    expect(msg).toContain('Client #2');
    expect(msg).toContain(OTHER_PAN);
    expect(msg).toContain('AY 2024-25');
    expect(msg).toContain('fees');
    expect(msg).toContain('"abc"');
    expect(msg).toMatch(/not a valid amount/);
    // No stripped placeholder left behind.
    expect(msg).not.toMatch(/#,|, ,|^: /);
  });

  it('a negative received amount names its own field, not the fees field', () => {
    const r = prepareDirectItClients([
      { pan: GOOD_PAN, name: 'Synth A', filings: { '2024-25': { fees: 100, received: -5 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('Client #1');
    expect(r.problems[0]).toContain('AY 2024-25');
    expect(r.problems[0]).toContain('received');
    expect(r.problems[0]).toContain('negative');
    expect(r.problems[0]).not.toContain('fees');
  });

  it('directAmount: blank is 0; an unreadable value reports where it is', () => {
    const problems: string[] = [];
    expect(directAmount('', problems, 'x')).toBe(0);
    expect(directAmount(undefined, problems, 'x')).toBe(0);
    expect(directAmount('12,50,000.50', problems, 'x')).toBe(1250000.5);
    expect(problems).toEqual([]);
    expect(directAmount('1.5L', problems, 'Client #9 (ABCPD1234E), AY 2024-25, fees')).toBe(0);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^Client #9 \(ABCPD1234E\), AY 2024-25, fees: "1\.5L" is not a valid amount/);
  });

  it('assessment years are validated and canonicalised; bad labels are reported with the label', () => {
    const r = prepareDirectItClients([
      {
        pan: GOOD_PAN,
        name: 'Synth A',
        filings: {
          '2024-25': { fees: 1 },
          'FY 2023-24': { fees: 2 },
          '2024': { fees: 3 },
          'AY 2022-24': { fees: 4 },
        },
      },
    ]);
    expect(r.incoming[0].filings['AY 2024-25']).toBeTruthy();
    expect(r.problems).toHaveLength(3);
    const all = r.problems.join('\n');
    expect(all).toContain('Client #1 (ABCPD1234E), year "FY 2023-24"');
    expect(all).toContain('year "2024"');
    expect(all).toContain('year "AY 2022-24"');
    expect(all).toMatch(/not a valid assessment year/);
    // A financial-year label is not silently converted.
    expect(r.incoming[0].filings['AY 2024-25'].fees).toBe(1);
  });

  it('two spellings of the same year are refused, not merged or overwritten', () => {
    const r = prepareDirectItClients([
      { pan: GOOD_PAN, name: 'A', filings: { 'AY 2024-25': { fees: 100 }, '2024-25': { fees: 999 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('Client #1 (ABCPD1234E), AY 2024-25');
    expect(r.problems[0]).toContain('appears twice');
    expect(r.problems[0]).toContain('"AY 2024-25"');
    expect(r.problems[0]).toContain('"2024-25"');
  });

  it('a valid PAN repeated in the request is refused and points at the first client', () => {
    const r = prepareDirectItClients([
      { pan: GOOD_PAN, name: 'First', filings: {} },
      { pan: OTHER_PAN, name: 'Other', filings: {} },
      { pan: GOOD_PAN.toLowerCase(), name: 'Second copy', filings: { 'AY 2024-25': { fees: 50 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('Client #3 (ABCPD1234E)');
    expect(r.problems[0]).toContain('already appears for client #1');
    expect(r.incoming).toHaveLength(2);
  });

  it('non-object records and filings are reported, not skipped silently', () => {
    const r = prepareDirectItClients([
      'oops',
      { pan: GOOD_PAN, name: 'A', filings: { 'AY 2024-25': 'bad' } },
    ]);
    expect(r.problems).toEqual([
      'Client #1: not a JSON object, so it cannot be imported.',
      'Client #2 (ABCPD1234E), AY 2024-25: the filing must be an object.',
    ]);
  });
});

describe('direct IT payload — invalid PAN reporting and decisions', () => {
  const body = (filings: Record<string, unknown>) => [
    { pan: 'NOT-A-PAN', name: 'Synth Bad Pan', phone: '', filings },
    { pan: GOOD_PAN, name: 'Synth Good', filings: {} },
  ];

  it('without money the record is left out and REPORTED as excluded with its row number', () => {
    const r = prepareDirectItClients(body({}));
    expect(r.problems).toEqual([]);
    expect(r.incoming.map((c) => c.pan)).toEqual([GOOD_PAN]);
    expect(r.invalidPans).toEqual([
      { row: 1, pan: 'NOT-A-PAN', name: 'Synth Bad Pan', action: 'excluded', amounts: { fees: 0, received: 0 } },
    ]);
  });

  it('with money and no explicit decision the whole request is refused and says what to send', () => {
    const r = prepareDirectItClients(body({ 'AY 2024-25': { fees: 5000, received: 1000 } }));
    expect(r.problems).toHaveLength(1);
    const msg = r.problems[0];
    expect(msg).toContain('Client #1');
    expect(msg).toContain('"NOT-A-PAN"');
    expect(msg).toContain('fees 5000.00');
    expect(msg).toContain('received 1000.00');
    expect(msg).toContain('"invalidPan": "placeholder"');
    expect(msg).toContain('"exclude"');
  });

  it('explicit placeholder: assigned id is reported (and never collides with a saved or requested PAN)', () => {
    const r = prepareDirectItClients(body({ 'AY 2024-25': { fees: 5000 } }), {
      invalidPan: 'placeholder',
      existingPans: new Set(['XXXPXXXXXX']),
    });
    expect(r.problems).toEqual([]);
    expect(r.invalidPans).toHaveLength(1);
    expect(r.invalidPans[0].action).toBe('placeholder-assigned');
    const assigned = r.invalidPans[0].assignedPan!;
    expect(assigned).toMatch(/^[A-Z]{5}\d{4}[A-Z]$/);
    expect(assigned).not.toBe(GOOD_PAN);
    expect(r.incoming.map((c) => c.pan)).toContain(assigned);
  });

  it('explicit exclude with money: the excluded amounts stay visible in the report', () => {
    const r = prepareDirectItClients(body({ 'AY 2024-25': { fees: 700, received: 200 } }), { invalidPan: 'exclude' });
    expect(r.problems).toEqual([]);
    expect(r.invalidPans[0]).toMatchObject({ action: 'excluded', amounts: { fees: 700, received: 200 } });
  });

  it('a MISSING PAN is treated like an invalid one (it used to be assigned silently)', () => {
    const r = prepareDirectItClients([{ name: 'No Pan', filings: { 'AY 2024-25': { fees: 10 } } }]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('PAN is missing');
    expect(r.problems[0]).toContain('Client #1');
  });
});

describe('direct GST payload — messages locate the problem', () => {
  it('an unreadable amount names company number, user id, month and field', () => {
    const r = prepareDirectGstCompanies([
      { userId: 'u.one', companyName: 'One', filings: { 'Apr 2024': { fees: 100 } } },
      { userId: 'u.two', companyName: 'Two', filings: { 'May-24': { fees: 100, interest: 'ten', tax: 18 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    const msg = r.problems[0];
    expect(msg).toContain('Company #2 (u.two)');
    expect(msg).toContain('May 2024');
    expect(msg).toContain('interest');
    expect(msg).toContain('"ten"');
    expect(msg).not.toMatch(/#,|, ,|^: /);
  });

  it('an unrecognised month is reported with the label that was sent', () => {
    const r = prepareDirectGstCompanies([
      { userId: 'u.one', companyName: 'One', filings: { 'Q1 FY25': { fees: 100 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('Company #1 (u.one), month "Q1 FY25"');
    expect(r.problems[0]).toContain('not a recognised month');
  });

  it('two spellings of one month are refused and both labels are shown', () => {
    const r = prepareDirectGstCompanies([
      { userId: 'u.one', companyName: 'One', filings: { 'April 2024': { fees: 1 }, 'Apr-24': { fees: 2 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('Company #1 (u.one), Apr 2024');
    expect(r.problems[0]).toContain('appears twice');
    expect(r.problems[0]).toContain('"April 2024"');
    expect(r.problems[0]).toContain('"Apr-24"');
  });

  it('a total that disagrees with fees + interest + tax shows both numbers', () => {
    const r = prepareDirectGstCompanies([
      { userId: 'u.one', companyName: 'One', filings: { 'Apr 2024': { fees: 100, interest: 10, tax: 18, total: 999 } } },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('Company #1 (u.one), Apr 2024, total');
    expect(r.problems[0]).toContain('999.00');
    expect(r.problems[0]).toContain('128.00');
  });

  it('a Total on its own is kept as the billed amount (under Fees)', () => {
    const r = prepareDirectGstCompanies([
      { userId: 'u.one', companyName: 'One', filings: { 'Apr 2024': { total: 500 } } },
    ]);
    expect(r.problems).toEqual([]);
    expect(r.incoming[0].filings['Apr 2024']).toMatchObject({ fees: 500, interest: 0, tax: 0, total: 500 });
  });

  it('missing userId, repeated userId and bad total received are all located', () => {
    const r = prepareDirectGstCompanies([
      { companyName: 'No id' },
      { userId: 'U.Same', companyName: 'A', totalReceived: 'x1' },
      { userId: 'u.same', companyName: 'B' },
    ]);
    expect(r.problems).toEqual([
      'Company #1: userId is required.',
      'Company #2 (U.Same), total received: "x1" is not a valid amount (not a recognisable amount).',
      'Company #3 (u.same): userId already appears for company #2 in this request. Repeated companies are never merged automatically — send each company once.',
    ]);
  });
});

/**
 * Regression guard for the defect found in the final review: a shell edit stripped every `${…}` from
 * template literals, leaving messages like ": " and "client #, , fees". Scan the files that build
 * import messages for the telltale shapes.
 */
describe('no stripped template placeholders in import code', () => {
  const root = path.resolve(__dirname, '..', '..');
  const files = [
    'server.ts',
    ...fs
      .readdirSync(path.join(root, 'src', 'import'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => `src/import/${f}`),
    'src/components/ImportReviewPanel.tsx',
    'src/components/SmartImportPanel.tsx',
    'src/components/DirectExcelImport.tsx',
    'src/utils/gstExcelImport.ts',
    'src/utils/excelImport.ts',
  ];

  // Strings that look like a message whose values were removed.
  const SUSPICIOUS: Array<[string, RegExp]> = [
    ['"#," (record number missing)', /`[^`$\n]*#,[^`\n]*`/],
    ['", ," (two values missing)', /`[^`$\n]*, ,[^`\n]*`/],
    ['template that is only ": "', /`: `/],
    ['empty "()" in a message', /`[^`$\n]*[a-z] \(\)[^`\n]*`/],
    ['"Import rejected:  value"', /`[^`\n]*rejected:\s{2,}[^`\n]*`/],
  ];

  for (const rel of files) {
    it(`${rel} has no stripped placeholders`, () => {
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      const hits: string[] = [];
      text.split(/\r?\n/).forEach((line, i) => {
        for (const [what, re] of SUSPICIOUS) {
          if (re.test(line)) hits.push(`${rel}:${i + 1} ${what}: ${line.trim().slice(0, 120)}`);
        }
      });
      expect(hits).toEqual([]);
    });
  }
});
