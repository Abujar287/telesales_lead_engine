import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';
import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { createServer as createViteServer } from 'vite';
import {
  CLM_MAPPING_DEFINITIONS,
  DEFAULT_CALL_DETAILS_FILTERS,
  DEFAULT_CUSTOM_PATHS,
  DEFAULT_DND_MAPPINGS,
  DEFAULT_FINAL_LEAD_COLUMNS,
  DEFAULT_LIST_COLUMN_MAPPINGS,
  DEFAULT_PATHS,
  DEFAULT_SELECTED_LEAD_COUNTS,
  PATH_DEFINITIONS,
} from './src/lib/defaultPaths.ts';
import type {
  BuiltInPathFieldDefinition,
  CallDetailsFilterConfig,
  ClmMappingId,
  CustomPathDefinition,
  DashboardSummary,
  FileLoadResult,
  FileTypeTag,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ListColumnMappingMap,
  LoadDataResponse,
  MsisdnListId,
  MsisdnListSummary,
  MsisdnListsResponse,
  MsisdnPreviewResponse,
  PaginatedPreviewResponse,
  PathKey,
  PathMap,
  ReadyLeadListId,
  SegmentId,
  SelectedLeadCountMap,
} from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const CONFIG_FILE = path.resolve(process.cwd(), 'config.json');
const DEFAULT_PATHS_CODE_FILE = path.resolve(process.cwd(), 'src/lib/defaultPaths.ts');
let configWriteChain: Promise<void> = Promise.resolve();
let configMutationChain: Promise<unknown> = Promise.resolve();

function runConfigMutation<T>(task: () => Promise<T>): Promise<T> {
  const next = configMutationChain.then(task, task);
  configMutationChain = next.catch(() => undefined);
  return next;
}

interface CachedSourceDataset {
  key: PathKey;
  segment: SegmentId;
  columns: string[];
  rows: Array<Record<string, string>>;
}

let cachedDatasets: Partial<Record<PathKey, CachedSourceDataset>> = {};
let lastFileResults: Partial<Record<PathKey, FileLoadResult>> = {};
const uploadedFileOverrides: Partial<
  Record<PathKey, { buffer: Buffer; fileName: string; pathAtUpload: string }>
> = {};

const VALID_READY_LEAD_IDS: ReadyLeadListId[] = [
  'retention_lead',
  'zero_served_lead',
  'new_reg_lead',
  'info_call_lead',
  'internal_aqn_lead',
  'external_aqn_lead',
  'unlvr_lead',
  'ib_called_non_ordered_lead',
  'plus_80_sec_lead',
];

const VALID_CLM_MAPPING_SET = new Set<string>(CLM_MAPPING_DEFINITIONS.map((d) => d.id));

interface FullConfigFileData {
  paths: PathMap;
  customPaths?: CustomPathDefinition[];
  dndMappings?: Partial<LeadDndMappingMap>;
  callDetailsFilters?: CallDetailsFilterConfig;
  selectedLeadCounts?: SelectedLeadCountMap;
  finalLeadColumns?: FinalLeadColumnRule[];
  listColumnMappings?: ListColumnMappingMap;
}

const VALID_SEGMENTS = new Set<SegmentId>([
  'retention_raw',
  'acquisition_raw',
  'system_excludes',
  'previous_month',
  'acquisition_excludes',
  'call_mapping_raw',
]);
const BUILT_IN_KEY_SET = new Set<string>(PATH_DEFINITIONS.map((d) => d.key));

function inferServerFileType(rawPath: string, rawType?: unknown): FileTypeTag {
  const lower = rawPath.trim().toLowerCase();
  if (/^https?:\/\//.test(lower)) return 'GOOGLE SHEET - AUTO';
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'CSV';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'XLSX';
  if (rawType === 'CSV' || rawType === 'GOOGLE SHEET - AUTO' || rawType === 'XLSX') {
    return rawType;
  }
  return 'XLSX';
}

function sanitizeCustomPaths(input: unknown): CustomPathDefinition[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const seen = new Set<string>(BUILT_IN_KEY_SET);
  const out: CustomPathDefinition[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const key = typeof rec.key === 'string' ? rec.key.trim() : '';
    const segment =
      typeof rec.segment === 'string' && VALID_SEGMENTS.has(rec.segment as SegmentId)
        ? (rec.segment as SegmentId)
        : null;
    const label = typeof rec.label === 'string' ? rec.label.trim() : key;
    const rawPath = typeof rec.path === 'string' ? rec.path.trim() : '';
    const customSourceLabel =
      typeof rec.customSourceLabel === 'string' && rec.customSourceLabel.trim()
        ? rec.customSourceLabel.trim()
        : undefined;
    if (!key || !segment || !rawPath || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      segment,
      fileType: inferServerFileType(rawPath, rec.fileType),
      label: label || key,
      path: rawPath,
      ...(customSourceLabel ? { customSourceLabel } : {}),
    });
  }
  return out;
}

function sanitizePaths(input: unknown): PathMap {
  const merged: PathMap = { ...DEFAULT_PATHS };
  if (input && typeof input === 'object') {
    const record = input as Record<string, unknown>;
    for (const def of PATH_DEFINITIONS) {
      const val = record[def.key];
      if (typeof val === 'string') {
        merged[def.key] = val.trim();
      }
    }
  }
  return merged;
}

function sanitizeDndMappings(input: unknown): Partial<LeadDndMappingMap> | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const record = input as Record<string, unknown>;
  const out: Partial<LeadDndMappingMap> = {};
  let hasAny = false;
  for (const leadId of VALID_READY_LEAD_IDS) {
    const rawArr = record[leadId];
    if (Array.isArray(rawArr)) {
      hasAny = true;
      out[leadId] = Array.from(
        new Set(rawArr.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
      );
    }
  }
  if (!out.retention_lead && Array.isArray(record.appliance_17_to_21)) {
    hasAny = true;
    out.retention_lead = Array.from(
      new Set(
        record.appliance_17_to_21.filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0
        )
      )
    );
  }
  return hasAny ? out : undefined;
}

function sanitizeCallDetailsFilters(input: unknown): CallDetailsFilterConfig | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const rec = input as Record<string, unknown>;
  const acq = rec.acquisition as Record<string, unknown> | undefined;
  const ret = rec.retention as Record<string, unknown> | undefined;
  const parseRule = (r: unknown) => {
    if (!r || typeof r !== 'object') return null;
    const obj = r as Record<string, unknown>;
    const days = Number(obj.days);
    const startDate = typeof obj.startDate === 'string' ? obj.startDate.trim() : '';
    const endDate = typeof obj.endDate === 'string' ? obj.endDate.trim() : '';
    if (!Number.isFinite(days) || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return null;
    }
    return {
      days: Math.max(0, Math.floor(days)),
      startDate,
      endDate,
      ...(typeof obj.isCustomEndDate === 'boolean' ? { isCustomEndDate: obj.isCustomEndDate } : {}),
    };
  };
  const acqDial = parseRule(acq?.acquisition_dial);
  const acqAns = parseRule(acq?.acquisition_ans);
  const retDial = parseRule(ret?.retention_dial ?? ret?.dial);
  const retAns = parseRule(ret?.retention_ans ?? ret?.answer);
  if (!acqDial || !acqAns || !retDial || !retAns) return undefined;
  return {
    acquisition: { acquisition_dial: acqDial, acquisition_ans: acqAns },
    retention: { retention_dial: retDial, retention_ans: retAns },
  };
}

function sanitizeSelectedLeadCounts(input: unknown): SelectedLeadCountMap | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const rec = input as Record<string, unknown>;
  const out: SelectedLeadCountMap = {};
  for (const [key, val] of Object.entries(rec)) {
    if (!VALID_CLM_MAPPING_SET.has(key)) continue;
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      out[key as ClmMappingId] = Math.floor(num);
    }
  }
  return out;
}

