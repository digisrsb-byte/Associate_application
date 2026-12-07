import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePenLine,
  Pencil,
  Plus,
} from 'lucide-react';
import type { ClientRecord, FilingRecord } from '../../types/ledger.ts';
import {
  computeClientTotals,
  formatDisplayDate,
  formatPlainNumber,
  getNextAssessmentYear,
  sortAssessmentYears,
} from '../../utils/ledgerUtils.ts';
import { CompanyRowMenu } from '../CompanyRowMenu.tsx';
import { PortalPasswordCell } from '../PortalPasswordCell.tsx';
import type { ItQuickEditFocus } from '../../types/itUi.ts';
import { ConfirmDangerButton } from './ConfirmDangerButton.tsx';
import { PaymentStatusBadge } from '../PaymentStatusBadge.tsx';
import { classifyItFilingsStatus } from '../../utils/paymentStatusUi.ts';
import type { CustomFieldDefinition } from '../../customFields/types.ts';
import { useCustomFields } from '../customFields/CustomFieldsContext.tsx';
import { CustomValueChips } from '../customFields/CustomValueChips.tsx';

export interface ItClientMobileListProps {
  /** Visible custom columns (client- and filing-level) chosen in the table toolbar. */
  customColumns?: CustomFieldDefinition[];
  clients: ClientRecord[];
  availableYears: string[];
  showAllYears: boolean;
  activeYear: string;
  selectedClientId?: string | null;
  /** Same shared handler as desktop name click / PAN search. */
  onSelectClient: (client: ClientRecord) => void;
  onEditClient: (client: ClientRecord) => void;
  onViewHistory: (client: ClientRecord) => void;
  onDeleteClient: (clientId: string) => Promise<void>;
  onDeleteFiling: (clientId: string, year: string) => Promise<void>;
  onOpenQuickEdit: (
    client: ClientRecord,
    year: string,
    existing?: FilingRecord,
    focus?: ItQuickEditFocus
  ) => void;
  onStartFilling: (client: ClientRecord) => void | Promise<void>;
  fillingBusyId?: string | null;
}

function shortAy(year: string): string {
  const match = year.match(/(\d{4})\s*[-/]\s*(\d{2})/);
  if (match) return `${match[1].slice(2)}-${match[2]}`;
  return year.replace(/^AY\s+/i, '');
}

