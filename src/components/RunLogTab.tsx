import { useRef, useState } from 'react';
import { Check, Copy, FileJson, RotateCcw } from 'lucide-react';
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
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#121215] border border-white/[0.07] rounded-lg px-3 py-2">
        <div className="text-[12px] font-mono text-[#A1A1AA]">
          {runLog
            ? `Run: ${runLog.runDate} · Source: ${runLog.sourceLabel}`
            : 'No run_log.json imported yet — live local API counters active'}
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
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#F4F4F5] bg-transparent border border-white/[0.10] rounded-md hover:bg-[#1A1A1F] hover:border-white/[0.18] transition-all cursor-pointer whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5" />
            Import run_log.json
          </button>
          <button
            type="button"
            onClick={onResetGeminiCounter}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#A1A1AA] bg-transparent border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:bg-[#1A1A1F] transition-all cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset API Counter
          </button>
          <button
            type="button"
            onClick={() => void handleCopyDigest()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedDigest ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedDigest ? 'Copied Digest' : 'Copy End-of-Day Digest'}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        {[
          { label: 'Total Scanned', value: totalScanned, color: 'text-[#F4F4F5]', dot: 'bg-zinc-400' },
          { label: 'Auto-Submitted', value: totalAutoSubmitted, color: 'text-emerald-400', dot: 'bg-emerald-400' },
          { label: 'Needs Action', value: totalNeedsAction, color: 'text-amber-400', dot: 'bg-amber-400' },
          { label: 'Skipped / Blocked', value: totalSkipped, color: 'text-rose-400', dot: 'bg-rose-400' },
        ].map((tile) => (
          <div
            key={tile.label}
            className="bg-[#121215] border border-white/[0.07] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-[#1A1A1F]/70 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tile.dot}`} aria-hidden="true" />
              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] truncate">
                {tile.label}
              </span>
            </div>
            <span className={`font-mono tabular-nums text-[16px] font-semibold shrink-0 ${tile.color}`}>
              {tile.value}
            </span>
          </div>
        ))}
        <div className="bg-[#121215] border border-white/[0.07] rounded-lg px-3.5 py-2.5 col-span-2 lg:col-span-1 flex items-center justify-between gap-2 hover:bg-[#1A1A1F]/70 transition-colors">
          <div className="min-w-0">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] truncate">
              API Calls Today
            </div>
            <div className="text-[10px] font-mono text-[#52525B] tabular-nums truncate">
              Pool {poolCallsToday} · Search {geminiUsage.searchCalls}
            </div>
          </div>
          <span className="font-mono tabular-nums text-[16px] font-semibold text-[#F4F4F5] shrink-0">
            {poolCallsToday + geminiUsage.searchCalls}
          </span>
        </div>
      </div>

      {/* Live API Key Pool Manager inside Run Log */}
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
      <div className="bg-[#121215] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 border-b border-white/[0.07] flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
            Key Rotation / Failover Switches
            <span className="ml-2 font-mono text-[#52525B] tabular-nums">{keySwitches.length}</span>
          </span>
          {keySwitches.length > 0 && (
            <button
              type="button"
              onClick={onClearSwitches}
              className="text-[11px] text-[#52525B] hover:text-[#F4F4F5] transition-colors cursor-pointer"
            >
              Clear log
            </button>
          )}
        </div>
        {keySwitches.length === 0 ? (
          <div className="px-3 py-6 text-center text-[12px] text-[#52525B]">
            No key switches recorded. Failovers triggered by HTTP 429, auth errors, or CORS/network issues will appear here.
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.05] font-mono text-[11.5px]">
            {keySwitches.map((sw, i) => (
              <li
                key={`${sw.timestamp}-${i}`}
                className="px-3.5 py-2 flex flex-wrap items-center gap-2.5 hover:bg-[#1A1A1F]/70 transition-colors"
              >
                <span className="text-[#52525B] tabular-nums shrink-0">{sw.timestamp}</span>
                <span className="px-2 py-0.5 rounded-full bg-zinc-500/15 border border-white/[0.06] font-sans text-[10.5px] font-medium text-zinc-300">
                  {sw.task}
                </span>
                <span className="text-amber-300">{sw.fromKey}</span>
                <span className="text-[#52525B]" aria-hidden="true">→</span>
                <span className="text-[#F4F4F5]">{sw.toKey}</span>
                <span className="ml-auto inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/25 text-[10.5px] text-rose-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" aria-hidden="true" />
                  {sw.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Per-Platform Table */}
      <div className="bg-[#121215] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 border-b border-white/[0.07] text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
          Platform Breakdown
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#121215]/90 backdrop-blur-md">
              <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-[0.06em] text-[#A1A1AA]">
                <th className="py-2 px-3.5 font-medium">Platform</th>
                <th className="py-2 px-3 font-medium text-right">Scanned</th>
                <th className="py-2 px-3 font-medium text-right">Auto-Submitted</th>
                <th className="py-2 px-3 font-medium text-right">Needs Action</th>
                <th className="py-2 px-3 font-medium text-right">Skipped / Blocked</th>
                <th className="py-2 px-3.5 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] font-mono text-[12px] tabular-nums">
              {platforms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 px-4 text-center font-sans text-[#52525B]">
                    Run &ldquo;Search Free APIs&rdquo; in Needs Action or import a run_log.json file to populate platform stats.
                  </td>
                </tr>
              ) : (
                platforms.map((p, idx) => (
                  <tr key={`${p.platform}-${idx}`} className="hover:bg-[#1A1A1F] transition-colors">
                    <td className="py-2 px-3.5 font-sans font-medium text-[#F4F4F5]">{p.platform}</td>
                    <td className="py-2 px-3 text-right text-zinc-300">{p.scanned}</td>
                    <td className="py-2 px-3 text-right text-emerald-400">{p.autoSubmitted}</td>
                    <td className="py-2 px-3 text-right text-amber-400">{p.needsAction}</td>
                    <td className="py-2 px-3 text-right text-rose-400">{p.skipped}</td>
                    <td className="py-2 px-3.5 font-sans text-[12px] text-[#A1A1AA]">{p.notes || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Blocked / Skipped Sites Log */}
      <div className="bg-[#121215] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 border-b border-white/[0.07] text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
          Skipped / Blocked Sites (429 Rate Limits, CAPTCHAs, Login Walls)
        </div>
        {!runLog?.blockedEvents?.length ? (
          <div className="px-3 py-6 text-center text-[12px] text-[#52525B]">
            No blocked or skipped sites logged.
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.05] font-mono text-[11.5px]">
            {runLog.blockedEvents.map((ev, i) => (
              <li
                key={`${ev.site}-${i}`}
                className="px-3.5 py-2 flex flex-wrap items-center gap-3 hover:bg-[#1A1A1F]/70 transition-colors"
              >
                <span className="text-[#52525B] tabular-nums shrink-0">{ev.timestamp}</span>
                <span className="text-[#F4F4F5] font-medium">{ev.site}</span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/25 text-[10.5px] text-rose-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" aria-hidden="true" />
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
