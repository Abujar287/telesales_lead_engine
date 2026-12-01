import Papa from 'papaparse';
import * as XLSX from 'xlsx';

export type WorkerRequest =
  | { kind: 'xlsx_to_csv'; buffer: ArrayBuffer }
  | { kind: 'xlsx_previous_month'; buffer: ArrayBuffer }
  | { kind: 'xlsx_single'; buffer: ArrayBuffer; forcePlus45?: boolean }
  | { kind: 'csv_all_city_cold'; buffer: ArrayBuffer }
  | { kind: 'csv_standard'; buffer?: ArrayBuffer; text?: string; forcePlus45?: boolean };

export type WorkerOutboundMessage =
  | {
      type: 'progress';
      pct: number;
      stageLabel: string;
      completedSteps?: number;
    }
  | {
      type: 'done';
      columns: string[];
      rows: Array<Record<string, string>>;
      detectedSeparator?: string;
      dialedCount?: number;
      answeredCount?: number;
    }
  | {
      type: 'error';
      message: string;
    };

const workerSelf = globalThis as unknown as {
  postMessage: (msg: WorkerOutboundMessage) => void;
  addEventListener: (
    type: 'message',
    listener: (ev: MessageEvent<WorkerRequest>) => void
  ) => void;
};

function postProgress(pct: number, stageLabel: string, completedSteps?: number): void {
  workerSelf.postMessage({
    type: 'progress',
    pct: Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10,
    stageLabel,
    completedSteps,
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

function normalizeRecordsWithProgress(
  rawRows: Array<Record<string, unknown>>,
  startPct: number,
  endPct: number,
  stageLabel: string,
  completedSteps?: number,
  extraTransform?: (cleanRow: Record<string, string>) => void,
  forcedColumns?: string[]
): { columns: string[]; rows: Array<Record<string, string>> } {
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
    postProgress(endPct, stageLabel, completedSteps);
    return { columns, rows: [] };
  }

  const rows: Array<Record<string, string>> = new Array(total);
  const tickCount = Math.min(20, Math.max(1, Math.ceil(total / 250)));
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
    postProgress(startPct + ratio * (endPct - startPct), stageLabel, completedSteps);
  }

  return { columns, rows };
}

function serializeRawRowsToCleanCsvWithProgress(
  rawRows: Array<Record<string, unknown>>,
  startPct: number,
  endPct: number,
  stageLabel: string,
  completedSteps?: number
): string {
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
    postProgress(endPct, stageLabel, completedSteps);
    return '';
  }

  const total = rawRows.length;
  const lines: string[] = new Array(total + 1);
  lines[0] = columns.map(escapeCsvCell).join(',');

  if (total === 0) {
    postProgress(endPct, stageLabel, completedSteps);
    return lines[0];
  }

  const tickCount = Math.min(14, Math.max(1, Math.ceil(total / 300)));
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
    postProgress(startPct + ratio * (endPct - startPct), stageLabel, completedSteps);
  }

  return lines.join('\n');
}

