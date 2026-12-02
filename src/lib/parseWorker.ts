import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  RETENTION_CLM_LIST_IDS,
  createDateParserWithCache,
  detectDateColumnFromTuples,
  detectPhoneColumnFromTuples,
  extractYearFromDateOrYear,
  filterRowTuplesByValidMsisdn,
  getRetentionClmBucketIndex,
  normalizeMsisdn11,
} from './msisdnUtils';

export interface WorkerPrecomputedCallRecord {
  msisdn: string;
  status: 'Dialed' | 'Answered';
  dateIso: string | null;
}

export type WorkerJobKind =
  | 'xlsx_to_csv'
  | 'xlsx_previous_month'
  | 'xlsx_single'
  | 'csv_all_city_cold'
  | 'csv_standard';

export interface WorkerRequest {
  jobId: number;
  kind: WorkerJobKind;
  file?: File;
  buffer?: ArrayBuffer;
  text?: string;
  forcePlus45?: boolean;
  computeRowMsisdns?: boolean;
  computeUniqueMsisdns?: boolean;
  computeCallRecords?: boolean;
  computeMainCohortSplit?: boolean;
  computeNeverAnsMsisdns?: boolean;
}

export type WorkerOutboundMessage =
  | {
      type: 'progress';
      jobId: number;
      pct: number;
      stageLabel: string;
      completedSteps?: number;
    }
  | {
      type: 'done';
      jobId: number;
      columns: string[];
      rowTuples: string[][];
      detectedSeparator?: string;
      dialedCount?: number;
      answeredCount?: number;
      rowMsisdns?: string[];
      uniqueMsisdns?: string[];
      callRecords?: WorkerPrecomputedCallRecord[];
      callHasDateCol?: boolean;
      zeroServedMask?: Uint8Array;
      mainCohortBucketCodes?: Uint8Array;
      mainCohortClmApplied?: boolean;
      neverAnsMsisdns?: string[];
    }
  | {
      type: 'error';
      jobId: number;
      message: string;
    };

const workerSelf = globalThis as unknown as {
  postMessage: (msg: WorkerOutboundMessage, transfer?: Transferable[]) => void;
  addEventListener: (
    type: 'message',
    listener: (ev: MessageEvent<WorkerRequest>) => void
  ) => void;
};

function postProgress(
  jobId: number,
  pct: number,
  stageLabel: string,
  completedSteps?: number
): void {
  workerSelf.postMessage({
    type: 'progress',
    jobId,
    pct: Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10,
    stageLabel,
    completedSteps,
  });
}

function formatLocalDate(d: Date): string {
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
  if (val instanceof Date) return formatLocalDate(val);
  return String(val).trim();
}

function extractSheetCellString(cell: XLSX.CellObject | undefined): string {
  if (!cell) return '';
  const t = cell.t;
  if (t === 'z' || t === 'e') return '';
  if (t === 's') {
    const v = cell.v;
    return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  }
  if (t === 'd') {
    const v = cell.v;
    if (v instanceof Date) return formatLocalDate(v);
    return typeof v === 'string' ? v.trim() : cell.w ? cell.w.trim() : '';
  }
  if (t === 'b') {
    return cell.v ? 'true' : 'false';
  }
  if (t === 'n') {
    const v = cell.v;
    if (typeof v === 'number') {
      return Number.isNaN(v) ? '' : String(v);
    }
    return v == null ? '' : String(v).trim();
  }
  if (cell.w) return cell.w.trim();
  return normalizeCellValue(cell.v);
}

interface HeaderMapping {
  columns: string[];
  keptIndices: number[];
  totalCols: number;
  forcePlus45Idx: number;
  statusColIdx: number;
  fixedColPairs: Array<{ idx: number; value: string }>;
}

function computePlus80Clm(rawStatus: string): string {
  const s = (rawStatus || '').trim().toLowerCase();
  if (s.includes('new reg')) {
    return 'plus_80_sec_new_reg_lead';
  }
  if (s.replace(/\s+/g, '').includes('80+saqncreated=0')) {
    return '80+ S AQN Created=0';
  }
  if (s.includes('dhk daraz') || s.includes('daraz')) {
    return '80+ S AQN DHK Daraz';
  }
  if (s.includes('dhk pathao') || s.includes('pathao')) {
    return '80+ S AQN DHK Pathao';
  }
  if (s.includes('h&c female') || s.includes('female')) {
    return '80+ S AQN DHK H&C Female';
  }
  if (s.includes('h&c') || s.includes('h & c')) {
    return '80+ S AQN DHK H&C';
  }
  if (s.includes('gp star') || s.includes('gpstar')) {
    return '80+ S AQN DHK gp star';
  }
  if (s.includes('ctg') || s.includes('chittagong')) {
    return '80+ S AQN CTG';
  }
  if (s.includes('dhk') || s.includes('dhaka')) {
    return '80+ S AQN DHK';
  }
  return '80+ S AQN DHK';
}

