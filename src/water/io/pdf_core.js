/**
 * WaterLite v3.0 — Zero-Dependency PDF 1.4-1.7 Binary Lexer, Decompressor, Font CMap & Content Tokenizer
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.PdfCore = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  // Standard ACI RGB palette for mapping PDF RGB stroke colors -> closest AutoCAD ACI code
  const ACI_RGB = [
    [1, 239, 68, 68],
    [2, 234, 179, 8],
    [3, 34, 197, 94],
    [4, 6, 182, 212],
    [5, 59, 130, 246],
    [6, 217, 70, 239],
    [7, 30, 41, 59],
    [8, 100, 116, 139],
    [9, 148, 163, 184],
    [30, 249, 115, 22],
    [40, 245, 158, 11],
    [82, 22, 163, 74],
    [128, 13, 148, 136],
    [142, 2, 132, 199],
    [178, 99, 102, 241],
    [230, 236, 72, 153]
  ];

  function rgbToHex(r, g, b) {
    const h = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
    return `#${h(r)}${h(g)}${h(b)}`;
  }

  function rgbToColorName(r, g, b) {
    const R = Math.round(Math.max(0, Math.min(1, r)) * 255);
    const G = Math.round(Math.max(0, Math.min(1, g)) * 255);
    const B = Math.round(Math.max(0, Math.min(1, b)) * 255);
    const max = Math.max(R, G, B), min = Math.min(R, G, B), sat = max - min;
    if (sat <= 24) {
      if (max < 40) return 'Black';
      if (max < 130) return 'DarkGray';
      if (max < 225) return 'Gray';
      return 'White';
    }
    if (R >= 180 && G < 90 && B < 90) return 'Red';
    if (R >= 100 && R < 180 && G < 70 && B < 70) return 'DarkRed';
    if (R >= 180 && G >= 90 && G < 180 && B < 90) return 'Orange';
    if (R >= 180 && G >= 180 && B < 100) return 'Yellow';
    if (R < 90 && G >= 160 && B < 90) return 'Green';
    if (R < 90 && G >= 70 && G < 160 && B < 90) return 'DarkGreen';
    if (R < 90 && G >= 170 && B >= 170) return 'Cyan';
    if (R < 90 && G < 140 && B >= 150) return 'Blue';
    if (R < 90 && G < 90 && B >= 70) return 'DarkBlue';
    if (R >= 170 && G < 90 && B >= 150) return 'Magenta';
    if (R >= 180 && G >= 90 && B >= 120) return 'Pink';
    if (R >= 120 && G >= 60 && B < 100) return 'Brown';
    return 'Teal';
  }

  function quantizeRgbKey(r, g, b) {
    // Quantize to 16-step bins so minor PDF float diffs (0.498 vs 0.500) stay in one virtual layer!
    const q = (v) => Math.round(Math.max(0, Math.min(1, v)) * 16) / 16;
    const qr = q(r), qg = q(g), qb = q(b);
    return { hex: rgbToHex(qr, qg, qb), name: rgbToColorName(qr, qg, qb) };
  }

  function rgbToAci(r, g, b) {
    const R = Math.round(Math.max(0, Math.min(1, r)) * 255);
    const G = Math.round(Math.max(0, Math.min(1, g)) * 255);
    const B = Math.round(Math.max(0, Math.min(1, b)) * 255);
    // Treat white/near-white as ACI 7 (CAD white/black foreground)
    if (R > 240 && G > 240 && B > 240) return 7;
    let bestAci = 7;
    let bestD = Infinity;
    for (let i = 0; i < ACI_RGB.length; i++) {
      const dr = R - ACI_RGB[i][1];
      const dg = G - ACI_RGB[i][2];
      const db = B - ACI_RGB[i][3];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; bestAci = ACI_RGB[i][0]; }
    }
    return bestAci;
  }

  function bytesToLatin1(bytes, start, end) {
    const s = start || 0;
    const e = end == null ? bytes.length : end;
    const CHUNK = 32768;
    const parts = [];
    for (let i = s; i < e; i += CHUNK) {
      const sub = bytes.subarray(i, Math.min(e, i + CHUNK));
      parts.push(String.fromCharCode.apply(null, sub));
    }
    return parts.join('');
  }

  function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    let bin = '';
    const CHUNK = 32768;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + CHUNK)));
    }
    return btoa(bin);
  }

  // --- Dual-Runtime Decompression (Node zlib OR Browser native DecompressionStream) ---
  async function inflateBytes(raw) {
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
      const zlib = require('zlib');
      try {
        return new Uint8Array(zlib.inflateSync(raw));
      } catch (_) {
        try {
          return new Uint8Array(zlib.inflateRawSync(raw));
        } catch (__) {
          // Strip trailing garbage bytes if stream /Length slightly overran
          for (let trim = 1; trim <= 4 && raw.length - trim > 2; trim++) {
            try { return new Uint8Array(zlib.inflateSync(raw.subarray(0, raw.length - trim))); } catch (___) {}
          }
          throw _;
        }
      }
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream (required for compressed PDF streams).');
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
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.length;
          if (total > MAX_INFLATE_BYTES) {
            try { reader.cancel(); } catch (_) {}
            throw new Error('PDF FlateDecode stream exceeded 64 MB safety cap');
          }
          chunks.push(value);
        }
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < chunks.length; i++) {
        out.set(chunks[i], off);
        off += chunks[i].length;
      }
      return out;
    };
    try {
      return await runDS('deflate', raw);
    } catch (_) {
      return await runDS('deflate-raw', raw);
    }
  }

  function decodeASCII85(bytes) {
    const out = [];
    let tuple = 0;
    let count = 0;
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      if (c === 126) break; // '~>'
      if (c <= 32) continue;
      if (c === 122 && count === 0) { // 'z' -> 4 zero bytes
        out.push(0, 0, 0, 0);
        continue;
      }
      if (c < 33 || c > 117) continue;
      tuple = tuple * 85 + (c - 33);
      count++;
      if (count === 5) {
        out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255);
        tuple = 0;
        count = 0;
      }
    }
    if (count > 1) {
      for (let k = count; k < 5; k++) tuple = tuple * 85 + 84;
      for (let k = 0; k < count - 1; k++) out.push((tuple >>> (24 - k * 8)) & 255);
    }
    return new Uint8Array(out);
  }

  function decodeASCIIHex(bytes) {
    const out = [];
    let hi = -1;
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      if (c === 62) break; // '>'
      let v = -1;
      if (c >= 48 && c <= 57) v = c - 48;
      else if (c >= 65 && c <= 70) v = c - 55;
      else if (c >= 97 && c <= 102) v = c - 87;
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else { out.push((hi << 4) | v); hi = -1; }
    }
    if (hi >= 0) out.push(hi << 4);
    return new Uint8Array(out);
  }

  function decodeRunLength(bytes) {
    const out = [];
    let i = 0;
    while (i < bytes.length) {
      const n = bytes[i++];
      if (n === 128) break;
      if (n < 128) {
        for (let k = 0; k <= n && i < bytes.length; k++) out.push(bytes[i++]);
      } else {
        const val = bytes[i++];
        for (let k = 0; k < 257 - n; k++) out.push(val);
      }
    }
    return new Uint8Array(out);
  }

  function applyPngPredictor(data, columns, colors, bpc) {
    const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
    const rowBytes = Math.ceil((columns * colors * bpc) / 8);
    const stride = rowBytes + 1;
    const rows = Math.floor(data.length / stride);
    const out = new Uint8Array(rows * rowBytes);
    for (let r = 0; r < rows; r++) {
      const filter = data[r * stride];
      const srcOff = r * stride + 1;
      const dstOff = r * rowBytes;
      const prevOff = (r - 1) * rowBytes;
      for (let i = 0; i < rowBytes; i++) {
        const raw = data[srcOff + i];
        const a = i >= bpp ? out[dstOff + i - bpp] : 0;
        const b = r > 0 ? out[prevOff + i] : 0;
        const c = (r > 0 && i >= bpp) ? out[prevOff + i - bpp] : 0;
        let val = raw;
        if (filter === 1) val = (raw + a) & 255;
        else if (filter === 2) val = (raw + b) & 255;
        else if (filter === 3) val = (raw + ((a + b) >> 1)) & 255;
        else if (filter === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          val = (raw + pr) & 255;
        }
        out[dstOff + i] = val;
      }
    }
    return out;
  }

  async function decodeStream(rawBytes, dict) {
    let filters = dict && dict.Filter;
    if (!filters) return rawBytes;
    if (!Array.isArray(filters)) filters = [filters];
    let parms = dict && dict.DecodeParms;
    if (parms && !Array.isArray(parms)) parms = [parms];

    let cur = rawBytes;
    for (let i = 0; i < filters.length; i++) {
      const f = typeof filters[i] === 'string' ? filters[i].replace(/^\//, '') : '';
      const p = parms && parms[i];
      if (f === 'FlateDecode' || f === 'Fl') {
        cur = await inflateBytes(cur);
        if (p && p.Predictor && p.Predictor >= 10) {
          cur = applyPngPredictor(cur, p.Columns || 1, p.Colors || 1, p.BitsPerComponent || 8);
        }
      } else if (f === 'ASCII85Decode' || f === 'A85') {
        cur = decodeASCII85(cur);
      } else if (f === 'ASCIIHexDecode' || f === 'AHx') {
        cur = decodeASCIIHex(cur);
      } else if (f === 'RunLengthDecode' || f === 'RL') {
        cur = decodeRunLength(cur);
      } else if (f === 'DCTDecode' || f === 'JPXDecode' || f === 'CCITTFaxDecode') {
        // Image-native compression: return as-is for image handling
        return cur;
      }
    }
    return cur;
  }

  // --- PDF Value / Object Lexer & Parser ---
  function isWS(ch) { return ch === 0 || ch === 9 || ch === 10 || ch === 12 || ch === 13 || ch === 32; }
  function isDelim(ch) {
    return ch === 40 || ch === 41 || ch === 60 || ch === 62 || ch === 91 || ch === 93 || ch === 123 || ch === 125 || ch === 47 || ch === 37;
  }

  function decodePdfName(raw) {
    return raw.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }

  function decodePdfStringBytes(str) {
    // Handle UTF-16BE BOM (<FEFF...>)
    if (str.length >= 2 && str.charCodeAt(0) === 0xFE && str.charCodeAt(1) === 0xFF) {
      let out = '';
      for (let i = 2; i + 1 < str.length; i += 2) {
        out += String.fromCharCode((str.charCodeAt(i) << 8) | str.charCodeAt(i + 1));
      }
      return out;
    }
    return str;
  }

  class PdfReader {
    constructor(src, pos = 0) {
      this.src = src;
      this.pos = pos;
      this.len = src.length;
    }

    skipWS() {
      const s = this.src;
      while (this.pos < this.len) {
        const c = s.charCodeAt(this.pos);
        if (isWS(c)) { this.pos++; continue; }
        if (c === 37) { // '%' comment
          while (this.pos < this.len && s.charCodeAt(this.pos) !== 10 && s.charCodeAt(this.pos) !== 13) this.pos++;
          continue;
        }
        break;
      }
    }

    readLiteralString() {
      const s = this.src;
      this.pos++; // skip '('
      let depth = 1;
      let out = '';
      while (this.pos < this.len && depth > 0) {
        const c = s[this.pos++];
        if (c === '\\') {
          if (this.pos >= this.len) break;
          const nx = s[this.pos++];
          if (nx === 'n') out += '\n';
          else if (nx === 'r') out += '\r';
          else if (nx === 't') out += '\t';
          else if (nx === 'b') out += '\b';
          else if (nx === 'f') out += '\f';
          else if (nx === '\r') { if (s[this.pos] === '\n') this.pos++; }
          else if (nx === '\n') { /* line continuation */ }
          else if (nx >= '0' && nx <= '7') {
            let oct = nx;
            if (this.pos < this.len && s[this.pos] >= '0' && s[this.pos] <= '7') oct += s[this.pos++];
            if (this.pos < this.len && s[this.pos] >= '0' && s[this.pos] <= '7') oct += s[this.pos++];
            out += String.fromCharCode(parseInt(oct, 8) & 255);
          } else {
            // Includes '\ ', '\/', '\(', '\)', '\\' (AutoCAD 2013 escapes spaces & slashes!)
            out += nx;
          }
        } else if (c === '(') {
          depth++;
          out += c;
        } else if (c === ')') {
          depth--;
          if (depth > 0) out += c;
        } else {
          out += c;
        }
      }
      return out;
    }

    readHexString() {
      const s = this.src;
      this.pos++; // skip '<'
      let hex = '';
      while (this.pos < this.len) {
        const c = s[this.pos++];
        if (c === '>') break;
        if (/[0-9A-Fa-f]/.test(c)) hex += c;
      }
      if (hex.length % 2 === 1) hex += '0';
      let out = '';
      for (let i = 0; i < hex.length; i += 2) {
        out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      }
      return { __hex: true, raw: out, hex };
    }

    readName() {
      const s = this.src;
      this.pos++; // skip '/'
      const start = this.pos;
      while (this.pos < this.len) {
        const c = s.charCodeAt(this.pos);
        if (isWS(c) || isDelim(c)) break;
        this.pos++;
      }
      return '/' + decodePdfName(s.slice(start, this.pos));
    }

    readArray() {
      this.pos++; // skip '['
      const arr = [];
      while (this.pos < this.len) {
        this.skipWS();
        if (this.pos >= this.len || this.src[this.pos] === ']') { this.pos++; break; }
        const val = this.readValue();
        if (val === undefined) break;
        arr.push(val);
      }
      return arr;
    }

    readDict() {
      this.pos += 2; // skip '<<'
      const dict = {};
      while (this.pos < this.len) {
        this.skipWS();
        if (this.pos >= this.len) break;
        if (this.src[this.pos] === '>' && this.src[this.pos + 1] === '>') { this.pos += 2; break; }
        const key = this.readValue();
        if (key === undefined) break;
        const kName = typeof key === 'string' && key.startsWith('/') ? key.slice(1) : String(key);
        const val = this.readValue();
        dict[kName] = val;
      }
      return dict;
    }

    readValue() {
      this.skipWS();
      if (this.pos >= this.len) return undefined;
      const s = this.src;
      const c = s[this.pos];
      if (c === '(') return this.readLiteralString();
      if (c === '<') {
        if (s[this.pos + 1] === '<') return this.readDict();
        return this.readHexString();
      }
      if (c === '[') return this.readArray();
      if (c === '/') return this.readName();
      if (c === '>' && s[this.pos + 1] === '>') return undefined;
      if (c === ']') return undefined;

      // Token (number, keyword, or indirect reference 'N G R')
      const start = this.pos;
      while (this.pos < this.len) {
        const cc = s.charCodeAt(this.pos);
        if (isWS(cc) || isDelim(cc)) break;
        this.pos++;
      }
      const tok = s.slice(start, this.pos);
      if (!tok) return undefined;
      if (tok === 'true') return true;
      if (tok === 'false') return false;
      if (tok === 'null') return null;

      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
        const num = Number(tok);
        // Lookahead for Indirect Reference: 'N G R'
        if (Number.isInteger(num) && num >= 0) {
          const saved = this.pos;
          this.skipWS();
          const gStart = this.pos;
          while (this.pos < this.len && s[this.pos] >= '0' && s[this.pos] <= '9') this.pos++;
          if (this.pos > gStart) {
            const gen = parseInt(s.slice(gStart, this.pos), 10);
            this.skipWS();
            if (s[this.pos] === 'R' && (this.pos + 1 >= this.len || isWS(s.charCodeAt(this.pos + 1)) || isDelim(s.charCodeAt(this.pos + 1)))) {
              this.pos++;
              return { __ref: true, id: num, gen };
            }
          }
          this.pos = saved;
        }
        return num;
      }
      return tok;
    }
  }

  // --- PDF Document Loader (Classic Objects + PDF 1.5+ /ObjStm) ---
  async function loadPdfDocument(inputBytes) {
    const bytes = inputBytes instanceof Uint8Array
      ? inputBytes
      : (inputBytes instanceof ArrayBuffer ? new Uint8Array(inputBytes) : new Uint8Array(inputBytes));

    if (bytes.length < 16) throw new Error('Invalid PDF file (too small).');
    const head = bytesToLatin1(bytes, 0, Math.min(1024, bytes.length));
    if (!head.includes('%PDF-')) throw new Error('Not a valid PDF file (missing %PDF- header).');

    const latin1 = bytesToLatin1(bytes, 0, bytes.length);

    // Quick encryption check in trailer/xref area
    const tailStr = latin1.slice(Math.max(0, latin1.length - 65536));
    if (/\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(tailStr)) {
      throw new Error('यह PDF पासवर्ड-सुरक्षित (Encrypted) है। कृपया पहले अनलॉक की हुई PDF चुनें। / This PDF is password-protected.');
    }

    const objects = new Map(); // objId -> { val, streamStart, streamEnd, rawBytes }
    const objRe = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj(?=[\s\r\n<\[/(])/g;
    let m;
    while ((m = objRe.exec(latin1)) !== null) {
      const objId = parseInt(m[1], 10);
      const bodyStart = m.index + m[0].length;
      const reader = new PdfReader(latin1, bodyStart);
      const val = reader.readValue();
      reader.skipWS();
      let streamStart = -1;
      let streamEnd = -1;
      if (latin1.startsWith('stream', reader.pos)) {
        let ds = reader.pos + 6;
        if (bytes[ds] === 13 && bytes[ds + 1] === 10) ds += 2;
        else if (bytes[ds] === 10 || bytes[ds] === 13) ds += 1;
        // Prefer declared integer /Length when valid, otherwise search 'endstream'
        let endPos = -1;
        if (val && typeof val.Length === 'number' && val.Length >= 0 && ds + val.Length <= bytes.length) {
          const check = latin1.slice(ds + val.Length, ds + val.Length + 24);
          if (/^\s*endstream/.test(check)) endPos = ds + val.Length;
        }
        if (endPos < 0) {
          endPos = latin1.indexOf('endstream', ds);
          if (endPos > ds && bytes[endPos - 1] === 10) endPos--;
          if (endPos > ds && bytes[endPos - 1] === 13) endPos--;
        }
        if (endPos >= ds) {
          streamStart = ds;
          streamEnd = endPos;
          objRe.lastIndex = Math.max(objRe.lastIndex, endPos + 9);
        }
      }
      objects.set(objId, { id: objId, val, streamStart, streamEnd });
    }

    // Unpack PDF 1.5+ compressed Object Streams (/Type /ObjStm)
    const objStmEntries = [];
    objects.forEach((entry) => {
      if (entry.val && entry.val.Type === '/ObjStm' && entry.streamStart >= 0) {
        objStmEntries.push(entry);
      }
    });
    for (let i = 0; i < objStmEntries.length; i++) {
      const entry = objStmEntries[i];
      try {
        const dec = await decodeStream(bytes.subarray(entry.streamStart, entry.streamEnd), entry.val);
        const txt = bytesToLatin1(dec, 0, dec.length);
        const first = Number(entry.val.First) || 0;
        const count = Number(entry.val.N) || 0;
        const headerTokens = txt.slice(0, first).trim().split(/\s+/);
        for (let k = 0; k < count && k * 2 + 1 < headerTokens.length; k++) {
          const subId = parseInt(headerTokens[k * 2], 10);
          const relOff = parseInt(headerTokens[k * 2 + 1], 10);
          if (!Number.isFinite(subId) || !Number.isFinite(relOff)) continue;
          const r = new PdfReader(txt, first + relOff);
          const subVal = r.readValue();
          if (!objects.has(subId)) {
            objects.set(subId, { id: subId, val: subVal, streamStart: -1, streamEnd: -1 });
          }
        }
      } catch (_) { /* ignore malformed ObjStm */ }
    }

    // Resolve indirect ref helper
    function resolve(v, depth = 0) {
      if (!v || depth > 12) return v;
      if (v.__ref) {
        const entry = objects.get(v.id);
        return entry ? resolve(entry.val, depth + 1) : null;
      }
      return v;
    }

    function getEntry(v) {
      if (!v) return null;
      if (v.__ref) return objects.get(v.id) || null;
      return null;
    }

    async function getStreamBytes(v) {
      const entry = v && v.__ref ? objects.get(v.id) : v;
      if (!entry || entry.streamStart < 0) return null;
      if (entry._decoded) return entry._decoded;
      const raw = bytes.subarray(entry.streamStart, entry.streamEnd);
      const dict = entry.val || {};
      // Resolve indirect Filter/DecodeParms if needed
      const resDict = {
        Filter: resolve(dict.Filter),
        DecodeParms: resolve(dict.DecodeParms)
      };
      if (Array.isArray(resDict.Filter)) resDict.Filter = resDict.Filter.map((x) => resolve(x));
      if (Array.isArray(resDict.DecodeParms)) resDict.DecodeParms = resDict.DecodeParms.map((x) => resolve(x));
      entry._decoded = await decodeStream(raw, resDict);
      return entry._decoded;
    }

    // Locate Catalog (/Type /Catalog) & collect Pages in order
    let catalog = null;
    objects.forEach((entry) => {
      if (entry.val && entry.val.Type === '/Catalog') catalog = entry.val;
    });
    const pages = [];
    function walkPages(nodeRef, inherited) {
      const node = resolve(nodeRef);
      if (!node || typeof node !== 'object') return;
      const nextInh = {
        MediaBox: resolve(node.MediaBox) || inherited.MediaBox,
        CropBox: resolve(node.CropBox) || inherited.CropBox,
        Rotate: node.Rotate != null ? Number(resolve(node.Rotate)) : inherited.Rotate,
        Resources: resolve(node.Resources) || inherited.Resources
      };
      if (node.Type === '/Pages' && Array.isArray(resolve(node.Kids))) {
        const kids = resolve(node.Kids);
        for (let i = 0; i < kids.length; i++) walkPages(kids[i], nextInh);
      } else if (node.Type === '/Page') {
        pages.push({
          index: pages.length,
          dict: node,
          mediaBox: nextInh.CropBox || nextInh.MediaBox || [0, 0, 612, 792],
          rotate: ((nextInh.Rotate || 0) % 360 + 360) % 360,
          resources: nextInh.Resources || {}
        });
      }
    }
    if (catalog && catalog.Pages) {
      walkPages(catalog.Pages, { MediaBox: [0, 0, 612, 792], CropBox: null, Rotate: 0, Resources: {} });
    }
    // Fallback if Catalog walk missed pages
    if (pages.length === 0) {
      objects.forEach((entry) => {
        if (entry.val && entry.val.Type === '/Page') {
          pages.push({
            index: pages.length,
            dict: entry.val,
            mediaBox: resolve(entry.val.CropBox) || resolve(entry.val.MediaBox) || [0, 0, 612, 792],
            rotate: ((Number(resolve(entry.val.Rotate)) || 0) % 360 + 360) % 360,
            resources: resolve(entry.val.Resources) || {}
          });
        }
      });
    }

    // Collect global OCG layer names (objId -> cleanName) + default OFF OCGs
    const ocgNames = new Map();
    const offOcgIds = new Set();
    objects.forEach((entry) => {
      if (entry.val && entry.val.Type === '/OCG') {
        const rawNm = resolve(entry.val.Name);
        const nm = rawNm && rawNm.__hex ? decodePdfStringBytes(rawNm.raw) : decodePdfStringBytes(String(rawNm || `Layer_${entry.id}`));
        ocgNames.set(entry.id, nm.trim() || `Layer_${entry.id}`);
      }
    });
    if (catalog && catalog.OCProperties) {
      const ocp = resolve(catalog.OCProperties);
      const d = ocp && resolve(ocp.D);
      const offArr = d && resolve(d.OFF);
      if (Array.isArray(offArr)) {
        offArr.forEach((ref) => { if (ref && ref.__ref) offOcgIds.add(ref.id); });
      }
    }

    return { bytes, objects, pages, ocgNames, offOcgIds, resolve, getEntry, getStreamBytes };
  }

  // --- ToUnicode CMap & Font Text Decoder ---
  function parseToUnicodeCMap(cmapText) {
    const map = new Map();
    let codeLen = 2;
    const csM = cmapText.match(/begincodespacerange[\s\S]*?<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/);
    if (csM) codeLen = Math.max(1, Math.floor(csM[1].length / 2));

    const hexToUnicode = (hex) => {
      let out = '';
      for (let i = 0; i + 3 < hex.length; i += 4) {
        out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
      }
      if (!out && hex.length === 2) out = String.fromCharCode(parseInt(hex, 16));
      return out;
    };

    // beginbfchar ... endbfchar
    const bfCharRe = /beginbfchar([\s\S]*?)endbfchar/g;
    let m;
    while ((m = bfCharRe.exec(cmapText)) !== null) {
      const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let pm;
      while ((pm = pairRe.exec(m[1])) !== null) {
        map.set(parseInt(pm[1], 16), hexToUnicode(pm[2]));
      }
    }

    // beginbfrange ... endbfrange
    const bfRangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
    while ((m = bfRangeRe.exec(cmapText)) !== null) {
      const body = m[1];
      // Array form: <start> <end> [<u1> <u2> ...]
      const arrRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]*)\]/g;
      let am;
      while ((am = arrRe.exec(body)) !== null) {
        const s = parseInt(am[1], 16), e = parseInt(am[2], 16);
        const targets = am[3].match(/<([0-9A-Fa-f]+)>/g) || [];
        for (let k = 0; k <= e - s && k < targets.length; k++) {
          map.set(s + k, hexToUnicode(targets[k].slice(1, -1)));
        }
      }
      // Range form: <start> <end> <destStart>
      // Strip array-form entries first so hex codes inside [...] are never misread as ranges!
      const rngBody = body.replace(/<[0-9A-Fa-f]+>\s*<[0-9A-Fa-f]+>\s*\[[^\]]*\]/g, ' ');
      const rngRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let rm;
      while ((rm = rngRe.exec(rngBody)) !== null) {
        const s = parseInt(rm[1], 16), e = parseInt(rm[2], 16);
        const base = parseInt(rm[3], 16);
        if (e < s) continue;
        const limit = Math.min(e - s, 512);
        for (let k = 0; k <= limit; k++) {
          map.set(s + k, String.fromCharCode(base + k));
        }
      }
    }
    return { map, codeLen };
  }

  async function buildFontDecoders(doc, fontDictObj) {
    const decoders = new Map();
    if (!fontDictObj || typeof fontDictObj !== 'object') return decoders;
    const keys = Object.keys(fontDictObj);
    for (let i = 0; i < keys.length; i++) {
      const fKey = keys[i];
      const fDict = doc.resolve(fontDictObj[fKey]);
      if (!fDict || typeof fDict !== 'object') continue;
      const isType0 = fDict.Subtype === '/Type0' || fDict.Encoding === '/Identity-H' || fDict.Encoding === '/Identity-V';
      let cmap = null;
      if (fDict.ToUnicode) {
        try {
          const tuBytes = await doc.getStreamBytes(fDict.ToUnicode);
          if (tuBytes) cmap = parseToUnicodeCMap(bytesToLatin1(tuBytes, 0, tuBytes.length));
        } catch (_) {}
      }
      // Simple font /Differences table if present
      const diffMap = new Map();
      const enc = doc.resolve(fDict.Encoding);
      if (enc && typeof enc === 'object' && Array.isArray(doc.resolve(enc.Differences))) {
        const diffs = doc.resolve(enc.Differences);
        let code = 0;
        for (let d = 0; d < diffs.length; d++) {
          const item = diffs[d];
          if (typeof item === 'number') code = item;
          else if (typeof item === 'string') {
            const g = item.replace(/^\//, '');
            if (g.length === 1) diffMap.set(code, g);
            else if (g === 'space') diffMap.set(code, ' ');
            else if (g === 'period') diffMap.set(code, '.');
            else if (g === 'hyphen' || g === 'minus') diffMap.set(code, '-');
            else if (g === 'slash') diffMap.set(code, '/');
            else if (g === 'equal') diffMap.set(code, '=');
            else if (g === 'colon') diffMap.set(code, ':');
            else if (g === 'comma') diffMap.set(code, ',');
            else if (g === 'parenleft') diffMap.set(code, '(');
            else if (g === 'parenright') diffMap.set(code, ')');
            else if (g === 'oslash' || g === 'Oslash' || g === 'diameter') diffMap.set(code, 'Ø');
            code++;
          }
        }
      }

      decoders.set(fKey, (rawTok) => {
        const isHex = Boolean(rawTok && rawTok.__hex);
        const raw = isHex ? rawTok.raw : String(rawTok || '');
        if (!raw) return '';
        if (cmap && cmap.map.size > 0) {
          const step = (isType0 || cmap.codeLen === 2) && raw.length >= 2 && raw.length % 2 === 0 ? 2 : 1;
          let out = '';
          for (let k = 0; k < raw.length; k += step) {
            const code = step === 2
              ? ((raw.charCodeAt(k) << 8) | raw.charCodeAt(k + 1))
              : raw.charCodeAt(k);
            if (cmap.map.has(code)) out += cmap.map.get(code);
            else if (code >= 32 && code < 127) out += String.fromCharCode(code);
          }
          if (out) return out;
        }
        // Fallback: UTF-16BE BOM or WinAnsi/Latin-1 direct
        if (raw.length >= 2 && raw.charCodeAt(0) === 0xFE && raw.charCodeAt(1) === 0xFF) {
          return decodePdfStringBytes(raw);
        }
        if (diffMap.size > 0) {
          let out = '';
          for (let k = 0; k < raw.length; k++) {
            const c = raw.charCodeAt(k);
            out += diffMap.has(c) ? diffMap.get(c) : raw[k];
          }
          return out;
        }
        return raw;
      });
    }
    return decoders;
  }

  // --- 2D Affine Matrix Math [a, b, c, d, e, f] ---
  function mulMat(m1, m2) {
    // PDF convention: row vector [x y 1] * m2 * m1
    return [
      m2[0] * m1[0] + m2[1] * m1[2],
      m2[0] * m1[1] + m2[1] * m1[3],
      m2[2] * m1[0] + m2[3] * m1[2],
      m2[2] * m1[1] + m2[3] * m1[3],
      m2[4] * m1[0] + m2[5] * m1[2] + m1[4],
      m2[4] * m1[1] + m2[5] * m1[3] + m1[5]
    ];
  }

  function applyMat(m, x, y) {
    return {
      x: m[0] * x + m[2] * y + m[4],
      y: m[1] * x + m[3] * y + m[5]
    };
  }

  function tessellateCubic(p0, p1, p2, p3, steps = 4) {
    const out = [];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const mt2 = mt * mt, t2 = t * t;
      const a = mt2 * mt, b = 3 * mt2 * t, c = 3 * mt * t2, d = t2 * t;
      out.push({
        x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
        y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
        z: 0
      });
    }
    return out;
  }

  // --- Extract /VP Viewports (AutoCAD Real-World Scale Metadata) ---
  function extractViewports(doc, pageDict) {
    const vpArr = doc.resolve(pageDict.VP);
    if (!Array.isArray(vpArr) || vpArr.length === 0) return [];
    const out = [];
    for (let i = 0; i < vpArr.length; i++) {
      const vp = doc.resolve(vpArr[i]);
      if (!vp || typeof vp !== 'object') continue;
      const bbox = doc.resolve(vp.BBox);
      const meas = doc.resolve(vp.Measure);
      if (!Array.isArray(bbox) || bbox.length < 4 || !meas) continue;
      const xArr = doc.resolve(meas.X);
      const x0 = Array.isArray(xArr) ? doc.resolve(xArr[0]) : doc.resolve(xArr);
      const factor = x0 && Number(x0.C);
      if (!Number.isFinite(factor) || factor <= 0) continue;
      const unitRaw = x0 && x0.U ? String(x0.U).trim().toLowerCase() : '';
      let unitMult = 1.0;
      if (unitRaw === 'mm' || unitRaw === 'millimeters') unitMult = 0.001;
      else if (unitRaw === 'cm' || unitRaw === 'centimeters') unitMult = 0.01;
      else if (unitRaw === 'ft' || unitRaw === 'feet' || unitRaw === "'") unitMult = 0.3048;
      else if (unitRaw === 'in' || unitRaw === 'inches' || unitRaw === '"') unitMult = 0.0254;
      else if (unitRaw === 'km') unitMult = 1000;
      const minX = Math.min(bbox[0], bbox[2]), maxX = Math.max(bbox[0], bbox[2]);
      const minY = Math.min(bbox[1], bbox[3]), maxY = Math.max(bbox[1], bbox[3]);
      out.push({
        minX, minY, maxX, maxY,
        area: Math.max(1, (maxX - minX) * (maxY - minY)),
        factor: factor * unitMult,
        rawFactor: factor,
        unit: unitRaw || 'm'
      });
    }
    return out;
  }

  // --- Content Stream Token Scanner ---
  function tokenizeContentStream(src) {
    const tokens = [];
    let pos = 0;
    const len = src.length;
    while (pos < len) {
      const c = src.charCodeAt(pos);
      if (isWS(c)) { pos++; continue; }
      if (c === 37) {
        while (pos < len && src.charCodeAt(pos) !== 10 && src.charCodeAt(pos) !== 13) pos++;
        continue;
      }
      if (c === 40) { // '(' literal string
        const r = new PdfReader(src, pos);
        tokens.push({ t: 'str', v: r.readLiteralString() });
        pos = r.pos;
        continue;
      }
      if (c === 60) { // '<' hex string or '<<' dict
        if (src.charCodeAt(pos + 1) === 60) {
          const r = new PdfReader(src, pos);
          tokens.push({ t: 'dict', v: r.readDict() });
          pos = r.pos;
        } else {
          const r = new PdfReader(src, pos);
          tokens.push({ t: 'str', v: r.readHexString() });
          pos = r.pos;
        }
        continue;
      }
      if (c === 91) { // '[' array
        const r = new PdfReader(src, pos);
        tokens.push({ t: 'arr', v: r.readArray() });
        pos = r.pos;
        continue;
      }
      if (c === 47) { // '/' name
        const start = pos++;
        while (pos < len) {
          const cc = src.charCodeAt(pos);
          if (isWS(cc) || isDelim(cc)) break;
          pos++;
        }
        tokens.push({ t: 'name', v: '/' + decodePdfName(src.slice(start + 1, pos)) });
        continue;
      }
      // Number or Operator
      const start = pos;
      while (pos < len) {
        const cc = src.charCodeAt(pos);
        if (isWS(cc) || isDelim(cc)) break;
        pos++;
      }
      const word = src.slice(start, pos);
      if (!word) { pos++; continue; }
      const first = word.charCodeAt(0);
      if ((first >= 48 && first <= 57) || first === 45 || first === 43 || first === 46) {
        const n = Number(word);
        if (Number.isFinite(n)) { tokens.push({ t: 'num', v: n }); continue; }
      }
      tokens.push({ t: 'op', v: word });
    }
    return tokens;
  }

  // --- AutoCAD Wide-Polyline Ribbon Collapse (converts paired thin triangles -> centerline) ---
  function tryExtractRibbonCenterline(subpaths) {
    // AutoCAD plots wide PLINE segments as pairs of skinny triangles sharing a diagonal
    if (!subpaths || subpaths.length === 0) return null;
    const out = [];
    for (let i = 0; i < subpaths.length; i++) {
      const sp = subpaths[i];
      if (!sp.closed || sp.pts.length < 3 || sp.pts.length > 5) continue;
      // Find longest edge (the ribbon axis) and perpendicular width
      let bestLen = 0, a = sp.pts[0], b = sp.pts[1];
      for (let u = 0; u < sp.pts.length; u++) {
        for (let v = u + 1; v < sp.pts.length; v++) {
          const d = Math.hypot(sp.pts[v].x - sp.pts[u].x, sp.pts[v].y - sp.pts[u].y);
          if (d > bestLen) { bestLen = d; a = sp.pts[u]; b = sp.pts[v]; }
        }
      }
      if (bestLen < 0.25) continue;
      const dx = (b.x - a.x) / bestLen, dy = (b.y - a.y) / bestLen;
      let maxPerp = 0;
      for (let u = 0; u < sp.pts.length; u++) {
        const px = sp.pts[u].x - a.x, py = sp.pts[u].y - a.y;
        const perp = Math.abs(px * (-dy) + py * dx);
        if (perp > maxPerp) maxPerp = perp;
      }
      // Thin ribbon: length >= 4x width and width <= 6 PDF pts (thick line, NOT a building/hatch polygon!)
      if (maxPerp > 1e-4 && maxPerp <= 6.0 && bestLen / maxPerp >= 4.0) {
        out.push([{ x: a.x, y: a.y, z: 0 }, { x: b.x, y: b.y, z: 0 }]);
      }
    }
    return out.length > 0 ? out : null;
  }

  return {
    ACI_RGB, rgbToHex, rgbToColorName, quantizeRgbKey, rgbToAci,
    bytesToLatin1, bytesToBase64, inflateBytes, decodeASCII85, decodeASCIIHex, decodeRunLength, applyPngPredictor,
    loadPdfDocument, parseToUnicodeCMap, buildFontDecoders, decodePdfStringBytes,
    mulMat, applyMat, tessellateCubic, extractViewports, tokenizeContentStream, tryExtractRibbonCenterline
  };
});
