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
  PenLine,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  FeedConfig,
  NeedsActionRow,
  PlatformLink,
  StudentProfile,
  TRACK_BADGE_STYLES,
  TRACK_TYPES,
  TrackType,
  buildSearchLink,
  sanitizeExternalUrl,
} from '../types';
import {
  buildStudentAutofillPacket,
  downloadChromeExtensionZip,
} from '../lib/autofillExtension';
import { KpiStrip } from './KpiStrip';

interface NeedsActionTabProps {
  rows: NeedsActionRow[];
  totalApplied: number;
  activeInterviewsAssessments: number;
  profile: StudentProfile;
  platforms: PlatformLink[];
  feedConfig: FeedConfig;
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
  feedConfig,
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
  const [selectedTracks, setSelectedTracks] = useState<Set<TrackType>>(
    () => new Set<TrackType>(TRACK_TYPES)
  );
  const [filterText, setFilterText] = useState('');
  const [searchQuery, setSearchQuery] = useState(
    () => profile.skills.split(',').slice(0, 2).join(' ').trim() || 'software engineer intern'
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingExt, setDownloadingExt] = useState(false);

  // Optional Tailor Note / Short Answer drawer
  const [drawerRow, setDrawerRow] = useState<NeedsActionRow | null>(null);
  const [questionInput, setQuestionInput] = useState('');
  const [draftOutput, setDraftOutput] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftMeta, setDraftMeta] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);

  const toggleTrack = (track: TrackType) => {
    setSelectedTracks((prev) => {
      const next = new Set(prev);
      if (next.has(track)) next.delete(track);
      else next.add(track);
      return next;
    });
  };

  const filteredRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return rows.filter((r) => {
      if (!selectedTracks.has(r.track)) return false;
      if (!q) return true;
      return `${r.source} ${r.company} ${r.role} ${r.reason || ''} ${r.summary || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [rows, selectedTracks, filterText]);

  const trackCounts = useMemo(() => {
    const map: Record<TrackType, number> = { 'AI/ML': 0, SDE: 0, Research: 0, Other: 0 };
    for (const r of rows) map[r.track] = (map[r.track] || 0) + 1;
    return map;
  }, [rows]);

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
    <div className="space-y-3">
      <KpiStrip
        totalApplied={totalApplied}
        activeInterviewsAssessments={activeInterviewsAssessments}
        needsActionCount={rows.length}
      />

      {/* Compact Discovery & Launch Bar */}
      <div className="bg-[#161619] border border-white/[0.07] rounded-lg px-3.5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#5C5C63] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Role / keywords (e.g. AI intern, SDE, research)"
              className="w-full h-8 pl-8 pr-2.5 text-[12px] bg-[#0E0E10] border border-white/[0.09] rounded-md text-[#F4F4F5] placeholder-[#5C5C63] transition-all duration-150 focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10"
            />
          </div>

          <button
            type="button"
            disabled={isSearchingFree}
            onClick={() => void onRunFreeSearch(searchQuery)}
            title="Queries Greenhouse, Lever, RemoteOK, and Arbeitnow public JSON APIs — 0 tokens"
            className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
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
            title="Explicitly runs 1 Gemini Google Search call"
            className="h-8 inline-flex items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#E4E4E7] bg-transparent border border-white/[0.10] rounded-md hover:bg-white/[0.05] hover:border-white/[0.18] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            {isSearchingGemini ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#C4A874]" />
            )}
            Web Search (1 call)
          </button>

          <button
            type="button"
            disabled={downloadingExt}
            onClick={() => void handleDownloadExtension()}
            className="ml-auto h-8 inline-flex items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#A1A1AA] bg-transparent border border-white/[0.10] rounded-md hover:text-[#F4F4F5] hover:border-white/[0.18] hover:bg-white/[0.04] active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Extension (.zip)
          </button>
        </div>

        {/* Direct Launch Links */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#5C5C63]">
          <span className="uppercase tracking-[0.06em] text-[10px]">Launch</span>
          {platforms.map((p) => {
            const href = buildSearchLink(p.urlTemplate, p.domain, searchQuery);
            return href ? (
              <a
                key={p.id}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#8E8E93] hover:text-[#F4F4F5] transition-colors whitespace-nowrap"
              >
                {p.name}
                <ExternalLink className="w-2.5 h-2.5 opacity-60" />
              </a>
            ) : null;
          })}
          <span className="ml-auto font-mono text-[10.5px] hidden xl:inline text-[#5C5C63]">
            GH: {feedConfig.greenhouseBoards || '—'} · LV: {feedConfig.leverBoards || '—'}
          </span>
        </div>
      </div>

      {searchStatus && (
        <div className="px-3.5 py-2 bg-[#161619] border border-white/[0.07] rounded-lg text-[11.5px] font-mono text-[#8E8E93]">
          {searchStatus}
        </div>
      )}

      {/* Track Filters & Table Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#161619] border border-white/[0.07] rounded-lg px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-[10.5px] uppercase tracking-[0.06em] text-[#5C5C63] mr-1">Tracks</span>
          {TRACK_TYPES.map((track) => {
            const checked = selectedTracks.has(track);
            const badge = TRACK_BADGE_STYLES[track];
            return (
              <label
                key={track}
                className={`h-6 inline-flex items-center gap-1.5 px-2.5 rounded-full border text-[11px] font-medium cursor-pointer select-none transition-all duration-150 active:scale-[0.97] ${
                  checked
                    ? `${badge.wrap} ${badge.text}`
                    : 'bg-transparent border-white/[0.06] text-[#5C5C63] hover:text-[#8E8E93]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleTrack(track)}
                  className="sr-only"
                />
                <span
                  className={`w-1.5 h-1.5 rounded-full ${checked ? badge.dot : 'bg-[#3F3F46]'}`}
                  aria-hidden="true"
                />
                <span>{track}</span>
                <span className="font-mono text-[10.5px] opacity-70 tabular-nums">
                  {trackCounts[track]}
                </span>
              </label>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#5C5C63] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter queue..."
            className="h-8 pl-8 pr-2.5 w-44 text-[12px] bg-[#0E0E10] border border-white/[0.09] rounded-md text-[#F4F4F5] placeholder-[#5C5C63] transition-all duration-150 focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10"
          />
        </div>
      </div>

      {/* Editorial Table */}
      <div className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-286px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#161619]/92 backdrop-blur-md">
              <tr className="border-b border-white/[0.07] text-[10.5px] uppercase tracking-[0.06em] text-[#8E8E93]">
                <th className="py-2.5 px-4 font-medium w-28">Source</th>
                <th className="py-2.5 px-4 font-medium">Company / Institute</th>
                <th className="py-2.5 px-4 font-medium">Role / Project</th>
                <th className="py-2.5 px-4 font-medium w-28">Track</th>
                <th className="py-2.5 px-4 font-medium w-32">Deadline / Posted</th>
                <th className="py-2.5 px-4 font-medium text-right w-[345px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 px-4 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-white/[0.03] border border-white/[0.07] flex items-center justify-center text-[#5C5C63]">
                        <Layers className="w-4 h-4 stroke-[1.5]" />
                      </div>
                      <p className="text-[12.5px] text-[#8E8E93]">
                        Queue is empty. Sync your jobs.json feed or search public boards.
                      </p>
                      <button
                        type="button"
                        disabled={isSearchingFree}
                        onClick={() => void onRunFreeSearch(searchQuery)}
                        className="mt-0.5 h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Search Free APIs
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const href = sanitizeExternalUrl(row.url);
                  const isCopied = copiedId === row.id;
                  const badge = TRACK_BADGE_STYLES[row.track];
                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-white/[0.03] transition-colors duration-100"
                    >
                      <td className="py-2.5 px-4 text-[#8E8E93] whitespace-nowrap">{row.source}</td>
                      <td className="py-2.5 px-4 font-medium text-[#F4F4F5] max-w-[210px] truncate">
                        {row.company}
                      </td>
                      <td
                        className="py-2.5 px-4 text-[#D4D4D8] max-w-[320px] truncate"
                        title={row.reason || row.summary}
                      >
                        {row.role}
                        {row.reason && (
                          <span className="ml-2 text-[10.5px] font-mono text-[#5C5C63]">
                            ({row.reason})
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${badge.wrap} ${badge.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                          {row.track}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[11.5px] text-[#8E8E93] whitespace-nowrap">
                        {row.deadlineOrPosted || '—'}
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {href && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-7 inline-flex items-center gap-1 px-2 text-[11px] font-medium text-[#A1A1AA] border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:border-white/[0.16] hover:bg-white/[0.04] active:scale-[0.98] transition-all"
                            >
                              Open
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyPacket(row)}
                            className={`h-7 inline-flex items-center gap-1 px-2 text-[11px] font-medium border rounded-md active:scale-[0.98] transition-all cursor-pointer ${
                              isCopied
                                ? 'text-[#A6CFC0] border-[#6B9E8A]/35 bg-[#6B9E8A]/14'
                                : 'text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5] hover:border-white/[0.16] hover:bg-white/[0.04]'
                            }`}
                          >
                            {isCopied ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                            {isCopied ? 'Copied' : 'Packet'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openTailorDrawer(row)}
                            title="Optional short answer drawer (Key Pool)"
                            className={`h-7 inline-flex items-center gap-1 px-2 text-[11px] font-medium border rounded-md active:scale-[0.98] transition-all cursor-pointer ${
                              row.tailoredNote
                                ? 'text-[#A6CFC0] border-[#6B9E8A]/30 bg-[#6B9E8A]/12'
                                : 'text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5] hover:border-white/[0.16] hover:bg-white/[0.04]'
                            }`}
                          >
                            <PenLine className="w-2.5 h-2.5" />
                            Note
                          </button>
                          <button
                            type="button"
                            onClick={() => onMarkApplied(row)}
                            className="h-7 inline-flex items-center gap-1 px-2.5 text-[11px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            Applied
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row.id)}
                            aria-label={`Dismiss ${row.company} ${row.role}`}
                            className="p-1 text-[#5C5C63] hover:text-[#D4A6AC] transition-colors cursor-pointer"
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
        <div className="px-4 py-2 border-t border-white/[0.07] bg-[#0E0E10]/50 text-[11px] font-mono text-[#5C5C63] flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>
            {filteredRows.length} of {rows.length} queued
          </span>
          <span>Packet → Open → Extension autofill → Submit → Applied</span>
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
              className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
              onClick={() => setDrawerRow(null)}
            />
            <motion.div
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 24, opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE }}
              className="relative w-full max-w-md bg-[#161619] border-l border-white/[0.08] h-full p-5 flex flex-col gap-4 z-10 overflow-y-auto shadow-[0_0_50px_rgba(0,0,0,0.72)]"
            >
              <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] pb-3.5">
                <div className="min-w-0">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#8E8E93]">
                    Tailor Note / Short Answer
                  </div>
                  <div className="text-[14px] font-semibold text-[#F4F4F5] mt-1 truncate">
                    {drawerRow.role}
                  </div>
                  <div className="text-[12px] text-[#8E8E93] truncate">{drawerRow.company}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerRow(null)}
                  aria-label="Close drawer"
                  className="p-1 text-[#5C5C63] hover:text-[#F4F4F5] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-lg border border-white/[0.08] bg-[#0E0E10]/70">
                <label className="block text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#8E8E93] mb-1.5">
                  Custom form question or prompt
                </label>
                <textarea
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  rows={3}
                  className="w-full px-2.5 py-2 text-[12.5px] bg-[#0E0E10] border border-white/[0.08] rounded-md text-[#F4F4F5] transition-all focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10"
                />
              </div>

              <button
                type="button"
                disabled={drafting || !questionInput.trim()}
                onClick={() => void handleGenerateDraft()}
                className="h-9 inline-flex items-center justify-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
              >
                {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {drafting ? 'Generating...' : 'Generate via Key Pool (Gemini → Groq → OpenRouter)'}
              </button>

              {draftMeta && (
                <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-full bg-[#6B9E8A]/14 border border-[#6B9E8A]/25 text-[11px] font-mono text-[#A6CFC0]">
                  {draftMeta}
                </div>
              )}
              {draftError && (
                <div className="px-2.5 py-1.5 rounded-md bg-[#A86B72]/14 border border-[#A86B72]/25 text-[11.5px] font-mono text-[#D4A6AC]">
                  {draftError}
                </div>
              )}

              <div className="flex-1 flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#8E8E93]">
                    Draft answer (included in packet)
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCopyDraft()}
                    className="inline-flex items-center gap-1 text-[11px] text-[#D4D4D8] hover:text-white transition-colors cursor-pointer"
                  >
                    {copiedDraft ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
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
                  className="w-full px-2.5 py-2 text-[12.5px] leading-relaxed bg-[#0E0E10] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#5C5C63] transition-all focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10"
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
