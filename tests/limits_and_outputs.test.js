/* The highest pressure is a warning up to 5 m above the limit, the least one is not; the solution by hand between two tanks; every file the app writes is in English. */
// The copy of the code under test: WL_APP = water (default) or sewer. tests/run_all.js runs both.
const APP = process.env.WL_APP === 'sewer' ? 'sewer' : 'water', WATER = APP === 'water';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), src = (p) => require(`../src/${APP}/${p}`);
const State = src('core/state.js');
const python = (code, ...args) => {
  const r = cp.spawnSync(process.env.PYTHON || 'python', ['-c', code, ...args], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }), maxBuffer: 1 << 26 });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-outputs-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const both = {}, water = {}, sewer = {};

// ---------------------------------------------------------------- what the app writes is in English, whatever the language on its screens
const HINDI = /[\u0900-\u097f]/, S = State.store;
/** { file: bytes or text } → the Hindi in each of them; the parts of a workbook are looked at one by one. */
const hindiIn = (files) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'out-'));
  Object.entries(files).forEach(([name, data]) => { assert(data && data.length > 40, `${name} is empty`); if (data !== true) fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : Buffer.from(data)); });
  return python(`import io,json,os,re,sys,zipfile
H=re.compile("[^<>\\n]{0,60}[\\u0900-\\u097f][^<>\\n]{0,60}"); found={}
for f in sorted(os.listdir(sys.argv[1])):
    raw=open(os.path.join(sys.argv[1],f),"rb").read()
    parts=[(n,z.read(n)) for z in [zipfile.ZipFile(io.BytesIO(raw))] for n in z.namelist()] if raw[:2]==b"PK" else [("",raw)]
    hits=[n+": "+m for n,b in parts for m in H.findall(b.decode("utf-8","ignore"))+re.findall("&#x?0?9[0-7][0-9a-fA-F];",b.decode("utf-8","ignore"))]
    if hits: found[f]=hits[:4]
print(json.dumps(found,ensure_ascii=False))`, dir);
};
/** A screen of the app without the app: what it shows, its buttons, and the files it saves. */
const screen = (file) => {
  const saved = {}, shown = [], WL = { State, Spatial: { escHtml: (v) => String(v) }, Compare: src('io/compare.js') };
  WL.UI = { safeSlug: () => 'mock', closeModal() {}, toast() {}, openModal: (title, body, buttons) => shown.push({ title, body, buttons }), downloadText: (t, name) => { saved[name] = t; }, downloadBytes: (t, name) => { saved[name] = t; } };
  const box = { WL, console, WaterLiteSolver: WATER ? src('engine/water/hydraulics.js') : undefined }; box.self = box;
  vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', APP, file), 'utf8'), box);
  return { WL, saved, shown };
};
const bytes = (text) => ({ name: 'pipes.csv', arrayBuffer: async () => new Uint8Array(Buffer.from(text)).buffer });

both['the lists of the comparison are saved in English'] = async () => {
  S.lang = 'hi';
  const t = require('./mock_town.js')[APP]({ w: 8, h: 6, pop: 6000, seed: 3, noDesign: true }), ui = screen('ui/modals/compare_modal.js'), copy = JSON.parse(JSON.stringify(t.net));
  copy.nodes[3].label = 'J-new'; copy.nodes[9].elevation += 3; copy.links[5].length += 60; copy.links[7].diameter = 315; copy.links.pop();
  assert(ui.WL.CompareUI.offerRevision(copy, {}), 'the drawing is one of the same town');
  const pipes = t.net.links.filter((l) => l.type === 'pipe').slice(0, 20), name = new Map(t.net.nodes.map((n) => [n.id, n.label]));
  await ui.WL.CompareUI.openTable(bytes(['Pipe,From,To,Length,Dia'].concat(pipes.map((l, i) => [l.label, name.get(l.from), name.get(l.to), l.length + (i === 2 ? 70 : 0), i === 4 ? 400 : l.diameter].join(','))).join('\n')));
  assert.strictEqual(ui.shown.length, 2);
  ui.shown.forEach((x) => { assert(HINDI.test(x.title) && HINDI.test(x.body), 'the screen is in Hindi'); x.buttons.find((b) => /CSV/.test(b.label)).onClick(); });
  assert.deepStrictEqual(Object.keys(ui.saved), ['mock-changes.csv', 'mock-table-check.csv']);
  assert(/"Length changed"/.test(ui.saved['mock-changes.csv']) && /"Only in the network"/.test(ui.saved['mock-table-check.csv']));
  assert.deepStrictEqual(hindiIn(ui.saved), {});
};
both['every map, table and workbook is in English while the app is in Hindi'] = () => {
  S.lang = 'hi';
  const t = require('./mock_town.js')[APP]({ w: 10, h: 8, pop: 9000, seed: 4 }), st = t.st, opt = { zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt }, files = {};
  const Pdf = src('io/pdf_writer.js'), Dxf = src('io/dxf_writer.js'), Kml = src('io/kml_io.js'), Bridge = src('io/universal_bridge.js'), Tables = src('ui/drawer_tables.js'), Wards = src('engine/common/town_wards.js');
  files['plan.dxf'] = Dxf.exportPlanDXF(t.net, t.design.results, opt);
  files['map.pdf'] = Pdf.exportGeoPDF(t.net, t.design.results, Object.assign({ title: st.projectName }, opt));
  files['map.kml'] = Kml.exportKML(t.net, t.design.results, st.zoning, { sewerSelectedOpt: st.sewerSelectedOpt });
  ['nodes', 'links', 'alerts'].forEach((k) => { const r = Tables.buildCsvRows(st, k, {}); files[`${k}.csv`] = `${typeof r === 'string' ? r : JSON.stringify(r)}${' '.repeat(50)}`; });
  files['wards.xlsx'] = Wards.buildXlsx({ name: 'Mock', wards: st.population.wards, rows: st.population.wards });
  const drawn = { nodes: t.net.nodes, links: t.net.links };
  if (!WATER) {
    files['swmm.inp'] = Bridge.exportSwmmInpJS(drawn, 0);
    files['dpr.xlsx'] = t.Dpr.buildSewerDprXlsx(t.Dpr.computeSewerDpr(t.net, t.design, null, st.sor, st.projectName));
  } else {
    const Intze = src('engine/intze/intze.js'), Sheets = src('engine/intze/intze_drawings.js'), Full = src('engine/water/dpr_full.js'), Short = src('engine/water/dpr_water.js'), Rates = src('engine/water/rate_list.js'), Hand = src('engine/water/hand_solution.js');
    const Epanet = src('io/epanet_io.js'), Tabs = screen('ui/tabs/tabs_5_8.js').WL.Tabs58;
    files['net.inp'] = Epanet.exportToEPANET(t.net, State.defaultDrawOffPattern(), st.waterCriteria.ohtFillHours);
    files['studio.inp'] = Bridge.exportEpanetInpJS(drawn, 0);
    files['short.xlsx'] = Short.buildWaterDprXlsx(Short.computeWaterDpr(t.net, st.population.lastForecast, st.zoning, st.sor, st.projectName, State.waterDesignState()));
    files['rates-short.xlsx'] = Rates.buildShort(st.sor, []);
    files['hand.html'] = Hand.html(Hand.solve(t.net, Hand.supplies(t.net, t.design.results)[0], t.design.results, t.design.peakFactor), { project: 'Mock', stage: 'demand after 30 years', minP: 17, allPass: true });
    const cap = t.Zoning.capacityStatement(t.net, st.zoning, t.net.nodes.find((n) => n.type === 'tank'));
    files['capacity.html'] = Tabs.capacityHtml(cap, false); assert(HINDI.test(Tabs.capacityHtml(cap, true)), 'the screen is in Hindi');
    // A tank with next to every fault there is
    const tank = Intze.designIntzeTank({ tankName: 'T-1', capacityKl: 9000, stagingM: 45, sbcKpa: 45, windSpeedMs: 70, seismicZone: 'V', freeboardM: 0.3 });
    assert(tank.warnings.length >= 6 && tank.warnings.every((w) => HINDI.test(w.hi) && w.en && !HINDI.test(w.en) && !/undefined|NaN/.test(w.hi + w.en)), JSON.stringify(tank.warnings));
    files['tank.html'] = Intze.buildCalcReportHtml(tank); files['tank-bbs.xlsx'] = Intze.buildIntzeBbsXlsx(tank); files['tank.dxf'] = Sheets.exportIntze4SheetDXF(tank);
    assert(files['tank.html'].includes(tank.warnings[0].en.split(':')[0]), 'the report tells them');
    const job = path.join(tmp, 'town.json'), dpr = path.join(tmp, 'dpr.xlsx'), list = path.join(tmp, 'rates.xlsx'), built = Full.build(st, State.waterDesignState());
    fs.writeFileSync(job, JSON.stringify(built)); fs.writeFileSync(`${job}2`, JSON.stringify({ rows: Rates.rows(st.sor, []), project: built }));
    [[job, dpr], [`${job}2`, list, '--rates']].forEach((a) => { const r = cp.spawnSync(process.env.PYTHON || 'python', ['-m', 'universal_extractor.cli', 'dpr'].concat(a), { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }), maxBuffer: 1 << 26 }); assert(/"ok": true/.test(r.stdout), r.stdout + r.stderr); });
    files['dpr.xlsx'] = fs.readFileSync(dpr); files['rates.xlsx'] = fs.readFileSync(list);
  }
  assert.deepStrictEqual(hindiIn(files), {});
};

