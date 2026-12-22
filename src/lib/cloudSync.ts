import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AppliedRow,
  FeedConfig,
  GeminiUsageDaily,
  KeywordRules,
  NeedsActionRow,
  PlatformLink,
  RunLogBlockedEntry,
  RunLogData,
  RunLogPlatformEntry,
  StudentProfile,
  decodeHackathonNotes,
  encodeHackathonNotes,
  mapHackathonStageToStatus,
  normalizeFingerprint,
  normalizeOpportunityUrl,
  normalizeTrack,
} from '../types';
import { DismissedStore } from './localStore';
import { db, handleFirestoreError, OperationType } from './firebase';

const MAX_ROWS_QUERY = 500;
const MAX_PLATFORMS_QUERY = 100;
const MAX_DISMISSED = 300;
const BATCH_CHUNK = 350;

export interface WorkspaceSnapshot {
  profile: StudentProfile;
  appliedRows: AppliedRow[];
  needsRows: NeedsActionRow[];
  platforms: PlatformLink[];
  feedConfig: FeedConfig;
  keywordRules: KeywordRules;
  dismissedStore: DismissedStore;
  runLog: RunLogData | null;
  geminiUsage: GeminiUsageDaily;
}

export interface KnownCloudIds {
  applied: Set<string>;
  needsAction: Set<string>;
  platforms: Set<string>;
  privateDocs: Set<string>;
}

function clamp(raw: unknown, maxLen: number): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

function clampInt(raw: unknown, max = 1_000_000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n)));
}

function clampStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = clamp(item, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function hashShort(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function toFirestoreDocId(rawId: string): string {
  const safe = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (safe && safe === rawId && safe.length <= 120) {
    return safe;
  }
  const suffix = hashShort(String(rawId || Math.random()));
  const base = (safe || 'item').slice(0, 108);
  return `${base}_${suffix}`;
}

function sanitizeProfilePayload(uid: string, profile: StudentProfile, isCreate: boolean) {
  const payload: Record<string, unknown> = {
    fullName: clamp(profile.fullName, 120),
    email: clamp(profile.email, 160),
    phone: clamp(profile.phone, 40),
    college: clamp(profile.college, 160),
    branch: clamp(profile.branch, 120),
    graduationYear: clamp(profile.graduationYear, 20),
    cgpa: clamp(profile.cgpa, 20),
    skills: clamp(profile.skills, 4000),
    githubUrl: clamp(profile.githubUrl, 300),
    linkedinUrl: clamp(profile.linkedinUrl, 300),
    portfolioUrl: clamp(profile.portfolioUrl, 300),
    location: clamp(profile.location, 140),
    workAuthorization: clamp(profile.workAuthorization, 120),
    resumeFileName: clamp(profile.resumeFileName, 200),
    resumeText: String(profile.resumeText ?? '').slice(0, 45000),
    profileUpdatedAt: clamp(profile.updatedAt, 60),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) payload.ownerId = uid;
  return payload;
}

function sanitizeFeedSettingsPayload(
  uid: string,
  feedConfig: FeedConfig,
  keywordRules: KeywordRules,
  isCreate: boolean
) {
  const payload: Record<string, unknown> = {
    feedUrl: clamp(feedConfig.feedUrl, 600),
    runLogUrl: clamp(feedConfig.runLogUrl, 600),
    greenhouseBoards: clamp(feedConfig.greenhouseBoards, 1000),
    leverBoards: clamp(feedConfig.leverBoards, 1000),
    lastSyncedAt: clamp(feedConfig.lastSyncedAt, 60),
    includeKeywords: clampStringList(keywordRules.include, 80, 120),
    excludeKeywords: clampStringList(keywordRules.exclude, 80, 120),
    matchResumeKeywords: Boolean(keywordRules.matchResumeKeywords),
    resumeSyncedKeywords: clampStringList(keywordRules.resumeSyncedKeywords, 80, 120),
    keywordsUpdatedAt: clamp(keywordRules.keywordsUpdatedAt, 60),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) payload.ownerId = uid;
  return payload;
}

function sanitizeDismissedPayload(uid: string, store: DismissedStore, isCreate: boolean) {
  const ids = clampStringList(store.ids.slice(-MAX_DISMISSED), MAX_DISMISSED, 200);
  const urls = clampStringList(store.urls.slice(-MAX_DISMISSED), MAX_DISMISSED, 600);
  const fingerprints = clampStringList(
    store.fingerprints.slice(-MAX_DISMISSED),
    MAX_DISMISSED,
    260
  );
  const payload: Record<string, unknown> = {
    ids,
    urls,
    fingerprints,
    updatedAt: serverTimestamp(),
  };
  if (isCreate) payload.ownerId = uid;
  return payload;
}

function sanitizeRunLogPayload(uid: string, runLog: RunLogData, isCreate: boolean) {
  const platforms: RunLogPlatformEntry[] = (Array.isArray(runLog.platforms) ? runLog.platforms : [])
    .slice(0, 30)
    .map((p) => {
      const entry: RunLogPlatformEntry = {
        platform: clamp(p.platform || 'Source', 100),
        scanned: clampInt(p.scanned),
        autoSubmitted: clampInt(p.autoSubmitted),
        needsAction: clampInt(p.needsAction),
        skipped: clampInt(p.skipped),
      };
      if (p.notes) entry.notes = clamp(p.notes, 300);
      return entry;
    });

  const rawBlocked = Array.isArray(runLog.blockedEvents)
    ? runLog.blockedEvents
    : Array.isArray(runLog.skippedOrBlocked)
      ? runLog.skippedOrBlocked
      : [];
  const blockedEvents: RunLogBlockedEntry[] = rawBlocked.slice(0, 100).map((b) => {
    const entry: RunLogBlockedEntry = {
      timestamp: clamp(b.timestamp || runLog.runDate, 80),
      site: clamp(b.site || 'unknown', 200),
      reason: clamp(b.reason || 'Skipped', 300),
    };
    if (b.url) entry.url = clamp(b.url, 1000);
    if (typeof b.statusCode === 'number' && Number.isFinite(b.statusCode)) {
      entry.statusCode = Math.max(0, Math.min(999, Math.round(b.statusCode)));
    }
    return entry;
  });

  const out: Record<string, unknown> = {
    runDate: clamp(runLog.runDate || new Date().toISOString(), 80),
    updatedAtIso: clamp(runLog.updatedAt || '', 80),
    sourceLabel: clamp(runLog.sourceLabel || 'Synced feed', 160),
    newlyAdded: clampInt(runLog.newlyAdded),
    totalScanned: clampInt(runLog.totalScanned),
    totalStored: clampInt(runLog.totalStored),
    totalSkipped: clampInt(runLog.totalSkipped),
    droppedBroken: clampInt(runLog.droppedBroken),
    droppedClosed: clampInt(runLog.droppedClosed),
    droppedExcluded: clampInt(runLog.droppedExcluded),
    deduplicatedCount: clampInt(runLog.deduplicatedCount),
    blockedByAntiBot: clampInt(runLog.blockedByAntiBot),
    platforms,
    blockedEvents,
    notes: clamp(runLog.notes || '', 1200),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) out.ownerId = uid;
  return out;
}

function sanitizeUsagePayload(uid: string, usage: GeminiUsageDaily, isCreate: boolean) {
  const payload: Record<string, unknown> = {
    date: clamp(usage.date, 20),
    count: clampInt(usage.count),
    gmailCalls: clampInt(usage.gmailCalls),
    tailorCalls: clampInt(usage.tailorCalls),
    searchCalls: clampInt(usage.searchCalls),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) payload.ownerId = uid;
  return payload;
}

const VALID_STATUSES = new Set(['Applied', 'Assessment', 'Interview', 'Offer', 'Rejected']);
const VALID_ORIGINS = new Set(['auto', 'manual', 'gmail']);

function sanitizeAppliedPayload(uid: string, row: AppliedRow, isCreate: boolean) {
  const category = normalizeTrack(row.category, row.role, row.notes || '');
  const status =
    category === 'Hackathon' && (row.hackathonCurrentStage || (row.hackathonStages && row.hackathonStages.length > 0))
      ? mapHackathonStageToStatus(row.hackathonCurrentStage || row.hackathonStages?.[0]?.label || '', row.hackathonStages)
      : VALID_STATUSES.has(row.status)
        ? row.status
        : 'Applied';
  const encodedNotes =
    category === 'Hackathon' || row.hackathonStages?.length || row.hackathonCurrentStage
      ? encodeHackathonNotes(
          row.notes || '',
          {
            hackathonStages: row.hackathonStages,
            hackathonCurrentStage: row.hackathonCurrentStage,
            hackathonFetchedAt: row.hackathonFetchedAt,
          },
          6000
        )
      : clamp(row.notes || '', 6000);
  const payload: Record<string, unknown> = {
    source: clamp(row.source || 'Manual', 80),
    company: clamp(row.company || 'Unknown', 160) || 'Unknown',
    role: clamp(row.role || 'Opportunity', 220) || 'Opportunity',
    category,
    location: clamp(row.location || '', 160),
    dateApplied: clamp(row.dateApplied || new Date().toISOString().slice(0, 10), 40),
    status,
    url: clamp(row.url || '', 1000),
    platformUrl: clamp(row.platformUrl || '', 1000),
    directUrl: clamp(row.directUrl || '', 1000),
    notes: encodedNotes,
    lastEmailSubject: clamp(row.lastEmailSubject || '', 300),
    updatedAt: serverTimestamp(),
  };
  if (row.linkStatus === 'verified' || row.linkStatus === 'unverified_antibot') {
    payload.linkStatus = row.linkStatus;
  }
  if (row.origin && VALID_ORIGINS.has(row.origin)) {
    payload.origin = row.origin;
  }
  if (isCreate) {
    payload.ownerId = uid;
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function sanitizeNeedsPayload(uid: string, row: NeedsActionRow, isCreate: boolean) {
  const payload: Record<string, unknown> = {
    source: clamp(row.source || 'Feed', 80),
    company: clamp(row.company || 'Unknown', 160) || 'Unknown',
    role: clamp(row.role || 'Opportunity', 220) || 'Opportunity',
    track: normalizeTrack(row.track, row.role, row.summary || ''),
    location: clamp(row.location || '', 160),
    deadlineOrPosted: clamp(row.deadlineOrPosted || 'Recent', 80),
    url: clamp(row.url || '', 1000),
    platformUrl: clamp(row.platformUrl || '', 1000),
    directUrl: clamp(row.directUrl || '', 1000),
    reason: clamp(row.reason || '', 600),
    summary: clamp(row.summary || '', 2000),
    tailoredNote: clamp(row.tailoredNote || '', 8000),
    updatedAt: serverTimestamp(),
  };
  if (row.linkStatus === 'verified' || row.linkStatus === 'unverified_antibot') {
    payload.linkStatus = row.linkStatus;
  }
  if (isCreate) {
    payload.ownerId = uid;
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function sanitizePlatformPayload(uid: string, plat: PlatformLink, isCreate: boolean) {
  const payload: Record<string, unknown> = {
    name: clamp(plat.name || 'Board', 80) || 'Board',
    domain: clamp(plat.domain || 'example.com', 160) || 'example.com',
    urlTemplate: clamp(plat.urlTemplate || '', 600),
    isCustom: Boolean(plat.isCustom),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    payload.ownerId = uid;
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function docToProfile(data: Record<string, unknown>): StudentProfile {
  return {
    fullName: String(data.fullName || ''),
    email: String(data.email || ''),
    phone: String(data.phone || ''),
    college: String(data.college || ''),
    branch: String(data.branch || ''),
    graduationYear: String(data.graduationYear || ''),
    cgpa: String(data.cgpa || ''),
    skills: String(data.skills || ''),
    githubUrl: String(data.githubUrl || ''),
    linkedinUrl: String(data.linkedinUrl || ''),
    portfolioUrl: String(data.portfolioUrl || ''),
    location: String(data.location || ''),
    workAuthorization: String(data.workAuthorization || ''),
    resumeFileName: String(data.resumeFileName || ''),
    resumeText: String(data.resumeText || ''),
    updatedAt: String(data.profileUpdatedAt || ''),
  };
}

function docToRunLog(data: Record<string, unknown>): RunLogData {
  const blockedEvents = Array.isArray(data.blockedEvents)
    ? (data.blockedEvents as RunLogBlockedEntry[])
    : [];
  return {
    runDate: String(data.runDate || ''),
    updatedAt: String(data.updatedAtIso || ''),
    sourceLabel: String(data.sourceLabel || 'Cloud Sync'),
    newlyAdded: typeof data.newlyAdded === 'number' ? data.newlyAdded : 0,
    totalScanned: typeof data.totalScanned === 'number' ? data.totalScanned : 0,
    totalStored: typeof data.totalStored === 'number' ? data.totalStored : 0,
    totalSkipped: typeof data.totalSkipped === 'number' ? data.totalSkipped : 0,
    droppedBroken: typeof data.droppedBroken === 'number' ? data.droppedBroken : 0,
    droppedClosed: typeof data.droppedClosed === 'number' ? data.droppedClosed : 0,
    droppedExcluded: typeof data.droppedExcluded === 'number' ? data.droppedExcluded : 0,
    deduplicatedCount: typeof data.deduplicatedCount === 'number' ? data.deduplicatedCount : 0,
    blockedByAntiBot: typeof data.blockedByAntiBot === 'number' ? data.blockedByAntiBot : 0,
    platforms: Array.isArray(data.platforms) ? (data.platforms as RunLogPlatformEntry[]) : [],
    blockedEvents,
    skippedOrBlocked: blockedEvents,
    notes: String(data.notes || ''),
  };
}

function docToApplied(id: string, data: Record<string, unknown>): AppliedRow {
  const decoded = decodeHackathonNotes(data.notes);
  return {
    id,
    source: String(data.source || 'Manual'),
    company: String(data.company || ''),
    role: String(data.role || ''),
    category: normalizeTrack(data.category, String(data.role || ''), decoded.notes),
    location: String(data.location || ''),
    dateApplied: String(data.dateApplied || ''),
    status: VALID_STATUSES.has(String(data.status)) ? (data.status as AppliedRow['status']) : 'Applied',
    url: String(data.url || ''),
    platformUrl: String(data.platformUrl || ''),
    directUrl: String(data.directUrl || ''),
    linkStatus:
      data.linkStatus === 'verified' || data.linkStatus === 'unverified_antibot'
        ? data.linkStatus
        : undefined,
    notes: decoded.notes,
    origin: VALID_ORIGINS.has(String(data.origin)) ? (data.origin as AppliedRow['origin']) : undefined,
    lastEmailSubject: String(data.lastEmailSubject || ''),
    ...(decoded.hackathonStages ? { hackathonStages: decoded.hackathonStages } : {}),
    ...(decoded.hackathonCurrentStage ? { hackathonCurrentStage: decoded.hackathonCurrentStage } : {}),
    ...(decoded.hackathonFetchedAt ? { hackathonFetchedAt: decoded.hackathonFetchedAt } : {}),
  };
}

function docToNeeds(id: string, data: Record<string, unknown>): NeedsActionRow {
  return {
    id,
    source: String(data.source || 'Feed'),
    company: String(data.company || ''),
    role: String(data.role || ''),
    track: normalizeTrack(data.track, String(data.role || ''), String(data.summary || '')),
    location: String(data.location || ''),
    deadlineOrPosted: String(data.deadlineOrPosted || ''),
    url: String(data.url || ''),
    platformUrl: String(data.platformUrl || ''),
    directUrl: String(data.directUrl || ''),
    linkStatus:
      data.linkStatus === 'verified' || data.linkStatus === 'unverified_antibot'
        ? data.linkStatus
        : undefined,
    reason: String(data.reason || ''),
    summary: String(data.summary || ''),
    tailoredNote: String(data.tailoredNote || ''),
  };
}

function docToPlatform(id: string, data: Record<string, unknown>): PlatformLink {
  return {
    id,
    name: String(data.name || ''),
    domain: String(data.domain || ''),
    urlTemplate: String(data.urlTemplate || ''),
    isCustom: Boolean(data.isCustom),
  };
}

function hasProfileData(p: StudentProfile): boolean {
  return Boolean(
    p.fullName.trim() ||
      p.email.trim() ||
      p.resumeText.trim() ||
      p.college.trim() ||
      p.skills.trim()
  );
}

function isoTime(raw?: string): number {
  if (!raw) return 0;
  const s = raw.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*UTC$/i)
    ? raw.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*UTC$/i, '$1T$2:00Z')
    : raw;
  const t = new Date(s).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function appliedKey(row: AppliedRow): string {
  const url = normalizeOpportunityUrl(row.platformUrl || row.directUrl || row.url);
  return url || normalizeFingerprint(row.company, row.role) || row.id;
}

function needsKey(row: NeedsActionRow): string {
  const url = normalizeOpportunityUrl(row.platformUrl || row.directUrl || row.url);
  return url || normalizeFingerprint(row.company, row.role) || row.id;
}

async function ensureUserRootDoc(uid: string, displayName: string): Promise<void> {
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        displayName: clamp(displayName || 'ApplyDesk User', 120) || 'ApplyDesk User',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

const PROFILE_ALLOWED_KEYS = new Set([
  'ownerId', 'fullName', 'email', 'phone', 'college', 'branch',
  'graduationYear', 'cgpa', 'skills', 'githubUrl', 'linkedinUrl',
  'portfolioUrl', 'location', 'workAuthorization', 'resumeFileName',
  'resumeText', 'profileUpdatedAt', 'updatedAt',
]);
const PROFILE_REQUIRED_KEYS = ['ownerId', 'fullName', 'email', 'resumeText', 'updatedAt'];

function isPermissionDenied(err: unknown): boolean {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    code === 'permission-denied' ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('PERMISSION_DENIED')
  );
}

function docHasCleanPrivateSchema(
  data: Record<string, unknown>,
  uid: string,
  allowedKeys: Set<string>,
  requiredKeys: string[]
): boolean {
  if (data.ownerId !== uid) return false;
  for (const k of requiredKeys) {
    if (!(k in data)) return false;
  }
  for (const k of Object.keys(data)) {
    if (!allowedKeys.has(k)) return false;
  }
  return true;
}

type PendingWriteOp = {
  ref: ReturnType<typeof doc>;
  data: Record<string, unknown>;
  recreateData?: Record<string, unknown>;
  repairFirst?: boolean;
  isUpdate?: boolean;
  onSuccess?: () => void;
};

async function commitBatchedWrites(ops: PendingWriteOp[]): Promise<void> {
  if (ops.length === 0) return;
  let firstError: { err: unknown; path: string | null } | null = null;

  // Handle legacy/incompatible private docs via safe owner delete + clean create first
  const normalOps: PendingWriteOp[] = [];
  for (const op of ops) {
    if (op.repairFirst && op.recreateData) {
      try {
        await deleteDoc(op.ref);
        await setDoc(op.ref, op.recreateData);
        op.onSuccess?.();
      } catch (repairErr) {
        console.error('Firestore schema-repair write failed:', {
          path: op.ref.path,
          keys: Object.keys(op.recreateData),
          error: repairErr instanceof Error ? repairErr.message : String(repairErr),
        });
        if (!firstError) firstError = { err: repairErr, path: op.ref.path };
      }
    } else {
      normalOps.push(op);
    }
  }

  for (let i = 0; i < normalOps.length; i += BATCH_CHUNK) {
    const slice = normalOps.slice(i, i + BATCH_CHUNK);
    const batch = writeBatch(db);
    for (const op of slice) {
      if (op.isUpdate) {
        batch.update(op.ref, op.data);
      } else {
        batch.set(op.ref, op.data);
      }
    }
    try {
      await batch.commit();
      for (const op of slice) op.onSuccess?.();
    } catch {
      // Isolate exact failing document(s) so valid writes still sync and errors report the true path
      for (const op of slice) {
        try {
          if (op.isUpdate) {
            await updateDoc(op.ref, op.data);
          } else {
            await setDoc(op.ref, op.data);
          }
          op.onSuccess?.();
        } catch (docErr) {
          if (op.isUpdate && op.recreateData && isPermissionDenied(docErr)) {
            try {
              await deleteDoc(op.ref);
              await setDoc(op.ref, op.recreateData);
              op.onSuccess?.();
              continue;
            } catch (repairErr) {
              console.error('Firestore recreate-after-denied failed:', {
                path: op.ref.path,
                keys: Object.keys(op.recreateData),
                error: repairErr instanceof Error ? repairErr.message : String(repairErr),
              });
              if (!firstError) firstError = { err: repairErr, path: op.ref.path };
              continue;
            }
          }
          console.error('Firestore single-op write failed:', {
            path: op.ref.path,
            isUpdate: Boolean(op.isUpdate),
            keys: Object.keys(op.data),
            error: docErr instanceof Error ? docErr.message : String(docErr),
          });
          if (!firstError) {
            firstError = { err: docErr, path: op.ref.path };
          }
        }
      }
    }
  }

  if (firstError) {
    handleFirestoreError(firstError.err, OperationType.WRITE, firstError.path);
  }
}

const inFlightHydrate = new Map<
  string,
  Promise<{
    merged: WorkspaceSnapshot;
    knownIds: KnownCloudIds;
    uploadedCount: number;
    downloadedCount: number;
  }>
>();

export async function loadAndMergeWorkspace(
  uid: string,
  displayName: string,
  local: WorkspaceSnapshot
): Promise<{
  merged: WorkspaceSnapshot;
  knownIds: KnownCloudIds;
  uploadedCount: number;
  downloadedCount: number;
}> {
  const existing = inFlightHydrate.get(uid);
  if (existing) return existing;

  const task = loadAndMergeWorkspaceInner(uid, displayName, local).finally(() => {
    if (inFlightHydrate.get(uid) === task) {
      inFlightHydrate.delete(uid);
    }
  });
  inFlightHydrate.set(uid, task);
  return task;
}

async function loadAndMergeWorkspaceInner(
  uid: string,
  displayName: string,
  local: WorkspaceSnapshot
): Promise<{
  merged: WorkspaceSnapshot;
  knownIds: KnownCloudIds;
  uploadedCount: number;
  downloadedCount: number;
}> {
  await ensureUserRootDoc(uid, displayName);

  const knownIds: KnownCloudIds = {
    applied: new Set(),
    needsAction: new Set(),
    platforms: new Set(),
    privateDocs: new Set(),
  };

  let cloudProfile: StudentProfile | null = null;
  let cloudFeedConfig: FeedConfig | null = null;
  let cloudKeywordRules: KeywordRules | null = null;
  let cloudDismissed: DismissedStore | null = null;
  let cloudRunLog: RunLogData | null = null;
  let cloudUsage: GeminiUsageDaily | null = null;
  const cloudApplied: AppliedRow[] = [];
  const cloudNeeds: NeedsActionRow[] = [];
  const cloudPlatforms: PlatformLink[] = [];

  let profileNeedsRepair = false;

  try {
    const [
      profSnap,
      feedSnap,
      dismSnap,
      logSnap,
      usageSnap,
      appliedSnap,
      needsSnap,
      platsSnap,
    ] = await Promise.all([
      getDoc(doc(db, 'users', uid, 'private', 'profile')),
      getDoc(doc(db, 'users', uid, 'private', 'feedSettings')),
      getDoc(doc(db, 'users', uid, 'private', 'dismissed')),
      getDoc(doc(db, 'users', uid, 'private', 'runLog')),
      getDoc(doc(db, 'users', uid, 'private', 'usage')),
      getDocs(query(collection(db, 'users', uid, 'applied'), where('ownerId', '==', uid), limit(MAX_ROWS_QUERY))),
      getDocs(query(collection(db, 'users', uid, 'needsAction'), where('ownerId', '==', uid), limit(MAX_ROWS_QUERY))),
      getDocs(query(collection(db, 'users', uid, 'platforms'), where('ownerId', '==', uid), limit(MAX_PLATFORMS_QUERY))),
    ]);

    if (profSnap.exists()) {
      knownIds.privateDocs.add('profile');
      const rawProf = profSnap.data();
      profileNeedsRepair = !docHasCleanPrivateSchema(
        rawProf,
        uid,
        PROFILE_ALLOWED_KEYS,
        PROFILE_REQUIRED_KEYS
      );
      cloudProfile = docToProfile(rawProf);
    }
    if (feedSnap.exists()) {
      knownIds.privateDocs.add('feedSettings');
      const d = feedSnap.data();
      cloudFeedConfig = {
        feedUrl: String(d.feedUrl || ''),
        runLogUrl: String(d.runLogUrl || ''),
        greenhouseBoards: String(d.greenhouseBoards || ''),
        leverBoards: String(d.leverBoards || ''),
        lastSyncedAt: String(d.lastSyncedAt || ''),
      };
      cloudKeywordRules = {
        include: Array.isArray(d.includeKeywords) ? d.includeKeywords.map(String) : [],
        exclude: Array.isArray(d.excludeKeywords) ? d.excludeKeywords.map(String) : [],
        matchResumeKeywords:
          typeof d.matchResumeKeywords === 'boolean' ? d.matchResumeKeywords : undefined,
        resumeSyncedKeywords: Array.isArray(d.resumeSyncedKeywords)
          ? d.resumeSyncedKeywords.map(String)
          : undefined,
        keywordsUpdatedAt: typeof d.keywordsUpdatedAt === 'string' ? d.keywordsUpdatedAt : '',
      };
    }
    if (dismSnap.exists()) {
      knownIds.privateDocs.add('dismissed');
      const d = dismSnap.data();
      cloudDismissed = {
        ids: Array.isArray(d.ids) ? d.ids.map(String) : [],
        urls: Array.isArray(d.urls) ? d.urls.map(String) : [],
        fingerprints: Array.isArray(d.fingerprints) ? d.fingerprints.map(String) : [],
      };
    }
    if (logSnap.exists()) {
      knownIds.privateDocs.add('runLog');
      cloudRunLog = docToRunLog(logSnap.data());
    }
    if (usageSnap.exists()) {
      knownIds.privateDocs.add('usage');
      const d = usageSnap.data();
      cloudUsage = {
        date: String(d.date || ''),
        count: clampInt(d.count),
        gmailCalls: clampInt(d.gmailCalls),
        tailorCalls: clampInt(d.tailorCalls),
        searchCalls: clampInt(d.searchCalls),
      };
    }
    appliedSnap.forEach((docSnap) => {
      knownIds.applied.add(docSnap.id);
      cloudApplied.push(docToApplied(docSnap.id, docSnap.data()));
    });
    needsSnap.forEach((docSnap) => {
      knownIds.needsAction.add(docSnap.id);
      cloudNeeds.push(docToNeeds(docSnap.id, docSnap.data()));
    });
    platsSnap.forEach((docSnap) => {
      knownIds.platforms.add(docSnap.id);
      cloudPlatforms.push(docToPlatform(docSnap.id, docSnap.data()));
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  const writeOps: PendingWriteOp[] = [];

  // 1. Merge dismissed store (union)
  const mergedDismissed: DismissedStore = {
    ids: Array.from(new Set([...(cloudDismissed?.ids || []), ...local.dismissedStore.ids])).slice(
      -MAX_DISMISSED
    ),
    urls: Array.from(
      new Set([...(cloudDismissed?.urls || []), ...local.dismissedStore.urls])
    ).slice(-MAX_DISMISSED),
    fingerprints: Array.from(
      new Set([...(cloudDismissed?.fingerprints || []), ...local.dismissedStore.fingerprints])
    ).slice(-MAX_DISMISSED),
  };
  if (
    !cloudDismissed ||
    mergedDismissed.ids.length > (cloudDismissed.ids.length || 0) ||
    mergedDismissed.urls.length > (cloudDismissed.urls.length || 0) ||
    mergedDismissed.fingerprints.length > (cloudDismissed.fingerprints.length || 0)
  ) {
    const isUpdate = knownIds.privateDocs.has('dismissed');
    writeOps.push({
      ref: doc(db, 'users', uid, 'private', 'dismissed'),
      data: sanitizeDismissedPayload(uid, mergedDismissed, !isUpdate),
      recreateData: sanitizeDismissedPayload(uid, mergedDismissed, true),
      isUpdate,
      onSuccess: () => knownIds.privateDocs.add('dismissed'),
    });
  }

  // 2. Merge profile (prefer newer non-empty)
  let mergedProfile = local.profile;
  if (cloudProfile && hasProfileData(cloudProfile)) {
    const cloudNewer = isoTime(cloudProfile.updatedAt) >= isoTime(local.profile.updatedAt);
    mergedProfile = hasProfileData(local.profile) && !cloudNewer ? local.profile : cloudProfile;
    if (mergedProfile === local.profile || profileNeedsRepair) {
      const isUpdate = knownIds.privateDocs.has('profile');
      writeOps.push({
        ref: doc(db, 'users', uid, 'private', 'profile'),
        data: sanitizeProfilePayload(uid, mergedProfile, !isUpdate),
        recreateData: sanitizeProfilePayload(uid, mergedProfile, true),
        repairFirst: isUpdate && profileNeedsRepair,
        isUpdate,
        onSuccess: () => knownIds.privateDocs.add('profile'),
      });
    }
  } else if (hasProfileData(local.profile)) {
    const isUpdate = knownIds.privateDocs.has('profile');
    writeOps.push({
      ref: doc(db, 'users', uid, 'private', 'profile'),
      data: sanitizeProfilePayload(uid, local.profile, !isUpdate),
      recreateData: sanitizeProfilePayload(uid, local.profile, true),
      repairFirst: isUpdate && profileNeedsRepair,
      isUpdate,
      onSuccess: () => knownIds.privateDocs.add('profile'),
    });
  }

  // 3. Merge feedConfig + keywordRules independently using lastSyncedAt and keywordsUpdatedAt
  let mergedFeedConfig = local.feedConfig;
  let mergedKeywords = local.keywordRules;
  if (cloudFeedConfig) {
    let shouldPushFeedSettings = false;
    const localHasFeed = Boolean(local.feedConfig.feedUrl.trim());
    const cloudHasFeed = Boolean(cloudFeedConfig.feedUrl.trim());
    if (cloudHasFeed && !localHasFeed) {
      mergedFeedConfig = cloudFeedConfig;
    } else if (localHasFeed && !cloudHasFeed) {
      mergedFeedConfig = local.feedConfig;
      shouldPushFeedSettings = true;
    } else {
      const cloudSyncTs = isoTime(cloudFeedConfig.lastSyncedAt);
      const localSyncTs = isoTime(local.feedConfig.lastSyncedAt);
      if (cloudSyncTs >= localSyncTs) {
        mergedFeedConfig = cloudFeedConfig;
      } else {
        mergedFeedConfig = local.feedConfig;
        shouldPushFeedSettings = true;
      }
    }

    if (cloudKeywordRules) {
      const cloudKwHasFlag = typeof cloudKeywordRules.matchResumeKeywords === 'boolean';
      const cloudKwTs = isoTime(cloudKeywordRules.keywordsUpdatedAt);
      const localKwTs = isoTime(local.keywordRules.keywordsUpdatedAt);
      if (cloudKwTs > 0 || localKwTs > 0) {
        if (cloudKwTs >= localKwTs) {
          mergedKeywords = {
            ...cloudKeywordRules,
            matchResumeKeywords: cloudKwHasFlag
              ? cloudKeywordRules.matchResumeKeywords
              : Boolean(local.keywordRules.matchResumeKeywords),
            resumeSyncedKeywords:
              cloudKeywordRules.resumeSyncedKeywords !== undefined
                ? cloudKeywordRules.resumeSyncedKeywords
                : local.keywordRules.resumeSyncedKeywords || [],
          };
          if (!cloudKwHasFlag) shouldPushFeedSettings = true;
        } else {
          mergedKeywords = local.keywordRules;
          shouldPushFeedSettings = true;
        }
      } else if (cloudKwHasFlag) {
        const cloudSyncTs = isoTime(cloudFeedConfig.lastSyncedAt);
        const localSyncTs = isoTime(local.feedConfig.lastSyncedAt);
        if (cloudSyncTs >= localSyncTs) {
          mergedKeywords = cloudKeywordRules;
        } else {
          mergedKeywords = local.keywordRules;
          shouldPushFeedSettings = true;
        }
      } else {
        // Legacy cloud doc without matchResumeKeywords yet — preserve local flag and backfill
        mergedKeywords = {
          ...cloudKeywordRules,
          matchResumeKeywords: Boolean(local.keywordRules.matchResumeKeywords),
          resumeSyncedKeywords: local.keywordRules.resumeSyncedKeywords || [],
        };
        shouldPushFeedSettings = true;
      }
    } else {
      mergedKeywords = local.keywordRules;
      shouldPushFeedSettings = true;
    }

    if (shouldPushFeedSettings) {
      writeOps.push({
        ref: doc(db, 'users', uid, 'private', 'feedSettings'),
        data: sanitizeFeedSettingsPayload(uid, mergedFeedConfig, mergedKeywords, false),
        recreateData: sanitizeFeedSettingsPayload(uid, mergedFeedConfig, mergedKeywords, true),
        isUpdate: true,
        onSuccess: () => knownIds.privateDocs.add('feedSettings'),
      });
    }
  } else {
    writeOps.push({
      ref: doc(db, 'users', uid, 'private', 'feedSettings'),
      data: sanitizeFeedSettingsPayload(uid, local.feedConfig, local.keywordRules, true),
      isUpdate: false,
      onSuccess: () => knownIds.privateDocs.add('feedSettings'),
    });
  }

  // 4. Merge RunLog (prefer whichever scan timestamp is newer)
  let mergedRunLog: RunLogData | null = cloudRunLog || local.runLog;
  if (cloudRunLog && local.runLog) {
    const cloudTs = isoTime(cloudRunLog.updatedAt || cloudRunLog.runDate);
    const localTs = isoTime(local.runLog.updatedAt || local.runLog.runDate);
    if (localTs > cloudTs) {
      mergedRunLog = local.runLog;
      writeOps.push({
        ref: doc(db, 'users', uid, 'private', 'runLog'),
        data: sanitizeRunLogPayload(uid, local.runLog, false),
        recreateData: sanitizeRunLogPayload(uid, local.runLog, true),
        isUpdate: true,
        onSuccess: () => knownIds.privateDocs.add('runLog'),
      });
    } else {
      mergedRunLog = cloudRunLog;
    }
  } else if (local.runLog && !cloudRunLog) {
    mergedRunLog = local.runLog;
    writeOps.push({
      ref: doc(db, 'users', uid, 'private', 'runLog'),
      data: sanitizeRunLogPayload(uid, local.runLog, true),
      isUpdate: false,
      onSuccess: () => knownIds.privateDocs.add('runLog'),
    });
  }

  // 5. Merge usage counters (same day -> max, else newer date)
  let mergedUsage = local.geminiUsage;
  if (cloudUsage) {
    if (cloudUsage.date > local.geminiUsage.date) {
      mergedUsage = cloudUsage;
    } else if (cloudUsage.date === local.geminiUsage.date) {
      mergedUsage = {
        date: cloudUsage.date,
        count: Math.max(cloudUsage.count, local.geminiUsage.count),
        gmailCalls: Math.max(cloudUsage.gmailCalls, local.geminiUsage.gmailCalls),
        tailorCalls: Math.max(cloudUsage.tailorCalls, local.geminiUsage.tailorCalls),
        searchCalls: Math.max(cloudUsage.searchCalls, local.geminiUsage.searchCalls),
      };
      if (mergedUsage.count > cloudUsage.count) {
        writeOps.push({
          ref: doc(db, 'users', uid, 'private', 'usage'),
          data: sanitizeUsagePayload(uid, mergedUsage, false),
          recreateData: sanitizeUsagePayload(uid, mergedUsage, true),
          isUpdate: true,
          onSuccess: () => knownIds.privateDocs.add('usage'),
        });
      }
    } else {
      writeOps.push({
        ref: doc(db, 'users', uid, 'private', 'usage'),
        data: sanitizeUsagePayload(uid, local.geminiUsage, false),
        recreateData: sanitizeUsagePayload(uid, local.geminiUsage, true),
        isUpdate: true,
        onSuccess: () => knownIds.privateDocs.add('usage'),
      });
    }
  } else {
    writeOps.push({
      ref: doc(db, 'users', uid, 'private', 'usage'),
      data: sanitizeUsagePayload(uid, local.geminiUsage, true),
      isUpdate: false,
      onSuccess: () => knownIds.privateDocs.add('usage'),
    });
  }

  // 6. Merge Applied rows (union by URL/fingerprint/ID, upload local-only rows)
  const mergedApplied: AppliedRow[] = [...cloudApplied];
  const seenAppliedKeys = new Set(cloudApplied.map(appliedKey));
  const pendingAppliedIds = new Set<string>();
  const downloadedCount = cloudApplied.length + cloudNeeds.length;
  for (const row of local.appliedRows) {
    const key = appliedKey(row);
    const docId = toFirestoreDocId(row.id);
    if (!seenAppliedKeys.has(key) && !knownIds.applied.has(docId) && !pendingAppliedIds.has(docId)) {
      seenAppliedKeys.add(key);
      pendingAppliedIds.add(docId);
      mergedApplied.push({ ...row, id: docId });
      writeOps.push({
        ref: doc(db, 'users', uid, 'applied', docId),
        data: sanitizeAppliedPayload(uid, row, true),
        isUpdate: false,
        onSuccess: () => knownIds.applied.add(docId),
      });
    }
  }

  // 7. Merge Needs Action rows (skip anything already applied or dismissed)
  const dismissedUrlSet = new Set(mergedDismissed.urls);
  const dismissedIdSet = new Set(mergedDismissed.ids);
  const dismissedFpSet = new Set(mergedDismissed.fingerprints);
  const mergedNeeds: NeedsActionRow[] = [...cloudNeeds];
  const seenNeedsKeys = new Set(cloudNeeds.map(needsKey));
  const pendingNeedsIds = new Set<string>();
  for (const row of local.needsRows) {
    const normUrl = normalizeOpportunityUrl(row.platformUrl || row.directUrl || row.url);
    const fp = normalizeFingerprint(row.company, row.role);
    const key = needsKey(row);
    const docId = toFirestoreDocId(row.id);
    const isDismissed =
      dismissedIdSet.has(row.id) ||
      dismissedIdSet.has(docId) ||
      (normUrl && dismissedUrlSet.has(normUrl)) ||
      (fp && dismissedFpSet.has(fp));
    if (
      isDismissed ||
      seenAppliedKeys.has(key) ||
      seenNeedsKeys.has(key) ||
      knownIds.needsAction.has(docId) ||
      pendingNeedsIds.has(docId)
    ) {
      continue;
    }
    seenNeedsKeys.add(key);
    pendingNeedsIds.add(docId);
    mergedNeeds.push({ ...row, id: docId });
    writeOps.push({
      ref: doc(db, 'users', uid, 'needsAction', docId),
      data: sanitizeNeedsPayload(uid, row, true),
      isUpdate: false,
      onSuccess: () => knownIds.needsAction.add(docId),
    });
  }

  // 8. Merge platforms
  const mergedPlatforms: PlatformLink[] = [...cloudPlatforms];
  const seenPlatDomains = new Set(cloudPlatforms.map((p) => p.domain.toLowerCase()));
  const pendingPlatIds = new Set<string>();
  for (const plat of local.platforms) {
    const docId = toFirestoreDocId(plat.id);
    if (
      !seenPlatDomains.has(plat.domain.toLowerCase()) &&
      !knownIds.platforms.has(docId) &&
      !pendingPlatIds.has(docId)
    ) {
      seenPlatDomains.add(plat.domain.toLowerCase());
      pendingPlatIds.add(docId);
      mergedPlatforms.push({ ...plat, id: docId });
      writeOps.push({
        ref: doc(db, 'users', uid, 'platforms', docId),
        data: sanitizePlatformPayload(uid, plat, true),
        isUpdate: false,
        onSuccess: () => knownIds.platforms.add(docId),
      });
    }
  }

  if (writeOps.length > 0) {
    await commitBatchedWrites(writeOps);
  }

  // Sort applied rows newest dateApplied first
  mergedApplied.sort((a, b) => (b.dateApplied || '').localeCompare(a.dateApplied || ''));

  return {
    merged: {
      profile: mergedProfile,
      appliedRows: mergedApplied,
      needsRows: mergedNeeds,
      platforms: mergedPlatforms.length ? mergedPlatforms : local.platforms,
      feedConfig: mergedFeedConfig,
      keywordRules: mergedKeywords,
      dismissedStore: mergedDismissed,
      runLog: mergedRunLog,
      geminiUsage: mergedUsage,
    },
    knownIds,
    uploadedCount: writeOps.length,
    downloadedCount,
  };
}

export function subscribeToWorkspace(
  uid: string,
  knownIds: KnownCloudIds,
  callbacks: {
    onProfile: (p: StudentProfile) => void;
    onFeedSettings: (f: FeedConfig, kw: KeywordRules) => void;
    onDismissed: (d: DismissedStore) => void;
    onRunLog: (r: RunLogData) => void;
    onUsage: (u: GeminiUsageDaily) => void;
    onApplied: (rows: AppliedRow[]) => void;
    onNeeds: (rows: NeedsActionRow[]) => void;
    onPlatforms: (plats: PlatformLink[]) => void;
  },
  onError: (err: unknown) => void
): () => void {
  const unsubs: Array<() => void> = [];

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'private', 'profile'),
      (snap) => {
        if (!snap.exists()) return;
        knownIds.privateDocs.add('profile');
        callbacks.onProfile(docToProfile(snap.data()));
      },
      (err) => {
        onError(err);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'private', 'feedSettings'),
      (snap) => {
        if (!snap.exists()) return;
        knownIds.privateDocs.add('feedSettings');
        const d = snap.data();
        callbacks.onFeedSettings(
          {
            feedUrl: String(d.feedUrl || ''),
            runLogUrl: String(d.runLogUrl || ''),
            greenhouseBoards: String(d.greenhouseBoards || ''),
            leverBoards: String(d.leverBoards || ''),
            lastSyncedAt: String(d.lastSyncedAt || ''),
          },
          {
            include: Array.isArray(d.includeKeywords) ? d.includeKeywords.map(String) : [],
            exclude: Array.isArray(d.excludeKeywords) ? d.excludeKeywords.map(String) : [],
            matchResumeKeywords:
              typeof d.matchResumeKeywords === 'boolean' ? d.matchResumeKeywords : undefined,
            resumeSyncedKeywords: Array.isArray(d.resumeSyncedKeywords)
              ? d.resumeSyncedKeywords.map(String)
              : undefined,
            keywordsUpdatedAt: typeof d.keywordsUpdatedAt === 'string' ? d.keywordsUpdatedAt : '',
          }
        );
      },
      (err) => onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'private', 'dismissed'),
      (snap) => {
        if (!snap.exists()) return;
        knownIds.privateDocs.add('dismissed');
        const d = snap.data();
        callbacks.onDismissed({
          ids: Array.isArray(d.ids) ? d.ids.map(String) : [],
          urls: Array.isArray(d.urls) ? d.urls.map(String) : [],
          fingerprints: Array.isArray(d.fingerprints) ? d.fingerprints.map(String) : [],
        });
      },
      (err) => onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'private', 'runLog'),
      (snap) => {
        if (!snap.exists()) return;
        knownIds.privateDocs.add('runLog');
        callbacks.onRunLog(docToRunLog(snap.data()));
      },
      (err) => onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'private', 'usage'),
      (snap) => {
        if (!snap.exists()) return;
        knownIds.privateDocs.add('usage');
        const d = snap.data();
        callbacks.onUsage({
          date: String(d.date || ''),
          count: clampInt(d.count),
          gmailCalls: clampInt(d.gmailCalls),
          tailorCalls: clampInt(d.tailorCalls),
          searchCalls: clampInt(d.searchCalls),
        });
      },
      (err) => onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'applied'), where('ownerId', '==', uid), limit(MAX_ROWS_QUERY)),
      (snap) => {
        const nextIds = new Set<string>();
        const rows: AppliedRow[] = [];
        snap.forEach((docSnap) => {
          nextIds.add(docSnap.id);
          rows.push(docToApplied(docSnap.id, docSnap.data()));
        });
        knownIds.applied = nextIds;
        rows.sort((a, b) => (b.dateApplied || '').localeCompare(a.dateApplied || ''));
        callbacks.onApplied(rows);
      },
      (err) => onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'needsAction'),
        where('ownerId', '==', uid),
        limit(MAX_ROWS_QUERY)
      ),
      (snap) => {
        const nextIds = new Set<string>();
        const rows: NeedsActionRow[] = [];
        snap.forEach((docSnap) => {
          nextIds.add(docSnap.id);
          rows.push(docToNeeds(docSnap.id, docSnap.data()));
        });
        knownIds.needsAction = nextIds;
        callbacks.onNeeds(rows);
      },
      (err) => onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'platforms'),
        where('ownerId', '==', uid),
        limit(MAX_PLATFORMS_QUERY)
      ),
      (snap) => {
        const nextIds = new Set<string>();
        const plats: PlatformLink[] = [];
        snap.forEach((docSnap) => {
          nextIds.add(docSnap.id);
          plats.push(docToPlatform(docSnap.id, docSnap.data()));
        });
        knownIds.platforms = nextIds;
        if (plats.length > 0) {
          callbacks.onPlatforms(plats);
        }
      },
      (err) => onError(err)
    )
  );

  return () => {
    for (const u of unsubs) u();
  };
}