function sanitizeFinalLeadColumns(input: unknown): FinalLeadColumnRule[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: FinalLeadColumnRule[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < input.length; i++) {
    const raw = input[i];
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const outputName = typeof rec.outputName === 'string' ? rec.outputName.trim() : '';
    const sourceColumn = typeof rec.sourceColumn === 'string' ? rec.sourceColumn.trim() : '';
    const defaultValue = typeof rec.defaultValue === 'string' ? rec.defaultValue : '';
    const enabled = typeof rec.enabled === 'boolean' ? rec.enabled : true;
    const isCustom = typeof rec.isCustom === 'boolean' ? rec.isCustom : !sourceColumn;
    if (!outputName && !sourceColumn) continue;
    const id =
      typeof rec.id === 'string' && rec.id.trim() && !seenIds.has(rec.id.trim())
        ? rec.id.trim()
        : `col_${i}_${outputName || sourceColumn}`;
    seenIds.add(id);
    out.push({
      id,
      outputName: outputName || sourceColumn,
      sourceColumn,
      defaultValue,
      enabled,
      isCustom,
    });
  }
  return out;
}

function sanitizeListColumnMappings(input: unknown): ListColumnMappingMap | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const rec = input as Record<string, unknown>;
  const validSet = new Set<string>(VALID_READY_LEAD_IDS);
  const out: ListColumnMappingMap = {};
  for (const [listKey, rowVal] of Object.entries(rec)) {
    if (!validSet.has(listKey)) continue;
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

async function readFullConfigFile(): Promise<FullConfigFileData> {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = await fs.promises.readFile(CONFIG_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && 'paths' in parsed) {
        return {
          paths: sanitizePaths(parsed.paths),
          customPaths: sanitizeCustomPaths(parsed.customPaths) ?? [...DEFAULT_CUSTOM_PATHS],
          dndMappings: sanitizeDndMappings(parsed.dndMappings) ?? { ...DEFAULT_DND_MAPPINGS },
          callDetailsFilters:
            sanitizeCallDetailsFilters(parsed.callDetailsFilters) ??
            DEFAULT_CALL_DETAILS_FILTERS ??
            undefined,
          selectedLeadCounts:
            sanitizeSelectedLeadCounts(parsed.selectedLeadCounts) ?? {
              ...DEFAULT_SELECTED_LEAD_COUNTS,
            },
          finalLeadColumns:
            sanitizeFinalLeadColumns(parsed.finalLeadColumns) ?? [...DEFAULT_FINAL_LEAD_COLUMNS],
          listColumnMappings:
            sanitizeListColumnMappings(parsed.listColumnMappings) ?? {
              ...DEFAULT_LIST_COLUMN_MAPPINGS,
            },
        };
      }
      return {
        paths: sanitizePaths(parsed),
        customPaths: [...DEFAULT_CUSTOM_PATHS],
        dndMappings: { ...DEFAULT_DND_MAPPINGS },
        ...(DEFAULT_CALL_DETAILS_FILTERS ? { callDetailsFilters: DEFAULT_CALL_DETAILS_FILTERS } : {}),
        selectedLeadCounts: { ...DEFAULT_SELECTED_LEAD_COUNTS },
        finalLeadColumns: [...DEFAULT_FINAL_LEAD_COLUMNS],
        listColumnMappings: { ...DEFAULT_LIST_COLUMN_MAPPINGS },
      };
    }
  } catch {
    // Fallback to defaults if config.json is unreadable or malformed
  }
  const defaults: FullConfigFileData = {
    paths: { ...DEFAULT_PATHS },
    customPaths: [...DEFAULT_CUSTOM_PATHS],
    dndMappings: { ...DEFAULT_DND_MAPPINGS },
    ...(DEFAULT_CALL_DETAILS_FILTERS ? { callDetailsFilters: DEFAULT_CALL_DETAILS_FILTERS } : {}),
    selectedLeadCounts: { ...DEFAULT_SELECTED_LEAD_COUNTS },
    finalLeadColumns: [...DEFAULT_FINAL_LEAD_COLUMNS],
    listColumnMappings: { ...DEFAULT_LIST_COLUMN_MAPPINGS },
  };
  await writeFullConfigFile(defaults);
  return defaults;
}

async function readConfigFile(): Promise<PathMap> {
  const full = await readFullConfigFile();
  return full.paths;
}

function replaceMarkerSection(
  source: string,
  startMarker: string,
  endMarker: string,
  replacementBody: string
): string {
  const startIdx = source.indexOf(startMarker);
  const endIdx = source.indexOf(endMarker);
  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) return source;
  return `${source.slice(0, startIdx + startMarker.length)}\n${replacementBody}\n${source.slice(endIdx)}`;
}

async function syncPersistedDefaultsToCode(data: FullConfigFileData): Promise<void> {
  try {
    if (!fs.existsSync(DEFAULT_PATHS_CODE_FILE)) return;
    let code = await fs.promises.readFile(DEFAULT_PATHS_CODE_FILE, 'utf-8');
    let changed = false;

    if (data.paths !== undefined) {
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_PATHS_START]',
        '// [PERSISTED_PATHS_END]',
        `export const DEFAULT_PATHS: PathMap = ${JSON.stringify(data.paths, null, 2)};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (data.dndMappings !== undefined) {
      const completeMappings = {} as LeadDndMappingMap;
      for (const leadId of VALID_READY_LEAD_IDS) {
        completeMappings[leadId] = Array.isArray(data.dndMappings[leadId])
          ? [...data.dndMappings[leadId]]
          : [...DEFAULT_DND_MAPPINGS[leadId]];
      }
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_DND_MAPPINGS_START]',
        '// [PERSISTED_DND_MAPPINGS_END]',
        `export const DEFAULT_DND_MAPPINGS: LeadDndMappingMap = ${JSON.stringify(
          completeMappings,
          null,
          2
        )};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (data.customPaths !== undefined) {
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_CUSTOM_PATHS_START]',
        '// [PERSISTED_CUSTOM_PATHS_END]',
        `export const DEFAULT_CUSTOM_PATHS: CustomPathDefinition[] = ${JSON.stringify(
          data.customPaths,
          null,
          2
        )};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (data.selectedLeadCounts !== undefined) {
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_SELECTED_LEAD_COUNTS_START]',
        '// [PERSISTED_SELECTED_LEAD_COUNTS_END]',
        `export const DEFAULT_SELECTED_LEAD_COUNTS: SelectedLeadCountMap = ${JSON.stringify(
          data.selectedLeadCounts,
          null,
          2
        )};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (data.finalLeadColumns !== undefined) {
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_FINAL_LEAD_COLUMNS_START]',
        '// [PERSISTED_FINAL_LEAD_COLUMNS_END]',
        `export const DEFAULT_FINAL_LEAD_COLUMNS: FinalLeadColumnRule[] = ${JSON.stringify(
          data.finalLeadColumns,
          null,
          2
        )};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (data.listColumnMappings !== undefined) {
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_LIST_COLUMN_MAPPINGS_START]',
        '// [PERSISTED_LIST_COLUMN_MAPPINGS_END]',
        `export const DEFAULT_LIST_COLUMN_MAPPINGS: ListColumnMappingMap = ${JSON.stringify(
          data.listColumnMappings,
          null,
          2
        )};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (data.callDetailsFilters !== undefined) {
      const nextCode = replaceMarkerSection(
        code,
        '// [PERSISTED_CALL_FILTERS_START]',
        '// [PERSISTED_CALL_FILTERS_END]',
        `export const DEFAULT_CALL_DETAILS_FILTERS: CallDetailsFilterConfig | null = ${JSON.stringify(
          data.callDetailsFilters,
          null,
          2
        )};`
      );
      if (nextCode !== code) {
        code = nextCode;
        changed = true;
      }
    }

    if (changed) {
      await fs.promises.writeFile(DEFAULT_PATHS_CODE_FILE, code, 'utf-8');
    }
  } catch {
    // Ignore read-only filesystem errors when deployed
  }
}

