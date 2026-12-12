/**
 * WaterLite v3.1 — Multi-Layer 60 FPS CAD/GIS Canvas Renderer
 * Layer 0 (Cached Offscreen Scene): Basemap / Grid, Boundaries, OZ & DMA Polygons, Roads/Barriers,
 *   Batched LOD Pipes & Arrows, LOD Nodes, Spot Levels.
 * Layer 1 (Live 60 FPS Overlay): Photoshop Marching-Ants Lasso Selection (drawing + persisted),
 *   Continuous Pipe Chaining Snap + Rubber-Band + Live Distance, Polyline Preview, Active Reticle.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.CanvasRenderer = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function S() { return root.WL.State.store; }
  function Sp() { return root.WL.Spatial; }
  function Vp() { return root.WL.Viewport; }
  function Zo() { return root.WL.ZoneOverlay; }
  function Ct() { return root.WL.Contours; }

  let contourCache = { netRef: null, version: -1, data: null };
  function getCachedContours(net, st) {
    if (!net || !Ct()) return null;
    const ver = st.networkVersion || 0;
    if (contourCache.netRef === net && contourCache.version === ver) return contourCache.data;
    const data = Ct().extractContours(net);
    contourCache = { netRef: net, version: ver, data };
    return data;
  }

  function drawContourLayer(c, w2s, net, st, isDark) {
    if (!st.display || !st.display.showContours) return;
    const ct = getCachedContours(net, st);
    if (!ct || !ct.ok) return;
    const span = Math.max(0.1, ct.maxGl - ct.minGl);
    const surf = ct.surface;

    // 1. Subtle hypsometric terrain elevation wash (cool blue lowlands -> green midlands -> amber/red highlands)
    if (surf && surf.grid && surf.mask) {
      const { grid, mask, W, H, originX, originY, cs } = surf;
      c.save();
      for (let gy = 0; gy < H; gy++) {
        const row = gy * W;
        const wy0 = originY + gy * cs;
        const wy1 = wy0 + cs;
        for (let gx = 0; gx < W; gx++) {
          const idx = row + gx;
          if (!mask[idx]) continue;
          const t = (grid[idx] - ct.minGl) / span;
          const p0 = w2s(originX + gx * cs, wy0);
          const p1 = w2s(originX + (gx + 1) * cs, wy1);
          const rx = Math.min(p0.x, p1.x);
          const ry = Math.min(p0.y, p1.y);
          const rw = Math.abs(p1.x - p0.x) + 0.6;
          const rh = Math.abs(p1.y - p0.y) + 0.6;
          c.fillStyle = Ct().elevationColor(t, isDark ? 0.16 : 0.14);
          c.fillRect(rx, ry, rw, rh);
        }
      }
      c.restore();
    }

    // 2. Smooth Marching-Squares contour polylines + crisp elevation labels (76m, 78m, 80m...)
    const lblCells = new Set();
    c.save();
    c.lineJoin = 'round';
    c.lineCap = 'round';
    for (let i = 0; i < ct.lines.length; i++) {
      const ln = ct.lines[i];
      const pts = ln.points;
      if (!pts || pts.length < 3) continue;
      const t = (ln.level - ct.minGl) / span;
      c.beginPath();
      for (let k = 0; k < pts.length; k++) {
        const s = w2s(pts[k].x, pts[k].y);
        if (k === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
      }
      c.strokeStyle = Ct().elevationColor(t, ln.isMajor ? 0.92 : 0.58);
      c.lineWidth = ln.isMajor ? 2.0 : 1.0;
      if (!ln.isMajor) c.setLineDash([4, 3]);
      c.stroke();
      c.setLineDash([]);

      // Draw crisp elevation tag on major contours (or long minor contours when zoomed in)
      if (ln.labelPt && (ln.isMajor || (st.view.zoom >= 0.8 && ln.lengthM > 120))) {
        const lp = w2s(ln.labelPt.x, ln.labelPt.y);
        const ck = `${Math.floor(lp.x / 72)},${Math.floor(lp.y / 28)}`;
        if (!lblCells.has(ck)) {
          lblCells.add(ck);
          const txt = `${Number(ln.level).toFixed(ct.intervalM < 1 ? 1 : 0)}m`;
          c.font = ln.isMajor ? 'bold 10.5px Consolas, monospace' : '600 9.5px Consolas, monospace';
          const tw = c.measureText(txt).width + 8;
          c.fillStyle = isDark ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.90)';
          c.strokeStyle = Ct().elevationColor(t, 0.9);
          c.lineWidth = 1;
          c.beginPath();
          if (c.roundRect) c.roundRect(lp.x - tw / 2, lp.y - 7.5, tw, 15, 4);
          else c.rect(lp.x - tw / 2, lp.y - 7.5, tw, 15);
          c.fill();
          c.stroke();
          c.fillStyle = Ct().elevationColor(t, 1);
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(txt, lp.x, lp.y + 0.5);
        }
      }
    }
    c.restore();
  }

  function pipeColorFor(l, lr, viewMode, isSewer) {
    if (l.status === 'closed') return '#94a3b8';
    if (viewMode === 'layout') return '#334155';
    if (viewMode === 'zones') return l.zoneColor || '#0284c7';
    if (l.type === 'pump') return '#ea580c';
    if (l.type === 'valve') return '#db2777';
    if (isSewer) {
      if (lr && lr.depthRatio != null) {
        if (lr.depthRatio > 0.85) return '#dc2626';
        if (lr.depthRatio > 0.65) return '#d97706';
        return '#16a34a';
      }
      const d = l.diameter || 200;
      return d <= 200 ? '#0284c7' : d <= 300 ? '#16a34a' : d <= 450 ? '#d97706' : '#dc2626';
    }
    if (lr && lr.active) {
      const cr = S().waterCriteria || {};
      const maxV = Number.isFinite(Number(cr.maxVelocityMs)) ? Number(cr.maxVelocityMs) : 3.0;
      const dia = Number(l.diameter) || 110;
      if (lr.velocity > maxV) return '#dc2626';
      if (lr.velocity < 0.3) return dia <= 110 ? '#38bdf8' : '#f59e0b';
      return '#16a34a';
    }
    const d = l.diameter || 110;
    return d <= 110 ? '#38bdf8' : d <= 160 ? '#10b981' : d <= 250 ? '#f59e0b' : '#ef4444';
  }

  function nodeColorFor(n, nr, viewMode, isSewer) {
    if (n.type !== 'junction') return isSewer ? '#9333ea' : '#0284c7';
    if (viewMode === 'layout') return '#475569';
    if (viewMode === 'zones') return n.zoneColor || '#0284c7';
    if (!isSewer && nr && nr.connected) {
      const cr = S().waterCriteria || {};
      const minP = Number.isFinite(Number(cr.minPressureM)) ? Number(cr.minPressureM) : 19;
      const maxP = Number.isFinite(Number(cr.maxPressureM)) ? Number(cr.maxPressureM) : 28;
      if (nr.pressure < 0) return '#dc2626';
      if (nr.pressure < minP) return '#f59e0b';
      if (nr.pressure > maxP) return '#9333ea';
      return '#16a34a';
    }
    return '#16a34a';
  }

  /**
   * Photoshop-style dual-stroke marching ants path (crisp white base + animated dark dashes!)
   */
  function drawMarchingAnts(ctx, screenPts, closePath, fillRgba, antsOffset) {
    if (!screenPts || screenPts.length < 2) return;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < screenPts.length; i++) {
      if (i === 0) ctx.moveTo(screenPts[i].x, screenPts[i].y);
      else ctx.lineTo(screenPts[i].x, screenPts[i].y);
    }
    if (closePath && screenPts.length >= 3) ctx.closePath();

    if (fillRgba && closePath && screenPts.length >= 3) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }

    // Crisp white under-stroke
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.lineWidth = 2.0;
    ctx.setLineDash([]);
    ctx.stroke();

    // Animated marching dark-indigo/black dashes (Photoshop selection look!)
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.0;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -antsOffset;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * Layer 0: Render static scene onto backing canvas
   */
  function drawScene(c, w, h, spatialIdx) {
    const st = S();
    const net = st.network;
    const isDark = st.theme === 'dark';
    const isSewer = st.module === 'sewer';
    const w2s = Vp().worldToScreen;

    c.clearRect(0, 0, w, h);
    c.fillStyle = isDark ? '#0f172a' : '#f8fafc';
    c.fillRect(0, 0, w, h);

    // 0. CAD Dot Grid OR Live Basemap Tiles
    if (!st.display.bgMap || st.display.bgMap === 'none') {
      const rawStep = 50 * (st.view.zoom || 1);
      // Adapt grid spacing smoothly across 0.2% – 10,000% zoom!
      let step = rawStep;
      while (step < 18) step *= 2;
      while (step > 90) step *= 0.5;
      c.fillStyle = isDark ? '#1e293b' : '#cbd5e1';
      const ox = ((st.view.x % step) + step) % step;
      const oy = ((st.view.y % step) + step) % step;
      for (let x = ox; x < w; x += step) {
        for (let y = oy; y < h; y += step) c.fillRect(x, y, 1.5, 1.5);
      }
    } else {
      Vp().drawBasemap(c, w, h);
    }

    // 0.25 Calibrated PDF / Image Underlay (Infinite-Zoom Live Vector PDF OR Raster Scanned PDF)
    if (st.underlay && st.underlay.visible !== false) {
      const u = st.underlay;
      if (u.kind === 'vector' && Array.isArray(u.lines)) {
        const uTl = Vp().screenToWorld(0, 0);
        const uBr = Vp().screenToWorld(w, h);
        const zoom = st.view.zoom || 1;
        c.save();
        c.globalAlpha = u.opacity != null ? u.opacity : 0.65;
        // Batch visible vector lines by color + width for silky 60 FPS razor-sharp rendering at ANY zoom!
        const batches = new Map();
        for (let i = 0; i < u.lines.length; i++) {
          const ln = u.lines[i];
          if (ln.maxX < uTl.x || ln.minX > uBr.x || ln.maxY < uTl.y || ln.minY > uBr.y) continue;
          // Auto-invert near-black lines on Dark Theme so original PDF buildings/pipes stay crisp & readable
          let col = ln.rgbHex || '#64748b';
          if (isDark && (col === '#000000' || col === '#101010')) col = '#cbd5e1';
          else if (isDark && (col === '#545454' || col === '#505050')) col = '#94a3b8';
          const lwPx = ln.lw >= 4 ? Math.min(2.8, Math.max(1.2, 0.9 + zoom * 0.15)) : 0.85;
          const k = col + '|' + lwPx.toFixed(1);
          let b = batches.get(k);
          if (!b) { b = { col, lw: lwPx, list: [] }; batches.set(k, b); }
          b.list.push(ln.pts);
        }
        batches.forEach((b) => {
          c.strokeStyle = b.col;
          c.lineWidth = b.lw;
          c.beginPath();
          for (let i = 0; i < b.list.length; i++) {
            const pts = b.list[i];
            const s0 = w2s(pts[0].x, pts[0].y);
            c.moveTo(s0.x, s0.y);
            for (let k = 1; k < pts.length; k++) {
              const sk = w2s(pts[k].x, pts[k].y);
              c.lineTo(sk.x, sk.y);
            }
          }
          c.stroke();
        });

        // Render Original PDF Texts (GL, Pipe Dia/Length, Node Names, Landmarks) RAZOR-SHARP on zoom!
        if (u.showTexts !== false && Array.isArray(u.texts) && u.texts.length > 0) {
          c.globalAlpha = Math.min(1, (u.opacity != null ? u.opacity : 0.65) + 0.28);
          const showAllDetail = zoom >= 1.2;
          const fontSize = zoom >= 4 ? 11.5 : zoom >= 1.5 ? 10 : 9.5;
          c.font = `600 ${fontSize}px Consolas, "Segoe UI", monospace`;
          c.textAlign = 'left';
          c.textBaseline = 'middle';
          let drawn = 0;
          const maxTexts = showAllDetail ? 450 : 120;
          const occ = new Set();
          for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) {
            const tx = u.texts[i];
            if (tx.x < uTl.x || tx.x > uBr.x || tx.y < uTl.y || tx.y > uBr.y) continue;
            if (!showAllDetail && !tx.isLandmark) continue;
            const sp = w2s(tx.x, tx.y);
            const cellK = `${Math.floor(sp.x / 46)},${Math.floor(sp.y / 14)}`;
            if (!tx.isGl && occ.has(cellK)) continue;
            occ.add(cellK);
            const label = tx.isGl ? `PDF GL:${tx.text}` : tx.text;
            if (tx.isGl) {
              // Crisp amber pill for Original PDF GL so user can directly verify against WaterLite GL!
              const tw = c.measureText(label).width + 6;
              c.fillStyle = isDark ? 'rgba(120, 53, 15, 0.85)' : 'rgba(254, 243, 199, 0.92)';
              c.fillRect(sp.x - 2, sp.y - fontSize * 0.65, tw, fontSize * 1.3);
              c.fillStyle = isDark ? '#fde68a' : '#92400e';
            } else {
              c.fillStyle = tx.isLandmark
                ? (isDark ? '#7dd3fc' : '#0369a1')
                : (isDark ? '#e2e8f0' : '#334155');
            }
            c.fillText(label, sp.x + 1, sp.y);
            drawn++;
          }
        }
        c.restore();
      } else if (u.img && u.img.complete && u.img.naturalWidth > 0) {
        const pTL = w2s(u.minX, u.minY);
        const pBR = w2s(u.maxX, u.maxY);
        const uw = pBR.x - pTL.x;
        const uh = pBR.y - pTL.y;
        if (Math.abs(uw) > 2 && Math.abs(uh) > 2) {
          c.save();
          c.globalAlpha = u.opacity != null ? u.opacity : 0.60;
          c.drawImage(u.img, Math.min(pTL.x, pBR.x), Math.min(pTL.y, pBR.y), Math.abs(uw), Math.abs(uh));
          c.restore();
        }
      }
    }

    if (!net) return;
    const tl = Vp().screenToWorld(0, 0);
    const br = Vp().screenToWorld(w, h);
    const padW = 40 / Math.max(0.002, st.view.zoom || 1);
    const vis = spatialIdx.queryViewport(tl.x - padW, tl.y - padW, br.x + padW, br.y + padW);
    const nodeMap = spatialIdx.nodeMap;

    // 0.5 Live Elevation Contours & Hypsometric GL Tint (when ⛰️ Contours toggle is ON)
    drawContourLayer(c, w2s, net, st, isDark);

    // 1. Project Boundaries, Ward Polygons & Manual Zone Loops
    const drawPoly = (poly, stroke, fill, label) => {
      const pts = poly.points || [];
      if (pts.length < 3) return;
      c.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const s = w2s(pts[i].x, pts[i].y);
        if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
      }
      c.closePath();
      c.fillStyle = fill; c.fill();
      c.strokeStyle = stroke; c.lineWidth = 2; c.stroke();
      if (label) {
        const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
        const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
        const sc = w2s(cx, cy);
        c.fillStyle = stroke; c.font = 'bold 11px Segoe UI';
        c.fillText(label, sc.x - 24, sc.y);
      }
    };
    (net.boundaries || []).forEach((b) => drawPoly(b, '#64748b', 'rgba(100,116,139,0.06)', b.name));
    (net.wardsPoly || []).forEach((wp) => drawPoly(wp, '#16a34a', 'rgba(22,163,74,0.08)', `${wp.name} (${wp.pop || 0})`));
    (net.zonePolys || []).forEach((zp) => drawPoly(zp, '#ad1457', 'rgba(173,20,87,0.08)', zp.name || 'Zone Loop'));

    // 2. Operational Zoning (OZ) & DMA Boundary Polygons + Closed Valves
    if (Zo()) Zo().drawZoneBoundaries(c, w2s, st);

    // 3. Drawn Road Centrelines
    (net.roads || []).forEach((rd) => {
      const pts = rd.points || [];
      if (pts.length < 2) return;
      c.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const s = w2s(pts[i].x, pts[i].y);
        if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
      }
      c.strokeStyle = '#94a3b8'; c.lineWidth = 5; c.lineCap = 'round';
      c.setLineDash([6, 4]); c.stroke(); c.setLineDash([]);
    });

    // 4. Barriers, Crossings & Near-Gap Red Warnings
    (net.barriers || []).forEach((brObj) => {
      const pts = brObj.points || [];
      if (pts.length < 2) return;
      const isSel = st.selected && st.selected.kind === 'barrier' && st.selected.id === brObj.id;
      const traceBar = () => {
        c.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const s = w2s(pts[i].x, pts[i].y);
          if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
        }
      };
      c.save();
      traceBar();
      c.strokeStyle = isSel ? '#facc15' : 'rgba(255, 255, 255, 0.85)';
      c.lineWidth = isSel ? 8.5 : 6.5;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.stroke();
      traceBar();
      c.strokeStyle = '#dc2626';
      c.lineWidth = 4;
      c.setLineDash([9, 5]);
      c.stroke();
      c.setLineDash([]);
      // Midpoint barrier badge
      const midIdx = Math.floor(pts.length / 2);
      const pA = pts[Math.max(0, midIdx - 1)], pB = pts[midIdx];
      const ms = w2s((pA.x + pB.x) * 0.5, (pA.y + pB.y) * 0.5);
      const bLbl = `🚧 ${brObj.name || 'Barrier'}`;
      c.font = 'bold 10px Segoe UI';
      const bw = c.measureText(bLbl).width + 10;
      c.fillStyle = isSel ? '#facc15' : '#dc2626';
      c.fillRect(ms.x - bw / 2, ms.y - 18, bw, 16);
      c.fillStyle = isSel ? '#0f172a' : '#ffffff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(bLbl, ms.x, ms.y - 10);
      c.restore();
    });
    (net.crossings || []).forEach((cr) => {
      const pts = cr.points || [];
      if (pts.length < 2) return;
      const isSel = st.selected && st.selected.kind === 'crossing' && st.selected.id === cr.id;
      const p1 = w2s(pts[0].x, pts[0].y), p2 = w2s(pts[1].x, pts[1].y);
      c.save();
      if (isSel) {
        c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y);
        c.strokeStyle = '#facc15'; c.lineWidth = 9; c.lineCap = 'round'; c.stroke();
      }
      c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y);
      c.strokeStyle = '#7c3aed'; c.lineWidth = 5; c.lineCap = 'round'; c.stroke();
      c.restore();
    });
    const nearGaps = (st.zoning && st.zoning.nearGaps) || [];
    for (let i = 0; i < nearGaps.length; i++) {
      const g = nearGaps[i];
      const p1 = w2s(g.a.x, g.a.y), p2 = w2s(g.b.x, g.b.y);
      c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y);
      c.strokeStyle = '#ef4444'; c.lineWidth = 2; c.setLineDash([4, 4]); c.stroke(); c.setLineDash([]);
    }

    // 5. Pipes / Conduits + Arrows + Labels (Smart Batched LOD for 10k-50k networks!)
    const res = st.results;
    const bgId = st.display.bgMap || 'none';
    const satHalo = bgId === 'esri_sat' || bgId === 'gmap_sat' || bgId === 'gmap_hybrid';
    const lightBasemap = bgId === 'osm' || bgId === 'carto' || bgId === 'opentopo' || bgId === 'gmap_road';
    const useLightText = satHalo || (!lightBasemap && isDark);
    const labelTextCol = useLightText ? '#f8fafc' : '#0f172a';
    const labelHaloCol = useLightText ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.88)';
    // Pure Zoom-Driven Progressive LOD (ZERO pan flicker, clean at low zoom, full detail when zoomed in!)
    const zoom = st.view.zoom || 1;
    const isLayoutView = st.viewMode === 'layout';
    const denseNet = zoom < 0.65 && vis.links.length > 200;
    const multiLinks = st.multiSelectedLinks || new Set();
    const linkLblCells = new Set();

    if (denseNet) {
      const byCol = new Map();
      const selBatch = [];
      for (let i = 0; i < vis.links.length; i++) {
        const l = vis.links[i];
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (!a || !b) continue;
        const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
        if ((st.selected && st.selected.kind === 'link' && st.selected.id === l.id) || multiLinks.has(l.id)) {
          selBatch.push(pts);
        }
        const lr = res && res.linkResults ? res.linkResults[l.id] : null;
        const col = pipeColorFor(l, lr, st.viewMode, isSewer);
        let arr = byCol.get(col);
        if (!arr) { arr = []; byCol.set(col, arr); }
        arr.push(pts);
      }
      if (satHalo) {
        c.beginPath();
        byCol.forEach((list) => {
          for (let i = 0; i < list.length; i++) {
            const pts = list[i];
            const p0 = w2s(pts[0].x, pts[0].y);
            c.moveTo(p0.x, p0.y);
            for (let j = 1; j < pts.length; j++) { const pj = w2s(pts[j].x, pts[j].y); c.lineTo(pj.x, pj.y); }
          }
        });
        c.strokeStyle = 'rgba(255,255,255,0.65)';
        c.lineWidth = Math.max(2.6, 3.0 * st.display.pipeWidthMult);
        c.stroke();
      }
      byCol.forEach((list, col) => {
        c.beginPath();
        for (let i = 0; i < list.length; i++) {
          const pts = list[i];
          const p0 = w2s(pts[0].x, pts[0].y);
          c.moveTo(p0.x, p0.y);
          for (let j = 1; j < pts.length; j++) {
            const pj = w2s(pts[j].x, pts[j].y);
            c.lineTo(pj.x, pj.y);
          }
        }
        c.strokeStyle = col;
        c.lineWidth = Math.max(1.3, 1.7 * st.display.pipeWidthMult);
        c.stroke();
      });
      if (selBatch.length) {
        c.beginPath();
        for (let i = 0; i < selBatch.length; i++) {
          const pts = selBatch[i];
          const p0 = w2s(pts[0].x, pts[0].y);
          c.moveTo(p0.x, p0.y);
          for (let j = 1; j < pts.length; j++) { const pj = w2s(pts[j].x, pts[j].y); c.lineTo(pj.x, pj.y); }
        }
        c.strokeStyle = '#facc15';
        c.lineWidth = Math.max(3.6, 4.2 * st.display.pipeWidthMult);
        c.stroke();
      }
    } else {
      for (let i = 0; i < vis.links.length; i++) {
        const l = vis.links[i];
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (!a || !b) continue;
        const lr = res && res.linkResults ? res.linkResults[l.id] : null;
        const col = pipeColorFor(l, lr, st.viewMode, isSewer);
        const isSel = (st.selected && st.selected.kind === 'link' && st.selected.id === l.id) || multiLinks.has(l.id);
        const rawPts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
        const dStartA = Math.hypot(rawPts[0].x - a.x, rawPts[0].y - a.y);
        const dStartB = Math.hypot(rawPts[0].x - b.x, rawPts[0].y - b.y);
        const orderedPts = dStartB < dStartA ? rawPts.slice().reverse() : rawPts;
        const pts = orderedPts.map((p) => w2s(p.x, p.y));

        const drawPath = () => {
          c.beginPath();
          for (let j = 0; j < pts.length; j++) { if (j === 0) c.moveTo(pts[j].x, pts[j].y); else c.lineTo(pts[j].x, pts[j].y); }
        };
        if (satHalo || isSel) {
          drawPath();
          c.strokeStyle = isSel ? '#facc15' : 'rgba(255,255,255,0.85)';
          c.lineWidth = (isSel ? 7 : 5.5) * st.display.pipeWidthMult;
          c.stroke();
        }
        drawPath();
        c.strokeStyle = col;
        c.lineWidth = Math.max(2, (l.diameter >= 250 ? 4.2 : 2.8) * st.display.pipeWidthMult);
        if (l.status === 'closed') c.setLineDash([5, 4]);
        c.stroke();
        c.setLineDash([]);

        // Compute true arc-length midpoint & local tangent ON the polyline (so arrows & labels sit directly on curved/bent pipes!)
        let totScrLen = 0;
        for (let j = 1; j < pts.length; j++) totScrLen += Math.hypot(pts[j].x - pts[j - 1].x, pts[j].y - pts[j - 1].y);
        let mx = (pts[0].x + pts[pts.length - 1].x) * 0.5;
        let my = (pts[0].y + pts[pts.length - 1].y) * 0.5;
        let segDx = pts[pts.length - 1].x - pts[0].x;
        let segDy = pts[pts.length - 1].y - pts[0].y;
        if (totScrLen > 1e-3) {
          const halfScr = totScrLen * 0.5;
          let gone = 0;
          for (let j = 1; j < pts.length; j++) {
            const dx = pts[j].x - pts[j - 1].x;
            const dy = pts[j].y - pts[j - 1].y;
            const sl = Math.hypot(dx, dy);
            if (gone + sl >= halfScr && sl > 1e-6) {
              const frac = (halfScr - gone) / sl;
              mx = pts[j - 1].x + dx * frac;
              my = pts[j - 1].y + dy * frac;
              segDx = dx;
              segDy = dy;
              break;
            }
            gone += sl;
          }
        }
        if (!isLayoutView && st.display.showArrows && zoom >= 0.75 && lr && Math.abs(lr.flowLps || 0) > 1e-3 && totScrLen > 28) {
          const ang = Math.atan2(segDy, segDx) + (lr.flowLps < 0 ? Math.PI : 0);
          c.save(); c.translate(mx, my); c.rotate(ang);
          c.beginPath(); c.moveTo(6.5, 0); c.lineTo(-4.5, -4.2); c.lineTo(-2.2, 0); c.lineTo(-4.5, 4.2); c.closePath();
          c.fillStyle = isDark || satHalo ? '#fff' : '#0f172a';
          c.strokeStyle = isDark || satHalo ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.85)';
          c.lineWidth = 1;
          c.stroke();
          c.fill();
          c.restore();
        }
        if (st.display.showLabels && ((zoom >= 1.5 && totScrLen > 52) || isSel)) {
          const lck = `${Math.floor(mx / 120)},${Math.floor(my / 22)}`;
          if (isSel || !linkLblCells.has(lck)) {
            linkLblCells.add(lck);
            c.font = '600 10px Segoe UI';
            let vStr = '';
            if (!isLayoutView && lr && lr.velocity != null) {
              const vAbs = Math.abs(lr.velocity);
              const vFmt = vAbs >= 0.005 ? vAbs.toFixed(2) : (vAbs >= 0.0005 ? vAbs.toFixed(3) : '0.00');
              vStr = ` • ${vFmt}m/s`;
            }
            const txt = `${l.label} Ø${l.diameter || 150}${vStr}`;
            if (bgId !== 'none') {
              c.strokeStyle = labelHaloCol; c.lineWidth = 3; c.lineJoin = 'round';
              c.strokeText(txt, mx + 6, my - 6);
            }
            c.fillStyle = labelTextCol;
            c.fillText(txt, mx + 6, my - 6);
          }
        }
      }
    }

    // 6. Nodes (Clean Progressive Zoom-Driven LOD — zero congestion at low zoom, full detail when zoomed in!)
    const isSmallNet = (net.nodes || []).length <= 120;
    const hideJunctionDots = !isSmallNet && zoom < 0.45;
    const tinyJunctionDots = !isSmallNet && zoom < 1.15;
    const nodeRad = zoom >= 2.0 ? 4.5 : (zoom >= 1.4 ? 3.2 : 2.5);
    const showJunctionLabels = isSmallNet ? zoom >= 0.65 : zoom >= 1.6;
    const nodeLblCells = new Set();
    const placedNodeBoxes = [];
    const nodeBoxOverlaps = (x1, y1, w, h) => placedNodeBoxes.some((b) => !(x1 + w < b[0] || x1 > b[2] || y1 + h < b[1] || y1 > b[3]));
    for (let i = 0; i < vis.nodes.length; i++) {
      const n = vis.nodes[i];
      const isSel = (st.selected && st.selected.kind === 'node' && st.selected.id === n.id) || st.multiSelected.has(n.id);
      if (n.type === 'junction' && hideJunctionDots && !isSel) continue;
      const p = w2s(n.x, n.y);
      const nr = (!isLayoutView && res && res.nodeResults) ? res.nodeResults[n.id] : null;
      const col = nodeColorFor(n, nr, st.viewMode, isSewer);

      if (n.type === 'junction') {
        if (tinyJunctionDots && !isSel) {
          c.beginPath();
          c.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
          c.fillStyle = col;
          c.fill();
        } else {
          c.beginPath();
          c.arc(p.x, p.y, isSel ? 6.2 : nodeRad, 0, Math.PI * 2);
          c.fillStyle = isSel ? '#facc15' : col; c.fill();
          c.strokeStyle = isSel ? '#0f172a' : '#ffffff'; c.lineWidth = isSel ? 2.2 : 1.1; c.stroke();
        }
      } else if (n.type === 'tank') {
        const isProp = Boolean(n.isSuggested || /^prop/i.test(n.label || ''));
        c.beginPath();
        c.rect(p.x - 8, p.y - 8, 16, 16);
        c.fillStyle = isProp ? '#0284c7' : '#059669'; c.fill();
        c.strokeStyle = isSel ? '#facc15' : '#ffffff'; c.lineWidth = 2; c.stroke();
      } else {
        c.beginPath();
        c.moveTo(p.x - 9, p.y - 6); c.lineTo(p.x + 9, p.y - 6); c.lineTo(p.x + 6, p.y + 7); c.lineTo(p.x - 6, p.y + 7); c.closePath();
        c.fillStyle = isSewer ? '#9333ea' : '#059669'; c.fill();
        c.strokeStyle = isSel ? '#facc15' : '#ffffff'; c.lineWidth = 2; c.stroke();
      }

      if (st.display.showLabels && ((n.type !== 'junction') || isSel || showJunctionLabels)) {
        const deepZoom = zoom >= 4.0;
        const nck = `${Math.floor(p.x / 115)},${Math.floor(p.y / 22)}`;
        if (n.type === 'junction' && !isSel && !deepZoom && nodeLblCells.has(nck)) continue;
        if (n.type === 'junction' && !deepZoom) nodeLblCells.add(nck);
        c.font = n.type === 'junction' ? '600 10px Segoe UI' : 'bold 11px Segoe UI';
        const hasGl = Number.isFinite(Number(n.elevation));
        const glTxt = hasGl ? ` GL:${Number(n.elevation).toFixed(1)}m` : '';
        let suffix = '';
        if (n.type === 'junction') {
          if (isSewer) {
            const ilTxt = n.il != null ? ` IL:${Number(n.il).toFixed(1)}m` : '';
            suffix = `${glTxt}${ilTxt}`;
          } else if (!isLayoutView && nr && nr.pressure != null) {
            suffix = `${glTxt} • P:${nr.pressure.toFixed(1)}m`;
          } else {
            suffix = glTxt;
          }
        } else {
          if (!isSewer && n.type === 'tank' && Number.isFinite(Number(n.stagingM))) {
            suffix = ` (Stg ${Number(n.stagingM).toFixed(0)}m)`;
          } else if (!isSewer && nr && nr.pressure != null && !isLayoutView) {
            suffix = ` (${nr.pressure.toFixed(1)}m)`;
          } else if (isSewer && n.il != null) {
            suffix = ` IL:${Number(n.il).toFixed(1)}m`;
          } else if (hasGl) {
            suffix = ` (GL ${Number(n.elevation).toFixed(1)}m)`;
          }
        }
        let baseLbl = n.label;
        if (!isSewer && n.type !== 'junction') {
          const isProp = Boolean(n.isSuggested || /^prop/i.test(n.label || ''));
          const cleanNm = String(n.label || n.id).replace(/^Proposed\s+/i, '').replace(/^Prop-/i, '').replace(/^Existing\s+/i, '');
          baseLbl = isProp ? `Proposed ${cleanNm}` : `Existing ${cleanNm}`;
        }
        const lblTxt = `${baseLbl}${suffix}`;
        const tw = c.measureText(lblTxt).width + 4;
        const th = n.type === 'junction' ? 12 : 14;
        const baseDx = n.type === 'junction' ? 8 : 12;
        const baseDy = n.type === 'junction' ? -6 : 4;
        let lx = p.x + baseDx;
        let ly = p.y + baseDy;
        if (placedNodeBoxes.length < 180) {
          const cands = [
            [p.x + baseDx, p.y + baseDy],
            [p.x + baseDx, p.y + 14],
            [p.x - tw - 6, p.y + baseDy],
            [p.x - tw - 6, p.y + 14],
            [p.x + baseDx, p.y - 20],
            [p.x + baseDx, p.y + 28]
          ];
          for (let ci = 0; ci < cands.length; ci++) {
            const [cx, cy] = cands[ci];
            if (!nodeBoxOverlaps(cx - 2, cy - th + 2, tw + 2, th + 2)) {
              lx = cx; ly = cy; break;
            }
          }
          placedNodeBoxes.push([lx - 2, ly - th + 2, lx + tw, ly + 4]);
        }
        if (bgId !== 'none' || n.type !== 'junction') {
          c.strokeStyle = labelHaloCol; c.lineWidth = 3; c.lineJoin = 'round';
          c.strokeText(lblTxt, lx, ly);
        }
        c.fillStyle = labelTextCol;
        c.fillText(lblTxt, lx, ly);
      }
    }

    // 7. Spot Levels (GL)
    const spots = net.spots || [];
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      const p = w2s(sp.x, sp.y);
      const isSel = st.selected && st.selected.kind === 'spot' && st.selected.id === sp.id;
      if (isSel) {
        c.beginPath(); c.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
        c.strokeStyle = '#facc15'; c.lineWidth = 2.5; c.stroke();
      }
      c.fillStyle = '#0d9488';
      c.beginPath(); c.arc(p.x, p.y, isSel ? 4.5 : 3.5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#ffffff'; c.lineWidth = 1; c.stroke();
      c.fillStyle = isDark || satHalo ? '#5eead4' : '#0f766e';
      c.font = 'bold 10px Consolas';
      c.fillText(`GL ${Number(sp.gl).toFixed(2)}`, p.x + 7, p.y + 3);
    }
  }

  /**
   * Layer 1: Live 60 FPS Overlay (Photoshop Marching Ants + Pipe Chaining Snap/Rubber-Band + Reticle)
   */
  function drawOverlay(ctx, spatialIdx, overlayState) {
    const st = S();
    const net = st.network;
    const w2s = Vp().worldToScreen;
    const { mouseWorld, mouseInCanvas, snapNode, antsOffset } = overlayState;
    const nodeMap = spatialIdx.nodeMap;

    // 1. Persisted Photoshop Marching-Ants Lasso Selection Polygon!
    if (Array.isArray(st.lassoSelectionPoly) && st.lassoSelectionPoly.length >= 3) {
      const sp = st.lassoSelectionPoly.map((pt) => w2s(pt.x, pt.y));
      drawMarchingAnts(ctx, sp, true, 'rgba(56, 189, 248, 0.14)', antsOffset);
    }

    const isPolyTool = ['lasso', 'ward', 'boundary', 'zonePoly'].includes(st.tool);
    const isLineTool = ['road', 'barrier', 'crossing'].includes(st.tool);
    const isLinkTool = ['pipe', 'connect', 'pump', 'valve'].includes(st.tool);
    const toolColor = (st.tool === 'barrier' || st.tool === 'delete') ? '#ef4444'
      : st.tool === 'ward' ? '#22c55e'
      : st.tool === 'crossing' ? '#a855f7'
      : st.tool === 'zonePoly' ? '#ec4899'
      : '#38bdf8';

    // 2. Active Drawing Polyline / Polygon / Photoshop Lasso (in progress!)
    if (st.pendingPts && st.pendingPts.length) {
      const screenPts = st.pendingPts.map((pt) => w2s(pt.x, pt.y));
      const curScr = mouseInCanvas ? w2s(mouseWorld.x, mouseWorld.y) : null;

      if (st.tool === 'lasso') {
        const previewPts = curScr ? screenPts.concat([curScr]) : screenPts;
        drawMarchingAnts(ctx, previewPts, previewPts.length >= 3, 'rgba(56, 189, 248, 0.15)', antsOffset);
      } else {
        if (isPolyTool && screenPts.length >= 2) {
          ctx.beginPath();
          screenPts.forEach((s, i) => { if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y); });
          if (curScr) ctx.lineTo(curScr.x, curScr.y);
          ctx.closePath();
          ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
          ctx.fill();
        }
        ctx.beginPath();
        screenPts.forEach((s, i) => { if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y); });
        ctx.strokeStyle = toolColor;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.stroke();

        if (curScr) {
          const lastS = screenPts[screenPts.length - 1];
          ctx.beginPath();
          ctx.moveTo(lastS.x, lastS.y);
          ctx.lineTo(curScr.x, curScr.y);
          if (isPolyTool && screenPts.length >= 2) ctx.lineTo(screenPts[0].x, screenPts[0].y);
          ctx.strokeStyle = toolColor;
          ctx.lineWidth = 1.8;
          ctx.setLineDash([3, 4]);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // Vertex handles (yellow start ring — click it to close polygon!)
      for (let idx = 0; idx < screenPts.length; idx++) {
        const s = screenPts[idx];
        ctx.beginPath();
        ctx.arc(s.x, s.y, idx === 0 ? 5 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#facc15' : toolColor;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // 3. Continuous Pipe / Pump / Valve Chaining Snap + Live Dotted Rubber-Band
    if (isLinkTool && mouseInCanvas) {
      const fromNd = st.pendingFrom ? (nodeMap.get(st.pendingFrom) || (net && (net.nodes || []).find((n) => n.id === st.pendingFrom))) : null;

      if (fromNd) {
        const pA = w2s(fromNd.x, fromNd.y);
        const targetW = snapNode && snapNode.id !== fromNd.id ? { x: snapNode.x, y: snapNode.y } : mouseWorld;
        const pB = w2s(targetW.x, targetW.y);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.strokeStyle = snapNode && snapNode.id !== fromNd.id ? '#facc15' : '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Chain anchor highlight ring
        ctx.beginPath();
        ctx.arc(pA.x, pA.y, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.30)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.stroke();

        // Live distance badge
        const distM = Math.round(Sp().dist2D(fromNd.x, fromNd.y, targetW.x, targetW.y));
        if (distM > 0) {
          const mx = (pA.x + pB.x) * 0.5, my = (pA.y + pB.y) * 0.5;
          const lbl = `${distM} m`;
          ctx.font = 'bold 10.5px Consolas, monospace';
          const tw = ctx.measureText(lbl).width + 10;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.fillRect(mx - tw / 2, my - 17, tw, 16);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(lbl, mx - tw / 2 + 5, my - 5);
        }
        ctx.restore();
      }

      if (snapNode) {
        const sp = w2s(snapNode.x, snapNode.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.28)';
        ctx.fill();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        const isSameEnd = fromNd && snapNode.id === fromNd.id;
        const sLbl = isSameEnd ? `FINISH: ${snapNode.label}` : `SNAP: ${snapNode.label}`;
        ctx.font = 'bold 10px Segoe UI';
        const sw = ctx.measureText(sLbl).width + 10;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.fillRect(sp.x + 12, sp.y - 16, sw, 16);
        ctx.fillStyle = isSameEnd ? '#38bdf8' : '#facc15';
        ctx.fillText(sLbl, sp.x + 17, sp.y - 4);
        ctx.restore();
      }
    }

    // 4. Active-Tool Crisp Cursor Reticle
    if (st.tool !== 'select' && mouseInCanvas) {
      const cs = w2s(mouseWorld.x, mouseWorld.y);
      ctx.save();
      ctx.strokeStyle = toolColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cs.x, cs.y, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cs.x - 14, cs.y); ctx.lineTo(cs.x - 5, cs.y);
      ctx.moveTo(cs.x + 5, cs.y);  ctx.lineTo(cs.x + 14, cs.y);
      ctx.moveTo(cs.x, cs.y - 14); ctx.lineTo(cs.x, cs.y - 5);
      ctx.moveTo(cs.x, cs.y + 5);  ctx.lineTo(cs.x, cs.y + 14);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Top-Right Real-Time Original PDF / DXF Reference PiP Renderer
   * Tracks Active Lasso -> Persisted Selection -> Single Selected Element -> Live Cursor / Viewport
   * and renders the original PDF/DXF geometry + labels + synced selection outline at 60 FPS!
   */
  function drawRefPip(pCtx, pw, ph, spatialIdx, overlayState, mainW, mainH) {
    const st = S();
    const u = st.underlay;
    if (!u || !pCtx || pw < 20 || ph < 20) return null;

    const isDark = st.theme === 'dark';
    const isHi = st.lang === 'hi';
    const net = st.network;
    const nodeMap = spatialIdx ? spatialIdx.nodeMap : new Map();
    const { mouseWorld, mouseInCanvas, antsOffset } = overlayState || {};
    const zoomMul = Math.max(0.5, Math.min(4.0, Number(u.pipZoomMul) || 1.0));
    const mainZoom = Math.max(0.01, st.view.zoom || 1);

    // Determine tracked world center (cx, cy) & effective scale (pipZoom px/world-unit)
    let cx = 0, cy = 0, pipZoom = mainZoom * zoomMul;
    let modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
    let footerHint = '';

    const fitBox = (bMinX, bMaxX, bMinY, bMaxY, padFrac) => {
      const bw = Math.max(12, bMaxX - bMinX);
      const bh = Math.max(12, bMaxY - bMinY);
      const pad = 1 + (padFrac || 0.35);
      const fitZ = Math.min(pw / (bw * pad), ph / (bh * pad));
      cx = (bMinX + bMaxX) * 0.5;
      cy = (bMinY + bMaxY) * 0.5;
      pipZoom = Math.max(0.05, Math.min(40, fitZ * zoomMul));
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
    } else if (hasLassoPoly || multiN > 0 || multiL > 0) {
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
      if (Number.isFinite(x0)) {
        fitBox(x0, x1, y0, y1, 0.38);
      } else {
        const mc = Vp().screenToWorld((mainW || 800) * 0.5, (mainH || 500) * 0.5);
        cx = mc.x; cy = mc.y;
      }
      modeLabel = isHi ? 'चयनित क्षेत्र' : 'SELECTED';
      footerHint = isHi
        ? `चयन: ${multiN} नोड्स, ${multiL} पाइप (मूल दृश्य)`
        : `Selection: ${multiN} nodes, ${multiL} pipes`;
    } else if (st.selected && net) {
      let found = false;
      if (st.selected.kind === 'node') {
        const nd = nodeMap.get(st.selected.id) || (net.nodes || []).find((n) => n.id === st.selected.id);
        if (nd) {
          cx = nd.x; cy = nd.y;
          pipZoom = Math.max(mainZoom, 1.8) * zoomMul;
          modeLabel = isHi ? 'चुना नोड' : 'NODE';
          footerHint = `${nd.label || nd.id} • GL:${Number(nd.elevation || 0).toFixed(1)}m`;
          found = true;
        }
      } else if (st.selected.kind === 'link') {
        const lk = (net.links || []).find((l) => l.id === st.selected.id);
        if (lk) {
          const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
          if (a && b) {
            fitBox(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y), 0.7);
            modeLabel = isHi ? 'चुना पाइप' : 'PIPE';
            footerHint = `${lk.label || lk.id} • Ø${lk.diameter || 110}mm • ${Math.round(lk.length || 0)}m`;
            found = true;
          }
        }
      } else if (st.selected.kind === 'spot') {
        const sp = (net.spots || []).find((s) => s.id === st.selected.id);
        if (sp) {
          cx = sp.x; cy = sp.y;
          pipZoom = Math.max(mainZoom, 2.0) * zoomMul;
          modeLabel = 'SPOT GL';
          footerHint = `GL: ${Number(sp.gl || 0).toFixed(2)} m`;
          found = true;
        }
      }
      if (!found) {
        const mc = Vp().screenToWorld((mainW || 800) * 0.5, (mainH || 500) * 0.5);
        cx = mc.x; cy = mc.y;
      }
    } else if (mouseInCanvas && mouseWorld) {
      cx = mouseWorld.x;
      cy = mouseWorld.y;
      pipZoom = Math.max(mainZoom, 1.35) * zoomMul;
      modeLabel = isHi ? 'कर्सर लाइव' : 'CURSOR';
      footerHint = `X:${cx.toFixed(1)} Y:${cy.toFixed(1)}`;
    } else {
      const mc = Vp().screenToWorld((mainW || 800) * 0.5, (mainH || 500) * 0.5);
      cx = mc.x; cy = mc.y;
      pipZoom = mainZoom * zoomMul;
      modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
      footerHint = `${Math.round(pipZoom * 100)}%`;
    }

    const toPipX = (wx) => pw * 0.5 + (wx - cx) * pipZoom;
    const toPipY = (wy) => ph * 0.5 + (wy - cy) * pipZoom;
    const halfW = (pw * 0.5) / pipZoom;
    const halfH = (ph * 0.5) / pipZoom;
    const vMinX = cx - halfW, vMaxX = cx + halfW;
    const vMinY = cy - halfH, vMaxY = cy + halfH;

    // 1. Clean high-contrast CAD background
    pCtx.clearRect(0, 0, pw, ph);
    pCtx.fillStyle = isDark ? '#0b1120' : '#ffffff';
    pCtx.fillRect(0, 0, pw, ph);

    // 2. Render Original PDF / DXF Geometry
    if (u.kind === 'vector' && Array.isArray(u.lines)) {
      pCtx.save();
      const batches = new Map();
      const pushLine = (ln) => {
        if (!ln || ln.maxX < vMinX || ln.minX > vMaxX || ln.maxY < vMinY || ln.minY > vMaxY) return;
        let col = ln.rgbHex || '#64748b';
        if (isDark && (col === '#000000' || col === '#101010' || col === '#111111')) col = '#cbd5e1';
        else if (isDark && (col === '#545454' || col === '#505050')) col = '#94a3b8';
        else if (!isDark && (col === '#ffffff' || col === '#f8fafc')) col = '#334155';
        const lwPx = ln.lw >= 4 ? Math.min(2.4, Math.max(1.2, 0.9 + pipZoom * 0.12)) : 1.0;
        const k = col + '|' + lwPx.toFixed(1);
        let b = batches.get(k);
        if (!b) { b = { col, lw: lwPx, list: [] }; batches.set(k, b); }
        b.list.push(ln.pts);
      };

      if (u.lineGrid && u.gridCell > 0) {
        const gc = u.gridCell;
        const gx0 = Math.floor(vMinX / gc), gx1 = Math.floor(vMaxX / gc);
        const gy0 = Math.floor(vMinY / gc), gy1 = Math.floor(vMaxY / gc);
        const cellCount = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);
        if (cellCount <= 400) {
          const seen = new Set();
          const big = u.lineGrid.get('__big');
          if (big) {
            for (let i = 0; i < big.length; i++) { seen.add(big[i]); pushLine(u.lines[big[i]]); }
          }
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
              const bucket = u.lineGrid.get(`${gx},${gy}`);
              if (!bucket) continue;
              for (let i = 0; i < bucket.length; i++) {
                const idx = bucket[i];
                if (seen.has(idx)) continue;
                seen.add(idx);
                pushLine(u.lines[idx]);
              }
            }
          }
        } else {
          const step = u.lines.length > 25000 ? Math.ceil(u.lines.length / 25000) : 1;
          for (let i = 0; i < u.lines.length; i += step) pushLine(u.lines[i]);
        }
      } else {
        for (let i = 0; i < u.lines.length; i++) pushLine(u.lines[i]);
      }

      pCtx.lineCap = 'round';
      pCtx.lineJoin = 'round';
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

      // Render Original PDF / DXF Texts (GL, Pipe Dia/Length, Landmarks, Nodes) crisply inside PiP!
      if (Array.isArray(u.texts) && u.texts.length > 0) {
        const fontSize = pipZoom >= 3 ? 10.5 : 9.5;
        pCtx.font = `600 ${fontSize}px Consolas, "Segoe UI", monospace`;
        pCtx.textAlign = 'left';
        pCtx.textBaseline = 'middle';
        const occ = new Set();
        let drawn = 0;
        const maxTexts = 160;
        const drawTxt = (tx) => {
          if (drawn >= maxTexts || !tx) return;
          if (tx.x < vMinX || tx.x > vMaxX || tx.y < vMinY || tx.y > vMaxY) return;
          const sx = toPipX(tx.x), sy = toPipY(tx.y);
          const ck = `${Math.floor(sx / 38)},${Math.floor(sy / 12)}`;
          if (!tx.isGl && !tx.isPipeLbl && occ.has(ck)) return;
          occ.add(ck);
          if (tx.isGl) {
            const lbl = tx.text;
            const tw = pCtx.measureText(lbl).width + 4;
            pCtx.fillStyle = isDark ? 'rgba(120, 53, 15, 0.85)' : 'rgba(254, 243, 199, 0.92)';
            pCtx.fillRect(sx - 1, sy - fontSize * 0.6, tw, fontSize * 1.2);
            pCtx.fillStyle = isDark ? '#fde68a' : '#92400e';
            pCtx.fillText(lbl, sx + 1, sy);
          } else if (tx.isPipeLbl) {
            pCtx.fillStyle = isDark ? '#67e8f9' : '#0369a1';
            pCtx.fillText(tx.text, sx + 1, sy);
          } else if (tx.isLandmark) {
            pCtx.fillStyle = isDark ? '#93c5fd' : '#1d4ed8';
            pCtx.fillText(tx.text, sx + 1, sy);
          } else {
            pCtx.fillStyle = isDark ? '#e2e8f0' : '#334155';
            pCtx.fillText(tx.text, sx + 1, sy);
          }
          drawn++;
        };

        if (u.textGrid && u.gridCell > 0) {
          const gc = u.gridCell;
          const gx0 = Math.floor(vMinX / gc), gx1 = Math.floor(vMaxX / gc);
          const gy0 = Math.floor(vMinY / gc), gy1 = Math.floor(vMaxY / gc);
          if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) <= 400) {
            for (let gx = gx0; gx <= gx1 && drawn < maxTexts; gx++) {
              for (let gy = gy0; gy <= gy1 && drawn < maxTexts; gy++) {
                const bucket = u.textGrid.get(`${gx},${gy}`);
                if (!bucket) continue;
                for (let i = 0; i < bucket.length && drawn < maxTexts; i++) drawTxt(u.texts[bucket[i]]);
              }
            }
          } else {
            for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) drawTxt(u.texts[i]);
          }
        } else {
          for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) drawTxt(u.texts[i]);
        }
      }
      pCtx.restore();
    } else if (u.img && u.img.complete && u.img.naturalWidth > 0) {
      const pTLx = toPipX(u.minX), pTLy = toPipY(u.minY);
      const pBRx = toPipX(u.maxX), pBRy = toPipY(u.maxY);
      const uw = pBRx - pTLx, uh = pBRy - pTLy;
      if (Math.abs(uw) > 2 && Math.abs(uh) > 2) {
        pCtx.drawImage(u.img, Math.min(pTLx, pBRx), Math.min(pTLy, pBRy), Math.abs(uw), Math.abs(uh));
      }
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

  return {
    drawScene,
    drawOverlay,
    drawRefPip,
    drawMarchingAnts
  };
});
