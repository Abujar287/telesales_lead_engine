import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import type {
  CallDetailsFilterConfig,
  ClmMappingId,
  ClmMappingSummary,
  CustomPathDefinition,
  DatasetPreviewResponse,
  DndListId,
  FileLoadResult,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ListColumnMappingMap,
  MsisdnListId,
  MsisdnListSummary,
  MsisdnListsResponse,
  MsisdnPreviewResponse,
  OrderedCustomerSummaryData,
  OrderedCustomerSummaryRow,
  PathFieldDefinition,
  PathKey,
  ReadyLeadListId,
  ReadyLeadSummary,
  ReadyMsisdnListId,
  RetentionClmBucketId,
  RetentionClmSummary,
  SegmentId,
  SelectedLeadCountMap,
} from '../types';
import {
  AUTO_EXTRA_LEAD_COLUMNS,
  canonicalizeDndId,
  CLM_MAPPING_DEFINITIONS,
  DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST,
  getClmMappingForSubLead,
  READY_LEAD_DEFINITIONS,
  RETENTION_CLM_DEFINITIONS,
  STANDARD_LEAD_COLUMNS,
  ZERO_SERVED_CLM_DEFINITIONS,
} from './defaultPaths';

export interface CachedSourceDataset {
  key: string;
  segment: SegmentId;
  columns: string[];
  rowTuples: string[][];
}

export interface CachedLeadDataset {
  id: ReadyLeadListId;
  columns: string[];
  rowTuples: string[][];
  rowMsisdns: string[];
  rowBucketCodes?: Uint8Array;
}

import type {
  WorkerOutboundMessage,
  WorkerPrecomputedCallRecord,
  WorkerRequest,
} from './parseWorker';
import {
  RETENTION_CLM_LIST_IDS,
  createDateParserWithCache,
  detectDateColumnFromTuples,
  detectPhoneColumnFromTuples,
  extractYearFromDateOrYear,
  filterRowTuplesByValidMsisdn,
  getRetentionClmBucketIndex,
  inferDateOrderFromTuples,
  normalizeMsisdn11,
  parseCellDateToIso,
  parseLastServedYear,
} from './msisdnUtils';
import {
  computeDndPriorityWithGetter,
  type DndPriorityResult,
} from './dndPriority';

export type ProgressCallback = (
  pct: number,
  stageLabel?: string,
  completedSteps?: number
) => void;

export function getTotalStepsForPathKey(key: string, isGoogleSheet: boolean): number {
  if (isGoogleSheet) return 3;
  if (
    key === 'main_cohort' ||
    key === 'internal_cold_raw' ||
    key === 'external_cold_main_raw' ||
    key === 'previous_month'
  ) {
    return 4;
  }
  return 1;
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && (err.name === 'AbortError' || err.message === 'Cancelled')) {
    return true;
  }
  return false;
}

type PreParsedCallRecord = WorkerPrecomputedCallRecord;

interface FilteredLeadEntry {
  columns: string[];
  rowTuples: string[][];
  indices: Int32Array | null;
  rawCount: number;
  excludedCount: number;
}

interface LeftJoinLookupIndex {
  datasetRef: CachedSourceDataset;
  columns: string[];
  colIndices: number[];
  msisdnToRowIdx: Map<string, number>;
}

let cachedDatasets: Record<string, CachedSourceDataset | undefined> = {};
let cachedMsisdnLists: Partial<Record<MsisdnListId, string[]>> = {};
let cachedMsisdnSets: Partial<Record<MsisdnListId, Set<string>>> = {};
let cachedStaticMsisdnLists: Partial<Record<MsisdnListId, string[]>> = {};
let cachedStaticMsisdnSets: Partial<Record<MsisdnListId, Set<string>>> = {};
let cachedCallRecords: PreParsedCallRecord[] | null = null;
let cachedCallHasDateCol = false;
let cachedFilterCache: { key: string; response: MsisdnListsResponse } | null = null;
let cachedLeadDatasets: Partial<Record<ReadyLeadListId, CachedLeadDataset>> = {};
let cachedLeftJoinIndexes: {
  second_main_sbu?: LeftJoinLookupIndex;
  shift_wise?: LeftJoinLookupIndex;
} = {};
let cachedLeadCountsCache = new Map<
  string,
  { rawCount: number; rowCount: number; excludedCount: number }
>();
let cachedLeadFilteredRowsCache = new Map<string, FilteredLeadEntry>();
let cachedRetentionClmCountsCache = new Map<string, number[]>();
let datasetEpoch = 0;
let cachedOrderedSummary: { epoch: number; data: OrderedCustomerSummaryData } | null = null;
let cachedDndPriority: { key: string; data: DndPriorityResult } | null = null;
let cachedFinalLeadCombinedMap = new Map<string, FinalLeadCombinedResult>();
let lastKnownCustomPaths: CustomPathDefinition[] = [];

export function resetClientDatasets(): void {
  cachedDatasets = {};
  cachedMsisdnLists = {};
  cachedMsisdnSets = {};
  cachedStaticMsisdnLists = {};
  cachedStaticMsisdnSets = {};
  cachedCallRecords = null;
  cachedCallHasDateCol = false;
  cachedFilterCache = null;
  cachedLeadDatasets = {};
  cachedLeftJoinIndexes = {};
  cachedLeadCountsCache.clear();
  cachedLeadFilteredRowsCache.clear();
  cachedRetentionClmCountsCache.clear();
  cachedOrderedSummary = null;
  cachedDndPriority = null;
  cachedFinalLeadCombinedMap.clear();
  lastKnownCustomPaths = [];
  datasetEpoch++;
}

function roundDecimalPct(val: number): number {
  const clamped = Math.max(0, Math.min(100, val));
  return Math.round(clamped * 10) / 10;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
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

function formatLocalDateFallback(d: Date): string {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(day)) return '';
  return `${y}-${m < 10 ? '0' + m : m}-${day < 10 ? '0' + day : day}`;
}

function normalizeCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') {
    if (Number.isNaN(val)) return '';
    return String(val);
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val instanceof Date) return formatLocalDateFallback(val);
  return String(val).trim();
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

async function normalizeRecordsToTuplesIncremental(
  rawRows: Array<Record<string, unknown>>,
  startPct: number,
  endPct: number,
  onProgress?: ProgressCallback,
  stageLabel?: string,
  fixedColumns?: Array<{ name: string; value: string }>,
  forcePlus45?: boolean
): Promise<{
  columns: string[];
  rowTuples: string[][];
}> {
  const colSet = new Set<string>();
  const sampleLimit = Math.min(rawRows.length, 500);
  for (let i = 0; i < sampleLimit; i++) {
    for (const key of Object.keys(rawRows[i])) {
      if (key) colSet.add(key);
    }
  }
  for (let i = sampleLimit; i < rawRows.length; i++) {
    for (const key of Object.keys(rawRows[i])) {
      if (key && !colSet.has(key)) colSet.add(key);
    }
  }
  let effectiveRows = rawRows;
  if (forcePlus45) {
    let sourceClmKey: string | null = null;
    for (const existing of Array.from(colSet)) {
      const lower = existing.trim().toLowerCase();
      if (lower === 'clm_mapping') {
        sourceClmKey = existing;
        break;
      }
      if (!sourceClmKey && lower.replace(/[\s_-]+/g, '') === 'clmmapping') {
        sourceClmKey = existing;
      }
    }
    if (sourceClmKey) {
      const keyToCheck = sourceClmKey;
      effectiveRows = rawRows.filter(
        (raw) => normalizeCellValue(raw[keyToCheck]).trim().toLowerCase() === 'plus_80_sec_lead'
      );
    } else {
      effectiveRows = [];
    }
    for (const existing of Array.from(colSet)) {
      const lower = existing.trim().toLowerCase();
      const norm = lower.replace(/[\s_-]+/g, '');
      if (lower === 'clm_mapping' || lower === 'lead_mapping' || norm === 'clmmapping') {
        colSet.delete(existing);
      }
    }
    colSet.add('lead_mapping');
  }
  if (fixedColumns) {
    for (const fc of fixedColumns) {
      colSet.add(fc.name);
    }
  }

  const columns = Array.from(colSet);
  const total = effectiveRows.length;
  if (total === 0) {
    onProgress?.(roundDecimalPct(endPct), stageLabel);
    return { columns, rowTuples: [] };
  }

  const clmIdx = forcePlus45 ? columns.indexOf('lead_mapping') : -1;
  const fixedPairs = (fixedColumns ?? []).map((fc) => ({
    idx: columns.indexOf(fc.name),
    value: fc.value,
  }));

  const rowTuples: string[][] = new Array(total);
  const tickCount = Math.min(25, Math.max(1, Math.ceil(total / 2500)));
  const batchSize = Math.max(1, Math.ceil(total / tickCount));

  for (let startIdx = 0; startIdx < total; startIdx += batchSize) {
    const endIdx = Math.min(total, startIdx + batchSize);
    for (let i = startIdx; i < endIdx; i++) {
      const raw = effectiveRows[i];
      const tuple = new Array<string>(columns.length);
      for (let c = 0; c < columns.length; c++) {
        tuple[c] = normalizeCellValue(raw[columns[c]]);
      }
      if (clmIdx >= 0) {
        tuple[clmIdx] = 'plus_80_sec_lead';
      }
      for (let f = 0; f < fixedPairs.length; f++) {
        if (fixedPairs[f].idx >= 0) {
          tuple[fixedPairs[f].idx] = fixedPairs[f].value;
        }
      }
      rowTuples[i] = tuple;
    }

    const ratio = endIdx / total;
    const pct = roundDecimalPct(startPct + ratio * (endPct - startPct));
    onProgress?.(pct, stageLabel);
    await nextFrame();
  }

  return { columns, rowTuples };
}

async function readFileBytesFast(
  file: File,
  onProgress?: ProgressCallback,
  stageLabel = 'Reading file',
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
  onProgress?.(5, stageLabel);
  const buf = await file.arrayBuffer();
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
  onProgress?.(30, stageLabel);
  return new Uint8Array(buf);
}

function parseCsvRawWithPapa(
  rawText: string,
  options: { autoSep: boolean }
): { rawRows: Array<Record<string, unknown>>; detectedSeparator: string } {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) {
    return { rawRows: [], detectedSeparator: ',' };
  }

  const detected = options.autoSep ? detectDelimiter(text) : ',';
  let parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    delimiter: detected,
    transformHeader: (header) => header.trim(),
  });

  if (
    (!parsed.data || parsed.data.length === 0 || (parsed.meta.fields?.length ?? 0) <= 1) &&
    detected !== ','
  ) {
    const retry = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      delimitersToGuess: [',', ';', '\t', '|'],
      transformHeader: (header) => header.trim(),
    });
    if ((retry.meta.fields?.length ?? 0) >= (parsed.meta.fields?.length ?? 0)) {
      parsed = retry;
    }
  }

  return {
    rawRows: Array.isArray(parsed.data) ? parsed.data : [],
    detectedSeparator: parsed.meta?.delimiter || detected,
  };
}

function canonicalizePlus45Dataset(dataset: CachedSourceDataset): CachedSourceDataset {
  const keepIndices: number[] = [];
  const filteredCols: string[] = [];
  let sourceClmIdx = -1;
  let sourceClmExact = false;

  for (let c = 0; c < dataset.columns.length; c++) {
    const lower = dataset.columns[c].trim().toLowerCase();
    const norm = lower.replace(/[\s_-]+/g, '');
    if (lower === 'clm_mapping') {
      sourceClmIdx = c;
      sourceClmExact = true;
    } else if (!sourceClmExact && norm === 'clmmapping' && sourceClmIdx < 0) {
      sourceClmIdx = c;
    }
    if (lower !== 'clm_mapping' && lower !== 'lead_mapping' && norm !== 'clmmapping') {
      keepIndices.push(c);
      filteredCols.push(dataset.columns[c]);
    }
  }
  const columns = [...filteredCols, 'lead_mapping'];
  const rowTuples: string[][] = [];
  if (sourceClmIdx >= 0) {
    for (let r = 0; r < dataset.rowTuples.length; r++) {
      const src = dataset.rowTuples[r];
      const clmVal = (src[sourceClmIdx] || '').trim().toLowerCase();
      if (clmVal !== 'plus_80_sec_lead') continue;
      const next = new Array<string>(columns.length);
      for (let k = 0; k < keepIndices.length; k++) {
        next[k] = src[keepIndices[k]] ?? '';
      }
      next[columns.length - 1] = 'plus_80_sec_lead';
      rowTuples.push(next);
    }
  }

  return {
    ...dataset,
    columns,
    rowTuples,
  };
}

function extractRowNormalizedMsisdns(
  columns: string[],
  rowTuples: string[][],
): string[] {
  if (rowTuples.length === 0 || columns.length === 0) return [];
  const phoneColIdx = detectPhoneColumnFromTuples(columns, rowTuples);
  if (phoneColIdx < 0) return new Array(rowTuples.length).fill('');
  const out = new Array<string>(rowTuples.length);
  for (let i = 0; i < rowTuples.length; i++) {
    out[i] = normalizeMsisdn11(rowTuples[i]?.[phoneColIdx] || '');
  }
  return out;
}

interface PrecomputedWorkerData {
  rowMsisdns?: string[];
  uniqueMsisdns?: string[];
  callRecords?: PreParsedCallRecord[];
  callHasDateCol?: boolean;
  zeroServedMask?: Uint8Array;
  mainCohortBucketCodes?: Uint8Array;
  mainCohortClmApplied?: boolean;
  neverAnsMsisdns?: string[];
  plus45Canonicalized?: boolean;
}

function buildNormColMap(columns: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < columns.length; i++) {
    const norm = columns[i].trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (norm && !map.has(norm)) map.set(norm, i);
  }
  return map;
}

function ensureLeadMappingCol(dataset: CachedSourceDataset): {
  columns: string[];
  clmColIdx: number;
} {
  let columns = dataset.columns;
  let clmColIdx = columns.findIndex((c) => c.trim().toLowerCase() === 'lead_mapping');
  if (clmColIdx < 0) {
    clmColIdx = columns.findIndex((c) => c.trim().toLowerCase() === 'clm_mapping');
    if (clmColIdx >= 0) {
      columns = [...columns];
      columns[clmColIdx] = 'lead_mapping';
      dataset.columns = columns;
    }
  }
  if (clmColIdx < 0) {
    columns = [...columns, 'lead_mapping'];
    clmColIdx = columns.length - 1;
    dataset.columns = columns;
  }
  return { columns, clmColIdx };
}

function applyPostProcessingRules(
  def: PathFieldDefinition,
  rawDataset: CachedSourceDataset,
  precomputed?: PrecomputedWorkerData
): CachedSourceDataset {
  const dataset =
    def.key === 'plus_45' && !precomputed?.plus45Canonicalized
      ? canonicalizePlus45Dataset(rawDataset)
      : rawDataset;

  cachedDatasets[def.key] = dataset;
  const keyLower = def.key.toLowerCase();
  if (keyLower === 'second_main_sbu') {
    delete cachedLeftJoinIndexes.second_main_sbu;
  } else if (
    keyLower === 'shift_wise_customer_status_raw' ||
    keyLower === 'call_mapping_data'
  ) {
    delete cachedLeftJoinIndexes.shift_wise;
  }
  cachedFilterCache = null;
  cachedLeadCountsCache.clear();
  cachedLeadFilteredRowsCache.clear();
  cachedRetentionClmCountsCache.clear();
  cachedOrderedSummary = null;
  cachedDndPriority = null;
  cachedFinalLeadCombinedMap.clear();
  datasetEpoch++;

  // Pre-index MSISDN sets once during processing so Page 2 switches in <1ms
  if (def.key === 'previous_month') {
    if (precomputed?.callRecords !== undefined) {
      cachedCallHasDateCol = Boolean(precomputed.callHasDateCol);
      cachedCallRecords = precomputed.callRecords;
    } else {
      const phoneColIdx = detectPhoneColumn(dataset);
      const dateColIdx = detectDateColumn(dataset);
      const statusColIdx = dataset.columns.indexOf('call_status');
      cachedCallHasDateCol = dateColIdx >= 0;
      const preferDmy =
        dateColIdx >= 0
          ? inferDateOrderFromTuples(dataset.columns, dataset.rowTuples, dateColIdx)
          : false;
      const parseDate = dateColIdx >= 0 ? createDateParserWithCache(preferDmy) : null;
      let dialedHasDates = false;
      let answeredHasDates = false;
      const records: PreParsedCallRecord[] = [];
      if (phoneColIdx >= 0 && statusColIdx >= 0) {
        for (let i = 0; i < dataset.rowTuples.length; i++) {
          const tuple = dataset.rowTuples[i];
          const msisdn = normalizeMsisdn11(tuple[phoneColIdx] || '');
          if (!msisdn) continue;
          const status = (tuple[statusColIdx] || '').trim();
          if (status !== 'Dialed' && status !== 'Answered') continue;
          const dateIso =
            dateColIdx >= 0 && parseDate ? parseDate(tuple[dateColIdx] || '') : null;
          if (dateIso) {
            if (status === 'Dialed') dialedHasDates = true;
            else answeredHasDates = true;
          }
          records.push({ msisdn, status, dateIso });
        }
      }
      if (dateColIdx >= 0 && dialedHasDates !== answeredHasDates) {
        for (let i = 0; i < records.length; i++) {
          const r = records[i];
          r.hasDateCol = r.status === 'Dialed' ? dialedHasDates : answeredHasDates;
        }
      }
      cachedCallRecords = records;
    }
  } else if (
    def.key === 'Shift_Wise_Customer_Status_raw' ||
    def.key.toLowerCase() === 'shift_wise_customer_status_raw' ||
    def.key.toLowerCase() === 'call_mapping_data'
  ) {
    const list = precomputed?.neverAnsMsisdns ?? extractNeverAnsMsisdns(dataset);
    cachedStaticMsisdnLists.never_ans_list = list;
    cachedStaticMsisdnSets.never_ans_list = new Set(list);
  } else {
    const dndSpec = DND_EXCLUDE_SPECS.find((s) => s.sourceKey === def.key);
    if (dndSpec) {
      const list = precomputed?.uniqueMsisdns ?? extractUniqueMsisdns(dataset);
      cachedStaticMsisdnLists[dndSpec.id] = list;
      cachedStaticMsisdnSets[dndSpec.id] = new Set(list);
    }
    const leadSpec = LEAD_SOURCE_SPECS.find((s) => s.sourceKey === def.key);
    if (leadSpec) {
      const list = precomputed?.uniqueMsisdns ?? extractUniqueMsisdns(dataset);
      cachedStaticMsisdnLists[leadSpec.id] = list;
      cachedStaticMsisdnSets[leadSpec.id] = new Set(list);
    }
    if (
      def.isCustom &&
      (def.segment === 'system_excludes' ||
        def.segment === 'acquisition_excludes' ||
        def.segment === 'retention_raw' ||
        def.segment === 'acquisition_raw')
    ) {
      const list = precomputed?.uniqueMsisdns ?? extractUniqueMsisdns(dataset);
      cachedStaticMsisdnLists[def.key] = list;
      cachedStaticMsisdnSets[def.key] = new Set(list);
    }
  }

  // Main Cohort split logic on Customer_Status_Details + Main_SBU + Last_Served_Year -> lead_mapping
  if (def.key === 'main_cohort') {
    const allMsisdns =
      precomputed?.rowMsisdns ??
      extractRowNormalizedMsisdns(dataset.columns, dataset.rowTuples);

    let columns = dataset.columns;
    let bucketCodes = precomputed?.mainCohortBucketCodes;

    if (!precomputed?.mainCohortClmApplied || !bucketCodes) {
      const colMap = buildNormColMap(columns);
      const statusColIdx = colMap.get('customerstatusdetails') ?? -1;
      const sbuColIdx = colMap.get('mainsbu') ?? -1;
      const yearColIdx = colMap.get('lastservedyear') ?? -1;
      const maxPlacedColIdx = colMap.get('maxplaceddate') ?? -1;
      const ensured = ensureLeadMappingCol(dataset);
      columns = ensured.columns;
      const clmColIdx = ensured.clmColIdx;

      bucketCodes = new Uint8Array(dataset.rowTuples.length);
      for (let i = 0; i < dataset.rowTuples.length; i++) {
        const tuple = dataset.rowTuples[i];
        const statusVal =
          statusColIdx >= 0 ? (tuple[statusColIdx] || '').trim().toLowerCase() : '';
        if (statusVal === '0 served cold') {
          const maxPlacedVal = maxPlacedColIdx >= 0 ? tuple[maxPlacedColIdx] || '' : '';
          const yr = extractYearFromDateOrYear(maxPlacedVal);
          if (yr !== null && yr >= 2017 && yr <= 2021) {
            bucketCodes[i] = 101;
            tuple[clmColIdx] = 'zero_served_lead_17_to_21';
          } else if (yr !== null && yr >= 2022 && yr <= 2027) {
            bucketCodes[i] = 102;
            tuple[clmColIdx] = 'zero_served_lead_22_to_27';
          } else {
            bucketCodes[i] = 0;
            tuple[clmColIdx] = '';
          }
        } else {
          const sbuVal = sbuColIdx >= 0 ? tuple[sbuColIdx] || '' : '';
          const yearVal = yearColIdx >= 0 ? tuple[yearColIdx] || '' : '';
          const code = getRetentionClmBucketIndex(sbuVal, yearVal);
          bucketCodes[i] = code;
          tuple[clmColIdx] =
            code >= 1 && code <= RETENTION_CLM_LIST_IDS.length
              ? RETENTION_CLM_LIST_IDS[code - 1]
              : '';
        }
      }
    }

    const zeroServedTuples: string[][] = [];
    const zeroServedMsisdns: string[] = [];
    const zeroServedCodes: number[] = [];
    const retentionTuples: string[][] = [];
    const retentionMsisdns: string[] = [];
    const retentionCodes: number[] = [];

    const mask = precomputed?.zeroServedMask;
    for (let i = 0; i < dataset.rowTuples.length; i++) {
      const code = bucketCodes[i];
      const isZero = mask ? mask[i] === 1 : (code === 0 || code === 101 || code === 102);
      if (isZero) {
        zeroServedTuples.push(dataset.rowTuples[i]);
        zeroServedMsisdns.push(allMsisdns[i] || '');
        zeroServedCodes.push(code);
      } else {
        retentionTuples.push(dataset.rowTuples[i]);
        retentionMsisdns.push(allMsisdns[i] || '');
        retentionCodes.push(code);
      }
    }

    cachedLeadDatasets.retention_lead = {
      id: 'retention_lead',
      columns,
      rowTuples: retentionTuples,
      rowMsisdns: retentionMsisdns,
      rowBucketCodes: Uint8Array.from(retentionCodes),
    };

    cachedLeadDatasets.zero_served_lead = {
      id: 'zero_served_lead',
      columns,
      rowTuples: zeroServedTuples,
      rowMsisdns: zeroServedMsisdns,
      rowBucketCodes: Uint8Array.from(zeroServedCodes),
    };
    return dataset;
  }

  if (def.key === 'plus_45') {
    const ensured = ensureLeadMappingCol(dataset);
    const columns = ensured.columns;
    const clmIdx = ensured.clmColIdx;
    const colMap = buildNormColMap(columns);
    const statusColIdx = colMap.get('customerstatusdetails') ?? colMap.get('customerstatus') ?? -1;

    const bucketCodes = new Uint8Array(dataset.rowTuples.length);
    for (let i = 0; i < dataset.rowTuples.length; i++) {
      const tuple = dataset.rowTuples[i];
      const statusVal = statusColIdx >= 0 ? tuple[statusColIdx] || '' : '';
      const s = statusVal.trim().toLowerCase();
      let clmVal: ClmMappingId;
      let code: number;
      if (s.includes('new reg')) {
        clmVal = 'plus_80_sec_new_reg_lead';
        code = 111;
      } else if (s.replace(/\s+/g, '').includes('80+saqncreated=0')) {
        clmVal = '80+ S AQN Created=0';
        code = 112;
      } else if (s.includes('dhk daraz') || s.includes('daraz')) {
        clmVal = '80+ S AQN DHK Daraz';
        code = 116;
      } else if (s.includes('dhk pathao') || s.includes('pathao')) {
        clmVal = '80+ S AQN DHK Pathao';
        code = 115;
      } else if (s.includes('h&c female') || s.includes('female')) {
        clmVal = '80+ S AQN DHK H&C Female';
        code = 118;
      } else if (s.includes('h&c') || s.includes('h & c')) {
        clmVal = '80+ S AQN DHK H&C';
        code = 117;
      } else if (s.includes('gp star') || s.includes('gpstar')) {
        clmVal = '80+ S AQN DHK gp star';
        code = 119;
      } else if (s.includes('ctg') || s.includes('chittagong')) {
        clmVal = '80+ S AQN CTG';
        code = 114;
      } else if (s.includes('dhk') || s.includes('dhaka')) {
        clmVal = '80+ S AQN DHK';
        code = 113;
      } else {
        clmVal = '80+ S AQN DHK';
        code = 113;
      }
      tuple[clmIdx] = getClmMappingForSubLead(clmVal);
      bucketCodes[i] = code;
    }

    const mappedTuples = dataset.rowTuples;
    cachedLeadDatasets.plus_80_sec_lead = {
      id: 'plus_80_sec_lead',
      columns,
      rowTuples: mappedTuples,
      rowMsisdns:
        precomputed?.rowMsisdns ??
        extractRowNormalizedMsisdns(columns, mappedTuples),
      rowBucketCodes: bucketCodes,
    };
    return dataset;
  }

  if (def.key === 'external_cold_main_raw') {
    const ensured = ensureLeadMappingCol(dataset);
    const columns = ensured.columns;
    const clmIdx = ensured.clmColIdx;
    const colMap = buildNormColMap(columns);
    const cityColIdx = colMap.get('city') ?? colMap.get('cityname') ?? colMap.get('district') ?? -1;
    const leadSourceColIdx = colMap.get('leadsource') ?? -1;
    const usedColIdx = colMap.get('usedornotused') ?? -1;

    const allMsisdns =
      precomputed?.rowMsisdns ?? extractRowNormalizedMsisdns(columns, dataset.rowTuples);

    const ALLOWED_USED_STATUS = new Set([
      'better_conversion_lead',
      'good_conversion_lead',
      'poor_conversion_lead',
    ]);

    const extTuples: string[][] = [];
    const extMsisdns: string[] = [];
    const extCodes: number[] = [];

    const unlvrTuples: string[][] = [];
    const unlvrMsisdns: string[] = [];

    for (let i = 0; i < dataset.rowTuples.length; i++) {
      const tuple = dataset.rowTuples[i];
      const leadSourceVal = leadSourceColIdx >= 0 ? (tuple[leadSourceColIdx] || '').trim() : '';
      const leadSourceUpper = leadSourceVal.toUpperCase();
      const cityVal = cityColIdx >= 0 ? (tuple[cityColIdx] || '').trim() : '';
      const lower = cityVal.toLowerCase().replace(/\s+/g, ' ');
      const usedVal = usedColIdx >= 0 ? (tuple[usedColIdx] || '').trim() : '';
      const usedNorm = usedVal.toLowerCase().replace(/\s+/g, '_');

      if (leadSourceUpper === 'UNLVR' && lower === 'dhk') {
        tuple[clmIdx] = getClmMappingForSubLead('unlvr_lead');
        unlvrTuples.push(tuple);
        unlvrMsisdns.push(allMsisdns[i] || '');
        continue;
      }

      if (leadSourceUpper !== 'UNLVR' && ALLOWED_USED_STATUS.has(usedNorm)) {
        let clmVal: ClmMappingId;
        let code: number;

        if (lower === 'dhk daraz' || lower.includes('daraz')) {
          clmVal = 'external_lead_DHK Daraz';
          code = 121;
        } else if (lower === 'dhk pathao' || lower.includes('pathao')) {
          clmVal = 'external_lead_DHK Pathao';
          code = 124;
        } else if (lower === 'dhk h&c female' || lower.includes('female')) {
          clmVal = 'external_lead_DHK H&C Female';
          code = 126;
        } else if (lower === 'dhk h&c' || lower === 'dhk h & c' || lower.includes('h&c')) {
          clmVal = 'external_lead_DHK H&C';
          code = 125;
        } else if (lower === 'dhk gp star' || lower.includes('gp star') || lower.includes('gpstar')) {
          clmVal = 'external_lead_DHK gp star';
          code = 127;
        } else if (lower === 'ctg' || lower === 'chittagong' || lower.includes('ctg')) {
          clmVal = 'external_lead_CTG';
          code = 122;
        } else if (lower === 'dhk' || lower === 'dhaka' || lower.includes('dhk')) {
          clmVal = 'external_lead_DHK';
          code = 123;
        } else {
          clmVal = 'external_lead_DHK';
          code = 123;
        }

        tuple[clmIdx] = getClmMappingForSubLead(clmVal);
        extTuples.push(tuple);
        extMsisdns.push(allMsisdns[i] || '');
        extCodes.push(code);
        continue;
      }

      tuple[clmIdx] = '';
    }

    cachedLeadDatasets.external_aqn_lead = {
      id: 'external_aqn_lead',
      columns,
      rowTuples: extTuples,
      rowMsisdns: extMsisdns,
      rowBucketCodes: Uint8Array.from(extCodes),
    };

    cachedLeadDatasets.unlvr_lead = {
      id: 'unlvr_lead',
      columns,
      rowTuples: unlvrTuples,
      rowMsisdns: unlvrMsisdns,
    };
    return dataset;
  }

  if (def.key === 'internal_cold_raw') {
    let columns = dataset.columns;
    let mainLeadColIdx = columns.findIndex(
      (c) => c.trim().toLowerCase() === 'main_lead_mapping'
    );
    if (mainLeadColIdx < 0) {
      columns = [...columns, 'main_lead_mapping'];
      mainLeadColIdx = columns.length - 1;
      dataset.columns = columns;
    }
    const ensured = ensureLeadMappingCol(dataset);
    columns = ensured.columns;
    const clmIdx = ensured.clmColIdx;

    const normMap = buildNormColMap(columns);
    let regYearColIdx = normMap.get('regyear') ?? -1;
    if (regYearColIdx < 0) {
      regYearColIdx = normMap.get('registrationyear') ?? -1;
    }
    if (regYearColIdx < 0) {
      regYearColIdx = columns.findIndex((c) => {
        const n = c.toLowerCase().replace(/[\s_-]+/g, '');
        return n.includes('regyear') || n === 'year';
      });
    }

    const bucketCodes = new Uint8Array(dataset.rowTuples.length);
    for (let i = 0; i < dataset.rowTuples.length; i++) {
      const tuple = dataset.rowTuples[i];
      const regYearVal = regYearColIdx >= 0 ? tuple[regYearColIdx] || '' : '';
      let yr = parseLastServedYear(regYearVal);
      if (yr === null) {
        const trimmedNum = Number((regYearVal || '').trim());
        if (Number.isFinite(trimmedNum) && trimmedNum >= 17 && trimmedNum <= 27) {
          yr = 2000 + Math.floor(trimmedNum);
        }
      }
      if (yr !== null && yr >= 2017 && yr <= 2027) {
        const yrSuffix = yr % 100; // 17..27
        bucketCodes[i] = yrSuffix;
        tuple[mainLeadColIdx] = yr <= 2021 ? '17_to_21' : '22_to_27';
        tuple[clmIdx] = getClmMappingForSubLead(`internal_aqn_lead_${yrSuffix}`);
      } else {
        bucketCodes[i] = 0;
        tuple[mainLeadColIdx] = '';
        tuple[clmIdx] = '';
      }
    }

    cachedLeadDatasets.internal_aqn_lead = {
      id: 'internal_aqn_lead',
      columns,
      rowTuples: dataset.rowTuples,
      rowMsisdns:
        precomputed?.rowMsisdns ??
        extractRowNormalizedMsisdns(columns, dataset.rowTuples),
      rowBucketCodes: bucketCodes,
    };
    return dataset;
  }

  const sourceToLeadMap: Record<
    string,
    { leadId: ReadyLeadListId; clmValue: string } | undefined
  > = {
    new_reg: { leadId: 'new_reg_lead', clmValue: 'reg_this_month' },
    info_call: { leadId: 'info_call_lead', clmValue: 'info_call_lead' },
    ib_call: { leadId: 'ib_called_non_ordered_lead', clmValue: 'ib_call_lead' },
  };

  const leadEntry = sourceToLeadMap[def.key];
  if (leadEntry) {
    const ensured = ensureLeadMappingCol(dataset);
    const columns = ensured.columns;
    const clmIdx = ensured.clmColIdx;
    for (let i = 0; i < dataset.rowTuples.length; i++) {
      dataset.rowTuples[i][clmIdx] = leadEntry.clmValue;
    }

    cachedLeadDatasets[leadEntry.leadId] = {
      id: leadEntry.leadId,
      columns,
      rowTuples: dataset.rowTuples,
      rowMsisdns:
        precomputed?.rowMsisdns ??
        extractRowNormalizedMsisdns(columns, dataset.rowTuples),
    };
  }
  return dataset;
}

