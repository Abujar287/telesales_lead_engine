export const PHONE_COLUMN_PATTERN =
  /^(phone|mobile|contact|number|msisdn|tel|cell|phone_no|mobile_no|contact_no|phone_number|mobile_number|customer_phone|customer_number)$/i;
export const PHONE_FUZZY_PATTERN = /(phone|mobile|contact|msisdn|number)/i;
export const DATE_COL_EXACT =
  /^(call_date|called_date|date|created_at|call_time|timestamp|call_dt|dt|dial_date|dialed_date|answer_date|answered_date|last_call_date|activity_date|calling_date|date_time|datetime|call_datetime|dial_time|answer_time|dialed_at|answered_at|called_at)$/i;
export const DATE_COL_FUZZY = /(date|time|timestamp|created|(?:^|_)dt(?:$|_))/i;
const DATE_NON_CALENDAR_COL = /(status|duration|sec|secs|second|seconds|min|mins|minute|minutes|count|cnt|id|agent|name|remark|remarks|note)/i;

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
  const mm = month < 10 ? `0${month}` : String(month);
  const dd = day < 10 ? `0${day}` : String(day);
  return `${year}-${mm}-${dd}`;
}

export function createDateParserWithCache(
  preferDmy = false
): (rawVal: string) => string | null {
  const cache = new Map<string, string | null>();

  return (rawVal: string): string | null => {
    const s = rawVal.trim();
    if (!s) return null;

    const hit = cache.get(s);
    if (hit !== undefined) return hit;

    const parsed = parseCellDateToIsoRaw(s, preferDmy);
    if (cache.size < 16384) {
      cache.set(s, parsed);
    }
    return parsed;
  };
}

function parseCellDateToIsoRaw(s: string, preferDmy = false): string | null {
  // 1. ISO YYYY-MM-DD or YYYY/MM/DD (optionally followed by time)
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    return toIsoDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // 2. Excel serial date number (approx 2000-2099)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 36526 && serial <= 73050) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const d = new Date(utcMs);
      return toIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
  }

  // Reject pure numbers (e.g. durations, counts, IDs) before Date.parse,
  // because V8 Date.parse("1")..Date.parse("12") returns year-2001 dates.
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return null;
  }

  // Reject pure time-of-day strings (HH:MM or HH:MM:SS) with no calendar date
  if (/^\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[ap]m)?$/i.test(s)) {
    return null;
  }

  // 3. DD-MMM-YYYY or DD-MMM-YY (e.g. 25-Nov-2026 or 25 Nov 26)
  const monMatch = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2,4})(?:\s.*)?$/.exec(s);
  if (monMatch) {
    const day = Number(monMatch[1]);
    const monKey = monMatch[2].slice(0, 3).toLowerCase();
    const month = MONTH_ABBR[monKey];
    let year = Number(monMatch[3]);
    if (year < 100) year += 2000;
    if (month) return toIsoDateParts(year, month, day);
  }

  // 4. Slash/dash numeric dates: DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY, M/D/YY
  const slashMatch = /^(\d{1,2})([-/])(\d{1,2})\2(\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const sep = slashMatch[2];
    const b = Number(slashMatch[3]);
    const yearStr = slashMatch[4];
    let year = Number(yearStr);
    if (year < 100) year += 2000;
    if (a > 12) {
      return toIsoDateParts(year, b, a);
    }
    if (b > 12) {
      return toIsoDateParts(year, a, b);
    }
    if (preferDmy || (sep === '-' && yearStr.length === 4)) {
      return toIsoDateParts(year, b, a) ?? toIsoDateParts(year, a, b);
    }
    return toIsoDateParts(year, a, b) ?? toIsoDateParts(year, b, a);
  }

  // 5. Fallback Date.parse only for strings containing month letters or date separators
  if (/(?:[A-Za-z]{3}|[-/])/.test(s)) {
    const ts = Date.parse(s);
    if (!Number.isNaN(ts)) {
      const d = new Date(ts);
      const hasExplicitTz = /(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})\s*$/i.test(s);
      if (hasExplicitTz) {
        return toIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
      return toIsoDateParts(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
  }
  return null;
}

export function inferDateOrderFromTuples(
  columns: string[],
  rowTuples: string[][],
  dateColIdx: number
): boolean {
  if (dateColIdx < 0 || dateColIdx >= columns.length || rowTuples.length === 0) {
    return false;
  }
  const sampleLen = Math.min(rowTuples.length, 2000);
  let dmyEvidence = 0;
  let mdyEvidence = 0;
  let dash4YearHits = 0;
  const ambiguousFourYearSamples: Array<{ a: number; b: number; year: number }> = [];

  for (let i = 0; i < sampleLen; i++) {
    const raw = (rowTuples[i]?.[dateColIdx] || '').trim();
    if (!raw) continue;
    const m = /^(\d{1,2})([-/])(\d{1,2})\2(\d{2,4})(?:[T\s].*)?$/.exec(raw);
    if (!m) continue;
    const a = Number(m[1]);
    const sep = m[2];
    const b = Number(m[3]);
    const yearStr = m[4];
    let year = Number(yearStr);
    if (year < 100) year += 2000;

    if (a > 12 && b >= 1 && b <= 12) {
      dmyEvidence++;
    } else if (b > 12 && a >= 1 && a <= 12) {
      mdyEvidence++;
    } else if (a >= 1 && a <= 12 && b >= 1 && b <= 12) {
      if (sep === '-' && yearStr.length === 4) dash4YearHits++;
      if (yearStr.length === 4 && ambiguousFourYearSamples.length < 100) {
        ambiguousFourYearSamples.push({ a, b, year });
      }
    }
  }

  if (dmyEvidence > mdyEvidence) return true;
  if (mdyEvidence > dmyEvidence) return false;
  if (dash4YearHits > 0) return true;

  if (ambiguousFourYearSamples.length > 0) {
    const now = new Date();
    const todayPlus7 = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 7
    );
    const maxIso = `${todayPlus7.getFullYear()}-${String(todayPlus7.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(todayPlus7.getDate()).padStart(2, '0')}`;
    let dmyValidPast = 0;
    let mdyValidPast = 0;
    for (const s of ambiguousFourYearSamples) {
      const dmyIso = toIsoDateParts(s.year, s.b, s.a);
      const mdyIso = toIsoDateParts(s.year, s.a, s.b);
      if (dmyIso && dmyIso <= maxIso) dmyValidPast++;
      if (mdyIso && mdyIso <= maxIso) mdyValidPast++;
    }
    if (dmyValidPast > mdyValidPast) return true;
    if (mdyValidPast > dmyValidPast) return false;
  }

  return false;
}

