import { useMemo, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import type { ClientRecord, FilingRecord } from '../types/ledger.ts';
import {
  computeBalance,
  formatDisplayDate,
  formatPlainNumber,
  sortAssessmentYears,
} from '../utils/ledgerUtils.ts';
import {
  classifyPaymentStatus,
  paymentStatusClassName,
  paymentStatusLabel,
  type PaymentStatusKind,
} from '../utils/paymentStatusUi.ts';
import { TABLE_FOCUS_RING, TABLE_PILL_BTN } from './shared/tableStyles.ts';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';

/** Exact search field classes from App IT All Data. */
export const IT_ALL_DATA_SEARCH_INPUT_CLASS =
  'w-full pl-9 pr-3 py-2.5 text-sm bg-[var(--card)] border border-[var(--line)] rounded-xl shadow-sm placeholder:text-[var(--sidebar-text)] focus:outline-none focus:ring-2 focus:ring-[var(--blue-500)]/30 focus:border-[var(--blue-500)] text-[var(--ink)]';

/** Same native select chrome as IT All Data pagination / card controls. */
export const SUMMARY_SORT_SELECT_CLASS = `rounded-xl border border-[var(--line)] bg-[var(--card)] px-2.5 py-2 text-xs font-semibold text-[var(--ink)] outline-none focus:border-[var(--blue-500)] shadow-sm ${TABLE_FOCUS_RING}`;

export function moneyPlain(n: number): string {
  return `₹${formatPlainNumber(Math.max(0, Math.round(n)))}`;
}

function ayShortLabel(ay: string): string {
  return ay.replace(/^AY\s*/i, '');
}

function ayCompactLabel(ay: string): string {
  const short = ayShortLabel(ay);
  const m = short.match(/(\d{2})\s*-\s*(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : short;
}

function filingBalanceAmount(f: FilingRecord): number {
  const fees = Number(f.fees) || 0;
  const received = Number(f.received) || 0;
  if (typeof f.balance === 'number' && !Number.isNaN(f.balance)) {
    return Math.max(0, f.balance);
  }
  return computeBalance(fees, received);
}

function yearPaymentStatus(
  filing: FilingRecord | undefined
): PaymentStatusKind {
  if (!filing) return 'no-billing';
  const billed = Number(filing.fees) || 0;
  const received = Number(filing.received) || 0;
  const outstanding = filingBalanceAmount(filing);
  return classifyPaymentStatus({ billed, received, outstanding });
}

/** Compact AY status indicators — reuses All Data payment-status classification. */
export function AyStatusStrip({
  years,
  client,
  showLabels = false,
}: {
  years: string[];
  client: ClientRecord;
  showLabels?: boolean;
}) {
  return (
    <div
      className="inline-flex flex-wrap items-center gap-0.5"
      aria-label="Assessment year payment status"
    >
      {years.map((yr) => {
        const kind = yearPaymentStatus(client.filings?.[yr]);
        const label = ayCompactLabel(yr);
        return (
          <span
            key={yr}
            title={`${yr} · ${paymentStatusLabel(kind)}`}
            className={`inline-flex items-center justify-center min-w-[1.65rem] h-5 px-1 rounded-md border text-[9px] font-bold font-mono tabular-nums leading-none ${paymentStatusClassName(kind)}`}
          >
            {showLabels ? label : label.slice(0, 2)}
          </span>
        );
      })}
    </div>
  );
}

export type RowStatusKind = 'due' | 'clear' | 'none';
export type YearStatusKind = 'paid' | 'part' | 'unpaid';

export function StatusBadge({
  kind,
  dueAmount,
}: {
  kind: RowStatusKind | YearStatusKind;
  dueAmount?: number;
}) {
  if (kind === 'due') {
    return (
      <span className="inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--warning-15)] text-[var(--warning)] whitespace-nowrap">
        Due {moneyPlain(dueAmount ?? 0)}
      </span>
    );
  }
  if (kind === 'clear') {
    return (
      <span className="inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--success-15)] text-[var(--success)]">
        Clear
      </span>
    );
  }
  if (kind === 'paid') {
    return (
      <span className="inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--success-15)] text-[var(--success)]">
        Paid
      </span>
    );
  }
  if (kind === 'part') {
    return (
      <span className="inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--blue-15)] text-[var(--blue-500)]">
        Part paid
      </span>
    );
  }
  if (kind === 'unpaid') {
    return (
      <span className="inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--danger-15)] text-[var(--danger-text)]">
        Unpaid
      </span>
    );
  }
  return (
    <span className="inline-flex px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--frost-100)] text-[var(--muted)]">
      —
    </span>
  );
}

export function rowStatus(
  outstanding: number,
  yearsFiled: number
): RowStatusKind {
  if (yearsFiled <= 0) return 'none';
  if (outstanding > 0) return 'due';
  return 'clear';
}

export function yearStatus(
  fees: number,
  received: number,
  balance: number
): YearStatusKind {
  if (fees <= 0 || balance <= 0) return 'paid';
  if (received <= 0) return 'unpaid';
  return 'part';
}

export interface FilterChipOption<T extends string> {
  id: T;
  label: string;
}

/**
 * Same chip chrome as IT All Data PaymentStatusFilterChips.
 */
export function FilterChips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: FilterChipOption<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="Summary filter"
    >
      {options.map((opt) => {
        const selected = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            aria-pressed={selected}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors border ${
              selected
                ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                : 'bg-[var(--card)] text-[var(--muted)] border-[var(--line)] hover:bg-[var(--frost-100)] hover:text-[var(--ink)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Toolbar inside All Data–style frost chrome.
 * IT summaries: search is in App above the card (pass no search props).
 * GST summaries: may still pass search for in-toolbar field (same All Data classes).
 */
export function SummaryToolbar<T extends string>({
  search,
  onSearch,
  searchPlaceholder,
  filterOptions,
  filter,
  onFilter,
  sortControl,
  countLabel,
  hint,
}: {
  search?: string;
  onSearch?: (next: string) => void;
  searchPlaceholder?: string;
  filterOptions: FilterChipOption<T>[];
  filter: T;
  onFilter: (next: T) => void;
  sortControl: ReactNode;
  countLabel: string;
  /** Optional period-style hint line (matches All Data muted copy). */
  hint?: string;
}) {
  const showSearch = typeof search === 'string' && typeof onSearch === 'function';
  return (
    <div className="space-y-2.5">
      {showSearch ? (
        <div className="relative w-full min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchPlaceholder}
            className={IT_ALL_DATA_SEARCH_INPUT_CLASS}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <FilterChips
            options={filterOptions}
            value={filter}
            onChange={onFilter}
          />
          {sortControl}
        </div>
        <p className="text-[11px] font-semibold text-[var(--ink)] shrink-0">
          {countLabel}
        </p>
      </div>
      {hint ? (
        <p className="text-[11px] text-[var(--muted)]">{hint}</p>
      ) : null}
    </div>
  );
}

/** Linked-list "show more" chrome (Mobile summary expand panels). */
export function SummaryShowMore({
  remaining,
  onShowMore,
}: {
  remaining: number;
  onShowMore: () => void;
}) {
  if (remaining <= 0) return null;
  return (
    <div className="px-3 py-2 border-t border-[var(--line)]">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onShowMore();
        }}
        className={`text-[11px] font-semibold text-[var(--blue-500)] hover:underline cursor-pointer ${TABLE_FOCUS_RING}`}
      >
        Show more ({remaining} remaining)
      </button>
    </div>
  );
}

export function PaginationBar({
  page,
  pageSize,
  total,
  entityPlural,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  entityPlural: string;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const from = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = Math.min(safePage * pageSize, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[var(--line)] bg-[var(--frost-100)] text-xs text-[var(--muted)]">
      <p>
        Showing{' '}
        <span className="font-semibold text-[var(--ink)]">
          {from}–{to}
        </span>{' '}
        of <span className="font-semibold text-[var(--ink)]">{total}</span>{' '}
        {entityPlural}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <span>Per page</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
            className={`rounded-xl border border-[var(--line)] bg-[var(--card)] px-2.5 py-2 text-xs font-semibold text-[var(--ink)] outline-none focus:border-[var(--blue-500)] shadow-sm ${TABLE_FOCUS_RING}`}
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </label>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPage(safePage - 1)}
            className={`${TABLE_PILL_BTN} ${TABLE_FOCUS_RING}`}
          >
            Prev
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPage(safePage + 1)}
            className={`${TABLE_PILL_BTN} ${TABLE_FOCUS_RING}`}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

export function ClientYearHistory({
  client,
  years,
}: {
  client: ClientRecord;
  years: string[];
}) {
  const rows = useMemo(() => {
    void years;
    const filed = sortAssessmentYears(Object.keys(client.filings || {}));
    return [...filed].reverse().map((yr) => {
      const f = client.filings[yr];
      const fees = Number(f?.fees) || 0;
      const received = Number(f?.received) || 0;
      const balance =
        typeof f?.balance === 'number' && !Number.isNaN(f.balance)
          ? Math.max(0, f.balance)
          : computeBalance(fees, received);
      return {
        year: yr,
        filingDate: f?.filingDate || '',
        fees,
        received,
        balance,
        paymentType: f?.paymentType || '',
        paymentReceiveDate: f?.paymentReceiveDate || '',
      };
    });
  }, [client, years]);

  if (rows.length === 0) {
    return (
      <p className="px-3 py-4 text-center text-[12px] text-[var(--muted)]">
        No filings yet
      </p>
    );
  }

  return (
    <LedgerScrollArea
      axis="x"
      className="w-full overscroll-x-contain"
    >
      <table className="w-full text-xs border-collapse">
        <thead className="sticky top-0 z-10">
          <tr className="bg-[var(--navy-900)] text-white text-[11px]">
            <th className="px-3 py-2 text-left font-medium">AY</th>
            <th className="px-3 py-2 text-left font-medium whitespace-nowrap">
              Filing date
            </th>
            <th className="px-3 py-2 text-right font-medium">Fees</th>
            <th className="px-3 py-2 text-right font-medium">Received</th>
            <th className="px-3 py-2 text-right font-medium">Balance</th>
            <th className="px-3 py-2 text-left font-medium whitespace-nowrap">
              Payment mode / date
            </th>
            <th className="px-3 py-2 text-left font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)]">
          {rows.map((d) => (
            <tr key={d.year} className="hover:bg-[var(--frost-100)]">
              <td className="px-3 py-2.5 font-mono font-medium whitespace-nowrap text-[var(--ink)]">
                {d.year.replace(/^AY\s*/i, '')}
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap text-[var(--muted)]">
                {formatDisplayDate(d.filingDate)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--ink)]">
                {moneyPlain(d.fees)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--success)]">
                {moneyPlain(d.received)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--blue-500)]">
                {moneyPlain(d.balance)}
              </td>
              <td className="px-3 py-2.5 text-[var(--muted)]">
                {[d.paymentType, formatDisplayDate(d.paymentReceiveDate)]
                  .filter((x) => x && x !== '—')
                  .join(' · ') || '—'}
              </td>
              <td className="px-3 py-2.5">
                <StatusBadge
                  kind={yearStatus(d.fees, d.received, d.balance)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </LedgerScrollArea>
  );
}

/**
 * Shared summary shell — identical card chrome to IT All Data SimpleClientTable
 * when `fill` is set: frost toolbar, scroll body, frost pagination footer.
 */
export function SummaryCard({
  title,
  subtitle,
  toolbar,
  children,
  footer,
  pagination,
  fill = false,
}: {
  title: string;
  subtitle: string;
  toolbar: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  pagination?: ReactNode;
  fill?: boolean;
}) {
  return (
    <section
      className={`bg-[var(--card)] rounded-2xl border border-white shadow-card overflow-hidden ${
        fill ? 'flex flex-col flex-1 min-h-0' : ''
      }`}
    >
      <div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--frost-100)] space-y-2.5 shrink-0">
        {/* Non-fill (e.g. GST) keeps an in-card title; fill mode matches All Data (page title is in App). */}
        {!fill ? (
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-semibold tracking-tight text-[var(--ink)]">
              {title}
            </h2>
            <p className="text-[11px] text-[var(--muted)] mt-0.5 leading-snug">
              {subtitle}
            </p>
          </div>
        ) : null}
        {toolbar}
      </div>
      {fill ? (
        <LedgerScrollArea className="flex-1 min-h-0">
          {children}
          {footer}
        </LedgerScrollArea>
      ) : (
        <div>
          {children}
          {footer}
        </div>
      )}
      {pagination ? <div className="shrink-0">{pagination}</div> : null}
    </section>
  );
}

export function YearsToggle({
  client,
  years,
}: {
  client: ClientRecord;
  years: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`text-[11px] font-semibold text-[var(--blue-500)] hover:underline cursor-pointer ${TABLE_FOCUS_RING}`}
      >
        Years {open ? '▾' : '▸'}
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-[var(--line)] overflow-hidden bg-[var(--card)]">
          <ClientYearHistory client={client} years={years} />
        </div>
      )}
    </div>
  );
}
