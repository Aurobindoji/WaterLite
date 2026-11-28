/**
 * WaterLite — Interactive Hydraulic Network Editor & UI Controller
 * Features: Steady & 24h EPS Simulation, PRV/FCV Valves, Bilingual Hindi/English UI
 */
(function () {
  'use strict';

  const GRID_PX = 40;

  const state = {
    lang: localStorage.getItem('waterlite_lang') || 'hi',
    simMode: 'steady', // 'steady' | 'eps'
    epsHour: 0,
    epsPlaying: false,
    epsTimer: null,
    epsData: null, // Full 24-hour solveEPS output
    network: null,
    results: null, // Current snapshot (steady or epsData.steps[epsHour])
    tool: 'select', // select | junction | reservoir | tank | pipe | pump | valve | delete
    selected: null,
    hovered: null,
    pendingLinkFrom: null,
    draggingNode: null,
    dragMoved: false,
    isPanning: false,
    panStart: { x: 0, y: 0 },
    view: { x: 0, y: 0, zoom: 1 },
    mouseWorld: { x: 0, y: 0 },
    display: {
      nodeColor: 'pressure',
      pipeColor: 'velocity',
      showArrows: true,
      showLabels: true
    },
    drawerTab: 'nodes',
    history: [],
    future: [],
    draftPattern: null
  };

  // DOM References
  const canvas = document.getElementById('networkCanvas');
  const ctx = canvas.getContext('2d');
  const canvasWrap = document.getElementById('canvasWrap');
  const inspector = document.getElementById('inspector');
  const sampleSelect = document.getElementById('sampleSelect');
  const formulaSelect = document.getElementById('formulaSelect');
  const simModeSelect = document.getElementById('simModeSelect');
  const runBtn = document.getElementById('runBtn');
  const statusPill = document.getElementById('statusPill');
  const langToggleBtn = document.getElementById('langToggleBtn');
  const nodeColorMode = document.getElementById('nodeColorMode');
  const pipeColorMode = document.getElementById('pipeColorMode');
  const showArrowsChk = document.getElementById('showArrows');
  const showLabelsChk = document.getElementById('showLabels');
  const canvasHint = document.getElementById('canvasHint');
  const legendBox = document.getElementById('legendBox');
  const zoomLabel = document.getElementById('zoomLabel');
  const epsBar = document.getElementById('epsBar');
  const epsPlayBtn = document.getElementById('epsPlayBtn');
  const epsClock = document.getElementById('epsClock');
  const epsSlider = document.getElementById('epsSlider');
  const epsMultPill = document.getElementById('epsMultPill');
  const resultsDrawer = document.getElementById('resultsDrawer');
  const drawerBody = document.getElementById('drawerBody');
  const drawerSummary = document.getElementById('drawerSummary');
  const toggleDrawerBtn = document.getElementById('toggleDrawerBtn');
  const alertCountBadge = document.getElementById('alertCountBadge');
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  const patternModal = document.getElementById('patternModal');
  const patternPresetSelect = document.getElementById('patternPresetSelect');
  const patternPreviewSvg = document.getElementById('patternPreviewSvg');
  const patternGrid = document.getElementById('patternGrid');

  // --- Localization ---
  function t(key) {
    const dict = window.WaterLiteI18n[state.lang] || window.WaterLiteI18n.en;
    return dict[key] !== undefined ? dict[key] : (window.WaterLiteI18n.en[key] || key);
  }

  function applyStaticTranslations() {
    document.documentElement.lang = state.lang;
    langToggleBtn.textContent = state.lang === 'hi' ? 'EN' : 'हिं';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    if (state.network) {
      const pat = ensurePattern();
      epsMultPill.textContent = `${t('epsMult')}: ×${fmt(pat[state.epsHour], 2)}`;
    }
    updateStatusPill();
    renderAll();
  }

  function toggleLanguage() {
    state.lang = state.lang === 'hi' ? 'en' : 'hi';
    localStorage.setItem('waterlite_lang', state.lang);
    applyStaticTranslations();
  }

  // --- Helpers ---
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function nextId(prefix, items) {
    let maxNum = 0;
    const re = new RegExp(`^${prefix}-?(\\d+)$`, 'i');
    items.forEach((it) => {
      const m1 = re.exec(it.id);
      const m2 = re.exec(it.label || '');
      if (m1) maxNum = Math.max(maxNum, parseInt(m1[1], 10));
      if (m2) maxNum = Math.max(maxNum, parseInt(m2[1], 10));
    });
    return { id: `${prefix}${maxNum + 1}`, label: `${prefix}-${maxNum + 1}` };
  }

  function screenToWorld(sx, sy) {
    return { x: (sx - state.view.x) / state.view.zoom, y: (sy - state.view.y) / state.view.zoom };
  }

  function snap(val) { return Math.round(val / (GRID_PX / 2)) * (GRID_PX / 2); }

  let _cachedNodeArr = null;
  let _cachedNodeLen = -1;
  let _nodeMap = new Map();
  function getNode(id) {
    if (!state.network) return null;
    const arr = state.network.nodes;
    if (arr !== _cachedNodeArr || arr.length !== _cachedNodeLen) {
      _nodeMap = new Map();
      for (let i = 0; i < arr.length; i++) _nodeMap.set(arr[i].id, arr[i]);
      _cachedNodeArr = arr;
      _cachedNodeLen = arr.length;
    }
    return _nodeMap.get(id) || null;
  }

  function getLink(id) { return state.network.links.find((l) => l.id === id); }
  function fmt(v, digits = 2) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    return Number(v).toFixed(digits);
  }
  function fmtHour(h) { return `${String(h).padStart(2, '0')}:00`; }

  function ensurePattern() {
    if (!state.network.settings.pattern || state.network.settings.pattern.length !== 24) {
      state.network.settings.pattern = window.WaterLitePatterns.residential.slice();
    }
    return state.network.settings.pattern;
  }

  // --- History (Undo/Redo) ---
  function pushHistory() {
    state.history.push(clone(state.network));
    if (state.history.length > 40) state.history.shift();
    state.future = [];
    updateHistoryButtons();
  }

  function undo() {
    if (state.history.length === 0) return;
    state.future.push(clone(state.network));
    state.network = state.history.pop();
    state.selected = null;
    state.pendingLinkFrom = null;
    invalidateResults();
    updateHistoryButtons();
    renderAll();
  }

  function redo() {
    if (state.future.length === 0) return;
    state.history.push(clone(state.network));
    state.network = state.future.pop();
    state.selected = null;
    state.pendingLinkFrom = null;
    invalidateResults();
    updateHistoryButtons();
    renderAll();
  }

  function updateHistoryButtons() {
    undoBtn.disabled = state.history.length === 0;
    redoBtn.disabled = state.future.length === 0;
  }

  // --- Color Scales ---
  function getPressureColor(pressure) {
    if (pressure === null || pressure === undefined) return '#94a3b8';
    const minP = state.network.settings.minPressure ?? 15;
    if (pressure < 0) return '#dc2626';
    if (pressure < minP) return '#f59e0b';
    if (pressure <= 50) return '#16a34a';
    return '#0284c7';
  }

  function getHeadColor(head) {
    if (head === null || head === undefined || !state.results) return '#94a3b8';
    const heads = Object.values(state.results.nodeResults).map((r) => r.head).filter((h) => h !== null);
    const minH = Math.min(...heads);
    const maxH = Math.max(...heads);
    const tVal = maxH > minH ? (head - minH) / (maxH - minH) : 0.5;
    if (tVal < 0.25) return '#ef4444';
    if (tVal < 0.5) return '#f59e0b';
    if (tVal < 0.75) return '#16a34a';
    return '#0284c7';
  }

  function getVelocityColor(vel) {
    const maxV = state.network.settings.maxVelocity ?? 2.5;
    if (vel < 0.3) return '#38bdf8';
    if (vel <= maxV * 0.7) return '#16a34a';
    if (vel <= maxV) return '#f59e0b';
    return '#dc2626';
  }

  function getFlowColor(flowAbs) {
    if (!state.results) return '#64748b';
    const maxF = Math.max(...Object.values(state.results.linkResults).map((r) => Math.abs(r.flowLps || 0)), 1);
    const r = flowAbs / maxF;
    if (r < 0.25) return '#38bdf8';
    if (r < 0.6) return '#16a34a';
    if (r < 0.85) return '#f59e0b';
    return '#dc2626';
  }

  function getHeadlossColor(unitLoss) {
    if (unitLoss < 2) return '#38bdf8';
    if (unitLoss < 8) return '#16a34a';
    if (unitLoss < 15) return '#f59e0b';
    return '#dc2626';
  }

  // --- Simulation & EPS Control ---
  function stopEpsPlayback() {
    state.epsPlaying = false;
    clearInterval(state.epsTimer);
    state.epsTimer = null;
    epsPlayBtn.textContent = '▶';
  }

  function toggleEpsPlayback() {
    if (state.simMode !== 'eps') return;
    if (!state.epsData || !state.epsData.ok) runSimulation();
    if (state.epsPlaying) {
      stopEpsPlayback();
    } else {
      state.epsPlaying = true;
      epsPlayBtn.textContent = '❚❚';
      state.epsTimer = setInterval(() => {
        setEpsHour((state.epsHour + 1) % 24);
      }, 650);
    }
  }

  function setEpsHour(hour) {
    state.epsHour = Math.max(0, Math.min(23, Number(hour) || 0));
    epsSlider.value = state.epsHour;
    epsClock.textContent = fmtHour(state.epsHour);
    const pat = ensurePattern();
    epsMultPill.textContent = `${t('epsMult')}: ×${fmt(pat[state.epsHour], 2)}`;

    if (state.epsData && state.epsData.ok && state.epsData.steps[state.epsHour]) {
      state.results = state.epsData.steps[state.epsHour];
    }
    updateStatusPill();
    renderAll();
  }

  function setSimMode(mode) {
    stopEpsPlayback();
    state.simMode = mode;
    simModeSelect.value = mode;
    const isEps = mode === 'eps';
    epsBar.classList.toggle('hidden', !isEps);
    setTimeout(resizeCanvas, 20);
    if (state.network && state.network.nodes.length > 0) {
      runSimulation();
    }
  }

  function loadSample(key) {
    stopEpsPlayback();
    const sample = window.WaterLiteSamples[key] || window.WaterLiteSamples.gravityLoop;
    state.network = clone(sample);
    ensurePattern();
    state.display.highlightEstimatedGl = false;
    if (state.display.nodeColor === 'glSource') {
      state.display.nodeColor = 'pressure';
      nodeColorMode.value = 'pressure';
    }
    state.selected = null;
    state.pendingLinkFrom = null;
    state.history = [];
    state.future = [];
    formulaSelect.value = state.network.settings.formula || 'HW';
    updateHistoryButtons();
    fitToView();
    if (state.network.nodes.length > 0) {
      runSimulation();
    } else {
      invalidateResults();
      renderAll();
    }
  }

  function invalidateResults() {
    stopEpsPlayback();
    state.results = null;
    state.epsData = null;
    updateStatusPill();
  }

  function updateStatusPill() {
    const res = state.results;
    if (!res) {
      statusPill.className = 'status-pill idle';
      statusPill.textContent = state.network && state.network.nodes.length ? t('modified') : t('ready');
      alertCountBadge.classList.add('hidden');
      drawerSummary.textContent = '';
      return;
    }

    if (!res.ok) {
      statusPill.className = 'status-pill error';
      statusPill.textContent = t('errorPrefix') + (res.errors[0] || '');
      alertCountBadge.textContent = res.errors.length;
      alertCountBadge.classList.remove('hidden');
      drawerSummary.textContent = '';
      return;
    }

    const epsWarns = state.simMode === 'eps' && state.epsData ? state.epsData.globalWarnings : [];
    const totalWarns = res.warnings.length + epsWarns.length;
    const timeTag = state.simMode === 'eps' ? `[${fmtHour(state.epsHour)}] ` : '';

    if (totalWarns > 0) {
      statusPill.className = 'status-pill warn';
      statusPill.textContent = `${timeTag}${t('solved')} (${res.iterations}) • ${totalWarns} ${totalWarns > 1 ? t('alertsWord') : t('alert')}`;
      alertCountBadge.textContent = totalWarns;
      alertCountBadge.classList.remove('hidden');
    } else {
      statusPill.className = 'status-pill ok';
      statusPill.textContent = `${timeTag}${t('balanced')} (${res.iterations} ${t('iters')})`;
      alertCountBadge.classList.add('hidden');
    }

    const s = res.summary;
    const parts = [
      `${t('demand')}: ${fmt(s.totalDemandLps, 1)} L/s`,
      s.minPressure !== null ? `P: ${fmt(s.minPressure, 1)}–${fmt(s.maxPressure, 1)} m` : null,
      `Max V: ${fmt(s.maxVelocity, 2)} m/s`,
      s.totalPumpPowerKw > 0 ? `Pump: ${fmt(s.totalPumpPowerKw, 1)} kW` : null
    ].filter(Boolean);
    drawerSummary.textContent = parts.join('  |  ');
  }

  function runSimulation() {
    if (state.network && state.network.nodes.length > 50000) {
      state.results = {
        ok: false,
        errors: [
          `Network has ${state.network.nodes.length.toLocaleString()} nodes (>50,000 limit). Select a Sub-Network in DXF Import (up to 50,000 nodes) or export CSV/JSON.`
        ],
        warnings: []
      };
      updateStatusPill();
      openDrawer('alerts');
      renderAll();
      return;
    }
    if (state.simMode === 'eps') {
      const eps = window.WaterLiteSolver.solveEPS(state.network);
      state.epsData = eps;
      if (!eps.ok) {
        state.results = eps;
        updateStatusPill();
        openDrawer('alerts');
        renderAll();
        return;
      }
      setEpsHour(state.epsHour);
    } else {
      state.epsData = null;
      const res = window.WaterLiteSolver.solveNetwork(state.network);
      state.results = res;
      updateStatusPill();
      if (!res.ok) openDrawer('alerts');
      renderAll();
    }
  }

  // --- CRUD on Nodes & Links ---
  function addNode(type, wx, wy, recordHistory = true) {
    if (recordHistory) pushHistory();
    const x = snap(wx);
    const y = snap(wy);
    let node;
    if (type === 'junction') {
      const ids = nextId('J', state.network.nodes);
      node = { id: ids.id, type: 'junction', label: ids.label, x, y, elevation: 95, demand: 10 };
    } else if (type === 'reservoir') {
      const ids = nextId('R', state.network.nodes);
      node = { id: ids.id, type: 'reservoir', label: ids.label, x, y, elevation: 120, head: 140 };
    } else {
      const ids = nextId('T', state.network.nodes);
      node = { id: ids.id, type: 'tank', label: ids.label, x, y, elevation: 110, initialLevel: 5, minLevel: 1, maxLevel: 8, diameter: 12 };
    }
    state.network.nodes.push(node);
    state.selected = { kind: 'node', id: node.id };
    invalidateResults();
    renderAll();
    return node;
  }

  function addLink(type, fromId, toId, recordHistory = true) {
    if (fromId === toId) return;
    const duplicate = state.network.links.find(
      (l) => (l.from === fromId && l.to === toId) || (l.from === toId && l.to === fromId)
    );
    if (duplicate) {
      showHint(t('hintDuplicate'));
      return;
    }

    if (recordHistory) pushHistory();
    const n1 = getNode(fromId);
    const n2 = getNode(toId);
    const distPx = Math.hypot(n2.x - n1.x, n2.y - n1.y);
    const metersPerGrid = state.network.settings.gridMeters || 50;
    const autoLength = Math.max(10, Math.round(((distPx / GRID_PX) * metersPerGrid) / 5) * 5);

    let link;
    if (type === 'pump') {
      const ids = nextId('PMP', state.network.links);
      link = { id: ids.id, type: 'pump', label: ids.label, from: fromId, to: toId, designHead: 35, designFlow: 40, shutoffHead: 47, efficiency: 0.75, status: 'open' };
    } else if (type === 'valve') {
      const ids = nextId('V', state.network.links);
      link = { id: ids.id, type: 'valve', label: ids.label, from: fromId, to: toId, valveType: 'PRV', setting: 25, diameter: 150, status: 'open' };
    } else {
      const ids = nextId('P', state.network.links);
      link = { id: ids.id, type: 'pipe', label: ids.label, from: fromId, to: toId, length: autoLength, diameter: 150, roughness: 130, roughnessDW: 0.1, status: 'open' };
    }

    state.network.links.push(link);
    state.selected = { kind: 'link', id: link.id };
    invalidateResults();
    renderAll();
  }

  function deleteElement(target) {
    if (!target) return;
    pushHistory();
    if (target.kind === 'node') {
      state.network.nodes = state.network.nodes.filter((n) => n.id !== target.id);
      state.network.links = state.network.links.filter((l) => l.from !== target.id && l.to !== target.id);
    } else {
      state.network.links = state.network.links.filter((l) => l.id !== target.id);
    }
    if (state.selected && state.selected.id === target.id) state.selected = null;
    invalidateResults();
    renderAll();
  }

  // --- Polyline Helpers (supports straight & bent DXF pipes) ---
  function getLinkPoints(link, a, b) {
    if (Array.isArray(link.vertices) && link.vertices.length >= 2) {
      const pts = link.vertices.slice();
      pts[0] = { x: a.x, y: a.y };
      pts[pts.length - 1] = { x: b.x, y: b.y };
      return pts;
    }
    return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
  }

  function getPolylineMidAndAngle(pts) {
    if (pts.length === 2) {
      return {
        x: (pts[0].x + pts[1].x) / 2,
        y: (pts[0].y + pts[1].y) / 2,
        angle: Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x)
      };
    }
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    const half = total / 2;
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (acc + seg >= half && seg > 1e-6) {
        const f = (half - acc) / seg;
        return {
          x: pts[i - 1].x + f * (pts[i].x - pts[i - 1].x),
          y: pts[i - 1].y + f * (pts[i].y - pts[i - 1].y),
          angle: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x)
        };
      }
      acc += seg;
    }
    const last = pts[pts.length - 1];
    return { x: last.x, y: last.y, angle: 0 };
  }

  // --- Hit Testing ---
  function hitTest(wx, wy) {
    if (!state.network) return null;
    const nodeRadius = 12 / state.view.zoom;
    for (let i = state.network.nodes.length - 1; i >= 0; i--) {
      const n = state.network.nodes[i];
      if (Math.abs(wx - n.x) > nodeRadius || Math.abs(wy - n.y) > nodeRadius) continue;
      if (Math.hypot(wx - n.x, wy - n.y) <= nodeRadius) return { kind: 'node', id: n.id };
    }
    const linkThresh = 8 / state.view.zoom;
    const symbolRadius = 15 / state.view.zoom;
    for (let i = state.network.links.length - 1; i >= 0; i--) {
      const l = state.network.links[i];
      const a = getNode(l.from);
      const b = getNode(l.to);
      if (!a || !b) continue;
      const pts = getLinkPoints(l, a, b);
      // Fast bbox skip for large networks
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let k = 0; k < pts.length; k++) {
        if (pts[k].x < minX) minX = pts[k].x; if (pts[k].x > maxX) maxX = pts[k].x;
        if (pts[k].y < minY) minY = pts[k].y; if (pts[k].y > maxY) maxY = pts[k].y;
      }
      if (wx < minX - symbolRadius || wx > maxX + symbolRadius || wy < minY - symbolRadius || wy > maxY + symbolRadius) continue;

      if (l.type === 'valve' || l.type === 'pump') {
        const mid = getPolylineMidAndAngle(pts);
        if (Math.hypot(wx - mid.x, wy - mid.y) <= symbolRadius) return { kind: 'link', id: l.id };
      }
      for (let s = 1; s < pts.length; s++) {
        if (pointToSegDist(wx, wy, pts[s - 1].x, pts[s - 1].y, pts[s].x, pts[s].y) <= linkThresh) {
          return { kind: 'link', id: l.id };
        }
      }
    }
    return null;
  }

  function pointToSegDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - x1, py - y1);
    const tt = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + tt * dx), py - (y1 + tt * dy));
  }

  // --- Canvas Rendering ---
  function resizeCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderCanvas();
  }

  function fitToView() {
    const rect = canvasWrap.getBoundingClientRect();
    if (!state.network || state.network.nodes.length === 0) {
      state.view = { x: 0, y: 0, zoom: 1 };
      zoomLabel.textContent = '100%';
      renderCanvas();
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    state.network.nodes.forEach((n) => {
      minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
    });
    const pad = 60;
    const w = Math.max(maxX - minX, 200);
    const h = Math.max(maxY - minY, 160);
    const zoom = Math.min(Math.max(Math.min((rect.width - pad * 2) / w, (rect.height - pad * 2) / h), 0.05), 1.6);
    state.view.zoom = zoom;
    state.view.x = rect.width / 2 - ((minX + maxX) / 2) * zoom;
    state.view.y = rect.height / 2 - ((minY + maxY) / 2) * zoom;
    zoomLabel.textContent = Math.round(zoom * 100) + '%';
    renderCanvas();
  }

  let _renderVisNodes = 0;
  let _renderVisLinks = 0;

  function renderCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    drawGrid(rect.width, rect.height);
    if (!state.network) return;

    const invZ = 1 / state.view.zoom;
    const padW = 40 * invZ;
    const visMinX = (0 - state.view.x) * invZ - padW;
    const visMaxX = (rect.width - state.view.x) * invZ + padW;
    const visMinY = (0 - state.view.y) * invZ - padW;
    const visMaxY = (rect.height - state.view.y) * invZ + padW;

    // Frustum culling for 60 FPS even on 16,000+ node city networks!
    const visNodes = [];
    const nodes = state.network.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.x >= visMinX && n.x <= visMaxX && n.y >= visMinY && n.y <= visMaxY) visNodes.push(n);
    }

    const visLinks = [];
    const links = state.network.links;
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const a = getNode(l.from);
      const b = getNode(l.to);
      if (!a || !b) continue;
      if (l.vertices && l.vertices.length > 2) {
        let minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
        let minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
        for (let k = 1; k < l.vertices.length - 1; k++) {
          const v = l.vertices[k];
          if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
          if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
        }
        if (maxX < visMinX || minX > visMaxX || maxY < visMinY || minY > visMaxY) continue;
      } else {
        if (Math.max(a.x, b.x) < visMinX || Math.min(a.x, b.x) > visMaxX || Math.max(a.y, b.y) < visMinY || Math.min(a.y, b.y) > visMaxY) continue;
      }
      visLinks.push(l);
    }

    _renderVisNodes = visNodes.length;
    _renderVisLinks = visLinks.length;

    ctx.save();
    ctx.translate(state.view.x, state.view.y);
    ctx.scale(state.view.zoom, state.view.zoom);

    if (state.pendingLinkFrom) {
      const startNode = getNode(state.pendingLinkFrom);
      if (startNode) {
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([6 * invZ, 5 * invZ]);
        ctx.strokeStyle = state.tool === 'pump' ? '#d97706' : state.tool === 'valve' ? '#7c3aed' : '#0284c7';
        ctx.lineWidth = 2.5 * invZ;
        ctx.moveTo(startNode.x, startNode.y);
        ctx.lineTo(state.mouseWorld.x, state.mouseWorld.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    for (let i = 0; i < visLinks.length; i++) drawLink(visLinks[i]);
    // Skip drawing tiny dots if > 4,500 nodes visible simultaneously (zoomed all the way out on a mega-city)
    if (visNodes.length <= 4500) {
      for (let i = 0; i < visNodes.length; i++) drawNode(visNodes[i]);
    } else {
      // Still draw sources & selected node
      for (let i = 0; i < visNodes.length; i++) {
        const n = visNodes[i];
        if (n.type !== 'junction' || (state.selected && state.selected.id === n.id)) drawNode(n);
      }
    }

    ctx.restore();
  }

  function drawGrid(W, H) {
    const step = GRID_PX * state.view.zoom;
    if (step < 10) return;
    const offsetX = ((state.view.x % step) + step) % step;
    const offsetY = ((state.view.y % step) + step) % step;
    ctx.save();
    ctx.fillStyle = '#cbd5e1';
    for (let x = offsetX; x < W; x += step) {
      for (let y = offsetY; y < H; y += step) {
        ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      }
    }
    ctx.restore();
  }

  function drawLink(link) {
    const a = getNode(link.from);
    const b = getNode(link.to);
    if (!a || !b) return;

    const isSelected = state.selected && state.selected.kind === 'link' && state.selected.id === link.id;
    const isHovered = state.hovered && state.hovered.kind === 'link' && state.hovered.id === link.id;
    const res = state.results && state.results.ok ? state.results.linkResults[link.id] : null;

    let stroke = '#475569';
    if (link.status === 'closed' || (res && res.valveState === 'closed')) {
      stroke = '#94a3b8';
    } else if (link.type === 'pump') {
      stroke = '#d97706';
    } else if (link.type === 'valve') {
      stroke = res && res.valveState === 'active' ? '#7c3aed' : '#0d9488';
    } else if (res && res.active) {
      if (state.display.pipeColor === 'velocity') stroke = getVelocityColor(res.velocity);
      else if (state.display.pipeColor === 'flow') stroke = getFlowColor(Math.abs(res.flowLps));
      else if (state.display.pipeColor === 'headloss') stroke = getHeadlossColor(res.unitHeadloss);
    }

    const pts = getLinkPoints(link, a, b);
    const tracePolyline = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    };

    const invZ = 1 / state.view.zoom;
    const isDense = _renderVisLinks > 250;

    if (isSelected || isHovered) {
      ctx.save();
      tracePolyline();
      ctx.strokeStyle = isSelected ? 'rgba(2, 132, 199, 0.28)' : 'rgba(2, 132, 199, 0.14)';
      ctx.lineWidth = 10 * invZ;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    tracePolyline();
    if (link.status === 'closed' || (res && res.valveState === 'closed')) ctx.setLineDash([7 * invZ, 5 * invZ]);
    ctx.strokeStyle = stroke;
    const rawW = link.type === 'pipe' ? Math.min(Math.max((Number(link.diameter) || 150) / 75, 1.8), 4.2) : 3.0;
    const screenW = isDense ? Math.min(rawW * 0.55, 1.4) : rawW;
    ctx.lineWidth = (isSelected ? screenW + 1.4 : screenW) * invZ;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    const midInfo = getPolylineMidAndAngle(pts);
    const mx = midInfo.x;
    const my = midInfo.y;
    const angle = midInfo.angle;

    if (link.type === 'pump') {
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(invZ, invZ);
      ctx.rotate(angle);
      ctx.fillStyle = link.status === 'closed' ? '#e2e8f0' : '#fef3c7';
      ctx.strokeStyle = link.status === 'closed' ? '#64748b' : '#b45309';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = link.status === 'closed' ? '#64748b' : '#b45309';
      ctx.beginPath();
      ctx.moveTo(-4, -5);
      ctx.lineTo(6, 0);
      ctx.lineTo(-4, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (link.type === 'valve') {
      // Classic Bowtie Valve Symbol
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(invZ, invZ);
      ctx.rotate(angle);
      const isClosed = link.status === 'closed' || (res && res.valveState === 'closed');
      const isActive = res && res.valveState === 'active';
      ctx.fillStyle = isClosed ? '#e2e8f0' : isActive ? '#ede9fe' : '#ccfbf1';
      ctx.strokeStyle = isClosed ? '#64748b' : isActive ? '#7c3aed' : '#0f766e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-11, -7);
      ctx.lineTo(0, 0);
      ctx.lineTo(-11, 7);
      ctx.closePath();
      ctx.moveTo(11, -7);
      ctx.lineTo(0, 0);
      ctx.lineTo(11, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Actuator stem
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -10);
      ctx.moveTo(-5, -10);
      ctx.lineTo(5, -10);
      ctx.stroke();
      ctx.restore();
    } else if (state.display.showArrows && !isDense && res && res.active && Math.abs(res.flowLps) > 0.01) {
      const dirAngle = res.flowLps >= 0 ? angle : angle + Math.PI;
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(invZ, invZ);
      ctx.rotate(dirAngle);
      ctx.fillStyle = stroke;
      ctx.beginPath();
      ctx.moveTo(7, 0);
      ctx.lineTo(-5, -4.5);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-5, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (link.status === 'closed') {
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(invZ, invZ);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-3.5, -3.5);
      ctx.lineTo(3.5, 3.5);
      ctx.moveTo(3.5, -3.5);
      ctx.lineTo(-3.5, 3.5);
      ctx.stroke();
      ctx.restore();
    }

    const showLinkLbl = state.display.showLabels && (_renderVisLinks <= 55 || isSelected || isHovered);
    if (showLinkLbl) {
      const nx = -Math.sin(angle);
      const ny = Math.cos(angle);
      const offset = (link.type === 'pipe' ? 13 : 22) * invZ;
      const lx = mx + nx * offset;
      const ly = my + ny * offset;

      let text = link.label;
      if (res && res.active) {
        if (link.type === 'pump') {
          text = `${link.label} (${fmt(res.flowLps, 1)} L/s, +${fmt(res.pumpHead, 1)}m)`;
        } else if (link.type === 'valve') {
          const st = (res.valveState || 'open').toUpperCase();
          text = `${link.label} [${link.valveType}:${st}] ${fmt(Math.abs(res.flowLps), 1)} L/s`;
        } else {
          text = `${link.label} • ${fmt(Math.abs(res.flowLps), 1)} L/s`;
        }
      } else if (link.type === 'pipe') {
        text = `${link.label} (Ø${link.diameter})`;
      } else if (link.type === 'valve') {
        text = `${link.label} (${link.valveType} ${link.setting}${link.valveType === 'PRV' ? 'm' : 'L/s'})`;
      }

      drawPillLabel(lx, ly, text, '#334155', 'rgba(255,255,255,0.9)');
    }
  }

  function drawNode(node) {
    const isSelected = state.selected && state.selected.kind === 'node' && state.selected.id === node.id;
    const isHovered = state.hovered && state.hovered.kind === 'node' && state.hovered.id === node.id;
    const isPending = state.pendingLinkFrom === node.id;
    const res = state.results && state.results.ok ? state.results.nodeResults[node.id] : null;
    const invZ = 1 / state.view.zoom;

    if (isSelected || isHovered || isPending) {
      ctx.save();
      ctx.translate(node.x, node.y);
      ctx.scale(invZ, invZ);
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fillStyle = isPending
        ? 'rgba(217, 119, 6, 0.25)'
        : isSelected
        ? 'rgba(2, 132, 199, 0.24)'
        : 'rgba(2, 132, 199, 0.12)';
      ctx.fill();
      ctx.restore();
    }

    if (node.type === 'reservoir') {
      ctx.save();
      ctx.translate(node.x, node.y);
      ctx.scale(invZ, invZ);
      ctx.fillStyle = '#bae6fd';
      ctx.strokeStyle = isSelected ? '#0369a1' : '#0284c7';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-14, -9); ctx.lineTo(14, -9); ctx.lineTo(10, 10); ctx.lineTo(-10, 10); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-11, -2); ctx.lineTo(11, -2);
      ctx.strokeStyle = '#0369a1'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
    } else if (node.type === 'tank') {
      ctx.save();
      ctx.translate(node.x, node.y);
      ctx.scale(invZ, invZ);
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = isSelected ? '#0369a1' : '#0284c7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-11, -13, 22, 14, 3);
      ctx.fill();

      const maxL = Math.max(Number(node.maxLevel || 8), 1);
      const curL = res && res.tankLevel !== null ? res.tankLevel : Number(node.initialLevel || 5);
      const fillFrac = Math.max(0.05, Math.min(1, curL / maxL));
      const fillH = 12 * fillFrac;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(-10, 0 - fillH, 20, fillH);

      ctx.beginPath();
      ctx.roundRect(-11, -13, 22, 14, 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-7, 1); ctx.lineTo(-10, 12);
      ctx.moveTo(7, 1); ctx.lineTo(10, 12);
      ctx.moveTo(-8, 7); ctx.lineTo(8, 7);
      ctx.stroke();
      ctx.restore();
    } else {
      let fill = '#ffffff';
      let stroke = '#1e293b';
      if (state.display.nodeColor === 'glSource' && node.glSource) {
        fill = getGlSourceColor(node.glSource);
        stroke = '#0f172a';
      } else if (res && res.connected) {
        if (state.display.nodeColor === 'pressure') { fill = getPressureColor(res.pressure); stroke = '#0f172a'; }
        else if (state.display.nodeColor === 'head') { fill = getHeadColor(res.head); stroke = '#0f172a'; }
      } else if (res && !res.connected) {
        fill = '#e2e8f0'; stroke = '#dc2626';
      }

      // Constant crisp screen-space radius regardless of zoom (no giant blobs when zoomed to 600%!)
      const screenR = _renderVisNodes > 600 ? 2.8 : _renderVisNodes > 120 ? 4.5 : 6.8;
      ctx.save();
      ctx.translate(node.x, node.y);
      ctx.scale(invZ, invZ);
      ctx.beginPath();
      ctx.arc(0, 0, screenR, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : (_renderVisNodes > 600 ? 0.8 : 1.7);
      ctx.strokeStyle = isSelected ? '#0284c7' : stroke;
      ctx.stroke();

      // Highlight missing/estimated GL nodes with a crisp screen-space dashed ring
      if (state.display.highlightEstimatedGl && node.glSource && (_renderVisNodes <= 800 || isSelected)) {
        if (node.glSource === 'default' || node.glSource === 'missing') {
          ctx.beginPath();
          ctx.setLineDash([3.5, 2.5]);
          ctx.arc(0, 0, screenR + 4, 0, Math.PI * 2);
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        } else if (node.glSource === 'pipe-interp' || node.glSource === 'idw') {
          ctx.beginPath();
          ctx.setLineDash([3, 2.5]);
          ctx.arc(0, 0, screenR + 3.5, 0, Math.PI * 2);
          ctx.strokeStyle = node.glSource === 'pipe-interp' ? '#0284c7' : '#d97706';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    const showNodeLbl = state.display.showLabels && (_renderVisNodes <= 65 || isSelected || isHovered || node.type !== 'junction');
    if (showNodeLbl) {
      let label = node.label;
      if (res && res.connected) {
        if (node.type === 'junction') {
          label = state.display.nodeColor === 'head'
            ? `${node.label} (${fmt(res.head, 1)}m)`
            : `${node.label} (${fmt(res.pressure, 1)}m)`;
        } else if (node.type === 'tank') {
          label = `${node.label} (L=${fmt(res.tankLevel, 1)}m)`;
        } else {
          label = `${node.label} (H=${fmt(res.head, 1)}m)`;
        }
      } else if (node.glSource && node.elevation !== undefined) {
        label = `${node.label} (${fmt(node.elevation, 1)})`;
      }
      const yOff = (node.type === 'junction' ? -15 : -22) * invZ;
      drawPillLabel(node.x, node.y + yOff, label, '#0f172a', 'rgba(255,255,255,0.9)', true);
    }
  }

  function drawPillLabel(x, y, text, color, bg, bold = false) {
    const invZ = 1 / state.view.zoom;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(invZ, invZ);
    ctx.font = `${bold ? '600 ' : ''}11px "Segoe UI", "Nirmala UI", sans-serif`;
    const m = ctx.measureText(text);
    const w = m.width + 10;
    const h = 16;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 4);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0.5);
    ctx.restore();
  }

  function getGlSourceColor(src) {
    if (src === 'text' || src === 'attrib' || src === '3d-z') return '#16a34a';
    if (src === 'pipe-interp') return '#0284c7';
    if (src === 'idw' || src === 'il+depth' || src === 'il-only') return '#f59e0b';
    return '#dc2626';
  }

  // --- Legend ---
  function renderLegend() {
    const groups = [];
    const hasRes = state.results && state.results.ok;
    const minP = state.network.settings.minPressure ?? 15;
    const maxV = state.network.settings.maxVelocity ?? 2.5;

    if (state.display.nodeColor === 'glSource') {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legGlSource')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>${t('legGlDirect')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#0284c7"></span>${t('legGlPipe')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>${t('legGlIdw')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>${t('legGlMissing')}</div>
        </div>
      `);
    } else if (hasRes && state.display.nodeColor === 'pressure') {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legNodePress')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>${t('legNeg')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>0 – ${minP} (${t('legLow')})</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>${minP} – 50 (${t('legGood')})</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#0284c7"></span>&gt; 50 (${t('legHigh')})</div>
        </div>
      `);
    } else if (hasRes && state.display.nodeColor === 'head') {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legHgl')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#ef4444"></span>${t('legLow')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>25–50%</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>50–75%</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#0284c7"></span>${t('legHigh')}</div>
        </div>
      `);
    }

    if (hasRes && state.display.pipeColor === 'velocity') {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legPipeVel')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#38bdf8"></span>&lt; 0.30 (${t('legLow')})</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>0.30 – ${fmt(maxV * 0.7, 2)} (${t('legGood')})</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>${fmt(maxV * 0.7, 2)} – ${maxV}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>&gt; ${maxV} (${t('legHigh')})</div>
        </div>
      `);
    } else if (hasRes && state.display.pipeColor === 'flow') {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legPipeFlow')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#38bdf8"></span>&lt; 25%</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>25–60%</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>60–85%</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>&gt; 85%</div>
        </div>
      `);
    } else if (hasRes && state.display.pipeColor === 'headloss') {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legHeadloss')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#38bdf8"></span>&lt; 2</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>2 – 8</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>8 – 15</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>&gt; 15</div>
        </div>
      `);
    }

    legendBox.innerHTML = groups.join('');
  }

  // --- 24h Sparkline SVG Chart for EPS Mode ---
  function buildEpsSparkline(values, unit, color = '#0284c7') {
    if (!values || values.length !== 24 || values.every((v) => v === null)) return '';
    const clean = values.map((v) => (v === null ? 0 : v));
    const minV = Math.min(...clean);
    const maxV = Math.max(...clean);
    const span = Math.max(maxV - minV, 0.1);
    const W = 246;
    const H = 74;
    const padX = 6;
    const padY = 8;

    const pts = clean.map((v, i) => {
      const x = padX + (i / 23) * (W - padX * 2);
      const y = H - padY - ((v - minV) / span) * (H - padY * 2);
      return [x, y];
    });
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const curPt = pts[state.epsHour] || pts[0];

    return `
      <div class="trend-card">
        <div class="trend-caption">
          <span>${t('epsChartTitle24h')} (${unit})</span>
          <span>${fmt(minV, 1)} – ${fmt(maxV, 1)} ${unit}</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">
          <line x1="${curPt[0]}" y1="2" x2="${curPt[0]}" y2="${H - 2}" stroke="#94a3b8" stroke-dasharray="3,2" stroke-width="1"/>
          <path d="${pathD}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="${curPt[0]}" cy="${curPt[1]}" r="3.8" fill="${color}" stroke="#fff" stroke-width="1.5"/>
        </svg>
      </div>
    `;
  }

  // --- Right Property Inspector ---
  function renderInspector() {
    if (!state.network) return;
    if (!state.selected) { renderNetworkInspector(); return; }
    if (state.selected.kind === 'node') {
      const node = getNode(state.selected.id);
      if (!node) { state.selected = null; renderNetworkInspector(); return; }
      renderNodeInspector(node);
    } else {
      const link = getLink(state.selected.id);
      if (!link) { state.selected = null; renderNetworkInspector(); return; }
      renderLinkInspector(link);
    }
  }

  function renderNetworkInspector() {
    const net = state.network;
    const jCount = net.nodes.filter((n) => n.type === 'junction').length;
    const sCount = net.nodes.length - jCount;
    const pCount = net.links.filter((l) => l.type === 'pipe').length;
    const uvCount = net.links.length - pCount;
    const sum = state.results && state.results.ok ? state.results.summary : null;

    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">${t('networkOverview')}</span>
        <span class="insp-type">${net.settings.formula}${state.simMode === 'eps' ? ' • EPS' : ''}</span>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">${t('junctions')}</div><div class="kpi-val">${jCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">${t('sources')}</div><div class="kpi-val">${sCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">${t('pipesCount')}</div><div class="kpi-val">${pCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">${t('pumpsValves')}</div><div class="kpi-val">${uvCount}</div></div>
      </div>

      ${sum ? `
        <div class="insp-section">
          <div class="insp-section-title">${t('hydraulicSummary')} ${state.simMode === 'eps' ? `(${fmtHour(state.epsHour)})` : ''}</div>
          <div class="results-card">
            <div class="res-row"><span>${t('totalDemand')}</span><strong>${fmt(sum.totalDemandLps, 2)} L/s</strong></div>
            <div class="res-row"><span>${t('totalSupply')}</span><strong>${fmt(sum.totalSupplyLps, 2)} L/s</strong></div>
            <div class="res-row"><span>${t('minPressure')}</span><strong>${fmt(sum.minPressure, 2)} m</strong></div>
            <div class="res-row"><span>${t('maxPressure')}</span><strong>${fmt(sum.maxPressure, 2)} m</strong></div>
            <div class="res-row"><span>${t('maxVelocity')}</span><strong>${fmt(sum.maxVelocity, 2)} m/s</strong></div>
            ${sum.totalPumpPowerKw > 0 ? `<div class="res-row"><span>${t('pumpPower')}</span><strong>${fmt(sum.totalPumpPowerKw, 2)} kW</strong></div>` : ''}
          </div>
        </div>
      ` : ''}

      <div class="insp-section">
        <div class="insp-section-title">${t('designSettings')}</div>
        <div class="field-row"><label>${t('minPressLabel')}</label><input type="number" step="1" id="setMinP" value="${net.settings.minPressure ?? 15}" /></div>
        <div class="field-row"><label>${t('maxVelLabel')}</label><input type="number" step="0.1" id="setMaxV" value="${net.settings.maxVelocity ?? 2.5}" /></div>
        <div class="field-row"><label>${t('gridScaleLabel')}</label><input type="number" step="5" min="5" id="setGridM" value="${net.settings.gridMeters ?? 50}" /></div>
      </div>

      <div class="quick-tips">
        <strong>${t('quickGuide')}</strong>
        <ul>
          <li>${t('tip1')}</li>
          <li>${t('tip2')}</li>
          <li>${t('tip3')}</li>
          <li>${t('tip4')}</li>
        </ul>
      </div>
    `;

    inspector.querySelector('#setMinP').addEventListener('change', (e) => {
      net.settings.minPressure = parseFloat(e.target.value) || 15;
      if (state.results) runSimulation(); else renderAll();
    });
    inspector.querySelector('#setMaxV').addEventListener('change', (e) => {
      net.settings.maxVelocity = parseFloat(e.target.value) || 2.5;
      if (state.results) runSimulation(); else renderAll();
    });
    inspector.querySelector('#setGridM').addEventListener('change', (e) => {
      net.settings.gridMeters = Math.max(5, parseFloat(e.target.value) || 50);
    });
  }

  function renderNodeInspector(node) {
    const res = state.results && state.results.ok ? state.results.nodeResults[node.id] : null;
    const typeLabel = node.type === 'reservoir' ? t('typeReservoir') : node.type === 'tank' ? t('typeTank') : t('typeJunction');

    let extraFields = '';
    if (node.type === 'junction') {
      extraFields = `<div class="field-row"><label>${t('baseDemand')}</label><input type="number" step="0.5" data-prop="demand" value="${node.demand ?? 0}" /></div>`;
    } else if (node.type === 'reservoir') {
      extraFields = `<div class="field-row"><label>${t('totalHead')}</label><input type="number" step="0.5" data-prop="head" value="${node.head ?? node.elevation ?? 100}" /></div>`;
    } else if (node.type === 'tank') {
      extraFields = `
        <div class="field-row"><label>${t('initialLevel')}</label><input type="number" step="0.5" min="0" data-prop="initialLevel" value="${node.initialLevel ?? 5}" /></div>
        <div class="field-row"><label>${t('minLevel')}</label><input type="number" step="0.5" min="0" data-prop="minLevel" value="${node.minLevel ?? 1}" /></div>
        <div class="field-row"><label>${t('maxLevel')}</label><input type="number" step="0.5" min="1" data-prop="maxLevel" value="${node.maxLevel ?? 8}" /></div>
        <div class="field-row"><label>${t('diameterM')}</label><input type="number" step="0.5" min="1" data-prop="diameter" value="${node.diameter ?? 12}" /></div>
      `;
    }

    let epsChart = '';
    if (state.simMode === 'eps' && state.epsData && state.epsData.ok) {
      if (node.type === 'tank') {
        const series = state.epsData.steps.map((s) => s.nodeResults[node.id]?.tankLevel ?? null);
        epsChart = buildEpsSparkline(series, 'm', '#0284c7');
      } else if (node.type === 'junction') {
        const series = state.epsData.steps.map((s) => s.nodeResults[node.id]?.pressure ?? null);
        epsChart = buildEpsSparkline(series, 'm', '#16a34a');
      }
    }

    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">${node.label}</span>
        <span class="insp-type">${typeLabel}</span>
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('properties')}</div>
        <div class="field-row"><label>${t('label')}</label><input type="text" data-prop="label" value="${node.label}" /></div>
        <div class="field-row"><label>${t('elevation')}</label><input type="number" step="0.5" data-prop="elevation" value="${node.elevation ?? 0}" /></div>
        ${extraFields}
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('computedResults')} ${state.simMode === 'eps' ? `(${fmtHour(state.epsHour)})` : ''}</div>
        ${res && res.connected ? `
          <div class="results-card">
            <div class="res-row"><span>${t('hgl')}</span><strong>${fmt(res.head, 2)} m</strong></div>
            ${node.type === 'tank'
              ? `<div class="res-row"><span>${t('tankLevel')}</span><strong>${fmt(res.tankLevel, 2)} m</strong></div>`
              : `<div class="res-row"><span>${t('pressureHead')}</span><strong>${fmt(res.pressure, 2)} m</strong></div>`
            }
            <div class="res-row"><span>${t('pressureKpa')}</span><strong>${fmt(res.pressureKpa, 1)} kPa</strong></div>
            <div class="res-row">
              <span>${node.type === 'junction' ? t('demand') : t('netOutflow')}</span>
              <strong>${fmt(node.type === 'junction' ? res.demand : -res.demand, 2)} L/s</strong>
            </div>
            <div class="res-row"><span>${t('status')}</span><span class="tag ${res.status}">${res.status.toUpperCase()}</span></div>
          </div>
        ` : `<div class="results-card"><div class="res-row"><span>${t('status')}</span><strong>${res ? t('disconnected') : t('runToSee')}</strong></div></div>`}
        ${(node.il !== null && node.il !== undefined) || node.glSource ? `
          <div class="results-card">
            ${node.il !== null && node.il !== undefined ? `<div class="res-row"><span>${t('dxfInvertLevel')}</span><strong>${fmt(node.il, 2)} m</strong></div>` : ''}
            ${node.depth !== null && node.depth !== undefined ? `<div class="res-row"><span>${t('dxfDepth')}</span><strong>${fmt(node.depth, 2)} m</strong></div>` : ''}
            ${node.glSource ? `<div class="res-row"><span>${t('dxfGlSource')}</span><strong>${node.glSource}</strong></div>` : ''}
          </div>
        ` : ''}
        ${epsChart}
      </div>

      <button class="btn-danger-outline" id="deleteSelBtn">${t('deleteBtn')} (${typeLabel})</button>
    `;

    bindInspectorInputs(node);
    inspector.querySelector('#deleteSelBtn').addEventListener('click', () => deleteElement({ kind: 'node', id: node.id }));
  }

  function renderLinkInspector(link) {
    const res = state.results && state.results.ok ? state.results.linkResults[link.id] : null;
    const nFrom = getNode(link.from);
    const nTo = getNode(link.to);
    const formula = state.network.settings.formula || 'HW';
    const typeLabel = link.type === 'pump' ? t('typePump') : link.type === 'valve' ? t('typeValve') : t('typePipe');

    let propFields = '';
    if (link.type === 'pipe') {
      propFields = `
        <div class="field-row"><label>${t('lengthM')}</label><input type="number" step="10" min="1" data-prop="length" value="${link.length}" /></div>
        <div class="field-row"><label>${t('diameterMm')}</label><input type="number" step="10" min="10" data-prop="diameter" value="${link.diameter}" /></div>
        ${formula === 'HW'
          ? `<div class="field-row"><label>${t('roughnessC')}</label><input type="number" step="5" min="20" max="160" data-prop="roughness" value="${link.roughness ?? 130}" /></div>`
          : `<div class="field-row"><label>${t('roughnessDw')}</label><input type="number" step="0.02" min="0.001" data-prop="roughnessDW" value="${link.roughnessDW ?? 0.1}" /></div>`
        }
        <div class="field-row">
          <label>${t('status')}</label>
          <select data-prop="status">
            <option value="open" ${link.status !== 'closed' ? 'selected' : ''}>${t('statusOpen')}</option>
            <option value="closed" ${link.status === 'closed' ? 'selected' : ''}>${t('statusClosed')}</option>
          </select>
        </div>
      `;
    } else if (link.type === 'valve') {
      const isPrv = link.valveType !== 'FCV';
      propFields = `
        <div class="field-row">
          <label>${t('valveType')}</label>
          <select data-prop="valveType">
            <option value="PRV" ${isPrv ? 'selected' : ''}>${t('prvLabel')}</option>
            <option value="FCV" ${!isPrv ? 'selected' : ''}>${t('fcvLabel')}</option>
          </select>
        </div>
        <div class="field-row">
          <label>${isPrv ? t('prvSetting') : t('fcvSetting')}</label>
          <input type="number" step="1" min="0.5" data-prop="setting" value="${link.setting ?? 25}" />
        </div>
        <div class="field-row"><label>${t('diameterMm')}</label><input type="number" step="10" min="25" data-prop="diameter" value="${link.diameter ?? 150}" /></div>
        <div class="field-row">
          <label>${t('status')}</label>
          <select data-prop="status">
            <option value="open" ${link.status !== 'closed' ? 'selected' : ''}>${t('statusOpen')}</option>
            <option value="closed" ${link.status === 'closed' ? 'selected' : ''}>${t('statusClosed')}</option>
          </select>
        </div>
      `;
    } else {
      propFields = `
        <div class="field-row"><label>${t('designHead')}</label><input type="number" step="1" min="1" data-prop="designHead" value="${link.designHead}" /></div>
        <div class="field-row"><label>${t('designFlow')}</label><input type="number" step="1" min="1" data-prop="designFlow" value="${link.designFlow}" /></div>
        <div class="field-row"><label>${t('shutoffHead')}</label><input type="number" step="1" min="1" data-prop="shutoffHead" value="${link.shutoffHead || Math.round(link.designHead * 1.33)}" /></div>
        <div class="field-row"><label>${t('efficiency')}</label><input type="number" step="0.05" min="0.1" max="1" data-prop="efficiency" value="${link.efficiency ?? 0.75}" /></div>
        <div class="field-row">
          <label>${t('status')}</label>
          <select data-prop="status">
            <option value="open" ${link.status !== 'closed' ? 'selected' : ''}>${t('statusOn')}</option>
            <option value="closed" ${link.status === 'closed' ? 'selected' : ''}>${t('statusOff')}</option>
          </select>
        </div>
      `;
    }

    let epsChart = '';
    if (state.simMode === 'eps' && state.epsData && state.epsData.ok) {
      const series = state.epsData.steps.map((s) => {
        const lr = s.linkResults[link.id];
        return lr ? Math.abs(lr.flowLps) : 0;
      });
      epsChart = buildEpsSparkline(series, 'L/s', link.type === 'valve' ? '#7c3aed' : '#d97706');
    }

    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">${link.label}</span>
        <span class="insp-type ${link.type === 'valve' ? 'valve' : ''}">${typeLabel}</span>
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('properties')} (${nFrom ? nFrom.label : '?'} → ${nTo ? nTo.label : '?'})</div>
        <div class="field-row"><label>${t('label')}</label><input type="text" data-prop="label" value="${link.label}" /></div>
        ${propFields}
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('computedResults')} ${state.simMode === 'eps' ? `(${fmtHour(state.epsHour)})` : ''}</div>
        ${res && res.active ? `
          <div class="results-card">
            <div class="res-row"><span>${t('flow')}</span><strong>${fmt(Math.abs(res.flowLps), 2)} L/s</strong></div>
            <div class="res-row">
              <span>${t('direction')}</span>
              <strong>${res.flowLps >= 0 ? `${nFrom.label} → ${nTo.label}` : `${nTo.label} → ${nFrom.label}`}</strong>
            </div>
            ${link.type === 'pipe' ? `
              <div class="res-row"><span>${t('velocity')}</span><strong>${fmt(res.velocity, 2)} m/s</strong></div>
              <div class="res-row"><span>${t('headloss')}</span><strong>${fmt(res.headloss, 2)} m</strong></div>
              <div class="res-row"><span>${t('gradient')}</span><strong>${fmt(res.unitHeadloss, 2)} m/km</strong></div>
            ` : link.type === 'valve' ? `
              <div class="res-row"><span>${t('valveState')}</span><span class="tag ${res.status}">${(res.valveState || 'open').toUpperCase()}</span></div>
              <div class="res-row"><span>${t('headloss')}</span><strong>${fmt(res.headloss, 2)} m</strong></div>
              <div class="res-row"><span>${t('velocity')}</span><strong>${fmt(res.velocity, 2)} m/s</strong></div>
            ` : `
              <div class="res-row"><span>${t('pumpHeadGain')}</span><strong>+${fmt(res.pumpHead, 2)} m</strong></div>
              <div class="res-row"><span>${t('shaftPower')}</span><strong>${fmt(res.powerKw, 2)} kW</strong></div>
            `}
            ${link.type !== 'valve' ? `<div class="res-row"><span>${t('status')}</span><span class="tag ${res.status}">${res.status.toUpperCase()}</span></div>` : ''}
          </div>
        ` : `<div class="results-card"><div class="res-row"><span>${t('status')}</span><strong>${link.status === 'closed' || (res && res.valveState === 'closed') ? t('closedOff') : t('runToSee')}</strong></div></div>`}
        ${link.material || link.slope ? `
          <div class="results-card">
            ${link.material ? `<div class="res-row"><span>${t('dxfMaterial')}</span><strong>${link.material}</strong></div>` : ''}
            ${link.slope ? `<div class="res-row"><span>${t('dxfSlope')}</span><strong>${link.slope}</strong></div>` : ''}
          </div>
        ` : ''}
        ${epsChart}
      </div>

      <button class="btn-danger-outline" id="deleteSelBtn">${t('deleteBtn')} (${typeLabel})</button>
    `;

    bindInspectorInputs(link);
    inspector.querySelector('#deleteSelBtn').addEventListener('click', () => deleteElement({ kind: 'link', id: link.id }));
  }

  function bindInspectorInputs(item) {
    inspector.querySelectorAll('[data-prop]').forEach((el) => {
      el.addEventListener('change', (e) => {
        pushHistory();
        const prop = el.dataset.prop;
        if (el.type === 'number') {
          const val = parseFloat(e.target.value);
          if (!Number.isNaN(val)) item[prop] = val;
        } else {
          item[prop] = e.target.value;
        }
        if (state.results) runSimulation();
        else renderAll();
      });
    });
  }

  // --- Bottom FlexTable Drawer ---
  function openDrawer(tab) {
    if (tab) state.drawerTab = tab;
    resultsDrawer.classList.remove('collapsed');
    toggleDrawerBtn.textContent = '▼';
    document.querySelectorAll('.drawer-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.drawerTab);
    });
    renderDrawer();
    setTimeout(resizeCanvas, 170);
  }

  function toggleDrawer() {
    const collapsed = resultsDrawer.classList.toggle('collapsed');
    toggleDrawerBtn.textContent = collapsed ? '▲' : '▼';
    if (!collapsed) renderDrawer();
    setTimeout(resizeCanvas, 170);
  }

  function renderDrawer() {
    if (state.drawerTab === 'nodes') {
      const hasGlSrc = state.network.nodes.some((n) => n.glSource);
      const totalN = state.network.nodes.length;
      const sliceN = state.network.nodes.slice(0, 300);
      const rows = sliceN.map((n) => {
        const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
        const sel = state.selected && state.selected.kind === 'node' && state.selected.id === n.id;
        const glTagCls = (n.glSource === 'default' || n.glSource === 'missing') ? 'negative'
          : (n.glSource === 'pipe-interp' || n.glSource === 'idw') ? 'active' : 'ok';
        return `
          <tr data-kind="node" data-id="${n.id}" class="${sel ? 'selected-row' : ''}">
            <td class="text-col">${n.label}</td>
            <td class="text-col">${n.type}</td>
            <td>${fmt(n.elevation, 1)}</td>
            ${hasGlSrc ? `<td>${n.glSource ? `<span class="tag ${glTagCls}">${n.glSource}</span>` : '—'}</td>` : ''}
            <td>${r && r.connected ? (n.type === 'junction' ? fmt(r.demand, 1) : fmt(-r.demand, 1) + ' (sup)') : fmt(n.demand, 1)}</td>
            <td>${r && r.connected ? fmt(r.head, 2) : '—'}</td>
            <td>${r && r.connected ? fmt(r.pressure, 2) : '—'}</td>
            <td>${r ? `<span class="tag ${r.status}">${r.status}</span>` : '—'}</td>
          </tr>
        `;
      }).join('');

      drawerBody.innerHTML = `
        <table class="flex-table">
          <thead>
            <tr>
              <th>${t('colLabel')}</th><th>${t('colType')}</th><th>${t('colElev')}</th>${hasGlSrc ? `<th>${t('dxfGlSource')}</th>` : ''}<th>${t('colDemand')}</th>
              <th>${t('colHgl')}</th><th>${t('colPress')}</th><th>${t('colStatus')}</th>
            </tr>
          </thead>
          <tbody>${rows || `<tr><td colspan="${hasGlSrc ? 8 : 7}" class="text-col">${t('noNodes')}</td></tr>`}</tbody>
        </table>
      `;
    } else if (state.drawerTab === 'links') {
      const sliceL = state.network.links.slice(0, 300);
      const rows = sliceL.map((l) => {
        const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
        const n1 = getNode(l.from);
        const n2 = getNode(l.to);
        const sel = state.selected && state.selected.kind === 'link' && state.selected.id === l.id;
        const spec = l.type === 'pipe'
          ? `${l.length} m / Ø${l.diameter}`
          : l.type === 'valve'
          ? `${l.valveType} = ${l.setting}${l.valveType === 'PRV' ? 'm' : 'L/s'}`
          : `H=${l.designHead}m Q=${l.designFlow}`;
        return `
          <tr data-kind="link" data-id="${l.id}" class="${sel ? 'selected-row' : ''}">
            <td class="text-col">${l.label}</td>
            <td class="text-col">${l.type === 'valve' ? l.valveType : l.type}</td>
            <td class="text-col">${n1 ? n1.label : '?'} → ${n2 ? n2.label : '?'}</td>
            <td>${spec}</td>
            <td>${r && r.active ? fmt(Math.abs(r.flowLps), 2) : '0.00'}</td>
            <td>${r && r.active && l.type !== 'pump' ? fmt(r.velocity, 2) : '—'}</td>
            <td>${r && r.active ? (l.type === 'pump' ? `+${fmt(r.pumpHead, 2)}` : fmt(r.headloss, 2)) : '—'}</td>
            <td>${r ? `<span class="tag ${r.status}">${r.valveState || r.status}</span>` : l.status}</td>
          </tr>
        `;
      }).join('');

      drawerBody.innerHTML = `
        <table class="flex-table">
          <thead>
            <tr>
              <th>${t('colLabel')}</th><th>${t('colType')}</th><th>${t('colNodes')}</th><th>${t('colSpecs')}</th>
              <th>${t('colFlow')}</th><th>${t('colVel')}</th><th>${t('colHeadDelta')}</th><th>${t('colStatus')}</th>
            </tr>
          </thead>
          <tbody>${rows || `<tr><td colspan="8" class="text-col">${t('noLinks')}</td></tr>`}</tbody>
        </table>
      `;
    } else {
      const items = [];
      if (!state.results) {
        items.push(`<div class="alert-item ok">${t('clickComputeMsg')}</div>`);
      } else {
        (state.results.errors || []).forEach((err) => items.push(`<div class="alert-item error">✖ ${err}</div>`));
        (state.results.warnings || []).forEach((w) => items.push(`<div class="alert-item warn">⚠ ${w}</div>`));
        if (state.simMode === 'eps' && state.epsData && state.epsData.globalWarnings) {
          state.epsData.globalWarnings.forEach((w) => items.push(`<div class="alert-item warn">⏱ ${w}</div>`));
        }
        if (items.length === 0) {
          items.push(`<div class="alert-item ok">✓ ${t('allGoodMsg')} (${state.results.iterations} ${t('iters')})</div>`);
        }
      }
      drawerBody.innerHTML = `<div class="alerts-list">${items.join('')}</div>`;
    }

    drawerBody.querySelectorAll('tr[data-id]').forEach((row) => {
      row.addEventListener('click', () => {
        state.selected = { kind: row.dataset.kind, id: row.dataset.id };
        renderAll();
      });
    });
  }

  function renderAll() {
    renderCanvas();
    renderLegend();
    renderInspector();
    if (!resultsDrawer.classList.contains('collapsed')) renderDrawer();
  }

  // --- 24-Hour Pattern Editor Modal ---
  function openPatternModal() {
    state.draftPattern = ensurePattern().slice();
    renderPatternModalBody();
    patternModal.classList.remove('hidden');
  }

  function closePatternModal() {
    patternModal.classList.add('hidden');
  }

  function renderPatternPreview() {
    const pat = state.draftPattern;
    const maxV = Math.max(...pat, 1.5);
    const W = 490;
    const H = 88;
    const barW = (W - 24) / 24;
    const bars = pat.map((v, i) => {
      const h = Math.max(2, (v / maxV) * (H - 22));
      const x = 12 + i * barW;
      const y = H - 16 - h;
      return `
        <rect x="${(x + 1.5).toFixed(1)}" y="${y.toFixed(1)}" width="${(barW - 3).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="#0284c7" opacity="0.85"/>
        ${i % 3 === 0 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle" font-size="9" fill="#64748b">${i}h</text>` : ''}
      `;
    }).join('');
    patternPreviewSvg.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">${bars}</svg>`;
  }

  function renderPatternModalBody() {
    renderPatternPreview();
    patternGrid.innerHTML = state.draftPattern.map((v, i) => `
      <div class="pat-cell">
        <label>${fmtHour(i)}</label>
        <input type="number" step="0.05" min="0" max="5" data-hr="${i}" value="${v}" />
      </div>
    `).join('');

    patternGrid.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const hr = parseInt(inp.dataset.hr, 10);
        const val = Math.max(0, parseFloat(e.target.value) || 0);
        state.draftPattern[hr] = val;
        renderPatternPreview();
      });
    });
  }

  // --- Tool Selection & Hints ---
  let hintTimer = null;
  function showHint(msg, persistent = false) {
    clearTimeout(hintTimer);
    if (!msg) { canvasHint.classList.add('hidden'); return; }
    canvasHint.textContent = msg;
    canvasHint.classList.remove('hidden');
    if (!persistent) hintTimer = setTimeout(() => canvasHint.classList.add('hidden'), 2600);
  }

  function setTool(tool) {
    state.tool = tool;
    state.pendingLinkFrom = null;
    document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    canvas.style.cursor = tool === 'select' ? 'default' : tool === 'delete' ? 'not-allowed' : 'crosshair';

    if (tool === 'pipe') showHint(t('hintPipe'), true);
    else if (tool === 'pump') showHint(t('hintPump'), true);
    else if (tool === 'valve') showHint(t('hintValve'), true);
    else if (tool === 'junction' || tool === 'reservoir' || tool === 'tank') showHint(t('hintPlaceNode'), true);
    else if (tool === 'delete') showHint(t('hintDelete'), true);
    else showHint('');
    renderCanvas();
  }

  // --- Canvas Mouse Events ---
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('mousedown', (e) => {
    if (!state.network) return;
    const rect = canvas.getBoundingClientRect();
    const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    state.mouseWorld = w;

    // Right-click cancels active pipe/pump/valve chain cleanly (WaterGEMS style)
    if (e.button === 2 && state.pendingLinkFrom) {
      state.pendingLinkFrom = null;
      setTool(state.tool);
      return;
    }

    if (e.button === 1 || e.button === 2) {
      state.isPanning = true;
      state.panStart = { x: e.clientX - state.view.x, y: e.clientY - state.view.y };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;

    const hit = hitTest(w.x, w.y);

    if (state.tool === 'select') {
      if (hit) {
        state.selected = hit;
        if (hit.kind === 'node') { state.draggingNode = getNode(hit.id); state.dragMoved = false; }
        renderAll();
      } else {
        state.selected = null;
        state.isPanning = true;
        state.panStart = { x: e.clientX - state.view.x, y: e.clientY - state.view.y };
        canvas.style.cursor = 'grabbing';
        renderAll();
      }
      return;
    }

    if (state.tool === 'junction' || state.tool === 'reservoir' || state.tool === 'tank') {
      addNode(state.tool, w.x, w.y);
      return;
    }

    if (state.tool === 'pipe' || state.tool === 'pump' || state.tool === 'valve') {
      if (!state.pendingLinkFrom) {
        let startNode;
        if (hit && hit.kind === 'node') {
          startNode = getNode(hit.id);
        } else {
          // WaterGEMS style: clicking empty canvas auto-places a Junction to start drawing!
          startNode = addNode('junction', w.x, w.y);
        }
        state.pendingLinkFrom = startNode.id;
        showHint(t('hintNextNode') + startNode.label + ' → ...', true);
        renderCanvas();
      } else {
        const clickedExisting = hit && hit.kind === 'node';
        let endNode;
        if (clickedExisting) {
          endNode = getNode(hit.id);
          if (endNode.id === state.pendingLinkFrom) {
            state.pendingLinkFrom = null;
            setTool(state.tool);
            return;
          }
          addLink(state.tool, state.pendingLinkFrom, endNode.id);
          // Connecting to an existing node finishes the chain cleanly
          state.pendingLinkFrom = null;
          setTool(state.tool);
        } else {
          // Clicking empty canvas auto-places a Junction and connects the link!
          pushHistory();
          endNode = addNode('junction', w.x, w.y, false);
          addLink(state.tool, state.pendingLinkFrom, endNode.id, false);
          if (state.tool === 'pipe') {
            // Continue chaining pipes seamlessly like WaterGEMS!
            state.pendingLinkFrom = endNode.id;
            showHint(t('hintNextNode') + endNode.label + ' → ...', true);
            renderCanvas();
          } else {
            state.pendingLinkFrom = null;
            setTool(state.tool);
          }
        }
      }
      return;
    }

    if (state.tool === 'delete' && hit) deleteElement(hit);
  });

  window.addEventListener('mousemove', (e) => {
    const rect = canvasWrap.getBoundingClientRect();
    const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    state.mouseWorld = w;

    if (state.isPanning) {
      state.view.x = e.clientX - state.panStart.x;
      state.view.y = e.clientY - state.panStart.y;
      renderCanvas();
      return;
    }

    if (state.draggingNode) {
      if (!state.dragMoved) { pushHistory(); state.dragMoved = true; }
      state.draggingNode.x = snap(w.x);
      state.draggingNode.y = snap(w.y);
      renderCanvas();
      return;
    }

    if (e.target === canvas) {
      const hit = hitTest(w.x, w.y);
      const changed = (!hit && state.hovered) || (hit && !state.hovered) || (hit && state.hovered && (hit.id !== state.hovered.id || hit.kind !== state.hovered.kind));
      if (changed || state.pendingLinkFrom) { state.hovered = hit; renderCanvas(); }
    }
  });

  window.addEventListener('mouseup', () => {
    if (state.isPanning) {
      state.isPanning = false;
      canvas.style.cursor = state.tool === 'select' ? 'default' : 'crosshair';
    }
    if (state.draggingNode) { state.draggingNode = null; state.dragMoved = false; }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvasWrap.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }, { passive: false });

  function zoomAt(sx, sy, factor) {
    const nextZoom = Math.min(Math.max(state.view.zoom * factor, 0.05), 60.0);
    const ratio = nextZoom / state.view.zoom;
    state.view.x = sx - (sx - state.view.x) * ratio;
    state.view.y = sy - (sy - state.view.y) * ratio;
    state.view.zoom = nextZoom;
    zoomLabel.textContent = Math.round(nextZoom * 100) + '%';
    renderCanvas();
  }

  // --- Save / Open / Export CSV ---
  function saveJson() {
    const blob = new Blob([JSON.stringify(state.network, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.network.name || 'waterlite-network').toLowerCase().replace(/\s+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    if (!state.results || !state.results.ok) {
      runSimulation();
      if (!state.results || !state.results.ok) return;
    }

    const lines = [];
    if (state.simMode === 'eps') lines.push(`EPS_HOUR,${fmtHour(state.epsHour)},DEMAND_MULT,${fmt(state.results.demandMultiplier, 2)}`);
    lines.push('NODES');
    lines.push('Label,Type,Elevation(m),Demand_or_Supply(L/s),HGL(m),Pressure(m),Pressure(kPa),TankLevel(m),Status');
    state.network.nodes.forEach((n) => {
      const r = state.results.nodeResults[n.id];
      lines.push([
        n.label, n.type, fmt(n.elevation, 2),
        r && r.connected ? fmt(n.type === 'junction' ? r.demand : -r.demand, 2) : '',
        r && r.connected ? fmt(r.head, 2) : '',
        r && r.connected ? fmt(r.pressure, 2) : '',
        r && r.connected ? fmt(r.pressureKpa, 1) : '',
        r && r.tankLevel !== null ? fmt(r.tankLevel, 2) : '',
        r ? r.status : ''
      ].join(','));
    });

    lines.push('');
    lines.push('LINKS');
    lines.push('Label,Type,From,To,Specs,Flow(L/s),Velocity(m/s),Headloss_or_Gain(m),Power(kW),State');
    state.network.links.forEach((l) => {
      const r = state.results.linkResults[l.id];
      const n1 = getNode(l.from);
      const n2 = getNode(l.to);
      const spec = l.type === 'pipe' ? `L=${l.length} D=${l.diameter}` : l.type === 'valve' ? `${l.valveType}=${l.setting}` : `H=${l.designHead} Q=${l.designFlow}`;
      lines.push([
        l.label, l.type === 'valve' ? l.valveType : l.type, n1 ? n1.label : '', n2 ? n2.label : '', spec,
        r ? fmt(r.flowLps, 2) : '0',
        r && l.type !== 'pump' ? fmt(r.velocity, 2) : '',
        r ? fmt(l.type === 'pump' ? r.pumpHead : r.headloss, 2) : '',
        r && l.type === 'pump' ? fmt(r.powerKw, 2) : '',
        r ? (r.valveState || r.status) : l.status
      ].join(','));
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = state.simMode === 'eps' ? `waterlite-eps-${state.epsHour}h.csv` : 'waterlite-results.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // --- Wire Events ---
  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  runBtn.addEventListener('click', runSimulation);
  statusPill.addEventListener('click', () => openDrawer('alerts'));
  langToggleBtn.addEventListener('click', toggleLanguage);

  sampleSelect.addEventListener('change', () => loadSample(sampleSelect.value));
  formulaSelect.addEventListener('change', () => {
    state.network.settings.formula = formulaSelect.value;
    if (state.results) runSimulation(); else renderInspector();
  });
  simModeSelect.addEventListener('change', () => setSimMode(simModeSelect.value));

  document.getElementById('epsEditPatBtn').addEventListener('click', openPatternModal);
  document.getElementById('closePatternBtn').addEventListener('click', closePatternModal);
  document.getElementById('cancelPatternBtn').addEventListener('click', closePatternModal);
  patternPresetSelect.addEventListener('change', () => {
    state.draftPattern = window.WaterLitePatterns[patternPresetSelect.value].slice();
    renderPatternModalBody();
  });
  document.getElementById('applyPatternBtn').addEventListener('click', () => {
    pushHistory();
    state.network.settings.pattern = state.draftPattern.slice();
    closePatternModal();
    runSimulation();
  });

  epsPlayBtn.addEventListener('click', toggleEpsPlayback);
  epsSlider.addEventListener('input', () => {
    stopEpsPlayback();
    setEpsHour(epsSlider.value);
  });

  nodeColorMode.addEventListener('change', () => { state.display.nodeColor = nodeColorMode.value; renderAll(); });
  pipeColorMode.addEventListener('change', () => { state.display.pipeColor = pipeColorMode.value; renderAll(); });
  showArrowsChk.addEventListener('change', () => { state.display.showArrows = showArrowsChk.checked; renderCanvas(); });
  showLabelsChk.addEventListener('change', () => { state.display.showLabels = showLabelsChk.checked; renderCanvas(); });

  document.getElementById('zoomInBtn').addEventListener('click', () => {
    const r = canvasWrap.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.2);
  });
  document.getElementById('zoomOutBtn').addEventListener('click', () => {
    const r = canvasWrap.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.2);
  });
  document.getElementById('fitBtn').addEventListener('click', fitToView);

  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);

  toggleDrawerBtn.addEventListener('click', toggleDrawer);
  document.querySelectorAll('.drawer-tab').forEach((btn) => {
    btn.addEventListener('click', () => openDrawer(btn.dataset.tab));
  });

  document.getElementById('saveBtn').addEventListener('click', saveJson);
  document.getElementById('exportCsvBtn').addEventListener('click', exportCsv);
  document.getElementById('openBtn').addEventListener('click', () => document.getElementById('openFileInput').click());
  document.getElementById('openFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.links)) throw new Error('Invalid JSON');
        state.network = parsed;
        state.network.settings = state.network.settings || { formula: 'HW', gridMeters: 50, minPressure: 15, maxVelocity: 2.5 };
        ensurePattern();
        formulaSelect.value = state.network.settings.formula || 'HW';
        state.selected = null;
        state.history = [];
        state.future = [];
        updateHistoryButtons();
        fitToView();
        runSimulation();
      } catch (err) {
        alert('Could not open file: ' + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); runSimulation(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'F5' || (e.ctrlKey && e.key === 'Enter')) { e.preventDefault(); runSimulation(); return; }
    if (e.key === 'Escape') {
      if (!patternModal.classList.contains('hidden')) { closePatternModal(); return; }
      state.pendingLinkFrom = null;
      setTool('select');
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selected) { e.preventDefault(); deleteElement(state.selected); }
      return;
    }
    const keyMap = { v: 'select', j: 'junction', r: 'reservoir', t: 'tank', p: 'pipe', u: 'pump', l: 'valve', x: 'delete' };
    if (keyMap[e.key.toLowerCase()]) setTool(keyMap[e.key.toLowerCase()]);
  });

  window.addEventListener('resize', resizeCanvas);

  // External API for DXF Importer & extensions
  function loadExternalNetwork(net, opts = {}) {
    stopEpsPlayback();
    state.network = net;
    state.network.settings = state.network.settings || { formula: 'HW', gridMeters: 50, minPressure: 15, maxVelocity: 2.5 };
    ensurePattern();
    formulaSelect.value = state.network.settings.formula || 'HW';
    state.display.highlightEstimatedGl = Boolean(opts.highlightEstimatedGl);
    if (opts.highlightEstimatedGl && net.nodes.some((n) => n.glSource && n.glSource !== 'text' && n.glSource !== '3d-z')) {
      state.display.nodeColor = 'glSource';
      nodeColorMode.value = 'glSource';
    }
    state.selected = null;
    state.pendingLinkFrom = null;
    state.history = [];
    state.future = [];
    updateHistoryButtons();
    fitToView();
    if (state.network.nodes.length > 0) {
      runSimulation();
    } else {
      invalidateResults();
      renderAll();
    }
  }

  window.WaterLiteApp = { t, loadExternalNetwork };

  // --- Boot ---
  loadSample('gravityLoop');
  resizeCanvas();
  fitToView();
  applyStaticTranslations();
})();
