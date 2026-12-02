/**
 * Spreadsheet extensions supported for import/export.
 * Keep in sync with Import / Export UI accept lists.
 */

export const SPREADSHEET_EXTENSIONS = [
  'xlsx',
  'xlsm',
  'xlsb',
  'xls',
  'xltx',
  'xltm',
  'csv',
  'txt',
  'xml',
  'ods',
  'xlam',
  'xla',
  'xlw',
  'slk',
  'dif',
  'prn',
] as const;

export type SpreadsheetExtension = (typeof SPREADSHEET_EXTENSIONS)[number];

const EXT_SET = new Set<string>(SPREADSHEET_EXTENSIONS);

/** HTML file input accept= value (extensions + common MIME types). */
export const SPREADSHEET_FILE_ACCEPT = [
  ...SPREADSHEET_EXTENSIONS.map((e) => `.${e}`),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  'application/vnd.ms-excel.template.macroEnabled.12',
  'application/vnd.oasis.opendocument.spreadsheet',
  'text/csv',
  'text/plain',
  'text/xml',
  'application/xml',
  'application/vnd.ms-excel.addin.macroEnabled.12',
].join(',');

export function extensionOfFilename(filename: string): string {
  const base = String(filename || '').trim().split(/[/\\]/).pop() || '';
  const m = /\.([^.]+)$/.exec(base);
  return m ? m[1].toLowerCase() : '';
}

export function isSupportedSpreadsheetFilename(filename: string): boolean {
  return EXT_SET.has(extensionOfFilename(filename));
}

export function assertSupportedSpreadsheetFilename(filename: string): SpreadsheetExtension {
  const ext = extensionOfFilename(filename);
  if (!EXT_SET.has(ext)) {
    throw new Error(
      `Unsupported file type ".${ext || '(none)'}". Supported: ${SPREADSHEET_EXTENSIONS.map((e) => '.' + e).join(', ')}.`
    );
  }
  return ext as SpreadsheetExtension;
}

/** SheetJS bookType used when writing each extension. */
export function sheetJsBookType(
  ext: SpreadsheetExtension
):
  | 'xlsx'
  | 'xlsm'
  | 'xlsb'
  | 'xls'
  | 'xltx'
  | 'xltm'
  | 'csv'
  | 'txt'
  | 'xlml'
  | 'ods'
  | 'sylk'
  | 'dif'
  | 'prn' {
  switch (ext) {
    case 'xlsx':
      return 'xlsx';
    case 'xlsm':
    case 'xlam':
      // Add-in container → macro-enabled workbook writer (data sheets only).
      return 'xlsm';
    case 'xlsb':
      return 'xlsb';
    case 'xls':
    case 'xla':
    case 'xlw':
      return 'xls';
    case 'xltx':
      return 'xltx';
    case 'xltm':
      return 'xltm';
    case 'csv':
      return 'csv';
    case 'txt':
      return 'txt';
    case 'xml':
      return 'xlml';
    case 'ods':
      return 'ods';
    case 'slk':
      return 'sylk';
    case 'dif':
      return 'dif';
    case 'prn':
      return 'prn';
    default:
      return 'xlsx';
  }
}

export function mimeForSpreadsheetExtension(ext: SpreadsheetExtension): string {
  switch (ext) {
    case 'xlsx':
    case 'xltx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xlsm':
    case 'xltm':
      return 'application/vnd.ms-excel.sheet.macroEnabled.12';
    case 'xlsb':
      return 'application/vnd.ms-excel.sheet.binary.macroEnabled.12';
    case 'xls':
    case 'xla':
    case 'xlw':
      return 'application/vnd.ms-excel';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'txt':
    case 'prn':
    case 'slk':
    case 'dif':
      return 'text/plain;charset=utf-8';
    case 'xml':
      return 'application/xml';
    case 'ods':
      return 'application/vnd.oasis.opendocument.spreadsheet';
    case 'xlam':
      return 'application/vnd.ms-excel.addin.macroEnabled.12';
    default:
      return 'application/octet-stream';
  }
}

export function replaceFilenameExtension(
  filename: string,
  ext: SpreadsheetExtension
): string {
  const base = String(filename || 'export').replace(/\.[^.]+$/, '');
  return `${base || 'export'}.${ext}`;
}
