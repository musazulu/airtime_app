import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  AirtimeDenomination,
  AirtimeRateHistory,
  AppScreen,
  AuditLog,
  Branch,
  CurrencyCode,
  DailyReport,
  EmployeeInvite,
  Product,
  Shift,
  StockBalance,
  StockMovement,
  SystemSettings,
  UserProfile,
  UserRole,
  UserStatus,
} from '../types/domain';
import { formatMoney, formatQty } from '../lib/calculations';
import { addDaysToBusinessDate, formatHarareDateTime, getHarareBusinessDate, getHarareMonthPrefix } from '../lib/timezone';
import {
  buildPeriodBreakdown,
  exportDailyReportToCSV,
  exportDailyReportToExcel,
  exportDailyReportToPDF,
  exportPeriodReportToCSV,
  exportPeriodReportToExcel,
  exportPeriodReportToPDF,
} from '../lib/exports';
import {
  approveAndLockDailyReport,
  createOrUpdateDenominationRate,
  recordControlledStockMovement,
  rejectDailyReport,
  reopenDailyReport,
  saveBranch,
  saveEmployeeInvite,
  saveProduct,
  saveShift,
  setInitialAirtimeBalance,
  setInitialOpeningBalance,
  transferStockBetweenBranches,
  updateExistingUserAccount,
  updateSystemSettings,
} from '../services/firestoreService';
import { ReportStatusLabel, VarianceStatusLabel } from './StatusIndicator';

interface AdminOperationsProps {
  screen: AppScreen;
  admin: UserProfile;
  branches: Branch[];
  shifts: Shift[];
  products: Product[];
  denominations: AirtimeDenomination[];
  rateHistory: AirtimeRateHistory[];
  reports: DailyReport[];
  movements: StockMovement[];
  stockBalances: StockBalance[];
  auditLogs: AuditLog[];
  users: UserProfile[];
  invites: EmployeeInvite[];
  settings: SystemSettings | null;
  focusedReportId: string | null;
  onRefreshAll: () => Promise<void>;
}

