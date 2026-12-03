// Streaming browser-native XLSX reader using File.slice(), ZIP Central Directory,
// DecompressionStream('deflate-raw'), and chunked XML parsing.
// Keeps worker memory tiny even for 100MB+ / 1M+ row .xlsx files.

export class StreamingXlsxFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamingXlsxFallbackError';
  }
}

export interface ZipEntryInfo {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ParsedWorkbookMeta {
  date1904: boolean;
  sheets: Array<{ name: string; rId: string; path: string }>;
}

const BUILTIN_DATE_NUMFMT_IDS = new Set<number>([
  14, 15, 16, 17, 18, 19, 20, 21, 22,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47,
  50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

export function decodeXmlEntities(str: string): string {
  if (!str || str.indexOf('&') === -1) return str;
  return str.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (match, ent: string) => {
      switch (ent) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (ent.charCodeAt(0) === 35) {
            const isHex = ent.charCodeAt(1) === 120 || ent.charCodeAt(1) === 88;
            const code = isHex
              ? parseInt(ent.slice(2), 16)
              : parseInt(ent.slice(1), 10);
            if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
              try {
                return String.fromCodePoint(code);
              } catch {
                return match;
              }
            }
          }
          return match;
        }
      }
    }
  );
}

function getXmlAttr(attrs: string, name: string): string | null {
  // Matches standalone attr="val" or attr='val' (supports optional namespace prefix if passed in name)
  let pos = 0;
  const len = attrs.length;
  const nameLen = name.length;
  while (pos < len) {
    // skip whitespace
    while (pos < len && attrs.charCodeAt(pos) <= 32) pos++;
    if (pos >= len) break;

    const keyStart = pos;
    while (pos < len) {
      const ch = attrs.charCodeAt(pos);
      if (ch === 61 || ch <= 32) break; // '=' or whitespace
      pos++;
    }
    const keyEnd = pos;
    while (pos < len && attrs.charCodeAt(pos) <= 32) pos++;
    if (pos >= len || attrs.charCodeAt(pos) !== 61) {
      // attribute without value
      continue;
    }
    pos++; // skip '='
    while (pos < len && attrs.charCodeAt(pos) <= 32) pos++;
    if (pos >= len) break;

    const quote = attrs.charCodeAt(pos);
    let valStart = pos;
    let valEnd = pos;
    if (quote === 34 || quote === 39) {
      pos++;
      valStart = pos;
      const closeIdx = attrs.indexOf(quote === 34 ? '"' : "'", pos);
      valEnd = closeIdx >= 0 ? closeIdx : len;
      pos = closeIdx >= 0 ? closeIdx + 1 : len;
    } else {
      valStart = pos;
      while (pos < len && attrs.charCodeAt(pos) > 32) pos++;
      valEnd = pos;
    }

    if (keyEnd - keyStart === nameLen && attrs.slice(keyStart, keyEnd) === name) {
      return attrs.slice(valStart, valEnd);
    }
  }
  return null;
}

function colRefToZeroBasedIndex(ref: string): number {
  let col = 0;
  for (let i = 0; i < ref.length; i++) {
    const ch = ref.charCodeAt(i);
    if (ch >= 65 && ch <= 90) {
      col = col * 26 + (ch - 64);
    } else if (ch >= 97 && ch <= 122) {
      col = col * 26 + (ch - 96);
    } else {
      break;
    }
  }
  return col > 0 ? col - 1 : -1;
}

function formatExcelSerialDateIso(serial: number, date1904: boolean): string {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958466) return '';
  const floorSerial = Math.floor(serial);
  const fracSeconds = Math.round((serial - floorSerial) * 86400);
  const wholeDays = fracSeconds >= 86400 ? floorSerial + 1 : floorSerial;
  const epochMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(epochMs + wholeDays * 86400000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(day)) return '';
  return `${y}-${m < 10 ? '0' + m : m}-${day < 10 ? '0' + day : day}`;
}

function formatIsoCellDate(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const y = d.getFullYear();
  const mo = d.getMonth() + 1;
  const day = d.getDate();
  return `${y}-${mo < 10 ? '0' + mo : mo}-${day < 10 ? '0' + day : day}`;
}

function isCustomDateFormatCode(formatCode: string): boolean {
  if (!formatCode) return false;
  // Remove quoted literals, bracketed conditions/locales, and escaped chars
  const cleaned = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '')
    .replace(/General/gi, '');
  if (!cleaned) return false;
  return /([yd]|hh?|ss|m(?=[/:-\s]|m)|(?<=[/:-\s]|d|h)m)/i.test(cleaned);
}