workerSelf.addEventListener('message', (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.kind === 'xlsx_to_csv') {
      postProgress(28, 'Loading workbook', 1);
      const workbook = XLSX.read(new Uint8Array(req.buffer), {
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

      postProgress(50, 'Converting XLSX to CSV', 2);
      const convertedCsvText = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheetName], {
        FS: ',',
        RS: '\n',
        blankrows: false,
      });

      postProgress(64, 'Parsing converted CSV', 2);
      const parsedFromCsv = parseCsvRawWithPapa(convertedCsvText, { autoSep: false });

      postProgress(72, 'Applying lead rules', 3);
      const normalized = normalizeRecordsWithProgress(
        parsedFromCsv.rawRows,
        72,
        98,
        'Applying lead rules',
        3
      );

      workerSelf.postMessage({
        type: 'done',
        columns: normalized.columns,
        rows: normalized.rows,
        detectedSeparator: ',',
      });
      return;
    }

    if (req.kind === 'xlsx_previous_month') {
      postProgress(32, 'Loading workbook', 1);
      const workbook = XLSX.read(new Uint8Array(req.buffer), {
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

      postProgress(55, 'Reading Sheet1 (Dialed)', 2);
      const sheet1Raw = sheet1Name
        ? (XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet1Name], {
            defval: '',
            raw: false,
          }) ?? [])
        : [];

      postProgress(68, 'Reading Sheet2 (Answered)', 2);
      const sheet2Raw = sheet2Name
        ? (XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet2Name], {
            defval: '',
            raw: false,
          }) ?? [])
        : [];

      postProgress(76, 'Normalizing rows', 3);
      const combined: Array<Record<string, unknown>> = new Array(
        sheet1Raw.length + sheet2Raw.length
      );
      for (let i = 0; i < sheet1Raw.length; i++) {
        combined[i] = { ...sheet1Raw[i], call_status: 'Dialed' };
      }
      for (let i = 0; i < sheet2Raw.length; i++) {
        combined[sheet1Raw.length + i] = { ...sheet2Raw[i], call_status: 'Answered' };
      }

      const normalized = normalizeRecordsWithProgress(
        combined,
        76,
        98,
        'Normalizing rows',
        3,
        undefined,
        ['call_status']
      );

      workerSelf.postMessage({
        type: 'done',
        columns: normalized.columns,
        rows: normalized.rows,
        dialedCount: sheet1Raw.length,
        answeredCount: sheet2Raw.length,
      });
      return;
    }

    if (req.kind === 'xlsx_single') {
      postProgress(38, 'Loading workbook');
      const workbook = XLSX.read(new Uint8Array(req.buffer), {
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

      postProgress(68, 'Reading sheet');
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[firstSheetName],
        { defval: '', raw: false }
      );

      const normalized = normalizeRecordsWithProgress(
        rawRows,
        72,
        98,
        'Normalizing rows',
        undefined,
        req.forcePlus45
          ? (row) => {
              row.CLM_Mapping = 'plus_80_sec_lead';
            }
          : undefined,
        req.forcePlus45 ? ['CLM_Mapping'] : undefined
      );

      workerSelf.postMessage({
        type: 'done',
        columns: normalized.columns,
        rows: normalized.rows,
      });
      return;
    }

    if (req.kind === 'csv_all_city_cold') {
      postProgress(28, 'Decoding latin1 CSV', 1);
      const rawText = new TextDecoder('iso-8859-1').decode(new Uint8Array(req.buffer));

      postProgress(36, 'Parsing raw CSV', 1);
      const parsedRaw = parseCsvRawWithPapa(rawText, { autoSep: true });

      const cleanCsvText = serializeRawRowsToCleanCsvWithProgress(
        parsedRaw.rawRows,
        40,
        66,
        'Converting to clean CSV',
        2
      );

      postProgress(70, 'Parsing clean CSV', 3);
      const parsedClean = parseCsvRawWithPapa(cleanCsvText, { autoSep: false });

      const normalized = normalizeRecordsWithProgress(
        parsedClean.rawRows,
        74,
        98,
        'Finalizing external_aqn_lead',
        3
      );

      workerSelf.postMessage({
        type: 'done',
        columns: normalized.columns,
        rows: normalized.rows,
        detectedSeparator: parsedRaw.detectedSeparator,
      });
      return;
    }

    if (req.kind === 'csv_standard') {
      const text =
        req.text !== undefined
          ? req.text
          : req.buffer
          ? new TextDecoder('utf-8').decode(new Uint8Array(req.buffer))
          : '';

      postProgress(45, 'Parsing CSV');
      const parsedRaw = parseCsvRawWithPapa(text, { autoSep: true });

      const normalized = normalizeRecordsWithProgress(
        parsedRaw.rawRows,
        58,
        98,
        req.forcePlus45 ? 'Mapping CLM_Mapping' : 'Normalizing rows',
        undefined,
        req.forcePlus45
          ? (row) => {
              row.CLM_Mapping = 'plus_80_sec_lead';
            }
          : undefined,
        req.forcePlus45 ? ['CLM_Mapping'] : undefined
      );

      workerSelf.postMessage({
        type: 'done',
        columns: normalized.columns,
        rows: normalized.rows,
        detectedSeparator: parsedRaw.detectedSeparator,
      });
    }
  } catch (err) {
    workerSelf.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Worker parsing error',
    });
  }
});
