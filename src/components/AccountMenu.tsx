import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Cloud, CloudOff, Loader2, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import type { User } from 'firebase/auth';

export type CloudSyncStatus = 'local' | 'syncing' | 'synced' | 'error';

interface AccountMenuProps {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  syncStatus: CloudSyncStatus;
  syncMessage: string | null;
  lastCloudSyncAt: string;
  onSignIn: () => void;
  onSyncNow: () => void;
  onSignOut: () => void;
}

function formatCloudTime(iso: string): string {
  if (!iso) return 'Not yet synced';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Not yet synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Synced just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  return `Synced ${Math.floor(diffHr / 24)}d ago`;
}

function GoogleIcon() {
  return (
    <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function AccountMenu({
  user,
  authReady,
  isSigningIn,
  syncStatus,
  syncMessage,
  lastCloudSyncAt,
  onSignIn,
  onSyncNow,
  onSignOut,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.photoURL]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!authReady) {
    return (
      <div className="h-8 w-20 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] animate-pulse shrink-0" />
    );
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={onSignIn}
        disabled={isSigningIn}
        className="h-8 px-3 rounded-lg bg-white border border-[#CBD5E1] text-[#0F172A] text-[12.5px] font-semibold inline-flex items-center gap-2 hover:bg-[#F8FAFC] hover:border-[#94A3B8] active:scale-[0.98] transition-all cursor-pointer shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)] disabled:opacity-60"
        title="Sign in with Google to sync your scans, saved jobs, and profile across Chrome profiles"
      >
        {isSigningIn ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
        ) : (
          <GoogleIcon />
        )}
        <span>{isSigningIn ? 'Signing in…' : 'Sign in'}</span>
      </button>
    );
  }

  const displayName = user.displayName || user.email?.split('@')[0] || 'Account';
  const shortName = displayName.split(/\s+/)[0];
  const initial = (displayName.charAt(0) || 'U').toUpperCase();

  const dotClass =
    syncStatus === 'synced'
      ? 'bg-[#059669]'
      : syncStatus === 'syncing'
        ? 'bg-[#2563EB] animate-pulse'
        : syncStatus === 'error'
          ? 'bg-[#E11D48]'
          : 'bg-[#94A3B8]';

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="h-8 pl-1.5 pr-2.5 rounded-lg bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#0F172A] inline-flex items-center gap-2 transition-all active:scale-[0.98] cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <span className="relative w-5.5 h-5.5 rounded-full overflow-hidden bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[11px] font-bold text-[#1D4ED8] shrink-0">
          {user.photoURL && !avatarFailed ? (
            <img
              src={user.photoURL}
              alt={displayName}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            initial
          )}
        </span>
        <span className="text-[12.5px] font-semibold text-[#0F172A] max-w-[100px] truncate hidden sm:inline">
          {shortName}
        </span>
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`}
          title={
            syncStatus === 'synced'
              ? 'Cloud synced'
              : syncStatus === 'syncing'
                ? 'Syncing'
                : syncStatus === 'error'
                  ? 'Sync error'
                  : 'Local mode'
          }
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 2, scale: 0.97 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            role="menu"
            className="absolute right-0 mt-2 w-72 rounded-xl bg-white border border-[#E2E8F0] shadow-[0_12px_32px_rgba(15,23,42,0.14)] p-3 z-50"
          >
            <div className="flex items-center gap-2.5 pb-3 border-b border-[#F1F5F9]">
              <span className="w-9 h-9 rounded-full overflow-hidden bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[13px] font-bold text-[#1D4ED8] shrink-0">
                {user.photoURL && !avatarFailed ? (
                  <img
                    src={user.photoURL}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  initial
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-[#0F172A] truncate">{displayName}</p>
                <p className="text-[11.5px] text-[#64748B] truncate font-mono">{user.email}</p>
              </div>
            </div>

            <div className="py-2.5 space-y-2 border-b border-[#F1F5F9]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#334155]">
                  {syncStatus === 'syncing' ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#2563EB] animate-spin" />
                  ) : syncStatus === 'error' ? (
                    <CloudOff className="w-3.5 h-3.5 text-[#E11D48]" />
                  ) : syncStatus === 'synced' ? (
                    <Cloud className="w-3.5 h-3.5 text-[#059669]" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5 text-[#64748B]" />
                  )}
                  <span>
                    {syncStatus === 'syncing'
                      ? 'Syncing cloud data…'
                      : syncStatus === 'error'
                        ? 'Sync issue'
                        : 'Cloud sync active'}
                  </span>
                </span>
                {syncStatus === 'synced' && <Check className="w-3.5 h-3.5 text-[#059669]" />}
              </div>

              <p className="text-[11.5px] text-[#64748B] font-mono">
                {syncMessage || formatCloudTime(lastCloudSyncAt)}
              </p>

              <p className="inline-flex items-start gap-1.5 text-[11px] text-[#64748B] leading-snug bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2 py-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" />
                <span>API keys stay local to this browser for security.</span>
              </p>
            </div>

            <div className="pt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onSyncNow();
                }}
                disabled={syncStatus === 'syncing'}
                className="flex-1 h-8 px-2.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                />
                <span>Sync now</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSignOut();
                }}
                className="h-8 px-3 rounded-lg bg-white border border-[#E2E8F0] hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[#475569] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