function buildHeaderMapping(
  rawHeader: unknown[],
  options: { forcePlus45?: boolean; fixedColumns?: Array<{ name: string; value: string }> }
): HeaderMapping {
  const keptIndices: number[] = [];
  const columns: string[] = [];
  const seenCounts = new Map<string, number>();

  for (let c = 0; c < rawHeader.length; c++) {
    const colName = normalizeCellValue(rawHeader[c]);
    if (!colName) continue;
    if (
      options.forcePlus45 &&
      (colName.toLowerCase() === 'clm_mapping' || colName.toLowerCase() === 'lead_mapping')
    ) {
      continue;
    }
    if (options.fixedColumns?.some((f) => f.name === colName)) {
      continue;
    }
    const prev = seenCounts.get(colName) ?? 0;
    seenCounts.set(colName, prev + 1);
    const uniqueName = prev === 0 ? colName : `${colName}_${prev}`;
    keptIndices.push(c);
    columns.push(uniqueName);
  }

  let forcePlus45Idx = -1;
  let statusColIdx = -1;
  if (options.forcePlus45) {
    forcePlus45Idx = columns.length;
    columns.push('lead_mapping');
    statusColIdx = columns.findIndex((c) => {
      const n = c.trim().toLowerCase().replace(/[\s_-]+/g, '');
      return n === 'customerstatusdetails' || n === 'customerstatus';
    });
  }

  const fixedColPairs: Array<{ idx: number; value: string }> = [];
  if (options.fixedColumns) {
    for (const fc of options.fixedColumns) {
      fixedColPairs.push({ idx: columns.length, value: fc.value });
      columns.push(fc.name);
    }
  }

  return {
    columns,
    keptIndices,
    totalCols: columns.length,
    forcePlus45Idx,
    statusColIdx,
    fixedColPairs,
  };
}

function getExtraOnlyColumns(options: {
  forcePlus45?: boolean;
  fixedColumns?: Array<{ name: string; value: string }>;
}): string[] {
  return [
    ...(options.forcePlus45 ? ['lead_mapping'] : []),
    ...(options.fixedColumns?.map((f) => f.name) ?? []),
  ];
}

function matrixToTuplesWithProgress(
  jobId: number,
  matrix: unknown[][],
  startPct: number,
  endPct: number,
  stageLabel: string,
  completedSteps?: number,
  options: { forcePlus45?: boolean; fixedColumns?: Array<{ name: string; value: string }> } = {}
): { columns: string[]; rowTuples: string[][] } {
  if (!matrix || matrix.length === 0) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns: getExtraOnlyColumns(options), rowTuples: [] };
  }

  let headerIdx = 0;
  while (headerIdx < matrix.length) {
    const row = matrix[headerIdx];
    let hasValue = false;
    if (row) {
      for (let c = 0; c < row.length; c++) {
        if (normalizeCellValue(row[c]) !== '') {
          hasValue = true;
          break;
        }
      }
    }
    if (hasValue) break;
    headerIdx++;
  }

  if (headerIdx >= matrix.length) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns: getExtraOnlyColumns(options), rowTuples: [] };
  }

  const mapping = buildHeaderMapping(matrix[headerIdx], options);
  const { columns, keptIndices, totalCols, forcePlus45Idx, statusColIdx, fixedColPairs } = mapping;
  const dataStart = headerIdx + 1;
  const totalData = Math.max(0, matrix.length - dataStart);
  if (totalData === 0) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns, rowTuples: [] };
  }

  const rowTuples: string[][] = [];
  const keptLen = keptIndices.length;
  const tickCount = Math.min(12, Math.max(1, Math.ceil(totalData / 5000)));
  const batchSize = Math.max(1, Math.ceil(totalData / tickCount));

  for (let offset = 0; offset < totalData; offset += batchSize) {
    const endOffset = Math.min(totalData, offset + batchSize);
    for (let idx = offset; idx < endOffset; idx++) {
      const rawRow = matrix[dataStart + idx];
      if (!rawRow) continue;

      const tuple = new Array<string>(totalCols);
      let nonEmpty = false;
      for (let k = 0; k < keptLen; k++) {
        const val = normalizeCellValue(rawRow[keptIndices[k]]);
        if (val !== '') nonEmpty = true;
        tuple[k] = val;
      }
      if (!nonEmpty) continue;

      if (forcePlus45Idx >= 0) {
        const statusVal = statusColIdx >= 0 ? tuple[statusColIdx] || '' : '';
        tuple[forcePlus45Idx] = computePlus80Clm(statusVal);
      }
      for (let f = 0; f < fixedColPairs.length; f++) {
        tuple[fixedColPairs[f].idx] = fixedColPairs[f].value;
      }
      rowTuples.push(tuple);
      matrix[dataStart + idx] = undefined as unknown as unknown[];
    }

    const ratio = endOffset / totalData;
    postProgress(
      jobId,
      startPct + ratio * (endPct - startPct),
      stageLabel,
      completedSteps
    );
  }

  return { columns, rowTuples };
}

