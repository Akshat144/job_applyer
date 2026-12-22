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
  if (/\b(intern|interns|internship|internships|apprentice|apprentices|co-op|coop|trainee|trainees)\b/.test(titleLow)) {
    return 'Intern';
  }
  if (
    /\b(research|fellowship|srip|surp|summer research|undergraduate research)\b/.test(hay)
  ) {
    return 'Research';
  }
  if (/\b(intern|interns|internship|internships)\b/.test(hay)) {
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
  matchResumeKeywords?: boolean;
  resumeSyncedKeywords?: string[];
  keywordsUpdatedAt?: string;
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
  'security clearance',
  'US citizens only',
];

export function matchesKeywordList(text: string, keywords: string[]): boolean {
  if (!keywords.length) return false;
  const hay = text.toLowerCase();
  return keywords.some((kw) => {
    const clean = kw.trim().toLowerCase();
    return clean.length > 0 && hay.includes(clean);
  });
}

function parseDateValue(raw?: string): { date: Date | null; dateOnly: boolean } {
  const s = String(raw || '').trim();
  if (!s) return { date: null, dateOnly: false };

  const utcMatch = s.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*UTC$/i);
  const dateOnlyMatch = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  const spaceDateTimeMatch = s.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?$/);

  if (dateOnlyMatch) {
    const d = new Date(`${dateOnlyMatch[1]}T00:00:00`);
    return { date: Number.isNaN(d.getTime()) ? null : d, dateOnly: true };
  }

  const candidate = utcMatch
    ? `${utcMatch[1]}T${utcMatch[2]}:${utcMatch[3] || '00'}Z`
    : spaceDateTimeMatch
      ? `${spaceDateTimeMatch[1]}T${spaceDateTimeMatch[2]}:${spaceDateTimeMatch[3] || '00'}`
      : s;

  const d = new Date(candidate);
  return { date: Number.isNaN(d.getTime()) ? null : d, dateOnly: false };
}

