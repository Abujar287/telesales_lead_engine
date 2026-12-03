import type { CallDetailsFilterConfig } from '../types';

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

export function formatMsisdnRight10(raw: string): string {
  const len = raw.length;
  if (len === 11) {
    let allDigits = true;
    for (let i = 0; i < 11; i++) {
      const ch = raw.charCodeAt(i);
      if (ch < 48 || ch > 57) {
        allDigits = false;
        break;
      }
    }
    if (allDigits) return raw.slice(1);
  } else if (len === 10) {
    let allDigits = true;
    for (let i = 0; i < 10; i++) {
      const ch = raw.charCodeAt(i);
      if (ch < 48 || ch > 57) {
        allDigits = false;
        break;
      }
    }
    if (allDigits) return raw;
  }

  const trimmed = raw.trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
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
    const msisdn10 = formatMsisdnRight10(source[i]);
    if (!msisdn10 || ownSet.has(msisdn10)) continue;
    let excluded = false;
    for (let s = 0; s < excludeSets.length; s++) {
      if (excludeSets[s].has(msisdn10)) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;
    ownSet.add(msisdn10);
    targetBucket.push(msisdn10);
    masterRows.push({ msisdn: msisdn10, dndStatus: status });
  }
}

export function computeDndPriorityWithGetter(
  getList: (id: string) => string[],
  filters?: CallDetailsFilterConfig
): DndPriorityResult {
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

  const acqAnsDays = filters?.acquisition.acquisition_ans.days ?? 30;
  const acqDialDays = filters?.acquisition.acquisition_dial.days ?? 14;
  const retAnsDays = filters?.retention.retention_ans.days ?? 45;
  const retDialDays = filters?.retention.retention_dial.days ?? 7;

  const acqAnsStatus = `acquisition_ans(${acqAnsDays} days)`;
  const acqDialStatus = `acquisition_dial(${acqDialDays} days)`;
  const retAnsStatus = `retention_ans(${retAnsDays} days)`;
  const retDialStatus = `retention_dial(${retDialDays} days)`;

  const masterRows: Array<{ msisdn: string; dndStatus: string }> = [];

  // 1. system_dnd (Priorities 1 to 4)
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

  // 2. acquisition_dnd (excludes system_dnd 1-4; acquisition_dial also excludes acquisition_ans)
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

  // 3. retention_dnd (excludes system_dnd 1-4; retention_dial also excludes retention_ans)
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

  // 4. acquisition_extra_dnd (excludes system_dnd 1-4 and acquisition_dnd, plus prior items in acquisition_extra_dnd)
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

function escapeCsvField(val: string): string {
  if (!val) return '';
  if (val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function exportDndPriorityDataToCsv(data: DndPriorityResult): void {
  const colA = data.systemDnd.allUnique;
  const colB = data.acquisitionDnd.allUnique;
  const colC = data.retentionDnd.allUnique;
  const colD = data.acquisitionExtraDnd.allUnique;
  const master = data.masterRows;

  const maxRows = Math.max(colA.length, colB.length, colC.length, colD.length, master.length);
  const acqHeader = `acquisition_dnd [${data.dayLabels.acquisitionDialDays}D & ${data.dayLabels.acquisitionAnsDays}D]`;
  const retHeader = `retention_dnd [${data.dayLabels.retentionDialDays}D & ${data.dayLabels.retentionAnsDays}D]`;
  const chunks: string[] = [
    `system_dnd,${acqHeader},${retHeader},acquisition_extra_dnd,,MSISDN,dnd_status\r\n`,
  ];

  const CHUNK_SIZE = 10000;
  let lines: string[] = [];
  for (let i = 0; i < maxRows; i++) {
    const a = colA[i] ?? '';
    const b = colB[i] ?? '';
    const c = colC[i] ?? '';
    const d = colD[i] ?? '';
    const m = master[i];
    const f = m ? m.msisdn : '';
    const g = m ? escapeCsvField(m.dndStatus) : '';
    lines.push(`${a},${b},${c},${d},,${f},${g}`);
    if (lines.length >= CHUNK_SIZE) {
      chunks.push(lines.join('\r\n') + '\r\n');
      lines = [];
    }
  }
  if (lines.length > 0) {
    chunks.push(lines.join('\r\n') + '\r\n');
  }

  const blob = new Blob(chunks, { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `DND_Priority_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup errors
    }
  }, 5000);
}
