/**
 * WaterLite Smart DXF Import Studio UI Controller
 * Features:
 *  - Step 1: Layer/Color Auto-Detection + Live Interactive Zoom/Pan/Expand Layer Map Preview
 *  - Step 2: 3-Part Found / Missing / Interactive Finalize Panel (Optimal Defaults Pre-Selected)
 *            + Interactive Zoom/Pan/Expand Network Preview (with live GL-Source colors & zoomed labels)
 *            + Nodes CSV / Network CSV / Topology JSON Exporters & WaterLite Loader
 */
(function () {
  'use strict';

  const dxfState = {
    fileName: '',
    fileSizeMb: 0,
    parsed: null,
    extracted: null,
    selectedColors: new Set(),
    compIndex: 0,
    previewTab: 'qa'
  };

  // DOM References
  const modal = document.getElementById('dxfModal');
  const modalCard = document.getElementById('dxfModalCard');
  const maxBtn = document.getElementById('maxDxfModalBtn');
  const openBtn = document.getElementById('importDxfBtn');
  const closeBtn = document.getElementById('closeDxfModalBtn');
  const cancelBtn1 = document.getElementById('dxfCancelBtn1');
  const fileInput = document.getElementById('dxfFileInput');
  const chooseFileBtn = document.getElementById('dxfChooseFileBtn');
  const fileMeta = document.getElementById('dxfFileMeta');
  const step1 = document.getElementById('dxfStep1');
  const step2 = document.getElementById('dxfStep2');
  const step1Split = document.getElementById('dxfStep1Split');
  const step2Split = document.getElementById('dxfStep2Split');
  const layerSearch = document.getElementById('dxfLayerSearch');
  const layerTbody = document.getElementById('dxfLayerTbody');
  const layerPreviewMeta = document.getElementById('dxfLayerPreviewMeta');
  const colorBar = document.getElementById('dxfColorBar');
  const scaleSelect = document.getElementById('dxfScaleSelect');
  const snapInput = document.getElementById('dxfSnapInput');
  const gapBridgeInput = document.getElementById('dxfGapBridgeInput');
  const islandBridgeInput = document.getElementById('dxfIslandBridgeInput');
  const lenModeSelect = document.getElementById('dxfLenModeSelect');
  const defDiaInput = document.getElementById('dxfDefDiaInput');
  const defDemInput = document.getElementById('dxfDefDemInput');
  const splitTChk = document.getElementById('dxfSplitTChk');
  const splitXChk = document.getElementById('dxfSplitXChk');
  const clipOutChk = document.getElementById('dxfClipOutChk');
  const trimDangleChk = document.getElementById('dxfTrimDangleChk');
  const explodeBlocksChk = document.getElementById('dxfExplodeBlocksChk');
  const filterBoxesChk = document.getElementById('dxfFilterBoxesChk');
  const mergeFragChk = document.getElementById('dxfMergeFragChk');
  const scanAllTextChk = document.getElementById('dxfScanAllTextChk');
  const presetStdBtn = document.getElementById('dxfPresetStdBtn');
  const presetRescueBtn = document.getElementById('dxfPresetRescueBtn');
  const rescueHint = document.getElementById('dxfRescueHint');
  const buildBtn = document.getElementById('dxfBuildBtn');
  const backBtn = document.getElementById('dxfBackBtn');
  const kpiStrip = document.getElementById('dxfKpiStrip');
  const compSelect = document.getElementById('dxfCompSelect');
  const previewTableBody = document.getElementById('dxfPreviewTableBody');

  function t(key) {
    return window.WaterLiteApp ? window.WaterLiteApp.t(key) : key;
  }

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function getGlDotColor(src) {
    if (src === 'text' || src === 'attrib' || src === '3d-z') return '#16a34a';
    if (src === 'pipe-interp') return '#0284c7';
    if (src === 'idw' || src === 'il+depth' || src === 'il-only') return '#f59e0b';
    return '#dc2626';
  }

  // --- Reusable Interactive Pan/Zoom/Expand Mini-Map Controller ---
  function createInteractiveMap(opts) {
    const canvas = document.getElementById(opts.canvasId);
    const ctx = canvas.getContext('2d');
    const zoomLabel = document.getElementById(opts.zoomValId);
    const splitEl = opts.splitEl;

    const map = {
      canvas,
      ctx,
      bounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
      baseScale: 1,
      zoom: 1,       // relative zoom multiplier (1 = fit, up to 60x)
      panX: 0,       // screen px offset from centered fit
      panY: 0,
      W: 360,
      H: 240,
      dragging: false,
      dragStartX: 0,
      dragStartY: 0,
      panStartX: 0,
      panStartY: 0,
      renderFn: opts.renderFn
    };

    map.syncSize = function () {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(rect.width || canvas.width || 360, 120);
      const h = Math.max(rect.height || canvas.height || 240, 120);
      const dpr = window.devicePixelRatio || 1;
      map.W = w;
      map.H = h;
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    map.setBoundsAndFit = function (bounds) {
      map.bounds = bounds;
      map.zoom = 1;
      map.panX = 0;
      map.panY = 0;
      map.draw();
    };

    map.resetFit = function () {
      map.zoom = 1;
      map.panX = 0;
      map.panY = 0;
      map.draw();
    };

    map.worldToScreen = function (wx, wy) {
      const b = map.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const s = map.baseScale * map.zoom;
      return {
        x: map.W / 2 + map.panX + (wx - cx) * s,
        y: map.H / 2 + map.panY - (wy - cy) * s
      };
    };

    map.screenToWorldBounds = function () {
      const b = map.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const s = Math.max(map.baseScale * map.zoom, 1e-9);
      return {
        minX: cx + (0 - map.W / 2 - map.panX) / s,
        maxX: cx + (map.W - map.W / 2 - map.panX) / s,
        minY: cy - (map.H - map.H / 2 - map.panY) / s,
        maxY: cy - (0 - map.H / 2 - map.panY) / s
      };
    };

    map.zoomAt = function (sx, sy, factor) {
      const nextZoom = Math.min(Math.max(map.zoom * factor, 0.5), 60);
      const ratio = nextZoom / map.zoom;
      const dx = sx - (map.W / 2 + map.panX);
      const dy = sy - (map.H / 2 + map.panY);
      map.panX = sx - map.W / 2 - dx * ratio;
      map.panY = sy - map.H / 2 - dy * ratio;
      map.zoom = nextZoom;
      map.draw();
    };

    map.draw = function () {
      map.syncSize();
      const b = map.bounds;
      const pad = 16;
      const dx = Math.max(b.maxX - b.minX, 1e-3);
      const dy = Math.max(b.maxY - b.minY, 1e-3);
      map.baseScale = Math.min((map.W - pad * 2) / dx, (map.H - pad * 2) / dy);
      zoomLabel.textContent = Math.round(map.zoom * 100) + '%';
      ctx.clearRect(0, 0, map.W, map.H);
      map.renderFn(map);
    };

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      map.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.25 : 1 / 1.25);
    }, { passive: false });

    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      map.dragging = true;
      map.dragStartX = e.clientX;
      map.dragStartY = e.clientY;
      map.panStartX = map.panX;
      map.panStartY = map.panY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!map.dragging) return;
      map.panX = map.panStartX + (e.clientX - map.dragStartX);
      map.panY = map.panStartY + (e.clientY - map.dragStartY);
      map.draw();
    });

    window.addEventListener('mouseup', () => { map.dragging = false; });

    document.getElementById(opts.zoomInId).addEventListener('click', () => map.zoomAt(map.W / 2, map.H / 2, 1.5));
    document.getElementById(opts.zoomOutId).addEventListener('click', () => map.zoomAt(map.W / 2, map.H / 2, 1 / 1.5));
    document.getElementById(opts.fitId).addEventListener('click', () => map.resetFit());
    document.getElementById(opts.expandId).addEventListener('click', () => {
      splitEl.classList.toggle('expanded');
      setTimeout(() => map.draw(), 20);
    });

    return map;
  }

  // --- Step 1 Live Layer Preview Renderer ---
  const layerMap = createInteractiveMap({
    canvasId: 'dxfLayerPreviewCanvas',
    zoomValId: 'dxfLZoomVal',
    zoomInId: 'dxfLZoomIn',
    zoomOutId: 'dxfLZoomOut',
    fitId: 'dxfLFit',
    expandId: 'dxfLExpand',
    splitEl: step1Split,
    renderFn: drawStep1LayerPreview
  });

  let cachedLayerLines = [];
  let cachedLayerPoints = [];

  function refreshLayerPreviewData(resetView = false) {
    if (!dxfState.parsed) return;
    const pipeLayers = new Set(dxfState.parsed.layers.filter((l) => l._pipe).map((l) => l.name));
    const nodeLayers = new Set(dxfState.parsed.layers.filter((l) => l._node).map((l) => l.name));
    const allowedColors = dxfState.selectedColors.size > 0 ? dxfState.selectedColors : null;

    let lines = [];
    const srcLines = dxfState.parsed.raw.lines;
    for (let i = 0; i < srcLines.length; i++) {
      const ln = srcLines[i];
      if (!pipeLayers.has(ln.layer)) continue;
      if (allowedColors && !allowedColors.has(ln.color)) continue;
      lines.push(ln);
    }

    // Optional IQR outlier clipping for preview bounds so distant frames don't squash the town
    if (clipOutChk.checked && lines.length >= 10) {
      const xs = [], ys = [];
      for (let i = 0; i < lines.length; i++) { xs.push(lines[i].pts[0].x); ys.push(lines[i].pts[0].y); }
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
      const q1x = xs[Math.floor(xs.length * 0.25)], q3x = xs[Math.floor(xs.length * 0.75)];
      const q1y = ys[Math.floor(ys.length * 0.25)], q3y = ys[Math.floor(ys.length * 0.75)];
      const iqrx = Math.max(q3x - q1x, 500), iqry = Math.max(q3y - q1y, 500);
      const minX = q1x - 4 * iqrx, maxX = q3x + 4 * iqrx;
      const minY = q1y - 4 * iqry, maxY = q3y + 4 * iqry;
      const kept = lines.filter((l) => l.pts[0].x >= minX && l.pts[0].x <= maxX && l.pts[0].y >= minY && l.pts[0].y <= maxY);
      if (kept.length > 0) lines = kept;
    }

    const pts = [];
    const srcPts = dxfState.parsed.raw.points;
    for (let i = 0; i < srcPts.length; i++) {
      const p = srcPts[i];
      if (nodeLayers.has(p.layer) && !(p.block || '').toLowerCase().includes('flowarrow')) {
        pts.push(p);
      }
    }

    cachedLayerLines = lines;
    cachedLayerPoints = pts;
    layerPreviewMeta.textContent = `${lines.length.toLocaleString()} lines • ${pts.length.toLocaleString()} nodes (${t('dxfLivePreview')})`;

    if (lines.length === 0) {
      layerMap.draw();
      return;
    }

    if (resetView) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < lines.length; i++) {
        const lpts = lines[i].pts;
        for (let j = 0; j < lpts.length; j++) {
          if (lpts[j].x < minX) minX = lpts[j].x;
          if (lpts[j].x > maxX) maxX = lpts[j].x;
          if (lpts[j].y < minY) minY = lpts[j].y;
          if (lpts[j].y > maxY) maxY = lpts[j].y;
        }
      }
      layerMap.setBoundsAndFit({ minX, maxX, minY, maxY });
    } else {
      layerMap.draw();
    }
  }

  function drawStep1LayerPreview(map) {
    const ctx = map.ctx;
    if (cachedLayerLines.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Check at least one Pipe layer to preview', map.W / 2, map.H / 2);
      return;
    }

    const vb = map.screenToWorldBounds();
    const byColor = new Map();
    for (let i = 0; i < cachedLayerLines.length; i++) {
      const ln = cachedLayerLines[i];
      const p0 = ln.pts[0];
      const pN = ln.pts[ln.pts.length - 1];
      // Fast frustum culling
      if (Math.max(p0.x, pN.x) < vb.minX && ln.pts.length === 2) continue;
      if (Math.min(p0.x, pN.x) > vb.maxX && ln.pts.length === 2) continue;
      if (Math.max(p0.y, pN.y) < vb.minY && ln.pts.length === 2) continue;
      if (Math.min(p0.y, pN.y) > vb.maxY && ln.pts.length === 2) continue;

      const hex = ln.color && ln.color !== 256 ? window.WaterLiteDXF.aciToHex(ln.color) : '#0284c7';
      let arr = byColor.get(hex);
      if (!arr) { arr = []; byColor.set(hex, arr); }
      arr.push(ln.pts);
    }

    ctx.lineWidth = map.zoom > 3 ? 1.7 : cachedLayerLines.length > 4000 ? 0.85 : 1.35;
    byColor.forEach((polyList, hex) => {
      ctx.strokeStyle = hex;
      ctx.beginPath();
      for (let i = 0; i < polyList.length; i++) {
        const pts = polyList[i];
        const s0 = map.worldToScreen(pts[0].x, pts[0].y);
        ctx.moveTo(s0.x, s0.y);
        for (let j = 1; j < pts.length; j++) {
          const sj = map.worldToScreen(pts[j].x, pts[j].y);
          ctx.lineTo(sj.x, sj.y);
        }
      }
      ctx.stroke();
    });

    // Draw node markers when zoomed in or moderate count
    const isDark = document.body && document.body.getAttribute('data-theme') === 'dark';
    if (cachedLayerPoints.length > 0 && (cachedLayerPoints.length <= 2000 || map.zoom >= 3)) {
      ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
      const r = map.zoom >= 4 ? 2.6 : 1.7;
      for (let i = 0; i < cachedLayerPoints.length; i++) {
        const p = cachedLayerPoints[i];
        if (p.x < vb.minX || p.x > vb.maxX || p.y < vb.minY || p.y > vb.maxY) continue;
        const sp = map.worldToScreen(p.x, p.y);
        ctx.fillRect(sp.x - r / 2, sp.y - r / 2, r, r);
      }
    }
  }

  // --- Step 2 Interactive Network Preview Renderer ---
  const netMap = createInteractiveMap({
    canvasId: 'dxfPreviewCanvas',
    zoomValId: 'dxfPZoomVal',
    zoomInId: 'dxfPZoomIn',
    zoomOutId: 'dxfPZoomOut',
    fitId: 'dxfPFit',
    expandId: 'dxfPExpand',
    splitEl: step2Split,
    renderFn: drawStep2NetPreview
  });

  function updateStep2MapBounds(resetView = true) {
    const ext = dxfState.extracted;
    if (!ext) return;
    const comp = dxfState.compIndex;
    const nodes = comp > 0 ? ext.nodes.filter((n) => n.component === comp) : ext.nodes;
    if (nodes.length === 0) return;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y;
    }
    if (resetView) netMap.setBoundsAndFit({ minX, maxX, minY, maxY });
    else { netMap.bounds = { minX, maxX, minY, maxY }; netMap.draw(); }
  }

  function drawStep2NetPreview(map) {
    const ext = dxfState.extracted;
    if (!ext) return;
    const ctx = map.ctx;
    const comp = dxfState.compIndex;
    const nodes = comp > 0 ? ext.nodes.filter((n) => n.component === comp) : ext.nodes;
    const links = comp > 0 ? ext.links.filter((l) => l.component === comp) : ext.links;
    if (nodes.length === 0) return;

    const vb = map.screenToWorldBounds();
    const isDark = document.body && document.body.getAttribute('data-theme') === 'dark';

    // Draw visible links
    ctx.strokeStyle = isDark ? '#94a3b8' : '#64748b';
    ctx.lineWidth = map.zoom >= 4 ? 2.0 : links.length > 3000 ? 0.85 : 1.4;
    ctx.beginPath();
    for (let i = 0; i < links.length; i++) {
      const pts = links[i].pts;
      if (pts.length < 2) continue;
      // Quick bounding box cull
      let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity;
      for (let j = 0; j < pts.length; j++) {
        if (pts[j].x < lMinX) lMinX = pts[j].x; if (pts[j].x > lMaxX) lMaxX = pts[j].x;
        if (pts[j].y < lMinY) lMinY = pts[j].y; if (pts[j].y > lMaxY) lMaxY = pts[j].y;
      }
      if (lMaxX < vb.minX || lMinX > vb.maxX || lMaxY < vb.minY || lMinY > vb.maxY) continue;

      const s0 = map.worldToScreen(pts[0].x, pts[0].y);
      ctx.moveTo(s0.x, s0.y);
      for (let j = 1; j < pts.length; j++) {
        const sj = map.worldToScreen(pts[j].x, pts[j].y);
        ctx.lineTo(sj.x, sj.y);
      }
    }
    ctx.stroke();

    // Collect visible nodes (for fast rendering & smart zoomed-in labels!)
    const visNodes = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.x >= vb.minX && n.x <= vb.maxX && n.y >= vb.minY && n.y <= vb.maxY) {
        visNodes.push(n);
      }
    }

    if (visNodes.length <= 4500) {
      const r = visNodes.length < 80 ? 4.2 : visNodes.length < 500 ? 2.8 : 1.8;
      for (let i = 0; i < visNodes.length; i++) {
        const n = visNodes[i];
        const sp = map.worldToScreen(n.x, n.y);
        ctx.fillStyle = getGlDotColor(n.glSource);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Highlight Reservoir/Tank sources
    for (let i = 0; i < visNodes.length; i++) {
      const n = visNodes[i];
      if (n.type === 'reservoir' || n.type === 'tank') {
        const sp = map.worldToScreen(n.x, n.y);
        ctx.strokeStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.fillStyle = '#0284c7';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // When zoomed in closely (< 65 visible nodes), render crisp Node Labels + GL!
    if (visNodes.length <= 65 && map.zoom > 1.2) {
      ctx.font = '600 10px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      for (let i = 0; i < visNodes.length; i++) {
        const n = visNodes[i];
        const sp = map.worldToScreen(n.x, n.y);
        const lbl = n.gl !== null ? `${n.label} (${n.gl.toFixed(1)})` : n.label;
        ctx.fillStyle = isDark ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.86)';
        const tw = ctx.measureText(lbl).width + 6;
        ctx.fillRect(sp.x - tw / 2, sp.y - 17, tw, 12);
        ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.fillText(lbl, sp.x, sp.y - 6);
      }
    }
  }

  // --- Modal & Layer Picker Logic ---
  function openModal() { modal.classList.remove('hidden'); }
  function closeModal() { modal.classList.add('hidden'); }

  function renderLayerTable() {
    if (!dxfState.parsed) return;
    const q = (layerSearch.value || '').trim().toLowerCase();
    const layers = dxfState.parsed.layers.filter((l) => !q || l.name.toLowerCase().includes(q));

    layerTbody.innerHTML = layers.map((l) => {
      const role = l._userRole || l.suggestedRole;
      const isPipe = l._pipe !== undefined ? l._pipe : role === 'pipe';
      const isNode = l._node !== undefined ? l._node : role === 'node';
      const isLevel = l._level !== undefined ? l._level : role === 'level';
      l._pipe = isPipe;
      l._node = isNode;
      l._level = isLevel;

      const sampleStr = l.sampleTexts.length > 0
        ? l.sampleTexts.slice(0, 4).join(', ')
        : l.sampleBlocks.length > 0
        ? '[Blocks: ' + l.sampleBlocks.slice(0, 3).join(', ') + ']'
        : '—';

      const visBadge = l.isOff
        ? ' <span class="dxf-layer-hidden-tag" title="AutoCAD OFF layer — optionally check Pipe/Node/Level to include">OFF</span>'
        : l.isFrozen
        ? ' <span class="dxf-layer-hidden-tag" title="AutoCAD FROZEN layer — optionally check Pipe/Node/Level to include">FROZEN</span>'
        : '';
      const isHidden = l.isOff || l.isFrozen;
      const anyChecked = isPipe || isNode || isLevel;
      const rowCls = isHidden ? (anyChecked ? 'dxf-layer-hidden-row is-enabled' : 'dxf-layer-hidden-row') : '';

      return `
        <tr data-layer="${encodeURIComponent(l.name)}" class="${rowCls}">
          <td class="text-col">${escapeHtml(l.name)}${visBadge}</td>
          <td><input type="checkbox" class="l-role" data-role="pipe" ${isPipe ? 'checked' : ''} /></td>
          <td><input type="checkbox" class="l-role" data-role="node" ${isNode ? 'checked' : ''} /></td>
          <td><input type="checkbox" class="l-role" data-role="level" ${isLevel ? 'checked' : ''} /></td>
          <td>${l.lines}</td>
          <td>${l.blocks + l.points}</td>
          <td>${l.texts}</td>
          <td>${l.nonzeroZ}</td>
          <td class="dxf-sample-txt" title="${escapeHtml(sampleStr)}">${escapeHtml(sampleStr)}</td>
        </tr>
      `;
    }).join('');

    layerTbody.querySelectorAll('tr').forEach((tr) => {
      const lName = decodeURIComponent(tr.dataset.layer);
      const lObj = dxfState.parsed.layers.find((x) => x.name === lName);
      if (!lObj) return;
      tr.querySelectorAll('.l-role').forEach((chk) => {
        chk.addEventListener('change', () => {
          lObj['_' + chk.dataset.role] = chk.checked;
          if (lObj.isOff || lObj.isFrozen) {
            tr.classList.toggle('is-enabled', Boolean(lObj._pipe || lObj._node || lObj._level));
          }
          renderColorBar();
          refreshLayerPreviewData(chk.dataset.role === 'pipe');
        });
      });
    });

    renderColorBar();
  }

  function renderColorBar() {
    if (!dxfState.parsed) return;
    const pipeLayers = dxfState.parsed.layers.filter((l) => l._pipe);
    const colTotals = new Map();
    pipeLayers.forEach((l) => {
      l.colors.forEach((c) => colTotals.set(c.aci, (colTotals.get(c.aci) || 0) + c.count));
    });

    const sortedCols = Array.from(colTotals.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (sortedCols.length <= 1) {
      colorBar.innerHTML = `<span>${t('dxfColFilter')} <b>${t('dxfAllColors')}</b></span>`;
      return;
    }

    const allActive = dxfState.selectedColors.size === 0;
    const chips = [`<button type="button" class="aci-chip ${allActive ? 'active' : ''}" data-aci="all">${t('dxfAllColors')}</button>`];
    sortedCols.forEach(([aci, count]) => {
      const active = dxfState.selectedColors.has(aci);
      const hex = window.WaterLiteDXF.aciToHex(aci);
      chips.push(`
        <button type="button" class="aci-chip ${active ? 'active' : ''}" data-aci="${aci}">
          <span class="aci-dot" style="background:${hex}"></span>ACI ${aci} (${count})
        </button>
      `);
    });

    colorBar.innerHTML = `<span>${t('dxfColFilter')}</span>` + chips.join('');
    colorBar.querySelectorAll('.aci-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.aci === 'all') dxfState.selectedColors.clear();
        else {
          const code = parseInt(btn.dataset.aci, 10);
          if (dxfState.selectedColors.has(code)) dxfState.selectedColors.delete(code);
          else dxfState.selectedColors.add(code);
        }
        renderColorBar();
        refreshLayerPreviewData(true);
      });
    });
  }

  async function runBuild() {
    if (!dxfState.parsed) return;
    const pipeLayers = dxfState.parsed.layers.filter((l) => l._pipe).map((l) => l.name);
    const nodeLayers = dxfState.parsed.layers.filter((l) => l._node).map((l) => l.name);
    const levelLayers = dxfState.parsed.layers.filter((l) => l._level).map((l) => l.name);

    if (pipeLayers.length === 0) {
      alert('Please check at least one Pipe layer.');
      return;
    }

    buildBtn.disabled = true;
    const prevBtnTxt = buildBtn.textContent;
    buildBtn.textContent = 'Building network...';
    const t0 = performance.now();
    const buildOpts = {
      pipeLayers,
      nodeLayers,
      levelLayers,
      allowedColors: Array.from(dxfState.selectedColors),
      unitScale: parseFloat(scaleSelect.value) || 1.0,
      snapTol: parseFloat(snapInput.value) || 0.5,
      bridgeGapTol: parseFloat(gapBridgeInput.value) || 0,
      bridgeComponentsDist: parseFloat(islandBridgeInput.value) || 0,
      lengthMode: lenModeSelect.value || 'auto',
      defaultDia: parseFloat(defDiaInput.value) || 150,
      defaultDemand: parseFloat(defDemInput.value) || 0.25,
      splitTJunctions: splitTChk.checked,
      splitXCrossings: splitXChk.checked,
      clipOutliers: clipOutChk.checked,
      trimTinyDangles: trimDangleChk.checked,
      explodeBlocks: explodeBlocksChk.checked ? true : 'auto',
      filterClosedBoxes: filterBoxesChk.checked,
      mergeLineFragments: mergeFragChk.checked,
      scanAllTextLayers: scanAllTextChk.checked
    };
    let res;
    if (window.WL && window.WL.UI) window.WL.UI.showBusy('DXF नेटवर्क बन रहा है…', 'टोपोलॉजी वेल्डिंग, T-स्प्लिट व GL/व्यास मिलान चल रहा है');
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 24)));
    try {
      res = window.WaterLiteCompute
        ? await window.WaterLiteCompute.buildDxfAsync(dxfState.parsed, buildOpts)
        : window.WaterLiteDXF.buildNetworkFromDXF(dxfState.parsed, buildOpts);
    } finally {
      if (window.WL && window.WL.UI) window.WL.UI.hideBusy();
      buildBtn.disabled = false;
      buildBtn.textContent = prevBtnTxt;
    }
    const elapsed = Math.round(performance.now() - t0);

    if (!res.ok) {
      alert(res.error || 'Could not build network from DXF.');
      return;
    }

    res._buildMs = elapsed;
    dxfState.extracted = res;
    dxfState.compIndex = res.finalizeChoices.keepLargestComp ? 1 : 0;
    dxfState.previewTab = 'qa';

    document.querySelectorAll('.dxf-ptab').forEach((b) => b.classList.toggle('active', b.dataset.ptab === 'qa'));
    step1.classList.add('hidden');
    step2.classList.remove('hidden');
    step2Split.classList.remove('expanded');
    renderPreviewStep(true);
  }

  function renderPreviewStep(resetMapZoom = false) {
    const ext = dxfState.extracted;
    if (!ext) return;
    const s = ext.stats;
    const resolvedGl = s.nodeCount - (s.glFromDefault + s.glMissing);
    const glPct = Math.round((resolvedGl / Math.max(s.nodeCount, 1)) * 100);
    const diaPct = Math.round((s.diaMatched / Math.max(s.linkCount, 1)) * 100);
    const health = s.healthScore ?? 0;
    const healthCol = health >= 80 ? '#16a34a' : health >= 55 ? '#d97706' : '#dc2626';

    const glLabel = s.isIlOnly
      ? `<strong style="color:#d97706">IL Only (${glPct}%)</strong>`
      : `<strong>${glPct}%</strong>`;

    kpiStrip.innerHTML = `
      <div class="dxf-kpi"><span>Health Score</span><strong style="color:${healthCol}">${health}%</strong></div>
      <div class="dxf-kpi"><span>Nodes / Pipes</span><strong>${s.nodeCount.toLocaleString()} / ${s.linkCount.toLocaleString()}</strong></div>
      <div class="dxf-kpi"><span>Total Length</span><strong>${(s.totalLengthM / 1000).toFixed(2)} km</strong></div>
      <div class="dxf-kpi"><span>${s.isIlOnly ? 'Elevation (IL)' : 'Resolved GL'}</span>${glLabel}</div>
      <div class="dxf-kpi"><span>Dia / IL</span><strong>${diaPct}% / ${s.ilCount}</strong></div>
      <div class="dxf-kpi"><span>Healed (Gap/Isl/Mrg)</span><strong>${(s.gapsBridged || 0)}/${(s.islandsBridged || 0)}/${(s.fragmentsMerged || 0)}</strong></div>
    `;

    const compOpts = [`<option value="0">${t('dxfAllComps')} (${s.nodeCount} N, ${s.linkCount} P)</option>`];
    ext.components.slice(0, 25).forEach((c) => {
      compOpts.push(`<option value="${c.index}">#${c.index}: ${c.nodeCount} N, ${c.linkCount} P (${(c.lengthM / 1000).toFixed(2)} km)${c.hasSource ? ' ★' : ''}</option>`);
    });
    compSelect.innerHTML = compOpts.join('');
    compSelect.value = String(dxfState.compIndex);

    updateStep2MapBounds(resetMapZoom);
    renderPreviewTable();
  }

  function renderPreviewTable() {
    const ext = dxfState.extracted;
    if (!ext) return;
    const comp = dxfState.compIndex;

    if (dxfState.previewTab === 'qa') {
      renderAuditAndFinalizePanel(ext);
    } else if (dxfState.previewTab === 'links') {
      const nodeLabel = new Map();
      ext.nodes.forEach((n) => nodeLabel.set(n.id, n.label));
      const links = comp > 0 ? ext.links.filter((l) => l.component === comp) : ext.links;
      const slice = links.slice(0, 120);
      const rows = slice.map((l) => `
        <tr>
          <td class="text-col">${escapeHtml(l.label)}</td>
          <td class="text-col">${escapeHtml(nodeLabel.get(l.from) || l.from)} → ${escapeHtml(nodeLabel.get(l.to) || l.to)}</td>
          <td>${l.length.toFixed(1)}</td>
          <td>Ø${l.diameter} ${escapeHtml(l.material)}</td>
          <td>${Math.max(0, l.pts.length - 2)}</td>
        </tr>
      `).join('');
      previewTableBody.innerHTML = `
        <table class="flex-table">
          <thead><tr><th>Pipe</th><th>From → To</th><th>Len (m)</th><th>Dia</th><th>Bends</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${links.length > 120 ? `<div style="padding:6px 10px;font-size:11px;color:var(--text-muted)">Showing first 120 of ${links.length.toLocaleString()} pipes (CSV/JSON exports all 100%).</div>` : ''}
      `;
    } else {
      const nodes = comp > 0 ? ext.nodes.filter((n) => n.component === comp) : ext.nodes;
      const slice = nodes.slice(0, 120);
      const rows = slice.map((n) => {
        const tagCls = (n.glSource === 'default' || n.glSource === 'missing') ? 'negative'
          : (n.glSource === 'pipe-interp' || n.glSource === 'idw') ? 'active' : 'ok';
        return `
          <tr>
            <td class="text-col">${escapeHtml(n.label)}</td>
            <td class="text-col">${n.type}</td>
            <td>${n.gl !== null ? n.gl.toFixed(2) : '—'}</td>
            <td>${n.il !== null ? n.il.toFixed(2) : '—'}</td>
            <td>${n.degree}</td>
            <td><span class="tag ${tagCls}">${n.glSource}</span></td>
          </tr>
        `;
      }).join('');
      previewTableBody.innerHTML = `
        <table class="flex-table">
          <thead><tr><th>Point</th><th>Type</th><th>GL (m)</th><th>IL (m)</th><th>Deg</th><th>GL Src</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${nodes.length > 120 ? `<div style="padding:6px 10px;font-size:11px;color:var(--text-muted)">Showing first 120 of ${nodes.length.toLocaleString()} points (CSV/JSON exports all 100%).</div>` : ''}
      `;
    }
  }

  function renderAuditAndFinalizePanel(ext) {
    const f = ext.audit.found;
    const m = ext.audit.missing;
    const s = ext.stats;
    const cfg = ext.finalizeChoices;
    const isHi = document.documentElement.lang === 'hi';

    const foundItems = [
      `<b>${f.nodes.toLocaleString()}</b> Nodes, <b>${f.links.toLocaleString()}</b> Pipes (${f.lengthKm} km)`,
      f.directGl > 0 ? (isHi ? `GL/EL टेक्स्ट: <b>${f.directGl.toLocaleString()}</b> नोड्स` : `Direct GL/EL Text: <b>${f.directGl.toLocaleString()}</b> nodes`) : null,
      f.zElev > 0 ? (isHi ? `3D Z-Elevation: <b>${f.zElev.toLocaleString()}</b> नोड्स` : `3D Z-Elevation: <b>${f.zElev.toLocaleString()}</b> nodes`) : null,
      f.spotLevels > 0 ? (isHi ? `Spot Levels (IDW): <b>${f.spotLevels.toLocaleString()}</b> पॉइंट्स${f.candSpotRecovered > 0 ? ` (${f.candSpotRecovered} Layer-0 RL)` : ''}` : `Spot Levels (IDW): <b>${f.spotLevels.toLocaleString()}</b> points${f.candSpotRecovered > 0 ? ` (${f.candSpotRecovered} Layer-0 RL)` : ''}`) : null,
      f.glOutliersRejected > 0 ? (isHi ? `आउटलायर / गलत 3D-Z हटाए: <b>${f.glOutliersRejected.toLocaleString()}</b>` : `Sanitized bogus 3D-Z / GL outliers: <b>${f.glOutliersRejected.toLocaleString()}</b>`) : null,
      f.il > 0 ? (isHi ? `Invert Level (IL): <b>${f.il.toLocaleString()}</b> नोड्स` : `Invert Level (IL): <b>${f.il.toLocaleString()}</b> nodes`) : null,
      f.dia > 0 ? `Pipe Diameter: <b>${f.dia.toLocaleString()}</b>${f.layerDia > 0 ? ` (${f.layerDia} layer-name)` : ''}${f.material > 0 ? ', ' + f.material + ' Mat' : ''}` : null,
      f.sources > 0 ? `Sources (OHT/Res): <b>${f.sources}</b>` : null,
      (f.splines > 0 || f.blocksExploded > 0) ? `CAD Recovered: <b>${f.splines || 0}</b> SPLINEs, <b>${f.blocksExploded || 0}</b> Blocks` : null,
      (f.tSplits > 0 || f.xSplits > 0 || f.welds > 0 || f.gapsBridged > 0 || f.islandsBridged > 0 || f.fragmentsMerged > 0 || f.boxesFiltered > 0)
        ? `Healed: <b>${f.tSplits}</b> T-splits, <b>${f.xSplits || 0}</b> X-splits, <b>${f.welds}</b> welds, <b>${f.gapsBridged || 0}</b> gaps, <b>${f.islandsBridged || 0}</b> islands, <b>${f.fragmentsMerged || 0}</b> merges${f.boxesFiltered > 0 ? `, <b>${f.boxesFiltered}</b> boxes removed` : ''}`
        : null
    ].filter(Boolean);

    const gapInfo = ext.audit.nearGapSummary || { count: 0, minM: 0, maxM: 0, suggestedBridgeM: 0 };
    const missingItems = [
      m.directGl > 0
        ? (isHi ? `<b>${m.directGl.toLocaleString()}</b> नोड्स पर सीधा GL नहीं था` : `<b>${m.directGl.toLocaleString()}</b> nodes lacked direct GL`)
        : (isHi ? 'सभी नोड्स पर सीधा GL मौजूद है' : 'All nodes have direct GL'),
      m.dia > 0 ? (isHi ? `<b>${m.dia.toLocaleString()}</b> पाइप्स पर Dia टेक्स्ट नहीं मिला` : `<b>${m.dia.toLocaleString()}</b> pipes lacked Dia text`) : null,
      m.sourcesMissing ? (isHi ? 'कोई Reservoir / OHT ब्लॉक नहीं मिला' : 'No Reservoir / OHT block found') : null,
      m.disconnectedComps > 0 ? (isHi ? `<b>${m.disconnectedComps + 1}</b> अलग-अलग सब-नेटवर्क${gapInfo.count > 0 ? ` (${gapInfo.count} गैप: ${gapInfo.minM}–${gapInfo.maxM}m)` : ''}` : `<b>${m.disconnectedComps + 1}</b> disconnected sub-networks${gapInfo.count > 0 ? ` (${gapInfo.count} gaps: ${gapInfo.minM}–${gapInfo.maxM}m)` : ''}`) : null,
      isHi ? 'Base Demand (L/s) CAD में नहीं होता (डिफ़ॉल्ट लागू)' : 'Base Demand (L/s) not in CAD (default applied)'
    ].filter(Boolean);

    const ilOnlyBanner = ext.audit.isIlOnly ? `
      <div class="dxf-il-warn">
        <strong>⚠️ ${isHi ? 'केवल Invert Level (IL) मिला — सड़क का Ground Level (GL) नहीं!' : 'Invert Level (IL) Only — No Road Ground Levels (GL) Found!'}</strong>
        <div>${isHi
          ? `इस ड्राइंग में <b>${s.glFromIl.toLocaleString()}</b> नोड्स पर सीवर IL है और केवल <b>${s.glFromDirectText}</b> पर GL। ग्रैविटी सीवर हेतु यह सही है; <b>पेयजल (Water) मोड</b> में सटीक प्रेशर हेतु लोड के बाद Tab ② से <b>📍 GL CSV</b> इम्पोर्ट करें।`
          : `This drawing has <b>${s.glFromIl.toLocaleString()}</b> sewer IL nodes and only <b>${s.glFromDirectText}</b> GL nodes. Suitable for Gravity Sewer; for accurate <b>Water Supply</b> pressures, import a Spot-Level CSV (<b>📍 GL CSV</b>) in Tab ② after loading.`}</div>
      </div>` : '';

    const bridgeButtons = m.disconnectedComps > 0 ? `
      <div class="dxf-heal-actions">
        ${gapInfo.count > 0 ? `<button type="button" id="dxfSafeBridgeBtn" class="dxf-preset-btn active" style="flex:1">🔗 ${isHi ? `केवल टूटे गैप जोड़ें (${gapInfo.suggestedBridgeM}m)` : `Connect Gaps Only (${gapInfo.suggestedBridgeM}m)`}</button>` : ''}
        <button type="button" id="dxfQuickRescueBtn" class="dxf-preset-btn rescue" style="flex:1">🚑 ${isHi ? 'पूरा रेस्क्यू मोड' : 'Full Rescue'}</button>
      </div>` : '';

    const scaleBanner = ext.audit.detectedScale ? `
      <div class="dxf-il-warn" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <span>📐 ${isHi
          ? `ड्राइंग 1:1 स्केल पर नहीं है (<b>×${ext.audit.detectedScale.ratio}</b> — संभवतः PDF-कन्वर्टेड DXF; ${ext.audit.detectedScale.samples} पाइप लेबल्स से जाँचा गया)`
          : `Non-1:1 CAD scale detected (<b>×${ext.audit.detectedScale.ratio}</b> — likely PDF-imported DXF; verified from ${ext.audit.detectedScale.samples} pipe labels)`}</span>
        <button type="button" id="dxfApplyScaleBtn" class="dxf-preset-btn active">${isHi ? `सही स्केल लागू करें (×${ext.audit.detectedScale.factor})` : `Apply True Scale (×${ext.audit.detectedScale.factor})`}</button>
      </div>` : '';

    previewTableBody.innerHTML = `
      <div class="dxf-audit-wrap">
        ${ilOnlyBanner}
        ${scaleBanner}
        <div class="dxf-audit-grid">
          <div class="dxf-audit-box found">
            <div class="dxf-audit-box-title">✓ ${t('dxfFoundTitle')}</div>
            <ul>${foundItems.map((x) => `<li>${x}</li>`).join('')}</ul>
          </div>
          <div class="dxf-audit-box missing">
            <div class="dxf-audit-box-title">⚠ ${t('dxfMissingTitle')}</div>
            <ul>${missingItems.map((x) => `<li>${x}</li>`).join('')}</ul>
            ${bridgeButtons}
          </div>
        </div>

        <div class="dxf-fixes-box">
          <div class="dxf-fixes-head">
            <span>🛠 ${t('dxfFixesTitle')}</span>
            <button type="button" id="dxfResetOptBtn" class="btn-ghost compact-btn">${t('dxfResetOptimal')}</button>
          </div>

          <label class="dxf-fix-row">
            <input type="checkbox" id="fixPipeInterp" ${cfg.usePipeInterp ? 'checked' : ''} />
            <span>${t('fixPipeInterp')}</span>
            <span class="dxf-fix-count">${s.glFromPipeInterp}</span>
          </label>

          <label class="dxf-fix-row">
            <input type="checkbox" id="fixIdw" ${cfg.useIdw ? 'checked' : ''} ${f.spotLevels === 0 ? 'disabled' : ''} />
            <span>${t('fixIdw')}</span>
            <span class="dxf-fix-count">${s.glFromIdw}</span>
          </label>

          ${f.il > 0 ? `
            <label class="dxf-fix-row">
              <input type="checkbox" id="fixIl" ${cfg.useIlFallback ? 'checked' : ''} />
              <span>${t('fixIl')}</span>
              <span class="dxf-fix-count">${s.glFromIl}</span>
            </label>
          ` : ''}

          <label class="dxf-fix-row">
            <input type="checkbox" id="fixDefGl" ${cfg.fillDefaultGl ? 'checked' : ''} />
            <span>${t('fixDefGl')}</span>
            <input type="number" step="0.5" id="fixDefGlVal" value="${cfg.defaultGlValue}" />
            <span class="dxf-fix-count">${s.glFromDefault + s.glMissing}</span>
          </label>

          ${ext.components.length > 1 ? `
            <label class="dxf-fix-row">
              <input type="checkbox" id="fixLargestComp" ${cfg.keepLargestComp ? 'checked' : ''} />
              <span>${t('fixLargestComp')} (#1: ${ext.components[0].nodeCount} N)</span>
            </label>
          ` : ''}

          ${m.sourcesMissing ? `
            <label class="dxf-fix-row">
              <input type="checkbox" id="fixAutoSource" ${cfg.autoAssignSource ? 'checked' : ''} />
              <span>${t('fixAutoSource')}</span>
            </label>
          ` : ''}

          <label class="dxf-fix-row">
            <input type="checkbox" id="fixHighlightGl" ${cfg.highlightEstimatedGl ? 'checked' : ''} />
            <span>${t('fixHighlightGl')}</span>
          </label>

          <div class="dxf-naming-box">
            <div class="dxf-naming-title">🏷 ${t('dxfNamingTitle')}</div>
            <div class="dxf-naming-grid">
              <label>
                <span>${t('junctionPrefix')}</span>
                <select id="fixNodePrefix">
                  <option value="keep" ${(cfg.nodePrefixMode || 'keep') === 'keep' ? 'selected' : ''}>${t('keepCadNames')}</option>
                  <option value="JN-" ${cfg.nodePrefixMode === 'JN-' ? 'selected' : ''}>JN- (JN-1, JN-2...)</option>
                  <option value="J-" ${cfg.nodePrefixMode === 'J-' ? 'selected' : ''}>J- (J-1, J-2...)</option>
                  <option value="MH-" ${cfg.nodePrefixMode === 'MH-' ? 'selected' : ''}>MH- (MH-1, MH-2...)</option>
                  <option value="M-" ${cfg.nodePrefixMode === 'M-' ? 'selected' : ''}>M- (M-1, M-2...)</option>
                  <option value="custom" ${cfg.nodePrefixMode === 'custom' ? 'selected' : ''}>${t('customPrefix')}</option>
                </select>
                ${cfg.nodePrefixMode === 'custom' ? `<input type="text" id="fixNodeCustomPrefix" value="${escapeHtml(cfg.nodeCustomPrefix || 'JN-')}" placeholder="JN-" />` : ''}
              </label>
              <label>
                <span>${t('pipePrefix')}</span>
                <select id="fixPipePrefix">
                  <option value="keep" ${(cfg.pipePrefixMode || 'keep') === 'keep' ? 'selected' : ''}>${t('keepCadNames')}</option>
                  <option value="P-" ${cfg.pipePrefixMode === 'P-' ? 'selected' : ''}>P- (P-1, P-2...)</option>
                  <option value="CO-" ${cfg.pipePrefixMode === 'CO-' ? 'selected' : ''}>CO- (CO-1, CO-2...)</option>
                  <option value="L-" ${cfg.pipePrefixMode === 'L-' ? 'selected' : ''}>L- (L-1, L-2...)</option>
                  <option value="custom" ${cfg.pipePrefixMode === 'custom' ? 'selected' : ''}>${t('customPrefix')}</option>
                </select>
                ${cfg.pipePrefixMode === 'custom' ? `<input type="text" id="fixPipeCustomPrefix" value="${escapeHtml(cfg.pipeCustomPrefix || 'P-')}" placeholder="P-" />` : ''}
              </label>
              <label class="dxf-start-num-lbl">
                <span>${t('startNumber')}</span>
                <input type="number" id="fixRenameStart" min="1" step="1" value="${cfg.renameStartNum || 1}" />
              </label>
              <label>
                <span>${t('pipeMaterial')}</span>
                <select id="fixPipeMaterial">
                  <option value="auto" ${(cfg.defaultMaterialMode || 'auto') === 'auto' ? 'selected' : ''}>Auto (≤200 HDPE / &gt;200 DI)</option>
                  <option value="DI" ${cfg.defaultMaterialMode === 'DI' ? 'selected' : ''}>DI</option>
                  <option value="HDPE" ${cfg.defaultMaterialMode === 'HDPE' ? 'selected' : ''}>HDPE</option>
                  <option value="PVC" ${cfg.defaultMaterialMode === 'PVC' ? 'selected' : ''}>PVC</option>
                  <option value="uPVC" ${cfg.defaultMaterialMode === 'uPVC' ? 'selected' : ''}>uPVC</option>
                  <option value="CI" ${cfg.defaultMaterialMode === 'CI' ? 'selected' : ''}>CI</option>
                  <option value="GI" ${cfg.defaultMaterialMode === 'GI' ? 'selected' : ''}>GI</option>
                  <option value="MS" ${cfg.defaultMaterialMode === 'MS' ? 'selected' : ''}>MS</option>
                  <option value="RCC" ${cfg.defaultMaterialMode === 'RCC' ? 'selected' : ''}>RCC</option>
                  <option value="SW" ${cfg.defaultMaterialMode === 'SW' ? 'selected' : ''}>SW</option>
                </select>
              </label>
            </div>
          </div>
        </div>

        <div class="dxf-mini-legend">
          <span><i class="dxf-mini-dot" style="background:#16a34a"></i>${t('legGlDirect')}</span>
          <span><i class="dxf-mini-dot" style="background:#0284c7"></i>${t('legGlPipe')}</span>
          <span><i class="dxf-mini-dot" style="background:#f59e0b"></i>${t('legGlIdw')}</span>
          <span><i class="dxf-mini-dot" style="background:#dc2626"></i>${t('legGlMissing')}</span>
        </div>
      </div>
    `;

    const bind = (id, handler) => {
      const el = previewTableBody.querySelector('#' + id);
      if (el) el.addEventListener('change', handler);
    };

    const reapply = (patch, resetZoom = false) => {
      const next = Object.assign({}, ext.finalizeChoices, patch);
      window.WaterLiteDXF.applyFinalizeOptions(ext, next);
      if (patch.keepLargestComp !== undefined) {
        dxfState.compIndex = patch.keepLargestComp ? 1 : 0;
        resetZoom = true;
      }
      renderPreviewStep(resetZoom);
    };

    bind('fixPipeInterp', (e) => reapply({ usePipeInterp: e.target.checked }));
    bind('fixIdw', (e) => reapply({ useIdw: e.target.checked }));
    bind('fixIl', (e) => reapply({ useIlFallback: e.target.checked }));
    bind('fixDefGl', (e) => reapply({ fillDefaultGl: e.target.checked }));
    bind('fixDefGlVal', (e) => reapply({ defaultGlValue: parseFloat(e.target.value) || 100 }));
    bind('fixLargestComp', (e) => reapply({ keepLargestComp: e.target.checked }, true));
    bind('fixAutoSource', (e) => reapply({ autoAssignSource: e.target.checked }));
    bind('fixHighlightGl', (e) => { ext.finalizeChoices.highlightEstimatedGl = e.target.checked; });
    bind('fixNodePrefix', (e) => reapply({ nodePrefixMode: e.target.value }));
    bind('fixNodeCustomPrefix', (e) => reapply({ nodeCustomPrefix: e.target.value || 'JN-' }));
    bind('fixPipePrefix', (e) => reapply({ pipePrefixMode: e.target.value }));
    bind('fixPipeCustomPrefix', (e) => reapply({ pipeCustomPrefix: e.target.value || 'P-' }));
    bind('fixRenameStart', (e) => reapply({ renameStartNum: Math.max(1, parseInt(e.target.value, 10) || 1) }));
    bind('fixPipeMaterial', (e) => reapply({ defaultMaterialMode: e.target.value || 'auto' }));

    const applyScaleBtn = previewTableBody.querySelector('#dxfApplyScaleBtn');
    if (applyScaleBtn && ext.audit && ext.audit.detectedScale) {
      applyScaleBtn.addEventListener('click', () => {
        const fac = ext.audit.detectedScale.factor;
        let opt = Array.from(scaleSelect.options).find((o) => Math.abs(parseFloat(o.value) - fac) < 1e-3);
        if (!opt) {
          opt = document.createElement('option');
          opt.value = String(fac);
          opt.textContent = `${fac} (Auto-Detected PDF Scale)`;
          scaleSelect.appendChild(opt);
        }
        scaleSelect.value = opt.value;
        runBuild();
      });
    }

    const safeBridgeBtn = previewTableBody.querySelector('#dxfSafeBridgeBtn');
    if (safeBridgeBtn) {
      safeBridgeBtn.addEventListener('click', () => {
        const sug = (ext.audit && ext.audit.nearGapSummary && ext.audit.nearGapSummary.suggestedBridgeM) || 15;
        islandBridgeInput.value = String(sug);
        runBuild();
      });
    }

    const quickRescueBtn = previewTableBody.querySelector('#dxfQuickRescueBtn');
    if (quickRescueBtn) {
      quickRescueBtn.addEventListener('click', () => {
        applyHealPreset('rescue');
        runBuild();
      });
    }

    const resetBtn = previewTableBody.querySelector('#dxfResetOptBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        window.WaterLiteDXF.applyFinalizeOptions(ext, ext.recommended);
        dxfState.compIndex = ext.recommended.keepLargestComp ? 1 : 0;
        renderPreviewStep(true);
      });
    }
  }

  function applyHealPreset(mode) {
    const isRescue = mode === 'rescue';
    presetStdBtn.classList.toggle('active', !isRescue);
    presetRescueBtn.classList.toggle('active', isRescue);
    if (isRescue) {
      snapInput.value = '0.8';
      gapBridgeInput.value = '4.0';
      islandBridgeInput.value = '15.0';
      splitTChk.checked = true;
      splitXChk.checked = true;
      clipOutChk.checked = true;
      trimDangleChk.checked = true;
      explodeBlocksChk.checked = true;
      filterBoxesChk.checked = true;
      mergeFragChk.checked = true;
      scanAllTextChk.checked = true;
      rescueHint.textContent = t('dxfRescueActiveHint');
    } else {
      snapInput.value = '0.5';
      gapBridgeInput.value = '0';
      islandBridgeInput.value = '0';
      splitTChk.checked = true;
      splitXChk.checked = false;
      clipOutChk.checked = true;
      trimDangleChk.checked = false;
      explodeBlocksChk.checked = false;
      filterBoxesChk.checked = false;
      mergeFragChk.checked = false;
      scanAllTextChk.checked = true;
      rescueHint.textContent = '';
    }
  }

  function handleDxfFile(file) {
    if (!file) return;
    dxfState.fileName = file.name;
    dxfState.fileSizeMb = file.size / (1024 * 1024);
    fileMeta.textContent = `Parsing ${file.name} (${dxfState.fileSizeMb.toFixed(2)} MB)...`;

    const reader = new FileReader();
    reader.onload = async () => {
      if (window.WL && window.WL.UI) window.WL.UI.showBusy(`${file.name} पढ़ा जा रहा है…`, `${dxfState.fileSizeMb.toFixed(2)} MB DXF लेयर्स व टेक्स्ट पार्स हो रहे हैं`);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 24)));
      try {
        const t0 = performance.now();
        const parsed = window.WaterLiteCompute
          ? await window.WaterLiteCompute.parseDxfAsync(reader.result)
          : window.WaterLiteDXF.parseDXF(reader.result);
        const ms = Math.round(performance.now() - t0);
        dxfState.parsed = parsed;
        dxfState.extracted = null;
        dxfState.selectedColors.clear();

        scaleSelect.value = String(parsed.suggestedScale || 1);
        const meta = parsed.meta || {};
        const extraMeta = [
          meta.splineCount > 0 ? `${meta.splineCount} splines` : null,
          meta.blockLinesTotal > 0 ? `${meta.blockLinesTotal.toLocaleString()} block-lines` : null
        ].filter(Boolean).join(' • ');
        fileMeta.textContent = `${file.name} (${dxfState.fileSizeMb.toFixed(2)} MB) • ${parsed.layers.length} layers • ${parsed.raw.lines.length.toLocaleString()} lines • ${parsed.raw.texts.length.toLocaleString()} texts${extraMeta ? ' • ' + extraMeta : ''} (${ms} ms)`;

        // Suggest Messy DXF Rescue automatically if single-layer messy CAD or block-trapped CAD detected!
        if (meta.isMessySingleLayer || (meta.blockLinesTotal > 20 && parsed.raw.lines.length < 20)) {
          applyHealPreset('rescue');
        } else {
          applyHealPreset('std');
        }

        step2.classList.add('hidden');
        step1.classList.remove('hidden');
        step1Split.classList.remove('expanded');
        renderLayerTable();
        refreshLayerPreviewData(true);
      } catch (err) {
        fileMeta.textContent = 'Error parsing DXF: ' + err.message;
      } finally {
        if (window.WL && window.WL.UI) window.WL.UI.hideBusy();
      }
    };
    reader.readAsText(file, 'ISO-8859-1');
  }

  // --- Wire Events ---
  presetStdBtn.addEventListener('click', () => applyHealPreset('std'));
  presetRescueBtn.addEventListener('click', () => applyHealPreset('rescue'));
  if (openBtn) openBtn.addEventListener('click', openModal);
  closeBtn.addEventListener('click', closeModal);
  cancelBtn1.addEventListener('click', closeModal);
  chooseFileBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    if (e.target.files[0]) handleDxfFile(e.target.files[0]);
    e.target.value = '';
  });

  layerSearch.addEventListener('input', renderLayerTable);
  clipOutChk.addEventListener('change', () => refreshLayerPreviewData(true));
  buildBtn.addEventListener('click', runBuild);
  backBtn.addEventListener('click', () => {
    step2.classList.add('hidden');
    step1.classList.remove('hidden');
    setTimeout(() => layerMap.draw(), 20);
  });

  compSelect.addEventListener('change', () => {
    dxfState.compIndex = parseInt(compSelect.value, 10) || 0;
    if (dxfState.extracted) dxfState.extracted.finalizeChoices.keepLargestComp = dxfState.compIndex === 1;
    updateStep2MapBounds(true);
    renderPreviewTable();
  });

  document.querySelectorAll('.dxf-ptab').forEach((btn) => {
    btn.addEventListener('click', () => {
      dxfState.previewTab = btn.dataset.ptab;
      document.querySelectorAll('.dxf-ptab').forEach((b) => b.classList.toggle('active', b === btn));
      renderPreviewTable();
    });
  });

  document.getElementById('dxfExportNodesBtn').addEventListener('click', () => {
    if (!dxfState.extracted) return;
    const csv = window.WaterLiteDXF.exportNodesCSV(dxfState.extracted, dxfState.compIndex);
    const base = dxfState.fileName.replace(/\.dxf$/i, '') || 'dxf-network';
    downloadFile(csv, `${base}-nodes.csv`, 'text/csv');
  });

  document.getElementById('dxfExportNetBtn').addEventListener('click', () => {
    if (!dxfState.extracted) return;
    const csv = window.WaterLiteDXF.exportNetworkCSV(dxfState.extracted, dxfState.compIndex);
    const base = dxfState.fileName.replace(/\.dxf$/i, '') || 'dxf-network';
    downloadFile(csv, `${base}-network.csv`, 'text/csv');
  });

  document.getElementById('dxfExportJsonBtn').addEventListener('click', () => {
    if (!dxfState.extracted) return;
    const comp = dxfState.compIndex;
    const payload = {
      sourceFile: dxfState.fileName,
      audit: dxfState.extracted.audit,
      finalizeChoices: dxfState.extracted.finalizeChoices,
      stats: dxfState.extracted.stats,
      nodes: comp > 0 ? dxfState.extracted.nodes.filter((n) => n.component === comp) : dxfState.extracted.nodes,
      links: (comp > 0 ? dxfState.extracted.links.filter((l) => l.component === comp) : dxfState.extracted.links).map((l) => ({
        id: l.id, label: l.label, from: l.from, to: l.to, length: l.length, geomLength: l.geomLength,
        textLength: l.textLength, diameter: l.diameter, material: l.material, roughness: l.roughness,
        slope: l.slope, layer: l.layer, component: l.component, vertices: l.pts
      }))
    };
    const base = dxfState.fileName.replace(/\.dxf$/i, '') || 'dxf-network';
    downloadFile(JSON.stringify(payload, null, 2), `${base}-topology.json`, 'application/json');
  });

  document.getElementById('dxfLoadBtn').addEventListener('click', () => {
    if (!dxfState.extracted || !window.WaterLiteApp) return;
    const runLoad = () => {
      const cfg = dxfState.extracted.finalizeChoices;
      const conv = window.WaterLiteDXF.toWaterLiteNetwork(dxfState.extracted, {
        name: dxfState.fileName.replace(/\.dxf$/i, ''),
        componentIndex: dxfState.compIndex,
        maxNodes: 50000,
        autoAssignSource: cfg.autoAssignSource
      });
      if (conv.truncated) {
        alert('Network exceeds 50,000 nodes. Loaded first 50,000 nodes onto canvas (use Nodes/Network CSV or JSON export for 100%).');
      }
      closeModal();
      window.WaterLiteApp.loadExternalNetwork(conv.network, {
        highlightEstimatedGl: cfg.highlightEstimatedGl
      });
    };
    if (window.WL && window.WL.UI) window.WL.UI.withBusy('कैनवास पर नया DXF नेटवर्क लोड हो रहा है…', runLoad);
    else runLoad();
  });

  function redrawActivePreviewMap() {
    if (modal.classList.contains('hidden')) return;
    if (!step1.classList.contains('hidden') && dxfState.parsed) layerMap.draw();
    if (!step2.classList.contains('hidden') && dxfState.extracted) netMap.draw();
  }

  maxBtn.addEventListener('click', () => {
    modalCard.classList.toggle('maximized');
    setTimeout(redrawActivePreviewMap, 20);
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => redrawActivePreviewMap());
    ro.observe(modalCard);
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
  });

  window.addEventListener('resize', redrawActivePreviewMap);
  window.WL = window.WL || {};
  window.WL.DxfStudio = { open: openModal, close: closeModal };
})();
