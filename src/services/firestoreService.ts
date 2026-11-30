import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User as FirebaseUser } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AirtimeBalance,
  AirtimeDenomination,
  AirtimeLineInput,
  AirtimeRateHistory,
  AirtimeSale,
  ApprovalRecord,
  AuditLog,
  Branch,
  CalculatedAirtimeLine,
  CalculatedStockLine,
  CurrencyCode,
  DailyReport,
  DutySession,
  EmployeeInvite,
  MovementType,
  Product,
  Shift,
  StockBalance,
  StockLineInput,
  StockMovement,
  SystemSettings,
  UserProfile,
  UserRole,
  UserStatus,
} from '../types/domain';
import {
  calculateAirtimeLine,
  calculateAirtimeSalesAmount,
  calculateStockLine,
  summarizeReconciliation,
  validateDailyReportForSubmission,
  validateRateConfiguration,
} from '../lib/calculations';
import { getHarareBusinessDate } from '../lib/timezone';
import { generateIdempotencyKey } from '../lib/offlineDrafts';

const BOOTSTRAPPED_ADMIN_EMAIL = 'jekezulu28@gmail.com';

function newDocId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (val === null || typeof val !== 'object') return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function stripUndefined<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(val)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return val;
}

export async function writeAuditLog(params: {
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  branchId?: string;
  details: string;
}): Promise<void> {
  const id = newDocId('audit');
  const payload: Record<string, unknown> = {
    id,
    actorUid: params.actorUid,
    actorName: params.actorName.slice(0, 120),
    actorRole: params.actorRole,
    action: params.action.slice(0, 80),
    entityType: params.entityType.slice(0, 64),
    entityId: params.entityId.slice(0, 128),
    details: params.details.slice(0, 800),
    createdAt: serverTimestamp(),
  };
  if (params.branchId) {
    payload.branchId = params.branchId.slice(0, 128);
  }
  try {
    await setDoc(doc(db, 'audit_logs', id), stripUndefined(payload));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_logs/${id}`);
  }
}

export async function bootstrapSeedDataIfNeeded(adminUser: UserProfile): Promise<void> {
  if (adminUser.role !== 'ADMIN') return;
  try {
    const settingsRef = doc(db, 'system_settings', 'default');
    const settingsSnap = await getDoc(settingsRef);
    if (settingsSnap.exists()) return;

    const today = getHarareBusinessDate();
    const batch = writeBatch(db);

    batch.set(settingsRef, {
      id: 'default',
      companyName: 'DSASMS Retail Operations',
      timezone: 'Africa/Harare',
      defaultCurrency: 'ZiG',
      allowCurrencyMixing: false,
      usdToZigRate: 26.5,
      initialized: true,
      updatedByUid: adminUser.uid,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'roles', 'ADMIN'), {
      id: 'ADMIN',
      name: 'Administrator',
      description: 'Full administrative control over accounts, products, rates, approvals, adjustments, and audits.',
      permissions: ['MANAGE_USERS', 'MANAGE_PRODUCTS', 'MANAGE_RATES', 'APPROVE_REPORTS', 'REOPEN_REPORTS', 'VIEW_AUDITS', 'EXPORT_REPORTS'],
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'roles', 'EMPLOYEE'), {
      id: 'EMPLOYEE',
      name: 'Employee / Duty Officer',
      description: 'Branch duty session management, stock entry, physical counts, airtime sales, and report submission.',
      permissions: ['START_DUTY', 'ENTER_STOCK', 'RECORD_AIRTIME', 'SUBMIT_REPORT', 'VIEW_OWN_REPORTS'],
      updatedAt: serverTimestamp(),
    });

    const branches: Omit<Branch, 'createdAt' | 'updatedAt'>[] = [
      {
        id: 'branch-harare-cbd',
        code: 'HRE-CBD',
        name: 'Harare CBD Flagship',
        location: 'Samora Machel Ave, Harare',
        allowMultiEmployeePerShift: false,
        allowNegativeStockException: false,
        active: true,
      },
      {
        id: 'branch-bulawayo-main',
        code: 'BYO-MAIN',
        name: 'Bulawayo Main Branch',
        location: 'Jason Moyo St, Bulawayo',
        allowMultiEmployeePerShift: false,
        allowNegativeStockException: false,
        active: true,
      },
    ];
    for (const b of branches) {
      batch.set(doc(db, 'branches', b.id), {
        ...b,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const shifts: Omit<Shift, 'createdAt' | 'updatedAt'>[] = [
      { id: 'shift-morning', name: 'Morning Shift', startTime: '07:30', endTime: '14:00', active: true },
      { id: 'shift-afternoon', name: 'Afternoon Shift', startTime: '14:00', endTime: '20:30', active: true },
      { id: 'shift-full-day', name: 'Full Day Shift', startTime: '08:00', endTime: '18:00', active: true },
    ];
    for (const s of shifts) {
      batch.set(doc(db, 'shifts', s.id), {
        ...s,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const products: Omit<Product, 'createdAt' | 'updatedAt'>[] = [
      { id: 'prod-unipv1in10', code: 'UNIPV1IN10', name: 'Universal Voucher 1-in-10', category: 'Vouchers', unit: 'Units', active: true, sortOrder: 1 },
      { id: 'prod-unipv05in5', code: 'UNIPV05IN5', name: 'Universal Voucher 05-in-5', category: 'Vouchers', unit: 'Units', active: true, sortOrder: 2 },
      { id: 'prod-unipv10in2', code: 'UNIPV10IN2', name: 'Universal Voucher 10-in-2', category: 'Vouchers', unit: 'Units', active: true, sortOrder: 3 },
    ];
    for (const p of products) {
      batch.set(doc(db, 'products', p.id), {
        ...p,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const denominations: Omit<AirtimeDenomination, 'createdAt' | 'updatedAt'>[] = [
      { id: 'denom-1-zig', label: '$1 Airtime', faceValue: 1, currency: 'ZiG', currentRate: 18.5, effectiveDate: today, active: true, sortOrder: 1 },
      { id: 'denom-5-zig', label: '$5 Airtime', faceValue: 5, currency: 'ZiG', currentRate: 92.5, effectiveDate: today, active: true, sortOrder: 2 },
      { id: 'denom-10-zig', label: '$10 Airtime', faceValue: 10, currency: 'ZiG', currentRate: 185.0, effectiveDate: today, active: true, sortOrder: 3 },
    ];
    for (const d of denominations) {
      batch.set(doc(db, 'airtime_denominations', d.id), {
        ...d,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const histId = newDocId('ratehist');
      batch.set(doc(db, 'airtime_rate_history', histId), {
        id: histId,
        denominationId: d.id,
        denominationLabel: d.label,
        rate: d.currentRate,
        currency: d.currency,
        effectiveDate: today,
        changedByUid: adminUser.uid,
        changedByName: adminUser.fullName,
        reason: 'Initial system rate setup',
        changedAt: serverTimestamp(),
      });
    }

    const auditId = newDocId('audit');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      actorUid: adminUser.uid,
      actorName: adminUser.fullName,
      actorRole: 'ADMIN',
      action: 'SYSTEM_INITIALIZED',
      entityType: 'system_settings',
      entityId: 'default',
      details: 'Initialized DSASMS branches, shifts, default products (UNIPV1IN10, UNIPV05IN5, UNIPV10IN2), and airtime denominations ($1, $5, $10).',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'system_settings/default');
  }
}

export async function resolveOrCreateUserProfile(fbUser: FirebaseUser): Promise<UserProfile> {
  const email = (fbUser.email || '').trim().toLowerCase();
  const displayName = (fbUser.displayName || email.split('@')[0] || 'Staff Member').slice(0, 120);
  const userRef = doc(db, 'users', fbUser.uid);
  const adminMarkerRef = doc(db, 'admins', fbUser.uid);

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
  }

  const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL && fbUser.emailVerified;

  if (userSnap.exists()) {
    const profile = userSnap.data() as UserProfile;
    if (isBootstrapped && profile.role === 'ADMIN') {
      const markerSnap = await getDoc(adminMarkerRef);
      if (!markerSnap.exists()) {
        await setDoc(adminMarkerRef, {
          uid: fbUser.uid,
          email,
          grantedBy: fbUser.uid,
          createdAt: serverTimestamp(),
        });
      }
      await bootstrapSeedDataIfNeeded(profile);
    }
    if (profile.status === 'ACTIVE') {
      await writeAuditLog({
        actorUid: profile.uid,
        actorName: profile.fullName,
        actorRole: profile.role,
        action: 'USER_LOGIN',
        entityType: 'users',
        entityId: profile.uid,
        branchId: profile.branchId || undefined,
        details: `Authenticated via Firebase (${email}).`,
      });
    }
    return profile;
  }

  // Check if an admin pre-invited this email
  let invite: EmployeeInvite | null = null;
  if (email) {
    try {
      const inviteSnap = await getDoc(doc(db, 'employee_invites', email));
      if (inviteSnap.exists()) {
        invite = inviteSnap.data() as EmployeeInvite;
      }
    } catch {
      // No invite or permission denied if unverified
    }
  }

  const assignedRole: UserRole = isBootstrapped ? 'ADMIN' : invite?.role || 'EMPLOYEE';
  const assignedStatus: UserStatus = isBootstrapped ? 'ACTIVE' : invite?.status || 'PENDING';
  const assignedBranchId = isBootstrapped ? 'branch-harare-cbd' : invite?.branchId || '';
  const assignedBranchName = isBootstrapped ? 'Harare CBD Flagship' : invite?.branchName || '';
  const assignedShiftId = isBootstrapped ? 'shift-morning' : invite?.defaultShiftId || 'shift-morning';
  const fullName = invite?.fullName || displayName;

  const newProfile: UserProfile = {
    uid: fbUser.uid,
    email,
    fullName,
    role: assignedRole,
    status: assignedStatus,
    branchId: assignedBranchId,
    branchName: assignedBranchName,
    defaultShiftId: assignedShiftId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(userRef, stripUndefined(newProfile));
    if (isBootstrapped) {
      await setDoc(adminMarkerRef, {
        uid: fbUser.uid,
        email,
        grantedBy: fbUser.uid,
        createdAt: serverTimestamp(),
      });
      await bootstrapSeedDataIfNeeded(newProfile);
    }
    if (assignedStatus === 'ACTIVE') {
      await writeAuditLog({
        actorUid: newProfile.uid,
        actorName: newProfile.fullName,
        actorRole: newProfile.role,
        action: 'USER_REGISTERED_AND_LOGIN',
        entityType: 'users',
        entityId: newProfile.uid,
        branchId: newProfile.branchId || undefined,
        details: `Initial sign-in provisioned (${assignedRole}, branch: ${assignedBranchId || 'unassigned'}).`,
      });
    }
    return newProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${fbUser.uid}`);
  }
}

