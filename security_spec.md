# DSASMS Security Specification & Adversarial Test Plan

## 1. Core Data Invariants
1. **Authenticated & Verified Access Only**: Every read/write requires `request.auth != null` and `request.auth.token.email_verified == true`.
2. **Zero Self-Assigned Roles**: A standard user cannot set `role: 'ADMIN'` or `status: 'ACTIVE'` on their own `users/{uid}` document unless matched against a trusted `employee_invites/{email}` created by an admin or the bootstrapped admin (`jekezulu28@gmail.com`).
3. **Branch Isolation**: An active employee can only read/write `duty_sessions`, `daily_reports`, `stock_reconciliations`, `stock_counts`, `airtime_reconciliations`, `airtime_sales`, and `stock_movements` belonging to their own `branchId` (fetched from `users/{request.auth.uid}`).
4. **Rate & Formula Integrity**: Employees cannot create or modify `airtime_denominations`, `airtime_rate_history`, `products`, `branches`, `shifts`, `system_settings`, or `stock_balances`.
5. **Immutable Records & Locking**:
   - `daily_reports` with `status == 'APPROVED'` or `locked == true` cannot be modified by employees.
   - `daily_reports` with `status == 'SUBMITTED'` are read-only to employees until an Admin rejects or reopens them.
   - `stock_movements`, `airtime_rate_history`, `approvals`, and `audit_logs` are append-only and cannot be updated or deleted by employees.
6. **Non-Negative & Bounded Quantities**: All stock/card integers must be `>= 0` and bounded (`<= 100000000`); all strings are length-bounded; document IDs match `^[a-zA-Z0-9_\-]+$`.
7. **Server Timestamps**: `createdAt`, `updatedAt`, `startedAt`, `countedAt`, `changedAt` must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Promotion Payload**: User creates `/users/{uid}` with `role: 'ADMIN'` and `status: 'ACTIVE'` without an admin invite -> `PERMISSION_DENIED`.
2. **Ghost Field Shadow Update**: Employee updates `/daily_reports/{id}` adding `approvedByUid: 'hacker'` or `isVerified: true` -> `PERMISSION_DENIED`.
3. **Spoofed Unverified Admin**: Request with `token.email == 'jekezulu28@gmail.com'` and `token.email_verified == false` -> `PERMISSION_DENIED`.
4. **Cross-Branch Read/List**: Employee assigned to `branch-harare-cbd` queries `/daily_reports` with `branchId == 'branch-bulawayo'` -> `PERMISSION_DENIED`.
5. **Edit Approved Report**: Employee attempts to update `/daily_reports/{id}` when `existing().status == 'APPROVED'` or `existing().locked == true` -> `PERMISSION_DENIED`.
6. **Employee Rate Tampering**: Employee attempts to update `currentRate` on `/airtime_denominations/airtime-1` -> `PERMISSION_DENIED`.
7. **Audit Log Deletion/Tampering**: Employee or admin attempts to delete or overwrite `/audit_logs/{id}` -> `PERMISSION_DENIED`.
8. **Negative Stock Injection**: Employee submits `/stock_reconciliations/{id}` with `openingStock: -50` or `stockReceived: -10` -> `PERMISSION_DENIED`.
9. **ID Poisoning**: Write to `/daily_reports/` with a 500-character document ID containing invalid characters -> `PERMISSION_DENIED`.
10. **PII Blanket Read**: Employee attempts to `get` or `list` another user's `/users/{otherUid}` document -> `PERMISSION_DENIED`.
11. **Backdated Timestamp Forgery**: Employee creates `/stock_movements/{id}` with client-forged `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
12. **Carry-Forward Balance Tampering**: Employee attempts direct write to `/stock_balances/{id}` or `/airtime_balances/{id}` -> `PERMISSION_DENIED`.
