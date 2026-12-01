import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  CallDetailsFilterConfig,
  CustomDndSource,
  DatasetPreviewResponse,
  DndListId,
  FileLoadResult,
  LeadDndMappingMap,
  MsisdnListId,
  MsisdnListSummary,
  MsisdnListsResponse,
  MsisdnPreviewResponse,
  PathFieldDefinition,
  PathKey,
  ReadyLeadListId,
  ReadyLeadSummary,
  ReadyMsisdnListId,
  SegmentId,
} from '../types';

export interface CachedSourceDataset {
  key: PathKey;
  segment: SegmentId;
  columns: string[];
  rows: Array<Record<string, string>>;
}

export interface CachedLeadDataset {
  id: ReadyLeadListId;
  columns: string[];
  rows: Array<Record<string, string>>;
  rowMsisdns: string[];
}

import type { WorkerOutboundMessage, WorkerRequest } from './parseWorker';

export type ProgressCallback = (
  pct: number,
  stageLabel?: string,
  completedSteps?: number
) => void;

export function getTotalStepsForPathKey(key: PathKey, isGoogleSheet: boolean): number {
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

interface PreParsedCallRecord {
  msisdn: string;
  status: 'Dialed' | 'Answered';
  dateIso: string | null;
}

let cachedDatasets: Partial<Record<PathKey, CachedSourceDataset>> = {};
let cachedMsisdnLists: Partial<Record<MsisdnListId, string[]>> = {};
let cachedStaticMsisdnLists: Partial<Record<MsisdnListId, string[]>> = {};
let cachedCallRecords: PreParsedCallRecord[] | null = null;
let cachedCallHasDateCol = false;
let cachedFilterCache: { key: string; response: MsisdnListsResponse } | null = null;
let cachedLeadDatasets: Partial<Record<ReadyLeadListId, CachedLeadDataset>> = {};
let cachedLeadFilteredRowsCache = new Map<
  string,
  { columns: string[]; rows: Array<Record<string, string>>; rawCount: number; excludedCount: number }
>();

export function resetClientDatasets(): void {
  cachedDatasets = {};
  cachedMsisdnLists = {};
  cachedStaticMsisdnLists = {};
  cachedCallRecords = null;
  cachedCallHasDateCol = false;
  cachedFilterCache = null;
  cachedLeadDatasets = {};
  cachedLeadFilteredRowsCache.clear();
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

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

async function normalizeRecordsIncremental(
  rawRows: Array<Record<string, unknown>>,
  startPct: number,
  endPct: number,
  onProgress?: ProgressCallback,
  stageLabel?: string,
  extraTransform?: (cleanRow: Record<string, string>) => void,
  forcedColumns?: string[]
): Promise<{
  columns: string[];
  rows: Array<Record<string, string>>;
}> {
  const colSet = new Set<string>(forcedColumns ?? []);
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
  if (forcedColumns) {
    for (const fc of forcedColumns) {
      colSet.add(fc);
    }
  }

  const columns = Array.from(colSet);
  const total = rawRows.length;
  if (total === 0) {
    onProgress?.(roundDecimalPct(endPct), stageLabel);
    return { columns, rows: [] };
  }

  const rows: Array<Record<string, string>> = new Array(total);
  const tickCount = Math.min(25, Math.max(1, Math.ceil(total / 150)));
  const batchSize = Math.max(1, Math.ceil(total / tickCount));

  for (let startIdx = 0; startIdx < total; startIdx += batchSize) {
    const endIdx = Math.min(total, startIdx + batchSize);
    for (let i = startIdx; i < endIdx; i++) {
      const raw = rawRows[i];
      const clean: Record<string, string> = {};
      for (let c = 0; c < columns.length; c++) {
        const col = columns[c];
        clean[col] = normalizeCellValue(raw[col]);
      }
      if (extraTransform) {
        extraTransform(clean);
      }
      rows[i] = clean;
    }

    const ratio = endIdx / total;
    const pct = roundDecimalPct(startPct + ratio * (endPct - startPct));
    onProgress?.(pct, stageLabel);
    await nextFrame();
  }

  return { columns, rows };
}

async function serializeRawRowsToCleanCsvIncremental(
  rawRows: Array<Record<string, unknown>>,
  startPct: number,
  endPct: number,
  onProgress?: ProgressCallback,
  stageLabel = 'Converting to clean CSV'
): Promise<string> {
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
  const columns = Array.from(colSet);
  if (columns.length === 0) {
    onProgress?.(roundDecimalPct(endPct), stageLabel);
    return '';
  }

  const total = rawRows.length;
  const lines: string[] = new Array(total + 1);
  lines[0] = columns.map(escapeCsvCell).join(',');

  if (total === 0) {
    onProgress?.(roundDecimalPct(endPct), stageLabel);
    return lines[0];
  }

  const tickCount = Math.min(18, Math.max(1, Math.ceil(total / 200)));
  const batchSize = Math.max(1, Math.ceil(total / tickCount));

  for (let startIdx = 0; startIdx < total; startIdx += batchSize) {
    const endIdx = Math.min(total, startIdx + batchSize);
    for (let i = startIdx; i < endIdx; i++) {
      const raw = rawRows[i];
      const cells = new Array<string>(columns.length);
      for (let c = 0; c < columns.length; c++) {
        cells[c] = escapeCsvCell(normalizeCellValue(raw[columns[c]]));
      }
      lines[i + 1] = cells.join(',');
    }

    const ratio = endIdx / total;
    const pct = roundDecimalPct(startPct + ratio * (endPct - startPct));
    onProgress?.(pct, stageLabel);
    await nextFrame();
  }

  return lines.join('\n');
}

async function readFileBytesIncremental(
  file: File,
  startPct: number,
  endPct: number,
  onProgress?: ProgressCallback,
  stageLabel = 'Reading file',
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  const totalBytes = file.size;
  if (totalBytes === 0) {
    onProgress?.(roundDecimalPct(endPct), stageLabel);
    return new Uint8Array(0);
  }

  const sliceCount = totalBytes < 512 * 1024 ? 4 : Math.min(18, Math.ceil(totalBytes / (512 * 1024)));
  const sliceBytes = Math.max(64 * 1024, Math.ceil(totalBytes / sliceCount));
  const out = new Uint8Array(totalBytes);
  let offset = 0;

  while (offset < totalBytes) {
    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    const end = Math.min(totalBytes, offset + sliceBytes);
    const chunkBuf = await file.slice(offset, end).arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    out.set(new Uint8Array(chunkBuf), offset);
    offset = end;

    const pct = roundDecimalPct(startPct + (offset / totalBytes) * (endPct - startPct));
    onProgress?.(pct, stageLabel);
    await nextFrame();
  }

  return out;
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
  const existingClmCols = dataset.columns.filter(
    (c) => c.trim().toLowerCase() === 'clm_mapping'
  );
  const filteredCols = dataset.columns.filter(
    (c) => c.trim().toLowerCase() !== 'clm_mapping'
  );
  const columns = [...filteredCols, 'CLM_Mapping'];

  const rows = dataset.rows.map((row) => {
    const nextRow: Record<string, string> = {};
    for (const col of filteredCols) {
      nextRow[col] = row[col] ?? '';
    }
    // Remove case-variant leftovers and map CLM_Mapping to plus_80_sec_lead
    void existingClmCols;
    nextRow.CLM_Mapping = 'plus_80_sec_lead';
    return nextRow;
  });

  return {
    ...dataset,
    columns,
    rows,
  };
}

function extractRowNormalizedMsisdns(
  columns: string[],
  rows: Array<Record<string, string>>,
  segment: SegmentId,
  key: PathKey
): string[] {
  if (rows.length === 0 || columns.length === 0) return [];
  const phoneCol = detectPhoneColumn({ key, segment, columns, rows });
  if (!phoneCol) return new Array(rows.length).fill('');
  const out = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    out[i] = normalizeMsisdn11(rows[i][phoneCol] || '');
  }
  return out;
}

function applyPostProcessingRules(def: PathFieldDefinition, rawDataset: CachedSourceDataset): CachedSourceDataset {
  const dataset =
    def.key === 'plus_45' ? canonicalizePlus45Dataset(rawDataset) : rawDataset;

  cachedDatasets[def.key] = dataset;
  cachedFilterCache = null;
  cachedLeadFilteredRowsCache.clear();

  // Pre-index MSISDN sets once during processing so Page 2 switches in <1ms
  if (def.key === 'previous_month') {
    const phoneCol = detectPhoneColumn(dataset);
    const dateCol = detectDateColumn(dataset);
    cachedCallHasDateCol = Boolean(dateCol);
    const records: PreParsedCallRecord[] = [];
    if (phoneCol) {
      for (const row of dataset.rows) {
        const msisdn = normalizeMsisdn11(row[phoneCol] || '');
        if (!msisdn) continue;
        const status = (row.call_status || '').trim();
        if (status !== 'Dialed' && status !== 'Answered') continue;
        const dateIso = dateCol ? parseCellDateToIso(row[dateCol] || '') : null;
        records.push({ msisdn, status, dateIso });
      }
    }
    cachedCallRecords = records;
  } else {
    const dndSpec = DND_EXCLUDE_SPECS.find((s) => s.sourceKey === def.key);
    if (dndSpec) {
      cachedStaticMsisdnLists[dndSpec.id] = extractUniqueMsisdns(dataset);
    }
    const leadSpec = LEAD_SOURCE_SPECS.find((s) => s.sourceKey === def.key);
    if (leadSpec) {
      cachedStaticMsisdnLists[leadSpec.id] = extractUniqueMsisdns(dataset);
    }
  }

  // Main Cohort split logic on Customer_Status_Details
  if (def.key === 'main_cohort') {
    const statusCol =
      dataset.columns.find((c) => c === 'Customer_Status_Details') ??
      dataset.columns.find((c) => c.trim().toLowerCase() === 'customer_status_details');

    const allMsisdns = extractRowNormalizedMsisdns(
      dataset.columns,
      dataset.rows,
      dataset.segment,
      dataset.key
    );

    const retentionRows: Array<Record<string, string>> = [];
    const retentionMsisdns: string[] = [];
    const zeroServedRows: Array<Record<string, string>> = [];
    const zeroServedMsisdns: string[] = [];

    for (let i = 0; i < dataset.rows.length; i++) {
      const row = dataset.rows[i];
      const statusVal = statusCol ? (row[statusCol] || '').trim().toLowerCase() : '';
      if (statusVal === '0 served cold') {
        zeroServedRows.push(row);
        zeroServedMsisdns.push(allMsisdns[i] || '');
      } else {
        retentionRows.push(row);
        retentionMsisdns.push(allMsisdns[i] || '');
      }
    }

    cachedLeadDatasets.retention_lead = {
      id: 'retention_lead',
      columns: dataset.columns,
      rows: retentionRows,
      rowMsisdns: retentionMsisdns,
    };
    cachedLeadDatasets.zero_served_lead = {
      id: 'zero_served_lead',
      columns: dataset.columns,
      rows: zeroServedRows,
      rowMsisdns: zeroServedMsisdns,
    };
    return dataset;
  }

  if (def.key === 'plus_45') {
    const mappedRows = dataset.rows.filter(
      (row) => row.CLM_Mapping === 'plus_80_sec_lead'
    );
    cachedLeadDatasets.plus_80_sec_lead = {
      id: 'plus_80_sec_lead',
      columns: dataset.columns,
      rows: mappedRows,
      rowMsisdns: extractRowNormalizedMsisdns(
        dataset.columns,
        mappedRows,
        dataset.segment,
        dataset.key
      ),
    };
    return dataset;
  }

  const sourceToLeadMap: Partial<Record<PathKey, ReadyLeadListId>> = {
    new_reg: 'new_reg_lead',
    info_call: 'info_call_lead',
    internal_cold_raw: 'internal_aqn_lead',
    external_cold_main_raw: 'external_aqn_lead',
    ib_call: 'ib_called_non_ordered_lead',
  };

  const leadId = sourceToLeadMap[def.key];
  if (leadId) {
    cachedLeadDatasets[leadId] = {
      id: leadId,
      columns: dataset.columns,
      rows: dataset.rows,
      rowMsisdns: extractRowNormalizedMsisdns(
        dataset.columns,
        dataset.rows,
        dataset.segment,
        dataset.key
      ),
    };
  }
  return dataset;
}

const CONVERT_TO_CSV_XLSX_KEYS = new Set<PathKey>(['main_cohort', 'internal_cold_raw']);

async function parseExcelBytesViaCsvFirst(
  def: PathFieldDefinition,
  targetPath: string,
  bytes: Uint8Array,
  fileName: string,
  startTime: number,
  onProgress?: ProgressCallback
): Promise<FileLoadResult> {
  let simPct = 26.0;
  onProgress?.(simPct, 'Loading workbook');
  await nextFrame();

  const ticker = window.setInterval(() => {
    simPct = Math.min(44.8, roundDecimalPct(simPct + 1.3));
    onProgress?.(simPct, 'Loading workbook');
  }, 55);

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, {
      type: 'array',
      dense: true,
      cellStyles: false,
      cellFormula: false,
      cellHTML: false,
    });
  } finally {
    window.clearInterval(ticker);
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`No worksheets found in ${fileName}`);
  }

  // Step 1: Convert XLSX sheet into CSV format in memory
  let convPct = 46.0;
  onProgress?.(convPct, 'Converting XLSX to CSV');
  await nextFrame();

  const convTicker = window.setInterval(() => {
    convPct = Math.min(57.6, roundDecimalPct(convPct + 1.2));
    onProgress?.(convPct, 'Converting XLSX to CSV');
  }, 55);

  let convertedCsvText = '';
  try {
    convertedCsvText = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheetName], {
      FS: ',',
      RS: '\n',
      blankrows: false,
    });
  } finally {
    window.clearInterval(convTicker);
  }

  onProgress?.(60.0, 'Reading converted CSV');
  await nextFrame();

  // Step 2: Read & parse from that converted CSV
  const parsedFromCsv = parseCsvRawWithPapa(convertedCsvText, { autoSep: false });
  onProgress?.(68.5, 'Parsing converted CSV');
  await nextFrame();

  // Step 3: Normalize rows incrementally & apply downstream split/mapping rules
  const normalized = await normalizeRecordsIncremental(
    parsedFromCsv.rawRows,
    68.5,
    99.2,
    onProgress,
    'Applying lead rules'
  );

  const dataset: CachedSourceDataset = {
    key: def.key,
    segment: def.segment,
    columns: normalized.columns,
    rows: normalized.rows,
  };
  applyPostProcessingRules(def, dataset);
  onProgress?.(100, 'Done');

  return {
    key: def.key,
    segment: def.segment,
    fileType: def.fileType,
    path: targetPath,
    status: 'success',
    rowCount: normalized.rows.length,
    loadTimeMs: Math.round(performance.now() - startTime),
    columns: normalized.columns,
    detectedSeparator: ',',
    sourceMode: 'browser_upload',
    uploadedFileName: fileName,
  };
}

