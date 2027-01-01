/**
 * WaterLite v3.0 — Central Reactive Application State & Event Bus
 * Clean single source of truth for the Water (8-Tab) Workbench
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.State = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const APP = 'water'; // what this copy of the code is for

  const STORAGE_KEYS = {
    projects: 'wl3_projects_v1',
    cityWards: 'wl3_city_wards_v1',
    customSor: 'wl3_custom_sor_v1',
    materialLib: 'wl3_material_lib_v1',
    prefs: 'wl3_prefs_v1',
    resume: 'wl3_resume_v1'
  };

  function safeStorageGet(key, fallback) {
    try {
      if (typeof localStorage === 'undefined') return fallback;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeStorageSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
      }
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: (e && e.name === 'QuotaExceededError') ? 'quota_exceeded' : String((e && e.message) || e) };
    }
  }

  function createEventBus() {
    const map = new Map();
    return {
      on(ev, fn) {
        if (!map.has(ev)) map.set(ev, new Set());
        map.get(ev).add(fn);
        return () => map.get(ev) && map.get(ev).delete(fn);
      },
      emit(ev, payload) {
        if (ev === 'network:changed' || ev === 'project:loaded') {
          store.networkVersion = (store.networkVersion || 0) + 1;
        }
        const set = map.get(ev);
        if (!set) return;
        set.forEach((fn) => {
          try { fn(payload); } catch (e) { console.error('[WL Event]', ev, e); }
        });
      }
    };
  }

  function defaultWards() {
    return [
      { no: 1, name: 'Ward 1 (Old Town)', character: 'core', pop: 24500, pctCovered: 100, households: 4900, areaHa: 38 },
      { no: 2, name: 'Ward 2 (Civil Lines)', character: 'high', pop: 20500, pctCovered: 100, households: 4100, areaHa: 62 },
      { no: 3, name: 'Ward 3 (Station Rd)', character: 'medium', pop: 17000, pctCovered: 100, households: 3400, areaHa: 85 },
      { no: 4, name: 'Ward 4 (New Ext.)', character: 'low', pop: 14000, pctCovered: 100, households: 2800, areaHa: 265 }
    ];
  }

  function defaultCensus() {
    return [
      { year: 1981, pop: 28000 },
      { year: 1991, pop: 36500 },
      { year: 2001, pop: 47200 },
      { year: 2011, pop: 60500 },
      { year: 2021, pop: 76000 }
    ];
  }

  function defaultPopulation() {
    return {
      baseYear: 2026,
      areaHa: 450,
      satDensity: 1880,
      lpcd: 135,
      floatingPct: 10,
      selectedMethod: 'recommended',
      allocMethod: 'pipeLength',
      stageUse: 'ult',
      keptMark: '', // the user's own demands that were to stay
      loadStage: '', // stage whose loads now stand on the junctions; '' = the loads came with the network
      directUltPop: 0,
      floatingIn: false, // true: directUltPop already holds the floating population
      cityUltPop: 0, // the entire city in the last year, for its fire demand; 0 = from the census
      wardGrowth: 'character', // 'character': every ward by its character; 'town': all alike, as projects before 3.9.15 were made
      wardYear: 0, // year of the wards' people; 0 = the last census
      growth: {}, // factors of the characters the user changed
      dens: {}, // densities of the characters, likewise
      town: null, // ward list of the whole town
      wards: defaultWards(),
      census: defaultCensus(),
      lastForecast: null
    };
  }

  function defaultMaterialLibrary() {
    return [
      { id: 'HDPE PN6',  name: 'HDPE (PE-100 PN6)',   category: 'water', hazenC: 145, manningN: 0.009, darcyMm: 0.007, modulusGpa: 1.05, mopM: 73.4,  std: 'IS 4984',  builtin: true },
      { id: 'HDPE PN8',  name: 'HDPE (PE-100 PN8)',   category: 'water', hazenC: 145, manningN: 0.009, darcyMm: 0.007, modulusGpa: 1.05, mopM: 97.9,  std: 'IS 4984',  builtin: true },
      { id: 'HDPE PN10', name: 'HDPE (PE-100 PN10)',  category: 'water', hazenC: 145, manningN: 0.009, darcyMm: 0.007, modulusGpa: 1.05, mopM: 122.4, std: 'IS 4984',  builtin: true },
      { id: 'DI K-7',    name: 'DI K-7 (Ductile Iron)', category: 'water', hazenC: 140, manningN: 0.011, darcyMm: 0.250, modulusGpa: 170,  mopM: 127.5, std: 'IS 8329',  builtin: true },
      { id: 'DI K-9',    name: 'DI K-9 (Ductile Iron)', category: 'water', hazenC: 140, manningN: 0.011, darcyMm: 0.250, modulusGpa: 170,  mopM: 204.0, std: 'IS 8329',  builtin: true },
      { id: 'uPVC PN6',  name: 'uPVC (PN6)',          category: 'water', hazenC: 150, manningN: 0.009, darcyMm: 0.005, modulusGpa: 3.0,  mopM: 73.4,  std: 'IS 4985',  builtin: true },
      { id: 'MS',        name: 'MS (Cement Lined)',   category: 'water', hazenC: 140, manningN: 0.012, darcyMm: 0.150, modulusGpa: 205,  mopM: 204.0, std: 'IS 3589',  builtin: true },
      { id: 'GI',        name: 'GI (Galvanized Iron)',category: 'water', hazenC: 120, manningN: 0.014, darcyMm: 0.150, modulusGpa: 200,  mopM: 150.0, std: 'IS 1239',  builtin: true },
      { id: 'CI',        name: 'CI (Cast Iron)',      category: 'water', hazenC: 100, manningN: 0.015, darcyMm: 0.260, modulusGpa: 105,  mopM: 120.0, std: 'IS 1536',  builtin: true },
      { id: 'AC',        name: 'AC (Asbestos Cement)',category: 'water', hazenC: 140, manningN: 0.011, darcyMm: 0.030, modulusGpa: 24,   mopM: 100.0, std: 'IS 1592',  builtin: true },
      { id: 'RCC NP-3',  name: 'RCC NP-3',            category: 'sewer', hazenC: 130, manningN: 0.013, darcyMm: 0.300, modulusGpa: 28,   mopM: 0,     std: 'IS 458',   builtin: true },
      { id: 'RCC NP-4',  name: 'RCC NP-4',            category: 'sewer', hazenC: 130, manningN: 0.013, darcyMm: 0.300, modulusGpa: 30,   mopM: 0,     std: 'IS 458',   builtin: true },
      { id: 'DWC HDPE',  name: 'DWC HDPE (Sewer)',    category: 'sewer', hazenC: 145, manningN: 0.011, darcyMm: 0.015, modulusGpa: 1.0,  mopM: 0,     std: 'IS 16098', builtin: true },
      { id: 'SWG',       name: 'Stoneware (Glazed)',  category: 'sewer', hazenC: 130, manningN: 0.012, darcyMm: 0.250, modulusGpa: 45,   mopM: 0,     std: 'IS 651',   builtin: true }
    ];
  }

  function loadMaterialLibrary() {
    const saved = safeStorageGet(STORAGE_KEYS.materialLib, null);
    if (!Array.isArray(saved) || !saved.length) return defaultMaterialLibrary();
    return saved.map((m) => {
      if (m && m.builtin && m.id === 'HDPE') return Object.assign({}, m, { id: 'HDPE PN6' });
      if (m && m.builtin && m.id === 'uPVC') return Object.assign({}, m, { id: 'uPVC PN6' });
      return m;
    });
  }

  function defaultWaterCriteria() {
    return {
      lpcd: 135,
      lossPct: 10, // of the distribution network, added to the water used; what lies before the tank has its own (dpr)
      floatingPct: 10,
      peakFactor: 2.5,
      personsPerConn: 6,
      ohtFillHours: '5-12, 13-22',
      useCustomStandbyTw: false,
      standbyTwTable: [
        { maxWorking: 2, standby: 1 },
        { maxWorking: 5, standby: 2 },
        { maxWorking: 10, standby: 3 }
      ],
      gapWarnM: 50,
      targetZones: 0,
      maxOzPop: 50000,
      ozPopTolPct: 0,
      zoningMode: 'standard', // 'standard' | 'tank' (grown from the fixed tanks) | 'elevation' (GL Contour Bands)
      maxElevSpreadM: 5,
      minPressureM: 17, // at the tank's lowest supply level; CPHEEO 2024 Table 2.7 S.No. 10 (p. 77): 17-21 m, Class I and II cities
      maxPressureM: 28,
      minVelocityMs: 0, // 0: left empty, the app's own limit holds (velocityLimits in hydraulics.js)
      maxVelocityMs: 0,
      pipeLibrary: 'india', // 'india' | 'global' — pipe sizes automatic design may choose
      minPipeMm: 110,
      maxPipeMm: 600,
      maxHdpeMm: 160,
      maxHeadlossPerKm: 10,
      minorLossPct: 10, // bends, tees and valves, % of the friction loss; CPHEEO 2024 Sec. 6.6 (p. 292)
      maxStagingM: 25,
      ohtCapacityRoundKl: 50,
      ohtMarginPct: 10,
      twSpacingM: 200,
      mainOutMinHeadM: 0,
      autoRaiseFreeboard: true,
      enablePrvSuggest: true,
      designForLoadCases: true
    };
  }

  /** Hourly demand factors from midnight: the example of the CPHEEO Manual 2024, Part A, Annexure 12.1 (p. 1127). Highest 2.5, sum 24. */
  function defaultDrawOffPattern() {
    return [
      0.2, 0.2, 0.2, 0.2, 0.5, 1,
      1.5, 2.5, 2.5, 1.5, 1, 1,
      1, 0.5, 0.5, 1, 1, 1,
      2, 2, 1, 1, 0.5, 0.2
    ];
  }

  /** The factors that the app gave before; projects saved with them keep them. */
  function earlierDrawOffPattern() {
    return [
      0.45, 0.35, 0.35, 0.40, 0.65, 1.15,
      1.65, 1.85, 1.55, 1.25, 1.05, 0.95,
      0.90, 0.85, 0.80, 0.85, 1.00, 1.35,
      1.65, 1.55, 1.20, 0.90, 0.70, 0.55
    ];
  }

  function defaultIntzeInputs() {
    return {
      seismicZone: 'III',
      sbcKpa: 120,
      soilType: 'II',
      windSpeedMs: 47,
      foundingDepthM: 2.7,
      tankGrade: 'M30',
      foundGrade: 'M25',
      steelGrade: 'Fe500',
      tankSbcOverrides: ''
    };
  }

  // Water pipe rates are not listed here: the schedule (supply and laying apart) is in dpr_water.js. A pipeRates list of the
  // user's own (size -> supply + laying, per metre) goes before it.
  function defaultSor() {
    return {
      ohtRatePerKl: 24500,
      cwrRatePerKl: 16800,
      twUnitRate: 2850000,
      excavRateM3: 285,
      roadRestorePerM: 640,
      hscUnitRate: 4800,
      gstPct: 18,
      contingencyPct: 3
    };
  }

  // Up to 3.9.6 a second list of pipe rates stood in defaultSor, with about twice the HDPE rates of the schedule. It was saved
  // along with any other rate the user changed, so it is taken out again; a list that differs from it is the user's own.
  const OLD_PIPE_RATES = { 90: 620, 110: 780, 140: 1080, 160: 1320, 200: 2450, 250: 3250, 300: 4100, 350: 5150, 400: 6300, 450: 7600, 500: 9100, 600: 11800 };
  function savedSor() {
    const saved = safeStorageGet(STORAGE_KEYS.customSor, null);
    if (!saved || typeof saved !== 'object') return null;
    const sizes = Object.keys(saved.pipeRates || {});
    if (sizes.length === Object.keys(OLD_PIPE_RATES).length && sizes.every((d) => Number(saved.pipeRates[d]) === OLD_PIPE_RATES[d])) delete saved.pipeRates;
    return saved;
  }

  // Rates that belong to the other app. They stand beside these in the app's storage and in projects of older versions.
  const FOREIGN_RATES = { includes: (k) => k === 'sewerRates' || k === 'spsUnitRate' || /^sw[A-Z]/.test(k) };
  const ownRates = (rates) => Object.fromEntries(Object.entries(rates || {}).filter(([k]) => !FOREIGN_RATES.includes(k)));
  const foreignRates = () => Object.fromEntries(Object.entries(savedSor() || {}).filter(([k]) => FOREIGN_RATES.includes(k)));

  const savedPrefs = safeStorageGet(STORAGE_KEYS.prefs, {});
  const bus = createEventBus();
  let zoningHistory = [];
  let zoningFuture = [];
  let historyMeta = [];
  let futureMeta = [];

  const store = {
    module: APP,
    uiMode: savedPrefs.uiMode || 'advanced', // 'simple' | 'advanced'
    theme: savedPrefs.theme || 'light', // 'light' | 'dark'
    lang: savedPrefs.lang || 'hi', // 'hi' | 'en'
    activeTab: 'project',
    viewMode: 'design', // 'layout' | 'zones' | 'design'
    tool: 'select',
    selected: null,
    multiSelected: new Set(),
    multiSelectedLinks: new Set(),
    lassoSelectionPoly: null,
    hovered: null,
    hoveredZone: null,
    zoneMergeFrom: null,

    projectName: 'sample_town_water',
    importNotes: [], // what the check of the last file found, until it is shown
    network: null, // { name, formula, gridMeters, nodes[], links[], roads[], boundaries[], wardsPoly[], spots[], barriers[], crossings[], zonePolys[], georef, settings }
    results: null, // latest steady or active EPS hour hydraulic results
    zoning: null,  // OZ/DMA plan
    design: null,  // multi-stage design summary
    sim: {
      mode: 'eps', // 'ssa' | 'eps'
      stage: 'ult', // 'base' | 'inter' | 'ult'
      ssaLoad: 'peak', // 'avg' | 'peak' | 'night' | 'hour' | 'custom'
      ssaHour: 7,
      ssaFactor: 1.5,
      epsHours: 24,
      playing: false,
      currentHour: 0,
      pattern: defaultDrawOffPattern(),
      extraLoads: [], // [{ nodeId, lps }]
      fireNodes: [],  // [{ nodeId, lps }]
      fireHour: null, // 0-23; null: the hour in which most water is drawn
      lastRun: null
    },
    population: defaultPopulation(),
    waterCriteria: defaultWaterCriteria(),
    intze: Object.assign(defaultIntzeInputs(), { designedTanks: {} }), // tankId -> IntzeDesignResult
    sor: Object.assign(defaultSor(), ownRates(savedSor())),
    customSorLoaded: Object.keys(ownRates(savedSor())).length > 0,
    materials: loadMaterialLibrary(),
    outputsLog: [], // [{ id, kind, title, detail, timestamp, generator }]

    // Canvas viewport & visual settings
    view: { x: 80, y: 80, zoom: 1.0 },
    display: {
      nodeColor: 'pressure',
      pipeColor: 'velocity',
      customPipeColor: 'auto',
      pipeWidthMult: 1.0,
      bgMap: 'none',
      customMapUrl: '',
      mapOpacity: 0.72,
      offlineOnly: savedPrefs.offlineOnly === true,
      autoUpdateCheck: savedPrefs.autoUpdateCheck !== false,
      showArrows: true,
      showLabels: true,
      showContours: false,
      showNetwork: true
    },

    // Undo / Redo & dirty flags
    history: [],
    future: [],
    networkVersion: 0,
    stepDone: {
      project: false, network: false, population: false,
      zoning: false, design: false, simulation: false, tank: false, outputs: false
    },
    problems: [],
    activePin: null,
    pendingPts: [],
    pendingFrom: null,
    underlay: null,
    georefAlign: null
  };

  /** Why the app may not go online now ('' = it may). Asked by everything that reaches the internet: map tiles, updates, AI models. */
  const offlineReason = () => (!store.display.offlineOnly ? '' : store.lang === 'hi'
    ? '"पूरी तरह ऑफ़लाइन" चालू है, इसलिए app इंटरनेट से नहीं जुड़ती। बंद करने के लिए नक्शे के ऊपर 📡 दबाएँ।'
    : 'Strict Offline is on, so the app does not go online. Turn it off with 📡 above the map.');

  // The settings are shared with the other app, which may be open too: only what was changed here is written over them
  const prefsNow = () => ({ module: store.module, uiMode: store.uiMode, theme: store.theme, lang: store.lang,
    offlineOnly: store.display.offlineOnly, autoUpdateCheck: store.display.autoUpdateCheck !== false });
  let prefsBefore = Object.assign(prefsNow(), { module: '' });
  function savePrefs() {
    const now = prefsNow(), next = Object.assign({}, now, safeStorageGet(STORAGE_KEYS.prefs, null));
    Object.keys(now).forEach((k) => { if (now[k] !== prefsBefore[k]) next[k] = now[k]; });
    safeStorageSet(STORAGE_KEYS.prefs, next);
    prefsBefore = now;
  }

  /** The other app stored something: what must hold in both at once is taken over. True when the screen shows it. */
  function takeShared(key) {
    if (key === STORAGE_KEYS.materialLib) {
      store.materials = loadMaterialLibrary();
      bus.emit('materials:changed', store.materials);
      return true;
    }
    if (key !== STORAGE_KEYS.prefs) return false;
    const saved = safeStorageGet(STORAGE_KEYS.prefs, {}) || {}, was = store.display.offlineOnly;
    store.display.offlineOnly = prefsBefore.offlineOnly = saved.offlineOnly === true;
    store.display.autoUpdateCheck = prefsBefore.autoUpdateCheck = saved.autoUpdateCheck !== false;
    return was !== store.display.offlineOnly;
  }

  function bumpNetworkVersion() {
    store.networkVersion = (store.networkVersion || 0) + 1;
    return store.networkVersion;
  }

  function syncParallelUndoStacks() {
    while (zoningHistory.length > store.history.length) zoningHistory.pop();
    while (historyMeta.length > store.history.length) historyMeta.pop();
    while (zoningFuture.length > store.future.length) zoningFuture.pop();
    while (futureMeta.length > store.future.length) futureMeta.pop();
  }

  // Which loads stand on the junctions. Goes back and forth with the network, or the next design would take the loads of
  // before an Undo for the ones of the chosen stage.
  const loadMark = () => ({ key: store.population._lastAppliedKey || '', stage: store.population.loadStage || '' });
  const withLoads = (zoningJson) => ({ zoning: zoningJson != null ? zoningJson : null, loads: loadMark() });
  function putBack(snap) {
    try { store.zoning = snap.zoning ? JSON.parse(snap.zoning) : null; } catch (_) { store.zoning = null; }
    store.population._lastAppliedKey = snap.loads.key;
    store.population.loadStage = snap.loads.stage;
  }

  // Undo keeps 40 copies of a small network and 8 of a large one. The copies of a large one share all that did not change between
  // them: such a copy is { key: JSON text } of the network, for a list the texts of its elements.
  const isLarge = (net) => Boolean(net && net.nodes && net.nodes.length > 2000);
  const maxCopies = () => (isLarge(store.network) ? 8 : 40);
  /** A copy of the network for undo; `near`: another copy, whose texts are used again where they are the same. */
  function packNetwork(net, near) {
    if (!isLarge(net)) return JSON.stringify(net);
    const was = near && typeof near === 'object' ? near : {}, copy = {};
    Object.keys(net).forEach((key) => {
      const value = net[key], old = was[key];
      if (!Array.isArray(value)) {
        const text = JSON.stringify(value);
        if (text !== undefined) copy[key] = text === old ? old : text;
        return;
      }
      const list = Array.isArray(old) ? old : [];
      let next = 0, places = null; // places: looked up only from the first difference on, as something was put in or taken out there
      copy[key] = value.map((item) => {
        const text = JSON.stringify(item) || 'null';
        if (text === list[next]) return list[next++];
        if (!places) places = new Map(list.map((t, i) => [t, i]));
        const i = places.get(text);
        next = i === undefined ? next + 1 : i + 1;
        return i === undefined ? text : list[i];
      });
    });
    return copy;
  }
  const unpackNetwork = (copy) => (typeof copy === 'string' ? JSON.parse(copy)
    : Object.fromEntries(Object.entries(copy).map(([key, v]) => [key, JSON.parse(Array.isArray(v) ? `[${v.join(',')}]` : v)])));
  const last = (list) => list[list.length - 1];
  /** The zoning that goes with a copy; the text of the neighbouring copy `near` is used again when it is the same. */
  const packZoning = (json, near) => withLoads(near && near.zoning === json ? near.zoning : json);
  const zoningText = () => (store.zoning ? JSON.stringify(store.zoning) : null);

  /** `net`: the network as it was, as JSON text or, from snapshotNetwork, itself. */
  function pushRawSnapshot(net, zoningJson, meta) {
    if (!net) return;
    try {
      const maxHist = maxCopies();
      syncParallelUndoStacks();
      const copy = typeof net !== 'string' ? packNetwork(net, last(store.history)) : isLarge(store.network) ? packNetwork(JSON.parse(net), last(store.history)) : net;
      zoningHistory.push(packZoning(zoningJson, last(zoningHistory)));
      store.history.push(copy);
      historyMeta.push(meta ? Object.assign({}, meta) : null);
      while (store.history.length > maxHist) store.history.shift();
      while (zoningHistory.length > store.history.length) zoningHistory.shift();
      while (historyMeta.length > store.history.length) historyMeta.shift();
      store.future = [];
      zoningFuture = [];
      futureMeta = [];
    } catch (_) {}
  }

  function snapshotNetwork(meta) {
    if (!store.network) return;
    try {
      pushRawSnapshot(store.network, zoningText(), meta || null);
    } catch (_) {}
  }

  function peekUndoMeta() {
    syncParallelUndoStacks();
    if (!store.history.length) return null;
    return historyMeta.length === store.history.length ? (historyMeta[historyMeta.length - 1] || null) : null;
  }

  function peekRedoMeta() {
    syncParallelUndoStacks();
    if (!store.future.length) return null;
    return futureMeta.length === store.future.length ? (futureMeta[futureMeta.length - 1] || null) : null;
  }

  function clearSelection() {
    store.selected = null;
    store.hovered = null;
    store.hoveredZone = null;
    store.zoneMergeFrom = null;
    if (store.multiSelected && typeof store.multiSelected.clear === 'function') store.multiSelected.clear();
    if (store.multiSelectedLinks && typeof store.multiSelectedLinks.clear === 'function') store.multiSelectedLinks.clear();
    store.lassoSelectionPoly = null;
    store.pendingPts = [];
    store.pendingFrom = null;
  }

  function resetAnalysisState(opts = {}) {
    store.results = null;
    store.zoning = null;
    store.design = null;
    if (store.sim) {
      store.sim.playing = false;
      store.sim.currentHour = 0;
      store.sim.lastRun = null;
    }
    store.problems = [];
    store.activePin = null;
    store.georefAlign = null;
    // Prevent cross-project / Undo & Underlay state leaks!
    if (opts.clearHistory !== false) {
      store.history = [];
      store.future = [];
      zoningHistory = [];
      zoningFuture = [];
      historyMeta = [];
      futureMeta = [];
    }
    if (opts.clearUnderlay) {
      store.underlay = null;
    }
    if (store.display) store.display.showNetwork = true;
    clearSelection();
    bus.emit('analysis:reset', opts);
  }

  /** Work that belongs to one project but is not kept in its file: it must not turn up in the next project. */
  function clearProjectWork() {
    store.sim.extraLoads = [];
    store.sim.fireNodes = [];
    store.sim.fireHour = null;
    store.intze.designedTanks = {};
    store.outputsLog = [];
    store.projectKey = null; // the saved project that is open; none yet
    store.stepDone = { project: true, network: false, population: false, zoning: false, design: false, simulation: false, tank: false, outputs: false };
  }

  function undo() {
    if (!store.history.length) return false;
    syncParallelUndoStacks();
    const maxHist = maxCopies();
    const poppedMeta = historyMeta.length === store.history.length ? historyMeta.pop() : null;
    store.future.push(packNetwork(store.network, last(store.history)));
    zoningFuture.push(packZoning(zoningText(), last(zoningHistory)));
    futureMeta.push(poppedMeta || null);
    while (store.future.length > maxHist) store.future.shift();
    while (zoningFuture.length > store.future.length) zoningFuture.shift();
    while (futureMeta.length > store.future.length) futureMeta.shift();
    store.network = unpackNetwork(store.history.pop());
    if (zoningHistory.length > store.history.length) putBack(zoningHistory.pop());
    store.results = null;
    clearSelection();
    bus.emit('network:changed', { reason: 'undo' });
    return true;
  }

  function redo() {
    if (!store.future.length) return false;
    syncParallelUndoStacks();
    const maxHist = maxCopies();
    const poppedMeta = futureMeta.length === store.future.length ? futureMeta.pop() : null;
    store.history.push(packNetwork(store.network, last(store.future)));
    zoningHistory.push(packZoning(zoningText(), last(zoningFuture)));
    historyMeta.push(poppedMeta || null);
    while (store.history.length > maxHist) store.history.shift();
    while (zoningHistory.length > store.history.length) zoningHistory.shift();
    while (historyMeta.length > store.history.length) historyMeta.shift();
    store.network = unpackNetwork(store.future.pop());
    if (zoningFuture.length > store.future.length) putBack(zoningFuture.pop());
    store.results = null;
    clearSelection();
    bus.emit('network:changed', { reason: 'redo' });
    return true;
  }

  function ensureNetworkArrays(net) {
    if (!net || typeof net !== 'object') return net;
    net.nodes = Array.isArray(net.nodes) ? net.nodes : [];
    net.links = Array.isArray(net.links) ? net.links : [];
    net.roads = Array.isArray(net.roads) ? net.roads : [];
    net.boundaries = Array.isArray(net.boundaries) ? net.boundaries : [];
    net.wardsPoly = Array.isArray(net.wardsPoly) ? net.wardsPoly : [];
    net.spots = Array.isArray(net.spots) ? net.spots : [];
    net.barriers = Array.isArray(net.barriers) ? net.barriers : [];
    net.crossings = Array.isArray(net.crossings) ? net.crossings : [];
    net.zonePolys = Array.isArray(net.zonePolys) ? net.zonePolys : [];
    net.tubewells = Array.isArray(net.tubewells) ? net.tubewells : [];
    net.risingMains = Array.isArray(net.risingMains) ? net.risingMains : [];
    net.kmlLayers = Array.isArray(net.kmlLayers) ? net.kmlLayers : [];
    net.settings = (net.settings && typeof net.settings === 'object') ? net.settings : { minPressure: 17, maxPressure: 35, maxVelocity: 3.0, minVelocity: 0.3 };
    return net;
  }

  const Check = () => (globalThis.WL && globalThis.WL.ImportCheck) || require('../io/import_check.js');
  /** The network of a file: its lists complete, its values looked at. What was found stands in store.importNotes until it is shown. */
  function checkedNetwork(net, o) {
    ensureNetworkArrays(net);
    store.importNotes = Check().network(net, o);
    return net;
  }

  function listSavedProjects() {
    const raw = safeStorageGet(STORAGE_KEYS.projects, {});
    const safe = Object.create(null);
    if (raw && typeof raw === 'object') {
      Object.keys(raw).forEach((k) => {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        safe[k] = raw[k];
      });
    }
    return safe;
  }

  // User-entered population inputs (everything except derived/cached values)
  function populationInputs() {
    const p = store.population;
    return {
      baseYear: p.baseYear, areaHa: p.areaHa, satDensity: p.satDensity, lpcd: p.lpcd,
      floatingPct: p.floatingPct, selectedMethod: p.selectedMethod, allocMethod: p.allocMethod,
      stageUse: p.stageUse, loadStage: p.loadStage || '', keptMark: p.keptMark || '', directUltPop: Number(p.directUltPop) || 0, floatingIn: p.floatingIn === true, cityUltPop: Number(p.cityUltPop) || 0,
      wardGrowth: p.wardGrowth, wardYear: p.wardYear, growth: p.growth, dens: p.dens, town: p.town, wards: p.wards, census: p.census
    };
  }

  // Start a project's population from the sample town ('sample') or with no wards/census at all ('blank')
  function resetPopulation(kind) {
    Object.assign(store.population, defaultPopulation(), { _lastAppliedKey: '' });
    if (kind === 'blank') { store.population.wards = []; store.population.census = []; }
  }

  // An imported network must not silently inherit the untouched sample town's people
  function dropSamplePopulation() {
    const p = store.population;
    if (Number(p.directUltPop) > 0) return false;
    let dropped = false;
    if (JSON.stringify(p.wards) === JSON.stringify(defaultWards())) { p.wards = []; dropped = true; }
    if (JSON.stringify(p.census) === JSON.stringify(defaultCensus())) { p.census = []; dropped = true; }
    if (dropped) { p.lastForecast = null; p._lastAppliedKey = ''; }
    return dropped;
  }

  function fingerprint(value) {
    const s = JSON.stringify(value);
    let h1 = 0x811c9dc5, h2 = 5381;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = (Math.imul(h2, 33) + c) | 0;
    }
    return `${s.length}:${h1}:${h2}`;
  }

  // --- Is the design still that of the network on the screen? ---
  // Everything a design depends on or decides. Places, names and colours are left out: changing them changes no result.
  const DESIGN_NODE_KEYS = ['id', 'type', 'elevation', 'head', 'demand', 'il', 'stagingM', 'initialLevel', 'minLevel', 'maxLevel', 'diameter', 'isExisting'];
  const DESIGN_LINK_KEYS = ['id', 'type', 'from', 'to', 'length', 'diameter', 'roughness', 'material', 'pressureClass', 'manningN', 'slope', 'status', 'fixed', 'minorLoss',
    'valveType', 'setting', 'designHead', 'designFlow', 'shutoffHead', 'checkValve'];
  function designStamp() {
    const net = store.network || {}, pick = (keys) => (x) => keys.map((k) => (x[k] === undefined || (k === 'isExisting' && x.ownByLock) ? null : x[k]));
    const formula = (net.settings || {}).formula || net.formula || 'HW', links = net.links || [];
    const all = [APP, null, (net.settings || {}).minorLossPct || 0, formula, (net.nodes || []).map(pick(DESIGN_NODE_KEYS)), links.map(pick(DESIGN_LINK_KEYS))];
    // What only some networks have: bores given by a file, and the roughness that Darcy-Weisbach takes. Without them the stamp is that of older projects
    const more = links.map((l) => [l.id, Number(l.innerDia) > 0 && Number(l.innerDiaOf) === Number(l.diameter) ? Number(l.innerDia) : null, formula === 'DW' && l.type === 'pipe' && Number(l.roughnessDW ?? 0.1) !== 0.1 ? Number(l.roughnessDW) : null]).filter((x) => x[1] !== null || x[2] !== null);
    const drives = links.filter((l) => l.type === 'pump' && l.vfd === true).map((l) => [l.id, 'vfd', Number(l.vfdTarget) || null]);
    return fingerprint(more.length || drives.length ? all.concat([more.concat(drives)]) : all);
  }

  // --- Whose are the demands on the junctions: given out from the population, or the user's own (typed, or from an EPANET file)? ---
  // demandOwn marks the user's; giving out demands from the population takes the mark away (applyNodalDemands).
  function demandMark() {
    const d = ((store.network && store.network.nodes) || []).filter((n) => n.type === 'junction' && n.demandOwn).map((n) => [n.id, Number(n.demand)]);
    return d.length ? fingerprint(d) : '';
  }
  /** Call after giving out the demands from the population. */
  function markLoads() { store.population.keptMark = ''; }
  /**
   * The user's own demands on junctions: { kept: asked before and to stay, lps: the sum of all, count: how many }; null = there are none.
   * mld: what the population asks for now. After a change of it an earlier "keep mine" is asked again.
   */
  function ownLoads(mld) {
    const now = demandMark();
    if (!now) return null;
    const js = store.network.nodes.filter((n) => n.type === 'junction');
    return { kept: store.population.keptMark === `${now}|${Number(mld || 0).toFixed(3)}`, lps: js.reduce((s, n) => s + (Number(n.demand) || 0), 0), count: js.filter((n) => n.demandOwn).length };
  }
  function keepOwnLoads(mld) { store.population.keptMark = `${demandMark()}|${Number(mld || 0).toFixed(3)}`; store.population.loadStage = ''; store.population._lastAppliedKey = ''; }

  // The settings a design or a zoning is made with: changed later, the result is out of date though the network is the same
  const DESIGN_CRITERIA = ['peakFactor', 'minPressureM', 'maxPressureM', 'pipeLibrary', 'minPipeMm', 'maxPipeMm', 'maxHdpeMm', 'maxHeadlossPerKm',
    'maxVelocityMs', 'nightFactor', 'minorLossPct', 'maxStagingM', 'mainOutMinHeadM', 'designForLoadCases', 'ohtFillHours'];
  const ZONING_CRITERIA = ['zoningMode', 'maxOzPop', 'ozPopTolPct', 'targetZones', 'maxElevSpreadM', 'personsPerConn', 'ohtFillHours', 'twSpacingM',
    'useCustomStandbyTw', 'standbyTwTable', 'minPressureM', 'maxPressureM', 'maxStagingM', 'ohtCapacityRoundKl', 'lossPct'];
  // An empty velocity limit (0) counts as in the projects made before it had a field, so their designs stay current
  const criteriaStamp = (keys) => fingerprint(keys.map((k) => (k === 'maxVelocityMs' ? store.waterCriteria[k] || null : store.waterCriteria[k] ?? null))
    .concat(keys === ZONING_CRITERIA ? [store.sim.pattern] : [])); // the hours of drawing off decide the size of the tanks
  function setZoning(plan) {
    store.zoning = plan || null;
    if (store.zoning) store.zoning.criteriaStamp = criteriaStamp(ZONING_CRITERIA);
  }
  // The zones were made for another demand than the population asks for now
  const zoningDemandChanged = () => {
    const b = store.zoning && store.zoning.basis, pf = store.population.lastForecast;
    if (!b || !(b.mld > 0) || !pf) return false;
    const now = { base: pf.baseMld, inter: pf.interMld }[store.population.stageUse] || pf.ultMld;
    return Math.abs(now - b.mld) > 0.001 * b.mld;
  };
  const zoningIsStale = () => Boolean(store.zoning) && ((Boolean(store.zoning.criteriaStamp) && store.zoning.criteriaStamp !== criteriaStamp(ZONING_CRITERIA)) || zoningDemandChanged());

  /** Keep a design together with the state of the network and the settings it belongs to. */
  function setDesign(design) {
    store.design = design || null;
    if (store.design) Object.assign(store.design, { stamp: designStamp(), criteriaStamp: criteriaStamp(DESIGN_CRITERIA) });
  }

  // A simulation depends on the network and on what is set in its own tab
  function simulationStamp(networkStamp) {
    const s = store.sim;
    return fingerprint([networkStamp, s.mode, s.mode === 'ssa' ? [s.ssaLoad, s.ssaFactor] : s.epsHours, s.stage, s.pattern, s.extraLoads, s.fireNodes, s.fireNodes.length ? s.fireHour : null,
      store.waterCriteria.ohtFillHours, store.waterCriteria.peakFactor, store.population.loadStage || '']);
  }

  /** Keep a simulation together with the network and the settings it was run for. */
  function setSimulation(run) {
    store.sim.lastRun = run || null;
    if (run) run.stamp = simulationStamp(designStamp());
  }

  /** Which results no longer belong to what is on the screen: the network or the simulation settings changed. */
  function staleResults() {
    const run = store.sim.lastRun;
    if (!store.design && !run) return { design: false, simulation: false };
    const now = designStamp();
    const limits = Boolean(store.design && store.design.criteriaStamp) && store.design.criteriaStamp !== criteriaStamp(DESIGN_CRITERIA);
    return { design: Boolean(store.design) && (store.design.stamp !== now || limits), simulation: Boolean(run) && run.stamp !== simulationStamp(now) };
  }
  const designIsStale = () => staleResults().design;
  const simulationIsStale = () => staleResults().simulation;

  /** Of the water design, for the cost estimate: 'missing', 'outdated' or 'current'. */
  const waterDesignState = () => (!store.design ? 'missing' : designIsStale() ? 'outdated' : 'current');

  /** The design for the cost estimate, marked when it no longer belongs to the network. */
  function designForCost() {
    return store.design ? Object.assign({}, store.design, { outdated: designIsStale() }) : null;
  }

  // --- Unsaved-work tracking: fingerprint of everything the user can edit in a project ---
  let cleanMark = null;
  function workFingerprint() {
    return fingerprint([store.module, store.network, store.zoning, populationInputs(), store.waterCriteria, store.sim.pattern, intzeInputs(),
      store.sor, store.sim.extraLoads, store.sim.fireNodes, store.sim.fireHour, tankInputs()]);
  }
  const intzeInputs = () => Object.assign({}, store.intze, { designedTanks: undefined });

  // Of every designed tank what it was designed from. The design itself is made again on opening, by the rules of the day.
  function tankInputs() {
    const out = {};
    Object.keys(store.intze.designedTanks).forEach((id) => { const from = store.intze.designedTanks[id].madeFrom; if (from) out[id] = JSON.parse(from); });
    return out;
  }
  function designTanksAgain(tanks) {
    const Intze = globalThis.WL && globalThis.WL.Intze;
    if (!Intze || !isObj(tanks)) return;
    Object.keys(tanks).forEach((id) => {
      if (!isObj(tanks[id])) return;
      try { store.intze.designedTanks[id] = Object.assign(Intze.designIntzeTank(tanks[id]), { madeFrom: JSON.stringify(tanks[id]) }); }
      catch (e) { console.warn('Tank not designed again', id, e.message); }
    });
    store.stepDone.tank = Object.keys(store.intze.designedTanks).length > 0;
  }

  /** The design limits, the draw-off pattern, the inputs of the tank design and the rates as the app gives them: for the next project. */
  function resetCriteria() {
    Object.assign(store.waterCriteria, defaultWaterCriteria());
    Object.assign(store.intze, defaultIntzeInputs());
    store.sim.pattern = defaultDrawOffPattern();
    takeSor(savedSor());
  }

  // Everything that makes up the project except its network
  function projectInputs() {
    return {
      module: store.module,
      projectName: store.projectName,
      population: populationInputs(),
      waterCriteria: store.waterCriteria,
      pattern: store.sim.pattern,
      extraLoads: store.sim.extraLoads,
      fireNodes: store.sim.fireNodes,
      fireHour: store.sim.fireHour,
      sor: store.sor,
      intze: intzeInputs(),
      tanks: tankInputs(),
      zoning: store.zoning || null,
      // Without the results of every pipe, which are solved again on opening; the cost estimate needs the rest
      design: store.design ? Object.assign({}, store.design, { results: null, linkChecks: null }) : null
    };
  }
  /** The open work is the saved work: as it is now, or as it was at `mark`, when writing it took a while. */
  function markWorkClean(mark) { cleanMark = mark || workFingerprint(); }
  function hasUnsavedWork() { return cleanMark !== null && workFingerprint() !== cleanMark; }

  function saveCurrentProject(name) {
    const rawName = String(name || store.projectName || 'waterlite_project').trim();
    const projName = (rawName === '__proto__' || rawName === 'constructor' || rawName === 'prototype' || !rawName)
      ? 'waterlite_project'
      : rawName;
    store.projectName = projName;
    const all = listSavedProjects();
    all[projName] = Object.assign({ savedAt: new Date().toISOString(), network: store.network }, projectInputs());
    let res = safeStorageSet(STORAGE_KEYS.projects, all);
    store.lastSaveSkippedZoning = false;
    if (!res.ok && (all[projName].zoning || all[projName].design)) {
      // Zoning and design can be recomputed; the network cannot. Keep the network if they do not fit with it.
      all[projName].zoning = null;
      all[projName].design = null;
      res = safeStorageSet(STORAGE_KEYS.projects, all);
      store.lastSaveSkippedZoning = res.ok;
    }
    store.lastSaveOk = res.ok;
    store.lastSaveError = res.error;
    if (res.ok && !store.lastSaveSkippedZoning) markWorkClean();
    if (res.ok) bus.emit('projects:changed', all);
    else bus.emit('projects:save_failed', { name: projName, error: res.error });
    return projName;
  }

  function loadSavedProject(name) {
    const all = listSavedProjects();
    const rec = Object.prototype.hasOwnProperty.call(all, name) ? all[name] : null;
    if (!rec || !rec.network) return false;
    return openRecord(rec, name);
  }

  /** For the browser, where projects stay in the app's storage. */
  function renameSavedProject(name, to) {
    const all = listSavedProjects();
    if (!all[name]) return false;
    const next = Object.create(null);
    Object.keys(all).forEach((k) => { next[k === name ? to : k] = k === name ? Object.assign({}, all[k], { projectName: to }) : all[k]; });
    return safeStorageSet(STORAGE_KEYS.projects, next).ok;
  }
  function removeSavedProject(name) {
    const all = listSavedProjects();
    delete all[name];
    return safeStorageSet(STORAGE_KEYS.projects, all).ok;
  }

  // --- The open work over an update: kept before the installer closes the app, opened again by the new version ---
  // A copy of its own, so that no saved project is overwritten. Without room for a copy the project is saved under its name.
  // `from`: the version an update started from; empty for the copy that is kept in case the app ends unexpectedly.
  function workCopy(from) {
    return { at: new Date().toISOString(), from: from || '', name: store.projectName, key: store.projectKey || null, tab: store.activeTab, viewMode: store.viewMode,
      unsaved: hasUnsavedWork(), record: Object.assign({ network: store.network }, projectInputs()) };
  }
  function keepForUpdate(fromVersion) {
    const kept = workCopy(fromVersion);
    if (safeStorageSet(STORAGE_KEYS.resume, kept).ok) return { ok: true, saved: 'copy' };
    const name = saveCurrentProject();
    if (!store.lastSaveOk) return { ok: false };
    const res = safeStorageSet(STORAGE_KEYS.resume, Object.assign(kept, { name, unsaved: false, record: null }));
    return { ok: res.ok, saved: 'project' };
  }
  function dropKept() { try { localStorage.removeItem(STORAGE_KEYS.resume); } catch (_) { /* nothing kept */ } }

  const keepInStorage = (copy) => safeStorageSet(STORAGE_KEYS.resume, copy).ok;
  const keptInStorage = () => safeStorageGet(STORAGE_KEYS.resume, null);

  /** Open kept work: `copy`, or what stands in the app's storage. Returns { name, from, tab, viewMode, unsaved }, or null when there is none. */
  function openKept(copy) {
    const kept = copy || keptInStorage();
    if (!kept || typeof kept !== 'object') return null;
    if (kept.record && kept.record.network) { if (!openRecord(kept.record, kept.name)) return null; store.projectKey = kept.key || null; }
    else if (!loadSavedProject(kept.name)) { dropKept(); return null; }
    return kept;
  }

  /** Put a project in place of the open one. False for a project of the other app: that one is not touched. */
  function openRecord(rec, name) {
    if (rec.module && rec.module !== APP) return false;
    store.projectName = rec.projectName || name;
    store.network = checkedNetwork(JSON.parse(JSON.stringify(rec.network)));
    // Start from defaults so nothing from the previously open project leaks in
    const copy = (v) => JSON.parse(JSON.stringify(v));
    resetPopulation('sample');
    if (rec.population) Object.assign(store.population, copy(rec.population), { wardGrowth: rec.population.wardGrowth === 'character' ? 'character' : 'town' });
    resetCriteria();
    if (rec.waterCriteria) Object.assign(store.waterCriteria, copy(rec.waterCriteria));
    if (rec.intze) Object.assign(store.intze, copy(rec.intze));
    if (Array.isArray(rec.pattern) && rec.pattern.length === 24) store.sim.pattern = copy(rec.pattern);
    if (rec.sor) takeSor(copy(rec.sor)); // a project saved before it had its own rates takes those of the app
    resetAnalysisState({ clearHistory: true, clearUnderlay: true });
    clearProjectWork();
    ['extraLoads', 'fireNodes'].forEach((k) => { if (Array.isArray(rec[k])) store.sim[k] = copy(rec[k]).filter(Boolean); }); // one without its junction is marked in the list, and the simulation tells it
    store.sim.fireHour = hourOfDay(rec.fireHour);
    if (rec.zoning) store.zoning = copy(rec.zoning);
    store.design = rec.design ? copy(rec.design) : null; // with its own stamp: a design saved out of date stays out of date
    // The ticks of this project, not those of the one that was open before
    Object.assign(store.stepDone, { network: store.network.nodes.length > 0, population: Boolean(store.population.loadStage), zoning: Boolean(store.zoning), design: Boolean(store.design) });
    designTanksAgain(rec.tanks && copy(rec.tanks));
    const { WaterZoning, Population } = globalThis.WL || {};
    if (store.zoning && WaterZoning && Population) WaterZoning.renewMachinery(store.network, store.zoning, Population.forecastForState(store));
    bus.emit('project:loaded', rec);
    return true;
  }

  // --- The whole project in one JSON file ---
  // The network stands at the top, as in the files written up to 3.9.7, so those open here and new ones open there.
  const PROJECT_KEY = 'waterliteProject';
  // The module comes first of all: the list of projects reads only the beginning of each file.
  const MODULE_KEY = 'waterliteModule';
  function projectFile() { return recordFile(Object.assign({ network: store.network }, projectInputs())); }
  /** The file of a record as the app's storage holds it. */
  function recordFile(rec) {
    // A project of the other app without rates of its own gets those the user changed; the rest it takes from that app
    const kind = kindOf(rec) || APP, inputs = Object.assign({ sor: kind === APP ? store.sor : savedSor() }, rec);
    delete inputs.network;
    const network = Object.assign({}, rec.network);
    delete network[MODULE_KEY];
    return Object.assign({ [MODULE_KEY]: kind }, network, { [PROJECT_KEY]: inputs });
  }

  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  // The values of `given` that fit `model`: same names, same kinds. A file comes from outside and may hold anything.
  function scheduleOf(given) {
    const own = ((typeof self !== 'undefined' && self.WL && self.WL.RateList) || require('../engine/water/rate_list.js')).cleanSchedule(given);
    return own ? { schedule: own } : {};
  }

  function fitting(model, given) {
    const out = {};
    if (!isObj(given)) return out;
    Object.keys(model).forEach((k) => {
      const m = model[k], v = given[k];
      if (typeof m === 'number') { if (v !== null && v !== '' && typeof v !== 'object' && Number.isFinite(Number(v))) out[k] = Number(v); }
      else if (Array.isArray(m)) {
        if (!Array.isArray(v)) return;
        const row = m[0], blank = {};
        Object.keys(row).forEach((c) => { blank[c] = typeof row[c] === 'number' ? 0 : ''; });
        out[k] = v.filter(isObj).map((x) => Object.assign({}, blank, fitting(row, x)));
      } else if (m !== null && typeof v === typeof m) out[k] = v;
    });
    return out;
  }

  // Zoning and design are shown in many tables. Text of a file is kept from being read as HTML there; names of the network stay.
  function plainText(value, names) {
    if (typeof value === 'string') return names.has(value) ? value : value.replace(/[<>"]/g, (c) => ({ '<': '‹', '>': '›', '"': '”' })[c]);
    if (Array.isArray(value)) return value.map((v) => plainText(v, names));
    if (!isObj(value)) return value;
    const out = {};
    Object.keys(value).forEach((k) => { if (k !== '__proto__') out[k] = plainText(value[k], names); });
    return out;
  }

  // { size: rate } and [{ nodeId, label, lps }] of a file, without what is no number
  const numbersOf = (o) => Object.fromEntries(Object.entries(o).filter(([d, v]) => Number(d) > 0 && v !== null && v !== '' && Number.isFinite(Number(v))).map(([d, v]) => [d, Number(v)]));

  function populationOf(given) {
    const out = Object.assign({ wards: [], census: [] }, fitting(defaultPopulation(), given)), g = isObj(given) ? given : {};
    const rows = Array.isArray(g.wards) ? g.wards.filter(isObj) : [], Town = typeof globalThis !== 'undefined' && globalThis.WL && globalThis.WL.TownWards;
    out.wards.forEach((w, i) => { // a ward number may be "21A"
      if (typeof rows[i].no === 'string') w.no = rows[i].no;
      if (typeof rows[i].poly === 'string') w.poly = rows[i].poly;
    });
    out.town = Town ? Town.clean(g.town) : null;
    return out;
  }

  /** Whose is the project of this file: 'water', 'sewer', or '' where it does not say. */
  function kindOf(file) {
    const kind = file && ((isObj(file[PROJECT_KEY]) && file[PROJECT_KEY].module) || file[MODULE_KEY] || file.module || ((file.network || file).formula === 'MANNING' && 'sewer'));
    return kind === 'water' || kind === 'sewer' ? kind : '';
  }

  /** An hour of the day, 0 to 23, or null */
  function hourOfDay(v) { return Number.isInteger(v) && v >= 0 && v < 24 ? v : null; }

  /** Extra demand and fire water of a file beside a network that has been taken, looked at like those of a project file */
  function takeLoads(loads) {
    const ids = new Set(store.network.nodes.filter((x) => x.type === 'junction').map((x) => x.id));
    [['extraLoads', ['अतिरिक्त मांग', 'Extra demand']], ['fireNodes', ['आग का पानी', 'Fire water']]].forEach(([key, words]) => {
      const got = Check().loads((loads && loads[key]) || [], ids, words);
      store.sim[key] = got.list; store.importNotes = store.importNotes.concat(got.notes);
    });
    store.sim.fireHour = hourOfDay(loads && loads.fireHour);
  }

  /** Open the project of a JSON file. False when the file holds a network only, or a project of the other app (kindOf). */
  function openProjectFile(file, name) {
    const given = file && file[PROJECT_KEY];
    if (!isObj(given) || (kindOf(file) || APP) !== APP) return false;
    const network = Object.assign({}, file);
    delete network[PROJECT_KEY];
    delete network[MODULE_KEY];
    const names = new Set(network.nodes.concat(network.links || []).filter(isObj).map((x) => x.id));
    const p = plainText(given, names), C = Check(), notes = [];
    const zoning = isObj(p.zoning) && Array.isArray(p.zoning.zones) ? p.zoning : null;
    // Numbers that cannot be are told and replaced by the app's own; `fitting` alone would drop a text and take any number
    const numbers = (model, part, fitted) => { notes.push(...C.settings(model, part, fitted)); return fitted; };
    const population = numbers(defaultPopulation(), p.population, populationOf(p.population)), sor = isObj(p.sor)
      ? Object.assign(fitting(defaultSor(), p.sor), isObj(p.sor.pipeRates) ? { pipeRates: numbersOf(p.sor.pipeRates) } : {}, scheduleOf(p.sor.schedule)) : null;
    notes.push(...C.people(p.population, population), ...(sor ? C.rates(defaultSor(), p.sor, sor) : []));
    const pattern = Array.isArray(p.pattern) && p.pattern.length === 24 && p.pattern.every((v) => C.numberOf(v, 0, 24) !== null) ? p.pattern.map(Number) : null;
    if (!pattern && !C.absent(p.pattern)) notes.push(C.note('pattern', '', p.pattern, null, '24 घंटे का मांग-पैटर्न ठीक नहीं है। उसकी जगह ऐप का पैटर्न लिया गया।', 'The demand pattern of 24 hours cannot be right. That of the app was taken in its place.'));
    if (!zoning && !C.absent(p.zoning)) notes.push(C.note('zoning', '', null, null, 'फ़ाइल की ज़ोनिंग पढ़ी नहीं जा सकी। ज़ोनिंग दोबारा चलाएँ।', 'The zoning of the file could not be read. Run the zoning again.'));
    const ids = new Set(network.nodes.filter((x) => isObj(x) && x.type === 'junction').map((x) => x.id)), loadsOf = (list, words) => { const got = C.loads(list, ids, words); notes.push(...got.notes); return got.list; };
    const fireHour = hourOfDay(p.fireHour);
    if (fireHour === null && !C.absent(p.fireHour)) notes.push(C.note('fireHour', '', p.fireHour, null, 'आग के पानी का घंटा ठीक नहीं है। उसकी जगह सबसे ज़्यादा मांग वाला घंटा लिया गया।', 'The hour of the fire water cannot be right. The hour in which most water is drawn was taken in its place.'));
    const done = openRecord({
      projectName: String(p.projectName || name),
      module: APP,
      network,
      population,
      waterCriteria: numbers(defaultWaterCriteria(), p.waterCriteria, fitting(defaultWaterCriteria(), p.waterCriteria)),
      intze: numbers(defaultIntzeInputs(), p.intze, fitting(defaultIntzeInputs(), p.intze)),
      sor,
      extraLoads: loadsOf(p.extraLoads, ['अतिरिक्त मांग', 'Extra demand']),
      fireNodes: loadsOf(p.fireNodes, ['आग का पानी', 'Fire water']),
      fireHour,
      tanks: isObj(p.tanks) ? p.tanks : null,
      pattern,
      zoning,
      design: isObj(p.design) && Array.isArray(p.design.stages) ? p.design : null
    }, name);
    if (done) store.importNotes = store.importNotes.concat(notes);
    return done;
  }

  // --- Rates: every project has its own; those kept in the app's storage are for the next new project ---
  let sorBefore = JSON.stringify(store.sor);
  function takeSor(rates) {
    store.sor = Object.assign(defaultSor(), ownRates(rates));
    sorBefore = JSON.stringify(store.sor);
    store.customSorLoaded = JSON.stringify(Object.assign(defaultSor(), store.sor)) !== JSON.stringify(defaultSor());
  }

  /** Rates the user changed: for the open project, and only the changed ones also for new projects. An old project may have old rates in all the others. */
  function saveCustomSor(sorObj, whole) {
    const was = JSON.parse(sorBefore), next = savedSor() || {};
    const changed = (now, old) => Object.fromEntries(Object.entries(now || {}).filter(([k, v]) => k !== 'pipeRates' && k !== 'schedule' && v !== (old || {})[k]));
    takeSor(sorObj);
    Object.assign(next, changed(store.sor, was));
    const sizes = changed(store.sor.pipeRates, was.pipeRates);
    if (JSON.stringify(store.sor.schedule) !== JSON.stringify(was.schedule)) { if (store.sor.schedule) next.schedule = store.sor.schedule; else delete next.schedule; }
    if (Object.keys(sizes).length) next.pipeRates = Object.assign({}, next.pipeRates, sizes);
    safeStorageSet(STORAGE_KEYS.customSor, whole ? Object.assign(foreignRates(), store.sor) : next); // whole: an imported list, every rate of it
    bus.emit('sor:changed', store.sor);
  }

  function resetSorDefaults() {
    takeSor(null);
    const others = foreignRates();
    if (Object.keys(others).length) safeStorageSet(STORAGE_KEYS.customSor, others);
    else try { if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEYS.customSor); } catch (_) {}
    bus.emit('sor:changed', store.sor);
  }

  function saveMaterialLibrary(list) {
    if (!Array.isArray(list) || !list.length) return store.materials;
    store.materials = list.map((m) => ({
      id: String(m.id || m.name || 'CUSTOM').trim(),
      name: String(m.name || m.id || 'Custom Material').trim(),
      category: (m.category === 'sewer' || m.category === 'both') ? m.category : 'water',
      hazenC: Math.max(40, Math.min(180, Number(m.hazenC) || 140)),
      manningN: Math.max(0.005, Math.min(0.05, Number(m.manningN) || 0.013)),
      darcyMm: Math.max(0.001, Math.min(20, Number(m.darcyMm) || 0.1)),
      modulusGpa: Math.max(0.1, Math.min(500, Number(m.modulusGpa) || 100)),
      mopM: Math.max(0, Math.min(500, Number(m.mopM) || 0)),
      std: String(m.std || '').trim(),
      builtin: Boolean(m.builtin)
    }));
    safeStorageSet(STORAGE_KEYS.materialLib, store.materials);
    bus.emit('materials:changed', store.materials);
    return store.materials;
  }

  function resetMaterialLibrary() {
    store.materials = defaultMaterialLibrary();
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEYS.materialLib); } catch (_) {}
    bus.emit('materials:changed', store.materials);
    return store.materials;
  }

  function findMaterial(matLabel) {
    const list = store.materials || defaultMaterialLibrary();
    const raw = String(matLabel || '').trim().toUpperCase();
    if (!raw) return null;
    const exact = list.find((m) => m.id.toUpperCase() === raw || m.name.toUpperCase() === raw);
    if (exact) return exact;
    const partial = list.find((m) => raw.includes(m.id.toUpperCase()) || m.id.toUpperCase().includes(raw));
    return partial || null;
  }

  function registerOutput(entry) {
    const idx = store.outputsLog.findIndex((o) => o.id === entry.id);
    const rec = Object.assign({ timestamp: new Date().toLocaleTimeString() }, entry);
    if (idx >= 0) store.outputsLog[idx] = rec;
    else store.outputsLog.unshift(rec);
    bus.emit('outputs:changed', store.outputsLog);
  }

  return {
    APP,
    kindOf,
    store,
    bus,
    STORAGE_KEYS,
    defaultWards,
    defaultCensus,
    defaultPopulation,
    resetPopulation,
    dropSamplePopulation,
    markWorkClean,
    workFingerprint,
    workCopy,
    keepInStorage,
    keptInStorage,
    recordFile,
    renameSavedProject,
    removeSavedProject,
    hasUnsavedWork,
    clearProjectWork,
    resetCriteria,
    projectFile,
    openProjectFile,
    takeLoads,
    designStamp,
    setDesign,
    setSimulation,
    staleResults,
    designIsStale,
    waterDesignState,
    keepForUpdate,
    openKept,
    dropKept,
    setZoning,
    zoningIsStale,
    markLoads,
    ownLoads,
    keepOwnLoads,
    simulationIsStale,
    designForCost,
    defaultWaterCriteria,
    defaultDrawOffPattern,
    earlierDrawOffPattern,
    defaultSor,
    defaultMaterialLibrary,
    savePrefs,
    takeShared,
    offlineReason,
    bumpNetworkVersion,
    clearSelection,
    resetAnalysisState,
    snapshotNetwork,
    pushRawSnapshot,
    peekUndoMeta,
    peekRedoMeta,
    undo,
    redo,
    ensureNetworkArrays,
    checkedNetwork,
    listSavedProjects,
    saveCurrentProject,
    loadSavedProject,
    saveCustomSor,
    resetSorDefaults,
    saveMaterialLibrary,
    resetMaterialLibrary,
    findMaterial,
    registerOutput
  };
});
