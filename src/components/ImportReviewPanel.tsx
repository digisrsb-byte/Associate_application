import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import type { LedgerState } from '../types/ledger.ts';
import type {
  Blocker,
  DuplicateClass,
  DuplicateMode,
  ImportResolution,
  Reconciliation,
} from '../import/reconcile.ts';
import { formatInr } from '../import/amounts.ts';
import { DRAWER_TEXT_INPUT_CLASS, FOCUS_RING } from './shared/formStyles.ts';

/* ------------------------------------------------------------------ */
/* Shared review block (used by direct import AND Smart Import)         */
/* ------------------------------------------------------------------ */

const CLASS_TEXT: Record<DuplicateClass, { title: string; help: string }> = {
  identical: {
    title: 'Exact repeats',
    help: 'Every amount is the same on each row — most likely the same record typed twice.',
  },
  instalments: {
    title: 'Same bill, different received amounts',
    help: 'Fees match but Received differs — most likely part-payments (instalments) of one bill.',
  },
  differing: {
    title: 'Different amounts',
    help: 'The billed amounts differ — separate filings, or an updated row that replaces an older one.',
  },
};

const MODE_TEXT: Record<DuplicateMode, string> = {
  unique: 'Count each distinct row once (repeats ignored)',
  instalments: 'Instalments: keep the bill once, add up the received amounts',
  sum: 'Separate filings: add every row together',
  latest: 'Updated row: keep only the last row',
};

const SUGGESTED: Record<DuplicateClass, DuplicateMode> = {
  identical: 'unique',
  instalments: 'instalments',
  differing: 'sum',
};

const ACK_EXPLAIN: Record<string, string> = {
  invalid_amount:
    'I have reviewed these cells; treat them as blank (an existing record keeps its saved value, a new record gets 0).',
  gst_alias_conflict:
    'I have reviewed these months; leave them out of the import and keep the saved entries unchanged.',
  unrecognised_period: 'I have reviewed these rows; leave them out of the import.',
  no_identity: 'I have reviewed these rows; leave them out of the import.',
  gst_total_only: 'I accept: the Total is stored under Fees.',
  gst_total_mismatch: 'I accept: the file’s Total differs and the calculated total is used.',
  fees_from_received: 'I accept: Fees is set equal to Received for these years.',
  control_total_mismatch: 'I have reviewed the difference and want to continue.',
  unreconciled: 'I have reviewed the difference and want to import anyway.',
};

function money(n: number): string {
  const s = formatInr(Math.abs(n));
  const body = s.startsWith('₹') ? s : `₹${s}`;
  return n < 0 ? `−${body}` : body;
}

