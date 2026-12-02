import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LeadDatasetPreviewModal } from './components/LeadDatasetPreviewModal';
import { Page2DndLists } from './components/Page2DndLists';
import { Page3ReadyLeads } from './components/Page3ReadyLeads';
import { Page4FinalLead } from './components/Page4FinalLead';
import { PageClmWise } from './components/PageClmWise';
import { PageSelectedLead } from './components/PageSelectedLead';
import { PathConfigDrawer, type DrawerImportMappingResult } from './components/PathConfigDrawer';
import { SegmentPathsModal } from './components/SegmentPathsModal';
import { SequentialProcessTable } from './components/SequentialProcessTable';
import { ImportDataToolbar, TopControlBar } from './components/TopControlBar';
import {
  exportAllMappingsToXlsx,
  parseMappingsFromXlsxFile,
} from './lib/mappingExcel';
import {
  CLM_MAPPING_DEFINITIONS,
  customPathsToFieldDefinitions,
  DEFAULT_CUSTOM_DND_SOURCES,
  DEFAULT_CUSTOM_PATHS,
  DEFAULT_DND_MAPPINGS,
  DEFAULT_FINAL_LEAD_COLUMNS,
  DEFAULT_PATHS,
  DEFAULT_SELECTED_LEAD_COUNTS,
  DND_SOURCE_DEFINITIONS,
  INITIAL_DEFAULT_DND_MAPPINGS,
  LOCAL_STORAGE_COLUMN_MAPPINGS_KEY,
  LOCAL_STORAGE_CUSTOM_DND_KEY,
  LOCAL_STORAGE_CUSTOM_PATHS_KEY,
  LOCAL_STORAGE_DND_MAPPINGS_KEY,
  LOCAL_STORAGE_PATHS_KEY,
  LOCAL_STORAGE_SELECTED_LEAD_KEY,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
  SEGMENTS,
} from './lib/defaultPaths';
import {
  computeClientMsisdnLists,
  getReadyLeadSummaries,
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
  ClmMappingId,
  CustomDndSource,
  CustomPathDefinition,
  FinalLeadColumnRule,
  GitHubBackupResponse,
  GitHubRestoreResponse,
  GitHubStatusResponse,
  GitHubSyncSettings,
  LeadDndMappingMap,
  MsisdnListId,
  PathFieldDefinition,
  PathMap,
  ProcessingQueueItem,
  ReadyLeadListId,
  SegmentId,
  SelectedLeadCountMap,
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

const VALID_READY_LEAD_SET = new Set<string>(READY_LEAD_DEFINITIONS.map((d) => d.id));

function normalizeDndMappings(
  raw: Partial<LeadDndMappingMap> & Record<string, unknown>
): Partial<LeadDndMappingMap> {
  const out: Partial<LeadDndMappingMap> = {};
  for (const [leadKey, arr] of Object.entries(raw)) {
    if (!VALID_READY_LEAD_SET.has(leadKey) || !Array.isArray(arr)) continue;
    out[leadKey as ReadyLeadListId] = Array.from(
      new Set(arr.map((id) => (id === 'partner_ordered' ? 'ordered_customer' : id)))
    );
  }
  if (!out.retention_lead && Array.isArray(raw.appliance_17_to_21)) {
    out.retention_lead = Array.from(
      new Set(
        raw.appliance_17_to_21
          .filter((v): v is string => typeof v === 'string')
          .map((id) => (id === 'partner_ordered' ? 'ordered_customer' : id))
      )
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

const BUILT_IN_KEY_LOWER_SET = new Set(PATH_DEFINITIONS.map((d) => d.key.toLowerCase()));

function normalizeCustomConfigEntries(
  rawCustomPaths: CustomPathDefinition[],
  rawCustomDndSources: CustomDndSource[]
): {
  customPaths: CustomPathDefinition[];
  customDndSources: CustomDndSource[];
  changed: boolean;
} {
  let changed = false;
  const seenKeys = new Set<string>(BUILT_IN_KEY_LOWER_SET);
  const customPaths: CustomPathDefinition[] = [];

  for (const cp of rawCustomPaths) {
    const keyLower = (cp.key || '').trim().toLowerCase();
    if (!keyLower || seenKeys.has(keyLower)) {
      changed = true;
      continue;
    }
    seenKeys.add(keyLower);
    customPaths.push(cp);
  }

  const customDndSources: CustomDndSource[] = [];
  for (const src of rawCustomDndSources) {
    const idLower = (src.id || '').trim().toLowerCase();
    if (!idLower || BUILT_IN_KEY_LOWER_SET.has(idLower)) {
      changed = true;
      continue;
    }
    customDndSources.push(src);
  }

  return { customPaths, customDndSources, changed };
}

function loadCustomDndSources(): CustomDndSource[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_DND_KEY);
    if (!raw) return [...DEFAULT_CUSTOM_DND_SOURCES];
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed)
      ? (parsed as CustomDndSource[])
      : [...DEFAULT_CUSTOM_DND_SOURCES];
    return arr.filter((src) => !BUILT_IN_KEY_LOWER_SET.has((src.id || '').trim().toLowerCase()));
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
    const rawPaths = window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_PATHS_KEY);
    const parsedPaths = rawPaths ? JSON.parse(rawPaths) : DEFAULT_CUSTOM_PATHS;
    const rawDnd = window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_DND_KEY);
    const parsedDnd = rawDnd ? JSON.parse(rawDnd) : DEFAULT_CUSTOM_DND_SOURCES;
    const normalized = normalizeCustomConfigEntries(
      Array.isArray(parsedPaths) ? (parsedPaths as CustomPathDefinition[]) : [...DEFAULT_CUSTOM_PATHS],
      Array.isArray(parsedDnd) ? (parsedDnd as CustomDndSource[]) : [...DEFAULT_CUSTOM_DND_SOURCES]
    );
    if (normalized.changed) {
      saveCustomPaths(normalized.customPaths);
      saveCustomDndSources(normalized.customDndSources);
    }
    return normalized.customPaths;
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

const VALID_CLM_SET = new Set<string>(CLM_MAPPING_DEFINITIONS.map((d) => d.id));

function normalizeSelectedLeadCounts(raw: unknown): SelectedLeadCountMap {
  const out: SelectedLeadCountMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_CLM_SET.has(k)) continue;
    const num = Number(v);
    if (Number.isFinite(num) && num > 0) {
      out[k as ClmMappingId] = Math.floor(num);
    }
  }
  return out;
}

function loadSelectedLeadCounts(): SelectedLeadCountMap {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_SELECTED_LEAD_KEY);
    if (!raw) return { ...DEFAULT_SELECTED_LEAD_COUNTS };
    return normalizeSelectedLeadCounts(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SELECTED_LEAD_COUNTS };
  }
}

