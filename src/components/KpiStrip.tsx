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
      value: totalApplied,
      icon: <Briefcase className="w-4 h-4" />,
      iconWrap: 'bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE]',
      valueClass: 'text-[#0F172A]',
    },
    {
      label: 'Interviews & Assessments',
      value: activeInterviewsAssessments,
      icon: <CalendarClock className="w-4 h-4" />,
      iconWrap: 'bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]',
      valueClass: activeInterviewsAssessments > 0 ? 'text-[#047857]' : 'text-[#0F172A]',
    },
    {
      label: 'Needs Action Queue',
      value: needsActionCount,
      icon: <Layers className="w-4 h-4" />,
      iconWrap: 'bg-[#FFFBEB] text-[#D97706] border-[#FDE68A]',
      valueClass: needsActionCount > 0 ? 'text-[#B45309]' : 'text-[#0F172A]',
    },
  ];

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
      {stats.map((s) => (
        <div
          key={s.label}
          className="px-4 py-3 flex items-center justify-between gap-3 min-w-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${s.iconWrap}`}
              aria-hidden="true"
            >
              {s.icon}
            </span>
            <span className="text-[12.5px] font-medium text-[#475569] truncate">
              {s.label}
            </span>
          </div>
          <span
            className={`font-mono text-[18px] font-semibold tabular-nums shrink-0 ${s.valueClass}`}
          >
            {s.value}
          </span>
        </div>
      ))}
    </div>
  );
}
