/**
 * Business Overview dashboard data layer (presentation only).
 *
 * Every figure is derived from the already-loaded ledger using the existing
 * accounting helpers — nothing here changes IT/GST business rules:
 *  - IT: Billed = fees, Received = received, Outstanding = balance
 *    (computeYearSummary).
 *  - GST FY: Option A totals (computeGstFyDashboardTotals) — receipts follow
 *    the filing month, company "unallocated" receipts stay separate.
 *  - GST all-time: computeGstClientTotals (includes unallocated receipts).
 *
 * "Filed" follows the existing summary screens: an entry exists for the period.
 */
import type {
  ClientRecord,
  GstClientRecord,
  LedgerState,
  OthersWorkRecord,
} from '../types/ledger.ts';
import {
  computeGstClientTotals,
  computeGstFilingOutstanding,
  computeGstFilingReceived,
  collectGstFinancialYears,
  extractMonthOrderKey,
  formatGstFinancialYearLabel,
  getCurrentGstFinancialYearLabel,
  getGstFilingCollectibleTotal,
  getGstFinancialYearLabel,
  getGstUnallocatedReceived,
  getMonthsForGstFinancialYear,
  gstFilingHasOverReceipt,
  parseGstFinancialYearStart,
  sortAssessmentYears,
  sortGstFinancialYears,
} from './ledgerUtils.ts';
import { computeGstFyDashboardTotals, computeYearSummary } from './summaryUtils.ts';
import { findFilingByMonth } from '../import/periods.ts';

export type DashScope = { kind: 'fy'; fy: string } | { kind: 'all' };
export type RangePreset = 'full' | 'last3' | 'last6' | 'custom';

export interface MonthRange {
  /** year * 12 + monthIndex (0 = Jan) */
  startKey: number;
  endKey: number;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const MAX_RANGE_MONTHS = 36;

export function monthKeyOf(year: number, monthIndex: number): number {
  return year * 12 + monthIndex;
}

export function monthKeyLabel(key: number, withYear = true): string {
  const y = Math.floor(key / 12);
  const m = key % 12;
  return withYear ? `${MONTH_SHORT[m]} ${y}` : MONTH_SHORT[m];
}

/** 'YYYY-MM' (month input value) → key, or null. */
export function monthInputToKey(value: string): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec((value || '').trim());
  if (!m) return null;
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) return null;
  return monthKeyOf(Number(m[1]), mo);
}

