import type {
  BuiltInPathFieldDefinition,
  CallDetailsFilterConfig,
  ClmMappingDefinition,
  ClmMappingId,
  CustomPathDefinition,
  DndListId,
  FileTypeTag,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ListColumnMappingMap,
  MsisdnListId,
  PathFieldDefinition,
  PathKey,
  PathMap,
  ReadyLeadListId,
  RetentionClmBucketId,
  RetentionClmDefinition,
  SegmentDefinition,
  SelectedLeadCountMap,
} from '../types';

export const SEGMENTS: SegmentDefinition[] = [
  {
    id: 'retention_raw',
    order: 1,
    title: 'Segment 1: Retention Lead Raw File',
    shortLabel: 'Retention',
    tabLabel: 'Retention Raw',
    description: '2 Local Files',
  },
  {
    id: 'acquisition_raw',
    order: 2,
    title: 'Segment 2: Acquisition Lead Raw File',
    shortLabel: 'Acquisition',
    tabLabel: 'Acquisition Raw',
    description: '6 Local Files',
  },
  {
    id: 'system_excludes',
    order: 3,
    title: 'Segment 3: System Exclude File',
    shortLabel: 'System Exclude',
    tabLabel: 'System Excludes',
    description: '5 Local Files + 1 Auto Google Sheet',
  },
  {
    id: 'previous_month',
    order: 4,
    title: 'Segment 4: Telesales Called Customers File',
    shortLabel: 'Called Customers',
    tabLabel: 'Previous Month (Dial / Answer)',
    description: '1 Local File',
  },
  {
    id: 'acquisition_excludes',
    order: 5,
    title: 'Segment 5: For Acquisition Lead Exclude File',
    shortLabel: 'Acq Exclude',
    tabLabel: 'Acquisition Excludes',
    description: '2 Local Files',
  },
  {
    id: 'call_mapping_raw',
    order: 6,
    title: 'Segment 6: call_mapping_raw',
    shortLabel: 'call_mapping_raw',
    tabLabel: 'call_mapping_raw',
    description: '1 Local File',
  },
];

