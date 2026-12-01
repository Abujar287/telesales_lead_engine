import { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Download, Search, X } from 'lucide-react';
import type { MsisdnListId, MsisdnPreviewResponse } from '../types';

interface MsisdnViewModalProps {
  listId: MsisdnListId | null;
  title: string;
  shuffled: boolean;
  onClose: () => void;
}

export function MsisdnViewModal({
  listId,
  title,
  shuffled,
  onClose,
}: MsisdnViewModalProps) {
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [data, setData] = useState<MsisdnPreviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [copiedAll, setCopiedAll] = useState<boolean>(false);

  useEffect(() => {
    if (!listId) return;
    setSearchInput('');
    setDebouncedSearch('');
    setPage(1);
    setCopiedAll(false);
  }, [listId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!listId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listId, onClose]);

  useEffect(() => {
    if (!listId) return;
    let cancelled = false;
    const fetchSlice = async () => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams({
          listId,
          search: debouncedSearch,
          shuffled: String(shuffled),
          page: String(page),
          pageSize: String(pageSize),
        });
        const res = await fetch(`/api/msisdn-list/preview?${params.toString()}`);
        if (res.ok) {
          const json: MsisdnPreviewResponse = await res.json();
          if (!cancelled) setData(json);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    fetchSlice();
    return () => {
      cancelled = true;
    };
  }, [listId, debouncedSearch, shuffled, page, pageSize]);

  if (!listId) return null;

  const handleCopyAll = async () => {
    try {
      const res = await fetch(
        `/api/msisdn-list/export?listId=${encodeURIComponent(listId)}&shuffled=${String(shuffled)}&format=txt`
      );
      if (!res.ok) return;
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      // Clipboard blocked fallback ignored
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="msisdn-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <h2 id="msisdn-modal-title" className="text-sm font-bold text-slate-900 truncate">
              {title}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
              {listId} · {data ? `${data.totalCount.toLocaleString()} unique 11-digit MSISDNs` : 'Loading...'}
              {shuffled ? ' · Shuffled' : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close MSISDN Preview"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Search & Copy/Export Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Filter MSISDN (e.g. 017...)"
              aria-label="Filter MSISDN"
              className="w-full rounded-md border border-slate-200 bg-white py-1 pl-8 pr-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!data || data.totalCount === 0}
              onClick={handleCopyAll}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              {copiedAll ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>Copy All</span>
                </>
              )}
            </button>

            <a
              href={`/api/msisdn-list/export?listId=${encodeURIComponent(listId)}&shuffled=${String(shuffled)}&format=csv`}
              download={`${listId}.csv`}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>CSV</span>
            </a>

            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Rows per page"
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
            </select>
          </div>
        </div>

        {/* MSISDN List Body */}
        <div className="flex-1 overflow-auto">
          {isLoading && !data ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading MSISDNs...</div>
          ) : data && data.items.length > 0 ? (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 pl-5 pr-3 font-mono w-16">#</th>
                  <th className="py-2 px-3 font-semibold">Normalized 11-Digit MSISDN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((msisdn, idx) => {
                  const rowNum = (data.page - 1) * data.pageSize + idx + 1;
                  return (
                    <tr key={`${rowNum}_${msisdn}`} className="hover:bg-slate-50">
                      <td className="py-1.5 pl-5 pr-3 font-mono text-[11px] text-slate-400 tabular-nums">
                        {rowNum}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-xs font-medium text-slate-900 tabular-nums">
                        {msisdn}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-10 text-center text-xs text-slate-500">
              No MSISDNs available in this list yet. Load data on Page 1 first.
            </div>
          )}
        </div>

        {/* Pagination Footer */}
        {data && data.items.length > 0 && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-600 tabular-nums">
            <span>
              {((data.page - 1) * data.pageSize + 1).toLocaleString()}–
              {Math.min(data.page * data.pageSize, data.filteredCount).toLocaleString()} of{' '}
              {data.filteredCount.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={data.page <= 1 || isLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Prev</span>
              </button>
              <span className="font-mono text-[11px]">
                {data.page} / {data.totalPages}
              </span>
              <button
                type="button"
                disabled={data.page >= data.totalPages || isLoading}
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
