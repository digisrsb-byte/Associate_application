import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ClientRecord } from '../../types/ledger.ts';
import type {
  ClientSummaryRow,
  GstClientSummaryRow,
  MobileSummaryRow,
} from '../../utils/summaryUtils.ts';
import {
  GST_OUTSTANDING_UNALLOCATED_EXPLAIN,
  GST_UNALLOCATED_LABEL,
} from '../../utils/gstCopy.ts';
import { CompanyRowMenu } from '../CompanyRowMenu.tsx';
import { PortalPasswordCell } from '../PortalPasswordCell.tsx';
import { moneyPlain } from '../SummaryShared.tsx';

function dash(value: string | undefined | null): string {
  const v = (value || '').trim();
  return v || '—';
}

export function SummaryMobileEmpty({ message }: { message: string }) {
  return (
    <div className="px-4 py-12 text-center">
      <p className="text-sm text-[var(--muted)]">{message}</p>
    </div>
  );
}

/** Compact mobile cards — all 12 original fixed Client Summary fields; tap for year rows. */
export function ClientSummaryMobileCards({
  rows,
  clientsById,
  expandedId,
  onToggle,
  renderYearRows,
}: {
  rows: ClientSummaryRow[];
  clientsById?: Map<string, ClientRecord>;
  expandedId: string | null;
  onToggle: (id: string) => void;
  renderYearRows: (row: ClientSummaryRow) => ReactNode;
}) {
  if (rows.length === 0) {
    return <SummaryMobileEmpty message="No clients match these filters." />;
  }

  return (
    <ul className="space-y-2.5 list-none m-0 p-3 sm:p-4">
      {rows.map((row) => {
        const open = expandedId === row.id;
        const client = clientsById?.get(row.id);
        const otherMobiles = client?.otherMobiles || '';
        const nameVariants = client?.nameVariants || '';
        return (
          <li
            key={row.id}
            className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-sm overflow-hidden"
          >
            <button
              type="button"
              onClick={() => onToggle(row.id)}
              aria-expanded={open}
              className="w-full text-left p-3.5 sm:p-4 flex items-start gap-2.5 cursor-pointer min-h-[3rem]"
            >
              <span className="mt-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[var(--frost-100)] text-[var(--muted)] shrink-0">
                {open ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
              <span className="min-w-0 flex-1 space-y-1.5">
                <span className="block font-display text-[15px] sm:text-base font-bold text-[var(--ink)] break-words leading-snug">
                  {row.name}
                </span>
                <span className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] font-mono text-[var(--muted)]">
                  <span className="text-[var(--ink)] font-semibold">
                    {dash(row.pan)}
                  </span>
                  {row.mobile ? <span>· {row.mobile}</span> : null}
                </span>
                {otherMobiles ? (
                  <span className="block text-[11px] font-mono text-[var(--muted)] break-words">
                    Other: {otherMobiles}
                  </span>
                ) : null}
                {nameVariants ? (
                  <span className="block text-[11px] text-[var(--muted)] break-words">
                    Variants: {nameVariants}
                  </span>
                ) : null}
                <span className="flex flex-wrap gap-2">
                  <span className="rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] font-semibold text-[var(--muted)]">
                    {row.yearsFiled} filed
                    {row.firstAy !== '—' ? ` · First ${row.firstAy}` : ''}
                    {row.lastAy !== '—' ? ` · Last ${row.lastAy}` : ''}
                  </span>
                  <span className="rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] font-mono text-[var(--muted)]">
                    Entries {row.totalEntries}
                  </span>
                  <span
                    className={`rounded-lg px-2.5 py-1 font-mono text-[12px] font-bold tabular-nums ${
                      row.outstanding > 0
                        ? 'bg-[var(--primary)] text-white'
                        : 'bg-[var(--success-15)] text-[var(--success)]'
                    }`}
                  >
                    {row.outstanding > 0 ? 'Due ' : ''}
                    {moneyPlain(row.outstanding)}
                  </span>
                </span>
                <span className="grid grid-cols-2 gap-2 pt-1">
                  <span className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                    <span className="block text-[10px] text-[var(--muted)]">
                      Billed
                    </span>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--ink)]">
                      {moneyPlain(row.totalBilled)}
                    </span>
                  </span>
                  <span className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                    <span className="block text-[10px] text-[var(--muted)]">
                      Received
                    </span>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--success)]">
                      {moneyPlain(row.totalReceived)}
                    </span>
                  </span>
                </span>
              </span>
            </button>
            {open ? (
              <div className="border-t border-[var(--line)] bg-[var(--frost-100)]/40">
                {renderYearRows(row)}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Compact mobile cards — all 11 original Mobile Summary fields; tap for year rows. */
export function MobileSummaryMobileCards({
  rows,
  expandedId,
  onToggle,
  renderYearRows,
}: {
  rows: MobileSummaryRow[];
  expandedId: string | null;
  onToggle: (key: string) => void;
  renderYearRows: (row: MobileSummaryRow) => ReactNode;
}) {
  if (rows.length === 0) {
    return <SummaryMobileEmpty message="No mobile groups match these filters." />;
  }

  return (
    <ul className="space-y-2.5 list-none m-0 p-3 sm:p-4">
      {rows.map((row) => {
        const key =
          !row.mobile || row.mobile === 'No Mobile' ? '__none__' : row.mobile;
        const open = expandedId === key;
        const pansFull = row.pansLinked.join(', ');
        const namesFull = row.namesLinked.join(', ');
        return (
          <li
            key={key}
            className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-sm overflow-hidden"
          >
            <button
              type="button"
              onClick={() => onToggle(key)}
              className="w-full text-left p-3.5 sm:p-4 flex items-start gap-2.5 cursor-pointer min-h-[3rem]"
              aria-expanded={open}
            >
              <span className="mt-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[var(--frost-100)] text-[var(--muted)] shrink-0">
                {open ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
              <span className="min-w-0 flex-1 space-y-1.5">
                <span className="block font-mono text-[15px] sm:text-base font-bold text-[var(--ink)] break-all leading-snug">
                  {!row.mobile || row.mobile === 'No Mobile'
                    ? 'No mobile number'
                    : row.mobile}
                </span>
                <span className="block text-[11px] font-mono text-[var(--muted)] break-words">
                  PANs: {dash(pansFull)}
                </span>
                <span className="block text-[11px] text-[var(--muted)] break-words">
                  Names: {dash(namesFull)}
                </span>
                {row.remark ? (
                  <span className="block text-[11px] text-[var(--muted)] break-words">
                    Note: {row.remark}
                  </span>
                ) : null}
                <span className="flex flex-wrap gap-2">
                  <span className="rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] font-semibold text-[var(--muted)]">
                    {row.yearsFiled} filed
                    {row.firstAy !== '—' ? ` · First ${row.firstAy}` : ''}
                    {row.lastAy !== '—' ? ` · Last ${row.lastAy}` : ''}
                  </span>
                  <span className="rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] font-mono text-[var(--muted)]">
                    Entries {row.totalEntries}
                  </span>
                  <span
                    className={`rounded-lg px-2.5 py-1 font-mono text-[12px] font-bold tabular-nums ${
                      row.outstanding > 0
                        ? 'bg-[var(--primary)] text-white'
                        : 'bg-[var(--success-15)] text-[var(--success)]'
                    }`}
                  >
                    {row.outstanding > 0 ? 'Due ' : ''}
                    {moneyPlain(row.outstanding)}
                  </span>
                </span>
                <span className="grid grid-cols-2 gap-2 pt-1">
                  <span className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                    <span className="block text-[10px] text-[var(--muted)]">
                      Billed
                    </span>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--ink)]">
                      {moneyPlain(row.totalBilled)}
                    </span>
                  </span>
                  <span className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                    <span className="block text-[10px] text-[var(--muted)]">
                      Received
                    </span>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--success)]">
                      {moneyPlain(row.totalReceived)}
                    </span>
                  </span>
                </span>
              </span>
            </button>
            {open ? (
              <div className="border-t border-[var(--line)] bg-[var(--frost-100)]/40 px-3 py-3">
                {renderYearRows(row)}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Compact mobile cards — GST company fields; tap for monthly filing rows. */
export function GstSummaryMobileCards({
  rows,
  expandedId,
  onToggle,
  renderMonthRows,
  onEditCompany,
  onViewHistory,
  onDeleteCompany,
}: {
  rows: Array<GstClientSummaryRow & { hasPortalPassword?: boolean }>;
  expandedId: string | null;
  onToggle: (id: string) => void;
  renderMonthRows: (row: GstClientSummaryRow) => ReactNode;
  onEditCompany?: (row: GstClientSummaryRow) => void;
  onViewHistory?: (row: GstClientSummaryRow) => void;
  onDeleteCompany?: (row: GstClientSummaryRow) => void | Promise<void>;
}) {
  if (rows.length === 0) {
    return <SummaryMobileEmpty message="No companies match these filters." />;
  }

  const hasActions = !!(onEditCompany && onViewHistory && onDeleteCompany);

  return (
    <ul className="space-y-2.5 list-none m-0 p-3 sm:p-4">
      {rows.map((row) => {
        const open = expandedId === row.id;
        return (
          <li
            key={row.id}
            className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-sm overflow-hidden"
          >
            <div className="flex items-start gap-1">
              <button
                type="button"
                onClick={() => onToggle(row.id)}
                className="min-w-0 flex-1 text-left p-3.5 sm:p-4 flex items-start gap-2.5 cursor-pointer min-h-[3rem]"
                aria-expanded={open}
              >
                <span className="mt-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[var(--frost-100)] text-[var(--muted)] shrink-0">
                  {open ? (
                    <ChevronDown className="w-4 h-4" />
                  ) : (
                    <ChevronRight className="w-4 h-4" />
                  )}
                </span>
                <span className="min-w-0 flex-1 space-y-1.5">
                  <span className="block font-display text-[15px] sm:text-base font-bold text-[var(--ink)] break-words leading-snug">
                    {row.companyName}
                  </span>
                  <span className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] font-mono text-[var(--muted)]">
                    <span className="text-[var(--ink)] font-semibold">
                      {row.userId || '—'}
                    </span>
                    {row.phone ? <span>· {row.phone}</span> : null}
                  </span>
                  {row.referenceNumber ? (
                    <span className="block text-[11px] font-mono text-[var(--muted)]">
                      Ref: {row.referenceNumber}
                    </span>
                  ) : null}
                  {row.remark ? (
                    <span className="block text-[11px] text-[var(--muted)] break-words">
                      {row.remark}
                    </span>
                  ) : null}
                  <span className="flex flex-wrap gap-2">
                    <span className="rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] font-semibold text-[var(--muted)]">
                      {row.monthsFiled} month
                      {row.monthsFiled === 1 ? '' : 's'} ·{' '}
                      {moneyPlain(row.totalBilled)}
                    </span>
                    <span
                      className={`rounded-lg px-2.5 py-1 font-mono text-[12px] font-bold tabular-nums ${
                        row.outstanding > 0
                          ? 'bg-[var(--primary)] text-white'
                          : 'bg-[var(--success-15)] text-[var(--success)]'
                      }`}
                    >
                      {row.outstanding > 0 ? 'Due ' : ''}
                      {moneyPlain(row.outstanding)}
                    </span>
                  </span>
                  <span className="grid grid-cols-2 gap-2 pt-1">
                    <span className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                      <span className="block text-[10px] text-[var(--muted)]">
                        Total Recd
                      </span>
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--success)]">
                        {moneyPlain(row.totalReceived)}
                      </span>
                    </span>
                    <span className="rounded-lg bg-[var(--frost-100)] px-2 py-1.5">
                      <span className="block text-[10px] text-[var(--muted)]">
                        Outstanding
                      </span>
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--blue-500)]">
                        {moneyPlain(row.outstanding)}
                      </span>
                    </span>
                  </span>
                  {row.unallocatedReceived > 0 ? (
                    <span
                      className="block text-[10px] text-[var(--muted)] leading-snug"
                      title={GST_OUTSTANDING_UNALLOCATED_EXPLAIN}
                    >
                      {GST_UNALLOCATED_LABEL}{' '}
                      {moneyPlain(row.unallocatedReceived)}. Company Outstanding
                      includes unallocated; monthly does not.
                    </span>
                  ) : null}
                </span>
              </button>
              {hasActions ? (
                <div className="shrink-0 pt-3 pr-3">
                  <CompanyRowMenu
                    onEditDetails={() => onEditCompany!(row)}
                    onViewHistory={() => onViewHistory!(row)}
                    onDelete={() => onDeleteCompany!(row)}
                  />
                </div>
              ) : null}
            </div>
            {/* Outside toggle button so PortalPasswordCell controls are not nested. */}
            <div
              className="flex items-center gap-2 px-3.5 sm:px-4 pb-3 pl-[4.25rem] sm:pl-[4.5rem]"
              role="group"
              aria-label="Portal password"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <span className="text-[10px] font-medium text-[var(--muted)] shrink-0">
                Password
              </span>
              <PortalPasswordCell
                kind="gst"
                id={row.id}
                hasPassword={!!row.hasPortalPassword}
              />
            </div>
            {open ? (
              <div className="border-t border-[var(--line)] bg-[var(--frost-100)]/40 px-3 py-3">
                {renderMonthRows(row)}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
