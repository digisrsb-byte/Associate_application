import { useState } from 'react';
import type { ActivityEvent, ActivityKind, ActivityTarget } from '../../utils/dashboardData.ts';
import { formatDisplayDate } from '../../utils/ledgerUtils.ts';
import { Card, LinkButton, inr } from './ui.tsx';

const MODULE: Record<ActivityKind, string> = {
  'it-client': 'IT',
  'it-filing': 'IT',
  'it-payment': 'IT',
  'gst-company': 'GST',
  'gst-payment': 'GST',
  'others-work': 'Tax Audit / Others',
};

const INITIAL = 6;

export function RecentActivities({
  events,
  onOpenTarget,
}: {
  events: ActivityEvent[];
  onOpenTarget: (t: ActivityTarget) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? events : events.slice(0, INITIAL);

  return (
    <Card className="d-rise flex flex-col p-4 sm:p-5">
      <div>
        <h3 className="text-[15px] font-semibold leading-tight text-[var(--d-ink)]">Recent Activities</h3>
        <p className="mt-0.5 text-xs text-[var(--d-muted)]">Latest dated entries in the ledger</p>
      </div>

      {events.length === 0 ? (
        <div className="px-2 py-10 text-center">
          <p className="text-sm font-semibold text-[var(--d-ink)]">No activity yet</p>
          <p className="mt-1 text-xs text-[var(--d-muted)]">
            Activity appears here as clients, filings and payments are recorded.
          </p>
        </div>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-[var(--d-line)]">
            {shown.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => onOpenTarget(e.target)}
                  className="flex min-h-14 w-full cursor-pointer items-start justify-between gap-4 rounded-lg px-2 py-2.5 text-left hover:bg-[var(--d-hover)]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-[var(--d-ink)]">
                      {e.title}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--d-muted)]">
                      {e.detail} · {MODULE[e.kind]}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                    {e.amount ? (
                      <span className="text-[13px] font-semibold tabular-nums text-[var(--d-green)]">
                        {inr(e.amount)}
                      </span>
                    ) : (
                      <span className="invisible text-[13px]" aria-hidden="true">
                        &nbsp;
                      </span>
                    )}
                    <time className="text-xs text-[var(--d-muted)]" dateTime={e.date}>
                      {formatDisplayDate(e.date)}
                    </time>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {events.length > INITIAL ? (
            <LinkButton onClick={() => setAll((v) => !v)} className="mt-1 self-start">
              {all ? 'Show fewer' : `Show ${events.length - INITIAL} more`}
            </LinkButton>
          ) : null}
          <div className="mt-auto pt-3">
            <p className="border-t border-[var(--d-line)] pt-3 text-[11px] leading-snug text-[var(--d-muted)]">
              Built from the dates stored on each record (added, filing, payment). The ledger keeps no
              separate audit trail, so edits are not listed.
            </p>
          </div>
        </>
      )}
    </Card>
  );
}
