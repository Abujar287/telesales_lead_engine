import * as XLSX from 'xlsx';
import {
  canonicalizeDndId,
  CLM_MAPPING_DEFINITIONS,
  DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST,
  DEFAULT_PATHS,
  DND_SOURCE_DEFINITIONS,
  inferFileTypeFromPath,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
  STANDARD_LEAD_COLUMNS,
} from './defaultPaths';
import type {
  CallDetailsFilterConfig,
  ClmMappingId,
  CustomPathDefinition,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ListColumnMappingMap,
  MsisdnListId,
  PathKey,
  PathMap,
  ReadyLeadListId,
  SegmentId,
  SelectedLeadCountMap,
} from '../types';

export interface ExportMappingPayload {
  paths: PathMap;
  customPaths: CustomPathDefinition[];
  dndMappings: Partial<LeadDndMappingMap>;
  callDetailsFilters?: CallDetailsFilterConfig;
  selectedLeadCounts?: SelectedLeadCountMap;
  finalLeadColumns?: FinalLeadColumnRule[];
  listColumnMappings?: ListColumnMappingMap;
}

export interface ImportedMappingResult {
  paths?: PathMap;
  customPaths?: CustomPathDefinition[];
  dndMappings?: Partial<LeadDndMappingMap>;
  callDetailsFilters?: CallDetailsFilterConfig;
  selectedLeadCounts?: SelectedLeadCountMap;
  finalLeadColumns?: FinalLeadColumnRule[];
  listColumnMappings?: ListColumnMappingMap;
  summary: {
    builtInPathsCount: number;
    customPathsCount: number;
    dndLeadsCount: number;
    hasCallFilters: boolean;
    selectedLeadsCount: number;
    finalLeadColumnsCount: number;
    listColumnMappingsCount: number;
  };
}

const VALID_SEGMENTS = new Set<SegmentId>([
  'retention_raw',
  'acquisition_raw',
  'system_excludes',
  'previous_month',
  'acquisition_excludes',
  'call_mapping_raw',
]);

const BUILT_IN_KEY_MAP = new Map<string, PathKey>(
  PATH_DEFINITIONS.map((d) => [d.key.toLowerCase(), d.key])
);

const READY_LEAD_KEY_MAP = new Map<string, ReadyLeadListId>(
  READY_LEAD_DEFINITIONS.map((d) => [d.id.toLowerCase(), d.id])
);

const CLM_MAPPING_KEY_MAP = new Map<string, ClmMappingId>(
  CLM_MAPPING_DEFINITIONS.map((d) => [d.id.toLowerCase(), d.id])
);