function normalizeZipPath(path: string): string {
  const parts = path.replace(/\\/g, '/').replace(/^\/+/, '').split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function detachString(s: string): string {
  const len = s.length;
  if (len <= 12) return s;
  if (len <= 1024) {
    const codes = new Array<number>(len);
    for (let i = 0; i < len; i++) codes[i] = s.charCodeAt(i);
    return String.fromCharCode(...codes);
  }
  let out = '';
  const chunk = 1024;
  for (let start = 0; start < len; start += chunk) {
    const end = Math.min(len, start + chunk);
    const codes = new Array<number>(end - start);
    for (let i = start; i < end; i++) codes[i - start] = s.charCodeAt(i);
    out += String.fromCharCode(...codes);
  }
  return out;
}

function extractInlineOrSharedText(xmlFragment: string): string {
  let clean = xmlFragment;
  if (clean.indexOf('rPh') !== -1) {
    clean = clean.replace(/<(?:\w+:)?rPh\b[^>]*>[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  }
  let out = '';
  let searchFrom = 0;
  while (true) {
    const tOpen = clean.indexOf('<', searchFrom);
    if (tOpen === -1) break;
    if (clean.startsWith('![CDATA[', tOpen + 1)) {
      const cdataEnd = clean.indexOf(']]>', tOpen + 9);
      if (cdataEnd === -1) break;
      out += clean.slice(tOpen + 9, cdataEnd);
      searchFrom = cdataEnd + 3;
      continue;
    }
    // Match <t> or <x:t> or <t ...> or <x:t ...>
    const tagEnd = clean.indexOf('>', tOpen + 1);
    if (tagEnd === -1) break;
    const tagBody = clean.slice(tOpen + 1, tagEnd);
    const spaceIdx = tagBody.search(/[\s/]/);
    const rawTagName = spaceIdx >= 0 ? tagBody.slice(0, spaceIdx) : tagBody;
    const colonIdx = rawTagName.indexOf(':');
    const localName = colonIdx >= 0 ? rawTagName.slice(colonIdx + 1) : rawTagName;

    if (localName === 't') {
      if (tagBody.endsWith('/')) {
        searchFrom = tagEnd + 1;
        continue;
      }
      // Find matching close </t> or </prefix:t>
      const closePrefix = colonIdx >= 0 ? `</${rawTagName}>` : '</t>';
      let closeIdx = clean.indexOf(closePrefix, tagEnd + 1);
      if (closeIdx === -1 && colonIdx >= 0) {
        closeIdx = clean.indexOf('</t>', tagEnd + 1);
      }
      if (closeIdx === -1) break;
      const inner = clean.slice(tagEnd + 1, closeIdx);
      if (inner.indexOf('<![CDATA[') !== -1) {
        out += inner.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
      } else {
        out += inner;
      }
      searchFrom = closeIdx + closePrefix.length;
    } else {
      searchFrom = tagEnd + 1;
    }
  }
  return detachString(decodeXmlEntities(out).trim());
}

export class StreamingZipReader {
  private readonly file: Blob;
  private readonly exactEntries = new Map<string, ZipEntryInfo>();
  private readonly lowerEntries = new Map<string, ZipEntryInfo>();

  private constructor(file: Blob, entries: ZipEntryInfo[]) {
    this.file = file;
    for (const e of entries) {
      const norm = normalizeZipPath(e.name);
      const item = { ...e, name: norm };
      this.exactEntries.set(norm, item);
      this.lowerEntries.set(norm.toLowerCase(), item);
    }
  }

  static async open(file: Blob): Promise<StreamingZipReader> {
    if (file.size < 22) {
      throw new StreamingXlsxFallbackError('File too small to be an XLSX ZIP archive');
    }

    // Verify local file header signature (PK\x03\x04)
    const sigBuf = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (
      sigBuf[0] !== 0x50 ||
      sigBuf[1] !== 0x4b ||
      sigBuf[2] !== 0x03 ||
      sigBuf[3] !== 0x04
    ) {
      throw new StreamingXlsxFallbackError('Not a standard ZIP/XLSX binary signature');
    }

    if (typeof DecompressionStream === 'undefined') {
      throw new StreamingXlsxFallbackError('DecompressionStream unavailable in worker');
    }

    // Read tail to locate End of Central Directory (EOCD: 0x06054b50)
    const tailLen = Math.min(file.size, 65536 + 22);
    const tailStart = file.size - tailLen;
    const tailBytes = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
    const tailView = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength);

    let eocdOffsetInTail = -1;
    for (let i = tailBytes.length - 22; i >= 0; i--) {
      if (tailView.getUint32(i, true) === 0x06054b50) {
        const commentLen = tailView.getUint16(i + 20, true);
        if (i + 22 + commentLen === tailBytes.length) {
          eocdOffsetInTail = i;
          break;
        }
        if (eocdOffsetInTail < 0) eocdOffsetInTail = i;
      }
    }

    if (eocdOffsetInTail < 0) {
      throw new StreamingXlsxFallbackError('ZIP End of Central Directory not found');
    }

    let cdSize = tailView.getUint32(eocdOffsetInTail + 12, true);
    let cdOffset = tailView.getUint32(eocdOffsetInTail + 16, true);

    // Check ZIP64 EOCD Locator (0x07064b50) 20 bytes prior to EOCD (or nearby if trailing metadata exists)
    let locIdx = -1;
    if (eocdOffsetInTail >= 20 && tailView.getUint32(eocdOffsetInTail - 20, true) === 0x07064b50) {
      locIdx = eocdOffsetInTail - 20;
    } else if (cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const scanFloor = Math.max(0, eocdOffsetInTail - 64);
      for (let j = eocdOffsetInTail - 20; j >= scanFloor; j--) {
        if (tailView.getUint32(j, true) === 0x07064b50) {
          locIdx = j;
          break;
        }
      }
    }
    if (locIdx >= 0) {
      const zip64EocdOffset = Number(tailView.getBigUint64(locIdx + 8, true));
      if (Number.isFinite(zip64EocdOffset) && zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= file.size) {
        const z64Buf = await file.slice(zip64EocdOffset, zip64EocdOffset + 56).arrayBuffer();
        const z64View = new DataView(z64Buf);
        if (z64View.getUint32(0, true) === 0x06064b50) {
          cdSize = Number(z64View.getBigUint64(40, true));
          cdOffset = Number(z64View.getBigUint64(48, true));
        }
      }
    }

    if (
      !Number.isFinite(cdOffset) ||
      !Number.isFinite(cdSize) ||
      cdOffset < 0 ||
      cdOffset + cdSize > file.size
    ) {
      throw new StreamingXlsxFallbackError('Invalid ZIP Central Directory bounds');
    }

    const cdBytes = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
    const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
    const nameDecoder = new TextDecoder('utf-8');

    const entries: ZipEntryInfo[] = [];
    let pos = 0;
    while (pos + 46 <= cdBytes.length) {
      if (cdView.getUint32(pos, true) !== 0x02014b50) break;

      const method = cdView.getUint16(pos + 10, true);
      let compressedSize = cdView.getUint32(pos + 20, true);
      let uncompressedSize = cdView.getUint32(pos + 24, true);
      const fileNameLen = cdView.getUint16(pos + 28, true);
      const extraLen = cdView.getUint16(pos + 30, true);
      const commentLen = cdView.getUint16(pos + 32, true);
      let localHeaderOffset = cdView.getUint32(pos + 42, true);

      const nameStart = pos + 46;
      const nameEnd = nameStart + fileNameLen;
      if (nameEnd > cdBytes.length) break;

      const name = nameDecoder.decode(cdBytes.subarray(nameStart, nameEnd));
      const extraStart = nameEnd;
      const extraEnd = Math.min(cdBytes.length, extraStart + extraLen);

      // Parse ZIP64 extra field if needed
      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff
      ) {
        let ep = extraStart;
        while (ep + 4 <= extraEnd) {
          const headerId = cdView.getUint16(ep, true);
          const dataSize = cdView.getUint16(ep + 2, true);
          if (headerId === 0x0001) {
            let zp = ep + 4;
            const zEnd = Math.min(extraEnd, zp + dataSize);
            if (uncompressedSize === 0xffffffff && zp + 8 <= zEnd) {
              uncompressedSize = Number(cdView.getBigUint64(zp, true));
              zp += 8;
            }
            if (compressedSize === 0xffffffff && zp + 8 <= zEnd) {
              compressedSize = Number(cdView.getBigUint64(zp, true));
              zp += 8;
            }
            if (localHeaderOffset === 0xffffffff && zp + 8 <= zEnd) {
              localHeaderOffset = Number(cdView.getBigUint64(zp, true));
            }
            break;
          }
          ep += 4 + dataSize;
        }
      }

      entries.push({
        name,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });

      pos = extraEnd + commentLen;
    }

    if (entries.length === 0) {
      throw new StreamingXlsxFallbackError('Empty ZIP Central Directory');
    }

    return new StreamingZipReader(file, entries);
  }

  getEntry(path: string): ZipEntryInfo | undefined {
    const norm = normalizeZipPath(path);
    return this.exactEntries.get(norm) ?? this.lowerEntries.get(norm.toLowerCase());
  }

  async openEntryDecompressedStream(entry: ZipEntryInfo): Promise<ReadableStream<Uint8Array>> {
    if (entry.method !== 0 && entry.method !== 8) {
      throw new StreamingXlsxFallbackError(
        `Unsupported ZIP compression method ${entry.method} for ${entry.name}`
      );
    }

    const lhBuf = await this.file
      .slice(entry.localHeaderOffset, entry.localHeaderOffset + 30)
      .arrayBuffer();
    const lhView = new DataView(lhBuf);
    if (lhView.byteLength < 30 || lhView.getUint32(0, true) !== 0x04034b50) {
      throw new StreamingXlsxFallbackError(`Invalid ZIP local header for ${entry.name}`);
    }

    const nameLen = lhView.getUint16(26, true);
    const extraLen = lhView.getUint16(28, true);
    const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > this.file.size) {
      throw new StreamingXlsxFallbackError(`Entry ${entry.name} extends past file EOF`);
    }

    const rawStream = this.file.slice(dataStart, dataEnd).stream();
    if (entry.method === 0) {
      return rawStream;
    }
    const ds = new DecompressionStream('deflate-raw');
    return rawStream.pipeThrough(ds);
  }

  async readEntryText(entry: ZipEntryInfo): Promise<string> {
    const stream = await this.openEntryDecompressedStream(entry);
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8');
    let text = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          text += decoder.decode(value, { stream: true });
        }
      }
      text += decoder.decode();
      return text;
    } finally {
      reader.releaseLock();
    }
  }
}

