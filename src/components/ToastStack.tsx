import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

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
    border: 'border-[#A7F3D0]',
    iconClass: 'text-[#059669]',
    bg: 'bg-white',
  },
  warning: {
    border: 'border-[#FCD34D]',
    iconClass: 'text-[#D97706]',
    bg: 'bg-white',
  },
  error: {
    border: 'border-[#FECDD3]',
    iconClass: 'text-[#E11D48]',
    bg: 'bg-white',
  },
  neutral: {
    border: 'border-[#CBD5E1]',
    iconClass: 'text-[#2563EB]',
    bg: 'bg-white',
  },
};

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div
      aria-live="polite"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 left-4 right-4 sm:left-auto z-[70] flex flex-col gap-2 sm:max-w-sm sm:w-[calc(100vw-2rem)] pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const s = TONE_MAP[t.tone];
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.96 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border ${s.border} ${s.bg} shadow-[0_12px_30px_rgba(15,23,42,0.12)]`}
            >
              <span className={`mt-0.5 shrink-0 ${s.iconClass}`}>
                {t.tone === 'success' && <CheckCircle2 className="w-4 h-4" />}
                {t.tone === 'warning' && <AlertCircle className="w-4 h-4" />}
                {t.tone === 'error' && <AlertCircle className="w-4 h-4" />}
                {t.tone === 'neutral' && <Info className="w-4 h-4" />}
              </span>
              <p className="text-[12.5px] font-medium leading-snug text-[#0F172A] flex-1 break-words">
                {t.message}
              </p>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                aria-label="Dismiss notification"
                className="text-[#94A3B8] hover:text-[#334155] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
