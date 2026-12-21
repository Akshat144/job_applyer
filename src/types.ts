export type AppStatus = 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected';

export type TrackType = 'AI/ML' | 'SDE' | 'Research' | 'Other';

export const APP_STATUSES: AppStatus[] = [
  'Applied',
  'Assessment',
  'Interview',
  'Offer',
  'Rejected',
];

export const TRACK_TYPES: TrackType[] = ['AI/ML', 'SDE', 'Research', 'Other'];

export const STATUS_COLORS: Record<AppStatus, string> = {
  Applied: 'text-zinc-200',
  Assessment: 'text-amber-400',
  Interview: 'text-emerald-400',
  Offer: 'text-emerald-300',
  Rejected: 'text-rose-400',
};

export const STATUS_BADGE_STYLES: Record<
  AppStatus,
  { wrap: string; dot: string; text: string }
> = {
  Applied: {
    wrap: 'bg-zinc-500/15 border-white/[0.08]',
    dot: 'bg-zinc-400',
    text: 'text-zinc-200',
  },
  Assessment: {
    wrap: 'bg-amber-500/15 border-amber-500/25',
    dot: 'bg-amber-400',
    text: 'text-amber-300',
  },
  Interview: {
    wrap: 'bg-emerald-500/15 border-emerald-500/25',
    dot: 'bg-emerald-400',
    text: 'text-emerald-300',
  },
  Offer: {
    wrap: 'bg-emerald-500/20 border-emerald-400/35',
    dot: 'bg-emerald-300',
    text: 'text-emerald-200',
  },
  Rejected: {
    wrap: 'bg-rose-500/15 border-rose-500/25',
    dot: 'bg-rose-400',
    text: 'text-rose-300',
  },
};

export const TRACK_COLORS: Record<TrackType, string> = {
  'AI/ML': 'text-emerald-300',
  SDE: 'text-zinc-200',
  Research: 'text-amber-300',
  Other: 'text-zinc-400',
};

export const TRACK_BADGE_STYLES: Record<
  TrackType,
  { wrap: string; dot: string; text: string }
> = {
  'AI/ML': {
    wrap: 'bg-emerald-500/15 border-emerald-500/25',
    dot: 'bg-emerald-400',
    text: 'text-emerald-300',
  },
  SDE: {
    wrap: 'bg-zinc-500/15 border-white/[0.08]',
    dot: 'bg-zinc-300',
    text: 'text-zinc-200',
  },
  Research: {
    wrap: 'bg-amber-500/15 border-amber-500/25',
    dot: 'bg-amber-400',
    text: 'text-amber-300',
  },
  Other: {
    wrap: 'bg-zinc-500/15 border-white/[0.06]',
    dot: 'bg-zinc-500',
    text: 'text-zinc-400',
  },
};

export interface StudentProfile {
  fullName: string;
  email: string;
  phone: string;
  college: string;
  branch: string;
  graduationYear: string;
  cgpa: string;
  skills: string;
  githubUrl: string;
  linkedinUrl: string;
  portfolioUrl: string;
  location: string;
  workAuthorization: string;
  resumeFileName: string;
  resumeText: string;
  updatedAt: string;
}

export interface AppliedRow {
  id: string;
  source: string;
  company: string;
  role: string;
  dateApplied: string;
  status: AppStatus;
  url: string;
  notes?: string;
  origin?: 'auto' | 'manual' | 'gmail';
  lastEmailSubject?: string;
}

export interface NeedsActionRow {
  id: string;
  source: string;
  company: string;
  role: string;
  track: TrackType;
  deadlineOrPosted: string;
  url: string;
  reason?: string;
  summary?: string;
  tailoredNote?: string;
}

export interface PlatformLink {
  id: string;
  name: string;
  domain: string;
  urlTemplate: string;
  isCustom?: boolean;
}

export type ApiProvider = 'gemini' | 'groq' | 'openrouter';

export type ApiKeyStatus = 'active' | 'cooldown' | 'invalid';

export interface ApiKeyEntry {
  id: string;
  provider: ApiProvider;
  label: string;
  secret: string; // Stored strictly in browser localStorage; never sent to ApplyDesk server
  model: string;
  enabled: boolean;
  status: ApiKeyStatus;
  cooldownUntil: number | null;
  lastError: string;
  requestsToday: number;
  usageDate: string; // YYYY-MM-DD
}

export interface KeySwitchEvent {
  timestamp: string;
  task: 'Gmail Sync' | 'Tailor Note';
  fromKey: string;
  toKey: string;
  reason: string;
}

