import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Search } from 'lucide-react';
import type {
  ClientRecord,
  ExpenseRecord,
  FilingRecord,
  GstClientRecord,
  GstMonthlyFiling,
  LedgerState,
  MainSection,
  OthersWorkRecord,
} from './types/ledger.ts';
import type { ItQuickEditFocus } from './types/itUi.ts';
import {
  collectGstFinancialYears,
  computeClientTotals,
  computeGstClientTotals,
  computeGstFilingOutstanding,
  downloadTextFile,
  formatPlainNumber,
  getCurrentGstFinancialYearLabel,
  getMonthsForGstFinancialYear,
  getNextAssessmentYear,
  normalizeAssessmentYearLabel,
  shiftGstFinancialYear,
  sortAssessmentYears,
  sortGstFinancialYears,
  sortGstMonths,
} from './utils/ledgerUtils.ts';
import { matchesGstCompanySearch } from './utils/recordSearch.ts';
import {
  buildItFillingNavigationContext,
  resolveExplicitItFillingYear,
  resolveItAllDataClients,
  resolvePanSearchSelection,
  selectItAllDataClient,
  shouldAutoOpenItFillingOnPanSearch,
} from './utils/itAllDataNavigation.ts';
import {
  GST_FY_RECD_SCOPE_NOTE,
  gstFyUnallocatedSeparateNote,
} from './utils/gstCopy.ts';
import { computeGstFyDashboardTotals } from './utils/summaryUtils.ts';
import { GstYearSelector } from './components/GstYearSelector.tsx';
import {
  exportAllDataExcelCsv,
  exportClientSummaryExcelCsv,
  exportGstAllDataExcelCsv,
  exportGstClientSummaryExcelCsv,
  exportGstMonthSummaryExcelCsv,
  exportMobileSummaryExcelCsv,
  exportOthersWorkCsv,
  exportYearSummaryExcelCsv,
} from './utils/csvExport.ts';
import { downloadExpensesExcel } from './utils/expensesExcelExport.ts';
import { MobileHeader, Sidebar, type SheetTab } from './components/Sidebar.tsx';
import { ChangePasswordModal } from './components/ChangePasswordModal.tsx';
import { TopSummaryCards } from './components/TopSummaryCards.tsx';
import { BusinessDashboard } from './components/dashboard/BusinessDashboard.tsx';
import {
  OthersWorkView,
  type OthersWorkSavePayload,
} from './components/OthersWorkView.tsx';
import {
  ExpensesView,
  type ExpenseSavePayload,
} from './components/ExpensesView.tsx';
import { ClientSummaryView } from './components/ClientSummaryView.tsx';
import { MobileSummaryView } from './components/MobileSummaryView.tsx';
import { IT_ALL_DATA_SEARCH_INPUT_CLASS } from './components/SummaryShared.tsx';
import {
  SimpleClientTable,
  type ItAllDataScopedTotals,
} from './components/SimpleClientTable.tsx';
import { GstSimpleTable } from './components/GstSimpleTable.tsx';
import { GstMonthlyFilingView } from './components/GstMonthlyFilingView.tsx';
import { GstClientSummaryView } from './components/GstSummaryViews.tsx';
import { ClientModal } from './components/ClientModal.tsx';
import { FilingQuickModal } from './components/FilingQuickModal.tsx';
import { GstCompanyModal } from './components/GstCompanyModal.tsx';
import { GstFilingQuickModal } from './components/GstFilingQuickModal.tsx';
import {
  GstCompanyEditDrawer,
  type GstDrawerMode,
} from './components/GstCompanyEditDrawer.tsx';
import {
  ClientEditDrawer,
  type ItDrawerMode,
} from './components/ClientEditDrawer.tsx';
import { ToastBanner, type ToastMessage } from './components/ToastBanner.tsx';
import { DataTransferModal } from './components/DataTransferModal.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { PageFade } from './components/MotionBits.tsx';
import { MobileBottomNav } from './components/mobile/MobileBottomNav.tsx';
import { MobileMoreSheet } from './components/mobile/MobileMoreSheet.tsx';
import { ViewportHScrollProvider } from './components/shared/ViewportHScroll.tsx';
import { apiErrorMessage, apiFetch, readApiJson } from './utils/api.ts';
import {
  CustomFieldsProvider,
  useCustomFields,
} from './components/customFields/CustomFieldsContext.tsx';
import { CustomFieldsManager } from './components/customFields/CustomFieldsManager.tsx';
import { customValuesMatchSearch, type CustomSaveRequest } from './customFields/clientHelpers.ts';

type AuthStatus = 'checking' | 'loggedOut' | 'loggedIn';

export default function App() {
  return (
    <CustomFieldsProvider>
      <AppShell />
    </CustomFieldsProvider>
  );
}