export function monthKeyToInput(key: number): string {
  const y = Math.floor(key / 12);
  const m = (key % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD…' → month key, or null when not a calendar date. */
function dateToKey(s?: string): number | null {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(String(s || '').trim());
  if (!m) return null;
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) return null;
  return monthKeyOf(Number(m[1]), mo);
}

/** 'AY 2025-26' → 'FY 2025-26' (assessment year is filed during the same FY). */
export function ayToFy(ay: string): string {
  const m = /(\d{4})\s*[-/]\s*\d{2,4}/.exec(ay || '');
  if (!m) return '';
  return formatGstFinancialYearLabel(Number(m[1]));
}

function fyKeys(fy: string): { startKey: number; endKey: number } | null {
  const start = parseGstFinancialYearStart(fy);
  if (start === null) return null;
  return { startKey: monthKeyOf(start, 3), endKey: monthKeyOf(start + 1, 2) };
}

function nowMonthKey(now: Date): number {
  return monthKeyOf(now.getFullYear(), now.getMonth());
}

/** Last instant of a month key, as epoch ms (local time). */
function endOfMonthMs(key: number): number {
  const y = Math.floor(key / 12);
  const m = key % 12;
  return new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
}

/** Registered on/before `ms` — unknown/invalid createdAt counts as registered. */
function registeredBy(createdAt: string | undefined, ms: number): boolean {
  const t = Date.parse(createdAt || '');
  if (!Number.isFinite(t)) return true;
  return t <= ms;
}

export function collectLedgerAssessmentYears(
  ledger: Pick<LedgerState, 'assessmentYears' | 'clients'>
): string[] {
  return sortAssessmentYears([
    ...(ledger.assessmentYears || []),
    ...ledger.clients.flatMap((c) => Object.keys(c.filings || {})),
  ]);
}

/** All FY options present in the ledger (IT AYs + GST months) plus the current FY. */
export function collectDashboardFys(
  ledger: Pick<LedgerState, 'assessmentYears' | 'clients' | 'gstMonths' | 'gstClients'>,
  now: Date = new Date()
): string[] {
  const fromIt = collectLedgerAssessmentYears(ledger)
    .map(ayToFy)
    .filter(Boolean);
  const fromGst = collectGstFinancialYears([
    ...(ledger.gstMonths || []),
    ...ledger.gstClients.flatMap((c) => Object.keys(c.filings || {})),
  ]);
  return sortGstFinancialYears([
    ...new Set([getCurrentGstFinancialYearLabel(now), ...fromIt, ...fromGst]),
  ]);
}

export function resolveMonthRange(
  scope: DashScope,
  preset: RangePreset,
  custom: { from: string; to: string } | null,
  now: Date = new Date()
): MonthRange {
  const nowKey = nowMonthKey(now);
  let base: MonthRange;
  if (scope.kind === 'fy') {
    const k = fyKeys(scope.fy);
    base = k ?? { startKey: nowKey - 11, endKey: nowKey };
  } else {
    base = { startKey: nowKey - 11, endKey: nowKey };
  }

  if (preset === 'custom' && custom) {
    const from = monthInputToKey(custom.from);
    const to = monthInputToKey(custom.to);
    if (from !== null && to !== null) {
      const startKey = Math.min(from, to);
      const endKey = Math.max(from, to);
      return {
        startKey: Math.max(startKey, endKey - MAX_RANGE_MONTHS + 1),
        endKey,
      };
    }
  }

  if (preset === 'last3' || preset === 'last6') {
    const n = preset === 'last3' ? 3 : 6;
    // Window ends at "today" when it falls in the scope, else at the scope end.
    const end =
      nowKey >= base.startKey && nowKey <= base.endKey
        ? nowKey
        : Math.min(base.endKey, Math.max(base.startKey, nowKey));
    return { startKey: end - n + 1, endKey: end };
  }
  return base;
}

export interface MoneyTotals {
  billed: number;
  received: number;
  outstanding: number;
}

export interface ItYearRow {
  ay: string;
  fy: string;
  entries: number;
  completed: number;
  billed: number;
  received: number;
  outstanding: number;
  collectionPct: number;
}

export interface PendingItClient {
  id: string;
  name: string;
  pan: string;
  phone: string;
  /** Latest AY the client has filed (for context). */
  lastAy: string;
}

export interface ItOverview {
  totalClients: number;
  /** Clients with at least one filing in scope. */
  withFilings: number;
  completed: number;
  inProgress: number;
  pending: number;
  progressPct: number;
  yearRows: ItYearRow[];
  pendingClients: PendingItClient[];
  ayLabels: string[];
  upcoming: boolean;
}

export interface GstMonthRow {
  month: string;
  key: number;
  filed: number;
  expected: number;
  pending: number;
  billed: number;
  received: number;
  outstanding: number;
  isCurrent: boolean;
  isFuture: boolean;
}

export interface PendingGstCompany {
  id: string;
  companyName: string;
  userId: string;
  pendingMonths: string[];
}

export interface GstOverview {
  totalCompanies: number;
  withFilings: number;
  completed: number;
  pending: number;
  progressPct: number;
  monthRows: GstMonthRow[];
  pendingCompanies: PendingGstCompany[];
  upcoming: boolean;
}

export interface CollectionMonth {
  key: number;
  label: string;
  short: string;
  it: number;
  gst: number;
  total: number;
}

export interface FyCompareRow {
  fy: string;
  itReceived: number;
  gstReceived: number;
  itOutstanding: number;
  gstOutstanding: number;
}

export interface OutstandingItem {
  kind: 'it' | 'gst';
  id: string;
  name: string;
  sub: string;
  billed: number;
  received: number;
  outstanding: number;
  status: 'unpaid' | 'partial';
  /** GST only — FY that contains the oldest unpaid month in scope. */
  fy?: string;
}

export type ActivityKind =
  | 'it-client'
  | 'gst-company'
  | 'it-filing'
  | 'it-payment'
  | 'gst-payment'
  | 'others-work';

export type ActivityTarget =
  | { type: 'it-client'; clientId: string }
  | { type: 'gst-company'; companyId: string; month?: string }
  | { type: 'it-module' }
  | { type: 'gst-module' }
  | { type: 'others' };

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  ts: number;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  detail: string;
  amount?: number;
  count?: number;
  target: ActivityTarget;
}

