import { useRef, useState } from 'react';
import { Check, Copy, FileJson, Loader2, Mail, RotateCcw } from 'lucide-react';
import {
  ApiKeyEntry,
  ApiProvider,
  GeminiUsageDaily,
  KeySwitchEvent,
  PROVIDER_META,
  RunLogData,
  formatMaskedKeyLabel,
} from '../types';
import { KeyPoolPanel } from './KeyPoolPanel';

interface RunLogTabProps {
  runLog: RunLogData | null;
  geminiUsage: GeminiUsageDaily;
  apiKeys: ApiKeyEntry[];
  keySwitches: KeySwitchEvent[];
  appliedCount: number;
  needsActionCount: number;
  lastFeedSyncText: string;
  gmailEmail: string;
  gmailConnected: boolean;
  isSyncingGmail: boolean;
  gmailMessage: string | null;
  onScanGmail: () => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
  onImportRunLogFile: (file: File) => Promise<void>;
  onResetGeminiCounter: () => void;
  onClearSwitches: () => void;
  onAddKey: (provider: ApiProvider, secret: string, label: string, model: string) => void;
  onToggleKey: (id: string) => void;
  onResetKey: (id: string) => void;
  onDeleteKey: (id: string) => void;
  onExpireCooldowns: () => void;
  onNotify?: (message: string, tone?: 'success' | 'warning' | 'error' | 'neutral') => void;
}

