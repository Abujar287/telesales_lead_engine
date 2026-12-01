import { useEffect, useState } from 'react';
import { Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { DEFAULT_PATHS, PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type { ColumnMappingRule, PathKey, PathMap } from '../types';

interface PathConfigDrawerProps {
  isOpen: boolean;
  paths: PathMap;
  columnMappings: ColumnMappingRule[];
  isSaving: boolean;
  onClose: () => void;
  onSaveSettings: (nextPaths: PathMap, nextMappings: ColumnMappingRule[]) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

export function PathConfigDrawer({
  isOpen,
  paths,
  columnMappings,
  isSaving,
  onClose,
  onSaveSettings,
  onResetDefaults,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [draftMappings, setDraftMappings] = useState<ColumnMappingRule[]>(columnMappings);

  // Quick-add form state for New Column Mapping
  const [newTargetKey, setNewTargetKey] = useState<PathKey>('main_cohort');
  const [newColName, setNewColName] = useState<string>('');
  const [newColExpr, setNewColExpr] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setDraftPaths(paths);
      setDraftMappings(columnMappings);
    }
  }, [isOpen, paths, columnMappings]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleAddMapping = () => {
    const cleanName = newColName.trim();
    if (!cleanName) return;
    const rule: ColumnMappingRule = {
      id: `${newTargetKey}_${cleanName}_${Date.now()}`,
      targetKey: newTargetKey,
      columnName: cleanName,
      expression: newColExpr,
    };
    setDraftMappings((prev) => [...prev, rule]);
    setNewColName('');
    setNewColExpr('');
  };

  const handleUpdateMapping = (
    id: string,
    patch: Partial<Pick<ColumnMappingRule, 'targetKey' | 'columnName' | 'expression'>>
  ) => {
    setDraftMappings((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
    );
  };

  const handleRemoveMapping = (id: string) => {
    setDraftMappings((prev) => prev.filter((m) => m.id !== id));
  };

  const handleReset = async () => {
    setDraftPaths({ ...DEFAULT_PATHS });
    setDraftMappings([]);
    await onResetDefaults();
  };

  const handleSave = async () => {
    const cleanMappings = draftMappings.filter((m) => m.columnName.trim().length > 0);
    await onSaveSettings(draftPaths, cleanMappings);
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
              Path Settings & New Column Mapping
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Edit file paths and add custom mapped columns per file. Mapped columns appear automatically in previews.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body: New Column Mapping + Path Inputs */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Section A: New Column Mapping */}
          <section aria-label="New Column Mapping" className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <h3 className="text-xs font-bold text-slate-900">
                New Column Mapping ({draftMappings.length})
              </h3>
              <span className="text-[11px] text-slate-500">
                Value or {'{column}'} template (e.g. Retention or {'{MSISDN}'})
              </span>
            </div>

            {/* Add New Column Row */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <select
                value={newTargetKey}
                onChange={(e) => setNewTargetKey(e.target.value as PathKey)}
                aria-label="Target file"
                className="sm:col-span-4 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {PATH_DEFINITIONS.map((def) => (
                  <option key={def.key} value={def.key}>
                    {def.key} ({def.label})
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="New column name"
                aria-label="New column name"
                className="sm:col-span-3 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />

              <input
                type="text"
                value={newColExpr}
                onChange={(e) => setNewColExpr(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddMapping();
                  }
                }}
                placeholder="Value or {Col}"
                aria-label="Default or mapped value"
                className="sm:col-span-3 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />

              <button
                type="button"
                disabled={!newColName.trim()}
                onClick={handleAddMapping}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add</span>
              </button>
            </div>

            {/* Active Mapped Columns List */}
            {draftMappings.length > 0 && (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                {draftMappings.map((rule) => (
                  <div
                    key={rule.id}
                    className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 px-3 py-2"
                  >
                    <select
                      value={rule.targetKey}
                      onChange={(e) =>
                        handleUpdateMapping(rule.id, {
                          targetKey: e.target.value as PathKey,
                        })
                      }
                      aria-label="Mapped target file"
                      className="sm:col-span-4 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
                    >
                      {PATH_DEFINITIONS.map((def) => (
                        <option key={def.key} value={def.key}>
                          {def.key}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={rule.columnName}
                      onChange={(e) =>
                        handleUpdateMapping(rule.id, { columnName: e.target.value })
                      }
                      aria-label="Mapped column name"
                      className="sm:col-span-3 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />

                    <input
                      type="text"
                      value={rule.expression}
                      onChange={(e) =>
                        handleUpdateMapping(rule.id, { expression: e.target.value })
                      }
                      aria-label="Mapped column value"
                      placeholder="Value or {Col}"
                      className="sm:col-span-4 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleRemoveMapping(rule.id)}
                        aria-label={`Remove ${rule.columnName}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section B: Simple Path Inputs */}
          <section aria-label="File Path Inputs" className="space-y-4">
            <div className="border-b border-slate-200 pb-1.5">
              <h3 className="text-xs font-bold text-slate-900">File Paths (16 Sources)</h3>
            </div>

            {SEGMENTS.map((segment) => {
              const fields = PATH_DEFINITIONS.filter((d) => d.segment === segment.id);
              return (
                <div key={segment.id} className="space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500">
                    {segment.title}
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
                          </div>
                          <span className="font-mono text-[10px] text-slate-400">
                            {field.fileType === 'GOOGLE SHEET - AUTO' ? 'AUTO CSV URL' : field.fileType}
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
          </section>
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
              <span>{isSaving ? 'Saving...' : 'Save & Apply'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
