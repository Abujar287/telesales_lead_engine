import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LeadDatasetPreviewModal } from './components/LeadDatasetPreviewModal';
import { Page2DndLists } from './components/Page2DndLists';
import { Page3ReadyLeads } from './components/Page3ReadyLeads';
import { Page4FinalLead } from './components/Page4FinalLead';
import { PageClmWise } from './components/PageClmWise';
import { PageColumnMapping } from './components/PageColumnMapping';
import { PageLimitSet } from './components/PageLimitSet';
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
  DEFAULT_CUSTOM_PATHS,
  DEFAULT_DND_MAPPINGS,
  DEFAULT_FINAL_LEAD_COLUMNS,
  DEFAULT_LIST_COLUMN_MAPPINGS,
  DEFAULT_PATHS,
  DEFAULT_SELECTED_LEAD_COUNTS,
  DND_SOURCE_DEFINITIONS,
  INITIAL_DEFAULT_DND_MAPPINGS,
  LOCAL_STORAGE_CALL_FILTERS_KEY,
  LOCAL_STORAGE_COLUMN_MAPPINGS_KEY,
  LOCAL_STORAGE_CUSTOM_PATHS_KEY,
  LOCAL_STORAGE_DND_MAPPINGS_KEY,
  LOCAL_STORAGE_LIST_COLUMN_MAPPINGS_KEY,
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
  CustomPathDefinition,
  FinalLeadColumnRule,
  GitHubBackupResponse,
  GitHubRestoreResponse,
  GitHubStatusResponse,
  GitHubSyncSettings,
  LeadDndMappingMap,
  ListColumnMappingMap,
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

function loadCallDetailsFilters(): CallDetailsFilterConfig {
  const fallback = createDefaultCallFilters();
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_CALL_FILTERS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CallDetailsFilterConfig>;
    if (
      parsed?.acquisition?.acquisition_dial?.startDate &&
      parsed?.acquisition?.acquisition_ans?.startDate &&
      parsed?.retention?.dial?.startDate &&
      parsed?.retention?.answer?.startDate
    ) {
      return {
        acquisition: {
          acquisition_dial: parsed.acquisition.acquisition_dial,
          acquisition_ans: parsed.acquisition.acquisition_ans,
        },
        retention: {
          dial: parsed.retention.dial,
          answer: parsed.retention.answer,
        },
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function saveCallDetailsFilters(filters: CallDetailsFilterConfig): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_CALL_FILTERS_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage quota errors
  }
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
  rawCustomPaths: CustomPathDefinition[]
): {
  customPaths: CustomPathDefinition[];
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

  return { customPaths, changed };
}

function loadCustomPaths(): CustomPathDefinition[] {
  try {
    const rawPaths = window.localStorage.getItem(LOCAL_STORAGE_CUSTOM_PATHS_KEY);
    const parsedPaths = rawPaths ? JSON.parse(rawPaths) : DEFAULT_CUSTOM_PATHS;
    const normalized = normalizeCustomConfigEntries(
      Array.isArray(parsedPaths) ? (parsedPaths as CustomPathDefinition[]) : [...DEFAULT_CUSTOM_PATHS]
    );
    if (normalized.changed) {
      saveCustomPaths(normalized.customPaths);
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

function normalizeListColumnMappings(raw: unknown): ListColumnMappingMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: ListColumnMappingMap = {};
  for (const [listKey, rowVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_READY_LEAD_SET.has(listKey)) continue;
    if (!rowVal || typeof rowVal !== 'object' || Array.isArray(rowVal)) continue;
    const rowOut: Record<string, string> = {};
    for (const [stdCol, srcCol] of Object.entries(rowVal as Record<string, unknown>)) {
      const cleanStd = stdCol.trim();
      const cleanSrc = typeof srcCol === 'string' ? srcCol.trim() : '';
      if (cleanStd && cleanSrc) {
        rowOut[cleanStd] = cleanSrc;
      }
    }
    if (Object.keys(rowOut).length > 0) {
      out[listKey as ReadyLeadListId] = rowOut;
    }
  }
  return out;
}

function loadListColumnMappings(): ListColumnMappingMap {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_LIST_COLUMN_MAPPINGS_KEY);
    if (!raw) return { ...DEFAULT_LIST_COLUMN_MAPPINGS };
    return normalizeListColumnMappings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LIST_COLUMN_MAPPINGS };
  }
}