async function parseAllCityColdViaCleanCsv(
  def: PathFieldDefinition,
  targetPath: string,
  bytes: Uint8Array,
  fileName: string,
  startTime: number,
  onProgress?: ProgressCallback
): Promise<FileLoadResult> {
  // Step 1: Decode raw latin1 bytes & auto-detect original delimiter
  onProgress?.(26.5, 'Decoding latin1 CSV');
  await nextFrame();

  const rawText = new TextDecoder('iso-8859-1').decode(bytes);
  onProgress?.(32.0, 'Detecting delimiter');
  await nextFrame();

  const parsedRaw = parseCsvRawWithPapa(rawText, { autoSep: true });
  onProgress?.(44.0, 'Converting to clean CSV');
  await nextFrame();

  // Step 2: Convert / standardize into a clean UTF-8 comma-separated CSV buffer
  const cleanCsvText = await serializeRawRowsToCleanCsvIncremental(
    parsedRaw.rawRows,
    44.0,
    66.0,
    onProgress,
    'Converting to clean CSV'
  );

  const cleanCsvBuffer = new TextEncoder().encode(cleanCsvText);
  onProgress?.(70.5, 'Reading converted CSV');
  await nextFrame();

  // Step 3: Read & parse directly from the converted clean CSV buffer
  const standardizedText = new TextDecoder('utf-8').decode(cleanCsvBuffer);
  const parsedClean = parseCsvRawWithPapa(standardizedText, { autoSep: false });
  onProgress?.(77.5, 'Parsing converted CSV');
  await nextFrame();

  const normalized = await normalizeRecordsIncremental(
    parsedClean.rawRows,
    77.5,
    99.2,
    onProgress,
    'Finalizing external_aqn_lead'
  );

  const dataset: CachedSourceDataset = {
    key: def.key,
    segment: def.segment,
    columns: normalized.columns,
    rows: normalized.rows,
  };
  applyPostProcessingRules(def, dataset);
  onProgress?.(100, 'Done');

  return {
    key: def.key,
    segment: def.segment,
    fileType: def.fileType,
    path: targetPath,
    status: 'success',
    rowCount: normalized.rows.length,
    loadTimeMs: Math.round(performance.now() - startTime),
    columns: normalized.columns,
    detectedSeparator: parsedRaw.detectedSeparator,
    sourceMode: 'browser_upload',
    uploadedFileName: fileName,
  };
}