export interface Reminder {
  id: string;
  tone: 'orange' | 'blue' | 'red';
  title: string;
  detail: string;
  target: ActivityTarget;
}

export interface DashboardModel {
  scope: DashScope;
  scopeLabel: string;
  range: MonthRange;
  totals: {
    it: MoneyTotals & { entries: number };
    gst: MoneyTotals & {
      entries: number;
      /** Company receipts not allocated to a month (kept out of FY figures). */
      unallocated: number;
      unallocatedExcluded: boolean;
    };
    combined: MoneyTotals;
    collectionPct: number;
  };
  it: ItOverview;
  gst: GstOverview;
  analytics: {
    monthly: CollectionMonth[];
    /** Received amounts not placed in the monthly chart (no date / outside range). */
    unplaced: { it: number; gst: number };
    /** GST receipts without payment lines, plotted in their filing month. */
    gstByFilingMonth: number;
    fyRows: FyCompareRow[];
  };
  pending: {
    outstandingItems: OutstandingItem[];
    outstandingItCount: number;
    outstandingGstCount: number;
    reminders: Reminder[];
    alertCount: number;
  };
  activities: ActivityEvent[];
}

function itBalance(f: { fees?: number; received?: number; balance?: number }): number {
  const fees = Math.max(0, Number(f.fees) || 0);
  const recd = Math.max(0, Number(f.received) || 0);
  return typeof f.balance === 'number' && Number.isFinite(f.balance)
    ? Math.max(0, f.balance)
    : Math.max(0, fees - recd);
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0;
}

function dateOnly(ts: string | undefined): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(ts || ''));
  return m ? m[1] : '';
}

function pushMonthSlot(
  slots: Map<number, number>,
  key: number | null,
  range: MonthRange,
  amount: number
): number {
  if (key === null || key < range.startKey || key > range.endKey) return 0;
  slots.set(key, (slots.get(key) || 0) + amount);
  return amount;
}

