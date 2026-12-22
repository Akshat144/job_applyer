import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronDown,
  Download,
  FileText,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  DEFAULT_EXCLUDE_KEYWORDS,
  FeedConfig,
  KeywordRules,
  PlatformLink,
  StudentProfile,
  formatLocalDateTime,
  sanitizeExternalUrl,
} from '../types';
import { extractResumeKeywords, parseResumeFileLocally } from '../lib/resumeParser';

interface ProfileFeedTabProps {
  profile: StudentProfile;
  platforms: PlatformLink[];
  feedConfig: FeedConfig;
  keywordRules: KeywordRules;
  onSaveProfile: (next: StudentProfile) => void;
  onSaveKeywordRules: (next: KeywordRules) => void;
  onAddPlatformUrl: (rawUrl: string) => { ok: boolean; error?: string };
  onDeletePlatform: (id: string) => void;
  onSaveFeedConfig: (next: FeedConfig) => void;
  onNotify?: (message: string, tone?: 'success' | 'warning' | 'error' | 'neutral') => void;
}

type SubTabKey = 'profile' | 'feed' | 'platforms';

const EASE = [0.22, 1, 0.36, 1] as const;

const INPUT_CLASS =
  'w-full h-9 px-3 text-[12.5px] font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15';

interface KeywordChipEditorProps {
  title: string;
  subtitle: string;
  placeholder: string;
  keywords: string[];
  tone: 'include' | 'exclude';
  onChange: (next: string[]) => void;
  onReset?: () => void;
}