export async function fetchReferenceData(user: UserProfile) {
  try {
    const [branchesSnap, shiftsSnap, productsSnap, denomsSnap, settingsSnap] = await Promise.all([
      getDocs(user.role === 'ADMIN' ? collection(db, 'branches') : query(collection(db, 'branches'), where('active', '==', true))),
      getDocs(user.role === 'ADMIN' ? collection(db, 'shifts') : query(collection(db, 'shifts'), where('active', '==', true))),
      getDocs(user.role === 'ADMIN' ? collection(db, 'products') : query(collection(db, 'products'), where('active', '==', true))),
      getDocs(user.role === 'ADMIN' ? collection(db, 'airtime_denominations') : query(collection(db, 'airtime_denominations'), where('active', '==', true))),
      getDoc(doc(db, 'system_settings', 'default')),
    ]);

    const branches = branchesSnap.docs.map((d) => d.data() as Branch).sort((a, b) => a.name.localeCompare(b.name));
    const shifts = shiftsSnap.docs.map((d) => d.data() as Shift).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const products = productsSnap.docs.map((d) => d.data() as Product).sort((a, b) => a.sortOrder - b.sortOrder);
    const denominations = denomsSnap.docs.map((d) => d.data() as AirtimeDenomination).sort((a, b) => a.sortOrder - b.sortOrder);
    const settings = settingsSnap.exists() ? (settingsSnap.data() as SystemSettings) : null;

    return { branches, shifts, products, denominations, settings };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'reference_data');
  }
}

export async function fetchEmployeeReports(user: UserProfile): Promise<DailyReport[]> {
  try {
    const q = user.role === 'ADMIN'
      ? query(collection(db, 'daily_reports'), orderBy('businessDate', 'desc'), limit(200))
      : query(collection(db, 'daily_reports'), where('contributorUids', 'array-contains', user.uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as DailyReport)
      .sort((a, b) => b.businessDate.localeCompare(a.businessDate));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'daily_reports');
  }
}

export async function fetchBranchReportByKey(branchId: string, businessDate: string, shiftId: string): Promise<DailyReport | null> {
  const reportId = `${branchId}__${businessDate}__${shiftId}`;
  try {
    const snap = await getDoc(doc(db, 'daily_reports', reportId));
    return snap.exists() ? (snap.data() as DailyReport) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `daily_reports/${reportId}`);
  }
}

