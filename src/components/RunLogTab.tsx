import { useRef, useState } from 'react';
import { Check, Clock, Compass, Copy, FileJson, Loader2, Mail, RotateCcw } from 'lucide-react';
import {
  GeminiUsageDaily,
  RunLogData,
  formatDateDMY,
  formatLocalDateTime,
} from '../types';

interface RunLogTabProps {
  runLog: RunLogData | null;
  geminiUsage: GeminiUsageDaily;
  appliedCount: number;
  needsActionCount: number;
  lastFeedSyncText: string;
  lastSyncedAt?: string;
  gmailEmail: string;
  gmailConnected: boolean;
  isSyncingGmail: boolean;
  gmailMessage: string | null;
  onScanGmail: () => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
  isSyncingFeed: boolean;
  hasFeedUrl: boolean;
  onScanNow: () => Promise<void>;
  onImportRunLogFile: (file: File) => Promise<void>;
  onResetGeminiCounter: () => void;
  onNotify?: (message: string, tone?: 'success' | 'warning' | 'error' | 'neutral') => void;
}

export function RunLogTab({
  runLog,
  geminiUsage,
  appliedCount,
  needsActionCount,
  lastFeedSyncText,
  lastSyncedAt,
  gmailEmail,
  gmailConnected,
  isSyncingGmail,
  gmailMessage,
  onScanGmail,
  onDisconnectGmail,
  isSyncingFeed,
  hasFeedUrl,
  onScanNow,
  onImportRunLogFile,
  onResetGeminiCounter,
  onNotify,
}: RunLogTabProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);

  const platforms = runLog?.platforms ?? [];
  const totalScanned =
    runLog?.totalScanned ?? platforms.reduce((s, p) => s + (p.scanned || 0), 0);
  const newlyAddedCount = runLog?.newlyAdded ?? 0;
  const droppedBrokenCount = runLog?.droppedBroken ?? 0;
  const droppedClosedCount = runLog?.droppedClosed ?? 0;
  const droppedExcludedCount = runLog?.droppedExcluded ?? 0;
  const deduplicatedCount = runLog?.deduplicatedCount ?? 0;
  const blockedAntiBotCount = runLog?.blockedByAntiBot ?? 0;
  const scannedPlatformsCount = platforms.length;
  const skippedOrBlockedList =
    runLog?.skippedOrBlocked?.length
      ? runLog.skippedOrBlocked
      : runLog?.blockedEvents ?? [];
  const totalAutoSubmitted = platforms.reduce((s, p) => s + (p.autoSubmitted || 0), 0);
  const totalNeedsAction = platforms.reduce((s, p) => s + (p.needsAction || 0), 0);
  const totalSkipped = runLog?.totalSkipped ?? platforms.reduce((s, p) => s + (p.skipped || 0), 0);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      await onImportRunLogFile(file);
      onNotify?.(`Imported ${file.name}.`, 'success');
    }
  };

  const buildDigestText = () => {
    const date = formatDateDMY(runLog?.runDate || geminiUsage.date);
    const lines = [
      `ApplyDesk End-of-Day Digest (${date})`,
      `------------------------------------`,
      `Total scanned: ${totalScanned}`,
      `Newly added: ${newlyAddedCount}`,
      `Broken / 404: ${droppedBrokenCount}`,
      `Closed / Expired: ${droppedClosedCount}`,
      `Exclude filter: ${droppedExcludedCount}`,
      `Platforms scanned: ${scannedPlatformsCount}${platforms.length ? ` (${platforms.map((p) => p.platform).join(', ')})` : ''}`,
      `Deduplicated: ${deduplicatedCount}`,
      `Blocked by anti-bot (403/429/999): ${blockedAntiBotCount}`,
      `Auto-submitted: ${totalAutoSubmitted}`,
      `Needs action (log): ${totalNeedsAction} | Active queue: ${needsActionCount}`,
      `Applied & Status total: ${appliedCount}`,
      `Skipped / blocked: ${totalSkipped}`,
      `AI calls today (server): ${geminiUsage.count}`,
      `Feed sync: ${lastFeedSyncText}`,
    ];
    if (platforms.length > 0) {
      lines.push('', 'By platform:');
      for (const p of platforms) {
        lines.push(
          `- ${p.platform}: scanned=${p.scanned}, auto=${p.autoSubmitted}, needs_action=${p.needsAction}, skipped=${p.skipped}${p.notes ? ` (${p.notes})` : ''}`
        );
      }
    }
    if (runLog?.blockedEvents?.length) {
      lines.push('', 'Blocked / skipped events:');
      for (const b of runLog.blockedEvents) {
        lines.push(`- [${b.timestamp}] ${b.site}: ${b.reason}`);
      }
    }
    return lines.join('\n');
  };

  const handleCopyDigest = async () => {
    await navigator.clipboard.writeText(buildDigestText());
    setCopiedDigest(true);
    onNotify?.('End-of-Day Digest copied to clipboard.', 'success');
    setTimeout(() => setCopiedDigest(false), 1800);
  };

  const lastScanRaw = runLog?.updatedAt || runLog?.runDate || '';
  const hasRunScan = Boolean(lastScanRaw);
  const displayRaw = lastScanRaw || lastSyncedAt || '';
  const lastScanFormatted = displayRaw ? formatLocalDateTime(displayRaw) : 'No scan recorded yet';
  const lastManualSyncFormatted = lastSyncedAt ? formatLocalDateTime(lastSyncedAt) : '';
  const sourceLabelLower = String(runLog?.sourceLabel || '').toLowerCase();
  const isAutoScan =
    hasRunScan &&
    (sourceLabelLower.includes('github actions') ||
      sourceLabelLower.includes('job_hunter') ||
      sourceLabelLower.includes('schedule') ||
      sourceLabelLower.includes('auto'));
  const scanModeLabel = displayRaw ? (isAutoScan ? '(auto)' : '(manual)') : '';
  const lastScanAgeText = (() => {
    if (!displayRaw) return '';
    const utcNorm = displayRaw.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*UTC$/i);
    const ts = new Date(utcNorm ? `${utcNorm[1]}T${utcNorm[2]}:${utcNorm[3] || '00'}Z` : displayRaw).getTime();
    if (Number.isNaN(ts)) return '';
    const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (mins < 2) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 48) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  })();

  return (
    <div className="space-y-4">
      {/* Prominent Single Last Scan Date & Time + Full Verification Counts */}
      <div className="bg-white border border-[#BFDBFE] rounded-xl shadow-[0_1px_3px_rgba(37,99,235,0.06)]">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 rounded-t-xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB] shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div
              className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0"
              title={
                lastManualSyncFormatted && hasRunScan
                  ? `Feed last pulled in app: ${lastManualSyncFormatted}`
                  : undefined
              }
            >
              <span className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#2563EB]">
                Last Scan
              </span>
              <span className="font-mono text-[13.5px] font-semibold text-[#0F172A] tabular-nums">
                {lastScanFormatted}
              </span>
              {scanModeLabel && (
                <span className="text-[12px] font-semibold text-[#475569]">
                  {scanModeLabel}
                </span>
              )}
              {lastScanAgeText && (
                <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[10.5px] font-semibold text-[#1D4ED8] tabular-nums">
                  {lastScanAgeText}
                </span>
              )}
              {runLog?.sourceLabel && (
                <span className="text-[11.5px] text-[#64748B] truncate">
                  · {runLog.sourceLabel}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isSyncingFeed}
            onClick={() => void onScanNow()}
            title={
              hasFeedUrl
                ? 'Pull latest finished Job Hunter Feed results (jobs.json, run_log.json, gmail_updates.json)'
                : 'Pull latest shared jobs & hackathons feed'
            }
            className="h-8 inline-flex items-center gap-1.5 px-3 font-sans text-[12px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_2px_rgba(37,99,235,0.28)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            <Compass className={`w-4 h-4 stroke-[2.2] ${isSyncingFeed ? 'animate-spin' : ''}`} />
            {isSyncingFeed ? 'Scanning...' : 'Scan'}
          </button>
        </div>

        {/* 7-Metric Scan Verification Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 border-t border-[#E2E8F0] bg-[#F8FAFC]/70 rounded-b-xl divide-x divide-y lg:divide-y-0 divide-[#E2E8F0]">
          {[
            { label: 'Scanned', value: totalScanned, tone: 'text-[#0F172A]' },
            { label: 'Newly Added', value: newlyAddedCount, tone: 'text-[#047857]' },
            { label: 'Broken / 404', value: droppedBrokenCount, tone: 'text-[#BE123C]' },
            { label: 'Closed / Expired', value: droppedClosedCount, tone: 'text-[#B45309]' },
            { label: 'Exclude Filter', value: droppedExcludedCount, tone: 'text-[#6D28D9]' },
            { label: 'Platforms Scanned', value: scannedPlatformsCount, tone: 'text-[#2563EB]', isPlatforms: true },
            { label: 'Anti-bot (403/429/999)', value: blockedAntiBotCount, tone: 'text-[#D97706]' },
          ].map((stat) =>
            stat.isPlatforms ? (
              <div
                key={stat.label}
                tabIndex={0}
                className="group relative px-3.5 py-2.5 flex flex-col gap-0.5 min-w-0 cursor-default focus:outline-none hover:bg-[#EFF6FF]/60 transition-colors"
              >
                <span className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[#64748B] truncate" title={stat.label}>
                  {stat.label}
                </span>
                <span className={`font-mono text-[16px] font-bold tabular-nums leading-tight underline decoration-dotted decoration-[#93C5FD] underline-offset-4 w-fit ${stat.tone}`}>
                  {stat.value}
                </span>

                {/* Floating hover popover showing scanned platforms */}
                <div
                  role="tooltip"
                  className="pointer-events-none opacity-0 invisible translate-y-1 group-hover:opacity-100 group-hover:visible group-hover:translate-y-0 group-focus:opacity-100 group-focus:visible group-focus:translate-y-0 transition-all duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-2 z-40 w-60 rounded-xl bg-[#0F172A] text-white border border-[#334155] shadow-[0_12px_32px_rgba(15,23,42,0.28)] p-3"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#94A3B8] mb-2">
                    Platforms in Previous Scan
                  </div>
                  {platforms.length === 0 ? (
                    <div className="text-[11.5px] text-[#CBD5E1]">
                      No platforms recorded yet.
                    </div>
                  ) : (
                    <ul className="space-y-1.5">
                      {platforms.map((p, idx) => (
                        <li
                          key={`${p.platform}-${idx}`}
                          className="flex items-center justify-between gap-2 text-[12px]"
                        >
                          <span className="font-medium text-white truncate">{p.platform}</span>
                          <span
                            className={`font-mono text-[11px] tabular-nums shrink-0 ${
                              p.scanned > 0 ? 'text-[#93C5FD]' : 'text-[#64748B]'
                            }`}
                          >
                            {p.scanned} scanned
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <div key={stat.label} className="px-3.5 py-2.5 flex flex-col gap-0.5 min-w-0">
                <span className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[#64748B] truncate" title={stat.label}>
                  {stat.label}
                </span>
                <span className={`font-mono text-[16px] font-bold tabular-nums leading-tight ${stat.tone}`}>
                  {stat.value}
                </span>
              </div>
            )
          )}
        </div>
      </div>

      {/* Dedicated System & Sync Status Home */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC]/60">
          <div>
            <h2 className="text-[13.5px] font-bold text-[#0F172A]">System &amp; Sync Status</h2>
            <p className="text-[11.5px] text-[#64748B]">
              Powered by GitHub Secrets &amp; server environment (no API keys stored on this website)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSyncingGmail}
              onClick={() => void onScanGmail()}
              title="Optional one-time browser scan (Google tokens expire after ~1 hour). Automatic Gmail scanning runs inside GitHub Actions via gmail_updates.json."
              className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              {isSyncingGmail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Mail className="w-3.5 h-3.5" />
              )}
              {isSyncingGmail ? 'Scanning...' : 'Manual Gmail Scan'}
            </button>

            {gmailConnected && (
              <button
                type="button"
                onClick={() => void onDisconnectGmail()}
                className="h-9 px-3 text-[12px] font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-lg hover:text-[#BE123C] hover:border-[#FECDD3] hover:bg-[#FFF1F2] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                title={gmailEmail}
              >
                Disconnect Gmail
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
          <div className="px-4 py-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-[#475569]">jobs.json Feed</div>
              <div className="text-[11px] font-mono text-[#64748B] truncate">
                {lastFeedSyncText}
              </div>
            </div>
            <span className="font-mono text-[12px] font-semibold text-[#334155] shrink-0">
              {runLog ? formatDateDMY(runLog.runDate) : 'Built-in'}
            </span>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-[#475569]">AI Calls Today</div>
              <div className="text-[11px] font-mono text-[#64748B] tabular-nums">
                Managed via GitHub/Server Secrets
              </div>
            </div>
            <span className="font-mono text-[15px] font-semibold text-[#2563EB] tabular-nums shrink-0">
              {geminiUsage.count}
            </span>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-[#475569]">Gmail Inbox</div>
              <div className="text-[11px] font-mono text-[#64748B] truncate">
                {gmailConnected
                  ? gmailEmail || 'Browser session active'
                  : 'Auto via GitHub Actions'}
              </div>
            </div>
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold shrink-0 ${
                gmailConnected
                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
                  : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
              }`}
            >
              {gmailConnected ? 'Connected' : 'Background'}
            </span>
          </div>
        </div>

        {gmailMessage && (
          <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#EFF6FF] text-[12px] font-medium text-[#1E40AF]">
            {gmailMessage}
          </div>
        )}
      </section>

      {/* Compact Log Actions + Inline Run Stats */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white border border-[#E2E8F0] rounded-xl px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="text-[12px] font-mono text-[#64748B] tabular-nums flex flex-wrap items-center gap-x-5 gap-y-1">
          <span>
            Scanned <strong className="text-[#0F172A] font-semibold">{totalScanned}</strong>
          </span>
          <span>
            Auto <strong className="text-[#047857] font-semibold">{totalAutoSubmitted}</strong>
          </span>
          <span>
            Needs Action <strong className="text-[#B45309] font-semibold">{totalNeedsAction}</strong>
          </span>
          <span>
            Skipped <strong className="text-[#BE123C] font-semibold">{totalSkipped}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="h-8.5 inline-flex items-center gap-1.5 px-3 text-[12px] font-semibold text-[#334155] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] hover:border-[#94A3B8] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5 text-[#2563EB]" />
            Import run_log.json
          </button>
          <button
            type="button"
            onClick={onResetGeminiCounter}
            className="h-8.5 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#64748B] bg-white border border-[#E2E8F0] rounded-lg hover:text-[#0F172A] hover:bg-[#F8FAFC] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Counter
          </button>
          <button
            type="button"
            onClick={() => void handleCopyDigest()}
            className="h-8.5 inline-flex items-center gap-1.5 px-3.5 text-[12px] font-semibold text-white bg-[#059669] rounded-lg shadow-[0_1px_2px_rgba(5,150,105,0.28)] hover:bg-[#047857] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            {copiedDigest ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedDigest ? 'Copied Digest' : 'Copy Digest'}
          </button>
        </div>
      </div>

      {/* Per-Platform Breakdown */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/60 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569]">
          Platform Breakdown
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC]/95 backdrop-blur-md">
              <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-[0.05em] text-[#64748B]">
                <th className="py-2.5 px-4 font-semibold">Platform</th>
                <th className="py-2.5 px-4 font-semibold text-right">Scanned</th>
                <th className="py-2.5 px-4 font-semibold text-right">Auto-Submitted</th>
                <th className="py-2.5 px-4 font-semibold text-right">Needs Action</th>
                <th className="py-2.5 px-4 font-semibold text-right">Skipped</th>
                <th className="py-2.5 px-4 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] font-mono text-[12px] tabular-nums">
              {platforms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center font-sans text-[#64748B]">
                    Click Scan to pull the latest GitHub Actions run log or import a run_log.json file.
                  </td>
                </tr>
              ) : (
                platforms.map((p, idx) => (
                  <tr key={`${p.platform}-${idx}`} className="hover:bg-[#F8FAFC] transition-colors">
                    <td className="py-2.5 px-4 font-sans font-semibold text-[#0F172A]">{p.platform}</td>
                    <td className="py-2.5 px-4 text-right text-[#334155]">{p.scanned}</td>
                    <td className="py-2.5 px-4 text-right text-[#047857] font-semibold">{p.autoSubmitted}</td>
                    <td className="py-2.5 px-4 text-right text-[#B45309] font-semibold">{p.needsAction}</td>
                    <td className="py-2.5 px-4 text-right text-[#BE123C] font-semibold">{p.skipped}</td>
                    <td className="py-2.5 px-4 font-sans text-[12px] text-[#64748B]">{p.notes || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Blocked / Skipped Sites Log */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/60 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569] flex items-center justify-between gap-2">
          <span>Skipped / Blocked Sites (403 / 429 / 999 Anti-bot, CAPTCHAs, Login Walls)</span>
          <span className="font-mono text-[#64748B] tabular-nums">{skippedOrBlockedList.length}</span>
        </div>
        {skippedOrBlockedList.length === 0 ? (
          <div className="px-4 py-7 text-center text-[12.5px] text-[#64748B]">
            No blocked or skipped sites logged.
          </div>
        ) : (
          <ul className="divide-y divide-[#F1F5F9] font-mono text-[12px] max-h-80 overflow-y-auto">
            {skippedOrBlockedList.map((ev, i) => (
              <li
                key={`${ev.site}-${i}`}
                className="px-4 py-2.5 flex flex-wrap items-center gap-2.5 hover:bg-[#F8FAFC] transition-colors"
              >
                <span className="text-[#64748B] tabular-nums shrink-0">{formatLocalDateTime(ev.timestamp)}</span>
                <span className="text-[#0F172A] font-semibold">{ev.site}</span>
                {typeof ev.statusCode === 'number' && ev.statusCode > 0 && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[10.5px] font-semibold text-[#B45309] tabular-nums">
                    {ev.statusCode}
                  </span>
                )}
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFF1F2] border border-[#FECDD3] text-[11px] font-medium text-[#BE123C]">
                  {ev.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
