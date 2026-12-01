import { PathFieldDefinition, PathKey, PathMap, SegmentDefinition } from '../types';

export const SEGMENTS: SegmentDefinition[] = [
  {
    id: 'retention_raw',
    order: 1,
    title: 'Segment 1: Retention Lead Raw File',
    tabLabel: 'Retention Raw',
    description: 'Primary retention cohort lead source.',
  },
  {
    id: 'acquisition_raw',
    order: 2,
    title: 'Segment 2: Acquisition Lead Raw File',
    tabLabel: 'Acquisition Raw',
    description: 'Six acquisition intake channels including new registrations, cold calls, and inbound leads.',
  },
  {
    id: 'system_excludes',
    order: 3,
    title: 'Segment 3: System Exclude File',
    tabLabel: 'System Excludes',
    description: 'Global DND, KAM, recent orders, and manual exclusion lists deduplicated across sources.',
  },
  {
    id: 'previous_month',
    order: 4,
    title: 'Segment 4: Telesales Called Customers File',
    tabLabel: 'Previous Month (Dialed / Answered)',
    description: 'Multi-sheet workbook combining Sheet1 (Dialed) and Sheet2 (Answered) with call_status tagging.',
  },
  {
    id: 'acquisition_excludes',
    order: 5,
    title: 'Segment 5: For Acquisition Lead Exclude File',
    tabLabel: 'Acquisition Excludes',
    description: 'Partner ordered customers and out-of-area exclusions applied to acquisition pipelines.',
  },
];

export const PATH_DEFINITIONS: PathFieldDefinition[] = [
  // Segment 1: Retention Lead Raw File
  {
    key: 'main_cohort',
    segment: 'retention_raw',
    fileType: 'XLSX',
    label: 'Main Cohort',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Main Cohort.xlsx',
  },

  // Segment 2: Acquisition Lead Raw File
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
    hint: 'latin1, auto-sep',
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

  // Segment 3: System Exclude File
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
    key: 'manual_exclude',
    segment: 'system_excludes',
    fileType: 'URL',
    label: 'Manual Exclude (Google Sheet CSV)',
    hint: 'Google Sheet CSV Export',
    defaultPath: 'https://docs.google.com/spreadsheets/d/1CHppcj1IU6oI2H35_P74GmJMag70e85lx3mYatAXpUE/export?format=csv',
  },
  {
    key: 'manual_exclude_xlsx',
    segment: 'system_excludes',
    fileType: 'XLSX',
    label: 'Manual Exclude List (Excel)',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Manual Exclude list.xlsx',
  },

  // Segment 4: Telesales Called Customers File
  {
    key: 'previous_month',
    segment: 'previous_month',
    fileType: 'XLSX',
    label: 'Previous Month Call Details',
    hint: 'Sheet1 = Dialed, Sheet2 = Answered',
    defaultPath: 'H:/My Drive/Python/Telesales_Lead/Extra_File/Call_Details_For_TS_Cohort.xlsx',
  },

  // Segment 5: For Acquisition Lead Exclude File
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

export const DEFAULT_PATHS: PathMap = PATH_DEFINITIONS.reduce((acc, def) => {
  acc[def.key] = def.defaultPath;
  return acc;
}, {} as PathMap);

export const ALL_PATH_KEYS: PathKey[] = PATH_DEFINITIONS.map((d) => d.key);

export const LOCAL_STORAGE_PATHS_KEY = 'telesales_lead_engine_paths_v1';
