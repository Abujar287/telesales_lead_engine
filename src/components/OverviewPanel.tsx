import { useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FolderOpen,
  FolderUp,
  Play,
} from 'lucide-react';
import { PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type { LoadDataResponse, PathMap, SegmentId } from '../types';

interface OverviewPanelProps {
  paths: PathMap;
  loadResult: LoadDataResponse | null;
  isLoading: boolean;
  uploadProgress: string | null;
  onRunLoad: () => void;
  onOpenSettings: () => void;
  onInspectSegment: (segment: SegmentId) => void;
  onUploadFolder: (files: FileList) => Promise<void>;
}

export function OverviewPanel({
  paths,
  loadResult,
  isLoading,
  uploadProgress,
  onRunLoad,
  onOpenSettings,
  onInspectSegment,
  onUploadFolder,
}: OverviewPanelProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const multiFileInputRef = useRef<HTMLInputElement | null>(null);
  const hasErrors = Boolean(loadResult && loadResult.errors.length > 0);

  return (
    <div className="bg-white rounded-b-lg">
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadFolder(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={multiFileInputRef}
        type="file"
        multiple
        accept=".xlsx,.xls,.csv,.txt"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadFolder(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
        aria-hidden="true"
      />

      {/* Action or Status Banner */}
      {!loadResult && !isLoading && (
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Pipeline Paths Configured ({PATH_DEFINITIONS.length} sources across 5 segments)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {uploadProgress
                ? uploadProgress
                : 'Files across multiple folders? Select one folder at a time, pick multiple files, or use Local FastAPI in Path Settings.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={Boolean(uploadProgress)}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <FolderUp className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>{uploadProgress ? 'Loading...' : 'Select Folder'}</span>
            </button>
            <button
              type="button"
              disabled={Boolean(uploadProgress)}
              onClick={() => multiFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <span>Select Multiple Files</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit Paths</span>
            </button>
            <button
              type="button"
              onClick={onRunLoad}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Run & Load All Data</span>
            </button>
          </div>
        </div>
      )}

      {hasErrors && loadResult && (
        <div className="border-b border-amber-200 bg-amber-50/60 px-5 py-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="text-xs text-amber-900">
                <span className="font-semibold">
                  {loadResult.errors.length} of {loadResult.summary.totalFilesCount} local paths are not on the cloud server filesystem.
                </span>{' '}
                <span className="text-amber-800">
                  {uploadProgress
                    ? uploadProgress
                    : 'If your files are in multiple folders, you can pick folders one by one, use Select Multiple Files, or browse each row in Path Settings.'}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={Boolean(uploadProgress)}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <FolderUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{uploadProgress ? 'Loading...' : 'Select Folder'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(uploadProgress)}
                onClick={() => multiFileInputRef.current?.click()}
                className="rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-50 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                Select Multiple Files
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-50 whitespace-nowrap shrink-0"
              >
                Configure File Paths
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Overview Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">Segment</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Variable</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Type</th>
              <th className="py-2.5 px-3 font-semibold">Configured File Path / URL</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Rows</th>
              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Load Time</th>
              <th className="py-2.5 pl-3 pr-5 font-semibold whitespace-nowrap">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {PATH_DEFINITIONS.map((def) => {
              const seg = SEGMENTS.find((s) => s.id === def.segment);
              const fileRes = loadResult?.files[def.key];
              const currentPath = paths[def.key] || '';

              return (
                <tr key={def.key} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onInspectSegment(def.segment)}
                      className="font-medium text-slate-700 hover:text-blue-700 hover:underline text-left"
                    >
                      {seg?.tabLabel}
                    </button>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <code className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800">
                      {def.key}
                    </code>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="font-mono text-[11px] font-medium text-slate-500">
                      [{def.fileType}]
                    </span>
                  </td>
                  <td className="py-2.5 px-3 max-w-md">
                    <div
                      className="font-mono text-[11px] text-slate-600 truncate"
                      title={currentPath}
                    >
                      {currentPath || '—'}
                    </div>
                    {def.key === 'previous_month' && fileRes?.status === 'success' && (
                      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        Sheet1 (Dialed): {(fileRes.dialedCount ?? 0).toLocaleString()} · Sheet2 (Answered):{' '}
                        {(fileRes.answeredCount ?? 0).toLocaleString()}
                      </div>
                    )}
                    {fileRes?.status === 'error' && fileRes.error && (
                      <div className="mt-0.5 text-[11px] text-red-600 truncate" title={fileRes.error}>
                        {fileRes.error}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                    {isLoading && !fileRes
                      ? '…'
                      : fileRes
                      ? fileRes.rowCount.toLocaleString()
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {fileRes ? `${fileRes.loadTimeMs} ms` : '—'}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 whitespace-nowrap">
                    {!fileRes ? (
                      <span className="inline-flex items-center gap-1.5 text-slate-500">
                        <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        <span>Not run</span>
                      </span>
                    ) : fileRes.status === 'success' ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        <span>
                          {fileRes.sourceMode === 'browser_upload'
                            ? 'Readable (Local)'
                            : 'Readable'}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
                        <AlertCircle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                        <span>Not found</span>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {loadResult && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 text-xs text-slate-500 tabular-nums">
          <span>
            Last run: {new Date(loadResult.summary.lastRunAt).toLocaleTimeString()} · Total execution:{' '}
            {loadResult.summary.totalDurationMs} ms
          </span>
          <span>
            {loadResult.summary.readableFilesCount} readable · {loadResult.summary.missingFilesCount} missing
          </span>
        </div>
      )}
    </div>
  );
}
