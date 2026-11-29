/**
 * Comprehensive End-to-End Functional & UI Audit for WaterLite
 * Verifies: i18n keys, DOM ID integrity, all samples (HW/DW/Steady/24h EPS),
 * Pattern Modal, FlexTable drawer, Save/Open JSON, Export CSV,
 * Drawing all elements (Reservoir, Tank, Pipe chain, Pump, PRV/FCV Valve),
 * Undo/Redo, Delete, HI/EN toggle, Zoom/Fit, and Color Modes.
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const dir = __dirname;
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const i18nSrc = fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');

console.log('Running WaterLite Full E2E Functional Audit...\n');

// 1. i18n completeness check
const i18nCtx = vm.createContext({ window: {} });
vm.runInContext(i18nSrc, i18nCtx);
const dict = i18nCtx.window.WaterLiteI18n;

const htmlI18nKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
htmlI18nKeys.forEach((k) => {
  assert(dict.hi[k] !== undefined, `Missing HI key for index.html: ${k}`);
  assert(dict.en[k] !== undefined, `Missing EN key for index.html: ${k}`);
});

const appTKeys = [...appSrc.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1]);
appTKeys.forEach((k) => {
  assert(dict.hi[k] !== undefined, `Missing HI key for app.js: ${k}`);
  assert(dict.en[k] !== undefined, `Missing EN key for app.js: ${k}`);
});
console.log(`  [PASS] 1. i18n completeness (${htmlI18nKeys.length} HTML keys + ${appTKeys.length} JS t() calls in HI & EN)`);

// 2. DOM ID integrity
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const dxfUiSrc = fs.readFileSync(path.join(dir, 'dxf_ui.js'), 'utf8');
const jsIds = [...appSrc.matchAll(/getElementById\('([^']+)'\)/g), ...dxfUiSrc.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
jsIds.forEach((id) => {
  assert(htmlIds.has(id), `JS references missing HTML id: ${id}`);
});
console.log(`  [PASS] 2. DOM ID integrity (all ${jsIds.length} getElementById calls across app.js + dxf_ui.js exist in index.html)`);

// 3. Full interactive DOM + Canvas simulation harness
const elements = {};
const listeners = {};
let savedBlobs = [];
let alerts = [];
let ctxCalls = { lineTo: 0, arc: 0, fillText: 0, stroke: 0 };

function makeEl(id, tag = 'div') {
  const initialClasses =
    id === 'resultsDrawer'
      ? ['collapsed']
      : ['patternModal', 'geoModal', 'offlineMapModal', 'renameModal', 'autoSizeModal', 'cpheeoToolsModal', 'epsBar', 'patternBtn', 'canvasHint', 'alertCountBadge'].includes(id)
      ? ['hidden']
      : [];
  const el = {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    checked: true,
    textContent: '',
    innerHTML: '',
    disabled: false,
    dataset: {},
    style: {},
    files: [],
    classList: {
      _set: new Set(initialClasses),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, f) {
        if (f === undefined) {
          if (this._set.has(c)) { this._set.delete(c); return false; }
          this._set.add(c); return true;
        }
        if (f) this._set.add(c); else this._set.delete(c);
        return f;
      },
      contains(c) { return this._set.has(c); }
    },
    _ev: {},
    addEventListener(ev, fn) { (this._ev[ev] = this._ev[ev] || []).push(fn); },
    dispatch(ev, arg) {
      const eObj = Object.assign({ target: el, preventDefault() {} }, arg || {});
      (this._ev[ev] || []).forEach((fn) => fn(eObj));
    },
    getBoundingClientRect() { return { left: 0, top: 0, width: 1200, height: 700 }; },
    querySelector(sel) { return makeEl(`${id}_${sel}`); },
    querySelectorAll() { return []; },
    click() { el._clicked = true; }
  };
  if (id === 'networkCanvas' || id === 'dxfPreviewCanvas' || id === 'dxfLayerPreviewCanvas') {
    el.width = 380; el.height = 250;
    el.getContext = () => ({
      setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
      beginPath() {}, moveTo() {}, lineTo() { ctxCalls.lineTo++; }, closePath() {}, stroke() { ctxCalls.stroke++; }, fill() {},
      setLineDash() {}, fillRect() {}, roundRect() {}, arc() { ctxCalls.arc++; },
      measureText(s) { return { width: (s || '').length * 6 }; }, fillText() { ctxCalls.fillText++; }
    });
  }
  elements[id] = el;
  return el;
}

const toolBtns = ['select', 'junction', 'reservoir', 'tank', 'pipe', 'pump', 'valve', 'barrier', 'zonePoly', 'crossing', 'delete'].map((tool) => {
  const b = makeEl('tool_' + tool, 'button');
  b.dataset.tool = tool;
  return b;
});
const drawerTabs = ['nodes', 'links', 'assets', 'alerts'].map((tab) => {
  const b = makeEl('tab_' + tab, 'button');
  b.dataset.tab = tab;
  return b;
});
const i18nEls = htmlI18nKeys.map((k, i) => {
  const e = makeEl('i18n_' + i);
  e.dataset.i18n = k;
  return e;
});

const sandbox = {
  console, Math, Number, String, Array, Object, Map, Set, Float64Array, RegExp, JSON, Date, parseFloat, parseInt, isNaN,
  setTimeout: (fn) => fn(),
  clearTimeout: () => {},
  setInterval: (fn) => { sandbox._lastInterval = fn; return 42; },
  clearInterval: () => { sandbox._lastInterval = null; },
  localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = v; } },
  devicePixelRatio: 2,
  Blob: function (parts, opts) { this.parts = parts; this.type = opts && opts.type; savedBlobs.push(this); },
  URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
  FileReader: function () { this.readAsText = (f) => { this.result = f._text; this.onload(); }; },
  alert: (m) => { alerts.push(m); },
  addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
  document: {
    documentElement: { lang: 'hi' },
    getElementById(id) { return elements[id] || makeEl(id); },
    querySelectorAll(sel) {
      if (sel === '.tool-btn[data-tool]') return toolBtns;
      if (sel === '.drawer-tab') return drawerTabs;
      if (sel === '[data-i18n]') return i18nEls;
      return [];
    },
    createElement(tag) { return makeEl('dyn_' + tag + '_' + Math.random(), tag); }
  }
};
sandbox.window = sandbox;
sandbox.self = sandbox;

const ctx = vm.createContext(sandbox);
['src/core/core.js', 'i18n.js', 'geo.js', 'offline_map.js', 'solver.js', 'sewer_solver.js', 'sizing.js', 'cpheeo_tools.js', 'dpr_suite.js', 'intze_design.js', 'export_gis.js', 'epanet_importer.js', 'dxf_importer.js', 'src/core/worker_bridge.js', 'src/ui/tables.js', 'samples.js', 'app.js', 'dxf_ui.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
});

assert(ctxCalls.lineTo > 0 && ctxCalls.arc > 0, 'Boot should render default sample network on canvas');
assert(!elements.homeSplash.classList.contains('hidden'), 'Splash screen should be visible on initial launch');
elements.splashLangEn.dispatch('click');
assert.strictEqual(elements.langToggleBtn.textContent, 'हिं', 'Splash English button switches language to EN');
elements.splashLangHi.dispatch('click');
assert.strictEqual(elements.langToggleBtn.textContent, 'EN', 'Splash Hindi button switches language to HI');
elements.splashSewerBtn.dispatch('click');
assert(elements.homeSplash.classList.contains('hidden'), 'Clicking Sewer on splash closes splash');
assert.strictEqual(elements.simModeSelect.value, 'sewer', 'Clicking Sewer on splash opens Gravity Sewer mode');
assert.strictEqual(elements.formulaSelect.value, 'MANNING', 'Sewer mode must display Manning formula instead of Hazen-Williams');
elements.homeBrandBtn.dispatch('click');
assert(!elements.homeSplash.classList.contains('hidden'), 'Clicking WaterLite brand reopens Home Splash');
elements.splashWaterBtn.dispatch('click');
assert(elements.homeSplash.classList.contains('hidden'), 'Clicking Water on splash closes splash');
assert.strictEqual(elements.simModeSelect.value, 'steady', 'Clicking Water on splash opens Water Supply mode');
assert.strictEqual(elements.formulaSelect.value, 'HW', 'Water mode restores Hazen-Williams formula');
assert(elements.statusPill.textContent.includes('संतुलित'), 'Boot status pill should show balanced in Hindi');
assert(elements.inspector.innerHTML.includes('नेटवर्क सारांश'), 'Boot inspector should render summary');

// 3. Test all 4 sample networks across HW, DW, Steady, and 24h EPS + playback
for (const sampleKey of ['gravityLoop', 'pumpedTank', 'prvFcvZone', 'simpleBranch']) {
  elements.sampleSelect.value = sampleKey;
  elements.sampleSelect.dispatch('change');
  assert(!elements.statusPill.classList.contains('error'), `${sampleKey} steady HW failed`);

  elements.formulaSelect.value = 'DW';
  elements.formulaSelect.dispatch('change');
  assert(!elements.statusPill.classList.contains('error'), `${sampleKey} steady DW failed`);

  elements.formulaSelect.value = 'HW';
  elements.formulaSelect.dispatch('change');

  elements.simModeSelect.value = 'eps';
  elements.simModeSelect.dispatch('change');
  assert(!elements.epsBar.classList.contains('hidden'), 'EPS bar should be visible');
  assert(!elements.statusPill.classList.contains('error'), `${sampleKey} 24h EPS failed`);

  elements.epsSlider.value = '7';
  elements.epsSlider.dispatch('input');
  assert.strictEqual(elements.epsClock.textContent, '07:00', 'EPS clock should update to 07:00');

  elements.epsPlayBtn.dispatch('click');
  assert.strictEqual(elements.epsPlayBtn.textContent, '❚❚', 'Play button should switch to Pause');
  if (sandbox._lastInterval) sandbox._lastInterval();
  assert.strictEqual(elements.epsClock.textContent, '08:00', 'Playback tick should advance to 08:00');
  elements.epsPlayBtn.dispatch('click');
  assert.strictEqual(elements.epsPlayBtn.textContent, '▶', 'Pause should switch back to Play');

  elements.simModeSelect.value = 'steady';
  elements.simModeSelect.dispatch('change');
}
console.log('  [PASS] 3. All 4 samples verified across HW, DW, Steady, 24h EPS & Play/Pause');

// 4. Pattern Modal
elements.simModeSelect.value = 'eps';
elements.simModeSelect.dispatch('change');
elements.epsEditPatBtn.dispatch('click');
assert(!elements.patternModal.classList.contains('hidden'), 'Pattern modal should open');
assert(elements.patternPreviewSvg.innerHTML.includes('<svg'), 'Pattern SVG chart should render');
assert(elements.patternGrid.innerHTML.includes('data-hr="23"'), 'All 24 hourly inputs should render');
elements.patternPresetSelect.value = 'commercial';
elements.patternPresetSelect.dispatch('change');
elements.applyPatternBtn.dispatch('click');
assert(elements.patternModal.classList.contains('hidden'), 'Pattern modal should close after Apply');
console.log('  [PASS] 4. 24-Hour Pattern Editor Modal (open, preset, SVG preview, apply)');

// 5. FlexTable drawer tabs
drawerTabs.forEach((tb) => {
  tb.dispatch('click');
  assert(!elements.resultsDrawer.classList.contains('collapsed'), 'Drawer should expand on tab click');
  assert(elements.drawerBody.innerHTML.length > 20, `Drawer body populated for ${tb.dataset.tab}`);
});
elements.toggleDrawerBtn.dispatch('click');
assert(elements.resultsDrawer.classList.contains('collapsed'), 'Drawer should collapse cleanly');
console.log('  [PASS] 5. FlexTable Drawer (Nodes, Pipes/Pumps/Valves, Alerts, expand/collapse)');

// 6. Save JSON, Export CSV, Open JSON roundtrip
savedBlobs = [];
elements.saveBtn.dispatch('click');
assert.strictEqual(savedBlobs.length, 1);
assert.strictEqual(savedBlobs[0].type, 'application/json');
const savedJsonText = savedBlobs[0].parts.join('');
const parsedSaved = JSON.parse(savedJsonText);
assert(parsedSaved.nodes.length > 0 && parsedSaved.links.length > 0, 'Saved JSON contains network');

elements.exportCsvBtn.dispatch('click');
assert.strictEqual(savedBlobs.length, 2);
assert.strictEqual(savedBlobs[1].type, 'text/csv');
assert(savedBlobs[1].parts.join('').includes('NODES') && savedBlobs[1].parts.join('').includes('LINKS'));

elements.exportDxfBtn.dispatch('click');
assert.strictEqual(savedBlobs.length, 3);
assert(savedBlobs[2].parts.join('').includes('WL_PIPES'), 'Export DXF produced valid DXF');

elements.exportKmlBtn.dispatch('click');
assert.strictEqual(savedBlobs.length, 4);
assert(savedBlobs[3].parts.join('').includes('<kml'), 'Export KML produced valid KML');

elements.exportInpBtn.dispatch('click');
assert.strictEqual(savedBlobs.length, 5);
const exportedInpText = savedBlobs[4].parts.join('');
assert(exportedInpText.includes('[JUNCTIONS]') && exportedInpText.includes('[END]'), 'Export EPANET .INP produced valid INP');

elements.inpFileInput.files = [{ name: 'roundtrip.inp', _text: exportedInpText }];
elements.inpFileInput.dispatch('change');
assert.strictEqual(alerts.length, 0, 'Import EPANET .INP should succeed without alerts');

elements.openFileInput.files = [{ name: 'saved.json', _text: savedJsonText }];
elements.openFileInput.dispatch('change');
assert.strictEqual(alerts.length, 0, 'Open JSON should succeed without error alerts');

// Auto-Diameter Sizing Modal + Gravity Sewer Manning Mode E2E
elements.sampleSelect.value = 'gravityLoop';
elements.sampleSelect.dispatch('change');
elements.autoSizeBtn.dispatch('click');
assert(!elements.autoSizeModal.classList.contains('hidden'), 'Auto-Size modal should open');
assert(elements.autoSizeReportBox.innerHTML.length > 20, 'Auto-Size preview report should populate');
elements.closeAutoSizeModalBtn.dispatch('click');
assert(elements.autoSizeModal.classList.contains('hidden'), 'Auto-Size modal should close');

// CPHEEO Engineering Tools Modal E2E (Design, Zoning, DMA, CWR, OHT, Tubewell)
elements.wfStep_population.dispatch('click');
assert(!elements.cpheeoToolsModal.classList.contains('hidden'), 'Stage 2 Population opens Engineering Stage modal');
for (const ctab of ['population', 'zoning', 'dma', 'design', 'oht', 'cwr', 'tubewell', 'dpr', 'lsection', 'export']) {
  const fakeTabBtn = { dataset: { ctab }, closest: () => fakeTabBtn };
  elements.cpheeoTabsBar.dispatch('click', { target: fakeTabBtn });
  assert(elements[`cpheeoOut_${ctab}`].innerHTML.length > 40, `CPHEEO ${ctab} tab should render output`);
}
assert(elements.cpheeoOut_design.innerHTML.includes('MLD'), 'CPHEEO Design tab should render demand KPIs');
assert(elements.cpheeoOut_oht.innerHTML.includes('Annular Raft'), 'Intze OHT tab renders structural SVG & Annular Raft check');
// Step-by-step 7-Stage Workflow Bar Progression + Edit-Anytime Jump Back
['layout', 'population', 'zoning', 'design', 'tank', 'dpr', 'export'].forEach((st) => {
  elements[`wfStep_${st}`].dispatch('click');
  assert(elements[`wfStep_${st}`].classList.contains('active'), `Workflow stage ${st} should activate`);
});
elements.wfStep_layout.dispatch('click');
elements.wfNextBtn.dispatch('click');
assert(elements.wfStep_layout.classList.contains('done'), 'Layout stage marked done on Finalize -> Next');
assert(elements.wfStep_population.classList.contains('active'), 'Finalize Layout advances to Population stage');
// Export L-Section DXF & Live-Formula DPR Excel (.xlsx)
const fakeLsecTab = { dataset: { ctab: 'lsection' }, closest: () => fakeLsecTab };
elements.cpheeoTabsBar.dispatch('click', { target: fakeLsecTab });
elements.cpheeoApplyBtn.dispatch('click');
const fakeDprTab = { dataset: { ctab: 'dpr' }, closest: () => fakeDprTab };
elements.cpheeoTabsBar.dispatch('click', { target: fakeDprTab });
elements.cpheeoApplyBtn.dispatch('click');
// Apply Population Forecast Nodal Loads
const fakePopTab = { dataset: { ctab: 'population' }, closest: () => fakePopTab };
elements.cpheeoTabsBar.dispatch('click', { target: fakePopTab });
elements.cpheeoApplyBtn.dispatch('click');
assert(elements.cpheeoToolsModal.classList.contains('hidden'), 'Applying CPHEEO Population Loads should close modal');
elements.undoBtn.dispatch('click');
elements.wfStep_tank.dispatch('click');
// Apply Zoning color mode & verify canvas color switch
const fakeZoneTab = { dataset: { ctab: 'zoning' }, closest: () => fakeZoneTab };
elements.cpheeoTabsBar.dispatch('click', { target: fakeZoneTab });
elements.cpheeoApplyBtn.dispatch('click');
assert(elements.cpheeoToolsModal.classList.contains('hidden'), 'Applying CPHEEO Zoning should close modal');
assert.strictEqual(elements.nodeColorMode.value, 'zone', 'Applying Zoning should switch node color to zone');
assert.strictEqual(elements.pipeColorMode.value, 'zone', 'Applying Zoning should switch pipe color to zone');
// Reopen Stage 5 Intze Tank & apply OHT Tank placement
elements.wfStep_tank.dispatch('click');
const fakeOhtTab = { dataset: { ctab: 'oht' }, closest: () => fakeOhtTab };
elements.cpheeoTabsBar.dispatch('click', { target: fakeOhtTab });
elements.cpheeoApplyBtn.dispatch('click');
assert(elements.cpheeoToolsModal.classList.contains('hidden'), 'Applying CPHEEO OHT should close modal');

elements.sampleSelect.value = 'gravitySewer';
elements.sampleSelect.dispatch('change');
assert.strictEqual(elements.simModeSelect.value, 'sewer', 'Gravity Sewer sample should auto-switch to sewer mode');
assert(!elements.statusPill.classList.contains('error'), 'Gravity Sewer Manning solve should succeed');
drawerTabs.forEach((tb) => { tb.dispatch('click'); });
elements.toggleDrawerBtn.dispatch('click');
console.log('  [PASS] 6. Save JSON, Export DXF/KML/INP/CSV, Import EPANET .INP, Auto-Size Modal & Gravity Sewer Mode');

// 7. Full Drawing workflow from Empty Canvas + Compute + Undo/Redo + Delete + HI/EN + Display modes
elements.simModeSelect.value = 'steady';
elements.simModeSelect.dispatch('change');
elements.sampleSelect.value = 'empty';
elements.sampleSelect.dispatch('change');

const c = elements.networkCanvas;
toolBtns.find((b) => b.dataset.tool === 'reservoir').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 100, clientY: 200 });
toolBtns.find((b) => b.dataset.tool === 'tank').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 700, clientY: 200 });

// Chained Pipe drawing: Reservoir -> auto J-1 -> auto J-2 -> Tank
toolBtns.find((b) => b.dataset.tool === 'pipe').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 100, clientY: 200 });
c.dispatch('mousedown', { button: 0, clientX: 300, clientY: 200 });
c.dispatch('mousedown', { button: 0, clientX: 500, clientY: 200 });
c.dispatch('mousedown', { button: 0, clientX: 700, clientY: 200 });

// Pump & Valve with auto-junctions
toolBtns.find((b) => b.dataset.tool === 'pump').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 300, clientY: 200 });
c.dispatch('mousedown', { button: 0, clientX: 300, clientY: 360 });

toolBtns.find((b) => b.dataset.tool === 'valve').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 500, clientY: 200 });
c.dispatch('mousedown', { button: 0, clientX: 500, clientY: 360 });

// Solve custom drawn network
elements.runBtn.dispatch('click');
assert(!elements.statusPill.classList.contains('error'), `Custom drawn network failed: ${elements.statusPill.textContent}`);

// Undo, Redo, Delete
elements.undoBtn.dispatch('click');
elements.redoBtn.dispatch('click');
toolBtns.find((b) => b.dataset.tool === 'delete').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 500, clientY: 360 });

// Language Toggle HI <-> EN
elements.langToggleBtn.dispatch('click');
assert.strictEqual(elements.langToggleBtn.textContent, 'हिं');
elements.langToggleBtn.dispatch('click');
assert.strictEqual(elements.langToggleBtn.textContent, 'EN');

// Zoom, Fit, Color modes, Pipe Custom Color/Width, Offline Map Modal & Batch Rename Modal
elements.zoomInBtn.dispatch('click');
elements.zoomOutBtn.dispatch('click');
elements.fitBtn.dispatch('click');
['pressure', 'head', 'none'].forEach((m) => { elements.nodeColorMode.value = m; elements.nodeColorMode.dispatch('change'); });
['velocity', 'flow', 'headloss', 'custom', 'none'].forEach((m) => { elements.pipeColorMode.value = m; elements.pipeColorMode.dispatch('change'); });
elements.pipeCustomColor.value = '#00e5ff';
elements.pipeCustomColor.dispatch('input');
elements.pipeWidthBtn.dispatch('click');
assert.strictEqual(elements.pipeWidthBtn.textContent, '1.5×', 'Pipe width toggle cycles cleanly');

elements.offlineMapBtn.dispatch('click');
assert(!elements.offlineMapModal.classList.contains('hidden'), 'Offline Map modal opens');
elements.closeOfflineModalBtn.dispatch('click');
assert(elements.offlineMapModal.classList.contains('hidden'), 'Offline Map modal closes');

elements.renameBtn.dispatch('click');
assert(!elements.renameModal.classList.contains('hidden'), 'Batch Rename modal opens');
elements.renameNodePrefix.value = 'JN-';
elements.renamePipePrefix.value = 'CO-';
elements.renameStartNum.value = '1';
elements.applyRenameBtn.dispatch('click');
assert(elements.renameModal.classList.contains('hidden'), 'Batch Rename modal closes after Apply');
elements.undoBtn.dispatch('click');

// Keyboard shortcuts
(listeners.keydown || []).forEach((fn) => {
  fn({ key: 'p', target: { tagName: 'BODY' }, preventDefault() {} });
  fn({ key: 'Escape', target: { tagName: 'BODY' }, preventDefault() {} });
  fn({ key: 'F5', target: { tagName: 'BODY' }, preventDefault() {} });
});

// Pre-Solver Auto-Zone, Barrier Line (blocks pipe), Crossing Gate (allows pipe), Zone Polygon ("घेरा")
elements.sampleSelect.value = 'gravityLoop';
elements.sampleSelect.dispatch('change');
elements.autoZoneBtn.dispatch('click');
assert.strictEqual(elements.nodeColorMode.value, 'zone', 'Auto-Zone button switches canvas to Zone mode');

// Draw Barrier Line (B) across canvas & finish with dblclick
toolBtns.find((b) => b.dataset.tool === 'barrier').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 300, clientY: 60 });
c.dispatch('mousedown', { button: 0, clientX: 300, clientY: 420 });
c.dispatch('dblclick', { button: 0, clientX: 300, clientY: 420, preventDefault() {} });

// Draw Crossing Gate (C) across the Barrier Line
toolBtns.find((b) => b.dataset.tool === 'crossing').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 260, clientY: 220 });
c.dispatch('mousedown', { button: 0, clientX: 340, clientY: 220 });

// Draw Zone Polygon (Z) & close with dblclick
toolBtns.find((b) => b.dataset.tool === 'zonePoly').dispatch('click');
c.dispatch('mousedown', { button: 0, clientX: 80, clientY: 80 });
c.dispatch('mousedown', { button: 0, clientX: 240, clientY: 80 });
c.dispatch('mousedown', { button: 0, clientX: 240, clientY: 360 });
c.dispatch('mousedown', { button: 0, clientX: 80, clientY: 360 });
c.dispatch('dblclick', { button: 0, clientX: 80, clientY: 360, preventDefault() {} });

// Run Design Solver AFTER Zoning & Barriers
elements.runBtn.dispatch('click');
assert(!elements.statusPill.classList.contains('error'), `Pre-Solver Zoning + Barrier + Crossing + Solve failed: ${elements.statusPill.textContent}`);

// 3 View Mode Buttons: Layout, Zoning, Design
elements.viewLayoutBtn.dispatch('click');
assert.strictEqual(elements.nodeColorMode.value, 'none', 'Layout view sets plain nodes');
assert.strictEqual(elements.pipeColorMode.value, 'none', 'Layout view sets plain pipes');
assert(elements.viewLayoutBtn.classList.contains('active'), 'Layout button marked active');

elements.viewZoningBtn.dispatch('click');
assert.strictEqual(elements.nodeColorMode.value, 'zone', 'Zoning view sets zone node colors');
assert.strictEqual(elements.pipeColorMode.value, 'zone', 'Zoning view sets zone pipe colors');
assert(elements.viewZoningBtn.classList.contains('active'), 'Zoning button marked active');
elements.quickZoneCount.value = '4';
elements.quickZoneCount.dispatch('change');
elements.quickZoneCount.value = '0';
elements.quickZoneCount.dispatch('change');

elements.viewDesignBtn.dispatch('click');
assert.strictEqual(elements.nodeColorMode.value, 'pressure', 'Design view sets pressure node colors');
assert.strictEqual(elements.pipeColorMode.value, 'velocity', 'Design view sets velocity pipe colors');
assert(elements.viewDesignBtn.classList.contains('active'), 'Design button marked active');

// Auto-Join Nearby Pipes Modal (default 50m -> customizable)
elements.autoJoinBtn.dispatch('click');
assert(!elements.autoJoinModal.classList.contains('hidden'), 'Auto-Join modal opens');
elements.autoJoinDist.value = '100';
elements.autoJoinDist.dispatch('input');
elements.applyAutoJoinBtn.dispatch('click');
assert(elements.autoJoinModal.classList.contains('hidden'), 'Auto-Join modal closes after Apply');

// Stage ② Population: Ward-Wise Table, ULB Census Table & 6-Curve SVG Chart
elements.wfStep_population.dispatch('click');
assert(!elements.cpheeoToolsModal.classList.contains('hidden'), 'Stage ② Population modal opens');
assert(elements.popWardTableWrap.innerHTML.includes('Ward 1'), 'Ward-wise editable table rendered');
assert(elements.popCensusTableWrap.innerHTML.includes('2021'), 'ULB Census decade table rendered');
assert(elements.cpheeoOut_population.innerHTML.includes('<svg'), '6-Curve SVG population projection chart rendered');
elements.popAddWardBtn.dispatch('click');
assert(elements.popWardTableWrap.innerHTML.includes('Ward 5'), '+ Add Ward adds new ward row');
elements.popAutoCharBtn.dispatch('click');
elements.popAddDecadeBtn.dispatch('click');
assert(elements.popCensusTableWrap.innerHTML.includes('2031'), '+ Add Decade adds next census decade');
elements.closeCpheeoBtn.dispatch('click');

assert.strictEqual(alerts.length, 0, `Unexpected alerts: ${alerts.join('; ')}`);
console.log('  [PASS] 7. Drawing (Reservoir, Tank, Pipe, Pump, Valve, Barrier, Zone Polygon, Crossing), Auto-Join, Layout/Zoning/Design Views, Compute, Undo/Redo & Shortcuts');
console.log('\nAll 7 E2E functional audit suites passed!');
