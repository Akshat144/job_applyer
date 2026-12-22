import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ExternalLink, Inbox, Plus, Search, Trash2, X } from 'lucide-react';
import {
  APP_CATEGORIES,
  APP_STATUSES,
  AppCategory,
  AppStatus,
  AppliedRow,
  CATEGORY_BADGE_STYLES,
  CATEGORY_LABELS,
  STATUS_BADGE_STYLES,
  normalizeCategory,
  sanitizeExternalUrl,
} from '../types';
import { todayIso } from '../lib/localStore';
import { DarkDropdown, DropdownOption } from './DarkDropdown';
import { KpiStrip } from './KpiStrip';

interface AppliedTabProps {
  rows: AppliedRow[];
  needsActionCount: number;
  onUpdateStatus: (id: string, status: AppStatus) => void;
  onDeleteRow: (id: string) => void;
  onAddRow: (row: Omit<AppliedRow, 'id'>) => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

const INPUT_CLASS =
  'w-full h-8 px-2.5 text-[12px] bg-[#0E0E10] border border-white/[0.09] rounded-md text-[#F4F4F5] placeholder-[#5C5C63] transition-all duration-150 focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10';

export function AppliedTab({
  rows,
  needsActionCount,
  onUpdateStatus,
  onDeleteRow,
  onAddRow,
}: AppliedTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppStatus | 'All'>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | AppCategory>('All');
  const [showAdd, setShowAdd] = useState(false);

  const [source, setSource] = useState('');
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [category, setCategory] = useState<AppCategory>('Internship');
  const [dateApplied, setDateApplied] = useState(todayIso());
  const [status, setStatus] = useState<AppStatus>('Applied');
  const [url, setUrl] = useState('');

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = { All: rows.length };
    for (const s of APP_STATUSES) map[s] = 0;
    for (const r of rows) map[r.status] = (map[r.status] || 0) + 1;
    return map;
  }, [rows]);

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = { All: rows.length };
    for (const c of APP_CATEGORIES) map[c] = 0;
    for (const r of rows) {
      const cat = normalizeCategory(r.category);
      map[cat] = (map[cat] || 0) + 1;
    }
    return map;
  }, [rows]);

  const categoryFilterOptions: Array<DropdownOption<'All' | AppCategory>> = useMemo(
    () => [
      { value: 'All', label: 'All Categories', count: categoryCounts.All },
      ...APP_CATEGORIES.map((c) => ({
        value: c,
        label: CATEGORY_LABELS[c],
        count: categoryCounts[c] ?? 0,
      })),
    ],
    [categoryCounts]
  );

  const categoryFormOptions: Array<DropdownOption<AppCategory>> = useMemo(
    () => APP_CATEGORIES.map((c) => ({ value: c, label: c })),
    []
  );

  const statusOptions: Array<DropdownOption<AppStatus>> = useMemo(
    () =>
      APP_STATUSES.map((s) => ({
        value: s,
        label: s,
        dotClass: STATUS_BADGE_STYLES[s].dot,
      })),
    []
  );

  const activeInterviewsAssessments = (statusCounts.Interview || 0) + (statusCounts.Assessment || 0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const rowCategory = normalizeCategory(r.category);
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (categoryFilter !== 'All' && rowCategory !== categoryFilter) return false;
      if (!q) return true;
      return `${r.source} ${r.company} ${r.role} ${rowCategory} ${r.notes || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [rows, search, statusFilter, categoryFilter]);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !role.trim()) return;
    onAddRow({
      source: source.trim() || 'Manual',
      company: company.trim(),
      role: role.trim(),
      category,
      dateApplied: dateApplied || todayIso(),
      status,
      url: sanitizeExternalUrl(url),
      origin: 'manual',
    });
    setSource('');
    setCompany('');
    setRole('');
    setCategory('Internship');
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
      />

      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-[#161619] border border-white/[0.07] rounded-lg px-3 py-2">
        {/* Status Filter Pills with sliding active indicator */}
        <div className="flex flex-wrap items-center gap-0.5">
          {(['All', ...APP_STATUSES] as Array<'All' | AppStatus>).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`relative h-7 px-2.5 text-[11.5px] font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap active:scale-[0.98] ${
                  active ? 'text-[#F4F4F5]' : 'text-[#8E8E93] hover:text-[#D4D4D8]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="applied-status-pill"
                    transition={{ duration: 0.18, ease: EASE }}
                    className="absolute inset-0 rounded-md bg-white/[0.08] border border-white/[0.08]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5 tabular-nums">
                  {st}
                  <span className={`font-mono text-[10.5px] ${active ? 'text-[#A1A1AA]' : 'text-[#5C5C63]'}`}>
                    {statusCounts[st] ?? 0}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Right Toolbar Controls: Search, Custom Category Dropdown, + Add row */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#5C5C63] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, role, source..."
              className="h-8 pl-8 pr-2.5 w-52 text-[12px] bg-[#0E0E10] border border-white/[0.09] rounded-md text-[#F4F4F5] placeholder-[#5C5C63] transition-all duration-150 focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10"
            />
          </div>

          <DarkDropdown
            value={categoryFilter}
            options={categoryFilterOptions}
            onChange={setCategoryFilter}
            align="right"
            ariaLabel="Filter by category"
            popoverWidthClass="min-w-[200px]"
          />

          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all duration-150 cursor-pointer whitespace-nowrap"
          >
            {showAdd ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showAdd ? 'Close' : 'Add row'}
          </button>
        </div>
      </div>

      {/* Animated + Add row Form */}
      <AnimatePresence initial={false}>
        {showAdd && (
          <motion.form
            onSubmit={handleAddSubmit}
            initial={{ opacity: 0, y: -6, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.99 }}
            transition={{ duration: 0.18, ease: EASE }}
            className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-[#161619] border border-white/[0.09] rounded-lg p-3.5 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
                Category
              </label>
              <DarkDropdown
                value={category}
                options={categoryFormOptions}
                onChange={setCategory}
                fullWidth
                ariaLabel="Select application category"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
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
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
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
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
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
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
                Status
              </label>
              <DarkDropdown
                value={status}
                options={statusOptions}
                onChange={setStatus}
                fullWidth
                align="right"
                ariaLabel="Select status"
                popoverWidthClass="min-w-[148px]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
                Date
              </label>
              <input
                type="date"
                value={dateApplied}
                onChange={(e) => setDateApplied(e.target.value)}
                className={`${INPUT_CLASS} font-mono text-[11px]`}
              />
            </div>
            <div className="sm:col-span-10">
              <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
                Link (optional)
              </label>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="w-full h-8 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all duration-150 cursor-pointer"
              >
                Save row
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Editorial Table */}
      <div className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-228px)] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-[#161619]/92 backdrop-blur-md">
              <tr className="border-b border-white/[0.07] text-[10.5px] uppercase tracking-[0.06em] text-[#8E8E93]">
                <th className="py-2.5 px-4 font-medium w-28">Source</th>
                <th className="py-2.5 px-4 font-medium">Company / Institute</th>
                <th className="py-2.5 px-4 font-medium">Role / Project</th>
                <th className="py-2.5 px-4 font-medium w-28">Category</th>
                <th className="py-2.5 px-4 font-medium w-28">Date</th>
                <th className="py-2.5 px-4 font-medium w-36">Status</th>
                <th className="py-2.5 px-4 font-medium w-20 text-right">Link</th>
                <th className="py-2.5 px-3 font-medium w-10 text-center" aria-label="Delete" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-16 px-4 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-white/[0.03] border border-white/[0.07] flex items-center justify-center text-[#5C5C63]">
                        <Inbox className="w-4 h-4 stroke-[1.5]" />
                      </div>
                      <p className="text-[12.5px] text-[#8E8E93]">
                        {rows.length === 0
                          ? 'No applications recorded yet.'
                          : 'No rows match your current filters.'}
                      </p>
                      {rows.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => setShowAdd(true)}
                          className="mt-0.5 h-8 inline-flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add first row
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSearch('');
                            setStatusFilter('All');
                            setCategoryFilter('All');
                          }}
                          className="mt-0.5 h-7 px-2.5 text-[11.5px] font-medium text-[#D4D4D8] border border-white/[0.10] rounded-md hover:bg-white/[0.05] active:scale-[0.98] transition-all cursor-pointer"
                        >
                          Reset filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const href = sanitizeExternalUrl(row.url);
                  const badge = STATUS_BADGE_STYLES[row.status];
                  const rowCat = normalizeCategory(row.category);
                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-white/[0.03] transition-colors duration-100"
                    >
                      <td className="py-2.5 px-4 text-[#8E8E93] whitespace-nowrap">{row.source}</td>
                      <td className="py-2.5 px-4 font-medium text-[#F4F4F5] max-w-[230px] truncate">
                        {row.company}
                      </td>
                      <td className="py-2.5 px-4 text-[#D4D4D8] max-w-[330px] truncate">
                        {row.role}
                        {row.lastEmailSubject && (
                          <span
                            className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10px] font-mono text-[#8E8E93]"
                            title={row.lastEmailSubject}
                          >
                            mail
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium ${CATEGORY_BADGE_STYLES[rowCat]}`}
                        >
                          {rowCat}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[11.5px] text-[#8E8E93] whitespace-nowrap">
                        {row.dateApplied || '—'}
                      </td>
                      <td className="py-1.5 px-4 whitespace-nowrap">
                        <DarkDropdown
                          value={row.status}
                          options={statusOptions}
                          onChange={(next) => onUpdateStatus(row.id, next)}
                          size="xs"
                          align="left"
                          ariaLabel={`Status for ${row.company} ${row.role}`}
                          popoverWidthClass="min-w-[144px]"
                          triggerClassName={`h-6 inline-flex items-center gap-1.5 pl-2 pr-1.5 rounded-full border text-[11px] font-medium transition-all duration-150 cursor-pointer active:scale-[0.98] ${badge.wrap} ${badge.text}`}
                        />
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-6 inline-flex items-center gap-1 px-2 text-[11px] font-medium text-[#A1A1AA] border border-white/[0.08] rounded-md hover:text-[#F4F4F5] hover:border-white/[0.16] hover:bg-white/[0.04] active:scale-[0.98] transition-all"
                          >
                            Open
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        ) : (
                          <span className="text-[#5C5C63] font-mono">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => onDeleteRow(row.id)}
                          aria-label={`Remove ${row.company} ${row.role}`}
                          className="p-1 text-[#5C5C63] hover:text-[#D4A6AC] transition-colors cursor-pointer"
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
        <div className="px-4 py-2 border-t border-white/[0.07] bg-[#0E0E10]/50 text-[11px] font-mono text-[#5C5C63] flex items-center justify-between tabular-nums">
          <span>
            {filtered.length} of {rows.length} applications
          </span>
          <span>Gmail sync &amp; key controls live in Run Log</span>
        </div>
      </div>
    </div>
  );
}
