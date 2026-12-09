import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Download,
  Pencil,
  Plus,
  Receipt,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ExpenseRecord } from '../types/ledger.ts';
import { formatCurrency, formatPlainNumber } from '../utils/ledgerUtils.ts';
import {
  computeExpenseSummary,
  filterExpenses,
  isValidExpenseDate,
} from '../utils/expenses.ts';
import { downloadExpensesExcel } from '../utils/expensesExcelExport.ts';
import {
  FIELD_LABEL_CLASS,
  MODAL_MONO_INPUT_CLASS,
  MODAL_TEXT_INPUT_CLASS,
} from './shared/formStyles.ts';
import { fadeUp, springSoft, staggerContainer } from '../motion/presets.ts';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';

export type ExpenseSavePayload = {
  id?: string;
  particulars: string;
  date: string;
  amount: number;
  reason: string;
};

interface ExpensesViewProps {
  records: ExpenseRecord[];
  addRequestKey?: number;
  onSave: (payload: ExpenseSavePayload) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

type FormState = {
  particulars: string;
  date: string;
  amount: string;
  reason: string;
};

const emptyForm = (): FormState => ({
  particulars: '',
  date: new Date().toISOString().slice(0, 10),
  amount: '',
  reason: '',
});

function formFromRecord(row: ExpenseRecord): FormState {
  return {
    particulars: row.particulars || '',
    date: row.date || '',
    amount: row.amount ? String(row.amount) : '',
    reason: row.reason || '',
  };
}

function formatDisplayDate(iso: string): string {
  if (!isValidExpenseDate(iso)) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

export function ExpensesView({
  records,
  addRequestKey = 0,
  onSave,
  onDelete,
}: ExpensesViewProps) {
  const isCompact = useIsCompactLayout();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);

  // Summaries always use the full saved set — never search/list filters.
  const summary = useMemo(() => computeExpenseSummary(records), [records]);
  const visibleRecords = useMemo(
    () => filterExpenses(records, { query }),
    [records, query]
  );

  useEffect(() => {
    if (!addRequestKey) return;
    setEditingId(null);
    setForm(emptyForm());
    setError(null);
    setSuccess(null);
    setFormOpen(true);
  }, [addRequestKey]);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setError(null);
    setSuccess(null);
    setFormOpen(true);
  };