export const PROVIDER_META: Record<
  ApiProvider,
  { label: string; defaultModel: string; placeholder: string; order: number }
> = {
  gemini: {
    label: 'Gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    placeholder: 'AIza...',
    order: 0,
  },
  groq: {
    label: 'Groq',
    defaultModel: 'llama-3.3-70b-versatile',
    placeholder: 'gsk_...',
    order: 1,
  },
  openrouter: {
    label: 'OpenRouter',
    defaultModel: 'openrouter/free',
    placeholder: 'sk-or-v1-...',
    order: 2,
  },
};

export function maskApiKey(secret: string): string {
  const clean = (secret || '').trim();
  if (clean.length <= 4) return '••••';
  return `...${clean.slice(-4)}`;
}

export function formatMaskedKeyLabel(entry: Pick<ApiKeyEntry, 'label' | 'secret'>): string {
  return `${entry.label} (${maskApiKey(entry.secret)})`;
}

export interface RunLogPlatformEntry {
  platform: string;
  scanned: number;
  autoSubmitted: number;
  needsAction: number;
  skipped: number;
  notes?: string;
}

export interface RunLogBlockedEntry {
  timestamp: string;
  site: string;
  reason: string;
}

export interface RunLogData {
  runDate: string;
  sourceLabel: string;
  platforms: RunLogPlatformEntry[];
  blockedEvents: RunLogBlockedEntry[];
  keySwitches?: KeySwitchEvent[];
  notes?: string;
}

export interface GeminiUsageDaily {
  date: string; // YYYY-MM-DD
  count: number;
  gmailCalls: number;
  tailorCalls: number;
  searchCalls: number;
}

export interface FeedConfig {
  feedUrl: string;
  runLogUrl: string;
  greenhouseBoards: string; // comma-separated slugs
  leverBoards: string; // comma-separated slugs
  lastSyncedAt: string;
}

export const DEFAULT_PLATFORM_LINKS: PlatformLink[] = [
  {
    id: 'plat_linkedin',
    name: 'LinkedIn',
    domain: 'linkedin.com',
    urlTemplate: 'https://www.linkedin.com/jobs/search/?keywords={query}',
  },
  {
    id: 'plat_indeed',
    name: 'Indeed',
    domain: 'indeed.com',
    urlTemplate: 'https://www.indeed.com/jobs?q={query}',
  },
  {
    id: 'plat_internshala',
    name: 'Internshala',
    domain: 'internshala.com',
    urlTemplate: 'https://internshala.com/internships/keywords-{query}/',
  },
  {
    id: 'plat_unstop',
    name: 'Unstop',
    domain: 'unstop.com',
    urlTemplate: 'https://unstop.com/internships?searchTerm={query}',
  },
  {
    id: 'plat_yc',
    name: 'YC Jobs',
    domain: 'workatastartup.com',
    urlTemplate: 'https://www.workatastartup.com/jobs?query={query}',
  },
  {
    id: 'plat_google',
    name: 'Google Jobs',
    domain: 'google.com',
    urlTemplate: 'https://www.google.com/search?q={query}+jobs&ibp=htl;jobs',
  },
];

export function sanitizeExternalUrl(raw?: string): string {
  if (!raw) return '';
  try {
    const trimmed = raw.trim();
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function buildSearchLink(template: string, domain: string, query: string): string {
  const q = encodeURIComponent(query.trim() || 'software engineer intern');
  if (template && template.includes('{query}')) {
    return sanitizeExternalUrl(template.replace(/\{query\}/g, q));
  }
  if (template && /^https?:\/\//i.test(template.trim())) {
    return sanitizeExternalUrl(template.trim());
  }
  return sanitizeExternalUrl(`https://www.google.com/search?q=site:${encodeURIComponent(domain)}+${q}`);
}

export function inferTrack(title: string, summary = ''): TrackType {
  const text = `${title} ${summary}`.toLowerCase();
  if (
    /\b(research|fellowship|srip|surp|lab|professor|iit|iisc|nit|iiit|paper|thesis|summer research|visiting student|ra |ml researcher)\b/.test(
      text
    )
  ) {
    return 'Research';
  }
  if (
    /\b(ai|ml|machine learning|deep learning|nlp|llm|computer vision|cv|data scien|pytorch|tensorflow|genai|generative ai)\b/.test(
      text
    )
  ) {
    return 'AI/ML';
  }
  if (
    /\b(sde|software|backend|frontend|full[- ]?stack|developer|engineer|devops|android|ios|react|node|systems|cloud)\b/.test(
      text
    )
  ) {
    return 'SDE';
  }
  return 'Other';
}
