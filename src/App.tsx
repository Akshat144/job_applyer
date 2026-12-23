import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Activity, Briefcase, Compass, Download, Layers, User as UserIcon } from 'lucide-react';
import {
  AppStatus,
  AppliedRow,
  FeedConfig,
  GeminiUsageDaily,
  HackathonStage,
  KeywordRules,
  NeedsActionRow,
  PlatformLink,
  RunLogData,
  StudentProfile,
  createDefaultHackathonStages,
  extractLocation,
  formatLocalDateTime,
  getAppliedRowExpiryReason,
  getNeedsRowExpiryReason,
  mapHackathonStageToStatus,
  normalizeFingerprint,
  normalizeOpportunityUrl,
  normalizeTrack,
  resolveRowLinks,
  sanitizeExternalUrl,
} from './types';
import type { User } from 'firebase/auth';
import {
  DismissedStore,
  buildDemoDataset,
  incrementGeminiUsage,
  isInvalidFeedOpportunity,
  loadApplied,
  loadDismissedStore,
  loadFeedConfig,
  loadGeminiUsage,
  loadKeywordRules,
  loadNeedsAction,
  loadPlatforms,
  loadProfile,
  loadRunLog,
  makeId,
  normalizeRunLog,
  parseJobsFeedPayload,
  recordDismissedRow,
  resetGeminiUsage,
  saveApplied,
  saveDismissedStore,
  saveFeedConfig,
  saveGeminiUsage,
  saveKeywordRules,
  saveNeedsAction,
  savePlatforms,
  saveProfile,
  saveRunLog,
  todayIso,
} from './lib/localStore';
import { downloadChromeExtensionZip } from './lib/autofillExtension';
import {
  clearGmailToken,
  connectGmail,
  describeAuthError,
  disconnectGmail,
  isQuotaExceededError,
  onAuthUserChanged,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase';
import {
  KnownCloudIds,
  loadAndMergeWorkspace,
  subscribeToWorkspace,
  syncAppliedChanges,
  syncDismissedDoc,
  syncFeedSettingsDoc,
  syncNeedsChanges,
  syncPlatformsChanges,
  syncProfileDoc,
  syncRunLogDoc,
  syncUsageDoc,
} from './lib/cloudSync';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AccountMenu, CloudSyncStatus } from './components/AccountMenu';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { AppliedTab } from './components/AppliedTab';
import { NeedsActionTab } from './components/NeedsActionTab';
import { ProfileFeedTab } from './components/ProfileFeedTab';
import { RunLogTab } from './components/RunLogTab';
import { ToastItem, ToastStack, ToastTone } from './components/ToastStack';
import {
  ScanCompleteSummary,
  ScanProgressOverlay,
  ScanProgressState,
} from './components/ScanProgressOverlay';

type TabKey = 'applied' | 'needs' | 'profile' | 'log';

function formatLastSync(iso: string): string {
  if (!iso) return 'Not synced';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Not synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Synced just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  return `Synced ${Math.floor(diffHr / 24)}d ago`;
}

