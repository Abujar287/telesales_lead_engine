import { Loader2, MoreVertical, Play } from 'lucide-react';
import type { DashboardSummary } from '../types';

interface HeaderBarProps {
  isLoading: boolean;
  summary: DashboardSummary | null;
  onRunLoad: () => void;
  onOpenSettings: () => void;
}

export function HeaderBar({
  isLoading,
  summary,
  onRunLoad,
  onOpenSettings,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Telesales Lead Engine
          </h1>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {isLoading ? (
            <span className="hidden sm:inline-flex items-center gap-2 text-xs font-medium text-slate-600 whitespace-nowrap shrink-0">
              Loading configured sources...
            </span>
          ) : summary ? (
            <div
              className="hidden md:flex items-center gap-2 text-xs text-slate-600 tabular-nums whitespace-nowrap shrink-0"
              aria-live="polite"
            >
              <span className="font-medium text-slate-900">
                {summary.totalLoadedRows.toLocaleString()} loaded
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-medium text-slate-700">
                {summary.totalExcludedRows.toLocaleString()} excluded
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span
                className={
                  summary.missingFilesCount > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium'
                }
              >
                {summary.readableFilesCount}/{summary.totalFilesCount} readable
              </span>
            </div>
          ) : (
            <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap shrink-0">
              Ready to load
            </span>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRunLoad}
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-65 whitespace-nowrap shrink-0"
            >
              {isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              )}
              <span>{isLoading ? 'Loading Data...' : 'Run & Load All Data'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              title="Configure File Paths"
              aria-label="Configure File Paths"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 shrink-0"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
