import { useState, type ReactNode } from 'react';
import { ChevronRight, ListChecks } from 'lucide-react';
import type { ActivityTarget, DashboardModel } from '../../utils/dashboardData.ts';
import { getGstFinancialYearLabel } from '../../utils/ledgerUtils.ts';
import { Card, LinkButton, SectionTitle, inr } from './ui.tsx';

type ViewId = 'filings' | 'payments' | 'reminders';
const PAGE = 6;
const PER_MODULE = 3;

/** One plain row: name + muted detail on the left, status on the right. */
function Row({
  title,
  meta,
  right,
  onClick,
}: {
  title: string;
  meta: string;
  right?: ReactNode;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-[var(--d-hover)]"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-[var(--d-ink)]">{title}</span>
          <span className="block truncate text-xs text-[var(--d-muted)]">{meta}</span>
        </span>
        {right ? <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">{right}</span> : null}
      </button>
    </li>
  );
}

/** Small, quiet status marker (dot + text, no filled background). */
function Status({ tone, children }: { tone: 'orange' | 'red'; children: ReactNode }) {
  const color = tone === 'red' ? 'text-[var(--d-red)]' : 'text-[var(--d-orange)]';
  const dot = tone === 'red' ? 'bg-[var(--d-red)]' : 'bg-[var(--d-orange)]';
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium ${color}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
      {children}
    </span>
  );
}

function Summary({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 flex-1 px-4 first:pl-0 last:pr-0">
      <p className="truncate text-xs font-medium text-[var(--d-muted)]">{label}</p>
      <p className="mt-1 text-2xl font-semibold leading-none tabular-nums text-[var(--d-orange)]">
        {value.toLocaleString('en-IN')}
      </p>
    </div>
  );
}

function Empty({ title, text }: { title: string; text?: string }) {
  return (
    <div className="px-2 py-8 text-center">
      <p className="text-sm font-semibold text-[var(--d-ink)]">{title}</p>
      {text ? <p className="mt-1 text-xs text-[var(--d-muted)]">{text}</p> : null}
    </div>
  );
}

type FilingItem =
  | { kind: 'it'; id: string; name: string; meta: string }
  | { kind: 'gst'; id: string; name: string; meta: string; fy?: string };

