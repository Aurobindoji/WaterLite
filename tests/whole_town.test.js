/* Whole towns and hard cases, checked against arithmetic done apart: files with slips, small and shuffled towns, limits, second runs. */
// WL_APP = water (default) or sewer, WL_PART = i/n; tests/run_all.js runs all of them.
const APP = process.env.WL_APP === 'sewer' ? 'sewer' : 'water', WATER = APP === 'water';
const assert = require('assert'), Town = require('./mock_town.js');
const src = (f) => require(`../src/${APP}/${f}`);
const State = src('core/state.js'), Pop = src('engine/common/population.js'), Kml = src('io/kml_io.js'), Layout = src('engine/common/layout.js'), UI = src('ui/utils.js'), Drawer = src('ui/drawer_tables.js'), Geo = src('core/geo.js');
const Epanet = WATER ? src('io/epanet_io.js') : null, Solver = WATER ? src('engine/water/hydraulics.js') : null, Sim = WATER ? src('engine/water/simulate.js') : null, Design = WATER ? src('engine/water/design.js') : null, Dpr = WATER ? src('engine/water/dpr_water.js') : null, Intze = WATER ? src('engine/intze/intze.js') : null;
const SewerDesign = WATER ? null : src('engine/sewer/design.js');
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what || ''}: ${a}, not ${b}`);
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/;
const both = {}, water = {}, sewer = {};

// ---- names ---------------------------------------------------------------------------------------------------------------------------
const kmlWith = (name) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>${name}</name><LineString><coordinates>83,25.3,0 83.01,25.3,0</coordinates></LineString></Placemark></Document></kml>`;
const nameIn = (kml) => { const q = Kml.parseKML(kml, null); return q.roads[0].name ?? q.roads[0].label; };
both['the names of a KML file are read as they are meant'] = () => {
  [['A &amp; B', 'A & B'], ['Ram&#39;s Road', "Ram's Road"], ['Ram&apos;s Road', "Ram's Road"], ['&quot;Main&quot;', '"Main"'], ['size &lt;5 m', 'size <5 m'], ['a &amp;lt; b', 'a &lt; b'], ['&amp;quot;x', '&quot;x'],
    ['&#2357;&#x93E;&#2352;&#x94D;&#2337;', 'वार्ड'], ['<![CDATA[Ram & Co]]>', 'Ram & Co'], ['&lt;scr<b>ipt&gt;x', '<script>x'], ['वार्ड 5', 'वार्ड 5'], ['R&D', 'R&D'], ['&#0;x &#99999999;', '&#0;x &#99999999;']]
    .forEach(([raw, want]) => assert.strictEqual(nameIn(kmlWith(raw)), want, raw));
};
both['a hidden character in a name does not spoil the KML and Excel files'] = () => {
  const bad = 'Zone\u000b5 \u0001<A & B>\uffff', t = Town[APP]({ w: 8, h: 6, pop: 6000 });
  t.net.nodes[0].label = t.net.links[0].label = t.st.projectName = bad;
  const kml = Kml.exportKML(t.net, t.design.results, t.st.zoning, {});
  assert(!NOT_XML.test(kml) && kml.includes('Zone 5  &lt;A &amp; B&gt;'), 'KML');
  const book = Buffer.from(WATER ? Dpr.buildWaterDprXlsx(Dpr.computeWaterDpr(t.net, t.pf, t.st.zoning, t.st.sor, bad, 'current')) : t.Dpr.buildSewerDprXlsx(t.Dpr.computeSewerDpr(t.net, t.design, null, t.st.sor, bad)));
  // The parts of the file, unpacked by their own headers
  const sheets = [];
  for (let at = 0; book.readUInt32LE(at) === 0x04034b50;) {
    const size = book.readUInt32LE(at + 18), start = at + 30 + book.readUInt16LE(at + 26) + book.readUInt16LE(at + 28), raw = book.subarray(start, start + size);
    sheets.push((book.readUInt16LE(at + 8) ? require('zlib').inflateRawSync(raw) : raw).toString('utf8'));
    at = start + size;
  }
  assert(sheets.length > 5 && sheets.every((x) => !NOT_XML.test(x)) && sheets.some((x) => x.includes('Zone 5')), 'Excel');
};