both['a network file made from a drawing says what it lacks, and is called certified nowhere'] = () => {
  const Bridge = src('io/universal_bridge.js'), node = (id, o) => Object.assign({ id, label: id, type: 'junction', x: 0, y: 0, component: 1, gl: 100, _rawGl: 100, il: 98, depth: 2 }, o), link = (id, from, to, o) => Object.assign({ id, label: id, from, to, length: 50, diameter: 150, _rawDia: 150, component: 1 }, o);
  const net = (o) => Object.assign({ certification: { grade: 'REVIEW\nB' }, nodes: [node('A'), node('B', { gl: null, _rawGl: null, il: null, depth: null }), node('C')], links: [link('P', 'A', 'B'), link('Q', 'B', 'C', { _rawDia: null })] }, o);
  const drawn = (nodes, links, grade) => ({ sourceFile: 'mock.pdf', certification: { grade }, smartDefaultGl: 100, nodes: nodes.map((n) => ({ id: n.id, label: n.label, type: n.type, gl: n.gl, il: n.il, depth: n.depth, x: 0, y: 0 })), links: links.map((l) => ({ id: l.id, label: l.id, u: nodes.findIndex((n) => n.id === l.from), v: nodes.findIndex((n) => n.id === l.to), length_m: 50, dia_mm: l._rawDia })) });
  const plain = net(), whole = net({ nodes: [node('A'), node('S', WATER ? { type: 'tank' } : { type: 'outfall', domainType: 'outfall' })], links: [link('P', 'A', 'S')] });
  const js = (x) => (WATER ? Bridge.exportEpanetInpJS(x, 0) : Bridge.exportSwmmInpJS(x, 0));
  const read = python(`import json,sys
from universal_extractor import exporters as e
print(json.dumps([getattr(e,sys.argv[1])(x) for x in json.loads(sys.argv[2])]))`, WATER ? 'export_epanet_inp' : 'export_swmm_inp', JSON.stringify([plain, whole].map((x) => drawn(x.nodes, x.links, x.certification.grade))));
  [[js(plain), js(whole)], read].forEach(([a, b]) => {
    const head = (t) => t.slice(0, t.indexOf('\n\n')).split('\n');
    [a, b].forEach((t) => assert(!/certified/i.test(t) && head(t)[0] === '[TITLE]' && /NOT A FINISHED MODEL/.test(head(t)[2]) && head(t)[3].startsWith('; Reading of the drawing: REVIEW B') && head(t).slice(3).every((l) => l[0] === ';') && !HINDI.test(t), t.slice(0, 400)));
    assert((WATER ? /No tank or reservoir/ : /No outfall/).test(a) && !(WATER ? /No tank or reservoir/ : /No outfall/).test(b), 'the source');
    assert((WATER ? /demands are zero/ : /No inflow/).test(a) && (WATER ? /Ground levels of 1 of 3/ : /Invert levels of 1 of 3/).test(a) && /Pipe diameters of 1 of 2/.test(a) && !/ not read/.test(b), a.slice(0, 500));
  });
  Bridge.inpNotes(plain, 0).forEach((n) => assert(HINDI.test(n.hi) && !HINDI.test(n.en)));
  if (WATER) { const back = src('io/epanet_io.js').parseEPANET(read[1], 'x'); assert(back.ok && back.network.nodes.length === 2, 'the notes do not stop the file from being read'); }
};
water['the short estimate adds up: the book, the screen and the tanks of the zones'] = () => {
  const Short = src('engine/water/dpr_water.js'), Xlsx = src('io/xlsx_builder.js');
  const sheetsOf = (dpr) => { const real = Xlsx.buildWorkbook; let got; Xlsx.buildWorkbook = (x) => { got = x; return real(x); }; try { Short.buildWaterDprXlsx(dpr); } finally { Xlsx.buildWorkbook = real; } return got; };
  const at = (sheets, name, row, col) => { const r = sheets.find((x) => x.name === name).rows[row - 1], c = (r.cells || r)[col]; return c && typeof c === 'object' ? c.v : c; };
  [[9000, 1], [36000, 2], [80000, 3]].forEach(([pop, seed]) => [null, 30, 50].forEach((more) => {
    const t = require('./mock_town.js').water({ w: 8 + 2 * seed, h: 8, pop, seed }), st = t.st, tank = t.net.nodes.find((n) => n.type === 'tank');
    if (more) Object.assign(tank, { isExisting: false, ohtCapKl: st.zoning.zones.reduce((q, z) => q + z.ohtKl, 0) + more, zone: more === 50 ? 'elsewhere' : tank.zone });
    const dpr = Short.computeWaterDpr(t.net, st.population.lastForecast, st.zoning, Object.assign({}, st.sor, { ohtRatePerKl: 24513.37 }), 'Mock', 'current'), sheets = sheetsOf(dpr), t2 = sheets.find((x) => x.name === 'T2_Zones_OHT_CWR').rows, c = dpr.costs, what = `${pop} ${more}`;
    assert.strictEqual(at(sheets, 'Abstract_Summary', 16, 3), c.grandTotalInr, `${what}: total`);
    assert.strictEqual(at(sheets, 'Abstract_Summary', 9, 4), c.formJ ? c.formJ.civilLakhs : dpr.formJ.civilLakhs, `${what}: civil works`);
    assert.strictEqual(at(sheets, 'T2_Zones_OHT_CWR', t2.length, 6), dpr.totalOhtKl, `${what}: tanks`);
    const e = (row) => [5, 6, 7].reduce((q, k) => q + at(sheets, 'Form_J_Salient', row, k), 0); assert(Math.abs(e(23) - at(sheets, 'Form_J_Salient', 23, 4)) < 0.2, `${what}: the shares`);
  }));
  const work = (f) => Short.settleFormulas([{ name: 'A', rows: [[2, { f }, 1.005, '', 'x'], [3, 4]] }, { name: 'B 1', rows: [{ style: 1, cells: [7] }] }])[0].rows[0][1].v;
  assert.deepStrictEqual(['ROUND(C1,2)', 'ROUND(-2.5,0)', 'SUM(A1:A2)*2-1', "'B 1'!$A$1/2", 'MAX(0,MIN(A1-5,9))', 'ROUND((A1+A2)*1.5,0)', 'SUM(D1:E1)+D1', '2-3-4'].map(work), [1.01, -3, 9, 3.5, 0, 8, 0, -5]);
  assert.throws(() => work('B1+1'), /circle/); assert.throws(() => work('IF(A1,1,2)'));
};
sewer['the estimate book holds what its formulas give'] = () => {
  const D = src('engine/sewer/dpr_sewer.js'), Xlsx = src('io/xlsx_builder.js'), cells = (r) => r.cells || r;
  [1, 2, 4, 6].forEach((seed) => {
    const t = require('./mock_town.js').sewer({ w: 8 + 2 * seed, h: 8, pop: 7000 * seed * seed, seed }), dpr = D.computeSewerDpr(t.net, t.design, null, t.st.sor, 'Mock'), real = Xlsx.buildWorkbook;
    let got; Xlsx.buildWorkbook = (x) => { got = x; return real(x); }; try { D.buildSewerDprXlsx(dpr); } finally { Xlsx.buildWorkbook = real; }
    const rows = (n) => got.find((x) => x.name === n).rows, v = (c) => (c && typeof c === 'object' ? c.v : c), last = cells(rows('Abstract_Summary').find((r) => /^GRAND TOTAL/.test(cells(r)[1])));
    assert.strictEqual(v(last[3]), dpr.costs.grandTotalInr, `${seed}: total`);
    // The shares of the capital add up from the rounded rows above them
    const J = (r) => [5, 6, 7].map((k) => v(cells(rows('Form_J_Sewer')[r - 1])[k]) || 0), want = J(8).map((x, k) => Math.round((x + J(9)[k] + J(10)[k]) * 100) / 100);
    assert.deepStrictEqual(J(15).slice(0, 1), want.slice(0, 1), `${seed}: share`);
  });
};
sewer['the SWMM file of a drawing runs: it has an end, and one pipe into every outfall'] = () => {
  const Bridge = src('io/universal_bridge.js'), O = { type: 'outfall', domainType: 'outfall' };
  const N = (id, o) => Object.assign({ id, label: id, type: 'junction', x: 1, y: 2, component: 1, gl: 100, il: 98, depth: 2 }, o), L = (id, from, to, o) => Object.assign({ id, label: id, from, to, length: 50, diameter: 200, component: 1, pts: [{ x: 0, y: 0 }, { x: 1, y: 5 }, { x: 2, y: 9 }, { x: 3, y: 0 }] }, o);
  const nets = { one: [[N('A'), N('O', O)], [L('P', 'A', 'O')]], away: [[N('A'), N('O', O)], [L('P', 'O', 'A')]], many: [[N('A'), N('B'), N('O', O), N('O_OUT', O)], [L('P', 'A', 'O'), L('Q', 'O', 'B', { diameter: 400 }), L('O_OUT', 'A', 'O_OUT')]], two: [[N('O1', O), N('O2', O)], [L('P', 'O1', 'O2')]], loose: [[N('A'), N('O', O), N('Z', O)], [L('P', 'A', 'O')]] };
  const canon = ([nodes, links]) => ({ certification: { grade: 'X' }, nodes: nodes.map((n) => ({ id: n.id, label: n.label, type: n.type, gl: n.gl, il: n.il, depth: n.depth, x: n.x, y: n.y })), links: links.map((l) => ({ id: l.id, label: l.label, u: nodes.findIndex((n) => n.id === l.from), v: nodes.findIndex((n) => n.id === l.to), length_m: l.length, dia_mm: l.diameter, pts: l.pts.map((p) => [p.x, p.y]) })) });
  const read = python(`import json,sys
from universal_extractor import exporters as e
print(json.dumps([e.export_swmm_inp(x) for x in json.loads(sys.argv[1])]))`, JSON.stringify(Object.values(nets).map(canon)));
  const part = (t, name) => { const i = t.indexOf(`[${name}]`), j = t.indexOf('\n[', i); return t.slice(i, j < 0 ? undefined : j).split('\n').slice(1).filter((l) => l.trim() && l[0] !== ';').map((l) => l.trim().split(/\s+/)); };
  Object.entries(nets).forEach(([name, [nodes, links]], k) => [Bridge.exportSwmmInpJS({ nodes, links, certification: {} }, 0), read[k]].forEach((t, from) => {
    const what = `${name} ${from ? 'reader' : 'app'}`, out = part(t, 'OUTFALLS').map((r) => r[0]), pipes = part(t, 'CONDUITS'), all = out.concat(part(t, 'JUNCTIONS').map((r) => r[0])), opt = Object.fromEntries(part(t, 'OPTIONS'));
    assert(opt.END_TIME === '06:00:00' && opt.START_DATE === opt.END_DATE, `${what}: times`);
    assert(new Set(all).size === all.length && new Set(pipes.map((p) => p[0])).size === pipes.length && pipes.length === part(t, 'XSECTIONS').length && all.length === part(t, 'COORDINATES').length, `${what}: names`);
    out.forEach((o) => assert(!pipes.some((p) => p[1] === o) && pipes.filter((p) => p[2] === o).length <= 1, `${what}: ${o}`));
    assert.strictEqual(/several pipes meet/.test(t), ['many', 'two'].includes(name), what); assert.strictEqual(pipes.length, links.length + (['many', 'two'].includes(name) ? 1 : 0), what);
    if (name === 'away') assert.deepStrictEqual([pipes[0].slice(1, 3).join(), part(t, 'VERTICES').map((r) => Number(r[1])).join()], ['A,O', '2,1'], `${what}: turned with its bends`);
    if (name === 'many') assert.deepStrictEqual([part(t, 'XSECTIONS').find((r) => r[0] === 'O_OUT_2').slice(1, 3).join(), out.join()], ['CIRCULAR,0.4000', 'O_OUT_2,O_OUT'], what);
  }));
};
water['the total length of a bar is rounded as its formula in Excel rounds it'] = () => {
  const Intze = src('engine/intze/intze.js'); let ties = 0;
  [250, 500, 900, 1500, 2200].forEach((capacityKl) => [12, 16, 20].forEach((stagingM) => Intze.designIntzeTank({ tankName: 'T', capacityKl, stagingM }).bbs.forEach((b) => {
    const cm = b.nos * Math.round(b.cutLenM * 100), want = Math.floor((cm + 5) / 10) / 10; if (cm % 10 === 5) ties++;
    assert.strictEqual(b.totalLenM, want, `${capacityKl} KL, ${b.mark}: ${b.nos} × ${b.cutLenM}`);
    assert.strictEqual(b.weightKg, Math.round((want * b.barDiaMm * b.barDiaMm) / 162.2), b.mark);
  })));
  assert(ties > 20, `the case is one: ${ties}`);
};

