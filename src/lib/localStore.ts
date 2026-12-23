import {
  ApiKeyEntry,
  AppliedRow,
  DEFAULT_EXCLUDE_KEYWORDS,
  DEFAULT_INCLUDE_KEYWORDS,
  DEFAULT_PLATFORM_LINKS,
  FeedConfig,
  GeminiUsageDaily,
  KeySwitchEvent,
  KeywordRules,
  NeedsActionRow,
  PlatformLink,
  RunLogData,
  StudentProfile,
  getKnownPlatformLabel,
  normalizeFingerprint,
  normalizeOpportunityUrl,
  normalizeTrack,
} from '../types';

const KEYS = {
  profile: 'applydesk_v2_profile',
  applied: 'applydesk_v2_applied',
  needsAction: 'applydesk_v2_needs_action',
  platforms: 'applydesk_v2_platforms',
  feedConfig: 'applydesk_v2_feed_config',
  runLog: 'applydesk_v2_run_log',
  geminiUsage: 'applydesk_v2_gemini_usage',
  apiKeys: 'applydesk_v2_api_keys',
  keySwitches: 'applydesk_v2_key_switches',
  keywordRules: 'applydesk_v2_keyword_rules',
  dismissedIds: 'applydesk_v2_dismissed_ids',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors gracefully
  }
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// Profile
export function loadProfile(): StudentProfile {
  return readJson<StudentProfile>(KEYS.profile, {
    fullName: '',
    email: '',
    phone: '',
    college: '',
    branch: '',
    graduationYear: '',
    cgpa: '',
    skills: '',
    githubUrl: '',
    linkedinUrl: '',
    portfolioUrl: '',
    location: '',
    workAuthorization: '',
    resumeFileName: '',
    resumeText: '',
    updatedAt: '',
  });
}

export function saveProfile(profile: StudentProfile): StudentProfile {
  const next = { ...profile, updatedAt: new Date().toISOString() };
  writeJson(KEYS.profile, next);
  return next;
}

// Applied & Status
export function loadApplied(): AppliedRow[] {
  const rows = readJson<AppliedRow[]>(KEYS.applied, []);
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({ ...r, category: normalizeTrack(r.category, r.role, r.notes || '') }));
}

export function saveApplied(rows: AppliedRow[]): void {
  writeJson(KEYS.applied, rows);
}

const NON_REGISTRATION_HACKATHON_RE =
  /\b(winners?\s+(?:are\s+|have\s+been\s+)?announced|first[- ]round\s+winners?|results?\s+(?:are\s+|have\s+been\s+)?(?:announced|declared|out)|concludes?|concluded|wrapped\s+up|team\s+wins|students?\s+win|wins\s+\d{4}|won\s+(?:first|second|third|top|the|\$|₹)|recap|highlights?|attends?|emphasizes|sole\s+indian\s+academic\s+partner|to\s+be\s+held\s+on|registrations?\s+(?:are\s+|have\s+)?closed|submissions?\s+(?:are\s+|have\s+)?closed|(?:hackathon|event)\s+(?:has\s+)?(?:ended|concluded))\b/i;

const NEWS_GUIDE_FLUFF_RE =
  /\b(how\s+to\s+(?:get|land|crack|prepare|win|become)|how\s+much\s+do\b.*\bmake|salary\s+guide|salary\s+trends|salary\s*:|your\s+20\d{2}\s+guide|degree\s+pathways?|resume\s*:\s*examples|tips\s+and\s+more)\b/i;

const FEED_MONTH_IDX: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

