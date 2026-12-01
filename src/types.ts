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

export type AppPage = 'loader' | 'dnd_lists';

export interface DateRangeRule {
  days: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

export interface CallDetailsFilterConfig {
  acquisition: {
    dial: DateRangeRule; // Default 14 days (Sheet1)
    answer: DateRangeRule; // Default 30 days (Sheet2)
  };
  retention: {
    dial: DateRangeRule; // Default 7 days (Sheet1)
    answer: DateRangeRule; // Default 45 days (Sheet2)
  };
}

export type DndExcludeListId =
  | 'recent_ordered_customer_msisdn'
  | 'metabase_dnd_msisdn'
  | 'kam_tagged_msisdn'
  | 'manual_exclude_xlsx_msisdn'
  | 'manual_exclude_gsheet_msisdn'
  | 'partner_ordered_msisdn'
  | 'out_of_area_msisdn';

export type DndCallFilterListId =
  | 'acquisition_dial_dnd'
  | 'acquisition_ans_dnd'
  | 'retention_dial_dnd'
  | 'retention_ans_dnd';

export type LeadSourceListId =
  | 'main_cohort_msisdn'
  | 'new_reg_msisdn'
  | 'internal_cold_msisdn'
  | 'external_cold_msisdn'
  | 'plus_45_msisdn'
  | 'ib_call_msisdn'
  | 'info_call_msisdn';

export type MsisdnListId =
  | DndExcludeListId
  | DndCallFilterListId
  | LeadSourceListId
  | 'combined_lead_pool';

export interface MsisdnListSummary {
  id: MsisdnListId;
  group: 'dnd_exclude' | 'dnd_call' | 'lead_source' | 'lead_pool';
  sourceKey?: PathKey;
  sourceLabel: string;
  sourceBadge: 'Exclude File' | 'Call Filter' | 'Lead Source' | 'Combined Pool';
  uniqueCount: number;
  rawRowCount: number;
  isLoaded: boolean;
  ruleDetail?: string;
}

export interface MsisdnListsResponse {
  dndLists: MsisdnListSummary[];
  leadLists: MsisdnListSummary[];
  combinedLeadPool: MsisdnListSummary;
  callDetailsStats: {
    loaded: boolean;
    totalRows: number;
    detectedDateColumn: string | null;
    detectedPhoneColumn: string | null;
  };
  computedAt: string;
}

export interface MsisdnPreviewResponse {
  listId: MsisdnListId;
  page: number;
  pageSize: number;
  totalCount: number;
  filteredCount: number;
  totalPages: number;
  shuffled: boolean;
  items: string[];
}
