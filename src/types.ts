export type SegmentId =
  | 'retention_raw'
  | 'acquisition_raw'
  | 'system_excludes'
  | 'previous_month'
  | 'acquisition_excludes';

export type FileTypeTag = 'XLSX' | 'CSV' | 'GOOGLE SHEET - AUTO';

export type PathKey =
  | 'main_cohort'
  | 'new_reg'
  | 'internal_cold_raw'
  | 'external_cold_main_raw'
  | 'plus_45'
  | 'ib_call'
  | 'info_call'
  | 'metabase_DND'
  | 'kam'
  | 'recent_ordered_customer'
  | 'extra_dnd_list_lead'
  | 'manual_exclude_xlsx'
  | 'manual_exclude'
  | 'previous_month'
  | 'ordered_customer'
  | 'out_of_area';

export type PathMap = Record<PathKey, string>;

export interface ColumnMappingRule {
  id: string;
  targetKey: PathKey;
  columnName: string;
  expression: string;
}

export interface PathFieldDefinition {
  key: PathKey;
  segment: SegmentId;
  fileType: FileTypeTag;
  label: string;
  ruleNote?: string;
  defaultPath: string;
}

export interface SegmentDefinition {
  id: SegmentId;
  order: number;
  title: string;
  shortLabel: string;
  tabLabel: string;
  description: string;
}

export interface StagedMatchInfo {
  key: PathKey;
  file?: File;
  matchedRelativePath?: string;
  matchedAt?: number;
}

export interface FileLoadResult {
  key: PathKey;
  segment: SegmentId;
  fileType: FileTypeTag;
  path: string;
  status: 'success' | 'error' | 'skipped';
  rowCount: number;
  loadTimeMs: number;
  columns: string[];
  error?: string;
  dialedCount?: number;
  answeredCount?: number;
  detectedSeparator?: string;
  sourceMode?: 'server_disk' | 'url' | 'browser_upload';
  uploadedFileName?: string;
}

export interface DashboardSummary {
  retentionRawCount: number;
  acquisitionRawTotal: number;
  systemExcludeUniqueCount: number;
  systemExcludeRawTotal: number;
  previousMonthDialedCount: number;
  previousMonthAnsweredCount: number;
  previousMonthTotalCount: number;
  acquisitionExcludeTotal: number;
  totalLoadedRows: number;
  totalExcludedRows: number;
  readableFilesCount: number;
  missingFilesCount: number;
  totalFilesCount: number;
  lastRunAt: string;
  totalDurationMs: number;
}

export interface LoadDataResponse {
  summary: DashboardSummary;
  files: Record<PathKey, FileLoadResult>;
  errors: Array<{
    key: PathKey;
    segment: SegmentId;
    path: string;
    message: string;
  }>;
}

export interface PaginatedPreviewResponse {
  segment: SegmentId;
  sourceKey: string;
  callStatus: 'all' | 'Dialed' | 'Answered';
  search: string;
  page: number;
  pageSize: number;
  totalRows: number;
  filteredRows: number;
  totalPages: number;
  columns: string[];
  mappedColumns?: string[];
  rows: Array<Record<string, string>>;
}

export type QueueItemStatus = 'queued' | 'active' | 'done' | 'error';

export interface ProcessingQueueItem {
  key: PathKey;
  fileName: string;
  fileTypeLabel: string;
  sizeLabel: string;
  ruleBadge?: string;
  status: QueueItemStatus;
  progressPct: number;
  completedSteps: number;
  totalSteps: number;
  rowCount?: number;
  durationMs?: number;
  error?: string;
}

export interface PreviewTarget {
  title: string;
  segment: SegmentId;
  sourceKey: string; // 'all' or specific PathKey
}
