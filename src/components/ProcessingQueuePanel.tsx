import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { ProcessingQueueItem } from '../types';

interface ProcessingQueuePanelProps {
  items: ProcessingQueueItem[];
  isProcessing: boolean;
  elapsedMs: number;
}

export function ProcessingQueuePanel({
  items,
  isProcessing,
  elapsedMs,
}: ProcessingQueuePanelProps) {
  if (items.length === 0) return null;

  const totalCount = items.length;
  const completedCount = items.filter(
    (item) => item.status === 'done' || item.status === 'error'
  ).length;
  const errorCount = items.filter((item) => item.status === 'error').length;
  const activeItem = items.find((item) => item.status === 'active');

  const overallPct =
    totalCount > 0
      ? Math.round(
          items.reduce((sum, item) => sum + item.progressPct, 0) / totalCount
        )
      : 0;

  const elapsedSeconds = (elapsedMs / 1000).toFixed(1);

  const statusLabel = isProcessing
    ? 'Processing...'
    : errorCount > 0
    ? `Completed (${errorCount} failed)`
    : 'Completed';

  return (
    <section
      aria-label="Sequential File Processing Queue"
      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
    >
      {/* Live Overall Progress Header */}
      <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {isProcessing ? (
              <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" aria-hidden="true" />
            ) : errorCount > 0 ? (
              <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
            <span className="text-xs font-bold text-slate-900 truncate">
              {activeItem
                ? `Processing: ${activeItem.fileName}`
                : statusLabel}
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-700 whitespace-nowrap shrink-0">
            <span className="font-semibold text-slate-900">{overallPct}%</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              {completedCount} / {totalCount} files
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="text-slate-500">{elapsedSeconds}s</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span
              className={
                isProcessing
                  ? 'font-sans font-semibold text-blue-700'
                  : errorCount > 0
                  ? 'font-sans font-semibold text-amber-700'
                  : 'font-sans font-semibold text-emerald-700'
              }
            >
              {statusLabel}
            </span>
          </div>
        </div>

        <div
          className="h-2 w-full overflow-hidden rounded-full bg-slate-200"
          role="progressbar"
          aria-valuenow={overallPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full transition-all duration-150 ${
              !isProcessing && errorCount === 0
                ? 'bg-emerald-600'
                : errorCount > 0 && !isProcessing
                ? 'bg-amber-600'
                : 'bg-blue-600'
            }`}
            style={{ width: `${overallPct}%` }}
          />
        </div>
      </div>

      {/* Per-File Queue Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-slate-500">
              <th className="py-2.5 pl-5 pr-3 font-semibold">File Name</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">Size</th>
              <th className="py-2.5 pl-3 pr-5 font-semibold whitespace-nowrap w-72">
                Process Bar & Ratio
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item) => {
              const isDone = item.status === 'done';
              const isError = item.status === 'error';
              const isActive = item.status === 'active';

              return (
                <tr
                  key={item.key}
                  className={isActive ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}
                >
                  {/* 1. File Name + Rule Badge */}
                  <td className="py-2.5 pl-5 pr-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">
                        {item.fileName}
                      </span>
                      <code className="font-mono text-[11px] text-slate-500">
                        {item.key}
                      </code>
                      {item.ruleBadge && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            item.ruleBadge === 'Auto Google Sheet'
                              ? 'border-blue-200 bg-blue-50 text-blue-700'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {item.ruleBadge}
                        </span>
                      )}
                      {isDone && item.rowCount !== undefined && (
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          · {item.rowCount.toLocaleString()} rows
                        </span>
                      )}
                    </div>
                    {isError && item.error && (
                      <p className="mt-0.5 text-[11px] text-red-600 break-all">
                        {item.error}
                      </p>
                    )}
                  </td>

                  {/* 2. Size */}
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                    {item.sizeLabel}
                  </td>

                  {/* 3. Process Bar + Ratio */}
                  <td className="py-2.5 pl-3 pr-5 whitespace-nowrap">
                    <div className="flex items-center gap-3">
                      <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200 shrink-0">
                        <div
                          className={`h-full transition-all duration-150 ${
                            isDone
                              ? 'bg-emerald-600'
                              : isError
                              ? 'bg-red-600'
                              : isActive
                              ? 'bg-blue-600'
                              : 'bg-slate-300'
                          }`}
                          style={{ width: `${item.progressPct}%` }}
                        />
                      </div>

                      <div className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums min-w-[96px]">
                        {isDone ? (
                          <>
                            <CheckCircle2
                              className="h-3.5 w-3.5 text-emerald-600 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="font-semibold text-emerald-700">
                              100% (Done)
                            </span>
                          </>
                        ) : isError ? (
                          <>
                            <AlertCircle
                              className="h-3.5 w-3.5 text-red-600 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="font-semibold text-red-700">Failed</span>
                          </>
                        ) : isActive ? (
                          <span className="font-semibold text-blue-700">
                            {item.progressPct}% (0/1)
                          </span>
                        ) : (
                          <span className="text-slate-400">0% (0/1)</span>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
