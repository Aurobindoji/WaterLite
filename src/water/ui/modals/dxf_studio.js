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
    isPdf: false,
    pdfBuffer: null,
    pdfPageIndex: 0,
    parsed: null,
    extracted: null,
    selectedColors: new Set(),
    compIndex: 0,
    previewTab: 'qa',
    calibMode: false,
    calibPt1: null,
    calibHover: null,
    similarMode: false,
    similarMatch: null,
    similarUndoStack: [],
    scalePick: null,   // two-point scale of the network map: { pts: [{x, y, label}], hover, drawn }
    focusAt: null      // place of the review list shown on the network map: { x, y }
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
  const universalWrap = document.getElementById('dxfUniversalWrap');
  const useUniversalChk = document.getElementById('dxfUseUniversalChk');
  const universalLbl = document.getElementById('dxfUniversalLbl');
  const openQaBtn = document.getElementById('dxfOpenQaBtn');
  const exportEpanetBtn = document.getElementById('dxfExportEpanetBtn');
  const exportSwmmBtn = document.getElementById('dxfExportSwmmBtn');
  const exportCleanDxfBtn = document.getElementById('dxfExportCleanDxfBtn');
  const pdfPageWrap = document.getElementById('dxfPdfPageWrap');
  const pdfPageSelect = document.getElementById('dxfPdfPageSelect');
  const scannedBanner = document.getElementById('dxfScannedBanner');
  const scannedMsg = document.getElementById('dxfScannedMsg');
  const loadUnderlayBtn = document.getElementById('dxfLoadUnderlayBtn');
  const lCalibBtn = document.getElementById('dxfLCalibBtn');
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
    return (window.WL && window.WL.Spatial)
      ? window.WL.Spatial.escHtml(s)
      : String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function downloadFile(content, filename, mime, warn) {
    if (window.WL && window.WL.UI && typeof window.WL.UI.downloadText === 'function') {
      window.WL.UI.downloadText(content, filename, mime, warn);
      return;
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** What the EPANET file of the drawing still lacks, in the language of the app. */
  function inpWarning() {
    const isHi = document.documentElement.lang === 'hi', notes = window.WaterLiteUniversal.inpNotes(dxfState.extracted, dxfState.compIndex);
    return `${isHi ? 'EPANET फ़ाइल अधूरी है' : 'The EPANET file is not a finished model'}: ${notes.map((n) => (isHi ? n.hi : n.en)).join('; ')}`;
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

    map.screenToWorld = function (sx, sy) {
      const b = map.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const s = Math.max(map.baseScale * map.zoom, 1e-9);
      return {
        x: cx + (sx - map.W / 2 - map.panX) / s,
        y: cy - (sy - map.H / 2 - map.panY) / s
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
      if (opts.onCanvasClick && opts.onCanvasClick(e, map) === true) return;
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

  function setCustomScaleValue(factor, label) {
    const valStr = String(Number(factor.toFixed(5)));
    let opt = Array.from(scaleSelect.options).find((o) => Math.abs(parseFloat(o.value) - factor) < 1e-4);
    if (!opt) {
      opt = document.createElement('option');
      opt.value = valStr;
      opt.textContent = label || `${valStr} (Calibrated)`;
      scaleSelect.appendChild(opt);
    }
    scaleSelect.value = opt.value;
  }

  function exitCalibMode() {
    dxfState.calibMode = false;
    dxfState.calibPt1 = null;
    dxfState.calibHover = null;
    if (lCalibBtn) lCalibBtn.classList.remove('active');
    if (layerMap && layerMap.canvas) layerMap.canvas.classList.remove('dxf-calib-cursor');
    if (dxfState.parsed) layerMap.draw();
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
    renderFn: drawStep1LayerPreview,
    onCanvasClick: (e, map) => {
      if (!dxfState.calibMode || e.button !== 0) return false;
      const rect = map.canvas.getBoundingClientRect();
      const wp = map.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const isHi = document.documentElement.lang === 'hi';
      if (!dxfState.calibPt1) {
        dxfState.calibPt1 = wp;
        layerPreviewMeta.textContent = isHi
          ? '📏 बिंदु 1 सेट — अब बिंदु 2 पर क्लिक करें (ज्ञात दूरी का दूसरा छोर)'
          : '📏 Point 1 set — now click Point 2 (end of known distance)';
        map.draw();
        return true;
      }
      const rawDist = Math.hypot(wp.x - dxfState.calibPt1.x, wp.y - dxfState.calibPt1.y);
      if (rawDist < 1e-4) return true;
      const curScale = parseFloat(scaleSelect.value) || 1.0;
      const curM = (rawDist * curScale).toFixed(2);
      const ans = prompt(
        isHi
          ? `इन दोनों बिंदुओं के बीच की वास्तविक दूरी (मीटर में) दर्ज करें:\n(वर्तमान माप: ${curM} m)`
          : `Enter true real-world distance between these 2 points (in meters):\n(Current measurement: ${curM} m)`,
        curM
      );
      exitCalibMode();
      const trueM = parseFloat(ans);
      if (Number.isFinite(trueM) && trueM > 0) {
        const newFactor = trueM / rawDist;
        setCustomScaleValue(newFactor, `${Number(newFactor.toFixed(4))} (2-Pt Calibrated)`);
        layerPreviewMeta.textContent = isHi
          ? `✅ 2-Point स्केल सेट: ×${Number(newFactor.toFixed(4))} (${trueM} m सत्यापित)`
          : `✅ 2-Point Scale set: ×${Number(newFactor.toFixed(4))} (${trueM} m calibrated)`;
      }
      return true;
    }
  });

  if (layerMap && layerMap.canvas) {
    layerMap.canvas.addEventListener('mousemove', (e) => {
      if (!dxfState.calibMode || !dxfState.calibPt1) return;
      const rect = layerMap.canvas.getBoundingClientRect();
      dxfState.calibHover = layerMap.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      layerMap.draw();
    });
  }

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

      const hex = ln.rgbHex || (ln.color && ln.color !== 256 ? window.WaterLiteDXF.aciToHex(ln.color) : '#0284c7');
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

    // 2-Point Scale Calibration live rubber-band overlay
    if (dxfState.calibMode && dxfState.calibPt1) {
      const s1 = map.worldToScreen(dxfState.calibPt1.x, dxfState.calibPt1.y);
      ctx.save();
      ctx.fillStyle = '#dc2626';
      ctx.beginPath(); ctx.arc(s1.x, s1.y, 5, 0, Math.PI * 2); ctx.fill();
      if (dxfState.calibHover) {
        const s2 = map.worldToScreen(dxfState.calibHover.x, dxfState.calibHover.y);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(s2.x, s2.y, 4, 0, Math.PI * 2); ctx.fill();
        const curDist = Math.hypot(dxfState.calibHover.x - dxfState.calibPt1.x, dxfState.calibHover.y - dxfState.calibPt1.y) * (parseFloat(scaleSelect.value) || 1);
        const lbl = `${curDist.toFixed(1)} m`;
        ctx.font = 'bold 11px Segoe UI';
        const tw = ctx.measureText(lbl).width + 8;
        const mx = (s1.x + s2.x) * 0.5, my = (s1.y + s2.y) * 0.5;
        ctx.fillStyle = '#0f172a'; ctx.fillRect(mx - tw / 2, my - 16, tw, 15);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.fillText(lbl, mx, my - 5);
      }
      ctx.restore();
    }
  }

  // --- Step 2 Interactive Network Preview Renderer + Similar-Cluster Bulk Cleanup ---
  const similarBtn = document.getElementById('dxfPSimilarBtn');
  const similarBar = document.getElementById('dxfSimilarBar');
  const similarMsg = document.getElementById('dxfSimilarMsg');
  const similarDelBtn = document.getElementById('dxfSimilarDelBtn');
  const similarUndoBtn = document.getElementById('dxfSimilarUndoBtn');
  const similarCancelBtn = document.getElementById('dxfSimilarCancelBtn');

  function updateSimilarBar() {
    if (!similarBar) return;
    const active = dxfState.similarMode;
    if (similarBtn) similarBtn.classList.toggle('active', active);
    const cv = document.getElementById('dxfPreviewCanvas');
    if (cv) cv.classList.toggle('dxf-calib-cursor', active);
    similarBar.classList.toggle('hidden', !active && dxfState.similarUndoStack.length === 0);
    if (similarUndoBtn) similarUndoBtn.classList.toggle('hidden', dxfState.similarUndoStack.length === 0);

    const m = dxfState.similarMatch;
    if (active && m && m.ok) {
      const protTxt = m.protectedMatches.length > 0
        ? ` • 🛡 ${m.protectedMatches.length} नाला/क्रॉसिंग सुरक्षित`
        : '';
      similarMsg.textContent = `🎯 ${m.matches.length} एक जैसे गुच्छे मिले (${m.totalDeleteNodes} नोड, ${m.totalDeleteLinks} पाइप)${protTxt}`;
      if (similarDelBtn) {
        similarDelBtn.textContent = `🗑 सभी ${m.matches.length} हटाएँ`;
        similarDelBtn.classList.toggle('hidden', m.totalDeleteLinks === 0 && m.totalDeleteNodes === 0);
      }
    } else if (active) {
      similarMsg.textContent = '🎯 किसी एक अनचाहे चिह्न (हैंडपंप / भवन / मंदिर / तालाब) पर क्लिक करें • पैन के लिए Shift+ड्रैग या स्क्रॉल करें';
      if (similarDelBtn) similarDelBtn.classList.add('hidden');
    } else {
      similarMsg.textContent = `✔ अनचाहे गुच्छे हटाए गए (${dxfState.similarUndoStack.length} Undo उपलब्ध)`;
      if (similarDelBtn) similarDelBtn.classList.add('hidden');
    }
  }

  function exitSimilarMode() {
    dxfState.similarMode = false;
    dxfState.similarMatch = null;
    updateSimilarBar();
    if (netMap) netMap.draw();
  }

  function handleStep2SimilarPick(e, map) {
    if (!dxfState.similarMode || !dxfState.extracted || e.button !== 0 || e.shiftKey) return false;
    const ext = dxfState.extracted;
    const rect = map.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const comp = dxfState.compIndex;
    const nodes = comp > 0 ? ext.nodes.filter((n) => n.component === comp) : ext.nodes;
    let bestNode = null, bestPx = 16;
    for (let i = 0; i < nodes.length; i++) {
      const sp = map.worldToScreen(nodes[i].x, nodes[i].y);
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d < bestPx) { bestPx = d; bestNode = nodes[i]; }
    }
    if (!bestNode) {
      similarMsg.textContent = '⚠ कोई चिह्न नहीं मिला — थोड़ा ज़ूम करके किसी अनचाहे गुच्छे (हैंडपंप/भवन/तालाब) पर क्लिक करें';
      return true;
    }
    const res = window.WaterLiteDXF.findSimilarClusters(ext, bestNode.id, { tolerance: 0.34 });
    if (!res || !res.ok) {
      dxfState.similarMatch = null;
      similarMsg.textContent = '⚠ यह मुख्य नेटवर्क है (छोटा चिह्न नहीं) — केवल भवन/हैंडपंप/मंदिर/तालाब पर क्लिक करें';
      if (similarDelBtn) similarDelBtn.classList.add('hidden');
      map.draw();
      return true;
    }
    dxfState.similarMatch = res;
    updateSimilarBar();
    map.draw();
    return true;
  }

  // --- Review list: show one place on the network map ---
  function focusNetMap(x, y) {
    const ext = dxfState.extracted;
    if (!ext || !Number.isFinite(x) || !Number.isFinite(y)) return;
    dxfState.focusAt = { x, y };
    if (dxfState.compIndex > 0) {
      dxfState.compIndex = 0;
      compSelect.value = '0';
    }
    updateStep2MapBounds(false);
    // About eight pipes across, whatever the size of the drawing
    const lens = ext.links.map((l) => l.geomLength || 0).filter((v) => v > 0).sort((a, b) => a - b);
    const width = 8 * (lens[lens.length >> 1] || 50);
    netMap.zoom = Math.min(Math.max(Math.min(netMap.W, netMap.H) / width / netMap.baseScale, 1), 60);
    const b = netMap.bounds, s = netMap.baseScale * netMap.zoom;
    netMap.panX = -(x - (b.minX + b.maxX) / 2) * s;
    netMap.panY = (y - (b.minY + b.maxY) / 2) * s;
    netMap.draw();
  }

  // --- Two-point scale on the network map (drawings without printed lengths) ---
  const scaleBar = document.getElementById('dxfScaleBar');
  const scaleMsg = document.getElementById('dxfScaleMsg');
  const scaleInput = document.getElementById('dxfScaleMeters');
  const scaleApplyBtn = document.getElementById('dxfScaleApplyBtn');
  const scalePickBtn = document.getElementById('dxfPScaleBtn');

  function updateScaleBar() {
    const pick = dxfState.scalePick;
    const isHi = document.documentElement.lang === 'hi';
    scaleBar.classList.toggle('hidden', !pick);
    scalePickBtn.classList.toggle('active', Boolean(pick));
    netMap.canvas.classList.toggle('dxf-calib-cursor', Boolean(pick) || dxfState.similarMode);
    const ready = Boolean(pick && pick.pts.length === 2);
    scaleInput.classList.toggle('hidden', !ready);
    scaleApplyBtn.classList.toggle('hidden', !ready);
    if (!pick) return;
    const names = pick.pts.map((p, i) => p.label || (isHi ? `बिंदु ${i + 1}` : `point ${i + 1}`));
    if (ready) {
      scaleMsg.textContent = isHi
        ? `📏 ${names[0]} से ${names[1]} की असली सीधी दूरी (मीटर):`
        : `📏 Real straight distance from ${names[0]} to ${names[1]} (metres):`;
    } else if (pick.pts.length === 1) {
      scaleMsg.textContent = isHi ? `📏 ${names[0]} चुना गया। अब दूसरे बिंदु पर क्लिक करें।` : `📏 ${names[0]} picked. Now click the second point.`;
    } else {
      scaleMsg.textContent = isHi
        ? '📏 पहले बिंदु पर क्लिक करें। बिंदु जितने दूर होंगे, स्केल उतना सही होगा। नक्शा खिसकाने के लिए Shift दबाकर खींचें।'
        : '📏 Click the first point. The farther apart the two are, the better the scale. Hold Shift and drag to move the map.';
    }
  }

  function startScalePick() {
    if (!dxfState.extracted || !dxfState.extracted.certification) return;
    if (dxfState.similarMode) exitSimilarMode();
    dxfState.scalePick = { pts: [], hover: null, drawn: 0 };
    scaleInput.value = '';
    updateScaleBar();
    netMap.draw();
  }

  function exitScalePick() {
    if (!dxfState.scalePick) return;
    dxfState.scalePick = null;
    updateScaleBar();
    netMap.draw();
  }

  /** The junction within 14 px of the mouse, or the bare place. */
  function scalePointAt(e, map) {
    const rect = map.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    let best = null, bestPx = 14;
    dxfState.extracted.nodes.forEach((n) => {
      const sp = map.worldToScreen(n.x, n.y);
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d < bestPx) { bestPx = d; best = n; }
    });
    return best ? { x: best.x, y: best.y, label: best.label } : Object.assign(map.screenToWorld(sx, sy), { label: '' });
  }

  function handleScalePick(e, map) {
    const pick = dxfState.scalePick;
    if (!pick || !dxfState.extracted || e.button !== 0 || e.shiftKey) return false;
    const p = scalePointAt(e, map);
    if (pick.pts.length === 2) pick.pts = [];
    if (pick.pts.length === 1 && Math.hypot(p.x - pick.pts[0].x, p.y - pick.pts[0].y) < 1e-6) return true;
    pick.pts.push(p);
    if (pick.pts.length === 2) {
      pick.drawn = Math.hypot(pick.pts[1].x - pick.pts[0].x, pick.pts[1].y - pick.pts[0].y);
      scaleInput.value = '';
      setTimeout(() => scaleInput.focus(), 0);
    }
    updateScaleBar();
    map.draw();
    return true;
  }

  function applyScalePick() {
    const pick = dxfState.scalePick, ext = dxfState.extracted;
    if (!pick || !ext || pick.pts.length !== 2) return;
    const isHi = document.documentElement.lang === 'hi';
    const metres = parseFloat(scaleInput.value);
    const f = window.WaterLiteUniversal.setScaleFromTwoPoints(ext, pick.drawn, metres);
    if (!f) {
      if (window.WL && window.WL.UI) window.WL.UI.toast(isHi ? '⚠ दूरी 0 से बड़ी संख्या में लिखें' : '⚠ Enter a distance greater than 0', 4000);
      scaleInput.focus();
      return;
    }
    // Undo steps and marks of the map hold the old size
    dxfState.similarUndoStack = [];
    dxfState.similarMatch = null;
    dxfState.focusAt = null;
    dxfState.scalePick = null;
    window.WaterLiteDXF.applyFinalizeOptions(ext, ext.finalizeChoices || {});
    updateSimilarBar();
    updateScaleBar();
    showUniversalMeta(ext);
    renderPreviewStep(true);
    if (window.WL && window.WL.UI) {
      const km = (ext.stats.totalLengthM / 1000).toFixed(2);
      window.WL.UI.toast(isHi ? `📏 स्केल तय हुआ। पाइप की कुल लंबाई अब ${km} km है।` : `📏 Scale set. Total pipe length is now ${km} km.`, 5000);
    }
  }

  function drawMapMarks(map) {
    const ctx = map.ctx;
    ctx.save();
    if (dxfState.focusAt) {
      const p = map.worldToScreen(dxfState.focusAt.x, dxfState.focusAt.y);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 14, 0, Math.PI * 2); ctx.stroke();
    }
    const pick = dxfState.scalePick;
    if (pick && pick.pts.length > 0) {
      const ends = pick.pts.concat(pick.pts.length === 1 && pick.hover ? [pick.hover] : []).map((q) => map.worldToScreen(q.x, q.y));
      ctx.strokeStyle = ctx.fillStyle = '#dc2626';
      ctx.lineWidth = 2;
      if (ends.length === 2) {
        ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(ends[0].x, ends[0].y); ctx.lineTo(ends[1].x, ends[1].y); ctx.stroke();
      }
      ends.forEach((q) => { ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fill(); });
    }
    ctx.restore();
  }

  const netMap = createInteractiveMap({
    canvasId: 'dxfPreviewCanvas',
    zoomValId: 'dxfPZoomVal',
    zoomInId: 'dxfPZoomIn',
    zoomOutId: 'dxfPZoomOut',
    fitId: 'dxfPFit',
    expandId: 'dxfPExpand',
    splitEl: step2Split,
    onCanvasClick: (e, map) => handleScalePick(e, map) || handleStep2SimilarPick(e, map),
    renderFn: (map) => { drawStep2NetPreview(map); drawMapMarks(map); }
  });

  scalePickBtn.addEventListener('click', () => (dxfState.scalePick ? exitScalePick() : startScalePick()));
  scaleApplyBtn.addEventListener('click', applyScalePick);
  scaleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyScalePick(); } });
  document.getElementById('dxfScaleCancelBtn').addEventListener('click', exitScalePick);
  netMap.canvas.addEventListener('mousemove', (e) => {
    const pick = dxfState.scalePick;
    if (!pick || pick.pts.length !== 1 || !dxfState.extracted) return;
    pick.hover = scalePointAt(e, netMap);
    netMap.draw();
  });

  if (similarBtn) {
    similarBtn.addEventListener('click', () => {
      exitScalePick();
      dxfState.similarMode = !dxfState.similarMode;
      if (!dxfState.similarMode) dxfState.similarMatch = null;
      updateSimilarBar();
      netMap.draw();
    });
  }
  if (similarCancelBtn) {
    similarCancelBtn.addEventListener('click', () => {
      dxfState.similarMode = false;
      dxfState.similarMatch = null;
      if (similarBar) similarBar.classList.add('hidden');
      if (similarBtn) similarBtn.classList.remove('active');
      const cv = document.getElementById('dxfPreviewCanvas');
      if (cv) cv.classList.remove('dxf-calib-cursor');
      netMap.draw();
    });
  }
  if (similarDelBtn) {
    similarDelBtn.addEventListener('click', () => {
      const ext = dxfState.extracted;
      const m = dxfState.similarMatch;
      if (!ext || !m || !m.ok) return;
      const snap = window.WaterLiteDXF.deleteClustersFromExtracted(ext, m);
      if (snap) {
        dxfState.similarUndoStack.push(snap);
        if (dxfState.similarUndoStack.length > 10) dxfState.similarUndoStack.shift();
        dxfState.similarMatch = null;
        renderPreviewStep(false);
        updateSimilarBar();
      }
    });
  }
  if (similarUndoBtn) {
    similarUndoBtn.addEventListener('click', () => {
      const ext = dxfState.extracted;
      if (!ext || dxfState.similarUndoStack.length === 0) return;
      const snap = dxfState.similarUndoStack.pop();
      ext.nodes = snap.nodes;
      ext.links = snap.links;
      // Rebuild adjacency/components/audit cleanly via empty-delete pass
      const newAdj = new Map();
      ext.nodes.forEach((n) => { newAdj.set(n.id, []); });
      ext.links.forEach((l) => {
        if (newAdj.has(l.from) && newAdj.has(l.to)) {
          newAdj.get(l.from).push({ to: l.to, link: l });
          newAdj.get(l.to).push({ to: l.from, link: l });
        }
      });
      ext._adj = newAdj;
      if (ext.stats) {
        ext.stats.nodeCount = ext.nodes.length;
        ext.stats.linkCount = ext.links.length;
        ext.stats.totalLengthM = ext.links.reduce((s, l) => s + (l.length || 0), 0);
      }
      window.WaterLiteDXF.applyFinalizeOptions(ext, ext.finalizeChoices || {});
      dxfState.similarMatch = null;
      renderPreviewStep(false);
      updateSimilarBar();
    });
  }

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

    // When zoomed in closely (< 65 visible nodes), render crisp Node Labels + GL with anti-overlap offset!
    if (visNodes.length <= 65 && map.zoom > 1.2) {
      ctx.font = '600 10px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const placedBoxes = [];
      const overlaps = (x1, y1, w, h) => placedBoxes.some((b) => !(x1 + w < b[0] || x1 > b[2] || y1 + h < b[1] || y1 > b[3]));
      for (let i = 0; i < visNodes.length; i++) {
        const n = visNodes[i];
        const sp = map.worldToScreen(n.x, n.y);
        const lbl = n.gl !== null ? `${n.label} (${n.gl.toFixed(1)})` : n.label;
        const tw = ctx.measureText(lbl).width + 6;
        const th = 12;
        const cands = [
          [sp.x, sp.y - 6],
          [sp.x, sp.y + 18],
          [sp.x + tw / 2 + 8, sp.y + 4],
          [sp.x - tw / 2 - 8, sp.y + 4],
          [sp.x, sp.y - 20],
          [sp.x, sp.y + 32]
        ];
        let best = cands[0];
        for (let ci = 0; ci < cands.length; ci++) {
          const [cx, cy] = cands[ci];
          if (!overlaps(cx - tw / 2, cy - th + 1, tw, th)) { best = cands[ci]; break; }
        }
        const [lx, ly] = best;
        placedBoxes.push([lx - tw / 2 - 1, ly - th, lx + tw / 2 + 1, ly + 2]);
        ctx.fillStyle = isDark ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.86)';
        ctx.fillRect(lx - tw / 2, ly - 11, tw, th);
        ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.fillText(lbl, lx, ly);
      }
    }

    // Highlight Similar-Cluster Selection (Magenta = Safe Bulk Delete, Amber 🛡 = Protected Nala/Crossing)
    const sm = dxfState.similarMatch;
    if (sm && sm.ok) {
      const delLinkSet = new Set(sm.deleteLinkIds || []);
      const protLinkSet = new Set(sm.protectedLinkIds || []);
      ctx.save();
      if (delLinkSet.size > 0) {
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = Math.max(2.6, map.zoom >= 4 ? 3.2 : 2.6);
        ctx.beginPath();
        for (let i = 0; i < links.length; i++) {
          if (!delLinkSet.has(links[i].id)) continue;
          const pts = links[i].pts;
          if (!pts || pts.length < 2) continue;
          const s0 = map.worldToScreen(pts[0].x, pts[0].y);
          ctx.moveTo(s0.x, s0.y);
          for (let j = 1; j < pts.length; j++) {
            const sj = map.worldToScreen(pts[j].x, pts[j].y);
            ctx.lineTo(sj.x, sj.y);
          }
        }
        ctx.stroke();
      }
      // Dashed bounding boxes around each matched safe cluster
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      (sm.matches || []).forEach((mc) => {
        const bb = mc.sig && mc.sig.bbox;
        if (!bb) return;
        const p1 = map.worldToScreen(bb.minX, bb.maxY);
        const p2 = map.worldToScreen(bb.maxX, bb.minY);
        ctx.strokeRect(p1.x - 4, p1.y - 4, Math.max(10, p2.x - p1.x + 8), Math.max(10, p2.y - p1.y + 8));
      });
      // Protected Nala / Culvert Crossings in bright amber/cyan with shield icon
      if (protLinkSet.size > 0) {
        ctx.setLineDash([]);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        for (let i = 0; i < links.length; i++) {
          if (!protLinkSet.has(links[i].id)) continue;
          const pts = links[i].pts;
          if (!pts || pts.length < 2) continue;
          const s0 = map.worldToScreen(pts[0].x, pts[0].y);
          ctx.moveTo(s0.x, s0.y);
          for (let j = 1; j < pts.length; j++) {
            const sj = map.worldToScreen(pts[j].x, pts[j].y);
            ctx.lineTo(sj.x, sj.y);
          }
        }
        ctx.stroke();
        ctx.font = 'bold 12px "Segoe UI", sans-serif';
        ctx.fillStyle = '#f59e0b';
        (sm.protectedMatches || []).forEach((pm) => {
          const bb = pm.sig && pm.sig.bbox;
          if (!bb) return;
          const sp = map.worldToScreen((bb.minX + bb.maxX) * 0.5, bb.maxY);
          ctx.fillText('🛡', sp.x, sp.y - 6);
        });
      }
      ctx.restore();
    }
  }

  // --- Modal & Layer Picker Logic ---
  function openModal() {
    modal.classList.remove('hidden');
    if (window.WaterLiteUniversal && universalWrap) {
      universalWrap.classList.remove('hidden');
      const isHi = document.documentElement.lang === 'hi';
      if (universalLbl) universalLbl.textContent = isHi ? '⚡ Universal v4 जाँच…' : '⚡ Checking Universal v4…';
      window.WaterLiteUniversal.checkAvailable(true).then((st) => {
        if (st && st.available) {
          if (useUniversalChk) { useUniversalChk.disabled = false; useUniversalChk.checked = true; }
          universalWrap.style.background = '#ecfdf5';
          universalWrap.style.borderColor = '#16a34a';
          universalWrap.style.color = '#14532d';
          universalWrap.title = `Universal v4 Active (${st.mode === 'bundled-offline' ? 'Self-Contained Built-In Python ' : 'Python '}${st.python || '3.x'}${st.ocrAvailable ? ' + Offline RapidOCR' : ''})`;
          if (universalLbl) {
            const ocrTag = st.ocrAvailable ? ' + OCR' : '';
            const modeTag = st.mode === 'bundled-offline' ? (isHi ? ' ऑफ़लाइन' : ' Offline') : '';
            universalLbl.textContent = isHi ? `⚡ Universal v4${modeTag} सक्रिय${ocrTag}` : `⚡ Universal v4${modeTag} Active${ocrTag}`;
          }
        } else {
          if (useUniversalChk) { useUniversalChk.checked = false; useUniversalChk.disabled = true; }
          universalWrap.style.background = '#fffbeb';
          universalWrap.style.borderColor = '#d97706';
          universalWrap.style.color = '#92400e';
          universalWrap.title = (st && st.error) || 'Requires Desktop App + Python (pymupdf, numpy, scipy, ezdxf)';
          if (universalLbl) {
            universalLbl.textContent = window.WaterLiteUniversal.isTauri()
              ? (isHi ? '⚠️ Universal v4: Python पैकेज आवश्यक' : '⚠️ Universal v4: Python packages needed')
              : (isHi ? 'ℹ️ Universal v4 (Desktop ऐप में)' : 'ℹ️ Universal v4 (Desktop App)');
          }
        }
      });
    }
  }
  function closeModal() {
    exitCalibMode();
    exitSimilarMode();
    exitScalePick();
    // Release large raw upload/PDF buffers when closing DXF/PDF Studio to reclaim RAM
    dxfState.rawFileBytes = null;
    dxfState.pdfBuffer = null;
    modal.classList.add('hidden');
  }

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
          // Preserve user's current zoom & pan while toggling layers on/off!
          refreshLayerPreviewData(!layerMap.bounds);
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
        // Preserve user's current zoom & pan while toggling ACI color filters!
        refreshLayerPreviewData(!layerMap.bounds);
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
      defaultDia: parseFloat(defDiaInput.value) || 110,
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
    dxfState.similarMode = false;
    dxfState.similarMatch = null;
    dxfState.similarUndoStack = [];
    updateSimilarBar();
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
    const health = (ext.certification && typeof ext.certification.overallScore === 'number')
      ? Math.round(ext.certification.overallScore)
      : (s.healthScore ?? 0);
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

    const u4Art = ext._u4Artifacts || null;
    if (openQaBtn) openQaBtn.classList.toggle('hidden', !(u4Art && u4Art.qaHtmlPath));
    if (exportCleanDxfBtn) exportCleanDxfBtn.classList.toggle('hidden', !(u4Art && u4Art.cleanDxfPath));
    scalePickBtn.classList.toggle('hidden', !ext.certification);
    updateScaleBar();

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
    const utmPlace = utmPlaceOf(ext);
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

    const isPdfDoc = Boolean(dxfState.parsed && dxfState.parsed.meta && dxfState.parsed.meta.isPdf && !dxfState.parsed.meta.isScanned);
    const isLayerless = Boolean(dxfState.parsed && dxfState.parsed.meta && dxfState.parsed.meta.isLayerlessPdf);
    if (cfg.attachPdfUnderlay === undefined) cfg.attachPdfUnderlay = isLayerless;

    const layerlessSuggestBanner = isLayerless ? `
      <div class="dxf-il-warn" style="background:#eff6ff;border-color:#60a5fa;color:#1e3a8a">
        <strong>💡 ${isHi ? 'सत्यापन सुझाव (मूल PDF बैकग्राउंड Underlay):' : 'Verification Suggestion (Original PDF Background Underlay):'}</strong>
        <div>${isHi
          ? 'यह बिना-लेयर वाली PDF है (ऐप ने रंग+मोटाई से पाइप अलग किए हैं)। नीचे <b>"मूल PDF को बैकग्राउंड में लगाएँ"</b> चालू रखकर लोड करें — इससे मूल PDF (घर, सड़क, मंदिर, विद्यालय) नीचे और पकड़ा गया नेटवर्क ठीक ऊपर दिखेगा!'
          : 'This is a layerless PDF (pipes auto-separated by color+width). Keep <b>"Attach Original PDF as Background Underlay"</b> checked so the extracted network overlays directly on top of the original PDF for visual verification!'}</div>
      </div>` : '';

    const u4CertBanner = (window.WaterLiteUniversal && ext.certification)
      ? window.WaterLiteUniversal.renderCertificationBanner(ext, isHi)
      : '';

    previewTableBody.innerHTML = `
      <div class="dxf-audit-wrap">
        ${u4CertBanner}
        ${layerlessSuggestBanner}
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

          ${Number(ext.metrics && ext.metrics.pageCount) > 1 ? `
            <label class="dxf-fix-row">
              <span>📄 ${isHi ? 'PDF का पेज' : 'Page of the PDF'}</span>
              <select id="fixPdfPage" style="width:auto">${pageOptions(ext.metrics.pageCount, ext.metrics.pageIndex, ext.metrics.fullestPage)}</select>
              <small>${isHi ? '★ = सबसे ज़्यादा रेखाओं वाला पेज; हर पेज अलग नक्शा माना जाता है' : '★ = the page with the most linework; each page is a drawing of its own'}</small>
            </label>
          ` : ''}

          ${utmPlace ? `
            <label class="dxf-fix-row">
              <span>🌐 ${isHi ? 'UTM ज़ोन' : 'UTM zone'}</span>
              <input type="number" id="fixUtmZone" min="1" max="60" step="1" value="${utmPlace.zone}" style="width:64px" />
              <select id="fixUtmHemi" style="width:auto"><option value="N" ${utmPlace.hemi === 'N' ? 'selected' : ''}>N</option><option value="S" ${utmPlace.hemi === 'S' ? 'selected' : ''}>S</option></select>
              <span id="fixUtmPlace">${utmPlace.text}</span>
              <small>${isHi ? 'नक्शे में ज़ोन नहीं लिखा होता। यह स्थान आपके इलाके का न हो तो ज़ोन बदलें; आगे यही याद रहेगा' : 'The drawing does not say its zone. Change it if this place is not in your area; it is remembered'}</small>
            </label>
          ` : ''}

          ${isPdfDoc ? `
            <label class="dxf-fix-row">
              <input type="checkbox" id="fixPdfUnderlay" ${cfg.attachPdfUnderlay ? 'checked' : ''} />
              <span>🖼️ ${isHi ? 'मूल PDF को बैकग्राउंड Underlay में लगाएँ (सत्यापन हेतु)' : 'Attach Original PDF as Background Underlay (for visual verification)'}</span>
            </label>
          ` : ''}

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
    bind('fixPdfUnderlay', (e) => { ext.finalizeChoices.attachPdfUnderlay = e.target.checked; });
    bind('fixPdfPage', (e) => readPage(parseInt(e.target.value, 10) || 0));
    const setZone = (e) => {
      const [zone, hemi, place] = ['input', 'select', 'span:last-of-type'].map((q) => e.target.parentElement.querySelector(q));
      zone.value = window.WL.Geo.setHomeZone(zone.value, hemi.value).zone;
      place.textContent = utmPlaceOf(ext).text;
    };
    bind('fixUtmZone', setZone);
    bind('fixUtmHemi', setZone);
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

    previewTableBody.querySelectorAll('[data-review]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const a = ext.certification.anomalies[Number(btn.dataset.review)];
        previewTableBody.querySelectorAll('[data-review].active').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        focusNetMap(a.x, a.y);
      });
    });
    const setScaleBtn = previewTableBody.querySelector('#dxfSetScaleBtn');
    if (setScaleBtn) setScaleBtn.addEventListener('click', startScalePick);

    const inlineQaBtn = previewTableBody.querySelector('#dxfInlineQaBtn');
    if (inlineQaBtn && ext._u4Artifacts && ext._u4Artifacts.qaHtmlPath && window.WaterLiteUniversal) {
      inlineQaBtn.addEventListener('click', () => window.WaterLiteUniversal.openQaOverlay(ext._u4Artifacts.qaHtmlPath));
    }

    // Surgical Qwen-VL (Qwen3-VL-4B / 8B / Qwen2.5-VL-3B) crop recovery for missing GL nodes & missing Dia pipes on Vector PDFs!
    const qwenRecBtn = previewTableBody.querySelector('#dxfQwenRecoverBtn');
    const qrProgWrap = previewTableBody.querySelector('#dxfQrProgWrap');
    const qrProgTxt = previewTableBody.querySelector('#dxfQrProgTxt');
    const qrBar = previewTableBody.querySelector('#dxfQrBar');
    const qrCancelBtn = previewTableBody.querySelector('#dxfQrCancelBtn');
    if (qwenRecBtn && window.WaterLiteUniversal && window.WaterLiteUniversal.recoverMissingElements) {
      qwenRecBtn.addEventListener('click', async () => {
        qwenRecBtn.disabled = true;
        const activeModelLbl = (window.WaterLiteUniversal.getActiveVisionModelLabel && window.WaterLiteUniversal.getActiveVisionModelLabel('Qwen3-VL-4B')) || 'Qwen3-VL-4B';
        if (qrProgWrap) qrProgWrap.classList.remove('hidden');
        if (qrProgTxt) qrProgTxt.textContent = isHi ? `🧠 स्थानीय ${activeModelLbl} शुरू हो रहा है…` : `🧠 Starting local ${activeModelLbl}…`;
        const res = await window.WaterLiteUniversal.recoverMissingElements(dxfState.extracted, {
          maxItems: 60,
          onProgress: (p) => {
            const pct = p.total > 0 ? Math.max(2, Math.min(100, (p.done / p.total) * 100)) : 5;
            if (qrBar) qrBar.style.width = `${pct.toFixed(1)}%`;
            if (qrProgTxt) {
              const hit = p.recovered ? ` ✅ ${p.detail}` : '';
              qrProgTxt.textContent = isHi
                ? `[${p.done}/${p.total}] ${p.label}${hit} • मिले: +${p.recoveredGl} GL, +${p.recoveredDia} Dia`
                : `[${p.done}/${p.total}] ${p.label}${hit} • Recovered: +${p.recoveredGl} GL, +${p.recoveredDia} Dia`;
            }
          }
        });
        if (res && res.ok && res.extracted) {
          dxfState.extracted = res.extracted;
          const sm = res.summary || res.extracted.qwenRecovery || {};
          const ranLbl = String(sm.modelLabel || activeModelLbl).replace(/-Instruct$/i, '');
          const remLeft = (sm.remainingUncheckedGl || 0) + (sm.remainingUncheckedDia || 0);
          if (window.WL && window.WL.UI) {
            window.WL.UI.toast(
              isHi
                ? `🧠 ${ranLbl} बैच पूर्ण (${sm.checked || 0} जाँचे गए): +${sm.recoveredGl || 0} GL, +${sm.recoveredDia || 0} Dia मिले${remLeft > 0 ? ` • ${remLeft} अनजाँचे बचे` : ' • सभी जाँच पूर्ण!'}`
                : `🧠 ${ranLbl} batch done (${sm.checked || 0} checked): +${sm.recoveredGl || 0} GL, +${sm.recoveredDia || 0} Dia${remLeft > 0 ? ` • ${remLeft} unchecked left` : ' • all checked!'}`,
              6500
            );
          }
          renderPreviewStep(false);
        } else {
          qwenRecBtn.disabled = false;
          if (qrProgTxt) qrProgTxt.textContent = (res && res.error) || (isHi ? `${activeModelLbl} रिकवरी विफल रही` : `${activeModelLbl} recovery failed`);
        }
      });
    }
    if (qrCancelBtn && window.WaterLiteUniversal && window.WaterLiteUniversal.cancelRecoverMissing) {
      qrCancelBtn.addEventListener('click', () => {
        qrCancelBtn.disabled = true;
        window.WaterLiteUniversal.cancelRecoverMissing();
        if (qrProgTxt) qrProgTxt.textContent = isHi ? 'वर्तमान क्रॉप के बाद रोक कर मिला डेटा सेव हो रहा है…' : 'Stopping after current crop & saving recovered data…';
      });
    }
    const openVpMgrForStudio = () => {
      if (window.WL && window.WL.Modals && window.WL.Modals.openVisionPackModal) {
        window.WL.Modals.openVisionPackModal({
          onChanged: () => {
            if (!step2.classList.contains('hidden') && dxfState.extracted) renderPreviewStep(false);
          }
        });
      }
    };
    const qwenOpenMgrBtn = previewTableBody.querySelector('#dxfQwenOpenMgrBtn');
    if (qwenOpenMgrBtn) qwenOpenMgrBtn.addEventListener('click', openVpMgrForStudio);
    const qwenUpgradeBtn = previewTableBody.querySelector('#dxfQwenUpgradeBtn');
    if (qwenUpgradeBtn) qwenUpgradeBtn.addEventListener('click', openVpMgrForStudio);

    // Optional Heavy Vision AI Pack controls for Scanned PDFs (1-click Qwen3-VL-4B download, cancel, re-extract, manual underlay)
    const vpDlBtn = previewTableBody.querySelector('#dxfVpDownloadBtn');
    const vpProgWrap = previewTableBody.querySelector('#dxfVpProgressWrap');
    const vpProgTxt = previewTableBody.querySelector('#dxfVpProgTxt');
    const vpBar = previewTableBody.querySelector('#dxfVpBar');
    const vpCancelBtn = previewTableBody.querySelector('#dxfVpCancelBtn');
    if (vpDlBtn && window.WaterLiteUniversal && window.WaterLiteUniversal.downloadVisionPack) {
      vpDlBtn.addEventListener('click', async () => {
        vpDlBtn.disabled = true;
        if (vpProgWrap) vpProgWrap.classList.remove('hidden');
        const fmtMb = (b) => `${(Number(b || 0) / 1048576).toFixed(0)} MB`;
        const res = await window.WaterLiteUniversal.downloadVisionPack((p) => {
          if (vpBar) vpBar.style.width = `${Math.max(2, Math.min(100, Number(p.percent) || 0))}%`;
          if (vpProgTxt) {
            const stLbl = p.stage === 'extracting'
              ? (isHi ? 'इंस्टॉल हो रहा है' : 'Extracting')
              : p.stage === 'skipped_existing'
                ? (isHi ? 'पहले से मौजूद' : 'Verified')
                : (isHi ? 'डाउनलोड' : 'Downloading');
            vpProgTxt.textContent = `[${p.file_index}/${p.total_files}] ${stLbl}: ${p.file_name} • ${fmtMb(p.overall_downloaded)} / ${fmtMb(p.overall_total)} (${Number(p.percent || 0).toFixed(1)}%)`;
          }
        }, 'qwen3-4b');
        if (res && res.ok && res.installed) {
          if (window.WaterLiteUniversal.checkAvailable) window.WaterLiteUniversal.checkAvailable(true).catch(() => {});
          const sdObj = ext.scannedDiagnostics || (ext.metrics && ext.metrics.scannedDiagnostics);
          if (sdObj) {
            sdObj.visionPackInstalled = true;
            sdObj.visionPackOcrReady = true;
            sdObj.visionPackVlmReady = true;
            sdObj.vlmModel = res.active_model || 'qwen3-4b';
            sdObj.vlmModelLabel = res.active_model_label || 'Qwen3-VL-4B-Instruct';
            sdObj.recommendVisionPack = false;
            sdObj.recommendationReasonHi = `Heavy Vision AI Pack (${sdObj.vlmModelLabel} + PP-OCRv4 Server) ऑफ़लाइन इंस्टॉल हो गया! नीचे बटन दबाकर इस स्कैन को Vision AI से पुनः निकालें।`;
            sdObj.recommendationReasonEn = `Heavy Vision AI Pack (${sdObj.vlmModelLabel} + PP-OCRv4 Server) installed offline! Click below to re-extract this scan with Vision AI.`;
          }
          if (window.WL && window.WL.UI) {
            window.WL.UI.toast(isHi ? '✅ Heavy Vision AI Pack (Qwen3-VL-4B • ~3.3 GB) इंस्टॉल हो गया — अब यह 100% ऑफ़लाइन चलेगा!' : '✅ Heavy Vision AI Pack (Qwen3-VL-4B • ~3.3 GB) installed — ready 100% offline!', 6500);
          }
          renderPreviewStep(false);
        } else {
          vpDlBtn.disabled = false;
          if (vpProgTxt) vpProgTxt.textContent = (res && res.error) || (isHi ? 'डाउनलोड विफल / रद्द हुआ (पुनः प्रयास करने पर बचा हुआ हिस्सा ही डाउनलोड होगा)' : 'Download failed/cancelled (retrying will resume remaining files)');
        }
      });
    }
    if (vpCancelBtn && window.WaterLiteUniversal && window.WaterLiteUniversal.cancelVisionPackDownload) {
      vpCancelBtn.addEventListener('click', () => {
        window.WaterLiteUniversal.cancelVisionPackDownload();
        if (vpProgTxt) vpProgTxt.textContent = isHi ? 'रद्द किया जा रहा है…' : 'Cancelling…';
      });
    }

    const vpRerunBtn = previewTableBody.querySelector('#dxfVpRerunBtn');
    if (vpRerunBtn && dxfState.rawFileBytes && dxfState.fileName) {
      vpRerunBtn.addEventListener('click', async () => {
        await runUniversalExtractFile({ name: dxfState.fileName, size: dxfState.rawFileBytes.length }, dxfState.rawFileBytes, { useVisionAi: true, pageIndex: dxfState.pdfPageIndex || 0 });
      });
    }

    const vpUnderlayBtn = previewTableBody.querySelector('#dxfVpUnderlayBtn');
    if (vpUnderlayBtn && ext._u4Artifacts && ext._u4Artifacts.pipImageDataUrl) {
      vpUnderlayBtn.addEventListener('click', () => {
        const u4Art = ext._u4Artifacts;
        const m = ext.metrics || {};
        const scU = Number(ext.scaleMetersPerUnit) || 0.5;
        const pgW = Math.max(100, (Number(m.pageWidthPt) || 1200) * scU);
        const pgH = Math.max(100, (Number(m.pageHeightPt) || 900) * scU);
        closeModal();
        if (window.WL && window.WL.State) {
          const img = new Image();
          const uObj = {
            kind: 'raster',
            isPdf: true,
            sourceKind: 'PDF',
            name: dxfState.fileName + ' (Original Scan)',
            img,
            dataUrl: u4Art.pipImageDataUrl,
            minX: 120,
            maxX: 120 + pgW,
            minY: 120,
            maxY: 120 + pgH,
            u4PdfPath: u4Art.sourcePdfPath || null,
            u4PageIndex: Number(m.pageIndex) || 0,
            u4PageW: Number(m.pageWidthPt) || 1200,
            u4PageH: Number(m.pageHeightPt) || 900,
            opacity: 0.85,
            visible: true,
            pipVisible: true,
            pipZoomMul: 1.0,
            pipSizeMode: 1,
            pipExpanded: true
          };
          window.WL.State.store.underlay = uObj;
          img.onload = () => {
            if (window.WL.State.store.underlay === uObj && window.WL.Canvas) {
              if (window.WL.Canvas.fitView) window.WL.Canvas.fitView();
              window.WL.Canvas.render();
            }
          };
          img.src = u4Art.pipImageDataUrl;
          if (window.WaterLiteApp && window.WaterLiteApp.switchTab) window.WaterLiteApp.switchTab('network');
          if (window.WL.UI) window.WL.UI.toast(isHi ? '🖼️ मूल स्कैन बैकग्राउंड में लोड हो गया — अब आप मैनुअल ट्रेस कर सकते हैं!' : '🖼️ Original scan loaded as underlay — trace manually now!', 5000);
        }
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
      mergeFragChk.checked = true;
      scanAllTextChk.checked = true;
      rescueHint.textContent = '';
    }
  }

  function applyParsedDrawing(parsed, ms) {
    dxfState.parsed = parsed;
    dxfState.extracted = null;
    dxfState.selectedColors.clear();
    exitCalibMode();

    scaleSelect.value = String(parsed.suggestedScale || 1);
    const meta = parsed.meta || {};
    const isHi = document.documentElement.lang === 'hi';

    // Multi-page PDF selector (visible ONLY when PDF has > 1 page)
    if (meta.isPdf && meta.pageCount > 1 && pdfPageWrap && pdfPageSelect) {
      pdfPageSelect.innerHTML = pageOptions(meta.pageCount, meta.pageIndex);
      pdfPageWrap.classList.remove('hidden');
    } else if (pdfPageWrap) {
      pdfPageWrap.classList.add('hidden');
    }

    // Scanned / Image-Only PDF OR Layerless Vector PDF Smart Guidance Banner
    if (meta.isPdf && meta.isScanned && scannedBanner && scannedMsg) {
      scannedMsg.innerHTML = isHi
        ? `<strong>🖼️ स्कैन्ड / इमेज PDF पहचानी गई!</strong> इसमें वेक्टर पाइप लाइनें नहीं हैं (${meta.imageCount} इमेज मिली)। इसे सीधे कैनवास पर <b>Calibrated Underlay</b> की तरह लोड करके ऊपर रोड/पाइप ट्रेस करें।`
        : `<strong>🖼️ Scanned / Image-Only PDF detected!</strong> No vector pipe lines found (${meta.imageCount} image(s)). Load it as a <b>Calibrated Canvas Underlay</b> to trace roads/pipes directly.`;
      scannedBanner.classList.remove('hidden');
      if (loadUnderlayBtn) {
        loadUnderlayBtn.classList.remove('hidden');
        loadUnderlayBtn.disabled = !meta.underlayImage;
      }
    } else if (meta.isPdf && meta.isLayerlessPdf && scannedBanner && scannedMsg) {
      const pickedCnt = (meta.autoPipeVirtualLayers || []).length;
      scannedMsg.innerHTML = isHi
        ? `<strong>✨ बिना-लेयर PDF (Layerless Vector):</strong> ऐप ने <b>रंग + लाइन-मोटाई</b> से वर्चुअल लेयर्स बनाकर <b>${pickedCnt} पाइप लेयर</b> ऑटो-चुन ली हैं। नीचे आगे बढ़ें — नेटवर्क अपने-आप मूल Vector PDF बैकग्राउंड के साथ लोड होगा।`
        : `<strong>✨ Layerless Vector PDF:</strong> Auto-grouped by <b>Color + LineWidth</b> into virtual layers and pre-selected <b>${pickedCnt} pipe layer(s)</b>. Build network to overlay directly on the original Vector PDF background.`;
      scannedBanner.classList.remove('hidden');
      // Hide top Underlay-only button for Vector PDFs (show ONLY for Scanned PDFs)
      if (loadUnderlayBtn) {
        loadUnderlayBtn.classList.add('hidden');
        loadUnderlayBtn.disabled = true;
      }
    } else if (scannedBanner) {
      scannedBanner.classList.add('hidden');
      if (loadUnderlayBtn) loadUnderlayBtn.classList.add('hidden');
    }

    const pdfScaleTag = meta.isPdf && meta.pdfScaleInfo
      ? (meta.pdfScaleInfo.calibrated
        ? `PDF Scale 1:1 (/VP ×${meta.pdfScaleInfo.factor})`
        : (isHi ? '⚠️ PDF अनस्केल्ड (📏 2-Point स्केल उपयोग करें)' : '⚠️ Unscaled PDF (use 📏 2-Point Scale)'))
      : null;
    const extraMeta = [
      pdfScaleTag,
      meta.isLayerlessPdf ? (isHi ? 'वर्चुअल लेयर्स (Color+Width)' : 'Virtual Layers (Color+Width)') : null,
      meta.macroBlocksExploded > 0 ? (isHi ? `${meta.macroBlocksExploded} ब्लॉक ऑटो-एक्सप्लोड` : `${meta.macroBlocksExploded} blocks auto-exploded`) : null,
      meta.splineCount > 0 ? `${meta.splineCount} splines` : null,
      meta.blockLinesTotal > 0 ? `${meta.blockLinesTotal.toLocaleString()} block-lines` : null
    ].filter(Boolean).join(' • ');
    fileMeta.textContent = `${dxfState.fileName} (${dxfState.fileSizeMb.toFixed(2)} MB) • ${parsed.layers.length} layers • ${parsed.raw.lines.length.toLocaleString()} lines • ${parsed.raw.texts.length.toLocaleString()} texts${extraMeta ? ' • ' + extraMeta : ''} (${ms} ms)`;

    // Suggest optimal topology preset automatically
    if (meta.isLayerlessPdf) {
      applyHealPreset('std');
      snapInput.value = '1.2';
      islandBridgeInput.value = '10';
    } else if (meta.isMessySingleLayer || (meta.blockLinesTotal > 20 && parsed.raw.lines.length < 20)) {
      applyHealPreset('rescue');
    } else {
      applyHealPreset('std');
    }

    step2.classList.add('hidden');
    step1.classList.remove('hidden');
    step1Split.classList.remove('expanded');
    renderLayerTable();
    refreshLayerPreviewData(true);
  }

  /** The pages of a PDF for a drop-down; ★ marks the one with the most linework. */
  function pageOptions(count, at, fullest) {
    return Array.from({ length: Math.min(500, Number(count) || 1) }, (_, i) =>
      `<option value="${i}" ${i === Number(at) ? 'selected' : ''}>${i + 1} / ${Number(count)}${i === fullest ? ' ★' : ''}</option>`).join('');
  }

  /** Where a drawing with UTM coordinates lies in the user's zone: { zone, hemi, text }, or null for other drawings. */
  function utmPlaceOf(ext) {
    const Geo = window.WL && window.WL.Geo;
    if (!Geo || !ext.nodes.length) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    ext.nodes.forEach((n) => { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); });
    if (!Geo.looksLikeUtm(minX, maxX, minY, maxY)) return null;
    const home = Geo.homeZone(), at = Geo.utmToLatLng((minX + maxX) / 2, (minY + maxY) / 2, home.zone, home.hemi);
    return Object.assign(home, { text: `→ ${at.lat.toFixed(4)}, ${at.lng.toFixed(4)}` });
  }

  /** Another page of the open PDF: by the same reader, or the simple one where that cannot read the page. */
  async function readPage(pageIndex) {
    if (!dxfState.rawFileBytes) return;
    dxfState.pdfPageIndex = pageIndex;
    const file = { name: dxfState.fileName, size: dxfState.rawFileBytes.length };
    if (!(await runUniversalExtractFile(file, dxfState.rawFileBytes, { pageIndex }))) {
      step2.classList.add('hidden');
      step1.classList.remove('hidden');
      await parseActivePdfPage(pageIndex);
    }
  }

  async function parseActivePdfPage(pageIndex) {
    if (!dxfState.pdfBuffer || !window.WaterLitePDF) return;
    dxfState.pdfPageIndex = pageIndex;
    if (window.WL && window.WL.UI) window.WL.UI.showBusy(`${dxfState.fileName} (पेज ${pageIndex + 1}) पढ़ा जा रहा है…`, 'PDF वेक्टर लेयर्स, स्केल व टेक्स्ट निकाले जा रहे हैं');
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 24)));
    try {
      const t0 = performance.now();
      const parsed = await window.WaterLitePDF.parsePDF(dxfState.pdfBuffer, { pageIndex });
      applyParsedDrawing(parsed, Math.round(performance.now() - t0));
    } catch (err) {
      fileMeta.textContent = 'Error parsing PDF: ' + err.message;
    } finally {
      if (window.WL && window.WL.UI) window.WL.UI.hideBusy();
    }
  }

  function showUniversalMeta(ext) {
    const cert = ext.certification || {};
    const grade = cert.grade ? `${cert.grade} • ${cert.overallScore}/100` : '—';
    fileMeta.textContent = `⚡ Universal v4 (${grade}) • ${dxfState.fileName} (${dxfState.fileSizeMb.toFixed(2)} MB) • ${ext.nodes.length.toLocaleString()} nodes • ${ext.links.length.toLocaleString()} pipes (${ext.elapsedSec}s)`;
  }

  async function runUniversalExtractFile(file, rawBytes, opts = {}) {
    if (!window.WaterLiteUniversal) return false;
    const st = await window.WaterLiteUniversal.checkAvailable();
    if (!st || !st.available || !useUniversalChk || !useUniversalChk.checked) return false;

    const isHi = document.documentElement.lang === 'hi';
    const useVlm = Boolean(opts && opts.useVisionAi);
    const activeVlmLbl = (window.WaterLiteUniversal.getActiveVisionModelLabel && window.WaterLiteUniversal.getActiveVisionModelLabel('Qwen3-VL-4B')) || 'Qwen3-VL-4B';
    if (window.WL && window.WL.UI) {
      window.WL.UI.showBusy(
        useVlm
          ? (isHi ? `🧠 ${activeVlmLbl} Heavy Vision AI से ${file.name} पढ़ा जा रहा है…` : `🧠 Reading ${file.name} with ${activeVlmLbl} Heavy Vision AI…`)
          : (isHi ? `⚡ Universal v4.6 इंजन से ${file.name} निकाला जा रहा है…` : `⚡ Extracting ${file.name} with Universal v4.6 Engine…`),
        useVlm
          ? (isHi ? `स्थानीय ऑफ़लाइन ${activeVlmLbl} + PP-OCRv4 Server मॉडल स्केल, लेजेंड व धुंधले लेबल पढ़ रहे हैं (1–2 मिनट लग सकते हैं)` : `Local offline ${activeVlmLbl} + PP-OCRv4 Server analyzing scale, legend & faint labels (may take 1–2 min)`)
          : (isHi ? 'वेक्टर ज्यामिति / स्कैन कॉरिडोर ट्रेसिंग, 5-Gate सर्टिफिकेशन व Visual QA तैयार हो रहा है' : 'Running vector planar graph / scanned corridor tracing, 5-Gate certification & Visual QA'),
        () => window.WaterLiteUniversal.cancelExtract()
      );
    }
    try {
      const t0 = performance.now();
      const res = await window.WaterLiteUniversal.extractFile(file.name, rawBytes, {
        pageIndex: Number(opts.pageIndex) || 0,
        useVisionAi: useVlm
      });
      if (!res || !res.ok || !res.extracted) {
        const errStr = String((res && res.error) || '');
        if (errStr.includes('[CANCELLED]')) {
          fileMeta.textContent = isHi ? `${file.name}: रद्द किया गया` : `${file.name}: cancelled`;
          return true;
        }
        if (errStr.includes('[TIMEOUT]') && window.WL && window.WL.UI) {
          window.WL.UI.toast(isHi ? '⚠ Universal इंजन ने तय समय में काम पूरा नहीं किया, इसलिए रोक दिया गया।' : '⚠ The Universal engine did not finish in time and was stopped.', 6500);
        }
        if (errStr.includes('[SCANNED_RASTER_PDF]') && window.WL && window.WL.UI) {
          window.WL.UI.toast(
            isHi
              ? '🖼️ यह स्कैन्ड इमेज PDF है (0 CAD वेक्टर रेखाएँ) — इसे Scanned Underlay मोड में खोला जा रहा है।'
              : '🖼️ Scanned raster PDF detected (0 CAD vectors) — opening in Scanned Underlay mode.',
            6500
          );
        }
        console.warn('Universal v4.5 fallback to JS parser:', errStr);
        return false;
      }
      const ext = res.extracted;
      ext._buildMs = Math.round(performance.now() - t0);
      dxfState.parsed = null;
      dxfState.rawFileBytes = rawBytes;
      dxfState.extracted = ext;
      dxfState.similarMode = false;
      dxfState.similarMatch = null;
      dxfState.similarUndoStack = [];
      dxfState.scalePick = null;
      dxfState.focusAt = null;
      updateSimilarBar();
      dxfState.compIndex = 0;
      dxfState.previewTab = 'qa';
      showUniversalMeta(ext);
      const pages = ext.metrics || {};
      const pageNo = Number(pages.pageIndex) + 1, asked = (Number(opts.pageIndex) || 0) + 1;
      if (pages.pageCount > 1 && window.WL && window.WL.UI && (pageNo !== asked || opts.pageIndex === undefined)) {
        const best = Number.isInteger(pages.fullestPage) && pages.fullestPage + 1 !== pageNo ? pages.fullestPage + 1 : 0;
        window.WL.UI.toast(isHi
          ? `📄 PDF में ${pages.pageCount} पेज हैं; पेज ${pageNo} पढ़ा गया${pageNo !== asked ? ` (पेज ${asked} में नेटवर्क नहीं मिला)` : ''}।${best ? ` सबसे ज़्यादा रेखाएँ पेज ${best} में हैं।` : ''} पेज "PDF का पेज" से बदलें।`
          : `📄 The PDF has ${pages.pageCount} pages; page ${pageNo} was read${pageNo !== asked ? ` (no network on page ${asked})` : ''}.${best ? ` Page ${best} has the most linework.` : ''} Change it under "Page of the PDF".`, 8000);
      }
      dxfState.pdfPageIndex = Number(pages.pageIndex) || 0;
      document.querySelectorAll('.dxf-ptab').forEach((b) => b.classList.toggle('active', b.dataset.ptab === 'qa'));
      step1.classList.add('hidden');
      step2.classList.remove('hidden');
      step2Split.classList.remove('expanded');
      renderPreviewStep(true);
      return true;
    } catch (err) {
      console.warn('Universal v4 error, falling back to JS parser:', err);
      return false;
    } finally {
      if (window.WL && window.WL.UI) window.WL.UI.hideBusy();
    }
  }

  function handleDxfFile(file) {
    if (!file) return;
    dxfState.fileName = file.name;
    dxfState.fileSizeMb = file.size / (1024 * 1024);
    dxfState.isPdf = /\.pdf$/i.test(file.name);
    dxfState.pdfBuffer = null;
    dxfState.rawFileBytes = null;
    dxfState.pdfPageIndex = 0;
    if (scannedBanner) scannedBanner.classList.add('hidden');
    if (pdfPageWrap) pdfPageWrap.classList.add('hidden');
    fileMeta.textContent = `Parsing ${file.name} (${dxfState.fileSizeMb.toFixed(2)} MB)...`;

    const reader = new FileReader();
    reader.onload = async () => {
      const rawBytes = new Uint8Array(reader.result);
      dxfState.rawFileBytes = rawBytes;
      if (dxfState.isPdf) dxfState.pdfBuffer = rawBytes;

      // Try Universal v4 Sovereign Engine first when running in Tauri Desktop & enabled!
      if (await runUniversalExtractFile(file, rawBytes)) return;

      if (dxfState.isPdf) {
        await parseActivePdfPage(0);
        return;
      }

      if (window.WL && window.WL.UI) window.WL.UI.showBusy(`${file.name} पढ़ा जा रहा है…`, `${dxfState.fileSizeMb.toFixed(2)} MB DXF लेयर्स व टेक्स्ट पार्स हो रहे हैं`);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 24)));
      try {
        const t0 = performance.now();
        const text = new TextDecoder('iso-8859-1').decode(rawBytes);
        const parsed = window.WaterLiteCompute
          ? await window.WaterLiteCompute.parseDxfAsync(text)
          : window.WaterLiteDXF.parseDXF(text);
        applyParsedDrawing(parsed, Math.round(performance.now() - t0));
      } catch (err) {
        fileMeta.textContent = 'Error parsing DXF: ' + err.message;
      } finally {
        if (window.WL && window.WL.UI) window.WL.UI.hideBusy();
      }
    };
    reader.readAsArrayBuffer(file);
  }

  if (pdfPageSelect) {
    pdfPageSelect.addEventListener('change', () => {
      readPage(parseInt(pdfPageSelect.value, 10) || 0);
    });
  }

  if (lCalibBtn) {
    lCalibBtn.addEventListener('click', () => {
      if (!dxfState.parsed) return;
      if (dxfState.calibMode) { exitCalibMode(); return; }
      dxfState.calibMode = true;
      dxfState.calibPt1 = null;
      dxfState.calibHover = null;
      lCalibBtn.classList.add('active');
      layerMap.canvas.classList.add('dxf-calib-cursor');
      const isHi = document.documentElement.lang === 'hi';
      layerPreviewMeta.textContent = isHi
        ? '📏 2-Point स्केल चालू: प्रीव्यू में ज्ञात दूरी के पहले बिंदु पर क्लिक करें'
        : '📏 2-Point Scale ON: Click first point of a known distance on preview';
    });
  }

  if (loadUnderlayBtn) {
    loadUnderlayBtn.addEventListener('click', () => {
      if (!dxfState.parsed || !window.WL || !window.WL.State) return;
      const isHi = document.documentElement.lang === 'hi';
      const meta = dxfState.parsed.meta || {};
      const unitScale = parseFloat(scaleSelect.value) || 1.0;

      // Case 1: Vector PDF -> Infinite-Zoom Live Vector Underlay (zero blur + ALL original GL/Pipe texts!)
      if (!meta.isScanned && window.WaterLitePDF && window.WaterLitePDF.buildVectorUnderlayData) {
        const vu = window.WaterLitePDF.buildVectorUnderlayData(dxfState.parsed, { unitScale });
        if (vu) {
          const st = window.WL.State.store;
          st.underlay = Object.assign(vu, {
            name: dxfState.fileName + ' (Vector PDF)',
            sourceKind: 'PDF',
            opacity: 0.72,
            visible: true,
            pipVisible: true,
            pipZoomMul: 1.0,
            pipExpanded: false,
            showTexts: true
          });
          st.tool = 'road';
          closeModal();
          if (window.WL.Canvas) {
            const wW = Math.max(10, vu.maxX - vu.minX), hW = Math.max(10, vu.maxY - vu.minY);
            st.view.zoom = Math.min(800 / wW, 500 / hW);
            st.view.x = 60 - vu.minX * st.view.zoom;
            st.view.y = 60 - vu.minY * st.view.zoom;
            window.WL.Canvas.render();
          }
          if (window.WL.UI) window.WL.UI.toast(isHi ? '🖼️ मूल Vector PDF Underlay (GL व लेबल सहित) लोड हो गया!' : '🖼️ Original Vector PDF Underlay (with GL & labels) loaded!');
          if (window.WaterLiteApp && window.WaterLiteApp.switchTab) window.WaterLiteApp.switchTab('network');
          return;
        }
      }

      // Case 2: Scanned / Image-Only PDF -> Calibrated Raster Image Underlay
      const ul = meta.underlayImage;
      if (!ul || !ul.dataUrl) return;
      const rawW = Math.max(10, Math.round(ul.maxX - ul.minX));
      const ans = prompt(
        isHi
          ? 'इस स्कैन्ड नक्शे की अनुमानित कुल चौड़ाई (मीटर में) दर्ज करें (बाद में Tab ② से कभी भी बदल सकते हैं):'
          : 'Enter approximate real-world width of this scanned map in meters (adjustable anytime in Tab ②):',
        String(rawW > 50 ? rawW : 500)
      );
      const targetW = parseFloat(ans) || 500;
      const aspect = (ul.pixelHeight || 1) / Math.max(1, ul.pixelWidth || 1);
      const minX = 0, maxX = targetW, minY = 0, maxY = targetW * aspect;
      const img = new Image();
      img.onload = () => {
        const st = window.WL.State.store;
        st.underlay = {
          kind: 'raster',
          name: dxfState.fileName,
          sourceKind: 'PDF',
          dataUrl: ul.dataUrl,
          img,
          minX, maxX, minY, maxY,
          opacity: 0.65,
          pipVisible: true,
          pipZoomMul: 1.0,
          pipExpanded: false,
          visible: true
        };
        st.tool = 'road';
        closeModal();
        if (window.WL.Canvas) {
          const wW = Math.max(10, maxX - minX), hW = Math.max(10, maxY - minY);
          st.view.zoom = Math.min(800 / wW, 500 / hW);
          st.view.x = 60 - minX * st.view.zoom;
          st.view.y = 60 - minY * st.view.zoom;
          window.WL.Canvas.render();
        }
        if (window.WL.UI) window.WL.UI.toast(isHi ? '🖼️ स्कैन्ड PDF Underlay लोड हो गया — अब ट्रेस करें!' : '🖼️ Scanned PDF Underlay loaded — trace now!');
        if (window.WaterLiteApp && window.WaterLiteApp.switchTab) window.WaterLiteApp.switchTab('network');
      };
      img.src = ul.dataUrl;
    });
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
  clipOutChk.addEventListener('change', () => refreshLayerPreviewData(!layerMap.bounds));
  buildBtn.addEventListener('click', runBuild);
  backBtn.addEventListener('click', async () => {
    if (!dxfState.parsed && dxfState.rawFileBytes) {
      // User came straight via Universal v4 and wants manual JS layer-picker inspection
      if (dxfState.isPdf) {
        await parseActivePdfPage(dxfState.pdfPageIndex || 0);
        return;
      }
      const text = new TextDecoder('iso-8859-1').decode(dxfState.rawFileBytes);
      const t0 = performance.now();
      const parsed = window.WaterLiteCompute
        ? await window.WaterLiteCompute.parseDxfAsync(text)
        : window.WaterLiteDXF.parseDXF(text);
      applyParsedDrawing(parsed, Math.round(performance.now() - t0));
      return;
    }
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
    const base = dxfState.fileName.replace(/\.(dxf|pdf)$/i, '') || 'cad-network';
    downloadFile(csv, `${base}-nodes.csv`, 'text/csv');
  });

  document.getElementById('dxfExportNetBtn').addEventListener('click', () => {
    if (!dxfState.extracted) return;
    const csv = window.WaterLiteDXF.exportNetworkCSV(dxfState.extracted, dxfState.compIndex);
    const base = dxfState.fileName.replace(/\.(dxf|pdf)$/i, '') || 'cad-network';
    downloadFile(csv, `${base}-network.csv`, 'text/csv');
  });

  if (openQaBtn) {
    openQaBtn.addEventListener('click', () => {
      const p = dxfState.extracted && dxfState.extracted._u4Artifacts && dxfState.extracted._u4Artifacts.qaHtmlPath;
      if (p && window.WaterLiteUniversal) window.WaterLiteUniversal.openQaOverlay(p);
    });
  }

  if (exportEpanetBtn) {
    exportEpanetBtn.addEventListener('click', async () => {
      if (!dxfState.extracted || !window.WaterLiteUniversal) return;
      const base = dxfState.fileName.replace(/\.(dxf|pdf)$/i, '') || 'cad-network';
      const u4Path = dxfState.compIndex === 0 && dxfState.extracted._u4Artifacts && dxfState.extracted._u4Artifacts.epanetPath;
      if (u4Path) {
        const r = await window.WaterLiteUniversal.saveSessionArtifact(u4Path, `${base}-epanet.inp`);
        if (r && r.ok && window.WL && window.WL.UI) { window.WL.UI.toast(`⚠ ${inpWarning()} • ✔ ${r.path}`, 12000); return; }
      }
      const inp = window.WaterLiteUniversal.exportEpanetInpJS(dxfState.extracted, dxfState.compIndex);
      downloadFile(inp, `${base}-epanet.inp`, 'text/plain', inpWarning());
    });
  }

  if (exportSwmmBtn) {
    exportSwmmBtn.addEventListener('click', async () => {
      if (!dxfState.extracted || !window.WaterLiteUniversal) return;
      const base = dxfState.fileName.replace(/\.(dxf|pdf)$/i, '') || 'cad-network';
      const u4Path = dxfState.compIndex === 0 && dxfState.extracted._u4Artifacts && dxfState.extracted._u4Artifacts.swmmPath;
      if (u4Path) {
        const r = await window.WaterLiteUniversal.saveSessionArtifact(u4Path, `${base}-swmm.inp`);
        if (r && r.ok && window.WL && window.WL.UI) { window.WL.UI.toast(`SWMM .inp सेव हुआ: ${r.path}`); return; }
      }
      const inp = window.WaterLiteUniversal.exportSwmmInpJS(dxfState.extracted, dxfState.compIndex);
      downloadFile(inp, `${base}-swmm.inp`, 'text/plain');
    });
  }

  if (exportCleanDxfBtn) {
    exportCleanDxfBtn.addEventListener('click', async () => {
      const p = dxfState.extracted && dxfState.extracted._u4Artifacts && dxfState.extracted._u4Artifacts.cleanDxfPath;
      if (!p || !window.WaterLiteUniversal) return;
      const base = dxfState.fileName.replace(/\.(dxf|pdf)$/i, '') || 'cad-network';
      const r = await window.WaterLiteUniversal.saveSessionArtifact(p, `${base}-clean.dxf`);
      if (r && r.ok && window.WL && window.WL.UI) window.WL.UI.toast(`Clean DXF सेव हुआ: ${r.path}`);
    });
  }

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
    const base = dxfState.fileName.replace(/\.(dxf|pdf)$/i, '') || 'cad-network';
    downloadFile(JSON.stringify(payload, null, 2), `${base}-topology.json`, 'application/json');
  });

  /** Every length, pressure and cost rests on the scale: ask before loading a network whose scale nobody knows. */
  function askAboutScale(next) {
    const isHi = document.documentElement.lang === 'hi';
    window.WL.UI.openModal(
      isHi ? '📏 स्केल अज्ञात है' : '📏 The scale is unknown',
      `<div style="font-size:13px;line-height:1.55">${isHi
        ? 'नक्शे में इतने पाइप की लंबाई नहीं मिली कि स्केल पक्का हो। स्केल दिए बिना लोड करने पर लंबाई, दबाव और लागत ग़लत आ सकती हैं। बाद में Tab ② में किसी एक पाइप की असली लंबाई लिखकर भी स्केल दे सकते हैं।'
        : 'Too few pipe lengths are printed in the drawing to prove its scale. Loaded without a scale, lengths, pressures and costs may be wrong. You can also give the scale later in Tab ②, by the real length of one pipe.'}</div>`,
      [
        { label: isHi ? 'बिना स्केल लोड करें' : 'Load without scale', cls: 'btn', onClick: () => { window.WL.UI.closeModal(); next(); } },
        { label: isHi ? 'स्केल दें' : 'Set scale', cls: 'btn-primary', onClick: () => { window.WL.UI.closeModal(); startScalePick(); } }
      ],
      { warnGlow: true }
    );
  }

  document.getElementById('dxfLoadBtn').addEventListener('click', function onLoadClick(ev, scaleAsked) {
    if (!dxfState.extracted || !window.WaterLiteApp) return;
    const asOld = Boolean(window.WL && window.WL.OldNetworkUI && window.WL.OldNetworkUI.expectsDrawing());
    if (ev && !scaleAsked && !asOld && window.WaterLiteUniversal && window.WaterLiteUniversal.needsScale(dxfState.extracted)) {
      askAboutScale(() => onLoadClick(ev, true));
      return;
    }
    const cfg = dxfState.extracted.finalizeChoices;
    const conv = window.WaterLiteDXF.toWaterLiteNetwork(dxfState.extracted, {
      name: dxfState.fileName.replace(/\.(dxf|pdf)$/i, ''),
      componentIndex: dxfState.compIndex,
      maxNodes: 50000,
      autoAssignSource: cfg.autoAssignSource
    });
    // Loaded without a scale: the project remembers it, and says so until one is given
    if (window.WaterLiteUniversal && window.WaterLiteUniversal.needsScale(dxfState.extracted)) conv.network.settings.scaleUnknown = true;
    if (asOld) { closeModal(); window.WL.OldNetworkUI.receive(conv.network, dxfState.fileName); return; } // it is laid beside the open project
    let revised = null;
    const load = () => {
      if (window.WL && window.WL.UI) window.WL.UI.withBusy('कैनवास पर नया नेटवर्क लोड हो रहा है…', runLoad);
      else runLoad();
    };
    // The same town again is a revision of the open project; anything else replaces it, and unsaved work is asked about first
    const asNew = () => { if (window.WaterLiteApp.guardUnsaved) window.WaterLiteApp.guardUnsaved(load); else load(); };
    const how = { asNew, revise: (match, opts) => { revised = { match, opts }; load(); }, join: (match) => { revised = { match, sheet: true }; load(); } };
    if (!(window.WL && window.WL.CompareUI && window.WL.CompareUI.offerRevision(conv.network, how))) asNew();

    function runLoad() {
      if (conv.truncated) {
        alert('Network exceeds 50,000 nodes. Loaded first 50,000 nodes onto canvas (use Nodes/Network CSV or JSON export for 100%).');
      }
      closeModal();
      // Always attach lightweight 1:1 Infinite-Zoom Live Vector Reference for BOTH PDF & DXF
      // (powers the top-right Real-Time Reference PiP Window even when main canvas underlay is OFF!)
      const isPdfFile = Boolean(dxfState.parsed && dxfState.parsed.meta && dxfState.parsed.meta.isPdf);
      const isScannedPdf = Boolean(dxfState.parsed && dxfState.parsed.meta && dxfState.parsed.meta.isScanned);
      const canBuildVecRef = Boolean(!isScannedPdf && dxfState.parsed && dxfState.parsed.raw && window.WaterLitePDF && window.WaterLitePDF.buildVectorUnderlayData);
      if (window.WL && window.WL.State) window.WL.State.store.underlay = null;
      if (revised) {
        // The project keeps its own place on the canvas; the drawing behind it is laid there too
        const { put, turn } = revised.match, t = conv.coordTransform, open = window.WL.State.store.network;
        if (revised.sheet) {
          const r = window.WL.Compare.joinSheet(open, conv.network, revised.match);
          window.WaterLiteApp.reviseNetwork(r.network, { added: r.added, pipes: r.pipes });
        } else window.WaterLiteApp.reviseNetwork(window.WL.Compare.revise(open, conv.network, revised.match, revised.opts));
        // The picture behind the network cannot be turned: better none than one that lies wrong
        if (Math.abs(turn) > 0.5) conv.coordTransform = null;
        else Object.assign(t, { scale: t.scale * put.c, offsetX: t.offsetX * put.c + put.dx, offsetY: t.offsetY * put.c + put.dy });
      } else {
        window.WaterLiteApp.loadExternalNetwork(conv.network, {
          highlightEstimatedGl: cfg.highlightEstimatedGl
        });
      }
      if (canBuildVecRef && window.WL && window.WL.State && conv.coordTransform) {
        const vu = window.WaterLitePDF.buildVectorUnderlayData(dxfState.parsed, {
          unitScale: parseFloat(scaleSelect.value) || 1.0,
          coordTransform: conv.coordTransform
        });
        if (vu) {
          window.WL.State.store.underlay = Object.assign(vu, {
            name: dxfState.fileName + (isPdfFile ? ' (Live Vector PDF)' : ' (Live DXF)'),
            sourceKind: isPdfFile ? 'PDF' : 'DXF',
            opacity: 0.62,
            visible: Boolean(isPdfFile && cfg.attachPdfUnderlay),
            pipVisible: true,
            pipZoomMul: 1.0,
            pipSizeMode: 1,
            pipExpanded: true,
            showTexts: true
          });
          if (window.WL.Canvas) window.WL.Canvas.render();
          if (window.WaterLiteApp && window.WaterLiteApp.switchTab) window.WaterLiteApp.switchTab('network');
        }
      } else if (window.WL && window.WL.State && conv.coordTransform) {
        // Universal v4.5 Engine: attach 1:1 Original PDF (full-page crisp raster + on-demand deep-zoom PyMuPDF tiles)
        // OR deferred Live DXF Vector Reference so Top-Right Live Reference Window works for EVERY file!
        const ext = dxfState.extracted;
        const u4Art = ext && ext._u4Artifacts;
        const m = (ext && ext.metrics) || {};
        const ct = conv.coordTransform;
        const scU = Number(ext && ext.scaleMetersPerUnit) || 1.0;
        if (u4Art && u4Art.pipImageDataUrl && Number(m.pageWidthPt) > 0 && Number(m.pageHeightPt) > 0) {
          const pgW = Number(m.pageWidthPt) * scU;
          const pgH = Number(m.pageHeightPt) * scU;
          const uMinX = ct.offsetX + (0 - ct.minX) * ct.scale;
          const uMaxX = ct.offsetX + (pgW - ct.minX) * ct.scale;
          const uMinY = ct.offsetY + (ct.maxY - pgH) * ct.scale;
          const uMaxY = ct.offsetY + (ct.maxY - 0) * ct.scale;
          const img = new Image();
          const uObj = {
            kind: 'raster',
            isPdf: true,
            sourceKind: 'PDF',
            name: dxfState.fileName + ' (Original PDF)',
            img,
            dataUrl: u4Art.pipImageDataUrl,
            minX: uMinX,
            maxX: uMaxX,
            minY: uMinY,
            maxY: uMaxY,
            u4PdfPath: u4Art.sourcePdfPath || null,
            u4PageIndex: Number(m.pageIndex) || 0,
            u4PageW: Number(m.pageWidthPt),
            u4PageH: Number(m.pageHeightPt),
            opacity: 0.62,
            visible: Boolean(cfg.attachPdfUnderlay),
            pipVisible: true,
            pipZoomMul: 1.0,
            pipSizeMode: 1,
            pipExpanded: true
          };
          window.WL.State.store.underlay = uObj;
          img.onload = () => {
            if (window.WL.State.store.underlay === uObj && window.WL.Canvas) window.WL.Canvas.render();
          };
          img.src = u4Art.pipImageDataUrl;
          if (window.WL.Canvas) window.WL.Canvas.render();
          if (window.WaterLiteApp && window.WaterLiteApp.switchTab) window.WaterLiteApp.switchTab('network');
        } else if (!dxfState.isPdf && dxfState.rawFileBytes && window.WaterLiteDXF && window.WaterLitePDF && window.WaterLitePDF.buildVectorUnderlayData) {
          const rawBytesSnap = dxfState.rawFileBytes;
          const fileNameSnap = dxfState.fileName;
          const ctSnap = Object.assign({}, ct);
          const uScaleSnap = scU;
          const netSnap = window.WL.State.store.network;
          if (window.WaterLiteApp && window.WaterLiteApp.switchTab) window.WaterLiteApp.switchTab('network');
          setTimeout(() => {
            try {
              if (window.WL.State.store.network !== netSnap) return;
              const dxfText = new TextDecoder('iso-8859-1').decode(rawBytesSnap);
              const parsedDxf = window.WaterLiteDXF.parseDXF(dxfText);
              const vu = window.WaterLitePDF.buildVectorUnderlayData(parsedDxf, {
                unitScale: uScaleSnap,
                coordTransform: ctSnap
              });
              if (vu && window.WL.State.store.network === netSnap) {
                window.WL.State.store.underlay = Object.assign(vu, {
                  name: fileNameSnap + ' (Live DXF)',
                  sourceKind: 'DXF',
                  isPdf: false,
                  opacity: 0.62,
                  visible: false,
                  pipVisible: true,
                  pipZoomMul: 1.0,
                  pipSizeMode: 1,
                  pipExpanded: true,
                  showTexts: true
                });
                if (window.WL.Canvas) window.WL.Canvas.render();
                if (window.WL.Main && window.WL.Main.ctxApi && window.WL.State.store.activeTab === 'network') {
                  window.WL.Main.ctxApi.renderActiveTab();
                }
              }
            } catch (e) {
              console.warn('Deferred DXF Live PiP underlay skipped:', e);
            }
          }, 40);
        }
      }
    }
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
    if (e.key !== 'Escape' || modal.classList.contains('hidden')) return;
    // Escape inside Studio ONLY cancels active map tool (Calibration / Select Similar) — NEVER closes the Studio window!
    e.preventDefault();
    if (dxfState.calibMode) {
      exitCalibMode();
    } else if (dxfState.scalePick) {
      exitScalePick();
    } else if (dxfState.similarMatch) {
      dxfState.similarMatch = null;
      updateSimilarBar();
      netMap.draw();
    } else if (dxfState.similarMode) {
      exitSimilarMode();
    }
  });

  window.addEventListener('resize', redrawActivePreviewMap);
  window.WL = window.WL || {};
  window.WL.DxfStudio = { open: openModal, close: closeModal };
})();
