import { CalculatedAirtimeLine, CalculatedStockLine } from '../types/domain';

export interface LocalDraftSnapshot {
  reportId: string;
  branchId: string;
  businessDate: string;
  shiftId: string;
  stockLines: CalculatedStockLine[];
  airtimeLines: CalculatedAirtimeLine[];
  discrepancyExplanation: string;
  pendingSync: boolean;
  lastLocalSavedAt: string;
  lastServerSyncedAt?: string;
}

const DRAFT_PREFIX = 'dsasms_draft_v1_';

export function getDraftStorageKey(reportId: string): string {
  return `${DRAFT_PREFIX}${reportId}`;
}

export function saveLocalDraft(snapshot: LocalDraftSnapshot): void {
  try {
    localStorage.setItem(getDraftStorageKey(snapshot.reportId), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadLocalDraft(reportId: string): LocalDraftSnapshot | null {
  try {
    const raw = localStorage.getItem(getDraftStorageKey(reportId));
    if (!raw) return null;
    return JSON.parse(raw) as LocalDraftSnapshot;
  } catch {
    return null;
  }
}

export function markLocalDraftSynced(reportId: string): void {
  const existing = loadLocalDraft(reportId);
  if (!existing) return;
  saveLocalDraft({
    ...existing,
    pendingSync: false,
    lastServerSyncedAt: new Date().toISOString(),
  });
}

export function clearLocalDraft(reportId: string): void {
  try {
    localStorage.removeItem(getDraftStorageKey(reportId));
  } catch {
    // Ignore
  }
}

export function listPendingOfflineDrafts(): LocalDraftSnapshot[] {
  const results: LocalDraftSnapshot[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(DRAFT_PREFIX)) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as LocalDraftSnapshot;
          if (parsed.pendingSync) results.push(parsed);
        }
      }
    }
  } catch {
    // Ignore
  }
  return results;
}

export function generateIdempotencyKey(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}