export function parseCellDateToIso(rawVal: string, preferDmy = false): string | null {
  const s = (rawVal || '').trim();
  if (!s) return null;
  return parseCellDateToIsoRaw(s, preferDmy);
}

function isValidBdOpDigit(ch: number): boolean {
  // '3'..'9' -> prefixes 13, 14, 15, 16, 17, 18, 19
  return ch >= 51 && ch <= 57;
}

/**
 * Fast char-code BD MSISDN normalizer.
 * Only accepts valid Bangladesh mobile prefixes (013..019 / 13..19 -> 11-digit "01[3-9]XXXXXXXX").
 */
export function normalizeMsisdn11(rawVal: string): string {
  if (!rawVal) return '';
  const len = rawVal.length;

  // Fast path for already clean 11-digit "01[3-9]XXXXXXXX"
  if (
    len === 11 &&
    rawVal.charCodeAt(0) === 48 &&
    rawVal.charCodeAt(1) === 49 &&
    isValidBdOpDigit(rawVal.charCodeAt(2))
  ) {
    let allDigits = true;
    for (let i = 3; i < 11; i++) {
      const ch = rawVal.charCodeAt(i);
      if (ch < 48 || ch > 57) {
        allDigits = false;
        break;
      }
    }
    if (allDigits) return rawVal;
  }

  let end = len;
  while (end > 0 && rawVal.charCodeAt(end - 1) <= 32) end--;
  let start = 0;
  while (start < end && rawVal.charCodeAt(start) <= 32) start++;
  if (start >= end) return '';

  // Strip trailing ".0", ".00", etc. (common from Excel float cells)
  let zeroTailEnd = end;
  while (zeroTailEnd > start && rawVal.charCodeAt(zeroTailEnd - 1) === 48) {
    zeroTailEnd--;
  }
  if (zeroTailEnd > start && zeroTailEnd < end && rawVal.charCodeAt(zeroTailEnd - 1) === 46) {
    end = zeroTailEnd - 1;
  }

  let digits = '';
  for (let i = start; i < end; i++) {
    const ch = rawVal.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      digits += rawVal[i];
    }
  }

  const dLen = digits.length;
  if (dLen === 0) return '';
  if (
    dLen === 11 &&
    digits.charCodeAt(0) === 48 &&
    digits.charCodeAt(1) === 49 &&
    isValidBdOpDigit(digits.charCodeAt(2))
  ) {
    return digits;
  }
  if (
    dLen === 10 &&
    digits.charCodeAt(0) === 49 &&
    isValidBdOpDigit(digits.charCodeAt(1))
  ) {
    return '0' + digits;
  }
  if (
    dLen === 13 &&
    digits.startsWith('8801') &&
    isValidBdOpDigit(digits.charCodeAt(4))
  ) {
    return '0' + digits.slice(3);
  }
  if (
    dLen === 15 &&
    digits.startsWith('008801') &&
    isValidBdOpDigit(digits.charCodeAt(6))
  ) {
    return '0' + digits.slice(5);
  }
  if (
    dLen === 14 &&
    digits.startsWith('88001') &&
    isValidBdOpDigit(digits.charCodeAt(5))
  ) {
    return '0' + digits.slice(4);
  }
  if (
    dLen === 12 &&
    digits.startsWith('881') &&
    isValidBdOpDigit(digits.charCodeAt(3))
  ) {
    return '0' + digits.slice(2);
  }
  return '';
}