export const PATH_DEFINITIONS: BuiltInPathFieldDefinition[] = [
  // Segment 1: Retention Lead Raw File (2 Local Files)
  {
    key: 'main_cohort',
    segment: 'retention_raw',
    fileType: 'XLSX',
    label: 'Main Cohort',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Main Cohort.xlsx',
  },
  {
    key: 'second_main_sbu',
    segment: 'retention_raw',
    fileType: 'XLSX',
    label: '2nd Master SBU',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/2nd_Master_SBU.xlsx',
  },

  // Segment 2: Acquisition Lead Raw File (6 Local Files)
  {
    key: 'new_reg',
    segment: 'acquisition_raw',
    fileType: 'XLSX',
    label: 'New Registrations',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/new_reg.xlsx',
  },
  {
    key: 'internal_cold_raw',
    segment: 'acquisition_raw',
    fileType: 'XLSX',
    label: 'Internal Cold Call Raw',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Internal Cold Call Raw.xlsx',
  },
  {
    key: 'external_cold_main_raw',
    segment: 'acquisition_raw',
    fileType: 'CSV',
    label: 'External Cold Main Raw',
    ruleNote: 'latin1, auto-sep',
    defaultPath: 'H:\\My Drive\\Python\\Telesales_Lead\\Extra_File\\All City Cold.csv',
  },
  {
    key: 'plus_45',
    segment: 'acquisition_raw',
    fileType: 'CSV',
    label: 'Plus 45',
    ruleNote: 'CLM_Mapping = plus_80_sec_lead',
    defaultPath: 'H:\\My Drive\\Python\\Telesales_Lead\\Extra_File\\plus_45.csv',
  },
  {
    key: 'ib_call',
    segment: 'acquisition_raw',
    fileType: 'CSV',
    label: 'Inbound Non-Ordered Lead',
    defaultPath: 'H:\\My Drive\\Python\\Telesales_Lead\\ib_called_non_ordered_lead.csv',
  },
  {
    key: 'info_call',
    segment: 'acquisition_raw',
    fileType: 'XLSX',
    label: 'Info Calls',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/info_calls.xlsx',
  },

  // Segment 3: System Exclude File (5 Local Files + 1 Auto Google Sheet)
  {
    key: 'metabase_DND',
    segment: 'system_excludes',
    fileType: 'XLSX',
    label: 'Metabase DND List',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/metabase dnd list.xlsx',
  },
  {
    key: 'kam',
    segment: 'system_excludes',
    fileType: 'XLSX',
    label: 'KAM Tagged Customer List',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/KAM Tagged Customer List.xlsx',
  },
  {
    key: 'recent_ordered_customer',
    segment: 'system_excludes',
    fileType: 'XLSX',
    label: 'Recent Ordered Customer',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/recent_ordered_customer.xlsx',
  },
  {
    key: 'extra_dnd_list_lead',
    segment: 'system_excludes',
    fileType: 'XLSX',
    label: 'Extra DND List Lead',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/extra_dnd_list_lead.xlsx',
  },
  {
    key: 'manual_exclude_xlsx',
    segment: 'system_excludes',
    fileType: 'XLSX',
    label: 'Manual Exclude List (Excel)',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Manual Exclude list.xlsx',
  },
  {
    key: 'manual_exclude',
    segment: 'system_excludes',
    fileType: 'GOOGLE SHEET - AUTO',
    label: 'Manual Exclude (Google Sheet)',
    defaultPath: 'https://docs.google.com/spreadsheets/d/1CHppcj1IU6oI2H35_P74GmJMag70e85lx3mYatAXpUE/export?format=csv',
  },

  // Segment 4: Telesales Called Customers File (1 Local File)
  {
    key: 'previous_month',
    segment: 'previous_month',
    fileType: 'XLSX',
    label: 'Previous Month Call Details',
    ruleNote: 'Sheet1 = Dialed | Sheet2 = Answered',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Extra_File/Call_Details_For_TS_Cohort.xlsx',
  },

  // Segment 5: For Acquisition Lead Exclude File (2 Local Files)
  {
    key: 'ordered_customer',
    segment: 'acquisition_excludes',
    fileType: 'XLSX',
    label: 'Partner Ordered Customer List',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Partner Ordered Customer list.xlsx',
  },
  {
    key: 'out_of_area',
    segment: 'acquisition_excludes',
    fileType: 'XLSX',
    label: 'Out Of Area & S Manager Customer',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Extra_File/Out Of Area & S Manager Customer.xlsx',
  },

  // Segment 6: call_mapping_raw (1 Local File)
  {
    key: 'Shift_Wise_Customer_Status_raw',
    segment: 'call_mapping_raw',
    fileType: 'CSV',
    label: 'Shift Wise Customer Status Raw',
    ruleNote: 'never_ans_list = Time_Period = Never_Answer',
    defaultPath: 'H:\\My Drive\\Python\\Telesales_Lead\\Extra_File\\Shift_Wise_Customer_Status_raw.csv',
  },
];

export const LOCAL_PATH_DEFINITIONS = PATH_DEFINITIONS.filter(
  (d) => d.fileType !== 'GOOGLE SHEET - AUTO'
);

export const AUTO_PATH_DEFINITIONS = PATH_DEFINITIONS.filter(
  (d) => d.fileType === 'GOOGLE SHEET - AUTO'
);

// [PERSISTED_PATHS_START]
export const DEFAULT_PATHS: PathMap = {
  "main_cohort": "H:/My Drive/Python/Telesales_Lead/Main Cohort.xlsx",
  "second_main_sbu": "H:/My Drive/Python/Telesales_Lead/2nd_Master_SBU.xlsx",
  "new_reg": "H:/My Drive/Python/Telesales_Lead/new_reg.xlsx",
  "internal_cold_raw": "H:/My Drive/Python/Telesales_Lead/Internal Cold Call Raw.xlsx",
  "external_cold_main_raw": "H:\\My Drive\\Python\\Telesales_Lead\\Extra_File\\All City Cold.csv",
  "plus_45": "H:\\My Drive\\Python\\Telesales_Lead\\Extra_File\\plus_45.csv",
  "ib_call": "H:\\My Drive\\Python\\Telesales_Lead\\ib_called_non_ordered_lead.csv",
  "info_call": "H:/My Drive/Python/Telesales_Lead/info_calls.xlsx",
  "metabase_DND": "H:/My Drive/Python/Telesales_Lead/metabase dnd list.xlsx",
  "kam": "H:/My Drive/Python/Telesales_Lead/KAM Tagged Customer List.xlsx",
  "recent_ordered_customer": "H:/My Drive/Python/Telesales_Lead/recent_ordered_customer.xlsx",
  "extra_dnd_list_lead": "H:/My Drive/Python/Telesales_Lead/extra_dnd_list_lead.xlsx",
  "manual_exclude_xlsx": "H:/My Drive/Python/Telesales_Lead/Manual Exclude list.xlsx",
  "manual_exclude": "https://docs.google.com/spreadsheets/d/1CHppcj1IU6oI2H35_P74GmJMag70e85lx3mYatAXpUE/export?format=csv",
  "previous_month": "H:/My Drive/Python/Telesales_Lead/Extra_File/Call_Details_For_TS_Cohort.xlsx",
  "ordered_customer": "H:/My Drive/Python/Telesales_Lead/Partner Ordered Customer list.xlsx",
  "out_of_area": "H:/My Drive/Python/Telesales_Lead/Extra_File/Out Of Area & S Manager Customer.xlsx",
  "Shift_Wise_Customer_Status_raw": "H:\\My Drive\\Python\\Telesales_Lead\\Extra_File\\Shift_Wise_Customer_Status_raw.csv"
};
// [PERSISTED_PATHS_END]

