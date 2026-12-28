/**
 * WaterLite — reads the cells of old Excel files (.xls, Excel 5 to 2003): the compound file that holds the workbook, and the
 * records of its sheets. Values only; no formats, formulas as their last result.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Xls = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const END = 0xfffffffe, MAX_ROWS = 65536, MAX_COLS = 256;

  /** The stream "Workbook" (or "Book") of a compound file. */
  function workbookStream(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), u16 = (p) => dv.getUint16(p, true), u32 = (p) => dv.getUint32(p, true);
    if (bytes.length < 512 || u32(0) !== 0xe011cfd0 || u32(4) !== 0xe11ab1a1) throw new Error('not an .xls file');
    const size = 1 << u16(30), small = 1 << u16(32), cutoff = u32(56), most = Math.ceil(bytes.length / size) + 1;
    if (![512, 4096].includes(size) || small < 16 || small > size) throw new Error('damaged .xls file');
    const sector = (n) => { const at = (n + 1) * size; if (at + size > bytes.length + size) throw new Error('damaged .xls file'); return at; };
    // Every chain of sectors is followed at most as far as the file is long: a loop in a broken file ends there
    const follow = (start, next, limit) => { const out = []; for (let n = start; n < END - 2 && out.length <= limit; n = next(n)) out.push(n); if (out.length > limit) throw new Error('damaged .xls file'); return out; };

    const fatSectors = [];
    for (let i = 0; i < 109; i++) { const n = u32(76 + i * 4); if (n < END - 2) fatSectors.push(n); }
    let more = u32(68);
    for (let guard = 0; more < END - 2 && guard <= most; guard++) {
      const at = sector(more);
      for (let i = 0; i < size / 4 - 1; i++) { const n = u32(at + i * 4); if (n < END - 2) fatSectors.push(n); }
      more = u32(at + size - 4);
    }
    const fat = (n) => { const s = fatSectors[Math.floor(n / (size / 4))]; const at = s === undefined ? -1 : sector(s) + (n % (size / 4)) * 4; return at < 0 || at + 4 > bytes.length ? END : u32(at); };
    const read = (start, length) => {
      const chain = follow(start, fat, most), out = new Uint8Array(Math.min(length === undefined ? Infinity : length, chain.length * size));
      chain.forEach((n, i) => { const at = sector(n); if (i * size < out.length) out.set(bytes.subarray(at, Math.min(bytes.length, at + Math.min(size, out.length - i * size))), i * size); });
      return out;
    };

    const dir = read(u32(48)), dd = new DataView(dir.buffer), entries = [];
    for (let p = 0; p + 128 <= dir.length; p += 128) {
      const len = Math.min(64, dd.getUint16(p + 64, true));
      let name = '';
      for (let i = 0; i + 2 < len; i += 2) name += String.fromCharCode(dd.getUint16(p + i, true));
      entries.push({ name, type: dir[p + 66], start: dd.getUint32(p + 116, true), size: dd.getUint32(p + 120, true) });
    }
    const book = entries.find((e) => e.type === 2 && /^workbook$/i.test(e.name)) || entries.find((e) => e.type === 2 && /^book$/i.test(e.name));
    if (!book) throw new Error('no workbook in the file');
    if (book.size >= cutoff) return read(book.start, book.size);
    const base = entries.find((e) => e.type === 5), holder = base ? read(base.start, base.size) : new Uint8Array(0);
    const mini = u32(60) < END - 2 ? read(u32(60)) : new Uint8Array(0), md = new DataView(mini.buffer);
    const chain = follow(book.start, (n) => (n * 4 + 4 <= mini.length ? md.getUint32(n * 4, true) : END), Math.ceil(holder.length / small) + 1), out = new Uint8Array(Math.min(book.size, chain.length * small));
    chain.forEach((n, i) => { if (i * small < out.length) out.set(holder.subarray(n * small, n * small + Math.min(small, out.length - i * small)), i * small); });
    return out;
  }

  /** Reads values across the CONTINUE records a long table of texts is cut into. */
  function chunkReader(chunks) {
    let c = 0, p = 0;
    const turn = () => { while (c < chunks.length && p >= chunks[c].length) { c++; p = 0; } return c < chunks.length; };
    const byte = () => { if (!turn()) throw new Error('damaged .xls file'); return chunks[c][p++]; };
    const u16 = () => byte() | (byte() << 8), u32 = () => (u16() + u16() * 65536);
    const skip = (n) => { while (n > 0 && turn()) { const k = Math.min(n, chunks[c].length - p); p += k; n -= k; } };
    const text = () => {
      const length = u16();
      let wide = byte();
      const runs = wide & 8 ? u16() : 0, extra = wide & 4 ? u32() : 0;
      let s = '', left = length;
      while (left > 0) {
        if (p >= chunks[c].length) { if (!turn()) throw new Error('damaged .xls file'); wide = byte(); } // each piece says anew how wide its letters are
        const step = wide & 1 ? 2 : 1, n = Math.min(left, Math.floor((chunks[c].length - p) / step));
        if (n <= 0) { p = chunks[c].length; continue; }
        for (let i = 0; i < n; i++, p += step) s += String.fromCharCode(step === 2 ? chunks[c][p] | (chunks[c][p + 1] << 8) : chunks[c][p]);
        left -= n;
      }
      skip(runs * 4 + extra);
      return s;
    };
    return { u32, text, more: turn };
  }

  function rkNumber(rk) {
    let v;
    if (rk & 2) v = rk >> 2;
    else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, rk & 0xfffffffc, true); v = b.getFloat64(0, true); }
    return rk & 1 ? v / 100 : v;
  }

  const shown = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(15))) : '');

  /** The sheets of an .xls file as rows of texts: [[['Pipe', 'Length'], ['P-1', '30']], …]. */
  function readXls(bytes) {
    const s = workbookStream(bytes), dv = new DataView(s.buffer, s.byteOffset, s.byteLength), sheets = [], shared = [], letters = new TextDecoder('windows-1252');
    let depth = 0, sheet = null, old = null, awaiting = null;
    const put = (row, col, v) => {
      if (!sheet || depth !== 1 || row >= MAX_ROWS || col >= MAX_COLS || v === '') return;
      if (!sheet[row]) sheet[row] = [];
      sheet[row][col] = v;
    };
    const label = (at, len, end) => { // a text inside a cell record
      if (old) return letters.decode(s.subarray(at, Math.min(end, at + len)));
      const wide = s[at] & 1;
      let t = '';
      for (let i = 0; i < len && at + 1 + (i + 1) * (wide + 1) <= end; i++) t += String.fromCharCode(wide ? dv.getUint16(at + 1 + i * 2, true) : s[at + 1 + i]);
      return t;
    };
    for (let p = 0; p + 4 <= s.length;) {
      const type = dv.getUint16(p, true), len = dv.getUint16(p + 2, true), at = p + 4, end = at + len;
      if (end > s.length) break;
      p = end;
      if (type === 0x809 || type === 0x409 || type === 0x209 || type === 0x009) { // BOF: globals, a sheet, or a chart within a sheet
        if (depth === 0) {
          const kind = len >= 4 ? dv.getUint16(at + 2, true) : 0;
          if (old === null) old = type !== 0x809 || dv.getUint16(at, true) < 0x600; // the first one speaks for the file; Excel 95 files can say 97 in their sheets
          sheet = kind === 0x10 ? [] : null;
          if (sheet) sheets.push(sheet);
        }
        depth++;
      } else if (type === 0x0a) { depth = Math.max(0, depth - 1); if (!depth) sheet = null; } // EOF
      else if (type === 0x2f) throw new Error('password');
      else if (type === 0xfc && !shared.length) { // SST with its CONTINUE records
        const chunks = [s.subarray(at, end)];
        while (p + 4 <= s.length && dv.getUint16(p, true) === 0x3c) { const n = dv.getUint16(p + 2, true); chunks.push(s.subarray(p + 4, Math.min(s.length, p + 4 + n))); p += 4 + n; }
        const r = chunkReader(chunks);
        r.u32();
        const count = r.u32();
        for (let i = 0; i < count && r.more(); i++) shared.push(r.text());
      } else if (type === 0x207 && awaiting) { put(awaiting[0], awaiting[1], label(at + 2, dv.getUint16(at, true), end)); awaiting = null; }
      else if (sheet && len >= 6) {
        const row = dv.getUint16(at, true), col = dv.getUint16(at + 2, true);
        if (type === 0xfd && len >= 10) put(row, col, shared[dv.getUint32(at + 6, true)] || '');
        else if (type === 0x203 && len >= 14) put(row, col, shown(dv.getFloat64(at + 6, true)));
        else if (type === 0x27e && len >= 10) put(row, col, shown(rkNumber(dv.getInt32(at + 6, true))));
        else if (type === 0xbd) for (let k = 0; at + 4 + (k + 1) * 6 <= end - 2; k++) put(row, col + k, shown(rkNumber(dv.getInt32(at + 6 + k * 6, true))));
        else if (type === 0x204 && len >= 8) put(row, col, label(at + 8, dv.getUint16(at + 6, true), end));
        else if (type === 0x06 && len >= 14) {
          if (dv.getUint16(at + 12, true) !== 0xffff) put(row, col, shown(dv.getFloat64(at + 6, true)));
          else awaiting = s[at + 6] === 0 ? [row, col] : null; // the text of a formula follows in a record of its own
        }
      }
    }
    return sheets.map((rows) => Array.from(rows, (r) => Array.from(r || [], (v) => v || '')));
  }

  return { readXls };
});