function denseSheetToTuplesWithProgress(
  jobId: number,
  sheet: XLSX.WorkSheet | undefined,
  startPct: number,
  endPct: number,
  stageLabel: string,
  completedSteps?: number,
  options: { forcePlus45?: boolean; fixedColumns?: Array<{ name: string; value: string }> } = {}
): { columns: string[]; rowTuples: string[][] } {
  if (!sheet) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns: getExtraOnlyColumns(options), rowTuples: [] };
  }

  const denseData = sheet['!data'] as
    | Array<Array<XLSX.CellObject | undefined> | undefined>
    | undefined;

  if (!denseData) {
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
      blankrows: false,
    });
    return matrixToTuplesWithProgress(
      jobId,
      matrix,
      startPct,
      endPct,
      stageLabel,
      completedSteps,
      options
    );
  }

  const totalRows = denseData.length;
  let headerIdx = 0;
  let headerStrings: string[] = [];

  while (headerIdx < totalRows) {
    const rawRow = denseData[headerIdx];
    if (rawRow && rawRow.length > 0) {
      let hasValue = false;
      const rowStrs = new Array<string>(rawRow.length);
      for (let c = 0; c < rawRow.length; c++) {
        const s = extractSheetCellString(rawRow[c]);
        rowStrs[c] = s;
        if (s !== '') hasValue = true;
      }
      if (hasValue) {
        headerStrings = rowStrs;
        denseData[headerIdx] = undefined;
        break;
      }
    }
    denseData[headerIdx] = undefined;
    headerIdx++;
  }

  if (headerIdx >= totalRows) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns: getExtraOnlyColumns(options), rowTuples: [] };
  }

  const mapping = buildHeaderMapping(headerStrings, options);
  const { columns, keptIndices, totalCols, forcePlus45Idx, statusColIdx, fixedColPairs } = mapping;
  const dataStart = headerIdx + 1;
  const totalData = Math.max(0, totalRows - dataStart);

  if (totalData === 0) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns, rowTuples: [] };
  }

  const rowTuples: string[][] = [];
  const keptLen = keptIndices.length;
  const tickCount = Math.min(14, Math.max(1, Math.ceil(totalData / 5000)));
  const batchSize = Math.max(1, Math.ceil(totalData / tickCount));

  for (let offset = 0; offset < totalData; offset += batchSize) {
    const endOffset = Math.min(totalData, offset + batchSize);
    for (let idx = offset; idx < endOffset; idx++) {
      const r = dataStart + idx;
      const rawRow = denseData[r];
      denseData[r] = undefined;
      if (!rawRow || rawRow.length === 0) continue;

      const tuple = new Array<string>(totalCols);
      let nonEmpty = false;
      for (let k = 0; k < keptLen; k++) {
        const val = extractSheetCellString(rawRow[keptIndices[k]]);
        if (val !== '') nonEmpty = true;
        tuple[k] = val;
      }
      if (!nonEmpty) continue;

      if (forcePlus45Idx >= 0) {
        const statusVal = statusColIdx >= 0 ? tuple[statusColIdx] || '' : '';
        tuple[forcePlus45Idx] = computePlus80Clm(statusVal);
      }
      for (let f = 0; f < fixedColPairs.length; f++) {
        tuple[fixedColPairs[f].idx] = fixedColPairs[f].value;
      }
      rowTuples.push(tuple);
    }

    const ratio = endOffset / totalData;
    postProgress(
      jobId,
      startPct + ratio * (endPct - startPct),
      stageLabel,
      completedSteps
    );
  }

  return { columns, rowTuples };
}

