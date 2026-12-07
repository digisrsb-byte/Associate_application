import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, LayoutGrid, Plus } from 'lucide-react';
import type { GstClientRecord } from '../types/ledger.ts';
import {
  computeGstClientTotals,
  computeGstFilingOutstanding,
  computeGstFilingReceived,
  computeGstFilingTotal,
  extractMonthOrderKey,
  formatPlainNumber,
  sortGstMonths,
} from '../utils/ledgerUtils.ts';
import {
  GST_OUTSTANDING_UNALLOCATED_EXPLAIN,
  GST_UNALLOCATED_LABEL,
} from '../utils/gstCopy.ts';
import { CompanyRowMenu } from './CompanyRowMenu.tsx';
import { PortalPasswordCell } from './PortalPasswordCell.tsx';
import { TopPeriodNavigator } from './shared/PeriodNavigator.tsx';
import { TABLE_FOCUS_RING } from './shared/tableStyles.ts';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';
import { GstCompanyMobileList } from './mobile/GstCompanyMobileList.tsx';
import { PaymentStatusFilterChips } from './shared/PaymentStatusFilterChips.tsx';
import {
  classifyGstFilingsStatus,
  type PaymentStatusFilter,
} from '../utils/paymentStatusUi.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';
import { useCustomColumnPrefs } from './customFields/useCustomColumnPrefs.ts';
import { CustomTableToolbar } from './customFields/CustomTableToolbar.tsx';
import {
  formatCustomValue,
  isFilterActive,
  hasActiveCustomFilters,
  isNumericType,
  matchesCustomFilters,
  resolveTableColumns,
  type CustomFilters,
} from '../customFields/clientHelpers.ts';

interface GstSimpleTableProps {
  clients: GstClientRecord[];
  availableMonths: string[];
  onEditCompany: (company: GstClientRecord) => void;
  onViewHistory: (company: GstClientRecord) => void;
  onDeleteCompany: (companyId: string) => Promise<void>;
  /** Open that company's Monthly Filing screen (IT All Data → Filing pattern). */
  onOpenMonthlyFiling: (company: GstClientRecord) => void;
  onAddCompanyClick: () => void;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function resolveCurrentGstMonth(months: string[], now = new Date()): string {
  if (months.length === 0) return '';
  const target = `${MONTH_SHORT[now.getMonth()]} ${now.getFullYear()}`;
  if (months.includes(target)) return target;

  const targetKey = extractMonthOrderKey(target);
  const sorted = sortGstMonths(months);
  const candidates = sorted.filter((m) => extractMonthOrderKey(m) <= targetKey);
  if (candidates.length > 0) return candidates[candidates.length - 1];
  return sorted[sorted.length - 1];
}

function shortMonthLabel(month: string): string {
  const match = month.trim().match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (match) return `${match[1].slice(0, 3)} ${match[2].slice(2)}`;
  return month;
}

const focusRing = TABLE_FOCUS_RING;

export function GstSimpleTable({
  clients,
  availableMonths,
  onEditCompany,
  onViewHistory,
  onDeleteCompany,
  onOpenMonthlyFiling,
  onAddCompanyClick,
}: GstSimpleTableProps) {
  const isCompact = useIsCompactLayout();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  /** Default All months so filings are not hidden behind a single-month filter. */
  const [showAllMonths, setShowAllMonths] = useState(true);
  const [monthMenuOpen, setMonthMenuOpen] = useState(false);
  const monthMenuRef = useRef<HTMLDivElement | null>(null);
  const [paymentStatusFilter, setPaymentStatusFilter] =
    useState<PaymentStatusFilter>('all');

  const sortedMonths = useMemo(
    () => sortGstMonths(availableMonths),
    [availableMonths]
  );

  const currentMonth = useMemo(
    () => resolveCurrentGstMonth(sortedMonths),
    [sortedMonths]
  );

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);

  useEffect(() => {
    if (!selectedMonth || !sortedMonths.includes(selectedMonth)) {
      setSelectedMonth(currentMonth || sortedMonths[sortedMonths.length - 1] || '');
    }
  }, [sortedMonths, currentMonth, selectedMonth]);

