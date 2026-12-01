import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LeadDatasetPreviewModal } from './components/LeadDatasetPreviewModal';
import { Page2DndLists } from './components/Page2DndLists';
import { Page3ReadyLeads } from './components/Page3ReadyLeads';
import { Page4FinalLead } from './components/Page4FinalLead';
import { PathConfigDrawer } from './components/PathConfigDrawer';
import { SegmentPathsModal } from './components/SegmentPathsModal';
import { SequentialProcessTable } from './components/SequentialProcessTable';
import { ImportDataToolbar, TopControlBar } from './components/TopControlBar';
import {
  customPathsToFieldDefinitions,
  DEFAULT_CUSTOM_DND_SOURCES,
  DEFAULT_CUSTOM_PATHS,
  DEFAULT_DND_MAPPINGS,
  DEFAULT_PATHS,
  DND_SOURCE_DEFINITIONS,
  INITIAL_DEFAULT_DND_MAPPINGS,
  LOCAL_STORAGE_CUSTOM_DND_KEY,
  LOCAL_STORAGE_CUSTOM_PATHS_KEY,
  LOCAL_STORAGE_DND_MAPPINGS_KEY,
  LOCAL_STORAGE_PATHS_KEY,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
  SEGMENTS,
} from './lib/defaultPaths';
import {
  computeClientMsisdnLists,
  getTotalStepsForPathKey,
  getWorkerConcurrency,
  isAbortError,
  processCustomDndSourceClient,
  processGoogleSheetClient,
  processLocalFileClient,
  resetClientDatasets,
  warmParseWorkerPool,
  type DatasetPreviewTarget,
} from './lib/clientProcessor';
import type {
  AppPage,
  CallDetailsFilterConfig,
  CustomDndSource,
  CustomPathDefinition,
  LeadDndMappingMap,
  MsisdnListId,
  PathFieldDefinition,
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

function clonePersistedDndMappings(): LeadDndMappingMap {
  const copy = {} as LeadDndMappingMap;
  for (const def of READY_LEAD_DEFINITIONS) {
    copy[def.id] = [...(DEFAULT_DND_MAPPINGS[def.id] ?? INITIAL_DEFAULT_DND_MAPPINGS[def.id])];
  }
  return copy;
}

function cloneInitialDndMappings(): LeadDndMappingMap {
  const copy = {} as LeadDndMappingMap;
  for (const def of READY_LEAD_DEFINITIONS) {
    copy[def.id] = [...INITIAL_DEFAULT_DND_MAPPINGS[def.id]];
  }
  return copy;
}

function normalizeDndMappings(
  raw: Partial<LeadDndMappingMap>
): Partial<LeadDndMappingMap> {
  const out: Partial<LeadDndMappingMap> = {};
  for (const [leadKey, arr] of Object.entries(raw)) {
    if (!Array.isArray(arr)) continue;
    out[leadKey as ReadyLeadListId] = Array.from(
      new Set(arr.map((id) => (id === 'partner_ordered' ? 'ordered_customer' : id)))
    );
  }
  return out;
}

function loadDndMappings(): Partial<LeadDndMappingMap> {
  const fallback = clonePersistedDndMappings();
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_DND_MAPPINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      ...fallback,
      ...normalizeDndMappings(parsed as Partial<LeadDndMappingMap>),
    };
  } catch {
    return fallback;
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
    if (!raw) return [...DEFAULT_CUSTOM_DND_SOURCES];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as CustomDndSource[])
      : [...DEFAULT_CUSTOM_DND_SOURCES];
  } catch {
    return [...DEFAULT_CUSTOM_DND_SOURCES];
  }
}

function saveCustomDndSources(sources: CustomDndSource[]): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_CUSTOM_DND_KEY, JSON.stringify(sources));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCustomPaths(): CustomPathDefinition[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_PATHS_KEY);
    if (!raw) return [...DEFAULT_CUSTOM_PATHS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as CustomPathDefinition[])
      : [...DEFAULT_CUSTOM_PATHS];
  } catch {
    return [...DEFAULT_CUSTOM_PATHS];
  }
}

function saveCustomPaths(customPaths: CustomPathDefinition[]): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_CUSTOM_PATHS_KEY, JSON.stringify(customPaths));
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
  customPaths?: CustomPathDefinition[];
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

function getAllDefinitions(customPaths: CustomPathDefinition[]): PathFieldDefinition[] {
  return [...PATH_DEFINITIONS, ...customPathsToFieldDefinitions(customPaths)];
}

