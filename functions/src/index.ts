import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import Decimal from 'decimal.js';

admin.initializeApp();
const db = admin.firestore();

export const approveAndCarryForwardReport = onCall(async (request) => {
  if (!request.auth || !request.auth.token.email_verified) {
    throw new HttpsError('unauthenticated', 'Verified authentication required.');
  }

  const adminMarker = await db.collection('admins').doc(request.auth.uid).get();
  if (!adminMarker.exists) {
    throw new HttpsError('permission-denied', 'Administrator privileges required.');
  }

  const { reportId, note } = request.data as { reportId: string; note?: string };
  if (!reportId || typeof reportId !== 'string') {
    throw new HttpsError('invalid-argument', 'Valid reportId required.');
  }

  const reportRef = db.collection('daily_reports').doc(reportId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(reportRef);
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Daily report not found.');
    }
    const report = snap.data()!;
    if (report.status !== 'SUBMITTED' || report.carryForwardApplied) {
      throw new HttpsError('failed-precondition', 'Report is not awaiting approval or already carried forward.');
    }

    // Re-verify airtime sales server-side using authoritative denomination rates
    for (const aLine of report.airtimeLines || []) {
      const expectedTotal = new Decimal(aLine.cardsSold).times(new Decimal(aLine.appliedRate)).toDecimalPlaces(2).toNumber();
      if (Math.abs(expectedTotal - aLine.calculatedSales) > 0.02) {
        throw new HttpsError('data-loss', `Server arithmetic mismatch on ${aLine.denominationLabel}.`);
      }
      const closingCards = aLine.isCounted ? aLine.physicalClosingCards : aLine.expectedClosingCards;
      tx.set(db.collection('airtime_balances').doc(`${report.branchId}__${aLine.denominationId}`), {
        id: `${report.branchId}__${aLine.denominationId}`,
        branchId: report.branchId,
        denominationId: aLine.denominationId,
        denominationLabel: aLine.denominationLabel,
        closingCards: Math.max(0, closingCards),
        lastBusinessDate: report.businessDate,
        lastReportId: reportId,
        updatedByUid: request.auth!.uid,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }

    for (const sLine of report.stockLines || []) {
      const closingStock = sLine.isCounted ? sLine.actualStock : sLine.expectedClosing;
      tx.set(db.collection('stock_balances').doc(`${report.branchId}__${sLine.productId}`), {
        id: `${report.branchId}__${sLine.productId}`,
        branchId: report.branchId,
        productId: sLine.productId,
        productCode: sLine.productCode,
        closingStock: Math.max(0, closingStock),
        lastBusinessDate: report.businessDate,
        lastReportId: reportId,
        updatedByUid: request.auth!.uid,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }

    tx.update(reportRef, {
      status: 'APPROVED',
      locked: true,
      carryForwardApplied: true,
      approvedAt: admin.firestore.FieldValue.serverTimestamp(),
      approvedByUid: request.auth!.uid,
      approvedByName: request.auth!.token.name || request.auth!.token.email,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const apprId = `appr_${Date.now()}`;
    tx.set(db.collection('approvals').doc(apprId), {
      id: apprId,
      reportId,
      branchId: report.branchId,
      businessDate: report.businessDate,
      action: 'APPROVED',
      actorUid: request.auth!.uid,
      actorName: request.auth!.token.name || request.auth!.token.email,
      previousStatus: report.status,
      newStatus: 'APPROVED',
      reason: note || 'Approved via Cloud Function',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  return { ok: true, reportId };
});
