import express from 'express';
import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';
import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_PATHS, PATH_DEFINITIONS } from './src/lib/defaultPaths.ts';
import type {
  ColumnMappingRule,
  DashboardSummary,
  FileLoadResult,
  LoadDataResponse,
  PaginatedPreviewResponse,
  PathFieldDefinition,
  PathKey,
  PathMap,
  SegmentId,
} from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const CONFIG_FILE = path.resolve(process.cwd(), 'config.json');

interface CachedSourceDataset {
  key: PathKey;
  segment: SegmentId;
  columns: string[];
  rows: Array<Record<string, string>>;
}

let cachedDatasets: Partial<Record<PathKey, CachedSourceDataset>> = {};
let lastFileResults: Partial<Record<PathKey, FileLoadResult>> = {};
let cachedColumnMappings: ColumnMappingRule[] = [];
const uploadedFileOverrides: Partial<
  Record<PathKey, { buffer: Buffer; fileName: string; pathAtUpload: string }>
> = {};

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

const VALID_PATH_KEYS = new Set<string>(PATH_DEFINITIONS.map((d) => d.key));

function sanitizeColumnMappings(input: unknown): ColumnMappingRule[] {
  if (!Array.isArray(input)) return [];
  const clean: ColumnMappingRule[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const targetKey = typeof rec.targetKey === 'string' ? rec.targetKey.trim() : '';
    const columnName = typeof rec.columnName === 'string' ? rec.columnName.trim() : '';
    const expression = typeof rec.expression === 'string' ? rec.expression : '';
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : `${targetKey}_${columnName}_${clean.length}`;
    if (VALID_PATH_KEYS.has(targetKey) && columnName) {
      clean.push({
        id,
        targetKey: targetKey as PathKey,
        columnName,
        expression,
      });
    }
  }
  return clean;
}

async function readFullConfig(): Promise<{
  paths: PathMap;
  columnMappings: ColumnMappingRule[];
}> {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = await fs.promises.readFile(CONFIG_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && 'paths' in parsed) {
        const paths = sanitizePaths(parsed.paths);
        const columnMappings = sanitizeColumnMappings(parsed.columnMappings);
        cachedColumnMappings = columnMappings;
        return { paths, columnMappings };
      }
      const paths = sanitizePaths(parsed);
      return { paths, columnMappings: cachedColumnMappings };
    }
  } catch {
    // Fallback to defaults if config.json is unreadable or malformed
  }
  const defaults = { paths: { ...DEFAULT_PATHS }, columnMappings: [] as ColumnMappingRule[] };
  await writeFullConfig(defaults.paths, defaults.columnMappings);
  return defaults;
}

async function readConfigFile(): Promise<PathMap> {
  const cfg = await readFullConfig();
  return cfg.paths;
}

async function writeFullConfig(
  paths: PathMap,
  columnMappings: ColumnMappingRule[]
): Promise<void> {
  cachedColumnMappings = columnMappings;
  await fs.promises.writeFile(
    CONFIG_FILE,
    JSON.stringify({ paths, columnMappings }, null, 2),
    'utf-8'
  );
}

async function writeConfigFile(paths: PathMap): Promise<void> {
  await writeFullConfig(paths, cachedColumnMappings);
}

function evaluateColumnExpression(
  expression: string,
  row: Record<string, string>,
  sourceKey: PathKey,
  segment: SegmentId
): string {
  if (!expression.includes('{')) return expression;
  return expression.replace(/\{([^}]+)\}/g, (_match, token: string) => {
    const key = token.trim();
    if (key === '_source_file' || key === '_file_key') return sourceKey;
    if (key === '_segment') return segment;
    return row[key] ?? '';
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
  def: PathFieldDefinition,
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
    const sheet1Name =
      workbook.SheetNames.find((n) => n === 'Sheet1') ??
      workbook.SheetNames.find((n) => n.toLowerCase() === 'sheet1');
    const sheet2Name =
      workbook.SheetNames.find((n) => n === 'Sheet2') ??
      workbook.SheetNames.find((n) => n.toLowerCase() === 'sheet2');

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

async function readSingleSource(def: PathFieldDefinition, targetPath: string): Promise<{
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

  const retentionRawCount = files.main_cohort.rowCount;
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
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/config', async (_req, res) => {
    const cfg = await readFullConfig();
    res.json(cfg);
  });

  app.post('/api/config', async (req, res) => {
    const existing = await readFullConfig();
    const incomingPaths = req.body?.paths ?? (req.body?.columnMappings ? existing.paths : req.body);
    const sanitizedPaths = sanitizePaths(incomingPaths);
    const sanitizedMappings =
      'columnMappings' in (req.body || {})
        ? sanitizeColumnMappings(req.body.columnMappings)
        : existing.columnMappings;
    await writeFullConfig(sanitizedPaths, sanitizedMappings);
    res.json({ paths: sanitizedPaths, columnMappings: sanitizedMappings });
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
      nextResults[item.result.key] = item.result;
      if ('dataset' in item && item.dataset) {
        nextCache[item.result.key] = item.dataset;
      }
    }

    cachedDatasets = nextCache;
    lastFileResults = nextResults;

    const payload = buildLoadDataPayload(paths, Math.round(performance.now() - runStart));
    res.json(payload);
  });

  app.get('/api/preview', async (req, res) => {
    const segment = (req.query.segment as SegmentId) || 'retention_raw';
    const sourceKey = (req.query.sourceKey as string) || 'all';
    const callStatus = (req.query.callStatus as 'all' | 'Dialed' | 'Answered') || 'all';
    const search = ((req.query.search as string) || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize) || 50));

    if (cachedColumnMappings.length === 0) {
      await readFullConfig();
    }

    const segmentDefs = PATH_DEFINITIONS.filter((d) => d.segment === segment);
    const activeDefs =
      sourceKey === 'all' ? segmentDefs : segmentDefs.filter((d) => d.key === sourceKey);

    const colSet = new Set<string>();
    const mappedColSet = new Set<string>();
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
      const rulesForSource = cachedColumnMappings.filter((r) => r.targetKey === def.key);
      for (const rule of rulesForSource) {
        colSet.add(rule.columnName);
        mappedColSet.add(rule.columnName);
      }

      for (const row of ds.rows) {
        let enriched: Record<string, string> = includeSourceColumn
          ? { _source_file: def.key, ...row }
          : row;
        if (rulesForSource.length > 0) {
          enriched = { ...enriched };
          for (const rule of rulesForSource) {
            enriched[rule.columnName] = evaluateColumnExpression(
              rule.expression,
              enriched,
              def.key,
              def.segment
            );
          }
        }
        combinedRows.push(enriched);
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
      mappedColumns: Array.from(mappedColSet),
      rows: pagedRows,
    };

    res.json(response);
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