export async function parseWorkbookMeta(zip: StreamingZipReader): Promise<ParsedWorkbookMeta> {
  const wbEntry = zip.getEntry('xl/workbook.xml');
  if (!wbEntry) {
    throw new StreamingXlsxFallbackError('Missing xl/workbook.xml');
  }
  const wbXml = await zip.readEntryText(wbEntry);

  let date1904 = false;
  const wbPrMatch = /<(?:\w+:)?workbookPr\b([^>]*)>/i.exec(wbXml);
  if (wbPrMatch) {
    const d1904Attr = getXmlAttr(wbPrMatch[1], 'date1904');
    if (d1904Attr === '1' || d1904Attr?.toLowerCase() === 'true') {
      date1904 = true;
    }
  }

  const relsEntry = zip.getEntry('xl/_rels/workbook.xml.rels');
  const relMap = new Map<string, string>();
  if (relsEntry) {
    const relsXml = await zip.readEntryText(relsEntry);
    const relRegex = /<(?:\w+:)?Relationship\b([^>]*)\/?>/g;
    let rm: RegExpExecArray | null;
    while ((rm = relRegex.exec(relsXml)) !== null) {
      const attrs = rm[1];
      const id = getXmlAttr(attrs, 'Id');
      const target = getXmlAttr(attrs, 'Target');
      if (id && target) {
        let resolved = target.startsWith('/')
          ? normalizeZipPath(target)
          : normalizeZipPath(`xl/${target}`);
        if (!zip.getEntry(resolved)) {
          const direct = normalizeZipPath(target);
          if (zip.getEntry(direct)) resolved = direct;
        }
        relMap.set(id, resolved);
      }
    }
  }

  const sheets: Array<{ name: string; rId: string; path: string }> = [];
  const sheetRegex = /<(?:\w+:)?sheet\b([^>]*)\/?>/g;
  let sm: RegExpExecArray | null;
  let idx = 0;
  while ((sm = sheetRegex.exec(wbXml)) !== null) {
    const attrs = sm[1];
    const rawName = getXmlAttr(attrs, 'name') ?? `Sheet${idx + 1}`;
    const name = decodeXmlEntities(rawName);
    const rId = getXmlAttr(attrs, 'r:id') ?? getXmlAttr(attrs, 'id') ?? '';
    let path = (rId && relMap.get(rId)) || `xl/worksheets/sheet${idx + 1}.xml`;
    if (!zip.getEntry(path) && zip.getEntry(`xl/worksheets/sheet${idx + 1}.xml`)) {
      path = `xl/worksheets/sheet${idx + 1}.xml`;
    }
    sheets.push({ name, rId, path });
    idx++;
  }

  if (sheets.length === 0) {
    throw new StreamingXlsxFallbackError('No worksheets declared in xl/workbook.xml');
  }

  return { date1904, sheets };
}

