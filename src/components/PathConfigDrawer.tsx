import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CloudDownload,
  CloudUpload,
  Columns3,
  Download,
  FolderOpen,
  GitBranch,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  canonicalizeDndId,
  CLM_MAPPING_DEFINITIONS,
  DEFAULT_PATHS,
  DND_SOURCE_DEFINITIONS,
  inferFileTypeFromPath,
  INITIAL_DEFAULT_DND_MAPPINGS,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
} from '../lib/defaultPaths';
import {
  FINAL_LEAD_META_COLUMNS,
  getAvailableLeadSourceColumns,
  getClmMappingSummaries,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  ClmMappingId,
  CustomPathDefinition,
  FinalLeadColumnRule,
  GitHubStatusResponse,
  GitHubSyncSettings,
  LeadDndMappingMap,
  MsisdnListId,
  PathKey,
  PathMap,
  ReadyLeadListId,
  SegmentId,
  SelectedLeadCountMap,
  StagedMatchInfo,
} from '../types';

function stripWrappingQuotes(raw: string): string {
  return raw.trim().replace(/^["']+|["']+$/g, '').trim();
}

function fileStem(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '').trim();
}

export interface DrawerImportMappingResult {
  paths?: PathMap;
  customPaths?: CustomPathDefinition[];
  dndMappings?: Partial<LeadDndMappingMap>;
  finalLeadColumns?: FinalLeadColumnRule[];
  summaryText: string;
}

interface PathConfigDrawerProps {
  isOpen: boolean;
  initialSection?: 'paths' | 'dnd' | 'selected_lead' | 'column_management';
  paths: PathMap;
  customPaths: CustomPathDefinition[];
  dndMappings: Partial<LeadDndMappingMap>;
  selectedLeadCounts?: SelectedLeadCountMap;
  finalLeadColumns?: FinalLeadColumnRule[];
  filters?: CallDetailsFilterConfig;
  dataVersion?: number;
  stagedMatches?: Partial<Record<string, StagedMatchInfo>>;
  isSaving: boolean;
  onClose: () => void;
  onSavePaths: (
    nextPaths: PathMap,
    nextCustomPaths?: CustomPathDefinition[],
    options?: { keepOpen?: boolean }
  ) => Promise<void>;
  onStageManualFile?: (key: string, file: File) => void;
  onResetDefaults: () => Promise<void>;
  onChangeDndMapping: (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => void;
  onResetAllDndMappings: () => void;
  onChangeSelectedLeadCount?: (clmId: ClmMappingId, count: number) => void;
  onBulkChangeSelectedLeadCounts?: (nextCounts: SelectedLeadCountMap) => void;
  onChangeFinalLeadColumns?: (nextCols: FinalLeadColumnRule[]) => void;
  onResetFinalLeadColumns?: () => void;
  onExportMappings?: (draftPaths?: PathMap, draftCustomPaths?: CustomPathDefinition[]) => void;
  onImportMappings?: (file: File) => Promise<DrawerImportMappingResult | void>;
  githubStatus?: GitHubStatusResponse | null;
  isGitHubSyncing?: boolean;
  onConnectGitHub?: () => void | Promise<void>;
  onDisconnectGitHub?: () => void | Promise<void>;
  onSaveGitHubSettings?: (settings: GitHubSyncSettings) => Promise<void>;
  onBackupToGitHub?: (
    draftPaths?: PathMap,
    draftCustomPaths?: CustomPathDefinition[]
  ) => Promise<{ commitSha?: string; syncedAt?: string } | void>;
  onRestoreFromGitHub?: () => Promise<DrawerImportMappingResult | void>;
}

const SOURCE_PATH_GROUPS: Array<{
  id: SegmentId;
  sourceLabel: string;
  rows: Array<{ key: PathKey; displayName: string }>;
}> = [
  {
    id: 'retention_raw',
    sourceLabel: 'Retention Lead Raw File',
    rows: [
      { key: 'main_cohort', displayName: 'main_cohort' },
      { key: 'second_main_sbu', displayName: 'second_main_sbu' },
    ],
  },
  {
    id: 'acquisition_raw',
    sourceLabel: 'Acquisition Lead Raw File',
    rows: [
      { key: 'new_reg', displayName: 'new_reg' },
      { key: 'internal_cold_raw', displayName: 'internal_cold_raw' },
      { key: 'external_cold_main_raw', displayName: 'external_cold_main_raw' },
      { key: 'plus_45', displayName: 'plus_45' },
      { key: 'ib_call', displayName: 'ib_call' },
      { key: 'info_call', displayName: 'info_call' },
    ],
  },
  {
    id: 'system_excludes',
    sourceLabel: 'Exclude File',
    rows: [
      { key: 'metabase_DND', displayName: 'metabase_DND' },
      { key: 'kam', displayName: 'kam' },
      { key: 'recent_ordered_customer', displayName: 'recent_ordered_customer' },
      { key: 'extra_dnd_list_lead', displayName: 'extra_dnd_list_lead' },
      { key: 'manual_exclude_xlsx', displayName: 'manual_exclude_xlsx' },
      { key: 'manual_exclude', displayName: 'manual_exclude' },
    ],
  },
  {
    id: 'acquisition_excludes',
    sourceLabel: 'Acquisition Exclude',
    rows: [
      { key: 'ordered_customer', displayName: 'ordered_customer' },
      { key: 'out_of_area', displayName: 'out_of_area' },
    ],
  },
  {
    id: 'previous_month',
    sourceLabel: 'Telesales Called Customers File',
    rows: [
      { key: 'previous_month', displayName: 'Call_Details_For_TS_Cohort' },
    ],
  },
  {
    id: 'call_mapping_raw',
    sourceLabel: 'call_mapping_raw',
    rows: [
      { key: 'Shift_Wise_Customer_Status_raw', displayName: 'Shift_Wise_Customer_Status_raw' },
    ],
  },
];

const READY_MSISDN_KEY_LIST = [
  'main_cohort',
  'second_main_sbu',
  'new_reg',
  'internal_cold',
  'external_cold',
  'plus_45',
  'ib_call',
  'info_call',
];

function formatDndIdsToText(
  ids: MsisdnListId[] | undefined,
  customPaths: CustomPathDefinition[] = []
): string {
  if (!ids || ids.length === 0) return '';
  return ids
    .map((id) => {
      const canonical = canonicalizeDndId(id);
      const def = DND_SOURCE_DEFINITIONS.find(
        (d) => d.id.toLowerCase() === canonical.toLowerCase()
      );
      if (def) return def.displayKey;
      const cp = customPaths.find((c) => c.key.toLowerCase() === canonical.toLowerCase());
      if (cp) return cp.key;
      return canonical;
    })
    .join(',');
}


function buildDndTextMap(
  mappings: Partial<LeadDndMappingMap>,
  customPaths: CustomPathDefinition[]
): Record<ReadyLeadListId, string> {
  const out = {} as Record<ReadyLeadListId, string>;
  for (const def of READY_LEAD_DEFINITIONS) {
    out[def.id] = formatDndIdsToText(mappings[def.id], customPaths);
  }
  return out;
}

export function PathConfigDrawer(props: PathConfigDrawerProps) {
  if (!props.isOpen) return null;
  return <PathConfigDrawerInner {...props} />;
}

function PathConfigDrawerInner({
  isOpen,
  initialSection = 'paths',
  paths,
  customPaths,
  dndMappings,
  selectedLeadCounts = {},
  finalLeadColumns = [],
  filters,
  dataVersion = 0,
  stagedMatches = {},
  isSaving,
  onClose,
  onSavePaths,
  onStageManualFile,
  onResetDefaults,
  onChangeDndMapping,
  onResetAllDndMappings,
  onChangeSelectedLeadCount,
  onBulkChangeSelectedLeadCounts,
  onChangeFinalLeadColumns,
  onResetFinalLeadColumns,
  onExportMappings,
  onImportMappings,
  githubStatus = null,
  isGitHubSyncing = false,
  onConnectGitHub,
  onDisconnectGitHub,
  onSaveGitHubSettings,
  onBackupToGitHub,
  onRestoreFromGitHub,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [draftCustomPaths, setDraftCustomPaths] = useState<CustomPathDefinition[]>(customPaths);
  const [draftDndTexts, setDraftDndTexts] = useState<Record<ReadyLeadListId, string>>(() =>
    buildDndTextMap(dndMappings, customPaths)
  );
  const [activeTab, setActiveTab] = useState<
    'paths' | 'dnd' | 'selected_lead' | 'column_management'
  >(initialSection);
  const [newColName, setNewColName] = useState('');
  const [newColSource, setNewColSource] = useState('');
  const [newColDefault, setNewColDefault] = useState('');
  const [colError, setColError] = useState<string | null>(null);
  const [activeRowLeadId, setActiveRowLeadId] = useState<ReadyLeadListId>('retention_lead');
  const [dndPopupLeadId, setDndPopupLeadId] = useState<ReadyLeadListId | null>(null);
  const [popupDraftIds, setPopupDraftIds] = useState<MsisdnListId[]>([]);
  const [showAddPath, setShowAddPath] = useState(false);
  const [showAddDndSource, setShowAddDndSource] = useState(false);
  const [newPathSourceSelection, setNewPathSourceSelection] =
    useState<string>('system_excludes');
  const [newCustomSourceName, setNewCustomSourceName] = useState('');
  const [newPathSegment, setNewPathSegment] = useState<SegmentId>('system_excludes');
  const [newPathFileName, setNewPathFileName] = useState('');
  const [newPathValue, setNewPathValue] = useState('');
  const [newPathPickedFile, setNewPathPickedFile] = useState<File | null>(null);
  const [newPathError, setNewPathError] = useState<string | null>(null);
  const [newDndSourceSegment, setNewDndSourceSegment] =
    useState<SegmentId>('system_excludes');
  const [newDndSourceName, setNewDndSourceName] = useState('');
  const [newDndSourcePath, setNewDndSourcePath] = useState('');
  const [newDndPickedFile, setNewDndPickedFile] = useState<File | null>(null);
  const [newDndSourceError, setNewDndSourceError] = useState<string | null>(null);
  const [justSavedNote, setJustSavedNote] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [showGitHubSettings, setShowGitHubSettings] = useState(false);
  const [ghRepo, setGhRepo] = useState(githubStatus?.repo || 'Abujar287/telesales_lead_engine');
  const [ghBranch, setGhBranch] = useState(githubStatus?.branch || 'main');
  const [ghFilePath, setGhFilePath] = useState(githubStatus?.filePath || 'config.json');
  const [ghAutoSync, setGhAutoSync] = useState(githubStatus?.autoSync ?? true);
  const rowFileInputRef = useRef<HTMLInputElement | null>(null);
  const rowFileTargetKeyRef = useRef<{ key: string; kind: 'builtin' | 'custom' } | null>(null);
  const newPathFileInputRef = useRef<HTMLInputElement | null>(null);
  const newDndFileInputRef = useRef<HTMLInputElement | null>(null);
  const mappingImportInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftPaths(paths);
      setDraftCustomPaths(customPaths);
      setDraftDndTexts(buildDndTextMap(dndMappings, customPaths));
      setActiveTab(initialSection);
      setDndPopupLeadId(null);
      setPopupDraftIds([]);
      setShowAddDndSource(false);
      setJustSavedNote(null);
      setImportError(null);
      setNewPathError(null);
      setNewDndSourceError(null);
    }
    // Sync when drawer opens or source path definitions update externally
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, paths, customPaths, initialSection]);

  useEffect(() => {
    if (githubStatus) {
      setGhRepo(githubStatus.repo);
      setGhBranch(githubStatus.branch);
      setGhFilePath(githubStatus.filePath);
      setGhAutoSync(githubStatus.autoSync);
    }
  }, [githubStatus]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dndPopupLeadId) {
          setDndPopupLeadId(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, dndPopupLeadId, onClose]);

  const totalMappedRules = useMemo(
    () =>
      READY_LEAD_DEFINITIONS.reduce(
        (sum, lead) => sum + (dndMappings[lead.id]?.length ?? 0),
        0
      ),
    [dndMappings]
  );

  const clmLeadRows = useMemo(() => {
    void dataVersion;
    if (filters) {
      return getClmMappingSummaries(dndMappings, filters, draftCustomPaths);
    }
    return CLM_MAPPING_DEFINITIONS.map((def) => ({
      id: def.id,
      listName: def.listName,
      mainLeadMapping: def.mainLeadMapping,
      sourceLabel: def.sourceLabel,
      ruleNote: def.ruleNote,
      rowCount: 0,
      isLoaded: false,
    }));
  }, [dataVersion, filters, dndMappings, draftCustomPaths]);

  const configuredLeadLimitsCount = useMemo(
    () =>
      CLM_MAPPING_DEFINITIONS.filter(
        (def) => Math.max(0, Math.floor(selectedLeadCounts[def.id] ?? 0)) > 0
      ).length,
    [selectedLeadCounts]
  );

  const clmListLimitTotals = useMemo(() => {
    const totals = new Map<ReadyLeadListId, number>();
    for (const r of clmLeadRows) {
      const rawLimit = Math.max(0, Math.floor(selectedLeadCounts[r.id] ?? 0));
      totals.set(r.listName, (totals.get(r.listName) ?? 0) + rawLimit);
    }
    return totals;
  }, [clmLeadRows, selectedLeadCounts]);

  const clmListGrandTotals = useMemo(() => {
    const totals = new Map<ReadyLeadListId, number>();
    for (const r of clmLeadRows) {
      const rawLimit = Math.max(0, Math.floor(selectedLeadCounts[r.id] ?? 0));
      const effectiveSelected = r.isLoaded ? Math.min(rawLimit, r.rowCount) : 0;
      totals.set(r.listName, (totals.get(r.listName) ?? 0) + effectiveSelected);
    }
    return totals;
  }, [clmLeadRows, selectedLeadCounts]);

  const availableSourceCols = useMemo(() => {
    void dataVersion;
    return getAvailableLeadSourceColumns();
  }, [dataVersion]);

  const allSourceColumnOptions = useMemo(() => {
    const set = new Set<string>(availableSourceCols);
    for (const rule of finalLeadColumns) {
      if (
        rule.sourceColumn &&
        rule.sourceColumn !== FINAL_LEAD_META_COLUMNS.LIST_NAME &&
        rule.sourceColumn !== FINAL_LEAD_META_COLUMNS.MAIN_LEAD_MAPPING &&
        rule.sourceColumn !== FINAL_LEAD_META_COLUMNS.SUB_LEAD_MAPPING
      ) {
        set.add(rule.sourceColumn);
      }
    }
    return Array.from(set);
  }, [availableSourceCols, finalLeadColumns]);

  const allBuiltInDndIds = useMemo(
    () => [
      ...DND_SOURCE_DEFINITIONS.map((d) => d.id),
      ...draftCustomPaths
        .filter((cp) => cp.segment === 'system_excludes' || cp.segment === 'acquisition_excludes')
        .map((cp) => cp.key),
    ],
    [draftCustomPaths]
  );

  const getOptionMeta = (id: MsisdnListId) => {
    const canonical = canonicalizeDndId(id);
    const builtIn = DND_SOURCE_DEFINITIONS.find(
      (d) => d.id.toLowerCase() === canonical.toLowerCase()
    );
    if (builtIn) {
      const pathDef = PATH_DEFINITIONS.find((p) => p.key === builtIn.pathKey);
      const badge =
        pathDef?.fileType === 'GOOGLE SHEET - AUTO' ? 'AUTO' : pathDef?.fileType ?? 'XLSX';
      return {
        id: builtIn.id,
        displayKey: builtIn.displayKey,
        label: builtIn.label,
        badge,
      };
    }
    const customPath = draftCustomPaths.find(
      (cp) => cp.key.toLowerCase() === canonical.toLowerCase()
    );
    if (customPath) {
      return {
        id: customPath.key,
        displayKey: customPath.key,
        label: customPath.label || customPath.key,
        badge:
          customPath.fileType === 'GOOGLE SHEET - AUTO' ? 'AUTO' : customPath.fileType,
      };
    }
    return {
      id: canonical,
      displayKey: canonical,
      label: canonical,
      badge: 'LIST',
    };
  };



  const flashSaved = (msg = 'Stored in code & config') => {
    setJustSavedNote(msg);
    window.setTimeout(() => {
      setJustSavedNote((prev) => (prev === msg ? null : prev));
    }, 2400);
  };

  const openDndPopup = (leadId: ReadyLeadListId) => {
    setActiveRowLeadId(leadId);
    setDndPopupLeadId(leadId);
    setPopupDraftIds([...(dndMappings[leadId] ?? [])]);
  };

  const updateLeadMapping = (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => {
    const deduped: MsisdnListId[] = [];
    const seen = new Set<string>();
    for (const raw of nextIds) {
      const canonical = canonicalizeDndId(raw);
      const lower = canonical.toLowerCase();
      if (!lower || seen.has(lower)) continue;
      seen.add(lower);
      deduped.push(canonical);
    }
    const formatted = formatDndIdsToText(deduped, draftCustomPaths);
    setDraftDndTexts((prev) => ({ ...prev, [leadId]: formatted }));
    onChangeDndMapping(leadId, deduped);
    flashSaved('Stored in code & config');
  };

  const handleTogglePopupDraftOption = (optionId: MsisdnListId) => {
    const canonicalTarget = canonicalizeDndId(optionId);
    setPopupDraftIds((prev) => {
      const exists = prev.some(
        (id) => canonicalizeDndId(id).toLowerCase() === canonicalTarget.toLowerCase()
      );
      if (exists) {
        return prev.filter(
          (id) => canonicalizeDndId(id).toLowerCase() !== canonicalTarget.toLowerCase()
        );
      }
      return [...prev, canonicalTarget];
    });
  };

  const handleConfirmPopupSelection = () => {
    if (!dndPopupLeadId) return;
    updateLeadMapping(dndPopupLeadId, popupDraftIds);
    setDndPopupLeadId(null);
  };

  const handleResetAllDefault = () => {
    onResetAllDndMappings();
    setDraftDndTexts(
      buildDndTextMap(INITIAL_DEFAULT_DND_MAPPINGS, draftCustomPaths)
    );
    flashSaved('Default restored & saved to code');
  };

  const handleClearAllLeads = () => {
    const emptyMap = {} as Record<ReadyLeadListId, string>;
    for (const def of READY_LEAD_DEFINITIONS) {
      emptyMap[def.id] = '';
      onChangeDndMapping(def.id, []);
    }
    setDraftDndTexts(emptyMap);
    flashSaved('Cleared & saved to code');
  };

  const existingCustomSourceGroups = useMemo(() => {
    const map = new Map<string, SegmentId>();
    for (const cp of draftCustomPaths) {
      const label = cp.customSourceLabel?.trim();
      if (label && !map.has(label)) {
        map.set(label, cp.segment);
      }
    }
    return Array.from(map.entries()).map(([label, segment]) => ({ label, segment }));
  }, [draftCustomPaths]);

  const handleAddNewPathSubmit = async () => {
    const rawName = newPathFileName.trim() || (newPathPickedFile ? fileStem(newPathPickedFile.name) : '');
    const cleanKey = rawName.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
    const cleanPath = stripWrappingQuotes(newPathValue) || (newPathPickedFile ? newPathPickedFile.name : '');

    let resolvedSegment: SegmentId = newPathSegment;
    let resolvedCustomSourceLabel: string | undefined;

    if (newPathSourceSelection === '__new_source__') {
      const trimmedSource = newCustomSourceName.trim();
      if (!trimmedSource) {
        setNewPathError('Enter a New Source Name (e.g. Partner DND).');
        return;
      }
      resolvedCustomSourceLabel = trimmedSource;
    } else if (newPathSourceSelection.startsWith('custom_group:')) {
      const targetLabel = newPathSourceSelection.slice('custom_group:'.length);
      const foundGroup = existingCustomSourceGroups.find((g) => g.label === targetLabel);
      resolvedCustomSourceLabel = targetLabel;
      resolvedSegment = foundGroup?.segment ?? newPathSegment;
    } else {
      resolvedSegment = newPathSourceSelection as SegmentId;
    }

    if (!cleanKey) {
      setNewPathError('Enter a File Name (e.g. vip_dnd_list) or browse a file.');
      return;
    }
    if (!cleanPath) {
      setNewPathError('Enter a local file path, Google Sheet URL, or select a file.');
      return;
    }
    const existingBuiltIn = PATH_DEFINITIONS.some(
      (d) => d.key.toLowerCase() === cleanKey.toLowerCase()
    );
    const existingCustom = draftCustomPaths.some(
      (cp) => cp.key.toLowerCase() === cleanKey.toLowerCase()
    );
    if (existingBuiltIn || existingCustom) {
      setNewPathError(`Source "${cleanKey}" already exists.`);
      return;
    }

    const newItem: CustomPathDefinition = {
      key: cleanKey,
      segment: resolvedSegment,
      fileType: inferFileTypeFromPath(cleanPath),
      label: rawName,
      path: cleanPath,
      ...(resolvedCustomSourceLabel ? { customSourceLabel: resolvedCustomSourceLabel } : {}),
    };

    const nextCustom = [...draftCustomPaths, newItem];
    setDraftCustomPaths(nextCustom);
    if (newPathPickedFile && onStageManualFile) {
      onStageManualFile(cleanKey, newPathPickedFile);
    }
    setNewPathFileName('');
    setNewPathValue('');
    setNewCustomSourceName('');
    setNewPathPickedFile(null);
    if (resolvedCustomSourceLabel) {
      setNewPathSourceSelection(`custom_group:${resolvedCustomSourceLabel}`);
    }
    setNewPathError(null);
    setShowAddPath(false);
    await onSavePaths(draftPaths, nextCustom, { keepOpen: true });
    flashSaved('Source added & saved to code');
  };

  const handleAddDndSourceSubmit = async (autoSelectForLeadId?: ReadyLeadListId | null) => {
    const rawName = newDndSourceName.trim() || (newDndPickedFile ? fileStem(newDndPickedFile.name) : '');
    const cleanKey = rawName.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
    const cleanPath = stripWrappingQuotes(newDndSourcePath) || (newDndPickedFile ? newDndPickedFile.name : '');

    if (!cleanKey) {
      setNewDndSourceError('Enter a Source name (e.g. vip_dnd_list) or select a file.');
      return;
    }
    if (!cleanPath) {
      setNewDndSourceError('Enter a local file path, Google Sheet URL, or select a file.');
      return;
    }
    const existingBuiltIn = PATH_DEFINITIONS.some(
      (d) => d.key.toLowerCase() === cleanKey.toLowerCase()
    );
    const existingCustom = draftCustomPaths.some(
      (cp) => cp.key.toLowerCase() === cleanKey.toLowerCase()
    );
    if (existingBuiltIn || existingCustom) {
      setNewDndSourceError(`Source "${cleanKey}" already exists.`);
      return;
    }

    const resolvedDndSegment: SegmentId = newDndSourceSegment;

    const newItem: CustomPathDefinition = {
      key: cleanKey,
      segment: resolvedDndSegment,
      fileType: inferFileTypeFromPath(cleanPath),
      label: rawName,
      path: cleanPath,
    };

    const nextCustom = [...draftCustomPaths, newItem];
    setDraftCustomPaths(nextCustom);
    if (newDndPickedFile && onStageManualFile) {
      onStageManualFile(cleanKey, newDndPickedFile);
    }
    setNewDndSourceName('');
    setNewDndSourcePath('');
    setNewDndPickedFile(null);
    setNewDndSourceError(null);
    setShowAddDndSource(false);
    await onSavePaths(draftPaths, nextCustom, { keepOpen: true });

    const targetLead = autoSelectForLeadId ?? activeRowLeadId;
    if (targetLead) {
      const current = dndMappings[targetLead] ?? [];
      if (!current.some((id) => canonicalizeDndId(id).toLowerCase() === cleanKey.toLowerCase())) {
        updateLeadMapping(targetLead, [...current, cleanKey]);
      }
    }
    flashSaved('Source added & saved to code');
  };

  const handleRemoveCustomPath = async (keyToRemove: string) => {
    const nextCustom = draftCustomPaths.filter((cp) => cp.key !== keyToRemove);
    setDraftCustomPaths(nextCustom);
    await onSavePaths(draftPaths, nextCustom, { keepOpen: true });
    flashSaved('Source removed');
  };

  // Clean 2-category split for the DND selection popup
  const leftDndListIds: MsisdnListId[] = Array.from(
    new Set([
      ...DND_SOURCE_DEFINITIONS.map((d) => d.id),
      ...draftCustomPaths
        .filter((cp) => cp.segment === 'system_excludes' || cp.segment === 'acquisition_excludes')
        .map((cp) => cp.key),
    ])
  );

  const rightReadyMsisdnIds: MsisdnListId[] = Array.from(
    new Set([
      ...READY_MSISDN_KEY_LIST,
      ...draftCustomPaths
        .filter((cp) => cp.segment === 'retention_raw' || cp.segment === 'acquisition_raw')
        .map((cp) => cp.key),
    ])
  );

  const popupDraftCanonicalSet = new Set(
    popupDraftIds.map((id) => canonicalizeDndId(id).toLowerCase())
  );

  if (!isOpen) return null;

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

      <div className="relative z-10 flex h-full w-full max-w-[94vw] flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Clean Header + 2-Tab Bar */}
        <div className="border-b border-slate-200 px-6 pt-4 pb-3 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="path-drawer-title" className="text-base font-bold text-slate-900">
                Path Settings, DND Mapping & Selected Lead
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Configure source paths, per-lead DND exclusions, and lead_limit caps. Export or import all mappings as .xlsx anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Path Settings"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <input
            ref={mappingImportInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file || !onImportMappings) return;
              e.target.value = '';
              setImportError(null);
              try {
                const res = await onImportMappings(file);
                if (res) {
                  if (res.paths) setDraftPaths(res.paths);
                  if (res.customPaths) setDraftCustomPaths(res.customPaths);
                  if (res.dndMappings) {
                    setDraftDndTexts(
                      buildDndTextMap(
                        res.dndMappings,
                        res.customPaths ?? draftCustomPaths
                      )
                    );
                  }
                  flashSaved(res.summaryText || 'Imported mappings from XLSX');
                }
              } catch (err) {
                setImportError(err instanceof Error ? err.message : 'Failed to import XLSX mapping file');
              }
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Settings Sections"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'paths'}
                onClick={() => setActiveTab('paths')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'paths'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>Source Paths</span>
                <span className="rounded bg-slate-100 px-1.5 py-0 font-mono text-[10px] text-slate-600 tabular-nums">
                  {PATH_DEFINITIONS.length + draftCustomPaths.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'dnd'}
                onClick={() => setActiveTab('dnd')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'dnd'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>DND Mapping</span>
                <span
                  className={`rounded px-1.5 py-0 font-mono text-[10px] tabular-nums ${
                    totalMappedRules > 0
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {totalMappedRules}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'selected_lead'}
                onClick={() => setActiveTab('selected_lead')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'selected_lead'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>Selected Lead</span>
                <span
                  className={`rounded px-1.5 py-0 font-mono text-[10px] tabular-nums ${
                    configuredLeadLimitsCount > 0
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {configuredLeadLimitsCount}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'column_management'}
                onClick={() => setActiveTab('column_management')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'column_management'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Columns3 className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span className="font-mono text-[11px]">limited_lead_column_management</span>
                <span
                  className={`rounded px-1.5 py-0 font-mono text-[10px] tabular-nums ${
                    finalLeadColumns.length > 0
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {finalLeadColumns.length > 0 ? finalLeadColumns.length : 'Auto'}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {justSavedNote && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>{justSavedNote}</span>
                </span>
              )}

              {onExportMappings && (
                <button
                  type="button"
                  onClick={() => {
                    onExportMappings(draftPaths, draftCustomPaths);
                    flashSaved('Exported mappings to XLSX');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Download className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Export XLSX</span>
                </button>
              )}

              {onImportMappings && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => mappingImportInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  <span>Import XLSX</span>
                </button>
              )}

              {onBackupToGitHub && (
                <button
                  type="button"
                  disabled={isSaving || isGitHubSyncing}
                  onClick={async () => {
                    setImportError(null);
                    try {
                      const res = await onBackupToGitHub(draftPaths, draftCustomPaths);
                      if (res) {
                        flashSaved(`Backed up JSON to GitHub`);
                      }
                    } catch (err) {
                      setImportError(err instanceof Error ? err.message : 'GitHub backup failed');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                >
                  {isGitHubSyncing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <CloudUpload className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  )}
                  <span>Backup GitHub</span>
                </button>
              )}

              {onRestoreFromGitHub && (
                <button
                  type="button"
                  disabled={isSaving || isGitHubSyncing}
                  onClick={async () => {
                    setImportError(null);
                    try {
                      const res = await onRestoreFromGitHub();
                      if (res) {
                        if (res.paths) setDraftPaths(res.paths);
                        if (res.customPaths) setDraftCustomPaths(res.customPaths);
                        if (res.dndMappings) {
                          setDraftDndTexts(
                            buildDndTextMap(
                              res.dndMappings,
                              res.customPaths ?? draftCustomPaths
                            )
                          );
                        }
                        flashSaved(res.summaryText || 'Restored mappings from GitHub');
                      }
                    } catch (err) {
                      setImportError(err instanceof Error ? err.message : 'GitHub restore failed');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                >
                  <CloudDownload className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  <span>Restore GitHub</span>
                </button>
              )}
            </div>
          </div>

          {githubStatus && (
            <div className="rounded-md border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                  <GitBranch className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span className="font-mono font-semibold text-slate-800">
                    {githubStatus.repo}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono text-slate-700">{githubStatus.branch}</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono text-slate-700">{githubStatus.filePath}</span>
                  <span
                    className={`rounded border px-1.5 py-0 font-mono text-[10px] font-semibold ${
                      githubStatus.connected
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-amber-200 bg-amber-50 text-amber-700'
                    }`}
                  >
                    {githubStatus.connected
                      ? githubStatus.authMode === 'oauth' && githubStatus.userLogin
                        ? `Connected (@${githubStatus.userLogin})`
                        : 'Server Token Ready'
                      : 'Read-only (Set GITHUB_TOKEN or OAuth)'}
                  </span>
                  {githubStatus.autoSync && githubStatus.connected && (
                    <span className="text-[10px] font-medium text-emerald-700">
                      Auto-save ON
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {githubStatus.oauthConfigured && !githubStatus.connected && onConnectGitHub && (
                    <button
                      type="button"
                      onClick={() => void onConnectGitHub()}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Connect GitHub
                    </button>
                  )}
                  {githubStatus.authMode === 'oauth' && onDisconnectGitHub && (
                    <button
                      type="button"
                      onClick={() => void onDisconnectGitHub()}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      Disconnect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowGitHubSettings((v) => !v)}
                    className="font-medium text-blue-600 hover:underline"
                  >
                    {showGitHubSettings ? 'Hide Repo Settings' : 'Repo Settings'}
                  </button>
                </div>
              </div>

              {showGitHubSettings && onSaveGitHubSettings && (
                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-4 gap-2 border-t border-slate-200 pt-2.5">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                      Repository (owner/repo)
                    </label>
                    <input
                      type="text"
                      value={ghRepo}
                      onChange={(e) => setGhRepo(e.target.value)}
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                      Branch
                    </label>
                    <input
                      type="text"
                      value={ghBranch}
                      onChange={(e) => setGhBranch(e.target.value)}
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                      JSON File Path
                    </label>
                    <input
                      type="text"
                      value={ghFilePath}
                      onChange={(e) => setGhFilePath(e.target.value)}
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 py-1 text-[11px] text-slate-700">
                      <input
                        type="checkbox"
                        checked={ghAutoSync}
                        onChange={(e) => setGhAutoSync(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                      />
                      <span>Auto-save</span>
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        setImportError(null);
                        try {
                          await onSaveGitHubSettings({
                            repo: ghRepo.trim(),
                            branch: ghBranch.trim(),
                            filePath: ghFilePath.trim(),
                            autoSync: ghAutoSync,
                          });
                          setShowGitHubSettings(false);
                          flashSaved('GitHub repo settings saved');
                        } catch (err) {
                          setImportError(
                            err instanceof Error ? err.message : 'Failed to save GitHub settings'
                          );
                        }
                      }}
                      className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {importError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-700"
            >
              <span>{importError}</span>
              <button
                type="button"
                onClick={() => setImportError(null)}
                className="text-red-500 hover:text-red-800"
                aria-label="Dismiss import error"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 bg-slate-50/40">
          {activeTab === 'paths' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-600">
                  Edit any path directly or add a new source path to a group.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddPath((v) => !v);
                    setNewPathError(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  <span>Add Source</span>
                </button>
              </div>

              {showAddPath && (
                <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5">
                  <input
                    ref={newPathFileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        setNewPathPickedFile(file);
                        const stem = fileStem(file.name);
                        if (!newPathFileName.trim()) {
                          setNewPathFileName(stem);
                        }
                        if (!newPathValue.trim()) {
                          setNewPathValue(file.name);
                        }
                        setNewPathError(null);
                        e.target.value = '';
                      }
                    }}
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">Add New Source Path</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddPath(false);
                        setNewPathError(null);
                        setNewPathPickedFile(null);
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-800"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        Source
                      </label>
                      <select
                        value={newPathSourceSelection}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewPathSourceSelection(val);
                          if (val === '__new_source__') {
                            setNewPathSegment((prev) =>
                              prev === 'retention_raw' ? 'retention_raw' : 'system_excludes'
                            );
                          } else if (!val.startsWith('custom_group:')) {
                            setNewPathSegment(val as SegmentId);
                          }
                        }}
                        aria-label="New path source"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      >
                        {SOURCE_PATH_GROUPS.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.sourceLabel}
                          </option>
                        ))}
                        {existingCustomSourceGroups.map((cg) => (
                          <option key={cg.label} value={`custom_group:${cg.label}`}>
                            {cg.label}
                          </option>
                        ))}
                        <option value="__new_source__">+ Add New Source...</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        File Name
                      </label>
                      <input
                        type="text"
                        value={newPathFileName}
                        onChange={(e) => {
                          setNewPathFileName(e.target.value);
                        }}
                        placeholder="e.g. vip_dnd_list"
                        aria-label="New path file name"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        Path (Local File or Google Sheet URL)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={newPathValue}
                          onChange={(e) => setNewPathValue(e.target.value)}
                          placeholder="H:/My Drive/.../file.xlsx"
                          aria-label="New path value"
                          className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => newPathFileInputRef.current?.click()}
                          title="Select file from computer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FolderOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                          <span>Browse</span>
                        </button>
                      </div>
                      {newPathPickedFile && (
                        <p className="mt-1 font-mono text-[10px] font-medium text-emerald-700">
                          Selected: {newPathPickedFile.name}
                        </p>
                      )}
                    </div>
                  </div>

                  {newPathSourceSelection === '__new_source__' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-md border border-blue-100 bg-blue-50/40 p-2.5">
                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-1">
                          New Source Name
                        </label>
                        <input
                          type="text"
                          value={newCustomSourceName}
                          onChange={(e) => setNewCustomSourceName(e.target.value)}
                          placeholder="e.g. Campaign Exclude File"
                          aria-label="New custom source name"
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-1">
                          Source Role
                        </label>
                        <select
                          value={
                            newPathSegment === 'retention_raw' ||
                            newPathSegment === 'acquisition_raw'
                              ? 'retention_raw'
                              : 'system_excludes'
                          }
                          onChange={(e) => setNewPathSegment(e.target.value as SegmentId)}
                          aria-label="Source Role"
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="system_excludes">DND List</option>
                          <option value="retention_raw">Ready MSISDN List</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {newPathError && (
                    <p className="text-[11px] font-medium text-red-600">{newPathError}</p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleAddNewPathSubmit}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              )}

              <input
                ref={rowFileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  const target = rowFileTargetKeyRef.current;
                  if (file && target) {
                    if (target.kind === 'builtin') {
                      setDraftPaths((prev) => ({
                        ...prev,
                        [target.key as PathKey]: prev[target.key as PathKey]?.trim()
                          ? prev[target.key as PathKey]
                          : file.name,
                      }));
                    } else {
                      setDraftCustomPaths((prev) =>
                        prev.map((cp) =>
                          cp.key === target.key
                            ? {
                                ...cp,
                                path: cp.path.trim() ? cp.path : file.name,
                                fileType: inferFileTypeFromPath(cp.path.trim() || file.name),
                              }
                            : cp
                        )
                      );
                    }
                    onStageManualFile?.(target.key, file);
                    flashSaved(`Selected ${file.name}`);
                    e.target.value = '';
                  }
                }}
              />

              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                        <th className="border-r border-slate-200 py-2.5 px-4 font-semibold whitespace-nowrap w-56">
                          Source
                        </th>
                        <th className="border-r border-slate-200 py-2.5 px-4 font-semibold whitespace-nowrap w-56">
                          File Name
                        </th>
                        <th className="py-2.5 px-4 font-semibold">Path</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SOURCE_PATH_GROUPS.map((group) => {
                        const customGroupRows = draftCustomPaths.filter(
                          (cp) => cp.segment === group.id && !cp.customSourceLabel?.trim()
                        );
                        const mergedRows: Array<
                          | { kind: 'builtin'; key: PathKey; displayName: string }
                          | { kind: 'custom'; key: string; displayName: string; path: string }
                        > = [
                          ...group.rows.map((r) => ({
                            kind: 'builtin' as const,
                            key: r.key,
                            displayName: r.displayName,
                          })),
                          ...customGroupRows.map((cp) => ({
                            kind: 'custom' as const,
                            key: cp.key,
                            displayName: cp.key,
                            path: cp.path,
                          })),
                        ];

                        return mergedRows.map((row, rowIdx) => {
                          const val =
                            row.kind === 'builtin' ? draftPaths[row.key] ?? '' : row.path;
                          const isUrl = /^https?:\/\//i.test(val.trim());
                          const isGroupEnd = rowIdx === mergedRows.length - 1;

                          return (
                            <tr
                              key={row.key}
                              className={`border-b ${
                                isGroupEnd ? 'border-slate-300' : 'border-slate-100'
                              } hover:bg-slate-50/60`}
                            >
                              {rowIdx === 0 && (
                                <td
                                  rowSpan={mergedRows.length}
                                  className="border-r border-b border-slate-300 bg-slate-50/50 px-4 py-2.5 align-middle text-xs font-semibold text-slate-800"
                                >
                                  {group.sourceLabel}
                                </td>
                              )}

                              <td className="border-r border-slate-200 px-4 py-1.5 align-middle whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <code className="font-mono text-xs font-medium text-slate-900">
                                    {row.displayName}
                                  </code>
                                  {row.kind === 'custom' && (
                                    <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 font-mono text-[9px] font-semibold text-blue-700">
                                      NEW
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="px-2 py-1 align-middle">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    value={val}
                                    onChange={(e) => {
                                      const nextVal = e.target.value;
                                      if (row.kind === 'builtin') {
                                        const builtInKey = row.key;
                                        setDraftPaths((prev) => ({
                                          ...prev,
                                          [builtInKey]: nextVal,
                                        }));
                                      } else {
                                        setDraftCustomPaths((prev) =>
                                          prev.map((cp) =>
                                            cp.key === row.key
                                              ? {
                                                  ...cp,
                                                  path: nextVal,
                                                  fileType: inferFileTypeFromPath(nextVal),
                                                }
                                              : cp
                                          )
                                        );
                                      }
                                    }}
                                    aria-label={`${row.displayName} path`}
                                    className={`w-full rounded border border-transparent bg-transparent px-2 py-1 font-mono text-xs focus:border-blue-500 focus:bg-white focus:outline-none ${
                                      isUrl
                                        ? 'text-blue-600 underline decoration-blue-300'
                                        : 'text-slate-800'
                                    }`}
                                  />
                                  {!isUrl && (
                                    <>
                                      {stagedMatches[row.key]?.file && (
                                        <span
                                          title={`Selected: ${stagedMatches[row.key]?.file?.name}`}
                                          className="shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-700"
                                        >
                                          Selected
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          rowFileTargetKeyRef.current = {
                                            key: row.key,
                                            kind: row.kind,
                                          };
                                          rowFileInputRef.current?.click();
                                        }}
                                        title={`Select file for ${row.displayName}`}
                                        aria-label={`Select file for ${row.displayName}`}
                                        className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                      >
                                        Browse
                                      </button>
                                    </>
                                  )}
                                  {row.kind === 'custom' && (
                                    <>
                                      <select
                                        value={
                                          group.id === 'retention_raw' ||
                                          group.id === 'acquisition_raw'
                                            ? 'retention_raw'
                                            : 'system_excludes'
                                        }
                                        onChange={(e) => {
                                          const nextSeg = e.target.value as SegmentId;
                                          setDraftCustomPaths((prev) =>
                                            prev.map((cp) =>
                                              cp.key === row.key ? { ...cp, segment: nextSeg } : cp
                                            )
                                          );
                                        }}
                                        aria-label={`Role for ${row.displayName}`}
                                        className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 focus:border-blue-500 focus:outline-none"
                                      >
                                        <option value="system_excludes">DND List</option>
                                        <option value="retention_raw">Ready MSISDN List</option>
                                      </select>
                                      <button
                                        type="button"
                                        onClick={() => void handleRemoveCustomPath(row.key)}
                                        title={`Delete ${row.displayName}`}
                                        aria-label={`Delete ${row.displayName}`}
                                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        });
                      })}

                      {existingCustomSourceGroups.map((cg) => {
                        const groupRows = draftCustomPaths.filter(
                          (cp) => cp.customSourceLabel?.trim() === cg.label
                        );
                        return groupRows.map((row, rowIdx) => {
                          const isUrl = /^https?:\/\//i.test(row.path.trim());
                          const isGroupEnd = rowIdx === groupRows.length - 1;
                          return (
                            <tr
                              key={row.key}
                              className={`border-b ${
                                isGroupEnd ? 'border-slate-300' : 'border-slate-100'
                              } hover:bg-slate-50/60`}
                            >
                              {rowIdx === 0 && (
                                <td
                                  rowSpan={groupRows.length}
                                  className="border-r border-b border-slate-300 bg-slate-50/50 px-4 py-2.5 align-middle text-xs font-semibold text-slate-800"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <span>{cg.label}</span>
                                    <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 font-mono text-[9px] font-semibold text-blue-700">
                                      NEW
                                    </span>
                                  </div>
                                </td>
                              )}

                              <td className="border-r border-slate-200 px-4 py-1.5 align-middle whitespace-nowrap">
                                <code className="font-mono text-xs font-medium text-slate-900">
                                  {row.key}
                                </code>
                              </td>

                              <td className="px-2 py-1 align-middle">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    value={row.path}
                                    onChange={(e) => {
                                      const nextVal = e.target.value;
                                      setDraftCustomPaths((prev) =>
                                        prev.map((cp) =>
                                          cp.key === row.key
                                            ? {
                                                ...cp,
                                                path: nextVal,
                                                fileType: inferFileTypeFromPath(nextVal),
                                              }
                                            : cp
                                        )
                                      );
                                    }}
                                    aria-label={`${row.key} path`}
                                    className={`w-full rounded border border-transparent bg-transparent px-2 py-1 font-mono text-xs focus:border-blue-500 focus:bg-white focus:outline-none ${
                                      isUrl
                                        ? 'text-blue-600 underline decoration-blue-300'
                                        : 'text-slate-800'
                                    }`}
                                  />
                                  {!isUrl && (
                                    <>
                                      {stagedMatches[row.key]?.file && (
                                        <span
                                          title={`Selected: ${stagedMatches[row.key]?.file?.name}`}
                                          className="shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-700"
                                        >
                                          Selected
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          rowFileTargetKeyRef.current = {
                                            key: row.key,
                                            kind: 'custom',
                                          };
                                          rowFileInputRef.current?.click();
                                        }}
                                        title={`Select file for ${row.key}`}
                                        aria-label={`Select file for ${row.key}`}
                                        className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                      >
                                        Browse
                                      </button>
                                    </>
                                  )}
                                  <select
                                    value={
                                      row.segment === 'retention_raw' ||
                                      row.segment === 'acquisition_raw'
                                        ? 'retention_raw'
                                        : 'system_excludes'
                                    }
                                    onChange={(e) => {
                                      const nextSeg = e.target.value as SegmentId;
                                      setDraftCustomPaths((prev) =>
                                        prev.map((cp) =>
                                          cp.key === row.key ? { ...cp, segment: nextSeg } : cp
                                        )
                                      );
                                    }}
                                    aria-label={`Role for ${row.key}`}
                                    className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 focus:border-blue-500 focus:outline-none"
                                  >
                                    <option value="system_excludes">DND List</option>
                                    <option value="retention_raw">Ready MSISDN List</option>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => void handleRemoveCustomPath(row.key)}
                                    title={`Delete ${row.key}`}
                                    aria-label={`Delete ${row.key}`}
                                    className="shrink-0 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        });
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : activeTab === 'dnd' ? (
            <div className="space-y-3.5">
              {/* Top Minimal Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600">
                  Click any row to highlight it, then click the{' '}
                  <strong className="font-semibold text-slate-800">DND</strong> column to open the All-DND selector popup.
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddDndSource((v) => !v);
                      setNewDndSourceError(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Add Source</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAllDefault}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3 w-3 text-slate-500" aria-hidden="true" />
                    <span>Reset All Default</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAllLeads}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {/* Inline Add Source Form inside DND Mapping */}
              {showAddDndSource && (
                <div className="rounded-lg border border-blue-200 bg-white p-3.5 space-y-2.5 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">
                      Add New DND / Lead Source (Saved to code & All-DND popup)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddDndSource(false);
                        setNewDndSourceError(null);
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-800"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        Source Role
                      </label>
                      <select
                        value={
                          newDndSourceSegment === 'retention_raw' ||
                          newDndSourceSegment === 'acquisition_raw'
                            ? 'retention_raw'
                            : 'system_excludes'
                        }
                        onChange={(e) => setNewDndSourceSegment(e.target.value as SegmentId)}
                        aria-label="New DND source role"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      >
                        <option value="system_excludes">DND List</option>
                        <option value="retention_raw">Ready MSISDN List</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        Source Name (Key)
                      </label>
                      <input
                        type="text"
                        value={newDndSourceName}
                        onChange={(e) => {
                          setNewDndSourceName(e.target.value);
                        }}
                        placeholder="e.g. vip_dnd_list"
                        aria-label="New DND source name"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        File Path or Google Sheet URL
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={newDndFileInputRef}
                          type="file"
                          accept=".xlsx,.xls,.csv,.txt"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              setNewDndPickedFile(file);
                              const stem = fileStem(file.name);
                              if (!newDndSourceName.trim()) {
                                setNewDndSourceName(stem);
                              }
                              if (!newDndSourcePath.trim()) {
                                setNewDndSourcePath(file.name);
                              }
                              setNewDndSourceError(null);
                              e.target.value = '';
                            }
                          }}
                        />
                        <input
                          type="text"
                          value={newDndSourcePath}
                          onChange={(e) => setNewDndSourcePath(e.target.value)}
                          placeholder="H:/My Drive/.../vip_dnd.xlsx"
                          aria-label="New DND source path"
                          className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => newDndFileInputRef.current?.click()}
                          title="Select file from computer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FolderOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                          <span>Browse</span>
                        </button>
                      </div>
                      {newDndPickedFile && (
                        <p className="mt-1 font-mono text-[10px] font-medium text-emerald-700">
                          Selected: {newDndPickedFile.name}
                        </p>
                      )}
                    </div>
                  </div>

                  {newDndSourceError && (
                    <p className="text-[11px] font-medium text-red-600">{newDndSourceError}</p>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Will also auto-add to highlighted row{' '}
                      <code className="font-mono font-semibold text-slate-800">
                        {activeRowLeadId}
                      </code>
                    </span>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleAddDndSourceSubmit(activeRowLeadId)}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>Add & Save Source</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Clean 2-Column Spreadsheet-Style DND Mapping Table */}
              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap w-56">
                          Lead Segment
                        </th>
                        <th className="py-2.5 px-4 font-bold">DND</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {READY_LEAD_DEFINITIONS.map((leadDef) => {
                        const isRowHighlighted =
                          dndPopupLeadId === leadDef.id ||
                          activeRowLeadId === leadDef.id;
                        const mappedIds = dndMappings[leadDef.id] ?? [];
                        const displayText =
                          formatDndIdsToText(mappedIds, draftCustomPaths) ||
                          draftDndTexts[leadDef.id] ||
                          '';

                        return (
                          <tr
                            key={leadDef.id}
                            onClick={() => setActiveRowLeadId(leadDef.id)}
                            className={`transition-colors ${
                              isRowHighlighted
                                ? 'bg-blue-50/90 shadow-[inset_3px_0_0_0_#2563eb]'
                                : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <td
                              className={`border-r border-slate-200 px-4 py-2.5 align-middle whitespace-nowrap ${
                                isRowHighlighted ? 'bg-blue-100/50' : 'bg-slate-50/40'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <code
                                  className={`font-mono text-xs ${
                                    isRowHighlighted
                                      ? 'font-bold text-blue-950'
                                      : 'font-medium text-slate-900'
                                  }`}
                                >
                                  {leadDef.id}
                                </code>
                                {isRowHighlighted && (
                                  <span className="h-1.5 w-1.5 rounded-full bg-blue-600 shrink-0" />
                                )}
                              </div>
                            </td>

                            <td
                              onClick={(e) => {
                                e.stopPropagation();
                                openDndPopup(leadDef.id);
                              }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  openDndPopup(leadDef.id);
                                }
                              }}
                              aria-label={`Select DND lists for ${leadDef.id}`}
                              className="cursor-pointer px-3 py-2 align-middle group"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0 flex-1 font-mono text-xs leading-relaxed break-all">
                                  {displayText ? (
                                    <span className="text-slate-900">{displayText}</span>
                                  ) : (
                                    <span className="text-slate-400">
                                      None (click to select DND)
                                    </span>
                                  )}
                                </div>
                                <span
                                  className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                    isRowHighlighted
                                      ? 'border-blue-300 bg-white text-blue-700'
                                      : 'border-slate-200 bg-slate-50 text-slate-600 group-hover:border-blue-300 group-hover:bg-blue-50 group-hover:text-blue-700'
                                  }`}
                                >
                                  Select
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : activeTab === 'selected_lead' ? (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600">
                  Set <code className="font-mono font-semibold text-slate-800">lead_limit</code> per{' '}
                  <code className="font-mono font-semibold text-slate-800">sub_lead_mapping</code>. If available rows are fewer than your limit,{' '}
                  <code className="font-mono font-semibold text-slate-800">selected_lead</code> takes all available rows while preserving your configured limit.
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next: SelectedLeadCountMap = {};
                      for (const r of clmLeadRows) {
                        if (r.rowCount > 0) next[r.id] = r.rowCount;
                      }
                      onBulkChangeSelectedLeadCounts?.(next);
                      flashSaved('Stored in code & config');
                    }}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Match Loaded Counts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onBulkChangeSelectedLeadCounts?.({});
                      flashSaved('Cleared & saved to code');
                    }}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap">
                          List Name
                        </th>
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap">
                          sub_lead_mapping
                        </th>
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-32">
                          after_exclude
                        </th>
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap w-40">
                          lead_limit
                        </th>
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-32">
                          lead_limit_total
                        </th>
                        <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-32">
                          selected_lead
                        </th>
                        <th className="py-2.5 px-4 font-bold text-right whitespace-nowrap w-32">
                          Grand Total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {clmLeadRows.map((row, idx) => {
                        const prev = idx > 0 ? clmLeadRows[idx - 1] : null;
                        const next = idx < clmLeadRows.length - 1 ? clmLeadRows[idx + 1] : null;
                        const isListStart = !prev || prev.listName !== row.listName;
                        const isListEnd = !next || next.listName !== row.listName;
                        let listSpan = 0;
                        if (isListStart) {
                          let j = idx;
                          while (j < clmLeadRows.length && clmLeadRows[j].listName === row.listName) {
                            listSpan++;
                            j++;
                          }
                        }
                        const rawLimit = Math.max(0, Math.floor(selectedLeadCounts[row.id] ?? 0));
                        const effectiveSelected = row.isLoaded
                          ? Math.min(rawLimit, row.rowCount)
                          : 0;
                        const listLimitTotal = clmListLimitTotals.get(row.listName) ?? 0;
                        const listGrandTotal = clmListGrandTotals.get(row.listName) ?? 0;

                        return (
                          <tr
                            key={row.id}
                            className={`${
                              isListEnd ? 'border-b border-slate-300' : 'border-b border-slate-100'
                            } hover:bg-slate-50/70`}
                          >
                            {isListStart && (
                              <td
                                rowSpan={listSpan}
                                className="border-r border-b border-slate-300 bg-slate-50/40 py-2 px-4 align-middle whitespace-nowrap"
                              >
                                <code className="font-mono text-xs font-semibold text-slate-900">
                                  {row.listName}
                                </code>
                              </td>
                            )}
                            <td className="border-r border-slate-200 px-4 py-2 align-middle whitespace-nowrap">
                              <code className="font-mono text-xs font-medium text-blue-700">
                                {row.id}
                              </code>
                            </td>
                            <td className="border-r border-slate-200 px-4 py-2 align-middle text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {row.rowCount.toLocaleString()}
                            </td>
                            <td className="border-r border-slate-200 px-3 py-1.5 align-middle whitespace-nowrap">
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={rawLimit === 0 ? '' : rawLimit}
                                placeholder="0"
                                aria-label={`Lead limit for ${row.id}`}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const clean =
                                    raw === ''
                                      ? 0
                                      : Number.isFinite(Number(raw))
                                      ? Math.max(0, Math.floor(Number(raw)))
                                      : 0;
                                  onChangeSelectedLeadCount?.(row.id, clean);
                                  flashSaved('Stored in code & config');
                                }}
                                className="w-28 rounded border border-slate-200 bg-white px-2.5 py-1 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                              />
                            </td>
                            {isListStart && (
                              <td
                                rowSpan={listSpan}
                                className="border-r border-b border-slate-300 bg-blue-50/35 px-4 py-2 align-middle text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap"
                              >
                                <span
                                  className={
                                    listLimitTotal > 0 ? 'text-blue-700' : 'text-slate-400'
                                  }
                                >
                                  {listLimitTotal.toLocaleString()}
                                </span>
                              </td>
                            )}
                            <td className="border-r border-slate-200 px-4 py-2 align-middle text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                              <span
                                className={
                                  effectiveSelected > 0 ? 'text-emerald-700' : 'text-slate-400'
                                }
                              >
                                {effectiveSelected.toLocaleString()}
                              </span>
                            </td>
                            {isListStart && (
                              <td
                                rowSpan={listSpan}
                                className="border-b border-slate-300 bg-slate-50/40 px-4 py-2 align-middle text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap"
                              >
                                <span
                                  className={
                                    listGrandTotal > 0 ? 'text-blue-700' : 'text-slate-400'
                                  }
                                >
                                  {listGrandTotal.toLocaleString()}
                                </span>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-4 py-3">
                <div className="text-xs text-slate-600">
                  Configure which columns appear in <strong className="text-slate-900">Final Lead</strong> exports and previews. Leave empty to keep all source columns automatically, load source columns to select/rename/reorder, or add custom columns using static text or{' '}
                  <code className="font-mono text-[11px] font-semibold text-indigo-700">{'{list_name}'}</code>,{' '}
                  <code className="font-mono text-[11px] font-semibold text-indigo-700">{'{main_lead_mapping}'}</code>,{' '}
                  <code className="font-mono text-[11px] font-semibold text-indigo-700">{'{sub_lead_mapping}'}</code>.
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (availableSourceCols.length === 0) {
                        setColError('Process lead files first so source columns can be detected.');
                        return;
                      }
                      setColError(null);
                      const existingSources = new Set(
                        finalLeadColumns.map((c) => c.sourceColumn.trim().toLowerCase()).filter(Boolean)
                      );
                      const newFromSource: FinalLeadColumnRule[] = [];
                      for (let i = 0; i < availableSourceCols.length; i++) {
                        const col = availableSourceCols[i];
                        if (existingSources.has(col.toLowerCase())) continue;
                        newFromSource.push({
                          id: `src_${Date.now()}_${i}`,
                          outputName: col,
                          sourceColumn: col,
                          defaultValue: '',
                          enabled: true,
                          isCustom: false,
                        });
                      }
                      const existingCustom = finalLeadColumns.filter((c) => c.isCustom);
                      const existingNonCustom = finalLeadColumns.filter((c) => !c.isCustom);
                      onChangeFinalLeadColumns?.([...existingNonCustom, ...newFromSource, ...existingCustom]);
                      flashSaved('Loaded source columns & saved');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Load Source Columns ({availableSourceCols.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setColError(null);
                      const metaPresets: Array<{
                        outputName: string;
                        sourceColumn: string;
                      }> = [
                        { outputName: 'list_name', sourceColumn: FINAL_LEAD_META_COLUMNS.LIST_NAME },
                        {
                          outputName: 'main_lead_mapping',
                          sourceColumn: FINAL_LEAD_META_COLUMNS.MAIN_LEAD_MAPPING,
                        },
                        {
                          outputName: 'sub_lead_mapping',
                          sourceColumn: FINAL_LEAD_META_COLUMNS.SUB_LEAD_MAPPING,
                        },
                      ];
                      const existingSrc = new Set(finalLeadColumns.map((c) => c.sourceColumn));
                      const toAdd: FinalLeadColumnRule[] = metaPresets
                        .filter((m) => !existingSrc.has(m.sourceColumn))
                        .map((m, idx) => ({
                          id: `meta_${Date.now()}_${idx}`,
                          outputName: m.outputName,
                          sourceColumn: m.sourceColumn,
                          defaultValue: '',
                          enabled: true,
                          isCustom: true,
                        }));
                      if (toAdd.length > 0) {
                        onChangeFinalLeadColumns?.([...finalLeadColumns, ...toAdd]);
                        flashSaved('Added mapping meta columns');
                      }
                    }}
                    className="rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    + Add Segment Meta Columns
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setColError(null);
                      onResetFinalLeadColumns?.();
                      flashSaved('Reset to Auto All Columns');
                    }}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                  >
                    Reset (Auto All)
                  </button>
                </div>
              </div>

              {/* Add New Column Form */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900">
                    Add New Output / Custom Column
                  </h3>
                  {colError && <span className="text-[11px] font-medium text-rose-600">{colError}</span>}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      New / Output Column Name
                    </label>
                    <input
                      type="text"
                      value={newColName}
                      onChange={(e) => setNewColName(e.target.value)}
                      placeholder="e.g. campaign_name or Phone"
                      className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      Map From Source Column (Optional)
                    </label>
                    <select
                      value={newColSource}
                      onChange={(e) => setNewColSource(e.target.value)}
                      className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">(Custom Static / Template Value Only)</option>
                      <option value={FINAL_LEAD_META_COLUMNS.LIST_NAME}>
                        [Meta] list_name (e.g. retention_lead)
                      </option>
                      <option value={FINAL_LEAD_META_COLUMNS.MAIN_LEAD_MAPPING}>
                        [Meta] main_lead_mapping (e.g. 17_to_21)
                      </option>
                      <option value={FINAL_LEAD_META_COLUMNS.SUB_LEAD_MAPPING}>
                        [Meta] sub_lead_mapping (e.g. appliance_17_to_21)
                      </option>
                      {allSourceColumnOptions.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      Static / Default / Template Value
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newColDefault}
                        onChange={(e) => setNewColDefault(e.target.value)}
                        placeholder="e.g. Outbound or {list_name}"
                        className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmedName = newColName.trim();
                          if (!trimmedName) {
                            setColError('Enter an Output Column Name.');
                            return;
                          }
                          setColError(null);
                          const nextRule: FinalLeadColumnRule = {
                            id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            outputName: trimmedName,
                            sourceColumn: newColSource.trim(),
                            defaultValue: newColDefault,
                            enabled: true,
                            isCustom: !newColSource.trim() || newColSource.startsWith('__meta_'),
                          };
                          onChangeFinalLeadColumns?.([...finalLeadColumns, nextRule]);
                          setNewColName('');
                          setNewColSource('');
                          setNewColDefault('');
                          flashSaved('Column added & saved');
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <span>Quick tokens:</span>
                  {(['{list_name}', '{main_lead_mapping}', '{sub_lead_mapping}'] as const).map(
                    (tok) => (
                      <button
                        key={tok}
                        type="button"
                        onClick={() => setNewColDefault((prev) => (prev ? `${prev} ${tok}` : tok))}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-300 hover:bg-blue-50"
                      >
                        {tok}
                      </button>
                    )
                  )}
                </div>
              </section>

              {/* Column Rules Table */}
              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                        <th className="border-r border-slate-200 py-2 px-3 font-bold text-center w-14">
                          Show
                        </th>
                        <th className="border-r border-slate-200 py-2 px-3 font-bold w-12 text-center">
                          #
                        </th>
                        <th className="border-r border-slate-200 py-2 px-3 font-bold whitespace-nowrap">
                          Output Column Name
                        </th>
                        <th className="border-r border-slate-200 py-2 px-3 font-bold whitespace-nowrap">
                          Source Column Mapping
                        </th>
                        <th className="border-r border-slate-200 py-2 px-3 font-bold whitespace-nowrap">
                          Static / Fallback Value
                        </th>
                        <th className="border-r border-slate-200 py-2 px-3 font-bold text-center w-20">
                          Kind
                        </th>
                        <th className="py-2 px-3 font-bold text-right w-28">Order / Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {finalLeadColumns.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-8 text-center text-xs text-slate-500"
                          >
                            Auto Mode Active: All original columns from each loaded lead dataset will be included. Click{' '}
                            <strong className="text-slate-800">Load Source Columns</strong> to pick/rename/reorder specific columns, or add a new column above.
                          </td>
                        </tr>
                      ) : (
                        finalLeadColumns.map((rule, idx) => (
                          <tr
                            key={rule.id}
                            className={`border-b border-slate-100 ${
                              rule.enabled ? 'bg-white' : 'bg-slate-50/70 opacity-70'
                            }`}
                          >
                            <td className="border-r border-slate-200 px-3 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                aria-label={`Toggle ${rule.outputName}`}
                                onChange={(e) => {
                                  const next = finalLeadColumns.map((c) =>
                                    c.id === rule.id ? { ...c, enabled: e.target.checked } : c
                                  );
                                  onChangeFinalLeadColumns?.(next);
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-3 py-1.5 text-center font-mono text-[11px] text-slate-500 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="border-r border-slate-200 px-2.5 py-1.5">
                              <input
                                type="text"
                                value={rule.outputName}
                                onChange={(e) => {
                                  const next = finalLeadColumns.map((c) =>
                                    c.id === rule.id ? { ...c, outputName: e.target.value } : c
                                  );
                                  onChangeFinalLeadColumns?.(next);
                                }}
                                className="w-full min-w-[150px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-2.5 py-1.5">
                              <select
                                value={rule.sourceColumn}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const next = finalLeadColumns.map((c) =>
                                    c.id === rule.id
                                      ? {
                                          ...c,
                                          sourceColumn: val,
                                          isCustom: !val || val.startsWith('__meta_'),
                                        }
                                      : c
                                  );
                                  onChangeFinalLeadColumns?.(next);
                                }}
                                className="w-full min-w-[170px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                              >
                                <option value="">(Custom Static / Template)</option>
                                <option value={FINAL_LEAD_META_COLUMNS.LIST_NAME}>
                                  [Meta] list_name
                                </option>
                                <option value={FINAL_LEAD_META_COLUMNS.MAIN_LEAD_MAPPING}>
                                  [Meta] main_lead_mapping
                                </option>
                                <option value={FINAL_LEAD_META_COLUMNS.SUB_LEAD_MAPPING}>
                                  [Meta] sub_lead_mapping
                                </option>
                                {allSourceColumnOptions.map((col) => (
                                  <option key={col} value={col}>
                                    {col}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="border-r border-slate-200 px-2.5 py-1.5">
                              <input
                                type="text"
                                value={rule.defaultValue}
                                placeholder="(Optional default / template)"
                                onChange={(e) => {
                                  const next = finalLeadColumns.map((c) =>
                                    c.id === rule.id ? { ...c, defaultValue: e.target.value } : c
                                  );
                                  onChangeFinalLeadColumns?.(next);
                                }}
                                className="w-full min-w-[150px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-2.5 py-1.5 text-center">
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  rule.isCustom
                                    ? 'bg-indigo-50 text-indigo-700'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {rule.isCustom ? 'Custom' : 'Source'}
                              </span>
                            </td>
                            <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  title="Move up"
                                  onClick={() => {
                                    if (idx === 0) return;
                                    const copy = [...finalLeadColumns];
                                    const tmp = copy[idx - 1];
                                    copy[idx - 1] = copy[idx];
                                    copy[idx] = tmp;
                                    onChangeFinalLeadColumns?.(copy);
                                  }}
                                  className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                                >
                                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === finalLeadColumns.length - 1}
                                  title="Move down"
                                  onClick={() => {
                                    if (idx >= finalLeadColumns.length - 1) return;
                                    const copy = [...finalLeadColumns];
                                    const tmp = copy[idx + 1];
                                    copy[idx + 1] = copy[idx];
                                    copy[idx] = tmp;
                                    onChangeFinalLeadColumns?.(copy);
                                  }}
                                  className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                                >
                                  <ArrowDown className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete column rule"
                                  onClick={() => {
                                    onChangeFinalLeadColumns?.(
                                      finalLeadColumns.filter((c) => c.id !== rule.id)
                                    );
                                  }}
                                  className="rounded border border-rose-200 bg-white p-1 text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={async () => {
              setDraftPaths({ ...DEFAULT_PATHS });
              await onResetDefaults();
            }}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Default Paths</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => onSavePaths(draftPaths, draftCustomPaths)}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSaving ? 'Saving...' : 'Save Paths'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Clean 2-Column DND Checklist Popup: Left = DND Lists | Right = Ready MSISDN Lists */}
      {dndPopupLeadId && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Select DND for ${dndPopupLeadId}`}
        >
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={() => setDndPopupLeadId(null)}
            aria-hidden="true"
          />

          <div className="relative z-10 flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            {/* Simple Header */}
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
              <code className="font-mono text-xs font-bold text-slate-900">
                {dndPopupLeadId}
              </code>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPopupDraftIds([...allBuiltInDndIds])}
                  className="text-[11px] font-medium text-blue-600 hover:underline"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setPopupDraftIds([])}
                  className="text-[11px] font-medium text-slate-500 hover:underline"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setDndPopupLeadId(null)}
                  aria-label="Close popup"
                  className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 2 Side-by-Side Columns: Left = DND Lists | Right = Ready MSISDN Lists */}
            <div className="grid flex-1 grid-cols-1 overflow-y-auto divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              {/* Left Column: DND Lists */}
              <div className="flex flex-col">
                <div className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 px-4 py-2 text-[11px] font-bold text-slate-700">
                  DND Lists
                </div>
                <div className="divide-y divide-slate-100">
                  {leftDndListIds.map((optId) => {
                    const meta = getOptionMeta(optId);
                    const checked = popupDraftCanonicalSet.has(
                      canonicalizeDndId(optId).toLowerCase()
                    );
                    return (
                      <label
                        key={optId}
                        className={`flex cursor-pointer items-center gap-2.5 px-4 py-2 text-xs transition-colors ${
                          checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleTogglePopupDraftOption(optId)}
                          className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                        <span className="font-mono text-xs text-slate-800">
                          {meta.displayKey}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: Lead MSISDN List */}
              <div className="flex flex-col">
                <div className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 px-4 py-2 text-[11px] font-bold text-slate-700">
                  Lead MSISDN List
                </div>
                <div className="divide-y divide-slate-100">
                  {rightReadyMsisdnIds.map((optId) => {
                    const meta = getOptionMeta(optId);
                    const checked = popupDraftCanonicalSet.has(
                      canonicalizeDndId(optId).toLowerCase()
                    );
                    return (
                      <label
                        key={optId}
                        className={`flex cursor-pointer items-center gap-2.5 px-4 py-2 text-xs transition-colors ${
                          checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleTogglePopupDraftOption(optId)}
                          className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                        <span className="font-mono text-xs text-slate-800">
                          {meta.displayKey}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Select Button Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
              <button
                type="button"
                onClick={() => setDndPopupLeadId(null)}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPopupSelection}
                className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Select
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
