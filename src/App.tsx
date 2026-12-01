import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Page2DndLists } from './components/Page2DndLists';
import { PathConfigDrawer } from './components/PathConfigDrawer';
import { SegmentPathsModal } from './components/SegmentPathsModal';
import { SequentialProcessTable } from './components/SequentialProcessTable';
import { TopControlBar } from './components/TopControlBar';
import {
  AUTO_PATH_DEFINITIONS,
  DEFAULT_PATHS,
  LOCAL_PATH_DEFINITIONS,
  LOCAL_STORAGE_PATHS_KEY,
  PATH_DEFINITIONS,
  SEGMENTS,
} from './lib/defaultPaths';
import type {
  AppPage,
  CallDetailsFilterConfig,
  LoadDataResponse,
  PathKey,
  PathMap,
  ProcessingQueueItem,
  SegmentId,
  StagedMatchInfo,
} from './types';

function getTodayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function subtractDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) - days * 86400000);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function createDefaultCallFilters(): CallDetailsFilterConfig {
  const today = getTodayIsoLocal();
  return {
    acquisition: {
      dial: { days: 14, startDate: subtractDaysIso(today, 14), endDate: today },
      answer: { days: 30, startDate: subtractDaysIso(today, 30), endDate: today },
    },
    retention: {
      dial: { days: 7, startDate: subtractDaysIso(today, 7), endDate: today },
      answer: { days: 45, startDate: subtractDaysIso(today, 45), endDate: today },
    },
  };
}

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024;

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

function buildQueueFromMatches(
  paths: PathMap,
  stagedMatches: Partial<Record<PathKey, StagedMatchInfo>>
): ProcessingQueueItem[] {
  const localKeys = LOCAL_PATH_DEFINITIONS.filter((d) => Boolean(stagedMatches[d.key])).map(
    (d) => d.key
  );
  const autoKeys = AUTO_PATH_DEFINITIONS.map((d) => d.key);
  const activeSet = new Set<PathKey>([...localKeys, ...autoKeys]);

  return PATH_DEFINITIONS.filter((d) => activeSet.has(d.key)).map((def) => {
    const isAuto = def.fileType === 'GOOGLE SHEET - AUTO';
    const stagedFile = stagedMatches[def.key]?.file;
    const fallbackName = paths[def.key]?.replace(/\\/g, '/').split('/').pop() || def.label;
    const totalChunks = stagedFile
      ? Math.max(1, Math.ceil(stagedFile.size / CHUNK_SIZE_BYTES))
      : 1;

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
        ? 'Sheet1 = Dial | Sheet2 = Answer'
        : undefined,
      status: 'queued',
      progressPct: 0,
      completedSteps: 0,
      totalSteps: totalChunks,
    };
  });
}