export async function parseStylesDateMask(zip: StreamingZipReader): Promise<Uint8Array> {
  const stylesEntry = zip.getEntry('xl/styles.xml');
  if (!stylesEntry) return new Uint8Array(0);
  const xml = await zip.readEntryText(stylesEntry);

  const customDateIds = new Set<number>();
  let nfPos = 0;
  while (true) {
    const lt = xml.indexOf('<', nfPos);
    if (lt === -1) break;
    const gt = xml.indexOf('>', lt + 1);
    if (gt === -1) break;
    const tag = xml.slice(lt + 1, gt);
    const sp = tag.search(/[\s/]/);
    const full = sp >= 0 ? tag.slice(0, sp) : tag;
    const col = full.indexOf(':');
    const local = col >= 0 ? full.slice(col + 1) : full;
    if (local === 'numFmt' && sp >= 0) {
      const attrs = tag.slice(sp);
      const idStr = getXmlAttr(attrs, 'numFmtId');
      const code = getXmlAttr(attrs, 'formatCode');
      if (idStr && code) {
        const id = parseInt(idStr, 10);
        if (Number.isFinite(id) && isCustomDateFormatCode(decodeXmlEntities(code))) {
          customDateIds.add(id);
        }
      }
    } else if (local === 'cellXfs' && !tag.endsWith('/')) {
      break;
    }
    nfPos = gt + 1;
  }

  const cellXfsOpen = xml.indexOf('cellXfs');
  if (cellXfsOpen === -1) return new Uint8Array(0);
  const cellXfsTagStart = xml.lastIndexOf('<', cellXfsOpen);
  if (cellXfsTagStart === -1) return new Uint8Array(0);
  const cellXfsBodyStart = xml.indexOf('>', cellXfsOpen);
  if (cellXfsBodyStart === -1) return new Uint8Array(0);
  const cellXfsClose = xml.indexOf('cellXfs>', cellXfsBodyStart + 1);
  const scanEnd = cellXfsClose >= 0 ? cellXfsClose : xml.length;

  const flags: number[] = [];
  let xfPos = cellXfsBodyStart + 1;
  while (xfPos < scanEnd) {
    const lt = xml.indexOf('<', xfPos);
    if (lt === -1 || lt >= scanEnd) break;
    const gt = xml.indexOf('>', lt + 1);
    if (gt === -1 || gt >= scanEnd) break;
    const tag = xml.slice(lt + 1, gt);
    const sp = tag.search(/[\s/]/);
    const full = sp >= 0 ? tag.slice(0, sp) : tag;
    const col = full.indexOf(':');
    const local = col >= 0 ? full.slice(col + 1) : full;
    if (local === 'xf') {
      const attrs = sp >= 0 ? tag.slice(sp) : '';
      const numFmtStr = getXmlAttr(attrs, 'numFmtId');
      const numFmtId = numFmtStr ? parseInt(numFmtStr, 10) : 0;
      const isDate =
        BUILTIN_DATE_NUMFMT_IDS.has(numFmtId) || customDateIds.has(numFmtId) ? 1 : 0;
      flags.push(isDate);
      if (!tag.endsWith('/')) {
        const closeTag = col >= 0 ? `</${full}>` : '</xf>';
        const closeIdx = xml.indexOf(closeTag, gt + 1);
        if (closeIdx >= 0 && closeIdx < scanEnd) {
          xfPos = closeIdx + closeTag.length;
          continue;
        }
      }
    }
    xfPos = gt + 1;
  }

  return Uint8Array.from(flags);
}