// ---- people and water ----------------------------------------------------------------------------------------------------------------
both['a hamlet gets the water of its people, no more'] = () => {
  const net = { nodes: Array.from({ length: 60 }, (_, i) => ({ id: `j${i}`, type: 'junction', x: (i % 10) * 50, y: Math.floor(i / 10) * 60 })), links: Array.from({ length: 59 }, (_, i) => ({ id: `p${i}`, type: 'pipe', from: `j${i}`, to: `j${i + 1}`, length: 50 })) };
  ['pipeLength', 'equal', 'thiessen'].forEach((method) => [0, 5, 30, 64, 100, 1000, 100000].forEach((people) => {
    const mld = people * 150e-6, got = Object.values(Pop.allocateNodalDemands(net, { method, totalDemandMld: mld }).demands).reduce((a, q) => a + q, 0);
    near(got, mld * 1e6 / 86400, mld * 1e6 / 86400 * 0.003 + 1e-9, `${people} people, ${method}`);
  }));
};
// The method of the nearest land (Thiessen): what falls to a junction against the land counted out square by square, apart from the app
const byLand = (net, more) => Pop.allocateNodalDemands(net, Object.assign({ method: 'thiessen', totalDemandMld: 8.64 }, more)).demands; // 100 L/s
const crooked = (n, step, seed) => { // n x n junctions, each up to 0.45 of a street away from its corner
  const rnd = Town.rng(seed), nodes = [], links = [], add = (a, b) => links.push({ id: `${a.id}_${b.id}`, type: 'pipe', from: a.id, to: b.id, length: Math.hypot(a.x - b.x, a.y - b.y) });
  for (let i = 0; i < n * n; i++) {
    nodes.push({ id: `j${i}`, type: 'junction', x: 5e5 + (i % n + 0.5 + (rnd() - 0.5) * 0.9) * step, y: 2.8e6 + (Math.floor(i / n) + 0.5 + (rnd() - 0.5) * 0.9) * step, elevation: 80 });
    if (i % n) add(nodes[i - 1], nodes[i]); if (i >= n) add(nodes[i - n], nodes[i]);
  }
  return { nodes, links };
};
both['the nearest land: even streets give even shares, two junctions in one place share theirs'] = () => {
  const net = { nodes: [], links: [] }, at = (i, j) => `n${i}_${j}`;
  for (let i = 0; i < 40; i++) for (let j = 0; j < 30; j++) {
    net.nodes.push({ id: at(i, j), type: 'junction', x: i * 60, y: j * 60 });
    if (i) net.links.push({ id: `h${i}_${j}`, type: 'pipe', from: at(i - 1, j), to: at(i, j), length: 60 });
    if (j) net.links.push({ id: `v${i}_${j}`, type: 'pipe', from: at(i, j - 1), to: at(i, j), length: 60 });
  }
  const q = Object.values(byLand(net)); near(Math.min(...q), 100 / 1200, 0.0002, 'least'); near(Math.max(...q), 100 / 1200, 0.0002, 'most');
  net.nodes.push({ id: 'twin', type: 'junction', x: 1200, y: 600 });
  const d = byLand(net); near(d.twin, 50 / 1200, 0.0002, 'the second of two in one place'); near(d.n20_10, d.twin, 1e-9, 'and the first');
};
both['the nearest land: every junction inside a town gets the land counted out square by square'] = () => {
  const side = 1200, net = crooked(24, 50, 91), d = byLand(net), land = net.nodes.map(() => 0), step = 2;
  for (let x = step / 2; x < side; x += step) for (let y = step / 2; y < side; y += step) {
    let best = 0, least = Infinity;
    for (let k = 0; k < net.nodes.length; k++) { const dx = net.nodes[k].x - 5e5 - x, dy = net.nodes[k].y - 2.8e6 - y, m = dx * dx + dy * dy; if (m < least) { least = m; best = k; } }
    land[best] += step * step;
  }
  const inner = net.nodes.map((n, k) => k).filter((k) => { const x = net.nodes[k].x - 5e5, y = net.nodes[k].y - 2.8e6; return Math.min(x, y, side - x, side - y) > 150; });
  const perM2 = inner.reduce((a, k) => a + d[net.nodes[k].id], 0) / inner.reduce((a, k) => a + land[k], 0);
  inner.forEach((k) => near(d[net.nodes[k].id], land[k] * perM2, 0.0002 + land[k] * perM2 * 0.04, `junction ${k} with ${land[k]} m²`));
  assert(inner.length > 300);
  near(Object.values(d).reduce((a, v) => a + v, 0), 100, 0.05, 'the total');
};
both['the nearest land: empty land around a town falls to nobody, a ward keeps its people'] = () => {
  // A town like an L: the hollow is not handed to the junctions beside it
  const net = { nodes: [], links: [] }, add = (id, x, y, from) => { net.nodes.push({ id, type: 'junction', x, y }); if (from) { const a = net.nodes.find((n) => n.id === from); net.links.push({ id: `${from}>${id}`, type: 'pipe', from, to: id, length: Math.hypot(a.x - x, a.y - y) }); } };
  for (let i = 0; i < 40; i++) for (let j = 0; j < (i < 8 ? 40 : 8); j++) add(`${i}_${j}`, i * 50, j * 50, j ? `${i}_${j - 1}` : i ? `${i - 1}_0` : null);
  const d = byLand(net), q = Object.values(d), mean = 100 / q.length;
  assert(Math.max(...q) < 4 * mean, `one junction takes ${(Math.max(...q) / mean).toFixed(1)} times its share`); assert(Math.min(...q) > 0.6 * mean, `one gets ${(Math.min(...q) / mean).toFixed(2)}`);
  net.wardsPoly = [{ id: 'A', name: 'A', pop: 3000, points: [{ x: -25, y: -25 }, { x: 375, y: -25 }, { x: 375, y: 375 }, { x: -25, y: 375 }] }, { id: 'B', name: 'B', pop: 1000, points: [{ x: 375, y: -25 }, { x: 2000, y: -25 }, { x: 2000, y: 375 }, { x: 375, y: 375 }] }];
  net.nodes = net.nodes.filter((n) => n.y < 375); const w = byLand(net), sum = (f) => net.nodes.filter(f).reduce((a, n) => a + w[n.id], 0);
  near(sum((n) => n.x < 375), 75, 0.05, 'ward A'); near(sum((n) => n.x > 375), 25, 0.05, 'ward B');
  near(w['3_3'], 75 / 64, 0.002, 'even land inside a ward, even shares'); near(w['0_0'], 75 / 64, 0.002, 'at its corner too');
};
both['the methods of projection agree with arithmetic done apart'] = () => {
  const rnd = Town.rng(71), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, diffs = (a) => a.slice(1).map((v, i) => v - a[i]);
  const line = (t, v) => { const mt = mean(t), mv = mean(v), m = t.reduce((s, x, i) => s + (x - mt) * (v[i] - mv), 0) / t.reduce((s, x) => s + (x - mt) ** 2, 0); return (x) => mv + m * (x - mt); };
  for (let c = 0; c < 120; c++) {
    const census = []; let year = 1951 + 10 * Math.floor(rnd() * 2), pop = 2000 + rnd() * 300000;
    for (let j = 0, k = 2 + Math.floor(rnd() * 5); j < k; j++) { census.push({ year, pop: Math.round(pop) }); year += rnd() < 0.85 ? 10 : 7; pop *= 1 + rnd() * 0.6 - (rnd() < 0.08 ? 0.4 : 0); }
    const f = Pop.computeForecast({ censusSeries: census, lpcd: 135, lossPct: 15, floatingPct: 10, peakFactor: 2.5, baseYear: 2026 + c % 4, areaHa: 5000 });
    const P = census.map((x) => x.pop), Y = census.map((x) => x.year), last = P[P.length - 1], gap = diffs(Y).map((d) => d / 10), t = Y.map((y) => (y - Y[0]) / 10);
    const rise = diffs(P).map((d, i) => d / gap[i]), rate = gap.map((g, i) => (P[i + 1] / P[i]) ** (1 / g) - 1), geo = rate.reduce((a, r) => a * (1 + r), 1) ** (1 / rate.length) - 1, second = rise.length > 1 ? mean(diffs(rise)) : 0;
    const straight = line(t, P), curved = line(t, P.map(Math.log));
    [['base', f.baseYear], ['intermediate', f.interYear], ['ultimate', f.ultYear]].forEach(([stage, y]) => {
      const n = (y - Y[Y.length - 1]) / 10, x = (y - Y[0]) / 10;
      const want = { arithmetical: last + n * mean(rise), geometrical: last * (1 + geo) ** n, incremental: last + n * mean(rise) + n * (n + 1) / 2 * second, graphical: straight(x), semilog: Math.exp(curved(x)) };
      f.methods.filter((m) => want[m.key] !== undefined).forEach((m) => near(m[stage], Math.ceil(Math.max(last, want[m.key]) / 5) * 5, 5.01, `case ${c}, ${m.key} ${y}`));
    });
  }
};

// ---- what is typed and what is shown ---------------------------------------------------------------------------------------------------
/** The table under the map in a page made of nothing: the fields that render() wires, and the number of problems it shows. */
const drawerPage = (st, collapsed) => {
  const fields = [], shown = {}, node = st.network.nodes[0], link = st.network.links[0];
  const wired = (id, names) => names.map((name) => { const f = { name, value: '', getAttribute: () => name, closest: () => ({ getAttribute: () => id }), addEventListener: (_, fn) => { f.on = fn; } }; fields.push(f); return f; });
  const body = { set innerHTML(html) { shown.html = html; }, querySelectorAll: (q) => (q === 'input[data-nf]' ? wired(node.id, ['elevation', WATER ? 'demand' : 'il']) : q === 'input[data-lf]' ? wired(link.id, ['diameter', 'length']) : []) };
  const parts = { drawerBody: body, drAlertCnt: { set textContent(v) { shown.count = v; } }, flexDrawer: { classList: { contains: () => collapsed, add() {}, remove() {}, toggle() {} } } };
  const page = { documentElement: { lang: 'en' }, getElementById: (id) => parts[id] || null }, module = { exports: {} };
  const WL = { State, Layout, Spatial: src('core/spatial.js'), UI: Object.assign({}, UI, { toast: () => {} }), Canvas: { render() {}, resize() {} } };
  new Function('self', 'document', 'module', require('fs').readFileSync(require.resolve(`../src/${APP}/ui/drawer_tables.js`), 'utf8'))({ WL }, page, module);
  module.exports.render();
  if (!collapsed) module.exports.open('links');
  return { fields, shown, type: (f, v) => { const had = globalThis.document; globalThis.document = page; f.value = String(v); try { f.on({ stopPropagation() {} }); } finally { globalThis.document = had; } } };
};
both['a slip of the hand in the table is not taken'] = () => {
  const st = State.store, keep = st.network;
  st.network = { nodes: [{ id: 'a', label: 'A', type: 'junction', x: 0, y: 0, elevation: 100, demand: 2, il: 98 }], links: [{ id: 'p', label: 'P', type: 'pipe', from: 'a', to: 'a', length: 50, diameter: 200 }] };
  try {
    const page = drawerPage(st, false), a = st.network.nodes[0], second = WATER ? 'demand' : 'il', by = (n) => page.fields.find((f) => f.name === n);
    [['elevation', [9999, -9999, 'abc', ''], [250.5, -3]], [second, [1e9, -1e9, ''], WATER ? [35.2, 0] : [96.4, 95]]].forEach(([k, wrong, right]) => {
      wrong.forEach((v) => { const was = a[k]; page.type(by(k), v); assert.strictEqual(a[k], was, `${k} = ${v}`); assert.strictEqual(by(k).value, String(was), 'the old value is shown again'); });
      right.forEach((v) => { page.type(by(k), v); assert.strictEqual(a[k], v); });
    });
    Object.entries(UI.RANGE).forEach(([k, r]) => assert(r.min < r.max, k));
    [['diameter', 1e6], ['length', 1e9], ['diameter', 5]].forEach(([k, v]) => { const l = st.network.links[0], was = l[k]; page.type(by(k), v); assert.strictEqual(l[k], was, `${k} = ${v}`); });
  } finally { st.network = keep; }
};
both['the number of problems is right on every tab'] = () => {
  const st = State.store, keep = [st.network, st.problems];
  const at = (id, x, y, more) => Object.assign({ id, label: id.toUpperCase(), type: 'junction', x, y, elevation: 100 }, more);
  st.network = { nodes: [at('a', 0, 0), at('b', 100, 0), at('c', 5000, 5000)], links: [{ id: 'p', label: 'P', type: 'pipe', from: 'a', to: 'b', length: 100, diameter: 110 }] };
  st.problems = [];
  try {
    const n = Layout.inspectProblems(st.network, 50).problems.length;
    assert(n > 0 && drawerPage(st, true).shown.count === String(n) && st.problems.length === n, 'told without the network tab being opened');
    st.network.links.push({ id: 'q', label: 'Q', type: 'pipe', from: 'b', to: 'c', length: 7000, diameter: 110 });
    assert.strictEqual(Number(drawerPage(st, true).shown.count), Layout.inspectProblems(st.network, 50).problems.length, 'and again after a change');
  } finally { [st.network, st.problems] = keep; }
};
water['the pill above the map is green only where every junction has its pressure'] = () => {
  const net = (head, more) => ({ settings: {}, nodes: [{ id: 'r', label: 'R', type: 'reservoir', head, x: 0, y: 0 }, { id: 'a', label: 'A', type: 'junction', elevation: 100, demand: 1, x: 50, y: 0 }, { id: 'b', label: 'B', type: 'junction', elevation: 104, demand: 1, x: 100, y: 0 }],
    links: [{ id: 'p', label: 'P', type: 'pipe', from: 'r', to: 'a', length: 50, diameter: 200, roughness: 140, status: 'open' }, Object.assign({ id: 'q', label: 'Q', type: 'pipe', from: 'a', to: 'b', length: 50, diameter: 200, roughness: 140, status: 'open' }, more)] });
  const pill = (n, hi) => UI.solvedPill(n, Solver.solveNetwork(n), 17, hi);
  globalThis.WaterLiteSolver = Solver;
  assert.deepStrictEqual([pill(net(130)).cls, pill(net(119)).cls, pill(net(102)).cls, pill(net(130, { status: 'closed' })).cls], ['ok', 'warn', 'err', 'err'], 'enough, low, below zero, cut off');
  assert(/1 junction\(s\) low/.test(pill(net(119)).text) && /1 जंक्शन पर दाब कम/.test(pill(net(119), true).text) && /get no water/.test(pill(net(130, { status: 'closed' })).text));
  assert(/Q is set too low/.test(pill(net(130, { type: 'valve', valveType: 'FCV', setting: 0.4 })).text));
  assert.strictEqual(UI.solvedPill({}, { ok: false, errors: ['x'] }, 17).cls, 'err');
};