export const ALL_PATH_KEYS: PathKey[] = PATH_DEFINITIONS.map((d) => d.key);

export const LOCAL_STORAGE_PATHS_KEY = 'telesales_lead_engine_paths_v1';
export const LOCAL_STORAGE_CUSTOM_PATHS_KEY = 'telesales_lead_engine_custom_paths_v1';
export const LOCAL_STORAGE_COLUMN_MAPPINGS_KEY = 'telesales_lead_engine_col_mappings_v1';
export const LOCAL_STORAGE_RECENT_FOLDERS_KEY = 'telesales_lead_engine_recent_folders_v1';
export const LOCAL_STORAGE_DND_MAPPINGS_KEY = 'telesales_lead_engine_dnd_mappings_v1';
export const LOCAL_STORAGE_SELECTED_LEAD_KEY = 'telesales_lead_engine_selected_lead_v1';
export const LOCAL_STORAGE_LIST_COLUMN_MAPPINGS_KEY = 'telesales_lead_engine_list_col_mappings_v1';
export const LOCAL_STORAGE_CALL_FILTERS_KEY = 'telesales_lead_engine_call_filters_v1';

export const STANDARD_LEAD_COLUMNS: readonly string[] = [
  'MSISDN',
  'gender',
  'Reg_Year',
  'Last_Served_Year',
  'Main_SBU',
  'second_main_sbu',
  'third_main_sbu',
  'fourth_main_sbu',
  'Last_Served_location',
  'Lifetime_Served',
  'Customer_Status_Details',
  'CLM_Mapping',
  'preferred_served_day',
  'Time_Period',
  'Main_Media',
  'Bucket_Size',
  'avg_order_gap_days_mapping',
  'Served_Contribution_This_year',
  'main_services',
  'cleaning_avg_order_gap_days',
  'Beauty_avg_order_gap_days',
  'Served_Ratio',
  'Team',
  'Logic',
  'Lead_Status',
  'Master_City',
];

export const AUTO_EXTRA_LEAD_COLUMNS: readonly string[] = [
  'Team',
  'Logic',
  'Lead_Status',
];

export const DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST: Partial<Record<ReadyLeadListId, string>> = {
  new_reg_lead: 'reg_this_month',
  ib_called_non_ordered_lead: 'IB_called_customer_but_non_ordered',
  info_call_lead: 'Info_call_lead_but_non_ordered',
  unlvr_lead: '>30k order amount fahim bhai',
};

