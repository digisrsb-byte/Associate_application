import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { ClientRecord, FilingRecord } from '../types/ledger.ts';
import { PAYMENT_TYPES } from '../types/ledger.ts';
import {
  computeBalance,
  formatPlainNumber,
  latestFilingCompanyName,
} from '../utils/ledgerUtils.ts';
import { FIELD_LIMITS } from '../utils/fieldValidation.ts';
import { LimeSelect } from './LimeSelect.tsx';
import { ConfirmDangerButton } from './mobile/ConfirmDangerButton.tsx';
import type { ItQuickEditFocus } from '../types/itUi.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';
import {
  CustomFieldsFormSection,
  useCustomFieldsForm,
} from './customFields/CustomFieldsFormSection.tsx';
import { CustomFieldsDetails } from './customFields/CustomFieldsDetails.tsx';

interface FilingQuickModalProps {
  target: {
    client: ClientRecord;
    year: string;
    existing?: FilingRecord;
    focus?: ItQuickEditFocus;
  } | null;
  onClose: () => void;
  onSave: (
    clientId: string,
    filing: FilingRecord,
    customValues?: Record<string, unknown>
  ) => Promise<void>;
  onDelete: (clientId: string, year: string) => Promise<void>;
}

const fieldClass =
  'w-full min-h-11 px-3 py-2.5 text-sm sm:text-xs sm:min-h-0 sm:py-2 font-mono border border-[var(--line)] rounded-xl focus:outline-none focus:border-[var(--blue-500)]';

const sectionTitle =
  'text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wide';

