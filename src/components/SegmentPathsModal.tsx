import { useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';
import {
  inferFileTypeFromPath,
  PATH_DEFINITIONS,
  SEGMENTS,
} from '../lib/defaultPaths';
import type { CustomPathDefinition, PathMap, SegmentId } from '../types';

interface SegmentPathsModalProps {
  segmentId: SegmentId | null;
  paths: PathMap;
  customPaths?: CustomPathDefinition[];
  isSaving: boolean;
  onClose: () => void;
  onSavePaths: (
    nextPaths: PathMap,
    nextCustomPaths?: CustomPathDefinition[]
  ) => Promise<void>;
}

export function SegmentPathsModal({
  segmentId,
  paths,
  customPaths = [],
  isSaving,
  onClose,
  onSavePaths,
}: SegmentPathsModalProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [draftCustomPaths, setDraftCustomPaths] = useState<CustomPathDefinition[]>(customPaths);

  useEffect(() => {
    if (segmentId) {
      setDraftPaths(paths);
      setDraftCustomPaths(customPaths);
    }
  }, [segmentId, paths, customPaths]);

  useEffect(() => {
    if (!segmentId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [segmentId, onClose]);

  if (!segmentId) return null;

  const segment = SEGMENTS.find((s) => s.id === segmentId);
  const builtInFields = PATH_DEFINITIONS.filter((d) => d.segment === segmentId);
  const customFields = draftCustomPaths.filter((cp) => cp.segment === segmentId);
  const totalFieldCount = builtInFields.length + customFields.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="segment-paths-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 id="segment-paths-title" className="text-sm font-bold text-slate-900">
              {segment?.title}
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {totalFieldCount} {totalFieldCount === 1 ? 'path' : 'paths'} · View or edit and save immediately
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Segment Paths"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {builtInFields.map((field) => (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <code className="font-mono font-semibold text-slate-900">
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
                  setDraftPaths((prev) => ({ ...prev, [field.key]: e.target.value }))
                }
                aria-label={`${field.key} path`}
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          ))}

          {customFields.map((field) => (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <code className="font-mono font-semibold text-slate-900">
                    {field.key}
                  </code>
                  <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0 font-mono text-[10px] text-blue-700">
                    Custom
                  </span>
                </div>
                <span className="font-mono text-[10px] text-slate-400">
                  {field.fileType === 'GOOGLE SHEET - AUTO' ? 'CSV URL' : field.fileType}
                </span>
              </div>

              <input
                type="text"
                value={field.path}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftCustomPaths((prev) =>
                    prev.map((cp) =>
                      cp.key === field.key
                        ? { ...cp, path: val, fileType: inferFileTypeFromPath(val) }
                        : cp
                    )
                  );
                }}
                aria-label={`${field.key} path`}
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={async () => {
              await onSavePaths(draftPaths, draftCustomPaths);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isSaving ? 'Saving...' : 'Save Paths'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
