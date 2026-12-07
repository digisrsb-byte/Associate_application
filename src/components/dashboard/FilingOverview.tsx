import { useId, useState, type ReactNode } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { DashboardModel, GstMonthRow } from '../../utils/dashboardData.ts';
import { getGstFinancialYearLabel } from '../../utils/ledgerUtils.ts';
import {
  Card,
  EmptyState,
  LinkButton,
  SectionTitle,
  SegmentBar,
  StatusPill,
  TONE_TEXT,
  compactInr,
  pctLabel,
  type Tone,
} from './ui.tsx';

/* ------------------------------------------------------------------ */
/* Shared building blocks — IT and GST use exactly the same structure  */
/* ------------------------------------------------------------------ */

/** One flat figure in the three-column stat row (no box, thin dividers). */
function OverviewStat({
  label,
  value,
  tone,
  onClick,
  hint,
}: {
  label: string;
  value: number;
  tone: Tone;
  onClick: () => void;
  hint: string;
}) {
  const shown = value.toLocaleString('en-IN');
  return (
    <div className="min-w-0 px-1 first:pl-0 last:pr-0">
      <button
        type="button"
        onClick={onClick}
        title={hint}
        aria-label={`${label}: ${shown}. ${hint}`}
        className="min-h-[4.25rem] w-full min-w-0 cursor-pointer rounded-lg px-2 py-2 text-left hover:bg-[var(--d-hover)]"
      >
        <span className="block truncate text-xs font-medium text-[var(--d-muted)]">{label}</span>
        <span
          className={`mt-1 block text-2xl font-semibold leading-none tabular-nums ${TONE_TEXT[tone]}`}
        >
          {shown}
        </span>
      </button>
    </div>
  );
}

interface OverviewStatDef {
  label: string;
  value: number;
  tone: Tone;
  hint: string;
  onClick: () => void;
}

/**
 * Card shell shared by the IT and GST overviews:
 * heading → three stats → one slim progress bar → footer line → optional details.
 */
