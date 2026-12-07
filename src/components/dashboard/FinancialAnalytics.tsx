import { useMemo, useState } from 'react';
import { BarChart3, Info } from 'lucide-react';
import { monthKeyLabel, type DashboardModel } from '../../utils/dashboardData.ts';
import { Donut, StackedBars, type BarDatum } from './charts.tsx';
import { Card, SectionTitle, TONE_TEXT, compactInr, inr, pctLabel, type Tone } from './ui.tsx';

const IT_COLOR = 'var(--d-series-it)';
const GST_COLOR = 'var(--d-series-gst)';
const LEGEND = [
  { id: 'it', label: 'IT', color: IT_COLOR },
  { id: 'gst', label: 'GST', color: GST_COLOR },
];

function Kpi({
  label,
  value,
  tone,
  strong,
}: {
  label: string;
  value: number;
  tone: Tone;
  strong?: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-xl border px-3 py-2.5 ${
        strong
          ? 'border-[var(--slate-400)] bg-[var(--d-navy-50)]'
          : 'border-[var(--d-line)] bg-[var(--d-surface)]'
      }`}
    >
      <p className="truncate text-[11px] font-medium uppercase tracking-wide text-[var(--d-muted)]">
        {label}
      </p>
      <p
        className={`mt-1 truncate text-base font-semibold tabular-nums sm:text-lg ${TONE_TEXT[tone]}`}
        title={inr(value)}
      >
        {inr(value)}
      </p>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { id: T; label: string }[];
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex h-12 items-center rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] p-0.5 shadow-[var(--d-shadow)] sm:h-10 sm:p-1"
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`h-full cursor-pointer rounded-lg px-3 text-xs font-semibold ${
            value === o.id
              ? 'bg-[var(--primary)]'
              : 'text-[var(--d-text2)] hover:bg-[var(--d-hover)]'
          }`}
          style={value === o.id ? { color: 'var(--d-surface)' } : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function FinancialAnalytics({
  model,
  id,
}: {
  model: DashboardModel;
  id: string;
}) {
  const [view, setView] = useState<'monthly' | 'fy'>('monthly');
  const [metric, setMetric] = useState<'received' | 'outstanding'>('received');
  const { totals, analytics, range } = model;

  const monthlyData: BarDatum[] = useMemo(
    () =>
      analytics.monthly.map((m) => ({
        key: String(m.key),
        label: m.label,
        short: m.short,
        segments: [
          { id: 'it', label: 'IT', value: m.it, color: IT_COLOR },
          { id: 'gst', label: 'GST', value: m.gst, color: GST_COLOR },
        ],
      })),
    [analytics.monthly]
  );
  const fyData: BarDatum[] = useMemo(
    () =>
      analytics.fyRows.map((r) => ({
        key: r.fy,
        label: r.fy,
        short: r.fy.replace('FY ', ''),
        segments: [
          {
            id: 'it',
            label: 'IT',
            value: metric === 'received' ? r.itReceived : r.itOutstanding,
            color: IT_COLOR,
          },
          {
            id: 'gst',
            label: 'GST',
            value: metric === 'received' ? r.gstReceived : r.gstOutstanding,
            color: GST_COLOR,
          },
        ],
      })),
    [analytics.fyRows, metric]
  );

  const unplaced = analytics.unplaced.it + analytics.unplaced.gst;
  const itRate = totals.it.billed > 0 ? (totals.it.received / totals.it.billed) * 100 : 0;
  const gstRate = totals.gst.billed > 0 ? (totals.gst.received / totals.gst.billed) * 100 : 0;
  const rangeLabel = `${monthKeyLabel(range.startKey)} – ${monthKeyLabel(range.endKey)}`;

  return (
    <Card id={id} className="d-rise p-4 sm:p-5">
      <SectionTitle
        icon={BarChart3}
        tone="navy"
        title="Financial Analytics"
        subtitle={
          view === 'monthly'
            ? `Collections by month · ${rangeLabel}`
            : metric === 'received'
              ? 'Collections by financial year'
              : 'Outstanding by financial year'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            {view === 'fy' ? (
              <Segmented
                label="Chart metric"
                value={metric}
                onChange={setMetric}
                options={[
                  { id: 'received', label: 'Collected' },
                  { id: 'outstanding', label: 'Outstanding' },
                ]}
              />
            ) : null}
            <Segmented
              label="Chart view"
              value={view}
              onChange={setView}
              options={[
                { id: 'monthly', label: 'Monthly' },
                { id: 'fy', label: 'Financial year' },
              ]}
            />
          </div>
        }
      />

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi label="IT collections" value={totals.it.received} tone="navy" />
        <Kpi label="GST collections" value={totals.gst.received} tone="blue" />
        <Kpi label="Total collections" value={totals.combined.received} tone="green" strong />
        <Kpi label="IT outstanding" value={totals.it.outstanding} tone="navy" />
        <Kpi label="GST outstanding" value={totals.gst.outstanding} tone="blue" />
        <Kpi label="Total outstanding" value={totals.combined.outstanding} tone="orange" strong />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          {view === 'monthly' ? (
            <StackedBars
              data={monthlyData}
              legend={LEGEND}
              formatValue={inr}
              formatAxis={compactInr}
              ariaLabel={`Monthly collections, ${rangeLabel}`}
              emptyText="No dated payments in this range."
            />
          ) : (
            <StackedBars
              data={fyData}
              legend={LEGEND}
              formatValue={inr}
              formatAxis={compactInr}
              ariaLabel={`${metric === 'received' ? 'Collections' : 'Outstanding'} by financial year`}
              emptyText="No financial-year data yet."
            />
          )}
          {view === 'monthly' ? (
            <div className="mt-3 space-y-1.5 text-[11px] leading-snug text-[var(--d-muted)]">
              <p className="flex items-start gap-1.5">
                <Info className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  IT receipts appear in the month of their payment date (the full received amount
                  sits in the latest payment month).
                  {analytics.gstByFilingMonth > 0
                    ? ` GST receipts without payment dates (${inr(analytics.gstByFilingMonth)}) appear in their filing month.`
                    : ''}
                </span>
              </p>
              {unplaced > 0 ? (
                <p className="flex items-start gap-1.5">
                  <Info className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    {inr(unplaced)} of received amounts are not plotted (no payment date, or the date
                    is outside this range).
                  </span>
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <aside
          aria-label="IT versus GST comparison"
          className="rounded-xl border border-[var(--d-line)] p-4"
        >
          <h4 className="text-xs font-medium uppercase tracking-wide text-[var(--d-muted)]">
            IT vs GST collections
          </h4>
          <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row lg:flex-col">
            <Donut
              size={132}
              ariaLabel={`IT ${inr(totals.it.received)} and GST ${inr(totals.gst.received)} collected`}
              centerTop={compactInr(totals.combined.received)}
              centerBottom="collected"
              formatValue={inr}
              slices={[
                { id: 'it', label: 'IT', value: totals.it.received, color: IT_COLOR },
                { id: 'gst', label: 'GST', value: totals.gst.received, color: GST_COLOR },
              ]}
            />
            <ul className="w-full space-y-2.5 text-[13px]">
              {[
                { id: 'it', label: 'IT', color: IT_COLOR, received: totals.it.received, rate: itRate },
                { id: 'gst', label: 'GST', color: GST_COLOR, received: totals.gst.received, rate: gstRate },
              ].map((r) => (
                <li key={r.id}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[var(--d-text2)]">
                      <span
                        className="h-2.5 w-2.5 rounded-[3px]"
                        style={{ background: r.color }}
                        aria-hidden="true"
                      />
                      {r.label}
                      <span className="text-[var(--d-muted)]">
                        {totals.combined.received > 0
                          ? pctLabel((r.received / totals.combined.received) * 100)
                          : '0%'}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums text-[var(--d-ink)]">
                      {compactInr(r.received)}
                    </span>
                  </div>
                  <div
                    className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--d-hover)]"
                    role="img"
                    aria-label={`${r.label} collection rate ${pctLabel(r.rate)}`}
                  >
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${Math.min(100, r.rate)}%`, background: r.color }}
                    />
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--d-muted)]">
                    {pctLabel(r.rate)} of billed collected
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </Card>
  );
}