export async function loadSharedStringsStreaming(
  zip: StreamingZipReader,
  onProgress?: (ratio: number) => void
): Promise<string[]> {
  const ssEntry = zip.getEntry('xl/sharedStrings.xml');
  if (!ssEntry) {
    onProgress?.(1);
    return [];
  }

  const stream = await zip.openEntryDecompressedStream(ssEntry);
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  const strings: string[] = [];

  let buf = '';
  let bytesRead = 0;
  const estTotal = Math.max(1, ssEntry.uncompressedSize || ssEntry.compressedSize * 3);
  let lastReportAt = 0;

  const parseBufferedSi = (isFinal: boolean) => {
    let cursor = 0;
    while (true) {
      // Find <si> or <x:si> or <si ...>
      const ltIdx = buf.indexOf('<', cursor);
      if (ltIdx === -1) {
        if (!isFinal) {
          buf = '';
        }
        return;
      }

      // Check tag starts with si or prefix:si
      const gtIdx = buf.indexOf('>', ltIdx + 1);
      if (gtIdx === -1) {
        buf = buf.slice(ltIdx);
        return;
      }

      const tagInner = buf.slice(ltIdx + 1, gtIdx);
      const spIdx = tagInner.search(/[\s/]/);
      const fullName = spIdx >= 0 ? tagInner.slice(0, spIdx) : tagInner;
      const colIdx = fullName.indexOf(':');
      const localName = colIdx >= 0 ? fullName.slice(colIdx + 1) : fullName;

      if (localName !== 'si') {
        cursor = gtIdx + 1;
        continue;
      }

      if (tagInner.endsWith('/')) {
        strings.push('');
        cursor = gtIdx + 1;
        continue;
      }

      const closeTag = colIdx >= 0 ? `</${fullName}>` : '</si>';
      let closeIdx = buf.indexOf(closeTag, gtIdx + 1);
      if (closeIdx === -1 && colIdx >= 0) {
        closeIdx = buf.indexOf('</si>', gtIdx + 1);
      }
      if (closeIdx === -1) {
        buf = buf.slice(ltIdx);
        return;
      }

      const siInner = buf.slice(gtIdx + 1, closeIdx);
      strings.push(extractInlineOrSharedText(siInner));
      cursor = closeIdx + closeTag.length;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        bytesRead += value.byteLength;
        buf += decoder.decode(value, { stream: true });
        parseBufferedSi(false);

        const now = performance.now();
        if (onProgress && now - lastReportAt >= 50) {
          lastReportAt = now;
          onProgress(Math.min(0.99, bytesRead / estTotal));
        }
      }
    }
    buf += decoder.decode();
    parseBufferedSi(true);
    onProgress?.(1);
    return strings;
  } finally {
    reader.releaseLock();
  }
}