const CONVERT_TO_CSV_XLSX_KEYS = new Set<string>(['main_cohort', 'internal_cold_raw']);

async function parseExcelBytesIncremental(
  def: PathFieldDefinition,
  targetPath: string,
  bytes: Uint8Array,
  fileName: string,
  startTime: number,
  onProgress?: ProgressCallback
): Promise<FileLoadResult> {
  let simPct = 36.0;
  onProgress?.(simPct, 'Loading workbook');
  await nextFrame();

  const ticker = window.setInterval(() => {
    simPct = Math.min(62.8, roundDecimalPct(simPct + 1.4));
    onProgress?.(simPct, 'Loading workbook');
  }, 60);

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, {
      type: 'array',
      dense: true,
      cellDates: true,
      cellStyles: false,
      cellFormula: false,
      cellHTML: false,
    });
  } finally {
    window.clearInterval(ticker);
  }

  onProgress?.(65.0, 'Reading sheets');
  await nextFrame();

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
        `Expected "Sheet1" and "Sheet2" in ${fileName}, found: ${workbook.SheetNames.join(', ')}`
      );
    }

    const sheet1Raw = sheet1Name
      ? (XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet1Name], {
          defval: '',
          raw: false,
        }) ?? [])
      : [];
    onProgress?.(71.5, 'Reading Sheet2');
    await nextFrame();

    const sheet2Raw = sheet2Name
      ? (XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet2Name], {
          defval: '',
          raw: false,
        }) ?? [])
      : [];
    onProgress?.(78.0, 'Normalizing rows');
    await nextFrame();

    const ds1 = await normalizeRecordsToTuplesIncremental(
      sheet1Raw,
      78.0,
      88.0,
      onProgress,
      'Normalizing Dialed rows',
      [{ name: 'call_status', value: 'Dialed' }]
    );
    const ds2 = await normalizeRecordsToTuplesIncremental(
      sheet2Raw,
      88.0,
      98.5,
      onProgress,
      'Normalizing Answered rows',
      [{ name: 'call_status', value: 'Answered' }]
    );

    const colSet = new Set<string>(ds1.columns);
    for (const c of ds2.columns) colSet.add(c);
    const columns = Array.from(colSet);
    const ds1Map = ds1.columns.map((c) => columns.indexOf(c));
    const ds2Map = ds2.columns.map((c) => columns.indexOf(c));
    const rawCombinedTuples: string[][] = [];

    for (const src of ds1.rowTuples) {
      const aligned = new Array<string>(columns.length).fill('');
      for (let i = 0; i < ds1Map.length; i++) aligned[ds1Map[i]] = src[i] ?? '';
      rawCombinedTuples.push(aligned);
    }
    for (const src of ds2.rowTuples) {
      const aligned = new Array<string>(columns.length).fill('');
      for (let i = 0; i < ds2Map.length; i++) aligned[ds2Map[i]] = src[i] ?? '';
      rawCombinedTuples.push(aligned);
    }

    const rowTuples = filterRowTuplesByValidMsisdn(columns, rawCombinedTuples).rowTuples;
    const statusColIdx = columns.indexOf('call_status');
    let validDialed = 0;
    let validAnswered = 0;
    if (statusColIdx >= 0) {
      for (let i = 0; i < rowTuples.length; i++) {
        const st = rowTuples[i][statusColIdx];
        if (st === 'Dialed') validDialed++;
        else if (st === 'Answered') validAnswered++;
      }
    }

    const dataset: CachedSourceDataset = {
      key: def.key,
      segment: def.segment,
      columns,
      rowTuples,
    };
    applyPostProcessingRules(def, dataset);
    onProgress?.(100, 'Done');

    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: targetPath,
      status: 'success',
      rowCount: rowTuples.length,
      loadTimeMs: Math.round(performance.now() - startTime),
      columns,
      dialedCount: validDialed,
      answeredCount: validAnswered,
      sourceMode: 'browser_upload',
      uploadedFileName: fileName,
    };
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`No worksheets found in ${fileName}`);
  }
  let selectedSheetName = firstSheetName;
  if (
    (def.key === 'Shift_Wise_Customer_Status_raw' ||
      def.key.toLowerCase() === 'shift_wise_customer_status_raw' ||
      def.key.toLowerCase() === 'call_mapping_data') &&
    workbook.SheetNames.length > 1
  ) {
    const sheetHasTimePeriod = (sName: string): boolean => {
      const preview = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sName], {
        defval: '',
        raw: false,
        range: 0,
      });
      const firstRow = preview[0];
      if (!firstRow) return false;
      return Object.keys(firstRow).some(
        (k) => k.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'timeperiod'
      );
    };
    if (!sheetHasTimePeriod(firstSheetName)) {
      const matched = workbook.SheetNames.find((n) => sheetHasTimePeriod(n));
      if (matched) selectedSheetName = matched;
    }
  }
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    workbook.Sheets[selectedSheetName],
    { defval: '', raw: false }
  );
  onProgress?.(74.0, 'Normalizing rows');
  await nextFrame();

  const isPlus45 = def.key === 'plus_45';
  const normalized = await normalizeRecordsToTuplesIncremental(
    rawRows,
    74.0,
    99.2,
    onProgress,
    'Normalizing rows',
    undefined,
    isPlus45
  );

  const validTuples = filterRowTuplesByValidMsisdn(
    normalized.columns,
    normalized.rowTuples
  ).rowTuples;

  const dataset: CachedSourceDataset = {
    key: def.key,
    segment: def.segment,
    columns: normalized.columns,
    rowTuples: validTuples,
  };
  const finalDataset = applyPostProcessingRules(def, dataset, {
    plus45Canonicalized: isPlus45,
  });
  onProgress?.(100, 'Done');

  return {
    key: def.key,
    segment: def.segment,
    fileType: def.fileType,
    path: targetPath,
    status: 'success',
    rowCount: finalDataset.rowTuples.length,
    loadTimeMs: Math.round(performance.now() - startTime),
    columns: finalDataset.columns,
    sourceMode: 'browser_upload',
    uploadedFileName: fileName,
  };
}

interface WorkerTaskResult {
  columns: string[];
  rowTuples: string[][];
  detectedSeparator?: string;
  dialedCount?: number;
  answeredCount?: number;
  rowMsisdns?: string[];
  uniqueMsisdns?: string[];
  callRecords?: PreParsedCallRecord[];
  callHasDateCol?: boolean;
  zeroServedMask?: Uint8Array;
  mainCohortBucketCodes?: Uint8Array;
  mainCohortClmApplied?: boolean;
  neverAnsMsisdns?: string[];
}

export function getWorkerConcurrency(): number {
  if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) {
    return Math.min(4, Math.max(2, navigator.hardwareConcurrency));
  }
  return 4;
}

interface ActiveWorkerSlot {
  worker: Worker;
  jobId: number | null;
  rejectCurrent: ((err: Error) => void) | null;
}

const allWorkerSlots = new Set<ActiveWorkerSlot>();
const idleWorkerSlots: ActiveWorkerSlot[] = [];
const waitingWaiters: Array<(slot: ActiveWorkerSlot | null) => void> = [];
let nextWorkerJobId = 1;

function createWorkerSlot(): ActiveWorkerSlot {
  const worker = new Worker(new URL('./parseWorker.ts', import.meta.url), {
    type: 'module',
  });
  const slot: ActiveWorkerSlot = {
    worker,
    jobId: null,
    rejectCurrent: null,
  };
  allWorkerSlots.add(slot);
  return slot;
}

export function warmParseWorkerPool(): void {
  if (typeof Worker === 'undefined') return;
  const targetWarm = Math.min(3, getWorkerConcurrency());
  while (allWorkerSlots.size < targetWarm) {
    idleWorkerSlots.push(createWorkerSlot());
  }
}

export function terminateWorkerPool(): void {
  while (waitingWaiters.length > 0) {
    const waiter = waitingWaiters.shift();
    waiter?.(null);
  }
  for (const slot of Array.from(allWorkerSlots)) {
    slot.worker.terminate();
    if (slot.rejectCurrent) {
      slot.rejectCurrent(new DOMException('Cancelled', 'AbortError'));
      slot.rejectCurrent = null;
    }
    allWorkerSlots.delete(slot);
  }
  idleWorkerSlots.length = 0;
}

function acquireWorkerSlot(signal?: AbortSignal): Promise<ActiveWorkerSlot> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  }

  const idle = idleWorkerSlots.pop();
  if (idle) {
    return Promise.resolve(idle);
  }

  if (allWorkerSlots.size < getWorkerConcurrency()) {
    return Promise.resolve(createWorkerSlot());
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const idx = waitingWaiters.indexOf(onAvailable);
      if (idx >= 0) waitingWaiters.splice(idx, 1);
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    const onAvailable = (slot: ActiveWorkerSlot | null) => {
      signal?.removeEventListener('abort', onAbort);
      if (!slot || signal?.aborted) {
        reject(new DOMException('Cancelled', 'AbortError'));
        return;
      }
      resolve(slot);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    waitingWaiters.push(onAvailable);
  });
}

function releaseWorkerSlot(slot: ActiveWorkerSlot, recycle = false): void {
  slot.jobId = null;
  slot.rejectCurrent = null;
  if (!allWorkerSlots.has(slot)) return;

  if (recycle) {
    slot.worker.terminate();
    allWorkerSlots.delete(slot);
    const waiter = waitingWaiters.shift();
    if (waiter) {
      waiter(createWorkerSlot());
    }
    return;
  }

  const waiter = waitingWaiters.shift();
  if (waiter) {
    waiter(slot);
  } else {
    idleWorkerSlots.push(slot);
  }
}

function concatUint8Chunks(chunks: Uint8Array[], totalLen: number): Uint8Array | undefined {
  if (chunks.length === 0) return undefined;
  if (chunks.length === 1) return chunks[0];
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return merged;
}

const HEAVY_FILE_BYTES_THRESHOLD = 40 * 1024 * 1024;
let heavyFileQueue: Promise<void> = Promise.resolve();

function acquireHeavyFileTurn(signal?: AbortSignal): Promise<() => void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  }
  let release!: () => void;
  const currentTurn = new Promise<void>((res) => {
    release = res;
  });
  const waitForPrev = heavyFileQueue;
  heavyFileQueue = heavyFileQueue.then(() => currentTurn);

  return waitForPrev.then(() => {
    if (signal?.aborted) {
      release();
      throw new DOMException('Cancelled', 'AbortError');
    }
    return release;
  });
}

async function runParseWorkerTask(
  request: Omit<WorkerRequest, 'jobId'>,
  initialPct: number,
  initialStage: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal
): Promise<WorkerTaskResult> {
  const isHeavyJob = Boolean(request.file && request.file.size > HEAVY_FILE_BYTES_THRESHOLD);
  const releaseHeavyTurn = isHeavyJob ? await acquireHeavyFileTurn(signal) : null;

  let slot: ActiveWorkerSlot;
  try {
    slot = await acquireWorkerSlot(signal);
  } catch (err) {
    releaseHeavyTurn?.();
    throw err;
  }

  const jobId = nextWorkerJobId++;

  return new Promise<WorkerTaskResult>((resolve, reject) => {
    if (signal?.aborted) {
      releaseWorkerSlot(slot);
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }

    let settled = false;
    let currentPct = initialPct;
    let currentStage = initialStage;
    let currentStep: number | undefined = undefined;

    let streamedColumns: string[] | null = null;
    const accumulatedTuples: string[][] = [];
    const accumulatedRowMsisdns: string[] | undefined = request.computeRowMsisdns ? [] : undefined;
    const accumulatedCallRecords: PreParsedCallRecord[] | undefined = request.computeCallRecords
      ? []
      : undefined;
    const zeroServedChunks: Uint8Array[] = [];
    let zeroServedTotalLen = 0;
    const bucketCodeChunks: Uint8Array[] = [];
    let bucketCodeTotalLen = 0;

    const creepTicker = window.setInterval(() => {
      if (settled) return;
      const cap = currentPct < 55 ? 54 : currentPct < 80 ? 79 : 94;
      if (currentPct < cap) {
        const step = Math.max(0.25, (cap - currentPct) * 0.08);
        currentPct = roundDecimalPct(Math.min(cap, currentPct + step));
        onProgress?.(currentPct, currentStage, currentStep);
      }
    }, 70);

    const cleanupListeners = () => {
      window.clearInterval(creepTicker);
      signal?.removeEventListener('abort', onAbort);
      slot.worker.onmessage = null;
      slot.worker.onerror = null;
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      terminateWorkerPool();
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    slot.jobId = jobId;
    slot.rejectCurrent = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      reject(err);
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    slot.worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
      if (settled) return;
      const msg = ev.data;
      if (msg.jobId !== jobId) return;

      if (msg.type === 'progress') {
        currentPct = Math.max(currentPct, msg.pct);
        currentStage = msg.stageLabel;
        if (msg.completedSteps !== undefined) {
          currentStep = msg.completedSteps;
        }
        onProgress?.(currentPct, currentStage, currentStep);
        return;
      }

      if (msg.type === 'remap_columns') {
        streamedColumns = msg.columns;
        const targetLen = msg.columns.length;
        for (let i = 0; i < accumulatedTuples.length; i++) {
          const row = accumulatedTuples[i];
          while (row.length < targetLen) row.push('');
        }
        return;
      }

      if (msg.type === 'rows_batch') {
        if (!streamedColumns) {
          streamedColumns = msg.columns;
        }
        const rows = msg.rowTuples;
        for (let i = 0; i < rows.length; i++) {
          accumulatedTuples.push(rows[i]);
        }
        if (accumulatedRowMsisdns && msg.rowMsisdns) {
          const rms = msg.rowMsisdns;
          for (let i = 0; i < rms.length; i++) {
            accumulatedRowMsisdns.push(rms[i]);
          }
        }
        if (accumulatedCallRecords && msg.callRecords) {
          const crs = msg.callRecords;
          for (let i = 0; i < crs.length; i++) {
            accumulatedCallRecords.push(crs[i]);
          }
        }
        if (msg.zeroServedMask && msg.zeroServedMask.length > 0) {
          zeroServedChunks.push(msg.zeroServedMask);
          zeroServedTotalLen += msg.zeroServedMask.length;
        }
        if (msg.mainCohortBucketCodes && msg.mainCohortBucketCodes.length > 0) {
          bucketCodeChunks.push(msg.mainCohortBucketCodes);
          bucketCodeTotalLen += msg.mainCohortBucketCodes.length;
        }
        return;
      }

      if (msg.type === 'done') {
        settled = true;
        cleanupListeners();
        releaseWorkerSlot(slot, isHeavyJob);

        const finalRowTuples =
          msg.streamedBatches || accumulatedTuples.length > 0
            ? accumulatedTuples
            : (msg.rowTuples ?? []);
        const finalColumns = streamedColumns ?? msg.columns;

        resolve({
          columns: finalColumns,
          rowTuples: finalRowTuples,
          detectedSeparator: msg.detectedSeparator,
          dialedCount: msg.dialedCount,
          answeredCount: msg.answeredCount,
          rowMsisdns: msg.streamedBatches ? accumulatedRowMsisdns : msg.rowMsisdns,
          uniqueMsisdns: msg.uniqueMsisdns,
          callRecords: msg.streamedBatches ? accumulatedCallRecords : msg.callRecords,
          callHasDateCol: msg.callHasDateCol,
          zeroServedMask: msg.streamedBatches
            ? concatUint8Chunks(zeroServedChunks, zeroServedTotalLen)
            : msg.zeroServedMask,
          mainCohortBucketCodes: msg.streamedBatches
            ? concatUint8Chunks(bucketCodeChunks, bucketCodeTotalLen)
            : msg.mainCohortBucketCodes,
          mainCohortClmApplied: msg.mainCohortClmApplied,
          neverAnsMsisdns: msg.neverAnsMsisdns,
        });
        return;
      }

      if (msg.type === 'error') {
        settled = true;
        cleanupListeners();
        releaseWorkerSlot(slot, isHeavyJob);
        reject(new Error(msg.message));
      }
    };

    slot.worker.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      slot.worker.terminate();
      allWorkerSlots.delete(slot);
      const waiter = waitingWaiters.shift();
      if (waiter) waiter(createWorkerSlot());
      reject(new Error(ev.message || 'Worker execution failed'));
    };

    const payload: WorkerRequest = { ...request, jobId };
    const transferList: Transferable[] = [];
    if (payload.buffer instanceof ArrayBuffer) {
      transferList.push(payload.buffer);
    }
    slot.worker.postMessage(payload, transferList);
  }).finally(() => {
    releaseHeavyTurn?.();
  });
}

function getWorkerComputeFlags(
  key: string,
  segment?: SegmentId,
  isCustom?: boolean
): {
  computeRowMsisdns: boolean;
  computeUniqueMsisdns: boolean;
  computeCallRecords: boolean;
  computeMainCohortSplit: boolean;
  computeNeverAnsMsisdns: boolean;
} {
  if (key === 'previous_month') {
    return {
      computeRowMsisdns: false,
      computeUniqueMsisdns: false,
      computeCallRecords: true,
      computeMainCohortSplit: false,
      computeNeverAnsMsisdns: false,
    };
  }
  if (
    key === 'Shift_Wise_Customer_Status_raw' ||
    key.toLowerCase() === 'shift_wise_customer_status_raw' ||
    key.toLowerCase() === 'call_mapping_data'
  ) {
    return {
      computeRowMsisdns: false,
      computeUniqueMsisdns: false,
      computeCallRecords: false,
      computeMainCohortSplit: false,
      computeNeverAnsMsisdns: true,
    };
  }
  const isDnd = DND_EXCLUDE_SPECS.some((s) => s.sourceKey === key);
  const isLeadSummary = LEAD_SOURCE_SPECS.some((s) => s.sourceKey === key);
  const isCustomMsisdnSegment =
    Boolean(isCustom) &&
    (segment === 'system_excludes' ||
      segment === 'acquisition_excludes' ||
      segment === 'retention_raw' ||
      segment === 'acquisition_raw');
  const isLeadDataset =
    key === 'main_cohort' ||
    key === 'new_reg' ||
    key === 'info_call' ||
    key === 'internal_cold_raw' ||
    key === 'external_cold_main_raw' ||
    key === 'ib_call' ||
    key === 'plus_45';

  return {
    computeRowMsisdns: isLeadDataset,
    computeUniqueMsisdns: isDnd || isLeadSummary || isCustomMsisdnSegment,
    computeCallRecords: false,
    computeMainCohortSplit: key === 'main_cohort',
    computeNeverAnsMsisdns: false,
  };
}