// Single-doc write helpers (quota efficient, with safe owner recreate on legacy schema)
async function writePrivateDocWithRepair(
  knownIds: KnownCloudIds,
  docKey: string,
  ref: ReturnType<typeof doc>,
  updateData: Record<string, unknown>,
  createData: Record<string, unknown>
): Promise<void> {
  const isUpdate = knownIds.privateDocs.has(docKey);
  try {
    if (isUpdate) {
      await updateDoc(ref, updateData);
    } else {
      await setDoc(ref, createData);
      knownIds.privateDocs.add(docKey);
    }
  } catch (err) {
    if (isUpdate && isPermissionDenied(err)) {
      try {
        await deleteDoc(ref);
        await setDoc(ref, createData);
        knownIds.privateDocs.add(docKey);
        return;
      } catch (repairErr) {
        handleFirestoreError(repairErr, OperationType.WRITE, ref.path);
      }
    }
    handleFirestoreError(err, OperationType.WRITE, ref.path);
  }
}

export async function syncProfileDoc(
  uid: string,
  knownIds: KnownCloudIds,
  profile: StudentProfile
): Promise<void> {
  const ref = doc(db, 'users', uid, 'private', 'profile');
  await writePrivateDocWithRepair(
    knownIds,
    'profile',
    ref,
    sanitizeProfilePayload(uid, profile, false),
    sanitizeProfilePayload(uid, profile, true)
  );
}

