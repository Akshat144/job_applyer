import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Compass, Download } from 'lucide-react';
import {
  ApiKeyEntry,
  ApiProvider,
  AppStatus,
  AppliedRow,
  FeedConfig,
  GeminiUsageDaily,
  KeySwitchEvent,
  KeywordRules,
  NeedsActionRow,
  PROVIDER_META,
  PlatformLink,
  RunLogData,
  StudentProfile,
  extractLocation,
  formatLocalDateTime,
  formatMaskedKeyLabel,
  normalizeFingerprint,
  normalizeOpportunityUrl,
  normalizeTrack,
  sanitizeExternalUrl,
} from './types';
import type { User } from 'firebase/auth';
import {
  DismissedStore,
  buildDemoDataset,
  incrementGeminiUsage,
  loadApiKeys,
  loadApplied,
  loadDismissedStore,
  loadFeedConfig,
  loadGeminiUsage,
  loadKeySwitches,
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
  saveApiKeys,
  saveApplied,
  saveDismissedStore,
  saveFeedConfig,
  saveGeminiUsage,
  saveKeySwitches,
  saveKeywordRules,
  saveNeedsAction,
  savePlatforms,
  saveProfile,
  saveRunLog,
  todayIso,
} from './lib/localStore';
import { extractJsonObject, runWithKeyPool } from './lib/keyPoolRunner';
import { downloadChromeExtensionZip } from './lib/autofillExtension';
import {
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
import { AppliedTab } from './components/AppliedTab';
import { NeedsActionTab } from './components/NeedsActionTab';
import { ProfileFeedTab } from './components/ProfileFeedTab';
import { RunLogTab } from './components/RunLogTab';
import { ToastItem, ToastStack, ToastTone } from './components/ToastStack';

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

function CommandCenter() {
  const [tab, setTab] = useState<TabKey>('applied');

  const [profile, setProfile] = useState<StudentProfile>(() => loadProfile());
  const [appliedRows, setAppliedRows] = useState<AppliedRow[]>(() => loadApplied());
  const [needsRows, setNeedsRows] = useState<NeedsActionRow[]>(() => loadNeedsAction());
  const [platforms, setPlatforms] = useState<PlatformLink[]>(() => loadPlatforms());
  const [feedConfig, setFeedConfig] = useState<FeedConfig>(() => loadFeedConfig());
  const [runLog, setRunLog] = useState<RunLogData | null>(() => loadRunLog());
  const [geminiUsage, setGeminiUsage] = useState<GeminiUsageDaily>(() => loadGeminiUsage());
  const [apiKeys, setApiKeys] = useState<ApiKeyEntry[]>(() => loadApiKeys());
  const [keySwitches, setKeySwitches] = useState<KeySwitchEvent[]>(() => loadKeySwitches());
  const [keywordRules, setKeywordRules] = useState<KeywordRules>(() => loadKeywordRules());
  const [dismissedStore, setDismissedStore] = useState<DismissedStore>(() => loadDismissedStore());

  // Optional in-memory Gmail OAuth state (never persisted to localStorage)
  const [gmailEmail, setGmailEmail] = useState('');
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [isSyncingGmail, setIsSyncingGmail] = useState(false);
  const [gmailMessage, setGmailMessage] = useState<string | null>(null);

  // Manual search & feed sync states
  const [isSearchingFree, setIsSearchingFree] = useState(false);
  const [isSearchingGemini, setIsSearchingGemini] = useState(false);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [isSyncingFeed, setIsSyncingFeed] = useState(false);
  const [downloadingExt, setDownloadingExt] = useState(false);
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
        setNeedsRows(merged.needsRows);
        needsRowsRef.current = merged.needsRows;
        saveNeedsAction(merged.needsRows);
        setPlatforms(merged.platforms);
        platformsRef.current = merged.platforms;
        savePlatforms(merged.platforms);
        setFeedConfig(merged.feedConfig);
        feedConfigRef.current = merged.feedConfig;
        saveFeedConfig(merged.feedConfig);
        setKeywordRules(merged.keywordRules);
        keywordRulesRef.current = merged.keywordRules;
        saveKeywordRules(merged.keywordRules);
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
              feedConfigRef.current = f;
              keywordRulesRef.current = kw;
              setFeedConfig(f);
              setKeywordRules(kw);
              saveFeedConfig(f);
              saveKeywordRules(kw);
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
              needsRowsRef.current = rows;
              setNeedsRows(rows);
              saveNeedsAction(rows);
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
        setGmailToken(null);
        setGmailEmail('');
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

  const persistApiKeys = (next: ApiKeyEntry[]) => {
    // API key secrets stay strictly local in browser localStorage (never synced to cloud)
    setApiKeys(next);
    saveApiKeys(next);
  };

  const persistKeywordRules = (next: KeywordRules) => {
    keywordRulesRef.current = next;
    setKeywordRules(next);
    saveKeywordRules(next);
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
      }, 500);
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

  const appendSwitches = (events: KeySwitchEvent[]) => {
    if (!events.length) return;
    setKeySwitches((prev) => {
      const merged = [...events, ...prev].slice(0, 100);
      saveKeySwitches(merged);
      return merged;
    });
  };

  const handleAddKey = (provider: ApiProvider, secret: string, label: string, model: string) => {
    const cleanSecret = secret.trim();
    if (!cleanSecret) return;
    const count = apiKeys.filter((k) => k.provider === provider).length;
    const entry: ApiKeyEntry = {
      id: makeId('key'),
      provider,
      label: label.trim() || `${PROVIDER_META[provider].label} #${count + 1}`,
      secret: cleanSecret,
      model: model.trim(),
      enabled: true,
      status: 'active',
      cooldownUntil: null,
      lastError: '',
      requestsToday: 0,
      usageDate: todayIso(),
    };
    persistApiKeys([...apiKeys, entry]);
    notify(`Added ${entry.label} to local key pool.`, 'success');
  };

  const handleToggleKey = (id: string) => {
    const target = apiKeys.find((k) => k.id === id);
    persistApiKeys(apiKeys.map((k) => (k.id === id ? { ...k, enabled: !k.enabled } : k)));
    if (target) {
      notify(`${target.label} ${target.enabled ? 'disabled' : 'enabled'}.`, 'neutral');
    }
  };

  const handleResetKey = (id: string) => {
    const target = apiKeys.find((k) => k.id === id);
    persistApiKeys(
      apiKeys.map((k) =>
        k.id === id ? { ...k, status: 'active', cooldownUntil: null, lastError: '' } : k
      )
    );
    if (target) {
      notify(`${target.label} reset to Active.`, 'success');
    }
  };

  const handleDeleteKey = (id: string) => {
    const target = apiKeys.find((k) => k.id === id);
    persistApiKeys(apiKeys.filter((k) => k.id !== id));
    if (target) {
      notify(`Removed ${target.label}.`, 'neutral');
    }
  };

  const handleExpireCooldowns = () => {
    const now = Date.now();
    let changed = false;
    const next = apiKeys.map((k) => {
      if (k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil <= now) {
        changed = true;
        return { ...k, status: 'active' as const, cooldownUntil: null, lastError: '' };
      }
      return k;
    });
    if (changed) persistApiKeys(next);
  };

  const handleClearSwitches = () => {
    setKeySwitches([]);
    saveKeySwitches([]);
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

  const handleDeleteApplied = (id: string) => {
    persistApplied(appliedRows.filter((r) => r.id !== id));
  };

  const handleAddApplied = (row: Omit<AppliedRow, 'id'>) => {
    persistApplied([{ ...row, id: makeId('app') }, ...appliedRows]);
  };

  // Actions: Needs Action -> Mark Applied
  const handleMarkApplied = (row: NeedsActionRow) => {
    const loc = extractLocation(row).label;
    const moved: AppliedRow = {
      id: makeId('app'),
      source: row.source,
      company: row.company,
      role: row.role,
      category: normalizeTrack(row.track, row.role, row.summary || ''),
      location: loc,
      dateApplied: todayIso(),
      status: 'Applied',
      url: row.url,
      platformUrl: row.platformUrl,
      directUrl: row.directUrl,
      linkStatus: row.linkStatus,
      notes: row.tailoredNote || row.reason || '',
      origin: 'manual',
    };
    persistApplied([moved, ...appliedRows]);
    persistNeeds(needsRows.filter((r) => r.id !== row.id));
    notify(`Moved ${row.company} to Applied & Status.`, 'success');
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

  // Optional Read-Only Gmail Sync (last 14d, keyword filter in JS, 1 batched call via Browser Key Pool)
  const handleScanGmail = async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    if (!silent) setGmailMessage(null);
    let token = gmailToken;
    if (!token) {
      if (silent) return;
      try {
        const res = await connectGmail(profile.email || undefined);
        token = res.accessToken;
        setGmailToken(res.accessToken);
        setGmailEmail(res.user.email || '');
      } catch (err) {
        const msg = describeAuthError(err);
        setGmailMessage(msg);
        notify(msg, 'error');
        return;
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
        body: JSON.stringify({ skipClassify: true }),
      });
      const data = await res.json();
      if (res.status === 401) {
        setGmailToken(null);
        setGmailMessage(
          silent
            ? 'Gmail session expired — click Connect & Scan Gmail to resume auto-scans.'
            : data.error || 'Gmail session expired — click again to reconnect.'
        );
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Gmail sync failed.');

      const snippets = (Array.isArray(data.snippets) ? data.snippets : []) as Array<{
        id: string;
        sender: string;
        subject: string;
        date: string;
        snippet: string;
      }>;

      if (snippets.length === 0) {
        setGmailMessage(
          `Scanned ${data.scannedCount ?? 0} email(s) (14d) · 0 matched keywords · 0 API calls used.`
        );
        return;
      }

      const batchInput = snippets.slice(0, 25).map((m) => ({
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

      const run = await runWithKeyPool({
        keys: apiKeys,
        task: 'Gmail Sync',
        prompt,
        jsonMode: true,
      });
      persistApiKeys(run.updatedKeys);
      appendSwitches(run.switches);

      if (!run.ok) {
        setGmailMessage(run.error || 'All API keys failed while classifying Gmail snippets.');
        return;
      }

      const parsed = extractJsonObject<{
        results?: Array<{ id: string; status: string; company: string; role: string }>;
      }>(run.text, { results: [] });

      const validStatuses = new Set<AppStatus>(['Applied', 'Assessment', 'Interview', 'Offer', 'Rejected']);
      const byId = new Map((parsed.results ?? []).map((r) => [r.id, r]));

      let updatedCount = 0;
      let addedCount = 0;
      const nextRows = [...appliedRowsRef.current];

      for (const m of snippets.slice(0, 25)) {
        const cls = byId.get(m.id);
        if (!cls || cls.status === 'Ignore' || !validStatuses.has(cls.status as AppStatus)) continue;
        const status = cls.status as AppStatus;
        const company = String(cls.company || '').trim();
        const role = String(cls.role || '').trim();
        const compKey = company.toLowerCase();
        const matchIdx = compKey
          ? nextRows.findIndex(
              (r) =>
                r.company.toLowerCase().includes(compKey) ||
                compKey.includes(r.company.toLowerCase())
            )
          : -1;
        if (matchIdx >= 0) {
          nextRows[matchIdx] = {
            ...nextRows[matchIdx],
            status,
            lastEmailSubject: m.subject,
          };
          updatedCount++;
        } else {
          nextRows.unshift({
            id: `gm_${m.id}`,
            source: 'Gmail',
            company: company || m.sender.split('<')[0].trim().slice(0, 60) || 'Unknown',
            role: role || m.subject.slice(0, 90),
            dateApplied: m.date || todayIso(),
            status,
            url: '',
            origin: 'gmail',
            lastEmailSubject: m.subject,
          });
          addedCount++;
        }
      }

      if (updatedCount > 0 || addedCount > 0) persistApplied(nextRows);
      const handledBy = run.usedKey ? formatMaskedKeyLabel(run.usedKey) : 'Key Pool';
      const switchNote = run.switchCount > 0 ? ` after ${run.switchCount} switch(es)` : '';
      setGmailMessage(
        `Scanned ${data.scannedCount ?? 0} email(s) (14d) · ${data.filteredCount ?? snippets.length} matched · Updated ${updatedCount}, Added ${addedCount} · Handled by ${handledBy}${switchNote}`
      );
    } catch (err) {
      setGmailMessage(err instanceof Error ? err.message : 'Gmail scan failed.');
    } finally {
      setIsSyncingGmail(false);
    }
  };

  const handleDisconnectGmail = async () => {
    await disconnectGmail();
    setGmailToken(null);
    setGmailEmail('');
    setGmailMessage('Gmail disconnected.');
  };

  // On-demand Tailor Note / Short Answer routed through Browser Key Pool
  const handleDraftNoteWithPool = async (
    row: NeedsActionRow,
    question: string
  ): Promise<{ ok: boolean; answer?: string; meta?: string; error?: string }> => {
    const prompt = [
      'Write a concise, grounded, human-sounding short answer (90-140 words max) for a student job or summer research application form.',
      'Do NOT invent companies, metrics, grades, or projects not present in the resume/profile. No fluff or placeholders.',
      `TARGET ROLE: ${row.role} at ${row.company} (${row.track})`,
      row.summary ? `ROLE CONTEXT: ${row.summary.slice(0, 900)}` : '',
      `APPLICATION QUESTION: ${question}`,
      `CANDIDATE: ${profile.fullName || 'Applicant'} | ${profile.college} ${profile.branch} ${profile.graduationYear} | CGPA: ${profile.cgpa}`,
      `SKILLS: ${profile.skills}`,
      `LINKS: ${[profile.githubUrl, profile.linkedinUrl, profile.portfolioUrl].filter(Boolean).join(', ')}`,
      `RESUME EXCERPT:\n${(profile.resumeText || '').slice(0, 4500)}`,
    ]
      .filter(Boolean)
      .join('\n');

    const run = await runWithKeyPool({
      keys: apiKeys,
      task: 'Tailor Note',
      prompt,
      jsonMode: false,
    });
    persistApiKeys(run.updatedKeys);
    appendSwitches(run.switches);

    if (!run.ok) {
      return { ok: false, error: run.error || 'Could not generate answer with any active key.' };
    }

    const handledBy = run.usedKey ? formatMaskedKeyLabel(run.usedKey) : 'Key Pool';
    const switchNote = run.switchCount > 0 ? ` · ${run.switchCount} switch(es)` : '';
    return {
      ok: true,
      answer: run.text,
      meta: `Handled by ${handledBy}${switchNote}`,
    };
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
        notes: `0 AI calls used · ${backendExcluded} blocked on backend by exclude keywords.`,
      });

      const excNote = backendExcluded > 0 ? ` · ${backendExcluded} blocked by exclude keywords` : '';
      setSearchStatus(
        `Found ${incoming.length} roles across RemoteOK, Arbeitnow, Greenhouse, Lever (${added} new)${excNote} · 0 tokens`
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
      if (!res.ok) throw new Error(data.error || 'Gemini search failed.');
      if (data.geminiCallsUsed) {
        persistUsage(incrementGeminiUsage('search', Number(data.geminiCallsUsed)));
      }

      const incoming = (Array.isArray(data.jobs) ? data.jobs : []) as NeedsActionRow[];
      const backendExcluded = Number(data.excludedCount || 0);
      const { merged, added } = dedupeNeeds(needsRows, incoming);
      persistNeeds(merged);
      const excNote = backendExcluded > 0 ? ` · ${backendExcluded} blocked by exclude keywords` : '';
      setSearchStatus(`Web search returned ${incoming.length} roles (${added} new)${excNote} · 1 call used.`);
    } catch (err) {
      setSearchStatus(err instanceof Error ? err.message : 'Gemini web search failed.');
    } finally {
      setIsSearchingGemini(false);
    }
  };

  // Background jobs.json / run_log.json Sync (0 Gemini tokens!)
  const handleSyncFeedNow = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!feedConfig.feedUrl.trim() && !feedConfig.runLogUrl.trim()) return;
    setIsSyncingFeed(true);
    if (!silent) setFeedStatus(null);
    try {
      let addedNeeds = 0;
      let addedApplied = 0;
      let importedLog = false;

      if (feedConfig.feedUrl.trim()) {
        const res = await fetch('/api/jobs/feed-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: feedConfig.feedUrl.trim(), bustCache: !silent }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not fetch jobs.json feed.');
        const parsed = parseJobsFeedPayload(data);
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
          persistRunLog(parsed.runLog);
          importedLog = true;
        }
      }

      if (feedConfig.runLogUrl.trim()) {
        const res = await fetch('/api/jobs/feed-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: feedConfig.runLogUrl.trim(), bustCache: !silent }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not fetch run_log.json.');
        persistRunLog(normalizeRunLog(data, 'Remote run_log.json'));
        importedLog = true;
      }

      // Silently pull optional gmail_updates.json generated by Google Apps Script
      let gmailUpdated = 0;
      let gmailAdded = 0;
      const baseFeedUrl = (feedConfig.feedUrl || feedConfig.runLogUrl).trim();
      if (baseFeedUrl && /^https?:\/\//i.test(baseFeedUrl)) {
        try {
          const siblingUrl = baseFeedUrl.replace(/[^/?#]+(?=[?#]|$)/, 'gmail_updates.json');
          if (siblingUrl && siblingUrl !== baseFeedUrl) {
            const gRes = await fetch('/api/jobs/feed-proxy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: siblingUrl, bustCache: !silent }),
            });
            if (gRes.ok) {
              const gData = await gRes.json();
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
                for (const u of updates) {
                  const st = String(u?.status || '') as AppStatus;
                  if (!validStatuses.has(st)) continue;
                  const id = String(u?.id || '').trim();
                  const comp = String(u?.company || '').trim();
                  const role = String(u?.role || '').trim();
                  const subj = String(u?.lastEmailSubject || '').trim();
                  const compKey = comp.toLowerCase();

                  const byIdIdx = id ? nextRows.findIndex((r) => r.id === id) : -1;
                  const matchIdx =
                    byIdIdx >= 0
                      ? byIdIdx
                      : compKey
                        ? nextRows.findIndex(
                            (r) =>
                              r.company.toLowerCase().includes(compKey) ||
                              compKey.includes(r.company.toLowerCase())
                          )
                        : -1;
                  if (matchIdx >= 0) {
                    if (
                      nextRows[matchIdx].status !== st ||
                      (subj && nextRows[matchIdx].lastEmailSubject !== subj)
                    ) {
                      nextRows[matchIdx] = {
                        ...nextRows[matchIdx],
                        status: st,
                        lastEmailSubject: subj || nextRows[matchIdx].lastEmailSubject,
                      };
                      gmailUpdated++;
                    }
                  } else if (comp || role) {
                    nextRows.unshift({
                      id: id || makeId('gm_as'),
                      source: 'Gmail',
                      company: comp || 'Unknown',
                      role: role || subj.slice(0, 90) || 'Application Update',
                      dateApplied: String(u?.dateApplied || todayIso()).slice(0, 10),
                      status: st,
                      url: '',
                      origin: 'gmail',
                      lastEmailSubject: subj,
                    });
                    gmailAdded++;
                  }
                }
                if (gmailUpdated > 0 || gmailAdded > 0) {
                  persistApplied(nextRows);
                  addedApplied += gmailAdded;
                  const gDate = gData?.updatedAt ? formatLocalDateTime(String(gData.updatedAt)) : '';
                  setGmailMessage(
                    `Background Gmail sync${gDate ? ` (${gDate})` : ''}: Updated ${gmailUpdated}, Added ${gmailAdded}.`
                  );
                }
              }
            }
          }
        } catch {
          // Optional file — ignore quietly if not yet created in the repo
        }
      }

      persistFeedConfig({ ...feedConfig, lastSyncedAt: new Date().toISOString() });
      const gmailNote =
        gmailUpdated > 0 || gmailAdded > 0
          ? `, Gmail +${gmailAdded} / ${gmailUpdated} updated`
          : '';
      setFeedStatus(
        `Feed synced (0 Gemini tokens): +${addedNeeds} Needs Action, +${addedApplied} Applied${importedLog ? ', Run Log updated' : ''}${gmailNote}.`
      );
      if (!silent || addedNeeds > 0 || addedApplied > 0 || gmailUpdated > 0) {
        notify(`Feed synced: +${addedNeeds} queued, +${addedApplied} applied${gmailNote}.`, 'success');
      }

      // Also auto-scan Gmail quietly if a valid session is connected in this browser tab
      if (gmailToken && !isSyncingGmail) {
        void handleScanGmail({ silent: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Feed sync failed.';
      setFeedStatus(msg);
      if (!silent) notify(msg, 'error');
    } finally {
      setIsSyncingFeed(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedConfig, appliedRows, needsRows, dismissedStore, gmailToken, isSyncingGmail]);

  // Automatic feed sync on load (if stale > 5 min) and every 4 hours while open
  useEffect(() => {
    const hasFeed = Boolean(feedConfig.feedUrl.trim() || feedConfig.runLogUrl.trim());
    if (!hasFeed) return;

    const lastMs = feedConfig.lastSyncedAt ? new Date(feedConfig.lastSyncedAt).getTime() : 0;
    const isStale = !lastMs || Number.isNaN(lastMs) || Date.now() - lastMs > 5 * 60 * 1000;

    if (!autoSyncedOnMountRef.current && isStale) {
      autoSyncedOnMountRef.current = true;
      void handleSyncFeedNow({ silent: true });
    }

    const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
    const interval = window.setInterval(() => {
      void handleSyncFeedNow({ silent: true });
    }, FOUR_HOURS_MS);
    return () => window.clearInterval(interval);
  }, [feedConfig.feedUrl, feedConfig.runLogUrl, feedConfig.lastSyncedAt, handleSyncFeedNow]);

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
        `Imported ${file.name} (0 Gemini tokens): +${addedNeeds} Needs Action, +${addedApplied} Applied${parsed.runLog ? ', Run Log updated' : ''}.`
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
    setFeedStatus('Loaded sample jobs.json + run_log.json (0 Gemini tokens).');
    notify('Sample dataset loaded locally.', 'success');
  };

  const handleFullScan = async () => {
    if (!feedConfig.feedUrl.trim() && !feedConfig.runLogUrl.trim()) {
      if (gmailToken) {
        await handleScanGmail({ silent: false });
        return;
      }
      setTab('profile');
      notify('Add your jobs.json / run_log.json feed URL in Profile & Feed first.', 'warning');
      return;
    }
    await handleSyncFeedNow({ silent: false });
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

  const tabs: Array<{ key: TabKey; label: string; count?: number }> = [
    { key: 'applied', label: 'Applied & Status', count: appliedRows.length },
    { key: 'needs', label: 'Needs Action', count: needsRows.length },
    { key: 'profile', label: 'Profile & Feed' },
    { key: 'log', label: 'Run Log' },
  ];

  const activeInterviewsAssessments = appliedRows.filter(
    (r) => r.status === 'Interview' || r.status === 'Assessment'
  ).length;
  const lastFeedSyncText = formatLastSync(feedConfig.lastSyncedAt);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen text-[#0F172A] flex flex-col">
        {/* Crisp production top navigation bar — strictly 4 tabs */}
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="w-full px-3 sm:px-5 h-14 flex items-center justify-between gap-4">
            <div className="flex items-center gap-5 min-w-0 overflow-x-auto">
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
                className="flex items-center gap-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-xl p-1"
                aria-label="Workspace tabs"
              >
                {tabs.map((t) => {
                  const active = tab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setTab(t.key)}
                      className={`relative h-8 px-3.5 text-[12.5px] font-semibold rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] ${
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
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <span>{t.label}</span>
                        {t.count !== undefined && (
                          <span
                            className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded-md ${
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

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={downloadingExt}
                onClick={() => void handleDownloadExtension()}
                title="Download Chrome Autofill Extension (.zip)"
                className="h-8 inline-flex items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] hover:border-[#94A3B8] disabled:opacity-60 active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#64748B]" />
                <span className="hidden sm:inline">Extension (.zip)</span>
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

        <main className="flex-1 w-full px-3 sm:px-5 pt-4 pb-0">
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
                  hasFeedUrl={Boolean(feedConfig.feedUrl.trim() || feedConfig.runLogUrl.trim())}
                  onScanNow={handleFullScan}
                  onMarkApplied={handleMarkApplied}
                  onDeleteRow={handleDeleteNeeds}
                  onUpdateRowNote={handleUpdateNeedsNote}
                  onDraftNoteWithPool={handleDraftNoteWithPool}
                  onNotify={notify}
                />
              )}

              {tab === 'profile' && (
                <ProfileFeedTab
                  profile={profile}
                  platforms={platforms}
                  feedConfig={feedConfig}
                  keywordRules={keywordRules}
                  apiKeys={apiKeys}
                  isSyncingFeed={isSyncingFeed}
                  feedStatus={feedStatus}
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
                  onSyncFeedNow={handleSyncFeedNow}
                  onImportJsonFile={handleImportJsonFile}
                  onLoadDemo={handleLoadDemo}
                  onAddKey={handleAddKey}
                  onToggleKey={handleToggleKey}
                  onResetKey={handleResetKey}
                  onDeleteKey={handleDeleteKey}
                  onExpireCooldowns={handleExpireCooldowns}
                  onNotify={notify}
                />
              )}

              {tab === 'log' && (
                <RunLogTab
                  runLog={runLog}
                  geminiUsage={geminiUsage}
                  apiKeys={apiKeys}
                  keySwitches={keySwitches}
                  appliedCount={appliedRows.length}
                  needsActionCount={needsRows.length}
                  lastFeedSyncText={lastFeedSyncText}
                  lastSyncedAt={feedConfig.lastSyncedAt}
                  gmailEmail={gmailEmail}
                  gmailConnected={Boolean(gmailToken)}
                  isSyncingGmail={isSyncingGmail}
                  gmailMessage={gmailMessage}
                  onScanGmail={() => handleScanGmail({ silent: false })}
                  onDisconnectGmail={handleDisconnectGmail}
                  isSyncingFeed={isSyncingFeed}
                  hasFeedUrl={Boolean(feedConfig.feedUrl.trim() || feedConfig.runLogUrl.trim())}
                  onScanNow={handleFullScan}
                  onImportRunLogFile={handleImportRunLogFile}
                  onResetGeminiCounter={() => {
                    persistUsage(resetGeminiUsage());
                    persistApiKeys(
                      apiKeys.map((k) => ({ ...k, requestsToday: 0, usageDate: todayIso() }))
                    );
                    notify('Daily API counters reset to 0.', 'neutral');
                  }}
                  onClearSwitches={() => {
                    handleClearSwitches();
                    notify('Switch log cleared.', 'neutral');
                  }}
                  onAddKey={handleAddKey}
                  onToggleKey={handleToggleKey}
                  onResetKey={handleResetKey}
                  onDeleteKey={handleDeleteKey}
                  onExpireCooldowns={handleExpireCooldowns}
                  onNotify={notify}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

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
