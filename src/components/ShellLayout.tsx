import { useState, type ReactNode } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  CheckSquare,
  Clapperboard,
  Database,
  FileCode2,
  FolderArchive,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Send,
  Sun,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type { Language, NavTab, ThemeMode } from '../types';
import { t } from '../lib/i18n';
import { APP_BRAND_IMAGE } from '../lib/constants';

interface ShellLayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  language: Language;
  onToggleLanguage: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  userEmail: string;
  pendingApprovalsCount: number;
  onSignOut: () => void;
  children: ReactNode;
}

export function ShellLayout({
  activeTab,
  onSelectTab,
  language,
  onToggleLanguage,
  theme,
  onToggleTheme,
  userEmail,
  pendingApprovalsCount,
  onSignOut,
  children,
}: ShellLayoutProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const copy = t(language);

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard; count?: number }> = [
    { id: 'dashboard', label: copy.nav.dashboard, icon: LayoutDashboard },
    { id: 'core', label: copy.nav.core, icon: Send },
    { id: 'computer', label: copy.nav.computer, icon: Monitor },
    { id: 'avatars', label: copy.nav.avatars, icon: Clapperboard },
    { id: 'tools', label: copy.nav.tools, icon: Wrench },
    { id: 'agents', label: copy.nav.agents, icon: Bot },
    {
      id: 'approvals',
      label: copy.nav.approvals,
      icon: CheckSquare,
      count: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
    },
    { id: 'crm', label: copy.nav.crm, icon: Users },
    { id: 'services', label: copy.nav.services, icon: Briefcase },
    { id: 'knowledge', label: copy.nav.knowledge, icon: FolderArchive },
    { id: 'monitoring', label: copy.nav.monitoring, icon: Activity },
    { id: 'docs', label: copy.nav.docs, icon: FileCode2 },
  ];

  const primaryMobileTabs: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard; count?: number }> = [
    { id: 'dashboard', label: copy.nav.dashboard, icon: LayoutDashboard },
    { id: 'core', label: copy.nav.core, icon: Send },
    {
      id: 'approvals',
      label: copy.nav.approvals,
      icon: CheckSquare,
      count: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
    },
    { id: 'crm', label: copy.nav.crm, icon: Users },
  ];

  const selectAndClose = (tab: NavTab) => {
    onSelectTab(tab);
    setMoreOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:start-0 border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-slate-200 dark:border-slate-800">
          <div className="w-8 h-8 rounded-lg overflow-hidden shrink-0 bg-slate-900">
            <img
              src={APP_BRAND_IMAGE}
              alt="أطلس"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <span className="text-base font-bold tracking-tight whitespace-nowrap truncate">
            {copy.brand}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 min-h-[42px] rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span
                    className={`font-mono-tabular text-xs font-semibold ${
                      active ? 'text-amber-200 dark:text-white' : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono-tabular">
            {userEmail}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleLanguage}
              className="flex-1 min-h-[38px] px-2.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              {language === 'ar' ? 'English' : 'عربي'}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              aria-label={copy.auth.signOutBtn}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:border-red-300 dark:hover:border-red-800 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:ps-64">
        {/* Compact Top Bar (Mobile + Desktop) */}
        <header className="sticky top-0 z-20 h-14 flex items-center justify-between gap-4 px-4 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-md overflow-hidden shrink-0 bg-slate-900 lg:hidden">
              <img
                src={APP_BRAND_IMAGE}
                alt="أطلس"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <span className="text-sm lg:text-base font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
              {navItems.find((i) => i.id === activeTab)?.label || copy.brand}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleLanguage}
              className="lg:hidden min-h-[40px] px-2.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 whitespace-nowrap"
            >
              {language === 'ar' ? 'EN' : 'عربي'}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Theme"
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('core')}
              className="min-h-[40px] px-4 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              {copy.dashboard.newTaskCta}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 lg:px-8 py-6 pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (compact <= 60px for thumb zone) */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-[56px]">
          {primaryMobileTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectAndClose(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-semibold transition-colors ${
                  active
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="truncate max-w-[68px]">{item.label}</span>
                {item.count !== undefined && (
                  <span className="font-mono-tabular absolute top-1 end-2 text-[10px] font-bold text-amber-700 dark:text-amber-400">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-semibold ${
              ['computer', 'avatars', 'tools', 'agents', 'services', 'knowledge', 'monitoring', 'docs'].includes(activeTab)
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span>{copy.nav.more}</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Drawer Sheet */}
      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-sm">
          <div className="w-full rounded-t-2xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-4 pb-safe space-y-3 max-h-[82vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-bold flex items-center gap-2">
                <Database className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                {copy.brand}
              </span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {navItems
                .filter((n) => !primaryMobileTabs.some((p) => p.id === n.id))
                .map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectAndClose(item.id)}
                      className={`w-full flex items-center gap-3 px-4 min-h-[48px] rounded-lg text-sm font-semibold ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-amber-600'
                          : 'text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
            </div>
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular truncate">
                {userEmail}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSignOut();
                }}
                className="min-h-[44px] px-4 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 whitespace-nowrap"
              >
                {copy.auth.signOutBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