export async function processLocalFileClient(
  def: PathFieldDefinition,
  targetPath: string,
  file: File,
  onProgress?: ProgressCallback,
  signal?: AbortSignal
): Promise<FileLoadResult> {
  const start = performance.now();
  const totalSteps = getTotalStepsForPathKey(def.key, false);

  try {
    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    onProgress?.(2.0, 'Reading file', 0);

    const isConvertXlsx = CONVERT_TO_CSV_XLSX_KEYS.has(def.key);
    const isAllCityCold = def.key === 'external_cold_main_raw';
    const lowerName = file.name.toLowerCase();
    const isExcelExt =
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.xls') ||
      lowerName.endsWith('.xlsb');
    const isCsv =
      !isExcelExt &&
      (def.fileType === 'CSV' ||
        def.fileType === 'GOOGLE SHEET - AUTO' ||
        lowerName.endsWith('.csv') ||
        lowerName.endsWith('.txt'));

    if (typeof Worker !== 'undefined') {
      const computeFlags = getWorkerComputeFlags(def.key, def.segment, def.isCustom);
      const workerOut = await runParseWorkerTask(
        {
          kind:
            isAllCityCold && isCsv
              ? 'csv_all_city_cold'
              : isCsv
              ? 'csv_standard'
              : isConvertXlsx
              ? 'xlsx_to_csv'
              : def.key === 'previous_month'
              ? 'xlsx_previous_month'
              : 'xlsx_single',
          file,
          forcePlus45: def.key === 'plus_45',
          ...computeFlags,
        },
        4.0,
        isCsv ? 'Streaming CSV' : 'Loading workbook',
        onProgress,
        signal
      );

      if (signal?.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }

      const dataset: CachedSourceDataset = {
        key: def.key,
        segment: def.segment,
        columns: workerOut.columns,
        rowTuples: workerOut.rowTuples,
      };
      const finalDataset = applyPostProcessingRules(def, dataset, {
        rowMsisdns: workerOut.rowMsisdns,
        uniqueMsisdns: workerOut.uniqueMsisdns,
        callRecords: workerOut.callRecords,
        callHasDateCol: workerOut.callHasDateCol,
        zeroServedMask: workerOut.zeroServedMask,
        mainCohortBucketCodes: workerOut.mainCohortBucketCodes,
        mainCohortClmApplied: workerOut.mainCohortClmApplied,
        neverAnsMsisdns: workerOut.neverAnsMsisdns,
        plus45Canonicalized: def.key === 'plus_45',
      });
      onProgress?.(100, 'Done', totalSteps);

      return {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: finalDataset.rowTuples.length,
        loadTimeMs: Math.round(performance.now() - start),
        columns: finalDataset.columns,
        detectedSeparator: workerOut.detectedSeparator,
        dialedCount: workerOut.dialedCount,
        answeredCount: workerOut.answeredCount,
        sourceMode: 'browser_upload',
        uploadedFileName: file.name,
      };
    }

    // Main-thread fallback when Web Workers are unavailable
    const bytes = await readFileBytesFast(file, onProgress, 'Reading file', signal);
    if (isCsv) {
      const decoder = new TextDecoder(isAllCityCold ? 'iso-8859-1' : 'utf-8');
      onProgress?.(38.5, 'Decoding CSV');
      const text = decoder.decode(bytes);
      onProgress?.(46.0, 'Parsing CSV');
      const parsedRaw = parseCsvRawWithPapa(text, { autoSep: true });
      const isPlus45 = def.key === 'plus_45';
      const normalized = await normalizeRecordsToTuplesIncremental(
        parsedRaw.rawRows,
        58.0,
        99.2,
        onProgress,
        isPlus45 ? 'Mapping lead_mapping' : 'Normalizing rows',
        undefined,
        isPlus45
      );

      const validTuples = filterRowTuplesByValidMsisdn(
        normalized.columns,
        normalized.rowTuples
      ).rowTuples;

      const dataset: CachedSourceDataset = {
        key: def.key,
        segment: def.segment,
        columns: normalized.columns,
        rowTuples: validTuples,
      };
      const finalDataset = applyPostProcessingRules(def, dataset, {
        plus45Canonicalized: isPlus45,
      });
      onProgress?.(100, 'Done', totalSteps);

      return {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: finalDataset.rowTuples.length,
        loadTimeMs: Math.round(performance.now() - start),
        columns: finalDataset.columns,
        detectedSeparator: parsedRaw.detectedSeparator,
        sourceMode: 'browser_upload',
        uploadedFileName: file.name,
      };
    }

    const res = await parseExcelBytesIncremental(
      def,
      targetPath,
      bytes,
      file.name,
      start,
      onProgress
    );
    onProgress?.(100, 'Done', totalSteps);
    return res;
  } catch (err) {
    if (isAbortError(err)) {
      throw err;
    }
    const message = err instanceof Error ? err.message : `Failed to parse ${file.name}`;
    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: targetPath,
      status: 'error',
      rowCount: 0,
      loadTimeMs: Math.round(performance.now() - start),
      columns: [],
      error: message,
      sourceMode: 'browser_upload',
      uploadedFileName: file.name,
    };
  }
}