export function RunLogTab({
  runLog,
  geminiUsage,
  apiKeys,
  keySwitches,
  appliedCount,
  needsActionCount,
  lastFeedSyncText,
  gmailEmail,
  gmailConnected,
  isSyncingGmail,
  gmailMessage,
  onScanGmail,
  onDisconnectGmail,
  onImportRunLogFile,
  onResetGeminiCounter,
  onClearSwitches,
  onAddKey,
  onToggleKey,
  onResetKey,
  onDeleteKey,
  onExpireCooldowns,
  onNotify,
}: RunLogTabProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);

  const platforms = runLog?.platforms ?? [];
  const totalScanned = platforms.reduce((s, p) => s + (p.scanned || 0), 0);
  const totalAutoSubmitted = platforms.reduce((s, p) => s + (p.autoSubmitted || 0), 0);
  const totalNeedsAction = platforms.reduce((s, p) => s + (p.needsAction || 0), 0);
  const totalSkipped = platforms.reduce((s, p) => s + (p.skipped || 0), 0);
  const poolCallsToday = apiKeys.reduce((s, k) => s + (k.requestsToday || 0), 0);
  const activeKeysCount = apiKeys.filter((k) => k.enabled && k.status === 'active').length;
  const coolingKeysCount = apiKeys.filter((k) => k.enabled && k.status === 'cooldown').length;

  const keyStatusDot =
    activeKeysCount > 0
      ? 'bg-[#7BB09B]'
      : coolingKeysCount > 0
        ? 'bg-[#C4A874]'
        : 'bg-[#636369]';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      await onImportRunLogFile(file);
      onNotify?.(`Imported ${file.name}.`, 'success');
    }
  };

  const buildDigestText = () => {
    const date = runLog?.runDate || geminiUsage.date;
    const lines = [
      `ApplyDesk End-of-Day Digest (${date})`,
      `------------------------------------`,
      `Total scanned: ${totalScanned}`,
      `Auto-submitted: ${totalAutoSubmitted}`,
      `Needs action (log): ${totalNeedsAction} | Active queue: ${needsActionCount}`,
      `Applied & Status total: ${appliedCount}`,
      `Skipped / blocked: ${totalSkipped}`,
      `Pool API calls today: ${poolCallsToday} (Server web search: ${geminiUsage.searchCalls})`,
      `Feed sync: ${lastFeedSyncText}`,
    ];
    if (apiKeys.length > 0) {
      lines.push('', 'API Key Pool (today):');
      for (const k of apiKeys) {
        const statusText = !k.enabled
          ? 'Disabled'
          : k.status === 'cooldown'
            ? 'Cooling down'
            : k.status === 'invalid'
              ? 'Invalid'
              : 'Active';
        lines.push(
          `- ${formatMaskedKeyLabel(k)} [${PROVIDER_META[k.provider].label}] · ${statusText} · ${k.requestsToday} req`
        );
      }
    }
    if (platforms.length > 0) {
      lines.push('', 'By platform:');
      for (const p of platforms) {
        lines.push(
          `- ${p.platform}: scanned=${p.scanned}, auto=${p.autoSubmitted}, needs_action=${p.needsAction}, skipped=${p.skipped}${p.notes ? ` (${p.notes})` : ''}`
        );
      }
    }
    if (keySwitches.length > 0) {
      lines.push('', 'Key failover switches:');
      for (const sw of keySwitches.slice(0, 15)) {
        lines.push(`- [${sw.timestamp}] ${sw.task}: ${sw.fromKey} -> ${sw.toKey} (${sw.reason})`);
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

  return (
    <div className="space-y-3">
      {/* Dedicated System & Sync Status Home */}
      <section className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-semibold text-[#F4F4F5]">System &amp; Sync Status</h2>
            <p className="text-[11px] font-mono text-[#5C5C63]">
              API keys, feed sync, call counters, and optional read-only Gmail sync
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSyncingGmail}
              onClick={() => void onScanGmail()}
              title="Optional read-only Gmail sync: last 14 days, keyword-filtered in JS, 1 batched call via Key Pool"
              className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              {isSyncingGmail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Mail className="w-3.5 h-3.5" />
              )}
              {isSyncingGmail ? 'Scanning...' : gmailConnected ? 'Scan Gmail Inbox' : 'Connect & Scan Gmail'}
            </button>

            {gmailConnected && (
              <button
                type="button"
                onClick={() => void onDisconnectGmail()}
                className="h-8 px-2.5 text-[11.5px] font-medium text-[#8E8E93] border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:bg-white/[0.04] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                title={gmailEmail}
              >
                Disconnect Gmail
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E8E93]">API Keys Active</div>
              <div className="text-[10.5px] font-mono text-[#5C5C63] truncate">
                {coolingKeysCount > 0 ? `${coolingKeysCount} cooling down` : 'Gemini → Groq → OR'}
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-[14px] font-semibold text-[#F4F4F5] tabular-nums shrink-0">
              <span className={`w-1.5 h-1.5 rounded-full ${keyStatusDot}`} aria-hidden="true" />
              {activeKeysCount}/{apiKeys.length}
            </span>
          </div>

          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E8E93]">jobs.json Feed</div>
              <div className="text-[10.5px] font-mono text-[#5C5C63] truncate">
                {lastFeedSyncText}
              </div>
            </div>
            <span className="font-mono text-[11.5px] text-[#D4D4D8] shrink-0">
              {runLog ? runLog.runDate.slice(0, 10) : 'Local'}
            </span>
          </div>

          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E8E93]">API Calls Today</div>
              <div className="text-[10.5px] font-mono text-[#5C5C63] tabular-nums">
                Pool {poolCallsToday} · Search {geminiUsage.searchCalls}
              </div>
            </div>
            <span className="font-mono text-[14px] font-semibold text-[#F4F4F5] tabular-nums shrink-0">
              {poolCallsToday + geminiUsage.searchCalls}
            </span>
          </div>

          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E8E93]">Gmail Inbox</div>
              <div className="text-[10.5px] font-mono text-[#5C5C63] truncate">
                {gmailConnected ? gmailEmail || 'Connected (read-only)' : 'Optional · not connected'}
              </div>
            </div>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10.5px] font-medium shrink-0 ${
                gmailConnected
                  ? 'bg-[#6B9E8A]/14 border-[#6B9E8A]/25 text-[#A6CFC0]'
                  : 'bg-white/[0.04] border-white/[0.08] text-[#8E8E93]'
              }`}
            >
              {gmailConnected ? 'Connected' : 'Idle'}
            </span>
          </div>
        </div>

        {gmailMessage && (
          <div className="px-4 py-2 border-t border-white/[0.07] bg-[#0E0E10]/60 text-[11.5px] font-mono text-[#A1A1AA]">
            {gmailMessage}
          </div>
        )}
      </section>

      {/* Compact Log Actions + Inline Run Stats */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#161619] border border-white/[0.07] rounded-lg px-4 py-2">
        <div className="text-[11.5px] font-mono text-[#8E8E93] tabular-nums flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Scanned <strong className="text-[#F4F4F5] font-semibold">{totalScanned}</strong>
          </span>
          <span>
            Auto <strong className="text-[#A6CFC0] font-semibold">{totalAutoSubmitted}</strong>
          </span>
          <span>
            Needs Action <strong className="text-[#D6BE93] font-semibold">{totalNeedsAction}</strong>
          </span>
          <span>
            Skipped <strong className="text-[#D4A6AC] font-semibold">{totalSkipped}</strong>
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
            className="h-8 inline-flex items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#E4E4E7] bg-transparent border border-white/[0.10] rounded-md hover:bg-white/[0.05] hover:border-white/[0.18] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5" />
            Import run_log.json
          </button>
          <button
            type="button"
            onClick={onResetGeminiCounter}
            className="h-8 inline-flex items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#8E8E93] bg-transparent border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:bg-white/[0.04] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Counter
          </button>
          <button
            type="button"
            onClick={() => void handleCopyDigest()}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
          >
            {copiedDigest ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedDigest ? 'Copied Digest' : 'Copy Digest'}
          </button>
        </div>
      </div>

      {/* Live API Key Pool Manager */}
      <KeyPoolPanel
        apiKeys={apiKeys}
        onAddKey={onAddKey}
        onToggleKey={onToggleKey}
        onResetKey={onResetKey}
        onDeleteKey={onDeleteKey}
        onExpireCooldowns={onExpireCooldowns}
        compact
      />

      {/* Key Failover / Rotation Switch Log */}
      <div className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8E8E93]">
            Key Rotation / Failover Switches
            <span className="ml-2 font-mono text-[#5C5C63] tabular-nums">{keySwitches.length}</span>
          </span>
          {keySwitches.length > 0 && (
            <button
              type="button"
              onClick={onClearSwitches}
              className="text-[11px] text-[#5C5C63] hover:text-[#F4F4F5] transition-colors cursor-pointer"
            >
              Clear log
            </button>
          )}
        </div>
        {keySwitches.length === 0 ? (
          <div className="px-4 py-7 text-center text-[12px] text-[#5C5C63]">
            No key switches recorded. Failovers triggered by HTTP 429, auth errors, or CORS/network issues will appear here.
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.05] font-mono text-[11.5px]">
            {keySwitches.map((sw, i) => (
              <li
                key={`${sw.timestamp}-${i}`}
                className="px-4 py-2 flex flex-wrap items-center gap-2.5 hover:bg-white/[0.03] transition-colors"
              >
                <span className="text-[#5C5C63] tabular-nums shrink-0">{sw.timestamp}</span>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.07] font-sans text-[10.5px] font-medium text-[#D4D4D8]">
                  {sw.task}
                </span>
                <span className="text-[#D6BE93]">{sw.fromKey}</span>
                <span className="text-[#5C5C63]" aria-hidden="true">→</span>
                <span className="text-[#F4F4F5]">{sw.toKey}</span>
                <span className="ml-auto inline-flex items-center px-2 py-0.5 rounded-full bg-[#A86B72]/14 border border-[#A86B72]/25 text-[10.5px] text-[#D4A6AC]">
                  {sw.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Per-Platform Breakdown */}
      <div className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.07] text-[11px] font-medium uppercase tracking-[0.06em] text-[#8E8E93]">
          Platform Breakdown
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#161619]/92 backdrop-blur-md">
              <tr className="border-b border-white/[0.07] text-[10.5px] uppercase tracking-[0.06em] text-[#8E8E93]">
                <th className="py-2.5 px-4 font-medium">Platform</th>
                <th className="py-2.5 px-4 font-medium text-right">Scanned</th>
                <th className="py-2.5 px-4 font-medium text-right">Auto-Submitted</th>
                <th className="py-2.5 px-4 font-medium text-right">Needs Action</th>
                <th className="py-2.5 px-4 font-medium text-right">Skipped</th>
                <th className="py-2.5 px-4 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] font-mono text-[12px] tabular-nums">
              {platforms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center font-sans text-[#5C5C63]">
                    Run &ldquo;Search Free APIs&rdquo; in Needs Action or import a run_log.json file to populate platform stats.
                  </td>
                </tr>
              ) : (
                platforms.map((p, idx) => (
                  <tr key={`${p.platform}-${idx}`} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-2 px-4 font-sans font-medium text-[#F4F4F5]">{p.platform}</td>
                    <td className="py-2 px-4 text-right text-[#D4D4D8]">{p.scanned}</td>
                    <td className="py-2 px-4 text-right text-[#A6CFC0]">{p.autoSubmitted}</td>
                    <td className="py-2 px-4 text-right text-[#D6BE93]">{p.needsAction}</td>
                    <td className="py-2 px-4 text-right text-[#D4A6AC]">{p.skipped}</td>
                    <td className="py-2 px-4 font-sans text-[12px] text-[#8E8E93]">{p.notes || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Blocked / Skipped Sites Log */}
      <div className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.07] text-[11px] font-medium uppercase tracking-[0.06em] text-[#8E8E93]">
          Skipped / Blocked Sites (429 Rate Limits, CAPTCHAs, Login Walls)
        </div>
        {!runLog?.blockedEvents?.length ? (
          <div className="px-4 py-7 text-center text-[12px] text-[#5C5C63]">
            No blocked or skipped sites logged.
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.05] font-mono text-[11.5px]">
            {runLog.blockedEvents.map((ev, i) => (
              <li
                key={`${ev.site}-${i}`}
                className="px-4 py-2 flex flex-wrap items-center gap-3 hover:bg-white/[0.03] transition-colors"
              >
                <span className="text-[#5C5C63] tabular-nums shrink-0">{ev.timestamp}</span>
                <span className="text-[#F4F4F5] font-medium">{ev.site}</span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#A86B72]/14 border border-[#A86B72]/25 text-[10.5px] text-[#D4A6AC]">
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
