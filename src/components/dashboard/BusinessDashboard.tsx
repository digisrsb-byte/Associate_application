import { useCallback, useMemo, useState } from 'react';
import { Building2, LayoutDashboard, Receipt, UserPlus } from 'lucide-react';
import type {
  ClientRecord,
  ExpenseRecord,
  GstClientRecord,
  OthersWorkRecord,
} from '../../types/ledger.ts';
import { computeExpenseSummary } from '../../utils/expenses.ts';
import { formatCurrency } from '../../utils/ledgerUtils.ts';
import {
  collectDashboardFys,
  computeDashboard,
  resolveMonthRange,
  type ActivityTarget,
  type DashScope,
  type RangePreset,
} from '../../utils/dashboardData.ts';
import {
  getCurrentGstFinancialYearLabel,
  getGstFinancialYearLabel,
} from '../../utils/ledgerUtils.ts';
import { ALL_YEARS, DashboardHeader } from './DashboardHeader.tsx';
import { SummaryCards } from './SummaryCards.tsx';
import { GstFilingOverview, ItFilingOverview } from './FilingOverview.tsx';
import { FinancialAnalytics } from './FinancialAnalytics.tsx';
import { PendingWork } from './PendingWork.tsx';
import { RecentActivities } from './RecentActivities.tsx';
import { QuickActions } from './QuickActions.tsx';
import { Card, EmptyState } from './ui.tsx';
import './dashboard.css';

const ANALYTICS_ID = 'dash-analytics';
const PENDING_ID = 'dash-pending';

