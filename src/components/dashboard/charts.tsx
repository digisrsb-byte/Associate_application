import { useId, useMemo, useState } from 'react';

export interface BarSegment {
  id: string;
  label: string;
  value: number;
  /** Any CSS colour / var(). */
  color: string;
}

export interface BarDatum {
  key: string;
  label: string;
  short: string;
  segments: BarSegment[];
}

export interface LegendItem {
  id: string;
  label: string;
  color: string;
}

function niceMax(max: number): number {
  if (!(max > 0)) return 4;
  const pow = 10 ** Math.floor(Math.log10(max));
  const n = max / pow;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return nice * pow;
}

/** Stacked column chart: HTML/CSS bars, tooltip on hover / focus / tap. */
export function StackedBars({
  data,
  legend,
  formatValue,
  formatAxis,
  height = 220,
  ariaLabel,
  emptyText = 'No data for this period.',
  integerAxis = false,
}: {
  data: BarDatum[];
  legend: LegendItem[];
  formatValue: (n: number) => string;
  formatAxis?: (n: number) => string;
  height?: number;
  ariaLabel: string;
  emptyText?: string;
  integerAxis?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const uid = useId();

  const { axisMax, ticks, hasData } = useMemo(() => {
    const totals = data.map((d) => d.segments.reduce((s, x) => s + Math.max(0, x.value), 0));
    const max = Math.max(0, ...totals);
    const top = integerAxis ? Math.max(4, Math.ceil(max / 4) * 4) : niceMax(max);
    return {
      axisMax: top,
      ticks: [0, 1, 2, 3, 4].map((i) => (top / 4) * i),
      hasData: max > 0,
    };
  }, [data, integerAxis]);

  const axisFmt = formatAxis ?? formatValue;
  const n = data.length;
  // Thin the x labels when there are many columns.
  const labelEvery = n > 18 ? 3 : n > 12 ? 2 : 1;
  const activeDatum = active !== null ? data[active] : null;
  const leftPct = active !== null ? ((active + 0.5) / Math.max(1, n)) * 100 : 0;

  return (
    <div className="min-w-0">
      <ul className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5" aria-label="Legend">
        {legend.map((l) => (
          <li key={l.id} className="inline-flex items-center gap-1.5 text-xs text-[var(--d-text2)]">
            <span
              className="h-2.5 w-2.5 rounded-[3px]"
              style={{ background: l.color }}
              aria-hidden="true"
            />
            {l.label}
          </li>
        ))}
      </ul>

      {n === 0 || !hasData ? (
        <div
          className="flex items-center justify-center rounded-xl border border-dashed border-[var(--d-line)] text-xs text-[var(--d-muted)]"
          style={{ height }}
        >
          {emptyText}
        </div>
      ) : (
        <div className="flex min-w-0 gap-2" role="group" aria-label={ariaLabel}>
          <div
            className="relative w-11 shrink-0 text-right text-[10px] tabular-nums text-[var(--d-muted)] sm:w-14"
            style={{ height }}
            aria-hidden="true"
          >
            {ticks.map((t, i) => (
              <span
                key={t}
                className="absolute right-0 leading-none"
                style={{ bottom: `${(i / 4) * 100}%`, transform: 'translateY(50%)' }}
              >
                {axisFmt(t)}
              </span>
            ))}
          </div>

          <div className="relative min-w-0 flex-1">
            {activeDatum ? (
              <div
                role="status"
                className="pointer-events-none absolute bottom-full z-20 mb-1 w-44 rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] p-2.5 text-xs shadow-[var(--d-shadow-pop)]"
                style={{
                  left: `clamp(5.5rem, ${leftPct}%, calc(100% - 5.5rem))`,
                  transform: 'translateX(-50%)',
                }}
              >
                <p className="font-semibold text-[var(--d-ink)]">{activeDatum.label}</p>
                <ul className="mt-1.5 space-y-1">
                  {activeDatum.segments.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-1.5 text-[var(--d-text2)]">
                        <span
                          className="h-2 w-2 rounded-[2px]"
                          style={{ background: s.color }}
                          aria-hidden="true"
                        />
                        {s.label}
                      </span>
                      <span className="font-semibold tabular-nums text-[var(--d-ink)]">
                        {formatValue(s.value)}
                      </span>
                    </li>
                  ))}
                  {activeDatum.segments.length > 1 ? (
                    <li className="flex items-center justify-between gap-3 border-t border-[var(--d-line)] pt-1">
                      <span className="text-[var(--d-text2)]">Total</span>
                      <span className="font-semibold tabular-nums text-[var(--d-ink)]">
                        {formatValue(
                          activeDatum.segments.reduce((s, x) => s + Math.max(0, x.value), 0)
                        )}
                      </span>
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}

            <div className="relative" style={{ height }}>
              {ticks.map((t, i) => (
                <span
                  key={t}
                  className="absolute left-0 right-0 border-t border-dashed border-[var(--d-line)]"
                  style={{ bottom: `${(i / 4) * 100}%` }}
                  aria-hidden="true"
                />
              ))}
              <div
                className="absolute inset-0 flex items-end gap-[3px] sm:gap-1.5"
                onMouseLeave={() => setActive(null)}
              >
                {data.map((d, i) => {
                  const total = d.segments.reduce((s, x) => s + Math.max(0, x.value), 0);
                  const summary = `${d.label}: ${d.segments
                    .map((s) => `${s.label} ${formatValue(s.value)}`)
                    .join(', ')}`;
                  return (
                    <button
                      key={d.key}
                      type="button"
                      id={`${uid}-${i}`}
                      aria-label={summary}
                      aria-pressed={active === i}
                      onMouseEnter={() => setActive(i)}
                      onFocus={() => setActive(i)}
                      onBlur={() => setActive((cur) => (cur === i ? null : cur))}
                      onClick={() => setActive((cur) => (cur === i ? null : i))}
                      className={`group relative flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-t-md px-[1px] transition-colors ${
                        active === i ? 'bg-[var(--d-hover)]' : 'hover:bg-[var(--d-hover)]'
                      }`}
                    >
                      <span
                        className="flex w-full flex-col-reverse overflow-hidden rounded-t-[5px]"
                        style={{ height: `${Math.min(100, (total / axisMax) * 100)}%` }}
                      >
                        {d.segments.map((s) =>
                          s.value > 0 && total > 0 ? (
                            <span
                              key={s.id}
                              style={{
                                background: s.color,
                                height: `${(s.value / total) * 100}%`,
                              }}
                            />
                          ) : null
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-1.5 flex gap-[3px] sm:gap-1.5" aria-hidden="true">
              {data.map((d, i) => (
                <span
                  key={d.key}
                  className="min-w-0 flex-1 truncate text-center text-[10px] text-[var(--d-muted)]"
                >
                  {i % labelEvery === 0 ? d.short : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color: string;
}

/** Share-of-total donut with a centre label. */
export function Donut({
  slices,
  centerTop,
  centerBottom,
  ariaLabel,
  size = 148,
  formatValue,
}: {
  slices: DonutSlice[];
  centerTop: string;
  centerBottom: string;
  ariaLabel: string;
  size?: number;
  formatValue: (n: number) => string;
}) {
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0);
  let acc = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 42 42" width={size} height={size} role="img" aria-label={ariaLabel}>
        <circle
          cx="21"
          cy="21"
          r="15.9155"
          fill="none"
          stroke="var(--d-hover)"
          strokeWidth="5"
        />
        {total > 0
          ? slices.map((s) => {
              const v = (Math.max(0, s.value) / total) * 100;
              const el = (
                <circle
                  key={s.id}
                  cx="21"
                  cy="21"
                  r="15.9155"
                  fill="none"
                  stroke={s.color}
                  strokeWidth="5"
                  strokeDasharray={`${v} ${100 - v}`}
                  strokeDashoffset={25 - acc}
                >
                  <title>{`${s.label}: ${formatValue(s.value)} (${Math.round(v)}%)`}</title>
                </circle>
              );
              acc += v;
              return el;
            })
          : null}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-lg font-semibold leading-none tabular-nums text-[var(--d-ink)]">
          {centerTop}
        </span>
        <span className="mt-1 text-[10px] uppercase tracking-wide text-[var(--d-muted)]">
          {centerBottom}
        </span>
      </div>
    </div>
  );
}