if (WATER) {
  const Sim = src('engine/water/simulate.js'), Design = src('engine/water/design.js'), Hand = src('engine/water/hand_solution.js'), Full = src('engine/water/dpr_full.js'), Town = require('./mock_town.js');
  const lim = { minP: 17, maxP: 28 };
  const J = (id, demand = 0, elevation = 100) => ({ id, label: id, type: 'junction', x: 0, y: 0, elevation, demand }), P = (id, from, to, o) => Object.assign({ id, label: id, type: 'pipe', from, to, length: 100, diameter: 200, material: 'DI', roughness: 140, status: 'open' }, o);
  const T = (o) => Object.assign({ id: 'T', label: 'T', type: 'tank', x: 0, y: 0, elevation: 124.4, groundGl: 100, stagingM: 24.4, diameter: 6, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, isExisting: true }, o);
  const eps = (net, o) => Sim.runSimulation(net, Object.assign({ mode: 'eps', epsHours: 48, peakFactor: 2.5, fillHours: '5-12, 13-22', pattern: State.defaultDrawOffPattern() }, o));

  // ---------------------------------------------------------------- pressures
  water['the simulation tells the hours above the highest pressure, and still passes'] = () => {
    const run = eps({ settings: { minorLossPct: 10 }, nodes: [T(), J('A', 2)], links: [P('P', 'T', 'A')] }), v = Sim.verdict(run, lim);
    const over = run.steps.filter((s) => s.res.nodeResults.A.pressure > 28.005), top = Math.max(...over.map((s) => s.res.nodeResults.A.pressure));
    assert(over.length > 0 && run.loadCases.every((c) => c.maxP <= 28), 'the case is one: only hours of the day are above');
    assert(v.pass && !v.reasons.length && v.warnings.length === 1, JSON.stringify(v));
    ['hi', 'en'].forEach((k) => { const t = v.warnings[0][k]; assert(t.includes(top.toFixed(2)) && t.includes('28 m') && new RegExp(`\\b${over.length}\\b`).test(t) && /\bA\b/.test(t) && t.includes(`${String(over.find((s) => s.res.nodeResults.A.pressure === top).hour24).padStart(2, '0')}:00`), t); });
    // Within the limits nothing is told
    const calm = Sim.verdict(eps({ settings: {}, nodes: [T({ elevation: 122 }), J('A', 2)], links: [P('P', 'T', 'A')] }), lim);
    assert(calm.pass && !calm.warnings.length, JSON.stringify(calm));
  };
  water['a junction is marked low or high only outside the limits'] = () => {
    const side = (p, fire) => Sim.pressureSide(p, lim, fire);
    assert.deepStrictEqual([16.99, 17, 21.03, 28, 28.66, 40].map((p) => side(p)), ['low', '', '', '', 'high', 'high']);
    assert.deepStrictEqual([-0.5, 5, 21, 29].map((p) => side(p, true)), ['low', '', '', 'high'], 'with fire water only zero counts');
    assert.strictEqual(Sim.pressureSide(21.03, { minP: 22, maxP: 28 }), 'low', 'the limits are those of the project');
    const run = eps({ settings: { minorLossPct: 10 }, nodes: [T(), J('A', 2), J('B', 0, 105)], links: [P('P', 'T', 'A'), P('Q', 'A', 'B')] }), spots = Sim.overPressureSpots(run, lim);
    assert.deepStrictEqual(spots.map((x) => x.id), ['A'], 'B lies higher and is within');
    assert(Sim.verdict(run, lim).warnings[0].en.includes(`${spots[0].pressure.toFixed(2)} m`), 'the same highest pressure as in the verdict');
    assert.deepStrictEqual(Sim.overPressureSpots(run, { minP: 17, maxP: 60 }), []);
    ['hi', 'en'].forEach((k) => { const t = src('engine/common/layout.js').describeProblemAdvice({ kind: 'high_pressure', label: 'A', pressure: 28.66, maxPressureM: 28 }, k); assert(t.severity === 'warn' && t.problemText.includes('28.66 m') && t.problemText.includes('28 m') && t.fixText); });
  };
  water['a velocity outside the limits is told, by one rule on the map, in the table, the CSV and the simulation'] = () => {
    const V = src('engine/water/hydraulics.js'), pipe = (diameter, o) => Object.assign({ type: 'pipe', diameter, status: 'open' }, o), side = (v, l, on = true) => V.velocitySide(l, v, on, V.velocityLimits(null));
    assert.deepStrictEqual([side(3.01, pipe(200)), side(3, pipe(200)), side(0.3, pipe(200)), side(0.298, pipe(200)), side(0.29, pipe(200)), side(0.1, pipe(110)), side(4, pipe(90))], ['high', '', '', '', 'low', '', 'high']);
    assert.deepStrictEqual([side(0, pipe(200, { status: 'closed' })), side(0, pipe(200), false), side(0, { type: 'pump' }), side(9, { type: 'valve', diameter: 200 })], ['', '', '', '']);
    assert.deepStrictEqual([{ maxVelocityMs: 2 }, { minVelocityMs: 0.6, maxVelocityMs: 0 }, {}, null].map((c) => Object.values(V.velocityLimits(c))), [[0.3, 2], [0.6, 3], [0.3, 3], [0.3, 3]]);
    assert.strictEqual(V.velocitySide(pipe(200), 0.5, true, { min: 0.6, max: 3 }), 'low');
    // In a project file: kept, left empty, out of range, and the least above the greatest
    const C = src('io/import_check.js'), model = { minVelocityMs: 0, maxVelocityMs: 0 }, read = (given) => { const fitted = Object.assign({}, given), n = C.settings(model, given, fitted).length; return [fitted.minVelocityMs, fitted.maxVelocityMs, n]; };
    assert.deepStrictEqual([read({ minVelocityMs: 0.5, maxVelocityMs: 2 }), read({}), read({ maxVelocityMs: 99 }), read({ minVelocityMs: 4 })], [[0.5, 2, 0], [undefined, undefined, 0], [undefined, 0, 1], [0, 0, 1]]);
    const net = { settings: {}, nodes: [T(), J('A', 4), J('B', 2), J('C', 0.01)], links: [P('F', 'T', 'A', { diameter: 90, length: 10 }), P('N', 'A', 'B', { diameter: 110, length: 10 }), P('S', 'A', 'C', { diameter: 300 })] };
    const run = eps(net), spots = Sim.velocitySpots(run, { min: 0.3, max: 1 }), v = Sim.verdict(run, Object.assign({ maxV: 1 }, lim, { minP: 1 })), told = v.warnings.filter((w) => w.velocity);
    const fastest = Math.max(...run.steps.map((s) => s.res.linkResults.F.velocity));
    assert.strictEqual(spots.high[0].id, 'F'); assert(Math.abs(spots.high[0].velocity - fastest) < 1e-9); assert.deepStrictEqual(spots.low.map((x) => x.id), ['S']);
    assert(told.length && told.some((w) => w.en.includes(`${fastest.toFixed(2)} m/s`) && w.en.includes('1 m/s') && w.hi.includes('पाइप F')), JSON.stringify(v));
    assert(!Sim.verdict(run, Object.assign({}, lim, { minP: 1, maxV: 50 })).warnings.some((w) => w.velocity));
    ['high_velocity', 'low_velocity'].forEach((kind) => ['hi', 'en'].forEach((k) => { const t = src('engine/common/layout.js').describeProblemAdvice({ kind, label: 'F', velocity: 3.4, limitMs: 3 }, k); assert(t.problemText.includes('3.40 m/s') && t.fixText); }));
    // The table and its CSV follow the limit of the project; closed and dry pipes are not "low"
    const { WL } = screen('ui/drawer_tables.js'), build = Object.values(WL).map((x) => x && x.buildCsvRows).find(Boolean);
    const links = [['a', 2.5, true, 'open'], ['b', 0.1, true, 'open'], ['c', 0, false, 'closed'], ['d', 0, false, 'open'], ['e', 1, true, 'open']].map(([id, , , status]) => P(id, 'T', 'A', { status })), lr = { a: [2.5, true], b: [0.1, true], c: [0, false], d: [0, false], e: [1, true] };
    const st = { network: { nodes: [], links }, waterCriteria: { maxVelocityMs: 2 }, results: { linkResults: Object.fromEntries(Object.entries(lr).map(([k, [velocity, active]]) => [k, { velocity, active, flowLps: 1, headloss: 1 }])) } };
    const status = (o) => Array.from(build(st, 'links', o).slice(1), (r) => `${r[0]}:${r[r.length - 1]}`); // an array of this side
    assert.deepStrictEqual(status(), ['a:High Velocity', 'b:Low Velocity', 'c:Closed', 'd:No Water', 'e:OK']);
    assert.deepStrictEqual(status({ onlyFail: true }), ['a:High Velocity', 'b:Low Velocity', 'd:No Water']);
  };
  water['the lists hold only what is outside the limits, each at its own hour, and all of it'] = () => {
    const net = (levels) => ({ settings: { minorLossPct: 10, minPressure: 12, maxVelocity: 2.5 }, nodes: [T()].concat(levels.map((z, i) => J(`J${i}`, 1, z))), links: levels.map((z, i) => P(`P${i}`, 'T', `J${i}`, { length: 10 })) });
    const top = eps(net([100])), head = top.steps[0].res.nodeResults.T.head, mixed = eps(net([head - 10, head - 22, head - 23, head - 40])), low = Sim.lowPressureSpots(mixed, lim);
    assert.deepStrictEqual(low.below.map((x) => x.id), ['J0'], 'one is low, and only that one is listed');
    assert.strictEqual(low.lowest.length, 4);
    assert(Sim.lowPressureSpots(mixed, { minP: 1, maxP: 60 }).below.length === 0);
    assert.strictEqual(Sim.lowPressureSpots(eps(net(Array(8).fill(head - 9))), lim).below.length, 8, 'none left out after five');
    // The hour told is the one in which it is so, also on the second day
    const long = Sim.runSimulation(net([head - 10, head - 40]), { mode: 'eps', epsHours: 48, pattern: State.defaultDrawOffPattern(), peakFactor: 2.5, stageScale: 1 });
    const spots = [[Sim.lowPressureSpots(long, lim).below[0], 'nodeResults', 'pressure'], [Sim.velocitySpots(long, { min: 9, max: 10 }).low[0], 'linkResults', 'velocity']].concat([[Sim.overPressureSpots(long, lim)[0], 'nodeResults', 'pressure']].filter(([w]) => !w.within));
    spots.forEach(([w, part, what]) => { assert(Math.abs(long.steps[w.step].res[part][w.id][what] - w[what]) < 1e-9); assert.strictEqual(w.hour24, w.step % 24); });
    // Fire water: only zero counts in its hour
    const fire = Object.assign({}, mixed, { steps: mixed.steps.map((s) => Object.assign({}, s, { fire: true })) });
    assert.strictEqual(Sim.lowPressureSpots(fire, lim).below.length, 0);
    // The solver warns by the limits of the project, not by the 12 m of an old file
    const run = (criteria) => Sim.runSimulation(net([head - 15]), { mode: 'eps', epsHours: 24, pattern: State.defaultDrawOffPattern(), peakFactor: 2.5, stageScale: 1, criteria });
    assert.deepStrictEqual([{ minPressureM: 17 }, { minPressureM: 12 }].map((c) => run(c).steps[3].res.nodeResults.J0.status), ['low', 'ok']);
  };
  water['the CSV says what its figures belong to, and has the least and the greatest of the day'] = () => {
    const net = { settings: { minorLossPct: 10 }, nodes: [T(), J('A', 4), J('B', 2)], links: [P('F', 'T', 'A'), P('G', 'A', 'B'), P('C', 'T', 'B', { status: 'closed' })] }, run = eps(net), range = Sim.dayRange(run);
    const { WL } = screen('ui/drawer_tables.js'), build = Object.values(WL).map((x) => x && x.buildCsvRows).find(Boolean), st = { network: net, waterCriteria: {}, results: run.steps[5].res };
    const table = (tab, o) => { const [head, ...rows] = build(st, tab, o); return Object.fromEntries(Array.from(rows, (r) => { assert.strictEqual(r.length, head.length); return [r[0], Object.fromEntries(Array.from(head, (h, i) => [h, r[i]]))]; })); };
    const o = { at: Sim.timeOf(run, run.steps[5]), range }, nodes = table('nodes', o), links = table('links', o);
    const day = (part, id, what) => run.steps.map((s) => s.res[part][id][what]), p = day('nodeResults', 'B', 'pressure'), v = day('linkResults', 'F', 'velocity');
    assert.deepStrictEqual([nodes.B.Values_At, nodes.B.Pressure_m, nodes.B.Min_Pressure_m], ['05:00', p[5].toFixed(2), Math.min(...p).toFixed(2)]);
    assert(Number(nodes.B.Max_Pressure_m) >= Number(Math.max(...p).toFixed(2)));
    const same = (a, b) => assert(Math.abs(a - b) < 1e-5, `${a} ${b}`); // the second day repeats the first: the first of equal hours is told
    same(Math.min(...p), p[Number(nodes.B.Min_At.slice(0, 2))]);
    assert.deepStrictEqual([links.F.Max_Vel_ms, links.F.Min_Vel_ms], [Math.max(...v).toFixed(3), Math.min(...v).toFixed(3)]);
    same(Math.max(...v), v[Number(links.F.Max_At.slice(0, 2))]); assert.strictEqual(links.F.Max_At, '07:00');
    assert.deepStrictEqual([nodes.T.Min_Pressure_m, links.C.Max_Vel_ms], ['', ''], 'a tank and a closed pipe have none');
    assert(!('Min_At' in table('nodes', { at: 'design peak x2.5' }).B) && table('nodes', { at: 'design peak x2.5' }).B.Values_At === 'design peak x2.5');
    assert.strictEqual(Sim.timeOf({ mode: 'eps' }, { hour: 30, hour24: 6, fire: true }), 'day 2, 06:00 (fire water)');
  };
  water['the map, the tables and the lists judge a pressure alike, and a tank is no failing row'] = () => {
    const V = src('engine/water/hydraulics.js'), Map = src('ui/canvas/renderer.js'), { WL } = screen('ui/drawer_tables.js'), build = Object.values(WL).map((x) => x && x.buildCsvRows).find(Boolean), was = State.store.waterCriteria, WL0 = globalThis.WL = globalThis.WL || {}, state0 = WL0.State;
    WL0.State = State;
    const crit = State.store.waterCriteria = Object.assign({}, was, { minPressureM: 17, maxPressureM: 28 }), node = { id: 'j', label: 'j', type: 'junction' };
    const word = { '#f59e0b': 'low', '#9333ea': 'high', '#16a34a': '' }, csv = { 'Low Pressure': 'low', 'High Pressure': 'high', OK: '' };
    try {
      [16.99, 17 - 5e-7, 17, 21, 28, 28.004149, 28.006, 34].forEach((pressure) => {
        const nr = { pressure, connected: true, head: 100 }, st = { network: { nodes: [node], links: [] }, waterCriteria: crit, results: { nodeResults: { j: nr } } }, rows = build(st, 'nodes', {});
        const said = [Sim.pressureSide(pressure, lim), word[Map.nodeColorFor(node, nr, 'design')], csv[rows[1][rows[1].length - 1]], build(st, 'nodes', { onlyFail: true }).length > 1 ? V.pressureSide(pressure, lim) || 'listed' : ''];
        assert(said.every((x) => x === said[0]), `${pressure}: ${said}`);
      });
    } finally { State.store.waterCriteria = was; WL0.State = state0; }
    const st = { network: { nodes: [{ id: 't', label: 't', type: 'tank' }, node, Object.assign({}, node, { id: 'k', label: 'k' })], links: [] }, waterCriteria: crit, results: { nodeResults: { t: { pressure: 3.48, connected: true }, j: { pressure: 20, connected: true }, k: { pressure: null, connected: false } } } };
    assert.deepStrictEqual(Array.from(build(st, 'nodes', { onlyFail: true }).slice(1), (r) => r[0]), ['k'], 'not the tank; a junction without water is');
  };
  water['up to 5 m above the highest pressure is a warning, more fails; the least pressure has no margin'] = () => {
    const c = (minP, maxP) => Sim.verdict({ loadCases: [{ name: 'Night (Min Hr)', ok: true, minP, maxP, res: {} }] }, lim);
    assert(c(17, 28).pass && !c(17, 28).warnings.length);
    [28.3, 33].forEach((p) => assert(c(20, p).pass && c(20, p).warnings.length === 1 && !c(20, p).reasons.length, `${p} m`));
    assert(!c(20, 33.1).pass && !c(20, 33.1).warnings.length && /33\.1 m/.test(c(20, 33.1).reasons[0].en));
    assert(!c(16.8, 25).pass && !c(16.8, 28.3).pass);
    // The design judges alike, and its sizes and heights do not rest on it
    const town = (elevation) => ({ settings: {}, nodes: [T({ elevation, stagingM: elevation - 100, diameter: 12 }), J('A', 4), J('B', 4)], links: [P('P', 'T', 'A'), P('Q', 'A', 'B')] });
    const d = (elevation) => { const x = Design.runWaterDesign(town(elevation), State.defaultWaterCriteria(), null); return Object.assign(x, { top: x.checks.find((q) => q.key === 'maxP') }); };
    const ok = d(124), warn = d(127), bad = d(131);
    assert(ok.allPass && ok.top.pass && !ok.top.warn, ok.top.val);
    assert(warn.allPass && warn.top.pass && warn.top.warn && warn.top.high === 2 && warn.stages.every((g) => g.pass && g.high) && parseFloat(warn.top.val) > 28, JSON.stringify(warn.top));
    assert(!bad.allPass && !bad.top.pass && !bad.top.warn && bad.stages.every((g) => !g.pass) && parseFloat(bad.top.val) > 33, JSON.stringify(bad.top));
    const low = d(116); assert(!low.allPass && !low.checks.find((q) => q.key === 'minP').pass, 'too little pressure fails as before');
  };
  water['an hour with too little pressure fails, also when only the fire brings it about'] = () => {
    const net = { settings: {}, nodes: [T({ elevation: 122, diameter: 14 }), J('A', 3)], links: [P('P', 'T', 'A', { diameter: 110, material: 'HDPE', roughness: 145, length: 420 })] };
    assert(Sim.verdict(eps(net), lim).pass);
    const run = eps(net, { fireNodes: [{ nodeId: 'A', lps: 15 }] }), v = Sim.verdict(run, lim), hour = run.steps[run.fireHour];
    assert(run.loadCases.find((c) => /Fire/.test(c.name)).minP > 0 && hour.minPressureM < 0, `the case is one: ${run.loadCases.map((c) => c.minP)} / ${hour.minPressureM}`);
    assert(!v.pass && v.reasons.some((r) => r.en.includes(hour.minPressureM.toFixed(2)) && r.hi.includes(hour.minPressureM.toFixed(2))), JSON.stringify(v));
    // A junction that no water reaches fails too
    const shut = { settings: {}, nodes: [T({ elevation: 122, diameter: 14 }), J('A', 3), J('B', 2)], links: [P('P', 'T', 'A'), P('Q', 'A', 'B', { status: 'closed' })] }, none = Sim.verdict(eps(shut), lim);
    assert(!none.pass && none.reasons.every((r) => /1 junction\(s\) get no water/.test(r.en) && /1 जंक्शन तक पानी नहीं/.test(r.hi)), JSON.stringify(none));
    // One moment, at a load of one's own: the verdict is about what was run
    const once = Sim.runSimulation(net, { mode: 'ssa', ssaLoad: 'custom', ssaFactor: 6, peakFactor: 2.5, pattern: State.defaultDrawOffPattern() });
    assert(once.steps[0].res.summary.minPressure < 17 && !Sim.verdict(once, lim).pass);
  };
  water['the DPR of a design with a warning is no draft, and says how high the pressure goes'] = () => {
    const t = Town.water({ w: 8, h: 6, pop: 9000, seed: 5 }), tank = t.net.nodes.find((n) => n.type === 'tank');
    tank.stagingM += 6; tank.elevation += 6; t.Zoning.setTankLock(tank, 'staging', true); t.run();
    const top = t.st.design.checks.find((c) => c.key === 'maxP'), job = Full.build(t.st, t.State.waterDesignState());
    assert(top.warn && t.st.design.allPass && !Full.isDraft(job) && !job.failed.length, JSON.stringify(t.st.design.checks));
    const inp = path.join(tmp, 'high.json'), out = path.join(tmp, 'high.xlsx');
    fs.writeFileSync(inp, JSON.stringify(job));
    const r = cp.spawnSync(process.env.PYTHON || 'python', ['-m', 'universal_extractor.cli', 'dpr', inp, out], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }), maxBuffer: 1 << 26 });
    const info = JSON.parse(r.stdout.trim().split('\n').pop()), night = parseFloat(top.val).toFixed(2), full = t.st.design.fullTank;
    const said = info.notes.find((n) => n.en.includes(`${night} m`)); assert(said && said.hi.includes(night) && !/DRAFT/.test(said.en), JSON.stringify(info));
    const cells = python(`import openpyxl,json,sys
wb=openpyxl.load_workbook(sys.argv[1]); print(json.dumps([[str(c.value) for c in row if c.value is not None] for row in wb["T21 Pipe Table"].iter_rows(max_row=25)]+[[wb["Cover"].oddHeader.center.text or ""]]))`, out).map((x) => x.join(' | '));
    assert(cells.some((c) => /at night \(m\)/.test(c) && c.includes(night)) && cells.some((c) => /with the OHT full/.test(c) && c.includes(full.maxPressureM.toFixed(2))), cells.join('\n'));
    assert(!/DRAFT/.test(cells[cells.length - 1]));
  };

  // ---------------------------------------------------------------- the solution by hand
  const R = (id, head) => ({ id, label: id, type: 'reservoir', head }), pipe = (id, a, b, length = 100, o) => P(id, a, b, Object.assign({ length, diameter: 100, roughness: 130, roughnessDW: 0.1 }, o));
  const solved = (net) => { const app = Hand.peakHour(net, 1); return Hand.supplies(net, app).map((p) => Hand.solve(net, p, app, 1)); };
  water['two sources with no draw-off between them are solved by hand too'] = () => {
    const cases = {
      'a junction between': { nodes: [R('S', 125), R('U', 120), J('A'), J('B', 2)], links: [pipe('P1', 'S', 'A'), pipe('P2', 'A', 'U'), pipe('P3', 'S', 'B')] },
      'one pipe between': { nodes: [R('S', 125), R('U', 120), J('B', 2)], links: [pipe('P1', 'S', 'U'), pipe('P3', 'S', 'B')] },
      'tanks a little apart': { nodes: [T({ id: 'S', label: 'S', elevation: 120 }), T({ id: 'U', label: 'U', elevation: 120.9 }), J('B', 2)], links: [pipe('P1', 'U', 'S', 800), pipe('P3', 'S', 'B')] },
      'the other formula': { settings: { formula: 'DW' }, nodes: [R('S', 125), R('U', 120), J('A'), J('B', 2)], links: [pipe('P1', 'S', 'A'), pipe('P2', 'A', 'U'), pipe('P3', 'S', 'B')] },
      'three sources': { nodes: [R('S', 125), R('U', 120), R('V', 118), J('A'), J('B', 2)], links: [pipe('P1', 'S', 'A'), pipe('P2', 'A', 'U'), pipe('P4', 'A', 'V', 300), pipe('P3', 'S', 'B')] },
      'three sources, none with a draw-off': { nodes: [R('S', 125), R('U', 120), R('V', 118), J('A')], links: [pipe('P1', 'S', 'A'), pipe('P2', 'A', 'U'), pipe('P4', 'A', 'V', 300)] }
    };
    Object.entries(cases).forEach(([name, net]) => solved(net).forEach((s) => {
      assert(s.ok && s.worstQ < 0.02 && s.worstP < 0.01 && s.passes.length < 400, `${name}: ${s.ok} after ${s.passes.length} passes, ${s.worstQ} L/s, ${s.worstP} m`);
      // The first flows still satisfy every junction, and the sheet shows the loops from those same flows
      s.part.junctions.forEach((n) => { const sum = s.els.concat(s.outlets).reduce((a, e) => a + (e.to === n.id ? 1 : e.from === n.id ? -1 : 0) * s.assumed.get(e), 0); assert(Math.abs(sum - s.demand.get(n.id)) < 1e-9, `${name}: ${n.id}`); });
      const x = Hand.html(s, { project: 'x', minP: 17 }); assert(!/NaN|Infinity|undefined/.test(x) && !/NOT OK/.test(x) && !/ \/ 0\.00000/.test(x), name);
    }));
    const one = solved(cases['a junction between'])[0]; assert(Math.abs(one.flow.get('P1') - 11.5859) < 0.001 && Math.abs(one.H.get('A') - 122.5) < 0.001);
  };
  water['the sheet by hand: a loop in balance, the Reynolds number and a loss coefficient'] = () => {
    const text = (net) => Hand.html(solved(net)[0], { project: 'x', minP: 17 });
    const still = { nodes: [R('S', 125), J('A', 3), J('B'), J('C')], links: [pipe('P1', 'S', 'A'), pipe('P2', 'A', 'B'), pipe('P3', 'B', 'C'), pipe('P4', 'C', 'A')] };
    assert(/no correction is needed/.test(text(still)) && !/ \/ 0\.00000/.test(text(still)));
    const ring = (o, k = 0) => Object.assign({ nodes: [R('S', 125), J('A', 2), J('B', 3), J('C', 4)], links: [['P1', 'S', 'A', 100], ['P2', 'A', 'B', 150], ['P3', 'B', 'S', 180], ['P4', 'B', 'C', 110], ['P5', 'A', 'C', 90]].map(([id, a, b, L]) => pipe(id, a, b, L, { minorLoss: k })) }, o);
    const dw = text(ring({ settings: { formula: 'DW' } })); // Q in L/s: Re has it in m³/s
    assert(/Re = <span class="fr"><span class="fn">4 × Q \/ 1000<\/span>/.test(dw), dw.match(/Re = .{0,120}/)[0]);
    const cell = (x) => x.replace(/<[^>]+>/g, '').replace(/−/g, '-').trim(), k = text(ring({}, 10)), plain = text(ring({}));
    assert(/1\.852 h \/ Q</.test(plain) && !/1\.852 h \/ Q</.test(k) && /1\.852 × r × Q/.test(k) && /2 k Q/.test(k), 'the heading says what stands under it');
    const s = solved(ring({}, 10))[0], big = s.loops[0].steps.map((x, i) => [x.e, s.loops[0].first.q[i]]).find(([e, q]) => q && e.type === 'pipe');
    const want = 1.852 * big[0].r * Math.abs(big[1]) ** 0.852 + 2 * big[0].k * Math.abs(big[1]);
    assert(cell(k).includes(want.toFixed(5)), 'and the figure is that of the formula');
  };
}

