export type AppStatus = 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected';

export type TrackType = 'Intern' | 'Job' | 'Research' | 'Hackathon';

// AppCategory is strictly unified with TrackType
export type AppCategory = TrackType;

export const APP_STATUSES: AppStatus[] = [
  'Applied',
  'Assessment',
  'Interview',
  'Offer',
  'Rejected',
];

export const TRACK_TYPES: TrackType[] = ['Intern', 'Job', 'Research', 'Hackathon'];

export const APP_CATEGORIES: AppCategory[] = TRACK_TYPES;

export const CATEGORY_LABELS: Record<TrackType, string> = {
  Intern: 'Intern',
  Job: 'Job',
  Research: 'Research',
  Hackathon: 'Hackathon',
};

export const CATEGORY_BADGE_STYLES: Record<TrackType, string> = {
  Intern: 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]',
  Job: 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]',
  Research: 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]',
  Hackathon: 'bg-[#F5F3FF] border-[#DDD6FE] text-[#6D28D9]',
};

export const STATUS_COLORS: Record<AppStatus, string> = {
  Applied: 'text-[#334155]',
  Assessment: 'text-[#B45309]',
  Interview: 'text-[#0F766E]',
  Offer: 'text-[#047857]',
  Rejected: 'text-[#BE123C]',
};

export const STATUS_BADGE_STYLES: Record<
  AppStatus,
  { wrap: string; dot: string; text: string }
> = {
  Applied: {
    wrap: 'bg-[#F1F5F9] border-[#CBD5E1]',
    dot: 'bg-[#64748B]',
    text: 'text-[#334155]',
  },
  Assessment: {
    wrap: 'bg-[#FFFBEB] border-[#FCD34D]',
    dot: 'bg-[#D97706]',
    text: 'text-[#B45309]',
  },
  Interview: {
    wrap: 'bg-[#F0FDFA] border-[#99F6E4]',
    dot: 'bg-[#0D9488]',
    text: 'text-[#0F766E]',
  },
  Offer: {
    wrap: 'bg-[#ECFDF5] border-[#6EE7B7]',
    dot: 'bg-[#059669]',
    text: 'text-[#047857]',
  },
  Rejected: {
    wrap: 'bg-[#FFF1F2] border-[#FECDD3]',
    dot: 'bg-[#E11D48]',
    text: 'text-[#BE123C]',
  },
};

export const TRACK_COLORS: Record<TrackType, string> = {
  Intern: 'text-[#1D4ED8]',
  Job: 'text-[#047857]',
  Research: 'text-[#B45309]',
  Hackathon: 'text-[#6D28D9]',
};

export const TRACK_BADGE_STYLES: Record<
  TrackType,
  { wrap: string; dot: string; text: string }
> = {
  Intern: {
    wrap: 'bg-[#EFF6FF] border-[#BFDBFE]',
    dot: 'bg-[#2563EB]',
    text: 'text-[#1D4ED8]',
  },
  Job: {
    wrap: 'bg-[#ECFDF5] border-[#A7F3D0]',
    dot: 'bg-[#059669]',
    text: 'text-[#047857]',
  },
  Research: {
    wrap: 'bg-[#FFFBEB] border-[#FDE68A]',
    dot: 'bg-[#D97706]',
    text: 'text-[#B45309]',
  },
  Hackathon: {
    wrap: 'bg-[#F5F3FF] border-[#DDD6FE]',
    dot: 'bg-[#7C3AED]',
    text: 'text-[#6D28D9]',
  },
};

export function normalizeTrack(val?: unknown, title = '', summary = ''): TrackType {
  const s = String(val || '').trim().toLowerCase();
  const hay = `${title} ${summary}`.toLowerCase();
  const titleLow = title.toLowerCase();

  // Direct canonical matches
  if (s === 'hackathon' || s === 'hackathons' || s === 'competition' || s === 'buildathon' || s === 'ideathon' || s === 'datathon') {
    return 'Hackathon';
  }
  if (s === 'research' || s === 'fellowship' || s === 'lab') {
    return 'Research';
  }
  if (s === 'intern' || s === 'internship' || s === 'internships') {
    return 'Intern';
  }

  // Content-based classification for legacy values (AI/ML, SDE, Other, empty) and Job verification
  if (
    /\b(hackathon|buildathon|ideathon|datathon|codefest|makeathon|competition|mlh|devpost|devfolio|unstop)\b/.test(
      hay
    )
  ) {
    return 'Hackathon';
  }
  if (
    /\b(research|fellowship|srip|surp|lab|professor|iit|iisc|nit|iiit|paper|thesis|summer research|visiting student|student researcher|undergraduate research|ml researcher)\b/.test(
      titleLow
    )
  ) {
    return 'Research';
  }
  if (/\b(intern|internship|apprentice|co-op|coop|trainee)\b/.test(titleLow)) {
    return 'Intern';
  }
  if (
    /\b(research|fellowship|srip|surp|summer research|undergraduate research)\b/.test(hay)
  ) {
    return 'Research';
  }
  if (/\b(intern|internship)\b/.test(hay)) {
    return 'Intern';
  }
  if (s === 'job' || s === 'jobs') {
    return 'Job';
  }
  return 'Job';
}

export function normalizeCategory(val?: unknown, title = '', summary = ''): TrackType {
  return normalizeTrack(val, title, summary);
}

export function inferTrack(title: string, summary = ''): TrackType {
  return normalizeTrack('', title, summary);
}

export interface KeywordRules {
  include: string[];
  exclude: string[];
}

export const DEFAULT_INCLUDE_KEYWORDS: string[] = [];

export const DEFAULT_EXCLUDE_KEYWORDS: string[] = [
  'PhD',
  'Ph.D',
  'postdoc',
  'faculty',
  'professor',
  'senior',
  'staff',
  'principal',
  '5+ years',
  '3+ years',
];

export function matchesKeywordList(text: string, keywords: string[]): boolean {
  if (!keywords.length) return false;
  const hay = text.toLowerCase();
  return keywords.some((kw) => {
    const clean = kw.trim().toLowerCase();
    return clean.length > 0 && hay.includes(clean);
  });
}

export function formatLocalDateTime(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'Never';

  // Normalize "2026-12-22 04:40 UTC" -> ISO string for reliable local conversion
  const utcMatch = s.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*UTC$/i);
  const dateOnlyMatch = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  const candidate = utcMatch
    ? `${utcMatch[1]}T${utcMatch[2]}:${utcMatch[3] || '00'}Z`
    : s;

  const d = new Date(dateOnlyMatch ? `${dateOnlyMatch[1]}T00:00:00` : candidate);
  if (Number.isNaN(d.getTime())) return s;

  const datePart = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);

  if (dateOnlyMatch) return datePart;

  const timePart = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);

  return `${datePart} · ${timePart}`;
}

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
  category?: TrackType;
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
  updatedAt?: string;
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
