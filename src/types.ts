export type SegmentId =
  | 'retention_raw'
  | 'acquisition_raw'
  | 'system_excludes'
  | 'previous_month'
  | 'acquisition_excludes'
  | 'call_mapping_raw';

export type FileTypeTag = 'XLSX' | 'CSV' | 'GOOGLE SHEET - AUTO';

export type PathKey =
  | 'main_cohort'
  | 'second_main_sbu'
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
  | 'Shift_Wise_Customer_Status_raw'
  | 'ordered_customer'
  | 'out_of_area';

export type PathMap = Record<PathKey, string>;

export interface PathFieldDefinition {
  key: string;
  segment: SegmentId;
  fileType: FileTypeTag;
  label: string;
  ruleNote?: string;
  defaultPath: string;
  isCustom?: boolean;
}

export interface BuiltInPathFieldDefinition extends PathFieldDefinition {
  key: PathKey;
}

export interface CustomPathDefinition {
  key: string;
  segment: SegmentId;
  fileType: FileTypeTag;
  label: string;
  path: string;
  customSourceLabel?: string;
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
  key: string;
  file?: File;
  matchedRelativePath?: string;
  matchedAt?: number;
}

export interface FileLoadResult {
  key: string;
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

export type QueueItemStatus = 'queued' | 'active' | 'done' | 'error' | 'cancelled';

export interface ProcessingQueueItem {
  key: string;
  fileName: string;
  fileType?: string;
  sizeLabel: string;
  ruleBadge?: string;
  stageLabel?: string;
  status: QueueItemStatus;
  progressPct: number;
  completedSteps: number;
  totalSteps: number;
  rowCount?: number;
  loadTimeMs?: number;
  error?: string;
}

export interface PreviewTarget {
  title: string;
  segment: SegmentId;
  sourceKey: string;
}

export type AppPage =
  | 'loader'
  | 'dnd_lists'
  | 'ready_leads'
  | 'clm_wise'
  | 'column_mapping'
  | 'limit_set'
  | 'final_lead';

export type ClmMappingId =
  | 'appliance_17_to_21'
  | 'appliance_22_to_27'
  | 'ac_17_to_21'
  | 'ac_22_to_27'
  | 'cleaning_17_to_21'
  | 'cleaning_22_to_27'
  | 'beauty_17_to_21'
  | 'beauty_22_to_27'
  | 'shifting_renovation_vehicle_healthcare_17_to_21'
  | 'shifting_renovation_vehicle_healthcare_22_to_27'
  | 'other_sbu_lead_17_to_21'
  | 'other_sbu_lead_22_to_27'
  | 'zero_served_lead_17_to_21'
  | 'zero_served_lead_22_to_27'
  | 'reg_this_month'
  | 'info_call_lead'
  | 'internal_aqn_lead_17'
  | 'internal_aqn_lead_18'
  | 'internal_aqn_lead_19'
  | 'internal_aqn_lead_20'
  | 'internal_aqn_lead_21'
  | 'internal_aqn_lead_22'
  | 'internal_aqn_lead_23'
  | 'internal_aqn_lead_24'
  | 'internal_aqn_lead_25'
  | 'internal_aqn_lead_26'
  | 'internal_aqn_lead_27'
  | 'external_lead_DHK Daraz'
  | 'external_lead_CTG'
  | 'external_lead_DHK'
  | 'external_lead_DHK Pathao'
  | 'external_lead_DHK H&C'
  | 'external_lead_DHK H&C Female'
  | 'external_lead_DHK gp star'
  | 'unlvr_lead'
  | 'ib_call_lead'
  | 'plus_80_sec_new_reg_lead'
  | 'plus_80_sec_internal_lead'
  | 'plus_80_sec_external_lead'
  | '80+ S AQN Created=0'
  | '80+ S AQN DHK'
  | '80+ S AQN CTG'
  | '80+ S AQN DHK Pathao'
  | '80+ S AQN DHK Daraz'
  | '80+ S AQN DHK H&C'
  | '80+ S AQN DHK H&C Female'
  | '80+ S AQN DHK gp star';

export type RetentionClmBucketId = ClmMappingId;

export type ReadyLeadListId =
  | 'retention_lead'
  | 'zero_served_lead'
  | 'new_reg_lead'
  | 'info_call_lead'
  | 'internal_aqn_lead'
  | 'external_aqn_lead'
  | 'unlvr_lead'
  | 'ib_called_non_ordered_lead'
  | 'plus_80_sec_lead';

export type SelectedLeadCountMap = Partial<Record<ClmMappingId, number>>;

export interface FinalLeadColumnRule {
  id: string;
  outputName: string;
  sourceColumn: string;
  defaultValue: string;
  enabled: boolean;
  isCustom: boolean;
}

export type ListColumnMappingMap = Partial<Record<ReadyLeadListId, Record<string, string>>>;

export interface ClmMappingDefinition {
  id: ClmMappingId;
  listName: ReadyLeadListId;
  mainLeadMapping: string;
  sourceLabel: string;
  ruleNote: string;
}

export type RetentionClmDefinition = ClmMappingDefinition;

export interface ClmMappingSummary {
  id: ClmMappingId;
  listName: ReadyLeadListId;
  mainLeadMapping: string;
  sourceLabel: string;
  ruleNote: string;
  rowCount: number;
  isLoaded: boolean;
}

export type RetentionClmSummary = ClmMappingSummary;

export interface ReadyLeadSummary {
  id: ReadyLeadListId;
  sourceLabel: string;
  ruleNote?: string;
  rawRowCount: number;
  rowCount: number;
  excludedCount: number;
  mappedDndIds: MsisdnListId[];
  isLoaded: boolean;
}

export type LeadDndMappingMap = Record<ReadyLeadListId, MsisdnListId[]>;

export interface DatasetPreviewResponse {
  title: string;
  subtitle: string;
  page: number;
  pageSize: number;
  totalRows: number;
  filteredRows: number;
  totalPages: number;
  columns: string[];
  rows: Array<Record<string, string>>;
}

export interface DateRangeRule {
  days: number;
  startDate: string;
  endDate: string;
}

export interface CallDetailsFilterConfig {
  acquisition: {
    acquisition_dial: DateRangeRule;
    acquisition_ans: DateRangeRule;
  };
  retention: {
    dial: DateRangeRule;
    answer: DateRangeRule;
  };
}

export type DndListId =
  | 'recent_ordered_customer'
  | 'metabase_dnd'
  | 'kam'
  | 'extra_dnd_list_lead'
  | 'manual_exclude_xlsx'
  | 'manual_exclude_gsheet'
  | 'ordered_customer'
  | 'out_of_area'
  | 'acquisition_dial'
  | 'acquisition_ans'
  | 'retention_dial'
  | 'retention_ans'
  | 'never_ans_list';

export type ReadyMsisdnListId =
  | 'main_cohort'
  | 'second_main_sbu'
  | 'new_reg'
  | 'internal_cold'
  | 'external_cold'
  | 'plus_45'
  | 'ib_call'
  | 'info_call';

export type MsisdnListId = DndListId | ReadyMsisdnListId | (string & {});

export interface MsisdnListSummary {
  id: MsisdnListId;
  group: 'dnd' | 'ready_msisdn';
  sourceLabel: string;
  rowCount: number;
  isLoaded: boolean;
}

export interface MsisdnListsResponse {
  dndLists: MsisdnListSummary[];
  readyMsisdnLists: MsisdnListSummary[];
  callDetailsLoaded: boolean;
  callDetailsRows: number;
  computedAt: string;
}

export interface MsisdnPreviewResponse {
  listId: MsisdnListId;
  page: number;
  pageSize: number;
  totalCount: number;
  filteredCount: number;
  totalPages: number;
  items: string[];
}

export interface GitHubSyncSettings {
  repo: string;
  branch: string;
  filePath: string;
  xlsxFilePath?: string;
  autoSync: boolean;
}

export interface GitHubStatusResponse extends GitHubSyncSettings {
  connected: boolean;
  authMode: 'oauth' | 'token' | 'none';
  oauthConfigured: boolean;
  tokenConfigured: boolean;
  userLogin?: string;
  lastSyncedAt?: string;
  lastCommitSha?: string;
}

export interface GitHubBackupResponse {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  error?: string;
  repo: string;
  branch: string;
  filePath: string;
  xlsxFilePath?: string;
  commitSha: string;
  htmlUrl?: string;
  syncedAt: string;
}

export interface GitHubRestoreResponse {
  ok: boolean;
  sourceType?: 'xlsx' | 'json';
  repo: string;
  branch: string;
  filePath: string;
  xlsxFilePath?: string;
  sha: string;
  htmlUrl?: string;
  restoredAt: string;
  config: {
    paths: PathMap;
    customPaths?: CustomPathDefinition[];
    dndMappings?: Partial<LeadDndMappingMap>;
    callDetailsFilters?: CallDetailsFilterConfig;
    selectedLeadCounts?: SelectedLeadCountMap;
    finalLeadColumns?: FinalLeadColumnRule[];
    listColumnMappings?: ListColumnMappingMap;
    githubSync?: GitHubSyncSettings;
  };
}

