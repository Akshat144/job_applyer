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
          reason: 'ATS form + resume upload',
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
          reason: 'ATS form + resume upload',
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
  ['"AI hackathon" OR "coding hackathon" OR "online hackathon"', 'Hackathon', 'Hackathons'],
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
    const TOTAL_STEPS = 7;
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    const todayStr = new Date().toISOString().slice(0, 10);

    let excludedCount = 0;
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
            reason: `${loc || 'Remote'} · ATS form`,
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
            reason: `${loc || 'Remote'} · ATS form`,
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
            reason: 'Remote · Public API',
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
            reason: 'Public API',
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
          collected.push({
            id: makeLiveJobId('Devpost', org, title, url),
            source: 'Devpost',
            company: org,
            role: title,
            track: 'Hackathon',
            location: loc,
            deadlineOrPosted: stripTags(String(it?.submission_period_dates || ''), 60) || todayStr,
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
          if (st === 'expired' || st === 'closed' || st === 'ended') continue;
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
        if (!passesRules(role, `${loc} ${stipend}`, track)) continue;
        collected.push({
          id: makeLiveJobId('Internshala', company, role, url),
          source: 'Internshala',
          company,
          role,
          track,
          location: loc,
          deadlineOrPosted: todayStr,
          url,
          platform_url: url,
          reason: `${loc} · ${label}`,
          summary: [loc, stipend].filter(Boolean).join(' · '),
          link_status: 'verified',
        });
        ishKept++;
      }
    }
    platforms.push({ platform: 'Internshala', scanned: ishScanned, autoSubmitted: 0, needsAction: ishKept, skipped: ishSkipped, notes: 'Live HTML scrape (3 categories)' });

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
        const finalTrack = classifyLiveTrack(it.title, it.summary, track);
        if (!passesRules(it.title, it.summary, finalTrack)) continue;
        collected.push({
          id: makeLiveJobId('Web RSS', it.publisher || 'Web Discovery', it.title, url),
          source: 'Web RSS',
          company: it.publisher || 'Web Discovery',
          role: it.title,
          track: finalTrack,
          location: '',
          deadlineOrPosted: it.pubDate || todayStr,
          url,
          platform_url: url,
          reason: `${label} · Open-web discovery`,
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
    const portalResults = await Promise.all(
      LIVE_PORTAL_SOURCES.map(async (src) => {
        const u = `https://news.google.com/rss/search?q=${encodeURIComponent(src.query)}&hl=en-IN&gl=IN&ceid=IN:en`;
        return { src, r: await fetchWithTimeout(u) };
      })
    );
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
        const finalTrack = classifyLiveTrack(it.title, it.summary, src.defaultCat);
        if (!passesRules(it.title, it.summary, finalTrack)) continue;
        collected.push({
          id: makeLiveJobId(src.label, it.publisher || src.label, it.title, url),
          source: src.label,
          company: it.publisher || src.label,
          role: it.title,
          track: finalTrack,
          location: '',
          deadlineOrPosted: it.pubDate || todayStr,
          url,
          platform_url: url,
          reason: `${src.domain} · RSS discovery`,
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
      droppedClosed: 0,
      droppedExcluded: excludedCount,
      deduplicatedCount: dedupCount,
      blockedByAntiBot: antibotCount,
      totalSkipped,
      aiCallsUsed: 0,
      platforms,
      skippedOrBlocked: blockedEvents.slice(0, 100),
      blockedEvents: blockedEvents.slice(0, 100),
      notes: `Live scrape across ${platforms.length} sources directly to frontend · ${uniqueJobs.length} verified roles/hackathons · 0 AI calls.`,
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
  'application',
  'applied',
  'received',
  'interview',
  'assessment',
  'shortlisted',
  'shortlist',
  'offer',
  'unfortunately',
  'thank you for applying',
  'thanks for applying',
  'research',
  'hackerrank',
  'codesignal',
  'codility',
  'coding test',
  'online test',
  'internship',
  'fellowship',
  'next steps',
  'rejected',
  'not moving forward',
  'regret to inform',
  'candidacy',
  'hiring',
  'round',
  'waitlist',
  'selected',
  'congratulations',
];

const GMAIL_DIGEST_RE =
  /\b(job alert|jobs matching|new jobs for you|daily digest|weekly digest|recommended jobs|career newsletter|unsubscribe from job alerts|people also viewed|who viewed your profile|sponsored|promoted|top picks for you)\b/i;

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

function inferCompanyFromEmail(sender: string, subject: string): string {
  const fromMatch = sender.match(/^"?([^"<]+)"?\s*</);
  if (fromMatch?.[1]) {
    const name = fromMatch[1]
      .replace(/\b(careers?|recruiting|talent|jobs?|hr|team|no-?reply|noreply|notifications?|admissions?)\b/gi, '')
      .replace(/[-–—|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (name && name.length >= 2 && name.length <= 60) {
      return name;
    }
  }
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
    ]);
    const core = parts.find((p) => !ignored.has(p) && p.length > 1) || parts[0];
    if (core) return core.charAt(0).toUpperCase() + core.slice(1);
  }
  const subjMatch = subject.match(/\b(?:at|from|with|for)\s+([A-Z][A-Za-z0-9&.\- ]{1,40})/);
  if (subjMatch?.[1]) return subjMatch[1].trim();
  return 'Unknown';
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
} | null {
  const hay = `${m.subject} ${m.snippet}`.toLowerCase();
  const fullHay = `${m.sender} ${hay}`.toLowerCase();
  if (GMAIL_DIGEST_RE.test(fullHay)) return null;

  let status: 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected' | null = null;

  if (/\b(offer letter|job offer|pleased to offer|delighted to offer|congratulations.*offer|selected for the)\b/.test(hay)) {
    status = 'Offer';
  } else if (
    /\b(unfortunately|regret to inform|not moving forward|not selected|decided not to proceed|won't be moving forward|will not be moving forward|application was unsuccessful|rejected|other candidates)\b/.test(
      hay
    )
  ) {
    status = 'Rejected';
  } else if (
    /\b(interview|schedule a call|phone screen|technical round|hiring manager call|zoom call|google meet|panel round|shortlisted.*interview|next round)\b/.test(
      hay
    )
  ) {
    status = 'Interview';
  } else if (
    /\b(assessment|hackerrank|codesignal|codility|coding test|online test|take-home|assignment|technical challenge|aptitude test|complete your test)\b/.test(
      hay
    )
  ) {
    status = 'Assessment';
  } else if (
    /\b(thank you for applying|thanks for applying|application received|received your application|application submitted|application confirmation|your application to|your application for|we have received your|applied for|shortlisted)\b/.test(
      hay
    )
  ) {
    status = 'Applied';
  }

  if (!status) return null;

  const roleMatch =
    m.subject.match(/\b(?:for|to|position|role)\s*[:\-–]?\s*([A-Za-z0-9/+.,()\- ]{3,80})/i)?.[1] ||
    m.subject;

  return {
    id: m.id,
    sender: m.sender,
    subject: m.subject,
    date: m.date,
    status,
    company: inferCompanyFromEmail(m.sender, m.subject).slice(0, 120),
    role: roleMatch.trim().slice(0, 140),
  };
}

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
            snippet: String(m.snippet || '').slice(0, 260),
          };
        })
      );
      for (const item of batch) if (item) allMessages.push(item);
    }

    // Plain-JS keyword filtering + skip job-alert digests BEFORE touching any LLM
    const matched = allMessages.filter((m) => {
      const hay = `${m.subject} ${m.snippet} ${m.sender}`.toLowerCase();
      if (GMAIL_DIGEST_RE.test(hay)) return false;
      return GMAIL_KEYWORDS.some((kw) => hay.includes(kw));
    });

    if (matched.length === 0) {
      res.json({
        events: [],
        snippets: [],
        scannedCount: allMessages.length,
        filteredCount: 0,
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
          snippet: m.snippet.slice(0, 200),
        })),
        scannedCount: allMessages.length,
        filteredCount: matched.length,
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
          snippet: m.snippet.slice(0, 200),
        }));

        const prompt = [
          'Classify each job/research application email snippet into one status:',
          '"Applied", "Assessment", "Interview", "Offer", "Rejected", or "Ignore" (for digests, newsletters, promotions, unrelated).',
          'Return ONLY JSON: {"results": [{"id": string, "status": string, "company": string, "role": string}]}.',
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
                    },
                    required: ['id', 'status', 'company', 'role'],
                  },
                },
              },
              required: ['results'],
            },
          },
        } as unknown as Parameters<typeof ai.interactions.create>[0])) as unknown as InteractionResult;

        const parsed = extractJsonBlock<{
          results?: Array<{ id: string; status: string; company: string; role: string }>;
        }>(interaction.output_text ?? '', { results: [] });

        const byId = new Map((parsed.results ?? []).map((r) => [r.id, r]));
        const events = candidates
          .map((m) => {
            const cls = byId.get(m.id);
            if (!cls || cls.status === 'Ignore') return null;
            return {
              id: m.id,
              sender: m.sender,
              subject: m.subject,
              date: m.date,
              status: cls.status as 'Applied' | 'Assessment' | 'Interview' | 'Offer' | 'Rejected',
              company: String(cls.company || '').trim().slice(0, 120),
              role: String(cls.role || '').trim().slice(0, 140),
            };
          })
          .filter(Boolean);

        res.json({
          events,
          scannedCount: allMessages.length,
          filteredCount: matched.length,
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
