import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Compass, X } from 'lucide-react';

export interface ScanProgressState {
  active: boolean;
  step: string;
  current: number;
  total: number;
}

export interface ScanCompleteSummary {
  ok: boolean;
  completedAt: string;
  addedNeeds: number;
  addedApplied: number;
  gmailAdded: number;
  gmailUpdated: number;
  updatedRunLog: boolean;
  sourceCount?: number;
  totalScanned?: number;
  error?: string;
}

interface ScanProgressOverlayProps {
  progress: ScanProgressState;
  summary: ScanCompleteSummary | null;
  onDismissSummary: () => void;
}

export function ScanProgressOverlay({
  progress,
  summary,
  onDismissSummary,
}: ScanProgressOverlayProps) {
  useEffect(() => {
    if (!summary) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismissSummary();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [summary, onDismissSummary]);

  const pct =
    progress.total > 0
      ? Math.max(8, Math.min(100, Math.round((progress.current / progress.total) * 100)))
      : 15;

  return (
    <>
      {/* Live in-progress floating card right below the sticky header */}
      <AnimatePresence>
        {progress.active && (
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            role="status"
            aria-live="polite"
            className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,420px)] bg-white border border-[#BFDBFE] rounded-xl shadow-[0_12px_30px_-10px_rgba(37,99,235,0.28)] px-4 py-3"
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB] shrink-0">
                <Compass className="w-4 h-4 stroke-[2.2] animate-spin" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#0F172A]">
                    Scanning...
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#2563EB] tabular-nums">
                    {progress.current}/{progress.total} ({pct}%)
                  </span>
                </div>
                <p className="text-[11.5px] text-[#64748B] truncate mt-0.5">
                  {progress.step}
                </p>
              </div>
            </div>
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#EFF6FF] overflow-hidden">
              <motion.div
                className="h-full rounded-full bg-[#2563EB]"
                initial={{ width: '8%' }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Completion popup dialog */}
      <AnimatePresence>
        {summary && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/30 backdrop-blur-[2px]"
            onClick={onDismissSummary}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              role="dialog"
              aria-modal="true"
              aria-label={summary.ok ? 'Scan completed' : 'Scan failed'}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl shadow-[0_24px_50px_-18px_rgba(15,23,42,0.28)] overflow-hidden"
            >
              <div className="px-5 pt-5 pb-4 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      summary.ok
                        ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#059669]'
                        : 'bg-[#FFF1F2] border-[#FECDD3] text-[#E11D48]'
                    }`}
                  >
                    {summary.ok ? (
                      <CheckCircle2 className="w-5 h-5 stroke-[2.2]" />
                    ) : (
                      <AlertCircle className="w-5 h-5 stroke-[2.2]" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-[15px] font-bold tracking-[-0.015em] text-[#0F172A]">
                      {summary.ok ? 'Scan Completed' : 'Scan Failed'}
                    </h3>
                    <p className="text-[12px] text-[#64748B] mt-0.5 font-mono tabular-nums">
                      {summary.completedAt}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDismissSummary}
                  aria-label="Close scan summary"
                  className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#334155] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {summary.ok ? (
                <div className="px-5 pb-4 space-y-2.5">
                  {typeof summary.sourceCount === 'number' && summary.sourceCount > 0 && (
                    <div className="px-3 py-2 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[12px] font-medium text-[#1D4ED8]">
                      Live-scraped{' '}
                      <span className="font-mono font-bold tabular-nums">
                        {(summary.totalScanned ?? 0).toLocaleString()}
                      </span>{' '}
                      listings across{' '}
                      <span className="font-mono font-bold tabular-nums">
                        {summary.sourceCount}
                      </span>{' '}
                      sources directly to your queue.
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="px-3 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[10.5px] uppercase tracking-[0.05em] font-semibold text-[#64748B]">
                        New Queued
                      </div>
                      <div className="mt-0.5 font-mono text-[18px] font-bold text-[#0F172A] tabular-nums">
                        +{summary.addedNeeds}
                      </div>
                    </div>
                    <div className="px-3 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[10.5px] uppercase tracking-[0.05em] font-semibold text-[#64748B]">
                        Applied Added
                      </div>
                      <div className="mt-0.5 font-mono text-[18px] font-bold text-[#059669] tabular-nums">
                        +{summary.addedApplied}
                      </div>
                    </div>
                    <div className="px-3 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[10.5px] uppercase tracking-[0.05em] font-semibold text-[#64748B]">
                        Gmail Updates
                      </div>
                      <div className="mt-0.5 font-mono text-[14px] font-bold text-[#2563EB] tabular-nums">
                        +{summary.gmailAdded} / {summary.gmailUpdated} upd
                      </div>
                    </div>
                    <div className="px-3 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[10.5px] uppercase tracking-[0.05em] font-semibold text-[#64748B]">
                        Run Log
                      </div>
                      <div className="mt-0.5 text-[13px] font-semibold text-[#334155]">
                        {summary.updatedRunLog ? 'Updated' : 'Unchanged'}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="px-5 pb-4">
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] text-[12.5px] text-[#BE123C]">
                    {summary.error || 'Could not complete the scan. Check your feed URL and try again.'}
                  </div>
                </div>
              )}

              <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex justify-end">
                <button
                  type="button"
                  onClick={onDismissSummary}
                  className="h-9 px-4 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_2px_rgba(37,99,235,0.28)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all cursor-pointer"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