function saveListColumnMappings(mappings: ListColumnMappingMap): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_LIST_COLUMN_MAPPINGS_KEY, JSON.stringify(mappings));
  } catch {
    // Ignore storage quota errors
  }
}

let clientConfigSyncChain: Promise<void> = Promise.resolve();

function persistConfigToServer(payload: {
  paths?: PathMap;
  customPaths?: CustomPathDefinition[];
  dndMappings?: Partial<LeadDndMappingMap>;
  callDetailsFilters?: CallDetailsFilterConfig;
  selectedLeadCounts?: SelectedLeadCountMap;
  finalLeadColumns?: FinalLeadColumnRule[];
  listColumnMappings?: ListColumnMappingMap;
  githubSync?: GitHubSyncSettings;
}): Promise<void> {
  const job = clientConfigSyncChain.then(async () => {
    try {
      await fetch('/api/config', {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });
    } catch {
      // Keep localStorage functional even if backend persistence fails
    }
  });
  clientConfigSyncChain = job.catch(() => undefined);
  return job;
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
    loadCallDetailsFilters()
  );
  const [dndMappings, setDndMappings] = useState<Partial<LeadDndMappingMap>>(() =>
    loadDndMappings()
  );
  const [selectedLeadCounts, setSelectedLeadCounts] = useState<SelectedLeadCountMap>(() =>
    loadSelectedLeadCounts()
  );
  const [finalLeadColumns, setFinalLeadColumns] = useState<FinalLeadColumnRule[]>(() =>
    loadFinalLeadColumns()
  );
  const [listColumnMappings, setListColumnMappings] = useState<ListColumnMappingMap>(() =>
    loadListColumnMappings()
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
    callDetailsFilters: CallDetailsFilterConfig;
    selectedLeadCounts: SelectedLeadCountMap;
    finalLeadColumns: FinalLeadColumnRule[];
    listColumnMappings: ListColumnMappingMap;
  }>({
    paths,
    customPaths,
    dndMappings,
    callDetailsFilters,
    selectedLeadCounts,
    finalLeadColumns,
    listColumnMappings,
  });

  useEffect(() => {
    latestMappingSnapshotRef.current = {
      paths,
      customPaths,
      dndMappings,
      callDetailsFilters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
    };
  }, [
    paths,
    customPaths,
    dndMappings,
    callDetailsFilters,
    selectedLeadCounts,
    finalLeadColumns,
    listColumnMappings,
  ]);

  // Bidirectional sync with config.json on initial mount so 3-dot mappings never get lost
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
          callDetailsFilters?: CallDetailsFilterConfig;
          selectedLeadCounts?: SelectedLeadCountMap;
          finalLeadColumns?: FinalLeadColumnRule[];
          listColumnMappings?: ListColumnMappingMap;
        };
        if (cancelled) return;

        let loadedPaths = paths;
        let loadedCustomPaths = customPaths;
        let pathsChanged = false;
        let serverNeedsSync = false;

        const hasLocalPaths = Boolean(window.localStorage.getItem(LOCAL_STORAGE_PATHS_KEY));
        if (!hasLocalPaths && data.paths) {
          const mergedPaths = { ...DEFAULT_PATHS, ...data.paths };
          loadedPaths = mergedPaths;
          pathsChanged = true;
          setPaths(mergedPaths);
          saveLocalPaths(mergedPaths);
        } else if (hasLocalPaths) {
          serverNeedsSync = true;
        }

        const localCustomNonEmpty = customPaths.length > 0;
        if (!localCustomNonEmpty && Array.isArray(data.customPaths) && data.customPaths.length > 0) {
          const normalized = normalizeCustomConfigEntries(data.customPaths);
          if (normalized.customPaths.length > 0) {
            loadedCustomPaths = normalized.customPaths;
            pathsChanged = true;
            setCustomPaths(normalized.customPaths);
            saveCustomPaths(normalized.customPaths);
          }
        } else if (localCustomNonEmpty && (!data.customPaths || data.customPaths.length === 0)) {
          serverNeedsSync = true;
        }

        if (pathsChanged) {
          setQueueItems(buildQueueFromMatches(loadedPaths, loadedCustomPaths, {}));
        }

        const hasLocalDnd = Boolean(window.localStorage.getItem(LOCAL_STORAGE_DND_MAPPINGS_KEY));
        if (data.dndMappings && Object.keys(data.dndMappings).length > 0 && !hasLocalDnd) {
          const normalizedDnd = normalizeDndMappings(data.dndMappings);
          setDndMappings(normalizedDnd);
          saveDndMappings(normalizedDnd);
        } else if (hasLocalDnd) {
          serverNeedsSync = true;
        }

        const hasLocalFilters = Boolean(window.localStorage.getItem(LOCAL_STORAGE_CALL_FILTERS_KEY));
        if (data.callDetailsFilters && !hasLocalFilters) {
          setCallDetailsFilters(data.callDetailsFilters);
          saveCallDetailsFilters(data.callDetailsFilters);
        } else if (hasLocalFilters && !data.callDetailsFilters) {
          serverNeedsSync = true;
        }

        const localSelectedCount = Object.keys(selectedLeadCounts).length;
        const serverSelectedCount = data.selectedLeadCounts
          ? Object.keys(data.selectedLeadCounts).length
          : 0;
        if (localSelectedCount === 0 && serverSelectedCount > 0 && data.selectedLeadCounts) {
          const normalizedSel = normalizeSelectedLeadCounts(data.selectedLeadCounts);
          setSelectedLeadCounts(normalizedSel);
          saveSelectedLeadCounts(normalizedSel);
        } else if (localSelectedCount > 0 && serverSelectedCount === 0) {
          serverNeedsSync = true;
        }

        const localFinalColsCount = finalLeadColumns.length;
        const serverFinalColsCount = Array.isArray(data.finalLeadColumns)
          ? data.finalLeadColumns.length
          : 0;
        if (localFinalColsCount === 0 && serverFinalColsCount > 0 && data.finalLeadColumns) {
          const normalizedCols = normalizeFinalLeadColumns(data.finalLeadColumns);
          setFinalLeadColumns(normalizedCols);
          saveFinalLeadColumns(normalizedCols);
        } else if (localFinalColsCount > 0 && serverFinalColsCount === 0) {
          serverNeedsSync = true;
        }

        const localListColsCount = Object.keys(listColumnMappings).length;
        const serverListColsCount = data.listColumnMappings
          ? Object.keys(data.listColumnMappings).length
          : 0;
        if (localListColsCount === 0 && serverListColsCount > 0 && data.listColumnMappings) {
          const normalizedListCols = normalizeListColumnMappings(data.listColumnMappings);
          setListColumnMappings(normalizedListCols);
          saveListColumnMappings(normalizedListCols);
        } else if (localListColsCount > 0 && serverListColsCount === 0) {
          serverNeedsSync = true;
        }

        if (serverNeedsSync) {
          void persistConfigToServer({
            paths: loadedPaths,
            customPaths: loadedCustomPaths,
            dndMappings,
            callDetailsFilters,
            selectedLeadCounts,
            finalLeadColumns,
            listColumnMappings,
          });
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
      callDetailsFilters?: CallDetailsFilterConfig;
      selectedLeadCounts?: SelectedLeadCountMap;
      finalLeadColumns?: FinalLeadColumnRule[];
      listColumnMappings?: ListColumnMappingMap;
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
            if (data.ok && !data.skipped) {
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

  const handleChangeListColumnMappingCell = useCallback(
    (listName: ReadyLeadListId, targetCol: string, sourceCol: string) => {
      setListColumnMappings((prev) => {
        const prevRow = { ...(prev[listName] ?? {}) };
        if (sourceCol) {
          prevRow[targetCol] = sourceCol;
        } else {
          delete prevRow[targetCol];
        }
        const next: ListColumnMappingMap = { ...prev };
        if (Object.keys(prevRow).length > 0) {
          next[listName] = prevRow;
        } else {
          delete next[listName];
        }
        saveListColumnMappings(next);
        void persistConfigToServer({ listColumnMappings: next });
        scheduleAutoGitHubBackup({ listColumnMappings: next });
        return next;
      });
    },
    [scheduleAutoGitHubBackup]
  );

  const handleBulkReplaceListColumnMappings = useCallback(
    (nextMappings: ListColumnMappingMap) => {
      const normalized = normalizeListColumnMappings(nextMappings);
      setListColumnMappings(normalized);
      saveListColumnMappings(normalized);
      void persistConfigToServer({ listColumnMappings: normalized });
      scheduleAutoGitHubBackup({ listColumnMappings: normalized });
    },
    [scheduleAutoGitHubBackup]
  );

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
    const normalizedCustom = normalizeCustomConfigEntries(rawNextCustomPaths);
    const nextCustomPaths = normalizedCustom.customPaths;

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

      await persistConfigToServer({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
      });
      scheduleAutoGitHubBackup({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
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
        callDetailsFilters,
        selectedLeadCounts,
        finalLeadColumns,
        listColumnMappings,
      });
      showMappingNotice('Exported all path & DND mappings to XLSX.');
    },
    [
      paths,
      customPaths,
      dndMappings,
      callDetailsFilters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
      showMappingNotice,
    ]
  );

  const handleImportMappingsXlsx = useCallback(
    async (file: File): Promise<DrawerImportMappingResult> => {
      setApiError(null);
      const parsed = await parseMappingsFromXlsxFile(file, paths, callDetailsFilters);

      const nextPaths = parsed.paths ?? paths;
      const rawNextCustomPaths = parsed.customPaths ?? customPaths;
      const normalizedCustom = normalizeCustomConfigEntries(rawNextCustomPaths);
      const nextCustomPaths = normalizedCustom.customPaths;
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
      const nextListColumnMappings = parsed.listColumnMappings
        ? normalizeListColumnMappings(parsed.listColumnMappings)
        : listColumnMappings;

      if (parsed.paths) {
        setPaths(nextPaths);
        saveLocalPaths(nextPaths);
      }
      if (parsed.customPaths) {
        setCustomPaths(nextCustomPaths);
        saveCustomPaths(nextCustomPaths);
      }
      if (parsed.dndMappings) {
        setDndMappings(nextDndMappings);
        saveDndMappings(nextDndMappings);
      }
      if (parsed.callDetailsFilters) {
        setCallDetailsFilters(nextCallFilters);
        saveCallDetailsFilters(nextCallFilters);
      }
      if (parsed.selectedLeadCounts) {
        setSelectedLeadCounts(nextSelectedLeadCounts);
        saveSelectedLeadCounts(nextSelectedLeadCounts);
      }
      if (parsed.finalLeadColumns) {
        setFinalLeadColumns(nextFinalLeadColumns);
        saveFinalLeadColumns(nextFinalLeadColumns);
      }
      if (parsed.listColumnMappings) {
        setListColumnMappings(nextListColumnMappings);
        saveListColumnMappings(nextListColumnMappings);
      }

      await persistConfigToServer({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        callDetailsFilters: nextCallFilters,
        selectedLeadCounts: nextSelectedLeadCounts,
        finalLeadColumns: nextFinalLeadColumns,
        listColumnMappings: nextListColumnMappings,
      });
      scheduleAutoGitHubBackup({
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        callDetailsFilters: nextCallFilters,
        selectedLeadCounts: nextSelectedLeadCounts,
        finalLeadColumns: nextFinalLeadColumns,
        listColumnMappings: nextListColumnMappings,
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
      if (parsed.summary.hasCallFilters) {
        parts.push('call filters');
      }
      if (parsed.summary.selectedLeadsCount > 0) {
        parts.push(`${parsed.summary.selectedLeadsCount} selected lead counts`);
      }
      if (parsed.summary.finalLeadColumnsCount > 0) {
        parts.push(`${parsed.summary.finalLeadColumnsCount} column rules`);
      }
      if (parsed.summary.listColumnMappingsCount > 0) {
        parts.push(`${parsed.summary.listColumnMappingsCount} column mappings`);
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
        finalLeadColumns: nextFinalLeadColumns,
        summaryText,
      };
    },
    [
      paths,
      customPaths,
      dndMappings,
      callDetailsFilters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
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
              callDetailsFilters,
              selectedLeadCounts,
              finalLeadColumns,
              listColumnMappings,
              commitMessage: 'Manual mapping JSON backup from Telesales Lead Engine',
            }),
          });
          const data = (await res.json().catch(() => ({}))) as GitHubBackupResponse & {
            error?: string;
            message?: string;
          };
          if (!res.ok || data.skipped || !data.ok) {
            throw new Error(data.error || data.message || 'GitHub backup failed');
          }
          const shortSha = (data.commitSha || '').slice(0, 7) || 'committed';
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
            `Exported ${data.xlsxFilePath || 'telesales_mappings.xlsx'} to GitHub ${data.repo} (${shortSha}).`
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
        callDetailsFilters,
        selectedLeadCounts,
        finalLeadColumns,
        listColumnMappings,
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
      const normalizedCustom = normalizeCustomConfigEntries(data.config.customPaths ?? []);
      const nextCustomPaths = normalizedCustom.customPaths;
      const nextDndMappings = data.config.dndMappings
        ? { ...clonePersistedDndMappings(), ...normalizeDndMappings(data.config.dndMappings) }
        : dndMappings;

      setPaths(nextPaths);
      saveLocalPaths(nextPaths);
      setCustomPaths(nextCustomPaths);
      saveCustomPaths(nextCustomPaths);
      setDndMappings(nextDndMappings);
      saveDndMappings(nextDndMappings);
      if (data.config.callDetailsFilters) {
        setCallDetailsFilters(data.config.callDetailsFilters);
        saveCallDetailsFilters(data.config.callDetailsFilters);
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
      if (data.config.listColumnMappings) {
        const nextListCols = normalizeListColumnMappings(data.config.listColumnMappings);
        setListColumnMappings(nextListCols);
        saveListColumnMappings(nextListCols);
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
      const importedTarget =
        data.sourceType === 'xlsx'
          ? data.xlsxFilePath || 'telesales_mappings.xlsx'
          : data.filePath;
      const summaryText = `Imported mappings from GitHub (${data.repo}/${importedTarget})`;
      showMappingNotice(summaryText);

      return {
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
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

      await Promise.all(runners);
      flushQueuePatches();

      if (abortController.signal.aborted) {
        setIsCancelled(true);
        computeClientMsisdnLists(callDetailsFilters, customPaths);
        setDataVersion((v) => v + 1);
        return;
      }

      computeClientMsisdnLists(callDetailsFilters, customPaths);
      setIsCompletedForSelection(true);
      setDataVersion((v) => v + 1);

      window.setTimeout(() => {
        getReadyLeadSummaries(dndMappings, callDetailsFilters, customPaths);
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
        githubStatus={githubStatus}
        onConnectGitHub={async () => {
          try {
            await handleConnectGitHub();
          } catch (err) {
            setApiError(err instanceof Error ? err.message : 'GitHub connect failed');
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
                saveCallDetailsFilters(nextFilters);
                void persistConfigToServer({ callDetailsFilters: nextFilters });
                scheduleAutoGitHubBackup({ callDetailsFilters: nextFilters });
                window.setTimeout(() => {
                  getReadyLeadSummaries(dndMappings, nextFilters, customPaths);
                }, 0);
              }}
              dataVersion={dataVersion}
              isProcessing={isProcessing}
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
              customPaths={customPaths}
              onChangeDndMapping={handleChangeLeadDnd}
              onOpenDndMapping={() => {
                setDrawerSection('dnd');
                setIsDrawerOpen(true);
              }}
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
              customPaths={customPaths}
            />
          </div>
        )}

        {visitedPages.has('column_mapping') && (
          <div className={activePage === 'column_mapping' ? '' : 'hidden'}>
            <PageColumnMapping
              dataVersion={dataVersion}
              listColumnMappings={listColumnMappings}
              onChangeCell={handleChangeListColumnMappingCell}
              onBulkReplaceMappings={handleBulkReplaceListColumnMappings}
            />
          </div>
        )}

        {visitedPages.has('limit_set') && (
          <div className={activePage === 'limit_set' ? '' : 'hidden'}>
            <PageLimitSet
              dataVersion={dataVersion}
              isProcessing={isProcessing}
              filters={callDetailsFilters}
              dndMappings={dndMappings}
              customPaths={customPaths}
              selectedLeadCounts={selectedLeadCounts}
              listColumnMappings={listColumnMappings}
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
              customPaths={customPaths}
              selectedLeadCounts={selectedLeadCounts}
              finalLeadColumns={finalLeadColumns}
              listColumnMappings={listColumnMappings}
              onOpenColumnManagement={() => handleChangePage('column_mapping')}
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
