// An old network beside the new design: where it lies, which old pipe is found at which new one, and what the files say of it.
const assert = require('assert'), path = require('path');
const src = (f) => require(path.join(__dirname, '../src/water', f));
const Old = src('engine/water/old_network.js'), Geo = src('core/geo.js'), Layout = src('engine/common/layout.js'), Check = src('io/import_check.js'), State = src('core/state.js'), Dxf = src('io/dxf_writer.js'), Xlsx = src('io/xlsx_builder.js'), Cmp = src('io/compare.js'), Epanet = src('io/epanet_io.js'), Align = src('core/georef_align.js');
const K = 2; // metres in one unit of the canvas
const copy = (v) => JSON.parse(JSON.stringify(v)), close = (a, b, d) => assert(Math.abs(a - b) <= d, `${a} against ${b}`);
/** Junctions at places in metres (y to the north), pipes [id, from, to, diameter, material, C]. */
function net(name, places, pipes, more) {
  const at = (x, y) => ({ x: x / K, y: -y / K, worldX: 1000 + x, worldY: 5000 + y });
  const nodes = Object.entries(places).map(([id, [x, y]]) => Object.assign({ id, label: id, type: id === 'T' ? 'tank' : 'junction', elevation: 100 }, at(x, y)));
  const links = pipes.map(([id, from, to, diameter, material, roughness]) => ({ id, label: id, type: 'pipe', from, to, diameter, material, roughness: roughness || 140, status: 'open', length: Math.hypot(places[from][0] - places[to][0], places[from][1] - places[to][1]) }));
  return Object.assign({ name, nodes, links, settings: {} }, more);
}
// A street of 300 m to the east, one of 200 m to the north from its end, and a lane
const fresh = () => net('new', { T: [0, 0], A: [100, 0], B: [200, 0], C: [300, 0], D: [300, 200], E: [200, -120] },
  [['P1', 'T', 'A', 200, 'DI K-7'], ['P2', 'A', 'B', 150, 'DI K-7'], ['P3', 'B', 'C', 150, 'DI K-7'], ['P4', 'C', 'D', 110, 'HDPE', 145], ['P5', 'B', 'E', 110, 'HDPE', 145]]);
// The old main lies 3 m beside the street and ends after 250 m; its junctions stand elsewhere
const old = () => net('old', { X1: [0, 3], X2: [130, 3], X3: [250, 3], X4: [303, 0], X5: [303, 205], X6: [-5, 100], X7: [-5, 300] },
  [['O1', 'X1', 'X2', 250, 'CI'], ['O2', 'X2', 'X3', 100, 'CI'], ['O3', 'X4', 'X5', 110, 'HDPE'], ['O4', 'X6', 'X7', 80, 'AC']]);