// ---- EPANET files ----------------------------------------------------------------------------------------------------------------------
const inp = (change = (x) => x) => change(`[TITLE]\nx\n[JUNCTIONS]\n;ID Elev Demand\n J1 100 10\n J2 98 5\n[RESERVOIRS]\n R1 130\n[TANKS]\n T1 120 3 1 5 10 0\n[PIPES]\n P1 R1 J1 500 200 130 0 Open\n P2 J1 J2 300 151 130 0 Open\n P3 J2 T1 400 151 130 0 Open\n[OPTIONS]\n Units LPS\n Headloss H-W\n[COORDINATES]\n J1 0 0\n J2 300 0\n R1 -500 0\n T1 700 0\n[END]\n`);
water['what is wrong in an EPANET file is told, with the value taken instead'] = () => {
  const read = (change) => { const r = Epanet.parseEPANET(inp(change), 'a.inp'); r.warnings = (r.warnings || []).filter((w) => !/^\d+ HDPE/.test(w)); return r; }, swap = (a, b) => (t) => { assert(t.includes(a), a); return t.replace(a, b); };
  assert.deepStrictEqual(read().warnings, [], 'nothing to say of a sound file');
  [[swap('J1 500 200', 'J1 abc 200'), /P1.*length "abc".*100/], [swap('500 200', '500 -160'), /P1.*diameter "-160".*110 mm/], [swap('500 200', '500 0'), /P1.*diameter "0"/], [swap('500 200', '500 2e130'), /P1.*diameter "2e130"/], [swap('500 200 130', '500 200 -1'), /P1.*roughness "-1"/],
    [swap('J2 98 5', 'J2 9O 5'), /J2.*ground level "9O"/], [swap('J2 98 5', 'J2'), /J2.*ground level is missing/], [swap('J2 98 5', 'J2 98 5x'), /J2.*demand "5x"/], [swap('R1 130', 'R1 13O'), /R1.*level "13O"/], [swap('T1 120 3 1', 'T1 120 x 1'), /T1.*first water depth "x"/],
    [swap('J2 98 5', 'J2 98 5\n J2 90 7'), /J2 stands for two nodes/], [swap('[OPTIONS]', '[PIPES]\n P1 J1 J2 10 110 130\n[OPTIONS]'), /P1 stands for two links/], [swap('Units LPS', 'Units LPS\n Demand Model PDA'), /PDA/],
    [swap('[OPTIONS]', '[PUMPS]\n U1 T1 J1 POWER 5\n[OPTIONS]'), /U1.*power only/], [swap('[OPTIONS]', '[VALVES]\n V1 R1 J2 150 PRV abc\n[OPTIONS]'), /V1.*setting "abc"/], [swap('P2 J1 J2 300 151 130 0 Open', 'P2 J1'), /P2.*too short/],
    [swap('[OPTIONS]', '[DEMANDS]\n J1 4,5\n[OPTIONS]'), /J1.*demand "4,5"/]]
    .forEach(([change, want]) => { const r = read(change); assert(r.ok && r.warnings.some((w) => want.test(w)), `${want}: ${JSON.stringify(r.warnings)}`); assert(r.network.nodes.every((n) => Number.isFinite(n.elevation ?? n.head)), 'every level is a number'); });
  assert.strictEqual(read(swap('J2 98 5', 'J2 98 5\n J2 90 7')).network.nodes.filter((n) => n.label === 'J2').length, 1);
};
water['EPANET files with slips anywhere never stop the import'] = () => {
  const rnd = Town.rng(3), t = inp(), junk = ['', ' ', '\t', ';', '[', ']', '-', 'e', '999999999999', 'NaN', '\u0000', 'é', 'J1', '\n', '[PIPES]\n', '__proto__'];
  let ok = 0;
  for (let i = 0; i < 1500; i++) {
    let x = t;
    for (let k = 0; k <= i % 4; k++) { const at = Math.floor(rnd() * x.length); x = x.slice(0, at) + junk[Math.floor(rnd() * junk.length)] + x.slice(at + Math.floor(rnd() * 6)); }
    const r = Epanet.parseEPANET(x, 'a.inp');
    if (!r.ok) { assert(r.error && r.error.length > 10, 'refused with a reason'); continue; }
    ok++;
    const ids = new Set(r.network.nodes.map((n) => n.id));
    assert(ids.size === r.network.nodes.length && r.network.links.every((l) => ids.has(l.from) && ids.has(l.to)), JSON.stringify(x));
    const s = Solver.solveNetwork(r.network);
    if (s.ok) assert(Object.values(s.nodeResults).every((n) => n.head === null || Number.isFinite(n.head)), JSON.stringify(x));
  }
  assert(ok > 700 && !({}).polluted, `${ok} of 1500 were read`);
};
water['a town written for EPANET comes back as it was'] = () => {
  const t = Town.water({ w: 12, h: 9, pop: 15000 }), by = new Map(t.net.nodes.map((n) => [n.id, n]));
  [3, 9, 20].forEach((i) => { const l = t.net.links[i], a = by.get(l.from), b = by.get(l.to); l.vertices = [{ x: a.x, y: a.y }, { x: a.x + 5, y: a.y + 9 }, { x: b.x - 4, y: b.y + 7 }, { x: b.x, y: b.y }]; });
  const say = (n) => [n.nodes.length, n.links.length, n.links.reduce((a, l) => a + Number(l.length || 0), 0).toFixed(1), n.links.reduce((a, l) => a + Math.max(0, (l.vertices || []).length - 2), 0), JSON.stringify(n.links.map((l) => l.diameter).sort((a, b) => a - b)), n.nodes.reduce((a, x) => a + (Number(x.demand) || 0), 0).toFixed(1)];
  const text = Epanet.exportToEPANET(t.net, t.design.results, t.st.zoning, {}), back = Epanet.parseEPANET(typeof text === 'string' ? text : text.inp || text.text, 'a.inp');
  assert.deepStrictEqual(say(back.network), say(t.net));
  assert.deepStrictEqual(back.warnings.filter((w) => !/^\d+ HDPE/.test(w)), [], 'its own file has nothing wrong in it');
};

