import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  PlayCircle,
  Plus,
  Save,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  AirtimeDenomination,
  AirtimeSale,
  AppScreen,
  Branch,
  CalculatedAirtimeLine,
  CalculatedStockLine,
  DailyReport,
  DutySession,
  Product,
  Shift,
  UserProfile,
} from '../types/domain';
import {
  calculateAirtimeLine,
  calculateStockLine,
  formatMoney,
  formatQty,
  parseNonNegativeIntInput,
  summarizeReconciliation,
  validateDailyReportForSubmission,
} from '../lib/calculations';
import { formatHarareDateTime, getHarareBusinessDate } from '../lib/timezone';
import {
  exportDailyReportToCSV,
  exportDailyReportToExcel,
  exportDailyReportToPDF,
} from '../lib/exports';
import {
  fetchAirtimeSalesForReport,
  generateIdempotencyKey,
  recordAirtimeSaleEntry,
  saveDailyReportDraft,
  startOrResumeDutySession,
  submitDailyReport,
} from '../services/firestoreService';
import {
  loadLocalDraft,
  markLocalDraftSynced,
  saveLocalDraft,
} from '../lib/offlineDrafts';
import { ReportStatusLabel, VarianceStatusLabel } from './StatusIndicator';

interface EmployeeWorkspaceProps {
  screen: AppScreen;
  user: UserProfile;
  branches: Branch[];
  shifts: Shift[];
  products: Product[];
  denominations: AirtimeDenomination[];
  reports: DailyReport[];
  activeReport: DailyReport | null;
  activeSession: DutySession | null;
  isOnline: boolean;
  onNavigate: (screen: AppScreen) => void;
  onActiveReportChange: (report: DailyReport | null, session: DutySession | null) => void;
  onRefreshReports: () => Promise<void>;
  onUnsyncedChange: (hasUnsynced: boolean) => void;
}