export const SUB_LEAD_TO_CLM_MAPPING: Record<string, string> = {
  ac_17_to_21: 'ac_17_to_21',
  appliance_17_to_21: 'appliance_17_to_21',
  beauty_17_to_21: 'beauty_17_to_21',
  cleaning_17_to_21: 'cleaning_17_to_21',
  shifting_renovation_vehicle_healthcare_17_to_21: 'shifting_renovation_vehicle_healthcare_17_to_21',
  other_sbu_lead_17_to_21: 'other_sbu_lead_17_to_21',
  ac_22_to_27: 'ac_22_to_27',
  appliance_22_to_27: 'appliance_22_to_27',
  beauty_22_to_27: 'beauty_22_to_27',
  cleaning_22_to_27: 'cleaning_22_to_27',
  shifting_renovation_vehicle_healthcare_22_to_27: 'shifting_renovation_vehicle_healthcare_22_to_27',
  other_sbu_lead_22_to_27: 'other_sbu_lead_22_to_27',
  zero_served_lead_17_to_21: 'zero_served_lead_17_to_21',
  zero_served_lead_22_to_27: 'zero_served_lead_22_to_27',
  reg_this_month: 'reg_this_month',
  info_call_lead: 'info_call_lead',
  internal_aqn_lead_17: 'internal_aqn_lead_17_to_21',
  internal_aqn_lead_18: 'internal_aqn_lead_17_to_21',
  internal_aqn_lead_19: 'internal_aqn_lead_17_to_21',
  internal_aqn_lead_20: 'internal_aqn_lead_17_to_21',
  internal_aqn_lead_21: 'internal_aqn_lead_17_to_21',
  internal_aqn_lead_22: 'internal_aqn_lead_22_to_27',
  internal_aqn_lead_23: 'internal_aqn_lead_22_to_27',
  internal_aqn_lead_24: 'internal_aqn_lead_22_to_27',
  internal_aqn_lead_25: 'internal_aqn_lead_22_to_27',
  internal_aqn_lead_26: 'internal_aqn_lead_22_to_27',
  internal_aqn_lead_27: 'internal_aqn_lead_22_to_27',
  'external_lead_DHK Daraz': 'external_aqn_lead',
  external_lead_CTG: 'external_aqn_lead',
  external_lead_DHK: 'external_aqn_lead',
  'external_lead_DHK Pathao': 'external_aqn_lead',
  'external_lead_DHK H&C': 'external_aqn_lead',
  'external_lead_DHK H&C Female': 'external_aqn_lead',
  'external_lead_DHK gp star': 'external_aqn_lead',
  unlvr_lead: '>30k order amount fahim bhai',
  ib_call_lead: 'ib_call_lead',
  plus_80_sec_new_reg_lead: 'plus_80_sec_new_reg_lead',
  '80+ S AQN Created=0': 'plus_80_sec_internal_lead',
  '80+ S AQN DHK': 'plus_80_sec_external_lead',
  '80+ S AQN CTG': 'plus_80_sec_external_lead',
  '80+ S AQN DHK Pathao': 'plus_80_sec_external_lead',
  '80+ S AQN DHK Daraz': 'plus_80_sec_external_lead',
  '80+ S AQN DHK H&C': 'plus_80_sec_external_lead',
  '80+ S AQN DHK H&C Female': 'plus_80_sec_external_lead',
  '80+ S AQN DHK gp star': 'plus_80_sec_external_lead',
};

export function getClmMappingForSubLead(subLeadId: string): string {
  return SUB_LEAD_TO_CLM_MAPPING[subLeadId] ?? subLeadId;
}

