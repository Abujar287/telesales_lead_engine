import { useEffect, useState } from 'react';
import { RotateCcw, Save, X } from 'lucide-react';
import { DEFAULT_PATHS, PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type { PathKey, PathMap, StagedMatchInfo } from '../types';

interface PathConfigDrawerProps {
  isOpen: boolean;
  paths: PathMap;
  apiBaseUrl: string;
  stagedMatches: Partial<Record<PathKey, StagedMatchInfo>>;
  isSaving: boolean;
  onClose: () => void;
  onChangeApiBaseUrl: (url: string) => void;
  onSavePaths: (nextPaths: PathMap) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

export function PathConfigDrawer({
  isOpen,
  paths,
  apiBaseUrl,
  stagedMatches,
  isSaving,
  onClose,
  onChangeApiBaseUrl,
  onSavePaths,
  onResetDefaults,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [draftApiUrl, setDraftApiUrl] = useState<string>(apiBaseUrl);

  useEffect(() => {
    if (isOpen) {
      setDraftPaths(paths);
      setDraftApiUrl(apiBaseUrl);
    }
  }, [isOpen, paths, apiBaseUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleFieldChange = (key: PathKey, value: string) => {
    setDraftPaths((prev) => ({ ...prev, [key]: value }));
  };

  const handleReset = async () => {
    setDraftPaths({ ...DEFAULT_PATHS });
    setDraftApiUrl('');
    onChangeApiBaseUrl('');
    await onResetDefaults();
  };

  const handleSave = async () => {
    onChangeApiBaseUrl(draftApiUrl.trim().replace(/\/+$/, ''));
    await onSavePaths(draftPaths);
  };

  const isLocalFastApi = draftApiUrl.trim().length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="path-drawer-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/30"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over panel */}
      <div className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="path-drawer-title" className="text-base font-bold text-slate-900">
              Segment-Wise File Path Configuration
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Edit all 15 local paths and the auto-synced Google Sheet URL across 5 segments. Saved to localStorage and config.json.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Path Settings"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Optional Execution Backend Switch */}
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-md border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setDraftApiUrl('')}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                !isLocalFastApi
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Browser Folder Mode
            </button>
            <button
              type="button"
              onClick={() => setDraftApiUrl(draftApiUrl.trim() || 'http://localhost:8000')}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isLocalFastApi
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Local FastAPI (H:\ Direct)
            </button>
          </div>

          {isLocalFastApi && (
            <input
              type="text"
              value={draftApiUrl}
              onChange={(e) => setDraftApiUrl(e.target.value)}
              placeholder="http://localhost:8000"
              aria-label="Local FastAPI Backend URL"
              className="w-52 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          )}
        </div>

        {/* Scrollable 5-segment path editor */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {SEGMENTS.map((segment) => {
            const fields = PATH_DEFINITIONS.filter((d) => d.segment === segment.id);
            return (
              <section key={segment.id} className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <h3 className="text-xs font-bold tracking-tight text-slate-900">
                    {segment.title} ({segment.description})
                  </h3>
                </div>

                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                  {fields.map((field, index) => {
                    const isAuto = field.fileType === 'GOOGLE SHEET - AUTO';
                    const isMatched = Boolean(stagedMatches[field.key]);

                    return (
                      <div key={field.key} className="p-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                              {index + 1}.
                            </span>
                            <code className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-900">
                              {field.key}
                            </code>
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                isAuto
                                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                              }`}
                            >
                              [{field.fileType}]
                            </span>
                            {!isAuto && (
                              <span className="text-[11px] text-slate-400">(Local)</span>
                            )}
                            {field.ruleNote && (
                              <span className="text-[11px] font-medium text-amber-700">
                                {field.ruleNote}
                              </span>
                            )}
                          </div>

                          <span
                            className={`text-[11px] font-medium ${
                              isAuto
                                ? 'text-blue-700'
                                : isMatched
                                ? 'text-emerald-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {isAuto
                              ? 'Auto Cloud'
                              : isMatched
                              ? 'Matched'
                              : 'Not Found'}
                          </span>
                        </div>

                        <input
                          type="text"
                          value={draftPaths[field.key] ?? ''}
                          onChange={(e) => handleFieldChange(field.key, e.target.value)}
                          aria-label={`${field.key} path`}
                          className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={handleReset}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSaving ? 'Saving...' : 'Save Paths'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