export function AdminOperations({
  screen,
  admin,
  branches,
  shifts,
  products,
  denominations,
  rateHistory,
  reports,
  movements,
  stockBalances,
  auditLogs,
  users,
  invites,
  settings,
  focusedReportId,
  onRefreshAll,
}: AdminOperationsProps) {
  const today = getHarareBusinessDate();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Employee Invite & Edit state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('EMPLOYEE');
  const [inviteBranchId, setInviteBranchId] = useState(branches[0]?.id || '');
  const [inviteShiftId, setInviteShiftId] = useState(shifts[0]?.id || '');

  // Branch & Shift creation state
  const [newBranchCode, setNewBranchCode] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchLoc, setNewBranchLoc] = useState('');
  const [newShiftName, setNewShiftName] = useState('');
  const [newShiftStart, setNewShiftStart] = useState('08:00');
  const [newShiftEnd, setNewShiftEnd] = useState('17:00');

  // Product & Stock Movement state
  const [editProductId, setEditProductId] = useState<string | null>(null);
  const [prodCode, setProdCode] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodSort, setProdSort] = useState('10');

  const [initBranchId, setInitBranchId] = useState(branches[0]?.id || '');
  const [initProdId, setInitProdId] = useState(products[0]?.id || '');
  const [initQty, setInitQty] = useState('');
  const [initReason, setInitReason] = useState('');

  const [initAirtimeBranchId, setInitAirtimeBranchId] = useState(branches[0]?.id || '');
  const [initDenomId, setInitDenomId] = useState(denominations[0]?.id || '');
  const [initCardsQty, setInitCardsQty] = useState('');
  const [initCardsReason, setInitCardsReason] = useState('');

  const [trfFromId, setTrfFromId] = useState(branches[0]?.id || '');
  const [trfToId, setTrfToId] = useState(branches[1]?.id || branches[0]?.id || '');
  const [trfProdId, setTrfProdId] = useState(products[0]?.id || '');
  const [trfQty, setTrfQty] = useState('');
  const [trfRef, setTrfRef] = useState('');
  const [trfReason, setTrfReason] = useState('');

  const [adjBranchId, setAdjBranchId] = useState(branches[0]?.id || '');
  const [adjProdId, setAdjProdId] = useState(products[0]?.id || '');
  const [adjType, setAdjType] = useState<'RECEIVED' | 'RETURN' | 'ADJUSTMENT'>('ADJUSTMENT');
  const [adjQty, setAdjQty] = useState('');
  const [adjSign, setAdjSign] = useState<'+' | '-'>('+');
  const [adjReason, setAdjReason] = useState('');

  // Airtime Rate state
  const [selectedDenomId, setSelectedDenomId] = useState<string>(denominations[0]?.id || '');
  const [rateLabel, setRateLabel] = useState('');
  const [rateFaceValue, setRateFaceValue] = useState('');
  const [rateCurrency, setRateCurrency] = useState<CurrencyCode>('ZiG');
  const [rateValue, setRateValue] = useState('');
  const [rateEffectiveDate, setRateEffectiveDate] = useState(today);
  const [rateReason, setRateReason] = useState('');
  const [rateActive, setRateActive] = useState(true);

  // Approval state
  const [selectedReportId, setSelectedReportId] = useState<string>(focusedReportId || reports[0]?.id || '');
  const [actionReason, setActionReason] = useState('');

  // Reports & Exports state
  const [periodMode, setPeriodMode] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY'>('DAILY');
  const [reportDate, setReportDate] = useState(today);
  const [reportMonth, setReportMonth] = useState(getHarareMonthPrefix(today));
  const [reportBranchFilter, setReportBranchFilter] = useState('ALL');

  // Audit Log search
  const [auditSearch, setAuditSearch] = useState('');

  // System Settings state
  const [companyName, setCompanyName] = useState(settings?.companyName || 'DSASMS Retail Operations');
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>(settings?.defaultCurrency || 'ZiG');
  const [allowMixing, setAllowMixing] = useState(settings?.allowCurrencyMixing || false);
  const [usdToZig, setUsdToZig] = useState(String(settings?.usdToZigRate ?? 26.5));

  const runTask = async (id: string, fn: () => Promise<void>, successText: string) => {
    setBusy(id);
    setNotice(null);
    try {
      await fn();
      await onRefreshAll();
      setNotice({ type: 'success', text: successText });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Operation failed.' });
    } finally {
      setBusy(null);
    }
  };

  const renderNotice = () =>
    notice && (
      <div
        className={`mb-5 p-3.5 rounded-xl border text-sm flex items-start gap-2.5 ${
          notice.type === 'success'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
            : 'bg-red-50 border-red-200 text-red-900'
        }`}
      >
        {notice.type === 'success' ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
        ) : (
          <XCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
        )}
        <span>{notice.text}</span>
      </div>
    );

  // =========================================================================
  // SCREEN 10: EMPLOYEE MANAGEMENT & BRANCHES / SHIFTS
  // =========================================================================
  if (screen === 'employee-management') {
    return (
      <div className="space-y-6">
        {renderNotice()}

        {/* Provision / Invite Employee */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900">Provision Employee / Administrator Account</h2>
          <p className="text-xs text-slate-500">
            Pre-authorize a staff member&apos;s Google email with their assigned branch, shift, and role. When they sign in, their profile activates automatically.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <input
              type="email"
              placeholder="staff@company.co.zw"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Full Name"
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <select
              value={inviteBranchId}
              onChange={(e) => setInviteBranchId(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as UserRole)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              <option value="EMPLOYEE">Employee</option>
              <option value="ADMIN">Administrator</option>
            </select>
            <button
              type="button"
              disabled={busy === 'invite'}
              onClick={() => {
                const branch = branches.find((b) => b.id === inviteBranchId) || branches[0];
                if (!branch) return;
                runTask(
                  'invite',
                  () =>
                    saveEmployeeInvite({
                      admin,
                      email: inviteEmail,
                      fullName: inviteName || inviteEmail.split('@')[0],
                      role: inviteRole,
                      branch,
                      defaultShiftId: inviteShiftId || shifts[0]?.id || 'shift-morning',
                      status: 'ACTIVE',
                    }),
                  `Provisioned access for ${inviteEmail.trim().toLowerCase()}.`
                );
                setInviteEmail('');
                setInviteName('');
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Provision User</span>
            </button>
          </div>
        </div>

        {/* Registered Users Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">Registered Accounts ({users.length})</h3>
            {invites.length > 0 && <span className="text-xs text-slate-500">{invites.length} pre-provisioned invites</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">Name & Email</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Assigned Branch</th>
                  <th className="py-3 px-3">Default Shift</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.uid}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{u.fullName}</div>
                      <div className="text-slate-500">{u.email}</div>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={u.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as UserRole;
                          const br = branches.find((b) => b.id === u.branchId);
                          runTask(
                            `role-${u.uid}`,
                            () =>
                              updateExistingUserAccount({
                                admin,
                                targetUser: u,
                                fullName: u.fullName,
                                role: nextRole,
                                status: u.status,
                                branchId: u.branchId,
                                branchName: br?.name || u.branchName || '',
                                defaultShiftId: u.defaultShiftId || shifts[0]?.id || '',
                              }),
                            `Updated ${u.fullName} role to ${nextRole}.`
                          );
                        }}
                        className="px-2 py-1 border border-slate-300 rounded text-xs"
                      >
                        <option value="EMPLOYEE">EMPLOYEE</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={u.branchId}
                        onChange={(e) => {
                          const br = branches.find((b) => b.id === e.target.value);
                          runTask(
                            `br-${u.uid}`,
                            () =>
                              updateExistingUserAccount({
                                admin,
                                targetUser: u,
                                fullName: u.fullName,
                                role: u.role,
                                status: u.status === 'PENDING' && br ? 'ACTIVE' : u.status,
                                branchId: br?.id || '',
                                branchName: br?.name || '',
                                defaultShiftId: u.defaultShiftId || shifts[0]?.id || '',
                              }),
                            `Assigned ${u.fullName} to ${br?.name || 'Unassigned'}.`
                          );
                        }}
                        className="px-2 py-1 border border-slate-300 rounded text-xs"
                      >
                        <option value="">Unassigned</option>
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={u.defaultShiftId || ''}
                        onChange={(e) => {
                          const br = branches.find((b) => b.id === u.branchId);
                          runTask(
                            `sh-${u.uid}`,
                            () =>
                              updateExistingUserAccount({
                                admin,
                                targetUser: u,
                                fullName: u.fullName,
                                role: u.role,
                                status: u.status,
                                branchId: u.branchId,
                                branchName: br?.name || u.branchName || '',
                                defaultShiftId: e.target.value,
                              }),
                            `Updated shift for ${u.fullName}.`
                          );
                        }}
                        className="px-2 py-1 border border-slate-300 rounded text-xs"
                      >
                        {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-semibold ${
                          u.status === 'ACTIVE'
                            ? 'text-emerald-700'
                            : u.status === 'SUSPENDED'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      {u.status !== 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => {
                            const br = branches.find((b) => b.id === (u.branchId || branches[0]?.id));
                            runTask(
                              `act-${u.uid}`,
                              () =>
                                updateExistingUserAccount({
                                  admin,
                                  targetUser: u,
                                  fullName: u.fullName,
                                  role: u.role,
                                  status: 'ACTIVE' as UserStatus,
                                  branchId: br?.id || u.branchId,
                                  branchName: br?.name || u.branchName || '',
                                  defaultShiftId: u.defaultShiftId || shifts[0]?.id || '',
                                }),
                              `Activated ${u.fullName}.`
                            );
                          }}
                          className="text-emerald-700 font-semibold hover:underline cursor-pointer"
                        >
                          Activate
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={u.uid === admin.uid}
                          onClick={() => {
                            const br = branches.find((b) => b.id === u.branchId);
                            runTask(
                              `susp-${u.uid}`,
                              () =>
                                updateExistingUserAccount({
                                  admin,
                                  targetUser: u,
                                  fullName: u.fullName,
                                  role: u.role,
                                  status: 'SUSPENDED',
                                  branchId: u.branchId,
                                  branchName: br?.name || u.branchName || '',
                                  defaultShiftId: u.defaultShiftId || '',
                                }),
                              `Suspended ${u.fullName}.`
                            );
                          }}
                          className="text-red-700 font-semibold hover:underline disabled:opacity-40 cursor-pointer"
                        >
                          Suspend
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Branches & Shifts Management */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">Branches & Permissions</h3>
            <div className="grid grid-cols-3 gap-2">
              <input placeholder="Code (e.g. GWE-01)" value={newBranchCode} onChange={(e) => setNewBranchCode(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
              <input placeholder="Branch Name" value={newBranchName} onChange={(e) => setNewBranchName(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
              <button
                type="button"
                onClick={() => {
                  if (!newBranchCode.trim() || !newBranchName.trim()) return;
                  runTask('add-br', () => saveBranch(admin, { code: newBranchCode, name: newBranchName, location: newBranchLoc, allowMultiEmployeePerShift: false, allowNegativeStockException: false, active: true }), 'Branch saved.');
                  setNewBranchCode('');
                  setNewBranchName('');
                  setNewBranchLoc('');
                }}
                className="px-3 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg cursor-pointer"
              >
                Add Branch
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {branches.map((b) => (
                <div key={b.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono-tabular font-semibold text-slate-900">{b.code}</span> · {b.name}
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1 text-slate-600">
                      <input
                        type="checkbox"
                        checked={b.allowMultiEmployeePerShift}
                        onChange={(e) =>
                          runTask(`br-multi-${b.id}`, () => saveBranch(admin, { ...b, allowMultiEmployeePerShift: e.target.checked }), `Updated multi-employee rule for ${b.name}.`)
                        }
                      />
                      <span>Multi-staff</span>
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-600">
                      <input
                        type="checkbox"
                        checked={b.allowNegativeStockException}
                        onChange={(e) =>
                          runTask(`br-neg-${b.id}`, () => saveBranch(admin, { ...b, allowNegativeStockException: e.target.checked }), `Updated stock exception rule for ${b.name}.`)
                        }
                      />
                      <span>Sales Exception</span>
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">Shift Schedule</h3>
            <div className="grid grid-cols-4 gap-2">
              <input placeholder="Shift Name" value={newShiftName} onChange={(e) => setNewShiftName(e.target.value)} className="col-span-2 px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
              <input type="time" value={newShiftStart} onChange={(e) => setNewShiftStart(e.target.value)} className="px-2 py-2 text-xs border border-slate-300 rounded-lg" />
              <button
                type="button"
                onClick={() => {
                  if (!newShiftName.trim()) return;
                  runTask('add-sh', () => saveShift(admin, { name: newShiftName, startTime: newShiftStart, endTime: newShiftEnd, active: true }), 'Shift saved.');
                  setNewShiftName('');
                }}
                className="px-3 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg cursor-pointer"
              >
                Add Shift
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {shifts.map((s) => (
                <div key={s.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-semibold text-slate-900">{s.name}</span> · <span className="font-mono-tabular text-slate-500">{s.startTime}–{s.endTime}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => runTask(`sh-tog-${s.id}`, () => saveShift(admin, { ...s, active: !s.active }), `Updated shift ${s.name}.`)}
                    className={`font-medium cursor-pointer ${s.active ? 'text-emerald-700' : 'text-slate-400'}`}
                  >
                    {s.active ? 'Active' : 'Inactive'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 11: PRODUCT MANAGEMENT, INITIAL BALANCES & STOCK LEDGER
  // =========================================================================
  if (screen === 'product-management') {
    return (
      <div className="space-y-6">
        {renderNotice()}

        {/* Configure / Edit Product Codes */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            {editProductId ? 'Edit Stock Product Code' : 'Configure Stock Products'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              placeholder="Product Code (e.g. UNIPV1IN10)"
              value={prodCode}
              onChange={(e) => setProdCode(e.target.value)}
              className="px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
            />
            <input
              placeholder="Product Name"
              value={prodName}
              onChange={(e) => setProdName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg sm:col-span-2"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!prodCode.trim() || !prodName.trim()) return;
                  runTask(
                    'save-prod',
                    () => saveProduct(admin, { id: editProductId || undefined, code: prodCode, name: prodName, sortOrder: Number(prodSort) || 10, active: true }),
                    `Saved product ${prodCode.toUpperCase()}.`
                  );
                  setEditProductId(null);
                  setProdCode('');
                  setProdName('');
                }}
                className="flex-1 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg cursor-pointer"
              >
                {editProductId ? 'Update Code' : 'Add Product'}
              </button>
              {editProductId && (
                <button
                  type="button"
                  onClick={() => { setEditProductId(null); setProdCode(''); setProdName(''); }}
                  className="px-3 py-2 border border-slate-300 rounded-lg text-xs cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto pt-2">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Product Code</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-4 font-mono-tabular font-semibold text-slate-900">{p.code}</td>
                    <td className="py-2.5 px-3 text-slate-700">{p.name}</td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => runTask(`tog-p-${p.id}`, () => saveProduct(admin, { ...p, active: !p.active }), `Updated ${p.code}.`)}
                        className={`font-semibold cursor-pointer ${p.active ? 'text-emerald-700' : 'text-slate-400'}`}
                      >
                        {p.active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditProductId(p.id);
                          setProdCode(p.code);
                          setProdName(p.name);
                          setProdSort(String(p.sortOrder));
                        }}
                        className="text-blue-700 font-semibold hover:underline cursor-pointer"
                      >
                        Edit Code
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Initial Opening Balances (Stock & Airtime Cards) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">Set Initial Stock Opening Balance</h3>
            <p className="text-xs text-slate-500">Use when initializing a branch without a prior approved closing balance.</p>
            <div className="grid grid-cols-2 gap-2.5">
              <select value={initBranchId} onChange={(e) => setInitBranchId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select value={initProdId} onChange={(e) => setInitProdId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {products.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
              </select>
              <input type="number" min={0} placeholder="Opening Quantity" value={initQty} onChange={(e) => setInitQty(e.target.value)} className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
              <input placeholder="Mandatory Reason" value={initReason} onChange={(e) => setInitReason(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <button
              type="button"
              onClick={() => {
                const br = branches.find((b) => b.id === initBranchId) || branches[0];
                const pr = products.find((p) => p.id === initProdId) || products[0];
                if (!br || !pr) return;
                runTask(
                  'init-stock',
                  () => setInitialOpeningBalance({ admin, branch: br, product: pr, openingQuantity: Number(initQty), reason: initReason }),
                  `Set ${pr.code} opening balance at ${br.name} to ${initQty}.`
                );
                setInitQty('');
                setInitReason('');
              }}
              className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              Save Stock Opening Balance
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">Set Initial Airtime Card Opening Balance</h3>
            <p className="text-xs text-slate-500">Seed opening physical card stock for each airtime denomination.</p>
            <div className="grid grid-cols-2 gap-2.5">
              <select value={initAirtimeBranchId} onChange={(e) => setInitAirtimeBranchId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select value={initDenomId} onChange={(e) => setInitDenomId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {denominations.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
              <input type="number" min={0} placeholder="Opening Cards" value={initCardsQty} onChange={(e) => setInitCardsQty(e.target.value)} className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
              <input placeholder="Mandatory Reason" value={initCardsReason} onChange={(e) => setInitCardsReason(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <button
              type="button"
              onClick={() => {
                const br = branches.find((b) => b.id === initAirtimeBranchId) || branches[0];
                const dn = denominations.find((d) => d.id === initDenomId) || denominations[0];
                if (!br || !dn) return;
                runTask(
                  'init-cards',
                  () => setInitialAirtimeBalance({ admin, branch: br, denomination: dn, openingCards: Number(initCardsQty), reason: initCardsReason }),
                  `Set ${dn.label} opening cards at ${br.name} to ${initCardsQty}.`
                );
                setInitCardsQty('');
                setInitCardsReason('');
              }}
              className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              Save Airtime Opening Cards
            </button>
          </div>
        </div>

        {/* Inter-Branch Transfers & Controlled Adjustments */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 font-display text-sm font-semibold text-slate-900">
              <ArrowLeftRight className="h-4 w-4 text-blue-700" />
              <span>Atomic Branch Stock Transfer</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <select value={trfFromId} onChange={(e) => setTrfFromId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>From: {b.name}</option>)}
              </select>
              <select value={trfToId} onChange={(e) => setTrfToId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>To: {b.name}</option>)}
              </select>
              <select value={trfProdId} onChange={(e) => setTrfProdId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {products.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
              </select>
              <input type="number" min={1} placeholder="Quantity" value={trfQty} onChange={(e) => setTrfQty(e.target.value)} className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
              <input placeholder="Transfer Ref" value={trfRef} onChange={(e) => setTrfRef(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input placeholder="Reason" value={trfReason} onChange={(e) => setTrfReason(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <button
              type="button"
              onClick={() => {
                const src = branches.find((b) => b.id === trfFromId);
                const dst = branches.find((b) => b.id === trfToId);
                const pr = products.find((p) => p.id === trfProdId);
                if (!src || !dst || !pr) return;
                runTask(
                  'trf',
                  () => transferStockBetweenBranches({ admin, sourceBranch: src, targetBranch: dst, product: pr, quantity: Number(trfQty), reference: trfRef, reason: trfReason || 'Branch stock transfer' }),
                  `Transferred ${trfQty} ${pr.code} from ${src.name} to ${dst.name}.`
                );
                setTrfQty('');
                setTrfRef('');
                setTrfReason('');
              }}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              Execute Atomic Transfer
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">Controlled Adjustment / Return / Receipt</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <select value={adjBranchId} onChange={(e) => setAdjBranchId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select value={adjProdId} onChange={(e) => setAdjProdId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                {products.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
              </select>
              <select value={adjType} onChange={(e) => setAdjType(e.target.value as 'RECEIVED' | 'RETURN' | 'ADJUSTMENT')} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                <option value="ADJUSTMENT">Admin Adjustment</option>
                <option value="RECEIVED">Stock Received</option>
                <option value="RETURN">Stock Return</option>
              </select>
              <div className="flex gap-1.5">
                <select value={adjSign} onChange={(e) => setAdjSign(e.target.value as '+' | '-')} className="px-2 py-2 text-xs border border-slate-300 rounded-lg">
                  <option value="+">+ Add</option>
                  <option value="-">- Deduct</option>
                </select>
                <input type="number" min={1} placeholder="Qty" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} className="flex-1 px-2.5 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
              </div>
              <input placeholder="Mandatory Adjustment Reason" value={adjReason} onChange={(e) => setAdjReason(e.target.value)} className="col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <button
              type="button"
              onClick={() => {
                const br = branches.find((b) => b.id === adjBranchId);
                const pr = products.find((p) => p.id === adjProdId);
                const q = Number(adjQty);
                if (!br || !pr) return;
                runTask(
                  'adj',
                  () => recordControlledStockMovement({ admin, branch: br, product: pr, movementType: adjType, quantity: q, signedDelta: adjSign === '+' ? q : -q, reference: 'ADMIN_LEDGER', reason: adjReason }),
                  `Recorded ${adjType} for ${pr.code}.`
                );
                setAdjQty('');
                setAdjReason('');
              }}
              className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              Post Ledger Entry
            </button>
          </div>
        </div>

        {/* Current Balances & Immutable Movement History */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Current Branch Stock Balances ({stockBalances.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Branch</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3 text-right">Verified Closing Balance</th>
                  <th className="py-2.5 px-3">Last Date</th>
                  <th className="py-2.5 px-4">Source / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockBalances.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 px-4">{branches.find((br) => br.id === b.branchId)?.name || b.branchId}</td>
                    <td className="py-2.5 px-3 font-mono-tabular font-semibold">{b.productCode}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900">{b.closingStock.toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{b.lastBusinessDate}</td>
                    <td className="py-2.5 px-4 text-slate-500">{b.reason || b.lastReportId}</td>
                  </tr>
                ))}
                {stockBalances.length === 0 && (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No verified opening/closing balances recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Immutable Stock Movement Ledger ({movements.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Business Date</th>
                  <th className="py-2.5 px-3">Branch</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3 text-right">Qty / Delta</th>
                  <th className="py-2.5 px-3">Reference</th>
                  <th className="py-2.5 px-4">Recorded By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.slice(0, 60).map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 font-mono-tabular">{m.businessDate}</td>
                    <td className="py-2.5 px-3">{m.branchName || m.branchId}</td>
                    <td className="py-2.5 px-3 font-mono-tabular font-semibold">{m.productCode}</td>
                    <td className="py-2.5 px-3">{m.movementType}</td>
                    <td className={`py-2.5 px-3 text-right font-mono-tabular font-semibold ${m.signedDelta < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {m.signedDelta >= 0 ? `+${m.signedDelta}` : m.signedDelta}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500">{m.reference || m.reason || '—'}</td>
                    <td className="py-2.5 px-4">{m.employeeName}</td>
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
  // SCREEN 12: AIRTIME RATE CONFIGURATION
  // =========================================================================
  if (screen === 'airtime-rates') {
    const loadDenomIntoForm = (d: AirtimeDenomination) => {
      setSelectedDenomId(d.id);
      setRateLabel(d.label);
      setRateFaceValue(String(d.faceValue));
      setRateCurrency(d.currency);
      setRateValue(String(d.currentRate));
      setRateEffectiveDate(today);
      setRateActive(d.active);
    };

    return (
      <div className="space-y-6">
        {renderNotice()}

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">Airtime Denominations & Multiplication Rates</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Rate updates apply only to new/unsubmitted sales. Previously finalized or approved records retain their original applied rate permanently.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedDenomId('NEW');
                setRateLabel('');
                setRateFaceValue('');
                setRateValue('');
                setRateReason('');
                setRateEffectiveDate(today);
                setRateActive(true);
              }}
              className="px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer"
            >
              + Add New Denomination
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-3 px-4">Denomination</th>
                  <th className="py-3 px-3 text-right">Face Value</th>
                  <th className="py-3 px-3">Currency</th>
                  <th className="py-3 px-3 text-right">Active Rate</th>
                  <th className="py-3 px-3">Effective Date</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Configure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {denominations.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 px-4 font-semibold text-slate-900">{d.label}</td>
                    <td className="py-3 px-3 text-right font-mono-tabular">${d.faceValue}</td>
                    <td className="py-3 px-3 font-mono-tabular">{d.currency}</td>
                    <td className="py-3 px-3 text-right font-mono-tabular font-bold text-blue-800">{d.currentRate.toFixed(2)}</td>
                    <td className="py-3 px-3 font-mono-tabular text-slate-600">{d.effectiveDate}</td>
                    <td className="py-3 px-3">
                      <span className={`text-xs font-semibold ${d.active ? 'text-emerald-700' : 'text-slate-400'}`}>
                        {d.active ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => loadDenomIntoForm(d)}
                        className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        Update Rate
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-6 gap-3">
            <input
              placeholder="Label (e.g. $2 Airtime)"
              value={rateLabel}
              onChange={(e) => setRateLabel(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              min={0.5}
              step={0.5}
              placeholder="Face Value"
              value={rateFaceValue}
              onChange={(e) => setRateFaceValue(e.target.value)}
              className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
            <select value={rateCurrency} onChange={(e) => setRateCurrency(e.target.value as CurrencyCode)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
              <option value="ZiG">ZiG</option>
              <option value="USD">USD</option>
            </select>
            <input
              type="number"
              min={0.01}
              step={0.01}
              placeholder="Multiplication Rate"
              value={rateValue}
              onChange={(e) => setRateValue(e.target.value)}
              className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
            <input
              type="date"
              value={rateEffectiveDate}
              onChange={(e) => setRateEffectiveDate(e.target.value)}
              className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 px-2">
              <input type="checkbox" checked={rateActive} onChange={(e) => setRateActive(e.target.checked)} />
              <span>Active</span>
            </label>
            <input
              placeholder="Mandatory reason for rate configuration / change"
              value={rateReason}
              onChange={(e) => setRateReason(e.target.value)}
              className="sm:col-span-4 px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              disabled={busy === 'save-rate'}
              onClick={() => {
                runTask(
                  'save-rate',
                  () =>
                    createOrUpdateDenominationRate({
                      admin,
                      denominationId: selectedDenomId === 'NEW' ? undefined : selectedDenomId,
                      label: rateLabel,
                      faceValue: Number(rateFaceValue),
                      currency: rateCurrency,
                      newRate: Number(rateValue),
                      effectiveDate: rateEffectiveDate,
                      reason: rateReason,
                      active: rateActive,
                      existingHistory: rateHistory,
                    }),
                  `Saved rate configuration for ${rateLabel}.`
                );
                setRateReason('');
              }}
              className="sm:col-span-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              Save Denomination Rate
            </button>
          </div>
        </div>

        {/* Immutable Rate History */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Immutable Rate History ({rateHistory.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Denomination</th>
                  <th className="py-2.5 px-3 text-right">Rate</th>
                  <th className="py-2.5 px-3">Currency</th>
                  <th className="py-2.5 px-3">Effective Date</th>
                  <th className="py-2.5 px-3">Changed By</th>
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-4">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rateHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 px-4 font-semibold">{h.denominationLabel}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-bold">{h.rate.toFixed(2)}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{h.currency}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{h.effectiveDate}</td>
                    <td className="py-2.5 px-3">{h.changedByName}</td>
                    <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{formatHarareDateTime(h.changedAt)}</td>
                    <td className="py-2.5 px-4 text-slate-600">{h.reason}</td>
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
  // SCREEN 13: APPROVAL MANAGEMENT & RECORD LOCKING
  // =========================================================================
  if (screen === 'approval-management') {
    const selectedReport = reports.find((r) => r.id === selectedReportId) || reports[0] || null;

    return (
      <div className="space-y-6">
        {renderNotice()}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
              Reconciliation Queue ({reports.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {reports.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedReportId(r.id)}
                  className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors cursor-pointer ${
                    selectedReport?.id === r.id ? 'bg-blue-50/70' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-xs font-semibold text-slate-900">{r.businessDate}</span>
                    <ReportStatusLabel status={r.status} locked={r.locked} />
                  </div>
                  <div className="text-sm font-medium text-slate-800 mt-1">{r.branchName} · {r.shiftName}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Officer: {r.leadEmployeeName} · {r.hasDiscrepancy ? 'Has Discrepancies' : 'No Discrepancy'}
                  </div>
                </button>
              ))}
              {reports.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-400">No reconciliation reports submitted yet.</div>
              )}
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5">
            {selectedReport ? (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <div className="text-xs text-slate-500 font-mono-tabular">{selectedReport.id}</div>
                    <h3 className="font-display text-lg font-semibold text-slate-900 mt-0.5">
                      {selectedReport.branchName} · {selectedReport.businessDate} ({selectedReport.shiftName})
                    </h3>
                    <div className="text-xs text-slate-600 mt-1">
                      Submitted by {selectedReport.submittedByName || selectedReport.leadEmployeeName} · {formatHarareDateTime(selectedReport.submittedAt)}
                    </div>
                  </div>
                  <ReportStatusLabel status={selectedReport.status} locked={selectedReport.locked} />
                </div>

                {selectedReport.discrepancyExplanation && (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                    <strong>Employee Discrepancy Explanation:</strong> {selectedReport.discrepancyExplanation}
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Product</th>
                        <th className="py-2 px-2 text-right">Open</th>
                        <th className="py-2 px-2 text-right">Rec</th>
                        <th className="py-2 px-2 text-right">Sold</th>
                        <th className="py-2 px-2 text-right">Exp</th>
                        <th className="py-2 px-2 text-right">Actual</th>
                        <th className="py-2 px-2 text-right">Var</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedReport.stockLines.map((s) => (
                        <tr key={s.productId}>
                          <td className="py-2 px-3 font-mono-tabular font-semibold">{s.productCode}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{s.openingStock}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{s.stockReceived}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{s.totalSales}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{s.expectedClosing}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{s.isCounted ? s.actualStock : 'Not Counted'}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular font-semibold">{s.variance ?? '—'}</td>
                          <td className="py-2 px-3"><VarianceStatusLabel status={s.varianceStatus} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Denomination</th>
                        <th className="py-2 px-2 text-right">Open</th>
                        <th className="py-2 px-2 text-right">Rec</th>
                        <th className="py-2 px-2 text-right">Sold</th>
                        <th className="py-2 px-2 text-right">Phys Close</th>
                        <th className="py-2 px-2 text-right">Rate</th>
                        <th className="py-2 px-3 text-right">Sales Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedReport.airtimeLines.map((a) => (
                        <tr key={a.denominationId}>
                          <td className="py-2 px-3 font-semibold">{a.denominationLabel}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{a.openingCards}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{a.cardsReceived}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{a.cardsSold}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{a.isCounted ? a.physicalClosingCards : 'Not Counted'}</td>
                          <td className="py-2 px-2 text-right font-mono-tabular">{a.appliedRate.toFixed(2)}</td>
                          <td className="py-2 px-3 text-right font-mono-tabular font-semibold">{formatMoney(a.calculatedSales, a.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <input
                    placeholder="Approval note, rejection reason, or reopening reason (min 5 chars for Reject/Reopen)..."
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => exportDailyReportToExcel(selectedReport)}
                        className="px-3 py-2 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        Excel
                      </button>
                      <button
                        type="button"
                        onClick={() => exportDailyReportToPDF(selectedReport)}
                        className="px-3 py-2 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        PDF
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedReport.status === 'SUBMITTED' && (
                        <>
                          <button
                            type="button"
                            disabled={busy === 'reject'}
                            onClick={() => {
                              runTask('reject', () => rejectDailyReport(selectedReport.id, admin, actionReason), `Rejected ${selectedReport.id}.`);
                              setActionReason('');
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-medium rounded-lg cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy === 'approve'}
                            onClick={() => {
                              runTask('approve', () => approveAndLockDailyReport(selectedReport.id, admin, actionReason || 'Approved and carried forward'), `Approved, locked, and carried forward ${selectedReport.id}.`);
                              setActionReason('');
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium rounded-lg cursor-pointer"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            <span>Approve & Lock</span>
                          </button>
                        </>
                      )}
                      {(selectedReport.status === 'APPROVED' || selectedReport.locked) && (
                        <button
                          type="button"
                          disabled={busy === 'reopen'}
                          onClick={() => {
                            runTask('reopen', () => reopenDailyReport(selectedReport.id, admin, actionReason), `Reopened ${selectedReport.id} for controlled correction.`);
                            setActionReason('');
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white text-xs font-medium rounded-lg cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Controlled Reopen</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                Select a report from the queue to inspect and approve.
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SCREEN 14: REPORTS & EXPORTS (DAILY, WEEKLY, MONTHLY)
  // =========================================================================
  if (screen === 'reports-exports') {
    const weekStart = addDaysToBusinessDate(reportDate, -6);
    const periodReports = reports.filter((r) => {
      if (reportBranchFilter !== 'ALL' && r.branchId !== reportBranchFilter) return false;
      if (periodMode === 'DAILY') return r.businessDate === reportDate;
      if (periodMode === 'WEEKLY') return r.businessDate >= weekStart && r.businessDate <= reportDate;
      return r.businessDate.startsWith(reportMonth);
    });

    const periodMovements = movements.filter((m) => {
      if (reportBranchFilter !== 'ALL' && m.branchId !== reportBranchFilter) return false;
      if (periodMode === 'DAILY') return m.businessDate === reportDate;
      if (periodMode === 'WEEKLY') return m.businessDate >= weekStart && m.businessDate <= reportDate;
      return m.businessDate.startsWith(reportMonth);
    });

    const periodLabel =
      periodMode === 'DAILY'
        ? reportDate
        : periodMode === 'WEEKLY'
        ? `${weekStart}_to_${reportDate}`
        : reportMonth;

    const breakdown = buildPeriodBreakdown(periodReports);

    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Report Period</label>
              <div className="flex p-1 bg-slate-100 rounded-lg">
                {(['DAILY', 'WEEKLY', 'MONTHLY'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPeriodMode(m)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      periodMode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {m === 'DAILY' ? 'Daily' : m === 'WEEKLY' ? 'Weekly (7d)' : 'Monthly'}
                  </button>
                ))}
              </div>
            </div>

            {periodMode === 'MONTHLY' ? (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Month</label>
                <input type="month" value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {periodMode === 'WEEKLY' ? 'Week Ending' : 'Business Date'}
                </label>
                <input type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Branch Filter</label>
              <select value={reportBranchFilter} onChange={(e) => setReportBranchFilter(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg">
                <option value="ALL">All Branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportPeriodReportToExcel({ title: `DSASMS ${periodMode} REPORT`, periodLabel, reports: periodReports, movements: periodMovements })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Export Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={() => exportPeriodReportToCSV({ title: `DSASMS ${periodMode} REPORT`, periodLabel, reports: periodReports, movements: periodMovements })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 hover:bg-slate-50 text-xs font-medium rounded-lg cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => exportPeriodReportToPDF({ title: `DSASMS ${periodMode} REPORT`, periodLabel, reports: periodReports, movements: periodMovements })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
              Airtime Sales by Denomination ({periodLabel})
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Denomination</th>
                  <th className="py-2.5 px-3">Currency</th>
                  <th className="py-2.5 px-3 text-right">Cards Sold</th>
                  <th className="py-2.5 px-4 text-right">Calculated Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {breakdown.byDenomination.map((d) => (
                  <tr key={`${d.label}-${d.currency}`}>
                    <td className="py-2.5 px-4 font-semibold">{d.label}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{d.currency}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(d.cardsSold)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold">{formatMoney(d.salesTotal, d.currency)}</td>
                  </tr>
                ))}
                {breakdown.byDenomination.length === 0 && (
                  <tr><td colSpan={4} className="py-6 text-center text-slate-400">No airtime sales in this period.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
              Calculated Sales by Employee ({periodLabel})
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-3 text-right">Reports</th>
                  <th className="py-2.5 px-3 text-right">Cards</th>
                  <th className="py-2.5 px-3 text-right">ZiG Total</th>
                  <th className="py-2.5 px-4 text-right">USD Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {breakdown.byEmployee.map((e) => (
                  <tr key={e.employeeName}>
                    <td className="py-2.5 px-4 font-semibold">{e.employeeName}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{e.reportsCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{formatQty(e.cardsSold)}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{formatMoney(e.zigTotal, 'ZiG')}</td>
                    <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold">{formatMoney(e.usdTotal, 'USD')}</td>
                  </tr>
                ))}
                {breakdown.byEmployee.length === 0 && (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No reports in this period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Daily Breakdown Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Reconciliation Reports in Period ({periodReports.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Branch</th>
                  <th className="py-2.5 px-3">Shift</th>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3 text-right">Balanced</th>
                  <th className="py-2.5 px-3 text-right">Discrepancies</th>
                  <th className="py-2.5 px-3 text-right">Cards Sold</th>
                  <th className="py-2.5 px-3 text-right">ZiG Sales</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {periodReports.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono-tabular">{r.businessDate}</td>
                    <td className="py-2.5 px-3">{r.branchName}</td>
                    <td className="py-2.5 px-3">{r.shiftName}</td>
                    <td className="py-2.5 px-3">{r.leadEmployeeName}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{r.stockBalancedCount}/{r.totalStockProducts}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular text-red-700">{r.stockShortageCount + r.stockExcessCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{r.airtimeCardsSoldTotal}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{formatMoney(r.airtimeSalesTotalsByCurrency.ZiG ?? 0, 'ZiG')}</td>
                    <td className="py-2.5 px-4"><ReportStatusLabel status={r.status} locked={r.locked} /></td>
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
  // SCREEN 15: AUDIT LOGS
  // =========================================================================
  if (screen === 'audit-logs') {
    const q = auditSearch.trim().toLowerCase();
    const visibleLogs = auditLogs.filter(
      (l) =>
        !q ||
        l.actorName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        l.entityId.toLowerCase().includes(q)
    );

    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search audit logs by actor, action, record ID, or details..."
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            className="flex-1 text-sm focus:outline-none"
          />
          <span className="text-xs text-slate-500 font-mono-tabular">{visibleLogs.length} entries</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">Timestamp (Harare)</th>
                  <th className="py-3 px-3">Acting User</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Action</th>
                  <th className="py-3 px-3">Record ID</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">{formatHarareDateTime(log.createdAt)}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{log.actorName}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{log.actorRole}</td>
                    <td className="py-2.5 px-3 font-mono-tabular font-semibold text-blue-800">{log.action}</td>
                    <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{log.entityId}</td>
                    <td className="py-2.5 px-4 text-slate-700">{log.details}</td>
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
  // SCREEN 16: SYSTEM SETTINGS
  // =========================================================================
  return (
    <div className="max-w-2xl space-y-6">
      {renderNotice()}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-blue-700" />
          <h2 className="font-display text-lg font-semibold text-slate-900">System & Currency Settings</h2>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Organization / Company Name</label>
            <input
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Business Timezone</label>
              <input readOnly value="Africa/Harare (CAT)" className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-600" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Default Reporting Currency</label>
              <select
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value as CurrencyCode)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="ZiG">ZiG (Zimbabwe Gold)</option>
                <option value="USD">USD (US Dollar)</option>
              </select>
            </div>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <label className="flex items-start gap-2.5 text-xs text-slate-700">
              <input type="checkbox" checked={allowMixing} onChange={(e) => setAllowMixing(e.target.checked)} className="mt-0.5" />
              <span>
                <strong>Enable Explicit Multi-Currency Conversion Policy:</strong> When unchecked, USD and ZiG totals are strictly separated and never combined into a single monetary sum.
              </span>
            </label>
            {allowMixing && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Official USD to ZiG Policy Rate</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={usdToZig}
                  onChange={(e) => setUsdToZig(e.target.value)}
                  className="w-40 px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            disabled={busy === 'settings'}
            onClick={() =>
              runTask(
                'settings',
                () =>
                  updateSystemSettings(admin, {
                    companyName,
                    timezone: 'Africa/Harare',
                    defaultCurrency,
                    allowCurrencyMixing: allowMixing,
                    usdToZigRate: Number(usdToZig) || 26.5,
                  }),
                'Saved system settings.'
              )
            }
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg cursor-pointer"
          >
            <Save className="h-4 w-4" />
            <span>Save Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
}
