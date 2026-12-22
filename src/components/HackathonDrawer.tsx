import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  Flag,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  HackathonStage,
  createDefaultHackathonStages,
  sanitizeHackathonStages,
} from '../types';

interface HackathonDrawerItem {
  id: string;
  title: string;
  company: string;
  source: string;
  url: string;
  stages: HackathonStage[];
  currentStage?: string;
  fetchedAt?: string;
}

interface HackathonDrawerProps {
  open: boolean;
  mode: 'applied' | 'preview';
  item: HackathonDrawerItem | null;
  onClose: () => void;
  onSaveApplied?: (patch: {
    hackathonStages: HackathonStage[];
    hackathonCurrentStage: string;
    hackathonFetchedAt?: string;
  }) => void;
  onRegisterFromPreview?: (patch: {
    hackathonStages: HackathonStage[];
    hackathonFetchedAt?: string;
  }) => void;
  onCachePreview?: (patch: {
    hackathonStages: HackathonStage[];
    hackathonFetchedAt?: string;
  }) => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

export function HackathonDrawer({
  open,
  mode,
  item,
  onClose,
  onSaveApplied,
  onRegisterFromPreview,
  onCachePreview,
}: HackathonDrawerProps) {
  const [stages, setStages] = useState<HackathonStage[]>([]);
  const [currentStage, setCurrentStage] = useState('');
  const [fetchedAt, setFetchedAt] = useState('');
  const [isFetching, setIsFetching] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    tone: 'info' | 'success' | 'warning';
  } | null>(null);

