import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  PenLine,
  Search,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  HackathonStage,
  KeywordRules,
  NeedsActionRow,
  PlatformLink,
  StudentProfile,
  TRACK_BADGE_STYLES,
  TRACK_TYPES,
  TrackType,
  cleanCompanyName,
  extractLocation,
  getNeedsRowLastDate,
  matchesKeywordList,
  normalizeTrack,
  resolveRowLinks,
} from '../types';
import { buildStudentAutofillPacket } from '../lib/autofillExtension';
import { CompanyValueInfo, getCompanyValueInfo } from '../lib/companyValue';
import { DarkDropdown, DropdownOption } from './DarkDropdown';
import { HackathonDrawer } from './HackathonDrawer';
import { KpiStrip } from './KpiStrip';
import { PAGE_SIZE, PaginationBar } from './PaginationBar';

interface NeedsActionTabProps {
  rows: NeedsActionRow[];
  totalApplied: number;
  activeInterviewsAssessments: number;
  profile: StudentProfile;
  platforms: PlatformLink[];
  keywordRules: KeywordRules;
  isScanning: boolean;
  hasFeedUrl: boolean;
  onScanNow: () => Promise<void>;
  onMarkApplied: (
    row: NeedsActionRow,
    extra?: { hackathonStages?: HackathonStage[]; hackathonFetchedAt?: string }
  ) => void;
  onDeleteRow: (id: string) => void;
  onUpdateRowNote: (id: string, note: string) => void;
  onUpdateDeadlines?: (updates: Record<string, string>) => void;
  onDraftNote: (
    row: NeedsActionRow,
    question: string
  ) => Promise<{ ok: boolean; answer?: string; meta?: string; error?: string }>;
  onNotify?: (message: string, tone?: 'success' | 'warning' | 'error' | 'neutral') => void;
}

type SortKey = 'default' | 'value' | 'date' | 'company' | 'role' | 'location' | 'track' | 'source';
type SortDir = 'asc' | 'desc';

const EASE = [0.22, 1, 0.36, 1] as const;

function getShortOpenLabel(primaryLabel: string, isDirectCareerOnly: boolean): string {
  if (isDirectCareerOnly) return 'Career site';
  return primaryLabel.replace(/^Open on\s+/i, '').trim() || 'Open';
}

function getCleanSubMeta(reason: string, locFull: string, locLabel: string): string {
  const r = String(reason || '').trim();
  if (!r) return '';
  const parts = r
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((p) => {
      const pl = p.toLowerCase();
      if (locFull && pl === locFull.toLowerCase()) return false;
      if (locLabel && pl === locLabel.toLowerCase()) return false;
      return true;
    });
  return parts.join(' · ');
}