async function fetchCsvUrlAsFile(
  url: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
  stageLabel = 'Downloading CSV'
): Promise<File> {
  const controller = new AbortController();
  const INACTIVITY_TIMEOUT_MS = 60000;
  let timeoutId = window.setTimeout(() => controller.abort(), INACTIVITY_TIMEOUT_MS);

  const resetInactivityTimer = () => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => controller.abort(), INACTIVITY_TIMEOUT_MS);
  };

  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      redirect: 'follow',
      signal: controller.signal,
    });

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} fetching Google Sheet CSV`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error(
        'Google Sheet returned HTML instead of CSV. Ensure sharing is set to "Anyone with the link can view".'
      );
    }

    const contentLength = Number(response.headers.get('content-length') || '0');

    if (response.body) {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;
      let streamPct = 5.0;
      let lastReportAt = 0;
      let checkedHtmlHeader = false;

      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Cancelled', 'AbortError');
        }
        resetInactivityTimer();
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (!checkedHtmlHeader) {
            checkedHtmlHeader = true;
            const headSample = new TextDecoder('utf-8')
              .decode(value.subarray(0, Math.min(value.byteLength, 512)))
              .trimStart()
              .toLowerCase();
            if (headSample.startsWith('<!doctype html') || headSample.startsWith('<html')) {
              await reader.cancel().catch(() => {});
              throw new Error(
                'Google Sheet returned HTML instead of CSV. Ensure sharing is set to "Anyone with the link can view".'
              );
            }
          }
          received += value.byteLength;
          chunks.push(new Uint8Array(value));
          const now = performance.now();
          if (now - lastReportAt >= 50) {
            lastReportAt = now;
            if (contentLength > 0) {
              streamPct = roundDecimalPct(5.0 + Math.min(1, received / contentLength) * 45.0);
            } else {
              streamPct = Math.min(48.5, roundDecimalPct(streamPct + 2.0));
            }
            onProgress?.(streamPct, stageLabel, 0);
          }
        }
      }

      return new File(chunks, 'sheet.csv', { type: 'text/csv;charset=utf-8' });
    }

    onProgress?.(25.0, stageLabel, 0);
    const blob = await response.blob();
    const headText = (await blob.slice(0, 512).text()).trimStart().toLowerCase();
    if (headText.startsWith('<!doctype html') || headText.startsWith('<html')) {
      throw new Error(
        'Google Sheet returned HTML instead of CSV. Ensure sharing is set to "Anyone with the link can view".'
      );
    }
    return new File([blob], 'sheet.csv', { type: 'text/csv;charset=utf-8' });
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function processGoogleSheetClient(
  def: PathFieldDefinition,
  url: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal
): Promise<FileLoadResult> {
  const start = performance.now();
  const trimmedUrl = (url || '').trim();
  const totalSteps = getTotalStepsForPathKey(def.key, true);

  if (!trimmedUrl) {
    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: trimmedUrl,
      status: 'error',
      rowCount: 0,
      loadTimeMs: Math.round(performance.now() - start),
      columns: [],
      error: 'Google Sheet CSV URL is empty. Set a valid export?format=csv URL in Path Settings.',
      sourceMode: 'url',
    };
  }

  try {
    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    onProgress?.(2.0, 'Fetching Google Sheet', 0);
    const csvFile = await fetchCsvUrlAsFile(trimmedUrl, onProgress, signal, 'Downloading CSV');

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    onProgress?.(52.0, 'Streaming CSV', 1);

    let columns: string[] = [];
    let rowTuples: string[][] = [];
    let detectedSeparator = ',';
    let uniqueMsisdns: string[] | undefined;
    let neverAnsMsisdns: string[] | undefined;

    if (typeof Worker !== 'undefined') {
      const computeFlags = getWorkerComputeFlags(def.key, def.segment, def.isCustom);
      const workerOut = await runParseWorkerTask(
        {
          kind: 'csv_standard',
          file: csvFile,
          forcePlus45: def.key === 'plus_45',
          ...computeFlags,
        },
        52.0,
        'Streaming CSV',
        (pct, stage) => {
          const step = pct >= 70 ? 2 : 1;
          onProgress?.(pct, stage, step);
        },
        signal
      );
      columns = workerOut.columns;
      rowTuples = workerOut.rowTuples;
      detectedSeparator = workerOut.detectedSeparator || ',';
      uniqueMsisdns = workerOut.uniqueMsisdns;
      neverAnsMsisdns = workerOut.neverAnsMsisdns;
    } else {
      const csvText = await csvFile.text();
      const parsedRaw = parseCsvRawWithPapa(csvText, { autoSep: false });
      detectedSeparator = parsedRaw.detectedSeparator;
      onProgress?.(60.0, 'Normalizing rows', 2);

      const isPlus45 = def.key === 'plus_45';
      const normalized = await normalizeRecordsToTuplesIncremental(
        parsedRaw.rawRows,
        60.0,
        99.2,
        (pct, stage) => onProgress?.(pct, stage, 2),
        'Normalizing rows',
        undefined,
        isPlus45
      );
      columns = normalized.columns;
      rowTuples = filterRowTuplesByValidMsisdn(normalized.columns, normalized.rowTuples).rowTuples;
    }

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const dataset: CachedSourceDataset = {
      key: def.key,
      segment: def.segment,
      columns,
      rowTuples,
    };
    const finalDataset = applyPostProcessingRules(def, dataset, {
      uniqueMsisdns,
      neverAnsMsisdns,
      plus45Canonicalized: def.key === 'plus_45',
    });
    onProgress?.(100, 'Done', totalSteps);

    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: trimmedUrl,
      status: 'success',
      rowCount: finalDataset.rowTuples.length,
      loadTimeMs: Math.round(performance.now() - start),
      columns: finalDataset.columns,
      detectedSeparator,
      sourceMode: 'url',
    };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const rawMsg = err instanceof Error ? err.message : 'Failed to fetch Google Sheet CSV';
    const isCorsOrNetwork =
      err instanceof TypeError ||
      rawMsg.toLowerCase().includes('failed to fetch') ||
      rawMsg.toLowerCase().includes('networkerror');
    const friendlyMsg = isCorsOrNetwork
      ? 'Browser direct fetch blocked by CORS or network. Make sure the Google Sheet allows "Anyone with link" access.'
      : rawMsg;

    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: trimmedUrl,
      status: 'error',
      rowCount: 0,
      loadTimeMs: Math.round(performance.now() - start),
      columns: [],
      error: friendlyMsg,
      sourceMode: 'url',
    };
  }
}

// ---------- Page 3: Ready Lead Lists & Full Row/Column Preview ----------

const READY_LEAD_SPECS: Array<{
  id: ReadyLeadListId;
  sourceLabel: string;
  ruleNote?: string;
}> = [
  {
    id: 'retention_lead',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'CSV-first · Customer_Status_Details != "0 Served cold" · 12 CLM segments',
  },
  {
    id: 'zero_served_lead',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'CSV-first · Customer_Status_Details == "0 Served cold"',
  },
  { id: 'new_reg_lead', sourceLabel: 'new_reg.xlsx' },
  { id: 'info_call_lead', sourceLabel: 'info_calls.xlsx' },
  {
    id: 'internal_aqn_lead',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'CSV-first',
  },
  {
    id: 'external_aqn_lead',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'Lead_Source != "UNLVR" · Used or Not Used in (better/good/poor_conversion_lead)',
  },
  {
    id: 'unlvr_lead',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'Lead_Source == "UNLVR" · City == "DHK"',
  },
  { id: 'ib_called_non_ordered_lead', sourceLabel: 'ib_called_non_ordered_lead.csv' },
  {
    id: 'plus_80_sec_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'CLM_Mapping = "plus_80_sec_lead"',
  },
];

export function getAvailableDndOptionGroups(
  customPaths: CustomPathDefinition[] = []
): {
  dndLists: MsisdnListId[];
  readyMsisdnLists: MsisdnListId[];
} {
  const customExcludePathIds = customPaths
    .filter((cp) => cp.segment === 'system_excludes' || cp.segment === 'acquisition_excludes')
    .map((cp) => cp.key);
  const customLeadPathIds = customPaths
    .filter((cp) => cp.segment === 'retention_raw' || cp.segment === 'acquisition_raw')
    .map((cp) => cp.key);

  return {
    dndLists: [
      'kam',
      'metabase_dnd',
      'manual_exclude_xlsx',
      'manual_exclude_gsheet',
      'recent_ordered_customer',
      'extra_dnd_list_lead',
      'out_of_area',
      'ordered_customer',
      'never_ans_list',
      'acquisition_dial',
      'acquisition_ans',
      'retention_dial',
      'retention_ans',
      ...customExcludePathIds,
    ],
    readyMsisdnLists: [
      'main_cohort',
      'second_main_sbu',
      'new_reg',
      'internal_cold',
      'external_cold',
      'plus_45',
      'ib_call',
      'info_call',
      ...customLeadPathIds,
    ],
  };
}

function resolveDndCacheKey(id: MsisdnListId): MsisdnListId {
  const trimmed = id.trim();
  if (trimmed in cachedMsisdnLists || trimmed in cachedStaticMsisdnLists) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'metabase_dnd') return 'metabase_dnd';
  if (lower === 'manual_exclude' || lower === 'manual_exclude_gsheet') {
    return 'manual_exclude_gsheet';
  }
  if (lower === 'ordered_customer' || lower === 'partner_ordered') {
    return 'ordered_customer';
  }
  if (lower === 'internal_cold_raw' || lower === 'internal_cold') return 'internal_cold';
  if (lower === 'external_cold_main_raw' || lower === 'external_cold') return 'external_cold';
  if (lower === 'recent_ordered_customer') return 'recent_ordered_customer';
  if (lower === 'extra_dnd_list_lead') return 'extra_dnd_list_lead';
  if (lower === 'kam') return 'kam';
  if (lower === 'manual_exclude_xlsx') return 'manual_exclude_xlsx';
  if (lower === 'out_of_area') return 'out_of_area';
  if (lower === 'acquisition_dial') return 'acquisition_dial';
  if (lower === 'acquisition_ans') return 'acquisition_ans';
  if (lower === 'retention_dial') return 'retention_dial';
  if (lower === 'retention_ans') return 'retention_ans';
  if (lower === 'never_ans_list') return 'never_ans_list';
  if (lower === 'main_cohort') return 'main_cohort';
  if (lower === 'second_main_sbu') return 'second_main_sbu';
  if (lower === 'new_reg') return 'new_reg';
  if (lower === 'plus_45') return 'plus_45';
  if (lower === 'ib_call') return 'ib_call';
  if (lower === 'info_call') return 'info_call';
  return trimmed;
}

function getDndExcludeSets(cleanIds: MsisdnListId[]): Array<Set<string>> {
  const sets: Array<Set<string>> = [];
  for (let i = 0; i < cleanIds.length; i++) {
    const dndId = resolveDndCacheKey(cleanIds[i]);
    let set = cachedMsisdnSets[dndId] ?? cachedStaticMsisdnSets[dndId];
    if (!set) {
      const list = cachedMsisdnLists[dndId] ?? cachedStaticMsisdnLists[dndId];
      if (list && list.length > 0) {
        set = new Set(list);
        cachedMsisdnSets[dndId] = set;
      }
    }
    if (set && set.size > 0) {
      sets.push(set);
    }
  }
  return sets;
}

function getFilteredLeadCountsFast(
  leadId: ReadyLeadListId,
  mappedDndIds: MsisdnListId[],
  filtersKey: string
): { rawCount: number; rowCount: number; excludedCount: number } | null {
  const lead = cachedLeadDatasets[leadId];
  if (!lead) return null;

  const rawCount = lead.rowTuples.length;
  const cleanIds = Array.from(
    new Set(mappedDndIds.filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  if (cleanIds.length === 0 || rawCount === 0) {
    return { rawCount, rowCount: rawCount, excludedCount: 0 };
  }

  const cacheKey = `${leadId}|${cleanIds.join(',')}|${filtersKey}`;
  const cachedCount = cachedLeadCountsCache.get(cacheKey);
  if (cachedCount) return cachedCount;

  const cachedFull = cachedLeadFilteredRowsCache.get(cacheKey);
  if (cachedFull) {
    const keptCount = cachedFull.indices ? cachedFull.indices.length : cachedFull.rawCount;
    const summary = {
      rawCount: cachedFull.rawCount,
      rowCount: keptCount,
      excludedCount: cachedFull.excludedCount,
    };
    cachedLeadCountsCache.set(cacheKey, summary);
    return summary;
  }

  const excludeSets = getDndExcludeSets(cleanIds);
  if (excludeSets.length === 0) {
    const summary = { rawCount, rowCount: rawCount, excludedCount: 0 };
    cachedLeadCountsCache.set(cacheKey, summary);
    return summary;
  }

  let excludedCount = 0;
  const rowMsisdns = lead.rowMsisdns;
  const numSets = excludeSets.length;

  if (numSets === 1) {
    const s0 = excludeSets[0];
    for (let i = 0; i < rowMsisdns.length; i++) {
      const m = rowMsisdns[i];
      if (m && s0.has(m)) excludedCount++;
    }
  } else {
    for (let i = 0; i < rowMsisdns.length; i++) {
      const m = rowMsisdns[i];
      if (!m) continue;
      for (let s = 0; s < numSets; s++) {
        if (excludeSets[s].has(m)) {
          excludedCount++;
          break;
        }
      }
    }
  }

  const summary = {
    rawCount,
    rowCount: rawCount - excludedCount,
    excludedCount,
  };
  cachedLeadCountsCache.set(cacheKey, summary);
  return summary;
}

function buildFiltersKey(filters?: CallDetailsFilterConfig): string {
  if (!filters) return 'static';
  const a = filters.acquisition;
  const r = filters.retention;
  return `${a.acquisition_dial.startDate}:${a.acquisition_dial.endDate}|${a.acquisition_ans.startDate}:${a.acquisition_ans.endDate}|${r.retention_dial.startDate}:${r.retention_dial.endDate}|${r.retention_ans.startDate}:${r.retention_ans.endDate}`;
}

function getFilteredLeadDatasetInternal(
  leadId: ReadyLeadListId,
  mappedDndIds: MsisdnListId[],
  filtersKey: string
): FilteredLeadEntry | null {
  const lead = cachedLeadDatasets[leadId];
  if (!lead) return null;

  const rawCount = lead.rowTuples.length;
  const cleanIds = Array.from(
    new Set(mappedDndIds.filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  if (cleanIds.length === 0) {
    return {
      columns: lead.columns,
      rowTuples: lead.rowTuples,
      indices: null,
      rawCount,
      excludedCount: 0,
    };
  }

  const cacheKey = `${leadId}|${cleanIds.join(',')}|${filtersKey}`;
  const cached = cachedLeadFilteredRowsCache.get(cacheKey);
  if (cached) return cached;

  const excludeSets = getDndExcludeSets(cleanIds);
  if (excludeSets.length === 0) {
    const out: FilteredLeadEntry = {
      columns: lead.columns,
      rowTuples: lead.rowTuples,
      indices: null,
      rawCount,
      excludedCount: 0,
    };
    cachedLeadFilteredRowsCache.set(cacheKey, out);
    return out;
  }

  const tempIndices: number[] = [];
  const rowMsisdns = lead.rowMsisdns;
  const numSets = excludeSets.length;

  if (numSets === 1) {
    const s0 = excludeSets[0];
    for (let i = 0; i < rawCount; i++) {
      const m = rowMsisdns[i];
      if (m && s0.has(m)) continue;
      tempIndices.push(i);
    }
  } else {
    for (let i = 0; i < rawCount; i++) {
      const m = rowMsisdns[i];
      let matched = false;
      if (m) {
        for (let s = 0; s < numSets; s++) {
          if (excludeSets[s].has(m)) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) {
        tempIndices.push(i);
      }
    }
  }

  const indices = Int32Array.from(tempIndices);
  const out: FilteredLeadEntry = {
    columns: lead.columns,
    rowTuples: lead.rowTuples,
    indices,
    rawCount,
    excludedCount: rawCount - indices.length,
  };
  cachedLeadFilteredRowsCache.set(cacheKey, out);
  return out;
}

function getFilteredLeadDataset(
  leadId: ReadyLeadListId,
  mappedDndIds: MsisdnListId[],
  filters?: CallDetailsFilterConfig
): FilteredLeadEntry | null {
  if (filters) {
    computeClientMsisdnLists(filters);
  }
  return getFilteredLeadDatasetInternal(leadId, mappedDndIds, buildFiltersKey(filters));
}

export function getReadyLeadSummaries(
  dndMappings?: Partial<LeadDndMappingMap>,
  filters?: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): ReadyLeadSummary[] {
  if (filters) {
    computeClientMsisdnLists(filters, customPaths);
  }
  const filtersKey = buildFiltersKey(filters);
  return READY_LEAD_SPECS.map((spec) => {
    const mappedDndIds = dndMappings?.[spec.id] ?? [];
    const counts = getFilteredLeadCountsFast(spec.id, mappedDndIds, filtersKey);
    return {
      id: spec.id,
      sourceLabel: spec.sourceLabel,
      ruleNote: spec.ruleNote,
      rawRowCount: counts?.rawCount ?? 0,
      rowCount: counts?.rowCount ?? 0,
      excludedCount: counts?.excludedCount ?? 0,
      mappedDndIds,
      isLoaded: Boolean(cachedLeadDatasets[spec.id]),
    };
  });
}

export function getClmMappingSummaries(
  dndMappings?: Partial<LeadDndMappingMap>,
  filters?: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): ClmMappingSummary[] {
  if (filters) {
    computeClientMsisdnLists(filters, customPaths);
  }

  // Retention lead CLM counts
  const retentionLead = cachedLeadDatasets.retention_lead;
  const retentionDndIds = Array.from(
    new Set((dndMappings?.retention_lead ?? []).filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  const filtersKey = buildFiltersKey(filters);
  const retCacheKey = `retention_clm|${retentionDndIds.join(',')}|${filtersKey}`;

  let retBucketCounts = retentionLead ? cachedRetentionClmCountsCache.get(retCacheKey) : undefined;
  if (retentionLead && !retBucketCounts) {
    retBucketCounts = new Array<number>(RETENTION_CLM_LIST_IDS.length).fill(0);
    const codes = retentionLead.rowBucketCodes;
    if (codes) {
      const filtered = getFilteredLeadDatasetInternal('retention_lead', retentionDndIds, filtersKey);
      if (filtered) {
        if (filtered.indices) {
          const idxs = filtered.indices;
          for (let i = 0; i < idxs.length; i++) {
            const code = codes[idxs[i]];
            if (code >= 1 && code <= RETENTION_CLM_LIST_IDS.length) {
              retBucketCounts[code - 1]++;
            }
          }
        } else {
          for (let i = 0; i < codes.length; i++) {
            const code = codes[i];
            if (code >= 1 && code <= RETENTION_CLM_LIST_IDS.length) {
              retBucketCounts[code - 1]++;
            }
          }
        }
      }
    }
    cachedRetentionClmCountsCache.set(retCacheKey, retBucketCounts);
  }

  // Zero served lead CLM counts (zero_served_lead_17_to_21 = 101, zero_served_lead_22_to_27 = 102)
  const zeroLead = cachedLeadDatasets.zero_served_lead;
  const zeroDndIds = Array.from(
    new Set((dndMappings?.zero_served_lead ?? []).filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  const zeroCacheKey = `zero_clm|${zeroDndIds.join(',')}|${filtersKey}`;
  let zeroBucketCounts = zeroLead ? cachedRetentionClmCountsCache.get(zeroCacheKey) : undefined;
  if (zeroLead && !zeroBucketCounts) {
    zeroBucketCounts = [0, 0];
    const codes = zeroLead.rowBucketCodes;
    if (codes) {
      const filtered = getFilteredLeadDatasetInternal('zero_served_lead', zeroDndIds, filtersKey);
      if (filtered) {
        if (filtered.indices) {
          const idxs = filtered.indices;
          for (let i = 0; i < idxs.length; i++) {
            const code = codes[idxs[i]];
            if (code === 101) zeroBucketCounts[0]++;
            else if (code === 102) zeroBucketCounts[1]++;
          }
        } else {
          for (let i = 0; i < codes.length; i++) {
            const code = codes[i];
            if (code === 101) zeroBucketCounts[0]++;
            else if (code === 102) zeroBucketCounts[1]++;
          }
        }
      }
    }
    cachedRetentionClmCountsCache.set(zeroCacheKey, zeroBucketCounts);
  }

  // Internal AQN lead CLM counts (internal_aqn_lead_17..27 = codes 17..27)
  const internalLead = cachedLeadDatasets.internal_aqn_lead;
  const internalDndIds = Array.from(
    new Set((dndMappings?.internal_aqn_lead ?? []).filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  const internalCacheKey = `internal_clm|${internalDndIds.join(',')}|${filtersKey}`;
  let internalBucketCounts = internalLead
    ? cachedRetentionClmCountsCache.get(internalCacheKey)
    : undefined;
  if (internalLead && !internalBucketCounts) {
    internalBucketCounts = new Array(11).fill(0);
    const codes = internalLead.rowBucketCodes;
    if (codes) {
      const filtered = getFilteredLeadDatasetInternal('internal_aqn_lead', internalDndIds, filtersKey);
      if (filtered) {
        if (filtered.indices) {
          const idxs = filtered.indices;
          for (let i = 0; i < idxs.length; i++) {
            const code = codes[idxs[i]];
            if (code >= 17 && code <= 27) internalBucketCounts[code - 17]++;
          }
        } else {
          for (let i = 0; i < codes.length; i++) {
            const code = codes[i];
            if (code >= 17 && code <= 27) internalBucketCounts[code - 17]++;
          }
        }
      }
    }
    cachedRetentionClmCountsCache.set(internalCacheKey, internalBucketCounts);
  }

  // Plus 80 sec lead CLM counts (111..119)
  const plus80IdsOrder = [
    'plus_80_sec_new_reg_lead',
    '80+ S AQN Created=0',
    '80+ S AQN DHK',
    '80+ S AQN CTG',
    '80+ S AQN DHK Pathao',
    '80+ S AQN DHK Daraz',
    '80+ S AQN DHK H&C',
    '80+ S AQN DHK H&C Female',
    '80+ S AQN DHK gp star',
  ];

  const plus80Lead = cachedLeadDatasets.plus_80_sec_lead;
  const plus80DndIds = Array.from(
    new Set((dndMappings?.plus_80_sec_lead ?? []).filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  const plus80CacheKey = `plus80_clm|${plus80DndIds.join(',')}|${filtersKey}`;
  let plus80BucketCounts = plus80Lead ? cachedRetentionClmCountsCache.get(plus80CacheKey) : undefined;
  if (plus80Lead && !plus80BucketCounts) {
    plus80BucketCounts = new Array(9).fill(0);
    const codes = plus80Lead.rowBucketCodes;
    if (codes) {
      const filtered = getFilteredLeadDatasetInternal('plus_80_sec_lead', plus80DndIds, filtersKey);
      if (filtered) {
        if (filtered.indices) {
          const idxs = filtered.indices;
          for (let i = 0; i < idxs.length; i++) {
            const code = codes[idxs[i]];
            if (code >= 111 && code <= 119) {
              plus80BucketCounts[code - 111]++;
            }
          }
        } else {
          for (let i = 0; i < codes.length; i++) {
            const code = codes[i];
            if (code >= 111 && code <= 119) {
              plus80BucketCounts[code - 111]++;
            }
          }
        }
      }
    }
    cachedRetentionClmCountsCache.set(plus80CacheKey, plus80BucketCounts);
  }

  // External AQN lead CLM counts (121..127)
  const extLead = cachedLeadDatasets.external_aqn_lead;
  const extDndIds = Array.from(
    new Set((dndMappings?.external_aqn_lead ?? []).filter(Boolean).map((id) => canonicalizeDndId(id)))
  );
  const extCacheKey = `ext_clm|${extDndIds.join(',')}|${filtersKey}`;
  let extBucketCounts = extLead ? cachedRetentionClmCountsCache.get(extCacheKey) : undefined;
  if (extLead && !extBucketCounts) {
    extBucketCounts = [0, 0, 0, 0, 0, 0, 0];
    const codes = extLead.rowBucketCodes;
    if (codes) {
      const filtered = getFilteredLeadDatasetInternal('external_aqn_lead', extDndIds, filtersKey);
      if (filtered) {
        if (filtered.indices) {
          const idxs = filtered.indices;
          for (let i = 0; i < idxs.length; i++) {
            const code = codes[idxs[i]];
            if (code >= 121 && code <= 127) {
              extBucketCounts[code - 121]++;
            }
          }
        } else {
          for (let i = 0; i < codes.length; i++) {
            const code = codes[i];
            if (code >= 121 && code <= 127) {
              extBucketCounts[code - 121]++;
            }
          }
        }
      }
    }
    cachedRetentionClmCountsCache.set(extCacheKey, extBucketCounts);
  }

  const extIdsOrder = [
    'external_lead_DHK Daraz',
    'external_lead_CTG',
    'external_lead_DHK',
    'external_lead_DHK Pathao',
    'external_lead_DHK H&C',
    'external_lead_DHK H&C Female',
    'external_lead_DHK gp star',
  ];

  return CLM_MAPPING_DEFINITIONS.map((def) => {
    if (def.listName === 'retention_lead') {
      const idx = RETENTION_CLM_LIST_IDS.indexOf(def.id as any);
      return {
        id: def.id,
        listName: def.listName,
        mainLeadMapping: def.mainLeadMapping,
        sourceLabel: def.sourceLabel,
        ruleNote: def.ruleNote,
        rowCount: retBucketCounts && idx >= 0 ? retBucketCounts[idx] : 0,
        isLoaded: Boolean(retentionLead),
      };
    }
    if (def.listName === 'zero_served_lead') {
      const idx = def.id === 'zero_served_lead_17_to_21' ? 0 : 1;
      return {
        id: def.id,
        listName: def.listName,
        mainLeadMapping: def.mainLeadMapping,
        sourceLabel: def.sourceLabel,
        ruleNote: def.ruleNote,
        rowCount: zeroBucketCounts ? zeroBucketCounts[idx] : 0,
        isLoaded: Boolean(zeroLead),
      };
    }
    if (def.listName === 'internal_aqn_lead') {
      const yrMatch = /^internal_aqn_lead_(\d+)$/.exec(def.id);
      const yrSuffix = yrMatch ? parseInt(yrMatch[1], 10) : -1;
      const idx = yrSuffix >= 17 && yrSuffix <= 27 ? yrSuffix - 17 : -1;
      return {
        id: def.id,
        listName: def.listName,
        mainLeadMapping: def.mainLeadMapping,
        sourceLabel: def.sourceLabel,
        ruleNote: def.ruleNote,
        rowCount: internalBucketCounts && idx >= 0 ? internalBucketCounts[idx] : 0,
        isLoaded: Boolean(internalLead),
      };
    }
    if (def.listName === 'plus_80_sec_lead') {
      const idx = plus80IdsOrder.indexOf(def.id);
      return {
        id: def.id,
        listName: def.listName,
        mainLeadMapping: def.mainLeadMapping,
        sourceLabel: def.sourceLabel,
        ruleNote: def.ruleNote,
        rowCount: plus80BucketCounts && idx >= 0 ? plus80BucketCounts[idx] : 0,
        isLoaded: Boolean(plus80Lead),
      };
    }
    if (def.listName === 'external_aqn_lead') {
      const idx = extIdsOrder.indexOf(def.id);
      return {
        id: def.id,
        listName: def.listName,
        mainLeadMapping: def.mainLeadMapping,
        sourceLabel: def.sourceLabel,
        ruleNote: def.ruleNote,
        rowCount: extBucketCounts && idx >= 0 ? extBucketCounts[idx] : 0,
        isLoaded: Boolean(extLead),
      };
    }

    const leadDnd = (dndMappings?.[def.listName] ?? []).filter(Boolean);
    const counts = getFilteredLeadCountsFast(def.listName, leadDnd, filtersKey);
    return {
      id: def.id,
      listName: def.listName,
      mainLeadMapping: def.mainLeadMapping,
      sourceLabel: def.sourceLabel,
      ruleNote: def.ruleNote,
      rowCount: counts?.rowCount ?? 0,
      isLoaded: Boolean(cachedLeadDatasets[def.listName]),
    };
  });
}

export const COLUMN_MAPPING_NONE_SENTINEL = '__NONE__';

export const RETENTION_ZERO_SERVED_LEAD_LIMIT_COLUMNS: readonly string[] = STANDARD_LEAD_COLUMNS;

function findCachedDatasetByKeys(candidateKeys: string[]): CachedSourceDataset | undefined {
  for (const k of candidateKeys) {
    const exact = cachedDatasets[k];
    if (exact) return exact;
  }
  const lowerSet = new Set(candidateKeys.map((k) => k.toLowerCase()));
  for (const [k, ds] of Object.entries(cachedDatasets)) {
    if (ds && lowerSet.has(k.toLowerCase())) {
      return ds;
    }
  }
  return undefined;
}

function getLeftJoinLookupIndex(
  kind: 'second_main_sbu' | 'shift_wise'
): LeftJoinLookupIndex | null {
  const ds =
    kind === 'second_main_sbu'
      ? findCachedDatasetByKeys(['second_main_sbu'])
      : findCachedDatasetByKeys(['Shift_Wise_Customer_Status_raw', 'call_mapping_data']);
  if (!ds || ds.columns.length === 0 || ds.rowTuples.length === 0) {
    return null;
  }

  const existing = cachedLeftJoinIndexes[kind];
  if (existing && existing.datasetRef === ds) {
    return existing;
  }

  const phoneColIdx = detectPhoneColumnFromTuples(ds.columns, ds.rowTuples);
  if (phoneColIdx < 0) return null;

  const columns: string[] = [];
  const colIndices: number[] = [];
  const seenLower = new Set<string>();
  for (let c = 0; c < ds.columns.length; c++) {
    const col = ds.columns[c].trim();
    const lower = col.toLowerCase();
    if (!col || c === phoneColIdx || lower === 'msisdn' || seenLower.has(lower)) continue;
    seenLower.add(lower);
    columns.push(col);
    colIndices.push(c);
  }

  const msisdnToRowIdx = new Map<string, number>();
  for (let i = 0; i < ds.rowTuples.length; i++) {
    const m = normalizeMsisdn11(ds.rowTuples[i]?.[phoneColIdx] || '');
    if (m && !msisdnToRowIdx.has(m)) {
      msisdnToRowIdx.set(m, i);
    }
  }

  const built: LeftJoinLookupIndex = {
    datasetRef: ds,
    columns,
    colIndices,
    msisdnToRowIdx,
  };
  cachedLeftJoinIndexes[kind] = built;
  return built;
}

function applyLeftJoinsIfLoaded(res: {
  columns: string[];
  rowTuples: string[][];
  indices: Int32Array | null;
  rowMsisdns?: string[];
}): {
  columns: string[];
  rowTuples: string[][];
  indices: Int32Array | null;
} {
  if (!res.rowMsisdns) {
    return {
      columns: res.columns,
      rowTuples: res.rowTuples,
      indices: res.indices,
    };
  }

  const sbuIdx = getLeftJoinLookupIndex('second_main_sbu');
  const shiftIdx = getLeftJoinLookupIndex('shift_wise');
  if (!sbuIdx && !shiftIdx) {
    return {
      columns: res.columns,
      rowTuples: res.rowTuples,
      indices: res.indices,
    };
  }

  const existingLower = new Set(res.columns.map((c) => c.trim().toLowerCase()));
  const sbuAddCols: string[] = [];
  const sbuAddSrcIndices: number[] = [];
  if (sbuIdx) {
    for (let i = 0; i < sbuIdx.columns.length; i++) {
      const colName = sbuIdx.columns[i];
      const lower = colName.toLowerCase();
      if (existingLower.has(lower)) continue;
      existingLower.add(lower);
      sbuAddCols.push(colName);
      sbuAddSrcIndices.push(sbuIdx.colIndices[i]);
    }
  }

  const shiftAddCols: string[] = [];
  const shiftAddSrcIndices: number[] = [];
  if (shiftIdx) {
    for (let i = 0; i < shiftIdx.columns.length; i++) {
      const colName = shiftIdx.columns[i];
      const lower = colName.toLowerCase();
      if (existingLower.has(lower)) continue;
      existingLower.add(lower);
      shiftAddCols.push(colName);
      shiftAddSrcIndices.push(shiftIdx.colIndices[i]);
    }
  }

  if (sbuAddCols.length === 0 && shiftAddCols.length === 0) {
    return {
      columns: res.columns,
      rowTuples: res.rowTuples,
      indices: res.indices,
    };
  }

  const baseColCount = res.columns.length;
  const sbuAddCount = sbuAddCols.length;
  const shiftAddCount = shiftAddCols.length;
  const outColumns = [...res.columns, ...sbuAddCols, ...shiftAddCols];
  const outColCount = outColumns.length;

  const activeCount = res.indices ? res.indices.length : res.rowTuples.length;
  const outTuples = new Array<string[]>(activeCount);
  const rowMsisdns = res.rowMsisdns;
  const sbuTuples = sbuIdx?.datasetRef.rowTuples;
  const sbuMap = sbuIdx?.msisdnToRowIdx;
  const shiftTuples = shiftIdx?.datasetRef.rowTuples;
  const shiftMap = shiftIdx?.msisdnToRowIdx;

  for (let i = 0; i < activeCount; i++) {
    const rIdx = res.indices ? res.indices[i] : i;
    const srcTuple = res.rowTuples[rIdx];
    const msisdn = rowMsisdns[rIdx] || '';
    const outTuple = new Array<string>(outColCount);

    for (let c = 0; c < baseColCount; c++) {
      outTuple[c] = srcTuple[c] ?? '';
    }

    let offset = baseColCount;
    if (sbuAddCount > 0) {
      const matchedSbuIdx = msisdn && sbuMap ? sbuMap.get(msisdn) : undefined;
      const sbuRow = matchedSbuIdx !== undefined && sbuTuples ? sbuTuples[matchedSbuIdx] : undefined;
      for (let k = 0; k < sbuAddCount; k++) {
        outTuple[offset + k] = sbuRow ? sbuRow[sbuAddSrcIndices[k]] ?? '' : '';
      }
      offset += sbuAddCount;
    }

    if (shiftAddCount > 0) {
      const matchedShiftIdx = msisdn && shiftMap ? shiftMap.get(msisdn) : undefined;
      const shiftRow =
        matchedShiftIdx !== undefined && shiftTuples ? shiftTuples[matchedShiftIdx] : undefined;
      for (let k = 0; k < shiftAddCount; k++) {
        outTuple[offset + k] = shiftRow ? shiftRow[shiftAddSrcIndices[k]] ?? '' : '';
      }
    }

    outTuples[i] = outTuple;
  }

  return {
    columns: outColumns,
    rowTuples: outTuples,
    indices: null,
  };
}

export function getColumnsForReadyLeadList(listName: ReadyLeadListId): string[] {
  const leadDs = cachedLeadDatasets[listName];
  const def = READY_LEAD_DEFINITIONS.find((d) => d.id === listName);
  const rawCols =
    leadDs && leadDs.columns.length > 0
      ? leadDs.columns
      : def
      ? cachedDatasets[def.sourceKey]?.columns ?? []
      : [];
  if (rawCols.length === 0) return [];

  const seen = new Set<string>();
  const seenLower = new Set<string>();
  const out: string[] = [];
  const pushCol = (col: string) => {
    const clean = col.trim();
    const lower = clean.toLowerCase();
    if (!clean || seen.has(clean) || seenLower.has(lower)) return;
    seen.add(clean);
    seenLower.add(lower);
    out.push(clean);
  };

  for (const col of rawCols) {
    pushCol(col);
  }

  const sbuIdx = getLeftJoinLookupIndex('second_main_sbu');
  if (sbuIdx) {
    for (const col of sbuIdx.columns) pushCol(col);
  }
  const shiftIdx = getLeftJoinLookupIndex('shift_wise');
  if (shiftIdx) {
    for (const col of shiftIdx.columns) pushCol(col);
  }

  return out;
}

export function autoMatchSourceColumnForTarget(
  columns: string[],
  targetCol: string
): string | null {
  if (columns.length === 0) return null;
  const trimmedReq = targetCol.trim();
  const lowerReq = trimmedReq.toLowerCase();
  const normReq = lowerReq.replace(/[\s_-]+/g, '');

  for (const col of columns) {
    if (col.trim() === trimmedReq) return col.trim();
  }
  for (const col of columns) {
    if (col.trim().toLowerCase() === lowerReq) return col.trim();
  }
  for (const col of columns) {
    if (col.trim().toLowerCase().replace(/[\s_-]+/g, '') === normReq) return col.trim();
  }
  if (normReq === 'clmmapping') {
    for (const col of columns) {
      const n = col.trim().toLowerCase().replace(/[\s_-]+/g, '');
      if (n === 'leadmapping') return col.trim();
    }
  }
  if (normReq === 'msisdn') {
    const phoneExactRe = /^(phone|mobile|contact|number|msisdn|tel|cell|phone_no|mobile_no|contact_no|phone_number|mobile_number|customer_phone|customer_number)$/i;
    const phoneFuzzyRe = /(phone|mobile|contact|msisdn|number)/i;
    for (const col of columns) {
      if (phoneExactRe.test(col.trim())) return col.trim();
    }
    for (const col of columns) {
      if (phoneFuzzyRe.test(col.trim())) return col.trim();
    }
  }
  return null;
}

export type DatasetPreviewTarget =
  | { kind: 'source'; key: string; title: string; subtitle: string }
  | {
      kind: 'lead';
      id: ReadyLeadListId;
      title: string;
      subtitle: string;
      dndIds?: MsisdnListId[];
      filters?: CallDetailsFilterConfig;
      limit?: number;
      visibleColumns?: readonly string[];
    }
  | {
      kind: 'clm_mapping';
      clmId: ClmMappingId;
      listName: ReadyLeadListId;
      title: string;
      subtitle: string;
      dndIds?: MsisdnListId[];
      filters?: CallDetailsFilterConfig;
      limit?: number;
      visibleColumns?: readonly string[];
      columnMapping?: Record<string, string>;
      applyStandardColumns?: boolean;
    }
  | {
      kind: 'retention_clm';
      clmId: RetentionClmBucketId;
      title: string;
      subtitle: string;
      dndIds?: MsisdnListId[];
      filters?: CallDetailsFilterConfig;
    }
  | {
      kind: 'final_lead';
      listName: ReadyLeadListId | 'all';
      title: string;
      subtitle: string;
      dndMappings: Partial<LeadDndMappingMap>;
      filters?: CallDetailsFilterConfig;
      selectedLeadCounts: SelectedLeadCountMap;
      columnRules: FinalLeadColumnRule[];
      listColumnMappings?: ListColumnMappingMap;
      excludedLists?: ReadyLeadListId[];
    };

function matchVisibleColumnIndices(
  columns: string[],
  rowTuples: string[][],
  visibleColumns: readonly string[]
): { outColumns: string[]; srcColIndices: number[] } {
  const exactMap = new Map<string, number>();
  const lowerMap = new Map<string, number>();
  const normMap = new Map<string, number>();
  for (let i = 0; i < columns.length; i++) {
    const trimmed = columns[i].trim();
    if (!exactMap.has(trimmed)) exactMap.set(trimmed, i);
    const lower = trimmed.toLowerCase();
    if (!lowerMap.has(lower)) lowerMap.set(lower, i);
    const norm = lower.replace(/[\s_-]+/g, '');
    if (norm && !normMap.has(norm)) normMap.set(norm, i);
  }

  let phoneFallbackIdx: number | null = null;
  const outColumns: string[] = [];
  const srcColIndices: number[] = [];
  const usedSrcIdx = new Set<number>();

  for (const reqCol of visibleColumns) {
    const trimmedReq = reqCol.trim();
    const lower = trimmedReq.toLowerCase();
    const norm = lower.replace(/[\s_-]+/g, '');
    let idx = exactMap.get(trimmedReq) ?? lowerMap.get(lower) ?? normMap.get(norm);
    if (idx === undefined && norm === 'clmmapping') {
      idx = lowerMap.get('lead_mapping') ?? normMap.get('leadmapping');
    }
    if (idx === undefined && norm === 'msisdn') {
      if (phoneFallbackIdx === null) {
        phoneFallbackIdx = detectPhoneColumnFromTuples(columns, rowTuples);
      }
      if (phoneFallbackIdx >= 0) idx = phoneFallbackIdx;
    }
    if (idx !== undefined && !usedSrcIdx.has(idx)) {
      usedSrcIdx.add(idx);
      outColumns.push(reqCol);
      srcColIndices.push(idx);
    }
  }

  return { outColumns, srcColIndices };
}

function projectColumnsForResult(
  res: { columns: string[]; rowTuples: string[][]; indices: Int32Array | null },
  visibleColumns: readonly string[]
): { columns: string[]; rowTuples: string[][]; indices: Int32Array | null } {
  if (visibleColumns.length === 0 || res.columns.length === 0) return res;

  const { outColumns, srcColIndices } = matchVisibleColumnIndices(
    res.columns,
    res.rowTuples,
    visibleColumns
  );

  if (srcColIndices.length === 0) return res;

  const colCount = srcColIndices.length;
  const activeCount = res.indices ? res.indices.length : res.rowTuples.length;
  const projectedTuples = new Array<string[]>(activeCount);

  for (let i = 0; i < activeCount; i++) {
    const srcTuple = res.rowTuples[res.indices ? res.indices[i] : i];
    const outTuple = new Array<string>(colCount);
    for (let c = 0; c < colCount; c++) {
      outTuple[c] = srcTuple[srcColIndices[c]] ?? '';
    }
    projectedTuples[i] = outTuple;
  }

  return {
    columns: outColumns,
    rowTuples: projectedTuples,
    indices: null,
  };
}

interface ColumnIndexLookup {
  columns: string[];
  exactMap: Map<string, number>;
  lowerMap: Map<string, number>;
  normMap: Map<string, number>;
  phoneIdx?: number;
}

function buildColumnIndexLookup(columns: string[]): ColumnIndexLookup {
  const exactMap = new Map<string, number>();
  const lowerMap = new Map<string, number>();
  const normMap = new Map<string, number>();
  for (let i = 0; i < columns.length; i++) {
    const trimmed = columns[i].trim();
    if (!exactMap.has(trimmed)) exactMap.set(trimmed, i);
    const lower = trimmed.toLowerCase();
    if (!lowerMap.has(lower)) lowerMap.set(lower, i);
    const norm = lower.replace(/[\s_-]+/g, '');
    if (norm && !normMap.has(norm)) normMap.set(norm, i);
  }
  return { columns, exactMap, lowerMap, normMap };
}

function resolveColumnIndexFromLookup(
  lookup: ColumnIndexLookup,
  rowTuples: string[][],
  requestedCol: string,
  allowAutoFallbacks: boolean
): number {
  const trimmedReq = requestedCol.trim();
  if (!trimmedReq || trimmedReq === COLUMN_MAPPING_NONE_SENTINEL) return -1;
  const lower = trimmedReq.toLowerCase();
  const norm = lower.replace(/[\s_-]+/g, '');
  let idx =
    lookup.exactMap.get(trimmedReq) ?? lookup.lowerMap.get(lower) ?? lookup.normMap.get(norm);
  if (idx === undefined && allowAutoFallbacks && norm === 'clmmapping') {
    idx = lookup.lowerMap.get('lead_mapping') ?? lookup.normMap.get('leadmapping');
  }
  if (idx === undefined && allowAutoFallbacks && norm === 'msisdn') {
    if (lookup.phoneIdx === undefined) {
      lookup.phoneIdx = detectPhoneColumnFromTuples(lookup.columns, rowTuples);
    }
    if (lookup.phoneIdx >= 0) idx = lookup.phoneIdx;
  }
  return idx ?? -1;
}

function projectStandardColumnsForResult(
  res: { columns: string[]; rowTuples: string[][]; indices: Int32Array | null },
  columnMapping?: Record<string, string>,
  listName?: ReadyLeadListId
): { columns: string[]; rowTuples: string[][]; indices: Int32Array | null } {
  const outColumns = [...STANDARD_LEAD_COLUMNS];
  const literalValues = new Array<string | null>(outColumns.length).fill(null);
  const colLookup = buildColumnIndexLookup(res.columns);
  const defaultCustomerStatus = listName ? DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST[listName] : undefined;
  const srcColIndices = outColumns.map((stdCol, idxPos) => {
    const explicit = columnMapping?.[stdCol]?.trim();
    if (explicit === COLUMN_MAPPING_NONE_SENTINEL) return -1;
    if (explicit) {
      const colIdx = resolveColumnIndexFromLookup(colLookup, res.rowTuples, explicit, false);
      if (colIdx >= 0) return colIdx;
      literalValues[idxPos] = explicit;
      return -1;
    }
    if (stdCol === 'Customer_Status_Details' && defaultCustomerStatus) {
      literalValues[idxPos] = defaultCustomerStatus;
      return -1;
    }
    if (stdCol === 'CLM_Mapping') {
      const leadMapIdx = resolveColumnIndexFromLookup(colLookup, res.rowTuples, 'lead_mapping', false);
      if (leadMapIdx >= 0) return leadMapIdx;
    }
    return resolveColumnIndexFromLookup(colLookup, res.rowTuples, stdCol, true);
  });

  const colCount = outColumns.length;
  const activeCount = res.indices ? res.indices.length : res.rowTuples.length;
  const projectedTuples = new Array<string[]>(activeCount);

  for (let i = 0; i < activeCount; i++) {
    const srcTuple = res.rowTuples[res.indices ? res.indices[i] : i];
    const outTuple = new Array<string>(colCount);
    for (let c = 0; c < colCount; c++) {
      const idx = srcColIndices[c];
      const lit = literalValues[c];
      const rawVal = idx >= 0 ? srcTuple[idx] ?? '' : lit !== null ? lit : '';
      outTuple[c] = rawVal.trim() !== '' ? rawVal : '-';
    }
    projectedTuples[i] = outTuple;
  }

  return {
    columns: outColumns,
    rowTuples: projectedTuples,
    indices: null,
  };
}

function parseNumericCount(rawVal: string): number | null {
  const trimmed = (rawVal || '').trim().replace(/,/g, '');
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return num;
}

export function computeAutoLeadColumnsForRow(
  listName: ReadyLeadListId,
  lastServedYearRaw: string,
  lifetimeServedRaw: string
): { Team: string; Logic: string; Lead_Status: string } {
  if (listName !== 'retention_lead') {
    return {
      Team: 'Acquisition',
      Logic: '0 Served, Created=0, all_city_cold',
      Lead_Status: 'Full Acquisition',
    };
  }

  const year = extractYearFromDateOrYear(lastServedYearRaw);
  const served = parseNumericCount(lifetimeServedRaw);

  let logic = '';
  let leadStatus = '';

  if (year !== null && served !== null) {
    const isOne = served === 1;
    const isMoreThanOne = served > 1;

    if (year >= 2022 && year <= 2027) {
      if (isOne) {
        logic = 'Cohort of Customers with 1 Order Served from 2022 to 2027';
      } else if (isMoreThanOne) {
        logic = 'Cohort of Customers with 1+ Order Served from 2022 to 2027';
      }
    } else if (year >= 2017 && year <= 2021) {
      if (isOne) {
        logic = 'Cohort of Customers with 1 Order Served from 2017 to 2021';
      } else if (isMoreThanOne) {
        logic = 'Cohort of Customers with 1+ Order Served from 2017 to 2021';
      }
    }

    if (year >= 2025 && year <= 2027) {
      if (isMoreThanOne) leadStatus = 'Excellent_lead';
      else if (isOne) leadStatus = 'better_lead';
    } else if (year >= 2020 && year <= 2024) {
      if (isMoreThanOne) leadStatus = 'Good_lead';
      else if (isOne) leadStatus = 'above_avg_lead';
    } else if (year >= 2017 && year <= 2019) {
      if (isMoreThanOne) leadStatus = 'potential_lead';
      else if (isOne) leadStatus = 'avg_lead';
    }
  }

  return {
    Team: 'Retention',
    Logic: logic,
    Lead_Status: leadStatus,
  };
}

function appendAutoLeadMetaColumns(
  res: { columns: string[]; rowTuples: string[][]; indices: Int32Array | null },
  listName: ReadyLeadListId,
  columnMapping?: Record<string, string>,
  clmId?: string
): { columns: string[]; rowTuples: string[][]; indices: Int32Array | null } {
  if (res.columns.length === 0) return res;

  const outColumns = [...res.columns];
  const lowerIdxMap = new Map<string, number>();
  for (let c = 0; c < outColumns.length; c++) {
    const low = outColumns[c].trim().toLowerCase();
    if (low && !lowerIdxMap.has(low)) lowerIdxMap.set(low, c);
  }

  const ensureCol = (name: string): number => {
    const existing = lowerIdxMap.get(name.toLowerCase());
    if (existing !== undefined) {
      outColumns[existing] = name;
      return existing;
    }
    const idx = outColumns.length;
    outColumns.push(name);
    lowerIdxMap.set(name.toLowerCase(), idx);
    return idx;
  };

  const teamOutIdx = ensureCol('Team');
  const logicOutIdx = ensureCol('Logic');
  const statusOutIdx = ensureCol('Lead_Status');

  const clmMappingOutIdx = lowerIdxMap.get('clm_mapping') ?? -1;
  const leadMappingSrcIdx = lowerIdxMap.get('lead_mapping') ?? -1;
  const skipClmMapping = Boolean(columnMapping?.CLM_Mapping?.trim());
  const fixedClmMappingVal = clmId ? getClmMappingForSubLead(clmId) : null;

  let yearColIdx = -1;
  let servedColIdx = -1;
  if (listName === 'retention_lead') {
    const colLookup = buildColumnIndexLookup(res.columns);
    const explicitYear = columnMapping?.Last_Served_Year?.trim();
    yearColIdx =
      explicitYear === COLUMN_MAPPING_NONE_SENTINEL
        ? -1
        : explicitYear
        ? resolveColumnIndexFromLookup(colLookup, res.rowTuples, explicitYear, false)
        : resolveColumnIndexFromLookup(colLookup, res.rowTuples, 'Last_Served_Year', true);

    const explicitServed = columnMapping?.Lifetime_Served?.trim();
    servedColIdx =
      explicitServed === COLUMN_MAPPING_NONE_SENTINEL
        ? -1
        : explicitServed
        ? resolveColumnIndexFromLookup(colLookup, res.rowTuples, explicitServed, false)
        : resolveColumnIndexFromLookup(colLookup, res.rowTuples, 'Lifetime_Served', true);
  }

  const skipTeam = Boolean(columnMapping?.Team?.trim());
  const skipLogic = Boolean(columnMapping?.Logic?.trim());
  const skipStatus = Boolean(columnMapping?.Lead_Status?.trim());

  const baseColCount = res.columns.length;
  const outColCount = outColumns.length;
  const activeCount = res.indices ? res.indices.length : res.rowTuples.length;
  const outTuples = new Array<string[]>(activeCount);

  for (let i = 0; i < activeCount; i++) {
    const srcTuple = res.rowTuples[res.indices ? res.indices[i] : i];
    const outTuple = new Array<string>(outColCount);
    for (let c = 0; c < baseColCount; c++) {
      const val = srcTuple[c] ?? '';
      outTuple[c] = val.trim() !== '' ? val : '-';
    }
    for (let c = baseColCount; c < outColCount; c++) {
      outTuple[c] = '-';
    }

    if (!skipClmMapping && clmMappingOutIdx >= 0) {
      if (fixedClmMappingVal !== null) {
        outTuple[clmMappingOutIdx] = fixedClmMappingVal.trim() !== '' ? fixedClmMappingVal : '-';
      } else if (leadMappingSrcIdx >= 0) {
        const val = srcTuple[leadMappingSrcIdx] ?? '';
        outTuple[clmMappingOutIdx] = val.trim() !== '' ? val : '-';
      }
    }

    const yearVal = yearColIdx >= 0 ? srcTuple[yearColIdx] ?? '' : '';
    const servedVal = servedColIdx >= 0 ? srcTuple[servedColIdx] ?? '' : '';
    const computed = computeAutoLeadColumnsForRow(listName, yearVal, servedVal);
    if (!skipTeam) outTuple[teamOutIdx] = computed.Team || '-';
    if (!skipLogic) outTuple[logicOutIdx] = computed.Logic || '-';
    if (!skipStatus) outTuple[statusOutIdx] = computed.Lead_Status || '-';
    outTuples[i] = outTuple;
  }

  return {
    columns: outColumns,
    rowTuples: outTuples,
    indices: null,
  };
}

function resolveDatasetForTarget(
  target: DatasetPreviewTarget,
  options?: { skipMetaColumns?: boolean }
): {
  columns: string[];
  rowTuples: string[][];
  indices: Int32Array | null;
} | null {
  const core = resolveDatasetForTargetCore(target);
  if (!core) return null;
  let res: {
    columns: string[];
    rowTuples: string[][];
    indices: Int32Array | null;
    rowMsisdns?: string[];
  } = core;

  if ('limit' in target && typeof target.limit === 'number' && Number.isFinite(target.limit)) {
    const cap = Math.max(0, Math.floor(target.limit));
    if (res.indices) {
      if (cap < res.indices.length) {
        res = {
          columns: res.columns,
          rowTuples: res.rowTuples,
          indices: res.indices.slice(0, cap),
          rowMsisdns: res.rowMsisdns,
        };
      }
    } else if (cap < res.rowTuples.length) {
      const sliced = new Int32Array(cap);
      for (let i = 0; i < cap; i++) sliced[i] = i;
      res = {
        columns: res.columns,
        rowTuples: res.rowTuples,
        indices: sliced,
        rowMsisdns: res.rowMsisdns,
      };
    }
  }

  let resolved = res.rowMsisdns
    ? applyLeftJoinsIfLoaded(res)
    : {
        columns: res.columns,
        rowTuples: res.rowTuples,
        indices: res.indices,
      };

  const targetListName: ReadyLeadListId | null =
    target.kind === 'lead'
      ? target.id
      : target.kind === 'retention_clm'
      ? 'retention_lead'
      : target.kind === 'clm_mapping'
      ? target.listName
      : null;

  const targetClmId: string | undefined =
    target.kind === 'clm_mapping' || target.kind === 'retention_clm'
      ? target.clmId
      : undefined;

  if (target.kind === 'clm_mapping' && (target.applyStandardColumns || target.columnMapping)) {
    resolved = projectStandardColumnsForResult(resolved, target.columnMapping, target.listName);
    if (!options?.skipMetaColumns) {
      resolved = appendAutoLeadMetaColumns(
        resolved,
        target.listName,
        target.columnMapping,
        targetClmId
      );
    }
  } else if (
    'visibleColumns' in target &&
    target.visibleColumns &&
    target.visibleColumns.length > 0
  ) {
    resolved = projectColumnsForResult(resolved, target.visibleColumns);
    if (targetListName && !options?.skipMetaColumns) {
      resolved = appendAutoLeadMetaColumns(resolved, targetListName, undefined, targetClmId);
    }
  } else if (targetListName && !options?.skipMetaColumns) {
    resolved = appendAutoLeadMetaColumns(resolved, targetListName, undefined, targetClmId);
  }
  return resolved;
}

const PLUS80_BUCKET_CODE_MAP = new Map<string, number>([
  ['plus_80_sec_new_reg_lead', 111],
  ['80+ S AQN Created=0', 112],
  ['80+ S AQN DHK', 113],
  ['80+ S AQN CTG', 114],
  ['80+ S AQN DHK Pathao', 115],
  ['80+ S AQN DHK Daraz', 116],
  ['80+ S AQN DHK H&C', 117],
  ['80+ S AQN DHK H&C Female', 118],
  ['80+ S AQN DHK gp star', 119],
]);

const EXT_AQN_BUCKET_CODE_MAP = new Map<string, number>([
  ['external_lead_DHK Daraz', 121],
  ['external_lead_CTG', 122],
  ['external_lead_DHK', 123],
  ['external_lead_DHK Pathao', 124],
  ['external_lead_DHK H&C', 125],
  ['external_lead_DHK H&C Female', 126],
  ['external_lead_DHK gp star', 127],
]);

function filterIndicesByBucketCode(
  codes: Uint8Array,
  targetCode: number,
  filteredIndices: Int32Array | null
): Int32Array {
  let count = 0;
  if (filteredIndices) {
    const n = filteredIndices.length;
    for (let i = 0; i < n; i++) {
      if (codes[filteredIndices[i]] === targetCode) count++;
    }
    const out = new Int32Array(count);
    let pos = 0;
    for (let i = 0; i < n; i++) {
      const rIdx = filteredIndices[i];
      if (codes[rIdx] === targetCode) out[pos++] = rIdx;
    }
    return out;
  }
  const n = codes.length;
  for (let i = 0; i < n; i++) {
    if (codes[i] === targetCode) count++;
  }
  const out = new Int32Array(count);
  let pos = 0;
  for (let i = 0; i < n; i++) {
    if (codes[i] === targetCode) out[pos++] = i;
  }
  return out;
}

function resolveDatasetForTargetCore(target: DatasetPreviewTarget): {
  columns: string[];
  rowTuples: string[][];
  indices: Int32Array | null;
  rowMsisdns?: string[];
} | null {
  if (target.kind === 'source') {
    const ds = cachedDatasets[target.key];
    return ds ? { columns: ds.columns, rowTuples: ds.rowTuples, indices: null } : null;
  }

  if (
    target.kind === 'retention_clm' ||
    (target.kind === 'clm_mapping' && target.listName === 'retention_lead')
  ) {
    const retentionLead = cachedLeadDatasets.retention_lead;
    if (!retentionLead) return null;
    const filtered = getFilteredLeadDataset('retention_lead', target.dndIds ?? [], target.filters);
    if (!filtered) return null;
    const targetCode = RETENTION_CLM_LIST_IDS.indexOf(target.clmId as any) + 1;
    const codes = retentionLead.rowBucketCodes;
    if (targetCode < 1 || !codes) {
      return {
        columns: filtered.columns,
        rowTuples: filtered.rowTuples,
        indices: new Int32Array(0),
        rowMsisdns: retentionLead.rowMsisdns,
      };
    }
    return {
      columns: filtered.columns,
      rowTuples: filtered.rowTuples,
      indices: filterIndicesByBucketCode(codes, targetCode, filtered.indices),
      rowMsisdns: retentionLead.rowMsisdns,
    };
  }

  if (target.kind === 'clm_mapping' && target.listName === 'zero_served_lead') {
    const zeroLead = cachedLeadDatasets.zero_served_lead;
    if (!zeroLead) return null;
    const filtered = getFilteredLeadDataset('zero_served_lead', target.dndIds ?? [], target.filters);
    if (!filtered) return null;
    const targetCode = target.clmId === 'zero_served_lead_17_to_21' ? 101 : 102;
    const codes = zeroLead.rowBucketCodes;
    if (!codes) {
      return {
        columns: filtered.columns,
        rowTuples: filtered.rowTuples,
        indices: new Int32Array(0),
        rowMsisdns: zeroLead.rowMsisdns,
      };
    }
    return {
      columns: filtered.columns,
      rowTuples: filtered.rowTuples,
      indices: filterIndicesByBucketCode(codes, targetCode, filtered.indices),
      rowMsisdns: zeroLead.rowMsisdns,
    };
  }

  if (target.kind === 'clm_mapping' && target.listName === 'internal_aqn_lead') {
    const internalLead = cachedLeadDatasets.internal_aqn_lead;
    if (!internalLead) return null;
    const filtered = getFilteredLeadDataset('internal_aqn_lead', target.dndIds ?? [], target.filters);
    if (!filtered) return null;
    const yrMatch = /^internal_aqn_lead_(\d+)$/.exec(target.clmId);
    const targetCode = yrMatch ? parseInt(yrMatch[1], 10) : -1;
    const codes = internalLead.rowBucketCodes;
    if (!codes || targetCode < 0) {
      return {
        columns: filtered.columns,
        rowTuples: filtered.rowTuples,
        indices: new Int32Array(0),
        rowMsisdns: internalLead.rowMsisdns,
      };
    }
    return {
      columns: filtered.columns,
      rowTuples: filtered.rowTuples,
      indices: filterIndicesByBucketCode(codes, targetCode, filtered.indices),
      rowMsisdns: internalLead.rowMsisdns,
    };
  }
  if (target.kind === 'clm_mapping' && target.listName === 'plus_80_sec_lead') {
    const plusLead = cachedLeadDatasets.plus_80_sec_lead;
    if (!plusLead) return null;
    const filtered = getFilteredLeadDataset('plus_80_sec_lead', target.dndIds ?? [], target.filters);
    if (!filtered) return null;
    const targetCode = PLUS80_BUCKET_CODE_MAP.get(target.clmId) ?? 113;
    const codes = plusLead.rowBucketCodes;
    if (!codes) {
      return {
        columns: filtered.columns,
        rowTuples: filtered.rowTuples,
        indices: new Int32Array(0),
        rowMsisdns: plusLead.rowMsisdns,
      };
    }
    return {
      columns: filtered.columns,
      rowTuples: filtered.rowTuples,
      indices: filterIndicesByBucketCode(codes, targetCode, filtered.indices),
      rowMsisdns: plusLead.rowMsisdns,
    };
  }

  if (target.kind === 'clm_mapping' && target.listName === 'external_aqn_lead') {
    const extLead = cachedLeadDatasets.external_aqn_lead;
    if (!extLead) return null;
    const filtered = getFilteredLeadDataset('external_aqn_lead', target.dndIds ?? [], target.filters);
    if (!filtered) return null;
    const targetCode = EXT_AQN_BUCKET_CODE_MAP.get(target.clmId) ?? 123;
    const codes = extLead.rowBucketCodes;
    if (!codes) {
      return {
        columns: filtered.columns,
        rowTuples: filtered.rowTuples,
        indices: new Int32Array(0),
        rowMsisdns: extLead.rowMsisdns,
      };
    }
    return {
      columns: filtered.columns,
      rowTuples: filtered.rowTuples,
      indices: filterIndicesByBucketCode(codes, targetCode, filtered.indices),
      rowMsisdns: extLead.rowMsisdns,
    };
  }

  if (target.kind === 'clm_mapping') {
    const filtered = getFilteredLeadDataset(target.listName, target.dndIds ?? [], target.filters);
    const leadDs = cachedLeadDatasets[target.listName];
    return filtered
      ? {
          columns: filtered.columns,
          rowTuples: filtered.rowTuples,
          indices: filtered.indices,
          rowMsisdns: leadDs?.rowMsisdns,
        }
      : null;
  }

  if (target.kind === 'final_lead') {
    const combined = buildFinalLeadCombinedRows(
      target.listName,
      target.dndMappings,
      target.filters,
      target.selectedLeadCounts,
      target.columnRules,
      undefined,
      undefined,
      target.listColumnMappings,
      target.excludedLists
    );
    return {
      columns: combined.columns,
      rowTuples: combined.rowTuples,
      indices: null,
    };
  }

  const filtered = getFilteredLeadDataset(target.id, target.dndIds ?? [], target.filters);
  const leadDs = cachedLeadDatasets[target.id];
  return filtered
    ? {
        columns: filtered.columns,
        rowTuples: filtered.rowTuples,
        indices: filtered.indices,
        rowMsisdns: leadDs?.rowMsisdns,
      }
    : null;
}

export const FINAL_LEAD_META_COLUMNS = {
  LIST_NAME: '__meta_list_name__',
  MAIN_LEAD_MAPPING: '__meta_main_lead_mapping__',
  SUB_LEAD_MAPPING: '__meta_sub_lead_mapping__',
  CLM_MAPPING: '__meta_clm_mapping__',
  TEAM: '__meta_team__',
  LOGIC: '__meta_logic__',
  LEAD_STATUS: '__meta_lead_status__',
} as const;

export interface FinalLeadSegmentBreakdown {
  clmId: ClmMappingId;
  listName: ReadyLeadListId;
  mainLeadMapping: string;
  sourceLabel: string;
  afterExclude: number;
  leadLimit: number;
  selectedCount: number;
  isLoaded: boolean;
}

export interface FinalLeadListSummary {
  listName: ReadyLeadListId;
  segments: FinalLeadSegmentBreakdown[];
  totalAfterExclude: number;
  totalLeadLimit: number;
  totalSelected: number;
  isLoaded: boolean;
  outputColumns: string[];
}

export interface FinalLeadCombinedResult {
  columns: string[];
  rowTuples: string[][];
  totalSelected: number;
  segments: FinalLeadSegmentBreakdown[];
}

function getLeadLimitColumnsForList(listName: ReadyLeadListId): string[] {
  const ds = cachedLeadDatasets[listName];
  if (!ds) return [];
  const joinedCols = getColumnsForReadyLeadList(listName);
  if (listName === 'retention_lead' || listName === 'zero_served_lead') {
    const { outColumns } = matchVisibleColumnIndices(
      joinedCols,
      ds.rowTuples,
      RETENTION_ZERO_SERVED_LEAD_LIMIT_COLUMNS
    );
    return outColumns.length > 0 ? outColumns : joinedCols;
  }
  return joinedCols;
}

function getSourceColumnsUnionForList(listName: ReadyLeadListId | 'all'): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushCols = (cols: string[] | undefined) => {
    if (!cols) return;
    for (const c of cols) {
      if (!c || seen.has(c)) continue;
      seen.add(c);
      out.push(c);
    }
  };

  if (listName === 'all') {
    for (const spec of READY_LEAD_SPECS) {
      pushCols(getLeadLimitColumnsForList(spec.id));
    }
  } else {
    pushCols(getLeadLimitColumnsForList(listName));
  }
  return out;
}

function createAutoExtraRules(): FinalLeadColumnRule[] {
  const sourceByCol: Record<string, string> = {
    Team: FINAL_LEAD_META_COLUMNS.TEAM,
    Logic: FINAL_LEAD_META_COLUMNS.LOGIC,
    Lead_Status: FINAL_LEAD_META_COLUMNS.LEAD_STATUS,
  };
  return AUTO_EXTRA_LEAD_COLUMNS.map((col, idx) => ({
    id: `auto_extra_${idx}_${col}`,
    outputName: col,
    sourceColumn: sourceByCol[col] ?? col,
    defaultValue: '',
    enabled: true,
    isCustom: true,
  }));
}

function appendMissingAutoExtraRules(rules: FinalLeadColumnRule[]): FinalLeadColumnRule[] {
  const existingNames = new Set(
    rules.map((r) => r.outputName.trim().toLowerCase()).filter(Boolean)
  );
  const extras = createAutoExtraRules().filter(
    (r) => !existingNames.has(r.outputName.trim().toLowerCase())
  );
  return extras.length > 0 ? [...rules, ...extras] : rules;
}

function createStandardRule(col: string, idx: number): FinalLeadColumnRule {
  if (col === 'Team') {
    return {
      id: `auto_${idx}_${col}`,
      outputName: col,
      sourceColumn: FINAL_LEAD_META_COLUMNS.TEAM,
      defaultValue: '',
      enabled: true,
      isCustom: true,
    };
  }
  if (col === 'Logic') {
    return {
      id: `auto_${idx}_${col}`,
      outputName: col,
      sourceColumn: FINAL_LEAD_META_COLUMNS.LOGIC,
      defaultValue: '',
      enabled: true,
      isCustom: true,
    };
  }
  if (col === 'Lead_Status') {
    return {
      id: `auto_${idx}_${col}`,
      outputName: col,
      sourceColumn: FINAL_LEAD_META_COLUMNS.LEAD_STATUS,
      defaultValue: '',
      enabled: true,
      isCustom: true,
    };
  }
  return {
    id: `auto_${idx}_${col}`,
    outputName: col,
    sourceColumn: col,
    defaultValue: '',
    enabled: true,
    isCustom: false,
  };
}

function resolveEffectiveProjectionRules(
  sourceUnionCols: string[],
  columnRules: FinalLeadColumnRule[]
): FinalLeadColumnRule[] {
  const baseStandardCols =
    STANDARD_LEAD_COLUMNS.length > 0 ? [...STANDARD_LEAD_COLUMNS] : sourceUnionCols;

  if (!columnRules || columnRules.length === 0) {
    const base = baseStandardCols.map((col, idx) => createStandardRule(col, idx));
    return appendMissingAutoExtraRules(base);
  }

  const hasNonCustomRules = columnRules.some((r) => !r.isCustom);
  if (!hasNonCustomRules) {
    const customEnabled = columnRules.filter(
      (r) => r.enabled && r.outputName.trim().length > 0
    );
    const base: FinalLeadColumnRule[] = baseStandardCols.map((col, idx) =>
      createStandardRule(col, idx)
    );
    return appendMissingAutoExtraRules([...base, ...customEnabled]);
  }

  const configuredNamesLower = new Set(
    columnRules.map((r) => r.outputName.trim().toLowerCase()).filter(Boolean)
  );
  const activeConfigured = columnRules.filter(
    (r) => r.enabled && r.outputName.trim().length > 0
  );
  const missingAuto = createAutoExtraRules().filter(
    (r) => !configuredNamesLower.has(r.outputName.trim().toLowerCase())
  );
  return [...activeConfigured, ...missingAuto];
}

function resolveTemplateValue(
  rawTemplate: string,
  meta: { listName: ReadyLeadListId; mainLeadMapping: string; subLeadMapping: ClmMappingId }
): string {
  if (!rawTemplate) return '';
  if (rawTemplate.indexOf('{') < 0) return rawTemplate;
  return rawTemplate
    .replace(/\{list_name\}/gi, meta.listName)
    .replace(/\{main_lead_mapping\}/gi, meta.mainLeadMapping)
    .replace(/\{sub_lead_mapping\}/gi, meta.subLeadMapping);
}

export const RETENTION_22_TO_27_TARGET = 3550;
export const RETENTION_TOTAL_LIMIT = 5000;

function allocateGroupProportional(eligibles: number[], target: number): number[] {
  const result = new Array<number>(eligibles.length).fill(0);
  if (target <= 0 || eligibles.length === 0) return result;

  const totalEligible = eligibles.reduce((sum, val) => sum + val, 0);
  if (totalEligible <= 0) return result;
  if (totalEligible <= target) {
    return eligibles.slice();
  }

  const remainders: Array<{ idx: number; frac: number }> = [];
  let allocatedSum = 0;

  for (let i = 0; i < eligibles.length; i++) {
    const cap = eligibles[i];
    if (cap <= 0) {
      result[i] = 0;
      continue;
    }
    const exact = (cap * target) / totalEligible;
    const base = Math.min(cap, Math.floor(exact));
    result[i] = base;
    allocatedSum += base;
    if (base < cap) {
      remainders.push({ idx: i, frac: exact - base });
    }
  }

  let remaining = target - allocatedSum;
  if (remaining > 0 && remainders.length > 0) {
    remainders.sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.idx - b.idx));
    for (let k = 0; k < remainders.length && remaining > 0; k++) {
      const idx = remainders[k].idx;
      if (result[idx] < eligibles[idx]) {
        result[idx]++;
        remaining--;
      }
    }
  }

  return result;
}

export function computeEffectiveSelectedLeadMap(
  summaries: ClmMappingSummary[],
  selectedLeadCounts: SelectedLeadCountMap
): Map<string, number> {
  const effectiveMap = new Map<string, number>();

  const retention22to27: ClmMappingSummary[] = [];
  const retention17to21: ClmMappingSummary[] = [];
  const retentionOther: ClmMappingSummary[] = [];

  const getEligible = (s: ClmMappingSummary): number => {
    if (!s.isLoaded || s.rowCount <= 0) return 0;
    const userVal = selectedLeadCounts?.[s.id];
    if (userVal !== undefined && userVal !== null) {
      const rawLimit = Math.max(0, Math.floor(userVal));
      return Math.min(rawLimit, s.rowCount);
    }
    // Default: all available rows in this segment
    return s.rowCount;
  };

  for (const s of summaries) {
    const eligible = getEligible(s);

    if (s.listName === 'retention_lead') {
      if (s.mainLeadMapping === '22_to_27') {
        retention22to27.push(s);
      } else if (s.mainLeadMapping === '17_to_21') {
        retention17to21.push(s);
      } else {
        retentionOther.push(s);
      }
    } else {
      effectiveMap.set(s.id, eligible);
    }
  }

  const eligibles22 = retention22to27.map(getEligible);
  const eligibles17 = retention17to21.map(getEligible);
  const eligiblesOther = retentionOther.map(getEligible);

  const total22 = eligibles22.reduce((sum, v) => sum + v, 0);
  const total17 = eligibles17.reduce((sum, v) => sum + v, 0);
  const totalOther = eligiblesOther.reduce((sum, v) => sum + v, 0);

  // 22_to_27 takes up to 3550; if < 3550 after limit check, 17_to_21 takes the remainder up to 5000 total
  const taken22 = Math.min(total22, RETENTION_22_TO_27_TARGET);
  const remainingAfter22 = Math.max(0, RETENTION_TOTAL_LIMIT - taken22);
  const taken17 = Math.min(total17, remainingAfter22);
  const remainingAfter17 = Math.max(0, remainingAfter22 - taken17);
  const takenOther = Math.min(totalOther, remainingAfter17);

  const alloc22 = allocateGroupProportional(eligibles22, taken22);
  const alloc17 = allocateGroupProportional(eligibles17, taken17);
  const allocOther = allocateGroupProportional(eligiblesOther, takenOther);

  for (let i = 0; i < retention22to27.length; i++) {
    effectiveMap.set(retention22to27[i].id, alloc22[i]);
  }
  for (let i = 0; i < retention17to21.length; i++) {
    effectiveMap.set(retention17to21[i].id, alloc17[i]);
  }
  for (let i = 0; i < retentionOther.length; i++) {
    effectiveMap.set(retentionOther[i].id, allocOther[i]);
  }

  return effectiveMap;
}

export function buildFinalLeadCombinedRows(
  listName: ReadyLeadListId | 'all',
  dndMappings: Partial<LeadDndMappingMap>,
  filters: CallDetailsFilterConfig | undefined,
  selectedLeadCounts: SelectedLeadCountMap,
  columnRules: FinalLeadColumnRule[] = [],
  maxRows?: number,
  precomputedSummaries?: ClmMappingSummary[],
  listColumnMappings?: ListColumnMappingMap,
  excludedLists?: ReadyLeadListId[]
): FinalLeadCombinedResult {
  const capTotal =
    typeof maxRows === 'number' && Number.isFinite(maxRows) ? Math.max(0, Math.floor(maxRows)) : Infinity;
  const combinedCacheKey = `${datasetEpoch}|${listName}|${capTotal}|${buildFiltersKey(filters)}|${JSON.stringify(dndMappings)}|${JSON.stringify(selectedLeadCounts)}|${JSON.stringify(columnRules)}|${JSON.stringify(listColumnMappings ?? null)}|${(excludedLists ?? []).join(',')}`;
  const cachedCombined = cachedFinalLeadCombinedMap.get(combinedCacheKey);
  if (cachedCombined) {
    return cachedCombined;
  }

  const summaries = precomputedSummaries ?? getClmMappingSummaries(dndMappings, filters);
  const effectiveSelectedMap = computeEffectiveSelectedLeadMap(summaries, selectedLeadCounts);
  const excludedSet =
    excludedLists && excludedLists.length > 0 ? new Set<ReadyLeadListId>(excludedLists) : null;
  const targetDefs =
    listName === 'all'
      ? excludedSet
        ? summaries.filter((s) => !excludedSet.has(s.listName))
        : summaries
      : summaries.filter(
          (s) => s.listName === listName && (!excludedSet || !excludedSet.has(s.listName))
        );

  const segments: FinalLeadSegmentBreakdown[] = targetDefs.map((s) => {
    const rawLimit =
      selectedLeadCounts?.[s.id] !== undefined
        ? Math.max(0, Math.floor(selectedLeadCounts[s.id]!))
        : s.rowCount;
    const selectedCount = effectiveSelectedMap.get(s.id) ?? 0;
    return {
      clmId: s.id,
      listName: s.listName,
      mainLeadMapping: s.mainLeadMapping,
      sourceLabel: s.sourceLabel,
      afterExclude: s.rowCount,
      leadLimit: rawLimit,
      selectedCount,
      isLoaded: s.isLoaded,
    };
  });

  const totalSelected = segments.reduce((sum, seg) => sum + seg.selectedCount, 0);
  let activeSegments = segments.filter((seg) => seg.selectedCount > 0);
  if (activeSegments.length === 0 && segments.some((s) => s.afterExclude > 0)) {
    activeSegments = segments
      .filter((s) => s.afterExclude > 0)
      .map((s) => ({ ...s, selectedCount: s.afterExclude }));
  }

  const unionCols = STANDARD_LEAD_COLUMNS.length > 0 ? [] : getSourceColumnsUnionForList(listName);
  const effectiveRules = resolveEffectiveProjectionRules(unionCols, columnRules);
  const outputColumns = effectiveRules.map((r) => r.outputName.trim());

  if (effectiveRules.length === 0 || activeSegments.length === 0) {
    const emptyResult: FinalLeadCombinedResult = {
      columns: outputColumns,
      rowTuples: [],
      totalSelected,
      segments,
    };
    if (cachedFinalLeadCombinedMap.size >= 6) {
      const oldestKey = cachedFinalLeadCombinedMap.keys().next().value;
      if (oldestKey !== undefined) cachedFinalLeadCombinedMap.delete(oldestKey);
    }
    cachedFinalLeadCombinedMap.set(combinedCacheKey, emptyResult);
    return emptyResult;
  }

  const rowTuples: string[][] = [];
  const seenMsisdns = new Set<string>();
  const msisdnOutColIdx = outputColumns.findIndex(
    (col) => col.toLowerCase().replace(/[\s_-]+/g, '') === 'msisdn'
  );

  const schemaPlanCache = new Map<
    string,
    {
      ruleColIndices: number[];
      ruleLiteralOverrides: Array<string | null>;
      needsAutoCompute: boolean;
      retYearIdx: number;
      retServedIdx: number;
      msisdnFallbackSrcIdx: number;
    }
  >();

  for (const seg of activeSegments) {
    if (rowTuples.length >= capTotal) break;
    const ds = resolveDatasetForTarget(
      {
        kind: 'clm_mapping',
        clmId: seg.clmId,
        listName: seg.listName,
        title: seg.clmId,
        subtitle: '',
        dndIds: dndMappings[seg.listName] ?? [],
        filters,
        limit: Math.min(seg.selectedCount, capTotal - rowTuples.length),
      },
      { skipMetaColumns: true }
    );
    if (!ds) continue;

    const srcCount = ds.indices ? ds.indices.length : ds.rowTuples.length;
    const schemaKey = `${seg.listName}\u0001${ds.columns.join('\u0000')}`;
    let plan = schemaPlanCache.get(schemaKey);

    if (!plan) {
      const exactIndexMap = new Map<string, number>();
      const lowerIndexMap = new Map<string, number>();
      const normIndexMap = new Map<string, number>();
      for (let c = 0; c < ds.columns.length; c++) {
        const colName = ds.columns[c].trim();
        if (!exactIndexMap.has(colName)) exactIndexMap.set(colName, c);
        const lower = colName.toLowerCase();
        if (!lowerIndexMap.has(lower)) lowerIndexMap.set(lower, c);
        const norm = lower.replace(/[\s_-]+/g, '');
        if (norm && !normIndexMap.has(norm)) normIndexMap.set(norm, c);
      }

      const listMap = listColumnMappings?.[seg.listName];
      let phoneFallbackIdx: number | null = null;
      const ruleLiteralOverrides = new Array<string | null>(effectiveRules.length).fill(null);
      const ruleColIndices = effectiveRules.map((rule, rulePos) => {
        const rawSrc = rule.sourceColumn.trim();
        if (!rawSrc) return -1;
        if (rawSrc === FINAL_LEAD_META_COLUMNS.LIST_NAME) return -2;
        if (rawSrc === FINAL_LEAD_META_COLUMNS.MAIN_LEAD_MAPPING) return -3;
        if (rawSrc === FINAL_LEAD_META_COLUMNS.SUB_LEAD_MAPPING) return -4;

        const explicitOverride =
          listMap?.[rule.outputName.trim()]?.trim() ?? listMap?.[rawSrc]?.trim();
        if (explicitOverride === COLUMN_MAPPING_NONE_SENTINEL) {
          return -1;
        }

        if (!explicitOverride) {
          const outNorm = rule.outputName.trim().toLowerCase().replace(/[\s_-]+/g, '');
          if (outNorm === 'customerstatusdetails') {
            const defaultCustomerStatus = DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST[seg.listName];
            if (defaultCustomerStatus) {
              ruleLiteralOverrides[rulePos] = defaultCustomerStatus;
              return -9;
            }
          }
          if (rawSrc === FINAL_LEAD_META_COLUMNS.TEAM) return -5;
          if (rawSrc === FINAL_LEAD_META_COLUMNS.LOGIC) return -6;
          if (rawSrc === FINAL_LEAD_META_COLUMNS.LEAD_STATUS) return -7;
          if (
            rawSrc === FINAL_LEAD_META_COLUMNS.CLM_MAPPING ||
            (rawSrc.toLowerCase() === 'clm_mapping' &&
              rule.outputName.trim().toLowerCase() === 'clm_mapping')
          ) {
            return -8;
          }
        }

        const src = explicitOverride || rawSrc;
        const exact = exactIndexMap.get(src);
        if (exact !== undefined) return exact;
        const lowerKey = src.toLowerCase();
        const lower = lowerIndexMap.get(lowerKey);
        if (lower !== undefined) return lower;
        const normKey = lowerKey.replace(/[\s_-]+/g, '');
        const norm = normIndexMap.get(normKey);
        if (norm !== undefined) return norm;
        if (!explicitOverride && normKey === 'clmmapping') {
          const mapped = lowerIndexMap.get('lead_mapping') ?? normIndexMap.get('leadmapping');
          if (mapped !== undefined) return mapped;
        }
        if (!explicitOverride && normKey === 'msisdn') {
          if (phoneFallbackIdx === null) {
            phoneFallbackIdx = detectPhoneColumnFromTuples(ds.columns, ds.rowTuples);
          }
          if (phoneFallbackIdx >= 0) return phoneFallbackIdx;
        }
        if (explicitOverride) {
          ruleLiteralOverrides[rulePos] = explicitOverride;
          return -9;
        }
        return -1;
      });

      const needsAutoCompute = ruleColIndices.some((idx) => idx <= -5 && idx >= -7);
      let retYearIdx = -1;
      let retServedIdx = -1;
      if (needsAutoCompute && seg.listName === 'retention_lead') {
        const retLookup: ColumnIndexLookup = {
          columns: ds.columns,
          exactMap: exactIndexMap,
          lowerMap: lowerIndexMap,
          normMap: normIndexMap,
        };
        const explicitYear = listMap?.Last_Served_Year?.trim();
        retYearIdx =
          explicitYear === COLUMN_MAPPING_NONE_SENTINEL
            ? -1
            : explicitYear
            ? resolveColumnIndexFromLookup(retLookup, ds.rowTuples, explicitYear, false)
            : resolveColumnIndexFromLookup(retLookup, ds.rowTuples, 'Last_Served_Year', true);

        const explicitServed = listMap?.Lifetime_Served?.trim();
        retServedIdx =
          explicitServed === COLUMN_MAPPING_NONE_SENTINEL
            ? -1
            : explicitServed
            ? resolveColumnIndexFromLookup(retLookup, ds.rowTuples, explicitServed, false)
            : resolveColumnIndexFromLookup(retLookup, ds.rowTuples, 'Lifetime_Served', true);
      }

      const msisdnFallbackSrcIdx =
        lowerIndexMap.get('msisdn') ??
        normIndexMap.get('msisdn') ??
        detectPhoneColumnFromTuples(ds.columns, ds.rowTuples);

      plan = {
        ruleColIndices,
        ruleLiteralOverrides,
        needsAutoCompute,
        retYearIdx,
        retServedIdx,
        msisdnFallbackSrcIdx,
      };
      schemaPlanCache.set(schemaKey, plan);
    }

    const {
      ruleColIndices,
      ruleLiteralOverrides,
      needsAutoCompute,
      retYearIdx,
      retServedIdx,
      msisdnFallbackSrcIdx,
    } = plan;

    const ruleDefaults = effectiveRules.map((rule) => {
      const resolved = resolveTemplateValue(rule.defaultValue ?? '', {
        listName: seg.listName,
        mainLeadMapping: seg.mainLeadMapping,
        subLeadMapping: seg.clmId,
      });
      return resolved.trim() !== '' ? resolved : '-';
    });

    const clmMappedVal = getClmMappingForSubLead(seg.clmId) || '-';
    const outColCount = effectiveRules.length;
    const indices = ds.indices;
    const tuples = ds.rowTuples;

    const msisdnRuleSrcIdx = msisdnOutColIdx >= 0 ? ruleColIndices[msisdnOutColIdx] : -1;
    const msisdnSrcIdx =
      msisdnRuleSrcIdx >= 0
        ? msisdnRuleSrcIdx
        : msisdnRuleSrcIdx === -9
        ? -9
        : msisdnFallbackSrcIdx;
    const msisdnLiteralVal = msisdnRuleSrcIdx === -9 ? ruleLiteralOverrides[msisdnOutColIdx] ?? '' : '';

    for (let i = 0; i < srcCount; i++) {
      if (rowTuples.length >= capTotal) break;
      const srcTuple = tuples[indices ? indices[i] : i];

      const rawMsisdn =
        msisdnSrcIdx >= 0
          ? srcTuple[msisdnSrcIdx] ?? ''
          : msisdnSrcIdx === -9
          ? msisdnLiteralVal
          : '';
      if (rawMsisdn && rawMsisdn !== '-') {
        const norm11 = normalizeMsisdn11(rawMsisdn);
        let msisdnKey = '';
        if (norm11) {
          msisdnKey = norm11.slice(-10);
        } else {
          const trimmedM = rawMsisdn.trim();
          if (trimmedM && trimmedM !== '-') {
            const digits = trimmedM.replace(/\D/g, '');
            msisdnKey = digits.length >= 10 ? digits.slice(-10) : trimmedM.toLowerCase();
          }
        }
        if (msisdnKey) {
          if (seenMsisdns.has(msisdnKey)) {
            continue;
          }
          seenMsisdns.add(msisdnKey);
        }
      }

      const outTuple = new Array<string>(outColCount);

      const autoComputed = needsAutoCompute
        ? computeAutoLeadColumnsForRow(
            seg.listName,
            retYearIdx >= 0 ? srcTuple[retYearIdx] ?? '' : '',
            retServedIdx >= 0 ? srcTuple[retServedIdx] ?? '' : ''
          )
        : null;

      for (let c = 0; c < outColCount; c++) {
        const srcIdx = ruleColIndices[c];
        if (srcIdx >= 0) {
          const val = srcTuple[srcIdx] ?? '';
          outTuple[c] = val.trim() !== '' ? val : ruleDefaults[c];
        } else if (srcIdx === -9) {
          const litVal = ruleLiteralOverrides[c] ?? '';
          outTuple[c] = litVal.trim() !== '' ? litVal : ruleDefaults[c];
        } else if (srcIdx === -1) {
          outTuple[c] = ruleDefaults[c];
        } else if (srcIdx === -2) {
          outTuple[c] = seg.listName || ruleDefaults[c];
        } else if (srcIdx === -3) {
          outTuple[c] = seg.mainLeadMapping || ruleDefaults[c];
        } else if (srcIdx === -4) {
          outTuple[c] = seg.clmId || ruleDefaults[c];
        } else if (srcIdx === -5) {
          const v = autoComputed ? autoComputed.Team : '';
          outTuple[c] = v.trim() !== '' ? v : ruleDefaults[c];
        } else if (srcIdx === -6) {
          const v = autoComputed ? autoComputed.Logic : '';
          outTuple[c] = v.trim() !== '' ? v : ruleDefaults[c];
        } else if (srcIdx === -7) {
          const v = autoComputed ? autoComputed.Lead_Status : '';
          outTuple[c] = v.trim() !== '' ? v : ruleDefaults[c];
        } else {
          outTuple[c] = clmMappedVal || ruleDefaults[c];
        }
      }
      rowTuples.push(outTuple);
    }
  }

  const result: FinalLeadCombinedResult = {
    columns: outputColumns,
    rowTuples,
    totalSelected: capTotal === Infinity ? rowTuples.length : totalSelected,
    segments,
  };
  if (cachedFinalLeadCombinedMap.size >= 6) {
    const oldestKey = cachedFinalLeadCombinedMap.keys().next().value;
    if (oldestKey !== undefined) cachedFinalLeadCombinedMap.delete(oldestKey);
  }
  cachedFinalLeadCombinedMap.set(combinedCacheKey, result);
  return result;
}

export function getFinalLeadSummaries(
  dndMappings: Partial<LeadDndMappingMap>,
  filters: CallDetailsFilterConfig | undefined,
  selectedLeadCounts: SelectedLeadCountMap,
  columnRules: FinalLeadColumnRule[] = [],
  customPaths: CustomPathDefinition[] = [],
  excludedLists?: ReadyLeadListId[]
): FinalLeadListSummary[] {
  const clmSummaries = getClmMappingSummaries(dndMappings, filters, customPaths);
  const effectiveSelectedMap = computeEffectiveSelectedLeadMap(clmSummaries, selectedLeadCounts);
  const excludedSet =
    excludedLists && excludedLists.length > 0 ? new Set<ReadyLeadListId>(excludedLists) : null;

  const orderedListNames: ReadyLeadListId[] = [];
  const byList = new Map<ReadyLeadListId, ClmMappingSummary[]>();
  for (const item of clmSummaries) {
    if (excludedSet && excludedSet.has(item.listName)) continue;
    let bucket = byList.get(item.listName);
    if (!bucket) {
      bucket = [];
      byList.set(item.listName, bucket);
      orderedListNames.push(item.listName);
    }
    bucket.push(item);
  }

  const sharedStandardOutputCols =
    STANDARD_LEAD_COLUMNS.length > 0
      ? resolveEffectiveProjectionRules([], columnRules).map((r) => r.outputName.trim())
      : null;

  return orderedListNames.map((listName) => {
    const items = byList.get(listName) ?? [];
    let totalAfterExclude = 0;
    let totalLeadLimit = 0;
    let totalSelected = 0;
    let isLoaded = false;

    const segments: FinalLeadSegmentBreakdown[] = items.map((s) => {
      const rawLimit =
        selectedLeadCounts?.[s.id] !== undefined
          ? Math.max(0, Math.floor(selectedLeadCounts[s.id]!))
          : s.rowCount;
      const selectedCount = effectiveSelectedMap.get(s.id) ?? 0;
      totalAfterExclude += s.rowCount;
      totalLeadLimit += rawLimit;
      totalSelected += selectedCount;
      if (s.isLoaded) isLoaded = true;
      return {
        clmId: s.id,
        listName: s.listName,
        mainLeadMapping: s.mainLeadMapping,
        sourceLabel: s.sourceLabel,
        afterExclude: s.rowCount,
        leadLimit: rawLimit,
        selectedCount,
        isLoaded: s.isLoaded,
      };
    });

    const outputColumns =
      sharedStandardOutputCols ??
      resolveEffectiveProjectionRules(getSourceColumnsUnionForList(listName), columnRules).map(
        (r) => r.outputName.trim()
      );

    return {
      listName,
      segments,
      totalAfterExclude,
      totalLeadLimit,
      totalSelected,
      isLoaded,
      outputColumns,
    };
  });
}

const MONTH_NAMES_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function formatTargetDateForFilename(dateIso?: string): string {
  if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso.trim())) {
    const [yStr, mStr, dStr] = dateIso.trim().split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const day = Number(dStr);
    if (monthIdx >= 0 && monthIdx < 12 && day >= 1 && day <= 31 && year >= 1900) {
      return `${String(day).padStart(2, '0')}-${MONTH_NAMES_FULL[monthIdx]}-${year}`;
    }
  }
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}-${MONTH_NAMES_FULL[now.getMonth()]}-${now.getFullYear()}`;
}

