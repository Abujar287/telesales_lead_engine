import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search, X } from 'lucide-react';
import {
  getDatasetExportBlob,
  getDatasetPreview,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';

interface LeadDatasetPreviewModalProps {
  target: DatasetPreviewTarget | null;
  onClose: () => void;
}

export function LeadDatasetPreviewModal({ target, onClose }: LeadDatasetPreviewModalProps) {
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  useEffect(() => {
    if (!target) return;
    setSearchInput('');
    setDebouncedSearch('');
    setPage(1);
  }, [target]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 120);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  const data = useMemo(() => {
    if (!target) return null;
    return getDatasetPreview(target, debouncedSearch, page, pageSize);
  }, [target, debouncedSearch, page, pageSize]);

  if (!target || !data) return null;

  const handleDownloadCsv = () => {
    const blob = getDatasetExportBlob(target);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName =
      target.kind === 'lead'
        ? target.id
        : target.kind === 'retention_clm' || target.kind === 'clm_mapping'
        ? target.clmId
        : target.kind === 'final_lead'
        ? `final_lead_${target.listName}`
        : target.key;
    link.href = url;
    link.download = `${safeName}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dataset-preview-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex max-h-[88vh] w-full max-w-[96vw] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="dataset-preview-title"
              className="font-mono text-sm font-bold text-slate-900 truncate"
            >
              {data.title}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
              {data.subtitle} · {data.totalRows.toLocaleString()} rows · {data.columns.length}{' '}
              columns
            </p>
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

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search any column..."
              aria-label="Search rows"
              className="w-full rounded-md border border-slate-200 bg-white py-1 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {target.kind !== 'final_lead' && (
              <button
                type="button"
                disabled={data.totalRows === 0}
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Download CSV</span>
              </button>
            )}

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

        <div className="flex-1 overflow-auto">
          {data.rows.length > 0 && data.columns.length > 0 ? (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                <tr>
                  <th className="py-2 pl-4 pr-3 font-mono text-slate-400 whitespace-nowrap w-14">
                    #
                  </th>
                  {data.columns.map((col) => (
                    <th key={col} className="py-2 px-3 font-semibold whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.rows.map((row, idx) => {
                  const rowNum = (data.page - 1) * data.pageSize + idx + 1;
                  return (
                    <tr key={rowNum} className="hover:bg-slate-50/80">
                      <td className="py-1.5 pl-4 pr-3 font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                        {rowNum}
                      </td>
                      {data.columns.map((col) => (
                        <td
                          key={col}
                          className="py-1.5 px-3 text-xs text-slate-800 whitespace-nowrap max-w-[260px] truncate"
                          title={row[col] || ''}
                        >
                          {row[col] || '—'}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-10 text-center text-xs text-slate-500">
              {data.totalRows === 0
                ? 'No rows available in this dataset yet.'
                : 'No matching rows found.'}
            </div>
          )}
        </div>

        {data.rows.length > 0 && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-600 tabular-nums">
            <span>
              {((data.page - 1) * data.pageSize + 1).toLocaleString()}–
              {Math.min(data.page * data.pageSize, data.filteredRows).toLocaleString()} of{' '}
              {data.filteredRows.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={data.page <= 1}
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
                disabled={data.page >= data.totalPages}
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
