import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarCheck2,
  FilePlus2,
  IndianRupee,
  Table2,
  UserPlus,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Card, SectionTitle, TONE_SOFT, type Tone } from './ui.tsx';

function ActionButton({
  icon: Icon,
  label,
  hint,
  tone,
  onClick,
  expanded,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  tone: Tone;
  onClick: () => void;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      aria-expanded={expanded}
      className="group flex min-h-[4.5rem] w-full cursor-pointer items-center gap-3 rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] px-3 py-3 text-left hover:border-[var(--slate-400)] hover:bg-[var(--d-hover)]"
    >
      <span
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${TONE_SOFT[tone]}`}
        aria-hidden="true"
      >
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-tight text-[var(--d-ink)]">
          {label}
        </span>
        <span className="mt-0.5 block text-[11px] leading-tight text-[var(--d-muted)]">{hint}</span>
      </span>
    </button>
  );
}

export function QuickActions({
  onAddItClient,
  onAddGstCompany,
  onNewItFiling,
  onGstMonthlyFiling,
  onRecordItPayment,
  onRecordGstPayment,
  onViewAllClients,
}: {
  onAddItClient: () => void;
  onAddGstCompany: () => void;
  onNewItFiling: () => void;
  onGstMonthlyFiling: () => void;
  onRecordItPayment: () => void;
  onRecordGstPayment: () => void;
  onViewAllClients: () => void;
}) {
  const [payOpen, setPayOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!payOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setPayOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPayOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [payOpen]);

  return (
    <Card className="d-rise p-4 sm:p-5">
      <SectionTitle icon={Zap} tone="navy" title="Quick Actions" subtitle="Jump straight into common work" />
      <div className="mt-4 grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <ActionButton
          icon={UserPlus}
          tone="navy"
          label="Add IT Client"
          hint="Register a new client"
          onClick={onAddItClient}
        />
        <ActionButton
          icon={Building2}
          tone="blue"
          label="Add GST Company"
          hint="Register a company"
          onClick={onAddGstCompany}
        />
        <ActionButton
          icon={FilePlus2}
          tone="navy"
          label="New IT Filing"
          hint="Pick a client, press Filling"
          onClick={onNewItFiling}
        />
        <ActionButton
          icon={CalendarCheck2}
          tone="blue"
          label="GST Monthly Filing"
          hint="Open a company’s months"
          onClick={onGstMonthlyFiling}
        />
        <div ref={wrapRef} className="relative">
          <ActionButton
            icon={IndianRupee}
            tone="green"
            label="Record Payment"
            hint="IT or GST receipt"
            expanded={payOpen}
            onClick={() => setPayOpen((v) => !v)}
          />
          {payOpen ? (
            <div
              role="menu"
              className="d-fade absolute bottom-full left-0 right-0 z-30 mb-1.5 overflow-hidden rounded-xl border border-[var(--d-line)] bg-[var(--d-surface)] shadow-[var(--d-shadow-pop)] xl:bottom-auto xl:top-full xl:mb-0 xl:mt-1.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setPayOpen(false);
                  onRecordItPayment();
                }}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-3 text-left text-[13px] font-semibold text-[var(--d-ink)] hover:bg-[var(--d-hover)]"
              >
                <Users className="h-4 w-4 text-[var(--d-navy)]" aria-hidden="true" />
                IT payment
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setPayOpen(false);
                  onRecordGstPayment();
                }}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2 border-t border-[var(--d-line)] px-3 text-left text-[13px] font-semibold text-[var(--d-ink)] hover:bg-[var(--d-hover)]"
              >
                <Building2 className="h-4 w-4 text-[var(--d-blue)]" aria-hidden="true" />
                GST payment
              </button>
            </div>
          ) : null}
        </div>
        <ActionButton
          icon={Table2}
          tone="gray"
          label="View All Clients"
          hint="IT Filling · All Data"
          onClick={onViewAllClients}
        />
      </div>
    </Card>
  );
}