function isFemaleGender(val: string): boolean {
  const g = (val || '').trim().toLowerCase();
  return g === 'female' || g === 'f' || g === 'woman' || g.includes('female');
}

function hasSbuLeadValue(val: string): boolean {
  const s = (val || '').trim().toLowerCase();
  return (
    s !== '' &&
    s !== 'none' &&
    s !== 'null' &&
    s !== 'nan' &&
    s !== '-' &&
    s !== '0' &&
    s !== 'undefined'
  );
}

export interface MainCohortYearRow {
  year: number;
  cohort: number;
  ratio: number;
  female: number;
  secondSbu: number;
  thirdSbu: number;
  fourthSbu: number;
}

export interface MainCohortClmRow {
  clmMapping: string;
  count17_21: number;
  count22_26: number;
  total: number;
}

export interface MainCohortSummaryData {
  totalRowsInMainCohort: number;
  group1Years: MainCohortYearRow[];
  group2Years: MainCohortYearRow[];
  group1Sum: number;
  group1Ratio: number;
  group2Sum: number;
  group2Ratio: number;
  grandTotal: number;
  totalFemale: number;
  totalSecondSbu: number;
  totalThirdSbu: number;
  totalFourthSbu: number;
  clmGroup1Rows: MainCohortClmRow[];
  clmGroup2Rows: MainCohortClmRow[];
  clmGroup1Sum: number;
  clmGroup1Ratio: number;
  clmGroup2Sum: number;
  clmGroup2Ratio: number;
  clmTotal17_21: number;
  clmTotal22_26: number;
  clmGrandTotal: number;
}

