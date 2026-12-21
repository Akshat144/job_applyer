import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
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
  activeKeysCount: number;
  totalKeysCount: number;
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

export function NeedsActionTab({
  rows,
  totalApplied,
  activeInterviewsAssessments,
  activeKeysCount,
  totalKeysCount,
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
        activeKeysCount={activeKeysCount}
        totalKeysCount={totalKeysCount}
      />

      {/* Compact Discovery & Direct Platform Launch Bar */}
      <div className="bg-[#121215] border border-white/[0.07] rounded-lg px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Role / keywords (e.g. AI intern, SDE, research)"
              className="w-full pl-8 pr-2.5 py-1 text-[12px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <button
            type="button"
            disabled={isSearchingFree}
            onClick={() => void onRunFreeSearch(searchQuery)}
            title="Queries Greenhouse, Lever, RemoteOK, and Arbeitnow public JSON APIs — 0 Gemini tokens"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isSearchingFree ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            Search Free APIs (0 tokens)
          </button>

          <button
            type="button"
            disabled={isSearchingGemini}
            onClick={() => void onRunGeminiSearch(searchQuery)}
            title="Explicitly runs 1 Gemini Google Search call"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#F4F4F5] bg-transparent border border-white/[0.10] rounded-md hover:bg-[#1A1A1F] hover:border-white/[0.18] disabled:opacity-60 transition-all cursor-pointer whitespace-nowrap"
          >
            {isSearchingGemini ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            )}
            Web Search (1 call)
          </button>

          <button
            type="button"
            disabled={downloadingExt}
            onClick={() => void handleDownloadExtension()}
            className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#A1A1AA] bg-transparent border border-white/[0.10] rounded-md hover:text-[#F4F4F5] hover:border-emerald-500/40 hover:bg-emerald-500/5 transition-all cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Extension (.zip)
          </button>
        </div>

        {/* Direct Launch Links (0 API cost) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#52525B]">
          <span className="uppercase tracking-[0.06em] text-[10px]">Launch</span>
          {platforms.map((p) => {
            const href = buildSearchLink(p.urlTemplate, p.domain, searchQuery);
            return href ? (
              <a
                key={p.id}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#A1A1AA] hover:text-emerald-400 transition-colors whitespace-nowrap"
              >
                {p.name}
                <ExternalLink className="w-2.5 h-2.5 opacity-70" />
              </a>
            ) : null;
          })}
          <span className="ml-auto font-mono text-[10.5px] hidden xl:inline text-[#52525B]">
            GH: {feedConfig.greenhouseBoards || '—'} · LV: {feedConfig.leverBoards || '—'}
          </span>
        </div>
      </div>

      {searchStatus && (
        <div className="px-3 py-2 bg-[#121215] border border-white/[0.07] rounded-lg text-[11.5px] font-mono text-[#A1A1AA]">
          {searchStatus}
        </div>
      )}

      {/* Track Filters & Table Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#121215] border border-white/[0.07] rounded-lg px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-[11px] uppercase tracking-[0.06em] text-[#52525B]">Tracks</span>
          {TRACK_TYPES.map((track) => {
            const checked = selectedTracks.has(track);
            const badge = TRACK_BADGE_STYLES[track];
            return (
              <label
                key={track}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium cursor-pointer select-none transition-all ${
                  checked
                    ? `${badge.wrap} ${badge.text}`
                    : 'bg-transparent border-white/[0.06] text-[#52525B] hover:text-[#A1A1AA]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleTrack(track)}
                  className="sr-only"
                />
                <span
                  className={`w-1.5 h-1.5 rounded-full ${checked ? badge.dot : 'bg-zinc-700'}`}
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
          <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter table..."
            className="pl-8 pr-2.5 py-1 w-44 text-[12px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
      </div>

      {/* Dense Scannable Table */}
      <div className="bg-[#121215] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-295px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#121215]/90 backdrop-blur-md">
              <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-[0.06em] text-[#A1A1AA]">
                <th className="py-2 px-3 font-medium w-28">Source</th>
                <th className="py-2 px-3 font-medium">Company / Institute</th>
                <th className="py-2 px-3 font-medium">Role / Project</th>
                <th className="py-2 px-3 font-medium w-28">Track</th>
                <th className="py-2 px-3 font-medium w-32">Deadline / Posted</th>
                <th className="py-2 px-3 font-medium text-right w-[340px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center text-[12.5px] text-[#52525B]">
                    Queue is empty. Sync your background jobs.json feed in Profile &amp; Feed, or click Search Free APIs above (0 tokens).
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const href = sanitizeExternalUrl(row.url);
                  const isCopied = copiedId === row.id;
                  const badge = TRACK_BADGE_STYLES[row.track];
                  return (
                    <tr key={row.id} className="hover:bg-[#1A1A1F] transition-colors">
                      <td className="py-2 px-3 text-[#A1A1AA] whitespace-nowrap">{row.source}</td>
                      <td className="py-2 px-3 font-medium text-[#F4F4F5] max-w-[210px] truncate">
                        {row.company}
                      </td>
                      <td
                        className="py-2 px-3 text-zinc-300 max-w-[320px] truncate"
                        title={row.reason || row.summary}
                      >
                        {row.role}
                        {row.reason && (
                          <span className="ml-2 text-[10.5px] font-mono text-[#52525B]">
                            ({row.reason})
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${badge.wrap} ${badge.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} aria-hidden="true" />
                          {row.track}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[11.5px] text-[#A1A1AA] whitespace-nowrap">
                        {row.deadlineOrPosted || '—'}
                      </td>
                      <td className="py-1.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {href && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#A1A1AA] border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:border-white/[0.18] hover:bg-white/[0.04] transition-all"
                            >
                              Open
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyPacket(row)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded-md transition-all cursor-pointer ${
                              isCopied
                                ? 'text-emerald-300 border-emerald-500/35 bg-emerald-500/15'
                                : 'text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5] hover:border-white/[0.18] hover:bg-white/[0.04]'
                            }`}
                          >
                            {isCopied ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                            {isCopied ? 'Copied' : 'Copy Packet'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openTailorDrawer(row)}
                            title="Optional short answer drawer (Key Pool)"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded-md transition-all cursor-pointer ${
                              row.tailoredNote
                                ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/15'
                                : 'text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5] hover:border-white/[0.18] hover:bg-white/[0.04]'
                            }`}
                          >
                            <PenLine className="w-2.5 h-2.5" />
                            Note
                          </button>
                          <button
                            type="button"
                            onClick={() => onMarkApplied(row)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md hover:bg-[#10B981] hover:text-[#0A0A0B] hover:border-[#10B981] transition-all cursor-pointer"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            Mark Applied
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row.id)}
                            aria-label={`Dismiss ${row.company} ${row.role}`}
                            className="p-1 text-[#52525B] hover:text-rose-400 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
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
        <div className="px-3 py-1.5 border-t border-white/[0.07] bg-[#0A0A0B]/70 text-[11px] font-mono text-[#52525B] flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>Showing {filteredRows.length} of {rows.length} queued item(s)</span>
          <span>Copy Packet → Open link → Extension autofill → Submit → Mark Applied</span>
        </div>
      </div>

      {/* Optional On-Demand Tailor Note / Short Answer Drawer */}
      {drawerRow && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
            onClick={() => setDrawerRow(null)}
          />
          <div className="relative w-full max-w-md bg-[#121215] border-l border-white/[0.08] h-full p-5 flex flex-col gap-4 z-10 overflow-y-auto shadow-[0_0_50px_rgba(0,0,0,0.7)]">
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] pb-3.5">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Tailor Note / Short Answer
                </div>
                <div className="text-[14px] font-semibold text-[#F4F4F5] mt-1 truncate">
                  {drawerRow.role}
                </div>
                <div className="text-[12px] text-[#A1A1AA] truncate">{drawerRow.company}</div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerRow(null)}
                aria-label="Close drawer"
                className="p-1 text-[#52525B] hover:text-[#F4F4F5] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg border border-dashed border-white/[0.12] bg-[#0A0A0B]/60">
              <label className="block text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1.5">
                Custom form question or prompt
              </label>
              <textarea
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                rows={3}
                className="w-full px-2.5 py-2 text-[12.5px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            <button
              type="button"
              disabled={drafting || !questionInput.trim()}
              onClick={() => void handleGenerateDraft()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              {drafting ? 'Generating...' : 'Generate via Key Pool (Gemini → Groq → OpenRouter)'}
            </button>

            {draftMeta && (
              <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-[11px] font-mono text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                {draftMeta}
              </div>
            )}
            {draftError && (
              <div className="px-2.5 py-1.5 rounded-md bg-rose-500/15 border border-rose-500/25 text-[11.5px] font-mono text-rose-300">
                {draftError}
              </div>
            )}

            <div className="flex-1 flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
                  Draft answer (included in Copy Packet)
                </label>
                <button
                  type="button"
                  onClick={() => void handleCopyDraft()}
                  className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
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
                className="w-full px-2.5 py-2 text-[12.5px] leading-relaxed bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