export async function syncFeedSettingsDoc(
  uid: string,
  knownIds: KnownCloudIds,
  feedConfig: FeedConfig,
  keywordRules: KeywordRules
): Promise<void> {
  const ref = doc(db, 'users', uid, 'private', 'feedSettings');
  await writePrivateDocWithRepair(
    knownIds,
    'feedSettings',
    ref,
    sanitizeFeedSettingsPayload(uid, feedConfig, keywordRules, false),
    sanitizeFeedSettingsPayload(uid, feedConfig, keywordRules, true)
  );
}

export async function syncDismissedDoc(
  uid: string,
  knownIds: KnownCloudIds,
  store: DismissedStore
): Promise<void> {
  const ref = doc(db, 'users', uid, 'private', 'dismissed');
  await writePrivateDocWithRepair(
    knownIds,
    'dismissed',
    ref,
    sanitizeDismissedPayload(uid, store, false),
    sanitizeDismissedPayload(uid, store, true)
  );
}

export async function syncRunLogDoc(
  uid: string,
  knownIds: KnownCloudIds,
  runLog: RunLogData
): Promise<void> {
  const ref = doc(db, 'users', uid, 'private', 'runLog');
  await writePrivateDocWithRepair(
    knownIds,
    'runLog',
    ref,
    sanitizeRunLogPayload(uid, runLog, false),
    sanitizeRunLogPayload(uid, runLog, true)
  );
}

