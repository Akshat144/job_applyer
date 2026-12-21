import { useRef, useState } from 'react';
import {
  Check,
  Database,
  FileJson,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ApiKeyEntry,
  ApiProvider,
  FeedConfig,
  PlatformLink,
  StudentProfile,
  sanitizeExternalUrl,
} from '../types';
import { parseResumeFileLocally } from '../lib/resumeParser';
import { KeyPoolPanel } from './KeyPoolPanel';

interface ProfileFeedTabProps {
  profile: StudentProfile;
  platforms: PlatformLink[];
  feedConfig: FeedConfig;
  apiKeys: ApiKeyEntry[];
  isSyncingFeed: boolean;
  feedStatus: string | null;
  onSaveProfile: (next: StudentProfile) => void;
  onAddPlatformUrl: (rawUrl: string) => { ok: boolean; error?: string };
  onDeletePlatform: (id: string) => void;
  onSaveFeedConfig: (next: FeedConfig) => void;
  onSyncFeedNow: () => Promise<void>;
  onImportJsonFile: (file: File) => Promise<void>;
  onLoadDemo: () => void;
  onAddKey: (provider: ApiProvider, secret: string, label: string, model: string) => void;
  onToggleKey: (id: string) => void;
  onResetKey: (id: string) => void;
  onDeleteKey: (id: string) => void;
  onExpireCooldowns: () => void;
  onNotify?: (message: string, tone?: 'success' | 'warning' | 'error' | 'neutral') => void;
}

const INPUT_CLASS =
  'w-full px-2.5 py-1.5 text-[12px] font-mono bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20';