export default function App() {
  const [paths, setPaths] = useState<PathMap>(() => loadLocalPaths());
  const [selectedFolderName, setSelectedFolderName] = useState<string>('');
  const [lastScannedFiles, setLastScannedFiles] = useState<
    Array<{ file: File; relPath: string; displayRelPath: string }>
  >([]);
  const [stagedMatches, setStagedMatches] = useState<Partial<Record<PathKey, StagedMatchInfo>>>({});
  const [scanSummary, setScanSummary] = useState<string | null>(null);

  // Unified sequential processing state
  const [queueItems, setQueueItems] = useState<ProcessingQueueItem[]>(() =>
    buildQueueFromMatches(loadLocalPaths(), {})
  );
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isCompletedForSelection, setIsCompletedForSelection] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const timerRef = useRef<number | null>(null);

  // Tabs & modals
  const [activePage, setActivePage] = useState<AppPage>('loader');
  const [callDetailsFilters, setCallDetailsFilters] = useState<CallDetailsFilterConfig>(() =>
    createDefaultCallFilters()
  );
  const [dataVersion, setDataVersion] = useState<number>(0);
  const [activeSegmentModal, setActiveSegmentModal] = useState<SegmentId | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isSavingPaths, setIsSavingPaths] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  // Sync config.json on mount
  useEffect(() => {
    let cancelled = false;
    const syncConfig = async () => {
      try {
        const hasLocal = Boolean(window.localStorage.getItem(LOCAL_STORAGE_PATHS_KEY));
        if (hasLocal) {
          await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths: loadLocalPaths() }),
          });
        } else {
          const res = await fetch('/api/config');
          if (res.ok) {
            const data = await res.json();
            if (!cancelled && data?.paths) {
              const merged = { ...DEFAULT_PATHS, ...data.paths };
              setPaths(merged);
              saveLocalPaths(merged);
              setQueueItems(buildQueueFromMatches(merged, {}));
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
  }, []);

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
      setQueueItems(buildQueueFromMatches(targetPaths, nextMatches));
      setIsCompletedForSelection(false);
      setElapsedMs(0);

      const scanMs = Math.max(1, Math.round(performance.now() - t0));
      const rootFolder = entries[0]?.displayRelPath.split('/')[0] || '';
      if (rootFolder) {
        setSelectedFolderName(rootFolder);
      }

      const totalMatched = Object.keys(nextMatches).length;
      setScanSummary(
        `Scanned ${entries.length.toLocaleString()} files across folder & subfolders in ${scanMs}ms · ${totalMatched} of ${LOCAL_PATH_DEFINITIONS.length} local matched + 1 Auto`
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

  const handleSavePaths = async (nextPaths: PathMap) => {
    setIsSavingPaths(true);
    setApiError(null);
    try {
      setPaths(nextPaths);
      saveLocalPaths(nextPaths);

      await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: nextPaths }),
      });

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths);
      } else {
        setQueueItems(buildQueueFromMatches(nextPaths, stagedMatches));
        setIsCompletedForSelection(false);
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
      await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: defaults }),
      });
    } catch {
      // Non-blocking
    }
    if (lastScannedFiles.length > 0) {
      applyFolderEntriesAgainstPaths(lastScannedFiles, defaults);
    } else {
      setQueueItems(buildQueueFromMatches(defaults, stagedMatches));
      setIsCompletedForSelection(false);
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

  const handleProcess = async () => {
    const initialQueue = buildQueueFromMatches(paths, stagedMatches);
    const keysToProcess = initialQueue.map((item) => item.key);

    setQueueItems(initialQueue);
    setIsProcessing(true);
    setIsCompletedForSelection(false);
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
      await fetch('/api/reset-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths, selectedKeys: keysToProcess }),
      });

      for (let i = 0; i < initialQueue.length; i++) {
        const item = initialQueue[i];
        const stagedFile = stagedMatches[item.key]?.file;

        updateQueueItem(item.key, {
          status: 'active',
          progressPct: Math.max(5, Math.round((0 / item.totalSteps) * 100)),
          completedSteps: 0,
        });

        try {
          let latestData: LoadDataResponse;

          if (stagedFile) {
            const totalChunks = item.totalSteps;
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
              const doneSteps = chunkIdx + 1;
              const uploadPct = Math.min(90, Math.round((doneSteps / totalChunks) * 90));
              updateQueueItem(item.key, {
                progressPct: uploadPct,
                completedSteps: doneSteps,
              });
            }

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
            updateQueueItem(item.key, { progressPct: 50, completedSteps: 0 });
            const res = await fetch('/api/process-single', {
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

          const fileRes = latestData.files[item.key];
          if (fileRes?.status === 'success') {
            updateQueueItem(item.key, {
              status: 'done',
              progressPct: 100,
              completedSteps: item.totalSteps,
              rowCount: fileRes.rowCount,
            });
          } else {
            updateQueueItem(item.key, {
              status: 'error',
              progressPct: 100,
              completedSteps: item.totalSteps,
              error: fileRes?.error || 'Failed to read source',
            });
          }
        } catch (fileErr) {
          const msg =
            fileErr instanceof Error ? fileErr.message : `Failed to process ${item.fileName}`;
          updateQueueItem(item.key, {
            status: 'error',
            progressPct: 100,
            completedSteps: item.totalSteps,
            error: msg,
          });
        }
      }

      setIsCompletedForSelection(true);
      setDataVersion((v) => v + 1);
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

  const totalLocalCount = LOCAL_PATH_DEFINITIONS.length;
  const matchedLocalCount = useMemo(
    () => LOCAL_PATH_DEFINITIONS.filter((d) => Boolean(stagedMatches[d.key])).length,
    [stagedMatches]
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopControlBar
        activePage={activePage}
        onChangePage={setActivePage}
        selectedFolderName={selectedFolderName}
        matchedLocalCount={matchedLocalCount}
        totalLocalCount={totalLocalCount}
        isProcessing={isProcessing}
        isCompletedForSelection={isCompletedForSelection}
        scanSummary={scanSummary}
        onSelectFolderFiles={handleSelectFolderFiles}
        onProcess={handleProcess}
        onOpenSettings={() => setIsDrawerOpen(true)}
      />

      <main className="mx-auto max-w-[1440px] px-6 py-6 space-y-5">
        {apiError && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            {apiError}
          </div>
        )}

        {activePage === 'loader' ? (
          <>
            {/* Top Segment Count Strip (Click any segment to view/edit paths in popup) */}
            <section
              aria-label="Segment Path Counts"
              className="flex flex-wrap items-center gap-2"
            >
              {SEGMENTS.map((seg) => {
                const segDefs = PATH_DEFINITIONS.filter((d) => d.segment === seg.id);
                const segMatched = segDefs.filter(
                  (d) => d.fileType === 'GOOGLE SHEET - AUTO' || Boolean(stagedMatches[d.key])
                ).length;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => setActiveSegmentModal(seg.id)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/40 whitespace-nowrap"
                  >
                    <span>{seg.shortLabel}</span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {segDefs.length}
                    </span>
                    {segMatched > 0 && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 tabular-nums">
                        {segMatched} ready
                      </span>
                    )}
                  </button>
                );
              })}
            </section>

            {/* Unified Fast Sequential Processing Table */}
            <SequentialProcessTable
              items={queueItems}
              isProcessing={isProcessing}
              isCompletedForSelection={isCompletedForSelection}
              elapsedMs={elapsedMs}
            />
          </>
        ) : (
          <Page2DndLists
            filters={callDetailsFilters}
            onChangeFilters={setCallDetailsFilters}
            dataVersion={dataVersion}
          />
        )}
      </main>

      {/* Per-Segment Popup Modal for quick viewing/editing */}
      <SegmentPathsModal
        segmentId={activeSegmentModal}
        paths={paths}
        isSaving={isSavingPaths}
        onClose={() => setActiveSegmentModal(null)}
        onSavePaths={handleSavePaths}
      />

      {/* Full Path Settings Drawer */}
      <PathConfigDrawer
        isOpen={isDrawerOpen}
        paths={paths}
        isSaving={isSavingPaths}
        onClose={() => setIsDrawerOpen(false)}
        onSavePaths={handleSavePaths}
        onResetDefaults={handleResetDefaults}
      />
    </div>
  );
}