function detectDelimiterFromSample(sampleText: string): string {
  const clean = sampleText.charCodeAt(0) === 0xfeff ? sampleText.slice(1) : sampleText;
  const nlIdx = clean.indexOf('\n');
  const firstLine = nlIdx >= 0 ? clean.slice(0, nlIdx) : clean;
  const candidates = [',', ';', '\t', '|'];
  let bestDelim = ',';
  let bestCount = -1;
  for (let i = 0; i < candidates.length; i++) {
    const delim = candidates[i];
    let count = 0;
    let pos = firstLine.indexOf(delim);
    while (pos !== -1) {
      count++;
      pos = firstLine.indexOf(delim, pos + 1);
    }
    if (count > bestCount) {
      bestCount = count;
      bestDelim = delim;
    }
  }
  if (bestCount > 0) return bestDelim;

  const sampleParsed = Papa.parse<string[]>(clean, {
    header: false,
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', ';', '\t', '|'],
  });
  return sampleParsed.meta?.delimiter || ',';
}

async function streamParseCsv(
  jobId: number,
  source: { file?: File; text?: string },
  options: {
    autoSep: boolean;
    encoding: 'UTF-8' | 'ISO-8859-1';
    startPct: number;
    endPct: number;
    stageLabel: string;
    completedSteps?: number;
    forcePlus45?: boolean;
  }
): Promise<{ columns: string[]; rowTuples: string[][]; detectedSeparator: string }> {
  let detectedSeparator = ',';
  let totalBytes = 0;

  if (source.file) {
    totalBytes = source.file.size;
    if (totalBytes === 0) {
      postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
      return {
        columns: getExtraOnlyColumns({ forcePlus45: options.forcePlus45 }),
        rowTuples: [],
        detectedSeparator: ',',
      };
    }

    if (options.autoSep) {
      const headSlice = source.file.slice(0, Math.min(65536, totalBytes));
      const headBuf = await headSlice.arrayBuffer();
      const decoderName = options.encoding === 'ISO-8859-1' ? 'iso-8859-1' : 'utf-8';
      const headText = new TextDecoder(decoderName).decode(new Uint8Array(headBuf));
      detectedSeparator = detectDelimiterFromSample(headText);
    }
  } else if (source.text !== undefined) {
    const stripped =
      source.text.charCodeAt(0) === 0xfeff ? source.text.slice(1) : source.text;
    if (!stripped.trim()) {
      postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
      return {
        columns: getExtraOnlyColumns({ forcePlus45: options.forcePlus45 }),
        rowTuples: [],
        detectedSeparator: ',',
      };
    }
    totalBytes = stripped.length;
    if (options.autoSep) {
      detectedSeparator = detectDelimiterFromSample(stripped.slice(0, 65536));
    }
    source = { text: stripped };
  } else {
    return {
      columns: getExtraOnlyColumns({ forcePlus45: options.forcePlus45 }),
      rowTuples: [],
      detectedSeparator: ',',
    };
  }

  return new Promise((resolve, reject) => {
    let mapping: HeaderMapping | null = null;
    const rowTuples: string[][] = [];
    let lastProgressAt = 0;

    const processChunkRows = (rowsMatrix: string[][], cursorPos: number) => {
      for (let r = 0; r < rowsMatrix.length; r++) {
        const rawRow = rowsMatrix[r];
        if (!rawRow || rawRow.length === 0) continue;

        if (!mapping) {
          let hasHeaderVal = false;
          for (let c = 0; c < rawRow.length; c++) {
            if (normalizeCellValue(rawRow[c]) !== '') {
              hasHeaderVal = true;
              break;
            }
          }
          if (!hasHeaderVal) continue;
          mapping = buildHeaderMapping(rawRow, { forcePlus45: options.forcePlus45 });
          continue;
        }

        const { keptIndices, totalCols, forcePlus45Idx, statusColIdx } = mapping;
        const keptLen = keptIndices.length;
        const tuple = new Array<string>(totalCols);
        let nonEmpty = false;
        for (let k = 0; k < keptLen; k++) {
          const rawCell = rawRow[keptIndices[k]];
          const val = typeof rawCell === 'string' ? rawCell.trim() : normalizeCellValue(rawCell);
          if (val !== '') nonEmpty = true;
          tuple[k] = val;
        }
        if (!nonEmpty) continue;
        if (forcePlus45Idx >= 0) {
          const statusVal = statusColIdx >= 0 ? tuple[statusColIdx] || '' : '';
          tuple[forcePlus45Idx] = computePlus80Clm(statusVal);
        }
        rowTuples.push(tuple);
      }

      const now = performance.now();
      if (now - lastProgressAt >= 45 && totalBytes > 0) {
        lastProgressAt = now;
        const ratio = Math.min(1, Math.max(0, cursorPos / totalBytes));
        postProgress(
          jobId,
          options.startPct + ratio * (options.endPct - options.startPct),
          options.stageLabel,
          options.completedSteps
        );
      }
    };

    if (source.file) {
      const localConfig: Papa.ParseLocalConfig<string[], File> = {
        header: false,
        skipEmptyLines: 'greedy',
        delimiter: detectedSeparator,
        encoding: options.encoding,
        chunkSize: 2 * 1024 * 1024,
        beforeFirstChunk: (chunk: string) =>
          chunk.charCodeAt(0) === 0xfeff ? chunk.slice(1) : chunk,
        chunk: (results) => {
          if (Array.isArray(results.data) && results.data.length > 0) {
            processChunkRows(results.data, results.meta?.cursor ?? 0);
          }
        },
        complete: () => {
          postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
          resolve({
            columns:
              mapping?.columns ?? getExtraOnlyColumns({ forcePlus45: options.forcePlus45 }),
            rowTuples,
            detectedSeparator,
          });
        },
        error: (err: Error) => {
          reject(err);
        },
      };
      Papa.parse<string[], File>(source.file, localConfig);
    } else if (source.text !== undefined) {
      let rowCounter = 0;
      const textConfig: Papa.ParseConfig<string[]> = {
        header: false,
        skipEmptyLines: 'greedy',
        delimiter: detectedSeparator,
        step: (results) => {
          if (Array.isArray(results.data)) {
            rowCounter++;
            processChunkRows(
              [results.data],
              rowCounter % 500 === 0 ? results.meta?.cursor ?? 0 : 0
            );
          }
        },
        complete: () => {
          postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
          resolve({
            columns:
              mapping?.columns ?? getExtraOnlyColumns({ forcePlus45: options.forcePlus45 }),
            rowTuples,
            detectedSeparator,
          });
        },
      };
      try {
        Papa.parse<string[]>(source.text, textConfig);
      } catch (err) {
        reject(err);
      }
    }
  });
}

