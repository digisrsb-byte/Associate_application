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
import { computeMobileSummaries } from '../utils/summaryUtils.ts';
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
import { MobileSummaryMobileCards } from './mobile/SummaryMobileCards.tsx';

interface MobileSummaryViewProps {
  clients: ClientRecord[];
  years: string[];
  /** Controlled from App — same search bar placement/classes as IT All Data. */
  search: string;
}

type MobileFilter = 'all' | 'dues' | 'paid' | 'multi';
type MobileSort = 'outstanding' | 'billed' | 'pans' | 'mobile';

/**
 * Original Mobile Summary fixed fields (11) + expand chevron.
 * Assessment-year columns from Excel are NOT main-table columns —
 * they appear as expandable year rows underneath (same UI pattern as Client Summary).
 */
const LIST_COL_COUNT = 12;

function ayShort(ay: string): string {
  return ay.replace(/^AY\s*/i, '');
}

function phoneGroupKey(phone: string): string {
  return (phone || '').trim() || 'No Mobile';
}

function openKey(mobile: string): string {
  if (!mobile || mobile === 'No Mobile') return '__none__';
  return mobile;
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

/** Ledger years ∪ filings for every client sharing this mobile. */
function resolveMobileHistoryYears(
  ledgerYears: string[],
  linked: ClientRecord[]
): string[] {
  const filed = linked.flatMap((c) => Object.keys(c.filings || {}));
  return sortAssessmentYears([...new Set([...ledgerYears, ...filed])]);
}

type MobileYearRow = {
  year: string;
  filingDate: string;
  fees: number;
  received: number;
  balance: number;
  payment: string;
  status: PaymentStatusKind;
  hasFiling: boolean;
};

/** Aggregate year-wise amounts for one mobile group — no invented rows. */
function buildMobileYearRows(
  linked: ClientRecord[],
  ledgerYears: string[]
): MobileYearRow[] {
  return resolveMobileHistoryYears(ledgerYears, linked).map((yr) => {
    const filings: FilingRecord[] = [];
    for (const c of linked) {
      const f = c.filings?.[yr];
      if (f) filings.push(f);
    }

    if (filings.length === 0) {
      return {
        year: yr,
        filingDate: '',
        fees: 0,
        received: 0,
        balance: 0,
        payment: '',
        status: 'no-billing' as PaymentStatusKind,
        hasFiling: false,
      };
    }

    let fees = 0;
    let received = 0;
    let balance = 0;
    const filingDates: string[] = [];
    const payments: string[] = [];

    for (const f of filings) {
      const fee = Number(f.fees) || 0;
      const recd = Number(f.received) || 0;
      fees += fee;
      received += recd;
      balance += filingBalance(f);
      if (f.filingDate) {
        filingDates.push(formatDisplayDate(f.filingDate));
      }
      const pay = [f.paymentType, formatDisplayDate(f.paymentReceiveDate)]
        .filter((x) => x && x !== '—')
        .join(' · ');
      if (pay) payments.push(pay);
    }

    return {
      year: yr,
      filingDate: [...new Set(filingDates)].join(', '),
      fees,
      received,
      balance,
      payment: [...new Set(payments)].join(' · ') || '—',
      status: classifyPaymentStatus({
        billed: fees,
        received,
        outstanding: balance,
      }),
      hasFiling: true,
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

/** Year-wise nested table — same visual pattern as Client Summary. */
export function MobileYearRowsList({
  linked,
  ledgerYears,
}: {
  linked: ClientRecord[];
  ledgerYears: string[];
}) {
  const yearRows = useMemo(
    () => buildMobileYearRows(linked, ledgerYears),
    [linked, ledgerYears]
  );

  if (yearRows.length === 0) {
    return (
      <p className="px-3 py-3 text-[12px] text-[var(--muted)]">
        No assessment years yet.
      </p>
    );
  }

  return (
    <LedgerScrollArea axis="x" className="w-full overscroll-x-contain rounded-lg border border-[var(--line)] bg-white shadow-[0_1px_2px_rgba(20,35,77,0.04)]">
      <table className="w-full min-w-[560px] text-[12px] border-collapse">
        <thead>
          <tr className="bg-white text-[var(--muted)] text-[10px] uppercase tracking-wider border-b border-[var(--line)]">
            <th className="px-3 py-2 text-left font-semibold">AY</th>
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
              Filing date
            </th>
            <th className="px-3 py-2 text-right font-semibold">Fees</th>
            <th className="px-3 py-2 text-right font-semibold">Received</th>
            <th className="px-3 py-2 text-right font-semibold">Balance</th>
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
              Payment
            </th>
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
                {ayShort(d.year)}
              </td>
              <td className="px-3 py-1.5 text-[var(--muted)] whitespace-nowrap">
                {d.hasFiling ? d.filingDate || '—' : '—'}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--ink)]">
                {d.hasFiling ? moneyPlain(d.fees) : '—'}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--success)]">
                {d.hasFiling ? moneyPlain(d.received) : '—'}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--blue-500)]">
                {d.hasFiling ? moneyPlain(d.balance) : '—'}
              </td>
              <td className="px-3 py-1.5 text-[var(--muted)]">
                {d.hasFiling ? d.payment || '—' : '—'}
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

export function MobileSummaryView({
  clients,
  years,
  search,
}: MobileSummaryViewProps) {
  const isCompact = useIsCompactLayout();
  const sortedYears = useMemo(() => sortAssessmentYears(years), [years]);

  const [filter, setFilter] = useState<MobileFilter>('all');
  const [sortMode, setSortMode] = useState<MobileSort>('outstanding');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  /** Single expanded mobile — click again to collapse; click another to switch. */
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const clientsByPhone = useMemo(() => {
    const map = new Map<string, ClientRecord[]>();
    for (const c of clients) {
      const key = phoneGroupKey(c.phone);
      const list = map.get(key) || [];
      list.push(c);
      map.set(key, list);
    }
    return map;
  }, [clients]);

  const rows = useMemo(() => {
    let list = computeMobileSummaries(clients, sortedYears);

    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.mobile.toLowerCase().includes(q) ||
          r.namesLinked.some((n) => n.toLowerCase().includes(q)) ||
          r.pansLinked.some((p) => p.toLowerCase().includes(q)) ||
          r.remark.toLowerCase().includes(q)
      );
    }

    list = list.filter((r) => {
      if (filter === 'dues') return r.outstanding > 0;
      if (filter === 'paid') return r.outstanding === 0 && r.yearsFiled > 0;
      if (filter === 'multi') return r.clientsCount > 1;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortMode === 'billed') return b.totalBilled - a.totalBilled;
      if (sortMode === 'pans') {
        return (
          b.clientsCount - a.clientsCount || a.mobile.localeCompare(b.mobile)
        );
      }
      if (sortMode === 'mobile') return a.mobile.localeCompare(b.mobile);
      return b.outstanding - a.outstanding || a.mobile.localeCompare(b.mobile);
    });

    return list;
  }, [clients, sortedYears, filter, sortMode, search]);

  useEffect(() => {
    setPage(1);
  }, [clients, filter, sortMode, pageSize, search]);

  useEffect(() => {
    if (!expandedId) return;
    const stillPresent = rows.some((r) => openKey(r.mobile) === expandedId);
    if (!stillPresent) setExpandedId(null);
  }, [expandedId, rows]);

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

  const toggleMobile = (key: string) => {
    setExpandedId((prev) => (prev === key ? null : key));
  };

  const onRowKey = (e: KeyboardEvent, key: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleMobile(key);
    }
  };

  const filterOptions: { id: MobileFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'dues', label: 'Dues pending' },
    { id: 'paid', label: 'Fully paid' },
    { id: 'multi', label: 'Multiple PANs' },
  ];

  return (
    <SummaryCard
      fill
      title="Mobile Summary"
      subtitle="Click a mobile number to show assessment-year rows below."
      toolbar={
        <SummaryToolbar
          filterOptions={filterOptions}
          filter={filter}
          onFilter={setFilter}
          countLabel={`${rows.length} mobile numbers`}
          hint="Click a mobile row to show or hide year-wise filing rows."
          sortControl={
            <label className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
              <span className="font-medium">Sort</span>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as MobileSort)}
                aria-label="Sort mobile numbers"
                className={SUMMARY_SORT_SELECT_CLASS}
              >
                <option value="outstanding">Outstanding</option>
                <option value="billed">Total billed</option>
                <option value="pans">Most PANs</option>
                <option value="mobile">Mobile number</option>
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
          entityPlural="mobile numbers"
          onPage={setPage}
          onPageSize={setPageSize}
        />
      }
    >
      {isCompact ? (
        <MobileSummaryMobileCards
          rows={pageRows}
          expandedId={expandedId}
          onToggle={toggleMobile}
          renderYearRows={(row) => {
            const linked = clientsByPhone.get(row.mobile) || [];
            return (
              <MobileYearRowsList
                linked={linked}
                ledgerYears={sortedYears}
              />
            );
          }}
        />
      ) : (
        <LedgerScrollArea axis="x" className="w-full overscroll-x-contain">
          <table className="w-full min-w-[1100px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[var(--navy-900)] text-white text-[11px]">
                <th className="pl-3 pr-2 py-3 font-medium whitespace-nowrap">
                  Mobile Number
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Clients (PANs) Linked
                </th>
                <th className="px-2 py-3 font-medium whitespace-nowrap">
                  Names Linked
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
                  Note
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
                      No mobile numbers match
                    </p>
                    <p className="mt-1 text-[12px]">
                      Clear the search or filter to see more records.
                    </p>
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const key = openKey(row.mobile);
                  const open = expandedId === key;
                  const noMobile = !row.mobile || row.mobile === 'No Mobile';
                  const pansFull = row.pansLinked.join(', ');
                  const namesFull = row.namesLinked.join(', ');
                  const linked = clientsByPhone.get(row.mobile) || [];

                  return (
                    <Fragment key={key}>
                      <tr
                        tabIndex={0}
                        role="button"
                        aria-expanded={open}
                        className={`group ledger-row-motion hover:bg-[var(--slate-100)] cursor-pointer outline-none focus-visible:bg-[var(--slate-100)] ${TABLE_FOCUS_RING} ${
                          open
                            ? 'bg-[var(--slate-100)] shadow-[inset_3px_0_0_0_var(--primary)]'
                            : ''
                        }`}
                        onClick={() => toggleMobile(key)}
                        onKeyDown={(e) => onRowKey(e, key)}
                      >
                        <td className="pl-3 pr-2 py-2.5 whitespace-nowrap">
                          {noMobile ? (
                            <span className="italic text-[var(--muted)]">
                              No mobile number
                            </span>
                          ) : (
                            <div className="flex items-center gap-1">
                              <span className="font-mono font-semibold text-[var(--ink)]">
                                {row.mobile}
                              </span>
                              <CopyButton value={row.mobile} />
                            </div>
                          )}
                        </td>
                        <td
                          className="px-2 py-2.5 font-mono text-[var(--ink)] max-w-[180px] truncate"
                          title={pansFull || undefined}
                        >
                          {dash(pansFull)}
                        </td>
                        <td
                          className="px-2 py-2.5 text-[var(--ink)] max-w-[200px] truncate"
                          title={namesFull || undefined}
                        >
                          {dash(namesFull)}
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
                        <td
                          className="px-2 py-2.5 text-[var(--muted)] max-w-[160px] truncate"
                          title={row.remark || undefined}
                        >
                          {dash(row.remark)}
                        </td>
                        <td className="px-2.5 py-2.5 text-center text-[var(--muted)]">
                          {open ? (
                            <ChevronDown className="w-4 h-4 inline-block" />
                          ) : (
                            <ChevronRight className="w-4 h-4 inline-block" />
                          )}
                        </td>
                      </tr>
                      {open ? (
                        <tr className="bg-[var(--card)]">
                          <td
                            colSpan={LIST_COL_COUNT}
                            className="px-4 py-2.5 pl-6 border-b border-[var(--line)]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <MobileYearRowsList
                              linked={linked}
                              ledgerYears={sortedYears}
                            />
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
                    Total ({rows.length} mobile numbers)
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
