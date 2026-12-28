/**
 * WaterLite v3.0 — Shared Pure-JS OOXML (.xlsx) Live-Formula Builder & ZIP Store/Read Engine
 * Zero external dependencies — verified with real Microsoft Excel COM!
 * Supports: Multi-sheet workbooks, live Excel formulas (=SUM, cross-sheet refs),
 * styled headers, yellow-highlighted used SOR rows, and pure-JS ZIP extraction (for KMZ / XLSX import).
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../core/spatial.js') : null);
  const api = factory(Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Xlsx = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial) {
  'use strict';

  const escXml = Spatial && Spatial.escXml
    ? Spatial.escXml
    : (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    return Uint8Array.from(Buffer.from(str, 'utf8'));
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
    return Buffer.from(bytes).toString('utf8');
  }

  // Build uncompressed ZIP (Store method 0 — 100% compliant for .xlsx & .kmz)
  function buildZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (let i = 0; i < entries.length; i++) {
      const nameBytes = utf8Bytes(entries[i].name);
      const dataBytes = typeof entries[i].data === 'string' ? utf8Bytes(entries[i].data) : entries[i].data;
      const crc = crc32(dataBytes);
      const sz = dataBytes.length;

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, sz, true);
      lv.setUint32(22, sz, true);
      lv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);
      locals.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, sz, true);
      cv.setUint32(24, sz, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centrals.push(ch);

      offset += lh.length + sz;
    }
    const cdSize = centrals.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const total = offset + cdSize + 22;
    const out = new Uint8Array(total);
    let pos = 0;
    locals.forEach((b) => { out.set(b, pos); pos += b.length; });
    centrals.forEach((b) => { out.set(b, pos); pos += b.length; });
    out.set(eocd, pos);
    return out;
  }

  function colLetter(colIdx1Based) {
    let n = colIdx1Based, s = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  /**
   * Styles index:
   * 0 = Default
   * 1 = Title Banner (Bold 12pt White on Deep Navy)
   * 2 = Column Header (Bold 10pt Dark Navy on Soft Blue)
   * 3 = Bold Total Row (Bold on Light Slate)
   * 4 = Yellow Highlighted Row (Used SOR Item!)
   * 5 = Numeric 2-dec
   * 6 = Numeric Bold Total 2-dec
   */
  const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A8A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF08A"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="4" fontId="2" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

  function buildSheetXml(sheet) {
    const colsXml = Array.isArray(sheet.colWidths) && sheet.colWidths.length
      ? `<cols>${sheet.colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';
    const rowsXml = (sheet.rows || []).map((rowObj, rIdx) => {
      const cells = Array.isArray(rowObj) ? rowObj : (rowObj.cells || []);
      const rowStyle = !Array.isArray(rowObj) && rowObj.style ? rowObj.style : 0;
      const rNum = rIdx + 1;
      const cXml = cells.map((val, cIdx) => {
        if (val === null || val === undefined || val === '') return '';
        const ref = `${colLetter(cIdx + 1)}${rNum}`;
        if (typeof val === 'object' && val !== null) {
          const st = val.s != null ? val.s : rowStyle;
          if (val.f) {
            const fClean = String(val.f).replace(/^=/, '');
            const cached = Number.isFinite(val.v) ? `<v>${val.v}</v>` : '';
            return `<c r="${ref}" s="${st || 5}"><f>${escXml(fClean)}</f>${cached}</c>`;
          }
          if (typeof val.v === 'number') return `<c r="${ref}" s="${st}"><v>${val.v}</v></c>`;
          return `<c r="${ref}" t="inlineStr" s="${st}"><is><t>${escXml(val.v)}</t></is></c>`;
        }
        if (typeof val === 'number') {
          const st = rowStyle || (Number.isInteger(val) ? 0 : 5);
          return `<c r="${ref}" s="${st}"><v>${val}</v></c>`;
        }
        const str = String(val);
        // Security: NEVER auto-convert untrusted plain strings starting with '=' into executable Excel formulas
        // (explicit live formulas must use `{ f: '...' }` objects above!). Also neutralize leading formula triggers.
        const safeStr = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
        return `<c r="${ref}" t="inlineStr" s="${rowStyle}"><is><t>${escXml(safeStr)}</t></is></c>`;
      }).join('');
      return `<row r="${rNum}">${cXml}</row>`;
    }).join('');

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
  }

  /**
   * Build multi-sheet .xlsx Uint8Array
   * @param {Array<{name:string, colWidths?:number[], rows:Array}>} sheets
   */
  function buildWorkbook(sheets) {
    const cleanSheets = (sheets || []).map((s, idx) => ({
      name: String(s.name || `Sheet${idx + 1}`).replace(/[\\/*?:[\]]/g, '_').slice(0, 31),
      colWidths: s.colWidths,
      rows: s.rows || []
    }));

    const entries = [
      {
        name: '[Content_Types].xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${cleanSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
</Types>`
      },
      {
        name: '_rels/.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
      },
      {
        name: 'xl/workbook.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${cleanSheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}
  </sheets>
</workbook>`
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${cleanSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
  <Relationship Id="rId${cleanSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
      },
      { name: 'xl/styles.xml', data: STYLES_XML }
    ];

    cleanSheets.forEach((s, i) => {
      entries.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: buildSheetXml(s) });
    });

    return buildZip(entries);
  }

  // Parse simple CSV or stored XLSX text entries (supports Rate/Ward import)
  function parseCsvRows(text) {
    return String(text || '').trim().split(/\r?\n/).filter((l) => l.trim()).map((line) => {
      const cols = [];
      let cur = '', inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { inQ = !inQ; continue; }
        if (ch === ',' && !inQ) { cols.push(cur.trim()); cur = ''; continue; }
        cur += ch;
      }
      cols.push(cur.trim());
      return cols;
    });
  }

  // Extract raw ZIP records via Central Directory (handles Data Descriptor bit-3 where local compSz=0!)
  // Falls back to linear Local File Header scan if EOCD is absent.
  function extractZipRawRecords(uint8) {
    const records = [];
    if (!uint8 || uint8.length < 22) return records;
    const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);

    // 1. Locate End of Central Directory (EOCD: 0x06054b50) scanning backwards (max 64KB comment + 22 bytes)
    const minPos = Math.max(0, uint8.length - 65557);
    let eocdPos = -1;
    for (let p = uint8.length - 22; p >= minPos; p--) {
      if (dv.getUint32(p, true) === 0x06054b50) { eocdPos = p; break; }
    }

    if (eocdPos >= 0) {
      const cdSize = dv.getUint32(eocdPos + 12, true);
      const cdOff = dv.getUint32(eocdPos + 16, true);
      let pos = cdOff;
      const cdEnd = Math.min(uint8.length, cdOff + cdSize);
      while (pos + 46 <= cdEnd) {
        if (dv.getUint32(pos, true) !== 0x02014b50) break;
        const method = dv.getUint16(pos + 10, true);
        const compSz = dv.getUint32(pos + 20, true);
        const nameLen = dv.getUint16(pos + 28, true);
        const extraLen = dv.getUint16(pos + 30, true);
        const commLen = dv.getUint16(pos + 32, true);
        const lfhOff = dv.getUint32(pos + 42, true);
        const name = decodeUtf8(uint8.subarray(pos + 46, pos + 46 + nameLen));
        pos += 46 + nameLen + extraLen + commLen;
        if (lfhOff + 30 > uint8.length || dv.getUint32(lfhOff, true) !== 0x04034b50) continue;
        const lNameLen = dv.getUint16(lfhOff + 26, true);
        const lExtraLen = dv.getUint16(lfhOff + 28, true);
        const dataStart = lfhOff + 30 + lNameLen + lExtraLen;
        if (dataStart + compSz <= uint8.length) {
          records.push({ name, method, data: uint8.subarray(dataStart, dataStart + compSz) });
        }
      }
      if (records.length) return records;
    }

    // 2. Fallback: sequential Local File Header scan
    let pos = 0;
    while (pos + 30 <= uint8.length) {
      if (dv.getUint32(pos, true) !== 0x04034b50) break;
      const method = dv.getUint16(pos + 8, true);
      const compSz = dv.getUint32(pos + 18, true);
      const nameLen = dv.getUint16(pos + 26, true);
      const extraLen = dv.getUint16(pos + 28, true);
      const name = decodeUtf8(uint8.subarray(pos + 30, pos + 30 + nameLen));
      const dataStart = pos + 30 + nameLen + extraLen;
      if (compSz === 0 && method !== 0) break;
      const dataBytes = uint8.subarray(dataStart, Math.min(uint8.length, dataStart + compSz));
      records.push({ name, method, data: dataBytes });
      pos = dataStart + compSz;
    }
    return records;
  }

  async function inflateRawDual(raw) {
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
      const zlib = require('zlib');
      try { return new Uint8Array(zlib.inflateRawSync(raw)); }
      catch (_) { return new Uint8Array(zlib.inflateSync(raw)); }
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream unavailable for compressed KMZ/ZIP');
    }
    const runDS = async (algo, input) => {
      const ds = new DecompressionStream(algo);
      const writer = ds.writable.getWriter();
      writer.write(input).catch(() => {});
      writer.close().catch(() => {});
      const reader = ds.readable.getReader();
      const MAX_INFLATE_BYTES = 64 * 1024 * 1024;
      const chunks = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          total += value.length;
          if (total > MAX_INFLATE_BYTES) {
            try { reader.cancel(); } catch (_) {}
            throw new Error('Compressed entry exceeds 64 MB decompression safety limit');
          }
          chunks.push(value);
        }
      }
      const res = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < chunks.length; i++) { res.set(chunks[i], off); off += chunks[i].length; }
      return res;
    };
    try { return await runDS('deflate-raw', raw); }
    catch (_) { return await runDS('deflate', raw); }
  }

  // Read ZIP entries synchronously (STORED everywhere + DEFLATE in Node.js via zlib)
  function readStoredZipEntries(uint8) {
    const out = new Map();
    const records = extractZipRawRecords(uint8);
    const hasNodeZlib = typeof process !== 'undefined' && process.versions && process.versions.node;
    const zlib = hasNodeZlib ? require('zlib') : null;
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      if (rec.method === 0) {
        out.set(rec.name, rec.data);
      } else if (rec.method === 8 && zlib) {
        try { out.set(rec.name, new Uint8Array(zlib.inflateRawSync(rec.data))); } catch (_) {}
      }
    }
    return out;
  }

  // Read BOTH STORED (0) and DEFLATE (8) ZIP entries across Browser, Tauri WebView2 & Node.js!
  async function readZipEntriesAsync(uint8) {
    const out = new Map();
    const records = extractZipRawRecords(uint8);
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      if (rec.method === 0) {
        out.set(rec.name, rec.data);
      } else if (rec.method === 8) {
        try { out.set(rec.name, await inflateRawDual(rec.data)); } catch (_) {}
      }
    }
    return out;
  }

  return {
    buildZip,
    readStoredZipEntries,
    readZipEntriesAsync,
    buildWorkbook,
    parseCsvRows,
    colLetter,
    utf8Bytes,
    decodeUtf8
  };
});
