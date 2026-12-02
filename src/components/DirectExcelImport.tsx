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

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function missingRequiredLabels(
  missing: string[] | undefined,
  targetFields: Array<{ key: string; label: string }>
): string {
  if (!missing?.length) return 'required columns';
  const byKey = new Map(targetFields.map((f) => [f.key, f.label]));
  return missing.map((k) => byKey.get(k) || k).join(', ');
}

/** Silent auto-map → validate → commit (no wizard UI). */
async function autoMapImport(
  file: File,
  domain: MainSection
): Promise<{ ledger: LedgerState; report: ImportReport }> {
  const contentBase64 = await fileToBase64(file);
  const startRes = await fetch('/api/import/session', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      domain,
      filename: file.name,
      contentBase64,
    }),
  });
  const start = await startRes.json();
  if (!startRes.ok) {
    throw new Error(start.error || 'Upload failed.');
  }

  const sessionId = String(start.sessionId || '');
  const sheetName = String(start.suggestedSheetName || start.sheets?.[0]?.name || '');
  const mapping = (start.suggestedMapping || {}) as Record<string, string | null>;
  const missing = (start.missingRequired || []) as string[];
  const targetFields = (start.targetFields || []) as Array<{
    key: string;
    label: string;
  }>;

  const cleanup = () => {
    if (!sessionId) return;
    void fetch(`/api/import/session/${sessionId}`, {
      method: 'DELETE',
      credentials: 'include',
    });
  };

  try {
    if (!sessionId || !sheetName) {
      throw new Error('Could not read any sheet from this file.');
    }
    if (missing.length) {
      throw new Error(
        `File columns incomplete for auto-import. Missing: ${missingRequiredLabels(missing, targetFields)}.`
      );
    }

    const validateRes = await fetch(`/api/import/session/${sessionId}/validate`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sheetName,
        mapping,
        mode: 'merge',
        onConflict: 'update',
      }),
    });
    const validated = await validateRes.json();
    if (!validateRes.ok) {
      throw new Error(validated.error || 'Could not validate this file.');
    }
    if (!validated.canCommit) {
      const firstErr = (validated.issues || []).find(
        (i: { level?: string; message?: string }) => i.level === 'error'
      );
      throw new Error(
        firstErr?.message ||
          'File could not be imported automatically. Check PAN / year / required columns.'
      );
    }

    const commitRes = await fetch(`/api/import/session/${sessionId}/commit`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm: true,
        mappingFingerprint: validated.mappingFingerprint,
      }),
    });
    const committed = await commitRes.json();
    if (!commitRes.ok) {
      throw new Error(committed.error || 'Import commit failed.');
    }
    if (!committed.ledger) {
      throw new Error('Import finished but ledger was not returned.');
    }
    return {
      ledger: committed.ledger as LedgerState,
      report: committed.report as ImportReport,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

export function DirectExcelImport({
  domain,
  onImported,
}: DirectExcelImportProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filename, setFilename] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);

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

      // 1) Fast path: known Filing Master workbook
      try {
        if (domain === 'it') {
          const { sheets, workbook } = await detectSheets(file);
          const hasAllData = sheets.some(
            (s) => s.name === 'All Data' && s.present
          );
          if (hasAllData) {
            const preview = await parseImport(
              file,
              { allData: true, clientSummary: false },
              workbook
            );
            if (preview.clients.length) {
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
          }
        } else {
          const { workbook } = await detectGstSheets(file);
          const preview = parseGstAllData(workbook);
          if (preview.companies.length) {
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
            return;
          }
        }
      } catch {
        // Fall through to silent auto-map import.
      }

      // 2) Any other spreadsheet: auto-detect columns and import (no mapping UI)
      const result = await autoMapImport(file, domain);
      onImported(result.ledger);
      setReport(result.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-bold text-[var(--ink)]">
          Upload {domain === 'it' ? 'IT' : 'GST'} Excel
        </h3>
        <p className="text-xs text-[var(--muted)] mt-1">
          File choose karo — seedha import. Mapping steps nahi aayenge.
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

      {filename && busy && (
        <p className="text-xs text-[var(--muted)] truncate">
          Importing {filename}…
        </p>
      )}

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-15)] px-3.5 py-3 text-xs text-[var(--danger)]">
          <p className="font-semibold">{error}</p>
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
    </div>
  );
}
