import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SEARCH_MODEL = 'gemini-helium';
const FAST_MODEL = 'gemini-3.5-flash-lite';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface InteractionResult {
  output_text?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429');
}

function getApiErrorStatus(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return { status: 403, message: 'Gemini API permission denied. Check GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (isRateLimitError(err)) {
    return {
      status: 429,
      message: 'Gemini API quota reached (429). Wait a minute or switch to a billing-enabled key.',
    };
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('400')) {
    return { status: 400, message: `Invalid request or API key: ${msg.slice(0, 180)}` };
  }
  return { status: 500, message: msg.slice(0, 260) || 'Unexpected server error.' };
}

function safeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const low = trimmed.toLowerCase();
  if (low === 'nan' || low === 'none' || low === 'nat' || low === 'null' || low === 'undefined') return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
    if (parsed.hostname.toLowerCase().includes('linkedin.com')) {
      const m = parsed.pathname.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})(?:\/|$)/);
      if (m?.[1]) return `https://www.linkedin.com/jobs/view/${m[1]}/`;
      const qId = parsed.searchParams.get('currentJobId') || parsed.searchParams.get('jobId') || '';
      if (/^\d{6,}$/.test(qId.trim())) return `https://www.linkedin.com/jobs/view/${qId.trim()}/`;
    }
    const strip = ['ref', 'refid', 'trk', 'trackingid', 'source', 'gclid', 'fbclid'];
    const del: string[] = [];
    parsed.searchParams.forEach((_v, k) => {
      const kl = k.toLowerCase();
      if (kl.startsWith('utm_') || strip.includes(kl)) del.push(k);
    });
    for (const k of del) parsed.searchParams.delete(k);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const h = parsed.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h.endsWith('.local') ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
      h === '169.254.169.254'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function extractJsonBlock<T>(text: string, fallback: T): T {
  const trimmed = (text || '').trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue
      }
    }
    const objStart = trimmed.indexOf('{');
    const objEnd = trimmed.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(trimmed.slice(objStart, objEnd + 1)) as T;
      } catch {
        // continue
      }
    }
    const arrStart = trimmed.indexOf('[');
    const arrEnd = trimmed.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(trimmed.slice(arrStart, arrEnd + 1)) as T;
      } catch {
        // continue
      }
    }
    return fallback;
  }
}

type CanonicalTrack = 'Intern' | 'Job' | 'Research' | 'Hackathon';

function inferTrack(title: string, summary = ''): CanonicalTrack {
  const titleLow = title.toLowerCase();
  const t = `${title} ${summary}`.toLowerCase();
  if (
    /\b(hackathon|buildathon|ideathon|datathon|codefest|makeathon|competition|mlh|devpost|devfolio|unstop)\b/.test(
      t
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
  if (/\b(research|fellowship|srip|surp|summer research|undergraduate research)\b/.test(t)) {
    return 'Research';
  }
  if (/\b(intern|internship)\b/.test(t)) {
    return 'Intern';
  }
  return 'Job';
}

const DEFAULT_SERVER_EXCLUDES = [
  'phd',
  'ph.d',
  'postdoc',
  'faculty',
  'professor',
  'senior',
  'staff',
  'principal',
  '5+ years',
  '3+ years',
  'security clearance',
  'us citizens only',
];

function parseKeywordList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 60);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 60);
  }
  return [];
}

function matchesAnyKeyword(text: string, keywords: string[]): boolean {
  if (!keywords.length) return false;
  const hay = text.toLowerCase();
  return keywords.some((kw) => hay.includes(kw));
}

