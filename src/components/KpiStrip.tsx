import { Briefcase, CalendarClock, Layers } from 'lucide-react';

interface KpiStripProps {
  totalApplied: number;
  activeInterviewsAssessments: number;
  needsActionCount: number;
}

export function KpiStrip({
  totalApplied,
  activeInterviewsAssessments,
  needsActionCount,
}: KpiStripProps) {
  const stats = [
    {
      label: 'Total Applied',
      shortLabel: 'Applied',
      value: totalApplied,
      icon: <Briefcase className="w-3.5 h-3.5 sm:w-4 sm:h-4" />,
      iconWrap: 'bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE]',
      valueClass: 'text-[#0F172A]',
    },
    {
      label: 'Interviews & Assessments',
      shortLabel: 'Interviews',
      value: activeInterviewsAssessments,
      icon: <CalendarClock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />,
      iconWrap: 'bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]',
      valueClass: activeInterviewsAssessments > 0 ? 'text-[#047857]' : 'text-[#0F172A]',
    },
    {
      label: 'Needs Action Queue',
      shortLabel: 'Queued',
      value: needsActionCount,
      icon: <Layers className="w-3.5 h-3.5 sm:w-4 sm:h-4" />,
      iconWrap: 'bg-[#FFFBEB] text-[#D97706] border-[#FDE68A]',
      valueClass: needsActionCount > 0 ? 'text-[#B45309]' : 'text-[#0F172A]',
    },
  ];

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] grid grid-cols-3 divide-x divide-[#E2E8F0]">
      {stats.map((s) => (
        <div
          key={s.label}
          className="px-2.5 py-2.5 sm:px-4 sm:py-3 flex flex-col items-center text-center sm:flex-row sm:items-center sm:justify-between sm:text-left gap-1 sm:gap-3 min-w-0"
        >
          <div className="flex flex-col sm:flex-row items-center gap-1 sm:gap-2.5 min-w-0">
            <span
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg border flex items-center justify-center shrink-0 ${s.iconWrap}`}
              aria-hidden="true"
            >
              {s.icon}
            </span>
            <span className="text-[11px] sm:text-[12.5px] font-medium text-[#475569] truncate max-w-full">
              <span className="sm:hidden">{s.shortLabel}</span>
              <span className="hidden sm:inline">{s.label}</span>
            </span>
          </div>
          <span
            className={`font-mono text-[17px] sm:text-[18px] font-bold sm:font-semibold tabular-nums leading-none shrink-0 ${s.valueClass}`}
          >
            {s.value}
          </span>
        </div>
      ))}
    </div>
  );
}
