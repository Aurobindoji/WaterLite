/**
 * WaterLite v3.0 — 60 FPS Spatial-Indexed Canvas Renderer & Interactive CAD Controller
 * Supports: Pan/Zoom/Fit, Basemaps + Custom XYZ URL, Layout/Zones/Design Views,
 * Roads, Wards, Spots, OHT/STP, Barriers, Crossings, Zone Loops, Merge, Split, Lasso Delete & Flow Arrows.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Canvas = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const spatialIdx = new root.WL.Spatial.SpatialViewportIndex(250);
  const tileCache = new Map();
  let canvas, ctx, stageEl, legendEl, coordsEl, hintEl;
  let sceneCanvas = null, sceneCtx = null;
  let isPanning = false, dragNode = null, panStart = { x: 0, y: 0 }, mergeFirstId = null;
  let mouseWorld = { x: 0, y: 0 }, mouseInCanvas = false;
  let spatialDirty = true;
  let indexedNetRef = null, indexedNodeCount = -1, indexedLinkCount = -1;
  let sceneDirty = true;
  let rafId = 0, pendingSceneRedraw = false;
  let lastLegendHtml = '', lastCursor = '';

  function S() { return root.WL.State.store; }
  function Sp() { return root.WL.Spatial; }

  function markSpatialDirty() {
    spatialDirty = true;
    sceneDirty = true;
  }

  function ensureSpatialIndex(net) {
    if (!net) return;
    const nLen = (net.nodes && net.nodes.length) || 0;
    const lLen = (net.links && net.links.length) || 0;
    if (spatialDirty || indexedNetRef !== net || indexedNodeCount !== nLen || indexedLinkCount !== lLen) {
      spatialIdx.rebuild(net.nodes, net.links);
      spatialDirty = false;
      indexedNetRef = net;
      indexedNodeCount = nLen;
      indexedLinkCount = lLen;
    }
  }

  function findSnapNode(wx, wy, screenRadiusPx = 20) {
    const net = S().network;
    if (!net) return null;
    ensureSpatialIndex(net);
    const tolWorld = screenRadiusPx / Math.max(0.05, S().view.zoom);
    return spatialIdx.hitTestNode(wx, wy, tolWorld);
  }

  function hitTestSpot(net, wx, wy, tolWorld) {
    const spots = (net && net.spots) || [];
    let best = null, bestD = tolWorld;
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      const d = Math.hypot(sp.x - wx, sp.y - wy);
      if (d <= bestD) { bestD = d; best = sp; }
    }
    return best;
  }

  function estimateLocalGL(net, wx, wy, fallback = 100) {
    if (!net) return fallback;
    ensureSpatialIndex(net);
    const samples = [];
    const spots = net.spots || [];
    for (let i = 0; i < spots.length; i++) {
      const gl = Number(spots[i].gl);
      if (Number.isFinite(gl)) samples.push({ x: spots[i].x, y: spots[i].y, gl });
    }

    // Query nearby existing nodes via spatial index (fast O(1) lookup even on 50k nodes!)
    const baseR = Math.max(250, 200 / Math.max(0.05, S().view.zoom));
    let candNodes = spatialIdx.queryViewport(wx - baseR, wy - baseR, wx + baseR, wy + baseR).nodes;
    if (candNodes.length < 6 && (net.nodes || []).length > 0) {
      const widerR = Math.max(1500, baseR * 4);
      candNodes = spatialIdx.queryViewport(wx - widerR, wy - widerR, wx + widerR, wy + widerR).nodes;
    }

    if (candNodes.length > 0) {
      for (let i = 0; i < candNodes.length; i++) {
        const n = candNodes[i];
        const gl = Number(n.elevation);
        if (Number.isFinite(gl)) samples.push({ x: n.x, y: n.y, gl });
      }
    } else if ((net.nodes || []).length > 0) {
      // Fallback: find nearest 6 valid nodes linearly without sorting entire array
      const best = [];
      const allN = net.nodes;
      for (let i = 0; i < allN.length; i++) {
        const n = allN[i];
        const gl = Number(n.elevation);
        if (!Number.isFinite(gl)) continue;
        const d2 = (n.x - wx) * (n.x - wx) + (n.y - wy) * (n.y - wy);
        if (best.length < 6) {
          best.push({ x: n.x, y: n.y, gl, d2 });
        } else {
          let maxIdx = 0;
          for (let k = 1; k < best.length; k++) if (best[k].d2 > best[maxIdx].d2) maxIdx = k;
          if (d2 < best[maxIdx].d2) best[maxIdx] = { x: n.x, y: n.y, gl, d2 };
        }
      }
      for (let i = 0; i < best.length; i++) samples.push(best[i]);
    }

    if (!samples.length) return fallback;
    return Sp().interpolateGL(wx, wy, samples, fallback);
  }

  function scheduleRender(fullScene = true) {
    if (fullScene) pendingSceneRedraw = true;
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const doFull = pendingSceneRedraw || sceneDirty;
      pendingSceneRedraw = false;
      renderInternal(doFull);
    });
  }

  function worldToScreen(wx, wy) {
    const v = S().view;
    return { x: wx * v.zoom + v.x, y: wy * v.zoom + v.y };
  }

  function screenToWorld(sx, sy) {
    const v = S().view;
    return { x: (sx - v.x) / v.zoom, y: (sy - v.y) / v.zoom };
  }

  function resize() {
    if (!canvas || !stageEl) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = stageEl.clientWidth || 800;
    const h = stageEl.clientHeight || 500;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!sceneCanvas && typeof document !== 'undefined') {
      sceneCanvas = document.createElement('canvas');
      sceneCtx = sceneCanvas.getContext('2d');
    }
    if (sceneCanvas && sceneCtx) {
      sceneCanvas.width = canvas.width;
      sceneCanvas.height = canvas.height;
      sceneCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    sceneDirty = true;
    render();
  }

  function fitView() {
    if (!canvas || !stageEl) return;
    const net = S().network;
    const pts = [];
    if (net) {
      (net.nodes || []).forEach((n) => pts.push({ x: n.x, y: n.y }));
      (net.roads || []).forEach((r) => (r.points || []).forEach((p) => pts.push(p)));
      (net.wardsPoly || []).forEach((w) => (w.points || []).forEach((p) => pts.push(p)));
    }
    const w = stageEl.clientWidth || 800, h = stageEl.clientHeight || 500;
    if (!pts.length) {
      S().view = { x: w * 0.15, y: h * 0.15, zoom: 1.0 };
      render();
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pts.forEach((p) => {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    });
    const spanX = Math.max(80, maxX - minX);
    const spanY = Math.max(80, maxY - minY);
    const zoom = Math.max(0.05, Math.min(4.0, Math.min((w - 160) / spanX, (h - 140) / spanY)));
    S().view = {
      zoom,
      x: (w - spanX * zoom) * 0.5 - minX * zoom,
      y: (h - spanY * zoom) * 0.5 - minY * zoom
    };
    render();
  }

  function zoomTo(wx, wy, targetZoom = 1.6) {
    if (!stageEl) return;
    const w = stageEl.clientWidth || 800, h = stageEl.clientHeight || 500;
    const z = Math.max(S().view.zoom, targetZoom);
    S().view = { zoom: z, x: w * 0.5 - wx * z, y: h * 0.5 - wy * z };
    render();
  }

  function tileUrlFor(bg, z, x, y) {
    if (bg === 'custom' && S().display.customMapUrl) {
      return S().display.customMapUrl.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    }
    const Geo = root.WaterLiteGeo;
    const bm = Geo && Geo.BASEMAPS && Geo.BASEMAPS[bg];
    if (bm && bm.url) {
      return bm.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    }
    return null;
  }

  function loadTileImage(key, url) {
    const entry = { img: null, loading: true, failed: false };
    tileCache.set(key, entry);
    const hasTauri = typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (hasTauri && S().display.bgMap !== 'custom') {
      window.__TAURI__.core.invoke('fetch_tile_bytes', { url }).then((resp) => {
        if (resp && resp.ok && resp.bytes) {
          const blob = new Blob([new Uint8Array(resp.bytes)], { type: resp.mime || 'image/png' });
          const blobUrl = URL.createObjectURL(blob);
          const im = new Image();
          im.onload = () => { entry.img = im; entry.loading = false; render(); };
          im.onerror = () => { entry.failed = true; entry.loading = false; };
          im.src = blobUrl;
        } else {
          // Fallback to direct image load
          const im = new Image();
          im.onload = () => { entry.img = im; entry.loading = false; render(); };
          im.onerror = () => { entry.failed = true; entry.loading = false; };
          im.src = url;
        }
      }).catch(() => {
        const im = new Image();
        im.onload = () => { entry.img = im; entry.loading = false; render(); };
        im.onerror = () => { entry.failed = true; entry.loading = false; };
        im.src = url;
      });
    } else {
      const im = new Image();
      im.onload = () => { entry.img = im; entry.loading = false; render(); };
      im.onerror = () => { entry.failed = true; entry.loading = false; };
      im.src = url;
    }
  }

  function ensureNetworkGeo(net) {
    if (!net || !root.WaterLiteGeo) return null;
    if (net.geo && net.geo.enabled) return net.geo;
    if (net.georef && net.georef.enabled && net.georef.metersPerCanvasPx) {
      net.geo = net.georef;
      return net.geo;
    }
    net.geo = root.WaterLiteGeo.createDefaultGeo(net);
    return net.geo;
  }

  function drawBasemap(targetCtx, w, h) {
    const bg = S().display.bgMap;
    const net = S().network;
    if (!bg || bg === 'none' || !net || !root.WaterLiteGeo) return;
    const Geo = root.WaterLiteGeo;
    const geo = ensureNetworkGeo(net);
    if (!geo || !geo.enabled) return;

    const tl = screenToWorld(0, 0), br = screenToWorld(w, h);
    const g1 = Geo.canvasToGeo(tl.x, tl.y, geo);
    const g2 = Geo.canvasToGeo(br.x, br.y, geo);
    if (!g1 || !g2 || !Number.isFinite(g1.lat) || !Number.isFinite(g2.lat)) return;

    const bm = Geo.BASEMAPS && Geo.BASEMAPS[bg];
    const maxZ = (bm && bm.maxZoom) || 19;
    const mPerScreenPx = (geo.metersPerCanvasPx || 1) / Math.max(1e-4, S().view.zoom);
    const latCos = Math.max(0.2, Math.cos(((g1.lat + g2.lat) * 0.5 * Math.PI) / 180));
    const zFloat = Math.log2((156543.03392 * latCos) / Math.max(0.05, mPerScreenPx));
    const z = Math.max(10, Math.min(maxZ, Math.round(zFloat)));

    const lat2t = (lat) => {
      const cl = Math.max(-85, Math.min(85, lat));
      return Math.floor((1 - Math.log(Math.tan((cl * Math.PI) / 180) + 1 / Math.cos((cl * Math.PI) / 180)) / Math.PI) / 2 * Math.pow(2, z));
    };
    const lng2t = (lng) => Math.floor(((lng + 180) / 360) * Math.pow(2, z));
    const nPow = Math.pow(2, z);
    const tx0 = Math.max(0, Math.min(nPow - 1, Math.min(lng2t(g1.lng), lng2t(g2.lng))));
    const tx1 = Math.max(0, Math.min(nPow - 1, Math.max(lng2t(g1.lng), lng2t(g2.lng))));
    const ty0 = Math.max(0, Math.min(nPow - 1, Math.min(lat2t(g1.lat), lat2t(g2.lat))));
    const ty1 = Math.max(0, Math.min(nPow - 1, Math.max(lat2t(g1.lat), lat2t(g2.lat))));
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 64) return;

    targetCtx.save();
    targetCtx.globalAlpha = S().display.mapOpacity ?? 0.82;
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = ty0; ty <= ty1; ty++) {
        const key = `${bg}/${z}/${tx}/${ty}`;
        let entry = tileCache.get(key);
        if (!entry && !S().display.offlineOnly) {
          const url = tileUrlFor(bg, z, tx, ty);
          if (url) loadTileImage(key, url);
        }
        if (entry && entry.img && entry.img.complete && entry.img.naturalWidth > 0) {
          const lngA = (tx / nPow) * 360 - 180, lngB = ((tx + 1) / nPow) * 360 - 180;
          const latA = (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / nPow))) * 180) / Math.PI;
          const latB = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 1)) / nPow))) * 180) / Math.PI;
          const cA = Geo.geoToCanvas(latA, lngA, geo);
          const cB = Geo.geoToCanvas(latB, lngB, geo);
          const pA = worldToScreen(cA.x, cA.y), pB = worldToScreen(cB.x, cB.y);
          targetCtx.drawImage(entry.img, Math.min(pA.x, pB.x), Math.min(pA.y, pB.y), Math.abs(pB.x - pA.x) + 1, Math.abs(pB.y - pA.y) + 1);
        }
      }
    }
    targetCtx.restore();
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
      if (lr.velocity > 3.0) return '#dc2626';
      if (lr.velocity < 0.3) return '#f59e0b';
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
      if (nr.pressure < 0) return '#dc2626';
      if (nr.pressure < 17) return '#f59e0b';
      if (nr.pressure > 35) return '#9333ea';
      return '#16a34a';
    }
    return '#16a34a';
  }

  function drawSceneTo(c, w, h) {
    const st = S();
    const net = st.network;
    const isDark = st.theme === 'dark';
    const isSewer = st.module === 'sewer';

    c.clearRect(0, 0, w, h);
    c.fillStyle = isDark ? '#0f172a' : '#f8fafc';
    c.fillRect(0, 0, w, h);

    // Light CAD dot grid
    if (st.display.bgMap === 'none') {
      const step = Math.max(20, 50 * st.view.zoom);
      c.fillStyle = isDark ? '#1e293b' : '#cbd5e1';
      const ox = ((st.view.x % step) + step) % step;
      const oy = ((st.view.y % step) + step) % step;
      for (let x = ox; x < w; x += step) {
        for (let y = oy; y < h; y += step) c.fillRect(x, y, 1.5, 1.5);
      }
    } else {
      drawBasemap(c, w, h);
    }

    if (!net) return;
    ensureSpatialIndex(net);
    const tl = screenToWorld(0, 0), br = screenToWorld(w, h);
    const vis = spatialIdx.queryViewport(tl.x - 40, tl.y - 40, br.x + 40, br.y + 40);
    const nodeMap = spatialIdx.nodeMap;

    // 1. Project Boundaries, Ward Polygons & Zone Loops
    const drawPoly = (poly, stroke, fill, label) => {
      const pts = poly.points || [];
      if (pts.length < 3) return;
      c.beginPath();
      pts.forEach((p, i) => {
        const s = worldToScreen(p.x, p.y);
        if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y);
      });
      c.closePath();
      c.fillStyle = fill; c.fill();
      c.strokeStyle = stroke; c.lineWidth = 2; c.stroke();
      if (label) {
        const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
        const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
        const sc = worldToScreen(cx, cy);
        c.fillStyle = stroke; c.font = 'bold 11px Segoe UI';
        c.fillText(label, sc.x - 24, sc.y);
      }
    };
    (net.boundaries || []).forEach((b) => drawPoly(b, '#64748b', 'rgba(100,116,139,0.06)', b.name));
    (net.wardsPoly || []).forEach((wp) => drawPoly(wp, '#16a34a', 'rgba(22,163,74,0.08)', `${wp.name} (${wp.pop || 0})`));
    (net.zonePolys || []).forEach((zp) => drawPoly(zp, '#0284c7', 'rgba(2,132,199,0.10)', zp.name || 'Zone'));

    // 2. Drawn Road Centrelines
    (net.roads || []).forEach((rd) => {
      const pts = rd.points || [];
      if (pts.length < 2) return;
      c.beginPath();
      pts.forEach((p, i) => { const s = worldToScreen(p.x, p.y); if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y); });
      c.strokeStyle = '#94a3b8'; c.lineWidth = 5; c.lineCap = 'round'; c.setLineDash([6, 4]); c.stroke(); c.setLineDash([]);
    });

    // 3. Barriers & Crossings
    (net.barriers || []).forEach((brObj) => {
      const pts = brObj.points || [];
      if (pts.length < 2) return;
      c.beginPath();
      pts.forEach((p, i) => { const s = worldToScreen(p.x, p.y); if (i === 0) c.moveTo(s.x, s.y); else c.lineTo(s.x, s.y); });
      c.strokeStyle = '#dc2626'; c.lineWidth = 4; c.setLineDash([8, 4]); c.stroke(); c.setLineDash([]);
    });
    (net.crossings || []).forEach((cr) => {
      const pts = cr.points || [];
      if (pts.length < 2) return;
      const p1 = worldToScreen(pts[0].x, pts[0].y), p2 = worldToScreen(pts[1].x, pts[1].y);
      c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y);
      c.strokeStyle = '#7c3aed'; c.lineWidth = 5; c.stroke();
    });

    // 4. Disconnected Near-Gap Warning Lines (red dashed)
    const nearGaps = (st.zoning && st.zoning.nearGaps) || [];
    nearGaps.forEach((g) => {
      const p1 = worldToScreen(g.a.x, g.a.y), p2 = worldToScreen(g.b.x, g.b.y);
      c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y);
      c.strokeStyle = '#ef4444'; c.lineWidth = 2; c.setLineDash([4, 4]); c.stroke(); c.setLineDash([]);
    });

    // 5. Pipes / Conduits + Arrows + Labels (Fast batched LOD for 10k-50k networks!)
    const res = st.results;
    const satHalo = st.display.bgMap === 'esri_sat' || st.display.bgMap === 'google_hybrid';
    const denseNet = vis.links.length > 600;
    if (denseNet) {
      const byCol = new Map();
      for (let i = 0; i < vis.links.length; i++) {
        const l = vis.links[i];
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (!a || !b) continue;
        const lr = res && res.linkResults ? res.linkResults[l.id] : null;
        const col = pipeColorFor(l, lr, st.viewMode, isSewer);
        let arr = byCol.get(col);
        if (!arr) { arr = []; byCol.set(col, arr); }
        arr.push(Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b]);
      }
      byCol.forEach((list, col) => {
        c.beginPath();
        for (let i = 0; i < list.length; i++) {
          const pts = list[i];
          const p0 = worldToScreen(pts[0].x, pts[0].y);
          c.moveTo(p0.x, p0.y);
          for (let j = 1; j < pts.length; j++) {
            const pj = worldToScreen(pts[j].x, pts[j].y);
            c.lineTo(pj.x, pj.y);
          }
        }
        c.strokeStyle = col;
        c.lineWidth = Math.max(1.2, 1.6 * st.display.pipeWidthMult);
        c.stroke();
      });
      // Highlight selected link even in dense LOD mode
      if (st.selected && st.selected.kind === 'link') {
        const selL = (net.links || []).find((x) => x.id === st.selected.id);
        if (selL) {
          const a = nodeMap.get(selL.from), b = nodeMap.get(selL.to);
          if (a && b) {
            const pts = (Array.isArray(selL.vertices) && selL.vertices.length >= 2 ? selL.vertices : [a, b]).map((p) => worldToScreen(p.x, p.y));
            c.beginPath();
            pts.forEach((p, i) => { if (i === 0) c.moveTo(p.x, p.y); else c.lineTo(p.x, p.y); });
            c.strokeStyle = '#facc15'; c.lineWidth = 5 * st.display.pipeWidthMult; c.stroke();
          }
        }
      }
    } else {
      vis.links.forEach((l) => {
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (!a || !b) return;
        const lr = res && res.linkResults ? res.linkResults[l.id] : null;
        const col = pipeColorFor(l, lr, st.viewMode, isSewer);
        const isSel = st.selected && st.selected.kind === 'link' && st.selected.id === l.id;
        const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b]).map((p) => worldToScreen(p.x, p.y));

        const drawPath = () => {
          c.beginPath();
          pts.forEach((p, i) => { if (i === 0) c.moveTo(p.x, p.y); else c.lineTo(p.x, p.y); });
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

        // Directional Flow Arrow
        const p1 = pts[0], p2 = pts[pts.length - 1];
        const mx = (p1.x + p2.x) * 0.5, my = (p1.y + p2.y) * 0.5;
        if (st.display.showArrows && lr && Math.abs(lr.flowLps || 0) > 1e-3 && Math.hypot(p2.x - p1.x, p2.y - p1.y) > 22) {
          const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x) + (lr.flowLps < 0 ? Math.PI : 0);
          c.save(); c.translate(mx, my); c.rotate(ang);
          c.beginPath(); c.moveTo(6, 0); c.lineTo(-4, -4); c.lineTo(-2, 0); c.lineTo(-4, 4); c.closePath();
          c.fillStyle = isDark ? '#fff' : '#0f172a'; c.fill();
          c.restore();
        }
        if (st.display.showLabels && st.view.zoom >= 0.45 && vis.links.length < 400) {
          c.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
          c.font = '10px Segoe UI';
          const txt = `${l.label} Ø${l.diameter || 150}${lr && lr.velocity != null ? ` • ${lr.velocity.toFixed(1)}m/s` : ''}`;
          c.fillText(txt, mx + 4, my - 4);
        }
      });
    }

    // 6. Nodes (Smart LOD: shrink/hide dense junctions when zoomed out on 16k+ city DXFs; always show OHT/STP!)
    const denseNodes = vis.nodes.length > 500;
    const hideJunctionDots = vis.nodes.length > 1500 && st.view.zoom < 0.45;
    vis.nodes.forEach((n) => {
      const isSel = (st.selected && st.selected.kind === 'node' && st.selected.id === n.id) || st.multiSelected.has(n.id);
      if (n.type === 'junction' && hideJunctionDots && !isSel) return;
      const p = worldToScreen(n.x, n.y);
      const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
      const col = nodeColorFor(n, nr, st.viewMode, isSewer);

      if (n.type === 'junction') {
        if (denseNodes && !isSel) {
          c.fillStyle = col;
          c.fillRect(p.x - 1.4, p.y - 1.4, 2.8, 2.8);
        } else {
          c.beginPath();
          c.arc(p.x, p.y, isSel ? 7 : 5, 0, Math.PI * 2);
          c.fillStyle = col; c.fill();
          c.strokeStyle = isSel ? '#facc15' : '#ffffff'; c.lineWidth = isSel ? 2.5 : 1.5; c.stroke();
        }
      } else if (n.type === 'tank') {
        c.beginPath();
        c.rect(p.x - 8, p.y - 8, 16, 16);
        c.fillStyle = '#0284c7'; c.fill();
        c.strokeStyle = isSel ? '#facc15' : '#ffffff'; c.lineWidth = 2; c.stroke();
      } else {
        c.beginPath();
        c.moveTo(p.x - 9, p.y - 6); c.lineTo(p.x + 9, p.y - 6); c.lineTo(p.x + 6, p.y + 7); c.lineTo(p.x - 6, p.y + 7); c.closePath();
        c.fillStyle = isSewer ? '#9333ea' : '#0369a1'; c.fill();
        c.strokeStyle = isSel ? '#facc15' : '#ffffff'; c.lineWidth = 2; c.stroke();
      }

      if (st.display.showLabels && ((n.type !== 'junction') || (st.view.zoom >= 0.4 && vis.nodes.length < 400))) {
        c.fillStyle = isDark ? '#f8fafc' : '#0f172a';
        c.font = n.type === 'junction' ? '10px Segoe UI' : 'bold 11px Segoe UI';
        const pTxt = !isSewer && nr && nr.pressure != null ? ` (${nr.pressure.toFixed(1)}m)` : (isSewer && n.il != null ? ` IL:${n.il.toFixed(1)}` : '');
        c.fillText(`${n.label}${pTxt}`, p.x + 8, p.y - 6);
      }
    });

    // 7. Spot Levels (GL)
    (net.spots || []).forEach((sp) => {
      const p = worldToScreen(sp.x, sp.y);
      const isSel = st.selected && st.selected.kind === 'spot' && st.selected.id === sp.id;
      if (isSel) {
        c.beginPath(); c.arc(p.x, p.y, 7, 0, Math.PI * 2);
        c.strokeStyle = '#facc15'; c.lineWidth = 2.5; c.stroke();
      }
      c.fillStyle = '#0d9488';
      c.beginPath(); c.arc(p.x, p.y, isSel ? 4.5 : 3.5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#ffffff'; c.lineWidth = 1; c.stroke();
      c.fillStyle = isDark ? '#5eead4' : '#0f766e';
      c.font = 'bold 10px Consolas';
      c.fillText(`GL ${Number(sp.gl).toFixed(2)}`, p.x + 7, p.y + 3);
    });
  }

  function renderInternal(redrawScene) {
    if (!canvas || !ctx || !stageEl) return;
    const w = stageEl.clientWidth || 800, h = stageEl.clientHeight || 500;
    const st = S();
    const net = st.network;

    if (sceneCanvas && sceneCtx) {
      if (redrawScene || sceneDirty) {
        drawSceneTo(sceneCtx, w, h);
        sceneDirty = false;
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(sceneCanvas, 0, 0);
      ctx.restore();
    } else {
      drawSceneTo(ctx, w, h);
      sceneDirty = false;
    }

    if (net) ensureSpatialIndex(net);
    const nodeMap = spatialIdx.nodeMap;

    // 8. Live Dotted Rubber-Band Preview & Active-Tool Reticle (Lasso, Road, Barrier, Zone Loop, Pipe, etc.)
    const isPolyTool = ['lasso', 'ward', 'boundary', 'zonePoly'].includes(st.tool);
    const isLineTool = ['road', 'barrier', 'crossing'].includes(st.tool);
    const isLinkTool = ['pipe', 'connect', 'pump', 'valve'].includes(st.tool);
    const toolColor = (st.tool === 'lasso' || st.tool === 'barrier' || st.tool === 'delete') ? '#ef4444'
      : st.tool === 'ward' ? '#22c55e'
      : st.tool === 'crossing' ? '#a855f7'
      : '#38bdf8';

    if (st.pendingPts && st.pendingPts.length) {
      const screenPts = st.pendingPts.map((pt) => worldToScreen(pt.x, pt.y));
      const curScr = mouseInCanvas ? worldToScreen(mouseWorld.x, mouseWorld.y) : null;

      // Translucent polygon preview fill for lasso / ward / boundary / zonePoly
      if (isPolyTool && screenPts.length >= 2) {
        ctx.beginPath();
        screenPts.forEach((s, i) => { if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y); });
        if (curScr) ctx.lineTo(curScr.x, curScr.y);
        ctx.closePath();
        ctx.fillStyle = st.tool === 'lasso' ? 'rgba(239,68,68,0.14)' : 'rgba(56,189,248,0.12)';
        ctx.fill();
      }

      // Clicked polyline segments
      ctx.beginPath();
      screenPts.forEach((s, i) => { if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y); });
      ctx.strokeStyle = toolColor;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([6, 4]);
      ctx.stroke();

      // Live dotted rubber-band line from last clicked point to cursor in mid-air!
      if (curScr) {
        const lastS = screenPts[screenPts.length - 1];
        ctx.beginPath();
        ctx.moveTo(lastS.x, lastS.y);
        ctx.lineTo(curScr.x, curScr.y);
        if (isPolyTool && screenPts.length >= 2) {
          ctx.lineTo(screenPts[0].x, screenPts[0].y);
        }
        ctx.strokeStyle = toolColor;
        ctx.lineWidth = 1.8;
        ctx.setLineDash([3, 4]);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Draw crisp vertex handles
      screenPts.forEach((s, idx) => {
        ctx.beginPath();
        ctx.arc(s.x, s.y, idx === 0 ? 4.5 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#facc15' : toolColor;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      });
    } else if (isLinkTool && mouseInCanvas) {
      const snapNd = findSnapNode(mouseWorld.x, mouseWorld.y, 20);
      const fromNd = st.pendingFrom ? (nodeMap.get(st.pendingFrom) || nodeMapGet(net, st.pendingFrom)) : null;

      // Live dotted rubber-band line from start node to snapped node (or cursor)
      if (fromNd) {
        const pA = worldToScreen(fromNd.x, fromNd.y);
        const targetW = snapNd && snapNd.id !== fromNd.id ? { x: snapNd.x, y: snapNd.y } : mouseWorld;
        const pB = worldToScreen(targetW.x, targetW.y);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.strokeStyle = snapNd && snapNd.id !== fromNd.id ? '#facc15' : toolColor;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Highlight start node anchor so it stays clearly visible even at 16k LOD
        ctx.beginPath();
        ctx.arc(pA.x, pA.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.30)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Live length badge along rubber-band midpoint
        const distM = Math.round(Sp().dist2D(fromNd.x, fromNd.y, targetW.x, targetW.y));
        if (distM > 0) {
          const mx = (pA.x + pB.x) * 0.5, my = (pA.y + pB.y) * 0.5;
          const lbl = `${distM} m`;
          ctx.font = 'bold 10.5px Consolas, monospace';
          const tw = ctx.measureText(lbl).width + 8;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(mx - tw / 2, my - 16, tw, 15);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(lbl, mx - tw / 2 + 4, my - 5);
        }
        ctx.restore();
      }

      // Live yellow snap highlight circle around nearest node within 20px screen radius!
      if (snapNd) {
        const sp = worldToScreen(snapNd.x, snapNd.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.28)';
        ctx.fill();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        // Crisp snap label pill
        const sLbl = `SNAP: ${snapNd.label}`;
        ctx.font = 'bold 10px Segoe UI';
        const sw = ctx.measureText(sLbl).width + 8;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.fillRect(sp.x + 12, sp.y - 16, sw, 15);
        ctx.fillStyle = '#facc15';
        ctx.fillText(sLbl, sp.x + 16, sp.y - 5);
        ctx.restore();
      }
    }

    // Active-Tool Glowing Reticle Ring at Cursor so user ALWAYS knows a tool is armed!
    if (st.tool !== 'select' && mouseInCanvas) {
      const cs = worldToScreen(mouseWorld.x, mouseWorld.y);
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

    // Update Canvas CSS cursor to match active tool (never plain arrow when tool is active!)
    if (canvas) {
      let nextCursor = 'default';
      if (isPanning) nextCursor = 'grabbing';
      else if (st.tool === 'select') nextCursor = 'default';
      else if (st.tool === 'delete') nextCursor = 'not-allowed';
      else if (isPolyTool || isLineTool || isLinkTool || ['junction', 'source', 'spot', 'merge', 'split', 'pickExtraLoad', 'pickFireNode'].includes(st.tool)) {
        nextCursor = 'crosshair';
      }
      if (nextCursor !== lastCursor) {
        canvas.style.cursor = nextCursor;
        lastCursor = nextCursor;
      }
    }

    updateLegend();
  }

  function render() {
    sceneDirty = true;
    renderInternal(true);
  }

  function updateLegend() {
    if (!legendEl) return;
    const st = S();
    const isHi = st.lang === 'hi';
    let html = '';
    if (st.viewMode === 'zones') {
      const zs = (st.zoning && st.zoning.zones) || [];
      html = `<strong>${isHi ? 'ज़ोन (OZ / Sub-zones)' : 'Zones (OZ / Sub-zones)'}</strong>` +
        (zs.length ? zs.slice(0, 6).map((z) => `<div><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${z.color};margin-right:4px"></span>${z.zoneId} (${z.ohtKl} KL)</div>`).join('') : `<div style="color:var(--text-dim)">${isHi ? 'ज़ोनिंग चलाएँ' : 'Run Zoning'}</div>`);
    } else if (st.viewMode === 'layout') {
      html = `<strong>${isHi ? 'लेआउट व्यू' : 'Layout View'}</strong><div>— ${isHi ? 'सड़कें / पाइप / स्पॉट GL' : 'Roads / Pipes / Spot GLs'}</div>`;
    } else if (st.module === 'sewer') {
      html = `<strong>${isHi ? 'सीवर भराव (d/D)' : 'Sewer Fill (d/D)'}</strong><div>🟢 ≤0.65 • 🟠 0.65–0.85 • 🔴 >0.85</div>`;
    } else {
      html = `<strong>${isHi ? 'दाब / वेग (CPHEEO)' : 'Pressure / Velocity'}</strong><div>🟢 ≥17m OK • 🟠 &lt;17m • 🔴 &lt;0m / &gt;3m/s • 🟣 &gt;35m</div>`;
    }
    if (html !== lastLegendHtml) {
      legendEl.innerHTML = html;
      lastLegendHtml = html;
    }
  }

  function finishPendingShape() {
    const st = S();
    const pts = st.pendingPts || [];
    if (!pts.length) return;
    const net = st.network;
    if (st.tool === 'road' && pts.length >= 2) {
      root.WL.State.snapshotNetwork();
      net.roads.push({ id: `RD_${Date.now()}`, name: `Road ${net.roads.length + 1}`, points: pts.slice() });
      root.WL.UI.toast(`Road added (${pts.length} pts) — click "Build Layout" in Tab 2!`);
    } else if (st.tool === 'barrier' && pts.length >= 2) {
      root.WL.State.snapshotNetwork();
      net.barriers.push({ id: `BR_${Date.now()}`, name: `Barrier ${net.barriers.length + 1}`, points: pts.slice() });
      root.WL.UI.toast('Barrier line added');
    } else if (st.tool === 'crossing' && pts.length >= 2) {
      root.WL.State.snapshotNetwork();
      net.crossings.push({ id: `CR_${Date.now()}`, name: `Crossing ${net.crossings.length + 1}`, points: pts.slice(0, 2), tolM: 25 });
      root.WL.UI.toast('Crossing gate added');
    } else if (st.tool === 'boundary' && pts.length >= 3) {
      root.WL.State.snapshotNetwork();
      net.boundaries.push({ id: `BND_${Date.now()}`, name: 'Project Boundary', points: pts.slice() });
      root.WL.UI.toast('Project boundary added');
    } else if (st.tool === 'ward' && pts.length >= 3) {
      root.WL.State.snapshotNetwork();
      const areaHa = Math.max(1, Number((Sp().polygonArea(pts) / 10000).toFixed(1)));
      const wNo = net.wardsPoly.length + 1;
      net.wardsPoly.push({ id: `WD_${Date.now()}`, no: wNo, name: `Ward ${wNo}`, pop: 15000, areaHa, points: pts.slice() });
      st.population.wards.push({ no: st.population.wards.length + 1, name: `Ward ${wNo}`, character: 'medium', pop: 15000, pctCovered: 100, households: 3000, areaHa });
      root.WL.UI.toast(`Ward ${wNo} added (${areaHa} ha)`);
    } else if (st.tool === 'zonePoly' && pts.length >= 3) {
      root.WL.State.snapshotNetwork();
      net.zonePolys.push({ id: `ZP_${Date.now()}`, name: `OZ-Loop-${net.zonePolys.length + 1}`, points: pts.slice() });
      root.WL.UI.toast('Zone Loop polygon added');
    } else if (st.tool === 'lasso' && pts.length >= 3) {
      root.WL.State.snapshotNetwork();
      const rmIds = new Set();
      net.nodes.forEach((n) => { if (Sp().pointInPolygon(n.x, n.y, pts)) rmIds.add(n.id); });
      if (rmIds.size) {
        net.nodes = net.nodes.filter((n) => !rmIds.has(n.id));
        net.links = net.links.filter((l) => !rmIds.has(l.from) && !rmIds.has(l.to));
        root.WL.UI.toast(`Lasso deleted ${rmIds.size} nodes & connected pipes`);
      }
    }
    const reason = st.tool === 'lasso' ? 'lasso_delete' : 'draw_overlay';
    st.pendingPts = [];
    root.WL.State.bus.emit('network:changed', { reason });
    render();
  }

  function handleCanvasClick(wx, wy) {
    const st = S();
    const net = st.network;
    if (!net) return;
    ensureSpatialIndex(net);
    const tol = 14 / Math.max(0.05, st.view.zoom);
    const hitSpot = hitTestSpot(net, wx, wy, tol);
    const hitN = spatialIdx.hitTestNode(wx, wy, tol);
    const hitL = (!hitN && !hitSpot) ? spatialIdx.hitTestLink(wx, wy, tol) : null;
    const isSewer = st.module === 'sewer';

    if (st.tool === 'select') {
      if (hitSpot && (!hitN || Sp().dist2D(hitSpot.x, hitSpot.y, wx, wy) <= Sp().dist2D(hitN.x, hitN.y, wx, wy) + 4 / Math.max(0.05, st.view.zoom))) {
        st.selected = { kind: 'spot', id: hitSpot.id };
      } else if (hitN) {
        st.selected = { kind: 'node', id: hitN.id };
      } else if (hitL) {
        st.selected = { kind: 'link', id: hitL.id };
      } else {
        st.selected = null;
      }
      root.WL.State.bus.emit('selection:changed', st.selected);
      render();
      return;
    }
    if (st.tool === 'junction') {
      root.WL.State.snapshotNetwork();
      const idx = net.nodes.length + 1;
      const gl = estimateLocalGL(net, wx, wy, 100);
      net.nodes.push({ id: `N_${Date.now()}`, type: 'junction', label: `${isSewer ? 'MH-' : 'J-'}${idx}`, x: Number(wx.toFixed(1)), y: Number(wy.toFixed(1)), elevation: gl, il: isSewer ? Number((gl - 1.2).toFixed(2)) : undefined, demand: isSewer ? 0 : 1.5 });
      root.WL.State.bus.emit('network:changed', { reason: 'add_node' });
    } else if (st.tool === 'source') {
      root.WL.State.snapshotNetwork();
      const idx = net.nodes.filter((n) => n.type !== 'junction').length + 1;
      const localGl = estimateLocalGL(net, wx, wy, 100);
      net.nodes.push({
        id: `SRC_${Date.now()}`, type: isSewer ? 'reservoir' : 'tank',
        label: isSewer ? `STP-${idx}` : `Prop-OHT-${idx}`,
        x: Number(wx.toFixed(1)), y: Number(wy.toFixed(1)),
        elevation: isSewer ? Number((localGl - 4).toFixed(2)) : Number((localGl + 16).toFixed(2)),
        head: isSewer ? Number((localGl - 6).toFixed(2)) : Number((localGl + 20).toFixed(2)),
        il: isSewer ? Number((localGl - 6).toFixed(2)) : undefined,
        initialLevel: 3.5, minLevel: 0.8, maxLevel: 5.0, diameter: 14, demand: 0, ohtCapKl: 600, stagingM: 18
      });
      root.WL.State.bus.emit('network:changed', { reason: 'add_source' });
    } else if (st.tool === 'spot') {
      root.WL.State.snapshotNetwork();
      const gl = estimateLocalGL(net, wx, wy, 100);
      const sp = { id: `SP_${Date.now()}`, x: Number(wx.toFixed(1)), y: Number(wy.toFixed(1)), gl };
      net.spots.push(sp);
      st.selected = { kind: 'spot', id: sp.id };
      root.WL.UI.toast(`Spot GL ${Number(gl).toFixed(2)} m placed (click in Select mode to edit)`);
      root.WL.State.bus.emit('network:changed', { reason: 'add_spot' });
      root.WL.State.bus.emit('selection:changed', st.selected);
    } else if (st.tool === 'pipe' || st.tool === 'connect' || st.tool === 'pump' || st.tool === 'valve') {
      let targetN = findSnapNode(wx, wy, 20);
      let createdNode = false;
      let snapshotted = false;

      if (!targetN) {
        // Auto-create a new Junction at clicked empty space (AutoCAD / EPANET UX!)
        root.WL.State.snapshotNetwork();
        snapshotted = true;
        const idx = net.nodes.length + 1;
        const gl = estimateLocalGL(net, wx, wy, 100);
        targetN = {
          id: `N_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          type: 'junction',
          label: `${isSewer ? 'MH-' : 'J-'}${idx}`,
          x: Number(wx.toFixed(1)),
          y: Number(wy.toFixed(1)),
          elevation: gl,
          il: isSewer ? Number((gl - 1.2).toFixed(2)) : undefined,
          demand: isSewer ? 0 : 0.25
        };
        net.nodes.push(targetN);
        markSpatialDirty();
        ensureSpatialIndex(net);
        createdNode = true;
      }

      if (!st.pendingFrom) {
        st.pendingFrom = targetN.id;
        root.WL.UI.toast(`${createdNode ? 'Created & ' : ''}Start: ${targetN.label} — click end node or empty space`);
        if (createdNode) root.WL.State.bus.emit('network:changed', { reason: 'add_node' });
      } else if (st.pendingFrom !== targetN.id) {
        if (!snapshotted) root.WL.State.snapshotNetwork();
        const a = spatialIdx.nodeMap.get(st.pendingFrom) || nodeMapGet(net, st.pendingFrom);
        const len = Math.max(1, Math.round(Sp().dist2D(a.x, a.y, targetN.x, targetN.y)));
        const idx = net.links.length + 1;
        let createdLabel = '';
        if (st.tool === 'pump') {
          createdLabel = `PMP-${idx}`;
          net.links.push({ id: `PMP_${Date.now()}`, type: 'pump', label: createdLabel, from: st.pendingFrom, to: targetN.id, designFlow: 45, designHead: 30, efficiency: 75, status: 'open' });
        } else if (st.tool === 'valve') {
          createdLabel = `PRV-${idx}`;
          net.links.push({ id: `V_${Date.now()}`, type: 'valve', label: createdLabel, from: st.pendingFrom, to: targetN.id, valveType: 'PRV', setting: 22, diameter: 150, status: 'open' });
        } else {
          createdLabel = `${isSewer ? 'CO-' : 'P-'}${idx}`;
          net.links.push({ id: `L_${Date.now()}`, type: 'pipe', label: createdLabel, from: st.pendingFrom, to: targetN.id, length: len, diameter: isSewer ? 200 : 140, roughness: 145, manningN: 0.013, material: isSewer ? 'RCC NP3' : 'HDPE', status: 'open' });
        }
        st.pendingFrom = null;
        root.WL.UI.toast(`Added ${createdLabel} (${a.label || 'start'} → ${targetN.label}, ${len} m)`);
        root.WL.State.bus.emit('network:changed', { reason: 'add_link' });
      }
    } else if (st.tool === 'merge') {
      if (!hitN) return;
      if (!mergeFirstId) { mergeFirstId = hitN.id; root.WL.UI.toast(`Keep ${hitN.label} — click second node to merge into it`); }
      else if (mergeFirstId !== hitN.id) {
        root.WL.State.snapshotNetwork();
        root.WL.Layout.mergeNodes(net, mergeFirstId, hitN.id);
        mergeFirstId = null;
        root.WL.UI.toast('Merged junctions cleanly');
        root.WL.State.bus.emit('network:changed', { reason: 'merge' });
      }
    } else if (st.tool === 'split') {
      if (hitL) {
        root.WL.State.snapshotNetwork();
        root.WL.Layout.splitPipe(net, hitL.id, isSewer);
        root.WL.UI.toast(`Split ${hitL.label} with new node`);
        root.WL.State.bus.emit('network:changed', { reason: 'split' });
      }
    } else if (st.tool === 'delete') {
      if (hitSpot) {
        root.WL.State.snapshotNetwork();
        net.spots = (net.spots || []).filter((s) => s.id !== hitSpot.id);
        if (st.selected && st.selected.kind === 'spot' && st.selected.id === hitSpot.id) st.selected = null;
        root.WL.UI.toast(`Deleted Spot GL ${hitSpot.gl} m`);
        root.WL.State.bus.emit('network:changed', { reason: 'edit_spot' });
      } else if (hitN) {
        root.WL.State.snapshotNetwork();
        net.nodes = net.nodes.filter((n) => n.id !== hitN.id);
        net.links = net.links.filter((l) => l.from !== hitN.id && l.to !== hitN.id);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
      } else if (hitL) {
        root.WL.State.snapshotNetwork();
        net.links = net.links.filter((l) => l.id !== hitL.id);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
      }
    } else if (st.tool === 'pickExtraLoad' && hitN && hitN.type === 'junction') {
      st.sim.extraLoads.push({ nodeId: hitN.id, label: hitN.label, lps: 5.0 });
      st.tool = 'select';
      root.WL.UI.toast(`+5.0 L/s extra load on ${hitN.label}`);
      root.WL.State.bus.emit('ui:refreshTab');
    } else if (st.tool === 'pickFireNode' && hitN && hitN.type === 'junction') {
      st.sim.fireNodes.push({ nodeId: hitN.id, label: hitN.label, lps: 15.0 });
      st.tool = 'select';
      root.WL.UI.toast(`Targeted Fire (15 L/s) on ${hitN.label}`);
      root.WL.State.bus.emit('ui:refreshTab');
    } else if (['road', 'barrier', 'crossing', 'boundary', 'ward', 'zonePoly', 'lasso'].includes(st.tool)) {
      st.pendingPts.push({ x: Number(wx.toFixed(1)), y: Number(wy.toFixed(1)) });
      if (st.tool === 'crossing' && st.pendingPts.length >= 2) finishPendingShape();
    }
    render();
  }

  function nodeMapGet(net, id) {
    return (net.nodes || []).find((n) => n.id === id) || { x: 0, y: 0 };
  }

  function init() {
    canvas = document.getElementById('networkCanvas');
    stageEl = document.getElementById('canvasStage');
    legendEl = document.getElementById('canvasLegend');
    coordsEl = document.getElementById('canvasCoords');
    hintEl = document.getElementById('cursorHint');
    if (!canvas || !stageEl) return;
    ctx = canvas.getContext('2d');
    root.WL.State.bus.on('network:changed', markSpatialDirty);
    root.WL.State.bus.on('project:loaded', markSpatialDirty);

    canvas.addEventListener('mousedown', (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const w = screenToWorld(sx, sy);
      if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
        isPanning = true; panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y }; return;
      }
      if (e.button === 0 && S().tool === 'select') {
        const net = S().network;
        ensureSpatialIndex(net);
        const tol = 14 / Math.max(0.05, S().view.zoom);
        const hitSpot = hitTestSpot(net, w.x, w.y, tol);
        const hitN = spatialIdx.hitTestNode(w.x, w.y, tol);
        if (hitSpot && (!hitN || Sp().dist2D(hitSpot.x, hitSpot.y, w.x, w.y) <= Sp().dist2D(hitN.x, hitN.y, w.x, w.y) + 4 / Math.max(0.05, S().view.zoom))) {
          S().selected = { kind: 'spot', id: hitSpot.id };
          root.WL.State.bus.emit('selection:changed', S().selected);
          render();
          return;
        }
        if (hitN) { dragNode = hitN; S().selected = { kind: 'node', id: hitN.id }; root.WL.State.bus.emit('selection:changed', S().selected); render(); return; }
        isPanning = true; panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
        handleCanvasClick(w.x, w.y);
        return;
      }
      if (e.button === 0) handleCanvasClick(w.x, w.y);
    });

    window.addEventListener('mousemove', (e) => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const inside = sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height;
      mouseInCanvas = inside;
      const w = screenToWorld(sx, sy);
      mouseWorld = w;
      if (coordsEl) coordsEl.textContent = `X: ${w.x.toFixed(1)}, Y: ${w.y.toFixed(1)} • ${Math.round(S().view.zoom * 100)}%`;

      if (hintEl) {
        if (S().tool !== 'select' && inside) {
          const multi = ['road', 'barrier', 'boundary', 'ward', 'zonePoly', 'lasso'].includes(S().tool);
          const linkT = ['pipe', 'connect', 'pump', 'valve'].includes(S().tool);
          hintEl.textContent = multi
            ? `Tool: ${S().tool} (Click pts • Double-click to finish • Esc cancel)`
            : linkT
              ? (S().pendingFrom ? `Tool: ${S().tool} (Click end node or empty space • Esc cancel)` : `Tool: ${S().tool} (Click snapped node or empty space to start • Esc cancel)`)
              : `Tool: ${S().tool} (Esc to cancel)`;
          hintEl.style.left = (e.clientX + 16) + 'px';
          hintEl.style.top = (e.clientY + 16) + 'px';
          hintEl.classList.remove('hidden');
        } else {
          hintEl.classList.add('hidden');
        }
      }

      if (dragNode) {
        dragNode.x = Number(w.x.toFixed(1));
        dragNode.y = Number(w.y.toFixed(1));
        scheduleRender(true);
        return;
      }
      if (isPanning) {
        S().view.x = e.clientX - panStart.x;
        S().view.y = e.clientY - panStart.y;
        scheduleRender(true);
        return;
      }
      // Fast overlay-only redraw via rAF (zero spatial rebuild, zero 16k pipe redraw!)
      if (S().tool !== 'select' && inside) {
        scheduleRender(false);
      }
    });

    canvas.addEventListener('mouseleave', () => {
      mouseInCanvas = false;
      if (hintEl) hintEl.classList.add('hidden');
      if (S().tool !== 'select') scheduleRender(false);
    });

    window.addEventListener('mouseup', () => {
      if (dragNode) { dragNode = null; markSpatialDirty(); root.WL.State.bus.emit('network:changed', { reason: 'move' }); }
      isPanning = false;
    });

    canvas.addEventListener('dblclick', (e) => {
      e.preventDefault();
      finishPendingShape();
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const before = screenToWorld(sx, sy);
      const factor = e.deltaY < 0 ? 1.14 : 0.88;
      S().view.zoom = Math.max(0.05, Math.min(8, S().view.zoom * factor));
      S().view.x = sx - before.x * S().view.zoom;
      S().view.y = sy - before.y * S().view.zoom;
      scheduleRender(true);
    }, { passive: false });

    window.addEventListener('resize', resize);
    resize();
  }

  return { init, resize, render, markSpatialDirty, fitView, zoomTo, finishPendingShape };
});
