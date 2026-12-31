/* The WaterGEMS export: what goes into the job, what is refused, how the results are compared; and, where WaterGEMS is installed, a whole model. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const src = (p) => require(`../src/water/${p}`), W = src('io/watergems_io.js'), Solver = src('engine/water/hydraulics.js'), Hand = src('engine/water/hand_solution.js'), Samples = src('core/samples.js'), Epanet = src('io/epanet_io.js');
const copy = (o) => JSON.parse(JSON.stringify(o));
// Tank, a loop of three pipes, and a dead end; the network has 10 % minor losses
const loop = () => ({
  name: 'Loop', settings: { formula: 'HW', minorLossPct: 10 },
  nodes: [{ id: 't', type: 'tank', label: 'OHT', x: 0, y: 0, elevation: 100, minLevel: 0.5, maxLevel: 5, initialLevel: 4, diameter: 15 },
    { id: 'a', type: 'junction', label: 'J-1', x: 100, y: 0, elevation: 80, demand: 2 }, { id: 'b', type: 'junction', label: 'J-2', x: 200, y: 0, elevation: 79, demand: 3 },
    { id: 'c', type: 'junction', label: 'J-3', x: 200, y: 100, elevation: 78, demand: 1 }, { id: 'd', type: 'junction', label: 'J-4', x: 300, y: 100, elevation: 78, demand: 0 }],
  links: [{ id: 'p1', type: 'pipe', label: 'P-1', from: 't', to: 'a', length: 100, diameter: 200, material: 'DI K7', roughness: 140 }, { id: 'p2', type: 'pipe', label: 'P-2', from: 'a', to: 'b', length: 120, diameter: 110, material: 'HDPE', roughness: 145, minorLoss: 2,
    vertices: [{ x: 200, y: 0 }, { x: 160, y: 10 }, { x: 140, y: 10 }, { x: 100, y: 0 }] }, // drawn from its far end
  { id: 'p3', type: 'pipe', label: 'P-3', from: 'b', to: 'c', length: 100, diameter: 110, material: 'HDPE', roughness: 145 }, { id: 'p4', type: 'pipe', label: 'P-4', from: 'a', to: 'c', length: 150, diameter: 110, material: 'HDPE', roughness: 145 },
  { id: 'p5', type: 'pipe', label: 'P-5', from: 'c', to: 'd', length: 100, diameter: 110, material: 'HDPE', roughness: 145, status: 'closed' }]
});
const EXE = path.join(__dirname, '../src-tauri/sidecar/universal_extractor/wtg_writer.exe');
const run = (args) => { const r = cp.spawnSync(EXE, args, { encoding: 'utf8', maxBuffer: 1 << 28 }); return JSON.parse(r.stdout.trim().split('\n').pop()); };
const tests = {
  'the job has the network as it is, with inside diameters and the bends in order'() {
    const net = loop(), before = copy(net), { job } = W.jobOf(net, 2.5), p = (id) => job.pipes.find((x) => x.id === id);
    assert.deepStrictEqual(net, before, 'the network itself is not touched');
    assert.strictEqual(job.peakFactor, 2.5);
    assert.deepStrictEqual(job.nodes.filter((n) => n.type === 'junction').map((n) => n.demand), [2, 3, 1, 0], 'mean demands');
    assert.deepStrictEqual([p('p1').inner, p('p2').inner], [200, Solver.effectivePipeInnerDiaMm(net.links[1])]);
    assert.deepStrictEqual(p('p2').points.map((q) => q[0]), [100, 140, 160, 200]);
    assert.deepStrictEqual(p('p1').points.length, 2);
    assert.deepStrictEqual(job.pipes.filter((x) => x.closed).map((x) => x.id), ['p5']);
    const t = job.nodes[0];
    assert(t.least === 0.5 && t.first > t.least && t.first < 0.51 && t.full === 5, 'at the peak the tank stands at its lowest level');
  },
  'K stands for the share of minor losses at the flow of that hour'() {
    const net = loop(), { job, results } = W.jobOf(net, 2.5);
    job.pipes.filter((p) => !p.closed).forEach((p) => {
      const q = Math.abs(results.linkResults[p.id].flowLps) / 1000, D = p.inner / 1000, v = q / (Math.PI * D * D / 4), hf = 10.67 * p.length * q ** 1.852 / (p.c ** 1.852 * D ** 4.8704);
      const own = p.id === 'p2' ? 2 : 0;
      assert(Math.abs((p.k - own) * v * v / (2 * 9.80665) - 0.1 * hf) < 1e-6 + 1e-4 * hf, `${p.id}: K ${p.k}`);
      const drop = Math.abs(results.nodeResults[p.from].head - results.nodeResults[p.to].head);
      assert(Math.abs(hf + p.k * v * v / (2 * 9.80665) - drop) < 0.002 + 0.002 * drop, `${p.id}: ${drop} m`);
    });
    delete net.settings.minorLossPct;
    assert.deepStrictEqual(W.jobOf(net, 2.5).job.pipes.map((p) => p.k), [0, 2, 0, 0, 0]);
  },
  'without a design: demands and levels as the screen shows them'() {
    const net = loop(), { job, results } = W.jobOf(net, null);
    assert.strictEqual(job.peakFactor, 1);
    assert.strictEqual(job.nodes[0].first, 4);
    assert.strictEqual(results.nodeResults.b.head, Solver.solveNetwork(net).nodeResults.b.head);
    assert.notStrictEqual(results.nodeResults.b.head, Hand.peakHour(net, 2.5).nodeResults.b.head);
  },
  'coordinates are those of the EPANET file'() {
    const net = Object.assign(loop(), { georef: { enabled: true, mode: 'utm', zone: 43, hemi: 'N', canvasOriginX: 0, canvasOriginY: 0, worldOriginX: 700000, worldOriginY: 2100000, metersPerCanvasPx: 2, locked: true } }), text = Epanet.exportToEPANET(net), { job } = W.jobOf(net, 2);
    const row = text.slice(text.indexOf('[COORDINATES]')).split(/\r?\n/).filter((r) => /^\S+\s+[-\d.]+\s+[-\d.]+/.test(r)).map((r) => r.trim().split(/\s+/));
    job.nodes.forEach((n, i) => assert(Math.abs(n.x - Number(row[i][1])) < 0.02 && Math.abs(n.y - Number(row[i][2])) < 0.02, `${n.id}: ${n.x} ${row[i]}`));
    assert.deepStrictEqual([job.nodes[1].x, job.nodes[1].y], [700200, 2100000], 'UTM metres where the place is known');
  },
  'what a .wtg cannot take yet is refused and named'() {
    assert.strictEqual(W.stopOf(loop()), null);
    assert(/1 pump/.test(W.stopOf(copy(Samples.WATER_PUMPED_OHT)).en));
    const change = (f) => { const n = loop(); f(n); return W.stopOf(n); };
    assert(/1 valve/.test(change((n) => n.links.push({ id: 'v', type: 'valve', valveType: 'PRV', from: 'a', to: 'b' })).en));
    assert(/check valve/.test(change((n) => { n.links[0].checkValve = true; }).en));
    assert(/Darcy/.test(change((n) => { n.settings.formula = 'DW'; }).en));
    assert(/no tank/.test(change((n) => { n.nodes.shift(); n.links.shift(); }).en));
    assert(/no pipes/.test(change((n) => { n.links = []; }).en));
    assert(/no pipes/.test(W.stopOf({ nodes: [], links: [] }).en));
  },
  'the comparison finds a difference and says where'() {
    const net = loop(), { results } = W.jobOf(net, 2.5), said = { computed: true, head: {}, flow: {} };
    net.nodes.slice(1).forEach((n) => { said.head[n.id] = results.nodeResults[n.id].head; });
    net.links.forEach((l) => { said.flow[l.id] = results.linkResults[l.id].flowLps; });
    const good = W.compare(net, results, said);
    assert(good.ok && good.nodes === 3, 'J-4 is behind a closed pipe and has no pressure to compare');
    assert(/Both agree at the peak hour \(×2.5\)/.test(W.reportOf(good, said, 2.5).en) && /no peak factor/.test(W.reportOf(good, said, null).en));
    const off = copy(said); off.head.b -= 0.4;
    const bad = W.compare(net, results, off);
    assert(!bad.ok && bad.at === 'J-2' && /⚠.*0\.40 m \(J-2\)/.test(W.reportOf(bad, off, 2.5).en));
    const none = copy(said); none.head.c = null;
    assert(!W.compare(net, results, none).ok, 'a junction without a result is not an agreement');
    assert.strictEqual(W.compare(net, results, { computed: false }), null);
    assert(/did not compute/.test(W.reportOf(null, { note: 'x' }, 2.5).en));
  },
  'each failure has its words'() {
    assert(/not found on this PC.*INP/.test(W.failureOf({ code: 'not_found', error: 'x' }).en));
    assert(/licence/.test(W.failureOf({ code: 'licence', error: 'x' }).en));
    assert(/version/.test(W.failureOf({ code: 'unsupported', error: 'x' }).en));
    assert(/installed WaterLite only/.test(W.failureOf({ error: 'desktop' }).en));
  },
  'the screen calls only what the parts hand out'() {
    const main = fs.readFileSync(path.join(__dirname, '../src/water/ui/main.js'), 'utf8').replace(/\r/g, ''), from = main.indexOf('async function downloadWtg'), body = main.slice(from, main.indexOf('\n  }\n', from));
    const Bridge = src('io/universal_bridge.js'), called = (re) => [...body.matchAll(re)].map((m) => m[1]);
    assert(called(/WL\.Universal\.(\w+)/g).length === 1 && called(/\bW\.(\w+)\(/g).length >= 5);
    called(/WL\.Universal\.(\w+)/g).forEach((f) => assert.strictEqual(typeof Bridge[f], 'function', f));
    called(/\bW\.(\w+)\(/g).forEach((f) => assert.strictEqual(typeof W[f], 'function', f));
  },
  'WaterGEMS writes and computes the model (where it is installed)'() {
    if (!fs.existsSync(EXE) || !run(['find']).ok) { console.log('       (no wtg_writer.exe or no WaterGEMS here: left out)'); return; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-wtg-'));
    try {
      const net = loop(), { job, results } = W.jobOf(net, 2.5), inp = path.join(dir, 'job.json'), out = path.join(dir, 'लूप.wtg');
      fs.writeFileSync(inp, JSON.stringify(job));
      const said = run(['write', inp, out]);
      assert(said.ok && said.computed, JSON.stringify(said));
      assert(fs.statSync(out).size > 1000 && fs.statSync(`${out}.sqlite`).size > 1e6);
      const c = W.compare(net, results, said);
      assert(c.ok, JSON.stringify(c));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
};
let failed = 0;
Object.entries(tests).forEach(([name, f]) => { try { f(); console.log(`[PASS] ${name}`); } catch (e) { failed++; console.log(`[FAIL] ${name}\n${e.stack}`); } });
process.exit(failed ? 1 : 0);
