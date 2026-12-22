import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  ExternalLink,
  Inbox,
  MapPin,
  Plus,
  Search,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  APP_STATUSES,
  AppStatus,
  AppliedRow,
  HackathonStage,
  STATUS_BADGE_STYLES,
  TRACK_BADGE_STYLES,
  TRACK_TYPES,
  TrackType,
  cleanCompanyName,
  createDefaultHackathonStages,
  extractLocation,
  formatDateDMY,
  getHackathonCurrentStageLabel,
  mapHackathonStageToStatus,
  normalizeOpportunityUrl,
  normalizeTrack,
  resolveRowLinks,
} from '../types';
import { todayIso } from '../lib/localStore';
import { DarkDropdown, DropdownOption } from './DarkDropdown';
import { HackathonDrawer } from './HackathonDrawer';
import { KpiStrip } from './KpiStrip';
import { PAGE_SIZE, PaginationBar } from './PaginationBar';

type AppliedSortKey = 'default' | 'date' | 'company' | 'role' | 'location' | 'track' | 'status';
type AppliedSortDir = 'asc' | 'desc';

interface AppliedTabProps {
  rows: AppliedRow[];
  needsActionCount: number;
  onUpdateStatus: (id: string, status: AppStatus) => void;
  onUpdateHackathon: (
    id: string,
    patch: {
      hackathonStages: HackathonStage[];
      hackathonCurrentStage: string;
      hackathonFetchedAt?: string;
    }
  ) => void;
  onDeleteRow: (id: string) => void;
  onAddRow: (row: Omit<AppliedRow, 'id'>) => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

const INPUT_CLASS =
  'w-full h-9 px-3 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15';

export function AppliedTab({
  rows,
  needsActionCount,
  onUpdateStatus,
  onUpdateHackathon,
  onDeleteRow,
  onAddRow,
}: AppliedTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppStatus | 'All'>('All');
  const [trackFilter, setTrackFilter] = useState<'All' | TrackType>('All');
  const [sortKey, setSortKey] = useState<AppliedSortKey>('default');
  const [sortDir, setSortDir] = useState<AppliedSortDir>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [showAdd, setShowAdd] = useState(false);
  const [activeHackathonId, setActiveHackathonId] = useState<string | null>(null);
  const tableWrapperRef = useRef<HTMLDivElement | null>(null);

  const [source, setSource] = useState('');
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [track, setTrack] = useState<TrackType>('Intern');
  const [location, setLocation] = useState('');
  const [dateApplied, setDateApplied] = useState(todayIso());
  const [status, setStatus] = useState<AppStatus>('Applied');
  const [url, setUrl] = useState('');

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = { All: rows.length };
    for (const s of APP_STATUSES) map[s] = 0;
    for (const r of rows) {
      const tr = normalizeTrack(r.category, r.role, r.notes || '');
      if (tr === 'Hackathon') continue;
      map[r.status] = (map[r.status] || 0) + 1;
    }
    return map;
  }, [rows]);

  const activeHackathonRow = useMemo(
    () => (activeHackathonId ? rows.find((r) => r.id === activeHackathonId) || null : null),
    [rows, activeHackathonId]
  );

  const trackCounts = useMemo(() => {
    const map: Record<string, number> = { All: rows.length };
    for (const t of TRACK_TYPES) map[t] = 0;
    for (const r of rows) {
      const tr = normalizeTrack(r.category, r.role, r.notes || '');
      map[tr] = (map[tr] || 0) + 1;
    }
    return map;
  }, [rows]);

  const trackFilterOptions: Array<DropdownOption<'All' | TrackType>> = useMemo(
    () => [
      { value: 'All', label: 'All Tracks', count: trackCounts.All },
      ...TRACK_TYPES.map((t) => ({
        value: t,
        label: t,
        dotClass: TRACK_BADGE_STYLES[t].dot,
        count: trackCounts[t] ?? 0,
      })),
    ],
    [trackCounts]
  );

  const trackFormOptions: Array<DropdownOption<TrackType>> = useMemo(
    () =>
      TRACK_TYPES.map((t) => ({
        value: t,
        label: t,
        dotClass: TRACK_BADGE_STYLES[t].dot,
      })),
    []
  );

  const statusOptions: Array<DropdownOption<AppStatus>> = useMemo(
    () =>
      APP_STATUSES.map((s) => ({
        value: s,
        label: s,
        dotClass: STATUS_BADGE_STYLES[s].dot,
      })),
    []
  );

  const activeInterviewsAssessments = (statusCounts.Interview || 0) + (statusCounts.Assessment || 0);

  const sortOptions: Array<DropdownOption<string>> = useMemo(
    () => [
      { value: 'default', label: 'Default Order' },
      { value: 'date_desc', label: 'Newest First' },
      { value: 'date_asc', label: 'Oldest First' },
      { value: 'company_asc', label: 'Company (A–Z)' },
      { value: 'role_asc', label: 'Role (A–Z)' },
      { value: 'status_asc', label: 'Status (A–Z)' },
      { value: 'track_asc', label: 'Track (A–Z)' },
    ],
    []
  );

  const currentSortValue = sortKey === 'default' ? 'default' : `${sortKey}_${sortDir}`;

  const handleSortDropdown = (val: string) => {
    if (val === 'default') {
      setSortKey('default');
      setSortDir('desc');
      return;
    }
    const [k, d] = val.split('_') as [AppliedSortKey, AppliedSortDir];
    setSortKey(k);
    setSortDir(d === 'asc' ? 'asc' : 'desc');
  };

  const toggleHeaderSort = (key: AppliedSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'date' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: AppliedSortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-[#94A3B8]" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#2563EB]" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#2563EB]" />
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows
      .map((r) => ({
        ...r,
        displayCompany: cleanCompanyName(r.company),
        rowTrack: normalizeTrack(r.category, r.role, r.notes || ''),
        loc: extractLocation(r),
        dateTs: Date.parse(r.dateApplied || '') || 0,
      }))
      .filter((r) => {
        if (statusFilter !== 'All') {
          if (r.rowTrack === 'Hackathon') return false;
          if (r.status !== statusFilter) return false;
        }
        if (trackFilter !== 'All' && r.rowTrack !== trackFilter) return false;
        if (!q) return true;
        const hackText = r.rowTrack === 'Hackathon'
          ? `${r.hackathonCurrentStage || ''} ${(r.hackathonStages || []).map((s) => `${s.label} ${s.date || ''}`).join(' ')}`
          : '';
        return `${r.source} ${r.displayCompany} ${r.role} ${r.rowTrack} ${r.loc.fullLabel} ${r.notes || ''} ${hackText}`
          .toLowerCase()
          .includes(q);
      });

    if (sortKey === 'default') return list;
    const factor = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'date':
          return (a.dateTs - b.dateTs) * factor;
        case 'company':
          return a.displayCompany.localeCompare(b.displayCompany) * factor;
        case 'role':
          return a.role.localeCompare(b.role) * factor;
        case 'location':
          return (a.loc.label || '').localeCompare(b.loc.label || '') * factor;
        case 'track':
          return a.rowTrack.localeCompare(b.rowTrack) * factor;
        case 'status': {
          const sa = a.rowTrack === 'Hackathon' ? getHackathonCurrentStageLabel(a) : a.status;
          const sb = b.rowTrack === 'Hackathon' ? getHackathonCurrentStageLabel(b) : b.status;
          return sa.localeCompare(sb) * factor;
        }
        default:
          return 0;
      }
    });
  }, [rows, search, statusFilter, trackFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, trackFilter, sortKey, sortDir]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const handlePageChange = (page: number) => {
    const clamped = Math.min(Math.max(1, page), totalPages);
    setCurrentPage(clamped);
    tableWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !role.trim()) return;
    const cleanUrl = normalizeOpportunityUrl(url);
    const isHack = track === 'Hackathon';
    const defaultStages = isHack ? createDefaultHackathonStages() : undefined;
    onAddRow({
      source: source.trim() || 'Manual',
      company: company.trim(),
      role: role.trim(),
      category: track,
      location: location.trim(),
      dateApplied: dateApplied || todayIso(),
      status: isHack ? mapHackathonStageToStatus('Registered', defaultStages) : status,
      url: cleanUrl,
      origin: 'manual',
      ...(isHack
        ? { hackathonStages: defaultStages, hackathonCurrentStage: defaultStages?.[0]?.label || 'Registered' }
        : {}),
    });
    setSource('');
    setCompany('');
    setRole('');
    setTrack('Intern');
    setLocation('');
    setDateApplied(todayIso());
    setStatus('Applied');
    setUrl('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-4">
      <KpiStrip
        totalApplied={rows.length}
        activeInterviewsAssessments={activeInterviewsAssessments}
        needsActionCount={needsActionCount}
      />

      {/* Crisp Responsive Toolbar */}
      <div className="flex flex-col xl:flex-row xl:flex-wrap xl:items-center xl:justify-between gap-2.5 sm:gap-3 bg-white border border-[#E2E8F0] rounded-xl p-3 sm:px-3.5 sm:py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex items-center gap-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg p-0.5 overflow-x-auto no-scrollbar w-full xl:w-auto">
          {(['All', ...APP_STATUSES] as Array<'All' | AppStatus>).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`relative h-8 sm:h-7 px-2.5 text-[12px] font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 active:scale-[0.98] ${
                  active ? 'text-[#1D4ED8] font-semibold' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="applied-status-pill"
                    transition={{ duration: 0.18, ease: EASE }}
                    className="absolute inset-0 rounded-md bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5 tabular-nums">
                  {st}
                  <span className={`font-mono text-[10.5px] ${active ? 'text-[#2563EB]' : 'text-[#94A3B8]'}`}>
                    {statusCounts[st] ?? 0}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full xl:w-auto">
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, role, source..."
              className="h-10 sm:h-9 pl-8.5 pr-3 w-full text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <DarkDropdown
              value={currentSortValue}
              options={sortOptions}
              onChange={handleSortDropdown}
              fullWidth
              align="left"
              ariaLabel="Sort applications"
              popoverWidthClass="min-w-[168px]"
            />

            <DarkDropdown
              value={trackFilter}
              options={trackFilterOptions}
              onChange={setTrackFilter}
              fullWidth
              align="right"
              ariaLabel="Filter by track"
              popoverWidthClass="min-w-[184px]"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className={`h-10 sm:h-9 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 text-[12.5px] font-semibold rounded-lg active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap ${
              showAdd
                ? 'bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1] hover:bg-[#E2E8F0]'
                : 'bg-[#2563EB] text-white shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8]'
            }`}
          >
            {showAdd ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showAdd ? 'Close' : 'Add row'}
          </button>
        </div>
      </div>

      {/* Animated + Add row Form */}
      <AnimatePresence initial={false}>
        {showAdd && (
          <motion.form
            onSubmit={handleAddSubmit}
            initial={{ opacity: 0, y: -6, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.99 }}
            transition={{ duration: 0.18, ease: EASE }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 bg-white border border-[#BFDBFE] rounded-xl p-4 items-end shadow-[0_4px_16px_rgba(37,99,235,0.06)]"
          >
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Track
              </label>
              <DarkDropdown
                value={track}
                options={trackFormOptions}
                onChange={setTrack}
                fullWidth
                ariaLabel="Select application track"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Source
              </label>
              <input
                type="text"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="Internshala / Direct"
                className={INPUT_CLASS}
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Company / Institute *
              </label>
              <input
                type="text"
                required
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="IIT Bombay"
                className={INPUT_CLASS}
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Role / Project *
              </label>
              <input
                type="text"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="ML Research Intern"
                className={INPUT_CLASS}
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                {track === 'Hackathon' ? 'Starting Level' : 'Status'}
              </label>
              {track === 'Hackathon' ? (
                <div className="h-9 px-3 flex items-center gap-1.5 bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg text-[12px] font-semibold text-[#6D28D9]">
                  <Trophy className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Registered (auto-fetches levels)</span>
                </div>
              ) : (
                <DarkDropdown
                  value={status}
                  options={statusOptions}
                  onChange={setStatus}
                  fullWidth
                  align="right"
                  ariaLabel="Select status"
                  popoverWidthClass="min-w-[148px]"
                />
              )}
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Date
              </label>
              <input
                type="date"
                value={dateApplied}
                onChange={(e) => setDateApplied(e.target.value)}
                className={`${INPUT_CLASS} font-mono text-[11.5px]`}
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Location (optional)
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Remote or city, country"
                className={INPUT_CLASS}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-5">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Link (optional)
              </label>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-2">
              <button
                type="submit"
                className="w-full h-10 sm:h-9 px-3.5 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all duration-150 cursor-pointer"
              >
                Save row
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Responsive Applications List: native cards on mobile, full sortable table on md+ */}
      <div ref={tableWrapperRef} className="bg-white border border-[#E2E8F0] rounded-xl md:rounded-none md:border-x-0 md:-mx-5 scroll-mt-16 overflow-visible">
        {/* Mobile Card Feed (< md) */}
        <div className="md:hidden divide-y divide-[#EEF2F6]">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <div className="inline-flex flex-col items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB]">
                  <Inbox className="w-5 h-5 stroke-[1.7]" />
                </div>
                <p className="text-[13px] font-medium text-[#475569]">
                  {rows.length === 0
                    ? 'No applications recorded yet.'
                    : 'No rows match your current filters.'}
                </p>
                {rows.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowAdd(true)}
                    className="mt-1 h-10 inline-flex items-center gap-1.5 px-4 text-[13px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add first row
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setStatusFilter('All');
                      setTrackFilter('All');
                      setSortKey('default');
                    }}
                    className="mt-1 h-9 px-3.5 text-[12.5px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            </div>
          ) : (
            paginatedRows.map((row) => {
              const links = resolveRowLinks(row);
              const badge = STATUS_BADGE_STYLES[row.status];
              const trackBadge = TRACK_BADGE_STYLES[row.rowTrack];
              const isHackathon = row.rowTrack === 'Hackathon';
              const hackStages = isHackathon
                ? row.hackathonStages && row.hackathonStages.length > 0
                  ? row.hackathonStages
                  : createDefaultHackathonStages()
                : [];
              const hackCurrentLabel = isHackathon ? getHackathonCurrentStageLabel(row) : '';
              const hackActiveStage = isHackathon
                ? hackStages.find((s) => s.label === hackCurrentLabel)
                : undefined;
              const hackOptions: Array<DropdownOption<string>> = isHackathon
                ? [
                    ...hackStages.map((st) => ({
                      value: st.label,
                      label: st.label,
                      dotClass: st.completed ? 'bg-[#059669]' : 'bg-[#7C3AED]',
                    })),
                    { value: '__manage__', label: 'Manage rounds & dates...', dotClass: 'bg-[#4C1D95]' },
                  ]
                : [];
              const openText = links.isDirectCareerOnly
                ? 'Career site'
                : links.primaryLabel.replace(/^Open on\s+/i, '').trim() || 'Open';
              return (
                <article
                  key={row.id}
                  onClick={(e) => {
                    if (!isHackathon) return;
                    const target = e.target as HTMLElement;
                    if (target.closest('a,button,[data-stop-row-click="true"]')) return;
                    setActiveHackathonId(row.id);
                  }}
                  className={`p-3.5 space-y-2.5 ${isHackathon ? 'cursor-pointer hover:bg-[#F5F3FF]/35 transition-colors' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] text-[13.5px] leading-snug truncate">
                        {row.displayCompany}
                      </div>
                      <div className="text-[11.5px] font-medium text-[#64748B] truncate">
                        {row.source}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold shrink-0 ${trackBadge.wrap} ${trackBadge.text}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${trackBadge.dot}`} aria-hidden="true" />
                      {row.rowTrack}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <h3 className={`font-medium text-[13.5px] leading-snug line-clamp-2 ${isHackathon ? 'text-[#4C1D95]' : 'text-[#1E293B]'}`}>
                      {row.role}
                    </h3>
                    {isHackathon && (
                      <button
                        type="button"
                        onClick={() => setActiveHackathonId(row.id)}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#6D28D9] hover:text-[#4C1D95] cursor-pointer"
                      >
                        <Trophy className="w-3 h-3 shrink-0" />
                        <span>
                          {row.hackathonStages && row.hackathonStages.length > 0
                            ? `${row.hackathonStages.length} rounds${hackActiveStage?.date ? ` · ${hackActiveStage.date}` : ''}`
                            : 'View rounds & dates'}
                        </span>
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      </button>
                    )}
                    {row.lastEmailSubject && (
                      <p className="text-[11.5px] font-medium text-[#2563EB] truncate">
                        Gmail: {row.lastEmailSubject}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#475569]">
                    {row.loc.label && (
                      row.loc.isRemote ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#047857]">
                          {row.loc.label}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
                          <MapPin className="w-3 h-3 text-[#94A3B8] shrink-0" />
                          <span className="truncate">{row.loc.label}</span>
                        </span>
                      )
                    )}
                    <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {formatDateDMY(row.dateApplied) || '—'}
                    </span>
                  </div>

                  <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2" data-stop-row-click="true">
                    {isHackathon ? (
                      <DarkDropdown
                        value={hackStages.some((s) => s.label === hackCurrentLabel) ? hackCurrentLabel : hackStages[0]?.label || 'Registered'}
                        options={hackOptions}
                        onChange={(next) => {
                          if (next === '__manage__') {
                            setActiveHackathonId(row.id);
                            return;
                          }
                          const idx = hackStages.findIndex((s) => s.label === next);
                          const updatedStages = hackStages.map((s, i) => ({
                            ...s,
                            completed: idx >= 0 ? i < idx : Boolean(s.completed),
                          }));
                          onUpdateHackathon(row.id, {
                            hackathonStages: updatedStages,
                            hackathonCurrentStage: next,
                            hackathonFetchedAt: row.hackathonFetchedAt,
                          });
                        }}
                        size="xs"
                        align="left"
                        ariaLabel={`Level for ${row.displayCompany} ${row.role}`}
                        popoverWidthClass="min-w-[210px]"
                        triggerClassName="h-9 max-w-[190px] inline-flex items-center gap-1.5 pl-3 pr-2.5 rounded-lg border text-[12px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] bg-[#F5F3FF] border-[#DDD6FE] text-[#6D28D9]"
                      />
                    ) : (
                      <DarkDropdown
                        value={row.status}
                        options={statusOptions}
                        onChange={(next) => onUpdateStatus(row.id, next)}
                        size="xs"
                        align="left"
                        ariaLabel={`Status for ${row.displayCompany} ${row.role}`}
                        popoverWidthClass="min-w-[148px]"
                        triggerClassName={`h-9 inline-flex items-center gap-1.5 pl-3 pr-2.5 rounded-lg border text-[12px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] ${badge.wrap} ${badge.text}`}
                      />
                    )}

                    <div className="flex items-center gap-1.5">
                      {links.primaryUrl && (
                        <a
                          href={links.primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`h-9 inline-flex items-center justify-center gap-1 px-3 text-[12px] font-semibold border rounded-lg active:scale-[0.98] ${
                            links.isDirectCareerOnly
                              ? 'text-[#334155] bg-[#F8FAFC] border-[#CBD5E1]'
                              : 'text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE]'
                          }`}
                        >
                          <span className="truncate max-w-[110px]">{openText}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteRow(row.id)}
                        aria-label={`Remove ${row.displayCompany} ${row.role}`}
                        className="h-9 w-9 inline-flex items-center justify-center text-[#64748B] bg-white border border-[#E2E8F0] rounded-lg hover:text-[#BE123C] hover:border-[#FECDD3] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Desktop & Tablet Table (md+) */}
        <div className="hidden md:block overflow-x-auto xl:overflow-visible">
          <table className="w-full text-left border-collapse text-[13px] table-fixed min-w-[960px]">
            <thead className="sticky top-14 z-10 bg-[#F8FAFC]/95 backdrop-blur-md">
              <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-[0.05em] text-[#64748B]">
                <th className="py-2.5 px-4 font-semibold w-[180px] xl:w-[210px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('company')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Company / Source</span>
                    {renderSortIcon('company')}
                  </button>
                </th>
                <th className="py-2.5 px-4 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('role')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Role / Project</span>
                    {renderSortIcon('role')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[136px] xl:w-[160px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('location')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Location</span>
                    {renderSortIcon('location')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[104px] xl:w-[116px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('track')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Track</span>
                    {renderSortIcon('track')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[102px] xl:w-[116px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('date')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Date</span>
                    {renderSortIcon('date')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[148px] xl:w-[164px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('status')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Status / Level</span>
                    {renderSortIcon('status')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[132px] xl:w-[152px] text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 px-4 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB]">
                        <Inbox className="w-5 h-5 stroke-[1.7]" />
                      </div>
                      <p className="text-[13px] font-medium text-[#475569]">
                        {rows.length === 0
                          ? 'No applications recorded yet.'
                          : 'No rows match your current filters.'}
                      </p>
                      {rows.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => setShowAdd(true)}
                          className="mt-1 h-9 inline-flex items-center gap-1.5 px-4 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add first row
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSearch('');
                            setStatusFilter('All');
                            setTrackFilter('All');
                            setSortKey('default');
                          }}
                          className="mt-1 h-8 px-3 text-[12px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] active:scale-[0.98] transition-all cursor-pointer"
                        >
                          Reset filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row) => {
                  const links = resolveRowLinks(row);
                  const badge = STATUS_BADGE_STYLES[row.status];
                  const trackBadge = TRACK_BADGE_STYLES[row.rowTrack];
                  const isHackathon = row.rowTrack === 'Hackathon';
                  const hackStages = isHackathon
                    ? row.hackathonStages && row.hackathonStages.length > 0
                      ? row.hackathonStages
                      : createDefaultHackathonStages()
                    : [];
                  const hackCurrentLabel = isHackathon ? getHackathonCurrentStageLabel(row) : '';
                  const hackActiveStage = isHackathon
                    ? hackStages.find((s) => s.label === hackCurrentLabel)
                    : undefined;
                  const hackOptions: Array<DropdownOption<string>> = isHackathon
                    ? [
                        ...hackStages.map((st) => ({
                          value: st.label,
                          label: st.label,
                          dotClass: st.completed ? 'bg-[#059669]' : 'bg-[#7C3AED]',
                        })),
                        { value: '__manage__', label: 'Manage rounds & dates...', dotClass: 'bg-[#4C1D95]' },
                      ]
                    : [];
                  const openText = links.isDirectCareerOnly
                    ? 'Career site'
                    : links.primaryLabel.replace(/^Open on\s+/i, '').trim() || 'Open';
                  return (
                    <tr
                      key={row.id}
                      onClick={(e) => {
                        if (!isHackathon) return;
                        const target = e.target as HTMLElement;
                        if (target.closest('a,button,[data-stop-row-click="true"]')) return;
                        setActiveHackathonId(row.id);
                      }}
                      className={`transition-colors duration-100 align-middle ${
                        isHackathon
                          ? 'hover:bg-[#F5F3FF]/55 cursor-pointer'
                          : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <td className="py-3 px-4 align-middle">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0F172A] truncate" title={row.displayCompany}>
                            {row.displayCompany}
                          </div>
                          <div className="mt-0.5 text-[11.5px] font-medium text-[#64748B] truncate">
                            {row.source}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 align-middle">
                        <div className="min-w-0">
                          <div
                            className={`font-medium line-clamp-2 ${isHackathon ? 'text-[#4C1D95] group-hover:underline' : 'text-[#1E293B]'}`}
                            title={row.role}
                          >
                            {row.role}
                          </div>
                          {isHackathon && (
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#6D28D9]">
                              <Trophy className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {row.hackathonStages && row.hackathonStages.length > 0
                                  ? `${row.hackathonStages.length} rounds${hackActiveStage?.date ? ` · ${hackActiveStage.date}` : ''}`
                                  : 'Click to view rounds & dates'}
                              </span>
                            </div>
                          )}
                          {row.lastEmailSubject && (
                            <div
                              className="mt-0.5 text-[11px] font-medium text-[#2563EB] truncate"
                              title={row.lastEmailSubject}
                            >
                              Gmail: {row.lastEmailSubject}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-middle">
                        {row.loc.label ? (
                          row.loc.isRemote ? (
                            <span
                              className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#047857] max-w-full truncate"
                              title={row.loc.fullLabel}
                            >
                              {row.loc.label}
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[12px] text-[#475569] max-w-full truncate"
                              title={row.loc.fullLabel}
                            >
                              <MapPin className="w-3 h-3 text-[#94A3B8] shrink-0" />
                              <span className="truncate">{row.loc.label}</span>
                            </span>
                          )
                        ) : (
                          <span className="text-[12px] text-[#CBD5E1]">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 align-middle whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${trackBadge.wrap} ${trackBadge.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${trackBadge.dot}`} aria-hidden="true" />
                          {row.rowTrack}
                        </span>
                      </td>
                      <td className="py-3 px-4 align-middle font-mono tabular-nums text-[11.5px] text-[#64748B] whitespace-nowrap">
                        {formatDateDMY(row.dateApplied) || '—'}
                      </td>
                      <td className="py-3 px-4 align-middle whitespace-nowrap" data-stop-row-click="true">
                        {isHackathon ? (
                          <DarkDropdown
                            value={hackStages.some((s) => s.label === hackCurrentLabel) ? hackCurrentLabel : hackStages[0]?.label || 'Registered'}
                            options={hackOptions}
                            onChange={(next) => {
                              if (next === '__manage__') {
                                setActiveHackathonId(row.id);
                                return;
                              }
                              const idx = hackStages.findIndex((s) => s.label === next);
                              const updatedStages = hackStages.map((s, i) => ({
                                ...s,
                                completed: idx >= 0 ? i < idx : Boolean(s.completed),
                              }));
                              onUpdateHackathon(row.id, {
                                hackathonStages: updatedStages,
                                hackathonCurrentStage: next,
                                hackathonFetchedAt: row.hackathonFetchedAt,
                              });
                            }}
                            size="xs"
                            align="left"
                            ariaLabel={`Level for ${row.displayCompany} ${row.role}`}
                            popoverWidthClass="min-w-[215px]"
                            triggerClassName="h-6.5 max-w-[144px] inline-flex items-center gap-1.5 pl-2.5 pr-2 rounded-full border text-[11px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] hover:brightness-97 bg-[#F5F3FF] border-[#DDD6FE] text-[#6D28D9]"
                          />
                        ) : (
                          <DarkDropdown
                            value={row.status}
                            options={statusOptions}
                            onChange={(next) => onUpdateStatus(row.id, next)}
                            size="xs"
                            align="left"
                            ariaLabel={`Status for ${row.displayCompany} ${row.role}`}
                            popoverWidthClass="min-w-[144px]"
                            triggerClassName={`h-6.5 inline-flex items-center gap-1.5 pl-2.5 pr-2 rounded-full border text-[11px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] hover:brightness-97 ${badge.wrap} ${badge.text}`}
                          />
                        )}
                      </td>
                      <td className="py-2.5 px-4 align-middle">
                        <div className="flex flex-col items-stretch gap-1 w-[124px] ml-auto">
                          {links.primaryUrl ? (
                            <a
                              href={links.primaryUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={links.primaryUrl}
                              className={`h-7 w-full inline-flex items-center justify-center gap-1 px-2 text-[11.5px] font-semibold border rounded-md transition-colors active:scale-[0.98] ${
                                links.isDirectCareerOnly
                                  ? 'text-[#334155] bg-[#F8FAFC] border-[#CBD5E1] hover:bg-[#0F172A] hover:text-white hover:border-[#0F172A]'
                                  : 'text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE] hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB]'
                              }`}
                            >
                              <span className="truncate">{openText}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          ) : (
                            <span className="h-7 w-full inline-flex items-center justify-center px-2 text-[11px] font-mono text-[#94A3B8] bg-[#F1F5F9] border border-[#E2E8F0] rounded-md">
                              No link
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row.id)}
                            className="h-6.5 w-full inline-flex items-center justify-center gap-1 px-2 text-[11px] font-medium text-[#64748B] bg-white border border-[#E2E8F0] rounded-md hover:text-[#BE123C] hover:border-[#FECDD3] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          currentPage={safePage}
          totalItems={filtered.length}
          onPageChange={handlePageChange}
          itemLabel="applications"
          onResetSort={sortKey !== 'default' ? () => setSortKey('default') : undefined}
        />
      </div>

      <HackathonDrawer
        open={Boolean(activeHackathonRow)}
        mode="applied"
        item={
          activeHackathonRow
            ? {
                id: activeHackathonRow.id,
                title: activeHackathonRow.role,
                company: cleanCompanyName(activeHackathonRow.company),
                source: activeHackathonRow.source,
                url: resolveRowLinks(activeHackathonRow).primaryUrl,
                stages: activeHackathonRow.hackathonStages || [],
                currentStage: getHackathonCurrentStageLabel(activeHackathonRow),
                fetchedAt: activeHackathonRow.hackathonFetchedAt,
              }
            : null
        }
        onClose={() => setActiveHackathonId(null)}
        onSaveApplied={(patch) => {
          if (!activeHackathonRow) return;
          onUpdateHackathon(activeHackathonRow.id, patch);
        }}
      />
    </div>
  );
}
