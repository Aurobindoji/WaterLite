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
// Source, pump, tank, PRV to a low part, FCV and a check valve in it
const devices = () => ({
  name: 'Devices', settings: { formula: 'HW' },
  nodes: [{ id: 'r', type: 'reservoir', label: 'CWR', x: 0, y: 0, head: 90 }, { id: 'a', type: 'junction', label: 'J-1', x: 100, y: 0, elevation: 90, demand: 5 },
    { id: 't', type: 'tank', label: 'OHT', x: 200, y: 100, elevation: 110, minLevel: 0.5, maxLevel: 5, initialLevel: 2, diameter: 15 }, { id: 'b', type: 'junction', label: 'J-2', x: 300, y: 0, elevation: 60, demand: 4 },
    { id: 'c', type: 'junction', label: 'J-3', x: 400, y: 0, elevation: 58, demand: 6 }, { id: 'd', type: 'junction', label: 'J-4', x: 500, y: 0, elevation: 57, demand: 3 }],
  links: [{ id: 'pu', type: 'pump', label: 'PMP-1', from: 'r', to: 'a', designFlow: 25, designHead: 30, efficiency: 0.7 }, { id: 'p1', type: 'pipe', label: 'P-1', from: 'a', to: 't', length: 200, diameter: 200, roughness: 140 },
    { id: 'v1', type: 'valve', valveType: 'PRV', label: 'PRV-1', from: 'a', to: 'b', diameter: 150, setting: 25, vertices: [{ x: 100, y: 0 }, { x: 150, y: 20 }, { x: 250, y: 20 }, { x: 300, y: 0 }] },
    { id: 'p2', type: 'pipe', label: 'P-2', from: 'b', to: 'c', length: 300, diameter: 150, roughness: 140 }, { id: 'v2', type: 'valve', valveType: 'FCV', label: 'FCV-1', from: 'b', to: 'd', diameter: 100, setting: 2 },
    { id: 'p3', type: 'pipe', label: 'P-3', from: 'c', to: 'd', length: 300, diameter: 100, roughness: 140 }, { id: 'p4', type: 'pipe', label: 'P-4', from: 'd', to: 'c', length: 350, diameter: 100, roughness: 140, checkValve: true }]
});
const DAY = { pattern: src('core/state.js').defaultDrawOffPattern(), fillHours: '5-12, 13-22', extraLoads: [{ nodeId: 'c', lps: 1 }], fireNodes: [{ nodeId: 'd', lps: 4 }], fireStartHour: 15 };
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
    assert.strictEqual(W.stopOf(copy(Samples.WATER_PUMPED_OHT)), null, 'pumps go');
    assert.strictEqual(W.stopOf(devices()), null, 'valves go');
    const change = (f) => { const n = loop(); f(n); return W.stopOf(n); };
    assert(/Darcy/.test(change((n) => { n.settings.formula = 'DW'; }).en));
    assert(/no tank/.test(change((n) => { n.nodes.shift(); n.links.shift(); }).en));
    assert(/no pipes/.test(change((n) => { n.links = []; }).en));
    assert(/no pipes/.test(W.stopOf({ nodes: [], links: [] }).en));
  },
  'pumps and valves stand between two short pipes, the pump on the curve of WaterLite'() {
    const net = devices(), before = copy(net), { job } = W.jobOf(net, 2), d = (id) => job.devices.find((x) => x.id === id), [pump, prv, fcv] = ['pu', 'v1', 'v2'].map(d);
    assert.deepStrictEqual(net, before);
    job.devices.forEach((x) => assert.deepStrictEqual(job.pipes.filter((p) => p.from === x.key || p.to === x.key).map((p) => [p.length, p.k, p.leaves || p.enters]), [[1, 0, x.key], [1, 0, x.key]]));
    [[pump.q1, pump.h1], [pump.q2, pump.h2]].forEach(([q, h]) => assert(Math.abs(h - (pump.h0 - (pump.h0 - 30) * (q / 25) ** 2)) < 1e-9 && h > 0));
    assert(pump.h0 === 40 && pump.efficiency === 70 && pump.q2 > pump.q1);
    assert.deepStrictEqual([prv.type, prv.setting, fcv.type, fcv.setting], ['PRV', 85, 'FCV', 2], 'the PRV holds a level, the FCV a flow');
    assert.deepStrictEqual(job.pipes.filter((p) => p.enters === prv.key || p.leaves === prv.key).map((p) => p.points.map((q) => q[0])), [[100, 150, 250], [250, 300]], 'the bends stay');
    assert.deepStrictEqual(job.pipes.filter((p) => p.oneWay).map((p) => p.id), ['p4']);
    net.links[0].status = 'closed'; net.links[2].valveType = 'GATE';
    const { job: other } = W.jobOf(net, null);
    assert(other.devices[0].closed && other.devices[1].type === 'open' && other.scenario === 'Demand as Written' && !other.day);
  },
  'the day has pattern, extra demand, fire water and the filling of the tank'() {
    const net = loop(), { job } = W.jobOf(net, 2.5, { pattern: DAY.pattern, fillHours: '5-12, 13-22', extraLoads: [{ nodeId: 'b', lps: 1 }], fireNodes: [{ nodeId: 'd', lps: 4 }] }), day = job.day, list = (id) => day.demands.find((x) => x.id === id).list;
    assert.deepStrictEqual(list('b'), [{ lps: 3, pattern: 'Daily demand' }, { lps: 1, pattern: '' }]);
    assert.deepStrictEqual(list('d'), [{ lps: 4, pattern: 'Fire' }]);
    assert.deepStrictEqual(day.tanks, [{ id: 't', level: 104 }], 'the level the simulation starts at, not that of the peak hour');
    assert.deepStrictEqual(day.changes.map((c) => [c.hour, c.open]), [[5, true], [12, false], [13, true], [22, false]]);
    const fire = day.patterns.find((p) => p.name === 'Fire').factors;
    assert(fire.filter(Boolean).length === 1 && DAY.pattern[fire.indexOf(1)] === Math.max(...DAY.pattern));
    const at3 = W.jobOf(net, 2.5, { pattern: DAY.pattern, fillHours: '5-12, 13-22', fireNodes: [{ nodeId: 'd', lps: 4 }], fireStartHour: 3 }).job.day.patterns.find((p) => p.name === 'Fire').factors;
    assert(at3.indexOf(1) === 3 && at3.filter(Boolean).length === 1, 'the hour the user chose');
    const valve = job.devices.find((x) => x.id === 'fill 1'), given = DAY.pattern.reduce((q, f) => q + 6 * f, 0) + 24;
    assert(valve.closed && valve.type === 'FCV' && Math.abs(valve.setting * 16 - given) < 0.01 * given, `filled in 16 hours: what is drawn in 24 (${valve.setting})`);
    assert(W.jobOf(devices(), 2, DAY).job.day.changes.length === 0, 'a tank that the pump fills has no other source');
  },
  'the day is compared hour by hour, up to an empty tank'() {
    const net = loop(), run = src('engine/water/simulate.js').runSimulation(net, { mode: 'eps', epsHours: 24, pattern: DAY.pattern, fillHours: DAY.fillHours }), said = { dayHead: {} };
    net.nodes.forEach((n) => { said.dayHead[n.id] = run.steps.map((s) => s.res.nodeResults[n.id].head).concat(0); });
    const good = W.compareDay(net, run, said);
    assert(good.ok && good.values === 96 && /24 hours agree/.test(W.reportDay(good, said).en));
    const off = copy(said); off.dayHead.b[7] += 1;
    assert(/⚠.*1\.00 m \(J-2, 07:00\)/.test(W.reportDay(W.compareDay(net, run, off), off).en));
    const none = copy(said); none.dayHead.b[7] = null;
    assert(!W.compareDay(net, run, none).ok);
    // Every junction cut off: the levels of the tank alone are no agreement
    const shut = loop(); shut.links[0].status = 'closed';
    const still = src('engine/water/simulate.js').runSimulation(shut, { mode: 'eps', epsHours: 24, pattern: DAY.pattern, fillHours: DAY.fillHours }), levels = { computed: true, dayHead: { t: Array(25).fill(104) }, head: { a: null, b: null, c: null, d: null }, flow: {} };
    still.steps.forEach((s, h) => { levels.dayHead.t[h] = s.res.nodeResults.t.head; });
    const none24 = W.compareDay(shut, still, levels), noneNow = W.compare(shut, W.jobOf(shut, 2).results, levels);
    assert(!none24.ok && /not compared: no junction has water/.test(W.reportDay(none24, levels).en), JSON.stringify(none24));
    assert(!noneNow.ok && /Nothing was compared: no junction has water.*3 junction\(s\) with demand.*6\.00 L\/s/.test(W.reportOf(noneNow, levels, 2).en), W.reportOf(noneNow, levels, 2).en);
    // Extra demand and fire water at J-4, behind the closed P-5
    const more = W.compareDay(net, run, said, { extraLoads: [{ nodeId: 'd', lps: 3 }, { nodeId: 'b', lps: 1 }], fireNodes: [{ nodeId: 'd', lps: 7 }] });
    assert(more.ok && /24 hours agree.*⚠ Extra demand or fire water stands at 1 junction\(s\) with no way to a source \(J-4, 10\.00 L\/s/.test(W.reportDay(more, said).en), W.reportDay(more, said).en);
    const dry = copy(run); dry.steps[6].tanks[0].dry = true;
    const cut = W.compareDay(net, dry, off);
    assert(cut.ok && cut.empty === 6 && /empty in the hour from 06:00/.test(W.reportDay(cut, off).en));
    dry.steps[0].tanks[0].dry = true;
    assert(/not compared: a tank runs empty in the hour from 00:00/.test(W.reportDay(W.compareDay(net, dry, off), off).en));
    assert(/not compared.*\(oops\)/.test(W.reportDay(W.compareDay(net, run, { dayNote: 'oops' }), { dayNote: 'oops' }).en));
  },
  'the comparison finds a difference and says where'() {
    const net = loop(), { results } = W.jobOf(net, 2.5), said = { computed: true, head: {}, flow: {} };
    net.nodes.slice(1).forEach((n) => { said.head[n.id] = results.nodeResults[n.id].head; });
    net.links.forEach((l) => { said.flow[l.id] = results.linkResults[l.id].flowLps; });
    const good = W.compare(net, results, said);
    assert(good.ok && good.nodes === 3, 'J-4 is behind a closed pipe and has no pressure to compare');
    assert(/Both agree at the peak hour \(×2.5\)/.test(W.reportOf(good, said, 2.5).en) && /no peak factor/.test(W.reportOf(good, said, null).en));
    assert(good.cut.nodes === 0 && !/no way/.test(W.reportOf(good, said, 2.5).en), 'J-4 draws nothing');
    const thirsty = copy(net); thirsty.nodes[4].demand = 3;
    assert(/⚠ 1 junction\(s\) with demand have no way to a source \(J-4, 3\.00 L\/s/.test(W.reportOf(W.compare(thirsty, results, said), said, 2.5).en));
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
      [[loop(), {}], [devices(), DAY]].forEach(([net, more], k) => {
        const day = Object.assign({ pattern: DAY.pattern, fillHours: DAY.fillHours }, more), { job, results } = W.jobOf(net, 2, day), inp = path.join(dir, `job${k}.json`), out = path.join(dir, 'लूप', ['model.wtg', 'seed.wtg'][k]); // names the helper once used for its own files
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(inp, JSON.stringify(job));
        const said = run(['write', inp, out]);
        assert(said.ok && said.computed, JSON.stringify(said));
        assert(fs.statSync(out).size > 1000 && fs.statSync(`${out}.sqlite`).size > 1e6);
        const c = W.compare(net, results, said), d = W.compareDay(net, src('engine/water/simulate.js').runSimulation(net, Object.assign({ mode: 'eps', epsHours: 24 }, day)), said);
        assert(c && c.ok, JSON.stringify(c) + JSON.stringify(said.flow));
        assert(d && d.ok, JSON.stringify(d) + (said.dayNote || ''));
      });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
};
// Their tanks stand 20 m apart: WaterGEMS once gave one the heads of the other
tests['two exports at the same time each get their own results (where WaterGEMS is installed)'] = async () => {
  if (!fs.existsSync(EXE) || !run(['find']).ok) { console.log('       (no wtg_writer.exe or no WaterGEMS here: left out)'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-wtg-'));
  try {
    await Promise.all([90, 110, 130].map((level) => new Promise((done, fail) => {
      const net = loop(), own = path.join(dir, String(level)), day = { pattern: DAY.pattern, fillHours: DAY.fillHours }; net.nodes[0].elevation = level;
      const { job, results } = W.jobOf(net, 2, day), inp = path.join(own, 'job.json'); fs.mkdirSync(own); fs.writeFileSync(inp, JSON.stringify(job));
      cp.execFile(EXE, ['write', inp, path.join(own, 'net.wtg')], { encoding: 'utf8', maxBuffer: 1 << 28 }, (err, out) => {
        try {
          const said = JSON.parse(out.trim().split('\n').pop()), c = W.compare(net, results, said), d = W.compareDay(net, src('engine/water/simulate.js').runSimulation(net, Object.assign({ mode: 'eps', epsHours: 24 }, day)), said);
          assert(c && c.ok && d && d.ok, `${level} m: ${JSON.stringify([c, d, said.error])}`); done();
        } catch (e) { fail(e); }
      });
    })));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
(async () => {
  let failed = 0;
  for (const [name, f] of Object.entries(tests)) { try { await f(); console.log(`[PASS] ${name}`); } catch (e) { failed++; console.log(`[FAIL] ${name}\n${e.stack}`); } }
  process.exit(failed ? 1 : 0);
})();
