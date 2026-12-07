import { describe, expect, it } from 'vitest';
import { parseGstAllData } from '../../src/utils/gstExcelImport.ts';
import { workbookOf } from './helpers/importPipeline.ts';

const H = ['Month', 'Company Name', 'User ID', 'Fees', 'Interest', 'Tax', 'Total', 'Received'];

describe('legacy GST parser (finding D/E/F/I/J patches)', () => {
  it('reads ₹ / Rs. text, keeps paise, normalises the month, uses Total when it is the only amount', () => {
    const p = parseGstAllData(
      workbookOf([
        {
          name: 'All Data',
          rows: [
            H,
            ['April 2024', 'A Co', 'a.user', '₹50,000', 0, 0, '', 7000.5],
            ['May-24', 'A Co', 'a.user', '', '', '', 'Rs. 1,00,000', 7000.5],
          ],
        },
      ])
    );
    const f = p.companies[0].filings;
    expect(Object.keys(f)).toEqual(['Apr 2024', 'May 2024']);
    expect(f['Apr 2024'].fees).toBe(50000);
    expect(f['May 2024'].fees).toBe(100000);
    expect(f['May 2024'].total).toBe(100000);
    expect(p.companies[0].totalReceived).toBe(7000.5);
  });

  it('reports an unreadable amount and an unrecognised month instead of hiding them', () => {
    const p = parseGstAllData(
      workbookOf([{ name: 'All Data', rows: [H, ['Apr 2024', 'A Co', 'a.user', '1.00.000', 0, 0, '', ''], ['Q1', 'A Co', 'a.user', 5, 0, 0, '', '']] }])
    );
    expect(p.issues.some((i) => /Invalid amount/.test(i.message))).toBe(true);
    expect(p.issues.some((i) => /Month not recognised/.test(i.message))).toBe(true);
    expect(Object.keys(p.companies[0].filings)).toEqual(['Apr 2024']);
  });
});
