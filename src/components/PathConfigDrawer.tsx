import { useEffect, useState } from 'react';
import { RotateCcw, Save, X } from 'lucide-react';
import { DEFAULT_PATHS, PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type { PathMap } from '../types';

interface PathConfigDrawerProps {
  isOpen: boolean;
  paths: PathMap;
  isSaving: boolean;
  onClose: () => void;
  onSavePaths: (nextPaths: PathMap) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

export function PathConfigDrawer({
  isOpen,
  paths,
  isSaving,
  onClose,
  onSavePaths,
  onResetDefaults,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);

  useEffect(() => {
    if (isOpen) {
      setDraftPaths(paths);
    }
  }, [isOpen, paths]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleReset = async () => {
    setDraftPaths({ ...DEFAULT_PATHS });
    await onResetDefaults();
  };

  const handleSave = async () => {
    await onSavePaths(draftPaths);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="path-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/30"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="path-drawer-title" className="text-base font-bold text-slate-900">
              Path Settings
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Edit all 16 source paths across the 5 segments. Saved to localStorage and config.json.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Path Settings"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable 5-Segment Path Inputs */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {SEGMENTS.map((segment) => {
            const fields = PATH_DEFINITIONS.filter((d) => d.segment === segment.id);
            return (
              <div key={segment.id} className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1">
                  <h3 className="text-xs font-bold text-slate-900">{segment.title}</h3>
                  <span className="font-mono text-[11px] text-slate-500">
                    {fields.length} {fields.length === 1 ? 'path' : 'paths'}
                  </span>
                </div>
                <div className="space-y-2">
                  {fields.map((field) => (
                    <div key={field.key} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <code className="font-mono font-semibold text-slate-800">
                            {field.key}
                          </code>
                          <span className="text-slate-500">{field.label}</span>
                          {field.ruleNote && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] text-amber-800">
                              {field.ruleNote}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">
                          {field.fileType === 'GOOGLE SHEET - AUTO' ? 'CSV URL' : field.fileType}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={draftPaths[field.key] ?? ''}
                        onChange={(e) =>
                          setDraftPaths((prev) => ({
                            ...prev,
                            [field.key]: e.target.value,
                          }))
                        }
                        aria-label={`${field.key} path`}
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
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
