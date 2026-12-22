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
      accent: 'text-[#F4F4F5]',
    },
    {
      label: 'Interviews / Assessments',
      value: activeInterviewsAssessments,
      accent: activeInterviewsAssessments > 0 ? 'text-[#A6CFC0]' : 'text-[#F4F4F5]',
    },
    {
      label: 'Needs Action Queue',
      value: needsActionCount,
      accent: needsActionCount > 0 ? 'text-[#D6BE93]' : 'text-[#F4F4F5]',
    },
  ];

  return (
    <div className="bg-[#161619] border border-white/[0.07] rounded-lg grid grid-cols-3 divide-x divide-white/[0.07] h-12 sm:h-[52px]">
      {stats.map((s) => (
        <div
          key={s.label}
          className="px-3 sm:px-4 flex items-center justify-between gap-2 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#8E8E93] truncate">
            {s.label}
          </span>
          <span
            className={`font-mono text-[15px] sm:text-[16px] font-semibold tabular-nums shrink-0 ${s.accent}`}
          >
            {s.value}
          </span>
        </div>
      ))}
    </div>
  );
}
