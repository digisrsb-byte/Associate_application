import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  FilePenLine,
  LayoutGrid,
  Plus,
} from 'lucide-react';
import type { ClientRecord, FilingRecord } from '../types/ledger.ts';
import {
  computeBalance,
  extractYearOrderKey,
  formatDisplayDate,
  formatPlainNumber,
  getNextAssessmentYear,
  sortAssessmentYears,
} from '../utils/ledgerUtils.ts';
import {
  canShowItAllYearsControl,
  filterItAllData,
  itAllDataPeriodLabel,
} from '../utils/itAllDataFilter.ts';
import { PortalPasswordCell } from './PortalPasswordCell.tsx';
import { CompanyRowMenu } from './CompanyRowMenu.tsx';
import { TopPeriodNavigator } from './shared/PeriodNavigator.tsx';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';
import { TABLE_FOCUS_RING } from './shared/tableStyles.ts';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';
import { ItClientMobileList } from './mobile/ItClientMobileList.tsx';
import type { ItQuickEditFocus } from '../types/itUi.ts';
import { PaymentStatusFilterChips } from './shared/PaymentStatusFilterChips.tsx';
import {
  classifyItFilingsStatus,
  type PaymentStatusFilter,
} from '../utils/paymentStatusUi.ts';
import { useCustomFields } from './customFields/CustomFieldsContext.tsx';
import { useCustomColumnPrefs } from './customFields/useCustomColumnPrefs.ts';
import { CustomTableToolbar } from './customFields/CustomTableToolbar.tsx';
import { CustomFieldsDetails } from './customFields/CustomFieldsDetails.tsx';
import {
  formatCustomValue,
  hasActiveCustomFilters,
  isFilterActive,
  isNumericType,
  matchesCustomFilters,
  resolveTableColumns,
  type CustomFilters,
} from '../customFields/clientHelpers.ts';

export type ItAllDataScopedTotals = {
  clientCount: number;
  totalReceived: number;
  outstandingTotal: number;
  rowCount: number;
};

interface SimpleClientTableProps {
  clients: ClientRecord[];
  availableYears: string[];
  /** Year to open on instead of the current one (e.g. from the dashboard). */
  initialYear?: string | null;
  /** Shared details selection (list click + PAN search). */
  selectedClientId?: string | null;
  /** Open the common client details view (same as PAN search). */
  onSelectClient: (client: ClientRecord) => void;
  /** Return to main All Data list. */
  onClearClientSelection?: () => void;
  onEditClient: (client: ClientRecord) => void;
  onViewHistory: (client: ClientRecord) => void;
  onDeleteClient: (clientId: string) => Promise<void>;
  onSaveFiling: (clientId: string, filing: FilingRecord) => Promise<void>;
  onDeleteFiling: (clientId: string, year: string) => Promise<void>;
  onOpenQuickEdit: (
    client: ClientRecord,
    year: string,
    existing?: FilingRecord,
    focus?: ItQuickEditFocus
  ) => void;
  onAddClientClick: () => void;
  /** Next assessment year label to create (e.g. AY 2027-28). */
  suggestedNextYear: string;
  /** Persist a new year column on the ledger, then UI can switch to it. */
  onAddYearColumn: (yearLabel: string) => Promise<void>;
  /** Open Filling form for this client's next assessment year. */
  onStartFilling: (client: ClientRecord) => void | Promise<void>;
  /** Notifies parent when year-filter totals change (All Data strip). */
  onScopedTotalsChange?: (totals: ItAllDataScopedTotals) => void;
}

