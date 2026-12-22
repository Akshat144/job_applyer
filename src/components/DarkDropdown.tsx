import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  dotClass?: string;
}

interface DarkDropdownProps<T extends string> {
  value: T;
  options: Array<DropdownOption<T>>;
  onChange: (value: T) => void;
  align?: 'left' | 'right';
  size?: 'xs' | 'sm';
  fullWidth?: boolean;
  ariaLabel?: string;
  triggerClassName?: string;
  popoverWidthClass?: string;
}

const EASE = [0.22, 1, 0.36, 1] as const;

export function DarkDropdown<T extends string>({
  value,
  options,
  onChange,
  align = 'left',
  size = 'sm',
  fullWidth = false,
  ariaLabel,
  triggerClassName,
  popoverWidthClass = 'min-w-[188px]',
}: DarkDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const baseTrigger =
    size === 'xs'
      ? 'h-6 px-2 text-[11px] rounded-full'
      : 'h-8 px-2.5 text-[12px] rounded-md';

  return (
    <div ref={rootRef} className={`relative ${fullWidth ? 'w-full' : 'inline-block'}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={
          triggerClassName ||
          `${baseTrigger} ${
            fullWidth ? 'w-full justify-between' : 'justify-between gap-2'
          } inline-flex items-center font-medium bg-[#161619] border border-white/[0.09] text-[#F4F4F5] hover:bg-[#1E1E22] hover:border-white/[0.15] active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-white/15`
        }
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          {selected?.dotClass && (
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${selected.dotClass}`} aria-hidden="true" />
          )}
          <span className="truncate">{selected?.label}</span>
          {selected?.count !== undefined && (
            <span className="font-mono text-[10.5px] text-[#8E8E93] tabular-nums ml-0.5">
              {selected.count}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#8E8E93] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#F4F4F5]' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            aria-label={ariaLabel}
            initial={{ opacity: 0, scale: 0.96, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -4 }}
            transition={{ duration: 0.16, ease: EASE }}
            className={`absolute top-full mt-1.5 z-50 ${
              align === 'right' ? 'right-0' : 'left-0'
            } ${popoverWidthClass} ${
              fullWidth ? 'w-full' : ''
            } bg-[#161619] border border-white/[0.10] rounded-lg p-1 shadow-[0_14px_40px_rgba(0,0,0,0.62)]`}
          >
            {options.map((opt) => {
              const isActive = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-[5px] flex items-center justify-between gap-2 text-[12px] text-left transition-colors duration-100 cursor-pointer ${
                    isActive
                      ? 'bg-white/[0.08] text-[#F4F4F5]'
                      : 'text-[#C8C8CE] hover:bg-white/[0.05] hover:text-[#F4F4F5]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                    {opt.dotClass && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate font-medium">{opt.label}</span>
                  </span>
                  <span className="inline-flex items-center gap-2 shrink-0">
                    {opt.count !== undefined && (
                      <span className="font-mono text-[10.5px] text-[#8E8E93] tabular-nums">
                        {opt.count}
                      </span>
                    )}
                    <Check
                      className={`w-3.5 h-3.5 ${
                        isActive ? 'text-[#F4F4F5] opacity-100' : 'opacity-0'
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
