import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ExternalLink, Inbox, MapPin, Plus, Search, Trash2, X } from 'lucide-react';
import {
  APP_STATUSES,
  AppStatus,
  AppliedRow,
  STATUS_BADGE_STYLES,
  TRACK_BADGE_STYLES,
  TRACK_TYPES,
  TrackType,
  extractLocation,
  formatDateDMY,
  normalizeOpportunityUrl,
  normalizeTrack,
  resolveRowLinks,
} from '../types';
import { todayIso } from '../lib/localStore';
import { DarkDropdown, DropdownOption } from './DarkDropdown';
import { KpiStrip } from './KpiStrip';

interface AppliedTabProps {
  rows: AppliedRow[];
  needsActionCount: number;
  onUpdateStatus: (id: string, status: AppStatus) => void;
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
  onDeleteRow,
  onAddRow,
}: AppliedTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppStatus | 'All'>('All');
  const [trackFilter, setTrackFilter] = useState<'All' | TrackType>('All');
  const [showAdd, setShowAdd] = useState(false);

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
    for (const r of rows) map[r.status] = (map[r.status] || 0) + 1;
    return map;
  }, [rows]);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const rowTrack = normalizeTrack(r.category, r.role, r.notes || '');
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (trackFilter !== 'All' && rowTrack !== trackFilter) return false;
      if (!q) return true;
      const locText = extractLocation(r).label;
      return `${r.source} ${r.company} ${r.role} ${rowTrack} ${locText} ${r.notes || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [rows, search, statusFilter, trackFilter]);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !role.trim()) return;
    const cleanUrl = normalizeOpportunityUrl(url);
    onAddRow({
      source: source.trim() || 'Manual',
      company: company.trim(),
      role: role.trim(),
      category: track,
      location: location.trim(),
      dateApplied: dateApplied || todayIso(),
      status,
      url: cleanUrl,
      origin: 'manual',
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

      {/* Crisp Production Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#E2E8F0] rounded-xl px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center gap-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg p-0.5">
          {(['All', ...APP_STATUSES] as Array<'All' | AppStatus>).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`relative h-7 px-2.5 text-[12px] font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap active:scale-[0.98] ${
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, role, source..."
              className="h-9 pl-8.5 pr-3 w-56 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
            />
          </div>

          <DarkDropdown
            value={trackFilter}
            options={trackFilterOptions}
            onChange={setTrackFilter}
            align="right"
            ariaLabel="Filter by track"
            popoverWidthClass="min-w-[184px]"
          />

          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className={`h-9 inline-flex items-center gap-1.5 px-3.5 text-[12.5px] font-semibold rounded-lg active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap ${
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
            className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white border border-[#BFDBFE] rounded-xl p-4 items-end shadow-[0_4px_16px_rgba(37,99,235,0.06)]"
          >
            <div className="sm:col-span-2">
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
            <div className="sm:col-span-2">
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
            <div className="sm:col-span-2">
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
            <div className="sm:col-span-3">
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
            <div className="sm:col-span-1">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Status
              </label>
              <DarkDropdown
                value={status}
                options={statusOptions}
                onChange={setStatus}
                fullWidth
                align="right"
                ariaLabel="Select status"
                popoverWidthClass="min-w-[148px]"
              />
            </div>
            <div className="sm:col-span-2">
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
            <div className="sm:col-span-3">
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
            <div className="sm:col-span-7">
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
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="w-full h-9 px-3.5 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all duration-150 cursor-pointer"
              >
                Save row
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Clean Data Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="overflow-x-auto max-h-[calc(100vh-248px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC]/95 backdrop-blur-md">
              <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-[0.05em] text-[#64748B]">
                <th className="py-2.5 px-4 font-semibold w-28">Source</th>
                <th className="py-2.5 px-4 font-semibold">Company / Institute</th>
                <th className="py-2.5 px-4 font-semibold">Role / Project</th>
                <th className="py-2.5 px-4 font-semibold w-40">Location</th>
                <th className="py-2.5 px-4 font-semibold w-28">Track</th>
                <th className="py-2.5 px-4 font-semibold w-28">Date</th>
                <th className="py-2.5 px-4 font-semibold w-36">Status</th>
                <th className="py-2.5 px-4 font-semibold w-52 text-right">Destination Link</th>
                <th className="py-2.5 px-3 font-semibold w-10 text-center" aria-label="Delete" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-16 px-4 text-center">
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
                filtered.map((row) => {
                  const links = resolveRowLinks(row);
                  const badge = STATUS_BADGE_STYLES[row.status];
                  const rowTrack = normalizeTrack(row.category, row.role, row.notes || '');
                  const trackBadge = TRACK_BADGE_STYLES[rowTrack];
                  const loc = extractLocation(row);
                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-[#F8FAFC] transition-colors duration-100"
                    >
                      <td className="py-2.5 px-4 text-[#64748B] whitespace-nowrap font-medium text-[12.5px]">
                        {row.source}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-[#0F172A] max-w-[230px] truncate">
                        {row.company}
                      </td>
                      <td className="py-2.5 px-4 text-[#334155] max-w-[300px] truncate">
                        {row.role}
                        {row.lastEmailSubject && (
                          <span
                            className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[10px] font-mono text-[#2563EB]"
                            title={row.lastEmailSubject}
                          >
                            mail
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap max-w-[180px]">
                        {loc.label ? (
                          loc.isRemote ? (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#047857] max-w-[164px] truncate"
                              title={loc.label}
                            >
                              {loc.label}
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[12px] text-[#475569] max-w-[164px] truncate"
                              title={loc.label}
                            >
                              <MapPin className="w-3 h-3 text-[#94A3B8] shrink-0" />
                              <span className="truncate">{loc.label}</span>
                            </span>
                          )
                        ) : (
                          <span className="text-[12px] text-[#94A3B8]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${trackBadge.wrap} ${trackBadge.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${trackBadge.dot}`} aria-hidden="true" />
                          {rowTrack}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[11.5px] text-[#64748B] whitespace-nowrap">
                        {formatDateDMY(row.dateApplied) || '—'}
                      </td>
                      <td className="py-1.5 px-4 whitespace-nowrap">
                        <DarkDropdown
                          value={row.status}
                          options={statusOptions}
                          onChange={(next) => onUpdateStatus(row.id, next)}
                          size="xs"
                          align="left"
                          ariaLabel={`Status for ${row.company} ${row.role}`}
                          popoverWidthClass="min-w-[144px]"
                          triggerClassName={`h-6.5 inline-flex items-center gap-1.5 pl-2.5 pr-2 rounded-full border text-[11px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] hover:brightness-97 ${badge.wrap} ${badge.text}`}
                        />
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        {links.primaryUrl ? (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <a
                              href={links.primaryUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={
                                links.isDirectCareerOnly
                                  ? `Career page only: ${links.primaryUrl}`
                                  : links.primaryUrl
                              }
                              className={`h-7 inline-flex items-center gap-1 px-2.5 text-[11.5px] font-medium border rounded-md active:scale-[0.98] transition-all ${
                                links.isDirectCareerOnly
                                  ? 'text-[#334155] bg-[#F8FAFC] border-[#CBD5E1] hover:bg-[#0F172A] hover:text-white hover:border-[#0F172A]'
                                  : 'text-[#2563EB] bg-[#EFF6FF] border-[#BFDBFE] hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB]'
                              }`}
                            >
                              {links.isDirectCareerOnly && (
                                <span className="text-[10px] font-semibold uppercase tracking-[0.03em] opacity-75">
                                  Career page ·
                                </span>
                              )}
                              <span className="max-w-[140px] truncate">{links.primaryLabel}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                            {links.secondaryUrl && (
                              <a
                                href={links.secondaryUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`Direct career site: ${links.secondaryUrl}`}
                                className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[#64748B] hover:text-[#2563EB] transition-colors pr-0.5"
                              >
                                {links.secondaryLabel}
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F1F5F9] border border-[#E2E8F0] text-[11px] font-mono text-[#94A3B8]">
                            No link
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => onDeleteRow(row.id)}
                          aria-label={`Remove ${row.company} ${row.role}`}
                          className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#E11D48] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] text-[11.5px] font-mono text-[#64748B] flex items-center justify-between tabular-nums">
          <span>
            {filtered.length} of {rows.length} applications
          </span>
          <span>Gmail sync &amp; key controls live in Run Log</span>
        </div>
      </div>
    </div>
  );
}