function resolveCurrentAssessmentYear(years: string[], now = new Date()): string {
  if (years.length === 0) return '';
  const month = now.getMonth();
  const year = now.getFullYear();
  const startYear = month >= 3 ? year : year - 1;
  const target = `AY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  if (years.includes(target)) return target;

  const targetKey = extractYearOrderKey(target);
  const sorted = [...years].sort(
    (a, b) => extractYearOrderKey(a) - extractYearOrderKey(b) || a.localeCompare(b)
  );
  const candidates = sorted.filter((y) => extractYearOrderKey(y) <= targetKey);
  if (candidates.length > 0) return candidates[candidates.length - 1];
  return sorted[sorted.length - 1];
}

function shortAyLabel(year: string): string {
  const match = year.match(/(\d{4})\s*[-/]\s*(\d{2})/);
  if (match) return `${match[1].slice(2)}-${match[2]}`;
  return year.replace(/^AY\s+/i, '');
}

function receiptPct(fees: number, received: number): string {
  if (fees <= 0) return '—';
  return `${Math.round((received / fees) * 100)}%`;
}

function nextFillingYear(
  client: ClientRecord,
  availableYears: string[]
): string {
  const clientYears = sortAssessmentYears(Object.keys(client.filings || {}));
  return getNextAssessmentYear(
    clientYears.length ? clientYears : availableYears
  );
}

const focusRing = TABLE_FOCUS_RING;

export function SimpleClientTable({
  clients,
  availableYears,
  initialYear = null,
  selectedClientId = null,
  onSelectClient,
  onClearClientSelection,
  onEditClient,
  onViewHistory,
  onDeleteClient,
  onSaveFiling: _onSaveFiling,
  onDeleteFiling,
  onOpenQuickEdit,
  onAddClientClick,
  suggestedNextYear,
  onAddYearColumn,
  onStartFilling,
  onScopedTotalsChange,
}: SimpleClientTableProps) {
  void _onSaveFiling;
  const isCompact = useIsCompactLayout();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showAllYears, setShowAllYears] = useState(false);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const yearMenuRef = useRef<HTMLDivElement | null>(null);
  const [paymentStatusFilter, setPaymentStatusFilter] =
    useState<PaymentStatusFilter>('all');
  const [addingYear, setAddingYear] = useState(false);
  const [focusClientId, setFocusClientId] = useState<string | null>(null);
  const [pendingYear, setPendingYear] = useState<string | null>(null);
  const [fillingBusyId, setFillingBusyId] = useState<string | null>(null);

  const sortedYears = useMemo(
    () => sortAssessmentYears(availableYears),
    [availableYears]
  );

  const currentYear = useMemo(
    () => resolveCurrentAssessmentYear(sortedYears),
    [sortedYears]
  );

  const [selectedYear, setSelectedYear] = useState(
    initialYear && sortedYears.includes(initialYear) ? initialYear : currentYear
  );

  useEffect(() => {
    if (pendingYear && sortedYears.includes(pendingYear)) {
      setSelectedYear(pendingYear);
      setPendingYear(null);
      return;
    }
    if (pendingYear) return;
    if (!selectedYear || !sortedYears.includes(selectedYear)) {
      setSelectedYear(currentYear || sortedYears[sortedYears.length - 1] || '');
    }
  }, [sortedYears, currentYear, selectedYear, pendingYear]);

  const activeYear = sortedYears.includes(selectedYear)
    ? selectedYear
    : pendingYear || currentYear || sortedYears[sortedYears.length - 1] || '';

  const activeYearIndex = sortedYears.indexOf(activeYear);
  const canGoPrev = activeYearIndex > 0;
  const canGoNext =
    activeYearIndex >= 0 && activeYearIndex < sortedYears.length - 1;
  const isViewingCurrent = activeYear === currentYear;

  const yearsNewestFirst = useMemo(
    () => [...sortedYears].reverse(),
    [sortedYears]
  );

  const yearsWithDue = useMemo(() => {
    const due = new Set<string>();
    for (const year of sortedYears) {
      for (const client of clients) {
        const f = client.filings?.[year];
        if (f && (Number(f.balance) || 0) > 0) {
          due.add(year);
          break;
        }
      }
    }
    return due;
  }, [clients, sortedYears]);

  // Main screen = 0 or 2+ clients. Individual = exactly one (e.g. PAN search).
  const singleClientSelected = canShowItAllYearsControl(clients.length);

  // Leaving individual client → main: drop All Years, keep Current FY only.
  useEffect(() => {
    if (!singleClientSelected && showAllYears) {
      setShowAllYears(false);
    }
  }, [singleClientSelected, showAllYears]);

  const visibleYearsForStatus = useMemo(() => {
    if (showAllYears && singleClientSelected) return sortedYears;
    return activeYear ? [activeYear] : [];
  }, [showAllYears, singleClientSelected, sortedYears, activeYear]);

  // Custom fields: informational columns/filters only (never part of any total).
  const customFields = useCustomFields();
  const clientDefs = useMemo(
    () => (customFields.available ? customFields.activeFor('it_client') : []),
    [customFields]
  );
  const filingDefs = useMemo(
    () => (customFields.available ? customFields.activeFor('it_filing') : []),
    [customFields]
  );
  const allCustomDefs = useMemo(() => [...clientDefs, ...filingDefs], [clientDefs, filingDefs]);
  const columnPrefs = useCustomColumnPrefs('it_client');
  const customColumns = useMemo(
    () => resolveTableColumns(allCustomDefs, columnPrefs.prefs),
    [allCustomDefs, columnPrefs.prefs]
  );
  const [customFilters, setCustomFilters] = useState<CustomFilters>({});
  const customFiltersActive = hasActiveCustomFilters(customFilters);

  const statusFilteredClients = useMemo(() => {
    const byStatus =
      paymentStatusFilter === 'all'
        ? clients
        : clients.filter((c) => {
            const filings = visibleYearsForStatus
              .map((y) => c.filings?.[y])
              .filter(Boolean) as FilingRecord[];
            return classifyItFilingsStatus(filings) === paymentStatusFilter;
          });
    if (!customFiltersActive) return byStatus;
    const filingFilterActive = filingDefs.some((d) => isFilterActive(customFilters[d.id]));
    return byStatus.filter((c) => {
      if (!matchesCustomFilters(clientDefs, customFields.valuesFor('it_client', c.id), customFilters)) return false;
      if (!filingFilterActive) return true;
      // Filing-level filters must all match within ONE filing of the viewed period.
      return visibleYearsForStatus.some(
        (y) =>
          !!c.filings?.[y] &&
          matchesCustomFilters(filingDefs, customFields.valuesFor('it_filing', c.id, y), customFilters)
      );
    });
  }, [
    clients,
    paymentStatusFilter,
    visibleYearsForStatus,
    customFiltersActive,
    customFilters,
    clientDefs,
    filingDefs,
    customFields,
  ]);

  const filtered = useMemo(
    () =>
      filterItAllData({
        clients: statusFilteredClients,
        showAllYears,
        activeYear,
      }),
    [statusFilteredClients, showAllYears, activeYear]
  );

  const listClients = filtered.scopedClients;
  const classicRows = filtered.rows;
  const scopedTotals = filtered.totals;
  const effectiveShowAllYears = filtered.effectiveShowAllYears;
  const selectedClient = filtered.selectedClient;

  useEffect(() => {
    onScopedTotalsChange?.({
      clientCount: scopedTotals.clientCount,
      totalReceived: scopedTotals.totalReceived,
      outstandingTotal: scopedTotals.outstandingTotal,
      rowCount: scopedTotals.rowCount,
    });
  }, [scopedTotals, onScopedTotalsChange]);

  const selectedNextYear = selectedClient
    ? nextFillingYear(selectedClient, sortedYears)
    : '';

  const periodLabel = itAllDataPeriodLabel({
    effectiveShowAllYears,
    activeYear,
    clientName: selectedClient?.name,
  });

  const runFilling = async (client: ClientRecord) => {
    setFillingBusyId(client.id);
    try {
      await onStartFilling(client);
    } finally {
      setFillingBusyId(null);
    }
  };

  useEffect(() => {
    if (!yearMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!yearMenuRef.current?.contains(event.target as Node)) {
        setYearMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setYearMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [yearMenuOpen]);

  const goPrev = () => {
    if (!canGoPrev) return;
    setShowAllYears(false);
    setSelectedYear(sortedYears[activeYearIndex - 1]);
    setYearMenuOpen(false);
  };

  const goNext = () => {
    if (!canGoNext) return;
    setShowAllYears(false);
    setSelectedYear(sortedYears[activeYearIndex + 1]);
    setYearMenuOpen(false);
  };

  const backToCurrent = () => {
    setShowAllYears(false);
    setSelectedYear(currentYear);
    setYearMenuOpen(false);
  };

  const onYearSelect = (year: string) => {
    if (!year) return;
    setShowAllYears(false);
    setSelectedYear(year);
    setYearMenuOpen(false);
  };

  const openYearForFill = async (yearLabel: string, clientId?: string) => {
    const year = yearLabel.trim();
    if (!year) return;
    setAddingYear(true);
    try {
      setPendingYear(year);
      setShowAllYears(false);
      setSelectedYear(year);
      setYearMenuOpen(false);
      if (!sortedYears.includes(year)) {
        await onAddYearColumn(year);
      }
      if (clientId) {
        setFocusClientId(clientId);
        window.setTimeout(() => {
          document
            .querySelector(`[id^="it-row-${clientId}-"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 250);
        window.setTimeout(() => setFocusClientId(null), 4000);
      }
    } finally {
      setAddingYear(false);
    }
  };

  const handleAddNextYearData = () => {
    const next =
      suggestedNextYear ||
      getNextAssessmentYear(
        sortedYears.length ? sortedYears : activeYear ? [activeYear] : []
      );
    void openYearForFill(next);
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
          Start IT Filling
        </h2>
        <p className="mt-1.5 text-sm text-[var(--muted)] max-w-md mx-auto">
          Add a client (Name, PAN, Mobile), then search PAN →{' '}
          <span className="font-semibold text-[var(--ink)]">Filling</span> for
          that year. Import Excel anytime from Import / Export.
        </p>
        <button
          type="button"
          onClick={onAddClientClick}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-xl transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add First Client</span>
        </button>
      </div>
    );
  }

  const yearDropdown = (
    <div className="relative" ref={yearMenuRef}>
      <button
        type="button"
        onClick={() => setYearMenuOpen((open) => !open)}
        aria-expanded={yearMenuOpen}
        aria-haspopup="listbox"
        className={`inline-flex items-center gap-1.5 pl-4 pr-3 py-2 rounded-full bg-[var(--primary)] text-white text-xs font-bold font-mono min-h-8 cursor-pointer shadow-sm ${focusRing}`}
      >
        <span>
          {effectiveShowAllYears
            ? 'All years'
            : shortAyLabel(activeYear) || '—'}
        </span>
        <ChevronDown className="w-3.5 h-3.5" />
      </button>

      {yearMenuOpen && (
        <div
          role="listbox"
          aria-label="Assessment years"
          className="absolute left-0 top-[calc(100%+6px)] z-40 w-[200px] rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-card overflow-hidden"
        >
          {singleClientSelected ? (
            <button
              type="button"
              onClick={() => {
                setShowAllYears(true);
                setYearMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--frost-100)] border-b border-[var(--line)] cursor-pointer ${focusRing}`}
              title="Show every year for this client only"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-[var(--muted)]" />
              <span>All years</span>
            </button>
          ) : null}

          <div className="max-h-64 overflow-y-auto py-1.5 px-1.5">
            {yearsNewestFirst.map((year) => {
              const selected = !effectiveShowAllYears && year === activeYear;
              const isNow = year === currentYear;
              const hasDue = yearsWithDue.has(year);
              return (
                <button
                  key={year}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => onYearSelect(year)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs font-bold font-mono cursor-pointer ${focusRing} ${
                    selected
                      ? 'bg-[var(--primary)] text-white'
                      : 'text-[var(--ink)] hover:bg-[var(--frost-100)]'
                  }`}
                >
                  <span>
                    {shortAyLabel(year)}
                    {isNow ? ' · now' : ''}
                  </span>
                  {hasDue && (
                    <span
                      className="w-2 h-2 rounded-full bg-[var(--danger)] shrink-0"
                      aria-label="Has outstanding balance"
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
    <div className="bg-[var(--card)] rounded-2xl border border-white shadow-card overflow-hidden flex flex-col flex-1 min-h-0">
      <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--frost-100)] space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {selectedClientId && onClearClientSelection ? (
              <button
                type="button"
                onClick={onClearClientSelection}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] text-xs font-semibold hover:bg-[var(--frost-100)] cursor-pointer min-h-8 ${focusRing}`}
                title="Back to all clients"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                All clients
              </button>
            ) : null}
            <TopPeriodNavigator
              layout="split"
              canPrev={canGoPrev}
              canNext={canGoNext}
              showAll={effectiveShowAllYears}
              isViewingCurrent={isViewingCurrent}
              onPrev={goPrev}
              onNext={goNext}
              onCurrent={backToCurrent}
              onShowAll={() => {
                if (!singleClientSelected) return;
                setShowAllYears(true);
                setYearMenuOpen(false);
              }}
              prevAriaLabel="Previous year"
              nextAriaLabel="Next year"
              allLabel="All years"
              periodSlot={yearDropdown}
              showAllControl={singleClientSelected}
            />
          </div>
          <button
            type="button"
            disabled={addingYear}
            onClick={handleAddNextYearData}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--card)] text-[var(--ink)] text-xs font-semibold hover:bg-[var(--frost-100)] cursor-pointer disabled:opacity-60"
            title={`Create year ${suggestedNextYear || 'next'} in the year list`}
          >
            <Plus className="w-3.5 h-3.5" />
            {addingYear
              ? 'Opening…'
              : `Add year ${shortAyLabel(suggestedNextYear) || 'next'}`}
          </button>
        </div>
        <PaymentStatusFilterChips
          value={paymentStatusFilter}
          onChange={setPaymentStatusFilter}
        />
        <CustomTableToolbar
          defs={allCustomDefs}
          prefs={columnPrefs.prefs}
          onPrefsChange={columnPrefs.setPrefs}
          onPrefsReset={columnPrefs.reset}
          filters={customFilters}
          onFiltersChange={setCustomFilters}
        />
        <p className="text-[11px] text-[var(--muted)]">
          Period:{' '}
          <span className="font-semibold text-[var(--ink)]">{periodLabel}</span>
          {' · '}
          {singleClientSelected
            ? selectedClient?.name || '1 client'
            : `${listClients.length} client${listClients.length === 1 ? '' : 's'}`}
          {' · '}
          {classicRows.length} row{classicRows.length === 1 ? '' : 's'}
          {' · '}
          Received ₹{formatPlainNumber(scopedTotals.totalReceived)}
          {' · '}
          Outstanding ₹{formatPlainNumber(scopedTotals.outstandingTotal)}
          {singleClientSelected
            ? '. Same details view via list click or PAN search · Current / All Years.'
            : '. Main list · Current FY. Click a client or search PAN for details.'}
        </p>

        {selectedClient ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-[var(--blue-500)]/35 bg-[var(--card)] px-4 py-3 shadow-sm">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--blue-500)]">
                {effectiveShowAllYears ? 'Client · all years' : 'Ready to fill'}
              </p>
              <p className="font-display text-sm font-bold text-[var(--ink)] truncate">
                {selectedClient.name}
              </p>
              <p className="font-mono text-[11px] text-[var(--muted)] truncate">
                PAN {selectedClient.pan}
                {selectedClient.phone ? ` · ${selectedClient.phone}` : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={fillingBusyId === selectedClient.id}
              onClick={() => void runFilling(selectedClient)}
              className="inline-flex min-h-11 items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--blue-500)] text-white text-sm font-bold hover:bg-[var(--primary-hover)] cursor-pointer disabled:opacity-60 shrink-0"
            >
              <FilePenLine className="w-4 h-4" />
              {fillingBusyId === selectedClient.id
                ? 'Opening…'
                : `Filling · ${shortAyLabel(selectedNextYear) || 'next year'}`}
            </button>
          </div>
        ) : null}
        {selectedClient ? (
          <CustomFieldsDetails
            entityType="it_client"
            parentKey={selectedClient.id}
            title="Client custom fields"
            className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3"
          />
        ) : null}
      </div>

      <LedgerScrollArea className="flex-1 min-h-0">
        {listClients.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-[var(--muted)]">
            No clients match the selected period and payment status.
          </div>
        ) : effectiveShowAllYears && classicRows.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-[var(--muted)]">
            No yearly fillings
            {selectedClient ? ` for ${selectedClient.name}` : ''} yet. Use{' '}
            <span className="font-semibold text-[var(--ink)]">Filling</span> to
            add the first year.
          </div>
        ) : isCompact ? (
          <ItClientMobileList
            clients={listClients}
            availableYears={availableYears}
            showAllYears={effectiveShowAllYears}
            activeYear={activeYear}
            selectedClientId={selectedClientId ?? selectedClient?.id ?? null}
            onSelectClient={onSelectClient}
            onEditClient={onEditClient}
            onViewHistory={onViewHistory}
            onDeleteClient={onDeleteClient}
            onDeleteFiling={onDeleteFiling}
            onOpenQuickEdit={onOpenQuickEdit}
            onStartFilling={runFilling}
            fillingBusyId={fillingBusyId}
            customColumns={customColumns}
          />
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[var(--navy-900)] text-white text-[11px]">
                <th className="pl-2.5 pr-1 py-3 font-medium whitespace-nowrap">Sl n</th>
                {effectiveShowAllYears ? (
                  <th className="px-2 py-3 font-medium whitespace-nowrap">Year</th>
                ) : null}
                <th className="px-2 py-3 font-medium whitespace-nowrap">Name</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Pan</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Passwards</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Filing da</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Mob No</th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">Amou</th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">Receiv</th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">Balanc</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Bank/Ca</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Date</th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">%</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Rferenc</th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">Company Name</th>
                {customColumns.map((d) => (
                  <th
                    key={d.id}
                    className={`px-2 py-3 font-medium whitespace-nowrap ${isNumericType(d.fieldType) ? 'text-right' : ''}`}
                    title={d.entityType === 'it_filing' ? `${d.label} (per assessment year)` : `${d.label} (client)`}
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
              {classicRows.map(({ client, year, filing, sl }) => {
                const yr = year || activeYear;
                const fees = Math.max(0, Number(filing?.fees) || 0);
                const received = Math.max(0, Number(filing?.received) || 0);
                const balance = filing
                  ? typeof filing.balance === 'number'
                    ? Math.max(0, filing.balance)
                    : computeBalance(fees, received)
                  : 0;
                const isSelected = selectedClient?.id === client.id;
                return (
                  <Fragment key={`${client.id}::${yr || 'none'}`}>
                    <tr
                      id={`it-row-${client.id}-${yr}`}
                      className={`group ledger-row-motion hover:bg-[var(--frost-100)] ${
                        isSelected || focusClientId === client.id
                          ? 'bg-[var(--frost-100)] ring-1 ring-[var(--blue-500)]/40'
                          : ''
                      }`}
                    >
                      <td className="pl-2.5 pr-1 py-2.5 font-mono text-[11px] text-[var(--muted)] tabular-nums whitespace-nowrap">
                        {sl}
                      </td>
                      {effectiveShowAllYears ? (
                        <td className="px-2 py-2.5 font-mono text-[11px] font-semibold text-[var(--ink)] whitespace-nowrap">
                          {yr || '—'}
                        </td>
                      ) : null}
                      <td className="px-2 py-2.5 font-medium text-[var(--ink)] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectClient(client)}
                          className="hover:text-[var(--blue-500)] hover:underline text-left cursor-pointer"
                          title="Open client details (same as PAN search)"
                        >
                          {client.name}
                        </button>
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--ink)]">
                          <span>{client.pan}</span>
                          <button
                            type="button"
                            onClick={() => copyValue(`pan-${client.id}`, client.pan)}
                            className="p-0.5 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                            title="Copy PAN"
                          >
                            {copiedKey === `pan-${client.id}` ? (
                              <Check className="w-3 h-3 text-[var(--success)]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        <PortalPasswordCell
                          kind="it"
                          id={client.id}
                          hasPassword={!!client.hasPortalPassword}
                        />
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                        {filing?.filingDate
                          ? formatDisplayDate(filing.filingDate)
                          : '—'}
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                        {filing?.mobile || client.phone || '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {filing ? `₹${formatPlainNumber(fees)}` : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {filing ? `₹${formatPlainNumber(received)}` : '—'}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                          balance > 0
                            ? 'text-[var(--blue-500)]'
                            : 'text-[var(--ink)]'
                        }`}
                      >
                        {filing ? `₹${formatPlainNumber(balance)}` : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-[11px] text-[var(--muted)] whitespace-nowrap">
                        {filing?.paymentType || '—'}
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                        {filing?.paymentReceiveDate
                          ? formatDisplayDate(filing.paymentReceiveDate)
                          : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-[11px] text-[var(--muted)] tabular-nums whitespace-nowrap">
                        {filing ? receiptPct(fees, received) : '—'}
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                        {filing?.reference || client.referenceNumber || '—'}
                      </td>
                      <td
                        className="px-2 py-2.5 text-[11px] text-[var(--ink)] whitespace-nowrap"
                        title={filing?.companyName || undefined}
                      >
                        <span className="block max-w-[220px] truncate">
                          {filing?.companyName || '—'}
                        </span>
                      </td>
                      {customColumns.map((d) => {
                        const v =
                          d.entityType === 'it_filing'
                            ? filing
                              ? customFields.valuesFor('it_filing', client.id, yr)?.[d.id]
                              : undefined
                            : customFields.valuesFor('it_client', client.id)?.[d.id];
                        const text = v === undefined ? '' : formatCustomValue(d, v);
                        return (
                          <td
                            key={d.id}
                            className={`px-2 py-2.5 text-[11px] text-[var(--ink)] whitespace-nowrap ${isNumericType(d.fieldType) ? 'text-right font-mono tabular-nums' : ''}`}
                            title={text || undefined}
                          >
                            <span className="block max-w-[220px] truncate">{text || '—'}</span>
                          </td>
                        );
                      })}
                      <td className="px-2.5 py-2.5 text-right whitespace-nowrap overflow-visible">
                        <CompanyRowMenu
                          onEditDetails={() => onEditClient(client)}
                          onViewHistory={() => onViewHistory(client)}
                          onDelete={() => onDeleteClient(client.id)}
                          deleteLabel="Delete Client"
                        />
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </LedgerScrollArea>

    </div>
  );
}