function saveSelectedLeadCounts(counts: SelectedLeadCountMap): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_SELECTED_LEAD_KEY, JSON.stringify(counts));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeFinalLeadColumns(raw: unknown): FinalLeadColumnRule[] {
  if (!Array.isArray(raw)) return [];
  const out: FinalLeadColumnRule[] = [];
  const seenIds = new Set<string>();
  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const outputName = typeof obj.outputName === 'string' ? obj.outputName.trim() : '';
    if (!outputName) continue;
    const rawId =
      typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `col_${idx + 1}`;
    const id = seenIds.has(rawId) ? `${rawId}_${idx + 1}` : rawId;
    seenIds.add(id);
    const sourceColumn = typeof obj.sourceColumn === 'string' ? obj.sourceColumn.trim() : '';
    const defaultValue = typeof obj.defaultValue === 'string' ? obj.defaultValue : '';
    const enabled = obj.enabled !== false;
    const isCustom =
      typeof obj.isCustom === 'boolean'
        ? obj.isCustom
        : !sourceColumn || sourceColumn.startsWith('__meta_');
    out.push({
      id,
      outputName,
      sourceColumn,
      defaultValue,
      enabled,
      isCustom,
    });
  }
  return out;
}

function loadFinalLeadColumns(): FinalLeadColumnRule[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_COLUMN_MAPPINGS_KEY);
    if (!raw) return [...DEFAULT_FINAL_LEAD_COLUMNS];
    return normalizeFinalLeadColumns(JSON.parse(raw));
  } catch {
    return [...DEFAULT_FINAL_LEAD_COLUMNS];
  }
}

function saveFinalLeadColumns(cols: FinalLeadColumnRule[]): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_COLUMN_MAPPINGS_KEY, JSON.stringify(cols));
  } catch {
    // Ignore storage quota errors
  }
}