function AppShell() {
  const customFields = useCustomFields();
  const refreshCustomFields = customFields.refresh;
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  const [ledger, setLedger] = useState<LedgerState>({
    assessmentYears: [],
    clients: [],
    gstMonths: [],
    gstClients: [],
    othersWorks: [],
    expenses: [],
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mainSection, setMainSection] = useState<MainSection>('it');
  const [activeTab, setActiveTab] = useState<SheetTab>('year-summary');
  const [searchQuery, setSearchQuery] = useState('');
  /** Independent search for IT Client / Mobile Summary (same UI as All Data search). */
  const [itSummarySearchQuery, setItSummarySearchQuery] = useState('');
  /** Independent search for GST Company Summary (same UI as IT summaries). */
  const [gstSummarySearchQuery, setGstSummarySearchQuery] = useState('');
  /** Shared All Data client details selection (list click + PAN search). */
  const [itAllDataClientId, setItAllDataClientId] = useState<string | null>(
    null
  );
  /** Assessment year the dashboard asked IT All Data to open on (null = current). */
  const [itAllDataInitialYear, setItAllDataInitialYear] = useState<
    string | null
  >(null);
  // The dashboard's year request only applies to the visit it was made for.
  // Once the user is anywhere other than IT All Data, drop it so reaching IT All
  // Data again (e.g. via the sidebar) opens on the normal current year.
  useEffect(() => {
    if (mainSection !== 'it' || activeTab !== 'all-data') {
      setItAllDataInitialYear(null);
    }
  }, [mainSection, activeTab]);
  /** GST All Data → selected company's Monthly Filing screen. */
  const [gstMonthlyFilingCompanyId, setGstMonthlyFilingCompanyId] = useState<
    string | null
  >(null);
  const [itAllDataScopedTotals, setItAllDataScopedTotals] =
    useState<ItAllDataScopedTotals | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [othersWorkAddKey, setOthersWorkAddKey] = useState(0);
  const [expensesAddKey, setExpensesAddKey] = useState(0);
  const currentGstFy = useMemo(() => getCurrentGstFinancialYearLabel(), []);
  const [selectedGstFy, setSelectedGstFy] = useState(currentGstFy);

  // IT Modals / Drawer
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [itDrawerClientId, setItDrawerClientId] = useState<string | null>(null);
  const [itDrawerMode, setItDrawerMode] = useState<ItDrawerMode | null>(null);
  const [quickEditTarget, setQuickEditTarget] = useState<{
    client: ClientRecord;
    year: string;
    existing?: FilingRecord;
    focus?: ItQuickEditFocus;
  } | null>(null);

  // GST Modals / Drawer
  const [gstCompanyModalOpen, setGstCompanyModalOpen] = useState(false);
  const [gstDrawerCompanyId, setGstDrawerCompanyId] = useState<string | null>(null);
  const [gstDrawerMode, setGstDrawerMode] = useState<GstDrawerMode | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
  const [gstQuickEditTarget, setGstQuickEditTarget] = useState<{
    company: GstClientRecord;
    month: string;
    existing?: GstMonthlyFiling;
    focus?: 'charges' | 'payment';
  } | null>(null);

  const handleUnauthorized = () => {
    setAuthStatus('loggedOut');
    setUserEmail(null);
    setLedger({
      assessmentYears: [],
      clients: [],
      gstMonths: [],
      gstClients: [],
      othersWorks: [],
      expenses: [],
    });
  };

  const fetchLedger = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch('/api/ledger');
      if (res.status === 401) {
        handleUnauthorized();
        throw new Error('Session expired. Please log in again.');
      }
      if (!res.ok) throw new Error('Unable to load records.');
      const data = (await res.json()) as LedgerState;
      setLedger({
        assessmentYears: sortAssessmentYears(data.assessmentYears || []),
        clients: data.clients || [],
        gstMonths: sortGstMonths(data.gstMonths || []),
        gstClients: data.gstClients || [],
        othersWorks: Array.isArray(data.othersWorks) ? data.othersWorks : [],
        expenses: Array.isArray(data.expenses) ? data.expenses : [],
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (cancelled) return;
        if (!res.ok) {
          setAuthStatus('loggedOut');
          setLoading(false);
          return;
        }
        const data = (await res.json()) as {
          authenticated?: boolean;
          email?: string;
        };
        if (data.authenticated) {
          setUserEmail(data.email || null);
          setAuthStatus('loggedIn');
        } else {
          setAuthStatus('loggedOut');
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setAuthStatus('loggedOut');
          setLoading(false);
        }
      }
    })().catch(() => {
      if (!cancelled) {
        setAuthStatus('loggedOut');
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authStatus === 'loggedIn') {
      void fetchLedger();
      void refreshCustomFields();
    }
  }, [authStatus, refreshCustomFields]);

  const handleLoginSuccess = (email: string) => {
    setUserEmail(email);
    setAuthStatus('loggedIn');
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network errors on logout
    }
    handleUnauthorized();
    setLoading(false);
    setLoadError(null);
  };

  // Custom-field values are searchable (active fields only). Informational: never affects totals.
  const itCustomSearch = useMemo(() => {
    if (!customFields.available) return undefined;
    const clientDefs = customFields.activeFor('it_client');
    const filingDefs = customFields.activeFor('it_filing');
    if (clientDefs.length === 0 && filingDefs.length === 0) return undefined;
    return (c: ClientRecord, q: string) =>
      customValuesMatchSearch(clientDefs, customFields.valuesFor('it_client', c.id), q) ||
      Object.keys(c.filings || {}).some((y) =>
        customValuesMatchSearch(filingDefs, customFields.valuesFor('it_filing', c.id, y), q)
      );
  }, [customFields]);

  const gstCustomSearch = useMemo(() => {
    if (!customFields.available) return undefined;
    const companyDefs = customFields.activeFor('gst_company');
    const monthDefs = customFields.activeFor('gst_filing');
    if (companyDefs.length === 0 && monthDefs.length === 0) return undefined;
    return (c: GstClientRecord, q: string) =>
      customValuesMatchSearch(companyDefs, customFields.valuesFor('gst_company', c.id), q) ||
      Object.keys(c.filings || {}).some((m) =>
        customValuesMatchSearch(monthDefs, customFields.valuesFor('gst_filing', c.id, m), q)
      );
  }, [customFields]);

  const filteredClients = useMemo(
    () =>
      resolveItAllDataClients({
        allClients: ledger.clients,
        searchQuery,
        selectedClientId: itAllDataClientId,
        extraMatch: itCustomSearch,
      }),
    [ledger.clients, searchQuery, itAllDataClientId, itCustomSearch]
  );

  const filteredGstClients = useMemo(() => {
    if (!searchQuery.trim()) return ledger.gstClients;
    return ledger.gstClients.filter((c) =>
      matchesGstCompanySearch(c, searchQuery, gstCustomSearch)
    );
  }, [ledger.gstClients, searchQuery, gstCustomSearch]);

  /**
   * One shared client-selection handler for list click and PAN search.
   * Opens the common All Data client details view — never Filing.
   */
  const handleSelectItAllDataClient = useCallback(
    (
      client: ClientRecord,
      source: 'list-click' | 'pan-search' = 'list-click'
    ) => {
      if (shouldAutoOpenItFillingOnPanSearch()) return;
      const selection = selectItAllDataClient(client, source);
      setItAllDataClientId(selection.clientId);
      // Keep PAN in the search box so context is visible and restoreable.
      if (selection.pan) setSearchQuery(selection.pan);
      setQuickEditTarget(null);
      setActiveTab('all-data');
      setMainSection('it');
    },
    []
  );

  const handleClearItAllDataClient = useCallback(() => {
    setItAllDataClientId(null);
    setSearchQuery('');
  }, []);

  // PAN search → same selection as list click when exactly one match.
  useEffect(() => {
    if (mainSection !== 'it' || activeTab !== 'all-data') return;
    const fromSearch = resolvePanSearchSelection(
      ledger.clients,
      searchQuery,
      itCustomSearch
    );
    if (fromSearch) {
      if (itAllDataClientId !== fromSearch.clientId) {
        setItAllDataClientId(fromSearch.clientId);
      }
      return;
    }
    // Cleared / non-unique search leaves main list (unless selection was list-click
    // with PAN still in the box — unique match path above covers restore).
    if (!searchQuery.trim() && itAllDataClientId) {
      setItAllDataClientId(null);
    }
  }, [
    mainSection,
    activeTab,
    searchQuery,
    ledger.clients,
    itAllDataClientId,
    itCustomSearch,
  ]);

  type DashboardTotals = {
    totalReceived: number;
    outstandingTotal: number;
    totalBilled: number;
    totalEntries: number;
    pendingPaymentsCount?: number;
    unallocatedReceived?: number;
  };

  const itTotalsSummary = useMemo((): DashboardTotals => {
    let totalReceived = 0;
    let outstandingTotal = 0;
    let totalBilled = 0;
    let totalEntries = 0;
    let pendingPaymentsCount = 0;

    for (const c of ledger.clients) {
      const t = computeClientTotals(c);
      totalReceived += t.totalReceived;
      outstandingTotal += t.outstandingTotal;
      for (const f of Object.values(c.filings || {})) {
        totalBilled += Number(f.fees) || 0;
        totalEntries += 1;
        const bal =
          typeof f.balance === 'number' && Number.isFinite(f.balance)
            ? Math.max(0, f.balance)
            : Math.max(0, (Number(f.fees) || 0) - (Number(f.received) || 0));
        if (bal > 0) pendingPaymentsCount += 1;
      }
    }
    return {
      totalReceived,
      outstandingTotal,
      totalBilled,
      totalEntries,
      pendingPaymentsCount,
    };
  }, [ledger.clients]);

  const suggestedNextYear = useMemo(
    () => getNextAssessmentYear(ledger.assessmentYears),
    [ledger.assessmentYears]
  );

  const activeGstFy = selectedGstFy;

  const visibleGstMonths = useMemo(
    () => getMonthsForGstFinancialYear(activeGstFy),
    [activeGstFy]
  );

  const gstFyOptions = useMemo(() => {
    const fromLedger = collectGstFinancialYears([
      ...ledger.gstMonths,
      ...ledger.gstClients.flatMap((c) => Object.keys(c.filings || {})),
    ]);
    return sortGstFinancialYears([
      ...new Set([currentGstFy, activeGstFy, ...fromLedger]),
    ]);
  }, [ledger.gstMonths, ledger.gstClients, currentGstFy, activeGstFy]);

  const gstTotalsSummary = useMemo((): DashboardTotals => {
    const fy = computeGstFyDashboardTotals(ledger.gstClients, visibleGstMonths);
    let pendingPaymentsCount = 0;
    for (const c of ledger.gstClients) {
      for (const m of visibleGstMonths) {
        const f = c.filings?.[m];
        if (!f) continue;
        if (computeGstFilingOutstanding(f) > 0) pendingPaymentsCount += 1;
      }
    }
    return {
      totalReceived: fy.totalReceived,
      outstandingTotal: fy.totalOutstanding,
      totalBilled: fy.totalBilled,
      totalEntries: fy.totalEntries,
      unallocatedReceived: fy.unallocatedReceived,
      pendingPaymentsCount,
    };
  }, [ledger.gstClients, visibleGstMonths]);

  const gstOverallTotalsSummary = useMemo((): DashboardTotals => {
    let totalReceived = 0;
    let outstandingTotal = 0;
    let totalBilled = 0;
    let totalEntries = 0;

    for (const c of ledger.gstClients) {
      const t = computeGstClientTotals(c);
      totalReceived += t.totalReceived;
      outstandingTotal += t.outstandingTotal;
      totalBilled += t.totalBilled;
      totalEntries += Object.keys(c.filings || {}).length;
    }
    return { totalReceived, outstandingTotal, totalBilled, totalEntries };
  }, [ledger.gstClients]);

  const overallGstMonths = useMemo(
    () =>
      sortGstMonths(
        ledger.gstMonths.length > 0
          ? ledger.gstMonths
          : Array.from(
              new Set(
                ledger.gstClients.flatMap((c) => Object.keys(c.filings || {}))
              )
            )
      ),
    [ledger.gstMonths, ledger.gstClients]
  );

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 3200);
  };

  /**
   * Stores informational custom-field values AFTER the ledger record has been
   * saved. Forms validate with the same shared rules first, so a failure here
   * is rare (e.g. the field was archived meanwhile); it is reported without
   * re-saving the record.
   */
  const saveCustomValues = async (
    parentKey: string | undefined,
    requests: CustomSaveRequest[] | undefined
  ) => {
    if (!parentKey || !requests || requests.length === 0) return;
    for (const r of requests) {
      if (Object.keys(r.values).length === 0) continue;
      try {
        await customFields.saveValues(
          { entityType: r.entityType, parentKey, periodLabel: r.periodLabel },
          r.values
        );
      } catch (err) {
        showToast(
          'error',
          `Record saved, but custom fields were not saved: ${
            err instanceof Error ? err.message : 'unknown error'
          }. Open the record to try again.`
        );
        return;
      }
    }
  };

  // ---------- IT Handlers ----------

  const handleSaveClient = async (payload: {
    id?: string;
    name: string;
    pan: string;
    password: string;
    phone: string;
    otherMobiles?: string;
    referenceNumber: string;
    remark: string;
    initialFiling?: FilingRecord;
    customSaves?: CustomSaveRequest[];
  }) => {
    if (payload.id) {
      const res = await apiFetch(`/api/clients/${payload.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          pan: payload.pan,
          ...(payload.password.trim()
            ? { password: payload.password }
            : {}),
          phone: payload.phone,
          otherMobiles: payload.otherMobiles ?? '',
          referenceNumber: payload.referenceNumber,
          remark: payload.remark,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update client.');
      setLedger(data.ledger);
      await saveCustomValues(payload.id, payload.customSaves);
      showToast('success', 'Client details updated.');
    } else {
      const filings: Record<string, FilingRecord> = {};
      if (payload.initialFiling) {
        filings[payload.initialFiling.assessmentYear] = payload.initialFiling;
      }
      const res = await apiFetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          pan: payload.pan,
          password: payload.password,
          phone: payload.phone,
          otherMobiles: payload.otherMobiles ?? '',
          referenceNumber: payload.referenceNumber,
          remark: payload.remark,
          filings,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add client.');
      setLedger(data.ledger);
      await saveCustomValues(data.client?.id, payload.customSaves);
      showToast('success', 'Client added.');
    }
  };

  const handleDeleteClient = async (clientId: string) => {
    try {
      const res = await apiFetch(`/api/clients/${clientId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete client.');
      setLedger(data.ledger);
      showToast('success', 'Client deleted.');
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Failed to delete client.'
      );
      throw err;
    }
  };

  const handleSaveFiling = async (
    clientId: string,
    filing: FilingRecord,
    customValues?: Record<string, unknown>
  ) => {
    const res = await apiFetch(`/api/clients/${clientId}/filings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filing),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save filing.');
    setLedger(data.ledger);
    if (customValues) {
      await saveCustomValues(clientId, [
        {
          entityType: 'it_filing',
          periodLabel: filing.assessmentYear,
          values: customValues,
        },
      ]);
    }
  };

  const handleDeleteFiling = async (clientId: string, year: string) => {
    const res = await apiFetch(
      `/api/clients/${clientId}/filings/${encodeURIComponent(year)}`,
      { method: 'DELETE' }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove filing.');
    setLedger(data.ledger);
  };

  const handleAddYearColumn = async (rawLabel: string) => {
    const normalized = normalizeAssessmentYearLabel(rawLabel);
    if (!normalized) return;
    const res = await apiFetch('/api/years', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year: normalized }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add year.');
    setLedger(data);
  };

  /**
   * Explicit Filling button only — never from list/PAN selection.
   * itAllDataClientId + searchQuery stay so closing Filling restores details view.
   */
  const handleStartFilling = useCallback(
    async (client: ClientRecord) => {
      const live = ledger.clients.find((c) => c.id === client.id) ?? client;
      const nextYear = resolveExplicitItFillingYear(
        live,
        ledger.assessmentYears
      );
      void buildItFillingNavigationContext({
        client: live,
        year: nextYear,
        searchQuery,
        selectedClientId: itAllDataClientId ?? live.id,
      });
      // Ensure return lands on the same common details view.
      setItAllDataClientId(live.id);
      if (live.pan) setSearchQuery(live.pan);
      if (!ledger.assessmentYears.includes(nextYear)) {
        await handleAddYearColumn(nextYear);
      }
      setQuickEditTarget({
        client: live,
        year: nextYear,
        existing: live.filings?.[nextYear],
        focus: 'fees',
      });
    },
    [ledger.clients, ledger.assessmentYears, searchQuery, itAllDataClientId]
  );

  // ---------- GST Handlers ----------

  const openItClientDrawer = (client: ClientRecord, mode: ItDrawerMode) => {
    setItDrawerClientId(client.id);
    setItDrawerMode(mode);
  };

  const closeItClientDrawer = () => {
    setItDrawerClientId(null);
    setItDrawerMode(null);
  };

  const itDrawerClient = useMemo(() => {
    if (!itDrawerClientId) return null;
    return ledger.clients.find((c) => c.id === itDrawerClientId) ?? null;
  }, [itDrawerClientId, ledger.clients]);

  const openGstCompanyDrawer = (company: GstClientRecord, mode: GstDrawerMode) => {
    setGstDrawerCompanyId(company.id);
    setGstDrawerMode(mode);
  };

  const closeGstCompanyDrawer = () => {
    setGstDrawerCompanyId(null);
    setGstDrawerMode(null);
  };

  const gstDrawerCompany = useMemo(() => {
    if (!gstDrawerCompanyId) return null;
    return ledger.gstClients.find((c) => c.id === gstDrawerCompanyId) ?? null;
  }, [gstDrawerCompanyId, ledger.gstClients]);

  const gstQuickEditLive = useMemo(() => {
    if (!gstQuickEditTarget) return null;
    const company =
      ledger.gstClients.find((c) => c.id === gstQuickEditTarget.company.id) ??
      gstQuickEditTarget.company;
    const existing = company.filings?.[gstQuickEditTarget.month];
    return {
      company,
      month: gstQuickEditTarget.month,
      existing,
      focus: gstQuickEditTarget.focus,
    };
  }, [gstQuickEditTarget, ledger.gstClients]);

  const gstMonthlyFilingCompany = useMemo(() => {
    if (!gstMonthlyFilingCompanyId) return null;
    return (
      ledger.gstClients.find((c) => c.id === gstMonthlyFilingCompanyId) ?? null
    );
  }, [gstMonthlyFilingCompanyId, ledger.gstClients]);

  useEffect(() => {
    if (mainSection !== 'gst' || activeTab !== 'all-data') {
      setGstMonthlyFilingCompanyId(null);
      return;
    }
    if (
      gstMonthlyFilingCompanyId &&
      !ledger.gstClients.some((c) => c.id === gstMonthlyFilingCompanyId)
    ) {
      setGstMonthlyFilingCompanyId(null);
    }
  }, [
    mainSection,
    activeTab,
    gstMonthlyFilingCompanyId,
    ledger.gstClients,
  ]);

  const handleSaveGstCompany = async (payload: {
    id?: string;
    companyName: string;
    userId: string;
    password: string;
    phone: string;
    referenceNumber: string;
    remark: string;
    initialFiling?: GstMonthlyFiling;
    customSaves?: CustomSaveRequest[];
  }) => {
    if (payload.id) {
      const res = await apiFetch(`/api/gst/clients/${payload.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: payload.companyName,
          userId: payload.userId,
          ...(payload.password.trim()
            ? { password: payload.password }
            : {}),
          phone: payload.phone,
          referenceNumber: payload.referenceNumber,
          remark: payload.remark,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update GST company.');
      setLedger(data.ledger);
      await saveCustomValues(payload.id, payload.customSaves);
      showToast('success', 'Company details updated.');
    } else {
      const filings: Record<string, GstMonthlyFiling> = {};
      if (payload.initialFiling) {
        filings[payload.initialFiling.month] = payload.initialFiling;
      }
      const res = await apiFetch('/api/gst/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: payload.companyName,
          userId: payload.userId,
          password: payload.password,
          phone: payload.phone,
          referenceNumber: payload.referenceNumber,
          remark: payload.remark,
          filings,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add GST company.');
      setLedger(data.ledger);
      await saveCustomValues(data.client?.id, payload.customSaves);
      showToast('success', 'GST company added.');
    }
  };

  const handleDeleteGstCompany = async (companyId: string) => {
    try {
      const res = await apiFetch(`/api/gst/clients/${companyId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete GST company.');
      setLedger(data.ledger);
      showToast('success', 'Company deleted.');
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Failed to delete GST company.'
      );
      throw err;
    }
  };

  const handleSaveGstFiling = async (
    companyId: string,
    filing: GstMonthlyFiling,
    customValues?: Record<string, unknown>
  ) => {
    const res = await apiFetch(`/api/gst/clients/${companyId}/filings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filing),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save GST filing.');
    setLedger(data.ledger);
    if (customValues) {
      await saveCustomValues(companyId, [
        { entityType: 'gst_filing', periodLabel: filing.month, values: customValues },
      ]);
    }
  };

  const handleDeleteGstFiling = async (companyId: string, month: string) => {
    const res = await apiFetch(
      `/api/gst/clients/${companyId}/filings/${encodeURIComponent(month)}`,
      { method: 'DELETE' }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove GST filing.');
    setLedger(data.ledger);
  };

  const handleRecordGstPayment = async (
    companyId: string,
    month: string,
    payment: {
      amount: number;
      paymentDate: string;
      paymentMode: string;
      reference?: string;
      idempotencyKey?: string;
    }
  ) => {
    const idempotencyKey =
      payment.idempotencyKey?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : (() => {
            const bytes = new Uint8Array(16);
            crypto.getRandomValues(bytes);
            return `idem-${Array.from(bytes, (b) =>
              b.toString(16).padStart(2, '0')
            ).join('')}`;
          })());
    const body = { ...payment, idempotencyKey };
    const res = await apiFetch(
      `/api/gst/clients/${companyId}/filings/${encodeURIComponent(month)}/payments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(body),
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to record payment.');
    setLedger(data.ledger);
    showToast('success', 'Payment recorded.');
  };

  const handleUpdateGstPayment = async (
    companyId: string,
    month: string,
    paymentId: string,
    payment: {
      amount: number;
      paymentDate: string;
      paymentMode: string;
      reference?: string;
    }
  ) => {
    const res = await apiFetch(
      `/api/gst/clients/${companyId}/filings/${encodeURIComponent(month)}/payments/${encodeURIComponent(paymentId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payment),
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update payment.');
    setLedger(data.ledger);
    showToast('success', 'Payment updated.');
  };

  const handleDeleteGstPayment = async (
    companyId: string,
    month: string,
    paymentId: string
  ) => {
    const res = await apiFetch(
      `/api/gst/clients/${companyId}/filings/${encodeURIComponent(month)}/payments/${encodeURIComponent(paymentId)}`,
      { method: 'DELETE' }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to delete payment.');
    setLedger(data.ledger);
    showToast('success', 'Payment deleted.');
  };

  const handleSaveOthersWork = async (payload: OthersWorkSavePayload) => {
    const isEdit = Boolean(payload.id);
    const { customValues, ...recordPayload } = payload;
    const res = await apiFetch(
      isEdit
        ? `/api/others-work/${encodeURIComponent(payload.id!)}`
        : '/api/others-work',
      {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(recordPayload),
      }
    );
    const data = (await res.json()) as {
      error?: string;
      ledger?: LedgerState;
      record?: OthersWorkRecord;
    };
    if (!res.ok) throw new Error(data.error || 'Failed to save Others Work.');
    if (data.ledger) setLedger(data.ledger);
    if (customValues) {
      await saveCustomValues(payload.id ?? data.record?.id, [
        { entityType: 'others_work', values: customValues },
      ]);
    }
    showToast(
      'success',
      isEdit ? 'Tax Audit / job updated.' : 'Tax Audit / job added.'
    );
  };

  const handleDeleteOthersWork = async (id: string) => {
    const res = await apiFetch(`/api/others-work/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to delete Others Work.');
    setLedger(data);
    showToast('success', 'Tax Audit / job deleted.');
  };

  const handleSaveExpense = async (payload: ExpenseSavePayload) => {
    const isEdit = Boolean(payload.id);
    const res = await apiFetch(
      isEdit
        ? `/api/expenses/${encodeURIComponent(payload.id!)}`
        : '/api/expenses',
      {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const data = await readApiJson<{
      error?: string;
      ledger?: LedgerState;
      record?: ExpenseRecord;
    }>(res);
    if (!res.ok) {
      throw new Error(apiErrorMessage(res, data, 'Failed to save expense.'));
    }
    if (data.ledger) setLedger(data.ledger);
    showToast('success', isEdit ? 'Expense updated.' : 'Expense saved.');
  };

  const handleDeleteExpense = async (id: string) => {
    const res = await apiFetch(`/api/expenses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await readApiJson<LedgerState & { error?: string }>(res);
    if (!res.ok) {
      throw new Error(apiErrorMessage(res, data, 'Failed to delete expense.'));
    }
    setLedger(data);
    showToast('success', 'Expense deleted.');
  };

  // ---------- Action & Export Helpers ----------

  const openAddPrimaryModal = () => {
    if (activeTab === 'others-work') {
      setOthersWorkAddKey((n) => n + 1);
      return;
    }
    if (activeTab === 'expenses') {
      setExpensesAddKey((n) => n + 1);
      return;
    }
    if (mainSection === 'it') {
      setClientModalOpen(true);
    } else {
      setGstCompanyModalOpen(true);
    }
  };

  const addLabel =
    activeTab === 'others-work'
      ? 'Add Tax Audit / job'
      : activeTab === 'expenses'
        ? 'Add Expense'
        : mainSection === 'it'
          ? 'Add Client'
          : 'Add GST Company';

  const handleSectionChange = (nextSection: MainSection) => {
    setMainSection(nextSection);
    setGstMonthlyFilingCompanyId(null);
    if (nextSection === 'gst' && activeTab === 'mobile-summary') {
      setActiveTab('client-summary');
    }
  };

  const openItAllData = () => {
    setItAllDataInitialYear(null);
    setMainSection('it');
    setActiveTab('all-data');
    setGstMonthlyFilingCompanyId(null);
  };

  const openGstAllData = () => {
    setMainSection('gst');
    setActiveTab('all-data');
    setGstMonthlyFilingCompanyId(null);
  };

  // ---------- Business Overview dashboard navigation ----------
  // The shared search box can still hold a PAN from an earlier client view, which
  // would silently filter the module the dashboard opens — reset it first.
  const dashOpenItAllData = (ay?: string) => {
    setItAllDataClientId(null);
    setSearchQuery('');
    openItAllData();
    setItAllDataInitialYear(ay ?? null);
  };

  const dashOpenGstAllData = (fy?: string) => {
    setSearchQuery('');
    if (fy) setSelectedGstFy(fy);
    openGstAllData();
  };

  const dashOpenItClient = (clientId: string) => {
    const client = ledger.clients.find((c) => c.id === clientId);
    if (!client) return;
    handleSelectItAllDataClient(client, 'list-click');
  };

  const dashOpenGstCompany = (companyId: string, fy?: string) => {
    if (!ledger.gstClients.some((c) => c.id === companyId)) return;
    setSearchQuery('');
    if (fy) setSelectedGstFy(fy);
    setMainSection('gst');
    setActiveTab('all-data');
    setGstMonthlyFilingCompanyId(companyId);
  };

  const handleTabChange = (tab: SheetTab) => {
    setActiveTab(tab);
    if (!(mainSection === 'gst' && tab === 'all-data')) {
      setGstMonthlyFilingCompanyId(null);
    }
  };

  const handleExportCsv = () => {
    if (activeTab === 'year-summary') {
      downloadTextFile(
        'overall-it-year-summary.csv',
        exportYearSummaryExcelCsv(ledger.clients, ledger.assessmentYears)
      );
      downloadTextFile(
        'overall-gst-month-summary.csv',
        exportGstMonthSummaryExcelCsv(ledger.gstClients, overallGstMonths)
      );
      return;
    }

    if (activeTab === 'others-work') {
      downloadTextFile(
        'others-work.csv',
        exportOthersWorkCsv(
          ledger.othersWorks ?? [],
          customFields.available ? customFields : undefined
        )
      );
      return;
    }

    if (activeTab === 'expenses') {
      void downloadExpensesExcel(ledger.expenses ?? []).catch((err) => {
        showToast(
          'error',
          err instanceof Error ? err.message : 'Unable to export Expenses Excel.'
        );
      });
      return;
    }

    if (mainSection === 'it') {
      if (activeTab === 'client-summary') {
        downloadTextFile(
          'client-summary.csv',
          exportClientSummaryExcelCsv(ledger.clients, ledger.assessmentYears)
        );
        return;
      }
      if (activeTab === 'mobile-summary') {
        downloadTextFile(
          'mobile-summary.csv',
          exportMobileSummaryExcelCsv(ledger.clients, ledger.assessmentYears)
        );
        return;
      }
      downloadTextFile(
        'all-data.csv',
        exportAllDataExcelCsv(
          ledger.clients,
          ledger.assessmentYears,
          customFields.available ? customFields : undefined
        )
      );
      return;
    }

    if (activeTab === 'client-summary') {
      downloadTextFile(
        'gst-company-summary.csv',
        exportGstClientSummaryExcelCsv(ledger.gstClients, visibleGstMonths)
      );
      return;
    }
    downloadTextFile(
      'gst-all-data.csv',
      exportGstAllDataExcelCsv(
        ledger.gstClients,
        visibleGstMonths,
        customFields.available ? customFields : undefined
      )
    );
  };

  const viewHeading =
    activeTab === 'year-summary'
      ? 'Dashboard'
      : activeTab === 'others-work'
        ? 'Tax Audit / Others'
        : activeTab === 'expenses'
          ? 'Expenses'
          : activeTab === 'custom-fields'
            ? 'Custom Fields'
            : activeTab === 'all-data'
            ? mainSection === 'it'
              ? 'IT Filling · All Data'
              : gstMonthlyFilingCompany
                ? 'GST Filing · Monthly Filing'
                : 'GST Filing · All Data'
            : activeTab === 'client-summary'
              ? mainSection === 'it'
                ? 'IT Filling · Client Summary'
                : 'GST Filing · Company Summary'
              : 'IT Filling · Mobile Summary';

  const exportLabel =
    activeTab === 'expenses'
      ? 'Export Expenses Excel'
      : activeTab === 'others-work'
        ? 'Export Others CSV'
        : 'Export CSV';

  const firstYearLabel = ledger.assessmentYears[0] || 'AY 2019-20';
  const lastYearLabel =
    ledger.assessmentYears[ledger.assessmentYears.length - 1] || 'AY 2026-27';
  const firstMonthLabel = visibleGstMonths[0] || 'Apr 2026';
  const lastMonthLabel =
    visibleGstMonths[visibleGstMonths.length - 1] || 'Mar 2027';

  const overallTotals = useMemo(
    (): DashboardTotals => ({
      totalReceived:
        itTotalsSummary.totalReceived + gstOverallTotalsSummary.totalReceived,
      outstandingTotal:
        itTotalsSummary.outstandingTotal +
        gstOverallTotalsSummary.outstandingTotal,
      totalBilled:
        itTotalsSummary.totalBilled + gstOverallTotalsSummary.totalBilled,
      totalEntries:
        itTotalsSummary.totalEntries + gstOverallTotalsSummary.totalEntries,
    }),
    [itTotalsSummary, gstOverallTotalsSummary]
  );

  const totals: DashboardTotals =
    activeTab === 'year-summary'
      ? overallTotals
      : mainSection === 'it'
        ? itTotalsSummary
        : gstTotalsSummary;

  if (authStatus === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-[var(--muted)] text-sm">
        Checking session…
      </div>
    );
  }

  if (authStatus === 'loggedOut') {
    return <LoginPage onSuccess={handleLoginSuccess} />;
  }

  const viewKey = `${mainSection}-${activeTab}`;
  const isAllDataFill = activeTab === 'all-data';
  /** All Data + IT Client/Mobile Summary + GST Company Summary share fill + single-scroll shell. */
  const isItLedgerFill =
    isAllDataFill ||
    (mainSection === 'it' &&
      (activeTab === 'client-summary' || activeTab === 'mobile-summary')) ||
    (mainSection === 'gst' && activeTab === 'client-summary');

  /** GST All Data (+ company Monthly Filing): the page scrolls naturally below `lg`; at `lg` the table body scrolls. */
  const isGstAllData = mainSection === 'gst' && activeTab === 'all-data';

  return (
    <ViewportHScrollProvider>
    <div className="h-dvh max-h-dvh text-[var(--ink)] flex flex-col lg:flex-row overflow-hidden" style={{ backgroundColor: 'var(--bg)', backgroundImage: 'var(--bgx)' }}>
      <MobileHeader
        mainSection={mainSection}
        activeTab={activeTab}
        onOpenMenu={() => setMobileMenuOpen(true)}
        onAddClient={openAddPrimaryModal}
        addLabel={addLabel}
      />

      <Sidebar
        mainSection={mainSection}
        onSectionChange={handleSectionChange}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onAddClient={openAddPrimaryModal}
        addLabel={addLabel}
        onExportCsv={handleExportCsv}
        exportLabel={exportLabel}
        onOpenDataTransfer={() => setTransferOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        userEmail={userEmail}
        onLogout={() => void handleLogout()}
        onChangePassword={() => setChangePasswordOpen(true)}
      />

      <main
        className={`relative z-0 flex-1 min-h-0 min-w-0 overscroll-contain pb-[calc(4.25rem+env(safe-area-inset-bottom,0px))] lg:pb-3.5 lg:pr-3.5 lg:pt-3.5 ${
          isItLedgerFill
            ? isGstAllData
              ? 'overflow-y-auto lg:overflow-hidden flex flex-col'
              : 'overflow-hidden flex flex-col'
            : 'overflow-y-auto'
        }`}
      >
        <div
          className={`mx-auto w-full ${
            isItLedgerFill
              ? isGstAllData
                ? 'flex flex-col shrink-0 lg:shrink lg:flex-1 lg:min-h-0 lg:h-full py-3 lg:py-2 gap-3'
                : 'flex flex-col flex-1 min-h-0 h-full py-3 lg:py-2 gap-3'
              : 'py-4 lg:py-2 space-y-4'
          } ${
            activeTab === 'year-summary'
              ? 'max-w-[1440px] px-0 sm:px-2 lg:px-2'
              : activeTab === 'others-work' || activeTab === 'custom-fields'
              ? 'max-w-[1280px] px-3 sm:px-4 lg:px-2'
              : 'max-w-[1680px] px-3 sm:px-5 lg:px-3'
          }`}
        >
        {activeTab !== 'year-summary' &&
          activeTab !== 'others-work' &&
          activeTab !== 'expenses' &&
          activeTab !== 'custom-fields' && (
          <motion.header
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 shrink-0"
          >
            <div className="min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[var(--ink)]">
                {viewHeading}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
                {mainSection === 'it' ? (
                  <>
                    <span className="font-mono">
                      {firstYearLabel} – {lastYearLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {ledger.clients.length}{' '}
                      {ledger.clients.length === 1 ? 'Client' : 'Clients'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-mono">{activeGstFy}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {firstMonthLabel} – {lastMonthLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {ledger.gstClients.length}{' '}
                      {ledger.gstClients.length === 1 ? 'Company' : 'Companies'}
                    </span>
                  </>
                )}
              </div>
            </div>

            {isAllDataFill &&
            !(mainSection === 'gst' && gstMonthlyFilingCompany) ? (
              <div
                aria-label="Quick ledger totals"
                className="grid grid-cols-3 gap-2 w-full sm:w-auto sm:min-w-[22rem]"
              >
                <div className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-sm">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    {mainSection === 'it' ? 'Clients' : 'Companies'}
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--ink)]">
                    {mainSection === 'it'
                      ? (itAllDataScopedTotals?.clientCount ??
                        ledger.clients.length)
                      : ledger.gstClients.length}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-sm">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Received
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--ink)]">
                    ₹
                    {formatPlainNumber(
                      mainSection === 'it' && itAllDataScopedTotals
                        ? itAllDataScopedTotals.totalReceived
                        : totals.totalReceived
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--blue-500)]/30 bg-[var(--card)] px-3 py-2 shadow-sm">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--blue-500)]">
                    Outstanding
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--blue-500)]">
                    ₹
                    {formatPlainNumber(
                      mainSection === 'it' && itAllDataScopedTotals
                        ? itAllDataScopedTotals.outstandingTotal
                        : totals.outstandingTotal
                    )}
                  </p>
                </div>
              </div>
            ) : null}
          </motion.header>
        )}

        {activeTab !== 'year-summary' &&
          activeTab !== 'others-work' &&
          activeTab !== 'expenses' &&
          activeTab !== 'custom-fields' &&
          !isItLedgerFill && (
          <div className="hidden lg:block">
          <TopSummaryCards
            totalClients={
              mainSection === 'it'
                ? ledger.clients.length
                : ledger.gstClients.length
            }
            yearsCount={
              mainSection === 'it'
                ? ledger.assessmentYears.length
                : visibleGstMonths.length
            }
            totalReceived={totals.totalReceived}
            outstandingTotal={totals.outstandingTotal}
            totalBilled={totals.totalBilled}
            totalEntries={totals.totalEntries}
            pendingPaymentsCount={totals.pendingPaymentsCount}
            entityPluralLabel={mainSection === 'it' ? 'Clients' : 'Companies'}
            entitySingularLabel={mainSection === 'it' ? 'client' : 'company'}
            periodPluralLabel={
              mainSection === 'it' ? 'Assessment Years' : 'Months'
            }
            periodSingularLabel={
              mainSection === 'it' ? 'Assessment Year' : 'Month'
            }
            receivedTitle={
              mainSection === 'gst'
                ? 'Monthly collections'
                : 'Collections received'
            }
            receivedScopeLabel={
              mainSection === 'gst' ? activeGstFy : undefined
            }
            totalReceivedNote={
              mainSection === 'gst'
                ? (gstTotalsSummary.unallocatedReceived ?? 0) > 0
                  ? `${GST_FY_RECD_SCOPE_NOTE} ${gstFyUnallocatedSeparateNote(
                      `₹${formatPlainNumber(
                        gstTotalsSummary.unallocatedReceived ?? 0
                      )}`
                    )}`
                  : GST_FY_RECD_SCOPE_NOTE
                : undefined
            }
          />
          </div>
        )}

        {mainSection === 'gst' && activeTab !== 'year-summary' && activeTab !== 'custom-fields' && (
          <div className="shrink-0">
          <GstYearSelector
            years={gstFyOptions}
            selectedYear={activeGstFy}
            currentYear={currentGstFy}
            onChange={setSelectedGstFy}
            onShiftYear={(delta) =>
              setSelectedGstFy((prev) => shiftGstFinancialYear(prev, delta))
            }
          />
          </div>
        )}

        {(activeTab === 'all-data' ||
          (mainSection === 'it' &&
            (activeTab === 'client-summary' ||
              activeTab === 'mobile-summary')) ||
          (mainSection === 'gst' && activeTab === 'client-summary')) && (
          <div className="relative w-full min-w-0 shrink-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted)]" />
            <input
              type="search"
              value={
                mainSection === 'gst' && activeTab === 'client-summary'
                  ? gstSummarySearchQuery
                  : mainSection === 'it' &&
                      (activeTab === 'client-summary' ||
                        activeTab === 'mobile-summary')
                    ? itSummarySearchQuery
                    : searchQuery
              }
              onChange={(e) => {
                if (mainSection === 'gst' && activeTab === 'client-summary') {
                  setGstSummarySearchQuery(e.target.value);
                } else if (
                  mainSection === 'it' &&
                  (activeTab === 'client-summary' ||
                    activeTab === 'mobile-summary')
                ) {
                  setItSummarySearchQuery(e.target.value);
                } else {
                  setSearchQuery(e.target.value);
                }
              }}
              placeholder={
                mainSection === 'gst' && activeTab === 'client-summary'
                  ? 'Search company, user ID, phone, ref…'
                  : activeTab === 'client-summary'
                    ? 'Search name, PAN, mobile…'
                    : activeTab === 'mobile-summary'
                      ? 'Search mobile, name, PAN, note…'
                      : mainSection === 'it'
                        ? 'Search PAN / name…'
                        : 'Search company / User ID → open month…'
              }
              className={IT_ALL_DATA_SEARCH_INPUT_CLASS}
            />
          </div>
        )}

        {loading ? (
          <div className="bg-[var(--card)] rounded-2xl border border-[var(--line)] p-5 space-y-3">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-11 bg-[var(--frost-100)] rounded-xl animate-pulse" />
            ))}
          </div>
        ) : loadError ? (
          <div className="bg-[var(--card)] rounded-2xl border border-[var(--line)] p-8 text-center space-y-3">
            <p className="text-sm font-medium text-[var(--error-text)]">{loadError}</p>
            <button
              type="button"
              onClick={() => void fetchLedger()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-xl cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
        <AnimatePresence mode="wait">
        <PageFade
          id={viewKey}
          className={
            isGstAllData
              ? 'shrink-0 lg:shrink lg:flex-1 lg:min-h-0 flex flex-col'
              : isItLedgerFill
                ? 'flex-1 min-h-0 flex flex-col'
                : undefined
          }
        >
        {activeTab === 'year-summary' ? (
          <BusinessDashboard
            itClients={ledger.clients}
            assessmentYears={ledger.assessmentYears}
            gstClients={ledger.gstClients}
            gstMonths={ledger.gstMonths}
            othersWorks={ledger.othersWorks || []}
            expenses={ledger.expenses || []}
            userEmail={userEmail}
            refreshing={loading}
            onRefresh={() => void fetchLedger()}
            onAddClient={() => setClientModalOpen(true)}
            onAddCompany={() => setGstCompanyModalOpen(true)}
            onOpenItAllData={dashOpenItAllData}
            onOpenGstAllData={dashOpenGstAllData}
            onOpenItClient={dashOpenItClient}
            onOpenGstCompany={dashOpenGstCompany}
            onOpenOthersWork={() => setActiveTab('others-work')}
            onOpenExpenses={() => setActiveTab('expenses')}
          />
        ) : activeTab === 'custom-fields' ? (
          <CustomFieldsManager />
        ) : activeTab === 'others-work' ? (
          <OthersWorkView
            records={ledger.othersWorks || []}
            addRequestKey={othersWorkAddKey}
            onSave={handleSaveOthersWork}
            onDelete={handleDeleteOthersWork}
          />
        ) : activeTab === 'expenses' ? (
          <ExpensesView
            records={ledger.expenses || []}
            addRequestKey={expensesAddKey}
            onSave={handleSaveExpense}
            onDelete={handleDeleteExpense}
          />
        ) : mainSection === 'it' ? (
          activeTab === 'all-data' ? (
            <SimpleClientTable
              clients={filteredClients}
              availableYears={ledger.assessmentYears}
              initialYear={itAllDataInitialYear}
              selectedClientId={itAllDataClientId}
              onSelectClient={(client) =>
                handleSelectItAllDataClient(client, 'list-click')
              }
              onClearClientSelection={handleClearItAllDataClient}
              onEditClient={(client) => openItClientDrawer(client, 'edit')}
              onViewHistory={(client) => openItClientDrawer(client, 'history')}
              onDeleteClient={handleDeleteClient}
              onSaveFiling={handleSaveFiling}
              onDeleteFiling={handleDeleteFiling}
              onOpenQuickEdit={(client, year, existing, focus) =>
                setQuickEditTarget({ client, year, existing, focus })
              }
              onAddClientClick={() => {
                setClientModalOpen(true);
              }}
              suggestedNextYear={suggestedNextYear}
              onAddYearColumn={handleAddYearColumn}
              onStartFilling={handleStartFilling}
              onScopedTotalsChange={setItAllDataScopedTotals}
            />
          ) : activeTab === 'client-summary' ? (
            <ClientSummaryView
              clients={ledger.clients}
              years={ledger.assessmentYears}
              search={itSummarySearchQuery}
            />
          ) : (
            <MobileSummaryView
              clients={ledger.clients}
              years={ledger.assessmentYears}
              search={itSummarySearchQuery}
            />
          )
        ) : activeTab === 'all-data' ? (
          gstMonthlyFilingCompany ? (
            <GstMonthlyFilingView
              company={gstMonthlyFilingCompany}
              availableMonths={visibleGstMonths}
              onBack={() => setGstMonthlyFilingCompanyId(null)}
              onDeleteFiling={handleDeleteGstFiling}
              onOpenQuickEdit={(company, month, existing, focus) =>
                setGstQuickEditTarget({ company, month, existing, focus })
              }
            />
          ) : (
            <GstSimpleTable
              clients={filteredGstClients}
              availableMonths={visibleGstMonths}
              onEditCompany={(company) => openGstCompanyDrawer(company, 'edit')}
              onViewHistory={(company) =>
                openGstCompanyDrawer(company, 'history')
              }
              onDeleteCompany={handleDeleteGstCompany}
              onOpenMonthlyFiling={(company) =>
                setGstMonthlyFilingCompanyId(company.id)
              }
              onAddCompanyClick={() => {
                setGstCompanyModalOpen(true);
              }}
            />
          )
        ) : (
          <GstClientSummaryView
            clients={ledger.gstClients}
            months={visibleGstMonths}
            search={gstSummarySearchQuery}
            onEditCompany={(company) => openGstCompanyDrawer(company, 'edit')}
            onViewHistory={(company) =>
              openGstCompanyDrawer(company, 'history')
            }
            onDeleteCompany={handleDeleteGstCompany}
          />
        )}
        </PageFade>
        </AnimatePresence>
        )}
        </div>
      </main>

      {/* IT Modals / Drawer */}
      <ClientModal
        isOpen={clientModalOpen}
        editingClient={null}
        availableYears={ledger.assessmentYears}
        onClose={() => {
          setClientModalOpen(false);
        }}
        onSave={handleSaveClient}
      />

      <ClientEditDrawer
        client={itDrawerClient}
        mode={itDrawerClient ? itDrawerMode : null}
        onClose={closeItClientDrawer}
        onSave={async (payload) => {
          await handleSaveClient(payload);
        }}
        onEditFiling={(client, year, filing) => {
          closeItClientDrawer();
          setQuickEditTarget({ client, year, existing: filing });
        }}
        onStartFilling={async (client) => {
          closeItClientDrawer();
          await handleStartFilling(client);
        }}
        onRequestEdit={() => setItDrawerMode('edit')}
      />

      <FilingQuickModal
        target={quickEditTarget}
        onClose={() => setQuickEditTarget(null)}
        onSave={handleSaveFiling}
        onDelete={handleDeleteFiling}
      />

      {/* GST Modals / Drawer */}
      <GstCompanyModal
        isOpen={gstCompanyModalOpen}
        editingCompany={null}
        availableMonths={visibleGstMonths}
        onClose={() => {
          setGstCompanyModalOpen(false);
        }}
        onSave={handleSaveGstCompany}
      />

      <GstCompanyEditDrawer
        company={gstDrawerCompany}
        mode={gstDrawerCompany ? gstDrawerMode : null}
        onClose={closeGstCompanyDrawer}
        onSave={async (payload) => {
          await handleSaveGstCompany(payload);
        }}
        onEditFiling={(company, month, filing) => {
          closeGstCompanyDrawer();
          setGstQuickEditTarget({ company, month, existing: filing });
        }}
      />

      <GstFilingQuickModal
        target={gstQuickEditLive}
        onClose={() => setGstQuickEditTarget(null)}
        onSave={handleSaveGstFiling}
        onDelete={handleDeleteGstFiling}
        onRecordPayment={handleRecordGstPayment}
        onUpdatePayment={handleUpdateGstPayment}
        onDeletePayment={handleDeleteGstPayment}
      />

      <DataTransferModal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        ledger={ledger}
        initialDomain={mainSection}
        onImported={(next) => setLedger(next)}
      />

      <MobileBottomNav
        mainSection={mainSection}
        activeTab={activeTab}
        moreOpen={mobileMoreOpen}
        onSelectDashboard={() => {
          setMobileMoreOpen(false);
          setActiveTab('year-summary');
        }}
        onSelectIt={() => {
          setMobileMoreOpen(false);
          setMainSection('it');
          setActiveTab('all-data');
        }}
        onSelectGst={() => {
          setMobileMoreOpen(false);
          handleSectionChange('gst');
          setActiveTab('all-data');
        }}
        onSelectMore={() => setMobileMoreOpen((v) => !v)}
      />

      <MobileMoreSheet
        open={mobileMoreOpen}
        onClose={() => setMobileMoreOpen(false)}
        mainSection={mainSection}
        userEmail={userEmail}
        onGoTab={(section, tab) => {
          handleSectionChange(section);
          setActiveTab(tab);
        }}
        onOpenOthersWork={() => setActiveTab('others-work')}
        onOpenExpenses={() => setActiveTab('expenses')}
        onOpenCustomFields={() => setActiveTab('custom-fields')}
        onOpenDataTransfer={() => setTransferOpen(true)}
        onExportCsv={handleExportCsv}
        onLogout={() => void handleLogout()}
        onChangePassword={() => setChangePasswordOpen(true)}
      />

      <ChangePasswordModal
        open={changePasswordOpen}
        onClose={() => setChangePasswordOpen(false)}
        userEmail={userEmail}
      />

      <ToastBanner toast={toast} onClose={() => setToast(null)} />
    </div>
    </ViewportHScrollProvider>
  );
}
