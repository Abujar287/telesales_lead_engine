import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CloudDownload,
  CloudUpload,
  Columns3,
  Download,
  FolderOpen,
  ListChecks,
  Loader2,
  MoreVertical,
  Play,
  Settings,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import type { AppPage, GitHubStatusResponse } from '../types';

interface TopControlBarProps {
  activePage: AppPage;
  onChangePage: (page: AppPage) => void;
  onOpenSettings: () => void;
  onOpenDndMapping?: () => void;
  onOpenSelectedLead?: () => void;
  onOpenColumnManagement?: () => void;
  onExportMappings?: () => void;
  onImportMappings?: (file: File) => void | Promise<void>;
  onBackupToGitHub?: () => void | Promise<void>;
  onRestoreFromGitHub?: () => void | Promise<void>;
  githubStatus?: GitHubStatusResponse | null;
  onConnectGitHub?: () => void | Promise<void>;
  isGitHubSyncing?: boolean;
}

export function TopControlBar({
  activePage,
  onChangePage,
  onOpenSettings,
  onOpenDndMapping,
  onOpenSelectedLead,
  onOpenColumnManagement,
  onExportMappings,
  onImportMappings,
  onBackupToGitHub,
  onRestoreFromGitHub,
  githubStatus,
  onConnectGitHub,
  isGitHubSyncing = false,
}: TopControlBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const tabs: Array<{ id: AppPage; label: string }> = [
    { id: 'loader', label: 'Import Data' },
    { id: 'dnd_lists', label: 'DND & Exclude Call Details' },
    { id: 'ready_leads', label: 'After Exclude' },
    { id: 'final_lead', label: 'Final Lead' },
  ];

  return (
    <div className="sticky top-0 z-30 bg-white">
      <header className="border-b border-slate-200 bg-white">
        <div className="flex w-full items-center justify-between gap-4 px-4 sm:px-6 py-3">
          <h1 className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Telesales Lead Engine
          </h1>

          <div className="flex items-center gap-1.5 shrink-0" ref={menuContainerRef}>
            <input
              ref={importInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && onImportMappings) {
                  void onImportMappings(file);
                  e.target.value = '';
                }
              }}
            />

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More path setting and mapping options"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                title="Settings, column_mapping & limit_set Options"
                className={`inline-flex items-center justify-center rounded-lg border p-1.5 transition-colors ${
                  menuOpen || activePage === 'limit_set' || activePage === 'column_mapping'
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Settings and Mapping Actions"
                  className="absolute right-0 top-full mt-1.5 w-60 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                  >
                    <Settings className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Path Settings</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      if (onOpenDndMapping) {
                        onOpenDndMapping();
                      } else {
                        onOpenSettings();
                      }
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                    <span>DND Mapping</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onChangePage('column_mapping');
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left text-xs ${
                      activePage === 'column_mapping'
                        ? 'bg-blue-50 text-blue-700 font-semibold'
                        : 'font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Columns3 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                      <span className="font-mono text-[11px] font-semibold text-slate-900">column mapping</span>
                    </div>
                    {activePage === 'column_mapping' && (
                      <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        Active
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onChangePage('limit_set');
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left text-xs ${
                      activePage === 'limit_set'
                        ? 'bg-blue-50 text-blue-700 font-semibold'
                        : 'font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                      <span className="font-mono text-[11px] font-semibold text-slate-900">limit_set</span>
                    </div>
                    {activePage === 'limit_set' && (
                      <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        Active
                      </span>
                    )}
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onExportMappings?.();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    <span>Export Mappings (.xlsx)</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      importInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                  >
                    <Upload className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                    <span>Import Mappings (.xlsx)</span>
                  </button>

                  {(onBackupToGitHub || onRestoreFromGitHub || (githubStatus?.oauthConfigured && !githubStatus?.connected && onConnectGitHub)) && (
                    <>
                      <div className="my-1 border-t border-slate-100" />

                      {githubStatus?.oauthConfigured && !githubStatus?.connected && onConnectGitHub && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isGitHubSyncing}
                          onClick={() => {
                            setMenuOpen(false);
                            void onConnectGitHub();
                          }}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                        >
                          <CloudUpload className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                          <span>Connect GitHub</span>
                        </button>
                      )}

                      {onBackupToGitHub && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isGitHubSyncing}
                          onClick={() => {
                            setMenuOpen(false);
                            void onBackupToGitHub();
                          }}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                        >
                          <CloudUpload className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Export to GitHub (.xlsx)</span>
                        </button>
                      )}

                      {onRestoreFromGitHub && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isGitHubSyncing}
                          onClick={() => {
                            setMenuOpen(false);
                            void onRestoreFromGitHub();
                          }}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                        >
                          <CloudDownload className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                          <span>Import from GitHub (.xlsx)</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <nav
        aria-label="Workspace Pages"
        className="border-b border-slate-200 bg-slate-50/80"
      >
        <div className="flex w-full flex-wrap items-center gap-1.5 px-4 sm:px-6 py-2">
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
          {activePage === 'column_mapping' && (
            <div className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs whitespace-nowrap">
              <Columns3 className="h-3 w-3 text-white" aria-hidden="true" />
              <span className="font-mono">column mapping</span>
            </div>
          )}
          {activePage === 'limit_set' && (
            <div className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs whitespace-nowrap">
              <SlidersHorizontal className="h-3 w-3 text-white" aria-hidden="true" />
              <span className="font-mono">limit_set</span>
            </div>
          )}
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
