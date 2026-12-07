import {
  Building2,
  ChevronRight,
  FileText,
  Hourglass,
  IndianRupee,
  Info,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { DashboardModel } from '../../utils/dashboardData.ts';
import { Card, SegmentBar, TONE_SOFT, inr, pctLabel, type Tone } from './ui.tsx';

function IconChip({ icon: Icon, tone }: { icon: LucideIcon; tone: Tone }) {
  return (
    <span
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${TONE_SOFT[tone]}`}
      aria-hidden="true"
    >
      <Icon className="h-[18px] w-[18px]" />
    </span>
  );
}

function CardLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-xs font-medium uppercase tracking-wide text-[var(--d-muted)]">
      {children}
    </p>
  );
}

function BreakdownRow({
  label,
  value,
  color,
  onClick,
  hint,
}: {
  label: string;
  value: string;
  color: string;
  onClick: () => void;
  hint: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className="group flex min-h-10 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--d-hover)]"
    >
      <span className="inline-flex items-center gap-2 text-[13px] text-[var(--d-text2)]">
        <span
          className="h-2.5 w-2.5 rounded-[3px]"
          style={{ background: color }}
          aria-hidden="true"
        />
        {label}
      </span>
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums text-[var(--d-ink)]">
        {value}
        <ChevronRight
          className="h-3.5 w-3.5 text-[var(--d-muted)] transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
    </button>
  );
}

const BIG = 'mt-1.5 text-[26px] font-semibold leading-none tracking-tight tabular-nums text-[var(--d-ink)] sm:text-[28px]';

export function SummaryCards({
  model,
  onOpenIt,
  onOpenGst,
  onJumpAnalytics,
  onJumpPending,
}: {
  model: DashboardModel;
  onOpenIt: () => void;
  onOpenGst: () => void;
  onJumpAnalytics: () => void;
  onJumpPending: () => void;
}) {
  const { totals, it, gst, scopeLabel } = model;
  const fyScope = model.scope.kind === 'fy';
  const scopeWord = fyScope ? scopeLabel : 'all years';

  const itShare = totals.combined.received > 0 ? totals.it.received : 0;
  const gstShare = totals.combined.received > 0 ? totals.gst.received : 0;
  const itOut = totals.combined.outstanding > 0 ? totals.it.outstanding : 0;
  const gstOut = totals.combined.outstanding > 0 ? totals.gst.outstanding : 0;

  return (
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 xl:gap-4"
      aria-label="Business summary"
    >
      {/* 1 — IT clients */}
      <Card className="d-rise">
        <button
          type="button"
          onClick={onOpenIt}
          className="flex h-full w-full cursor-pointer flex-col gap-4 rounded-[var(--d-radius)] p-4 text-left hover:bg-[var(--d-hover)] sm:p-5"
          aria-label={`Total IT clients ${it.totalClients}. Open IT Filling.`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardLabel>Total IT Clients</CardLabel>
              <p className={BIG}>{it.totalClients.toLocaleString('en-IN')}</p>
            </div>
            <IconChip icon={FileText} tone="navy" />
          </div>
          <div className="space-y-1 text-[13px] text-[var(--d-text2)]">
            <p>
              <span className="font-semibold text-[var(--d-green)]">
                {it.withFilings.toLocaleString('en-IN')}
              </span>{' '}
              with filings in {scopeWord}
            </p>
            {fyScope && !it.upcoming ? (
              <p>
                <span className="font-semibold text-[var(--d-orange)]">
                  {it.pending.toLocaleString('en-IN')}
                </span>{' '}
                yet to file
              </p>
            ) : null}
          </div>
          <span className="mt-auto inline-flex items-center gap-1 text-xs font-semibold text-[var(--d-blue)]">
            Open IT Filling <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      </Card>

      {/* 2 — GST companies */}
      <Card className="d-rise">
        <button
          type="button"
          onClick={onOpenGst}
          className="flex h-full w-full cursor-pointer flex-col gap-4 rounded-[var(--d-radius)] p-4 text-left hover:bg-[var(--d-hover)] sm:p-5"
          aria-label={`Total GST companies ${gst.totalCompanies}. Open GST Filing.`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardLabel>Total GST Companies</CardLabel>
              <p className={BIG}>{gst.totalCompanies.toLocaleString('en-IN')}</p>
            </div>
            <IconChip icon={Building2} tone="blue" />
          </div>
          <div className="space-y-1 text-[13px] text-[var(--d-text2)]">
            <p>
              <span className="font-semibold text-[var(--d-green)]">
                {gst.withFilings.toLocaleString('en-IN')}
              </span>{' '}
              with filings in {scopeWord}
            </p>
            {fyScope && !gst.upcoming ? (
              <p>
                <span className="font-semibold text-[var(--d-orange)]">
                  {gst.pendingCompanies.length.toLocaleString('en-IN')}
                </span>{' '}
                with pending months
              </p>
            ) : null}
          </div>
          <span className="mt-auto inline-flex items-center gap-1 text-xs font-semibold text-[var(--d-blue)]">
            Open GST Filing <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      </Card>

      {/* 3 — Received */}
      <Card className="d-rise flex flex-col p-4 sm:p-5">
        <button
          type="button"
          onClick={onJumpAnalytics}
          className="-m-1 flex cursor-pointer items-start justify-between gap-3 rounded-xl p-1 text-left hover:bg-[var(--d-hover)]"
          aria-label={`Total amount received ${inr(totals.combined.received)}. Jump to analytics.`}
        >
          <div>
            <CardLabel>Total Amount Received</CardLabel>
            <p className={BIG}>{inr(totals.combined.received)}</p>
          </div>
          <IconChip icon={IndianRupee} tone="green" />
        </button>
        <div className="mt-4">
          <SegmentBar
            label={`IT ${inr(totals.it.received)}, GST ${inr(totals.gst.received)}`}
            segments={[
              { value: itShare, tone: 'navy', label: 'IT' },
              { value: gstShare, tone: 'blue', label: 'GST' },
            ]}
          />
        </div>
        <div className="mt-2 space-y-0.5">
          <BreakdownRow
            label="IT collections"
            value={inr(totals.it.received)}
            color="var(--d-series-it)"
            onClick={onOpenIt}
            hint="Open IT Filling"
          />
          <BreakdownRow
            label="GST collections"
            value={inr(totals.gst.received)}
            color="var(--d-series-gst)"
            onClick={onOpenGst}
            hint="Open GST Filing"
          />
        </div>
        <p className="mt-auto pt-3 text-xs text-[var(--d-muted)]">
          <span className="font-semibold text-[var(--d-green)]">
            {pctLabel(totals.collectionPct)}
          </span>{' '}
          of {inr(totals.combined.billed)} billed
        </p>
        {totals.gst.unallocatedExcluded && totals.gst.unallocated > 0 ? (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-snug text-[var(--d-muted)]">
            <Info className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
            {inr(totals.gst.unallocated)} of GST company receipts are not allocated to a month and
            are kept out of FY figures.
          </p>
        ) : null}
      </Card>

      {/* 4 — Outstanding */}
      <Card className="d-rise flex flex-col p-4 sm:p-5">
        <button
          type="button"
          onClick={onJumpPending}
          className="-m-1 flex cursor-pointer items-start justify-between gap-3 rounded-xl p-1 text-left hover:bg-[var(--d-hover)]"
          aria-label={`Total outstanding ${inr(totals.combined.outstanding)}. Jump to pending work.`}
        >
          <div>
            <CardLabel>Total Outstanding</CardLabel>
            <p className={BIG}>{inr(totals.combined.outstanding)}</p>
          </div>
          <IconChip icon={Hourglass} tone="orange" />
        </button>
        <div className="mt-4">
          <SegmentBar
            label={`IT ${inr(totals.it.outstanding)}, GST ${inr(totals.gst.outstanding)}`}
            segments={[
              { value: itOut, tone: 'navy', label: 'IT' },
              { value: gstOut, tone: 'blue', label: 'GST' },
            ]}
          />
        </div>
        <div className="mt-2 space-y-0.5">
          <BreakdownRow
            label="IT outstanding"
            value={inr(totals.it.outstanding)}
            color="var(--d-series-it)"
            onClick={onOpenIt}
            hint="Open IT Filling"
          />
          <BreakdownRow
            label="GST outstanding"
            value={inr(totals.gst.outstanding)}
            color="var(--d-series-gst)"
            onClick={onOpenGst}
            hint="Open GST Filing"
          />
        </div>
        <p className="mt-auto pt-3 text-xs text-[var(--d-muted)]">
          <span className="font-semibold text-[var(--d-orange)]">
            {model.pending.outstandingItems.length}
          </span>{' '}
          {model.pending.outstandingItems.length === 1 ? 'account has' : 'accounts have'} dues
        </p>
      </Card>
    </div>
  );
}
