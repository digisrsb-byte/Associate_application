import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LayoutGrid, Search, Table2 } from 'lucide-react';
import type {
  ClientRecord,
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
  getNextGstMonth,
  normalizeAssessmentYearLabel,
  normalizeGstMonthLabel,
  shiftGstFinancialYear,
  sortAssessmentYears,
  sortGstFinancialYears,
  sortGstMonths,
} from './utils/ledgerUtils.ts';
import {
  matchesGstCompanySearch,
  matchesItClientSearch,
} from './utils/recordSearch.ts';
import {
  GST_FY_RECD_SCOPE_NOTE,
  gstFyUnallocatedSeparateNote,
} from './utils/gstCopy.ts';
import { computeGstFyDashboardTotals } from './utils/summaryUtils.ts';
import { GstYearSelector } from './components/GstYearSelector.tsx';
import {
  exportAllDataExcelCsv,
  exportClientSummaryExcelCsv,
  exportContinuousSheetExcelCsv,
  exportGstAllDataExcelCsv,
  exportGstClientSummaryExcelCsv,
  exportGstContinuousSheetExcelCsv,
  exportGstMonthSummaryExcelCsv,
  exportMobileSummaryExcelCsv,
  exportYearSummaryExcelCsv,
} from './utils/csvExport.ts';
import { MobileHeader, Sidebar, type SheetTab } from './components/Sidebar.tsx';
import { TopSummaryCards } from './components/TopSummaryCards.tsx';
import { OverallDashboard } from './components/OverallDashboard.tsx';
import {
  OthersWorkView,
  type OthersWorkSavePayload,
} from './components/OthersWorkView.tsx';
import { ClientSummaryView } from './components/ClientSummaryView.tsx';
import { MobileSummaryView } from './components/MobileSummaryView.tsx';
import { SimpleClientTable } from './components/SimpleClientTable.tsx';
import { ContinuousSheetTable } from './components/ContinuousSheetTable.tsx';
import { GstSimpleTable } from './components/GstSimpleTable.tsx';
import { GstSheetTable } from './components/GstSheetTable.tsx';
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
import { apiFetch } from './utils/api.ts';

