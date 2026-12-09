import { Fragment, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, Download, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { OthersWorkParticular, OthersWorkRecord } from '../types/ledger.ts';
import { downloadTextFile, formatCurrency } from '../utils/ledgerUtils.ts';
import { exportOthersWorkCsv } from '../utils/csvExport.ts';
import { isPlausibleEmailAddress } from '../utils/fieldValidation.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';
import {
  CustomFieldsFormSection,
  useCustomFieldsForm,
} from './customFields/CustomFieldsFormSection.tsx';
import { CustomFieldsDetails } from './customFields/CustomFieldsDetails.tsx';
import { CustomTableToolbar } from './customFields/CustomTableToolbar.tsx';
import { useCustomColumnPrefs } from './customFields/useCustomColumnPrefs.ts';
import {
  customValuesMatchSearch,
  formatCustomValue,
  hasActiveCustomFilters,
  isNumericType,
  matchesCustomFilters,
  resolveTableColumns,
  type CustomFilters,
} from '../customFields/clientHelpers.ts';
import {
  FIELD_LABEL_CLASS,
  MODAL_MONO_INPUT_CLASS,
  MODAL_TEXT_INPUT_CLASS,
} from './shared/formStyles.ts';
import { fadeUp, springSoft, staggerContainer } from '../motion/presets.ts';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';

export type OthersWorkSavePayload = {
  id?: string;
  particular: OthersWorkParticular;
  phone: string;
  email: string;
  date: string;
  time: string;
  paymentPaid: number;
  pending: number;
  /** Changed custom-field values (definitionId → raw value; null clears). Saved after the entry. */
  customValues?: Record<string, unknown>;
};

interface OthersWorkViewProps {
  records: OthersWorkRecord[];
  /** Increment from parent (sidebar/header Add) to open the create form. */
  addRequestKey?: number;
  onSave: (payload: OthersWorkSavePayload) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

type FormState = {
  particular: OthersWorkParticular;
  phone: string;
  email: string;
  date: string;
  time: string;
  paymentPaid: string;
  pending: string;
};

const emptyForm = (): FormState => ({
  particular: '',
  phone: '',
  email: '',
  date: new Date().toISOString().slice(0, 10),
  time: new Date().toTimeString().slice(0, 5),
  paymentPaid: '',
  pending: '',
});

function formFromRecord(row: OthersWorkRecord): FormState {
  return {
    particular: row.particular,
    phone: row.phone || '',
    email: row.email || '',
    date: row.date || '',
    time: row.time || '',
    paymentPaid: row.paymentPaid ? String(row.paymentPaid) : '',
    pending: row.pending ? String(row.pending) : '',
  };
}

export function OthersWorkView({
  records,
  addRequestKey = 0,
  onSave,
  onDelete,
}: OthersWorkViewProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Custom fields: informational only; never part of paid / pending totals.
  const customFields = useCustomFields();
  const cfForm = useCustomFieldsForm(
    'others_work',
    `${formOpen ? 'open' : 'closed'}|${editingId ?? 'new'}`,
    editingId ? customFields.valuesFor('others_work', editingId) : undefined
  );
  const customDefs = useMemo(
    () => (customFields.available ? customFields.activeFor('others_work') : []),
    [customFields]
  );
  const columnPrefs = useCustomColumnPrefs('others_work');
  const customColumns = useMemo(
    () => resolveTableColumns(customDefs, columnPrefs.prefs),
    [customDefs, columnPrefs.prefs]
  );
  const [query, setQuery] = useState('');
  const [customFilters, setCustomFilters] = useState<CustomFilters>({});
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const visibleRecords = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtersOn = hasActiveCustomFilters(customFilters);
    if (!q && !filtersOn) return records;
    return records.filter((row) => {
      const values = customFields.valuesFor('others_work', row.id);
      if (filtersOn && !matchesCustomFilters(customDefs, values, customFilters)) return false;
      if (!q) return true;
      const hay = [row.particular, row.phone, row.email, row.date, row.time]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q) || customValuesMatchSearch(customDefs, values, q);
    });
  }, [records, query, customFilters, customDefs, customFields]);

  const exportVisible = () => {
    downloadTextFile(
      'others-work.csv',
      exportOthersWorkCsv(visibleRecords, customFields.available ? customFields : undefined)
    );
  };

  useEffect(() => {
    if (!addRequestKey) return;
    setEditingId(null);
    setForm(emptyForm());
    setError(null);
    setFormOpen(true);
  }, [addRequestKey]);

  const totals = useMemo(() => {
    let paid = 0;
    let pending = 0;
    for (const row of records) {
      paid += Math.max(0, Number(row.paymentPaid) || 0);
      pending += Math.max(0, Number(row.pending) || 0);
    }
    return { paid, pending, count: records.length };
  }, [records]);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setError(null);
    setFormOpen(true);
  };

  const openEdit = (row: OthersWorkRecord) => {
    setEditingId(row.id);
    setForm(formFromRecord(row));
    setError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    setEditingId(null);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const particular = form.particular.trim();
    if (!particular) {
      setError('Enter a particular.');
      return;
    }
    if (particular.length > 120) {
      setError('Particular must be 120 characters or less.');
      return;
    }
    const email = form.email.trim().toLowerCase();
    if (email && !isPlausibleEmailAddress(email)) {
      setError('Enter a valid email address.');
      return;
    }
    const custom = cfForm.validate();
    if (!custom) {
      setError('Please correct the highlighted custom fields.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        id: editingId || undefined,
        particular,
        phone: form.phone.trim(),
        email,
        date: form.date.trim(),
        time: form.time.trim(),
        paymentPaid: Math.max(0, Number(form.paymentPaid) || 0),
        pending: Math.max(0, Number(form.pending) || 0),
        ...(Object.keys(custom.values).length > 0 ? { customValues: custom.values } : {}),
      });
      setFormOpen(false);
      setEditingId(null);
      setForm(emptyForm());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this Tax Audit / job entry?')) return;
    setDeletingId(id);
    try {
      await onDelete(id);
      if (editingId === id) closeForm();
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4 font-[family-name:var(--font-display)]">
      <motion.header
        className="flex flex-wrap gap-3 justify-between items-end"
        variants={staggerContainer}
        initial="hidden"
        animate="show"
      >
        <motion.div variants={fadeUp} custom={0}>
          <h1 className="text-[clamp(22px,2.4vw,28px)] font-bold tracking-[-0.02em] leading-[1.15] text-[var(--ink)]">
            Tax Audit / Others
          </h1>
          <p className="text-[var(--muted)] mt-1 text-xs sm:text-sm">
            Jobs outside IT yearly Filling and GST monthly filing — Tax Audit,
            DSC, notices, and misc. {totals.count}{' '}
            {totals.count === 1 ? 'entry' : 'entries'} · paid{' '}
            {formatCurrency(totals.paid)} · pending{' '}
            {formatCurrency(totals.pending)}
          </p>
        </motion.div>
        <motion.button
          type="button"
          onClick={openCreate}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.97 }}
          transition={springSoft}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold bg-[var(--acc)] text-white border border-[var(--acc)] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add job
        </motion.button>
      </motion.header>

      {formOpen && (
        <motion.form
          onSubmit={(e) => void handleSubmit(e)}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-[var(--radius-card)] bg-[var(--card)] border border-[var(--line)] shadow-card p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--ink)]">
              {editingId ? 'Edit entry' : 'Add entry'}
            </h2>
            <button
              type="button"
              onClick={closeForm}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--frost-100)] cursor-pointer"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-particular">
                Particular
              </label>
              <input
                id="ow-particular"
                type="text"
                value={form.particular}
                onChange={(e) =>
                  setForm((f) => ({ ...f, particular: e.target.value }))
                }
                className={MODAL_TEXT_INPUT_CLASS}
                placeholder="e.g. Tax Audit, DSC, Notice reply"
                maxLength={120}
                required
                autoComplete="off"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-phone">
                Phone no
              </label>
              <input
                id="ow-phone"
                type="tel"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                className={MODAL_MONO_INPUT_CLASS}
                placeholder="Phone number"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-email">
                Email
              </label>
              <input
                id="ow-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className={MODAL_TEXT_INPUT_CLASS}
                placeholder="name@example.com"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-date">
                Date
              </label>
              <input
                id="ow-date"
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                className={MODAL_TEXT_INPUT_CLASS}
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-time">
                Time
              </label>
              <input
                id="ow-time"
                type="time"
                value={form.time}
                onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))}
                className={MODAL_TEXT_INPUT_CLASS}
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-paid">
                Payment paid
              </label>
              <input
                id="ow-paid"
                type="number"
                min="0"
                step="1"
                value={form.paymentPaid}
                onChange={(e) =>
                  setForm((f) => ({ ...f, paymentPaid: e.target.value }))
                }
                className={MODAL_MONO_INPUT_CLASS}
                placeholder="0"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="ow-pending">
                Pending
              </label>
              <input
                id="ow-pending"
                type="number"
                min="0"
                step="1"
                value={form.pending}
                onChange={(e) =>
                  setForm((f) => ({ ...f, pending: e.target.value }))
                }
                className={MODAL_MONO_INPUT_CLASS}
                placeholder="0"
              />
            </div>
          </div>

          <CustomFieldsFormSection
            controller={cfForm}
            idPrefix="ow-cf"
            title="Custom fields"
            disabled={saving}
          />

          {error && (
            <p className="text-xs font-medium text-[var(--danger-text)]">{error}</p>
          )}

          <div className="flex flex-wrap gap-2 justify-end">
            <button
              type="button"
              onClick={closeForm}
              disabled={saving}
              className="px-4 py-2 rounded-full text-xs font-semibold border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] cursor-pointer disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-full text-xs font-bold bg-[var(--acc)] text-white cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving…' : editingId ? 'Update' : 'Add entry'}
            </button>
          </div>
        </motion.form>
      )}

      <div className="rounded-[var(--radius-card)] bg-[var(--card)] border border-[var(--line)] shadow-card overflow-hidden">
        <div className="px-3 py-3 border-b border-[var(--line)] bg-[var(--frost-100)] space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search
                className="w-4 h-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search particular, phone, email, custom fields…"
                aria-label="Search Tax Audit / Others"
                className={`${MODAL_TEXT_INPUT_CLASS} !pl-9`}
              />
            </div>
            <button
              type="button"
              onClick={exportVisible}
              disabled={visibleRecords.length === 0}
              className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-full border border-[var(--line)] bg-[var(--card)] text-xs font-semibold text-[var(--ink)] hover:bg-[var(--frost-100)] cursor-pointer disabled:opacity-50"
              title="Download the rows shown as CSV"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export CSV
            </button>
          </div>
          <CustomTableToolbar
            defs={customDefs}
            prefs={columnPrefs.prefs}
            onPrefsChange={columnPrefs.setPrefs}
            onPrefsReset={columnPrefs.reset}
            filters={customFilters}
            onFiltersChange={setCustomFilters}
          />
          {visibleRecords.length !== records.length ? (
            <p className="text-[11px] text-[var(--muted)]">
              Showing {visibleRecords.length} of {records.length} entries.
            </p>
          ) : null}
        </div>
        <LedgerScrollArea axis="x">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="bg-[var(--frost-100)] text-[var(--muted)] text-[11px] uppercase tracking-wide">
                <th className="px-3 py-2.5 font-bold">Particular</th>
                <th className="px-3 py-2.5 font-bold">Phone no</th>
                <th className="px-3 py-2.5 font-bold">Email</th>
                <th className="px-3 py-2.5 font-bold">Date</th>
                <th className="px-3 py-2.5 font-bold">Time</th>
                <th className="px-3 py-2.5 font-bold text-right">Payment paid</th>
                <th className="px-3 py-2.5 font-bold text-right">Pending</th>
                {customColumns.map((d) => (
                  <th
                    key={d.id}
                    className={`px-3 py-2.5 font-bold ${isNumericType(d.fieldType) ? 'text-right' : ''}`}
                  >
                    {d.label}
                  </th>
                ))}
                <th className="px-3 py-2.5 font-bold text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.length === 0 ? (
                <tr>
                  <td
                    colSpan={8 + customColumns.length}
                    className="px-4 py-10 text-center text-sm text-[var(--muted)]"
                  >
                    {records.length === 0
                      ? 'No Tax Audit / other jobs yet. Click Add job — enter particular, phone, paid and pending.'
                      : 'No entries match the search or custom filters.'}
                  </td>
                </tr>
              ) : (
                visibleRecords.map((row) => (
                  <Fragment key={row.id}>
                  <tr
                    className="border-t border-[var(--line)] hover:bg-[var(--frost-100)]/60"
                  >
                    <td className="px-3 py-2.5 font-semibold text-[var(--ink)]">
                      {row.particular}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      {row.phone || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-xs">{row.email || '—'}</td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      {row.date || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      {row.time || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--success)]">
                      {formatCurrency(row.paymentPaid)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--warning)]">
                      {formatCurrency(row.pending)}
                    </td>
                    {customColumns.map((d) => {
                      const v = customFields.valuesFor('others_work', row.id)?.[d.id];
                      const text = v === undefined ? '' : formatCustomValue(d, v);
                      return (
                        <td
                          key={d.id}
                          className={`px-3 py-2.5 text-xs ${isNumericType(d.fieldType) ? 'text-right tabular-nums' : ''}`}
                          title={text || undefined}
                        >
                          <span className="block max-w-[220px] truncate">{text || '—'}</span>
                        </td>
                      );
                    })}
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setDetailsId((id) => (id === row.id ? null : row.id))}
                          aria-expanded={detailsId === row.id}
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--frost-100)] cursor-pointer"
                          aria-label={detailsId === row.id ? 'Hide details' : 'Show details'}
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${detailsId === row.id ? 'rotate-180' : ''}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--acc)] hover:bg-[var(--frost-100)] cursor-pointer"
                          aria-label="Edit entry"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(row.id)}
                          disabled={deletingId === row.id}
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--danger-text)] hover:bg-[var(--danger-15)] cursor-pointer disabled:opacity-50"
                          aria-label="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {detailsId === row.id ? (
                    <tr className="bg-[var(--frost-100)]/50">
                      <td colSpan={8 + customColumns.length} className="px-4 py-3">
                        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 text-xs mb-3">
                          {(
                            [
                              ['Particular', row.particular],
                              ['Phone no', row.phone],
                              ['Email', row.email],
                              ['Date', row.date],
                              ['Time', row.time],
                            ] as const
                          ).map(([label, value]) => (
                            <div key={label} className="min-w-0">
                              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                                {label}
                              </dt>
                              <dd className="text-[var(--ink)] break-words">{value || '—'}</dd>
                            </div>
                          ))}
                        </dl>
                        <CustomFieldsDetails
                          entityType="others_work"
                          parentKey={row.id}
                          showArchived
                        />
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </LedgerScrollArea>
      </div>
    </div>
  );
}
