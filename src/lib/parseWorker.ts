import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  createDateParserWithCache,
  detectDateColumnFromRows,
  detectPhoneColumnFromRows,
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
      rows: Array<Record<string, string>>;
      detectedSeparator?: string;
      dialedCount?: number;
      answeredCount?: number;
      rowMsisdns?: string[];
      uniqueMsisdns?: string[];
      callRecords?: WorkerPrecomputedCallRecord[];
      callHasDateCol?: boolean;
      zeroServedMask?: Uint8Array;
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

function detectDelimiter(sampleText: string): string {
  const nlIdx = sampleText.indexOf('\n');
  const firstLine = nlIdx >= 0 ? sampleText.slice(0, nlIdx) : sampleText;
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

function parseCsvMatrixWithPapa(
  rawText: string,
  options: { autoSep: boolean }
): { matrix: string[][]; detectedSeparator: string } {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  if (!text.trim()) {
    return { matrix: [], detectedSeparator: ',' };
  }

  const detected = options.autoSep ? detectDelimiter(text) : ',';
  let parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: 'greedy',
    delimiter: detected,
  });

  if (
    (!parsed.data ||
      parsed.data.length === 0 ||
      (parsed.data[0]?.length ?? 0) <= 1) &&
    detected !== ','
  ) {
    const retry = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: 'greedy',
      delimitersToGuess: [',', ';', '\t', '|'],
    });
    if ((retry.data?.[0]?.length ?? 0) >= (parsed.data?.[0]?.length ?? 0)) {
      parsed = retry;
    }
  }

  return {
    matrix: Array.isArray(parsed.data) ? parsed.data : [],
    detectedSeparator: parsed.meta?.delimiter || detected,
  };
}

