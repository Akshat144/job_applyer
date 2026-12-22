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
      ? 'h-6.5 px-2.5 text-[11px] rounded-full'
      : 'h-9 px-3 text-[12.5px] rounded-lg';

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
          } inline-flex items-center font-medium bg-white border border-[#CBD5E1] text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-[#94A3B8] hover:bg-[#F8FAFC] active:scale-[0.985] transition-all duration-150 cursor-pointer whitespace-nowrap focus:outline-none focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15`
        }
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          {selected?.dotClass && (
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${selected.dotClass}`} aria-hidden="true" />
          )}
          <span className="truncate">{selected?.label}</span>
          {selected?.count !== undefined && (
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums ml-0.5">
              {selected.count}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#64748B] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#2563EB]' : ''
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
            } bg-white border border-[#E2E8F0] rounded-xl p-1.5 shadow-[0_14px_36px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)]`}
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
                  className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-[12.5px] text-left transition-colors duration-100 cursor-pointer ${
                    isActive
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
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
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive ? 'text-[#2563EB]' : 'text-[#64748B]'
                        }`}
                      >
                        {opt.count}
                      </span>
                    )}
                    <Check
                      className={`w-3.5 h-3.5 ${
                        isActive ? 'text-[#2563EB] opacity-100' : 'opacity-0'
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
