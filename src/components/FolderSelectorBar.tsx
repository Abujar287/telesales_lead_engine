import { useRef } from 'react';
import { Cloud, FolderOpen, Loader2, Play, RotateCcw } from 'lucide-react';
import { SEGMENTS } from '../lib/defaultPaths';
import type { SegmentId } from '../types';

interface FolderSelectorBarProps {
  recentFolders: string[];
  selectedFolderName: string;
  lastScanInfo: string | null;
  matchedLocalCount: number;
  totalLocalCount: number;
  isProcessing: boolean;
  processProgress: string | null;
  segmentLocalCounts: Record<SegmentId, { matched: number; total: number }>;
  onSelectFolderFiles: (files: FileList) => void;
  onSelectRecentFolder: (folderPath: string) => void;
  onClearMatches: () => void;
  onProcessSelected: () => void;
}

export function FolderSelectorBar({
  recentFolders,
  selectedFolderName,
  lastScanInfo,
  matchedLocalCount,
  totalLocalCount,
  isProcessing,
  processProgress,
  segmentLocalCounts,
  onSelectFolderFiles,
  onSelectRecentFolder,
  onClearMatches,
  onProcessSelected,
}: FolderSelectorBarProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const progressPct =
    totalLocalCount > 0 ? Math.min(100, Math.round((matchedLocalCount / totalLocalCount) * 100)) : 0;

  return (
    <section
      aria-label="Local Folder Selection and Match Counter"
      className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
    >
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onSelectFolderFiles(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
        aria-hidden="true"
      />

      {/* Top Row: Folder Picker + Folder Display + Live X out of 15 Counter + Process CTA */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <span>Select Folder</span>
          </button>

          <select
            value={selectedFolderName}
            onChange={(e) => onSelectRecentFolder(e.target.value)}
            aria-label="Selected or recent folder"
            className="max-w-xs rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 focus:border-blue-600 focus:bg-white focus:outline-none"
          >
            <option value="">Recent folder path...</option>
            {recentFolders.map((folder) => (
              <option key={folder} value={folder}>
                {folder}
              </option>
            ))}
          </select>

          {/* Prominent X out of 15 Local Match Counter */}
          <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 tabular-nums">
            <span className="font-mono text-sm font-bold text-slate-900">
              {matchedLocalCount} out of {totalLocalCount}
            </span>
            <span className="text-xs text-slate-500">local matched</span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800 whitespace-nowrap">
            <Cloud className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
            <span>Auto (Google Sheet)</span>
          </div>

          {matchedLocalCount > 0 && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={onClearMatches}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={isProcessing}
          onClick={onProcessSelected}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {isProcessing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          )}
          <span>
            {isProcessing
              ? 'Processing...'
              : `Process Selected Files (${matchedLocalCount} Local + 1 Auto)`}
          </span>
        </button>
      </div>

      {/* Progress Bar + Per-Segment Local Counts */}
      <div className="space-y-2">
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full transition-all duration-150 ${
              progressPct === 100 ? 'bg-emerald-600' : 'bg-blue-600'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 tabular-nums">
            {SEGMENTS.map((seg) => {
              const counts = segmentLocalCounts[seg.id];
              const isFull = counts.matched === counts.total && counts.total > 0;
              return (
                <span key={seg.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="text-slate-500">{seg.shortLabel}:</span>
                  <span
                    className={`font-mono font-semibold ${
                      isFull
                        ? 'text-emerald-700'
                        : counts.matched > 0
                        ? 'text-slate-900'
                        : 'text-slate-400'
                    }`}
                  >
                    {counts.matched}/{counts.total}
                  </span>
                </span>
              );
            })}
          </div>

          <div className="text-[11px] text-slate-500 tabular-nums">
            {processProgress ||
              lastScanInfo ||
              'Scans main folder & all subfolders instantly (<50ms) · Google Sheet synced automatically.'}
          </div>
        </div>
      </div>
    </section>
  );
}
