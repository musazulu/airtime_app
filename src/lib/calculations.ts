import Decimal from 'decimal.js';
import {
  AirtimeDenomination,
  AirtimeLineInput,
  AirtimeRateHistory,
  CalculatedAirtimeLine,
  CalculatedStockLine,
  CurrencyCode,
  CurrencyTotalsMap,
  StockLineInput,
  SystemSettings,
  VarianceStatus,
} from '../types/domain';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export function isValidNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

export function parseNonNegativeIntInput(raw: string): { valid: boolean; value: number | null; empty: boolean } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { valid: true, value: null, empty: true };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { valid: false, value: null, empty: false };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 100000000) {
    return { valid: false, value: null, empty: false };
  }
  return { valid: true, value: parsed, empty: false };
}

export function computeVarianceStatus(variance: number | null, isCounted: boolean): VarianceStatus {
  if (!isCounted || variance === null) return 'NOT_COUNTED';
  if (variance === 0) return 'BALANCED';
  if (variance < 0) return 'SHORTAGE';
  return 'EXCESS';
}

export function calculateStockLine(
  input: StockLineInput,
  allowNegativeException = false
): CalculatedStockLine {
  const openingStock = isValidNonNegativeInteger(input.openingStock) ? input.openingStock : 0;
  const stockReceived = isValidNonNegativeInteger(input.stockReceived) ? input.stockReceived : 0;
  const totalSales = isValidNonNegativeInteger(input.totalSales) ? input.totalSales : 0;

  const totalAvailable = openingStock + stockReceived;
  const expectedClosing = totalAvailable - totalSales;

  let validationError: string | undefined;
  if (!isValidNonNegativeInteger(input.openingStock)) {
    validationError = 'Opening stock must be a non-negative whole number.';
  } else if (!isValidNonNegativeInteger(input.stockReceived)) {
    validationError = 'Stock received must be a non-negative whole number.';
  } else if (!isValidNonNegativeInteger(input.totalSales)) {
    validationError = 'Total sales must be a non-negative whole number.';
  } else if (totalSales > totalAvailable && !(allowNegativeException && input.exceptionAuthorized)) {
    validationError = `Sales (${totalSales.toLocaleString()}) exceed available stock (${totalAvailable.toLocaleString()}).`;
  }

  const isCounted = Boolean(input.isCounted && input.actualStock !== null);
  let actualStock: number | null = null;
  let variance: number | null = null;

  if (isCounted && input.actualStock !== null) {
    if (!isValidNonNegativeInteger(input.actualStock)) {
      validationError = 'Actual physical stock must be a non-negative whole number.';
    } else {
      actualStock = input.actualStock;
      variance = actualStock - expectedClosing;
    }
  }

  const varianceStatus = computeVarianceStatus(variance, isCounted && variance !== null);

  const result: CalculatedStockLine = {
    ...input,
    openingStock,
    stockReceived,
    totalSales,
    actualStock,
    isCounted: isCounted && variance !== null,
    totalAvailable,
    expectedClosing,
    variance,
    varianceStatus,
  };
  if (validationError) {
    result.validationError = validationError;
  }
  return result;
}

export function calculateAirtimeSalesAmount(cardsSold: number, rate: number, decimals = 2): number {
  if (!isValidNonNegativeInteger(cardsSold) || typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    return 0;
  }
  return new Decimal(cardsSold).times(new Decimal(rate)).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toNumber();
}