// ---- pressures, valves, limits -----------------------------------------------------------------------------------------------------------
water['random networks: every junction gets its water, every pipe loses the head of its flow, every valve keeps its setting'] = () => {
  const rnd = Town.rng(1), R = (a, b) => a + (b - a) * rnd(), pick = (a) => a[Math.floor(rnd() * a.length)];
  let tight = 0;
  for (let c = 0; c < 400; c++) {
    const w = pick([3, 5, 7]), h = pick([3, 4, 6]), kind = pick(['plain', 'prvOut', 'prv', 'fcv', 'cv', 'pump']), nodes = [], links = [], mult = pick([1, 2.5, 0.35]), loss = pick([0, 10]);
    const pipe = (from, to, diameter, length) => links.push({ id: `L${links.length}`, label: `L${links.length}`, type: 'pipe', from, to, length: length || Math.round(R(15, 900)), diameter: diameter || pick([90, 110, 160, 200, 250, 300, 450]), material: pick(['DI', 'HDPE']), roughness: pick([100, 120, 140, 145]), status: 'open' });
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) { nodes.push({ id: `a${i}_${j}`, label: `a${i}_${j}`, type: 'junction', elevation: 50 + R(0, 12), demand: rnd() < 0.2 ? 0 : R(0.05, 2.5) }); if (i) pipe(`a${i - 1}_${j}`, `a${i}_${j}`); if (j && (i === 0 || rnd() < 0.6)) pipe(`a${i}_${j - 1}`, `a${i}_${j}`); }
    nodes.push({ id: 'T', label: 'T', type: 'tank', elevation: 85, initialLevel: R(1, 5) });
    if (kind === 'prvOut') links.push({ id: 'V', label: 'V', type: 'valve', valveType: 'PRV', setting: R(8, 30), diameter: 300, from: 'T', to: 'a0_0', status: 'open' }); else pipe('T', 'a0_0', 400, 60);
    if (kind === 'pump') { nodes.push({ id: 'R', label: 'R', type: 'reservoir', head: R(45, 60) }); links.push({ id: 'U', label: 'U', type: 'pump', designHead: R(25, 45), designFlow: R(10, 60), from: 'R', to: `a${w - 1}_${h - 1}`, status: 'open' }); }
    const some = () => pick(links.filter((l) => l.type === 'pipe' && !l.checkValve && l.from !== 'T'));
    if (kind === 'prv') Object.assign(some(), { type: 'valve', valveType: 'PRV', setting: R(5, 28) });
    if (kind === 'fcv') Object.assign(some(), { type: 'valve', valveType: 'FCV', setting: R(0.1, 6) });
    if (kind === 'cv') for (let k = 0; k < 3; k++) some().checkValve = true;
    const r = Solver.solveNetwork({ nodes, links, settings: { formula: 'HW', minorLossPct: loss } }, { demandMultiplier: mult }), say = `network ${c} (${kind})`;
    assert(r.ok, say);
    if (!r.converged) continue;
    const into = new Map(nodes.map((n) => [n.id, 0])), byId = new Map(nodes.map((n) => [n.id, n]));
    links.forEach((l) => {
      const x = r.linkResults[l.id], q = x.flowLps, a = r.nodeResults[l.from].head, b = r.nodeResults[l.to].head;
      into.set(l.from, into.get(l.from) - q); into.set(l.to, into.get(l.to) + q);
      if (a === null || b === null) return;
      if (l.type === 'pipe' && x.active) {
        const D = Solver.effectivePipeInnerDiaMm(l) / 1000, hl = 10.667 * l.length * Math.abs(q / 1000) ** 1.852 / (l.roughness ** 1.852 * D ** 4.871) * Math.sign(q) * (1 + loss / 100);
        near(a - b, hl, Math.max(0.02, 0.004 * Math.abs(a - b)), `${say} head lost in ${l.id}`);
      }
      if (l.checkValve) assert(q > -1e-3, `${say} ${l.id} runs backward`);
      if (l.valveType === 'PRV' && x.valveState === 'active') near(b, byId.get(l.to).elevation + l.setting, 0.01, `${say} PRV`);
      if (l.type === 'pump' && q > 1e-3) near(b - a, 4 / 3 * l.designHead - l.designHead / 3 * (q / l.designFlow) ** 2, 0.02, `${say} pump`);
      if (l.valveType === 'FCV') {
        // More than its setting goes through only where the pressure behind falls below zero, and then the valve is named
        const said = r.valvesShort.some((v) => v.id === l.id) && r.warnings.some((t) => t.includes(`Valve ${l.id} lets only`)), over = q > l.setting + 0.05;
        if (over) { tight++; assert(said, `${say}: ${q.toFixed(2)} through a valve set to ${l.setting.toFixed(2)}, not told`); }
        if (said) assert(q > l.setting && r.summary.minPressure < 0, `${say}: told without need`);
      }
    });
    nodes.filter((n) => n.type === 'junction' && r.nodeResults[n.id].connected).forEach((n) => near(into.get(n.id), n.demand * mult, 0.01, `${say} water of ${n.id}`));
  }
  assert(tight >= 3, `${tight} valves were set too low`);
};
water['a flow valve set too low is named in the design and the simulation'] = () => {
  const make = (setting) => ({ settings: {}, nodes: [{ id: 'T', label: 'T-1', type: 'tank', elevation: 125, groundGl: 105, stagingM: 20, ohtCapKl: 500, isExisting: true, existing: true, initialLevel: 3, x: 0, y: 0 }]
    .concat([1, 2, 3, 4].map((i) => ({ id: `j${i}`, label: `J-${i}`, type: 'junction', elevation: 100, demand: 1, x: i * 100, y: 0 }))),
  links: [['T', 'j1'], ['j1', 'j2'], ['j2', 'j3'], ['j3', 'j4']].map(([from, to], i) => Object.assign({ id: `p${i}`, label: `P-${i}`, from, to, length: 100, diameter: 200, material: 'DI', roughness: 140, status: 'open' }, i === 1 ? { type: 'valve', valveType: 'FCV', setting, label: 'FCV-7' } : { type: 'pipe' })) });
  const cr = { minPressureM: 17, maxPressureM: 40, peakFactor: 2.5 }, low = Design.runWaterDesign(make(2), cr, null), good = Design.runWaterDesign(make(20), cr, null);
  assert(!low.allPass && low.shortfallReasons.some((x) => x.code === 'flow-valve-too-low' && /FCV-7 lets only 2\.00 L\/s/.test(x.reason)), JSON.stringify(low.shortfallReasons[0]));
  assert(!good.shortfallReasons.some((x) => x.code === 'flow-valve-too-low') && !good.results.valvesShort.length);
  const run = { loadCases: [{ name: 'Peak', ok: true, res: low.results, minP: low.results.summary.minPressure, maxP: 20 }], steps: [] }, said = Sim.verdict(run, { minP: 17, maxP: 40 }).reasons;
  assert(/FCV-7/.test(said[0].en) && /FCV-7/.test(said[0].hi) && /सेटिंग/.test(said[0].hi), JSON.stringify(said));
};
water['a stage of the plan is OK only within both limits of pressure'] = () => {
  let high = 0, fine = 0;
  [{ w: 10, h: 8, pop: 9000, relief: 2 }, { w: 14, h: 10, pop: 30000, relief: 24, seed: 31 }, { w: 12, h: 9, pop: 20000, relief: 40, seed: 77 }].forEach((o) => {
    const t = Town.water(o);
    t.design.stages.forEach((g) => {
      const within = g.minPressureM >= t.cr.minPressureM - 0.005 && g.maxPressureM <= t.cr.maxPressureM + 0.005 && g.maxVelocityMs <= 3.005;
      assert.strictEqual(g.pass, within, `${JSON.stringify(o)} ${JSON.stringify(g)}`);
      if (g.maxPressureM > t.cr.maxPressureM) high++;
      if (g.pass) fine++;
    });
  });
  assert(high > 0 && fine > 0, `${high} too high, ${fine} fine`);
};

