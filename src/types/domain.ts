export type UserRole = 'ADMIN' | 'EMPLOYEE';
export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'PENDING';
export type ReportStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REOPENED';
export type VarianceStatus = 'BALANCED' | 'SHORTAGE' | 'EXCESS' | 'NOT_COUNTED';
export type CurrencyCode = 'USD' | 'ZiG';
export type MovementType =
  | 'OPENING_BALANCE'
  | 'RECEIVED'
  | 'SOLD'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'RETURN'
  | 'ADJUSTMENT'
  | 'PHYSICAL_COUNT'
  | 'CARRY_FORWARD';

export interface UserProfile {
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  branchId: string;
  branchName?: string;
  defaultShiftId?: string;
  phone?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeeInvite {
  email: string;
  fullName: string;
  role: UserRole;
  branchId: string;
  branchName?: string;
  defaultShiftId?: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  location?: string;
  allowMultiEmployeePerShift: boolean;
  allowNegativeStockException: boolean;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Shift {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  category?: string;
  unit?: string;
  active: boolean;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AirtimeDenomination {
  id: string;
  label: string;
  faceValue: number;
  currency: CurrencyCode;
  currentRate: number;
  effectiveDate: string;
  active: boolean;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AirtimeRateHistory {
  id: string;
  denominationId: string;
  denominationLabel: string;
  rate: number;
  currency: CurrencyCode;
  effectiveDate: string;
  changedByUid: string;
  changedByName: string;
  reason: string;
  changedAt?: unknown;
}

export interface StockLineInput {
  productId: string;
  productCode: string;
  productName: string;
  openingStock: number;
  openingSource: 'CARRY_FORWARD' | 'INITIAL_ADMIN' | 'MANUAL' | 'UNVERIFIED_NONE';
  stockReceived: number;
  totalSales: number;
  actualStock: number | null;
  isCounted: boolean;
  exceptionAuthorized?: boolean;
}

export interface CalculatedStockLine extends StockLineInput {
  totalAvailable: number;
  expectedClosing: number;
  variance: number | null;
  varianceStatus: VarianceStatus;
  validationError?: string;
}

export interface AirtimeLineInput {
  denominationId: string;
  denominationLabel: string;
  faceValue: number;
  currency: CurrencyCode;
  appliedRate: number;
  openingCards: number;
  openingSource: 'CARRY_FORWARD' | 'INITIAL_ADMIN' | 'MANUAL' | 'UNVERIFIED_NONE';
  cardsReceived: number;
  cardsSold: number;
  physicalClosingCards: number | null;
  isCounted: boolean;
}

export interface CalculatedAirtimeLine extends AirtimeLineInput {
  totalAvailableCards: number;
  expectedClosingCards: number;
  variance: number | null;
  varianceStatus: VarianceStatus;
  calculatedSales: number;
  validationError?: string;
}

export interface CurrencyTotalsMap {
  USD?: number;
  ZiG?: number;
}

export interface DailyReport {
  id: string;
  branchId: string;
  branchName: string;
  businessDate: string;
  shiftId: string;
  shiftName: string;
  sessionId: string;
  leadEmployeeUid: string;
  leadEmployeeName: string;
  contributorUids: string[];
  status: ReportStatus;
  locked: boolean;
  carryForwardApplied: boolean;
  hasDiscrepancy: boolean;
  discrepancyExplanation?: string;
  idempotencyKey?: string;
  totalStockProducts: number;
  stockBalancedCount: number;
  stockShortageCount: number;
  stockExcessCount: number;
  stockNotCountedCount: number;
  airtimeCardsSoldTotal: number;
  airtimeSalesTotalsByCurrency: CurrencyTotalsMap;
  stockLines: CalculatedStockLine[];
  airtimeLines: CalculatedAirtimeLine[];
  submittedAt?: unknown;
  submittedByUid?: string;
  submittedByName?: string;
  approvedAt?: unknown;
  approvedByUid?: string;
  approvedByName?: string;
  rejectedAt?: unknown;
  rejectedByUid?: string;
  rejectedByName?: string;
  rejectionReason?: string;
  reopenedAt?: unknown;
  reopenedByUid?: string;
  reopenedReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DutySession {
  id: string;
  sessionCode: string;
  employeeUid: string;
  employeeName: string;
  branchId: string;
  branchName: string;
  shiftId: string;
  shiftName: string;
  businessDate: string;
  status: 'ACTIVE' | 'SUBMITTED' | 'CLOSED';
  reportId: string;
  startedAt?: unknown;
  endedAt?: unknown;
  updatedAt?: unknown;
}

export interface StockMovement {
  id: string;
  branchId: string;
  branchName?: string;
  targetBranchId?: string;
  productId: string;
  productCode: string;
  movementType: MovementType;
  quantity: number;
  signedDelta: number;
  reference?: string;
  reason?: string;
  businessDate: string;
  reportId?: string;
  sessionId?: string;
  employeeUid: string;
  employeeName: string;
  createdAt?: unknown;
}

export interface AirtimeSale {
  id: string;
  transactionId: string;
  idempotencyKey: string;
  reportId: string;
  sessionId: string;
  branchId: string;
  branchName?: string;
  businessDate: string;
  shiftId: string;
  denominationId: string;
  denominationLabel: string;
  cardsSold: number;
  appliedRate: number;
  currency: CurrencyCode;
  calculatedTotal: number;
  reference?: string;
  correctionOfSaleId?: string;
  correctionReason?: string;
  employeeUid: string;
  employeeName: string;
  createdAt?: unknown;
}

export interface ApprovalRecord {
  id: string;
  reportId: string;
  branchId: string;
  businessDate: string;
  action: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REOPENED' | 'ADJUSTMENT';
  actorUid: string;
  actorName: string;
  previousStatus: string;
  newStatus: string;
  reason?: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  branchId?: string;
  details: string;
  createdAt?: unknown;
}

export interface SystemSettings {
  id: string;
  companyName: string;
  timezone: string;
  defaultCurrency: CurrencyCode;
  allowCurrencyMixing: boolean;
  usdToZigRate?: number;
  initialized: boolean;
  updatedByUid: string;
  updatedAt?: unknown;
}

export interface StockBalance {
  id: string;
  branchId: string;
  productId: string;
  productCode: string;
  closingStock: number;
  lastBusinessDate: string;
  lastReportId: string;
  reason?: string;
  updatedByUid: string;
  updatedAt?: unknown;
}

export interface AirtimeBalance {
  id: string;
  branchId: string;
  denominationId: string;
  denominationLabel: string;
  closingCards: number;
  lastBusinessDate: string;
  lastReportId: string;
  reason?: string;
  updatedByUid: string;
  updatedAt?: unknown;
}

export type AppScreen =
  | 'login'
  | 'employee-dashboard'
  | 'start-duty'
  | 'daily-stock'
  | 'airtime-sales'
  | 'airtime-reconciliation'
  | 'report-preview'
  | 'submission-confirmation'
  | 'admin-dashboard'
  | 'employee-management'
  | 'product-management'
  | 'airtime-rates'
  | 'approval-management'
  | 'reports-exports'
  | 'audit-logs'
  | 'settings';