export async function syncUsageDoc(
  uid: string,
  knownIds: KnownCloudIds,
  usage: GeminiUsageDaily
): Promise<void> {
  const ref = doc(db, 'users', uid, 'private', 'usage');
  await writePrivateDocWithRepair(
    knownIds,
    'usage',
    ref,
    sanitizeUsagePayload(uid, usage, false),
    sanitizeUsagePayload(uid, usage, true)
  );
}

export async function syncAppliedChanges(
  uid: string,
  knownIds: KnownCloudIds,
  prev: AppliedRow[],
  next: AppliedRow[]
): Promise<void> {
  const prevById = new Map(prev.map((r) => [toFirestoreDocId(r.id), r]));
  const nextById = new Map(next.map((r) => [toFirestoreDocId(r.id), r]));
  const ops: PendingWriteOp[] = [];

  for (const [docId, row] of nextById.entries()) {
    const old = prevById.get(docId);
    if (!old || JSON.stringify(old) !== JSON.stringify(row)) {
      const existsInCloud = knownIds.applied.has(docId);
      ops.push({
        ref: doc(db, 'users', uid, 'applied', docId),
        data: sanitizeAppliedPayload(uid, row, !existsInCloud),
        isUpdate: existsInCloud,
        onSuccess: () => knownIds.applied.add(docId),
      });
    }
  }

  if (ops.length > 0) {
    await commitBatchedWrites(ops);
  }

  const deletedIds: string[] = [];
  for (const docId of prevById.keys()) {
    if (!nextById.has(docId) && knownIds.applied.has(docId)) {
      deletedIds.push(docId);
    }
  }
  for (const docId of deletedIds) {
    knownIds.applied.delete(docId);
    const ref = doc(db, 'users', uid, 'applied', docId);
    try {
      await deleteDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, ref.path);
    }
  }
}

