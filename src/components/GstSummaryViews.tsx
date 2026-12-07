import {
  Fragment,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { GstClientRecord } from '../types/ledger.ts';
import {
  computeGstFilingTotal,
  sortGstMonths,
} from '../utils/ledgerUtils.ts';
import { computeGstClientSummaries } from '../utils/summaryUtils.ts';
import {
  GST_OUTSTANDING_UNALLOCATED_EXPLAIN,
  GST_UNALLOCATED_LABEL,
} from '../utils/gstCopy.ts';
import { CompanyRowMenu } from './CompanyRowMenu.tsx';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';
import { PortalPasswordCell } from './PortalPasswordCell.tsx';
import {
  PaginationBar,
  SUMMARY_SORT_SELECT_CLASS,
  SummaryCard,
  SummaryToolbar,
  moneyPlain,
} from './SummaryShared.tsx';
import { TABLE_FOCUS_RING } from './shared/tableStyles.ts';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';
import { GstSummaryMobileCards } from './mobile/SummaryMobileCards.tsx';

interface GstSummaryProps {
  clients: GstClientRecord[];
  months: string[];
  /** Controlled from App — same search bar placement as IT summaries. */
  search?: string;
  onEditCompany?: (company: GstClientRecord) => void;
  onViewHistory?: (company: GstClientRecord) => void;
  onDeleteCompany?: (companyId: string) => Promise<void>;
}

type GstFilter = 'all' | 'dues' | 'paid' | 'not-filed';
type GstSort = 'outstanding' | 'billed' | 'name' | 'latest';

/**
 * Company Summary fixed fields (10) + expand chevron.
 * Month columns from Excel are NOT main-table columns —
 * they appear as expandable month rows underneath (same UI as IT summaries).
 */
const LIST_COL_COUNT = 11;

function shortMonth(m: string): string {
  const parts = m.trim().split(/\s+/);
  return parts.length >= 2 ? `${parts[0].slice(0, 3)} ${parts[1].slice(2)}` : m;
}

function dash(value: string | undefined | null): string {
  const v = (value || '').trim();
  return v || '—';
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  if (!value.trim()) return null;
  return (
    <button
      type="button"
      title="Copy"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--muted)] hover:bg-[var(--frost-100)] hover:text-[var(--ink)] shrink-0"
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 text-[var(--success)]" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
    </button>
  );
}

type MonthRow = {
  month: string;
  fees: number;
  interest: number;
  tax: number;
  total: number;
};

/** Existing monthly filings only — Fees + Interest + Tax = Total. */
function buildMonthRows(company: GstClientRecord): MonthRow[] {
  return sortGstMonths(Object.keys(company.filings || {})).map((month) => {
    const f = company.filings[month];
    const fees = Math.max(0, Number(f?.fees) || 0);
    const interest = Math.max(0, Number(f?.interest) || 0);
    const tax = Math.max(0, Number(f?.tax) || 0);
    const total =
      typeof f?.total === 'number' && Number.isFinite(f.total)
        ? Math.max(0, f.total)
        : computeGstFilingTotal(fees, interest, tax);
    return { month, fees, interest, tax, total };
  });
}