function parsePlatformFromUrl(raw: string): { ok: true; link: PlatformLink } | { ok: false; error: string } {
  const clean = sanitizeExternalUrl(raw);
  if (!clean) {
    return { ok: false, error: 'Paste a valid URL or domain (e.g. https://internshala.com/internships/).' };
  }
  const u = new URL(clean);
  const host = u.hostname.replace(/^www\./i, '');
  const segs = host.split('.');
  const core = segs.length >= 2 ? segs[segs.length - 2] : segs[0];
  const name = core.charAt(0).toUpperCase() + core.slice(1);
  return {
    ok: true,
    link: {
      id: makeId('plat'),
      name,
      domain: `${host}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 120),
      urlTemplate: clean,
      isCustom: true,
    },
  };
}

const GMAIL_GENERIC_COMPANIES = new Set([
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
  'tech',
  'software',
  'labs',
  'lab',
  'ai',
]);

const GMAIL_ALERT_NOISE_RE =
  /(?:new jobs?\s*:|new internships?\s*:)|\b(job alert|new jobs?\s+for you|\d+\s+new\s+jobs?|\band\s+\d+\s+more\s+jobs?\b|more\s+jobs?\s+like|we\s+found\s+\d+\s+jobs?|daily digest|weekly digest|recommended jobs|similar jobs|newsletter|opportunities for you|matching your profile|based on your profile|apply now|hiring now|hiring alert|open positions?|open roles?|featured jobs?)\b/i;

function normalizeCompanyForMatch(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\b(inc|incorporated|llc|ltd|limited|pvt|private|corp|corporation|co|technologies|technology|solutions|group|india)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findStrictCompanyMatch(rows: AppliedRow[], rawCompany: string): number {
  const target = normalizeCompanyForMatch(rawCompany);
  if (!target || target.length < 3 || GMAIL_GENERIC_COMPANIES.has(target)) return -1;

  // 1. Exact normalized match
  const exactIdx = rows.findIndex((r) => normalizeCompanyForMatch(r.company) === target);
  if (exactIdx >= 0) return exactIdx;

  // 2. Strict whole-word containment (only when shorter normalized name is >= 4 chars & non-generic)
  const escapeReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return rows.findIndex((r) => {
    const existing = normalizeCompanyForMatch(r.company);
    if (!existing || existing.length < 4 || GMAIL_GENERIC_COMPANIES.has(existing)) return false;
    const shorter = existing.length <= target.length ? existing : target;
    const longer = existing.length <= target.length ? target : existing;
    if (shorter.length < 4 || GMAIL_GENERIC_COMPANIES.has(shorter)) return false;
    return new RegExp(`\\b${escapeReg(shorter)}\\b`, 'i').test(longer);
  });
}

function shouldAdvanceStatus(current: AppStatus, next: AppStatus): boolean {
  if (current === next) return false;
  // Never downgrade an existing Interview / Assessment / Offer / Rejected row back to Applied
  if (next === 'Applied' && current !== 'Applied') return false;
  return true;
}

function CommandCenter() {
  const [tab, setTab] = useState<TabKey>(() => (loadApplied().length === 0 ? 'needs' : 'applied'));

  const [profile, setProfile] = useState<StudentProfile>(() => loadProfile());
  const [appliedRows, setAppliedRows] = useState<AppliedRow[]>(() => loadApplied());
  const [needsRows, setNeedsRows] = useState<NeedsActionRow[]>(() => loadNeedsAction());
  const [platforms, setPlatforms] = useState<PlatformLink[]>(() => loadPlatforms());
  const [feedConfig, setFeedConfig] = useState<FeedConfig>(() => loadFeedConfig());
  const [runLog, setRunLog] = useState<RunLogData | null>(() => loadRunLog());
  const [geminiUsage, setGeminiUsage] = useState<GeminiUsageDaily>(() => loadGeminiUsage());
  const [keywordRules, setKeywordRules] = useState<KeywordRules>(() => loadKeywordRules());
  const [dismissedStore, setDismissedStore] = useState<DismissedStore>(() => loadDismissedStore());

  // Gmail OAuth session (held strictly in memory; never persisted to localStorage)
  const [gmailEmail, setGmailEmail] = useState('');
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [isSyncingGmail, setIsSyncingGmail] = useState(false);
  const [gmailMessage, setGmailMessage] = useState<string | null>(null);
  const [gmailMessageTone, setGmailMessageTone] = useState<'info' | 'warning' | 'error'>('info');
  const [gmailLastScannedAt, setGmailLastScannedAt] = useState<string>(() => {
    try {
      return localStorage.getItem('applydesk_v2_gmail_last_scanned') || '';
    } catch {
      return '';
    }
  });

  // Manual search & feed sync states
  const [isSearchingFree, setIsSearchingFree] = useState(false);
  const [isSearchingGemini, setIsSearchingGemini] = useState(false);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [isSyncingFeed, setIsSyncingFeed] = useState(false);
  const [downloadingExt, setDownloadingExt] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressState>({
    active: false,
    step: '',
    current: 0,
    total: 4,
  });
  const [scanSummary, setScanSummary] = useState<ScanCompleteSummary | null>(null);
  const [feedStatus, setFeedStatus] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const autoSyncedOnMountRef = useRef(false);

  // Firebase Auth & Cloud Sync state
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningInGoogle, setIsSigningInGoogle] = useState(false);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('local');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState('');

  const knownCloudIdsRef = useRef<KnownCloudIds>({
    applied: new Set(),
    needsAction: new Set(),
    platforms: new Set(),
    privateDocs: new Set(),
  });
  const unsubCloudRef = useRef<(() => void) | null>(null);
  const cloudReadyRef = useRef(false);
  const profileSyncTimerRef = useRef<number | null>(null);
  const feedSyncTimerRef = useRef<number | null>(null);

  // Latest-state refs for safe async cloud writes without stale closures
  const cloudUserRef = useRef<User | null>(null);
  const profileRef = useRef(profile);
  const appliedRowsRef = useRef(appliedRows);
  const needsRowsRef = useRef(needsRows);
  const platformsRef = useRef(platforms);
  const feedConfigRef = useRef(feedConfig);
  const keywordRulesRef = useRef(keywordRules);
  const dismissedStoreRef = useRef(dismissedStore);
  const runLogRef = useRef(runLog);
  const geminiUsageRef = useRef(geminiUsage);
  const gmailTokenRef = useRef<string | null>(gmailToken);
  const isSyncingFeedRef = useRef(isSyncingFeed);

  useEffect(() => {
    cloudUserRef.current = cloudUser;
  }, [cloudUser]);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);
  useEffect(() => {
    appliedRowsRef.current = appliedRows;
  }, [appliedRows]);
  useEffect(() => {
    needsRowsRef.current = needsRows;
  }, [needsRows]);
  useEffect(() => {
    platformsRef.current = platforms;
  }, [platforms]);
  useEffect(() => {
    feedConfigRef.current = feedConfig;
  }, [feedConfig]);
  useEffect(() => {
    keywordRulesRef.current = keywordRules;
  }, [keywordRules]);
  useEffect(() => {
    dismissedStoreRef.current = dismissedStore;
  }, [dismissedStore]);
  useEffect(() => {
    runLogRef.current = runLog;
  }, [runLog]);
  useEffect(() => {
    geminiUsageRef.current = geminiUsage;
  }, [geminiUsage]);
  useEffect(() => {
    gmailTokenRef.current = gmailToken;
  }, [gmailToken]);
  useEffect(() => {
    isSyncingFeedRef.current = isSyncingFeed;
  }, [isSyncingFeed]);

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const notify = useCallback((message: string, tone: ToastTone = 'neutral') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const reportCloudError = useCallback(
    (err: unknown) => {
      setSyncStatus('error');
      if (isQuotaExceededError(err)) {
        const msg = 'Daily cloud database quota reached. Resets at midnight Pacific.';
        setSyncMessage(msg);
        notify(msg, 'error');
        return;
      }
      const msg =
        err instanceof Error
          ? err.message.includes('permission') || err.message.includes('PERMISSION_DENIED')
            ? 'Cloud permission denied. Please sign in again.'
            : 'Cloud sync paused — local changes are still saved.'
          : 'Cloud sync error.';
      setSyncMessage(msg);
    },
    [notify]
  );

  const runCloudHydrateAndSubscribe = useCallback(
    async (user: User, showToast = false) => {
      setSyncStatus('syncing');
      setSyncMessage(null);
      if (unsubCloudRef.current) {
        unsubCloudRef.current();
        unsubCloudRef.current = null;
      }
      try {
        const { merged, knownIds, uploadedCount } = await loadAndMergeWorkspace(
          user.uid,
          user.displayName || user.email?.split('@')[0] || 'ApplyDesk User',
          {
            profile: profileRef.current,
            appliedRows: appliedRowsRef.current,
            needsRows: needsRowsRef.current,
            platforms: platformsRef.current,
            feedConfig: feedConfigRef.current,
            keywordRules: keywordRulesRef.current,
            dismissedStore: dismissedStoreRef.current,
            runLog: runLogRef.current,
            geminiUsage: geminiUsageRef.current,
          }
        );

        knownCloudIdsRef.current = knownIds;
        cloudReadyRef.current = true;

        // Hydrate state & localStorage cache with merged data
        setProfile(saveProfile(merged.profile));
        profileRef.current = merged.profile;
        setAppliedRows(merged.appliedRows);
        appliedRowsRef.current = merged.appliedRows;
        saveApplied(merged.appliedRows);
        const cleanedMergedNeeds = merged.needsRows.filter((r) => !isInvalidFeedOpportunity(r));
        setNeedsRows(cleanedMergedNeeds);
        needsRowsRef.current = cleanedMergedNeeds;
        saveNeedsAction(cleanedMergedNeeds);
        if (cleanedMergedNeeds.length !== merged.needsRows.length) {
          void syncNeedsChanges(user.uid, knownCloudIdsRef.current, merged.needsRows, cleanedMergedNeeds)
            .then(markCloudSynced)
            .catch(reportCloudError);
        }
        setPlatforms(merged.platforms);
        platformsRef.current = merged.platforms;
        savePlatforms(merged.platforms);
        setFeedConfig(merged.feedConfig);
        feedConfigRef.current = merged.feedConfig;
        saveFeedConfig(merged.feedConfig);
        const mergedKeywordRules: KeywordRules = {
          ...merged.keywordRules,
          matchResumeKeywords:
            merged.keywordRules.matchResumeKeywords !== undefined
              ? merged.keywordRules.matchResumeKeywords
              : Boolean(keywordRulesRef.current.matchResumeKeywords),
          resumeSyncedKeywords:
            merged.keywordRules.resumeSyncedKeywords !== undefined
              ? merged.keywordRules.resumeSyncedKeywords
              : keywordRulesRef.current.resumeSyncedKeywords || [],
        };
        setKeywordRules(mergedKeywordRules);
        keywordRulesRef.current = mergedKeywordRules;
        saveKeywordRules(mergedKeywordRules);
        setDismissedStore(merged.dismissedStore);
        dismissedStoreRef.current = merged.dismissedStore;
        saveDismissedStore(merged.dismissedStore);
        if (merged.runLog) {
          setRunLog(merged.runLog);
          runLogRef.current = merged.runLog;
          saveRunLog(merged.runLog);
        }
        setGeminiUsage(merged.geminiUsage);
        geminiUsageRef.current = merged.geminiUsage;
        saveGeminiUsage(merged.geminiUsage);

        const nowIso = new Date().toISOString();
        setLastCloudSyncAt(nowIso);
        setSyncStatus('synced');
        setSyncMessage(null);

        if (showToast) {
          notify(
            uploadedCount > 0
              ? `Cloud synced (${uploadedCount} local update${uploadedCount === 1 ? '' : 's'} uploaded).`
              : 'Synced with your cloud workspace.',
            'success'
          );
        }

        // Attach live cross-profile listeners (never write inside onSnapshot)
        unsubCloudRef.current = subscribeToWorkspace(
          user.uid,
          knownIds,
          {
            onProfile: (p) => {
              profileRef.current = p;
              setProfile(p);
              saveProfile(p);
            },
            onFeedSettings: (f, kw) => {
              const nextKw: KeywordRules = {
                ...kw,
                matchResumeKeywords:
                  kw.matchResumeKeywords !== undefined
                    ? kw.matchResumeKeywords
                    : Boolean(keywordRulesRef.current.matchResumeKeywords),
                resumeSyncedKeywords:
                  kw.resumeSyncedKeywords !== undefined
                    ? kw.resumeSyncedKeywords
                    : keywordRulesRef.current.resumeSyncedKeywords || [],
              };
              feedConfigRef.current = f;
              keywordRulesRef.current = nextKw;
              setFeedConfig(f);
              setKeywordRules(nextKw);
              saveFeedConfig(f);
              saveKeywordRules(nextKw);
            },
            onDismissed: (d) => {
              dismissedStoreRef.current = d;
              setDismissedStore(d);
              saveDismissedStore(d);
            },
            onRunLog: (r) => {
              runLogRef.current = r;
              setRunLog(r);
              saveRunLog(r);
            },
            onUsage: (u) => {
              geminiUsageRef.current = u;
              setGeminiUsage(u);
              saveGeminiUsage(u);
            },
            onApplied: (rows) => {
              appliedRowsRef.current = rows;
              setAppliedRows(rows);
              saveApplied(rows);
              setLastCloudSyncAt(new Date().toISOString());
              setSyncStatus('synced');
            },
            onNeeds: (rows) => {
              const cleaned = rows.filter((r) => !isInvalidFeedOpportunity(r));
              needsRowsRef.current = cleaned;
              setNeedsRows(cleaned);
              saveNeedsAction(cleaned);
              setLastCloudSyncAt(new Date().toISOString());
              setSyncStatus('synced');
            },
            onPlatforms: (plats) => {
              platformsRef.current = plats;
              setPlatforms(plats);
              savePlatforms(plats);
            },
          },
          reportCloudError
        );
      } catch (err) {
        reportCloudError(err);
      }
    },
    [notify, reportCloudError]
  );

  // Subscribe to Firebase Auth changes
  useEffect(() => {
    const unsubscribe = onAuthUserChanged((user) => {
      setAuthReady(true);
      setCloudUser(user);
      if (!user) {
        cloudReadyRef.current = false;
        if (unsubCloudRef.current) {
          unsubCloudRef.current();
          unsubCloudRef.current = null;
        }
        gmailTokenRef.current = null;
        setGmailToken(null);
        setGmailEmail('');
        setGmailMessage(null);
        setGmailMessageTone('info');
        setSyncStatus('local');
        setSyncMessage(null);
      } else {
        void runCloudHydrateAndSubscribe(user, false);
      }
    });
    return () => {
      unsubscribe();
      if (unsubCloudRef.current) {
        unsubCloudRef.current();
        unsubCloudRef.current = null;
      }
      if (profileSyncTimerRef.current) window.clearTimeout(profileSyncTimerRef.current);
      if (feedSyncTimerRef.current) window.clearTimeout(feedSyncTimerRef.current);
    };
  }, [runCloudHydrateAndSubscribe]);

  const handleSignInGoogle = async () => {
    setIsSigningInGoogle(true);
    try {
      const user = await signInWithGoogle();
      notify(`Signed in as ${user.displayName || user.email}. Syncing cloud data…`, 'success');
    } catch (err) {
      const msg = describeAuthError(err, 'signin');
      notify(msg, 'error');
      setSyncStatus('error');
      setSyncMessage(msg);
    } finally {
      setIsSigningInGoogle(false);
    }
  };

  const handleSignOutGoogle = async () => {
    await signOutUser();
    notify('Signed out. Local copy remains in this browser.', 'neutral');
  };

  const handleManualCloudSync = async () => {
    if (!cloudUserRef.current) return;
    await runCloudHydrateAndSubscribe(cloudUserRef.current, true);
  };

  const markCloudSynced = () => {
    setLastCloudSyncAt(new Date().toISOString());
    setSyncStatus('synced');
    setSyncMessage(null);
  };

  const persistProfile = (next: StudentProfile) => {
    const saved = saveProfile(next);
    profileRef.current = saved;
    setProfile(saved);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      if (profileSyncTimerRef.current) window.clearTimeout(profileSyncTimerRef.current);
      setSyncStatus('syncing');
      profileSyncTimerRef.current = window.setTimeout(() => {
        void syncProfileDoc(uid, knownCloudIdsRef.current, profileRef.current)
          .then(markCloudSynced)
          .catch(reportCloudError);
      }, 700);
    }
  };

  const persistApplied = (next: AppliedRow[]) => {
    const prev = appliedRowsRef.current;
    appliedRowsRef.current = next;
    setAppliedRows(next);
    saveApplied(next);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      setSyncStatus('syncing');
      void syncAppliedChanges(uid, knownCloudIdsRef.current, prev, next)
        .then(markCloudSynced)
        .catch(reportCloudError);
    }
  };

  const persistNeeds = (next: NeedsActionRow[]) => {
    const prev = needsRowsRef.current;
    needsRowsRef.current = next;
    setNeedsRows(next);
    saveNeedsAction(next);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      setSyncStatus('syncing');
      void syncNeedsChanges(uid, knownCloudIdsRef.current, prev, next)
        .then(markCloudSynced)
        .catch(reportCloudError);
    }
  };

  const persistPlatforms = (next: PlatformLink[]) => {
    const prev = platformsRef.current;
    platformsRef.current = next;
    setPlatforms(next);
    savePlatforms(next);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      setSyncStatus('syncing');
      void syncPlatformsChanges(uid, knownCloudIdsRef.current, prev, next)
        .then(markCloudSynced)
        .catch(reportCloudError);
    }
  };

  const persistFeedConfig = (next: FeedConfig) => {
    feedConfigRef.current = next;
    setFeedConfig(next);
    saveFeedConfig(next);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      if (feedSyncTimerRef.current) window.clearTimeout(feedSyncTimerRef.current);
      setSyncStatus('syncing');
      feedSyncTimerRef.current = window.setTimeout(() => {
        void syncFeedSettingsDoc(
          uid,
          knownCloudIdsRef.current,
          feedConfigRef.current,
          keywordRulesRef.current
        )
          .then(markCloudSynced)
          .catch(reportCloudError);
      }, 600);
    }
  };

  const persistRunLog = (next: RunLogData) => {
    runLogRef.current = next;
    setRunLog(next);
    saveRunLog(next);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      setSyncStatus('syncing');
      void syncRunLogDoc(uid, knownCloudIdsRef.current, next)
        .then(markCloudSynced)
        .catch(reportCloudError);
    }
  };

  const persistKeywordRules = (next: KeywordRules) => {
    const prev = keywordRulesRef.current;
    const toggleChanged =
      Boolean(prev.matchResumeKeywords) !== Boolean(next.matchResumeKeywords);
    const stamped: KeywordRules = {
      ...next,
      keywordsUpdatedAt: new Date().toISOString(),
    };
    keywordRulesRef.current = stamped;
    setKeywordRules(stamped);
    saveKeywordRules(stamped);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      if (feedSyncTimerRef.current) {
        window.clearTimeout(feedSyncTimerRef.current);
        feedSyncTimerRef.current = null;
      }
      setSyncStatus('syncing');
      if (toggleChanged) {
        void syncFeedSettingsDoc(
          uid,
          knownCloudIdsRef.current,
          feedConfigRef.current,
          stamped
        )
          .then(markCloudSynced)
          .catch(reportCloudError);
      } else {
        feedSyncTimerRef.current = window.setTimeout(() => {
          void syncFeedSettingsDoc(
            uid,
            knownCloudIdsRef.current,
            feedConfigRef.current,
            keywordRulesRef.current
          )
            .then(markCloudSynced)
            .catch(reportCloudError);
        }, 400);
      }
    }
  };

  const persistUsage = (next: GeminiUsageDaily) => {
    geminiUsageRef.current = next;
    setGeminiUsage(next);
    saveGeminiUsage(next);
    const uid = cloudUserRef.current?.uid;
    if (uid && cloudReadyRef.current) {
      void syncUsageDoc(uid, knownCloudIdsRef.current, next).catch(reportCloudError);
    }
  };

  const dedupeNeeds = (
    existing: NeedsActionRow[],
    incoming: NeedsActionRow[],
    currentApplied: AppliedRow[] = appliedRows,
    dismissed: DismissedStore = dismissedStore
  ): { merged: NeedsActionRow[]; added: number; skippedProtected: number } => {
    const seenIds = new Set<string>(dismissed.ids);
    const seenFps = new Set<string>(dismissed.fingerprints);
    const seenUrls = new Set<string>(dismissed.urls);

    const register = (r: {
      id?: string;
      company: string;
      role: string;
      url?: string;
      platformUrl?: string;
      directUrl?: string;
    }) => {
      if (r.id) seenIds.add(r.id);
      const fp = normalizeFingerprint(r.company, r.role);
      if (fp) seenFps.add(fp);
      const u1 = normalizeOpportunityUrl(r.platformUrl);
      const u2 = normalizeOpportunityUrl(r.url);
      const u3 = normalizeOpportunityUrl(r.directUrl);
      if (u1) seenUrls.add(u1);
      if (u2) seenUrls.add(u2);
      if (u3) seenUrls.add(u3);
    };

    // Never duplicate existing queued rows or re-add rows already in Applied & Status
    for (const r of existing) register(r);
    for (const r of currentApplied) register(r);

    const fresh: NeedsActionRow[] = [];
    let skippedProtected = 0;
    for (const item of incoming) {
      const fp = normalizeFingerprint(item.company, item.role);
      const pUrl = normalizeOpportunityUrl(item.platformUrl || item.url);
      const dUrl = normalizeOpportunityUrl(item.directUrl);
      const alreadySeen =
        (item.id && seenIds.has(item.id)) ||
        (fp && seenFps.has(fp)) ||
        (pUrl && seenUrls.has(pUrl)) ||
        (dUrl && seenUrls.has(dUrl));
      if (alreadySeen) {
        skippedProtected++;
        continue;
      }
      register(item);
      fresh.push({
        ...item,
        url: pUrl || dUrl || normalizeOpportunityUrl(item.url),
        platformUrl: item.platformUrl ? normalizeOpportunityUrl(item.platformUrl) : undefined,
        directUrl: dUrl && dUrl !== (pUrl || item.url) ? dUrl : undefined,
      });
    }
    return { merged: [...fresh, ...existing], added: fresh.length, skippedProtected };
  };

  const dedupeApplied = (
    existing: AppliedRow[],
    incoming: AppliedRow[]
  ): { merged: AppliedRow[]; added: number } => {
    const seenFps = new Set<string>();
    const seenUrls = new Set<string>();
    for (const r of existing) {
      const fp = normalizeFingerprint(r.company, r.role);
      if (fp) seenFps.add(fp);
      const u = normalizeOpportunityUrl(r.platformUrl || r.url);
      if (u) seenUrls.add(u);
    }
    const fresh: AppliedRow[] = [];
    for (const item of incoming) {
      const fp = normalizeFingerprint(item.company, item.role);
      const u = normalizeOpportunityUrl(item.platformUrl || item.url);
      if ((fp && seenFps.has(fp)) || (u && seenUrls.has(u))) continue;
      if (fp) seenFps.add(fp);
      if (u) seenUrls.add(u);
      fresh.push(item);
    }
    return { merged: [...fresh, ...existing], added: fresh.length };
  };

  // Actions: Applied & Status
  const handleUpdateAppliedStatus = (id: string, status: AppStatus) => {
    persistApplied(appliedRows.map((r) => (r.id === id ? { ...r, status } : r)));
  };

  const handleUpdateHackathon = (
    id: string,
    patch: {
      hackathonStages: HackathonStage[];
      hackathonCurrentStage: string;
      hackathonFetchedAt?: string;
    }
  ) => {
    persistApplied(
      appliedRows.map((r) => {
        if (r.id !== id) return r;
        const mappedStatus = mapHackathonStageToStatus(
          patch.hackathonCurrentStage,
          patch.hackathonStages
        );
        return {
          ...r,
          status: mappedStatus,
          hackathonStages: patch.hackathonStages,
          hackathonCurrentStage: patch.hackathonCurrentStage,
          ...(patch.hackathonFetchedAt ? { hackathonFetchedAt: patch.hackathonFetchedAt } : {}),
        };
      })
    );
  };

  const handleDeleteApplied = (id: string) => {
    persistApplied(appliedRows.filter((r) => r.id !== id));
  };

  const handleAddApplied = (row: Omit<AppliedRow, 'id'>) => {
    persistApplied([{ ...row, id: makeId('app') }, ...appliedRows]);
  };

  // Actions: Needs Action -> Mark Applied / Registered
  const handleMarkApplied = (
    row: NeedsActionRow,
    extra?: { hackathonStages?: HackathonStage[]; hackathonFetchedAt?: string }
  ) => {
    const loc = extractLocation(row).label;
    const category = normalizeTrack(row.track, row.role, row.summary || '');
    const isHackathon = category === 'Hackathon';
    const stages = isHackathon
      ? extra?.hackathonStages && extra.hackathonStages.length > 0
        ? extra.hackathonStages
        : row.hackathonStages && row.hackathonStages.length > 0
          ? row.hackathonStages
          : createDefaultHackathonStages()
      : undefined;
    const startingStage = isHackathon ? stages?.[0]?.label || 'Registered' : undefined;
    const moved: AppliedRow = {
      id: makeId('app'),
      source: row.source,
      company: row.company,
      role: row.role,
      category,
      location: loc,
      dateApplied: todayIso(),
      status: isHackathon
        ? mapHackathonStageToStatus(startingStage || 'Registered', stages)
        : 'Applied',
      url: row.url,
      platformUrl: row.platformUrl,
      directUrl: row.directUrl,
      linkStatus: row.linkStatus,
      notes: row.tailoredNote || row.reason || '',
      origin: 'manual',
      ...(isHackathon
        ? {
            hackathonStages: stages,
            hackathonCurrentStage: startingStage,
            ...(extra?.hackathonFetchedAt || row.hackathonFetchedAt
              ? { hackathonFetchedAt: extra?.hackathonFetchedAt || row.hackathonFetchedAt }
              : {}),
          }
        : {}),
    };
    persistApplied([moved, ...appliedRows]);
    persistNeeds(needsRows.filter((r) => r.id !== row.id));
    notify(
      isHackathon
        ? `Marked ${row.company} registered. Click it anytime to manage rounds & dates.`
        : `Moved ${row.company} to Applied & Status.`,
      'success'
    );
  };

  const handleDeleteNeeds = (id: string) => {
    const target = needsRows.find((r) => r.id === id);
    if (target) {
      const nextDismissed = recordDismissedRow(dismissedStoreRef.current, target);
      dismissedStoreRef.current = nextDismissed;
      setDismissedStore(nextDismissed);
      const uid = cloudUserRef.current?.uid;
      if (uid && cloudReadyRef.current) {
        void syncDismissedDoc(uid, knownCloudIdsRef.current, nextDismissed).catch(reportCloudError);
      }
      notify(`Dismissed ${target.company} (won't re-appear on sync).`, 'neutral');
    }
    persistNeeds(needsRows.filter((r) => r.id !== id));
  };

  const handleUpdateNeedsNote = (id: string, note: string) => {
    persistNeeds(needsRows.map((r) => (r.id === id ? { ...r, tailoredNote: note } : r)));
  };

  const handleUpdateNeedsDeadlines = (updates: Record<string, string>) => {
    const keys = Object.keys(updates);
    if (keys.length === 0) return;
    let changed = false;
    const next = needsRowsRef.current.map((r) => {
      const iso = updates[r.id];
      if (!iso) return r;
      const nextVal = `Last date ${iso}`;
      if (r.deadlineOrPosted === nextVal) return r;
      changed = true;
      return { ...r, deadlineOrPosted: nextVal };
    });
    if (changed) {
      persistNeeds(next);
    }
  };

  // One-time Gmail connect + automatic scan (runs inside main Scan once connected)
  const handleScanGmail = async (opts?: {
    silent?: boolean;
  }): Promise<{ ok: boolean; added: number; updated: number }> => {
    const silent = opts?.silent === true;
    if (!silent) {
      setGmailMessage(null);
      setGmailMessageTone('info');
    }
    let token = gmailTokenRef.current;
    if (!token) {
      if (silent) return { ok: false, added: 0, updated: 0 };
      try {
        const res = await connectGmail(profileRef.current.email || cloudUserRef.current?.email || undefined);
        token = res.accessToken;
        gmailTokenRef.current = res.accessToken;
        setGmailToken(res.accessToken);
        setGmailEmail(res.user.email || '');
      } catch (err) {
        const msg = describeAuthError(err, 'gmail');
        setGmailMessage(msg);
        setGmailMessageTone('error');
        notify(msg, 'error');
        return { ok: false, added: 0, updated: 0 };
      }
    }

    setIsSyncingGmail(true);
    try {
      const res = await fetch('/api/gmail/sync-batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const rawText = await res.text();
      let data: Record<string, any> = {};
      try {
        data = rawText ? (JSON.parse(rawText) as Record<string, any>) : {};
      } catch {
        data = {};
      }

      if (res.status === 401 || (res.status === 403 && data.code === 'gmail_scope_missing')) {
        clearGmailToken();
        gmailTokenRef.current = null;
        setGmailToken(null);
        const msg =
          String(data.error || '').trim() ||
          (res.status === 403
            ? 'Gmail read permission was not granted. Click Add Gmail and check the Gmail read-only access box.'
            : 'Gmail session expired — click Add Gmail to reconnect.');
        setGmailMessage(msg);
        setGmailMessageTone('error');
        notify(msg, 'error');
        return { ok: false, added: 0, updated: 0 };
      }
      if (!res.ok) {
        throw new Error(String(data.error || `Gmail sync failed (HTTP ${res.status}).`));
      }
      if (data.geminiCallsUsed) {
        persistUsage(incrementGeminiUsage('gmail', Number(data.geminiCallsUsed)));
      }

      const events = (Array.isArray(data.events) ? data.events : []) as Array<{
        id: string;
        sender: string;
        subject: string;
        date: string;
        status: AppStatus;
        company: string;
        role: string;
        applicationConfirmed?: boolean;
        referencesApplication?: boolean;
      }>;

      const validStatuses = new Set<AppStatus>(['Applied', 'Assessment', 'Interview', 'Offer', 'Rejected']);
      let updatedCount = 0;
      let skippedUnmatched = Number(data.ignoredCount || 0);
      const nextRows = [...appliedRowsRef.current];

      // Strictly update-only: Gmail NEVER adds new rows to Applied & Status.
      // Only rows you applied to from the Queue (or added manually) can receive status updates.
      for (const ev of events) {
        if (!validStatuses.has(ev.status)) continue;
        const company = String(ev.company || '').trim();
        const subject = String(ev.subject || '').trim();
        const role = String(ev.role || '').trim();
        if (GMAIL_ALERT_NOISE_RE.test(`${subject} ${role}`)) {
          skippedUnmatched++;
          continue;
        }
        const matchIdx = findStrictCompanyMatch(nextRows, company);
        if (matchIdx < 0) {
          skippedUnmatched++;
          continue;
        }

        const prevRow = nextRows[matchIdx];
        // Never treat a legacy unapplied Gmail-created row as a Queue application
        if (prevRow.origin === 'gmail') {
          skippedUnmatched++;
          continue;
        }
        const nextStatus = shouldAdvanceStatus(prevRow.status, ev.status)
          ? ev.status
          : prevRow.status;
        if (nextStatus !== prevRow.status || prevRow.lastEmailSubject !== subject) {
          nextRows[matchIdx] = {
            ...prevRow,
            status: nextStatus,
            lastEmailSubject: subject,
          };
          updatedCount++;
        }
      }

      const now = new Date();
      const keptRows: AppliedRow[] = [];
      let expiredRemoved = 0;
      let alertJunkRemoved = 0;
      for (const r of nextRows) {
        // Remove legacy auto-inserted Gmail job-board / alert digest rows only (never touches Queue/manual rows)
        const isLegacyAlertJunk =
          r.origin === 'gmail' &&
          (GMAIL_GENERIC_COMPANIES.has(normalizeCompanyForMatch(r.company)) ||
            GMAIL_ALERT_NOISE_RE.test(`${r.role || ''} ${r.lastEmailSubject || ''}`));
        if (isLegacyAlertJunk) {
          alertJunkRemoved++;
          continue;
        }
        if (getAppliedRowExpiryReason(r, now)) {
          expiredRemoved++;
        } else {
          keptRows.push(r);
        }
      }

      if (updatedCount > 0 || expiredRemoved > 0 || alertJunkRemoved > 0) {
        persistApplied(keptRows);
      }
      const scannedIso = new Date().toISOString();
      setGmailLastScannedAt(scannedIso);
      try {
        localStorage.setItem('applydesk_v2_gmail_last_scanned', scannedIso);
      } catch {
        // ignore quota errors
      }
      const modeSuffix = data.classifierMode === 'rules' ? ' (rule matcher)' : '';
      const skippedText =
        skippedUnmatched > 0 ? ` · Ignored ${skippedUnmatched} unmatched/alert` : '';
      const cleanedCount = expiredRemoved + alertJunkRemoved;
      const cleanedText =
        cleanedCount > 0 ? ` · Removed ${cleanedCount} expired/alert` : '';
      const summaryMsg = `Scanned ${data.scannedCount ?? 0} email(s) (14d) · Updated ${updatedCount} existing${cleanedText}${skippedText}${modeSuffix}.`;
      setGmailMessage(summaryMsg);
      setGmailMessageTone(data.warning ? 'warning' : 'info');
      if (!silent) {
        notify(
          `Gmail scanned: updated ${updatedCount} existing application(s)${cleanedCount > 0 ? `, removed ${cleanedCount} expired/alert` : ''}.`,
          'success'
        );
      }
      return { ok: true, added: 0, updated: updatedCount };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail scan failed.';
      setGmailMessage(msg);
      setGmailMessageTone('error');
      notify(msg, 'error');
      return { ok: false, added: 0, updated: 0 };
    } finally {
      setIsSyncingGmail(false);
    }
  };

  const handleDisconnectGmail = async () => {
    await disconnectGmail();
    gmailTokenRef.current = null;
    setGmailToken(null);
    setGmailEmail('');
    setGmailMessage('Browser Gmail disconnected.');
    setGmailMessageTone('info');
  };

  // On-demand Tailor Note / Short Answer via backend server GEMINI_API_KEY
  const handleDraftNote = async (
    row: NeedsActionRow,
    question: string
  ): Promise<{ ok: boolean; answer?: string; meta?: string; error?: string }> => {
    try {
      const res = await fetch('/api/answer/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          company: row.company,
          role: row.role,
          summary: row.summary || '',
          profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not generate draft answer.' };
      }
      if (data.geminiCallsUsed) {
        persistUsage(incrementGeminiUsage('tailor', Number(data.geminiCallsUsed)));
      }
      return {
        ok: true,
        answer: String(data.answer || ''),
        meta: 'Draft generated',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not generate draft right now.',
      };
    }
  };

  // Free Public JSON API Search (0 Gemini tokens!)
  const handleRunFreeSearch = async (query: string) => {
    setIsSearchingFree(true);
    setSearchStatus(null);
    try {
      const res = await fetch('/api/jobs/public-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          greenhouseBoards: feedConfig.greenhouseBoards,
          leverBoards: feedConfig.leverBoards,
          includeKeywords: keywordRules.include,
          excludeKeywords: keywordRules.exclude,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Public search failed.');

      const incoming = (Array.isArray(data.jobs) ? data.jobs : []) as NeedsActionRow[];
      const backendExcluded = Number(data.excludedCount || 0);
      const { merged, added, skippedProtected } = dedupeNeeds(needsRows, incoming);
      persistNeeds(merged);

      const logPlatforms = Array.isArray(data.runLogPlatforms) ? data.runLogPlatforms : [];
      const scannedSum = logPlatforms.reduce(
        (sum: number, p: { scanned?: number }) => sum + Number(p.scanned || 0),
        0
      );
      persistRunLog({
        runDate: todayIso(),
        updatedAt: new Date().toISOString(),
        sourceLabel: 'Free Public JSON APIs',
        totalScanned: scannedSum,
        newlyAdded: added,
        droppedExcluded: backendExcluded,
        deduplicatedCount: skippedProtected,
        platforms: logPlatforms,
        blockedEvents: Array.isArray(data.blockedEvents) ? data.blockedEvents : [],
        skippedOrBlocked: Array.isArray(data.blockedEvents) ? data.blockedEvents : [],
        notes: backendExcluded > 0 ? `${backendExcluded} filtered by exclude keywords.` : '',
      });

      const excNote = backendExcluded > 0 ? ` · ${backendExcluded} filtered by exclude keywords` : '';
      setSearchStatus(
        `Found ${incoming.length} roles across RemoteOK, Arbeitnow, Greenhouse, Lever (${added} new)${excNote}`
      );
      notify(`Found ${incoming.length} roles (${added} new)${excNote}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Free API search failed.';
      setSearchStatus(msg);
      notify(msg, 'error');
    } finally {
      setIsSearchingFree(false);
    }
  };

  // Explicit Manual Gemini Web Search (1 call)
  const handleRunGeminiSearch = async (query: string) => {
    if (!query.trim()) {
      setSearchStatus('Enter search keywords first.');
      return;
    }
    setIsSearchingGemini(true);
    setSearchStatus(null);
    try {
      const res = await fetch('/api/jobs/gemini-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: query.trim(),
          includeKeywords: keywordRules.include,
          excludeKeywords: keywordRules.exclude,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Web search failed.');
      if (data.geminiCallsUsed) {
        persistUsage(incrementGeminiUsage('search', Number(data.geminiCallsUsed)));
      }

      const incoming = (Array.isArray(data.jobs) ? data.jobs : []) as NeedsActionRow[];
      const backendExcluded = Number(data.excludedCount || 0);
      const { merged, added } = dedupeNeeds(needsRows, incoming);
      persistNeeds(merged);
      const excNote = backendExcluded > 0 ? ` · ${backendExcluded} filtered by exclude keywords` : '';
      setSearchStatus(`Web search returned ${incoming.length} roles (${added} new)${excNote}.`);
    } catch (err) {
      setSearchStatus(err instanceof Error ? err.message : 'Web search failed.');
    } finally {
      setIsSearchingGemini(false);
    }
  };

  // Background jobs.json / run_log.json Sync (0 Gemini tokens!)
  // Automatically falls back to /api/jobs/default-feed (GitHub env URL or committed repo files)
  // so any visitor (even signed out / no resume / blank localStorage) sees all jobs & hackathons.
  const applyGmailUpdatesPayload = useCallback(
    (gData: any, silent: boolean): { gmailUpdated: number; gmailAdded: number } => {
      let gmailUpdated = 0;
      let gmailAdded = 0;
      const updates = Array.isArray(gData?.updates) ? gData.updates : [];
      if (updates.length > 0) {
        const validStatuses = new Set<AppStatus>([
          'Applied',
          'Assessment',
          'Interview',
          'Offer',
          'Rejected',
        ]);
        const nextRows = [...appliedRowsRef.current];
        let skippedUnmatched = 0;

        // Strictly update-only: Gmail updates only change status of existing Queue/manual rows.
        for (const u of updates) {
          const st = String(u?.status || '') as AppStatus;
          if (!validStatuses.has(st)) continue;
          const comp = String(u?.company || '').trim();
          const role = String(u?.role || '').trim();
          const subj = String(u?.lastEmailSubject || '').trim();

          if (GMAIL_ALERT_NOISE_RE.test(`${subj} ${role}`)) {
            skippedUnmatched++;
            continue;
          }
          const matchIdx = findStrictCompanyMatch(nextRows, comp);
          if (matchIdx < 0) {
            skippedUnmatched++;
            continue;
          }
          const prevRow = nextRows[matchIdx];
          if (prevRow.origin === 'gmail') {
            skippedUnmatched++;
            continue;
          }
          const nextStatus = shouldAdvanceStatus(prevRow.status, st) ? st : prevRow.status;
          if (
            nextStatus !== prevRow.status ||
            (subj && prevRow.lastEmailSubject !== subj)
          ) {
            nextRows[matchIdx] = {
              ...prevRow,
              status: nextStatus,
              lastEmailSubject: subj || prevRow.lastEmailSubject,
            };
            gmailUpdated++;
          }
        }
        if (gmailUpdated > 0) {
          persistApplied(nextRows);
        }
        const rawGDate = gData?.updatedAt ? String(gData.updatedAt).trim() : '';
        if (rawGDate) {
          setGmailLastScannedAt(rawGDate);
          try {
            localStorage.setItem('applydesk_v2_gmail_last_scanned', rawGDate);
          } catch {
            // ignore quota errors
          }
        }
        const gDate = rawGDate ? formatLocalDateTime(rawGDate) : '';
        const skippedText =
          skippedUnmatched > 0 ? ` · Ignored ${skippedUnmatched} unmatched/alert` : '';
        if (gmailUpdated > 0 || skippedUnmatched > 0) {
          setGmailMessage(
            `Gmail scan${gDate ? ` (${gDate})` : ''}: Updated ${gmailUpdated} existing${skippedText}.`
          );
        } else if (gDate && !silent) {
          setGmailMessage(
            `Gmail scanned (${gDate}): Up to date (no new email updates).`
          );
        }
        return { gmailUpdated, gmailAdded };
      }
      const rawGDate = gData?.updatedAt ? String(gData.updatedAt).trim() : '';
      if (rawGDate) {
        setGmailLastScannedAt(rawGDate);
        try {
          localStorage.setItem('applydesk_v2_gmail_last_scanned', rawGDate);
        } catch {
          // ignore quota errors
        }
      }
      const gDate = rawGDate ? formatLocalDateTime(rawGDate) : '';
      if (gDate && !silent) {
        setGmailMessage(
          `Gmail scanned (${gDate}): Up to date (no new email updates).`
        );
      }
      return { gmailUpdated, gmailAdded };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleSyncFeedNow = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    const hasConfiguredFeed = Boolean(feedConfig.feedUrl.trim() || feedConfig.runLogUrl.trim());
    setIsSyncingFeed(true);
    if (!silent) {
      setFeedStatus(null);
      setScanSummary(null);
      setScanProgress({
        active: true,
        step: hasConfiguredFeed
          ? feedConfig.feedUrl.trim()
            ? 'Loading latest opportunities...'
            : 'Updating run log...'
          : 'Loading latest opportunities...',
        current: 1,
        total: 4,
      });
    }
    try {
      let addedNeeds = 0;
      let addedApplied = 0;
      let importedLog = false;
      let gmailUpdated = 0;
      let gmailAdded = 0;

      if (!hasConfiguredFeed) {
        const res = await fetch('/api/jobs/default-feed', { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load shared feed.');

        let nextApplied = appliedRowsRef.current;
        if (data.jobs) {
          const parsed = parseJobsFeedPayload(data.jobs);
          if (parsed.applied.length) {
            const r = dedupeApplied(nextApplied, parsed.applied);
            nextApplied = r.merged;
            persistApplied(r.merged);
            addedApplied += r.added;
          }
          if (parsed.needsAction.length) {
            const r = dedupeNeeds(needsRowsRef.current, parsed.needsAction, nextApplied, dismissedStoreRef.current);
            persistNeeds(r.merged);
            addedNeeds += r.added;
          }
          if (parsed.runLog) {
            persistRunLog(parsed.runLog);
            importedLog = true;
          }
        }

        if (!silent) {
          setScanProgress({
            active: true,
            step: 'Updating run log...',
            current: 2,
            total: 4,
          });
        }
        if (data.runLog) {
          const incomingLog = normalizeRunLog(
            data.runLog,
            data.source === 'github' ? 'Scheduled Scan' : 'Auto Scan'
          );
          const curTs = runLogRef.current?.updatedAt ? Date.parse(runLogRef.current.updatedAt) : 0;
          const incTs = incomingLog.updatedAt ? Date.parse(incomingLog.updatedAt) : 0;
          if (!curTs || (incTs && incTs >= curTs)) {
            persistRunLog(incomingLog);
            importedLog = true;
          }
        }

        if (!silent) {
          setScanProgress({
            active: true,
            step: 'Checking Gmail updates...',
            current: 3,
            total: 4,
          });
        }
        if (data.gmailUpdates) {
          const gRes = applyGmailUpdatesPayload(data.gmailUpdates, silent);
          gmailUpdated = gRes.gmailUpdated;
          gmailAdded = gRes.gmailAdded;
          addedApplied += gmailAdded;
        }
      } else {
        if (feedConfig.feedUrl.trim()) {
          const res = await fetch('/api/jobs/feed-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: feedConfig.feedUrl.trim(), bustCache: true }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not load opportunity feed.');
          const parsed = parseJobsFeedPayload(data);
          let nextApplied = appliedRowsRef.current;
          if (parsed.applied.length) {
            const r = dedupeApplied(nextApplied, parsed.applied);
            nextApplied = r.merged;
            persistApplied(r.merged);
            addedApplied = r.added;
          }
          if (parsed.needsAction.length) {
            const r = dedupeNeeds(needsRowsRef.current, parsed.needsAction, nextApplied, dismissedStoreRef.current);
            persistNeeds(r.merged);
            addedNeeds = r.added;
          }
          if (parsed.runLog) {
            persistRunLog(parsed.runLog);
            importedLog = true;
          }
        }

        const explicitRunLogUrl = feedConfig.runLogUrl.trim();
        const baseFeedForLog = feedConfig.feedUrl.trim();
        const derivedRunLogUrl =
          !explicitRunLogUrl && baseFeedForLog && /^https?:\/\//i.test(baseFeedForLog)
            ? baseFeedForLog.replace(/[^/?#]+(?=[?#]|$)/, 'run_log.json')
            : '';
        const targetRunLogUrl =
          explicitRunLogUrl || (derivedRunLogUrl !== baseFeedForLog ? derivedRunLogUrl : '');

        if (!silent) {
          setScanProgress({
            active: true,
            step: targetRunLogUrl
              ? 'Updating run log...'
              : 'Preparing scan summary...',
            current: 2,
            total: 4,
          });
        }

        if (targetRunLogUrl) {
          const res = await fetch('/api/jobs/feed-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: targetRunLogUrl, bustCache: true }),
          });
          if (res.ok) {
            const data = await res.json();
            const incomingLog = normalizeRunLog(data, 'Scheduled Scan');
            const curTs = runLogRef.current?.updatedAt ? Date.parse(runLogRef.current.updatedAt) : 0;
            const incTs = incomingLog.updatedAt ? Date.parse(incomingLog.updatedAt) : 0;
            if (!curTs || (incTs && incTs >= curTs)) {
              persistRunLog(incomingLog);
              importedLog = true;
            }
          } else if (explicitRunLogUrl) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Could not load run log.');
          }
        }

        if (!silent) {
          setScanProgress({
            active: true,
            step: 'Checking Gmail updates...',
            current: 3,
            total: 4,
          });
        }

        // Silently pull optional gmail_updates.json generated by GitHub Actions (gmail_scan.py)
        const baseFeedUrl = (feedConfig.feedUrl || feedConfig.runLogUrl).trim();
        if (baseFeedUrl && /^https?:\/\//i.test(baseFeedUrl)) {
          try {
            const siblingUrl = baseFeedUrl.replace(/[^/?#]+(?=[?#]|$)/, 'gmail_updates.json');
            if (siblingUrl && siblingUrl !== baseFeedUrl) {
              const gRes = await fetch('/api/jobs/feed-proxy', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: siblingUrl, bustCache: true }),
              });
              if (gRes.ok) {
                const gData = await gRes.json();
                const mergedGmail = applyGmailUpdatesPayload(gData, silent);
                gmailUpdated = mergedGmail.gmailUpdated;
                gmailAdded = mergedGmail.gmailAdded;
                addedApplied += gmailAdded;
              }
            }
          } catch {
            // Optional file — ignore quietly if not yet created in the repo
          }
        }
      }

      const completedIso = new Date().toISOString();
      const nextCfg = { ...feedConfigRef.current, lastSyncedAt: completedIso };
      const hasChanges =
        addedNeeds > 0 || addedApplied > 0 || importedLog || gmailUpdated > 0 || gmailAdded > 0;
      if (!silent || hasChanges || !feedConfigRef.current.lastSyncedAt) {
        persistFeedConfig(nextCfg);
      } else {
        feedConfigRef.current = nextCfg;
        saveFeedConfig(nextCfg);
        setFeedConfig(nextCfg);
      }
      const gmailNote =
        gmailUpdated > 0 || gmailAdded > 0
          ? `, Gmail +${gmailAdded} / ${gmailUpdated} updated`
          : '';
      setFeedStatus(
        `Feed synced: +${addedNeeds} Needs Action, +${addedApplied} Applied${importedLog ? ', Run Log updated' : ''}${gmailNote}.`
      );

      if (gmailToken && !isSyncingGmail) {
        void handleScanGmail({ silent: true });
      }

      if (!silent) {
        setScanProgress({
          active: true,
          step: 'Finalizing results...',
          current: 4,
          total: 4,
        });
        setScanSummary({
          ok: true,
          completedAt: formatLocalDateTime(completedIso),
          addedNeeds,
          addedApplied: addedApplied - gmailAdded,
          gmailAdded,
          gmailUpdated,
          updatedRunLog: importedLog,
        });
      } else if (addedNeeds > 0 || addedApplied > 0 || gmailUpdated > 0) {
        notify(`Feed synced: +${addedNeeds} queued, +${addedApplied} applied${gmailNote}.`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Feed sync failed.';
      setFeedStatus(msg);
      if (!silent) {
        setScanSummary({
          ok: false,
          completedAt: formatLocalDateTime(new Date().toISOString()),
          addedNeeds: 0,
          addedApplied: 0,
          gmailAdded: 0,
          gmailUpdated: 0,
          updatedRunLog: false,
          error: msg,
        });
      }
    } finally {
      setIsSyncingFeed(false);
      if (!silent) {
        setScanProgress({ active: false, step: '', current: 0, total: 4 });
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedConfig, gmailToken, isSyncingGmail, applyGmailUpdatesPayload]);

  // Automatic background sync (no manual pull button needed):
  // Immediately pulls on load, every 60s while tab is visible, and when returning to the tab.
  useEffect(() => {
    let lastAutoPullMs = 0;
    const runSilentAutoPull = (force = false) => {
      if (isSyncingFeedRef.current) return;
      const now = Date.now();
      if (!force && now - lastAutoPullMs < 30_000) return;
      lastAutoPullMs = now;
      void handleSyncFeedNow({ silent: true });
    };

    if (!autoSyncedOnMountRef.current) {
      autoSyncedOnMountRef.current = true;
      runSilentAutoPull(true);
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        runSilentAutoPull(false);
      }
    }, 60_000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        runSilentAutoPull(false);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [handleSyncFeedNow]);

  const handleImportJsonFile = async (file: File) => {
    setFeedStatus(null);
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const parsed = parseJobsFeedPayload(raw);
      let addedNeeds = 0;
      let addedApplied = 0;
      let nextApplied = appliedRows;
      if (parsed.applied.length) {
        const r = dedupeApplied(appliedRows, parsed.applied);
        nextApplied = r.merged;
        persistApplied(r.merged);
        addedApplied = r.added;
      }
      if (parsed.needsAction.length) {
        const r = dedupeNeeds(needsRows, parsed.needsAction, nextApplied, dismissedStore);
        persistNeeds(r.merged);
        addedNeeds = r.added;
      }
      if (parsed.runLog) {
        persistRunLog({ ...parsed.runLog, sourceLabel: file.name });
      } else if (parsed.needsAction.length === 0 && parsed.applied.length === 0 && raw && typeof raw === 'object') {
        persistRunLog(normalizeRunLog(raw, file.name));
      }
      setFeedStatus(
        `Imported ${file.name}: +${addedNeeds} Needs Action, +${addedApplied} Applied${parsed.runLog ? ', Run Log updated' : ''}.`
      );
    } catch {
      setFeedStatus(`Could not parse ${file.name} as valid JSON.`);
    }
  };

  const handleImportRunLogFile = async (file: File) => {
    try {
      const raw = JSON.parse(await file.text());
      persistRunLog(normalizeRunLog(raw, file.name));
    } catch {
      // ignore invalid JSON silently
    }
  };

  const handleLoadDemo = () => {
    const demo = buildDemoDataset();
    const rN = dedupeNeeds(needsRows, demo.needsAction);
    const rA = dedupeApplied(appliedRows, demo.applied);
    persistNeeds(rN.merged);
    persistApplied(rA.merged);
    persistRunLog(demo.runLog);
    setFeedStatus('Loaded sample opportunities and run log.');
    notify('Sample dataset loaded locally.', 'success');
  };

  // Live Scan button: actually scrapes all direct web sources right now and streams
  // real-time progress + fresh results directly to the frontend queue & Run Log.
  const handleFullScan = async () => {
    if (isSyncingFeed) return;
    setIsSyncingFeed(true);
    setFeedStatus(null);
    setScanSummary(null);
    setScanProgress({
      active: true,
      step: 'Starting live multi-source web scan...',
      current: 0,
      total: 8,
    });

    try {
      const response = await fetch('/api/scan/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          greenhouseBoards: feedConfig.greenhouseBoards,
          leverBoards: feedConfig.leverBoards,
          includeKeywords: keywordRules.include,
          excludeKeywords: keywordRules.exclude,
        }),
      });

      if (!response.ok) {
        const errPayload = await response.json().catch(() => ({}));
        throw new Error(errPayload.error || `Live scan failed (HTTP ${response.status}).`);
      }
      if (!response.body) {
        throw new Error('Streaming response not supported by this browser.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload: any = null;
      let streamError = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const evt = JSON.parse(trimmed);
            if (evt.type === 'progress') {
              setScanProgress({
                active: true,
                step: String(evt.step || 'Scanning...'),
                current: Number(evt.current || 1),
                total: Number(evt.total || 7),
              });
            } else if (evt.type === 'done') {
              donePayload = evt;
            } else if (evt.type === 'error') {
              streamError = String(evt.error || 'Live scan failed.');
            }
          } catch {
            // ignore malformed chunk line
          }
        }
      }
      if (buffer.trim()) {
        try {
          const evt = JSON.parse(buffer.trim());
          if (evt.type === 'done') donePayload = evt;
          if (evt.type === 'error') streamError = String(evt.error || 'Live scan failed.');
        } catch {
          // ignore
        }
      }

      if (streamError) throw new Error(streamError);
      if (!donePayload) throw new Error('Live scan ended without returning results.');

      const incomingRaw = Array.isArray(donePayload.jobs) ? donePayload.jobs : [];
      const parsed = parseJobsFeedPayload(incomingRaw);
      const nowCheck = new Date();
      // Never accept newly scanned items that are already closed or past deadline
      const freshOpenIncoming = parsed.needsAction.filter((r) => !getNeedsRowExpiryReason(r, nowCheck));
      const freshClosedSkipped = parsed.needsAction.length - freshOpenIncoming.length;

      const { merged, added, skippedProtected } = dedupeNeeds(
        needsRowsRef.current,
        freshOpenIncoming,
        appliedRowsRef.current,
        dismissedStoreRef.current
      );

      // Step 8: Check existing Queue items (deadline + live URL open/closed status)
      // and Applied items (past interview/assessment/deadline/hackathon final date)
      setScanProgress({
        active: true,
        step: 'Checking existing Queue & Applied items for closed or past dates...',
        current: 8,
        total: 8,
      });

      let queueClosedRemoved = 0;
      let queueBrokenRemoved = 0;
      const closedRemovedRows: NeedsActionRow[] = [];
      const localOpenQueue: NeedsActionRow[] = [];

      for (const r of merged) {
        if (getNeedsRowExpiryReason(r, nowCheck)) {
          queueClosedRemoved++;
          closedRemovedRows.push(r);
        } else {
          localOpenQueue.push(r);
        }
      }

      // Live URL status check for existing & queued items (capped at 120)
      let finalQueue = localOpenQueue;
      const checkCandidates = localOpenQueue
        .map((r) => ({ id: r.id, url: resolveRowLinks(r).primaryUrl, source: r.source }))
        .filter(
          (c) =>
            c.url &&
            /^https?:\/\//i.test(c.url) &&
            !c.url.includes('news.google.com') &&
            !c.url.includes('mail.google.com') &&
            !c.url.includes('google.com/search')
        )
        .slice(0, 120);

      if (checkCandidates.length > 0) {
        const controller = new AbortController();
        const checkTimer = window.setTimeout(() => controller.abort(), 28_000);
        try {
          const checkResp = await fetch('/api/opportunities/check-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: checkCandidates }),
            signal: controller.signal,
          });
          if (checkResp.ok) {
            const checkData = (await checkResp.json()) as {
              results?: Array<{ id: string; status: 'open' | 'closed' | 'broken' | 'unknown'; reason?: string; lastDate?: string }>;
            };
            const closedIds = new Set<string>();
            const brokenIds = new Set<string>();
            const deadlineById = new Map<string, string>();
            for (const item of checkData.results || []) {
              if (item.status === 'closed') closedIds.add(item.id);
              else if (item.status === 'broken') brokenIds.add(item.id);
              else if (item.lastDate) deadlineById.set(item.id, item.lastDate);
            }
            if (closedIds.size > 0 || brokenIds.size > 0 || deadlineById.size > 0) {
              const kept: NeedsActionRow[] = [];
              for (const r of localOpenQueue) {
                if (closedIds.has(r.id)) {
                  queueClosedRemoved++;
                  closedRemovedRows.push(r);
                } else if (brokenIds.has(r.id)) {
                  queueBrokenRemoved++;
                  closedRemovedRows.push(r);
                } else {
                  const foundDl = deadlineById.get(r.id);
                  if (foundDl && r.deadlineOrPosted !== `Last date ${foundDl}`) {
                    kept.push({ ...r, deadlineOrPosted: `Last date ${foundDl}` });
                  } else {
                    kept.push(r);
                  }
                }
              }
              finalQueue = kept;
            }
          }
        } catch {
          // Non-fatal: keep queue intact if status check endpoint fails or times out
        } finally {
          window.clearTimeout(checkTimer);
        }
      }

      persistNeeds(finalQueue);

      // Record removed closed/broken queue items in dismissedStore so they stay gone
      if (closedRemovedRows.length > 0) {
        let nextDismissed = dismissedStoreRef.current;
        for (const rm of closedRemovedRows) {
          nextDismissed = recordDismissedRow(nextDismissed, rm);
        }
        dismissedStoreRef.current = nextDismissed;
        setDismissedStore(nextDismissed);
        const uid = cloudUserRef.current?.uid;
        if (uid && cloudReadyRef.current) {
          void syncDismissedDoc(uid, knownCloudIdsRef.current, nextDismissed).catch(reportCloudError);
        }
      }

      let gmailAdded = 0;
      let gmailUpdated = 0;
      if (donePayload.gmailUpdates) {
        const gRes = applyGmailUpdatesPayload(donePayload.gmailUpdates, true);
        gmailAdded = gRes.gmailAdded;
        gmailUpdated = gRes.gmailUpdated;
      }

      if (gmailTokenRef.current && !isSyncingGmail) {
        setScanProgress({
          active: true,
          step: 'Scanning Gmail for application updates...',
          current: 8,
          total: 8,
        });
        const gLive = await handleScanGmail({ silent: true });
        if (gLive.ok) {
          gmailAdded += gLive.added;
          gmailUpdated += gLive.updated;
        }
      }

      // Check existing Applied rows for passed interview/assessment/deadline/hackathon final dates
      // and clean up any legacy auto-inserted Gmail job-alert rows (e.g. "New jobs: ... and 7 more jobs")
      let appliedExpiredRemoved = 0;
      const keptApplied: AppliedRow[] = [];
      for (const r of appliedRowsRef.current) {
        const isLegacyAlertJunk =
          r.origin === 'gmail' &&
          (GMAIL_GENERIC_COMPANIES.has(normalizeCompanyForMatch(r.company)) ||
            GMAIL_ALERT_NOISE_RE.test(`${r.role || ''} ${r.lastEmailSubject || ''}`));
        if (isLegacyAlertJunk || getAppliedRowExpiryReason(r, nowCheck)) {
          appliedExpiredRemoved++;
        } else {
          keptApplied.push(r);
        }
      }
      if (appliedExpiredRemoved > 0) {
        persistApplied(keptApplied);
      }

      const completedIso = String(donePayload.updatedAt || new Date().toISOString());
      const totalQueueRemoved = queueClosedRemoved + queueBrokenRemoved;
      const cleanupParts: string[] = [];
      if (totalQueueRemoved > 0) cleanupParts.push(`${totalQueueRemoved} closed/broken removed from Queue`);
      if (appliedExpiredRemoved > 0) cleanupParts.push(`${appliedExpiredRemoved} past-dated removed from Applied`);

      if (donePayload.runLog) {
        const prevNotes = String(donePayload.runLog.notes || '');
        const normLog = normalizeRunLog(
          {
            ...donePayload.runLog,
            newlyAdded: added,
            droppedClosed:
              Number(donePayload.runLog.droppedClosed || 0) +
              freshClosedSkipped +
              queueClosedRemoved +
              appliedExpiredRemoved,
            droppedBroken: Number(donePayload.runLog.droppedBroken || 0) + queueBrokenRemoved,
            deduplicatedCount:
              Number(donePayload.runLog.deduplicatedCount || 0) + skippedProtected,
            notes: cleanupParts.length > 0 ? `${prevNotes} · ${cleanupParts.join(' · ')}` : prevNotes,
          },
          String(donePayload.runLog.sourceLabel || 'Live Scan')
        );
        persistRunLog(normLog);
      }
      persistFeedConfig({ ...feedConfigRef.current, lastSyncedAt: completedIso });

      const sourceCount = Number(donePayload.sourceCount || 0);
      const totalScanned = Number(donePayload.totalScanned || 0);
      const cleanupSuffix = cleanupParts.length > 0 ? ` · ${cleanupParts.join(', ')}.` : '.';
      setFeedStatus(
        `Live scan complete: scraped ${totalScanned} listings across ${sourceCount} sources · +${added} new open queued${cleanupSuffix}`
      );
      if (cleanupParts.length > 0) {
        notify(`Cleaned up: ${cleanupParts.join(', ')}.`, 'neutral');
      }
      setScanSummary({
        ok: true,
        completedAt: formatLocalDateTime(completedIso),
        addedNeeds: added,
        addedApplied: gmailAdded,
        gmailAdded,
        gmailUpdated,
        updatedRunLog: true,
        sourceCount,
        totalScanned,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live scan failed.';
      setFeedStatus(msg);
      setScanSummary({
        ok: false,
        completedAt: formatLocalDateTime(new Date().toISOString()),
        addedNeeds: 0,
        addedApplied: 0,
        gmailAdded: 0,
        gmailUpdated: 0,
        updatedRunLog: false,
        error: msg,
      });
    } finally {
      setIsSyncingFeed(false);
      setScanProgress({ active: false, step: '', current: 0, total: 7 });
    }
  };

  const handleDownloadExtension = async () => {
    setDownloadingExt(true);
    try {
      await downloadChromeExtensionZip();
      notify('Chrome Autofill Extension (.zip) downloaded.', 'success');
    } finally {
      setDownloadingExt(false);
    }
  };

  const tabs: Array<{ key: TabKey; label: string; shortLabel: string; count?: number }> = [
    { key: 'applied', label: 'Applied & Status', shortLabel: 'Applied', count: appliedRows.length },
    { key: 'needs', label: 'Needs Action', shortLabel: 'Queue', count: needsRows.length },
    { key: 'profile', label: 'Profile & Feed', shortLabel: 'Profile' },
    { key: 'log', label: 'Run Log', shortLabel: 'Run Log' },
  ];

  const mobileTabs: Array<{
    key: TabKey;
    label: string;
    icon: typeof Briefcase;
    count?: number;
  }> = [
    { key: 'applied', label: 'Applied', icon: Briefcase, count: appliedRows.length },
    { key: 'needs', label: 'Queue', icon: Layers, count: needsRows.length },
    { key: 'profile', label: 'Profile', icon: UserIcon },
    { key: 'log', label: 'Run Log', icon: Activity },
  ];

  const activeInterviewsAssessments = appliedRows.filter(
    (r) =>
      normalizeTrack(r.category, r.role, r.notes || '') !== 'Hackathon' &&
      (r.status === 'Interview' || r.status === 'Assessment')
  ).length;
  const lastFeedSyncText = formatLastSync(feedConfig.lastSyncedAt);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen text-[#0F172A] flex flex-col">
        {/* Responsive top navigation bar — bottom bar on mobile, compact labels on tablet, full labels on lg+ */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="w-full px-3 sm:px-5 h-13 md:h-14 flex items-center justify-between gap-2 md:gap-3 lg:gap-4">
            <div className="flex items-center gap-3 lg:gap-5 min-w-0">
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className="w-7 h-7 rounded-lg bg-[#2563EB] text-white flex items-center justify-center shadow-[0_2px_6px_rgba(37,99,235,0.32)]"
                  aria-hidden="true"
                >
                  <Compass className="w-4 h-4 stroke-[2.2]" />
                </span>
                <span className="text-[14.5px] font-bold tracking-[-0.025em] text-[#0F172A] whitespace-nowrap">
                  ApplyDesk
                </span>
              </div>

              <nav
                className="hidden md:flex items-center gap-0.5 lg:gap-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-xl p-1 min-w-0"
                aria-label="Workspace tabs"
              >
                {tabs.map((t) => {
                  const active = tab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setTab(t.key)}
                      className={`relative h-8 px-2.5 lg:px-3.5 text-[12px] lg:text-[12.5px] font-semibold rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] ${
                        active ? 'text-[#1D4ED8]' : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="header-active-tab"
                          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                          className="absolute inset-0 rounded-lg bg-white border border-[#E2E8F0] shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1 lg:gap-1.5">
                        <span className="lg:hidden">{t.shortLabel}</span>
                        <span className="hidden lg:inline">{t.label}</span>
                        {t.count !== undefined && (
                          <span
                            className={`font-mono text-[10.5px] lg:text-[11px] tabular-nums px-1.5 py-0.5 rounded-md ${
                              active
                                ? 'bg-[#EFF6FF] text-[#2563EB]'
                                : 'text-[#64748B]'
                            }`}
                          >
                            {t.count}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <PWAInstallButton />

              <button
                type="button"
                disabled={downloadingExt}
                onClick={() => void handleDownloadExtension()}
                title="Download Chrome Autofill Extension (.zip)"
                aria-label="Download Chrome Autofill Extension"
                className="h-9 md:h-8 min-w-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 text-[12px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] hover:border-[#94A3B8] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#64748B]" />
                <span className="hidden lg:inline">
                  Extension<span className="hidden xl:inline"> (.zip)</span>
                </span>
              </button>

              <AccountMenu
                user={cloudUser}
                authReady={authReady}
                isSigningIn={isSigningInGoogle}
                syncStatus={syncStatus}
                syncMessage={syncMessage}
                lastCloudSyncAt={lastCloudSyncAt}
                onSignIn={handleSignInGoogle}
                onSyncNow={handleManualCloudSync}
                onSignOut={handleSignOutGoogle}
              />
            </div>
          </div>
        </header>

        <main className="flex-1 w-full px-3 sm:px-5 pt-3.5 sm:pt-4 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-6">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {tab === 'applied' && (
                <AppliedTab
                  rows={appliedRows}
                  needsActionCount={needsRows.length}
                  onUpdateStatus={handleUpdateAppliedStatus}
                  onUpdateHackathon={handleUpdateHackathon}
                  onDeleteRow={handleDeleteApplied}
                  onAddRow={handleAddApplied}
                />
              )}

              {tab === 'needs' && (
                <NeedsActionTab
                  rows={needsRows}
                  totalApplied={appliedRows.length}
                  activeInterviewsAssessments={activeInterviewsAssessments}
                  profile={profile}
                  platforms={platforms}
                  keywordRules={keywordRules}
                  isScanning={isSyncingFeed}
                  hasFeedUrl
                  onScanNow={handleFullScan}
                  onMarkApplied={handleMarkApplied}
                  onDeleteRow={handleDeleteNeeds}
                  onUpdateRowNote={handleUpdateNeedsNote}
                  onUpdateDeadlines={handleUpdateNeedsDeadlines}
                  onDraftNote={handleDraftNote}
                  onNotify={notify}
                />
              )}

              {tab === 'profile' && (
                <ProfileFeedTab
                  profile={profile}
                  platforms={platforms}
                  feedConfig={feedConfig}
                  keywordRules={keywordRules}
                  onSaveProfile={persistProfile}
                  onSaveKeywordRules={persistKeywordRules}
                  onAddPlatformUrl={(raw) => {
                    const parsed = parsePlatformFromUrl(raw);
                    if (!parsed.ok) return parsed;
                    persistPlatforms([...platforms, parsed.link]);
                    return { ok: true };
                  }}
                  onDeletePlatform={(id) => persistPlatforms(platforms.filter((p) => p.id !== id))}
                  onSaveFeedConfig={persistFeedConfig}
                  onNotify={notify}
                />
              )}

              {tab === 'log' && (
                <RunLogTab
                  runLog={runLog}
                  geminiUsage={geminiUsage}
                  appliedCount={appliedRows.length}
                  needsActionCount={needsRows.length}
                  lastFeedSyncText={lastFeedSyncText}
                  lastSyncedAt={feedConfig.lastSyncedAt}
                  gmailLastScannedAt={gmailLastScannedAt}
                  gmailEmail={gmailEmail}
                  gmailConnected={Boolean(gmailToken)}
                  isSyncingGmail={isSyncingGmail}
                  gmailMessage={gmailMessage}
                  gmailMessageTone={gmailMessageTone}
                  onScanGmail={async () => {
                    await handleScanGmail({ silent: false });
                  }}
                  onDisconnectGmail={handleDisconnectGmail}
                  isSyncingFeed={isSyncingFeed}
                  hasFeedUrl
                  onScanNow={handleFullScan}
                  onImportRunLogFile={handleImportRunLogFile}
                  onResetGeminiCounter={() => {
                    persistUsage(resetGeminiUsage());
                    notify('Daily AI call counter reset to 0.', 'neutral');
                  }}
                  onNotify={notify}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Thumb-friendly fixed bottom tab bar on mobile (< md) */}
        <nav
          aria-label="Mobile workspace navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#E2E8F0] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-4 h-[58px]">
            {mobileTabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer active:scale-[0.97] ${
                    active ? 'text-[#2563EB]' : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {active && (
                    <span
                      className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-[#2563EB]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative inline-flex items-center justify-center">
                    <Icon className="w-[19px] h-[19px] stroke-[2]" />
                    {typeof t.count === 'number' && t.count > 0 && (
                      <span
                        className={`absolute -top-1.5 -right-3.5 min-w-[16px] h-4 px-1 rounded-full font-mono text-[9.5px] font-bold leading-none inline-flex items-center justify-center tabular-nums ${
                          active
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#E2E8F0] text-[#334155]'
                        }`}
                      >
                        {t.count > 999 ? '999+' : t.count}
                      </span>
                    )}
                  </span>
                  <span className={`text-[10.5px] leading-tight tracking-tight ${active ? 'font-bold' : 'font-medium'}`}>
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        <ScanProgressOverlay
          progress={scanProgress}
          summary={scanSummary}
          onDismissSummary={() => setScanSummary(null)}
        />
        <OfflineIndicator />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CommandCenter />
    </ErrorBoundary>
  );
}
