/**
 * WaterLite v3.2.1 — Real-Time Original PDF/DXF Reference PiP Loupe Renderer
 * Renders PDFs like a real PDF viewer (white paper sheet, exact colors, true line weights, dashes,
 * fills/hatches, circles, embedded images & scaled/rotated visible text) and DXFs like AutoCAD
 * Model Space (#212830 dark background + bright ACI colors) at 60 FPS with live selection sync.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.RefPip = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function S() { return root.WL.State.store; }
  function Vp() { return root.WL.Viewport; }
  function drawMarchingAnts(ctx, screenPts, closePath, fillRgba, antsOffset) {
    return root.WL.CanvasRenderer.drawMarchingAnts(ctx, screenPts, closePath, fillRgba, antsOffset);
  }

  let _tileTimer = 0;
  let _tileSeq = 0;
  let _tilePendingKey = '';

  function scheduleSharpPdfTile(u, vMinX, vMaxX, vMinY, vMaxY, pw, ph, dpr, onTileReady) {
    const uApi = (root.WL && root.WL.Universal) || root.WaterLiteUniversal;
    if (!uApi || typeof uApi.renderPdfTile !== 'function' || !u || !u.u4PdfPath || u._georefRotated) return;
    const wSpanX = u.maxX - u.minX;
    const wSpanY = u.maxY - u.minY;
    if (!(wSpanX > 1e-6 && wSpanY > 1e-6 && u.u4PageW > 0 && u.u4PageH > 0)) return;

    const padX = (vMaxX - vMinX) * 0.35;
    const padY = (vMaxY - vMinY) * 0.35;
    const rMinX = Math.max(u.minX, vMinX - padX);
    const rMaxX = Math.min(u.maxX, vMaxX + padX);
    const rMinY = Math.max(u.minY, vMinY - padY);
    const rMaxY = Math.min(u.maxY, vMaxY + padY);
    if (!(rMaxX - rMinX > 1e-4 && rMaxY - rMinY > 1e-4)) return;

    const pdfX0 = ((rMinX - u.minX) / wSpanX) * u.u4PageW;
    const pdfX1 = ((rMaxX - u.minX) / wSpanX) * u.u4PageW;
    const pdfY0 = ((rMinY - u.minY) / wSpanY) * u.u4PageH;
    const pdfY1 = ((rMaxY - u.minY) / wSpanY) * u.u4PageH;
    const reqW = Math.max(320, Math.min(1600, Math.round(pw * dpr * 1.45)));
    const reqH = Math.max(240, Math.min(1200, Math.round(ph * dpr * 1.45)));
    const key = `${u.u4PdfPath}|${pdfX0.toFixed(1)},${pdfY0.toFixed(1)},${pdfX1.toFixed(1)},${pdfY1.toFixed(1)}|${reqW}x${reqH}`;
    if (_tilePendingKey === key) return;

    _tilePendingKey = key;
    if (_tileTimer) clearTimeout(_tileTimer);
    const seq = ++_tileSeq;
    const pdfPathSnap = u.u4PdfPath;
    _tileTimer = setTimeout(async () => {
      _tileTimer = 0;
      if (seq !== _tileSeq) return;
      try {
        const res = await uApi.renderPdfTile({
          pdfPath: pdfPathSnap,
          pageIndex: u.u4PageIndex || 0,
          x0: pdfX0,
          y0: pdfY0,
          x1: pdfX1,
          y1: pdfY1,
          width: reqW,
          height: reqH
        });
        if (seq !== _tileSeq) return;
        _tilePendingKey = '';
        if (!res || !res.ok || !res.dataUrl || !Array.isArray(res.clip) || res.clip.length !== 4) return;
        const [cx0, cy0, cx1, cy1] = res.clip;
        const tMinX = u.minX + (cx0 / u.u4PageW) * wSpanX;
        const tMaxX = u.minX + (cx1 / u.u4PageW) * wSpanX;
        const tMinY = u.minY + (cy0 / u.u4PageH) * wSpanY;
        const tMaxY = u.minY + (cy1 / u.u4PageH) * wSpanY;
        if (typeof Image === 'undefined') return;
        const tImg = new Image();
        tImg.onload = () => {
          if (u.u4PdfPath !== pdfPathSnap) return;
          u._pipTile = {
            img: tImg,
            minX: tMinX,
            maxX: tMaxX,
            minY: tMinY,
            maxY: tMaxY,
            pxPerWorld: (res.width || tImg.naturalWidth || reqW) / Math.max(1e-6, tMaxX - tMinX),
            pdfPath: pdfPathSnap
          };
          if (typeof onTileReady === 'function') onTileReady();
        };
        tImg.src = res.dataUrl;
      } catch (_) {
        if (seq === _tileSeq) _tilePendingKey = '';
      }
    }, 140);
  }

  function queryGrid(grid, arr, vMinX, vMaxX, vMinY, vMaxY, gc, fallbackMax, cb) {
    if (!Array.isArray(arr) || arr.length === 0) return;
    if (grid && gc > 0) {
      const gx0 = Math.floor(vMinX / gc), gx1 = Math.floor(vMaxX / gc);
      const gy0 = Math.floor(vMinY / gc), gy1 = Math.floor(vMaxY / gc);
      const cellCount = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);
      if (cellCount <= 400) {
        const seen = new Set();
        const big = grid.get('__big');
        if (big) {
          for (let i = 0; i < big.length; i++) {
            const idx = big[i];
            if (!seen.has(idx)) { seen.add(idx); cb(arr[idx]); }
          }
        }
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gy = gy0; gy <= gy1; gy++) {
            const bucket = grid.get(`${gx},${gy}`);
            if (!bucket) continue;
            for (let i = 0; i < bucket.length; i++) {
              const idx = bucket[i];
              if (seen.has(idx)) continue;
              seen.add(idx);
              cb(arr[idx]);
            }
          }
        }
        return;
      }
      const step = fallbackMax > 0 && arr.length > fallbackMax ? Math.ceil(arr.length / fallbackMax) : 1;
      for (let i = 0; i < arr.length; i += step) cb(arr[i]);
      return;
    }
    for (let i = 0; i < arr.length; i++) cb(arr[i]);
  }

  /**
   * Top-Right Real-Time Original PDF / DXF Reference PiP Renderer
   * Tracks Active Lasso -> Persisted Selection -> Single Selected Element -> Live Cursor / Viewport
   * and renders the original PDF/DXF with authentic viewer fidelity + synced selection outline at 60 FPS!
   */
  function drawRefPip(pCtx, pw, ph, spatialIdx, overlayState, mainW, mainH) {
    const st = S();
    const u = st.underlay;
    if (!u || !pCtx || pw < 20 || ph < 20) return null;

    const isDark = st.theme === 'dark';
    const isHi = st.lang === 'hi';
    const isPdf = u.isPdf !== undefined ? Boolean(u.isPdf) : (u.sourceKind === 'PDF');
    const net = st.network;
    const nodeMap = spatialIdx ? spatialIdx.nodeMap : new Map();
    const { mouseWorld, mouseInCanvas, isPanning, antsOffset } = overlayState || {};
    const zoomMul = Math.max(0.5, Math.min(25.0, Number(u.pipZoomMul) || 1.0));
    const mainZoom = Math.max(0.01, st.view.zoom || 1);

    const vw = mainW || 800, vh = mainH || 500;
    const tl = Vp().screenToWorld(0, 0);
    const br = Vp().screenToWorld(vw, vh);
    const mMinX = Math.min(tl.x, br.x), mMaxX = Math.max(tl.x, br.x);
    const mMinY = Math.min(tl.y, br.y), mMaxY = Math.max(tl.y, br.y);
    const mc = Vp().screenToWorld(vw * 0.5, vh * 0.5);
    const ptInMainView = (x, y) => x >= mMinX && x <= mMaxX && y >= mMinY && y <= mMaxY;
    const boxInMainView = (x0, x1, y0, y1) => x1 >= mMinX && x0 <= mMaxX && y1 >= mMinY && y0 <= mMaxY;

    // Determine tracked world center (cx, cy) & effective scale (pipZoom px/world-unit)
    let cx = mc.x, cy = mc.y, pipZoom = mainZoom * zoomMul;
    let modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
    let footerHint = '';

    const fitBox = (bMinX, bMaxX, bMinY, bMaxY, padFrac) => {
      const bw = Math.max(12, bMaxX - bMinX);
      const bh = Math.max(12, bMaxY - bMinY);
      const pad = 1 + (padFrac || 0.35);
      const fitZ = Math.min(pw / (bw * pad), ph / (bh * pad));
      cx = (bMinX + bMaxX) * 0.5;
      cy = (bMinY + bMaxY) * 0.5;
      pipZoom = Math.max(0.05, Math.min(80, fitZ * zoomMul));
    };

    const hasActiveLasso = st.tool === 'lasso' && Array.isArray(st.pendingPts) && st.pendingPts.length >= 2;
    const hasLassoPoly = Array.isArray(st.lassoSelectionPoly) && st.lassoSelectionPoly.length >= 3;
    const multiN = st.multiSelected ? st.multiSelected.size : 0;
    const multiL = st.multiSelectedLinks ? st.multiSelectedLinks.size : 0;

    if (hasActiveLasso) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < st.pendingPts.length; i++) {
        const p = st.pendingPts[i];
        if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
      }
      if (mouseInCanvas && mouseWorld) {
        if (mouseWorld.x < x0) x0 = mouseWorld.x; if (mouseWorld.x > x1) x1 = mouseWorld.x;
        if (mouseWorld.y < y0) y0 = mouseWorld.y; if (mouseWorld.y > y1) y1 = mouseWorld.y;
      }
      fitBox(x0, x1, y0, y1, 0.45);
      modeLabel = isHi ? 'लैसो लाइव' : 'LASSO';
      footerHint = isHi ? 'मूल फ़ाइल में लैसो क्षेत्र' : 'Live Lasso on Original';
    } else if (isPanning) {
      cx = mc.x;
      cy = mc.y;
      pipZoom = mainZoom * zoomMul;
      modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
      footerHint = `${Math.round(pipZoom * 100)}%`;
    } else if (mouseInCanvas && mouseWorld) {
      cx = mouseWorld.x;
      cy = mouseWorld.y;
      pipZoom = Math.max(mainZoom, 1.0) * zoomMul;
      modeLabel = isHi ? 'कर्सर लाइव' : 'CURSOR';
      footerHint = `X:${cx.toFixed(1)} Y:${cy.toFixed(1)}`;
    } else {
      let handledSel = false;
      if (hasLassoPoly || multiN > 0 || multiL > 0) {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        if (hasLassoPoly) {
          for (let i = 0; i < st.lassoSelectionPoly.length; i++) {
            const p = st.lassoSelectionPoly[i];
            if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
            if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
          }
        }
        if (multiN > 0 && net) {
          st.multiSelected.forEach((nid) => {
            const nd = nodeMap.get(nid);
            if (nd) {
              if (nd.x < x0) x0 = nd.x; if (nd.x > x1) x1 = nd.x;
              if (nd.y < y0) y0 = nd.y; if (nd.y > y1) y1 = nd.y;
            }
          });
        }
        if (Number.isFinite(x0) && boxInMainView(x0, x1, y0, y1)) {
          fitBox(x0, x1, y0, y1, 0.38);
          modeLabel = isHi ? 'चयनित क्षेत्र' : 'SELECTED';
          footerHint = isHi
            ? `चयन: ${multiN} नोड्स, ${multiL} पाइप (मूल दृश्य)`
            : `Selection: ${multiN} nodes, ${multiL} pipes`;
          handledSel = true;
        }
      }
      if (!handledSel && st.selected && net) {
        if (st.selected.kind === 'node') {
          const nd = nodeMap.get(st.selected.id) || (net.nodes || []).find((n) => n.id === st.selected.id);
          if (nd && ptInMainView(nd.x, nd.y)) {
            cx = nd.x; cy = nd.y;
            pipZoom = Math.max(mainZoom, 1.8) * zoomMul;
            modeLabel = isHi ? 'चुना नोड' : 'NODE';
            footerHint = `${nd.label || nd.id} • GL:${Number(nd.elevation || 0).toFixed(1)}m`;
            handledSel = true;
          }
        } else if (st.selected.kind === 'link') {
          const lk = (net.links || []).find((l) => l.id === st.selected.id);
          if (lk) {
            const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
            if (a && b && boxInMainView(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y))) {
              fitBox(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y), 0.7);
              modeLabel = isHi ? 'चुना पाइप' : 'PIPE';
              footerHint = `${lk.label || lk.id} • Ø${lk.diameter || 110}mm • ${Math.round(lk.length || 0)}m`;
              handledSel = true;
            }
          }
        } else if (st.selected.kind === 'spot') {
          const sp = (net.spots || []).find((s) => s.id === st.selected.id);
          if (sp && ptInMainView(sp.x, sp.y)) {
            cx = sp.x; cy = sp.y;
            pipZoom = Math.max(mainZoom, 2.0) * zoomMul;
            modeLabel = 'SPOT GL';
            footerHint = `GL: ${Number(sp.gl || 0).toFixed(2)} m`;
            handledSel = true;
          }
        }
      }
      if (!handledSel) {
        cx = mc.x; cy = mc.y;
        pipZoom = mainZoom * zoomMul;
        modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
        footerHint = `${Math.round(pipZoom * 100)}%`;
      }
    }

    const toPipX = (wx) => pw * 0.5 + (wx - cx) * pipZoom;
    const toPipY = (wy) => ph * 0.5 + (wy - cy) * pipZoom;
    const halfW = (pw * 0.5) / pipZoom;
    const halfH = (ph * 0.5) / pipZoom;
    const vMinX = cx - halfW, vMaxX = cx + halfW;
    const vMinY = cy - halfH, vMaxY = cy + halfH;

    // 1. Authentic Document Backdrop (PDF = crisp white paper sheet; DXF = AutoCAD dark Model Space)
    pCtx.clearRect(0, 0, pw, ph);
    if (isPdf) {
      const sheetBox = (u.kind === 'vector' && u.pageBox && Number.isFinite(u.pageBox.minX))
        ? u.pageBox
        : (u.kind === 'raster' && Number.isFinite(u.minX) && Number.isFinite(u.maxX) ? u : null);
      if (sheetBox) {
        pCtx.fillStyle = isDark ? '#1e293b' : '#cbd5e1';
        pCtx.fillRect(0, 0, pw, ph);
        const px0 = toPipX(sheetBox.minX), py0 = toPipY(sheetBox.minY);
        const pwBox = toPipX(sheetBox.maxX) - px0, phBox = toPipY(sheetBox.maxY) - py0;
        pCtx.fillStyle = '#ffffff';
        pCtx.fillRect(px0, py0, pwBox, phBox);
        if (typeof pCtx.strokeRect === 'function') {
          pCtx.strokeStyle = '#94a3b8';
          pCtx.lineWidth = 1;
          pCtx.strokeRect(px0, py0, pwBox, phBox);
        }
      } else {
        pCtx.fillStyle = '#ffffff';
        pCtx.fillRect(0, 0, pw, ph);
      }
    } else {
      pCtx.fillStyle = '#212830';
      pCtx.fillRect(0, 0, pw, ph);
    }

    // 2. Render Original PDF / DXF Geometry with Authentic Viewer Fidelity
    if (u.kind === 'vector' && Array.isArray(u.lines)) {
      pCtx.save();

      // Layer 2A: Hybrid Embedded Images (PDF logos / basemaps / insets)
      if (Array.isArray(u.images) && u.images.length > 0 && typeof pCtx.drawImage === 'function') {
        for (let i = 0; i < u.images.length; i++) {
          const im = u.images[i];
          if (!im || !im.img || !im.img.complete || !(im.img.naturalWidth > 0)) continue;
          if (im.maxX < vMinX || im.minX > vMaxX || im.maxY < vMinY || im.minY > vMaxY) continue;
          const ix0 = toPipX(im.minX), iy0 = toPipY(im.minY);
          const iw = toPipX(im.maxX) - ix0, ih = toPipY(im.maxY) - iy0;
          if (iw > 1 && ih > 1) pCtx.drawImage(im.img, ix0, iy0, iw, ih);
        }
      }

      // Layer 2B: Filled Polygons, Ribbons, Hatches & DXF SOLIDs
      if (Array.isArray(u.fills) && u.fills.length > 0) {
        queryGrid(u.fillGrid, u.fills, vMinX, vMaxX, vMinY, vMaxY, u.gridCell, 25000, (f) => {
          if (!f || f.isOff || f.maxX < vMinX || f.minX > vMaxX || f.maxY < vMinY || f.minY > vMaxY) return;
          const fillCol = isPdf ? (f.fillHex || '#000000') : (f.darkFillHex || f.fillHex || '#ffffff');
          pCtx.globalAlpha = f.alpha != null ? f.alpha : 1;
          pCtx.fillStyle = fillCol;
          pCtx.beginPath();
          for (let r = 0; r < f.ptsList.length; r++) {
            const ring = f.ptsList[r];
            if (!ring || ring.length < 3) continue;
            pCtx.moveTo(toPipX(ring[0].x), toPipY(ring[0].y));
            for (let k = 1; k < ring.length; k++) pCtx.lineTo(toPipX(ring[k].x), toPipY(ring[k].y));
            pCtx.closePath();
          }
          pCtx.fill(f.fillRule || 'nonzero');
          if (f.strokeHex) {
            pCtx.globalAlpha = f.strokeAlpha != null ? f.strokeAlpha : 1;
            pCtx.strokeStyle = f.strokeHex;
            pCtx.lineWidth = f.lwCanvas > 0 ? Math.max(0.55, Math.min(8, f.lwCanvas * pipZoom)) : 0.75;
            pCtx.stroke();
          }
        });
      }

      // Layer 2C: Stroked Lines & Polylines (Batched for solid opaque strokes, individual for dashed/alpha)
      const batches = new Map();
      const dashedLines = [];
      const pushLine = (ln) => {
        if (!ln || ln.isOff || ln.maxX < vMinX || ln.minX > vMaxX || ln.maxY < vMinY || ln.minY > vMaxY) return;
        if (ln.isRibbon && u.hasRibbonFills) return;
        const col = isPdf ? (ln.rgbHex || '#000000') : (ln.darkHex || ln.rgbHex || '#ffffff');
        const lwPx = ln.lwCanvas > 0
          ? Math.max(0.55, Math.min(8, ln.lwCanvas * pipZoom))
          : (ln.lw >= 4 ? Math.min(2.2, Math.max(1.1, 0.85 + pipZoom * 0.1)) : 0.85);
        const alpha = ln.alpha != null ? ln.alpha : 1;
        if ((Array.isArray(ln.dashCanvas) && ln.dashCanvas.length > 0) || alpha < 0.99) {
          dashedLines.push({ ln, col, lwPx, alpha });
          return;
        }
        const k = col + '|' + lwPx.toFixed(2);
        let b = batches.get(k);
        if (!b) { b = { col, lw: lwPx, list: [] }; batches.set(k, b); }
        b.list.push(ln.pts);
      };

      queryGrid(u.lineGrid, u.lines, vMinX, vMaxX, vMinY, vMaxY, u.gridCell, 30000, pushLine);

      pCtx.lineCap = 'round';
      pCtx.lineJoin = 'round';
      pCtx.globalAlpha = 1;
      if (typeof pCtx.setLineDash === 'function') pCtx.setLineDash([]);
      batches.forEach((b) => {
        pCtx.strokeStyle = b.col;
        pCtx.lineWidth = b.lw;
        pCtx.beginPath();
        for (let i = 0; i < b.list.length; i++) {
          const pts = b.list[i];
          pCtx.moveTo(toPipX(pts[0].x), toPipY(pts[0].y));
          for (let k = 1; k < pts.length; k++) pCtx.lineTo(toPipX(pts[k].x), toPipY(pts[k].y));
        }
        pCtx.stroke();
      });

      for (let i = 0; i < dashedLines.length; i++) {
        const d = dashedLines[i];
        const pts = d.ln.pts;
        pCtx.globalAlpha = d.alpha;
        pCtx.strokeStyle = d.col;
        pCtx.lineWidth = d.lwPx;
        if (typeof pCtx.setLineDash === 'function') {
          if (Array.isArray(d.ln.dashCanvas) && d.ln.dashCanvas.length > 0) {
            pCtx.setLineDash(d.ln.dashCanvas.map((v) => Math.max(1.2, Math.min(24, v * pipZoom))));
          } else {
            pCtx.setLineDash([]);
          }
        }
        pCtx.beginPath();
        pCtx.moveTo(toPipX(pts[0].x), toPipY(pts[0].y));
        for (let k = 1; k < pts.length; k++) pCtx.lineTo(toPipX(pts[k].x), toPipY(pts[k].y));
        pCtx.stroke();
      }
      if (typeof pCtx.setLineDash === 'function') pCtx.setLineDash([]);
      pCtx.globalAlpha = 1;

      // Layer 2D: True Geometric Circles
      if (Array.isArray(u.circles) && u.circles.length > 0) {
        queryGrid(u.circleGrid, u.circles, vMinX, vMaxX, vMinY, vMaxY, u.gridCell, 15000, (c) => {
          if (!c || c.isOff) return;
          if (c.x + c.r < vMinX || c.x - c.r > vMaxX || c.y + c.r < vMinY || c.y - c.r > vMaxY) return;
          const rPx = Math.max(0.8, c.r * pipZoom);
          pCtx.globalAlpha = c.alpha != null ? c.alpha : 1;
          pCtx.strokeStyle = isPdf ? (c.rgbHex || '#000000') : (c.darkHex || c.rgbHex || '#ffffff');
          pCtx.lineWidth = c.lwCanvas > 0 ? Math.max(0.55, Math.min(8, c.lwCanvas * pipZoom)) : 0.9;
          pCtx.beginPath();
          pCtx.arc(toPipX(c.x), toPipY(c.y), rPx, 0, Math.PI * 2);
          pCtx.stroke();
        });
        pCtx.globalAlpha = 1;
      }

      // Layer 2E: Authentic Visible Texts (skips invisible 3 Tr / SHX_TEXT & OFF layers; preserves original rotation, size & color)
      if (Array.isArray(u.texts) && u.texts.length > 0) {
        pCtx.textAlign = 'left';
        pCtx.textBaseline = 'alphabetic';
        let drawn = 0;
        const maxTexts = 600;
        const canXform = typeof pCtx.translate === 'function' && typeof pCtx.rotate === 'function';
        const drawTxt = (tx) => {
          if (drawn >= maxTexts || !tx || tx.invisible || tx.isOff) return;
          if (tx.x < vMinX || tx.x > vMaxX || tx.y < vMinY || tx.y > vMaxY) return;
          const rawH = tx.canvasH > 0 ? tx.canvasH * pipZoom : Math.max(5, Math.min(11, 2.2 * pipZoom));
          if (rawH < 2.2) return;
          const pxH = Math.min(72, rawH);
          const sx = toPipX(tx.x), sy = toPipY(tx.y);
          const col = isPdf ? (tx.color || '#111827') : (tx.darkColor || tx.color || '#ffffff');
          pCtx.globalAlpha = tx.alpha != null ? tx.alpha : 1;
          pCtx.fillStyle = col;
          pCtx.font = `${pxH.toFixed(1)}px Arial, "Segoe UI", sans-serif`;
          const rot = tx.rotCanvas || 0;
          const linesTxt = String(tx.text || '').split('\n');
          if (Math.abs(rot) > 1e-4 && canXform) {
            pCtx.save();
            pCtx.translate(sx, sy);
            pCtx.rotate(rot);
            for (let li = 0; li < linesTxt.length; li++) {
              pCtx.fillText(linesTxt[li], 0, li * pxH * 1.18);
            }
            pCtx.restore();
          } else {
            for (let li = 0; li < linesTxt.length; li++) {
              pCtx.fillText(linesTxt[li], sx, sy + li * pxH * 1.18);
            }
          }
          drawn++;
        };

        queryGrid(u.textGrid, u.texts, vMinX, vMaxX, vMinY, vMaxY, u.gridCell, maxTexts, drawTxt);
        pCtx.globalAlpha = 1;
      }
      pCtx.restore();
    } else if (u.img && u.img.complete && u.img.naturalWidth > 0) {
      const pTLx = toPipX(u.minX), pTLy = toPipY(u.minY);
      const pBRx = toPipX(u.maxX), pBRy = toPipY(u.maxY);
      const uw = pBRx - pTLx, uh = pBRy - pTLy;
      if (Math.abs(uw) > 2 && Math.abs(uh) > 2 && typeof pCtx.drawImage === 'function') {
        pCtx.save();
        if ('imageSmoothingEnabled' in pCtx) pCtx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in pCtx) pCtx.imageSmoothingQuality = 'high';
        pCtx.drawImage(u.img, Math.min(pTLx, pBRx), Math.min(pTLy, pBRy), Math.abs(uw), Math.abs(uh));

        // Overlay ultra-sharp on-demand PyMuPDF tile when zoomed deep into A0 PDFs (MaapLekh-grade clarity!)
        const t = u._pipTile;
        if (t && t.img && t.img.complete && t.img.naturalWidth > 0 && t.pdfPath === u.u4PdfPath && !u._georefRotated) {
          const tTLx = toPipX(t.minX), tTLy = toPipY(t.minY);
          const tBRx = toPipX(t.maxX), tBRy = toPipY(t.maxY);
          const tw = tBRx - tTLx, th = tBRy - tTLy;
          if (Math.abs(tw) > 2 && Math.abs(th) > 2) {
            pCtx.drawImage(t.img, Math.min(tTLx, tBRx), Math.min(tTLy, tBRy), Math.abs(tw), Math.abs(th));
          }
        }
        pCtx.restore();

        const uApi = (root.WL && root.WL.Universal) || root.WaterLiteUniversal;
        if (isPdf && u.u4PdfPath && !u._georefRotated && u.u4PageW > 0 && u.u4PageH > 0 && uApi && typeof uApi.renderPdfTile === 'function') {
          const oMinX = Math.max(vMinX, u.minX), oMaxX = Math.min(vMaxX, u.maxX);
          const oMinY = Math.max(vMinY, u.minY), oMaxY = Math.min(vMaxY, u.maxY);
          if (oMaxX > oMinX && oMaxY > oMinY) {
            const dpr = Math.max(1, Number(overlayState && overlayState.dpr) || 1.5);
            const imgPxPerWorld = u.img.naturalWidth / Math.max(1e-6, Math.abs(u.maxX - u.minX));
            const needPxPerWorld = pipZoom * dpr;
            const tileCovers = Boolean(
              t && t.pdfPath === u.u4PdfPath && t.img && t.img.complete &&
              t.minX <= oMinX + 0.5 && t.maxX >= oMaxX - 0.5 &&
              t.minY <= oMinY + 0.5 && t.maxY >= oMaxY - 0.5 &&
              t.pxPerWorld >= needPxPerWorld * 0.78
            );
            let pdfTag = 'PDF';
            if (needPxPerWorld > imgPxPerWorld * 1.25 && !tileCovers) {
              scheduleSharpPdfTile(u, vMinX, vMaxX, vMinY, vMaxY, pw, ph, dpr, overlayState && overlayState.onTileReady);
              pdfTag = 'PDF…';
            } else if (tileCovers) {
              pdfTag = 'PDF HD';
            }
            footerHint = footerHint ? `${footerHint} • ${pdfTag}` : pdfTag;
          }
        }
      }
    } else if (u.kind === 'raster' && u.img) {
      pCtx.fillStyle = '#64748b';
      pCtx.font = '600 11px "Segoe UI", sans-serif';
      pCtx.textAlign = 'center';
      pCtx.textBaseline = 'middle';
      pCtx.fillText(isHi ? 'मूल PDF लोड हो रहा है…' : 'Loading original PDF…', pw * 0.5, ph * 0.5);
    }

    // 3. Real-Time Synced Selection / Lasso Overlay on Top of Original PDF/DXF!
    pCtx.save();
    if (hasActiveLasso) {
      const pts = st.pendingPts.map((pt) => ({ x: toPipX(pt.x), y: toPipY(pt.y) }));
      if (mouseInCanvas && mouseWorld) pts.push({ x: toPipX(mouseWorld.x), y: toPipY(mouseWorld.y) });
      drawMarchingAnts(pCtx, pts, pts.length >= 3, 'rgba(56, 189, 248, 0.14)', antsOffset || 0);
    } else if (hasLassoPoly) {
      const pts = st.lassoSelectionPoly.map((pt) => ({ x: toPipX(pt.x), y: toPipY(pt.y) }));
      drawMarchingAnts(pCtx, pts, true, 'rgba(250, 204, 21, 0.12)', antsOffset || 0);
    }

    // Subtle golden markers for selected pipes & nodes so user can compare WaterLite selection vs Original file!
    if ((multiN > 0 || multiL > 0) && net) {
      if (multiL > 0) {
        pCtx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
        pCtx.lineWidth = 2.4;
        let lCnt = 0;
        const allLinks = net.links || [];
        for (let i = 0; i < allLinks.length && lCnt < 300; i++) {
          const lk = allLinks[i];
          if (!st.multiSelectedLinks || !st.multiSelectedLinks.has(lk.id)) continue;
          const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
          if (!a || !b) continue;
          const lPts = Array.isArray(lk.vertices) && lk.vertices.length >= 2 ? lk.vertices : [a, b];
          pCtx.beginPath();
          pCtx.moveTo(toPipX(lPts[0].x), toPipY(lPts[0].y));
          for (let k = 1; k < lPts.length; k++) pCtx.lineTo(toPipX(lPts[k].x), toPipY(lPts[k].y));
          pCtx.stroke();
          lCnt++;
        }
      }
      if (multiN > 0) {
        pCtx.fillStyle = 'rgba(250, 204, 21, 0.85)';
        pCtx.strokeStyle = '#0f172a';
        pCtx.lineWidth = 0.8;
        let cnt = 0;
        st.multiSelected.forEach((nid) => {
          if (cnt > 400) return;
          const nd = nodeMap.get(nid);
          if (!nd || nd.x < vMinX || nd.x > vMaxX || nd.y < vMinY || nd.y > vMaxY) return;
          pCtx.beginPath();
          pCtx.arc(toPipX(nd.x), toPipY(nd.y), 2.5, 0, Math.PI * 2);
          pCtx.fill();
          pCtx.stroke();
          cnt++;
        });
      }
    } else if (st.selected && net) {
      if (st.selected.kind === 'node') {
        const nd = nodeMap.get(st.selected.id);
        if (nd) {
          pCtx.beginPath();
          pCtx.arc(toPipX(nd.x), toPipY(nd.y), 7, 0, Math.PI * 2);
          pCtx.strokeStyle = '#facc15';
          pCtx.lineWidth = 2;
          pCtx.stroke();
        }
      } else if (st.selected.kind === 'link') {
        const lk = (net.links || []).find((l) => l.id === st.selected.id);
        if (lk) {
          const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
          if (a && b) {
            pCtx.beginPath();
            if (Array.isArray(lk.vertices) && lk.vertices.length >= 2) {
              pCtx.moveTo(toPipX(lk.vertices[0].x), toPipY(lk.vertices[0].y));
              for (let k = 1; k < lk.vertices.length; k++) pCtx.lineTo(toPipX(lk.vertices[k].x), toPipY(lk.vertices[k].y));
            } else {
              pCtx.moveTo(toPipX(a.x), toPipY(a.y));
              pCtx.lineTo(toPipX(b.x), toPipY(b.y));
            }
            pCtx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
            pCtx.lineWidth = 3;
            pCtx.stroke();
          }
        }
      }
    }

    // 4. Live Cursor Crosshair in PiP (exact 1:1 point on Original PDF/DXF!)
    if (mouseInCanvas && mouseWorld && mouseWorld.x >= vMinX && mouseWorld.x <= vMaxX && mouseWorld.y >= vMinY && mouseWorld.y <= vMaxY) {
      const mx = toPipX(mouseWorld.x), my = toPipY(mouseWorld.y);
      pCtx.strokeStyle = '#38bdf8';
      pCtx.lineWidth = 1.2;
      pCtx.beginPath();
      pCtx.moveTo(mx - 9, my); pCtx.lineTo(mx - 3, my);
      pCtx.moveTo(mx + 3, my); pCtx.lineTo(mx + 9, my);
      pCtx.moveTo(mx, my - 9); pCtx.lineTo(mx, my - 3);
      pCtx.moveTo(mx, my + 3); pCtx.lineTo(mx, my + 9);
      pCtx.stroke();
      pCtx.beginPath();
      pCtx.arc(mx, my, 2.2, 0, Math.PI * 2);
      pCtx.fillStyle = '#ef4444';
      pCtx.fill();
    }
    pCtx.restore();

    return { modeLabel, footerHint: footerHint || `${Math.round(pipZoom * 100)}%` };
  }

  return { drawRefPip };
});
