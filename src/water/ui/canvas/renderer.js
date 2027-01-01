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

  /** Half the width of a road on the screen; never so thin that its two edges run into one. */
  function roadHalfPx(net, widthM) {
    const g = net && net.georef, perM = g && g.metersPerPixel ? 1 / g.metersPerPixel : 1;
    return Math.max(2, 0.5 * (Number(widthM) > 0 ? Number(widthM) : 6) * perM * (root.WL.State.store.view.zoom || 1));
  }

  /** A drawn road: its two edges, and the centreline (along which pipes are laid) thin and dotted. */
  function drawRoadEdges(c, pts, half, color) {
    if (pts.length < 2) return;
    const line = (list) => { c.beginPath(); list.forEach((s, i) => (i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y))); c.stroke(); };
    c.save();
    c.strokeStyle = color; c.lineJoin = 'round'; c.lineCap = 'butt'; c.lineWidth = 1.6; c.setLineDash([]);
    line(root.WL.Spatial.offsetPolyline(pts, half)); line(root.WL.Spatial.offsetPolyline(pts, -half));
    if (half > 5) { c.globalAlpha *= 0.5; c.lineWidth = 1; c.setLineDash([5, 5]); line(pts); }
    c.restore();
  }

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

  // Pipes and junctions that no water reaches (an empty tank, a closed valve): not to be taken for good or bad ones
  const NO_WATER = '#64748b', NO_WATER_DASH = [3, 5];

  /** Under the pipes: a band that tells how the old pipe there stands, and the old pipes themselves with their size. */
  function drawOldNetwork(c, st, net, w2s, vis, nodeMap, halo) {
    const res = root.WL.OldNetwork.forMap(st), colours = root.WL.OldNetworkUI.COLOUR, zoom = st.view.zoom || 1;
    if (!res) return;
    const trace = (pts) => pts.forEach((p, i) => { const q = w2s(p.x, p.y); if (i) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y); });
    const byColour = new Map();
    vis.links.forEach((l) => {
      const r = res.byId.get(l.id), a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!r || !a || !b) return;
      const col = colours[r.verdict];
      if (!byColour.has(col)) byColour.set(col, []);
      byColour.get(col).push(Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b]);
    });
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.globalAlpha = 0.38;
    c.lineWidth = Math.max(5, Math.min(14, 9 * Math.sqrt(zoom)));
    byColour.forEach((lines, col) => { c.beginPath(); lines.forEach(trace); c.strokeStyle = col; c.stroke(); });
    c.globalAlpha = 1;
    c.beginPath();
    net.oldPipes.forEach((p) => trace(p.points));
    c.strokeStyle = '#7c3aed'; c.lineWidth = 1.6; c.setLineDash([7, 4]); c.stroke(); c.setLineDash([]);
    if (st.display.showLabels && zoom >= 1.5) {
      const cells = new Set(), w = c.canvas.width, h = c.canvas.height;
      c.font = '600 10px Segoe UI'; c.strokeStyle = halo; c.lineWidth = 3; c.fillStyle = '#7c3aed';
      net.oldPipes.forEach((p) => {
        const i = Math.max(1, Math.floor(p.points.length / 2)), u = w2s(p.points[i - 1].x, p.points[i - 1].y), v = w2s(p.points[i].x, p.points[i].y), x = (u.x + v.x) / 2, y = (u.y + v.y) / 2;
        const cell = `${Math.floor(x / 90)},${Math.floor(y / 20)}`;
        if (x < 0 || y < 0 || x > w || y > h || cells.has(cell)) return;
        cells.add(cell);
        const t = root.WL.OldNetwork.sizeName(p);
        c.strokeText(t, x + 6, y + 14); c.fillText(t, x + 6, y + 14);
      });
    }
    c.restore();
  }

  function pipeColorFor(l, lr, viewMode) {
    if (l.status === 'closed') return '#94a3b8';
    const st = S();
    const customCol = st.display && st.display.customPipeColor;
    if (customCol && customCol !== 'auto') return customCol;
    if (viewMode === 'layout') return st.theme === 'dark' ? '#64748b' : '#334155';
    if (viewMode === 'zones') return l.zoneColor || '#0284c7';
    if (l.type === 'pump') return '#ea580c';
    if (l.type === 'valve') return '#db2777';
    if (lr && lr.active) {
      const cr = S().waterCriteria || {};
      const maxV = Number.isFinite(Number(cr.maxVelocityMs)) ? Number(cr.maxVelocityMs) : 3.0;
      const dia = Number(l.diameter) || 110;
      if (lr.velocity > maxV) return '#dc2626';
      if (lr.velocity < 0.3) return dia <= 110 ? '#38bdf8' : '#f59e0b';
      return '#16a34a';
    }
    if (lr) return NO_WATER;
    // Not solved yet: by size
    const d = l.diameter || 110;
    return d <= 110 ? '#38bdf8' : d <= 160 ? '#10b981' : d <= 250 ? '#f59e0b' : '#ef4444';
  }

  function nodeColorFor(n, nr, viewMode) {
    if (n.type !== 'junction') return '#0284c7';
    if (viewMode === 'layout') return '#475569';
    if (viewMode === 'zones') return n.zoneColor || '#0284c7';
    if (nr && nr.connected) {
      const cr = S().waterCriteria || {};
      const minP = Number.isFinite(Number(cr.minPressureM)) ? Number(cr.minPressureM) : 17;
      const maxP = Number.isFinite(Number(cr.maxPressureM)) ? Number(cr.maxPressureM) : 28;
      if (nr.pressure < 0) return '#dc2626';
      if (nr.pressure < minP) return '#f59e0b';
      if (nr.pressure > maxP) return '#9333ea';
      return '#16a34a';
    }
    if (nr) return NO_WATER;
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
    const baseW2s = Vp().worldToScreen;
    const ga = (st.georefAlign && st.georefAlign.active && root.WL.GeorefAlign) ? st.georefAlign : null;
    const w2s = ga
      ? (wx, wy) => {
          const t = root.WL.GeorefAlign.transformPoint(wx, wy, ga);
          return baseW2s(t.x, t.y);
        }
      : baseW2s;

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
    if (st.underlay) {
      const u = st.underlay;
      const showBg = u.visible !== false;
      const showVecTxt = u.kind === 'vector' && u.showTexts !== false && Array.isArray(u.texts) && u.texts.length > 0;
      if (u.kind === 'vector' && (showBg || showVecTxt)) {
        const uTl = Vp().screenToWorld(0, 0);
        const uBr = Vp().screenToWorld(w, h);
        const zoom = st.view.zoom || 1;
        c.save();
        if (showBg && Array.isArray(u.lines)) {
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
        }

        // Render Original PDF/DXF Texts independently of line-underlay visibility using O(1) textGrid!
        if (showVecTxt) {
          c.globalAlpha = Math.min(1, (u.opacity != null ? u.opacity : 0.65) + 0.30);
          const showAllDetail = zoom >= 0.55;
          const deepZoom = zoom >= 2.4;
          const fontSize = zoom >= 3 ? 11.5 : zoom >= 1.2 ? 10 : 9.2;
          c.font = `600 ${fontSize}px Consolas, "Segoe UI", monospace`;
          c.textAlign = 'left';
          c.textBaseline = 'middle';
          let drawn = 0;
          const maxTexts = deepZoom ? 4000 : (showAllDetail ? 1800 : 300);
          const cellW = deepZoom ? 14 : (zoom >= 1.2 ? 52 : 68);
          const cellH = deepZoom ? 10 : (zoom >= 1.2 ? 15 : 18);
          const occ = new Set();
          const drawOneTxt = (tx) => {
            if (drawn >= maxTexts || !tx) return;
            if (tx.x < uTl.x || tx.x > uBr.x || tx.y < uTl.y || tx.y > uBr.y) return;
            if (!showAllDetail && !tx.isLandmark) return;
            const sp = w2s(tx.x, tx.y);
            if (!deepZoom) {
              const cellK = `${Math.floor(sp.x / cellW)},${Math.floor(sp.y / cellH)}`;
              if (occ.has(cellK)) return;
              occ.add(cellK);
            }
            const label = tx.isGl ? (/^(?:G\.?L|E\.?L|I\.?L|R\.?L|E[-\s:=])/i.test(tx.text) ? tx.text : `PDF GL:${tx.text}`) : tx.text;
            if (tx.isGl) {
              const tw = c.measureText(label).width + 6;
              c.fillStyle = isDark ? 'rgba(120, 53, 15, 0.85)' : 'rgba(254, 243, 199, 0.92)';
              c.fillRect(sp.x - 2, sp.y - fontSize * 0.65, tw, fontSize * 1.3);
              c.fillStyle = isDark ? '#fde68a' : '#92400e';
            } else if (tx.isPipeLbl) {
              c.fillStyle = isDark ? '#67e8f9' : '#0369a1';
            } else {
              c.fillStyle = tx.isLandmark
                ? (isDark ? '#93c5fd' : '#1d4ed8')
                : (isDark ? '#e2e8f0' : '#334155');
            }
            c.fillText(label, sp.x + 1, sp.y);
            drawn++;
          };
          if (u.textGrid && u.gridCell > 0) {
            const gc = u.gridCell;
            const gx0 = Math.floor(uTl.x / gc), gx1 = Math.floor(uBr.x / gc);
            const gy0 = Math.floor(uTl.y / gc), gy1 = Math.floor(uBr.y / gc);
            if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) <= 1200) {
              for (let gx = gx0; gx <= gx1 && drawn < maxTexts; gx++) {
                for (let gy = gy0; gy <= gy1 && drawn < maxTexts; gy++) {
                  const bucket = u.textGrid.get(`${gx},${gy}`);
                  if (!bucket) continue;
                  for (let i = 0; i < bucket.length && drawn < maxTexts; i++) drawOneTxt(u.texts[bucket[i]]);
                }
              }
            } else {
              for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) drawOneTxt(u.texts[i]);
            }
          } else {
            for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) drawOneTxt(u.texts[i]);
          }
        }
        c.restore();
      } else if (showBg && u.img && u.img.complete && u.img.naturalWidth > 0) {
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
    let vis;
    if (ga) {
      vis = { nodes: net.nodes || [], links: net.links || [] };
    } else {
      const tl = Vp().screenToWorld(0, 0);
      const br = Vp().screenToWorld(w, h);
      const padW = 40 / Math.max(0.002, st.view.zoom || 1);
      vis = spatialIdx.queryViewport(tl.x - padW, tl.y - padW, br.x + padW, br.y + padW);
    }
    const nodeMap = spatialIdx.nodeMap;

    // 0.5 Live Elevation Contours & Hypsometric GL Tint (when ⛰️ Contours toggle is ON)
    drawContourLayer(c, w2s, net, st, isDark);

    // 1. Project Boundaries, Ward Polygons & Manual/Imported Zone Loops (2-pass: distinct colors + centered interior pill labels!)
    const POLY_PALETTE = [
      '#0284c7', '#16a34a', '#ea580c', '#9333ea', '#0d9488', '#dc2626',
      '#ca8a04', '#4f46e5', '#db2777', '#059669', '#2563eb', '#b45309'
    ];
    const hexAlpha = (hex, alpha) => {
      const h = String(hex || '#0284c7').replace('#', '');
      if (h.length !== 6) return `rgba(2,132,199,${alpha})`;
      return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${alpha})`;
    };
    const getVisualPt = (poly) => {
      if (poly.labelPt && Number.isFinite(poly.labelPt.x) && Number.isFinite(poly.labelPt.y)) return poly.labelPt;
      if (poly._labelPt && poly._labelPtN === (poly.points || []).length) return poly._labelPt;
      const pts = poly.points || [];
      const vc = (Sp() && Sp().polygonVisualCenter) ? Sp().polygonVisualCenter(pts) : {
        x: pts.reduce((a, p) => a + p.x, 0) / Math.max(1, pts.length),
        y: pts.reduce((a, p) => a + p.y, 0) / Math.max(1, pts.length),
        radius: 0
      };
      poly._labelPt = vc;
      poly._labelPtN = pts.length;
      return vc;
    };
    const pendingPolyLabels = [];
    const hasBasemap = Boolean(st.basemap && st.basemap !== 'none');
    const polyFillAlpha = hasBasemap ? 0.22 : 0.12;

    const drawPolyShape = (poly, stroke, fill, label, groupKey) => {
      const pts = poly.points || [];
      if (pts.length < 3) return;
      c.save();
      c.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const s = w2s(pts[i].x, pts[i].y);
        if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
      }
      c.closePath();
      c.fillStyle = fill; c.fill();
      c.strokeStyle = stroke; c.lineWidth = 2.4; c.lineJoin = 'round'; c.stroke();
      c.restore();
      if (label) {
        const vc = getVisualPt(poly);
        const sc = w2s(vc.x, vc.y);
        const pxDiam = (vc.radius || 0) * 2 * (st.view.zoom || 1);
        pendingPolyLabels.push({ x: sc.x, y: sc.y, stroke, label, pxDiam, groupKey: groupKey || '' });
      }
    };

    const zNameColor = new Map();
    const resolvePolyColor = (poly, fallback) => {
      if (poly.color && /^#[0-9a-f]{6}$/i.test(poly.color)) return poly.color;
      const k = String(poly.name || poly.id || '').trim().toLowerCase();
      if (!k) return fallback;
      if (!zNameColor.has(k)) zNameColor.set(k, POLY_PALETTE[zNameColor.size % POLY_PALETTE.length]);
      return zNameColor.get(k);
    };

    // Build O(1) KML/KMZ layer & item visibility sets (instant 60 FPS toggling!)
    const hiddenKmlLayers = new Set();
    const hiddenKmlItems = new Set();
    if (Array.isArray(net.kmlLayers) && net.kmlLayers.length) {
      for (let i = 0; i < net.kmlLayers.length; i++) {
        const ly = net.kmlLayers[i];
        if (!ly) continue;
        if (ly.visible === false) hiddenKmlLayers.add(ly.id);
        const its = ly.items || [];
        for (let k = 0; k < its.length; k++) {
          if (its[k] && its[k].visible === false) hiddenKmlItems.add(its[k].id);
        }
      }
    }
    const kmlShown = (obj) => {
      if (!obj) return false;
      if (obj.kmlLayerId && hiddenKmlLayers.has(obj.kmlLayerId)) return false;
      if (obj.kmlItemId && hiddenKmlItems.has(obj.kmlItemId)) return false;
      return true;
    };

    (net.boundaries || []).forEach((b) => {
      if (!kmlShown(b)) return;
      const col = b.color || '#475569';
      drawPolyShape(b, col, hexAlpha(col, polyFillAlpha * 0.5), b.name, '');
    });
    (net.wardsPoly || []).forEach((wp) => {
      if (!kmlShown(wp)) return;
      const col = resolvePolyColor(wp, '#16a34a');
      drawPolyShape(wp, col, hexAlpha(col, polyFillAlpha * 0.75), `${wp.name}${wp.pop ? ` (${wp.pop.toLocaleString()})` : ''}`, `w:${(wp.name || '').toLowerCase()}`);
    });
    (net.zonePolys || []).forEach((zp) => {
      if (!kmlShown(zp)) return;
      const col = resolvePolyColor(zp, '#0284c7');
      const nm = zp.name || 'Zone Loop';
      drawPolyShape(zp, col, hexAlpha(col, polyFillAlpha), nm, `z:${nm.trim().toLowerCase()}`);
    });

    // Pass 2: Draw centered high-contrast pill labels ON TOP of all zone/ward borders (guaranteed inside!)
    if (pendingPolyLabels.length) {
      // Find largest part per multi-part zone name so tiny enclaves don't duplicate labels when zoomed out
      const maxDiamByGroup = new Map();
      pendingPolyLabels.forEach((lb) => {
        if (!lb.groupKey) return;
        const prev = maxDiamByGroup.get(lb.groupKey) || 0;
        if (lb.pxDiam > prev) maxDiamByGroup.set(lb.groupKey, lb.pxDiam);
      });
      c.save();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const darkPill = isDark && !hasBasemap;
      pendingPolyLabels.forEach((lb) => {
        const grpMax = lb.groupKey ? (maxDiamByGroup.get(lb.groupKey) || 0) : 0;
        // Skip tiny satellite enclave duplicate label when zoomed out (< 44px interior diameter while main part exists)
        if (lb.groupKey && grpMax > lb.pxDiam * 1.4 && lb.pxDiam > 0 && lb.pxDiam < 44) return;
        const fontPx = (lb.pxDiam > 0 && lb.pxDiam < 70) ? 10 : 11.5;
        c.font = `bold ${fontPx}px Segoe UI`;
        const tw = c.measureText(lb.label).width + 14;
        const th = fontPx + 8;
        c.fillStyle = darkPill ? 'rgba(15,23,42,0.90)' : 'rgba(255,255,255,0.93)';
        c.strokeStyle = lb.stroke;
        c.lineWidth = 1.6;
        c.beginPath();
        if (c.roundRect) c.roundRect(lb.x - tw * 0.5, lb.y - th * 0.5, tw, th, 5);
        else c.rect(lb.x - tw * 0.5, lb.y - th * 0.5, tw, th);
        c.fill();
        c.stroke();
        c.fillStyle = darkPill ? '#f8fafc' : lb.stroke;
        c.fillText(lb.label, lb.x, lb.y + 0.5);
      });
      c.restore();
    }

    // 2. Operational Zoning (OZ) & DMA Boundary Polygons + Closed Valves
    if (Zo()) Zo().drawZoneBoundaries(c, w2s, st);

    // 3. Drawn Road Centrelines & KML Network Lines (O(1) viewport-culled & color-batched for 60 FPS on dense 30k+ KMLs!)
    const allRoads = net.roads || [];
    if (allRoads.length) {
      const rTl = Vp().screenToWorld(0, 0);
      const rBr = Vp().screenToWorld(w, h);
      const rPad = 30 / Math.max(0.002, st.view.zoom || 1);
      const vx0 = rTl.x - rPad, vx1 = rBr.x + rPad, vy0 = rTl.y - rPad, vy1 = rBr.y + rPad;
      const denseRoads = allRoads.length > 200;
      if (denseRoads) {
        const roadBatches = new Map();
        const defCol = isDark ? '#38bdf8' : '#0284c7';
        for (let i = 0; i < allRoads.length; i++) {
          const rd = allRoads[i];
          if (!kmlShown(rd)) continue;
          const pts = rd.points || [];
          if (pts.length < 2) continue;
          if (!ga) {
            if (!rd._bb || rd._bbN !== pts.length) {
              let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
              for (let k = 0; k < pts.length; k++) {
                if (pts[k].x < x0) x0 = pts[k].x; if (pts[k].x > x1) x1 = pts[k].x;
                if (pts[k].y < y0) y0 = pts[k].y; if (pts[k].y > y1) y1 = pts[k].y;
              }
              rd._bb = [x0, x1, y0, y1]; rd._bbN = pts.length;
            }
            if (rd._bb[1] < vx0 || rd._bb[0] > vx1 || rd._bb[3] < vy0 || rd._bb[2] > vy1) continue;
          }
          const col = rd.color || defCol;
          let arr = roadBatches.get(col);
          if (!arr) { arr = []; roadBatches.set(col, arr); }
          arr.push(pts);
        }
        c.save();
        const zNow = st.view.zoom || 1;
        c.lineWidth = zNow >= 0.6 ? 1.8 : (zNow >= 0.15 ? 1.35 : 1.05);
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.setLineDash([]);
        roadBatches.forEach((list, col) => {
          c.strokeStyle = col;
          c.beginPath();
          for (let i = 0; i < list.length; i++) {
            const pts = list[i];
            const s0 = w2s(pts[0].x, pts[0].y);
            c.moveTo(s0.x, s0.y);
            for (let k = 1; k < pts.length; k++) {
              const sk = w2s(pts[k].x, pts[k].y);
              c.lineTo(sk.x, sk.y);
            }
          }
          c.stroke();
        });
        c.restore();
      } else {
        allRoads.forEach((rd) => {
          if (!kmlShown(rd)) return;
          const pts = rd.points || [];
          if (pts.length < 2) return;
          if (!rd.color) { drawRoadEdges(c, pts.map((q) => w2s(q.x, q.y)), roadHalfPx(net, rd.widthM), isDark ? '#cbd5e1' : '#475569'); return; }
          c.beginPath();
          for (let i = 0; i < pts.length; i++) {
            const s = w2s(pts[i].x, pts[i].y);
            if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
          }
          c.strokeStyle = rd.color || '#94a3b8'; c.lineWidth = rd.color ? 2.6 : 4.5; c.lineCap = 'round';
          c.setLineDash(rd.color ? [] : [6, 4]); c.stroke(); c.setLineDash([]);
        });
      }
    }

    // 4. Barriers, Crossings & Near-Gap Red Warnings
    const allBarriers = net.barriers || [];
    const manyBarriers = allBarriers.length > 25;
    const bTl = manyBarriers ? Vp().screenToWorld(0, 0) : null;
    const bBr = manyBarriers ? Vp().screenToWorld(w, h) : null;
    const bPad = manyBarriers ? 40 / Math.max(0.002, st.view.zoom || 1) : 0;
    allBarriers.forEach((brObj, bIdx) => {
      if (!kmlShown(brObj)) return;
      const pts = brObj.points || [];
      if (pts.length < 2) return;
      const isSel = st.selected && st.selected.kind === 'barrier' && st.selected.id === brObj.id;
      if (manyBarriers && !ga && !isSel) {
        if (!brObj._bb || brObj._bbN !== pts.length) {
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
          for (let k = 0; k < pts.length; k++) {
            if (pts[k].x < x0) x0 = pts[k].x; if (pts[k].x > x1) x1 = pts[k].x;
            if (pts[k].y < y0) y0 = pts[k].y; if (pts[k].y > y1) y1 = pts[k].y;
          }
          brObj._bb = [x0, x1, y0, y1]; brObj._bbN = pts.length;
        }
        if (brObj._bb[1] < bTl.x - bPad || brObj._bb[0] > bBr.x + bPad || brObj._bb[3] < bTl.y - bPad || brObj._bb[2] > bBr.y + bPad) return;
      }
      const traceBar = () => {
        c.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const s = w2s(pts[i].x, pts[i].y);
          if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
        }
      };
      c.save();
      if (manyBarriers && !isSel) {
        traceBar();
        c.strokeStyle = brObj.color || '#dc2626';
        c.lineWidth = 2.0;
        c.setLineDash([6, 4]);
        c.stroke();
        c.setLineDash([]);
        c.restore();
        return;
      }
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
      // Subtle endpoint caps (always) + bright draggable vertex handles when selected!
      if (isSel) {
        for (let i = 0; i < pts.length; i++) {
          const hs = w2s(pts[i].x, pts[i].y);
          c.beginPath(); c.arc(hs.x, hs.y, 8.5, 0, Math.PI * 2);
          c.fillStyle = 'rgba(250, 204, 21, 0.45)'; c.fill();
          c.beginPath(); c.arc(hs.x, hs.y, 5.5, 0, Math.PI * 2);
          c.fillStyle = '#ffffff'; c.fill();
          c.strokeStyle = '#dc2626'; c.lineWidth = 2.4; c.stroke();
        }
      } else {
        for (let i = 0; i < pts.length; i++) {
          const hs = w2s(pts[i].x, pts[i].y);
          c.beginPath(); c.arc(hs.x, hs.y, 3.2, 0, Math.PI * 2);
          c.fillStyle = '#ffffff'; c.fill();
          c.strokeStyle = '#dc2626'; c.lineWidth = 1.5; c.stroke();
        }
      }
      // Midpoint barrier badge
      const midIdx = Math.floor(pts.length / 2);
      const pA = pts[Math.max(0, midIdx - 1)], pB = pts[midIdx];
      const ms = w2s((pA.x + pB.x) * 0.5, (pA.y + pB.y) * 0.5);
      const bLbl = isSel
        ? `🚧 ${brObj.name || 'Barrier'} ↔ ${st.lang === 'hi' ? 'खींचें' : 'Drag'}`
        : `🚧 ${brObj.name || 'Barrier'}`;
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
      if (isSel) {
        for (let i = 0; i < pts.length; i++) {
          const hs = w2s(pts[i].x, pts[i].y);
          c.beginPath(); c.arc(hs.x, hs.y, 8, 0, Math.PI * 2);
          c.fillStyle = 'rgba(250, 204, 21, 0.45)'; c.fill();
          c.beginPath(); c.arc(hs.x, hs.y, 5, 0, Math.PI * 2);
          c.fillStyle = '#ffffff'; c.fill();
          c.strokeStyle = '#7c3aed'; c.lineWidth = 2.4; c.stroke();
        }
      }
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

    if (st.display.showOldNetwork !== false && Array.isArray(net.oldPipes) && net.oldPipes.length) drawOldNetwork(c, st, net, w2s, vis, nodeMap, labelHaloCol);

    if (st.display.showNetwork !== false) {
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
        const col = pipeColorFor(l, lr, st.viewMode);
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
        if (col === NO_WATER && st.viewMode === 'design') c.setLineDash(NO_WATER_DASH);
        c.stroke();
        c.setLineDash([]);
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
        const col = pipeColorFor(l, lr, st.viewMode);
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
        else if (col === NO_WATER && st.viewMode === 'design') c.setLineDash(NO_WATER_DASH);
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
            if (!isLayoutView && lr && lr.active === false && l.status !== 'closed') {
              vStr = st.lang === 'hi' ? ' • पानी नहीं' : ' • no water';
            } else if (!isLayoutView && lr && lr.velocity != null) {
              const vAbs = Math.abs(lr.velocity);
              const vFmt = vAbs >= 0.005 ? vAbs.toFixed(2) : (vAbs >= 0.0005 ? vAbs.toFixed(3) : '0.00');
              vStr = ` • ${vFmt}m/s`;
            }
            const pumped = lr && lr.pumpHead !== undefined ? ` • ${lr.flowLps.toFixed(1)} L/s × ${lr.pumpHead.toFixed(1)} m${lr.speed !== undefined ? ` • ${(lr.speed * 100).toFixed(0)}%` : ''}` : '';
            const txt = l.type === 'pump' ? `${l.label}${lr && lr.active === false ? vStr : isLayoutView ? '' : pumped}` : `${l.label} Ø${l.diameter || 110}${vStr}`;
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
      if (!kmlShown(n)) continue;
      const isSel = (st.selected && st.selected.kind === 'node' && st.selected.id === n.id) || st.multiSelected.has(n.id);
      if (n.type === 'junction' && hideJunctionDots && !isSel) continue;
      const p = w2s(n.x, n.y);
      const nr = (!isLayoutView && res && res.nodeResults) ? res.nodeResults[n.id] : null;
      const col = nodeColorFor(n, nr, st.viewMode);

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
        c.fillStyle = '#059669'; c.fill();
        c.strokeStyle = isSel ? '#facc15' : '#ffffff'; c.lineWidth = 2; c.stroke();
      }

      if (st.display.showLabels && ((n.type !== 'junction') || isSel || showJunctionLabels)) {
        const deepZoom = zoom >= 4.0;
        const nck = `${Math.floor(p.x / 115)},${Math.floor(p.y / 22)}`;
        if (n.type === 'junction' && !isSel && !deepZoom && nodeLblCells.has(nck)) continue;
        if (n.type === 'junction' && !deepZoom) nodeLblCells.add(nck);
        c.font = n.type === 'junction' ? '600 10px Segoe UI' : 'bold 11px Segoe UI';
        const hasGl = Number.isFinite(Number(n.elevation));
        const glTxt = hasGl ? ` GL:${Number(n.elevation).toFixed(2)}m` : '';
        let suffix = '';
        if (n.type === 'junction') {
          if (!isLayoutView && nr && nr.pressure != null) {
            suffix = `${glTxt} • P:${nr.pressure.toFixed(1)}m`;
          } else if (!isLayoutView && nr && nr.connected === false) {
            suffix = `${glTxt}${st.lang === 'hi' ? ' • पानी नहीं' : ' • no water'}`;
          } else {
            suffix = glTxt;
          }
        } else {
          if (n.type === 'tank' && Number.isFinite(Number(n.stagingM))) {
            suffix = ` (Stg ${Number(Number(n.stagingM).toFixed(1))}m)`;
          } else if (nr && nr.pressure != null && !isLayoutView) {
            suffix = ` (${nr.pressure.toFixed(1)}m)`;
          } else if (hasGl) {
            suffix = ` (GL ${Number(n.elevation).toFixed(2)}m)`;
          }
        }
        let baseLbl = n.label;
        if (n.type !== 'junction') {
          const isProp = Boolean(n.isSuggested || /^prop/i.test(n.label || ''));
          const cleanNm = String(n.label || n.id).replace(/^Proposed\s+/i, '').replace(/^Prop-/i, '').replace(/^Existing\s+/i, '');
          baseLbl = isProp ? `Proposed ${cleanNm}` : root.WL.WaterDesign.isBuiltTank(n) ? `Existing ${cleanNm}` : cleanNm;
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
    } // end showNetwork !== false

    // 7. Spot Levels (GL)
    const spots = net.spots || [];
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      if (!kmlShown(sp)) continue;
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

    // 8. Rising Mains (TW -> ESR) & New Tubewells (Campus + Remote 200m+)
    const rMains = net.risingMains || [];
    if (rMains.length) {
      c.save();
      c.lineCap = 'round';
      c.lineJoin = 'round';
      for (let i = 0; i < rMains.length; i++) {
        const rm = rMains[i];
        const pts = rm.points || [];
        if (pts.length < 2) continue;
        c.beginPath();
        for (let k = 0; k < pts.length; k++) {
          const s = w2s(pts[k].x, pts[k].y);
          if (k === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
        }
        c.strokeStyle = isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.9)';
        c.lineWidth = 4.6;
        c.setLineDash([]);
        c.stroke();
        c.strokeStyle = '#a855f7';
        c.lineWidth = 2.6;
        c.setLineDash([8, 4]);
        c.stroke();
        c.setLineDash([]);

        if (st.display.showLabels && (st.view.zoom || 1) >= 0.35 && rm.lengthM >= 30) {
          const midPt = pts[Math.floor(pts.length / 2)];
          const sm = w2s(midPt.x, midPt.y);
          const rLbl = `RM Ø${rm.diameterMm} ${rm.material} (${rm.lengthM}m)`;
          c.font = 'bold 9.5px Consolas, monospace';
          c.strokeStyle = isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)';
          c.lineWidth = 3;
          c.strokeText(rLbl, sm.x + 5, sm.y - 5);
          c.fillStyle = isDark ? '#d8b4fe' : '#7e22ce';
          c.fillText(rLbl, sm.x + 5, sm.y - 5);
        }
      }
      c.restore();
    }

    const tws = net.tubewells || [];
    if (tws.length) {
      c.save();
      for (let i = 0; i < tws.length; i++) {
        const tw = tws[i];
        const p = w2s(tw.x, tw.y);
        const isSel = st.selected && st.selected.kind === 'tubewell' && st.selected.id === tw.id;
        const fillCol = tw.isCampusTw ? '#0284c7' : (tw.role === 'standby' ? '#6366f1' : '#9333ea');
        if (isSel) {
          c.beginPath(); c.arc(p.x, p.y, 11.5, 0, Math.PI * 2);
          c.strokeStyle = '#facc15'; c.lineWidth = 2.8; c.stroke();
        }
        c.beginPath(); c.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
        c.fillStyle = fillCol; c.fill();
        c.strokeStyle = '#ffffff'; c.lineWidth = 1.8; c.stroke();
        c.fillStyle = '#ffffff';
        c.font = 'bold 8.5px Segoe UI, sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('TW', p.x, p.y + 0.5);
        if (st.display.showLabels) {
          const tLbl = tw.isCampusTw ? tw.label : `${tw.label} (${tw.distFromEsrM || 200}m)`;
          c.textAlign = 'left'; c.textBaseline = 'middle';
          c.font = 'bold 10px Segoe UI, sans-serif';
          c.strokeStyle = isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)';
          c.lineWidth = 3;
          c.strokeText(tLbl, p.x + 10, p.y);
          c.fillStyle = isDark ? '#e9d5ff' : '#581c87';
          c.fillText(tLbl, p.x + 10, p.y);
        }
      }
      c.restore();
    }
  }

  /**
   * Layer 1: Live 60 FPS Overlay (Photoshop Marching Ants + Pipe Chaining Snap/Rubber-Band + Reticle)
   */
  function drawOverlay(ctx, spatialIdx, overlayState) {
    const st = S();
    const net = st.network;
    const w2s = Vp().worldToScreen;
    const { mouseWorld, mouseInCanvas, snapNode, antsOffset, animTs, pinHovered } = overlayState;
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
        if (st.tool === 'road') drawRoadEdges(ctx, curScr ? screenPts.concat([curScr]) : screenPts, roadHalfPx(st.network, st.display.roadWidthM), toolColor);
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

    // 4. Interactive Georef Align Gizmo + Ground Control Pins (Helmert / Affine / TPS)
    if (st.georefAlign && st.georefAlign.active && root.WL.GeorefAlign) {
      const al = st.georefAlign;
      const z = Math.max(Vp().MIN_ZOOM, st.view.zoom || 1);
      const hasPins = Array.isArray(al.pins) && al.pins.length > 0;

      // Show Move/Rotate/Stretch Gizmo when not in Pin-Match override (0 pins)
      if (!hasPins) {
        const gz = root.WL.GeorefAlign.getGizmoGeometry(al, 32 / z);
        const cTL = w2s(gz.corners.tl.x, gz.corners.tl.y);
        const cTR = w2s(gz.corners.tr.x, gz.corners.tr.y);
        const cBR = w2s(gz.corners.br.x, gz.corners.br.y);
        const cBL = w2s(gz.corners.bl.x, gz.corners.bl.y);
        const eT = w2s(gz.edges.t.x, gz.edges.t.y);
        const eR = w2s(gz.edges.r.x, gz.edges.r.y);
        const eB = w2s(gz.edges.b.x, gz.edges.b.y);
        const eL = w2s(gz.edges.l.x, gz.edges.l.y);
        const rK = w2s(gz.rotKnob.x, gz.rotKnob.y);
        const ctr = w2s(gz.center.x, gz.center.y);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cTL.x, cTL.y); ctx.lineTo(cTR.x, cTR.y); ctx.lineTo(cBR.x, cBR.y); ctx.lineTo(cBL.x, cBL.y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(2, 132, 199, 0.05)';
        ctx.fill();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Stem + Rotation Knob (top-center)
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(eT.x, eT.y); ctx.lineTo(rK.x, rK.y); ctx.stroke();
        ctx.beginPath(); ctx.arc(rK.x, rK.y, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b'; ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.font = 'bold 11px Segoe UI'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⟳', rK.x, rK.y + 0.5);

        // Center crosshair (Move reference)
        ctx.strokeStyle = '#0284c7'; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ctr.x - 8, ctr.y); ctx.lineTo(ctr.x + 8, ctr.y);
        ctx.moveTo(ctr.x, ctr.y - 8); ctx.lineTo(ctr.x, ctr.y + 8);
        ctx.stroke();

        // Hide Stretch / Scale handles when Rigid 1:1 Scale Lock is ON
        if (!al.lockScale) {
          [eT, eR, eB, eL].forEach((p) => {
            ctx.fillStyle = '#10b981'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.8;
            ctx.beginPath(); ctx.rect(p.x - 5.5, p.y - 5.5, 11, 11); ctx.fill(); ctx.stroke();
          });
          [cTL, cTR, cBR, cBL].forEach((p) => {
            ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#0284c7'; ctx.lineWidth = 2.4;
            ctx.beginPath(); ctx.rect(p.x - 6, p.y - 6, 12, 12); ctx.fill(); ctx.stroke();
          });
        }
        ctx.restore();
      }

      // Draw placed Ground Control Pins (numbered green targets on locked street intersections)
      if (hasPins || al.pendingPinSrc) {
        ctx.save();
        (al.pins || []).forEach((pin, idx) => {
          const sp = w2s(pin.dstX, pin.dstY);
          const curSrc = root.WL.GeorefAlign.transformPoint(pin.srcX, pin.srcY, al);
          const spSrc = w2s(curSrc.x, curSrc.y);
          if (Math.hypot(sp.x - spSrc.x, sp.y - spSrc.y) > 2) {
            ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(spSrc.x, spSrc.y); ctx.lineTo(sp.x, sp.y); ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.beginPath(); ctx.arc(sp.x, sp.y, 10, 0, Math.PI * 2);
          ctx.fillStyle = '#16a34a'; ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = '#ffffff'; ctx.font = 'bold 10px Segoe UI'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), sp.x, sp.y + 0.5);
        });

        // Draw pending Pin Step-A -> live dashed rubber-band arrow to cursor (Step-B)
        if (al.pendingPinSrc) {
          const pCur = root.WL.GeorefAlign.transformPoint(al.pendingPinSrc.srcX, al.pendingPinSrc.srcY, al);
          const sA = w2s(pCur.x, pCur.y);
          ctx.beginPath(); ctx.arc(sA.x, sA.y, 9, 0, Math.PI * 2);
          ctx.fillStyle = '#0284c7'; ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = '#ffffff'; ctx.font = 'bold 9.5px Segoe UI'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(`${(al.pins ? al.pins.length : 0) + 1}A`, sA.x, sA.y + 0.5);
          if (mouseInCanvas) {
            const sB = w2s(mouseWorld.x, mouseWorld.y);
            ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.2; ctx.setLineDash([6, 4]);
            ctx.beginPath(); ctx.moveTo(sA.x, sA.y); ctx.lineTo(sB.x, sB.y); ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath(); ctx.arc(sB.x, sB.y, 7, 0, Math.PI * 2);
            ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 2.2; ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // 5. Active Animated Issue / Search Pinpoint Highlight (Pulsing Radar Rings + Bobbing Map Pin)
    if (st.activePin && Number.isFinite(st.activePin.x) && Number.isFinite(st.activePin.y)) {
      const pin = st.activePin;
      const tSec = (animTs || Date.now()) * 0.001;
      const sev = pin.severity || 'warn';
      const pal = sev === 'error'
        ? { main: '#ef4444', dark: '#991b1b', rgb: '239, 68, 68', glyph: '!' }
        : sev === 'info'
          ? { main: '#0ea5e9', dark: '#0369a1', rgb: '14, 165, 233', glyph: '●' }
          : { main: '#f59e0b', dark: '#b45309', rgb: '245, 158, 11', glyph: '!' };

      ctx.save();

      // 5A. Highlight full pipe polyline if pinned feature/issue is a pipe/conduit
      if (pin.linkId && net && Array.isArray(net.links)) {
        const lk = net.links.find((l) => l.id === pin.linkId);
        if (lk) {
          let pts = null;
          if (Array.isArray(lk.vertices) && lk.vertices.length >= 2) {
            pts = lk.vertices;
          } else {
            const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
            if (a && b) pts = [a, b];
          }
          if (pts && pts.length >= 2) {
            const pulseW = 10 + Math.sin(tSec * 5.0) * 3.2;
            ctx.beginPath();
            for (let i = 0; i < pts.length; i++) {
              const s = w2s(pts[i].x, pts[i].y);
              if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
            }
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = `rgba(${pal.rgb}, ${pinHovered ? 0.55 : 0.36})`;
            ctx.lineWidth = pulseW;
            ctx.stroke();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 4.2;
            ctx.stroke();
            ctx.strokeStyle = pal.main;
            ctx.lineWidth = 2.6;
            ctx.stroke();
          }
        }
      }

      // 5B. Highlight BOTH endpoints & animated bridge for 2-node gaps (near_gap)
      if (Number.isFinite(pin.x1) && Number.isFinite(pin.y1) && Number.isFinite(pin.x2) && Number.isFinite(pin.y2)) {
        const s1 = w2s(pin.x1, pin.y1);
        const s2 = w2s(pin.x2, pin.y2);
        const dx = s2.x - s1.x, dy = s2.y - s1.y;
        const distPx = Math.hypot(dx, dy);

        // Animated glowing bridge line across the gap
        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.strokeStyle = `rgba(${pal.rgb}, 0.35)`;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3.2;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.strokeStyle = pal.main;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -(tSec * 24);
        ctx.stroke();
        ctx.setLineDash([]);

        // Pulsing endpoint rings + non-overlapping node chips
        const epR = 8.5 + Math.sin(tSec * 5.2) * 2.0;
        const ux = distPx > 1 ? dx / distPx : 1;
        const uy = distPx > 1 ? dy / distPx : 0;
        const drawEndBadge = (sp, lbl, dir) => {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, epR, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${pal.rgb}, 0.22)`;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3.2;
          ctx.stroke();
          ctx.strokeStyle = pal.main;
          ctx.lineWidth = 2.0;
          ctx.stroke();
          if (lbl) {
            ctx.font = 'bold 10.5px Consolas, "Segoe UI", monospace';
            const tw = ctx.measureText(lbl).width + 10;
            const bx = sp.x + dir * ux * (tw * 0.5 + 14) - tw * 0.5;
            const by = sp.y + dir * uy * 18 + (Math.abs(uy) < 0.35 ? 16 : 0) - 8;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
            ctx.strokeStyle = pal.main;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(bx, by, tw, 17, 5);
            else ctx.rect(bx, by, tw, 17);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(lbl, bx + tw * 0.5, by + 9);
          }
        };
        drawEndBadge(s1, pin.label, -1);
        drawEndBadge(s2, pin.label2, 1);
      }

      // 5C. Primary Pinpoint Center: Dual Expanding Radar Ripples + Crosshair + Bobbing Teardrop Pin
      const sp = w2s(pin.x, pin.y);
      for (let wIdx = 0; wIdx < 2; wIdx++) {
        const wave = ((tSec * 0.72) + wIdx * 0.5) % 1;
        const rad = 9 + wave * 38;
        const alpha = (1 - wave) * (1 - wave) * (pinHovered ? 0.9 : 0.75);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, rad, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${pal.rgb}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(1.1, 3.0 - wave * 1.8);
        ctx.stroke();
      }

      // Crisp ground target ring & crosshair right on the exact coordinate
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 12, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${pal.rgb}, ${pinHovered ? 0.24 : 0.14})`;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.strokeStyle = pal.main;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.strokeStyle = pal.main;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(sp.x - 16, sp.y); ctx.lineTo(sp.x - 6, sp.y);
      ctx.moveTo(sp.x + 6, sp.y);  ctx.lineTo(sp.x + 16, sp.y);
      ctx.moveTo(sp.x, sp.y - 16); ctx.lineTo(sp.x, sp.y - 6);
      ctx.moveTo(sp.x, sp.y + 6);  ctx.lineTo(sp.x, sp.y + 16);
      ctx.stroke();

      // Exact center target dot
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = pal.main;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Ground shadow under bobbing teardrop pin
      const bob = Math.abs(Math.sin(tSec * 3.4)) * 6.5;
      const shScale = 1 - bob * 0.04;
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y + 1, 7.5 * shScale, 2.8 * shScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
      ctx.fill();

      // Teardrop Map Pin hovering cleanly with tip above exact point
      const tipY = sp.y - 6 - bob;
      const headR = pinHovered ? 13 : 11.5;
      const headY = tipY - headR * 1.95;
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.38)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.moveTo(sp.x, tipY);
      ctx.bezierCurveTo(sp.x - headR * 1.15, tipY - headR * 0.95, sp.x - headR * 1.12, headY - headR * 0.2, sp.x, headY - headR);
      ctx.bezierCurveTo(sp.x + headR * 1.12, headY - headR * 0.2, sp.x + headR * 1.15, tipY - headR * 0.95, sp.x, tipY);
      ctx.closePath();
      ctx.fillStyle = pal.main;
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Inner crisp badge inside pin head
      ctx.fillStyle = '#ffffff';
      if (pal.glyph === '●') {
        ctx.beginPath();
        ctx.arc(sp.x, headY, 4.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.font = '900 13px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pal.glyph, sp.x, headY + 0.5);
      }

      // Compact hover cue pill above the pin head (disappears cleanly once user hovers to read full card)
      if (!pinHovered) {
        const isHi = st.lang !== 'en';
        const shortTag = pin.shortLabel || pin.title || '';
        const cue = shortTag
          ? `${shortTag} • ${isHi ? 'होवर करें' : 'Hover'}`
          : (isHi ? 'दिक्कत व उपाय हेतु होवर करें' : 'Hover for details & fix');
        ctx.font = 'bold 10.5px Segoe UI, sans-serif';
        const cw = Math.min(260, ctx.measureText(cue).width + 16);
        const cx = sp.x - cw * 0.5;
        const cy = headY - headR - 25;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.strokeStyle = pal.main;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(cx, cy, cw, 20, 10);
        else ctx.rect(cx, cy, cw, 20);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cue, sp.x, cy + 10.5, cw - 12);
      }

      ctx.restore();
    }

    // 5.5 Interactive Zone-to-Zone Merge Threaded Animated Connector (Braided Double-Strand Thread + Flowing Beads + Live Pill!)
    if (st.zoneMergeFrom && st.viewMode === 'zones' && Zo()) {
      const model = Zo().getActiveZoningModel(st);
      const fromZone = model && Array.isArray(model.zones)
        ? model.zones.find((z) => z.zoneId === st.zoneMergeFrom)
        : null;
      if (fromZone) {
        const tSec = (animTs || Date.now()) * 0.001;
        const isHi = st.lang !== 'en';
        const hovZ = (st.hoveredZone && st.hoveredZone.zone && st.hoveredZone.zoneId && st.hoveredZone.zoneId !== fromZone.zoneId)
          ? st.hoveredZone.zone
          : null;
        const fromColor = /^#[0-9a-f]{3,8}$/i.test(String(fromZone.color || '')) ? fromZone.color : '#f59e0b';
        const toColor = (hovZ && /^#[0-9a-f]{3,8}$/i.test(String(hovZ.color || ''))) ? hovZ.color : '#22d3ee';

        // Helper: draw animated marching-stitch outline along a zone's outer rings
        const drawAnimatedZoneStitch = (zoneObj, strokeCol, dashPhase) => {
          const rings = (Array.isArray(zoneObj.rings) && zoneObj.rings.length)
            ? zoneObj.rings
            : (Array.isArray(zoneObj.hull) && zoneObj.hull.length >= 3 ? [zoneObj.hull] : []);
          if (!rings.length) return;
          ctx.save();
          ctx.beginPath();
          for (let r = 0; r < rings.length; r++) {
            const ring = rings[r];
            if (!Array.isArray(ring) || ring.length < 3) continue;
            for (let k = 0; k < ring.length; k++) {
              const sp = w2s(ring[k].x, ring[k].y);
              if (k === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
            }
            ctx.closePath();
          }
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
          ctx.lineWidth = 4.5;
          ctx.stroke();
          ctx.strokeStyle = strokeCol;
          ctx.lineWidth = 2.8;
          ctx.setLineDash([8, 6]);
          ctx.lineDashOffset = -dashPhase;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        };

        drawAnimatedZoneStitch(fromZone, '#facc15', tSec * 34);
        if (hovZ) drawAnimatedZoneStitch(hovZ, '#22d3ee', -tSec * 38);

        const fromAnchor = Zo().getZoneAnchorPoint ? Zo().getZoneAnchorPoint(fromZone) : fromZone.labelPt;
        const toAnchor = hovZ ? (Zo().getZoneAnchorPoint ? Zo().getZoneAnchorPoint(hovZ) : hovZ.labelPt) : (mouseInCanvas ? mouseWorld : null);
        if (fromAnchor && toAnchor) {
          const pA = w2s(fromAnchor.x, fromAnchor.y);
          const pB = w2s(toAnchor.x, toAnchor.y);
          const dx = pB.x - pA.x;
          const dy = pB.y - pA.y;
          const dist = Math.hypot(dx, dy);

          ctx.save();
          if (dist >= 6) {
            // Smooth quadratic Bezier arc so the animated line feels like a live pulled thread between zones
            let nx = -dy / dist;
            let ny = dx / dist;
            if (ny > 0) { nx = -nx; ny = -ny; }
            const bow = Math.min(48, Math.max(12, dist * 0.16));
            const cpX = (pA.x + pB.x) * 0.5 + nx * bow;
            const cpY = (pA.y + pB.y) * 0.5 + ny * bow;

            const evalQ = (u) => {
              const m = 1 - u;
              return {
                x: m * m * pA.x + 2 * m * u * cpX + u * u * pB.x,
                y: m * m * pA.y + 2 * m * u * cpY + u * u * pB.y
              };
            };
            const evalTan = (u) => {
              const tx = 2 * (1 - u) * (cpX - pA.x) + 2 * u * (pB.x - cpX);
              const ty = 2 * (1 - u) * (cpY - pA.y) + 2 * u * (pB.y - cpY);
              const tl = Math.hypot(tx, ty) || 1;
              return { x: tx / tl, y: ty / tl };
            };

            const grad = ctx.createLinearGradient(pA.x, pA.y, pB.x, pB.y);
            grad.addColorStop(0, fromColor);
            grad.addColorStop(0.5, '#facc15');
            grad.addColorStop(1, toColor);

            // Layer 1: Soft outer luminous glow along the curved thread
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.quadraticCurveTo(cpX, cpY, pB.x, pB.y);
            ctx.lineCap = 'round';
            ctx.strokeStyle = hovZ ? 'rgba(34, 211, 238, 0.28)' : 'rgba(250, 204, 21, 0.24)';
            ctx.lineWidth = 10 + Math.sin(tSec * 5.0) * 1.6;
            ctx.stroke();

            // Layer 2: High-contrast dashed core (readable on BOTH bright Road maps & dark Satellite!)
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.quadraticCurveTo(cpX, cpY, pB.x, pB.y);
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
            ctx.lineWidth = 4.4;
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.quadraticCurveTo(cpX, cpY, pB.x, pB.y);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.2;
            ctx.setLineDash([8, 6]);
            ctx.lineDashOffset = -(tSec * 46);
            ctx.stroke();
            ctx.setLineDash([]);

            // Layer 3: Braided double-strand sinusoidal animated thread woven along the curve!
            const steps = Math.max(24, Math.min(72, Math.round(dist / 6)));
            const strand1 = [];
            const strand2 = [];
            const waveAmp = Math.min(5.2, Math.max(2.6, dist * 0.025));
            const phase = tSec * 7.5;
            let arcAcc = 0;
            let prevQ = evalQ(0);
            for (let i = 0; i <= steps; i++) {
              const u = i / steps;
              const q = evalQ(u);
              if (i > 0) arcAcc += Math.hypot(q.x - prevQ.x, q.y - prevQ.y);
              prevQ = q;
              const tan = evalTan(u);
              const px = -tan.y, py = tan.x;
              const env = Math.sin(Math.PI * u); // tapers cleanly to 0 right into both zone knots
              const off = waveAmp * env * Math.sin(arcAcc * 0.22 - phase);
              strand1.push({ x: q.x + px * off, y: q.y + py * off });
              strand2.push({ x: q.x - px * off, y: q.y - py * off });
            }

            const drawStrand = (pts, color, dashOffset) => {
              ctx.beginPath();
              for (let i = 0; i < pts.length; i++) {
                if (i === 0) ctx.moveTo(pts[i].x, pts[i].y); else ctx.lineTo(pts[i].x, pts[i].y);
              }
              ctx.strokeStyle = color;
              ctx.lineWidth = 2.2;
              ctx.setLineDash([6, 4]);
              ctx.lineDashOffset = dashOffset;
              ctx.stroke();
              ctx.setLineDash([]);
            };
            drawStrand(strand1, grad, -(tSec * 42));
            drawStrand(strand2, hovZ ? '#67e8f9' : '#fde047', -(tSec * 42) + 5);

            // Layer 4: Luminous flowing beads racing from Source Zone -> Target Zone!
            const beadCount = Math.max(2, Math.min(5, Math.floor(dist / 70) + 1));
            for (let b = 0; b < beadCount; b++) {
              const u = ((tSec * 0.65) + b / beadCount) % 1;
              const bp = evalQ(u);
              ctx.beginPath();
              ctx.arc(bp.x, bp.y, 4.6, 0, Math.PI * 2);
              ctx.fillStyle = hovZ ? 'rgba(34, 211, 238, 0.45)' : 'rgba(250, 204, 21, 0.45)';
              ctx.fill();
              ctx.beginPath();
              ctx.arc(bp.x, bp.y, 2.6, 0, Math.PI * 2);
              ctx.fillStyle = '#ffffff';
              ctx.fill();
            }

            // Directional arrowhead pointing into Target Zone / cursor
            const tipU = hovZ ? Math.max(0.7, 1 - 13 / dist) : 0.99;
            const tipPt = evalQ(tipU);
            const tipTan = evalTan(tipU);
            const ang = Math.atan2(tipTan.y, tipTan.x);
            const headLen = 11;
            ctx.beginPath();
            ctx.moveTo(tipPt.x, tipPt.y);
            ctx.lineTo(tipPt.x - headLen * Math.cos(ang - 0.48), tipPt.y - headLen * Math.sin(ang - 0.48));
            ctx.lineTo(tipPt.x - headLen * Math.cos(ang + 0.48), tipPt.y - headLen * Math.sin(ang + 0.48));
            ctx.closePath();
            ctx.fillStyle = hovZ ? '#22d3ee' : '#facc15';
            ctx.fill();
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1.4;
            ctx.stroke();

            // Midpoint floating status / merge preview pill
            const midPt = evalQ(0.5);
            let pillTxt = '';
            let overCap = false;
            if (hovZ) {
              const combPop = (Number(fromZone.pop) || 0) + (Number(hovZ.pop) || 0);
              const cr = st.waterCriteria || {};
              const baseCap = Number.isFinite(Number(cr.maxOzPop)) && Number(cr.maxOzPop) > 0 ? Number(cr.maxOzPop) : 50000;
              const tolPct = Number.isFinite(Number(cr.ozPopTolPct)) ? Math.max(0, Number(cr.ozPopTolPct)) : 0;
              const effCap = Math.round(baseCap * (1 + tolPct / 100));
              overCap = combPop > effCap;
              pillTxt = isHi
                ? `🔗 ${fromZone.zoneId} → ${hovZ.zoneId} मर्ज (${combPop.toLocaleString()} आबादी)${overCap ? ' ⚠' : ''}`
                : `🔗 Merge ${fromZone.zoneId} → ${hovZ.zoneId} (${combPop.toLocaleString()} pop)${overCap ? ' ⚠' : ''}`;
            } else {
              pillTxt = isHi
                ? `🔗 ${fromZone.zoneId} — दूसरे ज़ोन पर क्लिक करें (Esc रद्द)`
                : `🔗 ${fromZone.zoneId} — Click another zone to merge (Esc cancel)`;
            }
            ctx.font = 'bold 11px Segoe UI, sans-serif';
            const pw = ctx.measureText(pillTxt).width + 18;
            const ph = 22;
            const px = midPt.x - pw * 0.5;
            const py = midPt.y - ph - 10;
            ctx.fillStyle = hovZ
              ? (overCap ? 'rgba(120, 53, 15, 0.94)' : 'rgba(8, 51, 68, 0.94)')
              : 'rgba(15, 23, 42, 0.92)';
            ctx.strokeStyle = hovZ ? (overCap ? '#f59e0b' : '#22d3ee') : '#facc15';
            ctx.lineWidth = 1.7;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(px, py, pw, ph, 11);
            else ctx.rect(px, py, pw, ph);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(pillTxt, midPt.x, py + ph * 0.5 + 0.5);
          }

          // Source Zone Pulsing Anchor Knot
          const srcPulse = 10 + Math.sin(tSec * 5.2) * 2.5;
          ctx.beginPath();
          ctx.arc(pA.x, pA.y, srcPulse, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(pA.x, pA.y, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = fromColor;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.stroke();

          // Target Zone Magnetic Lock Ring (when hovering a valid second zone)
          if (hovZ) {
            const dstPulse = 12 + Math.sin(tSec * 6.5) * 2.8;
            ctx.beginPath();
            ctx.arc(pB.x, pB.y, dstPulse, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(34, 211, 238, 0.22)';
            ctx.fill();
            ctx.strokeStyle = '#22d3ee';
            ctx.lineWidth = 2.6;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(pB.x, pB.y, 5.2, 0, Math.PI * 2);
            ctx.fillStyle = toColor;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 6. Active-Tool Crisp Cursor Reticle
    if (st.tool !== 'select' && st.tool !== 'mergeZone' && mouseInCanvas) {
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

  function drawRefPip(pCtx, pw, ph, spatialIdx, overlayState, mainW, mainH) {
    const pip = (root.WL && root.WL.RefPip) || (typeof require === 'function' ? require('./ref_pip.js') : null);
    return pip ? pip.drawRefPip(pCtx, pw, ph, spatialIdx, overlayState, mainW, mainH) : null;
  }

  return {
    drawScene,
    drawOverlay,
    drawRefPip,
    drawMarchingAnts,
    pipeColorFor,
    nodeColorFor,
    NO_WATER
  };
});
