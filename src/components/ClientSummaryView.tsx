import {
  Fragment,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { ClientRecord, FilingRecord } from '../types/ledger.ts';
import {
  computeBalance,
  formatDisplayDate,
  sortAssessmentYears,
} from '../utils/ledgerUtils.ts';
import { computeClientSummaries } from '../utils/summaryUtils.ts';
import {
  classifyPaymentStatus,
  paymentStatusClassName,
  paymentStatusLabel,
  type PaymentStatusKind,
} from '../utils/paymentStatusUi.ts';
import {
  PaginationBar,
  SUMMARY_SORT_SELECT_CLASS,
  SummaryCard,
  SummaryToolbar,
  moneyPlain,
} from './SummaryShared.tsx';
import { TABLE_FOCUS_RING } from './shared/tableStyles.ts';
import { LedgerScrollArea } from './shared/ViewportHScroll.tsx';
import { useIsCompactLayout } from '../hooks/useMediaQuery.ts';
import { ClientSummaryMobileCards } from './mobile/SummaryMobileCards.tsx';

interface ClientSummaryViewProps {
  clients: ClientRecord[];
  years: string[];
  /** Controlled from App — same search bar placement/classes as IT All Data. */
  search: string;
}

type ClientFilter = 'all' | 'dues' | 'paid' | 'not-filed';
type ClientSort = 'yearsFiled' | 'lastAy' | 'billed' | 'outstanding';

/**
 * Original Client Summary fixed fields (12) + expand chevron.
 * Assessment-year billed columns from Excel (historically ~8 AYs) are NOT
 * main-table columns — they appear as expandable year rows underneath.
 * Together that preserves the full original ~20-field Client Summary surface.
 */
const LIST_COL_COUNT = 13;

function ayShort(ay: string): string {
  return ay.replace(/^AY\s*/i, '');
}

function resolveCurrentAy(years: string[]): string {
  const now = new Date();
  const thisYear = now.getFullYear();
  const month = now.getMonth(); // April = 3
  const startYear = month >= 3 ? thisYear : thisYear - 1;
  const label = `AY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  const sorted = sortAssessmentYears(years);
  if (sorted.includes(label)) return label;
  const candidates = sorted.filter((y) => {
    const m = y.match(/(\d{4})/);
    return m ? Number(m[1]) <= startYear : false;
  });
  return candidates[candidates.length - 1] || sorted[sorted.length - 1] || label;
}

function dash(value: string | undefined | null): string {
  const v = (value || '').trim();
  return v || '—';
}

function filingBalance(f: FilingRecord): number {
  const fees = Number(f.fees) || 0;
  const received = Number(f.received) || 0;
  if (typeof f.balance === 'number' && !Number.isNaN(f.balance)) {
    return Math.max(0, f.balance);
  }
  return computeBalance(fees, received);
}

type YearRow = {
  year: string;
  filingDate: string;
  fees: number;
  received: number;
  balance: number;
  status: PaymentStatusKind;
};

/**
 * Existing filing years only (same pattern as GST monthly expand).
 * Future AYs appear when filings exist — no hardcoded AY list.
 */
function buildYearRows(client: ClientRecord): YearRow[] {
  return sortAssessmentYears(Object.keys(client.filings || {})).map((yr) => {
    const f = client.filings[yr];
    const fees = Number(f?.fees) || 0;
    const received = Number(f?.received) || 0;
    const balance = f ? filingBalance(f) : 0;
    return {
      year: yr,
      filingDate: f?.filingDate || '',
      fees,
      received,
      balance,
      status: classifyPaymentStatus({
        billed: fees,
        received,
        outstanding: balance,
      }),
    };
  });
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

/** Year-wise nested table — same expandable pattern as GST monthly filings. */
export function ClientYearRowsList({ client }: { client: ClientRecord }) {
  const yearRows = useMemo(() => buildYearRows(client), [client]);

  if (yearRows.length === 0) {
    return (
      <p className="px-3 py-3 text-[12px] text-[var(--muted)]">
        No year-wise filings yet.
      </p>
    );
  }

  return (
    <LedgerScrollArea
      axis="x"
      className="w-full overscroll-x-contain rounded-lg border border-[var(--line)] bg-white shadow-[0_1px_2px_rgba(20,35,77,0.04)]"
    >
      <table className="w-full min-w-[480px] text-[12px] border-collapse">
        <thead>
          <tr className="bg-white text-[var(--muted)] text-[10px] uppercase tracking-wider border-b border-[var(--line)]">
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
              Assessment Year
            </th>
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
              Filing Date
            </th>
            <th className="px-3 py-2 text-right font-semibold">Fees (₹)</th>
            <th className="px-3 py-2 text-right font-semibold">Received (₹)</th>
            <th className="px-3 py-2 text-right font-semibold">Balance (₹)</th>
            <th className="px-3 py-2 text-left font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {yearRows.map((d, idx) => (
            <tr
              key={d.year}
              className={`border-t border-[var(--line)] ${
                idx % 2 === 1 ? 'bg-[var(--slate-50)]' : 'bg-white'
              }`}
            >
              <td className="px-3 py-1.5 font-mono font-semibold text-[var(--ink)] whitespace-nowrap">
                {d.year}
              </td>
              <td className="px-3 py-1.5 text-[var(--muted)] whitespace-nowrap">
                {formatDisplayDate(d.filingDate)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--ink)]">
                {moneyPlain(d.fees)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--success)]">
                {moneyPlain(d.received)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--blue-500)]">
                {moneyPlain(d.balance)}
              </td>
              <td className="px-3 py-1.5">
                <span
                  className={`inline-flex px-2 py-0.5 rounded-lg text-[10px] font-semibold border ${paymentStatusClassName(d.status)}`}
                >
                  {paymentStatusLabel(d.status)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </LedgerScrollArea>
  );
}

export function ClientSummaryView({
  clients,
  years,
  search,
}: ClientSummaryViewProps) {
  const isCompact = useIsCompactLayout();
  const sortedYears = useMemo(() => sortAssessmentYears(years), [years]);
  const currentYear = useMemo(
    () => resolveCurrentAy(sortedYears),
    [sortedYears]
  );
  const currentYearShort = ayShort(currentYear);

  const [filter, setFilter] = useState<ClientFilter>('all');
  const [sortMode, setSortMode] = useState<ClientSort>('outstanding');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  /** Single expanded client — click again to collapse; click another to switch. */
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const clientsById = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const rows = useMemo(() => {
    let list = computeClientSummaries(clients, sortedYears);

    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((r) => {
        const client = clientsById.get(r.id);
        return (
          r.name.toLowerCase().includes(q) ||
          r.pan.toLowerCase().includes(q) ||
          r.mobile.toLowerCase().includes(q) ||
          (client?.otherMobiles || '').toLowerCase().includes(q) ||
          (client?.nameVariants || '').toLowerCase().includes(q)
        );
      });
    }

    list = list.filter((r) => {
      if (filter === 'dues') return r.outstanding > 0;
      if (filter === 'paid') return r.outstanding === 0 && r.yearsFiled > 0;
      if (filter === 'not-filed') return r.yearBilled[currentYear] == null;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortMode === 'billed') {
        return b.totalBilled - a.totalBilled || a.name.localeCompare(b.name);
      }
      if (sortMode === 'yearsFiled') {
        return b.yearsFiled - a.yearsFiled || a.name.localeCompare(b.name);
      }
      if (sortMode === 'lastAy') {
        const aKey = a.lastAy === '—' ? '' : a.lastAy;
        const bKey = b.lastAy === '—' ? '' : b.lastAy;
        return bKey.localeCompare(aKey) || a.name.localeCompare(b.name);
      }
      return b.outstanding - a.outstanding || a.name.localeCompare(b.name);
    });

    return list;
  }, [clients, sortedYears, filter, sortMode, currentYear, search, clientsById]);

  useEffect(() => {
    setPage(1);
  }, [clients, filter, sortMode, pageSize, search]);

  useEffect(() => {
    if (expandedId && !clientsById.has(expandedId)) {
      setExpandedId(null);
    }
  }, [expandedId, clientsById]);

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

  const toggleClient = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const onRowKey = (e: KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleClient(id);
    }
  };

  const filterOptions: { id: ClientFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'dues', label: 'Dues pending' },
    { id: 'paid', label: 'Fully paid' },
    { id: 'not-filed', label: `Not filed ${currentYearShort}` },
  ];

  return (
    <SummaryCard
      fill
      title="Client Summary"
      subtitle="Click a client to show assessment-year rows below."
      toolbar={
        <SummaryToolbar
          filterOptions={filterOptions}
          filter={filter}
          onFilter={setFilter}
          countLabel={`${rows.length} clients`}
          hint="Click a client row to show or hide year-wise filing rows."
          sortControl={
            <label className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
              <span className="font-medium">Sort</span>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as ClientSort)}
                aria-label="Sort clients"
                className={SUMMARY_SORT_SELECT_CLASS}
              >
                <option value="outstanding">Outstanding</option>
                <option value="billed">Total billed</option>
                <option value="yearsFiled">Years filed</option>
                <option value="lastAy">Last AY</option>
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
          entityPlural="clients"
          onPage={setPage}
          onPageSize={setPageSize}
        />
      }
    >
      {isCompact ? (
        <ClientSummaryMobileCards
          rows={pageRows}
          clientsById={clientsById}
          expandedId={expandedId}
          onToggle={toggleClient}
          renderYearRows={(row) => {
            const client = clientsById.get(row.id);
            return client ? (
              <ClientYearRowsList client={client} />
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
                  Client ID (PAN)
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Client Name (latest)
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Mobile (latest)
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Other Mobile(s)
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Years Filed
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  First AY
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Last AY
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Total Entries
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Total Billed
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Total Received
                </th>
                <th className="px-2 py-3 font-medium text-right whitespace-nowrap">
                  Outstanding
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Name Variants (if differ)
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
                      No clients match
                    </p>
                    <p className="mt-1 text-[12px]">
                      Clear the search or filter to see more clients.
                    </p>
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const open = expandedId === row.id;
                  const client = clientsById.get(row.id);
                  const otherMobiles = client?.otherMobiles || '';
                  const nameVariants = client?.nameVariants || '';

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
                        onClick={() => toggleClient(row.id)}
                        onKeyDown={(e) => onRowKey(e, row.id)}
                      >
                        <td className="pl-3 pr-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-[var(--ink)]">
                              {dash(row.pan)}
                            </span>
                            {row.pan ? <CopyButton value={row.pan} /> : null}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <span className="font-semibold text-[13px] text-[var(--ink)]">
                            {row.name}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-[var(--ink)]">
                              {dash(row.mobile)}
                            </span>
                            {row.mobile ? (
                              <CopyButton value={row.mobile} />
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 font-mono text-[var(--muted)] whitespace-nowrap max-w-[140px] truncate">
                          {dash(otherMobiles)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--ink)]">
                          {row.yearsFiled}
                        </td>
                        <td className="px-2 py-2.5 font-mono whitespace-nowrap">
                          {row.firstAy === '—' ? '—' : ayShort(row.firstAy)}
                        </td>
                        <td className="px-2 py-2.5 font-mono whitespace-nowrap">
                          {row.lastAy === '—' ? '—' : ayShort(row.lastAy)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                          {row.totalEntries}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                          {moneyPlain(row.totalBilled)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--success)]">
                          {moneyPlain(row.totalReceived)}
                        </td>
                        <td
                          className={`px-2 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            row.outstanding > 0
                              ? 'text-[var(--blue-500)]'
                              : 'text-[var(--ink)]'
                          }`}
                        >
                          {moneyPlain(row.outstanding)}
                        </td>
                        <td className="px-2 py-2.5 text-[var(--muted)] max-w-[160px] truncate">
                          {dash(nameVariants)}
                        </td>
                        <td className="px-2.5 py-2.5 text-center text-[var(--muted)]">
                          {open ? (
                            <ChevronDown className="w-4 h-4 inline-block" />
                          ) : (
                            <ChevronRight className="w-4 h-4 inline-block" />
                          )}
                        </td>
                      </tr>
                      {open && client ? (
                        <tr className="bg-[var(--card)]">
                          <td
                            colSpan={LIST_COL_COUNT}
                            className="px-4 py-2.5 pl-6 border-b border-[var(--line)]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ClientYearRowsList client={client} />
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
                  <td className="pl-3 pr-2 py-3" colSpan={8}>
                    Total ({rows.length} clients)
                  </td>
                  <td className="px-2 py-3 text-right font-mono tabular-nums">
                    {moneyPlain(totals.billed)}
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
