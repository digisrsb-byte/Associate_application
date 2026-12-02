/**
 * Load any allowlisted spreadsheet format into an ExcelJS workbook.
 * Existing .xlsx OOXML buffers keep the ExcelJS-only path (no behavior change).
 * Other formats are normalized via SheetJS → OOXML → ExcelJS so the rest of
 * the import pipeline is unchanged.
 */
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import { looksLikeXlsxBuffer } from './excelCells.ts';
import {
  assertSupportedSpreadsheetFilename,
  extensionOfFilename,
} from './spreadsheetFormats.ts';

async function excelJsLoadOoxml(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  return wb;
}

function sheetJsToOoxmlBuffer(buf: Buffer): Buffer {
  const parsed = XLSX.read(buf, {
    type: 'buffer',
    cellDates: true,
    raw: false,
  });
  if (!parsed.SheetNames || parsed.SheetNames.length === 0) {
    throw new Error('Workbook has no sheets.');
  }
  const out = XLSX.write(parsed, {
    type: 'buffer',
    bookType: 'xlsx',
    cellDates: true,
  });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

function toBuffer(input: Buffer | Uint8Array | ArrayBuffer): Buffer {
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

/**
 * @param input file bytes
 * @param filename original name (extension drives format validation)
 */
export async function loadWorkbookFromImportBuffer(
  input: Buffer | Uint8Array | ArrayBuffer,
  filename: string
): Promise<ExcelJS.Workbook> {
  assertSupportedSpreadsheetFilename(filename);
  const buf = toBuffer(input);
  if (!buf.length) {
    throw new Error('File is empty.');
  }

  const ext = extensionOfFilename(filename);

  // Preserve prior .xlsx (and other OOXML ZIP) path when ExcelJS can read it.
  if (looksLikeXlsxBuffer(buf)) {
    try {
      return await excelJsLoadOoxml(buf);
    } catch {
      // Fall through — e.g. unusual OOXML variants SheetJS can still parse.
    }
  }

  try {
    const ooxml = sheetJsToOoxmlBuffer(buf);
    return await excelJsLoadOoxml(ooxml);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unknown parse error';
    throw new Error(
      `Could not read ".${ext}" spreadsheet (${detail}). Try saving as .xlsx and re-import.`
    );
  }
}
