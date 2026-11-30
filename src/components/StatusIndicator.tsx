import { AlertTriangle, CheckCircle2, Clock, Lock, MinusCircle, XCircle } from 'lucide-react';
import { ReportStatus, VarianceStatus } from '../types/domain';

export function VarianceStatusLabel({ status }: { status: VarianceStatus }) {
  if (status === 'BALANCED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Balanced</span>
      </span>
    );
  }
  if (status === 'SHORTAGE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        <span>Shortage</span>
      </span>
    );
  }
  if (status === 'EXCESS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>Excess</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
      <MinusCircle className="h-3.5 w-3.5 shrink-0" />
      <span>Not Counted</span>
    </span>
  );
}

export function ReportStatusLabel({ status, locked }: { status: ReportStatus; locked?: boolean }) {
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        <span>Approved{locked ? ' · Locked' : ''}</span>
      </span>
    );
  }
  if (status === 'SUBMITTED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        <span>Submitted</span>
      </span>
    );
  }
  if (status === 'REJECTED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        <span>Rejected</span>
      </span>
    );
  }
  if (status === 'REOPENED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>Reopened</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
      <Clock className="h-3.5 w-3.5 shrink-0" />
      <span>Draft</span>
    </span>
  );
}
