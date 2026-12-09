import { describe, expect, it } from 'vitest';
import { formatInr, readAmountCell, roundPaise } from '../../src/import/amounts.ts';
import { parseAssessmentYear, parseGstMonth } from '../../src/import/periods.ts';
import { suggestColumnMapping } from '../../src/import/columnMapping.ts';
import { stripCustomSuffix, suggestFieldType } from '../../src/import/customColumnImport.ts';

describe('readAmountCell (finding I: never silently 0, paise kept)', () => {
  const value = (raw: unknown) => {
    const r = readAmountCell(raw);
    return r.kind === 'value' ? r.value : r.kind;
  };

  it('reads plain numbers and keeps paise', () => {
    expect(value(1000)).toBe(1000);
    expect(value(1234.56)).toBe(1234.56);
    expect(value('1234.56')).toBe(1234.56);
    expect(value(0)).toBe(0);
  });

  it('reads currency prefixes, suffixes and Indian / western grouping', () => {
    expect(value('Rs. 1,00,000')).toBe(100000);
    expect(value('Rs.1,00,000')).toBe(100000);
    expect(value('INR 25,000')).toBe(25000);
    expect(value('₹50,000')).toBe(50000);
    expect(value('1,00,000/-')).toBe(100000);
    expect(value('25000 only')).toBe(25000);
    expect(value('1,234,567.89')).toBe(1234567.89);
    expect(value('12,34,567.50')).toBe(1234567.5);
  });

  it('treats empty cells and placeholders as blank (not 0)', () => {
    for (const raw of [undefined, null, '', '   ', '-', '--', '–', 'N/A', 'nil']) {
      expect(readAmountCell(raw).kind).toBe('blank');
    }
  });

  it('marks unreadable values invalid — they are never turned into 0', () => {
    for (const raw of ['1.00.000', '1.5L', '12,34', '5,0,000', 'abc', '-500', '(500)', true, new Date('2024-01-01')]) {
      expect(readAmountCell(raw).kind).toBe('invalid');
    }
  });

  it('flags a formula without a cached result and error values as invalid', () => {
    expect(readAmountCell({ formula: 'SUM(A1:A2)' } as never).kind).not.toBe('value');
    expect(readAmountCell({ error: '#REF!' } as never).kind).toBe('invalid');
  });

  it('rounds to paise without float drift', () => {
    expect(roundPaise(0.1 + 0.2)).toBe(0.3);
  });

  it('formats INR with Indian grouping without mutating inputs', () => {
    expect(formatInr(100000)).toBe('₹1,00,000');
    expect(formatInr(1234567.5)).toBe('₹12,34,567.50');
    expect(formatInr(0)).toBe('₹0');
  });

  it('rejects adversarially long amount strings without hanging', () => {
    const long = `${'1,'.repeat(20000)}00`;
    const started = Date.now();
    const r = readAmountCell(long);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(r.kind).toBe('invalid');
  });
});

describe('parseAssessmentYear (finding A: unknown year is rejected, never defaulted)', () => {
  const ok = (raw: unknown) => {
    const r = parseAssessmentYear(raw);
    return r.ok ? r.value : null;
  };
  it('normalises recognised labels', () => {
    expect(ok('AY 2024-25')).toBe('AY 2024-25');
    expect(ok('A.Y. 2020-21')).toBe('AY 2020-21');
    expect(ok('AY 20-21')).toBe('AY 2020-21');
    expect(ok('Assessment Year 2021-22')).toBe('AY 2021-22');
    expect(ok('2022-23')).toBe('AY 2022-23');
    expect(ok('22-23')).toBe('AY 2022-23');
    expect(ok('2022-2023')).toBe('AY 2022-23');
  });
  it('rejects FY labels, dates, bare numbers and non-consecutive years', () => {
    expect(ok('FY 2019-20')).toBeNull();
    expect(ok('2024')).toBeNull();
    expect(ok('AY 2020-23')).toBeNull();
    expect(ok(new Date('2020-04-01'))).toBeNull();
    expect(ok('last year')).toBeNull();
  });
});

describe('parseGstMonth (finding F: one canonical month key)', () => {
  const ok = (raw: unknown) => {
    const r = parseGstMonth(raw);
    return r.ok ? r.value : null;
  };
  it('turns every common spelling into Mon YYYY', () => {
    for (const raw of ['April 2024', 'Apr 2024', 'Apr-24', "Apr'24", 'April, 2024', '2024-04', '04/2024', 'apr 2024']) {
      expect(ok(raw), String(raw)).toBe('Apr 2024');
    }
    expect(ok(new Date(Date.UTC(2024, 3, 1)))).toBe('Apr 2024');
    expect(ok('2024-04-01')).toBe('Apr 2024');
  });
  it('rejects text that is not a month', () => {
    expect(ok('Total')).toBeNull();
    expect(ok('13/2024')).toBeNull();
    expect(ok('')).toBeNull();
  });

  it('rejects adversarially long month / year labels quickly', () => {
    const long = `Apr${' '.repeat(5000)}2024`;
    const started = Date.now();
    expect(parseGstMonth(long).ok).toBe(false);
    expect(parseAssessmentYear(`AY ${'9'.repeat(5000)}-21`).ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('custom column heading helpers (ReDoS-safe)', () => {
  it('strips (custom) suffixes without mutating other heading text', () => {
    expect(stripCustomSuffix('Fees (custom)')).toBe('Fees');
    expect(stripCustomSuffix('Phone (custom 2)')).toBe('Phone');
    expect(stripCustomSuffix('Company Name')).toBe('Company Name');
  });

  it('suggests email / date types for valid samples and rejects pathological email text', () => {
    expect(
      suggestFieldType('Email', ['a@example.com', 'b@example.com']).fieldType
    ).toBe('email');
    expect(
      suggestFieldType('Date', ['2024-04-01', '2024-05-01']).fieldType
    ).toBe('date');
    const evil = `${'a'.repeat(300)}@${'b'.repeat(300)}.com`;
    expect(suggestFieldType('Email', [evil]).fieldType).not.toBe('email');
  });
});

describe('columnMapping alias collisions', () => {
  it('IT: "Professional Fees" is fees and "Amount Recd" is received', () => {
    const m = suggestColumnMapping('it', ['Client Name', 'PAN', 'AY', 'Professional Fees', 'Amount Recd', 'Balance']).mapping;
    expect(m.fees).toBe('Professional Fees');
    expect(m.received).toBe('Amount Recd');
  });
  it('IT: "Fees Received Date" is never the fees or received amount', () => {
    const m = suggestColumnMapping('it', ['Name', 'PAN', 'AY', 'Fees', 'Received', 'Fees Received Date']).mapping;
    expect(m.fees).toBe('Fees');
    expect(m.received).toBe('Received');
  });
  it('GST: "Total Fees" is fees, "Total" is total, "Total Recd" is received', () => {
    const m = suggestColumnMapping('gst', ['Month', 'Company', 'User ID', 'Total Fees', 'Interest', 'Tax', 'Total', 'Total Recd']).mapping;
    expect(m.fees).toBe('Total Fees');
    expect(m.total).toBe('Total');
    expect(m.totalReceived ?? m.received).toBe('Total Recd');
  });
  it('GST: fee aliases (finding D)', () => {
    for (const h of ['Fee', 'Fees', 'Professional Fees', 'Amount Billed', 'Service Fees']) {
      const m = suggestColumnMapping('gst', ['Month', 'Company', 'User ID', h, 'Tax']).mapping;
      expect(m.fees, h).toBe(h);
    }
  });
});
