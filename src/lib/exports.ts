import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import Decimal from 'decimal.js';
import { DailyReport, StockMovement } from '../types/domain';
import { formatMoney, formatQty } from './calculations';
import { formatHarareDateTime } from './timezone';

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportDailyReportToExcel(report: DailyReport): void {
  const wb = XLSX.utils.book_new();

  const headerRows = [
    ['DAILY STOCK & AIRTIME RECONCILIATION REPORT'],
    ['Business Date', report.businessDate, 'Branch', report.branchName],
    ['Employee on Duty', report.leadEmployeeName, 'Shift', report.shiftName],
    ['Status', report.status, 'Submitted At', formatHarareDateTime(report.submittedAt)],
    ['Approved By', report.approvedByName || 'Pending', 'Discrepancy Note', report.discrepancyExplanation || 'None'],
    [],
    ['STOCK RECONCILIATION'],
    ['Product Code', 'Product Name', 'Opening', 'Received', 'Available', 'Sold', 'Expected Closing', 'Actual Closing', 'Variance', 'Status'],
    ...report.stockLines.map((s) => [
      s.productCode,
      s.productName,
      s.openingStock,
      s.stockReceived,
      s.totalAvailable,
      s.totalSales,
      s.expectedClosing,
      s.isCounted && s.actualStock !== null ? s.actualStock : 'Not Counted',
      s.isCounted && s.variance !== null ? s.variance : 'N/A',
      s.varianceStatus,
    ]),
    [],
    ['AIRTIME SALES & CARD STOCK RECONCILIATION'],
    ['Denomination', 'Currency', 'Opening Cards', 'Received', 'Available', 'Sold', 'Expected Closing', 'Physical Closing', 'Variance', 'Applied Rate', 'Calculated Sales', 'Status'],
    ...report.airtimeLines.map((a) => [
      a.denominationLabel,
      a.currency,
      a.openingCards,
      a.cardsReceived,
      a.totalAvailableCards,
      a.cardsSold,
      a.expectedClosingCards,
      a.isCounted && a.physicalClosingCards !== null ? a.physicalClosingCards : 'Not Counted',
      a.isCounted && a.variance !== null ? a.variance : 'N/A',
      a.appliedRate,
      a.calculatedSales,
      a.varianceStatus,
    ]),
    [],
    ['SUMMARY TOTALS BY CURRENCY'],
    ['Total Airtime Cards Sold', report.airtimeCardsSoldTotal],
    ['Total ZiG Sales', report.airtimeSalesTotalsByCurrency.ZiG ?? 0],
    ['Total USD Sales', report.airtimeSalesTotalsByCurrency.USD ?? 0],
  ];

  const ws = XLSX.utils.aoa_to_sheet(headerRows);
  ws['!cols'] = [
    { wch: 18 }, { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
    { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Daily Report');
  XLSX.writeFile(wb, `DSASMS_Daily_${report.branchName.replace(/\s+/g, '_')}_${report.businessDate}_${report.shiftName.replace(/\s+/g, '_')}.xlsx`);
}

export function exportDailyReportToCSV(report: DailyReport): void {
  const lines: string[] = [];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

  lines.push(['DSASMS DAILY RECONCILIATION REPORT', report.businessDate, report.branchName, report.shiftName, report.leadEmployeeName, report.status].map(esc).join(','));
  lines.push('');
  lines.push(['SECTION', 'Code / Denomination', 'Opening', 'Received', 'Available', 'Sold', 'Expected Closing', 'Actual Closing', 'Variance', 'Applied Rate', 'Calculated Sales', 'Currency', 'Status'].map(esc).join(','));

  for (const s of report.stockLines) {
    lines.push([
      'STOCK', s.productCode, s.openingStock, s.stockReceived, s.totalAvailable, s.totalSales,
      s.expectedClosing, s.isCounted && s.actualStock !== null ? s.actualStock : 'Not Counted',
      s.isCounted && s.variance !== null ? s.variance : 'N/A', '', '', '', s.varianceStatus,
    ].map(esc).join(','));
  }

  for (const a of report.airtimeLines) {
    lines.push([
      'AIRTIME', a.denominationLabel, a.openingCards, a.cardsReceived, a.totalAvailableCards, a.cardsSold,
      a.expectedClosingCards, a.isCounted && a.physicalClosingCards !== null ? a.physicalClosingCards : 'Not Counted',
      a.isCounted && a.variance !== null ? a.variance : 'N/A', a.appliedRate.toFixed(2), a.calculatedSales.toFixed(2), a.currency, a.varianceStatus,
    ].map(esc).join(','));
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `DSASMS_Daily_${report.businessDate}_${report.branchName.replace(/\s+/g, '_')}.csv`);
}

export function exportDailyReportToPDF(report: DailyReport): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(14);
  doc.text('DSASMS — Daily Stock & Airtime Reconciliation Report', 40, 38);
  doc.setFontSize(9.5);
  doc.text(
    `Date: ${report.businessDate}  |  Branch: ${report.branchName}  |  Shift: ${report.shiftName}  |  Employee: ${report.leadEmployeeName}  |  Status: ${report.status}`,
    40,
    56
  );
  if (report.discrepancyExplanation) {
    doc.text(`Discrepancy Explanation: ${report.discrepancyExplanation}`, 40, 72);
  }

  autoTable(doc, {
    startY: report.discrepancyExplanation ? 86 : 72,
    head: [['Product Code', 'Opening', 'Received', 'Available', 'Sold', 'Expected', 'Actual', 'Variance', 'Status']],
    body: report.stockLines.map((s) => [
      s.productCode,
      formatQty(s.openingStock),
      formatQty(s.stockReceived),
      formatQty(s.totalAvailable),
      formatQty(s.totalSales),
      formatQty(s.expectedClosing),
      s.isCounted ? formatQty(s.actualStock) : 'Not Counted',
      s.isCounted && s.variance !== null ? String(s.variance) : 'N/A',
      s.varianceStatus,
    ]),
    styles: { fontSize: 8.5, cellPadding: 4 },
    headStyles: { fillColor: [30, 64, 175] },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220;

  autoTable(doc, {
    startY: finalY + 18,
    head: [['Denomination', 'Open Cards', 'Received', 'Sold', 'Exp Close', 'Phys Close', 'Variance', 'Rate', 'Calculated Sales']],
    body: report.airtimeLines.map((a) => [
      a.denominationLabel,
      formatQty(a.openingCards),
      formatQty(a.cardsReceived),
      formatQty(a.cardsSold),
      formatQty(a.expectedClosingCards),
      a.isCounted ? formatQty(a.physicalClosingCards) : 'Not Counted',
      a.isCounted && a.variance !== null ? String(a.variance) : 'N/A',
      a.appliedRate.toFixed(2),
      formatMoney(a.calculatedSales, a.currency),
    ]),
    styles: { fontSize: 8.5, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const afterAirtimeY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 360;
  doc.setFontSize(10);
  doc.text(
    `Totals: ${report.airtimeCardsSoldTotal.toLocaleString()} cards sold  |  ZiG: ${formatMoney(report.airtimeSalesTotalsByCurrency.ZiG ?? 0, 'ZiG')}  |  USD: ${formatMoney(report.airtimeSalesTotalsByCurrency.USD ?? 0, 'USD')}`,
    40,
    afterAirtimeY + 22
  );

  doc.save(`DSASMS_Daily_${report.businessDate}_${report.branchName.replace(/\s+/g, '_')}.pdf`);
}

export interface PeriodReportSummary {
  title: string;
  periodLabel: string;
  reports: DailyReport[];
  movements: StockMovement[];
}

export function buildPeriodBreakdown(reports: DailyReport[]) {
  const byDenom = new Map<string, { label: string; currency: 'USD' | 'ZiG'; cardsSold: number; salesTotal: Decimal }>();
  const byEmployee = new Map<string, { employeeName: string; reportsCount: number; cardsSold: number; zigTotal: Decimal; usdTotal: Decimal }>();

  for (const r of reports) {
    const emp = byEmployee.get(r.leadEmployeeName) ?? {
      employeeName: r.leadEmployeeName,
      reportsCount: 0,
      cardsSold: 0,
      zigTotal: new Decimal(0),
      usdTotal: new Decimal(0),
    };
    emp.reportsCount += 1;
    emp.cardsSold += r.airtimeCardsSoldTotal;
    emp.zigTotal = emp.zigTotal.plus(r.airtimeSalesTotalsByCurrency.ZiG ?? 0);
    emp.usdTotal = emp.usdTotal.plus(r.airtimeSalesTotalsByCurrency.USD ?? 0);
    byEmployee.set(r.leadEmployeeName, emp);

    for (const a of r.airtimeLines) {
      const key = `${a.denominationLabel}__${a.currency}`;
      const existing = byDenom.get(key) ?? {
        label: a.denominationLabel,
        currency: a.currency,
        cardsSold: 0,
        salesTotal: new Decimal(0),
      };
      existing.cardsSold += a.cardsSold;
      existing.salesTotal = existing.salesTotal.plus(a.calculatedSales);
      byDenom.set(key, existing);
    }
  }

  return {
    byDenomination: Array.from(byDenom.values()).map((d) => ({
      ...d,
      salesTotal: d.salesTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    })),
    byEmployee: Array.from(byEmployee.values()).map((e) => ({
      ...e,
      zigTotal: e.zigTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
      usdTotal: e.usdTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    })),
  };
}

export function exportPeriodReportToExcel(summary: PeriodReportSummary): void {
  const wb = XLSX.utils.book_new();
  const breakdown = buildPeriodBreakdown(summary.reports);

  const dailySheetData = [
    [summary.title, summary.periodLabel],
    [],
    ['Date', 'Branch', 'Shift', 'Employee', 'Status', 'Balanced Items', 'Shortages', 'Excesses', 'Cards Sold', 'ZiG Sales', 'USD Sales'],
    ...summary.reports.map((r) => [
      r.businessDate,
      r.branchName,
      r.shiftName,
      r.leadEmployeeName,
      r.status,
      r.stockBalancedCount,
      r.stockShortageCount,
      r.stockExcessCount,
      r.airtimeCardsSoldTotal,
      r.airtimeSalesTotalsByCurrency.ZiG ?? 0,
      r.airtimeSalesTotalsByCurrency.USD ?? 0,
    ]),
  ];
  const wsDaily = XLSX.utils.aoa_to_sheet(dailySheetData);
  wsDaily['!cols'] = [{ wch: 12 }, { wch: 20 }, { wch: 16 }, { wch: 22 }, { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsDaily, 'Daily Breakdown');

  const denomSheetData = [
    ['Denomination', 'Currency', 'Total Cards Sold', 'Total Calculated Sales'],
    ...breakdown.byDenomination.map((d) => [d.label, d.currency, d.cardsSold, d.salesTotal]),
  ];
  const wsDenom = XLSX.utils.aoa_to_sheet(denomSheetData);
  wsDenom['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 16 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsDenom, 'By Denomination');

  const empSheetData = [
    ['Employee', 'Reports Count', 'Total Cards Sold', 'ZiG Sales', 'USD Sales'],
    ...breakdown.byEmployee.map((e) => [e.employeeName, e.reportsCount, e.cardsSold, e.zigTotal, e.usdTotal]),
  ];
  const wsEmp = XLSX.utils.aoa_to_sheet(empSheetData);
  wsEmp['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsEmp, 'By Employee');

  const movSheetData = [
    ['Business Date', 'Branch', 'Product Code', 'Movement Type', 'Quantity', 'Signed Delta', 'Reference', 'Employee'],
    ...summary.movements.map((m) => [
      m.businessDate,
      m.branchName || m.branchId,
      m.productCode,
      m.movementType,
      m.quantity,
      m.signedDelta,
      m.reference || '',
      m.employeeName,
    ]),
  ];
  const wsMov = XLSX.utils.aoa_to_sheet(movSheetData);
  wsMov['!cols'] = [{ wch: 14 }, { wch: 20 }, { wch: 16 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 20 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsMov, 'Stock Movements');

  XLSX.writeFile(wb, `DSASMS_${summary.periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`);
}

export function exportPeriodReportToCSV(summary: PeriodReportSummary): void {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [
    ['Date', 'Branch', 'Shift', 'Employee', 'Status', 'Stock Balanced', 'Shortages', 'Excesses', 'Cards Sold', 'ZiG Sales', 'USD Sales'].map(esc).join(','),
    ...summary.reports.map((r) =>
      [
        r.businessDate,
        r.branchName,
        r.shiftName,
        r.leadEmployeeName,
        r.status,
        r.stockBalancedCount,
        r.stockShortageCount,
        r.stockExcessCount,
        r.airtimeCardsSoldTotal,
        (r.airtimeSalesTotalsByCurrency.ZiG ?? 0).toFixed(2),
        (r.airtimeSalesTotalsByCurrency.USD ?? 0).toFixed(2),
      ]
        .map(esc)
        .join(',')
    ),
  ];
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `DSASMS_${summary.periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`);
}

export function exportPeriodReportToPDF(summary: PeriodReportSummary): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const breakdown = buildPeriodBreakdown(summary.reports);

  doc.setFontSize(14);
  doc.text(`${summary.title} — ${summary.periodLabel}`, 40, 38);

  autoTable(doc, {
    startY: 54,
    head: [['Date', 'Branch', 'Shift', 'Employee', 'Status', 'Balanced', 'Shortage', 'Excess', 'Cards', 'ZiG Sales', 'USD Sales']],
    body: summary.reports.map((r) => [
      r.businessDate,
      r.branchName,
      r.shiftName,
      r.leadEmployeeName,
      r.status,
      String(r.stockBalancedCount),
      String(r.stockShortageCount),
      String(r.stockExcessCount),
      String(r.airtimeCardsSoldTotal),
      formatMoney(r.airtimeSalesTotalsByCurrency.ZiG ?? 0, 'ZiG'),
      formatMoney(r.airtimeSalesTotalsByCurrency.USD ?? 0, 'USD'),
    ]),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [30, 64, 175] },
  });

  const y1 = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220;
  autoTable(doc, {
    startY: y1 + 16,
    head: [['Denomination', 'Currency', 'Total Cards Sold', 'Calculated Sales']],
    body: breakdown.byDenomination.map((d) => [d.label, d.currency, formatQty(d.cardsSold), formatMoney(d.salesTotal, d.currency)]),
    styles: { fontSize: 8.5, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  doc.save(`DSASMS_${summary.periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
}
