import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderSelectorBar } from './components/FolderSelectorBar';
import { HeaderBar } from './components/HeaderBar';
import { KpiSummaryGrid } from './components/KpiSummaryGrid';
import { MappedSegmentsList } from './components/MappedSegmentsList';
import { PathConfigDrawer } from './components/PathConfigDrawer';
import { ProcessingQueuePanel } from './components/ProcessingQueuePanel';
import { SegmentDataView } from './components/SegmentDataView';
import { SegmentTabs } from './components/SegmentTabs';
import {
  AUTO_PATH_DEFINITIONS,
  DEFAULT_PATHS,
  DEFAULT_RECENT_FOLDERS,
  LOCAL_PATH_DEFINITIONS,
  LOCAL_STORAGE_PATHS_KEY,
  LOCAL_STORAGE_RECENT_FOLDERS_KEY,
  PATH_DEFINITIONS,
  SEGMENTS,
} from './lib/defaultPaths';
import type {
  LoadDataResponse,
  MatchFilter,
  PathKey,
  PathMap,
  ProcessingQueueItem,
  SegmentId,
  StagedMatchInfo,
  TabId,
} from './types';

const LOCAL_STORAGE_API_URL_KEY = 'telesales_lead_engine_api_url_v1';
const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB chunks stay safely under Cloud Run's 32 MB body cap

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

function loadRecentFolders(): string[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_RECENT_FOLDERS_KEY);
    if (!raw) return [...DEFAULT_RECENT_FOLDERS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_RECENT_FOLDERS];
  } catch {
    return [...DEFAULT_RECENT_FOLDERS];
  }
}