// ---- the same town, the same design ------------------------------------------------------------------------------------------------------
const look = (t) => {
  const at = (n) => `${n.x.toFixed(2)},${n.y.toFixed(2)}`, by = new Map(t.net.nodes.map((n) => [n.id, at(n)]));
  return { nodes: t.net.nodes.map((n) => [at(n), n.type, n.label, n.zone || '', n.demand || 0, n.elevation, n.stagingM || '', n.ohtCapKl || ''].join('|')).sort(),
    links: t.net.links.map((l) => [[by.get(l.from), by.get(l.to)].sort().join('-'), l.label, l.status, l.diameter, l.material, l.length].join('|')).sort(),
    wells: (t.net.tubewells || []).map((w) => `${w.label}|${at(w)}`).sort(), checks: t.design.checks.map((c) => `${c.key} ${c.pass} ${c.val}`), stages: t.design.stages.map((g) => JSON.stringify(g)) };
};
const TOWNS = [{ w: 12, h: 10, pop: 12000 }, { w: 16, h: 12, pop: 120000, relief: 9 }, { w: 16, h: 8, pop: 90000, relief: 45, step: 60, seed: 100 }, { w: 18, h: 14, pop: 200000, relief: 5 }];
TOWNS.forEach((o) => {
  water[`the order in which a file lists a town of ${o.pop} changes nothing`] = () => {
    const a = look(Town.water(o));
    [5, 6].forEach((seed) => { const b = look(Town.water(o, (net) => Town.relisted(net, seed))); Object.keys(a).forEach((k) => assert.deepStrictEqual(b[k], a[k], k)); });
  };
});
[[100000, 7], [149985, 11], [199980, 7], [200000, 11]].forEach(([pop, seed]) => {
  water[`${pop} people, close to a multiple of the limit of a zone: the zones are even`] = () => {
    const t = Town.water({ w: 20, h: 16, pop, seed, noDesign: true }), fewest = Math.ceil(pop / 50000);
    const even = (plan, what) => {
      const people = plan.zones.map((z) => z.pop), all = people.reduce((a, b) => a + b, 0), told = `${what}: ${people.map(Math.round).join(' ')}`;
      near(all, pop, 5, told);
      assert(Math.max(...people) <= 50001, told);
      assert(people.length === fewest || people.length === fewest + 1, told);
      assert(Math.max(...people) <= 1.4 * Math.min(...people), told);
    };
    even(t.st.zoning, 'a new town');
    const run = (more) => t.Zoning.runWaterZoning(t.net, Object.assign({}, t.cr, { totalPop: t.pf.designPopUlt, totalDemandMld: t.pf.ultMld, cityPop: t.pf.cityPop.ult }, more));
    even(run({}), 'zoned again with the tanks in place');
    assert.strictEqual(run({ targetZones: fewest + 3 }).zones.length, fewest + 3, 'a count the user typed stays');
  };
});
water['the user\'s own order and directions are given back'] = () => {
  const { fixOrder } = src('core/spatial.js'), t = Town.water({ w: 8, h: 6, pop: 6000, noDesign: true }, (net) => Town.relisted(net)), net = t.net;
  net.links[4].vertices = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
  const was = [net.nodes.map((n) => n.id), JSON.stringify(net.links)], undo = fixOrder(net), node = { id: 'new', x: -5, y: 0 }, gone = net.nodes[3];
  assert.notDeepStrictEqual(net.nodes.map((n) => n.id), was[0]);
  net.nodes.splice(3, 1); net.nodes.unshift(node); undo(); undo();
  assert.deepStrictEqual(net.nodes.map((n) => n.id), was[0].filter((id) => id !== gone.id).concat('new'), 'what is new stands at the end, what is gone stays away');
  assert.strictEqual(JSON.stringify(net.links), was[1]);
  const before = JSON.stringify(net.links.map((l) => [l.id, l.from, l.to]));
  t.run();
  assert.strictEqual(JSON.stringify(net.links.map((l) => [l.id, l.from, l.to])), before, 'also after a design');
  const flow = t.design || t.st.design, again = Solver.solveNetwork(Object.assign({}, net, { nodes: net.nodes.map((n) => (n.type === 'junction' ? Object.assign({}, n, { demand: n.demand * t.cr.peakFactor }) : Object.assign({}, n, n.type === 'tank' ? { initialLevel: Math.min(n.minLevel ?? 0.8, n.initialLevel ?? 3.5) } : {}))) }));
  net.links.forEach((l) => near(flow.results.linkResults[l.id].flowLps, again.linkResults[l.id].flowLps, 0.05, `flow of ${l.id} in the direction of the pipe`));
};
[[0, 1, 2, 3], [10, 12, 15, 17], [19, 22, 23, 14]].forEach((list, no) => {
  water[`a second and third run of the design change nothing (${no + 1})`] = () => list.forEach((s) => {
    const t = Town.water({ w: 10 + s % 9 * 2, h: 8 + s % 5 * 3, pop: [3000, 15000, 42000, 90000, 160000, 240000][s % 6], seed: s * 31 + 7, relief: [2, 8, 20, 45][s % 4], step: [60, 80, 110][s % 3] });
    const sizes = () => JSON.stringify([t.net.links.map((l) => [l.diameter, l.material]), t.net.nodes.filter((n) => n.type === 'tank').map((n) => n.elevation)]), first = sizes();
    for (let k = 2; k <= 3; k++) { t.run(); assert.strictEqual(sizes(), first, `town ${s}, run ${k}`); }
  });
});
water['a second run changes nothing with a locked tank and with a pump either'] = () => {
  const twice = (net, cr) => { const sizes = () => JSON.stringify([net.links.map((l) => [l.diameter, l.pressureClass]), net.nodes.map((n) => n.elevation)]); Design.runWaterDesign(net, cr, null); const a = sizes(); Design.runWaterDesign(net, cr, null); assert.strictEqual(sizes(), a); };
  const t = Town.water({ w: 12, h: 9, pop: 30000, relief: 8, noDesign: true });
  t.net.nodes.filter((n) => n.type === 'tank').forEach((n) => t.Zoning.setTankLock(n, 'staging', true));
  twice(t.net, t.cr);
  const p = Town.water({ w: 10, h: 8, pop: 15000, relief: 4, noDesign: true }), tank = p.net.nodes.find((n) => n.type === 'tank');
  p.net.nodes.push({ id: 'R', label: 'R', type: 'reservoir', head: 96, elevation: 96, x: -200, y: 0 });
  p.net.links.push({ id: 'U', label: 'U', type: 'pump', from: 'R', to: 'n0_0', designHead: 30, designFlow: 15, status: 'open' });
  assert(tank); twice(p.net, p.cr);
};

