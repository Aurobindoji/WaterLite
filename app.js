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
    tool: 'select', // select | junction | reservoir | tank | pipe | pump | valve | barrier | zonePoly | crossing | delete
    selected: null,
    hovered: null,
    pendingLinkFrom: null,
    pendingBarrierPts: [],
    pendingZonePts: [],
    pendingCrossingStart: null,
    crossingDragging: false,
    lastZoningPlan: null,
    viewMode: 'design', // 'layout' | 'zoning' | 'design'
    autoJoinPreview: null,
    workflow: {
      stage: 'layout',
      done: { layout: false, population: false, zoning: false, design: false, tank: false, dpr: false, export: false },
      finalizedPop: null,
      finalizedMld: null
    },
    popWards: [
      { no: 1, name: 'Ward 1 (Core)', character: 'core', pop: 24500, pctCovered: 100, households: 4900, areaHa: 38 },
      { no: 2, name: 'Ward 2 (High)', character: 'high', pop: 20500, pctCovered: 100, households: 4100, areaHa: 62 },
      { no: 3, name: 'Ward 3 (Medium)', character: 'medium', pop: 17000, pctCovered: 100, households: 3400, areaHa: 85 },
      { no: 4, name: 'Ward 4 (Far-open)', character: 'low', pop: 14000, pctCovered: 100, households: 2800, areaHa: 265 }
    ],
    popCensus: [
      { year: 1981, pop: 28000 },
      { year: 1991, pop: 36500 },
      { year: 2001, pop: 47200 },
      { year: 2011, pop: 60500 },
      { year: 2021, pop: 76000 }
    ],
    draggingNode: null,
    dragMoved: false,
    isPanning: false,
    panStart: { x: 0, y: 0 },
    view: { x: 0, y: 0, zoom: 1 },
    mouseWorld: { x: 0, y: 0 },
    display: {
      nodeColor: 'pressure',
      pipeColor: 'velocity',
      customPipeColor: '#facc15',
      userPickedPipeColor: false,
      pipeWidthMult: 1.0,
      bgMap: 'none',
      mapOpacity: 0.75,
      offlineOnly: false,
      autoCacheTiles: true,
      showArrows: true,
      showLabels: true
    },
    drawerTab: 'nodes',
    tableSearch: '',
    tableSort: { col: null, dir: 1 },
    geoTab: 'utm',
    offlineAbort: null,
    history: [],
    future: [],
    draftPattern: null,
    lastSizingResult: null
  };

  // DOM References
  const canvas = document.getElementById('networkCanvas');
  const ctx = canvas.getContext('2d');
  const canvasWrap = document.getElementById('canvasWrap');
  const inspector = document.getElementById('inspector');
  const sampleSelect = document.getElementById('sampleSelect');
  const formulaSelect = document.getElementById('formulaSelect');
  const simModeSelect = document.getElementById('simModeSelect');
  const autoZoneBtn = document.getElementById('autoZoneBtn');
  const runBtn = document.getElementById('runBtn');
  const statusPill = document.getElementById('statusPill');
  const langToggleBtn = document.getElementById('langToggleBtn');
  const nodeColorMode = document.getElementById('nodeColorMode');
  const pipeColorMode = document.getElementById('pipeColorMode');
  const pipeCustomColor = document.getElementById('pipeCustomColor');
  const pipeWidthBtn = document.getElementById('pipeWidthBtn');
  const bgMapSelect = document.getElementById('bgMapSelect');
  const bgMapOpacity = document.getElementById('bgMapOpacity');
  const georefBtn = document.getElementById('georefBtn');
  const offlineMapBtn = document.getElementById('offlineMapBtn');
  const geoStatusBadge = document.getElementById('geoStatusBadge');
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
  const expandDrawerBtn = document.getElementById('expandDrawerBtn');
  const tableSearchInput = document.getElementById('tableSearchInput');
  const tableExportCsvBtn = document.getElementById('tableExportCsvBtn');
  const autoSizeBtn = document.getElementById('autoSizeBtn');
  const renameBtn = document.getElementById('renameBtn');
  const alertCountBadge = document.getElementById('alertCountBadge');
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  const patternModal = document.getElementById('patternModal');
  const patternPresetSelect = document.getElementById('patternPresetSelect');
  const patternPreviewSvg = document.getElementById('patternPreviewSvg');
  const patternGrid = document.getElementById('patternGrid');
  const geoModal = document.getElementById('geoModal');
  const geoSummaryInfo = document.getElementById('geoSummaryInfo');
  const offlineMapModal = document.getElementById('offlineMapModal');
  const renameModal = document.getElementById('renameModal');
  const autoSizeModal = document.getElementById('autoSizeModal');
  const cpheeoToolsModal = document.getElementById('cpheeoToolsModal');
  const autoJoinBtn = document.getElementById('autoJoinBtn');
  const autoJoinModal = document.getElementById('autoJoinModal');
  const winMenuBar = document.getElementById('winMenuBar');
  const helpModal = document.getElementById('helpModal');
  const viewLayoutBtn = document.getElementById('viewLayoutBtn');
  const viewZoningBtn = document.getElementById('viewZoningBtn');
  const quickZoneCount = document.getElementById('quickZoneCount');
  const viewDesignBtn = document.getElementById('viewDesignBtn');
  const homeSplash = document.getElementById('homeSplash');
  const splashLangTrack = document.getElementById('splashLangTrack');
  const splashLangHi = document.getElementById('splashLangHi');
  const splashLangEn = document.getElementById('splashLangEn');
  const splashWaterBtn = document.getElementById('splashWaterBtn');
  const splashSewerBtn = document.getElementById('splashSewerBtn');
  const homeBrandBtn = document.getElementById('homeBrandBtn');

  // --- Localization ---
  function t(key) {
    const dict = window.WaterLiteI18n[state.lang] || window.WaterLiteI18n.en;
    return dict[key] !== undefined ? dict[key] : (window.WaterLiteI18n.en[key] || key);
  }

  function syncSplashLangButtons() {
    if (splashLangHi) splashLangHi.classList.toggle('active', state.lang === 'hi');
    if (splashLangEn) splashLangEn.classList.toggle('active', state.lang === 'en');
    if (splashLangTrack) splashLangTrack.classList.toggle('lang-en', state.lang === 'en');
  }

  let _langMorphTimer = null;
  let _splashDemoTimers = [];

  function stopSplashLangDemo() {
    _splashDemoTimers.forEach((id) => clearTimeout(id));
    _splashDemoTimers = [];
  }

  function setLanguage(lang, smoothMorph = true) {
    const next = lang === 'en' ? 'en' : 'hi';
    const changed = state.lang !== next;
    state.lang = next;
    localStorage.setItem('waterlite_lang', state.lang);
    syncSplashLangButtons();

    const splashCard = homeSplash && homeSplash.querySelector ? homeSplash.querySelector('.splash-card') : null;
    if (smoothMorph && changed && splashCard && homeSplash && !homeSplash.classList.contains('hidden') && typeof requestAnimationFrame === 'function') {
      clearTimeout(_langMorphTimer);
      splashCard.classList.add('lang-morphing');
      _langMorphTimer = setTimeout(() => {
        applyStaticTranslations();
        splashCard.classList.remove('lang-morphing');
      }, 140);
      return;
    }
    applyStaticTranslations();
  }

  function applyStaticTranslations() {
    document.documentElement.lang = state.lang;
    langToggleBtn.textContent = state.lang === 'hi' ? 'EN' : 'हिं';
    syncSplashLangButtons();
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    updateWorkflowBarUI();
    if (state.network) {
      const pat = ensurePattern();
      epsMultPill.textContent = `${t('epsMult')}: ×${fmt(pat[state.epsHour], 2)}`;
    }
    updateStatusPill();
    renderAll();
    if (cpheeoToolsModal && !cpheeoToolsModal.classList.contains('hidden')) {
      updateCpheeoApplyBtnLabel();
      renderCpheeoTab(activeCpheeoTab);
    }
  }

  function toggleLanguage() {
    setLanguage(state.lang === 'hi' ? 'en' : 'hi', false);
  }

  function runInitialSplashSequence() {
    if (!homeSplash) return;
    stopSplashLangDemo();
    const origLang = state.lang;
    // 0.0s -> 1.15s: centered animated WaterLite logo + water ripple
    // 1.15s -> 2.15s: brand glides up seamlessly revealing language switcher & Water/Sewer cards
    // 1.65s -> 2.55s: silky Hindi <-> English cross-fade preview so the 3s intro melts seamlessly into live Home!
    _splashDemoTimers.push(setTimeout(() => {
      homeSplash.classList.remove('splash-intro');
    }, 1050));

    if (typeof requestAnimationFrame === 'function') {
      const altLang = origLang === 'hi' ? 'en' : 'hi';
      _splashDemoTimers.push(setTimeout(() => {
        if (!homeSplash.classList.contains('hidden')) setLanguage(altLang, true);
      }, 1700));
      _splashDemoTimers.push(setTimeout(() => {
        if (!homeSplash.classList.contains('hidden')) setLanguage(origLang, true);
      }, 2650));
    }
  }

  function openHomeSplash() {
    if (!homeSplash) return;
    stopSplashLangDemo();
    syncSplashLangButtons();
    homeSplash.classList.remove('splash-intro');
    homeSplash.classList.remove('splash-leaving');
    homeSplash.classList.remove('hidden');
  }

  function launchAppMode(appType) {
    stopSplashLangDemo();
    if (appType === 'sewer') {
      sampleSelect.value = 'gravitySewer';
      loadSample('gravitySewer');
    } else {
      sampleSelect.value = 'gravityLoop';
      if (state.simMode === 'sewer') {
        state.simMode = 'steady';
        simModeSelect.value = 'steady';
        epsBar.classList.add('hidden');
      }
      loadSample('gravityLoop');
    }
    if (homeSplash) {
      if (typeof requestAnimationFrame === 'function') {
        homeSplash.classList.add('splash-leaving');
        setTimeout(() => {
          homeSplash.classList.add('hidden');
          homeSplash.classList.remove('splash-leaving');
          resizeCanvas();
          fitToView();
        }, 280);
      } else {
        homeSplash.classList.add('hidden');
        resizeCanvas();
        fitToView();
      }
    }
  }

  // --- Core Helpers, Spatial Index (50k O(1) culling/hit-test) & Auto-Save ---
  const Core = window.WaterLiteCore;
  const escHtml = (v) => (Core ? Core.escHtml(v) : String(v ?? ''));
  const clone = (obj) => (Core ? Core.clone(obj) : JSON.parse(JSON.stringify(obj)));
  const spatialIdx = Core ? new Core.SpatialViewportIndex() : null;
  let _netVersion = 1;
  let _autoSaveTimer = null;

  function markNetworkMutated(saveRecovery = true) {
    _netVersion++;
    if (spatialIdx) spatialIdx.invalidate();
    if (saveRecovery && Core && state.network && state.network.nodes.length > 0) {
      clearTimeout(_autoSaveTimer);
      _autoSaveTimer = setTimeout(() => {
        Core.saveRecoverySnapshot(state.network, { simMode: state.simMode });
      }, 1200);
    }
  }

  function ensureSpatialIndex() {
    if (spatialIdx && state.network) spatialIdx.ensure(state.network, _netVersion);
  }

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

  function getNode(id) {
    if (!state.network) return null;
    if (spatialIdx) {
      ensureSpatialIndex();
      return spatialIdx.getNode(id);
    }
    return state.network.nodes.find((n) => n.id === id) || null;
  }

  function getLink(id) {
    if (!state.network) return null;
    if (spatialIdx) {
      ensureSpatialIndex();
      return spatialIdx.getLink(id);
    }
    return state.network.links.find((l) => l.id === id) || null;
  }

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

  // --- History (Undo/Redo, memory-bounded for 50k networks) ---
  function pushHistory() {
    const maxHist = (state.network && state.network.nodes.length > 5000) ? 8 : 40;
    state.history.push(clone(state.network));
    while (state.history.length > maxHist) state.history.shift();
    state.future = [];
    markNetworkMutated(true);
    updateHistoryButtons();
  }

  function undo() {
    if (state.history.length === 0) return;
    state.future.push(clone(state.network));
    state.network = state.history.pop();
    state.selected = null;
    state.pendingLinkFrom = null;
    markNetworkMutated(true);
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
    markNetworkMutated(true);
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

  function getSewerFillColor(res) {
    if (!res) return '#64748b';
    if (res.adverse) return '#9333ea';
    if (res.surcharged || res.depthRatio > 1.0) return '#dc2626';
    const maxF = (state.network && state.network.settings && state.network.settings.maxFillRatio) || 0.8;
    if (res.depthRatio > maxF) return '#f59e0b';
    if (res.status === 'low') return '#38bdf8';
    return '#16a34a';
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
    if (cpheeoToolsModal && !cpheeoToolsModal.classList.contains('hidden')) {
      updateCpheeoApplyBtnLabel();
      renderCpheeoTab(activeCpheeoTab);
    }
  }

  function syncFormulaDropdown() {
    if (state.simMode === 'sewer') {
      formulaSelect.value = 'MANNING';
    } else {
      const f = (state.network && state.network.settings && state.network.settings.formula) || 'HW';
      formulaSelect.value = f === 'DW' ? 'DW' : 'HW';
    }
  }

  function setSimMode(mode) {
    stopEpsPlayback();
    state.simMode = mode;
    simModeSelect.value = mode;
    syncFormulaDropdown();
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
    if (sample.defaultMode === 'sewer') {
      state.simMode = 'sewer';
      simModeSelect.value = 'sewer';
      epsBar.classList.add('hidden');
    } else if (state.simMode === 'sewer') {
      state.simMode = 'steady';
      simModeSelect.value = 'steady';
      epsBar.classList.add('hidden');
    }
    state.display.highlightEstimatedGl = false;
    if (state.display.nodeColor === 'glSource' || state.display.nodeColor === 'zone' || state.display.nodeColor === 'dma') {
      state.display.nodeColor = 'pressure';
      nodeColorMode.value = 'pressure';
    }
    if (state.display.pipeColor === 'zone' || state.display.pipeColor === 'dma') {
      state.display.pipeColor = 'velocity';
      pipeColorMode.value = 'velocity';
    }
    state.selected = null;
    clearPendingDrawings();
    ensureZoningLayers();
    state.lastZoningPlan = null;
    state.workflow = {
      stage: 'layout',
      done: { layout: false, population: false, zoning: false, design: false, tank: false, dpr: false, export: false },
      finalizedPop: null,
      finalizedMld: null
    };
    updateWorkflowBarUI();
    state.history = [];
    state.future = [];
    markNetworkMutated(false);
    syncFormulaDropdown();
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
    const parts = res.isSewer ? [
      `${t('sewerInflow')}: ${fmt(s.totalDemandLps, 1)} L/s`,
      `Max d/D: ${fmt(s.maxFillRatio ?? s.maxPressure, 2)}`,
      `Max V: ${fmt(s.maxVelocity, 2)} m/s`,
      s.minPressure !== null ? `Min Cover: ${fmt(s.minPressure, 2)} m` : null
    ].filter(Boolean) : [
      `${t('demand')}: ${fmt(s.totalDemandLps, 1)} L/s`,
      s.minPressure !== null ? `P: ${fmt(s.minPressure, 1)}–${fmt(s.maxPressure, 1)} m` : null,
      `Max V: ${fmt(s.maxVelocity, 2)} m/s`,
      s.totalPumpPowerKw > 0 ? `Pump: ${fmt(s.totalPumpPowerKw, 1)} kW` : null
    ].filter(Boolean);
    drawerSummary.textContent = parts.join('  |  ');
  }

  let _solveSeq = 0;

  function applySolveOutput(res, mode) {
    if (mode === 'eps') {
      state.epsData = res;
      if (!res.ok) {
        state.results = res;
        updateStatusPill();
        openDrawer('alerts');
        renderAll();
        return;
      }
      setEpsHour(state.epsHour);
    } else {
      state.epsData = null;
      state.results = res;
      updateStatusPill();
      if (!res.ok) openDrawer('alerts');
      renderAll();
    }
  }

  function ensureZoningLayers() {
    if (!state.network) return;
    if (!Array.isArray(state.network.barriers)) state.network.barriers = [];
    if (!Array.isArray(state.network.zonePolygons)) state.network.zonePolygons = [];
    if (!Array.isArray(state.network.crossings)) state.network.crossings = [];
  }

  function syncViewModeButtons() {
    if (viewLayoutBtn) viewLayoutBtn.classList.toggle('active', state.viewMode === 'layout');
    if (viewZoningBtn) viewZoningBtn.classList.toggle('active', state.viewMode === 'zoning');
    if (viewDesignBtn) viewDesignBtn.classList.toggle('active', state.viewMode === 'design');
    if (quickZoneCount) quickZoneCount.classList.toggle('hidden', state.viewMode !== 'zoning');
  }

  function setViewMode(mode, opts = {}) {
    const next = (mode === 'layout' || mode === 'zoning') ? mode : 'design';
    state.viewMode = next;
    syncViewModeButtons();

    if (next === 'layout') {
      state.display.nodeColor = 'none';
      state.display.pipeColor = 'none';
      if (nodeColorMode) nodeColorMode.value = 'none';
      if (pipeColorMode) pipeColorMode.value = 'none';
      if (!opts.silent) showHint(t('hintViewLayout'), false);
      renderAll();
    } else if (next === 'zoning') {
      runAutoZoning({ switchView: true, silent: Boolean(opts.silent), render: true });
    } else {
      state.display.nodeColor = 'pressure';
      state.display.pipeColor = 'velocity';
      if (nodeColorMode) nodeColorMode.value = 'pressure';
      if (pipeColorMode) pipeColorMode.value = 'velocity';
      if (opts.autoSolve !== false && state.network && state.network.nodes.length > 0 && (!state.results || !state.results.ok)) {
        runSimulation();
      } else {
        if (!opts.silent) showHint(t('hintViewDesign'), false);
        renderAll();
      }
    }
  }

  function clearPendingDrawings() {
    state.pendingLinkFrom = null;
    state.pendingBarrierPts = [];
    state.pendingZonePts = [];
    state.pendingCrossingStart = null;
    state.crossingDragging = false;
  }

  function runAutoZoning(opts = {}) {
    if (!state.network || !window.WaterLiteCpheeo) return null;
    ensureZoningLayers();
    const C = window.WaterLiteCpheeo;
    const syncInfo = C.syncNetworkBarriers(state.network);
    const plan = C.computeZoningPlan({
      method: getElVal('cpZoneMethod', 'elevation'),
      maxElevDiff: Number(getElVal('cpZoneMaxElev', 20)),
      minResidualHead: Number(getElVal('cpZoneMinRes', 17)),
      headlossAllowance: Number(getElVal('cpZoneHf', 5)),
      targetZones: Number(getElVal('cpZoneTargetCount', 0)),
      maxZonePipeKm: Number(getElVal('cpZoneMaxPipeKm', 35))
    }, state.network, state.results);

    const zByIdx = new Map(plan.zones.map((z) => [z.index, z]));
    state.network.nodes.forEach((n) => {
      const z = zByIdx.get(plan.nodeZoneMap.get(n.id) ?? 0);
      if (z) { n.zoneId = z.zoneId; n.zoneColor = z.color; }
    });
    state.network.links.forEach((l) => {
      const z = zByIdx.get(plan.linkZoneMap.get(l.id) ?? 0);
      if (z) { l.zoneId = z.zoneId; l.zoneColor = z.color; }
    });
    state.lastZoningPlan = plan;

    if (opts.switchView !== false) {
      state.viewMode = 'zoning';
      syncViewModeButtons();
      state.display.nodeColor = 'zone';
      state.display.pipeColor = 'zone';
      if (nodeColorMode) nodeColorMode.value = 'zone';
      if (pipeColorMode) pipeColorMode.value = 'zone';
    }

    if (!opts.silent) {
      const msg = state.lang === 'hi'
        ? `🗺️ प्री-सॉल्वर ज़ोनिंग: ${plan.zones.length} ज़ोन | 🚧 ${syncInfo.totalBlocked} ब्लॉक | 🌉 ${syncInfo.totalAllowed} क्रॉसिंग`
        : `🗺️ Pre-Solver Zoning: ${plan.zones.length} Zones | 🚧 ${syncInfo.totalBlocked} Blocked | 🌉 ${syncInfo.totalAllowed} Crossings`;
      showHint(msg, false);
    }

    if (opts.render !== false) renderAll();
    return plan;
  }

  function finishBarrierDrawing() {
    if (!state.network || state.pendingBarrierPts.length < 2) {
      state.pendingBarrierPts = [];
      renderCanvas();
      return null;
    }
    ensureZoningLayers();
    pushHistory();
    const ids = nextId('B', state.network.barriers);
    const barrier = {
      id: ids.id,
      label: ids.label,
      points: state.pendingBarrierPts.map((pt) => ({ x: pt.x, y: pt.y }))
    };
    state.network.barriers.push(barrier);
    state.pendingBarrierPts = [];
    state.selected = { kind: 'barrier', id: barrier.id };
    invalidateResults();
    runAutoZoning({ switchView: true, render: true });
    return barrier;
  }

  function finishZonePolyDrawing() {
    if (!state.network || state.pendingZonePts.length < 3) {
      state.pendingZonePts = [];
      renderCanvas();
      return null;
    }
    ensureZoningLayers();
    pushHistory();
    const ids = nextId('ZM', state.network.zonePolygons);
    const idx = state.network.zonePolygons.length;
    const color = window.WaterLiteCpheeo ? window.WaterLiteCpheeo.getZoneColor(idx) : '#0284c7';
    const poly = {
      id: ids.id,
      label: ids.label,
      name: `Zone ${idx + 1}`,
      color,
      points: state.pendingZonePts.map((pt) => ({ x: pt.x, y: pt.y }))
    };
    state.network.zonePolygons.push(poly);
    state.pendingZonePts = [];
    state.selected = { kind: 'zonePoly', id: poly.id };
    runAutoZoning({ switchView: true, render: true });
    return poly;
  }

  function finishCrossingDrawing(endPt) {
    if (!state.network || !state.pendingCrossingStart || !endPt) {
      state.pendingCrossingStart = null;
      state.crossingDragging = false;
      renderCanvas();
      return null;
    }
    const s = state.pendingCrossingStart;
    if (Math.hypot(endPt.x - s.x, endPt.y - s.y) < 6) {
      state.pendingCrossingStart = null;
      state.crossingDragging = false;
      renderCanvas();
      return null;
    }
    ensureZoningLayers();
    pushHistory();
    const ids = nextId('CR', state.network.crossings);
    const crossing = {
      id: ids.id,
      label: ids.label,
      x1: s.x,
      y1: s.y,
      x2: endPt.x,
      y2: endPt.y,
      width: 28
    };
    state.network.crossings.push(crossing);
    state.pendingCrossingStart = null;
    state.crossingDragging = false;
    state.selected = { kind: 'crossing', id: crossing.id };
    const syncInfo = window.WaterLiteCpheeo ? window.WaterLiteCpheeo.syncNetworkBarriers(state.network) : { totalAllowed: 0 };
    invalidateResults();
    runAutoZoning({ switchView: false, silent: true, render: false });
    const msg = state.lang === 'hi'
      ? `🌉 क्रॉसिंग ${crossing.label} बना — अब पाइप यहाँ से बैरियर पार कर सकता है (${syncInfo.totalAllowed} पाइप खुले)`
      : `🌉 Crossing ${crossing.label} placed — pipes can now pass across barrier here (${syncInfo.totalAllowed} open)`;
    showHint(msg, false);
    renderAll();
    return crossing;
  }

  function runSimulation() {
    if (!state.network) return;
    ensureZoningLayers();
    // Pre-Solver Order: 1) Enforce Barrier Cuts & Crossing Gates, 2) Automatic Zoning FIRST, 3) Design Solver AFTER!
    if (window.WaterLiteCpheeo && (state.network.barriers.length > 0 || state.network.zonePolygons.length > 0 || state.network.crossings.length > 0)) {
      runAutoZoning({ switchView: false, silent: true, render: false });
    }
    if (state.network.nodes.length > 50000) {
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

    const mode = state.simMode;
    // Fast synchronous path for small/medium networks (< 400 nodes solves in < 2ms);
    // offload large city networks (>= 400 nodes) to Background Web Worker so UI never freezes!
    if (state.network.nodes.length >= 400 && window.WaterLiteCompute) {
      const seq = ++_solveSeq;
      statusPill.className = 'status-pill idle';
      statusPill.textContent = t('solvingBg');
      window.WaterLiteCompute.solveNetworkAsync(state.network, mode)
        .then((res) => {
          if (seq !== _solveSeq) return;
          applySolveOutput(res, mode);
        })
        .catch((err) => {
          if (seq !== _solveSeq) return;
          applySolveOutput({ ok: false, errors: [err.message || String(err)], warnings: [] }, mode);
        });
      return;
    }

    const res = mode === 'sewer' && window.WaterLiteSewer
      ? window.WaterLiteSewer.solveSewerNetwork(state.network)
      : mode === 'eps'
      ? window.WaterLiteSolver.solveEPS(state.network)
      : window.WaterLiteSolver.solveNetwork(state.network);
    applySolveOutput(res, mode);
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
    if (fromId === toId) return null;
    const duplicate = state.network.links.find(
      (l) => (l.from === fromId && l.to === toId) || (l.from === toId && l.to === fromId)
    );
    if (duplicate) {
      showHint(t('hintDuplicate'));
      return null;
    }

    ensureZoningLayers();
    const n1 = getNode(fromId);
    const n2 = getNode(toId);
    if (!n1 || !n2) return null;

    // Enforce Barrier Line protection: block new pipe/link unless passing through an approved Crossing Gate!
    let barrierEval = null;
    if (window.WaterLiteCpheeo && state.network.barriers.length > 0) {
      barrierEval = window.WaterLiteCpheeo.evaluateSegmentAgainstBarriers(
        [{ x: n1.x, y: n1.y }, { x: n2.x, y: n2.y }],
        state.network.barriers,
        state.network.crossings,
        24
      );
      if (barrierEval.blocked) {
        showHint(t('hintBarrierBlocked'), false);
        return null;
      }
    }

    if (recordHistory) pushHistory();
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
      link = { id: ids.id, type: 'pipe', label: ids.label, from: fromId, to: toId, length: autoLength, diameter: 150, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' };
    }

    if (barrierEval && barrierEval.crossedViaGate) {
      link.barrierCrossedBy = barrierEval.allowedHits[0].crossingId;
      link.barrierAllowedHits = barrierEval.allowedHits;
      showHint(t('hintBarrierCrossedOk'), false);
    }

    state.network.links.push(link);
    state.selected = { kind: 'link', id: link.id };
    invalidateResults();
    renderAll();
    return link;
  }

  function deleteElement(target) {
    if (!target) return;
    ensureZoningLayers();
    pushHistory();
    let zoningChanged = false;
    if (target.kind === 'node') {
      state.network.nodes = state.network.nodes.filter((n) => n.id !== target.id);
      state.network.links = state.network.links.filter((l) => l.from !== target.id && l.to !== target.id);
    } else if (target.kind === 'link') {
      state.network.links = state.network.links.filter((l) => l.id !== target.id);
    } else if (target.kind === 'barrier') {
      state.network.barriers = state.network.barriers.filter((b) => b.id !== target.id);
      zoningChanged = true;
    } else if (target.kind === 'zonePoly') {
      state.network.zonePolygons = state.network.zonePolygons.filter((z) => z.id !== target.id);
      zoningChanged = true;
    } else if (target.kind === 'crossing') {
      state.network.crossings = state.network.crossings.filter((c) => c.id !== target.id);
      zoningChanged = true;
    }
    if (state.selected && state.selected.id === target.id) state.selected = null;
    invalidateResults();
    if (zoningChanged && window.WaterLiteCpheeo) {
      runAutoZoning({ switchView: false, silent: true, render: false });
    }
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

  function samplePolylinePoints(pts, fractions) {
    let total = 0;
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segs.push({ i, len, angle: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x) });
      total += len;
    }
    if (total < 1e-6) {
      return { total: 0, samples: fractions.map(() => ({ x: pts[0].x, y: pts[0].y, angle: 0 })) };
    }
    const samples = fractions.map((frac) => {
      const target = total * frac;
      let acc = 0;
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k];
        if (acc + s.len >= target && s.len > 1e-6) {
          const f = (target - acc) / s.len;
          const p0 = pts[s.i - 1], p1 = pts[s.i];
          return { x: p0.x + f * (p1.x - p0.x), y: p0.y + f * (p1.y - p0.y), angle: s.angle };
        }
        acc += s.len;
      }
      const last = pts[pts.length - 1];
      return { x: last.x, y: last.y, angle: segs[segs.length - 1].angle };
    });
    return { total, samples };
  }

  function getPolylineMidAndAngle(pts) {
    return samplePolylinePoints(pts, [0.5]).samples[0];
  }

  // --- Hit Testing (O(1) Spatial Grid accelerated for 50,000+ nodes) ---
  function hitTest(wx, wy) {
    if (!state.network) return null;
    ensureSpatialIndex();
    const nodeRadius = 12 / state.view.zoom;
    const candNodes = spatialIdx
      ? spatialIdx.queryNodesInRect(wx - nodeRadius, wy - nodeRadius, wx + nodeRadius, wy + nodeRadius, state.network.nodes)
      : state.network.nodes;
    for (let i = candNodes.length - 1; i >= 0; i--) {
      const n = candNodes[i];
      if (Math.abs(wx - n.x) > nodeRadius || Math.abs(wy - n.y) > nodeRadius) continue;
      if (Math.hypot(wx - n.x, wy - n.y) <= nodeRadius) return { kind: 'node', id: n.id };
    }
    const linkThresh = 8 / state.view.zoom;
    const symbolRadius = 15 / state.view.zoom;
    const candLinks = spatialIdx
      ? spatialIdx.queryLinksInRect(wx - symbolRadius, wy - symbolRadius, wx + symbolRadius, wy + symbolRadius, state.network.links)
      : state.network.links;
    for (let i = candLinks.length - 1; i >= 0; i--) {
      const l = candLinks[i];
      const a = getNode(l.from);
      const b = getNode(l.to);
      if (!a || !b) continue;
      const pts = getLinkPoints(l, a, b);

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

    // Check Pipe Crossing Gates (on top of Barriers)
    const crossings = Array.isArray(state.network.crossings) ? state.network.crossings : [];
    const crossThresh = 12 / state.view.zoom;
    for (let i = crossings.length - 1; i >= 0; i--) {
      const c = crossings[i];
      if (pointToSegDist(wx, wy, c.x1, c.y1, c.x2, c.y2) <= crossThresh) {
        return { kind: 'crossing', id: c.id };
      }
    }

    // Check Barrier Lines
    const barriers = Array.isArray(state.network.barriers) ? state.network.barriers : [];
    const barThresh = 10 / state.view.zoom;
    for (let i = barriers.length - 1; i >= 0; i--) {
      const b = barriers[i];
      const pts = b.points || [];
      for (let s = 1; s < pts.length; s++) {
        if (pointToSegDist(wx, wy, pts[s - 1].x, pts[s - 1].y, pts[s].x, pts[s].y) <= barThresh) {
          return { kind: 'barrier', id: b.id };
        }
      }
    }

    // Check Manual Zone Polygons (border hit first, then interior hit for select/delete)
    const zonePolys = Array.isArray(state.network.zonePolygons) ? state.network.zonePolygons : [];
    const polyBorderThresh = 10 / state.view.zoom;
    for (let i = zonePolys.length - 1; i >= 0; i--) {
      const zp = zonePolys[i];
      const pts = zp.points || [];
      if (pts.length < 3) continue;
      for (let s = 0; s < pts.length; s++) {
        const p0 = pts[s];
        const p1 = pts[(s + 1) % pts.length];
        if (pointToSegDist(wx, wy, p0.x, p0.y, p1.x, p1.y) <= polyBorderThresh) {
          return { kind: 'zonePoly', id: zp.id };
        }
      }
      if ((state.tool === 'select' || state.tool === 'delete') && window.WaterLiteCpheeo && window.WaterLiteCpheeo.pointInPolygon(wx, wy, pts)) {
        return { kind: 'zonePoly', id: zp.id };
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

  // --- Georeference & Offline-First Live Basemap Tile Engine ---
  const tileCache = new Map();
  const MAX_TILE_CACHE = 320;

  function isSatelliteBasemap(bmId) {
    return bmId === 'esri_sat' || bmId === 'gmap_sat' || bmId === 'gmap_hybrid' || bmId === 'opentopo';
  }

  function ensureGeo() {
    if (!state.network || !window.WaterLiteGeo) return null;
    if (!state.network.geo || !state.network.geo.enabled) {
      state.network.geo = window.WaterLiteGeo.createDefaultGeo(state.network);
    }
    return state.network.geo;
  }

  function loadBlobIntoTileEntry(entry, blob) {
    const objUrl = URL.createObjectURL(blob);
    entry.objUrl = objUrl;
    entry.img.onload = () => {
      entry.loaded = true;
      renderCanvas();
    };
    entry.img.onerror = () => { entry.error = true; };
    entry.img.src = objUrl;
  }

  function getCachedTile(basemapId, z, x, y, cacheOnly = false) {
    const key = `${basemapId}/${z}/${x}/${y}`;
    const existing = tileCache.get(key);
    if (existing) return existing;

    const url = window.WaterLiteGeo.getTileUrl(basemapId, z, x, y);
    if (!url || typeof Image === 'undefined') return null;

    if (tileCache.size >= MAX_TILE_CACHE) {
      const oldestKey = tileCache.keys().next().value;
      const old = tileCache.get(oldestKey);
      if (old && old.objUrl) URL.revokeObjectURL(old.objUrl);
      tileCache.delete(oldestKey);
    }

    const entry = { img: new Image(), loaded: false, error: false, fromOffline: false, objUrl: null };
    tileCache.set(key, entry);

    const loadOnlineFallback = () => {
      if (cacheOnly || state.display.offlineOnly) {
        entry.error = true;
        return;
      }
      const fetcher = (window.WaterLiteOfflineMap && window.WaterLiteOfflineMap.fetchTileBlobSafe)
        ? () => window.WaterLiteOfflineMap.fetchTileBlobSafe(url)
        : (typeof fetch === 'function' ? () => fetch(url, { mode: 'cors' }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }) : null);

      if (fetcher) {
        fetcher()
          .then((blob) => {
            if (state.display.autoCacheTiles && window.WaterLiteOfflineMap) {
              window.WaterLiteOfflineMap.putTileBlob(basemapId, z, x, y, blob);
            }
            loadBlobIntoTileEntry(entry, blob);
          })
          .catch(() => {
            entry.img.onload = () => { entry.loaded = true; renderCanvas(); };
            entry.img.onerror = () => { entry.error = true; };
            entry.img.src = url;
          });
      } else {
        entry.img.onload = () => { entry.loaded = true; renderCanvas(); };
        entry.img.onerror = () => { entry.error = true; };
        entry.img.src = url;
      }
    };

    if (window.WaterLiteOfflineMap && window.WaterLiteOfflineMap.isIndexedDBAvailable()) {
      window.WaterLiteOfflineMap.getTileBlob(basemapId, z, x, y)
        .then((blob) => {
          if (blob) {
            entry.fromOffline = true;
            loadBlobIntoTileEntry(entry, blob);
          } else {
            loadOnlineFallback();
          }
        })
        .catch(() => loadOnlineFallback());
    } else {
      loadOnlineFallback();
    }

    return entry;
  }

  function getCurrentViewMercatorInfo(W, H) {
    if (!window.WaterLiteGeo || !state.network) return null;
    const geo = ensureGeo();
    if (!geo) return null;
    const Geo = window.WaterLiteGeo;
    const cornersW = [screenToWorld(0, 0), screenToWorld(W, 0), screenToWorld(0, H), screenToWorld(W, H)];
    const cornersG = cornersW.map((c) => Geo.canvasToGeo(c.x, c.y, geo)).filter(Boolean);
    if (cornersG.length < 4) return null;
    let minMx = Infinity, maxMx = -Infinity, minMy = Infinity, maxMy = -Infinity;
    cornersG.forEach((g) => {
      if (g.mx < minMx) minMx = g.mx; if (g.mx > maxMx) maxMx = g.mx;
      if (g.my < minMy) minMy = g.my; if (g.my > maxMy) maxMy = g.my;
    });
    const mercSpanX = Math.max(maxMx - minMx, 1);
    const mercPerScreenPx = mercSpanX / Math.max(W, 1);
    const rawZ = Math.round(Math.log2((2 * 20037508.342789244) / (256 * mercPerScreenPx)));
    return { minMx, maxMx, minMy, maxMy, rawZ };
  }

  function getNetworkMercatorBounds() {
    if (!window.WaterLiteGeo || !state.network || state.network.nodes.length === 0) return null;
    const geo = ensureGeo();
    if (!geo) return null;
    const Geo = window.WaterLiteGeo;
    let minMx = Infinity, maxMx = -Infinity, minMy = Infinity, maxMy = -Infinity;
    state.network.nodes.forEach((n) => {
      const g = Geo.canvasToGeo(n.x, n.y, geo);
      if (!g) return;
      if (g.mx < minMx) minMx = g.mx; if (g.mx > maxMx) maxMx = g.mx;
      if (g.my < minMy) minMy = g.my; if (g.my > maxMy) maxMy = g.my;
    });
    if (!Number.isFinite(minMx)) return null;
    const padX = Math.max((maxMx - minMx) * 0.08, 80);
    const padY = Math.max((maxMy - minMy) * 0.08, 80);
    return { minMx: minMx - padX, maxMx: maxMx + padX, minMy: minMy - padY, maxMy: maxMy + padY };
  }

  function findFallbackParentTile(bmId, z, tx, ty) {
    const offMap = window.WaterLiteOfflineMap;
    for (let delta = 1; delta <= 6 && z - delta >= 2; delta++) {
      const pz = z - delta;
      const px = tx >> delta;
      const py = ty >> delta;
      const key = `${bmId}/${pz}/${px}/${py}`;
      const mem = tileCache.get(key);
      if (mem && mem.loaded) {
        return { img: mem.img, delta, px, py };
      }
      if (offMap && offMap.hasCachedKey && offMap.hasCachedKey(bmId, pz, px, py)) {
        const fetched = getCachedTile(bmId, pz, px, py, true);
        if (fetched && fetched.loaded) return { img: fetched.img, delta, px, py };
        // Wait for async IndexedDB decode to trigger renderCanvas()
        return null;
      }
    }
    return null;
  }

  function drawBasemapTiles(W, H, targetCtx = ctx, overrideOpacity = null) {
    const bmId = state.display.bgMap;
    if (!bmId || bmId === 'none' || !window.WaterLiteGeo || !state.network) return false;
    const bm = window.WaterLiteGeo.BASEMAPS[bmId];
    if (!bm || !bm.url) return false;
    const geo = ensureGeo();
    if (!geo) return false;

    const Geo = window.WaterLiteGeo;
    const info = getCurrentViewMercatorInfo(W, H);
    if (!info) return false;
    let z = Math.max(2, Math.min(bm.maxZoom || 19, info.rawZ));

    let tTL = Geo.mercatorToTileXY(info.minMx, info.maxMy, z);
    let tBR = Geo.mercatorToTileXY(info.maxMx, info.minMy, z);
    const maxTiles = 120;
    while ((tBR.x - tTL.x + 1) * (tBR.y - tTL.y + 1) > maxTiles && z > 2) {
      z--;
      tTL = Geo.mercatorToTileXY(info.minMx, info.maxMy, z);
      tBR = Geo.mercatorToTileXY(info.maxMx, info.minMy, z);
    }

    targetCtx.save();
    targetCtx.globalAlpha = overrideOpacity !== null ? overrideOpacity : (state.display.mapOpacity ?? 0.75);
    const offMap = window.WaterLiteOfflineMap;

    for (let tx = tTL.x; tx <= tBR.x; tx++) {
      for (let ty = tTL.y; ty <= tBR.y; ty++) {
        const tb = Geo.tileBoundsMercator(tx, ty, z);
        const cTL = Geo.mercatorToCanvas(tb.minX, tb.maxY, geo);
        const cTR = Geo.mercatorToCanvas(tb.maxX, tb.maxY, geo);
        const cBL = Geo.mercatorToCanvas(tb.minX, tb.minY, geo);
        if (!cTL || !cTR || !cBL) continue;

        const sTL = { x: cTL.x * state.view.zoom + state.view.x, y: cTL.y * state.view.zoom + state.view.y };
        const sTR = { x: cTR.x * state.view.zoom + state.view.x, y: cTR.y * state.view.zoom + state.view.y };
        const sBL = { x: cBL.x * state.view.zoom + state.view.x, y: cBL.y * state.view.zoom + state.view.y };

        const a = (sTR.x - sTL.x) / 256;
        const b = (sTR.y - sTL.y) / 256;
        const c = (sBL.x - sTL.x) / 256;
        const d = (sBL.y - sTL.y) / 256;

        const entry = getCachedTile(bmId, z, tx, ty, false);
        if (entry && entry.loaded) {
          targetCtx.save();
          targetCtx.transform(a, b, c, d, sTL.x, sTL.y);
          targetCtx.drawImage(entry.img, 0, 0, 256.5, 256.5);
          targetCtx.restore();
          continue;
        }

        // Seamless Overzoom Parent-Tile Fallback (never blanks out when zooming in offline or loading!)
        const parent = findFallbackParentTile(bmId, z, tx, ty);
        if (parent) {
          const scale = 1 << parent.delta;
          const sub = 256 / scale;
          const sx = (tx - (parent.px << parent.delta)) * sub;
          const sy = (ty - (parent.py << parent.delta)) * sub;
          targetCtx.save();
          targetCtx.transform(a, b, c, d, sTL.x, sTL.y);
          targetCtx.drawImage(parent.img, sx, sy, sub, sub, 0, 0, 256.5, 256.5);
          targetCtx.restore();
          continue;
        }

        // Underzoom Child-Tile Fallback (shows cached higher-zoom tiles when zooming out offline!)
        if (z < (bm.maxZoom || 19)) {
          const cz = z + 1;
          for (let dx = 0; dx <= 1; dx++) {
            for (let dy = 0; dy <= 1; dy++) {
              const cx = tx * 2 + dx;
              const cy = ty * 2 + dy;
              const cKey = `${bmId}/${cz}/${cx}/${cy}`;
              let cEntry = tileCache.get(cKey);
              if (!cEntry && offMap && offMap.hasCachedKey && offMap.hasCachedKey(bmId, cz, cx, cy)) {
                cEntry = getCachedTile(bmId, cz, cx, cy, true);
              }
              if (cEntry && cEntry.loaded) {
                targetCtx.save();
                targetCtx.transform(a, b, c, d, sTL.x, sTL.y);
                targetCtx.drawImage(cEntry.img, 0, 0, 256, 256, dx * 128, dy * 128, 128.5, 128.5);
                targetCtx.restore();
              }
            }
          }
        }
      }
    }

    targetCtx.restore();
    return true;
  }

  function updateGeoStatusBadge(wx, wy) {
    if (!state.network || !window.WaterLiteGeo) return;
    const hasMap = state.display.bgMap && state.display.bgMap !== 'none';
    const hasGeo = state.network.geo && state.network.geo.enabled;
    if (!hasMap && !hasGeo) {
      geoStatusBadge.classList.add('hidden');
      return;
    }
    const geo = ensureGeo();
    const g = geo ? window.WaterLiteGeo.canvasToGeo(wx, wy, geo) : null;
    const bm = window.WaterLiteGeo.BASEMAPS[state.display.bgMap];
    const parts = [];
    if (state.display.offlineOnly) parts.push('OFFLINE');
    if (g) parts.push(`${g.lat.toFixed(5)}°N, ${g.lng.toFixed(5)}°E`);
    if (geo && geo.mode === 'utm') parts.push(`UTM ${geo.zone}${geo.hemi}`);
    if (bm && bm.attribution) parts.push(bm.attribution);
    geoStatusBadge.textContent = parts.join('  |  ');
    geoStatusBadge.classList.remove('hidden');
  }

  let _renderVisNodes = 0;
  let _renderVisLinks = 0;

  function renderCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    const drewMap = drawBasemapTiles(rect.width, rect.height);
    if (!drewMap) drawGrid(rect.width, rect.height);
    if (!state.network) return;

    const invZ = 1 / state.view.zoom;
    const padW = 40 * invZ;
    const visMinX = (0 - state.view.x) * invZ - padW;
    const visMaxX = (rect.width - state.view.x) * invZ + padW;
    const visMinY = (0 - state.view.y) * invZ - padW;
    const visMaxY = (rect.height - state.view.y) * invZ + padW;

    // O(1) Spatial Grid frustum culling for locked 60 FPS even on 50,000-node mega-city networks!
    ensureSpatialIndex();
    const visNodes = spatialIdx
      ? spatialIdx.queryNodesInRect(visMinX, visMinY, visMaxX, visMaxY, state.network.nodes)
      : state.network.nodes.filter((n) => n.x >= visMinX && n.x <= visMaxX && n.y >= visMinY && n.y <= visMaxY);
    const visLinks = spatialIdx
      ? spatialIdx.queryLinksInRect(visMinX, visMinY, visMaxX, visMaxY, state.network.links)
      : state.network.links;

    _renderVisNodes = visNodes.length;
    _renderVisLinks = visLinks.length;

    ctx.save();
    ctx.translate(state.view.x, state.view.y);
    ctx.scale(state.view.zoom, state.view.zoom);

    // 1. User-drawn Zone Polygons ("घेरा") rendered softly under the network
    drawZonePolygons(invZ);

    // 2. Live rubber-band preview when drawing Pipe/Pump/Valve (turns RED if blocked by Barrier, GREEN if via Crossing Gate!)
    if (state.pendingLinkFrom) {
      const startNode = getNode(state.pendingLinkFrom);
      if (startNode) {
        let previewCol = state.tool === 'pump' ? '#d97706' : state.tool === 'valve' ? '#7c3aed' : '#0284c7';
        let barEval = null;
        if (window.WaterLiteCpheeo && Array.isArray(state.network.barriers) && state.network.barriers.length > 0) {
          barEval = window.WaterLiteCpheeo.evaluateSegmentAgainstBarriers(
            [{ x: startNode.x, y: startNode.y }, { x: state.mouseWorld.x, y: state.mouseWorld.y }],
            state.network.barriers,
            state.network.crossings || [],
            24
          );
          if (barEval.blocked) previewCol = '#dc2626';
          else if (barEval.crossedViaGate) previewCol = '#16a34a';
        }
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([6 * invZ, 5 * invZ]);
        ctx.strokeStyle = previewCol;
        ctx.lineWidth = 2.8 * invZ;
        ctx.moveTo(startNode.x, startNode.y);
        ctx.lineTo(state.mouseWorld.x, state.mouseWorld.y);
        ctx.stroke();
        ctx.restore();

        if (barEval && barEval.blocked && barEval.blockedHits.length > 0) {
          barEval.blockedHits.forEach((h) => drawBarrierCutBadge(h.x, h.y, invZ));
        }
      }
    }

    // 3. Network Links & Nodes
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

    // 4. Barrier Lines, Approved Pipe Crossing Gates & Auto-Zone Center Badges
    drawBarrierLines(invZ);
    drawCrossingGates(invZ);
    drawAutoZoneBadges(invZ);

    // 5. Live Interactive Drawing Previews (Barrier Line, Zone Polygon, Crossing Corridor) + Auto-Join Preview
    drawPendingZoningPreviews(invZ);
    drawAutoJoinPreview(invZ);

    ctx.restore();
  }

  function drawAutoZoneBadges(invZ) {
    if (state.viewMode !== 'zoning') return;
    const plan = state.lastZoningPlan;
    if (!plan || !Array.isArray(plan.zones) || plan.zones.length === 0) return;
    const maxBadges = 20;
    let drawn = 0;
    for (let i = 0; i < plan.zones.length && drawn < maxBadges; i++) {
      const z = plan.zones[i];
      if (z.manual || z.nodeCount < 2) continue;
      if (plan.zones.length > 8 && z.nodeCount < 5) continue;
      if (!Number.isFinite(z.cx) || !Number.isFinite(z.cy)) continue;
      const caption = z.pipeLenKm >= 0.5
        ? `${z.zoneId} • ${z.junctionCount} nd • ${fmt(z.pipeLenKm, 1)} km`
        : `${z.zoneId} • ${z.junctionCount} nd`;
      drawPillLabel(z.cx, z.cy, caption, '#ffffff', z.color || '#0284c7', true);
      drawn++;
    }
  }

  function drawAutoJoinPreview(invZ) {
    if (!state.autoJoinPreview || !Array.isArray(state.autoJoinPreview.joins) || state.autoJoinPreview.joins.length === 0) return;
    const joins = state.autoJoinPreview.joins;
    ctx.save();
    for (let i = 0; i < joins.length; i++) {
      const j = joins[i];
      ctx.beginPath();
      ctx.setLineDash([7 * invZ, 4 * invZ]);
      ctx.strokeStyle = '#0d9488';
      ctx.lineWidth = 3.2 * invZ;
      ctx.moveTo(j.x1, j.y1);
      ctx.lineTo(j.x2, j.y2);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(j.x2, j.y2, 4.8 * invZ, 0, Math.PI * 2);
      ctx.fillStyle = j.type === 't-snap' ? '#14b8a6' : '#0f766e';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6 * invZ;
      ctx.stroke();

      if (joins.length <= 40) {
        const mx = (j.x1 + j.x2) / 2;
        const my = (j.y1 + j.y2) / 2;
        drawPillLabel(mx, my - 11 * invZ, `+${Math.round(j.distMeters)}m`, '#ffffff', '#0f766e', true);
      }
    }
    ctx.restore();
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#0284c7').replace('#', '');
    if (clean.length !== 6) return `rgba(2, 132, 199, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function drawBarrierCutBadge(x, y, invZ) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(invZ, invZ);
    ctx.fillStyle = '#fef2f2';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-4, -4); ctx.lineTo(4, 4);
    ctx.moveTo(4, -4); ctx.lineTo(-4, 4);
    ctx.stroke();
    ctx.restore();
  }

  function drawZonePolygons(invZ) {
    if (state.viewMode === 'layout') return;
    const polys = Array.isArray(state.network.zonePolygons) ? state.network.zonePolygons : [];
    if (polys.length === 0) return;
    const isDesignView = state.viewMode === 'design';
    const planZones = state.lastZoningPlan && Array.isArray(state.lastZoningPlan.zones)
      ? new Map(state.lastZoningPlan.zones.filter((z) => z.polygonId).map((z) => [z.polygonId, z]))
      : null;

    for (let i = 0; i < polys.length; i++) {
      const zp = polys[i];
      const pts = zp.points || [];
      if (pts.length < 3) continue;
      const isSelected = state.selected && state.selected.kind === 'zonePoly' && state.selected.id === zp.id;
      const isHovered = state.hovered && state.hovered.kind === 'zonePoly' && state.hovered.id === zp.id;
      const col = zp.color || '#0284c7';

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.closePath();
      const baseAlpha = isDesignView ? 0.04 : 0.13;
      ctx.fillStyle = hexToRgba(col, isSelected ? 0.22 : isHovered ? 0.17 : baseAlpha);
      ctx.fill();
      ctx.setLineDash([8 * invZ, 5 * invZ]);
      ctx.strokeStyle = isDesignView ? hexToRgba(col, 0.55) : col;
      ctx.lineWidth = (isSelected ? 3.2 : isDesignView ? 1.5 : 2.2) * invZ;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();

      if (!isDesignView || isSelected) {
        const c = window.WaterLiteCpheeo ? window.WaterLiteCpheeo.polygonCentroid(pts) : pts[0];
        const zStats = planZones ? planZones.get(zp.id) : null;
        const caption = zStats
          ? `📐 ${zp.name || zp.label} (${zStats.junctionCount} nd • Δ${fmt(zStats.glSpread, 1)}m)`
          : `📐 ${zp.name || zp.label}`;
        drawPillLabel(c.x, c.y, caption, '#ffffff', col, true);
      }
    }
  }

  function drawBarrierLines(invZ) {
    const barriers = Array.isArray(state.network.barriers) ? state.network.barriers : [];
    if (barriers.length === 0) return;
    for (let i = 0; i < barriers.length; i++) {
      const bar = barriers[i];
      const pts = bar.points || [];
      if (pts.length < 2) continue;
      const isSelected = state.selected && state.selected.kind === 'barrier' && state.selected.id === bar.id;
      const isHovered = state.hovered && state.hovered.kind === 'barrier' && state.hovered.id === bar.id;

      ctx.save();
      // White/red hazard glow halo
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.strokeStyle = isSelected ? 'rgba(220, 38, 38, 0.35)' : isHovered ? 'rgba(220, 38, 38, 0.22)' : 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = (isSelected ? 12 : 8.5) * invZ;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Main red barrier rail
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = (isSelected ? 4.4 : 3.4) * invZ;
      ctx.setLineDash([10 * invZ, 5 * invZ]);
      ctx.stroke();

      // Perpendicular railway/highway sleeper ticks along barrier
      ctx.setLineDash([]);
      ctx.strokeStyle = '#991b1b';
      ctx.lineWidth = 1.8 * invZ;
      const tickSpacing = 18 * invZ;
      const tickHalf = 5.5 * invZ;
      for (let k = 1; k < pts.length; k++) {
        const dx = pts[k].x - pts[k - 1].x;
        const dy = pts[k].y - pts[k - 1].y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        const nx = -dy / len;
        const ny = dx / len;
        const steps = Math.max(1, Math.floor(len / tickSpacing));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const tx = pts[k - 1].x + dx * t;
          const ty = pts[k - 1].y + dy * t;
          ctx.beginPath();
          ctx.moveTo(tx - nx * tickHalf, ty - ny * tickHalf);
          ctx.lineTo(tx + nx * tickHalf, ty + ny * tickHalf);
          ctx.stroke();
        }
      }
      ctx.restore();

      // Barrier label at midpoint
      const mid = getPolylineMidAndAngle(pts);
      drawPillLabel(mid.x, mid.y - 16 * invZ, `🚧 ${bar.label || bar.id}`, '#ffffff', '#dc2626', true);
    }
  }

  function drawCrossingGates(invZ) {
    const crossings = Array.isArray(state.network.crossings) ? state.network.crossings : [];
    if (crossings.length === 0) return;
    for (let i = 0; i < crossings.length; i++) {
      const cr = crossings[i];
      const isSelected = state.selected && state.selected.kind === 'crossing' && state.selected.id === cr.id;
      const isHovered = state.hovered && state.hovered.kind === 'crossing' && state.hovered.id === cr.id;
      const dx = cr.x2 - cr.x1;
      const dy = cr.y2 - cr.y1;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) continue;
      const nx = -dy / len;
      const ny = dx / len;
      const halfSleeve = Math.max(7 * invZ, Math.min((cr.width || 28) * 0.25, 11 * invZ));

      ctx.save();
      // Green casing sleeve background
      ctx.beginPath();
      ctx.moveTo(cr.x1 + nx * halfSleeve, cr.y1 + ny * halfSleeve);
      ctx.lineTo(cr.x2 + nx * halfSleeve, cr.y2 + ny * halfSleeve);
      ctx.lineTo(cr.x2 - nx * halfSleeve, cr.y2 - ny * halfSleeve);
      ctx.lineTo(cr.x1 - nx * halfSleeve, cr.y1 - ny * halfSleeve);
      ctx.closePath();
      ctx.fillStyle = isSelected ? 'rgba(22, 163, 74, 0.34)' : isHovered ? 'rgba(22, 163, 74, 0.26)' : 'rgba(220, 252, 231, 0.92)';
      ctx.fill();

      // Double green culvert rails
      ctx.strokeStyle = isSelected ? '#14532d' : '#15803d';
      ctx.lineWidth = (isSelected ? 3.2 : 2.3) * invZ;
      ctx.beginPath();
      ctx.moveTo(cr.x1 + nx * halfSleeve, cr.y1 + ny * halfSleeve);
      ctx.lineTo(cr.x2 + nx * halfSleeve, cr.y2 + ny * halfSleeve);
      ctx.moveTo(cr.x1 - nx * halfSleeve, cr.y1 - ny * halfSleeve);
      ctx.lineTo(cr.x2 - nx * halfSleeve, cr.y2 - ny * halfSleeve);
      ctx.stroke();

      // Center open-pass guide line
      ctx.setLineDash([4 * invZ, 3 * invZ]);
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 1.8 * invZ;
      ctx.beginPath();
      ctx.moveTo(cr.x1, cr.y1);
      ctx.lineTo(cr.x2, cr.y2);
      ctx.stroke();
      ctx.restore();

      const mx = (cr.x1 + cr.x2) / 2;
      const my = (cr.y1 + cr.y2) / 2;
      drawPillLabel(mx, my - 15 * invZ, `🌉 ${cr.label || cr.id}`, '#ffffff', '#15803d', true);
    }
  }

  function drawPendingZoningPreviews(invZ) {
    // 1. Live Barrier Line preview
    if (state.tool === 'barrier' && state.pendingBarrierPts.length > 0) {
      const pts = state.pendingBarrierPts;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.lineTo(state.mouseWorld.x, state.mouseWorld.y);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 3.2 * invZ;
      ctx.setLineDash([8 * invZ, 5 * invZ]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let i = 0; i < pts.length; i++) {
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, 4.5 * invZ, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2 * invZ;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Live Zone Polygon ("घेरा") preview
    if (state.tool === 'zonePoly' && state.pendingZonePts.length > 0) {
      const pts = state.pendingZonePts;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.lineTo(state.mouseWorld.x, state.mouseWorld.y);
      if (pts.length >= 2) ctx.closePath();
      ctx.fillStyle = 'rgba(2, 132, 199, 0.14)';
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2.5 * invZ;
      ctx.setLineDash([6 * invZ, 4 * invZ]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let i = 0; i < pts.length; i++) {
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, (i === 0 && pts.length >= 3 ? 6.5 : 4.2) * invZ, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 && pts.length >= 3 ? '#bae6fd' : '#fff';
        ctx.fill();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2 * invZ;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Live Pipe Crossing Gate preview
    if (state.tool === 'crossing' && state.pendingCrossingStart) {
      const s = state.pendingCrossingStart;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(state.mouseWorld.x, state.mouseWorld.y);
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 6 * invZ;
      ctx.globalAlpha = 0.3;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.6 * invZ;
      ctx.setLineDash([6 * invZ, 4 * invZ]);
      ctx.stroke();
      ctx.restore();
    }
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

  function drawSharpFlowArrow(x, y, dirAngle, fillCol, scalePx, onSat) {
    const invZ = 1 / state.view.zoom;
    const s = scalePx;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(invZ, invZ);
    ctx.rotate(dirAngle);
    ctx.beginPath();
    ctx.moveTo(11 * s, 0);
    ctx.lineTo(-6.5 * s, -5.6 * s);
    ctx.lineTo(-2.2 * s, 0);
    ctx.lineTo(-6.5 * s, 5.6 * s);
    ctx.closePath();
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.strokeStyle = onSat ? '#0f172a' : '#ffffff';
    ctx.lineWidth = onSat ? 1.7 : 1.3;
    ctx.lineJoin = 'miter';
    ctx.stroke();
    ctx.restore();
  }

  function drawRotatedPipeLabel(x, y, rawAngle, text, isSat, isAbove) {
    const invZ = 1 / state.view.zoom;
    let rot = rawAngle;
    if (rot > Math.PI / 2) rot -= Math.PI;
    if (rot < -Math.PI / 2) rot += Math.PI;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(invZ, invZ);
    ctx.rotate(rot);
    ctx.font = `${isAbove ? '600 ' : '500 '}10.5px "Segoe UI", "Nirmala UI", sans-serif`;
    const m = ctx.measureText(text);
    const w = m.width + 8;
    const h = 14.5;
    ctx.fillStyle = isSat ? 'rgba(15, 23, 42, 0.84)' : 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 3.5);
    ctx.fill();
    if (isSat) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.fillStyle = isSat ? (isAbove ? '#fef08a' : '#e0f2fe') : (isAbove ? '#0f172a' : '#334155');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0.5);
    ctx.restore();
  }

  function drawLink(link) {
    const a = getNode(link.from);
    const b = getNode(link.to);
    if (!a || !b) return;

    const isSelected = state.selected && state.selected.kind === 'link' && state.selected.id === link.id;
    const isHovered = state.hovered && state.hovered.kind === 'link' && state.hovered.id === link.id;
    const res = state.results && state.results.ok ? state.results.linkResults[link.id] : null;
    const isDisconnected = Boolean(res && !res.active && link.status !== 'closed' && res.valveState !== 'closed');
    const onSat = isSatelliteBasemap(state.display.bgMap);
    const basePipeCol = (state.display.userPickedPipeColor || onSat || state.display.pipeColor === 'custom')
      ? (state.display.customPipeColor || '#facc15')
      : '#475569';

    let stroke = basePipeCol;
    if (link.status === 'closed' || (res && res.valveState === 'closed')) {
      stroke = onSat ? '#cbd5e1' : '#94a3b8';
    } else if (isDisconnected) {
      stroke = onSat ? '#cbd5e1' : '#64748b';
    } else if (link.type === 'pump') {
      stroke = '#f59e0b';
    } else if (link.type === 'valve') {
      stroke = res && res.valveState === 'active' ? '#a855f7' : '#14b8a6';
    } else if (state.display.pipeColor === 'custom') {
      stroke = state.display.customPipeColor || '#facc15';
    } else if (state.display.pipeColor === 'zone' && link.zoneColor) {
      stroke = link.zoneColor;
    } else if (state.display.pipeColor === 'dma' && link.dmaColor) {
      stroke = link.dmaColor;
    } else if (res && res.active && res.isSewer && state.display.pipeColor !== 'none') {
      if (state.display.pipeColor === 'flow') stroke = getFlowColor(Math.abs(res.flowLps));
      else stroke = getSewerFillColor(res);
    } else if (res && res.active && state.display.pipeColor !== 'none') {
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
    const isDense = _renderVisLinks > 350;
    const wMult = state.display.pipeWidthMult || 1.0;
    const rawW = (link.type === 'pipe' ? Math.min(Math.max((Number(link.diameter) || 150) / 75, 2.0), 4.4) : 3.2) * wMult;
    const screenW = isDense
      ? Math.max(onSat ? 2.0 * wMult : 1.25 * wMult, Math.min(rawW * 0.65, 2.6 * wMult))
      : rawW;
    const finalW = isSelected ? screenW + 1.6 : screenW;

    if (isSelected || isHovered) {
      ctx.save();
      tracePolyline();
      ctx.strokeStyle = isSelected ? 'rgba(2, 132, 199, 0.35)' : 'rgba(2, 132, 199, 0.18)';
      ctx.lineWidth = (finalW + 7) * invZ;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // High-contrast dark casing behind pipes on Satellite/Hybrid basemaps (so lines stand out clearly!)
    if (onSat || state.display.pipeColor === 'custom') {
      ctx.save();
      tracePolyline();
      ctx.strokeStyle = onSat ? 'rgba(15, 23, 42, 0.88)' : 'rgba(15, 23, 42, 0.32)';
      ctx.lineWidth = (finalW + (onSat ? 2.4 : 1.4)) * invZ;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    tracePolyline();
    if (link.status === 'closed' || (res && res.valveState === 'closed') || isDisconnected) {
      ctx.setLineDash([6 * invZ, 5 * invZ]);
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = (isDisconnected ? Math.max(finalW * 0.85, 1.4) : finalW) * invZ;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    const polySample = samplePolylinePoints(pts, [0.5]);
    const screenLen = polySample.total * state.view.zoom;
    const midInfo = polySample.samples[0];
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
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -10);
      ctx.moveTo(-5, -10);
      ctx.lineTo(5, -10);
      ctx.stroke();
      ctx.restore();
    } else if (state.viewMode === 'design' && state.display.showArrows && _renderVisLinks <= 1500 && screenLen >= 14 && res && res.active && Math.abs(res.flowLps) > 1e-4) {
      // Sharp barbed directional flow arrowheads ONLY on connected pipes with actual computed flow
      // (Isolated / disconnected pipes show dashed gray style with NO flow arrow so they are unmistakable!)
      const forward = res.flowLps >= 0;
      const arrowScale = (_renderVisLinks > 450 ? 0.88 : 1.12) * Math.min(wMult, 1.35) * (onSat ? 1.15 : 1.0);
      const arrowFill = onSat ? '#fde047' : stroke;
      const fracs = screenLen > 85 ? [0.28, 0.72] : [0.5];
      const arrowPts = fracs.length === 1 ? [midInfo] : samplePolylinePoints(pts, fracs).samples;
      for (let k = 0; k < arrowPts.length; k++) {
        const ap = arrowPts[k];
        const dirAngle = forward ? ap.angle : ap.angle + Math.PI;
        drawSharpFlowArrow(ap.x, ap.y, dirAngle, arrowFill, arrowScale, onSat);
      }
    }

    if (link.barrierBlocked && Array.isArray(link.barrierHits) && link.barrierHits.length > 0) {
      for (let h = 0; h < link.barrierHits.length; h++) {
        drawBarrierCutBadge(link.barrierHits[h].x, link.barrierHits[h].y, invZ);
      }
    } else if (link.status === 'closed') {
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

    const showLinkLbl = state.display.showLabels && ((_renderVisLinks <= 75 && screenLen >= 34) || isSelected || isHovered);
    if (showLinkLbl) {
      let uprightAng = angle;
      if (uprightAng > Math.PI / 2) uprightAng -= Math.PI;
      if (uprightAng < -Math.PI / 2) uprightAng += Math.PI;
      // Unit normal pointing visually UPWARD in canvas coordinates (Y goes down, so up is negative sin/cos)
      const upNx = Math.sin(uprightAng);
      const upNy = -Math.cos(uprightAng);

      if (link.type === 'pipe') {
        const gap = (12.5 + finalW * 0.5) * invZ;
        const effMat = (link.material && String(link.material).trim())
          ? String(link.material).trim()
          : (Number(link.diameter) <= 200 ? 'HDPE' : 'DI');
        const aboveText = (res && res.isSewer && res.slopeRatio)
          ? `${link.label} • Ø${link.diameter}mm ${effMat} (${res.slopeRatio})`
          : `${link.label} • Ø${link.diameter}mm ${effMat}`;
        const belowText = state.viewMode !== 'design'
          ? `L=${fmt(link.length, 1)}m`
          : res && res.active && res.isSewer
          ? `Q=${fmt(Math.abs(res.flowLps), 1)} L/s • d/D=${fmt(res.depthRatio, 2)} • V=${fmt(res.velocity, 2)}`
          : res && res.active
          ? `L=${fmt(link.length, 1)}m • ${fmt(Math.abs(res.flowLps), 1)} L/s`
          : isDisconnected
          ? `L=${fmt(link.length, 1)}m • ${t('notInDesign')}`
          : `L=${fmt(link.length, 1)}m`;

        drawRotatedPipeLabel(mx + upNx * gap, my + upNy * gap, uprightAng, aboveText, onSat, true);
        drawRotatedPipeLabel(mx - upNx * gap, my - upNy * gap, uprightAng, belowText, onSat, false);
      } else {
        const offset = 22 * invZ;
        let text = link.label;
        if (res && res.active) {
          if (link.type === 'pump') text = `${link.label} (${fmt(res.flowLps, 1)} L/s, +${fmt(res.pumpHead, 1)}m)`;
          else text = `${link.label} [${link.valveType}:${(res.valveState || 'open').toUpperCase()}] ${fmt(Math.abs(res.flowLps), 1)} L/s`;
        } else if (link.type === 'valve') {
          text = `${link.label} (${link.valveType} ${link.setting}${link.valveType === 'PRV' ? 'm' : 'L/s'})`;
        }
        drawPillLabel(mx + upNx * offset, my + upNy * offset, text, onSat ? '#f8fafc' : '#334155', onSat ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.9)');
      }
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
      const isNodeDisc = Boolean(res && !res.connected);
      if (isNodeDisc) {
        fill = '#e2e8f0';
        stroke = '#dc2626';
      } else if (state.display.nodeColor === 'zone' && node.zoneColor) {
        fill = node.zoneColor;
        stroke = '#0f172a';
      } else if (state.display.nodeColor === 'dma' && node.dmaColor) {
        fill = node.dmaColor;
        stroke = '#0f172a';
      } else if (state.display.nodeColor === 'glSource' && node.glSource) {
        fill = getGlSourceColor(node.glSource);
        stroke = '#0f172a';
      } else if (res && res.connected && res.isSewer) {
        fill = res.status === 'negative' ? '#dc2626' : res.status === 'low' ? '#f59e0b' : res.isOutfall ? '#0284c7' : '#16a34a';
        stroke = '#0f172a';
      } else if (res && res.connected) {
        if (state.display.nodeColor === 'pressure') { fill = getPressureColor(res.pressure); stroke = '#0f172a'; }
        else if (state.display.nodeColor === 'head') { fill = getHeadColor(res.head); stroke = '#0f172a'; }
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
      if (state.viewMode === 'layout') {
        label = `${node.label} (GL ${fmt(node.elevation ?? 0, 1)})`;
      } else if (state.viewMode === 'zoning') {
        label = node.zoneId ? `${node.label} [${node.zoneId}]` : `${node.label} (GL ${fmt(node.elevation ?? 0, 1)})`;
      } else if (res && res.connected) {
        if (res.isSewer) {
          label = `${node.label} (IL ${fmt(res.il, 1)}m)`;
        } else if (node.type === 'junction') {
          label = state.display.nodeColor === 'head'
            ? `${node.label} (${fmt(res.head, 1)}m)`
            : `${node.label} (${fmt(res.pressure, 1)}m)`;
        } else if (node.type === 'tank') {
          label = `${node.label} (L=${fmt(res.tankLevel, 1)}m)`;
        } else {
          label = `${node.label} (H=${fmt(res.head, 1)}m)`;
        }
      } else if (res && !res.connected) {
        label = `${node.label} (${t('notInDesign')})`;
      } else if (node.glSource && node.elevation !== undefined) {
        label = `${node.label} (${fmt(node.elevation, 1)})`;
      }
      const yOff = (node.type === 'junction' ? -15 : -22) * invZ;
      drawPillLabel(
        node.x,
        node.y + yOff,
        label,
        (res && !res.connected) ? '#b91c1c' : '#0f172a',
        (res && !res.connected) ? 'rgba(254,242,242,0.92)' : 'rgba(255,255,255,0.9)',
        true
      );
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

    if (state.display.nodeColor === 'zone' || state.display.pipeColor === 'zone') {
      const seenZ = new Map();
      state.network.nodes.forEach((n) => {
        if (n.zoneId && n.zoneColor && !seenZ.has(n.zoneId)) seenZ.set(n.zoneId, n.zoneColor);
      });
      if (seenZ.size > 0) {
        const items = Array.from(seenZ.entries()).slice(0, 8)
          .map(([zid, col]) => `<div class="legend-item"><span class="legend-swatch" style="background:${col}"></span>${escHtml(zid)}</div>`)
          .join('');
        groups.push(`<div><div class="legend-group-title">${t('legZonesTitle')}</div>${items}</div>`);
      }
    } else if (state.display.nodeColor === 'dma' || state.display.pipeColor === 'dma') {
      const seenD = new Map();
      state.network.nodes.forEach((n) => {
        if (n.dmaId && n.dmaColor && !seenD.has(n.dmaId)) seenD.set(n.dmaId, n.dmaColor);
      });
      if (seenD.size > 0) {
        const items = Array.from(seenD.entries()).slice(0, 8)
          .map(([did, col]) => `<div class="legend-item"><span class="legend-swatch" style="background:${col}"></span>${escHtml(did)}</div>`)
          .join('');
        groups.push(`<div><div class="legend-group-title">${t('legDmasTitle')}</div>${items}</div>`);
      }
    } else if (state.display.nodeColor === 'glSource') {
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

    if (hasRes && state.results.isSewer) {
      const maxF = (state.network.settings && state.network.settings.maxFillRatio) || 0.8;
      groups.push(`
        <div>
          <div class="legend-group-title">${t('legSewerFill')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#38bdf8"></span>${t('legLow')} (&lt; ${state.network.settings.minSelfCleanVel ?? 0.6} m/s)</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>0 – ${maxF.toFixed(2)} (${t('legGood')})</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>${maxF.toFixed(2)} – 1.00 (${t('legHigh')})</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>${t('legSewerSurcharged')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#9333ea"></span>${t('legSewerAdverse')}</div>
        </div>
      `);
    } else if (hasRes && state.display.pipeColor === 'velocity') {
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

    if (hasRes && Object.values(state.results.nodeResults).some((r) => !r.connected)) {
      groups.push(`
        <div>
          <div class="legend-group-title">${t('colStatus')}</div>
          <div class="legend-item"><span class="legend-swatch" style="background:#e2e8f0;border:2px solid #dc2626"></span>${t('legDisconnected')}</div>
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
    } else if (state.selected.kind === 'link') {
      const link = getLink(state.selected.id);
      if (!link) { state.selected = null; renderNetworkInspector(); return; }
      renderLinkInspector(link);
    } else if (state.selected.kind === 'barrier') {
      const bar = (state.network.barriers || []).find((b) => b.id === state.selected.id);
      if (!bar) { state.selected = null; renderNetworkInspector(); return; }
      renderBarrierInspector(bar);
    } else if (state.selected.kind === 'zonePoly') {
      const zp = (state.network.zonePolygons || []).find((z) => z.id === state.selected.id);
      if (!zp) { state.selected = null; renderNetworkInspector(); return; }
      renderZonePolyInspector(zp);
    } else if (state.selected.kind === 'crossing') {
      const cr = (state.network.crossings || []).find((c) => c.id === state.selected.id);
      if (!cr) { state.selected = null; renderNetworkInspector(); return; }
      renderCrossingInspector(cr);
    } else {
      state.selected = null;
      renderNetworkInspector();
    }
  }

  function renderBarrierInspector(bar) {
    const blockedCount = state.network.links.filter((l) => l.barrierBlocked && (l.barrierHits || []).some((h) => h.barrierId === bar.id)).length;
    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">🚧 ${escHtml(bar.label || bar.id)}</span>
        <span class="insp-type">${t('typeBarrier')}</span>
      </div>
      <div class="insp-section">
        <div class="insp-section-title">${t('properties')}</div>
        <div class="field-row"><label>${t('label')}</label><input type="text" id="inspBarLabel" value="${escHtml(bar.label || bar.id)}" /></div>
        <div class="results-card">
          <div class="res-row"><span>${t('verticesCount')}</span><strong>${(bar.points || []).length}</strong></div>
          <div class="res-row"><span>${t('blockedPipesCount')}</span><strong>${blockedCount}</strong></div>
        </div>
        <div style="font-size:11px;color:#64748b;line-height:1.45;margin-top:6px">${escHtml(t('hintBarrierInfo'))}</div>
      </div>
      <button class="btn-danger-outline" id="deleteSelBtn">${t('deleteBtn')} (${t('typeBarrier')})</button>
    `;
    const lblEl = inspector.querySelector('#inspBarLabel');
    if (lblEl) lblEl.addEventListener('change', (e) => { pushHistory(); bar.label = e.target.value.trim() || bar.id; renderAll(); });
    inspector.querySelector('#deleteSelBtn').addEventListener('click', () => deleteElement({ kind: 'barrier', id: bar.id }));
  }

  function renderZonePolyInspector(zp) {
    const insideNodes = window.WaterLiteCpheeo
      ? state.network.nodes.filter((n) => window.WaterLiteCpheeo.pointInPolygon(n.x, n.y, zp.points))
      : [];
    const juncs = insideNodes.filter((n) => n.type === 'junction');
    const gls = insideNodes.map((n) => Number(n.elevation || 0));
    const deltaGl = gls.length > 1 ? Math.max(...gls) - Math.min(...gls) : 0;
    const demLps = juncs.reduce((s, n) => s + Math.max(0, Number(n.demand || 0)), 0);

    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">📐 ${escHtml(zp.name || zp.label || zp.id)}</span>
        <span class="insp-type">${t('typeZonePoly')}</span>
      </div>
      <div class="insp-section">
        <div class="insp-section-title">${t('properties')}</div>
        <div class="field-row"><label>${t('zoneNameLbl')}</label><input type="text" id="inspZpName" value="${escHtml(zp.name || zp.label || zp.id)}" /></div>
        <div class="field-row"><label>${t('zoneColorLbl')}</label><input type="color" id="inspZpColor" value="${escHtml(zp.color || '#0284c7')}" /></div>
        <div class="results-card">
          <div class="res-row"><span>${t('junctions')}</span><strong>${juncs.length} (${insideNodes.length} total)</strong></div>
          <div class="res-row"><span>${t('demand')}</span><strong>${fmt(demLps, 2)} L/s (${fmt(demLps * 0.0864, 2)} MLD)</strong></div>
          <div class="res-row"><span>ΔGL</span><strong>${fmt(deltaGl, 1)} m</strong></div>
        </div>
      </div>
      <button class="btn-danger-outline" id="deleteSelBtn">${t('deleteBtn')} (${t('typeZonePoly')})</button>
    `;
    const nameEl = inspector.querySelector('#inspZpName');
    const colEl = inspector.querySelector('#inspZpColor');
    if (nameEl) nameEl.addEventListener('change', (e) => { pushHistory(); zp.name = e.target.value.trim() || zp.id; runAutoZoning({ switchView: true }); });
    if (colEl) colEl.addEventListener('input', (e) => { zp.color = e.target.value; runAutoZoning({ switchView: true, silent: true }); });
    inspector.querySelector('#deleteSelBtn').addEventListener('click', () => deleteElement({ kind: 'zonePoly', id: zp.id }));
  }

  function renderCrossingInspector(cr) {
    const passedCount = state.network.links.filter((l) => l.barrierCrossedBy === cr.id).length;
    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">🌉 ${escHtml(cr.label || cr.id)}</span>
        <span class="insp-type">${t('typeCrossing')}</span>
      </div>
      <div class="insp-section">
        <div class="insp-section-title">${t('properties')}</div>
        <div class="field-row"><label>${t('label')}</label><input type="text" id="inspCrLabel" value="${escHtml(cr.label || cr.id)}" /></div>
        <div class="field-row"><label>${t('crossingWidthLbl')}</label><input type="number" id="inspCrWidth" min="12" max="120" step="4" value="${cr.width || 28}" /></div>
        <div class="results-card">
          <div class="res-row"><span>${t('crossedPipesCount')}</span><strong>${passedCount}</strong></div>
        </div>
        <div style="font-size:11px;color:#15803d;line-height:1.45;margin-top:6px">${escHtml(t('hintCrossingInfo'))}</div>
      </div>
      <button class="btn-danger-outline" id="deleteSelBtn">${t('deleteBtn')} (${t('typeCrossing')})</button>
    `;
    const lblEl = inspector.querySelector('#inspCrLabel');
    const wEl = inspector.querySelector('#inspCrWidth');
    if (lblEl) lblEl.addEventListener('change', (e) => { pushHistory(); cr.label = e.target.value.trim() || cr.id; renderAll(); });
    if (wEl) wEl.addEventListener('change', (e) => { pushHistory(); cr.width = Math.max(12, Number(e.target.value) || 28); if (window.WaterLiteCpheeo) window.WaterLiteCpheeo.syncNetworkBarriers(state.network); invalidateResults(); renderAll(); });
    inspector.querySelector('#deleteSelBtn').addEventListener('click', () => deleteElement({ kind: 'crossing', id: cr.id }));
  }

  function renderNetworkInspector() {
    const net = state.network;
    const jCount = net.nodes.filter((n) => n.type === 'junction').length;
    const sCount = net.nodes.length - jCount;
    const pCount = net.links.filter((l) => l.type === 'pipe').length;
    const uvCount = net.links.length - pCount;
    const sum = state.results && state.results.ok ? state.results.summary : null;
    const isSewer = state.simMode === 'sewer' || Boolean(state.results && state.results.isSewer);

    inspector.innerHTML = `
      <div class="insp-header">
        <span class="insp-title">${t('networkOverview')}</span>
        <span class="insp-type">${isSewer ? 'MANNING' : net.settings.formula}${state.simMode === 'eps' ? ' • EPS' : isSewer ? ' • SEWER' : ''}</span>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">${t('junctions')}</div><div class="kpi-val">${jCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">${t('sources')}</div><div class="kpi-val">${sCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">${t('pipesCount')}</div><div class="kpi-val">${pCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">${t('pumpsValves')}</div><div class="kpi-val">${uvCount}</div></div>
      </div>

      ${sum && isSewer ? `
        <div class="insp-section">
          <div class="insp-section-title">${t('sewerSummaryTitle')}</div>
          <div class="results-card">
            <div class="res-row"><span>${t('sewerInflow')}</span><strong>${fmt(sum.totalDemandLps, 2)} L/s (${fmt(sum.totalDemandLps * 0.0864, 2)} MLD)</strong></div>
            <div class="res-row"><span>${t('sewerOutfall')}</span><strong>${fmt(sum.totalSupplyLps, 2)} L/s</strong></div>
            <div class="res-row"><span>${t('sewerMaxFill')}</span><strong>${fmt(sum.maxFillRatio ?? sum.maxPressure, 2)}</strong></div>
            <div class="res-row"><span>${t('maxVelocity')}</span><strong>${fmt(sum.maxVelocity, 2)} m/s</strong></div>
            <div class="res-row"><span>${t('sewerMinCover')}</span><strong>${fmt(sum.minPressure, 2)} m</strong></div>
          </div>
        </div>
      ` : sum ? `
        <div class="insp-section">
          <div class="insp-section-title">${t('hydraulicSummary')} ${state.simMode === 'eps' ? `(${fmtHour(state.epsHour)})` : ''}</div>
          <div class="results-card">
            <div class="res-row"><span>${t('totalDemand')}</span><strong>${fmt(sum.totalDemandLps, 2)} L/s (${fmt(sum.totalDemandLps * 0.0864, 2)} MLD)</strong></div>
            <div class="res-row"><span>${t('totalSupply')}</span><strong>${fmt(sum.totalSupplyLps, 2)} L/s</strong></div>
            <div class="res-row"><span>${t('minPressure')}</span><strong>${fmt(sum.minPressure, 2)} m</strong></div>
            <div class="res-row"><span>${t('maxPressure')}</span><strong>${fmt(sum.maxPressure, 2)} m</strong></div>
            <div class="res-row"><span>${t('maxVelocity')}</span><strong>${fmt(sum.maxVelocity, 2)} m/s</strong></div>
            ${sum.totalPumpPowerKw > 0 ? `<div class="res-row"><span>${t('pumpPower')}</span><strong>${fmt(sum.totalPumpPowerKw, 2)} kW</strong></div>` : ''}
          </div>
        </div>
      ` : ''}

      <div class="insp-section">
        <div class="insp-section-title">${t('bulkDemandTitle')}</div>
        <div class="field-row">
          <label>${t('bulkDemandMode')}</label>
          <select id="inspBulkDemMode">
            <option value="perNode">${t('bulkDemPerNode')}</option>
            <option value="totalMld">${t('bulkDemTotalMld')}</option>
            <option value="totalLps">${t('bulkDemTotalLps')}</option>
          </select>
        </div>
        <div class="field-row">
          <label>${t('bulkDemValue')}</label>
          <input type="number" step="0.01" min="0" id="inspBulkDemVal" value="0.02" />
        </div>
        <label class="check-pill" style="font-size:11px;margin:2px 0 4px">
          <input type="checkbox" id="inspBulkDemConnOnly" />
          <span>${t('bulkDemConnOnly')}</span>
        </label>
        <div id="inspBulkDemPreview" style="font-size:10.5px;color:#0369a1;font-family:var(--mono);margin-bottom:4px"></div>
        <button type="button" class="btn-primary" id="inspApplyBulkDemBtn" style="width:100%;justify-content:center">${t('applyBulkDemand')}</button>
        ${!isSewer ? `<button type="button" class="btn-ghost" id="inspAutoSizeBtn" style="width:100%;margin-top:4px;justify-content:center">⚙ ${t('autoSizeBtn')}</button>` : ''}
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('designSettings')}</div>
        ${isSewer ? `
          <div class="field-row"><label>${t('sewerPeakFactor')}</label><input type="number" step="0.1" min="0.1" id="setSewerPf" value="${net.settings.sewerPeakFactor ?? 1.0}" /></div>
          <div class="field-row"><label>${t('sewerMinVel')}</label><input type="number" step="0.05" min="0.1" id="setSewerMinV" value="${net.settings.minSelfCleanVel ?? 0.6}" /></div>
          <div class="field-row"><label>${t('sewerMaxFillLimit')}</label><input type="number" step="0.05" min="0.5" max="1.0" id="setSewerMaxFill" value="${net.settings.maxFillRatio ?? 0.8}" /></div>
        ` : `
          <div class="field-row"><label>${t('minPressLabel')}</label><input type="number" step="1" id="setMinP" value="${net.settings.minPressure ?? 15}" /></div>
          <div class="field-row"><label>${t('maxVelLabel')}</label><input type="number" step="0.1" id="setMaxV" value="${net.settings.maxVelocity ?? 2.5}" /></div>
        `}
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

    const setMinPEl = inspector.querySelector('#setMinP');
    if (setMinPEl) setMinPEl.addEventListener('change', (e) => {
      net.settings.minPressure = parseFloat(e.target.value) || 15;
      if (state.results) runSimulation(); else renderAll();
    });
    const setMaxVEl = inspector.querySelector('#setMaxV');
    if (setMaxVEl) setMaxVEl.addEventListener('change', (e) => {
      net.settings.maxVelocity = parseFloat(e.target.value) || 2.5;
      if (state.results) runSimulation(); else renderAll();
    });
    const setSewerPfEl = inspector.querySelector('#setSewerPf');
    if (setSewerPfEl) setSewerPfEl.addEventListener('change', (e) => {
      net.settings.sewerPeakFactor = Math.max(0.1, parseFloat(e.target.value) || 1.0);
      if (state.results) runSimulation(); else renderAll();
    });
    const setSewerMinVEl = inspector.querySelector('#setSewerMinV');
    if (setSewerMinVEl) setSewerMinVEl.addEventListener('change', (e) => {
      net.settings.minSelfCleanVel = Math.max(0.1, parseFloat(e.target.value) || 0.6);
      if (state.results) runSimulation(); else renderAll();
    });
    const setSewerMaxFillEl = inspector.querySelector('#setSewerMaxFill');
    if (setSewerMaxFillEl) setSewerMaxFillEl.addEventListener('change', (e) => {
      net.settings.maxFillRatio = Math.max(0.5, Math.min(1.0, parseFloat(e.target.value) || 0.8));
      if (state.results) runSimulation(); else renderAll();
    });
    inspector.querySelector('#setGridM').addEventListener('change', (e) => {
      net.settings.gridMeters = Math.max(5, parseFloat(e.target.value) || 50);
    });
    const inspAutoSizeEl = inspector.querySelector('#inspAutoSizeBtn');
    if (inspAutoSizeEl) inspAutoSizeEl.addEventListener('click', openAutoSizeModal);

    const bulkModeEl = inspector.querySelector('#inspBulkDemMode');
    const bulkValEl = inspector.querySelector('#inspBulkDemVal');
    const bulkConnEl = inspector.querySelector('#inspBulkDemConnOnly');
    const bulkPrevEl = inspector.querySelector('#inspBulkDemPreview');
    const updateInspBulkPreview = () => {
      const info = computeBulkDemandTargets(bulkModeEl.value, parseFloat(bulkValEl.value), bulkConnEl.checked);
      if (info.count === 0) {
        bulkPrevEl.textContent = '0 junctions';
      } else {
        bulkPrevEl.textContent = `${info.count.toLocaleString()} J × ${info.perNode.toFixed(4)} L/s = ${info.totalLps.toFixed(2)} L/s (${(info.totalLps * 0.0864).toFixed(2)} MLD)`;
      }
    };
    bulkModeEl.addEventListener('change', () => {
      if (bulkModeEl.value === 'totalMld') bulkValEl.value = '5';
      else if (bulkModeEl.value === 'totalLps') bulkValEl.value = '50';
      else bulkValEl.value = '0.02';
      updateInspBulkPreview();
    });
    bulkValEl.addEventListener('input', updateInspBulkPreview);
    bulkConnEl.addEventListener('change', updateInspBulkPreview);
    updateInspBulkPreview();
    inspector.querySelector('#inspApplyBulkDemBtn').addEventListener('click', () => {
      applyBulkDemandToNetwork(bulkModeEl.value, parseFloat(bulkValEl.value), bulkConnEl.checked, true);
    });
  }

  function computeBulkDemandTargets(mode, rawVal, connectedOnly) {
    const val = Math.max(0, Number.isNaN(rawVal) ? 0 : rawVal);
    const allJ = (state.network ? state.network.nodes : []).filter((n) => n.type === 'junction');
    let targets = allJ;
    if (connectedOnly && state.results && state.results.ok) {
      const conn = allJ.filter((n) => state.results.nodeResults[n.id] && state.results.nodeResults[n.id].connected);
      if (conn.length > 0) targets = conn;
    }
    const count = targets.length;
    if (count === 0) return { targets, count: 0, perNode: 0, totalLps: 0 };
    let perNode = val;
    if (mode === 'totalMld') perNode = (val * (1000000 / 86400)) / count;
    else if (mode === 'totalLps') perNode = val / count;
    return { targets, count, perNode, totalLps: perNode * count };
  }

  function applyBulkDemandToNetwork(mode, rawVal, connectedOnly, autoSolve = true) {
    if (!state.network || mode === 'keep') return false;
    const info = computeBulkDemandTargets(mode, rawVal, connectedOnly);
    if (info.count === 0) return false;
    pushHistory();
    const rounded = Number(info.perNode.toFixed(5));
    const targetIds = new Set(info.targets.map((n) => n.id));
    state.network.nodes.forEach((n) => {
      if (n.type !== 'junction') return;
      if (targetIds.has(n.id)) n.demand = rounded;
      else if (connectedOnly) n.demand = 0;
    });
    if (autoSolve) runSimulation();
    else renderAll();
    return true;
  }

  function renderNodeInspector(node) {
    const res = state.results && state.results.ok ? state.results.nodeResults[node.id] : null;
    const typeLabel = node.type === 'reservoir' ? t('typeReservoir') : node.type === 'tank' ? t('typeTank') : t('typeJunction');

    const isSewer = state.simMode === 'sewer' || Boolean(res && res.isSewer);
    let extraFields = '';
    if (isSewer || (node.il !== null && node.il !== undefined)) {
      const effIl = node.il !== null && node.il !== undefined ? node.il : (res && res.il !== undefined ? res.il : Number(node.elevation || 0) - 1.5);
      extraFields += `<div class="field-row"><label>${t('dxfInvertLevel')} (m)</label><input type="number" step="0.05" data-prop="il" value="${fmt(effIl, 2)}" /></div>`;
    }
    if (node.type === 'junction') {
      extraFields += `<div class="field-row"><label>${isSewer ? t('localInflow') : t('baseDemand')}</label><input type="number" step="0.5" data-prop="demand" value="${node.demand ?? 0}" /></div>`;
    } else if (node.type === 'reservoir') {
      extraFields += `<div class="field-row"><label>${t('totalHead')}</label><input type="number" step="0.5" data-prop="head" value="${node.head ?? node.elevation ?? 100}" /></div>`;
    } else if (node.type === 'tank') {
      extraFields += `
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
        <span class="insp-title">${escHtml(node.label)}</span>
        <span class="insp-type">${escHtml(typeLabel)}</span>
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('properties')}</div>
        <div class="field-row"><label>${t('label')}</label><input type="text" data-prop="label" value="${escHtml(node.label)}" /></div>
        <div class="field-row"><label>${t('elevation')}</label><input type="number" step="0.5" data-prop="elevation" value="${node.elevation ?? 0}" /></div>
        ${extraFields}
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('computedResults')} ${state.simMode === 'eps' ? `(${fmtHour(state.epsHour)})` : ''}</div>
        ${res && res.connected && res.isSewer ? `
          <div class="results-card">
            <div class="res-row"><span>${t('dxfInvertLevel')}</span><strong>${fmt(res.il, 2)} m</strong></div>
            <div class="res-row"><span>${t('dxfDepth')}</span><strong>${fmt(res.depth, 2)} m</strong></div>
            <div class="res-row"><span>${t('soilCover')}</span><strong>${fmt(res.cover, 2)} m</strong></div>
            <div class="res-row"><span>${t('cumFlow')}</span><strong>${fmt(res.demand, 2)} L/s</strong></div>
            <div class="res-row"><span>${t('status')}</span><span class="tag ${res.status}">${res.status.toUpperCase()}</span></div>
          </div>
        ` : res && res.connected ? `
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

    const isSewer = state.simMode === 'sewer' || Boolean(res && res.isSewer);
    let propFields = '';
    if (link.type === 'pipe') {
      propFields = `
        <div class="field-row"><label>${t('lengthM')}</label><input type="number" step="10" min="1" data-prop="length" value="${link.length}" /></div>
        <div class="field-row"><label>${t('diameterMm')}</label><input type="number" step="10" min="10" data-prop="diameter" value="${link.diameter}" /></div>
        <div class="field-row"><label>${t('pipeMaterial')}</label><input type="text" list="pipeMaterialList" data-prop="material" value="${link.material || ''}" placeholder="DI / HDPE / RCC" /></div>
        ${isSewer
          ? `<div class="field-row"><label>${t('manningN')}</label><input type="number" step="0.001" min="0.008" max="0.030" data-prop="manningN" value="${link.manningN ?? (res && res.manningN ? res.manningN : 0.013)}" /></div>`
          : formula === 'HW'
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
        <span class="insp-title">${escHtml(link.label)}</span>
        <span class="insp-type ${link.type === 'valve' ? 'valve' : ''}">${escHtml(typeLabel)}</span>
      </div>

      <div class="insp-section">
        <div class="insp-section-title">${t('properties')} (${escHtml(nFrom ? nFrom.label : '?')} → ${escHtml(nTo ? nTo.label : '?')})</div>
        <div class="field-row"><label>${t('label')}</label><input type="text" data-prop="label" value="${escHtml(link.label)}" /></div>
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
            ${link.type === 'pipe' && res.isSewer ? `
              <div class="res-row"><span>${t('qFull')}</span><strong>${fmt(res.qFullLps, 2)} L/s</strong></div>
              <div class="res-row"><span>${t('fillRatio')}</span><strong>${fmt(res.depthRatio, 2)}</strong></div>
              <div class="res-row"><span>${t('actualDepth')}</span><strong>${fmt(res.depthMm, 1)} mm</strong></div>
              <div class="res-row"><span>${t('velocity')}</span><strong>${fmt(res.velocity, 2)} m/s</strong></div>
              <div class="res-row"><span>${t('dxfSlope')}</span><strong>${escHtml(res.slopeRatio || '—')}</strong></div>
              <div class="res-row"><span>${t('shearStress')}</span><strong>${fmt(res.shearPa, 2)} Pa</strong></div>
            ` : link.type === 'pipe' ? `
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

  // --- Bottom FlexTable Drawer (Interactive Junction Table, Pipe Table, Assets & Alerts) ---
  function zoomToElement(kind, id) {
    const rect = canvasWrap.getBoundingClientRect();
    let tx = null, ty = null;
    if (kind === 'node') {
      const n = getNode(id);
      if (n) { tx = n.x; ty = n.y; }
    } else {
      const l = getLink(id);
      if (l) {
        const a = getNode(l.from), b = getNode(l.to);
        if (a && b) {
          const mid = getPolylineMidAndAngle(getLinkPoints(l, a, b));
          tx = mid.x; ty = mid.y;
        }
      }
    }
    if (tx === null) return;
    if (state.view.zoom < 0.8) state.view.zoom = Math.min(Math.max(state.view.zoom * 3, 1.0), 4.0);
    state.view.x = rect.width / 2 - tx * state.view.zoom;
    state.view.y = rect.height / 2 - ty * state.view.zoom;
    zoomLabel.textContent = Math.round(state.view.zoom * 100) + '%';
    renderCanvas();
  }

  function openDrawer(tab) {
    if (tab) {
      if (state.drawerTab !== tab) state.tableSort = { col: null, dir: 1 };
      state.drawerTab = tab;
    }
    resultsDrawer.classList.remove('collapsed');
    toggleDrawerBtn.textContent = '▼';
    document.querySelectorAll('.drawer-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.drawerTab);
    });
    const showTools = state.drawerTab === 'nodes' || state.drawerTab === 'links' || state.drawerTab === 'assets';
    tableSearchInput.classList.toggle('hidden', !showTools);
    tableExportCsvBtn.classList.toggle('hidden', !showTools);
    tableSearchInput.placeholder = t('searchTable');
    renderDrawer();
    setTimeout(resizeCanvas, 170);
  }

  function toggleDrawer() {
    const collapsed = resultsDrawer.classList.toggle('collapsed');
    if (collapsed) resultsDrawer.classList.remove('maximized');
    toggleDrawerBtn.textContent = collapsed ? '▲' : '▼';
    tableSearchInput.classList.toggle('hidden', collapsed || state.drawerTab === 'alerts');
    tableExportCsvBtn.classList.toggle('hidden', collapsed || state.drawerTab === 'alerts');
    if (!collapsed) renderDrawer();
    setTimeout(resizeCanvas, 170);
  }

  // Modular Virtual-Scroll FlexTables (smooth 50,000-row editing, search, sort & CSV export)
  const virtualTables = window.WaterLiteTables.createVirtualFlexTableController({
    drawerBody,
    state,
    t,
    getNode,
    getLink,
    pushHistory,
    runSimulation,
    renderAll,
    zoomToElement,
    exportFullCsv: () => exportCsv()
  });

  function renderDrawer() {
    virtualTables.render();
  }

  function exportActiveTableCsv() {
    virtualTables.exportActiveTableCsv();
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
    clearPendingDrawings();
    document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    canvas.style.cursor = tool === 'select' ? 'default' : tool === 'delete' ? 'not-allowed' : 'crosshair';

    if (tool === 'pipe') showHint(t('hintPipe'), true);
    else if (tool === 'pump') showHint(t('hintPump'), true);
    else if (tool === 'valve') showHint(t('hintValve'), true);
    else if (tool === 'barrier') showHint(t('hintBarrier'), true);
    else if (tool === 'zonePoly') showHint(t('hintZonePoly'), true);
    else if (tool === 'crossing') showHint(t('hintCrossing'), true);
    else if (tool === 'junction' || tool === 'reservoir' || tool === 'tank') showHint(t('hintPlaceNode'), true);
    else if (tool === 'delete') showHint(t('hintDelete'), true);
    else showHint('');
    renderCanvas();
  }

  // --- Canvas Mouse Events ---
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('dblclick', (e) => {
    if (!state.network) return;
    if (state.tool === 'barrier' && state.pendingBarrierPts.length >= 2) {
      e.preventDefault();
      finishBarrierDrawing();
    } else if (state.tool === 'zonePoly' && state.pendingZonePts.length >= 3) {
      e.preventDefault();
      finishZonePolyDrawing();
    }
  });

  canvas.addEventListener('mousedown', (e) => {
    if (!state.network) return;
    const rect = canvas.getBoundingClientRect();
    const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    state.mouseWorld = w;

    // Right-click finishes active Barrier Line / Zone Polygon, or cancels active Pipe/Crossing
    if (e.button === 2) {
      if (state.tool === 'barrier' && state.pendingBarrierPts.length >= 2) {
        finishBarrierDrawing();
        return;
      }
      if (state.tool === 'zonePoly' && state.pendingZonePts.length >= 3) {
        finishZonePolyDrawing();
        return;
      }
      if (state.pendingLinkFrom || state.pendingBarrierPts.length || state.pendingZonePts.length || state.pendingCrossingStart) {
        clearPendingDrawings();
        setTool(state.tool);
        return;
      }
    }

    if (e.button === 1 || e.button === 2) {
      state.isPanning = true;
      state.panStart = { x: e.clientX - state.view.x, y: e.clientY - state.view.y };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;

    // Interactive Barrier Line Tool (click vertices; double-click / Enter / Right-click to finish)
    if (state.tool === 'barrier') {
      const pt = { x: snap(w.x), y: snap(w.y) };
      const last = state.pendingBarrierPts[state.pendingBarrierPts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 2) {
        state.pendingBarrierPts.push(pt);
      }
      showHint(`${t('hintBarrier')} (${state.pendingBarrierPts.length} pts)`, true);
      renderCanvas();
      return;
    }

    // Interactive Zone Polygon ("घेरा") Tool (click vertices; click near start or dblclick/Enter/Right-click to close)
    if (state.tool === 'zonePoly') {
      const pt = { x: snap(w.x), y: snap(w.y) };
      if (state.pendingZonePts.length >= 3) {
        const first = state.pendingZonePts[0];
        if (Math.hypot(w.x - first.x, w.y - first.y) <= 15 / state.view.zoom) {
          finishZonePolyDrawing();
          return;
        }
      }
      const last = state.pendingZonePts[state.pendingZonePts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 2) {
        state.pendingZonePts.push(pt);
      }
      showHint(`${t('hintZonePoly')} (${state.pendingZonePts.length} pts)`, true);
      renderCanvas();
      return;
    }

    // Interactive Pipe Crossing Tool (click-click OR drag across Barrier Line!)
    if (state.tool === 'crossing') {
      const pt = { x: snap(w.x), y: snap(w.y) };
      if (!state.pendingCrossingStart) {
        state.pendingCrossingStart = pt;
        state.crossingDragging = true;
        showHint(t('hintCrossingEnd'), true);
        renderCanvas();
      } else {
        finishCrossingDrawing(pt);
      }
      return;
    }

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
          const created = addLink(state.tool, state.pendingLinkFrom, endNode.id);
          if (!created) return; // Blocked by Barrier Line — let user adjust or draw Crossing Gate!
          // Connecting to an existing node finishes the chain cleanly
          state.pendingLinkFrom = null;
          setTool(state.tool);
        } else {
          // Check Barrier Line BEFORE auto-creating the new Junction so no stray node is left if blocked!
          const startNode = getNode(state.pendingLinkFrom);
          ensureZoningLayers();
          if (startNode && window.WaterLiteCpheeo && state.network.barriers.length > 0) {
            const ev = window.WaterLiteCpheeo.evaluateSegmentAgainstBarriers(
              [{ x: startNode.x, y: startNode.y }, { x: snap(w.x), y: snap(w.y) }],
              state.network.barriers,
              state.network.crossings,
              24
            );
            if (ev.blocked) {
              showHint(t('hintBarrierBlocked'), false);
              renderCanvas();
              return;
            }
          }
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
      markNetworkMutated(false);
      renderCanvas();
      return;
    }

    if (e.target === canvas) {
      updateGeoStatusBadge(w.x, w.y);
      const hit = hitTest(w.x, w.y);
      const changed = (!hit && state.hovered) || (hit && !state.hovered) || (hit && state.hovered && (hit.id !== state.hovered.id || hit.kind !== state.hovered.kind));
      const hasPending = Boolean(state.pendingLinkFrom || state.pendingBarrierPts.length || state.pendingZonePts.length || state.pendingCrossingStart);
      if (changed || hasPending) { state.hovered = hit; renderCanvas(); }
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (state.isPanning) {
      state.isPanning = false;
      canvas.style.cursor = state.tool === 'select' ? 'default' : 'crosshair';
    }
    if (state.crossingDragging && state.pendingCrossingStart && state.tool === 'crossing') {
      state.crossingDragging = false;
      const rect = canvasWrap.getBoundingClientRect();
      const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const dragPx = Math.hypot(w.x - state.pendingCrossingStart.x, w.y - state.pendingCrossingStart.y) * state.view.zoom;
      if (dragPx >= 14) {
        finishCrossingDrawing({ x: snap(w.x), y: snap(w.y) });
      }
    }
    if (state.draggingNode) {
      if (state.dragMoved) {
        if (window.WaterLiteCpheeo && state.network && (state.network.barriers || []).length > 0) {
          window.WaterLiteCpheeo.syncNetworkBarriers(state.network);
        }
        markNetworkMutated(true);
      }
      state.draggingNode = null;
      state.dragMoved = false;
    }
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

  // --- Georeferencing Modal Controller ---
  function populateGeoNodeDropdowns() {
    const nodes = (state.network && state.network.nodes) || [];
    const slice = nodes.slice(0, 200);
    const nodeOpts = slice.map((n) => `<option value="${n.id}">${n.label} (${n.type})</option>`).join('');
    document.getElementById('geoAnchorNode').innerHTML = `<option value="__center__">${t('geoCenter')}</option>` + nodeOpts;
    document.getElementById('geoCp1Node').innerHTML = nodeOpts;
    document.getElementById('geoCp2Node').innerHTML = nodeOpts;
    if (slice.length >= 2) {
      document.getElementById('geoCp1Node').value = slice[0].id;
      document.getElementById('geoCp2Node').value = slice[slice.length - 1].id;
    }
  }

  function switchGeoTab(tab) {
    state.geoTab = tab;
    document.querySelectorAll('.geo-tab').forEach((b) => b.classList.toggle('active', b.dataset.geotab === tab));
    document.getElementById('geoPaneUtm').classList.toggle('hidden', tab !== 'utm');
    document.getElementById('geoPaneAnchor').classList.toggle('hidden', tab !== 'anchor');
    document.getElementById('geoPaneTwoPt').classList.toggle('hidden', tab !== 'twopoint');
    updateGeoPreviewInfo();
  }

  function buildGeoFromModal() {
    const Geo = window.WaterLiteGeo;
    const prev = ensureGeo();
    if (state.geoTab === 'utm') {
      const customZ = parseInt(document.getElementById('geoUtmCustom').value, 10);
      const zone = (customZ >= 1 && customZ <= 60) ? customZ : (parseInt(document.getElementById('geoUtmZone').value, 10) || 44);
      const hemi = document.getElementById('geoUtmHemi').value || 'N';
      return Object.assign({}, prev, {
        enabled: true,
        mode: 'utm',
        zone,
        hemi,
        shiftEasting: parseFloat(document.getElementById('geoShiftE').value) || 0,
        shiftNorthing: parseFloat(document.getElementById('geoShiftN').value) || 0,
        rotationDeg: parseFloat(document.getElementById('geoUtmRot').value) || 0
      });
    }
    if (state.geoTab === 'anchor') {
      const nId = document.getElementById('geoAnchorNode').value;
      const nd = nId === '__center__' ? null : getNode(nId);
      const nodes = state.network.nodes || [];
      const cx = nd ? nd.x : (nodes.length ? nodes.reduce((s, n) => s + n.x, 0) / nodes.length : 400);
      const cy = nd ? nd.y : (nodes.length ? nodes.reduce((s, n) => s + n.y, 0) / nodes.length : 250);
      const lat = parseFloat(document.getElementById('geoAnchorLat').value) || 25.3176;
      const lng = parseFloat(document.getElementById('geoAnchorLng').value) || 82.9739;
      const gridM = Math.max(1, parseFloat(document.getElementById('geoAnchorGridM').value) || 50);
      return {
        enabled: true,
        mode: 'anchor',
        anchorLat: lat,
        anchorLng: lng,
        canvasOriginX: cx,
        canvasOriginY: cy,
        metersPerCanvasPx: gridM / GRID_PX,
        rotationDeg: parseFloat(document.getElementById('geoAnchorRot').value) || 0,
        zone: Math.floor((lng + 180) / 6) + 1,
        hemi: lat >= 0 ? 'N' : 'S',
        shiftEasting: 0,
        shiftNorthing: 0
      };
    }
    // 2-Point Helmert Control Point Calibration
    const n1 = getNode(document.getElementById('geoCp1Node').value);
    const n2 = getNode(document.getElementById('geoCp2Node').value);
    const lat1 = parseFloat(document.getElementById('geoCp1Lat').value);
    const lng1 = parseFloat(document.getElementById('geoCp1Lng').value);
    const lat2 = parseFloat(document.getElementById('geoCp2Lat').value);
    const lng2 = parseFloat(document.getElementById('geoCp2Lng').value);
    if (!n1 || !n2 || n1.id === n2.id || [lat1, lng1, lat2, lng2].some((v) => Number.isNaN(v))) return null;
    return Geo.buildTwoPointGeo(n1.x, n1.y, lat1, lng1, n2.x, n2.y, lat2, lng2);
  }

  function updateGeoPreviewInfo() {
    const g = buildGeoFromModal();
    if (!g || !window.WaterLiteGeo) {
      geoSummaryInfo.textContent = 'Enter two distinct nodes and valid Lat/Lng coordinates to calibrate.';
      return;
    }
    const nodes = state.network.nodes || [];
    const cx = nodes.length ? nodes.reduce((s, n) => s + n.x, 0) / nodes.length : 400;
    const cy = nodes.length ? nodes.reduce((s, n) => s + n.y, 0) / nodes.length : 250;
    const ctr = window.WaterLiteGeo.canvasToGeo(cx, cy, g);
    geoSummaryInfo.textContent = ctr
      ? `Center: ${ctr.lat.toFixed(6)}°N, ${ctr.lng.toFixed(6)}°E  |  UTM ${g.zone}${g.hemi} (E=${ctr.worldX.toFixed(1)}, N=${ctr.worldY.toFixed(1)})  |  Rot=${(g.rotationDeg || 0).toFixed(2)}°`
      : 'Ready';
  }

  function openGeoModal() {
    if (!state.network || !window.WaterLiteGeo) return;
    const geo = ensureGeo();
    populateGeoNodeDropdowns();

    document.getElementById('geoUtmZone').value = String([42, 43, 44, 45, 46].includes(geo.zone) ? geo.zone : 44);
    document.getElementById('geoUtmCustom').value = [42, 43, 44, 45, 46].includes(geo.zone) ? '' : String(geo.zone || '');
    document.getElementById('geoUtmHemi').value = geo.hemi || 'N';
    document.getElementById('geoShiftE').value = geo.shiftEasting || 0;
    document.getElementById('geoShiftN').value = geo.shiftNorthing || 0;
    document.getElementById('geoUtmRot').value = geo.rotationDeg || 0;

    // Pre-fill 1-Point & 2-Point with current georeferenced coordinates
    const nodes = state.network.nodes || [];
    const cx = nodes.length ? nodes.reduce((s, n) => s + n.x, 0) / nodes.length : 400;
    const cy = nodes.length ? nodes.reduce((s, n) => s + n.y, 0) / nodes.length : 250;
    const ctr = window.WaterLiteGeo.canvasToGeo(cx, cy, geo);
    if (ctr) {
      document.getElementById('geoAnchorLat').value = ctr.lat.toFixed(6);
      document.getElementById('geoAnchorLng').value = ctr.lng.toFixed(6);
    }
    document.getElementById('geoAnchorGridM').value = Math.round((geo.metersPerCanvasPx || 1.25) * GRID_PX);
    document.getElementById('geoAnchorRot').value = (geo.rotationDeg || 0).toFixed(2);

    if (nodes.length >= 2) {
      const g1 = window.WaterLiteGeo.canvasToGeo(nodes[0].x, nodes[0].y, geo);
      const g2 = window.WaterLiteGeo.canvasToGeo(nodes[nodes.length - 1].x, nodes[nodes.length - 1].y, geo);
      if (g1 && g2) {
        document.getElementById('geoCp1Lat').value = g1.lat.toFixed(6);
        document.getElementById('geoCp1Lng').value = g1.lng.toFixed(6);
        document.getElementById('geoCp2Lat').value = g2.lat.toFixed(6);
        document.getElementById('geoCp2Lng').value = g2.lng.toFixed(6);
      }
    }

    switchGeoTab(geo.mode === 'utm' ? 'utm' : geo.mode === 'twopoint' ? 'twopoint' : 'anchor');
    geoModal.classList.remove('hidden');
  }

  function closeGeoModal() { geoModal.classList.add('hidden'); }

  function applyGeoModal(enableSat = false) {
    const g = buildGeoFromModal();
    if (!g) {
      alert('Please check your Georeference coordinates (two distinct points with valid Lat/Lng).');
      return;
    }
    state.network.geo = g;
    if (enableSat && (!state.display.bgMap || state.display.bgMap === 'none')) {
      state.display.bgMap = 'gmap_hybrid';
      bgMapSelect.value = 'gmap_hybrid';
      bgMapOpacity.classList.remove('hidden');
    }
    closeGeoModal();
    renderAll();
    updateGeoStatusBadge(state.mouseWorld.x, state.mouseWorld.y);
  }

  // --- Export AutoCAD DXF & Google Earth KML ---
  function exportDxfFile() {
    if (!state.network || !window.WaterLiteExport) return;
    const dxf = window.WaterLiteExport.exportToDXF(state.network, state.results, ensureGeo());
    const blob = new Blob([dxf], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.network.name || 'waterlite-network').toLowerCase().replace(/\s+/g, '-')}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportKmlFile() {
    if (!state.network || !window.WaterLiteExport) return;
    const kml = window.WaterLiteExport.exportToKML(state.network, state.results, ensureGeo());
    const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.network.name || 'waterlite-network').toLowerCase().replace(/\s+/g, '-')}.kml`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // --- Offline Map Downloader, .wlmap Pack & PNG Snapshot Controller ---
  function getSelectedOfflineBasemap() {
    const checked = offlineMapModal.querySelector('input[name="offlineBasemap"]:checked');
    return checked ? checked.value : (state.display.bgMap !== 'none' ? state.display.bgMap : 'esri_sat');
  }

  function getOfflineDownloadSpec() {
    const bmId = getSelectedOfflineBasemap();
    const bm = window.WaterLiteGeo && window.WaterLiteGeo.BASEMAPS[bmId];
    const area = document.getElementById('offlineAreaSelect').value || 'view';
    const depth = parseInt(document.getElementById('offlineZoomDepth').value, 10) || 0;
    const rect = canvasWrap.getBoundingClientRect();
    const viewInfo = getCurrentViewMercatorInfo(rect.width || 1000, rect.height || 600);
    const bounds = area === 'network' ? (getNetworkMercatorBounds() || viewInfo) : viewInfo;
    if (!bounds || !bm) return null;
    const baseZ = Math.max(10, Math.min(bm.maxZoom || 19, viewInfo ? viewInfo.rawZ : 15));
    const minZ = Math.max(2, Math.min(baseZ, (bm.maxZoom || 19) - depth));
    const maxZ = Math.min(bm.maxZoom || 19, minZ + depth);
    return { bmId, bm, bounds, minZ, maxZ };
  }

  function refreshOfflineEstimate() {
    if (!window.WaterLiteOfflineMap) return;
    const spec = getOfflineDownloadSpec();
    const box = document.getElementById('offlineEstimateBox');
    if (!spec) {
      box.textContent = 'Georeference a network first to estimate offline tiles.';
      return;
    }
    const est = window.WaterLiteOfflineMap.estimateTileBatch(spec.bmId, spec.bounds, spec.minZ, spec.maxZ);
    const warn = est.capped ? ` (capped to first ${est.maxAllowed} tiles — zoom in closer)` : '';
    box.textContent = `${spec.bm.name}  |  Zoom ${spec.minZ}–${spec.maxZ}  |  ${est.count.toLocaleString()} tiles (~${est.estMb.toFixed(1)} MB)${warn}`;
  }

  function refreshOfflineCacheStats() {
    const statsEl = document.getElementById('offlineCacheStats');
    if (!window.WaterLiteOfflineMap || !window.WaterLiteOfflineMap.isIndexedDBAvailable()) {
      statsEl.textContent = 'Offline IndexedDB storage is unavailable in this environment.';
      return;
    }
    window.WaterLiteOfflineMap.getCacheStats().then((st) => {
      const mb = (st.totalBytes / (1024 * 1024)).toFixed(2);
      const bmParts = Object.entries(st.byBasemap)
        .map(([k, v]) => `${k}: ${v.count}`)
        .join(', ');
      statsEl.textContent = `Offline Cache: ${st.count.toLocaleString()} tiles (${mb} MB)${bmParts ? '  [' + bmParts + ']' : ''}`;
    });
  }

  function openOfflineMapModal() {
    if (!state.network) return;
    ensureGeo();
    if (state.display.bgMap && state.display.bgMap !== 'none') {
      const radio = offlineMapModal.querySelector(`input[name="offlineBasemap"][value="${state.display.bgMap}"]`);
      if (radio) radio.checked = true;
    }
    document.getElementById('offlineOnlyChk').checked = Boolean(state.display.offlineOnly);
    document.getElementById('offlineAutoCacheChk').checked = Boolean(state.display.autoCacheTiles);
    refreshOfflineEstimate();
    refreshOfflineCacheStats();
    offlineMapModal.classList.remove('hidden');
  }

  function closeOfflineMapModal() {
    if (state.offlineAbort) { state.offlineAbort.abort(); state.offlineAbort = null; }
    offlineMapModal.classList.add('hidden');
  }

  async function startOfflineTileDownload() {
    if (!window.WaterLiteOfflineMap) return;
    const spec = getOfflineDownloadSpec();
    if (!spec) return;
    const tiles = window.WaterLiteOfflineMap.computeTileList(spec.bmId, spec.bounds, spec.minZ, spec.maxZ);
    if (tiles.length === 0) return;

    const progWrap = document.getElementById('offlineProgressWrap');
    const progBar = document.getElementById('offlineProgressBar');
    const progTxt = document.getElementById('offlineProgressText');
    const startBtn = document.getElementById('offlineStartBtn');
    const cancelBtn = document.getElementById('offlineCancelBtn');

    progWrap.classList.remove('hidden');
    progBar.style.width = '0%';
    progTxt.textContent = `0 / ${tiles.length} tiles...`;
    startBtn.disabled = true;
    cancelBtn.classList.remove('hidden');

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    state.offlineAbort = controller;

    // Auto-switch active map to the selected basemap so user immediately sees downloaded tiles
    state.display.bgMap = spec.bmId;
    bgMapSelect.value = spec.bmId;
    bgMapOpacity.classList.remove('hidden');

    const summary = await window.WaterLiteOfflineMap.downloadTiles(tiles, {
      concurrency: 6,
      signal: controller ? controller.signal : null,
      onProgress: (p) => {
        const pct = Math.round((p.done / Math.max(p.total, 1)) * 100);
        progBar.style.width = pct + '%';
        progTxt.textContent = `${p.done} / ${p.total} tiles (${pct}%) • New: ${p.downloaded}, Cached: ${p.skipped}, Failed: ${p.failed} • ${(p.bytes / (1024 * 1024)).toFixed(2)} MB`;
      }
    });

    state.offlineAbort = null;
    startBtn.disabled = false;
    cancelBtn.classList.add('hidden');

    // Clear in-memory cache so newly downloaded IndexedDB tiles load immediately
    tileCache.forEach((v) => { if (v.objUrl) URL.revokeObjectURL(v.objUrl); });
    tileCache.clear();
    refreshOfflineCacheStats();
    renderCanvas();
    updateGeoStatusBadge(state.mouseWorld.x, state.mouseWorld.y);

    if (summary.failed > 0 && summary.downloaded === 0 && summary.skipped === 0) {
      progTxt.textContent += ' — Tip: Use Esri Satellite/OSM or the WaterLite Desktop .exe for Google Maps CORS download.';
    }
  }

  function exportMapSnapshotPng(includeNetwork) {
    const rect = canvasWrap.getBoundingClientRect();
    const W = Math.max(Math.floor(rect.width), 300);
    const H = Math.max(Math.floor(rect.height), 200);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const off = document.createElement('canvas');
    off.width = Math.floor(W * dpr);
    off.height = Math.floor(H * dpr);
    const octx = off.getContext('2d');
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.fillStyle = '#f8fafc';
    octx.fillRect(0, 0, W, H);

    // Ensure selected basemap is active when exporting clean map without markings
    if (!includeNetwork && (!state.display.bgMap || state.display.bgMap === 'none')) {
      const selBm = getSelectedOfflineBasemap();
      state.display.bgMap = selBm;
      bgMapSelect.value = selBm;
      bgMapOpacity.classList.remove('hidden');
    }

    try {
      if (includeNetwork) {
        // Re-render current main canvas cleanly and copy to offscreen PNG canvas
        renderCanvas();
        octx.drawImage(canvas, 0, 0, W, H);
      } else {
        const drew = drawBasemapTiles(W, H, octx, 1.0);
        if (!drew) {
          alert('No map tiles loaded yet in the current view. Select a basemap or download offline tiles first.');
          return;
        }
      }
      const dataUrl = off.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      const base = (state.network.name || 'waterlite-map').toLowerCase().replace(/\s+/g, '-');
      a.download = `${base}-${includeNetwork ? 'with-markings' : 'clean-map'}.png`;
      a.click();
    } catch (err) {
      alert('PNG export blocked by browser CORS on online tiles. Tip: Download Offline Tiles first, use Esri Satellite / OSM, or run the WaterLite Desktop .exe.');
    }
  }

  // --- Auto-Diameter / Pipe Sizing Assistant Modal Controller ---
  function openAutoSizeModal() {
    if (!state.network || !window.WaterLiteSizer) return;
    document.getElementById('sizeMinPress').value = state.network.settings.minPressure ?? 15;
    document.getElementById('sizeMaxVel').value = Math.min(2.5, state.network.settings.maxVelocity ?? 2.0);
    state.lastSizingResult = null;
    document.getElementById('applyAutoSizeBtn').disabled = true;
    autoSizeModal.classList.remove('hidden');
    runAutoSizePreview();
  }

  function closeAutoSizeModal() {
    autoSizeModal.classList.add('hidden');
  }

  function runAutoSizePreview() {
    if (!state.network || !window.WaterLiteSizer) return;
    const reportEl = document.getElementById('autoSizeReportBox');
    const applyBtn = document.getElementById('applyAutoSizeBtn');

    const opts = {
      minVelocity: parseFloat(document.getElementById('sizeMinVel').value) || 0.6,
      maxVelocity: parseFloat(document.getElementById('sizeMaxVel').value) || 2.0,
      minPressure: parseFloat(document.getElementById('sizeMinPress').value) || 15,
      minDiameter: parseFloat(document.getElementById('sizeMinDia').value) || 75,
      maxDiameter: parseFloat(document.getElementById('sizeMaxDia').value) || 1000,
      catalog: document.getElementById('sizeCatalogSelect').value || 'standard',
      allowDownsize: document.getElementById('sizeAllowDownsizeChk').checked,
      autoMaterial: document.getElementById('sizeAutoMatChk').checked
    };

    const res = window.WaterLiteSizer.autoSizeNetwork(state.network, opts);
    state.lastSizingResult = res;

    if (!res.ok) {
      applyBtn.disabled = true;
      reportEl.innerHTML = `<div class="alert-item error">✖ ${escHtml(res.error)}</div>`;
      return;
    }

    const b = res.before;
    const a = res.after;
    const kpiHtml = `
      <div class="sizing-kpi-compare">
        <div class="sizing-kpi-cell">
          <div class="k-lbl">${escHtml(t('minPressure'))} (${escHtml(t('sizeBefore'))} → ${escHtml(t('sizeAfter'))})</div>
          <div class="k-val">${fmt(b.minPressure, 1)} → ${fmt(a.minPressure, 1)} m</div>
        </div>
        <div class="sizing-kpi-cell">
          <div class="k-lbl">${escHtml(t('maxVelocity'))}</div>
          <div class="k-val">${fmt(b.maxVelocity, 2)} → ${fmt(a.maxVelocity, 2)} m/s</div>
        </div>
        <div class="sizing-kpi-cell">
          <div class="k-lbl">${escHtml(t('sizeChanged'))}</div>
          <div class="k-val">${res.summary.pipesChanged} / ${res.summary.totalPipes}</div>
        </div>
        <div class="sizing-kpi-cell">
          <div class="k-lbl">${escHtml(t('sizeUpsized'))} / ${escHtml(t('sizeDownsized'))}</div>
          <div class="k-val">+${res.summary.upsized} / −${res.summary.downsized}</div>
        </div>
      </div>
    `;

    if (res.changes.length === 0) {
      applyBtn.disabled = true;
      reportEl.innerHTML = kpiHtml + `<div class="alert-item ok">✓ ${escHtml(t('sizeNoChanges'))}</div>`;
      return;
    }

    applyBtn.disabled = false;
    const rows = res.changes.slice(0, 120).map((c) => `
      <tr>
        <td>${escHtml(c.label)}</td>
        <td>${c.oldDia} → <b>${c.newDia} mm</b></td>
        <td>${fmt(c.flowLps, 1)} L/s</td>
        <td>${fmt(c.oldVel, 2)} → ${fmt(c.newVel, 2)} m/s</td>
        <td style="font-family:var(--font)">${escHtml(c.reason)}</td>
      </tr>
    `).join('');
    const moreNote = res.changes.length > 120
      ? `<div style="font-size:11px;color:#64748b;margin-top:6px">... +${res.changes.length - 120} more pipes</div>`
      : '';

    reportEl.innerHTML = kpiHtml + `
      <table class="sizing-diff-table">
        <thead><tr><th>Pipe</th><th>Dia (mm)</th><th>Flow</th><th>Velocity</th><th>Reason</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${moreNote}
    `;
  }

  function applyAutoSizeChanges() {
    if (!state.network || !state.lastSizingResult || !state.lastSizingResult.ok || !window.WaterLiteSizer) return;
    pushHistory();
    window.WaterLiteSizer.applySizingResult(state.network, state.lastSizingResult);
    state.network.settings.minPressure = state.lastSizingResult.constraints.minPress;
    state.network.settings.maxVelocity = state.lastSizingResult.constraints.maxVel;
    closeAutoSizeModal();
    if (state.simMode === 'sewer') {
      state.simMode = 'steady';
      simModeSelect.value = 'steady';
    }
    runSimulation();
  }

  // --- EPANET .INP File Importer ---
  function importEpanetInpText(text, fileName) {
    if (!window.WaterLiteEpanetImport) {
      alert('EPANET .INP importer module is not loaded.');
      return false;
    }
    const res = window.WaterLiteEpanetImport.parseEPANET(text, fileName);
    if (!res || !res.ok) {
      alert('Could not import EPANET .INP: ' + ((res && res.error) || 'Invalid file'));
      return false;
    }
    if (state.simMode === 'sewer') {
      state.simMode = 'steady';
      simModeSelect.value = 'steady';
      epsBar.classList.add('hidden');
    }
    loadExternalNetwork(res.network);
    const st = res.stats;
    showHint(`${t('inpImportedHint')}: ${st.junctions} J, ${st.reservoirs} R, ${st.tanks} T, ${st.pipes} P (${st.units} → SI)`);
    return true;
  }

  // --- Batch Custom Prefix Rename Controller (JN-, J-, MH-, M-, P-, CO-) ---
  function getRenamePrefixes() {
    const nMode = document.getElementById('renameNodePrefix').value;
    const pMode = document.getElementById('renamePipePrefix').value;
    const nPre = nMode === 'custom' ? (document.getElementById('renameNodeCustom').value || 'JN-') : nMode;
    const pPre = pMode === 'custom' ? (document.getElementById('renamePipeCustom').value || 'P-') : pMode;
    const start = Math.max(1, parseInt(document.getElementById('renameStartNum').value, 10) || 1);
    return { nMode, pMode, nPre, pPre, start };
  }

  function updateRenamePreview() {
    const { nMode, pMode, nPre, pPre, start } = getRenamePrefixes();
    document.getElementById('renameNodeCustom').classList.toggle('hidden', nMode !== 'custom');
    document.getElementById('renamePipeCustom').classList.toggle('hidden', pMode !== 'custom');
    const jEx = nMode === 'keep' ? 'Keep Junctions' : `${nPre}${start}, ${nPre}${start + 1}...`;
    const pEx = pMode === 'keep' ? 'Keep Pipes' : `${pPre}${start}, ${pPre}${start + 1}...`;
    const dModeEl = document.getElementById('renameDemandMode');
    const dValEl = document.getElementById('renameDemandVal');
    const dConnEl = document.getElementById('renameDemandConnOnly');
    let dEx = '';
    if (dModeEl && dModeEl.value !== 'keep') {
      const info = computeBulkDemandTargets(dModeEl.value, parseFloat(dValEl.value), Boolean(dConnEl && dConnEl.checked));
      dEx = `  |  ${info.count} J × ${info.perNode.toFixed(4)} L/s = ${info.totalLps.toFixed(2)} L/s (${(info.totalLps * 0.0864).toFixed(2)} MLD)`;
    }
    document.getElementById('renamePreviewBox').textContent = `${jEx}  |  ${pEx}${dEx}`;
  }

  function openRenameModal() {
    if (!state.network) return;
    updateRenamePreview();
    renameModal.classList.remove('hidden');
  }

  function closeRenameModal() {
    renameModal.classList.add('hidden');
  }

  function applyBatchRename() {
    if (!state.network) return;
    const { nMode, pMode, nPre, pPre, start } = getRenamePrefixes();
    const matModeEl = document.getElementById('renamePipeMaterial');
    const matMode = matModeEl ? matModeEl.value : 'keep';
    const dModeEl = document.getElementById('renameDemandMode');
    const dMode = dModeEl ? dModeEl.value : 'keep';
    const dValEl = document.getElementById('renameDemandVal');
    const dConnEl = document.getElementById('renameDemandConnOnly');

    if (nMode === 'keep' && pMode === 'keep' && matMode === 'keep' && dMode === 'keep') {
      closeRenameModal();
      return;
    }
    pushHistory();
    if (nMode !== 'keep') {
      let seq = start;
      state.network.nodes.forEach((n) => {
        if (n.type === 'junction') n.label = `${nPre}${seq++}`;
      });
    }
    if (pMode !== 'keep') {
      let seq = start;
      state.network.links.forEach((l) => {
        if (l.type === 'pipe') l.label = `${pPre}${seq++}`;
      });
    }
    if (matMode !== 'keep') {
      state.network.links.forEach((l) => {
        if (l.type === 'pipe') {
          l.material = matMode === 'auto' ? (Number(l.diameter) <= 200 ? 'HDPE' : 'DI') : matMode;
        }
      });
    }
    if (dMode !== 'keep') {
      const info = computeBulkDemandTargets(dMode, parseFloat(dValEl.value), Boolean(dConnEl && dConnEl.checked));
      const rounded = Number(info.perNode.toFixed(5));
      const targetIds = new Set(info.targets.map((n) => n.id));
      state.network.nodes.forEach((n) => {
        if (n.type !== 'junction') return;
        if (targetIds.has(n.id)) n.demand = rounded;
        else if (dConnEl && dConnEl.checked) n.demand = 0;
      });
    }
    closeRenameModal();
    if (dMode !== 'keep') runSimulation();
    else renderAll();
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

  if (autoZoneBtn) autoZoneBtn.addEventListener('click', () => setViewMode('zoning'));
  if (viewLayoutBtn) viewLayoutBtn.addEventListener('click', () => setViewMode('layout'));
  if (viewZoningBtn) viewZoningBtn.addEventListener('click', () => setViewMode('zoning'));
  if (quickZoneCount) {
    quickZoneCount.addEventListener('change', () => {
      setElVal('cpZoneTargetCount', quickZoneCount.value);
      runAutoZoning({ switchView: true, render: true });
    });
  }
  if (viewDesignBtn) viewDesignBtn.addEventListener('click', () => setViewMode('design'));
  runBtn.addEventListener('click', () => {
    state.viewMode = 'design';
    syncViewModeButtons();
    if (state.display.nodeColor === 'none' || state.display.nodeColor === 'zone') {
      state.display.nodeColor = 'pressure';
      if (nodeColorMode) nodeColorMode.value = 'pressure';
    }
    if (state.display.pipeColor === 'none' || state.display.pipeColor === 'zone') {
      state.display.pipeColor = 'velocity';
      if (pipeColorMode) pipeColorMode.value = 'velocity';
    }
    runSimulation();
  });
  statusPill.addEventListener('click', () => openDrawer('alerts'));
  langToggleBtn.addEventListener('click', toggleLanguage);
  splashLangHi.addEventListener('click', () => { stopSplashLangDemo(); setLanguage('hi', true); });
  splashLangEn.addEventListener('click', () => { stopSplashLangDemo(); setLanguage('en', true); });
  splashWaterBtn.addEventListener('click', () => launchAppMode('water'));
  splashSewerBtn.addEventListener('click', () => launchAppMode('sewer'));
  homeBrandBtn.addEventListener('click', openHomeSplash);

  sampleSelect.addEventListener('change', () => loadSample(sampleSelect.value));
  formulaSelect.addEventListener('change', () => {
    if (formulaSelect.value === 'MANNING') {
      setSimMode('sewer');
      return;
    }
    state.network.settings.formula = formulaSelect.value;
    if (state.simMode === 'sewer') {
      setSimMode('steady');
      return;
    }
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
  pipeCustomColor.addEventListener('input', () => {
    state.display.customPipeColor = pipeCustomColor.value;
    state.display.userPickedPipeColor = true;
    state.display.pipeColor = 'custom';
    pipeColorMode.value = 'custom';
    renderAll();
  });
  document.querySelectorAll('.swatch-dot[data-pipe-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.pipeColor;
      state.display.customPipeColor = col;
      state.display.userPickedPipeColor = true;
      pipeCustomColor.value = col;
      state.display.pipeColor = 'custom';
      pipeColorMode.value = 'custom';
      renderAll();
    });
  });
  const WIDTH_STEPS = [1.0, 1.5, 2.2];
  pipeWidthBtn.addEventListener('click', () => {
    const idx = WIDTH_STEPS.indexOf(state.display.pipeWidthMult);
    state.display.pipeWidthMult = WIDTH_STEPS[(idx + 1) % WIDTH_STEPS.length];
    pipeWidthBtn.textContent = state.display.pipeWidthMult + '×';
    renderCanvas();
  });

  bgMapSelect.addEventListener('change', () => {
    state.display.bgMap = bgMapSelect.value;
    const active = state.display.bgMap !== 'none';
    bgMapOpacity.classList.toggle('hidden', !active);
    if (active) ensureGeo();
    if (isSatelliteBasemap(state.display.bgMap) && !state.display.userPickedPipeColor) {
      state.display.customPipeColor = '#facc15';
      pipeCustomColor.value = '#facc15';
    }
    renderCanvas();
    updateGeoStatusBadge(state.mouseWorld.x, state.mouseWorld.y);
  });
  bgMapOpacity.addEventListener('input', () => {
    state.display.mapOpacity = Math.max(0.2, Math.min(1, parseInt(bgMapOpacity.value, 10) / 100));
    renderCanvas();
  });
  georefBtn.addEventListener('click', openGeoModal);
  offlineMapBtn.addEventListener('click', openOfflineMapModal);
  document.getElementById('closeOfflineModalBtn').addEventListener('click', closeOfflineMapModal);
  document.getElementById('offlineAreaSelect').addEventListener('change', refreshOfflineEstimate);
  document.getElementById('offlineZoomDepth').addEventListener('change', refreshOfflineEstimate);
  offlineMapModal.querySelectorAll('input[name="offlineBasemap"]').forEach((r) => {
    r.addEventListener('change', refreshOfflineEstimate);
  });
  document.getElementById('offlineStartBtn').addEventListener('click', startOfflineTileDownload);
  document.getElementById('offlineCancelBtn').addEventListener('click', () => {
    if (state.offlineAbort) state.offlineAbort.abort();
  });
  document.getElementById('offlineOnlyChk').addEventListener('change', (e) => {
    state.display.offlineOnly = e.target.checked;
    // Remove only errored/unloaded entries so already-rendered tiles stay visible smoothly
    tileCache.forEach((v, k) => {
      if (!v.loaded) {
        if (v.objUrl) URL.revokeObjectURL(v.objUrl);
        tileCache.delete(k);
      }
    });
    renderCanvas();
    updateGeoStatusBadge(state.mouseWorld.x, state.mouseWorld.y);
  });
  document.getElementById('offlineAutoCacheChk').addEventListener('change', (e) => {
    state.display.autoCacheTiles = e.target.checked;
  });
  document.getElementById('offlineClearBtn').addEventListener('click', async () => {
    if (!window.WaterLiteOfflineMap) return;
    await window.WaterLiteOfflineMap.clearCache();
    tileCache.forEach((v) => { if (v.objUrl) URL.revokeObjectURL(v.objUrl); });
    tileCache.clear();
    refreshOfflineCacheStats();
    renderCanvas();
  });
  document.getElementById('offlineExportPackBtn').addEventListener('click', async () => {
    if (!window.WaterLiteOfflineMap) return;
    try {
      const jsonStr = await window.WaterLiteOfflineMap.exportOfflinePack();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(state.network.name || 'waterlite').toLowerCase().replace(/\s+/g, '-')}-offline-map.wlmap`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Could not export offline pack: ' + err.message);
    }
  });
  document.getElementById('offlineImportPackBtn').addEventListener('click', () => {
    document.getElementById('offlineImportPackInput').click();
  });
  document.getElementById('offlineImportPackInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file || !window.WaterLiteOfflineMap) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await window.WaterLiteOfflineMap.importOfflinePack(reader.result);
        tileCache.forEach((v) => { if (v.objUrl) URL.revokeObjectURL(v.objUrl); });
        tileCache.clear();
        refreshOfflineCacheStats();
        renderCanvas();
        showHint(`Imported ${res.imported} offline map tiles!`);
      } catch (err) {
        alert('Could not import .wlmap pack: ' + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });
  document.getElementById('downloadPngWithMarkBtn').addEventListener('click', () => exportMapSnapshotPng(true));
  document.getElementById('downloadPngNoMarkBtn').addEventListener('click', () => exportMapSnapshotPng(false));

  // Auto-Diameter Sizing Modal Events
  autoSizeBtn.addEventListener('click', openAutoSizeModal);
  document.getElementById('closeAutoSizeModalBtn').addEventListener('click', closeAutoSizeModal);
  document.getElementById('cancelAutoSizeBtn').addEventListener('click', closeAutoSizeModal);
  document.getElementById('previewAutoSizeBtn').addEventListener('click', runAutoSizePreview);
  document.getElementById('applyAutoSizeBtn').addEventListener('click', applyAutoSizeChanges);

  // Batch Rename Modal Events
  renameBtn.addEventListener('click', openRenameModal);
  document.getElementById('closeRenameModalBtn').addEventListener('click', closeRenameModal);
  document.getElementById('cancelRenameBtn').addEventListener('click', closeRenameModal);
  document.getElementById('applyRenameBtn').addEventListener('click', applyBatchRename);
  ['renameNodePrefix', 'renameNodeCustom', 'renamePipePrefix', 'renamePipeCustom', 'renameStartNum', 'renameDemandMode', 'renameDemandVal', 'renameDemandConnOnly'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updateRenamePreview);
    if (el) el.addEventListener('change', updateRenamePreview);
  });
  document.getElementById('closeGeoModalBtn').addEventListener('click', closeGeoModal);
  document.getElementById('cancelGeoBtn').addEventListener('click', closeGeoModal);
  document.getElementById('applyGeoBtn').addEventListener('click', () => applyGeoModal(false));
  document.getElementById('applyGeoSatBtn').addEventListener('click', () => applyGeoModal(true));
  document.querySelectorAll('.geo-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchGeoTab(btn.dataset.geotab));
  });
  document.getElementById('geoCityPreset').addEventListener('change', (e) => {
    if (!e.target.value) return;
    const [lat, lng] = e.target.value.split(',');
    document.getElementById('geoAnchorLat').value = lat;
    document.getElementById('geoAnchorLng').value = lng;
    updateGeoPreviewInfo();
  });
  ['geoUtmZone', 'geoUtmCustom', 'geoUtmHemi', 'geoShiftE', 'geoShiftN', 'geoUtmRot',
    'geoAnchorNode', 'geoAnchorLat', 'geoAnchorLng', 'geoAnchorGridM', 'geoAnchorRot',
    'geoCp1Node', 'geoCp1Lat', 'geoCp1Lng', 'geoCp2Node', 'geoCp2Lat', 'geoCp2Lng'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', updateGeoPreviewInfo);
  });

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
  expandDrawerBtn.addEventListener('click', () => {
    if (resultsDrawer.classList.contains('collapsed')) openDrawer();
    resultsDrawer.classList.toggle('maximized');
    setTimeout(resizeCanvas, 170);
  });
  tableSearchInput.addEventListener('input', () => {
    state.tableSearch = tableSearchInput.value;
    renderDrawer();
  });
  tableExportCsvBtn.addEventListener('click', exportActiveTableCsv);
  document.querySelectorAll('.drawer-tab').forEach((btn) => {
    btn.addEventListener('click', () => openDrawer(btn.dataset.tab));
  });

  function exportInpFile() {
    if (!state.network || !window.WaterLiteExport || !window.WaterLiteExport.exportToEPANET) return;
    const inp = window.WaterLiteExport.exportToEPANET(state.network, ensureGeo());
    const blob = new Blob([inp], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(Core ? Core.safeFilename(state.network.name) : 'waterlite-network')}.inp`;
    a.click();
    URL.revokeObjectURL(url);
  }

  document.getElementById('importInpBtn').addEventListener('click', () => document.getElementById('inpFileInput').click());
  document.getElementById('inpFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      importEpanetInpText(reader.result, file.name || '');
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // =========================================================================
  // CPHEEO & DPR Water Engineering Tools Studio (10 Stage-Ordered Tabs)
  // =========================================================================
  const CPHEEO_TABS = ['population', 'zoning', 'dma', 'design', 'oht', 'cwr', 'tubewell', 'dpr', 'lsection', 'export'];
  const WF_STAGES = ['layout', 'population', 'zoning', 'design', 'tank', 'dpr', 'export'];
  let activeCpheeoTab = 'design';
  let lastCpheeoCalc = {};

  function getElVal(id, fallback) {
    const el = document.getElementById(id);
    if (!el) return fallback;
    return el.value !== '' ? el.value : fallback;
  }

  function setElVal(id, val) {
    const el = document.getElementById(id);
    if (el && val !== undefined && val !== null && !Number.isNaN(val)) el.value = String(val);
  }

  function updateWorkflowBarUI() {
    const wf = state.workflow;
    WF_STAGES.forEach((st) => {
      const btn = document.getElementById(`wfStep_${st}`);
      if (!btn) return;
      btn.classList.toggle('active', wf.stage === st);
      btn.classList.toggle('done', Boolean(wf.done[st]));
    });
    const sumEl = document.getElementById('wfStageSummary');
    if (sumEl && state.network) {
      const nCnt = state.network.nodes.length;
      const zCnt = state.lastZoningPlan && state.lastZoningPlan.zones ? state.lastZoningPlan.zones.length : 0;
      const popTxt = wf.finalizedPop ? `${wf.finalizedPop.toLocaleString()} pop (${fmt(wf.finalizedMld, 1)} MLD)` : `${nCnt} nd`;
      sumEl.textContent = zCnt > 0 ? `${popTxt} • ${zCnt} OZ` : popTxt;
    }
    const nextBtn = document.getElementById('wfNextBtn');
    if (nextBtn) {
      const idx = WF_STAGES.indexOf(wf.stage);
      const isHi = state.lang === 'hi';
      const nextLabelsHi = {
        layout: '✓ लेआउट फाइनल → जनसंख्या ›',
        population: '✓ जनसंख्या फाइनल → ज़ोनिंग ›',
        zoning: '✓ ज़ोनिंग फाइनल → डिज़ाइन ›',
        design: '✓ डिज़ाइन फाइनल → टैंक / OHT ›',
        tank: '✓ टैंक फाइनल → DPR (.xlsx) ›',
        dpr: '✓ DPR फाइनल → एक्सपोर्ट ›',
        export: '📤 एक्सपोर्ट हब खोलें'
      };
      const nextLabelsEn = {
        layout: '✓ Finalize Layout → Population ›',
        population: '✓ Finalize Pop → Zoning ›',
        zoning: '✓ Finalize Zoning → Design ›',
        design: '✓ Finalize Design → Tank / OHT ›',
        tank: '✓ Finalize Tank → DPR (.xlsx) ›',
        dpr: '✓ Finalize DPR → Export ›',
        export: '📤 Open Export Hub'
      };
      nextBtn.textContent = (isHi ? nextLabelsHi : nextLabelsEn)[wf.stage] || (idx < WF_STAGES.length - 1 ? t('wfFinalizeNext') : t('wfExport'));
    }
  }

  function goToWorkflowStage(stage, opts = {}) {
    if (!WF_STAGES.includes(stage)) return;
    state.workflow.stage = stage;
    updateWorkflowBarUI();

    if (stage === 'layout') {
      closeCpheeoModal();
      setViewMode('layout', { silent: true });
      if (!opts.silent) {
        showHint(state.lang === 'hi'
          ? '① लेआउट चरण: DXF इम्पोर्ट करें, बैरियर (B) / क्रॉसिंग (C) खींचें व 50m ऑटो-जॉइन (A) करें — फिर "लेआउट फाइनल" दबाएँ'
          : '① Layout Stage: Import DXF, draw Barriers (B) / Crossings (C), run 50m Auto-Join (A) — then click Finalize Layout', false);
      }
    } else if (stage === 'population') {
      openCpheeoModal('population');
    } else if (stage === 'zoning') {
      closeCpheeoModal();
      setViewMode('zoning', { silent: true });
      if (!opts.silent) {
        showHint(state.lang === 'hi'
          ? '③ ज़ोनिंग चरण: ऊपर ज़ोन संख्या चुनें या ज़ोन घेरा (Z) / बैरियर (B) खींचें — फिर "ज़ोनिंग फाइनल" दबाएँ'
          : '③ Zoning Stage: Adjust Zone count or draw Zone Polygons (Z) / Barriers (B) — then click Finalize Zoning', false);
      }
    } else if (stage === 'design') {
      closeCpheeoModal();
      setViewMode('design', { silent: true, autoSolve: true });
      if (!opts.silent) {
        showHint(state.lang === 'hi'
          ? '④ डिज़ाइन चरण: प्रेशर व वेग जाँचें, ज़रूरत हो तो ऑटो-व्यास चलाएँ — फिर "डिज़ाइन फाइनल" दबाएँ'
          : '④ Design Stage: Inspect pressures & velocities, run Auto-Sizer if needed — then click Finalize Design', false);
      }
    } else if (stage === 'tank') {
      if (!state.lastZoningPlan && window.WaterLiteCpheeo) {
        runAutoZoning({ switchView: false, silent: true, render: false });
      }
      openCpheeoModal('oht');
    } else if (stage === 'dpr') {
      openCpheeoModal('dpr');
    } else if (stage === 'export') {
      openCpheeoModal('export');
    }
  }

  function finalizeCurrentWorkflowStage() {
    const st = state.workflow.stage;
    state.workflow.done[st] = true;
    if (st === 'layout') {
      if (window.WaterLiteCpheeo && state.network) window.WaterLiteCpheeo.syncNetworkBarriers(state.network);
      goToWorkflowStage('population');
    } else if (st === 'population') {
      if (lastCpheeoCalc.population && window.WaterLiteDprSuite) {
        const d = lastCpheeoCalc.population;
        pushHistory();
        window.WaterLiteDprSuite.applyNodalDemands(state.network, d.alloc);
        state.workflow.finalizedPop = d.pf.designPopUlt;
        state.workflow.finalizedMld = d.stageMld;
      }
      goToWorkflowStage('zoning');
    } else if (st === 'zoning') {
      runAutoZoning({ switchView: true, silent: true, render: false });
      goToWorkflowStage('design');
    } else if (st === 'design') {
      runSimulation();
      goToWorkflowStage('tank');
    } else if (st === 'tank') {
      goToWorkflowStage('dpr');
    } else if (st === 'dpr') {
      goToWorkflowStage('export');
    } else {
      openCpheeoModal('export');
    }
    updateWorkflowBarUI();
  }

  function syncOhtFromSelectedZone() {
    if (!state.network || !window.WaterLiteCpheeo) return;
    const sel = document.getElementById('cpOhtZoneSelect');
    const plan = state.lastZoningPlan || window.WaterLiteCpheeo.computeZoningPlan({
      method: getElVal('cpZoneMethod', 'elevation'),
      maxElevDiff: Number(getElVal('cpZoneMaxElev', 20)),
      targetZones: Number(getElVal('cpZoneTargetCount', 0)),
      maxZonePipeKm: Number(getElVal('cpZoneMaxPipeKm', 35))
    }, state.network, state.results);
    const zones = (plan && Array.isArray(plan.zones)) ? plan.zones : [];
    const majorZones = zones.filter((z) => z.junctionCount > 0);
    const totalJ = Math.max(1, majorZones.reduce((s, z) => s + z.junctionCount, 0));

    const choice = sel ? sel.value : '__avg__';
    let targetZ = majorZones.find((z) => z.zoneId === choice) || null;
    const wf = state.workflow;

    let ozMld = 3.0;
    let ozPop = 20000;
    let cityPop = wf.finalizedPop || 50000;
    let siteGl = 100;
    let maxGl = 102;

    if (targetZ) {
      siteGl = Number(targetZ.avgGl.toFixed(1));
      maxGl = Number(targetZ.maxGl.toFixed(1));
      if (wf.finalizedMld && wf.finalizedPop) {
        const share = targetZ.junctionCount / totalJ;
        ozMld = Math.max(0.1, Number((wf.finalizedMld * share).toFixed(2)));
        ozPop = Math.max(200, Math.round(wf.finalizedPop * share));
        cityPop = wf.finalizedPop;
      } else if (targetZ.demandMld >= 0.05 && targetZ.demandMld <= 45) {
        ozMld = Number(targetZ.demandMld.toFixed(2));
        ozPop = Math.max(500, Math.round((ozMld * 1e6) / 150));
        cityPop = Math.max(ozPop * Math.max(1, majorZones.length), 50000);
      } else {
        // Guard against uncalibrated giant raw DXF placeholder demands (e.g. 351 MLD!)
        ozMld = Number(Math.max(0.5, Math.min(8.0, (targetZ.pipeLenKm || 15) * 0.12)).toFixed(2));
        ozPop = Math.max(1000, Math.round((ozMld * 1e6) / 150));
        cityPop = Math.max(ozPop * Math.max(1, majorZones.length), 50000);
      }
    } else {
      const m = window.WaterLiteCpheeo.summarizeNetworkMetrics(state.network, state.results);
      siteGl = Number((m.avgGl || 100).toFixed(1));
      maxGl = Number((m.maxGl || 102).toFixed(1));
      const zDiv = Math.max(1, majorZones.length);
      if (wf.finalizedMld && wf.finalizedPop) {
        ozMld = Math.max(0.1, Number((wf.finalizedMld / zDiv).toFixed(2)));
        ozPop = Math.max(200, Math.round(wf.finalizedPop / zDiv));
        cityPop = wf.finalizedPop;
      } else if (m.totalDemandMld >= 0.05 && (m.totalDemandMld / zDiv) <= 45) {
        ozMld = Number((m.totalDemandMld / zDiv).toFixed(2));
        ozPop = Math.max(500, Math.round((ozMld * 1e6) / 150));
        cityPop = Math.max(ozPop * zDiv, 50000);
      } else {
        ozMld = Number(Math.max(0.5, Math.min(8.0, (m.totalPipeLenKm / zDiv || 15) * 0.12)).toFixed(2));
        ozPop = Math.max(1000, Math.round((ozMld * 1e6) / 150));
        cityPop = Math.max(ozPop * zDiv, 50000);
      }
    }

    setElVal('cpOhtDemand', ozMld);
    setElVal('cpOhtSiteGl', siteGl);
    setElVal('cpOhtMaxGl', maxGl);
    setElVal('cpOhtHf', 5);
    setElVal('cpOhtOzPop', ozPop);
    setElVal('cpOhtCityPop', cityPop);
    setElVal('cpCwrDemand', ozMld);
    setElVal('cpTwDemand', ozMld);
  }

  function syncCpheeoInputsFromNetwork() {
    if (!window.WaterLiteCpheeo || !state.network) return;
    const m = window.WaterLiteCpheeo.summarizeNetworkMetrics(state.network, state.results);
    const plan = state.lastZoningPlan || window.WaterLiteCpheeo.computeZoningPlan({
      method: getElVal('cpZoneMethod', 'elevation'),
      maxElevDiff: Number(getElVal('cpZoneMaxElev', 20)),
      targetZones: Number(getElVal('cpZoneTargetCount', 0)),
      maxZonePipeKm: Number(getElVal('cpZoneMaxPipeKm', 35))
    }, state.network, state.results);
    const majorZones = (plan && Array.isArray(plan.zones)) ? plan.zones.filter((z) => z.junctionCount > 0) : [];

    // Populate Per-Zone Selector for OHT / CWR / TW (prevents whole-city 351 MLD single-tank bug!)
    const ohtZoneSel = document.getElementById('cpOhtZoneSelect');
    if (ohtZoneSel) {
      const prevZ = ohtZoneSel.value;
      const zOpts = majorZones.slice(0, 20).map((z) => {
        const mldHint = state.workflow.finalizedMld
          ? fmt(state.workflow.finalizedMld * (z.junctionCount / Math.max(1, m.junctions)), 2)
          : fmt(Math.min(z.demandMld, 45), 2);
        return `<option value="${escHtml(z.zoneId)}">${escHtml(z.zoneId)} (${z.junctionCount} nd • GL ${fmt(z.minGl, 0)}–${fmt(z.maxGl, 0)}m • ~${mldHint} MLD)</option>`;
      }).join('');
      ohtZoneSel.innerHTML = `<option value="__avg__">Average per Zone (${majorZones.length || 1} OZ)</option>${zOpts}`;
      if (prevZ && (prevZ === '__avg__' || majorZones.some((z) => z.zoneId === prevZ))) {
        ohtZoneSel.value = prevZ;
      } else if (majorZones.length > 0) {
        ohtZoneSel.value = majorZones[0].zoneId;
      }
    }

    const wf = state.workflow;
    const rawMld = (wf.finalizedMld && wf.finalizedMld > 0)
      ? wf.finalizedMld
      : (m.totalDemandMld > 0.01 && m.totalDemandMld <= 100 ? Number(m.totalDemandMld.toFixed(2)) : 3.0);
    const estPop = wf.finalizedPop || Math.max(500, Math.round((rawMld * 1e6) / 150));
    setElVal('cpDesPop', estPop);
    setElVal('cpDesCityPop', Math.max(estPop, 50000));
    setElVal('cpDmaInflow', Number((rawMld / Math.max(1, majorZones.length)).toFixed(2)));
    setElVal('cpDmaBilled', Number(((rawMld / Math.max(1, majorZones.length)) * 0.9).toFixed(2)));
    const avgLps = (rawMld / Math.max(1, majorZones.length)) * (1000 / 86.4);
    setElVal('cpDmaMnf', Number((avgLps * 0.14).toFixed(2)));
    setElVal('cpDmaLnf', Number((avgLps * 0.05).toFixed(2)));
    if (state.network.name) setElVal('cpDprProjName', `${state.network.name} — DPR`);

    syncOhtFromSelectedZone();

    // Populate L-Section node dropdowns (capped at 250 for 50k-node speed)
    const startSel = document.getElementById('cpLsecStart');
    const endSel = document.getElementById('cpLsecEnd');
    if (startSel && endSel) {
      const prevStart = startSel.value;
      const prevEnd = endSel.value;
      const slice = (state.network.nodes || []).slice(0, 250);
      const optsHtml = slice.map((n) => `<option value="${escHtml(n.id)}">${escHtml(n.label || n.id)} (GL ${fmt(n.elevation ?? 0, 1)}m)</option>`).join('');
      startSel.innerHTML = `<option value="">Auto (Trunk Start)</option>${optsHtml}`;
      endSel.innerHTML = `<option value="">Auto (Longest Path)</option>${optsHtml}`;
      if (prevStart && slice.some((n) => n.id === prevStart)) startSel.value = prevStart;
      if (prevEnd && slice.some((n) => n.id === prevEnd)) endSel.value = prevEnd;
    }
    updateWorkflowBarUI();
  }

  function updateCpheeoApplyBtnLabel() {
    const btn = document.getElementById('cpheeoApplyBtn');
    if (!btn) return;
    const keyMap = {
      design: 'cpApplyDesignBtn',
      population: 'cpApplyPopBtn',
      zoning: 'cpApplyZoningBtn',
      dma: 'cpApplyDmaBtn',
      cwr: 'cpApplyCwrBtn',
      oht: 'cpApplyOhtBtn',
      tubewell: 'cpApplyTwBtn',
      lsection: 'cpApplyLsecBtn',
      dpr: 'cpApplyDprBtn',
      export: 'cpApplyExportBtn'
    };
    btn.textContent = t(keyMap[activeCpheeoTab] || 'cpApplyAction');
  }

  function switchCpheeoTab(tab) {
    activeCpheeoTab = CPHEEO_TABS.includes(tab) ? tab : 'design';
    const bar = document.getElementById('cpheeoTabsBar');
    if (bar && bar.querySelectorAll) {
      bar.querySelectorAll('.cpheeo-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.ctab === activeCpheeoTab);
      });
    }
    CPHEEO_TABS.forEach((tb) => {
      const pane = document.getElementById(`cpheeoPane_${tb}`);
      if (pane) pane.classList.toggle('hidden', tb !== activeCpheeoTab);
    });
    updateCpheeoApplyBtnLabel();
    const tabToWf = { population: 'population', zoning: 'zoning', dma: 'zoning', design: 'design', oht: 'tank', cwr: 'tank', tubewell: 'tank', dpr: 'dpr', lsection: 'export', export: 'export' };
    if (tabToWf[activeCpheeoTab]) {
      state.workflow.stage = tabToWf[activeCpheeoTab];
      updateWorkflowBarUI();
    }
    renderCpheeoTab(activeCpheeoTab);
  }

  function renderCpheeoTab(tab, opts) {
    if (!window.WaterLiteCpheeo) return;
    const C = window.WaterLiteCpheeo;
    const isHi = state.lang === 'hi';

    if (tab === 'design') {
      const res = C.computeDesignAndAudit({
        cityClass: getElVal('cpDesCityClass', 'class12'),
        population: Number(getElVal('cpDesPop', 50000)),
        cityPopulation: Number(getElVal('cpDesCityPop', 200000)),
        lpcd: Number(getElVal('cpDesLpcd', 135)),
        peakFactor: Number(getElVal('cpDesPeakFactor', 2.5)),
        sourceType: getElVal('cpDesSourceType', 'surface'),
        floatingPct: Number(getElVal('cpDesFloatPct', 3)),
        semiCommPct: Number(getElVal('cpDesSemiComm', 5)),
        terrain: getElVal('cpDesTerrain', 'plain')
      }, state.network, state.results);
      lastCpheeoCalc.design = res;
      const a = res.audit;
      const scoreCls = a.complianceScore >= 85 ? 'ok' : a.complianceScore >= 60 ? 'warn' : 'bad';
      const box = document.getElementById('cpheeoOut_design');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'कुल डिज़ाइन माँग (हानि+फायर)' : 'Gross Design Demand'}</div><div class="cpheeo-kpi-val">${fmt(res.totalDesignMld, 2)} MLD</div><div class="cpheeo-kpi-sub">${fmt(res.avgFlowLps, 2)} L/s (Loss ${res.lossPct}%)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'पीक वितरण प्रवाह' : 'Peak Dist. Flow'} (×${fmt(res.peakFactor, 1)})</div><div class="cpheeo-kpi-val">${fmt(res.peakFlowLps, 2)} L/s</div><div class="cpheeo-kpi-sub">${fmt(res.peakFlowMld, 2)} MLD</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? '22-घंटे ट्रांसमिशन प्रवाह' : '22-hr Transmission Flow'}</div><div class="cpheeo-kpi-val">${fmt(res.trans22hrLps, 2)} L/s</div><div class="cpheeo-kpi-sub">${isHi ? 'फायर माँग' : 'Fire'}: ${fmt(res.ozFireKld, 0)} KLD (1/3 ESR: ${fmt(res.esrFireReserveKl, 0)} KL)</div></div>
            <div class="cpheeo-kpi ${scoreCls}"><div class="cpheeo-kpi-lbl">${isHi ? 'वर्तमान नेटवर्क CPHEEO स्कोर' : 'Network CPHEEO Audit'}</div><div class="cpheeo-kpi-val">${a.complianceScore}%</div><div class="cpheeo-kpi-sub">${isHi ? 'न्यूनतम दाब लक्ष्य' : 'Target P'}: ${res.minResidualM}–${res.maxResidualM} m</div></div>
          </div>
          <div class="cpheeo-rule-box">
            <strong>${isHi ? 'CPHEEO डिज़ाइन अवधि (Table 2.7):' : 'CPHEEO Design Periods (Table 2.7):'}</strong>
            Headworks: <b>50 yrs</b> • Tubewells / WTP / CWR / Pumps: <b>15 yrs</b> • ESR/OHT &amp; Pipes: <b>30 yrs</b> •
            ${isHi ? 'न्यूनतम पाइप व्यास' : 'Min Primary Dia'}: <b>Ø${res.minPipeDiaMm} mm</b> •
            ${isHi ? 'वेग सीमा' : 'Velocity'}: <b>0.30 – 2.0 m/s</b>.<br/>
            <strong>${isHi ? 'लाइव नेटवर्क ऑडिट:' : 'Live Network Audit:'}</strong>
            ${isHi ? 'कम दाब नोड्स' : 'Low-P Nodes'}: <b>${a.lowPressNodes + a.negPressNodes}</b> |
            ${isHi ? 'कम वेग (<0.3 m/s)' : 'Stagnant (<0.3 m/s)'}: <b>${a.lowVelPipes}</b> |
            ${isHi ? 'उच्च वेग (>2.0 m/s)' : 'High-V (>2.0 m/s)'}: <b>${a.highVelPipes}</b> |
            ${isHi ? 'छोटे पाइप (<Ø' + res.minPipeDiaMm + ')' : 'Undersized (<Ø' + res.minPipeDiaMm + ')'}: <b>${a.undersizedPipes}</b> |
            ${isHi ? 'ΔGL फैलाव' : 'GL Spread'}: <b>${fmt(a.glSpread, 1)} m</b> ${a.needsPressureZoning ? '<span class="cpheeo-badge warn">Pressure Zoning Recommended (&gt;20m)</span>' : '<span class="cpheeo-badge ok">Single Pressure Band OK</span>'}
          </div>`;
      }
    } else if (tab === 'zoning') {
      const res = C.computeZoningPlan({
        method: getElVal('cpZoneMethod', 'elevation'),
        maxElevDiff: Number(getElVal('cpZoneMaxElev', 20)),
        minResidualHead: Number(getElVal('cpZoneMinRes', 17)),
        headlossAllowance: Number(getElVal('cpZoneHf', 5)),
        targetZones: Number(getElVal('cpZoneTargetCount', 0)),
        maxZonePipeKm: Number(getElVal('cpZoneMaxPipeKm', 35))
      }, state.network, state.results);
      lastCpheeoCalc.zoning = res;
      const rowsHtml = res.zones.map((z) => `
        <tr>
          <td><span class="cpheeo-dot" style="background:${z.color}"></span><b>${escHtml(z.zoneId)}</b>${z.manual ? ' <span class="cpheeo-badge ok">📐</span>' : ''}</td>
          <td>${z.junctionCount} (${z.sourceCount} src)</td>
          <td>${fmt(z.demandMld, 2)} MLD (${fmt(z.demandLps, 1)} L/s)</td>
          <td>${fmt(z.minGl, 1)} – ${fmt(z.maxGl, 1)} m (Δ${fmt(z.glSpread, 1)}m)</td>
          <td>${fmt(z.commandingLsl, 1)} m</td>
          <td>${z.suggestedStaging} m / ${z.suggestedEsrKl} KL</td>
          <td>${z.needsPrvBpt ? '<span class="cpheeo-badge warn">PRV/BPT (21m)</span>' : '<span class="cpheeo-badge ok">Equitable OK</span>'}</td>
        </tr>`).join('');
      const box = document.getElementById('cpheeoOut_zoning');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'प्रस्तावित ज़ोन (प्री-सॉल्वर)' : 'Pre-Solver Zones (OZ)'}</div><div class="cpheeo-kpi-val">${res.zones.length}</div><div class="cpheeo-kpi-sub">${res.polygonCount || 0} 📐 Polygon • ${res.method === 'elevation' ? 'GL Band' : 'Source Voronoi'}</div></div>
            <div class="cpheeo-kpi ${res.needsPressureZoning ? 'warn' : 'ok'}"><div class="cpheeo-kpi-lbl">${isHi ? 'नेटवर्क ΔGL अंतर' : 'Network GL Spread'}</div><div class="cpheeo-kpi-val">${fmt(res.networkGlSpread, 1)} m</div><div class="cpheeo-kpi-sub">${isHi ? 'सीमा (Sec 12.2.5)' : 'Limit'}: ${res.maxElevDiff} m</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? '🚧 बैरियर / 🌉 क्रॉसिंग' : '🚧 Barriers / 🌉 Crossings'}</div><div class="cpheeo-kpi-val">${res.barrierCount || 0} / ${res.crossingCount || 0}</div><div class="cpheeo-kpi-sub">${res.blockedByBarrierCount || 0} ${isHi ? 'पाइप ब्लॉक' : 'blocked'} • ${res.allowedCrossingsCount || 0} ${isHi ? 'क्रॉसिंग खुली' : 'crossed'}</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'क्रॉस-कनेक्शन पाइप' : 'Cross-Connection Pipes'}</div><div class="cpheeo-kpi-val">${res.crossConnections.length}</div><div class="cpheeo-kpi-sub">${isHi ? 'हटाएँ या PRV/वाल्व लगाएँ' : 'Isolate / PRV control'}</div></div>
          </div>
          <div class="cpheeo-table-wrap">
            <table class="cpheeo-table">
              <thead><tr><th>Zone</th><th>Nodes</th><th>Demand</th><th>GL Range</th><th>Cmd. LSL</th><th>ESR Staging / Cap</th><th>CPHEEO Check</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div class="cpheeo-rule-box">
            <strong>CPHEEO Sec 12.2.5 &amp; 12.11.3:</strong>
            ${isHi ? 'यदि ΔGL > 20–25 m हो तो अलग प्रेशर ज़ोन बनाएँ; दो OZ के बीच क्रॉस-कनेक्शन बंद/वाल्व करें; ESR LSL = उच्चतम GL + अवशिष्ट दाब + हेड-लॉस (~5 m); पहाड़ी/ढाल वाले ज़ोन में BPT/PRV (17–21 m) लगाएँ।' : 'Split into Pressure Zones when ΔGL > 20–25 m; hydraulically isolate OZ cross-connections; ESR LSL = Max GL + Residual Head + Headloss (~5 m); use PRV/BPT (17–21 m) on steep slopes.'}
          </div>`;
      }
    } else if (tab === 'dma') {
      const res = C.computeDmaPlan({
        targetConnections: Number(getElVal('cpDmaTargetHsc', 1500)),
        personsPerHH: Number(getElVal('cpDmaPph', 5)),
        lpcd: Number(getElVal('cpDmaLpcd', 135)),
        dmaInflowMld: Number(getElVal('cpDmaInflow', 2.0)),
        billedConsumptionMld: Number(getElVal('cpDmaBilled', 1.8)),
        mnfLps: Number(getElVal('cpDmaMnf', 3.2)),
        lnfLps: Number(getElVal('cpDmaLnf', 1.1)),
        terrain: getElVal('cpDmaTerrain', 'plain')
      }, state.network, state.results);
      lastCpheeoCalc.dma = res;
      const wa = res.waterAudit;
      const rowsHtml = res.dmas.map((d) => `
        <tr>
          <td><span class="cpheeo-dot" style="background:${d.color}"></span><b>${escHtml(d.dmaId)}</b></td>
          <td>${d.hsc} HH (${d.junctions} nd)</td>
          <td>${fmt(d.demandMld, 2)} MLD</td>
          <td>${fmt(d.pipeLenKm, 2)} km</td>
          <td>Δ${fmt(d.glSpread, 1)} m ${d.flatTerrainOk ? '<span class="cpheeo-badge ok">≤5m</span>' : '<span class="cpheeo-badge warn">&gt;5m</span>'}</td>
          <td>1 Inlet + ${d.isolationValvesToClose} Shut</td>
          <td>${d.minPressure !== null ? `${fmt(d.minPressure, 1)}m (${escHtml(d.criticalNode)})` : '—'}</td>
        </tr>`).join('');
      const box = document.getElementById('cpheeoOut_dma');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'प्रस्तावित DMAs' : 'Planned DMAs'}</div><div class="cpheeo-kpi-val">${res.dmas.length}</div><div class="cpheeo-kpi-sub">${res.totalHsc} HSC • ${res.boundaryValves.length} ${isHi ? 'बाउंड्री पाइप' : 'Boundary Links'}</div></div>
            <div class="cpheeo-kpi ${wa.compliant10Pct ? 'ok' : 'bad'}"><div class="cpheeo-kpi-lbl">${isHi ? 'DMA NRW (लक्ष्य ≤10%)' : 'DMA NRW (Target ≤10%)'}</div><div class="cpheeo-kpi-val">${fmt(wa.totalNrwPct, 1)}%</div><div class="cpheeo-kpi-sub">${fmt(wa.totalNrwMld, 2)} MLD (Eq. 12.16)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'भौतिक रिसाव NNF (MNF−LNF)' : 'Physical Loss NNF'}</div><div class="cpheeo-kpi-val">${fmt(wa.nnfLps, 2)} L/s</div><div class="cpheeo-kpi-sub">${fmt(wa.physicalLossMld, 2)} MLD (Eq. 12.17)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'वाणिज्यिक हानि' : 'Commercial Loss'}</div><div class="cpheeo-kpi-val">${fmt(wa.commercialLossMld, 2)} MLD</div><div class="cpheeo-kpi-sub">NRW − NNF (Eq. 12.18)</div></div>
          </div>
          <div class="cpheeo-table-wrap">
            <table class="cpheeo-table">
              <thead><tr><th>DMA</th><th>Connections</th><th>Demand</th><th>Pipes</th><th>ΔGL (4–5m)</th><th>Isolation</th><th>Critical Node P</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div class="cpheeo-rule-box">
            <strong>CPHEEO Sec 14.7 &amp; Fig. 12.21:</strong>
            ${isHi ? 'हर DMA में 500–3,000 कनेक्शन, सिंगल मीटर्ड इनलेट (Isolation Valve → Bulk Meter → PRV/FCV + SCADA), Zero-Pressure Test से बाउंड्री सत्यापन और ≤10% NRW लक्ष्य।' : 'Target 500–3,000 HSC/DMA, single metered inlet (Isolation Valve → Bulk Meter → PRV/FCV + SCADA), verify isolation via Zero-Pressure Test, maintain DMA NRW ≤ 10%.'}
          </div>`;
      }
    } else if (tab === 'cwr') {
      const res = C.computeCwrDesign({
        dailyDemandMld: Number(getElVal('cpCwrDemand', 5.0)),
        cwrRule: getElVal('cpCwrRule', 'tubewell25esr'),
        pumpingHours: Number(getElVal('cpCwrPumpHrs', 22)),
        shape: getElVal('cpCwrShape', 'circular'),
        swd: Number(getElVal('cpCwrSwd', 4.0)),
        tdhM: Number(getElVal('cpCwrTdh', 32)),
        pumpConfig: getElVal('cpCwrPumpCfg', '1W+1S'),
        bellMouthDiaMm: Number(getElVal('cpCwrBellDia', 300))
      });
      lastCpheeoCalc.cwr = res;
      const g = res.is1710;
      const dimTxt = res.shape === 'circular'
        ? `Ø${fmt(res.circularDiaM, 2)} m × ${fmt(res.swd, 2)} m SWD (+${fmt(res.freeboard, 2)}m FB)`
        : `${fmt(res.rectLenM, 2)} × ${fmt(res.rectWidthM, 2)} × ${fmt(res.swd, 2)} m SWD`;
      const box = document.getElementById('cpheeoOut_cwr');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'CWR / सम्प क्षमता' : 'Design CWR Capacity'}</div><div class="cpheeo-kpi-val">${res.designCapKl} KL</div><div class="cpheeo-kpi-sub">${fmt(res.detentionHours, 1)} hrs (${escHtml(res.ruleDesc)})</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'टैंक आयाम (Dimensions)' : 'Tank Dimensions'}</div><div class="cpheeo-kpi-val">${res.shape === 'circular' ? 'Ø' + fmt(res.circularDiaM, 1) + ' m' : fmt(res.rectLenM, 1) + '×' + fmt(res.rectWidthM, 1) + 'm'}</div><div class="cpheeo-kpi-sub">${dimTxt}</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'बूस्टर पंप ड्यूटी' : 'Clear Water Pump Duty'} (${res.pumpConfig})</div><div class="cpheeo-kpi-val">${fmt(res.kwPerPump, 1)} kW (${fmt(res.hpPerPump, 1)} HP)</div><div class="cpheeo-kpi-sub">Q = ${fmt(res.qPerPumpLps, 1)} L/s (${fmt(res.qPerPumpLpm, 0)} LPM) @ ${res.tdhM} m</div></div>
            <div class="cpheeo-kpi ${g.velocityOk ? 'ok' : 'warn'}"><div class="cpheeo-kpi-lbl">${isHi ? 'सम्प अप्रोच वेग (≤0.3 m/s)' : 'Sump Approach Vel (≤0.3)'}</div><div class="cpheeo-kpi-val">${fmt(g.approachVelMs, 3)} m/s</div><div class="cpheeo-kpi-sub">${g.velocityOk ? 'IS 1710 Vortex-Free OK' : 'Increase sump width/dia'}</div></div>
          </div>
          <div class="cpheeo-rule-box">
            <strong>CPHEEO Sec 5.2.7 (IS 1710 Sump Geometry) &amp; Sec 5.3:</strong>
            Floor Clearance C = <b>${fmt(g.floorClearanceM, 2)} m</b> (D/2) •
            Pump Spacing S = <b>${fmt(g.minSpacingM, 2)}–${fmt(g.maxSpacingM, 2)} m</b> (2–2.5D) •
            Rear Wall B ≤ <b>${fmt(g.rearClearanceMaxM, 2)} m</b> (0.75D) •
            Flat Approach Bay ≥ <b>${fmt(g.flatApproachMinM, 2)} m</b> (5D) •
            RCC Slab Top ≥ <b>0.75–1.0 m</b> above GL (or 1–2m above HFL), 500 mm manhole, 15-yr design period (land for 30 yrs).
          </div>`;
      }
    } else if (tab === 'oht') {
      const res = C.computeOhtDesign({
        dailyDemandMld: Number(getElVal('cpOhtDemand', 3.0)),
        schemeType: getElVal('cpOhtScheme', 'urban'),
        ohtSiteGl: Number(getElVal('cpOhtSiteGl', 100)),
        maxZoneGl: Number(getElVal('cpOhtMaxGl', 102)),
        minResidualHead: Number(getElVal('cpOhtMinRes', 17)),
        headlossM: Number(getElVal('cpOhtHf', 5)),
        ozPopulation: Number(getElVal('cpOhtOzPop', 25000)),
        cityPopulation: Number(getElVal('cpOhtCityPop', 200000))
      }, state.network, state.results);
      const intze = window.WaterLiteIntze ? window.WaterLiteIntze.designIntzeTank({
        capacityKl: res.designCapKl,
        stagingM: Math.min(26, res.recommendedStaging),
        seismicZone: getElVal('cpIntzeSeismic', 'III'),
        windSpeedMs: Number(getElVal('cpIntzeWind', 47)),
        sbcKpa: Number(getElVal('cpIntzeSbc', 120)),
        concreteGrade: getElVal('cpIntzeGrade', 'M30')
      }) : null;
      lastCpheeoCalc.oht = Object.assign({}, res, { intze });
      const box = document.getElementById('cpheeoOut_oht');
      if (box) {
        const structRowsHtml = intze ? intze.components.map((c) => `
          <tr>
            <td><b>${escHtml(c.name)}</b></td>
            <td>${escHtml(c.dims)}</td>
            <td>${escHtml(c.rebar)}</td>
            <td>${fmt(c.concM3, 2)} m³</td>
            <td>${c.steelKg.toLocaleString()} kg</td>
          </tr>`).join('') : '';
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'Intze OHT क्षमता व स्टेजिंग' : 'Intze OHT Cap & Staging'}</div><div class="cpheeo-kpi-val">${res.designCapKl} KL @ ${res.recommendedStaging}m</div><div class="cpheeo-kpi-sub">LSL ${fmt(res.lsl, 1)}m • FSL ${fmt(res.fsl, 1)}m • Bal ${fmt(res.balancingKl, 0)}+Fire ${fmt(res.fireReserveKl, 0)} KL</div></div>
            ${intze ? `
              <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'कुल RCC कंक्रीट व स्टील' : 'Total RCC & Steel'} (${intze.inputs.concreteGrade})</div><div class="cpheeo-kpi-val">${intze.totals.totalConcM3} m³ • ${intze.totals.totalSteelMT} MT</div><div class="cpheeo-kpi-sub">${intze.totals.avgSteelRatio} kg/m³ • ${intze.geometry.numCols} Cols Ø${intze.geometry.colDiaMm}mm</div></div>
              <div class="cpheeo-kpi ${intze.checks.wallCrackSafe ? 'ok' : 'warn'}"><div class="cpheeo-kpi-lbl">${isHi ? 'दीवार टेंशन व भूकंप/हवा' : 'Wall Tension & Lateral'}</div><div class="cpheeo-kpi-val">${intze.checks.wallStressMpa} / ${intze.checks.wallStressLimitMpa} MPa</div><div class="cpheeo-kpi-sub">${escHtml(intze.checks.governingCase)}</div></div>
              <div class="cpheeo-kpi ${intze.checks.sbcSafe ? 'ok' : 'warn'}"><div class="cpheeo-kpi-lbl">${isHi ? 'एन्युलर राफ़्ट SBC जांच' : 'Annular Raft Soil Check'}</div><div class="cpheeo-kpi-val">${intze.checks.qMaxKpa} / ${intze.checks.sbcPermSeismic} kPa</div><div class="cpheeo-kpi-sub">OD ${intze.geometry.raftOuterDiaM}m / ID ${intze.geometry.raftInnerDiaM}m (${intze.checks.sbcSafe ? 'SAFE' : 'CHECK'})</div></div>
            ` : ''}
          </div>
          ${intze ? `
            <div style="display:flex;gap:8px;align-items:center;margin:6px 0;flex-wrap:wrap">
              <button type="button" id="dlIntzeDxfBtn" class="btn-primary compact-btn">⬇ ${isHi ? 'AutoCAD Intze GA ड्राइंग (.DXF)' : 'AutoCAD Intze GA Drawing (.DXF)'}</button>
              <button type="button" id="dlIntzeXlsxBtn" class="btn-primary compact-btn">⬇ ${isHi ? 'Intze BBS व BOQ Excel (.XLSX)' : 'Intze BBS & BOQ Excel (.XLSX)'}</button>
              <span style="font-size:11px;color:#64748b">${isHi ? 'नोट: निर्माण/टेंडर से पहले स्ट्रक्चरल इंजीनियर द्वारा सत्यापन अनिवार्य।' : 'Note: Verify structural rebar with a licensed structural engineer before construction.'}</span>
            </div>
            <div style="margin:6px 0">${window.WaterLiteIntze.buildIntzeSVG(intze)}</div>
            <div class="cpheeo-table-wrap">
              <table class="cpheeo-table">
                <thead><tr><th>Intze Member (IS 3370/456)</th><th>Dimensions</th><th>Reinforcement</th><th>Concrete</th><th>Steel</th></tr></thead>
                <tbody>${structRowsHtml}</tbody>
              </table>
            </div>
          ` : ''}
          <div class="cpheeo-rule-box">
            <strong>CPHEEO Table 2.7 + IS 3370:2021 / IS 456 / IS 1893 Pt 2:</strong>
            LSL = Max GL (${fmt(res.maxZoneGl, 1)}m) + Min P (${res.minResidualM}m) + hf (${fmt(res.headlossM, 1)}m) = <b>${fmt(res.requiredLsl, 1)} m</b> •
            Max SWD Rule: ≤100 KL → <b>3m</b>, ≤1000 KL → <b>4m</b>, &gt;1000 KL → <b>5m</b>.
          </div>`;

        const dxfBtn = box.querySelector ? box.querySelector('#dlIntzeDxfBtn') : null;
        const xlsxBtn = box.querySelector ? box.querySelector('#dlIntzeXlsxBtn') : null;
        if (dxfBtn && intze) {
          dxfBtn.addEventListener('click', () => {
            const dxf = window.WaterLiteIntze.exportIntzeGADxf(intze);
            const blob = new Blob([dxf], { type: 'application/dxf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `intze-oht-${intze.geometry.actualCapKl}kl-ga.dxf`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 500);
            state.workflow.done.tank = true;
            updateWorkflowBarUI();
          });
        }
        if (xlsxBtn && intze) {
          xlsxBtn.addEventListener('click', () => {
            const bytes = window.WaterLiteIntze.buildIntzeBbsXlsxBytes(intze);
            const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `intze-oht-${intze.geometry.actualCapKl}kl-bbs.xlsx`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 500);
            state.workflow.done.tank = true;
            updateWorkflowBarUI();
          });
        }
      }
    } else if (tab === 'tubewell') {
      const res = C.computeTubewellDesign({
        dailyDemandMld: Number(getElVal('cpTwDemand', 3.0)),
        safeYieldLpm: Number(getElVal('cpTwYield', 1500)),
        pumpingHours: Number(getElVal('cpTwHours', 16)),
        staticWaterDepth: Number(getElVal('cpTwSwl', 15)),
        seasonalDrop: Number(getElVal('cpTwSeasonal', 3)),
        drawdown: Number(getElVal('cpTwDrawdown', 6)),
        deliveryHeight: Number(getElVal('cpTwDelivHead', 20)),
        risingMainLen: Number(getElVal('cpTwRmLen', 500)),
        hazenC: Number(getElVal('cpTwC', 140))
      });
      lastCpheeoCalc.tubewell = res;
      const velOk = res.risingVelMs >= 0.6 && res.risingVelMs <= 1.8;
      const box = document.getElementById('cpheeoOut_tubewell');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'आवश्यक ट्यूबवेल (W + S)' : 'Required Tubewells (W + S)'}</div><div class="cpheeo-kpi-val">${res.workingWells} W + ${res.standbyWells} S = ${res.totalWells}</div><div class="cpheeo-kpi-sub">${fmt(res.grossDailyKl, 0)} KLD (incl. ${res.gwLossPct}% GW loss)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'सबमर्सिबल पंप TDH व मोटर' : 'Submersible TDH & Motor'}</div><div class="cpheeo-kpi-val">${fmt(res.tdhM, 1)} m • ${fmt(res.kwPerPump, 1)} kW</div><div class="cpheeo-kpi-sub">${fmt(res.hpPerPump, 1)} HP (${res.powerPhase}) • Q=${fmt(res.qPerWellLps, 1)} L/s</div></div>
            <div class="cpheeo-kpi ${velOk ? 'ok' : 'warn'}"><div class="cpheeo-kpi-lbl">${isHi ? 'मितव्ययी राइज़िंग मेन व्यास' : 'Economical Rising Main'}</div><div class="cpheeo-kpi-val">Ø${res.risingDiaMm} mm DI K-9</div><div class="cpheeo-kpi-sub">V = ${fmt(res.risingVelMs, 2)} m/s • hf = ${fmt(res.risingHfM, 2)} m (${fmt(res.risingGradMPerKm, 1)} m/km)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'अनुशंसित कॉमन CWR (25% ESR)' : 'Recommended Common CWR'}</div><div class="cpheeo-kpi-val">${res.recommendedCwrKl} KL</div><div class="cpheeo-kpi-sub">Sp. Cap K = ${fmt(res.specificCapacityLpmPerM, 0)} LPM/m (Eq. 4.3)</div></div>
          </div>
          <div class="cpheeo-rule-box">
            <strong>CPHEEO Sec 2.8.1.17, 4.10 &amp; 5.4:</strong>
            ${isHi ? 'ट्यूबवेल को सीधे वितरण नेटवर्क में न जोड़ें — पहले कॉमन CWR (' + res.recommendedCwrKl + ' KL) फिर ESR/OHT में पंप करें। कुल भूजल हानि ≤11%, पंप हाउस छत ऊँचाई ≥5.5 m, बोरवेल आयु ≥25 वर्ष, और जल गुणवत्ता BIS IS 10500:2012 के अनुरूप हो।' : 'Never pump tubewells directly into distribution — pump to common CWR (' + res.recommendedCwrKl + ' KL) then ESR/OHT. Max groundwater loss ≤11%, pump house ceiling ≥5.5 m, well design life ≥25 yrs, water quality per BIS IS 10500:2012.'}
          </div>`;
      }
    } else if (tab === 'population' && window.WaterLiteDprSuite) {
      const D = window.WaterLiteDprSuite;
      if (!opts || !opts.skipTables) renderPopEditableTables();
      const satDens = Number(getElVal('cpPopSatDens', 1880));
      const wardModel = D.computeWardPopulationModel(state.popWards, null, { saturationDensity: satDens });
      const areaHaInput = Number(getElVal('cpPopAreaHa', 450));
      const effAreaHa = wardModel.wardCount > 0 ? wardModel.totalAreaHa : areaHaInput;
      const selMethod = getElVal('cpPopMethod', 'recommended');
      const floatingPct = Number(getElVal('cpPopFloatingPct', 5));
      const pf = D.computePopulationForecast({
        censusSeries: state.popCensus,
        censusText: getElVal('cpPopCensus', ''),
        projectCurrentPop: wardModel.wardCount > 0 ? wardModel.totalCurPop : 0,
        selectedMethod: selMethod === 'recommended' ? null : selMethod,
        baseYear: Number(getElVal('cpPopBaseYr', 2026)),
        areaHa: effAreaHa,
        maxDensityPpha: satDens,
        lpcd: Number(getElVal('cpPopLpcd', 135)),
        floatingPct,
        lossPct: getElVal('cpDesSourceType', 'surface') === 'groundwater' ? 11 : 15,
        peakFactor: Number(getElVal('cpDesPeakFactor', 2.5))
      });
      const stage = getElVal('cpPopStage', 'ult');
      const stageMld = stage === 'base' ? pf.baseMld : stage === 'inter' ? pf.interMld : pf.ultMld;
      const allocMethod = getElVal('cpPopAllocMethod', 'pipeLength');
      const alloc = D.allocateNodalDemands(state.network, {
        method: allocMethod,
        totalDemandMld: stageMld,
        results: state.results
      });
      lastCpheeoCalc.population = { pf, wardModel, alloc, stageMld };

      const wardSumEl = document.getElementById('popWardSummary');
      if (wardSumEl) {
        wardSumEl.textContent = wardModel.wardCount > 0
          ? (isHi
            ? `${wardModel.wardCount} वार्ड • प्रोजेक्ट आबादी: ${wardModel.totalCurPop.toLocaleString()} • कुल क्षेत्रफल: ${wardModel.totalAreaHa} ha • चरित्र-वार +30 वर्ष: ${wardModel.totalUlt.toLocaleString()} (×${wardModel.effectiveUltRatio})`
            : `${wardModel.wardCount} wards • Project Pop: ${wardModel.totalCurPop.toLocaleString()} • Area: ${wardModel.totalAreaHa} ha • Character +30 yr: ${wardModel.totalUlt.toLocaleString()} (×${wardModel.effectiveUltRatio})`)
          : (isHi ? 'कोई वार्ड नहीं — सीधे ULB जनगणना से प्रक्षेपण' : 'No wards — projecting directly from ULB census');
      }

      const projRowsHtml = pf.methods.map((m) => {
        const isSel = m.key === pf.selectedKey;
        return `
        <tr class="pop-method-row${isSel ? ' selected' : ''}" data-pmethod="${m.key}">
          <td><input type="radio" name="cpPopMethodRadio" value="${m.key}" ${isSel ? 'checked' : ''} style="margin-right:5px;vertical-align:middle"/><span class="pop-swatch" style="background:${m.color}"></span>${escHtml(isHi ? m.hi : m.name)}${m.key === pf.recommendedKey ? ' <span class="cpheeo-badge ok">CPHEEO Rec.</span>' : ''}</td>
          <td>${m.projectBase.toLocaleString()}</td>
          <td>${m.projectInter.toLocaleString()}</td>
          <td><b>${m.projectUlt.toLocaleString()}</b></td>
          <td>${m.ratioToLast.toFixed(2)}×</td>
          <td>${m.exceedsSaturation ? '<span class="cpheeo-badge warn">Capped (' + pf.saturationPop.toLocaleString() + ')</span>' : '<span class="cpheeo-badge ok">OK</span>'}</td>
        </tr>`;
      }).join('');

      const cityRowsHtml = pf.methods.map((m) => {
        const isSel = m.key === pf.selectedKey;
        return `
        <tr class="pop-method-row${isSel ? ' selected' : ''}" data-pmethod="${m.key}">
          <td><span class="pop-swatch" style="background:${m.color}"></span>${escHtml(isHi ? m.shortName : m.shortName)}</td>
          <td>${m.base.toLocaleString()}</td>
          <td>${m.intermediate.toLocaleString()}</td>
          <td><b>${m.ultimate.toLocaleString()}</b></td>
          <td>${m.ratioToLast.toFixed(2)}×</td>
          <td>${m.cagrPct.toFixed(2)}%</td>
        </tr>`;
      }).join('');

      const allWarnings = [...(pf.warnings || []), ...(wardModel.advisories || [])];
      const warnHtml = allWarnings.length
        ? `<div class="pop-warn-box">${allWarnings.map((w) => `<div>⚠ ${escHtml(isHi ? w.hi : w.en)}</div>`).join('')}</div>`
        : '';

      const lastCen = pf.series[pf.series.length - 1];
      const firstCen = pf.series[0];
      const decSpanCount = Math.max(1, pf.series.length - 1);
      const sSign = pf.sAvgChangePct >= 0 ? '+' : '';
      const statsText = isHi
        ? `X = ${Math.round(pf.xBar).toLocaleString()} /दशक, Y = ${Math.round(pf.yBar).toLocaleString()}, r = ${pf.rGeomPct.toFixed(2)}% /दशक, S = ${sSign}${pf.sAvgChangePct.toFixed(2)}% /दशक (Census ${firstCen.year}–${lastCen.year}, ${decSpanCount} अंतराल)`
        : `X = ${Math.round(pf.xBar).toLocaleString()} /dec, Y = ${Math.round(pf.yBar).toLocaleString()}, r = ${pf.rGeomPct.toFixed(2)}% /dec, S = ${sSign}${pf.sAvgChangePct.toFixed(2)}% /dec (Census ${firstCen.year}–${lastCen.year}, ${decSpanCount} intervals)`;

      const svgChart = D.buildPopulationChartSVG(pf);
      const box = document.getElementById('cpheeoOut_population');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? `प्रोजेक्ट अंतिम आबादी (${pf.ultYear})` : `Project Ult Pop (${pf.ultYear})`}</div><div class="cpheeo-kpi-val">${pf.designPopUlt.toLocaleString()}</div><div class="cpheeo-kpi-sub">Base ${pf.designPopBase.toLocaleString()} • +15yr ${pf.designPopInter.toLocaleString()}</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? `डिज़ाइन माँग (+${pf.floatingPct}% Floating)` : `Design Demand (+${pf.floatingPct}% Floating)`}</div><div class="cpheeo-kpi-val">${fmt(stageMld, 2)} MLD</div><div class="cpheeo-kpi-sub">${fmt(stageMld * (1000 / 86.4), 2)} L/s • Peak ${fmt(pf.ultPeakLps, 1)} L/s</div></div>
            <div class="cpheeo-kpi ${pf.saturationTriggered ? 'warn' : 'ok'}"><div class="cpheeo-kpi-lbl">${isHi ? 'सैचुरेशन सीमा' : 'Saturation Ceiling'}</div><div class="cpheeo-kpi-val">${pf.saturationPop.toLocaleString()}</div><div class="cpheeo-kpi-sub">${pf.areaHa} ha × ${pf.maxDensityPpha} /ha</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'नोडल लोड वितरण' : 'Nodal Load Allocation'}</div><div class="cpheeo-kpi-val">${alloc.junctionCount} J</div><div class="cpheeo-kpi-sub">${fmt(alloc.minDemandLps, 3)}–${fmt(alloc.maxDemandLps, 3)} L/s (${allocMethod})</div></div>
          </div>
          <div class="cpheeo-table-wrap">
            <table class="cpheeo-table">
              <thead><tr><th>${isHi ? 'प्रोजेक्ट विधि (चुनने हेतु क्लिक करें)' : 'Project Method (Click to Select)'}</th><th>Base (${pf.baseYear})</th><th>+15 yr (${pf.interYear})</th><th>+30 yr (${pf.ultYear})</th><th>×</th><th>${isHi ? 'सैचुरेशन' : 'Saturation'}</th></tr></thead>
              <tbody>${projRowsHtml}</tbody>
            </table>
          </div>
          <div class="pop-stats-line">${escHtml(statsText)}</div>
          ${warnHtml}
          <div class="pop-chart-grid">
            <div class="pop-chart-card">
              ${svgChart}
              <div class="pop-chart-caption">${isHi ? 'चित्र: ऐतिहासिक ULB जनगणना (बिंदु) और सभी 6 CPHEEO विधियों से +30 वर्ष प्रक्षेपण कर्व।' : 'Chart: Historical ULB census (dots) and all 6 CPHEEO +30 yr projection curves.'}</div>
            </div>
            <div class="cpheeo-table-wrap" style="max-height:240px">
              <table class="cpheeo-table">
                <thead><tr><th colspan="6">${isHi ? `पूरे शहर (ULB) की आबादी (Census ${lastCen.year}: ${lastCen.pop.toLocaleString()})` : `Whole City (ULB) Pop (Census ${lastCen.year}: ${lastCen.pop.toLocaleString()})`}</th></tr><tr><th>${isHi ? 'विधि' : 'Method'}</th><th>${pf.baseYear}</th><th>${pf.interYear}</th><th>${pf.ultYear}</th><th>×</th><th>%/yr</th></tr></thead>
                <tbody>${cityRowsHtml}</tbody>
              </table>
            </div>
          </div>
          <div class="cpheeo-rule-box">
            <strong>CPHEEO Ch. 2 (Annex 2.7 &amp; 2.8):</strong>
            ${isHi ? 'वार्ड-वार आबादी, पूरे शहर की जनगणना व 6 विधियों की एक साथ तुलना। किसी भी विधि की पंक्ति पर क्लिक कर चुनें, फिर नीचे Apply दबाकर सभी जंक्शनों पर लोड लागू करें।' : 'Ward-wise population, ULB census table, and 6-method visual comparison. Click any method row to select, then click Apply to allocate nodal demands onto the live network.'}
          </div>`;

        box.querySelectorAll('.pop-method-row').forEach((tr) => {
          tr.addEventListener('click', () => {
            const mKey = tr.getAttribute('data-pmethod');
            if (mKey) {
              setElVal('cpPopMethod', mKey);
              renderCpheeoTab('population');
            }
          });
        });
      }
    } else if (tab === 'lsection' && window.WaterLiteDprSuite) {
      const D = window.WaterLiteDprSuite;
      const prof = D.extractTrunkProfile(state.network, state.results, {
        isSewer: state.simMode === 'sewer' || Boolean(state.results && state.results.isSewer),
        startNodeId: getElVal('cpLsecStart', ''),
        endNodeId: getElVal('cpLsecEnd', ''),
        vExag: Number(getElVal('cpLsecVExag', 10))
      });
      lastCpheeoCalc.lsection = prof;
      const box = document.getElementById('cpheeoOut_lsection');
      if (box) {
        if (!prof.ok) {
          box.innerHTML = `<div class="alert-item warn">${escHtml(prof.error)}</div>`;
        } else {
          const rowsHtml = prof.stations.slice(0, 40).map((s, idx) => {
            const seg = idx > 0 ? prof.segments[idx - 1] : null;
            return `<tr>
              <td><b>${escHtml(s.label)}</b></td>
              <td>${fmt(s.chainage, 1)} m</td>
              <td>${fmt(s.gl, 2)} m</td>
              <td>${fmt(s.il, 2)} m</td>
              <td>${fmt(s.depth, 2)} m</td>
              <td>${seg ? `Ø${seg.diameter} ${escHtml(seg.material)} (${seg.slopeRatio})` : '—'}</td>
              <td>${prof.isSewer ? (seg && seg.depthRatio !== null ? `d/D ${seg.depthRatio}` : '—') : (s.hgl !== null ? `HGL ${fmt(s.hgl, 1)}m (P=${fmt(s.pressure, 1)}m)` : '—')}</td>
            </tr>`;
          }).join('');
          box.innerHTML = `
            <div class="cpheeo-kpi-grid">
              <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'ट्रंक लंबाई' : 'Trunk Length'}</div><div class="cpheeo-kpi-val">${fmt(prof.totalLengthM, 1)} m</div><div class="cpheeo-kpi-sub">${prof.stationCount} ${isHi ? 'स्टेशन / मैनहोल' : 'Stations / Manholes'}</div></div>
              <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'अधिकतम खुदाई गहराई' : 'Max Cutting Depth'}</div><div class="cpheeo-kpi-val">${fmt(prof.maxDepth, 2)} m</div><div class="cpheeo-kpi-sub">Datum ${fmt(prof.datum, 1)} m • V-Scale ${prof.vExag}×</div></div>
              <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'प्रोफ़ाइल प्रकार' : 'Profile Mode'}</div><div class="cpheeo-kpi-val">${prof.isSewer ? 'Gravity Sewer' : 'Water Trunk + HGL'}</div><div class="cpheeo-kpi-sub">AutoCAD R12 DXF (7-Row Datum)</div></div>
            </div>
            <div style="margin:6px 0">${D.buildLSectionSVG(prof)}</div>
            <div class="cpheeo-table-wrap">
              <table class="cpheeo-table">
                <thead><tr><th>Station</th><th>Chainage</th><th>GL</th><th>IL</th><th>Depth</th><th>Pipe / Slope</th><th>${prof.isSewer ? 'Fill d/D' : 'HGL / Press'}</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>`;
        }
      }
    } else if (tab === 'dpr' && window.WaterLiteDprSuite) {
      const D = window.WaterLiteDprSuite;
      const popCalc = lastCpheeoCalc.population ? lastCpheeoCalc.population.pf : D.computePopulationForecast({
        censusText: getElVal('cpPopCensus', ''),
        baseYear: Number(getElVal('cpPopBaseYr', 2026)),
        areaHa: Number(getElVal('cpPopAreaHa', 450)),
        maxDensityPpha: Number(getElVal('cpPopSatDens', 350)),
        lpcd: Number(getElVal('cpPopLpcd', 135))
      });
      const est = D.computeDprEstimate(state.network, state.results, {
        projectName: getElVal('cpDprProjName', 'Municipal Water Supply Scheme DPR'),
        isSewer: state.simMode === 'sewer',
        popForecast: popCalc,
        sor: {
          ohtRatePerKl: Number(getElVal('cpDprOhtRate', 24500)),
          cwrRatePerKl: Number(getElVal('cpDprCwrRate', 16800)),
          excavationRateM3: Number(getElVal('cpDprExcavRate', 285)),
          hscUnitRate: Number(getElVal('cpDprHscRate', 4800)),
          gstPct: Number(getElVal('cpDprGstPct', 18))
        }
      });
      lastCpheeoCalc.dpr = est;
      const c = est.costs;
      const pipeRowsHtml = est.pipeRows.slice(0, 20).map((r) => `
        <tr>
          <td>Ø${r.diameter} mm ${escHtml(r.material)}</td>
          <td>${r.count}</td>
          <td>${fmt(r.lengthM, 1)} m</td>
          <td>₹${r.ratePerM.toLocaleString()}</td>
          <td><b>₹${(r.amount / 1e5).toFixed(2)} L</b></td>
        </tr>`).join('');
      const box = document.getElementById('cpheeoOut_dpr');
      if (box) {
        box.innerHTML = `
          <div class="cpheeo-kpi-grid">
            <div class="cpheeo-kpi highlight"><div class="cpheeo-kpi-lbl">${isHi ? 'कुल DPR परियोजना लागत' : 'Grand Total DPR Cost'}</div><div class="cpheeo-kpi-val">₹${fmt(c.grandTotalCrores, 2)} Cr</div><div class="cpheeo-kpi-sub">₹${fmt(c.grandTotalLakhs, 2)} Lakhs (incl. GST ${est.sor.gstPct}%)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'पाइप नेटवर्क व खुदाई' : 'Pipes + Earthwork'}</div><div class="cpheeo-kpi-val">₹${fmt((c.pipeCost + c.excavCost + c.beddingCost + c.roadRestoreCost) / 1e5, 1)} L</div><div class="cpheeo-kpi-sub">${est.totalPipeLenKm} km (${est.pipeRows.length} sizes)</div></div>
            <div class="cpheeo-kpi"><div class="cpheeo-kpi-lbl">${isHi ? 'OHT, CWR, TW, DMA व FHTC' : 'Structures, Valves & E&M'}</div><div class="cpheeo-kpi-val">₹${fmt(c.structuresCost / 1e5, 1)} L</div><div class="cpheeo-kpi-sub">${est.structureRows.length} Civil/E&M heads</div></div>
            <div class="cpheeo-kpi ok"><div class="cpheeo-kpi-lbl">${isHi ? 'प्रति व्यक्ति लागत' : 'Per-Capita Cost'}</div><div class="cpheeo-kpi-val">₹${c.perCapitaInr.toLocaleString()}</div><div class="cpheeo-kpi-sub">${est.designPop.toLocaleString()} persons • ${fmt(est.designMld, 2)} MLD</div></div>
          </div>
          <div class="cpheeo-table-wrap">
            <table class="cpheeo-table">
              <thead><tr><th>Pipe Dia &amp; Material</th><th>Links</th><th>Length</th><th>SOR Rate/m</th><th>Amount</th></tr></thead>
              <tbody>${pipeRowsHtml}</tbody>
            </table>
          </div>
          <div class="cpheeo-rule-box">
            <strong>${isHi ? '5-शीट लाइव-फ़ॉर्मूला Excel (.xlsx):' : '5-Sheet Live-Formula Excel (.xlsx):'}</strong>
            <code>Abstract_Summary</code> • <code>Technical_Statement</code> • <code>Pipe_BOQ</code> • <code>Structures_EM</code> • <code>SOR_Rates</code> —
            ${isHi ? 'Excel में SOR_Rates शीट का कोई भी रेट बदलते ही पूरा एस्टिमेट व GST स्वतः री-कैलकुलेट होगा!' : 'Editing any rate in SOR_Rates recalculates the entire BOQ, GST, and Grand Abstract live in Microsoft Excel!'}
          </div>`;
      }
    } else if (tab === 'export') {
      lastCpheeoCalc.export = { ok: true };
      const box = document.getElementById('cpheeoOut_export');
      if (box) {
        box.innerHTML = `
          <div class="export-hub-grid">
            <div class="export-hub-card">
              <div><div class="export-hub-title">📑 ${isHi ? 'DPR एस्टिमेट Excel (.xlsx)' : 'Live-Formula DPR Excel (.xlsx)'}</div><div class="export-hub-desc">${isHi ? '5 लिंक्ड शीट्स: Abstract, Technical, Pipe BOQ, E&M, SOR' : '5 linked sheets: Abstract, Technical, Pipe BOQ, E&M, SOR'}</div></div>
              <button type="button" class="btn-primary compact-btn" data-exphub="dpr">⬇ .XLSX</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">📈 ${isHi ? 'AutoCAD L-Section (.dxf)' : 'AutoCAD L-Section (.dxf)'}</div><div class="export-hub-desc">${isHi ? '7-रो PHE डेटम टेबल सहित सीवर/वॉटर ट्रंक प्रोफ़ाइल' : 'Sewer/Water trunk profile with 7-row PHE datum table'}</div></div>
              <button type="button" class="btn-primary compact-btn" data-exphub="lsec">⬇ L-Sec DXF</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">📐 ${isHi ? 'AutoCAD नेटवर्क प्लान (.dxf)' : 'AutoCAD Network Plan (.dxf)'}</div><div class="export-hub-desc">${isHi ? 'संपूर्ण जियो-रेफ़रेंस्ड पाइप, नोड व लेबल ड्राइंग' : 'Full georeferenced pipes, nodes & labels CAD drawing'}</div></div>
              <button type="button" class="btn-ghost compact-btn" data-exphub="dxf">⬇ Plan DXF</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">🌍 ${isHi ? 'Google Earth (.kml)' : 'Google Earth (.kml)'}</div><div class="export-hub-desc">${isHi ? 'फ़्लो एरो, प्रेशर/ज़ोन रंग व क्लिकेबल पॉपअप' : 'Flow arrows, pressure/zone colors & interactive popups'}</div></div>
              <button type="button" class="btn-ghost compact-btn" data-exphub="kml">⬇ .KML</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">💧 ${isHi ? 'EPANET 2.2 / WaterGEMS (.inp)' : 'EPANET 2.2 / WaterGEMS (.inp)'}</div><div class="export-hub-desc">${isHi ? 'अन्य हाइड्रॉलिक सॉफ़्टवेयर के लिए मानक मॉडल फ़ाइल' : 'Standard hydraulic interchange file'}</div></div>
              <button type="button" class="btn-ghost compact-btn" data-exphub="inp">⬇ .INP</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">📊 ${isHi ? 'हाइड्रॉलिक परिणाम (.csv)' : 'Hydraulic Results (.csv)'}</div><div class="export-hub-desc">${isHi ? 'सभी नोड्स व पाइपों की विस्तृत गणना तालिका' : 'Complete nodes & pipes computed summary table'}</div></div>
              <button type="button" class="btn-ghost compact-btn" data-exphub="csv">⬇ .CSV</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">💾 ${isHi ? 'WaterLite प्रोजेक्ट (.json)' : 'WaterLite Project (.json)'}</div><div class="export-hub-desc">${isHi ? 'बैरियर, क्रॉसिंग, ज़ोन घेरे व सेटिंग्स सहित बैकअप' : 'Full project backup incl. barriers, crossings & zones'}</div></div>
              <button type="button" class="btn-ghost compact-btn" data-exphub="json">⬇ .JSON</button>
            </div>
            <div class="export-hub-card">
              <div><div class="export-hub-title">🗺️ ${isHi ? 'मैप PNG स्नैपशॉट व ऑफ़लाइन मैप' : 'Map PNG Snapshot & Offline Map'}</div><div class="export-hub-desc">${isHi ? 'हाई-रेज़ॉल्यूशन इमेज (मार्किंग सहित या बिना)' : 'High-res PNG export with or without markings'}</div></div>
              <button type="button" class="btn-ghost compact-btn" data-exphub="png">🗺️ PNG / Map</button>
            </div>
          </div>`;
        if (box.querySelectorAll) {
          box.querySelectorAll('button[data-exphub]').forEach((b) => {
            b.addEventListener('click', () => {
              const kind = b.dataset.exphub;
              state.workflow.done.export = true;
              updateWorkflowBarUI();
              if (kind === 'dpr') { switchCpheeoTab('dpr'); applyCurrentCpheeoAction(); switchCpheeoTab('export'); }
              else if (kind === 'lsec') { switchCpheeoTab('lsection'); applyCurrentCpheeoAction(); switchCpheeoTab('export'); }
              else if (kind === 'dxf') exportDxfFile();
              else if (kind === 'kml') exportKmlFile();
              else if (kind === 'inp') exportInpFile();
              else if (kind === 'csv') exportCsv();
              else if (kind === 'json') saveJson();
              else if (kind === 'png') { closeCpheeoModal(); openOfflineMapModal(); }
            });
          });
        }
      }
    }
  }

  function applyCurrentCpheeoAction() {
    if (!state.network || !window.WaterLiteCpheeo) return;
    if (!lastCpheeoCalc[activeCpheeoTab]) renderCpheeoTab(activeCpheeoTab);
    const data = lastCpheeoCalc[activeCpheeoTab];
    if (!data) return;

    if (activeCpheeoTab === 'design') {
      pushHistory();
      state.network.settings = state.network.settings || {};
      state.network.settings.minPressure = data.minResidualM;
      state.network.settings.maxVelocity = 2.0;
      const junctions = state.network.nodes.filter((n) => n.type === 'junction');
      if (junctions.length > 0 && data.avgFlowLps > 0) {
        const perJ = Number((data.avgFlowLps / junctions.length).toFixed(4));
        junctions.forEach((n) => { n.demand = perJ; });
      }
      closeCpheeoModal();
      runSimulation();
    } else if (activeCpheeoTab === 'zoning') {
      pushHistory();
      closeCpheeoModal();
      runAutoZoning({ switchView: true, render: true });
    } else if (activeCpheeoTab === 'dma') {
      pushHistory();
      const dByIdx = new Map(data.dmas.map((d) => [d.index, d]));
      state.network.nodes.forEach((n) => {
        const d = dByIdx.get(data.nodeDmaMap.get(n.id) ?? 0);
        if (d) { n.dmaId = d.dmaId; n.dmaColor = d.color; }
      });
      state.network.links.forEach((l) => {
        const d = dByIdx.get(data.linkDmaMap.get(l.id) ?? 0);
        if (d) { l.dmaId = d.dmaId; l.dmaColor = d.color; }
      });
      state.display.nodeColor = 'dma';
      state.display.pipeColor = 'dma';
      nodeColorMode.value = 'dma';
      pipeColorMode.value = 'dma';
      closeCpheeoModal();
      renderAll();
    } else if (activeCpheeoTab === 'cwr') {
      pushHistory();
      const b = getNetworkCenterOffset(-120, -60);
      const id = nextId('R', state.network.nodes);
      const gl = Number(getElVal('cpOhtSiteGl', 100));
      state.network.nodes.push({
        id, type: 'reservoir', label: `CWR-${data.designCapKl}KL`,
        x: b.x, y: b.y, elevation: gl, head: Number((gl + data.swd).toFixed(2)), demand: 0
      });
      state.selected = { kind: 'node', id };
      closeCpheeoModal();
      invalidateResults();
      renderAll();
    } else if (activeCpheeoTab === 'oht') {
      pushHistory();
      const b = getNetworkCenterOffset(0, -100);
      const id = nextId('T', state.network.nodes);
      const initLvl = Number((data.swd * 0.75).toFixed(2));
      state.network.nodes.push({
        id, type: 'tank', label: `OHT-${data.designCapKl}KL`,
        x: b.x, y: b.y,
        elevation: Number(data.lsl.toFixed(2)),
        initialLevel: initLvl,
        minLevel: Number(Math.max(0.5, data.fireDepthM).toFixed(2)),
        maxLevel: Number(data.swd.toFixed(2)),
        diameter: Number(data.tankDiaM.toFixed(2)),
        demand: 0
      });
      state.selected = { kind: 'node', id };
      closeCpheeoModal();
      invalidateResults();
      renderAll();
    } else if (activeCpheeoTab === 'tubewell') {
      pushHistory();
      const b = getNetworkCenterOffset(-160, 40);
      const twId = nextId('R', state.network.nodes);
      const delId = nextId('J', state.network.nodes);
      const pmId = nextId('PMP', state.network.links);
      const twGl = Number(getElVal('cpOhtSiteGl', 100));
      state.network.nodes.push({
        id: twId, type: 'reservoir', label: `TW-${data.safeYieldLpm}LPM`,
        x: b.x, y: b.y,
        elevation: Number((twGl - data.pumpingWaterLevelDepth).toFixed(2)),
        head: Number((twGl - data.pumpingWaterLevelDepth).toFixed(2)),
        demand: 0
      });
      state.network.nodes.push({
        id: delId, type: 'junction', label: `TW-Out`,
        x: b.x + 110, y: b.y, elevation: twGl, demand: 0
      });
      state.network.links.push({
        id: pmId, type: 'pump', label: `TW-Pump`,
        from: twId, to: delId,
        designFlow: Number(data.qPerWellLps.toFixed(2)),
        designHead: Number(data.tdhM.toFixed(1)),
        efficiency: 72,
        status: 'open'
      });
      state.selected = { kind: 'link', id: pmId };
      closeCpheeoModal();
      invalidateResults();
      renderAll();
    } else if (activeCpheeoTab === 'population' && window.WaterLiteDprSuite) {
      pushHistory();
      const updated = window.WaterLiteDprSuite.applyNodalDemands(state.network, data.alloc);
      state.workflow.finalizedPop = data.pf.designPopUlt;
      state.workflow.finalizedMld = data.stageMld;
      state.workflow.done.population = true;
      setElVal('cpDesPop', data.pf.designPopUlt);
      setElVal('cpDesCityPop', Math.max(data.pf.designPopUlt, 50000));
      closeCpheeoModal();
      runSimulation();
      updateWorkflowBarUI();
      showHint(state.lang === 'hi'
        ? `👥 चरण ② फाइनल: ${updated} जंक्शनों पर ${fmt(data.stageMld, 2)} MLD लोड (${data.alloc.method}) लागू हुआ!`
        : `👥 Stage ② Finalized: Applied ${fmt(data.stageMld, 2)} MLD across ${updated} junctions (${data.alloc.method})!`, false);
    } else if (activeCpheeoTab === 'lsection' && window.WaterLiteDprSuite) {
      if (!data.ok) return;
      const dxf = window.WaterLiteDprSuite.exportLSectionDXF(data);
      const blob = new Blob([dxf], { type: 'application/dxf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(state.network.name || 'waterlite').toLowerCase().replace(/\s+/g, '-')}-lsection.dxf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 500);
      state.workflow.done.export = true;
      updateWorkflowBarUI();
      showHint(state.lang === 'hi' ? `📈 AutoCAD L-Section DXF एक्सपोर्ट हुआ (${data.totalLengthM} m)!` : `📈 Exported AutoCAD L-Section DXF (${data.totalLengthM} m)!`, false);
    } else if (activeCpheeoTab === 'dpr' && window.WaterLiteDprSuite) {
      const xlsxBytes = window.WaterLiteDprSuite.buildDprXlsxBytes(data);
      const blob = new Blob([xlsxBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(data.projectName || 'waterlite-dpr').toLowerCase().replace(/[^a-z0-9]+/gi, '-')}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 500);
      state.workflow.done.dpr = true;
      updateWorkflowBarUI();
      showHint(state.lang === 'hi' ? `📑 लाइव-फ़ॉर्मूला DPR Excel (.xlsx) डाउनलोड हुआ (₹${fmt(data.costs.grandTotalCrores, 2)} Cr)!` : `📑 Downloaded Live-Formula DPR Excel (.xlsx) (₹${fmt(data.costs.grandTotalCrores, 2)} Cr)!`, false);
    } else if (activeCpheeoTab === 'export') {
      state.workflow.done.export = true;
      updateWorkflowBarUI();
      exportDxfFile();
    }
  }

  function getNetworkCenterOffset(dx, dy) {
    const nodes = state.network && state.network.nodes ? state.network.nodes : [];
    if (!nodes.length) return { x: 240 + dx, y: 200 + dy };
    let sx = 0, sy = 0;
    nodes.forEach((n) => { sx += n.x; sy += n.y; });
    return { x: Math.round(sx / nodes.length + dx), y: Math.round(sy / nodes.length + dy) };
  }

  function exportCpheeoCsvReport() {
    if (!lastCpheeoCalc[activeCpheeoTab]) renderCpheeoTab(activeCpheeoTab);
    const data = lastCpheeoCalc[activeCpheeoTab];
    if (!data) return;
    const rows = [[`WaterLite CPHEEO Engineering Report — ${activeCpheeoTab.toUpperCase()}`], []];
    if (activeCpheeoTab === 'zoning' && data.zones) {
      rows.push(['Zone', 'Junctions', 'Sources', 'Demand_MLD', 'Demand_Lps', 'Min_GL_m', 'Max_GL_m', 'Delta_GL_m', 'Commanding_LSL_m', 'Staging_m', 'ESR_KL', 'PRV_BPT_Required']);
      data.zones.forEach((z) => rows.push([z.zoneId, z.junctionCount, z.sourceCount, z.demandMld.toFixed(3), z.demandLps.toFixed(2), z.minGl.toFixed(2), z.maxGl.toFixed(2), z.glSpread.toFixed(2), z.commandingLsl.toFixed(2), z.suggestedStaging, z.suggestedEsrKl, z.needsPrvBpt ? 'YES' : 'NO']));
    } else if (activeCpheeoTab === 'dma' && data.dmas) {
      rows.push(['DMA', 'Connections_HSC', 'Population', 'Junctions', 'Demand_MLD', 'Pipe_Length_km', 'Delta_GL_m', 'Boundary_Shut_Valves', 'Repair_Valves', 'Critical_Node', 'Min_Pressure_m']);
      data.dmas.forEach((d) => rows.push([d.dmaId, d.hsc, d.population, d.junctions, d.demandMld.toFixed(3), d.pipeLenKm.toFixed(3), d.glSpread.toFixed(2), d.isolationValvesToClose, d.repairValvesNeeded, d.criticalNode, d.minPressure !== null ? d.minPressure.toFixed(2) : '']));
    } else if (activeCpheeoTab === 'population' && data.pf && data.pf.methods) {
      rows.push(['Method', `Project_${data.pf.baseYear}`, `Project_${data.pf.interYear}`, `Project_${data.pf.ultYear}`, `City_${data.pf.baseYear}`, `City_${data.pf.interYear}`, `City_${data.pf.ultYear}`, 'Ratio_x', 'CAGR_Pct']);
      data.pf.methods.forEach((m) => rows.push([m.name, m.projectBase, m.projectInter, m.projectUlt, m.base, m.intermediate, m.ultimate, m.ratioToLast, m.cagrPct]));
    } else {
      rows.push(['Parameter', 'Value']);
      Object.entries(data).forEach(([k, v]) => {
        if (v !== null && typeof v !== 'object') rows.push([k, typeof v === 'number' ? Number(v.toFixed(4)) : v]);
      });
    }
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `waterlite_cpheeo_${activeCpheeoTab}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function openCpheeoModal(tab = activeCpheeoTab) {
    if (!cpheeoToolsModal) return;
    syncCpheeoInputsFromNetwork();
    cpheeoToolsModal.classList.remove('hidden');
    switchCpheeoTab(tab);
  }

  function closeCpheeoModal() {
    if (cpheeoToolsModal) cpheeoToolsModal.classList.add('hidden');
  }

  WF_STAGES.forEach((st) => {
    const btn = document.getElementById(`wfStep_${st}`);
    if (btn) btn.addEventListener('click', () => goToWorkflowStage(st));
  });
  const wfNextBtnEl = document.getElementById('wfNextBtn');
  if (wfNextBtnEl) wfNextBtnEl.addEventListener('click', finalizeCurrentWorkflowStage);
  const cpheeoPrevStageBtnEl = document.getElementById('cpheeoPrevStageBtn');
  if (cpheeoPrevStageBtnEl) {
    cpheeoPrevStageBtnEl.addEventListener('click', () => {
      const idx = WF_STAGES.indexOf(state.workflow.stage);
      if (idx > 0) goToWorkflowStage(WF_STAGES[idx - 1]);
    });
  }
  const cpheeoNextStageBtnEl = document.getElementById('cpheeoNextStageBtn');
  if (cpheeoNextStageBtnEl) cpheeoNextStageBtnEl.addEventListener('click', finalizeCurrentWorkflowStage);
  const cpOhtZoneSelEl = document.getElementById('cpOhtZoneSelect');
  if (cpOhtZoneSelEl) {
    cpOhtZoneSelEl.addEventListener('change', () => {
      syncOhtFromSelectedZone();
      renderCpheeoTab('oht');
    });
  }
  const closeCpheeoModalBtnEl = document.getElementById('closeCpheeoModalBtn');
  if (closeCpheeoModalBtnEl) closeCpheeoModalBtnEl.addEventListener('click', closeCpheeoModal);
  const closeCpheeoBtnEl = document.getElementById('closeCpheeoBtn');
  if (closeCpheeoBtnEl) closeCpheeoBtnEl.addEventListener('click', closeCpheeoModal);
  if (cpheeoToolsModal) cpheeoToolsModal.addEventListener('click', (e) => { if (e.target === cpheeoToolsModal) closeCpheeoModal(); });
  const cpheeoSyncNetBtnEl = document.getElementById('cpheeoSyncNetBtn');
  if (cpheeoSyncNetBtnEl) cpheeoSyncNetBtnEl.addEventListener('click', () => { syncCpheeoInputsFromNetwork(); renderCpheeoTab(activeCpheeoTab); });
  const cpheeoExportCsvBtnEl = document.getElementById('cpheeoExportCsvBtn');
  if (cpheeoExportCsvBtnEl) cpheeoExportCsvBtnEl.addEventListener('click', exportCpheeoCsvReport);
  const cpheeoApplyBtnEl = document.getElementById('cpheeoApplyBtn');
  if (cpheeoApplyBtnEl) cpheeoApplyBtnEl.addEventListener('click', applyCurrentCpheeoAction);

  const cpheeoTabsBarEl = document.getElementById('cpheeoTabsBar');
  if (cpheeoTabsBarEl) {
    cpheeoTabsBarEl.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.cpheeo-tab') : e.target;
      if (btn && btn.dataset && btn.dataset.ctab) switchCpheeoTab(btn.dataset.ctab);
    });
  }

  // City class preset auto-fills LPCD & Peak Factor on Design tab
  const cpDesCityClassEl = document.getElementById('cpDesCityClass');
  if (cpDesCityClassEl) {
    cpDesCityClassEl.addEventListener('change', () => {
      const pr = window.WaterLiteCpheeo && window.WaterLiteCpheeo.CITY_PRESETS[cpDesCityClassEl.value];
      if (pr) {
        setElVal('cpDesLpcd', pr.lpcd);
        setElVal('cpDesPeakFactor', pr.peakFactor);
      }
      renderCpheeoTab('design');
    });
  }

  [
    'cpDesPop', 'cpDesCityPop', 'cpDesLpcd', 'cpDesPeakFactor', 'cpDesSourceType', 'cpDesFloatPct', 'cpDesSemiComm', 'cpDesTerrain',
    'cpZoneMethod', 'cpZoneMaxElev', 'cpZoneMinRes', 'cpZoneHf', 'cpZoneTargetCount', 'cpZoneMaxPipeKm',
    'cpDmaTargetHsc', 'cpDmaPph', 'cpDmaLpcd', 'cpDmaInflow', 'cpDmaBilled', 'cpDmaMnf', 'cpDmaLnf', 'cpDmaTerrain',
    'cpCwrDemand', 'cpCwrRule', 'cpCwrPumpHrs', 'cpCwrShape', 'cpCwrSwd', 'cpCwrTdh', 'cpCwrPumpCfg', 'cpCwrBellDia',
    'cpOhtDemand', 'cpOhtScheme', 'cpOhtSiteGl', 'cpOhtMaxGl', 'cpOhtMinRes', 'cpOhtHf', 'cpOhtOzPop', 'cpOhtCityPop',
    'cpIntzeSeismic', 'cpIntzeSbc', 'cpIntzeWind', 'cpIntzeGrade',
    'cpTwDemand', 'cpTwYield', 'cpTwHours', 'cpTwSwl', 'cpTwSeasonal', 'cpTwDrawdown', 'cpTwDelivHead', 'cpTwRmLen', 'cpTwC',
    'cpPopCensus', 'cpPopMethod', 'cpPopBaseYr', 'cpPopAreaHa', 'cpPopSatDens', 'cpPopLpcd', 'cpPopFloatingPct', 'cpPopAllocMethod', 'cpPopStage',
    'cpLsecStart', 'cpLsecEnd', 'cpLsecVExag',
    'cpDprProjName', 'cpDprOhtRate', 'cpDprCwrRate', 'cpDprExcavRate', 'cpDprHscRate', 'cpDprGstPct'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => renderCpheeoTab(activeCpheeoTab, { skipTables: true }));
      el.addEventListener('change', () => renderCpheeoTab(activeCpheeoTab, { skipTables: true }));
    }
  });

  // =========================================================================
  // Stage ② Population: Interactive Ward Table, ULB Census Table & Ward CSV
  // =========================================================================
  function syncPopCensusHidden() {
    const text = (state.popCensus || [])
      .filter((r) => Number(r.year) >= 1900 && Number(r.pop) > 0)
      .sort((a, b) => a.year - b.year)
      .map((r) => `${Math.round(r.year)}:${Math.round(r.pop)}`)
      .join(', ');
    setElVal('cpPopCensus', text);
  }

  function renderPopEditableTables() {
    const D = window.WaterLiteDprSuite;
    if (!D) return;
    const isHi = state.lang === 'hi';
    syncPopCensusHidden();

    // 1. Ward-Wise Table
    const wardWrap = document.getElementById('popWardTableWrap');
    if (wardWrap) {
      const satDens = Number(getElVal('cpPopSatDens', 1880));
      const wm = D.computeWardPopulationModel(state.popWards, null, { saturationDensity: satDens });
      if (wm.wardCount > 0) setElVal('cpPopAreaHa', wm.totalAreaHa);

      const charOpts = (curKey) => Object.values(D.WARD_CHARACTERS)
        .map((c) => `<option value="${c.key}" ${c.key === curKey ? 'selected' : ''}>${escHtml(isHi ? c.hi : c.label)}</option>`)
        .join('');

      const rowsHtml = state.popWards.map((w, idx) => {
        const calc = wm.rows[idx] || {};
        const densBadge = calc.exceedsSaturation ? ' style="color:#b91c1c;font-weight:700"' : '';
        return `<tr data-widx="${idx}">
          <td><input class="pop-num-xs" data-wfield="no" type="number" min="1" value="${w.no || idx + 1}" /></td>
          <td><input class="pop-name-in" data-wfield="name" type="text" value="${escHtml(w.name || '')}" /></td>
          <td><select class="pop-char-sel" data-wfield="character">${charOpts(w.character)}</select></td>
          <td><input class="pop-num-sm" data-wfield="pop" type="number" min="0" step="100" value="${Math.round(w.pop || 0)}" /></td>
          <td><input class="pop-num-xs" data-wfield="pctCovered" type="number" min="0" max="100" step="5" value="${w.pctCovered ?? 100}" /></td>
          <td><input class="pop-num-sm" data-wfield="households" type="number" min="0" step="50" value="${Math.round(w.households || 0)}" /></td>
          <td><input class="pop-num-xs" data-wfield="areaHa" type="number" min="0.5" step="1" value="${w.areaHa || 50}" /></td>
          <td class="pop-w-dens"${densBadge}>${calc.curDensity || 0}/ha</td>
          <td class="pop-w-ult"><b>${(calc.ultPop || 0).toLocaleString()}</b></td>
          <td><button type="button" class="pop-del-btn" data-wdel="${idx}" title="${isHi ? 'वार्ड हटाएँ' : 'Remove ward'}">×</button></td>
        </tr>`;
      }).join('');

      wardWrap.innerHTML = `
        <table class="cpheeo-table pop-edit-table">
          <thead>
            <tr>
              <th>#</th>
              <th>${isHi ? 'नाम' : 'Ward Name'}</th>
              <th>${isHi ? 'चरित्र (Annex 2.7)' : 'Character (Annex 2.7)'}</th>
              <th>${isHi ? 'आबादी' : 'Pop'}</th>
              <th>% Cov</th>
              <th>HH</th>
              <th>${isHi ? 'क्षेत्रफल ha' : 'Area ha'}</th>
              <th>${isHi ? 'घनत्व' : 'Density'}</th>
              <th>+30 yr</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || `<tr><td colspan="10" style="text-align:center;color:#64748b">${isHi ? 'कोई वार्ड नहीं — "+ वार्ड जोड़ें" क्लिक करें या सीधे ULB जनगणना उपयोग करें।' : 'No wards — click "+ Add Ward" or project directly from ULB census.'}</td></tr>`}
          </tbody>
        </table>`;

      wardWrap.querySelectorAll('input[data-wfield], select[data-wfield]').forEach((inp) => {
        const handler = () => {
          const tr = inp.closest('tr');
          const idx = Number(tr && tr.getAttribute('data-widx'));
          const field = inp.getAttribute('data-wfield');
          if (!Number.isInteger(idx) || !state.popWards[idx]) return;
          if (field === 'name' || field === 'character') {
            state.popWards[idx][field] = inp.value;
          } else {
            const v = Number(inp.value);
            if (Number.isFinite(v)) state.popWards[idx][field] = v;
          }
          const updatedWm = D.computeWardPopulationModel(state.popWards, null, { saturationDensity: Number(getElVal('cpPopSatDens', 1880)) });
          if (updatedWm.wardCount > 0) setElVal('cpPopAreaHa', updatedWm.totalAreaHa);
          const rowCalc = updatedWm.rows[idx];
          if (rowCalc && tr) {
            const dCell = tr.querySelector('.pop-w-dens');
            const uCell = tr.querySelector('.pop-w-ult');
            if (dCell) {
              dCell.textContent = `${rowCalc.curDensity}/ha`;
              dCell.style.color = rowCalc.exceedsSaturation ? '#b91c1c' : '';
            }
            if (uCell) uCell.innerHTML = `<b>${rowCalc.ultPop.toLocaleString()}</b>`;
          }
          renderCpheeoTab('population', { skipTables: true });
        };
        inp.addEventListener('input', handler);
        inp.addEventListener('change', handler);
      });

      wardWrap.querySelectorAll('button[data-wdel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-wdel'));
          if (Number.isInteger(idx) && idx >= 0 && idx < state.popWards.length) {
            state.popWards.splice(idx, 1);
            renderCpheeoTab('population');
          }
        });
      });
    }

    // 2. ULB Census Decade-by-Decade Table
    const cenWrap = document.getElementById('popCensusTableWrap');
    if (cenWrap) {
      const cRowsHtml = state.popCensus.map((c, idx) => `
        <tr data-cidx="${idx}">
          <td><input class="pop-num-sm" data-cfield="year" type="number" min="1901" max="2060" step="1" value="${c.year}" /></td>
          <td><input class="pop-name-in" data-cfield="pop" type="number" min="100" step="500" value="${Math.round(c.pop)}" style="text-align:right" /></td>
          <td><button type="button" class="pop-del-btn" data-cdel="${idx}" ${state.popCensus.length <= 2 ? 'disabled' : ''}>×</button></td>
        </tr>`).join('');

      cenWrap.innerHTML = `
        <table class="cpheeo-table pop-edit-table">
          <thead><tr><th>${isHi ? 'दशक (वर्ष)' : 'Census Year'}</th><th>${isHi ? 'पूरे शहर की आबादी (ULB)' : 'Whole City Pop (ULB)'}</th><th></th></tr></thead>
          <tbody>${cRowsHtml}</tbody>
        </table>`;

      cenWrap.querySelectorAll('input[data-cfield]').forEach((inp) => {
        const handler = () => {
          const tr = inp.closest('tr');
          const idx = Number(tr && tr.getAttribute('data-cidx'));
          const field = inp.getAttribute('data-cfield');
          const v = Number(inp.value);
          if (Number.isInteger(idx) && state.popCensus[idx] && Number.isFinite(v)) {
            state.popCensus[idx][field] = Math.round(v);
            syncPopCensusHidden();
            renderCpheeoTab('population', { skipTables: true });
          }
        };
        inp.addEventListener('input', handler);
        inp.addEventListener('change', handler);
      });

      cenWrap.querySelectorAll('button[data-cdel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (state.popCensus.length <= 2) return;
          const idx = Number(btn.getAttribute('data-cdel'));
          if (Number.isInteger(idx) && idx >= 0 && idx < state.popCensus.length) {
            state.popCensus.splice(idx, 1);
            syncPopCensusHidden();
            renderCpheeoTab('population');
          }
        });
      });
    }
  }

  const popAddWardBtnEl = document.getElementById('popAddWardBtn');
  if (popAddWardBtnEl) {
    popAddWardBtnEl.addEventListener('click', () => {
      const nextNo = state.popWards.length + 1;
      state.popWards.push({
        no: nextNo,
        name: `Ward ${nextNo}`,
        character: 'medium',
        pop: 12000,
        pctCovered: 100,
        households: 2400,
        areaHa: 60
      });
      renderCpheeoTab('population');
    });
  }

  const popAutoCharBtnEl = document.getElementById('popAutoCharBtn');
  if (popAutoCharBtnEl) {
    popAutoCharBtnEl.addEventListener('click', () => {
      if (!window.WaterLiteDprSuite) return;
      state.popWards = window.WaterLiteDprSuite.autoClassifyWardsByDensity(state.popWards);
      renderCpheeoTab('population');
      showHint(state.lang === 'hi'
        ? '↻ सभी वार्डों का चरित्र उनके घनत्व (/ha) के अनुसार स्वतः सेट हुआ (CPHEEO Annex 2.7)!'
        : '↻ Auto-classified all wards by density (/ha) per CPHEEO Annex 2.7!', false);
    });
  }

  const popAddDecadeBtnEl = document.getElementById('popAddDecadeBtn');
  if (popAddDecadeBtnEl) {
    popAddDecadeBtnEl.addEventListener('click', () => {
      const last = state.popCensus[state.popCensus.length - 1] || { year: 2011, pop: 50000 };
      state.popCensus.push({
        year: Math.min(2060, Number(last.year) + 10),
        pop: Math.round(Number(last.pop) * 1.22)
      });
      syncPopCensusHidden();
      renderCpheeoTab('population');
    });
  }

  const popExportWardsBtnEl = document.getElementById('popExportWardsBtn');
  if (popExportWardsBtnEl) {
    popExportWardsBtnEl.addEventListener('click', () => {
      const header = ['WardNo', 'Name', 'Character', 'Population', 'PctCovered', 'Households', 'AreaHa'];
      const lines = [header.join(',')].concat(
        state.popWards.map((w) => [w.no, `"${String(w.name || '').replace(/"/g, '""')}"`, w.character, w.pop, w.pctCovered, w.households, w.areaHa].join(','))
      );
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(state.network && state.network.name ? state.network.name : 'waterlite').toLowerCase().replace(/\s+/g, '-')}-wards.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 500);
    });
  }

  const popImportWardsBtnEl = document.getElementById('popImportWardsBtn');
  const popWardCsvInputEl = document.getElementById('popWardCsvInput');
  if (popImportWardsBtnEl && popWardCsvInputEl) {
    popImportWardsBtnEl.addEventListener('click', () => popWardCsvInputEl.click());
    popWardCsvInputEl.addEventListener('change', (ev) => {
      const file = ev.target && ev.target.files && ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '').trim();
        const rows = text.split(/\r?\n/).filter((l) => l.trim());
        const imported = [];
        for (let i = 0; i < rows.length; i++) {
          const cols = rows[i].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
          if (i === 0 && isNaN(Number(cols[0])) && isNaN(Number(cols[3]))) continue;
          const popVal = Number(cols[3]);
          if (!Number.isFinite(popVal) || popVal <= 0) continue;
          const chRaw = (cols[2] || '').toLowerCase();
          const ch = ['core', 'high', 'medium', 'low'].includes(chRaw) ? chRaw : 'medium';
          imported.push({
            no: Number(cols[0]) || (imported.length + 1),
            name: cols[1] || `Ward ${imported.length + 1}`,
            character: ch,
            pop: Math.round(popVal),
            pctCovered: Number(cols[4]) || 100,
            households: Number(cols[5]) || Math.round(popVal / 5),
            areaHa: Math.max(0.5, Number(cols[6]) || 50)
          });
        }
        if (imported.length > 0) {
          state.popWards = window.WaterLiteDprSuite
            ? window.WaterLiteDprSuite.autoClassifyWardsByDensity(imported)
            : imported;
          renderCpheeoTab('population');
          showHint(state.lang === 'hi'
            ? `⬆ ${imported.length} वार्ड CSV से इम्पोर्ट हुए!`
            : `⬆ Imported ${imported.length} wards from CSV!`, false);
        }
        popWardCsvInputEl.value = '';
      };
      reader.readAsText(file);
    });
  }

  // =========================================================================
  // Auto-Join Nearby Pipes Modal Controller (Default 50 m — Customizable)
  // =========================================================================
  function getAutoJoinOpts() {
    return {
      maxDistMeters: Math.max(1, Number(getElVal('autoJoinDist', 50)) || 50),
      mode: getElVal('autoJoinMode', 'allEnds'),
      allowTSnap: Boolean(document.getElementById('autoJoinTSnapChk') ? document.getElementById('autoJoinTSnapChk').checked : true),
      respectBarriers: Boolean(document.getElementById('autoJoinRespectBarriersChk') ? document.getElementById('autoJoinRespectBarriersChk').checked : true)
    };
  }

  function syncAutoJoinChips(distVal) {
    if (!autoJoinModal || !autoJoinModal.querySelectorAll) return;
    autoJoinModal.querySelectorAll('.autojoin-chip').forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.dist) === Number(distVal));
    });
  }

  function refreshAutoJoinPreview() {
    if (!state.network || !window.WaterLiteCpheeo) return;
    ensureZoningLayers();
    const opts = getAutoJoinOpts();
    syncAutoJoinChips(opts.maxDistMeters);
    const prev = window.WaterLiteCpheeo.previewAutoJoinPipes(state.network, opts);
    state.autoJoinPreview = prev;

    const box = document.getElementById('autoJoinPreviewBox');
    const applyBtn = document.getElementById('applyAutoJoinBtn');
    const isHi = state.lang === 'hi';

    if (applyBtn) applyBtn.disabled = prev.joins.length === 0;
    if (box) {
      if (prev.joins.length === 0) {
        const barNote = prev.skippedByBarrier > 0
          ? ` (${prev.skippedByBarrier} ${isHi ? 'बैरियर लाइन से रोके गए' : 'blocked by Barrier Line'})`
          : '';
        box.innerHTML = `<div class="alert-item ok">✓ ${isHi ? `${opts.maxDistMeters} m के भीतर कोई खुला गैप नहीं मिला` : `No open pipe gaps found within ${opts.maxDistMeters} m`}${barNote}</div>`;
      } else {
        const rows = prev.joins.slice(0, 60).map((j) => `
          <tr>
            <td>${escHtml(j.fromLabel)} → ${escHtml(j.toLabel)}</td>
            <td><b>${fmt(j.distMeters, 1)} m</b></td>
            <td>Ø${j.diameter} ${escHtml(j.material)}</td>
            <td>${j.type === 't-snap' ? '<span class="cpheeo-badge ok">T-Split</span>' : '<span class="cpheeo-badge ok">Direct</span>'}</td>
          </tr>`).join('');
        const more = prev.joins.length > 60 ? `<div style="color:#64748b;margin-top:4px">... +${prev.joins.length - 60} more</div>` : '';
        box.innerHTML = `
          <div style="margin-bottom:6px;font-weight:700;color:#0f766e">
            ${isHi
              ? `🔗 ${prev.joins.length} पाइप जुड़ेंगे (कुल ${fmt(prev.totalLengthM, 1)} m) • T-स्नैप: ${prev.tSnapCount}${prev.skippedByBarrier > 0 ? ` • 🚧 ${prev.skippedByBarrier} बैरियर से सुरक्षित` : ''}`
              : `🔗 ${prev.joins.length} connections (${fmt(prev.totalLengthM, 1)} m total) • T-Snaps: ${prev.tSnapCount}${prev.skippedByBarrier > 0 ? ` • 🚧 ${prev.skippedByBarrier} blocked by Barrier` : ''}`
            }
          </div>
          <table class="cpheeo-table">
            <thead><tr><th>Connection</th><th>Dist</th><th>Pipe</th><th>Type</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>${more}`;
      }
    }
    renderCanvas();
  }

  function openAutoJoinModal() {
    if (!autoJoinModal || !state.network) return;
    autoJoinModal.classList.remove('hidden');
    refreshAutoJoinPreview();
  }

  function closeAutoJoinModal() {
    state.autoJoinPreview = null;
    if (autoJoinModal) autoJoinModal.classList.add('hidden');
    renderCanvas();
  }

  function applyAutoJoinModal() {
    if (!state.network || !window.WaterLiteCpheeo) return;
    if (!state.autoJoinPreview) refreshAutoJoinPreview();
    const prev = state.autoJoinPreview;
    if (!prev || prev.joins.length === 0) {
      closeAutoJoinModal();
      return;
    }
    pushHistory();
    const res = window.WaterLiteCpheeo.applyAutoJoinPipes(state.network, prev);
    state.autoJoinPreview = null;
    if (autoJoinModal) autoJoinModal.classList.add('hidden');
    markNetworkMutated(true);
    invalidateResults();
    if (state.viewMode === 'zoning') {
      runAutoZoning({ switchView: true, silent: true, render: false });
    }
    const msg = state.lang === 'hi'
      ? `🔗 ${res.addedPipes} पाइप स्वतः जुड़े (कुल ${res.totalLengthM} m${res.addedTJunctions ? `, ${res.addedTJunctions} T-जंक्शन` : ''})`
      : `🔗 Auto-joined ${res.addedPipes} pipes (${res.totalLengthM} m${res.addedTJunctions ? `, ${res.addedTJunctions} T-junctions` : ''})`;
    showHint(msg, false);
    renderAll();
  }

  if (autoJoinBtn) autoJoinBtn.addEventListener('click', openAutoJoinModal);
  const closeAutoJoinModalBtnEl = document.getElementById('closeAutoJoinModalBtn');
  if (closeAutoJoinModalBtnEl) closeAutoJoinModalBtnEl.addEventListener('click', closeAutoJoinModal);
  const cancelAutoJoinBtnEl = document.getElementById('cancelAutoJoinBtn');
  if (cancelAutoJoinBtnEl) cancelAutoJoinBtnEl.addEventListener('click', closeAutoJoinModal);
  const applyAutoJoinBtnEl = document.getElementById('applyAutoJoinBtn');
  if (applyAutoJoinBtnEl) applyAutoJoinBtnEl.addEventListener('click', applyAutoJoinModal);
  if (autoJoinModal) {
    autoJoinModal.addEventListener('click', (e) => { if (e.target === autoJoinModal) closeAutoJoinModal(); });
    if (autoJoinModal.querySelectorAll) {
      autoJoinModal.querySelectorAll('.autojoin-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          setElVal('autoJoinDist', chip.dataset.dist);
          refreshAutoJoinPreview();
        });
      });
    }
  }
  ['autoJoinDist', 'autoJoinMode', 'autoJoinTSnapChk', 'autoJoinRespectBarriersChk'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', refreshAutoJoinPreview);
      el.addEventListener('change', refreshAutoJoinPreview);
    }
  });

  // =========================================================================
  // Standard Windows Desktop Menu Bar & Help Modal Controller
  // =========================================================================
  function closeAllWinMenus() {
    if (!winMenuBar || !winMenuBar.querySelectorAll) return;
    winMenuBar.querySelectorAll('.win-menu.open').forEach((m) => m.classList.remove('open'));
  }

  function hasOpenWinMenu() {
    if (!winMenuBar || !winMenuBar.querySelectorAll) return false;
    return winMenuBar.querySelectorAll('.win-menu.open').length > 0;
  }

  function openHelpModal(kind) {
    if (!helpModal) return;
    const titleEl = document.getElementById('helpModalTitle');
    const bodyEl = document.getElementById('helpModalBody');
    const isHi = state.lang === 'hi';
    if (kind === 'about') {
      if (titleEl) titleEl.textContent = isHi ? 'WaterLite v2.2.0 के बारे में' : 'About WaterLite v2.2.0';
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div style="font-size:12.5px;line-height:1.6;color:#1e293b">
            <p style="margin:0 0 8px"><strong>WaterLite v2.2.0 — CPHEEO Hydraulic &amp; DPR Studio</strong></p>
            <p style="margin:0 0 8px">${isHi
              ? '100% ऑफ़लाइन, अल्ट्रा-फ़ास्ट जल आपूर्ति और ग्रैविटी सीवर नेटवर्क डिज़ाइन स्टूडियो (50,000 नोड्स तक समर्थित)।'
              : '100% Offline, Ultra-Fast Water Supply &amp; Gravity Sewer Network Design Studio (supports up to 50,000 nodes).'}</p>
            <ul style="margin:0;padding-left:18px;font-size:12px;color:#334155">
              <li>Hazen-Williams, Darcy-Weisbach, Manning's Sewer &amp; 24-hr EPS Solver</li>
              <li>Pre-Solver Auto-Zoning, Barrier Lines, Crossing Gates, Zone Polygons &amp; 50m Auto-Join</li>
              <li>CPHEEO Tools: Design, 6-Method Population + Thiessen Load, DMA/NRW, CWR, OHT, Tubewell</li>
              <li>AutoCAD DXF Rescue + L-Section DXF, EPANET .INP, Google Earth KML, Offline Maps &amp; Live-Formula DPR Excel (.xlsx)</li>
            </ul>
          </div>`;
      }
    } else {
      if (titleEl) titleEl.textContent = isHi ? 'कीबोर्ड शॉर्टकट्स व कार्यप्रवाह गाइड' : 'Keyboard Shortcuts & Workflow Guide';
      if (bodyEl) {
        bodyEl.innerHTML = `
          <table class="cpheeo-table">
            <thead><tr><th>${isHi ? 'शॉर्टकट' : 'Shortcut'}</th><th>${isHi ? 'कार्य' : 'Action'}</th></tr></thead>
            <tbody>
              <tr><td><b>1 / 2 / 3</b></td><td>${isHi ? 'लेआउट / ज़ोनिंग / डिज़ाइन व्यू बदलें' : 'Switch Layout / Zoning / Design View'}</td></tr>
              <tr><td><b>B / Z / C</b></td><td>${isHi ? 'बैरियर लाइन / ज़ोन घेरा / पाइप क्रॉसिंग गेट' : 'Barrier Line / Zone Polygon / Crossing Gate'}</td></tr>
              <tr><td><b>A</b></td><td>${isHi ? 'निकटतम पाइप स्वतः जोड़ें (50m Auto-Join)' : 'Auto-Join Nearby Pipes (50m customizable)'}</td></tr>
              <tr><td><b>V, J, R, T, P, U, L, X</b></td><td>${isHi ? 'चुनें, जंक्शन, जलाशय, टैंक, पाइप, पंप, वाल्व, हटाएं' : 'Select, Junction, Reservoir, Tank, Pipe, Pump, Valve, Delete'}</td></tr>
              <tr><td><b>F5 / Ctrl+Enter</b></td><td>${isHi ? 'हाइड्रॉलिक डिज़ाइन सॉल्वर चलाएँ' : 'Run Hydraulic Design Solver'}</td></tr>
              <tr><td><b>Ctrl+Z / Ctrl+Y</b></td><td>${isHi ? 'पूर्ववत (Undo) / पुनः (Redo)' : 'Undo / Redo'}</td></tr>
              <tr><td><b>Ctrl+O / Ctrl+S</b></td><td>${isHi ? 'प्रोजेक्ट खोलें / सेव करें' : 'Open / Save Project'}</td></tr>
              <tr><td><b>Enter / Esc</b></td><td>${isHi ? 'बैरियर या घेरा पूरा करें / रद्द करें' : 'Finish Barrier or Zone Polygon / Cancel'}</td></tr>
            </tbody>
          </table>`;
      }
    }
    helpModal.classList.remove('hidden');
  }

  function closeHelpModal() {
    if (helpModal) helpModal.classList.add('hidden');
  }

  const closeHelpBtnEl = document.getElementById('closeHelpModalBtn');
  const okHelpBtnEl = document.getElementById('okHelpModalBtn');
  if (closeHelpBtnEl) closeHelpBtnEl.addEventListener('click', closeHelpModal);
  if (okHelpBtnEl) okHelpBtnEl.addEventListener('click', closeHelpModal);
  if (helpModal) helpModal.addEventListener('click', (e) => { if (e.target === helpModal) closeHelpModal(); });

  function runWinMenuAction(action) {
    if (!action) return;
    if (action === 'home') openHomeSplash();
    else if (action === 'newEmpty') { sampleSelect.value = 'empty'; loadSample('empty'); }
    else if (action === 'undo') undo();
    else if (action === 'redo') redo();
    else if (action === 'autoJoin') openAutoJoinModal();
    else if (action === 'rename') openRenameModal();
    else if (action === 'toolDelete') setTool('delete');
    else if (action === 'viewLayout') setViewMode('layout');
    else if (action === 'viewZoning') setViewMode('zoning');
    else if (action === 'viewDesign') setViewMode('design');
    else if (action === 'zoomIn') { const r = canvasWrap.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.2); }
    else if (action === 'zoomOut') { const r = canvasWrap.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.2); }
    else if (action === 'fitView') fitToView();
    else if (action === 'toggleDrawer') toggleDrawer();
    else if (action === 'georef') openGeoModal();
    else if (action === 'offlineMap') openOfflineMapModal();
    else if (action === 'autoZone') setViewMode('zoning');
    else if (action === 'solve') { state.viewMode = 'design'; syncViewModeButtons(); runSimulation(); }
    else if (action === 'autoSize') openAutoSizeModal();
    else if (action === 'pattern') openPatternModal();
    else if (action === 'toggleLang') toggleLanguage();
    else if (action === 'shortcuts') openHelpModal('shortcuts');
    else if (action === 'about') openHelpModal('about');
    else if (action.startsWith('tool:')) setTool(action.slice(5));
    else if (action.startsWith('mode:')) setSimMode(action.slice(5));
    else if (action.startsWith('cpheeo:')) openCpheeoModal(action.slice(7));
  }

  if (winMenuBar && winMenuBar.querySelectorAll) {
    winMenuBar.querySelectorAll('.win-menu').forEach((menuEl) => {
      const trigger = menuEl.querySelector ? menuEl.querySelector('.win-menu-trigger') : null;
      if (trigger) {
        trigger.addEventListener('click', (e) => {
          e.stopPropagation();
          const wasOpen = menuEl.classList.contains('open');
          closeAllWinMenus();
          if (!wasOpen) menuEl.classList.add('open');
        });
        trigger.addEventListener('mouseenter', () => {
          if (hasOpenWinMenu() && !menuEl.classList.contains('open')) {
            closeAllWinMenus();
            menuEl.classList.add('open');
          }
        });
      }
    });
    winMenuBar.querySelectorAll('.win-menu-item').forEach((itemEl) => {
      itemEl.addEventListener('click', () => {
        const act = itemEl.dataset ? itemEl.dataset.menuAction : null;
        closeAllWinMenus();
        if (act) runWinMenuAction(act);
      });
    });
  }
  window.addEventListener('click', (e) => {
    if (winMenuBar && e.target && winMenuBar.contains && !winMenuBar.contains(e.target)) {
      closeAllWinMenus();
    }
  });

  document.getElementById('saveBtn').addEventListener('click', saveJson);
  document.getElementById('exportDxfBtn').addEventListener('click', exportDxfFile);
  document.getElementById('exportKmlBtn').addEventListener('click', exportKmlFile);
  document.getElementById('exportInpBtn').addEventListener('click', exportInpFile);
  document.getElementById('exportCsvBtn').addEventListener('click', exportCsv);
  document.getElementById('openBtn').addEventListener('click', () => document.getElementById('openFileInput').click());
  document.getElementById('openFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      const isInp = (file.name && /\.inp$/i.test(file.name)) || /^\s*\[(TITLE|JUNCTIONS|RESERVOIRS|PIPES)\]/im.test(txt);
      if (isInp) {
        importEpanetInpText(txt, file.name || '');
        return;
      }
      try {
        const parsed = JSON.parse(txt);
        if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.links)) throw new Error('Invalid JSON');
        state.network = parsed;
        state.network.settings = state.network.settings || { formula: 'HW', gridMeters: 50, minPressure: 15, maxVelocity: 2.5 };
        ensurePattern();
        formulaSelect.value = state.network.settings.formula || 'HW';
        state.selected = null;
        state.history = [];
        state.future = [];
        markNetworkMutated(true);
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveJson(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); document.getElementById('openFileInput').click(); return; }
    if (e.key === 'F1') { e.preventDefault(); openHelpModal('shortcuts'); return; }
    if (e.key === 'F5' || (e.ctrlKey && e.key === 'Enter')) { e.preventDefault(); runSimulation(); return; }
    if (e.key === 'Enter') {
      if (state.tool === 'barrier' && state.pendingBarrierPts.length >= 2) { e.preventDefault(); finishBarrierDrawing(); return; }
      if (state.tool === 'zonePoly' && state.pendingZonePts.length >= 3) { e.preventDefault(); finishZonePolyDrawing(); return; }
    }
    if (e.key === 'Escape') {
      if (hasOpenWinMenu()) { closeAllWinMenus(); return; }
      if (helpModal && !helpModal.classList.contains('hidden')) { closeHelpModal(); return; }
      if (!patternModal.classList.contains('hidden')) { closePatternModal(); return; }
      if (!geoModal.classList.contains('hidden')) { closeGeoModal(); return; }
      if (!offlineMapModal.classList.contains('hidden')) { closeOfflineMapModal(); return; }
      if (!renameModal.classList.contains('hidden')) { closeRenameModal(); return; }
      if (!autoSizeModal.classList.contains('hidden')) { closeAutoSizeModal(); return; }
      if (cpheeoToolsModal && !cpheeoToolsModal.classList.contains('hidden')) { closeCpheeoModal(); return; }
      if (autoJoinModal && !autoJoinModal.classList.contains('hidden')) { closeAutoJoinModal(); return; }
      clearPendingDrawings();
      setTool('select');
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selected) { e.preventDefault(); deleteElement(state.selected); }
      return;
    }
    if (e.key === '1') { setViewMode('layout'); return; }
    if (e.key === '2') { setViewMode('zoning'); return; }
    if (e.key === '3') { setViewMode('design'); return; }
    if (e.key.toLowerCase() === 'a') { openAutoJoinModal(); return; }
    const keyMap = { v: 'select', j: 'junction', r: 'reservoir', t: 'tank', p: 'pipe', u: 'pump', l: 'valve', b: 'barrier', z: 'zonePoly', c: 'crossing', x: 'delete' };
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
    clearPendingDrawings();
    ensureZoningLayers();
    state.lastZoningPlan = null;
    state.workflow = {
      stage: 'layout',
      done: { layout: false, population: false, zoning: false, design: false, tank: false, dpr: false, export: false },
      finalizedPop: null,
      finalizedMld: null
    };
    updateWorkflowBarUI();
    state.history = [];
    state.future = [];
    markNetworkMutated(true);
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
  if (window.WaterLiteOfflineMap && window.WaterLiteOfflineMap.syncKnownKeys) {
    window.WaterLiteOfflineMap.syncKnownKeys().then(() => renderCanvas());
  }
  loadSample('gravityLoop');
  resizeCanvas();
  fitToView();
  applyStaticTranslations();

  // Reveal Tauri window ONLY after the first sky-mist Splash frame is painted on GPU (zero white flash!)
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
          window.__TAURI__.core.invoke('show_main_window').catch(() => {});
        }
        runInitialSplashSequence();
      });
    });
  } else {
    runInitialSplashSequence();
  }
})();