export function computeDashboard(
  ledger: Pick<
    LedgerState,
    'assessmentYears' | 'clients' | 'gstMonths' | 'gstClients' | 'othersWorks'
  >,
  scope: DashScope,
  range: MonthRange,
  now: Date = new Date()
): DashboardModel {
  const clients = ledger.clients || [];
  const gstClients = ledger.gstClients || [];
  const nowKey = nowMonthKey(now);
  const nowMs = now.getTime();

  const allAys = collectLedgerAssessmentYears(ledger);
  const scopeAys =
    scope.kind === 'fy' ? allAys.filter((ay) => ayToFy(ay) === scope.fy) : allAys;
  const fyBounds = scope.kind === 'fy' ? fyKeys(scope.fy) : null;
  const scopeMonthSet = new Set<string>(
    scope.kind === 'fy' ? getMonthsForGstFinancialYear(scope.fy) : []
  );
  const inScopeGstMonth = (m: string): boolean =>
    scope.kind === 'all' || scopeMonthSet.has(m);

  // ---------- Totals (existing accounting rules) ----------
  const itSummary = computeYearSummary(clients, scopeAys);
  const itTotals = {
    billed: itSummary.totalBilled,
    received: itSummary.totalReceived,
    outstanding: itSummary.totalOutstanding,
    entries: itSummary.totalEntries,
  };

  let gstTotals: DashboardModel['totals']['gst'];
  let totalUnallocated = 0;
  for (const c of gstClients) totalUnallocated += getGstUnallocatedReceived(c);
  if (scope.kind === 'fy') {
    const fy = computeGstFyDashboardTotals(
      gstClients,
      getMonthsForGstFinancialYear(scope.fy)
    );
    gstTotals = {
      billed: fy.totalBilled,
      received: fy.totalReceived,
      outstanding: fy.totalOutstanding,
      entries: fy.totalEntries,
      unallocated: fy.unallocatedReceived,
      unallocatedExcluded: true,
    };
  } else {
    let billed = 0;
    let received = 0;
    let outstanding = 0;
    let entries = 0;
    for (const c of gstClients) {
      const t = computeGstClientTotals(c);
      billed += t.totalBilled;
      received += t.totalReceived;
      outstanding += t.outstandingTotal;
      entries += Object.keys(c.filings || {}).length;
    }
    gstTotals = {
      billed,
      received,
      outstanding,
      entries,
      unallocated: totalUnallocated,
      unallocatedExcluded: false,
    };
  }

  const combined: MoneyTotals = {
    billed: itTotals.billed + gstTotals.billed,
    received: itTotals.received + gstTotals.received,
    outstanding: itTotals.outstanding + gstTotals.outstanding,
  };

  // ---------- IT overview ----------
  const scopeAySet = new Set(scopeAys);
  let completed = 0;
  let inProgress = 0;
  let withFilings = 0;
  for (const c of clients) {
    let any = false;
    for (const [ay, f] of Object.entries(c.filings || {})) {
      if (!scopeAySet.has(ay)) continue;
      any = true;
      if (String(f.filingDate || '').trim()) {
        completed += 1;
      } else {
        inProgress += 1;
      }
    }
    if (any) withFilings += 1;
  }

  const itUpcoming =
    scope.kind === 'fy' && fyBounds !== null && fyBounds.startKey > nowKey;
  const pendingClients: PendingItClient[] = [];
  for (const c of clients) {
    const filedKeys = sortAssessmentYears(Object.keys(c.filings || {}));
    const lastAy = filedKeys[filedKeys.length - 1] || '';
    if (scope.kind === 'all') {
      if (filedKeys.length === 0) {
        pendingClients.push({ id: c.id, name: c.name, pan: c.pan, phone: c.phone, lastAy });
      }
      continue;
    }
    if (itUpcoming || !fyBounds) continue;
    const hasEntry = scopeAys.some((ay) => c.filings?.[ay]);
    if (hasEntry) continue;
    if (!registeredBy(c.createdAt, endOfMonthMs(fyBounds.endKey))) continue;
    pendingClients.push({ id: c.id, name: c.name, pan: c.pan, phone: c.phone, lastAy });
  }
  pendingClients.sort((a, b) => a.name.localeCompare(b.name));
  const itBase = completed + inProgress + pendingClients.length;

  // Year-wise table always lists every AY with entries (not only the selected FY).
  const allYearSummary =
    scope.kind === 'all' ? itSummary : computeYearSummary(clients, allAys);
  const completedAllAy = new Map<string, number>();
  for (const c of clients) {
    for (const [ay, f] of Object.entries(c.filings || {})) {
      if (String(f.filingDate || '').trim()) {
        completedAllAy.set(ay, (completedAllAy.get(ay) || 0) + 1);
      }
    }
  }
  const yearRows: ItYearRow[] = allYearSummary.rows
    .filter((r) => r.entries > 0)
    .map((r) => ({
      ay: r.year,
      fy: ayToFy(r.year),
      entries: r.entries,
      completed: completedAllAy.get(r.year) || 0,
      billed: r.amountBilled,
      received: r.received,
      outstanding: r.outstanding,
      collectionPct: r.collectionPct,
    }))
    .reverse();

  const it: ItOverview = {
    totalClients: clients.length,
    withFilings,
    completed,
    inProgress,
    pending: pendingClients.length,
    progressPct: pct(completed, itBase),
    yearRows,
    pendingClients,
    ayLabels: scopeAys,
    upcoming: itUpcoming,
  };

  // ---------- GST overview ----------
  const monthKeysForRows: number[] = [];
  if (scope.kind === 'fy' && fyBounds) {
    for (let k = fyBounds.startKey; k <= fyBounds.endKey; k++) monthKeysForRows.push(k);
  } else {
    for (let k = nowKey - 11; k <= nowKey; k++) monthKeysForRows.push(k);
  }
  const keyByLabel = (label: string) => extractMonthOrderKey(label);
  const pendingByCompany = new Map<string, string[]>();
  const monthRows: GstMonthRow[] = monthKeysForRows.map((key) => {
    const label = monthKeyLabel(key);
    const isFuture = key > nowKey;
    let filed = 0;
    let missing = 0;
    let billed = 0;
    let received = 0;
    let outstanding = 0;
    const endMs = endOfMonthMs(key);
    for (const c of gstClients) {
      // A month saved under an older spelling ("April 2024") still counts as filed — it must not
      // show up as a pending month.
      const f = findFilingByMonth(c.filings, label);
      if (f) {
        filed += 1;
        billed += getGstFilingCollectibleTotal(f);
        received += computeGstFilingReceived(f);
        outstanding += computeGstFilingOutstanding(f);
      } else if (!isFuture && registeredBy(c.createdAt, endMs)) {
        missing += 1;
        if (scope.kind === 'fy') {
          const list = pendingByCompany.get(c.id) || [];
          list.push(label);
          pendingByCompany.set(c.id, list);
        }
      }
    }
    return {
      month: label,
      key,
      filed,
      expected: filed + missing,
      pending: missing,
      billed,
      received,
      outstanding,
      isCurrent: key === nowKey,
      isFuture,
    };
  });

  let gstCompleted = 0;
  let gstPending = 0;
  const pendingCompanies: PendingGstCompany[] = [];
  let gstWithFilings = 0;
  if (scope.kind === 'fy') {
    for (const row of monthRows) {
      gstCompleted += row.filed;
      gstPending += row.pending;
    }
    for (const c of gstClients) {
      if (Object.keys(c.filings || {}).some((m) => scopeMonthSet.has(m))) gstWithFilings += 1;
      const pm = pendingByCompany.get(c.id);
      if (pm?.length) {
        pendingCompanies.push({
          id: c.id,
          companyName: c.companyName,
          userId: c.userId,
          pendingMonths: pm,
        });
      }
    }
    pendingCompanies.sort(
      (a, b) =>
        b.pendingMonths.length - a.pendingMonths.length ||
        a.companyName.localeCompare(b.companyName)
    );
  } else {
    for (const c of gstClients) {
      const n = Object.keys(c.filings || {}).length;
      gstCompleted += n;
      if (n > 0) gstWithFilings += 1;
      else {
        gstPending += 1;
        pendingCompanies.push({
          id: c.id,
          companyName: c.companyName,
          userId: c.userId,
          pendingMonths: [],
        });
      }
    }
    pendingCompanies.sort((a, b) => a.companyName.localeCompare(b.companyName));
  }
  const gst: GstOverview = {
    totalCompanies: gstClients.length,
    withFilings: gstWithFilings,
    completed: gstCompleted,
    pending: gstPending,
    progressPct: pct(gstCompleted, gstCompleted + gstPending),
    monthRows,
    pendingCompanies,
    upcoming: scope.kind === 'fy' && fyBounds !== null && fyBounds.startKey > nowKey,
  };

  // ---------- Analytics ----------
  const itSlots = new Map<number, number>();
  const gstSlots = new Map<number, number>();
  let itPlaced = 0;
  let gstPlaced = 0;
  for (const c of clients) {
    for (const [ay, f] of Object.entries(c.filings || {})) {
      if (!scopeAySet.has(ay)) continue;
      const recd = Math.max(0, Number(f.received) || 0);
      if (recd <= 0) continue;
      itPlaced += pushMonthSlot(itSlots, dateToKey(f.paymentReceiveDate), range, recd);
    }
  }
  // GST receipts with payment lines use their real payment dates. Legacy filings
  // (no payment lines — the whole ledger may be like this) only carry a month
  // scalar, so, following the existing Option A rule, that amount sits in its
  // filing month.
  let gstByFilingMonth = 0;
  for (const c of gstClients) {
    for (const [month, f] of Object.entries(c.filings || {})) {
      if (!inScopeGstMonth(month)) continue;
      if (Array.isArray(f.payments)) {
        for (const p of f.payments) {
          const amt = Math.max(0, Number(p.amount) || 0);
          if (amt <= 0) continue;
          gstPlaced += pushMonthSlot(gstSlots, dateToKey(p.paymentDate), range, amt);
        }
      } else {
        const amt = computeGstFilingReceived(f);
        if (amt <= 0) continue;
        const key = extractMonthOrderKey(month);
        const placed = pushMonthSlot(gstSlots, key > 0 ? key : null, range, amt);
        gstPlaced += placed;
        gstByFilingMonth += placed;
      }
    }
  }
  const monthly: CollectionMonth[] = [];
  for (let k = range.startKey; k <= range.endKey; k++) {
    const itAmt = itSlots.get(k) || 0;
    const gstAmt = gstSlots.get(k) || 0;
    monthly.push({
      key: k,
      label: monthKeyLabel(k),
      short: monthKeyLabel(k, false),
      it: itAmt,
      gst: gstAmt,
      total: itAmt + gstAmt,
    });
  }

  const fyList = collectDashboardFys(ledger, now);
  const fyRows: FyCompareRow[] = fyList.slice(-6).map((fy) => {
    const ays = allAys.filter((ay) => ayToFy(ay) === fy);
    const its = computeYearSummary(clients, ays);
    const g = computeGstFyDashboardTotals(gstClients, getMonthsForGstFinancialYear(fy));
    return {
      fy,
      itReceived: its.totalReceived,
      gstReceived: g.totalReceived,
      itOutstanding: its.totalOutstanding,
      gstOutstanding: g.totalOutstanding,
    };
  });

  // ---------- Pending work ----------
  const outstandingItems: OutstandingItem[] = [];
  for (const c of clients) {
    let billed = 0;
    let received = 0;
    let outstanding = 0;
    const ays: string[] = [];
    for (const [ay, f] of Object.entries(c.filings || {})) {
      if (!scopeAySet.has(ay)) continue;
      const bal = itBalance(f);
      billed += Math.max(0, Number(f.fees) || 0);
      received += Math.max(0, Number(f.received) || 0);
      outstanding += bal;
      if (bal > 0) ays.push(ay);
    }
    if (outstanding > 0) {
      const sorted = sortAssessmentYears(ays);
      outstandingItems.push({
        kind: 'it',
        id: c.id,
        name: c.name,
        sub: sorted.length === 1 ? sorted[0] : `${sorted.length} assessment years`,
        billed,
        received,
        outstanding,
        status: received > 0 ? 'partial' : 'unpaid',
      });
    }
  }
  let gstOverReceipts = 0;
  for (const c of gstClients) {
    if (scope.kind === 'all') {
      const t = computeGstClientTotals(c);
      for (const f of Object.values(c.filings || {})) {
        if (gstFilingHasOverReceipt(f)) gstOverReceipts += 1;
      }
      if (t.outstandingTotal > 0) {
        const months = Object.entries(c.filings || {})
          .filter(([, f]) => computeGstFilingOutstanding(f) > 0)
          .map(([m]) => m)
          .sort((a, b) => keyByLabel(a) - keyByLabel(b));
        outstandingItems.push({
          kind: 'gst',
          id: c.id,
          name: c.companyName,
          sub:
            months.length === 1
              ? months[0]
              : months.length > 1
                ? `${months.length} months`
                : 'Company balance',
          billed: t.totalBilled,
          received: t.totalReceived,
          outstanding: t.outstandingTotal,
          status: t.totalReceived > 0 ? 'partial' : 'unpaid',
          fy: months.length ? getGstFinancialYearLabel(months[0]) || undefined : undefined,
        });
      }
      continue;
    }
    let billed = 0;
    let received = 0;
    let outstanding = 0;
    const months: string[] = [];
    for (const [m, f] of Object.entries(c.filings || {})) {
      if (!inScopeGstMonth(m)) continue;
      if (gstFilingHasOverReceipt(f)) gstOverReceipts += 1;
      const out = computeGstFilingOutstanding(f);
      billed += getGstFilingCollectibleTotal(f);
      received += computeGstFilingReceived(f);
      outstanding += out;
      if (out > 0) months.push(m);
    }
    if (outstanding > 0) {
      months.sort((a, b) => keyByLabel(a) - keyByLabel(b));
      outstandingItems.push({
        kind: 'gst',
        id: c.id,
        name: c.companyName,
        sub: months.length === 1 ? months[0] : `${months.length} months`,
        billed,
        received,
        outstanding,
        status: received > 0 ? 'partial' : 'unpaid',
        fy: scope.kind === 'fy' ? scope.fy : undefined,
      });
    }
  }
  const outstandingItCount = outstandingItems.filter((i) => i.kind === 'it').length;
  const outstandingGstCount = outstandingItems.length - outstandingItCount;
  outstandingItems.sort((a, b) => b.outstanding - a.outstanding);

  const reminders: Reminder[] = [];
  if (gstTotals.unallocated > 0) {
    const n = gstClients.filter((c) => getGstUnallocatedReceived(c) > 0).length;
    reminders.push({
      id: 'gst-unallocated',
      tone: 'blue',
      title: 'GST receipts not allocated to a month',
      detail: `₹${Math.round(gstTotals.unallocated).toLocaleString('en-IN')} across ${n} ${
        n === 1 ? 'company' : 'companies'
      }${gstTotals.unallocatedExcluded ? ' (not part of FY figures)' : ''}`,
      target: { type: 'gst-module' },
    });
  }
  if (gstOverReceipts > 0) {
    reminders.push({
      id: 'gst-over-receipt',
      tone: 'orange',
      title: 'GST months with received above billed',
      detail: `${gstOverReceipts} monthly ${gstOverReceipts === 1 ? 'filing has' : 'filings have'} receipts above the month total`,
      target: { type: 'gst-module' },
    });
  }
  if (inProgress > 0) {
    reminders.push({
      id: 'it-no-date',
      tone: 'orange',
      title: 'IT filings without a filing date',
      detail: `${inProgress} ${inProgress === 1 ? 'entry is' : 'entries are'} saved but not marked as filed`,
      target: { type: 'it-module' },
    });
  }
  const others: OthersWorkRecord[] = ledger.othersWorks || [];
  const othersPending = others.reduce((s, o) => s + Math.max(0, Number(o.pending) || 0), 0);
  if (othersPending > 0) {
    const n = others.filter((o) => (Number(o.pending) || 0) > 0).length;
    reminders.push({
      id: 'others-pending',
      tone: 'blue',
      title: 'Tax Audit / Others pending',
      detail: `₹${Math.round(othersPending).toLocaleString('en-IN')} pending across ${n} ${
        n === 1 ? 'job' : 'jobs'
      } (tracked separately)`,
      target: { type: 'others' },
    });
  }

  const alertCount =
    it.pending + (scope.kind === 'fy' ? pendingCompanies.length : gst.pending) + outstandingItems.length;

  return {
    scope,
    scopeLabel: scope.kind === 'fy' ? scope.fy : 'All years',
    range,
    totals: {
      it: itTotals,
      gst: gstTotals,
      combined,
      collectionPct: pct(combined.received, combined.billed),
    },
    it,
    gst,
    analytics: {
      monthly,
      unplaced: {
        it: Math.max(0, itTotals.received - itPlaced),
        gst: Math.max(0, gstTotals.received - gstPlaced),
      },
      gstByFilingMonth,
      fyRows,
    },
    pending: {
      outstandingItems,
      outstandingItCount,
      outstandingGstCount,
      reminders,
      alertCount,
    },
    activities: buildActivities(clients, gstClients, others, nowMs),
  };
}