function countValidMsisdnHitsInTuples(
  colIdx: number,
  rowTuples: string[][],
  sampleLen: number
): number {
  let hits = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (normalizeMsisdn11(rowTuples[i]?.[colIdx] || '')) hits++;
  }
  return hits;
}

export function detectPhoneColumnFromTuples(
  columns: string[],
  rowTuples: string[][]
): number {
  if (columns.length === 0) return -1;
  const sampleLen = Math.min(rowTuples.length, 500);

  const exactIndices: number[] = [];
  const fuzzyIndices: number[] = [];
  for (let c = 0; c < columns.length; c++) {
    const trimmed = columns[c].trim();
    if (PHONE_COLUMN_PATTERN.test(trimmed)) exactIndices.push(c);
    else if (PHONE_FUZZY_PATTERN.test(trimmed)) fuzzyIndices.push(c);
  }

  if (exactIndices.length === 1) {
    if (sampleLen === 0 || countValidMsisdnHitsInTuples(exactIndices[0], rowTuples, sampleLen) > 0) {
      return exactIndices[0];
    }
  } else if (exactIndices.length > 1) {
    let bestIdx = exactIndices[0];
    let bestHits = -1;
    for (const c of exactIndices) {
      const hits = countValidMsisdnHitsInTuples(c, rowTuples, sampleLen);
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = c;
      }
    }
    if (bestHits > 0 || sampleLen === 0) return bestIdx;
  }

  if (fuzzyIndices.length > 0) {
    let bestIdx = fuzzyIndices[0];
    let bestHits = -1;
    for (const c of fuzzyIndices) {
      const hits = countValidMsisdnHitsInTuples(c, rowTuples, sampleLen);
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = c;
      }
    }
    if (bestHits > 0 || sampleLen === 0) return bestIdx;
  }

  const deepSampleLen = Math.min(rowTuples.length, 2000);
  let bestIdx = 0;
  let bestScore = -1;
  for (let c = 0; c < columns.length; c++) {
    const hits = countValidMsisdnHitsInTuples(c, rowTuples, deepSampleLen);
    if (hits > bestScore) {
      bestScore = hits;
      bestIdx = c;
    }
  }
  if (bestScore > 0) return bestIdx;

  return exactIndices[0] ?? fuzzyIndices[0] ?? 0;
}

/**
 * Like detectPhoneColumnFromTuples, but returns -1 when neither phone column headers
 * exist nor any sampled column contains valid 01[3-9] MSISDN numbers.
 */
