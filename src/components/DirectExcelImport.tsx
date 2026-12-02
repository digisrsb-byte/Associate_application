import { useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import type { LedgerState, MainSection } from '../types/ledger.ts';
import {
  isSupportedSpreadsheetFilename,
  SPREADSHEET_EXTENSIONS,
  SPREADSHEET_FILE_ACCEPT,
} from '../import/spreadsheetFormats.ts';
import { detectSheets, parseImport } from '../utils/excelImport.ts';
import {
  detectGstSheets,
  parseGstAllData,
} from '../utils/gstExcelImport.ts';
import { ExcelImportWizard } from './ExcelImportWizard.tsx';

interface DirectExcelImportProps {
  domain: MainSection;
  onImported: (ledger: LedgerState) => void;
}

type ImportReport = {
  clientsCreated: number;
  clientsUpdated: number;
  filingsAdded: number;
  filingsUpdated: number;
  filingsSkipped: number;
  invalidPanCount?: number;
  note?: string;
};

export function DirectExcelImport({
  domain,
  onImported,
}: DirectExcelImportProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filename, setFilename] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const runDirectImport = async (file: File) => {
    setBusy(true);
    setError(null);
    setReport(null);
    setFilename(file.name);
    try {
      if (!isSupportedSpreadsheetFilename(file.name)) {
        throw new Error(
          `Unsupported file type. Supported: ${SPREADSHEET_EXTENSIONS.map((e) => '.' + e).join(', ')}.`
        );
      }

      if (domain === 'it') {
        const { sheets, workbook } = await detectSheets(file);
        const hasAllData = sheets.some((s) => s.name === 'All Data' && s.present);
        if (!hasAllData) {
          throw new Error(
            'Filing Master "All Data" sheet not found. Use Advanced mapping for custom Excel layouts.'
          );
        }
        const preview = await parseImport(
          file,
          { allData: true, clientSummary: false },
          workbook
        );
        if (!preview.clients.length) {
          throw new Error(
            'No valid IT rows found in All Data. Check PAN / Assessment Year columns, or use Advanced mapping.'
          );
        }
        const res = await fetch('/api/import/it', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'merge',
            onConflict: 'update',
            clients: preview.clients,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Import failed.');
        if (data.ledger) onImported(data.ledger);
        setReport(data.report as ImportReport);
        return;
      }

      const { workbook } = await detectGstSheets(file);
      const preview = parseGstAllData(workbook);
      if (!preview.companies.length) {
        throw new Error(
          'No valid GST rows found in All Data. Check Company Name / User ID, or use Advanced mapping.'
        );
      }
      const res = await fetch('/api/import/gst', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'merge',
          onConflict: 'update',
          companies: preview.companies,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed.');
      if (data.ledger) onImported(data.ledger);
      setReport(data.report as ImportReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  if (showAdvanced) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setShowAdvanced(false)}
          className="text-xs font-semibold text-[var(--blue-500)] hover:underline cursor-pointer"
        >
          ← Back to direct upload
        </button>
        <ExcelImportWizard initialDomain={domain} onImported={onImported} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-bold text-[var(--ink)]">
          Upload {domain === 'it' ? 'IT' : 'GST'} Filing Master
        </h3>
        <p className="text-xs text-[var(--muted)] mt-1">
          File select karte hi import start hoga — mapping steps nahi.
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={SPREADSHEET_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void runDirectImport(file);
        }}
      />

      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        className="w-full min-h-[120px] rounded-[var(--radius-card)] border-2 border-dashed border-[var(--line)] bg-[var(--frost-100)] hover:border-[var(--acc)] hover:bg-[var(--sky-200)]/40 px-4 py-6 flex flex-col items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
      >
        {busy ? (
          <Loader2 className="w-7 h-7 animate-spin text-[var(--acc)]" />
        ) : (
          <Upload className="w-7 h-7 text-[var(--acc)]" />
        )}
        <span className="text-sm font-bold text-[var(--ink)]">
          {busy ? 'Importing…' : 'Choose Excel file'}
        </span>
        <span className="text-[11px] text-[var(--muted)]">
          .{SPREADSHEET_EXTENSIONS.slice(0, 6).join(', .')}…
        </span>
      </button>

      {filename && !error && !report && busy && (
        <p className="text-xs text-[var(--muted)] truncate">Reading {filename}…</p>
      )}

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-15)] px-3.5 py-3 text-xs text-[var(--danger)] space-y-2">
          <p className="font-semibold">{error}</p>
          <button
            type="button"
            onClick={() => setShowAdvanced(true)}
            className="font-bold underline cursor-pointer"
          >
            Open Advanced column mapping
          </button>
        </div>
      )}

      {report && (
        <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-15)] px-3.5 py-3 text-xs text-[var(--ink)] space-y-1">
          <p className="font-bold text-[var(--success)]">Import complete</p>
          {filename ? (
            <p className="text-[var(--muted)] truncate">{filename}</p>
          ) : null}
          <ul className="list-disc pl-4 space-y-0.5">
            <li>
              {domain === 'gst' ? 'Companies' : 'Clients'} created:{' '}
              {report.clientsCreated}
            </li>
            <li>
              {domain === 'gst' ? 'Companies' : 'Clients'} updated:{' '}
              {report.clientsUpdated}
            </li>
            <li>Filings added: {report.filingsAdded}</li>
            <li>Filings updated: {report.filingsUpdated}</li>
            <li>Filings skipped: {report.filingsSkipped}</li>
            {typeof report.invalidPanCount === 'number' &&
            report.invalidPanCount > 0 ? (
              <li>Invalid PAN rows skipped: {report.invalidPanCount}</li>
            ) : null}
          </ul>
        </div>
      )}

      <button
        type="button"
        onClick={() => setShowAdvanced(true)}
        className="text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--acc)] cursor-pointer"
      >
        Custom Excel? Advanced column mapping →
      </button>
    </div>
  );
}