async function parseExcelBytesIncremental(
  def: PathFieldDefinition,
  targetPath: string,
  bytes: Uint8Array,
  fileName: string,
  startTime: number,
  onProgress?: ProgressCallback
): Promise<FileLoadResult> {
  if (CONVERT_TO_CSV_XLSX_KEYS.has(def.key)) {
    return parseExcelBytesViaCsvFirst(def, targetPath, bytes, fileName, startTime, onProgress);
  }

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
    const sheet1Name =
      workbook.SheetNames.find((n) => n === 'Sheet1') ??
      workbook.SheetNames.find((n) => n.toLowerCase() === 'sheet1');
    const sheet2Name =
      workbook.SheetNames.find((n) => n === 'Sheet2') ??
      workbook.SheetNames.find((n) => n.toLowerCase() === 'sheet2');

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

    const combined: Array<Record<string, unknown>> = new Array(sheet1Raw.length + sheet2Raw.length);
    for (let i = 0; i < sheet1Raw.length; i++) {
      combined[i] = { ...sheet1Raw[i], call_status: 'Dialed' };
    }
    for (let i = 0; i < sheet2Raw.length; i++) {
      combined[sheet1Raw.length + i] = { ...sheet2Raw[i], call_status: 'Answered' };
    }

    const normalized = await normalizeRecordsIncremental(
      combined,
      78.0,
      99.2,
      onProgress,
      'Normalizing rows',
      undefined,
      ['call_status']
    );

    const dataset: CachedSourceDataset = {
      key: def.key,
      segment: def.segment,
      columns: normalized.columns,
      rows: normalized.rows,
    };
    applyPostProcessingRules(def, dataset);
    onProgress?.(100, 'Done');

    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: targetPath,
      status: 'success',
      rowCount: normalized.rows.length,
      loadTimeMs: Math.round(performance.now() - startTime),
      columns: normalized.columns,
      dialedCount: sheet1Raw.length,
      answeredCount: sheet2Raw.length,
      sourceMode: 'browser_upload',
      uploadedFileName: fileName,
    };
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`No worksheets found in ${fileName}`);
  }
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    workbook.Sheets[firstSheetName],
    { defval: '', raw: false }
  );
  onProgress?.(74.0, 'Normalizing rows');
  await nextFrame();

  const isPlus45 = def.key === 'plus_45';
  const normalized = await normalizeRecordsIncremental(
    rawRows,
    74.0,
    99.2,
    onProgress,
    'Normalizing rows',
    isPlus45
      ? (row) => {
          row.CLM_Mapping = 'plus_80_sec_lead';
        }
      : undefined,
    isPlus45 ? ['CLM_Mapping'] : undefined
  );

  const dataset: CachedSourceDataset = {
    key: def.key,
    segment: def.segment,
    columns: normalized.columns,
    rows: normalized.rows,
  };
  const finalDataset = applyPostProcessingRules(def, dataset);
  onProgress?.(100, 'Done');

  return {
    key: def.key,
    segment: def.segment,
    fileType: def.fileType,
    path: targetPath,
    status: 'success',
    rowCount: finalDataset.rows.length,
    loadTimeMs: Math.round(performance.now() - startTime),
    columns: finalDataset.columns,
    sourceMode: 'browser_upload',
    uploadedFileName: fileName,
  };
}