export function inferFileTypeFromPath(rawPath: string): FileTypeTag {
  const trimmed = (rawPath || '').trim().replace(/^["']+|["']+$/g, '').trim().toLowerCase();
  if (/^https?:\/\//.test(trimmed)) return 'GOOGLE SHEET - AUTO';
  if (trimmed.endsWith('.csv') || trimmed.endsWith('.txt')) return 'CSV';
  return 'XLSX';
}

export function customPathsToFieldDefinitions(
  customPaths: CustomPathDefinition[]
): PathFieldDefinition[] {
  return customPaths.map((cp) => ({
    key: cp.key,
    segment: cp.segment,
    fileType: inferFileTypeFromPath(cp.path),
    label: cp.label || cp.key,
    defaultPath: cp.path,
    isCustom: true,
  }));
}

export const DEFAULT_RECENT_FOLDERS: string[] = [
  'H:/My Drive/Python/Telesales_Lead',
  'H:/My Drive/Python/Telesales_Lead/Extra_File',
];

export interface ReadyLeadDefinition {
  id: ReadyLeadListId;
  sourceKey: PathKey;
  defaultSourceHint: string;
  dynamicSourceHint?: string;
  fileType: 'XLSX' | 'CSV';
  ruleNote?: string;
  isPrimary?: boolean;
}

export const CLM_MAPPING_DEFINITIONS: ClmMappingDefinition[] = [
  // 12 retention_lead rows (grouped by main_lead_mapping: 17_to_21 then 22_to_27)
  {
    id: 'ac_17_to_21',
    listName: 'retention_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = AC Care · Last_Served_Year 2017–2021',
  },
  {
    id: 'appliance_17_to_21',
    listName: 'retention_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = Appliance Solution · Last_Served_Year 2017–2021',
  },
  {
    id: 'beauty_17_to_21',
    listName: 'retention_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = Glow by Sheba · Last_Served_Year 2017–2021',
  },
  {
    id: 'cleaning_17_to_21',
    listName: 'retention_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = Cleaning Solution · Last_Served_Year 2017–2021',
  },
  {
    id: 'shifting_renovation_vehicle_healthcare_17_to_21',
    listName: 'retention_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Renovation / Vehicle / Shifting / Health and Care · 2017–2021',
  },
  {
    id: 'other_sbu_lead_17_to_21',
    listName: 'retention_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Other Main_SBU · Last_Served_Year 2017–2021',
  },
  {
    id: 'ac_22_to_27',
    listName: 'retention_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = AC Care · Last_Served_Year 2022–2027',
  },
  {
    id: 'appliance_22_to_27',
    listName: 'retention_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = Appliance Solution · Last_Served_Year 2022–2027',
  },
  {
    id: 'beauty_22_to_27',
    listName: 'retention_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = Glow by Sheba · Last_Served_Year 2022–2027',
  },
  {
    id: 'cleaning_22_to_27',
    listName: 'retention_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Main_SBU = Cleaning Solution · Last_Served_Year 2022–2027',
  },
  {
    id: 'shifting_renovation_vehicle_healthcare_22_to_27',
    listName: 'retention_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Renovation / Vehicle / Shifting / Health and Care · 2022–2027',
  },
  {
    id: 'other_sbu_lead_22_to_27',
    listName: 'retention_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: 'Other Main_SBU · Last_Served_Year 2022–2027',
  },

  // 2 zero_served_lead rows
  {
    id: 'zero_served_lead_17_to_21',
    listName: 'zero_served_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: '0 Served cold · Max_Placed_Date year 2017–2021',
  },
  {
    id: 'zero_served_lead_22_to_27',
    listName: 'zero_served_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Main Cohort.xlsx',
    ruleNote: '0 Served cold · Max_Placed_Date year 2022–2027',
  },

  // new_reg_lead & info_call_lead
  {
    id: 'reg_this_month',
    listName: 'new_reg_lead',
    mainLeadMapping: 'reg_this_month',
    sourceLabel: 'new_reg.xlsx',
    ruleNote: 'New registrations',
  },
  {
    id: 'info_call_lead',
    listName: 'info_call_lead',
    mainLeadMapping: 'info_call_lead',
    sourceLabel: 'info_calls.xlsx',
    ruleNote: 'Information calls',
  },

  // 11 internal_aqn_lead rows (Reg_Year based: 2017 to 2027)
  {
    id: 'internal_aqn_lead_17',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2017',
  },
  {
    id: 'internal_aqn_lead_18',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2018',
  },
  {
    id: 'internal_aqn_lead_19',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2019',
  },
  {
    id: 'internal_aqn_lead_20',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2020',
  },
  {
    id: 'internal_aqn_lead_21',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '17_to_21',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2021',
  },
  {
    id: 'internal_aqn_lead_22',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2022',
  },
  {
    id: 'internal_aqn_lead_23',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2023',
  },
  {
    id: 'internal_aqn_lead_24',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2024',
  },
  {
    id: 'internal_aqn_lead_25',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2025',
  },
  {
    id: 'internal_aqn_lead_26',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2026',
  },
  {
    id: 'internal_aqn_lead_27',
    listName: 'internal_aqn_lead',
    mainLeadMapping: '22_to_27',
    sourceLabel: 'Internal Cold Call Raw.xlsx',
    ruleNote: 'Reg_Year 2027',
  },

  // 7 external_aqn_lead rows (City based)
  {
    id: 'external_lead_DHK Daraz',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_DHK Daraz',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'City = DHK Daraz',
  },
  {
    id: 'external_lead_CTG',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_CTG',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'City = CTG',
  },
  {
    id: 'external_lead_DHK',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_DHK',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'City = DHK',
  },
  {
    id: 'external_lead_DHK Pathao',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_DHK Pathao',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'City = DHK Pathao',
  },
  {
    id: 'external_lead_DHK H&C',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_DHK H&C',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'City = DHK H&C',
  },
  {
    id: 'external_lead_DHK H&C Female',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_DHK H&C Female',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'City = DHK H&C Female',
  },
  {
    id: 'external_lead_DHK gp star',
    listName: 'external_aqn_lead',
    mainLeadMapping: 'external_lead_DHK gp star',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'Lead_Source != UNLVR · Used in (better/good/poor_conversion_lead) · City = DHK gp star',
  },

  {
    id: 'unlvr_lead',
    listName: 'unlvr_lead',
    mainLeadMapping: 'unlvr_lead',
    sourceLabel: 'All City Cold.csv',
    ruleNote: 'Lead_Source = UNLVR · City = DHK',
  },

  {
    id: 'ib_call_lead',
    listName: 'ib_called_non_ordered_lead',
    mainLeadMapping: 'ib_call_lead',
    sourceLabel: 'ib_called_non_ordered_lead.csv',
    ruleNote: 'Inbound called non-ordered',
  },

  // plus_80_sec_lead rows (Customer_Status_Details based)
  {
    id: 'plus_80_sec_new_reg_lead',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_new_reg_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details like "New Reg"',
  },
  {
    id: '80+ S AQN Created=0',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_internal_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN Created=0',
  },
  {
    id: '80+ S AQN DHK',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN DHK',
  },
  {
    id: '80+ S AQN CTG',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN CTG',
  },
  {
    id: '80+ S AQN DHK Pathao',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN DHK Pathao',
  },
  {
    id: '80+ S AQN DHK Daraz',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN DHK Daraz',
  },
  {
    id: '80+ S AQN DHK H&C',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN DHK H&C',
  },
  {
    id: '80+ S AQN DHK H&C Female',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN DHK H&C Female',
  },
  {
    id: '80+ S AQN DHK gp star',
    listName: 'plus_80_sec_lead',
    mainLeadMapping: 'plus_80_sec_external_lead',
    sourceLabel: 'plus_45.csv',
    ruleNote: 'Customer_Status_Details = 80+ S AQN DHK gp star',
  },
];

export const RETENTION_CLM_DEFINITIONS: ClmMappingDefinition[] = CLM_MAPPING_DEFINITIONS.filter(
  (d) => d.listName === 'retention_lead'
);

export const ZERO_SERVED_CLM_DEFINITIONS: ClmMappingDefinition[] = CLM_MAPPING_DEFINITIONS.filter(
  (d) => d.listName === 'zero_served_lead'
);

export const INTERNAL_AQN_CLM_DEFINITIONS: ClmMappingDefinition[] = CLM_MAPPING_DEFINITIONS.filter(
  (d) => d.listName === 'internal_aqn_lead'
);

export const EXTERNAL_AQN_CLM_DEFINITIONS: ClmMappingDefinition[] = CLM_MAPPING_DEFINITIONS.filter(
  (d) => d.listName === 'external_aqn_lead'
);

export const PLUS_80_CLM_DEFINITIONS: ClmMappingDefinition[] = CLM_MAPPING_DEFINITIONS.filter(
  (d) => d.listName === 'plus_80_sec_lead'
);

export const READY_LEAD_DEFINITIONS: ReadyLeadDefinition[] = [
  {
    id: 'retention_lead',
    sourceKey: 'main_cohort',
    defaultSourceHint: 'Main Cohort.xlsx',
    dynamicSourceHint: 'Main Cohort On ({Selected_Date}).xlsx',
    fileType: 'XLSX',
    ruleNote: 'Customer_Status_Details != "0 Served cold" · 12 CLM segments',
    isPrimary: true,
  },
  {
    id: 'zero_served_lead',
    sourceKey: 'main_cohort',
    defaultSourceHint: 'Main Cohort.xlsx',
    fileType: 'XLSX',
    ruleNote: 'Customer_Status_Details == "0 Served cold"',
  },
  {
    id: 'new_reg_lead',
    sourceKey: 'new_reg',
    defaultSourceHint: 'new_reg.xlsx',
    fileType: 'XLSX',
  },
  {
    id: 'info_call_lead',
    sourceKey: 'info_call',
    defaultSourceHint: 'info_calls.xlsx',
    fileType: 'XLSX',
  },
  {
    id: 'internal_aqn_lead',
    sourceKey: 'internal_cold_raw',
    defaultSourceHint: 'Internal Cold Call Raw.xlsx',
    fileType: 'XLSX',
  },
  {
    id: 'external_aqn_lead',
    sourceKey: 'external_cold_main_raw',
    defaultSourceHint: 'All City Cold.csv',
    fileType: 'CSV',
    ruleNote: 'Lead_Source != UNLVR · Used or Not Used in (better/good/poor_conversion_lead)',
  },
  {
    id: 'unlvr_lead',
    sourceKey: 'external_cold_main_raw',
    defaultSourceHint: 'All City Cold.csv',
    fileType: 'CSV',
    ruleNote: 'Lead_Source = UNLVR · City = DHK',
  },
  {
    id: 'ib_called_non_ordered_lead',
    sourceKey: 'ib_call',
    defaultSourceHint: 'ib_called_non_ordered_lead.csv',
    fileType: 'CSV',
  },
  {
    id: 'plus_80_sec_lead',
    sourceKey: 'plus_45',
    defaultSourceHint: 'plus_45.csv',
    fileType: 'CSV',
    ruleNote: 'CLM_Mapping = "plus_80_sec_lead"',
  },
];

export interface DndSourceDefinition {
  id: DndListId;
  displayKey: string;
  pathKey: PathKey;
  label: string;
  defaultSourceHint: string;
  category: 'system' | 'acquisition' | 'call_details';
}

export const DND_SOURCE_DEFINITIONS: DndSourceDefinition[] = [
  {
    id: 'kam',
    displayKey: 'kam',
    pathKey: 'kam',
    label: 'KAM Tagged Customer List',
    defaultSourceHint: 'KAM Tagged Customer List.xlsx',
    category: 'system',
  },
  {
    id: 'metabase_dnd',
    displayKey: 'metabase_DND',
    pathKey: 'metabase_DND',
    label: 'Metabase DND List',
    defaultSourceHint: 'metabase dnd list.xlsx',
    category: 'system',
  },
  {
    id: 'manual_exclude_xlsx',
    displayKey: 'manual_exclude_xlsx',
    pathKey: 'manual_exclude_xlsx',
    label: 'Manual Exclude List (Excel)',
    defaultSourceHint: 'Manual Exclude list.xlsx',
    category: 'system',
  },
  {
    id: 'manual_exclude_gsheet',
    displayKey: 'manual_exclude',
    pathKey: 'manual_exclude',
    label: 'Manual Exclude (Google Sheet)',
    defaultSourceHint: 'Google Sheet CSV',
    category: 'system',
  },
  {
    id: 'recent_ordered_customer',
    displayKey: 'recent_ordered_customer',
    pathKey: 'recent_ordered_customer',
    label: 'Recent Ordered Customer',
    defaultSourceHint: 'recent_ordered_customer.xlsx',
    category: 'system',
  },
  {
    id: 'extra_dnd_list_lead',
    displayKey: 'extra_dnd_list_lead',
    pathKey: 'extra_dnd_list_lead',
    label: 'Extra DND List Lead',
    defaultSourceHint: 'extra_dnd_list_lead.xlsx',
    category: 'system',
  },
  {
    id: 'out_of_area',
    displayKey: 'out_of_area',
    pathKey: 'out_of_area',
    label: 'Out Of Area & S Manager Customer',
    defaultSourceHint: 'Out Of Area & S Manager Customer.xlsx',
    category: 'acquisition',
  },
  {
    id: 'ordered_customer',
    displayKey: 'ordered_customer',
    pathKey: 'ordered_customer',
    label: 'Partner Ordered Customer List',
    defaultSourceHint: 'Partner Ordered Customer list.xlsx',
    category: 'acquisition',
  },
  {
    id: 'never_ans_list',
    displayKey: 'never_ans_list',
    pathKey: 'Shift_Wise_Customer_Status_raw',
    label: 'Never Answer (Time_Period = Never_Answer)',
    defaultSourceHint: 'Shift_Wise_Customer_Status_raw.csv',
    category: 'call_details',
  },
  {
    id: 'acquisition_dial',
    displayKey: 'acquisition_dial',
    pathKey: 'previous_month',
    label: 'Acquisition Dial (Sheet1)',
    defaultSourceHint: 'Call_Details_For_TS_Cohort.xlsx',
    category: 'call_details',
  },
  {
    id: 'acquisition_ans',
    displayKey: 'acquisition_ans',
    pathKey: 'previous_month',
    label: 'Acquisition Answer (Sheet2)',
    defaultSourceHint: 'Call_Details_For_TS_Cohort.xlsx',
    category: 'call_details',
  },
  {
    id: 'retention_dial',
    displayKey: 'retention_dial',
    pathKey: 'previous_month',
    label: 'retention_dial (Sheet1)',
    defaultSourceHint: 'Call_Details_For_TS_Cohort.xlsx',
    category: 'call_details',
  },
  {
    id: 'retention_ans',
    displayKey: 'retention_ans',
    pathKey: 'previous_month',
    label: 'retention_ans (Sheet2)',
    defaultSourceHint: 'Call_Details_For_TS_Cohort.xlsx',
    category: 'call_details',
  },
];

export const ALL_BUILT_IN_DND_IDS: DndListId[] = DND_SOURCE_DEFINITIONS.map((d) => d.id);

const RETENTION_DEFAULT_DND: MsisdnListId[] = [
  'metabase_dnd',
  'kam',
  'manual_exclude_xlsx',
  'manual_exclude_gsheet',
  'recent_ordered_customer',
  'retention_dial',
  'retention_ans',
];

const ZERO_SERVED_DEFAULT_DND: MsisdnListId[] = [
  'metabase_dnd',
  'kam',
  'manual_exclude_xlsx',
  'manual_exclude_gsheet',
  'recent_ordered_customer',
  'acquisition_dial',
  'acquisition_ans',
];

const ACQUISITION_DEFAULT_DND: MsisdnListId[] = [
  'metabase_dnd',
  'kam',
  'manual_exclude_xlsx',
  'manual_exclude_gsheet',
  'recent_ordered_customer',
  'out_of_area',
  'ordered_customer',
  'extra_dnd_list_lead',
  'acquisition_dial',
  'acquisition_ans',
];

export const INITIAL_DEFAULT_DND_MAPPINGS: LeadDndMappingMap = {
  retention_lead: [...RETENTION_DEFAULT_DND],
  zero_served_lead: [...ZERO_SERVED_DEFAULT_DND],
  new_reg_lead: [...ACQUISITION_DEFAULT_DND, 'internal_cold'],
  info_call_lead: [...ACQUISITION_DEFAULT_DND],
  internal_aqn_lead: [...ACQUISITION_DEFAULT_DND],
  external_aqn_lead: [...ACQUISITION_DEFAULT_DND],
  unlvr_lead: [...ACQUISITION_DEFAULT_DND],
  ib_called_non_ordered_lead: [...ACQUISITION_DEFAULT_DND],
  plus_80_sec_lead: [...ACQUISITION_DEFAULT_DND],
};

// [PERSISTED_DND_MAPPINGS_START]
export const DEFAULT_DND_MAPPINGS: LeadDndMappingMap = {
  "retention_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "retention_dial",
    "retention_ans"
  ],
  "zero_served_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "acquisition_dial",
    "acquisition_ans"
  ],
  "new_reg_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans",
    "internal_cold"
  ],
  "info_call_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans"
  ],
  "internal_aqn_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans"
  ],
  "external_aqn_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans"
  ],
  "unlvr_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans"
  ],
  "ib_called_non_ordered_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans"
  ],
  "plus_80_sec_lead": [
    "metabase_dnd",
    "kam",
    "manual_exclude_xlsx",
    "manual_exclude_gsheet",
    "recent_ordered_customer",
    "out_of_area",
    "ordered_customer",
    "extra_dnd_list_lead",
    "acquisition_dial",
    "acquisition_ans"
  ]
};
// [PERSISTED_DND_MAPPINGS_END]