export function FilingQuickModal({
  target,
  onClose,
  onSave,
  onDelete,
}: FilingQuickModalProps) {
  const uid = useId();
  const customFields = useCustomFields();
  // Filing-level custom fields belong to THIS assessment year only.
  const cfForm = useCustomFieldsForm(
    'it_filing',
    target ? `${target.client.id}|${target.year}` : '',
    target ? customFields.valuesFor('it_filing', target.client.id, target.year) : undefined
  );
  const feesInputRef = useRef<HTMLInputElement>(null);
  const receivedInputRef = useRef<HTMLInputElement>(null);
  const [filingDate, setFilingDate] = useState('');
  const [mobile, setMobile] = useState('');
  const [fees, setFees] = useState('');
  const [received, setReceived] = useState('');
  const [paymentType, setPaymentType] = useState('GPay');
  const [paymentReceiveDate, setPaymentReceiveDate] = useState('');
  const [reference, setReference] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setError(null);
    const f = target.existing;
    // Saved company name stays visible when reopening; a new year starts from
    // the client's latest saved company name.
    const initialCompany =
      f?.companyName || latestFilingCompanyName(target.client, target.year);
    setShowMore(Boolean(initialCompany));
    setCompanyName(initialCompany);
    if (f) {
      setFilingDate(f.filingDate || '');
      setMobile(f.mobile || target.client.phone || '');
      setFees(String(f.fees ?? 0));
      setReceived(String(f.received ?? 0));
      setPaymentType(f.paymentType || 'GPay');
      setPaymentReceiveDate(f.paymentReceiveDate || '');
      setReference(f.reference || target.client.referenceNumber || '');
    } else {
      setFilingDate('');
      setMobile(target.client.phone || '');
      setFees('');
      setReceived('');
      setPaymentType('GPay');
      setPaymentReceiveDate('');
      setReference(target.client.referenceNumber || '');
    }
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const focusPayment = target.focus === 'payment';
    const id = window.setTimeout(() => {
      const el = focusPayment ? receivedInputRef.current : feesInputRef.current;
      el?.focus({ preventScroll: false });
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(id);
  }, [target]);

  if (!target) return null;

  const numFees = Math.max(0, Number(fees) || 0);
  const numReceived = Math.max(0, Number(received) || 0);
  const balance = computeBalance(numFees, numReceived);
  const pct =
    numFees > 0 ? `${Math.round((numReceived / numFees) * 100)}%` : '—';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const customPayload = cfForm.validate();
    if (!customPayload) {
      setError('Please correct the highlighted custom fields.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(
        target.client.id,
        {
          assessmentYear: target.year,
          filingDate: filingDate.trim(),
          fees: numFees,
          received: numReceived,
          balance,
          paymentType: paymentType.trim(),
          paymentReceiveDate: paymentReceiveDate.trim(),
          mobile: mobile.trim() || undefined,
          reference: reference.trim() || undefined,
          companyName: companyName.trim() || undefined,
        },
        customPayload.values
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    try {
      await onDelete(target.client.id, target.year);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--navy-900)]/50 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-filing-title"
    >
      <div className="bg-[var(--card)] border border-[var(--line)] sm:rounded-2xl rounded-t-2xl w-full max-w-lg shadow-xl overflow-hidden flex flex-col max-h-[min(92dvh,100%)] sm:max-h-[90vh] pb-[env(safe-area-inset-bottom,0px)]">
        <div className="px-5 py-4 bg-[var(--navy-900)] text-white flex items-center justify-between shrink-0">
          <div className="min-w-0 pr-2">
            <h2
              id="quick-filing-title"
              className="font-display text-base font-semibold truncate"
            >
              Filling · {target.year}
            </h2>
            <p className="text-xs text-[var(--sidebar-text)] mt-0.5 truncate">
              {target.client.name} · PAN {target.client.pan}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 items-center justify-center text-white/75 hover:text-white rounded-lg cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-4 overflow-y-auto flex-1 overscroll-contain">
            {error && (
              <div className="px-3 py-2 text-xs text-[var(--error-text)] bg-[var(--danger-15)] border border-[var(--error-text)]/25 rounded-lg">
                {error}
              </div>
            )}

            <section
              className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-3 py-2.5 space-y-1"
              aria-label="Constant client fields"
            >
              <p className={sectionTitle}>Constant client</p>
              <p className="text-xs text-[var(--ink)]">
                Name: <span className="font-semibold">{target.client.name}</span>
              </p>
              <p className="text-xs font-mono text-[var(--ink)]">
                PAN: {target.client.pan}
              </p>
              <p className="text-xs font-mono text-[var(--muted)]">
                Mobile (primary): {target.client.phone || '—'}
              </p>
              <p className="text-xs font-mono text-[var(--muted)]">
                Other Mobile(s): {target.client.otherMobiles || '—'}
              </p>
              <p className="text-xs font-mono text-[var(--ink)]">
                Assessment Year: {target.year}
              </p>
              <CustomFieldsDetails
                entityType="it_client"
                parentKey={target.client.id}
                title="Client custom fields"
              />
            </section>

            <section className="space-y-3" aria-labelledby={`${uid}-year-heading`}>
              <h3 id={`${uid}-year-heading`} className={sectionTitle}>
                Yearly filling
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor={`${uid}-fees`}
                    className="block text-xs font-medium text-[var(--ink)] mb-1"
                  >
                    Amount (₹)
                  </label>
                  <input
                    id={`${uid}-fees`}
                    ref={feesInputRef}
                    type="number"
                    min={0}
                    value={fees}
                    onChange={(e) => setFees(e.target.value)}
                    placeholder="10000"
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${uid}-received`}
                    className="block text-xs font-medium text-[var(--ink)] mb-1"
                  >
                    Receive (₹)
                  </label>
                  <input
                    id={`${uid}-received`}
                    ref={receivedInputRef}
                    type="number"
                    min={0}
                    value={received}
                    onChange={(e) => setReceived(e.target.value)}
                    placeholder="9000"
                    className={fieldClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <p className="block text-xs font-medium text-[var(--ink)] mb-1">
                    Outstanding (₹)
                  </p>
                  <div
                    className={`min-h-11 sm:min-h-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs font-mono font-semibold rounded-xl border tabular-nums flex items-center ${
                      balance > 0
                        ? 'bg-[var(--frost-100)] border-[var(--line)] text-[var(--blue-500)]'
                        : 'bg-[var(--success-15)] border-[var(--success)] text-[var(--success)]'
                    }`}
                    aria-live="polite"
                  >
                    ₹{formatPlainNumber(balance)}
                    <span className="ml-auto text-[10px] font-semibold text-[var(--muted)]">
                      {pct}
                    </span>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor={`${uid}-payment-type`}
                    className="block text-xs font-medium text-[var(--ink)] mb-1"
                  >
                    Bank/Ca
                  </label>
                  <LimeSelect
                    id={`${uid}-payment-type`}
                    value={paymentType}
                    options={
                      paymentType &&
                      !(PAYMENT_TYPES as readonly string[]).includes(paymentType)
                        ? [...PAYMENT_TYPES, paymentType]
                        : PAYMENT_TYPES
                    }
                    onChange={setPaymentType}
                    ariaLabel="Bank/Cash"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${uid}-pay-date`}
                    className="block text-xs font-medium text-[var(--ink)] mb-1"
                  >
                    Date
                  </label>
                  <input
                    id={`${uid}-pay-date`}
                    type="date"
                    value={paymentReceiveDate}
                    onChange={(e) => setPaymentReceiveDate(e.target.value)}
                    className={fieldClass}
                  />
                </div>
              </div>

              <p className="text-[11px] text-[var(--muted)]">
                Raise Receive when client pays — Outstanding drops automatically.
                Full data stays saved in the database.
              </p>

              <button
                type="button"
                onClick={() => setShowMore((v) => !v)}
                className="text-[11px] font-semibold text-[var(--blue-500)] hover:underline cursor-pointer"
              >
                {showMore
                  ? 'Hide extra fields'
                  : 'More fields (Filing da, Mob No, Rferenc, Company Name)'}
              </button>

              {showMore ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div>
                    <label
                      htmlFor={`${uid}-filing-date`}
                      className="block text-xs font-medium text-[var(--ink)] mb-1"
                    >
                      Filing da
                    </label>
                    <input
                      id={`${uid}-filing-date`}
                      type="date"
                      value={filingDate}
                      onChange={(e) => setFilingDate(e.target.value)}
                      className={fieldClass}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${uid}-mob`}
                      className="block text-xs font-medium text-[var(--ink)] mb-1"
                    >
                      Mob No
                    </label>
                    <input
                      id={`${uid}-mob`}
                      type="text"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      className={fieldClass}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${uid}-ref`}
                      className="block text-xs font-medium text-[var(--ink)] mb-1"
                    >
                      Rferenc
                    </label>
                    <input
                      id={`${uid}-ref`}
                      type="text"
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                      className={fieldClass}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`${uid}-company-name`}
                      className="block text-xs font-medium text-[var(--ink)] mb-1"
                    >
                      Company Name
                    </label>
                    <input
                      id={`${uid}-company-name`}
                      type="text"
                      value={companyName}
                      maxLength={FIELD_LIMITS.remark}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Company Name"
                      className={fieldClass}
                    />
                  </div>
                </div>
              ) : null}
            </section>

            <CustomFieldsFormSection
              controller={cfForm}
              idPrefix={`${uid}-cf`}
              note={`Saved for ${target.year} only — other years keep their own values.`}
              disabled={saving}
            />
          </div>

          <div className="px-5 py-4 border-t border-[var(--line)] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0 bg-[var(--card)]">
            {target.existing ? (
              <ConfirmDangerButton
                disabled={saving}
                label="Remove filling"
                onConfirm={handleDelete}
                className="sm:w-auto"
              />
            ) : (
              <span className="hidden sm:block" />
            )}

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 sm:flex-none min-h-11 px-4 py-2 text-sm sm:text-xs font-medium text-[var(--muted)] bg-[var(--card)] border border-[var(--line)] rounded-xl hover:bg-[var(--frost-100)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 sm:flex-none min-h-11 px-5 py-2 text-sm sm:text-xs font-bold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-xl cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save filling'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