export function ImportReconciliationReview({
  reconciliation: rec,
  resolution,
  onChange,
  disabled,
}: {
  reconciliation: Reconciliation;
  resolution: ImportResolution;
  onChange: (next: ImportResolution) => void;
  disabled?: boolean;
}): ReactElement {
  const ack = new Set(resolution.acknowledged ?? []);
  // An acknowledgement is a token bound to this blocker's exact values (see reconcile.makeAckToken):
  // if the file or a choice changes the values, the old token no longer counts and the box clears.
  const toggleAck = (token: string, code: string, on: boolean) => {
    const next = new Set([...ack].filter((t) => !t.startsWith(`${code}:`)));
    if (on) next.add(token);
    onChange({ ...resolution, acknowledged: [...next] });
  };
  const setDup = (cls: DuplicateClass, mode: DuplicateMode) =>
    onChange({ ...resolution, duplicates: { ...(resolution.duplicates ?? {}), [cls]: mode } });

  const unresolved = rec.blockers.filter((b) => !b.resolved);
  const noteCls = 'text-[11px] text-[var(--muted)]';
  const cell = 'px-2 py-1 text-right tabular-nums';
  const radio = 'flex items-start gap-2 text-xs text-[var(--ink)] cursor-pointer';

  const controlsFor = (b: Blocker): ReactElement | null => {
    if (b.kind === 'acknowledge') {
      const token = b.ackToken ?? '';
      return (
        <label className={radio}>
          <input
            type="checkbox"
            className="mt-0.5"
            disabled={disabled || !token}
            checked={b.resolved || ack.has(token)}
            onChange={(e) => toggleAck(token, b.code, e.target.checked)}
            data-testid={`import-ack-${b.code}`}
          />
          <span>{ACK_EXPLAIN[b.code] ?? 'I have reviewed this and want to continue.'}</span>
        </label>
      );
    }
    if (b.code === 'gst_saved_received') {
      return (
        <div className="space-y-1">
          <label className={radio}>
            <input
              type="radio"
              name="gstSavedReceived"
              disabled={disabled}
              checked={resolution.gstSavedReceived === 'keep'}
              onChange={() => onChange({ ...resolution, gstSavedReceived: 'keep' })}
              data-testid="import-saved-received-keep"
            />
            <span>Keep the saved totals (the file’s different figures are not applied)</span>
          </label>
          <label className={radio}>
            <input
              type="radio"
              name="gstSavedReceived"
              disabled={disabled}
              checked={resolution.gstSavedReceived === 'file'}
              onChange={() => onChange({ ...resolution, gstSavedReceived: 'file' })}
              data-testid="import-saved-received-file"
            />
            <span>Replace the saved totals with the file’s figures (shown below as old → new)</span>
          </label>
        </div>
      );
    }
    if (b.code === 'duplicates') {
      const groups = (Object.keys(rec.duplicates.byClass) as DuplicateClass[]).filter(
        (c) => rec.duplicates.byClass[c].groups > 0
      );
      return (
        <div className="space-y-2">
          {groups.map((cls) => {
            const info = rec.duplicates.byClass[cls];
            const current = resolution.duplicates?.[cls] ?? '';
            return (
              <div key={cls} className="space-y-1">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  {CLASS_TEXT[cls].title} — {info.groups} group(s), {info.rows} rows
                </p>
                <p className={noteCls}>{CLASS_TEXT[cls].help}</p>
                <select
                  className={DRAWER_TEXT_INPUT_CLASS}
                  disabled={disabled}
                  value={current}
                  onChange={(e) => setDup(cls, e.target.value as DuplicateMode)}
                  data-testid={`import-dup-${cls}`}
                  aria-label={CLASS_TEXT[cls].title}
                >
                  <option value="">Choose how to treat these rows…</option>
                  {(Object.keys(MODE_TEXT) as DuplicateMode[])
                    .filter((m) => !(rec.domain === 'gst' && m === 'instalments'))
                    .map((m) => (
                      <option key={m} value={m}>
                        {MODE_TEXT[m]}
                        {m === SUGGESTED[cls] ? ' (suggested)' : ''}
                      </option>
                    ))}
                </select>
              </div>
            );
          })}
          {rec.duplicates.samples.length > 0 && (
            <details className="text-xs text-[var(--muted)]">
              <summary className="cursor-pointer">Show examples</summary>
              <ul className="mt-1 space-y-1">
                {rec.duplicates.samples.slice(0, 8).map((s, i) => (
                  <li key={i} className="break-words">
                    {s.parent} · {s.period}: rows{' '}
                    {s.rows
                      .map((r) => `${r.row} (${Object.entries(r.amounts).map(([k, v]) => `${k} ${v == null ? '—' : v}`).join(', ')})`)
                      .join('; ')}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      );
    }
    if (b.code === 'gst_received') {
      return (
        <div className="space-y-1">
          <label className={radio}>
            <input
              type="radio"
              name="gstReceived"
              disabled={disabled}
              checked={resolution.gstReceived === 'sum'}
              onChange={() => onChange({ ...resolution, gstReceived: 'sum' })}
              data-testid="import-gst-received-sum"
            />
            <span>Each row is that month’s receipt — add them up</span>
          </label>
          <label className={radio}>
            <input
              type="radio"
              name="gstReceived"
              disabled={disabled}
              checked={resolution.gstReceived === 'max'}
              onChange={() => onChange({ ...resolution, gstReceived: 'max' })}
              data-testid="import-gst-received-max"
            />
            <span>The company’s total is repeated on every row — use the largest</span>
          </label>
        </div>
      );
    }
    if (b.code === 'invalid_pan') {
      return (
        <div className="space-y-1">
          <label className={radio}>
            <input
              type="radio"
              name="invalidPan"
              disabled={disabled}
              checked={resolution.invalidPan === 'placeholder'}
              onChange={() => onChange({ ...resolution, invalidPan: 'placeholder' })}
              data-testid="import-pan-placeholder"
            />
            <span>Import them under a generated placeholder ID (correct the PAN later)</span>
          </label>
          <label className={radio}>
            <input
              type="radio"
              name="invalidPan"
              disabled={disabled}
              checked={resolution.invalidPan === 'exclude'}
              onChange={() => onChange({ ...resolution, invalidPan: 'exclude' })}
              data-testid="import-pan-exclude"
            />
            <span>Leave these rows out of the import</span>
          </label>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-3" data-testid="import-review">
      <div
        className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
          rec.canCommit
            ? 'border-[var(--success)]/30 bg-[var(--success-15)] text-[var(--ink)]'
            : 'border-[var(--danger-15)] bg-[var(--error-bg)] text-[var(--error-text)]'
        }`}
        role={rec.canCommit ? 'status' : 'alert'}
        data-testid="import-review-status"
      >
        {rec.canCommit ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
        <span>
          {rec.canCommit
            ? rec.clean
              ? 'The file’s totals match what will be imported.'
              : 'All items below are reviewed. Check the totals, then confirm.'
            : `${unresolved.length} item(s) need your decision before anything can be imported.`}
        </span>
      </div>

      <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2">
        <p className="text-xs font-bold text-[var(--ink)]">Totals: file → import</p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-[var(--ink)]" data-testid="import-reconciliation-table">
            <thead>
              <tr className="text-[var(--muted)]">
                <th className="px-2 py-1 text-left font-semibold">Amount</th>
                <th className="px-2 py-1 text-right font-semibold">In the file</th>
                <th className="px-2 py-1 text-right font-semibold">Rows left out</th>
                <th className="px-2 py-1 text-right font-semibold">Rule changes</th>
                <th className="px-2 py-1 text-right font-semibold">To import</th>
                <th className="px-2 py-1 text-right font-semibold">Unexplained</th>
              </tr>
            </thead>
            <tbody>
              {rec.fields.map((f) => (
                <tr key={f.key} data-testid={`import-rec-${f.key}`}>
                  <td className="px-2 py-1 text-left">{f.label}</td>
                  <td className={cell}>{money(f.source)}</td>
                  <td className={cell}>{money(f.rejected)}</td>
                  <td className={cell}>{money(-f.adjusted)}</td>
                  <td className={`${cell} font-semibold`}>{money(f.parsed)}</td>
                  <td className={`${cell} ${f.unexplained !== 0 ? 'text-[var(--error-text)] font-bold' : ''}`}>
                    {money(f.unexplained)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={noteCls}>
          {rec.counts.rowsRead} row(s) read · {rec.counts.rowsImported} imported · {rec.counts.rowsRejected} left out ·{' '}
          {rec.counts.rowsSkippedEmpty} empty/total row(s) skipped · {rec.counts.invalidAmountCells} unreadable amount(s).
          To import = In the file − Rows left out + Rule changes (− = amounts your chosen rule does not carry over, + =
          amounts taken from a Total column).
        </p>
        {rec.controlTotals.length > 0 && (
          <p className={noteCls}>
            The file’s own Total row(s) were compared with the rows above
            {rec.blockers.some((b) => b.code === 'control_total_mismatch') ? ' and do not match.' : ' and match.'}
          </p>
        )}
      </div>

      {rec.gstReceived && (rec.gstReceived.fileTotal > 0 || rec.gstReceived.lines.length > 0) && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2" data-testid="import-gst-received">
          <p className="text-xs font-bold text-[var(--ink)]">Received: what will really be applied</p>
          <p className={noteCls}>
            {rec.gstReceived.counts.new} new company(ies) · {rec.gstReceived.counts.legacy} existing with one saved Received
            total · {rec.gstReceived.counts.payments} existing recording dated payments. The file’s Received figure is{' '}
            {money(rec.gstReceived.fileTotal)}; {money(rec.gstReceived.appliedTotal)} of it will be written
            {rec.gstReceived.notAppliedTotal > 0.004 ? `, ${money(rec.gstReceived.notAppliedTotal)} will not` : ''}. Companies
            that record dated payments are never changed by an import.
          </p>
          <div className="overflow-x-auto max-h-56 overflow-y-auto">
            <table className="w-full text-xs text-[var(--ink)]">
              <thead>
                <tr className="text-[var(--muted)]">
                  <th className="px-2 py-1 text-left font-semibold">Company</th>
                  <th className="px-2 py-1 text-left font-semibold">Recorded as</th>
                  <th className="px-2 py-1 text-right font-semibold">Saved now</th>
                  <th className="px-2 py-1 text-right font-semibold">In the file</th>
                  <th className="px-2 py-1 text-right font-semibold">Will be applied</th>
                  <th className="px-2 py-1 text-left font-semibold">What happens</th>
                </tr>
              </thead>
              <tbody>
                {rec.gstReceived.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1 text-left">{l.company}</td>
                    <td className="px-2 py-1 text-left">
                      {l.kind === 'new' ? 'New company' : l.kind === 'payments' ? 'Dated payments' : 'One saved total'}
                    </td>
                    <td className={cell}>{l.kind === 'new' ? '—' : money(l.saved)}</td>
                    <td className={cell}>{money(l.file)}</td>
                    <td className={cell}>{l.kind === 'payments' ? '—' : money(l.applied)}</td>
                    <td className="px-2 py-1 text-left">
                      {l.action === 'set'
                        ? l.kind === 'new'
                          ? 'Saved as the opening total'
                          : 'Saved total updated'
                        : l.action === 'same'
                          ? 'Same as saved'
                          : l.action === 'keep'
                            ? 'Saved total kept'
                            : l.action === 'ignored'
                              ? 'Not applied (payments are kept)'
                              : 'No change'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rec.gstReceived.truncated && <p className={noteCls}>Only the first {rec.gstReceived.lines.length} companies are listed.</p>}
        </div>
      )}

      {rec.updates && rec.updates.filings > 0 && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2" data-testid="import-updates">
          <p className="text-xs font-bold text-[var(--ink)]">Existing records this import will change</p>
          <p className={noteCls}>
            {rec.updates.filings} existing record(s) are updated; {rec.updates.changed} change an amount
            {rec.updates.decreases > 0 ? `, ${rec.updates.decreases} amount(s) go DOWN` : ''}. A blank cell keeps the saved
            value; a typed value (including 0) replaces it.
          </p>
          {rec.updates.rows.length > 0 && (
            <div className="overflow-x-auto max-h-56 overflow-y-auto">
              <table className="w-full text-xs text-[var(--ink)]">
                <thead>
                  <tr className="text-[var(--muted)]">
                    <th className="px-2 py-1 text-left font-semibold">Record</th>
                    <th className="px-2 py-1 text-left font-semibold">Period</th>
                    <th className="px-2 py-1 text-left font-semibold">Amount</th>
                    <th className="px-2 py-1 text-right font-semibold">Saved now</th>
                    <th className="px-2 py-1 text-right font-semibold">After import</th>
                  </tr>
                </thead>
                <tbody>
                  {rec.updates.rows.map((r, i) => (
                    <tr key={i} className={r.incoming < r.saved ? 'text-[var(--error-text)]' : ''}>
                      <td className="px-2 py-1 text-left">{r.label}</td>
                      <td className="px-2 py-1 text-left">{r.period}</td>
                      <td className="px-2 py-1 text-left">{r.field}</td>
                      <td className={cell}>{money(r.saved)}</td>
                      <td className={`${cell} font-semibold`}>{money(r.incoming)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rec.updates.truncated && <p className={noteCls}>Only the first {rec.updates.rows.length} changes are listed.</p>}
        </div>
      )}

      {rec.warnings.length > 0 && (
        <div className="space-y-2" data-testid="import-warnings">
          {rec.warnings.map((w) => (
            <div key={w.code} className="rounded-xl border border-[var(--line)] bg-white p-3 space-y-1" data-testid={`import-warning-${w.code}`}>
              <p className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-[var(--muted)]" />
                {w.title} ({w.count})
              </p>
              <p className="text-xs text-[var(--ink)] break-words">{w.message}</p>
              {w.rows.length > 0 && (
                <ul className="text-xs text-[var(--ink)] space-y-0.5 max-h-40 overflow-y-auto">
                  {w.rows.map((r, i) => (
                    <li key={i} className="break-words">
                      <span className="font-semibold">{r.label}</span> — {r.detail}
                    </li>
                  ))}
                </ul>
              )}
              {w.truncated && <p className={noteCls}>Only the first {w.rows.length} are listed.</p>}
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-1">
        <p className="text-xs font-bold text-[var(--ink)]">Sheets</p>
        <ul className="space-y-0.5 text-xs text-[var(--ink)]" data-testid="import-sheets">
          {rec.sheets.map((s) => (
            <li key={s.name} className="break-words">
              <span className="font-semibold">{s.name}</span> —{' '}
              {s.role === 'imported'
                ? `imported: ${s.rowsImported} of ${s.rowsRead} row(s)${s.rowsRejected ? `, ${s.rowsRejected} left out` : ''}`
                : `not imported${s.reason ? ` (${s.reason})` : ''}`}
            </li>
          ))}
        </ul>
        {rec.unmappedColumns.length > 0 && (
          <div className="pt-1 text-xs text-[var(--ink)]" data-testid="import-unmapped">
            <p className="font-semibold">Columns not imported (not recognised)</p>
            <ul className="text-[var(--muted)]">
              {rec.unmappedColumns.map((u) => (
                <li key={u.sheet} className="break-words">
                  {u.sheet}: {u.headings.join(', ')}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {rec.blockers.length > 0 && (
        <div className="space-y-2" data-testid="import-blockers">
          {rec.blockers.map((b) => (
            <div
              key={b.code}
              className={`rounded-xl border p-3 space-y-2 ${
                b.resolved ? 'border-[var(--line)] bg-white' : 'border-[var(--danger-15)] bg-[var(--error-bg)]'
              }`}
              data-testid={`import-blocker-${b.code}`}
            >
              <p className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
                {b.resolved ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-[var(--error-text)]" />
                )}
                {b.title}
                {typeof b.amount === 'number' && b.amount > 0 ? ` · ${money(b.amount)}` : ''}
              </p>
              <p className="text-xs text-[var(--ink)] break-words">{b.message}</p>
              {b.details && b.details.length > 0 && (
                <ul className="text-xs text-[var(--ink)] space-y-0.5 max-h-40 overflow-y-auto" data-testid={`import-blocker-details-${b.code}`}>
                  {b.details.map((d, i) => (
                    <li key={i} className="break-words">
                      <span className="font-semibold">{d.label}</span>
                      {d.period ? ` · ${d.period}` : ''}
                      {d.saved != null || d.incoming != null
                        ? `: saved ${d.saved != null ? money(d.saved) : '—'} → file ${d.incoming != null ? money(d.incoming) : '—'}`
                        : ''}
                      {d.note ? ` — ${d.note}` : ''}
                    </li>
                  ))}
                </ul>
              )}
              {b.code === 'unrecognised_period' && rec.domain === 'it' && (
                <label className="block text-xs text-[var(--ink)] space-y-1">
                  <span>Only for rows whose year cell is EMPTY, use this year (optional):</span>
                  <input
                    className={DRAWER_TEXT_INPUT_CLASS}
                    disabled={disabled}
                    placeholder="e.g. AY 2024-25"
                    defaultValue={resolution.assumeYear ?? ''}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== (resolution.assumeYear ?? '')) {
                        const next = { ...resolution };
                        if (v) next.assumeYear = v;
                        else delete next.assumeYear;
                        onChange(next);
                      }
                    }}
                    data-testid="import-assume-year"
                  />
                </label>
              )}
              {controlsFor(b)}
            </div>
          ))}
        </div>
      )}

      {rec.issues.length > 0 && (
        <details className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3" data-testid="import-issues">
          <summary className="text-xs font-bold text-[var(--ink)] cursor-pointer">
            Row-level details ({rec.issues.length}
            {rec.issuesTruncated ? '+' : ''})
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-[var(--ink)] max-h-64 overflow-y-auto">
            {rec.issues.map((i, n) => (
              <li key={n} className="break-words">
                <span className="font-semibold">
                  {i.sheet ? `${i.sheet}` : ''}
                  {i.row ? ` row ${i.row}` : ''}
                  {i.column ? ` · ${i.column}` : ''}
                </span>{' '}
                {i.message}
                {i.raw ? ` (“${i.raw}”)` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Direct import: session → review → commit                             */
/* ------------------------------------------------------------------ */

export type ImportTabInfo = {
  name: string;
  kind: 'mapped' | 'wide' | 'ignored';
  reason?: string;
  selected: boolean;
  dataRowCount: number;
};

export type ImportCommitResult = {
  ledger: LedgerState;
  report: Record<string, number | string | undefined>;
  totals?: {
    parsed: Record<string, number>;
    expected: Record<string, number>;
    committed: Record<string, number>;
  };
};

type ValidateReply = {
  canCommit: boolean;
  mappingFingerprint: string;
  reconciliation: Reconciliation;
  resolution: ImportResolution;
  customChecks?: { blocked?: boolean };
  error?: string;
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const blockers = (data as { blockers?: Blocker[] }).blockers;
    const detail = blockers?.length ? ` ${blockers.map((b) => b.title).join('; ')}.` : '';
    throw new Error(`${(data as { error?: string }).error || 'Request failed.'}${detail}`);
  }
  return data as T;
}

export function ImportReviewPanel({
  domain,
  filename,
  sessionId,
  tabs,
  onImported,
  onClose,
}: {
  domain: 'it' | 'gst';
  filename: string;
  sessionId: string;
  tabs: ImportTabInfo[];
  onImported: (ledger: LedgerState) => void;
  onClose: () => void;
}): ReactElement {
  const [resolution, setResolution] = useState<ImportResolution>({});
  const [validated, setValidated] = useState<ValidateReply | null>(null);
  const [busy, setBusy] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportCommitResult | null>(null);
  // Worksheets: the server picks them automatically. `picked` is only sent once the user changes it.
  const [picked, setPicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(tabs.map((t) => [t.name, t.selected]))
  );
  const [overridden, setOverridden] = useState(false);
  const seq = useRef(0);

  const validate = useCallback(
    async (res: ImportResolution, sheets?: string[]) => {
      const mine = ++seq.current;
      setBusy(true);
      setError(null);
      try {
        const data = await postJson<ValidateReply>(`/api/import/session/${sessionId}/validate`, {
          mode: 'merge',
          onConflict: 'update',
          resolution: res,
          ...(sheets ? { sheets: sheets.map((name) => ({ name })) } : {}),
        });
        if (mine !== seq.current) return;
        setValidated(data);
      } catch (e) {
        if (mine !== seq.current) return;
        setValidated(null);
        setError(e instanceof Error ? e.message : 'Preview failed.');
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    void validate({});
  }, [validate]);

  const pickedNames = () => tabs.filter((t) => picked[t.name]).map((t) => t.name);

  const changeResolution = (next: ImportResolution) => {
    setResolution(next);
    void validate(next, overridden ? pickedNames() : undefined);
  };

  const togglePick = (name: string) => {
    const nextPicked = { ...picked, [name]: !picked[name] };
    setPicked(nextPicked);
    setOverridden(true);
    // A different set of sheets is a different import: earlier acknowledgements no longer apply.
    setResolution({});
    const names = tabs.filter((t) => nextPicked[t.name]).map((t) => t.name);
    if (names.length === 0) {
      seq.current++;
      setValidated(null);
      setBusy(false);
      setError('Choose at least one worksheet to import.');
      return;
    }
    void validate({}, names);
  };

  const commit = async () => {
    if (!validated) return;
    setCommitting(true);
    setError(null);
    try {
      const data = await postJson<ImportCommitResult>(`/api/import/session/${sessionId}/commit`, {
        confirm: true,
        mappingFingerprint: validated.mappingFingerprint,
      });
      setResult(data);
      onImported(data.ledger);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed. Nothing was imported.');
    } finally {
      setCommitting(false);
    }
  };

  const close = () => {
    if (!result) {
      void fetch(`/api/import/session/${sessionId}`, { method: 'DELETE', credentials: 'include' });
    }
    onClose();
  };

  const btn = `inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-sm font-bold rounded-xl cursor-pointer disabled:opacity-60 ${FOCUS_RING}`;
  const primaryBtn = `${btn} text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)]`;
  const ghostBtn = `${btn} border border-[var(--line)] text-[var(--ink)] bg-white hover:bg-[var(--frost-100)]`;

  if (result) {
    const t = result.totals;
    return (
      <div className="space-y-3" data-testid="import-result">
        <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-15)] px-3.5 py-3 text-xs text-[var(--ink)] space-y-1">
          <p className="font-bold text-[var(--success)] flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> Import complete
          </p>
          <p className="text-[var(--muted)] truncate">{filename}</p>
          <ul className="list-disc pl-4 space-y-0.5">
            <li>{domain === 'gst' ? 'Companies' : 'Clients'} created: {result.report.clientsCreated ?? 0}</li>
            <li>{domain === 'gst' ? 'Companies' : 'Clients'} updated: {result.report.clientsUpdated ?? 0}</li>
            <li>Filings added: {result.report.filingsAdded ?? 0}</li>
            <li>Filings updated: {result.report.filingsUpdated ?? 0}</li>
            <li>Filings skipped: {result.report.filingsSkipped ?? 0}</li>
            {Number(result.report.receivedNotApplied) > 0 && (
              <li>Companies whose Received figure was not applied: {result.report.receivedNotApplied}</li>
            )}
            {Number(result.report.monthKeysNormalised) > 0 && (
              <li>Months stored under an older spelling and renamed: {result.report.monthKeysNormalised}</li>
            )}
          </ul>
        </div>
        {t && (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-1" data-testid="import-result-totals">
            <p className="text-xs font-bold text-[var(--ink)]">Verified after saving</p>
            <ul className="text-xs text-[var(--ink)] space-y-0.5">
              {Object.keys(t.committed).map((k) => (
                <li key={k}>
                  {k}: expected {money(t.expected[k] ?? 0)} · saved {money(t.committed[k])}
                  {Math.abs((t.expected[k] ?? 0) - t.committed[k]) < 0.005 ? ' ✓' : ' ✗'}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end">
          <button type="button" className={primaryBtn} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="import-review-panel">
      <div>
        <h3 className="text-sm font-bold text-[var(--ink)]">Review before importing</h3>
        <p className="text-xs text-[var(--muted)] mt-1 break-words">
          {filename} · {tabs.filter((t) => picked[t.name]).length} of {tabs.length} sheet(s) will be imported. Nothing is
          saved until you confirm.
        </p>
      </div>
      <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] p-3 space-y-2" data-testid="import-worksheets">
        <p className="text-xs font-bold text-[var(--ink)]">Worksheets found in the file</p>
        <p className="text-[11px] text-[var(--muted)]">
          Sheets with client data were picked automatically. Every other sheet is listed with the reason it is left out;
          tick one to include it.
        </p>
        <ul className="space-y-1.5">
          {tabs.map((t) => (
            <li key={t.name} className="text-xs" data-testid="import-worksheet">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={Boolean(picked[t.name])}
                  disabled={busy || committing}
                  onChange={() => togglePick(t.name)}
                  data-testid={`import-sheet-${t.name}`}
                />
                <span className="min-w-0 break-words">
                  <span className="font-bold text-[var(--ink)]">{t.name}</span>{' '}
                  <span className="text-[var(--muted)]">
                    · {t.dataRowCount} row{t.dataRowCount === 1 ? '' : 's'}
                    {t.kind === 'wide' ? ' · year columns' : ''}
                  </span>
                  {!t.selected && t.reason ? (
                    <span className={`block ${picked[t.name] ? 'text-[var(--error-text)]' : 'text-[var(--muted)]'}`}>
                      {picked[t.name] ? 'Included at your request. ' : 'Left out: '}
                      {t.reason}
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      {busy && !validated && (
        <p className="text-xs text-[var(--muted)] flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Reading every sheet…
        </p>
      )}
      {validated && (
        <ImportReconciliationReview
          reconciliation={validated.reconciliation}
          resolution={validated.resolution ?? resolution}
          onChange={changeResolution}
          disabled={busy || committing}
        />
      )}
      {validated?.customChecks?.blocked && (
        <p className="text-xs text-[var(--error-text)]">
          Required custom-field values are missing; nothing can be imported until the file is corrected.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-[var(--error-text)] break-words">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 justify-end">
        <button type="button" className={ghostBtn} onClick={close} disabled={committing} data-testid="import-cancel">
          Cancel
        </button>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => void commit()}
          disabled={busy || committing || !validated?.canCommit}
          data-testid="import-confirm"
        >
          {committing ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Confirm and import
        </button>
      </div>
    </div>
  );
}