interface WorkerTaskResult {
  columns: string[];
  rows: Array<Record<string, string>>;
  detectedSeparator?: string;
  dialedCount?: number;
  answeredCount?: number;
}

function runParseWorkerTask(
  request: WorkerRequest,
  initialPct: number,
  initialStage: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal
): Promise<WorkerTaskResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }

    const worker = new Worker(new URL('./parseWorker.ts', import.meta.url), {
      type: 'module',
    });

    let settled = false;
    let currentPct = initialPct;
    let currentStage = initialStage;
    let currentStep: number | undefined = undefined;

    // Gentle non-blocking creep ticker while worker runs synchronous XLSX/CSV work
    const creepTicker = window.setInterval(() => {
      if (settled) return;
      // Gently advance toward 92% ceiling without stalling, decelerating as it approaches cap
      const cap = currentPct < 55 ? 54 : currentPct < 80 ? 79 : 94;
      if (currentPct < cap) {
        const step = Math.max(0.2, (cap - currentPct) * 0.06);
        currentPct = roundDecimalPct(Math.min(cap, currentPct + step));
        onProgress?.(currentPct, currentStage, currentStep);
      }
    }, 80);

    const cleanup = () => {
      window.clearInterval(creepTicker);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
      if (settled) return;
      const msg = ev.data;
      if (msg.type === 'progress') {
        currentPct = Math.max(currentPct, msg.pct);
        currentStage = msg.stageLabel;
        if (msg.completedSteps !== undefined) {
          currentStep = msg.completedSteps;
        }
        onProgress?.(currentPct, currentStage, currentStep);
        return;
      }

      if (msg.type === 'done') {
        settled = true;
        cleanup();
        resolve({
          columns: msg.columns,
          rows: msg.rows,
          detectedSeparator: msg.detectedSeparator,
          dialedCount: msg.dialedCount,
          answeredCount: msg.answeredCount,
        });
        return;
      }

      if (msg.type === 'error') {
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(ev.message || 'Worker execution failed'));
    };

    const transferList: Transferable[] = [];
    if ('buffer' in request && request.buffer instanceof ArrayBuffer) {
      transferList.push(request.buffer);
    }
    worker.postMessage(request, transferList);
  });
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

    onProgress?.(1.0, 'Reading file', 0);
    await nextFrame();

    const isConvertXlsx = CONVERT_TO_CSV_XLSX_KEYS.has(def.key);
    const isAllCityCold = def.key === 'external_cold_main_raw';
    const readEndPct = isConvertXlsx || isAllCityCold ? 25.0 : 35.0;

    const bytes = await readFileBytesIncremental(
      file,
      1.0,
      readEndPct,
      onProgress,
      'Reading file',
      signal
    );

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const lowerName = file.name.toLowerCase();
    const isCsv =
      def.fileType === 'CSV' ||
      def.fileType === 'GOOGLE SHEET - AUTO' ||
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.txt');

    if (typeof Worker !== 'undefined') {
      const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const workerReq: WorkerRequest =
        isAllCityCold && isCsv
          ? { kind: 'csv_all_city_cold', buffer: bufferCopy }
          : isCsv
          ? { kind: 'csv_standard', buffer: bufferCopy, forcePlus45: def.key === 'plus_45' }
          : isConvertXlsx
          ? { kind: 'xlsx_to_csv', buffer: bufferCopy }
          : def.key === 'previous_month'
          ? { kind: 'xlsx_previous_month', buffer: bufferCopy }
          : { kind: 'xlsx_single', buffer: bufferCopy, forcePlus45: def.key === 'plus_45' };

      if (totalSteps > 1) {
        onProgress?.(readEndPct, 'Processing in worker', 1);
      }

      const workerOut = await runParseWorkerTask(
        workerReq,
        readEndPct,
        isCsv ? 'Parsing CSV' : 'Loading workbook',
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
        rows: workerOut.rows,
      };
      const finalDataset = applyPostProcessingRules(def, dataset);
      onProgress?.(100, 'Done', totalSteps);

      return {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: finalDataset.rows.length,
        loadTimeMs: Math.round(performance.now() - start),
        columns: finalDataset.columns,
        detectedSeparator: workerOut.detectedSeparator,
        dialedCount: workerOut.dialedCount,
        answeredCount: workerOut.answeredCount,
        sourceMode: 'browser_upload',
        uploadedFileName: file.name,
      };
    }

    // Fallback when Worker is unavailable
    if (isAllCityCold && isCsv) {
      const res = await parseAllCityColdViaCleanCsv(def, targetPath, bytes, file.name, start, onProgress);
      onProgress?.(100, 'Done', totalSteps);
      return res;
    }

    if (isCsv) {
      const decoder = new TextDecoder('utf-8');
      onProgress?.(38.5, 'Decoding CSV');
      await nextFrame();

      const text = decoder.decode(bytes);
      onProgress?.(46.0, 'Parsing CSV');
      await nextFrame();

      const parsedRaw = parseCsvRawWithPapa(text, { autoSep: true });
      onProgress?.(58.0, 'Normalizing rows');
      await nextFrame();

      const isPlus45 = def.key === 'plus_45';
      const normalized = await normalizeRecordsIncremental(
        parsedRaw.rawRows,
        58.0,
        99.2,
        onProgress,
        isPlus45 ? 'Mapping CLM_Mapping' : 'Normalizing rows',
        isPlus45
          ? (row) => {
              row.CLM_Mapping = 'plus_80_sec_lead';
            }
          : undefined,
        isPlus45 ? ['CLM_Mapping'] : undefined
      );

      const dataset: CachedSourceDataset = {
        key: def.key,
        segment: def.segment,
        columns: normalized.columns,
        rows: normalized.rows,
      };
      const finalDataset = applyPostProcessingRules(def, dataset);
      onProgress?.(100, 'Done', totalSteps);

      return {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: finalDataset.rows.length,
        loadTimeMs: Math.round(performance.now() - start),
        columns: finalDataset.columns,
        detectedSeparator: parsedRaw.detectedSeparator,
        sourceMode: 'browser_upload',
        uploadedFileName: file.name,
      };
    }

    const res = await parseExcelBytesIncremental(def, targetPath, bytes, file.name, start, onProgress);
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

    onProgress?.(1.5, 'Fetching Google Sheet', 0);
    await nextFrame();

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 20000);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    let response: Response;
    try {
      response = await fetch(trimmedUrl, {
        method: 'GET',
        mode: 'cors',
        redirect: 'follow',
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
    }

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} fetching Google Sheet CSV`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const contentLength = Number(response.headers.get('content-length') || '0');

    let csvText = '';
    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let received = 0;
      let streamPct = 5.0;

      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Cancelled', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          csvText += decoder.decode(value, { stream: true });
          if (contentLength > 0) {
            streamPct = roundDecimalPct(5.0 + Math.min(1, received / contentLength) * 45.0);
          } else {
            streamPct = Math.min(48.5, roundDecimalPct(streamPct + 2.3));
          }
          onProgress?.(streamPct, 'Downloading CSV', 0);
          await nextFrame();
        }
      }
      csvText += decoder.decode();
    } else {
      onProgress?.(25.0, 'Downloading CSV', 0);
      csvText = await response.text();
    }

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    onProgress?.(52.0, 'Parsing CSV', 1);
    await nextFrame();

    if (
      contentType.includes('text/html') ||
      csvText.trimStart().toLowerCase().startsWith('<!doctype html') ||
      csvText.trimStart().toLowerCase().startsWith('<html')
    ) {
      throw new Error(
        'Google Sheet returned HTML instead of CSV. Ensure sharing is set to "Anyone with the link can view".'
      );
    }

    let columns: string[] = [];
    let rows: Array<Record<string, string>> = [];
    let detectedSeparator = ',';

    if (typeof Worker !== 'undefined') {
      const workerOut = await runParseWorkerTask(
        { kind: 'csv_standard', text: csvText },
        52.0,
        'Parsing CSV',
        (pct, stage) => {
          const step = pct >= 70 ? 2 : 1;
          onProgress?.(pct, stage, step);
        },
        signal
      );
      columns = workerOut.columns;
      rows = workerOut.rows;
      detectedSeparator = workerOut.detectedSeparator || ',';
    } else {
      const parsedRaw = parseCsvRawWithPapa(csvText, { autoSep: false });
      detectedSeparator = parsedRaw.detectedSeparator;
      onProgress?.(60.0, 'Normalizing rows', 2);
      await nextFrame();

      const normalized = await normalizeRecordsIncremental(
        parsedRaw.rawRows,
        60.0,
        99.2,
        (pct, stage) => onProgress?.(pct, stage, 2),
        'Normalizing rows'
      );
      columns = normalized.columns;
      rows = normalized.rows;
    }

    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const dataset: CachedSourceDataset = {
      key: def.key,
      segment: def.segment,
      columns,
      rows,
    };
    applyPostProcessingRules(def, dataset);
    onProgress?.(100, 'Done', totalSteps);

    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: trimmedUrl,
      status: 'success',
      rowCount: rows.length,
      loadTimeMs: Math.round(performance.now() - start),
      columns,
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
    ruleNote: 'CSV-first · Customer_Status_Details != "0 Served cold"',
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
    ruleNote: 'Clean CSV-first (latin1, auto-sep)',
  },
  { id: 'ib_called_non_ordered_lead', sourceLabel: 'ib_called_non_ordered_lead.csv' },
  {
    id: 'plus_80_sec_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'CLM_Mapping = "plus_80_sec_lead"',
  },
];

export function getAvailableDndOptionGroups(customDndSources: CustomDndSource[] = []): {
  dndLists: MsisdnListId[];
  readyMsisdnLists: ReadyMsisdnListId[];
} {
  return {
    dndLists: [
      'recent_ordered_customer',
      'metabase_dnd',
      'extra_dnd_list_lead',
      'kam',
      'manual_exclude_xlsx',
      'manual_exclude_gsheet',
      'partner_ordered',
      'out_of_area',
      'acquisition_dial',
      'acquisition_ans',
      'retention_dial',
      'retention_ans',
      ...customDndSources.map((s) => s.id),
    ],
    readyMsisdnLists: [
      'main_cohort',
      'new_reg',
      'internal_cold',
      'external_cold',
      'plus_45',
      'ib_call',
      'info_call',
    ],
  };
}

function resolveDndCacheKey(id: MsisdnListId): MsisdnListId {
  if (id === 'metabase_DND') return 'metabase_dnd';
  if (id === 'manual_exclude') return 'manual_exclude_gsheet';
  if (id === 'ordered_customer') return 'partner_ordered';
  return id;
}

function getFilteredLeadDataset(
  leadId: ReadyLeadListId,
  mappedDndIds: MsisdnListId[],
  filters?: CallDetailsFilterConfig
): {
  columns: string[];
  rows: Array<Record<string, string>>;
  rawCount: number;
  excludedCount: number;
} | null {
  const lead = cachedLeadDatasets[leadId];
  if (!lead) return null;

  const cleanIds = mappedDndIds.filter(Boolean);
  if (cleanIds.length === 0) {
    return {
      columns: lead.columns,
      rows: lead.rows,
      rawCount: lead.rows.length,
      excludedCount: 0,
    };
  }

  if (filters) {
    computeClientMsisdnLists(filters);
  }

  const filtersKey = filters ? JSON.stringify(filters) : 'static';
  const cacheKey = `${leadId}|${cleanIds.join(',')}|${filtersKey}`;
  const cached = cachedLeadFilteredRowsCache.get(cacheKey);
  if (cached) return cached;

  const excludeSet = new Set<string>();
  for (const rawDndId of cleanIds) {
    const dndId = resolveDndCacheKey(rawDndId);
    const list = cachedMsisdnLists[dndId] ?? cachedStaticMsisdnLists[dndId] ?? [];
    for (let i = 0; i < list.length; i++) {
      excludeSet.add(list[i]);
    }
  }

  if (excludeSet.size === 0) {
    const out = {
      columns: lead.columns,
      rows: lead.rows,
      rawCount: lead.rows.length,
      excludedCount: 0,
    };
    cachedLeadFilteredRowsCache.set(cacheKey, out);
    return out;
  }

  const cleanRows: Array<Record<string, string>> = [];
  for (let i = 0; i < lead.rows.length; i++) {
    const msisdn = lead.rowMsisdns[i];
    if (msisdn && excludeSet.has(msisdn)) {
      continue;
    }
    cleanRows.push(lead.rows[i]);
  }

  const out = {
    columns: lead.columns,
    rows: cleanRows,
    rawCount: lead.rows.length,
    excludedCount: lead.rows.length - cleanRows.length,
  };
  cachedLeadFilteredRowsCache.set(cacheKey, out);
  return out;
}

export function getReadyLeadSummaries(
  dndMappings?: Partial<LeadDndMappingMap>,
  filters?: CallDetailsFilterConfig
): ReadyLeadSummary[] {
  if (filters) {
    computeClientMsisdnLists(filters);
  }
  return READY_LEAD_SPECS.map((spec) => {
    const mappedDndIds = dndMappings?.[spec.id] ?? [];
    const filtered = getFilteredLeadDataset(spec.id, mappedDndIds, filters);
    return {
      id: spec.id,
      sourceLabel: spec.sourceLabel,
      ruleNote: spec.ruleNote,
      rawRowCount: filtered?.rawCount ?? 0,
      rowCount: filtered?.rows.length ?? 0,
      excludedCount: filtered?.excludedCount ?? 0,
      mappedDndIds,
      isLoaded: Boolean(cachedLeadDatasets[spec.id]),
    };
  });
}

export type DatasetPreviewTarget =
  | { kind: 'source'; key: PathKey; title: string; subtitle: string }
  | {
      kind: 'lead';
      id: ReadyLeadListId;
      title: string;
      subtitle: string;
      dndIds?: MsisdnListId[];
      filters?: CallDetailsFilterConfig;
    };

function resolveDatasetForTarget(target: DatasetPreviewTarget): {
  columns: string[];
  rows: Array<Record<string, string>>;
} | null {
  if (target.kind === 'source') {
    const ds = cachedDatasets[target.key];
    return ds ? { columns: ds.columns, rows: ds.rows } : null;
  }
  const filtered = getFilteredLeadDataset(target.id, target.dndIds ?? [], target.filters);
  return filtered ? { columns: filtered.columns, rows: filtered.rows } : null;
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

  const trimmed = search.trim().toLowerCase();
  const filtered = trimmed
    ? ds.rows.filter((row) =>
        ds.columns.some((col) => (row[col] || '').toLowerCase().includes(trimmed))
      )
    : ds.rows;

  const totalRows = ds.rows.length;
  const filteredRows = filtered.length;
  const totalPages = Math.max(1, Math.ceil(filteredRows / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize;

  return {
    title: target.title,
    subtitle: target.subtitle,
    page: safePage,
    pageSize,
    totalRows,
    filteredRows,
    totalPages,
    columns: ds.columns,
    rows: filtered.slice(startIdx, startIdx + pageSize),
  };
}

export function getDatasetExportCsv(target: DatasetPreviewTarget): string {
  const ds = resolveDatasetForTarget(target);
  if (!ds || ds.columns.length === 0) return '';
  const lines: string[] = [ds.columns.map(escapeCsvCell).join(',')];
  for (const row of ds.rows) {
    lines.push(ds.columns.map((col) => escapeCsvCell(row[col] ?? '')).join(','));
  }
  return lines.join('\n');
}

// ---------- Page 2: MSISDN Normalization & Date Filtering (Client Memory) ----------

const PHONE_COLUMN_PATTERN =
  /^(phone|mobile|contact|number|msisdn|tel|cell|phone_no|mobile_no|contact_no|phone_number|mobile_number|customer_phone|customer_number)$/i;
const PHONE_FUZZY_PATTERN = /(phone|mobile|contact|msisdn|number)/i;
const DATE_COL_EXACT =
  /^(call_date|called_date|date|created_at|call_time|timestamp|call_dt|dt|dial_date|answer_date|last_call_date|activity_date)$/i;
const DATE_COL_FUZZY = /(date|time|dt|created|called|dialed|answer)/i;
const MONTH_ABBR: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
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

function parseCellDateToIso(rawVal: string): string | null {
  const s = (rawVal || '').trim();
  if (!s) return null;

  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    return toIsoDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 36526 && serial <= 73050) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const d = new Date(utcMs);
      return toIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
  }

  const monMatch = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2,4})(?:\s.*)?$/.exec(s);
  if (monMatch) {
    const day = Number(monMatch[1]);
    const monKey = monMatch[2].slice(0, 3).toLowerCase();
    const month = MONTH_ABBR[monKey];
    let year = Number(monMatch[3]);
    if (year < 100) year += 2000;
    if (month) return toIsoDateParts(year, month, day);
  }

  const slashMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:\s.*)?$/.exec(s);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    let year = Number(slashMatch[3]);
    if (year < 100) year += 2000;
    if (a > 12) {
      return toIsoDateParts(year, b, a);
    }
    return toIsoDateParts(year, a, b);
  }

  const ts = Date.parse(s);
  if (!Number.isNaN(ts)) {
    const d = new Date(ts);
    return toIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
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
  const exact = ds.columns.find((c) => DATE_COL_EXACT.test(c.trim()));
  if (exact) return exact;
  const fuzzy = ds.columns.find((c) => DATE_COL_FUZZY.test(c.trim()));
  if (fuzzy) return fuzzy;

  const sample = ds.rows.slice(0, 30);
  let bestCol: string | null = null;
  let bestHits = 0;
  for (const col of ds.columns) {
    if (PHONE_COLUMN_PATTERN.test(col.trim())) continue;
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
  if (digits.startsWith('008801') && digits.length === 15) {
    return '0' + digits.slice(5);
  }
  if (digits.startsWith('8801') && digits.length === 13) {
    return '0' + digits.slice(3);
  }
  if (digits.length === 10 && digits.startsWith('1')) {
    return '0' + digits;
  }
  if (digits.length === 11 && digits.startsWith('01')) {
    return digits;
  }
  if (digits.length > 11 && digits.slice(-11).startsWith('01')) {
    return digits.slice(-11);
  }
  if (digits.length === 11) {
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

const DND_EXCLUDE_SPECS: Array<{
  id: DndListId;
  sourceKey: PathKey;
  sourceLabel: string;
}> = [
  { id: 'recent_ordered_customer', sourceKey: 'recent_ordered_customer', sourceLabel: 'recent_ordered_customer.xlsx' },
  { id: 'metabase_dnd', sourceKey: 'metabase_DND', sourceLabel: 'metabase dnd list.xlsx' },
  { id: 'extra_dnd_list_lead', sourceKey: 'extra_dnd_list_lead', sourceLabel: 'extra_dnd_list_lead.xlsx' },
  { id: 'kam', sourceKey: 'kam', sourceLabel: 'KAM Tagged Customer List.xlsx' },
  { id: 'manual_exclude_xlsx', sourceKey: 'manual_exclude_xlsx', sourceLabel: 'Manual Exclude list.xlsx' },
  { id: 'manual_exclude_gsheet', sourceKey: 'manual_exclude', sourceLabel: 'Manual Exclude (Google Sheet)' },
  { id: 'partner_ordered', sourceKey: 'ordered_customer', sourceLabel: 'Partner Ordered Customer list.xlsx' },
  { id: 'out_of_area', sourceKey: 'out_of_area', sourceLabel: 'Out Of Area & S Manager Customer.xlsx' },
];

const LEAD_SOURCE_SPECS: Array<{
  id: ReadyMsisdnListId;
  sourceKey: PathKey;
  sourceLabel: string;
}> = [
  { id: 'main_cohort', sourceKey: 'main_cohort', sourceLabel: 'Main Cohort.xlsx' },
  { id: 'new_reg', sourceKey: 'new_reg', sourceLabel: 'new_reg.xlsx' },
  { id: 'internal_cold', sourceKey: 'internal_cold_raw', sourceLabel: 'Internal Cold Call Raw.xlsx' },
  { id: 'external_cold', sourceKey: 'external_cold_main_raw', sourceLabel: 'All City Cold.csv' },
  { id: 'plus_45', sourceKey: 'plus_45', sourceLabel: 'plus_45.csv' },
  { id: 'ib_call', sourceKey: 'ib_call', sourceLabel: 'ib_called_non_ordered_lead.csv' },
  { id: 'info_call', sourceKey: 'info_call', sourceLabel: 'info_calls.xlsx' },
];

export async function processCustomDndSourceClient(
  source: CustomDndSource,
  file?: File,
  onProgress?: ProgressCallback
): Promise<{ rowCount: number; error?: string }> {
  const virtualDef: PathFieldDefinition = {
    key: 'manual_exclude',
    segment: 'system_excludes',
    fileType: source.fileType === 'URL' ? 'GOOGLE SHEET - AUTO' : source.fileType,
    label: source.label,
    defaultPath: source.path,
  };

  try {
    let columns: string[] = [];
    let rows: Array<Record<string, string>> = [];

    if (source.fileType === 'URL' || /^https?:\/\//i.test(source.path.trim())) {
      onProgress?.(10, 'Fetching custom DND URL');
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 20000);
      let response: Response;
      try {
        response = await fetch(source.path.trim(), {
          method: 'GET',
          mode: 'cors',
          redirect: 'follow',
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      const csvText = await response.text();
      onProgress?.(55, 'Parsing CSV');
      const parsedRaw = parseCsvRawWithPapa(csvText, { autoSep: true });
      const normalized = await normalizeRecordsIncremental(parsedRaw.rawRows, 60, 95, onProgress, 'Extracting MSISDNs');
      columns = normalized.columns;
      rows = normalized.rows;
    } else if (file) {
      const bytes = await readFileBytesIncremental(file, 1, 35, onProgress, 'Reading file');
      const lower = file.name.toLowerCase();
      if (source.fileType === 'CSV' || lower.endsWith('.csv') || lower.endsWith('.txt')) {
        const text = new TextDecoder('utf-8').decode(bytes);
        const parsedRaw = parseCsvRawWithPapa(text, { autoSep: true });
        const normalized = await normalizeRecordsIncremental(parsedRaw.rawRows, 45, 95, onProgress, 'Extracting MSISDNs');
        columns = normalized.columns;
        rows = normalized.rows;
      } else {
        const workbook = XLSX.read(bytes, {
          type: 'array',
          dense: true,
          cellStyles: false,
          cellFormula: false,
          cellHTML: false,
        });
        const firstSheet = workbook.SheetNames[0];
        if (!firstSheet) throw new Error(`No worksheets found in ${file.name}`);
        const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
          defval: '',
          raw: false,
        });
        const normalized = await normalizeRecordsIncremental(rawRows, 65, 95, onProgress, 'Extracting MSISDNs');
        columns = normalized.columns;
        rows = normalized.rows;
      }
    } else {
      return { rowCount: 0, error: 'Select the local folder containing this file first.' };
    }

    const msisdns = extractUniqueMsisdns({
      key: virtualDef.key,
      segment: 'system_excludes',
      columns,
      rows,
    });
    cachedStaticMsisdnLists[source.id] = msisdns;
    cachedFilterCache = null;
    cachedLeadFilteredRowsCache.clear();
    onProgress?.(100, 'Done');
    return { rowCount: msisdns.length };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load custom DND source';
    return { rowCount: 0, error: msg };
  }
}

export function computeClientMsisdnLists(
  filters: CallDetailsFilterConfig,
  customDndSources: CustomDndSource[] = []
): MsisdnListsResponse {
  const cacheKey = JSON.stringify({ filters, customIds: customDndSources.map((s) => s.id) });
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

  for (const custom of customDndSources) {
    const list = cachedStaticMsisdnLists[custom.id] ?? [];
    nextLists[custom.id] = list;
    dndLists.push({
      id: custom.id,
      group: 'dnd',
      sourceLabel: custom.label || custom.path,
      rowCount: list.length,
      isLoaded: custom.id in cachedStaticMsisdnLists,
    });
  }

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
    const retDialStart = filters.retention.dial.startDate;
    const retDialEnd = filters.retention.dial.endDate;
    const retAnsStart = filters.retention.answer.startDate;
    const retAnsEnd = filters.retention.answer.endDate;
    const hasDate = cachedCallHasDateCol;

    for (let i = 0; i < cachedCallRecords.length; i++) {
      const rec = cachedCallRecords[i];
      if (hasDate && !rec.dateIso) continue;

      if (rec.status === 'Dialed') {
        if (!hasDate || (rec.dateIso! >= acqDialStart && rec.dateIso! <= acqDialEnd)) {
          acqDialSet.add(rec.msisdn);
        }
        if (!hasDate || (rec.dateIso! >= retDialStart && rec.dateIso! <= retDialEnd)) {
          retDialSet.add(rec.msisdn);
        }
      } else {
        if (!hasDate || (rec.dateIso! >= acqAnsStart && rec.dateIso! <= acqAnsEnd)) {
          acqAnsSet.add(rec.msisdn);
        }
        if (!hasDate || (rec.dateIso! >= retAnsStart && rec.dateIso! <= retAnsEnd)) {
          retAnsSet.add(rec.msisdn);
        }
      }
    }
  }

  nextLists.acquisition_dial = Array.from(acqDialSet);
  nextLists.acquisition_ans = Array.from(acqAnsSet);
  nextLists.retention_dial = Array.from(retDialSet);
  nextLists.retention_ans = Array.from(retAnsSet);

  const callSpecs: Array<{ id: DndListId; label: string }> = [
    { id: 'acquisition_dial', label: `Call Details Sheet1 (${filters.acquisition.acquisition_dial.days}d)` },
    { id: 'acquisition_ans', label: `Call Details Sheet2 (${filters.acquisition.acquisition_ans.days}d)` },
    { id: 'retention_dial', label: `Call Details Sheet1 (${filters.retention.dial.days}d)` },
    { id: 'retention_ans', label: `Call Details Sheet2 (${filters.retention.answer.days}d)` },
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

  cachedMsisdnLists = nextLists;

  const response: MsisdnListsResponse = {
    dndLists,
    readyMsisdnLists,
    callDetailsLoaded: Boolean(prevDs),
    callDetailsRows: prevDs?.rows.length ?? 0,
    computedAt: new Date().toISOString(),
  };

  cachedFilterCache = { key: cacheKey, response };
  return response;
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
