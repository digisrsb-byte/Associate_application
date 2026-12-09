import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Briefcase,
  Building2,
  ChevronDown,
  Download,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Phone,
  Plus,
  Receipt,
  SlidersHorizontal,
  Table2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type { MainSection } from '../types/ledger.ts';

export type SheetTab =
  | 'year-summary'
  | 'all-data'
  | 'client-summary'
  | 'mobile-summary'
  | 'others-work'
  | 'expenses'
  | 'custom-fields';

interface SidebarProps {
  mainSection: MainSection;
  onSectionChange: (section: MainSection) => void;
  activeTab: SheetTab;
  onTabChange: (tab: SheetTab) => void;
  onAddClient: () => void;
  addLabel?: string;
  onExportCsv: () => void;
  exportLabel?: string;
  onOpenDataTransfer?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  userEmail?: string | null;
  onLogout?: () => void;
  onChangePassword?: () => void;
}

type NavItem = {
  id: SheetTab;
  label: string;
  icon: typeof LayoutDashboard;
  section: MainSection;
};

export function Sidebar({
  mainSection,
  onSectionChange,
  activeTab,
  onTabChange,
  onAddClient,
  addLabel = 'Add Client',
  onExportCsv,
  exportLabel = 'Export CSV',
  onOpenDataTransfer,
  mobileOpen,
  onCloseMobile,
  userEmail,
  onLogout,
  onChangePassword,
}: SidebarProps) {
  const isDashboard = activeTab === 'year-summary';
  const isOthersWork = activeTab === 'others-work';
  const isExpenses = activeTab === 'expenses';
  const isCustomFields = activeTab === 'custom-fields';
  const [openSection, setOpenSection] = useState<MainSection | null>(
    isDashboard || isOthersWork || isExpenses || isCustomFields ? null : mainSection
  );

  useEffect(() => {
    if (
      activeTab === 'year-summary' ||
      activeTab === 'others-work' ||
      activeTab === 'expenses' ||
      activeTab === 'custom-fields'
    ) {
      return;
    }
    setOpenSection(mainSection);
  }, [mainSection, activeTab]);

  const goCustomFields = () => {
    onTabChange('custom-fields');
    setOpenSection(null);
    onCloseMobile();
  };

  const goDashboard = () => {
    onTabChange('year-summary');
    setOpenSection(null);
    onCloseMobile();
  };

  const goOthersWork = () => {
    onTabChange('others-work');
    setOpenSection(null);
    onCloseMobile();
  };

  const goExpenses = () => {
    onTabChange('expenses');
    setOpenSection(null);
    onCloseMobile();
  };

  const toggleSection = (section: MainSection) => {
    setOpenSection((prev) => (prev === section ? null : section));
  };

  const goSectionTab = (section: MainSection, tab: SheetTab) => {
    onSectionChange(section);
    onTabChange(tab);
    setOpenSection(section);
    onCloseMobile();
  };

  const itItems: NavItem[] = [
    { id: 'all-data', label: 'ALL DATA', icon: Table2, section: 'it' },
    { id: 'client-summary', label: 'CLIENT SUMMARY', icon: Users, section: 'it' },
    { id: 'mobile-summary', label: 'MOBILE SUMMARY', icon: Phone, section: 'it' },
  ];

  const gstItems: NavItem[] = [
    { id: 'all-data', label: 'ALL DATA', icon: Table2, section: 'gst' },
    { id: 'client-summary', label: 'COMPANY SUMMARY', icon: Users, section: 'gst' },
  ];

  const renderNavButton = (item: NavItem) => {
    const Icon = item.icon;
    const isActive =
      !isDashboard &&
      !isOthersWork &&
      !isExpenses &&
      !isCustomFields &&
      item.section === mainSection &&
      activeTab === item.id;

    return (
      <button
        key={`${item.section}-${item.id}`}
        type="button"
        onClick={() => goSectionTab(item.section, item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`w-full flex items-center gap-2 px-2.5 py-2.5 min-h-[44px] text-[12.5px] font-semibold tracking-normal transition-colors duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)] ${
          isActive
            ? 'bg-[var(--nav-active)] text-white shadow-[inset_3px_0_0_var(--teal-disabled)]'
            : 'text-[var(--side-ink)] hover:bg-white/10'
        }`}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${
            isActive ? 'text-white' : 'text-white/90'
          }`}
        />
        <span className="whitespace-nowrap truncate">{item.label}</span>
      </button>
    );
  };

  const renderSectionDropdown = (
    section: MainSection,
    label: string,
    items: NavItem[]
  ) => {
    const isOpen = openSection === section;
    const sectionActive =
      !isDashboard &&
      !isOthersWork &&
      !isExpenses &&
      !isCustomFields &&
      mainSection === section;
    const SectionIcon = section === 'it' ? FileText : Building2;

    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => toggleSection(section)}
          aria-expanded={isOpen}
          className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 min-h-[44px] text-[13px] font-bold tracking-[0.1em] uppercase rounded-[14px] cursor-pointer transition-colors duration-200 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)] ${
            isOpen || sectionActive
              ? 'bg-white/10 text-[var(--side-ink)]'
              : 'text-[var(--side-mut)] hover:bg-white/10 hover:text-[var(--side-ink)]'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 min-w-0">
            <SectionIcon
              className={`w-[18px] h-[18px] shrink-0 ${
                sectionActive ? 'text-[var(--teal-disabled)]' : 'text-[var(--side-mut)]'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">{label}</span>
          </span>
          <ChevronDown
            className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isOpen && (
          <div className="space-y-1 pl-2 ml-4 border-l border-[var(--sline)] animate-in">
            {items.map(renderNavButton)}
          </div>
        )}
      </div>
    );
  };

  const sidebarBody = (
    <aside className="w-[240px] h-full bg-side-panel text-[var(--side-ink)] flex flex-col justify-between select-none shrink-0 overflow-hidden relative z-20 rounded-[var(--radius-side)] shadow-side border border-[var(--sline)]">
      <div className="min-h-0 flex-1 flex flex-col overflow-hidden">
        <div className="px-5 pt-5 pb-4 flex flex-col items-center text-center border-b border-[var(--sline)] shrink-0">
          <div className="relative w-14 h-14 rounded-2xl overflow-hidden shadow-card flex items-center justify-center transition-transform duration-500 hover:-rotate-6 hover:scale-105">
            <img
              src="/srsb-logo.jpg"
              alt="SRSB"
              className="w-full h-full object-cover"
            />
          </div>
          <h1 className="mt-2.5 font-display text-base font-bold tracking-[0.14em] uppercase text-[var(--side-ink)]">
            ASSOCIATE
          </h1>
          <p className="mt-0.5 text-[12px] text-[var(--side-mut)]">
            IT Filling · GST · Tax Audit
          </p>
        </div>

        <nav className="mt-4 px-4 space-y-1.5 overflow-y-auto min-h-0 flex-1" aria-label="Dashboard navigation">
          <button
            type="button"
            onClick={goDashboard}
            aria-current={isDashboard ? 'page' : undefined}
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 min-h-[44px] text-[13px] font-bold tracking-[0.1em] transition-colors duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)] ${
              isDashboard
                ? 'bg-[var(--nav-active)] text-white shadow-[inset_3px_0_0_var(--teal-disabled)]'
                : 'text-[var(--side-ink)] hover:bg-white/10'
            }`}
          >
            <LayoutDashboard
              className={`w-[18px] h-[18px] shrink-0 ${
                isDashboard ? 'text-white' : 'text-white/90'
              }`}
            />
            <span className="whitespace-nowrap truncate">DASHBOARD</span>
          </button>

          {renderSectionDropdown('it', 'IT FILLING', itItems)}
          {renderSectionDropdown('gst', 'GST FILING', gstItems)}

          <button
            type="button"
            onClick={goOthersWork}
            title="Tax Audit, DSC, notices, and other jobs"
            aria-current={isOthersWork ? 'page' : undefined}
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 min-h-[44px] text-[13px] font-bold tracking-[0.06em] transition-colors duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)] ${
              isOthersWork
                ? 'bg-[var(--nav-active)] text-white shadow-[inset_3px_0_0_var(--teal-disabled)]'
                : 'text-[var(--side-ink)] hover:bg-white/10'
            }`}
          >
            <Briefcase
              className={`w-[18px] h-[18px] shrink-0 ${
                isOthersWork ? 'text-white' : 'text-white/90'
              }`}
            />
            <span className="whitespace-nowrap truncate">TAX AUDIT / OTHERS</span>
          </button>

          <button
            type="button"
            onClick={goExpenses}
            title="Business expenses — separate from IT and GST fees"
            aria-current={isExpenses ? 'page' : undefined}
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 min-h-[44px] text-[13px] font-bold tracking-[0.06em] transition-colors duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)] ${
              isExpenses
                ? 'bg-[var(--nav-active)] text-white shadow-[inset_3px_0_0_var(--teal-disabled)]'
                : 'text-[var(--side-ink)] hover:bg-white/10'
            }`}
          >
            <Receipt
              className={`w-[18px] h-[18px] shrink-0 ${
                isExpenses ? 'text-white' : 'text-white/90'
              }`}
            />
            <span className="whitespace-nowrap truncate">EXPENSES</span>
          </button>

          <button
            type="button"
            onClick={goCustomFields}
            title="Add your own information fields to IT, GST and Others Work records"
            aria-current={isCustomFields ? 'page' : undefined}
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 min-h-[44px] text-[13px] font-bold tracking-[0.06em] transition-colors duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)] ${
              isCustomFields
                ? 'bg-[var(--nav-active)] text-white shadow-[inset_3px_0_0_var(--teal-disabled)]'
                : 'text-[var(--side-ink)] hover:bg-white/10'
            }`}
          >
            <SlidersHorizontal
              className={`w-[18px] h-[18px] shrink-0 ${
                isCustomFields ? 'text-white' : 'text-white/90'
              }`}
            />
            <span className="whitespace-nowrap truncate">CUSTOM FIELDS</span>
          </button>
        </nav>
      </div>

      <div className="p-4 space-y-2 border-t border-[var(--sline)]">
        <motion.button
          type="button"
          onClick={() => {
            onAddClient();
            onCloseMobile();
          }}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.96 }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] text-[13.5px] font-bold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-[13px] shadow-sm cursor-pointer whitespace-nowrap focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)]"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span className="truncate">{addLabel}</span>
        </motion.button>

        {onOpenDataTransfer && (
          <button
            type="button"
            onClick={() => {
              onOpenDataTransfer();
              onCloseMobile();
            }}
            title={
              mainSection === 'gst'
                ? 'Import or export the GST Filing Master Report workbook'
                : 'Import or export the Filing Master Report workbook'
            }
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)]"
          >
            <Upload className="w-3.5 h-3.5 text-[var(--teal-disabled)] shrink-0" />
            <span className="truncate">Import / Export</span>
          </button>
        )}

        <button
          type="button"
          onClick={onExportCsv}
          title="Download current view in Excel CSV format"
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)]"
        >
          <Download className="w-3.5 h-3.5 text-[var(--teal-disabled)] shrink-0" />
          <span className="truncate">{exportLabel}</span>
        </button>

        {onLogout && (
          <div className="pt-1 space-y-1.5">
            {userEmail && (
              <p
                className="px-1 text-[11.5px] text-[var(--side-mut)] truncate"
                title={userEmail}
              >
                {userEmail}
              </p>
            )}
            {onChangePassword && (
              <button
                type="button"
                onClick={() => {
                  onChangePassword();
                  onCloseMobile();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)]"
              >
                <KeyRound className="w-3.5 h-3.5 text-[var(--teal-disabled)] shrink-0" />
                <span className="truncate">Change password</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onLogout();
                onCloseMobile();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal-disabled)]"
            >
              <LogOut className="w-3.5 h-3.5 text-[var(--teal-disabled)] shrink-0" />
              <span className="truncate">Log out</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:flex h-dvh max-h-dvh shrink-0 relative z-20 py-3.5 pl-3.5 pr-0">
        {sidebarBody}
      </div>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex bg-black/45">
          <div className="relative h-full">
            {sidebarBody}
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close menu"
              className="absolute top-2 right-2 inline-flex min-h-11 min-w-11 items-center justify-center text-white/80 hover:text-white rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <button
            type="button"
            className="flex-1 border-0 bg-transparent p-0 cursor-pointer"
            aria-label="Close menu"
            onClick={onCloseMobile}
          />
        </div>
      )}
    </>
  );
}