const ALLOWED_SUMMARY_YEARS = new Set<number>([
  2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017,
]);

function getClmSortRank(k: string): number {
  const low = k.toLowerCase();
  if (low.startsWith('ac_') || low === 'ac') return 0;
  if (low.startsWith('appliance_') || low === 'appliance') return 1;
  if (low.startsWith('beauty_') || low.startsWith('glow_')) return 2;
  if (low.startsWith('cleaning_') || low === 'cleaning') return 3;
  if (low.startsWith('shifting_renovation')) return 4;
  if (low.startsWith('other_sbu_lead')) return 5;
  if (low.startsWith('zero_served')) return 6;
  if (low.startsWith('internal_aqn')) return 7;
  return 8;
}

function sortClmGroup(a: string, b: string): number {
  const ra = getClmSortRank(a);
  const rb = getClmSortRank(b);
  if (ra !== rb) return ra - rb;
  return a.localeCompare(b);
}

export function computeMainCohortSummaryData(
  combined: FinalLeadCombinedResult
): MainCohortSummaryData {
  const colLower = combined.columns.map((c) =>
    c.toLowerCase().trim().replace(/[\s_-]+/g, '')
  );
  let yearIdx = colLower.findIndex(
    (c) => c === 'lastservedyear' || c.includes('servedyear')
  );
  if (yearIdx === -1) {
    yearIdx = colLower.findIndex((c) => c === 'year');
  }
  const genderIdx = colLower.findIndex((c) => c === 'gender' || c === 'sex');
  const secondSbuIdx = colLower.findIndex(
    (c) =>
      c === 'secondmainsbu' ||
      c === '2ndmainsbu' ||
      c === '2ndsbu' ||
      c.includes('secondsbu') ||
      c.includes('secondmain')
  );
  const thirdSbuIdx = colLower.findIndex(
    (c) =>
      c === 'thirdmainsbu' ||
      c === '3rdmainsbu' ||
      c === '3rdsbu' ||
      c.includes('thirdsbu') ||
      c.includes('thirdmain')
  );
  const fourthSbuIdx = colLower.findIndex(
    (c) =>
      c === 'fourthmainsbu' ||
      c === '4thmainsbu' ||
      c === '4thsbu' ||
      c.includes('fourthsbu') ||
      c.includes('fourthmain')
  );
  const clmMappingIdx = colLower.findIndex(
    (c) => c === 'clmmapping' || c === 'subleadmapping' || c === 'leadmapping'
  );

  interface YearMetrics {
    cohort: number;
    female: number;
    secondSbu: number;
    thirdSbu: number;
    fourthSbu: number;
  }

  const yearMetricsMap = new Map<number, YearMetrics>();

  interface ClmMetrics {
    count17_21: number;
    count22_26: number;
  }
  const clmMetricsMap = new Map<string, ClmMetrics>();

  for (const tuple of combined.rowTuples) {
    if (yearIdx < 0) continue;
    const yr = parseLastServedYear(tuple[yearIdx]);
    if (yr === null || !ALLOWED_SUMMARY_YEARS.has(yr)) {
      continue;
    }

    let yMet = yearMetricsMap.get(yr);
    if (!yMet) {
      yMet = { cohort: 0, female: 0, secondSbu: 0, thirdSbu: 0, fourthSbu: 0 };
      yearMetricsMap.set(yr, yMet);
    }
    yMet.cohort++;

    const genderVal = genderIdx >= 0 ? tuple[genderIdx] ?? '' : '';
    if (isFemaleGender(genderVal)) {
      yMet.female++;
    }

    const secondVal = secondSbuIdx >= 0 ? tuple[secondSbuIdx] ?? '' : '';
    if (hasSbuLeadValue(secondVal)) {
      yMet.secondSbu++;
    }

    const thirdVal = thirdSbuIdx >= 0 ? tuple[thirdSbuIdx] ?? '' : '';
    if (hasSbuLeadValue(thirdVal)) {
      yMet.thirdSbu++;
    }

    const fourthVal = fourthSbuIdx >= 0 ? tuple[fourthSbuIdx] ?? '' : '';
    if (hasSbuLeadValue(fourthVal)) {
      yMet.fourthSbu++;
    }

    const rawClm = (clmMappingIdx >= 0 ? tuple[clmMappingIdx] ?? '' : '').trim();
    const clmCategory = rawClm || '(Blank)';

    let cMet = clmMetricsMap.get(clmCategory);
    if (!cMet) {
      cMet = { count17_21: 0, count22_26: 0 };
      clmMetricsMap.set(clmCategory, cMet);
    }

    if (yr >= 2022 && yr <= 2026) {
      cMet.count22_26++;
    } else if (yr >= 2017 && yr <= 2021) {
      cMet.count17_21++;
    }
  }

  const g1YearNums: number[] = [2026, 2025, 2024, 2023, 2022];
  const g2YearNums: number[] = [2021, 2020, 2019, 2018, 2017];

  let group1Sum = 0;
  for (const y of g1YearNums) {
    group1Sum += yearMetricsMap.get(y)?.cohort ?? 0;
  }

  let group2Sum = 0;
  for (const y of g2YearNums) {
    group2Sum += yearMetricsMap.get(y)?.cohort ?? 0;
  }

  const grandTotal = group1Sum + group2Sum;
  const group1Ratio = grandTotal > 0 ? Math.round((group1Sum / grandTotal) * 100) : 0;
  const group2Ratio = grandTotal > 0 ? Math.round((group2Sum / grandTotal) * 100) : 0;

  let totalFemale = 0;
  let totalSecondSbu = 0;
  let totalThirdSbu = 0;
  let totalFourthSbu = 0;
  for (const [_, m] of yearMetricsMap.entries()) {
    totalFemale += m.female;
    totalSecondSbu += m.secondSbu;
    totalThirdSbu += m.thirdSbu;
    totalFourthSbu += m.fourthSbu;
  }

  const mapYearRow = (y: number): MainCohortYearRow => {
    const m = yearMetricsMap.get(y) ?? {
      cohort: 0,
      female: 0,
      secondSbu: 0,
      thirdSbu: 0,
      fourthSbu: 0,
    };
    return {
      year: y,
      cohort: m.cohort,
      ratio: grandTotal > 0 ? m.cohort / grandTotal : 0,
      female: m.female,
      secondSbu: m.secondSbu,
      thirdSbu: m.thirdSbu,
      fourthSbu: m.fourthSbu,
    };
  };

  const group1Years = g1YearNums.map(mapYearRow);
  const group2Years = g2YearNums.map(mapYearRow);

  const allClmKeys = Array.from(clmMetricsMap.keys());
  const group1ClmKeys: string[] = [];
  const group2ClmKeys: string[] = [];

  for (const k of allClmKeys) {
    const low = k.toLowerCase();
    const met = clmMetricsMap.get(k) ?? { count17_21: 0, count22_26: 0 };
    const is17To21 =
      low.includes('17_to_21') ||
      low.includes('17-21') ||
      (!low.includes('22_to_27') &&
        !low.includes('22-27') &&
        met.count17_21 > met.count22_26);
    if (is17To21) {
      group2ClmKeys.push(k);
    } else {
      group1ClmKeys.push(k);
    }
  }

  group1ClmKeys.sort(sortClmGroup);
  group2ClmKeys.sort(sortClmGroup);

  let clmTotal17_21 = 0;
  let clmTotal22_26 = 0;
  let clmGroup1Sum = 0;
  let clmGroup2Sum = 0;

  const clmGroup1Rows: MainCohortClmRow[] = group1ClmKeys.map((k) => {
    const met = clmMetricsMap.get(k) ?? { count17_21: 0, count22_26: 0 };
    const total = met.count17_21 + met.count22_26;
    clmTotal17_21 += met.count17_21;
    clmTotal22_26 += met.count22_26;
    clmGroup1Sum += total;
    return {
      clmMapping: k,
      count17_21: met.count17_21,
      count22_26: met.count22_26,
      total,
    };
  });

  const clmGroup2Rows: MainCohortClmRow[] = group2ClmKeys.map((k) => {
    const met = clmMetricsMap.get(k) ?? { count17_21: 0, count22_26: 0 };
    const total = met.count17_21 + met.count22_26;
    clmTotal17_21 += met.count17_21;
    clmTotal22_26 += met.count22_26;
    clmGroup2Sum += total;
    return {
      clmMapping: k,
      count17_21: met.count17_21,
      count22_26: met.count22_26,
      total,
    };
  });

  const clmGrandTotal = clmTotal17_21 + clmTotal22_26;
  const clmGroup1Ratio = clmGrandTotal > 0 ? Math.round((clmGroup1Sum / clmGrandTotal) * 100) : 0;
  const clmGroup2Ratio = clmGrandTotal > 0 ? Math.round((clmGroup2Sum / clmGrandTotal) * 100) : 0;

  return {
    totalRowsInMainCohort: combined.rowTuples.length,
    group1Years,
    group2Years,
    group1Sum,
    group1Ratio,
    group2Sum,
    group2Ratio,
    grandTotal,
    totalFemale,
    totalSecondSbu,
    totalThirdSbu,
    totalFourthSbu,
    clmGroup1Rows,
    clmGroup2Rows,
    clmGroup1Sum,
    clmGroup1Ratio,
    clmGroup2Sum,
    clmGroup2Ratio,
    clmTotal17_21,
    clmTotal22_26,
    clmGrandTotal,
  };
}