function isExplicitDeadlinePast(raw: string): boolean {
  const s = String(raw || '').replace(/[–—]/g, '-').trim();
  if (!s || !/\b(deadline|ends|window|closes|due|last\s+date)\b/i.test(s)) return false;
  const now = new Date();
  const cutoff = now.getTime() - 12 * 60 * 60 * 1000;
  const dates: number[] = [];

  const resolveYear = (month: number, day: number, explicitYear?: string): number => {
    if (explicitYear) return Number(explicitYear);
    let year = now.getFullYear();
    const approx = (new Date(year, month, day).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
    if (approx < -180) year += 1;
    else if (approx > 240) year -= 1;
    return year;
  };

  for (const m of s.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  for (const m of s.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\s*-\s*(\d{1,2})(?:[,\s]+(20\d{2}))?\b/gi)) {
    const month = FEED_MONTH_IDX[m[1].toLowerCase()];
    const endDay = Number(m[2]);
    const year = resolveYear(month, endDay, m[3]);
    const d = new Date(year, month, endDay, 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  for (const m of s.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:[,\s]+(20\d{2}))?\b/gi)) {
    const month = FEED_MONTH_IDX[m[1].toLowerCase()];
    const day = Number(m[2]);
    const tailYear = m[3] || s.slice(m.index || 0, (m.index || 0) + 48).match(/\b(20\d{2})\b/)?.[1];
    const year = resolveYear(month, day, tailYear);
    const d = new Date(year, month, day, 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  for (const m of s.matchAll(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:[,\s]+(20\d{2}))?\b/gi)) {
    const day = Number(m[1]);
    const month = FEED_MONTH_IDX[m[2].toLowerCase()];
    const year = resolveYear(month, day, m[3]);
    const d = new Date(year, month, day, 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  return dates.length > 0 && Math.max(...dates) < cutoff;
}

export function isInvalidFeedOpportunity(row: Pick<NeedsActionRow, 'source' | 'url' | 'platformUrl' | 'directUrl' | 'track' | 'role' | 'summary' | 'deadlineOrPosted'>): boolean {
  const srcLow = String(row.source || '').trim().toLowerCase();
  const primaryUrl = String(row.url || row.platformUrl || row.directUrl || '').toLowerCase();
  const isGoogleNews = srcLow === 'web rss' || primaryUrl.includes('news.google.com');
  const title = String(row.role || '');
  const hay = `${title} ${String(row.summary || '')}`;

  if (row.track === 'Hackathon') {
    // Hackathons must come from an actual registration page, never Google News articles
    if (isGoogleNews) return true;
    if (NON_REGISTRATION_HACKATHON_RE.test(hay)) return true;
  }
  if (isGoogleNews && NEWS_GUIDE_FLUFF_RE.test(title)) {
    return true;
  }
  if (isExplicitDeadlinePast(String(row.deadlineOrPosted || ''))) {
    return true;
  }
  return false;
}

// Needs Action
export function loadNeedsAction(): NeedsActionRow[] {
  const rows = readJson<NeedsActionRow[]>(KEYS.needsAction, []);
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => ({ ...r, track: normalizeTrack(r.track, r.role, r.summary || '') }))
    .filter((r) => !isInvalidFeedOpportunity(r));
}

export function saveNeedsAction(rows: NeedsActionRow[]): void {
  writeJson(KEYS.needsAction, rows);
}

// Dismissed Needs Action entries (prevents fresh syncs from re-adding dismissed rows)
export interface DismissedStore {
  ids: string[];
  fingerprints: string[];
  urls: string[];
}

export function loadDismissedStore(): DismissedStore {
  const raw = readJson<Partial<DismissedStore> | string[] | null>(KEYS.dismissedIds, null);
  if (!raw) return { ids: [], fingerprints: [], urls: [] };
  if (Array.isArray(raw)) {
    return { ids: raw.filter((x) => typeof x === 'string'), fingerprints: [], urls: [] };
  }
  return {
    ids: Array.isArray(raw.ids) ? raw.ids.map(String) : [],
    fingerprints: Array.isArray(raw.fingerprints) ? raw.fingerprints.map(String) : [],
    urls: Array.isArray(raw.urls) ? raw.urls.map(String) : [],
  };
}

export function saveDismissedStore(store: DismissedStore): void {
  writeJson(KEYS.dismissedIds, {
    ids: store.ids.slice(0, 2000),
    fingerprints: store.fingerprints.slice(0, 2000),
    urls: store.urls.slice(0, 2000),
  });
}

export function recordDismissedRow(
  store: DismissedStore,
  row: Pick<NeedsActionRow, 'id' | 'company' | 'role' | 'url' | 'platformUrl' | 'directUrl'>
): DismissedStore {
  const fp = normalizeFingerprint(row.company, row.role);
  const normUrl = normalizeOpportunityUrl(row.platformUrl || row.url || row.directUrl);
  const ids = row.id && !store.ids.includes(row.id) ? [row.id, ...store.ids] : store.ids;
  const fingerprints = fp && !store.fingerprints.includes(fp) ? [fp, ...store.fingerprints] : store.fingerprints;
  const urls = normUrl && !store.urls.includes(normUrl) ? [normUrl, ...store.urls] : store.urls;
  const next: DismissedStore = {
    ids: ids.slice(0, 2000),
    fingerprints: fingerprints.slice(0, 2000),
    urls: urls.slice(0, 2000),
  };
  saveDismissedStore(next);
  return next;
}

// Include / Exclude Keyword Rules
export function loadKeywordRules(): KeywordRules {
  const saved = readJson<Partial<KeywordRules> | null>(KEYS.keywordRules, null);
  if (!saved || typeof saved !== 'object') {
    const initial: KeywordRules = {
      include: [...DEFAULT_INCLUDE_KEYWORDS],
      exclude: [...DEFAULT_EXCLUDE_KEYWORDS],
    };
    writeJson(KEYS.keywordRules, initial);
    return initial;
  }
  return {
    include: Array.isArray(saved.include)
      ? saved.include.map((s) => String(s || '').trim()).filter(Boolean)
      : [...DEFAULT_INCLUDE_KEYWORDS],
    exclude: Array.isArray(saved.exclude)
      ? saved.exclude.map((s) => String(s || '').trim()).filter(Boolean)
      : [...DEFAULT_EXCLUDE_KEYWORDS],
    matchResumeKeywords: Boolean(saved.matchResumeKeywords),
    resumeSyncedKeywords: Array.isArray(saved.resumeSyncedKeywords)
      ? saved.resumeSyncedKeywords.map((s) => String(s || '').trim()).filter(Boolean)
      : [],
    keywordsUpdatedAt: typeof saved.keywordsUpdatedAt === 'string' ? saved.keywordsUpdatedAt : '',
  };
}

export function saveKeywordRules(rules: KeywordRules): void {
  writeJson(KEYS.keywordRules, rules);
}

// Platforms
export function loadPlatforms(): PlatformLink[] {
  const saved = readJson<PlatformLink[] | null>(KEYS.platforms, null);
  if (saved && Array.isArray(saved) && saved.length > 0) {
    const seenDomains = new Set(saved.map((p) => String(p.domain || '').toLowerCase()));
    const missing = DEFAULT_PLATFORM_LINKS.filter(
      (d) => !seenDomains.has(d.domain.toLowerCase())
    );
    if (missing.length > 0) {
      const merged = [...saved, ...missing];
      writeJson(KEYS.platforms, merged);
      return merged;
    }
    return saved;
  }
  writeJson(KEYS.platforms, DEFAULT_PLATFORM_LINKS);
  return DEFAULT_PLATFORM_LINKS;
}

export function savePlatforms(list: PlatformLink[]): void {
  writeJson(KEYS.platforms, list);
}

// Feed config
export function loadFeedConfig(): FeedConfig {
  return readJson<FeedConfig>(KEYS.feedConfig, {
    feedUrl: '',
    runLogUrl: '',
    greenhouseBoards: 'stripe,figma,databricks,vercel,anthropic',
    leverBoards: 'scaleai,palantir,spotify',
    lastSyncedAt: '',
  });
}

export function saveFeedConfig(cfg: FeedConfig): void {
  writeJson(KEYS.feedConfig, cfg);
}

// Run log
export function loadRunLog(): RunLogData | null {
  return readJson<RunLogData | null>(KEYS.runLog, null);
}

export function saveRunLog(log: RunLogData): void {
  writeJson(KEYS.runLog, log);
}

// Daily Gemini API counter
export function loadGeminiUsage(): GeminiUsageDaily {
  const today = todayIso();
  const stored = readJson<GeminiUsageDaily | null>(KEYS.geminiUsage, null);
  if (stored && stored.date === today) return stored;
  const fresh: GeminiUsageDaily = {
    date: today,
    count: 0,
    gmailCalls: 0,
    tailorCalls: 0,
    searchCalls: 0,
  };
  writeJson(KEYS.geminiUsage, fresh);
  return fresh;
}

export function incrementGeminiUsage(
  kind: 'gmail' | 'tailor' | 'search',
  amount = 1
): GeminiUsageDaily {
  const cur = loadGeminiUsage();
  const next: GeminiUsageDaily = {
    ...cur,
    count: cur.count + amount,
    gmailCalls: cur.gmailCalls + (kind === 'gmail' ? amount : 0),
    tailorCalls: cur.tailorCalls + (kind === 'tailor' ? amount : 0),
    searchCalls: cur.searchCalls + (kind === 'search' ? amount : 0),
  };
  writeJson(KEYS.geminiUsage, next);
  return next;
}

export function saveGeminiUsage(usage: GeminiUsageDaily): void {
  writeJson(KEYS.geminiUsage, usage);
}

export function resetGeminiUsage(): GeminiUsageDaily {
  const fresh: GeminiUsageDaily = {
    date: todayIso(),
    count: 0,
    gmailCalls: 0,
    tailorCalls: 0,
    searchCalls: 0,
  };
  writeJson(KEYS.geminiUsage, fresh);
  return fresh;
}

// Local-only API Key Pool (never sent to ApplyDesk backend server)
export function loadApiKeys(): ApiKeyEntry[] {
  const raw = readJson<ApiKeyEntry[]>(KEYS.apiKeys, []);
  if (!Array.isArray(raw)) return [];
  const today = todayIso();
  const now = Date.now();
  let mutated = false;

  const normalized = raw.map((item) => {
    let next = { ...item };
    if (next.usageDate !== today) {
      next.usageDate = today;
      next.requestsToday = 0;
      mutated = true;
    }
    if (next.status === 'cooldown' && next.cooldownUntil && next.cooldownUntil <= now) {
      next.status = 'active';
      next.cooldownUntil = null;
      next.lastError = '';
      mutated = true;
    }
    return next;
  });

  if (mutated) writeJson(KEYS.apiKeys, normalized);
  return normalized;
}

export function saveApiKeys(keys: ApiKeyEntry[]): void {
  writeJson(KEYS.apiKeys, keys);
}

// Key rotation / failover switch events
export function loadKeySwitches(): KeySwitchEvent[] {
  const raw = readJson<KeySwitchEvent[]>(KEYS.keySwitches, []);
  return Array.isArray(raw) ? raw : [];
}

export function saveKeySwitches(events: KeySwitchEvent[]): void {
  writeJson(KEYS.keySwitches, events.slice(0, 100));
}

// Normalize imported jobs.json payloads (accepts flexible schema from GitHub Actions scripts)
export function parseJobsFeedPayload(raw: unknown): {
  needsAction: NeedsActionRow[];
  applied: AppliedRow[];
  runLog: RunLogData | null;
} {
  const needsAction: NeedsActionRow[] = [];
  const applied: AppliedRow[] = [];
  let runLog: RunLogData | null = null;

  const toTrack = (val: unknown, title: string, summary = '') =>
    normalizeTrack(val, title, summary);

  const toStatus = (val: unknown) => {
    const s = String(val || '').trim().toLowerCase();
    if (s === 'assessment') return 'Assessment' as const;
    if (s === 'interview') return 'Interview' as const;
    if (s === 'offer' || s === 'accepted') return 'Offer' as const;
    if (s === 'rejected') return 'Rejected' as const;
    return 'Applied' as const;
  };

  const ingestItem = (item: Record<string, unknown>, idx: number) => {
    const company = String(item.company || item.institute || item.org || '').trim();
    const role = String(item.role || item.title || item.project || '').trim();
    if (!company && !role) return;
    const source = String(item.source || item.platform || 'Feed').trim();
    const rawPlatform = normalizeOpportunityUrl(item.platform_url || item.platformUrl || item.job_url);
    const rawDirect = normalizeOpportunityUrl(item.direct_url || item.directUrl || item.job_url_direct);
    const rawLegacy = normalizeOpportunityUrl(item.url || item.link || item.apply_url);

    let platformUrl = rawPlatform;
    let directUrl = rawDirect;
    if (!platformUrl && rawLegacy) {
      if (getKnownPlatformLabel(rawLegacy)) {
        platformUrl = rawLegacy;
      } else if (!directUrl) {
        directUrl = rawLegacy;
      }
    }
    const url = platformUrl || directUrl || rawLegacy;
    const distinctDirect = directUrl && directUrl !== platformUrl ? directUrl : undefined;
    const linkStatusRaw = String(item.link_status || item.linkStatus || '').trim().toLowerCase();
    const linkStatus =
      linkStatusRaw === 'unverified_antibot'
        ? ('unverified_antibot' as const)
        : linkStatusRaw === 'verified'
          ? ('verified' as const)
          : undefined;
    const statusRaw = String(item.status || item.bucket || '').trim().toLowerCase();

    const location = String(item.location || item.city || item.place || '').trim().slice(0, 120);

    if (
      statusRaw === 'applied' ||
      statusRaw === 'auto_applied' ||
      statusRaw === 'auto-submitted' ||
      statusRaw === 'submitted' ||
      statusRaw === 'assessment' ||
      statusRaw === 'interview' ||
      statusRaw === 'offer' ||
      statusRaw === 'rejected'
    ) {
      applied.push({
        id: String(item.id || makeId(`imp_a_${idx}`)),
        source,
        company: company || 'Unknown',
        role: role || 'Role',
        category: normalizeTrack(item.category || item.track, role, String(item.notes || item.reason || '')),
        location,
        dateApplied: String(item.dateApplied || item.date_applied || item.date || todayIso()).slice(0, 10),
        status: toStatus(statusRaw),
        url,
        platformUrl: platformUrl || undefined,
        directUrl: distinctDirect,
        linkStatus,
        notes: String(item.notes || item.reason || '').slice(0, 300),
        origin: 'auto',
      });
    } else {
      const summary = String(item.summary || item.description || '').slice(0, 500);
      const candidate: NeedsActionRow = {
        id: String(item.id || makeId(`imp_n_${idx}`)),
        source,
        company: company || 'Unknown',
        role: role || 'Role',
        track: toTrack(item.track || item.category, role, summary),
        location,
        deadlineOrPosted: String(
          item.deadlineOrPosted || item.deadline || item.posted || item.date || ''
        ).slice(0, 40),
        url,
        platformUrl: platformUrl || undefined,
        directUrl: distinctDirect,
        linkStatus,
        reason: String(item.reason || item.blocker || '').slice(0, 160),
        summary,
      };
      if (!isInvalidFeedOpportunity(candidate)) {
        needsAction.push(candidate);
      }
    }
  };

  if (Array.isArray(raw)) {
    raw.forEach((it, idx) => {
      if (it && typeof it === 'object') ingestItem(it as Record<string, unknown>, idx);
    });
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.needs_action)) {
      obj.needs_action.forEach((it, i) => {
        if (it && typeof it === 'object') ingestItem({ ...(it as Record<string, unknown>), bucket: 'needs_action' }, i);
      });
    }
    if (Array.isArray(obj.needsAction)) {
      obj.needsAction.forEach((it, i) => {
        if (it && typeof it === 'object') ingestItem({ ...(it as Record<string, unknown>), bucket: 'needs_action' }, i);
      });
    }
    if (Array.isArray(obj.applied)) {
      obj.applied.forEach((it, i) => {
        if (it && typeof it === 'object') ingestItem({ status: 'applied', ...(it as Record<string, unknown>) }, i);
      });
    }
    if (Array.isArray(obj.jobs)) {
      obj.jobs.forEach((it, i) => {
        if (it && typeof it === 'object') ingestItem(it as Record<string, unknown>, i);
      });
    }
    if (obj.run_log && typeof obj.run_log === 'object') {
      runLog = normalizeRunLog(obj.run_log, 'jobs.json feed');
    } else if (obj.runLog && typeof obj.runLog === 'object') {
      runLog = normalizeRunLog(obj.runLog, 'jobs.json feed');
    } else if (Array.isArray(obj.platforms)) {
      runLog = normalizeRunLog(obj, 'run_log.json');
    }
  }

  return { needsAction, applied, runLog };
}

export function normalizeRunLog(raw: unknown, sourceLabel = 'Imported JSON'): RunLogData {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawPlats = Array.isArray(obj.platforms) ? obj.platforms : [];
  const rawBlocked = Array.isArray(obj.blockedEvents)
    ? obj.blockedEvents
    : Array.isArray(obj.blocked_events)
      ? obj.blocked_events
      : Array.isArray(obj.skipped_sites)
        ? obj.skipped_sites
        : [];
  const rawSkippedOrBlocked = Array.isArray(obj.skipped_or_blocked)
    ? obj.skipped_or_blocked
    : Array.isArray(obj.skippedOrBlocked)
      ? obj.skippedOrBlocked
      : rawBlocked;

  const mapEvent = (b: unknown) => {
    const rec = typeof b === 'string' ? { site: b, reason: 'Blocked / skipped' } : (b as Record<string, unknown>);
    return {
      timestamp: String(rec.timestamp || rec.time || obj.runDate || todayIso()),
      site: String(rec.site || rec.platform || rec.url || 'Unknown'),
      url: typeof rec.url === 'string' ? rec.url : undefined,
      statusCode: typeof rec.statusCode === 'number' ? rec.statusCode : undefined,
      reason: String(rec.reason || rec.error || 'Skipped'),
    };
  };

  const numOrUndef = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;

  return {
    runDate: String(obj.runDate || obj.run_date || obj.date || todayIso()).slice(0, 32),
    updatedAt: String(obj.updatedAt || obj.updated_at || obj.timestamp || '').slice(0, 40) || undefined,
    sourceLabel: String(obj.sourceLabel || sourceLabel),
    newlyAdded: numOrUndef(obj.newlyAdded),
    totalScanned: numOrUndef(obj.totalScanned),
    totalStored: numOrUndef(obj.totalStored),
    totalSkipped: numOrUndef(obj.totalSkipped),
    droppedBroken: numOrUndef(obj.droppedBroken),
    droppedClosed: numOrUndef(obj.droppedClosed),
    droppedExcluded: numOrUndef(obj.droppedExcluded ?? obj.excludedCount),
    deduplicatedCount: numOrUndef(obj.deduplicatedCount),
    blockedByAntiBot: numOrUndef(obj.blockedByAntiBot),
    platforms: rawPlats.map((p) => {
      const rec = p as Record<string, unknown>;
      return {
        platform: String(rec.platform || rec.name || 'Unknown'),
        scanned: Number(rec.scanned || rec.total || 0),
        autoSubmitted: Number(rec.autoSubmitted || rec.auto_submitted || rec.submitted || 0),
        needsAction: Number(rec.needsAction || rec.needs_action || 0),
        skipped: Number(rec.skipped || rec.blocked || 0),
        notes: String(rec.notes || ''),
      };
    }),
    blockedEvents: rawBlocked.map(mapEvent),
    skippedOrBlocked: rawSkippedOrBlocked.map(mapEvent),
    notes: String(obj.notes || ''),
  };
}

// Explicit user-triggered sample dataset so user can preview the exact jobs.json + run_log.json format
export function buildDemoDataset(): {
  needsAction: NeedsActionRow[];
  applied: AppliedRow[];
  runLog: RunLogData;
} {
  const d = todayIso();
  return {
    needsAction: [
      {
        id: 'demo_n1',
        source: 'IIT Bombay',
        company: 'IIT Bombay — CS Department',
        role: 'Summer Research Internship (AI / NLP)',
        track: 'Research',
        location: 'Mumbai, India',
        deadlineOrPosted: 'Deadline 2027-02-15',
        url: 'https://www.cse.iitb.ac.in/',
        reason: 'Custom institute form + SOP upload',
        summary: 'Sample entry — replace with your live jobs.json feed or Free Public Search.',
      },
      {
        id: 'demo_n2',
        source: 'Internshala',
        company: 'Example AI Labs',
        role: 'ML Engineering Intern',
        track: 'Intern',
        location: 'Remote',
        deadlineOrPosted: `Posted ${d}`,
        url: 'https://internshala.com/',
        reason: 'Login wall / CAPTCHA',
        summary: 'Sample entry demonstrating Needs Action workflow.',
      },
      {
        id: 'demo_n3',
        source: 'Greenhouse',
        company: 'Example Systems Inc.',
        role: 'Software Engineer (New Grad)',
        track: 'Job',
        location: 'Bengaluru, India',
        deadlineOrPosted: `Posted ${d}`,
        url: 'https://boards.greenhouse.io/',
        reason: 'Custom screening question',
        summary: 'Sample entry — use Copy Autofill Packet + Extension or Tailor Note.',
      },
      {
        id: 'demo_n4',
        source: 'Devpost',
        company: 'Example AI Buildathon',
        role: 'Global AI Agents Hackathon',
        track: 'Hackathon',
        location: 'Online',
        deadlineOrPosted: `Window ${d}`,
        url: 'https://devpost.com/',
        reason: 'Online · Hackathon',
        summary: 'Sample hackathon entry demonstrating the 4-track filter.',
      },
    ],
    applied: [
      {
        id: 'demo_a1',
        source: 'Lever',
        company: 'Sample Cloud Co.',
        role: 'SDE Intern',
        category: 'Intern',
        location: 'Remote',
        dateApplied: d,
        status: 'Applied',
        url: 'https://jobs.lever.co/',
        notes: 'Demo row — remove or replace with your own applications.',
        origin: 'auto',
      },
    ],
    runLog: {
      runDate: d,
      updatedAt: new Date().toISOString(),
      sourceLabel: 'Demo run_log.json',
      platforms: [
        { platform: 'Greenhouse', scanned: 24, autoSubmitted: 1, needsAction: 3, skipped: 0, notes: 'Public JSON API' },
        { platform: 'Lever', scanned: 12, autoSubmitted: 0, needsAction: 2, skipped: 0, notes: 'Public JSON API' },
        { platform: 'RemoteOK', scanned: 18, autoSubmitted: 0, needsAction: 1, skipped: 0, notes: 'Public JSON API' },
        { platform: 'Internshala', scanned: 10, autoSubmitted: 0, needsAction: 2, skipped: 4, notes: 'Login required' },
        { platform: 'LinkedIn', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: 'Blocked / CAPTCHA' },
      ],
      blockedEvents: [
        { timestamp: `${d} 09:00`, site: 'linkedin.com', reason: 'CAPTCHA / auth wall skipped' },
        { timestamp: `${d} 09:02`, site: 'internshala.com', reason: 'Session login required for submit' },
      ],
      notes: 'Sample run_log.json loaded locally (0 Gemini calls used).',
    },
  };
}