function parseRowXmlCells(
  rowBody: string,
  sharedStrings: string[],
  xfIsDate: Uint8Array,
  date1904: boolean,
  maxColIdx = 2048
): string[] {
  const row: string[] = [];
  let nextCol = 0;
  let pos = 0;
  const len = rowBody.length;

  while (pos < len) {
    const lt = rowBody.indexOf('<', pos);
    if (lt === -1) break;
    const gt = rowBody.indexOf('>', lt + 1);
    if (gt === -1) break;

    const tagInner = rowBody.slice(lt + 1, gt);
    // Quick check for <c or <prefix:c
    const firstSp = tagInner.search(/[\s/]/);
    const fullName = firstSp >= 0 ? tagInner.slice(0, firstSp) : tagInner;
    const colon = fullName.indexOf(':');
    const localName = colon >= 0 ? fullName.slice(colon + 1) : fullName;

    if (localName !== 'c') {
      pos = gt + 1;
      continue;
    }

    const attrsStr = firstSp >= 0 ? tagInner.slice(firstSp) : '';
    const refAttr = getXmlAttr(attrsStr, 'r');
    let colIdx = refAttr ? colRefToZeroBasedIndex(refAttr) : -1;
    if (colIdx < 0) colIdx = nextCol;
    nextCol = colIdx + 1;

    if (tagInner.endsWith('/')) {
      pos = gt + 1;
      continue;
    }

    const closeCellTag = colon >= 0 ? `</${fullName}>` : '</c>';
    let closeCell = rowBody.indexOf(closeCellTag, gt + 1);
    if (closeCell === -1 && colon >= 0) {
      closeCell = rowBody.indexOf('</c>', gt + 1);
    }
    if (closeCell === -1) break;

    pos = closeCell + closeCellTag.length;
    if (colIdx >= maxColIdx) {
      continue;
    }
    const cellInner = rowBody.slice(gt + 1, closeCell);

    const tAttr = getXmlAttr(attrsStr, 't');
    let val = '';

    if (tAttr === 'inlineStr') {
      val = extractInlineOrSharedText(cellInner);
    } else {
      // Find <v>...</v> (or <x:v>...</x:v>)
      let vRaw = '';
      let vCursor = 0;
      while (vCursor < cellInner.length) {
        const vLt = cellInner.indexOf('<', vCursor);
        if (vLt === -1) break;
        const vGt = cellInner.indexOf('>', vLt + 1);
        if (vGt === -1) break;
        const vTag = cellInner.slice(vLt + 1, vGt);
        const vSp = vTag.search(/[\s/]/);
        const vFull = vSp >= 0 ? vTag.slice(0, vSp) : vTag;
        const vColon = vFull.indexOf(':');
        const vLocal = vColon >= 0 ? vFull.slice(vColon + 1) : vFull;
        if (vLocal === 'v' && !vTag.endsWith('/')) {
          const vCloseTag = vColon >= 0 ? `</${vFull}>` : '</v>';
          let vClose = cellInner.indexOf(vCloseTag, vGt + 1);
          if (vClose === -1 && vColon >= 0) {
            vClose = cellInner.indexOf('</v>', vGt + 1);
          }
          if (vClose >= 0) {
            vRaw = cellInner.slice(vGt + 1, vClose);
          }
          break;
        }
        vCursor = vGt + 1;
      }

      if (vRaw !== '') {
        if (tAttr === 's') {
          const idx = parseInt(vRaw, 10);
          val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
        } else if (tAttr === 'str') {
          val = detachString(decodeXmlEntities(vRaw).trim());
        } else if (tAttr === 'b') {
          const b = vRaw.trim();
          val = b === '1' || b.toLowerCase() === 'true' ? 'true' : 'false';
        } else if (tAttr === 'e') {
          val = '';
        } else if (tAttr === 'd') {
          val = formatIsoCellDate(vRaw);
        } else {
          const sAttr = getXmlAttr(attrsStr, 's');
          const styleIdx = sAttr ? parseInt(sAttr, 10) : -1;
          const isDateStyle =
            styleIdx >= 0 && styleIdx < xfIsDate.length && xfIsDate[styleIdx] === 1;
          const num = Number(vRaw);
          if (isDateStyle && !Number.isNaN(num)) {
            val = formatExcelSerialDateIso(num, date1904);
          } else {
            val = Number.isNaN(num) ? detachString(decodeXmlEntities(vRaw).trim()) : String(num);
          }
        }
      }
    }

    if (val !== '') {
      while (row.length < colIdx) row.push('');
      row[colIdx] = val;
    }
  }

  return row;
}

