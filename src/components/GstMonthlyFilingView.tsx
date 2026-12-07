import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, FilePenLine, LayoutGrid } from 'lucide-react';
import type { GstClientRecord, GstMonthlyFiling } from '../types/ledger.ts';
import {
  extractMonthOrderKey,
  formatPlainNumber,
  getNextGstMonth,
  sortGstMonths,
} from '../utils/ledgerUtils.ts';
import { gstFilingDeleteWarning } from '../utils/gstCopy.ts';
import { CompanyRowMenu } from './CompanyRowMenu.tsx';
import { TopPeriodNavigator } from './shared/PeriodNavigator.tsx';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';
import { TABLE_FOCUS_RING } from './shared/tableStyles.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';
import { useCustomColumnPrefs } from './customFields/useCustomColumnPrefs.ts';
import { CustomTableToolbar } from './customFields/CustomTableToolbar.tsx';
import { CustomFieldsDetails } from './customFields/CustomFieldsDetails.tsx';
import {
  formatCustomValue,
  hasActiveCustomFilters,
  isNumericType,
  matchesCustomFilters,
  resolveTableColumns,
  type CustomFilters,
} from '../customFields/clientHelpers.ts';

export interface GstMonthlyFilingViewProps {
  company: GstClientRecord;
  availableMonths: string[];
  onBack: () => void;
  onDeleteFiling: (companyId: string, month: string) => Promise<void>;
  onOpenQuickEdit: (
    company: GstClientRecord,
    month: string,
    existing?: GstMonthlyFiling,
    focus?: 'charges' | 'payment'
  ) => void;
}

const focusRing = TABLE_FOCUS_RING;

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

function calendarGstMonth(now = new Date()): string {
  return `${MONTH_SHORT[now.getMonth()]} ${now.getFullYear()}`;
}

