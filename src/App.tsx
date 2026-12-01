import { useCallback, useEffect, useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { KpiSummaryGrid } from './components/KpiSummaryGrid';
import { OverviewPanel } from './components/OverviewPanel';
import { PathConfigDrawer } from './components/PathConfigDrawer';
import { SegmentDataView } from './components/SegmentDataView';
import { SegmentTabs } from './components/SegmentTabs';
import {
  DEFAULT_PATHS,
  LOCAL_STORAGE_PATHS_KEY,
  PATH_DEFINITIONS,
} from './lib/defaultPaths';
import type { LoadDataResponse, PathKey, PathMap, TabId } from './types';

const LOCAL_STORAGE_API_URL_KEY = 'telesales_lead_engine_api_url_v1';

function loadLocalPaths(): PathMap {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_PATHS_KEY);
    if (!raw) return { ...DEFAULT_PATHS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_PATHS, ...parsed };
  } catch {
    return { ...DEFAULT_PATHS };
  }
}

function saveLocalPaths(paths: PathMap): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_PATHS_KEY, JSON.stringify(paths));
  } catch {
    // Ignore storage quota errors
  }
}

function loadApiBaseUrl(): string {
  try {
    return window.localStorage.getItem(LOCAL_STORAGE_API_URL_KEY) || '';
  } catch {
    return '';
  }
}

function normalizeSlash(p: string): string {
  return p.replace(/\\/g, '/').trim().toLowerCase();
}

function getBaseFilename(filePath: string): string {
  const normalized = normalizeSlash(filePath);
  const parts = normalized.split('/');
  return parts[parts.length - 1] || '';
}

function getTailPath(filePath: string): string {
  const parts = normalizeSlash(filePath).split('/').filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join('/') : parts[0] || '';
}

