/**
 * WaterLite v3.1 — Ground-Up Interactive CAD/GIS Canvas Controller
 * Coordinates:
 *  - WL.Viewport (smooth 0.2% – 10,000% zoom, zero-crash Basemap Tiles)
 *  - WL.ZoneOverlay (OZ & DMA boundary polygons, closed valves & PravaahForge "Why this zone?" hover tooltips)
 *  - WL.CanvasRenderer (offscreen cached 60 FPS scene + Photoshop Marching-Ants overlay)
 *  - Continuous Pipe/Polyline Chaining (click→click→click; double-click/right-click/Esc to finish)
 *  - Photoshop-Style Lasso Selection (animated marching ants + floating Selection Action Bar, no auto-delete!)
 *  - Spot GL real local elevation interpolation + Select/Inspector edit
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Canvas = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  const spatialIdx = new root.WL.Spatial.SpatialViewportIndex(250);
  let canvas, ctx, stageEl, legendEl, coordsEl, hintEl, zoneTipEl, pinTipEl, selBarEl;
  let searchBoxEl, searchInputEl, searchDropEl, searchClearEl, searchKbdEl, activePinChipEl;
  let kmlPanelEl, kmlTitleEl, kmlBodyEl, kmlShowAllBtn, kmlHideAllBtn, kmlMinBtn, kmlRestoreBtn;
  let kmlPanelMinimized = false, lastKmlPanelKey = '';
  let pipWrapEl, pipCanvas, pipCtx, pipTitleEl, pipModeEl, pipFootEl, pipZoomOutBtn, pipZoomBtn, pipZoomInBtn, pipSizeBtn, pipCloseBtn, pipRestoreBtn;
  let pipRafId = 0, lastPipTitle = '', lastPipMode = '', lastPipFoot = '';
  let sceneCanvas = null, sceneCtx = null;

  let isPanning = false, dragNode = null, dragTubewell = null, dragOverlay = null, panStart = { x: 0, y: 0 }, mergeFirstId = null;
  let panClickCandidate = null;
  let pendingPtsRedo = [], pendingPtsRedoTool = '';
  let activeChain = null; // { tool, baseNetworkSnap, baseZoningSnap, steps: [], redoSteps: [] }
  let isFreehandLasso = false, lastFreehandScr = { x: 0, y: 0 };
  let georefDrag = null; // { mode: 'move'|'rot'|'tl'|...|'pin', pinIdx, startWorld, initAl, startAng, startDist }
  let gaBarEl, gaLatLngIn, gaStatusEl, gaPinBtn, gaUndoPinBtn, gaRedoPinBtn, gaLockScaleChk, gaKeepLenChk;
  let mouseWorld = { x: 0, y: 0 }, mouseInCanvas = false;
  let hoveredSnapNode = null;
  let pinHovered = false, lastPinTipKey = '';
  let searchMatches = [], searchActiveIdx = -1;

  let spatialDirty = true;
  let indexedNetRef = null, indexedNodeCount = -1, indexedLinkCount = -1;
  let sceneDirty = true;
  let rafId = 0, pendingSceneRedraw = false;
  let antsRafId = 0, antsOffset = 0, antsLastTs = 0, animNowTs = 0;
  let lastLegendHtml = '', lastCursor = '', lastZoneTipKey = '';

  function S() { return root.WL.State.store; }
  function Sp() { return root.WL.Spatial; }
  function esc(s) { return Sp().escHtml(s); }
  function Vp() { return root.WL.Viewport; }
  function Zo() { return root.WL.ZoneOverlay; }
  function Rn() { return root.WL.CanvasRenderer; }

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

  function needsOverlayAnimation() {
    const st = S();
    return Boolean(
      (st.zoneMergeFrom && st.viewMode === 'zones' && st.module === 'water') ||
      (Array.isArray(st.lassoSelectionPoly) && st.lassoSelectionPoly.length >= 3) ||
      (st.tool === 'lasso' && st.pendingPts && st.pendingPts.length >= 1) ||
      (st.activePin && Number.isFinite(st.activePin.x) && Number.isFinite(st.activePin.y))
    );
  }

  function ensureAntsLoop() {
    if (!needsOverlayAnimation()) {
      if (antsRafId) { cancelAnimationFrame(antsRafId); antsRafId = 0; }
      return;
    }
    if (antsRafId) return;
    const tick = (ts) => {
      if (!needsOverlayAnimation()) { antsRafId = 0; return; }
      if (!antsLastTs || ts - antsLastTs >= 33) { // Smooth ~30 FPS marching ants & pinpoint pulse
        antsLastTs = ts;
        animNowTs = Date.now();
        antsOffset = (antsOffset + 1.2) % 24;
        renderInternal(false);
      }
      antsRafId = requestAnimationFrame(tick);
    };
    antsRafId = requestAnimationFrame(tick);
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
    const allPts = [];
    if (net) {
      const hiddenLy = new Set();
      const hiddenIt = new Set();
      (net.kmlLayers || []).forEach((ly) => {
        if (ly.visible === false) hiddenLy.add(ly.id);
        (ly.items || []).forEach((it) => { if (it.visible === false) hiddenIt.add(it.id); });
      });
      const shown = (o) => (!o || (!o.kmlLayerId || !hiddenLy.has(o.kmlLayerId)) && (!o.kmlItemId || !hiddenIt.has(o.kmlItemId)));
      const addPt = (p, vis) => { allPts.push(p); if (vis) pts.push(p); };
      (net.nodes || []).forEach((n) => addPt({ x: n.x, y: n.y }, shown(n)));
      (net.roads || []).forEach((r) => { const v = shown(r); (r.points || []).forEach((p) => addPt(p, v)); });
      (net.boundaries || []).forEach((b) => { const v = shown(b); (b.points || []).forEach((p) => addPt(p, v)); });
      (net.wardsPoly || []).forEach((w) => { const v = shown(w); (w.points || []).forEach((p) => addPt(p, v)); });
      (net.zonePolys || []).forEach((z) => { const v = shown(z); (z.points || []).forEach((p) => addPt(p, v)); });
      (net.barriers || []).forEach((b) => { const v = shown(b); (b.points || []).forEach((p) => addPt(p, v)); });
      (net.spots || []).forEach((s) => addPt({ x: s.x, y: s.y }, shown(s)));
      (net.tubewells || []).forEach((t) => addPt({ x: t.x, y: t.y }, true));
    }
    Vp().fitPoints(pts.length ? pts : allPts, stageEl.clientWidth || 800, stageEl.clientHeight || 500);
    updateCoordsReadout();
    render();
  }

  function zoomTo(wx, wy, targetZoom = 1.8) {
    if (!stageEl) return;
    Vp().zoomToWorld(wx, wy, stageEl.clientWidth || 800, stageEl.clientHeight || 500, targetZoom);
    updateCoordsReadout();
    render();
  }

  function zoomExact(wx, wy, targetZoom) {
    if (!stageEl) return;
    const w = stageEl.clientWidth || 800;
    const h = stageEl.clientHeight || 500;
    const v = S().view;
    const z = Math.max(Vp().MIN_ZOOM, Math.min(Vp().MAX_ZOOM, Number(targetZoom) || 6.0));
    v.zoom = z;
    v.x = w * 0.5 - wx * z;
    v.y = h * 0.5 - wy * z;
    updateCoordsReadout();
    render();
  }

  function hidePinTooltip() {
    if (pinTipEl) pinTipEl.classList.add('hidden');
    if (pinHovered) {
      pinHovered = false;
      lastPinTipKey = '';
      scheduleRender(false);
    }
  }

  function updateActivePinChip() {
    if (!activePinChipEl) return;
    const st = S();
    const pin = st.activePin;
    if (!pin) {
      activePinChipEl.classList.add('hidden');
      activePinChipEl.innerHTML = '';
      return;
    }
    const isHi = st.lang !== 'en';
    const sev = pin.severity || 'warn';
    activePinChipEl.className = `active-pin-chip sev-${sev}`;
    const icon = sev === 'error' ? '🔴' : sev === 'info' ? '📍' : '⚠️';
    const label = pin.shortLabel || pin.title || '';
    activePinChipEl.innerHTML = `
      <span class="apc-txt" id="apcFocusBtn" title="${Sp().escHtml(isHi ? 'पुनः केंद्रित करें' : 'Re-center on pinpoint')}">${icon} ${Sp().escHtml(label)}</span>
      <button type="button" class="apc-btn" id="apcZoomBtn" title="${Sp().escHtml(isHi ? 'ज़ूम करें' : 'Zoom to pin')}">⤢</button>
      <button type="button" class="apc-btn" id="apcCloseBtn" title="${Sp().escHtml(isHi ? 'पिन हटाएँ (Esc)' : 'Dismiss pin (Esc)')}">✕</button>
    `;
    const recenter = () => {
      if (pin.kind === 'issue' && pin.rawProblem) focusProblem(pin.rawProblem);
      else if (pin.kind === 'node' && pin.nodeId) focusFeature('node', pin.nodeId);
      else if (pin.kind === 'link' && pin.linkId) focusFeature('link', pin.linkId);
      else zoomExact(pin.x, pin.y, pin.idealZoom || 10);
    };
    const fEl = activePinChipEl.querySelector('#apcFocusBtn');
    const zEl = activePinChipEl.querySelector('#apcZoomBtn');
    const cEl = activePinChipEl.querySelector('#apcCloseBtn');
    if (fEl) fEl.addEventListener('click', recenter);
    if (zEl) zEl.addEventListener('click', recenter);
    if (cEl) cEl.addEventListener('click', clearActivePin);
  }

  function clearActivePin() {
    const st = S();
    if (!st.activePin) return;
    st.activePin = null;
    pinHovered = false;
    lastPinTipKey = '';
    if (pinTipEl) pinTipEl.classList.add('hidden');
    updateActivePinChip();
    ensureAntsLoop();
    scheduleRender(false);
  }

  function getPolylineMidAndSpan(pts) {
    if (!pts || !pts.length) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let totalLen = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      if (i > 0) totalLen += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
    }
    let mid = { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };
    if (totalLen > 1e-3) {
      let acc = 0, half = totalLen * 0.5;
      for (let i = 1; i < pts.length; i++) {
        const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        if (acc + seg >= half && seg > 1e-6) {
          const t = (half - acc) / seg;
          mid = { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
          break;
        }
        acc += seg;
      }
    }
    return { x: mid.x, y: mid.y, span: Math.max(maxX - minX, maxY - minY, totalLen) };
  }

  function focusProblem(problem) {
    if (!problem || !stageEl) return;
    const st = S();
    const net = st.network || {};
    const nodes = net.nodes || [];
    const links = net.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const w = stageEl.clientWidth || 800;
    const h = stageEl.clientHeight || 500;
    const minDim = Math.min(w, h);

    let px = Number(problem.x);
    let py = Number(problem.y);
    let x1 = problem.x1, y1 = problem.y1, x2 = problem.x2, y2 = problem.y2;
    let distM = problem.distM;
    let targetZoom = Math.min(14, Math.max(6.5, minDim / 64));

    if (problem.kind === 'near_gap') {
      const a = problem.nodeId ? nodeMap.get(problem.nodeId) : null;
      const b = problem.nodeId2 ? nodeMap.get(problem.nodeId2) : null;
      if (a && b) {
        x1 = a.x; y1 = a.y; x2 = b.x; y2 = b.y;
        px = (a.x + b.x) * 0.5;
        py = (a.y + b.y) * 0.5;
        distM = Number(Math.hypot(b.x - a.x, b.y - a.y).toFixed(1));
      }
      const d = Number.isFinite(Number(distM)) ? Number(distM) : (Number.isFinite(x1) && Number.isFinite(x2) ? Math.hypot(x2 - x1, y2 - y1) : 5);
      // Adaptive close-up zoom: even a 1.3m gap becomes ~20-32px wide with full surrounding street context!
      const viewSpan = Math.max(d * 3.6, 34);
      targetZoom = Math.min(22, Math.max(1.6, minDim / viewSpan));
    } else if (problem.linkId) {
      const lk = links.find((l) => l.id === problem.linkId);
      if (lk) {
        const pts = (Array.isArray(lk.vertices) && lk.vertices.length >= 2)
          ? lk.vertices
          : [nodeMap.get(lk.from), nodeMap.get(lk.to)].filter(Boolean);
        const ms = getPolylineMidAndSpan(pts);
        if (ms) {
          px = ms.x; py = ms.y;
          targetZoom = Math.min(16, Math.max(1.8, minDim / Math.max(ms.span * 2.5, 42)));
        }
        st.selected = { kind: 'link', id: lk.id };
        root.WL.State.bus.emit('selection:changed', st.selected);
      }
    } else if (problem.nodeId) {
      const nd = nodeMap.get(problem.nodeId);
      if (nd) {
        px = nd.x; py = nd.y;
        st.selected = { kind: 'node', id: nd.id };
        root.WL.State.bus.emit('selection:changed', st.selected);
      }
    }

    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const adv = root.WL.Layout && root.WL.Layout.describeProblemAdvice
      ? root.WL.Layout.describeProblemAdvice(problem, st.lang, st.module === 'sewer')
      : { severity: problem.severity || 'warn', badge: problem.kind || 'issue', title: problem.msg || 'Issue', problemText: problem.msg || '', fixText: '' };

    const shortLabel = problem.kind === 'near_gap' && problem.label && problem.label2
      ? `${problem.label} ↔ ${problem.label2} (${distM ?? '?'}m)`
      : (problem.label ? `${problem.kind}: ${problem.label}` : (adv.badge || 'Issue'));

    st.activePin = {
      kind: 'issue',
      issueKind: problem.kind || 'issue',
      severity: adv.severity || problem.severity || 'warn',
      x: px, y: py,
      x1, y1, x2, y2, distM,
      nodeId: problem.nodeId || null,
      nodeId2: problem.nodeId2 || null,
      linkId: problem.linkId || null,
      label: problem.label || '',
      label2: problem.label2 || '',
      shortLabel,
      title: adv.title,
      idealZoom: targetZoom,
      rawProblem: problem
    };
    animNowTs = Date.now();
    hidePinTooltip();
    updateActivePinChip();
    zoomExact(px, py, targetZoom);
    ensureAntsLoop();
  }

  function focusFeature(kind, id) {
    if (!stageEl || !id) return;
    const st = S();
    const net = st.network || {};
    const nodes = net.nodes || [];
    const links = net.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const w = stageEl.clientWidth || 800;
    const h = stageEl.clientHeight || 500;
    const minDim = Math.min(w, h);

    if (kind === 'node') {
      const nd = nodeMap.get(id);
      if (!nd || !Number.isFinite(nd.x) || !Number.isFinite(nd.y)) return;
      const targetZoom = Math.min(14, Math.max(6.5, minDim / 68));
      st.selected = { kind: 'node', id: nd.id };
      st.activePin = {
        kind: 'node',
        severity: 'info',
        x: nd.x, y: nd.y,
        nodeId: nd.id,
        label: nd.label || nd.id,
        shortLabel: nd.label || nd.id,
        title: nd.label || nd.id,
        idealZoom: targetZoom
      };
      root.WL.State.bus.emit('selection:changed', st.selected);
      animNowTs = Date.now();
      hidePinTooltip();
      updateActivePinChip();
      zoomExact(nd.x, nd.y, targetZoom);
      ensureAntsLoop();
    } else if (kind === 'link') {
      const lk = links.find((l) => l.id === id);
      if (!lk) return;
      const pts = (Array.isArray(lk.vertices) && lk.vertices.length >= 2)
        ? lk.vertices
        : [nodeMap.get(lk.from), nodeMap.get(lk.to)].filter(Boolean);
      const ms = getPolylineMidAndSpan(pts);
      if (!ms) return;
      const targetZoom = Math.min(16, Math.max(1.5, minDim / Math.max(ms.span * 2.4, 48)));
      st.selected = { kind: 'link', id: lk.id };
      st.activePin = {
        kind: 'link',
        severity: 'info',
        x: ms.x, y: ms.y,
        linkId: lk.id,
        label: lk.label || lk.id,
        shortLabel: `${lk.label || lk.id}${lk.diameter ? ` (Ø${lk.diameter})` : ''}`,
        title: lk.label || lk.id,
        idealZoom: targetZoom
      };
      root.WL.State.bus.emit('selection:changed', st.selected);
      animNowTs = Date.now();
      hidePinTooltip();
      updateActivePinChip();
      zoomExact(ms.x, ms.y, targetZoom);
      ensureAntsLoop();
    }
  }

  function isCursorOverActivePin(sx, sy) {
    const st = S();
    const pin = st.activePin;
    if (!pin || !Number.isFinite(pin.x) || !Number.isFinite(pin.y)) return false;
    const w2s = Vp().worldToScreen;
    const sp = w2s(pin.x, pin.y);
    // Cover target ring, teardrop pin head, AND the "Hover" cue pill right above the pin!
    if (Math.hypot(sx - sp.x, sy - sp.y) <= 38) return true;
    if (Math.hypot(sx - sp.x, sy - (sp.y - 30)) <= 28) return true;
    if (Math.abs(sx - sp.x) <= 95 && sy >= sp.y - 76 && sy <= sp.y - 16) return true;
    if (Number.isFinite(pin.x1) && Number.isFinite(pin.y1) && Number.isFinite(pin.x2) && Number.isFinite(pin.y2)) {
      const s1 = w2s(pin.x1, pin.y1);
      const s2 = w2s(pin.x2, pin.y2);
      if (Math.hypot(sx - s1.x, sy - s1.y) <= 22 || Math.hypot(sx - s2.x, sy - s2.y) <= 22) return true;
      const pr = Sp().projectPointToSeg(sx, sy, s1.x, s1.y, s2.x, s2.y);
      if (pr.dist <= 16) return true;
    }
    if (pin.linkId && st.network && Array.isArray(st.network.links)) {
      const lk = st.network.links.find((l) => l.id === pin.linkId);
      if (lk) {
        const pts = (Array.isArray(lk.vertices) && lk.vertices.length >= 2)
          ? lk.vertices
          : [spatialIdx.nodeMap.get(lk.from), spatialIdx.nodeMap.get(lk.to)].filter(Boolean);
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = w2s(pts[i].x, pts[i].y);
          const p1 = w2s(pts[i + 1].x, pts[i + 1].y);
          const pr = Sp().projectPointToSeg(sx, sy, p0.x, p0.y, p1.x, p1.y);
          if (pr.dist <= 14) return true;
        }
      }
    }
    return false;
  }

  function buildPinTooltipHtml(pin) {
    const st = S();
    const isHi = st.lang !== 'en';
    const isSewer = st.module === 'sewer';
    const esc = Sp().escHtml;

    if (pin.kind === 'issue') {
      const adv = (root.WL.Layout && root.WL.Layout.describeProblemAdvice && pin.rawProblem)
        ? root.WL.Layout.describeProblemAdvice(pin.rawProblem, st.lang, isSewer)
        : { severity: pin.severity || 'warn', badge: pin.issueKind || 'issue', title: pin.title || 'Issue', problemText: '', fixText: '' };
      const sevCls = adv.severity === 'error' ? 'err' : 'warn';
      return `
        <div class="pt-head">
          <span class="badge ${sevCls}">${esc(adv.badge || pin.issueKind || 'QA')}</span>
          <span>${esc(adv.title)}</span>
        </div>
        <div class="pt-problem">
          <div class="pt-sec-lbl">⚠️ ${isHi ? 'क्या दिक्कत है?' : 'What is the issue?'}</div>
          <div>${esc(adv.problemText)}</div>
        </div>
        <div class="pt-fix">
          <div class="pt-sec-lbl">✅ ${isHi ? 'सुझाया गया उपाय' : 'Suggested Fix'}</div>
          <div>${esc(adv.fixText)}</div>
        </div>
        <div class="pt-foot">
          <span>X: ${Number(pin.x).toFixed(1)}, Y: ${Number(pin.y).toFixed(1)}</span>
          <span>${isHi ? 'Esc दबाकर पिन हटाएँ' : 'Press Esc to dismiss'}</span>
        </div>`;
    }

    const net = st.network || {};
    const res = st.results;
    if (pin.kind === 'node') {
      const nd = (net.nodes || []).find((n) => n.id === pin.nodeId);
      if (!nd) return '';
      const nr = res && res.nodeResults ? res.nodeResults[nd.id] : null;
      const deg = (net.links || []).reduce((c, l) => c + (l.from === nd.id || l.to === nd.id ? 1 : 0), 0);
      const glStr = Number.isFinite(Number(nd.elevation)) ? `${Number(nd.elevation).toFixed(2)} m` : '—';
      const extraRow = isSewer
        ? `<div><span>IL:</span><b>${nd.il != null ? Number(nd.il).toFixed(2) + ' m' : '—'}</b></div><div><span>${isHi ? 'गहराई' : 'Depth'}:</span><b>${(nd.il != null && Number.isFinite(Number(nd.elevation))) ? (Number(nd.elevation) - Number(nd.il)).toFixed(2) + ' m' : '—'}</b></div>`
        : `<div><span>${isHi ? 'मांग' : 'Demand'}:</span><b>${Number(nd.demand || 0).toFixed(3)} L/s</b></div><div><span>${isHi ? 'प्रेशर' : 'Pressure'}:</span><b>${nr && Number.isFinite(nr.pressure) ? nr.pressure.toFixed(2) + ' m' : '—'}</b></div>`;
      return `
        <div class="pt-head">
          <span class="badge info">${esc(nd.type || 'junction')}</span>
          <span>${esc(nd.label || nd.id)}</span>
        </div>
        <div class="zt-grid">
          <div><span>GL:</span><b>${glStr}</b></div>
          <div><span>${isHi ? 'ज़ोन' : 'Zone'}:</span><b>${esc(nd.zone || '—')}</b></div>
          ${extraRow}
          <div><span>${isHi ? 'जुड़े पाइप' : 'Connected'}:</span><b>${deg}</b></div>
          <div><span>ID:</span><b>${esc(nd.id)}</b></div>
        </div>
        <div class="pt-foot">
          <span>${isHi ? 'बाएँ Inspector से एडिट करें' : 'Edit in left Inspector'}</span>
          <span>Esc: ${isHi ? 'हटाएँ' : 'Clear'}</span>
        </div>`;
    }

    if (pin.kind === 'link') {
      const lk = (net.links || []).find((l) => l.id === pin.linkId);
      if (!lk) return '';
      const lr = res && res.linkResults ? res.linkResults[lk.id] : null;
      const a = spatialIdx.nodeMap.get(lk.from), b = spatialIdx.nodeMap.get(lk.to);
      const spanLbl = `${a ? (a.label || a.id) : lk.from} → ${b ? (b.label || b.id) : lk.to}`;
      const sg = lk.surge || null;
      const surgeRow = (!isSewer && sg)
        ? `<div><span>${isHi ? 'वाटर हैमर' : 'Hammer ΔH'}:</span><b>+${sg.surgeHeadM} m</b></div><div><span>${isHi ? 'पीक सर्ज' : 'Peak Surge'}:</span><b${sg.overMop ? ' style="color:#ef4444"' : ''}>${sg.maxTotalHeadM} / ${sg.allowableMopM} m</b></div>`
        : '';
      return `
        <div class="pt-head">
          <span class="badge info">${esc(lk.type || 'pipe')}</span>
          <span>${esc(lk.label || lk.id)}</span>
          ${lk.pressureClass ? `<span class="badge ${sg && sg.overMop ? 'err' : 'ok'}" style="margin-left:auto">${esc(lk.pressureClass)}</span>` : ''}
        </div>
        <div class="zt-grid">
          <div><span>${isHi ? 'व्यास (Dia)' : 'Diameter'}:</span><b>Ø${lk.diameter ?? '—'} mm</b></div>
          <div><span>${isHi ? 'लंबाई' : 'Length'}:</span><b>${lk.length ?? '—'} m</b></div>
          <div><span>${isHi ? 'सामग्री' : 'Material'}:</span><b>${esc(lk.material || '—')}</b></div>
          <div><span>${isHi ? 'बहाव' : 'Flow'}:</span><b>${lr && lr.flowLps != null ? Math.abs(lr.flowLps).toFixed(2) + ' L/s' : '—'}</b></div>
          <div><span>${isHi ? 'वेग' : 'Velocity'}:</span><b>${!isSewer && lr && lr.active === false ? (isHi ? 'पानी नहीं' : 'no water') : lr && lr.velocity != null ? lr.velocity.toFixed(2) + ' m/s' : '—'}</b></div>
          <div><span>${isSewer ? 'd/D' : (isHi ? 'हेडलॉस' : 'Headloss')}:</span><b>${lr ? (isSewer ? (lr.depthRatio != null ? lr.depthRatio.toFixed(2) : '—') : (lr.headloss != null ? Math.abs(lr.headloss).toFixed(2) + ' m' : '—')) : '—'}</b></div>
          ${surgeRow}
        </div>
        <div class="pt-foot">
          <span>${esc(spanLbl)}</span>
          <span>Esc: ${isHi ? 'हटाएँ' : 'Clear'}</span>
        </div>`;
    }
    return '';
  }

  function updatePinTooltip(clientX, clientY, sx, sy) {
    if (!pinTipEl) return false;
    const st = S();
    if (!st.activePin || isPanning || dragNode || isFreehandLasso || georefDrag || !mouseInCanvas) {
      hidePinTooltip();
      return false;
    }
    const over = isCursorOverActivePin(sx, sy);
    if (!over) {
      hidePinTooltip();
      return false;
    }
    const key = `${st.activePin.kind}:${st.activePin.shortLabel}:${st.lang}:${st.networkVersion || 0}`;
    if (!pinHovered || key !== lastPinTipKey) {
      pinHovered = true;
      lastPinTipKey = key;
      pinTipEl.className = `pin-tooltip sev-${st.activePin.severity || 'warn'}`;
      pinTipEl.innerHTML = buildPinTooltipHtml(st.activePin);
      scheduleRender(false);
    }
    const pad = 16;
    const tipW = pinTipEl.offsetWidth || 300;
    const tipH = pinTipEl.offsetHeight || 170;
    const left = (clientX + 22 + tipW > window.innerWidth - pad)
      ? Math.max(pad, clientX - tipW - 20)
      : clientX + 22;
    const top = Math.max(pad, Math.min(window.innerHeight - tipH - pad, clientY - 18));
    pinTipEl.style.left = left + 'px';
    pinTipEl.style.top = top + 'px';
    return true;
  }

  function validateActivePinAfterChange() {
    const st = S();
    const pin = st.activePin;
    if (!pin || !st.network) return;
    if (pin.kind === 'issue' && pin.rawProblem && root.WL.Layout && root.WL.Layout.inspectProblems) {
      if (['near_gap', 'isolated_node', 'missing_gl', 'zero_len', 'broken_link'].includes(pin.issueKind)) {
        const gapM = (st.waterCriteria && st.waterCriteria.gapWarnM) || 50;
        const qa = root.WL.Layout.inspectProblems(st.network, gapM);
        const stillThere = qa.problems.find((p) => p.kind === pin.issueKind && p.id === pin.rawProblem.id);
        if (!stillThere) {
          clearActivePin();
          return;
        }
      }
    } else if (pin.kind === 'node') {
      const nd = (st.network.nodes || []).find((n) => n.id === pin.nodeId);
      if (!nd) { clearActivePin(); return; }
      pin.x = nd.x; pin.y = nd.y;
    } else if (pin.kind === 'link') {
      const lk = (st.network.links || []).find((l) => l.id === pin.linkId);
      if (!lk) { clearActivePin(); return; }
    }
    updateActivePinChip();
    renderKmlLayersPanel();
  }

  function syncSearchLocale() {
    const st = S();
    const isHi = st.lang !== 'en';
    const isSewer = st.module === 'sewer';
    if (searchInputEl) {
      searchInputEl.placeholder = isHi
        ? (isSewer ? 'मैनहोल / सीवर खोजें (Ctrl+F)…' : 'जंक्शन / पाइप खोजें (Ctrl+F)…')
        : (isSewer ? 'Find manhole / conduit (Ctrl+F)…' : 'Find junction / pipe (Ctrl+F)…');
    }
    updateActivePinChip();
    renderKmlLayersPanel();
  }

  function closeSearchDropdown() {
    if (searchDropEl) searchDropEl.classList.add('hidden');
    searchActiveIdx = -1;
  }

  function renderSearchDropdown() {
    if (!searchDropEl || !searchInputEl) return;
    const st = S();
    const q = (searchInputEl.value || '').trim();
    if (searchClearEl) searchClearEl.classList.toggle('hidden', !q);
    if (!q) {
      searchMatches = [];
      closeSearchDropdown();
      return;
    }
    const isHi = st.lang !== 'en';
    const isSewer = st.module === 'sewer';
    searchMatches = (root.WL.Layout && root.WL.Layout.searchNetworkFeatures)
      ? root.WL.Layout.searchNetworkFeatures(st.network, q, { limit: 12, results: st.results, isSewer })
      : [];
    if (!searchMatches.length) {
      searchActiveIdx = -1;
      searchDropEl.innerHTML = `<div class="cs-empty">${isHi ? 'कोई जंक्शन या पाइप नहीं मिला' : 'No matching junction or pipe'}</div>`;
      searchDropEl.classList.remove('hidden');
      return;
    }
    if (searchActiveIdx < 0 || searchActiveIdx >= searchMatches.length) searchActiveIdx = 0;
    const esc = Sp().escHtml;
    searchDropEl.innerHTML = searchMatches.map((m, idx) => {
      let icon = '⬤';
      let kindTag = isSewer ? 'MH' : 'Node';
      let meta = '';
      if (m.kind === 'node') {
        if (m.subType && m.subType !== 'junction') {
          icon = isSewer ? '🏭' : '🏗️';
          kindTag = String(m.subType).toUpperCase();
        }
        const parts = [];
        if (m.gl != null) parts.push(`GL ${m.gl.toFixed(1)}m`);
        if (m.pressure != null) parts.push(`${m.pressure.toFixed(1)}m`);
        else if (m.zone) parts.push(m.zone);
        meta = parts.join(' • ');
      } else {
        icon = m.subType === 'pump' ? '⚙️' : m.subType === 'valve' ? '🔧' : '╱';
        kindTag = isSewer ? 'Conduit' : (m.subType === 'pipe' ? 'Pipe' : m.subType);
        const parts = [];
        if (m.diameter != null) parts.push(`Ø${m.diameter}`);
        if (m.length != null) parts.push(`${Math.round(m.length)}m`);
        if (m.material) parts.push(m.material);
        meta = parts.join(' • ');
      }
      return `<button type="button" class="cs-item${idx === searchActiveIdx ? ' active' : ''}" data-csidx="${idx}" role="option">
        <span class="cs-item-main">
          <span>${icon}</span>
          <span class="cs-item-lbl">${esc(m.label)}</span>
          <span class="cs-item-kind">${esc(kindTag)}</span>
        </span>
        <span class="cs-item-meta">${esc(meta)}</span>
      </button>`;
    }).join('');
    searchDropEl.classList.remove('hidden');
    searchDropEl.querySelectorAll('[data-csidx]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const idx = Number(btn.getAttribute('data-csidx'));
        selectSearchMatch(idx);
      });
    });
  }

  function selectSearchMatch(idx) {
    const m = searchMatches[idx];
    if (!m) return;
    if (searchInputEl) {
      searchInputEl.value = m.label;
      searchInputEl.blur();
    }
    if (searchClearEl) searchClearEl.classList.remove('hidden');
    closeSearchDropdown();
    focusFeature(m.kind, m.id);
  }

  function zoomToBounds(b) {
    if (!b || !stageEl || !Number.isFinite(b.minX) || !Number.isFinite(b.maxX)) return;
    const pts = [
      { x: b.minX, y: b.minY },
      { x: b.maxX, y: b.maxY }
    ];
    Vp().fitPoints(pts, stageEl.clientWidth || 800, stageEl.clientHeight || 500);
    updateCoordsReadout();
    render();
  }

  function deleteKmlLayer(layerId) {
    const net = S().network;
    if (!net || !layerId) return;
    root.WL.State.snapshotNetwork();
    const keep = (arr) => Array.isArray(arr) ? arr.filter((x) => x.kmlLayerId !== layerId) : arr;
    net.zonePolys = keep(net.zonePolys);
    net.wardsPoly = keep(net.wardsPoly);
    net.boundaries = keep(net.boundaries);
    net.roads = keep(net.roads);
    net.barriers = keep(net.barriers);
    net.spots = keep(net.spots);
    net.nodes = keep(net.nodes);
    net.kmlLayers = (net.kmlLayers || []).filter((l) => l.id !== layerId);
    markSpatialDirty();
    renderKmlLayersPanel();
    render();
    root.WL.State.bus.emit('network:changed', { reason: 'delete' });
  }

  function renderKmlLayersPanel(forceOpen) {
    if (!kmlPanelEl || !kmlBodyEl) return;
    const st = S();
    const layers = (st.network && Array.isArray(st.network.kmlLayers)) ? st.network.kmlLayers : [];
    if (forceOpen === true) kmlPanelMinimized = false;
    const isHi = st.lang !== 'en';
    const pipActive = Boolean(st.underlay && st.underlay.pipVisible !== false);
    const panelKey = !layers.length
      ? 'EMPTY'
      : `${st.lang}|${pipActive ? 1 : 0}|${kmlPanelMinimized ? 1 : 0}|` + layers.map((ly) =>
          `${ly.id}:${ly.visible !== false ? 1 : 0}:${ly.expanded !== false ? 1 : 0}:` +
          (ly.items || []).map((it) => (it.visible !== false ? '1' : '0')).join('')
        ).join(';');
    if (forceOpen !== true && panelKey === lastKmlPanelKey) return;
    lastKmlPanelKey = panelKey;

    if (!layers.length) {
      kmlPanelEl.classList.add('hidden');
      if (kmlRestoreBtn) kmlRestoreBtn.classList.add('hidden');
      kmlBodyEl.innerHTML = '';
      return;
    }
    kmlPanelEl.classList.toggle('below-pip', pipActive);
    if (kmlRestoreBtn) kmlRestoreBtn.classList.toggle('below-pip', pipActive);

    const visCnt = layers.filter((l) => l.visible !== false).length;
    if (kmlPanelMinimized) {
      kmlPanelEl.classList.add('hidden');
      if (kmlRestoreBtn) {
        kmlRestoreBtn.textContent = isHi ? `🌍 KML लेयर्स (${visCnt}/${layers.length})` : `🌍 KML Layers (${visCnt}/${layers.length})`;
        kmlRestoreBtn.classList.remove('hidden');
      }
      return;
    }
    if (kmlRestoreBtn) kmlRestoreBtn.classList.add('hidden');
    kmlPanelEl.classList.remove('hidden');
    if (kmlTitleEl) kmlTitleEl.textContent = isHi ? `🌍 KML लेयर्स (${visCnt}/${layers.length})` : `🌍 KML Layers (${visCnt}/${layers.length})`;
    if (kmlShowAllBtn) kmlShowAllBtn.textContent = isHi ? 'सभी' : 'All';
    if (kmlHideAllBtn) kmlHideAllBtn.textContent = isHi ? 'कोई नहीं' : 'None';

    const esc = Sp().escHtml;
    const kindIcon = (k) => k === 'polygon' ? '⬠' : k === 'line' ? '〰' : '📍';
    const safeHex = (c, fb = '#0284c7') => (/^#[0-9a-f]{3,8}$/i.test(String(c || '').trim()) ? String(c).trim() : fb);
    kmlBodyEl.innerHTML = layers.map((ly, li) => {
      const items = ly.items || [];
      const hasMultiItems = items.length > 1;
      const exp = ly.expanded !== false;
      const itemsHtml = (hasMultiItems && exp)
        ? `<div class="kl-items">${items.map((it, ii) => `
            <div class="kl-item">
              <input type="checkbox" data-kltogitem="${li}:${ii}" ${it.visible !== false && ly.visible !== false ? 'checked' : ''} />
              <span class="kl-dot" style="background:${safeHex(it.color || ly.color)}"></span>
              <span class="kl-item-name" data-klzoomitem="${li}:${ii}" title="${esc(it.name)}">${kindIcon(it.kind)} ${esc(it.name)}</span>
              <button type="button" class="kl-act" data-klzoomitem="${li}:${ii}" title="${isHi ? 'ज़ूम' : 'Zoom'}">⤢</button>
            </div>`).join('')}</div>`
        : '';
      return `<div class="kl-group">
        <div class="kl-row">
          ${hasMultiItems ? `<button type="button" class="kl-exp" data-klexp="${li}">${exp ? '▾' : '▸'}</button>` : '<span style="width:14px;flex-shrink:0"></span>'}
          <input type="checkbox" data-kltog="${li}" ${ly.visible !== false ? 'checked' : ''} />
          <span class="kl-dot" style="background:${safeHex(ly.color)}"></span>
          <span class="kl-name" data-klzoom="${li}" title="${esc(ly.parentPath ? `${ly.parentPath} / ${ly.name}` : ly.name)}">${esc(ly.name)}</span>
          <span class="kl-cnt">(${items.length || Number(ly.count) || 0})</span>
          <button type="button" class="kl-act" data-klzoom="${li}" title="${isHi ? 'ज़ूम करें' : 'Zoom to layer'}">⤢</button>
          <button type="button" class="kl-act" data-kldel="${li}" title="${isHi ? 'लेयर हटाएँ' : 'Remove layer'}">🗑</button>
        </div>
        ${itemsHtml}
      </div>`;
    }).join('');

    kmlBodyEl.querySelectorAll('[data-klexp]').forEach((b) => b.addEventListener('click', () => {
      const ly = layers[Number(b.getAttribute('data-klexp'))];
      if (!ly) return;
      ly.expanded = ly.expanded === false;
      renderKmlLayersPanel();
    }));
    kmlBodyEl.querySelectorAll('[data-kltog]').forEach((chk) => chk.addEventListener('change', () => {
      const ly = layers[Number(chk.getAttribute('data-kltog'))];
      if (!ly) return;
      ly.visible = chk.checked;
      (ly.items || []).forEach((it) => { it.visible = chk.checked; });
      renderKmlLayersPanel();
      render();
    }));
    kmlBodyEl.querySelectorAll('[data-kltogitem]').forEach((chk) => chk.addEventListener('change', () => {
      const [li, ii] = chk.getAttribute('data-kltogitem').split(':').map(Number);
      const ly = layers[li];
      const it = ly && ly.items && ly.items[ii];
      if (!it) return;
      it.visible = chk.checked;
      if (chk.checked) ly.visible = true;
      else if (ly.items.every((x) => x.visible === false)) ly.visible = false;
      renderKmlLayersPanel();
      render();
    }));
    kmlBodyEl.querySelectorAll('[data-klzoom]').forEach((el) => el.addEventListener('click', () => {
      const ly = layers[Number(el.getAttribute('data-klzoom'))];
      if (ly && ly.bounds) zoomToBounds(ly.bounds);
    }));
    kmlBodyEl.querySelectorAll('[data-klzoomitem]').forEach((el) => el.addEventListener('click', () => {
      const [li, ii] = el.getAttribute('data-klzoomitem').split(':').map(Number);
      const it = layers[li] && layers[li].items && layers[li].items[ii];
      if (it && it.bounds) zoomToBounds(it.bounds);
    }));
    kmlBodyEl.querySelectorAll('[data-kldel]').forEach((btn) => btn.addEventListener('click', () => {
      const ly = layers[Number(btn.getAttribute('data-kldel'))];
      if (ly) deleteKmlLayer(ly.id);
    }));
  }

  function openCanvasSearch() {
    if (!searchInputEl) return;
    syncSearchLocale();
    searchInputEl.focus();
    searchInputEl.select();
    if (searchInputEl.value.trim()) renderSearchDropdown();
  }

  function zoomBy(factor) {
    if (!stageEl) return;
    const w = stageEl.clientWidth || 800, h = stageEl.clientHeight || 500;
    if (Vp().zoomAtScreen(w * 0.5, h * 0.5, factor)) {
      updateCoordsReadout();
      render();
    }
  }

  function updateCoordsReadout() {
    if (!coordsEl) return;
    const zPct = Math.round((S().view.zoom || 1) * 100);
    const bmStatus = S().display.bgMap && S().display.bgMap !== 'none' ? ` • ${Vp().getLastTileStatus()}` : '';
    coordsEl.textContent = `X: ${mouseWorld.x.toFixed(1)}, Y: ${mouseWorld.y.toFixed(1)} • ${zPct}%${bmStatus}`;
  }

  function findSnapNode(wx, wy, screenRadiusPx = 20) {
    const net = S().network;
    if (!net) return null;
    ensureSpatialIndex(net);
    const tolWorld = screenRadiusPx / Math.max(Vp().MIN_ZOOM, S().view.zoom || 1);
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

  function hitTestTubewell(net, wx, wy, tolWorld) {
    const tws = (net && net.tubewells) || [];
    let best = null, bestD = tolWorld * 1.25;
    for (let i = 0; i < tws.length; i++) {
      const tw = tws[i];
      const d = Math.hypot(tw.x - wx, tw.y - wy);
      if (d <= bestD) { bestD = d; best = tw; }
    }
    return best;
  }

  function hitTestPolylineList(list, wx, wy, tolWorld) {
    if (!Array.isArray(list) || !list.length) return null;
    let best = null, bestD = tolWorld;
    for (let i = 0; i < list.length; i++) {
      const pts = list[i].points || [];
      for (let j = 0; j < pts.length - 1; j++) {
        const pr = Sp().projectPointToSeg(wx, wy, pts[j].x, pts[j].y, pts[j + 1].x, pts[j + 1].y);
        if (pr.dist <= bestD) { bestD = pr.dist; best = list[i]; }
      }
    }
    return best;
  }

  function dedupeConsecutivePts(pts, minGap = 0.5) {
    const out = [];
    for (let i = 0; i < (pts || []).length; i++) {
      const p = pts[i];
      if (!out.length || Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) >= minGap) {
        out.push(p);
      }
    }
    return out;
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
    const baseR = Math.max(250, 200 / Math.max(Vp().MIN_ZOOM, S().view.zoom || 1));
    let candNodes = spatialIdx.queryViewport(wx - baseR, wy - baseR, wx + baseR, wy + baseR).nodes;
    if (candNodes.length < 6 && (net.nodes || []).length > 0) {
      const widerR = Math.max(1500, baseR * 4);
      candNodes = spatialIdx.queryViewport(wx - widerR, wy - widerR, wx + widerR, wy + widerR).nodes;
    }
    if (candNodes.length > 0) {
      for (let i = 0; i < candNodes.length; i++) {
        const gl = Number(candNodes[i].elevation);
        if (Number.isFinite(gl)) samples.push({ x: candNodes[i].x, y: candNodes[i].y, gl });
      }
    } else if ((net.nodes || []).length > 0) {
      const best = [];
      const allN = net.nodes;
      for (let i = 0; i < allN.length; i++) {
        const n = allN[i];
        const gl = Number(n.elevation);
        if (!Number.isFinite(gl)) continue;
        const d2 = (n.x - wx) * (n.x - wx) + (n.y - wy) * (n.y - wy);
        if (best.length < 6) best.push({ x: n.x, y: n.y, gl, d2 });
        else {
          let maxIdx = 0;
          for (let k = 1; k < best.length; k++) if (best[k].d2 > best[maxIdx].d2) maxIdx = k;
          if (d2 < best[maxIdx].d2) best[maxIdx] = { x: n.x, y: n.y, gl, d2 };
        }
      }
      for (let i = 0; i < best.length; i++) samples.push(best[i]);
    }
    return samples.length ? Sp().interpolateGL(wx, wy, samples, fallback) : fallback;
  }

  function updateLegend() {
    if (!legendEl) return;
    const st = S();
    const isHi = st.lang === 'hi';
    let html = '';
    if (st.viewMode === 'zones') {
      const model = Zo().getActiveZoningModel(st);
      const zs = model ? model.zones : [];
      const countTag = zs.length ? ` (${zs.length} ${model && model.kind === 'sewer' ? (isHi ? 'ज़ोन' : 'Basins') : 'OZ'})` : '';
      const moreRow = zs.length > 6
        ? `<div style="color:var(--text-dim);font-size:10px">+${zs.length - 6} ${isHi ? 'अन्य ज़ोन (बाएँ टेबल में देखें)' : 'more zones (see left table)'}</div>`
        : '';
      const mergeTip = (model && model.kind === 'water' && zs.length >= 2)
        ? `<div style="color:var(--accent,#38bdf8);font-size:10px;margin-top:2px">🔗 ${isHi ? 'मर्ज हेतु किसी ज़ोन पर क्लिक कर दूसरे पर क्लिक करें' : 'Click any zone then another to merge'}</div>`
        : '';
      html = `<strong>${isHi ? 'ज़ोन व DMA सीमाएँ' : 'OZ & DMA Boundaries'}${countTag}</strong>` +
        (zs.length
          ? zs.slice(0, 6).map((z) => {
            const zc = /^#[0-9a-f]{3,8}$/i.test(String(z.color || '').trim()) ? z.color : '#0284c7';
            return `<div><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${zc};margin-right:4px"></span>${esc(z.zoneId)} ${z.ohtKl ? `(${Number(z.ohtKl) || 0} KL • ${(z.dmas || []).length} DMA)` : `(${esc(z.outfallType || '')})`}</div>`;
          }).join('') + moreRow + mergeTip
          : `<div style="color:var(--text-dim)">${isHi ? 'टैब ④ में ज़ोनिंग चलाएँ' : 'Run Zoning in Tab ④'}</div>`);
    } else if (st.viewMode === 'layout') {
      html = `<strong>${isHi ? 'लेआउट व्यू' : 'Layout View'}</strong><div>— ${isHi ? 'सड़कें / पाइप / स्पॉट GL' : 'Roads / Pipes / Spot GLs'}</div>`;
    } else if (st.module === 'sewer') {
      html = `<strong>${isHi ? 'सीवर भराव (d/D)' : 'Sewer Fill (d/D)'}</strong><div>🟢 ≤0.65 • 🟠 0.65–0.85 • 🔴 >0.85</div>`;
    } else {
      const cr = st.waterCriteria || {};
      const minP = Number.isFinite(Number(cr.minPressureM)) ? Number(cr.minPressureM) : 17;
      const maxP = Number.isFinite(Number(cr.maxPressureM)) ? Number(cr.maxPressureM) : 28;
      const maxV = Number.isFinite(Number(cr.maxVelocityMs)) ? Number(cr.maxVelocityMs) : 3;
      const dot = (col) => `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};vertical-align:middle;margin:0 2px"></span>`;
      const ln = (col) => `<span style="display:inline-block;width:12px;height:3px;border-radius:2px;background:${col};vertical-align:middle;margin:0 2px"></span>`;
      html = `<strong>${isHi ? 'दाब व वेग (CPHEEO)' : 'Pressure & Velocity (CPHEEO)'}</strong>` +
        `<div><b>${isHi ? 'जंक्शन (दाब):' : 'Junctions (P):'}</b> ${dot('#16a34a')}${minP}–${maxP}m • ${dot('#f59e0b')}&lt;${minP}m • ${dot('#dc2626')}&lt;0m • ${dot('#9333ea')}&gt;${maxP}m</div>` +
        `<div><b>${isHi ? 'पाइप (वेग):' : 'Pipes (V):'}</b> ${ln('#16a34a')}0.3–${maxV}m/s • ${ln('#38bdf8')}≤Ø110(${isHi ? 'सामान्य' : 'Min OK'}) • ${ln('#f59e0b')}&gt;Ø110 &lt;0.3 • ${ln('#dc2626')}&gt;${maxV} • ${ln('#94a3b8')}${isHi ? 'बंद' : 'Closed'}</div>` +
        `<div>${dot('#64748b')}${ln('#64748b')}${isHi ? 'पानी नहीं पहुँचता (टंकी खाली या वॉल्व बंद)' : 'No water (empty tank or closed valve)'}</div>`;
    }
    if (html !== lastLegendHtml) {
      legendEl.innerHTML = html;
      lastLegendHtml = html;
    }
  }

  function updateSelectionBar() {
    if (!selBarEl) return;
    const st = S();
    const nCnt = st.multiSelected ? st.multiSelected.size : 0;
    const lCnt = st.multiSelectedLinks ? st.multiSelectedLinks.size : 0;
    const hasLasso = Array.isArray(st.lassoSelectionPoly) && st.lassoSelectionPoly.length >= 3;
    if (!nCnt && !lCnt && !hasLasso) {
      selBarEl.classList.add('hidden');
      return;
    }
    const isHi = st.lang === 'hi';
    const hasWaterZones = st.module === 'water' && st.zoning && Array.isArray(st.zoning.zones) && st.zoning.zones.length > 0 && nCnt > 0;
    const zoneOptsHtml = hasWaterZones
      ? st.zoning.zones.map((z) => `<option value="${Sp().escHtml(z.zoneId)}">${Sp().escHtml(z.zoneId)}</option>`).join('') +
        `<option value="__NEW__">${isHi ? '+ नया ज़ोन (New OZ)' : '+ New OZ'}</option>`
      : '';
    selBarEl.innerHTML = `
      <span class="sel-bar-count">✨ ${isHi
        ? `चुने गए: <b>${nCnt.toLocaleString()}</b> नोड्स, <b>${lCnt.toLocaleString()}</b> पाइप`
        : `Selected: <b>${nCnt.toLocaleString()}</b> nodes, <b>${lCnt.toLocaleString()}</b> pipes`}</span>
      ${hasWaterZones ? `<select id="selBarZoneSel" class="btn-tiny" style="padding:2px 6px" title="${isHi ? 'लक्ष्य ज़ोन चुनें' : 'Target Zone'}">${zoneOptsHtml}</select><button type="button" id="selBarMoveZoneBtn" class="btn-tiny">🗺️ ${isHi ? 'ज़ोन में भेजें' : 'Move to Zone'}</button>` : ''}
      ${(nCnt || lCnt) ? `<button type="button" id="selBarDelBtn" class="btn-danger btn-tiny">🗑️ ${isHi ? 'हटाएँ (Del)' : 'Delete (Del)'}</button>` : ''}
      ${(nCnt || lCnt) ? `<button type="button" id="selBarZoomBtn" class="btn-tiny">⤢ ${isHi ? 'ज़ूम' : 'Zoom'}</button>` : ''}
      <button type="button" id="selBarClearBtn" class="btn-tiny">✕ ${isHi ? 'चयन हटाएँ (Esc)' : 'Clear (Esc)'}</button>
    `;
    selBarEl.classList.remove('hidden');
    const mvZoneBtn = selBarEl.querySelector('#selBarMoveZoneBtn');
    const delBtn = selBarEl.querySelector('#selBarDelBtn');
    const zmBtn = selBarEl.querySelector('#selBarZoomBtn');
    const clrBtn = selBarEl.querySelector('#selBarClearBtn');
    if (mvZoneBtn) mvZoneBtn.addEventListener('click', () => {
      const selEl = selBarEl.querySelector('#selBarZoneSel');
      const targetZ = selEl ? selEl.value : '';
      if (!targetZ || !root.WL.WaterZoning || !root.WL.WaterZoning.reassignNodesToZone) return;
      root.WL.UI.withBusy(isHi ? 'ज़ोन सीमा अपडेट हो रही है…' : 'Rebuilding zone boundaries…', () => {
        root.WL.State.snapshotNetwork();
        const res = root.WL.WaterZoning.reassignNodesToZone(
          st.network,
          st.zoning,
          Array.from(st.multiSelected),
          targetZ,
          Object.assign({}, st.waterCriteria, { lpcd: (st.population && st.population.lpcd) || st.waterCriteria.lpcd, pattern24: st.sim && st.sim.pattern })
        );
        if (!res.ok) { root.WL.UI.toast(res.error); return; }
        st.zoning = res;
        root.WL.WaterZoning.applyZoningToNetwork(st.network, res, false);
        const dest = res.editedZoneId || targetZ;
        clearMultiSelection();
        st.viewMode = 'zones';
        root.WL.State.bumpNetworkVersion();
        render();
        root.WL.State.bus.emit('ui:refreshTab');
        root.WL.UI.toast(isHi ? `🗺️ ${nCnt} नोड्स को ${dest} में शिफ्ट कर सीमा अपडेट की गई!` : `🗺️ Moved ${nCnt} node(s) to ${dest} & rebuilt boundaries!`);
      });
    });
    if (delBtn) delBtn.addEventListener('click', deleteMultiSelection);
    if (zmBtn) zmBtn.addEventListener('click', zoomToMultiSelection);
    if (clrBtn) clrBtn.addEventListener('click', clearMultiSelection);
  }

  function clearMultiSelection() {
    const st = S();
    st.multiSelected.clear();
    if (st.multiSelectedLinks) st.multiSelectedLinks.clear();
    st.lassoSelectionPoly = null;
    updateSelectionBar();
    ensureAntsLoop();
    render();
  }

  function deleteNodeSmart(net, nodeObj) {
    if (!net || !nodeObj) return false;
    const st = S();
    const isHi = st.lang === 'hi';
    const nid = nodeObj.id;
    const nodeMap = new Map((net.nodes || []).map((n) => [n.id, n]));
    const conn = (net.links || []).filter((l) => l.from === nid || l.to === nid);

    root.WL.State.snapshotNetwork();

    // Smart Source Demotion:
    // If a Reservoir or Tank sits ON an actual street intersection (>= 2 regular road pipes, e.g. an auto-promoted DXF manhole),
    // pressing Delete converts it cleanly back to a normal Junction so ALL street pipes stay 100% intact!
    // (Standalone / Proposed OHTs with only OHT-Feed pipes or <= 1 pipe are deleted directly with their feeder.)
    if (nodeObj.type !== 'junction' && !nodeObj.isSuggested) {
      const roadPipes = conn.filter((l) => !/^CON_/.test(l.id || '') && !/^OHT-Feed-/i.test(l.label || ''));
      if (roadPipes.length >= 2) {
        const cleanLbl = String(nodeObj.label || nodeObj.id).replace(/^Existing\s+/i, '');
        const groundElev = Number.isFinite(Number(nodeObj.groundGl))
          ? Number(nodeObj.groundGl)
          : (nodeObj.type === 'tank' && Number.isFinite(Number(nodeObj.stagingM))
              ? Number((Sp().num(nodeObj.elevation, 100) - Number(nodeObj.stagingM)).toFixed(2))
              : Sp().num(nodeObj.elevation, 100));
        nodeObj.type = 'junction';
        nodeObj.label = cleanLbl;
        nodeObj.elevation = groundElev;
        delete nodeObj.head;
        delete nodeObj.initialLevel;
        delete nodeObj.minLevel;
        delete nodeObj.maxLevel;
        delete nodeObj.diameter;
        delete nodeObj.ohtCapKl;
        delete nodeObj.stagingM;
        delete nodeObj.groundGl;
        nodeObj.demand = Sp().num(nodeObj.demand, 0);
        if (roadPipes.length < conn.length) {
          const dropFeed = new Set(conn.filter((l) => !roadPipes.includes(l)).map((l) => l.id));
          net.links = (net.links || []).filter((l) => !dropFeed.has(l.id));
        }
        root.WL.UI.toast(isHi
          ? `स्रोत हटाया गया — ${cleanLbl} अब सामान्य जंक्शन है (सभी ${roadPipes.length} पाइप सुरक्षित • जंक्शन हटाने हेतु पुनः Delete दबाएँ)`
          : `Source removed — ${cleanLbl} converted to regular junction (all ${roadPipes.length} pipes preserved • press Delete again to remove junction)`);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
        return true;
      }
    }

    // Smart CAD/Hydraulic Delete:
    // - Degree-2 junction (A — N — B): stitch the 2 pipes into 1 continuous pipe (A —— B) with ZERO pipe loss!
    // - Degree-3+ T-junction (e.g. straight main A — N — B + side branch C): stitch the most collinear pair
    //   (angle >= 120°) into 1 continuous main pipe (A —— B) so the main road stays intact, and remove only
    //   the remaining branch(es) that cannot float without a node!
    const tryStitchPair = (l1, l2) => {
      if (!l1 || !l2 || l1.type !== 'pipe' || l2.type !== 'pipe') return false;
      const o1Id = l1.from === nid ? l1.to : l1.from;
      const o2Id = l2.from === nid ? l2.to : l2.from;
      const alreadyLinked = (net.links || []).some((l) => l.id !== l1.id && l.id !== l2.id &&
        ((l.from === o1Id && l.to === o2Id) || (l.from === o2Id && l.to === o1Id)));
      if (o1Id === o2Id || alreadyLinked) return false;
      const o1 = nodeMap.get(o1Id), o2 = nodeMap.get(o2Id);
      const orientPts = (lk, startNode, endNode) => {
        const raw = Array.isArray(lk.vertices) && lk.vertices.length >= 2
          ? lk.vertices.map((p) => ({ x: p.x, y: p.y }))
          : (startNode && endNode ? [{ x: startNode.x, y: startNode.y }, { x: endNode.x, y: endNode.y }] : []);
        if (raw.length >= 2 && startNode && endNode) {
          const d0 = Math.hypot(raw[0].x - startNode.x, raw[0].y - startNode.y);
          const dn = Math.hypot(raw[raw.length - 1].x - startNode.x, raw[raw.length - 1].y - startNode.y);
          if (dn < d0) raw.reverse();
        }
        return raw;
      };
      const v1 = orientPts(l1, o1, nodeObj);
      const v2 = orientPts(l2, nodeObj, o2);
      const mergedVerts = v1.length && v2.length ? v1.concat(v2.slice(1)) : undefined;
      l1.from = o1Id;
      l1.to = o2Id;
      l1.length = Number((Sp().num(l1.length, 0) + Sp().num(l2.length, 0)).toFixed(1));
      l1.diameter = Math.max(Sp().num(l1.diameter, 110), Sp().num(l2.diameter, 110));
      if (mergedVerts && mergedVerts.length >= 2) l1.vertices = mergedVerts;
      return true;
    };

    if (nodeObj.type === 'junction' && conn.length === 2 && tryStitchPair(conn[0], conn[1])) {
      net.nodes = net.nodes.filter((n) => n.id !== nid);
      net.links = net.links.filter((l) => l.id !== conn[1].id);
      if (st.selected && st.selected.kind === 'node' && st.selected.id === nid) st.selected = null;
      root.WL.UI.toast(isHi
        ? `${nodeObj.label} हटाया गया — जुड़े 2 पाइप जुड़कर 1 पाइप (${conn[0].label}) बन गए (Undo: Ctrl+Z)`
        : `Removed ${nodeObj.label} — stitched 2 pipes into ${conn[0].label} (Undo: Ctrl+Z)`);
      root.WL.State.bus.emit('network:changed', { reason: 'delete' });
      return true;
    }

    if (nodeObj.type === 'junction' && conn.length >= 3) {
      const pipeConn = conn.filter((l) => l.type === 'pipe');
      const dirOf = (lk) => {
        const oId = lk.from === nid ? lk.to : lk.from;
        const oNd = nodeMap.get(oId);
        let tx = oNd ? oNd.x : nodeObj.x, ty = oNd ? oNd.y : nodeObj.y;
        if (Array.isArray(lk.vertices) && lk.vertices.length >= 2) {
          const v0 = lk.vertices[0], vn = lk.vertices[lk.vertices.length - 1];
          const nearStart = Math.hypot(v0.x - nodeObj.x, v0.y - nodeObj.y) <= Math.hypot(vn.x - nodeObj.x, vn.y - nodeObj.y);
          const adjPt = nearStart ? lk.vertices[1] : lk.vertices[lk.vertices.length - 2];
          if (adjPt) { tx = adjPt.x; ty = adjPt.y; }
        }
        const dx = tx - nodeObj.x, dy = ty - nodeObj.y;
        const len = Math.hypot(dx, dy) || 1;
        return { x: dx / len, y: dy / len };
      };
      // Find the straightest through-pair (minimum dot product <= -0.5 => angle >= 120°)
      let bestA = null, bestB = null, minDot = -0.5;
      const dirs = pipeConn.map(dirOf);
      for (let i = 0; i < pipeConn.length; i++) {
        for (let j = i + 1; j < pipeConn.length; j++) {
          const dot = dirs[i].x * dirs[j].x + dirs[i].y * dirs[j].y;
          if (dot < minDot) { minDot = dot; bestA = pipeConn[i]; bestB = pipeConn[j]; }
        }
      }
      if (bestA && bestB && tryStitchPair(bestA, bestB)) {
        const dropIds = new Set(conn.filter((l) => l.id !== bestA.id).map((l) => l.id));
        const branchDropped = dropIds.size - 1;
        net.nodes = net.nodes.filter((n) => n.id !== nid);
        net.links = net.links.filter((l) => !dropIds.has(l.id));
        if (st.selected && st.selected.kind === 'node' && st.selected.id === nid) st.selected = null;
        root.WL.UI.toast(isHi
          ? `T-जंक्शन ${nodeObj.label} हटाया गया — मुख्य पाइप (${bestA.label}) जुड़ा रहा, ${branchDropped} शाखा पाइप हटा (Undo: Ctrl+Z)`
          : `Removed T-junction ${nodeObj.label} — kept main pipe (${bestA.label}), dropped ${branchDropped} branch(es) (Undo: Ctrl+Z)`);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
        return true;
      }
    }

    // Isolated (0 pipes), dead-end (1 pipe), source, or T/X junction (3+ pipes): remove node & incident links cleanly
    net.nodes = (net.nodes || []).filter((n) => n.id !== nid);
    net.links = (net.links || []).filter((l) => l.from !== nid && l.to !== nid);
    if (st.selected && st.selected.kind === 'node' && st.selected.id === nid) st.selected = null;
    root.WL.UI.toast(conn.length
      ? (isHi ? `${nodeObj.label} व जुड़े ${conn.length} पाइप हटाए गए (केवल पाइप हटाने हेतु पाइप पर क्लिक करें • Undo: Ctrl+Z)`
              : `Deleted ${nodeObj.label} & ${conn.length} connected pipe(s) (click a pipe directly to delete only the pipe • Ctrl+Z)`)
      : (isHi ? `${nodeObj.label} हटाया गया (Undo: Ctrl+Z)` : `Deleted ${nodeObj.label} (Undo: Ctrl+Z)`));
    root.WL.State.bus.emit('network:changed', { reason: 'delete' });
    return true;
  }

  function deleteSelectedElement() {
    const st = S();
    const net = st.network;
    if (!net || !st.selected) return false;
    const isHi = st.lang === 'hi';
    const { kind, id } = st.selected;
    if (kind === 'node') {
      const nd = (net.nodes || []).find((n) => n.id === id);
      if (nd) return deleteNodeSmart(net, nd);
    } else if (kind === 'link') {
      const lk = (net.links || []).find((l) => l.id === id);
      if (lk) {
        root.WL.State.snapshotNetwork();
        net.links = (net.links || []).filter((l) => l.id !== id);
        st.selected = null;
        root.WL.UI.toast(isHi ? `पाइप ${lk.label} हटाया गया (नोड सुरक्षित • Undo: Ctrl+Z)` : `Deleted pipe ${lk.label} (nodes kept • Undo: Ctrl+Z)`);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
        return true;
      }
    } else if (kind === 'spot' || kind === 'barrier' || kind === 'crossing') {
      root.WL.State.snapshotNetwork();
      const k = kind === 'barrier' ? 'barriers' : kind === 'crossing' ? 'crossings' : 'spots';
      net[k] = (net[k] || []).filter((it) => it.id !== id);
      st.selected = null;
      root.WL.UI.toast(isHi ? 'चुना गया तत्व हटाया गया (Undo: Ctrl+Z)' : 'Deleted selected item (Undo: Ctrl+Z)');
      root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      return true;
    }
    return false;
  }

  function deleteMultiSelection() {
    const st = S();
    const net = st.network;
    if (!net) return;
    const rmNodes = st.multiSelected;
    const rmLinks = st.multiSelectedLinks || new Set();
    if (!rmNodes.size && !rmLinks.size) return;
    root.WL.State.snapshotNetwork();
    const nRemoved = rmNodes.size;
    const beforeL = (net.links || []).length;
    net.nodes = (net.nodes || []).filter((n) => !rmNodes.has(n.id));
    net.links = (net.links || []).filter((l) => !rmLinks.has(l.id) && !rmNodes.has(l.from) && !rmNodes.has(l.to));
    const lRemoved = beforeL - net.links.length;
    st.multiSelected.clear();
    if (st.multiSelectedLinks) st.multiSelectedLinks.clear();
    st.lassoSelectionPoly = null;
    st.selected = null;
    updateSelectionBar();
    ensureAntsLoop();
    root.WL.UI.toast(st.lang === 'hi'
      ? `लैसो चयन से ${nRemoved} नोड्स व ${lRemoved} पाइप हटाए गए (Undo: Ctrl+Z)`
      : `Deleted ${nRemoved} nodes & ${lRemoved} pipes from Lasso selection (Undo: Ctrl+Z)`);
    root.WL.State.bus.emit('network:changed', { reason: 'lasso_delete' });
    render();
  }

  function zoomToMultiSelection() {
    const st = S();
    const net = st.network;
    const hasN = st.multiSelected && st.multiSelected.size > 0;
    const hasL = st.multiSelectedLinks && st.multiSelectedLinks.size > 0;
    if (!net || !stageEl || (!hasN && !hasL)) return;
    ensureSpatialIndex(net);
    const pts = [];
    if (hasN) {
      (net.nodes || []).forEach((n) => { if (st.multiSelected.has(n.id)) pts.push({ x: n.x, y: n.y }); });
    }
    if (hasL) {
      (net.links || []).forEach((l) => {
        if (!st.multiSelectedLinks.has(l.id)) return;
        if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
          l.vertices.forEach((v) => pts.push({ x: v.x, y: v.y }));
        } else {
          const a = spatialIdx.nodeMap.get(l.from), b = spatialIdx.nodeMap.get(l.to);
          if (a) pts.push({ x: a.x, y: a.y });
          if (b) pts.push({ x: b.x, y: b.y });
        }
      });
    }
    if (pts.length) {
      Vp().fitPoints(pts, stageEl.clientWidth || 800, stageEl.clientHeight || 500);
      render();
    }
  }

  function canInteractiveZoneMerge(st) {
    return Boolean(
      st && st.module === 'water' && st.viewMode === 'zones' &&
      st.zoning && Array.isArray(st.zoning.zones) && st.zoning.zones.length >= 2
    );
  }

  function cancelZoneMerge(opts) {
    const st = S();
    const had = Boolean(st.zoneMergeFrom);
    st.zoneMergeFrom = null;
    if (opts && opts.exitTool && st.tool === 'mergeZone') st.tool = 'select';
    ensureAntsLoop();
    scheduleRender(true);
    if (had && (!opts || opts.refreshTab !== false)) {
      root.WL.State.bus.emit('ui:refreshTab');
    }
    return had;
  }

  function executeZoneMerge(fromZoneId, toZoneId) {
    const st = S();
    const isHi = st.lang !== 'en';
    const plan = st.zoning;
    if (!st.network || !plan || !Array.isArray(plan.zones) || st.module !== 'water') {
      root.WL.UI.toast(isHi ? 'पहले पेयजल ज़ोनिंग चलाएँ' : 'Run water zoning first');
      return false;
    }
    if (!fromZoneId || !toZoneId || fromZoneId === toZoneId) {
      root.WL.UI.toast(isHi ? 'कृपया दो अलग-अलग ज़ोन चुनें' : 'Please select two different zones');
      return false;
    }
    if (!root.WL.WaterZoning || !root.WL.WaterZoning.mergeZones) return false;

    const doMerge = () => {
      root.WL.State.snapshotNetwork({
        isMultiClick: true,
        kind: 'zone_merge',
        labelHi: `ज़ोन मर्ज (${fromZoneId} → ${toZoneId})`,
        labelEn: `Zone Merge (${fromZoneId} → ${toZoneId})`
      });
      const cr = st.waterCriteria || {};
      const pop = st.population || {};
      const hadSuggested = (st.network.nodes || []).some((n) => n.isSuggested);
      const hadAutoValves = (st.network.links || []).some((l) => l._autoOzValve);
      const res = root.WL.WaterZoning.mergeZones(st.network, plan, fromZoneId, toZoneId, Object.assign({}, cr, {
        lpcd: pop.lpcd || cr.lpcd,
        pattern24: st.sim && st.sim.pattern
      }));
      if (!res || !res.ok) {
        st.zoneMergeFrom = null;
        ensureAntsLoop();
        render();
        root.WL.UI.toast((res && res.error) || (isHi ? 'ज़ोन मर्ज असफल रहा' : 'Zone merge failed'));
        return;
      }
      st.zoning = res;
      st.zoneMergeFrom = null;
      st.hoveredZone = null;
      lastZoneTipKey = '';
      if (zoneTipEl) zoneTipEl.classList.add('hidden');
      root.WL.WaterZoning.applyZoningToNetwork(st.network, res, false);
      if (hadSuggested || hadAutoValves) {
        st.design = null;
        st.stepDone.design = false;
        st.stepDone.simulation = false;
        if (st.sim) st.sim.lastRun = null;
        const liveIds = new Set((st.network.nodes || []).map((n) => n.id));
        if (st.intze && st.intze.designedTanks) {
          Object.keys(st.intze.designedTanks).forEach((k) => { if (!liveIds.has(k)) delete st.intze.designedTanks[k]; });
        }
      }
      if (st.tool === 'mergeZone' && res.zoneCount < 2) st.tool = 'select';
      st.stepDone.zoning = true;
      root.WL.State.bumpNetworkVersion();
      markSpatialDirty();
      if (root.WL.Main && root.WL.Main.ctxApi) {
        if (hadSuggested || hadAutoValves) root.WL.Main.ctxApi.quickSolve();
        root.WL.Main.ctxApi.renderStepTabs();
        root.WL.Main.ctxApi.setViewMode('zones');
        root.WL.Main.ctxApi.renderActiveTab();
      } else {
        st.viewMode = 'zones';
        render();
        root.WL.State.bus.emit('ui:refreshTab');
      }
      ensureAntsLoop();
      root.WL.UI.toast(isHi
        ? `🔗 ${fromZoneId} को ${toZoneId} में मर्ज किया गया — अब ${res.zoneCount} OZ / ${res.dmaCount} DMA (Undo: Ctrl+Z)`
        : `🔗 Merged ${fromZoneId} into ${toZoneId} — now ${res.zoneCount} OZ / ${res.dmaCount} DMAs (Undo: Ctrl+Z)`);
    };

    if (root.WL.UI && root.WL.UI.withBusy) {
      root.WL.UI.withBusy(isHi ? `${fromZoneId} को ${toZoneId} में मर्ज किया जा रहा है…` : `Merging ${fromZoneId} into ${toZoneId}…`, doMerge);
    } else {
      doMerge();
    }
    return true;
  }

  function handleZoneMergeClick(wx, wy, sx, sy) {
    const st = S();
    if (!canInteractiveZoneMerge(st)) return false;
    const isHi = st.lang !== 'en';
    const hit = Zo().hitTestZoneTarget
      ? Zo().hitTestZoneTarget(wx, wy, sx, sy, Vp().worldToScreen, st)
      : Zo().hitTestZoneHover(wx, wy, st.view.zoom, st);

    if (!st.zoneMergeFrom) {
      if (!hit || !hit.zoneId) return false;
      st.zoneMergeFrom = hit.zoneId;
      animNowTs = Date.now();
      if (zoneTipEl) zoneTipEl.classList.add('hidden');
      ensureAntsLoop();
      render();
      root.WL.State.bus.emit('ui:refreshTab');
      root.WL.UI.toast(isHi
        ? `🔗 ${hit.zoneId} चुना गया — अब मर्ज करने हेतु दूसरे ज़ोन पर क्लिक करें (रद्द: Right-click / Esc)`
        : `🔗 Selected ${hit.zoneId} — click another zone to merge (Right-click / Esc to cancel)`);
      return true;
    }

    if (!hit || !hit.zoneId || hit.zoneId === st.zoneMergeFrom) {
      st.zoneMergeFrom = null;
      ensureAntsLoop();
      render();
      root.WL.State.bus.emit('ui:refreshTab');
      root.WL.UI.toast(isHi ? 'ज़ोन मर्ज रद्द किया गया' : 'Zone merge cancelled');
      return true;
    }

    executeZoneMerge(st.zoneMergeFrom, hit.zoneId);
    return true;
  }

  function hideZoneTooltip() {
    if (zoneTipEl) zoneTipEl.classList.add('hidden');
    if (S().hoveredZone) {
      S().hoveredZone = null;
      lastZoneTipKey = '';
      scheduleRender(true);
    }
  }

  function updateZoneTooltip(clientX, clientY, wx, wy, sx, sy) {
    if (!zoneTipEl) return;
    const st = S();
    if (isPanning || dragNode || isFreehandLasso || !mouseInCanvas) {
      hideZoneTooltip();
      return;
    }
    const isMergeActive = Boolean((st.tool === 'mergeZone' || st.zoneMergeFrom) && st.viewMode === 'zones' && st.module === 'water');
    let hit = isMergeActive && Zo().hitTestZoneTarget
      ? Zo().hitTestZoneTarget(wx, wy, sx, sy, Vp().worldToScreen, st)
      : Zo().hitTestZoneHover(wx, wy, st.view.zoom, st);
    if (!hit && !isMergeActive && Zo().hitTestZoneBadge) {
      hit = Zo().hitTestZoneBadge(sx, sy, Vp().worldToScreen, st);
    }
    if (!hit) {
      hideZoneTooltip();
      return;
    }
    const key = hit.kind === 'valve'
      ? `V:${hit.valve.linkId}`
      : `${hit.kind}:${hit.zoneId}:${hit.dmaId || ''}`;
    if (key !== lastZoneTipKey) {
      lastZoneTipKey = key;
      st.hoveredZone = hit;
      if (!st.zoneMergeFrom) {
        zoneTipEl.innerHTML = Zo().buildTooltipHtml(hit, st.lang);
        zoneTipEl.classList.remove('hidden');
      } else {
        zoneTipEl.classList.add('hidden');
      }
      scheduleRender(true);
    }
    if (st.zoneMergeFrom) {
      zoneTipEl.classList.add('hidden');
      return;
    }
    // Position cleanly to the right of cursor, flipping left/up if near viewport edge
    const pad = 16;
    const tipW = zoneTipEl.offsetWidth || 280;
    const tipH = zoneTipEl.offsetHeight || 160;
    const left = (clientX + 20 + tipW > window.innerWidth - pad)
      ? Math.max(pad, clientX - tipW - 18)
      : clientX + 20;
    const top = Math.max(pad, Math.min(window.innerHeight - tipH - pad, clientY - 14));
    zoneTipEl.style.left = left + 'px';
    zoneTipEl.style.top = top + 'px';
  }

  function renderInternal(redrawScene) {
    if (!canvas || !ctx || !stageEl) return;
    const w = stageEl.clientWidth || 800, h = stageEl.clientHeight || 500;
    const st = S();
    const net = st.network;
    if (net) ensureSpatialIndex(net);

    if (sceneCanvas && sceneCtx) {
      if (redrawScene || sceneDirty) {
        Rn().drawScene(sceneCtx, w, h, spatialIdx);
        sceneDirty = false;
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(sceneCanvas, 0, 0);
      ctx.restore();
    } else {
      Rn().drawScene(ctx, w, h, spatialIdx);
      sceneDirty = false;
    }

    const isLinkTool = ['pipe', 'connect', 'pump', 'valve'].includes(st.tool);
    hoveredSnapNode = (isLinkTool && mouseInCanvas) ? findSnapNode(mouseWorld.x, mouseWorld.y, 20) : null;

    Rn().drawOverlay(ctx, spatialIdx, {
      mouseWorld,
      mouseInCanvas,
      snapNode: hoveredSnapNode,
      antsOffset,
      animTs: animNowTs || Date.now(),
      pinHovered
    });

    // Cursor state
    let nextCursor = 'default';
    if (isPanning || dragOverlay) nextCursor = 'grabbing';
    else if (st.tool === 'mergeZone' || st.zoneMergeFrom) nextCursor = (st.hoveredZone && st.hoveredZone.zoneId) ? 'pointer' : 'crosshair';
    else if (st.tool === 'select') nextCursor = (canInteractiveZoneMerge(st) && st.activeTab === 'zoning' && st.hoveredZone && st.hoveredZone.zoneId) ? 'pointer' : 'default';
    else if (st.tool === 'delete') nextCursor = 'not-allowed';
    else nextCursor = 'crosshair';
    if (nextCursor !== lastCursor) {
      canvas.style.cursor = nextCursor;
      lastCursor = nextCursor;
    }

    updateLegend();
    updateSelectionBar();
    updateCoordsReadout();
    updateRefPip(w, h);
    renderKmlLayersPanel();
    ensureAntsLoop();
  }

  function schedulePipRender() {
    if (pipRafId || rafId) return;
    pipRafId = requestAnimationFrame(() => {
      pipRafId = 0;
      const w = (stageEl && stageEl.clientWidth) || 800;
      const h = (stageEl && stageEl.clientHeight) || 500;
      updateRefPip(w, h);
    });
  }

  function updateRefPip(mainW, mainH) {
    if (!pipWrapEl || !pipCanvas || !pipCtx) return;
    const st = S();
    const u = st.underlay;
    if (!u) {
      pipWrapEl.classList.add('hidden');
      if (pipRestoreBtn) pipRestoreBtn.classList.add('hidden');
      return;
    }
    const isHi = st.lang === 'hi';
    const srcTag = u.sourceKind || (/dxf/i.test(u.name || '') ? 'DXF' : 'PDF');
    if (u.pipVisible === false) {
      pipWrapEl.classList.add('hidden');
      if (pipRestoreBtn) {
        pipRestoreBtn.textContent = isHi ? `🔍 मूल ${srcTag}` : `🔍 Original ${srcTag}`;
        pipRestoreBtn.classList.remove('hidden');
      }
      return;
    }
    if (pipRestoreBtn) pipRestoreBtn.classList.add('hidden');
    pipWrapEl.classList.remove('hidden');
    const szMode = (u.pipSizeMode === 0 || u.pipSizeMode === 1 || u.pipSizeMode === 2)
      ? u.pipSizeMode
      : (u.pipExpanded ? 1 : 0);
    pipWrapEl.classList.toggle('expanded', szMode === 1);
    pipWrapEl.classList.toggle('expanded-lg', szMode === 2);

    const pw = pipCanvas.clientWidth || (szMode === 2 ? 660 : szMode === 1 ? 516 : 340);
    const ph = pipCanvas.clientHeight || (szMode === 2 ? 470 : szMode === 1 ? 348 : 216);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(40, Math.round(pw * dpr));
    const targetH = Math.max(40, Math.round(ph * dpr));
    if (pipCanvas.width !== targetW || pipCanvas.height !== targetH) {
      pipCanvas.width = targetW;
      pipCanvas.height = targetH;
    }
    pipCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const res = Rn().drawRefPip ? Rn().drawRefPip(pipCtx, pw, ph, spatialIdx, {
      mouseWorld,
      mouseInCanvas,
      isPanning,
      antsOffset,
      dpr,
      onTileReady: () => schedulePipRender()
    }, mainW, mainH) : null;

    const cleanName = (u.name || srcTag).replace(/\s*\(Live Vector PDF\)|\s*\(Live DXF\)|\s*\(Vector PDF\)|\s*\(Original PDF\)/gi, '');
    const titleStr = isHi ? `🔍 मूल ${srcTag}: ${cleanName}` : `🔍 Orig ${srcTag}: ${cleanName}`;
    if (pipTitleEl && titleStr !== lastPipTitle) {
      pipTitleEl.textContent = titleStr;
      pipTitleEl.title = u.name || titleStr;
      lastPipTitle = titleStr;
    }
    if (res) {
      if (pipModeEl && res.modeLabel !== lastPipMode) {
        pipModeEl.textContent = res.modeLabel;
        lastPipMode = res.modeLabel;
      }
      if (pipFootEl && res.footerHint !== lastPipFoot) {
        pipFootEl.textContent = res.footerHint;
        lastPipFoot = res.footerHint;
      }
    }
    if (pipZoomBtn) {
      const zm = Number(u.pipZoomMul) || 1;
      const zTxt = `${zm >= 10 || Number.isInteger(zm) ? Math.round(zm) : zm.toFixed(1)}×`;
      if (pipZoomBtn.textContent !== zTxt) pipZoomBtn.textContent = zTxt;
    }
  }

  function render() {
    sceneDirty = true;
    renderInternal(true);
  }

  function commitActiveChain(silent) {
    const st = S();
    const chain = activeChain;
    activeChain = null;
    if (!chain) return false;
    const linkCount = chain.steps.filter((s) => s.linkId).length;
    const createdNodeCount = chain.steps.filter((s) => s.createdNode).length;
    const hasChanges = linkCount > 0 || createdNodeCount > 0;
    if (hasChanges && chain.baseNetworkSnap && root.WL.State.pushRawSnapshot) {
      const t = chain.tool || 'pipe';
      const labelHi = t === 'pump'
        ? `पंप (${linkCount || 1})`
        : t === 'valve'
          ? `वाल्व / PRV (${linkCount || 1})`
          : linkCount > 0
            ? `पाइप चेन (${linkCount} पाइप)`
            : `नया जंक्शन (${createdNodeCount})`;
      const labelEn = t === 'pump'
        ? `Pump (${linkCount || 1})`
        : t === 'valve'
          ? `Valve / PRV (${linkCount || 1})`
          : linkCount > 0
            ? `Pipe Chain (${linkCount} pipe${linkCount > 1 ? 's' : ''})`
            : `New Junction (${createdNodeCount})`;
      root.WL.State.pushRawSnapshot(chain.baseNetworkSnap, chain.baseZoningSnap, {
        isMultiClick: true,
        kind: t,
        count: linkCount || createdNodeCount,
        labelHi,
        labelEn
      });
    }
    if (st.pendingFrom) st.pendingFrom = null;
    if (!silent && hasChanges) {
      root.WL.State.bus.emit('network:changed', { reason: 'finish_chain' });
    }
    return hasChanges;
  }

  function undoPendingStep() {
    const st = S();
    const net = st.network;
    const isHi = st.lang !== 'en';

    // 1. In-progress Polyline / Polygon / Lasso (st.pendingPts): remove ONLY the last clicked vertex!
    if (Array.isArray(st.pendingPts) && st.pendingPts.length > 0) {
      const removed = st.pendingPts.pop();
      if (pendingPtsRedoTool !== st.tool) {
        pendingPtsRedo = [];
        pendingPtsRedoTool = st.tool;
      }
      pendingPtsRedo.push(removed);
      ensureAntsLoop();
      render();
      root.WL.UI.toast(isHi
        ? `↩ पिछला बिंदु हटाया गया (${st.pendingPts.length} बिंदु शेष • पुनः लाने हेतु Ctrl+Y)`
        : `↩ Removed last point (${st.pendingPts.length} pt${st.pendingPts.length === 1 ? '' : 's'} left • Ctrl+Y to restore)`);
      return true;
    }

    // 2. In-progress Pipe / Connect / Pump / Valve Chaining (st.pendingFrom / activeChain): step back 1 segment/point!
    if (activeChain && Array.isArray(activeChain.steps) && activeChain.steps.length > 0 && net) {
      const step = activeChain.steps.pop();
      activeChain.redoSteps.push(step);
      if (step.linkId) {
        net.links = (net.links || []).filter((l) => l.id !== step.linkId);
      }
      if (step.createdNode && step.nodeId) {
        const stillUsed = (net.links || []).some((l) => l.from === step.nodeId || l.to === step.nodeId);
        if (!stillUsed) {
          net.nodes = (net.nodes || []).filter((n) => n.id !== step.nodeId);
        }
      }
      st.pendingFrom = step.prevPendingFrom || null;
      if (!activeChain.steps.length && !st.pendingFrom) {
        // Keep activeChain alive ONLY while redoSteps exist? Better: keep clean, reset if back to 0 steps
        // so user can Ctrl+Y if desired while staying on same tool, or start fresh on next click!
      }
      markSpatialDirty();
      ensureSpatialIndex(net);
      root.WL.State.bus.emit('network:changed', { reason: 'undo_step' });
      render();
      const remSegs = activeChain.steps.filter((s) => s.linkId).length;
      root.WL.UI.toast(st.pendingFrom
        ? (isHi
          ? `↩ पिछला बिंदु/पाइप हटाया गया — चेन जारी रखें (${remSegs} पाइप शेष)`
          : `↩ Undid last segment — continue chain (${remSegs} pipe${remSegs === 1 ? '' : 's'} left)`)
        : (isHi ? '↩ शुरुआती बिंदु हटाया गया' : '↩ Removed start point'));
      return true;
    }
    if (st.pendingFrom) {
      st.pendingFrom = null;
      render();
      root.WL.UI.toast(isHi ? '↩ शुरुआती बिंदु हटाया गया' : '↩ Removed start point');
      return true;
    }

    // 3. In-progress 2-click Zone Merge (1st zone picked, animated thread active): cancel 1st pick!
    if (st.zoneMergeFrom) {
      cancelZoneMerge();
      root.WL.UI.toast(isHi ? '↩ पहला चुना गया ज़ोन हटाया गया' : '↩ Unpicked first zone');
      return true;
    }

    // 4. In-progress 2-click Node Merge (1st node picked): cancel 1st pick!
    if (mergeFirstId) {
      mergeFirstId = null;
      render();
      root.WL.UI.toast(isHi ? '↩ पहला चुना गया नोड हटाया गया' : '↩ Unpicked first node');
      return true;
    }

    return false;
  }

  function redoPendingStep() {
    const st = S();
    const net = st.network;
    const isHi = st.lang !== 'en';

    if (pendingPtsRedo.length > 0 && pendingPtsRedoTool === st.tool && ['road', 'barrier', 'crossing', 'boundary', 'ward', 'zonePoly', 'lasso'].includes(st.tool)) {
      const pt = pendingPtsRedo.pop();
      st.pendingPts = Array.isArray(st.pendingPts) ? st.pendingPts : [];
      st.pendingPts.push(pt);
      ensureAntsLoop();
      render();
      root.WL.UI.toast(isHi ? `↪ हटाया बिंदु वापस लाया गया (${st.pendingPts.length} बिंदु)` : `↪ Restored point (${st.pendingPts.length} pts)`);
      return true;
    }

    if (activeChain && activeChain.tool === st.tool && Array.isArray(activeChain.redoSteps) && activeChain.redoSteps.length > 0 && net) {
      const step = activeChain.redoSteps.pop();
      if (step.createdNode && !(net.nodes || []).some((n) => n.id === step.createdNode.id)) {
        net.nodes.push(Object.assign({}, step.createdNode));
      }
      if (step.createdLink && !(net.links || []).some((l) => l.id === step.createdLink.id)) {
        net.links.push(Object.assign({}, step.createdLink));
      }
      activeChain.steps.push(step);
      st.pendingFrom = step.nodeId;
      markSpatialDirty();
      ensureSpatialIndex(net);
      root.WL.State.bus.emit('network:changed', { reason: 'redo_step' });
      render();
      root.WL.UI.toast(isHi ? '↪ हटाया बिंदु/पाइप वापस लाया गया' : '↪ Restored last segment');
      return true;
    }

    return false;
  }

  function clearPendingRedo() {
    pendingPtsRedo = [];
    pendingPtsRedoTool = '';
  }

  function finishPendingShape() {
    const st = S();
    const net = st.network;
    // If Pipe/Link tool is chaining, finish & commit entire chain as ONE multi-click undo entry!
    if (['pipe', 'connect', 'pump', 'valve'].includes(st.tool) && (st.pendingFrom || activeChain)) {
      const segs = activeChain ? activeChain.steps.filter((s) => s.linkId).length : 0;
      commitActiveChain(true);
      st.pendingFrom = null;
      root.WL.UI.toast(st.lang === 'hi'
        ? `पाइप चेन पूरी हुई${segs ? ` (${segs} पाइप)` : ''} (नई चेन हेतु क्लिक करें)`
        : `Pipe chain finished${segs ? ` (${segs} pipe${segs > 1 ? 's' : ''})` : ''} (click anywhere to start a new chain)`);
      render();
      return;
    }

    const rawPts = st.pendingPts || [];
    if (!rawPts.length || !net) return;
    const pts = dedupeConsecutivePts(rawPts, 0.5);
    clearPendingRedo();

    if (st.tool === 'lasso') {
      // Photoshop-style Lasso SELECT (NEVER auto-deletes on double-click!)
      if (pts.length >= 3) {
        st.multiSelected.clear();
        if (!st.multiSelectedLinks) st.multiSelectedLinks = new Set();
        st.multiSelectedLinks.clear();
        const nodes = net.nodes || [];
        let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
        for (let k = 0; k < pts.length; k++) {
          if (pts[k].x < pMinX) pMinX = pts[k].x; if (pts[k].x > pMaxX) pMaxX = pts[k].x;
          if (pts[k].y < pMinY) pMinY = pts[k].y; if (pts[k].y > pMaxY) pMaxY = pts[k].y;
        }
        for (let i = 0; i < nodes.length; i++) {
          const nd = nodes[i];
          if (nd.x >= pMinX && nd.x <= pMaxX && nd.y >= pMinY && nd.y <= pMaxY && Sp().pointInPolygon(nd.x, nd.y, pts)) {
            st.multiSelected.add(nd.id);
          }
        }
        ensureSpatialIndex(net);
        const polyHitSeg = (ax, ay, bx, by) => {
          const sMinX = Math.min(ax, bx), sMaxX = Math.max(ax, bx);
          const sMinY = Math.min(ay, by), sMaxY = Math.max(ay, by);
          if (sMaxX < pMinX || sMinX > pMaxX || sMaxY < pMinY || sMinY > pMaxY) return false;
          if (Sp().pointInPolygon(ax, ay, pts) || Sp().pointInPolygon(bx, by, pts) || Sp().pointInPolygon((ax + bx) * 0.5, (ay + by) * 0.5, pts)) {
            return true;
          }
          for (let k = 0; k < pts.length; k++) {
            const p1 = pts[k], p2 = pts[(k + 1) % pts.length];
            if (Sp().segIntersect(ax, ay, bx, by, p1.x, p1.y, p2.x, p2.y)) return true;
          }
          return false;
        };
        const links = net.links || [];
        for (let i = 0; i < links.length; i++) {
          const lk = links[i];
          if (st.multiSelected.has(lk.from) || st.multiSelected.has(lk.to)) {
            st.multiSelectedLinks.add(lk.id);
            continue;
          }
          const a = spatialIdx.nodeMap.get(lk.from), b = spatialIdx.nodeMap.get(lk.to);
          if (!a || !b) continue;
          const lPts = Array.isArray(lk.vertices) && lk.vertices.length >= 2 ? lk.vertices : [a, b];
          for (let s = 0; s < lPts.length - 1; s++) {
            if (polyHitSeg(lPts[s].x, lPts[s].y, lPts[s + 1].x, lPts[s + 1].y)) {
              st.multiSelectedLinks.add(lk.id);
              break;
            }
          }
        }
        st.lassoSelectionPoly = pts.slice();
        root.WL.UI.toast(st.lang === 'hi'
          ? `✨ लैसो चयन: ${st.multiSelected.size} नोड्स, ${st.multiSelectedLinks.size} पाइप (हटाने हेतु Delete दबाएँ, रद्द हेतु Esc)`
          : `✨ Lasso selected ${st.multiSelected.size} nodes, ${st.multiSelectedLinks.size} pipes (press Delete to remove, Esc to clear)`);
      }
      st.pendingPts = [];
      updateSelectionBar();
      ensureAntsLoop();
      render();
      return;
    }

    if (st.tool === 'road' && pts.length >= 2) {
      const nm = `Road ${net.roads.length + 1}`;
      root.WL.State.snapshotNetwork({
        isMultiClick: true, kind: 'road', ptsCount: pts.length,
        labelHi: `सड़क ${nm} (${pts.length} बिंदु)`,
        labelEn: `Road ${nm} (${pts.length} pts)`
      });
      net.roads.push({ id: `RD_${Date.now()}`, name: nm, points: pts.slice(), widthM: Number(st.display.roadWidthM) > 0 ? Number(st.display.roadWidthM) : 6 });
      root.WL.UI.toast(st.lang === 'hi' ? '🛣️ सड़क जुड़ी। पाइप बिछाने के लिए नेटवर्क tab में "लेआउट बनाएँ" दबाएँ।' : '🛣️ Road added. Press "Make Layout" in the Network tab to lay pipes along it.', 5000);
    } else if (st.tool === 'barrier' && pts.length >= 2) {
      const nm = `Barrier ${net.barriers.length + 1}`;
      root.WL.State.snapshotNetwork({
        isMultiClick: true, kind: 'barrier', ptsCount: pts.length,
        labelHi: `बैरियर लाइन ${nm} (${pts.length} बिंदु)`,
        labelEn: `Barrier Line ${nm} (${pts.length} pts)`
      });
      net.barriers.push({ id: `BR_${Date.now()}`, name: nm, points: pts.slice() });
      root.WL.UI.toast(st.lang === 'hi'
        ? `🚧 बैरियर लाइन जोड़ी गई (${pts.length} बिंदु) — ज़ोन विभाजन हेतु "ज़ोनिंग चलाएँ" दबाएँ`
        : `🚧 Barrier line added (${pts.length} pts) — click "Run Zoning" to split zones along it`);
    } else if (st.tool === 'crossing' && pts.length >= 2) {
      const nm = `Crossing ${net.crossings.length + 1}`;
      root.WL.State.snapshotNetwork({
        isMultiClick: true, kind: 'crossing', ptsCount: 2,
        labelHi: `क्रॉसिंग गेट ${nm}`,
        labelEn: `Crossing Gate ${nm}`
      });
      net.crossings.push({ id: `CR_${Date.now()}`, name: nm, points: pts.slice(0, 2), tolM: 25 });
      root.WL.UI.toast(st.lang === 'hi' ? '🌉 क्रॉसिंग गेट जोड़ा गया' : '🌉 Crossing gate added');
    } else if (st.tool === 'boundary' && pts.length >= 3) {
      root.WL.State.snapshotNetwork({
        isMultiClick: true, kind: 'boundary', ptsCount: pts.length,
        labelHi: `प्रोजेक्ट सीमा (${pts.length} बिंदु)`,
        labelEn: `Project Boundary (${pts.length} pts)`
      });
      net.boundaries.push({ id: `BND_${Date.now()}`, name: 'Project Boundary', points: pts.slice() });
      root.WL.UI.toast(st.lang === 'hi' ? '⬜ सीमा खिंची। यह सिर्फ़ नक्शे पर दिखती है; ज़ोनिंग और डिज़ाइन पर इसका असर नहीं पड़ता।' : '⬜ Boundary drawn. It is only shown on the map; zoning and design do not use it.', 6000);
    } else if (st.tool === 'ward' && pts.length >= 3) {
      const areaHa = Math.max(1, Number((Sp().polygonArea(pts) / 10000).toFixed(1)));
      const wNo = net.wardsPoly.length + 1;
      root.WL.State.snapshotNetwork({
        isMultiClick: true, kind: 'ward', ptsCount: pts.length,
        labelHi: `वार्ड पॉलीगॉन Ward ${wNo} (${pts.length} बिंदु)`,
        labelEn: `Ward Polygon Ward ${wNo} (${pts.length} pts)`
      });
      const wardId = `WD_${Date.now()}`;
      net.wardsPoly.push({ id: wardId, no: wNo, name: `Ward ${wNo}`, pop: 0, areaHa, points: pts.slice() });
      st.population.wards.push({ poly: wardId, no: st.population.wards.length + 1, name: `Ward ${wNo}`, character: 'medium', pop: 0, pctCovered: 100, households: 0, areaHa });
      st.population.lastForecast = null;
      root.WL.UI.toast(st.lang !== 'en' ? `Ward ${wNo} जुड़ा (${areaHa} ha) — इसके लोग आबादी tab में भरें` : `Ward ${wNo} added (${areaHa} ha) — enter its people in the Population tab`);
    } else if (st.tool === 'zonePoly' && pts.length >= 3) {
      const nm = `OZ-Loop-${net.zonePolys.length + 1}`;
      root.WL.State.snapshotNetwork({
        isMultiClick: true, kind: 'zonePoly', ptsCount: pts.length,
        labelHi: `ज़ोन लूप ${nm} (${pts.length} बिंदु)`,
        labelEn: `Zone Loop ${nm} (${pts.length} pts)`
      });
      net.zonePolys.push({ id: `ZP_${Date.now()}`, name: nm, points: pts.slice() });
      root.WL.UI.toast(st.lang === 'hi' ? '📐 ज़ोन का घेरा जुड़ा; ज़ोनिंग दोबारा चलाएँ' : '📐 Zone loop added; run the zoning again');
    }

    st.pendingPts = [];
    root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
    render();
  }

  /** A pump or PRV from one node to the next: into the pipe that joins them, or a link of its own where there is none. */
  function putDevice(net, device, fromId, toId) {
    const pipe = net.links.find((l) => l.type === 'pipe' && ((l.from === fromId && l.to === toId) || (l.from === toId && l.to === fromId)));
    if (pipe && device.type === 'valve' && pipe.diameter) device.diameter = pipe.diameter;
    if (pipe && root.WL.Layout.insertInPipe(net, pipe.id, device, toId)) return pipe.label;
    net.links.push(device);
    return null;
  }

  function createJunctionAt(net, wx, wy, isSewer) {
    const idx = (net.nodes || []).length + 1;
    const gl = estimateLocalGL(net, wx, wy, 100);
    const nd = {
      id: `N_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      type: 'junction',
      label: `${isSewer ? 'MH-' : 'J-'}${idx}`,
      x: Number(wx.toFixed(1)),
      y: Number(wy.toFixed(1)),
      elevation: gl,
      il: isSewer ? Number((gl - 1.2).toFixed(2)) : undefined,
      demand: isSewer ? 0 : 0.25
    };
    net.nodes.push(nd);
    markSpatialDirty();
    ensureSpatialIndex(net);
    return nd;
  }

  function handleCanvasClick(wx, wy) {
    const st = S();
    const net = st.network;
    if (!net) return;
    ensureSpatialIndex(net);
    const z = Math.max(Vp().MIN_ZOOM, st.view.zoom || 1);
    const tol = 14 / z;
    const hitSpot = hitTestSpot(net, wx, wy, tol);
    const hitBarrier = hitTestPolylineList(net.barriers, wx, wy, tol * 1.15);
    const hitCrossing = hitTestPolylineList(net.crossings, wx, wy, tol * 1.15);
    const hitN = spatialIdx.hitTestNode(wx, wy, tol);
    const hitL = (!hitN && !hitSpot) ? spatialIdx.hitTestLink(wx, wy, tol) : null;
    const isSewer = st.module === 'sewer';

    if (st.tool === 'select') {
      if (hitSpot && (!hitN || Sp().dist2D(hitSpot.x, hitSpot.y, wx, wy) <= Sp().dist2D(hitN.x, hitN.y, wx, wy) + 4 / z)) {
        st.selected = { kind: 'spot', id: hitSpot.id };
      } else if (hitN) {
        st.selected = { kind: 'node', id: hitN.id };
      } else if (hitCrossing) {
        st.selected = { kind: 'crossing', id: hitCrossing.id };
      } else if (hitBarrier) {
        st.selected = { kind: 'barrier', id: hitBarrier.id };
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
      createJunctionAt(net, wx, wy, isSewer);
      root.WL.State.bus.emit('network:changed', { reason: 'add_node' });
    } else if (st.tool === 'source') {
      root.WL.State.snapshotNetwork();
      const idx = net.nodes.filter((n) => n.type !== 'junction').length + 1;
      const localGl = estimateLocalGL(net, wx, wy, 100);
      const newSrc = {
        id: `SRC_${Date.now()}`, type: isSewer ? 'reservoir' : 'tank',
        label: isSewer ? `STP-${idx}` : `Existing OHT-${idx}`,
        x: Number(wx.toFixed(1)), y: Number(wy.toFixed(1)),
        groundGl: Number(localGl.toFixed(2)),
        elevation: isSewer ? Number((localGl - 4).toFixed(2)) : Number((localGl + 18).toFixed(2)),
        head: isSewer ? Number((localGl - 6).toFixed(2)) : Number((localGl + 21.5).toFixed(2)),
        il: isSewer ? Number((localGl - 6).toFixed(2)) : undefined,
        initialLevel: 3.5, minLevel: 0.8, maxLevel: 5.0, diameter: 13.5, demand: 0,
        ohtCapKl: 500, stagingM: 18, isExisting: !isSewer, existingTw: 0
      };
      net.nodes.push(newSrc);
      st.selected = { kind: 'node', id: newSrc.id };
      root.WL.State.bus.emit('network:changed', { reason: 'add_source' });
      root.WL.State.bus.emit('selection:changed', st.selected);
      if (!isSewer) {
        root.WL.UI.askLooseTanks(st.lang === 'hi', net, newSrc).then((got) => {
          if (got === 'join') {
            markSpatialDirty();
            root.WL.State.bus.emit('network:changed', { reason: 'add_link' });
          }
          root.WL.UI.toast(st.lang === 'hi' ? `🏗️ ${newSrc.label}: मौजूदा टंकी, 500 KL, ऊँचाई 18 m मानी गई। नई टंकी है तो नेटवर्क tab के "चुना गया तत्व" में "प्रस्तावित" चुनें, क्षमता मांग से भर जाएगी।` : `🏗️ ${newSrc.label} is taken as an existing 500 KL tank, 18 m high. For a new tank choose "Proposed" under "Selected Element" in the Network tab: its capacity then follows from the demand.`, 8000);
        });
      }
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
      // Continuous AutoCAD/EPANET Chaining: click 1 -> click 2 (creates pipe & chains from node 2!) -> click 3...
      // In-progress Ctrl+Z pops only the last segment/point; finishing commits the entire chain as one multi-click undo!
      let targetN = findSnapNode(wx, wy, 20);
      // Clicking the active chain anchor node again cleanly finishes & commits the current chain!
      if (st.pendingFrom && targetN && targetN.id === st.pendingFrom) {
        const segs = activeChain ? activeChain.steps.filter((s) => s.linkId).length : 0;
        commitActiveChain(true);
        st.pendingFrom = null;
        root.WL.UI.toast(st.lang === 'hi'
          ? `पाइप चेन पूरी हुई${segs ? ` (${segs} पाइप)` : ''}`
          : `Pipe chain finished${segs ? ` (${segs} pipe${segs > 1 ? 's' : ''})` : ''}`);
        render();
        return;
      }

      if (!st.pendingFrom) {
        // Begin a fresh multi-click chain session; capture pre-chain snapshot BEFORE mutating net!
        activeChain = {
          tool: st.tool,
          baseNetworkSnap: JSON.stringify(net),
          baseZoningSnap: st.zoning ? JSON.stringify(st.zoning) : null,
          steps: [],
          redoSteps: []
        };
      } else if (!activeChain || activeChain.tool !== st.tool) {
        activeChain = {
          tool: st.tool,
          baseNetworkSnap: JSON.stringify(net),
          baseZoningSnap: st.zoning ? JSON.stringify(st.zoning) : null,
          steps: [],
          redoSteps: []
        };
      } else {
        activeChain.redoSteps = [];
      }

      let createdNode = false;
      if (!targetN) {
        targetN = createJunctionAt(net, wx, wy, isSewer);
        createdNode = true;
      }

      if (!st.pendingFrom) {
        st.pendingFrom = targetN.id;
        activeChain.steps.push({
          prevPendingFrom: null,
          nodeId: targetN.id,
          createdNode: createdNode ? Object.assign({}, targetN) : null,
          linkId: null,
          createdLink: null
        });
        root.WL.UI.toast(st.lang === 'hi'
          ? `शुरुआत: ${targetN.label} — अगला बिंदु क्लिक करें (पिछला बिंदु: Ctrl+Z • समाप्त: Right-click / Double-click / Esc)`
          : `Start: ${targetN.label} — click next point to chain (Undo point: Ctrl+Z • End: Right-click / Double-click / Esc)`);
        if (createdNode) root.WL.State.bus.emit('network:changed', { reason: 'add_node' });
      } else {
        const prevFromId = st.pendingFrom;
        const a = spatialIdx.nodeMap.get(prevFromId) || (net.nodes || []).find((n) => n.id === prevFromId) || { x: 0, y: 0, label: '' };
        const len = Math.max(1, Math.round(Sp().dist2D(a.x, a.y, targetN.x, targetN.y)));
        const idx = net.links.length + 1;
        let createdLabel = '';
        let createdLinkObj = null, inPipe = null;
        if (st.tool === 'pump') {
          createdLabel = `PMP-${idx}`;
          createdLinkObj = { id: `PMP_${Date.now()}`, type: 'pump', label: createdLabel, from: prevFromId, to: targetN.id, designFlow: 45, designHead: 30, efficiency: 75, status: 'open' };
          inPipe = putDevice(net, createdLinkObj, prevFromId, targetN.id);
          st.pendingFrom = null; // Single-span pump
        } else if (st.tool === 'valve') {
          createdLabel = `PRV-${idx}`;
          createdLinkObj = { id: `V_${Date.now()}`, type: 'valve', label: createdLabel, from: prevFromId, to: targetN.id, valveType: 'PRV', setting: 22, diameter: 150, status: 'open' };
          inPipe = putDevice(net, createdLinkObj, prevFromId, targetN.id);
          st.pendingFrom = null; // Single-span valve
        } else {
          createdLabel = `${isSewer ? 'CO-' : 'P-'}${idx}`;
          createdLinkObj = { id: `L_${Date.now()}`, type: 'pipe', label: createdLabel, from: prevFromId, to: targetN.id, length: len, diameter: isSewer ? 200 : 110, roughness: 145, manningN: 0.013, material: isSewer ? 'RCC NP3' : 'HDPE', status: 'open' };
          net.links.push(createdLinkObj);
          // KEEP CHAINING continuously from targetN!
          st.pendingFrom = targetN.id;
        }
        activeChain.steps.push({
          prevPendingFrom: prevFromId,
          nodeId: targetN.id,
          createdNode: createdNode ? Object.assign({}, targetN) : null,
          linkId: createdLinkObj.id,
          createdLink: Object.assign({}, createdLinkObj)
        });
        if (!st.pendingFrom) commitActiveChain(true);
        if (inPipe) root.WL.UI.toast(st.lang === 'hi'
          ? `${createdLabel} पाइप ${inPipe} के अंदर लगा; पानी ${a.label} से ${targetN.label} की ओर। पाइप की लंबाई वही रही।`
          : `${createdLabel} put into pipe ${inPipe}, flow ${a.label} → ${targetN.label}; the pipe keeps its length.`, 6000);
        else root.WL.UI.toast(`Added ${createdLabel} (${a.label || 'start'} → ${targetN.label}, ${len} m)${st.pendingFrom ? ' • continuing chain… (Ctrl+Z: undo point)' : ''}`);
        root.WL.State.bus.emit('network:changed', { reason: 'add_link' });
      }
    } else if (st.tool === 'merge') {
      if (!hitN) return;
      if (!mergeFirstId) { mergeFirstId = hitN.id; root.WL.UI.toast(st.lang === 'hi' ? `${hitN.label} रहेगा; अब वह बिंदु चुनें जो इसमें मिल जाए (रद्द: Ctrl+Z)` : `Keep ${hitN.label} — click second node to merge into it (Ctrl+Z to cancel)`); }
      else if (mergeFirstId !== hitN.id) {
        const firstN = (net.nodes || []).find((n) => n.id === mergeFirstId);
        const lbl1 = (firstN && firstN.label) || mergeFirstId;
        root.WL.State.snapshotNetwork({
          isMultiClick: true, kind: 'merge_nodes',
          labelHi: `नोड मर्ज (${lbl1} + ${hitN.label})`,
          labelEn: `Node Merge (${lbl1} + ${hitN.label})`
        });
        root.WL.Layout.mergeNodes(net, mergeFirstId, hitN.id);
        mergeFirstId = null;
        root.WL.UI.toast(st.lang === 'hi' ? '🔗 दोनों बिंदु एक हो गए' : '🔗 The two nodes are now one');
        root.WL.State.bus.emit('network:changed', { reason: 'merge' });
      }
    } else if (st.tool === 'split') {
      if (hitL) {
        root.WL.State.snapshotNetwork();
        const cut = root.WL.Layout.splitPipe(net, hitL.id, isSewer, { x: wx, y: wy });
        root.WL.UI.toast(st.lang === 'hi' ? `✂️ ${hitL.label} यहाँ से दो हिस्सों में बँटा${cut ? `; नया बिंदु ${cut.label}` : ''}` : `✂️ ${hitL.label} split here${cut ? `; new node ${cut.label}` : ''}`);
        root.WL.State.bus.emit('network:changed', { reason: 'split' });
      }
    } else if (st.tool === 'delete') {
      const hitTwDel = hitTestTubewell(net, wx, wy, tol);
      if (hitTwDel) {
        root.WL.State.snapshotNetwork();
        net.tubewells = (net.tubewells || []).filter((t) => t.id !== hitTwDel.id);
        net.risingMains = (net.risingMains || []).filter((r) => r.twId !== hitTwDel.id);
        if (st.selected && st.selected.kind === 'tubewell' && st.selected.id === hitTwDel.id) st.selected = null;
        root.WL.UI.toast(`Deleted Tubewell ${hitTwDel.label}`);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
      } else if (hitSpot) {
        root.WL.State.snapshotNetwork();
        net.spots = (net.spots || []).filter((s) => s.id !== hitSpot.id);
        if (st.selected && st.selected.kind === 'spot' && st.selected.id === hitSpot.id) st.selected = null;
        root.WL.UI.toast(`Deleted Spot GL ${hitSpot.gl} m`);
        root.WL.State.bus.emit('network:changed', { reason: 'edit_spot' });
      } else if (hitCrossing) {
        root.WL.State.snapshotNetwork();
        net.crossings = (net.crossings || []).filter((c) => c.id !== hitCrossing.id);
        if (st.selected && st.selected.kind === 'crossing' && st.selected.id === hitCrossing.id) st.selected = null;
        root.WL.UI.toast(st.lang === 'hi' ? 'क्रॉसिंग गेट हटाया गया' : `Deleted ${hitCrossing.name || 'Crossing'}`);
        root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      } else if (hitBarrier) {
        root.WL.State.snapshotNetwork();
        net.barriers = (net.barriers || []).filter((b) => b.id !== hitBarrier.id);
        if (st.selected && st.selected.kind === 'barrier' && st.selected.id === hitBarrier.id) st.selected = null;
        root.WL.UI.toast(st.lang === 'hi' ? 'बैरियर लाइन हटाई गई' : `Deleted ${hitBarrier.name || 'Barrier'}`);
        root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      } else if (hitN) {
        deleteNodeSmart(net, hitN);
      } else if (hitL) {
        root.WL.State.snapshotNetwork();
        net.links = net.links.filter((l) => l.id !== hitL.id);
        if (st.selected && st.selected.kind === 'link' && st.selected.id === hitL.id) st.selected = null;
        root.WL.UI.toast(st.lang === 'hi' ? `पाइप ${hitL.label} हटाया गया (नोड सुरक्षित • Undo: Ctrl+Z)` : `Deleted pipe ${hitL.label} (nodes kept • Undo: Ctrl+Z)`);
        root.WL.State.bus.emit('network:changed', { reason: 'delete' });
      }
    } else if (st.tool === 'pickExtraLoad' && hitN && hitN.type === 'junction') {
      st.sim.extraLoads.push({ nodeId: hitN.id, label: hitN.label, lps: 5.0 });
      st.tool = 'select';
      root.WL.UI.toast(st.lang === 'hi' ? `${hitN.label} पर 5 L/s अतिरिक्त मांग जुड़ी; मान सिमुलेशन tab में बदलें` : `+5.0 L/s extra load on ${hitN.label}; change it in the Simulation tab`);
      root.WL.State.bus.emit('ui:refreshTab');
    } else if (st.tool === 'pickFireNode' && hitN && hitN.type === 'junction') {
      st.sim.fireNodes.push({ nodeId: hitN.id, label: hitN.label, lps: 15.0 });
      st.tool = 'select';
      root.WL.UI.toast(st.lang === 'hi' ? `🔥 ${hitN.label} पर आग का 15 L/s पानी जुड़ा; मान सिमुलेशन tab में बदलें` : `Targeted Fire (15 L/s) on ${hitN.label}; change it in the Simulation tab`);
      root.WL.State.bus.emit('ui:refreshTab');
    } else if (['road', 'barrier', 'crossing', 'boundary', 'ward', 'zonePoly', 'lasso'].includes(st.tool)) {
      // Closing polygon by clicking near the first yellow vertex!
      if (['lasso', 'boundary', 'ward', 'zonePoly'].includes(st.tool) && st.pendingPts.length >= 3) {
        const s0 = Vp().worldToScreen(st.pendingPts[0].x, st.pendingPts[0].y);
        const sc = Vp().worldToScreen(wx, wy);
        if (Math.hypot(sc.x - s0.x, sc.y - s0.y) <= 13) {
          finishPendingShape();
          return;
        }
      }
      clearPendingRedo();
      st.pendingPts.push({ x: Number(wx.toFixed(1)), y: Number(wy.toFixed(1)) });
      if (st.tool === 'crossing' && st.pendingPts.length >= 2) finishPendingShape();
      ensureAntsLoop();
    }
    render();
  }

  function init() {
    canvas = document.getElementById('networkCanvas');
    stageEl = document.getElementById('canvasStage');
    legendEl = document.getElementById('canvasLegend');
    coordsEl = document.getElementById('canvasCoords');
    hintEl = document.getElementById('cursorHint');
    zoneTipEl = document.getElementById('zoneHoverTooltip');
    pinTipEl = document.getElementById('pinHoverTooltip');
    selBarEl = document.getElementById('selectionActionBar');
    searchBoxEl = document.getElementById('canvasSearchBox');
    searchInputEl = document.getElementById('canvasSearchInput');
    searchDropEl = document.getElementById('canvasSearchDrop');
    searchClearEl = document.getElementById('canvasSearchClearBtn');
    searchKbdEl = document.getElementById('canvasSearchKbd');
    activePinChipEl = document.getElementById('activePinChip');
    kmlPanelEl = document.getElementById('kmlLayerPanel');
    kmlTitleEl = document.getElementById('kmlLayerTitle');
    kmlBodyEl = document.getElementById('kmlLayerBody');
    kmlShowAllBtn = document.getElementById('kmlShowAllBtn');
    kmlHideAllBtn = document.getElementById('kmlHideAllBtn');
    kmlMinBtn = document.getElementById('kmlPanelMinBtn');
    kmlRestoreBtn = document.getElementById('kmlLayerRestoreBtn');
    if (kmlPanelEl) {
      ['mousedown', 'click', 'dblclick', 'contextmenu', 'wheel'].forEach((ev) => {
        kmlPanelEl.addEventListener(ev, (e) => e.stopPropagation());
      });
    }
    if (kmlRestoreBtn) {
      kmlRestoreBtn.addEventListener('mousedown', (e) => e.stopPropagation());
      kmlRestoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        kmlPanelMinimized = false;
        renderKmlLayersPanel();
      });
    }
    if (kmlMinBtn) kmlMinBtn.addEventListener('click', () => { kmlPanelMinimized = true; renderKmlLayersPanel(); });
    if (kmlShowAllBtn) kmlShowAllBtn.addEventListener('click', () => {
      ((S().network && S().network.kmlLayers) || []).forEach((ly) => {
        ly.visible = true;
        (ly.items || []).forEach((it) => { it.visible = true; });
      });
      renderKmlLayersPanel();
      render();
    });
    if (kmlHideAllBtn) kmlHideAllBtn.addEventListener('click', () => {
      ((S().network && S().network.kmlLayers) || []).forEach((ly) => {
        ly.visible = false;
        (ly.items || []).forEach((it) => { it.visible = false; });
      });
      renderKmlLayersPanel();
      render();
    });
    if (searchBoxEl) {
      ['mousedown', 'click', 'dblclick', 'contextmenu', 'wheel'].forEach((ev) => {
        searchBoxEl.addEventListener(ev, (e) => e.stopPropagation());
      });
    }
    if (searchInputEl) {
      syncSearchLocale();
      searchInputEl.addEventListener('input', () => {
        searchActiveIdx = 0;
        renderSearchDropdown();
      });
      searchInputEl.addEventListener('focus', () => {
        if (searchInputEl.value.trim()) renderSearchDropdown();
      });
      searchInputEl.addEventListener('blur', () => {
        setTimeout(closeSearchDropdown, 130);
      });
      searchInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          if (searchMatches.length) {
            e.preventDefault();
            searchActiveIdx = (searchActiveIdx + 1) % searchMatches.length;
            renderSearchDropdown();
          }
        } else if (e.key === 'ArrowUp') {
          if (searchMatches.length) {
            e.preventDefault();
            searchActiveIdx = (searchActiveIdx - 1 + searchMatches.length) % searchMatches.length;
            renderSearchDropdown();
          }
        } else if (e.key === 'Enter') {
          if (searchMatches.length) {
            e.preventDefault();
            selectSearchMatch(searchActiveIdx >= 0 ? searchActiveIdx : 0);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeSearchDropdown();
          searchInputEl.blur();
        }
      });
    }
    if (searchClearEl) {
      searchClearEl.addEventListener('click', () => {
        if (searchInputEl) searchInputEl.value = '';
        searchMatches = [];
        closeSearchDropdown();
        searchClearEl.classList.add('hidden');
        if (S().activePin && S().activePin.kind !== 'issue') clearActivePin();
      });
    }
    gaBarEl = document.getElementById('georefAlignBar');
    gaLatLngIn = document.getElementById('gaLatLngInput');
    gaStatusEl = document.getElementById('gaStatusTxt');
    gaPinBtn = document.getElementById('gaPinBtn');
    gaUndoPinBtn = document.getElementById('gaUndoPinBtn');
    gaRedoPinBtn = document.getElementById('gaRedoPinBtn');
    gaLockScaleChk = document.getElementById('gaLockScaleChk');
    gaKeepLenChk = document.getElementById('gaKeepLenChk');
    const gaJumpBtn = document.getElementById('gaJumpBtn');
    const gaResetBtn = document.getElementById('gaResetBtn');
    const gaApplyBtn = document.getElementById('gaApplyBtn');
    const gaExpKmlBtn = document.getElementById('gaExpKmlBtn');
    const gaExpDxfBtn = document.getElementById('gaExpDxfBtn');
    const gaExpPdfBtn = document.getElementById('gaExpPdfBtn');
    const gaSettingsBtn = document.getElementById('gaSettingsBtn');
    const gaCloseBtn = document.getElementById('gaCloseBtn');
    if (gaBarEl) gaBarEl.addEventListener('mousedown', (e) => e.stopPropagation());
    if (gaPinBtn) gaPinBtn.addEventListener('click', () => {
      const al = S().georefAlign;
      if (!al || !al.active) return;
      al.pinMode = !al.pinMode;
      al.pendingPinSrc = null;
      updateGeorefAlignBar();
      scheduleRender(false);
      if (al.pinMode) {
        root.WL.UI.toast('📌 पिन मोड चालू: पहले नेटवर्क के किसी जंक्शन/मोड़ पर क्लिक करें → फिर नक्शे के उसी चौराहे पर क्लिक करें (Shift+ड्रैग से पैन करें)', 5200);
      }
    });
    if (gaUndoPinBtn) gaUndoPinBtn.addEventListener('click', () => undoGeorefPin());
    if (gaRedoPinBtn) gaRedoPinBtn.addEventListener('click', () => redoGeorefPin());
    if (gaLockScaleChk) gaLockScaleChk.addEventListener('change', () => {
      const al = S().georefAlign;
      if (!al || !al.active) return;
      al.lockScale = Boolean(gaLockScaleChk.checked);
      if (al.lockScale) { al.sx = 1.0; al.sy = 1.0; }
      root.WL.GeorefAlign.refreshPinModel(al);
      updateGeorefAlignBar();
      scheduleRender(true);
    });
    if (gaKeepLenChk) gaKeepLenChk.addEventListener('change', () => {
      const al = S().georefAlign;
      if (!al || !al.active) return;
      al.preserveLengths = Boolean(gaKeepLenChk.checked);
    });
    if (gaJumpBtn) gaJumpBtn.addEventListener('click', () => {
      const raw = (gaLatLngIn && gaLatLngIn.value || '').trim();
      const parts = raw.split(/[,\s]+/).map(Number).filter((v) => Number.isFinite(v));
      if (parts.length < 2 || Math.abs(parts[0]) > 90 || Math.abs(parts[1]) > 180) {
        root.WL.UI.toast('कृपया सही Lat, Lng लिखें (जैसे 26.8467, 80.9462)');
        return;
      }
      const st = S();
      root.WL.GeorefAlign.jumpToLatLng(st.network, st.georefAlign, parts[0], parts[1]);
      if (Vp().clearTileCache) Vp().clearTileCache();
      scheduleRender(true);
      root.WL.UI.toast(`📍 मानचित्र ${parts[0].toFixed(5)}, ${parts[1].toFixed(5)} पर सेट हो गया`);
    });
    if (gaResetBtn) gaResetBtn.addEventListener('click', () => {
      const st = S();
      if (!st.network) return;
      const keepLen = st.georefAlign ? st.georefAlign.preserveLengths !== false : true;
      const lockSc = st.georefAlign ? Boolean(st.georefAlign.lockScale) : false;
      const origGeo = st.georefAlign ? st.georefAlign._origGeoSnapshot : null;
      st.georefAlign = root.WL.GeorefAlign.initAlign(st.network, { autoCalibrate: false, preserveLengths: keepLen, lockScale: lockSc });
      st.georefAlign._origGeoSnapshot = origGeo;
      updateGeorefAlignBar();
      ensureNetworkVisibleInViewport();
      scheduleRender(true);
    });
    if (gaApplyBtn) gaApplyBtn.addEventListener('click', applyGeorefAlign);
    if (gaExpKmlBtn) gaExpKmlBtn.addEventListener('click', () => {
      if (root.WL.Modals && root.WL.Modals.openKmlExportModal) {
        root.WL.Modals.openKmlExportModal();
      } else {
        const st = S();
        const kml = root.WL.Kml.exportKML(st.network, st.results, st.zoning, { sewerSelectedOpt: st.sewerSelectedOpt });
        root.WL.UI.downloadText(kml, `${root.WL.UI.safeSlug(st.projectName)}-georef.kml`, 'application/vnd.google-earth.kml+xml');
      }
    });
    if (gaExpDxfBtn) gaExpDxfBtn.addEventListener('click', () => {
      const st = S();
      const dxf = root.WL.DxfWriter.exportPlanDXF(st.network, st.results, { isSewer: st.module === 'sewer', georefUtm: true, zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt });
      root.WL.UI.downloadText(dxf, `${root.WL.UI.safeSlug(st.projectName)}-utm-georef.dxf`, 'application/dxf');
    });
    if (gaExpPdfBtn) gaExpPdfBtn.addEventListener('click', () => {
      const st = S();
      const bytes = root.WL.PdfWriter.exportGeoPDF(st.network, st.results, { isSewer: st.module === 'sewer', title: st.projectName, zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt });
      root.WL.UI.downloadBytes(bytes, `${root.WL.UI.safeSlug(st.projectName)}-georef.pdf`, 'application/pdf');
    });
    if (gaSettingsBtn) gaSettingsBtn.addEventListener('click', () => root.WL.Modals.openGeorefModal());
    if (gaCloseBtn) gaCloseBtn.addEventListener('click', exitGeorefAlign);
    pipWrapEl = document.getElementById('refPipWindow');
    pipCanvas = document.getElementById('refPipCanvas');
    pipTitleEl = document.getElementById('refPipTitle');
    pipModeEl = document.getElementById('refPipMode');
    pipFootEl = document.getElementById('refPipFoot');
    pipZoomOutBtn = document.getElementById('refPipZoomOutBtn');
    pipZoomBtn = document.getElementById('refPipZoomBtn');
    pipZoomInBtn = document.getElementById('refPipZoomInBtn');
    pipSizeBtn = document.getElementById('refPipSizeBtn');
    pipCloseBtn = document.getElementById('refPipCloseBtn');
    pipRestoreBtn = document.getElementById('refPipRestoreBtn');
    if (pipCanvas) pipCtx = pipCanvas.getContext('2d');
    if (!canvas || !stageEl) return;
    ctx = canvas.getContext('2d');

    // Bind Top-Right Live PDF/DXF PiP controls (MaapLekh-style − / 1× / + / 3-step size + wheel up to 25×)
    if (pipWrapEl) {
      ['mousedown', 'click', 'dblclick', 'contextmenu'].forEach((ev) => {
        pipWrapEl.addEventListener(ev, (e) => e.stopPropagation());
      });
      pipWrapEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        const cur = Number(u.pipZoomMul) || 1;
        const next = Math.max(0.5, Math.min(25.0, cur * (e.deltaY < 0 ? 1.22 : 1 / 1.22)));
        u.pipZoomMul = Number(next.toFixed(2));
        schedulePipRender();
      }, { passive: false });
    }
    if (pipZoomOutBtn) {
      pipZoomOutBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        const cur = Number(u.pipZoomMul) || 1;
        u.pipZoomMul = Number(Math.max(0.5, cur / 1.45).toFixed(2));
        schedulePipRender();
      });
    }
    if (pipZoomInBtn) {
      pipZoomInBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        const cur = Number(u.pipZoomMul) || 1;
        u.pipZoomMul = Number(Math.min(25.0, cur * 1.45).toFixed(2));
        schedulePipRender();
      });
    }
    if (pipZoomBtn) {
      pipZoomBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        const cur = Number(u.pipZoomMul) || 1;
        u.pipZoomMul = Math.abs(cur - 1.0) > 0.05 ? 1.0 : 2.0;
        schedulePipRender();
      });
    }
    if (pipSizeBtn) {
      pipSizeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        const curSz = (u.pipSizeMode === 0 || u.pipSizeMode === 1 || u.pipSizeMode === 2)
          ? u.pipSizeMode
          : (u.pipExpanded ? 1 : 0);
        const nextSz = (curSz + 1) % 3;
        u.pipSizeMode = nextSz;
        u.pipExpanded = nextSz > 0;
        pipWrapEl.classList.toggle('expanded', nextSz === 1);
        pipWrapEl.classList.toggle('expanded-lg', nextSz === 2);
        setTimeout(() => schedulePipRender(), 180);
        schedulePipRender();
      });
    }
    if (pipCloseBtn) {
      pipCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        u.pipVisible = false;
        schedulePipRender();
        if (root.WL.Main && root.WL.Main.ctxApi && S().activeTab === 'network') root.WL.Main.ctxApi.renderActiveTab();
      });
    }
    if (pipRestoreBtn) {
      pipRestoreBtn.addEventListener('mousedown', (e) => e.stopPropagation());
      pipRestoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const u = S().underlay;
        if (!u) return;
        u.pipVisible = true;
        schedulePipRender();
        if (root.WL.Main && root.WL.Main.ctxApi && S().activeTab === 'network') root.WL.Main.ctxApi.renderActiveTab();
      });
    }

    Vp().setOnTileLoaded(() => {
      sceneDirty = true;
      scheduleRender(true);
      updateCoordsReadout();
    });
    root.WL.State.bus.on('network:changed', (payload) => {
      markSpatialDirty();
      validateActivePinAfterChange();
      if (payload && (payload.reason === 'undo' || payload.reason === 'redo')) {
        clearPendingRedo();
        activeChain = null;
        mergeFirstId = null;
      }
    });
    root.WL.State.bus.on('analysis:reset', () => {
      clearPendingRedo();
      activeChain = null;
      mergeFirstId = null;
    });
    root.WL.State.bus.on('project:loaded', () => {
      markSpatialDirty();
      clearMultiSelection();
      clearActivePin();
      clearPendingRedo();
      activeChain = null;
      mergeFirstId = null;
      kmlPanelMinimized = false;
      lastKmlPanelKey = '';
      if (searchInputEl) searchInputEl.value = '';
      if (searchClearEl) searchClearEl.classList.add('hidden');
      closeSearchDropdown();
      syncSearchLocale();
    });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (S().georefAlign && S().georefAlign.active) {
        const al = S().georefAlign;
        if (al.pendingPinSrc) {
          al.pendingPinSrc = null;
          updateGeorefAlignBar();
          scheduleRender(false);
          return;
        }
        // Right-click on any placed numbered green Pin -> remove that specific pin cleanly (Undoable with Ctrl+Z!)
        const rect = canvas.getBoundingClientRect();
        const hitPinIdx = hitTestGeorefPin(e.clientX - rect.left, e.clientY - rect.top, al);
        if (hitPinIdx >= 0) {
          snapshotGeorefPins(al);
          al.pins.splice(hitPinIdx, 1);
          root.WL.GeorefAlign.refreshPinModel(al);
          updateGeorefAlignBar();
          scheduleRender(true);
          root.WL.UI.toast(`🗑 पिन #${hitPinIdx + 1} हटाया गया (Ctrl+Z से वापस लाएँ)`, 3200);
          return;
        }
      }
      // Right-click cleanly cancels active Zone Merge thread OR finishes Pipe chain / Polyline / Polygon / Lasso!
      if (S().zoneMergeFrom) {
        cancelZoneMerge();
        root.WL.UI.toast(S().lang === 'hi' ? 'ज़ोन मर्ज रद्द किया गया' : 'Zone merge cancelled');
        return;
      }
      if (S().pendingFrom || (S().pendingPts && S().pendingPts.length)) {
        finishPendingShape();
      }
    });

    canvas.addEventListener('mousedown', (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const w = Vp().screenToWorld(sx, sy);

      if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
        isPanning = true;
        panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
        hideZoneTooltip();
        return;
      }
      if (e.button !== 0) return;

      // Interactive Georef Align: Drag placed Pin OR Pin-Match Click OR Gizmo Drag
      if (S().georefAlign && S().georefAlign.active && root.WL.GeorefAlign) {
        const al = S().georefAlign;
        // Allow left-dragging ANY placed green Pin (①..④) directly onto exact street corner!
        if (!al.pendingPinSrc && al.pins && al.pins.length > 0) {
          const hitPinIdx = hitTestGeorefPin(sx, sy, al);
          if (hitPinIdx >= 0) {
            snapshotGeorefPins(al);
            georefDrag = { mode: 'pin', pinIdx: hitPinIdx };
            return;
          }
        }
        if (al.pinMode) {
          if (!al.pendingPinSrc) {
            // Step A: Pick exact point on network (snaps to nearest junction or pipe segment!)
            const srcPt = findNearestOriginalNetworkPoint(sx, sy, w, al);
            if (!srcPt) {
              root.WL.UI.toast('⚠ कृपया किसी पाइप या जंक्शन के ऊपर क्लिक करें (खाली जगह पर नहीं)', 3400);
              return;
            }
            al.pendingPinSrc = { srcX: srcPt.x, srcY: srcPt.y };
            updateGeorefAlignBar();
            scheduleRender(false);
            root.WL.UI.toast(`📌 पिन #${(al.pins.length || 0) + 1}: अब नक्शे पर ठीक उसी चौराहे/मोड़ पर क्लिक करें (रद्द: राइट-क्लिक/Ctrl+Z)`, 3800);
          } else {
            // Step B: Pick matching street intersection on Satellite/Road map -> immediately solve 1/2/3/4+ Pin fit!
            snapshotGeorefPins(al);
            al.pins.push({ srcX: al.pendingPinSrc.srcX, srcY: al.pendingPinSrc.srcY, dstX: w.x, dstY: w.y });
            al.pendingPinSrc = null;
            const mod = root.WL.GeorefAlign.refreshPinModel(al);
            updateGeorefAlignBar();
            scheduleRender(true);
            const mLbl = mod ? (mod.kind === 'tps' ? 'Smooth TPS' : mod.kind === 'affine' ? 'Affine' : mod.kind.startsWith('helmert') ? 'Helmert' : 'Move') : '';
            root.WL.UI.toast(`✅ पिन #${al.pins.length} लग गया (${mLbl}) • पिन खींचकर फाइन-ट्यून या Ctrl+Z से Undo करें`, 4200);
          }
          return;
        }
        const hitMode = hitTestGeorefGizmo(sx, sy, al);
        if (hitMode) {
          const ctr = { x: al.cx0 + al.tx, y: al.cy0 + al.ty };
          georefDrag = {
            mode: hitMode,
            startWorld: { x: w.x, y: w.y },
            initAl: Object.assign({}, al),
            startAng: Math.atan2(w.y - ctr.y, w.x - ctr.x),
            startDist: Math.max(4, Math.hypot(w.x - ctr.x, w.y - ctr.y))
          };
          return;
        }
        // Clicked outside gizmo -> pan basemap + network together smoothly
        isPanning = true;
        panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
        return;
      }

      if (S().tool === 'mergeZone') {
        isPanning = true;
        panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
        panClickCandidate = { sx, sy, wx: w.x, wy: w.y, moved: false };
        return;
      }

      if (S().tool === 'select') {
        const net = S().network;
        ensureSpatialIndex(net);
        const z = Math.max(Vp().MIN_ZOOM, S().view.zoom || 1);
        const tol = 14 / z;
        // Interactive Zone Merge directly from Zones view (short click picks/merges; drag >5px still pans smoothly!)
        if (canInteractiveZoneMerge(S())) {
          if (S().zoneMergeFrom) {
            isPanning = true;
            panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
            panClickCandidate = { sx, sy, wx: w.x, wy: w.y, moved: false };
            return;
          }
          const hitBadge = Zo().hitTestZoneBadge ? Zo().hitTestZoneBadge(sx, sy, Vp().worldToScreen, S()) : null;
          if (hitBadge) {
            isPanning = true;
            panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
            panClickCandidate = { sx, sy, wx: w.x, wy: w.y, moved: false };
            return;
          }
        }
        const hitOvVertex = (obj, vTol) => {
          if (!obj || !Array.isArray(obj.points)) return -1;
          let bestIdx = -1, bestD = vTol;
          for (let i = 0; i < obj.points.length; i++) {
            const d = Sp().dist2D(obj.points[i].x, obj.points[i].y, w.x, w.y);
            if (d <= bestD) { bestD = d; bestIdx = i; }
          }
          return bestIdx;
        };
        // 1) If a Barrier or Crossing is already selected, give top priority to dragging its vertex handles OR line body!
        const curSel = S().selected;
        if (curSel && (curSel.kind === 'barrier' || curSel.kind === 'crossing')) {
          const list = curSel.kind === 'barrier' ? (net.barriers || []) : (net.crossings || []);
          const selObj = list.find((item) => item.id === curSel.id);
          if (selObj) {
            const vIdx = hitOvVertex(selObj, 16 / z);
            if (vIdx >= 0) {
              dragOverlay = {
                kind: curSel.kind, obj: selObj, mode: 'vertex', ptIdx: vIdx,
                startWorld: { x: w.x, y: w.y },
                origPts: (selObj.points || []).map((p) => ({ x: p.x, y: p.y })),
                moved: false
              };
              canvas.style.cursor = 'grabbing';
              render();
              return;
            }
            if (hitTestPolylineList([selObj], w.x, w.y, tol * 1.25)) {
              dragOverlay = {
                kind: curSel.kind, obj: selObj, mode: 'whole', ptIdx: -1,
                startWorld: { x: w.x, y: w.y },
                origPts: (selObj.points || []).map((p) => ({ x: p.x, y: p.y })),
                moved: false
              };
              canvas.style.cursor = 'grabbing';
              render();
              return;
            }
          }
        }
        const hitTw = hitTestTubewell(net, w.x, w.y, tol);
        if (hitTw) {
          S().selected = { kind: 'tubewell', id: hitTw.id };
          root.WL.State.bus.emit('selection:changed', S().selected);
          root.WL.State.snapshotNetwork();
          dragTubewell = hitTw;
          render();
          return;
        }
        // 2) Direct vertex-handle grab or click-drag on any unselected Barrier / Crossing (before falling back to pan)
        const hitCr = hitTestPolylineList(net.crossings, w.x, w.y, tol * 1.15);
        const hitBr = hitTestPolylineList(net.barriers, w.x, w.y, tol * 1.15);
        const hitSpot = hitTestSpot(net, w.x, w.y, tol);
        const hitN = spatialIdx.hitTestNode(w.x, w.y, tol);
        if (hitSpot && (!hitN || Sp().dist2D(hitSpot.x, hitSpot.y, w.x, w.y) <= Sp().dist2D(hitN.x, hitN.y, w.x, w.y) + 4 / z)) {
          S().selected = { kind: 'spot', id: hitSpot.id };
          root.WL.State.bus.emit('selection:changed', S().selected);
          render();
          return;
        }
        if (hitCr || hitBr) {
          const ovObj = hitCr || hitBr;
          const ovKind = hitCr ? 'crossing' : 'barrier';
          const vIdx = hitOvVertex(ovObj, 14 / z);
          if (vIdx >= 0 || !hitN) {
            S().selected = { kind: ovKind, id: ovObj.id };
            root.WL.State.bus.emit('selection:changed', S().selected);
            dragOverlay = {
              kind: ovKind, obj: ovObj, mode: vIdx >= 0 ? 'vertex' : 'whole', ptIdx: vIdx,
              startWorld: { x: w.x, y: w.y },
              origPts: (ovObj.points || []).map((p) => ({ x: p.x, y: p.y })),
              moved: false
            };
            canvas.style.cursor = 'grabbing';
            render();
            return;
          }
        }
        // In Tab 4 Zoning + Zones view, clicking inside any zone starts interactive threaded merge on clean mouseup (drag still pans!)
        if (canInteractiveZoneMerge(S()) && S().activeTab === 'zoning') {
          const hitZ = Zo().hitTestZoneTarget ? Zo().hitTestZoneTarget(w.x, w.y, sx, sy, Vp().worldToScreen, S()) : null;
          if (hitZ && hitZ.zoneId) {
            isPanning = true;
            panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
            panClickCandidate = { sx, sy, wx: w.x, wy: w.y, moved: false };
            return;
          }
        }
        if (hitN) {
          S().selected = { kind: 'node', id: hitN.id };
          root.WL.State.bus.emit('selection:changed', S().selected);
          // Prevent accidental ripping of surveyed DXF/CAD junctions! Only drag a node when holding Alt.
          if (e.altKey) {
            root.WL.State.snapshotNetwork();
            dragNode = hitN;
          } else {
            isPanning = true;
            panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
          }
          render();
          return;
        }
        isPanning = true;
        panStart = { x: e.clientX - S().view.x, y: e.clientY - S().view.y };
        handleCanvasClick(w.x, w.y);
        return;
      }

      // Photoshop Lasso supports BOTH click-polygon AND freehand drag!
      if (S().tool === 'lasso') {
        isFreehandLasso = true;
        lastFreehandScr = { x: sx, y: sy };
        handleCanvasClick(w.x, w.y);
        return;
      }

      handleCanvasClick(w.x, w.y);
    });

    window.addEventListener('mousemove', (e) => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const tgtNode = (e.target && typeof Node !== 'undefined' && e.target instanceof Node) ? e.target : null;
      const overFloatingUi = Boolean(tgtNode && (
        (pipWrapEl && !pipWrapEl.classList.contains('hidden') && pipWrapEl.contains(tgtNode)) ||
        (pipRestoreBtn && !pipRestoreBtn.classList.contains('hidden') && pipRestoreBtn.contains(tgtNode)) ||
        (kmlPanelEl && !kmlPanelEl.classList.contains('hidden') && kmlPanelEl.contains(tgtNode)) ||
        (kmlRestoreBtn && !kmlRestoreBtn.classList.contains('hidden') && kmlRestoreBtn.contains(tgtNode)) ||
        (selBarEl && !selBarEl.classList.contains('hidden') && selBarEl.contains(tgtNode)) ||
        (gaBarEl && !gaBarEl.classList.contains('hidden') && gaBarEl.contains(tgtNode)) ||
        (searchBoxEl && searchBoxEl.contains(tgtNode))
      ));
      if (overFloatingUi && !isPanning && !dragNode && !dragTubewell && !dragOverlay && !isFreehandLasso && !georefDrag) {
        if (hintEl) hintEl.classList.add('hidden');
        hidePinTooltip();
        return;
      }
      const inside = sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height;
      mouseInCanvas = inside;
      const w = Vp().screenToWorld(sx, sy);
      mouseWorld = w;
      updateCoordsReadout();

      if (georefDrag && S().georefAlign && S().georefAlign.active) {
        const al = S().georefAlign;
        const m = georefDrag.mode;
        if (m === 'pin') {
          const pin = al.pins && al.pins[georefDrag.pinIdx];
          if (pin) {
            pin.dstX = w.x;
            pin.dstY = w.y;
            root.WL.GeorefAlign.refreshPinModel(al);
            updateGeorefAlignBar();
            scheduleRender(true);
          }
          return;
        }
        const init = georefDrag.initAl;
        if (m === 'move') {
          al.tx = init.tx + (w.x - georefDrag.startWorld.x);
          al.ty = init.ty + (w.y - georefDrag.startWorld.y);
        } else if (m === 'rot') {
          const ctr = { x: init.cx0 + init.tx, y: init.cy0 + init.ty };
          const curAng = Math.atan2(w.y - ctr.y, w.x - ctr.x);
          let dAng = curAng - georefDrag.startAng;
          while (dAng > Math.PI) dAng -= 2 * Math.PI;
          while (dAng < -Math.PI) dAng += 2 * Math.PI;
          let deg = init.rotDeg + (dAng * 180) / Math.PI;
          while (deg > 180) deg -= 360;
          while (deg <= -180) deg += 360;
          al.rotDeg = deg;
        } else if (m === 't' || m === 'b' || m === 'l' || m === 'r') {
          const loc = root.WL.GeorefAlign.worldToLocalStretched(w.x, w.y, init);
          if (m === 'l' || m === 'r') {
            al.sx = Math.max(0.05, Math.min(20, Math.abs(loc.lx) / Math.max(1, init.hx0)));
          } else {
            al.sy = Math.max(0.05, Math.min(20, Math.abs(loc.ly) / Math.max(1, init.hy0)));
          }
        } else {
          // Corner handle: uniform scale (or independent X/Y stretch when holding Alt)
          if (e.altKey) {
            const loc = root.WL.GeorefAlign.worldToLocalStretched(w.x, w.y, init);
            al.sx = Math.max(0.05, Math.min(20, Math.abs(loc.lx) / Math.max(1, init.hx0)));
            al.sy = Math.max(0.05, Math.min(20, Math.abs(loc.ly) / Math.max(1, init.hy0)));
          } else {
            const ctr = { x: init.cx0 + init.tx, y: init.cy0 + init.ty };
            const curDist = Math.max(4, Math.hypot(w.x - ctr.x, w.y - ctr.y));
            const ratio = curDist / georefDrag.startDist;
            al.sx = Math.max(0.05, Math.min(20, init.sx * ratio));
            al.sy = Math.max(0.05, Math.min(20, init.sy * ratio));
          }
        }
        updateGeorefAlignBar();
        scheduleRender(true);
        return;
      }

      if (hintEl) {
        const st = S();
        if (st.tool !== 'select' && inside) {
          const isHi = st.lang !== 'en';
          const isMergeZ = st.tool === 'mergeZone';
          const isLasso = st.tool === 'lasso';
          const multi = ['road', 'barrier', 'boundary', 'ward', 'zonePoly'].includes(st.tool);
          const linkT = ['pipe', 'connect', 'pump', 'valve'].includes(st.tool);
          hintEl.textContent = isMergeZ
            ? (st.zoneMergeFrom
              ? (isHi ? `🔗 ${st.zoneMergeFrom} → दूसरे ज़ोन पर क्लिक करें • Ctrl+Z / Esc रद्द` : `🔗 ${st.zoneMergeFrom} → Click target zone to merge • Ctrl+Z / Esc cancel`)
              : (isHi ? '🔗 ज़ोन मर्ज: पहले किसी ज़ोन पर क्लिक करें • Esc बाहर' : '🔗 Merge Zones: Click first zone • Esc exit'))
            : isLasso
              ? 'Lasso Select: Click or drag • Ctrl+Z undo point • Double-click / Right-click finish • Esc cancel'
              : multi
                ? `Tool: ${st.tool} (Click pts • Ctrl+Z undo point • Double-click / Right-click finish • Esc cancel)`
                : linkT
                  ? (st.pendingFrom ? `Chain ${st.tool}: Click next point • Ctrl+Z undo point • Right-click / Double-click / Esc end` : `${st.tool}: Click snapped node or empty space to start • Esc cancel`)
                  : `Tool: ${st.tool} (Esc to cancel)`;
          hintEl.style.left = (e.clientX + 16) + 'px';
          hintEl.style.top = (e.clientY + 16) + 'px';
          hintEl.classList.remove('hidden');
        } else {
          hintEl.classList.add('hidden');
        }
      }

      if (isFreehandLasso && S().tool === 'lasso' && inside) {
        if (Math.hypot(sx - lastFreehandScr.x, sy - lastFreehandScr.y) >= 8) {
          lastFreehandScr = { x: sx, y: sy };
          S().pendingPts.push({ x: Number(w.x.toFixed(1)), y: Number(w.y.toFixed(1)) });
          ensureAntsLoop();
          scheduleRender(false);
        }
        return;
      }

      if (dragOverlay && dragOverlay.obj && Array.isArray(dragOverlay.obj.points)) {
        const z = Math.max(Vp().MIN_ZOOM, S().view.zoom || 1);
        const dx = w.x - dragOverlay.startWorld.x;
        const dy = w.y - dragOverlay.startWorld.y;
        if (!dragOverlay.moved && Math.hypot(dx, dy) > 2 / z) {
          root.WL.State.snapshotNetwork();
          dragOverlay.moved = true;
        }
        if (dragOverlay.moved) {
          if (dragOverlay.mode === 'vertex' && dragOverlay.ptIdx >= 0 && dragOverlay.ptIdx < dragOverlay.obj.points.length) {
            dragOverlay.obj.points[dragOverlay.ptIdx] = { x: Number(w.x.toFixed(1)), y: Number(w.y.toFixed(1)) };
          } else {
            for (let i = 0; i < dragOverlay.origPts.length; i++) {
              dragOverlay.obj.points[i] = {
                x: Number((dragOverlay.origPts[i].x + dx).toFixed(1)),
                y: Number((dragOverlay.origPts[i].y + dy).toFixed(1))
              };
            }
          }
          scheduleRender(true);
        }
        return;
      }

      if (dragTubewell) {
        dragTubewell.x = Number(w.x.toFixed(1));
        dragTubewell.y = Number(w.y.toFixed(1));
        const rm = (S().network && S().network.risingMains || []).find((r) => r.twId === dragTubewell.id);
        if (rm && Array.isArray(rm.points) && rm.points.length >= 2) {
          rm.points[0] = { x: dragTubewell.x, y: dragTubewell.y };
        }
        scheduleRender(true);
        return;
      }

      if (dragNode) {
        const oldX = dragNode.x, oldY = dragNode.y;
        const nx = Number(w.x.toFixed(1));
        const ny = Number(w.y.toFixed(1));
        dragNode.x = nx;
        dragNode.y = ny;
        // Keep connected polyline pipe vertices attached to dragNode so pipes NEVER detach!
        const links = (S().network && S().network.links) || [];
        for (let i = 0; i < links.length; i++) {
          const l = links[i];
          if (l.from !== dragNode.id && l.to !== dragNode.id) continue;
          if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
            const v0 = l.vertices[0], vn = l.vertices[l.vertices.length - 1];
            const d0 = Math.hypot(v0.x - oldX, v0.y - oldY);
            const dn = Math.hypot(vn.x - oldX, vn.y - oldY);
            if (d0 <= dn) { v0.x = nx; v0.y = ny; } else { vn.x = nx; vn.y = ny; }
            let len = 0;
            for (let k = 1; k < l.vertices.length; k++) len += Math.hypot(l.vertices[k].x - l.vertices[k - 1].x, l.vertices[k].y - l.vertices[k - 1].y);
            l.length = Math.max(1, Number(len.toFixed(1)));
          } else {
            const other = spatialIdx.nodeMap.get(l.from === dragNode.id ? l.to : l.from);
            if (other) l.length = Math.max(1, Number(Math.hypot(other.x - nx, other.y - ny).toFixed(1)));
          }
        }
        scheduleRender(true);
        return;
      }

      if (isPanning) {
        if (panClickCandidate && !panClickCandidate.moved && Math.hypot(sx - panClickCandidate.sx, sy - panClickCandidate.sy) > 5) {
          panClickCandidate.moved = true;
        }
        if (!panClickCandidate || panClickCandidate.moved) {
          S().view.x = e.clientX - panStart.x;
          S().view.y = e.clientY - panStart.y;
          scheduleRender(true);
        }
        return;
      }

      // Active Issue / Search Pinpoint Hover Tooltip (takes priority over Zone tooltip when hovering pin!)
      if (inside) {
        const showingPinTip = updatePinTooltip(e.clientX, e.clientY, sx, sy);
        if (showingPinTip) hideZoneTooltip();
        else updateZoneTooltip(e.clientX, e.clientY, w.x, w.y, sx, sy);
      } else {
        hidePinTooltip();
        hideZoneTooltip();
      }

      // Ultra-fast overlay-only redraw on mousemove (zero spatial rebuild, zero 16k redraw!)
      if ((S().tool !== 'select' || S().zoneMergeFrom || (S().georefAlign && S().georefAlign.active && S().georefAlign.pendingPinSrc)) && inside) {
        scheduleRender(false);
      } else if (inside && S().underlay && S().underlay.pipVisible !== false) {
        schedulePipRender();
      }
    });

    canvas.addEventListener('mouseleave', () => {
      mouseInCanvas = false;
      if (hintEl) hintEl.classList.add('hidden');
      hidePinTooltip();
      hideZoneTooltip();
      if (S().tool !== 'select') scheduleRender(false);
      else if (S().underlay && S().underlay.pipVisible !== false) schedulePipRender();
    });

    const releasePointerStates = (isBlur) => {
      if (isFreehandLasso) {
        isFreehandLasso = false;
        // If user freehand-dragged a closed stroke (>5 points), finalize selection immediately on mouseup!
        if (!isBlur && S().tool === 'lasso' && S().pendingPts && S().pendingPts.length >= 6) {
          finishPendingShape();
        }
      }
      if (dragOverlay) {
        const ov = dragOverlay;
        dragOverlay = null;
        lastCursor = '';
        if (canvas) canvas.style.cursor = 'default';
        if (ov.moved) {
          markSpatialDirty();
          root.WL.State.bus.emit('network:changed', { reason: 'move_barrier' });
          root.WL.State.bus.emit('selection:changed', S().selected);
          const isBar = ov.kind === 'barrier';
          root.WL.UI.toast(S().lang === 'hi'
            ? (isBar ? '🚧 बैरियर लाइन खिसकाई गई — नई सीमा लागू करने हेतु "ऑटो ज़ोनिंग चलाएँ" दबाएँ' : '🌉 क्रॉसिंग गेट खिसकाया गया — "ऑटो ज़ोनिंग चलाएँ" दबाएँ')
            : (isBar ? '🚧 Barrier moved — click "Run Auto-Zoning" to re-partition' : '🌉 Crossing moved — click "Run Auto-Zoning" to apply'), 3600);
        }
      }
      if (dragTubewell) {
        const movedTw = dragTubewell;
        dragTubewell = null;
        if (root.WL.WaterZoning && root.WL.WaterZoning.updateTubewellRisingMain) {
          root.WL.WaterZoning.updateTubewellRisingMain(S().network, movedTw);
        }
        markSpatialDirty();
        root.WL.State.bus.emit('network:changed', { reason: 'move' });
        root.WL.State.bus.emit('selection:changed', S().selected);
      }
      if (dragNode) {
        dragNode = null;
        markSpatialDirty();
        root.WL.State.bus.emit('network:changed', { reason: 'move' });
      }
      georefDrag = null;
      isPanning = false;
      if (panClickCandidate) {
        const cand = panClickCandidate;
        panClickCandidate = null;
        if (!isBlur && !cand.moved) {
          handleZoneMergeClick(cand.wx, cand.wy, cand.sx, cand.sy);
        }
      }
    };
    window.addEventListener('mouseup', () => releasePointerStates(false));
    window.addEventListener('blur', () => releasePointerStates(true));

    canvas.addEventListener('dblclick', (e) => {
      e.preventDefault();
      finishPendingShape();
    });

    // Smooth, unlimited-feeling cursor-anchored zoom (0.2% – 10,000%!) — NEVER gets stuck!
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const dy = Math.max(-180, Math.min(180, e.deltaY));
      const factor = Math.pow(1.0018, -dy);
      if (Vp().zoomAtScreen(sx, sy, factor)) {
        updateCoordsReadout();
        scheduleRender(true);
      }
    }, { passive: false });

    window.addEventListener('resize', resize);
    resize();
  }

  function clonePins(pins) {
    return (pins || []).map((p) => ({ srcX: p.srcX, srcY: p.srcY, dstX: p.dstX, dstY: p.dstY }));
  }

  function snapshotGeorefPins(al) {
    if (!al) return;
    al.pinHistory = al.pinHistory || [];
    al.pinHistory.push(clonePins(al.pins));
    if (al.pinHistory.length > 40) al.pinHistory.shift();
    al.pinFuture = [];
  }

  function undoGeorefPin() {
    const al = S().georefAlign;
    if (!al || !al.active) return false;
    if (al.pendingPinSrc) {
      al.pendingPinSrc = null;
      updateGeorefAlignBar();
      scheduleRender(false);
      return true;
    }
    if (al.pinHistory && al.pinHistory.length > 0) {
      al.pinFuture = al.pinFuture || [];
      al.pinFuture.push(clonePins(al.pins));
      al.pins = al.pinHistory.pop();
      root.WL.GeorefAlign.refreshPinModel(al);
      updateGeorefAlignBar();
      scheduleRender(true);
      root.WL.UI.toast(`↩ पिन Undo (${al.pins.length} पिन शेष)`, 2400);
      return true;
    }
    if (al.pins && al.pins.length > 0) {
      al.pinFuture = al.pinFuture || [];
      al.pinFuture.push(clonePins(al.pins));
      al.pins.pop();
      root.WL.GeorefAlign.refreshPinModel(al);
      updateGeorefAlignBar();
      scheduleRender(true);
      root.WL.UI.toast(`↩ पिन Undo (${al.pins.length} पिन शेष)`, 2400);
      return true;
    }
    return false;
  }

  function redoGeorefPin() {
    const al = S().georefAlign;
    if (!al || !al.active || !al.pinFuture || al.pinFuture.length === 0) return false;
    al.pinHistory = al.pinHistory || [];
    al.pinHistory.push(clonePins(al.pins));
    al.pins = al.pinFuture.pop();
    al.pendingPinSrc = null;
    root.WL.GeorefAlign.refreshPinModel(al);
    updateGeorefAlignBar();
    scheduleRender(true);
    root.WL.UI.toast(`↪ पिन Redo (${al.pins.length} पिन)`, 2400);
    return true;
  }

  function hitTestGeorefPin(sx, sy, al) {
    if (!al || !Array.isArray(al.pins) || !al.pins.length) return -1;
    const w2s = Vp().worldToScreen;
    for (let i = al.pins.length - 1; i >= 0; i--) {
      const sp = w2s(al.pins[i].dstX, al.pins[i].dstY);
      if (Math.hypot(sp.x - sx, sp.y - sy) <= 13) return i;
    }
    return -1;
  }

  function findNearestOriginalNetworkPoint(sx, sy, fallbackWorld, al) {
    const net = S().network;
    const nodes = (net && net.nodes) || [];
    const links = (net && net.links) || [];
    const w2s = Vp().worldToScreen;
    let bestPt = null, bestD = 22;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const t = root.WL.GeorefAlign.transformPoint(n.x, n.y, al);
      const sp = w2s(t.x, t.y);
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d < bestD) { bestD = d; bestPt = { x: n.x, y: n.y }; }
    }
    if (bestPt) return bestPt;
    // Also snap accurately to any pipe segment/vertex in transformed screen space!
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    let bestSegD = 18;
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) continue;
      const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2) ? l.vertices : [a, b];
      for (let k = 0; k < pts.length - 1; k++) {
        const t0 = root.WL.GeorefAlign.transformPoint(pts[k].x, pts[k].y, al);
        const t1 = root.WL.GeorefAlign.transformPoint(pts[k + 1].x, pts[k + 1].y, al);
        const s0 = w2s(t0.x, t0.y), s1 = w2s(t1.x, t1.y);
        const pr = Sp().projectPointToSeg(sx, sy, s0.x, s0.y, s1.x, s1.y);
        if (pr.dist < bestSegD) {
          bestSegD = pr.dist;
          bestPt = {
            x: pts[k].x + (pts[k + 1].x - pts[k].x) * pr.t,
            y: pts[k].y + (pts[k + 1].y - pts[k].y) * pr.t
          };
        }
      }
    }
    if (bestPt) return bestPt;
    // Also snap to KML road / barrier / boundary / zone vertices & segments when aligning KML layers!
    const snapPolyCollections = [net && net.roads, net && net.barriers, net && net.boundaries, net && net.zonePolys, net && net.wardsPoly];
    const snapWorldTol = 24 / Math.max(0.002, S().view.zoom || 1);
    const invClick = (!al.pins || al.pins.length === 0) ? root.WL.GeorefAlign.inverseGizmoPoint(fallbackWorld.x, fallbackWorld.y, al) : null;
    for (let ci = 0; ci < snapPolyCollections.length; ci++) {
      const col = snapPolyCollections[ci];
      if (!Array.isArray(col) || !col.length) continue;
      for (let i = 0; i < col.length; i++) {
        const obj = col[i];
        const pts = obj && obj.points;
        if (!Array.isArray(pts) || pts.length < 2) continue;
        if (invClick && obj._bb) {
          if (obj._bb[1] < invClick.x - snapWorldTol || obj._bb[0] > invClick.x + snapWorldTol || obj._bb[3] < invClick.y - snapWorldTol || obj._bb[2] > invClick.y + snapWorldTol) continue;
        }
        for (let k = 0; k < pts.length - 1; k++) {
          const t0 = root.WL.GeorefAlign.transformPoint(pts[k].x, pts[k].y, al);
          const t1 = root.WL.GeorefAlign.transformPoint(pts[k + 1].x, pts[k + 1].y, al);
          const s0 = w2s(t0.x, t0.y), s1 = w2s(t1.x, t1.y);
          const pr = Sp().projectPointToSeg(sx, sy, s0.x, s0.y, s1.x, s1.y);
          if (pr.dist < bestSegD) {
            bestSegD = pr.dist;
            bestPt = {
              x: pts[k].x + (pts[k + 1].x - pts[k].x) * pr.t,
              y: pts[k].y + (pts[k + 1].y - pts[k].y) * pr.t
            };
          }
        }
      }
    }
    if (bestPt) return bestPt;
    if (!al.pins || al.pins.length === 0) return root.WL.GeorefAlign.inverseGizmoPoint(fallbackWorld.x, fallbackWorld.y, al);
    return null;
  }

  function updateGeorefAlignBar() {
    const st = S();
    const al = st.georefAlign;
    const active = Boolean(al && al.active);
    if (gaBarEl) gaBarEl.classList.toggle('hidden', !active);
    const btn = document.getElementById('hudGeorefBtn');
    if (btn) btn.classList.toggle('active', active);
    if (!active) return;

    const pCnt = (al.pins && al.pins.length) || 0;
    const canUndo = pCnt > 0 || Boolean(al.pendingPinSrc) || (al.pinHistory && al.pinHistory.length > 0);
    const canRedo = Boolean(al.pinFuture && al.pinFuture.length > 0);
    if (gaPinBtn) {
      gaPinBtn.classList.toggle('active', Boolean(al.pinMode));
      gaPinBtn.textContent = al.pendingPinSrc ? `📌 #${pCnt + 1} मैप पर क्लिक` : `📌 पिन (${pCnt})`;
    }
    if (gaUndoPinBtn) gaUndoPinBtn.classList.toggle('hidden', !canUndo);
    if (gaRedoPinBtn) gaRedoPinBtn.classList.toggle('hidden', !canRedo);
    if (gaLockScaleChk) gaLockScaleChk.checked = Boolean(al.lockScale);
    if (gaKeepLenChk) gaKeepLenChk.checked = al.preserveLengths !== false;
    if (canvas) canvas.style.cursor = al.pinMode ? 'crosshair' : '';

    if (gaStatusEl) {
      const lockBadge = (st.network && st.network.georef && st.network.georef.locked) ? `🔒 ${st.network.georef.zone}${st.network.georef.hemi} • ` : '';
      if (pCnt > 0 && al._pinModel) {
        const kindTag = al._pinModel.kind === 'tps' ? 'TPS' : al._pinModel.kind === 'affine' ? 'Affine' : al._pinModel.kind === 'helmert-rigid' ? '1:1 Rigid' : al._pinModel.kind === 'helmert' ? 'Helmert' : 'Move';
        gaStatusEl.textContent = `${lockBadge}${kindTag} (${pCnt} पिन) • स्केल ${(al._pinModel.scaleAvg || 1).toFixed(3)}×`;
      } else if (al.lockScale) {
        gaStatusEl.textContent = `${lockBadge}Rot: ${al.rotDeg.toFixed(1)}° • 1:1 लॉक`;
      } else {
        gaStatusEl.textContent = `${lockBadge}Rot: ${al.rotDeg.toFixed(1)}° • Sx: ${al.sx.toFixed(2)}× • Sy: ${al.sy.toFixed(2)}×`;
      }
    }
  }

  function hitTestGeorefGizmo(sx, sy, al) {
    if (!al || !root.WL.GeorefAlign) return null;
    if (al.pins && al.pins.length > 0) return null;
    const z = Math.max(Vp().MIN_ZOOM, S().view.zoom || 1);
    const gz = root.WL.GeorefAlign.getGizmoGeometry(al, 32 / z);
    const w2s = Vp().worldToScreen;
    const near = (pt, r = 13) => {
      const p = w2s(pt.x, pt.y);
      return Math.hypot(p.x - sx, p.y - sy) <= r;
    };
    if (near(gz.rotKnob, 15)) return 'rot';
    if (!al.lockScale) {
      for (const k of ['tl', 'tr', 'br', 'bl']) { if (near(gz.corners[k], 13)) return k; }
      for (const k of ['t', 'r', 'b', 'l']) { if (near(gz.edges[k], 12)) return k; }
    }
    const wPt = Vp().screenToWorld(sx, sy);
    const loc = root.WL.GeorefAlign.worldToLocalStretched(wPt.x, wPt.y, al);
    if (Math.abs(loc.lx) <= gz.hx && Math.abs(loc.ly) <= gz.hy) return 'move';
    return null;
  }

  function startGeorefAlign() {
    const st = S();
    const net = st.network;
    const hasGeoContent = Boolean(net && (
      (net.nodes && net.nodes.length) ||
      (net.roads && net.roads.length) ||
      (net.barriers && net.barriers.length) ||
      (net.boundaries && net.boundaries.length) ||
      (net.zonePolys && net.zonePolys.length) ||
      (net.wardsPoly && net.wardsPoly.length) ||
      (net.spots && net.spots.length)
    ));
    if (!hasGeoContent) {
      root.WL.UI.toast('पहले कोई नेटवर्क या DXF/PDF/KML लोड करें');
      return;
    }
    if (!st.network.georef || !st.network.georef.enabled) {
      const defG = root.WaterLiteGeo.createDefaultGeo(st.network);
      st.network.georef = defG;
      st.network.geo = defG;
    }
    if (!st.display.bgMap || st.display.bgMap === 'none') {
      st.display.bgMap = 'gmap_hybrid';
      const sel = document.getElementById('bgMapSelect');
      if (sel) sel.value = 'gmap_hybrid';
    }
    const origGeoSnap = st.network.georef ? Object.assign({}, st.network.georef) : null;
    st.tool = 'select';
    st.georefAlign = root.WL.GeorefAlign.initAlign(st.network, { autoCalibrate: true, preserveLengths: true });
    st.georefAlign._origGeoSnapshot = origGeoSnap;
    if (gaLatLngIn && st.network.georef) {
      const lat = st.network.georef.anchorLat;
      const lng = st.network.georef.anchorLng;
      if (Number.isFinite(lat) && Number.isFinite(lng)) gaLatLngIn.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    }
    updateGeorefAlignBar();
    scheduleRender(true);
    root.WL.UI.toast('🌐 Georef Align (1:1 ऑटो-स्केल): Move/Rotate करें या "📌 पिन" से चौराहे मिलाएँ → फिर "✅ Georef लागू करें"', 5400);
  }

  function cancelGeorefTool() {
    const al = S().georefAlign;
    if (!al || !al.active) return false;
    if (al.pendingPinSrc) {
      al.pendingPinSrc = null;
      updateGeorefAlignBar();
      scheduleRender(false);
      return true;
    }
    if (al.pinMode) {
      al.pinMode = false;
      updateGeorefAlignBar();
      scheduleRender(false);
      return true;
    }
    // Preserve all Georef edits & pins — Esc NEVER exits Georef or discards adjustments!
    return true;
  }

  function hasUnsavedGeorefChanges(al) {
    if (!al || !al.active) return false;
    if (Array.isArray(al.pins) && al.pins.length > 0) return true;
    if (Math.abs(al.tx || 0) > 0.5 || Math.abs(al.ty || 0) > 0.5) return true;
    if (Math.abs(al.rotDeg || 0) > 0.05) return true;
    if (Math.abs((al.sx || 1) - 1) > 0.002 || Math.abs((al.sy || 1) - 1) > 0.002) return true;
    return false;
  }

  function ensureNetworkVisibleInViewport() {
    if (!stageEl || !S().network) return;
    const nodes = S().network.nodes || [];
    if (!nodes.length) return;
    const w = stageEl.clientWidth || 800;
    const h = stageEl.clientHeight || 500;
    const w2s = Vp().worldToScreen;
    let inView = 0;
    const step = Math.max(1, Math.floor(nodes.length / 200));
    let tested = 0;
    for (let i = 0; i < nodes.length; i += step) {
      const sp = w2s(nodes[i].x, nodes[i].y);
      tested++;
      if (sp.x >= -20 && sp.x <= w + 20 && sp.y >= -20 && sp.y <= h + 20) inView++;
    }
    if (tested > 0 && inView / tested < 0.08) {
      fitView();
    }
  }

  function forceExitGeorefAlign(opts) {
    const o = opts || {};
    const st = S();
    if (o.restoreOrigGeo && st.georefAlign && st.georefAlign._origGeoSnapshot && st.network) {
      st.network.georef = Object.assign({}, st.georefAlign._origGeoSnapshot);
      st.network.geo = st.network.georef;
      if (Vp().clearTileCache) Vp().clearTileCache();
    }
    st.georefAlign = null;
    georefDrag = null;
    if (canvas) canvas.style.cursor = '';
    updateGeorefAlignBar();
    if (o.recenterIfOffscreen !== false) ensureNetworkVisibleInViewport();
    scheduleRender(true);
  }

  function exitGeorefAlign() {
    const st = S();
    const al = st.georefAlign;
    if (!al || !al.active) {
      forceExitGeorefAlign({ recenterIfOffscreen: false });
      return;
    }
    if (!hasUnsavedGeorefChanges(al)) {
      forceExitGeorefAlign({ recenterIfOffscreen: true });
      return;
    }
    const isHi = st.lang !== 'en';
    const pinCnt = (al.pins && al.pins.length) || 0;
    const mod = al._pinModel;
    const rotVal = mod ? mod.rotDeg : (al.rotDeg || 0);
    const summaryTxt = isHi
      ? `पिन: <b>${pinCnt}</b> • रोटेशन: <b>${rotVal.toFixed(1)}°</b>`
      : `Pins: <b>${pinCnt}</b> • Rotation: <b>${rotVal.toFixed(1)}°</b>`;
    if (root.WL.UI && root.WL.UI.openModal) {
      root.WL.UI.openModal(
        isHi ? '⚠️ Georef बदलाव अभी लागू नहीं हुए' : '⚠️ Unsaved Georef Changes',
        `<div style="font-size:13px;line-height:1.55">
          <p style="margin:0 0 8px">${isHi
            ? 'आपने नक्शे में Georef सुधार किए हैं लेकिन अभी <b>"✅ Georef लागू करें"</b> नहीं दबाया है।'
            : 'You have unsaved Georef alignment edits that have not been applied yet.'}</p>
          <div style="padding:7px 10px;border-radius:8px;background:var(--bg-subtle,rgba(148,163,184,0.12));margin-bottom:8px">${summaryTxt}</div>
          <p style="margin:0;color:var(--text-dim,#94a3b8);font-size:12px">${isHi
            ? 'बाहर निकलने से पहले इन्हें लागू करना चाहेंगे या रद्द करना चाहेंगे?'
            : 'Would you like to apply these changes before closing, or discard them?'}</p>
        </div>`,
        [
          {
            label: isHi ? '✅ लागू करें और बंद करें' : '✅ Apply & Close',
            cls: 'btn btn-primary',
            onClick: () => {
              root.WL.UI.closeModal();
              applyGeorefAlign();
              forceExitGeorefAlign({ recenterIfOffscreen: false });
            }
          },
          {
            label: isHi ? '↩ बदलाव रद्द करें' : '↩ Discard Changes',
            cls: 'btn btn-danger',
            onClick: () => {
              root.WL.UI.closeModal();
              forceExitGeorefAlign({ recenterIfOffscreen: true, restoreOrigGeo: true });
              root.WL.UI.toast(isHi ? '↩ Georef के बिना-लागू बदलाव रद्द किए गए' : '↩ Discarded unsaved Georef changes');
            }
          },
          {
            label: isHi ? 'रुकें' : 'Stay',
            cls: 'btn',
            onClick: () => root.WL.UI.closeModal()
          }
        ],
        { warnGlow: true }
      );
      return;
    }
    forceExitGeorefAlign({ recenterIfOffscreen: true, restoreOrigGeo: true });
  }

  function toggleGeorefAlign() {
    const st = S();
    if (st.georefAlign && st.georefAlign.active) exitGeorefAlign();
    else startGeorefAlign();
  }

  function applyGeorefAlign() {
    const st = S();
    if (!st.network || !st.georefAlign || !st.georefAlign.active) return;
    root.WL.State.snapshotNetwork();
    const keepLen = st.georefAlign.preserveLengths !== false;
    const lockSc = Boolean(st.georefAlign.lockScale);
    const res = root.WL.GeorefAlign.bakeGeorefAlign(st.network, st.underlay, st.georefAlign);
    if (!res || !res.ok) {
      root.WL.UI.toast('Georef लागू करने में त्रुटि हुई');
      return;
    }
    // Reset live gizmo around newly locked network so user can verify or export KML / UTM DXF / GeoPDF directly
    st.georefAlign = root.WL.GeorefAlign.initAlign(st.network, { autoCalibrate: false, preserveLengths: keepLen, lockScale: lockSc });
    st.georefAlign._origGeoSnapshot = st.network.georef ? Object.assign({}, st.network.georef) : null;
    if (gaLatLngIn && Number.isFinite(res.centerLat) && Number.isFinite(res.centerLng)) {
      gaLatLngIn.value = `${res.centerLat.toFixed(5)}, ${res.centerLng.toFixed(5)}`;
    }
    markSpatialDirty();
    root.WL.State.bus.emit('network:changed', { reason: 'georef' });
    updateGeorefAlignBar();
    scheduleRender(true);
    if (root.WL.Drawer) root.WL.Drawer.render();
    const lenNote = res.preserveLengths ? 'मूल पाइप लंबाई सुरक्षित' : 'UTM लंबाई अपडेट';
    const driftTxt = `${res.scaleDriftPct >= 0 ? '+' : ''}${res.scaleDriftPct}%`;
    root.WL.UI.toast(`✅ Georef लॉक (${res.method}, UTM ${res.utmZone}) • ${lenNote} (स्केल अंतर ${driftTxt})`, 6500);
  }

  return {
    init,
    resize,
    render,
    markSpatialDirty,
    fitView,
    zoomTo,
    zoomBy,
    focusProblem,
    focusFeature,
    clearActivePin,
    executeZoneMerge,
    cancelZoneMerge,
    openCanvasSearch,
    syncSearchLocale,
    renderKmlLayersPanel,
    finishPendingShape,
    commitActiveChain,
    undoPendingStep,
    redoPendingStep,
    clearMultiSelection,
    deleteMultiSelection,
    deleteSelectedElement,
    startGeorefAlign,
    cancelGeorefTool,
    exitGeorefAlign,
    toggleGeorefAlign,
    applyGeorefAlign,
    undoGeorefPin,
    redoGeorefPin
  };
});