const GROUP_THRESHOLD = 3;

function buildActivities(
  clients: ClientRecord[],
  gstClients: GstClientRecord[],
  others: OthersWorkRecord[],
  nowMs: number
): ActivityEvent[] {
  const raw: ActivityEvent[] = [];
  const endOfToday = nowMs + 24 * 60 * 60 * 1000;
  const add = (e: Omit<ActivityEvent, 'ts' | 'date'> & { when: string }) => {
    const date = dateOnly(e.when);
    if (!date) return;
    const ts = Date.parse(e.when.length <= 10 ? `${e.when}T12:00:00` : e.when);
    if (!Number.isFinite(ts) || ts > endOfToday) return;
    const { when: _when, ...rest } = e;
    void _when;
    raw.push({ ...rest, ts, date });
  };

  for (const c of clients) {
    add({
      id: `itc-${c.id}`,
      kind: 'it-client',
      when: c.createdAt,
      title: 'New client added',
      detail: c.name,
      target: { type: 'it-client', clientId: c.id },
    });
    for (const [ay, f] of Object.entries(c.filings || {})) {
      if (String(f.filingDate || '').trim()) {
        add({
          id: `itf-${c.id}-${ay}`,
          kind: 'it-filing',
          when: f.filingDate,
          title: `IT filing — ${ay}`,
          detail: c.name,
          target: { type: 'it-client', clientId: c.id },
        });
      }
      const recd = Math.max(0, Number(f.received) || 0);
      if (recd > 0 && String(f.paymentReceiveDate || '').trim()) {
        add({
          id: `itp-${c.id}-${ay}`,
          kind: 'it-payment',
          when: f.paymentReceiveDate,
          title: `Payment received — ${ay}`,
          detail: c.name,
          amount: recd,
          target: { type: 'it-client', clientId: c.id },
        });
      }
    }
  }
  for (const g of gstClients) {
    add({
      id: `gstc-${g.id}`,
      kind: 'gst-company',
      when: g.createdAt,
      title: 'New GST company added',
      detail: g.companyName,
      target: { type: 'gst-company', companyId: g.id },
    });
    for (const [month, f] of Object.entries(g.filings || {})) {
      for (const p of f.payments || []) {
        const amt = Math.max(0, Number(p.amount) || 0);
        if (amt <= 0) continue;
        add({
          id: `gstp-${g.id}-${month}-${p.id}`,
          kind: 'gst-payment',
          when: p.paymentDate,
          title: `GST payment received — ${month}`,
          detail: g.companyName,
          amount: amt,
          target: { type: 'gst-company', companyId: g.id, month },
        });
      }
    }
  }
  for (const o of others) {
    add({
      id: `oth-${o.id}`,
      kind: 'others-work',
      when: o.date,
      title: 'Tax Audit / Others job',
      detail: o.particular || '—',
      target: { type: 'others' },
    });
  }

  // Collapse bulk events (same kind on the same day) so one import cannot flood the feed.
  const groups = new Map<string, ActivityEvent[]>();
  for (const e of raw) {
    const k = `${e.kind}|${e.date}`;
    const arr = groups.get(k);
    if (arr) arr.push(e);
    else groups.set(k, [e]);
  }
  const out: ActivityEvent[] = [];
  for (const [k, list] of groups) {
    if (list.length < GROUP_THRESHOLD || list[0].kind === 'others-work') {
      out.push(...list);
      continue;
    }
    const first = list[0];
    const total = list.reduce((s, e) => s + (e.amount || 0), 0);
    const n = list.length;
    const moduleTarget: ActivityTarget =
      first.kind === 'gst-company' || first.kind === 'gst-payment'
        ? { type: 'gst-module' }
        : { type: 'it-module' };
    const noun: Record<ActivityKind, string> = {
      'it-client': 'IT clients added',
      'gst-company': 'GST companies added',
      'it-filing': 'IT filings recorded',
      'it-payment': 'IT payments received',
      'gst-payment': 'GST payments received',
      'others-work': 'jobs',
    };
    out.push({
      id: `grp-${k}`,
      kind: first.kind,
      ts: first.ts,
      date: first.date,
      title: `${n} ${noun[first.kind]}`,
      detail: first.kind === 'it-client' || first.kind === 'gst-company' ? 'Several records on the same day' : 'Several entries dated the same day',
      amount: total > 0 ? total : undefined,
      count: n,
      target: moduleTarget,
    });
  }
  out.sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id));
  return out.slice(0, 12);
}