// ---------------------------------------------------------------- the least pressure has no slack: a centimetre short is short, as in the design
if (WATER) {
  const Sim = src('engine/water/simulate.js'), Design = src('engine/water/design.js');
  /** One tank, one pipe that is not changed, one junction 100 m high. */
  const line = (floor, len) => State.ensureNetworkArrays({ settings: { formula: 'HW', minorLossPct: 10 },
    nodes: [{ id: 'T', label: 'T', type: 'tank', elevation: floor, groundGl: 100, stagingM: floor - 100, diameter: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, isExisting: true, x: 0, y: 0 }, { id: 'A', label: 'A', type: 'junction', elevation: 100, demand: 1, x: 100, y: 10 }],
    links: [{ id: 'P', label: 'P', type: 'pipe', from: 'T', to: 'A', diameter: 100, material: 'DI', roughness: 130, length: len, status: 'open', fixed: true }] });
  const judged = (net, o) => { const run = Sim.runSimulation(net, Object.assign({ mode: 'eps', epsHours: 24, pattern: State.earlierDrawOffPattern(), peakFactor: 2.5, stageScale: 1 }, o)); return Object.assign({ run }, Sim.verdict(run, { minP: 17, maxP: 28 })); };
  water['a peak a centimetre below the least pressure fails in the simulation as it does in the design'] = () => {
    [[116.3, false], [116.32, false], [116.35, false], [116.3575, false], [116.37, true]].forEach(([floor, good]) => {
      const sim = judged(line(floor, 100)), des = Design.runWaterDesign(line(floor, 100), State.store.waterCriteria), p = sim.run.loadCases[1].res.summary.minPressure;
      assert.strictEqual(p >= 17, good, `the example is not what it should be: ${p}`);
      assert.strictEqual(des.checks.find((c) => c.key === 'minP').pass, good, `design at ${p}`);
      assert.strictEqual(sim.pass, good, `simulation at ${p}`);
      if (!good) { const told = Number(/lowest pressure ([\d.]+) m/.exec(sim.reasons[0].en)[1]); assert(told < 17, `"${sim.reasons[0].en}" does not show what is short`); }
    });
  };
  water['a pressure just below zero while fire water is drawn fails, just above it passes'] = () => {
    [[408, true], [409, false], [410, false]].forEach(([len, good]) => {
      const sim = judged(line(119, len), { fireNodes: [{ nodeId: 'A', lps: 15 }] }), p = sim.run.steps[sim.run.fireHour].res.nodeResults.A.pressure;
      assert.strictEqual(p >= 0, good, `the example is not what it should be: ${p}`);
      assert.strictEqual(sim.pass, good, `${p} m: ${JSON.stringify(sim.reasons)}`);
      if (!good) assert(/lowest -0\.\d*[1-9]/.test(sim.reasons.map((r) => r.en).join()), sim.reasons.map((r) => r.en).join());
    });
  };
}

