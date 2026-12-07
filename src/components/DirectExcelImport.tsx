import { useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import type { LedgerState, MainSection } from '../types/ledger.ts';
import {
  isSupportedSpreadsheetFilename,
  SPREADSHEET_EXTENSIONS,
  SPREADSHEET_FILE_ACCEPT,
} from '../import/spreadsheetFormats.ts';
import { SmartImportPanel, type SmartImportProbe } from './SmartImportPanel.tsx';
import { ImportReviewPanel, type ImportTabInfo } from './ImportReviewPanel.tsx';

interface DirectExcelImportProps {
  domain: MainSection;
  onImported: (ledger: LedgerState) => void;
}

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

type SessionStart = {
  sessionId: string;
  suggestedSheetName?: string;
  suggestedMapping?: Record<string, string | null> | null;
  analysis?: Array<ImportTabInfo & { mapping?: Record<string, string | null> | null }>;
};

/** Reads the workbook on the server (every sheet is analysed) and opens an import session. */
async function startSession(file: File, domain: 'it' | 'gst'): Promise<SessionStart> {
  const res = await fetch('/api/import/session', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain, filename: file.name, contentBase64: await fileToBase64(file) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.sessionId) {
    throw new Error(
      (data as { error?: string }).error || 'The file could not be read. Try saving it as .xlsx and upload again.'
    );
  }
  return data as SessionStart;
}

/**
 * Smart-import probe. The server has already identified every worksheet that holds client data; this
 * asks it for the columns the app does not recognise across ALL of them, so the user can map each one
 * once. No worksheet name is ever supplied by the caller. It applies only when every column-per-field
 * data sheet carries the identity columns (PAN + assessment year, or User ID + month) that tie a value
 * to a record; otherwise it returns null and the all-sheets review lists the unmapped columns instead.
 */
async function probeSmartImport(start: SessionStart, domain: 'it' | 'gst'): Promise<SmartImportProbe | null> {
  try {
    const selected = (start.analysis ?? []).filter((a) => a.selected);
    if (selected.length === 0) return null;
    const hasIdentity = (m: Record<string, string | null>) =>
      Boolean(domain === 'it' ? m.pan && m.assessmentYear : m.userId && m.month);
    const mapped = selected.filter((a) => a.kind === 'mapped');
    if (mapped.length === 0) return null;
    if (!mapped.every((a) => hasIdentity((a.mapping || {}) as Record<string, string | null>))) return null;
    const res = await fetch(`/api/import/session/${start.sessionId}/custom-columns`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok || !data.customFieldsAvailable || !Array.isArray(data.unknown) || data.unknown.length === 0) {
      return null;
    }
    return {
      sessionId: start.sessionId,
      sheets: data.sheets ?? [],
      ignoredSheets: data.ignoredSheets ?? [],
      sheetsByHeading: data.sheetsByHeading ?? {},
      mixedHeadings: data.mixedHeadings ?? [],
      unknown: data.unknown,
      derived: data.derived ?? [],
      profiles: data.profiles ?? [],
      definitions: data.definitions ?? [],
      maxColumns: data.maxColumns ?? 60,
    };
  } catch {
    return null;
  }
}

export function DirectExcelImport({ domain, onImported }: DirectExcelImportProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [smart, setSmart] = useState<SmartImportProbe | null>(null);
  const [review, setReview] = useState<{ sessionId: string; tabs: ImportTabInfo[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [filename, setFilename] = useState('');

  const dom: 'it' | 'gst' = domain === 'gst' ? 'gst' : 'it';

  const runDirectImport = async (file: File) => {
    setBusy(true);
    setInfo(null);
    setFilename(file.name);
    let sessionId = '';
    try {
      if (!isSupportedSpreadsheetFilename(file.name)) {
        setInfo(`File type not supported. Use: ${SPREADSHEET_EXTENSIONS.map((e) => '.' + e).join(', ')}.`);
        return;
      }

      // One server-side session: every sheet is analysed there, nothing is saved yet.
      const start = await startSession(file, dom);
      sessionId = start.sessionId;

      // Smart import: extra columns the app does not know get an explicit mapping screen.
      const probe = await probeSmartImport(start, dom);
      if (probe) {
        sessionId = '';
        setSmart(probe);
        return;
      }

      sessionId = '';
      setReview({
        sessionId: start.sessionId,
        tabs: (start.analysis ?? []).map(({ name, kind, reason, selected, dataRowCount }) => ({
          name,
          kind,
          reason,
          selected,
          dataRowCount,
        })),
      });
    } catch (e) {
      if (sessionId) {
        void fetch(`/api/import/session/${sessionId}`, { method: 'DELETE', credentials: 'include' });
      }
      setInfo(e instanceof Error ? e.message : 'File could not be read. Try saving as .xlsx and upload again.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  if (smart) {
    return (
      <SmartImportPanel
        domain={dom}
        filename={filename}
        probe={smart}
        onImported={onImported}
        onClose={() => {
          setSmart(null);
          setFilename('');
        }}
      />
    );
  }

  if (review) {
    return (
      <ImportReviewPanel
        domain={dom}
        filename={filename}
        sessionId={review.sessionId}
        tabs={review.tabs}
        onImported={onImported}
        onClose={() => {
          setReview(null);
          setFilename('');
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-bold text-[var(--ink)]">Upload {dom === 'it' ? 'IT' : 'GST'} Excel</h3>
        <p className="text-xs text-[var(--muted)] mt-1">
          Every sheet is read and checked first. You see the totals, the rows that cannot be imported and any
          decisions needed before anything is saved.
        </p>
        <p className="text-[11px] text-[var(--muted)] mt-1">
          Sheets with {dom === 'it' ? 'PAN + Assessment Year' : 'User ID + Month'} columns and extra columns let you map
          those columns to custom fields before anything is imported.
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={SPREADSHEET_FILE_ACCEPT}
        className="hidden"
        data-testid="direct-import-file"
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
        <span className="text-sm font-bold text-[var(--ink)]">{busy ? 'Reading…' : 'Choose Excel file'}</span>
        <span className="text-[11px] text-[var(--muted)]">.{SPREADSHEET_EXTENSIONS.slice(0, 6).join(', .')}…</span>
      </button>

      {filename && busy && <p className="text-xs text-[var(--muted)] truncate">Reading {filename}…</p>}

      {info && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-3.5 py-3 text-xs text-[var(--muted)]"
        >
          <p className="whitespace-pre-line break-words">{info}</p>
        </div>
      )}
    </div>
  );
}
