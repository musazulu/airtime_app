import { useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { ShieldCheck, Building2, Clock, LogOut, AlertCircle } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { getHarareBusinessDate, formatHarareTime } from '../lib/timezone';
import { UserProfile } from '../types/domain';

interface LoginScreenProps {
  currentUser: UserProfile | null;
  authLoading: boolean;
  authError: string | null;
  onRetryProfile: () => void;
}

export function LoginScreen({ currentUser, authLoading, authError, onRetryProfile }: LoginScreenProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    setLocalError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setLocalError(msg);
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const todayHarare = getHarareBusinessDate();
  const timeHarare = formatHarareTime();

  // Signed in, but pending branch assignment or suspended
  if (currentUser && currentUser.status !== 'ACTIVE') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 text-blue-700 mb-6">
            <Building2 className="h-6 w-6" />
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">DSASMS Operations</span>
          </div>

          <h1 className="font-display text-xl font-semibold text-slate-900 mb-2">
            {currentUser.status === 'SUSPENDED' ? 'Account Suspended' : 'Branch Assignment Required'}
          </h1>

          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            {currentUser.status === 'SUSPENDED'
              ? `Your account (${currentUser.email}) is currently suspended. Contact an administrator to restore duty access.`
              : `Signed in as ${currentUser.fullName} (${currentUser.email}). Your account has not yet been assigned to an active branch or shift. An administrator must activate your branch assignment before you can start a duty session.`}
          </p>

          <div className="border-t border-slate-200 pt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 font-mono-tabular">
              Harare Business Date: {todayHarare}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onRetryProfile}
                className="px-4 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap"
              >
                Check Assignment
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-6">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between py-2">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
          DSASMS
        </span>
        <div className="flex items-center gap-3 text-xs text-slate-500 font-mono-tabular">
          <Clock className="h-3.5 w-3.5 text-slate-400" />
          <span>Africa/Harare · {todayHarare} {timeHarare}</span>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center my-auto py-8">
        <div className="lg:col-span-7 space-y-5">
          <div className="text-xs font-medium text-blue-700">
            Daily Stock & Airtime Sales Management System
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight text-balance">
            Accurate daily stock reconciliation and airtime sales control
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            Replace manual reconciliation spreadsheets with authenticated shift duty sessions, automatic opening balance carry-forward, administrator-controlled airtime rates, and verified audit trails.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200">
            <div>
              <div className="text-sm font-semibold text-slate-900">Carry-Forward Ledger</div>
              <div className="text-xs text-slate-500 mt-1">Approved closing balances automatically seed the next shift.</div>
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Rate Governance</div>
              <div className="text-xs text-slate-500 mt-1">Denomination multiplication rates locked on finalized records.</div>
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Multi-Currency Ready</div>
              <div className="text-xs text-slate-500 mt-1">Separate ZiG and USD reporting with Excel, CSV, and PDF export.</div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-2.5 text-slate-900 mb-2">
              <ShieldCheck className="h-5 w-5 text-blue-700" />
              <h2 className="font-display text-lg font-semibold">Staff & Administrator Sign In</h2>
            </div>
            <p className="text-sm text-slate-600 mb-6">
              Sign in with your verified Google account. Access is governed by your assigned branch, shift, and system role.
            </p>

            {(localError || authError) && (
              <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{localError || authError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={signingIn || authLoading}
              onClick={handleGoogleLogin}
              className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-3 cursor-pointer"
            >
              <svg className="h-4 w-4 shrink-0 bg-white rounded-full p-0.5" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              <span>{signingIn || authLoading ? 'Signing In...' : 'Sign in with Google'}</span>
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 space-y-1.5">
              <div>· Every submission is permanently attributed to your authenticated profile.</div>
              <div>· Unassigned employees must be activated by an Administrator before entering stock.</div>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-xs text-slate-400 flex items-center justify-between py-2 border-t border-slate-200">
        <span>DSASMS Financial & Inventory Reconciliation</span>
        <span>Timezone: Africa/Harare (CAT)</span>
      </footer>
    </div>
  );
}