if (WATER) {
  water['the hourly factors are those of the CPHEEO manual, a project keeps its own, and the table reads what is typed'] = () => {
    const day = State.defaultDrawOffPattern(), sum = (a) => a.reduce((x, y) => x + y, 0), box = {};
    assert(day.length === 24 && Math.abs(sum(day) - 24) < 1e-9 && Math.max(...day) === 2.5 && day[7] === 2.5 && day[8] === 2.5 && day[18] === 2, day.join());
    assert(Math.abs(sum(State.earlierDrawOffPattern()) - 23.95) < 1e-9);
    const was = S.sim.pattern; S.sim.pattern = State.earlierDrawOffPattern();
    const kept = JSON.parse(JSON.stringify(State.projectFile())); S.sim.pattern = was;
    assert(JSON.stringify(kept).includes(JSON.stringify(State.earlierDrawOffPattern())), 'the factors of a project are in its file');
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/water/ui/modals/pattern_modal.js'), 'utf8'), { self: box });
    const { read, toDay } = box.WL.PatternUI, text = day.map(String);
    assert.deepStrictEqual(Array.from(read(text.map((t, h) => (h === 7 ? '' : t)), day).factors), day, 'an empty field is the default');
    assert.deepStrictEqual(Array.from(read(text.map((t, h) => ({ 1: '-1', 2: 'x', 3: '25', 4: '0' }[h] || t)), day).bad), [1, 2, 3]);
    assert(Math.abs(sum(Array.from(toDay(State.earlierDrawOffPattern()))) - 24) < 0.01);
  };
}

const all = Object.entries(Object.assign({}, both, WATER ? water : sewer));
(async () => {
  let failed = 0;
  for (const [name, run] of all) {
    try { await run(); console.log(`  [PASS] ${name}`); } catch (e) { failed++; console.log(`  [FAIL] ${name}\n     ${String(e.stack).split('\n').slice(0, 5).join('\n     ').slice(0, 900)}`); }
  }
  process.exit(failed ? 1 : 0);
})();
