import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LeadDatasetPreviewModal } from './components/LeadDatasetPreviewModal';
import { Page2DndLists } from './components/Page2DndLists';
import { Page3ReadyLeads } from './components/Page3ReadyLeads';
import { PathConfigDrawer } from './components/PathConfigDrawer';
import { SegmentPathsModal } from './components/SegmentPathsModal';
import { SequentialProcessTable } from './components/SequentialProcessTable';
import { TopControlBar } from './components/TopControlBar';
import {
  AUTO_PATH_DEFINITIONS,
  DEFAULT_DND_MAPPINGS,
  DEFAULT_PATHS,
  DND_SOURCE_DEFINITIONS,
  LOCAL_PATH_DEFINITIONS,
  LOCAL_STORAGE_CUSTOM_DND_KEY,
  LOCAL_STORAGE_DND_MAPPINGS_KEY,
  LOCAL_STORAGE_PATHS_KEY,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
  SEGMENTS,
} from './lib/defaultPaths';
import {
  computeClientMsisdnLists,
  getTotalStepsForPathKey,
  isAbortError,
  processCustomDndSourceClient,
  processGoogleSheetClient,
  processLocalFileClient,
  resetClientDatasets,
  type DatasetPreviewTarget,
} from './lib/clientProcessor';
import type {
  AppPage,
  CallDetailsFilterConfig,
  CustomDndSource,
  LeadDndMappingMap,
  MsisdnListId,
  PathKey,
  PathMap,
  ProcessingQueueItem,
  ReadyLeadListId,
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
      acquisition_dial: { days: 14, startDate: subtractDaysIso(today, 14), endDate: today },
      acquisition_ans: { days: 30, startDate: subtractDaysIso(today, 30), endDate: today },
    },
    retention: {
      dial: { days: 7, startDate: subtractDaysIso(today, 7), endDate: today },
      answer: { days: 45, startDate: subtractDaysIso(today, 45), endDate: today },
    },
  };
}

function cloneDefaultDndMappings(): LeadDndMappingMap {
  const copy = {} as LeadDndMappingMap;
  for (const def of READY_LEAD_DEFINITIONS) {
    copy[def.id] = [...DEFAULT_DND_MAPPINGS[def.id]];
  }
  return copy;
}

function loadDndMappings(): Partial<LeadDndMappingMap> {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_DND_MAPPINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Partial<LeadDndMappingMap>;
  } catch {
    return {};
  }
}

function saveDndMappings(mappings: Partial<LeadDndMappingMap>): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_DND_MAPPINGS_KEY, JSON.stringify(mappings));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCustomDndSources(): CustomDndSource[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_DND_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomDndSource[]) : [];
  } catch {
    return [];
  }
}

function saveCustomDndSources(sources: CustomDndSource[]): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_CUSTOM_DND_KEY, JSON.stringify(sources));
  } catch {
    // Ignore storage quota errors
  }
}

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

