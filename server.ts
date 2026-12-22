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
  'offer',
  'unfortunately',
  'thank you for applying',
  'research',
];

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  if (!Array.isArray(headers)) return '';
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}

app.post('/api/gmail/sync-batch', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Gmail not connected. Click Connect Gmail first.' });
    return;
  }

  try {
    const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
    listUrl.searchParams.set('maxResults', '40');
    listUrl.searchParams.set('q', 'newer_than:14d');

    const listRes = await fetch(listUrl.toString(), {
      headers: { Authorization: authHeader },
    });
    if (listRes.status === 401 || listRes.status === 403) {
      res.status(401).json({ error: 'Gmail session expired. Reconnect Gmail and try again.' });
      return;
    }
    if (!listRes.ok) {
      res.status(listRes.status).json({ error: `Gmail API HTTP ${listRes.status}` });
      return;
    }

    const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
    const refs = listData.messages ?? [];
    if (refs.length === 0) {
      res.json({ events: [], snippets: [], scannedCount: 0, filteredCount: 0, geminiCallsUsed: 0 });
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
          const date = rawDate ? new Date(rawDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
          return {
            id: String(m.id || ref.id),
            sender: getHeader(headers, 'From').slice(0, 120),
            subject: getHeader(headers, 'Subject').slice(0, 180) || '(No subject)',
            date,
            snippet: String(m.snippet || '').slice(0, 260),
          };
        })
      );
      for (const item of batch) if (item) allMessages.push(item);
    }

    // Strict plain-JS keyword filtering BEFORE touching any LLM
    const matched = allMessages.filter((m) => {
      const hay = `${m.subject} ${m.snippet} ${m.sender}`.toLowerCase();
      return GMAIL_KEYWORDS.some((kw) => hay.includes(kw));
    });

    if (matched.length === 0) {
      res.json({
        events: [],
        snippets: [],
        scannedCount: allMessages.length,
        filteredCount: 0,
        geminiCallsUsed: 0,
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
      });
      return;
    }

    if (!requireApiKey(res)) return;

    const batchInput = matched.slice(0, 25).map((m) => ({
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
    const events = matched
      .slice(0, 25)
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