export async function syncNeedsChanges(
  uid: string,
  knownIds: KnownCloudIds,
  prev: NeedsActionRow[],
  next: NeedsActionRow[]
): Promise<void> {
  const prevById = new Map(prev.map((r) => [toFirestoreDocId(r.id), r]));
  const nextById = new Map(next.map((r) => [toFirestoreDocId(r.id), r]));
  const ops: PendingWriteOp[] = [];

  for (const [docId, row] of nextById.entries()) {
    const old = prevById.get(docId);
    if (!old || JSON.stringify(old) !== JSON.stringify(row)) {
      const existsInCloud = knownIds.needsAction.has(docId);
      ops.push({
        ref: doc(db, 'users', uid, 'needsAction', docId),
        data: sanitizeNeedsPayload(uid, row, !existsInCloud),
        isUpdate: existsInCloud,
        onSuccess: () => knownIds.needsAction.add(docId),
      });
    }
  }

  if (ops.length > 0) {
    await commitBatchedWrites(ops);
  }

  const deletedIds: string[] = [];
  for (const docId of prevById.keys()) {
    if (!nextById.has(docId) && knownIds.needsAction.has(docId)) {
      deletedIds.push(docId);
    }
  }
  for (const docId of deletedIds) {
    knownIds.needsAction.delete(docId);
    const ref = doc(db, 'users', uid, 'needsAction', docId);
    try {
      await deleteDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, ref.path);
    }
  }
}