async function persistConfigToServer(payload: {
  paths?: PathMap;
  dndMappings?: Partial<LeadDndMappingMap>;
  customDndSources?: CustomDndSource[];
}): Promise<void> {
  try {
    await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Keep localStorage functional even if backend persistence fails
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

    return {
      key: def.key,
      fileName: isAuto ? `${def.label} (Google Sheet)` : stagedFile?.name || fallbackName,
      sizeLabel: isAuto
        ? 'Live CSV'
        : stagedFile
        ? formatFileSize(stagedFile.size)
        : 'Local File',
      ruleBadge: isAuto
        ? 'Auto Google Sheet'
        : def.key === 'previous_month'
        ? 'Sheet1 = Dial | Sheet2 = Answer'
        : undefined,
      status: 'queued',
      progressPct: 0,
      completedSteps: 0,
      totalSteps: getTotalStepsForPathKey(def.key, isAuto),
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
  const [isCancelled, setIsCancelled] = useState<boolean>(false);
  const [queueResetVersion, setQueueResetVersion] = useState<number>(0);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const timerRef = useRef<number | null>(null);
  const processAbortRef = useRef<AbortController | null>(null);

  // Tabs & modals
  const [activePage, setActivePage] = useState<AppPage>('loader');
  const [callDetailsFilters, setCallDetailsFilters] = useState<CallDetailsFilterConfig>(() =>
    createDefaultCallFilters()
  );
  const [dndMappings, setDndMappings] = useState<Partial<LeadDndMappingMap>>(() =>
    loadDndMappings()
  );
  const [customDndSources, setCustomDndSources] = useState<CustomDndSource[]>(() =>
    loadCustomDndSources()
  );
  const [dataVersion, setDataVersion] = useState<number>(0);
  const [activeSegmentModal, setActiveSegmentModal] = useState<SegmentId | null>(null);
  const [filePreviewTarget, setFilePreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [drawerSection, setDrawerSection] = useState<'paths' | 'dnd'>('paths');
  const [isSavingPaths, setIsSavingPaths] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Sync config.json on initial mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/config');
        if (!res.ok) return;
        const data = (await res.json()) as {
          paths?: PathMap;
          dndMappings?: Partial<LeadDndMappingMap>;
          customDndSources?: CustomDndSource[];
        };
        if (cancelled) return;

        const hasLocalPaths = Boolean(window.localStorage.getItem(LOCAL_STORAGE_PATHS_KEY));
        if (!hasLocalPaths && data.paths) {
          const mergedPaths = { ...DEFAULT_PATHS, ...data.paths };
          setPaths(mergedPaths);
          saveLocalPaths(mergedPaths);
        }

        const hasLocalDnd = Boolean(window.localStorage.getItem(LOCAL_STORAGE_DND_MAPPINGS_KEY));
        if (data.dndMappings && Object.keys(data.dndMappings).length > 0 && !hasLocalDnd) {
          setDndMappings(data.dndMappings);
          saveDndMappings(data.dndMappings);
        }

        const hasLocalCustom = Boolean(window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_DND_KEY));
        if (Array.isArray(data.customDndSources) && data.customDndSources.length > 0 && !hasLocalCustom) {
          setCustomDndSources(data.customDndSources);
          saveCustomDndSources(data.customDndSources);
        }
      } catch {
        // Ignore if server config endpoint is unavailable
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleChangeLeadDnd = useCallback(
    (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => {
      setDndMappings((prev) => {
        const next: Partial<LeadDndMappingMap> = {
          ...prev,
          [leadId]: Array.from(new Set(nextIds)),
        };
        saveDndMappings(next);
        void persistConfigToServer({ dndMappings: next });
        return next;
      });
    },
    []
  );

  const handleResetAllDndMappings = useCallback(() => {
    const defaults = cloneDefaultDndMappings();
    setDndMappings(defaults);
    saveDndMappings(defaults);
    void persistConfigToServer({ dndMappings: defaults });
  }, []);

  const handleAddCustomDndSource = useCallback((source: CustomDndSource) => {
    setCustomDndSources((prev) => {
      const next = [...prev.filter((s) => s.id !== source.id), source];
      saveCustomDndSources(next);
      void persistConfigToServer({ customDndSources: next });
      return next;
    });
  }, []);

  const handleRemoveCustomDndSource = useCallback((id: string) => {
    setCustomDndSources((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveCustomDndSources(next);
      void persistConfigToServer({ customDndSources: next });
      return next;
    });
    setDndMappings((prev) => {
      const next: Partial<LeadDndMappingMap> = { ...prev };
      for (const def of READY_LEAD_DEFINITIONS) {
        const arr = next[def.id];
        if (arr && arr.includes(id)) {
          next[def.id] = arr.filter((item) => item !== id);
        }
      }
      saveDndMappings(next);
      void persistConfigToServer({ dndMappings: next });
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      processAbortRef.current?.abort();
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
      setIsCancelled(false);
      setElapsedMs(0);
      setQueueResetVersion((v) => v + 1);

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
      await persistConfigToServer({
        paths: nextPaths,
        dndMappings,
        customDndSources,
      });

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths);
      } else {
        setQueueItems(buildQueueFromMatches(nextPaths, stagedMatches));
        setIsCompletedForSelection(false);
        setIsCancelled(false);
        setElapsedMs(0);
        setQueueResetVersion((v) => v + 1);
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
    await persistConfigToServer({ paths: defaults });
    if (lastScannedFiles.length > 0) {
      applyFolderEntriesAgainstPaths(lastScannedFiles, defaults);
    } else {
      setQueueItems(buildQueueFromMatches(defaults, stagedMatches));
      setIsCompletedForSelection(false);
      setIsCancelled(false);
      setElapsedMs(0);
      setQueueResetVersion((v) => v + 1);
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

  const handleCancelProcess = useCallback(() => {
    processAbortRef.current?.abort();
  }, []);

  const handleProcess = async () => {
    if (isProcessing) return;

    const initialQueue = buildQueueFromMatches(paths, stagedMatches);
    const abortController = new AbortController();
    processAbortRef.current = abortController;

    setIsCancelled(false);
    setQueueResetVersion((v) => v + 1);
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
      setFilePreviewTarget(null);
      resetClientDatasets();

      for (let i = 0; i < initialQueue.length; i++) {
        if (abortController.signal.aborted) {
          break;
        }

        const item = initialQueue[i];
        const def = PATH_DEFINITIONS.find((d) => d.key === item.key);
        if (!def) continue;

        const stagedFile = stagedMatches[item.key]?.file;

        updateQueueItem(item.key, {
          status: 'active',
          progressPct: 1.0,
          stageLabel: 'Reading file',
          completedSteps: 0,
        });

        try {
          const result =
            def.fileType === 'GOOGLE SHEET - AUTO'
              ? await processGoogleSheetClient(
                  def,
                  paths[def.key],
                  (pct, stageLabel, completedSteps) => {
                    updateQueueItem(item.key, {
                      progressPct: pct,
                      stageLabel,
                      ...(completedSteps !== undefined ? { completedSteps } : {}),
                    });
                  },
                  abortController.signal
                )
              : stagedFile
              ? await processLocalFileClient(
                  def,
                  paths[def.key],
                  stagedFile,
                  (pct, stageLabel, completedSteps) => {
                    updateQueueItem(item.key, {
                      progressPct: pct,
                      stageLabel,
                      ...(completedSteps !== undefined ? { completedSteps } : {}),
                    });
                  },
                  abortController.signal
                )
              : {
                  key: def.key,
                  segment: def.segment,
                  fileType: def.fileType,
                  path: paths[def.key],
                  status: 'error' as const,
                  rowCount: 0,
                  loadTimeMs: 0,
                  columns: [],
                  error: 'Select the local folder containing this file first.',
                };

          if (abortController.signal.aborted) {
            updateQueueItem(item.key, {
              status: 'cancelled',
              stageLabel: 'Cancelled',
            });
            break;
          }

          if (result.status === 'success') {
            updateQueueItem(item.key, {
              status: 'done',
              progressPct: 100,
              stageLabel: undefined,
              completedSteps: item.totalSteps,
              rowCount: result.rowCount,
            });
          } else {
            updateQueueItem(item.key, {
              status: 'error',
              progressPct: 100,
              stageLabel: undefined,
              completedSteps: item.totalSteps,
              error: result.error || 'Failed to read source',
            });
          }
        } catch (fileErr) {
          if (isAbortError(fileErr) || abortController.signal.aborted) {
            updateQueueItem(item.key, {
              status: 'cancelled',
              stageLabel: 'Cancelled',
            });
            break;
          }
          const msg =
            fileErr instanceof Error ? fileErr.message : `Failed to process ${item.fileName}`;
          updateQueueItem(item.key, {
            status: 'error',
            progressPct: 100,
            stageLabel: undefined,
            completedSteps: item.totalSteps,
            error: msg,
          });
        }
      }

      if (abortController.signal.aborted) {
        setIsCancelled(true);
        computeClientMsisdnLists(callDetailsFilters, customDndSources);
        setDataVersion((v) => v + 1);
        return;
      }

      for (const customSrc of customDndSources) {
        if (abortController.signal.aborted) break;
        const expectedName = getBaseFilename(customSrc.path);
        const expectedTail = getTailPath(customSrc.path);
        const matchedFile =
          lastScannedFiles.find(
            (e) =>
              e.relPath &&
              expectedTail &&
              (e.relPath === expectedTail || e.relPath.endsWith(`/${expectedTail}`))
          )?.file ||
          lastScannedFiles.find((e) => e.file.name.trim().toLowerCase() === expectedName)?.file;

        if (customSrc.fileType === 'URL' || /^https?:\/\//i.test(customSrc.path) || matchedFile) {
          await processCustomDndSourceClient(customSrc, matchedFile);
        }
      }

      if (abortController.signal.aborted) {
        setIsCancelled(true);
        computeClientMsisdnLists(callDetailsFilters, customDndSources);
        setDataVersion((v) => v + 1);
        return;
      }

      computeClientMsisdnLists(callDetailsFilters, customDndSources);
      setIsCompletedForSelection(true);
      setDataVersion((v) => v + 1);
    } catch (err) {
      if (isAbortError(err) || abortController.signal.aborted) {
        setIsCancelled(true);
      } else {
        setApiError(err instanceof Error ? err.message : 'Sequential processing failed');
      }
    } finally {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      processAbortRef.current = null;
      setElapsedMs(Math.round(performance.now() - startWall));
      setIsProcessing(false);
    }
  };

  const totalLocalCount = LOCAL_PATH_DEFINITIONS.length;
  const matchedLocalCount = useMemo(
    () => LOCAL_PATH_DEFINITIONS.filter((d) => Boolean(stagedMatches[d.key])).length,
    [stagedMatches]
  );

  const retentionMappedIds = dndMappings.retention_lead ?? [];
  const totalDndRulesCount = useMemo(
    () =>
      READY_LEAD_DEFINITIONS.reduce(
        (sum, lead) => sum + (dndMappings[lead.id]?.length ?? 0),
        0
      ),
    [dndMappings]
  );

  const retentionDndPreviewText = useMemo(() => {
    if (retentionMappedIds.length === 0) return 'None active';
    const labels = retentionMappedIds.map((id) => {
      const def = DND_SOURCE_DEFINITIONS.find((d) => d.id === id);
      return def?.displayKey ?? id;
    });
    return labels.join(', ');
  }, [retentionMappedIds]);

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
        onCancel={handleCancelProcess}
        onOpenSettings={() => {
          setDrawerSection('paths');
          setIsDrawerOpen(true);
        }}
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
            {/* Top Segment Count Strip + Active DND Mapping Summary Badge */}
            <section
              aria-label="Segment Path Counts"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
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
              </div>

              <button
                type="button"
                onClick={() => {
                  setDrawerSection('dnd');
                  setIsDrawerOpen(true);
                }}
                title={`Active retention_lead DND: ${retentionDndPreviewText}`}
                className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:border-blue-400 hover:bg-blue-50/40 whitespace-nowrap"
              >
                <span className="font-mono font-semibold text-slate-900">retention_lead DND</span>
                <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700 tabular-nums">
                  {retentionMappedIds.length} active
                </span>
                <span className="text-slate-300">·</span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {totalDndRulesCount} rules
                </span>
              </button>
            </section>

            {/* Unified Fast Sequential Processing Table */}
            <SequentialProcessTable
              items={queueItems}
              isProcessing={isProcessing}
              isCompletedForSelection={isCompletedForSelection}
              isCancelled={isCancelled}
              elapsedMs={elapsedMs}
              queueResetVersion={queueResetVersion}
              onCancel={handleCancelProcess}
              onPreviewFile={(item) => {
                const matchedDef = PATH_DEFINITIONS.find((d) => d.key === item.key);
                if (!matchedDef) return;
                setFilePreviewTarget({
                  kind: 'source',
                  key: matchedDef.key,
                  title: item.fileName,
                  subtitle: item.ruleBadge ? `${item.sizeLabel} · ${item.ruleBadge}` : item.sizeLabel,
                });
              }}
            />
          </>
        ) : activePage === 'dnd_lists' ? (
          <Page2DndLists
            filters={callDetailsFilters}
            onChangeFilters={setCallDetailsFilters}
            dataVersion={dataVersion}
            isProcessing={isProcessing}
            customDndSources={customDndSources}
          />
        ) : (
          <Page3ReadyLeads
            dataVersion={dataVersion}
            isProcessing={isProcessing}
            filters={callDetailsFilters}
            dndMappings={dndMappings}
            customDndSources={customDndSources}
            onChangeDndMapping={handleChangeLeadDnd}
          />
        )}
      </main>

      {/* File Preview Modal (Unlocked after all selected files finish processing) */}
      <LeadDatasetPreviewModal
        target={filePreviewTarget}
        onClose={() => setFilePreviewTarget(null)}
      />

      {/* Per-Segment Popup Modal for quick viewing/editing */}
      <SegmentPathsModal
        segmentId={activeSegmentModal}
        paths={paths}
        isSaving={isSavingPaths}
        onClose={() => setActiveSegmentModal(null)}
        onSavePaths={handleSavePaths}
      />

      {/* Full Path Settings Drawer (with DND Mapping Section) */}
      <PathConfigDrawer
        isOpen={isDrawerOpen}
        initialSection={drawerSection}
        paths={paths}
        dndMappings={dndMappings}
        customDndSources={customDndSources}
        isSaving={isSavingPaths}
        onClose={() => setIsDrawerOpen(false)}
        onSavePaths={handleSavePaths}
        onResetDefaults={handleResetDefaults}
        onChangeDndMapping={handleChangeLeadDnd}
        onResetAllDndMappings={handleResetAllDndMappings}
        onAddCustomDndSource={handleAddCustomDndSource}
        onRemoveCustomDndSource={handleRemoveCustomDndSource}
      />
    </div>
  );
}
