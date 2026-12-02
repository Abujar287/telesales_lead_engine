import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderOpen,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  canonicalizeDndId,
  DND_SOURCE_DEFINITIONS,
  inferFileTypeFromPath,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
} from '../lib/defaultPaths';
import type {
  CustomPathDefinition,
  LeadDndMappingMap,
  MsisdnListId,
  PathKey,
  PathMap,
  ReadyLeadListId,
  SegmentId,
  StagedMatchInfo,
} from '../types';

function fileStem(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '').trim();
}

interface PathConfigDrawerProps {
  isOpen: boolean;
  initialSection?: 'paths' | 'dnd';
  paths: PathMap;
  customPaths: CustomPathDefinition[];
  dndMappings: Partial<LeadDndMappingMap>;
  stagedMatches?: Partial<Record<string, StagedMatchInfo>>;
  isSaving: boolean;
  onClose: () => void;
  onSavePaths: (
    nextPaths: PathMap,
    nextCustomPaths?: CustomPathDefinition[],
    options?: { keepOpen?: boolean }
  ) => Promise<void>;
  onStageManualFile?: (key: string, file: File) => void;
  onChangeDndMapping: (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => void;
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
  stagedMatches = {},
  isSaving,
  onClose,
  onSavePaths,
  onStageManualFile,
  onChangeDndMapping,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [draftCustomPaths, setDraftCustomPaths] = useState<CustomPathDefinition[]>(customPaths);
  const [draftDndTexts, setDraftDndTexts] = useState<Record<ReadyLeadListId, string>>(() =>
    buildDndTextMap(dndMappings, customPaths)
  );
  const [activeTab, setActiveTab] = useState<'paths' | 'dnd'>(
    initialSection === 'dnd' ? 'dnd' : 'paths'
  );
  const [activeRowLeadId, setActiveRowLeadId] = useState<ReadyLeadListId>('retention_lead');
  const [dndPopupLeadId, setDndPopupLeadId] = useState<ReadyLeadListId | null>(null);
  const [popupDraftIds, setPopupDraftIds] = useState<MsisdnListId[]>([]);
  const [showAddDndSource, setShowAddDndSource] = useState(false);
  const [newDndSourceSegment, setNewDndSourceSegment] =
    useState<SegmentId>('system_excludes');
  const [newDndSourceName, setNewDndSourceName] = useState('');
  const [newDndSourcePath, setNewDndSourcePath] = useState('');
  const [newDndPickedFile, setNewDndPickedFile] = useState<File | null>(null);
  const [newDndSourceError, setNewDndSourceError] = useState<string | null>(null);
  const [justSavedNote, setJustSavedNote] = useState<string | null>(null);
  const rowFileInputRef = useRef<HTMLInputElement | null>(null);
  const rowFileTargetKeyRef = useRef<{ key: string; kind: 'builtin' | 'custom' } | null>(null);
  const newDndFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftPaths(paths);
      setDraftCustomPaths(customPaths);
      setDraftDndTexts(buildDndTextMap(dndMappings, customPaths));
      setActiveTab(initialSection === 'dnd' ? 'dnd' : 'paths');
      setDndPopupLeadId(null);
      setPopupDraftIds([]);
      setShowAddDndSource(false);
      setJustSavedNote(null);
      setNewDndSourceError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, paths, customPaths, dndMappings, initialSection]);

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
      return {
        id: builtIn.id,
        displayKey: builtIn.displayKey,
      };
    }
    const customPath = draftCustomPaths.find(
      (cp) => cp.key.toLowerCase() === canonical.toLowerCase()
    );
    if (customPath) {
      return {
        id: customPath.key,
        displayKey: customPath.key,
      };
    }
    return {
      id: canonical,
      displayKey: canonical,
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

  const handleAddDndSourceSubmit = async (autoSelectForLeadId?: ReadyLeadListId | null) => {
    const rawName = newDndSourceName.trim() || (newDndPickedFile ? fileStem(newDndPickedFile.name) : '');
    const cleanKey = rawName.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
    const cleanPath =
      newDndSourcePath.trim().replace(/^["']+|["']+$/g, '').trim() ||
      (newDndPickedFile ? newDndPickedFile.name : '');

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

    const newItem: CustomPathDefinition = {
      key: cleanKey,
      segment: newDndSourceSegment,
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
        {/* Clean Header + Section-Specific Count Badge */}
        <div className="border-b border-slate-200 px-6 pt-4 pb-3 space-y-2.5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h2 id="path-drawer-title" className="text-base font-bold text-slate-900">
                {activeTab === 'dnd' ? 'DND Mapping' : 'Path Settings'}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {activeTab === 'paths' ? (
                  <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800">
                    <span>Source Paths</span>
                    <span className="rounded border border-slate-200 bg-white px-1.5 py-0 font-mono text-[10px] text-slate-700 tabular-nums">
                      {PATH_DEFINITIONS.length + draftCustomPaths.length}
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800">
                    <span>DND Mapping</span>
                    <span
                      className={`rounded px-1.5 py-0 font-mono text-[10px] tabular-nums ${
                        totalMappedRules > 0
                          ? 'bg-blue-50 text-blue-700'
                          : 'border border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      {totalMappedRules}
                    </span>
                  </div>
                )}

                {justSavedNote && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>{justSavedNote}</span>
                  </span>
                )}
              </div>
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
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 bg-slate-50/40">
          {activeTab === 'paths' ? (
            <div className="space-y-3">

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
          ) : (
            <div className="space-y-3.5">
              <div className="flex items-center justify-end">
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
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">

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