function matrixToDatasetWithProgress(
  jobId: number,
  matrix: unknown[][],
  startPct: number,
  endPct: number,
  stageLabel: string,
  completedSteps?: number,
  options: { forcePlus45?: boolean; fixedColumns?: Array<{ name: string; value: string }> } = {}
): { columns: string[]; rows: Array<Record<string, string>> } {
  if (!matrix || matrix.length === 0) {
    const extraCols = [
      ...(options.forcePlus45 ? ['CLM_Mapping'] : []),
      ...(options.fixedColumns?.map((f) => f.name) ?? []),
    ];
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns: extraCols, rows: [] };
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
    const extraCols = [
      ...(options.forcePlus45 ? ['CLM_Mapping'] : []),
      ...(options.fixedColumns?.map((f) => f.name) ?? []),
    ];
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns: extraCols, rows: [] };
  }

  const rawHeader = matrix[headerIdx];
  const keptIndices: number[] = [];
  const columns: string[] = [];
  const seenCounts = new Map<string, number>();

  for (let c = 0; c < rawHeader.length; c++) {
    const colName = normalizeCellValue(rawHeader[c]);
    if (!colName) continue;
    if (options.forcePlus45 && colName.toLowerCase() === 'clm_mapping') {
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

  if (options.forcePlus45) {
    columns.push('CLM_Mapping');
  }
  if (options.fixedColumns) {
    for (const fc of options.fixedColumns) {
      columns.push(fc.name);
    }
  }

  const dataStart = headerIdx + 1;
  const totalData = Math.max(0, matrix.length - dataStart);
  if (totalData === 0) {
    postProgress(jobId, endPct, stageLabel, completedSteps);
    return { columns, rows: [] };
  }

  const rows: Array<Record<string, string>> = [];
  const keptLen = keptIndices.length;
  const tickCount = Math.min(10, Math.max(1, Math.ceil(totalData / 5000)));
  const batchSize = Math.max(1, Math.ceil(totalData / tickCount));

  for (let offset = 0; offset < totalData; offset += batchSize) {
    const endOffset = Math.min(totalData, offset + batchSize);
    for (let idx = offset; idx < endOffset; idx++) {
      const rawRow = matrix[dataStart + idx];
      if (!rawRow) continue;

      const obj: Record<string, string> = {};
      let nonEmpty = false;
      for (let k = 0; k < keptLen; k++) {
        const val = normalizeCellValue(rawRow[keptIndices[k]]);
        if (val !== '') nonEmpty = true;
        obj[columns[k]] = val;
      }
      if (!nonEmpty) continue;

      if (options.forcePlus45) {
        obj.CLM_Mapping = 'plus_80_sec_lead';
      }
      if (options.fixedColumns) {
        for (const fc of options.fixedColumns) {
          obj[fc.name] = fc.value;
        }
      }
      rows.push(obj);
    }

    const ratio = endOffset / totalData;
    postProgress(
      jobId,
      startPct + ratio * (endPct - startPct),
      stageLabel,
      completedSteps
    );
  }

  return { columns, rows };
}

function buildPrecomputedOutputs(
  req: WorkerRequest,
  columns: string[],
  rows: Array<Record<string, string>>
): {
  rowMsisdns?: string[];
  uniqueMsisdns?: string[];
  callRecords?: WorkerPrecomputedCallRecord[];
  callHasDateCol?: boolean;
  zeroServedMask?: Uint8Array;
} {
  const out: {
    rowMsisdns?: string[];
    uniqueMsisdns?: string[];
    callRecords?: WorkerPrecomputedCallRecord[];
    callHasDateCol?: boolean;
    zeroServedMask?: Uint8Array;
  } = {};

  const needPhone =
    req.computeRowMsisdns || req.computeUniqueMsisdns || req.computeCallRecords;
  const phoneCol = needPhone ? detectPhoneColumnFromRows(columns, rows) : null;

  if (req.computeCallRecords) {
    const dateCol = detectDateColumnFromRows(columns, rows);
    out.callHasDateCol = Boolean(dateCol);
    const records: WorkerPrecomputedCallRecord[] = [];
    if (phoneCol) {
      const parseDate = dateCol ? createDateParserWithCache() : null;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const msisdn = normalizeMsisdn11(row[phoneCol] || '');
        if (!msisdn) continue;
        const status = (row.call_status || '').trim();
        if (status !== 'Dialed' && status !== 'Answered') continue;
        const dateIso = parseDate && dateCol ? parseDate(row[dateCol] || '') : null;
        records.push({ msisdn, status, dateIso });
      }
    }
    out.callRecords = records;
  } else if (req.computeRowMsisdns || req.computeUniqueMsisdns) {
    const rowMsisdns = req.computeRowMsisdns ? new Array<string>(rows.length) : undefined;
    const seen = req.computeUniqueMsisdns ? new Set<string>() : undefined;

    if (phoneCol) {
      for (let i = 0; i < rows.length; i++) {
        const msisdn = normalizeMsisdn11(rows[i][phoneCol] || '');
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
    const statusCol =
      columns.find((c) => c === 'Customer_Status_Details') ??
      columns.find((c) => c.trim().toLowerCase() === 'customer_status_details');
    const mask = new Uint8Array(rows.length);
    if (statusCol) {
      for (let i = 0; i < rows.length; i++) {
        const raw = rows[i][statusCol];
        if (raw && raw.trim().toLowerCase() === '0 served cold') {
          mask[i] = 1;
        }
      }
    }
    out.zeroServedMask = mask;
  }

  return out;
}

async function resolveInputBuffer(req: WorkerRequest): Promise<ArrayBuffer> {
  if (req.file) {
    return req.file.arrayBuffer();
  }
  if (req.buffer) {
    return req.buffer;
  }
  return new ArrayBuffer(0);
}

workerSelf.addEventListener('message', async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const { jobId } = req;

  try {
    if (req.kind === 'xlsx_to_csv') {
      postProgress(jobId, 12, 'Reading workbook', 1);
      const buffer = await resolveInputBuffer(req);

      postProgress(jobId, 28, 'Decoding XLSX', 1);
      const workbook = XLSX.read(new Uint8Array(buffer), {
        type: 'array',
        dense: true,
        cellStyles: false,
        cellFormula: false,
        cellHTML: false,
      });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('No worksheets found in workbook');
      }

      postProgress(jobId, 52, 'Extracting rows', 2);
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(
        workbook.Sheets[firstSheetName],
        {
          header: 1,
          defval: '',
          raw: false,
          blankrows: false,
        }
      );

      postProgress(jobId, 68, 'Applying lead rules', 3);
      const normalized = matrixToDatasetWithProgress(
        jobId,
        matrix,
        68,
        92,
        'Applying lead rules',
        3
      );

      postProgress(jobId, 95, 'Indexing MSISDNs', 3);
      const precomputed = buildPrecomputedOutputs(req, normalized.columns, normalized.rows);
      const transfer: Transferable[] = precomputed.zeroServedMask
        ? [precomputed.zeroServedMask.buffer]
        : [];

      workerSelf.postMessage(
        {
          type: 'done',
          jobId,
          columns: normalized.columns,
          rows: normalized.rows,
          detectedSeparator: ',',
          ...precomputed,
        },
        transfer
      );
      return;
    }

    if (req.kind === 'xlsx_previous_month') {
      postProgress(jobId, 12, 'Reading workbook', 1);
      const buffer = await resolveInputBuffer(req);

      postProgress(jobId, 28, 'Decoding XLSX', 1);
      const workbook = XLSX.read(new Uint8Array(buffer), {
        type: 'array',
        dense: true,
        cellStyles: false,
        cellFormula: false,
        cellHTML: false,
      });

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
      const sheet1Matrix = sheet1Name
        ? XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet1Name], {
            header: 1,
            defval: '',
            raw: false,
            blankrows: false,
          })
        : [];

      postProgress(jobId, 64, 'Reading Sheet2 (Answered)', 2);
      const sheet2Matrix = sheet2Name
        ? XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet2Name], {
            header: 1,
            defval: '',
            raw: false,
            blankrows: false,
          })
        : [];

      const ds1 = matrixToDatasetWithProgress(
        jobId,
        sheet1Matrix,
        66,
        78,
        'Normalizing Dialed rows',
        3,
        { fixedColumns: [{ name: 'call_status', value: 'Dialed' }] }
      );
      const ds2 = matrixToDatasetWithProgress(
        jobId,
        sheet2Matrix,
        78,
        90,
        'Normalizing Answered rows',
        3,
        { fixedColumns: [{ name: 'call_status', value: 'Answered' }] }
      );

      const colSet = new Set<string>(ds1.columns);
      for (const c of ds2.columns) colSet.add(c);
      colSet.add('call_status');
      const columns = Array.from(colSet);
      const rows = ds1.rows.concat(ds2.rows);

      postProgress(jobId, 94, 'Indexing Call Dates', 3);
      const precomputed = buildPrecomputedOutputs(req, columns, rows);

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns,
        rows,
        dialedCount: ds1.rows.length,
        answeredCount: ds2.rows.length,
        ...precomputed,
      });
      return;
    }

    if (req.kind === 'xlsx_single') {
      postProgress(jobId, 16, 'Reading workbook');
      const buffer = await resolveInputBuffer(req);

      postProgress(jobId, 38, 'Decoding XLSX');
      const workbook = XLSX.read(new Uint8Array(buffer), {
        type: 'array',
        dense: true,
        cellStyles: false,
        cellFormula: false,
        cellHTML: false,
      });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('No worksheets found in workbook');
      }

      postProgress(jobId, 66, 'Extracting rows');
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(
        workbook.Sheets[firstSheetName],
        {
          header: 1,
          defval: '',
          raw: false,
          blankrows: false,
        }
      );

      const normalized = matrixToDatasetWithProgress(
        jobId,
        matrix,
        70,
        92,
        'Normalizing rows',
        undefined,
        { forcePlus45: req.forcePlus45 }
      );

      postProgress(jobId, 95, 'Indexing MSISDNs');
      const precomputed = buildPrecomputedOutputs(req, normalized.columns, normalized.rows);

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: normalized.columns,
        rows: normalized.rows,
        ...precomputed,
      });
      return;
    }

    if (req.kind === 'csv_all_city_cold') {
      postProgress(jobId, 15, 'Reading CSV', 1);
      const buffer = await resolveInputBuffer(req);

      postProgress(jobId, 32, 'Decoding latin1 CSV', 1);
      const rawText = new TextDecoder('iso-8859-1').decode(new Uint8Array(buffer));

      postProgress(jobId, 48, 'Parsing CSV', 2);
      const parsedRaw = parseCsvMatrixWithPapa(rawText, { autoSep: true });

      const normalized = matrixToDatasetWithProgress(
        jobId,
        parsedRaw.matrix,
        56,
        92,
        'Finalizing external_aqn_lead',
        3
      );

      postProgress(jobId, 95, 'Indexing MSISDNs', 3);
      const precomputed = buildPrecomputedOutputs(req, normalized.columns, normalized.rows);

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: normalized.columns,
        rows: normalized.rows,
        detectedSeparator: parsedRaw.detectedSeparator,
        ...precomputed,
      });
      return;
    }

    if (req.kind === 'csv_standard') {
      let text = req.text;
      if (text === undefined) {
        postProgress(jobId, 15, 'Reading CSV');
        const buffer = await resolveInputBuffer(req);
        text = new TextDecoder('utf-8').decode(new Uint8Array(buffer));
      }

      postProgress(jobId, 45, 'Parsing CSV');
      const parsedRaw = parseCsvMatrixWithPapa(text, { autoSep: true });

      const normalized = matrixToDatasetWithProgress(
        jobId,
        parsedRaw.matrix,
        58,
        92,
        req.forcePlus45 ? 'Mapping CLM_Mapping' : 'Normalizing rows',
        undefined,
        { forcePlus45: req.forcePlus45 }
      );

      postProgress(jobId, 95, 'Indexing MSISDNs');
      const precomputed = buildPrecomputedOutputs(req, normalized.columns, normalized.rows);

      workerSelf.postMessage({
        type: 'done',
        jobId,
        columns: normalized.columns,
        rows: normalized.rows,
        detectedSeparator: parsedRaw.detectedSeparator,
        ...precomputed,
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
