import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  CallDetailsFilterConfig,
  DndListId,
  FileLoadResult,
  MsisdnListId,
  MsisdnListSummary,
  MsisdnListsResponse,
  MsisdnPreviewResponse,
  PathFieldDefinition,
  PathKey,
  ReadyMsisdnListId,
  SegmentId,
} from '../types';

export interface CachedSourceDataset {
  key: PathKey;
  segment: SegmentId;
  columns: string[];
  rows: Array<Record<string, string>>;
}

let cachedDatasets: Partial<Record<PathKey, CachedSourceDataset>> = {};
let cachedMsisdnLists: Partial<Record<MsisdnListId, string[]>> = {};

export function resetClientDatasets(): void {
  cachedDatasets = {};
  cachedMsisdnLists = {};
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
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
      if (key) {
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

function parseCsvTextWithPapa(
  rawText: string,
  options: { autoSep: boolean }
): { columns: string[]; rows: Array<Record<string, string>>; detectedSeparator: string } {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) {
    return { columns: [], rows: [], detectedSeparator: ',' };
  }

  const detected = options.autoSep ? detectDelimiter(text) : ',';
  let parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    delimiter: detected,
    transformHeader: (header) => header.trim(),
  });

  // Fallback auto-guess if explicit delimiter produced single-column or empty parse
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

  const rawRows = Array.isArray(parsed.data) ? parsed.data : [];
  const { columns, rows } = normalizeRecords(rawRows);
  return {
    columns,
    rows,
    detectedSeparator: parsed.meta?.delimiter || detected,
  };
}

function parseExcelArrayBuffer(
  def: PathFieldDefinition,
  targetPath: string,
  buffer: ArrayBuffer,
  fileName: string,
  startTime: number
): { result: FileLoadResult; dataset: CachedSourceDataset } {
  const workbook = XLSX.read(new Uint8Array(buffer), {
    type: 'array',
    dense: true,
    cellStyles: false,
    cellFormula: false,
    cellHTML: false,
  });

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
        sourceMode: 'browser_upload',
        uploadedFileName: fileName,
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
    throw new Error(`No worksheets found in ${fileName}`);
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
      sourceMode: 'browser_upload',
      uploadedFileName: fileName,
    },
    dataset: {
      key: def.key,
      segment: def.segment,
      columns: normalized.columns,
      rows: normalized.rows,
    },
  };
}

export async function processLocalFileClient(
  def: PathFieldDefinition,
  targetPath: string,
  file: File,
  onProgress?: (pct: number) => void
): Promise<FileLoadResult> {
  const start = performance.now();
  try {
    onProgress?.(20);
    await nextTick();

    const buffer = await file.arrayBuffer();
    onProgress?.(55);
    await nextTick();

    const lowerName = file.name.toLowerCase();
    const isCsv =
      def.fileType === 'CSV' ||
      def.fileType === 'GOOGLE SHEET - AUTO' ||
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.txt');

    if (isCsv) {
      const isLatinAuto = def.key === 'external_cold_main_raw';
      const decoder = new TextDecoder(isLatinAuto ? 'iso-8859-1' : 'utf-8');
      const text = decoder.decode(buffer);
      const parsed = parseCsvTextWithPapa(text, { autoSep: true });
      const loadTimeMs = Math.round(performance.now() - start);

      cachedDatasets[def.key] = {
        key: def.key,
        segment: def.segment,
        columns: parsed.columns,
        rows: parsed.rows,
      };
      onProgress?.(100);

      return {
        key: def.key,
        segment: def.segment,
        fileType: def.fileType,
        path: targetPath,
        status: 'success',
        rowCount: parsed.rows.length,
        loadTimeMs,
        columns: parsed.columns,
        detectedSeparator: parsed.detectedSeparator,
        sourceMode: 'browser_upload',
        uploadedFileName: file.name,
      };
    }

    const parsed = parseExcelArrayBuffer(def, targetPath, buffer, file.name, start);
    cachedDatasets[def.key] = parsed.dataset;
    onProgress?.(100);
    return parsed.result;
  } catch (err) {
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
  onProgress?: (pct: number) => void
): Promise<FileLoadResult> {
  const start = performance.now();
  const trimmedUrl = (url || '').trim();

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
    onProgress?.(30);
    await nextTick();

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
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
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} fetching Google Sheet CSV`);
    }

    onProgress?.(70);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const csvText = await response.text();

    if (
      contentType.includes('text/html') ||
      csvText.trimStart().toLowerCase().startsWith('<!doctype html') ||
      csvText.trimStart().toLowerCase().startsWith('<html')
    ) {
      throw new Error(
        'Google Sheet returned HTML instead of CSV. Ensure sharing is set to "Anyone with the link can view".'
      );
    }

    const parsed = parseCsvTextWithPapa(csvText, { autoSep: false });
    const loadTimeMs = Math.round(performance.now() - start);

    cachedDatasets[def.key] = {
      key: def.key,
      segment: def.segment,
      columns: parsed.columns,
      rows: parsed.rows,
    };
    onProgress?.(100);

    return {
      key: def.key,
      segment: def.segment,
      fileType: def.fileType,
      path: trimmedUrl,
      status: 'success',
      rowCount: parsed.rows.length,
      loadTimeMs,
      columns: parsed.columns,
      detectedSeparator: parsed.detectedSeparator,
      sourceMode: 'url',
    };
  } catch (err) {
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

// ---------- MSISDN Normalization & Date Filtering (Client Memory) ----------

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

export function computeClientMsisdnLists(filters: CallDetailsFilterConfig): MsisdnListsResponse {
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
          (rowDateIso >= filters.acquisition.dial.startDate &&
            rowDateIso <= filters.acquisition.dial.endDate);
        if (inAcq && (!dateCol || rowDateIso)) {
          acqDialSet.add(msisdn);
        }

        const inRet =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.retention.dial.startDate &&
            rowDateIso <= filters.retention.dial.endDate);
        if (inRet && (!dateCol || rowDateIso)) {
          retDialSet.add(msisdn);
        }
      } else if (status === 'Answered') {
        const inAcq =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.acquisition.answer.startDate &&
            rowDateIso <= filters.acquisition.answer.endDate);
        if (inAcq && (!dateCol || rowDateIso)) {
          acqAnsSet.add(msisdn);
        }

        const inRet =
          !dateCol ||
          !rowDateIso ||
          (rowDateIso >= filters.retention.answer.startDate &&
            rowDateIso <= filters.retention.answer.endDate);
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

  const callSpecs: Array<{ id: DndListId; label: string }> = [
    { id: 'acquisition_dial', label: `Call Details Sheet1 (${filters.acquisition.dial.days}d)` },
    { id: 'acquisition_ans', label: `Call Details Sheet2 (${filters.acquisition.answer.days}d)` },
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