  const openEdit = (row: ExpenseRecord) => {
    setEditingId(row.id);
    setForm(formFromRecord(row));
    setError(null);
    setSuccess(null);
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
    if (saving) return;
    setError(null);
    setSuccess(null);

    const particulars = form.particulars.trim().replace(/\s+/g, ' ');
    if (!particulars) {
      setError('Particulars is required.');
      return;
    }
    if (particulars.length > 200) {
      setError('Particulars must be 200 characters or less.');
      return;
    }
    const date = form.date.trim();
    if (!isValidExpenseDate(date)) {
      setError('Enter a valid date.');
      return;
    }
    const reason = form.reason.trim();
    if (!reason) {
      setError('Reason is required.');
      return;
    }
    if (reason.length > 2000) {
      setError('Reason must be 2000 characters or less.');
      return;
    }
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Amount must be a positive number.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        id: editingId || undefined,
        particulars,
        date,
        amount: Math.round(amount * 100) / 100,
        reason,
      });
      setFormOpen(false);
      setEditingId(null);
      setForm(emptyForm());
      setSuccess(editingId ? 'Expense updated.' : 'Expense saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this expense? This cannot be undone.')) return;
    setDeletingId(id);
    setError(null);
    try {
      await onDelete(id);
      if (editingId === id) closeForm();
      setSuccess('Expense deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete expense.');
    } finally {
      setDeletingId(null);
    }
  };

  const exportVisible = async () => {
    if (exporting || visibleRecords.length === 0) return;
    setExporting(true);
    setError(null);
    try {
      await downloadExpensesExcel(visibleRecords);
      setSuccess('Expenses Excel downloaded.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to export Expenses Excel.'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3 font-[family-name:var(--font-display)] w-full max-w-[1680px]">
      <motion.header
        className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3"
        variants={staggerContainer}
        initial="hidden"
        animate="show"
      >
        <motion.div className="min-w-0" variants={fadeUp} custom={0}>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[var(--ink)]">
            Expenses
          </h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Particulars · Date · Amount · Reason
          </p>
        </motion.div>
        <motion.button
          type="button"
          onClick={openCreate}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.97 }}
          transition={springSoft}
          variants={fadeUp}
          custom={1}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Expense
        </motion.button>
      </motion.header>

      {/* GST All Data–style compact totals — always over all saved expenses */}
      <motion.div
        aria-label="Expense summary"
        className="grid grid-cols-3 gap-2 w-full"
        variants={staggerContainer}
        initial="hidden"
        animate="show"
      >
        <motion.div
          variants={fadeUp}
          custom={0}
          className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-sm min-w-0"
        >
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
            Total Expenses
          </p>
          <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-[var(--ink)] truncate">
            {formatCurrency(summary.total)}
          </p>
        </motion.div>
        <motion.div
          variants={fadeUp}
          custom={1}
          className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-sm min-w-0"
        >
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
            This Month
          </p>
          <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-[var(--ink)] truncate">
            {formatCurrency(summary.currentMonth)}
          </p>
        </motion.div>
        <motion.div
          variants={fadeUp}
          custom={2}
          className="rounded-xl border border-[var(--blue-500)]/30 bg-[var(--card)] px-3 py-2 shadow-sm min-w-0"
        >
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--blue-500)]">
            Total Entries
          </p>
          <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-[var(--blue-500)] truncate">
            {formatPlainNumber(summary.count)}
          </p>
        </motion.div>
      </motion.div>

      {(success || error) && !formOpen ? (
        <div className="min-h-[1rem]">
          {success ? (
            <p
              className="text-xs font-medium text-[var(--teal-700,#0F766E)]"
              role="status"
            >
              {success}
            </p>
          ) : null}
          {error ? (
            <p
              className="text-xs font-medium text-[var(--danger-text)]"
              role="alert"
            >
              {error}
            </p>
          ) : null}
        </div>
      ) : null}

      {formOpen && (
        <motion.form
          onSubmit={(e) => void handleSubmit(e)}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl bg-[var(--card)] border border-white shadow-card p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--ink)]">
              {editingId ? 'Edit Expense' : 'Add Expense'}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className={FIELD_LABEL_CLASS} htmlFor="exp-particulars">
                Particulars
              </label>
              <input
                id="exp-particulars"
                type="text"
                value={form.particulars}
                onChange={(e) =>
                  setForm((f) => ({ ...f, particulars: e.target.value }))
                }
                className={MODAL_TEXT_INPUT_CLASS}
                placeholder="e.g. Office rent, Stationery"
                maxLength={200}
                required
                autoComplete="off"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="exp-date">
                Date
              </label>
              <input
                id="exp-date"
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                className={MODAL_TEXT_INPUT_CLASS}
                required
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="exp-amount">
                Amount (₹)
              </label>
              <input
                id="exp-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={form.amount}
                onChange={(e) =>
                  setForm((f) => ({ ...f, amount: e.target.value }))
                }
                className={MODAL_MONO_INPUT_CLASS}
                placeholder="0.00"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label className={FIELD_LABEL_CLASS} htmlFor="exp-reason">
                Reason
              </label>
              <textarea
                id="exp-reason"
                value={form.reason}
                onChange={(e) =>
                  setForm((f) => ({ ...f, reason: e.target.value }))
                }
                className={`${MODAL_TEXT_INPUT_CLASS} min-h-[88px] resize-y`}
                placeholder="Why was this expense incurred?"
                maxLength={2000}
                required
              />
            </div>
          </div>

          {error && (
            <p
              className="text-xs font-medium text-[var(--danger-text)]"
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap gap-2 justify-end">
            <button
              type="button"
              onClick={closeForm}
              disabled={saving}
              className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] cursor-pointer disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving…' : editingId ? 'Update Expense' : 'Save Expense'}
            </button>
          </div>
        </motion.form>
      )}

      <div className="bg-[var(--card)] rounded-2xl border border-white shadow-card overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--frost-100)] space-y-2.5 shrink-0">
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
                placeholder="Search particulars or reason…"
                aria-label="Search expenses"
                className={`${MODAL_TEXT_INPUT_CLASS} !pl-9`}
              />
            </div>
            <button
              type="button"
              onClick={() => void exportVisible()}
              disabled={visibleRecords.length === 0 || exporting}
              className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-xl border border-[var(--line)] bg-[var(--card)] text-xs font-semibold text-[var(--ink)] hover:bg-[var(--frost-100)] cursor-pointer disabled:opacity-50"
              title="Download the rows shown as Excel (.xlsx)"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Exporting…' : 'Export Excel'}
            </button>
          </div>
          <p className="text-[11px] text-[var(--muted)]">
            Showing {visibleRecords.length} of {records.length} expenses
            {query.trim() ? ' (search applied)' : ''}.
          </p>
        </div>

        {visibleRecords.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <Receipt className="w-8 h-8 text-[var(--muted)]" aria-hidden="true" />
            <p className="text-sm font-semibold text-[var(--ink)]">
              No expenses yet
            </p>
            <p className="text-xs text-[var(--muted)] max-w-sm">
              {records.length === 0
                ? 'Add your first expense to start tracking business costs.'
                : 'No expenses match the current search.'}
            </p>
            {records.length === 0 ? (
              <button
                type="button"
                onClick={openCreate}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Expense
              </button>
            ) : null}
          </div>
        ) : isCompact ? (
          <ul className="divide-y divide-[var(--line)] m-0 p-0 list-none">
            {visibleRecords.map((row) => (
              <li key={row.id} className="px-4 py-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--ink)] truncate">
                      {row.particulars}
                    </p>
                    <p className="text-[11px] text-[var(--muted)] mt-0.5 font-mono">
                      {formatDisplayDate(row.date)}
                    </p>
                  </div>
                  <p className="text-sm font-bold tabular-nums font-mono text-[var(--ink)] shrink-0">
                    {formatCurrency(row.amount)}
                  </p>
                </div>
                <p className="text-xs text-[var(--muted)] whitespace-pre-wrap break-words">
                  {row.reason}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(row)}
                    className="inline-flex min-h-9 items-center gap-1 px-2.5 rounded-lg text-xs font-semibold text-[var(--ink)] hover:bg-[var(--frost-100)] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(row.id)}
                    disabled={deletingId === row.id}
                    className="inline-flex min-h-9 items-center gap-1 px-2.5 rounded-lg text-xs font-semibold text-[var(--danger-text)] hover:bg-[var(--frost-100)] cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {deletingId === row.id ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <LedgerScrollArea>
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="bg-[var(--navy-900)] text-white text-[11px]">
                  <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                    Particulars
                  </th>
                  <th className="px-2.5 py-3 font-medium whitespace-nowrap w-[7.5rem]">
                    Date
                  </th>
                  <th className="px-2.5 py-3 font-medium text-right whitespace-nowrap w-[8rem]">
                    Amount (₹)
                  </th>
                  <th className="px-2.5 py-3 font-medium">Reason</th>
                  <th className="px-2.5 py-3 font-medium text-right whitespace-nowrap w-[7rem]">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRecords.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-[var(--line)] last:border-b-0 hover:bg-[var(--frost-50,#F8FAFC)]"
                  >
                    <td className="px-2.5 py-2.5 text-sm font-medium text-[var(--ink)] align-top">
                      {row.particulars}
                    </td>
                    <td className="px-2.5 py-2.5 text-sm font-mono tabular-nums text-[var(--ink)] align-top whitespace-nowrap">
                      {formatDisplayDate(row.date)}
                    </td>
                    <td className="px-2.5 py-2.5 text-sm font-semibold font-mono tabular-nums text-[var(--ink)] align-top text-right whitespace-nowrap">
                      {formatCurrency(row.amount)}
                    </td>
                    <td className="px-2.5 py-2.5 text-sm text-[var(--muted)] align-top whitespace-pre-wrap break-words max-w-[28rem]">
                      {row.reason}
                    </td>
                    <td className="px-2.5 py-2.5 align-top text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--ink)] hover:bg-[var(--frost-100)] cursor-pointer"
                        aria-label={`Edit ${row.particulars}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(row.id)}
                        disabled={deletingId === row.id}
                        className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-[var(--danger-text)] hover:bg-[var(--frost-100)] cursor-pointer disabled:opacity-60"
                        aria-label={`Delete ${row.particulars}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </LedgerScrollArea>
        )}
      </div>
    </div>
  );
}
