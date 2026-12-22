import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  PenLine,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  KeywordRules,
  NeedsActionRow,
  PlatformLink,
  StudentProfile,
  TRACK_BADGE_STYLES,
  TRACK_TYPES,
  TrackType,
  buildSearchLink,
  extractLocation,
  formatDateDMY,
  matchesKeywordList,
  normalizeTrack,
  resolveRowLinks,
} from '../types';
import {
  buildStudentAutofillPacket,
  downloadChromeExtensionZip,
} from '../lib/autofillExtension';
import { DarkDropdown, DropdownOption } from './DarkDropdown';
import { KpiStrip } from './KpiStrip';

interface NeedsActionTabProps {
  rows: NeedsActionRow[];
  totalApplied: number;
  activeInterviewsAssessments: number;
  profile: StudentProfile;
  platforms: PlatformLink[];
  keywordRules: KeywordRules;
  isSearchingFree: boolean;
  isSearchingGemini: boolean;
  searchStatus: string | null;
  onMarkApplied: (row: NeedsActionRow) => void;
  onDeleteRow: (id: string) => void;
  onUpdateRowNote: (id: string, note: string) => void;
  onRunFreeSearch: (query: string) => Promise<void>;
  onRunGeminiSearch: (query: string) => Promise<void>;
  onDraftNoteWithPool: (
    row: NeedsActionRow,
    question: string
  ) => Promise<{ ok: boolean; answer?: string; meta?: string; error?: string }>;
  onNotify?: (message: string, tone?: 'success' | 'warning' | 'error' | 'neutral') => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

export function NeedsActionTab({
  rows,
  totalApplied,
  activeInterviewsAssessments,
  profile,
  platforms,
  keywordRules,
  isSearchingFree,
  isSearchingGemini,
  searchStatus,
  onMarkApplied,
  onDeleteRow,
  onUpdateRowNote,
  onRunFreeSearch,
  onRunGeminiSearch,
  onDraftNoteWithPool,
  onNotify,
}: NeedsActionTabProps) {
  const [trackFilter, setTrackFilter] = useState<'All' | TrackType>('All');
  const [includeOnly, setIncludeOnly] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [searchQuery, setSearchQuery] = useState(
    () => profile.skills.split(',').slice(0, 2).join(' ').trim() || 'software engineer intern'
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingExt, setDownloadingExt] = useState(false);
  const [showAllPlatforms, setShowAllPlatforms] = useState(false);

  // Optional Tailor Note / Short Answer drawer
  const [drawerRow, setDrawerRow] = useState<NeedsActionRow | null>(null);
  const [questionInput, setQuestionInput] = useState('');
  const [draftOutput, setDraftOutput] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftMeta, setDraftMeta] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);

  const { visibleAfterExclude, hiddenByExclude, includeMatchCount } = useMemo(() => {
    const kept: Array<NeedsActionRow & { normalizedTrack: TrackType; matchesInclude: boolean }> = [];
    let hidden = 0;
    let incMatches = 0;

    for (const r of rows) {
      const hay = `${r.role} ${r.summary || ''} ${r.reason || ''}`;
      if (keywordRules.exclude.length > 0 && matchesKeywordList(hay, keywordRules.exclude)) {
        hidden++;
        continue;
      }
      const normalizedTrack = normalizeTrack(r.track, r.role, r.summary || '');
      const matchesInclude =
        keywordRules.include.length > 0 && matchesKeywordList(`${r.company} ${hay}`, keywordRules.include);
      if (matchesInclude) incMatches++;
      kept.push({ ...r, track: normalizedTrack, normalizedTrack, matchesInclude });
    }
    return { visibleAfterExclude: kept, hiddenByExclude: hidden, includeMatchCount: incMatches };
  }, [rows, keywordRules]);

  const trackCounts = useMemo(() => {
    const map: Record<string, number> = { All: visibleAfterExclude.length };
    for (const t of TRACK_TYPES) map[t] = 0;
    for (const r of visibleAfterExclude) {
      map[r.normalizedTrack] = (map[r.normalizedTrack] || 0) + 1;
    }
    return map;
  }, [visibleAfterExclude]);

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

  const filteredRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return visibleAfterExclude.filter((r) => {
      if (trackFilter !== 'All' && r.normalizedTrack !== trackFilter) return false;
      if (includeOnly && keywordRules.include.length > 0 && !r.matchesInclude) return false;
      if (!q) return true;
      const locText = extractLocation(r).label;
      return `${r.source} ${r.company} ${r.role} ${r.normalizedTrack} ${locText} ${r.reason || ''} ${r.summary || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [visibleAfterExclude, trackFilter, includeOnly, keywordRules.include.length, filterText]);

  const handleCopyPacket = async (row: NeedsActionRow) => {
    const packet = buildStudentAutofillPacket(profile, row);
    await navigator.clipboard.writeText(JSON.stringify(packet, null, 2));
    setCopiedId(row.id);
    onNotify?.(`Autofill packet copied for ${row.company}.`, 'success');
    setTimeout(() => setCopiedId((cur) => (cur === row.id ? null : cur)), 1800);
  };

  const handleDownloadExtension = async () => {
    setDownloadingExt(true);
    try {
      await downloadChromeExtensionZip();
      onNotify?.('Chrome Autofill Extension (.zip) downloaded.', 'success');
    } finally {
      setDownloadingExt(false);
    }
  };

  const openTailorDrawer = (row: NeedsActionRow) => {
    setDrawerRow(row);
    setDraftOutput(row.tailoredNote || '');
    setQuestionInput('Why are you interested in this role/project and how does your background fit?');
    setDraftError(null);
    setDraftMeta(null);
    setCopiedDraft(false);
  };

  const handleGenerateDraft = async () => {
    if (!drawerRow || !questionInput.trim()) return;
    setDrafting(true);
    setDraftError(null);
    setDraftMeta(null);
    try {
      const result = await onDraftNoteWithPool(drawerRow, questionInput.trim());
      if (!result.ok) {
        setDraftError(result.error || 'Could not draft answer.');
        return;
      }
      const text = String(result.answer || '');
      setDraftOutput(text);
      onUpdateRowNote(drawerRow.id, text);
      if (result.meta) setDraftMeta(result.meta);
      onNotify?.('Short answer drafted and saved to packet.', 'success');
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'Draft failed.');
    } finally {
      setDrafting(false);
    }
  };

  const handleCopyDraft = async () => {
    if (!draftOutput.trim()) return;
    await navigator.clipboard.writeText(draftOutput);
    setCopiedDraft(true);
    onNotify?.('Draft answer copied to clipboard.', 'success');
    setTimeout(() => setCopiedDraft(false), 1600);
  };

  return (
    <div className="space-y-4">
      <KpiStrip
        totalApplied={totalApplied}
        activeInterviewsAssessments={activeInterviewsAssessments}
        needsActionCount={visibleAfterExclude.length}
      />

      {/* Discovery & Launch Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Role / keywords (e.g. AI intern, SDE, research)"
              className="w-full h-9 pl-8.5 pr-3 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
            />
          </div>

          <button
            type="button"
            disabled={isSearchingFree}
            onClick={() => void onRunFreeSearch(searchQuery)}
            title="Queries Greenhouse, Lever, RemoteOK, and Arbeitnow with your Include/Exclude rules applied server-side"
            className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            {isSearchingFree ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            Search Free APIs
          </button>

          <button
            type="button"
            disabled={isSearchingGemini}
            onClick={() => void onRunGeminiSearch(searchQuery)}
            title="Explicitly runs 1 web search call with your Include/Exclude rules enforced on the server"
            className="h-9 inline-flex items-center gap-1.5 px-3 text-[12.5px] font-semibold text-[#6D28D9] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg hover:bg-[#EDE9FE] hover:border-[#C4B5FD] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            {isSearchingGemini ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#7C3AED]" />
            )}
            Web Search (1 call)
          </button>

          <button
            type="button"
            disabled={downloadingExt}
            onClick={() => void handleDownloadExtension()}
            className="ml-auto h-9 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] hover:border-[#94A3B8] active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#64748B]" />
            Extension (.zip)
          </button>
        </div>

        {/* Direct Launch Links */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] text-[#64748B] pt-0.5">
          <span className="uppercase tracking-[0.05em] text-[10.5px] font-semibold text-[#94A3B8]">
            Launch ({platforms.length})
          </span>
          {(showAllPlatforms ? platforms : platforms.slice(0, 7)).map((p) => {
            const href = buildSearchLink(p.urlTemplate, p.domain, searchQuery);
            return href ? (
              <a
                key={p.id}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#475569] hover:text-[#2563EB] font-medium transition-colors whitespace-nowrap"
              >
                {p.name}
                <ExternalLink className="w-2.5 h-2.5 opacity-60" />
              </a>
            ) : null;
          })}
          {platforms.length > 7 && (
            <button
              type="button"
              onClick={() => setShowAllPlatforms((v) => !v)}
              className="text-[11.5px] font-semibold text-[#2563EB] hover:text-[#1D4ED8] transition-colors cursor-pointer whitespace-nowrap"
            >
              {showAllPlatforms ? 'Show less' : `+${platforms.length - 7} more`}
            </button>
          )}
        </div>
      </div>

      {searchStatus && (
        <div className="px-4 py-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl text-[12px] font-medium text-[#1E40AF]">
          {searchStatus}
        </div>
      )}

      {/* Unified Track Dropdown, Keyword Filter Indicators & Table Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white border border-[#E2E8F0] rounded-xl px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
          <DarkDropdown
            value={trackFilter}
            options={trackFilterOptions}
            onChange={setTrackFilter}
            align="left"
            ariaLabel="Filter queue by track"
            popoverWidthClass="min-w-[184px]"
          />

          {keywordRules.include.length > 0 && (
            <button
              type="button"
              onClick={() => setIncludeOnly((v) => !v)}
              className={`h-9 inline-flex items-center gap-1.5 px-3 rounded-lg border text-[12px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] whitespace-nowrap ${
                includeOnly
                  ? 'bg-[#059669] border-[#059669] text-white shadow-[0_1px_2px_rgba(5,150,105,0.28)]'
                  : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857] hover:bg-[#D1FAE5]'
              }`}
              title="Only show rows matching your Include keywords in Profile & Feed"
            >
              <span>Include match</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  includeOnly ? 'text-[#ECFDF5]' : 'text-[#059669]'
                }`}
              >
                {includeMatchCount}
              </span>
            </button>
          )}

          {hiddenByExclude > 0 && (
            <span className="text-[11.5px] font-mono text-[#64748B] tabular-nums whitespace-nowrap">
              {hiddenByExclude} hidden by exclude filter
            </span>
          )}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter queue..."
            className="h-9 pl-8.5 pr-3 w-52 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
          />
        </div>
      </div>

      {/* Queue Data Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="overflow-x-auto max-h-[calc(100vh-305px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC]/95 backdrop-blur-md">
              <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-[0.05em] text-[#64748B]">
                <th className="py-2.5 px-4 font-semibold w-28">Source</th>
                <th className="py-2.5 px-4 font-semibold">Company / Institute</th>
                <th className="py-2.5 px-4 font-semibold">Role / Project</th>
                <th className="py-2.5 px-4 font-semibold w-40">Location</th>
                <th className="py-2.5 px-4 font-semibold w-28">Track</th>
                <th className="py-2.5 px-4 font-semibold w-32">Deadline / Posted</th>
                <th className="py-2.5 px-4 font-semibold text-right w-[430px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 px-4 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center text-[#D97706]">
                        <Layers className="w-5 h-5 stroke-[1.7]" />
                      </div>
                      <p className="text-[13px] font-medium text-[#475569]">
                        Queue is empty. Sync your jobs.json feed or search public boards.
                      </p>
                      <button
                        type="button"
                        disabled={isSearchingFree}
                        onClick={() => void onRunFreeSearch(searchQuery)}
                        className="mt-1 h-9 inline-flex items-center gap-1.5 px-4 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Search Free APIs
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const links = resolveRowLinks(row);
                  const isCopied = copiedId === row.id;
                  const badge = TRACK_BADGE_STYLES[row.normalizedTrack];
                  const loc = extractLocation(row);
                  const reasonRest = (() => {
                    const r = String(row.reason || '').trim();
                    if (!r) return '';
                    const parts = r.split('·').map((s) => s.trim()).filter(Boolean);
                    if (loc.label && parts.length > 0 && parts[0].toLowerCase() === loc.label.toLowerCase()) {
                      return parts.slice(1).join(' · ');
                    }
                    return r;
                  })();
                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-[#F8FAFC] transition-colors duration-100"
                    >
                      <td className="py-2.5 px-4 text-[#64748B] font-medium text-[12.5px] whitespace-nowrap">
                        {row.source}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-[#0F172A] max-w-[210px] truncate">
                        {row.company}
                      </td>
                      <td
                        className="py-2.5 px-4 text-[#334155] max-w-[280px] truncate"
                        title={row.reason || row.summary}
                      >
                        {row.role}
                        {reasonRest && (
                          <span className="ml-2 text-[11px] font-mono text-[#94A3B8]">
                            ({reasonRest})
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
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${badge.wrap} ${badge.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                          {row.normalizedTrack}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[11.5px] text-[#64748B] whitespace-nowrap">
                        {formatDateDMY(row.deadlineOrPosted) || '—'}
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {links.primaryUrl ? (
                            <div className="inline-flex items-center gap-1.5">
                              <a
                                href={links.primaryUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={
                                  links.isDirectCareerOnly
                                    ? `Career page only: ${links.primaryUrl}`
                                    : links.primaryUrl
                                }
                                className={`h-7 inline-flex items-center gap-1 px-2 text-[11.5px] font-medium border rounded-md active:scale-[0.98] transition-all ${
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
                                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#64748B] hover:text-[#2563EB] transition-colors"
                                >
                                  {links.secondaryLabel}
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="h-7 inline-flex items-center px-2 text-[11px] font-mono text-[#94A3B8] bg-[#F1F5F9] border border-[#E2E8F0] rounded-md">
                              No link
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyPacket(row)}
                            className={`h-7 inline-flex items-center gap-1 px-2 text-[11.5px] font-medium border rounded-md active:scale-[0.98] transition-all cursor-pointer ${
                              isCopied
                                ? 'text-[#047857] border-[#6EE7B7] bg-[#ECFDF5]'
                                : 'text-[#334155] bg-white border-[#CBD5E1] hover:bg-[#F1F5F9]'
                            }`}
                          >
                            {isCopied ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                            {isCopied ? 'Copied' : 'Packet'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openTailorDrawer(row)}
                            title="Optional short answer drawer (Key Pool)"
                            className={`h-7 inline-flex items-center gap-1 px-2 text-[11.5px] font-medium border rounded-md active:scale-[0.98] transition-all cursor-pointer ${
                              row.tailoredNote
                                ? 'text-[#6D28D9] border-[#DDD6FE] bg-[#F5F3FF]'
                                : 'text-[#334155] bg-white border-[#CBD5E1] hover:bg-[#F1F5F9]'
                            }`}
                          >
                            <PenLine className="w-2.5 h-2.5" />
                            Note
                          </button>
                          <button
                            type="button"
                            onClick={() => onMarkApplied(row)}
                            className="h-7 inline-flex items-center gap-1 px-2.5 text-[11.5px] font-semibold text-white bg-[#059669] rounded-md shadow-[0_1px_2px_rgba(5,150,105,0.28)] hover:bg-[#047857] active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            Applied
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row.id)}
                            aria-label={`Dismiss ${row.company} ${row.role}`}
                            className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#E11D48] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
        <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] text-[11.5px] font-mono text-[#64748B] flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>
            {filteredRows.length} of {visibleAfterExclude.length} queued
            {hiddenByExclude > 0 ? ` · ${hiddenByExclude} excluded` : ''}
          </span>
        </div>
      </div>

      {/* Animated Tailor Note / Short Answer Drawer */}
      <AnimatePresence>
        {drawerRow && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-[#0F172A]/35 backdrop-blur-[2px]"
              onClick={() => setDrawerRow(null)}
            />
            <motion.div
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 24, opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE }}
              className="relative w-full max-w-md bg-white border-l border-[#E2E8F0] h-full p-6 flex flex-col gap-4 z-10 overflow-y-auto shadow-[0_0_50px_rgba(15,23,42,0.18)]"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#2563EB]">
                    Tailor Note / Short Answer
                  </div>
                  <div className="text-[15px] font-bold text-[#0F172A] mt-1 truncate">
                    {drawerRow.role}
                  </div>
                  <div className="text-[12.5px] text-[#64748B] truncate">{drawerRow.company}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerRow(null)}
                  aria-label="Close drawer"
                  className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                <label className="block text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569] mb-1.5">
                  Custom form question or prompt
                </label>
                <textarea
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] transition-all focus:outline-none focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
                />
              </div>

              <button
                type="button"
                disabled={drafting || !questionInput.trim()}
                onClick={() => void handleGenerateDraft()}
                className="h-10 inline-flex items-center justify-center gap-1.5 px-4 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_2px_6px_rgba(37,99,235,0.28)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
              >
                {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {drafting ? 'Generating...' : 'Generate via Key Pool (Gemini → Groq → OpenRouter)'}
              </button>

              {draftMeta && (
                <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-mono font-semibold text-[#047857]">
                  {draftMeta}
                </div>
              )}
              {draftError && (
                <div className="px-3 py-2 rounded-lg bg-[#FFF1F2] border border-[#FECDD3] text-[12px] font-medium text-[#BE123C]">
                  {draftError}
                </div>
              )}

              <div className="flex-1 flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569]">
                    Draft answer (included in packet)
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCopyDraft()}
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#2563EB] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                  >
                    {copiedDraft ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedDraft ? 'Copied' : 'Copy text'}
                  </button>
                </div>
                <textarea
                  value={draftOutput}
                  onChange={(e) => {
                    setDraftOutput(e.target.value);
                    onUpdateRowNote(drawerRow.id, e.target.value);
                  }}
                  rows={10}
                  placeholder="Type manually (0 API calls) or click Generate above..."
                  className="w-full px-3 py-2.5 text-[13px] leading-relaxed bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
