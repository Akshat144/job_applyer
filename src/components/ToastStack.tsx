import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, Info, X } from 'lucide-react';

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

const TONE_MAP: Record<ToastTone, { border: string; iconClass: string }> = {
  success: {
    border: 'border-[#6B9E8A]/35',
    iconClass: 'text-[#A6CFC0]',
  },
  warning: {
    border: 'border-[#B59A6B]/35',
    iconClass: 'text-[#D6BE93]',
  },
  error: {
    border: 'border-[#A86B72]/35',
    iconClass: 'text-[#D4A6AC]',
  },
  neutral: {
    border: 'border-white/[0.10]',
    iconClass: 'text-[#8E8E93]',
  },
};

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const s = TONE_MAP[t.tone];
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.97 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className={`pointer-events-auto flex items-start gap-2.5 px-3 py-2.5 rounded-lg border ${s.border} bg-[#161619]/95 backdrop-blur-md shadow-[0_12px_36px_rgba(0,0,0,0.6)]`}
            >
              <span className={`mt-0.5 shrink-0 ${s.iconClass}`}>
                {t.tone === 'success' && <Check className="w-3.5 h-3.5" />}
                {t.tone === 'warning' && <AlertCircle className="w-3.5 h-3.5" />}
                {t.tone === 'error' && <AlertCircle className="w-3.5 h-3.5" />}
                {t.tone === 'neutral' && <Info className="w-3.5 h-3.5" />}
              </span>
              <p className="text-[12px] leading-snug text-[#F4F4F5] flex-1 break-words">
                {t.message}
              </p>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                aria-label="Dismiss notification"
                className="text-[#5C5C63] hover:text-[#F4F4F5] transition-colors cursor-pointer shrink-0"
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
