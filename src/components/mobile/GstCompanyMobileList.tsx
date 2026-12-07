import { useState } from 'react';
import { Check, Copy, Pencil } from 'lucide-react';
import type { GstClientRecord } from '../../types/ledger.ts';
import {
  computeGstClientTotals,
  computeGstFilingOutstanding,
  computeGstFilingReceived,
  formatPlainNumber,
  sortGstMonths,
} from '../../utils/ledgerUtils.ts';
import {
  GST_OUTSTANDING_UNALLOCATED_EXPLAIN,
  GST_UNALLOCATED_LABEL,
} from '../../utils/gstCopy.ts';
import { CompanyRowMenu } from '../CompanyRowMenu.tsx';
import { PaymentStatusBadge } from '../PaymentStatusBadge.tsx';
import { classifyGstFilingsStatus } from '../../utils/paymentStatusUi.ts';
import type { CustomFieldDefinition } from '../../customFields/types.ts';
import { useCustomFields } from '../customFields/CustomFieldsContext.tsx';
import { CustomValueChips } from '../customFields/CustomValueChips.tsx';

export interface GstCompanyMobileListProps {
  /** Visible company-level custom columns chosen in the table toolbar. */
  customColumns?: CustomFieldDefinition[];
  companies: GstClientRecord[];
  availableMonths: string[];
  showAllMonths: boolean;
  activeMonth: string;
  onEditCompany: (company: GstClientRecord) => void;
  onViewHistory: (company: GstClientRecord) => void;
  onDeleteCompany: (companyId: string) => Promise<void>;
  onOpenMonthlyFiling: (company: GstClientRecord) => void;
}

export function GstCompanyMobileList({
  companies,
  availableMonths,
  showAllMonths,
  activeMonth,
  onEditCompany,
  onViewHistory,
  onDeleteCompany,
  onOpenMonthlyFiling,
  customColumns = [],
}: GstCompanyMobileListProps) {
  const customFields = useCustomFields();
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

  const companyTotalsFiltered = !showAllMonths && Boolean(activeMonth);

  if (companies.length === 0) {
    return (
      <div className="px-4 py-10 text-center">
        <p className="font-display text-base font-semibold text-[var(--ink)]">
          No companies match
        </p>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Adjust search or period filters, or add a new company.
        </p>
      </div>
    );
  }

  return (
    <ul className="space-y-2.5 list-none m-0 p-3 bg-[var(--frost-100)]/60">
      {companies.map((company) => {
        const totals = computeGstClientTotals(company);
        const allMonths = sortGstMonths(
          Object.keys(company.filings || {}).filter((m) =>
            availableMonths.length === 0 ? true : availableMonths.includes(m)
          )
        );
        const months =
          !showAllMonths && activeMonth
            ? allMonths.filter((m) => m === activeMonth)
            : allMonths;
        const periodHint =
          months.length === 0
            ? 'No filings'
            : showAllMonths
              ? `${months.length} ${months.length === 1 ? 'month' : 'months'}`
              : activeMonth || `${months.length} months`;
        const periodFilings = months
          .map((m) => company.filings?.[m])
          .filter(Boolean)
          .map((f) => ({
            billed: Math.max(0, Number(f!.total) || 0),
            received: computeGstFilingReceived(f!),
            outstanding: computeGstFilingOutstanding(f!),
          }));
        const payStatus = classifyGstFilingsStatus(periodFilings);

        return (
          <li
            key={company.id}
            className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-sm overflow-hidden"
          >
            <div className="p-3.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  <button
                    type="button"
                    onClick={() => onOpenMonthlyFiling(company)}
                    className="text-left w-full cursor-pointer"
                  >
                    <p className="font-display text-[15px] font-bold text-[var(--ink)] leading-snug break-words">
                      {company.companyName}
                    </p>
                  </button>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--frost-100)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--ink)]">
                      {company.userId || '—'}
                      {company.userId ? (
                        <button
                          type="button"
                          onClick={() =>
                            void copyValue(`uid-${company.id}`, company.userId)
                          }
                          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                          aria-label="Copy User ID"
                        >
                          {copiedKey === `uid-${company.id}` ? (
                            <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      ) : null}
                    </span>
                    {company.phone ? (
                      <span className="text-[11px] font-mono text-[var(--muted)]">
                        {company.phone}
                      </span>
                    ) : null}
                  </div>

                  <CustomValueChips
                    defs={customColumns}
                    values={customFields.valuesFor('gst_company', company.id)}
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
                        {companyTotalsFiltered
                          ? 'Company Received (all months)'
                          : 'Received'}
                      </p>
                      <p className="mt-0.5 font-mono text-[12px] font-bold tabular-nums text-[var(--success)]">
                        ₹{formatPlainNumber(totals.totalReceived)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--frost-100)] px-2.5 py-2">
                      <p className="text-[10px] font-semibold text-[var(--muted)] leading-snug">
                        {companyTotalsFiltered
                          ? 'Company Outstanding (all months)'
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
                  {totals.unallocatedReceived > 0 && (
                    <p
                      className="text-[11px] text-[var(--muted)] leading-snug"
                      title={GST_OUTSTANDING_UNALLOCATED_EXPLAIN}
                    >
                      {GST_UNALLOCATED_LABEL} ₹
                      {formatPlainNumber(totals.unallocatedReceived)}. Company
                      Outstanding includes unallocated; monthly Outstanding does
                      not.
                    </p>
                  )}
                </div>

                <div className="shrink-0">
                  <CompanyRowMenu
                    onEditDetails={() => onEditCompany(company)}
                    onViewHistory={() => onViewHistory(company)}
                    onDelete={() => onDeleteCompany(company.id)}
                    deleteLabel="Delete Company"
                  />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onEditCompany(company)}
                  className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--frost-100)] text-xs font-bold text-[var(--ink)] cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit company
                </button>
                <button
                  type="button"
                  onClick={() => onOpenMonthlyFiling(company)}
                  className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] text-xs font-bold text-white cursor-pointer"
                >
                  Monthly Filing
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