function saveRecentFolders(folders: string[]): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_RECENT_FOLDERS_KEY, JSON.stringify(folders));
  } catch {
    // Ignore storage errors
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

function normalizeDisplaySlash(p: string): string {
  return p.replace(/\\/g, '/').trim();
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  const text = await res.text().catch(() => '');
  if (!text) return `${fallback} (HTTP ${res.status})`;
  try {
    const json = JSON.parse(text);
    return json.error || `${fallback} (HTTP ${res.status})`;
  } catch {
    return `${fallback} (HTTP ${res.status})`;
  }
}

export default function App() {
  const [paths, setPaths] = useState<PathMap>(() => loadLocalPaths());
  const [recentFolders, setRecentFolders] = useState<string[]>(() => loadRecentFolders());
  const [selectedFolderName, setSelectedFolderName] = useState<string>('');
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => loadApiBaseUrl());

  // Instant recursive in-memory folder + subfolder scan state (strictly 15 local files; zero file-content reading)
  const [lastScannedFiles, setLastScannedFiles] = useState<
    Array<{ file: File; relPath: string; displayRelPath: string }>
  >([]);
  const [stagedMatches, setStagedMatches] = useState<Partial<Record<PathKey, StagedMatchInfo>>>({});
  const [activeFilter, setActiveFilter] = useState<MatchFilter>('all');
  const [lastScanInfo, setLastScanInfo] = useState<string | null>(null);

  // Sequential queue & processing state
  const [queueItems, setQueueItems] = useState<ProcessingQueueItem[]>([]);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const timerRef = useRef<number | null>(null);

  // Drawer & Results state
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isSavingPaths, setIsSavingPaths] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processProgress, setProcessProgress] = useState<string | null>(null);
  const [loadResult, setLoadResult] = useState<LoadDataResponse | null>(null);
  const [activeResultTab, setActiveResultTab] = useState<TabId>('retention_raw');
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  const handleChangeApiBaseUrl = useCallback((url: string) => {
    const clean = url.trim().replace(/\/+$/, '');
    setApiBaseUrl(clean);
    try {
      window.localStorage.setItem(LOCAL_STORAGE_API_URL_KEY, clean);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Sync backend config.json silently on mount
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

  // Fast recursive filename-only matching across main folder + all subfolders (<50ms, zero file reading)
  const applyFolderEntriesAgainstPaths = useCallback(
    (
      entries: Array<{ file: File; relPath: string; displayRelPath: string }>,
      targetPaths: PathMap
    ) => {
      const t0 = performance.now();
      const activeLocalDefs = LOCAL_PATH_DEFINITIONS.filter((d) =>
        Boolean((targetPaths[d.key] || '').trim())
      );

      const nextMatches: Partial<Record<PathKey, StagedMatchInfo>> = {};

      for (const def of activeLocalDefs) {
        const configured = (targetPaths[def.key] || '').trim();
        const expectedName = getBaseFilename(configured);
        const expectedTail = getTailPath(configured);
        if (!expectedName) continue;

        const found =
          entries.find(
            (e) =>
              e.relPath &&
              expectedTail &&
              (e.relPath === expectedTail || e.relPath.endsWith(`/${expectedTail}`))
          ) || entries.find((e) => e.file.name.trim().toLowerCase() === expectedName);

        if (found) {
          nextMatches[def.key] = {
            key: def.key,
            file: found.file,
            matchedRelativePath: found.displayRelPath,
            matchedAt: Date.now(),
          };
        }
      }

      setStagedMatches(nextMatches);

      const scanMs = Math.max(1, Math.round(performance.now() - t0));
      const rootFolder = entries[0]?.displayRelPath.split('/')[0] || '';
      if (rootFolder) {
        setSelectedFolderName(rootFolder);
        setRecentFolders((prev) => {
          const updated = [rootFolder, ...prev.filter((f) => f !== rootFolder)].slice(0, 8);
          saveRecentFolders(updated);
          return updated;
        });
      }

      const subfolderCount = new Set(
        entries
          .map((e) => {
            const parts = e.displayRelPath.split('/');
            return parts.length > 2 ? parts.slice(0, -1).join('/') : '';
          })
          .filter(Boolean)
      ).size;

      const totalMatched = Object.keys(nextMatches).length;
      setLastScanInfo(
        `Scanned ${entries.length.toLocaleString()} files${
          subfolderCount > 0 ? ` across ${subfolderCount} subfolders` : ''
        } in ${scanMs}ms · ${totalMatched} of ${LOCAL_PATH_DEFINITIONS.length} local matched`
      );
    },
    []
  );

  const handleSelectFolderFiles = useCallback(
    (fileList: FileList) => {
      setApiError(null);
      const entries = Array.from(fileList).map((file) => {
        const rawRel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        return {
          file,
          relPath: normalizeSlash(rawRel),
          displayRelPath: normalizeDisplaySlash(rawRel),
        };
      });
      setLastScannedFiles(entries);
      applyFolderEntriesAgainstPaths(entries, paths);
    },
    [applyFolderEntriesAgainstPaths, paths]
  );

  const handleClearMatches = useCallback(() => {
    setStagedMatches({});
    setLastScannedFiles([]);
    setSelectedFolderName('');
    setLastScanInfo(null);
    setQueueItems([]);
  }, []);

  const handleSelectRecentFolder = useCallback((folderPath: string) => {
    setSelectedFolderName(folderPath);
    if (!folderPath) return;
    setLastScanInfo(
      `Selected reference: ${folderPath} — click Select Folder to scan main folder & subfolders`
    );
  }, []);

  const handleSavePaths = async (nextPaths: PathMap) => {
    setIsSavingPaths(true);
    setApiError(null);
    try {
      setPaths(nextPaths);
      saveLocalPaths(nextPaths);

      await fetch(`${apiBaseUrl}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: nextPaths }),
      });

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths);
      }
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
      await fetch(`${apiBaseUrl}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: defaults }),
      });
    } catch {
      // Non-blocking
    }
    if (lastScannedFiles.length > 0) {
      applyFolderEntriesAgainstPaths(lastScannedFiles, defaults);
    }
  };

  const updateQueueItem = useCallback(
    (key: PathKey, patch: Partial<ProcessingQueueItem>) => {
      setQueueItems((prev) =>
        prev.map((item) => (item.key === key ? { ...item, ...patch } : item))
      );
    },
    []
  );

  const handleProcessSelected = async () => {
    const localKeys = LOCAL_PATH_DEFINITIONS.filter((d) =>
      Boolean(stagedMatches[d.key])
    ).map((d) => d.key);
    const autoKeys = AUTO_PATH_DEFINITIONS.map((d) => d.key);
    const keysToProcess = Array.from(new Set<PathKey>([...localKeys, ...autoKeys]));

    // Build initial queue items in segment order
    const orderedDefs = PATH_DEFINITIONS.filter((d) => keysToProcess.includes(d.key));
    const initialQueue: ProcessingQueueItem[] = orderedDefs.map((def) => {
      const isAuto = def.fileType === 'GOOGLE SHEET - AUTO';
      const stagedFile = stagedMatches[def.key]?.file;
      const fallbackName = paths[def.key]?.replace(/\\/g, '/').split('/').pop() || def.label;

      return {
        key: def.key,
        fileName: isAuto ? `${def.label} (Google Sheet)` : stagedFile?.name || fallbackName,
        sizeLabel: isAuto
          ? 'Live CSV'
          : stagedFile
          ? formatFileSize(stagedFile.size)
          : 'Server Path',
        ruleBadge: isAuto
          ? 'Auto Google Sheet'
          : def.key === 'previous_month'
          ? 'Sheet1 = Dialed | Sheet2 = Answered'
          : undefined,
        status: 'queued',
        progressPct: 0,
      };
    });

    setQueueItems(initialQueue);
    setIsProcessing(true);
    setApiError(null);
    setElapsedMs(0);

    const startWall = performance.now();
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
    }
    timerRef.current = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - startWall));
    }, 100);

    try {
      // Reset batch on backend before starting sequential run
      await fetch(`${apiBaseUrl}/api/reset-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths, selectedKeys: keysToProcess }),
      });

      let latestData: LoadDataResponse | null = null;
      let firstSuccessSegment: SegmentId | null = null;

      // Process each selected item strictly one-by-one sequentially
      for (let i = 0; i < initialQueue.length; i++) {
        const item = initialQueue[i];
        const stagedFile = stagedMatches[item.key]?.file;

        updateQueueItem(item.key, { status: 'active', progressPct: 10 });
        setProcessProgress(
          `Processing ${i + 1} / ${initialQueue.length}: ${item.fileName}`
        );

        try {
          if (stagedFile && !apiBaseUrl) {
            // Chunked sequential upload avoids Cloud Run's 32 MB single-request limit
            const totalChunks = Math.max(1, Math.ceil(stagedFile.size / CHUNK_SIZE_BYTES));
            const uploadId = `${item.key}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

            for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
              const startByte = chunkIdx * CHUNK_SIZE_BYTES;
              const endByte = Math.min(stagedFile.size, startByte + CHUNK_SIZE_BYTES);
              const chunkBlob = stagedFile.slice(startByte, endByte);

              const chunkRes = await fetch(
                `/api/upload-chunk?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${chunkIdx}&totalChunks=${totalChunks}`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/octet-stream' },
                  body: chunkBlob,
                }
              );
              if (!chunkRes.ok) {
                throw new Error(
                  await parseErrorResponse(chunkRes, `Upload chunk failed for ${stagedFile.name}`)
                );
              }
              const pct = Math.min(80, Math.round(((chunkIdx + 1) / totalChunks) * 80));
              updateQueueItem(item.key, { progressPct: pct });
            }

            updateQueueItem(item.key, { progressPct: 90 });
            const commitRes = await fetch('/api/upload-commit', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                uploadId,
                key: item.key,
                fileName: stagedFile.name,
              }),
            });

            if (!commitRes.ok) {
              throw new Error(
                await parseErrorResponse(commitRes, `Failed to parse ${stagedFile.name}`)
              );
            }

            latestData = (await commitRes.json()) as LoadDataResponse;
          } else {
            // URL (manual_exclude) or server-disk / Local FastAPI path
            updateQueueItem(item.key, { progressPct: 45 });
            const res = await fetch(`${apiBaseUrl}/api/process-single`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ key: item.key, paths }),
            });

            if (!res.ok) {
              throw new Error(
                await parseErrorResponse(res, `Failed to process ${item.fileName}`)
              );
            }
            latestData = (await res.json()) as LoadDataResponse;
          }

          if (latestData) {
            setLoadResult(latestData);
            const fileRes = latestData.files[item.key];
            if (fileRes?.status === 'success') {
              if (!firstSuccessSegment) {
                firstSuccessSegment = fileRes.segment;
              }
              updateQueueItem(item.key, {
                status: 'done',
                progressPct: 100,
                rowCount: fileRes.rowCount,
              });
            } else {
              updateQueueItem(item.key, {
                status: 'error',
                progressPct: 100,
                error: fileRes?.error || 'Failed to read source',
              });
            }
          }
        } catch (fileErr) {
          const msg =
            fileErr instanceof Error
              ? fileErr.message
              : `Failed to process ${item.fileName}`;
          updateQueueItem(item.key, {
            status: 'error',
            progressPct: 100,
            error: msg,
          });
        }
      }

      if (firstSuccessSegment) {
        setActiveResultTab(firstSuccessSegment);
      }
      if (latestData) {
        setProcessProgress(
          `Completed: ${latestData.summary.readableFilesCount} loaded · ${latestData.summary.totalLoadedRows.toLocaleString()} lead rows`
        );
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Sequential processing failed');
    } finally {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setElapsedMs(Math.round(performance.now() - startWall));
      setIsProcessing(false);
    }
  };

  // Strict 15 local file counts (<1ms)
  const totalLocalCount = LOCAL_PATH_DEFINITIONS.length;
  const matchedLocalCount = useMemo(
    () => LOCAL_PATH_DEFINITIONS.filter((d) => Boolean(stagedMatches[d.key])).length,
    [stagedMatches]
  );

  const segmentLocalCounts = useMemo(() => {
    const map = {} as Record<SegmentId, { matched: number; total: number }>;
    for (const seg of SEGMENTS) {
      const segLocalDefs = LOCAL_PATH_DEFINITIONS.filter((d) => d.segment === seg.id);
      const segMatched = segLocalDefs.filter((d) => Boolean(stagedMatches[d.key])).length;
      map[seg.id] = { matched: segMatched, total: segLocalDefs.length };
    }
    return map;
  }, [stagedMatches]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <HeaderBar
        matchedLocalCount={matchedLocalCount}
        totalLocalCount={totalLocalCount}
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

        {/* 1. Top Control Bar: Recursive Folder Picker, Live X out of 15 Counter, Auto Cloud */}
        <FolderSelectorBar
          recentFolders={recentFolders}
          selectedFolderName={selectedFolderName}
          lastScanInfo={lastScanInfo}
          matchedLocalCount={matchedLocalCount}
          totalLocalCount={totalLocalCount}
          isProcessing={isProcessing}
          processProgress={processProgress}
          segmentLocalCounts={segmentLocalCounts}
          onSelectFolderFiles={handleSelectFolderFiles}
          onSelectRecentFolder={handleSelectRecentFolder}
          onClearMatches={handleClearMatches}
          onProcessSelected={handleProcessSelected}
        />

        {/* 2. Sequential File Processing Progress Queue */}
        <ProcessingQueuePanel
          items={queueItems}
          isProcessing={isProcessing}
          elapsedMs={elapsedMs}
        />

        {/* 3. Read-Only Matched Status List */}
        <MappedSegmentsList
          paths={paths}
          stagedMatches={stagedMatches}
          activeFilter={activeFilter}
          onChangeFilter={setActiveFilter}
        />

        {/* 4. Processed Data Output (Only loaded after processing starts) */}
        {loadResult && (
          <section aria-label="Processed Data Output" className="space-y-4 pt-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Processed Output ({loadResult.summary.readableFilesCount} loaded ·{' '}
                {loadResult.summary.totalLoadedRows.toLocaleString()} lead rows)
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Elapsed {(elapsedMs / 1000).toFixed(1)}s
              </span>
            </div>

            <KpiSummaryGrid
              summary={loadResult.summary}
              isLoading={isProcessing}
              onSelectSegment={(seg) => setActiveResultTab(seg)}
            />

            <div className="rounded-lg border border-slate-200 bg-white">
              <SegmentTabs
                activeTab={activeResultTab === 'overview' ? 'retention_raw' : activeResultTab}
                summary={loadResult.summary}
                hideOverview={true}
                onChangeTab={(tab) =>
                  setActiveResultTab(tab === 'overview' ? 'retention_raw' : tab)
                }
              />
              <SegmentDataView
                segment={activeResultTab === 'overview' ? 'retention_raw' : activeResultTab}
                apiBaseUrl={apiBaseUrl}
                loadResult={loadResult}
                onRunLoad={handleProcessSelected}
                onOpenSettings={() => setIsDrawerOpen(true)}
              />
            </div>
          </section>
        )}
      </main>

      {/* Three-Dot Path Configuration Drawer */}
      <PathConfigDrawer
        isOpen={isDrawerOpen}
        paths={paths}
        apiBaseUrl={apiBaseUrl}
        stagedMatches={stagedMatches}
        isSaving={isSavingPaths}
        onClose={() => setIsDrawerOpen(false)}
        onChangeApiBaseUrl={handleChangeApiBaseUrl}
        onSavePaths={handleSavePaths}
        onResetDefaults={handleResetDefaults}
      />
    </div>
  );
}
