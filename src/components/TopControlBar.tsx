import { useRef } from 'react';
import { Check, FolderOpen, Loader2, MoreVertical, Play } from 'lucide-react';
import type { AppPage } from '../types';

interface TopControlBarProps {
  activePage: AppPage;
  onChangePage: (page: AppPage) => void;
  selectedFolderName: string;
  matchedLocalCount: number;
  totalLocalCount: number;
  isProcessing: boolean;
  isCompletedForSelection: boolean;
  scanSummary: string | null;
  onSelectFolderFiles: (files: FileList) => void;
  onProcess: () => void;
  onOpenSettings: () => void;
}

export function TopControlBar({
  activePage,
  onChangePage,
  selectedFolderName,
  matchedLocalCount,
  totalLocalCount,
  isProcessing,
  isCompletedForSelection,
  scanSummary,
  onSelectFolderFiles,
  onProcess,
  onOpenSettings,
}: TopControlBarProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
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

      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-3">
        <div className="flex flex-wrap items-center gap-4 min-w-0">
          <h1 className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Telesales Lead Engine
          </h1>

          {/* 2-Page Switcher */}
          <nav
            aria-label="Workspace Pages"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
          >
            <button
              type="button"
              onClick={() => onChangePage('loader')}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                activePage === 'loader'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. File Loader
            </button>
            <button
              type="button"
              onClick={() => onChangePage('dnd_lists')}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                activePage === 'dnd_lists'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. DND & MSISDN Lists
            </button>
          </nav>

          {activePage === 'loader' && selectedFolderName && (
            <span
              className="hidden lg:inline-block max-w-[220px] truncate rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600"
              title={selectedFolderName}
            >
              {selectedFolderName}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {activePage === 'loader' && (
            <>
              {/* Folder Picker */}
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FolderOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                <span>Select Folder</span>
              </button>

              {/* Live Local Match Counter (X out of 15) */}
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs tabular-nums whitespace-nowrap shrink-0">
                <span className="font-mono font-bold text-slate-900">
                  {matchedLocalCount} out of {totalLocalCount}
                </span>
                <span className="text-slate-400">·</span>
                <span className="font-medium text-blue-700">1 Auto</span>
              </div>

              {/* Smart Process Button */}
              <button
                type="button"
                disabled={isProcessing}
                onClick={onProcess}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 whitespace-nowrap shrink-0 ${
                  isCompletedForSelection && !isProcessing
                    ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    : 'border border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {isProcessing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : isCompletedForSelection ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                )}
                <span>
                  {isProcessing
                    ? 'Processing...'
                    : isCompletedForSelection
                    ? 'Processed'
                    : 'Process'}
                </span>
              </button>
            </>
          )}

          {/* Three-Dot Settings Menu */}
          <button
            type="button"
            onClick={onOpenSettings}
            title="Paths & Column Mapping"
            aria-label="Paths and Column Mapping"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 shrink-0"
          >
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {activePage === 'loader' && scanSummary && (
        <div className="border-t border-slate-100 bg-slate-50/70">
          <div className="mx-auto max-w-[1440px] px-6 py-1.5 text-[11px] text-slate-500 tabular-nums">
            {scanSummary}
          </div>
        </div>
      )}
    </header>
  );
}
