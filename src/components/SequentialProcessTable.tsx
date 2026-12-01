import { AlertCircle, CheckCircle2, Eye, Loader2, Lock } from 'lucide-react';
import type { ProcessingQueueItem } from '../types';

interface SequentialProcessTableProps {
  items: ProcessingQueueItem[];
  isProcessing: boolean;
  isCompletedForSelection: boolean;
  elapsedMs: number;
  onPreviewFile: (item: ProcessingQueueItem) => void;
}

function formatDecimalPct(pct: number): string {
  if (pct <= 0) return '0%';
  if (pct >= 100) return '100%';
  return `${pct.toFixed(1)}%`;
}

export function SequentialProcessTable({
  items,
  isProcessing,
  isCompletedForSelection,
  elapsedMs,
  onPreviewFile,
}: SequentialProcessTableProps) {
  const totalCount = items.length;
  const completedCount = items.filter(
    (item) => item.status === 'done' || item.status === 'error'
  ).length;
  const errorCount = items.filter((item) => item.status === 'error').length;
  const activeItem = items.find((item) => item.status === 'active');

  const allFilesFinished =
    !isProcessing &&
    isCompletedForSelection &&
    totalCount > 0 &&
    items.every((item) => item.status === 'done' || item.status === 'error');

  const rawOverallPct =
    totalCount > 0
      ? items.reduce((sum, item) => sum + item.progressPct, 0) / totalCount
      : 0;
  const overallPct = Math.round(rawOverallPct * 10) / 10;

  const elapsedSec = (elapsedMs / 1000).toFixed(1);
  const timeText = isProcessing
    ? `${elapsedSec}s`
    : isCompletedForSelection || completedCount > 0
    ? `Done in ${elapsedSec}s`
    : 'Ready';

  const canPreviewKey = (item: ProcessingQueueItem): boolean =>
    allFilesFinished && item.status === 'done' && (item.rowCount ?? 0) > 0;

  return (
    <section
      aria-label="Unified Sequential Processing"
      className="overflow-hidden rounded-lg border border-slate-200 bg-white"
    >
      {/* Compact Progress Header */}
      <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {isProcessing ? (
              <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" aria-hidden="true" />
            ) : completedCount > 0 && errorCount === 0 ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : errorCount > 0 ? (
              <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            ) : null}
            <h2 className="text-xs font-bold text-slate-900 truncate">
              {activeItem
                ? `Processing: ${activeItem.fileName}${activeItem.stageLabel ? ` — ${activeItem.stageLabel}` : ''}`
                : 'Unified Processing Queue (Google Sheet + XLSX + CSV)'}
            </h2>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
              ({completedCount}/{totalCount})
            </span>
          </div>

          <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap shrink-0">
            <span className="font-semibold text-slate-900">{formatDecimalPct(overallPct)}</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span
              className={
                isProcessing
                  ? 'text-blue-700 font-medium'
                  : completedCount > 0 && errorCount === 0
                  ? 'text-emerald-700 font-semibold'
                  : 'text-slate-500'
              }
            >
              {timeText}
            </span>
          </div>
        </div>

        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200"
          role="progressbar"
          aria-valuenow={Math.round(overallPct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full transition-[width] duration-75 ${
              !isProcessing && completedCount === totalCount && totalCount > 0 && errorCount === 0
                ? 'bg-emerald-600'
                : errorCount > 0 && !isProcessing
                ? 'bg-amber-600'
                : 'bg-blue-600'
            }`}
            style={{ width: `${Math.min(100, overallPct)}%` }}
          />
        </div>
      </div>

      {/* 4-Column Table: File Name | Size | Progress & Ratio | Preview */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
              <th className="py-2.5 pl-5 pr-3 font-semibold">File Name</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">Size</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-64">
                Progress & Ratio
              </th>
              <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-28">
                Preview
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item) => {
              const isDone = item.status === 'done';
              const isError = item.status === 'error';
              const isActive = item.status === 'active';
              const unlocked = canPreviewKey(item);

              return (
                <tr
                  key={item.key}
                  className={isActive ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}
                >
                  {/* 1. File Name */}
                  <td className="py-2.5 pl-5 pr-3 align-middle">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{item.fileName}</span>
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
                      {isActive && item.stageLabel && (
                        <span className="font-mono text-[11px] text-blue-700">
                          · {item.stageLabel}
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
                  <td className="py-2.5 px-3 align-middle font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                    {item.sizeLabel}
                  </td>

                  {/* 3. Progress & Ratio */}
                  <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                    <div className="flex items-center gap-2.5">
                      <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200 shrink-0">
                        <div
                          className={`h-full transition-[width] duration-75 ${
                            isDone
                              ? 'bg-emerald-600'
                              : isError
                              ? 'bg-red-600'
                              : isActive
                              ? 'bg-blue-600'
                              : 'bg-slate-300'
                          }`}
                          style={{ width: `${Math.min(100, item.progressPct)}%` }}
                        />
                      </div>

                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isDone
                            ? 'font-semibold text-emerald-700'
                            : isError
                            ? 'font-semibold text-red-700'
                            : isActive
                            ? 'font-semibold text-blue-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {isError
                          ? 'Failed'
                          : `${formatDecimalPct(item.progressPct)} (${item.completedSteps}/${item.totalSteps})`}
                      </span>
                    </div>
                  </td>

                  {/* 4. Preview (Locked until all selected files finish) */}
                  <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
                    <button
                      type="button"
                      disabled={!unlocked}
                      onClick={() => onPreviewFile(item)}
                      title={
                        !allFilesFinished
                          ? 'Preview unlocks after all selected files reach 100%'
                          : isError
                          ? 'File failed to process'
                          : `Preview ${item.fileName}`
                      }
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                    >
                      {!allFilesFinished ? (
                        <Lock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3 w-3 text-slate-500" aria-hidden="true" />
                      )}
                      <span>Preview</span>
                    </button>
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
