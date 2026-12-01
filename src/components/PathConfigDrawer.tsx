import { useEffect, useRef, useState } from 'react';
import { FolderUp, RotateCcw, Save, Upload, X } from 'lucide-react';
import { DEFAULT_PATHS, PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type { LoadDataResponse, PathKey, PathMap } from '../types';

interface PathConfigDrawerProps {
  isOpen: boolean;
  paths: PathMap;
  apiBaseUrl: string;
  loadResult: LoadDataResponse | null;
  isSaving: boolean;
  uploadProgress: string | null;
  uploadStatusNotice: string | null;
  onClose: () => void;
  onChangeApiBaseUrl: (url: string) => void;
  onSaveAndApply: (nextPaths: PathMap) => Promise<void>;
  onResetDefaults: () => Promise<void>;
  onUploadSingleFile: (key: PathKey, file: File) => Promise<void>;
  onUploadFolder: (files: FileList, activePaths?: PathMap) => Promise<void>;
}

export function PathConfigDrawer({
  isOpen,
  paths,
  apiBaseUrl,
  loadResult,
  isSaving,
  uploadProgress,
  uploadStatusNotice,
  onClose,
  onChangeApiBaseUrl,
  onSaveAndApply,
  onResetDefaults,
  onUploadSingleFile,
  onUploadFolder,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [draftApiUrl, setDraftApiUrl] = useState<string>(apiBaseUrl);
  const [uploadingKey, setUploadingKey] = useState<PathKey | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const multiFileInputRef = useRef<HTMLInputElement | null>(null);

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
    await onSaveAndApply(draftPaths);
  };

  const handleSingleFileChange = async (key: PathKey, fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setUploadingKey(key);
    try {
      await onUploadSingleFile(key, file);
    } finally {
      setUploadingKey(null);
    }
  };

  const handleFolderChange = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    await onUploadFolder(fileList, draftPaths);
    if (folderInputRef.current) {
      folderInputRef.current.value = '';
    }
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
        className="fixed inset-0 bg-slate-900/30 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over panel */}
      <div className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="path-drawer-title" className="text-base font-bold text-slate-900">
              Segment-Wise File Path Manager
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Configure local Excel/CSV paths and Google Sheet URLs. Saved persistently to browser storage and backend config.json.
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

        {/* Execution Backend & Local Folder Picker Bar */}
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
                Cloud Server (Browser Upload)
              </button>
              <button
                type="button"
                onClick={() =>
                  setDraftApiUrl(draftApiUrl.trim() || 'http://localhost:8000')
                }
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  isLocalFastApi
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Local FastAPI (H:\ Drive Direct)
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

          {isLocalFastApi ? (
            <p className="text-[11px] text-slate-600">
              Run <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">uvicorn backend.main:app --port 8000</code> on your Windows PC, then click <strong>Save & Apply Paths</strong> to read <code className="font-mono">H:\My Drive\...</code> directly from disk.
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-800">
                  Load files directly from your computer
                </p>
                <p className="text-[11px] text-slate-500">
                  {uploadProgress
                    ? uploadProgress
                    : 'Files across multiple folders? Pick folders one by one, use Select Multiple Files, or Browse each row below.'}
                </p>
              </div>

              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={(e) => handleFolderChange(e.target.files)}
                className="hidden"
                aria-hidden="true"
              />
              <input
                ref={multiFileInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,.txt"
                onChange={(e) => {
                  handleFolderChange(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
                aria-hidden="true"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSaving || Boolean(uploadProgress)}
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FolderUp className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  <span>{uploadProgress ? 'Loading...' : 'Select Folder'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving || Boolean(uploadProgress)}
                  onClick={() => multiFileInputRef.current?.click()}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Select Multiple Files
                </button>
              </div>
            </div>
          )}

          {(loadResult || uploadStatusNotice) && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700 tabular-nums flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-900">
                {uploadStatusNotice ||
                  `Total paths: ${loadResult?.summary.totalFilesCount ?? PATH_DEFINITIONS.length} · Found: ${loadResult?.summary.readableFilesCount ?? 0} · Missing: ${loadResult?.summary.missingFilesCount ?? 0}`}
              </span>
              {loadResult && (
                <span className="font-mono text-slate-500">
                  {loadResult.summary.readableFilesCount}/{loadResult.summary.totalFilesCount} ready
                </span>
              )}
            </div>
          )}
        </div>

        {/* Scrollable 5-segment form */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {SEGMENTS.map((segment) => {
            const fields = PATH_DEFINITIONS.filter((d) => d.segment === segment.id);
            return (
              <section key={segment.id} className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <h3 className="text-xs font-bold tracking-tight text-slate-900">
                    {segment.title}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">{segment.description}</p>
                </div>

                <div className="space-y-3">
                  {fields.map((field, index) => {
                    const lastFileStatus = loadResult?.files[field.key];
                    const statusState = !lastFileStatus
                      ? 'idle'
                      : lastFileStatus.status === 'success'
                      ? 'success'
                      : 'error';
                    const isRowUploading = uploadingKey === field.key;

                    return (
                      <div
                        key={field.key}
                        className="rounded-lg border border-slate-200 bg-slate-50/50 p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                              {index + 1}.
                            </span>
                            <code className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                              {field.key}
                            </code>
                            <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                              [{field.fileType}]
                            </span>
                            {field.hint && (
                              <span className="text-[11px] text-slate-500">
                                ({field.hint})
                              </span>
                            )}
                          </div>

                          {/* Live status dot + accessible label */}
                          <div
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium"
                            title={
                              statusState === 'error'
                                ? lastFileStatus?.error
                                : statusState === 'success'
                                ? `${lastFileStatus?.rowCount.toLocaleString()} rows loaded`
                                : 'Not verified yet'
                            }
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                statusState === 'success'
                                  ? 'bg-emerald-600'
                                  : statusState === 'error'
                                  ? 'bg-red-600'
                                  : 'bg-slate-300'
                              }`}
                              aria-hidden="true"
                            />
                            <span
                              className={
                                statusState === 'success'
                                  ? 'text-emerald-700'
                                  : statusState === 'error'
                                  ? 'text-red-700'
                                  : 'text-slate-500'
                              }
                            >
                              {isRowUploading
                                ? 'Loading...'
                                : statusState === 'success'
                                ? lastFileStatus?.sourceMode === 'browser_upload'
                                  ? `Readable (${lastFileStatus.rowCount.toLocaleString()} rows · Browser)`
                                  : `Readable (${lastFileStatus?.rowCount.toLocaleString()} rows)`
                                : statusState === 'error'
                                ? 'Not found'
                                : 'Not run'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={draftPaths[field.key] ?? ''}
                            onChange={(e) => handleFieldChange(field.key, e.target.value)}
                            aria-label={`${field.key} path`}
                            className="flex-1 min-w-0 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                          />

                          {field.fileType !== 'URL' && (
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0">
                              <Upload className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                              <span>{isRowUploading ? 'Uploading...' : 'Upload'}</span>
                              <input
                                type="file"
                                accept={field.fileType === 'CSV' ? '.csv,.txt' : '.xlsx,.xls'}
                                disabled={isRowUploading}
                                onChange={(e) => {
                                  handleSingleFileChange(field.key, e.target.files);
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>

                        {statusState === 'error' && lastFileStatus?.error && (
                          <p className="mt-1.5 text-[11px] text-red-600 break-all">
                            {lastFileStatus.error}
                          </p>
                        )}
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
            <span>Reset to Default</span>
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
              <span>{isSaving ? 'Saving & Loading...' : 'Save & Apply Paths'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