export async function startOrResumeDutySession(params: {
  user: UserProfile;
  branch: Branch;
  shift: Shift;
  businessDate: string;
  products: Product[];
  denominations: AirtimeDenomination[];
}): Promise<{
  session: DutySession;
  report: DailyReport;
  pendingPriorWarning: string | null;
  isNewReport: boolean;
}> {
  const { user, branch, shift, businessDate, products, denominations } = params;
  const activeProducts = products.filter((p) => p.active);
  const activeDenoms = denominations.filter((d) => d.active);

  const reportId = `${branch.id}__${businessDate}__${shift.id}`;
  const sessionId = `${branch.id}__${businessDate}__${shift.id}__${user.uid.slice(0, 12)}`;
  const sessionCode = `DS-${branch.code}-${businessDate.replace(/-/g, '')}-${shift.id.replace('shift-', '').slice(0, 4).toUpperCase()}-${user.uid.slice(0, 4).toUpperCase()}`;

  const reportRef = doc(db, 'daily_reports', reportId);
  const sessionRef = doc(db, 'duty_sessions', sessionId);

  let existingReportSnap;
  try {
    existingReportSnap = await getDoc(reportRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `daily_reports/${reportId}`);
  }

  // Check for pending prior reports for this user/branch as a safety warning
  let pendingPriorWarning: string | null = null;
  try {
    const priorReports = await fetchEmployeeReports(user);
    const pendingPrior = priorReports.find(
      (r) =>
        r.branchId === branch.id &&
        r.businessDate < businessDate &&
        r.status !== 'APPROVED'
    );
    if (pendingPrior) {
      pendingPriorWarning = `Prior reconciliation for ${pendingPrior.businessDate} (${pendingPrior.shiftName}) is currently ${pendingPrior.status} and has not been approved. Unverified balances from that report are NOT carried forward.`;
    }
  } catch {
    // Non-fatal warning check
  }

  if (existingReportSnap.exists()) {
    const existingReport = existingReportSnap.data() as DailyReport;

    if (
      existingReport.leadEmployeeUid !== user.uid &&
      !branch.allowMultiEmployeePerShift &&
      user.role !== 'ADMIN'
    ) {
      throw new Error(
        `Duty session already started by ${existingReport.leadEmployeeName} for ${branch.name} on ${businessDate} (${shift.name}). Multi-employee contribution is not enabled by the administrator.`
      );
    }

    const sessionSnap = await getDoc(sessionRef);
    let session: DutySession;
    if (sessionSnap.exists()) {
      session = sessionSnap.data() as DutySession;
    } else {
      session = {
        id: sessionId,
        sessionCode,
        employeeUid: user.uid,
        employeeName: user.fullName,
        branchId: branch.id,
        branchName: branch.name,
        shiftId: shift.id,
        shiftName: shift.name,
        businessDate,
        status: existingReport.status === 'SUBMITTED' || existingReport.status === 'APPROVED' ? 'SUBMITTED' : 'ACTIVE',
        reportId,
        startedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(sessionRef, stripUndefined(session));
    }

    if (!existingReport.contributorUids.includes(user.uid) && !existingReport.locked && existingReport.status !== 'SUBMITTED') {
      await updateDoc(reportRef, stripUndefined({
        contributorUids: [...existingReport.contributorUids, user.uid],
        updatedAt: serverTimestamp(),
      }));
    }

    return { session, report: existingReport, pendingPriorWarning, isNewReport: false };
  }

  // Load previous approved closing balances per product and denomination
  const stockInputs: StockLineInput[] = await Promise.all(
    activeProducts.map(async (p) => {
      const balId = `${branch.id}__${p.id}`;
      let openingStock = 0;
      let openingSource: StockLineInput['openingSource'] = 'UNVERIFIED_NONE';
      try {
        const balSnap = await getDoc(doc(db, 'stock_balances', balId));
        if (balSnap.exists()) {
          const bal = balSnap.data() as StockBalance;
          openingStock = bal.closingStock;
          openingSource = bal.lastReportId === 'INITIAL_BALANCE' ? 'INITIAL_ADMIN' : 'CARRY_FORWARD';
        }
      } catch {
        // No previous balance yet
      }
      return {
        productId: p.id,
        productCode: p.code,
        productName: p.name,
        openingStock,
        openingSource,
        stockReceived: 0,
        totalSales: 0,
        actualStock: null,
        isCounted: false,
        exceptionAuthorized: false,
      };
    })
  );

  const airtimeInputs: AirtimeLineInput[] = await Promise.all(
    activeDenoms.map(async (d) => {
      const balId = `${branch.id}__${d.id}`;
      let openingCards = 0;
      let openingSource: AirtimeLineInput['openingSource'] = 'UNVERIFIED_NONE';
      try {
        const balSnap = await getDoc(doc(db, 'airtime_balances', balId));
        if (balSnap.exists()) {
          const bal = balSnap.data() as AirtimeBalance;
          openingCards = bal.closingCards;
          openingSource = bal.lastReportId === 'INITIAL_BALANCE' ? 'INITIAL_ADMIN' : 'CARRY_FORWARD';
        }
      } catch {
        // No previous balance yet
      }
      return {
        denominationId: d.id,
        denominationLabel: d.label,
        faceValue: d.faceValue,
        currency: d.currency,
        appliedRate: d.currentRate,
        openingCards,
        openingSource,
        cardsReceived: 0,
        cardsSold: 0,
        physicalClosingCards: null,
        isCounted: false,
      };
    })
  );

  const stockLines = stockInputs.map((s) => calculateStockLine(s, branch.allowNegativeStockException));
  const airtimeLines = airtimeInputs.map((a) => calculateAirtimeLine(a));
  const summary = summarizeReconciliation(stockLines, airtimeLines);

  const session: DutySession = {
    id: sessionId,
    sessionCode,
    employeeUid: user.uid,
    employeeName: user.fullName,
    branchId: branch.id,
    branchName: branch.name,
    shiftId: shift.id,
    shiftName: shift.name,
    businessDate,
    status: 'ACTIVE',
    reportId,
    startedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const newReport: DailyReport = {
    id: reportId,
    branchId: branch.id,
    branchName: branch.name,
    businessDate,
    shiftId: shift.id,
    shiftName: shift.name,
    sessionId,
    leadEmployeeUid: user.uid,
    leadEmployeeName: user.fullName,
    contributorUids: [user.uid],
    status: 'DRAFT',
    locked: false,
    carryForwardApplied: false,
    hasDiscrepancy: summary.hasDiscrepancy,
    discrepancyExplanation: '',
    totalStockProducts: summary.totalStockProducts,
    stockBalancedCount: summary.stockBalancedCount,
    stockShortageCount: summary.stockShortageCount,
    stockExcessCount: summary.stockExcessCount,
    stockNotCountedCount: summary.stockNotCountedCount,
    airtimeCardsSoldTotal: summary.airtimeCardsSoldTotal,
    airtimeSalesTotalsByCurrency: summary.airtimeSalesTotalsByCurrency,
    stockLines,
    airtimeLines,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(sessionRef, stripUndefined(session));
    batch.set(reportRef, stripUndefined(newReport));

    for (const s of stockLines) {
      const reconId = `${reportId}__${s.productId}`;
      const reconPayload: Record<string, unknown> = {
        id: reconId,
        reportId,
        branchId: branch.id,
        businessDate,
        shiftId: shift.id,
        productId: s.productId,
        productCode: s.productCode,
        openingStock: s.openingStock,
        openingSource: s.openingSource,
        stockReceived: s.stockReceived,
        totalAvailable: s.totalAvailable,
        totalSales: s.totalSales,
        expectedClosing: s.expectedClosing,
        isCounted: false,
        varianceStatus: s.varianceStatus,
        exceptionAuthorized: false,
        updatedByUid: user.uid,
        updatedByName: user.fullName,
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'stock_reconciliations', reconId), stripUndefined(reconPayload));
    }

    for (const a of airtimeLines) {
      const reconId = `${reportId}__${a.denominationId}`;
      const reconPayload: Record<string, unknown> = {
        id: reconId,
        reportId,
        branchId: branch.id,
        businessDate,
        shiftId: shift.id,
        denominationId: a.denominationId,
        denominationLabel: a.denominationLabel,
        currency: a.currency,
        openingCards: a.openingCards,
        openingSource: a.openingSource,
        cardsReceived: a.cardsReceived,
        totalAvailableCards: a.totalAvailableCards,
        cardsSold: a.cardsSold,
        expectedClosingCards: a.expectedClosingCards,
        isCounted: false,
        varianceStatus: a.varianceStatus,
        appliedRate: a.appliedRate,
        calculatedSales: a.calculatedSales,
        updatedByUid: user.uid,
        updatedByName: user.fullName,
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'airtime_reconciliations', reconId), stripUndefined(reconPayload));
    }

    const auditId = newDocId('audit');
    batch.set(doc(db, 'audit_logs', auditId), stripUndefined({
      id: auditId,
      actorUid: user.uid,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'DUTY_SESSION_STARTED',
      entityType: 'duty_sessions',
      entityId: sessionId,
      branchId: branch.id,
      details: `Started duty session ${sessionCode} for ${branch.name} (${businessDate}, ${shift.name}).`,
      createdAt: serverTimestamp(),
    }));

    await batch.commit();
    return { session, report: newReport, pendingPriorWarning, isNewReport: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `daily_reports/${reportId}`);
  }
}