export function calculateAirtimeLine(input: AirtimeLineInput): CalculatedAirtimeLine {
  const openingCards = isValidNonNegativeInteger(input.openingCards) ? input.openingCards : 0;
  const cardsReceived = isValidNonNegativeInteger(input.cardsReceived) ? input.cardsReceived : 0;
  const cardsSold = isValidNonNegativeInteger(input.cardsSold) ? input.cardsSold : 0;

  const totalAvailableCards = openingCards + cardsReceived;
  const expectedClosingCards = totalAvailableCards - cardsSold;

  let validationError: string | undefined;
  if (!isValidNonNegativeInteger(input.openingCards)) {
    validationError = 'Opening card quantity must be a non-negative whole number.';
  } else if (!isValidNonNegativeInteger(input.cardsReceived)) {
    validationError = 'Cards received must be a non-negative whole number.';
  } else if (!isValidNonNegativeInteger(input.cardsSold)) {
    validationError = 'Cards sold must be a non-negative whole number.';
  } else if (cardsSold > totalAvailableCards) {
    validationError = `Cards sold (${cardsSold.toLocaleString()}) exceed available cards (${totalAvailableCards.toLocaleString()}).`;
  } else if (!(input.appliedRate > 0)) {
    validationError = 'Denomination multiplication rate must be greater than zero.';
  }

  const calculatedSales = calculateAirtimeSalesAmount(cardsSold, input.appliedRate, 2);

  const isCounted = Boolean(input.isCounted && input.physicalClosingCards !== null);
  let physicalClosingCards: number | null = null;
  let variance: number | null = null;

  if (isCounted && input.physicalClosingCards !== null) {
    if (!isValidNonNegativeInteger(input.physicalClosingCards)) {
      validationError = 'Physical closing cards must be a non-negative whole number.';
    } else {
      physicalClosingCards = input.physicalClosingCards;
      variance = physicalClosingCards - expectedClosingCards;
    }
  }

  const varianceStatus = computeVarianceStatus(variance, isCounted && variance !== null);

  const result: CalculatedAirtimeLine = {
    ...input,
    openingCards,
    cardsReceived,
    cardsSold,
    physicalClosingCards,
    isCounted: isCounted && variance !== null,
    totalAvailableCards,
    expectedClosingCards,
    variance,
    varianceStatus,
    calculatedSales,
  };
  if (validationError) {
    result.validationError = validationError;
  }
  return result;
}

export function aggregateCurrencyTotals(lines: CalculatedAirtimeLine[]): CurrencyTotalsMap {
  const acc: Record<CurrencyCode, Decimal> = {
    USD: new Decimal(0),
    ZiG: new Decimal(0),
  };

  for (const line of lines) {
    acc[line.currency] = acc[line.currency].plus(new Decimal(line.calculatedSales));
  }

  const result: CurrencyTotalsMap = {};
  if (acc.ZiG.gt(0) || lines.some((l) => l.currency === 'ZiG')) {
    result.ZiG = acc.ZiG.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
  }
  if (acc.USD.gt(0) || lines.some((l) => l.currency === 'USD')) {
    result.USD = acc.USD.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
  }
  return result;
}

