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
import { loadWorkbookFromImportBuffer } from '../import/loadSpreadsheetBuffer.ts';
import { parseClassicItRowWorkbook } from '../import/classicItRowImport.ts';
import { parseWideYearWorkbook } from '../import/parseWideYearSheet.ts';
import { parsePermissiveItWorkbook } from '../import/parsePermissiveIt.ts';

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

async function postItClients(
  clients: unknown[],
  assessmentYears?: string[]
): Promise<{ ledger: LedgerState; report: ImportReport }> {
  const res = await fetch('/api/import/it', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'merge',
      onConflict: 'update',
      clients,
      ...(assessmentYears?.length ? { assessmentYears } : {}),
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Import failed.');
  return {
    ledger: data.ledger as LedgerState,
    report: data.report as ImportReport,
  };
}

function yearsFromClients(clients: Array<{ filings?: Record<string, unknown> }>): string[] {
  const years = new Set<string>();
  for (const c of clients) {
    for (const y of Object.keys(c.filings || {})) {
      if (y.trim()) years.add(y.trim());
    }
  }
  return [...years];
}

async function postGstCompanies(
  companies: unknown[]
): Promise<{ ledger: LedgerState; report: ImportReport }> {
  const res = await fetch('/api/import/gst', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'merge',
      onConflict: 'update',
      companies,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Import failed.');
  return {
    ledger: data.ledger as LedgerState,
    report: data.report as ImportReport,
  };
}

/** Silent auto-map → validate → commit. Soft: never throws missing-column errors. */
async function autoMapImportSoft(
  file: File,
  domain: MainSection
): Promise<{ ledger: LedgerState; report: ImportReport } | null> {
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
  if (!startRes.ok || !start.sessionId) return null;

  const sessionId = String(start.sessionId);
  const sheetName = String(
    start.suggestedSheetName || start.sheets?.[0]?.name || ''
  );
  const mapping = (start.suggestedMapping || {}) as Record<
    string,
    string | null
  >;

  const cleanup = () => {
    void fetch(`/api/import/session/${sessionId}`, {
      method: 'DELETE',
      credentials: 'include',
    });
  };

  if (!sheetName) {
    cleanup();
    return null;
  }

  try {
    const validateRes = await fetch(
      `/api/import/session/${sessionId}/validate`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sheetName,
          mapping,
          mode: 'merge',
          onConflict: 'update',
        }),
      }
    );
    const validated = await validateRes.json();
    if (!validateRes.ok || !validated.canCommit) {
      cleanup();
      return null;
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
    if (!commitRes.ok || !committed.ledger) {
      cleanup();
      return null;
    }
    return {
      ledger: committed.ledger as LedgerState,
      report: committed.report as ImportReport,
    };
  } catch {
    cleanup();
    return null;
  }
}