  const [newLabel, setNewLabel] = useState('');
  const [newDate, setNewDate] = useState('');
  const autoFetchedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open || !item) return;
    const initialStages =
      item.stages && item.stages.length > 0 ? sanitizeHackathonStages(item.stages) : [];
    setStages(initialStages);
    setCurrentStage(item.currentStage || initialStages[0]?.label || 'Registered');
    setFetchedAt(item.fetchedAt || '');
    setStatusMessage(null);
    setNewLabel('');
    setNewDate('');

    if (initialStages.length === 0 && item.url && autoFetchedIdRef.current !== item.id) {
      autoFetchedIdRef.current = item.id;
      void fetchDynamicStages(item, true);
    } else if (initialStages.length === 0 && mode === 'applied') {
      const defaults = createDefaultHackathonStages();
      setStages(defaults);
      setCurrentStage(defaults[0].label);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);

  const commitApplied = (
    nextStages: HackathonStage[],
    nextCurrent: string,
    nextFetchedAt?: string
  ) => {
    if (mode !== 'applied' || !onSaveApplied) return;
    onSaveApplied({
      hackathonStages: nextStages,
      hackathonCurrentStage: nextCurrent,
      hackathonFetchedAt: nextFetchedAt ?? fetchedAt,
    });
  };

  const fetchDynamicStages = async (target: HackathonDrawerItem, silentIfFallback = false) => {
    if (!target.url) {
      setStatusMessage({
        text: 'Add a hackathon URL to fetch its rounds and dates automatically.',
        tone: 'warning',
      });
      return;
    }
    setIsFetching(true);
    setStatusMessage({ text: 'Fetching live rounds and dates from hackathon page...', tone: 'info' });
    try {
      const res = await fetch('/api/hackathon/details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: target.url,
          title: target.title,
          company: target.company,
          source: target.source,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        stages?: HackathonStage[];
        source?: string;
        blocked?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || data.message || 'Could not fetch hackathon details.');
      }

      const clean = sanitizeHackathonStages(data.stages);
      const nowIso = new Date().toISOString();
      if (clean.length > 0) {
        setStages(clean);
        const keepCur =
          currentStage && clean.some((s) => s.label === currentStage)
            ? currentStage
            : clean[0].label;
        setCurrentStage(keepCur);
        setFetchedAt(nowIso);
        setStatusMessage({
          text: data.message || `Loaded ${clean.length} dynamic rounds.`,
          tone: 'success',
        });
        if (mode === 'applied') {
          commitApplied(clean, keepCur, nowIso);
        } else {
          onCachePreview?.({ hackathonStages: clean, hackathonFetchedAt: nowIso });
        }
      } else {
        setStages((prev) => {
          if (prev.length > 0) return prev;
          const defaults = createDefaultHackathonStages();
          const cur = defaults[0].label;
          setCurrentStage(cur);
          if (mode === 'applied' && !silentIfFallback) {
            commitApplied(defaults, cur, fetchedAt);
          }
          return defaults;
        });
        setStatusMessage({
          text:
            data.message ||
            'Could not find structured rounds automatically. Use the editable levels below.',
          tone: 'warning',
        });
      }
    } catch (err) {
      setStages((prev) => (prev.length > 0 ? prev : createDefaultHackathonStages()));
      setStatusMessage({
        text: err instanceof Error ? err.message : 'Unable to fetch rounds right now.',
        tone: 'warning',
      });
    } finally {
      setIsFetching(false);
    }
  };

  const handleSetCurrent = (label: string) => {
    const idx = stages.findIndex((s) => s.label === label);
    const nextStages = stages.map((s, i) => ({
      ...s,
      completed: idx >= 0 ? i < idx : Boolean(s.completed),
    }));
    setStages(nextStages);
    setCurrentStage(label);
    commitApplied(nextStages, label);
  };

  const handleToggleCompleted = (id: string) => {
    const nextStages = stages.map((s) => (s.id === id ? { ...s, completed: !s.completed } : s));
    setStages(nextStages);
    commitApplied(nextStages, currentStage);
  };

  const handleEditStage = (id: string, patch: Partial<HackathonStage>) => {
    const prevStage = stages.find((s) => s.id === id);
    const nextStages = stages.map((s) => (s.id === id ? { ...s, ...patch } : s));
    let nextCurrent = currentStage;
    if (patch.label !== undefined && prevStage && prevStage.label === currentStage) {
      nextCurrent = patch.label;
    }
    setStages(nextStages);
    setCurrentStage(nextCurrent);
    commitApplied(nextStages, nextCurrent);
  };

  const handleDeleteStage = (id: string) => {
    const nextStages = stages.filter((s) => s.id !== id);
    const nextCurrent = nextStages.some((s) => s.label === currentStage)
      ? currentStage
      : nextStages[0]?.label || 'Registered';
    setStages(nextStages);
    setCurrentStage(nextCurrent);
    commitApplied(nextStages, nextCurrent);
  };

  const handleAddStage = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    const nextStage: HackathonStage = {
      id: `stg_${Date.now().toString(36)}`,
      label: label.slice(0, 90),
      ...(newDate.trim() ? { date: newDate.trim().slice(0, 80) } : {}),
      completed: false,
    };
    const nextStages = [...stages, nextStage];
    setStages(nextStages);
    setNewLabel('');
    setNewDate('');
    const nextCurrent = currentStage || nextStage.label;
    setCurrentStage(nextCurrent);
    if (mode === 'applied') {
      commitApplied(nextStages, nextCurrent);
    } else {
      onCachePreview?.({ hackathonStages: nextStages, hackathonFetchedAt: fetchedAt });
    }
  };

  const activeIdx = stages.findIndex((s) => s.label === currentStage);
  const completedCount = stages.filter((s) => s.completed).length;

  return (
    <AnimatePresence>
      {open && item && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[2px]"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={`${item.title} rounds and dates`}
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE }}
            className="relative w-full sm:max-w-lg bg-white border-t sm:border-t-0 sm:border-l border-[#E2E8F0] rounded-t-2xl sm:rounded-none max-h-[92dvh] sm:max-h-none sm:h-full flex flex-col z-10 shadow-[0_0_50px_rgba(15,23,42,0.22)]"
          >
            <div className="sm:hidden w-10 h-1 bg-[#CBD5E1] rounded-full mx-auto mt-2.5 shrink-0" aria-hidden="true" />

            {/* Header */}
            <div className="px-5 sm:px-6 pt-4 pb-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#F5F3FF] border border-[#DDD6FE] text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6D28D9]">
                  <Trophy className="w-3 h-3" />
                  <span>{mode === 'applied' ? 'Hackathon Levels & Dates' : 'Hackathon Round Preview'}</span>
                </div>
                <h2 className="mt-2 text-[16px] font-bold text-[#0F172A] leading-snug">
                  {item.title}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-[#64748B] truncate">
                  {item.company} · {item.source}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close hackathon drawer"
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Action strip */}
            <div className="px-5 sm:px-6 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 text-[12px] text-[#475569]">
                <span className="font-semibold text-[#6D28D9]">
                  {stages.length} {stages.length === 1 ? 'stage' : 'stages'}
                </span>
                {mode === 'applied' && stages.length > 0 && (
                  <>
                    <span className="text-[#CBD5E1]">·</span>
                    <span className="tabular-nums">
                      {completedCount}/{stages.length} done
                    </span>
                  </>
                )}
                {fetchedAt && (
                  <>
                    <span className="text-[#CBD5E1]">·</span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      Synced
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {item.url && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-8 inline-flex items-center gap-1 px-2.5 text-[12px] font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F1F5F9] transition-colors"
                  >
                    <span>Open page</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  disabled={isFetching || !item.url}
                  onClick={() => void fetchDynamicStages(item)}
                  className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-semibold text-white bg-[#7C3AED] rounded-lg hover:bg-[#6D28D9] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
                >
                  {isFetching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{isFetching ? 'Fetching...' : 'Fetch levels & dates'}</span>
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
              {statusMessage && (
                <div
                  className={`px-3 py-2 rounded-lg border text-[12px] font-medium ${
                    statusMessage.tone === 'success'
                      ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
                      : statusMessage.tone === 'warning'
                        ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                        : 'bg-[#F5F3FF] border-[#DDD6FE] text-[#6D28D9]'
                  }`}
                >
                  {statusMessage.text}
                </div>
              )}

              {/* Current stage banner in Applied mode */}
              {mode === 'applied' && (
                <div className="p-3 rounded-xl bg-[#F5F3FF] border border-[#DDD6FE] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#6D28D9]">
                      Current Level
                    </div>
                    <div className="text-[14px] font-bold text-[#4C1D95] truncate">
                      {currentStage || stages[0]?.label || 'Registered'}
                    </div>
                  </div>
                  {activeIdx >= 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-white border border-[#DDD6FE] font-mono text-[11px] font-semibold text-[#6D28D9] shrink-0 tabular-nums">
                      Step {activeIdx + 1} of {stages.length}
                    </span>
                  )}
                </div>
              )}

              {/* Stages vertical timeline */}
              <div className="space-y-2.5">
                {stages.map((stage, idx) => {
                  const isCurrent = mode === 'applied' && stage.label === currentStage;
                  return (
                    <div
                      key={stage.id}
                      className={`rounded-xl border p-3 transition-colors ${
                        isCurrent
                          ? 'bg-[#F5F3FF]/70 border-[#A78BFA] shadow-[0_1px_3px_rgba(124,58,237,0.12)]'
                          : stage.completed
                            ? 'bg-[#F8FAFC] border-[#CBD5E1]'
                            : 'bg-white border-[#E2E8F0]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        {mode === 'applied' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleCompleted(stage.id)}
                            title={stage.completed ? 'Mark incomplete' : 'Mark completed'}
                            className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                              stage.completed
                                ? 'bg-[#059669] border-[#059669] text-white'
                                : isCurrent
                                  ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                                  : 'bg-white border-[#CBD5E1] text-transparent hover:border-[#7C3AED]'
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[2.6]" />
                          </button>
                        ) : (
                          <span className="mt-0.5 w-5 h-5 rounded-full bg-[#F5F3FF] border border-[#DDD6FE] text-[#6D28D9] font-mono text-[10.5px] font-bold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                        )}

                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {mode === 'applied' ? (
                              <input
                                type="text"
                                value={stage.label}
                                onChange={(e) => handleEditStage(stage.id, { label: e.target.value })}
                                aria-label={`Stage ${idx + 1} name`}
                                className="flex-1 min-w-[140px] h-7 px-2 text-[13px] font-semibold text-[#0F172A] bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-[#CBD5E1] focus:border-[#7C3AED] rounded-md focus:outline-none"
                              />
                            ) : (
                              <span className="text-[13px] font-semibold text-[#0F172A]">
                                {stage.label}
                              </span>
                            )}

                            {mode === 'applied' && (
                              <button
                                type="button"
                                onClick={() => handleSetCurrent(stage.label)}
                                className={`h-6 inline-flex items-center gap-1 px-2 rounded-full text-[10.5px] font-semibold border transition-colors cursor-pointer shrink-0 ${
                                  isCurrent
                                    ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                                    : 'bg-white border-[#DDD6FE] text-[#6D28D9] hover:bg-[#F5F3FF]'
                                }`}
                              >
                                <Flag className="w-2.5 h-2.5" />
                                <span>{isCurrent ? 'Current' : 'Set current'}</span>
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Calendar className="w-3 h-3 text-[#7C3AED] shrink-0" />
                            {mode === 'applied' ? (
                              <input
                                type="text"
                                value={stage.date || ''}
                                onChange={(e) => handleEditStage(stage.id, { date: e.target.value })}
                                placeholder="Add date or window (e.g. 20 Jan – 25 Jan 2027)"
                                aria-label={`Stage ${idx + 1} date`}
                                className="flex-1 h-6.5 px-2 text-[11.5px] font-mono text-[#475569] placeholder-[#94A3B8] bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-[#CBD5E1] focus:border-[#7C3AED] rounded-md focus:outline-none"
                              />
                            ) : (
                              <span className="text-[11.5px] font-mono text-[#475569]">
                                {stage.date || 'Date TBA'}
                              </span>
                            )}
                          </div>

                          {stage.description && (
                            <p className="text-[11.5px] text-[#64748B] leading-relaxed pl-0.5">
                              {stage.description}
                            </p>
                          )}
                        </div>

                        {mode === 'applied' && stages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteStage(stage.id)}
                            aria-label={`Remove ${stage.label}`}
                            className="p-1 text-[#94A3B8] hover:text-[#BE123C] hover:bg-[#FFF1F2] rounded-md transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add new dynamic round/level */}
              <form
                onSubmit={handleAddStage}
                className="p-3 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] space-y-2"
              >
                <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569]">
                  Add Round / Level
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="e.g. Level 3: Grand Finale"
                    className="h-8.5 px-2.5 text-[12.5px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] focus:outline-none focus:border-[#7C3AED]"
                  />
                  <input
                    type="text"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    placeholder="Date (e.g. 12 Feb 2027)"
                    className="h-8.5 px-2.5 text-[12px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] focus:outline-none focus:border-[#7C3AED]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!newLabel.trim()}
                  className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-semibold text-[#6D28D9] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg hover:bg-[#EDE9FE] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add level</span>
                </button>
              </form>
            </div>

            {/* Footer */}
            {mode === 'preview' && onRegisterFromPreview && (
              <div className="px-5 sm:px-6 py-3.5 border-t border-[#E2E8F0] bg-white pb-[calc(0.875rem+env(safe-area-inset-bottom))] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onRegisterFromPreview({
                      hackathonStages: stages.length > 0 ? stages : createDefaultHackathonStages(),
                      hackathonFetchedAt: fetchedAt || undefined,
                    });
                    onClose();
                  }}
                  className="w-full h-10 inline-flex items-center justify-center gap-1.5 px-4 text-[13px] font-semibold text-white bg-[#059669] rounded-lg hover:bg-[#047857] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Mark Registered (Move to Applied)</span>
                </button>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