export function ItClientMobileList({
  clients,
  availableYears,
  showAllYears,
  activeYear,
  selectedClientId = null,
  onSelectClient,
  onEditClient,
  onViewHistory,
  onDeleteClient,
  onDeleteFiling,
  onOpenQuickEdit,
  onStartFilling,
  fillingBusyId = null,
  customColumns = [],
}: ItClientMobileListProps) {
  const customFields = useCustomFields();
  const clientCustomCols = customColumns.filter((d) => d.entityType === 'it_client');
  const filingCustomCols = customColumns.filter((d) => d.entityType === 'it_filing');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1400);
    } catch {
      // Clipboard blocked
    }
  };

  const toggleExpand = (clientId: string) => {
    setExpandedIds((prev) => ({ ...prev, [clientId]: !prev[clientId] }));
  };

  const nextYearFor = (client: ClientRecord): string => {
    const clientYears = sortAssessmentYears(Object.keys(client.filings || {}));
    return getNextAssessmentYear(
      clientYears.length > 0 ? clientYears : availableYears
    );
  };

  if (clients.length === 0) {
    return (
      <div className="px-4 py-10 text-center">
        <p className="font-display text-base font-semibold text-[var(--ink)]">
          No clients match
        </p>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Adjust search or period filters, or add a new client.
        </p>
      </div>
    );
  }

  return (
    <ul className="space-y-2.5 list-none m-0 p-3 bg-[var(--frost-100)]/60">
      {clients.map((client) => {
        const isExpanded = Boolean(expandedIds[client.id]);
        const totals = computeClientTotals(client);
        const allClientYears = sortAssessmentYears(Object.keys(client.filings || {}));
        const clientYears =
          !showAllYears && activeYear
            ? allClientYears.filter((y) => y === activeYear)
            : allClientYears;
        const periodHint =
          clientYears.length === 0
            ? 'No filings'
            : showAllYears
              ? `${clientYears.length} ${clientYears.length === 1 ? 'year' : 'years'}`
              : activeYear || `${clientYears.length} years`;
        const clientTotalsFiltered = !showAllYears && Boolean(activeYear);
        const periodFilings = clientYears
          .map((y) => client.filings?.[y])
          .filter(Boolean);
        const payStatus = classifyItFilingsStatus(periodFilings);
        // Company Name of the most recent year in the visible period.
        const periodCompanyName =
          [...periodFilings].reverse().find((f) => f?.companyName)?.companyName ||
          '';

        const nextYear = nextYearFor(client);
        const isSelected = selectedClientId === client.id;

        return (
          <li
            key={client.id}
            className={`rounded-2xl border bg-[var(--card)] shadow-sm overflow-hidden ${
              isSelected
                ? 'border-[var(--blue-500)] ring-1 ring-[var(--blue-500)]/30'
                : 'border-[var(--line)]'
            }`}
          >
            <div className="p-3.5">
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => toggleExpand(client.id)}
                  className="mt-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[var(--frost-100)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? 'Hide filings' : 'Show filings'}
                >
                  {isExpanded ? (
                    <ChevronDown className="w-5 h-5" />
                  ) : (
                    <ChevronRight className="w-5 h-5" />
                  )}
                </button>

                <div className="min-w-0 flex-1 space-y-2">
                  <button
                    type="button"
                    onClick={() => onSelectClient(client)}
                    className="text-left w-full cursor-pointer"
                    title="Open client details (same as PAN search)"
                  >
                    <p className="font-display text-[15px] font-bold text-[var(--ink)] leading-snug break-words hover:text-[var(--blue-500)]">
                      {client.name}
                    </p>
                  </button>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--frost-100)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--ink)]">
                      {client.pan || '—'}
                      {client.pan ? (
                        <button
                          type="button"
                          onClick={() => void copyValue(`pan-${client.id}`, client.pan)}
                          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                          aria-label="Copy PAN"
                        >
                          {copiedKey === `pan-${client.id}` ? (
                            <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      ) : null}
                    </span>
                    {client.phone ? (
                      <span className="text-[11px] font-mono text-[var(--muted)]">
                        {client.phone}
                      </span>
                    ) : null}
                  </div>

                  {periodCompanyName ? (
                    <p className="text-[11px] text-[var(--muted)] break-words">
                      Company{' '}
                      <span className="font-semibold text-[var(--ink)]">
                        {periodCompanyName}
                      </span>
                    </p>
                  ) : null}

                  <CustomValueChips
                    defs={clientCustomCols}
                    values={customFields.valuesFor('it_client', client.id)}
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] font-semibold text-[var(--muted)]">
                      {periodHint}
                    </span>
                    <PaymentStatusBadge status={payStatus} />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-2.5 py-2">
                      <p className="text-[10px] font-semibold text-[var(--muted)] leading-snug">
                        {clientTotalsFiltered
                          ? 'Client Received (all years)'
                          : 'Received'}
                      </p>
                      <p className="mt-0.5 font-mono text-[12px] font-bold tabular-nums text-[var(--success)]">
                        ₹{formatPlainNumber(totals.totalReceived)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-2.5 py-2">
                      <p className="text-[10px] font-semibold text-[var(--muted)] leading-snug">
                        {clientTotalsFiltered
                          ? 'Client Outstanding (all years)'
                          : 'Outstanding'}
                      </p>
                      <p
                        className={`mt-0.5 font-mono text-[12px] font-bold tabular-nums ${
                          totals.outstandingTotal > 0
                            ? 'text-[var(--blue-500)]'
                            : 'text-[var(--ink)]'
                        }`}
                      >
                        ₹{formatPlainNumber(totals.outstandingTotal)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="shrink-0">
                  <CompanyRowMenu
                    onEditDetails={() => onEditClient(client)}
                    onViewHistory={() => onViewHistory(client)}
                    onDelete={() => onDeleteClient(client.id)}
                    deleteLabel="Delete Client"
                  />
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {isSelected ? (
                  <button
                    type="button"
                    disabled={fillingBusyId === client.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onStartFilling(client);
                    }}
                    className="w-full min-h-12 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--blue-500)] text-sm font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    <FilePenLine className="w-4 h-4" />
                    {fillingBusyId === client.id
                      ? 'Opening…'
                      : `Filling · ${shortAy(nextYear)}`}
                  </button>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditClient(client);
                    }}
                    className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--frost-100)] text-xs font-bold text-[var(--ink)] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit client
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpand(client.id);
                    }}
                    className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] text-xs font-bold text-[var(--primary)] cursor-pointer"
                  >
                    {isExpanded ? 'Hide details' : 'View filings'}
                  </button>
                </div>
              </div>
            </div>

            {isExpanded && (
              <div className="border-t border-[var(--line)] bg-[var(--frost-100)]/50 px-3.5 py-3 space-y-2.5">
                <p className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2.5 text-[11px] text-[var(--muted)] leading-relaxed">
                  <span className="font-semibold text-[var(--ink)]">Fees</span>{' '}
                  = amount billed.{' '}
                  <span className="font-semibold text-[var(--ink)]">
                    Received
                  </span>{' '}
                  = total paid so far.{' '}
                  <span className="font-semibold text-[var(--ink)]">
                    Balance
                  </span>{' '}
                  = Fees − Received (minimum zero).
                </p>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[var(--muted)] font-medium">Portal password</span>
                  <PortalPasswordCell
                    kind="it"
                    id={client.id}
                    hasPassword={!!client.hasPortalPassword}
                  />
                </div>
                {client.referenceNumber ? (
                  <p className="text-[11px] text-[var(--muted)]">
                    Ref{' '}
                    <span className="font-mono text-[var(--ink)]">
                      {client.referenceNumber}
                    </span>
                  </p>
                ) : null}
                {client.remark ? (
                  <p className="text-[11px] text-[var(--muted)] break-words leading-relaxed">
                    {client.remark}
                  </p>
                ) : null}

                {clientYears.length === 0 ? (
                  <p className="text-xs text-[var(--muted)] py-2 text-center">
                    No filings for this period.
                  </p>
                ) : (
                  <ul className="space-y-2 list-none m-0 p-0">
                    {clientYears.map((yr) => {
                      const f = client.filings[yr];
                      if (!f) return null;
                      return (
                        <li
                          key={yr}
                          className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-mono text-xs font-bold text-[var(--ink)]">
                                {yr}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                                Filed {formatDisplayDate(f.filingDate)}
                                {f.paymentType ? ` · ${f.paymentType}` : ''}
                              </p>
                              {f.companyName ? (
                                <p className="mt-0.5 text-[11px] text-[var(--muted)] break-words">
                                  Company{' '}
                                  <span className="font-semibold text-[var(--ink)]">
                                    {f.companyName}
                                  </span>
                                </p>
                              ) : null}
                            </div>
                            <span
                              className={`shrink-0 rounded-lg px-2 py-1 font-mono text-[11px] font-bold tabular-nums ${
                                f.balance > 0
                                  ? 'bg-[var(--primary)] text-white'
                                  : 'bg-[var(--success-15)] text-[var(--success)]'
                              }`}
                            >
                              Balance ₹{formatPlainNumber(f.balance)}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                            <div className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                              <p className="text-[var(--muted)] text-[10px]">Fees</p>
                              <p className="font-semibold text-[var(--ink)]">
                                ₹{formatPlainNumber(f.fees)}
                              </p>
                            </div>
                            <div className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                              <p className="text-[var(--muted)] text-[10px]">Received</p>
                              <p className="font-semibold text-[var(--success)]">
                                ₹{formatPlainNumber(f.received)}
                              </p>
                            </div>
                          </div>
                          <CustomValueChips
                            defs={filingCustomCols}
                            values={customFields.valuesFor('it_filing', client.id, yr)}
                            className="mt-2 pt-2 border-t border-[var(--line)]"
                          />
                          <div className="mt-2.5 flex flex-col gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenQuickEdit(client, yr, f, 'fees')
                              }
                              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--card)] text-xs font-bold text-[var(--ink)] cursor-pointer"
                            >
                              Edit fees
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onOpenQuickEdit(client, yr, f, 'payment')
                              }
                              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--primary)] text-xs font-bold text-white cursor-pointer"
                            >
                              Update received
                            </button>
                            <ConfirmDangerButton
                              onConfirm={() => onDeleteFiling(client.id, yr)}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onOpenQuickEdit(
                      client,
                      nextYearFor(client),
                      undefined,
                      'fees'
                    )
                  }
                  className="inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--primary)] px-3 text-xs font-bold text-white cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add filing
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