async function writeFullConfigFile(data: FullConfigFileData): Promise<void> {
  const payload: Record<string, unknown> = {
    paths: data.paths,
  };
  if (data.customPaths !== undefined) {
    payload.customPaths = data.customPaths;
  }
  if (data.dndMappings !== undefined) {
    payload.dndMappings = data.dndMappings;
  }
  if (data.callDetailsFilters !== undefined) {
    payload.callDetailsFilters = data.callDetailsFilters;
  }
  if (data.selectedLeadCounts !== undefined) {
    payload.selectedLeadCounts = data.selectedLeadCounts;
  }
  if (data.finalLeadColumns !== undefined) {
    payload.finalLeadColumns = data.finalLeadColumns;
  }
  if (data.listColumnMappings !== undefined) {
    payload.listColumnMappings = data.listColumnMappings;
  }
  const job = configWriteChain.then(async () => {
    await fs.promises.writeFile(CONFIG_FILE, JSON.stringify(payload, null, 2), 'utf-8');
    await syncPersistedDefaultsToCode(data);
  });
  configWriteChain = job.catch(() => undefined);
  await job;
}

async function writeConfigFile(paths: PathMap): Promise<void> {
  await runConfigMutation(async () => {
    const existing = await readFullConfigFile();
    await writeFullConfigFile({
      ...existing,
      paths,
    });
  });
}

function detectDelimiter(sampleText: string): string {
  const firstLine = sampleText.split(/\r?\n/).find((line) => line.trim().length > 0) || '';
  const candidates = [',', ';', '\t', '|'];
  let bestDelim = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    const count = firstLine.split(delim).length - 1;
    if (count > bestCount) {
      bestCount = count;
      bestDelim = delim;
    }
  }
  return bestCount > 0 ? bestDelim : ',';
}

function normalizeCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') {
    if (Number.isNaN(val)) return '';
    return String(val);
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val instanceof Date) return val.toISOString();
  return String(val).trim();
}

function normalizeRecords(rawRows: Array<Record<string, unknown>>): {
  columns: string[];
  rows: Array<Record<string, string>>;
} {
  const colSet = new Set<string>();
  for (const row of rawRows) {
    for (const key of Object.keys(row)) {
      if (key && key !== '__EMPTY') {
        colSet.add(key);
      } else if (key) {
        colSet.add(key);
      }
    }
  }
  const columns = Array.from(colSet);
  const rows = rawRows.map((raw) => {
    const clean: Record<string, string> = {};
    for (const col of columns) {
      clean[col] = normalizeCellValue(raw[col]);
    }
    return clean;
  });
  return { columns, rows };
}

function parseCsvBuffer(
  buffer: Buffer,
  options: { encoding: 'utf8' | 'latin1'; autoSep: boolean }
): { columns: string[]; rows: Array<Record<string, string>>; detectedSeparator: string } {
  const text = buffer.toString(options.encoding).replace(/^\uFEFF/, '');
  if (!text.trim()) {
    return { columns: [], rows: [], detectedSeparator: ',' };
  }
  const delimiter = options.autoSep ? detectDelimiter(text) : ',';
  const records = parseCsv(text, {
    columns: true,
    skip_empty_lines: true,
    delimiter,
    relax_column_count: true,
    relax_quotes: true,
    trim: true,
  }) as Array<Record<string, unknown>>;

  const { columns, rows } = normalizeRecords(records);
  return { columns, rows, detectedSeparator: delimiter };
}

function resolveLocalFilePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (process.platform !== 'win32') {
    return trimmed;
  }
  return path.normalize(trimmed);
}

function parseSourceFromBuffer(
  def: BuiltInPathFieldDefinition,
  targetPath: string,
  fileBuffer: Buffer,
  startTime: number,
  options: { sourceMode: 'server_disk' | 'url' | 'browser_upload'; uploadedFileName?: string }
): {
  result: FileLoadResult;
  dataset: CachedSourceDataset;
} {
  const isCsv =
    def.fileType === 'CSV' ||
    def.fileType === 'GOOGLE SHEET - AUTO' ||
    (options.uploadedFileName && options.uploadedFileName.toLowerCase().endsWith('.csv'));

  if (isCsv) {
    const isLatinAuto = def.key === 'external_cold_main_raw';
    const parsed = parseCsvBuffer(fileBuffer, {
      encoding: isLatinAuto ? 'latin1' : 'utf8',
      autoSep: isLatinAuto,
    });
    const loadTimeMs = Math.round(performance.now() - startTime);
    return {
      result: {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: parsed.rows.length,
        loadTimeMs,
        columns: parsed.columns,
        detectedSeparator: parsed.detectedSeparator,
        sourceMode: options.sourceMode,
        uploadedFileName: options.uploadedFileName,
      },
      dataset: {
        key: def.key,
        segment: def.segment,
        columns: parsed.columns,
        rows: parsed.rows,
      },
    };
  }

  // Excel (.xlsx / .xls) - dense mode skips slow styles/formulas for large cohorts
  const workbook = XLSX.read(fileBuffer, {
    type: 'buffer',
    dense: true,
    cellStyles: false,
    cellFormula: false,
    cellHTML: false,
  });

  if (def.key === 'previous_month') {
    const matchSheet1Name = (name: string) => {
      const collapsed = name.trim().toLowerCase().replace(/[\s_-]+/g, '');
      return collapsed === 'sheet1' || collapsed === 'dial' || collapsed === 'dialed';
    };
    const matchSheet2Name = (name: string) => {
      const collapsed = name.trim().toLowerCase().replace(/[\s_-]+/g, '');
      return (
        collapsed === 'sheet2' ||
        collapsed === 'answer' ||
        collapsed === 'answered' ||
        collapsed === 'ans'
      );
    };
    const sheet1Name =
      workbook.SheetNames.find((n) => n === 'Sheet1') ??
      workbook.SheetNames.find((n) => n.trim().toLowerCase() === 'sheet1') ??
      workbook.SheetNames.find((n) => matchSheet1Name(n)) ??
      workbook.SheetNames.find((n) => n.toLowerCase().includes('dial'));
    const sheet2Name =
      workbook.SheetNames.find((n) => n === 'Sheet2') ??
      workbook.SheetNames.find((n) => n.trim().toLowerCase() === 'sheet2') ??
      workbook.SheetNames.find((n) => matchSheet2Name(n)) ??
      workbook.SheetNames.find((n) => /\b(ans|answer|answered)\b/i.test(n));

    if (!sheet1Name && !sheet2Name) {
      throw new Error(
        `Expected "Sheet1" and "Sheet2" in ${options.uploadedFileName || targetPath}, found: ${workbook.SheetNames.join(', ')}`
      );
    }

    const sheet1Raw = sheet1Name
      ? (XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet1Name], {
          defval: '',
          raw: false,
        }) ?? [])
      : [];
    const sheet2Raw = sheet2Name
      ? (XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet2Name], {
          defval: '',
          raw: false,
        }) ?? [])
      : [];

    const sheet1Tagged = sheet1Raw.map((row) => ({
      ...row,
      call_status: 'Dialed',
    }));
    const sheet2Tagged = sheet2Raw.map((row) => ({
      ...row,
      call_status: 'Answered',
    }));

    const combined = [...sheet1Tagged, ...sheet2Tagged];
    const normalized = normalizeRecords(combined);
    if (!normalized.columns.includes('call_status')) {
      normalized.columns.push('call_status');
    }

    const loadTimeMs = Math.round(performance.now() - startTime);
    return {
      result: {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: normalized.rows.length,
        loadTimeMs,
        columns: normalized.columns,
        dialedCount: sheet1Tagged.length,
        answeredCount: sheet2Tagged.length,
        sourceMode: options.sourceMode,
        uploadedFileName: options.uploadedFileName,
      },
      dataset: {
        key: def.key,
        segment: def.segment,
        columns: normalized.columns,
        rows: normalized.rows,
      },
    };
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`No worksheets found in ${options.uploadedFileName || targetPath}`);
  }
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    workbook.Sheets[firstSheetName],
    { defval: '', raw: false }
  );
  const normalized = normalizeRecords(rawRows);
  const loadTimeMs = Math.round(performance.now() - startTime);

  return {
    result: {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: targetPath,
      status: 'success',
      rowCount: normalized.rows.length,
      loadTimeMs,
      columns: normalized.columns,
      sourceMode: options.sourceMode,
      uploadedFileName: options.uploadedFileName,
    },
    dataset: {
      key: def.key,
      segment: def.segment,
      columns: normalized.columns,
      rows: normalized.rows,
    },
  };
}

