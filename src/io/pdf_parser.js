/**
 * WaterLite v3.0 — Vector & Scanned PDF-to-Hydraulic-Network Extractor + Infinite-Zoom Underlay Engine
 * Built atop pdf_core.js (binary lexer, decompression, font CMap & content tokenizer).
 */
(function (root, factory) {
  const Core = (root.WL && root.WL.PdfCore) || (typeof require === 'function' ? require('./pdf_core.js') : null);
  const api = factory(root, Core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WaterLitePDF = api;
  root.WL = root.WL || {};
  root.WL.PdfParser = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root, Core) {
  'use strict';
  const {
    rgbToHex, quantizeRgbKey, rgbToAci, bytesToLatin1, bytesToBase64,
    inflateBytes, decodeASCII85, loadPdfDocument, buildFontDecoders,
    decodePdfStringBytes, mulMat, applyMat, tessellateCubic,
    extractViewports, tokenizeContentStream, tryExtractRibbonCenterline
  } = Core;

  // --- Extract Embedded Image for Scanned PDF Underlay (JPEG direct OR Raw RGB/Gray PNG) ---
  async function extractImageDataUrl(doc, imgEntry) {
    if (!imgEntry || !imgEntry.val || imgEntry.streamStart < 0) return null;
    const dict = imgEntry.val;
    const w = Number(doc.resolve(dict.Width)) || 0;
    const h = Number(doc.resolve(dict.Height)) || 0;
    if (w < 64 || h < 64) return null;
    let filters = doc.resolve(dict.Filter);
    if (filters && !Array.isArray(filters)) filters = [filters];
    const fNames = (filters || []).map((f) => String(doc.resolve(f) || '').replace(/^\//, ''));
    const raw = doc.bytes.subarray(imgEntry.streamStart, imgEntry.streamEnd);

    // Case 1: Native JPEG (/DCTDecode or [/FlateDecode /DCTDecode])
    if (fNames.includes('DCTDecode')) {
      let jpgBytes = raw;
      if (fNames[0] === 'FlateDecode') {
        try { jpgBytes = await inflateBytes(raw); } catch (_) { return null; }
      } else if (fNames[0] === 'ASCII85Decode') {
        jpgBytes = decodeASCII85(raw);
      }
      return { width: w, height: h, dataUrl: 'data:image/jpeg;base64,' + bytesToBase64(jpgBytes) };
    }

    // Case 2: Uncompressed or FlateDecode RGB / Grayscale image (Browser canvas -> PNG dataUrl)
    if (typeof document !== 'undefined' && (fNames.length === 0 || (fNames.length === 1 && fNames[0] === 'FlateDecode'))) {
      try {
        const pix = await doc.getStreamBytes(imgEntry);
        if (!pix) return null;
        const cs = doc.resolve(dict.ColorSpace);
        const csName = typeof cs === 'string' ? cs : (Array.isArray(cs) ? String(doc.resolve(cs[0])) : '');
        const bpc = Number(doc.resolve(dict.BitsPerComponent)) || 8;
        if (bpc !== 8) return null;
        const comps = csName === '/DeviceRGB' ? 3 : (csName === '/DeviceGray' ? 1 : 0);
        if (!comps || pix.length < w * h * comps) return null;
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d');
        const imgData = ctx.createImageData(w, h);
        const dst = imgData.data;
        if (comps === 3) {
          for (let i = 0, j = 0; i < w * h; i++, j += 3) {
            dst[i * 4] = pix[j];
            dst[i * 4 + 1] = pix[j + 1];
            dst[i * 4 + 2] = pix[j + 2];
            dst[i * 4 + 3] = 255;
          }
        } else {
          for (let i = 0; i < w * h; i++) {
            const g = pix[i];
            dst[i * 4] = g; dst[i * 4 + 1] = g; dst[i * 4 + 2] = g; dst[i * 4 + 3] = 255;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        return { width: w, height: h, dataUrl: cv.toDataURL('image/png') };
      } catch (_) { return null; }
    }
    return null;
  }

  /**
   * Quick Page Inventory (for multi-page PDF picker)
   */
  async function inspectPdf(inputBytes) {
    const doc = await loadPdfDocument(inputBytes);
    return {
      ok: true,
      pageCount: doc.pages.length,
      pages: doc.pages.map((p, idx) => {
        const mb = p.mediaBox;
        const w = Math.abs((mb[2] || 612) - (mb[0] || 0));
        const h = Math.abs((mb[3] || 792) - (mb[1] || 0));
        const vps = extractViewports(doc, p.dict);
        return {
          index: idx,
          widthPt: Math.round(w),
          heightPt: Math.round(h),
          rotate: p.rotate,
          hasViewportScale: vps.length > 0
        };
      }),
      ocgCount: doc.ocgNames.size
    };
  }

  /**
   * Main PDF Parser — converts a PDF page into the exact WaterLiteDXF.parseDXF() schema!
   */
  async function parsePDF(inputBytes, opts = {}) {
    const doc = await loadPdfDocument(inputBytes);
    if (doc.pages.length === 0) throw new Error('No pages found in PDF.');
    const pageIndex = Math.max(0, Math.min(doc.pages.length - 1, Number(opts.pageIndex) || 0));
    const page = doc.pages[pageIndex];
    const mediaBox = page.mediaBox;
    const viewports = extractViewports(doc, page.dict);

    const lines = [];
    const points = [];
    const texts = [];
    const placedImages = [];
    const visualFills = [];
    const visualCircles = [];
    const ribbonSeen = new Set();

    // Shared graphics state across all content streams of this page!
    const createState = () => ({
      ctm: [1, 0, 0, 1, 0, 0],
      strokeRgb: [0, 0, 0],
      fillRgb: [0, 0, 0],
      fillAlpha: 1,
      strokeAlpha: 1,
      lineWidth: 1,
      dash: null,
      dashPhase: 0,
      lineCap: 1,
      lineJoin: 1,
      fontKey: '',
      fontSize: 10,
      textLeading: 0,
      textRenderMode: 0,
      ocStack: []
    });
    const cloneState = (s) => ({
      ctm: s.ctm.slice(),
      strokeRgb: s.strokeRgb.slice(),
      fillRgb: s.fillRgb.slice(),
      fillAlpha: s.fillAlpha,
      strokeAlpha: s.strokeAlpha,
      lineWidth: s.lineWidth,
      dash: Array.isArray(s.dash) ? s.dash.slice() : null,
      dashPhase: s.dashPhase,
      lineCap: s.lineCap,
      lineJoin: s.lineJoin,
      fontKey: s.fontKey,
      fontSize: s.fontSize,
      textLeading: s.textLeading,
      textRenderMode: s.textRenderMode,
      ocStack: s.ocStack.slice()
    });

    const layerOffMap = new Map();

    async function runStreamBlock(streamText, resources, gs, gsStack, depth) {
      if (depth > 6 || !streamText) return;
      const res = doc.resolve(resources) || {};
      const props = doc.resolve(res.Properties) || {};
      const extGState = doc.resolve(res.ExtGState) || {};
      const xobjs = doc.resolve(res.XObject) || {};
      const fontDict = doc.resolve(res.Font) || {};
      const fontDecoders = await buildFontDecoders(doc, fontDict);

      // Map /Properties /tag -> OCG layer name
      const tagToLayer = new Map();
      Object.keys(props).forEach((tag) => {
        const ref = props[tag];
        if (ref && ref.__ref && doc.ocgNames.has(ref.id)) {
          const nm = doc.ocgNames.get(ref.id);
          tagToLayer.set(tag, nm);
          if (doc.offOcgIds.has(ref.id)) layerOffMap.set(nm, true);
        } else {
          const obj = doc.resolve(ref);
          if (obj && obj.Type === '/OCG' && obj.Name) {
            const nm = obj.Name.__hex ? decodePdfStringBytes(obj.Name.raw) : decodePdfStringBytes(String(obj.Name));
            tagToLayer.set(tag, nm.trim());
          }
        }
      });

      const tokens = tokenizeContentStream(streamText);
      const args = [];
      let subpaths = [];
      let curSub = null;
      let curPt = null;
      let inText = false;
      let textMat = [1, 0, 0, 1, 0, 0];
      let textLineMat = [1, 0, 0, 1, 0, 0];
      let curLayer = () => (gs.ocStack.length > 0 ? gs.ocStack[gs.ocStack.length - 1] : '0');

      const flushPath = (doStroke, doFill, isEvenOdd) => {
        if (subpaths.length === 0) return;
        const layer = curLayer();
        const strokeRgbHex = rgbToHex(gs.strokeRgb[0], gs.strokeRgb[1], gs.strokeRgb[2]);
        const fillRgbHex = rgbToHex(gs.fillRgb[0], gs.fillRgb[1], gs.fillRgb[2]);
        const rgb = doStroke ? gs.strokeRgb : gs.fillRgb;
        const aci = rgbToAci(rgb[0], rgb[1], rgb[2]);
        const rgbHex = doStroke ? strokeRgbHex : fillRgbHex;
        const lwBucket = Math.round(Math.max(0, gs.lineWidth || 0));
        const ctmScale = (Math.hypot(gs.ctm[0], gs.ctm[1]) + Math.hypot(gs.ctm[2], gs.ctm[3])) * 0.5;
        const lwPt = gs.lineWidth > 0 ? Math.max(0.08, gs.lineWidth * ctmScale) : 0.35;
        const dashPt = Array.isArray(gs.dash) && gs.dash.length > 0
          ? gs.dash.map((v) => Math.max(0.2, (Number(v) || 0) * ctmScale))
          : null;

        let extractedRibbons = null;
        if (doFill) {
          extractedRibbons = tryExtractRibbonCenterline(subpaths);
          const ptsList = [];
          for (let i = 0; i < subpaths.length; i++) {
            const sp = subpaths[i];
            if (!sp || !sp.pts || sp.pts.length < 3) continue;
            ptsList.push(sp.pts.map((p) => ({ x: p.x, y: p.y })));
          }
          if (ptsList.length > 0) {
            visualFills.push({
              layer,
              ptsList,
              fillHex: fillRgbHex,
              alpha: gs.fillAlpha,
              fillRule: isEvenOdd ? 'evenodd' : 'nonzero',
              strokeHex: doStroke ? strokeRgbHex : null,
              lwPt: doStroke ? lwPt : 0,
              strokeAlpha: gs.strokeAlpha,
              isRibbonFill: Boolean(extractedRibbons && extractedRibbons.length > 0)
            });
          }
        }

        if (doStroke) {
          for (let i = 0; i < subpaths.length; i++) {
            const sp = subpaths[i];
            const pts = sp.pts;
            if (pts.length < 2) continue;

            // Compute bbox & length
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, len = 0;
            for (let j = 0; j < pts.length; j++) {
              if (pts[j].x < minX) minX = pts[j].x; if (pts[j].x > maxX) maxX = pts[j].x;
              if (pts[j].y < minY) minY = pts[j].y; if (pts[j].y > maxY) maxY = pts[j].y;
              if (j > 0) len += Math.hypot(pts[j].x - pts[j - 1].x, pts[j].y - pts[j - 1].y);
            }
            if (len < 1e-4) continue;

            // Detect small closed circle markers (4-curve Bezier circles, even without 'h' -> junction/ELSR/valve points!)
            const bw = maxX - minX, bh = maxY - minY;
            const firstPt = pts[0], lastPt = pts[pts.length - 1];
            const isClosedLoop = sp.closed || Math.hypot(firstPt.x - lastPt.x, firstPt.y - lastPt.y) <= Math.max(0.5, Math.min(bw, bh) * 0.15);
            const isSmallCircle = sp.hasCurve && isClosedLoop && bw > 0.1 && bw < 16 && bh > 0.1 && bh < 16 && Math.abs(bw - bh) < Math.max(bw, bh) * 0.3;
            if (isSmallCircle) {
              const cxC = (minX + maxX) * 0.5;
              const cyC = (minY + maxY) * 0.5;
              points.push({
                x: cxC,
                y: cyC,
                z: 0,
                layer,
                block: /elsr|oht|tank|res/i.test(layer) ? 'ELSR' : 'CIRCLE_NODE'
              });
              visualCircles.push({
                layer,
                x: cxC,
                y: cyC,
                r: (bw + bh) * 0.25,
                rgbHex: strokeRgbHex,
                lwPt,
                alpha: gs.strokeAlpha
              });
              continue;
            }

            if (sp.closed && pts.length >= 3) {
              const first = pts[0], last = pts[pts.length - 1];
              if (Math.hypot(first.x - last.x, first.y - last.y) > 1e-4) {
                pts.push({ x: first.x, y: first.y, z: 0 });
              }
            }
            lines.push({
              layer,
              color: aci,
              rgbHex: strokeRgbHex,
              rgb: [gs.strokeRgb[0], gs.strokeRgb[1], gs.strokeRgb[2]],
              lw: lwBucket,
              lwPt,
              dashPt,
              alpha: gs.strokeAlpha,
              lineCap: gs.lineCap,
              lineJoin: gs.lineJoin,
              pts
            });
          }
        } else if (doFill) {
          // Recover AutoCAD wide-polyline thin filled ribbons into clean single centerlines
          const ribbons = extractedRibbons;
          if (ribbons) {
            for (let i = 0; i < ribbons.length; i++) {
              const rPts = ribbons[i];
              // Deduplicate paired triangles that share the same diagonal!
              const k1 = `${Math.round(rPts[0].x * 2)},${Math.round(rPts[0].y * 2)}`;
              const k2 = `${Math.round(rPts[1].x * 2)},${Math.round(rPts[1].y * 2)}`;
              const key = layer + '|' + (k1 < k2 ? `${k1}_${k2}` : `${k2}_${k1}`);
              if (!ribbonSeen.has(key)) {
                ribbonSeen.add(key);
                lines.push({
                  layer,
                  color: aci,
                  rgbHex,
                  rgb: [rgb[0], rgb[1], rgb[2]],
                  lw: Math.max(1, lwBucket),
                  lwPt,
                  alpha: gs.fillAlpha,
                  isRibbon: true,
                  pts: rPts
                });
              }
            }
          }
        }

        subpaths = [];
        curSub = null;
        curPt = null;
      };

      const emitTextStr = (tokVal) => {
        const decFn = fontDecoders.get(gs.fontKey);
        let txt = decFn ? decFn(tokVal) : (tokVal && tokVal.__hex ? decodePdfStringBytes(tokVal.raw) : String(tokVal || ''));
        txt = txt.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
        if (!txt) return;
        const m = mulMat(gs.ctm, textMat);
        texts.push({
          x: m[4],
          y: m[5],
          z: 0,
          text: txt,
          layer: curLayer(),
          fontSize: Math.abs(gs.fontSize || 10),
          renderMode: gs.textRenderMode || 0,
          rgbHex: rgbToHex(gs.fillRgb[0], gs.fillRgb[1], gs.fillRgb[2]),
          strokeHex: rgbToHex(gs.strokeRgb[0], gs.strokeRgb[1], gs.strokeRgb[2]),
          alpha: gs.fillAlpha,
          _pX: { x: m[0] + m[4], y: m[1] + m[5] },
          _pY: { x: m[2] + m[4], y: m[3] + m[5] }
        });
      };

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.t !== 'op') {
          args.push(tok.v);
          continue;
        }
        const op = tok.v;

        switch (op) {
          case 'q':
            gsStack.push(cloneState(gs));
            break;
          case 'Q':
            if (gsStack.length > 0) Object.assign(gs, gsStack.pop());
            break;
          case 'cm':
            if (args.length >= 6) {
              const m6 = args.slice(-6).map(Number);
              gs.ctm = mulMat(gs.ctm, m6);
            }
            break;
          case 'w':
            if (args.length >= 1) {
              const lwVal = Number(args[args.length - 1]);
              gs.lineWidth = Number.isFinite(lwVal) ? lwVal : 0;
            }
            break;
          case 'J':
            if (args.length >= 1) gs.lineCap = Number(args[args.length - 1]) || 0;
            break;
          case 'j':
            if (args.length >= 1) gs.lineJoin = Number(args[args.length - 1]) || 0;
            break;
          case 'd':
            if (args.length >= 2 && Array.isArray(args[args.length - 2])) {
              const arr = args[args.length - 2].map(Number).filter((v) => Number.isFinite(v) && v >= 0);
              gs.dash = arr.length > 0 ? arr : null;
              gs.dashPhase = Number(args[args.length - 1]) || 0;
            }
            break;
          case 'gs':
            if (args.length >= 1) {
              const gKey = String(args[args.length - 1]).replace(/^\//, '');
              const gObj = doc.resolve(extGState[gKey]);
              if (gObj && typeof gObj === 'object') {
                if (gObj.ca != null && Number.isFinite(Number(gObj.ca))) gs.fillAlpha = Math.max(0, Math.min(1, Number(gObj.ca)));
                if (gObj.CA != null && Number.isFinite(Number(gObj.CA))) gs.strokeAlpha = Math.max(0, Math.min(1, Number(gObj.CA)));
                if (gObj.LW != null && Number.isFinite(Number(gObj.LW))) gs.lineWidth = Number(gObj.LW);
                if (gObj.LC != null && Number.isFinite(Number(gObj.LC))) gs.lineCap = Number(gObj.LC);
                if (gObj.LJ != null && Number.isFinite(Number(gObj.LJ))) gs.lineJoin = Number(gObj.LJ);
              }
            }
            break;
          case 'RG':
            if (args.length >= 3) gs.strokeRgb = args.slice(-3).map(Number);
            break;
          case 'rg':
            if (args.length >= 3) gs.fillRgb = args.slice(-3).map(Number);
            break;
          case 'G':
            if (args.length >= 1) { const g = Number(args[args.length - 1]); gs.strokeRgb = [g, g, g]; }
            break;
          case 'g':
            if (args.length >= 1) { const g = Number(args[args.length - 1]); gs.fillRgb = [g, g, g]; }
            break;
          case 'K':
            if (args.length >= 4) {
              const [c, m, y, k] = args.slice(-4).map(Number);
              gs.strokeRgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
            }
            break;
          case 'k':
            if (args.length >= 4) {
              const [c, m, y, k] = args.slice(-4).map(Number);
              gs.fillRgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
            }
            break;
          case 'SC':
          case 'SCN': {
            const nums = [];
            for (let k = args.length - 1; k >= 0 && typeof args[k] === 'number'; k--) nums.unshift(args[k]);
            if (nums.length >= 4) {
              const [c, m, y, kk] = nums.slice(-4);
              gs.strokeRgb = [(1 - c) * (1 - kk), (1 - m) * (1 - kk), (1 - y) * (1 - kk)];
            } else if (nums.length >= 3) gs.strokeRgb = nums.slice(-3);
            else if (nums.length === 1) gs.strokeRgb = [nums[0], nums[0], nums[0]];
            break;
          }
          case 'sc':
          case 'scn': {
            const nums = [];
            for (let k = args.length - 1; k >= 0 && typeof args[k] === 'number'; k--) nums.unshift(args[k]);
            if (nums.length >= 4) {
              const [c, m, y, kk] = nums.slice(-4);
              gs.fillRgb = [(1 - c) * (1 - kk), (1 - m) * (1 - kk), (1 - y) * (1 - kk)];
            } else if (nums.length >= 3) gs.fillRgb = nums.slice(-3);
            else if (nums.length === 1) gs.fillRgb = [nums[0], nums[0], nums[0]];
            break;
          }
          case 'BDC': {
            const tag = args.length >= 2 ? String(args[args.length - 2]) : '';
            const prop = args.length >= 1 ? args[args.length - 1] : null;
            if (tag === '/OC') {
              let lName = curLayer();
              if (typeof prop === 'string' && prop.startsWith('/')) {
                const pKey = prop.slice(1);
                lName = tagToLayer.get(pKey) || pKey;
              } else if (prop && typeof prop === 'object' && prop.Name) {
                lName = String(prop.Name);
              }
              gs.ocStack.push(lName);
            } else {
              gs.ocStack.push(curLayer());
            }
            break;
          }
          case 'BMC':
            gs.ocStack.push(curLayer());
            break;
          case 'EMC':
            if (gs.ocStack.length > 0) gs.ocStack.pop();
            break;

          // --- Path Construction ---
          case 'm':
            if (args.length >= 2) {
              const p = applyMat(gs.ctm, Number(args[args.length - 2]), Number(args[args.length - 1]));
              curPt = { x: p.x, y: p.y, z: 0 };
              curSub = { pts: [curPt], closed: false, hasCurve: false };
              subpaths.push(curSub);
            }
            break;
          case 'l':
            if (args.length >= 2 && curSub) {
              const p = applyMat(gs.ctm, Number(args[args.length - 2]), Number(args[args.length - 1]));
              curPt = { x: p.x, y: p.y, z: 0 };
              curSub.pts.push(curPt);
            }
            break;
          case 'c':
            if (args.length >= 6 && curSub && curPt) {
              const n = args.length;
              const p1 = applyMat(gs.ctm, Number(args[n - 6]), Number(args[n - 5]));
              const p2 = applyMat(gs.ctm, Number(args[n - 4]), Number(args[n - 3]));
              const p3 = applyMat(gs.ctm, Number(args[n - 2]), Number(args[n - 1]));
              const seg = tessellateCubic(curPt, p1, p2, p3, 4);
              for (let k = 0; k < seg.length; k++) curSub.pts.push(seg[k]);
              curPt = seg[seg.length - 1];
              curSub.hasCurve = true;
            }
            break;
          case 'v':
            if (args.length >= 4 && curSub && curPt) {
              const n = args.length;
              const p2 = applyMat(gs.ctm, Number(args[n - 4]), Number(args[n - 3]));
              const p3 = applyMat(gs.ctm, Number(args[n - 2]), Number(args[n - 1]));
              const seg = tessellateCubic(curPt, curPt, p2, p3, 4);
              for (let k = 0; k < seg.length; k++) curSub.pts.push(seg[k]);
              curPt = seg[seg.length - 1];
              curSub.hasCurve = true;
            }
            break;
          case 'y':
            if (args.length >= 4 && curSub && curPt) {
              const n = args.length;
              const p1 = applyMat(gs.ctm, Number(args[n - 4]), Number(args[n - 3]));
              const p3 = applyMat(gs.ctm, Number(args[n - 2]), Number(args[n - 1]));
              const seg = tessellateCubic(curPt, p1, p3, p3, 4);
              for (let k = 0; k < seg.length; k++) curSub.pts.push(seg[k]);
              curPt = seg[seg.length - 1];
              curSub.hasCurve = true;
            }
            break;
          case 're':
            if (args.length >= 4) {
              const n = args.length;
              const x = Number(args[n - 4]), y = Number(args[n - 3]);
              const w = Number(args[n - 2]), h = Number(args[n - 1]);
              const p0 = applyMat(gs.ctm, x, y);
              const p1 = applyMat(gs.ctm, x + w, y);
              const p2 = applyMat(gs.ctm, x + w, y + h);
              const p3 = applyMat(gs.ctm, x, y + h);
              curSub = {
                pts: [{ x: p0.x, y: p0.y, z: 0 }, { x: p1.x, y: p1.y, z: 0 }, { x: p2.x, y: p2.y, z: 0 }, { x: p3.x, y: p3.y, z: 0 }],
                closed: true,
                hasCurve: false
              };
              curPt = curSub.pts[0];
              subpaths.push(curSub);
            }
            break;
          case 'h':
            if (curSub) curSub.closed = true;
            break;

          // --- Path Painting & Clipping ---
          case 'S':
            flushPath(true, false, false);
            break;
          case 's':
            if (curSub) curSub.closed = true;
            flushPath(true, false, false);
            break;
          case 'f':
          case 'F':
            flushPath(false, true, false);
            break;
          case 'f*':
            flushPath(false, true, true);
            break;
          case 'B':
            flushPath(true, true, false);
            break;
          case 'B*':
            flushPath(true, true, true);
            break;
          case 'b':
            if (curSub) curSub.closed = true;
            // For AutoCAD ribbon pairs (`h b`), prefer ribbon extraction over raw triangle strokes!
            if (subpaths.length > 0 && subpaths.every((sp) => sp.closed && sp.pts.length <= 4)) {
              flushPath(false, true, false);
            } else {
              flushPath(true, true, false);
            }
            break;
          case 'b*':
            if (curSub) curSub.closed = true;
            if (subpaths.length > 0 && subpaths.every((sp) => sp.closed && sp.pts.length <= 4)) {
              flushPath(false, true, true);
            } else {
              flushPath(true, true, true);
            }
            break;
          case 'n':
            // End path without stroking/filling (e.g., after W clipping rectangle!)
            subpaths = [];
            curSub = null;
            curPt = null;
            break;
          case 'W':
          case 'W*':
            // Clipping path operator — wait for 'n' (do not flush as pipe!)
            break;

          // --- Text Operators ---
          case 'BT':
            inText = true;
            textMat = [1, 0, 0, 1, 0, 0];
            textLineMat = [1, 0, 0, 1, 0, 0];
            break;
          case 'ET':
            inText = false;
            break;
          case 'Tf':
            if (args.length >= 2) {
              const fk = String(args[args.length - 2]).replace(/^\//, '');
              gs.fontKey = fk;
              gs.fontSize = Number(args[args.length - 1]) || 10;
            }
            break;
          case 'TL':
            if (args.length >= 1) gs.textLeading = Number(args[args.length - 1]) || 0;
            break;
          case 'Tr':
            if (args.length >= 1) gs.textRenderMode = Number(args[args.length - 1]) || 0;
            break;
          case 'Tm':
            if (args.length >= 6) {
              textMat = args.slice(-6).map(Number);
              textLineMat = textMat.slice();
            }
            break;
          case 'Td':
            if (args.length >= 2) {
              const tx = Number(args[args.length - 2]), ty = Number(args[args.length - 1]);
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, tx, ty]);
              textMat = textLineMat.slice();
            }
            break;
          case 'TD':
            if (args.length >= 2) {
              const tx = Number(args[args.length - 2]), ty = Number(args[args.length - 1]);
              gs.textLeading = -ty;
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, tx, ty]);
              textMat = textLineMat.slice();
            }
            break;
          case 'T*':
            textLineMat = mulMat(textLineMat, [1, 0, 0, 1, 0, -gs.textLeading]);
            textMat = textLineMat.slice();
            break;
          case 'Tj':
            if (inText && args.length >= 1) emitTextStr(args[args.length - 1]);
            break;
          case "'":
            if (inText && args.length >= 1) {
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, 0, -gs.textLeading]);
              textMat = textLineMat.slice();
              emitTextStr(args[args.length - 1]);
            }
            break;
          case '"':
            if (inText && args.length >= 3) {
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, 0, -gs.textLeading]);
              textMat = textLineMat.slice();
              emitTextStr(args[args.length - 1]);
            }
            break;
          case 'TJ':
            if (inText && args.length >= 1 && Array.isArray(args[args.length - 1])) {
              const arr = args[args.length - 1];
              const decFn = fontDecoders.get(gs.fontKey);
              let joined = '';
              for (let k = 0; k < arr.length; k++) {
                const it = arr[k];
                if (typeof it === 'number') {
                  if (it < -180) joined += ' ';
                } else {
                  joined += decFn ? decFn(it) : (it && it.__hex ? decodePdfStringBytes(it.raw) : String(it || ''));
                }
              }
              joined = joined.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
              if (joined) {
                const m = mulMat(gs.ctm, textMat);
                texts.push({
                  x: m[4],
                  y: m[5],
                  z: 0,
                  text: joined,
                  layer: curLayer(),
                  fontSize: Math.abs(gs.fontSize || 10),
                  renderMode: gs.textRenderMode || 0,
                  rgbHex: rgbToHex(gs.fillRgb[0], gs.fillRgb[1], gs.fillRgb[2]),
                  strokeHex: rgbToHex(gs.strokeRgb[0], gs.strokeRgb[1], gs.strokeRgb[2]),
                  alpha: gs.fillAlpha,
                  _pX: { x: m[0] + m[4], y: m[1] + m[5] },
                  _pY: { x: m[2] + m[4], y: m[3] + m[5] }
                });
              }
            }
            break;

          // --- XObjects (/Do -> Form XObject recursion OR Image tracking) ---
          case 'Do':
            if (args.length >= 1) {
              const xKey = String(args[args.length - 1]).replace(/^\//, '');
              const xRef = xobjs[xKey];
              const xEntry = doc.getEntry(xRef);
              const xVal = xEntry ? xEntry.val : doc.resolve(xRef);
              if (xVal && xVal.Subtype === '/Form' && xEntry) {
                const formBytes = await doc.getStreamBytes(xEntry);
                if (formBytes) {
                  const subGs = cloneState(gs);
                  const fm = doc.resolve(xVal.Matrix);
                  if (Array.isArray(fm) && fm.length === 6) subGs.ctm = mulMat(subGs.ctm, fm.map(Number));
                  await runStreamBlock(bytesToLatin1(formBytes, 0, formBytes.length), xVal.Resources || res, subGs, [], depth + 1);
                }
              } else if (xVal && xVal.Subtype === '/Image' && xEntry) {
                const p0 = applyMat(gs.ctm, 0, 0);
                const p1 = applyMat(gs.ctm, 1, 1);
                placedImages.push({
                  entry: xEntry,
                  minX: Math.min(p0.x, p1.x), maxX: Math.max(p0.x, p1.x),
                  minY: Math.min(p0.y, p1.y), maxY: Math.max(p0.y, p1.y),
                  area: Math.abs((p1.x - p0.x) * (p1.y - p0.y))
                });
              }
            }
            break;

          default:
            break;
        }
        args.length = 0;
      }
    }

    // Gather all page content streams in exact sequence
    const contentsRef = page.dict.Contents;
    const contentEntries = [];
    if (contentsRef && contentsRef.__ref) {
      const resolved = doc.resolve(contentsRef);
      if (Array.isArray(resolved)) {
        resolved.forEach((r) => { const e = doc.getEntry(r); if (e) contentEntries.push(e); });
      } else {
        const e = doc.getEntry(contentsRef);
        if (e) contentEntries.push(e);
      }
    } else if (Array.isArray(contentsRef)) {
      contentsRef.forEach((r) => { const e = doc.getEntry(r); if (e) contentEntries.push(e); });
    }

    const gs = createState();
    const gsStack = [];
    for (let i = 0; i < contentEntries.length; i++) {
      const sBytes = await doc.getStreamBytes(contentEntries[i]);
      if (!sBytes || sBytes.length === 0) continue;
      await runStreamBlock(bytesToLatin1(sBytes, 0, sBytes.length), page.resources, gs, gsStack, 0);
    }

    // Extract AutoCAD SHX Text Annotations (/Annots with /T (AutoCAD SHX Text))
    const annotsArr = doc.resolve(page.dict.Annots);
    let shxAnnotCount = 0;
    if (Array.isArray(annotsArr)) {
      for (let i = 0; i < annotsArr.length; i++) {
        const an = doc.resolve(annotsArr[i]);
        if (!an || typeof an !== 'object') continue;
        const title = an.T ? (an.T.__hex ? decodePdfStringBytes(an.T.raw) : String(an.T)) : '';
        const cont = an.Contents ? (an.Contents.__hex ? decodePdfStringBytes(an.Contents.raw) : decodePdfStringBytes(String(an.Contents))) : '';
        const rect = doc.resolve(an.Rect);
        if (cont && cont.trim() && Array.isArray(rect) && rect.length >= 4 && (/AutoCAD SHX Text/i.test(title) || an.Subtype === '/Text' || an.Subtype === '/FreeText')) {
          texts.push({
            x: (Number(rect[0]) + Number(rect[2])) * 0.5,
            y: (Number(rect[1]) + Number(rect[3])) * 0.5,
            z: 0,
            text: cont.trim(),
            layer: 'SHX_TEXT',
            isAnnot: true
          });
          shxAnnotCount++;
        }
      }
    }

    // --- Determine Best Real-World Scale from /VP Viewports ---
    // If multiple /VP exist (e.g., outer A0 Paper Frame vs inner Model-Space Drawing Viewport),
    // pick the tightest viewport covering >= 65% of pipe-like lines!
    let activeVp = null;
    if (viewports.length === 1) {
      activeVp = viewports[0];
    } else if (viewports.length > 1) {
      const pipeLike = lines.filter((l) => /(pipe|sewer|sever|propos|water|main|line)/i.test(l.layer));
      const testSet = pipeLike.length >= 20 ? pipeLike : lines;
      const sampleStep = Math.max(1, Math.floor(testSet.length / 600));
      const scored = viewports.map((vp) => {
        let inside = 0, total = 0;
        for (let i = 0; i < testSet.length; i += sampleStep) {
          const p = testSet[i].pts[0];
          total++;
          if (p.x >= vp.minX - 5 && p.x <= vp.maxX + 5 && p.y >= vp.minY - 5 && p.y <= vp.maxY + 5) inside++;
        }
        return { vp, ratio: total > 0 ? inside / total : 0 };
      });
      const covering = scored.filter((s) => s.ratio >= 0.65).sort((a, b) => a.vp.area - b.vp.area);
      activeVp = covering.length > 0 ? covering[0].vp : scored.sort((a, b) => b.ratio - a.ratio)[0].vp;
    }

    const ptToWorld = activeVp ? activeVp.factor : 1.0;

    // --- Apply Page /Rotate (so Rotate 270 A0 sheets open upright / North-up) + /VP Scale ---
    const mbW = Math.abs((mediaBox[2] || 612) - (mediaBox[0] || 0));
    const mbH = Math.abs((mediaBox[3] || 792) - (mediaBox[1] || 0));
    const rot = page.rotate;
    function transformPt(x, y) {
      let rx = x, ry = y;
      if (rot === 90) { rx = y; ry = mbW - x; }
      else if (rot === 180) { rx = mbW - x; ry = mbH - y; }
      else if (rot === 270) { rx = mbH - y; ry = x; }
      return { x: rx * ptToWorld, y: ry * ptToWorld };
    }

    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const pts = ln.pts;
      for (let j = 0; j < pts.length; j++) {
        const tp = transformPt(pts[j].x, pts[j].y);
        pts[j].x = tp.x;
        pts[j].y = tp.y;
      }
      if (ln.lwPt != null) ln.lwWorld = ln.lwPt * ptToWorld;
      if (Array.isArray(ln.dashPt)) ln.dashWorld = ln.dashPt.map((d) => d * ptToWorld);
    }
    for (let i = 0; i < visualFills.length; i++) {
      const vf = visualFills[i];
      for (let r = 0; r < vf.ptsList.length; r++) {
        const ring = vf.ptsList[r];
        for (let j = 0; j < ring.length; j++) {
          const tp = transformPt(ring[j].x, ring[j].y);
          ring[j].x = tp.x;
          ring[j].y = tp.y;
        }
      }
      if (vf.lwPt > 0) vf.lwWorld = vf.lwPt * ptToWorld;
    }
    for (let i = 0; i < visualCircles.length; i++) {
      const vc = visualCircles[i];
      const tp = transformPt(vc.x, vc.y);
      vc.x = tp.x;
      vc.y = tp.y;
      vc.r = vc.r * ptToWorld;
      if (vc.lwPt != null) vc.lwWorld = vc.lwPt * ptToWorld;
    }
    for (let i = 0; i < points.length; i++) {
      const tp = transformPt(points[i].x, points[i].y);
      points[i].x = tp.x;
      points[i].y = tp.y;
    }
    for (let i = 0; i < texts.length; i++) {
      const tx = texts[i];
      const tp = transformPt(tx.x, tx.y);
      if (tx._pX && tx._pY) {
        const tpX = transformPt(tx._pX.x, tx._pX.y);
        const tpY = transformPt(tx._pY.x, tx._pY.y);
        tx.rotWorld = Math.atan2(tpX.y - tp.y, tpX.x - tp.x);
        tx.worldH = Math.hypot(tpY.x - tp.x, tpY.y - tp.y) * (tx.fontSize || 10);
        delete tx._pX;
        delete tx._pY;
      }
      tx.x = tp.x;
      tx.y = tp.y;
      // Convert explicit OHT / ELSR / CWR / ESR text labels into source markers so WaterLite auto-detects the source!
      const txt = tx.text || '';
      if (/^(?:ELSR|OHT|OHSR|ESR|GSR|CWR|OVERHEAD\s*TANK)\b/i.test(txt) && txt.length <= 36 && !/legend|table|summary|proposed\s+work/i.test(txt)) {
        points.push({
          x: tp.x,
          y: tp.y,
          z: 0,
          layer: tx.layer,
          block: 'OHT_SOURCE'
        });
      }
    }

    const mbX0 = Number(mediaBox[0]) || 0, mbY0 = Number(mediaBox[1]) || 0;
    const mbX1 = Number(mediaBox[2]) || 612, mbY1 = Number(mediaBox[3]) || 792;
    const mbCorners = [
      transformPt(mbX0, mbY0), transformPt(mbX1, mbY0),
      transformPt(mbX1, mbY1), transformPt(mbX0, mbY1)
    ];
    const pageBox = {
      minX: Math.min(mbCorners[0].x, mbCorners[1].x, mbCorners[2].x, mbCorners[3].x),
      maxX: Math.max(mbCorners[0].x, mbCorners[1].x, mbCorners[2].x, mbCorners[3].x),
      minY: Math.min(mbCorners[0].y, mbCorners[1].y, mbCorners[2].y, mbCorners[3].y),
      maxY: Math.max(mbCorners[0].y, mbCorners[1].y, mbCorners[2].y, mbCorners[3].y)
    };

    // Detect vector-only OHT / ELSR tank symbol clusters (e.g. AutoCAD exploded 20-line ELSR blocks with no circles/texts)
    const srcLayerHasPt = new Set(points.map((p) => (p.layer || '').toLowerCase()));
    const elsrLinesByLayer = new Map();
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (/^(elsr|oht|ohsr|esr|gsr|cwr)$/i.test(ln.layer || '') && !srcLayerHasPt.has((ln.layer || '').toLowerCase())) {
        let arr = elsrLinesByLayer.get(ln.layer);
        if (!arr) { arr = []; elsrLinesByLayer.set(ln.layer, arr); }
        arr.push(ln);
      }
    }
    if (elsrLinesByLayer.size > 0) {
      elsrLinesByLayer.forEach((arr, lName) => {
        const clusters = [];
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i].pts[0];
          let cl = null;
          for (let c = 0; c < clusters.length; c++) {
            if (Math.hypot(clusters[c].cx - p.x, clusters[c].cy - p.y) <= 45) { cl = clusters[c]; break; }
          }
          if (!cl) {
            cl = { cx: p.x, cy: p.y, minX: p.x, maxX: p.x, minY: p.y, maxY: p.y, n: 0 };
            clusters.push(cl);
          }
          cl.cx = (cl.cx * cl.n + p.x) / (cl.n + 1);
          cl.cy = (cl.cy * cl.n + p.y) / (cl.n + 1);
          if (p.x < cl.minX) cl.minX = p.x; if (p.x > cl.maxX) cl.maxX = p.x;
          if (p.y < cl.minY) cl.minY = p.y; if (p.y > cl.maxY) cl.maxY = p.y;
          cl.n++;
        }
        clusters.forEach((cl) => {
          const span = Math.max(cl.maxX - cl.minX, cl.maxY - cl.minY);
          if (cl.n >= 4 && span <= 70) {
            points.push({ x: cl.cx, y: cl.cy, z: 0, layer: lName, block: 'ELSR' });
          }
        });
      });
    }

    // --- Check Scanned / Image-Only PDF Status + Hybrid Embedded Images ---
    const isScanned = lines.length < 25 && placedImages.length > 0;
    let underlayImage = null;
    const visualImages = [];
    if (isScanned || opts.extractImages || placedImages.length > 0) {
      const sortedImgs = placedImages.slice().sort((a, b) => b.area - a.area);
      const maxExtract = (isScanned || opts.extractImages) ? 6 : 6;
      for (let i = 0; i < sortedImgs.length && visualImages.length < maxExtract; i++) {
        const extracted = await extractImageDataUrl(doc, sortedImgs[i].entry);
        if (extracted) {
          const p0 = transformPt(sortedImgs[i].minX, sortedImgs[i].minY);
          const p1 = transformPt(sortedImgs[i].maxX, sortedImgs[i].maxY);
          const imgObj = {
            dataUrl: extracted.dataUrl,
            pixelWidth: extracted.width,
            pixelHeight: extracted.height,
            minX: Math.min(p0.x, p1.x),
            maxX: Math.max(p0.x, p1.x),
            minY: Math.min(p0.y, p1.y),
            maxY: Math.max(p0.y, p1.y)
          };
          if (!underlayImage && (isScanned || opts.extractImages)) underlayImage = imgObj;
          if (!isScanned) visualImages.push(imgObj);
          if (isScanned && underlayImage && visualImages.length === 0) break;
        }
      }
    }

    // --- Universal Layerless Vector PDF Auto-Splitting (Color + LineWidth Virtual Layers) ---
    // When a PDF has 0 AutoCAD OCG layers (e.g., plotted with "Include Layer Information" OFF),
    // split geometry by exact RGB Color + LineWidth and auto-vote the true pipe virtual layer(s) using pipe labels!
    const isLayerlessPdf = doc.ocgNames.size === 0 && lines.length >= 25;
    const autoPipeVirtualLayers = new Set();
    if (isLayerlessPdf) {
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (ln.layer && ln.layer !== '0') continue;
        const rgb = ln.rgb || [0, 0, 0];
        const q = quantizeRgbKey(rgb[0], rgb[1], rgb[2]);
        const wTag = ln.isRibbon ? `Ribbon` : `W${ln.lw ?? 0}`;
        ln.layer = `PDF_${q.name}_${wTag} (${q.hex})`;
      }

      // Split Layer-0 texts into semantic virtual layers (Levels / Nodes / Pipe Labels / Landmarks)
      for (let i = 0; i < texts.length; i++) {
        const tx = texts[i];
        if (tx.layer && tx.layer !== '0') continue;
        const s = (tx.text || '').trim();
        if (/^(?:G\.?L\.?|R\.?L\.?|E\.?L\.?)\s*[:=-]?\s*100(?:\.0+)?$/i.test(s)) {
          tx.layer = 'PDF_Text_Legend';
        } else if (/^\d{2,3}\.\d{1,3}$/.test(s) || /^(?:G\.?L\.?|E\.?L\.?|I\.?L\.?|R\.?L\.?)\s*[:=-]?\s*\d/i.test(s)) {
          tx.layer = 'Jn_Elevation';
        } else if (/^(?:J|JN|MH|M|OHT|ELSR|ESR|CWR)[-\s_]?\d+/i.test(s) || /^(?:ELSR|OHT|OHSR|TANK)\b/i.test(s)) {
          tx.layer = 'PDF_Text_Nodes';
        } else if (/^(?:P|CO)[-\s_]?\d+/i.test(s) || /^(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|D|DN|Ø)[-\s_]?\d{2,4}/i.test(s) || /^L\s*[:=-]?\s*\d+(?:\.\d+)?\s*m?$/i.test(s)) {
          tx.layer = 'PDF_Text_Pipes';
        } else {
          tx.layer = 'PDF_Text_Landmarks';
        }
      }

      // Compute parallel-pair ratio for each virtual layer to universally separate
      // double-line road edges / pipe casings (95-100% parallel twins 0.3-12m apart) from true single-centerline pipes (0-10%)!
      const linesByLayer = new Map();
      for (let i = 0; i < lines.length; i++) {
        const lName = lines[i].layer;
        let arr = linesByLayer.get(lName);
        if (!arr) { arr = []; linesByLayer.set(lName, arr); }
        arr.push(lines[i]);
      }

      const parallelRatioByLayer = new Map();
      linesByLayer.forEach((arr, lName) => {
        if (arr.length < 6) { parallelRatioByLayer.set(lName, 0); return; }
        // Fast spatial grid of line midpoints for O(N) parallel-twin check
        const mCell = 15;
        const mGrid = new Map();
        const meta = [];
        for (let i = 0; i < arr.length; i++) {
          const pts = arr[i].pts;
          const p0 = pts[0], p1 = pts[pts.length - 1];
          const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          const mx = (p0.x + p1.x) * 0.5, my = (p0.y + p1.y) * 0.5;
          const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          const item = { i, len, mx, my, ang };
          meta.push(item);
          if (len >= 4) {
            const k = `${Math.floor(mx / mCell)},${Math.floor(my / mCell)}`;
            let b = mGrid.get(k); if (!b) { b = []; mGrid.set(k, b); }
            b.push(item);
          }
        }
        let tested = 0, paired = 0;
        const step = Math.max(1, Math.floor(meta.length / 220));
        for (let i = 0; i < meta.length; i += step) {
          const a = meta[i];
          if (a.len < 4) continue;
          tested++;
          const cx = Math.floor(a.mx / mCell), cy = Math.floor(a.my / mCell);
          let hasTwin = false;
          for (let dx = -1; dx <= 1 && !hasTwin; dx++) {
            for (let dy = -1; dy <= 1 && !hasTwin; dy++) {
              const b = mGrid.get(`${cx + dx},${cy + dy}`);
              if (!b) continue;
              for (let j = 0; j < b.length; j++) {
                const o = b[j];
                if (o.i === a.i) continue;
                if (Math.abs(a.len - o.len) > Math.max(a.len, o.len) * 0.35) continue;
                const dm = Math.hypot(o.mx - a.mx, o.my - a.my);
                if (dm < 1.2 || dm > 12) continue; // Real road edges are >= 1.2m wide (never reject 0.25-0.8m double-stroked DI pipes!)
                if (Math.abs(Math.sin(a.ang - o.ang)) < 0.22) { hasTwin = true; break; }
              }
            }
          }
          if (hasTwin) paired++;
        }
        parallelRatioByLayer.set(lName, tested >= 4 ? paired / tested : 0);
      });

      const isParallelRoadEdge = (lName) => (parallelRatioByLayer.get(lName) || 0) >= 0.55;

      // Primary universal detector when junction circles exist:
      // Real single-centerline pipes start & end right on CIRCLE_NODE points AND are NOT parallel road edges!
      const circleNodes = points.filter((p) => p.block === 'CIRCLE_NODE');
      if (circleNodes.length >= 10) {
        const cCell = 5;
        const cGrid = new Map();
        for (let i = 0; i < circleNodes.length; i++) {
          const p = circleNodes[i];
          const k = `${Math.floor(p.x / cCell)},${Math.floor(p.y / cCell)}`;
          let a = cGrid.get(k); if (!a) { a = []; cGrid.set(k, a); }
          a.push(p);
        }
        const nearCircle = (pt) => {
          const cx = Math.floor(pt.x / cCell), cy = Math.floor(pt.y / cCell);
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const a = cGrid.get(`${cx + dx},${cy + dy}`);
              if (!a) continue;
              for (let j = 0; j < a.length; j++) {
                if (Math.hypot(a[j].x - pt.x, a[j].y - pt.y) <= 2.5) return true;
              }
            }
          }
          return false;
        };
        linesByLayer.forEach((arr, lName) => {
          if (isParallelRoadEdge(lName)) return;
          // Evaluate on pipe-length segments (>= 3.5m) so short flow-arrow strokes (>) on DI-200 layers don't dilute hit rate!
          let longCnt = 0, bothHits = 0, anyHits = 0;
          for (let i = 0; i < arr.length; i++) {
            const pts = arr[i].pts;
            const segSpan = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
            if (segSpan < 2.5) continue;
            longCnt++;
            const h0 = nearCircle(pts[0]), h1 = nearCircle(pts[pts.length - 1]);
            if (h0 || h1) anyHits++;
            if (h0 && h1) bothHits++;
          }
          if (longCnt < 2) return;
          const bothRate = bothHits / longCnt;
          const anyRate = anyHits / longCnt;
          const minBoth = /_Ribbon\b/.test(lName) ? 2 : 2;
          if ((bothRate >= 0.30 && bothHits >= minBoth) || (anyRate >= 0.60 && anyHits >= 3)) {
            autoPipeVirtualLayers.add(lName);
          }
        });
      }

      // Complementary Pipe-Label & Explicit Diameter Voter (ALWAYS runs, NOT only when size===0!):
      // Rescues minority trunk-main color layers (e.g. DI-200 / DI-250 / DI-300 / HD-160 curved or ribbon pipes
      // making up only 1-5% of a zone!) using exact perpendicular segment distance to pipe labels!
      const pipeLabelTxts = texts.filter((t) => t.layer === 'PDF_Text_Pipes');
      const diaLabelRe = /^(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|RCC|D|DN|Ø)[-\s_]?\d{2,4}\b|^\d{2,4}\s*(?:mm)?\s*[-_\s]?(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|RCC)\b/i;
      if (pipeLabelTxts.length >= 3) {
        const cellSz = 25;
        const grid = new Map();
        const longCountByLayer = new Map();
        const insSeg = (ax, ay, bx, by, ln) => {
          const segLen = Math.hypot(bx - ax, by - ay);
          const steps = Math.max(1, Math.min(24, Math.ceil(segLen / cellSz)));
          const seenCell = new Set();
          for (let s = 0; s <= steps; s++) {
            const fx = ax + (bx - ax) * (s / steps);
            const fy = ay + (by - ay) * (s / steps);
            const k = `${Math.floor(fx / cellSz)},${Math.floor(fy / cellSz)}`;
            if (seenCell.has(k)) continue;
            seenCell.add(k);
            let a = grid.get(k); if (!a) { a = []; grid.set(k, a); }
            a.push({ ax, ay, bx, by, layer: ln.layer });
          }
        };
        for (let i = 0; i < lines.length; i++) {
          const ln = lines[i], pts = ln.pts;
          if (!pts || pts.length < 2 || isParallelRoadEdge(ln.layer)) continue;
          let polyLen = 0;
          for (let k = 0; k < pts.length - 1; k++) polyLen += Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y);
          if (polyLen < 1.0) continue; // keep curved pipe chords (>= 1.0m) while ignoring micro-ticks/glyphs
          longCountByLayer.set(ln.layer, (longCountByLayer.get(ln.layer) || 0) + 1);
          for (let k = 0; k < pts.length - 1; k++) {
            insSeg(pts[k].x, pts[k].y, pts[k + 1].x, pts[k + 1].y, ln);
          }
        }
        const votes = new Map();
        const diaVotes = new Map();
        const diaDistSum = new Map();
        const step = Math.max(1, Math.floor(pipeLabelTxts.length / 900));
        let totalVotes = 0;
        for (let i = 0; i < pipeLabelTxts.length; i += step) {
          const tx = pipeLabelTxts[i];
          const isExplicitDia = diaLabelRe.test((tx.text || '').trim());
          const cx = Math.floor(tx.x / cellSz), cy = Math.floor(tx.y / cellSz);
          let bestD = 15, bestLayer = null;
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const bucket = grid.get(`${cx + dx},${cy + dy}`);
              if (!bucket) continue;
              for (let b = 0; b < bucket.length; b++) {
                const seg = bucket[b];
                const sdx = seg.bx - seg.ax, sdy = seg.by - seg.ay;
                const l2 = sdx * sdx + sdy * sdy || 1;
                const u = Math.max(0, Math.min(1, ((tx.x - seg.ax) * sdx + (tx.y - seg.ay) * sdy) / l2));
                const d = Math.hypot(tx.x - (seg.ax + u * sdx), tx.y - (seg.ay + u * sdy));
                if (d < bestD) { bestD = d; bestLayer = seg.layer; }
              }
            }
          }
          if (bestLayer) {
            votes.set(bestLayer, (votes.get(bestLayer) || 0) + 1);
            totalVotes++;
            if (isExplicitDia && bestD <= 9.0) {
              diaVotes.set(bestLayer, (diaVotes.get(bestLayer) || 0) + 1);
              diaDistSum.set(bestLayer, (diaDistSum.get(bestLayer) || 0) + bestD);
            }
          }
        }
        if (totalVotes >= 3) {
          // 1. Primary label-voted layers (when circle detector found none)
          if (autoPipeVirtualLayers.size === 0) {
            votes.forEach((cnt, lName) => {
              const share = cnt / totalVotes;
              const lCnt = (longCountByLayer.get(lName) || 1);
              const purity = cnt / lCnt;
              if ((share >= 0.08 && purity >= 0.02) || (share >= 0.025 && purity >= 0.05 && cnt >= 4)) {
                autoPipeVirtualLayers.add(lName);
              }
            });
            if (autoPipeVirtualLayers.size === 0) {
              const top = Array.from(votes.entries()).sort((a, b) => b[1] - a[1])[0];
              if (top) autoPipeVirtualLayers.add(top[0]);
            }
          }
          // 2. Minority Trunk-Main Rescue (ALWAYS runs!):
          // Catches DI-200 / DI-250 / DI-300 / HD-160 layers even if only 1-2 pipes in a 1000-pipe zone!
          diaVotes.forEach((dCnt, lName) => {
            if (autoPipeVirtualLayers.has(lName)) return;
            const lCnt = longCountByLayer.get(lName) || 0;
            const vCnt = votes.get(lName) || 0;
            const avgD = (diaDistSum.get(lName) || 99) / Math.max(1, dCnt);
            if ((lCnt >= 2 && dCnt >= 2 && avgD <= 8.0) || (lCnt >= 1 && dCnt >= 1 && vCnt >= 2 && avgD <= 5.5)) {
              autoPipeVirtualLayers.add(lName);
            }
          });
        }
      }
    }

    // --- Build Layer Statistics (Exact WaterLiteDXF.parseDXF() Schema!) ---
    const layerStats = new Map();
    const getStat = (name) => {
      const k = name || '0';
      let st = layerStats.get(k);
      if (!st) {
        st = {
          name: k,
          lines: 0, points: 0, blocks: 0, texts: 0, nonzeroZ: 0,
          colors: new Map(), sampleTexts: [], sampleBlocks: new Set()
        };
        layerStats.set(k, st);
      }
      return st;
    };

    for (let i = 0; i < lines.length; i++) {
      const st = getStat(lines[i].layer);
      st.lines++;
      const c = lines[i].color || 7;
      st.colors.set(c, (st.colors.get(c) || 0) + 1);
    }
    for (let i = 0; i < points.length; i++) {
      const st = getStat(points[i].layer);
      st.points++;
      if (points[i].block) st.sampleBlocks.add(points[i].block);
    }
    for (let i = 0; i < texts.length; i++) {
      const st = getStat(texts[i].layer);
      st.texts++;
      if (st.sampleTexts.length < 10 && texts[i].text) st.sampleTexts.push(texts[i].text.slice(0, 48));
    }

    const DxfRef = root.WaterLiteDXF || (typeof require === 'function' ? require('./dxf_parser.js') : null);
    const aciToHexFn = DxfRef && DxfRef.aciToHex ? DxfRef.aciToHex : () => '#0284c7';

    const suggestRole = (st) => {
      if (isLayerlessPdf) {
        if (autoPipeVirtualLayers.has(st.name)) return 'pipe';
        if (st.name === 'Jn_Elevation') return 'level';
        if (st.name === 'PDF_Text_Nodes' || (st.name === '0' && st.points > 0)) return 'node';
        return 'ignore';
      }
      const n = st.name.toLowerCase();
      const txts = st.sampleTexts.join(' ');
      if (/^(freme|frame|title|legend|legends|north|sheet|dim|building|school|temple|mosque|tree|well|hp|h\.p\.|electric|transformer|transfermar|culvert|canal|pond|park|furniture|boundary|boundry|site boundary|w\.n\. boundary|n\.p\. border|house ?holds?|road text|sub division|polygon|tbm|water-dia|box|cl cart track|cart track|ar-hatch|bitumen|kachha|concrete|brick|ep|ep&dp|br|eerr|newroads|zoningplan|lineprimitive|akcon|sp)$/i.test(n)) {
        return 'ignore';
      }
      if (/(house ?hold|titleblock|title|legend|freme|frame|building|temple|mosque|school|tree|transformer|transfermar|north|cart ?track|drain|pond|canal|park|furniture|railway|border|boundary)/i.test(n)) {
        return 'ignore';
      }
      if (/^(pipe_length|pipe_dia|pipe_name|line_length|water-text|text|text123|shx_text|sewer-no)$/i.test(n)) {
        return 'ignore';
      }
      if (st.lines > 0 && /(pipe|sewer|sever|water ?line|propos|trunk|damaged|rising|dist|conduit|main|hdpe|upvc|di[-_\s]?\d|hd[-_\s]?\d|ci[-_\s]?\d|pvc|dn[-_\s]?\d|dia[-_\s]?\d|\b\d{2,4}\s*(?:mm|di|hd|hdpe|ci|pvc)\b|^(?:90|100|110|125|140|150|160|200|250|300|350|400|450|500|600)(?:mm)?$)/i.test(n)) {
        // Ignore pure legend/reference layer 'PIPE LINE' when actual sized PIPE* layers exist? Keep checked only if lines > 25 or no other pipe layer
        return 'pipe';
      }
      if (/(^level|^elev|elevation|jn_elevation|^gl$|^il$|invert ?level|^rl$|spot|^c$|water ?level)/i.test(n) && st.texts > 0) {
        return 'level';
      }
      if (/(^node|node_name|^mh|manhole|junction|^jn|elsr|oht|tank|reservoir|chamber|new tank)/i.test(n) && (st.blocks > 0 || st.points > 0 || st.texts > 0)) {
        return 'node';
      }
      if (st.lines === 0 && st.texts > 0 && /\b(gl|el|il)\s*[-=:]\s*\d+/i.test(txts)) {
        return 'node';
      }
      if (/^(cc|bt|boe|er|ilr|dr|nala|drain|road|cc road|road bt|il\.\.|sv|av|zone)$/i.test(n)) {
        return 'ignore';
      }
      return 'ignore';
    };

    const layers = Array.from(layerStats.values()).map((st) => {
      const isOff = Boolean(layerOffMap.get(st.name));
      const role = isOff ? 'ignore' : suggestRole(st);
      const topColors = Array.from(st.colors.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([aci, count]) => ({ aci, count, hex: aciToHexFn(aci) }));
      return {
        name: st.name,
        lines: st.lines,
        points: st.points,
        blocks: st.blocks,
        texts: st.texts,
        nonzeroZ: st.nonzeroZ,
        total: st.lines + st.points + st.blocks + st.texts,
        isOff,
        isFrozen: false,
        layerColor: topColors[0] ? topColors[0].aci : 7,
        colors: topColors,
        sampleTexts: st.sampleTexts,
        sampleBlocks: Array.from(st.sampleBlocks),
        suggestedRole: role
      };
    }).sort((a, b) => {
      const ha = a.isOff ? 1 : 0;
      const hb = b.isOff ? 1 : 0;
      if (ha !== hb) return ha - hb;
      return b.total - a.total;
    });

    // OCG Layered PDF Trunk-Main Rescue: if a visible non-clutter OCG line layer has explicit DI-200 / HD-160
    // diameter labels sitting right on its long segments (<= 8m), auto-select it as 'pipe' even with unusual CAD layer names!
    // STRICTLY exclude layer '0' (when named pipe layers exist), node/level layers, LINEPRIMITIVE, text/clutter layers,
    // and massive low-purity background layers (e.g., 11k background lines getting 3 stray votes).
    const inferDiaFn = DxfRef && DxfRef.inferDiaFromLayerName ? DxfRef.inferDiaFromLayerName : null;
    const namedPipeLayers = layers.filter((l) => !l.isOff && l.suggestedRole === 'pipe' && l.name !== '0');
    const sizedPipeLayers = namedPipeLayers.filter((l) => l.lines > 0 && (inferDiaFn ? inferDiaFn(l.name) !== null : /(?:pipe|di|hd|hdpe|ci|pvc|dn|dia)[_\s-]?\d{2,4}/i.test(l.name)));
    if (sizedPipeLayers.length >= 2) {
      // When explicit diameter-coded pipe layers (PIPE99, PIPE126, PIPE200...) exist, demote generic draft/legend layers!
      layers.forEach((l) => {
        if (l.suggestedRole !== 'pipe') return;
        const isSized = inferDiaFn ? inferDiaFn(l.name) !== null : /(?:pipe|di|hd|hdpe|ci|pvc|dn|dia)[_\s-]?\d{2,4}/i.test(l.name);
        if (!isSized && !/^pipes?$/i.test(l.name) && (/propos|pipe\s*line|center\s*line/i.test(l.name) || l.name === '0')) {
          l.suggestedRole = 'ignore';
        }
      });
    }

    if (!isLayerlessPdf && lines.length > 0 && texts.length > 0) {
      const diaRe = /^(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|RCC|D|DN|Ø)[-\s_]?\d{2,4}\b|^\d{2,4}\s*(?:mm)?\s*[-_\s]?(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|RCC)\b/i;
      const diaTxts = texts.filter((t) => diaRe.test((t.text || '').trim()));
      const ignoreOcgRe = /(house ?hold|titleblock|title|legend|legends|freme|frame|building|temple|mosque|church|school|tree|transfermar|transformer|north|cart ?track|drain|pond|canal|park|furniture|railway|border|boundary|boundry|hatch|bitumen|kachha|concrete|brick|road|sub ?division|tank ?site|zoningplan|newroads)|^(?:0|defpoints|cc|bt|er|eerr|boe|ilr|ep|ep&dp|br|hp|h\.p\.|zone|tbm|well|text|text123|shx_text|water-text|c|lineprimitive|akcon|sp|node|node_name|nodes|junction|jn|mh|manhole|elsr|oht|tank|reservoir|chamber|new tank|pipe_length|pipe_dia|pipe_name|line_length|sewer-no|water-dia|sv|av|box|dim|sheet|polygon|culvert|electric)$/i;
      const hasExplicitPipeLayers = layers.some((l) => !l.isOff && l.suggestedRole === 'pipe' && l.name !== '0');
      const candLayerSet = new Set(
        layers
          .filter((l) => !l.isOff && l.lines > 0 && l.suggestedRole !== 'node' && l.suggestedRole !== 'level'
            && !(hasExplicitPipeLayers && l.name === '0')
            && !ignoreOcgRe.test(l.name))
          .map((l) => l.name)
      );
      if (diaTxts.length >= 2 && candLayerSet.size > 0) {
        const cSz = 25;
        const oGrid = new Map();
        const longCountByOcg = new Map();
        for (let i = 0; i < lines.length; i++) {
          const ln = lines[i], pts = ln.pts;
          if (!pts || pts.length < 2 || !candLayerSet.has(ln.layer)) continue;
          let pLen = 0;
          for (let k = 0; k < pts.length - 1; k++) pLen += Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y);
          if (pLen < 1.0) continue;
          longCountByOcg.set(ln.layer, (longCountByOcg.get(ln.layer) || 0) + 1);
          for (let k = 0; k < pts.length - 1; k++) {
            const ax = pts[k].x, ay = pts[k].y, bx = pts[k + 1].x, by = pts[k + 1].y;
            const stp = Math.max(1, Math.min(20, Math.ceil(Math.hypot(bx - ax, by - ay) / cSz)));
            const seen = new Set();
            for (let s = 0; s <= stp; s++) {
              const fx = ax + (bx - ax) * (s / stp), fy = ay + (by - ay) * (s / stp);
              const key = `${Math.floor(fx / cSz)},${Math.floor(fy / cSz)}`;
              if (seen.has(key)) continue;
              seen.add(key);
              let b = oGrid.get(key); if (!b) { b = []; oGrid.set(key, b); }
              b.push({ ax, ay, bx, by, layer: ln.layer });
            }
          }
        }
        const oVotes = new Map();
        const oDist = new Map();
        for (let i = 0; i < diaTxts.length; i++) {
          const tx = diaTxts[i];
          const cx = Math.floor(tx.x / cSz), cy = Math.floor(tx.y / cSz);
          let bestD = 9.0, bestL = null;
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const b = oGrid.get(`${cx + dx},${cy + dy}`);
              if (!b) continue;
              for (let j = 0; j < b.length; j++) {
                const seg = b[j], sdx = seg.bx - seg.ax, sdy = seg.by - seg.ay;
                const l2 = sdx * sdx + sdy * sdy || 1;
                const u = Math.max(0, Math.min(1, ((tx.x - seg.ax) * sdx + (tx.y - seg.ay) * sdy) / l2));
                const d = Math.hypot(tx.x - (seg.ax + u * sdx), tx.y - (seg.ay + u * sdy));
                if (d < bestD) { bestD = d; bestL = seg.layer; }
              }
            }
          }
          if (bestL) {
            oVotes.set(bestL, (oVotes.get(bestL) || 0) + 1);
            oDist.set(bestL, (oDist.get(bestL) || 0) + bestD);
          }
        }
        layers.forEach((l) => {
          if (l.suggestedRole !== 'ignore' || l.isOff || !candLayerSet.has(l.name)) return;
          const v = oVotes.get(l.name) || 0;
          const lCnt = longCountByOcg.get(l.name) || 0;
          const purity = lCnt > 0 ? v / lCnt : 0;
          // Require both close proximity AND meaningful purity (>=3%, or >=5% when sized PIPE<n> layers already exist)
          const minPurity = sizedPipeLayers.length >= 2 ? 0.08 : 0.03;
          if (v >= 2 && (oDist.get(l.name) / v) <= 7.5 && purity >= minPurity) l.suggestedRole = 'pipe';
        });
      }
    }

    // If no pipe layer auto-detected, pick largest visible non-frame line layer
    if (!layers.some((l) => l.suggestedRole === 'pipe')) {
      const vis = layers.filter((l) => !l.isOff && l.lines > 0 && !/freme|frame|title|legend|border/i.test(l.name));
      if (vis.length > 0) vis[0].suggestedRole = 'pipe';
    }

    const isMessySingleLayer = !isLayerlessPdf && (layers.length <= 2 || (layers[0] && layers[0].name === '0' && layers[0].lines > lines.length * 0.75));

    return {
      header: { insunits: 6 },
      suggestedScale: 1.0, // Already scaled to real meters via /VP when present!
      layers,
      meta: {
        isPdf: true,
        isLayerlessPdf,
        autoPipeVirtualLayers: Array.from(autoPipeVirtualLayers),
        pageCount: doc.pages.length,
        pageIndex,
        rotate: rot,
        isScanned,
        imageCount: placedImages.length,
        underlayImage,
        shxAnnotCount,
        vpCount: viewports.length,
        pdfScaleInfo: activeVp
          ? { source: 'viewport', factor: Number(activeVp.factor.toFixed(5)), unit: activeVp.unit, calibrated: true }
          : { source: 'paper-pts', factor: 1.0, unit: 'pt', calibrated: false },
        splineCount: 0,
        ellipseCount: 0,
        blockDefsCount: 0,
        blockLinesTotal: 0,
        hiddenLayersCount: layers.filter((l) => l.isOff).length,
        paperSpaceSkipped: 0,
        isMessySingleLayer
      },
      raw: {
        lines,
        points,
        texts,
        blocks: {},
        visual: {
          fills: visualFills,
          circles: visualCircles,
          images: visualImages,
          pageBox,
          hasRibbonFills: visualFills.some((f) => f.isRibbonFill)
        }
      }
    };
  }

  /**
   * Render ALL original PDF vector lines & landmark labels onto an offscreen high-res PNG canvas
   * aligned 1:1 in world meters so the user can verify the extracted network right over the original PDF!
   */
  function renderVectorUnderlay(parsed, opts = {}) {
    if (!parsed || !parsed.raw || typeof document === 'undefined') return null;
    const lines = parsed.raw.lines || [];
    const texts = parsed.raw.texts || [];
    const scale = Number(opts.unitScale) || 1.0;
    if (lines.length === 0) return null;

    // Compute clean world bounds (prefer targetBounds from extracted network with padding, else IQR-clipped PDF bounds)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    if (opts.targetBounds && Number.isFinite(opts.targetBounds.minX)) {
      const tb = opts.targetBounds;
      const padX = Math.max(40, (tb.maxX - tb.minX) * 0.08);
      const padY = Math.max(40, (tb.maxY - tb.minY) * 0.08);
      minX = tb.minX - padX; maxX = tb.maxX + padX;
      minY = tb.minY - padY; maxY = tb.maxY + padY;
    } else {
      const xs = [], ys = [];
      for (let i = 0; i < lines.length; i++) {
        const p = lines[i].pts[0];
        if (p) { xs.push(p.x * scale); ys.push(p.y * scale); }
      }
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
      const q1x = xs[Math.floor(xs.length * 0.1)], q3x = xs[Math.floor(xs.length * 0.9)];
      const q1y = ys[Math.floor(ys.length * 0.1)], q3y = ys[Math.floor(ys.length * 0.9)];
      const spanX = Math.max(q3x - q1x, 100), spanY = Math.max(q3y - q1y, 100);
      minX = q1x - spanX * 0.25; maxX = q3x + spanX * 0.25;
      minY = q1y - spanY * 0.25; maxY = q3y + spanY * 0.25;
    }

    const wWorld = Math.max(1, maxX - minX);
    const hWorld = Math.max(1, maxY - minY);
    const maxPx = Math.min(2600, Math.max(1200, Number(opts.maxPixels) || 2200));
    const aspect = wWorld / hWorld;
    const cw = aspect >= 1 ? maxPx : Math.max(400, Math.round(maxPx * aspect));
    const ch = aspect >= 1 ? Math.max(400, Math.round(maxPx / aspect)) : maxPx;

    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    const sx = cw / wWorld;
    const sy = ch / hWorld;
    const toX = (wx) => (wx - minX) * sx;
    const toY = (wy) => (maxY - wy) * sy;

    // Group lines by rgbHex + width for ultra-fast batched canvas stroke
    const batches = new Map();
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i], pts = ln.pts;
      if (!pts || pts.length < 2) continue;
      const p0x = pts[0].x * scale, p0y = pts[0].y * scale;
      if (p0x < minX - wWorld * 0.2 || p0x > maxX + wWorld * 0.2 || p0y < minY - hWorld * 0.2 || p0y > maxY + hWorld * 0.2) continue;
      const col = ln.rgbHex || '#64748b';
      const lw = ln.lw >= 4 ? 1.5 : 0.85;
      const k = col + '|' + lw;
      let arr = batches.get(k);
      if (!arr) { arr = { col, lw, list: [] }; batches.set(k, arr); }
      arr.list.push(pts);
    }

    batches.forEach((b) => {
      ctx.strokeStyle = b.col;
      ctx.lineWidth = b.lw;
      ctx.beginPath();
      for (let i = 0; i < b.list.length; i++) {
        const pts = b.list[i];
        ctx.moveTo(toX(pts[0].x * scale), toY(pts[0].y * scale));
        for (let j = 1; j < pts.length; j++) {
          ctx.lineTo(toX(pts[j].x * scale), toY(pts[j].y * scale));
        }
      }
      ctx.stroke();
    });

    // Draw landmark & place texts clearly on the background underlay (schools, temples, rivers, OHTs)
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    let drawnTxt = 0;
    for (let i = 0; i < texts.length && drawnTxt < 600; i++) {
      const tx = texts[i];
      const wx = tx.x * scale, wy = tx.y * scale;
      if (wx < minX || wx > maxX || wy < minY || wy > maxY) continue;
      const s = (tx.text || '').trim();
      if (!s || s.length > 42) continue;
      const isLandmark = tx.layer === 'PDF_Text_Landmarks' || /(school|temple|mandir|masjid|hospital|park|river|oht|elsr|tank|road|colony|nagar|ward|zone)/i.test(s);
      if (!isLandmark) continue;
      ctx.fillText(s, toX(wx), toY(wy));
      drawnTxt++;
    }

    return {
      dataUrl: cv.toDataURL('image/png'),
      minX, maxX, minY, maxY,
      pixelWidth: cw,
      pixelHeight: ch,
      lineCount: lines.length,
      textCount: drawnTxt
    };
  }

  /**
   * Build a 1:1 Infinite-Zoom Live Vector PDF / DXF Underlay & Real-Time PiP Reference
   * Pre-maps original PDF/DXF lines (buildings, roads, hatches, pipes) & texts (GL, Dia, Length, Nodes, Landmarks)
   * directly into WaterLite Canvas coordinates via coordTransform, plus a fast spatial grid for 60 FPS PiP tracking!
   */
  function buildVectorUnderlayData(parsed, opts = {}) {
    if (!parsed || !parsed.raw) return null;
    const rawLines = parsed.raw.lines || [];
    const rawTexts = parsed.raw.texts || [];
    const rawPoints = parsed.raw.points || [];
    const rawBlocks = parsed.raw.blocks || {};
    const rawVisual = parsed.raw.visual || {};
    const rawFills = Array.isArray(rawVisual.fills) ? rawVisual.fills : [];
    const rawCircles = Array.isArray(rawVisual.circles) ? rawVisual.circles : [];
    const rawImages = Array.isArray(rawVisual.images) ? rawVisual.images : [];
    const rawPageBox = rawVisual.pageBox || null;
    const unitScale = Number(opts.unitScale) || 1.0;
    const ct = opts.coordTransform;
    const isPdf = Boolean(parsed.meta && parsed.meta.isPdf);

    const DxfRef = root.WaterLiteDXF || (typeof require === 'function' ? require('./dxf_parser.js') : null);
    const aciToHexFn = DxfRef && DxfRef.aciToHex ? DxfRef.aciToHex : null;
    const aciToDarkHexFn = DxfRef && DxfRef.aciToDarkHex ? DxfRef.aciToDarkHex : null;
    const layerHexMap = new Map();
    const layerDarkHexMap = new Map();
    const offLayerSet = new Set();
    if (Array.isArray(parsed.layers)) {
      for (let i = 0; i < parsed.layers.length; i++) {
        const ly = parsed.layers[i];
        if (!ly || !ly.name) continue;
        if (ly.isOff || ly.isFrozen) offLayerSet.add(ly.name);
        if (aciToHexFn) layerHexMap.set(ly.name, aciToHexFn(ly.layerColor || 7));
        if (aciToDarkHexFn) layerDarkHexMap.set(ly.name, aciToDarkHexFn(ly.layerColor || 7));
      }
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let mapX, mapY, cScale;
    if (ct && Number.isFinite(ct.minX)) {
      mapX = (wx) => ct.offsetX + (wx - ct.minX) * ct.scale;
      mapY = (wy) => ct.offsetY + (ct.maxY - wy) * ct.scale;
      cScale = ct.scale * unitScale;
    } else {
      // Standalone underlay (without extracted network): normalize into 0..1600 canvas space
      const xs = [], ys = [];
      for (let i = 0; i < rawLines.length; i++) {
        const p = rawLines[i].pts && rawLines[i].pts[0];
        if (p) { xs.push(p.x * unitScale); ys.push(p.y * unitScale); }
      }
      if (!xs.length) return null;
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
      const bMinX = xs[Math.floor(xs.length * 0.05)], bMaxX = xs[Math.floor(xs.length * 0.95)];
      const bMinY = ys[Math.floor(ys.length * 0.05)], bMaxY = ys[Math.floor(ys.length * 0.95)];
      const span = Math.max(bMaxX - bMinX, bMaxY - bMinY, 10);
      const sc = 1600 / span;
      mapX = (wx) => 120 + (wx - bMinX) * sc;
      mapY = (wy) => 120 + (bMaxY - wy) * sc;
      cScale = sc * unitScale;
    }

    // Generous clipping around ct (and keep full pageBox when PDF has paper frame!)
    const padX = ct ? Math.max(250, (ct.maxX - ct.minX) * 0.55) : Infinity;
    const padY = ct ? Math.max(250, (ct.maxY - ct.minY) * 0.55) : Infinity;
    const inClip = (wx, wy) => {
      if (!ct) return true;
      if (isPdf && rawPageBox) {
        return wx >= rawPageBox.minX * unitScale - 5 && wx <= rawPageBox.maxX * unitScale + 5
          && wy >= rawPageBox.minY * unitScale - 5 && wy <= rawPageBox.maxY * unitScale + 5;
      }
      return wx >= ct.minX - padX && wx <= ct.maxX + padX && wy >= ct.minY - padY && wy <= ct.maxY + padY;
    };

    const resolveColors = (hexIn, aciColor, layerName) => {
      let light = hexIn;
      if (!light) {
        if (aciToHexFn && aciColor && aciColor !== 256) light = aciToHexFn(aciColor);
        else light = layerHexMap.get(layerName) || '#64748b';
      }
      let dark = hexIn;
      if (!isPdf) {
        if (aciToDarkHexFn && aciColor && aciColor !== 256) dark = aciToDarkHexFn(aciColor);
        else dark = layerDarkHexMap.get(layerName) || light || '#e2e8f0';
      }
      return { light: light || '#64748b', dark: dark || light || '#cbd5e1' };
    };

    const maxLines = 250000;
    const lineStep = rawLines.length > maxLines ? Math.ceil(rawLines.length / maxLines) : 1;
    const vecLines = [];
    for (let i = 0; i < rawLines.length; i += lineStep) {
      const ln = rawLines[i], pts = ln.pts;
      if (!pts || pts.length < 2) continue;
      if (ct && !inClip(pts[0].x * unitScale, pts[0].y * unitScale)) continue;
      let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity;
      const cPts = new Array(pts.length);
      for (let k = 0; k < pts.length; k++) {
        const cx = mapX(pts[k].x * unitScale);
        const cy = mapY(pts[k].y * unitScale);
        cPts[k] = { x: cx, y: cy };
        if (cx < lMinX) lMinX = cx; if (cx > lMaxX) lMaxX = cx;
        if (cy < lMinY) lMinY = cy; if (cy > lMaxY) lMaxY = cy;
      }
      if (lMinX < minX) minX = lMinX; if (lMaxX > maxX) maxX = lMaxX;
      if (lMinY < minY) minY = lMinY; if (lMaxY > maxY) maxY = lMaxY;
      const cols = resolveColors(ln.rgbHex, ln.color, ln.layer);
      vecLines.push({
        pts: cPts,
        minX: lMinX, maxX: lMaxX, minY: lMinY, maxY: lMaxY,
        rgbHex: cols.light,
        darkHex: cols.dark,
        lw: ln.lw || 0,
        lwCanvas: ln.lwWorld > 0 ? ln.lwWorld * cScale : 0,
        dashCanvas: Array.isArray(ln.dashWorld) ? ln.dashWorld.map((d) => d * cScale) : null,
        alpha: ln.alpha != null ? ln.alpha : 1,
        lineCap: ln.lineCap != null ? ln.lineCap : 1,
        lineJoin: ln.lineJoin != null ? ln.lineJoin : 1,
        isRibbon: Boolean(ln.isRibbon),
        isOff: offLayerSet.has(ln.layer)
      });
    }

    // Filled Polygons, Ribbons, Hatches & DXF SOLIDs
    const vecFills = [];
    for (let i = 0; i < rawFills.length && vecFills.length < 150000; i++) {
      const f = rawFills[i];
      if (!f || !Array.isArray(f.ptsList) || f.ptsList.length === 0) continue;
      const firstPt = f.ptsList[0] && f.ptsList[0][0];
      if (ct && firstPt && !inClip(firstPt.x * unitScale, firstPt.y * unitScale)) continue;
      let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity;
      const cRings = [];
      for (let r = 0; r < f.ptsList.length; r++) {
        const ring = f.ptsList[r];
        if (!ring || ring.length < 3) continue;
        const cRing = new Array(ring.length);
        for (let k = 0; k < ring.length; k++) {
          const cx = mapX(ring[k].x * unitScale);
          const cy = mapY(ring[k].y * unitScale);
          cRing[k] = { x: cx, y: cy };
          if (cx < fMinX) fMinX = cx; if (cx > fMaxX) fMaxX = cx;
          if (cy < fMinY) fMinY = cy; if (cy > fMaxY) fMaxY = cy;
        }
        cRings.push(cRing);
      }
      if (cRings.length === 0) continue;
      if (fMinX < minX) minX = fMinX; if (fMaxX > maxX) maxX = fMaxX;
      if (fMinY < minY) minY = fMinY; if (fMaxY > maxY) maxY = fMaxY;
      const cols = resolveColors(f.fillHex, f.color, f.layer);
      vecFills.push({
        ptsList: cRings,
        minX: fMinX, maxX: fMaxX, minY: fMinY, maxY: fMaxY,
        fillHex: cols.light,
        darkFillHex: cols.dark,
        alpha: f.alpha != null ? f.alpha : 1,
        fillRule: f.fillRule || 'nonzero',
        strokeHex: f.strokeHex || null,
        lwCanvas: f.lwWorld > 0 ? f.lwWorld * cScale : 0,
        strokeAlpha: f.strokeAlpha != null ? f.strokeAlpha : 1,
        isOff: offLayerSet.has(f.layer)
      });
    }

    // True Geometric Circles (PDF small/node circles + DXF CIRCLE entities)
    const vecCircles = [];
    for (let i = 0; i < rawCircles.length; i++) {
      const vc = rawCircles[i];
      if (!vc || !(vc.r > 0)) continue;
      if (ct && !inClip(vc.x * unitScale, vc.y * unitScale)) continue;
      const cx = mapX(vc.x * unitScale), cy = mapY(vc.y * unitScale);
      const rC = vc.r * cScale;
      if (cx - rC < minX) minX = cx - rC; if (cx + rC > maxX) maxX = cx + rC;
      if (cy - rC < minY) minY = cy - rC; if (cy + rC > maxY) maxY = cy + rC;
      vecCircles.push({
        x: cx, y: cy, r: rC,
        rgbHex: vc.rgbHex || '#000000',
        darkHex: vc.rgbHex || '#ffffff',
        lwCanvas: vc.lwWorld > 0 ? vc.lwWorld * cScale : 0,
        alpha: vc.alpha != null ? vc.alpha : 1,
        isOff: offLayerSet.has(vc.layer)
      });
    }
    if (!isPdf) {
      for (let i = 0; i < rawPoints.length; i++) {
        const pt = rawPoints[i];
        if (!pt || pt.kind !== 'CIRCLE' || !(pt.radius > 0)) continue;
        if (ct && !inClip(pt.x * unitScale, pt.y * unitScale)) continue;
        const cx = mapX(pt.x * unitScale), cy = mapY(pt.y * unitScale);
        const rC = pt.radius * cScale;
        const cols = resolveColors(null, pt.color, pt.layer);
        vecCircles.push({
          x: cx, y: cy, r: rC,
          rgbHex: cols.light,
          darkHex: cols.dark,
          lwCanvas: 0,
          alpha: 1,
          isOff: offLayerSet.has(pt.layer)
        });
      }
    }

    // Collect median text height so DXF texts without explicit height scale cleanly
    const obsHeights = [];
    for (let i = 0; i < rawTexts.length && obsHeights.length < 400; i++) {
      const th = rawTexts[i].worldH || rawTexts[i].height;
      if (th > 0 && th < 200) obsHeights.push(th);
    }
    obsHeights.sort((a, b) => a - b);
    const fallbackWorldH = obsHeights.length > 0 ? obsHeights[Math.floor(obsHeights.length * 0.5)] : 2.2;

    const diaOrPipeRe = /^(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|RCC|D|DN|Ø)[-\s_]?\d{2,4}(?:\s*mm)?\b|^\d{2,4}\s*(?:mm)?\s*[-_\s]?(?:HD|DI|HDPE|PVC|UPVC|CI|GI|MS|RCC)\b|^(?:P|CO)[-\s_]?\d+|^L\s*[:=-]?\s*\d+(?:\.\d+)?\s*m?\b/i;
    const vecTexts = [];
    for (let i = 0; i < rawTexts.length; i++) {
      const tx = rawTexts[i];
      const wx = tx.x * unitScale, wy = tx.y * unitScale;
      if (ct && !inClip(wx, wy)) continue;
      const s = (tx.text || '').trim();
      if (!s || s.length > 80) continue;
      const cx = mapX(wx), cy = mapY(wy);
      const isGl = /^\d{2,3}\.\d{1,3}$/.test(s) || /^(?:G\.?L|E\.?L|I\.?L|R\.?L)/i.test(s) || /^E[-\s:=]\d{2,3}(?:\.\d{1,3})?\s*m?$/i.test(s);
      const isPipeLbl = !isGl && (tx.layer === 'PDF_Text_Pipes' || diaOrPipeRe.test(s));
      const isLandmark = tx.layer === 'PDF_Text_Landmarks' || /(school|temple|mandir|masjid|hospital|park|river|oht|elsr|tank|road|colony|nagar|ward|zone)/i.test(s);
      const cols = resolveColors(tx.rgbHex, tx.color, tx.layer);
      const worldH = tx.worldH > 0 ? tx.worldH : (tx.height > 0 ? tx.height : fallbackWorldH);
      const rotCanvas = tx.rotWorld != null
        ? -tx.rotWorld
        : (tx.rotation ? -((tx.rotation * Math.PI) / 180) : 0);
      const invisible = Boolean(tx.renderMode === 3 || tx.renderMode === 7 || tx.isAnnot);
      vecTexts.push({
        x: cx,
        y: cy,
        text: s,
        isGl,
        isPipeLbl,
        isLandmark,
        invisible,
        renderMode: tx.renderMode || 0,
        color: cols.light,
        darkColor: cols.dark,
        alpha: tx.alpha != null ? tx.alpha : 1,
        canvasH: worldH * cScale,
        rotCanvas,
        isOff: offLayerSet.has(tx.layer)
      });
    }

    // Visual-only expansion of non-exploded DXF INSERT block symbols (valves, arrows, buildings, fixtures)
    if (!isPdf && rawPoints.length > 0 && rawBlocks && typeof rawBlocks === 'object') {
      let blockEntBudget = 25000;
      for (let i = 0; i < rawPoints.length && blockEntBudget > 0; i++) {
        const ins = rawPoints[i];
        if (!ins || ins.kind !== 'INSERT' || !ins.block || ins.explodedMacro) continue;
        const bDef = rawBlocks[ins.block];
        if (!bDef) continue;
        if (ct && !inClip(ins.x * unitScale, ins.y * unitScale)) continue;
        const insOff = offLayerSet.has(ins.layer);
        const rad = ((ins.rotation || 0) * Math.PI) / 180;
        const cosR = Math.cos(rad), sinR = Math.sin(rad);
        const sX = ins.sx || 1, sY = ins.sy || 1;
        const bx = bDef.baseX || 0, by = bDef.baseY || 0;
        const xform = (pt) => {
          const lx = ((pt.x || 0) - bx) * sX;
          const ly = ((pt.y || 0) - by) * sY;
          return {
            x: (ins.x + lx * cosR - ly * sinR) * unitScale,
            y: (ins.y + lx * sinR + ly * cosR) * unitScale
          };
        };
        const bLines = bDef.lines || [];
        for (let k = 0; k < bLines.length && blockEntBudget > 0; k++) {
          const bl = bLines[k];
          if (!bl || !bl.pts || bl.pts.length < 2) continue;
          const effLayer = (bl.layer && bl.layer !== '0') ? bl.layer : ins.layer;
          const effColor = (bl.color && bl.color !== 0 && bl.color !== 256) ? bl.color : ins.color;
          const cols = resolveColors(null, effColor, effLayer);
          let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity;
          const cPts = new Array(bl.pts.length);
          for (let p = 0; p < bl.pts.length; p++) {
            const wp = xform(bl.pts[p]);
            const cx = mapX(wp.x), cy = mapY(wp.y);
            cPts[p] = { x: cx, y: cy };
            if (cx < lMinX) lMinX = cx; if (cx > lMaxX) lMaxX = cx;
            if (cy < lMinY) lMinY = cy; if (cy > lMaxY) lMaxY = cy;
          }
          vecLines.push({
            pts: cPts, minX: lMinX, maxX: lMaxX, minY: lMinY, maxY: lMaxY,
            rgbHex: cols.light, darkHex: cols.dark, lw: 0, lwCanvas: 0, dashCanvas: null,
            alpha: 1, lineCap: 1, lineJoin: 1, isRibbon: false, isOff: insOff || offLayerSet.has(effLayer)
          });
          blockEntBudget--;
        }
        const bPts = bDef.points || [];
        for (let k = 0; k < bPts.length && blockEntBudget > 0; k++) {
          const bp = bPts[k];
          if (!bp || bp.kind !== 'CIRCLE' || !(bp.radius > 0)) continue;
          const effLayer = (bp.layer && bp.layer !== '0') ? bp.layer : ins.layer;
          const effColor = (bp.color && bp.color !== 0 && bp.color !== 256) ? bp.color : ins.color;
          const cols = resolveColors(null, effColor, effLayer);
          const wp = xform(bp);
          vecCircles.push({
            x: mapX(wp.x), y: mapY(wp.y),
            r: bp.radius * Math.max(Math.abs(sX), Math.abs(sY)) * cScale,
            rgbHex: cols.light, darkHex: cols.dark, lwCanvas: 0, alpha: 1,
            isOff: insOff || offLayerSet.has(effLayer)
          });
          blockEntBudget--;
        }
        const bFills = bDef.fills || [];
        for (let k = 0; k < bFills.length && blockEntBudget > 0; k++) {
          const bf = bFills[k];
          if (!bf || !Array.isArray(bf.ptsList)) continue;
          const effLayer = (bf.layer && bf.layer !== '0') ? bf.layer : ins.layer;
          const effColor = (bf.color && bf.color !== 0 && bf.color !== 256) ? bf.color : ins.color;
          const cols = resolveColors(null, effColor, effLayer);
          let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity;
          const cRings = bf.ptsList.map((ring) => ring.map((pt) => {
            const wp = xform(pt);
            const cx = mapX(wp.x), cy = mapY(wp.y);
            if (cx < fMinX) fMinX = cx; if (cx > fMaxX) fMaxX = cx;
            if (cy < fMinY) fMinY = cy; if (cy > fMaxY) fMaxY = cy;
            return { x: cx, y: cy };
          }));
          vecFills.push({
            ptsList: cRings, minX: fMinX, maxX: fMaxX, minY: fMinY, maxY: fMaxY,
            fillHex: cols.light, darkFillHex: cols.dark, alpha: 1, fillRule: 'nonzero',
            strokeHex: null, lwCanvas: 0, strokeAlpha: 1, isOff: insOff || offLayerSet.has(effLayer)
          });
          blockEntBudget--;
        }
      }
    }

    // Map PDF pageBox and hybrid embedded images into canvas coords
    let pageBox = null;
    if (isPdf && rawPageBox && Number.isFinite(rawPageBox.minX)) {
      const p0x = mapX(rawPageBox.minX * unitScale), p1x = mapX(rawPageBox.maxX * unitScale);
      const p0y = mapY(rawPageBox.minY * unitScale), p1y = mapY(rawPageBox.maxY * unitScale);
      pageBox = {
        minX: Math.min(p0x, p1x), maxX: Math.max(p0x, p1x),
        minY: Math.min(p0y, p1y), maxY: Math.max(p0y, p1y)
      };
    }

    const images = [];
    for (let i = 0; i < rawImages.length; i++) {
      const im = rawImages[i];
      if (!im || !im.dataUrl) continue;
      const x0 = mapX(im.minX * unitScale), x1 = mapX(im.maxX * unitScale);
      const y0 = mapY(im.minY * unitScale), y1 = mapY(im.maxY * unitScale);
      const item = {
        dataUrl: im.dataUrl,
        minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
        minY: Math.min(y0, y1), maxY: Math.max(y0, y1),
        img: null
      };
      if (typeof Image !== 'undefined') {
        const imgObj = new Image();
        imgObj.onload = () => {
          if (root.WL && root.WL.Canvas && typeof root.WL.Canvas.render === 'function') root.WL.Canvas.render();
        };
        imgObj.src = im.dataUrl;
        item.img = imgObj;
      }
      images.push(item);
    }

    // Build fast uniform spatial grids for O(1) viewport & real-time PiP Loupe queries!
    const uMinX = Number.isFinite(minX) ? minX : 0;
    const uMaxX = Number.isFinite(maxX) ? maxX : 1000;
    const uMinY = Number.isFinite(minY) ? minY : 0;
    const uMaxY = Number.isFinite(maxY) ? maxY : 1000;
    const span = Math.max(uMaxX - uMinX, uMaxY - uMinY, 100);
    const gridCell = Math.max(30, span / 48);
    const lineGrid = new Map();
    const fillGrid = new Map();
    const circleGrid = new Map();
    const textGrid = new Map();

    const insertBbox = (grid, idx, bMinX, bMaxX, bMinY, bMaxY) => {
      const gx0 = Math.floor(bMinX / gridCell), gx1 = Math.floor(bMaxX / gridCell);
      const gy0 = Math.floor(bMinY / gridCell), gy1 = Math.floor(bMaxY / gridCell);
      if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 64) {
        let a = grid.get('__big'); if (!a) { a = []; grid.set('__big', a); }
        a.push(idx);
      } else {
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gy = gy0; gy <= gy1; gy++) {
            const k = `${gx},${gy}`;
            let a = grid.get(k); if (!a) { a = []; grid.set(k, a); }
            a.push(idx);
          }
        }
      }
    };

    for (let i = 0; i < vecLines.length; i++) {
      const ln = vecLines[i];
      insertBbox(lineGrid, i, ln.minX, ln.maxX, ln.minY, ln.maxY);
    }
    for (let i = 0; i < vecFills.length; i++) {
      const f = vecFills[i];
      insertBbox(fillGrid, i, f.minX, f.maxX, f.minY, f.maxY);
    }
    for (let i = 0; i < vecCircles.length; i++) {
      const c = vecCircles[i];
      insertBbox(circleGrid, i, c.x - c.r, c.x + c.r, c.y - c.r, c.y + c.r);
    }
    for (let i = 0; i < vecTexts.length; i++) {
      const tx = vecTexts[i];
      const k = `${Math.floor(tx.x / gridCell)},${Math.floor(tx.y / gridCell)}`;
      let a = textGrid.get(k); if (!a) { a = []; textGrid.set(k, a); }
      a.push(i);
    }

    return {
      kind: 'vector',
      isPdf,
      lines: vecLines,
      fills: vecFills,
      circles: vecCircles,
      images,
      pageBox,
      hasRibbonFills: Boolean(rawVisual.hasRibbonFills),
      texts: vecTexts,
      gridCell,
      lineGrid,
      fillGrid,
      circleGrid,
      textGrid,
      minX: uMinX,
      maxX: uMaxX,
      minY: uMinY,
      maxY: uMaxY
    };
  }

  return {
    inspectPdf,
    parsePDF,
    renderVectorUnderlay,
    buildVectorUnderlayData,
    rgbToAci
  };
});