function matchesQuery(text: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const hay = text.toLowerCase();
  return tokens.some((tok) => hay.includes(tok));
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 8000,
  noCache = false
): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'User-Agent': 'ApplyDesk-Personal/2.0' };
    if (noCache) {
      headers['Cache-Control'] = 'no-cache, no-store';
      headers['Pragma'] = 'no-cache';
    }
    const res = await fetch(url, {
      signal: controller.signal,
      headers,
      ...(noCache ? { cache: 'no-store' as const } : {}),
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

const app = express();
app.use(express.json({ limit: '4mb' }));

function requireApiKey(res: express.Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
    return false;
  }
  return true;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// 1. FREE Public JSON Job Search (0 Gemini API tokens!)
// Aggregates RemoteOK, Arbeitnow, Greenhouse public boards, and Lever public boards
app.post('/api/jobs/public-search', async (req, res) => {
  const query = String(req.body?.query || '').trim();
  const greenhouseRaw = String(req.body?.greenhouseBoards || 'stripe,figma,databricks,vercel,anthropic');
  const leverRaw = String(req.body?.leverBoards || 'scaleai,palantir,spotify');
  const includeKeywords = parseKeywordList(req.body?.includeKeywords);
  const excludeKeywords =
    req.body?.excludeKeywords === undefined
      ? DEFAULT_SERVER_EXCLUDES
      : parseKeywordList(req.body?.excludeKeywords);
  let excludedCount = 0;

  const tokens = query
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const allowByKeywords = (text: string): boolean => {
    if (excludeKeywords.length > 0 && matchesAnyKeyword(text, excludeKeywords)) {
      excludedCount++;
      return false;
    }
    if (includeKeywords.length > 0 && tokens.length === 0 && !matchesAnyKeyword(text, includeKeywords)) {
      return false;
    }
    return true;
  };

  const ghSlugs = greenhouseRaw
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
    .filter(Boolean)
    .slice(0, 8);
  const leverSlugs = leverRaw
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
    .filter(Boolean)
    .slice(0, 6);

  const jobs: Array<{
    id: string;
    source: string;
    company: string;
    role: string;
    track: CanonicalTrack;
    location?: string;
    deadlineOrPosted: string;
    url: string;
    reason: string;
    summary: string;
  }> = [];

  const runLogPlatforms: Array<{
    platform: string;
    scanned: number;
    autoSubmitted: number;
    needsAction: number;
    skipped: number;
    notes: string;
  }> = [];
  const blockedEvents: Array<{ timestamp: string; site: string; reason: string }> = [];
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

  // RemoteOK
  const rokTask = fetchJsonWithTimeout('https://remoteok.com/api');
  // Arbeitnow
  const arbTask = fetchJsonWithTimeout('https://www.arbeitnow.com/api/job-board-api');
  // Greenhouse boards
  const ghTasks = ghSlugs.map((slug) =>
    fetchJsonWithTimeout(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`).then((r) => ({ slug, r }))
  );
  // Lever boards
  const lvTasks = leverSlugs.map((slug) =>
    fetchJsonWithTimeout(`https://api.lever.co/v0/postings/${slug}?mode=json`).then((r) => ({ slug, r }))
  );

  const [rokRes, arbRes, ghResults, lvResults] = await Promise.all([
    rokTask,
    arbTask,
    Promise.all(ghTasks),
    Promise.all(lvTasks),
  ]);

  // Process RemoteOK
  if (rokRes.ok && Array.isArray(rokRes.data)) {
    const items = rokRes.data.slice(1).filter((it: any) => it && typeof it === 'object' && it.position);
    let matched = 0;
    for (const it of items) {
      const text = `${it.position} ${it.company || ''} ${Array.isArray(it.tags) ? it.tags.join(' ') : ''}`;
      if (!matchesQuery(text, tokens) && (includeKeywords.length === 0 || !matchesAnyKeyword(text, includeKeywords))) continue;
      if (!allowByKeywords(text)) continue;
      if (matched >= 15) break;
      const role = String(it.position).slice(0, 160);
      const company = String(it.company || 'Unknown').slice(0, 120);
      const summary = Array.isArray(it.tags) ? it.tags.slice(0, 6).join(', ') : '';
      jobs.push({
        id: `rok_${it.id || matched}`,
        source: 'RemoteOK',
        company,
        role,
        track: inferTrack(role, summary),
        location: String(it.location || 'Remote').trim().slice(0, 120) || 'Remote',
        deadlineOrPosted: String(it.date || '').slice(0, 10) || 'Recent',
        url: safeUrl(it.apply_url || it.url),
        reason: 'External form',
        summary,
      });
      matched++;
    }
    runLogPlatforms.push({
      platform: 'RemoteOK',
      scanned: items.length,
      autoSubmitted: 0,
      needsAction: matched,
      skipped: 0,
      notes: 'Public JSON API (0 Gemini)',
    });
  } else {
    runLogPlatforms.push({
      platform: 'RemoteOK',
      scanned: 0,
      autoSubmitted: 0,
      needsAction: 0,
      skipped: 1,
      notes: rokRes.status ? `HTTP ${rokRes.status}` : 'Timeout / blocked',
    });
    blockedEvents.push({
      timestamp: stamp,
      site: 'remoteok.com/api',
      reason: rokRes.status === 429 ? '429 Rate Limit' : `HTTP ${rokRes.status || 'Network error'}`,
    });
  }

  // Process Arbeitnow
  if (arbRes.ok && Array.isArray(arbRes.data?.data)) {
    const items = arbRes.data.data;
    let matched = 0;
    for (const it of items) {
      const text = `${it.title || ''} ${it.company_name || ''} ${Array.isArray(it.tags) ? it.tags.join(' ') : ''}`;
      if (!matchesQuery(text, tokens) && (includeKeywords.length === 0 || !matchesAnyKeyword(text, includeKeywords))) continue;
      if (!allowByKeywords(text)) continue;
      if (matched >= 15) break;
      const role = String(it.title || '').slice(0, 160);
      const summary = Array.isArray(it.tags) ? it.tags.slice(0, 6).join(', ') : '';
      const posted = it.created_at ? new Date(Number(it.created_at) * 1000).toISOString().slice(0, 10) : 'Recent';
      const locLabel = it.remote
        ? (it.location ? `${it.location} (Remote)` : 'Remote')
        : String(it.location || '').trim();
      jobs.push({
        id: `arb_${it.slug || matched}`,
        source: 'Arbeitnow',
        company: String(it.company_name || 'Unknown').slice(0, 120),
        role,
        track: inferTrack(role, summary),
        location: locLabel.slice(0, 120),
        deadlineOrPosted: posted,
        url: safeUrl(it.url),
        reason: 'External form',
        summary: `${it.location || ''}${it.remote ? ' · Remote' : ''}`.trim(),
      });
      matched++;
    }
    runLogPlatforms.push({
      platform: 'Arbeitnow',
      scanned: items.length,
      autoSubmitted: 0,
      needsAction: matched,
      skipped: 0,
      notes: 'Public JSON API (0 Gemini)',
    });
  } else {
    runLogPlatforms.push({
      platform: 'Arbeitnow',
      scanned: 0,
      autoSubmitted: 0,
      needsAction: 0,
      skipped: 1,
      notes: arbRes.status ? `HTTP ${arbRes.status}` : 'Timeout / blocked',
    });
    blockedEvents.push({
      timestamp: stamp,
      site: 'arbeitnow.com/api',
      reason: arbRes.status === 429 ? '429 Rate Limit' : `HTTP ${arbRes.status || 'Network error'}`,
    });
  }

  // Process Greenhouse
  let ghScanned = 0;
  let ghMatched = 0;
  let ghSkipped = 0;
  for (const { slug, r } of ghResults) {
    if (r.ok && Array.isArray(r.data?.jobs)) {
      ghScanned += r.data.jobs.length;
      let boardCount = 0;
      for (const it of r.data.jobs) {
        const locName = String(it.location?.name || '');
        const text = `${it.title || ''} ${slug} ${locName}`;
        if (!matchesQuery(text, tokens) && (includeKeywords.length === 0 || !matchesAnyKeyword(text, includeKeywords))) continue;
        if (!allowByKeywords(text)) continue;
        if (boardCount >= 5) break;
        const role = String(it.title || '').slice(0, 160);
        const company = slug.charAt(0).toUpperCase() + slug.slice(1);
        jobs.push({
          id: `gh_${slug}_${it.id}`,
          source: 'Greenhouse',
          company,
          role,
          track: inferTrack(role, locName),
          location: locName.slice(0, 120),
          deadlineOrPosted: String(it.updated_at || '').slice(0, 10) || 'Open',
          url: safeUrl(it.absolute_url),
          reason: '',
          summary: locName,
        });
        boardCount++;
        ghMatched++;
      }
    } else {
      ghSkipped++;
      blockedEvents.push({
        timestamp: stamp,
        site: `boards-api.greenhouse.io/${slug}`,
        reason: r.status === 429 ? '429 Rate Limit' : `HTTP ${r.status || 'Not found'}`,
      });
    }
  }
  runLogPlatforms.push({
    platform: 'Greenhouse',
    scanned: ghScanned,
    autoSubmitted: 0,
    needsAction: ghMatched,
    skipped: ghSkipped,
    notes: `${ghSlugs.length} board(s) queried (0 Gemini)`,
  });

  // Process Lever
  let lvScanned = 0;
  let lvMatched = 0;
  let lvSkipped = 0;
  for (const { slug, r } of lvResults) {
    if (r.ok && Array.isArray(r.data)) {
      lvScanned += r.data.length;
      let boardCount = 0;
      for (const it of r.data) {
        const locName = String(it.categories?.location || '');
        const team = String(it.categories?.team || '');
        const text = `${it.text || ''} ${slug} ${team} ${locName}`;
        if (!matchesQuery(text, tokens) && (includeKeywords.length === 0 || !matchesAnyKeyword(text, includeKeywords))) continue;
        if (!allowByKeywords(text)) continue;
        if (boardCount >= 5) break;
        const role = String(it.text || '').slice(0, 160);
        const company = slug.charAt(0).toUpperCase() + slug.slice(1);
        const posted = it.createdAt ? new Date(Number(it.createdAt)).toISOString().slice(0, 10) : 'Open';
        jobs.push({
          id: `lv_${slug}_${it.id}`,
          source: 'Lever',
          company,
          role,
          track: inferTrack(role, team),
          location: locName.slice(0, 120),
          deadlineOrPosted: posted,
          url: safeUrl(it.hostedUrl || it.applyUrl),
          reason: '',
          summary: [team, locName].filter(Boolean).join(' · '),
        });
        boardCount++;
        lvMatched++;
      }
    } else {
      lvSkipped++;
      blockedEvents.push({
        timestamp: stamp,
        site: `api.lever.co/${slug}`,
        reason: r.status === 429 ? '429 Rate Limit' : `HTTP ${r.status || 'Not found'}`,
      });
    }
  }
  runLogPlatforms.push({
    platform: 'Lever',
    scanned: lvScanned,
    autoSubmitted: 0,
    needsAction: lvMatched,
    skipped: lvSkipped,
    notes: `${leverSlugs.length} board(s) queried (0 Gemini)`,
  });

  res.json({
    jobs,
    runLogPlatforms,
    blockedEvents,
    excludedCount,
    includeCount: includeKeywords.length,
    excludeCount: excludeKeywords.length,
    geminiCallsUsed: 0,
  });
});

// 2. Safe proxy to fetch user's background jobs.json / run_log.json URL (avoids CORS issues)
app.post('/api/jobs/feed-proxy', async (req, res) => {
  const url = String(req.body?.url || '').trim();
  const bustCache = Boolean(req.body?.bustCache);
  if (!url || !isPublicHttpsUrl(url)) {
    res.status(400).json({ error: 'Provide a valid public http(s) URL (e.g. raw GitHub JSON link).' });
    return;
  }
  let targetUrl = url;
  if (bustCache) {
    try {
      const parsed = new URL(url);
      parsed.searchParams.set('_ts', String(Date.now()));
      targetUrl = parsed.toString();
    } catch {
      targetUrl = url;
    }
  }
  const result = await fetchJsonWithTimeout(targetUrl, 10000, bustCache);
  if (!result.ok || result.data === null) {
    res.status(502).json({
      error: result.status
        ? `Feed returned HTTP ${result.status}. Confirm the link is publicly readable JSON.`
        : 'Could not reach the feed URL (timeout or invalid JSON).',
    });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(result.data);
});

// 2b. Default shared feed for any visitor (even signed out / no resume / empty localStorage).
// Reads DEFAULT_JOBS_FEED_URL from server env if set, otherwise falls back to committed jobs.json / run_log.json / gmail_updates.json.
function readLocalJsonFile(fileName: string): unknown | null {
  try {
    const filePath = path.resolve(__dirname, fileName);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

app.get('/api/jobs/default-feed', async (_req, res) => {
  const configuredFeedUrl = String(process.env.DEFAULT_JOBS_FEED_URL || '').trim();
  const configuredRunLogUrl = String(process.env.DEFAULT_RUN_LOG_URL || '').trim();
  res.setHeader('Cache-Control', 'no-store');

  if (configuredFeedUrl && isPublicHttpsUrl(configuredFeedUrl)) {
    const addBust = (u: string) => {
      try {
        const parsed = new URL(u);
        parsed.searchParams.set('_ts', String(Date.now()));
        return parsed.toString();
      } catch {
        return u;
      }
    };
    const deriveSibling = (base: string, file: string) => {
      const next = base.replace(/[^/?#]+(?=[?#]|$)/, file);
      return next && next !== base ? next : '';
    };
    const runLogUrl = configuredRunLogUrl && isPublicHttpsUrl(configuredRunLogUrl)
      ? configuredRunLogUrl
      : deriveSibling(configuredFeedUrl, 'run_log.json');
    const gmailUrl = deriveSibling(configuredFeedUrl, 'gmail_updates.json');

    const [jobsRes, logRes, gmailRes] = await Promise.all([
      fetchJsonWithTimeout(addBust(configuredFeedUrl), 10000, true),
      runLogUrl ? fetchJsonWithTimeout(addBust(runLogUrl), 10000, true) : Promise.resolve({ ok: false, status: 0, data: null }),
      gmailUrl ? fetchJsonWithTimeout(addBust(gmailUrl), 10000, true) : Promise.resolve({ ok: false, status: 0, data: null }),
    ]);

    if (jobsRes.ok && jobsRes.data !== null) {
      res.json({
        source: 'github',
        feedUrl: configuredFeedUrl,
        runLogUrl,
        jobs: jobsRes.data,
        runLog: logRes.ok ? logRes.data : readLocalJsonFile('run_log.json'),
        gmailUpdates: gmailRes.ok ? gmailRes.data : readLocalJsonFile('gmail_updates.json'),
      });
      return;
    }
  }

  const jobs = readLocalJsonFile('jobs.json');
  const runLog = readLocalJsonFile('run_log.json');
  const gmailUpdates = readLocalJsonFile('gmail_updates.json');
  if (!jobs && !runLog) {
    res.status(404).json({ error: 'No default feed files found in repository yet.' });
    return;
  }
  res.json({
    source: 'repo',
    feedUrl: '',
    runLogUrl: '',
    jobs,
    runLog,
    gmailUpdates,
  });
});

// 2c. Live Direct Multi-Source Web Scraper (0 Gemini tokens!)
// Actually scrapes public job APIs, hackathon platforms, Internshala HTML, MLH Inertia JSON,
// Google News RSS, and 14 curated/gov/startup portals live, streaming real-time NDJSON progress
// directly to the frontend and immediately returning fresh jobs + Run Log + Gmail updates.
const LIVE_BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const LIVE_DEFAULT_GH = ['stripe', 'figma', 'databricks', 'vercel', 'anthropic', 'scaleai'];
const LIVE_DEFAULT_LV = ['palantir', 'spotify'];

const LIVE_TECH_RE =
  /\b(ai|ml|machine learning|deep learning|nlp|llm|computer vision|data scien|sde|software|backend|frontend|full[- ]?stack|developer|engineer|systems|cloud|devops|android|ios|research|computer science|cs|algorithms|distributed|security|pytorch|tensorflow|genai|coding|hackathon)\b/i;
const LIVE_INTERN_RE =
  /\b(intern|interns|internship|summer research|research fellow|fellowship|student researcher|apprentice|apprenticeship|co-op|coop|trainee|trainees)\b/i;
const LIVE_RESEARCH_RE =
  /\b(research|fellowship|srip|surp|lab|iit|iisc|nit|iiit|paper|thesis|summer research|visiting student|student researcher|undergraduate research|ml researcher)\b/i;
const LIVE_ENTRY_RE =
  /\b(entry[- ]?level|new grad|graduate|junior|jr\.?|associate|fresher|sde[- ]?1|sde[- ]?i|0[- ]2 years)\b/i;
const LIVE_LOC_ALLOW_RE =
  /\b(india|remote|worldwide|anywhere|global|online|virtual|digital|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram|chennai|kolkata|apac|work from home|wfh)\b/i;
const LIVE_OPP_HINT_RE =
  /\b(intern|internship|hiring|job|role|fellowship|apprenticeship|opening|engineer|developer|analyst|scientist|trainee|pmis|careers?|hackathon)\b/i;

const LIVE_INTERNSHALA_URLS: Array<[string, CanonicalTrack, string]> = [
  ['https://internshala.com/internships/computer-science-internship/', 'Intern', 'CS Internships'],
  ['https://internshala.com/internships/machine-learning-internship/', 'Intern', 'ML Internships'],
  ['https://internshala.com/internships/software-development-internship/', 'Intern', 'Software Internships'],
];

const LIVE_RSS_QUERIES: Array<[string, CanonicalTrack, string]> = [
  ['"AI/ML internship" OR "machine learning internship"', 'Intern', 'AI/ML Internships'],
  ['"software engineering internship" OR "SDE internship"', 'Intern', 'SDE Internships'],
  ['"computer science research internship" OR "undergraduate research fellowship"', 'Research', 'CS Research Fellowships'],
  ['"software engineer" OR "AI engineer" entry level', 'Job', 'Entry-Level Jobs'],
];

const LIVE_PORTAL_SOURCES: Array<{
  label: string;
  domain: string;
  query: string;
  defaultCat: CanonicalTrack;
  requireTech: boolean;
}> = [
  { label: 'AICTE Internship', domain: 'aicte-india.org', query: 'site:aicte-india.org (internship OR intern OR stipend)', defaultCat: 'Intern', requireTech: false },
  { label: 'PM Internship Scheme', domain: 'mca.gov.in', query: 'site:mca.gov.in ("PM Internship" OR internship OR PMIS)', defaultCat: 'Intern', requireTech: false },
  { label: 'Wellfound', domain: 'wellfound.com', query: 'site:wellfound.com (intern OR software OR engineer OR developer OR AI OR ML)', defaultCat: 'Job', requireTech: true },
  { label: 'Prosple India', domain: 'prosple.com', query: 'site:prosple.com (India OR remote) (intern OR graduate OR software OR data)', defaultCat: 'Intern', requireTech: true },
  { label: 'Cuvette', domain: 'cuvette.tech', query: 'site:cuvette.tech (internship OR intern OR job OR software OR developer)', defaultCat: 'Intern', requireTech: false },
  { label: 'MyInternships.in', domain: 'myinternships.in', query: 'site:myinternships.in (internship OR intern OR software OR AI OR data)', defaultCat: 'Intern', requireTech: false },
  { label: 'Skill India Digital', domain: 'skillindiadigital.gov.in', query: 'site:skillindiadigital.gov.in (internship OR apprenticeship OR software OR IT)', defaultCat: 'Intern', requireTech: false },
  { label: 'Digital India (MeitY)', domain: 'meity.gov.in', query: 'site:meity.gov.in (internship OR "Digital India Internship" OR fellowship)', defaultCat: 'Intern', requireTech: false },
  { label: 'MEA Internship', domain: 'mea.gov.in', query: 'site:mea.gov.in (internship OR intern OR fellowship)', defaultCat: 'Intern', requireTech: false },
  { label: 'MoSPI Internship', domain: 'mospi.gov.in', query: 'site:mospi.gov.in (internship OR intern OR research)', defaultCat: 'Research', requireTech: false },
  { label: 'YC Work at a Startup', domain: 'workatastartup.com', query: 'site:workatastartup.com (intern OR software OR AI OR ML OR engineer)', defaultCat: 'Job', requireTech: true },
  { label: 'Cutshort', domain: 'cutshort.io', query: 'site:cutshort.io (intern OR software OR AI OR backend OR frontend OR fullstack)', defaultCat: 'Job', requireTech: true },
  { label: 'HelloIntern', domain: 'hellointern.in', query: 'site:hellointern.in (internship OR intern OR software OR tech OR data)', defaultCat: 'Intern', requireTech: false },
  { label: 'developersIndia', domain: 'developersindia.in', query: 'site:developersindia.in (job OR hiring OR intern OR software OR engineer)', defaultCat: 'Job', requireTech: false },
];

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function stripTags(input: string, limit = 320): string {
  return decodeHtmlEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function classifyLiveTrack(title: string, summary: string, fallback: CanonicalTrack): CanonicalTrack {
  const tl = title.toLowerCase();
  const hay = `${title} ${summary}`.toLowerCase();
  if (fallback === 'Hackathon' || /\b(hackathon|buildathon|ideathon|datathon|codefest|makeathon|mlh|devpost|devfolio)\b/.test(tl)) {
    return 'Hackathon';
  }
  if (LIVE_RESEARCH_RE.test(tl)) return 'Research';
  if (LIVE_INTERN_RE.test(tl)) return 'Intern';
  if (LIVE_RESEARCH_RE.test(hay)) return 'Research';
  if (LIVE_INTERN_RE.test(hay)) return 'Intern';
  return fallback;
}

function makeLiveJobId(source: string, company: string, role: string, url: string): string {
  const raw = `${source}|${company}|${role}|${url}`.toLowerCase().replace(/[^a-z0-9|]/g, '');
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `live_${(h >>> 0).toString(36)}_${raw.length.toString(36)}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8500
): Promise<{ ok: boolean; status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': LIVE_BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9',
        ...(init.headers || {}),
      },
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: '' };
  } finally {
    clearTimeout(timer);
  }
}

interface LiveRssEntry {
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  publisher: string;
}

function parseRssXml(xml: string, limit = 18): LiveRssEntry[] {
  const entries: LiveRssEntry[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null && entries.length < limit) {
    const block = m[1];
    const titleRaw = (block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const linkRaw = (block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '';
    const pubRaw = (block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
    const descRaw = (block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '';
    const srcRaw = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '';
    const publisher = stripTags(srcRaw, 100);
    let title = stripTags(titleRaw, 220);
    if (publisher && title.endsWith(` - ${publisher}`)) {
      title = title.slice(0, -(publisher.length + 3)).trim();
    }
    const link = decodeHtmlEntities(linkRaw).trim();
    if (!title || !link) continue;
    let pubDate = '';
    if (pubRaw) {
      const dt = new Date(decodeHtmlEntities(pubRaw).trim());
      if (!Number.isNaN(dt.getTime())) pubDate = dt.toISOString().slice(0, 10);
    }
    entries.push({
      title,
      link,
      pubDate,
      summary: stripTags(descRaw, 280),
      publisher,
    });
  }
  return entries;
}

let liveScanInProgress = false;

app.post('/api/scan/live', async (req, res) => {
  if (liveScanInProgress) {
    res.status(409).json({ error: 'A live scan is already running. Please wait a few seconds.' });
    return;
  }
  liveScanInProgress = true;

  const ghRaw = String(req.body?.greenhouseBoards || '');
  const lvRaw = String(req.body?.leverBoards || '');
  const ghSlugs = (ghRaw ? ghRaw.split(',') : LIVE_DEFAULT_GH)
    .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
    .filter((s) => s.length >= 2 && s.length <= 64)
    .slice(0, 10);
  const lvSlugs = (lvRaw ? lvRaw.split(',') : LIVE_DEFAULT_LV)
    .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
    .filter((s) => s.length >= 2 && s.length <= 64)
    .slice(0, 8);
  const finalGhSlugs = ghSlugs.length ? ghSlugs : LIVE_DEFAULT_GH;
  const finalLvSlugs = lvSlugs.length ? lvSlugs : LIVE_DEFAULT_LV;

  const includeKeywords = parseKeywordList(req.body?.includeKeywords);
  const excludeKeywords =
    req.body?.excludeKeywords === undefined
      ? DEFAULT_SERVER_EXCLUDES
      : parseKeywordList(req.body?.excludeKeywords);

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (payload: Record<string, unknown>) => {
    try {
      res.write(`${JSON.stringify(payload)}\n`);
    } catch {
      // client disconnected
    }
  };

  try {
    const TOTAL_STEPS = 8;
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    const todayStr = new Date().toISOString().slice(0, 10);

    let excludedCount = 0;
    let closedCount = 0;
    let antibotCount = 0;
    let dedupCount = 0;

    interface LiveJob {
      id: string;
      source: string;
      company: string;
      role: string;
      track: CanonicalTrack;
      location?: string;
      deadlineOrPosted: string;
      url: string;
      platform_url?: string;
      direct_url?: string;
      reason: string;
      summary: string;
      link_status?: string;
    }

    interface LivePlatformStat {
      platform: string;
      scanned: number;
      autoSubmitted: number;
      needsAction: number;
      skipped: number;
      notes: string;
    }

    const collected: LiveJob[] = [];
    const platforms: LivePlatformStat[] = [];
    const blockedEvents: Array<{ timestamp: string; site: string; statusCode?: number; reason: string }> = [];

    const passesRules = (title: string, summary: string, track: CanonicalTrack): boolean => {
      const hay = `${title} ${summary}`;
      if (excludeKeywords.length > 0 && matchesAnyKeyword(hay, excludeKeywords)) {
        excludedCount++;
        return false;
      }
      if (includeKeywords.length > 0 && track !== 'Hackathon' && !matchesAnyKeyword(hay, includeKeywords)) {
        return false;
      }
      return true;
    };

    const pushBlocked = (site: string, statusCode: number, reason: string) => {
      if (statusCode === 403 || statusCode === 429 || statusCode === 999) antibotCount++;
      blockedEvents.push({ timestamp: stamp, site, statusCode: statusCode || undefined, reason });
    };

    // STAGE 1: Greenhouse + Lever ATS boards
    sendEvent({
      type: 'progress',
      current: 1,
      total: TOTAL_STEPS,
      step: `Scraping Greenhouse (${finalGhSlugs.length}) & Lever (${finalLvSlugs.length}) boards...`,
    });
    const [ghResList, lvResList] = await Promise.all([
      Promise.all(
        finalGhSlugs.map(async (slug) => ({
          slug,
          r: await fetchWithTimeout(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`, { headers: { Accept: 'application/json' } }),
        }))
      ),
      Promise.all(
        finalLvSlugs.map(async (slug) => ({
          slug,
          r: await fetchWithTimeout(`https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`, { headers: { Accept: 'application/json' } }),
        }))
      ),
    ]);

    let ghScanned = 0;
    let ghKept = 0;
    let ghSkipped = 0;
    for (const { slug, r } of ghResList) {
      if (!r.ok) {
        ghSkipped++;
        pushBlocked(`greenhouse/${slug}`, r.status, r.status ? `HTTP ${r.status}` : 'Timeout');
        continue;
      }
      try {
        const data = JSON.parse(r.text);
        const list = Array.isArray(data?.jobs) ? data.jobs : [];
        ghScanned += list.length;
        const company = slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        let boardKept = 0;
        for (const it of list) {
          const title = String(it?.title || '').trim().slice(0, 180);
          const loc = String(it?.location?.name || '').trim().slice(0, 120);
          const url = safeUrl(it?.absolute_url);
          if (!title || !url) continue;
          if (!LIVE_TECH_RE.test(title)) continue;
          const isIntern = LIVE_INTERN_RE.test(title);
          const isResearch = LIVE_RESEARCH_RE.test(title);
          const isEntry = LIVE_ENTRY_RE.test(title);
          if (!isIntern && !isResearch && !isEntry) continue;
          if (loc && !LIVE_LOC_ALLOW_RE.test(loc)) continue;
          const track: CanonicalTrack = isResearch ? 'Research' : isIntern ? 'Intern' : 'Job';
          if (!passesRules(title, loc, track)) continue;
          if (boardKept >= 12) break;
          collected.push({
            id: makeLiveJobId('Greenhouse', company, title, url),
            source: 'Greenhouse',
            company,
            role: title,
            track,
            location: loc || 'Remote',
            deadlineOrPosted: String(it?.updated_at || '').slice(0, 10) || todayStr,
            url,
            platform_url: url,
            reason: loc || 'Remote',
            summary: `${company} — ${loc || 'Remote'}`,
            link_status: 'verified',
          });
          boardKept++;
          ghKept++;
        }
      } catch {
        ghSkipped++;
      }
    }
    platforms.push({
      platform: 'Greenhouse',
      scanned: ghScanned,
      autoSubmitted: 0,
      needsAction: ghKept,
      skipped: ghSkipped,
      notes: `${finalGhSlugs.length} live boards`,
    });

    let lvScanned = 0;
    let lvKept = 0;
    let lvSkipped = 0;
    for (const { slug, r } of lvResList) {
      if (!r.ok) {
        lvSkipped++;
        pushBlocked(`lever/${slug}`, r.status, r.status ? `HTTP ${r.status}` : 'Timeout');
        continue;
      }
      try {
        const list = JSON.parse(r.text);
        if (!Array.isArray(list)) continue;
        lvScanned += list.length;
        const company = slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        let boardKept = 0;
        for (const it of list) {
          const title = String(it?.text || '').trim().slice(0, 180);
          const loc = String(it?.categories?.location || it?.country || '').trim().slice(0, 120);
          const team = String(it?.categories?.team || '').trim().slice(0, 100);
          const url = safeUrl(it?.hostedUrl || it?.applyUrl);
          if (!title || !url) continue;
          if (!LIVE_TECH_RE.test(`${title} ${team}`)) continue;
          const isIntern = LIVE_INTERN_RE.test(title);
          const isResearch = LIVE_RESEARCH_RE.test(title);
          const isEntry = LIVE_ENTRY_RE.test(title);
          if (!isIntern && !isResearch && !isEntry) continue;
          if (loc && !LIVE_LOC_ALLOW_RE.test(loc)) continue;
          const track: CanonicalTrack = isResearch ? 'Research' : isIntern ? 'Intern' : 'Job';
          if (!passesRules(title, `${team} ${loc}`, track)) continue;
          if (boardKept >= 12) break;
          const posted = it?.createdAt ? new Date(Number(it.createdAt)).toISOString().slice(0, 10) : todayStr;
          collected.push({
            id: makeLiveJobId('Lever', company, title, url),
            source: 'Lever',
            company,
            role: title,
            track,
            location: loc || 'Remote',
            deadlineOrPosted: posted,
            url,
            platform_url: url,
            reason: loc || 'Remote',
            summary: [team, loc].filter(Boolean).join(' · '),
            link_status: 'verified',
          });
          boardKept++;
          lvKept++;
        }
      } catch {
        lvSkipped++;
      }
    }
    platforms.push({
      platform: 'Lever',
      scanned: lvScanned,
      autoSubmitted: 0,
      needsAction: lvKept,
      skipped: lvSkipped,
      notes: `${finalLvSlugs.length} live boards`,
    });

    // STAGE 2: RemoteOK & Arbeitnow
    sendEvent({
      type: 'progress',
      current: 2,
      total: TOTAL_STEPS,
      step: 'Scraping RemoteOK & Arbeitnow APIs...',
    });
    const [rokRes, arbRes] = await Promise.all([
      fetchWithTimeout('https://remoteok.com/api', { headers: { Accept: 'application/json' } }),
      fetchWithTimeout('https://www.arbeitnow.com/api/job-board-api', { headers: { Accept: 'application/json' } }),
    ]);

    if (rokRes.ok) {
      try {
        const raw = JSON.parse(rokRes.text);
        const items = Array.isArray(raw) ? raw.slice(1).filter((it: any) => it && it.position) : [];
        let kept = 0;
        for (const it of items) {
          const role = String(it.position || '').trim().slice(0, 160);
          const company = String(it.company || 'Unknown').trim().slice(0, 120);
          const tags = Array.isArray(it.tags) ? it.tags.slice(0, 6).join(', ') : '';
          const url = safeUrl(it.apply_url || it.url);
          if (!role || !url || !LIVE_TECH_RE.test(`${role} ${tags}`)) continue;
          const track = classifyLiveTrack(role, tags, 'Job');
          if (!passesRules(role, tags, track)) continue;
          if (kept >= 18) break;
          collected.push({
            id: makeLiveJobId('RemoteOK', company, role, url),
            source: 'RemoteOK',
            company,
            role,
            track,
            location: String(it.location || 'Remote').trim().slice(0, 100) || 'Remote',
            deadlineOrPosted: String(it.date || '').slice(0, 10) || todayStr,
            url,
            platform_url: url,
            reason: 'Remote',
            summary: tags,
            link_status: 'verified',
          });
          kept++;
        }
        platforms.push({ platform: 'RemoteOK', scanned: items.length, autoSubmitted: 0, needsAction: kept, skipped: 0, notes: 'Live public JSON API' });
      } catch {
        platforms.push({ platform: 'RemoteOK', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: 'Parse error' });
      }
    } else {
      pushBlocked('remoteok.com', rokRes.status, rokRes.status ? `HTTP ${rokRes.status}` : 'Timeout');
      platforms.push({ platform: 'RemoteOK', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: rokRes.status ? `HTTP ${rokRes.status}` : 'Timeout' });
    }

    if (arbRes.ok) {
      try {
        const raw = JSON.parse(arbRes.text);
        const items = Array.isArray(raw?.data) ? raw.data : [];
        let kept = 0;
        for (const it of items) {
          const role = String(it.title || '').trim().slice(0, 160);
          const company = String(it.company_name || 'Unknown').trim().slice(0, 120);
          const tags = Array.isArray(it.tags) ? it.tags.slice(0, 6).join(', ') : '';
          const url = safeUrl(it.url);
          if (!role || !url || !LIVE_TECH_RE.test(`${role} ${tags}`)) continue;
          const loc = it.remote ? (it.location ? `${it.location} (Remote)` : 'Remote') : String(it.location || '').trim();
          if (loc && !it.remote && !LIVE_LOC_ALLOW_RE.test(loc)) continue;
          const track = classifyLiveTrack(role, tags, 'Job');
          if (!passesRules(role, tags, track)) continue;
          if (kept >= 18) break;
          const posted = it.created_at ? new Date(Number(it.created_at) * 1000).toISOString().slice(0, 10) : todayStr;
          collected.push({
            id: makeLiveJobId('Arbeitnow', company, role, url),
            source: 'Arbeitnow',
            company,
            role,
            track,
            location: loc.slice(0, 120) || 'Remote',
            deadlineOrPosted: posted,
            url,
            platform_url: url,
            reason: '',
            summary: tags || loc,
            link_status: 'verified',
          });
          kept++;
        }
        platforms.push({ platform: 'Arbeitnow', scanned: items.length, autoSubmitted: 0, needsAction: kept, skipped: 0, notes: 'Live public JSON API' });
      } catch {
        platforms.push({ platform: 'Arbeitnow', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: 'Parse error' });
      }
    } else {
      pushBlocked('arbeitnow.com', arbRes.status, arbRes.status ? `HTTP ${arbRes.status}` : 'Timeout');
      platforms.push({ platform: 'Arbeitnow', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: arbRes.status ? `HTTP ${arbRes.status}` : 'Timeout' });
    }

    // STAGE 3: Hackathons — Devpost, Unstop, Devfolio, MLH
    sendEvent({
      type: 'progress',
      current: 3,
      total: TOTAL_STEPS,
      step: 'Scraping Devpost, Unstop, Devfolio & MLH hackathons...',
    });
    const curYear = new Date().getUTCFullYear();
    const [dpRes, usHackRes, usIntRes, usJobRes, dfRes, mlhCurRes, mlhNextRes] = await Promise.all([
      fetchWithTimeout('https://devpost.com/api/hackathons?status[]=open&status[]=upcoming&open_to[]=public&order_by=deadline&per_page=25', { headers: { Accept: 'application/json' } }),
      fetchWithTimeout('https://unstop.com/api/public/opportunity/search-result?opportunity=hackathons&per_page=20&oppstatus=open', { headers: { Accept: 'application/json' } }),
      fetchWithTimeout('https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=20&oppstatus=open', { headers: { Accept: 'application/json' } }),
      fetchWithTimeout('https://unstop.com/api/public/opportunity/search-result?opportunity=jobs&per_page=20&oppstatus=open', { headers: { Accept: 'application/json' } }),
      fetchWithTimeout('https://api.devfolio.co/api/search/hackathons', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'application_open', from: 0, size: 25 }),
      }),
      fetchWithTimeout(`https://mlh.io/seasons/${curYear}/events`),
      fetchWithTimeout(`https://mlh.io/seasons/${curYear + 1}/events`),
    ]);

    // Devpost
    if (dpRes.ok) {
      try {
        const data = JSON.parse(dpRes.text);
        const items = Array.isArray(data?.hackathons) ? data.hackathons : [];
        let kept = 0;
        for (const it of items) {
          const openState = String(it?.open_state || '').toLowerCase();
          if (openState === 'ended' || openState === 'closed' || openState === 'winners_announced') continue;
          const title = stripTags(String(it?.title || ''), 180);
          const org = stripTags(String(it?.organization_name || 'Devpost'), 120);
          const url = safeUrl(it?.url);
          const loc = stripTags(String(it?.displayed_location?.location || it?.displayed_location || 'Online'), 100) || 'Online';
          if (!title || !url) continue;
          if (!LIVE_LOC_ALLOW_RE.test(loc)) continue;
          const themes = Array.isArray(it?.themes) ? it.themes.map((t: any) => t?.name).filter(Boolean).join(', ') : '';
          const prize = stripTags(String(it?.prize_amount || ''), 40);
          const summary = [loc, prize, themes].filter(Boolean).join(' · ');
          if (!passesRules(title, summary, 'Hackathon')) continue;
          const dlStr = stripTags(String(it?.submission_period_dates || ''), 60) || todayStr;
          if (isListingTextClosed(`${title} ${summary}`) || isEndDateStrictlyPast(dlStr)) {
            closedCount++;
            continue;
          }
          collected.push({
            id: makeLiveJobId('Devpost', org, title, url),
            source: 'Devpost',
            company: org,
            role: title,
            track: 'Hackathon',
            location: loc,
            deadlineOrPosted: dlStr,
            url,
            platform_url: url,
            reason: `${loc} · Hackathon`,
            summary,
            link_status: 'verified',
          });
          kept++;
        }
        platforms.push({ platform: 'Devpost', scanned: items.length, autoSubmitted: 0, needsAction: kept, skipped: 0, notes: 'Live public API' });
      } catch {
        platforms.push({ platform: 'Devpost', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: 'Parse error' });
      }
    } else {
      pushBlocked('devpost.com', dpRes.status, dpRes.status ? `HTTP ${dpRes.status}` : 'Timeout');
      platforms.push({ platform: 'Devpost', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: dpRes.status ? `HTTP ${dpRes.status}` : 'Timeout' });
    }

    // Unstop
    let usScanned = 0;
    let usKept = 0;
    let usSkipped = 0;
    const unstopBuckets: Array<[string, { ok: boolean; status: number; text: string }, CanonicalTrack]> = [
      ['hackathons', usHackRes, 'Hackathon'],
      ['internships', usIntRes, 'Intern'],
      ['jobs', usJobRes, 'Job'],
    ];
    for (const [bucket, r, defaultTrack] of unstopBuckets) {
      if (!r.ok) {
        usSkipped++;
        pushBlocked('unstop.com', r.status, `${bucket}: ${r.status ? `HTTP ${r.status}` : 'Timeout'}`);
        continue;
      }
      try {
        const payload = JSON.parse(r.text);
        const items = Array.isArray(payload?.data?.data) ? payload.data.data : [];
        usScanned += items.length;
        for (const it of items) {
          const st = String(it?.status || '').toLowerCase();
          if (st === 'expired' || st === 'closed' || st === 'ended') {
            closedCount++;
            continue;
          }
          const title = stripTags(String(it?.title || ''), 180);
          const org = stripTags(String(it?.organisation?.name || it?.organisation || 'Unstop'), 120);
          const rawUrl = String(it?.public_url || '').trim();
          const url = safeUrl(rawUrl.startsWith('http') ? rawUrl : rawUrl ? `https://unstop.com/${rawUrl.replace(/^\/+/, '')}` : '');
          const mode = stripTags(String(it?.region || it?.type || 'India / Online'), 60);
          if (!title || !url) continue;
          if (defaultTrack !== 'Hackathon' && !LIVE_TECH_RE.test(title)) continue;
          const track = defaultTrack === 'Hackathon' ? 'Hackathon' : classifyLiveTrack(title, mode, defaultTrack);
          if (!passesRules(title, mode, track)) continue;
          const dl = String(it?.end_date || it?.regnRequirements?.end_regn_dt || '').slice(0, 10) || todayStr;
          if (isListingTextClosed(`${title} ${mode}`) || (dl !== todayStr && isEndDateStrictlyPast(dl))) {
            closedCount++;
            continue;
          }
          collected.push({
            id: makeLiveJobId('Unstop', org, title, url),
            source: 'Unstop',
            company: org,
            role: title,
            track,
            location: mode,
            deadlineOrPosted: dl,
            url,
            platform_url: url,
            reason: `${mode} · ${track}`,
            summary: `${org} — ${mode}`,
            link_status: 'verified',
          });
          usKept++;
        }
      } catch {
        usSkipped++;
      }
    }
    platforms.push({ platform: 'Unstop', scanned: usScanned, autoSubmitted: 0, needsAction: usKept, skipped: usSkipped, notes: 'Live API (hackathons, internships, jobs)' });

    // Devfolio
    if (dfRes.ok) {
      try {
        const payload = JSON.parse(dfRes.text);
        const hits = Array.isArray(payload?.hits?.hits) ? payload.hits.hits : [];
        let kept = 0;
        for (const hit of hits) {
          const src = hit?._source || {};
          const name = stripTags(String(src?.name || ''), 180);
          const slug = String(src?.slug || '').trim().replace(/[^a-z0-9-]/gi, '');
          const url = slug ? safeUrl(`https://${slug}.devfolio.co/`) : '';
          if (!name || !url) continue;
          const isOnline = Boolean(src?.is_online);
          const city = stripTags(String(src?.city || src?.country || ''), 80);
          const loc = isOnline ? 'Online' : city || 'India';
          if (!isOnline && city && !LIVE_LOC_ALLOW_RE.test(city)) continue;
          const tagline = stripTags(String(src?.tagline || ''), 240);
          if (!passesRules(name, tagline, 'Hackathon')) continue;
          const dl = String(src?.ends_at || src?.starts_at || '').slice(0, 10) || todayStr;
          if (isListingTextClosed(`${name} ${tagline}`) || (src?.ends_at && isEndDateStrictlyPast(String(src.ends_at)))) {
            closedCount++;
            continue;
          }
          collected.push({
            id: makeLiveJobId('Devfolio', name, name, url),
            source: 'Devfolio',
            company: name,
            role: name,
            track: 'Hackathon',
            location: loc,
            deadlineOrPosted: dl,
            url,
            platform_url: url,
            reason: `${loc} · Hackathon`,
            summary: tagline || `${loc} hackathon on Devfolio`,
            link_status: 'verified',
          });
          kept++;
        }
        platforms.push({ platform: 'Devfolio', scanned: hits.length, autoSubmitted: 0, needsAction: kept, skipped: 0, notes: 'Live public API' });
      } catch {
        platforms.push({ platform: 'Devfolio', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: 'Parse error' });
      }
    } else {
      pushBlocked('devfolio.co', dfRes.status, dfRes.status ? `HTTP ${dfRes.status}` : 'Timeout');
      platforms.push({ platform: 'Devfolio', scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: dfRes.status ? `HTTP ${dfRes.status}` : 'Timeout' });
    }

    // MLH (Inertia data-page JSON)
    let mlhScanned = 0;
    let mlhKept = 0;
    let mlhSkipped = 0;
    for (const r of [mlhCurRes, mlhNextRes]) {
      if (!r.ok) {
        mlhSkipped++;
        continue;
      }
      const match = r.text.match(/<script[^>]*data-page="app"[^>]*>([\s\S]*?)<\/script>/i);
      if (!match?.[1]) continue;
      try {
        const parsed = JSON.parse(match[1]);
        const evs = Array.isArray(parsed?.props?.upcomingEvents) ? parsed.props.upcomingEvents : [];
        mlhScanned += evs.length;
        for (const ev of evs) {
          const title = stripTags(String(ev?.name || ''), 180);
          const rawUrl = String(ev?.websiteUrl || (ev?.url ? `https://mlh.io${ev.url}` : '')).trim();
          const url = safeUrl(rawUrl);
          const loc = stripTags(String(ev?.location || ev?.formatLabel || 'Online'), 100);
          const fmt = String(ev?.formatType || ev?.formatLabel || '').toLowerCase();
          if (!title || !url) continue;
          const isOnlineOrHybrid = fmt.includes('digital') || fmt.includes('online') || fmt.includes('hybrid') || fmt.includes('virtual');
          if (!isOnlineOrHybrid && !LIVE_LOC_ALLOW_RE.test(`${loc} ${ev?.venueAddress?.country || ''}`)) continue;
          if (!passesRules(title, `${loc} ${fmt}`, 'Hackathon')) continue;
          const displayLoc = isOnlineOrHybrid && !loc ? 'Online' : (ev?.formatLabel || loc || 'Online');
          const dl = String(ev?.startsAt || ev?.endsAt || '').slice(0, 10) || String(ev?.dateRange || todayStr);
          if (isListingTextClosed(`${title} ${ev?.dateRange || ''}`) || (ev?.endsAt && isEndDateStrictlyPast(String(ev.endsAt)))) {
            closedCount++;
            continue;
          }
          collected.push({
            id: makeLiveJobId('MLH', 'Major League Hacking', title, url),
            source: 'MLH',
            company: String(ev?.organizationName || 'Major League Hacking').slice(0, 120),
            role: title,
            track: 'Hackathon',
            location: String(displayLoc).slice(0, 80),
            deadlineOrPosted: dl,
            url,
            platform_url: url,
            reason: `${displayLoc} · Hackathon`,
            summary: `${loc}${ev?.dateRange ? ` · ${ev.dateRange}` : ''}`.trim(),
            link_status: 'verified',
          });
          mlhKept++;
        }
      } catch {
        mlhSkipped++;
      }
    }
    platforms.push({ platform: 'MLH', scanned: mlhScanned, autoSubmitted: 0, needsAction: mlhKept, skipped: mlhSkipped, notes: 'Live season events' });

    // STAGE 4: Internshala direct HTML cards (CS, ML, Software Development)
    sendEvent({
      type: 'progress',
      current: 4,
      total: TOTAL_STEPS,
      step: 'Scraping Internshala CS, ML & Software internships...',
    });
    const ishResults = await Promise.all(
      LIVE_INTERNSHALA_URLS.map(async ([url, track, label]) => ({
        url,
        track,
        label,
        r: await fetchWithTimeout(url),
      }))
    );
    let ishScanned = 0;
    let ishKept = 0;
    let ishSkipped = 0;
    for (const { label, track, r } of ishResults) {
      if (!r.ok) {
        ishSkipped++;
        pushBlocked('internshala.com', r.status, `${label}: ${r.status ? `HTTP ${r.status}` : 'Timeout'}`);
        continue;
      }
      const cards = r.text.split('id="individual_internship_').slice(1, 26);
      ishScanned += cards.length;
      for (const card of cards) {
        const hrefM = card.match(/class="job-title-href"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
          || card.match(/href="(\/internship\/detail\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        const compM = card.match(/class="company-name"[^>]*>([\s\S]*?)<\/p>/i)
          || card.match(/class="company-name"[^>]*>([\s\S]*?)<\/div>/i);
        const locM = card.match(/class="row-1-item locations"[\s\S]{0,300}?<a[^>]*>([\s\S]*?)<\/a>/i);
        const stipM = card.match(/class=['"]stipend['"][^>]*>([\s\S]*?)<\/span>/i);
        if (!hrefM) continue;
        const href = hrefM[1].startsWith('http') ? hrefM[1] : `https://internshala.com${hrefM[1]}`;
        const url = safeUrl(href);
        const role = stripTags(hrefM[2] || '', 160);
        const company = stripTags(compM?.[1] || 'Internshala', 120).replace(/\s+Actively\s+hiring\s*$/i, '').trim() || 'Internshala';
        const loc = stripTags(locM?.[1] || 'India / Remote', 100) || 'India / Remote';
        const stipend = stripTags(stipM?.[1] || '', 60);
        if (!role || !url) continue;
        if (isListingTextClosed(`${role} ${card.slice(0, 600).replace(/<[^>]+>/g, ' ')}`)) {
          closedCount++;
          continue;
        }
        if (!passesRules(role, `${loc} ${stipend}`, track)) continue;
        const cardPlain = card.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        const extractedDl = extractServerLastDate(cardPlain);
        if (extractedDl && isEndDateStrictlyPast(extractedDl)) {
          closedCount++;
          continue;
        }
        collected.push({
          id: makeLiveJobId('Internshala', company, role, url),
          source: 'Internshala',
          company,
          role,
          track,
          location: loc,
          deadlineOrPosted: extractedDl ? `Last date ${extractedDl}` : '',
          url,
          platform_url: url,
          reason: `${loc} · ${label}`,
          summary: [loc, stipend].filter(Boolean).join(' · '),
          link_status: 'verified',
        });
        ishKept++;
      }
    }
    // Enrich Internshala cards missing an explicit closing date from their detail page JSON-LD validThrough
    const ishNeedDeadline = collected.filter((j) => j.source === 'Internshala' && !j.deadlineOrPosted && j.url);
    if (ishNeedDeadline.length > 0) {
      const ishDroppedIds = new Set<string>();
      const ishConc = 8;
      let ishIdx = 0;
      const ishWorkers = Array.from({ length: Math.min(ishConc, ishNeedDeadline.length) }, async () => {
        while (ishIdx < ishNeedDeadline.length) {
          const cur = ishNeedDeadline[ishIdx++];
          try {
            const dr = await fetchPublicTextCapped(cur.url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 260_000, 5000);
            if (dr.status < 200 || dr.status >= 300) continue;
            const dl = extractDeadlineFromHtml(dr.text);
            if (dl) {
              if (isEndDateStrictlyPast(dl)) {
                ishDroppedIds.add(cur.id);
                closedCount++;
              } else {
                cur.deadlineOrPosted = `Last date ${dl}`;
              }
            }
          } catch {
            // Keep card without deadline if detail page fetch times out
          }
        }
      });
      await Promise.all(ishWorkers);
      if (ishDroppedIds.size > 0) {
        const filtered = collected.filter((j) => !ishDroppedIds.has(j.id));
        collected.length = 0;
        collected.push(...filtered);
        ishKept = Math.max(0, ishKept - ishDroppedIds.size);
      }
    }
    platforms.push({ platform: 'Internshala', scanned: ishScanned, autoSubmitted: 0, needsAction: ishKept, skipped: ishSkipped, notes: '' });

    // STAGE 5: Open-web Google News RSS (5 queries)
    sendEvent({
      type: 'progress',
      current: 5,
      total: TOTAL_STEPS,
      step: 'Scanning open-web RSS feeds (internships, research, hackathons)...',
    });
    const rssResults = await Promise.all(
      LIVE_RSS_QUERIES.map(async ([query, track, label]) => {
        const u = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
        return { track, label, r: await fetchWithTimeout(u) };
      })
    );
    let rssScanned = 0;
    let rssKept = 0;
    let rssSkipped = 0;
    for (const { track, label, r } of rssResults) {
      if (!r.ok) {
        rssSkipped++;
        continue;
      }
      const items = parseRssXml(r.text, 16);
      rssScanned += items.length;
      for (const it of items) {
        const url = safeUrl(it.link);
        if (!url || !LIVE_TECH_RE.test(`${it.title} ${it.summary}`)) continue;
        if (isListingTextClosed(`${it.title} ${it.summary}`)) {
          closedCount++;
          continue;
        }
        const rssDl = extractServerLastDate(`${it.title} ${it.summary}`);
        if (rssDl && isEndDateStrictlyPast(rssDl)) {
          closedCount++;
          continue;
        }
        if (!rssDl && it.pubDate && isFeedDateOlderThanDays(it.pubDate, 21)) {
          closedCount++;
          continue;
        }
        const finalTrack = classifyLiveTrack(it.title, it.summary, track);
        if (finalTrack === 'Hackathon' || isGuideOrNewsFluff(it.title) || isPastOrNewsHackathon(`${it.title} ${it.summary}`)) {
          closedCount++;
          continue;
        }
        if (!passesRules(it.title, it.summary, finalTrack)) continue;
        collected.push({
          id: makeLiveJobId('Web RSS', it.publisher || 'Web Discovery', it.title, url),
          source: 'Web RSS',
          company: it.publisher || 'Web Discovery',
          role: it.title,
          track: finalTrack,
          location: '',
          deadlineOrPosted: rssDl ? `Last date ${rssDl}` : it.pubDate || todayStr,
          url,
          platform_url: url,
          reason: label,
          summary: it.summary,
          link_status: 'verified',
        });
        rssKept++;
      }
    }
    platforms.push({ platform: 'Web RSS', scanned: rssScanned, autoSubmitted: 0, needsAction: rssKept, skipped: rssSkipped, notes: '5 live keyword RSS queries' });

    // STAGE 6: 14 Curated / Gov / Startup Portals (Google News site: RSS in parallel)
    sendEvent({
      type: 'progress',
      current: 6,
      total: TOTAL_STEPS,
      step: 'Scanning 14 curated, gov & startup portals...',
    });
    const portalResults: Array<{
      src: (typeof LIVE_PORTAL_SOURCES)[number];
      r: { ok: boolean; status: number; text: string };
    }> = [];
    for (let i = 0; i < LIVE_PORTAL_SOURCES.length; i += 4) {
      const batch = LIVE_PORTAL_SOURCES.slice(i, i + 4);
      const batchRes = await Promise.all(
        batch.map(async (src) => {
          const u = `https://news.google.com/rss/search?q=${encodeURIComponent(src.query)}&hl=en-IN&gl=IN&ceid=IN:en`;
          return { src, r: await fetchWithTimeout(u) };
        })
      );
      portalResults.push(...batchRes);
      if (i + 4 < LIVE_PORTAL_SOURCES.length) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    for (const { src, r } of portalResults) {
      if (!r.ok) {
        pushBlocked(src.domain, r.status, r.status ? `HTTP ${r.status}` : 'Timeout');
        platforms.push({ platform: src.label, scanned: 0, autoSubmitted: 0, needsAction: 0, skipped: 1, notes: r.status ? `HTTP ${r.status}` : 'Timeout' });
        continue;
      }
      const items = parseRssXml(r.text, 10);
      let kept = 0;
      let skipped = 0;
      for (const it of items) {
        const hay = `${it.title} ${it.summary}`;
        if (!LIVE_OPP_HINT_RE.test(hay) || (src.requireTech && !LIVE_TECH_RE.test(hay))) {
          skipped++;
          continue;
        }
        const url = safeUrl(it.link);
        if (!url) {
          skipped++;
          continue;
        }
        if (isListingTextClosed(hay)) {
          closedCount++;
          continue;
        }
        const portalDl = extractServerLastDate(hay);
        if (portalDl && isEndDateStrictlyPast(portalDl)) {
          closedCount++;
          continue;
        }
        if (!portalDl && it.pubDate && isFeedDateOlderThanDays(it.pubDate, 21)) {
          closedCount++;
          continue;
        }
        const finalTrack = classifyLiveTrack(it.title, it.summary, src.defaultCat);
        if (finalTrack === 'Hackathon' && (url.includes('news.google.com') || isPastOrNewsHackathon(hay))) {
          closedCount++;
          continue;
        }
        if (isGuideOrNewsFluff(it.title)) {
          skipped++;
          continue;
        }
        if (!passesRules(it.title, it.summary, finalTrack)) continue;
        collected.push({
          id: makeLiveJobId(src.label, it.publisher || src.label, it.title, url),
          source: src.label,
          company: it.publisher || src.label,
          role: it.title,
          track: finalTrack,
          location: '',
          deadlineOrPosted: portalDl ? `Last date ${portalDl}` : it.pubDate || todayStr,
          url,
          platform_url: url,
          reason: src.domain,
          summary: it.summary,
          link_status: 'verified',
        });
        kept++;
      }
      platforms.push({ platform: src.label, scanned: items.length, autoSubmitted: 0, needsAction: kept, skipped, notes: 'Live RSS site discovery' });
    }

    // Deduplicate freshly scraped items by URL and company+role fingerprint
    const seenUrls = new Set<string>();
    const seenFps = new Set<string>();
    const uniqueJobs: LiveJob[] = [];
    for (const j of collected) {
      const fp = `${j.company.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}::${j.role.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
      const u = j.url.toLowerCase();
      if ((u && seenUrls.has(u)) || (fp !== '::' && seenFps.has(fp))) {
        dedupCount++;
        continue;
      }
      if (u) seenUrls.add(u);
      if (fp !== '::') seenFps.add(fp);
      uniqueJobs.push(j);
    }

    // STAGE 7: Pull latest optional Gmail updates (and GitHub-only job boards if configured)
    sendEvent({
      type: 'progress',
      current: 7,
      total: TOTAL_STEPS,
      step: 'Checking latest Gmail updates & finalizing...',
    });

    let gmailUpdates: unknown = null;
    const configuredFeedUrl = String(process.env.DEFAULT_JOBS_FEED_URL || '').trim();
    if (configuredFeedUrl && isPublicHttpsUrl(configuredFeedUrl)) {
      const gmailUrl = configuredFeedUrl.replace(/[^/?#]+(?=[?#]|$)/, 'gmail_updates.json');
      if (gmailUrl && gmailUrl !== configuredFeedUrl) {
        const gRes = await fetchJsonWithTimeout(`${gmailUrl}${gmailUrl.includes('?') ? '&' : '?'}_ts=${Date.now()}`, 5000, true);
        if (gRes.ok) gmailUpdates = gRes.data;
      }
    }
    if (!gmailUpdates) {
      gmailUpdates = readLocalJsonFile('gmail_updates.json');
    }

    const totalScanned = platforms.reduce((s, p) => s + p.scanned, 0);
    const totalSkipped = platforms.reduce((s, p) => s + p.skipped, 0);
    const updatedAt = new Date().toISOString();

    const runLog = {
      runDate: stamp,
      sourceLabel: `Live Web Scan (${platforms.length} sources)`,
      updatedAt,
      totalScanned,
      newlyAdded: uniqueJobs.length,
      droppedBroken: 0,
      droppedClosed: closedCount,
      droppedExcluded: excludedCount,
      deduplicatedCount: dedupCount,
      blockedByAntiBot: antibotCount,
      totalSkipped,
      aiCallsUsed: 0,
      platforms,
      skippedOrBlocked: blockedEvents.slice(0, 100),
      blockedEvents: blockedEvents.slice(0, 100),
      notes: `Live scrape across ${platforms.length} sources · ${uniqueJobs.length} open roles/hackathons${closedCount > 0 ? ` · ${closedCount} closed skipped` : ''} · 0 AI calls.`,
    };

    sendEvent({
      type: 'done',
      updatedAt,
      jobs: uniqueJobs,
      runLog,
      gmailUpdates,
      sourceCount: platforms.length,
      totalScanned,
      excludedCount,
      closedCount,
    });
  } catch (err) {
    sendEvent({
      type: 'error',
      error: err instanceof Error ? err.message : 'Live scan failed.',
    });
  } finally {
    liveScanInProgress = false;
    res.end();
  }
});

// 3. Explicit manual-only Gemini Search grounding (never auto-called)
app.post('/api/jobs/gemini-search', async (req, res) => {
  if (!requireApiKey(res)) return;
  const query = String(req.body?.query || '').trim().slice(0, 180);
  const includeKeywords = parseKeywordList(req.body?.includeKeywords);
  const excludeKeywords =
    req.body?.excludeKeywords === undefined
      ? DEFAULT_SERVER_EXCLUDES
      : parseKeywordList(req.body?.excludeKeywords);
  if (!query) {
    res.status(400).json({ error: 'Enter a query first.' });
    return;
  }

  const prompt = [
    `Search the live web for up to 10 currently open jobs, internships, hackathons, or university summer research projects matching: "${query}".`,
    includeKeywords.length ? `Prioritize opportunities matching these topics/skills: ${includeKeywords.join(', ')}.` : '',
    excludeKeywords.length ? `STRICTLY SKIP any opportunity matching: ${excludeKeywords.join(', ')}.` : '',
    'Include Greenhouse, Lever, Ashby, Internshala, Unstop, Devpost, Devfolio, LinkedIn, Indeed, YC Work at a Startup, or IIT/university research pages.',
    'Return ONLY a valid JSON array with exact keys:',
    '{"source": string, "company": string, "role": string, "track": "Intern"|"Job"|"Research"|"Hackathon", "deadlineOrPosted": string, "url": string, "summary": string}',
    'Use verified real URLs only. Keep summary under 140 chars.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const interaction = (await ai.interactions.create({
      model: SEARCH_MODEL,
      input: prompt,
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    } as unknown as Parameters<typeof ai.interactions.create>[0])) as unknown as InteractionResult;

    const citations: string[] = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) citations.push(safeUrl(ann.url));
            }
          }
        }
      }
    }

    const parsed = extractJsonBlock<Array<Record<string, unknown>>>(interaction.output_text ?? '', []);
    let excludedCount = 0;
    const jobs = (Array.isArray(parsed) ? parsed : [])
      .map((item, idx) => {
        const role = String(item.role || '').trim().slice(0, 160);
        const company = String(item.company || '').trim().slice(0, 140);
        const summary = String(item.summary || '').trim().slice(0, 220);
        const rawTrack = String(item.track || '').trim().toLowerCase();
        const track: CanonicalTrack =
          rawTrack === 'intern' || rawTrack === 'internship'
            ? 'Intern'
            : rawTrack === 'research' || rawTrack === 'fellowship'
              ? 'Research'
              : rawTrack === 'hackathon' || rawTrack === 'competition'
                ? 'Hackathon'
                : rawTrack === 'job'
                  ? 'Job'
                  : inferTrack(role, summary);
        return {
          id: `gem_${Date.now()}_${idx}`,
          source: String(item.source || 'Web').trim().slice(0, 60),
          company,
          role,
          track,
          deadlineOrPosted: String(item.deadlineOrPosted || 'Open').trim().slice(0, 40),
          url: safeUrl(item.url) || citations[idx] || '',
          reason: 'Manual Gemini search',
          summary,
        };
      })
      .filter((j) => {
        if (!j.role || !j.company) return false;
        if (excludeKeywords.length > 0 && matchesAnyKeyword(`${j.role} ${j.summary}`, excludeKeywords)) {
          excludedCount++;
          return false;
        }
        return true;
      });

    res.json({ jobs, excludedCount, geminiCallsUsed: 1 });
  } catch (err) {
    const info = getApiErrorStatus(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 4. On-demand short answer / tailor note drawer (strictly 1 Flash-Lite call)
app.post('/api/answer/draft', async (req, res) => {
  if (!requireApiKey(res)) return;
  const { question = '', company = '', role = '', summary = '', profile = {} } = req.body ?? {};
  const cleanQ = String(question || '').trim().slice(0, 600);
  if (!cleanQ) {
    res.status(400).json({ error: 'Enter the custom question or prompt first.' });
    return;
  }

  const prompt = [
    'Write a crisp, truthful, human short answer / tailor note (under 140 words) for a student applying to the role below.',
    'Do NOT invent experience, publications, or fake metrics. Stick strictly to the provided profile and resume excerpt.',
    `COMPANY / INSTITUTE: ${String(company).slice(0, 120)}`,
    `ROLE / PROJECT: ${String(role).slice(0, 140)}`,
    summary ? `CONTEXT: ${String(summary).slice(0, 300)}` : '',
    `PROFILE: ${JSON.stringify({
      name: profile.fullName,
      college: profile.college,
      branch: profile.branch,
      graduationYear: profile.graduationYear,
      cgpa: profile.cgpa,
      skills: profile.skills,
    })}`,
    profile.resumeText ? `RESUME EXCERPT:\n${String(profile.resumeText).slice(0, 4500)}` : '',
    '',
    `QUESTION / PROMPT: ${cleanQ}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const interaction = (await ai.interactions.create({
      model: FAST_MODEL,
      input: prompt,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    } as unknown as Parameters<typeof ai.interactions.create>[0])) as unknown as InteractionResult;

    res.json({
      answer: String(interaction.output_text || '').trim(),
      geminiCallsUsed: 1,
    });
  } catch (err) {
    const info = getApiErrorStatus(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 5. Batched Gmail Sync:
//    - Last 14 days only
//    - Plain JS keyword filtering first (0 Gemini tokens for non-matches!)
//    - Sends ONLY short matched snippets in 1 single batched Flash-Lite call
const GMAIL_KEYWORDS = [
  'thank you for applying',
  'thanks for applying',
  'your application',
  'application received',
  'application submitted',
  'application confirmation',
  'application status',
  'application update',
  'received your application',
  'successfully applied',
  'you applied',
  'you have applied',
  'candidacy',
  'interview',
  'phone screen',
  'technical round',
  'hackerrank',
  'codesignal',
  'codility',
  'online assessment',
  'coding assessment',
  'technical assessment',
  'coding test',
  'take-home',
  'regret to inform',
  'not moving forward',
  'unfortunately',
  'offer letter',
  'job offer',
  'internship offer',
  'pleased to offer',
  'delighted to offer',
  'excited to offer',
  'formal offer',
  'shortlisted',
];

const GMAIL_DIGEST_RE =
  /(?:new jobs?\s*:|new internships?\s*:)|\b(job alert|jobs?\s+matching|new jobs?\s+for you|\d+\s+new\s+jobs?|\band\s+\d+\s+more\s+jobs?\b|more\s+jobs?\s+like|we\s+found\s+\d+\s+jobs?|jobs?\s+for\s+you|jobs?\s+near\s+you|saved\s+search|daily digest|weekly digest|recommended jobs|similar jobs|career newsletter|newsletter|unsubscribe from job alerts|people also viewed|who viewed your profile|sponsored|promoted|top picks for you|opportunities for you|matching your profile|based on your profile)\b/i;

const GMAIL_OPPORTUNITY_OR_NOISE_RE =
  /\b(apply now|don'?t miss out|last chance to apply|registration (is )?open|register now|applications? (are|is) (now )?open|we'?re hiring|we are hiring|is hiring|hiring now|hiring alert|open positions?|open roles?|featured jobs?|exciting opportunity|new opportunity|new opening|refer a friend|campus ambassador|webinar|workshop|bootcamp|masterclass|mock interview|interview prep|interview tips|crack the interview|ace (your|the) interview|prepare for (your|the) interview|interview guide|course|certification|scholarship alert|hackathon alert|credit card|loan offer|cashback|discount|coupon|order received|order confirmation|shipment|delivery|tracking number|one-time password|\botp\b|verification code|security alert|password reset|sign-in attempt|invoice|receipt for your|students who applied|people also applied|you may also like)\b/i;

const GMAIL_APPLIED_CONFIRMED_RE =
  /\b(thank you for applying|thanks for applying|thank you for submitting your application|thanks for submitting your application|we (have )?received your application|received your application|application (has been|was|is) (successfully )?(received|submitted|under review|confirmed)|your application (to|for|with) .{1,80}(has been|was|is) (received|submitted)|application confirmation|confirming (receipt of )?your application|successfully applied|you (have )?applied (to|for))\b/i;

const GMAIL_INTERVIEW_RE =
  /\b(invited to (an |the |your )?interview|invitation to interview|schedule (an |your )?interview|interview (scheduled|confirmation|invite|invitation|details|slot|link|round)|phone screen (invitation|scheduled|with)|technical interview (invitation|scheduled|with)|hiring manager (interview|call)|panel interview|shortlisted for (an |the )?(interview|next round)|next steps.{0,40}interview|book a time.{0,40}interview|select a time.{0,40}interview)\b/i;

const GMAIL_ASSESSMENT_RE =
  /\b(online assessment|coding assessment|technical assessment|complete (your|the) (assessment|coding test|online test)|invitation.{0,30}(assessment|hackerrank|codesignal|codility|coding test)|hackerrank.{0,30}(invite|invitation|test|assessment|challenge)|codesignal.{0,30}(invite|invitation|test|assessment)|codility.{0,30}(invite|invitation|test|assessment)|take-?home (assignment|challenge|test))\b/i;

const GMAIL_OFFER_RE =
  /\b(offer letter|job offer|internship offer|pleased to offer you|delighted to offer you|excited to offer you|happy to offer you|extend an offer|formal offer)\b/i;

const GMAIL_REJECTION_RE =
  /\b(unfortunately|regret to inform|not moving forward|will not be moving forward|won'?t be moving forward|decided not to proceed|not selected|application was unsuccessful|move forward with other candidates|other candidates whose)\b/i;

const GMAIL_APPLICATION_REF_RE =
  /\b(your application|you applied|your candidacy|your submission|thank you for your interest in the|following up on your|regarding your application|thank you for interviewing|thank you for completing|shortlisted for)\b/i;

const BOARD_AND_GENERIC_NAMES = new Set([
  'unknown',
  'google',
  'gmail',
  'mail',
  'email',
  'noreply',
  'linkedin',
  'indeed',
  'unstop',
  'internshala',
  'naukri',
  'devfolio',
  'devpost',
  'wellfound',
  'glassdoor',
  'greenhouse',
  'lever',
  'workday',
  'ashby',
  'ashbyhq',
  'smartrecruiters',
  'icims',
  'hackerrank',
  'codesignal',
  'codility',
  'careers',
  'recruiting',
  'talent',
  'jobs',
  'team',
  'india',
  'hr',
  'admissions',
]);

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  if (!Array.isArray(headers)) return '';
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}

function safeIsoDate(rawDate: string): string {
  if (rawDate) {
    const dt = new Date(rawDate);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

function cleanInferredCompany(raw: string): string {
  const cleaned = raw
    .replace(/\b(careers?|recruiting|talent|jobs?|hr|team|no-?reply|noreply|notifications?|admissions?|hiring|acquisition)\b/gi, '')
    .replace(/[-–—|:@]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 60) return '';
  if (BOARD_AND_GENERIC_NAMES.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

function inferCompanyFromEmail(sender: string, subject: string, snippet = ''): string {
  // 1. Try explicit "at <Company>" / "with <Company>" / "application to <Company>" in subject/snippet first
  const textCandidates = [subject, snippet];
  for (const text of textCandidates) {
    const m = text.match(
      /\b(?:application (?:to|at|for|with)|applying to|interview with|offer from|from|at)\s+([A-Z][A-Za-z0-9&.]+(?:\s+[A-Z][A-Za-z0-9&.]+){0,2})/
    );
    if (m?.[1]) {
      const cleaned = cleanInferredCompany(m[1]);
      if (cleaned) return cleaned;
    }
  }

  // 2. Try sender display name (skip job boards & generic senders)
  const fromMatch = sender.match(/^"?([^"<]+)"?\s*</);
  if (fromMatch?.[1]) {
    const cleaned = cleanInferredCompany(fromMatch[1]);
    if (cleaned) return cleaned;
  }

  // 3. Fallback to non-generic sender email domain
  const domainMatch = sender.match(/@([a-z0-9.-]+)\.[a-z]{2,}/i);
  if (domainMatch?.[1]) {
    const parts = domainMatch[1].toLowerCase().split('.').filter(Boolean);
    const ignored = new Set([
      'mail',
      'email',
      'notify',
      'notifications',
      'noreply',
      'jobs',
      'careers',
      'greenhouse',
      'lever',
      'workday',
      'ashbyhq',
      'smartrecruiters',
      'icims',
      'myworkday',
      'gmail',
      'outlook',
      'yahoo',
      'unstop',
      'internshala',
      'linkedin',
      'indeed',
      'naukri',
      'wellfound',
      'glassdoor',
      'devpost',
      'devfolio',
      'hackerrank',
      'codesignal',
      'codility',
    ]);
    const core = parts.find((p) => !ignored.has(p) && p.length > 2);
    if (core && !BOARD_AND_GENERIC_NAMES.has(core)) {
      return core.charAt(0).toUpperCase() + core.slice(1);
    }
  }
  return '';
}

function detectApplicationSignals(subject: string, snippet: string): {
  applicationConfirmed: boolean;
  referencesApplication: boolean;
  isNoise: boolean;
} {
  const hay = `${subject} ${snippet}`.toLowerCase();
  const isNoise = GMAIL_DIGEST_RE.test(hay) || GMAIL_OPPORTUNITY_OR_NOISE_RE.test(hay);
  const applicationConfirmed = !isNoise && GMAIL_APPLIED_CONFIRMED_RE.test(hay);
  const referencesApplication =
    !isNoise && (applicationConfirmed || GMAIL_APPLICATION_REF_RE.test(hay));
  return { applicationConfirmed, referencesApplication, isNoise };
}

function classifyEmailHeuristic(m: {
  id: string;
  sender: string;
  subject: string;
  date: string;
  snippet: string;
}): {
  id: string;
  sender: string;
  subject: string;
  date: string;
  status: 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected';
  company: string;
  role: string;
  applicationConfirmed: boolean;
  referencesApplication: boolean;
} | null {
  const hay = `${m.subject} ${m.snippet}`.toLowerCase();
  const fullHay = `${m.sender} ${hay}`.toLowerCase();
  if (GMAIL_DIGEST_RE.test(fullHay) || GMAIL_OPPORTUNITY_OR_NOISE_RE.test(fullHay)) {
    return null;
  }

  const { applicationConfirmed, referencesApplication } = detectApplicationSignals(
    m.subject,
    m.snippet
  );

  let status: 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected' | null = null;

  if (GMAIL_OFFER_RE.test(hay)) {
    status = 'Offer';
  } else if (
    GMAIL_REJECTION_RE.test(hay) &&
    /\b(application|candidacy|position|role|interview|assessment|hiring process|selection process)\b/.test(
      hay
    )
  ) {
    status = 'Rejected';
  } else if (GMAIL_INTERVIEW_RE.test(hay)) {
    status = 'Interview';
  } else if (GMAIL_ASSESSMENT_RE.test(hay)) {
    status = 'Assessment';
  } else if (applicationConfirmed) {
    status = 'Applied';
  }

  if (!status) return null;

  const company = inferCompanyFromEmail(m.sender, m.subject, m.snippet).slice(0, 120);
  const roleMatch =
    m.subject.match(/\b(?:for|to|position|role)\s*[:\-–]?\s*([A-Za-z0-9/+.,()\- ]{3,80})/i)?.[1] ||
    m.subject;

  return {
    id: m.id,
    sender: m.sender,
    subject: m.subject,
    date: m.date,
    status,
    company,
    role: roleMatch.trim().slice(0, 140),
    applicationConfirmed,
    referencesApplication,
  };
}

interface ParsedHackathonStage {
  id: string;
  label: string;
  date?: string;
  description?: string;
  completed?: boolean;
}

function isSafeExternalHackathonUrl(raw: string): boolean {
  if (!isPublicHttpsUrl(raw)) return false;
  try {
    const parsed = new URL(raw);
    const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      h === '0.0.0.0' ||
      h === 'metadata.google.internal' ||
      h.startsWith('127.') ||
      h.startsWith('169.254.') ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
      h === '::' ||
      h === '::1' ||
      h.startsWith('fe80:') ||
      h.startsWith('fc00:') ||
      h.startsWith('fd') ||
      h.includes(':')
    ) {
      // Allow regular domain names; reject literal IPv6 addresses to avoid loopback/private bypasses
      if (/^[\da-f:]+$/i.test(h) || h === '0.0.0.0' || h === 'metadata.google.internal') {
        return false;
      }
      if (h.startsWith('127.') || h.startsWith('169.254.') || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) {
        return false;
      }
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
      const octets = h.split('.').map(Number);
      if (octets.some((n) => n < 0 || n > 255)) return false;
      if (
        octets[0] === 0 ||
        octets[0] === 10 ||
        octets[0] === 127 ||
        (octets[0] === 169 && octets[1] === 254) ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168) ||
        (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchPublicTextCapped(
  initialUrl: string,
  accept = 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  maxBytes = 1_500_000,
  timeoutMs = 8000
): Promise<{ status: number; contentType: string; text: string; finalUrl: string }> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 4; hop++) {
    if (!isSafeExternalHackathonUrl(currentUrl)) {
      throw new Error('Blocked unsafe URL or redirect target.');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: accept,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) {
        throw new Error('Redirect without location header.');
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const reader = resp.body?.getReader();
    let text = '';
    if (reader) {
      const decoder = new TextDecoder('utf-8');
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          text += decoder.decode(value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes))), { stream: false });
          await reader.cancel().catch(() => undefined);
          break;
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } else {
      text = (await resp.text()).slice(0, maxBytes);
    }

    return { status: resp.status, contentType, text, finalUrl: currentUrl };
  }
  throw new Error('Too many redirects.');
}

function stripHtmlPlain(input: string): string {
  return String(input || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatHackathonDateShort(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    return s.replace(/\s+/g, ' ').slice(0, 60);
  }
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatHackathonDateRange(start?: unknown, end?: unknown): string {
  const a = formatHackathonDateShort(start);
  const b = formatHackathonDateShort(end);
  if (a && b && a !== b) return `${a} – ${b}`;
  return a || b || '';
}

function extractStagesFromJsonLd(html: string): ParsedHackathonStage[] {
  const stages: ParsedHackathonStage[] = [];
  const scripts = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1].trim()) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const subEvents = Array.isArray(obj.subEvent) ? obj.subEvent : [];
        for (let i = 0; i < subEvents.length; i++) {
          const se = subEvents[i] as Record<string, unknown>;
          const label = stripHtmlPlain(String(se.name || '')).slice(0, 90);
          if (!label) continue;
          const date = formatHackathonDateRange(se.startDate, se.endDate);
          const desc = stripHtmlPlain(String(se.description || '')).slice(0, 180);
          stages.push({
            id: `ld_${stages.length + 1}`,
            label,
            ...(date ? { date } : {}),
            ...(desc ? { description: desc } : {}),
            completed: false,
          });
        }
        if (stages.length === 0 && (String(obj['@type'] || '').toLowerCase().includes('event'))) {
          const start = formatHackathonDateShort(obj.startDate);
          const end = formatHackathonDateShort(obj.endDate);
          if (start) {
            stages.push({ id: 'ld_start', label: 'Starts / Registration', date: start, completed: false });
          }
          if (end && end !== start) {
            stages.push({ id: 'ld_end', label: 'Final Submission / Event End', date: end, completed: false });
          }
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }
  return stages.slice(0, 12);
}

const HACK_STAGE_LINE_RE =
  /\b(round\s*\d+|level\s*\d+|phase\s*\d+|stage\s*\d+|registrations?\s*(open|start|close|end|deadline)?|idea\s*submission|abstract\s*submission|submission\s*deadline|submissions?\s*(open|close|due)|prototype\s*(round|submission|phase)?|qualifier|shortlist(?:ing|ed)?|semi[- ]?finals?|grand\s*finale|final\s*(round|submission|pitch|demo)?|judging|results?\s*(announced|out|declared)?|winners?\s*(announced|declared)?|demo\s*day|pitch\s*day|hackathon\s*starts?|hacking\s*(begins|ends))\b/i;

const HACK_DATE_INLINE_RE =
  /\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+\d{4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/i;

function extractStagesFromPlainText(plainText: string): ParsedHackathonStage[] {
  const lines = plainText
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 3 && l.length <= 220);

  const seen = new Set<string>();
  const stages: ParsedHackathonStage[] = [];

  for (let i = 0; i < lines.length && stages.length < 12; i++) {
    const line = lines[i];
    if (!HACK_STAGE_LINE_RE.test(line)) continue;
    // Skip navigation/footer noise
    if (/^(home|login|sign in|register now|share|privacy|terms|cookie|follow us)\b/i.test(line)) continue;

    let label = line;
    let date = '';
    const dateHere = line.match(HACK_DATE_INLINE_RE);
    if (dateHere) {
      date = dateHere[0].trim();
      const stripped = line.replace(dateHere[0], '').replace(/[:\-–—|]+$/g, '').replace(/^[:\-–—|]+/g, '').trim();
      if (stripped.length >= 4 && stripped.length <= 85) {
        label = stripped;
      }
    } else if (i + 1 < lines.length) {
      const nextDate = lines[i + 1].match(HACK_DATE_INLINE_RE);
      if (nextDate && lines[i + 1].length <= 80) {
        date = lines[i + 1].trim();
      }
    }

    // Also capture "Round 1: Title" cleanly
    label = label.replace(/\s+/g, ' ').trim().slice(0, 88);
    if (label.length < 4 || label.split(' ').length > 14) continue;
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (seen.has(key)) continue;
    seen.add(key);

    stages.push({
      id: `html_${stages.length + 1}`,
      label,
      ...(date ? { date: date.slice(0, 70) } : {}),
      completed: false,
    });
  }

  return stages;
}

function normalizeServerStages(raw: unknown): ParsedHackathonStage[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedHackathonStage[] = [];
  for (let i = 0; i < raw.length && out.length < 12; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = stripHtmlPlain(String(obj.label ?? obj.title ?? obj.name ?? '')).slice(0, 90);
    if (!label) continue;
    const date = stripHtmlPlain(String(obj.date ?? obj.dates ?? obj.timeline ?? '')).slice(0, 80);
    const description = stripHtmlPlain(String(obj.description ?? obj.details ?? '')).slice(0, 200);
    out.push({
      id: `stg_${i + 1}`,
      label,
      ...(date ? { date } : {}),
      ...(description ? { description } : {}),
      completed: false,
    });
  }
  return out;
}

app.post('/api/hackathon/details', async (req, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 200) : '';
  const company = typeof req.body?.company === 'string' ? req.body.company.trim().slice(0, 140) : '';

  if (!rawUrl) {
    res.status(400).json({ ok: false, error: 'Hackathon URL is required.' });
    return;
  }
  if (!isSafeExternalHackathonUrl(rawUrl)) {
    res.status(400).json({ ok: false, error: 'Only public http/https hackathon URLs are allowed.' });
    return;
  }

  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    // 1. Unstop public competition API yields exact real rounds + dates
    if (host.includes('unstop.com')) {
      const idMatch = parsed.pathname.match(/-(\d{5,})(?:\/|$)/);
      if (idMatch?.[1]) {
        const compId = idMatch[1];
        const apiUrl = `https://unstop.com/api/public/competition/${compId}`;
        try {
          const resp = await fetchPublicTextCapped(apiUrl, 'application/json,text/plain,*/*', 1_500_000, 8000);
          if (resp.status >= 200 && resp.status < 300) {
            const payload = JSON.parse(resp.text) as {
              data?: {
                competition?: {
                  rounds?: Array<{
                    id?: number | string;
                    title?: string;
                    name?: string;
                    start_date?: string;
                    end_date?: string;
                    details?: string;
                    description?: string;
                  }>;
                  regnRequirements?: { start_regn_dt?: string; end_regn_dt?: string };
                };
              };
            };
            const comp = payload?.data?.competition;
            const rounds = Array.isArray(comp?.rounds) ? comp.rounds : [];
            const mapped: ParsedHackathonStage[] = [];
            if (comp?.regnRequirements?.end_regn_dt) {
              mapped.push({
                id: 'unstop_reg',
                label: 'Registration',
                date: formatHackathonDateRange(comp.regnRequirements.start_regn_dt, comp.regnRequirements.end_regn_dt),
                completed: false,
              });
            }
            for (let i = 0; i < rounds.length && mapped.length < 14; i++) {
              const r = rounds[i];
              const label = stripHtmlPlain(String(r.title || r.name || `Round ${i + 1}`)).slice(0, 90);
              if (!label) continue;
              const date = formatHackathonDateRange(r.start_date, r.end_date);
              const desc = stripHtmlPlain(String(r.details || r.description || '')).slice(0, 200);
              mapped.push({
                id: `unstop_${r.id || i + 1}`,
                label,
                ...(date ? { date } : {}),
                ...(desc ? { description: desc } : {}),
                completed: false,
              });
            }
            if (mapped.length > 0) {
              res.json({
                ok: true,
                stages: mapped,
                source: 'unstop_api',
                blocked: false,
                message: `Loaded ${mapped.length} live round${mapped.length === 1 ? '' : 's'} and dates from Unstop.`,
              });
              return;
            }
          }
        } catch {
          // fall through to HTML fetch
        }
      }
    }

    // 2. Generic public HTML fetch (Devpost, Devfolio, MLH, custom sites)
    const fetched = await fetchPublicTextCapped(rawUrl);
    if (fetched.status === 403 || fetched.status === 429 || fetched.status === 999) {
      res.json({
        ok: true,
        stages: [],
        source: 'fallback',
        blocked: true,
        message: `${parsed.hostname} blocked automated reading (HTTP ${fetched.status}). Edit or add the rounds manually below.`,
      });
      return;
    }
    if (fetched.status < 200 || fetched.status >= 300) {
      res.json({
        ok: true,
        stages: [],
        source: 'fallback',
        blocked: false,
        message: `Could not read schedule from ${parsed.hostname} (HTTP ${fetched.status}). You can customize rounds manually.`,
      });
      return;
    }

    const ldStages = extractStagesFromJsonLd(fetched.text);
    const plain = stripHtmlPlain(fetched.text);
    const textStages = extractStagesFromPlainText(plain);

    const merged: ParsedHackathonStage[] = [];
    const seenLabels = new Set<string>();
    for (const s of [...textStages, ...ldStages]) {
      const k = s.label.toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (!k || seenLabels.has(k)) continue;
      seenLabels.add(k);
      merged.push(s);
      if (merged.length >= 12) break;
    }

    // 3. Optional Gemini refinement if key is configured and deterministic parse is sparse
    if (merged.length < 2 && process.env.GEMINI_API_KEY && plain.length > 150) {
      try {
        const snippet = plain.slice(0, 12000);
        const prompt = `Extract the hackathon rounds, levels, stages, and key dates from this webpage text.
Hackathon: ${title || 'Unknown'} (${company || parsed.hostname})
Return STRICT JSON ONLY as {"stages":[{"label":"Round 1: Idea Submission","date":"15 Jan – 20 Jan 2027","description":"short summary"}]}.
Rules:
- Only include real stages/levels/rounds/deadlines explicitly mentioned in the text.
- Keep labels concise (under 65 chars).
- Do not invent dates; leave "date" empty if missing.
- Max 10 stages.

TEXT:
${snippet}`;
        const interaction = (await ai.interactions.create({
          model: FAST_MODEL,
          input: prompt,
        })) as unknown as InteractionResult;
        const parsedAi = extractJsonBlock<{ stages?: unknown[] }>(interaction.output_text || '', {});
        const aiStages = normalizeServerStages(parsedAi.stages);
        if (aiStages.length > 0) {
          res.json({
            ok: true,
            stages: aiStages,
            source: 'gemini',
            blocked: false,
            message: `Extracted ${aiStages.length} stage${aiStages.length === 1 ? '' : 's'} from ${parsed.hostname}.`,
          });
          return;
        }
      } catch {
        // fall through to deterministic stages
      }
    }

    if (merged.length > 0) {
      res.json({
        ok: true,
        stages: merged,
        source: 'html',
        blocked: false,
        message: `Found ${merged.length} stage${merged.length === 1 ? '' : 's'} / date${merged.length === 1 ? '' : 's'} from ${parsed.hostname}.`,
      });
      return;
    }

    res.json({
      ok: true,
      stages: [],
      source: 'fallback',
      blocked: false,
      message: `No structured rounds or dates were exposed on ${parsed.hostname}. Add or edit the rounds below.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch hackathon details.';
    res.json({
      ok: true,
      stages: [],
      source: 'fallback',
      blocked: /blocked|unsafe/i.test(msg),
      message: `${msg} You can add or customize rounds manually below.`,
    });
  }
});

const SERVER_CLOSED_LISTING_RE =
  /\b(applications?\s+(?:are\s+|have\s+)?closed|registrations?\s+(?:are\s+|have\s+)?closed|no\s+longer\s+accepting(?:\s+applications)?|this\s+(?:job|role|position|opportunity|internship|hackathon)\s+(?:is|has\s+been)\s+(?:closed|expired|filled|ended)|position\s+(?:is|has\s+been)\s+filled|role\s+has\s+been\s+filled|job\s+posting\s+(?:has\s+)?expired|this\s+posting\s+is\s+no\s+longer\s+available|this\s+internship\s+is\s+no\s+longer\s+available|hiring\s+(?:is\s+|has\s+)?closed|listing\s+(?:has\s+)?expired|application\s+deadline\s+(?:has\s+)?passed|submissions?\s+(?:are\s+|have\s+)?closed|event\s+(?:has\s+)?(?:ended|concluded)|hackathon\s+(?:has\s+)?(?:ended|concluded)|winners?\s+announced)\b/i;

const SERVER_MONTH_IDX: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const SERVER_GUIDE_FLUFF_RE =
  /\b(how\s+to\s+(?:get|land|crack|prepare|win|become)|how\s+much\s+do\b.*\bmake|salary\s+guide|salary\s+trends|salary\s*:|your\s+20\d{2}\s+guide|degree\s+pathways?|resume\s*:\s*examples|tips\s+and\s+more|top\s+\d+\s|best\s+\d+\s|why\s+.*\s+failed|interview\s+tips|career\s+advice|opinion:|podcast:|newsletter|stock\s+price|layoffs?\s+at|funding\s+round)\b/i;

const SERVER_PAST_HACKATHON_NEWS_RE =
  /\b(winners?\s+(?:are\s+|have\s+been\s+)?announced|first[- ]round\s+winners?|results?\s+(?:are\s+|have\s+been\s+)?(?:announced|declared|out)|concludes?|concluded|wrapped\s+up|team\s+wins|students?\s+win|wins\s+\d{4}|won\s+(?:first|second|third|top|the|\$|₹)|recap|highlights?|attends?|emphasizes|sole\s+indian\s+academic\s+partner|to\s+be\s+held\s+on)\b/i;

function isGuideOrNewsFluff(text: string): boolean {
  return SERVER_GUIDE_FLUFF_RE.test(String(text || ''));
}

function isPastOrNewsHackathon(text: string): boolean {
  return SERVER_PAST_HACKATHON_NEWS_RE.test(String(text || '')) || SERVER_CLOSED_LISTING_RE.test(String(text || ''));
}

function isListingTextClosed(text: string): boolean {
  return SERVER_CLOSED_LISTING_RE.test(String(text || ''));
}

const SERVER_INLINE_LAST_DATE_RE =
  /\b(?:last\s+date(?:\s+to\s+apply)?|apply\s+by|deadline|closes?|closing(?:\s+date)?|due(?:\s+date)?|ends?\s+on|submissions?\s+(?:due|close))\s*[:\-–—]?\s*([A-Za-z0-9,'’/\-\s]{4,36})/i;

function normalizePlausibleIsoDate(year: number, monthIdx: number, day: number): string {
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || !Number.isFinite(day)) return '';
  if (year < 2024 || year > 2035 || monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return '';
  const check = new Date(year, monthIdx, day);
  if (check.getFullYear() !== year || check.getMonth() !== monthIdx || check.getDate() !== day) return '';
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseFlexibleDateToIso(raw: string): string {
  const seg = String(raw || '').trim();
  if (!seg) return '';
  const iso = seg.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return normalizePlausibleIsoDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  const slash = seg.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const y = Number(slash[3]);
    // Assume DD/MM/YYYY when a > 12, else DD/MM default
    return a > 12
      ? normalizePlausibleIsoDate(y, b - 1, a)
      : normalizePlausibleIsoDate(y, b - 1, a);
  }

  const dmy = seg.match(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*['’]\s*(\d{2})|[,\s]+(20\d{2}))?\b/i);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = SERVER_MONTH_IDX[dmy[2].toLowerCase()];
    const now = new Date();
    let year = dmy[4] ? Number(dmy[4]) : dmy[3] ? 2000 + Number(dmy[3]) : now.getFullYear();
    if (!dmy[3] && !dmy[4]) {
      const approx = (new Date(year, month, day).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
      if (approx < -180) year += 1;
      else if (approx > 240) year -= 1;
    }
    return normalizePlausibleIsoDate(year, month, day);
  }

  const mdy = seg.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:\s*['’]\s*(\d{2})|[,\s]+(20\d{2}))?\b/i);
  if (mdy) {
    const month = SERVER_MONTH_IDX[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    const now = new Date();
    let year = mdy[4] ? Number(mdy[4]) : mdy[3] ? 2000 + Number(mdy[3]) : now.getFullYear();
    if (!mdy[3] && !mdy[4]) {
      const approx = (new Date(year, month, day).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
      if (approx < -180) year += 1;
      else if (approx > 240) year -= 1;
    }
    return normalizePlausibleIsoDate(year, month, day);
  }

  return '';
}

function extractServerLastDate(text: string): string {
  const m = String(text || '').match(SERVER_INLINE_LAST_DATE_RE);
  if (!m?.[1]) return '';
  return parseFlexibleDateToIso(m[1]);
}

function extractDeadlineFromHtml(html: string): string {
  const raw = String(html || '');
  if (!raw) return '';
  // 1. Standard Schema.org JobPosting validThrough (used by Internshala, LinkedIn, Indeed, Workday, etc.)
  const vtMatch = raw.match(/"validThrough"\s*:\s*"([^"]{6,40})"/i);
  if (vtMatch?.[1]) {
    const iso = parseFlexibleDateToIso(vtMatch[1]);
    if (iso) return iso;
  }
  // 2. Visible text fallback (scripts/styles stripped to avoid JS identifiers like deadlineMs)
  const plain = stripHtmlPlain(raw).slice(0, 30000);
  return extractServerLastDate(plain);
}

function isFeedDateOlderThanDays(raw: string, maxDays: number): boolean {
  const ts = Date.parse(String(raw || '').trim());
  if (Number.isNaN(ts)) return false;
  return (Date.now() - ts) / (1000 * 60 * 60 * 24) > maxDays;
}

function isEndDateStrictlyPast(raw: string): boolean {
  const s = String(raw || '').replace(/[–—]/g, '-').trim();
  if (!s) return false;
  const now = new Date();
  const cutoff = now.getTime() - 12 * 60 * 60 * 1000;
  const dates: number[] = [];

  for (const m of s.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  for (const m of s.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\s*-\s*(\d{1,2})(?:[,\s]+(20\d{2}))?\b/gi)) {
    const month = SERVER_MONTH_IDX[m[1].toLowerCase()];
    const endDay = Number(m[2]);
    let year = m[3] ? Number(m[3]) : now.getFullYear();
    if (!m[3]) {
      const approx = (new Date(year, month, endDay).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
      if (approx < -180) year += 1;
      else if (approx > 240) year -= 1;
    }
    const d = new Date(year, month, endDay, 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  for (const m of s.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:[,\s]+(20\d{2}))?\b/gi)) {
    const month = SERVER_MONTH_IDX[m[1].toLowerCase()];
    const day = Number(m[2]);
    const tailYear = m[3] ? Number(m[3]) : Number(s.slice(m.index || 0, (m.index || 0) + 48).match(/\b(20\d{2})\b/)?.[1] || 0);
    let year = tailYear || now.getFullYear();
    if (!tailYear) {
      const approx = (new Date(year, month, day).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
      if (approx < -180) year += 1;
      else if (approx > 240) year -= 1;
    }
    const d = new Date(year, month, day, 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }
  for (const m of s.matchAll(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:[,\s]+(20\d{2}))?\b/gi)) {
    const day = Number(m[1]);
    const month = SERVER_MONTH_IDX[m[2].toLowerCase()];
    let year = m[3] ? Number(m[3]) : now.getFullYear();
    if (!m[3]) {
      const approx = (new Date(year, month, day).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
      if (approx < -180) year += 1;
      else if (approx > 240) year -= 1;
    }
    const d = new Date(year, month, day, 23, 59, 59, 999);
    if (!Number.isNaN(d.getTime())) dates.push(d.getTime());
  }

  if (dates.length === 0) return false;
  return Math.max(...dates) < cutoff;
}

app.post('/api/opportunities/check-status', async (req, res) => {
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const items = rawItems.slice(0, 120) as Array<{ id?: unknown; url?: unknown; source?: unknown }>;

  if (items.length === 0) {
    res.json({ ok: true, results: [] });
    return;
  }

  type CheckResult = { id: string; status: 'open' | 'closed' | 'broken' | 'unknown'; reason?: string; lastDate?: string };

  const checkSingle = async (item: { id?: unknown; url?: unknown; source?: unknown }): Promise<CheckResult> => {
    const id = String(item.id || '').trim().slice(0, 160);
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!id || !url || !isSafeExternalHackathonUrl(url)) {
      return { id, status: 'unknown' };
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { id, status: 'unknown' };
    }
    const host = parsed.hostname.toLowerCase();

    // Skip redirect aggregators, Gmail links, and search pages
    if (
      host === 'news.google.com' ||
      host === 'mail.google.com' ||
      (host.includes('google.') && parsed.pathname.startsWith('/search'))
    ) {
      return { id, status: 'unknown' };
    }

    try {
      // 1. Greenhouse API fast exact check
      if (host.endsWith('greenhouse.io')) {
        const ghMatch = parsed.pathname.match(/^\/([^/]+)\/jobs\/(\d+)/);
        if (ghMatch) {
          const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(ghMatch[1])}/jobs/${encodeURIComponent(ghMatch[2])}`;
          const r = await fetchPublicTextCapped(apiUrl, 'application/json', 250_000, 4500);
          if (r.status === 404 || r.status === 410) {
            return { id, status: 'closed', reason: 'Greenhouse listing closed (404)' };
          }
          if (r.status >= 200 && r.status < 300) {
            return { id, status: 'open' };
          }
          return { id, status: 'unknown' };
        }
      }

      // 2. Lever API fast exact check
      if (host === 'jobs.lever.co') {
        const lvMatch = parsed.pathname.match(/^\/([^/]+)\/([a-f0-9-]{8,})/i);
        if (lvMatch) {
          const apiUrl = `https://api.lever.co/v0/postings/${encodeURIComponent(lvMatch[1])}/${encodeURIComponent(lvMatch[2])}?mode=json`;
          const r = await fetchPublicTextCapped(apiUrl, 'application/json', 250_000, 4500);
          if (r.status === 404 || r.status === 410) {
            return { id, status: 'closed', reason: 'Lever listing closed (404)' };
          }
          if (r.status >= 200 && r.status < 300) {
            return { id, status: 'open' };
          }
          return { id, status: 'unknown' };
        }
      }

      // 3. Unstop public competition API check
      if (host.includes('unstop.com')) {
        const idMatch = parsed.pathname.match(/-(\d{5,})(?:\/|$)/);
        if (idMatch?.[1]) {
          const apiUrl = `https://unstop.com/api/public/competition/${idMatch[1]}`;
          const r = await fetchPublicTextCapped(apiUrl, 'application/json', 500_000, 4500);
          if (r.status === 404 || r.status === 410) {
            return { id, status: 'closed', reason: 'Unstop opportunity removed' };
          }
          if (r.status >= 200 && r.status < 300) {
            const payload = JSON.parse(r.text) as {
              data?: {
                competition?: {
                  status?: string;
                  end_date?: string;
                  regnRequirements?: { end_regn_dt?: string; show_deadline?: boolean };
                };
              };
            };
            const comp = payload?.data?.competition;
            const st = String(comp?.status || '').toLowerCase();
            if (st === 'closed' || st === 'expired' || st === 'ended') {
              return { id, status: 'closed', reason: `Unstop status: ${st}` };
            }
            const regEnd = String(comp?.regnRequirements?.end_regn_dt || '');
            const evEnd = String(comp?.end_date || '');
            const bestIso = parseFlexibleDateToIso(regEnd) || parseFlexibleDateToIso(evEnd);
            if (regEnd && isEndDateStrictlyPast(regEnd) && (!evEnd || isEndDateStrictlyPast(evEnd))) {
              return { id, status: 'closed', reason: 'Unstop registration closed', ...(bestIso ? { lastDate: bestIso } : {}) };
            }
            return { id, status: 'open', ...(bestIso ? { lastDate: bestIso } : {}) };
          }
          return { id, status: 'unknown' };
        }
      }

      // 4. Generic public HTML check (+ real closing date extraction)
      const r = await fetchPublicTextCapped(url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 512_000, 4500);
      if (r.status === 404 || r.status === 410) {
        return { id, status: 'broken', reason: `HTTP ${r.status}` };
      }
      if (r.status === 403 || r.status === 429 || r.status === 999 || r.status < 200 || r.status >= 300) {
        return { id, status: 'unknown' };
      }
      const lastDate = extractDeadlineFromHtml(r.text);
      const plain = stripHtmlPlain(r.text).slice(0, 20000);
      if (SERVER_CLOSED_LISTING_RE.test(plain)) {
        const hit = plain.match(SERVER_CLOSED_LISTING_RE)?.[0] || 'closed';
        return { id, status: 'closed', reason: `Page reports: "${hit.slice(0, 60)}"`, ...(lastDate ? { lastDate } : {}) };
      }
      if (lastDate && isEndDateStrictlyPast(lastDate)) {
        return { id, status: 'closed', reason: `Last date passed (${lastDate})`, lastDate };
      }
      return { id, status: 'open', ...(lastDate ? { lastDate } : {}) };
    } catch {
      return { id, status: 'unknown' };
    }
  };

  // Run checks with bounded concurrency (10 at a time) and a 22s overall budget
  const results: CheckResult[] = [];
  const CONCURRENCY = 10;
  const deadlineMs = Date.now() + 22_000;
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    if (Date.now() >= deadlineMs) break;
    const chunk = items.slice(i, i + CONCURRENCY);
    const chunkRes = await Promise.all(chunk.map(checkSingle));
    results.push(...chunkRes);
  }

  res.json({ ok: true, results });
});

app.post('/api/gmail/sync-batch', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ') || authHeader.slice(7).trim().length < 10) {
    res.status(401).json({ error: 'Gmail not connected. Click Add Gmail first.' });
    return;
  }

  try {
    const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
    listUrl.searchParams.set('maxResults', '50');
    listUrl.searchParams.set('q', 'newer_than:14d');

    const listRes = await fetch(listUrl.toString(), {
      headers: { Authorization: authHeader },
    });
    if (!listRes.ok) {
      let apiReason = '';
      let apiMessage = '';
      try {
        const errJson = (await listRes.json()) as {
          error?: { message?: string; errors?: Array<{ reason?: string }> };
        };
        apiMessage = String(errJson?.error?.message || '').trim();
        apiReason = String(errJson?.error?.errors?.[0]?.reason || '').trim();
      } catch {
        // ignore non-JSON body
      }

      if (listRes.status === 401) {
        res.status(401).json({
          code: 'gmail_expired',
          error: 'Gmail session expired. Click Add Gmail to reconnect.',
        });
        return;
      }
      if (listRes.status === 403) {
        if (apiReason === 'insufficientPermissions' || /insufficient.*scope|insufficient.*permission/i.test(apiMessage)) {
          res.status(403).json({
            code: 'gmail_scope_missing',
            error:
              'Gmail read permission was not granted. Click Add Gmail and check the box allowing read-only Gmail access.',
          });
          return;
        }
        if (apiReason === 'accessNotConfigured' || /has not been used in project|disabled/i.test(apiMessage)) {
          res.status(403).json({
            code: 'gmail_api_disabled',
            error:
              'Gmail API is not enabled for this Google Cloud project yet. Enable "Gmail API" in Google Cloud Console and retry.',
          });
          return;
        }
        res.status(403).json({
          code: 'gmail_forbidden',
          error: apiMessage || 'Gmail access denied (HTTP 403). Reconnect Gmail and allow read-only access.',
        });
        return;
      }
      res.status(listRes.status).json({
        error: apiMessage || `Gmail API returned HTTP ${listRes.status}.`,
      });
      return;
    }

    const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
    const refs = listData.messages ?? [];
    if (refs.length === 0) {
      res.json({
        events: [],
        snippets: [],
        scannedCount: 0,
        filteredCount: 0,
        ignoredCount: 0,
        geminiCallsUsed: 0,
        classifierMode: 'rules',
      });
      return;
    }

    // Fetch lightweight metadata + snippet only (fast & quota-friendly)
    const allMessages: Array<{
      id: string;
      sender: string;
      subject: string;
      date: string;
      snippet: string;
    }> = [];

    for (let i = 0; i < refs.length; i += 8) {
      const slice = refs.slice(i, i + 8);
      const batch = await Promise.all(
        slice.map(async (ref) => {
          const r = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
              ref.id
            )}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
            { headers: { Authorization: authHeader } }
          );
          if (!r.ok) return null;
          const m = (await r.json()) as any;
          const headers = m.payload?.headers;
          const rawDate = getHeader(headers, 'Date');
          return {
            id: String(m.id || ref.id),
            sender: getHeader(headers, 'From').slice(0, 120),
            subject: getHeader(headers, 'Subject').slice(0, 180) || '(No subject)',
            date: safeIsoDate(rawDate),
            snippet: String(m.snippet || '').slice(0, 320),
          };
        })
      );
      for (const item of batch) if (item) allMessages.push(item);
    }

    // Strict plain-JS filtering: require high-precision phrases AND block digests, promos, opportunities, prep emails
    const matched = allMessages.filter((m) => {
      const hay = `${m.subject} ${m.snippet} ${m.sender}`.toLowerCase();
      if (GMAIL_DIGEST_RE.test(hay) || GMAIL_OPPORTUNITY_OR_NOISE_RE.test(hay)) return false;
      return GMAIL_KEYWORDS.some((kw) => hay.includes(kw));
    });

    if (matched.length === 0) {
      res.json({
        events: [],
        snippets: [],
        scannedCount: allMessages.length,
        filteredCount: 0,
        ignoredCount: 0,
        geminiCallsUsed: 0,
        classifierMode: 'rules',
      });
      return;
    }

    // Browser Key Pool mode: return ONLY matched short snippets without calling Gemini on server
    if (req.body?.skipClassify === true) {
      res.json({
        snippets: matched.slice(0, 25).map((m) => ({
          id: m.id,
          sender: m.sender,
          subject: m.subject,
          date: m.date,
          snippet: m.snippet.slice(0, 240),
        })),
        scannedCount: allMessages.length,
        filteredCount: matched.length,
        ignoredCount: 0,
        geminiCallsUsed: 0,
        classifierMode: 'rules',
      });
      return;
    }

    const candidates = matched.slice(0, 25);
    const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());

    if (hasGeminiKey) {
      try {
        const batchInput = candidates.map((m) => ({
          id: m.id,
          from: m.sender,
          subject: m.subject,
          date: m.date,
          snippet: m.snippet.slice(0, 240),
        }));

        const prompt = [
          'Classify each email strictly. Default to "Ignore" unless the email is DIRECT personal correspondence about an application the user ALREADY submitted.',
          'Rules:',
          '- Return "Ignore" for: job alerts, newsletters, new job/internship opportunities, "apply now" emails, webinars, workshops, courses, mock interviews, interview prep/tips, recruiter cold outreach, hackathon/registration invites, bank/store offers, or anything unrelated.',
          '- Return "Applied" ONLY if the email explicitly confirms the user submitted an application (e.g. "thank you for applying", "we received your application", "application confirmation"). Set applicationConfirmed=true only in that case.',
          '- Return "Assessment", "Interview", "Offer", or "Rejected" ONLY for a direct status update/invitation regarding an actual hiring process the user is in. Set referencesApplication=true if it explicitly mentions their application/candidacy/previous round.',
          '- Set company to the actual employer (never "Gmail", "LinkedIn", "Internshala", "Unstop", "Indeed", "Naukri", or "Unknown").',
          'Return ONLY JSON: {"results": [{"id": string, "status": string, "company": string, "role": string, "applicationConfirmed": boolean, "referencesApplication": boolean}]}.',
          JSON.stringify(batchInput),
        ].join('\n');

        const interaction = (await ai.interactions.create({
          model: FAST_MODEL,
          input: prompt,
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                results: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      status: {
                        type: 'string',
                        enum: ['Applied', 'Assessment', 'Interview', 'Offer', 'Rejected', 'Ignore'],
                      },
                      company: { type: 'string' },
                      role: { type: 'string' },
                      applicationConfirmed: { type: 'boolean' },
                      referencesApplication: { type: 'boolean' },
                    },
                    required: ['id', 'status', 'company', 'role', 'applicationConfirmed', 'referencesApplication'],
                  },
                },
              },
              required: ['results'],
            },
          },
        } as unknown as Parameters<typeof ai.interactions.create>[0])) as unknown as InteractionResult;

        const parsed = extractJsonBlock<{
          results?: Array<{
            id: string;
            status: string;
            company: string;
            role: string;
            applicationConfirmed?: boolean;
            referencesApplication?: boolean;
          }>;
        }>(interaction.output_text ?? '', { results: [] });

        const byId = new Map((parsed.results ?? []).map((r) => [r.id, r]));
        const events = candidates
          .map((m) => {
            const cls = byId.get(m.id);
            if (!cls || cls.status === 'Ignore') return null;
            const signals = detectApplicationSignals(m.subject, m.snippet);
            if (signals.isNoise) return null;
            const confirmed = Boolean(cls.applicationConfirmed && signals.applicationConfirmed);
            // Hard guard: never emit "Applied" unless the email text itself proves application was submitted
            if (cls.status === 'Applied' && !confirmed) return null;
            return {
              id: m.id,
              sender: m.sender,
              subject: m.subject,
              date: m.date,
              status: cls.status as 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected',
              company: cleanInferredCompany(String(cls.company || '')).slice(0, 120),
              role: String(cls.role || '').trim().slice(0, 140),
              applicationConfirmed: confirmed,
              referencesApplication: Boolean(cls.referencesApplication || signals.referencesApplication),
            };
          })
          .filter(Boolean);

        res.json({
          events,
          scannedCount: allMessages.length,
          filteredCount: matched.length,
          ignoredCount: Math.max(0, candidates.length - events.length),
          geminiCallsUsed: 1,
          classifierMode: 'gemini',
        });
        return;
      } catch (aiErr) {
        console.warn('Gemini Gmail classification failed, using rule-based fallback:', aiErr);
      }
    }

    // Rule-based fallback classifier (works reliably without GEMINI_API_KEY or when AI quota is hit)
    const fallbackEvents = candidates.map(classifyEmailHeuristic).filter(Boolean);
    res.json({
      events: fallbackEvents,
      scannedCount: allMessages.length,
      filteredCount: matched.length,
      ignoredCount: Math.max(0, candidates.length - fallbackEvents.length),
      geminiCallsUsed: 0,
      classifierMode: 'rules',
      warning: hasGeminiKey
        ? 'Used built-in rule matcher (AI classifier unavailable).'
        : 'Used built-in rule matcher (no AI key configured).',
    });
  } catch (err) {
    const info = getApiErrorStatus(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Mount Vite middleware in dev, or serve static dist in production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ApplyDesk server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