export function ProfileFeedTab({
  profile,
  platforms,
  feedConfig,
  apiKeys,
  isSyncingFeed,
  feedStatus,
  onSaveProfile,
  onAddPlatformUrl,
  onDeletePlatform,
  onSaveFeedConfig,
  onSyncFeedNow,
  onImportJsonFile,
  onLoadDemo,
  onAddKey,
  onToggleKey,
  onResetKey,
  onDeleteKey,
  onExpireCooldowns,
  onNotify,
}: ProfileFeedTabProps) {
  const resumeInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const [parsing, setParsing] = useState(false);
  const [draggingResume, setDraggingResume] = useState(false);
  const [parseNotice, setParseNotice] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const [platformInput, setPlatformInput] = useState('');
  const [platformError, setPlatformError] = useState<string | null>(null);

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
      const msg = `Parsed ${file.name} locally (0 tokens) · auto-filled ${filledCount} field(s).`;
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

  const handleJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onImportJsonFile(file);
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

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Client-Side Resume Parser & Student Profile */}
        <section className="lg:col-span-7 bg-[#121215] border border-white/[0.07] rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
            <div>
              <h2 className="text-[13px] font-semibold text-[#F4F4F5]">
                Student Profile &amp; Local Resume Parser
              </h2>
              <p className="text-[11px] font-mono text-[#52525B]">
                pdfjs-dist (PDF) + mammoth (DOCX) · runs 100% in browser · 0 tokens
              </p>
            </div>
            {savedFlash && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-[11px] font-medium text-emerald-300">
                <Check className="w-3 h-3" /> Saved
              </span>
            )}
          </div>

          {/* Dashed Resume Dropzone */}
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
            className={`group rounded-lg border border-dashed px-4 py-4 flex flex-wrap items-center justify-between gap-3 cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${
              draggingResume
                ? 'border-emerald-500/70 bg-emerald-500/10'
                : 'border-white/[0.14] bg-[#0A0A0B]/60 hover:border-emerald-500/45 hover:bg-[#1A1A1F]/60'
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
              <div className="w-8 h-8 rounded-md bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-[#A1A1AA] group-hover:text-emerald-400 group-hover:border-emerald-500/30 transition-colors shrink-0">
                {parsing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#F4F4F5] truncate">
                  {parsing
                    ? 'Parsing resume locally...'
                    : profile.resumeFileName
                      ? `Loaded: ${profile.resumeFileName}`
                      : 'Drop PDF, DOCX, or TXT resume here'}
                </div>
                <div className="text-[11px] font-mono text-[#52525B]">
                  Click to browse · extracts student fields locally into localStorage
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-md group-hover:bg-[#10B981] group-hover:text-[#0A0A0B] transition-all whitespace-nowrap">
              Browse file
            </span>
          </div>

          {parseNotice && (
            <div className="px-2.5 py-1.5 bg-emerald-500/10 border border-emerald-500/25 rounded-md text-[11.5px] font-mono text-emerald-300">
              {parseNotice}
            </div>
          )}
          {parseError && (
            <div className="px-2.5 py-1.5 bg-rose-500/10 border border-rose-500/25 rounded-md text-[11.5px] font-mono text-rose-300">
              {parseError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { key: 'fullName', label: 'Full Name', placeholder: 'Akshat Agrawal' },
              { key: 'email', label: 'Email', placeholder: 'you@college.edu' },
              { key: 'phone', label: 'Phone', placeholder: '+91 98xxxxxxxx' },
              { key: 'location', label: 'Location', placeholder: 'City, Country' },
              { key: 'college', label: 'College / Institute', placeholder: 'IIT / NIT / University' },
              { key: 'branch', label: 'Branch / Major', placeholder: 'Computer Science & Engineering' },
              { key: 'graduationYear', label: 'Graduation Year', placeholder: '2027' },
              { key: 'cgpa', label: 'CGPA / GPA', placeholder: '8.9 / 10' },
              { key: 'githubUrl', label: 'GitHub URL', placeholder: 'https://github.com/...' },
              { key: 'linkedinUrl', label: 'LinkedIn URL', placeholder: 'https://linkedin.com/in/...' },
              { key: 'portfolioUrl', label: 'Portfolio URL', placeholder: 'https://...' },
              { key: 'workAuthorization', label: 'Work Auth', placeholder: 'Authorized in India / Remote' },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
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
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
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

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
                Extracted Resume Text (stored locally)
              </label>
              <span className="text-[10.5px] font-mono text-[#52525B] tabular-nums">
                {profile.resumeFileName ? `${profile.resumeFileName} · ` : ''}
                {profile.resumeText.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              value={profile.resumeText}
              onChange={(e) => updateField('resumeText', e.target.value)}
              rows={7}
              placeholder="Upload a PDF/DOCX/TXT above or paste plain text..."
              className="w-full px-2.5 py-2 text-[11.5px] font-mono leading-relaxed bg-[#0A0A0B] border border-white/[0.08] rounded-md text-zinc-300 placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
        </section>

        {/* Right: Background Feed URL + Custom Platform Input + Public Board Slugs */}
        <div className="lg:col-span-5 space-y-4">
          {/* Background jobs.json Feed */}
          <section className="bg-[#121215] border border-white/[0.07] rounded-lg p-4 space-y-3">
            <div className="border-b border-white/[0.07] pb-2">
              <h2 className="text-[13px] font-semibold text-[#F4F4F5]">Background jobs.json Feed</h2>
              <p className="text-[11px] font-mono text-[#52525B]">
                Point to a raw GitHub JSON updated by GitHub Actions, or upload locally.
              </p>
            </div>

            <div className="p-3 rounded-lg border border-dashed border-white/[0.12] bg-[#0A0A0B]/55 space-y-2.5 transition-colors focus-within:border-emerald-500/35">
              <div>
                <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
                  jobs.json Feed URL
                </label>
                <input
                  type="url"
                  value={feedConfig.feedUrl}
                  onChange={(e) => onSaveFeedConfig({ ...feedConfig, feedUrl: e.target.value })}
                  placeholder="https://raw.githubusercontent.com/user/repo/main/jobs.json"
                  className={`${INPUT_CLASS} text-[11.5px]`}
                />
              </div>

              <div>
                <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
                  Optional run_log.json URL
                </label>
                <input
                  type="url"
                  value={feedConfig.runLogUrl}
                  onChange={(e) => onSaveFeedConfig({ ...feedConfig, runLogUrl: e.target.value })}
                  placeholder="https://raw.githubusercontent.com/user/repo/main/run_log.json"
                  className={`${INPUT_CLASS} text-[11.5px]`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={isSyncingFeed || (!feedConfig.feedUrl.trim() && !feedConfig.runLogUrl.trim())}
                onClick={() => void onSyncFeedNow()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 disabled:opacity-45 transition-colors cursor-pointer"
              >
                {isSyncingFeed ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Sync Feed Now
              </button>

              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleJsonFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[#F4F4F5] bg-transparent border border-white/[0.10] rounded-md hover:bg-[#1A1A1F] hover:border-white/[0.18] transition-all cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5" />
                Upload Local JSON
              </button>

              <button
                type="button"
                onClick={onLoadDemo}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[#A1A1AA] bg-transparent border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:bg-[#1A1A1F] transition-all cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                Load Demo
              </button>
            </div>

            {feedStatus && (
              <div className="text-[11.5px] font-mono text-[#A1A1AA] pt-0.5">{feedStatus}</div>
            )}
            {feedConfig.lastSyncedAt && (
              <div className="text-[10.5px] font-mono text-[#52525B] tabular-nums">
                Last synced: {new Date(feedConfig.lastSyncedAt).toLocaleString()}
              </div>
            )}
          </section>

          {/* Custom Platform URL Input */}
          <section className="bg-[#121215] border border-white/[0.07] rounded-lg p-4 space-y-3">
            <div className="border-b border-white/[0.07] pb-2">
              <h2 className="text-[13px] font-semibold text-[#F4F4F5]">Custom Platform Links</h2>
              <p className="text-[11px] font-mono text-[#52525B]">
                Paste any board URL (Internshala, Unstop, YC, IIT research page).
              </p>
            </div>

            <form onSubmit={handleAddPlatform} className="flex items-center gap-2">
              <input
                type="text"
                value={platformInput}
                onChange={(e) => {
                  setPlatformInput(e.target.value);
                  setPlatformError(null);
                }}
                placeholder="https://internshala.com/internships/..."
                className={`${INPUT_CLASS} flex-1 min-w-0 text-[11.5px]`}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium text-[#F4F4F5] bg-transparent border border-white/[0.10] rounded-md hover:bg-[#1A1A1F] hover:border-emerald-500/40 transition-all cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>
            {platformError && <div className="text-[11px] font-mono text-rose-400">{platformError}</div>}

            <div className="divide-y divide-white/[0.05] border border-white/[0.07] rounded-md bg-[#0A0A0B] overflow-hidden">
              {platforms.map((p) => (
                <div
                  key={p.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-[12px] hover:bg-[#1A1A1F]/70 transition-colors"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-medium text-[#F4F4F5]">{p.name}</span>
                    <span className="ml-2 text-[11px] font-mono text-[#52525B]">{p.domain}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {sanitizeExternalUrl(p.urlTemplate.replace('{query}', 'intern')) && (
                      <a
                        href={sanitizeExternalUrl(p.urlTemplate.replace('{query}', 'intern'))}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-[#A1A1AA] hover:text-emerald-400 transition-colors"
                      >
                        Open
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeletePlatform(p.id)}
                      aria-label={`Remove ${p.name}`}
                      className="text-[#52525B] hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Free Public ATS Slugs */}
          <section className="bg-[#121215] border border-white/[0.07] rounded-lg p-4 space-y-2.5">
            <div className="border-b border-white/[0.07] pb-2">
              <h2 className="text-[13px] font-semibold text-[#F4F4F5]">Free Public API Board Slugs</h2>
              <p className="text-[11px] font-mono text-[#52525B]">
                Used by &ldquo;Search Free APIs (0 tokens)&rdquo; in Needs Action.
              </p>
            </div>
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
                Greenhouse board slugs
              </label>
              <input
                type="text"
                value={feedConfig.greenhouseBoards}
                onChange={(e) => onSaveFeedConfig({ ...feedConfig, greenhouseBoards: e.target.value })}
                placeholder="stripe,figma,databricks,vercel,anthropic"
                className={`${INPUT_CLASS} text-[11.5px]`}
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
                Lever board slugs
              </label>
              <input
                type="text"
                value={feedConfig.leverBoards}
                onChange={(e) => onSaveFeedConfig({ ...feedConfig, leverBoards: e.target.value })}
                placeholder="scaleai,palantir,mistral"
                className={`${INPUT_CLASS} text-[11.5px]`}
              />
            </div>
          </section>
        </div>
      </div>

      {/* Full-width Local API Key Pool Manager */}
      <KeyPoolPanel
        apiKeys={apiKeys}
        onAddKey={onAddKey}
        onToggleKey={onToggleKey}
        onResetKey={onResetKey}
        onDeleteKey={onDeleteKey}
        onExpireCooldowns={onExpireCooldowns}
      />
    </div>
  );
}