export function detectStrictPhoneColumnFromTuples(
  columns: string[],
  rowTuples: string[][]
): number {
  if (columns.length === 0) return -1;
  const sampleLen = Math.min(rowTuples.length, 500);

  const exactIndices: number[] = [];
  const fuzzyIndices: number[] = [];
  for (let c = 0; c < columns.length; c++) {
    const trimmed = columns[c].trim();
    if (PHONE_COLUMN_PATTERN.test(trimmed)) exactIndices.push(c);
    else if (PHONE_FUZZY_PATTERN.test(trimmed)) fuzzyIndices.push(c);
  }

  if (exactIndices.length === 1) {
    if (sampleLen === 0 || countValidMsisdnHitsInTuples(exactIndices[0], rowTuples, sampleLen) > 0) {
      return exactIndices[0];
    }
  } else if (exactIndices.length > 1) {
    let bestIdx = exactIndices[0];
    let bestHits = -1;
    for (const c of exactIndices) {
      const hits = countValidMsisdnHitsInTuples(c, rowTuples, sampleLen);
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = c;
      }
    }
    if (bestHits > 0 || sampleLen === 0) return bestIdx;
  }

  if (fuzzyIndices.length > 0) {
    let bestIdx = fuzzyIndices[0];
    let bestHits = -1;
    for (const c of fuzzyIndices) {
      const hits = countValidMsisdnHitsInTuples(c, rowTuples, sampleLen);
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = c;
      }
    }
    if (bestHits > 0 || sampleLen === 0) return bestIdx;
  }

  const deepSampleLen = Math.min(rowTuples.length, 2000);
  let bestIdx = -1;
  let bestScore = 0;
  for (let c = 0; c < columns.length; c++) {
    const hits = countValidMsisdnHitsInTuples(c, rowTuples, deepSampleLen);
    if (hits > bestScore) {
      bestScore = hits;
      bestIdx = c;
    }
  }
  if (bestScore > 0 && bestIdx >= 0) return bestIdx;

  return exactIndices[0] ?? fuzzyIndices[0] ?? -1;
}

export function filterRowTuplesByValidMsisdn(
  columns: string[],
  rowTuples: string[][]
): { rowTuples: string[][]; phoneColIdx: number; droppedCount: number } {
  if (rowTuples.length === 0 || columns.length === 0) {
    return { rowTuples, phoneColIdx: -1, droppedCount: 0 };
  }
  const phoneColIdx = detectStrictPhoneColumnFromTuples(columns, rowTuples);
  if (phoneColIdx < 0) {
    return { rowTuples, phoneColIdx: -1, droppedCount: 0 };
  }
  const filtered: string[][] = [];
  let droppedCount = 0;
  for (let i = 0; i < rowTuples.length; i++) {
    const tuple = rowTuples[i];
    if (normalizeMsisdn11(tuple[phoneColIdx] || '') !== '') {
      filtered.push(tuple);
    } else {
      droppedCount++;
    }
  }
  return {
    rowTuples: droppedCount === 0 ? rowTuples : filtered,
    phoneColIdx,
    droppedCount,
  };
}

function countValidDateHitsInTuples(
  colIdx: number,
  rowTuples: string[][],
  sampleLen: number
): number {
  let hits = 0;
  for (let i = 0; i < sampleLen; i++) {
    const val = rowTuples[i]?.[colIdx] || '';
    if (val && parseCellDateToIso(val)) hits++;
  }
  return hits;
}