function KeywordChipEditor({
  title,
  subtitle,
  placeholder,
  keywords,
  tone,
  onChange,
  onReset,
}: KeywordChipEditorProps) {
  const [draft, setDraft] = useState('');

  const addDraft = (raw: string) => {
    const incoming = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!incoming.length) return;
    const seen = new Set(keywords.map((k) => k.toLowerCase()));
    const merged = [...keywords];
    for (const term of incoming) {
      if (!seen.has(term.toLowerCase())) {
        seen.add(term.toLowerCase());
        merged.push(term);
      }
    }
    onChange(merged);
    setDraft('');
  };

  const removeKeyword = (target: string) => {
    onChange(keywords.filter((k) => k !== target));
  };

  const chipStyle =
    tone === 'exclude'
      ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]'
      : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]';

  const btnStyle =
    tone === 'exclude'
      ? 'text-[#BE123C] bg-[#FFF1F2] border-[#FECDD3] hover:bg-[#FFE4E6]'
      : 'text-[#047857] bg-[#ECFDF5] border-[#A7F3D0] hover:bg-[#D1FAE5]';

  return (
    <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-bold text-[#0F172A]">{title}</h3>
            <span className="font-mono text-[11px] font-semibold text-[#64748B] tabular-nums">
              {keywords.length}
            </span>
          </div>
          <p className="text-[11.5px] text-[#64748B]">{subtitle}</p>
        </div>
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            className="h-7 inline-flex items-center gap-1 px-2.5 text-[11.5px] font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            Reset defaults
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              addDraft(draft);
            }
          }}
          placeholder={placeholder}
          className={`${INPUT_CLASS} flex-1 min-w-0 font-sans text-[12.5px] bg-white`}
        />
        <button
          type="button"
          onClick={() => addDraft(draft)}
          className={`h-9 inline-flex items-center gap-1 px-3.5 text-[12.5px] font-semibold border rounded-lg active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap ${btnStyle}`}
        >
          <Plus className="w-3.5 h-3.5" />
          Add
        </button>
      </div>

      {keywords.length === 0 ? (
        <div className="text-[11.5px] text-[#64748B] py-1">
          {tone === 'include'
            ? 'No include keywords set yet. Searches return all relevant tech opportunities.'
            : 'No exclude keywords active.'}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {keywords.map((kw) => (
            <span
              key={kw}
              className={`inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full border text-[11.5px] font-semibold ${chipStyle}`}
            >
              <span>{kw}</span>
              <button
                type="button"
                onClick={() => removeKeyword(kw)}
                aria-label={`Remove keyword ${kw}`}
                className="p-0.5 rounded-full hover:bg-black/5 transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface AccordionSectionProps {
  title: string;
  subtitle: string;
  countLabel?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function AccordionSection({
  title,
  subtitle,
  countLabel,
  open,
  onToggle,
  children,
}: AccordionSectionProps) {
  return (
    <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] transition-colors cursor-pointer"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-[13.5px] font-bold text-[#0F172A]">{title}</h3>
            {countLabel && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[10.5px] font-semibold text-[#1D4ED8] tabular-nums">
                {countLabel}
              </span>
            )}
          </div>
          <p className="text-[11.5px] text-[#64748B] truncate">{subtitle}</p>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#64748B] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#2563EB]' : ''
          }`}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: EASE }}
            className="overflow-hidden border-t border-[#E2E8F0]"
          >
            <div className="p-5 space-y-3 bg-[#F8FAFC]/40">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export function ProfileFeedTab({
  profile,
  platforms,
  feedConfig,
  keywordRules,
  onSaveProfile,
  onSaveKeywordRules,
  onAddPlatformUrl,
  onDeletePlatform,
  onSaveFeedConfig,
  onNotify,
}: ProfileFeedTabProps) {
  const resumeInputRef = useRef<HTMLInputElement>(null);

  const [subTab, setSubTab] = useState<SubTabKey>('profile');
  const [showResumeText, setShowResumeText] = useState(false);
  const [showCustomPlatforms, setShowCustomPlatforms] = useState(true);
  const [showAtsSlugs, setShowAtsSlugs] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [draggingResume, setDraggingResume] = useState(false);
  const [parseNotice, setParseNotice] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const [platformInput, setPlatformInput] = useState('');
  const [platformError, setPlatformError] = useState<string | null>(null);
  const [resumeMatchNotice, setResumeMatchNotice] = useState<string | null>(null);

  const syncResumeKeywords = (
    targetProfile: StudentProfile,
    enableFlag: boolean,
    notifyUser = true
  ) => {
    const extracted = extractResumeKeywords({
      skills: targetProfile.skills,
      resumeText: targetProfile.resumeText,
      branch: targetProfile.branch,
    });
    const seen = new Set(keywordRules.include.map((k) => k.toLowerCase()));
    const trackedSeen = new Set((keywordRules.resumeSyncedKeywords || []).map((k) => k.toLowerCase()));
    const tracked = [...(keywordRules.resumeSyncedKeywords || [])];
    const merged = [...keywordRules.include];
    let added = 0;
    for (const kw of extracted) {
      const lower = kw.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        merged.push(kw);
        added++;
        if (!trackedSeen.has(lower)) {
          trackedSeen.add(lower);
          tracked.push(kw);
        }
      }
    }
    onSaveKeywordRules({
      ...keywordRules,
      include: merged,
      matchResumeKeywords: enableFlag,
      resumeSyncedKeywords: tracked,
    });
    if (extracted.length === 0) {
      const msg = 'Upload a resume or add skills first — keywords will auto-sync as soon as you do.';
      setResumeMatchNotice(msg);
      if (notifyUser) onNotify?.(msg, 'warning');
      return 0;
    }
    const msg =
      added > 0
        ? `Added ${added} keyword${added === 1 ? '' : 's'} from your resume to Include Keywords (${extracted.length} detected).`
        : `All ${extracted.length} resume keywords are already in Include Keywords.`;
    setResumeMatchNotice(msg);
    if (notifyUser) onNotify?.(msg, 'success');
    return added;
  };

  const handleToggleMatchResume = () => {
    const nextOn = !keywordRules.matchResumeKeywords;
    if (nextOn) {
      syncResumeKeywords(profile, true, true);
    } else {
      const trackedList = keywordRules.resumeSyncedKeywords || [];
      const fallbackExtracted =
        trackedList.length > 0
          ? trackedList
          : extractResumeKeywords({
              skills: profile.skills,
              resumeText: profile.resumeText,
              branch: profile.branch,
            });
      const removeSet = new Set(fallbackExtracted.map((k) => k.toLowerCase()));
      const nextInclude = keywordRules.include.filter(
        (k) => !removeSet.has(k.toLowerCase())
      );
      const removedCount = keywordRules.include.length - nextInclude.length;
      onSaveKeywordRules({
        ...keywordRules,
        include: nextInclude,
        matchResumeKeywords: false,
        resumeSyncedKeywords: [],
      });
      const msg =
        removedCount > 0
          ? `Turned off — removed ${removedCount} resume keyword${removedCount === 1 ? '' : 's'} from Include Keywords.`
          : 'Turned off — no resume keywords to remove.';
      setResumeMatchNotice(msg);
      onNotify?.(msg, 'neutral');
    }
  };

  const updateField = <K extends keyof StudentProfile>(key: K, val: StudentProfile[K]) => {
    onSaveProfile({ ...profile, [key]: val });
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1200);
  };

  const processResumeFile = async (file: File) => {
    setParsing(true);
    setParseError(null);
    setParseNotice(null);
    try {
      const { text, extracted } = await parseResumeFileLocally(file);
      const next: StudentProfile = {
        ...profile,
        fullName: extracted.fullName || profile.fullName,
        email: extracted.email || profile.email,
        phone: extracted.phone || profile.phone,
        college: extracted.college || profile.college,
        branch: extracted.branch || profile.branch,
        graduationYear: extracted.graduationYear || profile.graduationYear,
        cgpa: extracted.cgpa || profile.cgpa,
        skills: extracted.skills || profile.skills,
        githubUrl: extracted.githubUrl || profile.githubUrl,
        linkedinUrl: extracted.linkedinUrl || profile.linkedinUrl,
        portfolioUrl: extracted.portfolioUrl || profile.portfolioUrl,
        resumeFileName: file.name,
        resumeText: text,
        updatedAt: new Date().toISOString(),
      };
      onSaveProfile(next);
      const filledCount = Object.keys(extracted).length;
      let extra = '';
      if (keywordRules.matchResumeKeywords) {
        const addedKw = syncResumeKeywords(next, true, false);
        extra = addedKw > 0 ? ` · +${addedKw} synced to Keywords` : ' · Keywords up to date';
      }
      const msg = `Parsed ${file.name} · auto-filled ${filledCount} field(s)${extra}.`;
      setParseNotice(msg);
      onNotify?.(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse resume file.';
      setParseError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setParsing(false);
    }
  };

  const handleResumeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processResumeFile(file);
  };

  const handleResumeDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingResume(false);
    const file = e.dataTransfer.files?.[0];
    if (file) await processResumeFile(file);
  };

  const handleAddPlatform = (e: React.FormEvent) => {
    e.preventDefault();
    setPlatformError(null);
    const result = onAddPlatformUrl(platformInput);
    if (!result.ok) {
      setPlatformError(result.error || 'Invalid URL.');
      return;
    }
    setPlatformInput('');
    onNotify?.('Custom platform board added.', 'success');
  };

  const handleExportKeywordsJson = () => {
    const blob = new Blob([JSON.stringify(keywordRules, null, 2) + '\n'], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'keywords.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify?.('Exported keyword rules as keywords.json.', 'success');
  };

  const subTabs: Array<{ key: SubTabKey; label: string; icon: React.ReactNode; meta?: string }> = [
    {
      key: 'profile',
      label: 'Profile & Resume',
      icon: <User className="w-3.5 h-3.5" />,
      meta: profile.resumeFileName ? 'Ready' : undefined,
    },
    {
      key: 'feed',
      label: 'Keywords',
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
      meta: `${keywordRules.exclude.length} excl`,
    },
    {
      key: 'platforms',
      label: 'Platforms & Boards',
      icon: <Globe className="w-3.5 h-3.5" />,
      meta: `${platforms.length}`,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Clean Sub-View Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div
          role="tablist"
          aria-label="Profile and Feed sections"
          className="flex items-center gap-1 bg-white border border-[#E2E8F0] rounded-xl p-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-x-auto no-scrollbar w-full sm:w-auto"
        >
          {subTabs.map((t) => {
            const active = subTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(t.key)}
                className={`relative h-9 sm:h-8 px-3 sm:px-3.5 text-[12px] sm:text-[12.5px] font-semibold rounded-lg transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 active:scale-[0.98] ${
                  active ? 'text-[#1D4ED8]' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="profile-subtab-pill"
                    transition={{ duration: 0.18, ease: EASE }}
                    className="absolute inset-0 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  {t.icon}
                  <span>{t.label}</span>
                  {t.meta && (
                    <span
                      className={`font-mono text-[10.5px] tabular-nums hidden sm:inline ${
                        active ? 'text-[#2563EB]' : 'text-[#94A3B8]'
                      }`}
                    >
                      {t.meta}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {savedFlash && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11.5px] font-semibold text-[#047857]">
            <Check className="w-3.5 h-3.5" /> Saved locally
          </span>
        )}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={subTab}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -3 }}
          transition={{ duration: 0.15, ease: EASE }}
          className="space-y-4"
        >
          {/* SUB-TAB 1: PROFILE & RESUME */}
          {subTab === 'profile' && (
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-3.5 sm:p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                <div>
                  <h2 className="text-[14px] font-bold text-[#0F172A]">
                    Student Profile &amp; Local Resume Parser
                  </h2>
                </div>
                {profile.updatedAt && (
                  <span className="text-[11.5px] font-mono text-[#64748B] tabular-nums">
                    Updated {formatLocalDateTime(profile.updatedAt)}
                  </span>
                )}
              </div>

              {/* Resume Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDraggingResume(true);
                }}
                onDragLeave={() => setDraggingResume(false)}
                onDrop={handleResumeDrop}
                onClick={() => resumeInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    resumeInputRef.current?.click();
                  }
                }}
                className={`group rounded-xl border-2 border-dashed p-4 sm:px-5 sm:py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 cursor-pointer active:scale-[0.995] transition-all duration-150 focus:outline-none focus:ring-3 focus:ring-[#2563EB]/20 ${
                  draggingResume
                    ? 'border-[#2563EB] bg-[#EFF6FF]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#2563EB] hover:bg-[#EFF6FF]/45'
                }`}
              >
                <input
                  ref={resumeInputRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={handleResumeFile}
                  className="hidden"
                />
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB] shrink-0">
                    {parsing ? (
                      <Loader2 className="w-4.5 h-4.5 animate-spin" />
                    ) : (
                      <Upload className="w-4.5 h-4.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-bold text-[#0F172A] truncate">
                      {parsing
                        ? 'Parsing resume locally...'
                        : profile.resumeFileName
                          ? `Loaded: ${profile.resumeFileName}`
                          : 'Drop PDF, DOCX, or TXT resume here'}
                    </div>
                    <div className="text-[12px] text-[#64748B]">
                      Tap to browse · auto-extracts contact, college, CGPA, skills, and links
                    </div>
                  </div>
                </div>
                <span className="h-9 sm:h-8 w-full sm:w-auto inline-flex items-center justify-center px-3.5 text-[12.5px] sm:text-[12px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_2px_rgba(37,99,235,0.28)] group-hover:bg-[#1D4ED8] transition-all whitespace-nowrap shrink-0">
                  Browse file
                </span>
              </div>

              {parseNotice && (
                <div className="px-3.5 py-2 bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg text-[12px] font-medium text-[#047857]">
                  {parseNotice}
                </div>
              )}
              {parseError && (
                <div className="px-3.5 py-2 bg-[#FFF1F2] border border-[#FECDD3] rounded-lg text-[12px] font-medium text-[#BE123C]">
                  {parseError}
                </div>
              )}

              {/* Match feed to resume toggle */}
              <div
                className={`rounded-xl border p-3.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors ${
                  keywordRules.matchResumeKeywords
                    ? 'bg-[#EFF6FF]/65 border-[#BFDBFE]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0]'
                }`}
              >
                <div className="flex items-start justify-between gap-3 min-w-0 flex-1">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${
                        keywordRules.matchResumeKeywords
                          ? 'bg-[#2563EB] border-[#2563EB] text-white'
                          : 'bg-white border-[#CBD5E1] text-[#64748B]'
                      }`}
                    >
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#0F172A]">
                        Match feed to resume
                      </div>
                      <p className="text-[11.5px] text-[#64748B]">
                        Automatically extract skills and keywords from your resume into Include Keywords.
                      </p>
                      {resumeMatchNotice && (
                        <p className="text-[11.5px] font-medium text-[#1D4ED8] mt-1">
                          {resumeMatchNotice}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(keywordRules.matchResumeKeywords)}
                    aria-label="Match feed to resume"
                    onClick={handleToggleMatchResume}
                    className={`sm:hidden relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus:outline-none focus:ring-3 focus:ring-[#2563EB]/20 mt-0.5 ${
                      keywordRules.matchResumeKeywords ? 'bg-[#2563EB]' : 'bg-[#CBD5E1]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-150 ${
                        keywordRules.matchResumeKeywords ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
                  {keywordRules.matchResumeKeywords && (
                    <>
                      <button
                        type="button"
                        onClick={() => syncResumeKeywords(profile, true, true)}
                        className="h-9 sm:h-8 flex-1 sm:flex-none inline-flex items-center justify-center gap-1 px-2.5 text-[11.5px] font-semibold text-[#1D4ED8] bg-white border border-[#BFDBFE] rounded-lg hover:bg-[#EFF6FF] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                        title="Re-scan your resume text and skills field for any new keywords"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Re-scan
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubTab('feed')}
                        className="h-9 sm:h-8 flex-1 sm:flex-none px-2.5 text-[11.5px] font-semibold text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F1F5F9] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                      >
                        View Keywords ({keywordRules.include.length})
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(keywordRules.matchResumeKeywords)}
                    aria-label="Match feed to resume"
                    onClick={handleToggleMatchResume}
                    className={`hidden sm:inline-flex relative h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus:outline-none focus:ring-3 focus:ring-[#2563EB]/20 ${
                      keywordRules.matchResumeKeywords ? 'bg-[#2563EB]' : 'bg-[#CBD5E1]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-150 ${
                        keywordRules.matchResumeKeywords ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {[
                  { key: 'fullName', label: 'Full Name', placeholder: 'Your name' },
                  { key: 'email', label: 'Email', placeholder: 'you@college.edu' },
                  { key: 'phone', label: 'Phone', placeholder: '+91 98xxxxxxxx' },
                  { key: 'location', label: 'Location', placeholder: 'City, Country' },
                  { key: 'college', label: 'College / Institute', placeholder: 'IIT / NIT / University' },
                  { key: 'branch', label: 'Branch / Major', placeholder: 'Computer Science & Engineering' },
                  { key: 'graduationYear', label: 'Graduation Year', placeholder: '2027' },
                  { key: 'cgpa', label: 'CGPA / GPA', placeholder: '8.9 / 10' },
                  { key: 'workAuthorization', label: 'Work Auth', placeholder: 'Authorized in India / Remote' },
                  { key: 'githubUrl', label: 'GitHub URL', placeholder: 'https://github.com/...' },
                  { key: 'linkedinUrl', label: 'LinkedIn URL', placeholder: 'https://linkedin.com/in/...' },
                  { key: 'portfolioUrl', label: 'Portfolio URL', placeholder: 'https://...' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[11.5px] font-semibold text-[#475569] mb-1">
                      {f.label}
                    </label>
                    <input
                      type="text"
                      value={String(profile[f.key as keyof StudentProfile] || '')}
                      onChange={(e) =>
                        updateField(f.key as keyof StudentProfile, e.target.value)
                      }
                      placeholder={f.placeholder}
                      className={INPUT_CLASS}
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-[11.5px] font-semibold text-[#475569] mb-1">
                  Skills (comma-separated)
                </label>
                <input
                  type="text"
                  value={profile.skills}
                  onChange={(e) => updateField('skills', e.target.value)}
                  placeholder="Python, C++, PyTorch, React, FastAPI, SQL"
                  className={INPUT_CLASS}
                />
              </div>

              {/* Collapsed-by-default Extracted Resume Text */}
              <div className="border border-[#E2E8F0] rounded-xl bg-[#F8FAFC] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowResumeText((v) => !v)}
                  aria-expanded={showResumeText}
                  className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#334155]">
                    <FileText className="w-4 h-4 text-[#2563EB]" />
                    <span>
                      {showResumeText ? 'Hide' : 'View'} parsed resume text (
                      <span className="font-mono tabular-nums">
                        {profile.resumeText.length.toLocaleString()}
                      </span>{' '}
                      chars)
                    </span>
                    {profile.resumeFileName && (
                      <span className="text-[11.5px] font-mono font-normal text-[#64748B] truncate hidden sm:inline">
                        · {profile.resumeFileName}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#64748B] shrink-0 transition-transform duration-150 ${
                      showResumeText ? 'rotate-180 text-[#2563EB]' : ''
                    }`}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {showResumeText && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: EASE }}
                      className="overflow-hidden border-t border-[#E2E8F0]"
                    >
                      <div className="p-3.5 bg-white">
                        <textarea
                          value={profile.resumeText}
                          onChange={(e) => updateField('resumeText', e.target.value)}
                          rows={9}
                          placeholder="Upload a PDF/DOCX/TXT above or paste plain text..."
                          className="w-full px-3 py-2.5 text-[12px] font-mono leading-relaxed bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15"
                        />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </section>
          )}

          {/* SUB-TAB 2: KEYWORDS */}
          {subTab === 'feed' && (
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-3.5 sm:p-5 space-y-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                <div>
                  <h2 className="text-[14px] font-bold text-[#0F172A]">
                    Keyword Rules
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Applied automatically to live scans and the Needs Action queue.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportKeywordsJson}
                  className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  title="Download keyword rules as JSON"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Keywords
                </button>
              </div>

              <KeywordChipEditor
                title="Include keywords"
                subtitle="Prioritized during scans and used for quick filtering in Needs Action (press Enter or comma)"
                placeholder="AI/ML, machine learning, generative AI, Python, React, SDE..."
                keywords={keywordRules.include}
                tone="include"
                onChange={(next) => onSaveKeywordRules({ ...keywordRules, include: next })}
              />

              <KeywordChipEditor
                title="Exclude keywords"
                subtitle="Case-insensitive filter enforced on backend API searches and Needs Action titles/descriptions"
                placeholder="Add term to exclude (e.g. sales, unpaid, 4+ years)..."
                keywords={keywordRules.exclude}
                tone="exclude"
                onChange={(next) => onSaveKeywordRules({ ...keywordRules, exclude: next })}
                onReset={() => {
                  onSaveKeywordRules({
                    ...keywordRules,
                    exclude: [...DEFAULT_EXCLUDE_KEYWORDS],
                  });
                  onNotify?.('Exclude keywords reset to defaults.', 'neutral');
                }}
              />
            </section>
          )}

          {/* SUB-TAB 3: PLATFORMS & BOARDS */}
          {subTab === 'platforms' && (
            <div className="space-y-4">
              <AccordionSection
                title="Custom Platform Links"
                subtitle="Saved job boards and quick-open links (Internshala, Unstop, YC, gov portals, etc.)"
                countLabel={`${platforms.length}`}
                open={showCustomPlatforms}
                onToggle={() => setShowCustomPlatforms((v) => !v)}
              >
                <form onSubmit={handleAddPlatform} className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    type="text"
                    value={platformInput}
                    onChange={(e) => {
                      setPlatformInput(e.target.value);
                      setPlatformError(null);
                    }}
                    placeholder="https://internshala.com/internships/..."
                    className={`${INPUT_CLASS} flex-1 min-w-0 text-[12px] bg-white`}
                  />
                  <button
                    type="submit"
                    className="h-10 sm:h-9 w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3.5 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_2px_rgba(37,99,235,0.28)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </form>
                {platformError && (
                  <div className="text-[12px] font-medium text-[#BE123C]">{platformError}</div>
                )}

                <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl bg-white overflow-hidden">
                  {platforms.map((p) => (
                    <div
                      key={p.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-[#F8FAFC] transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[#0F172A] truncate">{p.name}</div>
                        <div className="text-[11.5px] font-mono text-[#64748B] truncate">{p.domain}</div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {(() => {
                          const openHref =
                            sanitizeExternalUrl((p.urlTemplate || '').replace('{query}', 'intern')) ||
                            sanitizeExternalUrl(p.domain);
                          return openHref ? (
                            <a
                              href={openHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[12px] font-medium text-[#2563EB] hover:text-[#1D4ED8] transition-colors"
                            >
                              Open
                            </a>
                          ) : null;
                        })()}
                        <button
                          type="button"
                          onClick={() => onDeletePlatform(p.id)}
                          aria-label={`Remove ${p.name}`}
                          className="p-1 rounded-md text-[#94A3B8] hover:text-[#E11D48] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </AccordionSection>

              <AccordionSection
                title="Free Public API Board Slugs (Greenhouse / Lever)"
                subtitle="Public JSON boards synced for engineering internships and jobs"
                countLabel="ATS"
                open={showAtsSlugs}
                onToggle={() => setShowAtsSlugs((v) => !v)}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                      Greenhouse board slugs
                    </label>
                    <input
                      type="text"
                      value={feedConfig.greenhouseBoards}
                      onChange={(e) =>
                        onSaveFeedConfig({ ...feedConfig, greenhouseBoards: e.target.value })
                      }
                      placeholder="stripe,figma,databricks,vercel,anthropic"
                      className={`${INPUT_CLASS} text-[12px] bg-white`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                      Lever board slugs
                    </label>
                    <input
                      type="text"
                      value={feedConfig.leverBoards}
                      onChange={(e) =>
                        onSaveFeedConfig({ ...feedConfig, leverBoards: e.target.value })
                      }
                      placeholder="scaleai,palantir,spotify"
                      className={`${INPUT_CLASS} text-[12px] bg-white`}
                    />
                  </div>
                </div>
              </AccordionSection>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