async function persistConfigToServer(payload: {
  paths?: PathMap;
  customPaths?: CustomPathDefinition[];
  dndMappings?: Partial<LeadDndMappingMap>;
  customDndSources?: CustomDndSource[];
  callDetailsFilters?: CallDetailsFilterConfig;
  selectedLeadCounts?: SelectedLeadCountMap;
  finalLeadColumns?: FinalLeadColumnRule[];
  githubSync?: GitHubSyncSettings;
}): Promise<void> {
  try {
    await fetch('/api/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Keep localStorage functional even if backend persistence fails
  }
}

function stripWrappingQuotes(p: string): string {
  return p.trim().replace(/^["']+|["']+$/g, '').trim();
}

function stripFileExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '').trim().toLowerCase();
}

function normalizeSlash(p: string): string {
  return stripWrappingQuotes(p).replace(/\\/g, '/').toLowerCase();
}

function normalizeDisplaySlash(p: string): string {
  return stripWrappingQuotes(p).replace(/\\/g, '/');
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

function formatDisplayFileName(rawName: string): string {
  return rawName.replace(/\.(xlsx|xls|xlsb|csv|txt)$/i, '').trim() || rawName;
}

function getAllDefinitions(customPaths: CustomPathDefinition[]): PathFieldDefinition[] {
  const seen = new Set<string>();
  const out: PathFieldDefinition[] = [];
  for (const def of [...PATH_DEFINITIONS, ...customPathsToFieldDefinitions(customPaths)]) {
    const lower = def.key.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(def);
  }
  return out;
}

function resolvePathForDefinition(
  def: PathFieldDefinition,
  paths: PathMap
): string {
  if (def.isCustom) return def.defaultPath;
  return paths[def.key as keyof PathMap] ?? def.defaultPath;
}

function resolveDisplayFileType(
  def: PathFieldDefinition,
  stagedFile?: File,
  configuredPath?: string
): string {
  if (def.fileType === 'GOOGLE SHEET - AUTO') return 'GOOGLE SHEET';
  const name = (stagedFile?.name || configuredPath || '').trim().replace(/^["']+|["']+$/g, '');
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx + 1).toUpperCase();
    if (ext === 'XLSX' || ext === 'XLS' || ext === 'XLSB' || ext === 'CSV' || ext === 'TXT') {
      return ext;
    }
  }
  return def.fileType;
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
        fileName: isAuto
          ? `${def.label} (Google Sheet)`
          : formatDisplayFileName(stagedFile?.name || fallbackName),
        fileType: resolveDisplayFileType(def, stagedFile, configuredPath),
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
  const stagedMatchesRef = useRef<Partial<Record<string, StagedMatchInfo>>>({});
  const manualMatchesRef = useRef<Partial<Record<string, StagedMatchInfo>>>({});
  const [scanSummary, setScanSummary] = useState<string | null>(null);

  // Unified concurrent processing state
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
  const pendingQueuePatchesRef = useRef<Map<string, Partial<ProcessingQueueItem>>>(new Map());
  const queueFlushRafRef = useRef<number | null>(null);

  // Tabs & modals
  const [activePage, setActivePage] = useState<AppPage>('loader');
  const [visitedPages, setVisitedPages] = useState<Set<AppPage>>(() => new Set(['loader']));
  const [callDetailsFilters, setCallDetailsFilters] = useState<CallDetailsFilterConfig>(() =>
    createDefaultCallFilters()
  );
  const [dndMappings, setDndMappings] = useState<Partial<LeadDndMappingMap>>(() =>
    loadDndMappings()
  );
  const [customDndSources, setCustomDndSources] = useState<CustomDndSource[]>(() =>
    loadCustomDndSources()
  );
  const [selectedLeadCounts, setSelectedLeadCounts] = useState<SelectedLeadCountMap>(() =>
    loadSelectedLeadCounts()
  );
  const [finalLeadColumns, setFinalLeadColumns] = useState<FinalLeadColumnRule[]>(() =>
    loadFinalLeadColumns()
  );
  const [dataVersion, setDataVersion] = useState<number>(0);
  const [activeSegmentModal, setActiveSegmentModal] = useState<SegmentId | null>(null);
  const [filePreviewTarget, setFilePreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [drawerSection, setDrawerSection] = useState<
    'paths' | 'dnd' | 'selected_lead' | 'column_management'
  >('paths');
  const [isSavingPaths, setIsSavingPaths] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [mappingNotice, setMappingNotice] = useState<string | null>(null);
  const [githubStatus, setGithubStatus] = useState<GitHubStatusResponse | null>(null);
  const [isGitHubSyncing, setIsGitHubSyncing] = useState<boolean>(false);
  const githubAutoTimerRef = useRef<number | null>(null);
  const latestMappingSnapshotRef = useRef<{
    paths: PathMap;
    customPaths: CustomPathDefinition[];
    dndMappings: Partial<LeadDndMappingMap>;
    customDndSources: CustomDndSource[];
    callDetailsFilters: CallDetailsFilterConfig;
    selectedLeadCounts: SelectedLeadCountMap;
    finalLeadColumns: FinalLeadColumnRule[];
  }>({
    paths,
    customPaths,
    dndMappings,
    customDndSources,
    callDetailsFilters,
    selectedLeadCounts,
    finalLeadColumns,
  });

  useEffect(() => {
    latestMappingSnapshotRef.current = {
      paths,
      customPaths,
      dndMappings,
      customDndSources,
      callDetailsFilters,
      selectedLeadCounts,
      finalLeadColumns,
    };
  }, [
    paths,
    customPaths,
    dndMappings,
    customDndSources,
    callDetailsFilters,
    selectedLeadCounts,
    finalLeadColumns,
  ]);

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
          selectedLeadCounts?: SelectedLeadCountMap;
          finalLeadColumns?: FinalLeadColumnRule[];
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
        const hasLocalCustom = Boolean(window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_DND_KEY));
        if (!hasLocalCustomPaths || !hasLocalCustom) {
          const normalized = normalizeCustomConfigEntries(
            !hasLocalCustomPaths && Array.isArray(data.customPaths)
              ? data.customPaths
              : customPaths,
            !hasLocalCustom && Array.isArray(data.customDndSources)
              ? data.customDndSources
              : customDndSources
          );
          if (!hasLocalCustomPaths && normalized.customPaths.length > 0) {
            loadedCustomPaths = normalized.customPaths;
            pathsChanged = true;
            setCustomPaths(normalized.customPaths);
            saveCustomPaths(normalized.customPaths);
          }
          if (!hasLocalCustom && normalized.customDndSources.length > 0) {
            setCustomDndSources(normalized.customDndSources);
            saveCustomDndSources(normalized.customDndSources);
          }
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

        const hasLocalSelected = Boolean(
          window.localStorage.getItem(LOCAL_STORAGE_SELECTED_LEAD_KEY)
        );
        if (data.selectedLeadCounts && !hasLocalSelected) {
          const normalizedSel = normalizeSelectedLeadCounts(data.selectedLeadCounts);
          setSelectedLeadCounts(normalizedSel);
          saveSelectedLeadCounts(normalizedSel);
        }

        const hasLocalFinalCols = Boolean(
          window.localStorage.getItem(LOCAL_STORAGE_COLUMN_MAPPINGS_KEY)
        );
        if (Array.isArray(data.finalLeadColumns) && !hasLocalFinalCols) {
          const normalizedCols = normalizeFinalLeadColumns(data.finalLeadColumns);
          setFinalLeadColumns(normalizedCols);
          saveFinalLeadColumns(normalizedCols);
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

  const refreshGitHubStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/github/status');
      if (!res.ok) return;
      const data = (await res.json()) as GitHubStatusResponse;
      setGithubStatus(data);
    } catch {
      // Ignore if unavailable
    }
  }, []);

  useEffect(() => {
    void refreshGitHubStatus();
  }, [refreshGitHubStatus]);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (!origin.endsWith('.run.app') && !origin.includes('localhost')) {
        return;
      }
      if (event.data?.type === 'GITHUB_OAUTH_SUCCESS') {
        void refreshGitHubStatus();
        setMappingNotice(
          event.data?.login
            ? `Connected GitHub account @${String(event.data.login)}.`
            : 'Connected GitHub account.'
        );
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [refreshGitHubStatus]);

  const scheduleAutoGitHubBackup = useCallback(
    (partial?: {
      paths?: PathMap;
      customPaths?: CustomPathDefinition[];
      dndMappings?: Partial<LeadDndMappingMap>;
      customDndSources?: CustomDndSource[];
      callDetailsFilters?: CallDetailsFilterConfig;
      selectedLeadCounts?: SelectedLeadCountMap;
      finalLeadColumns?: FinalLeadColumnRule[];
    }) => {
      if (!githubStatus?.connected || !githubStatus?.autoSync) return;
      if (githubAutoTimerRef.current !== null) {
        window.clearTimeout(githubAutoTimerRef.current);
      }
      const snapshot = {
        ...latestMappingSnapshotRef.current,
        ...partial,
      };
      githubAutoTimerRef.current = window.setTimeout(async () => {
        githubAutoTimerRef.current = null;
        try {
          const res = await fetch('/api/github/backup', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({
              ...snapshot,
              commitMessage: 'Auto-save mapping update to GitHub',
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as GitHubBackupResponse;
            setGithubStatus((prev) =>
              prev
                ? {
                    ...prev,
                    lastSyncedAt: data.syncedAt,
                    lastCommitSha: data.commitSha,
                  }
                : prev
            );
          }
        } catch {
          // Non-fatal background auto-sync failure
        }
      }, 700);
    },
    [githubStatus?.connected, githubStatus?.autoSync]
  );

  const handleChangeSelectedLeadCount = useCallback(
    (clmId: ClmMappingId, count: number) => {
      setSelectedLeadCounts((prev) => {
        const next: SelectedLeadCountMap = { ...prev };
        if (count > 0) {
          next[clmId] = Math.floor(count);
        } else {
          delete next[clmId];
        }
        saveSelectedLeadCounts(next);
        void persistConfigToServer({ selectedLeadCounts: next });
        scheduleAutoGitHubBackup({ selectedLeadCounts: next });
        return next;
      });
    },
    [scheduleAutoGitHubBackup]
  );

  const handleBulkChangeSelectedLeadCounts = useCallback(
    (nextCounts: SelectedLeadCountMap) => {
      const normalized = normalizeSelectedLeadCounts(nextCounts);
      setSelectedLeadCounts(normalized);
      saveSelectedLeadCounts(normalized);
      void persistConfigToServer({ selectedLeadCounts: normalized });
      scheduleAutoGitHubBackup({ selectedLeadCounts: normalized });
    },
    [scheduleAutoGitHubBackup]
  );

  const handleChangeFinalLeadColumns = useCallback(
    (nextCols: FinalLeadColumnRule[]) => {
      const normalized = normalizeFinalLeadColumns(nextCols);
      setFinalLeadColumns(normalized);
      saveFinalLeadColumns(normalized);
      void persistConfigToServer({ finalLeadColumns: normalized });
      scheduleAutoGitHubBackup({ finalLeadColumns: normalized });
    },
    [scheduleAutoGitHubBackup]
  );

  const handleResetFinalLeadColumns = useCallback(() => {
    const empty: FinalLeadColumnRule[] = [...DEFAULT_FINAL_LEAD_COLUMNS];
    setFinalLeadColumns(empty);
    saveFinalLeadColumns(empty);
    void persistConfigToServer({ finalLeadColumns: empty });
    scheduleAutoGitHubBackup({ finalLeadColumns: empty });
  }, [scheduleAutoGitHubBackup]);

  const handleChangeLeadDnd = useCallback(
    (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => {
      setDndMappings((prev) => {
        const next: Partial<LeadDndMappingMap> = {
          ...prev,
          [leadId]: Array.from(new Set(nextIds)),
        };
        saveDndMappings(next);
        void persistConfigToServer({ dndMappings: next });
        scheduleAutoGitHubBackup({ dndMappings: next });
        return next;
      });
    },
    [scheduleAutoGitHubBackup]
  );

  const handleResetAllDndMappings = useCallback(() => {
    const defaults = cloneInitialDndMappings();
    setDndMappings(defaults);
    saveDndMappings(defaults);
    void persistConfigToServer({ dndMappings: defaults });
    scheduleAutoGitHubBackup({ dndMappings: defaults });
  }, [scheduleAutoGitHubBackup]);

  const handleAddCustomDndSource = useCallback(
    (source: CustomDndSource) => {
      setCustomDndSources((prev) => {
        const next = [...prev.filter((s) => s.id !== source.id), source];
        saveCustomDndSources(next);
        void persistConfigToServer({ customDndSources: next });
        scheduleAutoGitHubBackup({ customDndSources: next });
        return next;
      });
    },
    [scheduleAutoGitHubBackup]
  );

  const handleRemoveCustomDndSource = useCallback(
    (id: string) => {
      let nextSourcesSnapshot: CustomDndSource[] = [];
      setCustomDndSources((prev) => {
        const next = prev.filter((s) => s.id !== id);
        nextSourcesSnapshot = next;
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
        scheduleAutoGitHubBackup({
          dndMappings: next,
          customDndSources: nextSourcesSnapshot,
        });
        return next;
      });
    },
    [scheduleAutoGitHubBackup]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      if (githubAutoTimerRef.current !== null) {
        window.clearTimeout(githubAutoTimerRef.current);
      }
      if (queueFlushRafRef.current !== null) {
        window.cancelAnimationFrame(queueFlushRafRef.current);
      }
      processAbortRef.current?.abort();
    };
  }, []);

  const handleChangePage = useCallback((nextPage: AppPage) => {
    setActivePage(nextPage);
    setVisitedPages((prev) => {
      if (prev.has(nextPage)) return prev;
      const next = new Set(prev);
      next.add(nextPage);
      return next;
    });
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
        const manualMatch = manualMatchesRef.current[def.key];
        const configured = stripWrappingQuotes(resolvePathForDefinition(def, targetPaths));
        const expectedName = getBaseFilename(configured);
        const expectedTail = getTailPath(configured);
        const expectedStem = stripFileExtension(expectedName);
        const defKeyLower = def.key.toLowerCase();

        const expectedStemNorm = expectedStem.replace(/[\s_-]+/g, '');
        const defKeyNorm = defKeyLower.replace(/[\s_-]+/g, '');
        const defLabelNorm = (def.label || '').trim().toLowerCase().replace(/[\s_-]+/g, '');

        const found = expectedName
          ? entries.find(
              (e) =>
                e.relPath &&
                expectedTail &&
                (e.relPath === expectedTail || e.relPath.endsWith(`/${expectedTail}`))
            ) ||
            entries.find((e) => e.file.name.trim().toLowerCase() === expectedName) ||
            entries.find((e) => {
              const stem = stripFileExtension(e.file.name);
              return Boolean(stem) && (stem === expectedStem || stem === defKeyLower);
            }) ||
            entries.find((e) => {
              const stemNorm = stripFileExtension(e.file.name).replace(/[\s_-]+/g, '');
              return (
                Boolean(stemNorm) &&
                (stemNorm === expectedStemNorm ||
                  stemNorm === defKeyNorm ||
                  (defLabelNorm.length > 0 && stemNorm === defLabelNorm))
              );
            })
          : undefined;

        if (manualMatch) {
          nextMatches[def.key] = manualMatch;
        } else if (found) {
          nextMatches[def.key] = {
            key: def.key,
            file: found.file,
            matchedRelativePath: found.displayRelPath,
            matchedAt: Date.now(),
          };
        }
      }

      // Preserve manual matches for custom/local definitions even if path text is filename-only
      for (const def of localDefs) {
        if (!nextMatches[def.key] && manualMatchesRef.current[def.key]) {
          nextMatches[def.key] = manualMatchesRef.current[def.key];
        }
      }

      stagedMatchesRef.current = nextMatches;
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

  const handleStageManualFile = useCallback(
    (key: string, file: File) => {
      warmParseWorkerPool();
      const matchInfo: StagedMatchInfo = {
        key,
        file,
        matchedRelativePath: file.name,
        matchedAt: Date.now(),
      };
      manualMatchesRef.current = {
        ...manualMatchesRef.current,
        [key]: matchInfo,
      };
      const nextMatches: Partial<Record<string, StagedMatchInfo>> = {
        ...stagedMatchesRef.current,
        [key]: matchInfo,
      };
      stagedMatchesRef.current = nextMatches;
      setStagedMatches(nextMatches);
      setQueueItems(buildQueueFromMatches(paths, customPaths, nextMatches));
      setIsCompletedForSelection(false);
      setIsCancelled(false);
      setElapsedMs(0);
      setQueueResetVersion((v) => v + 1);

      const allDefs = getAllDefinitions(customPaths);
      const localDefs = allDefs.filter((d) => d.fileType !== 'GOOGLE SHEET - AUTO');
      const autoCount = allDefs.length - localDefs.length;
      const totalMatched = localDefs.filter((d) => Boolean(nextMatches[d.key])).length;
      setScanSummary(
        `Selected "${file.name}" for ${key} · ${totalMatched} of ${localDefs.length} local matched + ${autoCount} Auto`
      );
    },
    [paths, customPaths]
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
    nextPathsRaw: PathMap,
    nextCustomPathsArg?: CustomPathDefinition[],
    options?: { keepOpen?: boolean }
  ) => {
    setIsSavingPaths(true);
    setApiError(null);

    const nextPaths = { ...nextPathsRaw } as PathMap;
    for (const k of Object.keys(nextPaths) as Array<keyof PathMap>) {
      nextPaths[k] = stripWrappingQuotes(nextPaths[k] ?? '');
    }

    const rawNextCustomPaths = (nextCustomPathsArg ?? customPaths).map((cp) => ({
      ...cp,
      path: stripWrappingQuotes(cp.path),
    }));
    const normalizedCustom = normalizeCustomConfigEntries(rawNextCustomPaths, customDndSources);
    const nextCustomPaths = normalizedCustom.customPaths;
    const nextCustomDndSources = normalizedCustom.customDndSources;

    // Clean any DND mappings referencing deleted custom paths
    const removedKeys = customPaths
      .filter((oldCp) => !nextCustomPaths.some((newCp) => newCp.key === oldCp.key))
      .map((oldCp) => oldCp.key);

    if (removedKeys.length > 0) {
      const cleanedManual = { ...manualMatchesRef.current };
      for (const rk of removedKeys) {
        delete cleanedManual[rk];
      }
      manualMatchesRef.current = cleanedManual;
    }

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
      if (normalizedCustom.changed) {
        setCustomDndSources(nextCustomDndSources);
        saveCustomDndSources(nextCustomDndSources);
      }

      await persistConfigToServer({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources: nextCustomDndSources,
      });
      scheduleAutoGitHubBackup({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources: nextCustomDndSources,
      });

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths, nextCustomPaths);
      } else {
        const validKeys = new Set(getAllDefinitions(nextCustomPaths).map((d) => d.key));
        const currentMatches: Partial<Record<string, StagedMatchInfo>> = {};
        for (const [k, info] of Object.entries({
          ...stagedMatchesRef.current,
          ...manualMatchesRef.current,
        })) {
          if (info && validKeys.has(k)) {
            currentMatches[k] = info;
          }
        }
        stagedMatchesRef.current = currentMatches;
        setStagedMatches(currentMatches);
        setQueueItems(buildQueueFromMatches(nextPaths, nextCustomPaths, currentMatches));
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
    scheduleAutoGitHubBackup({ paths: defaults, customPaths });
    if (lastScannedFiles.length > 0) {
      applyFolderEntriesAgainstPaths(lastScannedFiles, defaults, customPaths);
    } else {
      setQueueItems(buildQueueFromMatches(defaults, customPaths, stagedMatchesRef.current));
      setIsCompletedForSelection(false);
      setIsCancelled(false);
      setElapsedMs(0);
      setQueueResetVersion((v) => v + 1);
    }
  };

  const showMappingNotice = useCallback((msg: string) => {
    setMappingNotice(msg);
    window.setTimeout(() => {
      setMappingNotice((prev) => (prev === msg ? null : prev));
    }, 5000);
  }, []);

  const handleExportMappingsXlsx = useCallback(
    (overridePaths?: PathMap, overrideCustomPaths?: CustomPathDefinition[]) => {
      setApiError(null);
      exportAllMappingsToXlsx({
        paths: overridePaths ?? paths,
        customPaths: overrideCustomPaths ?? customPaths,
        dndMappings,
        customDndSources,
        callDetailsFilters,
        selectedLeadCounts,
        finalLeadColumns,
      });
      showMappingNotice('Exported all path & DND mappings to XLSX.');
    },
    [
      paths,
      customPaths,
      dndMappings,
      customDndSources,
      callDetailsFilters,
      selectedLeadCounts,
      finalLeadColumns,
      showMappingNotice,
    ]
  );

  const handleImportMappingsXlsx = useCallback(
    async (file: File): Promise<DrawerImportMappingResult> => {
      setApiError(null);
      const parsed = await parseMappingsFromXlsxFile(file, paths, callDetailsFilters);

      const nextPaths = parsed.paths ?? paths;
      const rawNextCustomPaths = parsed.customPaths ?? customPaths;
      const rawNextCustomDnd = parsed.customDndSources ?? customDndSources;
      const normalizedCustom = normalizeCustomConfigEntries(rawNextCustomPaths, rawNextCustomDnd);
      const nextCustomPaths = normalizedCustom.customPaths;
      const nextCustomDnd = normalizedCustom.customDndSources;
      const nextDndMappings = parsed.dndMappings
        ? { ...dndMappings, ...normalizeDndMappings(parsed.dndMappings) }
        : dndMappings;
      const nextCallFilters = parsed.callDetailsFilters ?? callDetailsFilters;
      const nextSelectedLeadCounts = parsed.selectedLeadCounts
        ? normalizeSelectedLeadCounts(parsed.selectedLeadCounts)
        : selectedLeadCounts;
      const nextFinalLeadColumns = parsed.finalLeadColumns
        ? normalizeFinalLeadColumns(parsed.finalLeadColumns)
        : finalLeadColumns;

      if (parsed.paths) {
        setPaths(nextPaths);
        saveLocalPaths(nextPaths);
      }
      if (parsed.customPaths) {
        setCustomPaths(nextCustomPaths);
        saveCustomPaths(nextCustomPaths);
      }
      if (parsed.customDndSources || normalizedCustom.changed) {
        setCustomDndSources(nextCustomDnd);
        saveCustomDndSources(nextCustomDnd);
      }
      if (parsed.dndMappings) {
        setDndMappings(nextDndMappings);
        saveDndMappings(nextDndMappings);
      }
      if (parsed.callDetailsFilters) {
        setCallDetailsFilters(nextCallFilters);
      }
      if (parsed.selectedLeadCounts) {
        setSelectedLeadCounts(nextSelectedLeadCounts);
        saveSelectedLeadCounts(nextSelectedLeadCounts);
      }
      if (parsed.finalLeadColumns) {
        setFinalLeadColumns(nextFinalLeadColumns);
        saveFinalLeadColumns(nextFinalLeadColumns);
      }

      await persistConfigToServer({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources: nextCustomDnd,
        callDetailsFilters: nextCallFilters,
        selectedLeadCounts: nextSelectedLeadCounts,
        finalLeadColumns: nextFinalLeadColumns,
      });
      scheduleAutoGitHubBackup({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources: nextCustomDnd,
        callDetailsFilters: nextCallFilters,
        selectedLeadCounts: nextSelectedLeadCounts,
        finalLeadColumns: nextFinalLeadColumns,
      });

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths, nextCustomPaths);
      } else {
        const validKeys = new Set(getAllDefinitions(nextCustomPaths).map((d) => d.key));
        const currentMatches: Partial<Record<string, StagedMatchInfo>> = {};
        for (const [k, info] of Object.entries({
          ...stagedMatchesRef.current,
          ...manualMatchesRef.current,
        })) {
          if (info && validKeys.has(k)) {
            currentMatches[k] = info;
          }
        }
        stagedMatchesRef.current = currentMatches;
        setStagedMatches(currentMatches);
        setQueueItems(buildQueueFromMatches(nextPaths, nextCustomPaths, currentMatches));
        setIsCompletedForSelection(false);
        setIsCancelled(false);
        setElapsedMs(0);
        setQueueResetVersion((v) => v + 1);
      }

      const parts: string[] = [];
      if (parsed.summary.builtInPathsCount > 0 || parsed.summary.customPathsCount > 0) {
        parts.push(
          `${parsed.summary.builtInPathsCount + parsed.summary.customPathsCount} source paths`
        );
      }
      if (parsed.summary.dndLeadsCount > 0) {
        parts.push(`${parsed.summary.dndLeadsCount} lead DND rules`);
      }
      if (parsed.summary.customDndCount > 0) {
        parts.push(`${parsed.summary.customDndCount} custom DND sources`);
      }
      if (parsed.summary.hasCallFilters) {
        parts.push('call filters');
      }
      if (parsed.summary.selectedLeadsCount > 0) {
        parts.push(`${parsed.summary.selectedLeadsCount} selected lead counts`);
      }
      if (parsed.summary.finalLeadColumnsCount > 0) {
        parts.push(`${parsed.summary.finalLeadColumnsCount} column rules`);
      }
      const summaryText =
        parts.length > 0
          ? `Imported ${parts.join(', ')} from ${file.name}`
          : `Imported mappings from ${file.name}`;
      showMappingNotice(summaryText);

      return {
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources: nextCustomDnd,
        finalLeadColumns: nextFinalLeadColumns,
        summaryText,
      };
    },
    [
      paths,
      customPaths,
      customDndSources,
      dndMappings,
      callDetailsFilters,
      selectedLeadCounts,
      finalLeadColumns,
      lastScannedFiles,
      applyFolderEntriesAgainstPaths,
      scheduleAutoGitHubBackup,
      showMappingNotice,
    ]
  );

  const handleConnectGitHub = useCallback(async () => {
    setApiError(null);
    const res = await fetch('/api/auth/github/url');
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Unable to start GitHub OAuth sign-in');
    }
    const popup = window.open(data.url, 'github_oauth_popup', 'width=600,height=700');
    if (!popup) {
      throw new Error('Popup was blocked. Allow popups to connect GitHub.');
    }
  }, []);

  const handleDisconnectGitHub = useCallback(async () => {
    setApiError(null);
    await fetch('/api/auth/github/logout', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    await refreshGitHubStatus();
    showMappingNotice('Disconnected GitHub OAuth session.');
  }, [refreshGitHubStatus, showMappingNotice]);

  const handleSaveGitHubSettings = useCallback(
    async (settings: GitHubSyncSettings) => {
      setApiError(null);
      const res = await fetch('/api/github/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(settings),
      });
      const data = (await res.json().catch(() => ({}))) as GitHubSyncSettings & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save GitHub settings');
      }
      await refreshGitHubStatus();
      showMappingNotice(`GitHub target saved (${data.repo} · ${data.branch} · ${data.filePath}).`);
    },
    [refreshGitHubStatus, showMappingNotice]
  );

  const handleBackupToGitHub = useCallback(
    async (overridePaths?: PathMap, overrideCustomPaths?: CustomPathDefinition[]) => {
      setApiError(null);
      setIsGitHubSyncing(true);
      try {
        const nextPaths = overridePaths ?? paths;
        const nextCustomPaths = overrideCustomPaths ?? customPaths;
        const res = await fetch('/api/github/backup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
            body: JSON.stringify({
              paths: nextPaths,
              customPaths: nextCustomPaths,
              dndMappings,
              customDndSources,
              callDetailsFilters,
              selectedLeadCounts,
              finalLeadColumns,
              commitMessage: 'Manual mapping JSON backup from Telesales Lead Engine',
            }),
          });
          const data = (await res.json().catch(() => ({}))) as GitHubBackupResponse & {
            error?: string;
          };
          if (!res.ok) {
            throw new Error(data.error || 'GitHub backup failed');
          }
          setGithubStatus((prev) =>
            prev
              ? {
                  ...prev,
                  lastSyncedAt: data.syncedAt,
                  lastCommitSha: data.commitSha,
                }
              : prev
          );
          showMappingNotice(
            `Backed up JSON to ${data.repo}/${data.filePath} (${data.commitSha.slice(0, 7) || 'committed'}).`
          );
          return data;
        } finally {
          setIsGitHubSyncing(false);
        }
      },
      [
        paths,
        customPaths,
        dndMappings,
        customDndSources,
        callDetailsFilters,
        selectedLeadCounts,
        finalLeadColumns,
        showMappingNotice,
      ]
    );

  const handleRestoreFromGitHub = useCallback(async (): Promise<DrawerImportMappingResult> => {
    setApiError(null);
    setIsGitHubSyncing(true);
    try {
      const res = await fetch('/api/github/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as GitHubRestoreResponse & {
        error?: string;
      };
      if (!res.ok || !data.config) {
        throw new Error(data.error || 'GitHub restore failed');
      }

      const nextPaths = { ...DEFAULT_PATHS, ...data.config.paths };
      const normalizedCustom = normalizeCustomConfigEntries(
        data.config.customPaths ?? [],
        data.config.customDndSources ?? []
      );
      const nextCustomPaths = normalizedCustom.customPaths;
      const nextCustomDnd = normalizedCustom.customDndSources;
      const nextDndMappings = data.config.dndMappings
        ? { ...clonePersistedDndMappings(), ...normalizeDndMappings(data.config.dndMappings) }
        : dndMappings;

      setPaths(nextPaths);
      saveLocalPaths(nextPaths);
      setCustomPaths(nextCustomPaths);
      saveCustomPaths(nextCustomPaths);
      setCustomDndSources(nextCustomDnd);
      saveCustomDndSources(nextCustomDnd);
      setDndMappings(nextDndMappings);
      saveDndMappings(nextDndMappings);
      if (data.config.callDetailsFilters) {
        setCallDetailsFilters(data.config.callDetailsFilters);
      }
      if (data.config.selectedLeadCounts) {
        const nextSel = normalizeSelectedLeadCounts(data.config.selectedLeadCounts);
        setSelectedLeadCounts(nextSel);
        saveSelectedLeadCounts(nextSel);
      }
      let nextFinalCols = finalLeadColumns;
      if (Array.isArray(data.config.finalLeadColumns)) {
        nextFinalCols = normalizeFinalLeadColumns(data.config.finalLeadColumns);
        setFinalLeadColumns(nextFinalCols);
        saveFinalLeadColumns(nextFinalCols);
      }

      if (lastScannedFiles.length > 0) {
        applyFolderEntriesAgainstPaths(lastScannedFiles, nextPaths, nextCustomPaths);
      } else {
        const validKeys = new Set(getAllDefinitions(nextCustomPaths).map((d) => d.key));
        const currentMatches: Partial<Record<string, StagedMatchInfo>> = {};
        for (const [k, info] of Object.entries({
          ...stagedMatchesRef.current,
          ...manualMatchesRef.current,
        })) {
          if (info && validKeys.has(k)) {
            currentMatches[k] = info;
          }
        }
        stagedMatchesRef.current = currentMatches;
        setStagedMatches(currentMatches);
        setQueueItems(buildQueueFromMatches(nextPaths, nextCustomPaths, currentMatches));
        setIsCompletedForSelection(false);
        setIsCancelled(false);
        setElapsedMs(0);
        setQueueResetVersion((v) => v + 1);
      }

      await refreshGitHubStatus();
      const summaryText = `Restored mappings from GitHub (${data.repo}/${data.filePath})`;
      showMappingNotice(summaryText);

      return {
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        customDndSources: nextCustomDnd,
        finalLeadColumns: nextFinalCols,
        summaryText,
      };
    } finally {
      setIsGitHubSyncing(false);
    }
  }, [
    dndMappings,
    finalLeadColumns,
    lastScannedFiles,
    applyFolderEntriesAgainstPaths,
    refreshGitHubStatus,
    showMappingNotice,
  ]);

  const flushQueuePatches = useCallback(() => {
    queueFlushRafRef.current = null;
    const pending = pendingQueuePatchesRef.current;
    if (pending.size === 0) return;
    const snapshot = new Map(pending);
    pending.clear();
    setQueueItems((prev) =>
      prev.map((item) => {
        const patch = snapshot.get(item.key);
        return patch ? { ...item, ...patch } : item;
      })
    );
  }, []);

  const updateQueueItem = useCallback(
    (key: string, patch: Partial<ProcessingQueueItem>, immediate = false) => {
      const prevPatch = pendingQueuePatchesRef.current.get(key);
      pendingQueuePatchesRef.current.set(key, prevPatch ? { ...prevPatch, ...patch } : patch);

      if (immediate) {
        if (queueFlushRafRef.current !== null) {
          window.cancelAnimationFrame(queueFlushRafRef.current);
          queueFlushRafRef.current = null;
        }
        flushQueuePatches();
        return;
      }

      if (queueFlushRafRef.current === null) {
        queueFlushRafRef.current = window.requestAnimationFrame(flushQueuePatches);
      }
    },
    [flushQueuePatches]
  );

  const handleCancelProcess = useCallback(() => {
    processAbortRef.current?.abort();
  }, []);

  const handleProcess = async () => {
    if (isProcessing) return;

    const currentMatches = stagedMatchesRef.current;
    const allDefs = getAllDefinitions(customPaths);
    const initialQueue = buildQueueFromMatches(paths, customPaths, currentMatches);
    const abortController = new AbortController();
    processAbortRef.current = abortController;
    pendingQueuePatchesRef.current.clear();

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
        const stagedFile = currentMatches[item.key]?.file;

        const itemStartMs = performance.now();
        updateQueueItem(
          item.key,
          {
            status: 'active',
            progressPct: 1.0,
            stageLabel:
              def.fileType === 'GOOGLE SHEET - AUTO' ? 'Fetching Google Sheet' : 'Reading file',
            completedSteps: 0,
            loadTimeMs: undefined,
          },
          true
        );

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
                  error: 'Select the local folder or browse this file first.',
                };

          if (abortController.signal.aborted) {
            updateQueueItem(
              item.key,
              {
                status: 'cancelled',
                stageLabel: 'Cancelled',
                loadTimeMs: Math.round(performance.now() - itemStartMs),
              },
              true
            );
            return;
          }

          const durationMs =
            typeof result.loadTimeMs === 'number' && result.loadTimeMs > 0
              ? result.loadTimeMs
              : Math.round(performance.now() - itemStartMs);

          if (result.status === 'success') {
            updateQueueItem(
              item.key,
              {
                status: 'done',
                progressPct: 100,
                stageLabel: undefined,
                completedSteps: item.totalSteps,
                rowCount: result.rowCount,
                loadTimeMs: durationMs,
              },
              true
            );
          } else {
            updateQueueItem(
              item.key,
              {
                status: 'error',
                progressPct: 100,
                stageLabel: undefined,
                completedSteps: item.totalSteps,
                loadTimeMs: durationMs,
                error: result.error || 'Failed to read source',
              },
              true
            );
          }
        } catch (fileErr) {
          const durationMs = Math.round(performance.now() - itemStartMs);
          if (isAbortError(fileErr) || abortController.signal.aborted) {
            updateQueueItem(
              item.key,
              {
                status: 'cancelled',
                stageLabel: 'Cancelled',
                loadTimeMs: durationMs,
              },
              true
            );
            return;
          }
          const msg =
            fileErr instanceof Error ? fileErr.message : `Failed to process ${item.fileName}`;
          updateQueueItem(
            item.key,
            {
              status: 'error',
              progressPct: 100,
              stageLabel: undefined,
              completedSteps: item.totalSteps,
              loadTimeMs: durationMs,
              error: msg,
            },
            true
          );
        }
      };

      // Schedule all selected local files and Google Sheets concurrently,
      // while capping concurrent >10MB XLSX workbook decoders at 2 so peak RAM never overflows.
      const executionOrder = [...initialQueue].sort((a, b) => {
        const defA = allDefs.find((d) => d.key === a.key);
        const defB = allDefs.find((d) => d.key === b.key);
        const isSheetA = defA?.fileType === 'GOOGLE SHEET - AUTO' ? 1 : 0;
        const isSheetB = defB?.fileType === 'GOOGLE SHEET - AUTO' ? 1 : 0;
        if (isSheetA !== isSheetB) return isSheetB - isSheetA;
        const sizeA = currentMatches[a.key]?.file?.size ?? 0;
        const sizeB = currentMatches[b.key]?.file?.size ?? 0;
        return sizeB - sizeA;
      });

      const HEAVY_XLSX_THRESHOLD_BYTES = 10 * 1024 * 1024;
      const MAX_CONCURRENT_HEAVY_XLSX = 2;
      const isHeavyXlsxItem = (item: ProcessingQueueItem): boolean => {
        const f = currentMatches[item.key]?.file;
        if (!f || f.size <= HEAVY_XLSX_THRESHOLD_BYTES) return false;
        const lower = f.name.toLowerCase();
        return !lower.endsWith('.csv') && !lower.endsWith('.txt');
      };

      const remainingItems = [...executionOrder];
      let activeHeavyXlsx = 0;
      const heavyWaiters: Array<() => void> = [];

      const notifyHeavyWaiters = () => {
        while (heavyWaiters.length > 0 && activeHeavyXlsx < MAX_CONCURRENT_HEAVY_XLSX) {
          const wake = heavyWaiters.shift();
          wake?.();
        }
      };

      const onAbortWake = () => {
        while (heavyWaiters.length > 0) {
          const wake = heavyWaiters.shift();
          wake?.();
        }
      };
      abortController.signal.addEventListener('abort', onAbortWake, { once: true });

      const pickNextItem = async (): Promise<{
        item: ProcessingQueueItem;
        heavy: boolean;
      } | null> => {
        while (remainingItems.length > 0) {
          if (abortController.signal.aborted) return null;

          let idx = -1;
          if (activeHeavyXlsx < MAX_CONCURRENT_HEAVY_XLSX) {
            idx = 0;
          } else {
            idx = remainingItems.findIndex((it) => !isHeavyXlsxItem(it));
          }

          if (idx >= 0) {
            const [item] = remainingItems.splice(idx, 1);
            const heavy = isHeavyXlsxItem(item);
            if (heavy) activeHeavyXlsx++;
            return { item, heavy };
          }

          await new Promise<void>((resolve) => {
            heavyWaiters.push(resolve);
          });
        }
        return null;
      };

      const concurrency = Math.min(executionOrder.length, getWorkerConcurrency());
      const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
        while (true) {
          if (abortController.signal.aborted) return;
          const next = await pickNextItem();
          if (!next) return;
          try {
            await processSingleItem(next.item);
          } finally {
            if (next.heavy) {
              activeHeavyXlsx = Math.max(0, activeHeavyXlsx - 1);
              notifyHeavyWaiters();
            }
          }
        }
      });

      const customDndTask =
        customDndSources.length > 0
          ? Promise.all(
              customDndSources.map(async (customSrc) => {
                if (abortController.signal.aborted) return;
                const expectedName = getBaseFilename(customSrc.path);
                const expectedTail = getTailPath(customSrc.path);
                const matchedFile =
                  manualMatchesRef.current[customSrc.id]?.file ||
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
            )
          : Promise.resolve();

      await Promise.all([...runners, customDndTask]);
      flushQueuePatches();

      if (abortController.signal.aborted) {
        setIsCancelled(true);
        computeClientMsisdnLists(callDetailsFilters, customDndSources, customPaths);
        setDataVersion((v) => v + 1);
        return;
      }

      computeClientMsisdnLists(callDetailsFilters, customDndSources, customPaths);
      setIsCompletedForSelection(true);
      setDataVersion((v) => v + 1);

      window.setTimeout(() => {
        getReadyLeadSummaries(dndMappings, callDetailsFilters, customDndSources, customPaths);
      }, 0);
    } catch (err) {
      if (isAbortError(err) || abortController.signal.aborted) {
        setIsCancelled(true);
      } else {
        setApiError(err instanceof Error ? err.message : 'Processing failed');
      }
    } finally {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (queueFlushRafRef.current !== null) {
        window.cancelAnimationFrame(queueFlushRafRef.current);
        queueFlushRafRef.current = null;
      }
      flushQueuePatches();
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

  const totalDndRulesCount = useMemo(
    () =>
      READY_LEAD_DEFINITIONS.reduce(
        (sum, lead) => sum + (dndMappings[lead.id]?.length ?? 0),
        0
      ),
    [dndMappings]
  );

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900">
      <TopControlBar
        activePage={activePage}
        onChangePage={handleChangePage}
        onOpenSettings={() => {
          setDrawerSection('paths');
          setIsDrawerOpen(true);
        }}
        onOpenDndMapping={() => {
          setDrawerSection('dnd');
          setIsDrawerOpen(true);
        }}
        onOpenSelectedLead={() => {
          setDrawerSection('selected_lead');
          setIsDrawerOpen(true);
        }}
        onOpenColumnManagement={() => {
          setDrawerSection('column_management');
          setIsDrawerOpen(true);
        }}
        onExportMappings={() => handleExportMappingsXlsx()}
        onImportMappings={async (file) => {
          try {
            await handleImportMappingsXlsx(file);
          } catch (err) {
            setApiError(
              err instanceof Error ? err.message : 'Failed to import XLSX mapping file'
            );
          }
        }}
        onBackupToGitHub={async () => {
          try {
            await handleBackupToGitHub();
          } catch (err) {
            setApiError(err instanceof Error ? err.message : 'GitHub backup failed');
          }
        }}
        onRestoreFromGitHub={async () => {
          try {
            await handleRestoreFromGitHub();
          } catch (err) {
            setApiError(err instanceof Error ? err.message : 'GitHub restore failed');
          }
        }}
        isGitHubSyncing={isGitHubSyncing}
      />

      <main className="w-full px-4 sm:px-6 py-5 space-y-5">
        {apiError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            <span>{apiError}</span>
            <button
              type="button"
              onClick={() => setApiError(null)}
              className="text-red-600 hover:text-red-900 font-semibold"
            >
              Dismiss
            </button>
          </div>
        )}

        {mappingNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
          >
            <span>{mappingNotice}</span>
            <button
              type="button"
              onClick={() => setMappingNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 font-semibold"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className={activePage === 'loader' ? 'space-y-5' : 'hidden'}>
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
              title="Open DND Mapping configuration"
              className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:border-blue-400 hover:bg-blue-50/40 whitespace-nowrap"
            >
              <span className="font-mono font-semibold text-slate-900">DND Mapping</span>
              <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700 tabular-nums">
                {READY_LEAD_DEFINITIONS.length} leads
              </span>
              <span className="text-slate-300">·</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {totalDndRulesCount} rules
              </span>
            </button>
          </section>

          {/* Unified Concurrent Processing Table */}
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
        </div>

        {visitedPages.has('dnd_lists') && (
          <div className={activePage === 'dnd_lists' ? '' : 'hidden'}>
            <Page2DndLists
              filters={callDetailsFilters}
              onChangeFilters={(nextFilters) => {
                setCallDetailsFilters(nextFilters);
                void persistConfigToServer({ callDetailsFilters: nextFilters });
                scheduleAutoGitHubBackup({ callDetailsFilters: nextFilters });
                window.setTimeout(() => {
                  getReadyLeadSummaries(dndMappings, nextFilters, customDndSources, customPaths);
                }, 0);
              }}
              dataVersion={dataVersion}
              isProcessing={isProcessing}
              customDndSources={customDndSources}
              customPaths={customPaths}
            />
          </div>
        )}

        {visitedPages.has('ready_leads') && (
          <div className={activePage === 'ready_leads' ? '' : 'hidden'}>
            <Page3ReadyLeads
              dataVersion={dataVersion}
              isProcessing={isProcessing}
              isActivePage={activePage === 'ready_leads'}
              filters={callDetailsFilters}
              dndMappings={dndMappings}
              customDndSources={customDndSources}
              customPaths={customPaths}
              onChangeDndMapping={handleChangeLeadDnd}
            />
          </div>
        )}

        {visitedPages.has('clm_wise') && (
          <div className={activePage === 'clm_wise' ? '' : 'hidden'}>
            <PageClmWise
              dataVersion={dataVersion}
              isProcessing={isProcessing}
              filters={callDetailsFilters}
              dndMappings={dndMappings}
              customDndSources={customDndSources}
              customPaths={customPaths}
            />
          </div>
        )}

        {visitedPages.has('selected_lead') && (
          <div className={activePage === 'selected_lead' ? '' : 'hidden'}>
            <PageSelectedLead
              dataVersion={dataVersion}
              isProcessing={isProcessing}
              isActivePage={activePage === 'selected_lead'}
              filters={callDetailsFilters}
              dndMappings={dndMappings}
              customDndSources={customDndSources}
              customPaths={customPaths}
              selectedLeadCounts={selectedLeadCounts}
              onChangeSelectedLeadCount={handleChangeSelectedLeadCount}
              onBulkChangeSelectedLeadCounts={handleBulkChangeSelectedLeadCounts}
            />
          </div>
        )}

        {visitedPages.has('final_lead') && (
          <div className={activePage === 'final_lead' ? '' : 'hidden'}>
            <Page4FinalLead
              dataVersion={dataVersion}
              isProcessing={isProcessing}
              filters={callDetailsFilters}
              dndMappings={dndMappings}
              customDndSources={customDndSources}
              customPaths={customPaths}
              selectedLeadCounts={selectedLeadCounts}
              finalLeadColumns={finalLeadColumns}
              onOpenColumnManagement={() => {
                setDrawerSection('column_management');
                setIsDrawerOpen(true);
              }}
            />
          </div>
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
        stagedMatches={stagedMatches}
        isSaving={isSavingPaths}
        onClose={() => setActiveSegmentModal(null)}
        onSavePaths={handleSavePaths}
        onStageManualFile={handleStageManualFile}
      />

      {/* Full Path Settings Drawer (with DND Mapping, Selected Lead & Column Management Sections) */}
      <PathConfigDrawer
        isOpen={isDrawerOpen}
        initialSection={drawerSection}
        paths={paths}
        customPaths={customPaths}
        dndMappings={dndMappings}
        customDndSources={customDndSources}
        selectedLeadCounts={selectedLeadCounts}
        finalLeadColumns={finalLeadColumns}
        filters={callDetailsFilters}
        dataVersion={dataVersion}
        stagedMatches={stagedMatches}
        isSaving={isSavingPaths}
        onClose={() => setIsDrawerOpen(false)}
        onSavePaths={handleSavePaths}
        onStageManualFile={handleStageManualFile}
        onResetDefaults={handleResetDefaults}
        onChangeDndMapping={handleChangeLeadDnd}
        onResetAllDndMappings={handleResetAllDndMappings}
        onChangeSelectedLeadCount={handleChangeSelectedLeadCount}
        onBulkChangeSelectedLeadCounts={handleBulkChangeSelectedLeadCounts}
        onChangeFinalLeadColumns={handleChangeFinalLeadColumns}
        onResetFinalLeadColumns={handleResetFinalLeadColumns}
        onAddCustomDndSource={handleAddCustomDndSource}
        onRemoveCustomDndSource={handleRemoveCustomDndSource}
        onExportMappings={handleExportMappingsXlsx}
        onImportMappings={handleImportMappingsXlsx}
        githubStatus={githubStatus}
        isGitHubSyncing={isGitHubSyncing}
        onConnectGitHub={async () => {
          try {
            await handleConnectGitHub();
          } catch (err) {
            setApiError(err instanceof Error ? err.message : 'GitHub connect failed');
          }
        }}
        onDisconnectGitHub={handleDisconnectGitHub}
        onSaveGitHubSettings={handleSaveGitHubSettings}
        onBackupToGitHub={handleBackupToGitHub}
        onRestoreFromGitHub={handleRestoreFromGitHub}
      />
    </div>
  );
}
