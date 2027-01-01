/**
 * WaterLite v3.0 — Main Workbench Orchestrator
 * Wires Splash, Windows Menu Bar, Resizable Sidebar, 8-Tab Water / 6-Tab Sewer Router,
 * Theme/Mode/Language toggles, Keyboard Shortcuts & File Importers.
 */
(function (root) {
  'use strict';

  const WATER_TABS = [
    { id: 'project', key: 'tProject' },
    { id: 'network', key: 'tNetwork' },
    { id: 'population', key: 'tPopulation' },
    { id: 'zoning', key: 'tZoning' },
    { id: 'design', key: 'tDesign' },
    { id: 'simulation', key: 'tSimulation' },
    { id: 'tank', key: 'tTank' },
    { id: 'outputs', key: 'tOutputs' }
  ];

  const S = () => root.WL.State.store;

  // --- The other app: water and sewer have their own code. On the desktop they are two programs: the other one is started
  // with a note, and this one closes once it has taken it. In the browser they are two pages ---
  const PAGES = { water: 'index.html', sewer: 'sewer.html' };
  const HANDOVER_KEY = 'wl3_handover';
  let leaving = false; // the page is left on purpose: no question of the browser

  /** Go to the other app. what: { tab } or { project: name } or { json, name } or { kept: true }; nothing = its sample. */
  function goToApp(mod, what) {
    const isHi = S().lang === 'hi', note = JSON.stringify(Object.assign({ to: mod }, what));
    const invoke = root.WL.UI.getTauriInvoke();
    if (invoke) return startOtherApp(invoke, mod, note);
    try {
      sessionStorage.setItem(HANDOVER_KEY, note);
    } catch (_) {
      if (what && what.json) { root.WL.UI.toast(isHi ? `⚠ यह file बड़ी है। ऊपर "${mod === 'sewer' ? 'सीवर' : 'पेयजल'}" दबाएँ और file वहाँ खोलें।` : `⚠ This file is large. Press "${mod === 'sewer' ? 'Sewer' : 'Water'}" above and open the file there.`, 9000); return; }
    }
    root.WL.State.savePrefs();
    const go = () => { leaving = true; location.href = PAGES[mod]; };
    // Saved or given up on purpose: no copy of this work to offer later
    root.WL.Projects.keep(null).then(go, go);
  }

  /** Start the other program and close this one. If it does not come up, this one stays as it is, with its work. */
  async function startOtherApp(invoke, mod, note) {
    if (leaving) return;
    leaving = true;
    const isHi = S().lang === 'hi', name = mod === 'sewer' ? (isHi ? 'सीवर' : 'Sewer') : (isHi ? 'पेयजल' : 'Water');
    root.WL.State.savePrefs();
    root.WL.UI.openModal(isHi ? `${name} app खुल रहा है…` : `Opening the ${name} app…`, `<div style="font-size:13px">${isHi ? 'खुलते ही यह app बंद हो जाएगा।' : 'This app closes as soon as it is open.'}</div>`, []);
    let r;
    try { r = await invoke('open_other_app', { note }); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (r && r.ok) {
      // Saved or given up on purpose: no copy of this work to offer later
      try { await root.WL.Projects.keep(null); } catch (_) { /* a copy too many does no harm */ }
      invoke('force_close_app').catch(() => window.close());
      return;
    }
    leaving = false;
    root.WL.UI.closeModal();
    const why = r && r.missing ? (isHi ? 'उसकी file इस app के folder में नहीं है। WaterLite दोबारा install करें।' : 'Its file is not in the folder of this app. Install WaterLite again.') : String((r && r.error) || '');
    root.WL.UI.toast(isHi ? `⚠ ${name} app नहीं खुल सका, यह app खुला रखा है। ${why}` : `⚠ The ${name} app could not be opened; this one stays open. ${why}`, 10000);
  }

  /** What the other app left for this one; read once. On the desktop a promise. */
  function takeHandover() {
    const mine = (text) => { try { const note = JSON.parse(text); return note && note.to === root.WL.State.APP ? note : null; } catch (_) { return null; } };
    const invoke = root.WL.UI.getTauriInvoke();
    if (invoke) return invoke('take_handover').then(mine, () => null);
    try {
      const text = sessionStorage.getItem(HANDOVER_KEY);
      sessionStorage.removeItem(HANDOVER_KEY);
      return mine(text);
    } catch (_) { return null; }
  }

  const isOtherKind = (kind) => Boolean(kind) && kind !== root.WL.State.APP;
  const LARGE_NET_THRESHOLD = 1000;
  const NON_HYDRAULIC_REASONS = new Set(['add_spot', 'edit_spot', 'draw', 'draw_overlay', 'move', 'shift']);

  let computeWorker = null;
  let workerUnavailable = false;
  let workerMsgId = 0;
  let solveSeq = 0;
  const workerPending = new Map();

  function getComputeWorker() {
    if (workerUnavailable || typeof Worker === 'undefined') return null;
    if (computeWorker) return computeWorker;
    try {
      const w = new Worker(`src/${document.body.dataset.app}/workers/compute.worker.js`);
      w.onmessage = (ev) => {
        const msg = ev.data || {};
        const entry = workerPending.get(msg.id);
        if (!entry) return;
        workerPending.delete(msg.id);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(msg.error || 'Worker solve failed'));
      };
      w.onerror = () => {
        workerUnavailable = true;
        computeWorker = null;
        workerPending.forEach((entry) => entry.reject(new Error('WORKER_UNAVAILABLE')));
        workerPending.clear();
      };
      computeWorker = w;
      return w;
    } catch (_) {
      workerUnavailable = true;
      return null;
    }
  }

  function askWorker(w, action, payload) {
    return new Promise((resolve, reject) => {
      const id = ++workerMsgId;
      workerPending.set(id, { resolve, reject });
      try { w.postMessage({ id, action, payload }); } catch (err) { workerPending.delete(id); reject(err); }
    });
  }

  // What is under way in the worker is given up; the next question starts a new one
  function stopWorker() {
    if (computeWorker) computeWorker.terminate();
    computeWorker = null;
    const waiting = Array.from(workerPending.values());
    workerPending.clear();
    waiting.forEach((entry) => entry.reject(new Error('CANCELLED')));
  }

  const ENGINES = {
    design_water: (net, args) => root.WL.WaterDesign.runWaterDesign(net, ...args),
    simulate_water: (net, args) => root.WL.WaterSim.runSimulation(net, ...args),
    zone_water: (net, args) => root.WL.WaterZoning.runWaterZoning(net, ...args)
  };

  /**
   * Run a design or a simulation for the network on the screen. A large one is worked on by the worker, with a cancel button,
   * so that the window stays alive; the changes a design made are then written into the network here.
   */
  async function runEngine(action, ...args) {
    const st = S(), net = st.network, w = net.nodes.length > LARGE_NET_THRESHOLD ? getComputeWorker() : null;
    if (!w) return ENGINES[action](net, args);
    root.WL.UI.offerBusyCancel(stopWorker);
    const before = root.WL.State.designStamp();
    const sent = { name: net.name, formula: net.formula, settings: net.settings, gridMeters: net.gridMeters, nodes: net.nodes, links: net.links, risingMains: net.risingMains, tubewells: net.tubewells, barriers: net.barriers, crossings: net.crossings, zonePolys: net.zonePolys };
    let back;
    try {
      back = await askWorker(w, action, { network: sent, args });
    } catch (err) {
      if (!err || err.message !== 'WORKER_UNAVAILABLE') throw err;
    }
    // The answer is for the network that was sent. After an undo or an edit in the meantime it would pass for the design of another one
    if (st.network !== net || root.WL.State.designStamp() !== before) throw new Error('NETWORK_CHANGED');
    if (!back) return ENGINES[action](net, args);
    if (back.network) {
      ['nodes', 'links'].forEach((kind) => {
        const here = new Map(net[kind].map((x) => [x.id, x]));
        net[kind] = back.network[kind].map((x) => {
          const old = here.get(x.id);
          if (!old) return x;
          Object.keys(old).forEach((k) => { if (!(k in x)) delete old[k]; });
          return Object.assign(old, x);
        });
      });
      net.settings = back.network.settings;
      if (back.network.risingMains) net.risingMains = back.network.risingMains; // a surge check may have changed their class
    }
    return back.value;
  }

  function buildWorkerNetworkPayload(net) {
    // Strip heavy rendering-only arrays (vertices/roads/wards/spots) for fast structured-clone transfer
    const nodes = (net.nodes || []).map((n) => ({
      id: n.id, label: n.label, type: n.type, x: n.x, y: n.y,
      elevation: n.elevation, head: n.head, demand: n.demand, il: n.il, depth: n.depth,
      initialLevel: n.initialLevel, minLevel: n.minLevel, maxLevel: n.maxLevel, diameter: n.diameter
    }));
    const links = (net.links || []).map((l) => ({
      id: l.id, label: l.label, type: l.type, from: l.from, to: l.to,
      length: l.length, diameter: l.diameter, roughness: l.roughness, roughnessDW: l.roughnessDW, checkValve: l.checkValve,
      pressureClass: l.pressureClass, innerDia: l.innerDia, innerDiaOf: l.innerDiaOf,
      manningN: l.manningN, material: l.material, status: l.status,
      designFlow: l.designFlow, designHead: l.designHead, shutoffHead: l.shutoffHead, efficiency: l.efficiency, vfd: l.vfd, vfdTarget: l.vfdTarget,
      valveType: l.valveType, setting: l.setting, slope: l.slope, dropM: l.dropM, minorLoss: l.minorLoss
    }));
    return { formula: net.formula, settings: root.WaterLiteSolver.withLimits(net.settings, S().waterCriteria), nodes, links };
  }

  function runSolverAsync(moduleName, net) {
    const action = 'solve_water';
    const w = getComputeWorker();
    if (w) {
      return askWorker(w, action, { network: buildWorkerNetworkPayload(net), opts: {} }).catch((err) => {
        if (err && err.message === 'WORKER_UNAVAILABLE') {
          return new Promise((res) => setTimeout(() => {
            res(root.WaterLiteSolver.solveNetwork(net));
          }, 16));
        }
        throw err;
      });
    }
    // Offline file:// fallback (yields a frame so UI paints before solving)
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve(root.WaterLiteSolver.solveNetwork(net));
      }, 16);
    });
  }

  // design: the whole answer of a design, whose results are those of the peak hour
  function applySolveResult(res, st, design) {
    st.results = res;
    const pill = document.getElementById('hudStatusPill');
    if (pill) {
      const isHi = st.lang === 'hi', word = root.WL.UI.solvedPill(st.network, res, Number(st.waterCriteria && st.waterCriteria.minPressureM) || 17, isHi);
      if (design && res && res.ok && !(res.valvesShort || []).length) { // a valve set too low is named; the pressure it leaves means nothing
        const least = Number.isFinite(res.summary.minPressure) ? `${res.summary.minPressure.toFixed(1)}m` : '—', peak = design.peakFactor;
        word.cls = design.allPass ? 'ok' : 'err';
        word.text = isHi ? `${design.allPass ? '' : 'डिज़ाइन फ़ेल • '}पीक (×${peak}) पर: न्यूनतम ${least}` : `${design.allPass ? '' : 'Design fails • '}At the peak (×${peak}): min ${least}`;
        if (design.allPass) word.title = '';
        const high = design.allPass && (design.checks || []).find((c) => c.key === 'maxP' && c.warn);
        if (high) {
          word.cls = 'warn'; word.text += isHi ? ` • ⚠ रात में ${high.val}` : ` • ⚠ ${high.val} at night`;
          word.title = isHi ? 'सबसे ज़्यादा दबाव सीमा से ऊपर है: चेतावनी, फ़ेल नहीं' : 'The highest pressure is above the limit: a warning, not a failure';
        }
      }
      pill.className = `badge ${word.cls}`;
      pill.textContent = word.text;
      pill.title = word.title;
    }
    renderCanvasAndDrawer();
  }

  function applyThemeAndMode() {
    const st = S();
    [document.documentElement, document.body].forEach((el) => el.setAttribute('data-theme', st.theme));
    document.body.classList.toggle('mode-simple', st.uiMode === 'simple');
    document.getElementById('modeSimpleBtn').classList.toggle('active', st.uiMode === 'simple');
    document.getElementById('modeAdvBtn').classList.toggle('active', st.uiMode !== 'simple');
    document.getElementById('modWaterBtn').classList.toggle('active', true);
    document.getElementById('modSewerBtn').classList.toggle('active', false);
    document.getElementById('btnThemeTop').textContent = st.theme === 'dark' ? '☀️' : '🌙';
    const spTh = document.getElementById('splashThemeBtn');
    if (spTh) spTh.textContent = st.theme === 'dark' ? '☀️ Light' : '🌙 Dark';
    applyI18n();
  }

  function applyI18n() {
    const lang = S().lang;
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = root.WL.I18n.t(el.getAttribute('data-i18n'), lang);
    });
    const hiBtn = document.getElementById('splashLangHi');
    const enBtn = document.getElementById('splashLangEn');
    const track = document.getElementById('splashLangTrack');
    if (hiBtn && enBtn) {
      hiBtn.classList.toggle('active', lang === 'hi');
      enBtn.classList.toggle('active', lang === 'en');
    }
    if (track) track.classList.toggle('lang-en', lang === 'en');
    updateHeader();
    renderStepTabs();
    if (root.WL.Canvas) {
      if (root.WL.Canvas.syncSearchLocale) root.WL.Canvas.syncSearchLocale();
      root.WL.Canvas.render();
    }
    if (root.WL.Drawer) root.WL.Drawer.render();
  }

  function updateHeader() {
    const st = S();
    const b = document.getElementById('wbProjectBadge');
    if (b) b.textContent = `${st.projectName} • Water Supply`;
  }

  function renderStepTabs() {
    const bar = document.getElementById('stepTabsBar');
    if (!bar) return;
    const st = S();
    const list = WATER_TABS;
    if (!list.some((x) => x.id === st.activeTab)) st.activeTab = 'project';
    const stale = root.WL.State.staleResults(); // { design, simulation }: a tick only for results of the network as it is
    bar.innerHTML = list.map((tb) => {
      const lbl = root.WL.I18n.t(tb.key, st.lang);
      const ok = st.stepDone[tb.id] && !stale[tb.id] ?' <span class="dot-ok">✓</span>' : '';
      return `<button class="step-tab${st.activeTab === tb.id ? ' active' : ''}" data-tab="${tb.id}">${lbl}${ok}</button>`;
    }).join('');
    bar.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      st.activeTab = btn.getAttribute('data-tab');
      renderStepTabs();
      renderActiveTab();
    }));
  }

  function renderActiveTab() {
    const host = document.getElementById('tabHost');
    if (!host) return;
    const t = S().activeTab;
    const T14 = root.WL.Tabs14, T58 = root.WL.Tabs58;
    if (t === 'project') T14.renderTabProject(host, ctxApi);
    else if (t === 'network') T14.renderTabNetwork(host, ctxApi);
    else if (t === 'population') T14.renderTabPopulation(host, ctxApi);
    else if (t === 'zoning') T14.renderTabZoning(host, ctxApi);
    else if (t === 'design') T58.renderTabDesign(host, ctxApi);
    else if (t === 'simulation') T58.renderTabSimulation(host, ctxApi);
    else if (t === 'tank') T58.renderTabTank(host, ctxApi);
    else if (t === 'outputs') T58.renderTabOutputs(host, ctxApi);
  }

  /** After a change of the network: the ticks and the tabs that show design or simulation figures must not go on as if they still held. */
  function refreshResultState() {
    if (!S().design && !(S().sim && S().sim.lastRun)) return;
    renderStepTabs();
    if (['design', 'simulation', 'outputs'].includes(S().activeTab)) renderActiveTab();
  }

  function setViewMode(mode) {
    S().viewMode = mode;
    if (mode !== 'zones') {
      S().hoveredZone = null;
      S().zoneMergeFrom = null;
      if (S().tool === 'mergeZone') S().tool = 'select';
      const tip = document.getElementById('zoneHoverTooltip');
      if (tip) tip.classList.add('hidden');
    }
    document.getElementById('viewLayoutBtn').classList.toggle('active', mode === 'layout');
    document.getElementById('viewZonesBtn').classList.toggle('active', mode === 'zones');
    document.getElementById('viewDesignBtn').classList.toggle('active', mode === 'design');
    root.WL.Canvas.render();
  }

  function quickSolve(opts) {
    const st = S();
    if (!st.network) return Promise.resolve(null);
    const pill = document.getElementById('hudStatusPill');
    const nodeCount = (st.network.nodes || []).length;
    const useAsync = nodeCount > LARGE_NET_THRESHOLD || Boolean(opts && opts.forceAsync);

    if (useAsync) {
      const mySeq = ++solveSeq;
      const targetNet = st.network;
      const targetMod = st.module;
      if (pill) {
        pill.className = 'badge info';
        pill.textContent = st.lang === 'hi' ? `सॉल्व हो रहा है (${nodeCount.toLocaleString()} N)…` : `Solving (${nodeCount.toLocaleString()} N)…`;
      }
      return runSolverAsync(targetMod, targetNet).then((res) => {
        if (mySeq !== solveSeq || S().network !== targetNet) return null;
        applySolveResult(res, S());
        return res;
      }).catch(() => {
        if (mySeq === solveSeq && pill) { pill.className = 'badge err'; pill.textContent = 'Error'; }
        return null;
      });
    }

    try {
      const res = root.WaterLiteSolver.solveNetwork(st.network);
      applySolveResult(res, st);
      return Promise.resolve(res);
    } catch (err) {
      if (pill) { pill.className = 'badge err'; pill.textContent = 'Error'; }
      renderCanvasAndDrawer();
      return Promise.resolve(null);
    }
  }

  function renderCanvasAndDrawer() {
    root.WL.Canvas.render();
    root.WL.Drawer.render();
  }

  function fullRefresh(shouldFit, opts) {
    root.WL.State.bumpNetworkVersion();
    if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
    applyThemeAndMode();
    const st = S();
    const nodeCount = (st.network && st.network.nodes && st.network.nodes.length) || 0;
    if (nodeCount > LARGE_NET_THRESHOLD) {
      // Paint large networks IMMEDIATELY before running background worker solve!
      renderActiveTab();
      if (shouldFit) root.WL.Canvas.fitView();
      else root.WL.Canvas.render();
      root.WL.Drawer.render();
      if (!(opts && opts.skipSolve)) quickSolve({ forceAsync: true });
      return;
    }
    if (!(opts && opts.skipSolve)) quickSolve();
    renderActiveTab();
    if (shouldFit) root.WL.Canvas.fitView();
  }

  function resetSelectionState() {
    root.WL.State.clearSelection();
  }

  function resetProjectAnalysisState(st) {
    solveSeq++; // Invalidate any in-flight async Web Worker solve from previous project!
    root.WL.State.resetAnalysisState();
    root.WL.State.clearProjectWork();
    st.population.lastForecast = null;
    st.population.loadStage = ''; // nothing has been given out to the new network yet
    st.population._lastAppliedKey = '';
    st.display.showContours = false;
    const chkCt = document.getElementById('chkContours');
    if (chkCt) chkCt.checked = false;
    const tip = document.getElementById('zoneHoverTooltip');
    if (tip) tip.classList.add('hidden');
  }

  /** What the check of the last file has found, in one window; `more`: notes of its reader. */
  function showImportNotes(more) {
    const st = S(), isHi = st.lang === 'hi', notes = (more || []).concat(st.importNotes || []);
    st.importNotes = [];
    if (notes.length) root.WL.UI.openModal(isHi ? `⚠️ फ़ाइल की ये बातें जाँच लें (${notes.length})` : `⚠️ Check these points of the file (${notes.length})`, root.WL.ImportCheck.listHtml(notes, isHi),
      [{ label: isHi ? 'बंद करें' : 'Close', cls: 'btn', onClick: root.WL.UI.closeModal }]);
  }

  /**
   * A network out of a file becomes the project. The limits of the project that was open do not go over to it; what was
   * entered before the first drawing was read does.
   */
  function takeNetwork(net, name) {
    const st = S(), hadNetwork = Boolean(st.network && (st.network.nodes || []).length);
    st.network = root.WL.State.checkedNetwork(net, { fresh: true });
    if (name) st.projectName = name;
    const sampleGone = root.WL.State.dropSamplePopulation();
    if (hadNetwork) root.WL.State.resetCriteria();
    resetProjectAnalysisState(st);
    st.stepDone.network = true;
    // The people of the last project stay (a corrected drawing is often read again), but not unsaid
    const kept = hadNetwork && !sampleGone && (st.population.wards.length || st.population.census.length || Number(st.population.directUltPop) > 0);
    const mine = st.network;
    if (kept) setTimeout(() => {
      if (S().network === mine) root.WL.UI.toast(st.lang === 'hi'
        ? '⚠ Tab ③ की आबादी अब भी पिछले प्रोजेक्ट की है। यह दूसरा शहर है तो उसे बदलें।'
        : '⚠ The population in Tab ③ is still that of the last project. Change it if this is another town.', 7000);
    }, 4000);
  }

  /** Save and tell the truth about it. Resolves with true only when the project really was stored. */
  async function saveProjectWithToast(name) {
    const isHi = S().lang === 'hi', esc = root.WL.Spatial.escHtml, P = root.WL.Projects;
    let res = await P.save(name);
    if (res.exists) {
      const go = await root.WL.UI.ask(isHi ? '⚠️ इस नाम का प्रोजेक्ट पहले से है' : '⚠️ A project of this name exists',
        isHi ? `<b>${esc(res.name)}</b> पहले से सेव है और अभी खुला हुआ प्रोजेक्ट वह नहीं है। उसकी जगह यह सेव करें?${P.isDesktop() ? ' पुराना "Backup" फ़ोल्डर में रहेगा।' : ''}`
          : `<b>${esc(res.name)}</b> is saved already and is not the project that is open. Save this one in its place?${P.isDesktop() ? ' The old one stays in the "Backup" folder.' : ''}`,
        [{ label: isHi ? 'रुकें, नाम बदलूँगा' : 'Cancel, I will change the name', value: false }, { label: isHi ? 'उसकी जगह सेव करें' : 'Replace it', cls: 'btn-danger', value: true }]);
      if (!go) return false;
      res = await P.save(name, true);
    }
    updateHeader();
    if (S().activeTab === 'project') renderActiveTab();
    if (!res.ok) {
      root.WL.UI.toast(isHi
        ? `⚠ सेव नहीं हुआ${P.isDesktop() ? ` (${res.error || ''})` : ' — ऐप का स्टोरेज भर गया है'}। Tab ① (प्रोजेक्ट) के "⬇ JSON" से पूरा प्रोजेक्ट फ़ाइल में रखें।`
        : `⚠ NOT saved${P.isDesktop() ? ` (${res.error || ''})` : ' — app storage is full'}. Use "⬇ JSON" in Tab ① (Project) to keep the whole project in a file.`, 9000);
      return false;
    }
    if (res.skippedZoning) {
      root.WL.UI.toast(isHi
        ? `"${res.name}" सेव हुआ, पर जगह कम होने से ज़ोनिंग सेव नहीं हुई — खोलने पर ज़ोनिंग दोबारा चलाएँ।`
        : `Saved "${res.name}", but zoning did not fit in storage — re-run zoning after opening.`, 7000);
      return true;
    }
    root.WL.UI.toast(isHi ? `प्रोजेक्ट "${res.name}" सेव हुआ` : `Saved "${res.name}"`);
    return true;
  }

  // Every minute a copy of unsaved work, so that a crash or a power cut costs a minute at most. The saved project is not touched.
  const AUTOSAVE_MS = 60000;
  let autosaveFailed = false;
  async function autosaveTick() {
    let ok = false;
    try { ok = await root.WL.Projects.autosave(); } catch (e) { console.error('Autosave', e); }
    if (!ok && !autosaveFailed) root.WL.UI.toast(S().lang === 'hi' ? '⚠ अपने-आप copy नहीं रखी जा रही। Ctrl+S से सेव करते रहें।' : '⚠ No automatic copy can be kept. Save with Ctrl+S from time to time.', 8000);
    autosaveFailed = !ok;
  }

  /** Run next() at once if nothing would be lost; otherwise ask first (Cancel / Save & continue / Discard). */
  function guardUnsaved(next) {
    if (!root.WL.State.hasUnsavedWork()) { next(); return; }
    const isHi = S().lang === 'hi';
    const esc = root.WL.Spatial.escHtml;
    root.WL.UI.openModal(
      isHi ? '⚠️ बिना सेव किया काम हट जाएगा' : '⚠️ Unsaved work will be lost',
      `<div style="font-size:13px;line-height:1.55">${isHi
        ? `प्रोजेक्ट <b>${esc(S().projectName || '')}</b> में ऐसे बदलाव हैं जो सेव नहीं हुए। आगे बढ़ने पर वे हट जाएँगे और Undo से वापस नहीं आएँगे।`
        : `Project <b>${esc(S().projectName || '')}</b> has unsaved changes. Continuing removes them, and Undo cannot bring them back.`}</div>`,
      [
        { label: isHi ? 'रुकें' : 'Cancel', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: isHi ? '💾 सेव करके आगे बढ़ें' : '💾 Save & Continue',
          cls: 'btn-primary',
          onClick: async () => { if (await saveProjectWithToast()) { root.WL.UI.closeModal(); next(); } }
        },
        { label: isHi ? 'बिना सेव आगे बढ़ें' : 'Discard & Continue', cls: 'btn-danger', onClick: () => { root.WL.UI.closeModal(); next(); } }
      ],
      { warnGlow: true }
    );
  }

  function loadSample(sampleKey, mod) {
    guardUnsaved(() => (isOtherKind(mod) ? goToApp(mod, { sample: sampleKey }) : loadSampleNow(sampleKey)));
  }

  function newEmptyProject() { guardUnsaved(newEmptyProjectNow); }

  function openSavedProject(name) {
    guardUnsaved(async () => {
      const got = await root.WL.Projects.read(name);
      if (!got.ok) { root.WL.UI.toast(S().lang === 'hi' ? `⚠ "${name}" नहीं खुला: ${got.error || 'फ़ाइल पढ़ी नहीं जा सकी'}` : `⚠ "${name}" did not open: ${got.error || 'the file cannot be read'}`, 8000); return; }
      if (isOtherKind(got.module)) { goToApp(got.module, { project: name }); return; }
      got.apply();
      solveSeq++;
      fullRefresh(true);
      renderStepTabs();
      root.WL.State.markWorkClean();
      root.WL.UI.toast(S().lang === 'hi' ? `"${name}" खुल गया` : `Opened "${name}"`);
      showImportNotes();
    });
  }

  function loadSampleNow(sampleKey) {
    const st = S();
    st.network = root.WL.State.ensureNetworkArrays(root.WL.Samples.getSample(sampleKey));
    st.projectName = st.network.name;
    root.WL.State.resetPopulation('sample');
    root.WL.State.resetCriteria();
    resetProjectAnalysisState(st);
    updateHeader();
    renderStepTabs();
    fullRefresh(true);
    root.WL.State.markWorkClean();
    root.WL.UI.toast(st.lang === 'hi' ? `नमूना खुला: ${st.network.name}` : `Loaded sample: ${st.network.name}`);
  }

  function openJson(net, name) {
    if (root.WL.State.openProjectFile(net, name)) solveSeq++; // a solve of the last project may still be under way
    else takeNetwork(net, name);
    updateHeader();
    renderStepTabs();
    fullRefresh(true);
    root.WL.State.markWorkClean();
    root.WL.UI.toast(`Opened JSON: ${S().projectName}`);
    showImportNotes();
  }

  function newEmptyProjectNow() {
    const st = S();
    st.network = root.WL.State.ensureNetworkArrays({ name: 'new_project', formula: 'HW', gridMeters: 50, nodes: [], links: [] });
    st.projectName = 'new_project';
    root.WL.State.resetPopulation('blank');
    root.WL.State.resetCriteria();
    resetProjectAnalysisState(st);
    setViewMode('layout');
    updateHeader();
    renderStepTabs();
    fullRefresh(true, { skipSolve: true });
    root.WL.State.markWorkClean();
    const pill = document.getElementById('hudStatusPill');
    if (pill) { pill.className = 'badge info'; pill.textContent = st.lang === 'hi' ? 'नया प्रोजेक्ट' : 'New Project'; }
    root.WL.UI.toast(st.lang === 'hi' ? '📄 नया खाली प्रोजेक्ट बना' : 'Created new empty project');
  }

  /** The department's DPR: every sheet, written by the desktop app. The names typed into the last one are kept. */
  async function downloadFullDpr() {
    const st = S(), isHi = st.lang === 'hi', Full = root.WL.DprFull, UI = root.WL.UI;
    const pf = root.WL.Population.forecastForState(st);
    const stop = pf.noPopulationData ? { hi: 'पहले आबादी भरें: वार्ड, जनगणना या सीधी अंतिम आबादी।', en: 'Enter the population first: wards, census or the design population.' } : Full.missing(st);
    if (stop) { UI.toast(`⚠ ${isHi ? stop.hi : stop.en}`, 7000); return; }
    const KEY = 'wl3_last_dpr', kept = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) { return {}; } })();
    const name = st.projectName, job = Full.build(st, root.WL.State.waterDesignState());
    const r = await UI.withBusy(isHi ? 'DPR बन रही है…' : 'Writing the DPR…',
      () => root.WL.Universal.writeWorkbook(job, `${UI.safeSlug(name)}-DPR${Full.isDraft(job) ? '-DRAFT' : ''}.xlsx`, { previous: kept[name] }));
    if (!r.ok) { UI.toast(`⚠ ${isHi ? 'DPR नहीं बनी' : 'The DPR was not written'}: ${r.error}`, 9000); return; }
    try { localStorage.setItem(KEY, JSON.stringify(Object.assign(kept, { [name]: r.path }))); } catch (_) { /* only the typed names of the next DPR depend on it */ }
    root.WL.State.registerOutput({ id: 'full_dpr', kind: 'XLSX', title: isHi ? 'पूरी DPR' : 'Full DPR', detail: r.path, path: r.path, notes: r.notes });
    st.stepDone.outputs = true;
    renderStepTabs();
    renderActiveTab();
    UI.toast(r.notes.length ? `✔ ${isHi ? 'DPR बनी। ध्यान दें:' : 'DPR written. Note:'} ${isHi ? r.notes[0].hi : r.notes[0].en}` : `✔ ${isHi ? 'DPR बनी' : 'DPR written'}: ${r.path}`, 9000);
  }

  /** The network as a WaterGEMS model, made and computed by the WaterGEMS of this PC; says how far the two solutions agree. */
  async function downloadWtg() {
    const st = S(), isHi = st.lang === 'hi', UI = root.WL.UI, W = root.WL.WaterGems, tell = (m, ms = 12000) => UI.toast(isHi ? m.hi : m.en, ms);
    const stop = W.stopOf(st.network);
    if (stop) { tell({ hi: `⚠ ${stop.hi}`, en: `⚠ ${stop.en}` }); return; }
    const network = JSON.parse(JSON.stringify(st.network)), peak = root.WL.State.waterDesignState() === 'current' ? st.design.peakFactor : null, sim = st.sim || {};
    // The 24 hours as the EPANET file has them: pattern, filling hours, extra demand and fire water of the simulation, the demand of the junctions
    const at = new Set(network.nodes.filter((n) => n.type === 'junction').map((n) => n.id)), all = (sim.extraLoads || []).concat(sim.fireNodes || []), there = (list) => (list || []).filter((x) => at.has(x.nodeId));
    const day = { pattern: sim.pattern, fillHours: st.waterCriteria.ohtFillHours, extraLoads: there(sim.extraLoads), fireNodes: there(sim.fireNodes), fireStartHour: sim.fireHour }, { job, results } = W.jobOf(Object.assign(network, { name: st.projectName }), peak, day);
    const r = await UI.withBusy(isHi ? 'WaterGEMS मॉडल बना रहा है…' : 'WaterGEMS is making the model…', () => root.WL.Universal.writeWaterGems(job, `${UI.safeSlug(st.projectName)}.wtg`));
    if (!r) return; // withBusy has told what went wrong
    if (!r.ok) { const f = W.failureOf(r); tell({ hi: `⚠ ${f.hi}`, en: `⚠ ${f.en}` }); return; }
    const same = W.compare(network, results, r.said), said = W.reportOf(same, r.said, peak);
    let run = null;
    try { run = await runEngine('simulate_water', Object.assign({ mode: 'eps', epsHours: 24, stageScale: 1, criteria: st.waterCriteria }, day)); } catch (err) { /* the report says that the day was not compared */ }
    const sameDay = W.compareDay(network, run, r.said, day), saidDay = W.reportDay(sameDay, r.said), lost = all.length - there(all).length;
    const scale = root.WL.Population.stageRatios(st.population.lastForecast, root.WL.Population.loadedStage(st.population), { base: 0.65, inter: 0.82 })[sim.stage] || 1, notes = [];
    if (all.length > lost) notes.push({ hi: 'अतिरिक्त मांग और आग का पानी केवल 24 घंटे वाले scenario में है।', en: 'The extra demand and fire water are in the 24-hour scenario only.' });
    if (lost) notes.push({ hi: `⚠ ${lost} अतिरिक्त मांग/आग के बिंदु इसमें नहीं हैं: वहाँ कोई जंक्शन नहीं है।`, en: `⚠ ${lost} point(s) of extra demand or fire water are not in it: there is no junction there.` });
    if (Math.abs(scale - 1) > 1e-3) notes.push({ hi: '⚠ इसमें जंक्शनों पर लिखी मांग है; सिमुलेशन दूसरे वर्ष पर चुना है।', en: '⚠ It has the demand written on the junctions; the simulation is set to another year.' });
    const left = { hi: notes.map((n) => ` ${n.hi}`).join(''), en: notes.map((n) => ` ${n.en}`).join('') };
    root.WL.State.registerOutput({ id: 'watergems', kind: 'WTG', title: 'WaterGEMS model (.wtg)', detail: r.path, path: r.path, notes: (same && same.ok && !same.cut.nodes ? [] : [said]).concat(sameDay && sameDay.ok && sameDay.empty === null && !sameDay.cut.nodes ? [] : [saidDay], notes.filter((n) => n.en.startsWith('⚠'))) }); // the list marks every note as a warning
    if (st.activeTab === 'outputs') renderActiveTab();
    tell({ hi: `✔ ${r.path} बनी (साथ की .sqlite फ़ाइल उसी फ़ोल्डर में रखें)। ${said.hi} ${saidDay.hi}${left.hi}`, en: `✔ Written: ${r.path} (keep the .sqlite file beside it). ${said.en} ${saidDay.en}${left.en}` }, 20000);
  }

  function downloadDpr() {
    const st = S();
    const slug = root.WL.UI.safeSlug(st.projectName);
    {
      const pf = root.WL.Population.forecastForState(st);
      if (pf.noPopulationData) {
        const isHi = st.lang === 'hi';
        root.WL.UI.toast(isHi ? '⚠ आबादी दर्ज नहीं है — पहले Tab ③ (आबादी) में वार्ड, जनगणना या सीधी अंतिम आबादी डालें।' : '⚠ No population entered — add wards, census or a Direct Ultimate Pop in Tab ③ first.', 5000);
        return;
      }
      const dpr = root.WL.WaterDpr.computeWaterDpr(st.network, st.population.lastForecast, st.zoning, st.sor, st.projectName, root.WL.State.waterDesignState());
      root.WL.UI.downloadBytes(root.WL.WaterDpr.buildWaterDprXlsx(dpr), `${slug}-water-dpr.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dpr.notFinal ? (st.lang === 'hi' ? dpr.notes[0].hi : dpr.notes[0].en) : '');
      root.WL.State.registerOutput({ id: 'water_dpr', kind: 'XLSX', title: 'Water DPR (.xlsx)', detail: `₹${dpr.costs.grandTotalCrores} Cr` });
      if (!dpr.notFinal) root.WL.UI.toast(`Water DPR Excel downloaded (₹${dpr.costs.grandTotalCrores} Cr)`);
    }
    st.stepDone.outputs = true;
    renderStepTabs();
  }

  function rerunDesignFromEdits() {
    return root.WL.UI.withBusy(S().lang === 'hi' ? 'आपके बदलावों के साथ डिज़ाइन चल रहा है…' : 'Running the design with your edits…', rerunDesign);
  }

  async function rerunDesign() {
    const st = S(), loadStage = root.WL.Population.loadedStage(st.population);
    const res = await runEngine('design_water', st.waterCriteria, st.population.lastForecast, { loadStage });
    if (!res.ok) { root.WL.UI.toast((st.lang === 'hi' && res.errorHi) || res.error || 'Design failed', 8000); return; }
    root.WL.State.setDesign(res);
    applySolveResult(res.results, st, res);
    renderStepTabs();
    renderActiveTab();
    root.WL.UI.toast(st.lang === 'hi' ? '✔ तालिका के बदलावों के साथ डिज़ाइन दोबारा चला' : 'Re-ran design with your FlexTable edits!');
  }

  function performUndo(opts) {
    const st = S();
    const isHi = st.lang !== 'en';
    const wlMod = typeof document !== 'undefined' && document.getElementById('wlModal');
    if (wlMod && !wlMod.classList.contains('hidden')) return false;
    if (st.georefAlign && st.georefAlign.active && root.WL.Canvas && root.WL.Canvas.undoGeorefPin) {
      return root.WL.Canvas.undoGeorefPin();
    }
    // 1. In-progress multi-click operation -> remove ONLY the previous clicked point/segment!
    if (root.WL.Canvas && root.WL.Canvas.undoPendingStep && root.WL.Canvas.undoPendingStep()) {
      return true;
    }
    // 2. Completed multi-click operation -> show warning confirmation BEFORE undoing the entire action!
    const meta = root.WL.State.peekUndoMeta ? root.WL.State.peekUndoMeta() : null;
    const execUndo = () => {
      if (root.WL.State.undo()) {
        st._lastRepairUndoNote = '';
        const skipSolve = (opts && opts.skipSolve !== undefined)
          ? opts.skipSolve
          : (st.viewMode === 'layout' || !st.results);
        fullRefresh(false, { skipSolve });
        const lbl = meta ? (isHi ? (meta.labelHi || meta.labelEn) : (meta.labelEn || meta.labelHi)) : '';
        root.WL.UI.toast(lbl
          ? (isHi ? `↩ पूरा कार्य हटाया गया: ${lbl}` : `↩ Undid entire action: ${lbl}`)
          : (isHi ? '↩ पिछला बदलाव वापस लिया गया (Undone)' : '↩ Last change undone'));
        return true;
      }
      return false;
    };
    if (meta && meta.isMultiClick && !(opts && opts.skipConfirm) && root.WL.UI && root.WL.UI.openModal) {
      const esc = root.WL.Spatial.escHtml;
      const lbl = isHi
        ? (meta.labelHi || meta.labelEn || 'मल्टी-क्लिक कार्य')
        : (meta.labelEn || meta.labelHi || 'Multi-Click Action');
      root.WL.UI.openModal(
        isHi ? '⚠️ पूरा मल्टी-क्लिक कार्य हटाएँ?' : '⚠️ Undo Entire Multi-Click Action?',
        `<div style="font-size:13px;line-height:1.55">
          <p style="margin:0 0 8px">${isHi
            ? `आपने <b>${esc(lbl)}</b> पूरा कर लिया है।`
            : `You have completed <b>${esc(lbl)}</b>.`}</p>
          <p style="margin:0;color:var(--warn-txt,#d97706);font-weight:600">${isHi
            ? 'Ctrl+Z जारी रखने पर यह पूरा कार्य एक साथ हट जाएगा। क्या आप वाकई पूरा कार्य हटाना चाहते हैं?'
            : 'Continuing Ctrl+Z will remove this entire completed action at once. Do you want to undo it?'}</p>
        </div>`,
        [
          { label: isHi ? 'रुकें (रद्द करें)' : 'Cancel (Keep)', cls: 'btn', onClick: root.WL.UI.closeModal },
          {
            label: isHi ? '↩ हाँ, पूरा कार्य हटाएँ' : '↩ Yes, Undo Entire Action',
            cls: 'btn-danger',
            onClick: () => {
              root.WL.UI.closeModal();
              execUndo();
            }
          }
        ],
        { warnGlow: true }
      );
      return true;
    }
    return execUndo();
  }

  function performRedo(opts) {
    const st = S();
    const isHi = st.lang !== 'en';
    const wlMod = typeof document !== 'undefined' && document.getElementById('wlModal');
    if (wlMod && !wlMod.classList.contains('hidden')) return false;
    if (st.georefAlign && st.georefAlign.active && root.WL.Canvas && root.WL.Canvas.redoGeorefPin) {
      return root.WL.Canvas.redoGeorefPin();
    }
    if (root.WL.Canvas && root.WL.Canvas.redoPendingStep && root.WL.Canvas.redoPendingStep()) {
      return true;
    }
    if (root.WL.State.redo()) {
      const skipSolve = (opts && opts.skipSolve !== undefined)
        ? opts.skipSolve
        : (st.viewMode === 'layout' || !st.results);
      fullRefresh(false, { skipSolve });
      root.WL.UI.toast(isHi ? '↪ बदलाव पुनः लागू किया गया (Redone)' : '↪ Change redone');
      return true;
    }
    return false;
  }

  /** Capacities of the user's new tanks after a change of the demand, the zones or the map; the number of such tanks. */
  function sizeNewTanks() {
    const st = S();
    if (!((st.network && st.network.nodes) || []).some((n) => n.capAuto)) return 0;
    const P = root.WL.Population, pf = P.forecastForState(st), cr = st.waterCriteria;
    const scale = pf.noPopulationData ? 1 : P.stageRatios(pf, P.loadedStage(st.population), { base: 1, inter: 1 }).ult;
    return root.WL.WaterZoning.sizeAutoTanks(st.network, st.zoning, {
      totalPop: pf.noPopulationData ? 0 : pf.designPopUlt, cityPop: pf.cityPop.ult, fillHours: cr.ohtFillHours, pattern24: st.sim.pattern, roundKl: cr.ohtCapacityRoundKl, scale
    });
  }

  const ctxApi = {
    sizeNewTanks,
    updateHeader, renderStepTabs, renderActiveTab, setViewMode,
    quickSolve, applySolveResult, renderCanvasAndDrawer, fullRefresh, loadSample,
    newEmptyProject, openSavedProject, saveProjectWithToast, guardUnsaved, downloadDpr, downloadFullDpr, runEngine, rerunDesignFromEdits, refreshResultState,
    performUndo, performRedo,
    openDrawer: (t) => root.WL.Drawer.open(t)
  };

  function wireMenus() {
    const bar = document.getElementById('winMenuBar');
    if (!bar) return;
    const closeAll = () => bar.querySelectorAll('.win-menu-item.open').forEach((i) => i.classList.remove('open'));
    bar.querySelectorAll('.win-menu-btn').forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = btn.closest('.win-menu-item');
      const wasOpen = item.classList.contains('open');
      closeAll();
      if (!wasOpen) item.classList.add('open');
    }));
    document.addEventListener('click', closeAll);

    const actions = {
      solveNow: () => { root.WL.UI.withBusy(S().lang === 'hi' ? 'हाइड्रॉलिक सॉल्वर चल रहा है…' : 'Running Hydraulic Solver…', quickSolve); },
      home: () => { const hs = document.getElementById('homeSplash'); if (hs) hs.classList.remove('hidden'); },
      newProj: newEmptyProject,
      saveProj: () => { saveProjectWithToast(); },
      importDxf: () => root.WL.Modals.openDxfStudio(ctxApi),
      importInp: () => document.getElementById('fileInpOpen').click(),
      importKml: () => document.getElementById('fileKmlOpen').click(),
      oldNetwork: () => root.WL.OldNetworkUI.open(),
      openPattern: () => root.WL.PatternUI.open(),
      compareTable: () => document.getElementById('fileTableOpen').click(),
      openMatLib: () => root.WL.Modals.openMaterialLibraryModal(ctxApi),
      exportDxf: () => root.WL.UI.downloadText(root.WL.DxfWriter.exportPlanDXF(S().network, S().results, { zoning: S().zoning }), `${root.WL.UI.safeSlug(S().projectName)}.dxf`, 'application/dxf'),
      exportKml: () => root.WL.Modals.openKmlExportModal(),
      exportInp: () => root.WL.Modals.downloadInp(),
      exportWtg: () => downloadWtg(),
      exportDpr: downloadDpr,
      undo: () => performUndo(),
      redo: () => performRedo(),
      autoJoin: () => { root.WL.State.snapshotNetwork(); const r = root.WL.Layout.autoJoinPipes(S().network, { maxDistM: 50 }); root.WL.UI.toast(`Auto-Join (50m): +${r.joins.length} pipes`); fullRefresh(false); },
      autoRepair: () => { root.WL.State.snapshotNetwork(); const r = root.WL.Layout.autoRepair(S().network, 5); root.WL.UI.toast(`Auto-Repair fixed ${r.fixed} issues`); fullRefresh(false); },
      renumber: () => { root.WL.State.snapshotNetwork(); root.WL.Layout.autoRenumberFromSources(S().network); fullRefresh(false); },
      viewLayout: () => setViewMode('layout'),
      viewZones: () => setViewMode('zones'),
      viewDesign: () => setViewMode('design'),
      fitView: () => root.WL.Canvas.fitView(),
      toggleDrawer: () => root.WL.Drawer.toggle(),
      openGeoref: () => root.WL.Modals.openGeorefModal(),
      openOffline: () => root.WL.Modals.openOfflineMapModal(),
      openLsec: () => root.WL.Modals.openLSectionModal(),
      openHelp: () => root.WL.Modals.openHelpModal(),
      openCpheeo: () => root.WL.Modals.openCpheeoModal(),
      openTour: () => root.WL.Modals.openTourModal(),
      openVisionPack: () => root.WL.Modals.openVisionPackModal(),
      openUpdate: () => root.WL.Modals.openUpdateModal(),
      toggleLang: () => { S().lang = S().lang === 'hi' ? 'en' : 'hi'; root.WL.State.savePrefs(); applyI18n(); renderActiveTab(); },
      toolRoad: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'road'; renderStepTabs(); renderActiveTab(); },
      toolSpot: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'spot'; renderStepTabs(); renderActiveTab(); },
      toolWard: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'ward'; renderStepTabs(); renderActiveTab(); },
      toolSource: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'source'; renderStepTabs(); renderActiveTab(); },
      toolBarrier: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'barrier'; renderStepTabs(); renderActiveTab(); },
      toolCrossing: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'crossing'; renderStepTabs(); renderActiveTab(); },
      toolZonePoly: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'zonePoly'; renderStepTabs(); renderActiveTab(); },
      toolLasso: () => { if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true); S().activeTab = 'network'; S().tool = 'lasso'; renderStepTabs(); renderActiveTab(); }
    };

    bar.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      const act = b.getAttribute('data-act');
      closeAll();
      if (act.startsWith('goTab_')) { S().activeTab = act.slice(6); renderStepTabs(); renderActiveTab(); return; }
      if (actions[act]) actions[act]();
    }));
  }

  function wireSplitter() {
    const sp = document.getElementById('wbSplitter');
    const sb = document.getElementById('wbSidebar');
    if (!sp || !sb) return;
    let dragging = false;
    sp.addEventListener('mousedown', () => { dragging = true; });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const w = Math.max(320, Math.min(680, e.clientX));
      sb.style.width = w + 'px';
      root.WL.Canvas.resize();
    });
    window.addEventListener('mouseup', () => { dragging = false; });
  }

  function wireFileInputs() {
    document.getElementById('fileInpOpen').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const res = root.WaterLiteEpanet.parseEPANET(String(r.result || ''), f.name);
        if (!res.ok) { root.WL.UI.toast(res.error); return; }
        guardUnsaved(() => {
          takeNetwork(res.network, f.name.replace(/\.inp$/i, ''));
          if (res.pattern) S().sim.pattern = res.pattern.slice();
          root.WL.State.takeLoads(res.loads); // extra demand and fire water of a file of this app
          updateHeader();
          renderStepTabs();
          fullRefresh(true);
          root.WL.State.markWorkClean();
          root.WL.UI.toast(`Imported EPANET .INP (${S().network.nodes.length} nodes)`);
          showImportNotes(res.warnings);
        });
      };
      r.readAsText(f);
      ev.target.value = '';
    });

    document.getElementById('fileOldOpen').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (f) root.WL.OldNetworkUI.openFile(f);
    });

    document.getElementById('fileTableOpen').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (f) root.WL.CompareUI.openTable(f);
    });

    document.getElementById('fileKmlOpen').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const r = new FileReader();
      const isKmz = /\.kmz$/i.test(f.name);
      r.onerror = () => {
        root.WL.UI.toast(S().lang === 'hi' ? 'KML/KMZ फ़ाइल पढ़ने में त्रुटि हुई।' : 'Failed to read KML/KMZ file.');
      };
      r.onload = async () => {
        try {
          const net = S().network;
          const hasExistingContent = Boolean(net && ((net.nodes && net.nodes.length) || (net.links && net.links.length) || (net.roads && net.roads.length)));
          const existingGeo = (hasExistingContent && net.georef && net.georef.enabled && net.georef.locked) ? net.georef : null;
          const parseFn = root.WL.Kml.parseKMLAsync || root.WL.Kml.parseKML;
          const parsed = await parseFn(isKmz ? new Uint8Array(r.result) : String(r.result || ''), existingGeo, { fileName: f.name });
          if (!parsed || !parsed.ok) {
            root.WL.UI.toast((parsed && parsed.error) || (S().lang === 'hi' ? 'KML/KMZ में कोई वैध डेटा नहीं मिला।' : 'No valid KML/KMZ placemarks found.'));
            return;
          }
          root.WL.State.snapshotNetwork();
          net.roads = Array.isArray(net.roads) ? net.roads : [];
          net.boundaries = Array.isArray(net.boundaries) ? net.boundaries : [];
          net.wardsPoly = Array.isArray(net.wardsPoly) ? net.wardsPoly : [];
          net.zonePolys = Array.isArray(net.zonePolys) ? net.zonePolys : [];
          net.spots = Array.isArray(net.spots) ? net.spots : [];
          net.barriers = Array.isArray(net.barriers) ? net.barriers : [];
          net.nodes = Array.isArray(net.nodes) ? net.nodes : [];
          net.kmlLayers = Array.isArray(net.kmlLayers) ? net.kmlLayers : [];
          net.georef = parsed.geo;
          net.geo = parsed.geo;
          net.roads.push(...parsed.roads);
          net.boundaries.push(...parsed.boundaries);
          net.wardsPoly.push(...parsed.wardsPoly);
          if (Array.isArray(parsed.zonePolys)) net.zonePolys.push(...parsed.zonePolys);
          net.spots.push(...parsed.spots);
          net.barriers.push(...parsed.barriers);
          parsed.sources.forEach((s) => net.nodes.push(s));
          if (Array.isArray(parsed.kmlLayers) && parsed.kmlLayers.length) net.kmlLayers.push(...parsed.kmlLayers);
          const newWards = parsed.wardsPoly.map((wp, i) => ({ poly: wp.id, no: S().population.wards.length + i + 1, name: wp.name, character: 'medium', pop: wp.pop, pctCovered: 100, households: Math.round(wp.pop / 5), areaHa: Math.max(0.1, Number((root.WL.Spatial.polygonArea(wp.points) / 10000).toFixed(1))) }));
          if (S().population.town) root.WL.TownWards.fillAll(S().population.town, newWards, S().population.dens);
          S().population.wards.push(...newWards);
          if (newWards.length) S().population.lastForecast = null;
          if (!S().zoning) S().viewMode = 'layout';
          fullRefresh(true);
          if (root.WL.Canvas && root.WL.Canvas.renderKmlLayersPanel) root.WL.Canvas.renderKmlLayersPanel(true);
          const parts = [];
          if (parsed.roads.length) parts.push(`${parsed.roads.length.toLocaleString()} लाइनें`);
          if (parsed.zonePolys && parsed.zonePolys.length) parts.push(`${parsed.zonePolys.length} ज़ोन`);
          if (parsed.wardsPoly.length) parts.push(`${parsed.wardsPoly.length} वार्ड`);
          if (parsed.boundaries.length) parts.push(`${parsed.boundaries.length} सीमा`);
          if (parsed.barriers.length) parts.push(`${parsed.barriers.length} बैरियर`);
          if (parsed.sources.length) parts.push(`${parsed.sources.length} स्रोत/OHT`);
          if (parsed.spots.length) parts.push(`${parsed.spots.length} स्पॉट`);
          const ps = parsed.stats || {};
          const cleanedNoteHi = ps.droppedTotal ? ` • 🧹 ${ps.droppedTotal.toLocaleString()} फालतू/समुद्री पॉइंट्स, टेक्स्ट व सिंबल हटाए गए` : '';
          const cleanedNoteEn = ps.droppedTotal ? ` • 🧹 Cleaned ${ps.droppedTotal.toLocaleString()} outliers/clutter/symbols` : '';
          root.WL.UI.toast(S().lang === 'hi'
            ? `🌍 KML/KMZ साफ़ इम्पोर्ट (${parsed.count.toLocaleString()}): ${parts.join(', ')}${cleanedNoteHi}`
            : `🌍 Clean KML/KMZ (${parsed.count.toLocaleString()}): ${parsed.roads.length} lines, ${(parsed.zonePolys || []).length} zones, ${parsed.wardsPoly.length} wards, ${parsed.boundaries.length} bounds, ${parsed.barriers.length} barriers, ${parsed.sources.length} sources${cleanedNoteEn}`);
          showImportNotes(parsed.notes);
        } catch (err) {
          root.WL.UI.toast(`KML/KMZ Error: ${err && err.message ? err.message : err}`);
        }
      };
      if (isKmz) r.readAsArrayBuffer(f); else r.readAsText(f);
      ev.target.value = '';
    });

    document.getElementById('fileJsonOpen').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        let net = null;
        try { net = JSON.parse(String(r.result || '')); } catch (_) { net = null; }
        if (!root.WL.Projects.isNetwork(net)) {
          root.WL.UI.toast(S().lang === 'hi' ? '⚠ यह WaterLite नेटवर्क की JSON फ़ाइल नहीं है' : '⚠ Not a WaterLite network JSON file');
          return;
        }
        const name = String(net.name || f.name.replace(/\.json$/i, '')), kind = root.WL.State.kindOf(net);
        guardUnsaved(() => (isOtherKind(kind) ? goToApp(kind, { json: net, name }) : openJson(net, name)));
      };
      r.readAsText(f);
      ev.target.value = '';
    });

    const spotCsvInp = document.getElementById('fileSpotCsvOpen');
    if (spotCsvInp) {
      spotCsvInp.addEventListener('change', (ev) => {
        const f = ev.target.files && ev.target.files[0]; if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          const st = S();
          const isHi = st.lang === 'hi';
          root.WL.UI.withBusy(isHi ? 'स्पॉट-लेवल CSV से GL अपडेट हो रहा है…' : 'Updating node GLs from Spot-Level CSV…', () => {
            root.WL.State.snapshotNetwork();
            const res = root.WL.Layout.importSpotLevelsCSV(st.network, String(r.result || ''), { applyToNodes: true });
            if (!res.ok) { if (res.notes && res.notes.length) showImportNotes(res.notes); else root.WL.UI.toast(res.error || 'CSV import failed'); return; }
            root.WL.UI.toast(isHi
              ? `GL CSV लागू: ${res.importedSpots.toLocaleString()} स्पॉट्स → ${res.updatedNodes.toLocaleString()} नोड्स अपडेट (${res.minGl}–${res.maxGl} m)`
              : `GL CSV applied: ${res.importedSpots.toLocaleString()} spots → ${res.updatedNodes.toLocaleString()} nodes updated (${res.minGl}–${res.maxGl} m)`);
            showImportNotes(res.notes);
            fullRefresh(false, { skipSolve: st.viewMode === 'layout' || !st.results });
          });
        };
        r.readAsText(f);
        ev.target.value = '';
      });
    }
  }

  /** The desktop window stays hidden until this page is ready, or it would flash. Frames may not run while it is hidden. */
  function showDesktopWindow() {
    const invoke = root.WL.UI && root.WL.UI.getTauriInvoke ? root.WL.UI.getTauriInvoke() : null;
    if (!invoke) return;
    let asked = false;
    const show = () => { if (!asked) { asked = true; Promise.resolve(invoke('show_main_window', { dark: S().theme === 'dark' })).catch(() => {}); } };
    requestAnimationFrame(() => requestAnimationFrame(show));
    setTimeout(show, 150);
  }

  function showKept(copy) {
    root.WL.State.openKept(copy);
    solveSeq++;
    S().activeTab = copy.tab || S().activeTab;
    applyThemeAndMode();
    setViewMode(copy.viewMode || S().viewMode);
    updateHeader();
    fullRefresh(true, { skipSolve: copy.viewMode === 'layout' });
    renderStepTabs();
    root.WL.State.markWorkClean(copy.unsaved ? 'unsaved' : undefined);
    document.getElementById('homeSplash').classList.add('hidden');
    showImportNotes();
  }

  /** Work left by an update is opened again by itself; that of a window that ended unexpectedly is offered. */
  async function resumeKeptWork(handedOver) {
    const isHi = S().lang === 'hi', esc = root.WL.Spatial.escHtml;
    try {
      const kept = await root.WL.Projects.findKept();
      if (!kept) return;
      const { copy } = kept, name = String(copy.name || ''), kind = root.WL.State.kindOf(copy.record || root.WL.State.listSavedProjects()[name] || {});
      if (!copy.from && !handedOver) {
        const at = Date.parse(copy.at), when = at ? new Date(at).toLocaleString(isHi ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
        const what = await root.WL.UI.ask(isHi ? '🛟 बिना सेव किया काम मिला' : '🛟 Unsaved work found',
          isHi ? `पिछली बार WaterLite बिना सेव किए बंद हो गई थी। <b>${esc(name)}</b> की ${esc(when)} तक की copy रखी है। उसे खोलें?`
            : `WaterLite ended last time before the work was saved. A copy of <b>${esc(name)}</b> up to ${esc(when)} was kept. Open it?`,
          [{ label: isHi ? 'अगली बार पूछें' : 'Ask next time', value: null }, { label: isHi ? 'Copy हटा दें' : 'Remove the copy', cls: 'btn-danger', value: 'drop' }, { label: isHi ? 'काम खोलें' : 'Open the work', cls: 'btn-primary', value: 'open' }]);
        if (what === 'drop') await kept.forget();
        if (what !== 'open') return;
      }
      if (isOtherKind(kind)) { goToApp(kind, { kept: true }); return; } // its copy stays until that app has opened it
      showKept(copy);
      // The new copy of this window first, then the old one goes
      if (await root.WL.Projects.autosave()) await kept.forget();
      const hint = copy.unsaved ? (isHi ? ' यह अभी सेव नहीं है, Ctrl+S दबाएँ।' : ' It is not saved yet: press Ctrl+S.') : '';
      root.WL.UI.toast(copy.from ? (isHi ? `✅ अपडेट पूरा। "${name}" वहीं से खुल गया है।${hint}` : `✅ Updated. "${name}" is open where you left it.${hint}`)
        : (isHi ? `"${name}" वापस खुल गया।${hint}` : `"${name}" is open again.${hint}`), 8000);
    } catch (e) {
      console.error('Kept work could not be opened', e);
      root.WL.UI.toast(isHi ? '⚠ रखा हुआ काम नहीं खुल सका। वह हटाया नहीं गया है।' : '⚠ The kept work could not be opened. It was not removed.', 8000);
    }
  }

  function showTank() {
    S().activeTab = 'tank';
    updateHeader();
    renderStepTabs();
    renderActiveTab();
    const capEl = document.getElementById('t7CustCap');
    if (capEl) { capEl.focus(); capEl.select(); }
  }

  function bootstrap() {
    root.WL.Canvas.init();
    root.WL.Drawer.init(ctxApi);
    wireMenus();
    wireSplitter();
    wireFileInputs();
    root.WL.Tips.start(document);

    // Header controls
    document.getElementById('brandHomeBtn').addEventListener('click', () => { const hs = document.getElementById('homeSplash'); if (hs) hs.classList.remove('hidden'); });
    document.getElementById('modWaterBtn').addEventListener('click', () => {  });
    document.getElementById('modSewerBtn').addEventListener('click', () => { loadSample('sewer_trunk', 'sewer'); });
    document.getElementById('modeSimpleBtn').addEventListener('click', () => { S().uiMode = 'simple'; root.WL.State.savePrefs(); applyThemeAndMode(); });
    document.getElementById('modeAdvBtn').addEventListener('click', () => { S().uiMode = 'advanced'; root.WL.State.savePrefs(); applyThemeAndMode(); });
    document.getElementById('btnThemeTop').addEventListener('click', () => { S().theme = S().theme === 'dark' ? 'light' : 'dark'; root.WL.State.savePrefs(); applyThemeAndMode(); root.WL.Canvas.render(); });
    document.getElementById('btnLangTop').addEventListener('click', () => { S().lang = S().lang === 'hi' ? 'en' : 'hi'; root.WL.State.savePrefs(); applyI18n(); renderActiveTab(); });
    document.getElementById('btnHelpTop').addEventListener('click', () => root.WL.Modals.openHelpModal());
    document.getElementById('btnCpheeoTop').addEventListener('click', () => root.WL.Modals.openCpheeoModal());
    document.getElementById('btnTourTop').addEventListener('click', () => root.WL.Modals.openTourModal());
    const updTopBtn = document.getElementById('btnUpdateTop');
    if (updTopBtn) updTopBtn.addEventListener('click', () => root.WL.Modals.openUpdateModal());
    const updSplashBtn = document.getElementById('splashUpdateBtn');
    if (updSplashBtn) updSplashBtn.addEventListener('click', () => root.WL.Modals.openUpdateModal());

    // HUD controls
    document.getElementById('viewLayoutBtn').addEventListener('click', () => setViewMode('layout'));
    document.getElementById('viewZonesBtn').addEventListener('click', () => setViewMode('zones'));
    document.getElementById('viewDesignBtn').addEventListener('click', () => setViewMode('design'));
    document.getElementById('bgMapSelect').addEventListener('change', (e) => { S().display.bgMap = e.target.value; root.WL.Canvas.render(); });
    document.getElementById('hudGeorefBtn').addEventListener('click', () => root.WL.Canvas.toggleGeorefAlign());
    document.getElementById('hudOfflineBtn').addEventListener('click', () => root.WL.Modals.openOfflineMapModal());
    document.getElementById('chkArrows').addEventListener('change', (e) => { S().display.showArrows = e.target.checked; root.WL.Canvas.render(); });
    document.getElementById('chkLabels').addEventListener('change', (e) => { S().display.showLabels = e.target.checked; root.WL.Canvas.render(); });
    const chkCnt = document.getElementById('chkContours');
    if (chkCnt) chkCnt.addEventListener('change', (e) => {
      S().display.showContours = e.target.checked;
      root.WL.Canvas.render();
      if (S().activeTab === 'zoning') renderActiveTab();
    });
    document.getElementById('hudZoomIn').addEventListener('click', () => root.WL.Canvas.zoomBy(1.35));
    document.getElementById('hudZoomOut').addEventListener('click', () => root.WL.Canvas.zoomBy(1 / 1.35));
    document.getElementById('hudFitBtn').addEventListener('click', () => root.WL.Canvas.fitView());

    // Modal close
    document.getElementById('wlModalClose').addEventListener('click', root.WL.UI.closeModal);
    document.getElementById('wlModal').addEventListener('click', (e) => { if (e.target.id === 'wlModal') root.WL.UI.closeModal(); });

    // v2.2 Clean Welcome Screen controls
    const spThemeBtn = document.getElementById('splashThemeBtn');
    if (spThemeBtn) spThemeBtn.addEventListener('click', () => {
      S().theme = S().theme === 'dark' ? 'light' : 'dark';
      root.WL.State.savePrefs();
      applyThemeAndMode();
      root.WL.Canvas.render();
    });
    const hiSp = document.getElementById('splashLangHi');
    const enSp = document.getElementById('splashLangEn');
    if (hiSp) hiSp.addEventListener('click', () => { S().lang = 'hi'; root.WL.State.savePrefs(); applyI18n(); renderActiveTab(); });
    if (enSp) enSp.addEventListener('click', () => { S().lang = 'en'; root.WL.State.savePrefs(); applyI18n(); renderActiveTab(); });
    const wSp = document.getElementById('splashWaterBtn');
    const sSp = document.getElementById('splashSewerBtn');
    const tSp = document.getElementById('splashTankBtn');
    if (wSp) wSp.addEventListener('click', () => {
      document.getElementById('homeSplash').classList.add('hidden');
    });
    if (sSp) sSp.addEventListener('click', () => {
      document.getElementById('homeSplash').classList.add('hidden');
      loadSample('sewer_trunk', 'sewer');
    });
    if (tSp) tSp.addEventListener('click', () => {
      document.getElementById('homeSplash').classList.add('hidden');
      showTank();
    });

    // Compatibility Bridge for Full 2-Step v2.2 Smart DXF Studio (src/water/ui/modals/dxf_studio.js)
    root.WaterLiteApp = {
      guardUnsaved,
      t: (k) => root.WL.I18n.t(k, S().lang),
      // The open project on the basis of a revised drawing: only the network changes, and Undo brings the old one back
      reviseNetwork: (net, sheet) => {
        const st = S(), isHi = st.lang !== 'en';
        root.WL.State.snapshotNetwork(sheet ? { labelHi: 'जोड़ी हुई शीट', labelEn: 'Joined sheet' } : { labelHi: 'सुधरा हुआ नक्शा', labelEn: 'Revised drawing' });
        st.network = root.WL.State.checkedNetwork(net, { fresh: true });
        st.population._lastAppliedKey = ''; // the demand is given out again to the junctions there are now
        root.WL.State.clearSelection();
        fullRefresh(true, { skipSolve: st.viewMode === 'layout' || !st.results });
        refreshResultState();
        if (sheet) root.WL.UI.toast(isHi
          ? `✅ शीट जुड़ गई: ${sheet.added.toLocaleString()} जंक्शन और ${sheet.pipes.toLocaleString()} पाइप और। अब आबादी, ज़ोनिंग और डिज़ाइन पूरे नेटवर्क के लिए चलाएँ।`
          : `✅ Sheet joined: ${sheet.added.toLocaleString()} more junctions and ${sheet.pipes.toLocaleString()} pipes. Now run population, zoning and design for the whole network.`, 8000);
        else root.WL.UI.toast(isHi
          ? '✅ नए नक्शे के बदलाव इसी प्रोजेक्ट में आ गए। अब ज़ोनिंग और डिज़ाइन दोबारा चलाएँ।'
          : '✅ The changes of the new drawing are in this project. Now run zoning and design again.', 7000);
        showImportNotes();
      },
      loadExternalNetwork: (extNet) => {
        if (!extNet) return;
        const st = S();
        takeNetwork(extNet, extNet.name);
        setViewMode('layout');
        updateHeader();
        renderStepTabs();
        fullRefresh(true, { skipSolve: true });
        const pill = document.getElementById('hudStatusPill');
        if (pill) {
          pill.className = 'badge info';
          pill.textContent = st.lang === 'hi'
            ? `नेटवर्क लोड (${(extNet.nodes || []).length.toLocaleString()} N) — आबादी/ज़ोनिंग चलाएँ`
            : `Network Loaded (${(extNet.nodes || []).length.toLocaleString()} N) — Run Pop/Design`;
        }
        root.WL.UI.toast(st.lang === 'hi'
          ? `नया नेटवर्क लोड: ${(extNet.nodes || []).length.toLocaleString()} नोड्स, ${(extNet.links || []).length.toLocaleString()} पाइप (लेआउट व्यू • पुराने डिज़ाइन डेटा साफ़)`
          : `Loaded Network: ${(extNet.nodes || []).length.toLocaleString()} nodes, ${(extNet.links || []).length.toLocaleString()} pipes (Layout view • prior design cleared)`);
        showImportNotes();
      },
      switchTab: (tabId) => {
        S().activeTab = tabId;
        renderStepTabs();
        renderActiveTab();
      }
    };

    // Reactive bus subscriptions
    root.WL.State.bus.on('network:changed', (payload) => {
      const reason = payload && payload.reason;
      sizeNewTanks();
      const nodeCount = (S().network && S().network.nodes && S().network.nodes.length) || 0;
      if (NON_HYDRAULIC_REASONS.has(reason) || S().viewMode === 'layout' || !S().results) {
        renderCanvasAndDrawer();
      } else if (nodeCount > LARGE_NET_THRESHOLD) {
        const pill = document.getElementById('hudStatusPill');
        if (pill) {
          pill.className = 'badge warn';
          pill.textContent = S().lang === 'hi' ? 'बदलाव — ▶ सॉल्व करें' : 'Edited — Click ▶ Solve';
        }
        renderCanvasAndDrawer();
      } else {
        quickSolve();
      }
      if (S().activeTab === 'network' || S().activeTab === 'zoning') renderActiveTab();
      if (!NON_HYDRAULIC_REASONS.has(reason)) refreshResultState();
    });
    root.WL.State.bus.on('selection:changed', () => { if (S().activeTab === 'network') renderActiveTab(); });
    root.WL.State.bus.on('ui:refreshTab', () => renderActiveTab());

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      // Ctrl+F / Cmd+F -> Focus Canvas Junction/Pipe Search (works globally unless a modal is open)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        const dxfMod = document.getElementById('dxfModal');
        const wlMod = document.getElementById('wlModal');
        const splash = document.getElementById('homeSplash');
        const modalOpen = Boolean(
          (dxfMod && !dxfMod.classList.contains('hidden')) ||
          (wlMod && !wlMod.classList.contains('hidden')) ||
          (splash && !splash.classList.contains('hidden'))
        );
        if (!modalOpen && root.WL.Canvas && root.WL.Canvas.openCanvasSearch) {
          e.preventDefault();
          root.WL.Canvas.openCanvasSearch();
          return;
        }
      }
      const actTag = document.activeElement && document.activeElement.tagName;
      if (actTag && ['INPUT', 'TEXTAREA', 'SELECT'].includes(actTag)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        performUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        performRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveProjectWithToast();
      }
      else if (e.key === '1') setViewMode('layout');
      else if (e.key === '2') setViewMode('zones');
      else if (e.key === '3') setViewMode('design');
      else if (e.key.toLowerCase() === 'f') root.WL.Canvas.fitView();
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        const st = S();
        if ((st.multiSelected && st.multiSelected.size) || (st.multiSelectedLinks && st.multiSelectedLinks.size)) {
          e.preventDefault();
          root.WL.Canvas.deleteMultiSelection();
        } else if (st.selected && root.WL.Canvas.deleteSelectedElement) {
          e.preventDefault();
          root.WL.Canvas.deleteSelectedElement();
        }
      }
      else if (e.key === 'Escape') {
        // Never leak Escape to main canvas if DXF/PDF Studio modal is open
        const dxfMod = document.getElementById('dxfModal');
        if (dxfMod && !dxfMod.classList.contains('hidden')) return;
        const wlMod = document.getElementById('wlModal');
        if (wlMod && !wlMod.classList.contains('hidden')) {
          root.WL.UI.closeModal();
          return;
        }
        const st = S();
        if (st.georefAlign && st.georefAlign.active) {
          // Only cancel active Georef tool (pending pin / pinMode) — preserve ALL Move/Rotate/Stretch/Pin edits!
          if (root.WL.Canvas.cancelGeorefTool) root.WL.Canvas.cancelGeorefTool();
        } else if (st.zoneMergeFrom) {
          if (root.WL.Canvas.cancelZoneMerge) root.WL.Canvas.cancelZoneMerge();
          else { st.zoneMergeFrom = null; root.WL.Canvas.render(); }
          root.WL.UI.toast(st.lang === 'hi' ? 'ज़ोन मर्ज रद्द किया गया' : 'Zone merge cancelled');
        } else if (st.pendingFrom) {
          if (root.WL.Canvas && root.WL.Canvas.finishPendingShape) root.WL.Canvas.finishPendingShape();
          else { st.pendingFrom = null; root.WL.Canvas.render(); }
        } else if (st.pendingPts && st.pendingPts.length) {
          st.pendingPts = [];
          root.WL.Canvas.render();
        } else if ((st.multiSelected && st.multiSelected.size) || st.lassoSelectionPoly) {
          root.WL.Canvas.clearMultiSelection();
        } else if (st.activePin && root.WL.Canvas.clearActivePin) {
          root.WL.Canvas.clearActivePin();
        } else {
          st.tool = 'select';
          root.WL.Canvas.render();
          if (st.activeTab === 'network' || st.activeTab === 'zoning') renderActiveTab();
        }
      }
    });

    // The sample behind the splash, or what the other app handed over
    const begin = (note) => {
      loadSampleNow((note && note.sample) || ('water_gravity'));
      if (note) {
        document.getElementById('homeSplash').classList.add('hidden');
        if (note.project) openSavedProject(note.project);
        else if (note.json) openJson(note.json, note.name);
        else if (note.tab === 'tank') showTank();
      }
      showDesktopWindow();
      (note && !note.kept ? Promise.resolve() : resumeKeptWork(Boolean(note))).finally(() => setInterval(autosaveTick, AUTOSAVE_MS));
    };
    const handed = takeHandover();
    if (handed && handed.then) handed.then(begin); else begin(handed);

    // Safe Exit Confirmation (Tauri v2 Window CloseRequested + Browser beforeunload)
    function requestAppClose() {
      const st = S();
      const isHi = st.lang === 'hi';
      const invoke = root.WL.UI && root.WL.UI.getTauriInvoke ? root.WL.UI.getTauriInvoke() : null;
      const doExit = () => {
        leaving = true;
        root.WL.UI.closeModal();
        // Saved or given up on purpose: no copy to offer at the next start
        const leave = () => { if (invoke) invoke('force_close_app').catch(() => window.close()); else window.close(); };
        root.WL.Projects.keep(null).then(leave, leave);
      };
      const georefNote = (st.georefAlign && st.georefAlign.active)
        ? (isHi ? '<div style="margin-top:6px;color:#d97706;font-weight:600">⚠ Georef Align मोड अभी खुला है (लागू न किया गया बदलाव खो जाएगा)।</div>' : '<div style="margin-top:6px;color:#d97706;font-weight:600">⚠ Georef Align mode is open (unbaked edits will be lost).</div>')
        : '';
      const verTxt = (root.WL.Updater && root.WL.Updater.CURRENT_VERSION) ? `v${root.WL.Updater.CURRENT_VERSION}` : '';
      const msgHtml = isHi
        ? `<div style="font-size:13px;line-height:1.55">क्या आप वाकई <strong>WaterLite ${root.WL.Spatial.escHtml(verTxt)}</strong> बंद करना चाहते हैं?<br/>प्रोजेक्ट: <code>${root.WL.Spatial.escHtml(st.projectName || 'waterlite')}</code> — यदि आपने सेव या एक्सपोर्ट नहीं किया है, तो वर्तमान कार्य खो सकता है।${georefNote}</div>`
        : `<div style="font-size:13px;line-height:1.55">Are you sure you want to close <strong>WaterLite ${root.WL.Spatial.escHtml(verTxt)}</strong>?<br/>Project: <code>${root.WL.Spatial.escHtml(st.projectName || 'waterlite')}</code> — any unsaved work or unexported files will be lost.${georefNote}</div>`;
      root.WL.UI.openModal(
        isHi ? '⚠️ WaterLite बंद करें?' : '⚠️ Exit WaterLite?',
        msgHtml,
        [
          { label: isHi ? 'रुकें (काम जारी रखें)' : 'Cancel (Keep Working)', cls: 'btn', onClick: root.WL.UI.closeModal },
          {
            label: isHi ? '💾 सेव करके बंद करें' : '💾 Save & Exit',
            cls: 'btn-primary',
            onClick: () => {
              saveProjectWithToast().then((ok) => { if (ok) doExit(); });
            }
          },
          { label: isHi ? '🚪 बिना सेव बंद करें' : '🚪 Exit Without Saving', cls: 'btn-sm', onClick: doExit }
        ],
        { warnGlow: true }
      );
    }
    // The other app may be open too, with the same settings and materials
    window.addEventListener('storage', (e) => { if (root.WL.State.takeShared(e.key)) { root.WL.Canvas.render(); renderActiveTab(); } });

    window.__wlRequestClose = () => {
      // Tell the desktop shell the screen is alive; without this answer a second click on X closes the app
      const invoke = root.WL.UI && root.WL.UI.getTauriInvoke ? root.WL.UI.getTauriInvoke() : null;
      if (invoke) invoke('ack_close_request').catch(() => {});
      requestAppClose();
    };

    // In standard web browser runtime (non-Tauri), show native leave-page confirmation guard
    if (!(root.WL.UI && root.WL.UI.getTauriInvoke && root.WL.UI.getTauriInvoke())) {
      window.addEventListener('beforeunload', (e) => {
        if (leaving) return;
        e.preventDefault();
        e.returnValue = '';
      });
    }

    // A fault inside the app must not look as if a button did nothing
    let lastFault = 0;
    const tellFault = (e) => {
      const err = (e && (e.reason || e.error)) || null, msg = String((err && err.message) || (e && e.message) || '');
      if (!err || /ResizeObserver|AbortError/i.test(`${err.name || ''} ${msg}`) || Date.now() - lastFault < 3000) return;
      lastFault = Date.now();
      root.WL.UI.toast(S().lang === 'hi' ? `⚠ App में गड़बड़ी हुई, यह काम पूरा नहीं हुआ: ${msg}` : `⚠ Something went wrong in the app; this was not finished: ${msg}`, 9000);
    };
    window.addEventListener('unhandledrejection', tellFault);
    window.addEventListener('error', tellFault);

    // Silent update check soon after the start, every 2 hours and when the network comes back; never in offline mode or when switched off in the update window
    let toldVersion = null, checkedAt = 0;
    const lookForUpdate = () => {
      const st = S(), U = root.WL.Updater;
      if ((st && st.display && (st.display.offlineOnly || st.display.autoUpdateCheck === false)) || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      if (!U || Date.now() - checkedAt < 60000) return;
      checkedAt = Date.now();
      U.checkForUpdates().then((res) => {
        if (!res || !res.ok) return;
        root.WL.Modals.syncUpdateBadge(res);
        if (!res.updateAvailable || toldVersion === res.latestVersion) return;
        toldVersion = res.latestVersion;
        root.WL.UI.toast(st.lang === 'hi' ? `🔄 नया version ${res.latestVersion} आ गया है: ऊपर "अपडेट" दबाएँ` : `🔄 Version ${res.latestVersion} is out: press "Update" above`, 8000);
      }).catch(() => {});
    };
    setTimeout(lookForUpdate, 1500);
    setInterval(lookForUpdate, 2 * 3600 * 1000);
    window.addEventListener('online', lookForUpdate);
  }

  root.WL = root.WL || {};
  root.WL.Main = { bootstrap, ctxApi };
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap);
    else bootstrap();
  }
})(typeof self !== 'undefined' ? self : this);