export interface FridaySummaryRow {
  clmMapping: string;
  leadCount: number;
  ratio: number;
}

export interface FridaySummaryData {
  rows: FridaySummaryRow[];
  grandTotal: number;
}

export function computeFridaySummaryData(
  combined: FinalLeadCombinedResult
): FridaySummaryData {
  const colLower = combined.columns.map((c) =>
    c.toLowerCase().trim().replace(/[\s_-]+/g, '')
  );
  const clmMappingIdx = colLower.findIndex(
    (c) => c === 'clmmapping' || c === 'subleadmapping' || c === 'leadmapping'
  );

  const countsMap = new Map<string, number>();
  for (const tuple of combined.rowTuples) {
    const rawClm = (clmMappingIdx >= 0 ? tuple[clmMappingIdx] ?? '' : '').trim();
    const key = rawClm || '(Blank)';
    countsMap.set(key, (countsMap.get(key) ?? 0) + 1);
  }

  let grandTotal = 0;
  for (const cnt of countsMap.values()) {
    grandTotal += cnt;
  }

  const rows: FridaySummaryRow[] = [];
  for (const [clmMapping, leadCount] of countsMap.entries()) {
    rows.push({
      clmMapping,
      leadCount,
      ratio: grandTotal > 0 ? leadCount / grandTotal : 0,
    });
  }

  return { rows, grandTotal };
}

export function getFinalLeadMainCohortSummary(
  dndMappings: Partial<LeadDndMappingMap>,
  filters: CallDetailsFilterConfig | undefined,
  selectedLeadCounts: SelectedLeadCountMap,
  columnRules: FinalLeadColumnRule[] = [],
  listColumnMappings?: ListColumnMappingMap,
  customPaths?: CustomPathDefinition[],
  excludedLists?: ReadyLeadListId[]
): MainCohortSummaryData {
  const clmSummaries = getClmMappingSummaries(dndMappings, filters, customPaths);
  const combined = buildFinalLeadCombinedRows(
    'all',
    dndMappings,
    filters,
    selectedLeadCounts,
    columnRules,
    undefined,
    clmSummaries,
    listColumnMappings,
    excludedLists
  );
  return computeMainCohortSummaryData(combined);
}

export function getFinalLeadFridaySummary(
  dndMappings: Partial<LeadDndMappingMap>,
  filters: CallDetailsFilterConfig | undefined,
  selectedLeadCounts: SelectedLeadCountMap,
  columnRules: FinalLeadColumnRule[] = [],
  listColumnMappings?: ListColumnMappingMap,
  customPaths?: CustomPathDefinition[],
  excludedLists: ReadyLeadListId[] = ['retention_lead']
): FridaySummaryData {
  const clmSummaries = getClmMappingSummaries(dndMappings, filters, customPaths);
  const combined = buildFinalLeadCombinedRows(
    'all',
    dndMappings,
    filters,
    selectedLeadCounts,
    columnRules,
    undefined,
    clmSummaries,
    listColumnMappings,
    excludedLists
  );
  return computeFridaySummaryData(combined);
}

function yieldToUiFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 20));
    } else {
      setTimeout(resolve, 25);
    }
  });
}

export async function exportFinalLeadToXlsx(
  listName: ReadyLeadListId | 'all',
  dndMappings: Partial<LeadDndMappingMap>,
  filters: CallDetailsFilterConfig | undefined,
  selectedLeadCounts: SelectedLeadCountMap,
  columnRules: FinalLeadColumnRule[] = [],
  listColumnMappings?: ListColumnMappingMap,
  targetDateIso?: string,
  customPaths?: CustomPathDefinition[],
  excludedLists?: ReadyLeadListId[]
): Promise<void> {
  // Yield to UI paint cycle so Export button shows active loading spinner immediately
  await yieldToUiFrame();

  const formattedDate = formatTargetDateForFilename(targetDateIso);
  const clmSummaries = getClmMappingSummaries(dndMappings, filters, customPaths);

  const combined = buildFinalLeadCombinedRows(
    listName,
    dndMappings,
    filters,
    selectedLeadCounts,
    columnRules,
    undefined,
    clmSummaries,
    listColumnMappings,
    excludedLists
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Telesales Lead Processor';
  wb.lastModifiedBy = 'Telesales Lead Processor';
  wb.created = new Date();

  // 1. main_cohort worksheet (columns A:Z width 18, centered middle header #26105B white bold 10.5pt, frozen Row 1 & Col 1)
  const wsMainCohort = wb.addWorksheet('main_cohort');
  wsMainCohort.views = [{ state: 'frozen', xSplit: 1, ySplit: 1, topLeftCell: 'B2', activeCell: 'B2' }];

  const numCols = combined.columns.length;
  const maxStyledCol = Math.min(numCols, 26); // Strictly columns A:Z (1..26)
  const borderMainCohort: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const leftAlignNormSet = new Set<string>([
    'gender',
    'mainsbu',
    'secondmainsbu',
    '2ndmainsbu',
    '2ndsbu',
    'thirdmainsbu',
    '3rdmainsbu',
    '3rdsbu',
    'fourthmainsbu',
    '4thmainsbu',
    '4thsbu',
    'lastservedlocation',
    'customerstatusdetails',
    'clmmapping',
    'subleadmapping',
    'leadmapping',
    'preferredservedday',
    'timeperiod',
    'mainmedia',
    'avgordergapdaysmapping',
    'mainservices',
    'cleaningavgordergapdays',
    'beautyavgordergapdays',
    'team',
    'logic',
    'leadstatus',
    'mastercity',
  ]);

  const colNormNames = combined.columns.map((c) =>
    c.toLowerCase().trim().replace(/[\s_-]+/g, '')
  );

  const colLeftAligned = colNormNames.map((norm: string) => leftAlignNormSet.has(norm));

  const dataFont: Partial<ExcelJS.Font> = { name: 'Calibri', size: 10.5 };

  type ColDataType = 'int' | 'float' | 'string';
  const colDataTypes: ColDataType[] = [];

  for (let c = 0; c < numCols; c++) {
    const norm = colNormNames[c];
    if (
      norm === 'msisdn' ||
      norm === 'regyear' ||
      norm === 'lastservedyear' ||
      norm === 'servedyear' ||
      norm === 'lifetimeserved' ||
      norm === 'bucketsize'
    ) {
      colDataTypes.push('int');
    } else if (
      norm === 'servedcontributionthisyear' ||
      norm === 'contributionthisyear' ||
      norm === 'servedratio'
    ) {
      colDataTypes.push('float');
    } else {
      colDataTypes.push('string');
    }
  }

  const isMsisdnCol = colNormNames.map((n) => n === 'msisdn');

  for (let c = 1; c <= maxStyledCol; c++) {
    const col = wsMainCohort.getColumn(c);
    const isLeft = colLeftAligned[c - 1];
    col.width = 18;
    col.font = dataFont;
    col.border = borderMainCohort;
    col.alignment = {
      vertical: 'middle',
      horizontal: isLeft ? 'left' : 'center',
      wrapText: false,
    };
    const dataType = colDataTypes[c - 1];
    if (dataType === 'int') {
      col.numFmt = '0';
    } else if (dataType === 'float') {
      col.numFmt = '0.00';
    }
  }

  if (numCols > 0) {
    const headerRow = wsMainCohort.addRow(combined.columns);
    for (let c = 1; c <= maxStyledCol; c++) {
      const cell = headerRow.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF26105B' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FFFFFFFF' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
        wrapText: false,
      };
      cell.border = borderMainCohort;
    }

    const MAIN_BATCH_SIZE = 5000;
    const totalOutRows = combined.rowTuples.length;
    for (let start = 0; start < totalOutRows; start += MAIN_BATCH_SIZE) {
      if (start > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      const end = Math.min(totalOutRows, start + MAIN_BATCH_SIZE);
      const batch = new Array<Array<string | number>>(end - start);

      for (let r = start; r < end; r++) {
        const tuple = combined.rowTuples[r];
        const rowValues = new Array<string | number>(numCols);

        for (let c = 0; c < numCols; c++) {
          const rawVal = tuple[c];
          if (rawVal === '' || rawVal === null || rawVal === undefined) {
            rowValues[c] = '-';
            continue;
          }
          const strVal = typeof rawVal === 'string' ? rawVal : String(rawVal);
          if (strVal.trim() === '') {
            rowValues[c] = '-';
            continue;
          }

          const dataType = colDataTypes[c];
          if (dataType === 'int') {
            let cleanStr = strVal.replace(/\.0+$/, '').trim();
            if (isMsisdnCol[c]) {
              const digits = cleanStr.replace(/\D/g, '');
              if (digits.length >= 10) {
                cleanStr = digits.slice(-10);
              }
            }
            const parsedInt = parseInt(cleanStr, 10);
            rowValues[c] = Number.isFinite(parsedInt) ? parsedInt : strVal;
          } else if (dataType === 'float') {
            const cleanStr = strVal.replace(/%/g, '').trim();
            const isPercent = strVal.includes('%');
            let parsedFloat = parseFloat(cleanStr);
            if (Number.isFinite(parsedFloat)) {
              if (isPercent) {
                parsedFloat = parsedFloat / 100;
              }
              rowValues[c] = parsedFloat;
            } else {
              rowValues[c] = strVal;
            }
          } else {
            rowValues[c] = strVal;
          }
        }

        batch[r - start] = rowValues;
      }

      wsMainCohort.addRows(batch);
    }
  }

  // 2. Summary worksheet
  const wsSummary = wb.addWorksheet('Summary');
  const summaryBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const isFridaySummary = Boolean(excludedLists?.includes('retention_lead'));

  if (isFridaySummary) {
    const fridayData = computeFridaySummaryData(combined);
    const maxClmLen = fridayData.rows.reduce(
      (max, r) => Math.max(max, r.clmMapping.length),
      16
    );
    wsSummary.getColumn(1).width = Math.min(55, Math.max(30, maxClmLen + 4));
    wsSummary.getColumn(2).width = 16;
    wsSummary.getColumn(3).width = 14;

    // Row 1: Report Date
    const reportDateRow = wsSummary.addRow([`Report Date: ${formattedDate}`]);
    reportDateRow.height = 24;
    wsSummary.mergeCells('A1:C1');
    for (let c = 1; c <= 3; c++) {
      const cell = reportDateRow.getCell(c);
      cell.font = {
        name: 'Calibri',
        size: 11,
        bold: true,
        color: { argb: 'FF26105B' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
      };
      cell.border = summaryBorder;
    }

    // Row 2: Friday Summary Header
    const fridayHeaderRow = wsSummary.addRow(['CLM_Mapping', 'Lead Count', 'Ratio']);
    fridayHeaderRow.height = 14.6;
    for (let c = 1; c <= 3; c++) {
      const cell = fridayHeaderRow.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFDCE6F1' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 ? 'left' : 'center',
        wrapText: false,
      };
      cell.border = summaryBorder;
    }

    // Data Rows
    for (const r of fridayData.rows) {
      const row = wsSummary.addRow([r.clmMapping, r.leadCount, r.ratio]);
      row.height = 20;

      const c1 = row.getCell(1);
      c1.font = { name: 'Calibri', size: 10.5 };
      c1.alignment = { vertical: 'middle', horizontal: 'left' };
      c1.border = summaryBorder;

      const c2 = row.getCell(2);
      c2.font = { name: 'Calibri', size: 10.5 };
      c2.alignment = { vertical: 'middle', horizontal: 'center' };
      c2.numFmt = '0';
      c2.border = summaryBorder;

      const c3 = row.getCell(3);
      c3.font = { name: 'Calibri', size: 10.5 };
      c3.alignment = { vertical: 'middle', horizontal: 'center' };
      c3.numFmt = '0.00%';
      c3.border = summaryBorder;
    }

    // Grand Total Row
    const fridayTotalRow = wsSummary.addRow(['Grand Total', fridayData.grandTotal, '']);
    fridayTotalRow.height = 22;
    for (let c = 1; c <= 3; c++) {
      const cell = fridayTotalRow.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFDCE6F1' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 ? 'left' : 'center',
      };
      cell.border = summaryBorder;
      if (c === 2) {
        cell.numFmt = '0';
      }
    }
  } else {
    const summaryData = computeMainCohortSummaryData(combined);

    // Set standard column widths for Summary
    const allSummaryClmLen = [
      ...summaryData.clmGroup1Rows,
      ...summaryData.clmGroup2Rows,
    ].reduce((max, r) => Math.max(max, r.clmMapping.length), 16);
    wsSummary.getColumn(1).width = Math.min(55, Math.max(28, allSummaryClmLen + 4));
    wsSummary.getColumn(2).width = 16;
    wsSummary.getColumn(3).width = 16;
    wsSummary.getColumn(4).width = 16;
    wsSummary.getColumn(5).width = 16;
    wsSummary.getColumn(6).width = 20;
    wsSummary.getColumn(7).width = 20;
    wsSummary.getColumn(8).width = 20;

    // Row 1: Report Date
    const reportDateRow = wsSummary.addRow([`Report Date: ${formattedDate}`]);
    reportDateRow.height = 24;
    wsSummary.mergeCells('A1:H1');
    const reportDateCell = reportDateRow.getCell(1);
    reportDateCell.font = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: 'FF26105B' },
    };
    reportDateCell.alignment = {
      vertical: 'middle',
      horizontal: 'center',
    };

    // Row 2: Table 1 Headers
    const t1Headers = [
      'Last_Served_Year',
      'Cohort',
      'Ratio',
      'Subtotal',
      'Female',
      'Second_Main_SBU',
      'Third_Main_SBU',
      'Fourth_Main_SBU',
    ];
    const headerRowT1 = wsSummary.addRow(t1Headers);
    headerRowT1.height = 14.6;
    for (let c = 1; c <= 8; c++) {
      const cell = headerRowT1.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF26105B' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FFFFFFFF' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'left',
        wrapText: false,
      };
      cell.border = summaryBorder;
    }

    const writeSummaryYearGroup = (
      rows: MainCohortYearRow[],
      groupSum: number,
      groupRatio: number
    ) => {
      const startRowNum = wsSummary.rowCount + 1;
      for (const m of rows) {
        const row = wsSummary.addRow([
          m.year,
          m.cohort,
          m.ratio,
          '',
          m.female,
          m.secondSbu,
          m.thirdSbu,
          m.fourthSbu,
        ]);
        row.height = 20;
        for (let c = 1; c <= 8; c++) {
          const cell = row.getCell(c);
          cell.font = { name: 'Calibri', size: 10.5 };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.border = summaryBorder;
          if (c === 3) {
            cell.numFmt = '0%';
          } else if (c === 2 || c >= 5) {
            cell.numFmt = '#,##0';
          }
        }
      }
      const endRowNum = wsSummary.rowCount;
      if (endRowNum > startRowNum) {
        wsSummary.mergeCells(`D${startRowNum}:D${endRowNum}`);
      }
      if (endRowNum >= startRowNum) {
        const subtotalCell = wsSummary.getCell(`D${startRowNum}`);
        subtotalCell.value = `${groupSum.toLocaleString()}\n(${groupRatio}%)`;
        subtotalCell.font = { name: 'Calibri', size: 10.5, bold: true };
        subtotalCell.alignment = {
          vertical: 'middle',
          horizontal: 'center',
          wrapText: true,
        };
        subtotalCell.border = summaryBorder;
      }
    };

    writeSummaryYearGroup(
      summaryData.group1Years,
      summaryData.group1Sum,
      summaryData.group1Ratio
    );
    writeSummaryYearGroup(
      summaryData.group2Years,
      summaryData.group2Sum,
      summaryData.group2Ratio
    );

    // Table 1 Total Row
    const t1TotalRow = wsSummary.addRow([
      'Total',
      summaryData.grandTotal,
      summaryData.grandTotal > 0 ? 1 : 0,
      '',
      summaryData.totalFemale,
      summaryData.totalSecondSbu,
      summaryData.totalThirdSbu,
      summaryData.totalFourthSbu,
    ]);
    t1TotalRow.height = 22;
    for (let c = 1; c <= 8; c++) {
      const cell = t1TotalRow.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9E1F2' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
      };
      cell.border = summaryBorder;
      if (c === 3) {
        cell.numFmt = '0%';
      } else if (c === 2 || c >= 5) {
        cell.numFmt = '#,##0';
      }
    }

    // Spacer row
    const blankRow = wsSummary.addRow([]);
    blankRow.height = 14;

    // Table 2 Headers
    const t2Headers = ['CLM_Mapping', '2017 - 2021', '2022 - 2026', 'Subtotal', 'Total'];
    const headerRowT2 = wsSummary.addRow(t2Headers);
    headerRowT2.height = 14.6;
    for (let c = 1; c <= 5; c++) {
      const cell = headerRowT2.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFC4D79B' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'left',
        wrapText: false,
      };
      cell.border = summaryBorder;
    }

    const writeClmGroupRows = (
      rows: MainCohortClmRow[],
      groupSum: number,
      groupRatio: number
    ) => {
      if (rows.length === 0) return;
      const startRowNum = wsSummary.rowCount + 1;
      for (const r of rows) {
        const row = wsSummary.addRow([r.clmMapping, r.count17_21, r.count22_26, '', r.total]);
        row.height = 20;

        const cell1 = row.getCell(1);
        cell1.font = { name: 'Calibri', size: 10.5 };
        cell1.alignment = { vertical: 'middle', horizontal: 'left' };
        cell1.border = summaryBorder;

        for (const c of [2, 3, 5]) {
          const cell = row.getCell(c);
          cell.font = { name: 'Calibri', size: 10.5 };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.border = summaryBorder;
          cell.numFmt = '#,##0';
        }

        const subCell = row.getCell(4);
        subCell.border = summaryBorder;
      }
      const endRowNum = wsSummary.rowCount;
      if (endRowNum > startRowNum) {
        wsSummary.mergeCells(`D${startRowNum}:D${endRowNum}`);
      }
      const subtotalCell = wsSummary.getCell(`D${startRowNum}`);
      subtotalCell.value = `${groupSum.toLocaleString()}\n(${groupRatio}%)`;
      subtotalCell.font = { name: 'Calibri', size: 10.5, bold: true };
      subtotalCell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
        wrapText: true,
      };
      subtotalCell.border = summaryBorder;
    };

    writeClmGroupRows(
      summaryData.clmGroup1Rows,
      summaryData.clmGroup1Sum,
      summaryData.clmGroup1Ratio
    );
    writeClmGroupRows(
      summaryData.clmGroup2Rows,
      summaryData.clmGroup2Sum,
      summaryData.clmGroup2Ratio
    );

    // Table 2 Total Row
    const t2TotalRow = wsSummary.addRow([
      'Total',
      summaryData.clmTotal17_21,
      summaryData.clmTotal22_26,
      '',
      summaryData.clmGrandTotal,
    ]);
    t2TotalRow.height = 22;
    for (let c = 1; c <= 5; c++) {
      const cell = t2TotalRow.getCell(c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9E1F2' },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
      };
      cell.border = summaryBorder;
      if (c === 2 || c === 3 || c === 5) {
        cell.numFmt = '#,##0';
      }
    }
  }

  // 3. DND worksheet (4 columns from DND Priority)
  const wsDnd = wb.addWorksheet('DND');
  wsDnd.views = [{ state: 'frozen', ySplit: 1, topLeftCell: 'A2', activeCell: 'A2' }];
  wsDnd.properties.defaultRowHeight = 14.4;

  const dndColWidths = [22, 30, 28, 24];
  for (let c = 1; c <= 4; c++) {
    const col = wsDnd.getColumn(c);
    col.width = dndColWidths[c - 1];
    col.font = { name: 'Calibri', size: 10.5 };
    col.alignment = {
      vertical: 'middle',
      horizontal: 'left',
      wrapText: false,
    };
    col.numFmt = '0';
  }

  const dndPriority = computeDndPriority(filters, customPaths);
  const dndHeaders = [
    'system_dnd',
    `acquisition_dnd [${dndPriority.dayLabels.acquisitionDialDays}D & ${dndPriority.dayLabels.acquisitionAnsDays}D]`,
    `retention_dnd [${dndPriority.dayLabels.retentionDialDays}D & ${dndPriority.dayLabels.retentionAnsDays}D]`,
    'acquisition_extra_dnd',
  ];
  const dndHeaderRow = wsDnd.addRow(dndHeaders);
  dndHeaderRow.height = 14.6;
  for (let c = 1; c <= 4; c++) {
    const cell = dndHeaderRow.getCell(c);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF26105B' },
    };
    cell.font = {
      name: 'Calibri',
      size: 10.5,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: 'left',
      wrapText: false,
    };
    cell.border = summaryBorder;
  }

  const dndColA = dndPriority.systemDnd.allUnique;
  const dndColB = dndPriority.acquisitionDnd.allUnique;
  const dndColC = dndPriority.retentionDnd.allUnique;
  const dndColD = dndPriority.acquisitionExtraDnd.allUnique;
  const maxDndRows = Math.max(
    dndColA.length,
    dndColB.length,
    dndColC.length,
    dndColD.length
  );

  const toDndCellVal = (val: string | undefined): number | string => {
    if (!val) return '';
    if (!val.startsWith('0')) {
      const n = Number(val);
      if (Number.isSafeInteger(n)) return n;
    }
    return val;
  };

  const DND_BATCH_SIZE = 10000;
  for (let start = 0; start < maxDndRows; start += DND_BATCH_SIZE) {
    const end = Math.min(maxDndRows, start + DND_BATCH_SIZE);
    const batch: Array<[number | string, number | string, number | string, number | string]> =
      new Array(end - start);
    for (let i = start; i < end; i++) {
      batch[i - start] = [
        toDndCellVal(dndColA[i]),
        toDndCellVal(dndColB[i]),
        toDndCellVal(dndColC[i]),
        toDndCellVal(dndColD[i]),
      ];
    }
    wsDnd.addRows(batch);
  }

  // Trigger browser download (level 1 fast DEFLATE cuts ZIP compression time substantially)
  const buffer = await wb.xlsx.writeBuffer({
    zip: { compression: 'DEFLATE', compressionOptions: { level: 1 } },
  });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Main Cohort On (${formattedDate}).xlsx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore if already removed
    }
  }, 10000);
}


function tupleToRecord(columns: string[], tuple: string[]): Record<string, string> {
  const rec: Record<string, string> = {};
  for (let c = 0; c < columns.length; c++) {
    rec[columns[c]] = tuple[c] ?? '';
  }
  return rec;
}