function jumpTo(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export interface BusinessDashboardProps {
  itClients: ClientRecord[];
  assessmentYears: string[];
  gstClients: GstClientRecord[];
  gstMonths: string[];
  othersWorks?: OthersWorkRecord[];
  expenses?: ExpenseRecord[];
  userEmail?: string | null;
  refreshing?: boolean;
  onRefresh: () => void;
  onAddClient: () => void;
  onAddCompany: () => void;
  /** Opens IT All Data, optionally on a specific assessment year (e.g. AY 2025-26). */
  onOpenItAllData: (ay?: string) => void;
  /** Opens GST All Data, optionally on a specific financial year. */
  onOpenGstAllData: (fy?: string) => void;
  onOpenItClient: (clientId: string) => void;
  onOpenGstCompany: (companyId: string, fy?: string) => void;
  onOpenOthersWork: () => void;
  onOpenExpenses?: () => void;
}

export function BusinessDashboard({
  itClients,
  assessmentYears,
  gstClients,
  gstMonths,
  othersWorks,
  expenses,
  userEmail,
  refreshing,
  onRefresh,
  onAddClient,
  onAddCompany,
  onOpenItAllData,
  onOpenGstAllData,
  onOpenItClient,
  onOpenGstCompany,
  onOpenOthersWork,
  onOpenExpenses,
}: BusinessDashboardProps) {
  const [now, setNow] = useState(() => new Date());
  const [fyValue, setFyValue] = useState<string>(() => getCurrentGstFinancialYearLabel());
  const [preset, setPreset] = useState<RangePreset>('full');
  const [custom, setCustom] = useState({ from: '', to: '' });

  const ledger = useMemo(
    () => ({
      assessmentYears,
      clients: itClients,
      gstMonths,
      gstClients,
      othersWorks: othersWorks ?? [],
    }),
    [assessmentYears, itClients, gstMonths, gstClients, othersWorks]
  );

  const fyOptions = useMemo(() => collectDashboardFys(ledger, now), [ledger, now]);
  const effectiveFy = fyValue === ALL_YEARS || fyOptions.includes(fyValue) ? fyValue : fyOptions[fyOptions.length - 1];
  const scope: DashScope = useMemo(
    () => (effectiveFy === ALL_YEARS ? { kind: 'all' } : { kind: 'fy', fy: effectiveFy }),
    [effectiveFy]
  );
  const range = useMemo(
    () => resolveMonthRange(scope, preset, custom.from && custom.to ? custom : null, now),
    [scope, preset, custom, now]
  );
  const model = useMemo(() => computeDashboard(ledger, scope, range, now), [ledger, scope, range, now]);
  const expenseSummary = useMemo(
    () => computeExpenseSummary(expenses ?? [], now),
    [expenses, now]
  );

  const handleRefresh = useCallback(() => {
    setNow(new Date());
    onRefresh();
  }, [onRefresh]);

  const fyForGst = scope.kind === 'fy' ? scope.fy : undefined;
  // IT All Data is organised by assessment year; FY 2025-26 <-> AY 2025-26.
  const openIt = useCallback(() => {
    onOpenItAllData(fyForGst ? fyForGst.replace(/^FY\s+/i, 'AY ') : undefined);
  }, [fyForGst, onOpenItAllData]);
  const openTarget = useCallback(
    (t: ActivityTarget) => {
      switch (t.type) {
        case 'it-client':
          onOpenItClient(t.clientId);
          break;
        case 'gst-company':
          onOpenGstCompany(
            t.companyId,
            t.month ? getGstFinancialYearLabel(t.month) || undefined : fyForGst
          );
          break;
        case 'it-module':
          openIt();
          break;
        case 'gst-module':
          onOpenGstAllData(fyForGst);
          break;
        case 'others':
          onOpenOthersWork();
          break;
      }
    },
    [fyForGst, onOpenGstAllData, onOpenGstCompany, onOpenItClient, onOpenOthersWork, openIt]
  );

  const isEmptyLedger = itClients.length === 0 && gstClients.length === 0;

  const expensesSummaryCard =
    onOpenExpenses ? (
      <Card className="d-rise">
        <button
          type="button"
          onClick={onOpenExpenses}
          className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 rounded-[var(--d-radius)] p-4 text-left hover:bg-[var(--d-hover)] sm:p-5"
          aria-label={`Expenses total ${formatCurrency(expenseSummary.total)}. Open Expenses.`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--frost-100)] text-[var(--primary)]">
              <Receipt className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--d-muted)]">
                Expenses
              </p>
              <p className="text-[13px] text-[var(--d-text2)]">
                Business costs · not part of IT/GST collections
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-6">
            <div>
              <p className="text-[11px] text-[var(--d-muted)]">Total</p>
              <p className="text-lg font-semibold tabular-nums text-[var(--d-ink)]">
                {formatCurrency(expenseSummary.total)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--d-muted)]">This month</p>
              <p className="text-lg font-semibold tabular-nums text-[var(--d-ink)]">
                {formatCurrency(expenseSummary.currentMonth)}
              </p>
            </div>
          </div>
        </button>
      </Card>
    ) : null;

  return (
    <div className="biz-dash space-y-5 rounded-2xl p-3 sm:p-5 lg:space-y-6 lg:p-6">
      <DashboardHeader
        userEmail={userEmail}
        now={now}
        fyOptions={fyOptions}
        fyValue={effectiveFy}
        onFyChange={setFyValue}
        preset={preset}
        onPresetChange={setPreset}
        custom={custom}
        onCustomChange={setCustom}
        range={range}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        alertCount={model.pending.alertCount}
        onBellClick={() => jumpTo(PENDING_ID)}
      />

      {expensesSummaryCard}

      {isEmptyLedger ? (
        <Card>
          <EmptyState
            icon={LayoutDashboard}
            title="Your dashboard is ready"
            text="Add your first IT client or GST company, or import an existing workbook, and the figures will appear here."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={onAddClient}
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--primary)] hover:bg-[var(--nav-active)] px-4 text-sm font-semibold"
                  style={{ color: 'var(--d-surface)' }}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" /> Add IT Client
                </button>
                <button
                  type="button"
                  onClick={onAddCompany}
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--d-line)] px-4 text-sm font-semibold text-[var(--d-ink)] hover:bg-[var(--d-hover)]"
                >
                  <Building2 className="h-4 w-4" aria-hidden="true" /> Add GST Company
                </button>
              </div>
            }
          />
        </Card>
      ) : (
        <>
          <SummaryCards
            model={model}
            onOpenIt={openIt}
            onOpenGst={() => onOpenGstAllData(fyForGst)}
            onJumpAnalytics={() => jumpTo(ANALYTICS_ID)}
            onJumpPending={() => jumpTo(PENDING_ID)}
          />

          <div className="grid gap-4 lg:gap-5 xl:grid-cols-2">
            <ItFilingOverview model={model} onOpenIt={openIt} onOpenItClient={onOpenItClient} />
            <GstFilingOverview
              model={model}
              onOpenGst={() => onOpenGstAllData(fyForGst)}
              onOpenGstFy={(fy) => onOpenGstAllData(fy ?? fyForGst)}
              onOpenGstCompany={onOpenGstCompany}
            />
          </div>

          <FinancialAnalytics model={model} id={ANALYTICS_ID} />

          <div className="grid gap-4 lg:gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <PendingWork
              model={model}
              id={PENDING_ID}
              onOpenIt={openIt}
              onOpenGst={onOpenGstAllData}
              onOpenItClient={onOpenItClient}
              onOpenGstCompany={onOpenGstCompany}
              onOpenTarget={openTarget}
            />
            <RecentActivities events={model.activities} onOpenTarget={openTarget} />
          </div>
        </>
      )}

      <QuickActions
        onAddItClient={onAddClient}
        onAddGstCompany={onAddCompany}
        onNewItFiling={openIt}
        onGstMonthlyFiling={() => onOpenGstAllData(fyForGst)}
        onRecordItPayment={openIt}
        onRecordGstPayment={() => onOpenGstAllData(fyForGst)}
        onViewAllClients={openIt}
      />
    </div>
  );
}