export async function streamWorksheetRows(
  zip: StreamingZipReader,
  sheetPath: string,
  sharedStrings: string[],
  xfIsDate: Uint8Array,
  date1904: boolean,
  onRowsBatch: (rows: string[][], streamRatio: number) => void | Promise<void>,
  getMaxColIdx?: () => number
): Promise<void> {
  const entry = zip.getEntry(sheetPath);
  if (!entry) {
    throw new StreamingXlsxFallbackError(`Missing worksheet entry: ${sheetPath}`);
  }

  const stream = await zip.openEntryDecompressedStream(entry);
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');

  const estTotal = Math.max(1, entry.uncompressedSize || entry.compressedSize * 5);
  let bytesRead = 0;
  let buf = '';
  let rowBatch: string[][] = [];
  const ROW_BATCH_LIMIT = 4000;
  let lastProgressAt = 0;

  const consumeBufferedRows = async (isFinal: boolean) => {
    let cursor = 0;
    while (true) {
      const ltIdx = buf.indexOf('<', cursor);
      if (ltIdx === -1) {
        if (!isFinal) buf = '';
        return;
      }

      const gtIdx = buf.indexOf('>', ltIdx + 1);
      if (gtIdx === -1) {
        buf = buf.slice(ltIdx);
        return;
      }

      const tagInner = buf.slice(ltIdx + 1, gtIdx);
      const spIdx = tagInner.search(/[\s/]/);
      const fullName = spIdx >= 0 ? tagInner.slice(0, spIdx) : tagInner;
      const colIdx = fullName.indexOf(':');
      const localName = colIdx >= 0 ? fullName.slice(colIdx + 1) : fullName;

      if (localName !== 'row') {
        cursor = gtIdx + 1;
        continue;
      }

      if (tagInner.endsWith('/')) {
        cursor = gtIdx + 1;
        continue;
      }

      const closeTag = colIdx >= 0 ? `</${fullName}>` : '</row>';
      let closeIdx = buf.indexOf(closeTag, gtIdx + 1);
      if (closeIdx === -1 && colIdx >= 0) {
        closeIdx = buf.indexOf('</row>', gtIdx + 1);
      }
      if (closeIdx === -1) {
        buf = buf.slice(ltIdx);
        return;
      }

      const rowInner = buf.slice(gtIdx + 1, closeIdx);
      cursor = closeIdx + closeTag.length;

      const maxCols = getMaxColIdx ? getMaxColIdx() : 2048;
      const parsedRow = parseRowXmlCells(rowInner, sharedStrings, xfIsDate, date1904, maxCols);
      if (parsedRow.length > 0) {
        rowBatch.push(parsedRow);
        if (rowBatch.length >= ROW_BATCH_LIMIT) {
          const out = rowBatch;
          rowBatch = [];
          await onRowsBatch(out, Math.min(0.99, bytesRead / estTotal));
        }
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        bytesRead += value.byteLength;
        buf += decoder.decode(value, { stream: true });
        await consumeBufferedRows(false);

        const now = performance.now();
        if (now - lastProgressAt >= 60) {
          lastProgressAt = now;
          if (rowBatch.length > 0) {
            const out = rowBatch;
            rowBatch = [];
            await onRowsBatch(out, Math.min(0.99, bytesRead / estTotal));
          }
        }
      }
    }
    buf += decoder.decode();
    await consumeBufferedRows(true);
    if (rowBatch.length > 0) {
      const out = rowBatch;
      rowBatch = [];
      await onRowsBatch(out, 1);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function peekWorksheetTopRows(
  zip: StreamingZipReader,
  sheetPath: string,
  sharedStrings: string[],
  xfIsDate: Uint8Array,
  date1904: boolean,
  maxRows = 12
): Promise<string[][]> {
  const entry = zip.getEntry(sheetPath);
  if (!entry) return [];

  const stream = await zip.openEntryDecompressedStream(entry);
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  const rows: string[][] = [];
  let buf = '';

  const extractRows = () => {
    let cursor = 0;
    while (rows.length < maxRows) {
      const ltIdx = buf.indexOf('<', cursor);
      if (ltIdx === -1) {
        buf = '';
        return;
      }
      const gtIdx = buf.indexOf('>', ltIdx + 1);
      if (gtIdx === -1) {
        buf = buf.slice(ltIdx);
        return;
      }
      const tagInner = buf.slice(ltIdx + 1, gtIdx);
      const spIdx = tagInner.search(/[\s/]/);
      const fullName = spIdx >= 0 ? tagInner.slice(0, spIdx) : tagInner;
      const colIdx = fullName.indexOf(':');
      const localName = colIdx >= 0 ? fullName.slice(colIdx + 1) : fullName;

      if (localName !== 'row') {
        cursor = gtIdx + 1;
        continue;
      }
      if (tagInner.endsWith('/')) {
        cursor = gtIdx + 1;
        continue;
      }

      const closeTag = colIdx >= 0 ? `</${fullName}>` : '</row>';
      let closeIdx = buf.indexOf(closeTag, gtIdx + 1);
      if (closeIdx === -1 && colIdx >= 0) {
        closeIdx = buf.indexOf('</row>', gtIdx + 1);
      }
      if (closeIdx === -1) {
        buf = buf.slice(ltIdx);
        return;
      }

      const rowInner = buf.slice(gtIdx + 1, closeIdx);
      cursor = closeIdx + closeTag.length;
      const parsed = parseRowXmlCells(rowInner, sharedStrings, xfIsDate, date1904);
      if (parsed.length > 0) {
        rows.push(parsed);
      }
    }
  };

  try {
    while (rows.length < maxRows) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        buf += decoder.decode(value, { stream: true });
        extractRows();
        if (rows.length >= maxRows) {
          await reader.cancel().catch(() => {});
          return rows;
        }
      }
    }
    buf += decoder.decode();
    extractRows();
    return rows;
  } finally {
    reader.releaseLock();
  }
}