function OverviewCard({
  icon,
  tone,
  title,
  subtitle,
  onOpen,
  stats,
  progress,
  footnote,
  upcoming,
  children,
}: {
  icon: LucideIcon;
  tone: Tone;
  title: string;
  subtitle: string;
  onOpen: () => void;
  stats: [OverviewStatDef, OverviewStatDef, OverviewStatDef];
  progress: {
    completed: number;
    total: number;
    pct: number;
    segments: { value: number; tone: Tone; label: string }[];
    ariaLabel: string;
  };
  footnote: string;
  upcoming: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();

  return (
    <Card className="d-rise d-filing-card flex flex-col self-start p-4 sm:p-5">
      <SectionTitle
        icon={icon}
        tone={tone}
        title={title}
        subtitle={subtitle}
        action={
          <LinkButton onClick={onOpen}>
            Open <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </LinkButton>
        }
      />

      <div className="-mx-2 mt-4 grid grid-cols-3 divide-x divide-[var(--d-line)]">
        {stats.map((s) => (
          <OverviewStat key={s.label} {...s} />
        ))}
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-baseline justify-between gap-3 text-xs">
          <span className="text-[var(--d-muted)]">
            {progress.total > 0
              ? `${progress.completed.toLocaleString('en-IN')} of ${progress.total.toLocaleString('en-IN')} completed`
              : 'Nothing to track yet'}
          </span>
          <span className="tabular-nums">
            <span className="text-sm font-semibold text-[var(--d-green)]">
              {pctLabel(progress.pct)}
            </span>{' '}
            <span className="text-[var(--d-muted)]">complete</span>
          </span>
        </div>
        <SegmentBar height="h-2" label={progress.ariaLabel} segments={progress.segments} />
        <p className="mt-2 text-xs text-[var(--d-muted)]">{footnote}</p>
        {upcoming ? (
          <p className="mt-1 text-xs text-[var(--d-muted)]">
            This financial year has not started, so nothing is due yet.
          </p>
        ) : null}
      </div>

      <div className="mt-3 border-t border-[var(--d-line)] pt-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={detailsId}
          className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1 text-xs font-semibold text-[var(--d-blue)] hover:bg-[var(--d-blue-50)]"
        >
          <span>{open ? 'Hide details' : 'View details'}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
        {open ? (
          <div id={detailsId} className="d-fade mt-2 space-y-5 pb-1">
            {children}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function SubHeading({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--d-muted)]">
        {children}
      </h4>
      {count && count > 0 ? <StatusPill tone="orange">{count}</StatusPill> : null}
    </div>
  );
}

function ListRow({
  title,
  meta,
  right,
  onClick,
}: {
  title: string;
  meta?: string;
  right?: ReactNode;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--d-hover)]"
      >
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold text-[var(--d-ink)]">
            {title}
          </span>
          {meta ? (
            <span className="block truncate text-xs text-[var(--d-muted)]">{meta}</span>
          ) : null}
        </span>
        <span className="inline-flex shrink-0 items-center gap-2">
          {right}
          <ChevronRight className="h-4 w-4 text-[var(--d-muted)]" aria-hidden="true" />
        </span>
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* IT Filing Overview                                                  */
/* ------------------------------------------------------------------ */

export function ItFilingOverview({
  model,
  onOpenIt,
  onOpenItClient,
}: {
  model: DashboardModel;
  onOpenIt: () => void;
  onOpenItClient: (clientId: string) => void;
}) {
  const { it } = model;
  const [showAllYears, setShowAllYears] = useState(false);
  const rows = showAllYears ? it.yearRows : it.yearRows.slice(0, 5);
  const base = it.completed + it.inProgress + it.pending;
  const fyScope = model.scope.kind === 'fy';
  const subtitle = fyScope
    ? `${model.scopeLabel}${it.ayLabels.length ? ` · ${it.ayLabels.join(', ')}` : ''}`
    : 'All assessment years';

  return (
    <OverviewCard
      icon={FileText}
      tone="blue"
      title="IT Filing Overview"
      subtitle={subtitle}
      onOpen={onOpenIt}
      stats={[
        {
          label: 'Total filings',
          value: base,
          tone: 'navy',
          hint: fyScope
            ? 'Registered clients for this year. Open IT Filling.'
            : 'Clients across all years. Open IT Filling.',
          onClick: onOpenIt,
        },
        {
          label: 'Completed',
          value: it.completed,
          tone: 'green',
          hint: 'Entries with a filing date. Open IT Filling.',
          onClick: onOpenIt,
        },
        {
          label: fyScope ? 'Pending' : 'No filing yet',
          value: it.pending,
          tone: 'orange',
          hint: fyScope
            ? 'Registered clients with no entry for this year. Open IT Filling.'
            : 'Clients without any filing. Open IT Filling.',
          onClick: onOpenIt,
        },
      ]}
      progress={{
        completed: it.completed,
        total: base,
        pct: it.progressPct,
        ariaLabel: `${it.completed} completed, ${it.inProgress} in progress, ${it.pending} pending`,
        segments: [
          { value: it.completed, tone: 'green', label: 'Completed' },
          { value: it.inProgress, tone: 'info', label: 'In progress' },
          { value: it.pending, tone: 'orange', label: 'Pending' },
        ],
      }}
      footnote={`${it.totalClients.toLocaleString('en-IN')} ${
        it.totalClients === 1 ? 'client' : 'clients'
      }${it.inProgress > 0 ? ` · ${it.inProgress.toLocaleString('en-IN')} in progress (saved without a filing date)` : ''}`}
      upcoming={it.upcoming}
    >
      <section>
        <SubHeading>Year-wise filing summary</SubHeading>
        {it.yearRows.length === 0 ? (
          <EmptyState compact icon={FileText} title="No IT filings recorded yet" />
        ) : (
          <>
            <ul className="mt-2 divide-y divide-[var(--d-line)]">
              {rows.map((r) => {
                const selected = fyScope && r.fy === model.scopeLabel;
                return (
                  <li
                    key={r.ay}
                    className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-2 py-2.5 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto] ${
                      selected ? 'rounded-lg bg-[var(--d-navy-50)]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-[var(--d-ink)]">
                        {r.ay}
                      </p>
                      <p className="text-[11px] text-[var(--d-muted)]">
                        {r.completed}/{r.entries} filed
                      </p>
                    </div>
                    <div className="order-3 col-span-2 sm:order-none sm:col-span-1">
                      <SegmentBar
                        label={`${pctLabel(r.collectionPct)} collected`}
                        segments={[
                          { value: r.received, tone: 'green', label: 'Received' },
                          { value: r.outstanding, tone: 'orange', label: 'Outstanding' },
                        ]}
                      />
                    </div>
                    <div className="text-right text-xs tabular-nums">
                      <p className="font-semibold text-[var(--d-green)]">{compactInr(r.received)}</p>
                      <p className="text-[var(--d-orange)]">{compactInr(r.outstanding)} due</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            {it.yearRows.length > 5 ? (
              <LinkButton onClick={() => setShowAllYears((v) => !v)} className="mt-1">
                {showAllYears ? 'Show fewer years' : `Show all ${it.yearRows.length} years`}
              </LinkButton>
            ) : null}
          </>
        )}
      </section>

      <section>
        <SubHeading count={it.pending}>Pending clients</SubHeading>
        {it.pendingClients.length === 0 ? (
          <EmptyState
            compact
            icon={CheckCircle2}
            title={it.upcoming ? 'Nothing due yet' : 'No pending clients'}
            text={
              it.upcoming
                ? undefined
                : fyScope
                  ? 'Every registered client has an entry for this financial year.'
                  : 'Every client has at least one filing.'
            }
          />
        ) : (
          <>
            <ul className="mt-2">
              {it.pendingClients.slice(0, 5).map((c) => (
                <ListRow
                  key={c.id}
                  title={c.name}
                  meta={`${c.pan || 'No PAN'}${c.lastAy ? ` · last filed ${c.lastAy}` : ' · no filings yet'}`}
                  right={<StatusPill tone="orange">Pending</StatusPill>}
                  onClick={() => onOpenItClient(c.id)}
                />
              ))}
            </ul>
            {it.pendingClients.length > 5 ? (
              <LinkButton onClick={onOpenIt} className="mt-1">
                View all {it.pendingClients.length} in IT Filling
              </LinkButton>
            ) : null}
          </>
        )}
      </section>
    </OverviewCard>
  );
}

/* ------------------------------------------------------------------ */
/* GST Filing Overview                                                 */
/* ------------------------------------------------------------------ */

function monthTone(r: GstMonthRow): Tone {
  if (r.isFuture) return 'gray';
  if (r.expected === 0) return 'gray';
  if (r.pending === 0) return 'green';
  return r.filed === 0 ? 'red' : 'orange';
}

export function GstFilingOverview({
  model,
  onOpenGst,
  onOpenGstFy,
  onOpenGstCompany,
}: {
  model: DashboardModel;
  onOpenGst: () => void;
  onOpenGstFy: (fy?: string) => void;
  onOpenGstCompany: (companyId: string, fy?: string) => void;
}) {
  const { gst } = model;
  const fyScope = model.scope.kind === 'fy';
  const subtitle = fyScope ? `${model.scopeLabel} · Apr – Mar` : 'Last 12 months';
  const total = gst.completed + gst.pending;
  const openFy = () => onOpenGstFy(fyScope ? model.scopeLabel : undefined);

  return (
    <OverviewCard
      icon={Building2}
      tone="blue"
      title="GST Filing Overview"
      subtitle={subtitle}
      onOpen={onOpenGst}
      stats={[
        {
          label: 'Total filings',
          value: total,
          tone: 'navy',
          hint: fyScope
            ? 'Company-months due so far this year. Open GST Filing.'
            : 'Company-months and companies without a filing. Open GST Filing.',
          onClick: onOpenGst,
        },
        {
          label: 'Completed',
          value: gst.completed,
          tone: 'green',
          hint: 'Company-months with a filing entry. Open GST Filing.',
          onClick: openFy,
        },
        {
          label: fyScope ? 'Pending' : 'No filing yet',
          value: gst.pending,
          tone: 'orange',
          hint: fyScope
            ? 'Company-months up to the current month with no filing entry. Open GST Filing.'
            : 'Companies without any filing. Open GST Filing.',
          onClick: openFy,
        },
      ]}
      progress={{
        completed: gst.completed,
        total,
        pct: gst.progressPct,
        ariaLabel: `${gst.completed} filed, ${gst.pending} pending`,
        segments: [
          { value: gst.completed, tone: 'green', label: 'Completed' },
          { value: gst.pending, tone: 'orange', label: 'Pending' },
        ],
      }}
      footnote={`${gst.totalCompanies.toLocaleString('en-IN')} ${
        gst.totalCompanies === 1 ? 'company' : 'companies'
      }`}
      upcoming={gst.upcoming}
    >
      <section>
        <SubHeading>Month-wise filing summary</SubHeading>
        {gst.totalCompanies === 0 ? (
          <EmptyState compact icon={Building2} title="No GST companies yet" />
        ) : (
          <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {gst.monthRows.map((r) => {
              const tone = monthTone(r);
              const pctFiled = r.expected > 0 ? (r.filed / r.expected) * 100 : 0;
              return (
                <li key={r.key}>
                  <button
                    type="button"
                    onClick={() => onOpenGstFy(getGstFinancialYearLabel(r.month) || undefined)}
                    title={
                      r.isFuture
                        ? `${r.month}: not started`
                        : `${r.month}: ${r.filed} filed, ${r.pending} pending`
                    }
                    aria-label={`${r.month}: ${r.filed} filed, ${r.pending} pending. Open GST Filing.`}
                    className={`w-full cursor-pointer rounded-xl border px-2 py-2 text-left hover:bg-[var(--d-hover)] ${
                      r.isCurrent ? 'border-[var(--d-blue)]' : 'border-[var(--d-line)]'
                    } ${r.isFuture ? 'opacity-55' : ''}`}
                  >
                    <p className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[var(--d-ink)]">
                      <span>{r.month.slice(0, 3)}</span>
                      <span className="text-[10px] font-medium text-[var(--d-muted)]">
                        {r.month.slice(-2)}
                      </span>
                    </p>
                    <p className={`mt-0.5 text-sm font-semibold tabular-nums ${TONE_TEXT[tone]}`}>
                      {r.isFuture ? '—' : `${r.filed}/${r.expected}`}
                    </p>
                    <span
                      className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--d-hover)]"
                      aria-hidden="true"
                    >
                      <span
                        className={`block h-full rounded-full ${
                          tone === 'green'
                            ? 'bg-[var(--d-green)]'
                            : tone === 'red'
                              ? 'bg-[var(--d-red)]'
                              : tone === 'orange'
                                ? 'bg-[var(--d-orange)]'
                                : 'bg-[var(--d-line)]'
                        }`}
                        style={{ width: `${pctFiled}%` }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 flex items-center gap-3 text-[11px] text-[var(--d-muted)]">
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3 w-3" aria-hidden="true" /> filed / companies expected
          </span>
        </p>
      </section>

      <section>
        <SubHeading count={gst.pendingCompanies.length}>Company-wise pending</SubHeading>
        {gst.pendingCompanies.length === 0 ? (
          <EmptyState
            compact
            icon={CheckCircle2}
            title={gst.upcoming ? 'Nothing due yet' : 'No pending companies'}
            text={gst.upcoming ? undefined : 'Every company has filed for the months due.'}
          />
        ) : (
          <>
            <ul className="mt-2">
              {gst.pendingCompanies.slice(0, 5).map((c) => {
                const first = c.pendingMonths[0];
                const shown = c.pendingMonths.slice(0, 3).map((m) => m.slice(0, 3)).join(', ');
                const more = c.pendingMonths.length - 3;
                return (
                  <ListRow
                    key={c.id}
                    title={c.companyName}
                    meta={
                      c.pendingMonths.length
                        ? `Pending: ${shown}${more > 0 ? ` +${more} more` : ''}`
                        : 'No filings yet'
                    }
                    right={
                      <StatusPill tone="orange">
                        {c.pendingMonths.length
                          ? `${c.pendingMonths.length} ${c.pendingMonths.length === 1 ? 'month' : 'months'}`
                          : 'Pending'}
                      </StatusPill>
                    }
                    onClick={() =>
                      onOpenGstCompany(c.id, first ? getGstFinancialYearLabel(first) || undefined : undefined)
                    }
                  />
                );
              })}
            </ul>
            {gst.pendingCompanies.length > 5 ? (
              <LinkButton onClick={onOpenGst} className="mt-1">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                View all {gst.pendingCompanies.length} in GST Filing
              </LinkButton>
            ) : null}
          </>
        )}
      </section>
    </OverviewCard>
  );
}
