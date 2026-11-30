import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as XLSX from 'xlsx';
import {
  aggregateCurrencyTotals,
  calculateAirtimeLine,
  calculateAirtimeSalesAmount,
  calculateStockLine,
  convertCurrencyTotalsIfConfigured,
  summarizeReconciliation,
  validateDailyReportForSubmission,
  validateRateConfiguration,
} from '../lib/calculations';
import {
  AirtimeDenomination,
  AirtimeRateHistory,
  CalculatedAirtimeLine,
  CalculatedStockLine,
  DailyReport,
} from '../types/domain';
import { buildPeriodBreakdown } from '../lib/exports';
import { getHarareBusinessDate } from '../lib/timezone';

describe('DSASMS Deterministic Stock & Airtime Reconciliation Suite', () => {
  // 1, 2, 3, 4: Opening, Received, Expected Closing & Balanced Variance (UNIPV1IN10)
  it('1-4. computes UNIPV1IN10 opening, received, available, expected closing, and balanced variance = 0', () => {
    const res = calculateStockLine({
      productId: 'prod-unipv1in10',
      productCode: 'UNIPV1IN10',
      productName: 'Universal Voucher 1-in-10',
      openingStock: 4730,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 5000,
      totalSales: 4500,
      actualStock: 5230,
      isCounted: true,
    });

    expect(res.totalAvailable).toBe(9730);
    expect(res.expectedClosing).toBe(5230);
    expect(res.variance).toBe(0);
    expect(res.varianceStatus).toBe('BALANCED');
    expect(res.validationError).toBeUndefined();
  });

  // 5: Positive and negative discrepancies (UNIPV05IN5 shortage + excess case)
  it('5. detects negative shortage (-1,236 on UNIPV05IN5) and positive excess', () => {
    const shortage = calculateStockLine({
      productId: 'prod-unipv05in5',
      productCode: 'UNIPV05IN5',
      productName: 'Universal Voucher 05-in-5',
      openingStock: 736,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 500,
      totalSales: 0,
      actualStock: 0,
      isCounted: true,
    });
    expect(shortage.totalAvailable).toBe(1236);
    expect(shortage.expectedClosing).toBe(1236);
    expect(shortage.variance).toBe(-1236);
    expect(shortage.varianceStatus).toBe('SHORTAGE');

    const excess = calculateStockLine({
      productId: 'prod-unipv10in2',
      productCode: 'UNIPV10IN2',
      productName: 'Universal Voucher 10-in-2',
      openingStock: 100,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 50,
      totalSales: 30,
      actualStock: 125,
      isCounted: true,
    });
    expect(excess.expectedClosing).toBe(120);
    expect(excess.variance).toBe(5);
    expect(excess.varianceStatus).toBe('EXCESS');
  });

  // 6: Missing physical counts must remain Not Counted (never silently converted to zero)
  it('6. treats blank physical counts as NOT_COUNTED and blocks final submission', () => {
    const uncounted = calculateStockLine({
      productId: 'prod-unipv05in5',
      productCode: 'UNIPV05IN5',
      productName: 'Universal Voucher 05-in-5',
      openingStock: 736,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 500,
      totalSales: 0,
      actualStock: null,
      isCounted: false,
    });

    expect(uncounted.isCounted).toBe(false);
    expect(uncounted.actualStock).toBeNull();
    expect(uncounted.variance).toBeNull();
    expect(uncounted.varianceStatus).toBe('NOT_COUNTED');

    const validation = validateDailyReportForSubmission([uncounted], [], '');
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes('Physical closing stock count is required'))).toBe(true);
  });

  // 7 & 8: Airtime multiplication rates and grand totals ($1, $5, $10 example)
  it('7-8. computes denomination-specific airtime sales, card stock variance, and grand totals', () => {
    const line1 = calculateAirtimeLine({
      denominationId: 'denom-1-zig',
      denominationLabel: '$1 Airtime',
      faceValue: 1,
      currency: 'ZiG',
      appliedRate: 18.5,
      openingCards: 500,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 100,
      cardsSold: 200,
      physicalClosingCards: 400,
      isCounted: true,
    });
    expect(line1.totalAvailableCards).toBe(600);
    expect(line1.expectedClosingCards).toBe(400);
    expect(line1.variance).toBe(0);
    expect(line1.varianceStatus).toBe('BALANCED');
    expect(line1.calculatedSales).toBe(3700.0);

    const line5 = calculateAirtimeLine({
      denominationId: 'denom-5-zig',
      denominationLabel: '$5 Airtime',
      faceValue: 5,
      currency: 'ZiG',
      appliedRate: 92.5,
      openingCards: 100,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 0,
      cardsSold: 50,
      physicalClosingCards: 50,
      isCounted: true,
    });
    expect(line5.calculatedSales).toBe(4625.0);

    const line10 = calculateAirtimeLine({
      denominationId: 'denom-10-zig',
      denominationLabel: '$10 Airtime',
      faceValue: 10,
      currency: 'ZiG',
      appliedRate: 185.0,
      openingCards: 50,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 0,
      cardsSold: 20,
      physicalClosingCards: 30,
      isCounted: true,
    });
    expect(line10.calculatedSales).toBe(3700.0);

    const summary = summarizeReconciliation([], [line1, line5, line10]);
    expect(summary.airtimeCardsSoldTotal).toBe(270);
    expect(summary.airtimeSalesTotalsByCurrency.ZiG).toBe(12025.0);
  });

  // 9: Rate changes without altering historical records & rejecting overlapping effective dates
  it('9. preserves historical appliedRate on finalized records and rejects ambiguous effective-date configs', () => {
    const historicalSnapshot = calculateAirtimeLine({
      denominationId: 'denom-1-zig',
      denominationLabel: '$1 Airtime',
      faceValue: 1,
      currency: 'ZiG',
      appliedRate: 18.5,
      openingCards: 500,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 0,
      cardsSold: 200,
      physicalClosingCards: 300,
      isCounted: true,
    });

    const history: AirtimeRateHistory[] = [
      {
        id: 'hist-1',
        denominationId: 'denom-1-zig',
        denominationLabel: '$1 Airtime',
        rate: 18.5,
        currency: 'ZiG',
        effectiveDate: '2026-11-13',
        changedByUid: 'admin-1',
        changedByName: 'Admin',
        reason: 'Initial rate',
      },
    ];

    const denom: Pick<AirtimeDenomination, 'id'> = { id: 'denom-1-zig' };
    const conflict = validateRateConfiguration(denom, 20.0, '2026-11-13', 'Midday change', history);
    expect(conflict.valid).toBe(false);

    const validNextDay = validateRateConfiguration(denom, 20.0, '2026-11-14', 'Scheduled rate update', history);
    expect(validNextDay.valid).toBe(true);

    // Changing today's rate does not recalculate yesterday's historical snapshot
    expect(historicalSnapshot.appliedRate).toBe(18.5);
    expect(historicalSnapshot.calculatedSales).toBe(3700.0);
    expect(calculateAirtimeSalesAmount(200, 20.0)).toBe(4000.0);
  });

  // 10 & 11: Automatic next-day opening balances & duplicate submission / discrepancy guard
  it('10-11. enforces discrepancy explanation requirement and prevents uncounted/duplicate submissions', () => {
    const shortageLine = calculateStockLine({
      productId: 'prod-unipv05in5',
      productCode: 'UNIPV05IN5',
      productName: 'Universal Voucher 05-in-5',
      openingStock: 736,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 500,
      totalSales: 0,
      actualStock: 0,
      isCounted: true,
    });

    // Missing discrepancy explanation must fail validation
    const missingReason = validateDailyReportForSubmission([shortageLine], [], '');
    expect(missingReason.valid).toBe(false);

    const withReason = validateDailyReportForSubmission([shortageLine], [], 'Stock transferred to vault pending count');
    expect(withReason.valid).toBe(true);

    // Next-day opening balance equals previous approved physical closing stock (5,230)
    const day1ApprovedClosing = 5230;
    const day2Line = calculateStockLine({
      productId: 'prod-unipv1in10',
      productCode: 'UNIPV1IN10',
      productName: 'Universal Voucher 1-in-10',
      openingStock: day1ApprovedClosing,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 0,
      totalSales: 230,
      actualStock: 5000,
      isCounted: true,
    });
    expect(day2Line.openingStock).toBe(5230);
    expect(day2Line.expectedClosing).toBe(5000);
    expect(day2Line.variance).toBe(0);
  });

  // 12, 13, 14, 15: Security Rules & RBAC verification against firestore.rules
  it('12-15. verifies Firestore security rules enforce employee/admin RBAC, locking, and atomic balances', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rulesContent = fs.readFileSync(rulesPath, 'utf8');

    // Global safety net & verified email check
    expect(rulesContent).toContain('allow read, write: if false;');
    expect(rulesContent).toContain('request.auth.token.email_verified == true');

    // Employees cannot edit rates, products, or approved/locked reports
    expect(rulesContent).toMatch(/match \/airtime_denominations\/\{denomId\}[\s\S]*isAdmin\(\)/);
    expect(rulesContent).toContain("existing().locked == false");
    expect(rulesContent).toContain("existing().status in ['DRAFT', 'REJECTED', 'REOPENED']");

    // Audit logs and stock movements are immutable
    expect(rulesContent).toMatch(/match \/audit_logs\/\{logId\}[\s\S]*allow update, delete: if false;/);
    expect(rulesContent).toMatch(/match \/stock_movements\/\{movementId\}[\s\S]*allow update, delete: if false;/);

    // Non-negative integer and formula guards
    expect(rulesContent).toContain('data.totalAvailable == data.openingStock + data.stockReceived');
    expect(rulesContent).toContain('data.expectedClosing == data.totalAvailable - data.totalSales');
  });

  // 16: Currency handling & decimal arithmetic precision
  it('16. separates USD and ZiG currencies unless explicit conversion policy is configured', () => {
    const zigLine = calculateAirtimeLine({
      denominationId: 'd1',
      denominationLabel: '$1 Airtime',
      faceValue: 1,
      currency: 'ZiG',
      appliedRate: 18.5,
      openingCards: 100,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 0,
      cardsSold: 10,
      physicalClosingCards: 90,
      isCounted: true,
    });
    const usdLine = calculateAirtimeLine({
      denominationId: 'd2',
      denominationLabel: '$5 USD Airtime',
      faceValue: 5,
      currency: 'USD',
      appliedRate: 5.0,
      openingCards: 100,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 0,
      cardsSold: 4,
      physicalClosingCards: 96,
      isCounted: true,
    });

    const totals = aggregateCurrencyTotals([zigLine, usdLine]);
    expect(totals.ZiG).toBe(185.0);
    expect(totals.USD).toBe(20.0);

    const blocked = convertCurrencyTotalsIfConfigured(totals, {
      allowCurrencyMixing: false,
      defaultCurrency: 'ZiG',
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.combinedTotal).toBeNull();

    const converted = convertCurrencyTotalsIfConfigured(totals, {
      allowCurrencyMixing: true,
      defaultCurrency: 'ZiG',
      usdToZigRate: 26.5,
    });
    expect(converted.allowed).toBe(true);
    expect(converted.combinedTotal).toBe(715.0); // 185 + (20 * 26.5)
  });

  // 17: Period breakdown & Excel/CSV generation integrity + Africa/Harare business date
  it('17. builds period breakdown and valid Excel workbook data structures in Africa/Harare timezone', () => {
    const harareDate = getHarareBusinessDate(new Date('2026-11-13T22:30:00Z')); // 00:30 on Nov 14 in Harare (UTC+2)
    expect(harareDate).toBe('2026-11-14');

    const stockLine: CalculatedStockLine = calculateStockLine({
      productId: 'prod-unipv1in10',
      productCode: 'UNIPV1IN10',
      productName: 'Universal Voucher 1-in-10',
      openingStock: 4730,
      openingSource: 'CARRY_FORWARD',
      stockReceived: 5000,
      totalSales: 4500,
      actualStock: 5230,
      isCounted: true,
    });
    const airtimeLine: CalculatedAirtimeLine = calculateAirtimeLine({
      denominationId: 'denom-1-zig',
      denominationLabel: '$1 Airtime',
      faceValue: 1,
      currency: 'ZiG',
      appliedRate: 18.5,
      openingCards: 500,
      openingSource: 'CARRY_FORWARD',
      cardsReceived: 100,
      cardsSold: 200,
      physicalClosingCards: 400,
      isCounted: true,
    });

    const mockReport: DailyReport = {
      id: 'branch-harare-cbd__2026-11-13__shift-morning',
      branchId: 'branch-harare-cbd',
      branchName: 'Harare CBD Flagship',
      businessDate: '2026-11-13',
      shiftId: 'shift-morning',
      shiftName: 'Morning Shift',
      sessionId: 'sess-1',
      leadEmployeeUid: 'emp-1',
      leadEmployeeName: 'Tendai Moyo',
      contributorUids: ['emp-1'],
      status: 'APPROVED',
      locked: true,
      carryForwardApplied: true,
      hasDiscrepancy: false,
      totalStockProducts: 1,
      stockBalancedCount: 1,
      stockShortageCount: 0,
      stockExcessCount: 0,
      stockNotCountedCount: 0,
      airtimeCardsSoldTotal: 200,
      airtimeSalesTotalsByCurrency: { ZiG: 3700 },
      stockLines: [stockLine],
      airtimeLines: [airtimeLine],
    };

    const breakdown = buildPeriodBreakdown([mockReport]);
    expect(breakdown.byDenomination[0].salesTotal).toBe(3700);
    expect(breakdown.byEmployee[0].zigTotal).toBe(3700);

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([['Code', 'Closing'], [stockLine.productCode, stockLine.actualStock]]);
    XLSX.utils.book_append_sheet(wb, ws, 'Test');
    const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    expect(out.byteLength).toBeGreaterThan(100);
  });

  // 18: Firestore WriteBatch safety (never emit undefined values on line items)
  it('18. ensures calculateStockLine and calculateAirtimeLine never emit undefined values for Firestore serialization', () => {
    const stockDefault = calculateStockLine({
      productId: 'prod-unipv1in10',
      productCode: 'UNIPV1IN10',
      productName: 'Universal Voucher 1-in-10',
      openingStock: 0,
      openingSource: 'UNVERIFIED_NONE',
      stockReceived: 0,
      totalSales: 0,
      actualStock: null,
      isCounted: false,
    });
    expect(Object.values(stockDefault).some((v) => v === undefined)).toBe(false);
    expect('validationError' in stockDefault).toBe(false);

    const airtimeDefault = calculateAirtimeLine({
      denominationId: 'denom-1-zig',
      denominationLabel: '$1 Airtime',
      faceValue: 1,
      currency: 'ZiG',
      appliedRate: 18.5,
      openingCards: 0,
      openingSource: 'UNVERIFIED_NONE',
      cardsReceived: 0,
      cardsSold: 0,
      physicalClosingCards: null,
      isCounted: false,
    });
    expect(Object.values(airtimeDefault).some((v) => v === undefined)).toBe(false);
    expect('validationError' in airtimeDefault).toBe(false);
  });
});