export function EmployeeWorkspace({
  screen,
  user,
  branches,
  shifts,
  products,
  denominations,
  reports,
  activeReport,
  activeSession,
  isOnline,
  onNavigate,
  onActiveReportChange,
  onRefreshReports,
  onUnsyncedChange,
}: EmployeeWorkspaceProps) {
  const todayHarare = getHarareBusinessDate();
  const [selectedBranchId, setSelectedBranchId] = useState(user.branchId || branches[0]?.id || '');
  const [selectedShiftId, setSelectedShiftId] = useState(user.defaultShiftId || shifts[0]?.id || '');
  const [selectedDate, setSelectedDate] = useState(todayHarare);

  const [stockLines, setStockLines] = useState<CalculatedStockLine[]>(activeReport?.stockLines || []);
  const [airtimeLines, setAirtimeLines] = useState<CalculatedAirtimeLine[]>(activeReport?.airtimeLines || []);
  const [discrepancyExplanation, setDiscrepancyExplanation] = useState(activeReport?.discrepancyExplanation || '');

  // Raw string buffers for crisp numeric entry (prevents blank "" turning into 0!)
  const [actualStockInputs, setActualStockInputs] = useState<Record<string, string>>({});
  const [airtimePhysicalInputs, setAirtimePhysicalInputs] = useState<Record<string, string>>({});

  // Individual Airtime Sales Ledger state
  const [saleEntries, setSaleEntries] = useState<AirtimeSale[]>([]);
  const [batchDenomId, setBatchDenomId] = useState(denominations[0]?.id || '');
  const [batchCardsQty, setBatchCardsQty] = useState('');
  const [batchReference, setBatchReference] = useState('');
  const [correctionSale, setCorrectionSale] = useState<AirtimeSale | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');

  const [pendingPriorWarning, setPendingPriorWarning] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === (activeReport?.branchId || selectedBranchId)) || branches[0],
    [branches, activeReport, selectedBranchId]
  );

  // Sync local editor state when activeReport changes
  useEffect(() => {
    if (!activeReport) {
      setStockLines([]);
      setAirtimeLines([]);
      setDiscrepancyExplanation('');
      setActualStockInputs({});
      setAirtimePhysicalInputs({});
      return;
    }

    const localDraft = loadLocalDraft(activeReport.id);
    const useLocal = localDraft && localDraft.pendingSync && !activeReport.locked && activeReport.status !== 'SUBMITTED';

    const sourceStock = useLocal ? localDraft.stockLines : activeReport.stockLines;
    const sourceAirtime = useLocal ? localDraft.airtimeLines : activeReport.airtimeLines;

    setStockLines(sourceStock);
    setAirtimeLines(sourceAirtime);
    setDiscrepancyExplanation(useLocal ? localDraft.discrepancyExplanation : activeReport.discrepancyExplanation || '');

    const sInputs: Record<string, string> = {};
    for (const s of sourceStock) {
      sInputs[s.productId] = s.isCounted && s.actualStock !== null ? String(s.actualStock) : '';
    }
    setActualStockInputs(sInputs);

    const aInputs: Record<string, string> = {};
    for (const a of sourceAirtime) {
      aInputs[a.denominationId] = a.isCounted && a.physicalClosingCards !== null ? String(a.physicalClosingCards) : '';
    }
    setAirtimePhysicalInputs(aInputs);
    onUnsyncedChange(Boolean(useLocal));

    if (useLocal) {
      setBannerMessage({
        type: 'warning',
        text: `Restored unsynced local draft saved at ${formatHarareDateTime(localDraft.lastLocalSavedAt)}. Save to server when ready.`,
      });
    }
  }, [activeReport, onUnsyncedChange]);

  useEffect(() => {
    if (activeReport) {
      fetchAirtimeSalesForReport(activeReport.id, user)
        .then(setSaleEntries)
        .catch(() => setSaleEntries([]));
    } else {
      setSaleEntries([]);
    }
  }, [activeReport, user]);

  useEffect(() => {
    if (!batchDenomId && denominations.length > 0) {
      setBatchDenomId(denominations[0].id);
    }
  }, [denominations, batchDenomId]);

  const isReadOnly = Boolean(
    !activeReport ||
      activeReport.locked ||
      activeReport.status === 'APPROVED' ||
      activeReport.status === 'SUBMITTED'
  );

  const summary = useMemo(
    () => summarizeReconciliation(stockLines, airtimeLines),
    [stockLines, airtimeLines]
  );

  const validation = useMemo(
    () => validateDailyReportForSubmission(stockLines, airtimeLines, discrepancyExplanation),
    [stockLines, airtimeLines, discrepancyExplanation]
  );

  const persistLocalSnapshot = (
    nextStock: CalculatedStockLine[],
    nextAirtime: CalculatedAirtimeLine[],
    nextNote: string,
    pendingSync = true
  ) => {
    if (!activeReport || isReadOnly) return;
    saveLocalDraft({
      reportId: activeReport.id,
      branchId: activeReport.branchId,
      businessDate: activeReport.businessDate,
      shiftId: activeReport.shiftId,
      stockLines: nextStock,
      airtimeLines: nextAirtime,
      discrepancyExplanation: nextNote,
      pendingSync,
      lastLocalSavedAt: new Date().toISOString(),
    });
    onUnsyncedChange(pendingSync);
  };

  const handleStartOrResumeDuty = async () => {
    const branch = branches.find((b) => b.id === (user.role === 'ADMIN' ? selectedBranchId : user.branchId));
    const shift = shifts.find((s) => s.id === selectedShiftId);
    if (!branch) {
      setBannerMessage({ type: 'error', text: 'You do not have an active branch assigned.' });
      return;
    }
    if (!shift) {
      setBannerMessage({ type: 'error', text: 'Please select a valid shift.' });
      return;
    }

    setBusyAction('start-duty');
    setBannerMessage(null);
    try {
      const result = await startOrResumeDutySession({
        user,
        branch,
        shift,
        businessDate: selectedDate,
        products,
        denominations,
      });
      setPendingPriorWarning(result.pendingPriorWarning);
      onActiveReportChange(result.report, result.session);
      await onRefreshReports();
      setBannerMessage({
        type: result.isNewReport ? 'success' : 'warning',
        text: result.isNewReport
          ? `Duty session ${result.session.sessionCode} started. Opening balances loaded.`
          : `Resumed existing report (${result.report.status}) for ${branch.name} · ${selectedDate} · ${shift.name}.`,
      });
      onNavigate('daily-stock');
    } catch (err) {
      setBannerMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to start duty session.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenExistingReport = (report: DailyReport) => {
    onActiveReportChange(report, null);
    setBannerMessage(null);
    onNavigate(report.status === 'SUBMITTED' || report.status === 'APPROVED' ? 'report-preview' : 'daily-stock');
  };

  const updateStockField = (
    productId: string,
    field: 'stockReceived' | 'totalSales' | 'actualStock' | 'exceptionAuthorized',
    rawOrBool: string | boolean
  ) => {
    if (isReadOnly) return;

    if (field === 'actualStock' && typeof rawOrBool === 'string') {
      setActualStockInputs((prev) => ({ ...prev, [productId]: rawOrBool }));
    }

    const next = stockLines.map((line) => {
      if (line.productId !== productId) return line;
      if (field === 'exceptionAuthorized' && typeof rawOrBool === 'boolean') {
        return calculateStockLine({ ...line, exceptionAuthorized: rawOrBool }, activeBranch?.allowNegativeStockException);
      }
      if (typeof rawOrBool !== 'string') return line;
      const parsed = parseNonNegativeIntInput(rawOrBool);

      if (field === 'actualStock') {
        if (parsed.empty) {
          return calculateStockLine({ ...line, actualStock: null, isCounted: false }, activeBranch?.allowNegativeStockException);
        }
        if (!parsed.valid || parsed.value === null) return line;
        return calculateStockLine({ ...line, actualStock: parsed.value, isCounted: true }, activeBranch?.allowNegativeStockException);
      }

      const val = parsed.empty ? 0 : parsed.valid && parsed.value !== null ? parsed.value : line[field];
      return calculateStockLine({ ...line, [field]: val }, activeBranch?.allowNegativeStockException);
    });

    setStockLines(next);
    persistLocalSnapshot(next, airtimeLines, discrepancyExplanation, true);
  };

  const updateAirtimeField = (
    denomId: string,
    field: 'cardsReceived' | 'cardsSold' | 'physicalClosingCards',
    raw: string
  ) => {
    if (isReadOnly) return;

    if (field === 'physicalClosingCards') {
      setAirtimePhysicalInputs((prev) => ({ ...prev, [denomId]: raw }));
    }

    const next = airtimeLines.map((line) => {
      if (line.denominationId !== denomId) return line;
      const parsed = parseNonNegativeIntInput(raw);

      if (field === 'physicalClosingCards') {
        if (parsed.empty) {
          return calculateAirtimeLine({ ...line, physicalClosingCards: null, isCounted: false });
        }
        if (!parsed.valid || parsed.value === null) return line;
        return calculateAirtimeLine({ ...line, physicalClosingCards: parsed.value, isCounted: true });
      }

      const val = parsed.empty ? 0 : parsed.valid && parsed.value !== null ? parsed.value : line[field];
      return calculateAirtimeLine({ ...line, [field]: val });
    });

    setAirtimeLines(next);
    persistLocalSnapshot(stockLines, next, discrepancyExplanation, true);
  };

  const handleSaveDraftToServer = async () => {
    if (!activeReport || !activeBranch || isReadOnly) return;
    if (!isOnline) {
      persistLocalSnapshot(stockLines, airtimeLines, discrepancyExplanation, true);
      setBannerMessage({
        type: 'warning',
        text: 'Offline: draft saved locally on your device. It has NOT been synced or submitted to the server yet.',
      });
      return;
    }

    setBusyAction('save-draft');
    setBannerMessage(null);
    try {
      const updated = await saveDailyReportDraft({
        report: activeReport,
        stockLines,
        airtimeLines,
        discrepancyExplanation,
        user,
        denominations,
        branch: activeBranch,
      });
      markLocalDraftSynced(activeReport.id);
      onUnsyncedChange(false);
      onActiveReportChange(updated, activeSession);
      await onRefreshReports();
      setBannerMessage({ type: 'success', text: 'Draft saved and validated on Firestore.' });
    } catch (err) {
      setBannerMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save draft.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogAirtimeSaleEntry = async () => {
    if (!activeReport || isReadOnly) return;
    if (!isOnline) {
      setBannerMessage({ type: 'error', text: 'Cannot post individual sale transactions while offline.' });
      return;
    }
    const parsed = parseNonNegativeIntInput(batchCardsQty);
    if (!parsed.valid || parsed.empty || parsed.value === null || parsed.value <= 0) {
      setBannerMessage({ type: 'error', text: 'Enter a positive whole number of cards sold.' });
      return;
    }
    if (correctionSale && correctionReason.trim().length < 3) {
      setBannerMessage({ type: 'error', text: 'A correction reason is required.' });
      return;
    }

    const denomId = correctionSale ? correctionSale.denominationId : batchDenomId;
    setBusyAction('log-sale');
    setBannerMessage(null);
    try {
      const key = generateIdempotencyKey('atsale');
      const created = await recordAirtimeSaleEntry({
        report: activeReport,
        denominationId: denomId,
        cardsSold: parsed.value,
        reference: batchReference,
        idempotencyKey: key,
        user,
        correctionOfSaleId: correctionSale?.id,
        correctionReason: correctionSale ? correctionReason : undefined,
      });

      setSaleEntries((prev) => [created, ...prev]);

      // Synchronize the denomination's sold total directly with the Airtime Reconciliation line
      const deltaQty = correctionSale ? parsed.value - correctionSale.cardsSold : parsed.value;
      const nextAirtime = airtimeLines.map((line) => {
        if (line.denominationId !== denomId) return line;
        const nextSold = Math.max(0, line.cardsSold + deltaQty);
        return calculateAirtimeLine({ ...line, cardsSold: nextSold });
      });
      setAirtimeLines(nextAirtime);
      persistLocalSnapshot(stockLines, nextAirtime, discrepancyExplanation, true);

      setBatchCardsQty('');
      setBatchReference('');
      setCorrectionSale(null);
      setCorrectionReason('');
      setBannerMessage({
        type: 'success',
        text: `Recorded ${created.transactionId} (${created.cardsSold} x ${created.denominationLabel} @ ${created.appliedRate.toFixed(2)} ${created.currency}).`,
      });
    } catch (err) {
      setBannerMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to log airtime sale.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitFinalReport = async () => {
    if (!activeReport || !activeBranch || isReadOnly) return;
    if (!isOnline) {
      setBannerMessage({
        type: 'error',
        text: 'Final submission requires an active internet connection and server confirmation. Your draft remains safely stored locally.',
      });
      return;
    }
    if (!validation.valid) {
      setBannerMessage({ type: 'error', text: validation.errors[0] });
      return;
    }

    setBusyAction('submit-report');
    setBannerMessage(null);
    try {
      const idempotencyKey = generateIdempotencyKey('submit');
      const submitted = await submitDailyReport({
        report: activeReport,
        stockLines,
        airtimeLines,
        discrepancyExplanation,
        user,
        denominations,
        branch: activeBranch,
        idempotencyKey,
      });
      markLocalDraftSynced(activeReport.id);
      onUnsyncedChange(false);
      onActiveReportChange(submitted, activeSession);
      await onRefreshReports();
      onNavigate('submission-confirmation');
    } catch (err) {
      setBannerMessage({ type: 'error', text: err instanceof Error ? err.message : 'Submission rejected by server.' });
    } finally {
      setBusyAction(null);
    }
  };

  const renderBanner = () => (
    <>
      {pendingPriorWarning && (
        <div className="mb-4 p-4 bg-amber-50 border border-amber-300 rounded-xl flex items-start gap-3 text-sm text-amber-900">
          <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Unapproved Prior Report Detected</div>
            <div className="text-xs mt-0.5">{pendingPriorWarning}</div>
          </div>
        </div>
      )}
      {activeReport?.status === 'REJECTED' && activeReport.rejectionReason && (
        <div className="mb-4 p-4 bg-red-50 border border-red-300 rounded-xl flex items-start gap-3 text-sm text-red-900">
          <ShieldAlert className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Report Rejected by {activeReport.rejectedByName || 'Administrator'}</div>
            <div className="text-xs mt-0.5">Reason: {activeReport.rejectionReason} — Correct the entries below and resubmit.</div>
          </div>
        </div>
      )}
      {bannerMessage && (
        <div
          className={`mb-4 p-3.5 rounded-xl border text-sm flex items-start gap-2.5 ${
            bannerMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : bannerMessage.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {bannerMessage.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{bannerMessage.text}</span>
        </div>
      )}
    </>
  );

  // =========================================================================
  // SCREEN 2: EMPLOYEE DASHBOARD
  // =========================================================================
  if (screen === 'employee-dashboard') {
    const branchName = branches.find((b) => b.id === user.branchId)?.name || user.branchName || 'Unassigned';
    const shiftName = shifts.find((s) => s.id === user.defaultShiftId)?.name || 'Select on Duty Start';
    const pendingCount = reports.filter((r) => r.status === 'SUBMITTED').length;

    return (
      <div className="space-y-6">
        {renderBanner()}

        {/* Duty Context Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              {todayHarare} · {branchName} · {shiftName}
            </div>
            <h2 className="font-display text-xl font-semibold text-slate-900 mt-1">
              {user.fullName}
            </h2>
            <div className="text-xs text-slate-500 mt-1">
              {activeReport ? (
                <span className="inline-flex items-center gap-2">
                  <span>Active Report: {activeReport.businessDate} ({activeReport.shiftName})</span>
                  <span>·</span>
                  <ReportStatusLabel status={activeReport.status} locked={activeReport.locked} />
                </span>
              ) : (
                'No duty session loaded in workspace yet.'
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('start-duty')}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <PlayCircle className="h-4 w-4" />
              <span>{activeReport ? 'Switch / Start Duty' : 'Start Duty Session'}</span>
            </button>
            {activeReport && (
              <button
                type="button"
                onClick={() => onNavigate('daily-stock')}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>Open Active Sheet</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* KPI Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Total Stock Products</div>
            <div className="font-mono-tabular text-2xl font-bold text-slate-900 mt-1">
              {activeReport ? summary.totalStockProducts : products.filter((p) => p.active).length}
            </div>
            <div className="text-xs text-emerald-700 mt-1 font-medium">
              {activeReport ? `${summary.stockBalancedCount} Balanced` : 'Active SKUs'}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Stock Discrepancies</div>
            <div className="font-mono-tabular text-2xl font-bold text-slate-900 mt-1">
              <span className="text-red-700">{summary.stockShortageCount}</span>
              <span className="text-slate-300 mx-1.5">/</span>
              <span className="text-amber-700">{summary.stockExcessCount}</span>
            </div>
            <div className="text-xs text-slate-500 mt-1">Shortages / Excesses</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Airtime Cards Sold</div>
            <div className="font-mono-tabular text-2xl font-bold text-slate-900 mt-1">
              {summary.airtimeCardsSoldTotal.toLocaleString()}
            </div>
            <div className="text-xs text-blue-700 mt-1 font-mono-tabular font-medium">
              {formatMoney(summary.airtimeSalesTotalsByCurrency.ZiG ?? 0, 'ZiG')}
              {(summary.airtimeSalesTotalsByCurrency.USD ?? 0) > 0 && ` · ${formatMoney(summary.airtimeSalesTotalsByCurrency.USD ?? 0, 'USD')}`}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Pending Approvals</div>
            <div className="font-mono-tabular text-2xl font-bold text-slate-900 mt-1">{pendingCount}</div>
            <div className="text-xs text-slate-500 mt-1">
              {activeReport ? `Current: ${activeReport.status}` : 'Your submissions'}
            </div>
          </div>
        </div>

        {/* Previous Submissions */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-900">Your Previous Submissions & Drafts</h3>
            <span className="text-xs text-slate-500 font-mono-tabular">{reports.length} records</span>
          </div>
          {reports.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No daily reconciliation reports found yet. Click <strong>Start Duty Session</strong> to begin today&apos;s reconciliation.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Branch</th>
                    <th className="py-3 px-4 font-semibold">Shift</th>
                    <th className="py-3 px-4 font-semibold text-right">Stock Balanced</th>
                    <th className="py-3 px-4 font-semibold text-right">Airtime Cards</th>
                    <th className="py-3 px-4 font-semibold text-right">ZiG Total</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reports.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono-tabular text-slate-900">{r.businessDate}</td>
                      <td className="py-3 px-4 text-slate-700">{r.branchName}</td>
                      <td className="py-3 px-4 text-slate-600">{r.shiftName}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">
                        {r.stockBalancedCount}/{r.totalStockProducts}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{r.airtimeCardsSoldTotal.toLocaleString()}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-medium text-slate-900">
                        {formatMoney(r.airtimeSalesTotalsByCurrency.ZiG ?? 0, 'ZiG')}
                      </td>
                      <td className="py-3 px-4">
                        <ReportStatusLabel status={r.status} locked={r.locked} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenExistingReport(r)}
                          className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                        >
                          {r.locked || r.status === 'SUBMITTED' ? 'View' : 'Resume'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 3: START DUTY SESSION
  // =========================================================================
  if (screen === 'start-duty') {
    const assignedBranch = branches.find((b) => b.id === user.branchId);
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        {renderBanner()}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">Start or Resume Duty Session</h2>
            <p className="text-sm text-slate-500 mt-1">
              Your authenticated name ({user.fullName}) is automatically bound to all stock and airtime entries. Opening stock is loaded strictly from the latest approved closing balance.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Employee on Duty</label>
              <input
                type="text"
                readOnly
                value={user.fullName}
                className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Business Date (Africa/Harare)</label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Branch / Shop</label>
              {user.role === 'ADMIN' ? (
                <select
                  value={selectedBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  readOnly
                  value={assignedBranch ? `${assignedBranch.name} (${assignedBranch.code})` : 'No branch assigned'}
                  className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Shift</label>
              <select
                value={selectedShiftId}
                onChange={(e) => setSelectedShiftId(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.startTime}–{s.endTime})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => onNavigate('employee-dashboard')}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={busyAction === 'start-duty'}
              onClick={handleStartOrResumeDuty}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
            >
              <PlayCircle className="h-4 w-4" />
              <span>{busyAction === 'start-duty' ? 'Initializing Session...' : 'Start Duty'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Guard: If no active report is loaded on screens 4–8
  if (!activeReport) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto">
        <h2 className="font-display text-lg font-semibold text-slate-900">No Active Duty Session</h2>
        <p className="text-sm text-slate-600 mt-2 mb-5">
          Start or resume a duty session to load your branch&apos;s opening stock balances and record daily reconciliations.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('start-duty')}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg cursor-pointer"
        >
          <PlayCircle className="h-4 w-4" />
          <span>Start Duty Session</span>
        </button>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 4: DAILY STOCK ENTRY
  // =========================================================================
  if (screen === 'daily-stock') {
    return (
      <div className="space-y-5">
        {renderBanner()}

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              {activeReport.businessDate} · {activeReport.branchName} · {activeReport.shiftName} · Officer: {activeReport.leadEmployeeName}
            </div>
            <div className="mt-1 flex items-center gap-3">
              <h2 className="font-display text-base font-semibold text-slate-900">Daily Stock Reconciliation Sheet</h2>
              <ReportStatusLabel status={activeReport.status} locked={activeReport.locked} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isReadOnly && (
              <button
                type="button"
                disabled={busyAction === 'save-draft'}
                onClick={handleSaveDraftToServer}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{busyAction === 'save-draft' ? 'Saving...' : 'Save Draft'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('airtime-sales')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg cursor-pointer"
            >
              <span>Next: Airtime Sales</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {isReadOnly && (
          <div className="p-3.5 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-700 flex items-center gap-2">
            <Lock className="h-4 w-4 text-slate-500" />
            <span>This report is {activeReport.status} and read-only. Employees cannot modify submitted or approved records.</span>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-semibold">Product</th>
                  <th className="py-3 px-3 font-semibold text-right">Opening Stock</th>
                  <th className="py-3 px-3 font-semibold text-right">Stock Received</th>
                  <th className="py-3 px-3 font-semibold text-right">Total Available</th>
                  <th className="py-3 px-3 font-semibold text-right">Total Sales</th>
                  <th className="py-3 px-3 font-semibold text-right">Expected Closing</th>
                  <th className="py-3 px-3 font-semibold text-right">Actual Physical</th>
                  <th className="py-3 px-3 font-semibold text-right">Variance</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockLines.map((line) => (
                  <tr key={line.productId} className={line.validationError ? 'bg-red-50/40' : 'hover:bg-slate-50/60'}>
                    <td className="py-3.5 px-4">
                      <div className="font-mono-tabular font-semibold text-slate-900">{line.productCode}</div>
                      <div className="text-xs text-slate-500">{line.productName}</div>
                      {line.validationError && (
                        <div className="text-xs text-red-700 font-medium mt-1">{line.validationError}</div>
                      )}
                      {activeBranch?.allowNegativeStockException && line.totalSales > line.totalAvailable && !isReadOnly && (
                        <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-amber-800">
                          <input
                            type="checkbox"
                            checked={Boolean(line.exceptionAuthorized)}
                            onChange={(e) => updateStockField(line.productId, 'exceptionAuthorized', e.target.checked)}
                          />
                          <span>Authorize negative stock exception</span>
                        </label>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular text-slate-700">
                      <div>{line.openingStock.toLocaleString()}</div>
                      <div className="text-[11px] text-slate-400">
                        {line.openingSource === 'CARRY_FORWARD'
                          ? 'Carry-forward'
                          : line.openingSource === 'INITIAL_ADMIN'
                          ? 'Admin opening'
                          : 'No prior approved'}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        disabled={isReadOnly}
                        value={line.stockReceived}
                        onChange={(e) => updateStockField(line.productId, 'stockReceived', e.target.value)}
                        className="w-28 sm:w-32 px-3 py-2 text-base font-mono-tabular text-right bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                      {line.totalAvailable.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        disabled={isReadOnly}
                        value={line.totalSales}
                        onChange={(e) => updateStockField(line.productId, 'totalSales', e.target.value)}
                        className="w-28 sm:w-32 px-3 py-2 text-base font-mono-tabular text-right bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular font-semibold text-blue-800">
                      {line.expectedClosing.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        disabled={isReadOnly}
                        placeholder="Not counted"
                        value={actualStockInputs[line.productId] ?? ''}
                        onChange={(e) => updateStockField(line.productId, 'actualStock', e.target.value)}
                        className={`w-32 sm:w-36 px-3 py-2 text-base font-mono-tabular text-right bg-white border rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                          !line.isCounted ? 'border-amber-300 bg-amber-50/30' : 'border-slate-300'
                        }`}
                      />
                    </td>
                    <td
                      className={`py-3.5 px-3 text-right font-mono-tabular font-bold ${
                        line.varianceStatus === 'SHORTAGE'
                          ? 'text-red-700'
                          : line.varianceStatus === 'EXCESS'
                          ? 'text-amber-700'
                          : line.varianceStatus === 'BALANCED'
                          ? 'text-emerald-700'
                          : 'text-slate-400'
                      }`}
                    >
                      {line.isCounted && line.variance !== null
                        ? `${line.variance > 0 ? '+' : ''}${line.variance.toLocaleString()}`
                        : '—'}
                    </td>
                    <td className="py-3.5 px-4">
                      <VarianceStatusLabel status={line.varianceStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 5: AIRTIME SALES ENTRY
  // =========================================================================
  if (screen === 'airtime-sales') {
    const zigTotal = summary.airtimeSalesTotalsByCurrency.ZiG ?? 0;
    const usdTotal = summary.airtimeSalesTotalsByCurrency.USD ?? 0;

    return (
      <div className="space-y-6">
        {renderBanner()}

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              {activeReport.businessDate} · {activeReport.branchName} · Multiplication rates locked by Administrator
            </div>
            <h2 className="font-display text-base font-semibold text-slate-900 mt-1">Airtime Sales Entry & Automatic Totals</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isReadOnly && (
              <button
                type="button"
                disabled={busyAction === 'save-draft'}
                onClick={handleSaveDraftToServer}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{busyAction === 'save-draft' ? 'Saving...' : 'Save Draft'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('airtime-reconciliation')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg cursor-pointer"
            >
              <span>Next: Card Stock Reconciliation</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Airtime Sales Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-semibold">Denomination</th>
                  <th className="py-3 px-4 font-semibold">Currency</th>
                  <th className="py-3 px-4 font-semibold text-right">Quantity Sold (Cards)</th>
                  <th className="py-3 px-4 font-semibold text-right">Admin Rate (Locked)</th>
                  <th className="py-3 px-4 font-semibold text-right">Calculated Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {airtimeLines.map((line) => (
                  <tr key={line.denominationId} className={line.validationError ? 'bg-red-50/40' : ''}>
                    <td className="py-3.5 px-4 font-semibold text-slate-900">
                      {line.denominationLabel}
                      {line.validationError && (
                        <div className="text-xs text-red-700 font-normal mt-0.5">{line.validationError}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-600">{line.currency}</td>
                    <td className="py-3.5 px-4 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        disabled={isReadOnly}
                        value={line.cardsSold}
                        onChange={(e) => updateAirtimeField(line.denominationId, 'cardsSold', e.target.value)}
                        className="w-32 sm:w-36 px-3 py-2 text-base font-mono-tabular text-right bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700">
                      {line.appliedRate.toFixed(2)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-slate-900">
                      {formatMoney(line.calculatedSales, line.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200">
                <tr>
                  <td colSpan={2} className="py-3.5 px-4 font-semibold text-slate-900">
                    Total Cards Sold & Currency Totals
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-slate-900">
                    {summary.airtimeCardsSoldTotal.toLocaleString()} cards
                  </td>
                  <td className="py-3.5 px-4 text-right text-xs text-slate-500">Separated by currency</td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-blue-800 space-y-0.5">
                    {(zigTotal > 0 || airtimeLines.some((a) => a.currency === 'ZiG')) && (
                      <div>{formatMoney(zigTotal, 'ZiG')}</div>
                    )}
                    {(usdTotal > 0 || airtimeLines.some((a) => a.currency === 'USD')) && (
                      <div>{formatMoney(usdTotal, 'USD')}</div>
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Optional Individual Sale Transaction Logger */}
        {!isReadOnly && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  {correctionSale ? `Correcting Transaction ${correctionSale.transactionId}` : 'Log Individual Airtime Sale Transaction (Optional Ledger)'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Assigns a unique transaction ID and idempotency key, and automatically updates your shift sold quantity above.
                </p>
              </div>
              {correctionSale && (
                <button
                  type="button"
                  onClick={() => {
                    setCorrectionSale(null);
                    setCorrectionReason('');
                    setBatchCardsQty('');
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel Correction
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Denomination</label>
                <select
                  disabled={Boolean(correctionSale)}
                  value={correctionSale ? correctionSale.denominationId : batchDenomId}
                  onChange={(e) => setBatchDenomId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  {denominations.filter((d) => d.active).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({d.currentRate.toFixed(2)} {d.currency})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Cards Sold</label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  placeholder="e.g. 25"
                  value={batchCardsQty}
                  onChange={(e) => setBatchCardsQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {correctionSale ? 'Correction Reason (Mandatory)' : 'Receipt / Batch Ref'}
                </label>
                <input
                  type="text"
                  placeholder={correctionSale ? 'Reason for adjustment' : 'Optional ref'}
                  value={correctionSale ? correctionReason : batchReference}
                  onChange={(e) => (correctionSale ? setCorrectionReason(e.target.value) : setBatchReference(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={busyAction === 'log-sale'}
                  onClick={handleLogAirtimeSaleEntry}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{busyAction === 'log-sale' ? 'Recording...' : correctionSale ? 'Post Correction' : 'Record Sale'}</span>
                </button>
              </div>
            </div>

            {saleEntries.length > 0 && (
              <div className="overflow-x-auto pt-3 border-t border-slate-100">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 pr-3 font-semibold">Transaction ID</th>
                      <th className="py-2 px-3 font-semibold">Denomination</th>
                      <th className="py-2 px-3 font-semibold text-right">Cards</th>
                      <th className="py-2 px-3 font-semibold text-right">Applied Rate</th>
                      <th className="py-2 px-3 font-semibold text-right">Total</th>
                      <th className="py-2 px-3 font-semibold">Reference / Note</th>
                      <th className="py-2 pl-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {saleEntries.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 pr-3 font-mono-tabular text-slate-900">{s.transactionId}</td>
                        <td className="py-2 px-3">{s.denominationLabel}</td>
                        <td className="py-2 px-3 text-right font-mono-tabular">{s.cardsSold}</td>
                        <td className="py-2 px-3 text-right font-mono-tabular">{s.appliedRate.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right font-mono-tabular font-semibold">{formatMoney(s.calculatedTotal, s.currency)}</td>
                        <td className="py-2 px-3 text-slate-500">
                          {s.correctionReason ? `Correction of ${s.correctionOfSaleId}: ${s.correctionReason}` : s.reference || '—'}
                        </td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectionSale(s);
                              setBatchCardsQty(String(s.cardsSold));
                            }}
                            className="text-blue-700 hover:underline font-medium cursor-pointer"
                          >
                            Correct
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // SCREEN 6: AIRTIME STOCK RECONCILIATION
  // =========================================================================
  if (screen === 'airtime-reconciliation') {
    return (
      <div className="space-y-5">
        {renderBanner()}

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              Cards Sold is automatically synchronized from Airtime Sales Entry (single source of truth).
            </div>
            <h2 className="font-display text-base font-semibold text-slate-900 mt-1">Airtime Card Stock Reconciliation</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isReadOnly && (
              <button
                type="button"
                disabled={busyAction === 'save-draft'}
                onClick={handleSaveDraftToServer}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{busyAction === 'save-draft' ? 'Saving...' : 'Save Draft'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('report-preview')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg cursor-pointer"
            >
              <span>Preview Daily Report</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-semibold">Denomination</th>
                  <th className="py-3 px-3 font-semibold text-right">Opening Cards</th>
                  <th className="py-3 px-3 font-semibold text-right">Cards Received</th>
                  <th className="py-3 px-3 font-semibold text-right">Available Cards</th>
                  <th className="py-3 px-3 font-semibold text-right">Cards Sold</th>
                  <th className="py-3 px-3 font-semibold text-right">Expected Closing</th>
                  <th className="py-3 px-3 font-semibold text-right">Physical Closing</th>
                  <th className="py-3 px-3 font-semibold text-right">Variance</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {airtimeLines.map((line) => (
                  <tr key={line.denominationId} className={line.validationError ? 'bg-red-50/40' : ''}>
                    <td className="py-3.5 px-4 font-semibold text-slate-900">{line.denominationLabel}</td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular text-slate-700">{line.openingCards.toLocaleString()}</td>
                    <td className="py-3.5 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        disabled={isReadOnly}
                        value={line.cardsReceived}
                        onChange={(e) => updateAirtimeField(line.denominationId, 'cardsReceived', e.target.value)}
                        className="w-28 px-3 py-2 text-base font-mono-tabular text-right bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                      {line.totalAvailableCards.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular font-medium text-blue-700">
                      {line.cardsSold.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-tabular font-semibold text-blue-800">
                      {line.expectedClosingCards.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        disabled={isReadOnly}
                        placeholder="Not counted"
                        value={airtimePhysicalInputs[line.denominationId] ?? ''}
                        onChange={(e) => updateAirtimeField(line.denominationId, 'physicalClosingCards', e.target.value)}
                        className={`w-32 px-3 py-2 text-base font-mono-tabular text-right bg-white border rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                          !line.isCounted ? 'border-amber-300 bg-amber-50/30' : 'border-slate-300'
                        }`}
                      />
                    </td>
                    <td
                      className={`py-3.5 px-3 text-right font-mono-tabular font-bold ${
                        line.varianceStatus === 'SHORTAGE'
                          ? 'text-red-700'
                          : line.varianceStatus === 'EXCESS'
                          ? 'text-amber-700'
                          : line.varianceStatus === 'BALANCED'
                          ? 'text-emerald-700'
                          : 'text-slate-400'
                      }`}
                    >
                      {line.isCounted && line.variance !== null
                        ? `${line.variance > 0 ? '+' : ''}${line.variance.toLocaleString()}`
                        : '—'}
                    </td>
                    <td className="py-3.5 px-4">
                      <VarianceStatusLabel status={line.varianceStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 8: SUBMISSION CONFIRMATION
  // =========================================================================
  if (screen === 'submission-confirmation') {
    return (
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl p-8 space-y-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-7 w-7 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900">Daily Report Submitted Successfully</h2>
            <p className="text-sm text-slate-600 mt-1">
              Confirmed by Firestore server transaction. This report is now read-only and queued for Administrator approval.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 py-4 border-y border-slate-200 text-sm">
          <div>
            <div className="text-xs text-slate-500">Report ID</div>
            <div className="font-mono-tabular font-medium text-slate-900 mt-0.5">{activeReport.id}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Employee on Duty</div>
            <div className="font-medium text-slate-900 mt-0.5">{activeReport.leadEmployeeName}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Branch & Shift</div>
            <div className="font-medium text-slate-900 mt-0.5">{activeReport.branchName} · {activeReport.shiftName}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Business Date</div>
            <div className="font-mono-tabular font-medium text-slate-900 mt-0.5">{activeReport.businessDate}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Airtime Cards Sold</div>
            <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">{activeReport.airtimeCardsSoldTotal.toLocaleString()}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Status</div>
            <div className="mt-0.5"><ReportStatusLabel status={activeReport.status} locked={activeReport.locked} /></div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportDailyReportToExcel(activeReport)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={() => exportDailyReportToPDF(activeReport)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>PDF</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('employee-dashboard')}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg cursor-pointer"
          >
            Return to Overview
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 7: DAILY REPORT PREVIEW
  // =========================================================================
  return (
    <div className="space-y-6">
      {renderBanner()}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs text-slate-500">
            {activeReport.businessDate} · {activeReport.branchName} · {activeReport.shiftName} · Officer: {activeReport.leadEmployeeName}
          </div>
          <div className="flex items-center gap-3 mt-1">
            <h2 className="font-display text-lg font-semibold text-slate-900">Daily Reconciliation Report Preview</h2>
            <ReportStatusLabel status={activeReport.status} locked={activeReport.locked} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportDailyReportToExcel(activeReport)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportDailyReportToCSV(activeReport)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => exportDailyReportToPDF(activeReport)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Preview Stock Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
          Stock Reconciliation Summary
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Product Code</th>
                <th className="py-2.5 px-3 text-right">Opening</th>
                <th className="py-2.5 px-3 text-right">Received</th>
                <th className="py-2.5 px-3 text-right">Available</th>
                <th className="py-2.5 px-3 text-right">Sold</th>
                <th className="py-2.5 px-3 text-right">Expected Closing</th>
                <th className="py-2.5 px-3 text-right">Actual Closing</th>
                <th className="py-2.5 px-3 text-right">Variance</th>
                <th className="py-2.5 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stockLines.map((s) => (
                <tr key={s.productId}>
                  <td className="py-2.5 px-4 font-mono-tabular font-semibold">{s.productCode}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(s.openingStock)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(s.stockReceived)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(s.totalAvailable)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(s.totalSales)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(s.expectedClosing)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{s.isCounted ? formatQty(s.actualStock) : 'Not Counted'}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">
                    {s.isCounted && s.variance !== null ? `${s.variance > 0 ? '+' : ''}${s.variance}` : '—'}
                  </td>
                  <td className="py-2.5 px-4"><VarianceStatusLabel status={s.varianceStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Preview Airtime Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
          Airtime Sales & Card Stock Summary
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Denomination</th>
                <th className="py-2.5 px-3 text-right">Open Cards</th>
                <th className="py-2.5 px-3 text-right">Received</th>
                <th className="py-2.5 px-3 text-right">Sold</th>
                <th className="py-2.5 px-3 text-right">Exp Closing</th>
                <th className="py-2.5 px-3 text-right">Phys Closing</th>
                <th className="py-2.5 px-3 text-right">Variance</th>
                <th className="py-2.5 px-3 text-right">Rate</th>
                <th className="py-2.5 px-4 text-right">Calculated Sales</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {airtimeLines.map((a) => (
                <tr key={a.denominationId}>
                  <td className="py-2.5 px-4 font-semibold">{a.denominationLabel}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(a.openingCards)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(a.cardsReceived)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(a.cardsSold)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(a.expectedClosingCards)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{a.isCounted ? formatQty(a.physicalClosingCards) : 'Not Counted'}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">
                    {a.isCounted && a.variance !== null ? `${a.variance > 0 ? '+' : ''}${a.variance}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{a.appliedRate.toFixed(2)}</td>
                  <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold">{formatMoney(a.calculatedSales, a.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Validation, Mandatory Discrepancy Explanation & Submit */}
      {!isReadOnly && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {summary.hasDiscrepancy && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-lg text-xs text-amber-900">
              <strong>Discrepancy Detected:</strong> This report contains stock or airtime card variances and will be flagged for Administrator review. You must provide an explanation before submitting.
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {summary.hasDiscrepancy ? 'Discrepancy Explanation (Mandatory)' : 'Submission Notes (Optional)'}
            </label>
            <textarea
              rows={3}
              value={discrepancyExplanation}
              onChange={(e) => {
                setDiscrepancyExplanation(e.target.value);
                persistLocalSnapshot(stockLines, airtimeLines, e.target.value, true);
              }}
              placeholder={
                summary.hasDiscrepancy
                  ? 'Explain the cause of any stock or airtime shortages/excesses...'
                  : 'Optional operational remarks for the administrator...'
              }
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {!validation.valid && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1">
              <div className="font-semibold">Complete the following before final submission:</div>
              {validation.errors.map((err, idx) => (
                <div key={idx}>· {err}</div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={busyAction === 'save-draft'}
              onClick={handleSaveDraftToServer}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Save className="h-4 w-4" />
              <span>Save Draft</span>
            </button>

            <button
              type="button"
              disabled={!validation.valid || busyAction === 'submit-report'}
              onClick={handleSubmitFinalReport}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
            >
              <Send className="h-4 w-4" />
              <span>{busyAction === 'submit-report' ? 'Submitting...' : 'Submit Daily Report'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