function buildPrecomputedOutputsFromTuples(
  req: WorkerRequest,
  columns: string[],
  rowTuples: string[][]
): {
  rowMsisdns?: string[];
  uniqueMsisdns?: string[];
  callRecords?: WorkerPrecomputedCallRecord[];
  callHasDateCol?: boolean;
  zeroServedMask?: Uint8Array;
  mainCohortBucketCodes?: Uint8Array;
  mainCohortClmApplied?: boolean;
  neverAnsMsisdns?: string[];
} {
  const out: {
    rowMsisdns?: string[];
    uniqueMsisdns?: string[];
    callRecords?: WorkerPrecomputedCallRecord[];
    callHasDateCol?: boolean;
    zeroServedMask?: Uint8Array;
    mainCohortBucketCodes?: Uint8Array;
    mainCohortClmApplied?: boolean;
    neverAnsMsisdns?: string[];
  } = {};

  const needPhone =
    req.computeRowMsisdns ||
    req.computeUniqueMsisdns ||
    req.computeCallRecords ||
    req.computeNeverAnsMsisdns;
  const phoneColIdx = needPhone ? detectPhoneColumnFromTuples(columns, rowTuples) : -1;

  if (req.computeCallRecords) {
    const dateColIdx = detectDateColumnFromTuples(columns, rowTuples);
    const statusColIdx = columns.indexOf('call_status');
    out.callHasDateCol = dateColIdx >= 0;
    const records: WorkerPrecomputedCallRecord[] = [];
    if (phoneColIdx >= 0 && statusColIdx >= 0) {
      const parseDate = dateColIdx >= 0 ? createDateParserWithCache() : null;
      for (let i = 0; i < rowTuples.length; i++) {
        const tuple = rowTuples[i];
        const msisdn = normalizeMsisdn11(tuple[phoneColIdx] || '');
        if (!msisdn) continue;
        const status = (tuple[statusColIdx] || '').trim();
        if (status !== 'Dialed' && status !== 'Answered') continue;
        const dateIso = parseDate ? parseDate(tuple[dateColIdx] || '') : null;
        records.push({ msisdn, status, dateIso });
      }
    }
    out.callRecords = records;
  } else if (req.computeRowMsisdns || req.computeUniqueMsisdns) {
    const rowMsisdns = req.computeRowMsisdns ? new Array<string>(rowTuples.length) : undefined;
    const seen = req.computeUniqueMsisdns ? new Set<string>() : undefined;

    if (phoneColIdx >= 0) {
      for (let i = 0; i < rowTuples.length; i++) {
        const msisdn = normalizeMsisdn11(rowTuples[i][phoneColIdx] || '');
        if (rowMsisdns) rowMsisdns[i] = msisdn;
        if (seen && msisdn) seen.add(msisdn);
      }
    } else if (rowMsisdns) {
      rowMsisdns.fill('');
    }

    if (rowMsisdns) out.rowMsisdns = rowMsisdns;
    if (seen) out.uniqueMsisdns = Array.from(seen);
  }

  if (req.computeMainCohortSplit) {
    let statusColIdx = columns.indexOf('Customer_Status_Details');
    if (statusColIdx < 0) {
      statusColIdx = columns.findIndex(
        (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'customerstatusdetails'
      );
    }
    const sbuColIdx = columns.findIndex(
      (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'mainsbu'
    );
    const yearColIdx = columns.findIndex(
      (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'lastservedyear'
    );
    const maxPlacedColIdx = columns.findIndex(
      (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'maxplaceddate'
    );
    let clmColIdx = columns.findIndex((c) => c.trim().toLowerCase() === 'lead_mapping');
    if (clmColIdx < 0) {
      clmColIdx = columns.findIndex((c) => c.trim().toLowerCase() === 'clm_mapping');
      if (clmColIdx >= 0) {
        columns[clmColIdx] = 'lead_mapping';
      }
    }
    if (clmColIdx < 0) {
      clmColIdx = columns.length;
      columns.push('lead_mapping');
    }

    const mask = new Uint8Array(rowTuples.length);
    const bucketCodes = new Uint8Array(rowTuples.length);
    for (let i = 0; i < rowTuples.length; i++) {
      const tuple = rowTuples[i];
      const statusRaw = statusColIdx >= 0 ? tuple[statusColIdx] : '';
      if (statusRaw && statusRaw.trim().toLowerCase() === '0 served cold') {
        mask[i] = 1;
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
    out.zeroServedMask = mask;
    out.mainCohortBucketCodes = bucketCodes;
    out.mainCohortClmApplied = true;
  }

  if (req.computeNeverAnsMsisdns) {
    const tpColIdx = columns.findIndex((c) => {
      const norm = c.trim().toLowerCase().replace(/[\s_-]+/g, '');
      return norm === 'timeperiod';
    });
    const seenNeverAns = new Set<string>();
    if (phoneColIdx >= 0 && tpColIdx >= 0) {
      for (let i = 0; i < rowTuples.length; i++) {
        const tuple = rowTuples[i];
        const tp = (tuple[tpColIdx] || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
        if (tp === 'neveranswer' || tp === 'neverans') {
          const msisdn = normalizeMsisdn11(tuple[phoneColIdx] || '');
          if (msisdn) seenNeverAns.add(msisdn);
        }
      }
    }
    out.neverAnsMsisdns = Array.from(seenNeverAns);
  }

  return out;
}

async function readWorkbookForRequest(
  req: WorkerRequest,
  sheets?: number | string | Array<number | string>
): Promise<XLSX.WorkBook> {
  const buffer = req.file
    ? await req.file.arrayBuffer()
    : req.buffer
    ? req.buffer
    : new ArrayBuffer(0);

  return XLSX.read(new Uint8Array(buffer), {
    type: 'array',
    dense: true,
    cellDates: true,
    cellText: false,
    cellNF: false,
    cellStyles: false,
    cellFormula: false,
    cellHTML: false,
    ...(sheets !== undefined ? { sheets } : {}),
  });
}

workerSelf.addEventListener('message', async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const { jobId } = req;

  try {
    if (req.kind === 'xlsx_to_csv') {
      postProgress(jobId, 12, 'Reading workbook', 1);
      const workbook = await readWorkbookForRequest(req, 0);
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('No worksheets found in workbook');
      }

      postProgress(jobId, 52, 'Extracting rows', 2);
      const normalized = denseSheetToTuplesWithProgress(
        jobId,
        workbook.Sheets[firstSheetName],
        54,
        92,
        'Applying lead rules',
        3
      );
      delete workbook.Sheets[firstSheetName];

      postProgress(jobId, 95, 'Validating MSISDNs (13–19)', 3);
      const validFiltered = filterRowTuplesByValidMsisdn(
        normalized.columns,
        normalized.rowTuples
      );
      const validTuples = validFiltered.rowTuples;

      const precomputed = buildPrecomputedOutputsFromTuples(
        req,
        normalized.columns,
        validTuples
      );
      const transfer: Transferable[] = [];
      if (precomputed.zeroServedMask) transfer.push(precomputed.zeroServedMask.buffer);
      if (precomputed.mainCohortBucketCodes) transfer.push(precomputed.mainCohortBucketCodes.buffer);

      workerSelf.postMessage(
        {
          type: 'done',
          jobId,
          columns: normalized.columns,
          rowTuples: validTuples,
          detectedSeparator: ',',
          ...precomputed,
        },
        transfer
      );
      return;
    }

    if (req.kind === 'xlsx_previous_month') {
      postProgress(jobId, 12, 'Reading workbook', 1);
      const workbook = await readWorkbookForRequest(req, ['Sheet1', 'Sheet2']);

      const sheet1Name =
        workbook.SheetNames.find((n) => n === 'Sheet1') ??
        workbook.SheetNames.find((n) => n.toLowerCase() === 'sheet1');
      const sheet2Name =
        workbook.SheetNames.find((n) => n === 'Sheet2') ??
        workbook.SheetNames.find((n) => n.toLowerCase() === 'sheet2');

      if (!sheet1Name && !sheet2Name) {
        throw new Error(
          `Expected "Sheet1" and "Sheet2", found: ${workbook.SheetNames.join(', ')}`
        );
      }

      postProgress(jobId, 50, 'Reading Sheet1 (Dialed)', 2);
      const ds1 = denseSheetToTuplesWithProgress(
        jobId,
        sheet1Name ? workbook.Sheets[sheet1Name] : undefined,
        52,
        72,
        'Normalizing Dialed rows',
        3,
        { fixedColumns: [{ name: 'call_status', value: 'Dialed' }] }
      );
      if (sheet1Name) delete workbook.Sheets[sheet1Name];

      postProgress(jobId, 74, 'Reading Sheet2 (Answered)', 2);
      const ds2 = denseSheetToTuplesWithProgress(
        jobId,
        sheet2Name ? workbook.Sheets[sheet2Name] : undefined,
        74,
        92,
        'Normalizing Answered rows',
        3,
        { fixedColumns: [{ name: 'call_status', value: 'Answered' }] }
      );
      if (sheet2Name) delete workbook.Sheets[sheet2Name];

      // Align ds2 tuples onto unified columns when Sheet1 and Sheet2 share/differ columns
      const colSet = new Set<string>(ds1.columns);
      for (const c of ds2.columns) colSet.add(c);
      colSet.add('call_status');
      const columns = Array.from(colSet);

      const totalCols = columns.length;
      const ds1ColMap = ds1.columns.map((c) => columns.indexOf(c));
      const ds2ColMap = ds2.columns.map((c) => columns.indexOf(c));
      const ds1SameOrder =
        ds1.columns.length === totalCols && ds1ColMap.every((idx, pos) => idx === pos);
      const ds2SameOrder =
        ds2.columns.length === totalCols && ds2ColMap.every((idx, pos) => idx === pos);

      const rowTuples: string[][] = new Array(ds1.rowTuples.length + ds2.rowTuples.length);
      let outIdx = 0;

      if (ds1SameOrder) {
        for (let i = 0; i < ds1.rowTuples.length; i++) {
          rowTuples[outIdx++] = ds1.rowTuples[i];
        }
      } else {
        for (let i = 0; i < ds1.rowTuples.length; i++) {
          const src = ds1.rowTuples[i];
          const aligned = new Array<string>(totalCols).fill('');
          for (let c = 0; c < ds1ColMap.length; c++) {
            aligned[ds1ColMap[c]] = src[c] ?? '';
          }
          rowTuples[outIdx++] = aligned;
        }
      }

      if (ds2SameOrder) {
        for (let i = 0; i < ds2.rowTuples.length; i++) {
          rowTuples[outIdx++] = ds2.rowTuples[i];
        }
      } else {
        for (let i = 0; i < ds2.rowTuples.length; i++) {
          const src = ds2.rowTuples[i];
          const aligned = new Array<string>(totalCols).fill('');
          for (let c = 0; c < ds2ColMap.length; c++) {
            aligned[ds2ColMap[c]] = src[c] ?? '';
          }
          rowTuples[outIdx++] = aligned;
        }
      }

      postProgress(jobId, 95, 'Validating MSISDNs (13–19) & Call Dates', 3);
      const validFiltered = filterRowTuplesByValidMsisdn(columns, rowTuples);
      const validTuples = validFiltered.rowTuples;
      const statusColIdx = columns.indexOf('call_status');
      let validDialed = 0;
      let validAnswered = 0;
      if (statusColIdx >= 0) {
        for (let i = 0; i < validTuples.length; i++) {
          const st = validTuples[i][statusColIdx];
          if (st === 'Dialed') validDialed++;
          else if (st === 'Answered') validAnswered++;
        }
      }
      const precomputed = buildPrecomputedOutputsFromTuples(req, columns, validTuples);

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns,
        rowTuples: validTuples,
        dialedCount: validDialed,
        answeredCount: validAnswered,
        ...precomputed,
      });
      return;
    }

    if (req.kind === 'xlsx_single') {
      postProgress(jobId, 16, 'Reading workbook');
      const workbook = await readWorkbookForRequest(
        req,
        req.computeNeverAnsMsisdns ? undefined : 0
      );
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('No worksheets found in workbook');
      }

      let selectedSheetName = firstSheetName;
      if (req.computeNeverAnsMsisdns && workbook.SheetNames.length > 1) {
        const hasTimePeriodCol = (sheetName: string): boolean => {
          const sheet = workbook.Sheets[sheetName];
          if (!sheet) return false;
          const dense = sheet['!data'] as
            | Array<Array<XLSX.CellObject | undefined> | undefined>
            | undefined;
          if (!dense) return false;
          const scanLimit = Math.min(dense.length, 10);
          for (let r = 0; r < scanLimit; r++) {
            const row = dense[r];
            if (!row) continue;
            for (let c = 0; c < row.length; c++) {
              const norm = extractSheetCellString(row[c])
                .toLowerCase()
                .replace(/[\s_-]+/g, '');
              if (norm === 'timeperiod') return true;
            }
          }
          return false;
        };

        if (!hasTimePeriodCol(firstSheetName)) {
          const matchedSheet = workbook.SheetNames.find((name) => hasTimePeriodCol(name));
          if (matchedSheet) {
            selectedSheetName = matchedSheet;
          }
        }
      }

      postProgress(jobId, 52, 'Extracting rows');
      const normalized = denseSheetToTuplesWithProgress(
        jobId,
        workbook.Sheets[selectedSheetName],
        56,
        92,
        'Normalizing rows',
        undefined,
        { forcePlus45: req.forcePlus45 }
      );
      for (const sName of workbook.SheetNames) {
        delete workbook.Sheets[sName];
      }

      postProgress(jobId, 95, 'Validating MSISDNs (13–19)');
      const validFiltered = filterRowTuplesByValidMsisdn(
        normalized.columns,
        normalized.rowTuples
      );
      const validTuples = validFiltered.rowTuples;
      const precomputed = buildPrecomputedOutputsFromTuples(
        req,
        normalized.columns,
        validTuples
      );

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: normalized.columns,
        rowTuples: validTuples,
        ...precomputed,
      });
      return;
    }

    if (req.kind === 'csv_all_city_cold') {
      postProgress(jobId, 10, 'Streaming CSV', 1);
      const parsed = await streamParseCsv(
        jobId,
        { file: req.file, text: req.text },
        {
          autoSep: true,
          encoding: 'ISO-8859-1',
          startPct: 16,
          endPct: 92,
          stageLabel: 'Streaming external_aqn_lead',
          completedSteps: 2,
        }
      );

      postProgress(jobId, 95, 'Validating MSISDNs (13–19)', 3);
      const validFiltered = filterRowTuplesByValidMsisdn(parsed.columns, parsed.rowTuples);
      const validTuples = validFiltered.rowTuples;
      const precomputed = buildPrecomputedOutputsFromTuples(
        req,
        parsed.columns,
        validTuples
      );

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: parsed.columns,
        rowTuples: validTuples,
        detectedSeparator: parsed.detectedSeparator,
        ...precomputed,
      });
      return;
    }

    if (req.kind === 'csv_standard') {
      postProgress(jobId, 10, 'Streaming CSV');
      const parsed = await streamParseCsv(
        jobId,
        { file: req.file, text: req.text },
        {
          autoSep: true,
          encoding: 'UTF-8',
          startPct: 16,
          endPct: 92,
          stageLabel: req.forcePlus45 ? 'Mapping lead_mapping' : 'Streaming CSV rows',
          forcePlus45: req.forcePlus45,
        }
      );

      postProgress(jobId, 95, 'Validating MSISDNs (13–19)');
      const validFiltered = filterRowTuplesByValidMsisdn(parsed.columns, parsed.rowTuples);
      const validTuples = validFiltered.rowTuples;
      const precomputed = buildPrecomputedOutputsFromTuples(
        req,
        parsed.columns,
        validTuples
      );

      const transfer: Transferable[] = [];
      if (precomputed.zeroServedMask) transfer.push(precomputed.zeroServedMask.buffer);
      if (precomputed.mainCohortBucketCodes) transfer.push(precomputed.mainCohortBucketCodes.buffer);

      workerSelf.postMessage(
        {
          type: 'done',
          jobId,
          columns: parsed.columns,
          rowTuples: validTuples,
          detectedSeparator: parsed.detectedSeparator,
          ...precomputed,
        },
        transfer
      );
    }
  } catch (err) {
    workerSelf.postMessage({
      type: 'error',
      jobId,
      message: err instanceof Error ? err.message : 'Worker parsing error',
    });
  }
});