// ---- the user's work -----------------------------------------------------------------------------------------------------------------------
both['random changes come back exactly when undone and redone'] = () => {
  const st = State.store, rnd = Town.rng(5), pick = (a) => a[Math.floor(rnd() * a.length)], keep = [st.network, st.zoning, st.history, st.future];
  const text = () => JSON.stringify([st.network, st.zoning, st.population._lastAppliedKey || '']);
  let no = 0, checks = 0;
  st.network = State.ensureNetworkArrays({ name: 'x', settings: {}, nodes: Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, label: `J${i}`, type: 'junction', x: i % 20 * 50, y: Math.floor(i / 20) * 50, elevation: 100 + rnd(), demand: rnd() })), links: Array.from({ length: 299 }, (_, i) => ({ id: `l${i}`, type: 'pipe', from: `n${i}`, to: `n${i + 1}`, length: 50, diameter: 110, status: 'open' })) });
  const edits = [(n) => { pick(n.nodes).elevation = rnd() * 100; }, (n) => { const k = pick(n.nodes); n.nodes.splice(n.nodes.indexOf(k), 1); n.links = n.links.filter((l) => l.from !== k.id && l.to !== k.id); }, (n) => { n.nodes.push({ id: `x${no++}`, label: 'नया"\\\n', type: 'junction', x: 1, y: 2 }); },
    (n) => { if (n.links.length) pick(n.links).vertices = [{ x: 1, y: 2 }, { x: rnd(), y: 3 }]; }, (n) => { n.nodes.reverse(); }, (n) => { n.settings.k = rnd(); }, (n) => { n.tubewells = [{ id: `t${rnd()}` }]; }, (n) => { n.nodes.forEach((x) => { x.demand = rnd(); }); }, () => { st.zoning = rnd() < 0.5 ? null : { ok: true, zones: [{ a: rnd() }] }; }];
  try {
    for (let round = 0; round < 6; round++) {
      st.history = []; st.future = [];
      const states = [text()];
      for (let i = 0; i < 12; i++) { State.snapshotNetwork(); pick(edits)(st.network); states.push(text()); }
      let at = states.length - 1;
      for (let m = 0; m < 50; m++) { const back = rnd() < (m < 20 ? 0.75 : 0.4); if (back ? State.undo() : State.redo()) { at += back ? -1 : 1; checks++; assert.strictEqual(text(), states[at], `round ${round}, step ${m}`); } }
    }
    assert(checks > 150, `${checks} checks`);
  } finally { [st.network, st.zoning, st.history, st.future] = keep; }
};
both['a project comes back from its file as it was, and a broken file does no harm'] = () => {
  const t = Town[APP]({ w: 10, h: 8, pop: 9000 });
  t.net.nodes[2].label = 'वार्ड ५ "क" <b>&amp;';
  t.net.links[1].vertices = [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }];
  const file = () => JSON.parse(JSON.stringify(State.projectFile())), first = file();
  assert(State.openProjectFile(JSON.parse(JSON.stringify(first)), 'Mock Town') !== false);
  const again = file(), time = (o) => JSON.parse(JSON.stringify(o, (k, v) => (/savedAt|openedAt|exportedAt/i.test(k) ? undefined : typeof v === 'string' ? v.replace(/›/g, '>') : v)));
  assert.deepStrictEqual(time(again), time(first));
  const nodes = () => State.store.network.nodes.length, was = nodes();
  [null, 5, {}, Object.assign({}, first, { nodes: 'x' }), JSON.parse('{"__proto__":{"polluted":1},"nodes":[],"links":[]}')].forEach((bad) => { try { State.openProjectFile(bad, 'x'); } catch (e) { assert(e.message, 'a reason'); } assert(!({}).polluted && Array.isArray(State.store.network.nodes)); });
  State.openProjectFile(JSON.parse(JSON.stringify(first)), 'Mock Town');
  assert.strictEqual(nodes(), was);
};
both['places all over India have the right metres'] = () => {
  // Transverse Mercator by Krueger's series, worked out apart from the app
  const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f), A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64), rnd = Town.rng(5);
  const al = [n / 2 - 2 / 3 * n * n + 5 / 16 * n ** 3 + 41 / 180 * n ** 4, 13 / 48 * n * n - 3 / 5 * n ** 3 + 557 / 1440 * n ** 4, 61 / 240 * n ** 3 - 103 / 140 * n ** 4, 49561 / 161280 * n ** 4];
  for (let i = 0; i < 4000; i++) {
    const lat = 6 + rnd() * 31, lon = 68 + rnd() * 29.4, zone = Math.floor((lon + 180) / 6) + 1, p = lat * Math.PI / 180, l = (lon - (zone * 6 - 183)) * Math.PI / 180, e = 2 * Math.sqrt(n) / (1 + n);
    const t = Math.sinh(Math.atanh(Math.sin(p)) - e * Math.atanh(e * Math.sin(p))), x = Math.atan2(t, Math.cos(l)), y = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
    let E = y, N = x;
    al.forEach((c, k) => { E += c * Math.cos(2 * (k + 1) * x) * Math.sinh(2 * (k + 1) * y); N += c * Math.sin(2 * (k + 1) * x) * Math.cosh(2 * (k + 1) * y); });
    const u = Geo.latLngToUtm(lat, lon), east = u.easting ?? u.x, north = u.northing ?? u.y, back = Geo.utmToLatLng(east, north, u.zone);
    assert.strictEqual(u.zone, zone);
    assert(Math.hypot(east - 500000 - 0.9996 * A * E, north - 0.9996 * A * N) < 0.01 && Math.hypot(back.lat - lat, back.lng - lon) < 1e-7, `${lat}, ${lon}`);
  }
};
water['tanks of every size, soil and zone have figures throughout'] = () => {
  const holes = (o, at = '') => Object.keys(o).flatMap((k) => (typeof o[k] === 'number' ? (Number.isFinite(o[k]) ? [] : [at + k]) : o[k] && typeof o[k] === 'object' ? holes(o[k], `${at}${k}.`) : []));
  [50, 150, 500, 1250, 2500, 4000].forEach((capacityKl, i) => ['II', 'III', 'IV', 'V'].forEach((seismicZone, j) => [60, 120, 200].forEach((sbcKpa, k) => {
    const d = Intze.designIntzeTank({ capacityKl, stagingM: [12, 20, 25][(i + j + k) % 3], seismicZone, soilType: ['I', 'II', 'III'][(i + j) % 3], sbcKpa, windSpeedMs: 47, foundingDepthM: 2.7, enforceCpheeoSwd: true, autoRaiseFreeboard: true });
    assert.deepStrictEqual(holes(d), [], `${capacityKl} KL, zone ${seismicZone}, SBC ${sbcKpa}`);
  })));
};

// ---- sewers ---------------------------------------------------------------------------------------------------------------------------------
sewer['a size that the schedule does not have is said in the estimate'] = () => {
  const t = Town.sewer({ w: 8, h: 6, pop: 9000 }), notes = (material, diameter, own) => { const n = JSON.parse(JSON.stringify(t.net)); n.links.forEach((l) => Object.assign(l, { diameter, material })); return t.Dpr.computeSewerDpr(n, t.design, null, Object.assign({}, t.st.sor, own), 'Mock').notes.filter((x) => /next larger/.test(x.en)); };
  const [n] = notes('RCC NP3', 750);
  assert(n && /Ø750 mm \(rate of Ø800\)/.test(n.en) && /Ø750/.test(n.hi) && /Ø800/.test(n.hi) && !/Laying/.test(n.hi), JSON.stringify(n));
  assert.strictEqual(notes('DWC', 350).length, 1);
  assert.deepStrictEqual([notes('RCC NP3', 800), notes('DWC', 300), notes('RCC NP3', 750, { sewerRates: { 750: 5000 } })], [[], [], []], 'a listed size, or a rate of the user\'s own');
};
sewer['no sewer is laid flatter than its own row of the table'] = () => {
  const rows = [[150, 170], [200, 250], [250, 360], [300, 450], [375, 670], [450, 830], [525, 1000]];
  for (let d = 150; d <= 1800; d += 25) assert.strictEqual(SewerDesign.minSlopeTable313(d).inv, rows.filter(([k]) => k <= d).pop()[1], `Ø${d}`);
  assert.strictEqual(SewerDesign.minSlopeTable313(500).inv, 830);
  assert.strictEqual(SewerDesign.minSlopeTable313(195).inv, 250, 'a bore a little below its nominal size');
};
sewer['random towns: the sewage arrives, and slope, depth of flow, speed and cover are as they should be'] = () => {
  const area = (y) => { const t = 2 * Math.acos(1 - 2 * y); return [(t - Math.sin(t)) / 8, t / 2]; };
  const flow = (y, D, n, S) => { const [a, p] = area(y), v = Math.pow(a * D / p, 2 / 3) * Math.sqrt(S) / n; return { v, q: v * a * D * D * 1000 }; };
  for (let c = 0; c < 24; c++) {
    const o = { w: [6, 12, 20][c % 3], h: [5, 9, 14][(c >> 1) % 3], step: [25, 30, 45, 60][c % 4], relief: [-6, 0.3, 2, 6, 20, 60][c % 6], pop: [600, 5000, 20500, 60000, 250000][c % 5], seed: 1000 + c }, t = Town.sewer(o), say = JSON.stringify(o), by = new Map(t.net.nodes.map((n) => [n.id, n])), res = t.design.results;
    assert(t.design.ok && res.ok, say);
    const ends = t.design.outfalls.concat(t.design.pumpingStations).map((x) => x.id), arrives = ends.reduce((a, id) => a + Math.abs(res.nodeResults[id] ? res.nodeResults[id].demand || 0 : 0), 0);
    assert(arrives > 0, `${say}: sewage comes to an end`);
    t.net.links.filter((l) => l.status !== 'closed').forEach((l) => {
      const a = by.get(l.from), b = by.get(l.to), D = l.diameter / 1000, S = (a.il - b.il - (l.dropM || 0)) / l.length, r = res.linkResults[l.id], q = Math.abs(r.flowLps), at = `${say} ${l.label} Ø${l.diameter}`;
      assert(S >= SewerDesign.minSlopeTable313(l.diameter).slope * 0.97, `${at}: 1 in ${(1 / S).toFixed(0)}`);
      assert(Math.min(a.elevation - a.il, b.elevation - b.il - (l.dropM || 0)) - D > 0.89, `${at}: cover`);
      if (q < 0.05 || !t.design.linkChecks[l.id]) return;
      let lo = 1e-6, hi = 0.938;
      if (flow(hi, D, l.manningN || 0.013, S).q < q) { assert(t.design.linkChecks[l.id].issues.length, `${at}: too small and not told`); return; }
      for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (flow(m, D, l.manningN || 0.013, S).q < q) lo = m; else hi = m; }
      near(r.velocity, flow(lo, D, l.manningN || 0.013, S).v, 0.015, `${at}: speed`);
      assert(lo < 0.806 || t.design.linkChecks[l.id].issues.length, `${at}: ${lo.toFixed(2)} full and not told`);
    });
  }
};