export function detectDateColumnFromTuples(
  columns: string[],
  rowTuples: string[][]
): number {
  if (columns.length === 0) return -1;

  const exactIndices: number[] = [];
  const fuzzyIndices: number[] = [];

  for (let c = 0; c < columns.length; c++) {
    const trimmed = columns[c].trim();
    if (!trimmed) continue;
    if (PHONE_COLUMN_PATTERN.test(trimmed) || PHONE_FUZZY_PATTERN.test(trimmed)) {
      continue;
    }
    const norm = trimmed.toLowerCase().replace(/[\s_-]+/g, '_');
    if (DATE_COL_EXACT.test(trimmed) || DATE_COL_EXACT.test(norm)) {
      exactIndices.push(c);
    } else if (
      (DATE_COL_FUZZY.test(trimmed) || DATE_COL_FUZZY.test(norm)) &&
      !DATE_NON_CALENDAR_COL.test(norm)
    ) {
      fuzzyIndices.push(c);
    }
  }

  const deepSampleLen = Math.min(rowTuples.length, 2000);
  if (deepSampleLen === 0) {
    return exactIndices[0] ?? fuzzyIndices[0] ?? -1;
  }

  // Prefer exact date columns that actually contain parseable calendar dates
  if (exactIndices.length > 0) {
    let bestIdx = -1;
    let bestHits = 0;
    for (const c of exactIndices) {
      const hits = countValidDateHitsInTuples(c, rowTuples, deepSampleLen);
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = c;
      }
    }
    if (bestHits > 0 && bestIdx >= 0) return bestIdx;
  }

  // Next prefer fuzzy date columns that actually contain parseable calendar dates
  if (fuzzyIndices.length > 0) {
    let bestIdx = -1;
    let bestHits = 0;
    for (const c of fuzzyIndices) {
      const hits = countValidDateHitsInTuples(c, rowTuples, deepSampleLen);
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = c;
      }
    }
    if (bestHits > 0 && bestIdx >= 0) return bestIdx;
  }

  // Fallback: scan remaining non-phone columns (require at least 1 valid date hit)
  const sampleLen = Math.min(rowTuples.length, 500);
  let bestIdx = -1;
  let bestHits = 0;
  for (let c = 0; c < columns.length; c++) {
    const trimmed = columns[c].trim();
    if (PHONE_COLUMN_PATTERN.test(trimmed) || PHONE_FUZZY_PATTERN.test(trimmed)) continue;
    const hits = countValidDateHitsInTuples(c, rowTuples, sampleLen);
    if (hits > bestHits) {
      bestHits = hits;
      bestIdx = c;
    }
  }
  return bestHits > 0 ? bestIdx : -1;
}

export const RETENTION_CLM_LIST_IDS = [
  'appliance_17_to_21',
  'appliance_22_to_27',
  'ac_17_to_21',
  'ac_22_to_27',
  'cleaning_17_to_21',
  'cleaning_22_to_27',
  'beauty_17_to_21',
  'beauty_22_to_27',
  'shifting_renovation_vehicle_healthcare_17_to_21',
  'shifting_renovation_vehicle_healthcare_22_to_27',
  'other_sbu_lead_17_to_21',
  'other_sbu_lead_22_to_27',
] as const;

export function parseLastServedYear(rawVal: string): number | null {
  const trimmed = (rawVal || '').trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    const yr = Math.floor(num);
    if (yr >= 1900 && yr <= 2100) return yr;
  }
  const match = /\b(19\d{2}|20\d{2})\b/.exec(trimmed);
  if (match) {
    return Number(match[1]);
  }
  return null;
}

export function extractYearFromDateOrYear(rawVal: string): number | null {
  const trimmed = (rawVal || '').trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    const whole = Math.floor(num);
    if (whole >= 1900 && whole <= 2100) return whole;
  }
  const iso = parseCellDateToIso(trimmed);
  if (iso) {
    const yr = Number(iso.slice(0, 4));
    if (Number.isFinite(yr) && yr >= 1900 && yr <= 2100) return yr;
  }
  return parseLastServedYear(trimmed);
}

/**
 * Returns 1..12 matching RETENTION_CLM_LIST_IDS[idx - 1], or 255 if Last_Served_Year is outside 2017..2027.
 */
export function getRetentionClmBucketIndex(mainSbuRaw: string, lastServedYearRaw: string): number {
  const year = parseLastServedYear(lastServedYearRaw);
  if (year === null || year < 2017 || year > 2027) return 255;

  const yearOffset = year >= 2022 ? 1 : 0;
  const sbu = (mainSbuRaw || '').trim().toLowerCase().replace(/\s+/g, ' ');

  if (sbu === 'appliance solution') return 1 + yearOffset;
  if (sbu === 'ac care') return 3 + yearOffset;
  if (sbu === 'cleaning solution') return 5 + yearOffset;
  if (sbu === 'glow by sheba') return 7 + yearOffset;
  if (
    sbu === 'renovation solution' ||
    sbu === 'vehicle solution' ||
    sbu === 'shifting solution' ||
    sbu === 'health and care' ||
    sbu === 'health & care'
  ) {
    return 9 + yearOffset;
  }
  return 11 + yearOffset;
}
