import { useMemo, useState, type ReactElement } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import type { LedgerState } from '../types/ledger.ts';
import {
  CUSTOM_FIELD_TYPES,
  type CustomFieldDefinition,
  type CustomFieldType,
} from '../customFields/types.ts';
import { ENTITY_META, FIELD_TYPE_LABELS } from '../customFields/clientHelpers.ts';
import {
  importEntityTypes,
  stripCustomSuffix,
  suggestExistingDefinitions,
  type ColumnDecision,
  type ColumnProfile,
} from '../import/customColumnImport.ts';
import type { ImportCheckResult } from '../import/customRequiredCheck.ts';
import { CustomImportIssues } from './CustomImportIssues.tsx';
import { ImportReconciliationReview } from './ImportReviewPanel.tsx';
import type { ImportResolution, Reconciliation } from '../import/reconcile.ts';
import { DRAWER_TEXT_INPUT_CLASS, FIELD_LABEL_CLASS, FOCUS_RING } from './shared/formStyles.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';

export interface SmartImportProbe {
  sessionId: string;
  /** Every worksheet the server identified as client data. No worksheet name is ever typed in. */
  sheets: Array<{ name: string; kind: string; mapping?: Record<string, string | null> }>;
  /** Worksheets left out of the import, with the reason. */
  ignoredSheets: Array<{ name: string; reason: string; dataRowCount: number }>;
  /** Worksheets that carry each unknown column. */
  sheetsByHeading: Record<string, string[]>;
  /** Columns mapped to an app field on one sheet but unmapped on another (not offered as custom columns). */
  mixedHeadings: string[];
  unknown: string[];
  derived: string[];
  profiles: ColumnProfile[];
  definitions: CustomFieldDefinition[];
  maxColumns: number;
}

interface Props {
  domain: 'it' | 'gst';
  filename: string;
  probe: SmartImportProbe;
  onImported: (ledger: LedgerState) => void;
  onClose: () => void;
}

type RowAction = '' | 'existing' | 'new' | 'exclude';
interface RowState {
  action: RowAction;
  definitionId: string;
  label: string;
  fieldType: CustomFieldType;
  scope: 'parent' | 'period';
  options: string;
}

type Remembered = Record<string, { action: 'existing'; definitionId: string } | { action: 'exclude' }>;

const normHeading = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');
const storageKey = (domain: string) => `associate.importMappings.v1.${domain}`;

function loadRemembered(domain: string): Remembered {
  try {
    const raw = localStorage.getItem(storageKey(domain));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Remembered) : {};
  } catch {
    return {};
  }
}

