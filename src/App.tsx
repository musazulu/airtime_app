import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, testFirestoreConnection } from './lib/firebase';
import {
  AirtimeDenomination,
  AirtimeRateHistory,
  AppScreen,
  AuditLog,
  Branch,
  DailyReport,
  DutySession,
  EmployeeInvite,
  Product,
  Shift,
  StockBalance,
  StockMovement,
  SystemSettings,
  UserProfile,
} from './types/domain';
import {
  fetchAllUsersAndInvites,
  fetchAuditLogs,
  fetchEmployeeReports,
  fetchRateHistory,
  fetchReferenceData,
  fetchStockBalances,
  fetchStockMovements,
  resolveOrCreateUserProfile,
  saveDailyReportDraft,
} from './services/firestoreService';
import { listPendingOfflineDrafts, markLocalDraftSynced } from './lib/offlineDrafts';
import { LoginScreen } from './components/LoginScreen';
import { LayoutShell } from './components/LayoutShell';
import { EmployeeWorkspace } from './components/EmployeeWorkspace';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminOperations } from './components/AdminOperations';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [hasUnsyncedDraft, setHasUnsyncedDraft] = useState(false);

  const [activeScreen, setActiveScreen] = useState<AppScreen>('employee-dashboard');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [denominations, setDenominations] = useState<AirtimeDenomination[]>([]);
  const [rateHistory, setRateHistory] = useState<AirtimeRateHistory[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);

  const [reports, setReports] = useState<DailyReport[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [stockBalances, setStockBalances] = useState<StockBalance[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invites, setInvites] = useState<EmployeeInvite[]>([]);

  const [activeReport, setActiveReport] = useState<DailyReport | null>(null);
  const [activeSession, setActiveSession] = useState<DutySession | null>(null);
  const [focusedAdminReportId, setFocusedAdminReportId] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  useEffect(() => {
    testFirestoreConnection();

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const loadWorkspaceData = useCallback(async (profile: UserProfile) => {
    if (profile.status !== 'ACTIVE') return;
    setDataLoading(true);
    setGlobalError(null);
    try {
      const [refData, rpts, movs, rHist] = await Promise.all([
        fetchReferenceData(profile),
        fetchEmployeeReports(profile),
        fetchStockMovements(profile),
        fetchRateHistory(),
      ]);

      setBranches(refData.branches);
      setShifts(refData.shifts);
      setProducts(refData.products);
      setDenominations(refData.denominations);
      setSettings(refData.settings);
      setReports(rpts);
      setMovements(movs);
      setRateHistory(rHist);

      if (profile.role === 'ADMIN') {
        const [usersAndInvites, balances, logs] = await Promise.all([
          fetchAllUsersAndInvites(profile),
          fetchStockBalances(profile),
          fetchAuditLogs(profile),
        ]);
        setUsers(usersAndInvites.users);
        setInvites(usersAndInvites.invites);
        setStockBalances(balances);
        setAuditLogs(logs);
      }

      setHasUnsyncedDraft(listPendingOfflineDrafts().length > 0);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setDataLoading(false);
    }
  }, []);

  const refreshProfileAndData = useCallback(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      setCurrentUser(null);
      setAuthReady(true);
      return;
    }
    setAuthError(null);
    try {
      const profile = await resolveOrCreateUserProfile(fbUser);
      setCurrentUser(profile);
      if (profile.status === 'ACTIVE') {
        setActiveScreen((prev) => {
          if (prev === 'login') {
            return profile.role === 'ADMIN' ? 'admin-dashboard' : 'employee-dashboard';
          }
          return prev;
        });
        await loadWorkspaceData(profile);
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to verify user profile.');
    } finally {
      setAuthReady(true);
    }
  }, [loadWorkspaceData]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setCurrentUser(null);
        setActiveReport(null);
        setActiveSession(null);
        setAuthReady(true);
        return;
      }
      setAuthReady(false);
      setAuthError(null);
      try {
        const profile = await resolveOrCreateUserProfile(fbUser);
        setCurrentUser(profile);
        if (profile.status === 'ACTIVE') {
          setActiveScreen(profile.role === 'ADMIN' ? 'admin-dashboard' : 'employee-dashboard');
          await loadWorkspaceData(profile);
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Authentication initialization error.');
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [loadWorkspaceData]);

  const handleSyncPendingDrafts = async () => {
    if (!currentUser || !isOnline) return;
    const pending = listPendingOfflineDrafts();
    for (const draft of pending) {
      const report = reports.find((r) => r.id === draft.reportId);
      const branch = branches.find((b) => b.id === draft.branchId);
      if (report && branch && !report.locked && report.status !== 'SUBMITTED') {
        try {
          await saveDailyReportDraft({
            report,
            stockLines: draft.stockLines,
            airtimeLines: draft.airtimeLines,
            discrepancyExplanation: draft.discrepancyExplanation,
            user: currentUser,
            denominations,
            branch,
          });
          markLocalDraftSynced(draft.reportId);
        } catch {
          // Leave pending if failed
        }
      }
    }
    setHasUnsyncedDraft(listPendingOfflineDrafts().length > 0);
    await loadWorkspaceData(currentUser);
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setCurrentUser(null);
    setActiveReport(null);
    setActiveSession(null);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm text-slate-600">
          Verifying authentication & Firestore session...
        </div>
      </div>
    );
  }

  if (!currentUser || currentUser.status !== 'ACTIVE') {
    return (
      <LoginScreen
        currentUser={currentUser}
        authLoading={!authReady}
        authError={authError}
        onRetryProfile={refreshProfileAndData}
      />
    );
  }

  const isEmployeeScreen =
    activeScreen === 'employee-dashboard' ||
    activeScreen === 'start-duty' ||
    activeScreen === 'daily-stock' ||
    activeScreen === 'airtime-sales' ||
    activeScreen === 'airtime-reconciliation' ||
    activeScreen === 'report-preview' ||
    activeScreen === 'submission-confirmation';

  // Enforce RBAC in UI navigation as well as Firestore rules
  const effectiveScreen: AppScreen =
    currentUser.role !== 'ADMIN' && !isEmployeeScreen ? 'employee-dashboard' : activeScreen;

  return (
    <LayoutShell
      user={currentUser}
      activeScreen={effectiveScreen}
      onNavigate={setActiveScreen}
      onSignOut={handleSignOut}
      isOnline={isOnline}
      hasUnsyncedDraft={hasUnsyncedDraft}
      onSyncPending={handleSyncPendingDrafts}
      activeReportLabel={
        activeReport
          ? `${activeReport.branchName} · ${activeReport.businessDate}`
          : settings?.companyName || 'DSASMS Operations'
      }
    >
      {globalError && (
        <div className="mb-4 p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {globalError}
        </div>
      )}

      {dataLoading && branches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading branch products, rates, and reconciliation ledger...
        </div>
      ) : isEmployeeScreen ? (
        <EmployeeWorkspace
          screen={effectiveScreen}
          user={currentUser}
          branches={branches}
          shifts={shifts}
          products={products}
          denominations={denominations}
          reports={reports}
          activeReport={activeReport}
          activeSession={activeSession}
          isOnline={isOnline}
          onNavigate={setActiveScreen}
          onActiveReportChange={(r, s) => {
            setActiveReport(r);
            setActiveSession(s);
          }}
          onRefreshReports={() => loadWorkspaceData(currentUser)}
          onUnsyncedChange={setHasUnsyncedDraft}
        />
      ) : effectiveScreen === 'admin-dashboard' ? (
        <AdminDashboard
          reports={reports}
          movements={movements}
          branches={branches}
          shifts={shifts}
          products={products}
          denominations={denominations}
          users={users}
          onInspectReport={(report) => {
            setFocusedAdminReportId(report.id);
            setActiveScreen('approval-management');
          }}
        />
      ) : (
        <AdminOperations
          screen={effectiveScreen}
          admin={currentUser}
          branches={branches}
          shifts={shifts}
          products={products}
          denominations={denominations}
          rateHistory={rateHistory}
          reports={reports}
          movements={movements}
          stockBalances={stockBalances}
          auditLogs={auditLogs}
          users={users}
          invites={invites}
          settings={settings}
          focusedReportId={focusedAdminReportId}
          onRefreshAll={() => loadWorkspaceData(currentUser)}
        />
      )}
    </LayoutShell>
  );
}
