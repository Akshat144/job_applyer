import { AlertTriangle, Check, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'warning' | 'error' | 'neutral';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_MAP: Record<ToastTone, { border: string; iconClass: string; bg: string }> = {
  success: {
    border: 'border-emerald-500/30',
    iconClass: 'text-emerald-400',
    bg: 'bg-[#121215]/95',
  },
  warning: {
    border: 'border-amber-500/30',
    iconClass: 'text-amber-400',
    bg: 'bg-[#121215]/95',
  },
  error: {
    border: 'border-rose-500/30',
    iconClass: 'text-rose-400',
    bg: 'bg-[#121215]/95',
  },
  neutral: {
    border: 'border-white/[0.10]',
    iconClass: 'text-[#A1A1AA]',
    bg: 'bg-[#121215]/95',
  },
};

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
    >
      {toasts.map((t) => {
        const s = TONE_MAP[t.tone];
        return (
          <div
            key={t.id}
            className={`toast-enter pointer-events-auto flex items-start gap-2.5 px-3 py-2.5 rounded-lg border ${s.border} ${s.bg} backdrop-blur-md shadow-[0_8px_30px_rgba(0,0,0,0.55)]`}
          >
            <span className={`mt-0.5 shrink-0 ${s.iconClass}`}>
              {t.tone === 'success' && <Check className="w-3.5 h-3.5" />}
              {t.tone === 'warning' && <AlertTriangle className="w-3.5 h-3.5" />}
              {t.tone === 'error' && <AlertTriangle className="w-3.5 h-3.5" />}
              {t.tone === 'neutral' && <Info className="w-3.5 h-3.5" />}
            </span>
            <p className="text-[12px] leading-snug text-[#F4F4F5] flex-1 break-words">
              {t.message}
            </p>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-[#52525B] hover:text-[#F4F4F5] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
