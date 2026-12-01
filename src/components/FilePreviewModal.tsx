import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import type { LoadDataResponse, PaginatedPreviewResponse, PreviewTarget } from '../types';

interface FilePreviewModalProps {
  target: PreviewTarget | null;
  apiBaseUrl: string;
  loadResult: LoadDataResponse | null;
  mappingVersion: number;
  onClose: () => void;
}

export function FilePreviewModal({
  target,
  apiBaseUrl,
  loadResult,
  mappingVersion,
  onClose,
}: FilePreviewModalProps) {
  const [callStatus, setCallStatus] = useState<'all' | 'Dialed' | 'Answered'>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [preview, setPreview] = useState<PaginatedPreviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setCallStatus('all');
    setSearchInput('');
    setDebouncedSearch('');
    setPage(1);
  }, [target]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!target) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [target, onClose]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;

    const loadPreview = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          segment: target.segment,
          sourceKey: target.sourceKey,
          callStatus,
          search: debouncedSearch,
          page: String(page),
          pageSize: String(pageSize),
        });
        const res = await fetch(`${apiBaseUrl}/api/preview?${params.toString()}`);
        if (!res.ok) {
          throw new Error(`Preview failed (${res.status})`);
        }
        const data: PaginatedPreviewResponse = await res.json();
        if (!cancelled) {
          setPreview(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load preview');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    loadPreview();
    return () => {
      cancelled = true;
    };
  }, [target, apiBaseUrl, callStatus, debouncedSearch, page, pageSize, mappingVersion]);

  if (!target) return null;

  const mappedSet = new Set(preview?.mappedColumns ?? []);
  const prevMonthFile = loadResult?.files.previous_month;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <h2 id="preview-modal-title" className="text-sm font-bold text-slate-900 truncate">
              {target.title}
            </h2>
            {preview && (
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {preview.totalRows.toLocaleString()} rows · {preview.columns.length} cols
              </span>
            )}
            {mappedSet.size > 0 && (
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700">
                +{mappedSet.size} mapped {mappedSet.size === 1 ? 'column' : 'columns'} active
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Preview"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Filter / Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5">
          <div className="flex items-center gap-2">
            {target.segment === 'previous_month' ? (
              <div className="inline-flex items-center rounded-md border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setCallStatus('all');
                    setPage(1);
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    callStatus === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All ({(prevMonthFile?.rowCount ?? 0).toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCallStatus('Dialed');
                    setPage(1);
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    callStatus === 'Dialed' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Dialed ({(prevMonthFile?.dialedCount ?? 0).toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCallStatus('Answered');
                    setPage(1);
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    callStatus === 'Answered' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Answered ({(prevMonthFile?.answeredCount ?? 0).toLocaleString()})
                </button>
              </div>
            ) : (
              <span className="text-xs text-slate-600 tabular-nums">
                {preview ? `${preview.filteredRows.toLocaleString()} matching rows` : 'Loading...'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-60">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search preview..."
                aria-label="Search preview rows"
                className="w-full rounded-md border border-slate-200 bg-white py-1 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Rows per page"
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
          </div>
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-auto">
          {error ? (
            <div className="p-10 text-center text-xs text-red-700">{error}</div>
          ) : isLoading && !preview ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading sample rows...</div>
          ) : preview && preview.rows.length > 0 ? (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50">
                <tr>
                  <th className="py-2 pl-5 pr-3 font-mono text-[11px] font-semibold text-slate-400 w-12">
                    #
                  </th>
                  {preview.columns.map((col) => {
                    const isMapped = mappedSet.has(col);
                    return (
                      <th
                        key={col}
                        className={`py-2 px-3 font-semibold whitespace-nowrap ${
                          isMapped ? 'bg-blue-50/70 text-blue-800' : 'text-slate-700'
                        }`}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <span>{col}</span>
                          {isMapped && (
                            <span className="rounded bg-blue-100 px-1 py-0.5 font-mono text-[9px] font-semibold text-blue-700">
                              NEW
                            </span>
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((row, idx) => {
                  const rowNum = (preview.page - 1) * preview.pageSize + idx + 1;
                  return (
                    <tr key={rowNum} className="hover:bg-slate-50">
                      <td className="py-2 pl-5 pr-3 font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                        {rowNum}
                      </td>
                      {preview.columns.map((col) => {
                        const isMapped = mappedSet.has(col);
                        const val = row[col] ?? '';
                        return (
                          <td
                            key={col}
                            className={`py-2 px-3 font-mono text-[11px] whitespace-nowrap max-w-[260px] truncate ${
                              isMapped ? 'bg-blue-50/30 text-blue-900 font-medium' : 'text-slate-800'
                            }`}
                            title={val}
                          >
                            {val || <span className="text-slate-300">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-10 text-center text-xs text-slate-500">
              No rows found for this selection.
            </div>
          )}
        </div>

        {/* Pagination Footer */}
        {preview && preview.rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-600 tabular-nums">
            <span>
              Showing {((preview.page - 1) * preview.pageSize + 1).toLocaleString()}–
              {Math.min(preview.page * preview.pageSize, preview.filteredRows).toLocaleString()} of{' '}
              {preview.filteredRows.toLocaleString()} rows
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={preview.page <= 1 || isLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Prev</span>
              </button>
              <span className="font-mono text-[11px]">
                Page {preview.page} of {preview.totalPages}
              </span>
              <button
                type="button"
                disabled={preview.page >= preview.totalPages || isLoading}
                onClick={() => setPage((p) => Math.min(preview.totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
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