function toDMY(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateDMY(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';

  const parsed = parseDateValue(s);
  if (parsed.date) return toDMY(parsed.date);

  // Convert embedded YYYY-MM-DD (e.g., "Deadline 2027-02-15", "Posted 2026-12-22") to DD/MM/YYYY
  return s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1');
}

export function formatLocalDateTime(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'Never';

  const { date, dateOnly } = parseDateValue(s);
  if (!date) return formatDateDMY(s);

  const datePart = toDMY(date);
  if (dateOnly) return datePart;

  const rawHours = date.getHours();
  const period = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = rawHours % 12 || 12;
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${datePart} · ${hours12}:${min} ${period}`;
}

const GENERIC_REASON_RE =
  /^(manual apply|ats form|ats form \+ resume upload|external form|external|web search|manual gemini search|custom institute form|login wall|captcha|custom screening question|auto-?applied|auto-?submitted)/i;

const JUNK_LOCATION_RE =
  /^(nan|none|n\/?a|null|undefined|hackathons?|internships?|jobs?|research|feed|web rss|all|open)$/i;

export function cleanCompanyName(raw: unknown): string {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Unknown';
  const stripped = s
    .replace(/\s+(actively hiring|hiring now|urgent hiring|urgently hiring)$/i, '')
    .trim();
  return stripped || s;
}

export function extractLocation(row: {
  location?: string;
  reason?: string;
  summary?: string;
  role?: string;
}): { label: string; fullLabel: string; isRemote: boolean } {
  const explicit = String(row.location || '').trim();
  let candidate = explicit;

  if (!candidate && row.reason) {
    const firstPart = String(row.reason).split('·')[0].trim();
    if (firstPart && !GENERIC_REASON_RE.test(firstPart)) {
      candidate = firstPart;
    }
  }

  if (!candidate) {
    const hay = `${row.summary || ''} ${row.role || ''}`;
    if (/\b(remote|work from home|wfh|anywhere)\b/i.test(hay)) {
      return { label: 'Remote', fullLabel: 'Remote', isRemote: true };
    }
    if (/\b(online|virtual)\b/i.test(hay)) {
      return { label: 'Online', fullLabel: 'Online', isRemote: true };
    }
    if (/\bhybrid\b/i.test(hay)) {
      return { label: 'Hybrid', fullLabel: 'Hybrid', isRemote: false };
    }
    return { label: '', fullLabel: '', isRemote: false };
  }

  const cleaned = candidate.replace(/^location:\s*/i, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || JUNK_LOCATION_RE.test(cleaned)) {
    return { label: '', fullLabel: '', isRemote: false };
  }

  const low = cleaned.toLowerCase();
  if (low === 'online' || low === 'virtual') {
    return { label: 'Online', fullLabel: 'Online', isRemote: true };
  }
  if (low === 'hybrid') {
    return { label: 'Hybrid', fullLabel: 'Hybrid', isRemote: false };
  }
  if (low === 'remote' || low === 'work from home' || low === 'wfh') {
    return { label: low === 'remote' ? 'Remote' : 'Remote (WFH)', fullLabel: cleaned, isRemote: true };
  }

  const isRemote = /\b(remote|online|virtual|anywhere|wfh|work from home)\b/i.test(cleaned);

  // Format concise display label while keeping fullLabel for tooltip
  let display = cleaned;
  if (/^remote-friendly\s*\(travel-required\)/i.test(display)) {
    const rest = display.split('|').slice(1).map((p) => p.trim()).filter(Boolean);
    display = rest.length > 0 ? `Remote · Travel (${rest.length} hubs)` : 'Remote · Travel';
  } else if (display.includes('|')) {
    const parts = display.split('|').map((p) => p.trim()).filter(Boolean);
    display = parts.length > 1 ? `${parts[0]} +${parts.length - 1}` : parts[0];
  } else if (display.includes(';')) {
    const parts = display.split(';').map((p) => p.trim()).filter(Boolean);
    display = parts.length > 1 ? `${parts[0]} +${parts.length - 1}` : parts[0];
  } else if (display.includes(',')) {
    const parts = display.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 3) {
      display = `${parts[0]}, ${parts[1]} +${parts.length - 2}`;
    }
  }

  if (display.length > 28) {
    display = `${display.slice(0, 26).trim()}…`;
  }

  return { label: display, fullLabel: cleaned, isRemote };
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
  location?: string;
  dateApplied: string;
  status: AppStatus;
  url: string;
  platformUrl?: string;
  directUrl?: string;
  linkStatus?: 'verified' | 'unverified_antibot';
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
  location?: string;
  deadlineOrPosted: string;
  url: string;
  platformUrl?: string;
  directUrl?: string;
  linkStatus?: 'verified' | 'unverified_antibot';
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
  url?: string;
  statusCode?: number;
  reason: string;
}

export interface RunLogData {
  runDate: string;
  updatedAt?: string;
  sourceLabel: string;
  newlyAdded?: number;
  totalScanned?: number;
  totalStored?: number;
  totalSkipped?: number;
  droppedBroken?: number;
  droppedClosed?: number;
  droppedExcluded?: number;
  deduplicatedCount?: number;
  blockedByAntiBot?: number;
  platforms: RunLogPlatformEntry[];
  blockedEvents: RunLogBlockedEntry[];
  skippedOrBlocked?: RunLogBlockedEntry[];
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
    id: 'plat_linkedin',
    name: 'LinkedIn Jobs',
    domain: 'linkedin.com',
    urlTemplate: 'https://www.linkedin.com/jobs/search/?keywords={query}',
  },
  {
    id: 'plat_aicte',
    name: 'AICTE Internship',
    domain: 'aicte-india.org',
    urlTemplate: 'https://internship.aicte-india.org/',
  },
  {
    id: 'plat_pmis',
    name: 'PM Internship Scheme',
    domain: 'mca.gov.in',
    urlTemplate: 'https://pminternship.mca.gov.in/',
  },
  {
    id: 'plat_wellfound',
    name: 'Wellfound',
    domain: 'wellfound.com',
    urlTemplate: 'https://wellfound.com/jobs?query={query}',
  },
  {
    id: 'plat_naukri',
    name: 'Naukri Campus',
    domain: 'naukri.com',
    urlTemplate: 'https://www.naukri.com/campus/jobs?k={query}',
  },
  {
    id: 'plat_indeed',
    name: 'Indeed India',
    domain: 'indeed.com',
    urlTemplate: 'https://in.indeed.com/jobs?q={query}',
  },
  {
    id: 'plat_prosple',
    name: 'Prosple India',
    domain: 'prosple.com',
    urlTemplate: 'https://in.prosple.com/search-jobs?keywords={query}',
  },
  {
    id: 'plat_cuvette',
    name: 'Cuvette',
    domain: 'cuvette.tech',
    urlTemplate: 'https://cuvette.tech/',
  },
  {
    id: 'plat_myinternships',
    name: 'MyInternships.in',
    domain: 'myinternships.in',
    urlTemplate: 'https://myinternships.in/',
  },
  {
    id: 'plat_skillindia',
    name: 'Skill India Digital',
    domain: 'skillindiadigital.gov.in',
    urlTemplate: 'https://www.skillindiadigital.gov.in/home',
  },
  {
    id: 'plat_meity',
    name: 'Digital India (MeitY)',
    domain: 'meity.gov.in',
    urlTemplate: 'https://www.meity.gov.in/',
  },
  {
    id: 'plat_mea',
    name: 'MEA Internship',
    domain: 'mea.gov.in',
    urlTemplate: 'https://internship.mea.gov.in/',
  },
  {
    id: 'plat_mospi',
    name: 'MoSPI Internship',
    domain: 'mospi.gov.in',
    urlTemplate: 'https://www.mospi.gov.in/',
  },
  {
    id: 'plat_yc',
    name: 'YC Work at a Startup',
    domain: 'workatastartup.com',
    urlTemplate: 'https://www.workatastartup.com/jobs?query={query}',
  },
  {
    id: 'plat_glassdoor',
    name: 'Glassdoor India',
    domain: 'glassdoor.co.in',
    urlTemplate: 'https://www.glassdoor.co.in/Job/jobs.htm?sc.keyword={query}',
  },
  {
    id: 'plat_cutshort',
    name: 'Cutshort',
    domain: 'cutshort.io',
    urlTemplate: 'https://cutshort.io/jobs?search={query}',
  },
  {
    id: 'plat_hellointern',
    name: 'HelloIntern',
    domain: 'hellointern.in',
    urlTemplate: 'https://www.hellointern.in/',
  },
  {
    id: 'plat_developersindia',
    name: 'developersIndia',
    domain: 'developersindia.in',
    urlTemplate: 'https://developersindia.in/jobs/',
  },
  {
    id: 'plat_google',
    name: 'Google Jobs',
    domain: 'google.com',
    urlTemplate: 'https://www.google.com/search?q={query}+jobs&ibp=htl;jobs',
  },
];

const TRACKING_PARAMS = new Set([
  'ref',
  'refid',
  'source',
  'src',
  'trk',
  'trackingid',
  'trkemail',
  'oc',
  'gclid',
  'fbclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'li_fat_id',
  'lipi',
  'ebp',
  'midtoken',
  'midsig',
  'recommendedflavor',
  'original_referer',
  'from',
  'sc_cid',
]);

export function sanitizeExternalUrl(raw?: string): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  const low = trimmed.toLowerCase();
  if (low === 'nan' || low === 'none' || low === 'nat' || low === 'null' || low === 'undefined') {
    return '';
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return '';
  }
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
    const hostLow = parsed.hostname.toLowerCase();
    if (hostLow === 'nan' || hostLow === 'null' || hostLow === 'none' || hostLow === 'localhost') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function normalizeOpportunityUrl(raw?: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = sanitizeExternalUrl(raw);
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();

    // Canonicalize LinkedIn job URLs cleanly to https://www.linkedin.com/jobs/view/<id>/
    if (host.includes('linkedin.com')) {
      const m = parsed.pathname.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})(?:\/|$)/);
      if (m?.[1]) {
        return `https://www.linkedin.com/jobs/view/${m[1]}/`;
      }
      const qId = parsed.searchParams.get('currentJobId') || parsed.searchParams.get('jobId') || '';
      if (/^\d{6,}$/.test(qId.trim())) {
        return `https://www.linkedin.com/jobs/view/${qId.trim()}/`;
      }
      if (parsed.pathname.startsWith('/jobs/view/')) {
        return `https://www.linkedin.com${parsed.pathname.replace(/\/+$/, '')}/`;
      }
    }

    // Strip tracking params while keeping essential job identifiers (e.g. jk, vjk, gh_jid)
    const keysToDelete: string[] = [];
    parsed.searchParams.forEach((_v, k) => {
      const kl = k.toLowerCase();
      if (kl.startsWith('utm_') || TRACKING_PARAMS.has(kl)) {
        keysToDelete.push(k);
      }
    });
    for (const k of keysToDelete) parsed.searchParams.delete(k);

    if (host !== 'mail.google.com') {
      parsed.hash = '';
    }
    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    parsed.pathname =
      host.includes('linkedin.com') && normalizedPath.startsWith('/jobs/view/')
        ? `${normalizedPath}/`
        : normalizedPath;
    return parsed.toString();
  } catch {
    return clean;
  }
}