export function MobileHeader({
  mainSection,
  activeTab,
  onOpenMenu,
  onAddClient,
  addLabel = 'Add Client',
}: {
  mainSection: MainSection;
  activeTab: SheetTab;
  onOpenMenu: () => void;
  onAddClient: () => void;
  addLabel?: string;
}) {
  const contextLabel =
    activeTab === 'year-summary'
      ? 'Overall'
      : activeTab === 'others-work'
        ? 'Tax Audit / Others'
        : activeTab === 'expenses'
          ? 'Expenses'
          : activeTab === 'custom-fields'
            ? 'Custom Fields'
            : mainSection === 'it'
            ? 'IT Filling'
            : 'GST Filing';

  return (
    <div className="lg:hidden sticky top-0 z-30 bg-[var(--card)] text-[var(--ink)] px-4 py-3 flex items-center justify-between gap-2 border-b border-[var(--line)] shadow-card pt-[max(0.75rem,env(safe-area-inset-top,0px))]">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenMenu}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[var(--frost-100)] text-[var(--ink)] cursor-pointer"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 min-w-0">
          <img
            src="/srsb-logo.jpg"
            alt="SRSB"
            className="w-8 h-8 rounded-lg object-cover shrink-0 border border-[var(--line)]"
          />
          <div className="min-w-0">
            <span className="font-display text-sm font-bold tracking-wider uppercase block text-[var(--ink)]">
              ASSOCIATE
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              {contextLabel}
            </span>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onAddClient}
        className="inline-flex min-h-11 items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white rounded-full cursor-pointer whitespace-nowrap"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span className="max-w-[7.5rem] truncate">{addLabel}</span>
      </button>
    </div>
  );
}
