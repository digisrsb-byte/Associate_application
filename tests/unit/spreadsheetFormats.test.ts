import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
  assertSupportedSpreadsheetFilename,
  isSupportedSpreadsheetFilename,
  replaceFilenameExtension,
  SPREADSHEET_EXTENSIONS,
} from '../../src/import/spreadsheetFormats.ts';
import { loadWorkbookFromImportBuffer } from '../../src/import/loadSpreadsheetBuffer.ts';
import { convertXlsxBlobToFormat } from '../../src/utils/spreadsheetExportFormat.ts';

describe('spreadsheetFormats', () => {
  it('accepts every allowlisted extension', () => {
    for (const ext of SPREADSHEET_EXTENSIONS) {
      expect(isSupportedSpreadsheetFilename(`report.${ext}`)).toBe(true);
      expect(assertSupportedSpreadsheetFilename(`a.${ext}`)).toBe(ext);
    }
  });

  it('rejects unknown extensions', () => {
    expect(isSupportedSpreadsheetFilename('notes.pdf')).toBe(false);
    expect(() => assertSupportedSpreadsheetFilename('notes.pdf')).toThrow(
      /Unsupported file type/
    );
  });

  it('loads csv via SheetJS normalization', async () => {
    const csv = 'Name,PAN\nAlpha,ABCDE1234F\n';
    const wb = await loadWorkbookFromImportBuffer(
      Buffer.from(csv, 'utf8'),
      'clients.csv'
    );
    expect(wb.worksheets.length).toBeGreaterThan(0);
    const row = wb.worksheets[0].getRow(1);
    expect(String(row.getCell(1).value || '')).toMatch(/Name/i);
  });

  it('keeps OOXML xlsx loadable', async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('All Data');
    sheet.getCell('A1').value = 'Name';
    sheet.getCell('B1').value = 'PAN';
    sheet.getCell('A2').value = 'Test';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const loaded = await loadWorkbookFromImportBuffer(buf, 'demo.xlsx');
    expect(loaded.getWorksheet('All Data')).toBeTruthy();
  });

  it('exports xlsx blob to csv and ods', async () => {
    const aoa = [
      ['Name', 'PAN'],
      ['Test', 'ABCDE1234F'],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(aoa);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'All Data');
    const xlsxBuf = XLSX.write(book, {
      type: 'array',
      bookType: 'xlsx',
    }) as ArrayBuffer;
    const blob = new Blob([xlsxBuf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const csv = await convertXlsxBlobToFormat(blob, 'csv', 'report.xlsx');
    expect(csv.filename).toBe('report.csv');
    expect(await csv.blob.text()).toMatch(/Name/);

    const ods = await convertXlsxBlobToFormat(blob, 'ods', 'report.xlsx');
    expect(ods.filename).toBe('report.ods');
    expect(ods.blob.size).toBeGreaterThan(20);

    expect(replaceFilenameExtension('a.b.xlsx', 'xls')).toBe('a.b.xls');
  });
});