  const activeMonth = sortedMonths.includes(selectedMonth)
    ? selectedMonth
    : currentMonth || sortedMonths[sortedMonths.length - 1] || '';

  const activeMonthIndex = sortedMonths.indexOf(activeMonth);
  const canGoPrev = activeMonthIndex > 0;
  const canGoNext =
    activeMonthIndex >= 0 && activeMonthIndex < sortedMonths.length - 1;
  const isViewingCurrent = activeMonth === currentMonth;
  const monthsNewestFirst = useMemo(
    () => [...sortedMonths].reverse(),
    [sortedMonths]
  );

  const monthsWithBilled = useMemo(() => {
    const billed = new Set<string>();
    for (const month of sortedMonths) {
      for (const company of clients) {
        const f = company.filings?.[month];
        if (
          f &&
          computeGstFilingTotal(
            Number(f.fees) || 0,
            Number(f.interest) || 0,
            Number(f.tax) || 0
          ) > 0
        ) {
          billed.add(month);
          break;
        }
      }
    }
    return billed;
  }, [clients, sortedMonths]);

  const visibleMonthsForStatus = useMemo(() => {
    if (showAllMonths) return sortedMonths;
    return activeMonth ? [activeMonth] : [];
  }, [showAllMonths, sortedMonths, activeMonth]);

  // Custom fields: informational columns/filters only (never part of any total).
  const customFields = useCustomFields();
  const companyDefs = useMemo(
    () => (customFields.available ? customFields.activeFor('gst_company') : []),
    [customFields]
  );
  const monthDefs = useMemo(
    () => (customFields.available ? customFields.activeFor('gst_filing') : []),
    [customFields]
  );
  const filterDefs = useMemo(() => [...companyDefs, ...monthDefs], [companyDefs, monthDefs]);
  const columnPrefs = useCustomColumnPrefs('gst_company');
  const customColumns = useMemo(
    () => resolveTableColumns(companyDefs, columnPrefs.prefs),
    [companyDefs, columnPrefs.prefs]
  );
  const [customFilters, setCustomFilters] = useState<CustomFilters>({});

  const visibleCompanies = useMemo(() => {
    const byStatus =
      paymentStatusFilter === 'all'
        ? clients
        : clients.filter((c) => {
            const filings = visibleMonthsForStatus
              .map((m) => c.filings?.[m])
              .filter(Boolean)
              .map((f) => ({
                billed: Math.max(0, Number(f!.total) || 0),
                received: computeGstFilingReceived(f!),
                outstanding: computeGstFilingOutstanding(f!),
              }));
            return classifyGstFilingsStatus(filings) === paymentStatusFilter;
          });
    if (!hasActiveCustomFilters(customFilters)) return byStatus;
    const monthFilterActive = monthDefs.some((d) => isFilterActive(customFilters[d.id]));
    return byStatus.filter((c) => {
      if (!matchesCustomFilters(companyDefs, customFields.valuesFor('gst_company', c.id), customFilters)) {
        return false;
      }
      if (!monthFilterActive) return true;
      // Month-level filters must all match within ONE month of the viewed period.
      return visibleMonthsForStatus.some(
        (m) =>
          !!c.filings?.[m] &&
          matchesCustomFilters(monthDefs, customFields.valuesFor('gst_filing', c.id, m), customFilters)
      );
    });
  }, [
    clients,
    paymentStatusFilter,
    visibleMonthsForStatus,
    customFilters,
    companyDefs,
    monthDefs,
    customFields,
  ]);

