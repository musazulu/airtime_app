import { useMemo, useState } from 'react';
import Decimal from 'decimal.js';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AirtimeDenomination,
  Branch,
  DailyReport,
  Product,
  ReportStatus,
  Shift,
  StockMovement,
  UserProfile,
} from '../types/domain';
import { formatMoney } from '../lib/calculations';
import { ReportStatusLabel } from './StatusIndicator';

interface AdminDashboardProps {
  reports: DailyReport[];
  movements: StockMovement[];
  branches: Branch[];
  shifts: Shift[];
  products: Product[];
  denominations: AirtimeDenomination[];
  users: UserProfile[];
  onInspectReport: (report: DailyReport) => void;
}

export function AdminDashboard({
  reports,
  movements,
  branches,
  shifts,
  products,
  denominations,
  users,
  onInspectReport,
}: AdminDashboardProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [employeeFilter, setEmployeeFilter] = useState('ALL');
  const [productFilter, setProductFilter] = useState('ALL');
  const [denomFilter, setDenomFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ReportStatus>('ALL');

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (dateFrom && r.businessDate < dateFrom) return false;
      if (dateTo && r.businessDate > dateTo) return false;
      if (branchFilter !== 'ALL' && r.branchId !== branchFilter) return false;
      if (employeeFilter !== 'ALL' && r.leadEmployeeUid !== employeeFilter) return false;
      if (shiftFilter !== 'ALL' && r.shiftId !== shiftFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (productFilter !== 'ALL' && !r.stockLines.some((s) => s.productId === productFilter)) return false;
      if (denomFilter !== 'ALL' && !r.airtimeLines.some((a) => a.denominationId === denomFilter && a.cardsSold > 0)) return false;
      return true;
    });
  }, [reports, dateFrom, dateTo, branchFilter, employeeFilter, shiftFilter, statusFilter, productFilter, denomFilter]);

  const kpis = useMemo(() => {
    let totalCards = 0;
    let totalZig = new Decimal(0);
    let totalUsd = new Decimal(0);
    let shortages = 0;
    let excesses = 0;
    let pendingApprovals = 0;

    for (const r of filteredReports) {
      if (r.status === 'SUBMITTED') pendingApprovals += 1;
      shortages += r.stockShortageCount;
      excesses += r.stockExcessCount;

      const matchingAirtime = denomFilter === 'ALL'
        ? r.airtimeLines
        : r.airtimeLines.filter((a) => a.denominationId === denomFilter);

      for (const a of matchingAirtime) {
        totalCards += a.cardsSold;
        if (a.currency === 'ZiG') totalZig = totalZig.plus(a.calculatedSales);
        if (a.currency === 'USD') totalUsd = totalUsd.plus(a.calculatedSales);
      }
    }

    return {
      totalCards,
      totalZig: totalZig.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
      totalUsd: totalUsd.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
      shortages,
      excesses,
      pendingApprovals,
    };
  }, [filteredReports, denomFilter]);

  const dailyTrendData = useMemo(() => {
    const map = new Map<string, { date: string; zigSales: number; usdSales: number; cards: number }>();
    for (const r of [...filteredReports].reverse()) {
      const curr = map.get(r.businessDate) || { date: r.businessDate, zigSales: 0, usdSales: 0, cards: 0 };
      curr.zigSales = new Decimal(curr.zigSales).plus(r.airtimeSalesTotalsByCurrency.ZiG ?? 0).toNumber();
      curr.usdSales = new Decimal(curr.usdSales).plus(r.airtimeSalesTotalsByCurrency.USD ?? 0).toNumber();
      curr.cards += r.airtimeCardsSoldTotal;
      map.set(r.businessDate, curr);
    }
    return Array.from(map.values()).slice(-14);
  }, [filteredReports]);

  const salesByDenomData = useMemo(() => {
    const map = new Map<string, { name: string; sales: number; cards: number }>();
    for (const r of filteredReports) {
      for (const a of r.airtimeLines) {
        if (denomFilter !== 'ALL' && a.denominationId !== denomFilter) continue;
        const curr = map.get(a.denominationLabel) || { name: a.denominationLabel, sales: 0, cards: 0 };
        curr.sales = new Decimal(curr.sales).plus(a.calculatedSales).toNumber();
        curr.cards += a.cardsSold;
        map.set(a.denominationLabel, curr);
      }
    }
    return Array.from(map.values());
  }, [filteredReports, denomFilter]);

  const salesByBranchData = useMemo(() => {
    const map = new Map<string, { name: string; zigSales: number; cards: number }>();
    for (const r of filteredReports) {
      const curr = map.get(r.branchName) || { name: r.branchName, zigSales: 0, cards: 0 };
      curr.zigSales = new Decimal(curr.zigSales).plus(r.airtimeSalesTotalsByCurrency.ZiG ?? 0).toNumber();
      curr.cards += r.airtimeCardsSoldTotal;
      map.set(r.branchName, curr);
    }
    return Array.from(map.values());
  }, [filteredReports]);

  const employeeActivity = useMemo(() => {
    const map = new Map<string, { name: string; reports: number; cards: number; zig: number; discrepancies: number }>();
    for (const r of filteredReports) {
      const curr = map.get(r.leadEmployeeName) || { name: r.leadEmployeeName, reports: 0, cards: 0, zig: 0, discrepancies: 0 };
      curr.reports += 1;
      curr.cards += r.airtimeCardsSoldTotal;
      curr.zig = new Decimal(curr.zig).plus(r.airtimeSalesTotalsByCurrency.ZiG ?? 0).toNumber();
      if (r.hasDiscrepancy) curr.discrepancies += 1;
      map.set(r.leadEmployeeName, curr);
    }
    return Array.from(map.values()).sort((a, b) => b.zig - a.zig);
  }, [filteredReports]);

  const filteredMovements = useMemo(() => {
    return movements
      .filter((m) => {
        if (branchFilter !== 'ALL' && m.branchId !== branchFilter) return false;
        if (productFilter !== 'ALL' && m.productId !== productFilter) return false;
        if (dateFrom && m.businessDate < dateFrom) return false;
        if (dateTo && m.businessDate > dateTo) return false;
        return true;
      })
      .slice(0, 15);
  }, [movements, branchFilter, productFilter, dateFrom, dateTo]);

  return (
    <div className="space-y-6">
      {/* Multi-Criteria Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg" />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Branch</label>
          <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
            <option value="ALL">All Branches</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Employee</label>
          <select value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
            <option value="ALL">All Employees</option>
            {users.map((u) => <option key={u.uid} value={u.uid}>{u.fullName}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Product</label>
          <select value={productFilter} onChange={(e) => setProductFilter(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
            <option value="ALL">All Products</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Denomination</label>
          <select value={denomFilter} onChange={(e) => setDenomFilter(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
            <option value="ALL">All Airtime</option>
            {denominations.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Shift</label>
          <select value={shiftFilter} onChange={(e) => setShiftFilter(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
            <option value="ALL">All Shifts</option>
            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Status</label>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ReportStatus)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg">
            <option value="ALL">All Statuses</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="DRAFT">Draft</option>
          </select>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Airtime Sales (ZiG)</div>
          <div className="font-mono-tabular text-xl font-bold text-slate-900 mt-1">{formatMoney(kpis.totalZig, 'ZiG')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Airtime Sales (USD)</div>
          <div className="font-mono-tabular text-xl font-bold text-slate-900 mt-1">{formatMoney(kpis.totalUsd, 'USD')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Cards Sold</div>
          <div className="font-mono-tabular text-xl font-bold text-blue-700 mt-1">{kpis.totalCards.toLocaleString()}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Shortages / Excesses</div>
          <div className="font-mono-tabular text-xl font-bold mt-1">
            <span className="text-red-700">{kpis.shortages}</span>
            <span className="text-slate-300 mx-1">/</span>
            <span className="text-amber-700">{kpis.excesses}</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Approvals</div>
          <div className="font-mono-tabular text-xl font-bold text-blue-700 mt-1">{kpis.pendingApprovals}</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-4">Daily Airtime Sales Trend (ZiG)</h3>
          <div className="h-64">
            {dailyTrendData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">No sales data matches the selected filters yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailyTrendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="zigSales" name="ZiG Sales" stroke="#1d4ed8" fill="#dbeafe" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-4">Sales by Denomination</h3>
          <div className="h-64">
            {salesByDenomData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">No denomination data yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesByDenomData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="sales" name="Calculated Sales" fill="#1e40af" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Branch Sales & Employee Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-4">Sales by Branch</h3>
          <div className="h-56">
            {salesByBranchData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">No branch report data yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesByBranchData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="zigSales" name="ZiG Sales" fill="#0f172a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Sales & Activity by Employee
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-3 text-right">Reports</th>
                  <th className="py-2.5 px-3 text-right">Cards Sold</th>
                  <th className="py-2.5 px-3 text-right">ZiG Sales</th>
                  <th className="py-2.5 px-4 text-right">Discrepancies</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employeeActivity.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">No employee submissions recorded.</td>
                  </tr>
                ) : (
                  employeeActivity.map((e) => (
                    <tr key={e.name}>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{e.name}</td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular">{e.reports}</td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular">{e.cards.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{formatMoney(e.zig, 'ZiG')}</td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-amber-700">{e.discrepancies}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Recent Reports & Recent Stock Movements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Recent Reconciliation Reports
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Branch</th>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReports.slice(0, 10).map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono-tabular">{r.businessDate}</td>
                    <td className="py-2.5 px-3">{r.branchName}</td>
                    <td className="py-2.5 px-3">{r.leadEmployeeName}</td>
                    <td className="py-2.5 px-3"><ReportStatusLabel status={r.status} locked={r.locked} /></td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectReport(r)}
                        className="text-blue-700 font-semibold hover:underline cursor-pointer"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredReports.length === 0 && (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No reports match filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Recent Stock Movements
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3 text-right">Delta</th>
                  <th className="py-2.5 px-4">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMovements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 font-mono-tabular">{m.businessDate}</td>
                    <td className="py-2.5 px-3 font-mono-tabular font-semibold">{m.productCode}</td>
                    <td className="py-2.5 px-3 text-slate-600">{m.movementType}</td>
                    <td className={`py-2.5 px-3 text-right font-mono-tabular font-semibold ${m.signedDelta < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {m.signedDelta > 0 ? `+${m.signedDelta}` : m.signedDelta}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 truncate max-w-[120px]">{m.employeeName}</td>
                  </tr>
                ))}
                {filteredMovements.length === 0 && (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No stock movements recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