function resolvePathForDefinition(
  def: PathFieldDefinition,
  paths: PathMap
): string {
  if (def.isCustom) return def.defaultPath;
  return paths[def.key as keyof PathMap] ?? def.defaultPath;
}

function buildQueueFromMatches(
  paths: PathMap,
  customPaths: CustomPathDefinition[],
  stagedMatches: Partial<Record<string, StagedMatchInfo>>
): ProcessingQueueItem[] {
  const allDefs = getAllDefinitions(customPaths);
  const localKeys = allDefs
    .filter((d) => d.fileType !== 'GOOGLE SHEET - AUTO' && Boolean(stagedMatches[d.key]))
    .map((d) => d.key);
  const autoKeys = allDefs
    .filter((d) => d.fileType === 'GOOGLE SHEET - AUTO')
    .map((d) => d.key);
  const activeSet = new Set<string>([...localKeys, ...autoKeys]);

  return allDefs
    .filter((d) => activeSet.has(d.key))
    .map((def) => {
      const isAuto = def.fileType === 'GOOGLE SHEET - AUTO';
      const stagedFile = stagedMatches[def.key]?.file;
      const configuredPath = resolvePathForDefinition(def, paths);
      const fallbackName = configuredPath.replace(/\\/g, '/').split('/').pop() || def.label;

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
  const [customPaths, setCustomPaths] = useState<CustomPathDefinition[]>(() => loadCustomPaths());
  const [selectedFolderName, setSelectedFolderName] = useState<string>('');
  const [lastScannedFiles, setLastScannedFiles] = useState<
    Array<{ file: File; relPath: string; displayRelPath: string }>
  >([]);
  const [stagedMatches, setStagedMatches] = useState<Partial<Record<string, StagedMatchInfo>>>({});
  const [scanSummary, setScanSummary] = useState<string | null>(null);

  // Unified sequential processing state
  const [queueItems, setQueueItems] = useState<ProcessingQueueItem[]>(() =>
    buildQueueFromMatches(loadLocalPaths(), loadCustomPaths(), {})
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
          customPaths?: CustomPathDefinition[];
          dndMappings?: Partial<LeadDndMappingMap>;
          customDndSources?: CustomDndSource[];
        };
        if (cancelled) return;

        let loadedPaths = paths;
        let loadedCustomPaths = customPaths;
        let pathsChanged = false;

        const hasLocalPaths = Boolean(window.localStorage.getItem(LOCAL_STORAGE_PATHS_KEY));
        if (!hasLocalPaths && data.paths) {
          const mergedPaths = { ...DEFAULT_PATHS, ...data.paths };
          loadedPaths = mergedPaths;
          pathsChanged = true;
          setPaths(mergedPaths);
          saveLocalPaths(mergedPaths);
        }

        const hasLocalCustomPaths = Boolean(
          window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_PATHS_KEY)
        );
        if (!hasLocalCustomPaths && Array.isArray(data.customPaths) && data.customPaths.length > 0) {
          loadedCustomPaths = data.customPaths;
          pathsChanged = true;
          setCustomPaths(data.customPaths);
          saveCustomPaths(data.customPaths);
        }

        if (pathsChanged) {
          setQueueItems(buildQueueFromMatches(loadedPaths, loadedCustomPaths, {}));
        }

        const hasLocalDnd = Boolean(window.localStorage.getItem(LOCAL_STORAGE_DND_MAPPINGS_KEY));
        if (data.dndMappings && Object.keys(data.dndMappings).length > 0 && !hasLocalDnd) {
          const normalizedDnd = normalizeDndMappings(data.dndMappings);
          setDndMappings(normalizedDnd);
          saveDndMappings(normalizedDnd);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const defaults = cloneInitialDndMappings();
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
      targetPaths: PathMap,
      targetCustomPaths: CustomPathDefinition[]
    ) => {
      const t0 = performance.now();
      const allDefs = getAllDefinitions(targetCustomPaths);
      const localDefs = allDefs.filter((d) => d.fileType !== 'GOOGLE SHEET - AUTO');
      const autoCount = allDefs.length - localDefs.length;
      const activeLocalDefs = localDefs.filter((d) =>
        Boolean(resolvePathForDefinition(d, targetPaths).trim())
      );

      const nextMatches: Partial<Record<string, StagedMatchInfo>> = {};

      for (const def of activeLocalDefs) {
        const configured = resolvePathForDefinition(def, targetPaths).trim();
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
      setQueueItems(buildQueueFromMatches(targetPaths, targetCustomPaths, nextMatches));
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
        `Scanned ${entries.length.toLocaleString()} files across folder & subfolders in ${scanMs}ms · ${totalMatched} of ${localDefs.length} local matched + ${autoCount} Auto`
      );
    },
    []
  );

  const handleSelectFolderFiles = useCallback(
    (fileList: FileList) => {
      setApiError(null);
      warmParseWorkerPool();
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
      applyFolderEntriesAgainstPaths(entries, paths, customPaths);
    },
    [applyFolderEntriesAgainstPaths, paths, customPaths]
  );

  const handleSavePaths = async (
    nextPaths: PathMap,
    nextCustomPathsArg?: CustomPathDefinition[],
    options?: { keepOpen?: boolean }
  ) => {
    setIsSavingPaths(true);
    setApiError(null);
    const nextCustomPaths = nextCustomPathsArg ?? customPaths;

    // Clean any DND mappings referencing deleted custom paths
    const removedKeys = customPaths
      .filter((oldCp) => !nextCustomPaths.some((newCp) => newCp.key === oldCp.key))
      .map((oldCp) => oldCp.key);

    let nextDndMappings = dndMappings;
    if (removedKeys.length > 0) {
      const removedSet = new Set(removedKeys);
      const updated: Partial<LeadDndMappingMap> = { ...dndMappings };
      let changed = false;
      for (const leadDef of READY_LEAD_DEFINITIONS) {
        const arr = updated[leadDef.id];
        if (arr && arr.some((id) => removedSet.has(id))) {
          updated[leadDef.id] = arr.filter((id) => !removedSet.has(id));
          changed = true;
        }
      }
      if (changed) {
        nextDndMappings = updated;
        setDndMappings(updated);
        saveDndMappings(updated);
      }
    }

    try {
      setPaths(nextPaths);
      saveLocalPaths(nextPaths);
      setCustomPaths(nextCustomPaths);
      saveCustomPaths(nextCustomPaths);

      await persistConfigToServer({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources,
      });

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths, nextCustomPaths);
      } else {
        setQueueItems(buildQueueFromMatches(nextPaths, nextCustomPaths, stagedMatches));
        setIsCompletedForSelection(false);
        setIsCancelled(false);
        setElapsedMs(0);
        setQueueResetVersion((v) => v + 1);
      }
      if (!options?.keepOpen) {
        setIsDrawerOpen(false);
      }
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
    await persistConfigToServer({ paths: defaults, customPaths });
    if (lastScannedFiles.length > 0) {
      applyFolderEntriesAgainstPaths(lastScannedFiles, defaults, customPaths);
    } else {
      setQueueItems(buildQueueFromMatches(defaults, customPaths, stagedMatches));
      setIsCompletedForSelection(false);
      setIsCancelled(false);
      setElapsedMs(0);
      setQueueResetVersion((v) => v + 1);
    }
  };

  const updateQueueItem = useCallback(
    (key: string, patch: Partial<ProcessingQueueItem>) => {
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

    const allDefs = getAllDefinitions(customPaths);
    const initialQueue = buildQueueFromMatches(paths, customPaths, stagedMatches);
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
      warmParseWorkerPool();

      const processSingleItem = async (item: ProcessingQueueItem) => {
        if (abortController.signal.aborted) return;

        const def = allDefs.find((d) => d.key === item.key);
        if (!def) return;

        const targetPath = resolvePathForDefinition(def, paths);
        const stagedFile = stagedMatches[item.key]?.file;

        updateQueueItem(item.key, {
          status: 'active',
          progressPct: 1.0,
          stageLabel: def.fileType === 'GOOGLE SHEET - AUTO' ? 'Fetching Google Sheet' : 'Reading file',
          completedSteps: 0,
        });

        try {
          const result =
            def.fileType === 'GOOGLE SHEET - AUTO'
              ? await processGoogleSheetClient(
                  def,
                  targetPath,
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
                  targetPath,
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
                  path: targetPath,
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
            return;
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
            return;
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
      };

      // Schedule heaviest/slowest tasks first across all CPU cores + concurrent Google Sheet fetch
      const executionOrder = [...initialQueue].sort((a, b) => {
        const defA = allDefs.find((d) => d.key === a.key);
        const defB = allDefs.find((d) => d.key === b.key);
        const isSheetA = defA?.fileType === 'GOOGLE SHEET - AUTO' ? 1 : 0;
        const isSheetB = defB?.fileType === 'GOOGLE SHEET - AUTO' ? 1 : 0;
        if (isSheetA !== isSheetB) return isSheetB - isSheetA;
        const sizeA = stagedMatches[a.key]?.file?.size ?? 0;
        const sizeB = stagedMatches[b.key]?.file?.size ?? 0;
        return sizeB - sizeA;
      });

      const concurrency = Math.min(executionOrder.length, getWorkerConcurrency());
      let cursor = 0;

      const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
        while (cursor < executionOrder.length) {
          if (abortController.signal.aborted) return;
          const nextItem = executionOrder[cursor++];
          if (!nextItem) return;
          await processSingleItem(nextItem);
        }
      });

      await Promise.all(runners);

      if (abortController.signal.aborted) {
        setIsCancelled(true);
        computeClientMsisdnLists(callDetailsFilters, customDndSources, customPaths);
        setDataVersion((v) => v + 1);
        return;
      }

      if (customDndSources.length > 0) {
        await Promise.all(
          customDndSources.map(async (customSrc) => {
            if (abortController.signal.aborted) return;
            const expectedName = getBaseFilename(customSrc.path);
            const expectedTail = getTailPath(customSrc.path);
            const matchedFile =
              lastScannedFiles.find(
                (e) =>
                  e.relPath &&
                  expectedTail &&
                  (e.relPath === expectedTail || e.relPath.endsWith(`/${expectedTail}`))
              )?.file ||
              lastScannedFiles.find((e) => e.file.name.trim().toLowerCase() === expectedName)
                ?.file;

            if (
              customSrc.fileType === 'URL' ||
              /^https?:\/\//i.test(customSrc.path) ||
              matchedFile
            ) {
              await processCustomDndSourceClient(
                customSrc,
                matchedFile,
                undefined,
                abortController.signal
              );
            }
          })
        );
      }

      if (abortController.signal.aborted) {
        setIsCancelled(true);
        computeClientMsisdnLists(callDetailsFilters, customDndSources, customPaths);
        setDataVersion((v) => v + 1);
        return;
      }

      computeClientMsisdnLists(callDetailsFilters, customDndSources, customPaths);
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

  const allPathDefinitions = useMemo(
    () => getAllDefinitions(customPaths),
    [customPaths]
  );

  const localPathDefinitions = useMemo(
    () => allPathDefinitions.filter((d) => d.fileType !== 'GOOGLE SHEET - AUTO'),
    [allPathDefinitions]
  );

  const autoPathDefinitions = useMemo(
    () => allPathDefinitions.filter((d) => d.fileType === 'GOOGLE SHEET - AUTO'),
    [allPathDefinitions]
  );

  const totalLocalCount = localPathDefinitions.length;
  const matchedLocalCount = useMemo(
    () => localPathDefinitions.filter((d) => Boolean(stagedMatches[d.key])).length,
    [localPathDefinitions, stagedMatches]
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
            <ImportDataToolbar
              selectedFolderName={selectedFolderName}
              matchedLocalCount={matchedLocalCount}
              totalLocalCount={totalLocalCount}
              autoCount={autoPathDefinitions.length}
              isProcessing={isProcessing}
              isCompletedForSelection={isCompletedForSelection}
              scanSummary={scanSummary}
              onSelectFolderFiles={handleSelectFolderFiles}
              onProcess={handleProcess}
              onCancel={handleCancelProcess}
            />

            {/* Top Segment Count Strip + Active DND Mapping Summary Badge */}
            <section
              aria-label="Segment Path Counts"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                {SEGMENTS.map((seg) => {
                  const segDefs = allPathDefinitions.filter((d) => d.segment === seg.id);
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
                const matchedDef = allPathDefinitions.find((d) => d.key === item.key);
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
            customPaths={customPaths}
          />
        ) : activePage === 'ready_leads' ? (
          <Page3ReadyLeads
            dataVersion={dataVersion}
            isProcessing={isProcessing}
            filters={callDetailsFilters}
            dndMappings={dndMappings}
            customDndSources={customDndSources}
            customPaths={customPaths}
            onChangeDndMapping={handleChangeLeadDnd}
          />
        ) : (
          <Page4FinalLead
            dataVersion={dataVersion}
            isProcessing={isProcessing}
            filters={callDetailsFilters}
            dndMappings={dndMappings}
            customDndSources={customDndSources}
            customPaths={customPaths}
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
        customPaths={customPaths}
        isSaving={isSavingPaths}
        onClose={() => setActiveSegmentModal(null)}
        onSavePaths={handleSavePaths}
      />

      {/* Full Path Settings Drawer (with DND Mapping Section) */}
      <PathConfigDrawer
        isOpen={isDrawerOpen}
        initialSection={drawerSection}
        paths={paths}
        customPaths={customPaths}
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