async function readSingleSource(def: BuiltInPathFieldDefinition, targetPath: string): Promise<{
  result: FileLoadResult;
  dataset?: CachedSourceDataset;
}> {
  const start = performance.now();

  if (!targetPath) {
    return {
      result: {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'error',
        rowCount: 0,
        loadTimeMs: Math.round(performance.now() - start),
        columns: [],
        error: 'Path is empty. Configure a valid path or URL in Path Settings.',
      },
    };
  }

  try {
    if (def.fileType === 'GOOGLE SHEET - AUTO') {
      const response = await fetch(targetPath, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText} fetching Google Sheet CSV`);
      }
      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      return parseSourceFromBuffer(def, targetPath, buffer, start, { sourceMode: 'url' });
    }

    const resolvedPath = resolveLocalFilePath(targetPath);
    if (fs.existsSync(resolvedPath)) {
      const stat = await fs.promises.stat(resolvedPath);
      if (!stat.isFile()) {
        throw new Error(`Path is not a readable file: ${targetPath}`);
      }
      const fileBuffer = await fs.promises.readFile(resolvedPath);
      return parseSourceFromBuffer(def, targetPath, fileBuffer, start, {
        sourceMode: 'server_disk',
      });
    }

    const override = uploadedFileOverrides[def.key];
    if (override) {
      return parseSourceFromBuffer(def, targetPath, override.buffer, start, {
        sourceMode: 'browser_upload',
        uploadedFileName: override.fileName,
      });
    }

    throw new Error(
      `File not found on server at: ${targetPath} (If running remotely, use "Select Local Folder" or "Browse" in Path Settings to load from your computer)`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read source';
    return {
      result: {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'error',
        rowCount: 0,
        loadTimeMs: Math.round(performance.now() - start),
        columns: [],
        error: message,
      },
    };
  }
}

const PHONE_COLUMN_PATTERN = /^(phone|mobile|contact|number|msisdn|tel|cell|phone_no|mobile_no|contact_no|phone_number|mobile_number|customer_phone|customer_number)$/i;
const PHONE_FUZZY_PATTERN = /(phone|mobile|contact|msisdn|number)/i;

function computeUniqueSystemExcludeNumbers(datasets: CachedSourceDataset[]): number {
  const uniqueNumbers = new Set<string>();

  for (const ds of datasets) {
    if (ds.rows.length === 0 || ds.columns.length === 0) continue;

    let targetCol =
      ds.columns.find((c) => PHONE_COLUMN_PATTERN.test(c.trim())) ||
      ds.columns.find((c) => PHONE_FUZZY_PATTERN.test(c.trim()));

    if (!targetCol) {
      // Heuristic: find column with the highest ratio of numeric phone-like strings
      let bestScore = -1;
      for (const col of ds.columns) {
        let hits = 0;
        const sample = ds.rows.slice(0, 25);
        for (const row of sample) {
          const digits = (row[col] || '').replace(/\D/g, '');
          if (digits.length >= 7 && digits.length <= 15) hits++;
        }
        if (hits > bestScore) {
          bestScore = hits;
          targetCol = col;
        }
      }
      if (bestScore <= 0) {
        targetCol = ds.columns[0];
      }
    }

    const resolvedCol = targetCol ?? ds.columns[0];
    if (!resolvedCol) continue;

    for (const row of ds.rows) {
      const rawVal = (row[resolvedCol] || '').trim();
      if (!rawVal) continue;
      const cleaned = rawVal.replace(/\.0$/, '').trim();
      if (cleaned) {
        uniqueNumbers.add(cleaned);
      }
    }
  }

  return uniqueNumbers.size;
}

const DATE_COL_EXACT = /^(call_date|called_date|date|created_at|call_time|timestamp|call_dt|dt|dial_date|dialed_date|answer_date|answered_date|last_call_date|activity_date|calling_date|date_time|datetime|call_datetime|dial_time|answer_time|dialed_at|answered_at|called_at)$/i;
const DATE_COL_FUZZY = /(date|time|timestamp|created|(?:^|_)dt(?:$|_))/i;
const DATE_NON_CALENDAR_COL = /(status|duration|sec|secs|second|seconds|min|mins|minute|minutes|count|cnt|id|agent|name|remark|remarks|note)/i;
const MONTH_ABBR: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function toIsoDateParts(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function parseCellDateToIso(rawVal: string, preferDmy = false): string | null {
  const s = (rawVal || '').trim();
  if (!s) return null;

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD (optionally followed by time)
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    return toIsoDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // 2. Excel serial date number (approx 2000-2099)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 36526 && serial <= 73050) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const d = new Date(utcMs);
      return toIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
  }

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return null;
  }
  if (/^\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[ap]m)?$/i.test(s)) {
    return null;
  }

  // 3. DD-MMM-YYYY or DD-MMM-YY (e.g. 25-Nov-2026 or 25-Nov-26)
  const monMatch = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2,4})(?:\s.*)?$/.exec(s);
  if (monMatch) {
    const day = Number(monMatch[1]);
    const monKey = monMatch[2].slice(0, 3).toLowerCase();
    const month = MONTH_ABBR[monKey];
    let year = Number(monMatch[3]);
    if (year < 100) year += 2000;
    if (month) return toIsoDateParts(year, month, day);
  }

  // 4. Slash/dash numeric dates: DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY, M/D/YY
  const slashMatch = /^(\d{1,2})([-/])(\d{1,2})\2(\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const sep = slashMatch[2];
    const b = Number(slashMatch[3]);
    const yearStr = slashMatch[4];
    let year = Number(yearStr);
    if (year < 100) year += 2000;
    if (a > 12) {
      return toIsoDateParts(year, b, a);
    }
    if (b > 12) {
      return toIsoDateParts(year, a, b);
    }
    if (preferDmy || (sep === '-' && yearStr.length === 4)) {
      return toIsoDateParts(year, b, a) ?? toIsoDateParts(year, a, b);
    }
    return toIsoDateParts(year, a, b) ?? toIsoDateParts(year, b, a);
  }

  // 5. Fallback Date.parse
  if (/(?:[A-Za-z]{3}|[-/])/.test(s)) {
    const ts = Date.parse(s);
    if (!Number.isNaN(ts)) {
      const d = new Date(ts);
      const hasExplicitTz = /(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})\s*$/i.test(s);
      if (hasExplicitTz) {
        return toIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
      return toIsoDateParts(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
  }
  return null;
}

function detectPhoneColumn(ds: CachedSourceDataset): string | null {
  if (ds.columns.length === 0) return null;
  let targetCol =
    ds.columns.find((c) => PHONE_COLUMN_PATTERN.test(c.trim())) ||
    ds.columns.find((c) => PHONE_FUZZY_PATTERN.test(c.trim()));

  if (!targetCol) {
    let bestScore = -1;
    const sample = ds.rows.slice(0, 30);
    for (const col of ds.columns) {
      let hits = 0;
      for (const row of sample) {
        const digits = (row[col] || '').replace(/\.0+$/, '').replace(/\D/g, '');
        if (digits.length >= 10 && digits.length <= 15) hits++;
      }
      if (hits > bestScore) {
        bestScore = hits;
        targetCol = col;
      }
    }
    if (bestScore <= 0) {
      targetCol = ds.columns[0];
    }
  }
  return targetCol ?? ds.columns[0] ?? null;
}

function detectDateColumn(ds: CachedSourceDataset): string | null {
  if (ds.columns.length === 0) return null;
  const exactCols: string[] = [];
  const fuzzyCols: string[] = [];
  for (const c of ds.columns) {
    const trimmed = c.trim();
    if (!trimmed) continue;
    if (PHONE_COLUMN_PATTERN.test(trimmed) || PHONE_FUZZY_PATTERN.test(trimmed)) continue;
    const norm = trimmed.toLowerCase().replace(/[\s_-]+/g, '_');
    if (DATE_COL_EXACT.test(trimmed) || DATE_COL_EXACT.test(norm)) {
      exactCols.push(c);
    } else if (
      (DATE_COL_FUZZY.test(trimmed) || DATE_COL_FUZZY.test(norm)) &&
      !DATE_NON_CALENDAR_COL.test(norm)
    ) {
      fuzzyCols.push(c);
    }
  }

  const sample = ds.rows.slice(0, 200);
  if (sample.length === 0) {
    return exactCols[0] ?? fuzzyCols[0] ?? null;
  }

  if (exactCols.length > 0) {
    let bestCol: string | null = null;
    let bestHits = 0;
    for (const col of exactCols) {
      let hits = 0;
      for (const row of sample) {
        if (parseCellDateToIso(row[col] || '')) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestCol = col;
      }
    }
    if (bestHits > 0 && bestCol) return bestCol;
  }

  if (fuzzyCols.length > 0) {
    let bestCol: string | null = null;
    let bestHits = 0;
    for (const col of fuzzyCols) {
      let hits = 0;
      for (const row of sample) {
        if (parseCellDateToIso(row[col] || '')) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestCol = col;
      }
    }
    if (bestHits > 0 && bestCol) return bestCol;
  }

  let bestCol: string | null = null;
  let bestHits = 0;
  for (const col of ds.columns) {
    const trimmed = col.trim();
    if (PHONE_COLUMN_PATTERN.test(trimmed) || PHONE_FUZZY_PATTERN.test(trimmed)) continue;
    let hits = 0;
    for (const row of sample) {
      if (parseCellDateToIso(row[col] || '')) hits++;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestCol = col;
    }
  }
  return bestHits > 0 ? bestCol : null;
}

function normalizeMsisdn11(rawVal: string): string {
  const cleaned = (rawVal || '').trim().replace(/\.0+$/, '');
  if (!cleaned) return '';
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('008801') && digits.length === 15 && digits[6] >= '3' && digits[6] <= '9') {
    return '0' + digits.slice(5);
  }
  if (digits.startsWith('8801') && digits.length === 13 && digits[4] >= '3' && digits[4] <= '9') {
    return '0' + digits.slice(3);
  }
  if (digits.startsWith('88001') && digits.length === 14 && digits[5] >= '3' && digits[5] <= '9') {
    return '0' + digits.slice(4);
  }
  if (digits.length === 12 && digits.startsWith('881') && digits[3] >= '3' && digits[3] <= '9') {
    return '0' + digits.slice(2);
  }
  if (digits.length === 10 && digits.startsWith('1') && digits[1] >= '3' && digits[1] <= '9') {
    return '0' + digits;
  }
  if (digits.length === 11 && digits.startsWith('01') && digits[2] >= '3' && digits[2] <= '9') {
    return digits;
  }
  return '';
}

function extractUniqueMsisdns(ds: CachedSourceDataset | undefined): string[] {
  if (!ds || ds.rows.length === 0) return [];
  const phoneCol = detectPhoneColumn(ds);
  if (!phoneCol) return [];
  const seen = new Set<string>();
  for (const row of ds.rows) {
    const normalized = normalizeMsisdn11(row[phoneCol] || '');
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen);
}

function extractNeverAnsMsisdns(ds: CachedSourceDataset | undefined): string[] {
  if (!ds || ds.rows.length === 0) return [];
  const phoneCol = detectPhoneColumn(ds);
  const tpCol = ds.columns.find(
    (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'timeperiod'
  );
  if (!phoneCol || !tpCol) return [];
  const seen = new Set<string>();
  for (const row of ds.rows) {
    const tp = (row[tpCol] || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (tp !== 'neveranswer' && tp !== 'neverans') continue;
    const normalized = normalizeMsisdn11(row[phoneCol] || '');
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen);
}

let cachedMsisdnLists: Partial<Record<MsisdnListId, string[]>> = {};

const DND_EXCLUDE_SPECS: Array<{
  id: MsisdnListId;
  sourceKey: PathKey;
  sourceLabel: string;
}> = [
  { id: 'kam', sourceKey: 'kam', sourceLabel: 'KAM Tagged Customer List.xlsx' },
  { id: 'metabase_dnd', sourceKey: 'metabase_DND', sourceLabel: 'metabase dnd list.xlsx' },
  { id: 'manual_exclude_xlsx', sourceKey: 'manual_exclude_xlsx', sourceLabel: 'Manual Exclude list.xlsx' },
  { id: 'manual_exclude_gsheet', sourceKey: 'manual_exclude', sourceLabel: 'Manual Exclude (Google Sheet)' },
  { id: 'recent_ordered_customer', sourceKey: 'recent_ordered_customer', sourceLabel: 'recent_ordered_customer.xlsx' },
  { id: 'extra_dnd_list_lead', sourceKey: 'extra_dnd_list_lead', sourceLabel: 'extra_dnd_list_lead.xlsx' },
  { id: 'out_of_area', sourceKey: 'out_of_area', sourceLabel: 'Out Of Area & S Manager Customer.xlsx' },
  { id: 'ordered_customer', sourceKey: 'ordered_customer', sourceLabel: 'Partner Ordered Customer list.xlsx' },
];

const LEAD_SOURCE_SPECS: Array<{
  id: MsisdnListId;
  sourceKey: PathKey;
  sourceLabel: string;
}> = [
  { id: 'main_cohort', sourceKey: 'main_cohort', sourceLabel: 'Main Cohort.xlsx' },
  { id: 'second_main_sbu', sourceKey: 'second_main_sbu', sourceLabel: '2nd_Master_SBU.xlsx' },
  { id: 'new_reg', sourceKey: 'new_reg', sourceLabel: 'new_reg.xlsx' },
  { id: 'internal_cold', sourceKey: 'internal_cold_raw', sourceLabel: 'Internal Cold Call Raw.xlsx' },
  { id: 'external_cold', sourceKey: 'external_cold_main_raw', sourceLabel: 'All City Cold.csv' },
  { id: 'plus_45', sourceKey: 'plus_45', sourceLabel: 'plus_45.csv' },
  { id: 'ib_call', sourceKey: 'ib_call', sourceLabel: 'ib_called_non_ordered_lead.csv' },
  { id: 'info_call', sourceKey: 'info_call', sourceLabel: 'info_calls.xlsx' },
];

function computeMsisdnListsPayload(filters: CallDetailsFilterConfig): MsisdnListsResponse {
  const nextLists: Partial<Record<MsisdnListId, string[]>> = {};
  const dndLists: MsisdnListSummary[] = [];

  for (const spec of DND_EXCLUDE_SPECS) {
    const ds = cachedDatasets[spec.sourceKey];
    const list = extractUniqueMsisdns(ds);
    nextLists[spec.id] = list;
    dndLists.push({
      id: spec.id,
      group: 'dnd',
      sourceLabel: spec.sourceLabel,
      rowCount: list.length,
      isLoaded: Boolean(ds),
    });
  }

  const prevDs = cachedDatasets.previous_month;
  const phoneCol = prevDs ? detectPhoneColumn(prevDs) : null;
  const dateCol = prevDs ? detectDateColumn(prevDs) : null;

  const acqDialSet = new Set<string>();
  const acqAnsSet = new Set<string>();
  const retDialSet = new Set<string>();
  const retAnsSet = new Set<string>();

  if (prevDs && phoneCol) {
    for (const row of prevDs.rows) {
      const msisdn = normalizeMsisdn11(row[phoneCol] || '');
      if (!msisdn) continue;
      const status = (row.call_status || '').trim();
      const rowDateIso = dateCol ? parseCellDateToIso(row[dateCol] || '') : null;

      if (status === 'Dialed') {
        const inAcq =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.acquisition.acquisition_dial.startDate &&
            rowDateIso <= filters.acquisition.acquisition_dial.endDate);
        if (inAcq && (!dateCol || rowDateIso)) {
          acqDialSet.add(msisdn);
        }

        const inRet =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.retention.retention_dial.startDate &&
            rowDateIso <= filters.retention.retention_dial.endDate);
        if (inRet && (!dateCol || rowDateIso)) {
          retDialSet.add(msisdn);
        }
      } else if (status === 'Answered') {
        const inAcq =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.acquisition.acquisition_ans.startDate &&
            rowDateIso <= filters.acquisition.acquisition_ans.endDate);
        if (inAcq && (!dateCol || rowDateIso)) {
          acqAnsSet.add(msisdn);
        }

        const inRet =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.retention.retention_ans.startDate &&
            rowDateIso <= filters.retention.retention_ans.endDate);
        if (inRet && (!dateCol || rowDateIso)) {
          retAnsSet.add(msisdn);
        }
      }
    }
  }

  nextLists.acquisition_dial = Array.from(acqDialSet);
  nextLists.acquisition_ans = Array.from(acqAnsSet);
  nextLists.retention_dial = Array.from(retDialSet);
  nextLists.retention_ans = Array.from(retAnsSet);

  const neverAnsDs = cachedDatasets.Shift_Wise_Customer_Status_raw;
  const neverAnsList = extractNeverAnsMsisdns(neverAnsDs);
  nextLists.never_ans_list = neverAnsList;
  dndLists.push({
    id: 'never_ans_list',
    group: 'dnd',
    sourceLabel: 'Shift_Wise_Customer_Status_raw (Time_Period = Never_Answer)',
    rowCount: neverAnsList.length,
    isLoaded: Boolean(neverAnsDs),
  });

  const callSpecs: Array<{ id: MsisdnListId; label: string }> = [
    { id: 'acquisition_dial', label: `Call Details Sheet1 (${filters.acquisition.acquisition_dial.days}d)` },
    { id: 'acquisition_ans', label: `Call Details Sheet2 (${filters.acquisition.acquisition_ans.days}d)` },
    { id: 'retention_dial', label: `Call Details Sheet1 (${filters.retention.retention_dial.days}d)` },
    { id: 'retention_ans', label: `Call Details Sheet2 (${filters.retention.retention_ans.days}d)` },
  ];

  for (const cs of callSpecs) {
    const arr = nextLists[cs.id] ?? [];
    dndLists.push({
      id: cs.id,
      group: 'dnd',
      sourceLabel: cs.label,
      rowCount: arr.length,
      isLoaded: Boolean(prevDs),
    });
  }

  const readyMsisdnLists: MsisdnListSummary[] = [];
  for (const spec of LEAD_SOURCE_SPECS) {
    const ds = cachedDatasets[spec.sourceKey];
    const list = extractUniqueMsisdns(ds);
    nextLists[spec.id] = list;
    readyMsisdnLists.push({
      id: spec.id,
      group: 'ready_msisdn',
      sourceLabel: spec.sourceLabel,
      rowCount: list.length,
      isLoaded: Boolean(ds),
    });
  }

  cachedMsisdnLists = nextLists;

  return {
    dndLists,
    readyMsisdnLists,
    callDetailsLoaded: Boolean(prevDs),
    callDetailsRows: prevDs?.rows.length ?? 0,
    computedAt: new Date().toISOString(),
  };
}

function buildLoadDataPayload(
  paths: PathMap,
  totalDurationMs: number
): LoadDataResponse {
  const files = {} as Record<PathKey, FileLoadResult>;
  const errors: LoadDataResponse['errors'] = [];

  for (const def of PATH_DEFINITIONS) {
    const existing = lastFileResults[def.key];
    if (existing) {
      files[def.key] = existing;
    } else {
      files[def.key] = {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: paths[def.key],
        status: 'error',
        rowCount: 0,
        loadTimeMs: 0,
        columns: [],
        error: `Not loaded yet (${paths[def.key]})`,
      };
    }

    if (files[def.key].status === 'error') {
      errors.push({
        key: def.key,
        segment: def.segment,
        path: files[def.key].path,
        message: files[def.key].error || 'Unknown read error',
      });
    }
  }

  const retentionRawCount = files.main_cohort.rowCount + files.second_main_sbu.rowCount;
  const acquisitionRawTotal =
    files.new_reg.rowCount +
    files.internal_cold_raw.rowCount +
    files.external_cold_main_raw.rowCount +
    files.plus_45.rowCount +
    files.ib_call.rowCount +
    files.info_call.rowCount;

  const systemExcludeDatasets = PATH_DEFINITIONS.filter((d) => d.segment === 'system_excludes')
    .map((d) => cachedDatasets[d.key])
    .filter((d): d is CachedSourceDataset => Boolean(d));

  const systemExcludeRawTotal = PATH_DEFINITIONS.filter((d) => d.segment === 'system_excludes')
    .reduce((sum, d) => sum + files[d.key].rowCount, 0);

  const systemExcludeUniqueCount = computeUniqueSystemExcludeNumbers(systemExcludeDatasets);

  const previousMonthDialedCount = files.previous_month.dialedCount ?? 0;
  const previousMonthAnsweredCount = files.previous_month.answeredCount ?? 0;
  const previousMonthTotalCount = files.previous_month.rowCount;

  const acquisitionExcludeTotal =
    files.ordered_customer.rowCount + files.out_of_area.rowCount;

  const totalLoadedRows =
    retentionRawCount + acquisitionRawTotal + previousMonthTotalCount;
  const totalExcludedRows = systemExcludeRawTotal + acquisitionExcludeTotal;

  const readableFilesCount = Object.values(files).filter((f) => f.status === 'success').length;
  const missingFilesCount = Object.values(files).filter((f) => f.status === 'error').length;

  const summary: DashboardSummary = {
    retentionRawCount,
    acquisitionRawTotal,
    systemExcludeUniqueCount,
    systemExcludeRawTotal,
    previousMonthDialedCount,
    previousMonthAnsweredCount,
    previousMonthTotalCount,
    acquisitionExcludeTotal,
    totalLoadedRows,
    totalExcludedRows,
    readableFilesCount,
    missingFilesCount,
    totalFilesCount: PATH_DEFINITIONS.length,
    lastRunAt: new Date().toISOString(),
    totalDurationMs,
  };

  return {
    summary,
    files,
    errors,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/config', async (_req, res) => {
    const config = await readFullConfigFile();
    res.json(config);
  });

  app.post('/api/config', async (req, res) => {
    const payload = await runConfigMutation(async () => {
      const existing = await readFullConfigFile();
      const incomingPaths =
        req.body?.paths !== undefined
          ? req.body.paths
          : req.body?.customPaths === undefined &&
            req.body?.dndMappings === undefined &&
            req.body?.callDetailsFilters === undefined &&
            req.body?.selectedLeadCounts === undefined &&
            req.body?.finalLeadColumns === undefined &&
            req.body?.listColumnMappings === undefined
          ? req.body
          : undefined;
      const nextPaths = incomingPaths ? sanitizePaths(incomingPaths) : existing.paths;
      const nextCustomPaths =
        req.body?.customPaths !== undefined
          ? sanitizeCustomPaths(req.body.customPaths) ?? []
          : existing.customPaths;
      const nextDndMappings =
        req.body?.dndMappings !== undefined
          ? sanitizeDndMappings(req.body.dndMappings) ?? {}
          : existing.dndMappings;
      const nextCallFilters =
        req.body?.callDetailsFilters !== undefined
          ? sanitizeCallDetailsFilters(req.body.callDetailsFilters) ?? existing.callDetailsFilters
          : existing.callDetailsFilters;
      const nextSelectedLeadCounts =
        req.body?.selectedLeadCounts !== undefined
          ? sanitizeSelectedLeadCounts(req.body.selectedLeadCounts) ?? {}
          : existing.selectedLeadCounts;
      const nextFinalLeadColumns =
        req.body?.finalLeadColumns !== undefined
          ? sanitizeFinalLeadColumns(req.body.finalLeadColumns) ?? []
          : existing.finalLeadColumns;
      const nextListColumnMappings =
        req.body?.listColumnMappings !== undefined
          ? sanitizeListColumnMappings(req.body.listColumnMappings) ?? {}
          : existing.listColumnMappings;

      const nextPayload: FullConfigFileData = {
        paths: nextPaths,
        customPaths: nextCustomPaths,
        dndMappings: nextDndMappings,
        ...(nextCallFilters ? { callDetailsFilters: nextCallFilters } : {}),
        ...(nextSelectedLeadCounts ? { selectedLeadCounts: nextSelectedLeadCounts } : {}),
        ...(nextFinalLeadColumns ? { finalLeadColumns: nextFinalLeadColumns } : {}),
        ...(nextListColumnMappings ? { listColumnMappings: nextListColumnMappings } : {}),
      };
      await writeFullConfigFile(nextPayload);
      return nextPayload;
    });
    res.json(payload);
  });

  const pendingChunks = new Map<string, { chunks: Buffer[]; totalChunks: number; createdAt: number }>();

  app.post('/api/reset-batch', async (req, res) => {
    const incomingPaths = req.body?.paths ?? req.body;
    const selectedKeysRaw = Array.isArray(req.body?.selectedKeys)
      ? (req.body.selectedKeys as PathKey[])
      : [];
    const selectedSet = new Set<PathKey>(selectedKeysRaw);
    const paths = incomingPaths ? sanitizePaths(incomingPaths) : await readConfigFile();
    await writeConfigFile(paths);

    cachedDatasets = {};
    lastFileResults = {};
    cachedMsisdnLists = {};
    pendingChunks.clear();
    for (const def of PATH_DEFINITIONS) {
      if (!selectedSet.has(def.key)) {
        lastFileResults[def.key] = {
          key: def.key,
          segment: def.segment,
          fileType: def.fileType,
          path: paths[def.key],
          status: 'skipped',
          rowCount: 0,
          loadTimeMs: 0,
          columns: [],
        };
      }
    }
    res.json({ ok: true });
  });

  app.post(
    '/api/upload-chunk',
    express.raw({ type: 'application/octet-stream', limit: '16mb' }),
    (req, res) => {
      const uploadId = String(req.query.uploadId || '');
      const chunkIndex = Number(req.query.chunkIndex);
      const totalChunks = Number(req.query.totalChunks);

      if (!uploadId || Number.isNaN(chunkIndex) || Number.isNaN(totalChunks) || totalChunks < 1) {
        res.status(400).json({ error: 'Invalid chunk upload parameters.' });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Chunk body must be binary.' });
        return;
      }

      let entry = pendingChunks.get(uploadId);
      if (!entry) {
        entry = {
          chunks: new Array<Buffer>(totalChunks),
          totalChunks,
          createdAt: Date.now(),
        };
        pendingChunks.set(uploadId, entry);
      }
      entry.chunks[chunkIndex] = req.body;
      res.json({ ok: true, chunkIndex });
    }
  );

  app.post('/api/upload-commit', async (req, res) => {
    const start = performance.now();
    const uploadId = String(req.body?.uploadId || '');
    const key = req.body?.key as PathKey;
    const fileName = String(req.body?.fileName || 'uploaded_file');

    const def = PATH_DEFINITIONS.find((d) => d.key === key);
    if (!def) {
      pendingChunks.delete(uploadId);
      res.status(400).json({ error: `Unknown source key: ${String(key)}` });
      return;
    }

    const entry = pendingChunks.get(uploadId);
    pendingChunks.delete(uploadId);

    if (!entry || entry.chunks.some((c) => !Buffer.isBuffer(c))) {
      res.status(400).json({ error: `Incomplete file upload chunks for ${fileName}.` });
      return;
    }

    const fullBuffer = Buffer.concat(entry.chunks);
    const paths = await readConfigFile();

    try {
      const parsed = parseSourceFromBuffer(def, paths[key], fullBuffer, start, {
        sourceMode: 'browser_upload',
        uploadedFileName: fileName,
      });
      cachedDatasets[key] = parsed.dataset;
      lastFileResults[key] = parsed.result;
      const payload = buildLoadDataPayload(paths, Math.round(performance.now() - start));
      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : `Failed to parse ${fileName}`;
      lastFileResults[key] = {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: paths[key],
        status: 'error',
        rowCount: 0,
        loadTimeMs: Math.round(performance.now() - start),
        columns: [],
        error: message,
        sourceMode: 'browser_upload',
        uploadedFileName: fileName,
      };
      const payload = buildLoadDataPayload(paths, Math.round(performance.now() - start));
      res.status(400).json({ error: message, ...payload });
    }
  });

  app.post('/api/process-single', async (req, res) => {
    const start = performance.now();
    const key = req.body?.key as PathKey;
    const incomingPaths = req.body?.paths;
    const paths = incomingPaths ? sanitizePaths(incomingPaths) : await readConfigFile();

    const def = PATH_DEFINITIONS.find((d) => d.key === key);
    if (!def) {
      res.status(400).json({ error: `Unknown source key: ${String(key)}` });
      return;
    }

    const outcome = await readSingleSource(def, paths[def.key]);
    lastFileResults[key] = outcome.result;
    if (outcome.dataset) {
      cachedDatasets[key] = outcome.dataset;
    }

    const payload = buildLoadDataPayload(paths, Math.round(performance.now() - start));
    if (outcome.result.status === 'error') {
      res.status(400).json({ error: outcome.result.error, ...payload });
      return;
    }
    res.json(payload);
  });

  app.post(
    '/api/upload-source',
    express.raw({ type: 'application/octet-stream', limit: '250mb' }),
    async (req, res) => {
      const start = performance.now();
      const key = req.query.key as PathKey;
      const fileName = (req.query.fileName as string) || 'uploaded_file';

      const def = PATH_DEFINITIONS.find((d) => d.key === key);
      if (!def) {
        res.status(400).json({ error: `Unknown source key: ${String(key)}` });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Uploaded file buffer is empty.' });
        return;
      }

      const paths = await readConfigFile();
      try {
        uploadedFileOverrides[key] = {
          buffer: req.body,
          fileName,
          pathAtUpload: paths[key],
        };
        const parsed = parseSourceFromBuffer(def, paths[key], req.body, start, {
          sourceMode: 'browser_upload',
          uploadedFileName: fileName,
        });
        cachedDatasets[key] = parsed.dataset;
        lastFileResults[key] = parsed.result;
        const payload = buildLoadDataPayload(paths, Math.round(performance.now() - start));
        res.json(payload);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to parse uploaded file';
        lastFileResults[key] = {
          key: def.key,
          segment: def.segment,
          fileType: def.fileType,
          path: paths[key],
          status: 'error',
          rowCount: 0,
          loadTimeMs: Math.round(performance.now() - start),
          columns: [],
          error: message,
          sourceMode: 'browser_upload',
          uploadedFileName: fileName,
        };
        const payload = buildLoadDataPayload(paths, Math.round(performance.now() - start));
        res.status(400).json({ error: message, ...payload });
      }
    }
  );

  app.post('/api/load-data', async (req, res) => {
    const runStart = performance.now();
    const incomingPaths = req.body?.paths ?? req.body;
    const selectedKeysRaw = Array.isArray(req.body?.selectedKeys)
      ? (req.body.selectedKeys as PathKey[])
      : null;
    const selectedSet = selectedKeysRaw ? new Set<PathKey>(selectedKeysRaw) : null;

    const paths = incomingPaths ? sanitizePaths(incomingPaths) : await readConfigFile();
    await writeConfigFile(paths);

    const results = await Promise.all(
      PATH_DEFINITIONS.map(async (def) => {
        if (selectedSet && !selectedSet.has(def.key)) {
          return {
            result: {
              key: def.key,
              segment: def.segment,
              fileType: def.fileType,
              path: paths[def.key],
              status: 'skipped' as const,
              rowCount: 0,
              loadTimeMs: 0,
              columns: [],
            },
          };
        }
        return readSingleSource(def, paths[def.key]);
      })
    );

    const nextCache: Partial<Record<PathKey, CachedSourceDataset>> = {};
    const nextResults: Partial<Record<PathKey, FileLoadResult>> = {};

    for (const item of results) {
      const k = item.result.key as PathKey;
      nextResults[k] = item.result;
      if ('dataset' in item && item.dataset) {
        nextCache[k] = item.dataset;
      }
    }

    cachedDatasets = nextCache;
    lastFileResults = nextResults;

    const payload = buildLoadDataPayload(paths, Math.round(performance.now() - runStart));
    res.json(payload);
  });

  app.get('/api/preview', (req, res) => {
    const segment = (req.query.segment as SegmentId) || 'retention_raw';
    const sourceKey = (req.query.sourceKey as string) || 'all';
    const callStatus = (req.query.callStatus as 'all' | 'Dialed' | 'Answered') || 'all';
    const search = ((req.query.search as string) || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize) || 50));

    const segmentDefs = PATH_DEFINITIONS.filter((d) => d.segment === segment);
    const activeDefs =
      sourceKey === 'all' ? segmentDefs : segmentDefs.filter((d) => d.key === sourceKey);

    const colSet = new Set<string>();
    const includeSourceColumn = sourceKey === 'all' && activeDefs.length > 1;
    if (includeSourceColumn) {
      colSet.add('_source_file');
    }

    let combinedRows: Array<Record<string, string>> = [];

    for (const def of activeDefs) {
      const ds = cachedDatasets[def.key];
      if (!ds) continue;
      for (const col of ds.columns) {
        colSet.add(col);
      }
      for (const row of ds.rows) {
        combinedRows.push(includeSourceColumn ? { _source_file: def.key, ...row } : row);
      }
    }

    const totalRows = combinedRows.length;

    if (segment === 'previous_month' && callStatus !== 'all') {
      combinedRows = combinedRows.filter((row) => row.call_status === callStatus);
    }

    if (search) {
      combinedRows = combinedRows.filter((row) =>
        Object.values(row).some((v) => v.toLowerCase().includes(search))
      );
    }

    const filteredRows = combinedRows.length;
    const totalPages = Math.max(1, Math.ceil(filteredRows / pageSize));
    const safePage = Math.min(page, totalPages);
    const startIdx = (safePage - 1) * pageSize;
    const pagedRows = combinedRows.slice(startIdx, startIdx + pageSize);

    const response: PaginatedPreviewResponse = {
      segment,
      sourceKey,
      callStatus,
      search,
      page: safePage,
      pageSize,
      totalRows,
      filteredRows,
      totalPages,
      columns: Array.from(colSet),
      rows: pagedRows,
    };

    res.json(response);
  });

  app.post('/api/msisdn-lists', (req, res) => {
    const now = new Date();
    const toLocalIso = (dt: Date) =>
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const today = toLocalIso(now);
    const defaultRule = (days: number) => {
      const startDt = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - days * 86400000);
      const startIso = `${startDt.getUTCFullYear()}-${String(startDt.getUTCMonth() + 1).padStart(2, '0')}-${String(startDt.getUTCDate()).padStart(2, '0')}`;
      return {
        days,
        endDate: today,
        startDate: startIso,
        isCustomEndDate: false,
      };
    };
    const rawIncoming = (req.body?.filters ?? req.body ?? {}) as Record<string, unknown>;
    const sanitized = sanitizeCallDetailsFilters(rawIncoming);
    const acqRaw = (rawIncoming.acquisition ?? {}) as Record<string, unknown>;
    const retRaw = (rawIncoming.retention ?? {}) as Record<string, unknown>;
    const filters: CallDetailsFilterConfig = sanitized ?? {
      acquisition: {
        acquisition_dial:
          (acqRaw.acquisition_dial as CallDetailsFilterConfig['acquisition']['acquisition_dial']) ??
          defaultRule(14),
        acquisition_ans:
          (acqRaw.acquisition_ans as CallDetailsFilterConfig['acquisition']['acquisition_ans']) ??
          defaultRule(30),
      },
      retention: {
        retention_dial:
          ((retRaw.retention_dial ?? retRaw.dial) as CallDetailsFilterConfig['retention']['retention_dial']) ??
          defaultRule(7),
        retention_ans:
          ((retRaw.retention_ans ?? retRaw.answer) as CallDetailsFilterConfig['retention']['retention_ans']) ??
          defaultRule(45),
      },
    };
    const payload = computeMsisdnListsPayload(filters);
    res.json(payload);
  });

  app.get('/api/msisdn-list/preview', (req, res) => {
    const listId = (req.query.listId as MsisdnListId) || 'main_cohort';
    const search = ((req.query.search as string) || '').trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize) || 50));

    const sourceArr = cachedMsisdnLists[listId] ?? [];
    const totalCount = sourceArr.length;
    const filtered = search
      ? sourceArr.filter((num) => num.includes(search))
      : sourceArr;
    const filteredCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
    const safePage = Math.min(page, totalPages);
    const startIdx = (safePage - 1) * pageSize;

    const response: MsisdnPreviewResponse = {
      listId,
      page: safePage,
      pageSize,
      totalCount,
      filteredCount,
      totalPages,
      items: filtered.slice(startIdx, startIdx + pageSize),
    };
    res.json(response);
  });

  app.get('/api/msisdn-list/export', (req, res) => {
    const listId = (req.query.listId as MsisdnListId) || 'main_cohort';
    const format = ((req.query.format as string) || 'json').toLowerCase();
    const sourceArr = cachedMsisdnLists[listId] ?? [];

    if (format === 'txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${listId}.txt"`);
      res.send(sourceArr.join('\n'));
      return;
    }
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${listId}.csv"`);
      res.send(['MSISDN', ...sourceArr].join('\n'));
      return;
    }
    res.json({ listId, count: sourceArr.length, msisdns: sourceArr });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'));

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Telesales Lead Engine server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
