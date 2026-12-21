import { useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, Loader2, Mail, Plus, Search, Trash2, X } from 'lucide-react';
import {
  APP_STATUSES,
  AppStatus,
  AppliedRow,
  STATUS_BADGE_STYLES,
  sanitizeExternalUrl,
} from '../types';
import { todayIso } from '../lib/localStore';
import { KpiStrip } from './KpiStrip';

interface AppliedTabProps {
  rows: AppliedRow[];
  needsActionCount: number;
  activeKeysCount: number;
  totalKeysCount: number;
  gmailEmail: string;
  gmailConnected: boolean;
  isSyncingGmail: boolean;
  gmailMessage: string | null;
  onScanGmail: () => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
  onUpdateStatus: (id: string, status: AppStatus) => void;
  onDeleteRow: (id: string) => void;
  onAddRow: (row: Omit<AppliedRow, 'id'>) => void;
}

const INPUT_CLASS =
  'w-full px-2.5 py-1.5 text-[12px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20';

export function AppliedTab({
  rows,
  needsActionCount,
  activeKeysCount,
  totalKeysCount,
  gmailEmail,
  gmailConnected,
  isSyncingGmail,
  gmailMessage,
  onScanGmail,
  onDisconnectGmail,
  onUpdateStatus,
  onDeleteRow,
  onAddRow,
}: AppliedTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppStatus | 'All'>('All');
  const [showAdd, setShowAdd] = useState(false);

  const [source, setSource] = useState('');
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [dateApplied, setDateApplied] = useState(todayIso());
  const [status, setStatus] = useState<AppStatus>('Applied');
  const [url, setUrl] = useState('');

  const counts = useMemo(() => {
    const map: Record<string, number> = { All: rows.length };
    for (const s of APP_STATUSES) map[s] = 0;
    for (const r of rows) map[r.status] = (map[r.status] || 0) + 1;
    return map;
  }, [rows]);

  const activeInterviewsAssessments = (counts.Interview || 0) + (counts.Assessment || 0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return `${r.source} ${r.company} ${r.role} ${r.notes || ''}`.toLowerCase().includes(q);
    });
  }, [rows, search, statusFilter]);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !role.trim()) return;
    onAddRow({
      source: source.trim() || 'Manual',
      company: company.trim(),
      role: role.trim(),
      dateApplied: dateApplied || todayIso(),
      status,
      url: sanitizeExternalUrl(url),
      origin: 'manual',
    });
    setSource('');
    setCompany('');
    setRole('');
    setDateApplied(todayIso());
    setStatus('Applied');
    setUrl('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-3">
      <KpiStrip
        totalApplied={rows.length}
        activeInterviewsAssessments={activeInterviewsAssessments}
        needsActionCount={needsActionCount}
        activeKeysCount={activeKeysCount}
        totalKeysCount={totalKeysCount}
      />

      {/* Compact Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#121215] border border-white/[0.07] rounded-lg px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {(['All', ...APP_STATUSES] as Array<'All' | AppStatus>).map((st) => {
            const active = statusFilter === st;
            const dotClass = st === 'All' ? 'bg-zinc-400' : STATUS_BADGE_STYLES[st].dot;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-full border transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                  active
                    ? 'bg-[#1A1A1F] text-[#F4F4F5] border-white/[0.16]'
                    : 'bg-transparent text-[#A1A1AA] border-transparent hover:text-[#F4F4F5] hover:bg-[#1A1A1F]/70'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
                {st}
                <span className="font-mono text-[10.5px] text-[#52525B]">{counts[st] ?? 0}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter rows..."
              className="pl-8 pr-2.5 py-1 w-44 text-[12px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#F4F4F5] bg-transparent border border-white/[0.10] rounded-md hover:bg-[#1A1A1F] hover:border-white/[0.18] transition-all cursor-pointer whitespace-nowrap"
          >
            {showAdd ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            Add row
          </button>

          <button
            type="button"
            disabled={isSyncingGmail}
            onClick={() => void onScanGmail()}
            title="Optional read-only Gmail sync: last 14 days, keyword-filtered in JS, 1 batched call via Key Pool"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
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
              className="text-[11px] text-[#52525B] hover:text-[#F4F4F5] transition-colors cursor-pointer whitespace-nowrap"
              title={gmailEmail}
            >
              Disconnect
            </button>
          )}
        </div>
      </div>

      {gmailMessage && (
        <div className="px-3 py-2 bg-[#121215] border border-white/[0.07] rounded-lg text-[11.5px] font-mono text-[#A1A1AA]">
          {gmailMessage}
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAddSubmit}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-[#121215] border border-dashed border-white/[0.12] rounded-lg p-3 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Source
            </label>
            <input
              type="text"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Internshala / Direct"
              className={INPUT_CLASS}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Company / Institute *
            </label>
            <input
              type="text"
              required
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="IIT Bombay"
              className={INPUT_CLASS}
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Role / Project *
            </label>
            <input
              type="text"
              required
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="ML Research Intern"
              className={INPUT_CLASS}
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Date
            </label>
            <input
              type="date"
              value={dateApplied}
              onChange={(e) => setDateApplied(e.target.value)}
              className="w-full px-1.5 py-1.5 text-[11px] font-mono bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as AppStatus)}
              className="w-full px-1.5 py-1.5 text-[12px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20"
            >
              {APP_STATUSES.map((s) => (
                <option key={s} value={s} className="bg-[#121215]">
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Link
            </label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className={`${INPUT_CLASS} font-mono`}
            />
          </div>
          <div className="sm:col-span-1">
            <button
              type="submit"
              className="w-full px-2.5 py-1.5 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 transition-colors cursor-pointer"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* Dense Scannable Table */}
      <div className="bg-[#121215] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-235px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#121215]/90 backdrop-blur-md">
              <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-[0.06em] text-[#A1A1AA]">
                <th className="py-2 px-3 font-medium w-28">Source</th>
                <th className="py-2 px-3 font-medium">Company / Institute</th>
                <th className="py-2 px-3 font-medium">Role / Project</th>
                <th className="py-2 px-3 font-medium w-32">Date Applied</th>
                <th className="py-2 px-3 font-medium w-36">Status</th>
                <th className="py-2 px-3 font-medium w-24 text-right">Link</th>
                <th className="py-2 px-2 font-medium w-10 text-center" aria-label="Delete" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center text-[12.5px] text-[#52525B]">
                    No applications yet. Mark items applied in Needs Action, add a row manually, import jobs.json, or run optional Gmail Sync.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const href = sanitizeExternalUrl(row.url);
                  const badge = STATUS_BADGE_STYLES[row.status];
                  return (
                    <tr key={row.id} className="hover:bg-[#1A1A1F] transition-colors">
                      <td className="py-2 px-3 text-[#A1A1AA] whitespace-nowrap">{row.source}</td>
                      <td className="py-2 px-3 font-medium text-[#F4F4F5] max-w-[240px] truncate">
                        {row.company}
                      </td>
                      <td className="py-2 px-3 text-zinc-300 max-w-[360px] truncate">
                        {row.role}
                        {row.lastEmailSubject && (
                          <span
                            className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-zinc-500/15 border border-white/[0.06] text-[10px] font-mono text-[#A1A1AA]"
                            title={row.lastEmailSubject}
                          >
                            mail
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[11.5px] text-[#A1A1AA] whitespace-nowrap">
                        {row.dateApplied || '—'}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <div
                          className={`relative inline-flex items-center rounded-full border pl-2 pr-5 py-0.5 transition-colors ${badge.wrap}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full mr-1.5 shrink-0 ${badge.dot}`} aria-hidden="true" />
                          <select
                            value={row.status}
                            onChange={(e) => onUpdateStatus(row.id, e.target.value as AppStatus)}
                            aria-label={`Status for ${row.company} ${row.role}`}
                            className={`appearance-none bg-transparent text-[11px] font-medium focus:outline-none cursor-pointer pr-1 ${badge.text}`}
                          >
                            {APP_STATUSES.map((s) => (
                              <option key={s} value={s} className="text-[#F4F4F5] bg-[#121215]">
                                {s}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className={`w-3 h-3 pointer-events-none absolute right-1.5 ${badge.text} opacity-75`} />
                        </div>
                      </td>
                      <td className="py-1.5 px-3 text-right whitespace-nowrap">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#A1A1AA] border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:border-white/[0.18] hover:bg-white/[0.04] transition-all"
                          >
                            Open
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        ) : (
                          <span className="text-[#52525B] font-mono">—</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => onDeleteRow(row.id)}
                          aria-label={`Remove ${row.company} ${row.role}`}
                          className="p-1 text-[#52525B] hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-1.5 border-t border-white/[0.07] bg-[#0A0A0B]/70 text-[11px] font-mono text-[#52525B] flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>Showing {filtered.length} of {rows.length} row(s)</span>
          <span>Gmail filter: 14d · JS keyword match · 1 batched Key Pool call max</span>
        </div>
      </div>
    </div>
  );
}
