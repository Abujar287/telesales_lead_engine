import { PathFieldDefinition, PathKey, PathMap, SegmentDefinition } from '../types';

export const SEGMENTS: SegmentDefinition[] = [
  {
    id: 'retention_raw',
    order: 1,
    title: 'Segment 1: Retention Lead Raw File',
    shortLabel: 'Retention',
    tabLabel: 'Retention Raw',
    description: '1 Local File',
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
];

export const PATH_DEFINITIONS: PathFieldDefinition[] = [
  // Segment 1: Retention Lead Raw File (1 Local File)
  {
    key: 'main_cohort',
    segment: 'retention_raw',
    fileType: 'XLSX',
    label: 'Main Cohort',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Main Cohort.xlsx',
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
];

export const LOCAL_PATH_DEFINITIONS = PATH_DEFINITIONS.filter(
  (d) => d.fileType !== 'GOOGLE SHEET - AUTO'
);

export const AUTO_PATH_DEFINITIONS = PATH_DEFINITIONS.filter(
  (d) => d.fileType === 'GOOGLE SHEET - AUTO'
);

export const DEFAULT_PATHS: PathMap = PATH_DEFINITIONS.reduce((acc, def) => {
  acc[def.key] = def.defaultPath;
  return acc;
}, {} as PathMap);

export const ALL_PATH_KEYS: PathKey[] = PATH_DEFINITIONS.map((d) => d.key);

export const LOCAL_STORAGE_PATHS_KEY = 'telesales_lead_engine_paths_v1';
export const LOCAL_STORAGE_COLUMN_MAPPINGS_KEY = 'telesales_lead_engine_col_mappings_v1';
export const LOCAL_STORAGE_RECENT_FOLDERS_KEY = 'telesales_lead_engine_recent_folders_v1';
export const LOCAL_STORAGE_DND_MAPPINGS_KEY = 'telesales_lead_engine_dnd_mappings_v1';

export const DEFAULT_RECENT_FOLDERS: string[] = [
  'H:/My Drive/Python/Telesales_Lead',
  'H:/My Drive/Python/Telesales_Lead/Extra_File',
];
