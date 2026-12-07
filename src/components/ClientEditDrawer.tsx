import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { FilePenLine, Pencil } from 'lucide-react';
import type { ClientRecord, FilingRecord } from '../types/ledger.ts';
import {
  computeClientTotals,
  formatDisplayDate,
  formatPlainNumber,
  normalizePan,
  sortAssessmentYears,
} from '../utils/ledgerUtils.ts';
import {
  FIELD_LIMITS,
  PAN_FORMAT_EXAMPLE,
  validateOptionalPhone,
  validatePanValue,
} from '../utils/fieldValidation.ts';
import { LabeledField } from './shared/LabeledField.tsx';
import { ModalFormFooter } from './shared/ModalFormFooter.tsx';
import { MotionModalShell } from './shared/MotionModalShell.tsx';
import { PasswordField } from './shared/PasswordField.tsx';
import { PortalPasswordCell } from './PortalPasswordCell.tsx';
import {
  FOCUS_RING,
  MODAL_MONO_INPUT_CLASS,
  MODAL_PAN_INPUT_CLASS,
  MODAL_REMARK_INPUT_CLASS,
  MODAL_TEXT_INPUT_CLASS,
} from './shared/formStyles.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';
import {
  CustomFieldsFormSection,
  useCustomFieldsForm,
} from './customFields/CustomFieldsFormSection.tsx';
import { CustomFieldsDetails } from './customFields/CustomFieldsDetails.tsx';
import type { CustomSaveRequest } from '../customFields/clientHelpers.ts';

export type ItDrawerMode = 'edit' | 'history';

interface ClientEditDrawerProps {
  client: ClientRecord | null;
  mode: ItDrawerMode | null;
  onClose: () => void;
  onSave: (payload: {
    id: string;
    name: string;
    pan: string;
    password: string;
    phone: string;
    otherMobiles: string;
    referenceNumber: string;
    remark: string;
    customSaves?: CustomSaveRequest[];
  }) => Promise<void>;
  onEditFiling?: (client: ClientRecord, year: string, filing: FilingRecord) => void;
  onStartFilling?: (client: ClientRecord) => void | Promise<void>;
  /** Switch from complete profile → editable constant fields. */
  onRequestEdit?: () => void;
}

function receiptPct(fees: number, received: number): string {
  if (fees <= 0) return '—';
  return `${Math.round((received / fees) * 100)}%`;
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--line)]/70 last:border-0">
      <span className="text-[11px] font-semibold text-[var(--muted)] shrink-0">
        {label}
      </span>
      <span className="text-xs font-medium text-[var(--ink)] text-right break-all">
        {value || '—'}
      </span>
    </div>
  );
}