export async function saveDailyReportDraft(params: {
  report: DailyReport;
  stockLines: CalculatedStockLine[];
  airtimeLines: CalculatedAirtimeLine[];
  discrepancyExplanation: string;
  user: UserProfile;
  denominations: AirtimeDenomination[];
  branch: Branch;
}): Promise<DailyReport> {
  const { report, stockLines, airtimeLines, discrepancyExplanation, user, denominations, branch } = params;

  if (report.locked || report.status === 'APPROVED' || report.status === 'SUBMITTED') {
    throw new Error(`Report ${report.id} is ${report.status} and cannot be modified.`);
  }

  // Enforce authoritative denomination rates on editable drafts
  const denomMap = new Map(denominations.map((d) => [d.id, d]));
  const normalizedStock = stockLines.map((s) => calculateStockLine(s, branch.allowNegativeStockException));
  const normalizedAirtime = airtimeLines.map((a) => {
    const authDenom = denomMap.get(a.denominationId);
    return calculateAirtimeLine({
      ...a,
      appliedRate: authDenom ? authDenom.currentRate : a.appliedRate,
      currency: authDenom ? authDenom.currency : a.currency,
    });
  });

  const summary = summarizeReconciliation(normalizedStock, normalizedAirtime);
  const nextContributors = report.contributorUids.includes(user.uid)
    ? report.contributorUids
    : [...report.contributorUids, user.uid];

  const reportRef = doc(db, 'daily_reports', report.id);

  try {
    const batch = writeBatch(db);
    batch.update(reportRef, stripUndefined({
      stockLines: normalizedStock,
      airtimeLines: normalizedAirtime,
      totalStockProducts: summary.totalStockProducts,
      stockBalancedCount: summary.stockBalancedCount,
      stockShortageCount: summary.stockShortageCount,
      stockExcessCount: summary.stockExcessCount,
      stockNotCountedCount: summary.stockNotCountedCount,
      airtimeCardsSoldTotal: summary.airtimeCardsSoldTotal,
      airtimeSalesTotalsByCurrency: summary.airtimeSalesTotalsByCurrency,
      hasDiscrepancy: summary.hasDiscrepancy,
      discrepancyExplanation: discrepancyExplanation.slice(0, 500),
      contributorUids: nextContributors,
      updatedAt: serverTimestamp(),
    }));

    for (const s of normalizedStock) {
      const reconId = `${report.id}__${s.productId}`;
      const reconData: Record<string, unknown> = {
        id: reconId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        shiftId: report.shiftId,
        productId: s.productId,
        productCode: s.productCode,
        openingStock: s.openingStock,
        openingSource: s.openingSource,
        stockReceived: s.stockReceived,
        totalAvailable: s.totalAvailable,
        totalSales: s.totalSales,
        expectedClosing: s.expectedClosing,
        isCounted: s.isCounted,
        varianceStatus: s.varianceStatus,
        exceptionAuthorized: Boolean(s.exceptionAuthorized),
        updatedByUid: user.uid,
        updatedByName: user.fullName,
        updatedAt: serverTimestamp(),
      };
      if (s.isCounted && s.actualStock !== null && s.variance !== null) {
        reconData.actualStock = s.actualStock;
        reconData.variance = s.variance;
      }
      batch.set(doc(db, 'stock_reconciliations', reconId), stripUndefined(reconData), { merge: true });

      const countData: Record<string, unknown> = {
        id: reconId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        shiftId: report.shiftId,
        productId: s.productId,
        productCode: s.productCode,
        isCounted: s.isCounted,
        countedByUid: user.uid,
        countedByName: user.fullName,
        countedAt: serverTimestamp(),
      };
      if (s.isCounted && s.actualStock !== null) {
        countData.countedQuantity = s.actualStock;
      }
      batch.set(doc(db, 'stock_counts', reconId), stripUndefined(countData), { merge: true });
    }

    for (const a of normalizedAirtime) {
      const reconId = `${report.id}__${a.denominationId}`;
      const reconData: Record<string, unknown> = {
        id: reconId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        shiftId: report.shiftId,
        denominationId: a.denominationId,
        denominationLabel: a.denominationLabel,
        currency: a.currency,
        openingCards: a.openingCards,
        openingSource: a.openingSource,
        cardsReceived: a.cardsReceived,
        totalAvailableCards: a.totalAvailableCards,
        cardsSold: a.cardsSold,
        expectedClosingCards: a.expectedClosingCards,
        isCounted: a.isCounted,
        varianceStatus: a.varianceStatus,
        appliedRate: a.appliedRate,
        calculatedSales: a.calculatedSales,
        updatedByUid: user.uid,
        updatedByName: user.fullName,
        updatedAt: serverTimestamp(),
      };
      if (a.isCounted && a.physicalClosingCards !== null && a.variance !== null) {
        reconData.physicalClosingCards = a.physicalClosingCards;
        reconData.variance = a.variance;
      }
      batch.set(doc(db, 'airtime_reconciliations', reconId), stripUndefined(reconData), { merge: true });
    }

    await batch.commit();

    return {
      ...report,
      stockLines: normalizedStock,
      airtimeLines: normalizedAirtime,
      ...summary,
      discrepancyExplanation,
      contributorUids: nextContributors,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `daily_reports/${report.id}`);
  }
}

export async function recordAirtimeSaleEntry(params: {
  report: DailyReport;
  denominationId: string;
  cardsSold: number;
  reference: string;
  idempotencyKey: string;
  user: UserProfile;
  correctionOfSaleId?: string;
  correctionReason?: string;
}): Promise<AirtimeSale> {
  const { report, denominationId, cardsSold, reference, idempotencyKey, user, correctionOfSaleId, correctionReason } = params;
  if (!Number.isInteger(cardsSold) || cardsSold < 0) {
    throw new Error('Cards sold must be a non-negative whole number.');
  }
  const saleRef = doc(db, 'airtime_sales', idempotencyKey);
  const denomRef = doc(db, 'airtime_denominations', denominationId);

  try {
    return await runTransaction(db, async (tx) => {
      const existingSale = await tx.get(saleRef);
      if (existingSale.exists()) {
        return existingSale.data() as AirtimeSale;
      }

      const denomSnap = await tx.get(denomRef);
      if (!denomSnap.exists()) {
        throw new Error('Configured airtime denomination not found.');
      }
      const denom = denomSnap.data() as AirtimeDenomination;
      const calculatedTotal = calculateAirtimeSalesAmount(cardsSold, denom.currentRate, 2);
      const txId = `AT-${report.businessDate.replace(/-/g, '')}-${idempotencyKey.slice(-8).toUpperCase()}`;

      const salePayload: AirtimeSale = {
        id: idempotencyKey,
        transactionId: txId,
        idempotencyKey,
        reportId: report.id,
        sessionId: report.sessionId,
        branchId: report.branchId,
        branchName: report.branchName,
        businessDate: report.businessDate,
        shiftId: report.shiftId,
        denominationId: denom.id,
        denominationLabel: denom.label,
        cardsSold,
        appliedRate: denom.currentRate,
        currency: denom.currency,
        calculatedTotal,
        reference: reference.trim().slice(0, 120),
        employeeUid: user.uid,
        employeeName: user.fullName,
        createdAt: serverTimestamp(),
      };
      if (correctionOfSaleId) {
        salePayload.correctionOfSaleId = correctionOfSaleId;
        salePayload.correctionReason = (correctionReason || 'Entry correction').slice(0, 300);
      }

      tx.set(saleRef, stripUndefined(salePayload));

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), stripUndefined({
        id: auditId,
        actorUid: user.uid,
        actorName: user.fullName,
        actorRole: user.role,
        action: correctionOfSaleId ? 'AIRTIME_SALE_CORRECTION' : 'AIRTIME_SALE_RECORDED',
        entityType: 'airtime_sales',
        entityId: idempotencyKey,
        branchId: report.branchId,
        details: `${denom.label}: ${cardsSold} cards @ ${denom.currentRate} ${denom.currency} = ${calculatedTotal.toFixed(2)} (${txId}).`,
        createdAt: serverTimestamp(),
      }));

      return salePayload;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `airtime_sales/${idempotencyKey}`);
  }
}

export async function fetchAirtimeSalesForReport(reportId: string, user: UserProfile): Promise<AirtimeSale[]> {
  try {
    const q = user.role === 'ADMIN'
      ? query(collection(db, 'airtime_sales'), where('reportId', '==', reportId))
      : query(collection(db, 'airtime_sales'), where('reportId', '==', reportId), where('employeeUid', '==', user.uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AirtimeSale);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'airtime_sales');
  }
}

