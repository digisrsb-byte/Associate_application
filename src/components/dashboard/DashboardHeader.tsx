import { Bell, CalendarDays, RefreshCw } from 'lucide-react';
import type { RangePreset } from '../../utils/dashboardData.ts';
import { monthKeyToInput, type MonthRange } from '../../utils/dashboardData.ts';

export const ALL_YEARS = 'all';

const PRESETS: { id: RangePreset; label: string; title: string }[] = [
  { id: 'full', label: 'Full', title: 'Whole financial year' },
  { id: 'last3', label: '3M', title: 'Last 3 months' },
  { id: 'last6', label: '6M', title: 'Last 6 months' },
  { id: 'custom', label: 'Custom', title: 'Pick a month range' },
];

function welcomeName(email?: string | null): string {
  const local = (email || '').split('@')[0] || '';
  const word = local.split(/[._\-+0-9]+/).filter(Boolean)[0] || '';
  return word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : '';
}

export function DashboardHeader({
  userEmail,
  now,
  fyOptions,
  fyValue,
  onFyChange,
  preset,
  onPresetChange,
  custom,
  onCustomChange,
  range,
  onRefresh,
  refreshing,
  alertCount,
  onBellClick,
}: {
  userEmail?: string | null;
  now: Date;
  fyOptions: string[];
  fyValue: string;
  onFyChange: (v: string) => void;
  preset: RangePreset;
  onPresetChange: (p: RangePreset) => void;
  custom: { from: string; to: string };
  onCustomChange: (c: { from: string; to: string }) => void;
  range: MonthRange;
  onRefresh: () => void;
  refreshing?: boolean;
  alertCount: number;
  onBellClick: () => void;
}) {
  const name = welcomeName(userEmail);
  const dateLabel = now.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <header className="space-y-3">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--d-ink)] sm:text-[28px]">
            Business Overview
          </h1>
          <p className="mt-1 text-sm text-[var(--d-text2)]">
            {greeting}
            {name ? `, ${name}` : ''}. Here is how the office is doing.
          </p>
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-[var(--d-muted)]">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            <time dateTime={now.toISOString().slice(0, 10)}>{dateLabel}</time>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="dash-fy">
            Financial year
          </label>
          <select
            id="dash-fy"
            value={fyValue}
            onChange={(e) => onFyChange(e.target.value)}
            className="d-select h-11 min-w-[9.5rem] cursor-pointer rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] py-0 pl-3 pr-8 text-sm font-semibold text-[var(--d-ink)] shadow-[var(--d-shadow)] sm:h-10"
          >
            {[...fyOptions].reverse().map((fy) => (
              <option key={fy} value={fy}>
                {fy}
              </option>
            ))}
            <option value={ALL_YEARS}>All years</option>
          </select>

          <div
            role="group"
            aria-label="Date range for collections and trends"
            className="inline-flex h-12 items-center rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] p-0.5 shadow-[var(--d-shadow)] sm:h-10 sm:p-1"
          >
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                title={p.title}
                aria-pressed={preset === p.id}
                onClick={() => onPresetChange(p.id)}
                className={`h-full cursor-pointer rounded-lg px-2.5 text-xs font-semibold transition-colors sm:px-3 ${
                  preset === p.id
                    ? 'bg-[var(--primary)] text-white'
                    : 'text-[var(--d-text2)] hover:bg-[var(--d-hover)]'
                }`}
                style={preset === p.id ? { color: 'var(--d-surface)' } : undefined}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Refresh dashboard data"
            title="Reload the latest records"
            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] text-sm font-semibold text-[var(--d-ink)] shadow-[var(--d-shadow)] hover:bg-[var(--d-hover)] disabled:cursor-wait disabled:opacity-60 sm:h-10 sm:w-auto sm:px-3"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={onBellClick}
            aria-label={
              alertCount > 0
                ? `${alertCount} items need attention — go to pending work`
                : 'No pending items'
            }
            title={alertCount > 0 ? 'Items needing attention' : 'Nothing pending'}
            className="relative inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] text-[var(--d-ink)] shadow-[var(--d-shadow)] hover:bg-[var(--d-hover)] sm:h-10 sm:w-10"
          >
            <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
            {alertCount > 0 ? (
              <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[10px] font-bold leading-[18px] text-white">
                {alertCount > 99 ? '99+' : alertCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {preset === 'custom' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--d-text2)]">
          <label className="inline-flex items-center gap-2">
            From
            <input
              type="month"
              value={custom.from || monthKeyToInput(range.startKey)}
              onChange={(e) => onCustomChange({ ...custom, from: e.target.value })}
              className="h-10 rounded-lg border border-[var(--d-line)] bg-[var(--d-surface)] px-2 text-sm text-[var(--d-ink)]"
            />
          </label>
          <label className="inline-flex items-center gap-2">
            To
            <input
              type="month"
              value={custom.to || monthKeyToInput(range.endKey)}
              onChange={(e) => onCustomChange({ ...custom, to: e.target.value })}
              className="h-10 rounded-lg border border-[var(--d-line)] bg-[var(--d-surface)] px-2 text-sm text-[var(--d-ink)]"
            />
          </label>
        </div>
      ) : null}
    </header>
  );
}