export function convertCurrencyTotalsIfConfigured(
  totals: CurrencyTotalsMap,
  settings: Pick<SystemSettings, 'allowCurrencyMixing' | 'defaultCurrency' | 'usdToZigRate'>
): { allowed: boolean; targetCurrency: CurrencyCode; combinedTotal: number | null; reason?: string } {
  const hasUsd = (totals.USD ?? 0) > 0;
  const hasZig = (totals.ZiG ?? 0) > 0;
  if (!hasUsd && !hasZig) {
    return { allowed: true, targetCurrency: settings.defaultCurrency, combinedTotal: 0 };
  }
  if (hasUsd && !hasZig) {
    return { allowed: true, targetCurrency: 'USD', combinedTotal: totals.USD ?? 0 };
  }
  if (hasZig && !hasUsd) {
    return { allowed: true, targetCurrency: 'ZiG', combinedTotal: totals.ZiG ?? 0 };
  }
  if (!settings.allowCurrencyMixing) {
    return {
      allowed: false,
      targetCurrency: settings.defaultCurrency,
      combinedTotal: null,
      reason: 'Multi-currency mixing is disabled by system policy. Currencies are reported separately.',
    };
  }
  if (!settings.usdToZigRate || settings.usdToZigRate <= 0) {
    return {
      allowed: false,
      targetCurrency: settings.defaultCurrency,
      combinedTotal: null,
      reason: 'Missing USD-to-ZiG conversion rate.',
    };
  }
  const usd = new Decimal(totals.USD ?? 0);
  const zig = new Decimal(totals.ZiG ?? 0);
  const rate = new Decimal(settings.usdToZigRate);
  if (settings.defaultCurrency === 'ZiG') {
    const combined = zig.plus(usd.times(rate)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
    return { allowed: true, targetCurrency: 'ZiG', combinedTotal: combined };
  }
  const combined = usd.plus(zig.div(rate)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
  return { allowed: true, targetCurrency: 'USD', combinedTotal: combined };
}

export function summarizeReconciliation(
  stockLines: CalculatedStockLine[],
  airtimeLines: CalculatedAirtimeLine[]
) {
  const totalStockProducts = stockLines.length;
  const stockBalancedCount = stockLines.filter((l) => l.varianceStatus === 'BALANCED').length;
  const stockShortageCount = stockLines.filter((l) => l.varianceStatus === 'SHORTAGE').length;
  const stockExcessCount = stockLines.filter((l) => l.varianceStatus === 'EXCESS').length;
  const stockNotCountedCount = stockLines.filter((l) => l.varianceStatus === 'NOT_COUNTED').length;

  const airtimeCardsSoldTotal = airtimeLines.reduce((sum, l) => sum + l.cardsSold, 0);
  const airtimeBalancedCount = airtimeLines.filter((l) => l.varianceStatus === 'BALANCED').length;
  const airtimeShortageCount = airtimeLines.filter((l) => l.varianceStatus === 'SHORTAGE').length;
  const airtimeExcessCount = airtimeLines.filter((l) => l.varianceStatus === 'EXCESS').length;
  const airtimeNotCountedCount = airtimeLines.filter((l) => l.varianceStatus === 'NOT_COUNTED').length;

  const airtimeSalesTotalsByCurrency = aggregateCurrencyTotals(airtimeLines);

  const hasDiscrepancy =
    stockShortageCount > 0 ||
    stockExcessCount > 0 ||
    airtimeShortageCount > 0 ||
    airtimeExcessCount > 0;

  return {
    totalStockProducts,
    stockBalancedCount,
    stockShortageCount,
    stockExcessCount,
    stockNotCountedCount,
    airtimeCardsSoldTotal,
    airtimeBalancedCount,
    airtimeShortageCount,
    airtimeExcessCount,
    airtimeNotCountedCount,
    airtimeSalesTotalsByCurrency,
    hasDiscrepancy,
  };
}

export function validateDailyReportForSubmission(
  stockLines: CalculatedStockLine[],
  airtimeLines: CalculatedAirtimeLine[],
  discrepancyExplanation: string
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (stockLines.length === 0) {
    errors.push('At least one configured stock product is required.');
  }

  for (const s of stockLines) {
    if (s.validationError) {
      errors.push(`${s.productCode}: ${s.validationError}`);
    }
    if (!s.isCounted || s.actualStock === null) {
      errors.push(`${s.productCode}: Physical closing stock count is required (cannot be blank).`);
    }
  }

  for (const a of airtimeLines) {
    if (a.validationError) {
      errors.push(`${a.denominationLabel}: ${a.validationError}`);
    }
    if (!a.isCounted || a.physicalClosingCards === null) {
      errors.push(`${a.denominationLabel}: Physical closing airtime card count is required.`);
    }
  }

  const summary = summarizeReconciliation(stockLines, airtimeLines);
  if (summary.hasDiscrepancy && discrepancyExplanation.trim().length < 5) {
    errors.push('A mandatory discrepancy explanation (at least 5 characters) is required when stock or airtime variances exist.');
  }

  return { valid: errors.length === 0, errors };
}

export function validateRateConfiguration(
  denomination: Pick<AirtimeDenomination, 'id'>,
  newRate: number,
  effectiveDate: string,
  reason: string,
  existingHistory: AirtimeRateHistory[]
): { valid: boolean; error?: string } {
  if (!Number.isFinite(newRate) || newRate <= 0) {
    return { valid: false, error: 'Multiplication rate must be a positive number.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
    return { valid: false, error: 'Effective date must use YYYY-MM-DD format.' };
  }
  if (reason.trim().length < 3) {
    return { valid: false, error: 'A clear change reason (minimum 3 characters) is required.' };
  }
  const sameDateConflict = existingHistory.some(
    (h) => h.denominationId === denomination.id && h.effectiveDate === effectiveDate && h.rate === newRate
  );
  if (sameDateConflict) {
    return { valid: false, error: 'An identical rate configuration already exists for this effective date.' };
  }
  const ambiguousDifferentRateSameDate = existingHistory.some(
    (h) => h.denominationId === denomination.id && h.effectiveDate === effectiveDate && h.rate !== newRate
  );
  if (ambiguousDifferentRateSameDate) {
    return {
      valid: false,
      error: `Overlapping effective-date configuration rejected: a rate is already scheduled for ${effectiveDate}. Use a new effective date.`,
    };
  }
  return { valid: true };
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const formatted = new Decimal(amount || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber().toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${formatted}`;
}

export function formatQty(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'Not Counted';
  return value.toLocaleString('en-US');
}