export async function submitDailyReport(params: {
  report: DailyReport;
  stockLines: CalculatedStockLine[];
  airtimeLines: CalculatedAirtimeLine[];
  discrepancyExplanation: string;
  user: UserProfile;
  denominations: AirtimeDenomination[];
  branch: Branch;
  idempotencyKey: string;
}): Promise<DailyReport> {
  const { report, stockLines, airtimeLines, discrepancyExplanation, user, denominations, branch, idempotencyKey } = params;

  const denomMap = new Map(denominations.map((d) => [d.id, d]));
  const normalizedStock = stockLines.map((s) => calculateStockLine(s, branch.allowNegativeStockException));
  const normalizedAirtime = airtimeLines.map((a) => {
    const authDenom = denomMap.get(a.denominationId);
    return calculateAirtimeLine({
      ...a,
      appliedRate: authDenom ? authDenom.currentRate : a.appliedRate,
      currency: authDenom ? authDenom.currency : a.currency,
    });
  });

  const validation = validateDailyReportForSubmission(normalizedStock, normalizedAirtime, discrepancyExplanation);
  if (!validation.valid) {
    throw new Error(validation.errors[0]);
  }

  const summary = summarizeReconciliation(normalizedStock, normalizedAirtime);
  const reportRef = doc(db, 'daily_reports', report.id);
  const sessionRef = doc(db, 'duty_sessions', report.sessionId);

  const userSessionId = `${report.branchId}__${report.businessDate}__${report.shiftId}__${user.uid.slice(0, 12)}`;
  const userSessionRef = doc(db, 'duty_sessions', userSessionId);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(reportRef);
      if (!snap.exists()) {
        throw new Error('Daily report record does not exist.');
      }
      const current = snap.data() as DailyReport;
      if (current.idempotencyKey === idempotencyKey && current.status === 'SUBMITTED') {
        return current;
      }
      if (current.status === 'SUBMITTED' || current.status === 'APPROVED' || current.locked) {
        throw new Error(`Duplicate submission blocked: report is already ${current.status}.`);
      }

      const nextContributors = current.contributorUids.includes(user.uid)
        ? current.contributorUids
        : [...current.contributorUids, user.uid];

      const updateFields = stripUndefined({
        status: 'SUBMITTED' as const,
        stockLines: normalizedStock,
        airtimeLines: normalizedAirtime,
        totalStockProducts: summary.totalStockProducts,
        stockBalancedCount: summary.stockBalancedCount,
        stockShortageCount: summary.stockShortageCount,
        stockExcessCount: summary.stockExcessCount,
        stockNotCountedCount: summary.stockNotCountedCount,
        airtimeCardsSoldTotal: summary.airtimeCardsSoldTotal,
        airtimeSalesTotalsByCurrency: summary.airtimeSalesTotalsByCurrency,
        hasDiscrepancy: summary.hasDiscrepancy,
        discrepancyExplanation: discrepancyExplanation.trim().slice(0, 500),
        idempotencyKey,
        contributorUids: nextContributors,
        submittedAt: serverTimestamp(),
        submittedByUid: user.uid,
        submittedByName: user.fullName,
        updatedAt: serverTimestamp(),
      });

      const sessionSnap = await tx.get(sessionRef);
      const userSessionSnap = userSessionId !== report.sessionId ? await tx.get(userSessionRef) : null;

      tx.update(reportRef, updateFields);

      if (sessionSnap.exists()) {
        const sData = sessionSnap.data() as DutySession;
        if (user.role === 'ADMIN' || sData.employeeUid === user.uid) {
          tx.update(sessionRef, {
            status: 'SUBMITTED',
            endedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      if (userSessionSnap && userSessionSnap.exists()) {
        tx.update(userSessionRef, {
          status: 'SUBMITTED',
          endedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const approvalId = newDocId('appr');
      tx.set(doc(db, 'approvals', approvalId), stripUndefined({
        id: approvalId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        action: 'SUBMITTED',
        actorUid: user.uid,
        actorName: user.fullName,
        previousStatus: current.status,
        newStatus: 'SUBMITTED',
        reason: summary.hasDiscrepancy ? discrepancyExplanation.trim().slice(0, 500) : 'Balanced daily submission',
        createdAt: serverTimestamp(),
      }));

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), stripUndefined({
        id: auditId,
        actorUid: user.uid,
        actorName: user.fullName,
        actorRole: user.role,
        action: 'REPORT_SUBMITTED',
        entityType: 'daily_reports',
        entityId: report.id,
        branchId: report.branchId,
        details: `Submitted daily report for ${report.branchName} (${report.businessDate}, ${report.shiftName}). Discrepancies: ${summary.hasDiscrepancy ? 'Yes' : 'No'}.`,
        createdAt: serverTimestamp(),
      }));

      return {
        ...current,
        ...updateFields,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `daily_reports/${report.id}`);
  }
}

export async function approveAndLockDailyReport(reportId: string, admin: UserProfile, approvalNote = 'Approved and locked'): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can approve daily reports.');
  const reportRef = doc(db, 'daily_reports', reportId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(reportRef);
      if (!snap.exists()) throw new Error('Report not found.');
      const report = snap.data() as DailyReport;
      if (report.status !== 'SUBMITTED') {
        throw new Error(`Only SUBMITTED reports can be approved (current status: ${report.status}).`);
      }
      if (report.carryForwardApplied) {
        throw new Error('Carry-forward already applied for this report. Duplicate carry-forward blocked.');
      }

      tx.update(reportRef, stripUndefined({
        status: 'APPROVED',
        locked: true,
        carryForwardApplied: true,
        approvedAt: serverTimestamp(),
        approvedByUid: admin.uid,
        approvedByName: admin.fullName,
        updatedAt: serverTimestamp(),
      }));

      // Carry forward approved physical closing stock to stock_balances & append immutable movements
      for (const line of report.stockLines) {
        const closingQty = line.isCounted && line.actualStock !== null ? line.actualStock : line.expectedClosing;
        const balId = `${report.branchId}__${line.productId}`;
        tx.set(doc(db, 'stock_balances', balId), stripUndefined({
          id: balId,
          branchId: report.branchId,
          productId: line.productId,
          productCode: line.productCode,
          closingStock: Math.max(0, closingQty),
          lastBusinessDate: report.businessDate,
          lastReportId: report.id,
          reason: `Approved closing carry-forward from ${report.businessDate} (${report.shiftName})`,
          updatedByUid: admin.uid,
          updatedAt: serverTimestamp(),
        }));

        if (line.stockReceived > 0) {
          const recMovId = newDocId('mov');
          tx.set(doc(db, 'stock_movements', recMovId), stripUndefined({
            id: recMovId,
            branchId: report.branchId,
            branchName: report.branchName,
            productId: line.productId,
            productCode: line.productCode,
            movementType: 'RECEIVED',
            quantity: line.stockReceived,
            signedDelta: line.stockReceived,
            reference: report.id,
            reason: 'Approved daily stock received',
            businessDate: report.businessDate,
            reportId: report.id,
            sessionId: report.sessionId,
            employeeUid: report.submittedByUid || report.leadEmployeeUid,
            employeeName: report.submittedByName || report.leadEmployeeName,
            createdAt: serverTimestamp(),
          }));
        }

        if (line.totalSales > 0) {
          const soldMovId = newDocId('mov');
          tx.set(doc(db, 'stock_movements', soldMovId), stripUndefined({
            id: soldMovId,
            branchId: report.branchId,
            branchName: report.branchName,
            productId: line.productId,
            productCode: line.productCode,
            movementType: 'SOLD',
            quantity: line.totalSales,
            signedDelta: -line.totalSales,
            reference: report.id,
            reason: 'Approved daily sales/issued',
            businessDate: report.businessDate,
            reportId: report.id,
            sessionId: report.sessionId,
            employeeUid: report.submittedByUid || report.leadEmployeeUid,
            employeeName: report.submittedByName || report.leadEmployeeName,
            createdAt: serverTimestamp(),
          }));
        }

        const cfMovId = newDocId('mov');
        tx.set(doc(db, 'stock_movements', cfMovId), stripUndefined({
          id: cfMovId,
          branchId: report.branchId,
          branchName: report.branchName,
          productId: line.productId,
          productCode: line.productCode,
          movementType: 'CARRY_FORWARD',
          quantity: Math.max(0, closingQty),
          signedDelta: 0,
          reference: report.id,
          reason: `Carried forward closing balance (${closingQty})`,
          businessDate: report.businessDate,
          reportId: report.id,
          sessionId: report.sessionId,
          employeeUid: admin.uid,
          employeeName: admin.fullName,
          createdAt: serverTimestamp(),
        }));
      }

      // Carry forward approved physical closing airtime cards
      for (const aLine of report.airtimeLines) {
        const closingCards = aLine.isCounted && aLine.physicalClosingCards !== null
          ? aLine.physicalClosingCards
          : aLine.expectedClosingCards;
        const aBalId = `${report.branchId}__${aLine.denominationId}`;
        tx.set(doc(db, 'airtime_balances', aBalId), stripUndefined({
          id: aBalId,
          branchId: report.branchId,
          denominationId: aLine.denominationId,
          denominationLabel: aLine.denominationLabel,
          closingCards: Math.max(0, closingCards),
          lastBusinessDate: report.businessDate,
          lastReportId: report.id,
          reason: `Approved airtime carry-forward from ${report.businessDate}`,
          updatedByUid: admin.uid,
          updatedAt: serverTimestamp(),
        }));
      }

      const approvalId = newDocId('appr');
      tx.set(doc(db, 'approvals', approvalId), {
        id: approvalId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        action: 'APPROVED',
        actorUid: admin.uid,
        actorName: admin.fullName,
        previousStatus: report.status,
        newStatus: 'APPROVED',
        reason: approvalNote.slice(0, 500),
        createdAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'REPORT_APPROVED_AND_LOCKED',
        entityType: 'daily_reports',
        entityId: report.id,
        branchId: report.branchId,
        details: `Approved and locked report ${report.id}; closing balances carried forward.`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `daily_reports/${reportId}`);
  }
}

export async function rejectDailyReport(reportId: string, admin: UserProfile, reason: string): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can reject reports.');
  if (reason.trim().length < 5) throw new Error('Rejection reason must be at least 5 characters.');

  const reportRef = doc(db, 'daily_reports', reportId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(reportRef);
      if (!snap.exists()) throw new Error('Report not found.');
      const report = snap.data() as DailyReport;
      if (report.status !== 'SUBMITTED') {
        throw new Error('Only SUBMITTED reports can be rejected.');
      }

      tx.update(reportRef, {
        status: 'REJECTED',
        locked: false,
        rejectedAt: serverTimestamp(),
        rejectedByUid: admin.uid,
        rejectedByName: admin.fullName,
        rejectionReason: reason.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });

      const approvalId = newDocId('appr');
      tx.set(doc(db, 'approvals', approvalId), {
        id: approvalId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        action: 'REJECTED',
        actorUid: admin.uid,
        actorName: admin.fullName,
        previousStatus: report.status,
        newStatus: 'REJECTED',
        reason: reason.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'REPORT_REJECTED',
        entityType: 'daily_reports',
        entityId: report.id,
        branchId: report.branchId,
        details: `Rejected report ${report.id}. Reason: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `daily_reports/${reportId}`);
  }
}

export async function reopenDailyReport(reportId: string, admin: UserProfile, reason: string): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can reopen locked reports.');
  if (reason.trim().length < 5) throw new Error('Reopening reason must be at least 5 characters.');

  const reportRef = doc(db, 'daily_reports', reportId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(reportRef);
      if (!snap.exists()) throw new Error('Report not found.');
      const report = snap.data() as DailyReport;

      tx.update(reportRef, {
        status: 'REOPENED',
        locked: false,
        carryForwardApplied: false,
        reopenedAt: serverTimestamp(),
        reopenedByUid: admin.uid,
        reopenedReason: reason.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });

      const approvalId = newDocId('appr');
      tx.set(doc(db, 'approvals', approvalId), {
        id: approvalId,
        reportId: report.id,
        branchId: report.branchId,
        businessDate: report.businessDate,
        action: 'REOPENED',
        actorUid: admin.uid,
        actorName: admin.fullName,
        previousStatus: report.status,
        newStatus: 'REOPENED',
        reason: reason.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'REPORT_REOPENED',
        entityType: 'daily_reports',
        entityId: report.id,
        branchId: report.branchId,
        details: `Reopened report ${report.id} from ${report.status}. Reason: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `daily_reports/${reportId}`);
  }
}

export async function setInitialOpeningBalance(params: {
  admin: UserProfile;
  branch: Branch;
  product: Product;
  openingQuantity: number;
  reason: string;
}): Promise<void> {
  const { admin, branch, product, openingQuantity, reason } = params;
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can set initial opening balances.');
  if (!Number.isInteger(openingQuantity) || openingQuantity < 0) throw new Error('Quantity must be a non-negative integer.');
  if (reason.trim().length < 5) throw new Error('Mandatory reason is required (min 5 chars).');

  const balId = `${branch.id}__${product.id}`;
  const today = getHarareBusinessDate();

  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'stock_balances', balId), {
        id: balId,
        branchId: branch.id,
        productId: product.id,
        productCode: product.code,
        closingStock: openingQuantity,
        lastBusinessDate: today,
        lastReportId: 'INITIAL_BALANCE',
        reason: reason.trim().slice(0, 300),
        updatedByUid: admin.uid,
        updatedAt: serverTimestamp(),
      });

      const movId = newDocId('mov');
      tx.set(doc(db, 'stock_movements', movId), {
        id: movId,
        branchId: branch.id,
        branchName: branch.name,
        productId: product.id,
        productCode: product.code,
        movementType: 'OPENING_BALANCE',
        quantity: openingQuantity,
        signedDelta: openingQuantity,
        reference: 'INITIAL_OPENING_BALANCE',
        reason: reason.trim().slice(0, 300),
        businessDate: today,
        employeeUid: admin.uid,
        employeeName: admin.fullName,
        createdAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'INITIAL_OPENING_BALANCE_SET',
        entityType: 'stock_balances',
        entityId: balId,
        branchId: branch.id,
        details: `Set initial stock balance for ${product.code} at ${branch.name} to ${openingQuantity}. Reason: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stock_balances/${balId}`);
  }
}

export async function setInitialAirtimeBalance(params: {
  admin: UserProfile;
  branch: Branch;
  denomination: AirtimeDenomination;
  openingCards: number;
  reason: string;
}): Promise<void> {
  const { admin, branch, denomination, openingCards, reason } = params;
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can set initial airtime card balances.');
  if (!Number.isInteger(openingCards) || openingCards < 0) throw new Error('Card count must be a non-negative integer.');
  if (reason.trim().length < 5) throw new Error('Mandatory reason is required (min 5 chars).');

  const balId = `${branch.id}__${denomination.id}`;
  const today = getHarareBusinessDate();

  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'airtime_balances', balId), {
        id: balId,
        branchId: branch.id,
        denominationId: denomination.id,
        denominationLabel: denomination.label,
        closingCards: openingCards,
        lastBusinessDate: today,
        lastReportId: 'INITIAL_BALANCE',
        reason: reason.trim().slice(0, 300),
        updatedByUid: admin.uid,
        updatedAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'INITIAL_AIRTIME_BALANCE_SET',
        entityType: 'airtime_balances',
        entityId: balId,
        branchId: branch.id,
        details: `Set initial airtime card balance for ${denomination.label} at ${branch.name} to ${openingCards}. Reason: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `airtime_balances/${balId}`);
  }
}

export async function transferStockBetweenBranches(params: {
  admin: UserProfile;
  sourceBranch: Branch;
  targetBranch: Branch;
  product: Product;
  quantity: number;
  reference: string;
  reason: string;
}): Promise<void> {
  const { admin, sourceBranch, targetBranch, product, quantity, reference, reason } = params;
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can execute branch stock transfers.');
  if (sourceBranch.id === targetBranch.id) throw new Error('Source and target branch must differ.');
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error('Transfer quantity must be a positive integer.');

  const srcBalId = `${sourceBranch.id}__${product.id}`;
  const dstBalId = `${targetBranch.id}__${product.id}`;
  const today = getHarareBusinessDate();
  const refCode = reference.trim() || `TRF-${Date.now()}`;

  try {
    await runTransaction(db, async (tx) => {
      const srcSnap = await tx.get(doc(db, 'stock_balances', srcBalId));
      const dstSnap = await tx.get(doc(db, 'stock_balances', dstBalId));

      const srcQty = srcSnap.exists() ? (srcSnap.data() as StockBalance).closingStock : 0;
      const dstQty = dstSnap.exists() ? (dstSnap.data() as StockBalance).closingStock : 0;
      if (srcQty < quantity) {
        throw new Error(`Insufficient stock at ${sourceBranch.name}: available ${srcQty}, requested ${quantity}.`);
      }

      tx.set(doc(db, 'stock_balances', srcBalId), {
        id: srcBalId,
        branchId: sourceBranch.id,
        productId: product.id,
        productCode: product.code,
        closingStock: srcQty - quantity,
        lastBusinessDate: today,
        lastReportId: refCode,
        reason: `Transfer out to ${targetBranch.name}`,
        updatedByUid: admin.uid,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'stock_balances', dstBalId), {
        id: dstBalId,
        branchId: targetBranch.id,
        productId: product.id,
        productCode: product.code,
        closingStock: dstQty + quantity,
        lastBusinessDate: today,
        lastReportId: refCode,
        reason: `Transfer in from ${sourceBranch.name}`,
        updatedByUid: admin.uid,
        updatedAt: serverTimestamp(),
      });

      const outMovId = newDocId('mov');
      tx.set(doc(db, 'stock_movements', outMovId), {
        id: outMovId,
        branchId: sourceBranch.id,
        branchName: sourceBranch.name,
        targetBranchId: targetBranch.id,
        productId: product.id,
        productCode: product.code,
        movementType: 'TRANSFER_OUT',
        quantity,
        signedDelta: -quantity,
        reference: refCode,
        reason: reason.trim().slice(0, 300),
        businessDate: today,
        employeeUid: admin.uid,
        employeeName: admin.fullName,
        createdAt: serverTimestamp(),
      });

      const inMovId = newDocId('mov');
      tx.set(doc(db, 'stock_movements', inMovId), {
        id: inMovId,
        branchId: targetBranch.id,
        branchName: targetBranch.name,
        targetBranchId: sourceBranch.id,
        productId: product.id,
        productCode: product.code,
        movementType: 'TRANSFER_IN',
        quantity,
        signedDelta: quantity,
        reference: refCode,
        reason: reason.trim().slice(0, 300),
        businessDate: today,
        employeeUid: admin.uid,
        employeeName: admin.fullName,
        createdAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'BRANCH_STOCK_TRANSFER',
        entityType: 'stock_movements',
        entityId: refCode,
        branchId: sourceBranch.id,
        details: `Transferred ${quantity} ${product.code} from ${sourceBranch.name} to ${targetBranch.name} (${refCode}).`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stock_movements');
  }
}

export async function recordControlledStockMovement(params: {
  admin: UserProfile;
  branch: Branch;
  product: Product;
  movementType: Extract<MovementType, 'RECEIVED' | 'RETURN' | 'ADJUSTMENT'>;
  quantity: number;
  signedDelta: number;
  reference: string;
  reason: string;
}): Promise<void> {
  const { admin, branch, product, movementType, quantity, signedDelta, reference, reason } = params;
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can post ledger adjustments.');
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error('Quantity must be a positive integer.');
  if (reason.trim().length < 5) throw new Error('Mandatory reason required.');

  const balId = `${branch.id}__${product.id}`;
  const today = getHarareBusinessDate();

  try {
    await runTransaction(db, async (tx) => {
      const balSnap = await tx.get(doc(db, 'stock_balances', balId));
      const curr = balSnap.exists() ? (balSnap.data() as StockBalance).closingStock : 0;
      const next = curr + signedDelta;
      if (next < 0) {
        throw new Error(`Adjustment would make ${product.code} balance negative (${next}).`);
      }

      tx.set(doc(db, 'stock_balances', balId), {
        id: balId,
        branchId: branch.id,
        productId: product.id,
        productCode: product.code,
        closingStock: next,
        lastBusinessDate: today,
        lastReportId: reference.trim() || 'ADMIN_ADJUSTMENT',
        reason: reason.trim().slice(0, 300),
        updatedByUid: admin.uid,
        updatedAt: serverTimestamp(),
      });

      const movId = newDocId('mov');
      tx.set(doc(db, 'stock_movements', movId), {
        id: movId,
        branchId: branch.id,
        branchName: branch.name,
        productId: product.id,
        productCode: product.code,
        movementType,
        quantity,
        signedDelta,
        reference: reference.trim().slice(0, 120) || 'ADMIN_ADJ',
        reason: reason.trim().slice(0, 300),
        businessDate: today,
        employeeUid: admin.uid,
        employeeName: admin.fullName,
        createdAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: `LEDGER_${movementType}`,
        entityType: 'stock_movements',
        entityId: movId,
        branchId: branch.id,
        details: `${movementType} ${signedDelta >= 0 ? '+' : ''}${signedDelta} ${product.code} at ${branch.name}. Reason: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stock_movements');
  }
}

export async function saveProduct(admin: UserProfile, product: Partial<Product> & { code: string; name: string }): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Admin required.');
  const id = product.id || `prod-${product.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  const ref = doc(db, 'products', id);
  const existingSnap = await getDoc(ref);

  try {
    if (existingSnap.exists()) {
      await updateDoc(ref, stripUndefined({
        code: product.code.trim().toUpperCase(),
        name: product.name.trim(),
        category: product.category || 'Vouchers',
        unit: product.unit || 'Units',
        active: product.active ?? true,
        sortOrder: product.sortOrder ?? 10,
        updatedAt: serverTimestamp(),
      }));
    } else {
      await setDoc(ref, stripUndefined({
        id,
        code: product.code.trim().toUpperCase(),
        name: product.name.trim(),
        category: product.category || 'Vouchers',
        unit: product.unit || 'Units',
        active: product.active ?? true,
        sortOrder: product.sortOrder ?? 10,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }
    await writeAuditLog({
      actorUid: admin.uid,
      actorName: admin.fullName,
      actorRole: 'ADMIN',
      action: existingSnap.exists() ? 'PRODUCT_UPDATED' : 'PRODUCT_CREATED',
      entityType: 'products',
      entityId: id,
      details: `Product ${product.code.trim().toUpperCase()} (${product.name.trim()}) saved.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `products/${id}`);
  }
}

