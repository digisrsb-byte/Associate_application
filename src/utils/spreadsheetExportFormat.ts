/**
 * Re-encode an OOXML .xlsx Blob (from existing IT/GST builders) into another
 * allowlisted spreadsheet format via SheetJS. Does not change ledger builders.
 */
import * as XLSX from 'xlsx';
import {
  mimeForSpreadsheetExtension,
  replaceFilenameExtension,
  sheetJsBookType,
  type SpreadsheetExtension,
} from '../import/spreadsheetFormats.ts';

export async function convertXlsxBlobToFormat(
  xlsxBlob: Blob,
  ext: SpreadsheetExtension,
  baseFilename: string
): Promise<{ blob: Blob; filename: string }> {
  const filename = replaceFilenameExtension(baseFilename, ext);
  if (ext === 'xlsx') {
    return { blob: xlsxBlob, filename };
  }

  const ab = await xlsxBlob.arrayBuffer();
  const wb = XLSX.read(ab, { type: 'array', cellDates: true });
  if (!wb.SheetNames.length) {
    throw new Error('Export workbook has no sheets.');
  }

  const attempts: Array<ReturnType<typeof sheetJsBookType>> = [
    sheetJsBookType(ext),
  ];
  // Closest writers when SheetJS rejects rare Excel containers.
  if (ext === 'xla' || ext === 'xlw') attempts.push('xls', 'xlsx');

  let raw: ArrayBuffer | null = null;
  let lastErr: unknown;
  for (const bookType of attempts) {
    try {
      raw = XLSX.write(wb, {
        type: 'array',
        // SheetJS typings lag some writers we still exercise at runtime.
        bookType: bookType as XLSX.BookType,
        cellDates: true,
      }) as ArrayBuffer;
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!raw) {
    const detail =
      lastErr instanceof Error ? lastErr.message : 'encode failed';
    throw new Error(`Could not export as .${ext}: ${detail}`);
  }

  return {
    blob: new Blob([raw], { type: mimeForSpreadsheetExtension(ext) }),
    filename,
  };
}