function saveRemembered(domain: string, next: Remembered): void {
  try {
    localStorage.setItem(storageKey(domain), JSON.stringify(next));
  } catch {
    /* storage unavailable — mappings simply are not remembered */
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Request failed.');
  return data as T;
}

interface PreviewColumn {
  heading: string;
  target: 'existing' | 'new';
  label: string;
  fieldType: CustomFieldType;
  entityType: string;
  valuesRead: number;
  invalid: number;
  conflicts: number;
}
interface ValidateResponse {
  canCommit: boolean;
  reconciliation?: Reconciliation;
  resolution?: ImportResolution;
  customChecks?: ImportCheckResult;
  mappingFingerprint: string;
  preview: { diff: Record<string, number>; issueCounts: { error: number; warn: number } };
  issues: Array<{ level: string; row?: number; message: string }>;
  custom?: {
    columns: PreviewColumn[];
    excluded: string[];
    newFields: number;
    stats: {
      cellsRead: number;
      cellsBlank: number;
      cellsInvalid: number;
      conflicts: number;
      recordsTouched: number;
      valuesToWrite: number;
    };
    invalid: Array<{ sheet?: string; row: number; heading: string; message: string }>;
  };
}
interface CommitResponse {
  ledger: LedgerState;
  totals?: { parsed: Record<string, number>; expected: Record<string, number>; committed: Record<string, number> };
  report: Record<string, number | string | undefined>;
  custom?: {
    applied: boolean;
    error?: string;
    definitionsCreated?: Array<{ id: string; label: string; heading: string; entityType: string }>;
    recordsWritten?: number;
    valuesWritten?: number;
    skipped?: Array<{ reason: string }>;
    invalid?: Array<{ sheet?: string; row: number; heading: string; message: string }>;
  };
}

const DIFF_LABELS: Array<[string, string]> = [
  ['newClients', 'New records'],
  ['existingClients', 'Existing records'],
  ['filingsToAdd', 'Filings to add'],
  ['filingsToUpdate', 'Filings to update'],
  ['filingsToSkip', 'Filings to skip'],
  ['invalidRecords', 'Rejected rows'],
];

export function SmartImportPanel({ domain, filename, probe, onImported, onClose }: Props): ReactElement {
  const customFields = useCustomFields();
  const dom = domain;
  const types = importEntityTypes(dom);
  const parentLabel = dom === 'it' ? 'Client' : 'Company';
  const periodLabel = dom === 'it' ? 'Each assessment year' : 'Each month';

  const defsForDomain = useMemo(
    () =>
      probe.definitions.filter(
        (d) => d.status === 'active' && (d.entityType === types.parent || d.entityType === types.period)
      ),
    [probe.definitions, types.parent, types.period]
  );

  const [rows, setRows] = useState<Record<string, RowState>>(() => {
    const remembered = loadRemembered(dom);
    const init: Record<string, RowState> = {};
    for (const heading of probe.unknown) {
      const profile = probe.profiles.find((p) => p.heading === heading);
      const base: RowState = {
        action: '',
        definitionId: '',
        label: stripCustomSuffix(heading) || heading,
        fieldType: profile?.suggestion.fieldType ?? 'text',
        scope: 'parent',
        options: (profile?.suggestion.dropdownOptions ?? []).join(', '),
      };
      const mem = remembered[normHeading(heading)];
      if (mem?.action === 'existing' && defsForDomain.some((d) => d.id === mem.definitionId)) {
        init[heading] = { ...base, action: 'existing', definitionId: mem.definitionId };
        continue;
      }
      if (mem?.action === 'exclude') {
        init[heading] = { ...base, action: 'exclude' };
        continue;
      }
      const matches = suggestExistingDefinitions(heading, defsForDomain, dom);
      init[heading] = matches.length === 1 ? { ...base, action: 'existing', definitionId: matches[0].id } : base;
    }
    return init;
  });
  const [confirmExclusions, setConfirmExclusions] = useState(false);
  const [step, setStep] = useState<'map' | 'preview' | 'done'>('map');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validated, setValidated] = useState<ValidateResponse | null>(null);
  const [result, setResult] = useState<CommitResponse | null>(null);
  const [resolution, setResolution] = useState<ImportResolution>({});

  const patch = (heading: string, next: Partial<RowState>) =>
    setRows((r) => ({ ...r, [heading]: { ...r[heading], ...next } }));

  const undecided = probe.unknown.filter((h) => !rows[h]?.action);
  const excluded = probe.unknown.filter((h) => rows[h]?.action === 'exclude');
  const importedCount = probe.unknown.length - undecided.length - excluded.length;

  const decisions = (): ColumnDecision[] =>
    probe.unknown.map((heading): ColumnDecision => {
      const r = rows[heading];
      if (r.action === 'existing') return { heading, action: 'existing', definitionId: r.definitionId };
      if (r.action === 'new') {
        const profile = probe.profiles.find((p) => p.heading === heading);
        const config =
          r.fieldType === 'dropdown'
            ? { options: r.options.split(',').map((o) => o.trim()).filter(Boolean) }
            : profile && profile.suggestion.fieldType === r.fieldType
              ? profile.suggestion.config
              : undefined;
        return { heading, action: 'new', label: r.label.trim(), fieldType: r.fieldType, scope: r.scope, ...(config ? { config } : {}) };
      }
      return { heading, action: 'exclude' };
    });

  const setAll = (action: 'new' | 'exclude') =>
    setRows((r) => {
      const next = { ...r };
      for (const h of probe.unknown) if (!next[h].action) next[h] = { ...next[h], action };
      return next;
    });

  const runPreview = async (res: ImportResolution = resolution, skipChecks = false) => {
    setError(null);
    if (!skipChecks && undecided.length > 0) {
      setError(`Choose what to do with ${undecided.length} more column${undecided.length === 1 ? '' : 's'}.`);
      return;
    }
    if (!skipChecks && excluded.length > 0 && !confirmExclusions) {
      setError('Tick the confirmation to exclude the selected columns from the import.');
      return;
    }
    const missingDef = probe.unknown.find((h) => rows[h].action === 'existing' && !rows[h].definitionId);
    if (missingDef) {
      setError(`Select the custom field for column "${missingDef}".`);
      return;
    }
    setBusy(true);
    try {
      const data = await postJson<ValidateResponse>(`/api/import/session/${probe.sessionId}/validate`, {
        // Every detected data worksheet is read together; none is left behind.
        sheets: probe.sheets.map((s) => (s.mapping ? { name: s.name, mapping: s.mapping } : { name: s.name })),
        mode: 'merge',
        onConflict: 'update',
        resolution: res,
        custom: { decisions: decisions(), confirmExclusions: excluded.length > 0 },
      });
      setValidated(data);
      setStep('preview');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const runCommit = async () => {
    if (!validated) return;
    setBusy(true);
    setError(null);
    try {
      const data = await postJson<CommitResponse>(`/api/import/session/${probe.sessionId}/commit`, {
        confirm: true,
        mappingFingerprint: validated.mappingFingerprint,
      });
      // Remember approved mappings (still shown for confirmation next time).
      const remembered = loadRemembered(dom);
      const created = new Map((data.custom?.definitionsCreated ?? []).map((d) => [d.heading, d.id]));
      for (const heading of probe.unknown) {
        const r = rows[heading];
        const key = normHeading(heading);
        if (r.action === 'existing') remembered[key] = { action: 'existing', definitionId: r.definitionId };
        else if (r.action === 'new' && created.has(heading)) remembered[key] = { action: 'existing', definitionId: created.get(heading)! };
        else if (r.action === 'exclude') remembered[key] = { action: 'exclude' };
      }
      saveRemembered(dom, remembered);
      setResult(data);
      setStep('done');
      onImported(data.ledger);
      await customFields.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (step !== 'done') {
      void fetch(`/api/import/session/${probe.sessionId}`, { method: 'DELETE', credentials: 'include' });
    }
    onClose();
  };

  const btn = `inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-sm font-bold rounded-xl cursor-pointer disabled:opacity-60 ${FOCUS_RING}`;
  const primaryBtn = `${btn} text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)]`;
  const ghostBtn = `${btn} border border-[var(--line)] text-[var(--ink)] bg-white hover:bg-[var(--frost-100)]`;
  const selectClass = DRAWER_TEXT_INPUT_CLASS;

  return (
    <div className="space-y-4" data-testid="smart-import-panel">
      <div>
        <h3 className="text-sm font-bold text-[var(--ink)]">
          {step === 'map' ? 'Map extra columns' : step === 'preview' ? 'Review before importing' : 'Import finished'}
        </h3>
        <p className="text-xs text-[var(--muted)] mt-1">
          {filename} · {probe.sheets.length === 1 ? 'sheet' : `${probe.sheets.length} sheets`}{' '}
          {probe.sheets.map((s) => `“${s.name}”`).join(', ')}.
          {step === 'map'
            ? ' Columns the app does not recognise are never dropped silently: choose what to do with each one. Standard fields (fees, received, etc.) are imported exactly as before.'
            : ''}
        </p>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-[var(--danger-15)] bg-[var(--error-bg)] px-3.5 py-3 text-xs text-[var(--error-text)] whitespace-pre-line break-words">
          {error}
        </div>
      ) : null}

      {step === 'map' && (
        <>
          {probe.derived.length > 0 && (
            <p className="text-xs text-[var(--muted)]">
              Calculated by the app and skipped automatically: {probe.derived.join(', ')}.
            </p>
          )}
          {probe.ignoredSheets.length > 0 && (
            <div className="text-xs text-[var(--muted)]" data-testid="smart-import-ignored-sheets">
              <p className="font-bold text-[var(--ink)]">Sheets left out of this import</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {probe.ignoredSheets.map((s) => (
                  <li key={s.name} className="break-words">
                    “{s.name}” — {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {probe.mixedHeadings.length > 0 && (
            <p className="text-xs text-[var(--warning-text,#92400e)]" data-testid="smart-import-mixed-columns">
              Not offered as custom fields because another sheet uses them as a standard column: {probe.mixedHeadings.join(', ')}.
              Those cells are not imported.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={ghostBtn} onClick={() => setAll('new')} disabled={undecided.length === 0}>
              Create the remaining as new fields
            </button>
            <button type="button" className={ghostBtn} onClick={() => setAll('exclude')} disabled={undecided.length === 0}>
              Exclude the remaining
            </button>
          </div>
          <ul className="space-y-3">
            {probe.unknown.map((heading) => {
              const r = rows[heading];
              const profile = probe.profiles.find((p) => p.heading === heading);
              return (
                <li key={heading} className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2" data-testid="smart-import-column">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-sm font-bold text-[var(--ink)] break-words min-w-0">
                      {heading}
                      {probe.sheets.length > 1 && probe.sheetsByHeading[heading]?.length ? (
                        <span className="ml-2 text-[11px] font-normal text-[var(--muted)]">
                          on {probe.sheetsByHeading[heading].join(', ')}
                        </span>
                      ) : null}
                    </p>
                    {profile ? (
                      <p className="text-[11px] text-[var(--muted)]">
                        {profile.nonBlank} value{profile.nonBlank === 1 ? '' : 's'}, {profile.blank} blank
                      </p>
                    ) : null}
                  </div>
                  {profile && profile.samples.length > 0 ? (
                    <p className="text-[11px] text-[var(--muted)] break-words">e.g. {profile.samples.join(' · ')}</p>
                  ) : null}
                  <label className="block">
                    <span className={FIELD_LABEL_CLASS}>What should happen to this column?</span>
                    <select
                      className={selectClass}
                      value={r.action}
                      onChange={(e) => patch(heading, { action: e.target.value as RowAction })}
                    >
                      <option value="">Choose…</option>
                      <option value="existing" disabled={defsForDomain.length === 0}>Add to an existing custom field</option>
                      <option value="new">Create a new custom field</option>
                      <option value="exclude">Do not import this column</option>
                    </select>
                  </label>
                  {r.action === 'existing' && (
                    <label className="block">
                      <span className={FIELD_LABEL_CLASS}>Custom field</span>
                      <select className={selectClass} value={r.definitionId} onChange={(e) => patch(heading, { definitionId: e.target.value })}>
                        <option value="">Select…</option>
                        {defsForDomain.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.label} — {ENTITY_META[d.entityType].label} · {FIELD_TYPE_LABELS[d.fieldType]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {r.action === 'new' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="block">
                        <span className={FIELD_LABEL_CLASS}>Field label</span>
                        <input className={selectClass} value={r.label} maxLength={80} onChange={(e) => patch(heading, { label: e.target.value })} />
                      </label>
                      <label className="block">
                        <span className={FIELD_LABEL_CLASS}>
                          Type{profile ? ` (suggested: ${FIELD_TYPE_LABELS[profile.suggestion.fieldType]})` : ''}
                        </span>
                        <select className={selectClass} value={r.fieldType} onChange={(e) => patch(heading, { fieldType: e.target.value as CustomFieldType })}>
                          {CUSTOM_FIELD_TYPES.map((t) => (
                            <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className={FIELD_LABEL_CLASS}>Stored on</span>
                        <select className={selectClass} value={r.scope} onChange={(e) => patch(heading, { scope: e.target.value as 'parent' | 'period' })}>
                          <option value="parent">{parentLabel} (same for all periods)</option>
                          <option value="period">{periodLabel} (separate value per period)</option>
                        </select>
                      </label>
                      {r.fieldType === 'dropdown' && (
                        <label className="block">
                          <span className={FIELD_LABEL_CLASS}>Options (comma separated)</span>
                          <input className={selectClass} value={r.options} onChange={(e) => patch(heading, { options: e.target.value })} />
                        </label>
                      )}
                      {profile ? (
                        <p className="sm:col-span-2 text-[11px] text-[var(--muted)]">Suggestion: {profile.suggestion.reason}.</p>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {excluded.length > 0 && (
            <label className="flex items-start gap-2 text-xs text-[var(--ink)]">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={confirmExclusions}
                onChange={(e) => setConfirmExclusions(e.target.checked)}
              />
              <span>
                I confirm that {excluded.length} column{excluded.length === 1 ? '' : 's'} ({excluded.slice(0, 6).join(', ')}
                {excluded.length > 6 ? ', …' : ''}) will not be imported.
              </span>
            </label>
          )}
          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" className={ghostBtn} onClick={close} disabled={busy}>Cancel</button>
            <button type="button" className={primaryBtn} onClick={() => void runPreview()} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Preview import ({importedCount} column{importedCount === 1 ? '' : 's'} to import)
            </button>
          </div>
        </>
      )}

      {step === 'preview' && validated && (
        <>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2">
            <p className="text-xs font-bold text-[var(--ink)]">Standard data</p>
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs text-[var(--ink)]">
              {DIFF_LABELS.map(([key, label]) => (
                <li key={key}>{label}: {validated.preview.diff[key] ?? 0}</li>
              ))}
            </ul>
            {validated.preview.issueCounts.error + validated.preview.issueCounts.warn > 0 && (
              <p className="text-xs text-[var(--warning-text,var(--ink))]">
                {validated.preview.issueCounts.error} error(s), {validated.preview.issueCounts.warn} warning(s) in the file.
              </p>
            )}
            <p className="text-[11px] text-[var(--muted)]">
              Existing records are merged; blank cells never overwrite saved values, and 0 is kept as a real value.
            </p>
          </div>

          {validated.reconciliation && (
            <ImportReconciliationReview
              reconciliation={validated.reconciliation}
              resolution={validated.resolution ?? resolution}
              disabled={busy}
              onChange={(next) => {
                setResolution(next);
                void runPreview(next, true);
              }}
            />
          )}

          {validated.custom && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2" data-testid="smart-import-preview">
              <p className="text-xs font-bold text-[var(--ink)]">Custom fields</p>
              <ul className="space-y-1 text-xs text-[var(--ink)]">
                {validated.custom.columns.map((c) => (
                  <li key={c.heading} className="break-words">
                    <span className="font-semibold">{c.heading}</span> → {c.target === 'new' ? 'new field ' : ''}
                    “{c.label}” ({FIELD_TYPE_LABELS[c.fieldType]}, {c.entityType.endsWith('filing') ? 'per period' : 'per record'}) ·{' '}
                    {c.valuesRead} value{c.valuesRead === 1 ? '' : 's'}
                    {c.invalid > 0 ? ` · ${c.invalid} invalid` : ''}
                    {c.conflicts > 0 ? ` · ${c.conflicts} differing value${c.conflicts === 1 ? '' : 's'} on the same record (last row wins)` : ''}
                  </li>
                ))}
              </ul>
              {validated.custom.excluded.length > 0 && (
                <p className="text-xs text-[var(--muted)]">Not imported (confirmed): {validated.custom.excluded.join(', ')}.</p>
              )}
              <p className="text-xs text-[var(--ink)]">
                {validated.custom.newFields} new field(s) · {validated.custom.stats.valuesToWrite} value(s) on{' '}
                {validated.custom.stats.recordsTouched} record(s) · {validated.custom.stats.cellsBlank} blank cell(s) ignored.
              </p>
              <p className="text-[11px] text-[var(--muted)]">Custom fields are informational and never change fees, received, outstanding or totals.</p>
            </div>
          )}

          {validated.customChecks?.blocked && (
            <CustomImportIssues
              checks={validated.customChecks}
              hint="Correct the Excel file and upload it again, or go Back and map the column to the right field (or exclude it). The import cannot be confirmed until these are fixed, so nothing is imported partially. Blank cells never erase saved values; a required checkbox must be TRUE."
            />
          )}

          {!validated.canCommit && !validated.customChecks?.blocked && validated.reconciliation?.canCommit !== false && (
            <p className="text-xs text-[var(--error-text)]">There are no valid rows to import. Go back and check the file.</p>
          )}
          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" className={ghostBtn} onClick={() => setStep('map')} disabled={busy}>Back</button>
            <button type="button" className={primaryBtn} onClick={() => void runCommit()} disabled={busy || !validated.canCommit}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Confirm and import
            </button>
          </div>
        </>
      )}

      {step === 'done' && result && (
        <div className="space-y-3" data-testid="smart-import-result">
          <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-15)] px-3.5 py-3 text-xs text-[var(--ink)] space-y-1">
            <p className="font-bold text-[var(--success)] flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Standard import complete</p>
            <ul className="list-disc pl-4 space-y-0.5">
              <li>Created: {result.report.clientsCreated ?? 0}</li>
              <li>Updated: {result.report.clientsUpdated ?? 0}</li>
              <li>Filings added: {result.report.filingsAdded ?? 0} · updated: {result.report.filingsUpdated ?? 0} · skipped: {result.report.filingsSkipped ?? 0}</li>
            </ul>
          </div>
          {result.totals ? (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 text-xs text-[var(--ink)] space-y-0.5" data-testid="smart-import-totals">
              <p className="font-bold">Verified after saving</p>
              {Object.keys(result.totals.committed).map((k) => (
                <p key={k}>
                  {k}: expected {result.totals!.expected[k] ?? 0} · saved {result.totals!.committed[k]}
                  {Math.abs((result.totals!.expected[k] ?? 0) - result.totals!.committed[k]) < 0.005 ? ' ✓' : ' ✗'}
                </p>
              ))}
            </div>
          ) : null}
          {result.custom ? (
            result.custom.applied ? (
              <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-15)] px-3.5 py-3 text-xs text-[var(--ink)] space-y-1">
                <p className="font-bold text-[var(--success)]">Custom fields imported</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  <li>New fields created: {result.custom.definitionsCreated?.length ?? 0}{result.custom.definitionsCreated?.length ? ` (${result.custom.definitionsCreated.map((d) => d.label).join(', ')})` : ''}</li>
                  <li>Records updated: {result.custom.recordsWritten ?? 0}</li>
                  <li>Values written: {result.custom.valuesWritten ?? 0}</li>
                  <li>Records skipped: {result.custom.skipped?.length ?? 0}</li>
                  <li>Invalid values rejected: {result.custom.invalid?.length ?? 0}</li>
                </ul>
                {(result.custom.skipped?.length ?? 0) > 0 && (
                  <p className="text-[var(--muted)]">Skipped: {[...new Set(result.custom.skipped!.map((s) => s.reason))].join(' ')}</p>
                )}
                {(result.custom.invalid?.length ?? 0) > 0 && (
                  <div className="text-[var(--error-text)]">
                    {result.custom.invalid!.slice(0, 8).map((i, n) => (
                      <p key={n} className="break-words">{i.sheet ? `${i.sheet}, ` : ''}Row {i.row}, {i.heading}: {i.message}</p>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div role="alert" className="rounded-xl border border-[var(--danger-15)] bg-[var(--error-bg)] px-3.5 py-3 text-xs text-[var(--error-text)] space-y-1">
                <p className="font-bold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Custom fields are not applied yet</p>
                <p className="break-words">{result.custom.error}</p>
                <p>
                  The standard data above was imported. The custom values are saved in a recovery journal and are applied automatically
                  (retried shortly, and again when the server restarts). Nothing partial was written. Please do not re-import this file
                  until the values appear; if they do not appear, ask an administrator to run custom-field recovery.
                </p>
              </div>
            )
          ) : null}
          <div className="flex justify-end">
            <button type="button" className={primaryBtn} onClick={close}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
