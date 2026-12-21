interface KpiStripProps {
  totalApplied: number;
  activeInterviewsAssessments: number;
  needsActionCount: number;
  activeKeysCount: number;
  totalKeysCount: number;
}

export function KpiStrip({
  totalApplied,
  activeInterviewsAssessments,
  needsActionCount,
  activeKeysCount,
  totalKeysCount,
}: KpiStripProps) {
  const tiles = [
    {
      label: 'Total Applied',
      value: String(totalApplied),
      dot: 'bg-zinc-400',
      valueClass: 'text-[#F4F4F5]',
    },
    {
      label: 'Interviews / Assessments',
      value: String(activeInterviewsAssessments),
      dot: activeInterviewsAssessments > 0 ? 'bg-emerald-400' : 'bg-zinc-600',
      valueClass: activeInterviewsAssessments > 0 ? 'text-emerald-400' : 'text-[#F4F4F5]',
    },
    {
      label: 'Needs Action Queue',
      value: String(needsActionCount),
      dot: needsActionCount > 0 ? 'bg-amber-400' : 'bg-zinc-600',
      valueClass: needsActionCount > 0 ? 'text-amber-400' : 'text-[#F4F4F5]',
    },
    {
      label: 'API Keys Active',
      value: `${activeKeysCount}/${totalKeysCount}`,
      dot: activeKeysCount > 0 ? 'bg-emerald-400' : 'bg-rose-400',
      valueClass: activeKeysCount > 0 ? 'text-emerald-400' : 'text-zinc-400',
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className="bg-[#121215] border border-white/[0.07] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors hover:bg-[#1A1A1F]/70"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tile.dot}`} aria-hidden="true" />
            <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] truncate">
              {tile.label}
            </span>
          </div>
          <span className={`font-mono text-[15px] font-semibold tabular-nums shrink-0 ${tile.valueClass}`}>
            {tile.value}
          </span>
        </div>
      ))}
    </div>
  );
}