export function normalizeFingerprint(company: string, role: string): string {
  const c = String(company || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const r = String(role || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!c && !r) return '';
  return `${c}::${r}`;
}

export function getDestinationDomain(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

const KNOWN_PLATFORM_RULES: Array<{ match: (host: string) => boolean; label: string }> = [
  { match: (h) => h === 'linkedin.com' || h.endsWith('.linkedin.com'), label: 'LinkedIn' },
  { match: (h) => h === 'indeed.com' || h.includes('.indeed.') || h.startsWith('indeed.'), label: 'Indeed' },
  { match: (h) => h.includes('naukri.com'), label: 'Naukri' },
  { match: (h) => h.includes('glassdoor.'), label: 'Glassdoor' },
  { match: (h) => h.includes('devpost.com'), label: 'Devpost' },
  { match: (h) => h.includes('unstop.com'), label: 'Unstop' },
  { match: (h) => h.includes('devfolio.co'), label: 'Devfolio' },
  { match: (h) => h === 'mlh.io' || h.endsWith('.mlh.io'), label: 'MLH' },
  { match: (h) => h.includes('internshala.com'), label: 'Internshala' },
  { match: (h) => h.includes('aicte-india.org'), label: 'AICTE Internship' },
  { match: (h) => h.includes('mca.gov.in'), label: 'PM Internship Scheme' },
  { match: (h) => h.includes('prosple.com'), label: 'Prosple India' },
  { match: (h) => h.includes('cuvette.tech'), label: 'Cuvette' },
  { match: (h) => h.includes('myinternships.in'), label: 'MyInternships.in' },
  { match: (h) => h.includes('skillindiadigital.gov.in'), label: 'Skill India Digital' },
  { match: (h) => h.includes('meity.gov.in'), label: 'Digital India (MeitY)' },
  { match: (h) => h.includes('mea.gov.in'), label: 'MEA Internship' },
  { match: (h) => h.includes('mospi.gov.in'), label: 'MoSPI Internship' },
  { match: (h) => h.includes('cutshort.io'), label: 'Cutshort' },
  { match: (h) => h.includes('hellointern.in'), label: 'HelloIntern' },
  { match: (h) => h.includes('developersindia.in'), label: 'developersIndia' },
  { match: (h) => h.includes('greenhouse.io'), label: 'Greenhouse' },
  { match: (h) => h.includes('lever.co'), label: 'Lever' },
  { match: (h) => h.includes('ashbyhq.com'), label: 'Ashby' },
  { match: (h) => h.includes('workatastartup.com'), label: 'YC Jobs' },
  { match: (h) => h.includes('wellfound.com'), label: 'Wellfound' },
  { match: (h) => h.includes('remoteok.com'), label: 'RemoteOK' },
  { match: (h) => h.includes('arbeitnow.com'), label: 'Arbeitnow' },
  { match: (h) => h === 'mail.google.com', label: 'Gmail' },
  { match: (h) => h === 'news.google.com', label: 'Google News' },
  { match: (h) => h.includes('google.'), label: 'Google Jobs' },
];

export function getKnownPlatformLabel(url: string): string {
  const host = getDestinationDomain(url);
  if (!host) return '';
  const hit = KNOWN_PLATFORM_RULES.find((r) => r.match(host));
  return hit ? hit.label : '';
}

export interface ResolvedRowLinks {
  primaryUrl: string;
  primaryLabel: string;
  primaryDomain: string;
  isDirectCareerOnly: boolean;
  secondaryUrl: string;
  secondaryLabel: string;
}

export function resolveRowLinks(row: {
  id?: string;
  source?: string;
  company?: string;
  role?: string;
  origin?: string;
  lastEmailSubject?: string;
  url?: string;
  platformUrl?: string;
  directUrl?: string;
}): ResolvedRowLinks {
  let pUrl = normalizeOpportunityUrl(row.platformUrl);
  let dUrl = normalizeOpportunityUrl(row.directUrl);
  const legacyUrl = normalizeOpportunityUrl(row.url);

  // If explicit platformUrl isn't stored (legacy row), classify legacyUrl accurately
  if (!pUrl && legacyUrl) {
    if (getKnownPlatformLabel(legacyUrl)) {
      pUrl = legacyUrl;
    } else if (!dUrl) {
      dUrl = legacyUrl;
    }
  }

  // Strictly enforce platform_url FIRST, falling back to direct_url only if platform_url is absent
  const primaryUrl = pUrl || dUrl;
  if (!primaryUrl) {
    const srcRaw = String(row.source || '').trim();
    const srcLow = srcRaw.toLowerCase();
    const idRaw = String(row.id || '').trim();
    const queryText = [row.company, row.role].filter(Boolean).join(' ').trim();

    // 1. Gmail rows link straight to the exact email thread/message (or Gmail search)
    if (row.origin === 'gmail' || srcLow === 'gmail' || idRaw.startsWith('gm_')) {
      const msgId = idRaw.startsWith('gm_') ? idRaw.slice(3).trim() : '';
      const validMsgId = /^[a-z0-9]{10,}$/i.test(msgId) && !msgId.startsWith('as_');
      const fallbackGmailUrl = validMsgId
        ? `https://mail.google.com/mail/u/0/#inbox/${msgId}`
        : `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(row.lastEmailSubject || queryText || 'application')}`;
      return {
        primaryUrl: fallbackGmailUrl,
        primaryLabel: 'Open in Gmail',
        primaryDomain: 'mail.google.com',
        isDirectCareerOnly: false,
        secondaryUrl: '',
        secondaryLabel: '',
      };
    }

    // 2. Match source name against known platforms so user lands on the originating board
    const matchedPlatform = srcLow
      ? DEFAULT_PLATFORM_LINKS.find(
          (p) =>
            p.name.toLowerCase() === srcLow ||
            p.domain.toLowerCase().includes(srcLow) ||
            srcLow.includes(p.name.toLowerCase().split(' ')[0])
        )
      : undefined;

    if (matchedPlatform) {
      const boardUrl = buildSearchLink(
        matchedPlatform.urlTemplate,
        matchedPlatform.domain,
        queryText || matchedPlatform.name
      );
      return {
        primaryUrl: boardUrl,
        primaryLabel: `Open on ${matchedPlatform.name}`,
        primaryDomain: matchedPlatform.domain,
        isDirectCareerOnly: false,
        secondaryUrl: '',
        secondaryLabel: '',
      };
    }

    // 3. Final fallback: search directly for the company + role (plus source if known)
    if (queryText) {
      const searchQ = srcRaw && srcLow !== 'manual' && srcLow !== 'feed'
        ? `${queryText} ${srcRaw}`
        : queryText;
      return {
        primaryUrl: `https://www.google.com/search?q=${encodeURIComponent(searchQ)}`,
        primaryLabel: srcRaw && srcLow !== 'manual' ? `Find on ${srcRaw}` : 'Find source',
        primaryDomain: 'google.com',
        isDirectCareerOnly: false,
        secondaryUrl: '',
        secondaryLabel: '',
      };
    }

    return {
      primaryUrl: '',
      primaryLabel: 'No link',
      primaryDomain: '',
      isDirectCareerOnly: false,
      secondaryUrl: '',
      secondaryLabel: '',
    };
  }

  const primaryDomain = getDestinationDomain(primaryUrl);
  const knownLabel = getKnownPlatformLabel(primaryUrl);

  if (pUrl && knownLabel) {
    const pHost = getDestinationDomain(pUrl);
    const dHost = dUrl ? getDestinationDomain(dUrl) : '';
    const hasDistinctDirect = Boolean(dUrl && dHost && dHost !== pHost);
    return {
      primaryUrl: pUrl,
      primaryLabel: `Open on ${knownLabel}`,
      primaryDomain: pHost,
      isDirectCareerOnly: false,
      secondaryUrl: hasDistinctDirect ? dUrl : '',
      secondaryLabel: hasDistinctDirect ? 'Career site' : '',
    };
  }

  // Direct company career page fallback (or non-board destination)
  return {
    primaryUrl,
    primaryLabel: primaryDomain || 'Career page',
    primaryDomain,
    isDirectCareerOnly: true,
    secondaryUrl: '',
    secondaryLabel: '',
  };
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