export function ClientEditDrawer({
  client,
  mode,
  onClose,
  onSave,
  onEditFiling,
  onStartFilling,
  onRequestEdit,
}: ClientEditDrawerProps) {
  const uid = useId();
  const open = Boolean(client && mode);
  const [name, setName] = useState('');
  const [pan, setPan] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [phone, setPhone] = useState('');
  const [otherMobiles, setOtherMobiles] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [remark, setRemark] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!client || !mode) return;
    setError(null);
    setShowPassword(false);
    setName(client.name);
    setPan(client.pan);
    setPassword('');
    setPhone(client.phone || '');
    setOtherMobiles(client.otherMobiles || '');
    setReferenceNumber(client.referenceNumber || '');
    setRemark(client.remark || '');
  }, [client, mode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const historyYears = useMemo(() => {
    if (!client) return [];
    return sortAssessmentYears(Object.keys(client.filings || {}));
  }, [client]);

  const totals = useMemo(
    () => (client ? computeClientTotals(client) : null),
    [client]
  );

  const customFields = useCustomFields();
  const cfClient = useCustomFieldsForm(
    'it_client',
    client && mode ? `${client.id}|${mode}` : '',
    client ? customFields.valuesFor('it_client', client.id) : undefined
  );

  if (!open || !client || !mode) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim().slice(0, FIELD_LIMITS.name);
    const cleanPassword = password.trim();
    const keepExisting = !!client.hasPortalPassword && !cleanPassword;
    const panUnchanged = normalizePan(pan) === normalizePan(client.pan || '');

    let cleanPan: string;
    if (panUnchanged) {
      cleanPan = normalizePan(client.pan || '');
    } else {
      const panRes = validatePanValue(pan, { required: true });
      if (!panRes.ok) {
        setError(panRes.error);
        return;
      }
      cleanPan = panRes.pan;
    }

    if (!cleanName || !cleanPan || (!cleanPassword && !keepExisting)) {
      setError(
        client.hasPortalPassword
          ? 'Name and PAN are mandatory. Leave password blank to keep the stored portal password.'
          : 'Name, PAN, and Password are mandatory.'
      );
      return;
    }
    const phoneCheck = validateOptionalPhone(phone);
    if (!phoneCheck.ok) {
      setError(phoneCheck.error);
      return;
    }
    if (remark.trim().length > FIELD_LIMITS.remark) {
      setError(`Remark must be at most ${FIELD_LIMITS.remark} characters.`);
      return;
    }

    const customPayload = cfClient.validate();
    if (!customPayload) {
      setError('Please correct the highlighted custom fields.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: client.id,
        name: cleanName,
        pan: cleanPan,
        password: cleanPassword,
        phone: phone.trim(),
        otherMobiles: otherMobiles.trim(),
        referenceNumber: referenceNumber.trim(),
        remark: remark.trim(),
        customSaves: [{ entityType: 'it_client', values: customPayload.values }],
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const title =
    mode === 'edit'
      ? `Edit client · ${client.name}`
      : `Client profile · ${client.name}`;

  return (
    <MotionModalShell
      titleId="it-client-edit-title"
      title={title}
      onClose={() => {
        if (!saving) onClose();
      }}
      panelClassName="max-w-xl max-h-[min(92dvh,900px)] flex flex-col"
    >
      {mode === 'edit' ? (
        <form
          id="it-client-edit-form"
          onSubmit={handleSubmit}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="px-6 py-5 space-y-5 overflow-y-auto flex-1 overscroll-contain">
            <section className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                Constant client fields
              </h3>
              <LabeledField
                id={`${uid}-name`}
                label="Name *"
                value={name}
                onChange={(e) => setName(e.target.value)}
                inputClassName={MODAL_TEXT_INPUT_CLASS}
                required
              />
              <LabeledField
                id={`${uid}-pan`}
                label="PAN *"
                value={pan}
                onChange={(e) => setPan(normalizePan(e.target.value))}
                maxLength={FIELD_LIMITS.pan}
                inputClassName={MODAL_PAN_INPUT_CLASS}
                placeholder={PAN_FORMAT_EXAMPLE}
                title="Format example only — not a real or government-verified PAN"
                required
              />
              <PasswordField
                id={`${uid}-password`}
                variant="modal"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                showPassword={showPassword}
                onToggleShow={() => setShowPassword((v) => !v)}
                keepStoredHint={!!client.hasPortalPassword}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <LabeledField
                  id={`${uid}-phone`}
                  label="Mobile (primary)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  inputClassName={MODAL_MONO_INPUT_CLASS}
                />
                <LabeledField
                  id={`${uid}-other-mobiles`}
                  label="Other Mobile(s)"
                  value={otherMobiles}
                  onChange={(e) => setOtherMobiles(e.target.value)}
                  maxLength={FIELD_LIMITS.otherMobiles}
                  inputClassName={MODAL_MONO_INPUT_CLASS}
                />
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                Reference & notes
              </h3>
              <LabeledField
                id={`${uid}-ref`}
                label="Reference Number"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                inputClassName={MODAL_MONO_INPUT_CLASS}
              />
              <LabeledField
                as="textarea"
                id={`${uid}-remark`}
                label="Remark"
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                rows={2}
                inputClassName={MODAL_REMARK_INPUT_CLASS}
              />
            </section>

            <CustomFieldsFormSection
              controller={cfClient}
              idPrefix={`${uid}-cf-client`}
              title="Client custom fields"
              note="Stay with this client across all assessment years. Filing-level fields are edited per year."
              disabled={saving}
            />

            {error && (
              <p className="text-xs font-semibold text-[var(--danger-text)] bg-[var(--danger-15)] border border-[var(--danger)] rounded-xl px-3 py-2">
                {error}
              </p>
            )}
          </div>

          <div className="px-6 pb-5">
            <ModalFormFooter
              onCancel={onClose}
              saving={saving}
              saveLabel="Save Changes"
              savingLabel="Saving…"
            />
          </div>
        </form>
      ) : (
        <div className="flex flex-col flex-1 min-h-0">
          <div className="px-6 py-5 space-y-5 overflow-y-auto flex-1 overscroll-contain">
            <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3.5">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                  Constant client fields
                </h3>
                {onRequestEdit ? (
                  <button
                    type="button"
                    onClick={onRequestEdit}
                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--blue-500)] hover:underline cursor-pointer ${FOCUS_RING}`}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit details
                  </button>
                ) : null}
              </div>
              <DetailRow label="Name" value={client.name} />
              <DetailRow
                label="PAN"
                value={
                  <span className="font-mono">{client.pan || '—'}</span>
                }
              />
              <DetailRow
                label="Password"
                value={
                  <PortalPasswordCell
                    kind="it"
                    id={client.id}
                    hasPassword={!!client.hasPortalPassword}
                  />
                }
              />
              <DetailRow
                label="Mobile (primary)"
                value={
                  <span className="font-mono">{client.phone || '—'}</span>
                }
              />
              <DetailRow
                label="Other Mobile(s)"
                value={
                  <span className="font-mono">
                    {client.otherMobiles || '—'}
                  </span>
                }
              />
              <DetailRow
                label="Name variants"
                value={client.nameVariants || '—'}
              />
              <DetailRow
                label="Reference Number"
                value={
                  <span className="font-mono">
                    {client.referenceNumber || '—'}
                  </span>
                }
              />
              <DetailRow label="Remark" value={client.remark || '—'} />
            </section>

            <CustomFieldsDetails
              entityType="it_client"
              parentKey={client.id}
              title="Client custom fields"
              showArchived
              className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3.5"
            />

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Years
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--ink)]">
                  {historyYears.length}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Received
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--ink)]">
                  ₹{formatPlainNumber(totals?.totalReceived || 0)}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--blue-500)]/30 bg-[var(--card)] px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--blue-500)]">
                  Outstanding
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--blue-500)]">
                  ₹{formatPlainNumber(totals?.outstandingTotal || 0)}
                </p>
              </div>
            </div>

            {onStartFilling ? (
              <button
                type="button"
                onClick={() => void onStartFilling(client)}
                className={`w-full min-h-12 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--blue-500)] text-sm font-bold text-white hover:bg-[var(--primary-hover)] cursor-pointer shadow-sm ${FOCUS_RING}`}
              >
                <FilePenLine className="w-4 h-4" />
                Filling — next assessment year
              </button>
            ) : null}

            <section className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                All filling years
              </h3>
              {historyYears.length === 0 ? (
                <p className="text-sm text-[var(--muted)] py-8 text-center">
                  No yearly fillings yet. Click Filling to add the first year.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {[...historyYears].reverse().map((year) => {
                    const filing = client.filings[year];
                    if (!filing) return null;
                    return (
                      <li
                        key={year}
                        className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-bold text-[var(--ink)]">
                            {year}
                          </span>
                          <span
                            className={`font-mono text-sm font-semibold ${
                              filing.balance > 0
                                ? 'text-[var(--blue-500)]'
                                : 'text-[var(--ink)]'
                            }`}
                          >
                            Bal ₹{formatPlainNumber(filing.balance)}
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                          <DetailRow
                            label="Filing date"
                            value={formatDisplayDate(filing.filingDate)}
                          />
                          <DetailRow
                            label="Mob No"
                            value={
                              <span className="font-mono">
                                {filing.mobile || client.phone || '—'}
                              </span>
                            }
                          />
                          <DetailRow
                            label="Amount"
                            value={`₹${formatPlainNumber(filing.fees)}`}
                          />
                          <DetailRow
                            label="Received"
                            value={`₹${formatPlainNumber(filing.received)}`}
                          />
                          <DetailRow
                            label="Balance"
                            value={`₹${formatPlainNumber(filing.balance)}`}
                          />
                          <DetailRow
                            label="%"
                            value={receiptPct(filing.fees, filing.received)}
                          />
                          <DetailRow
                            label="Bank/Cash"
                            value={filing.paymentType || '—'}
                          />
                          <DetailRow
                            label="Payment date"
                            value={formatDisplayDate(filing.paymentReceiveDate)}
                          />
                          <DetailRow
                            label="Rference"
                            value={
                              <span className="font-mono">
                                {filing.reference || client.referenceNumber || '—'}
                              </span>
                            }
                          />
                          <DetailRow
                            label="Company Name"
                            value={filing.companyName || '—'}
                          />
                        </div>
                        <CustomFieldsDetails
                          entityType="it_filing"
                          parentKey={client.id}
                          periodLabel={year}
                          title={`Custom fields · ${year}`}
                          showArchived
                          className="mt-2.5 pt-2.5 border-t border-[var(--line)]/70"
                        />
                        {onEditFiling ? (
                          <button
                            type="button"
                            onClick={() => onEditFiling(client, year, filing)}
                            className={`mt-2.5 text-[11px] font-semibold text-[var(--blue-500)] hover:underline cursor-pointer ${FOCUS_RING}`}
                          >
                            Edit this year
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <div className="px-6 py-4 border-t border-[var(--line)] flex flex-wrap items-center justify-end gap-2 shrink-0">
            {onRequestEdit ? (
              <button
                type="button"
                onClick={onRequestEdit}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[var(--ink)] bg-[var(--card)] border border-[var(--line)] rounded-xl hover:bg-[var(--frost-100)] cursor-pointer ${FOCUS_RING}`}
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit details
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className={`px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-xl cursor-pointer ${FOCUS_RING}`}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </MotionModalShell>
  );
}
