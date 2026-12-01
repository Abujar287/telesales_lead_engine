import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Search,
} from 'lucide-react';
import { PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type {
  LoadDataResponse,
  PaginatedPreviewResponse,
  SegmentId,
} from '../types';

interface SegmentDataViewProps {
  segment: SegmentId;
  apiBaseUrl: string;
  loadResult: LoadDataResponse | null;
  onRunLoad: () => void;
  onOpenSettings: () => void;
}

export function SegmentDataView({
  segment,
  apiBaseUrl,
  loadResult,
  onRunLoad,
  onOpenSettings,
}: SegmentDataViewProps) {
  const segmentInfo = SEGMENTS.find((s) => s.id === segment)!;
  const segmentDefs = PATH_DEFINITIONS.filter((d) => d.segment === segment);

  const [sourceKey, setSourceKey] = useState<string>('all');
  const [callStatus, setCallStatus] = useState<'all' | 'Dialed' | 'Answered'>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [preview, setPreview] = useState<PaginatedPreviewResponse | null>(null);
  const [isFetchingPreview, setIsFetchingPreview] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Reset filters when switching segments
  useEffect(() => {
    setSourceKey(segmentDefs.length === 1 ? segmentDefs[0].key : 'all');
    setCallStatus('all');
    setSearchInput('');
    setDebouncedSearch('');
    setPage(1);
  }, [segment]);

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!loadResult) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    const fetchPreview = async () => {
      setIsFetchingPreview(true);
      setPreviewError(null);
      try {
        const params = new URLSearchParams({
          segment,
          sourceKey,
          callStatus,
          search: debouncedSearch,
          page: String(page),
          pageSize: String(pageSize),
        });
        const res = await fetch(`${apiBaseUrl}/api/preview?${params.toString()}`);
        if (!res.ok) {
          throw new Error(`Preview request failed (${res.status})`);
        }
        const data: PaginatedPreviewResponse = await res.json();
        if (!cancelled) {
          setPreview(data);
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : 'Unable to load preview rows');
        }
      } finally {
        if (!cancelled) {
          setIsFetchingPreview(false);
        }
      }
    };

    fetchPreview();
    return () => {
      cancelled = true;
    };
  }, [segment, apiBaseUrl, sourceKey, callStatus, debouncedSearch, page, pageSize, loadResult]);

  if (!loadResult) {
    return (
      <div className="bg-white rounded-b-lg p-10 text-center">
        <h2 className="text-sm font-semibold text-slate-900">{segmentInfo.title}</h2>
        <p className="mt-1 text-xs text-slate-600 max-w-md mx-auto">
          No data has been loaded yet. Run the pipeline to parse files in this segment and inspect records.
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={onRunLoad}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Run & Load All Data
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Configure File Paths
          </button>
        </div>
      </div>
    );
  }

  const prevMonthFile = loadResult.files.previous_month;

  return (
    <div className="bg-white rounded-b-lg">
      {/* File-wise Breakdown Strip */}
      <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50/60">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{segmentInfo.title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{segmentInfo.description}</p>
          </div>
          {segment === 'system_excludes' && (
            <div className="text-xs text-slate-700 tabular-nums">
              <span className="font-semibold text-slate-900">
                {loadResult.summary.systemExcludeUniqueCount.toLocaleString()}
              </span>{' '}
              unique numbers across {loadResult.summary.systemExcludeRawTotal.toLocaleString()} raw rows
            </div>
          )}
        </div>

        {/* Source filter buttons */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {segmentDefs.length > 1 && (
            <button
              type="button"
              onClick={() => {
                setSourceKey('all');
                setPage(1);
              }}
              className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                sourceKey === 'all'
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>All Sources</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                {segmentDefs
                  .reduce((sum, d) => sum + (loadResult.files[d.key]?.rowCount ?? 0), 0)
                  .toLocaleString()}
              </span>
            </button>
          )}

          {segmentDefs.map((def) => {
            const fileRes = loadResult.files[def.key];
            const isSelected = sourceKey === def.key;
            const isOk = fileRes?.status === 'success';
            const isSkipped = fileRes?.status === 'skipped';
            return (
              <button
                key={def.key}
                type="button"
                onClick={() => {
                  setSourceKey(def.key);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors whitespace-nowrap ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50 text-blue-700 font-medium'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title={
                  isSkipped
                    ? 'Not selected for processing'
                    : fileRes?.error || fileRes?.path
                }
              >
                {isOk ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : isSkipped ? (
                  <span className="h-2 w-2 rounded-full bg-slate-300 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-3.5 w-3.5 text-red-600 shrink-0" aria-hidden="true" />
                )}
                <span className="font-mono text-[11px]">{def.key}</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {isSkipped
                    ? 'Skipped'
                    : fileRes
                    ? `${fileRes.rowCount.toLocaleString()} · ${fileRes.loadTimeMs}ms`
                    : '0'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Controls Bar: Call Status Filter (Previous Month) + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <div className="flex items-center gap-3">
          {segment === 'previous_month' ? (
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
              role="group"
              aria-label="Filter by Call Status"
            >
              <button
                type="button"
                onClick={() => {
                  setCallStatus('all');
                  setPage(1);
                }}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  callStatus === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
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
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  callStatus === 'Dialed'
                    ? 'bg-white text-amber-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Dialed · Sheet1 ({(prevMonthFile?.dialedCount ?? 0).toLocaleString()})
              </button>
              <button
                type="button"
                onClick={() => {
                  setCallStatus('Answered');
                  setPage(1);
                }}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  callStatus === 'Answered'
                    ? 'bg-white text-emerald-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Answered · Sheet2 ({(prevMonthFile?.answeredCount ?? 0).toLocaleString()})
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-600 tabular-nums">
              {preview
                ? `${preview.filteredRows.toLocaleString()} matching records`
                : 'Loading records...'}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search rows..."
              aria-label="Search rows"
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            aria-label="Rows per page"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </select>
        </div>
      </div>

      {/* Table or Error / Empty State */}
      {previewError ? (
        <div className="p-8 text-center text-xs text-red-700">
          {previewError}
        </div>
      ) : preview && preview.rows.length > 0 ? (
        <>
          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 pl-5 pr-3 font-mono text-[11px] font-semibold text-slate-500 whitespace-nowrap w-12">
                    #
                  </th>
                  {preview.columns.map((col) => (
                    <th
                      key={col}
                      className="py-2.5 px-3 font-semibold text-slate-700 whitespace-nowrap"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((row, idx) => {
                  const rowNum = (preview.page - 1) * preview.pageSize + idx + 1;
                  return (
                    <tr key={rowNum} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2 pl-5 pr-3 font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                        {rowNum}
                      </td>
                      {preview.columns.map((col) => {
                        const val = row[col] ?? '';
                        const isCallStatus = col === 'call_status';
                        return (
                          <td
                            key={col}
                            className="py-2 px-3 text-slate-800 whitespace-nowrap max-w-[260px] truncate font-mono text-[11px]"
                            title={val}
                          >
                            {isCallStatus ? (
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 font-medium ${
                                  val === 'Answered'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                                }`}
                              >
                                {val}
                              </span>
                            ) : (
                              val || <span className="text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 text-xs text-slate-600 tabular-nums">
            <div>
              Showing{' '}
              <span className="font-medium text-slate-900">
                {((preview.page - 1) * preview.pageSize + 1).toLocaleString()}
              </span>
              –
              <span className="font-medium text-slate-900">
                {Math.min(preview.page * preview.pageSize, preview.filteredRows).toLocaleString()}
              </span>{' '}
              of{' '}
              <span className="font-medium text-slate-900">
                {preview.filteredRows.toLocaleString()}
              </span>{' '}
              rows
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={preview.page <= 1 || isFetchingPreview}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Prev</span>
              </button>
              <span className="font-mono text-[11px] text-slate-700 px-1">
                Page {preview.page} of {preview.totalPages}
              </span>
              <button
                type="button"
                disabled={preview.page >= preview.totalPages || isFetchingPreview}
                onClick={() => setPage((p) => Math.min(preview.totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="p-10 text-center">
          {sourceKey !== 'all' && loadResult.files[sourceKey as keyof typeof loadResult.files]?.status === 'error' ? (
            <div className="max-w-lg mx-auto">
              <AlertCircle className="h-5 w-5 text-red-600 mx-auto" aria-hidden="true" />
              <p className="mt-2 text-xs font-semibold text-slate-900">
                Source file could not be read
              </p>
              <p className="mt-1 font-mono text-[11px] text-red-700 break-all">
                {loadResult.files[sourceKey as keyof typeof loadResult.files]?.error}
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Configure File Path</span>
              </button>
            </div>
          ) : (
            <div className="max-w-md mx-auto">
              <p className="text-xs font-medium text-slate-700">
                {debouncedSearch
                  ? `No rows match "${debouncedSearch}".`
                  : 'No readable rows found in the selected source(s).'}
              </p>
              {!debouncedSearch && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Check File Paths</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