/** Nested month table — same visual pattern as IT Client/Mobile year rows. */
export function GstMonthRowsList({ company }: { company: GstClientRecord }) {
  const monthRows = useMemo(() => buildMonthRows(company), [company]);

  if (monthRows.length === 0) {
    return (
      <p className="px-3 py-3 text-[12px] text-[var(--muted)]">
        No monthly filings yet.
      </p>
    );
  }

  return (
    <LedgerScrollArea axis="x" className="w-full overscroll-x-contain rounded-lg border border-[var(--line)] bg-white shadow-[0_1px_2px_rgba(20,35,77,0.04)]">
      <table className="w-full min-w-[420px] text-[12px] border-collapse">
        <thead>
          <tr className="bg-white text-[var(--muted)] text-[10px] uppercase tracking-wider border-b border-[var(--line)]">
            <th className="px-3 py-2 text-left font-semibold">Month</th>
            <th className="px-3 py-2 text-right font-semibold">Fees (₹)</th>
            <th className="px-3 py-2 text-right font-semibold">Interest (₹)</th>
            <th className="px-3 py-2 text-right font-semibold">Tax (₹)</th>
            <th className="px-3 py-2 text-right font-semibold">Total (₹)</th>
          </tr>
        </thead>
        <tbody>
          {monthRows.map((d, idx) => (
            <tr
              key={d.month}
              className={`border-t border-[var(--line)] ${
                idx % 2 === 1 ? 'bg-[var(--slate-50)]' : 'bg-white'
              }`}
            >
              <td className="px-3 py-1.5 font-mono font-semibold text-[var(--ink)] whitespace-nowrap">
                {d.month}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--ink)]">
                {moneyPlain(d.fees)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--ink)]">
                {moneyPlain(d.interest)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--ink)]">
                {moneyPlain(d.tax)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[var(--ink)]">
                {moneyPlain(d.total)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </LedgerScrollArea>
  );
}

export function GstClientSummaryView({
  clients,
  months,
  search: controlledSearch,
  onEditCompany,
  onViewHistory,
  onDeleteCompany,
}: GstSummaryProps) {
  const isCompact = useIsCompactLayout();
  const sortedMonths = useMemo(() => sortGstMonths(months), [months]);
  const currentMonth = sortedMonths[sortedMonths.length - 1] || '';
  const currentLabel = currentMonth ? shortMonth(currentMonth) : 'current';

  const [internalSearch, setInternalSearch] = useState('');
  const search =
    controlledSearch !== undefined ? controlledSearch : internalSearch;
  const [filter, setFilter] = useState<GstFilter>('all');
  const [sortMode, setSortMode] = useState<GstSort>('outstanding');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  /** Single expanded company — click again to collapse; click another to switch. */
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const companiesById = useMemo(() => {
    const map = new Map<string, GstClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const rows = useMemo(() => {
    let list = computeGstClientSummaries(clients, sortedMonths).map((r) => {
      const company = companiesById.get(r.id);
      const filed = sortGstMonths(Object.keys(company?.filings || {}));
      return {
        ...r,
        hasPortalPassword: !!company?.hasPortalPassword,
        firstMonth: filed[0] || '—',
        lastMonth: filed[filed.length - 1] || '—',
        filedCurrent: currentMonth
          ? r.monthTotals[currentMonth] != null
          : false,
      };
    });

    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.companyName.toLowerCase().includes(q) ||
          r.userId.toLowerCase().includes(q) ||
          r.phone.toLowerCase().includes(q) ||
          r.referenceNumber.toLowerCase().includes(q) ||
          r.remark.toLowerCase().includes(q)
      );
    }

    list = list.filter((r) => {
      if (filter === 'dues') return r.outstanding > 0;
      if (filter === 'paid') return r.outstanding === 0 && r.monthsFiled > 0;
      if (filter === 'not-filed') return !r.filedCurrent;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortMode === 'billed') return b.totalBilled - a.totalBilled;
      if (sortMode === 'name') return a.companyName.localeCompare(b.companyName);
      if (sortMode === 'latest') {
        const aKey = a.lastMonth === '—' ? '' : a.lastMonth;
        const bKey = b.lastMonth === '—' ? '' : b.lastMonth;
        return (
          bKey.localeCompare(aKey) || a.companyName.localeCompare(b.companyName)
        );
      }
      return (
        b.outstanding - a.outstanding ||
        a.companyName.localeCompare(b.companyName)
      );
    });

    return list;
  }, [
    clients,
    sortedMonths,
    search,
    filter,
    sortMode,
    currentMonth,
    companiesById,
  ]);

  useEffect(() => {
    setPage(1);
  }, [clients, filter, sortMode, pageSize, search]);

  useEffect(() => {
    if (expandedId && !companiesById.has(expandedId)) {
      setExpandedId(null);
    }
  }, [expandedId, companiesById]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const pageRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const totals = useMemo(
    () => ({
      billed: rows.reduce((s, r) => s + r.totalBilled, 0),
      received: rows.reduce((s, r) => s + r.totalReceived, 0),
      outstanding: rows.reduce((s, r) => s + r.outstanding, 0),
    }),
    [rows]
  );

  const toggleCompany = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const onRowKey = (e: KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleCompany(id);
    }
  };

  const filterOptions: { id: GstFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'dues', label: 'Dues pending' },
    { id: 'paid', label: 'Fully paid' },
    { id: 'not-filed', label: `Not filed ${currentLabel}` },
  ];

  const hasActions = !!(onEditCompany && onViewHistory && onDeleteCompany);

  return (
    <SummaryCard
      fill
      title="Company Summary"
      subtitle="Click a company to show monthly filing rows below."
      toolbar={
        <SummaryToolbar
          search={
            controlledSearch !== undefined ? undefined : internalSearch
          }
          onSearch={
            controlledSearch !== undefined ? undefined : setInternalSearch
          }
          searchPlaceholder="Search company, user ID, phone, ref…"
          filterOptions={filterOptions}
          filter={filter}
          onFilter={setFilter}
          countLabel={`${rows.length} companies`}
          hint="Click a company row to show or hide monthly filing rows."
          sortControl={
            <label className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
              <span className="font-medium">Sort</span>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as GstSort)}
                aria-label="Sort companies"
                className={SUMMARY_SORT_SELECT_CLASS}
              >
                <option value="outstanding">Outstanding</option>
                <option value="billed">Total billed</option>
                <option value="name">Name A–Z</option>
                <option value="latest">Latest filing</option>
              </select>
            </label>
          }
        />
      }
      pagination={
        <PaginationBar
          page={safePage}
          pageSize={pageSize}
          total={rows.length}
          entityPlural="companies"
          onPage={setPage}
          onPageSize={setPageSize}
        />
      }
    >
      {isCompact ? (
        <GstSummaryMobileCards
          rows={pageRows}
          expandedId={expandedId}
          onToggle={toggleCompany}
          onEditCompany={
            hasActions
              ? (row) => {
                  const company = companiesById.get(row.id);
                  if (company) onEditCompany!(company);
                }
              : undefined
          }
          onViewHistory={
            hasActions
              ? (row) => {
                  const company = companiesById.get(row.id);
                  if (company) onViewHistory!(company);
                }
              : undefined
          }
          onDeleteCompany={
            hasActions
              ? (row) => onDeleteCompany!(row.id)
              : undefined
          }
          renderMonthRows={(row) => {
            const company = companiesById.get(row.id);
            return company ? (
              <GstMonthRowsList company={company} />
            ) : (
              <p className="text-xs text-[var(--muted)] px-3 py-2">
                Details unavailable.
              </p>
            );
          }}
        />
      ) : (
        <LedgerScrollArea axis="x" className="w-full overscroll-x-contain">
          <table className="w-full min-w-[1100px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[var(--navy-900)] text-white text-[11px]">
                <th className="pl-3 pr-2 py-3 font-medium whitespace-nowrap">
                  Company Name
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  User ID
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Password
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Phone
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Ref No
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Remark
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Monthly Filing
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Total Recd
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Outstanding
                </th>
                <th className="px-2 py-3 font-medium text-center whitespace-nowrap">
                  Action
                </th>
                <th className="px-2.5 py-3 font-medium text-center w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {pageRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={LIST_COL_COUNT}
                    className="px-4 py-14 text-center text-[var(--muted)]"
                  >
                    <p className="font-medium text-[var(--ink)]">
                      No companies match
                    </p>
                    <p className="mt-1 text-[12px]">
                      Clear the search or filter to see more companies.
                    </p>
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const open = expandedId === row.id;
                  const company = companiesById.get(row.id);
                  const filingLabel =
                    row.monthsFiled > 0
                      ? `${row.monthsFiled} Month${
                          row.monthsFiled === 1 ? '' : 's'
                        } · ${moneyPlain(row.totalBilled)}`
                      : '—';

                  return (
                    <Fragment key={row.id}>
                      <tr
                        tabIndex={0}
                        role="button"
                        aria-expanded={open}
                        className={`group ledger-row-motion hover:bg-[var(--slate-100)] cursor-pointer outline-none focus-visible:bg-[var(--slate-100)] ${TABLE_FOCUS_RING} ${
                          open
                            ? 'bg-[var(--slate-100)] shadow-[inset_3px_0_0_0_var(--primary)]'
                            : ''
                        }`}
                        onClick={() => toggleCompany(row.id)}
                        onKeyDown={(e) => onRowKey(e, row.id)}
                      >
                        <td className="pl-3 pr-2 py-2.5 whitespace-nowrap">
                          <span className="font-semibold text-[13px] text-[var(--ink)]">
                            {row.companyName}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-[var(--ink)]">
                              {dash(row.userId)}
                            </span>
                            {row.userId ? (
                              <CopyButton value={row.userId} />
                            ) : null}
                          </div>
                        </td>
                        <td
                          className="px-2 py-2.5 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <PortalPasswordCell
                            kind="gst"
                            id={row.id}
                            hasPassword={!!row.hasPortalPassword}
                          />
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-[var(--ink)]">
                              {dash(row.phone)}
                            </span>
                            {row.phone ? (
                              <CopyButton value={row.phone} />
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 font-mono text-[var(--muted)] whitespace-nowrap">
                          {dash(row.referenceNumber)}
                        </td>
                        <td
                          className="px-2 py-2.5 text-[var(--muted)] max-w-[160px] truncate"
                          title={row.remark || undefined}
                        >
                          {dash(row.remark)}
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap font-semibold text-[var(--blue-500)]">
                          {filingLabel}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--success)]">
                          <div>{moneyPlain(row.totalReceived)}</div>
                          {row.unallocatedReceived > 0 ? (
                            <div className="text-[10px] font-medium text-[var(--muted)]">
                              {GST_UNALLOCATED_LABEL}{' '}
                              {moneyPlain(row.unallocatedReceived)}
                            </div>
                          ) : null}
                        </td>
                        <td
                          className={`px-2 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            row.outstanding > 0
                              ? 'text-[var(--blue-500)]'
                              : 'text-[var(--ink)]'
                          }`}
                        >
                          <div>{moneyPlain(row.outstanding)}</div>
                          {row.unallocatedReceived > 0 ? (
                            <div
                              className="text-[10px] font-medium text-[var(--muted)]"
                              title={GST_OUTSTANDING_UNALLOCATED_EXPLAIN}
                            >
                              Incl. unallocated in company total
                            </div>
                          ) : null}
                        </td>
                        <td
                          className="relative z-10 has-[[aria-expanded=true]]:z-50 px-2 py-2.5 text-center whitespace-nowrap overflow-visible"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {hasActions && company ? (
                            <CompanyRowMenu
                              onEditDetails={() => onEditCompany!(company)}
                              onViewHistory={() => onViewHistory!(company)}
                              onDelete={() => onDeleteCompany!(company.id)}
                            />
                          ) : (
                            <span className="text-[var(--muted)]">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-center text-[var(--muted)]">
                          {open ? (
                            <ChevronDown className="w-4 h-4 inline-block" />
                          ) : (
                            <ChevronRight className="w-4 h-4 inline-block" />
                          )}
                        </td>
                      </tr>
                      {open && company ? (
                        <tr className="bg-[var(--card)]">
                          <td
                            colSpan={LIST_COL_COUNT}
                            className="px-4 py-2.5 pl-6 border-b border-[var(--line)]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <GstMonthRowsList company={company} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
            {rows.length > 0 ? (
              <tfoot>
                <tr className="bg-[var(--frost-100)] border-t border-[var(--line)] text-xs font-semibold text-[var(--ink)]">
                  <td className="pl-3 pr-2 py-3" colSpan={7}>
                    Total ({rows.length} companies)
                  </td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums text-[var(--success)]">
                    {moneyPlain(totals.received)}
                  </td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums text-[var(--blue-500)]">
                    {moneyPlain(totals.outstanding)}
                  </td>
                  <td className="px-2 py-3" colSpan={2} />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </LedgerScrollArea>
      )}
    </SummaryCard>
  );
}