function stripWrappingQuotes(raw: string): string {
  return raw.trim().replace(/^["']+|["']+$/g, '').trim();
}

function formatDndIdsForExport(ids: MsisdnListId[] | undefined): string {
  if (!ids || ids.length === 0) return '';
  return ids
    .map((id) => {
      const canonical = canonicalizeDndId(id);
      const def = DND_SOURCE_DEFINITIONS.find(
        (d) => d.id.toLowerCase() === canonical.toLowerCase()
      );
      return def ? def.displayKey : canonical;
    })
    .join(', ');
}

function getTodayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildMappingsWorkbook(payload: ExportMappingPayload): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Source_Paths (Built-in + Custom)
  const sourcePathRows: Array<Record<string, string>> = [
    ...PATH_DEFINITIONS.map((def) => ({
      type: 'builtin',
      segment: def.segment,
      key: def.key,
      label: def.label,
      fileType: def.fileType,
      path: payload.paths[def.key] ?? def.defaultPath,
      customSourceLabel: '',
    })),
    ...payload.customPaths.map((cp) => ({
      type: 'custom',
      segment: cp.segment,
      key: cp.key,
      label: cp.label || cp.key,
      fileType: cp.fileType,
      path: cp.path,
      customSourceLabel: cp.customSourceLabel ?? '',
    })),
  ];

  const wsPaths = XLSX.utils.json_to_sheet(sourcePathRows, {
    header: ['type', 'segment', 'key', 'label', 'fileType', 'path', 'customSourceLabel'],
  });
  wsPaths['!cols'] = [
    { wch: 10 },
    { wch: 22 },
    { wch: 26 },
    { wch: 30 },
    { wch: 22 },
    { wch: 68 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPaths, 'Source_Paths');

  // Sheet 2: DND_Mapping
  const dndRows = READY_LEAD_DEFINITIONS.map((leadDef) => {
    const mapped = payload.dndMappings[leadDef.id] ?? [];
    return {
      lead_segment: leadDef.id,
      dnd_lists: formatDndIdsForExport(mapped),
      dnd_count: mapped.length,
    };
  });
  const wsDnd = XLSX.utils.json_to_sheet(dndRows, {
    header: ['lead_segment', 'dnd_lists', 'dnd_count'],
  });
  wsDnd['!cols'] = [{ wch: 28 }, { wch: 90 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsDnd, 'DND_Mapping');

  // Sheet 3: Call_Filters
  if (payload.callDetailsFilters) {
    const f = payload.callDetailsFilters;
    const filterRows = [
      {
        group: 'acquisition',
        key: 'acquisition_dial',
        days: f.acquisition.acquisition_dial.days,
        startDate: f.acquisition.acquisition_dial.startDate,
        endDate: f.acquisition.acquisition_dial.endDate,
        customEndDate: f.acquisition.acquisition_dial.isCustomEndDate ? 'TRUE' : 'FALSE',
      },
      {
        group: 'acquisition',
        key: 'acquisition_ans',
        days: f.acquisition.acquisition_ans.days,
        startDate: f.acquisition.acquisition_ans.startDate,
        endDate: f.acquisition.acquisition_ans.endDate,
        customEndDate: f.acquisition.acquisition_ans.isCustomEndDate ? 'TRUE' : 'FALSE',
      },
      {
        group: 'retention',
        key: 'retention_dial',
        days: f.retention.retention_dial.days,
        startDate: f.retention.retention_dial.startDate,
        endDate: f.retention.retention_dial.endDate,
        customEndDate: f.retention.retention_dial.isCustomEndDate ? 'TRUE' : 'FALSE',
      },
      {
        group: 'retention',
        key: 'retention_ans',
        days: f.retention.retention_ans.days,
        startDate: f.retention.retention_ans.startDate,
        endDate: f.retention.retention_ans.endDate,
        customEndDate: f.retention.retention_ans.isCustomEndDate ? 'TRUE' : 'FALSE',
      },
    ];
    const wsFilters = XLSX.utils.json_to_sheet(filterRows, {
      header: ['group', 'key', 'days', 'startDate', 'endDate', 'customEndDate'],
    });
    wsFilters['!cols'] = [
      { wch: 14 },
      { wch: 20 },
      { wch: 10 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
    ];
    XLSX.utils.book_append_sheet(wb, wsFilters, 'Call_Filters');
  }

  // Sheet 5: Selected_Lead
  const selectedRows = CLM_MAPPING_DEFINITIONS.map((def) => ({
    list_name: def.listName,
    sub_lead_mapping: def.id,
    lead_limit: Math.max(0, Math.floor(payload.selectedLeadCounts?.[def.id] ?? 0)),
  }));
  const wsSelected = XLSX.utils.json_to_sheet(selectedRows, {
    header: ['list_name', 'sub_lead_mapping', 'lead_limit'],
  });
  wsSelected['!cols'] = [{ wch: 28 }, { wch: 46 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsSelected, 'Selected_Lead');

  // Sheet 6: Limited_Lead_Columns
  const colRows = (payload.finalLeadColumns ?? []).map((col) => ({
    id: col.id,
    output_name: col.outputName,
    source_column: col.sourceColumn,
    default_value: col.defaultValue,
    enabled: col.enabled ? 'TRUE' : 'FALSE',
    is_custom: col.isCustom ? 'TRUE' : 'FALSE',
  }));
  const wsCols = XLSX.utils.json_to_sheet(colRows, {
    header: ['id', 'output_name', 'source_column', 'default_value', 'enabled', 'is_custom'],
  });
  wsCols['!cols'] = [
    { wch: 24 },
    { wch: 28 },
    { wch: 28 },
    { wch: 30 },
    { wch: 10 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsCols, 'Limited_Lead_Columns');

  // Sheet 7: Column_Mapping (List Name wise standard columns)
  const listColRows = READY_LEAD_DEFINITIONS.map((def) => {
    const row: Record<string, string> = { list_name: def.id };
    const mapped = payload.listColumnMappings?.[def.id];
    for (const stdCol of STANDARD_LEAD_COLUMNS) {
      row[stdCol] =
        mapped?.[stdCol] ??
        (stdCol === 'Customer_Status_Details'
          ? DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST[def.id] ?? ''
          : '');
    }
    return row;
  });
  const wsListCols = XLSX.utils.json_to_sheet(listColRows, {
    header: ['list_name', ...STANDARD_LEAD_COLUMNS],
  });
  wsListCols['!cols'] = [
    { wch: 28 },
    ...STANDARD_LEAD_COLUMNS.map((c) => ({ wch: Math.max(18, c.length + 4) })),
  ];
  XLSX.utils.book_append_sheet(wb, wsListCols, 'Column_Mapping');

  return wb;
}

export function exportAllMappingsToXlsx(payload: ExportMappingPayload): void {
  const wb = buildMappingsWorkbook(payload);
  XLSX.writeFile(wb, `telesales_mappings_${getTodayIsoLocal()}.xlsx`);
}

function findSheetByNames(
  wb: XLSX.WorkBook,
  candidates: string[]
): XLSX.WorkSheet | undefined {
  const lowerMap = new Map<string, string>();
  for (const name of wb.SheetNames) {
    lowerMap.set(name.trim().toLowerCase().replace(/[\s-]+/g, '_'), name);
  }
  for (const c of candidates) {
    const hit = lowerMap.get(c.toLowerCase());
    if (hit) return wb.Sheets[hit];
  }
  return undefined;
}

function readRowField(row: Record<string, unknown>, keys: string[]): string {
  const rowKeys = Object.keys(row);
  for (const target of keys) {
    const targetNorm = target.toLowerCase().replace(/[\s_-]+/g, '');
    const matchedKey = rowKeys.find(
      (k) => k.trim().toLowerCase().replace(/[\s_-]+/g, '') === targetNorm
    );
    if (matchedKey !== undefined) {
      const val = row[matchedKey];
      return val == null ? '' : String(val).trim();
    }
  }
  return '';
}

function parseMappingsWorkbook(
  wb: XLSX.WorkBook,
  currentPaths: PathMap,
  currentCallFilters?: CallDetailsFilterConfig
): ImportedMappingResult {

  const pathsSheet = findSheetByNames(wb, ['source_paths', 'paths', 'path_settings']);
  const dndSheet = findSheetByNames(wb, ['dnd_mapping', 'dnd_mappings', 'dnd']);
  const filtersSheet = findSheetByNames(wb, ['call_filters', 'call_details_filters']);
  const selectedLeadSheet = findSheetByNames(wb, [
    'selected_lead',
    'selected_leads',
    'lead_limit',
  ]);
  const finalColsSheet = findSheetByNames(wb, [
    'limited_lead_columns',
    'limited_lead_column_management',
    'final_lead_columns',
    'column_management',
  ]);
  const listColsSheet = findSheetByNames(wb, [
    'column_mapping',
    'list_column_mappings',
    'column_mappings',
  ]);

  if (
    !pathsSheet &&
    !dndSheet &&
    !filtersSheet &&
    !selectedLeadSheet &&
    !finalColsSheet &&
    !listColsSheet
  ) {
    throw new Error(
      'Invalid mapping file. Expected sheets named "Source_Paths" and/or "DND_Mapping".'
    );
  }

  let nextPaths: PathMap | undefined;
  let nextCustomPaths: CustomPathDefinition[] | undefined;
  let builtInPathsCount = 0;
  let customPathsCount = 0;

  if (pathsSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(pathsSheet, {
      defval: '',
      raw: false,
    });
    const mergedPaths: PathMap = { ...DEFAULT_PATHS, ...currentPaths };
    const parsedCustom: CustomPathDefinition[] = [];
    const seenCustomKeys = new Set<string>();

    for (const row of rows) {
      const rawKey = readRowField(row, ['key', 'file_name', 'name']);
      const rawPath = stripWrappingQuotes(readRowField(row, ['path', 'url', 'file_path']));
      const rawType = readRowField(row, ['type']).toLowerCase();
      const rawSegment = readRowField(row, ['segment', 'source']) as SegmentId;
      const rawLabel = readRowField(row, ['label']);
      const rawFileType = readRowField(row, ['fileType', 'file_type']);
      const rawCustomGroup = readRowField(row, ['customSourceLabel', 'custom_source_label']);

      if (!rawKey) continue;

      const builtInKey = BUILT_IN_KEY_MAP.get(rawKey.toLowerCase());
      if (builtInKey && rawType !== 'custom') {
        mergedPaths[builtInKey] = rawPath;
        builtInPathsCount++;
        continue;
      }

      if (!rawPath) continue;
      const cleanKey = rawKey.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
      const keyLower = cleanKey.toLowerCase();
      if (!cleanKey || BUILT_IN_KEY_MAP.has(keyLower) || seenCustomKeys.has(keyLower)) {
        continue;
      }
      seenCustomKeys.add(keyLower);

      const segment: SegmentId = VALID_SEGMENTS.has(rawSegment) ? rawSegment : 'system_excludes';

      const inferredType =
        rawFileType === 'CSV' || rawFileType === 'XLSX' || rawFileType === 'GOOGLE SHEET - AUTO'
          ? rawFileType
          : inferFileTypeFromPath(rawPath);

      parsedCustom.push({
        key: cleanKey,
        segment,
        fileType: inferredType,
        label: rawLabel || cleanKey,
        path: rawPath,
        ...(rawCustomGroup ? { customSourceLabel: rawCustomGroup } : {}),
      });
      customPathsCount++;
    }

    nextPaths = mergedPaths;
    nextCustomPaths = parsedCustom;
  }

  let nextDndMappings: Partial<LeadDndMappingMap> | undefined;
  let dndLeadsCount = 0;

  if (dndSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(dndSheet, {
      defval: '',
      raw: false,
    });
    const parsedMap: Partial<LeadDndMappingMap> = {};
    for (const row of rows) {
      const rawLead = readRowField(row, ['lead_segment', 'lead_id', 'list_name', 'lead']);
      if (!rawLead) continue;
      const normalizedLead =
        rawLead.toLowerCase() === 'appliance_17_to_21'
          ? 'retention_lead'
          : READY_LEAD_KEY_MAP.get(rawLead.toLowerCase());
      if (!normalizedLead) continue;

      const rawLists = readRowField(row, ['dnd_lists', 'dnd', 'mapped_dnd']);
      const tokens = rawLists
        .split(/[,;\r\n]+/)
        .map((t) => canonicalizeDndId(t))
        .filter(Boolean);

      const deduped: MsisdnListId[] = [];
      const seen = new Set<string>();
      for (const tok of tokens) {
        const lower = tok.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        deduped.push(tok);
      }

      parsedMap[normalizedLead] = deduped;
      dndLeadsCount++;
    }
    if (dndLeadsCount > 0) {
      nextDndMappings = parsedMap;
    }
  }

  let nextCallFilters: CallDetailsFilterConfig | undefined;
  let hasCallFilters = false;

  if (filtersSheet && currentCallFilters) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(filtersSheet, {
      defval: '',
      raw: false,
    });
    const cloned: CallDetailsFilterConfig = {
      acquisition: {
        acquisition_dial: { ...currentCallFilters.acquisition.acquisition_dial },
        acquisition_ans: { ...currentCallFilters.acquisition.acquisition_ans },
      },
      retention: {
        retention_dial: { ...currentCallFilters.retention.retention_dial },
        retention_ans: { ...currentCallFilters.retention.retention_ans },
      },
    };
    const todayIso = getTodayIsoLocal();
    for (const row of rows) {
      const group = readRowField(row, ['group']).toLowerCase();
      const key = readRowField(row, ['key']).toLowerCase();
      const daysNum = Number(readRowField(row, ['days']));
      const startDate = readRowField(row, ['startDate', 'start_date']);
      const endDate = readRowField(row, ['endDate', 'end_date']);
      const customEndRaw = readRowField(row, ['customEndDate', 'custom_end_date', 'isCustomEndDate']).toLowerCase();
      if (!Number.isFinite(daysNum) || !startDate || !endDate) continue;
      const isCustomEndDate =
        customEndRaw === 'true' || customEndRaw === '1' || customEndRaw === 'yes'
          ? true
          : customEndRaw === 'false' || customEndRaw === '0' || customEndRaw === 'no'
          ? false
          : endDate !== todayIso;
      const rule = {
        days: Math.max(0, Math.floor(daysNum)),
        startDate,
        endDate,
        isCustomEndDate,
      };
      if (group === 'acquisition' && key === 'acquisition_dial') {
        cloned.acquisition.acquisition_dial = rule;
        hasCallFilters = true;
      } else if (group === 'acquisition' && key === 'acquisition_ans') {
        cloned.acquisition.acquisition_ans = rule;
        hasCallFilters = true;
      } else if (group === 'retention' && (key === 'dial' || key === 'retention_dial')) {
        cloned.retention.retention_dial = rule;
        hasCallFilters = true;
      } else if (
        group === 'retention' &&
        (key === 'answer' || key === 'ans' || key === 'retention_ans')
      ) {
        cloned.retention.retention_ans = rule;
        hasCallFilters = true;
      }
    }
    if (hasCallFilters) {
      nextCallFilters = cloned;
    }
  }

  let nextSelectedLeadCounts: SelectedLeadCountMap | undefined;
  let selectedLeadsCount = 0;

  if (selectedLeadSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(selectedLeadSheet, {
      defval: '',
      raw: false,
    });
    const parsedSelected: SelectedLeadCountMap = {};
    for (const row of rows) {
      const rawSub = readRowField(row, ['sub_lead_mapping', 'clm_id', 'id', 'sub_lead']);
      if (!rawSub) continue;
      const clmId = CLM_MAPPING_KEY_MAP.get(rawSub.toLowerCase());
      if (!clmId) continue;
      const rawCount = Number(
        readRowField(row, ['lead_limit', 'selected_lead', 'row_count', 'count'])
      );
      if (Number.isFinite(rawCount) && rawCount > 0) {
        parsedSelected[clmId] = Math.floor(rawCount);
        selectedLeadsCount++;
      }
    }
    if (selectedLeadsCount > 0) {
      nextSelectedLeadCounts = parsedSelected;
    }
  }

  let nextFinalLeadColumns: FinalLeadColumnRule[] | undefined;
  let finalLeadColumnsCount = 0;

  if (finalColsSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(finalColsSheet, {
      defval: '',
      raw: false,
    });
    const parsedCols: FinalLeadColumnRule[] = [];
    const seenIds = new Set<string>();
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const outputName = readRowField(row, ['output_name', 'column_name', 'name']);
      if (!outputName) continue;
      const rawId = readRowField(row, ['id']) || `col_${idx + 1}`;
      const id = seenIds.has(rawId) ? `${rawId}_${idx + 1}` : rawId;
      seenIds.add(id);
      const sourceColumn = readRowField(row, ['source_column', 'source']);
      const defaultValue = readRowField(row, ['default_value', 'value']);
      const enabledStr = readRowField(row, ['enabled']).toLowerCase();
      const customStr = readRowField(row, ['is_custom', 'custom']).toLowerCase();
      const enabled = enabledStr !== 'false' && enabledStr !== '0' && enabledStr !== 'no';
      const isCustom =
        customStr === 'true' || customStr === '1' || customStr === 'yes' || !sourceColumn;
      parsedCols.push({
        id,
        outputName,
        sourceColumn,
        defaultValue,
        enabled,
        isCustom,
      });
      finalLeadColumnsCount++;
    }
    if (finalLeadColumnsCount > 0) {
      nextFinalLeadColumns = parsedCols;
    }
  }

  let nextListColumnMappings: ListColumnMappingMap | undefined;
  let listColumnMappingsCount = 0;

  if (listColsSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(listColsSheet, {
      defval: '',
      raw: false,
    });
    const parsedMap: ListColumnMappingMap = {};
    for (const row of rows) {
      const rawLead = readRowField(row, ['list_name', 'lead_segment', 'lead']);
      if (!rawLead) continue;
      const listId = READY_LEAD_KEY_MAP.get(rawLead.toLowerCase());
      if (!listId) continue;
      const rowMap: Record<string, string> = {};
      for (const stdCol of STANDARD_LEAD_COLUMNS) {
        const val = readRowField(row, [stdCol]);
        if (val) {
          rowMap[stdCol] = val;
          listColumnMappingsCount++;
        }
      }
      if (Object.keys(rowMap).length > 0) {
        parsedMap[listId] = rowMap;
      }
    }
    if (listColumnMappingsCount > 0) {
      nextListColumnMappings = parsedMap;
    }
  }

  return {
    paths: nextPaths,
    customPaths: nextCustomPaths,
    dndMappings: nextDndMappings,
    callDetailsFilters: nextCallFilters,
    selectedLeadCounts: nextSelectedLeadCounts,
    finalLeadColumns: nextFinalLeadColumns,
    listColumnMappings: nextListColumnMappings,
    summary: {
      builtInPathsCount,
      customPathsCount,
      dndLeadsCount,
      hasCallFilters,
      selectedLeadsCount,
      finalLeadColumnsCount,
      listColumnMappingsCount,
    },
  };
}

export async function parseMappingsFromXlsxFile(
  file: File,
  currentPaths: PathMap,
  currentCallFilters?: CallDetailsFilterConfig
): Promise<ImportedMappingResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(new Uint8Array(buf), { type: 'array' });
  return parseMappingsWorkbook(wb, currentPaths, currentCallFilters);
}