export function getDatasetPreview(
  target: DatasetPreviewTarget,
  search: string,
  page: number,
  pageSize: number
): DatasetPreviewResponse {
  const ds = resolveDatasetForTarget(target);
  if (!ds) {
    return {
      title: target.title,
      subtitle: target.subtitle,
      page: 1,
      pageSize,
      totalRows: 0,
      filteredRows: 0,
      totalPages: 1,
      columns: [],
      rows: [],
    };
  }

  const { columns, rowTuples, indices } = ds;
  const totalRows = indices ? indices.length : rowTuples.length;
  const trimmed = search.trim().toLowerCase();

  let matchedIndices: number[] | null = null;
  if (trimmed) {
    matchedIndices = [];
    const colCount = columns.length;
    if (indices) {
      for (let i = 0; i < indices.length; i++) {
        const tuple = rowTuples[indices[i]];
        for (let c = 0; c < colCount; c++) {
          const val = tuple[c];
          if (val && val.toLowerCase().includes(trimmed)) {
            matchedIndices.push(indices[i]);
            break;
          }
        }
      }
    } else {
      for (let i = 0; i < rowTuples.length; i++) {
        const tuple = rowTuples[i];
        for (let c = 0; c < colCount; c++) {
          const val = tuple[c];
          if (val && val.toLowerCase().includes(trimmed)) {
            matchedIndices.push(i);
            break;
          }
        }
      }
    }
  }

  const filteredRows = matchedIndices ? matchedIndices.length : totalRows;
  const totalPages = Math.max(1, Math.ceil(filteredRows / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(filteredRows, startIdx + pageSize);

  const pageRows: Array<Record<string, string>> = [];
  if (matchedIndices) {
    for (let i = startIdx; i < endIdx; i++) {
      pageRows.push(tupleToRecord(columns, rowTuples[matchedIndices[i]]));
    }
  } else if (indices) {
    for (let i = startIdx; i < endIdx; i++) {
      pageRows.push(tupleToRecord(columns, rowTuples[indices[i]]));
    }
  } else {
    for (let i = startIdx; i < endIdx; i++) {
      pageRows.push(tupleToRecord(columns, rowTuples[i]));
    }
  }

  return {
    title: target.title,
    subtitle: target.subtitle,
    page: safePage,
    pageSize,
    totalRows,
    filteredRows,
    totalPages,
    columns,
    rows: pageRows,
  };
}

export function getDatasetExportBlob(target: DatasetPreviewTarget): Blob | null {
  const ds = resolveDatasetForTarget(target);
  if (!ds || ds.columns.length === 0) return null;

  const { columns, rowTuples, indices } = ds;
  const colCount = columns.length;
  const totalCount = indices ? indices.length : rowTuples.length;
  const BATCH_LINES = 8192;
  const blobParts: BlobPart[] = [columns.map(escapeCsvCell).join(',')];

  let batch: string[] = [];
  for (let i = 0; i < totalCount; i++) {
    const tuple = rowTuples[indices ? indices[i] : i];
    const cells = new Array<string>(colCount);
    for (let c = 0; c < colCount; c++) {
      cells[c] = escapeCsvCell(tuple[c] ?? '');
    }
    batch.push(cells.join(','));
    if (batch.length >= BATCH_LINES) {
      blobParts.push('\n' + batch.join('\n'));
      batch = [];
    }
  }
  if (batch.length > 0) {
    blobParts.push('\n' + batch.join('\n'));
  }

  return new Blob(blobParts, { type: 'text/csv;charset=utf-8;' });
}

// ---------- Page 2: MSISDN Normalization & Date Filtering (Client Memory) ----------

function detectPhoneColumn(ds: CachedSourceDataset): number {
  return detectPhoneColumnFromTuples(ds.columns, ds.rowTuples);
}

function detectDateColumn(ds: CachedSourceDataset): number {
  return detectDateColumnFromTuples(ds.columns, ds.rowTuples);
}

function extractUniqueMsisdns(ds: CachedSourceDataset | undefined): string[] {
  if (!ds || ds.rowTuples.length === 0) return [];
  const phoneColIdx = detectPhoneColumn(ds);
  if (phoneColIdx < 0) return [];
  const seen = new Set<string>();
  for (let i = 0; i < ds.rowTuples.length; i++) {
    const normalized = normalizeMsisdn11(ds.rowTuples[i]?.[phoneColIdx] || '');
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen);
}

function extractNeverAnsMsisdns(ds: CachedSourceDataset | undefined): string[] {
  if (!ds || ds.rowTuples.length === 0) return [];
  const phoneColIdx = detectPhoneColumn(ds);
  const tpColIdx = ds.columns.findIndex((c) => {
    const norm = c.trim().toLowerCase().replace(/[\s_-]+/g, '');
    return norm === 'timeperiod';
  });
  if (phoneColIdx < 0 || tpColIdx < 0) return [];
  const seen = new Set<string>();
  for (let i = 0; i < ds.rowTuples.length; i++) {
    const tuple = ds.rowTuples[i];
    const tp = (tuple[tpColIdx] || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (tp === 'neveranswer' || tp === 'neverans') {
      const normalized = normalizeMsisdn11(tuple[phoneColIdx] || '');
      if (normalized) seen.add(normalized);
    }
  }
  return Array.from(seen);
}

const DND_EXCLUDE_SPECS: Array<{
  id: DndListId;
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
  id: ReadyMsisdnListId;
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

export function computeClientMsisdnLists(
  filters: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): MsisdnListsResponse {
  if (customPaths.length > 0) {
    lastKnownCustomPaths = customPaths;
  }
  const effectiveCustomPaths =
    customPaths.length > 0 ? customPaths : lastKnownCustomPaths;
  const customPathKeyStr =
    effectiveCustomPaths.length > 0
      ? effectiveCustomPaths.map((p) => `${p.key}:${p.segment}`).join(',')
      : '';
  const cacheKey = `${buildFiltersKey(filters)}||${customPathKeyStr}`;
  if (cachedFilterCache && cachedFilterCache.key === cacheKey) {
    return cachedFilterCache.response;
  }

  const nextLists: Partial<Record<MsisdnListId, string[]>> = {};
  const dndLists: MsisdnListSummary[] = [];

  for (const spec of DND_EXCLUDE_SPECS) {
    const ds = cachedDatasets[spec.sourceKey];
    const list = cachedStaticMsisdnLists[spec.id] ?? [];
    nextLists[spec.id] = list;
    dndLists.push({
      id: spec.id,
      group: 'dnd',
      sourceLabel: spec.sourceLabel,
      rowCount: list.length,
      isLoaded: Boolean(ds),
    });
  }

  for (const cp of effectiveCustomPaths) {
    if (cp.segment !== 'system_excludes' && cp.segment !== 'acquisition_excludes') continue;
    const ds = cachedDatasets[cp.key];
    const list = cachedStaticMsisdnLists[cp.key] ?? [];
    nextLists[cp.key] = list;
    dndLists.push({
      id: cp.key,
      group: 'dnd',
      sourceLabel: cp.path.replace(/\\/g, '/').split('/').pop() || cp.label || cp.key,
      rowCount: list.length,
      isLoaded: Boolean(ds),
    });
  }

  const neverAnsList = cachedStaticMsisdnLists.never_ans_list ?? [];
  nextLists.never_ans_list = neverAnsList;
  dndLists.push({
    id: 'never_ans_list',
    group: 'dnd',
    sourceLabel: 'Shift_Wise_Customer_Status_raw (Time_Period = Never_Answer)',
    rowCount: neverAnsList.length,
    isLoaded: Boolean(
      cachedDatasets.Shift_Wise_Customer_Status_raw || cachedDatasets.call_mapping_data
    ),
  });

  const prevDs = cachedDatasets.previous_month;
  const acqDialSet = new Set<string>();
  const acqAnsSet = new Set<string>();
  const retDialSet = new Set<string>();
  const retAnsSet = new Set<string>();

  if (cachedCallRecords && cachedCallRecords.length > 0) {
    const acqDialStart = filters.acquisition.acquisition_dial.startDate;
    const acqDialEnd = filters.acquisition.acquisition_dial.endDate;
    const acqAnsStart = filters.acquisition.acquisition_ans.startDate;
    const acqAnsEnd = filters.acquisition.acquisition_ans.endDate;
    const retDialStart = filters.retention.retention_dial.startDate;
    const retDialEnd = filters.retention.retention_dial.endDate;
    const retAnsStart = filters.retention.retention_ans.startDate;
    const retAnsEnd = filters.retention.retention_ans.endDate;
    const hasDate = cachedCallHasDateCol;

    for (let i = 0; i < cachedCallRecords.length; i++) {
      const rec = cachedCallRecords[i];
      const rowHasDate = rec.hasDateCol ?? hasDate;
      if (rowHasDate && !rec.dateIso) continue;

      if (rec.status === 'Dialed') {
        if (!rowHasDate || (rec.dateIso! >= acqDialStart && rec.dateIso! <= acqDialEnd)) {
          acqDialSet.add(rec.msisdn);
        }
        if (!rowHasDate || (rec.dateIso! >= retDialStart && rec.dateIso! <= retDialEnd)) {
          retDialSet.add(rec.msisdn);
        }
      } else {
        if (!rowHasDate || (rec.dateIso! >= acqAnsStart && rec.dateIso! <= acqAnsEnd)) {
          acqAnsSet.add(rec.msisdn);
        }
        if (!rowHasDate || (rec.dateIso! >= retAnsStart && rec.dateIso! <= retAnsEnd)) {
          retAnsSet.add(rec.msisdn);
        }
      }
    }
  }

  nextLists.acquisition_dial = Array.from(acqDialSet);
  nextLists.acquisition_ans = Array.from(acqAnsSet);
  nextLists.retention_dial = Array.from(retDialSet);
  nextLists.retention_ans = Array.from(retAnsSet);

  cachedMsisdnSets = {
    ...cachedStaticMsisdnSets,
    acquisition_dial: acqDialSet,
    acquisition_ans: acqAnsSet,
    retention_dial: retDialSet,
    retention_ans: retAnsSet,
  };

  const callSpecs: Array<{ id: DndListId; label: string }> = [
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
    const list = cachedStaticMsisdnLists[spec.id] ?? [];
    nextLists[spec.id] = list;
    readyMsisdnLists.push({
      id: spec.id,
      group: 'ready_msisdn',
      sourceLabel: spec.sourceLabel,
      rowCount: list.length,
      isLoaded: Boolean(ds),
    });
  }

  for (const cp of effectiveCustomPaths) {
    if (cp.segment !== 'retention_raw' && cp.segment !== 'acquisition_raw') continue;
    const ds = cachedDatasets[cp.key];
    const list = cachedStaticMsisdnLists[cp.key] ?? [];
    nextLists[cp.key] = list;
    readyMsisdnLists.push({
      id: cp.key,
      group: 'ready_msisdn',
      sourceLabel: cp.path.replace(/\\/g, '/').split('/').pop() || cp.label || cp.key,
      rowCount: list.length,
      isLoaded: Boolean(ds),
    });
  }

  cachedMsisdnLists = nextLists;

  const response: MsisdnListsResponse = {
    dndLists,
    readyMsisdnLists,
    callDetailsLoaded: Boolean(prevDs),
    callDetailsRows: prevDs?.rowTuples.length ?? 0,
    computedAt: new Date().toISOString(),
  };

  cachedFilterCache = { key: cacheKey, response };
  return response;
}

export function computeDndPriority(
  filters?: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): DndPriorityResult {
  const customPathKeyStr =
    customPaths.length > 0 ? customPaths.map((p) => `${p.key}:${p.segment}`).join(',') : '';
  const cacheKey = `${datasetEpoch}|${buildFiltersKey(filters)}|${customPathKeyStr}`;
  if (cachedDndPriority && cachedDndPriority.key === cacheKey) {
    return cachedDndPriority.data;
  }
  if (filters) {
    computeClientMsisdnLists(filters, customPaths);
  }
  const result = computeDndPriorityWithGetter(
    (id: string) =>
      cachedMsisdnLists[id as MsisdnListId] ??
      cachedStaticMsisdnLists[id as MsisdnListId] ??
      [],
    filters
  );
  cachedDndPriority = { key: cacheKey, data: result };
  return result;
}

export function getClientMsisdnPreview(
  listId: MsisdnListId,
  search: string,
  page: number,
  pageSize: number
): MsisdnPreviewResponse {
  const sourceArr = cachedMsisdnLists[listId] ?? [];
  const trimmedSearch = search.trim();
  const totalCount = sourceArr.length;
  const filtered = trimmedSearch
    ? sourceArr.filter((num) => num.includes(trimmedSearch))
    : sourceArr;
  const filteredCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize;

  return {
    listId,
    page: safePage,
    pageSize,
    totalCount,
    filteredCount,
    totalPages,
    items: filtered.slice(startIdx, startIdx + pageSize),
  };
}

export function getClientMsisdnExportText(
  listId: MsisdnListId,
  format: 'txt' | 'csv'
): string {
  const sourceArr = cachedMsisdnLists[listId] ?? [];
  if (format === 'txt') {
    return sourceArr.join('\n');
  }
  return ['MSISDN', ...sourceArr].join('\n');
}

function isZeroServedStatusLabel(label: string): boolean {
  const norm = label.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  return (
    norm === '0 served cold' ||
    norm === '0 served' ||
    /(?:^|\b)0\s*served\b/.test(norm) ||
    /\bzero\s*served\b/.test(norm) ||
    norm === '0'
  );
}

export function computeOrderedCustomerBaseSummary(): OrderedCustomerSummaryData {
  if (cachedOrderedSummary && cachedOrderedSummary.epoch === datasetEpoch) {
    return cachedOrderedSummary.data;
  }

  const mainDs = cachedDatasets.main_cohort;
  const kamSet = cachedMsisdnSets.kam ?? cachedStaticMsisdnSets.kam;
  const metabaseSet = cachedMsisdnSets.metabase_dnd ?? cachedStaticMsisdnSets.metabase_dnd;
  const manualGsheetSet =
    cachedMsisdnSets.manual_exclude_gsheet ?? cachedStaticMsisdnSets.manual_exclude_gsheet;
  const manualXlsxSet =
    cachedMsisdnSets.manual_exclude_xlsx ?? cachedStaticMsisdnSets.manual_exclude_xlsx;
  const neverAnsSet =
    cachedMsisdnSets.never_ans_list ?? cachedStaticMsisdnSets.never_ans_list;

  const manualUniqueSize = (() => {
    if (!manualGsheetSet && !manualXlsxSet) return 0;
    if (!manualGsheetSet) return manualXlsxSet!.size;
    if (!manualXlsxSet) return manualGsheetSet.size;
    const union = new Set<string>(manualGsheetSet);
    for (const num of manualXlsxSet) union.add(num);
    return union.size;
  })();

  const dndSourceCounts = {
    kam: kamSet?.size ?? 0,
    metabaseDnd: metabaseSet?.size ?? 0,
    manualExclude: manualUniqueSize,
    neverAns: neverAnsSet?.size ?? 0,
  };

  if (!mainDs || mainDs.rowTuples.length === 0) {
    const emptySummary: OrderedCustomerSummaryData = {
      isLoaded: false,
      totalRows: 0,
      validMsisdnRows: 0,
      dndSourceCounts,
      greaterThanZeroRows: [],
      zeroServedRows: [],
      subTotalGreaterThanZero: 0,
      subTotalGreaterThanZeroRatio: 0,
      subTotalZeroServed: 0,
      subTotalZeroServedRatio: 0,
      totals: {
        leadCount: 0,
        kam: 0,
        metabaseDnd: 0,
        manualExclude: 0,
        neverAns: 0,
        totalDnd: 0,
        nonDnd: 0,
        ratio: 0,
        count17_21: 0,
        count22_27: 0,
      },
    };
    cachedOrderedSummary = { epoch: datasetEpoch, data: emptySummary };
    return emptySummary;
  }

  const columns = mainDs.columns;
  const rowTuples = mainDs.rowTuples;
  const colMap = buildNormColMap(columns);
  const phoneColIdx = detectPhoneColumnFromTuples(columns, rowTuples);
  const statusColIdx =
    colMap.get('customerstatusdetails') ??
    colMap.get('customerstatusdetail') ??
    colMap.get('customerstatus') ??
    -1;
  const yearColIdx = colMap.get('lastservedyear') ?? colMap.get('year') ?? -1;
  const maxPlacedColIdx = colMap.get('maxplaceddate') ?? -1;

  interface BucketAcc {
    customerStatusDetails: string;
    isZeroServed: boolean;
    leadCount: number;
    kam: number;
    metabaseDnd: number;
    manualExclude: number;
    neverAns: number;
    nonDnd: number;
    count17_21: number;
    count22_27: number;
  }

  const buckets = new Map<string, BucketAcc>();
  let validMsisdnRows = 0;

  for (let i = 0; i < rowTuples.length; i++) {
    const tuple = rowTuples[i];
    const rawStatus = statusColIdx >= 0 ? (tuple[statusColIdx] || '').trim() : '';
    const statusLabel = rawStatus || '(Blank)';

    let acc = buckets.get(statusLabel);
    if (!acc) {
      acc = {
        customerStatusDetails: statusLabel,
        isZeroServed: isZeroServedStatusLabel(statusLabel),
        leadCount: 0,
        kam: 0,
        metabaseDnd: 0,
        manualExclude: 0,
        neverAns: 0,
        nonDnd: 0,
        count17_21: 0,
        count22_27: 0,
      };
      buckets.set(statusLabel, acc);
    }

    acc.leadCount++;

    const msisdn = phoneColIdx >= 0 ? normalizeMsisdn11(tuple[phoneColIdx] || '') : '';
    if (msisdn) validMsisdnRows++;

    // Exclusive priority left-join: KAM -> Metabase_DND -> Manual_Exclude -> Never_Ans
    if (msisdn && kamSet?.has(msisdn)) {
      acc.kam++;
    } else if (msisdn && metabaseSet?.has(msisdn)) {
      acc.metabaseDnd++;
    } else if (
      msisdn &&
      (manualGsheetSet?.has(msisdn) || manualXlsxSet?.has(msisdn))
    ) {
      acc.manualExclude++;
    } else if (msisdn && neverAnsSet?.has(msisdn)) {
      acc.neverAns++;
    } else {
      acc.nonDnd++;
      // 0 served cold is excluded from 2017 to 2021 and 2022 to 2027 counts
      if (!acc.isZeroServed) {
        let yr: number | null = null;
        if (yearColIdx >= 0) {
          yr = parseLastServedYear(tuple[yearColIdx] || '');
        }
        if (yr === null && maxPlacedColIdx >= 0) {
          yr = extractYearFromDateOrYear(tuple[maxPlacedColIdx] || '');
        }

        if (yr !== null) {
          if (yr >= 2017 && yr <= 2021) {
            acc.count17_21++;
          } else if (yr >= 2022 && yr <= 2027) {
            acc.count22_27++;
          }
        }
      }
    }
  }

  let totalLeadCount = 0;
  let totalKam = 0;
  let totalMetabase = 0;
  let totalManual = 0;
  let totalNeverAns = 0;
  let totalDndSum = 0;
  let totalNonDnd = 0;
  let total17_21 = 0;
  let total22_27 = 0;

  for (const acc of buckets.values()) {
    const dnd = acc.kam + acc.metabaseDnd + acc.manualExclude + acc.neverAns;
    totalLeadCount += acc.leadCount;
    totalKam += acc.kam;
    totalMetabase += acc.metabaseDnd;
    totalManual += acc.manualExclude;
    totalNeverAns += acc.neverAns;
    totalDndSum += dnd;
    totalNonDnd += acc.nonDnd;
    if (!acc.isZeroServed) {
      total17_21 += acc.count17_21;
      total22_27 += acc.count22_27;
    }
  }

  const greaterThanZeroRows: OrderedCustomerSummaryRow[] = [];
  const zeroServedRows: OrderedCustomerSummaryRow[] = [];
  let subTotalGreaterThanZero = 0;
  let subTotalZeroServed = 0;

  for (const acc of buckets.values()) {
    const rowDnd = acc.kam + acc.metabaseDnd + acc.manualExclude + acc.neverAns;
    const row: OrderedCustomerSummaryRow = {
      customerStatusDetails: acc.customerStatusDetails,
      isZeroServed: acc.isZeroServed,
      leadCount: acc.leadCount,
      kam: acc.kam,
      metabaseDnd: acc.metabaseDnd,
      manualExclude: acc.manualExclude,
      neverAns: acc.neverAns,
      totalDnd: rowDnd,
      nonDnd: acc.nonDnd,
      ratio: totalNonDnd > 0 ? acc.nonDnd / totalNonDnd : 0,
      count17_21: acc.isZeroServed ? 0 : acc.count17_21,
      count22_27: acc.isZeroServed ? 0 : acc.count22_27,
    };

    if (acc.isZeroServed) {
      zeroServedRows.push(row);
      subTotalZeroServed += acc.nonDnd;
    } else {
      greaterThanZeroRows.push(row);
      subTotalGreaterThanZero += acc.nonDnd;
    }
  }

  const naturalSort = (a: OrderedCustomerSummaryRow, b: OrderedCustomerSummaryRow) =>
    a.customerStatusDetails.localeCompare(b.customerStatusDetails, undefined, {
      numeric: true,
      sensitivity: 'base',
    });

  greaterThanZeroRows.sort(naturalSort);
  zeroServedRows.sort(naturalSort);

  const subTotalGreaterThanZeroRatio =
    totalNonDnd > 0 ? Math.round((subTotalGreaterThanZero / totalNonDnd) * 100) : 0;
  const subTotalZeroServedRatio =
    totalNonDnd > 0 ? Math.round((subTotalZeroServed / totalNonDnd) * 100) : 0;

  const summaryData: OrderedCustomerSummaryData = {
    isLoaded: true,
    totalRows: rowTuples.length,
    validMsisdnRows,
    dndSourceCounts,
    greaterThanZeroRows,
    zeroServedRows,
    subTotalGreaterThanZero,
    subTotalGreaterThanZeroRatio,
    subTotalZeroServed,
    subTotalZeroServedRatio,
    totals: {
      leadCount: totalLeadCount,
      kam: totalKam,
      metabaseDnd: totalMetabase,
      manualExclude: totalManual,
      neverAns: totalNeverAns,
      totalDnd: totalDndSum,
      nonDnd: totalNonDnd,
      ratio: totalNonDnd > 0 ? 1 : 0,
      count17_21: total17_21,
      count22_27: total22_27,
    },
  };
  cachedOrderedSummary = { epoch: datasetEpoch, data: summaryData };
  return summaryData;
}

export async function exportOrderedCustomerBaseSummaryToXlsx(
  summary: OrderedCustomerSummaryData,
  perDayDays: number
): Promise<void> {
  const safeDays = Math.max(1, Math.floor(perDayDays || 50));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('orderd_customer base summary');

  const thinSide: ExcelJS.Border = {
    style: 'thin',
    color: { argb: 'FF000000' },
  };
  const gridBorder: Partial<ExcelJS.Borders> = {
    top: thinSide,
    left: thinSide,
    bottom: thinSide,
    right: thinSide,
  };

  const headers = [
    'Customer_status_details',
    'Lead Count',
    'KAM',
    'Metabase_DND',
    'Manual_Exclude',
    'Never_Ans',
    'Total DND',
    'Non_DND',
    'Ratio',
    'Sub Total',
    '2017 to 2021',
    '2022 to 2027',
    'Per Day 2017 to 2021',
    'Per Day 2022 to 2027',
    'Per Day Total',
  ];

  const colWidths = [28, 14, 12, 15, 16, 13, 13, 13, 10, 18, 15, 15, 21, 21, 16];
  for (let c = 1; c <= headers.length; c++) {
    ws.getColumn(c).width = colWidths[c - 1];
  }

  const headerRow = ws.addRow(headers);
  headerRow.height = 24;
  for (let c = 1; c <= headers.length; c++) {
    const cell = headerRow.getCell(c);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF26105B' },
    };
    cell.font = {
      name: 'Calibri',
      size: 10.5,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 1 ? 'left' : 'center',
    };
    cell.border = gridBorder;
  }

  let totalPerDay17 = 0;
  let totalPerDay22 = 0;

  const writeDataRow = (r: OrderedCustomerSummaryRow) => {
    const perDay17 = r.isZeroServed ? 0 : Math.round(r.count17_21 / safeDays);
    const perDay22 = r.isZeroServed ? 0 : Math.round(r.count22_27 / safeDays);
    const perDayTot = perDay17 + perDay22;
    if (!r.isZeroServed) {
      totalPerDay17 += perDay17;
      totalPerDay22 += perDay22;
    }

    const row = ws.addRow([
      r.customerStatusDetails,
      r.leadCount,
      r.kam,
      r.metabaseDnd,
      r.manualExclude,
      r.neverAns,
      r.totalDnd,
      r.nonDnd,
      r.ratio,
      '',
      r.isZeroServed ? '-' : r.count17_21,
      r.isZeroServed ? '-' : r.count22_27,
      r.isZeroServed ? '-' : perDay17,
      r.isZeroServed ? '-' : perDay22,
      r.isZeroServed ? '-' : perDayTot,
    ]);
    row.height = 20;
    for (let c = 1; c <= headers.length; c++) {
      const cell = row.getCell(c);
      cell.font = { name: 'Calibri', size: 10.5 };
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 ? 'left' : 'center',
      };
      cell.border = gridBorder;
      if (c === 9) {
        cell.numFmt = '0.00%';
      } else if (c >= 2 && c !== 10 && (!r.isZeroServed || c < 11)) {
        cell.numFmt = '#,##0';
      }
    }
  };

  if (summary.greaterThanZeroRows.length > 0) {
    const startRowNum = ws.rowCount + 1;
    for (const r of summary.greaterThanZeroRows) {
      writeDataRow(r);
    }
    const endRowNum = ws.rowCount;
    if (endRowNum > startRowNum) {
      ws.mergeCells(`J${startRowNum}:J${endRowNum}`);
    }
    const subCell = ws.getCell(`J${startRowNum}`);
    subCell.value = `1 to 20+ served\n${summary.subTotalGreaterThanZero.toLocaleString()} (${summary.subTotalGreaterThanZeroRatio}%)`;
    subCell.font = { name: 'Calibri', size: 10.5, bold: true };
    subCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    subCell.border = gridBorder;
  }

  if (summary.zeroServedRows.length > 0) {
    const startRowNum = ws.rowCount + 1;
    for (const r of summary.zeroServedRows) {
      writeDataRow(r);
    }
    const endRowNum = ws.rowCount;
    if (endRowNum > startRowNum) {
      ws.mergeCells(`J${startRowNum}:J${endRowNum}`);
    }
    const subCell = ws.getCell(`J${startRowNum}`);
    subCell.value = `0 served cold\n${summary.subTotalZeroServed.toLocaleString()} (${summary.subTotalZeroServedRatio}%)`;
    subCell.font = { name: 'Calibri', size: 10.5, bold: true };
    subCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    subCell.border = gridBorder;
  }

  const t = summary.totals;
  const totalRow = ws.addRow([
    'Grand Total',
    t.leadCount,
    t.kam,
    t.metabaseDnd,
    t.manualExclude,
    t.neverAns,
    t.totalDnd,
    t.nonDnd,
    t.ratio,
    '',
    t.count17_21,
    t.count22_27,
    totalPerDay17,
    totalPerDay22,
    totalPerDay17 + totalPerDay22,
  ]);
  totalRow.height = 22;
  for (let c = 1; c <= headers.length; c++) {
    const cell = totalRow.getCell(c);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD9E1F2' },
    };
    cell.font = {
      name: 'Calibri',
      size: 10.5,
      bold: true,
      color: { argb: 'FF000000' },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 1 ? 'left' : 'center',
    };
    cell.border = gridBorder;
    if (c === 9) {
      cell.numFmt = '0.00%';
    } else if (c >= 2 && c !== 10) {
      cell.numFmt = '#,##0';
    }
  }

  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 1, topLeftCell: 'B2', activeCell: 'B2' }];

  const buffer = await wb.xlsx.writeBuffer({
    zip: { compression: 'DEFLATE', compressionOptions: { level: 1 } },
  });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `orderd_customer_base_summary_${formatTargetDateForFilename()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup errors
    }
  }, 10000);
}

