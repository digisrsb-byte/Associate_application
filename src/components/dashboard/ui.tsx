import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatCurrency } from '../../utils/ledgerUtils.ts';

/** 'blue' is the teal accent; 'info' is the restrained light-teal "in progress" shade. */
export type Tone = 'navy' | 'blue' | 'info' | 'green' | 'orange' | 'red' | 'gray';

export const TONE_TEXT: Record<Tone, string> = {
  navy: 'text-[var(--d-navy)]',
  blue: 'text-[var(--d-blue)]',
  info: 'text-[var(--d-info)]',
  green: 'text-[var(--d-green)]',
  orange: 'text-[var(--d-orange)]',
  red: 'text-[var(--d-red)]',
  gray: 'text-[var(--d-muted)]',
};

export const TONE_SOFT: Record<Tone, string> = {
  navy: 'bg-[var(--d-navy-50)] text-[var(--d-navy)]',
  blue: 'bg-[var(--d-blue-50)] text-[var(--d-blue)]',
  info: 'bg-[var(--d-info-50)] text-[var(--d-info)]',
  green: 'bg-[var(--d-green-50)] text-[var(--d-green)]',
  orange: 'bg-[var(--d-orange-50)] text-[var(--d-orange)]',
  red: 'bg-[var(--d-red-50)] text-[var(--d-red)]',
  gray: 'bg-[var(--d-hover)] text-[var(--d-muted)]',
};

export const TONE_SOLID: Record<Tone, string> = {
  navy: 'bg-[var(--d-navy)]',
  blue: 'bg-[var(--d-blue)]',
  info: 'bg-[var(--d-info)]',
  green: 'bg-[var(--d-green)]',
  orange: 'bg-[var(--d-orange)]',
  red: 'bg-[var(--d-red)]',
  gray: 'bg-[var(--d-line)]',
};

/** Full rupee amount, never negative. */
export function inr(n: number): string {
  return formatCurrency(Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));
}

/** Strip trailing fractional zeros without open-ended regex (S8786). */
function trimTrailingFractionalZeros(raw: string): string {
  if (!raw.includes('.')) return raw;
  let end = raw.length;
  while (end > 0 && raw[end - 1] === '0') end--;
  if (end > 0 && raw[end - 1] === '.') end--;
  return raw.slice(0, end);
}

/** Compact rupee amount for tight spaces (₹1.2 L, ₹3.4 Cr). */
export function compactInr(n: number): string {
  const v = Math.max(0, Number.isFinite(n) ? n : 0);
  if (v >= 1e7) {
    return `₹${trimTrailingFractionalZeros((v / 1e7).toFixed(v >= 1e8 ? 0 : 2))} Cr`;
  }
  if (v >= 1e5) {
    return `₹${trimTrailingFractionalZeros((v / 1e5).toFixed(v >= 1e6 ? 1 : 2))} L`;
  }
  if (v >= 1e3) {
    const k = (v / 1e3).toFixed(1);
    return `₹${k.endsWith('.0') ? k.slice(0, -2) : k} K`;
  }
  return `₹${Math.round(v)}`;
}

export function pctLabel(n: number): string {
  if (!Number.isFinite(n)) return '0%';
  return `${Math.round(n)}%`;
}

export function Card({
  children,
  className = '',
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={`min-w-0 rounded-[var(--d-radius)] border border-[var(--d-line)] bg-[var(--d-surface)] shadow-[var(--d-shadow)] ${className}`}
    >
      {children}
    </section>
  );
}

export function SectionTitle({
  icon: Icon,
  title,
  subtitle,
  action,
  tone = 'navy',
}: {
  icon?: LucideIcon;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-center gap-2.5">
        {Icon ? (
          <span
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${TONE_SOFT[tone]}`}
            aria-hidden="true"
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
        ) : null}
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold leading-tight text-[var(--d-ink)]">
            {title}
          </h3>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-[var(--d-muted)]">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {action}
    </div>
  );
}

export function StatusPill({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE_SOFT[tone]}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${TONE_SOLID[tone]}`}
        aria-hidden="true"
      />
      {children}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
  compact,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${
        compact ? 'px-3 py-6' : 'px-4 py-10'
      }`}
    >
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--d-hover)] text-[var(--d-muted)]">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="mt-2.5 text-sm font-semibold text-[var(--d-ink)]">{title}</p>
      {text ? (
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--d-muted)]">
          {text}
        </p>
      ) : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/** Multi-segment progress bar (segments are percentages of the whole). */
export function SegmentBar({
  segments,
  label,
  height = 'h-2',
}: {
  segments: { value: number; tone: Tone; label: string }[];
  label: string;
  height?: string;
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  return (
    <div
      role="img"
      aria-label={label}
      className={`flex w-full overflow-hidden rounded-full bg-[var(--d-hover)] ${height}`}
    >
      {total > 0
        ? segments.map((s) =>
            s.value > 0 ? (
              <span
                key={s.label}
                title={`${s.label}: ${s.value}`}
                className={`${TONE_SOLID[s.tone]} first:rounded-l-full last:rounded-r-full`}
                style={{ width: `${(s.value / total) * 100}%` }}
              />
            ) : null
          )
        : null}
    </div>
  );
}

export function LinkButton({
  children,
  onClick,
  className = '',
}: {
  children: ReactNode;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex min-h-11 cursor-pointer sm:min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--d-blue)] hover:bg-[var(--d-blue-50)] ${className}`}
    >
      {children}
    </button>
  );
}