const lay = (n, o) => { const p = Old.place(n, o); assert(p.ok, JSON.stringify(p)); Old.keep(n, p, 'old.inp'); return p; };
const row = (r, id) => r.byId.get(id);
const tests = {
  'pipes are found by where they lie, whatever their junctions'() {
    const n = fresh(), before = JSON.stringify([n.nodes, n.links]), p = lay(n, old()), r = Old.compare(n, {});
    assert.strictEqual(p.how, 'drawing'); assert.strictEqual(JSON.stringify([n.nodes, n.links]), before, 'the open network stays as it is');
    assert.deepStrictEqual(r.rows.map((x) => x.verdict), ['keep', 'small', 'small', 'keep', 'new'], JSON.stringify(r.rows.map((x) => [x.label, x.verdict, Old.oldText(x)])));
    const p2 = row(r, 'P2'); // 30 m of the old 250, 70 m of the old 100
    close(p2.keepM, 30, 4); close(p2.smallM, 70, 4); close(p2.offM, 3, 0.1);
    close(row(r, 'P3').newM, 50, 6); close(row(r, 'P5').newM, 120, 0.1); assert.deepStrictEqual(row(r, 'P5').old, [], 'a pipe that only crosses does not lie there');
    close(r.sum.keep + r.sum.small + r.sum.new + r.sum.unknown, r.sum.total, 1e-6);
    assert.deepStrictEqual(r.unused.map((u) => u.pipe.label), ['O4']); close(r.unused[0].m, 200, 0.1);
  },
  'one old pipe is not counted for two pipes of the design in the same street'() {
    const n = net('n', { T: [0, 0], A: [200, 0], U: [0, 5], B: [200, 5] }, [['P1', 'T', 'A', 110, 'HDPE', 145], ['P2', 'U', 'B', 200, 'DI K-7']]); lay(n, net('o', { a: [0, 1], b: [200, 1], c: [10, 1] }, [['O', 'a', 'b', 110, 'HDPE']]));
    const r = Old.compare(n, {}); assert.deepStrictEqual(r.rows.map((x) => x.verdict), ['keep', 'new']); close(r.sum.keep, 200, 0.1); assert.deepStrictEqual(r.unused, []);
  },
  'enough is a matter of what the pipe carries, not of its size alone'() {
    const one = (d, m, C, want) => { const n = net('n', { T: [0, 0], A: [300, 0] }, [['P', 'T', 'A', 200, 'DI K-7']]); n.links[0].roughness = C; lay(n, net('o', { T: [0, 1], B: [300, 1] }, [['O', 'T', 'B', d, m]])); const r = Old.compare(n, {}); assert.strictEqual(r.rows[0].verdict, want, `${d} ${m}`); return r.rows[0]; };
    one(200, 'CI', 140, 'small'); one(250, 'CI', 140, 'keep'); one(200, 'CI', 100, 'keep'); one(200, 'HDPE', 140, 'small'); one(225, 'HDPE', 140, 'keep');
    // Beside the old one: both together carry what the new one does
    const r = one(150, 'CI', 140, 'small'), c = (C, d) => C * d ** 2.63, want = c(140, 200), got = (d, C) => c(100, 150) + c(C, d);
    assert(r.parallel.diameter === 200 && got(200, 140) >= want && got(145, 145) < want, JSON.stringify(r.parallel));
    const n = fresh(); lay(n, old()); n.oldNetwork.c = 150; assert.strictEqual(row(Old.compare(n, {}), 'P1').verdict, 'keep');
  },
  async 'the allowance of 3 % is told, and a pipe beside the old one makes up all that is missing'() {
    const n = net('n', { T: [0, 0], A: [300, 0] }, [['P', 'T', 'A', 200, 'DI K-7']]), P = (r) => row(r, 'P'), c = (d, C) => C * d ** 2.63;
    lay(n, net('o', { T: [0, 1], B: [300, 1] }, [['O', 'T', 'B', 200, 'CI']])); n.oldNetwork.c = 136;
    const r = Old.compare(n, {}); assert.strictEqual(P(r).verdict, 'keep'); close(P(r).carries, 136 / 140, 1e-9);
    const text = JSON.stringify(await Cmp.readXlsx(Old.buildXlsx(n, r, 'm'))); assert(/at least 97 %/.test(text) && /97\.1/.test(text));
    for (const [d, old, m] of [[400, 350, 'DI K-7'], [400, 300, 'CI'], [300, 250, 'CI'], [200, 150, 'CI']]) {
      n.links[0].diameter = d; Object.assign(n.oldPipes[0], { diameter: old, material: m }); n.oldNetwork.c = 100;
      const p = P(Old.compare(n, {})), di = /DI/.test(p.parallel.material); assert.strictEqual(p.verdict, 'small');
      // The inside of HDPE is narrower still than its size
      assert(c(old, m === 'CI' ? 100 : 140) + c(p.parallel.diameter, di ? 140 : 145) >= c(d, 140), JSON.stringify([d, old, p.parallel]));
    }
  },
  'the limit of the distance holds to the centimetre'() {
    const at = (y) => { const n = net('n', { T: [0, 0], A: [300, 0] }, [['P', 'T', 'A', 200, 'DI K-7']]); lay(n, net('o', { a: [0, 1], b: [300, 1], c: [0, y], d: [300, y] }, [['O', 'c', 'd', 200, 'DI K-7'], ['O2', 'a', 'b', 200, 'DI K-7']])); n.oldPipes.pop(); return row(Old.compare(n, {}), 'P').verdict; };
    assert.deepStrictEqual([7.99, 8.002, 8.01, 8.02].map(at), ['keep', 'new', 'new', 'new']);
  },
  'a size the old map does not give is not made up'() {
    const o = old(); o.links[0].diaSource = 'default'; delete o.links[1].diameter; const n = fresh(); lay(n, o);
    const r = Old.compare(n, {}); assert.deepStrictEqual(['P1', 'P2', 'P3'].map((id) => row(r, id).verdict), ['unknown', 'unknown', 'unknown']); assert.strictEqual(Old.oldText(row(r, 'P1')), '?');
  },
  'the old network falls into place by map, names or named junctions, and nowhere by chance'() {
    const bare = (n, f) => { n.nodes.forEach((x) => { delete x.worldX; delete x.worldY; const [a, b] = f(x.x, x.y); x.x = a; x.y = b; }); return n; }, turn = (x, y) => [0.5 * (0.8 * x - 0.6 * y) + 40, 0.5 * (0.6 * x + 0.8 * y) - 7];
    const town = (pre) => { const places = {}, pipes = []; for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { places[`${pre}${i * 5 + j}`] = [i * 100 + 13 * j, j * 90 + 7 * i * i]; if (j) pipes.push([`V${i}${j}`, `${pre}${i * 5 + j - 1}`, `${pre}${i * 5 + j}`, 110, 'HDPE']); if (i) pipes.push([`H${i}${j}`, `${pre}${i * 5 + j - 5}`, `${pre}${i * 5 + j}`, 150, 'CI']); } return net('t', places, pipes); };
    const same = Old.place(town('J'), bare(town('J'), turn)); assert(same.ok && same.how === 'names' && same.share > 0.99, JSON.stringify(same.share));
    const other = bare(town('Q'), turn), none = Old.place(town('J'), other); assert(!none.ok && none.reason === 'place', none.reason);
    const mixed = town('J'); mixed.nodes.forEach((n, i) => { n.label = `J${(i * 7) % 25}`; }); assert(!Old.place(town('J'), bare(mixed, turn)).ok, 'names that stand elsewhere prove nothing');
    const n = town('J'), p = Old.placeByPairs(n, none.pipes, [['Q0', 'J0'], ['q24', ' J24'], ['', '']]); assert(p.ok && p.offM === 0 && p.share > 0.99, JSON.stringify([p.ok, p.offM, p.share]));
    Old.keep(n, p, 'x'); assert(Old.compare(n, {}).covered > 0.99);
    assert(Old.placeByPairs(n, none.pipes, [['Q0', 'J0'], ['Q24', 'J20'], ['Q4', 'J4']]).offM > 50, 'junctions that do not fit are told');
    [[[['Q0', 'J0']], 'few'], [[['Q0', 'J0'], ['zz', 'J1']], 'name'], [[['Q0', 'J0'], ['Q0', 'J0']], 'same']].forEach(([pairs, why]) => assert.strictEqual(Old.placeByPairs(n, none.pipes, pairs).reason, why));
    const far = town('J'); far.nodes.forEach((x) => { x.worldX += 50000; x.label = `Z${x.id}`; }); assert.strictEqual(Old.place(town('J'), far).reason, 'apart');
  },
  'an EPANET file in survey coordinates lies on a project in the same'() {
    const utm = (n) => { n.georef = { enabled: true, locked: true, mode: 'utm', zone: 44, hemi: 'N', worldOriginX: 690000, worldOriginY: 2800000, canvasOriginX: 0, canvasOriginY: 0, metersPerCanvasPx: K }; n.nodes.forEach((x) => { x.worldX += 689000; x.worldY += 2795000; }); return n; };
    const o = old(); o.nodes.push({ id: 'T', label: 'T', type: 'tank', x: -50, y: 0, worldX: 900, worldY: 5000, elevation: 110 }); o.links.push({ id: 'O9', label: 'O9', type: 'pipe', from: 'T', to: 'X1', length: 100, diameter: 250, material: 'CI', roughness: 100, status: 'open' });
    const read = Epanet.parseEPANET(Epanet.exportToEPANET(utm(o), null), 'old.inp'); assert(read.ok);
    assert.strictEqual(read.network.links.find((l) => l.label === 'O1').material, 'CI');
    const bare = Epanet.parseEPANET(Epanet.exportToEPANET(utm(old()), null).replace(/;CI DN \d+/g, ';'), 'x').network; assert.deepStrictEqual(Old.pipesOf(bare).map((q) => q.material), ['', '', 'HDPE', 'AC'], 'what the file does not say is not guessed');
    assert.deepStrictEqual(Old.pipesOf(bare).map((q) => q.diameter), [250, 100, 110, 80]);
    const n = utm(fresh()), p = lay(n, read.network); assert(p.how === 'map' || p.how === 'drawing', p.how);
    const r = Old.compare(n, {}); close(row(r, 'P1').offM, 3, 0.2); assert.strictEqual(row(r, 'P5').verdict, 'new');
  },
  'it is saved with the project, moves with the network, and a damaged file does no harm'() {
    const n = fresh(); lay(n, old()); const was = Old.compare(n, {}).sum;
    Layout.shiftNetwork(n, 500, -300); const now = Old.compare(n, {}).sum; close(now.keep, was.keep, 1); close(now.small, was.small, 1);
    const back = copy(n); State.ensureNetworkArrays(back); Check.network(back, {}); assert.deepStrictEqual(back.oldPipes, n.oldPipes); assert.deepStrictEqual(back.oldNetwork, n.oldNetwork);
    const bad = copy(n); bad.oldPipes[0].points = null; bad.oldPipes[1].diameter = -5; bad.oldPipes.push(7); bad.oldNetwork = { c: 'x', tolM: 1e9 }; State.ensureNetworkArrays(bad); const notes = Check.network(bad, {});
    assert(bad.oldPipes.length === 3 && bad.oldPipes[0].diameter === null && notes.some((x) => /old network/.test(x.en)), JSON.stringify(notes)); const r = Old.compare(bad, {}); assert(r.c === 100 && r.tolM === 8);
    const junk = copy(n); junk.oldPipes = 'x'; State.ensureNetworkArrays(junk); Check.network(junk, {}); assert(junk.oldPipes === undefined && Old.compare(junk, {}) === null);
    Old.remove(n); assert(!('oldPipes' in n) && Old.compare(n, {}) === null);
  },
  'the map works it out again only when something changed'() {
    const n = fresh(); lay(n, old()); const st = { network: n, networkVersion: 1, results: null }, a = Old.forMap(st); assert.strictEqual(Old.forMap(st), a);
    n.links[0].diameter = 400; st.results = {}; assert.strictEqual(Old.forMap(st).byId.get('P1').verdict, 'small');
  },
  async 'the Excel file adds up and the plan shows the old pipes'() {
    const n = fresh(); lay(n, old()); const r = Old.compare(n, {}), sheets = await Cmp.readXlsx(Old.buildXlsx(n, r, 'Mock'));
    const [sum, pipes, gone] = sheets.map((s) => s.rows || s), cell = (name, i) => Number(sum.find((x) => x && x[0] === name)[i]);
    close(cell('Old pipe is enough', 1) + cell('Old pipe is too small', 1) + cell('No old pipe', 1), cell('Total', 1), 0.3); assert.strictEqual(pipes.filter((x) => x && x[0]).length, 6); assert.strictEqual(gone[1][0], 'O4');
    close(Old.toLay(r).reduce((t, e) => t + e[2] + e[3], 0), r.sum.new + r.sum.small, 0.5); assert(!/[ऀ-ॿ]|NaN|undefined/.test(JSON.stringify(sheets)));
    const dxf = Dxf.exportPlanDXF(n, null, {}); assert(/WL_OLD_PIPES/.test(dxf) && /OLD D250 CI/.test(dxf) && !/NaN/.test(dxf)); Old.remove(n); assert(!/WL_OLD/.test(Dxf.exportPlanDXF(n, null, {})));
  }
};
tests['the dialogs: the report, its Excel file in English, and junctions named by hand'] = async () => {
  const vm = require('vm'), fs = require('fs'), shown = [], saved = {}, toasts = [], els = {}, n = fresh(), S = State.store;
  const WL = { State, OldNetwork: Old, ImportCheck: Check, Projects: { isNetwork: (x) => Array.isArray(x.nodes) }, Spatial: { escHtml: (v) => String(v).replace(/</g, '&lt;') }, Canvas: { render() {} } };
  WL.UI = { safeSlug: () => 'mock', closeModal() {}, toast: (t) => toasts.push(t), openModal: (title, body, buttons) => shown.push({ title, body, buttons }), downloadBytes: (b, name) => { saved[name] = b; } };
  const box = { WL, console, WaterLiteEpanet: Epanet, document: { getElementById: (id) => els[id] || null } }; box.self = box; vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/water/ui/modals/old_network_modal.js'), 'utf8'), box);
  S.lang = 'hi'; S.network = null; WL.OldNetworkUI.open(); assert(toasts.length === 1 && !shown.length, 'nothing to compare with');
  S.network = n; WL.OldNetworkUI.open(); assert.strictEqual(shown.length, 1);
  const o = old(); o.nodes[0].label = '<b>x'; await WL.OldNetworkUI.openFile({ name: 'old.json', text: async () => JSON.stringify(o) });
  const rep = shown[1]; assert(/[ऀ-ॿ]/.test(rep.body) && /100 CI/.test(rep.body) && !/<b>x|undefined|NaN/.test(rep.body), rep.body.slice(0, 600)); assert.strictEqual(n.oldPipes.length, 4);
  rep.buttons.find((b) => /Excel/.test(b.label)).onClick(); assert(!/[ऀ-ॿ]/.test(JSON.stringify(await Cmp.readXlsx(saved['mock-old-network.xlsx']))));
  assert(/छोटा/.test(WL.OldNetworkUI.pipeLine(n.links[2])) && /100 CI/.test(WL.OldNetworkUI.pipeLine(n.links[2])) && /छोटा/.test(WL.OldNetworkUI.legendHtml()));
  S.lang = 'en'; WL.OldNetworkUI.report(); assert(!/[ऀ-ॿ]/.test(shown[2].title + shown[2].body + shown[2].buttons.map((b) => b.label).join()));
  await WL.OldNetworkUI.openFile({ name: 'bad.json', text: async () => '{"a":' }); assert(/No network/.test(toasts.pop())); assert.strictEqual(n.oldPipes.length, 4);
  const plain = old(); plain.nodes.forEach((x) => { delete x.worldX; delete x.worldY; }); WL.OldNetworkUI.receive(plain, 'plain.pdf'); const ask = shown[3], err = { style: {} };
  const fill = (v) => ({ querySelector: (q) => (q === '#oldPairErr' ? err : { value: v[q] || '' }) }), press = (v) => ask.buttons[1].onClick(fill(v));
  press({ '[data-old="1"]': 'X1', '[data-new="1"]': 'nowhere' }); assert(/nowhere/.test(err.textContent)); press({ '[data-old="1"]': 'X1', '[data-new="1"]': 'T', '[data-old="2"]': 'X4', '[data-new="2"]': 'C' });
  assert(n.oldNetwork.how === 'pairs' && n.oldNetwork.name === 'plain.pdf'); shown.pop().buttons.find((b) => b.label === 'Remove').onClick(); assert(!n.oldPipes && WL.OldNetworkUI.pipeLine(n.links[2]) === '' && WL.OldNetworkUI.legendHtml() === '');
};
(async () => {
  let failed = 0;
  for (const [k, f] of Object.entries(tests)) { try { await f(); console.log(`  [PASS] ${k}`); } catch (e) { failed++; console.log(`  [FAIL] ${k}\n     ${String(e.stack).slice(0, 900)}`); } }
  process.exit(failed ? 1 : 0);
})();
