import ExcelJS from 'exceljs';
import type { CallDetailsFilterConfig, CustomPathDefinition } from '../types';
import { getClientMsisdnListArray } from './clientProcessor';

export interface DndPriorityResult {
  systemDnd: {
    priority1Kam: string[];
    priority2Metabase: string[];
    priority3ManualGsheet: string[];
    priority3ManualXlsx: string[];
    priority3Manual: string[];
    priority4RecentOrdered: string[];
    allUnique: string[];
  };
  acquisitionDnd: {
    acquisitionAns: string[];
    acquisitionDial: string[];
    allUnique: string[];
  };
  retentionDnd: {
    retentionAns: string[];
    retentionDial: string[];
    allUnique: string[];
  };
  acquisitionExtraDnd: {
    orderedCustomer: string[];
    extraDndListLead: string[];
    outOfArea: string[];
    neverAnsList: string[];
    allUnique: string[];
  };
  dayLabels: {
    acquisitionAnsDays: number;
    acquisitionDialDays: number;
    retentionAnsDays: number;
    retentionDialDays: number;
  };
  masterRows: Array<{
    msisdn: string;
    dndStatus: string;
  }>;
}

function appendFilteredUnique(
  source: string[],
  excludeSets: ReadonlyArray<Set<string>>,
  targetBucket: string[],
  ownSet: Set<string>,
  status: string,
  masterRows: Array<{ msisdn: string; dndStatus: string }>
): void {
  for (let i = 0; i < source.length; i++) {
    const norm = source[i].trim();
    if (!norm || ownSet.has(norm)) continue;
    let excluded = false;
    for (let s = 0; s < excludeSets.length; s++) {
      if (excludeSets[s].has(norm)) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;
    ownSet.add(norm);
    targetBucket.push(norm);
    masterRows.push({ msisdn: norm, dndStatus: status });
  }
}

export function computeDndPriority(
  filters: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): DndPriorityResult {
  const getList = (id: string) => getClientMsisdnListArray(id, filters, customPaths);

  const kamArr = getList('kam');
  const metabaseArr = getList('metabase_dnd');
  const manualGsheetRaw = getList('manual_exclude_gsheet');
  const manualGsheetArr =
    manualGsheetRaw.length > 0 ? manualGsheetRaw : getList('manual_exclude');
  const manualXlsxArr = getList('manual_exclude_xlsx');
  const recentOrderedArr = getList('recent_ordered_customer');

  const acqAnsArr = getList('acquisition_ans');
  const acqDialArr = getList('acquisition_dial');
  const retAnsArr = getList('retention_ans');
  const retDialArr = getList('retention_dial');

  const orderedCustArr = getList('ordered_customer');
  const extraDndArr = getList('extra_dnd_list_lead');
  const outOfAreaArr = getList('out_of_area');
  const neverAnsArr = getList('never_ans_list');

  const acqAnsDays = filters.acquisition.acquisition_ans.days;
  const acqDialDays = filters.acquisition.acquisition_dial.days;
  const retAnsDays = filters.retention.answer.days;
  const retDialDays = filters.retention.dial.days;

  const acqAnsStatus = `acquisition_ans(${acqAnsDays} days)`;
  const acqDialStatus = `acquisition_dial(${acqDialDays} days)`;
  const retAnsStatus = `retention_ans(${retAnsDays} days)`;
  const retDialStatus = `retention_dial(${retDialDays} days)`;

  const masterRows: Array<{ msisdn: string; dndStatus: string }> = [];

  // 1. Column A: system_dnd (Priorities 1 to 4)
  const systemSet = new Set<string>();

  const priority1Kam: string[] = [];
  appendFilteredUnique(kamArr, [], priority1Kam, systemSet, 'KAM_Tagged', masterRows);

  const priority2Metabase: string[] = [];
  appendFilteredUnique(metabaseArr, [], priority2Metabase, systemSet, 'Metabase_DND', masterRows);

  const priority3ManualGsheet: string[] = [];
  appendFilteredUnique(
    manualGsheetArr,
    [],
    priority3ManualGsheet,
    systemSet,
    'Manual_Exclude',
    masterRows
  );

  const priority3ManualXlsx: string[] = [];
  appendFilteredUnique(
    manualXlsxArr,
    [],
    priority3ManualXlsx,
    systemSet,
    'Manual_Exclude',
    masterRows
  );

  const priority3Manual = [...priority3ManualGsheet, ...priority3ManualXlsx];

  const priority4RecentOrdered: string[] = [];
  appendFilteredUnique(
    recentOrderedArr,
    [],
    priority4RecentOrdered,
    systemSet,
    'Recent_Orderd',
    masterRows
  );

  const systemAllUnique = [
    ...priority1Kam,
    ...priority2Metabase,
    ...priority3Manual,
    ...priority4RecentOrdered,
  ];

  // 2. Column B: acquisition_dnd (excludes system_dnd 1-4; acquisition_dial also excludes acquisition_ans)
  const acquisitionSet = new Set<string>();

  const acquisitionAns: string[] = [];
  appendFilteredUnique(
    acqAnsArr,
    [systemSet],
    acquisitionAns,
    acquisitionSet,
    acqAnsStatus,
    masterRows
  );

  const acquisitionDial: string[] = [];
  appendFilteredUnique(
    acqDialArr,
    [systemSet],
    acquisitionDial,
    acquisitionSet,
    acqDialStatus,
    masterRows
  );

  const acquisitionAllUnique = [...acquisitionAns, ...acquisitionDial];

  // 3. Column C: retention_dnd (excludes system_dnd 1-4; retention_dial also excludes retention_ans)
  const retentionSet = new Set<string>();

  const retentionAns: string[] = [];
  appendFilteredUnique(
    retAnsArr,
    [systemSet],
    retentionAns,
    retentionSet,
    retAnsStatus,
    masterRows
  );

  const retentionDial: string[] = [];
  appendFilteredUnique(
    retDialArr,
    [systemSet],
    retentionDial,
    retentionSet,
    retDialStatus,
    masterRows
  );

  const retentionAllUnique = [...retentionAns, ...retentionDial];

  // 4. Column D: acquisition_extra_dnd (excludes system_dnd 1-4 and acquisition_dnd, plus prior items in Column D)
  const extraSet = new Set<string>();

  const orderedCustomer: string[] = [];
  appendFilteredUnique(
    orderedCustArr,
    [systemSet, acquisitionSet],
    orderedCustomer,
    extraSet,
    'ordered_customer',
    masterRows
  );

  const extraDndListLead: string[] = [];
  appendFilteredUnique(
    extraDndArr,
    [systemSet, acquisitionSet],
    extraDndListLead,
    extraSet,
    'extra_dnd_list_lead',
    masterRows
  );

  const outOfArea: string[] = [];
  appendFilteredUnique(
    outOfAreaArr,
    [systemSet, acquisitionSet],
    outOfArea,
    extraSet,
    'out_of_area',
    masterRows
  );

  const neverAnsList: string[] = [];
  appendFilteredUnique(
    neverAnsArr,
    [systemSet, acquisitionSet],
    neverAnsList,
    extraSet,
    'never_ans_list',
    masterRows
  );

  const extraAllUnique = [
    ...orderedCustomer,
    ...extraDndListLead,
    ...outOfArea,
    ...neverAnsList,
  ];

  return {
    systemDnd: {
      priority1Kam,
      priority2Metabase,
      priority3ManualGsheet,
      priority3ManualXlsx,
      priority3Manual,
      priority4RecentOrdered,
      allUnique: systemAllUnique,
    },
    acquisitionDnd: {
      acquisitionAns,
      acquisitionDial,
      allUnique: acquisitionAllUnique,
    },
    retentionDnd: {
      retentionAns,
      retentionDial,
      allUnique: retentionAllUnique,
    },
    acquisitionExtraDnd: {
      orderedCustomer,
      extraDndListLead,
      outOfArea,
      neverAnsList,
      allUnique: extraAllUnique,
    },
    dayLabels: {
      acquisitionAnsDays: acqAnsDays,
      acquisitionDialDays: acqDialDays,
      retentionAnsDays: retAnsDays,
      retentionDialDays: retDialDays,
    },
    masterRows,
  };
}

export function populateDndPriorityWorksheet(
  ws: ExcelJS.Worksheet,
  filters: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): void {
  const data = computeDndPriority(filters, customPaths);

  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 1, topLeftCell: 'A2', activeCell: 'A2' }];
  ws.properties.defaultRowHeight = 14.4;

  const colWidths = [22, 22, 22, 24, 4, 18, 28];
  const dataFont: Partial<ExcelJS.Font> = { name: 'Calibri', size: 10.5 };
  const dataAlign: Partial<ExcelJS.Alignment> = {
    horizontal: 'left',
    vertical: 'middle',
    wrapText: false,
  };

  for (let c = 1; c <= 7; c++) {
    const col = ws.getColumn(c);
    col.width = colWidths[c - 1];
    if (c !== 5) {
      col.font = dataFont;
      col.alignment = dataAlign;
    }
  }

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  const headerRow = ws.addRow([
    'system_dnd',
    'acquisition_dnd',
    'retention_dnd',
    'acquisition_extra_dnd',
    '',
    'MSISDN',
    'dnd_status',
  ]);
  headerRow.height = 14.6;

  for (let c = 1; c <= 7; c++) {
    if (c === 5) continue;
    const cell = headerRow.getCell(c);
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF26105B' } };
    cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: false };
    cell.border = thinBorder;
  }

  const colA = data.systemDnd.allUnique;
  const colB = data.acquisitionDnd.allUnique;
  const colC = data.retentionDnd.allUnique;
  const colD = data.acquisitionExtraDnd.allUnique;
  const master = data.masterRows;

  const maxRows = Math.max(colA.length, colB.length, colC.length, colD.length, master.length);

  for (let i = 0; i < maxRows; i++) {
    const m = master[i];
    const row = ws.addRow([
      colA[i] ?? '',
      colB[i] ?? '',
      colC[i] ?? '',
      colD[i] ?? '',
      '',
      m ? m.msisdn : '',
      m ? m.dndStatus : '',
    ]);
    row.height = 14.4;
    for (let c = 1; c <= 7; c++) {
      if (c === 5) continue;
      const cell = row.getCell(c);
      if (cell.value !== '' && cell.value !== null && cell.value !== undefined) {
        cell.border = thinBorder;
      }
    }
  }
}

export async function exportDndPriorityToXlsx(
  filters: CallDetailsFilterConfig,
  customPaths: CustomPathDefinition[] = []
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Telesales Lead Engine';
  workbook.created = new Date();

  const ws = workbook.addWorksheet('DND Priority');
  populateDndPriorityWorksheet(ws, filters, customPaths);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `DND_Priority_Report_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