export function PendingWork({
  model,
  id,
  onOpenIt,
  onOpenGst,
  onOpenItClient,
  onOpenGstCompany,
  onOpenTarget,
}: {
  model: DashboardModel;
  id: string;
  onOpenIt: () => void;
  onOpenGst: (fy?: string) => void;
  onOpenItClient: (clientId: string) => void;
  onOpenGstCompany: (companyId: string, fy?: string) => void;
  onOpenTarget: (t: ActivityTarget) => void;
}) {
  const [view, setView] = useState<ViewId>('filings');
  const [expanded, setExpanded] = useState(false);
  const { pending, it, gst } = model;
  const fyScope = model.scope.kind === 'fy';

  const itCount = it.pending;
  const gstCount = fyScope ? gst.pendingCompanies.length : gst.pending;

  const views: { id: ViewId; label: string; count: number }[] = [
    { id: 'filings', label: 'Pending filings', count: it.pendingClients.length + gst.pendingCompanies.length },
    { id: 'payments', label: 'Outstanding payments', count: pending.outstandingItems.length },
    { id: 'reminders', label: 'Reminders', count: pending.reminders.length },
  ];

  const switchView = (v: ViewId) => {
    setView(v);
    setExpanded(false);
  };

  const toggle = (total: number) =>
    total > PAGE ? (
      <LinkButton onClick={() => setExpanded((v) => !v)} className="mt-1">
        {expanded ? 'Show fewer' : `Show all ${total}`}
      </LinkButton>
    ) : null;

  const ayText = it.ayLabels.join(', ');
  const itItems: FilingItem[] = it.pendingClients.map((c) => ({
    kind: 'it',
    id: c.id,
    name: c.name,
    meta: `IT Filing · ${fyScope && ayText ? ayText : c.lastAy ? `last filed ${c.lastAy}` : 'no filing yet'}`,
  }));
  const gstItems: FilingItem[] = gst.pendingCompanies.map((c) => {
    const months = c.pendingMonths.length === 1
      ? c.pendingMonths[0]
      : c.pendingMonths.length
      ? c.pendingMonths.slice(0, 3).map((m) => m.slice(0, 3)).join(', ') +
        (c.pendingMonths.length > 3 ? ` +${c.pendingMonths.length - 3}` : '')
      : 'no filing yet';
    const first = c.pendingMonths[0];
    return {
      kind: 'gst',
      id: c.id,
      name: c.companyName,
      meta: `GST Filing · ${months}`,
      fy: first ? getGstFinancialYearLabel(first) || undefined : undefined,
    };
  });

  // Collapsed: a few of each module (existing order kept); expanded: everything.
  const gstShown = Math.min(gstItems.length, Math.max(PER_MODULE, PAGE - itItems.length));
  const itShown = Math.min(itItems.length, PAGE - Math.min(gstItems.length, PER_MODULE));
  const filingItems = expanded
    ? [...itItems, ...gstItems]
    : [...itItems.slice(0, itShown), ...gstItems.slice(0, gstShown)];
  const filingTotal = itItems.length + gstItems.length;

  let body: ReactNode;
  if (view === 'filings') {
    body =
      filingTotal === 0 ? (
        <Empty
          title={it.upcoming && gst.upcoming ? 'Nothing due yet' : 'No pending filings'}
          text={
            it.upcoming && gst.upcoming
              ? 'This financial year has not started.'
              : 'Every IT client and GST company is up to date for this view.'
          }
        />
      ) : (
        <>
          <ul className="divide-y divide-[var(--d-line)]">
            {filingItems.map((f) => (
              <Row
                key={`${f.kind}-${f.id}`}
                title={f.name}
                meta={f.meta}
                right={<Status tone="orange">Pending</Status>}
                onClick={() => (f.kind === 'it' ? onOpenItClient(f.id) : onOpenGstCompany(f.id, f.fy))}
              />
            ))}
          </ul>
          {toggle(filingTotal)}
        </>
      );
  } else if (view === 'payments') {
    const items = pending.outstandingItems;
    const shown = expanded ? items : items.slice(0, PAGE);
    body =
      items.length === 0 ? (
        <Empty title="No outstanding payments" text="Everything billed in this view has been received." />
      ) : (
        <>
          <ul className="divide-y divide-[var(--d-line)]">
            {shown.map((o) => (
              <Row
                key={`${o.kind}-${o.id}`}
                title={o.name}
                meta={`${o.kind === 'it' ? 'IT Filing' : 'GST Filing'} · ${o.sub}`}
                right={
                  <>
                    <span className="text-[13px] font-semibold tabular-nums text-[var(--d-ink)]">
                      {inr(o.outstanding)}
                    </span>
                    <Status tone={o.status === 'unpaid' ? 'red' : 'orange'}>
                      {o.status === 'unpaid' ? 'Unpaid' : 'Part paid'}
                    </Status>
                  </>
                }
                onClick={() => (o.kind === 'it' ? onOpenItClient(o.id) : onOpenGstCompany(o.id, o.fy))}
              />
            ))}
          </ul>
          {toggle(items.length)}
        </>
      );
  } else {
    body =
      pending.reminders.length === 0 ? (
        <Empty title="No reminders" text="Nothing needs a second look right now." />
      ) : (
        <ul className="divide-y divide-[var(--d-line)]">
          {pending.reminders.map((r) => (
            <Row key={r.id} title={r.title} meta={r.detail} onClick={() => onOpenTarget(r.target)} />
          ))}
        </ul>
      );
  }

  return (
    <Card id={id} className="d-rise flex flex-col p-4 sm:p-5">
      <SectionTitle
        icon={ListChecks}
        tone="orange"
        title="Pending Work & Alerts"
        subtitle="Items that may need your attention."
      />

      <div className="mt-4 flex divide-x divide-[var(--d-line)]">
        <Summary label="Pending IT filings" value={itCount} />
        <Summary label="Pending GST filings" value={gstCount} />
      </div>

      <div
        role="tablist"
        aria-label="Pending work categories"
        className="mt-4 flex gap-3 overflow-x-auto sm:gap-4 overflow-y-hidden shadow-[inset_0_-1px_0_var(--d-line)]"
      >
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            onClick={() => switchView(v.id)}
            className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 text-xs font-semibold sm:min-h-9 ${
              view === v.id
                ? 'border-[var(--d-blue)] text-[var(--d-navy)]'
                : 'border-transparent text-[var(--d-muted)] hover:border-[var(--d-line)] hover:text-[var(--d-ink)]'
            }`}
          >
            {v.id === 'payments' ? (
              <>
                <span className="sm:hidden" aria-hidden="true">
                  Payments
                </span>
                <span className="sr-only sm:not-sr-only">{v.label}</span>
              </>
            ) : (
              v.label
            )}
            <span className="tabular-nums text-[var(--d-muted)]">{v.count}</span>
          </button>
        ))}
      </div>

      <div key={view} role="tabpanel" className="d-fade mt-2 min-h-[8rem]">
        {body}
      </div>

      <div className="mt-auto pt-3">
        {view === 'filings' ? (
          <div className="flex flex-wrap items-center gap-x-2">
            <LinkButton onClick={onOpenIt}>
              Open IT Filling <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </LinkButton>
            <LinkButton onClick={() => onOpenGst(fyScope ? model.scopeLabel : undefined)}>
              Open GST Filing <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </LinkButton>
          </div>
        ) : null}
        <p className="mt-2 border-t border-[var(--d-line)] pt-3 text-[11px] leading-snug text-[var(--d-muted)]">
          Due dates are not stored in the ledger, so overdue status is not shown. “Unpaid” means billed
          with nothing received yet.
        </p>
      </div>
    </Card>
  );
}
