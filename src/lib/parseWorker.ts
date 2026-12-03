import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  RETENTION_CLM_LIST_IDS,
  createDateParserWithCache,
  detectDateColumnFromTuples,
  detectPhoneColumnFromTuples,
  detectStrictPhoneColumnFromTuples,
  extractYearFromDateOrYear,
  getRetentionClmBucketIndex,
  inferDateOrderFromTuples,
  normalizeMsisdn11,
} from './msisdnUtils';
import {
  StreamingXlsxFallbackError,
  StreamingZipReader,
  loadSharedStringsStreaming,
  parseStylesDateMask,
  parseWorkbookMeta,
  peekWorksheetTopRows,
  streamWorksheetRows,
} from './streamingXlsx';

export interface WorkerPrecomputedCallRecord {
  msisdn: string;
  status: 'Dialed' | 'Answered';
  dateIso: string | null;
  hasDateCol?: boolean;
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
      type: 'remap_columns';
      jobId: number;
      columns: string[];
    }
  | {
      type: 'rows_batch';
      jobId: number;
      columns: string[];
      rowTuples: string[][];
      rowMsisdns?: string[];
      callRecords?: WorkerPrecomputedCallRecord[];
      zeroServedMask?: Uint8Array;
      mainCohortBucketCodes?: Uint8Array;
    }
  | {
      type: 'done';
      jobId: number;
      columns: string[];
      rowTuples?: string[][];
      streamedBatches?: boolean;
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
  plus45SourceClmIdx: number;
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
  let plus45SourceClmIdx = -1;
  let plus45SourceClmExact = false;

  for (let c = 0; c < rawHeader.length; c++) {
    const colName = normalizeCellValue(rawHeader[c]);
    if (!colName) continue;
    const lower = colName.toLowerCase();
    const norm = lower.replace(/[\s_-]+/g, '');
    if (options.forcePlus45) {
      if (lower === 'clm_mapping') {
        plus45SourceClmIdx = c;
        plus45SourceClmExact = true;
      } else if (!plus45SourceClmExact && norm === 'clmmapping' && plus45SourceClmIdx < 0) {
        plus45SourceClmIdx = c;
      }
      if (lower === 'clm_mapping' || lower === 'lead_mapping' || norm === 'clmmapping') {
        continue;
      }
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
    plus45SourceClmIdx,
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

const DETECT_WARMUP_ROWS = 2000;
const IPC_BATCH_SIZE = 15000;

interface EmitterFinalizeResult {
  columns: string[];
  detectedSeparator?: string;
  dialedCount: number;
  answeredCount: number;
  uniqueMsisdns?: string[];
  callHasDateCol?: boolean;
  mainCohortClmApplied?: boolean;
  neverAnsMsisdns?: string[];
}

/**
 * Buffers at most 2,000 normalized rows to detect MSISDN & date columns cleanly,
 * then streams filtered/precomputed batches (15,000 rows max) over IPC via `rows_batch`,
 * releasing references immediately so worker memory stays small regardless of file size.
 */
class StreamingBatchEmitter {
  private readonly req: WorkerRequest;
  private readonly forcePlus45?: boolean;
  private readonly fixedColumns?: Array<{ name: string; value: string }>;

  private columns: string[] = [];
  private headerInitialized = false;
  private keptIndices: number[] = [];
  private forcePlus45Idx = -1;
  private plus45SourceClmIdx = -1;
  private statusColIdx = -1;
  private fixedColPairs: Array<{ idx: number; value: string }> = [];

  // Optional alignment onto an existing master column layout (for multi-sheet previous_month)
  private masterColumns: string[] | null = null;
  private targetColPositions: number[] = [];
  private fixedMasterPairs: Array<{ idx: number; value: string }> = [];
  private maxSourceColCount = 2048;

  private warmupTuples: string[][] = [];
  private batchTuples: string[][] = [];
  private indicesResolved = false;

  private strictPhoneColIdx = -1;
  private precomputePhoneColIdx = -1;
  private dateColIdx = -1;
  private callStatusColIdx = -1;
  private parseDate: ((s: string) => string | null) | null = null;

  // Main cohort split indices
  private mcStatusColIdx = -1;
  private mcSbuColIdx = -1;
  private mcYearColIdx = -1;
  private mcMaxPlacedColIdx = -1;
  private mcClmColIdx = -1;

  // Never ans index
  private tpColIdx = -1;

  private readonly uniqueSet: Set<string> | null;
  private readonly neverAnsSet: Set<string> | null;
  public dialedCount = 0;
  public answeredCount = 0;
  public emittedAnyBatch = false;

  constructor(
    req: WorkerRequest,
    options: {
      forcePlus45?: boolean;
      fixedColumns?: Array<{ name: string; value: string }>;
      initialMasterColumns?: string[];
      initialUniqueSet?: Set<string> | null;
      initialNeverAnsSet?: Set<string> | null;
    } = {}
  ) {
    this.req = req;
    this.forcePlus45 = options.forcePlus45 ?? req.forcePlus45;
    this.fixedColumns = options.fixedColumns;
    if (options.initialMasterColumns && options.initialMasterColumns.length > 0) {
      this.masterColumns = [...options.initialMasterColumns];
      this.columns = [...options.initialMasterColumns];
    } else {
      this.columns = getExtraOnlyColumns({
        forcePlus45: this.forcePlus45,
        fixedColumns: this.fixedColumns,
      });
    }
    this.uniqueSet =
      options.initialUniqueSet !== undefined
        ? options.initialUniqueSet
        : req.computeUniqueMsisdns
        ? new Set<string>()
        : null;
    this.neverAnsSet =
      options.initialNeverAnsSet !== undefined
        ? options.initialNeverAnsSet
        : req.computeNeverAnsMsisdns
        ? new Set<string>()
        : null;
  }

  getColumns(): string[] {
    return this.columns;
  }

  getMaxSourceColCount(): number {
    return this.headerInitialized ? this.maxSourceColCount : 2048;
  }

  hasHeader(): boolean {
    return this.headerInitialized;
  }

  private initHeader(rawHeader: unknown[]): void {
    const mapping = buildHeaderMapping(rawHeader, {
      forcePlus45: this.forcePlus45,
      fixedColumns: this.fixedColumns,
    });

    if (this.masterColumns && this.masterColumns.length > 0) {
      const mergedCols = [...this.masterColumns];
      let added = false;
      for (const c of mapping.columns) {
        if (!mergedCols.includes(c)) {
          mergedCols.push(c);
          added = true;
        }
      }
      if (added) {
        this.masterColumns = mergedCols;
        workerSelf.postMessage({
          type: 'remap_columns',
          jobId: this.req.jobId,
          columns: mergedCols,
        });
      }
      this.columns = mergedCols;
      this.keptIndices = mapping.keptIndices;
      // Only non-fixed columns are at 0..keptIndices.length - 1 in mapping.columns
      this.targetColPositions = new Array<number>(mapping.keptIndices.length);
      for (let k = 0; k < mapping.keptIndices.length; k++) {
        this.targetColPositions[k] = this.columns.indexOf(mapping.columns[k]);
      }
      this.forcePlus45Idx =
        mapping.forcePlus45Idx >= 0 ? this.columns.indexOf('lead_mapping') : -1;
      this.statusColIdx =
        mapping.statusColIdx >= 0
          ? this.columns.indexOf(mapping.columns[mapping.statusColIdx])
          : -1;
      this.fixedMasterPairs = (this.fixedColumns ?? []).map((fc) => ({
        idx: this.columns.indexOf(fc.name),
        value: fc.value,
      }));
    } else {
      this.columns = [...mapping.columns];
      this.keptIndices = mapping.keptIndices;
      this.targetColPositions = mapping.keptIndices.map((_, k) => k);
      this.forcePlus45Idx = mapping.forcePlus45Idx;
      this.statusColIdx = mapping.statusColIdx;
      this.fixedMasterPairs = mapping.fixedColPairs;
    }

    if (this.req.computeMainCohortSplit) {
      let clmColIdx = this.columns.findIndex((c) => c.trim().toLowerCase() === 'lead_mapping');
      if (clmColIdx < 0) {
        clmColIdx = this.columns.findIndex((c) => c.trim().toLowerCase() === 'clm_mapping');
        if (clmColIdx >= 0) {
          this.columns[clmColIdx] = 'lead_mapping';
        }
      }
      if (clmColIdx < 0) {
        clmColIdx = this.columns.length;
        this.columns.push('lead_mapping');
      }
      this.mcClmColIdx = clmColIdx;
      this.mcStatusColIdx = this.columns.indexOf('Customer_Status_Details');
      if (this.mcStatusColIdx < 0) {
        this.mcStatusColIdx = this.columns.findIndex(
          (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'customerstatusdetails'
        );
      }
      this.mcSbuColIdx = this.columns.findIndex(
        (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'mainsbu'
      );
      this.mcYearColIdx = this.columns.findIndex(
        (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'lastservedyear'
      );
      this.mcMaxPlacedColIdx = this.columns.findIndex(
        (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'maxplaceddate'
      );
    }

    this.callStatusColIdx = this.columns.indexOf('call_status');
    if (this.req.computeNeverAnsMsisdns) {
      this.tpColIdx = this.columns.findIndex(
        (c) => c.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'timeperiod'
      );
    }

    this.plus45SourceClmIdx = mapping.plus45SourceClmIdx;
    const maxKept = mapping.keptIndices.length > 0 ? mapping.keptIndices[mapping.keptIndices.length - 1] : 0;
    const maxNeeded =
      this.forcePlus45 && mapping.plus45SourceClmIdx >= 0
        ? Math.max(maxKept, mapping.plus45SourceClmIdx)
        : maxKept;
    this.maxSourceColCount =
      mapping.keptIndices.length > 0 || (this.forcePlus45 && mapping.plus45SourceClmIdx >= 0)
        ? maxNeeded + 1
        : 2048;
    this.headerInitialized = true;
  }

  private pushNormalizedRow(rawRow: unknown[], alreadyStrings: boolean): void {
    if (!rawRow || rawRow.length === 0) return;

    if (!this.headerInitialized) {
      let hasHeaderVal = false;
      for (let c = 0; c < rawRow.length; c++) {
        const val = alreadyStrings
          ? (typeof rawRow[c] === 'string' ? (rawRow[c] as string).trim() : normalizeCellValue(rawRow[c]))
          : normalizeCellValue(rawRow[c]);
        if (val !== '') {
          hasHeaderVal = true;
          break;
        }
      }
      if (!hasHeaderVal) return;
      this.initHeader(rawRow);
      return;
    }

    if (this.forcePlus45) {
      if (this.plus45SourceClmIdx < 0) {
        return;
      }
      const rawClmCell = rawRow[this.plus45SourceClmIdx];
      const rawClmVal = alreadyStrings
        ? typeof rawClmCell === 'string'
          ? rawClmCell.trim()
          : normalizeCellValue(rawClmCell)
        : normalizeCellValue(rawClmCell);
      if (rawClmVal.toLowerCase() !== 'plus_80_sec_lead') {
        return;
      }
    }

    const totalCols = this.columns.length;
    const tuple = new Array<string>(totalCols).fill('');
    const keptLen = this.keptIndices.length;
    let nonEmpty = false;

    for (let k = 0; k < keptLen; k++) {
      const rawCell = rawRow[this.keptIndices[k]];
      const val = alreadyStrings
        ? typeof rawCell === 'string'
          ? rawCell.trim()
          : normalizeCellValue(rawCell)
        : normalizeCellValue(rawCell);
      if (val !== '') nonEmpty = true;
      const targetIdx = this.targetColPositions[k];
      if (targetIdx >= 0) {
        tuple[targetIdx] = val;
      }
    }
    if (!nonEmpty) return;

    if (this.forcePlus45Idx >= 0) {
      const statusVal = this.statusColIdx >= 0 ? tuple[this.statusColIdx] || '' : '';
      tuple[this.forcePlus45Idx] = computePlus80Clm(statusVal);
    }
    for (let f = 0; f < this.fixedMasterPairs.length; f++) {
      const pair = this.fixedMasterPairs[f];
      if (pair.idx >= 0) tuple[pair.idx] = pair.value;
    }

    if (!this.indicesResolved) {
      this.warmupTuples.push(tuple);
      if (this.warmupTuples.length >= DETECT_WARMUP_ROWS) {
        this.resolveAndFlushWarmup();
      }
    } else {
      this.batchTuples.push(tuple);
      if (this.batchTuples.length >= IPC_BATCH_SIZE) {
        const out = this.batchTuples;
        this.batchTuples = [];
        this.emitTuplesChunk(out);
      }
    }
  }

  pushRawRows(rows: unknown[][], alreadyStrings = false): void {
    for (let r = 0; r < rows.length; r++) {
      this.pushNormalizedRow(rows[r], alreadyStrings);
    }
  }

  private resolveAndFlushWarmup(): void {
    if (this.indicesResolved) return;
    if (!this.headerInitialized) {
      this.indicesResolved = true;
      return;
    }
    const sample = this.warmupTuples;
    this.warmupTuples = [];

    this.strictPhoneColIdx = detectStrictPhoneColumnFromTuples(this.columns, sample);
    const needPhonePrecompute =
      this.req.computeRowMsisdns ||
      this.req.computeUniqueMsisdns ||
      this.req.computeCallRecords ||
      this.req.computeNeverAnsMsisdns;
    this.precomputePhoneColIdx =
      this.strictPhoneColIdx >= 0
        ? this.strictPhoneColIdx
        : needPhonePrecompute
        ? detectPhoneColumnFromTuples(this.columns, sample)
        : -1;

    if (this.req.computeCallRecords) {
      this.dateColIdx = detectDateColumnFromTuples(this.columns, sample);
      const preferDmy =
        this.dateColIdx >= 0
          ? inferDateOrderFromTuples(this.columns, sample, this.dateColIdx)
          : false;
      this.parseDate = this.dateColIdx >= 0 ? createDateParserWithCache(preferDmy) : null;
    }

    this.indicesResolved = true;
    if (sample.length > 0) {
      this.emitTuplesChunk(sample);
    }
  }

  private emitTuplesChunk(rawTuples: string[][]): void {
    let validTuples: string[][];
    if (this.strictPhoneColIdx >= 0) {
      validTuples = [];
      for (let i = 0; i < rawTuples.length; i++) {
        const t = rawTuples[i];
        if (normalizeMsisdn11(t[this.strictPhoneColIdx] || '') !== '') {
          validTuples.push(t);
        }
      }
    } else {
      validTuples = rawTuples;
    }

    const n = validTuples.length;
    if (n === 0) return;

    if (this.callStatusColIdx >= 0) {
      for (let i = 0; i < n; i++) {
        const st = validTuples[i][this.callStatusColIdx];
        if (st === 'Dialed') this.dialedCount++;
        else if (st === 'Answered') this.answeredCount++;
      }
    }

    const rowMsisdns = this.req.computeRowMsisdns ? new Array<string>(n) : undefined;
    const callRecords = this.req.computeCallRecords ? ([] as WorkerPrecomputedCallRecord[]) : undefined;
    const zeroServedMask = this.req.computeMainCohortSplit ? new Uint8Array(n) : undefined;
    const mainCohortBucketCodes = this.req.computeMainCohortSplit ? new Uint8Array(n) : undefined;

    const pIdx = this.precomputePhoneColIdx;
    const needMsisdn =
      Boolean(rowMsisdns) ||
      Boolean(this.uniqueSet) ||
      Boolean(callRecords) ||
      (Boolean(this.neverAnsSet) && this.tpColIdx >= 0);

    for (let i = 0; i < n; i++) {
      const tuple = validTuples[i];
      let msisdn = '';
      if (needMsisdn && pIdx >= 0) {
        msisdn = normalizeMsisdn11(tuple[pIdx] || '');
      }

      if (rowMsisdns) {
        rowMsisdns[i] = msisdn;
      }
      if (this.uniqueSet && msisdn) {
        this.uniqueSet.add(msisdn);
      }
      if (callRecords && msisdn && this.callStatusColIdx >= 0) {
        const st = (tuple[this.callStatusColIdx] || '').trim();
        if (st === 'Dialed' || st === 'Answered') {
          const rowHasDate = this.dateColIdx >= 0;
          const dateIso = rowHasDate && this.parseDate ? this.parseDate(tuple[this.dateColIdx] || '') : null;
          callRecords.push({ msisdn, status: st, dateIso, hasDateCol: rowHasDate });
        }
      }
      if (zeroServedMask && mainCohortBucketCodes) {
        const statusRaw = this.mcStatusColIdx >= 0 ? tuple[this.mcStatusColIdx] : '';
        if (statusRaw && statusRaw.trim().toLowerCase() === '0 served cold') {
          zeroServedMask[i] = 1;
          const maxPlacedVal = this.mcMaxPlacedColIdx >= 0 ? tuple[this.mcMaxPlacedColIdx] || '' : '';
          const yr = extractYearFromDateOrYear(maxPlacedVal);
          if (yr !== null && yr >= 2017 && yr <= 2021) {
            mainCohortBucketCodes[i] = 101;
            tuple[this.mcClmColIdx] = 'zero_served_lead_17_to_21';
          } else if (yr !== null && yr >= 2022 && yr <= 2027) {
            mainCohortBucketCodes[i] = 102;
            tuple[this.mcClmColIdx] = 'zero_served_lead_22_to_27';
          } else {
            mainCohortBucketCodes[i] = 0;
            tuple[this.mcClmColIdx] = '';
          }
        } else {
          const sbuVal = this.mcSbuColIdx >= 0 ? tuple[this.mcSbuColIdx] || '' : '';
          const yearVal = this.mcYearColIdx >= 0 ? tuple[this.mcYearColIdx] || '' : '';
          const code = getRetentionClmBucketIndex(sbuVal, yearVal);
          mainCohortBucketCodes[i] = code;
          tuple[this.mcClmColIdx] =
            code >= 1 && code <= RETENTION_CLM_LIST_IDS.length
              ? RETENTION_CLM_LIST_IDS[code - 1]
              : '';
        }
      }
      if (this.neverAnsSet && msisdn && this.tpColIdx >= 0) {
        const tp = (tuple[this.tpColIdx] || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
        if (tp === 'neveranswer' || tp === 'neverans') {
          this.neverAnsSet.add(msisdn);
        }
      }
    }

    const transfer: Transferable[] = [];
    if (zeroServedMask) transfer.push(zeroServedMask.buffer);
    if (mainCohortBucketCodes) transfer.push(mainCohortBucketCodes.buffer);

    this.emittedAnyBatch = true;
    workerSelf.postMessage(
      {
        type: 'rows_batch',
        jobId: this.req.jobId,
        columns: this.columns,
        rowTuples: validTuples,
        rowMsisdns,
        callRecords,
        zeroServedMask,
        mainCohortBucketCodes,
      },
      transfer
    );
  }

  finish(): EmitterFinalizeResult {
    if (!this.indicesResolved) {
      this.resolveAndFlushWarmup();
    }
    if (this.batchTuples.length > 0) {
      const remaining = this.batchTuples;
      this.batchTuples = [];
      this.emitTuplesChunk(remaining);
    }
    return {
      columns: this.columns,
      dialedCount: this.dialedCount,
      answeredCount: this.answeredCount,
      uniqueMsisdns: this.uniqueSet ? Array.from(this.uniqueSet) : undefined,
      callHasDateCol: this.req.computeCallRecords ? this.dateColIdx >= 0 : undefined,
      mainCohortClmApplied: this.req.computeMainCohortSplit ? true : undefined,
      neverAnsMsisdns: this.neverAnsSet ? Array.from(this.neverAnsSet) : undefined,
    };
  }
}

function streamDenseSheetThroughEmitter(
  jobId: number,
  sheet: XLSX.WorkSheet | undefined,
  emitter: StreamingBatchEmitter,
  startPct: number,
  endPct: number,
  stageLabel: string,
  completedSteps?: number
): void {
  if (!sheet) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return;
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
    const total = matrix.length;
    const chunk = 4000;
    for (let i = 0; i < total; i += chunk) {
      const end = Math.min(total, i + chunk);
      const slice = matrix.slice(i, end);
      for (let j = i; j < end; j++) {
        matrix[j] = undefined as unknown as unknown[];
      }
      emitter.pushRawRows(slice, false);
      postProgress(
        jobId,
        startPct + (end / Math.max(1, total)) * (endPct - startPct),
        stageLabel,
        completedSteps
      );
    }
    return;
  }

  const totalRows = denseData.length;
  const chunkSize = 4000;
  for (let offset = 0; offset < totalRows; offset += chunkSize) {
    const endOffset = Math.min(totalRows, offset + chunkSize);
    const stringChunk: string[][] = [];
    for (let r = offset; r < endOffset; r++) {
      const rawRow = denseData[r];
      denseData[r] = undefined;
      if (!rawRow || rawRow.length === 0) continue;
      const rowStrs = new Array<string>(rawRow.length);
      let any = false;
      for (let c = 0; c < rawRow.length; c++) {
        const s = extractSheetCellString(rawRow[c]);
        rowStrs[c] = s;
        if (s !== '') any = true;
      }
      if (any) stringChunk.push(rowStrs);
    }
    if (stringChunk.length > 0) {
      emitter.pushRawRows(stringChunk, true);
    }
    postProgress(
      jobId,
      startPct + (endOffset / Math.max(1, totalRows)) * (endPct - startPct),
      stageLabel,
      completedSteps
    );
  }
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

async function streamParseCsvToEmitter(
  jobId: number,
  source: { file?: File; text?: string },
  emitter: StreamingBatchEmitter,
  options: {
    autoSep: boolean;
    encoding: 'UTF-8' | 'ISO-8859-1';
    startPct: number;
    endPct: number;
    stageLabel: string;
    completedSteps?: number;
  }
): Promise<string> {
  let detectedSeparator = ',';
  let totalBytes = 0;

  if (source.file) {
    totalBytes = source.file.size;
    if (totalBytes === 0) {
      postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
      return ',';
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
      return ',';
    }
    totalBytes = stripped.length;
    if (options.autoSep) {
      detectedSeparator = detectDelimiterFromSample(stripped.slice(0, 65536));
    }
    source = { text: stripped };
  } else {
    return ',';
  }

  return new Promise((resolve, reject) => {
    let lastProgressAt = 0;

    const reportProgress = (cursorPos: number) => {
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
            emitter.pushRawRows(results.data, true);
            reportProgress(results.meta?.cursor ?? 0);
          }
        },
        complete: () => {
          postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
          resolve(detectedSeparator);
        },
        error: (err: Error) => {
          reject(err);
        },
      };
      Papa.parse<string[], File>(source.file, localConfig);
    } else if (source.text !== undefined) {
      let rowCounter = 0;
      const stepRows: string[][] = [];
      const textConfig: Papa.ParseConfig<string[]> = {
        header: false,
        skipEmptyLines: 'greedy',
        delimiter: detectedSeparator,
        step: (results) => {
          if (Array.isArray(results.data)) {
            rowCounter++;
            stepRows.push(results.data);
            if (stepRows.length >= 2000) {
              const out = stepRows.splice(0, stepRows.length);
              emitter.pushRawRows(out, true);
              reportProgress(results.meta?.cursor ?? 0);
            } else if (rowCounter % 500 === 0) {
              reportProgress(results.meta?.cursor ?? 0);
            }
          }
        },
        complete: () => {
          if (stepRows.length > 0) {
            emitter.pushRawRows(stepRows, true);
            stepRows.length = 0;
          }
          postProgress(jobId, options.endPct, options.stageLabel, options.completedSteps);
          resolve(detectedSeparator);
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

async function readWorkbookForRequestFallback(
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

async function tryStreamXlsxJob(req: WorkerRequest): Promise<EmitterFinalizeResult> {
  const { jobId } = req;
  const blob: Blob = req.file
    ? req.file
    : req.buffer
    ? new Blob([req.buffer])
    : new Blob([]);

  postProgress(jobId, 8, 'Opening workbook', req.kind === 'xlsx_to_csv' || req.kind === 'xlsx_previous_month' ? 1 : undefined);
  const zip = await StreamingZipReader.open(blob);
  const meta = await parseWorkbookMeta(zip);
  const xfIsDate = await parseStylesDateMask(zip);

  postProgress(
    jobId,
    18,
    'Loading shared strings',
    req.kind === 'xlsx_to_csv' || req.kind === 'xlsx_previous_month' ? 1 : undefined
  );
  let sharedStrings = await loadSharedStringsStreaming(zip, (ratio) => {
    postProgress(
      jobId,
      18 + ratio * 22,
      'Loading shared strings',
      req.kind === 'xlsx_to_csv' || req.kind === 'xlsx_previous_month' ? 1 : undefined
    );
  });

  if (req.kind === 'xlsx_previous_month') {
    const matchSheet1 = (name: string) => {
      const trimmed = name.trim().toLowerCase();
      const collapsed = trimmed.replace(/[\s_-]+/g, '');
      return collapsed === 'sheet1' || collapsed === 'dial' || collapsed === 'dialed';
    };
    const matchSheet2 = (name: string) => {
      const trimmed = name.trim().toLowerCase();
      const collapsed = trimmed.replace(/[\s_-]+/g, '');
      return (
        collapsed === 'sheet2' ||
        collapsed === 'answer' ||
        collapsed === 'answered' ||
        collapsed === 'ans'
      );
    };
    const sheet1 =
      meta.sheets.find((s) => s.name === 'Sheet1') ??
      meta.sheets.find((s) => s.name.trim().toLowerCase() === 'sheet1') ??
      meta.sheets.find((s) => matchSheet1(s.name)) ??
      meta.sheets.find((s) => s.name.toLowerCase().includes('dial'));
    const sheet2 =
      meta.sheets.find((s) => s.name === 'Sheet2') ??
      meta.sheets.find((s) => s.name.trim().toLowerCase() === 'sheet2') ??
      meta.sheets.find((s) => matchSheet2(s.name)) ??
      meta.sheets.find((s) => /\b(ans|answer|answered)\b/i.test(s.name));

    if (!sheet1 && !sheet2) {
      throw new Error(
        `Expected "Sheet1" and "Sheet2", found: ${meta.sheets.map((s) => s.name).join(', ')}`
      );
    }

    let finalCols: string[] = [];
    let totalDialed = 0;
    let totalAnswered = 0;
    let hasDateCol = false;

    if (sheet1) {
      postProgress(jobId, 44, 'Streaming Sheet1 (Dialed)', 2);
      const em1 = new StreamingBatchEmitter(req, {
        fixedColumns: [{ name: 'call_status', value: 'Dialed' }],
      });
      await streamWorksheetRows(
        zip,
        sheet1.path,
        sharedStrings,
        xfIsDate,
        meta.date1904,
        (rows, ratio) => {
          em1.pushRawRows(rows, true);
          postProgress(jobId, 44 + ratio * 26, 'Streaming Sheet1 (Dialed)', 2);
        },
        () => em1.getMaxSourceColCount()
      );
      const res1 = em1.finish();
      finalCols = res1.columns;
      totalDialed += res1.dialedCount;
      totalAnswered += res1.answeredCount;
      hasDateCol = hasDateCol || Boolean(res1.callHasDateCol);
    }

    if (sheet2) {
      postProgress(jobId, 72, 'Streaming Sheet2 (Answered)', 3);
      const em2 = new StreamingBatchEmitter(req, {
        fixedColumns: [{ name: 'call_status', value: 'Answered' }],
        initialMasterColumns: finalCols,
      });
      await streamWorksheetRows(
        zip,
        sheet2.path,
        sharedStrings,
        xfIsDate,
        meta.date1904,
        (rows, ratio) => {
          em2.pushRawRows(rows, true);
          postProgress(jobId, 72 + ratio * 24, 'Streaming Sheet2 (Answered)', 3);
        },
        () => em2.getMaxSourceColCount()
      );
      const res2 = em2.finish();
      if (res2.columns.length > 0) {
        finalCols = res2.columns;
      }
      totalDialed += res2.dialedCount;
      totalAnswered += res2.answeredCount;
      hasDateCol = hasDateCol || Boolean(res2.callHasDateCol);
    }

    sharedStrings = [];
    postProgress(jobId, 98, 'Finalizing MSISDNs & Call Dates', 3);
    return {
      columns: finalCols,
      dialedCount: totalDialed,
      answeredCount: totalAnswered,
      callHasDateCol: hasDateCol,
    };
  }

  // Single-sheet (xlsx_to_csv or xlsx_single)
  let targetSheet =
    meta.sheets.find((s) => s.path.toLowerCase().includes('worksheets/') && Boolean(zip.getEntry(s.path))) ??
    meta.sheets[0];
  if (req.computeNeverAnsMsisdns && meta.sheets.length > 1) {
    const sheetHasTimePeriod = async (sheetPath: string): Promise<boolean> => {
      const topRows = await peekWorksheetTopRows(
        zip,
        sheetPath,
        sharedStrings,
        xfIsDate,
        meta.date1904,
        12
      );
      for (const row of topRows) {
        for (const cell of row) {
          if (cell.trim().toLowerCase().replace(/[\s_-]+/g, '') === 'timeperiod') {
            return true;
          }
        }
      }
      return false;
    };

    if (!(await sheetHasTimePeriod(targetSheet.path))) {
      for (let i = 0; i < meta.sheets.length; i++) {
        if (meta.sheets[i].path === targetSheet.path) continue;
        if (await sheetHasTimePeriod(meta.sheets[i].path)) {
          targetSheet = meta.sheets[i];
          break;
        }
      }
    }
  }

  const stepStage = req.kind === 'xlsx_to_csv' ? 2 : undefined;
  const label = req.kind === 'xlsx_to_csv' ? 'Streaming & applying rules' : 'Streaming rows';
  postProgress(jobId, 44, label, stepStage);

  const emitter = new StreamingBatchEmitter(req, { forcePlus45: req.forcePlus45 });
  await streamWorksheetRows(
    zip,
    targetSheet.path,
    sharedStrings,
    xfIsDate,
    meta.date1904,
    (rows, ratio) => {
      emitter.pushRawRows(rows, true);
      postProgress(
        jobId,
        44 + ratio * 52,
        label,
        req.kind === 'xlsx_to_csv' && ratio > 0.7 ? 3 : stepStage
      );
    },
    () => emitter.getMaxSourceColCount()
  );
  sharedStrings = [];

  postProgress(
    jobId,
    98,
    'Finalizing MSISDNs',
    req.kind === 'xlsx_to_csv' ? 3 : undefined
  );
  const res = emitter.finish();
  return {
    ...res,
    detectedSeparator: ',',
  };
}

workerSelf.addEventListener('message', async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const { jobId } = req;

  try {
    if (
      req.kind === 'xlsx_to_csv' ||
      req.kind === 'xlsx_previous_month' ||
      req.kind === 'xlsx_single'
    ) {
      try {
        const streamed = await tryStreamXlsxJob(req);
        workerSelf.postMessage({
          type: 'done',
          jobId,
          columns: streamed.columns,
          rowTuples: [],
          streamedBatches: true,
          detectedSeparator: streamed.detectedSeparator,
          dialedCount: streamed.dialedCount,
          answeredCount: streamed.answeredCount,
          uniqueMsisdns: streamed.uniqueMsisdns,
          callHasDateCol: streamed.callHasDateCol,
          mainCohortClmApplied: streamed.mainCohortClmApplied,
          neverAnsMsisdns: streamed.neverAnsMsisdns,
        });
        return;
      } catch (streamErr) {
        if (!(streamErr instanceof StreamingXlsxFallbackError)) {
          throw streamErr;
        }
      }

      // SheetJS fallback for legacy .xls / .xlsb / unsupported ZIP variations (still emits incremental batches!)
      if (req.kind === 'xlsx_to_csv') {
        postProgress(jobId, 12, 'Reading workbook', 1);
        const workbook = await readWorkbookForRequestFallback(req, 0);
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) throw new Error('No worksheets found in workbook');

        const emitter = new StreamingBatchEmitter(req);
        postProgress(jobId, 52, 'Extracting rows', 2);
        streamDenseSheetThroughEmitter(
          jobId,
          workbook.Sheets[firstSheetName],
          emitter,
          54,
          96,
          'Applying lead rules',
          3
        );
        delete workbook.Sheets[firstSheetName];
        const res = emitter.finish();
        workerSelf.postMessage({
          type: 'done',
          jobId,
          columns: res.columns,
          rowTuples: [],
          streamedBatches: true,
          detectedSeparator: ',',
          dialedCount: res.dialedCount,
          answeredCount: res.answeredCount,
          uniqueMsisdns: res.uniqueMsisdns,
          callHasDateCol: res.callHasDateCol,
          mainCohortClmApplied: res.mainCohortClmApplied,
          neverAnsMsisdns: res.neverAnsMsisdns,
        });
        return;
      }

      if (req.kind === 'xlsx_previous_month') {
        postProgress(jobId, 12, 'Reading workbook', 1);
        const workbook = await readWorkbookForRequestFallback(req);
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
            `Expected "Sheet1" and "Sheet2", found: ${workbook.SheetNames.join(', ')}`
          );
        }

        let finalCols: string[] = [];
        let totalDialed = 0;
        let totalAnswered = 0;
        let hasDateCol = false;

        if (sheet1Name) {
          const em1 = new StreamingBatchEmitter(req, {
            fixedColumns: [{ name: 'call_status', value: 'Dialed' }],
          });
          streamDenseSheetThroughEmitter(
            jobId,
            workbook.Sheets[sheet1Name],
            em1,
            50,
            72,
            'Normalizing Dialed rows',
            2
          );
          delete workbook.Sheets[sheet1Name];
          const res1 = em1.finish();
          finalCols = res1.columns;
          totalDialed += res1.dialedCount;
          totalAnswered += res1.answeredCount;
          hasDateCol = hasDateCol || Boolean(res1.callHasDateCol);
        }

        if (sheet2Name) {
          const em2 = new StreamingBatchEmitter(req, {
            fixedColumns: [{ name: 'call_status', value: 'Answered' }],
            initialMasterColumns: finalCols,
          });
          streamDenseSheetThroughEmitter(
            jobId,
            workbook.Sheets[sheet2Name],
            em2,
            74,
            96,
            'Normalizing Answered rows',
            3
          );
          delete workbook.Sheets[sheet2Name];
          const res2 = em2.finish();
          if (res2.columns.length > 0) finalCols = res2.columns;
          totalDialed += res2.dialedCount;
          totalAnswered += res2.answeredCount;
          hasDateCol = hasDateCol || Boolean(res2.callHasDateCol);
        }

        workerSelf.postMessage({
          type: 'done',
          jobId,
          columns: finalCols,
          rowTuples: [],
          streamedBatches: true,
          dialedCount: totalDialed,
          answeredCount: totalAnswered,
          callHasDateCol: hasDateCol,
        });
        return;
      }

      // xlsx_single fallback
      postProgress(jobId, 16, 'Reading workbook');
      const workbook = await readWorkbookForRequestFallback(
        req,
        req.computeNeverAnsMsisdns ? undefined : 0
      );
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) throw new Error('No worksheets found in workbook');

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
          if (matchedSheet) selectedSheetName = matchedSheet;
        }
      }

      const emitter = new StreamingBatchEmitter(req, { forcePlus45: req.forcePlus45 });
      streamDenseSheetThroughEmitter(
        jobId,
        workbook.Sheets[selectedSheetName],
        emitter,
        52,
        96,
        'Normalizing rows'
      );
      for (const sName of workbook.SheetNames) {
        delete workbook.Sheets[sName];
      }
      const res = emitter.finish();
      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: res.columns,
        rowTuples: [],
        streamedBatches: true,
        uniqueMsisdns: res.uniqueMsisdns,
        mainCohortClmApplied: res.mainCohortClmApplied,
        neverAnsMsisdns: res.neverAnsMsisdns,
      });
      return;
    }

    if (req.kind === 'csv_all_city_cold' || req.kind === 'csv_standard') {
      const isAllCity = req.kind === 'csv_all_city_cold';
      postProgress(jobId, 10, 'Streaming CSV', isAllCity ? 1 : undefined);
      const emitter = new StreamingBatchEmitter(req, { forcePlus45: req.forcePlus45 });
      const detectedSeparator = await streamParseCsvToEmitter(
        jobId,
        { file: req.file, text: req.text },
        emitter,
        {
          autoSep: true,
          encoding: isAllCity ? 'ISO-8859-1' : 'UTF-8',
          startPct: 16,
          endPct: 95,
          stageLabel: isAllCity
            ? 'Streaming external_aqn_lead'
            : req.forcePlus45
            ? 'Mapping lead_mapping'
            : 'Streaming CSV rows',
          completedSteps: isAllCity ? 2 : undefined,
        }
      );

      postProgress(jobId, 98, 'Finalizing MSISDNs (13–19)', isAllCity ? 3 : undefined);
      const res = emitter.finish();
      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: res.columns,
        rowTuples: [],
        streamedBatches: true,
        detectedSeparator,
        dialedCount: res.dialedCount,
        answeredCount: res.answeredCount,
        uniqueMsisdns: res.uniqueMsisdns,
        callHasDateCol: res.callHasDateCol,
        mainCohortClmApplied: res.mainCohortClmApplied,
        neverAnsMsisdns: res.neverAnsMsisdns,
      });
    }
  } catch (err) {
    workerSelf.postMessage({
      type: 'error',
      jobId,
      message: err instanceof Error ? err.message : 'Worker parsing error',
    });
  }
});
