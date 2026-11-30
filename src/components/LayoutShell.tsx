import { ReactNode, useState } from 'react';
import {
  LayoutDashboard,
  PlayCircle,
  PackageCheck,
  Smartphone,
  CreditCard,
  FileCheck2,
  BarChart3,
  Users,
  Boxes,
  Percent,
  CheckSquare,
  FileSpreadsheet,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  Wifi,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import { AppScreen, UserProfile } from '../types/domain';
import { getHarareBusinessDate } from '../lib/timezone';

interface NavItem {
  id: AppScreen;
  label: string;
  icon: typeof LayoutDashboard;
  section: 'DUTY' | 'ADMIN';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'employee-dashboard', label: 'Duty Overview', icon: LayoutDashboard, section: 'DUTY' },
  { id: 'start-duty', label: 'Start Duty Session', icon: PlayCircle, section: 'DUTY' },
  { id: 'daily-stock', label: 'Daily Stock Entry', icon: PackageCheck, section: 'DUTY' },
  { id: 'airtime-sales', label: 'Airtime Sales Entry', icon: Smartphone, section: 'DUTY' },
  { id: 'airtime-reconciliation', label: 'Airtime Card Stock', icon: CreditCard, section: 'DUTY' },
  { id: 'report-preview', label: 'Daily Report Preview', icon: FileCheck2, section: 'DUTY' },
  { id: 'admin-dashboard', label: 'Admin Dashboard', icon: BarChart3, section: 'ADMIN' },
  { id: 'approval-management', label: 'Approvals & Locking', icon: CheckSquare, section: 'ADMIN' },
  { id: 'employee-management', label: 'Employees & Branches', icon: Users, section: 'ADMIN' },
  { id: 'product-management', label: 'Products & Ledger', icon: Boxes, section: 'ADMIN' },
  { id: 'airtime-rates', label: 'Airtime Rates', icon: Percent, section: 'ADMIN' },
  { id: 'reports-exports', label: 'Reports & Exports', icon: FileSpreadsheet, section: 'ADMIN' },
  { id: 'audit-logs', label: 'Audit Logs', icon: History, section: 'ADMIN' },
  { id: 'settings', label: 'System Settings', icon: Settings, section: 'ADMIN' },
];

interface LayoutShellProps {
  user: UserProfile;
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onSignOut: () => void;
  isOnline: boolean;
  hasUnsyncedDraft: boolean;
  onSyncPending?: () => void;
  activeReportLabel?: string;
  children: ReactNode;
}

export function LayoutShell({
  user,
  activeScreen,
  onNavigate,
  onSignOut,
  isOnline,
  hasUnsyncedDraft,
  onSyncPending,
  activeReportLabel,
  children,
}: LayoutShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) =>
    user.role === 'ADMIN' ? true : item.section === 'DUTY'
  );

  const dutyItems = visibleItems.filter((i) => i.section === 'DUTY');
  const adminItems = visibleItems.filter((i) => i.section === 'ADMIN');
  const currentTitle = NAV_ITEMS.find((i) => i.id === activeScreen)?.label || 'Submission Confirmation';

  const renderNav = (closeOnSelect: boolean) => (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-slate-200">
        <div className="font-display text-lg font-bold tracking-tight text-blue-900">DSASMS</div>
        <div className="text-xs text-slate-500 mt-0.5 truncate">
          {user.branchName || 'All Branches'} · {user.role === 'ADMIN' ? 'Administrator' : 'Duty Officer'}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        <div>
          <div className="px-3 mb-2 text-xs font-semibold text-slate-400">Daily Operations</div>
          <div className="space-y-0.5">
            {dutyItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeScreen === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigate(item.id);
                    if (closeOnSelect) setMobileOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm rounded-lg transition-colors text-left whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {adminItems.length > 0 && (
          <div>
            <div className="px-3 mb-2 text-xs font-semibold text-slate-400">Administration</div>
            <div className="space-y-0.5">
              {adminItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeScreen === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      if (closeOnSelect) setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm rounded-lg transition-colors text-left whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 text-blue-800 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      <div className="p-4 border-t border-slate-200 bg-slate-50/70">
        <div className="text-sm font-semibold text-slate-900 truncate">{user.fullName}</div>
        <div className="text-xs text-slate-500 truncate mb-3">{user.email}</div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        {renderNav(false)}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 z-10">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-4 p-2 text-slate-500 hover:text-slate-900"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
            {renderNav(true)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-6 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate">{activeReportLabel || user.branchName || 'DSASMS Workspace'}</span>
                <span aria-hidden="true">/</span>
                <span className="font-mono-tabular whitespace-nowrap">{getHarareBusinessDate()} (Harare)</span>
              </div>
              <h1 className="font-display text-base sm:text-lg font-semibold text-slate-900 truncate">
                {currentTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isOnline ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
                <WifiOff className="h-3.5 w-3.5" />
                <span>Offline · Local Drafts Active</span>
              </span>
            ) : hasUnsyncedDraft ? (
              <button
                type="button"
                onClick={onSyncPending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Sync Local Draft</span>
              </button>
            ) : (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
                <Wifi className="h-3.5 w-3.5" />
                <span>Connected</span>
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
