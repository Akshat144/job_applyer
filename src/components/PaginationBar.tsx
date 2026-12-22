import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE = 20;

interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
  extraMeta?: string;
  onResetSort?: () => void;
}

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

function buildPageTokens(currentPage: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const tokens: PageToken[] = [1];

  const windowStart = Math.max(2, currentPage - 1);
  const windowEnd = Math.min(totalPages - 1, currentPage + 1);

  if (currentPage <= 4) {
    for (let p = 2; p <= Math.min(5, totalPages - 1); p++) tokens.push(p);
    if (totalPages > 6) tokens.push('ellipsis-right');
  } else if (currentPage >= totalPages - 3) {
    tokens.push('ellipsis-left');
    for (let p = Math.max(2, totalPages - 4); p <= totalPages - 1; p++) tokens.push(p);
  } else {
    tokens.push('ellipsis-left');
    for (let p = windowStart; p <= windowEnd; p++) tokens.push(p);
    tokens.push('ellipsis-right');
  }

  tokens.push(totalPages);
  return tokens;
}

export function PaginationBar({
  currentPage,
  totalItems,
  pageSize = PAGE_SIZE,
  onPageChange,
  itemLabel = 'results',
  extraMeta,
  onResetSort,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);
  const tokens = buildPageTokens(safePage, totalPages);

  return (
    <div className="px-3.5 sm:px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
      <div className="text-[11.5px] sm:text-[12px] font-mono text-[#64748B] flex flex-wrap items-center justify-center sm:justify-start gap-x-2.5 gap-y-1 tabular-nums">
        <span>
          {totalItems === 0
            ? `Showing 0 ${itemLabel}`
            : `Showing ${start}–${end} of ${totalItems} ${itemLabel}`}
          {extraMeta ? ` · ${extraMeta}` : ''}
        </span>
        {onResetSort && (
          <button
            type="button"
            onClick={onResetSort}
            className="text-[#2563EB] hover:text-[#1D4ED8] font-sans font-semibold cursor-pointer"
          >
            Reset sort
          </button>
        )}
      </div>

      {totalPages > 1 && (
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-center sm:justify-end gap-1 w-full sm:w-auto"
        >
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label="Previous page"
            className="h-9 sm:h-8 inline-flex items-center gap-0.5 sm:gap-1 px-2 sm:px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-[12px] font-semibold text-[#334155] hover:bg-[#F1F5F9] hover:border-[#94A3B8] disabled:opacity-45 disabled:hover:bg-white disabled:hover:border-[#CBD5E1] disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>

          {tokens.map((token) =>
            typeof token === 'number' ? (
              <button
                key={token}
                type="button"
                onClick={() => onPageChange(token)}
                aria-current={token === safePage ? 'page' : undefined}
                aria-label={`Page ${token}`}
                className={`h-9 min-w-[36px] sm:h-8 sm:min-w-[32px] px-2 rounded-lg border text-[12px] font-mono font-semibold tabular-nums transition-colors cursor-pointer ${
                  token === safePage
                    ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-[0_1px_2px_rgba(37,99,235,0.28)]'
                    : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF] hover:border-[#93C5FD] hover:text-[#1D4ED8]'
                }`}
              >
                {token}
              </button>
            ) : (
              <span
                key={token}
                aria-hidden="true"
                className="h-9 sm:h-8 px-1 inline-flex items-center text-[12px] font-mono text-[#94A3B8] select-none"
              >
                …
              </span>
            )
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label="Next page"
            className="h-9 sm:h-8 inline-flex items-center gap-0.5 sm:gap-1 px-2 sm:px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-[12px] font-semibold text-[#334155] hover:bg-[#F1F5F9] hover:border-[#94A3B8] disabled:opacity-45 disabled:hover:bg-white disabled:hover:border-[#CBD5E1] disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </nav>
      )}
    </div>
  );
}