export function NeedsActionTab({
  rows,
  totalApplied,
  activeInterviewsAssessments,
  profile,
  keywordRules,
  isScanning,
  hasFeedUrl,
  onScanNow,
  onMarkApplied,
  onDeleteRow,
  onUpdateRowNote,
  onUpdateDeadlines,
  onDraftNote,
  onNotify,
}: NeedsActionTabProps) {
  const [trackFilter, setTrackFilter] = useState<'All' | TrackType>('All');
  const [includeOnly, setIncludeOnly] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [activeHackathonRow, setActiveHackathonRow] = useState<NeedsActionRow | null>(null);
  const [hackathonCache, setHackathonCache] = useState<
    Record<string, { hackathonStages: HackathonStage[]; hackathonFetchedAt?: string }>
  >({});
  const [sortKey, setSortKey] = useState<SortKey>('value');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuOpenUp, setMenuOpenUp] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const tableWrapperRef = useRef<HTMLDivElement | null>(null);
  const checkedDeadlineIdsRef = useRef<Set<string>>(new Set());
  const [checkedNoDateIds, setCheckedNoDateIds] = useState<Set<string>>(new Set());
  const onUpdateDeadlinesRef = useRef(onUpdateDeadlines);
  useEffect(() => {
    onUpdateDeadlinesRef.current = onUpdateDeadlines;
  }, [onUpdateDeadlines]);

  // Optional Tailor Note / Short Answer drawer
  const [drawerRow, setDrawerRow] = useState<NeedsActionRow | null>(null);
  const [questionInput, setQuestionInput] = useState('');
  const [draftOutput, setDraftOutput] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftMeta, setDraftMeta] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);

  useEffect(() => {
    if (!openMenuId) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-action-menu="true"]')) {
        setOpenMenuId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenuId]);

  const { visibleAfterExclude, hiddenByExclude, includeMatchCount } = useMemo(() => {
    const kept: Array<
      NeedsActionRow & {
        normalizedTrack: TrackType;
        displayCompany: string;
        matchesInclude: boolean;
        loc: { label: string; fullLabel: string; isRemote: boolean };
        lastDate: { label: string; date: Date | null; urgency: 'none' | 'soon' | 'today' | 'passed' };
        dateTs: number;
        valueInfo: CompanyValueInfo;
      }
    > = [];
    let hidden = 0;
    let incMatches = 0;

    for (const r of rows) {
      const hay = `${r.role} ${r.summary || ''} ${r.reason || ''}`;
      if (keywordRules.exclude.length > 0 && matchesKeywordList(hay, keywordRules.exclude)) {
        hidden++;
        continue;
      }
      const normalizedTrack = normalizeTrack(r.track, r.role, r.summary || '');
      const displayCompany = cleanCompanyName(r.company);
      const loc = extractLocation(r);
      const lastDate = getNeedsRowLastDate(r);
      const valueInfo = getCompanyValueInfo({
        company: displayCompany,
        source: r.source,
        role: r.role,
        summary: r.summary,
        reason: r.reason,
      });
      const matchesInclude =
        keywordRules.include.length > 0 &&
        matchesKeywordList(`${displayCompany} ${hay}`, keywordRules.include);
      if (matchesInclude) incMatches++;
      kept.push({
        ...r,
        track: normalizedTrack,
        normalizedTrack,
        displayCompany,
        matchesInclude,
        loc,
        lastDate,
        dateTs: lastDate.date ? lastDate.date.getTime() : 0,
        valueInfo,
      });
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

  const sortOptions: Array<DropdownOption<string>> = useMemo(
    () => [
      { value: 'value_desc', label: 'Value (High → Low)' },
      { value: 'value_asc', label: 'Value (Low → High)' },
      { value: 'date_asc', label: 'Last Date (Soonest)' },
      { value: 'date_desc', label: 'Last Date (Latest)' },
      { value: 'company_asc', label: 'Company (A–Z)' },
      { value: 'role_asc', label: 'Role (A–Z)' },
      { value: 'track_asc', label: 'Track (A–Z)' },
      { value: 'source_asc', label: 'Source (A–Z)' },
      { value: 'location_asc', label: 'Location (A–Z)' },
      { value: 'default', label: 'Feed Order' },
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
    const [k, d] = val.split('_') as [SortKey, SortDir];
    setSortKey(k);
    setSortDir(d === 'asc' ? 'asc' : 'desc');
  };

  const toggleHeaderSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'value' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-[#94A3B8]" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#2563EB]" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#2563EB]" />
    );
  };

  const filteredRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = visibleAfterExclude.filter((r) => {
      if (trackFilter !== 'All' && r.normalizedTrack !== trackFilter) return false;
      if (includeOnly && keywordRules.include.length > 0 && !r.matchesInclude) return false;
      if (!q) return true;
      return `${r.source} ${r.displayCompany} ${r.role} ${r.normalizedTrack} ${r.loc.fullLabel} ${r.reason || ''} ${r.summary || ''}`
        .toLowerCase()
        .includes(q);
    });

    if (sortKey === 'default') return list;

    const factor = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'value': {
          const scoreDiff = (a.valueInfo.score - b.valueInfo.score) * factor;
          if (scoreDiff !== 0) return scoreDiff;
          if (a.dateTs && b.dateTs) return a.dateTs - b.dateTs;
          if (a.dateTs) return -1;
          if (b.dateTs) return 1;
          return a.displayCompany.localeCompare(b.displayCompany);
        }
        case 'date': {
          if (!a.dateTs && !b.dateTs) return 0;
          if (!a.dateTs) return 1;
          if (!b.dateTs) return -1;
          return (a.dateTs - b.dateTs) * factor;
        }
        case 'company':
          return a.displayCompany.localeCompare(b.displayCompany) * factor;
        case 'role':
          return a.role.localeCompare(b.role) * factor;
        case 'location': {
          const al = a.loc.label || '';
          const bl = b.loc.label || '';
          if (!al && !bl) return 0;
          if (!al) return 1;
          if (!bl) return -1;
          return al.localeCompare(bl) * factor;
        }
        case 'track':
          return a.normalizedTrack.localeCompare(b.normalizedTrack) * factor;
        case 'source':
          return a.source.localeCompare(b.source) * factor;
        default:
          return 0;
      }
    });
  }, [visibleAfterExclude, trackFilter, includeOnly, keywordRules.include.length, filterText, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, safePage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [trackFilter, includeOnly, filterText, sortKey, sortDir]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  // Background enrich missing Last Dates for the currently visible page (gentle, deduped, read-only)
  useEffect(() => {
    const candidates = paginatedRows
      .filter((r) => !r.lastDate.date && !checkedDeadlineIdsRef.current.has(r.id))
      .map((r) => ({ id: r.id, url: resolveRowLinks(r).primaryUrl, source: r.source }))
      .filter(
        (c) =>
          c.url &&
          /^https?:\/\//i.test(c.url) &&
          !c.url.includes('news.google.com') &&
          !c.url.includes('mail.google.com') &&
          !c.url.includes('google.com/search')
      )
      .slice(0, 20);

    if (candidates.length === 0) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      for (const c of candidates) checkedDeadlineIdsRef.current.add(c.id);
      void (async () => {
        try {
          const resp = await fetch('/api/opportunities/check-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: candidates }),
          });
          if (!resp.ok || cancelled) return;
          const data = (await resp.json()) as {
            results?: Array<{ id: string; status: 'open' | 'closed' | 'broken' | 'unknown'; lastDate?: string }>;
          };
          const found: Record<string, string> = {};
          const noDateOpen: string[] = [];
          for (const item of data.results || []) {
            if (item.lastDate && item.status !== 'closed') {
              found[item.id] = item.lastDate;
            } else if (item.status === 'open') {
              noDateOpen.push(item.id);
            }
          }
          if (!cancelled && Object.keys(found).length > 0) {
            onUpdateDeadlinesRef.current?.(found);
          }
          if (!cancelled && noDateOpen.length > 0) {
            setCheckedNoDateIds((prev) => {
              const next = new Set(prev);
              for (const id of noDateOpen) next.add(id);
              return next;
            });
          }
        } catch {
          // Silent background enrichment failure
        }
      })();
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [paginatedRows]);

  const handlePageChange = (page: number) => {
    const clamped = Math.min(Math.max(1, page), totalPages);
    setOpenMenuId(null);
    setCurrentPage(clamped);
    tableWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleCopyPacket = async (row: NeedsActionRow) => {
    const packet = buildStudentAutofillPacket(profile, row);
    await navigator.clipboard.writeText(JSON.stringify(packet, null, 2));
    setCopiedId(row.id);
    setOpenMenuId(null);
    onNotify?.(`Autofill packet copied for ${cleanCompanyName(row.company)}.`, 'success');
    setTimeout(() => setCopiedId((cur) => (cur === row.id ? null : cur)), 1800);
  };

  const openTailorDrawer = (row: NeedsActionRow) => {
    setOpenMenuId(null);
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
      const result = await onDraftNote(drawerRow, questionInput.trim());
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

      {/* Production Toolbar: Track Tabs + Include Filter + Sort + Search + Scan */}
      <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-2.5 bg-white border border-[#E2E8F0] rounded-xl p-3 sm:px-4 sm:py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {/* Search first on mobile for fast thumb access */}
        <div className="relative w-full sm:hidden">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Search role, company..."
            className="h-10 pl-9 pr-3 w-full text-[13px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
          />
        </div>

        {/* Mobile filter/sort/scan row */}
        <div className="grid grid-cols-2 gap-2 sm:hidden">
          <DarkDropdown
            value={trackFilter}
            options={trackFilterOptions}
            onChange={setTrackFilter}
            fullWidth
            align="left"
            ariaLabel="Filter queue by track"
            popoverWidthClass="min-w-[184px]"
          />
          <DarkDropdown
            value={currentSortValue}
            options={sortOptions}
            onChange={handleSortDropdown}
            fullWidth
            align="right"
            ariaLabel="Sort opportunities"
            popoverWidthClass="min-w-[196px]"
          />
        </div>

        <div className="flex items-center gap-2 sm:hidden">
          {keywordRules.include.length > 0 && (
            <button
              type="button"
              onClick={() => setIncludeOnly((v) => !v)}
              className={`h-10 flex-1 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg border text-[12.5px] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98] whitespace-nowrap ${
                includeOnly
                  ? 'bg-[#059669] border-[#059669] text-white shadow-[0_1px_2px_rgba(5,150,105,0.28)]'
                  : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
              }`}
            >
              <span>Include match</span>
              <span className="font-mono text-[11px] tabular-nums">{includeMatchCount}</span>
            </button>
          )}
          <button
            type="button"
            disabled={isScanning}
            onClick={() => void onScanNow()}
            className="h-10 flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 text-[13px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            <Compass className={`w-4 h-4 stroke-[2.2] ${isScanning ? 'animate-spin' : ''}`} />
            {isScanning ? 'Scanning...' : 'Scan'}
          </button>
        </div>

        {hiddenByExclude > 0 && (
          <div className="text-[11.5px] font-mono text-[#64748B] tabular-nums sm:hidden text-center">
            {hiddenByExclude} hidden by exclude keywords
          </div>
        )}

        {/* Tablet & Desktop Toolbar */}
        <div className="hidden sm:flex flex-wrap items-center gap-2 text-[12.5px]">
          <div
            role="tablist"
            aria-label="Filter queue by track"
            className="inline-flex items-center gap-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg p-0.5 overflow-x-auto max-w-full no-scrollbar"
          >
            {(['All', ...TRACK_TYPES] as Array<'All' | TrackType>).map((t) => {
              const active = trackFilter === t;
              const count = trackCounts[t] ?? 0;
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTrackFilter(t)}
                  className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-md text-[12px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap ${
                    active
                      ? t === 'Hackathon'
                        ? 'bg-[#7C3AED] text-white shadow-[0_1px_2px_rgba(124,58,237,0.28)]'
                        : 'bg-[#0F172A] text-white shadow-[0_1px_2px_rgba(15,23,42,0.18)]'
                      : t === 'Hackathon'
                        ? 'text-[#6D28D9] hover:bg-[#F5F3FF]'
                        : 'text-[#475569] hover:text-[#0F172A] hover:bg-white'
                  }`}
                >
                  {t !== 'All' && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : TRACK_BADGE_STYLES[t].dot}`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{t}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-white/85' : 'text-[#64748B]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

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
              {hiddenByExclude} excluded
            </span>
          )}
        </div>

        <div className="hidden sm:flex flex-wrap items-center gap-2 lg:ml-auto">
          <DarkDropdown
            value={currentSortValue}
            options={sortOptions}
            onChange={handleSortDropdown}
            align="right"
            ariaLabel="Sort opportunities"
            popoverWidthClass="min-w-[196px]"
          />

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Search role, company..."
              className="h-9 pl-8.5 pr-3 w-48 sm:w-52 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
            />
          </div>

          <button
            type="button"
            disabled={isScanning}
            onClick={() => void onScanNow()}
            title={
              hasFeedUrl
                ? 'Live-scrape jobs, internships, hackathons & portals directly to this page'
                : 'Live-scrape jobs, internships & hackathons directly to this page'
            }
            className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            <Compass className={`w-4 h-4 stroke-[2.2] ${isScanning ? 'animate-spin' : ''}`} />
            {isScanning ? 'Scanning...' : 'Scan'}
          </button>
        </div>
      </div>

      {/* Responsive Opportunities List: native cards on mobile, full sortable table on md+ */}
      <div ref={tableWrapperRef} className="bg-white border border-[#E2E8F0] rounded-xl md:rounded-none md:border-x-0 md:-mx-5 scroll-mt-16 overflow-visible">
        {/* Mobile Card Feed (< md) */}
        <div className="md:hidden divide-y divide-[#EEF2F6]">
          {filteredRows.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <div className="inline-flex flex-col items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center text-[#D97706]">
                  <Layers className="w-5 h-5 stroke-[1.7]" />
                </div>
                <p className="text-[13px] font-medium text-[#475569]">
                  {rows.length === 0
                    ? 'Queue is empty. Run a scan to load the latest opportunities.'
                    : 'No opportunities match your current filters.'}
                </p>
                {rows.length === 0 ? (
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => void onScanNow()}
                    className="mt-1 h-10 inline-flex items-center gap-1.5 px-4 text-[13px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Compass className={`w-4 h-4 stroke-[2.2] ${isScanning ? 'animate-spin' : ''}`} />
                    {isScanning ? 'Scanning...' : 'Scan'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTrackFilter('All');
                      setIncludeOnly(false);
                      setFilterText('');
                      setSortKey('value');
                      setSortDir('desc');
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
              const isCopied = copiedId === row.id;
              const badge = TRACK_BADGE_STYLES[row.normalizedTrack];
              const subMeta = getCleanSubMeta(row.reason || '', row.loc.fullLabel, row.loc.label);
              const openText = getShortOpenLabel(links.primaryLabel, links.isDirectCareerOnly);
              const isMenuOpen = openMenuId === row.id;
              const dateLabel = row.lastDate.date ? row.lastDate.label : '';
              const isHackathon = row.normalizedTrack === 'Hackathon';
              const cachedHack = hackathonCache[row.id];

              return (
                <article
                  key={row.id}
                  onClick={(e) => {
                    if (!isHackathon) return;
                    const target = e.target as HTMLElement;
                    if (target.closest('a,button,[data-action-menu="true"]')) return;
                    setActiveHackathonRow(row);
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
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold shrink-0 ${badge.wrap} ${badge.text}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                      {row.normalizedTrack}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <h3 className={`font-medium text-[13.5px] leading-snug line-clamp-2 ${isHackathon ? 'text-[#4C1D95]' : 'text-[#1E293B]'}`}>
                      {row.role}
                    </h3>
                    {isHackathon && (
                      <button
                        type="button"
                        onClick={() => setActiveHackathonRow(row)}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#6D28D9] hover:text-[#4C1D95] cursor-pointer"
                      >
                        <Trophy className="w-3 h-3 shrink-0" />
                        <span>
                          {cachedHack?.hackathonStages?.length
                            ? `${cachedHack.hackathonStages.length} rounds loaded`
                            : 'View rounds & dates'}
                        </span>
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      </button>
                    )}
                    {subMeta && (
                      <p className="text-[11.5px] text-[#64748B] line-clamp-1">{subMeta}</p>
                    )}
                  </div>

                  {(row.loc.label || dateLabel) && (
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
                      {dateLabel && (
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            row.lastDate.urgency === 'today' || row.lastDate.urgency === 'passed'
                              ? 'font-semibold text-[#BE123C]'
                              : row.lastDate.urgency === 'soon'
                                ? 'font-semibold text-[#B45309]'
                                : 'text-[#475569]'
                          }`}
                        >
                          Last date: {dateLabel}
                        </span>
                      )}
                    </div>
                  )}

                  <div data-action-menu="true" className="relative pt-0.5 grid grid-cols-[1fr_1fr_auto] gap-1.5">
                    {links.primaryUrl ? (
                      <a
                        href={links.primaryUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`h-9 inline-flex items-center justify-center gap-1 px-2.5 text-[12px] font-semibold border rounded-lg transition-colors active:scale-[0.98] min-w-0 ${
                          links.isDirectCareerOnly
                            ? 'text-[#334155] bg-[#F8FAFC] border-[#CBD5E1]'
                            : 'text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE]'
                        }`}
                      >
                        <span className="truncate">{openText}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="h-9 inline-flex items-center justify-center px-2.5 text-[11.5px] font-mono text-[#94A3B8] bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg">
                        No link
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => onMarkApplied(row, isHackathon ? cachedHack : undefined)}
                      className="h-9 inline-flex items-center justify-center gap-1 px-2.5 text-[12px] font-semibold text-white bg-[#059669] rounded-lg shadow-[0_1px_2px_rgba(5,150,105,0.22)] active:scale-[0.98] transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{isHackathon ? 'Registered' : 'Applied'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setOpenMenuId(isMenuOpen ? null : row.id)}
                      aria-expanded={isMenuOpen}
                      aria-haspopup="menu"
                      aria-label="More actions"
                      className={`h-9 px-2.5 inline-flex items-center justify-center gap-1 text-[12px] font-medium border rounded-lg transition-colors cursor-pointer ${
                        isMenuOpen
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : row.tailoredNote
                            ? 'text-[#6D28D9] bg-[#F5F3FF] border-[#DDD6FE]'
                            : 'text-[#475569] bg-white border-[#CBD5E1]'
                      }`}
                    >
                      <span>{isCopied ? 'Copied' : 'More'}</span>
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isMenuOpen ? 'rotate-180' : ''}`} />
                    </button>

                    <AnimatePresence>
                      {isMenuOpen && (
                        <motion.div
                          role="menu"
                          initial={{ opacity: 0, y: -4, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -4, scale: 0.98 }}
                          transition={{ duration: 0.12 }}
                          className="absolute right-0 top-full mt-1.5 z-30 w-48 rounded-xl bg-white border border-[#E2E8F0] shadow-[0_12px_32px_rgba(15,23,42,0.16)] py-1 flex flex-col"
                        >
                          {links.secondaryUrl && (
                            <a
                              role="menuitem"
                              href={links.secondaryUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setOpenMenuId(null)}
                              className="px-3.5 py-2.5 text-[12.5px] font-medium text-[#334155] hover:bg-[#F8FAFC] flex items-center gap-2"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-[#64748B]" />
                              <span className="truncate">{links.secondaryLabel || 'Career Site'}</span>
                            </a>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleCopyPacket(row)}
                            className="px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#334155] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer"
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-[#059669]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-[#64748B]" />
                            )}
                            <span>{isCopied ? 'Copied Packet' : 'Copy Packet'}</span>
                          </button>
                          {isHackathon && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                setActiveHackathonRow(row);
                              }}
                              className="px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#6D28D9] hover:bg-[#F5F3FF] flex items-center gap-2 cursor-pointer"
                            >
                              <Trophy className="w-3.5 h-3.5" />
                              <span>Rounds &amp; dates</span>
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => openTailorDrawer(row)}
                            className="px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#334155] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer"
                          >
                            <PenLine className={`w-3.5 h-3.5 ${row.tailoredNote ? 'text-[#7C3AED]' : 'text-[#64748B]'}`} />
                            <span>{row.tailoredNote ? 'Edit Tailor Note' : 'Tailor Note'}</span>
                          </button>
                          <div className="my-1 border-t border-[#F1F5F9]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              onDeleteRow(row.id);
                            }}
                            className="px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#BE123C] hover:bg-[#FFF1F2] flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Dismiss</span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Desktop & Tablet Table (md+) */}
        <div className="hidden md:block overflow-x-auto xl:overflow-visible">
          <table className="w-full text-left border-collapse text-[13px] table-fixed min-w-[920px]">
            <thead className="sticky top-14 z-10 bg-[#F8FAFC]/95 backdrop-blur-md">
              <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-[0.05em] text-[#64748B]">
                <th className="py-2.5 px-4 font-semibold w-[180px] xl:w-[215px]">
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
                    <span>Opportunity</span>
                    {renderSortIcon('role')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[140px] xl:w-[172px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('location')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Location</span>
                    {renderSortIcon('location')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[106px] xl:w-[122px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('track')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Track</span>
                    {renderSortIcon('track')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold w-[122px] xl:w-[138px]">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('date')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] transition-colors cursor-pointer uppercase"
                  >
                    <span>Last Date</span>
                    {renderSortIcon('date')}
                  </button>
                </th>
                <th className="py-2.5 px-3 xl:px-4 font-semibold text-right w-[140px] xl:w-[154px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 px-4 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center text-[#D97706]">
                        <Layers className="w-5 h-5 stroke-[1.7]" />
                      </div>
                      <p className="text-[13px] font-medium text-[#475569]">
                        {rows.length === 0
                          ? 'Queue is empty. Run a scan to load the latest opportunities.'
                          : 'No opportunities match your current filters.'}
                      </p>
                      {rows.length === 0 ? (
                        <button
                          type="button"
                          disabled={isScanning}
                          onClick={() => void onScanNow()}
                          className="mt-1 h-9 inline-flex items-center gap-1.5 px-4 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
                        >
                          <Compass className={`w-4 h-4 stroke-[2.2] ${isScanning ? 'animate-spin' : ''}`} />
                          {isScanning ? 'Scanning...' : 'Scan'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setTrackFilter('All');
                            setIncludeOnly(false);
                            setFilterText('');
                            setSortKey('value');
                            setSortDir('desc');
                          }}
                          className="mt-1 h-8 px-3 text-[12px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          Reset filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => {
                  const links = resolveRowLinks(row);
                  const isCopied = copiedId === row.id;
                  const badge = TRACK_BADGE_STYLES[row.normalizedTrack];
                  const subMeta = getCleanSubMeta(row.reason || '', row.loc.fullLabel, row.loc.label);
                  const openText = getShortOpenLabel(links.primaryLabel, links.isDirectCareerOnly);
                  const isMenuOpen = openMenuId === row.id;
                  const isHackathon = row.normalizedTrack === 'Hackathon';
                  const cachedHack = hackathonCache[row.id];

                  return (
                    <tr
                      key={row.id}
                      onClick={(e) => {
                        if (!isHackathon) return;
                        const target = e.target as HTMLElement;
                        if (target.closest('a,button,[data-action-menu="true"]')) return;
                        setActiveHackathonRow(row);
                      }}
                      className={`group transition-colors duration-100 align-middle ${
                        isHackathon ? 'hover:bg-[#F5F3FF]/55 cursor-pointer' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {/* Company + Source stacked cleanly */}
                      <td className="py-3 px-4 align-middle">
                        <div className="min-w-0">
                          <div
                            className="font-semibold text-[#0F172A] text-[13px] leading-snug truncate"
                            title={row.displayCompany}
                          >
                            {row.displayCompany}
                          </div>
                          <div className="mt-0.5 text-[11.5px] font-medium text-[#64748B] truncate">
                            {row.source}
                          </div>
                        </div>
                      </td>

                      {/* Role + quiet metadata line */}
                      <td className="py-3 px-4 align-middle">
                        <div className="min-w-0">
                          <div
                            className={`font-medium text-[13px] leading-snug line-clamp-2 ${
                              isHackathon ? 'text-[#4C1D95] group-hover:underline' : 'text-[#1E293B]'
                            }`}
                            title={row.summary || row.role}
                          >
                            {row.role}
                          </div>
                          {isHackathon && (
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#6D28D9]">
                              <Trophy className="w-3 h-3 shrink-0" />
                              <span>
                                {cachedHack?.hackathonStages?.length
                                  ? `${cachedHack.hackathonStages.length} rounds loaded`
                                  : 'Click to view rounds & dates'}
                              </span>
                            </div>
                          )}
                          {subMeta && (
                            <div className="mt-0.5 text-[11.5px] text-[#64748B] truncate" title={subMeta}>
                              {subMeta}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Normalized Location */}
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

                      {/* Track Badge */}
                      <td className="py-3 px-4 align-middle whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${badge.wrap} ${badge.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                          {row.normalizedTrack}
                        </span>
                      </td>

                      {/* Last Date (application deadline) */}
                      <td className="py-3 px-4 align-middle font-mono tabular-nums text-[11.5px]">
                        {row.lastDate.date ? (
                          <span
                            className={`inline-flex items-center truncate ${
                              row.lastDate.urgency === 'today' || row.lastDate.urgency === 'passed'
                                ? 'px-2 py-0.5 rounded-full bg-[#FFF1F2] border border-[#FECDD3] font-semibold text-[#BE123C]'
                                : row.lastDate.urgency === 'soon'
                                  ? 'px-2 py-0.5 rounded-full bg-[#FFFBEB] border border-[#FDE68A] font-semibold text-[#B45309]'
                                  : 'text-[#334155]'
                            }`}
                            title={`Last date: ${row.lastDate.label}`}
                          >
                            {row.lastDate.label}
                          </span>
                        ) : checkedNoDateIds.has(row.id) ? (
                          <span
                            className="text-[#94A3B8] font-sans text-[11.5px]"
                            title="Live page checked — no fixed closing date published (rolling applications)"
                          >
                            Rolling
                          </span>
                        ) : (
                          <span className="text-[#CBD5E1]" title="No closing date listed by source">—</span>
                        )}
                      </td>

                      {/* Fixed-width Uniform Stacked Action Buttons (one below the other) */}
                      <td className="py-2.5 px-4 align-middle">
                        <div
                          data-action-menu="true"
                          ref={isMenuOpen ? menuContainerRef : undefined}
                          className="relative flex flex-col items-stretch gap-1 w-[124px] ml-auto"
                        >
                          {links.primaryUrl ? (
                            <a
                              href={links.primaryUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={
                                links.isDirectCareerOnly
                                  ? `Direct career page: ${links.primaryUrl}`
                                  : `${links.primaryLabel}: ${links.primaryUrl}`
                              }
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
                            onClick={() => onMarkApplied(row, isHackathon ? cachedHack : undefined)}
                            className="h-7 w-full inline-flex items-center justify-center gap-1 px-2 text-[11.5px] font-semibold text-white bg-[#059669] rounded-md shadow-[0_1px_2px_rgba(5,150,105,0.22)] hover:bg-[#047857] active:scale-[0.98] transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>{isHackathon ? 'Registered' : 'Applied'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              if (isMenuOpen) {
                                setOpenMenuId(null);
                                return;
                              }
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              setMenuOpenUp(window.innerHeight - rect.bottom < 220 && idx > 2);
                              setOpenMenuId(row.id);
                            }}
                            aria-expanded={isMenuOpen}
                            aria-haspopup="menu"
                            className={`h-6.5 w-full inline-flex items-center justify-center gap-1 px-2 text-[11px] font-medium border rounded-md transition-colors cursor-pointer ${
                              isMenuOpen
                                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                : row.tailoredNote
                                  ? 'text-[#6D28D9] bg-[#F5F3FF] border-[#DDD6FE] hover:bg-[#EDE9FE]'
                                  : 'text-[#475569] bg-white border-[#E2E8F0] hover:bg-[#F8FAFC] hover:border-[#CBD5E1]'
                            }`}
                          >
                            <span>{isCopied ? 'Copied!' : 'More'}</span>
                            <ChevronDown className={`w-3 h-3 transition-transform ${isMenuOpen ? 'rotate-180' : ''}`} />
                          </button>

                          <AnimatePresence>
                            {isMenuOpen && (
                              <motion.div
                                role="menu"
                                initial={{ opacity: 0, y: menuOpenUp ? 4 : -4, scale: 0.98 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: menuOpenUp ? 4 : -4, scale: 0.98 }}
                                transition={{ duration: 0.12 }}
                                className={`absolute right-0 z-30 w-44 rounded-lg bg-white border border-[#E2E8F0] shadow-[0_12px_32px_rgba(15,23,42,0.16)] py-1 flex flex-col ${
                                  menuOpenUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                                }`}
                              >
                                {links.secondaryUrl && (
                                  <a
                                    role="menuitem"
                                    href={links.secondaryUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => setOpenMenuId(null)}
                                    className="px-3 py-2 text-[12px] font-medium text-[#334155] hover:bg-[#F8FAFC] flex items-center gap-2 transition-colors"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5 text-[#64748B]" />
                                    <span className="truncate">{links.secondaryLabel || 'Career Site'}</span>
                                  </a>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handleCopyPacket(row)}
                                  className="px-3 py-2 text-left text-[12px] font-medium text-[#334155] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer transition-colors"
                                >
                                  {isCopied ? (
                                    <Check className="w-3.5 h-3.5 text-[#059669]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5 text-[#64748B]" />
                                  )}
                                  <span>{isCopied ? 'Copied Packet' : 'Copy Packet'}</span>
                                </button>
                                {isHackathon && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setActiveHackathonRow(row);
                                    }}
                                    className="px-3 py-2 text-left text-[12px] font-medium text-[#6D28D9] hover:bg-[#F5F3FF] flex items-center gap-2 cursor-pointer transition-colors"
                                  >
                                    <Trophy className="w-3.5 h-3.5" />
                                    <span>Rounds &amp; dates</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => openTailorDrawer(row)}
                                  className="px-3 py-2 text-left text-[12px] font-medium text-[#334155] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer transition-colors"
                                >
                                  <PenLine className={`w-3.5 h-3.5 ${row.tailoredNote ? 'text-[#7C3AED]' : 'text-[#64748B]'}`} />
                                  <span>{row.tailoredNote ? 'Edit Tailor Note' : 'Tailor Note'}</span>
                                </button>
                                <div className="my-1 border-t border-[#F1F5F9]" />
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    onDeleteRow(row.id);
                                  }}
                                  className="px-3 py-2 text-left text-[12px] font-medium text-[#BE123C] hover:bg-[#FFF1F2] flex items-center gap-2 cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Dismiss</span>
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>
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
          totalItems={filteredRows.length}
          onPageChange={handlePageChange}
          itemLabel="queued"
          extraMeta={hiddenByExclude > 0 ? `${hiddenByExclude} excluded` : undefined}
          onResetSort={sortKey !== 'default' ? () => setSortKey('default') : undefined}
        />
      </div>

      {/* Animated Tailor Note / Short Answer Drawer */}
      <AnimatePresence>
        {drawerRow && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[2px]"
              onClick={() => setDrawerRow(null)}
            />
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE }}
              className="relative w-full sm:max-w-md bg-white border-t sm:border-t-0 sm:border-l border-[#E2E8F0] rounded-t-2xl sm:rounded-none max-h-[90dvh] sm:max-h-none sm:h-full p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] flex flex-col gap-4 z-10 overflow-y-auto shadow-[0_0_50px_rgba(15,23,42,0.18)]"
            >
              <div className="sm:hidden w-10 h-1 bg-[#CBD5E1] rounded-full mx-auto -mt-1 shrink-0" aria-hidden="true" />
              <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#2563EB]">
                    Tailor Note / Short Answer
                  </div>
                  <div className="text-[15px] font-bold text-[#0F172A] mt-1 truncate">
                    {drawerRow.role}
                  </div>
                  <div className="text-[12.5px] text-[#64748B] truncate">
                    {cleanCompanyName(drawerRow.company)}
                  </div>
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
                {drafting ? 'Generating...' : 'Generate Draft Answer'}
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
                  placeholder="Type manually or click Generate above..."
                  className="w-full px-3 py-2.5 text-[13px] leading-relaxed bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <HackathonDrawer
        open={Boolean(activeHackathonRow)}
        mode="preview"
        item={
          activeHackathonRow
            ? {
                id: activeHackathonRow.id,
                title: activeHackathonRow.role,
                company: cleanCompanyName(activeHackathonRow.company),
                source: activeHackathonRow.source,
                url: resolveRowLinks(activeHackathonRow).primaryUrl,
                stages:
                  hackathonCache[activeHackathonRow.id]?.hackathonStages ||
                  activeHackathonRow.hackathonStages ||
                  [],
                fetchedAt:
                  hackathonCache[activeHackathonRow.id]?.hackathonFetchedAt ||
                  activeHackathonRow.hackathonFetchedAt,
              }
            : null
        }
        onClose={() => setActiveHackathonRow(null)}
        onCachePreview={(patch) => {
          if (!activeHackathonRow) return;
          setHackathonCache((prev) => ({ ...prev, [activeHackathonRow.id]: patch }));
        }}
        onRegisterFromPreview={(patch) => {
          if (!activeHackathonRow) return;
          onMarkApplied(activeHackathonRow, patch);
        }}
      />
    </div>
  );
}