/** Prefer exact calendar month; else nearest past month in the list. */
function resolveCurrentGstMonth(months: string[], now = new Date()): string {
  if (months.length === 0) return calendarGstMonth(now);
  const target = calendarGstMonth(now);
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

/**
 * Selected-company GST Monthly Filing — IT-style company name card,
 * Current Month / All Months filters, and compact month table.
 */
export function GstMonthlyFilingView({
  company,
  availableMonths,
  onBack,
  onDeleteFiling,
  onOpenQuickEdit,
}: GstMonthlyFilingViewProps) {
  /** Current Month selected by default. */
  const isCompact = useIsCompactLayout();
  const [showAllMonths, setShowAllMonths] = useState(false);
  const [monthMenuOpen, setMonthMenuOpen] = useState(false);
  const monthMenuRef = useRef<HTMLDivElement | null>(null);

  const companyMonths = useMemo(() => {
    return sortGstMonths(Object.keys(company.filings || {})).filter((m) =>
      availableMonths.length === 0 ? true : availableMonths.includes(m)
    );
  }, [company.filings, availableMonths]);

  const periodMonths = useMemo(() => {
    if (availableMonths.length > 0) return sortGstMonths(availableMonths);
    return companyMonths;
  }, [availableMonths, companyMonths]);

  const currentMonth = useMemo(
    () => resolveCurrentGstMonth(periodMonths),
    [periodMonths]
  );

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);

  useEffect(() => {
    if (!selectedMonth || !periodMonths.includes(selectedMonth)) {
      setSelectedMonth(
        currentMonth || periodMonths[periodMonths.length - 1] || ''
      );
    }
  }, [periodMonths, currentMonth, selectedMonth]);

  const activeMonth = periodMonths.includes(selectedMonth)
    ? selectedMonth
    : currentMonth || periodMonths[periodMonths.length - 1] || '';

  const activeMonthIndex = periodMonths.indexOf(activeMonth);
  const canGoPrev = activeMonthIndex > 0;
  const canGoNext =
    activeMonthIndex >= 0 && activeMonthIndex < periodMonths.length - 1;
  const isViewingCurrent = activeMonth === currentMonth;

  const monthsNewestFirst = useMemo(
    () => [...periodMonths].reverse(),
    [periodMonths]
  );

  // Custom fields: informational per-month columns/filters only (never part of any total).
  const customFields = useCustomFields();
  const monthDefs = useMemo(
    () => (customFields.available ? customFields.activeFor('gst_filing') : []),
    [customFields]
  );
  const columnPrefs = useCustomColumnPrefs('gst_filing');
  const customColumns = useMemo(
    () => resolveTableColumns(monthDefs, columnPrefs.prefs),
    [monthDefs, columnPrefs.prefs]
  );
  const [customFilters, setCustomFilters] = useState<CustomFilters>({});

  const monthRows = useMemo(() => {
    let rows: string[];
    if (showAllMonths) rows = companyMonths;
    else if (!activeMonth) rows = [];
    else rows = companyMonths.includes(activeMonth) ? [activeMonth] : [];
    if (!hasActiveCustomFilters(customFilters)) return rows;
    return rows.filter((m) =>
      matchesCustomFilters(monthDefs, customFields.valuesFor('gst_filing', company.id, m), customFilters)
    );
  }, [showAllMonths, companyMonths, activeMonth, customFilters, monthDefs, customFields, company.id]);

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
    setSelectedMonth(periodMonths[activeMonthIndex - 1]);
    setMonthMenuOpen(false);
  };

  const goNext = () => {
    if (!canGoNext) return;
    setShowAllMonths(false);
    setSelectedMonth(periodMonths[activeMonthIndex + 1]);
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

  const suggestNextMonth = () => {
    const existing = sortGstMonths(Object.keys(company.filings || {}));
    if (!showAllMonths && activeMonth && !company.filings?.[activeMonth]) {
      return activeMonth;
    }
    return getNextGstMonth(
      existing.length > 0 ? existing : availableMonths.slice(0, -1)
    );
  };

  const openAddFiling = () => {
    onOpenQuickEdit(company, suggestNextMonth(), undefined, 'charges');
  };

  const periodLabel = showAllMonths
    ? 'All months'
    : activeMonth || 'Current month';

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
              const hasFiling = Boolean(company.filings?.[month]);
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
                  {hasFiling ? (
                    <span
                      className="w-2 h-2 rounded-full bg-[var(--danger)] shrink-0"
                      aria-label="Has filing"
                    />
                  ) : null}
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
        // Desktop: fill the shell, months table scrolls inside. Compact: natural height, the page scrolls.
        isCompact ? 'shrink-0' : 'flex-1 min-h-0'
      }`}
    >
      <div className="px-4 py-2.5 border-b border-[var(--line)] bg-[var(--frost-100)] space-y-2 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] text-xs font-semibold hover:bg-[var(--frost-100)] cursor-pointer min-h-8 ${focusRing}`}
          title="Back to GST All Data"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All companies
        </button>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-[var(--blue-500)]/35 bg-[var(--card)] px-4 py-3 shadow-sm">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--blue-500)]">
              Company Name
            </p>
            <p className="font-display text-sm font-bold text-[var(--ink)] truncate">
              {company.companyName || '—'}
            </p>
          </div>
          <button
            type="button"
            onClick={openAddFiling}
            className="inline-flex min-h-11 items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--blue-500)] text-white text-sm font-bold hover:bg-[var(--primary-hover)] cursor-pointer shrink-0"
          >
            <FilePenLine className="w-4 h-4" />
            Add filing · {suggestNextMonth()}
          </button>
        </div>

        <CustomFieldsDetails
          entityType="gst_company"
          parentKey={company.id}
          title="Company custom fields"
          className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3"
        />

        <div className="flex flex-wrap items-center gap-2 min-w-0">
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
            showAllControl
          />
        </div>
        <CustomTableToolbar
          defs={monthDefs}
          prefs={columnPrefs.prefs}
          onPrefsChange={columnPrefs.setPrefs}
          onPrefsReset={columnPrefs.reset}
          filters={customFilters}
          onFiltersChange={setCustomFilters}
        />
        <p className="text-[11px] text-[var(--muted)]">
          Monthly Filing ·{' '}
          <span className="font-semibold text-[var(--ink)]">{periodLabel}</span>
          {' · '}
          {monthRows.length === 1 ? '1 row' : `${monthRows.length} rows`}
        </p>
      </div>

      <LedgerScrollArea
        axis={isCompact ? 'x' : 'both'}
        className={isCompact ? '' : 'flex-1 min-h-0'}
      >
          {monthRows.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-[var(--muted)]">
              {showAllMonths ? (
                <>
                  No monthly filings for {company.companyName} yet. Use{' '}
                  <span className="font-semibold text-[var(--ink)]">
                    Add filing
                  </span>{' '}
                  to create the first month.
                </>
              ) : (
                <>
                  No filing for{' '}
                  <span className="font-semibold text-[var(--ink)]">
                    {activeMonth || 'the current month'}
                  </span>
                  . Use{' '}
                  <span className="font-semibold text-[var(--ink)]">
                    Add filing
                  </span>{' '}
                  or switch to All months.
                </>
              )}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs min-w-[640px]">
              <thead className="sticky top-0 z-20">
                <tr className="bg-[var(--navy-900)] text-white text-[11px]">
                  <th className="pl-3 pr-2 py-3 font-medium whitespace-nowrap">
                    Company Name
                  </th>
                  <th className="px-2 py-3 font-medium whitespace-nowrap">
                    Month
                  </th>
                  <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                    Fees (₹)
                  </th>
                  <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                    Interest (₹)
                  </th>
                  <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                    Tax (₹)
                  </th>
                  {customColumns.map((d) => (
                    <th
                      key={d.id}
                      className={`px-2 py-3 font-medium whitespace-nowrap ${isNumericType(d.fieldType) ? 'text-right' : ''}`}
                      title={`${d.label} (per month)`}
                    >
                      {d.label}
                    </th>
                  ))}
                  <th className="px-2.5 py-3 font-medium text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {monthRows.map((month) => {
                  const f = company.filings[month];
                  if (!f) return null;
                  const fees = Math.max(0, Number(f.fees) || 0);
                  const interest = Math.max(0, Number(f.interest) || 0);
                  const tax = Math.max(0, Number(f.tax) || 0);
                  const payCount = Array.isArray(f.payments)
                    ? f.payments.length
                    : 0;
                  return (
                    <tr
                      key={month}
                      className="group ledger-row-motion hover:bg-[var(--frost-100)]"
                    >
                      <td className="pl-3 pr-2 py-2.5 font-medium text-[var(--ink)] whitespace-nowrap">
                        <span className="block max-w-[220px] truncate" title={company.companyName}>
                          {company.companyName || '—'}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 font-mono font-semibold text-[var(--ink)] whitespace-nowrap">
                        {month}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
                        {formatPlainNumber(fees)}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
                        {formatPlainNumber(interest)}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
                        {formatPlainNumber(tax)}
                      </td>
                      {customColumns.map((d) => {
                        const v = customFields.valuesFor('gst_filing', company.id, month)?.[d.id];
                        const text = v === undefined ? '' : formatCustomValue(d, v);
                        return (
                          <td
                            key={d.id}
                            className={`px-2 py-2.5 text-[var(--ink)] whitespace-nowrap ${isNumericType(d.fieldType) ? 'text-right font-mono tabular-nums' : ''}`}
                            title={text || undefined}
                          >
                            <span className="block max-w-[200px] truncate">{text || '—'}</span>
                          </td>
                        );
                      })}
                      <td className="relative z-10 has-[[aria-expanded=true]]:z-50 px-2.5 py-2.5 text-right whitespace-nowrap overflow-visible">
                        <CompanyRowMenu
                          editLabel="Edit"
                          deleteLabel="Remove filing"
                          deleteWarning={gstFilingDeleteWarning(payCount)}
                          title="Filing actions"
                          onEditDetails={() =>
                            onOpenQuickEdit(company, month, f, 'charges')
                          }
                          onDelete={() => onDeleteFiling(company.id, month)}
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