export async function createOrUpdateDenominationRate(params: {
  admin: UserProfile;
  denominationId?: string;
  label: string;
  faceValue: number;
  currency: CurrencyCode;
  newRate: number;
  effectiveDate: string;
  reason: string;
  active: boolean;
  existingHistory: AirtimeRateHistory[];
}): Promise<void> {
  const { admin, denominationId, label, faceValue, currency, newRate, effectiveDate, reason, active, existingHistory } = params;
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can configure airtime rates.');

  const id = denominationId || `denom-${faceValue}-${currency.toLowerCase()}-${Date.now().toString(36)}`;
  const check = validateRateConfiguration({ id }, newRate, effectiveDate, reason, existingHistory);
  if (!check.valid) {
    throw new Error(check.error);
  }

  const denomRef = doc(db, 'airtime_denominations', id);
  const histId = newDocId('ratehist');

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(denomRef);
      if (snap.exists()) {
        tx.update(denomRef, {
          label: label.trim(),
          faceValue,
          currency,
          currentRate: newRate,
          effectiveDate,
          active,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(denomRef, {
          id,
          label: label.trim(),
          faceValue,
          currency,
          currentRate: newRate,
          effectiveDate,
          active,
          sortOrder: Math.round(faceValue * 10),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'airtime_rate_history', histId), {
        id: histId,
        denominationId: id,
        denominationLabel: label.trim(),
        rate: newRate,
        currency,
        effectiveDate,
        changedByUid: admin.uid,
        changedByName: admin.fullName,
        reason: reason.trim().slice(0, 300),
        changedAt: serverTimestamp(),
      });

      const auditId = newDocId('audit');
      tx.set(doc(db, 'audit_logs', auditId), {
        id: auditId,
        actorUid: admin.uid,
        actorName: admin.fullName,
        actorRole: 'ADMIN',
        action: 'AIRTIME_RATE_CONFIGURED',
        entityType: 'airtime_denominations',
        entityId: id,
        details: `${label.trim()} rate set to ${newRate} ${currency} (effective ${effectiveDate}). Reason: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `airtime_denominations/${id}`);
  }
}

export async function fetchRateHistory(): Promise<AirtimeRateHistory[]> {
  try {
    const snap = await getDocs(query(collection(db, 'airtime_rate_history'), orderBy('changedAt', 'desc'), limit(150)));
    return snap.docs.map((d) => d.data() as AirtimeRateHistory);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'airtime_rate_history');
  }
}

export async function fetchStockMovements(user: UserProfile): Promise<StockMovement[]> {
  try {
    const q = user.role === 'ADMIN'
      ? query(collection(db, 'stock_movements'), orderBy('createdAt', 'desc'), limit(250))
      : query(collection(db, 'stock_movements'), where('employeeUid', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as StockMovement);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'stock_movements');
  }
}

export async function fetchStockBalances(admin: UserProfile): Promise<StockBalance[]> {
  if (admin.role !== 'ADMIN') return [];
  try {
    const snap = await getDocs(collection(db, 'stock_balances'));
    return snap.docs.map((d) => d.data() as StockBalance);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'stock_balances');
  }
}

export async function fetchAuditLogs(admin: UserProfile): Promise<AuditLog[]> {
  if (admin.role !== 'ADMIN') return [];
  try {
    const snap = await getDocs(query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(300)));
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'audit_logs');
  }
}

export async function fetchAllUsersAndInvites(admin: UserProfile): Promise<{ users: UserProfile[]; invites: EmployeeInvite[] }> {
  if (admin.role !== 'ADMIN') return { users: [], invites: [] };
  try {
    const [uSnap, iSnap] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'employee_invites')),
    ]);
    return {
      users: uSnap.docs.map((d) => d.data() as UserProfile),
      invites: iSnap.docs.map((d) => d.data() as EmployeeInvite),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function saveEmployeeInvite(params: {
  admin: UserProfile;
  email: string;
  fullName: string;
  role: UserRole;
  branch: Branch;
  defaultShiftId: string;
  status: 'ACTIVE' | 'SUSPENDED';
}): Promise<void> {
  const { admin, email, fullName, role, branch, defaultShiftId, status } = params;
  if (admin.role !== 'ADMIN') throw new Error('Only administrators can provision accounts.');
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail.includes('@')) throw new Error('Valid email address is required.');

  const inviteRef = doc(db, 'employee_invites', normalizedEmail);
  const existingSnap = await getDoc(inviteRef);

  try {
    if (existingSnap.exists()) {
      await updateDoc(inviteRef, {
        fullName: fullName.trim(),
        role,
        branchId: branch.id,
        branchName: branch.name,
        defaultShiftId,
        status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(inviteRef, {
        email: normalizedEmail,
        fullName: fullName.trim(),
        role,
        branchId: branch.id,
        branchName: branch.name,
        defaultShiftId,
        status,
        createdBy: admin.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      actorUid: admin.uid,
      actorName: admin.fullName,
      actorRole: 'ADMIN',
      action: 'EMPLOYEE_INVITE_SAVED',
      entityType: 'employee_invites',
      entityId: normalizedEmail,
      branchId: branch.id,
      details: `Provisioned ${normalizedEmail} (${fullName.trim()}) as ${role} at ${branch.name} (${status}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `employee_invites/${normalizedEmail}`);
  }
}

export async function updateExistingUserAccount(params: {
  admin: UserProfile;
  targetUser: UserProfile;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  branchId: string;
  branchName: string;
  defaultShiftId: string;
}): Promise<void> {
  const { admin, targetUser, fullName, role, status, branchId, branchName, defaultShiftId } = params;
  if (admin.role !== 'ADMIN') throw new Error('Admin privileges required.');

  const userRef = doc(db, 'users', targetUser.uid);
  try {
    await updateDoc(userRef, {
      fullName: fullName.trim(),
      role,
      status,
      branchId,
      branchName,
      defaultShiftId,
      updatedAt: serverTimestamp(),
    });

    if (role === 'ADMIN' && status === 'ACTIVE') {
      const markerRef = doc(db, 'admins', targetUser.uid);
      const markerSnap = await getDoc(markerRef);
      if (!markerSnap.exists()) {
        await setDoc(markerRef, {
          uid: targetUser.uid,
          email: targetUser.email,
          grantedBy: admin.uid,
          createdAt: serverTimestamp(),
        });
      }
    }

    await writeAuditLog({
      actorUid: admin.uid,
      actorName: admin.fullName,
      actorRole: 'ADMIN',
      action: 'USER_ACCOUNT_UPDATED',
      entityType: 'users',
      entityId: targetUser.uid,
      branchId: branchId || undefined,
      details: `Updated ${targetUser.email}: role=${role}, status=${status}, branch=${branchName || 'Unassigned'}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function saveBranch(admin: UserProfile, branch: Partial<Branch> & { code: string; name: string }): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Admin required.');
  const id = branch.id || `branch-${branch.code.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
  const ref = doc(db, 'branches', id);
  const snap = await getDoc(ref);

  try {
    if (snap.exists()) {
      await updateDoc(ref, stripUndefined({
        code: branch.code.trim().toUpperCase(),
        name: branch.name.trim(),
        location: branch.location || '',
        allowMultiEmployeePerShift: Boolean(branch.allowMultiEmployeePerShift),
        allowNegativeStockException: Boolean(branch.allowNegativeStockException),
        active: branch.active ?? true,
        updatedAt: serverTimestamp(),
      }));
    } else {
      await setDoc(ref, stripUndefined({
        id,
        code: branch.code.trim().toUpperCase(),
        name: branch.name.trim(),
        location: branch.location || '',
        allowMultiEmployeePerShift: Boolean(branch.allowMultiEmployeePerShift),
        allowNegativeStockException: Boolean(branch.allowNegativeStockException),
        active: branch.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }
    await writeAuditLog({
      actorUid: admin.uid,
      actorName: admin.fullName,
      actorRole: 'ADMIN',
      action: snap.exists() ? 'BRANCH_UPDATED' : 'BRANCH_CREATED',
      entityType: 'branches',
      entityId: id,
      branchId: id,
      details: `Branch ${branch.name.trim()} (${branch.code.trim().toUpperCase()}) saved.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `branches/${id}`);
  }
}

export async function saveShift(admin: UserProfile, shift: Partial<Shift> & { name: string; startTime: string; endTime: string }): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Admin required.');
  const id = shift.id || `shift-${shift.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
  const ref = doc(db, 'shifts', id);
  const snap = await getDoc(ref);

  try {
    if (snap.exists()) {
      await updateDoc(ref, {
        name: shift.name.trim(),
        startTime: shift.startTime,
        endTime: shift.endTime,
        active: shift.active ?? true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id,
        name: shift.name.trim(),
        startTime: shift.startTime,
        endTime: shift.endTime,
        active: shift.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      actorUid: admin.uid,
      actorName: admin.fullName,
      actorRole: 'ADMIN',
      action: snap.exists() ? 'SHIFT_UPDATED' : 'SHIFT_CREATED',
      entityType: 'shifts',
      entityId: id,
      details: `Shift ${shift.name.trim()} (${shift.startTime}-${shift.endTime}) saved.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shifts/${id}`);
  }
}

export async function updateSystemSettings(admin: UserProfile, settings: Omit<SystemSettings, 'id' | 'initialized' | 'updatedByUid' | 'updatedAt'>): Promise<void> {
  if (admin.role !== 'ADMIN') throw new Error('Admin required.');
  const ref = doc(db, 'system_settings', 'default');
  try {
    await setDoc(ref, {
      id: 'default',
      companyName: settings.companyName.trim(),
      timezone: 'Africa/Harare',
      defaultCurrency: settings.defaultCurrency,
      allowCurrencyMixing: settings.allowCurrencyMixing,
      usdToZigRate: settings.usdToZigRate || 26.5,
      initialized: true,
      updatedByUid: admin.uid,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: admin.uid,
      actorName: admin.fullName,
      actorRole: 'ADMIN',
      action: 'SYSTEM_SETTINGS_UPDATED',
      entityType: 'system_settings',
      entityId: 'default',
      details: `Updated settings: defaultCurrency=${settings.defaultCurrency}, allowCurrencyMixing=${settings.allowCurrencyMixing}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'system_settings/default');
  }
}

export { generateIdempotencyKey };