// [PERSISTED_CUSTOM_PATHS_START]
export const DEFAULT_CUSTOM_PATHS: CustomPathDefinition[] = [];
// [PERSISTED_CUSTOM_PATHS_END]

// [PERSISTED_SELECTED_LEAD_COUNTS_START]
export const DEFAULT_SELECTED_LEAD_COUNTS: SelectedLeadCountMap = {};
// [PERSISTED_SELECTED_LEAD_COUNTS_END]

// [PERSISTED_FINAL_LEAD_COLUMNS_START]
export const DEFAULT_FINAL_LEAD_COLUMNS: FinalLeadColumnRule[] = [];
// [PERSISTED_FINAL_LEAD_COLUMNS_END]

// [PERSISTED_LIST_COLUMN_MAPPINGS_START]
export const DEFAULT_LIST_COLUMN_MAPPINGS: ListColumnMappingMap = {};
// [PERSISTED_LIST_COLUMN_MAPPINGS_END]

// [PERSISTED_CALL_FILTERS_START]
export const DEFAULT_CALL_DETAILS_FILTERS: CallDetailsFilterConfig | null = null;
// [PERSISTED_CALL_FILTERS_END]

export function canonicalizeDndId(raw: string): MsisdnListId {
  const clean = raw.trim();
  const lower = clean.toLowerCase();
  if (!lower) return clean;
  if (lower === 'metabase_dnd') return 'metabase_dnd';
  if (lower === 'manual_exclude' || lower === 'manual_exclude_gsheet') {
    return 'manual_exclude_gsheet';
  }
  if (lower === 'partner_ordered' || lower === 'ordered_customer') {
    return 'ordered_customer';
  }
  if (lower === 'internal_cold_raw' || lower === 'internal_cold') {
    return 'internal_cold';
  }
  if (lower === 'external_cold_main_raw' || lower === 'external_cold') {
    return 'external_cold';
  }
  if (lower === 'never_ans_list') {
    return 'never_ans_list';
  }
  const builtIn = DND_SOURCE_DEFINITIONS.find(
    (d) => d.id.toLowerCase() === lower || d.displayKey.toLowerCase() === lower
  );
  if (builtIn) return builtIn.id;
  return clean;
}


