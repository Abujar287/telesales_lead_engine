import { useRef } from 'react';
import { Check, FolderOpen, Loader2, Play, Settings, X } from 'lucide-react';
import type { AppPage } from '../types';

interface TopControlBarProps {
  activePage: AppPage;
  onChangePage: (page: AppPage) => void;
  onOpenSettings: () => void;
}

export function TopControlBar({
  activePage,
  onChangePage,
  onOpenSettings,
}: TopControlBarProps) {
  const tabs: Array<{ id: AppPage; label: string }> = [
    { id: 'loader', label: 'Import Data' },
    { id: 'dnd_lists', label: 'DND & Exclude Call Details' },
    { id: 'ready_leads', label: 'After Exclude' },
    { id: 'clm_wise', label: 'CLM Wise' },
    { id: 'final_lead', label: 'Final Lead' },
  ];

  return (
    <div className="sticky top-0 z-30 bg-white">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-6 py-3">
          <h1 className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Telesales Lead Engine
          </h1>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Setting"
            aria-label="Setting"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 shrink-0"
          >
            <Settings className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            <span>Setting</span>
          </button>
        </div>
      </header>

      <nav
        aria-label="Workspace Pages"
        className="border-b border-slate-200 bg-slate-50/80"
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-1.5 px-6 py-2">
          {tabs.map((tab) => {
            const isActive = activePage === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangePage(tab.id)}
                className={`rounded-md px-3.5 py-1.5 text-xs transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-600 font-semibold text-white shadow-xs'
                    : 'font-medium text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

interface ImportDataToolbarProps {
  selectedFolderName: string;
  matchedLocalCount: number;
  totalLocalCount: number;
  autoCount?: number;
  isProcessing: boolean;
  isCompletedForSelection: boolean;
  scanSummary: string | null;
  onSelectFolderFiles: (files: FileList) => void;
  onProcess: () => void;
  onCancel?: () => void;
}

export function ImportDataToolbar({
  selectedFolderName,
  matchedLocalCount,
  totalLocalCount,
  autoCount = 1,
  isProcessing,
  isCompletedForSelection,
  scanSummary,
  onSelectFolderFiles,
  onProcess,
  onCancel,
}: ImportDataToolbarProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <section
      aria-label="Import Data Controls"
      className="rounded-lg border border-slate-200 bg-white px-4 py-3 space-y-2.5"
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
            <span>Select Folder</span>
          </button>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs tabular-nums whitespace-nowrap shrink-0">
            <span className="font-mono font-bold text-slate-900">
              {matchedLocalCount} out of {totalLocalCount}
            </span>
            <span className="text-slate-400">·</span>
            <span className="font-medium text-blue-700">{autoCount} Auto</span>
          </div>

          <button
            type="button"
            disabled={isProcessing}
            onClick={onProcess}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 ${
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

          {isProcessing && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          )}
        </div>

        {selectedFolderName && (
          <span
            className="max-w-[260px] truncate rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600"
            title={selectedFolderName}
          >
            Folder: {selectedFolderName}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-500 tabular-nums">
        <span className="font-semibold text-slate-700">Summary:</span>
        <span>
          {scanSummary ??
            `0 of ${totalLocalCount} local files staged · ${autoCount} Auto Google Sheet configured · Select a folder to begin`}
        </span>
      </div>
    </section>
  );
}