export function DirectExcelImport({
  domain,
  onImported,
}: DirectExcelImportProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [filename, setFilename] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);

  const finishOk = (
    ledger: LedgerState,
    nextReport: ImportReport,
    note?: string
  ) => {
    onImported(ledger);
    setReport({
      ...nextReport,
      note: note || nextReport.note,
    });
    setInfo(null);
  };

  const runDirectImport = async (file: File) => {
    setBusy(true);
    setInfo(null);
    setReport(null);
    setFilename(file.name);
    try {
      if (!isSupportedSpreadsheetFilename(file.name)) {
        setInfo(
          `File type not supported. Use: ${SPREADSHEET_EXTENSIONS.map((e) => '.' + e).join(', ')}.`
        );
        return;
      }

      if (domain === 'it') {
        // 1) Classic IT row ledger (Passwards / Amou / Rference / Bank/Ca / …)
        try {
          const workbook = await loadWorkbookFromImportBuffer(
            await file.arrayBuffer(),
            file.name
          );
          const classic = parseClassicItRowWorkbook(workbook);
          if (classic?.clients.length) {
            const result = await postItClients(
              classic.clients,
              classic.years
            );
            finishOk(
              result.ledger,
              result.report,
              `Imported classic IT rows from ${classic.sheetNames.join(', ')}` +
                (classic.years.length
                  ? ` (${classic.years.join(', ')})`
                  : '') +
                '.'
            );
            return;
          }
        } catch {
          /* try next strategy */
        }

        // 2) Filing Master "All Data" (best fidelity when present)
        try {
          const { sheets, workbook } = await detectSheets(file);
          const hasAllData = sheets.some(
            (s) => s.name === 'All Data' && s.present
          );
          if (hasAllData) {
            const preview = await parseImport(
              file,
              { allData: true, clientSummary: true },
              workbook
            );
            if (preview.clients.length) {
              const result = await postItClients(
                preview.clients,
                preview.stats.years
              );
              const yearNote =
                preview.stats.years.length > 1
                  ? `Years in file: ${preview.stats.years.join(', ')}.`
                  : preview.stats.years.length === 1
                    ? `Only ${preview.stats.years[0]} found in All Data — use a full multi-year Filing Master if you need older years.`
                    : undefined;
              finishOk(result.ledger, result.report, yearNote);
              return;
            }
          }
        } catch {
          /* try next strategy */
        }

        // 3) Wide year sheet (Name / Mob No / 19-20 / Recd / …)
        try {
          const workbook = await loadWorkbookFromImportBuffer(
            await file.arrayBuffer(),
            file.name
          );
          const wide = parseWideYearWorkbook(workbook);
          if (wide?.clients.length) {
            const result = await postItClients(
              wide.clients,
              wide.yearColumns
            );
            finishOk(
              result.ledger,
              result.report,
              `Imported from wide sheet "${wide.sheetName}" (${wide.yearColumns.length} years).`
            );
            return;
          }
        } catch {
          /* try next strategy */
        }

        // 4) Soft auto-map session
        const soft = await autoMapImportSoft(file, 'it');
        if (soft) {
          finishOk(soft.ledger, soft.report);
          return;
        }

        // 5) Permissive catch-all: any rows / any columns → import & show
        try {
          const workbook = await loadWorkbookFromImportBuffer(
            await file.arrayBuffer(),
            file.name
          );
          const permissive = parsePermissiveItWorkbook(workbook);
          if (permissive.length) {
            const years = yearsFromClients(permissive);
            const result = await postItClients(permissive, years);
            finishOk(
              result.ledger,
              result.report,
              years.length
                ? `Imported all readable rows across ${years.length} year(s): ${years.join(', ')}.`
                : 'Imported all readable rows (no column restrictions).'
            );
            return;
          }
        } catch {
          /* empty / unreadable */
        }

        setInfo('File read. No data rows found inside the workbook.');
        return;
      }

      // GST
      try {
        const { workbook } = await detectGstSheets(file);
        const preview = parseGstAllData(workbook);
        if (preview.companies.length) {
          const result = await postGstCompanies(preview.companies);
          finishOk(result.ledger, result.report);
          return;
        }
      } catch {
        /* soft auto-map */
      }

      const softGst = await autoMapImportSoft(file, 'gst');
      if (softGst) {
        finishOk(softGst.ledger, softGst.report);
        return;
      }

      setInfo(
        'File uploaded. No GST company rows were found — nothing changed.'
      );
    } catch {
      setInfo(
        'File could not be read. Try saving as .xlsx and upload again.'
      );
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
          Koi bhi Excel — jo data mile woh import hoga. Mapping / required fields nahi.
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

      {info && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-3.5 py-3 text-xs text-[var(--muted)]">
          <p>{info}</p>
        </div>
      )}

      {report && (
        <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-15)] px-3.5 py-3 text-xs text-[var(--ink)] space-y-1">
          <p className="font-bold text-[var(--success)]">Import complete</p>
          {filename ? (
            <p className="text-[var(--muted)] truncate">{filename}</p>
          ) : null}
          {report.note ? (
            <p className="text-[var(--muted)]">{report.note}</p>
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
              <li>Rows with auto-id (no/invalid PAN): {report.invalidPanCount}</li>
            ) : null}
          </ul>
        </div>
      )}
    </div>
  );
}
