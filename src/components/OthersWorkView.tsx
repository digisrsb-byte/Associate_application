import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import type { OthersWorkParticular, OthersWorkRecord } from '../types/ledger.ts';
import { formatCurrency } from '../utils/ledgerUtils.ts';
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
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Enter a valid email address.');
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

          {error && (
            <p className="text-xs font-medium text-[var(--danger)]">{error}</p>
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
                <th className="px-3 py-2.5 font-bold text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {records.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-10 text-center text-sm text-[var(--muted)]"
                  >
                    No Tax Audit / other jobs yet. Click Add job — enter
                    particular, phone, paid and pending.
                  </td>
                </tr>
              ) : (
                records.map((row) => (
                  <tr
                    key={row.id}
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
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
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
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--danger)] hover:bg-[var(--danger-15)] cursor-pointer disabled:opacity-50"
                          aria-label="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </LedgerScrollArea>
      </div>
    </div>
  );
}
