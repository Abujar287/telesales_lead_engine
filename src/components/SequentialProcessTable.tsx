import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, Loader2, Lock, XCircle } from 'lucide-react';
import type { ProcessingQueueItem } from '../types';

interface SequentialProcessTableProps {
  items: ProcessingQueueItem[];
  isProcessing: boolean;
  isCompletedForSelection: boolean;
  isCancelled?: boolean;
  elapsedMs: number;
  queueResetVersion: number;
  onPreviewFile: (item: ProcessingQueueItem) => void;
  onCancel?: () => void;
}

function formatDecimalPct(pct: number): string {
  if (pct <= 0) return '0%';
  if (pct >= 99.95) return '100%';
  return `${pct.toFixed(1)}%`;
}

export function SequentialProcessTable({
  items,
  isProcessing,
  isCompletedForSelection,
  isCancelled = false,
  elapsedMs,
  queueResetVersion,
  onPreviewFile,
  onCancel,
}: SequentialProcessTableProps) {
  const [displayMap, setDisplayMap] = useState<Record<string, number>>({});
  const displayRef = useRef<Record<string, number>>({});
  const itemsRef = useRef<ProcessingQueueItem[]>(items);
  itemsRef.current = items;

  // Hard reset smoothed progress on new run / folder change / reset
  useEffect(() => {
    const fresh: Record<string, number> = {};
    for (const item of itemsRef.current) {
      fresh[item.key] = item.status === 'done' ? 100 : 0;
    }
    displayRef.current = fresh;
    setDisplayMap(fresh);
  }, [queueResetVersion]);

  // Smooth requestAnimationFrame interpolator for continuous, non-jumping progress
  useEffect(() => {
    let rafId: number | null = null;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.1, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;

      const currentItems = itemsRef.current;
      const prevMap = displayRef.current;
      let changed = false;
      let needsMoreFrames = false;
      const nextMap: Record<string, number> = { ...prevMap };

      for (const item of currentItems) {
        const cur = prevMap[item.key] ?? 0;

        if (item.status === 'queued' && item.progressPct === 0) {
          if (cur !== 0) {
            nextMap[item.key] = 0;
            changed = true;
          }
          continue;
        }

        if (item.status === 'cancelled') {
          continue;
        }

        const target =
          item.status === 'done' || item.status === 'error'
            ? 100
            : Math.max(0, Math.min(100, item.progressPct));

        if (target > cur) {
          const speed = item.status === 'done' ? 18 : 11;
          const factor = 1 - Math.exp(-dt * speed);
          const delta = Math.max(0.25, (target - cur) * factor);
          const nextVal = cur + delta >= target - 0.12 ? target : Math.round((cur + delta) * 10) / 10;

          if (nextVal !== cur) {
            nextMap[item.key] = Math.min(target, nextVal);
            changed = true;
          }
          if (nextMap[item.key] < target) {
            needsMoreFrames = true;
          }
        } else if (item.status === 'done' && cur < 100) {
          nextMap[item.key] = 100;
          changed = true;
        }
      }

      if (changed) {
        displayRef.current = nextMap;
        setDisplayMap(nextMap);
      }

      if (needsMoreFrames || isProcessing) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const hasPendingAnimation = itemsRef.current.some((item) => {
      const cur = displayRef.current[item.key] ?? 0;
      if ((item.status === 'done' || item.status === 'error') && cur < 100) return true;
      if (item.status === 'active' && cur < item.progressPct) return true;
      return false;
    });

    if (isProcessing || hasPendingAnimation) {
      rafId = window.requestAnimationFrame(step);
    }

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isProcessing, queueResetVersion]);

  const totalCount = items.length;
  const completedCount = items.filter(
    (item) => item.status === 'done' || item.status === 'error'
  ).length;
  const errorCount = items.filter((item) => item.status === 'error').length;
  const activeItems = items.filter((item) => item.status === 'active');
  const activeItem = activeItems[0];

  const allFilesFinished =
    !isProcessing &&
    isCompletedForSelection &&
    totalCount > 0 &&
    items.every((item) => item.status === 'done' || item.status === 'error');

  const getRowDisplayPct = (item: ProcessingQueueItem): number => {
    if (item.status === 'queued' && item.progressPct === 0) return 0;
    const smoothed = displayMap[item.key];
    if (smoothed !== undefined) return smoothed;
    if (item.status === 'done') return 100;
    return item.progressPct;
  };

  const rawOverallPct =
    totalCount > 0
      ? items.reduce((sum, item) => sum + getRowDisplayPct(item), 0) / totalCount
      : 0;
  const overallPct =
    allFilesFinished && items.every((item) => getRowDisplayPct(item) >= 99.95)
      ? 100
      : Math.round(rawOverallPct * 10) / 10;

  const elapsedSec = (elapsedMs / 1000).toFixed(1);
  const timeText = isProcessing
    ? `${elapsedSec}s`
    : isCancelled
    ? `Cancelled at ${elapsedSec}s`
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
          <div className="flex items-center gap-2.5 min-w-0">
            {isProcessing ? (
              <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" aria-hidden="true" />
            ) : isCancelled ? (
              <XCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
            ) : completedCount > 0 && errorCount === 0 ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : errorCount > 0 ? (
              <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            ) : null}
            <span className="font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
              {formatDecimalPct(overallPct)}
            </span>
            <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums whitespace-nowrap">
              ({completedCount} / {totalCount})
            </span>
            {activeItems.length > 0 && (
              <span className="text-xs font-medium text-blue-700 truncate">
                {activeItems.length > 1
                  ? `· Processing ${activeItems.length} files (${activeItem.fileName})`
                  : `· ${activeItem.fileName}${activeItem.stageLabel ? ` — ${activeItem.stageLabel}` : ''}`}
              </span>
            )}
            {isCancelled && !isProcessing && (
              <span className="text-xs font-semibold text-rose-700">· Cancelled</span>
            )}
          </div>

          <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap shrink-0">
            <span
              className={
                isProcessing
                  ? 'text-blue-700 font-medium'
                  : isCancelled
                  ? 'text-rose-700 font-semibold'
                  : completedCount > 0 && errorCount === 0
                  ? 'text-emerald-700 font-semibold'
                  : 'text-slate-500'
              }
            >
              {timeText}
            </span>
            {isProcessing && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2.5 py-0.5 font-sans text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100"
              >
                <XCircle className="h-3 w-3" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            )}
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
            className={`h-full ${
              isCancelled
                ? 'bg-rose-500'
                : !isProcessing && completedCount === totalCount && totalCount > 0 && errorCount === 0
                ? 'bg-emerald-600'
                : errorCount > 0 && !isProcessing
                ? 'bg-amber-600'
                : 'bg-blue-600'
            }`}
            style={{ width: `${Math.min(100, Math.max(0, overallPct))}%` }}
          />
        </div>
      </div>

      {/* 7-Column Table: File Name | File Type | Row Count | Size | import_time | Process & Ratio | Preview */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
              <th className="py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">File Name</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">File Type</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">Row Count</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-24">Size</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-24">import_time</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-64">
                Process &amp; Ratio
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
              const isItemCancelled = item.status === 'cancelled';
              const unlocked = canPreviewKey(item);
              const rowPct = isDone ? Math.max(getRowDisplayPct(item), 0) : getRowDisplayPct(item);
              const displayRatioSteps = isDone ? item.totalSteps : item.completedSteps;
              const resolvedType =
                item.fileType ??
                (item.ruleBadge === 'Auto Google Sheet'
                  ? 'GOOGLE SHEET'
                  : item.fileName.toLowerCase().endsWith('.csv')
                  ? 'CSV'
                  : 'XLSX');

              const displayFileName =
                item.ruleBadge === 'Auto Google Sheet'
                  ? item.fileName
                  : item.fileName.replace(/\.(xlsx|xls|xlsb|csv|txt)$/i, '').trim() || item.fileName;

              return (
                <tr
                  key={item.key}
                  className={
                    isActive
                      ? 'bg-blue-50/40'
                      : isItemCancelled
                      ? 'bg-rose-50/30'
                      : 'hover:bg-slate-50/70'
                  }
                >
                  {/* 1. File Name */}
                  <td className="py-2.5 pl-5 pr-3 align-middle">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{displayFileName}</span>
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

                  {/* 2. File Type */}
                  <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                    <span
                      className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        resolvedType === 'GOOGLE SHEET'
                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                          : resolvedType === 'CSV' || resolvedType === 'TXT'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {resolvedType}
                    </span>
                  </td>

                  {/* 3. Row Count */}
                  <td className="py-2.5 px-3 align-middle font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                    {item.rowCount !== undefined ? (
                      <span className="text-slate-800">{item.rowCount.toLocaleString()}</span>
                    ) : (
                      <span className="text-slate-400 font-normal">—</span>
                    )}
                  </td>

                  {/* 4. Size */}
                  <td className="py-2.5 px-3 align-middle font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                    {item.sizeLabel}
                  </td>

                  {/* 5. import_time */}
                  <td className="py-2.5 px-3 align-middle font-mono text-[11px] tabular-nums whitespace-nowrap">
                    {item.loadTimeMs !== undefined ? (
                      <span className="font-medium text-slate-700">
                        {(item.loadTimeMs / 1000).toFixed(2)}s
                      </span>
                    ) : isActive ? (
                      <span className="text-blue-600">...</span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>

                  {/* 6. Process & Ratio */}
                  <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                    <div className="flex items-center gap-2.5">
                      <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200 shrink-0">
                        <div
                          className={`h-full ${
                            isDone
                              ? 'bg-emerald-600'
                              : isError
                              ? 'bg-red-600'
                              : isItemCancelled
                              ? 'bg-rose-500'
                              : isActive
                              ? 'bg-blue-600'
                              : 'bg-slate-300'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, rowPct))}%` }}
                        />
                      </div>

                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isDone
                            ? 'font-semibold text-emerald-700'
                            : isError
                            ? 'font-semibold text-red-700'
                            : isItemCancelled
                            ? 'font-semibold text-rose-700'
                            : isActive
                            ? 'font-semibold text-blue-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {isError
                          ? 'Failed'
                          : isItemCancelled
                          ? `Cancelled (${item.completedSteps}/${item.totalSteps})`
                          : `${formatDecimalPct(rowPct)} (${displayRatioSteps}/${item.totalSteps})`}
                      </span>
                    </div>
                  </td>

                  {/* 6. Preview (Locked until all selected files finish) */}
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