type AuthStatus = 'checking' | 'loggedOut' | 'loggedIn';

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
  const [userEmail, setUserEmail] = useState<string | null>(null);

  const [ledger, setLedger] = useState<LedgerState>({
    assessmentYears: [],
    clients: [],
    gstMonths: [],
    gstClients: [],
    othersWorks: [],
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mainSection, setMainSection] = useState<MainSection>('it');
  const [activeTab, setActiveTab] = useState<SheetTab>('year-summary');
  const [dataViewMode, setDataViewMode] = useState<'simple' | 'sheet'>('simple');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [othersWorkAddKey, setOthersWorkAddKey] = useState(0);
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
    }
  }, [authStatus]);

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

  const filteredClients = useMemo(() => {
    if (!searchQuery.trim()) return ledger.clients;
    return ledger.clients.filter((c) => matchesItClientSearch(c, searchQuery));
  }, [ledger.clients, searchQuery]);

  const filteredGstClients = useMemo(() => {
    if (!searchQuery.trim()) return ledger.gstClients;
    return ledger.gstClients.filter((c) =>
      matchesGstCompanySearch(c, searchQuery)
    );
  }, [ledger.gstClients, searchQuery]);

  const itTotalsSummary = useMemo(() => {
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

  const gstTotalsSummary = useMemo(() => {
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

  const gstOverallTotalsSummary = useMemo(() => {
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

  const suggestedNextMonth = useMemo(
    () => getNextGstMonth(visibleGstMonths.length ? visibleGstMonths : ledger.gstMonths),
    [visibleGstMonths, ledger.gstMonths]
  );

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 3200);
  };

  // ---------- IT Handlers ----------

  const handleSaveClient = async (payload: {
    id?: string;
    name: string;
    pan: string;
    password: string;
    phone: string;
    referenceNumber: string;
    remark: string;
    initialFiling?: FilingRecord;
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
          referenceNumber: payload.referenceNumber,
          remark: payload.remark,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update client.');
      setLedger(data.ledger);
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
          referenceNumber: payload.referenceNumber,
          remark: payload.remark,
          filings,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add client.');
      setLedger(data.ledger);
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

  const handleSaveFiling = async (clientId: string, filing: FilingRecord) => {
    const res = await apiFetch(`/api/clients/${clientId}/filings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filing),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save filing.');
    setLedger(data.ledger);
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

  const handleSaveGstCompany = async (payload: {
    id?: string;
    companyName: string;
    userId: string;
    password: string;
    phone: string;
    referenceNumber: string;
    remark: string;
    initialFiling?: GstMonthlyFiling;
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

  const handleSaveGstFiling = async (companyId: string, filing: GstMonthlyFiling) => {
    const res = await apiFetch(`/api/gst/clients/${companyId}/filings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filing),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save GST filing.');
    setLedger(data.ledger);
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

  const handleAddMonthColumn = async (rawLabel: string) => {
    const normalized = normalizeGstMonthLabel(rawLabel);
    if (!normalized) return;
    const res = await apiFetch('/api/gst/months', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: normalized }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add month.');
    setLedger(data);
  };

  const handleSaveOthersWork = async (payload: OthersWorkSavePayload) => {
    const isEdit = Boolean(payload.id);
    const res = await apiFetch(
      isEdit
        ? `/api/others-work/${encodeURIComponent(payload.id!)}`
        : '/api/others-work',
      {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const data = (await res.json()) as {
      error?: string;
      ledger?: LedgerState;
      record?: OthersWorkRecord;
    };
    if (!res.ok) throw new Error(data.error || 'Failed to save Others Work.');
    if (data.ledger) setLedger(data.ledger);
    showToast('success', isEdit ? 'Others Work updated.' : 'Others Work added.');
  };

  const handleDeleteOthersWork = async (id: string) => {
    const res = await apiFetch(`/api/others-work/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to delete Others Work.');
    setLedger(data);
    showToast('success', 'Others Work deleted.');
  };

  // ---------- Action & Export Helpers ----------

  const openAddPrimaryModal = () => {
    if (activeTab === 'others-work') {
      setOthersWorkAddKey((n) => n + 1);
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
      ? 'Add Others Work'
      : mainSection === 'it'
        ? 'Add Client'
        : 'Add GST Company';

  const handleSectionChange = (nextSection: MainSection) => {
    setMainSection(nextSection);
    if (nextSection === 'gst' && activeTab === 'mobile-summary') {
      setActiveTab('client-summary');
    }
  };

  const openItAllData = () => {
    setMainSection('it');
    setActiveTab('all-data');
  };

  const openGstAllData = () => {
    setMainSection('gst');
    setActiveTab('all-data');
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
      if (dataViewMode === 'sheet') {
        downloadTextFile(
          'continuous-sheet.csv',
          exportContinuousSheetExcelCsv(ledger.clients, ledger.assessmentYears)
        );
        return;
      }
      downloadTextFile(
        'all-data.csv',
        exportAllDataExcelCsv(ledger.clients, ledger.assessmentYears)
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
    if (dataViewMode === 'sheet') {
      downloadTextFile(
        'gst-continuous-sheet.csv',
        exportGstContinuousSheetExcelCsv(ledger.gstClients, visibleGstMonths)
      );
      return;
    }
    downloadTextFile(
      'gst-all-data.csv',
      exportGstAllDataExcelCsv(ledger.gstClients, visibleGstMonths)
    );
  };

  const viewHeading =
    activeTab === 'year-summary'
      ? 'Dashboard'
      : activeTab === 'others-work'
        ? 'Others Work'
        : activeTab === 'all-data'
          ? mainSection === 'it'
            ? 'IT · All Data'
            : 'GST · All Data'
          : activeTab === 'client-summary'
            ? mainSection === 'it'
              ? 'IT · Client Summary'
              : 'GST · Company Summary'
            : 'IT · Mobile Summary';

  const firstYearLabel = ledger.assessmentYears[0] || 'AY 2019-20';
  const lastYearLabel =
    ledger.assessmentYears[ledger.assessmentYears.length - 1] || 'AY 2026-27';
  const firstMonthLabel = visibleGstMonths[0] || 'Apr 2026';
  const lastMonthLabel =
    visibleGstMonths[visibleGstMonths.length - 1] || 'Mar 2027';

  const overallTotals = useMemo(
    () => ({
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

  const totals =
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

  const viewKey = `${mainSection}-${activeTab}-${dataViewMode}`;

  return (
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
        onTabChange={setActiveTab}
        onAddClient={openAddPrimaryModal}
        addLabel={addLabel}
        onExportCsv={handleExportCsv}
        onOpenDataTransfer={() => setTransferOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        userEmail={userEmail}
        onLogout={() => void handleLogout()}
      />

      <main className="relative z-0 flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain pb-[calc(4.25rem+env(safe-area-inset-bottom,0px))] lg:pb-3.5 lg:pr-3.5 lg:pt-3.5">
        <div
          className={`mx-auto w-full py-4 lg:py-2 space-y-4 ${
            activeTab === 'year-summary' || activeTab === 'others-work'
              ? 'max-w-[1280px] px-3 sm:px-4 lg:px-2'
              : 'max-w-[1680px] px-3 sm:px-5 lg:px-3'
          }`}
        >
        {activeTab !== 'year-summary' && activeTab !== 'others-work' && (
          <motion.header
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2"
          >
            <div>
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
          </motion.header>
        )}

        {activeTab !== 'year-summary' && activeTab !== 'others-work' && (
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
            pendingPaymentsCount={
              'pendingPaymentsCount' in totals
                ? totals.pendingPaymentsCount
                : undefined
            }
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
                ? gstTotalsSummary.unallocatedReceived > 0
                  ? `${GST_FY_RECD_SCOPE_NOTE} ${gstFyUnallocatedSeparateNote(
                      `₹${formatPlainNumber(gstTotalsSummary.unallocatedReceived)}`
                    )}`
                  : GST_FY_RECD_SCOPE_NOTE
                : undefined
            }
          />
          </div>
        )}

        {mainSection === 'gst' && activeTab !== 'year-summary' && (
          <GstYearSelector
            years={gstFyOptions}
            selectedYear={activeGstFy}
            currentYear={currentGstFy}
            onChange={setSelectedGstFy}
            onShiftYear={(delta) =>
              setSelectedGstFy((prev) => shiftGstFinancialYear(prev, delta))
            }
          />
        )}

        {activeTab === 'all-data' && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted)]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  mainSection === 'it'
                    ? 'Search by name, PAN, phone, ref, or assessment year…'
                    : 'Search by company, User ID / GSTIN, phone, ref, or filing month…'
                }
                className="w-full pl-9 pr-3 py-2.5 text-sm bg-[var(--card)] border border-[var(--line)] rounded-xl shadow-sm placeholder:text-[var(--sidebar-text)] focus:outline-none focus:ring-2 focus:ring-[var(--blue-500)]/30 focus:border-[var(--blue-500)]"
              />
            </div>
            <div
              role="tablist"
              aria-label="Data view mode"
              className="inline-flex self-start p-1 rounded-xl bg-[var(--card)] border border-[var(--line)] shadow-sm"
            >
              <button
                type="button"
                role="tab"
                aria-selected={dataViewMode === 'simple'}
                onClick={() => setDataViewMode('simple')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                  dataViewMode === 'simple'
                    ? 'bg-[var(--navy-900)] text-white'
                    : 'text-[var(--muted)] hover:bg-[var(--frost-100)]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Simple View
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dataViewMode === 'sheet'}
                onClick={() => setDataViewMode('sheet')}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                  dataViewMode === 'sheet'
                    ? 'bg-[var(--navy-900)] text-white'
                    : 'text-[var(--muted)] hover:bg-[var(--frost-100)]'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Sheet View
              </button>
            </div>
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
            <p className="text-sm font-medium text-red-800">{loadError}</p>
            <button
              type="button"
              onClick={() => void fetchLedger()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[var(--navy-900)] hover:bg-[var(--navy-700)] rounded-xl cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
        <AnimatePresence mode="wait">
        <PageFade id={viewKey}>
        {activeTab === 'year-summary' ? (
          <OverallDashboard
            itClients={ledger.clients}
            assessmentYears={ledger.assessmentYears}
            gstClients={ledger.gstClients}
            gstMonths={overallGstMonths}
            othersWorks={ledger.othersWorks || []}
            onAddClient={() => setClientModalOpen(true)}
            onAddCompany={() => setGstCompanyModalOpen(true)}
            onExportCsv={handleExportCsv}
            onOpenItAllData={openItAllData}
            onOpenGstAllData={openGstAllData}
            onOpenOthersWork={() => setActiveTab('others-work')}
          />
        ) : activeTab === 'others-work' ? (
          <OthersWorkView
            records={ledger.othersWorks || []}
            addRequestKey={othersWorkAddKey}
            onSave={handleSaveOthersWork}
            onDelete={handleDeleteOthersWork}
          />
        ) : mainSection === 'it' ? (
          activeTab === 'all-data' ? (
            dataViewMode === 'simple' ? (
              <SimpleClientTable
                clients={filteredClients}
                availableYears={ledger.assessmentYears}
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
              />
            ) : (
              <ContinuousSheetTable
                clients={filteredClients}
                years={ledger.assessmentYears}
                onEditCell={(client, year, existing) =>
                  setQuickEditTarget({ client, year, existing })
                }
                onEditClient={(client) => openItClientDrawer(client, 'edit')}
                onViewHistory={(client) => openItClientDrawer(client, 'history')}
                onDeleteClient={handleDeleteClient}
                onAddYearColumn={handleAddYearColumn}
                suggestedNextYear={suggestedNextYear}
                onPreferSimpleView={() => setDataViewMode('simple')}
                onAddClientClick={() => {
                  setClientModalOpen(true);
                }}
              />
            )
          ) : activeTab === 'client-summary' ? (
            <ClientSummaryView
              clients={ledger.clients}
              years={ledger.assessmentYears}
            />
          ) : (
            <MobileSummaryView
              clients={ledger.clients}
              years={ledger.assessmentYears}
            />
          )
        ) : activeTab === 'all-data' ? (
          dataViewMode === 'simple' ? (
            <GstSimpleTable
              clients={filteredGstClients}
              availableMonths={visibleGstMonths}
              onEditCompany={(company) => openGstCompanyDrawer(company, 'edit')}
              onViewHistory={(company) =>
                openGstCompanyDrawer(company, 'history')
              }
              onDeleteCompany={handleDeleteGstCompany}
              onSaveFiling={handleSaveGstFiling}
              onDeleteFiling={handleDeleteGstFiling}
              onOpenQuickEdit={(company, month, existing, focus) =>
                setGstQuickEditTarget({ company, month, existing, focus })
              }
              onAddCompanyClick={() => {
                setGstCompanyModalOpen(true);
              }}
            />
          ) : (
            <GstSheetTable
              clients={filteredGstClients}
              months={visibleGstMonths}
              onEditCell={(company, month, existing) =>
                setGstQuickEditTarget({ company, month, existing })
              }
              onEditCompany={(company) => openGstCompanyDrawer(company, 'edit')}
              onViewHistory={(company) =>
                openGstCompanyDrawer(company, 'history')
              }
              onDeleteCompany={handleDeleteGstCompany}
              onAddMonthColumn={handleAddMonthColumn}
              suggestedNextMonth={suggestedNextMonth}
              onPreferSimpleView={() => setDataViewMode('simple')}
              onAddCompanyClick={() => {
                setGstCompanyModalOpen(true);
              }}
            />
          )
        ) : (
          <GstClientSummaryView
            clients={ledger.gstClients}
            months={visibleGstMonths}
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
        onOpenDataTransfer={() => setTransferOpen(true)}
        onExportCsv={handleExportCsv}
        onLogout={() => void handleLogout()}
      />

      <ToastBanner toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