export default function App() {
  const [paths, setPaths] = useState<PathMap>(() => loadLocalPaths());
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => loadApiBaseUrl());
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSavingPaths, setIsSavingPaths] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [uploadStatusNotice, setUploadStatusNotice] = useState<string | null>(null);
  const [loadResult, setLoadResult] = useState<LoadDataResponse | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const handleChangeApiBaseUrl = useCallback((url: string) => {
    const clean = url.trim().replace(/\/+$/, '');
    setApiBaseUrl(clean);
    try {
      window.localStorage.setItem(LOCAL_STORAGE_API_URL_KEY, clean);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Sync backend config.json on mount
  useEffect(() => {
    let cancelled = false;
    const syncConfig = async () => {
      try {
        const hasLocal = Boolean(window.localStorage.getItem(LOCAL_STORAGE_PATHS_KEY));
        if (hasLocal) {
          const local = loadLocalPaths();
          await fetch(`${apiBaseUrl}/api/config`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths: local }),
          });
        } else {
          const res = await fetch(`${apiBaseUrl}/api/config`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled && data?.paths) {
              const merged = { ...DEFAULT_PATHS, ...data.paths };
              setPaths(merged);
              saveLocalPaths(merged);
            }
          }
        }
      } catch {
        // Non-blocking on initial mount
      }
    };
    syncConfig();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  const runLoadData = useCallback(
    async (targetPaths: PathMap, overrideBaseUrl?: string): Promise<LoadDataResponse | null> => {
      const base = overrideBaseUrl !== undefined ? overrideBaseUrl : apiBaseUrl;
      setIsLoading(true);
      setApiError(null);
      try {
        const res = await fetch(`${base}/api/load-data`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paths: targetPaths }),
        });
        if (!res.ok) {
          throw new Error(`Backend returned HTTP ${res.status}`);
        }
        const data: LoadDataResponse = await res.json();
        setLoadResult(data);
        return data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load pipeline data';
        setApiError(
          base
            ? `Could not connect to local backend at ${base}. Make sure uvicorn backend.main:app --port 8000 is running (${msg}).`
            : msg
        );
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [apiBaseUrl]
  );

  const handleSaveAndApplyPaths = async (nextPaths: PathMap) => {
    setIsSavingPaths(true);
    setApiError(null);
    const activeBase = loadApiBaseUrl();
    try {
      setPaths(nextPaths);
      saveLocalPaths(nextPaths);

      await fetch(`${activeBase}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: nextPaths }),
      });

      await runLoadData(nextPaths, activeBase);
      setIsDrawerOpen(false);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to save configuration');
    } finally {
      setIsSavingPaths(false);
    }
  };

  const handleResetDefaults = async () => {
    const defaults = { ...DEFAULT_PATHS };
    setPaths(defaults);
    saveLocalPaths(defaults);
    try {
      await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: defaults }),
      });
    } catch {
      // Non-blocking if backend unavailable
    }
  };

  const handleUploadSingleFile = async (key: PathKey, file: File) => {
    setApiError(null);
    setUploadStatusNotice(null);
    try {
      const res = await fetch(
        `/api/upload-source?key=${encodeURIComponent(key)}&fileName=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        }
      );
      const data: LoadDataResponse & { error?: string } = await res.json();
      if (!res.ok) {
        if (data.summary) setLoadResult(data);
        throw new Error(data.error || `Failed to upload ${file.name}`);
      }
      setLoadResult(data);
      setUploadStatusNotice(
        `Uploaded "${file.name}" for ${key} · Total paths found: ${data.summary.readableFilesCount} / ${data.summary.totalFilesCount} (${data.summary.missingFilesCount} remaining)`
      );
    } catch (err) {
      setApiError(err instanceof Error ? err.message : `Failed to load ${file.name}`);
    }
  };

  const processMappedFileEntries = async (
    entries: Array<{ file: File; relPath: string }>,
    mappingPaths: PathMap
  ) => {
    setApiError(null);
    setUploadStatusNotice(null);

    if (mappingPaths !== paths) {
      setPaths(mappingPaths);
      saveLocalPaths(mappingPaths);
    }

    const localDefs = PATH_DEFINITIONS.filter(
      (d) => d.fileType !== 'URL' && Boolean((mappingPaths[d.key] || '').trim())
    );
    const totalMappedPaths = PATH_DEFINITIONS.length;

    const matches: Array<{ key: PathKey; file: File }> = [];
    for (const def of localDefs) {
      const targetPath = (mappingPaths[def.key] || '').trim();
      const expectedName = getBaseFilename(targetPath);
      const expectedTail = getTailPath(targetPath);
      if (!expectedName) continue;

      const matched =
        entries.find(
          (entry) =>
            entry.relPath && expectedTail && entry.relPath.endsWith(expectedTail)
        ) ||
        entries.find(
          (entry) => entry.file.name.trim().toLowerCase() === expectedName
        );

      if (matched) {
        matches.push({ key: def.key, file: matched.file });
      }
    }

    if (matches.length === 0) {
      setApiError(
        `Selected 0 of ${localDefs.length} mapped local paths (${totalMappedPaths} total paths) from ${entries.length} scanned files. Only files matching your configured path filenames are selected.`
      );
      return;
    }

    const ignoredCount = Math.max(0, entries.length - matches.length);
    const failedUploads: string[] = [];

    try {
      for (let i = 0; i < matches.length; i++) {
        const { key, file } = matches[i];
        setUploadProgress(
          `Selected ${matches.length} mapped files of ${localDefs.length} local paths (${totalMappedPaths} total) · Uploading ${i + 1}/${matches.length}: ${file.name}`
        );
        const res = await fetch(
          `/api/upload-source?key=${encodeURIComponent(key)}&fileName=${encodeURIComponent(file.name)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
          }
        );
        const data: LoadDataResponse & { error?: string } = await res.json();
        if (!res.ok) {
          failedUploads.push(`${file.name}: ${data.error || res.statusText}`);
        }
        if (data.summary) {
          setLoadResult(data);
        }
      }

      setUploadProgress(
        `Uploaded ${matches.length} mapped files · Syncing Google Sheet & totals...`
      );
      const finalData = await runLoadData(mappingPaths, '');

      if (finalData) {
        const ignoredPart = ignoredCount > 0 ? ` (${ignoredCount} unmapped files skipped)` : '';
        setUploadStatusNotice(
          `Selected & uploaded ${matches.length} of ${localDefs.length} mapped local paths${ignoredPart} · Total found: ${finalData.summary.readableFilesCount} / ${finalData.summary.totalFilesCount} (${finalData.summary.missingFilesCount} remaining)`
        );
      }

      if (failedUploads.length > 0) {
        setApiError(`Some files failed to parse: ${failedUploads.join('; ')}`);
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Folder upload failed');
    } finally {
      setUploadProgress(null);
    }
  };

  const handleUploadFolder = async (fileList: FileList, overridePaths?: PathMap) => {
    const entries = Array.from(fileList).map((file) => ({
      file,
      relPath: normalizeSlash(
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      ),
    }));
    await processMappedFileEntries(entries, overridePaths ?? paths);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <HeaderBar
        isLoading={isLoading}
        summary={loadResult?.summary ?? null}
        onRunLoad={() => runLoadData(paths)}
        onOpenSettings={() => setIsDrawerOpen(true)}
      />

      <main className="mx-auto max-w-[1440px] px-6 py-6 space-y-6">
        {apiError && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            {apiError}
          </div>
        )}

        {uploadStatusNotice && !apiError && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 tabular-nums"
          >
            {uploadStatusNotice}
          </div>
        )}

        {/* 1. Top KPI Summary Cards */}
        <KpiSummaryGrid
          summary={loadResult?.summary ?? null}
          isLoading={isLoading}
          onSelectSegment={(seg) => setActiveTab(seg)}
        />

        {/* 2. Segment Breakdown Tabs & Data Grid */}
        <section
          aria-label="Segment Data Explorer"
          className="rounded-lg border border-slate-200 bg-white"
        >
          <SegmentTabs
            activeTab={activeTab}
            summary={loadResult?.summary ?? null}
            onChangeTab={setActiveTab}
          />

          {activeTab === 'overview' ? (
            <OverviewPanel
              paths={paths}
              loadResult={loadResult}
              isLoading={isLoading}
              uploadProgress={uploadProgress}
              onRunLoad={() => runLoadData(paths)}
              onOpenSettings={() => setIsDrawerOpen(true)}
              onInspectSegment={(seg) => setActiveTab(seg)}
              onUploadFolder={handleUploadFolder}
            />
          ) : (
            <SegmentDataView
              segment={activeTab}
              apiBaseUrl={apiBaseUrl}
              loadResult={loadResult}
              onRunLoad={() => runLoadData(paths)}
              onOpenSettings={() => setIsDrawerOpen(true)}
            />
          )}
        </section>
      </main>

      {/* Three-Dot Path Configuration Drawer */}
      <PathConfigDrawer
        isOpen={isDrawerOpen}
        paths={paths}
        apiBaseUrl={apiBaseUrl}
        loadResult={loadResult}
        isSaving={isSavingPaths}
        uploadProgress={uploadProgress}
        uploadStatusNotice={uploadStatusNotice}
        onClose={() => setIsDrawerOpen(false)}
        onChangeApiBaseUrl={handleChangeApiBaseUrl}
        onSaveAndApply={handleSaveAndApplyPaths}
        onResetDefaults={handleResetDefaults}
        onUploadSingleFile={handleUploadSingleFile}
        onUploadFolder={(files, draftPaths) => handleUploadFolder(files, draftPaths)}
      />
    </div>
  );
}