export async function syncPlatformsChanges(
  uid: string,
  knownIds: KnownCloudIds,
  prev: PlatformLink[],
  next: PlatformLink[]
): Promise<void> {
  const prevById = new Map(prev.map((p) => [toFirestoreDocId(p.id), p]));
  const nextById = new Map(next.map((p) => [toFirestoreDocId(p.id), p]));
  const ops: PendingWriteOp[] = [];

  for (const [docId, plat] of nextById.entries()) {
    const old = prevById.get(docId);
    if (!old || JSON.stringify(old) !== JSON.stringify(plat)) {
      const existsInCloud = knownIds.platforms.has(docId);
      ops.push({
        ref: doc(db, 'users', uid, 'platforms', docId),
        data: sanitizePlatformPayload(uid, plat, !existsInCloud),
        isUpdate: existsInCloud,
        onSuccess: () => knownIds.platforms.add(docId),
      });
    }
  }

  if (ops.length > 0) {
    await commitBatchedWrites(ops);
  }

  for (const docId of prevById.keys()) {
    if (!nextById.has(docId) && knownIds.platforms.has(docId)) {
      knownIds.platforms.delete(docId);
      const ref = doc(db, 'users', uid, 'platforms', docId);
      try {
        await deleteDoc(ref);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, ref.path);
      }
    }
  }
}
