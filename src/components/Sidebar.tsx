import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Briefcase,
  ChevronDown,
  Download,
  LayoutDashboard,
  LogOut,
  Menu,
  Phone,
  Plus,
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
  | 'others-work';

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
}: SidebarProps) {
  const isDashboard = activeTab === 'year-summary';
  const isOthersWork = activeTab === 'others-work';
  const [openSection, setOpenSection] = useState<MainSection | null>(
    isDashboard || isOthersWork ? null : mainSection
  );

  useEffect(() => {
    if (activeTab === 'year-summary' || activeTab === 'others-work') return;
    setOpenSection(mainSection);
  }, [mainSection, activeTab]);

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
      item.section === mainSection &&
      activeTab === item.id;

    return (
      <button
        key={`${item.section}-${item.id}`}
        type="button"
        onClick={() => goSectionTab(item.section, item.id)}
        className={`w-full flex items-center gap-3 px-4 py-2.5 min-h-[40px] text-xs font-semibold tracking-wide transition-all duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)] ${
          isActive
            ? 'bg-[var(--acc)] text-white shadow-card'
            : 'text-[var(--side-mut)] hover:bg-[var(--side-act)] hover:text-[var(--side-ink)] hover:translate-x-1'
        }`}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${
            isActive ? 'text-white' : 'text-[var(--side-mut)]'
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
    const sectionActive = !isDashboard && !isOthersWork && mainSection === section;

    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => toggleSection(section)}
          aria-expanded={isOpen}
          className={`w-full flex items-center justify-between gap-2 px-4 py-2.5 min-h-[40px] text-xs font-bold tracking-[0.12em] uppercase rounded-[14px] cursor-pointer transition-all duration-200 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)] ${
            isOpen || sectionActive
              ? 'bg-[var(--side-act)] text-[var(--side-ink)]'
              : 'text-[var(--side-mut)] hover:bg-[var(--side-act)] hover:text-[var(--side-ink)]'
          }`}
        >
          <span>{label}</span>
          <ChevronDown
            className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isOpen && (
          <div className="space-y-1 pl-1 animate-in">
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
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 min-h-[44px] text-[13px] font-extrabold tracking-[0.1em] transition-all duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)] ${
              isDashboard
                ? 'bg-[var(--acc)] text-white shadow-card'
                : 'text-[var(--side-mut)] hover:bg-[var(--side-act)] hover:text-[var(--side-ink)] hover:translate-x-1'
            }`}
          >
            <LayoutDashboard
              className={`w-[18px] h-[18px] shrink-0 ${
                isDashboard ? 'text-white' : 'text-[var(--side-mut)]'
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
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 min-h-[44px] text-[13px] font-extrabold tracking-[0.1em] transition-all duration-200 cursor-pointer rounded-[14px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)] ${
              isOthersWork
                ? 'bg-[var(--acc)] text-white shadow-card'
                : 'text-[var(--side-mut)] hover:bg-[var(--side-act)] hover:text-[var(--side-ink)] hover:translate-x-1'
            }`}
          >
            <Briefcase
              className={`w-[18px] h-[18px] shrink-0 ${
                isOthersWork ? 'text-white' : 'text-[var(--side-mut)]'
              }`}
            />
            <span className="whitespace-nowrap truncate">TAX AUDIT / OTHERS</span>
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
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] text-[13.5px] font-extrabold text-[var(--ink)] bg-[var(--gold)] hover:brightness-95 rounded-[13px] shadow-sm cursor-pointer whitespace-nowrap focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)]"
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
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)]"
          >
            <Upload className="w-3.5 h-3.5 text-[var(--acc)] shrink-0" />
            <span className="truncate">Import / Export</span>
          </button>
        )}

        <button
          type="button"
          onClick={onExportCsv}
          title="Download current view in Excel CSV format"
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)]"
        >
          <Download className="w-3.5 h-3.5 text-[var(--acc)] shrink-0" />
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
            <button
              type="button"
              onClick={() => {
                onLogout();
                onCloseMobile();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] text-[13.5px] font-bold text-[var(--side-ink)] bg-[var(--side-act)] hover:brightness-95 rounded-[13px] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue-500)]"
            >
              <LogOut className="w-3.5 h-3.5 text-[var(--acc)] shrink-0" />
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
        className="inline-flex min-h-11 items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[var(--gold)] hover:brightness-95 text-[var(--ink)] rounded-full cursor-pointer whitespace-nowrap"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span className="max-w-[7.5rem] truncate">{addLabel}</span>
      </button>
    </div>
  );
}