  useEffect(() => {
    if (!monthMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!monthMenuRef.current?.contains(event.target as Node)) {
        setMonthMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMonthMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [monthMenuOpen]);

  const goPrev = () => {
    if (!canGoPrev) return;
    setShowAllMonths(false);
    setSelectedMonth(sortedMonths[activeMonthIndex - 1]);
    setMonthMenuOpen(false);
  };

  const goNext = () => {
    if (!canGoNext) return;
    setShowAllMonths(false);
    setSelectedMonth(sortedMonths[activeMonthIndex + 1]);
    setMonthMenuOpen(false);
  };

  const backToCurrent = () => {
    setShowAllMonths(false);
    setSelectedMonth(currentMonth);
    setMonthMenuOpen(false);
  };

  const onMonthSelect = (month: string) => {
    if (!month) return;
    setShowAllMonths(false);
    setSelectedMonth(month);
    setMonthMenuOpen(false);
  };

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1400);
    } catch {
      // Clipboard blocked
    }
  };

  if (clients.length === 0) {
    return (
      <div className="bg-[var(--card)] rounded-2xl border border-white shadow-card px-6 py-14 text-center">
        <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
          No GST company records yet
        </h2>
        <p className="mt-1.5 text-sm text-[var(--muted)] max-w-md mx-auto">
          Add your GST company with Company Name, User ID, Password, Ref No,
          Remark, and Monthly Filing (Fees, Interest, Tax, Total).
        </p>
        <button
          type="button"
          onClick={onAddCompanyClick}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-xl transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add GST Company</span>
        </button>
      </div>
    );
  }

  const monthDropdown = (
    <div className="relative" ref={monthMenuRef}>
      <button
        type="button"
        onClick={() => setMonthMenuOpen((open) => !open)}
        aria-expanded={monthMenuOpen}
        aria-haspopup="listbox"
        className={`inline-flex items-center gap-1.5 pl-4 pr-3 py-2 rounded-full bg-[var(--primary)] text-white text-xs font-bold font-mono min-h-8 cursor-pointer shadow-sm ${focusRing}`}
      >
        <span>
          {showAllMonths ? 'All months' : shortMonthLabel(activeMonth) || '—'}
        </span>
        <ChevronDown className="w-3.5 h-3.5" />
      </button>

      {monthMenuOpen && (
        <div
          role="listbox"
          aria-label="GST months"
          className="absolute left-0 top-[calc(100%+6px)] z-40 w-[168px] rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-card overflow-hidden"
        >
          <button
            type="button"
            onClick={() => {
              setShowAllMonths(true);
              setMonthMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--frost-100)] border-b border-[var(--line)] cursor-pointer ${focusRing}`}
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--muted)]" />
            <span>All months</span>
          </button>

          <div className="max-h-64 overflow-y-auto py-1.5 px-1.5">
            {monthsNewestFirst.map((month) => {
              const selected = !showAllMonths && month === activeMonth;
              const isNow = month === currentMonth;
              const hasBilled = monthsWithBilled.has(month);
              return (
                <button
                  key={month}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => onMonthSelect(month)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs font-bold font-mono cursor-pointer ${focusRing} ${
                    selected
                      ? 'bg-[var(--primary)] text-white'
                      : 'text-[var(--ink)] hover:bg-[var(--frost-100)]'
                  }`}
                >
                  <span>
                    {shortMonthLabel(month)}
                    {isNow ? ' · now' : ''}
                  </span>
                  {hasBilled && (
                    <span
                      className="w-2 h-2 rounded-full bg-[var(--danger)] shrink-0"
                      aria-label="Has billed amount"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      className={`bg-[var(--card)] rounded-2xl border border-white shadow-card overflow-hidden flex flex-col ${
        // Desktop: fill the shell and scroll the table body. Compact: natural height, the page scrolls.
        isCompact ? 'shrink-0' : 'flex-1 min-h-0'
      }`}
    >
      <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--frost-100)] space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TopPeriodNavigator
            layout="split"
            canPrev={canGoPrev}
            canNext={canGoNext}
            showAll={showAllMonths}
            isViewingCurrent={isViewingCurrent}
            onPrev={goPrev}
            onNext={goNext}
            onCurrent={backToCurrent}
            onShowAll={() => {
              setShowAllMonths(true);
              setMonthMenuOpen(false);
            }}
            prevAriaLabel="Previous month"
            nextAriaLabel="Next month"
            allLabel="All months"
            periodSlot={monthDropdown}
          />
        </div>
        <PaymentStatusFilterChips
          value={paymentStatusFilter}
          onChange={setPaymentStatusFilter}
        />
        <CustomTableToolbar
          defs={filterDefs}
          columnDefs={companyDefs}
          prefs={columnPrefs.prefs}
          onPrefsChange={columnPrefs.setPrefs}
          onPrefsReset={columnPrefs.reset}
          filters={customFilters}
          onFiltersChange={setCustomFilters}
        />
        <p className="text-[11px] text-[var(--muted)]">
          Period:{' '}
          <span className="font-semibold text-[var(--ink)]">
            {showAllMonths ? 'All months' : activeMonth || '—'}
          </span>
          {' · '}
          Showing {visibleCompanies.length} of {clients.length} companies.
          Click a company to open Monthly Filing.
        </p>
      </div>

      <LedgerScrollArea className={isCompact ? '' : 'flex-1 min-h-0'}>
      {visibleCompanies.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-[var(--muted)]">
          No companies match the selected period and payment status.
        </div>
      ) : isCompact ? (
        <GstCompanyMobileList
          companies={visibleCompanies}
          availableMonths={availableMonths}
          showAllMonths={showAllMonths}
          activeMonth={activeMonth}
          onEditCompany={onEditCompany}
          onViewHistory={onViewHistory}
          onDeleteCompany={onDeleteCompany}
          onOpenMonthlyFiling={onOpenMonthlyFiling}
          customColumns={customColumns}
        />
      ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[var(--navy-900)] text-white text-[11px]">
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  Company Name *
                </th>
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  User ID *
                </th>
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  Password *
                </th>
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  Phone
                </th>
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  Ref No
                </th>
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  Remark
                </th>
                <th className="px-2.5 py-3 font-medium whitespace-nowrap">
                  Monthly Filing
                </th>
                <th className="px-2.5 py-3 font-medium text-right whitespace-nowrap">
                  {showAllMonths
                    ? 'Total Recd'
                    : 'Company Received (all months)'}
                </th>
                <th className="px-2.5 py-3 font-medium text-right whitespace-nowrap">
                  {showAllMonths
                    ? 'Outstanding'
                    : 'Company Outstanding (all months)'}
                </th>
                {customColumns.map((d) => (
                  <th
                    key={d.id}
                    className={`px-2.5 py-3 font-medium whitespace-nowrap ${isNumericType(d.fieldType) ? 'text-right' : ''}`}
                    title={`${d.label} (company)`}
                  >
                    {d.label}
                  </th>
                ))}
                <th className="px-3 py-3 font-medium text-right whitespace-nowrap">
                  Action
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[var(--line)]">
              {visibleCompanies.map((company) => {
                const totals = computeGstClientTotals(company);
                const allCompanyMonths = sortGstMonths(
                  Object.keys(company.filings || {}).filter((m) =>
                    availableMonths.length === 0
                      ? true
                      : availableMonths.includes(m)
                  )
                );
                const companyMonths =
                  !showAllMonths && activeMonth
                    ? allCompanyMonths.filter((m) => m === activeMonth)
                    : allCompanyMonths;
                const visibleBilled = companyMonths.reduce((sum, m) => {
                  const f = company.filings?.[m];
                  if (!f) return sum;
                  return (
                    sum +
                    (typeof f.total === 'number' && Number.isFinite(f.total)
                      ? Math.max(0, f.total)
                      : computeGstFilingTotal(
                          Math.max(0, Number(f.fees) || 0),
                          Math.max(0, Number(f.interest) || 0),
                          Math.max(0, Number(f.tax) || 0)
                        ))
                  );
                }, 0);

                return (
                  <tr
                    key={company.id}
                    className="group ledger-row-motion hover:bg-[var(--frost-100)]"
                  >
                    <td className="px-2.5 py-2.5 font-medium text-[var(--ink)] whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenMonthlyFiling(company)}
                        className="hover:text-[var(--blue-500)] hover:underline text-left cursor-pointer"
                      >
                        {company.companyName}
                      </button>
                    </td>

                    <td className="px-2.5 py-2.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--ink)]">
                        <span>{company.userId}</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyValue(`uid-${company.id}`, company.userId)
                          }
                          className="p-0.5 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                          title="Copy User ID"
                        >
                          {copiedKey === `uid-${company.id}` ? (
                            <Check className="w-3 h-3 text-[var(--success)]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </td>

                    <td className="px-2.5 py-2.5 whitespace-nowrap">
                      <PortalPasswordCell
                        kind="gst"
                        id={company.id}
                        hasPassword={!!company.hasPortalPassword}
                      />
                    </td>

                    <td className="px-2.5 py-2.5 font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                      {company.phone || '—'}
                    </td>

                    <td className="px-2.5 py-2.5 font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                      {company.referenceNumber || '—'}
                    </td>

                    <td className="px-2.5 py-2.5 text-[11px] text-[var(--muted)] max-w-[180px]">
                      <span className="truncate block" title={company.remark}>
                        {company.remark || '—'}
                      </span>
                    </td>

                    <td className="px-2.5 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenMonthlyFiling(company)}
                        className="text-[11px] font-semibold text-[var(--blue-500)] hover:text-[var(--ink)] hover:underline cursor-pointer text-left"
                      >
                        {companyMonths.length === 0 ? (
                          '+ Add Month'
                        ) : (
                          <span className="inline-flex flex-col items-start gap-0.5">
                            <span>
                              {!showAllMonths && activeMonth
                                ? `${shortMonthLabel(activeMonth)} billed`
                                : `${companyMonths.length} ${
                                    companyMonths.length === 1
                                      ? 'Month'
                                      : 'Months'
                                  }`}{' '}
                              · ₹{formatPlainNumber(visibleBilled)}
                            </span>
                            {!showAllMonths &&
                            Math.abs(totals.totalBilled - visibleBilled) >
                              0.009 ? (
                              <span className="text-[10px] font-medium text-[var(--muted)] no-underline">
                                Company billed ₹
                                {formatPlainNumber(totals.totalBilled)}
                              </span>
                            ) : null}
                          </span>
                        )}
                      </button>
                    </td>

                    <td className="px-2.5 py-2.5 text-right font-mono text-xs font-semibold text-[var(--success)] tabular-nums whitespace-nowrap">
                      <div>₹{formatPlainNumber(totals.totalReceived)}</div>
                      {totals.unallocatedReceived > 0 && (
                        <div className="text-[10px] font-medium text-[var(--muted)] whitespace-normal">
                          {GST_UNALLOCATED_LABEL} ₹
                          {formatPlainNumber(totals.unallocatedReceived)}
                        </div>
                      )}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                        totals.outstandingTotal > 0
                          ? 'text-[var(--blue-500)]'
                          : 'text-[var(--ink)]'
                      }`}
                    >
                      <div className="inline-flex flex-col items-end gap-1">
                        <span>
                          ₹{formatPlainNumber(totals.outstandingTotal)}
                        </span>
                        {totals.unallocatedReceived > 0 && (
                          <div
                            className="text-[10px] font-medium text-[var(--muted)] whitespace-normal no-underline"
                            title={GST_OUTSTANDING_UNALLOCATED_EXPLAIN}
                          >
                            Incl. unallocated in company total
                          </div>
                        )}
                      </div>
                    </td>

                    {customColumns.map((d) => {
                      const v = customFields.valuesFor('gst_company', company.id)?.[d.id];
                      const text = v === undefined ? '' : formatCustomValue(d, v);
                      return (
                        <td
                          key={d.id}
                          className={`px-2.5 py-2.5 text-[11px] text-[var(--ink)] whitespace-nowrap ${isNumericType(d.fieldType) ? 'text-right font-mono tabular-nums' : ''}`}
                          title={text || undefined}
                        >
                          <span className="block max-w-[220px] truncate">{text || '—'}</span>
                        </td>
                      );
                    })}

                    <td className="relative z-10 has-[[aria-expanded=true]]:z-50 px-3 py-2.5 text-right whitespace-nowrap overflow-visible">
                      <CompanyRowMenu
                        onEditDetails={() => onEditCompany(company)}
                        onViewHistory={() => onViewHistory(company)}
                        onDelete={() => onDeleteCompany(company.id)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
      )}
      </LedgerScrollArea>
    </div>
  );
}