// ---- the network solved by hand ------------------------------------------------------------------------------------------------------
const Hand = WATER ? src('engine/water/hand_solution.js') : null;
/** The laws of a network, checked on what the hand found: what comes in goes out, and every pipe loses what its formula says between its ends. */
const lawful = (s, say) => {
  const left = new Map([...s.demand].map(([id, q]) => [id, -q])), move = (id, q) => { if (left.has(id)) left.set(id, left.get(id) + q); };
  s.part.links.forEach((l) => { move(l.to, s.flow.get(l.id)); move(l.from, -s.flow.get(l.id)); });
  left.forEach((q, id) => near(q, 0, 0.005, `${say}: water at ${id}`));
  s.part.links.filter((l) => l.type === 'pipe').forEach((l) => {
    const D = Solver.effectivePipeInnerDiaMm(l) / 1000, q = s.flow.get(l.id) / 1000, K = 8 * (Number(l.minorLoss) || 0) / (Math.PI ** 2 * 9.80665 * D ** 4);
    if (s.formula === 'HW') near(s.H.get(l.from) - s.H.get(l.to), Math.sign(q) * (10.67 * l.length * s.allowance * Math.abs(q) ** 1.852 / (l.roughness ** 1.852 * D ** 4.8704) + K * q * q), 0.006, `${say}: loss of ${l.label}`);
  });
};
water['a network solved by hand gives what is known for certain'] = () => {
  // One tank, one junction, two pipes side by side: they lose the same, so the flows are as (1/r) to the power 1/1.852
  const pipe = (id, length, diameter, roughness) => ({ id, label: id, type: 'pipe', from: 't', to: 'a', length, diameter, roughness, material: 'DI', status: 'open' });
  const net = { settings: { minorLossPct: 10 }, nodes: [{ id: 't', label: 'T', type: 'tank', elevation: 60, initialLevel: 3, minLevel: 1 }, { id: 'a', label: 'A', type: 'junction', elevation: 40, demand: 20 }], links: [pipe('p', 500, 200, 140), pipe('q', 800, 150, 110)] };
  const app = Hand.peakHour(net, 2), s = Hand.solve(net, Hand.supplies(net, app)[0], app, 2), r = net.links.map((l) => 10.67 * l.length * 1.1 / (l.roughness ** 1.852 * (l.diameter / 1000) ** 4.8704)), w = r.map((x) => x ** (-1 / 1.852)), q = 40 * w[0] / (w[0] + w[1]);
  assert.strictEqual(net.nodes[0].initialLevel + net.nodes[1].demand, 23, 'the network itself is left as it was');
  assert(s.ok && s.loops.length === 1);
  near(s.flow.get('p'), q, 0.001); near(s.flow.get('q'), 40 - q, 0.001); near(s.H.get('a'), 61 - r[0] * (q / 1000) ** 1.852, 0.001, 'level');
  // The first correction: all water in the wide pipe, none in the other
  const h = r[0] * 0.04 ** 1.852;
  near(Math.abs(s.loops[0].first.h), h, 1e-6); near(Math.abs(s.loops[0].first.dq), 40 / 1.852, 1e-6, 'ΔQ = h / (1.852 h / Q)');
};
water['towns solved by hand agree with the app, and with the laws of a network'] = () => {
  [{ w: 5, h: 4, pop: 1500, seed: 3 }, { w: 14, h: 10, pop: 30000, seed: 31, relief: 24 }, { w: 24, h: 18, pop: 60000, seed: 5, relief: 8 }].forEach((o) => {
    const t = Town.water(o), R = t.design.results, again = Hand.peakHour(t.net, t.design.peakFactor), parts = Hand.supplies(t.net, R), say = JSON.stringify(o);
    t.net.links.forEach((l) => near(again.linkResults[l.id].flowLps, R.linkResults[l.id].flowLps, 0.002, `${say}: the peak hour of a project opened again, ${l.label}`));
    assert.strictEqual(parts.reduce((a, p) => a + p.junctions.length, 0), t.net.nodes.filter((n) => n.type === 'junction').length, `${say}: every junction is in one part`);
    parts.forEach((p) => {
      const s = Hand.solve(t.net, p, R, t.design.peakFactor);
      assert(s.ok && s.worstQ < 0.01 && s.worstP < 0.005, `${say} ${p.name}: ${s.worstQ} L/s, ${s.worstP} m`);
      assert.strictEqual(s.loops.length, p.links.length - p.junctions.length);
      lawful(s, `${say} ${p.name}`);
    });
  });
};
water['valves, pumps and several tanks can be solved by hand too'] = () => {
  const rnd = Town.rng(77), R = (a, b) => a + (b - a) * rnd(), pick = (a) => a[Math.floor(rnd() * a.length)], seen = {};
  for (let c = 0; c < 240; c++) {
    const kind = ['plain', 'prvFirst', 'prvInside', 'pump', 'fcv', 'check', 'dw', 'tanks', 'K', 'twoPrv'][c % 10], w = pick([3, 5, 7]), h = pick([3, 4, 6]), nodes = [], links = [];
    const add = (from, to, more) => links.push(Object.assign({ id: `l${links.length}`, label: `L${links.length}`, type: 'pipe', from, to, length: Math.round(R(15, 900)), diameter: pick([63, 90, 110, 160, 200, 250, 300, 450]), material: pick(['DI', 'HDPE']), roughness: pick([100, 120, 140, 145]), roughnessDW: pick([0.01, 0.1, 0.5]), status: 'open' }, kind === 'K' ? { minorLoss: R(0, 20) } : {}, more));
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) { nodes.push({ id: `a${i}_${j}`, label: `A${i}-${j}`, type: 'junction', elevation: 50 + R(0, 12), demand: rnd() < 0.2 ? 0 : R(0.05, 2.5) }); if (i) add(`a${i - 1}_${j}`, `a${i}_${j}`); if (j && (!i || rnd() < 0.6)) add(`a${i}_${j - 1}`, `a${i}_${j}`); }
    nodes.push({ id: 'T', label: 'T', type: 'tank', elevation: 85, initialLevel: R(1, 5) });
    add('T', 'a0_0', kind === 'prvFirst' ? { type: 'valve', valveType: 'PRV', setting: R(8, 28), diameter: 300 } : { diameter: 400, length: 60 });
    const free = () => pick(links.filter((l) => l.type === 'pipe' && l.from !== 'T' && !l.checkValve)), valve = (valveType, setting) => Object.assign(free(), { type: 'valve', valveType, setting });
    if (kind === 'prvInside') { valve('PRV', R(5, 28)); valve('PRV', R(5, 28)); }
    if (kind === 'fcv') valve('FCV', R(1, 15));
    if (kind === 'check') [1, 2, 3].forEach(() => { free().checkValve = true; });
    if (kind === 'tanks') { nodes.push({ id: 'T2', label: 'T2', type: 'tank', elevation: R(78, 90), initialLevel: 3 }); add('T2', `a${w - 1}_0`, { diameter: 300 }); }
    if (kind === 'pump') { nodes.push({ id: 'W', label: 'W', type: 'reservoir', head: R(45, 60) }); add('W', `a${w - 1}_${h - 1}`, { type: 'pump', designHead: R(25, 45), designFlow: R(10, 60) }); }
    if (kind === 'twoPrv') { nodes.push({ id: 'B', label: 'B', type: 'junction', elevation: 40, demand: 3 }); ['a0_0', 'a1_0'].forEach((from) => add(from, 'B', { type: 'valve', valveType: 'PRV', setting: 10, diameter: 100 })); }
    const net = { nodes, links, settings: { formula: kind === 'dw' ? 'DW' : 'HW', minorLossPct: pick([0, 10]) } }, factor = pick([1, 2.5, 0.35]), app = Solver.solveNetwork(net, { demandMultiplier: factor });
    if (!app.ok || !app.converged) continue;
    Hand.supplies(net, app).forEach((p) => {
      const s = Hand.solve(net, p, app, factor), say = `${kind} ${c}`;
      if (s.reason === 'cut') { assert(kind === 'fcv', say); return; }
      assert(s.ok, `${say}: the loops close`);
      // The app lets 0.01 L/s more through an FCV for every 50 m of level it holds back
      const more = s.fcv.reduce((a, l) => a + app.linkResults[l.id].flowLps - l.setting, 0);
      assert(more < 0.2 && s.worstQ < 0.02 + more && (more > 0.001 || s.worstP < 0.02), `${say}: ${s.worstQ} L/s, ${s.worstP} m`);
      lawful(s, say);
      seen[kind] = (seen[kind] || 0) + 1; ['prv', 'fcv'].forEach((k) => { if (s[k].length) seen[`${k} holding`] = (seen[`${k} holding`] || 0) + 1; });
    });
  }
  ['plain', 'prvFirst', 'prvInside', 'pump', 'fcv', 'check', 'dw', 'tanks', 'K', 'prv holding', 'fcv holding', 'twoPrv'].forEach((k) => assert(seen[k], `${k} was tried: ${JSON.stringify(seen)}`));
  // Behind a flow valve that is the only way in, no level is known: that is said, not guessed
  const only = { settings: {}, nodes: [{ id: 't', label: 'T', type: 'tank', elevation: 60, initialLevel: 3 }, { id: 'a', label: 'A', type: 'junction', elevation: 40, demand: 1 }, { id: 'b', label: 'B', type: 'junction', elevation: 40, demand: 8 }],
    links: [{ id: 'p', label: 'P', type: 'pipe', from: 't', to: 'a', length: 100, diameter: 200, roughness: 140, material: 'DI', status: 'open' }, { id: 'v', label: 'V', type: 'valve', valveType: 'FCV', setting: 5, diameter: 100, from: 'a', to: 'b', status: 'open' }] };
  const app = Hand.peakHour(only, 1), s = Hand.solve(only, Hand.supplies(only, app)[0], app, 1);
  assert(!s.ok && s.reason === 'cut' && s.lost.join() === 'b');
};
water['the sheet of the solution by hand: every step in order, and its figures add up'] = () => {
  const t = Town.water({ w: 5, h: 4, pop: 1500, seed: 3 }), R = t.design.results, bad = '<img src=x onerror=alert(1)>';
  t.net.nodes[0].label = bad;
  const p = Hand.supplies(t.net, R)[0], s = Hand.solve(t.net, p, R, t.design.peakFactor), about = { project: bad, stage: 'x', minP: 17, allPass: true }, en = Hand.html(s, about);
  assert(!/NaN|undefined|Infinity|\[object/.test(en) && !en.includes('<img') && en.includes('&lt;img') && en.includes("default-src 'none'"), 'a name is text');
  assert.deepStrictEqual([...en.matchAll(/<div class="sec">Step (\d)/g)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 7, 8]);
  const cell = (x) => x.replace(/<[^>]+>/g, '').replace(/−/g, '-').trim(), rows = (from, to) => [...en.slice(en.indexOf(from), to ? en.indexOf(to) : undefined).matchAll(/<tr>(<td.*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) => cell(c[1])));
  // Step 5: in the working of every loop h = r Q^1.852, the sums are the sums, and ΔQ is made of them
  const loops = en.slice(en.indexOf('Step 5'), en.indexOf('Pass by pass')).split('<div class="sub">Loop ').slice(1);
  assert.strictEqual(loops.length, s.loops.length, 'every loop of a small network is worked out in full');
  loops.forEach((x, i) => {
    const r = [...x.matchAll(/<tr>(<td.*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) => cell(c[1]))), sum = r.pop(), dq = Number(cell(x.match(/ΔQ<\/span>.*?<b>(.*?)<\/b>/)[1]).replace(' L/s', ''));
    r.forEach((c) => { near(Number(c[4]), Math.sign(c[3]) * c[2] * Math.abs(c[3]) ** 1.852, 0.0003, `loop ${i + 1} ${c[0]}`); near(Number(c[6]), Number(c[3]) + dq, 0.0011); });
    near(Number(sum[4]), r.reduce((a, c) => a + Number(c[4]), 0), 0.0005); near(Number(sum[5]), r.reduce((a, c) => a + Number(c[5]), 0), 0.0001); near(dq, -sum[4] / sum[5], 0.002);
  });
  // Step 7: level behind = level before − h, pressure = level − ground
  const level = { [p.name]: s.level.get(p.sources[0].id) }, last = rows('Step 7', 'Step 8').filter((c) => c.length === 9);
  assert.strictEqual(last.length, p.junctions.length);
  last.forEach((c) => { near(Number(c[4]), level[c[1]] - c[3], 0.0021 * last.length, c[0]); near(Number(c[6]), c[4] - c[5], 0.011, c[0]); level[c[0]] = Number(c[4]); });
  assert(/The solution by hand and the app agree/.test(en) && !/NOT OK/.test(en) && !/does not pass/.test(en));
  // A wrong result of the app is told, and so is a design that fails
  const wrong = Object.assign({}, R, { linkResults: Object.assign({}, R.linkResults, { [p.links[3].id]: Object.assign({}, R.linkResults[p.links[3].id], { flowLps: R.linkResults[p.links[3].id].flowLps + 0.5 }) }) });
  const told = Hand.html(Hand.solve(t.net, p, wrong, t.design.peakFactor), Object.assign({}, about, { allPass: false }), false);
  assert(/do not fully agree/.test(told) && /NOT OK/.test(told) && /does not pass the checklist/.test(told));
  // Without a loop there is nothing to correct: seven steps
  const line = { settings: {}, nodes: [{ id: 't', label: 'T', type: 'tank', elevation: 60, initialLevel: 3 }, { id: 'a', label: 'A', type: 'junction', elevation: 40, demand: 2 }], links: [{ id: 'p', label: 'P', type: 'pipe', from: 'a', to: 't', length: 100, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' }] };
  const app = Hand.peakHour(line, 2), x = Hand.html(Hand.solve(line, Hand.supplies(line, app)[0], app, 2), {}, false);
  assert(/There is no loop here/.test(x) && !/Step 8/.test(x) && /Step 7/.test(x) && /−4\.000/.test(x));
};

const all = Object.entries(Object.assign({}, both, WATER ? water : sewer)), [part, parts] = (process.env.WL_PART || '0/1').split('/').map(Number);
let failed = 0;
all.filter((_, i) => i % parts === part).forEach(([name, run]) => { try { run(); console.log(`  [PASS] ${name}`); } catch (e) { failed++; console.log(`  [FAIL] ${name}\n     ${String(e.stack).split('\n').slice(0, 6).join('\n     ').slice(0, 1500)}`); } });
process.exit(failed ? 1 : 0);
