// The VFD booster of a tank that is too low: where it goes, the speed it runs at, and what the files for EPANET and WaterGEMS say of it.
const assert = require('assert'), path = require('path');
const src = (f) => require(path.join(__dirname, '../src/water', f));
const Solver = src('engine/water/hydraulics.js'), Booster = src('engine/water/booster.js'), Design = src('engine/water/design.js'), Sim = src('engine/water/simulate.js'), Epanet = src('io/epanet_io.js'), Gems = src('io/watergems_io.js'), Hand = src('engine/water/hand_solution.js');
const CR = { peakFactor: 2.5, minPressureM: 17, maxPressureM: 28 }, PATTERN = [0.4, 0.35, 0.35, 0.5, 1, 1.8, 2.5, 2.2, 1.6, 1.1, 0.9, 0.9, 1, 0.9, 0.8, 0.8, 1, 1.5, 1.9, 1.6, 1, 0.6, 0.5, 0.4];
/** A tank on staging of `stg` m and a line of 12 junctions; the last three stand `rise` m higher. */
function town(stg, rise, more) {
  const nodes = [{ id: 'T', type: 'tank', label: 'ESR-1', x: 0, y: 0, elevation: 100 + stg, groundGl: 100, stagingM: stg, isExisting: true, ohtCapKl: 500, diameter: 12, minLevel: 0.3, maxLevel: 4, initialLevel: 3 }], links = [];
  const pipe = (id, from, to, length, diameter) => ({ id, type: 'pipe', label: id, from, to, length, diameter, roughness: 140, material: 'DI', status: 'open' });
  for (let i = 1; i <= 12; i++) { nodes.push({ id: `J${i}`, type: 'junction', label: `J-${i}`, x: i * 100, y: 0, elevation: 100 + (i > 9 ? rise : 0), demand: 1.2 }); links.push(pipe(`P${i}`, i === 1 ? 'T' : `J${i - 1}`, `J${i}`, 100, 200)); }
  const net = { name: 'vfd', nodes, links, settings: { minorLossPct: 10 } };
  if (more) more(net, pipe);
  return net;
}
const peak = (net, level = 0.3, f = 2.5) => Solver.solveNetwork({ ...net, nodes: net.nodes.map((n) => (n.type === 'junction' ? { ...n, demand: n.demand * f } : { ...n, initialLevel: level })) });
const close = (a, b, d = 0.01) => assert(Math.abs(a - b) <= d, `${a} against ${b}`);
const tests = {
  'most of the area short: at the outlet, with the head of the tank taken off'() {
    const net = town(12, 0), before = JSON.stringify(net), [s] = Booster.suggest(net, CR);
    assert.strictEqual(JSON.stringify(net), before, 'a proposal changes nothing');
    assert(s.place === 'outlet' && s.target === 19 && s.low === 12 && s.after.ok && !s.after.low, JSON.stringify(s));
    close(s.flowLps, 36); assert(s.headM < 19 && s.headM > 7, `${s.headM} m: only what the tank lacks`);
    const pump = Booster.place(net, s), r = peak(net), l = r.linkResults[pump.id];
    assert(pump.from === 'T' && net.links.find((x) => x.id === 'P1').from === pump.to);
    assert.strictEqual(net.nodes.find((n) => n.id === pump.to).elevation, 100, 'on the ground, not up at the floor of the tank');
    close(r.summary.minPressure, 19); assert(l.vfd === 'holds' && l.speed <= 1 && l.speed > 0.9);
    assert.deepStrictEqual(Booster.suggest(net, CR), []);
  },
  'a few junctions short: on their branch alone'() {
    const net = town(21, 6), [s] = Booster.suggest(net, CR);
    assert(s.place === 'branch' && s.linkId === 'P10' && s.low === 3, JSON.stringify(s)); close(s.flowLps, 9);
    const pump = Booster.place(net, s), r = peak(net);
    close(Math.min(...['J10', 'J11', 'J12'].map((id) => r.nodeResults[id].pressure)), 19); assert(r.nodeResults.J9.pressure < 19 && pump.from === 'J9');
  },
  'a tank with several pipes: all of them start behind the pump'() {
    const net = town(12, 0, (n, pipe) => n.links.push(pipe('PX', 'T', 'J3', 300, 150))), pump = Booster.place(net, Booster.suggest(net, CR)[0]);
    assert.deepStrictEqual(net.links.filter((l) => l.from === 'T' || l.to === 'T').map((l) => l.id), [pump.id]); close(peak(net).summary.minPressure, 19);
  },
  'only for a tank of fixed height: existing, or new and locked'() {
    const fresh = (lock) => town(12, 0, (n) => Object.assign(n.nodes[0], { isExisting: false, label: 'Proposed', lockStaging: lock }));
    assert.strictEqual(Booster.suggest(fresh(false), CR).length, 0); assert.strictEqual(Booster.suggest(fresh(true), CR).length, 1);
    const net = town(12, 0), pump = Booster.place(net, Booster.suggest(net, CR)[0]);
    assert.deepStrictEqual(Booster.wrongTanks(net, pump), []);
    net.nodes[0].isExisting = false; assert.strictEqual(Booster.wrongTanks(net, pump).length, 1); net.nodes[0].lockStaging = true; assert.strictEqual(Booster.wrongTanks(net, pump).length, 0);
    net.nodes[0].type = 'reservoir'; assert.strictEqual(Booster.wrongTanks(net, pump), null);
  },
  'two sources in the same pipes: no proposal, and a pump there says it cannot hold'() {
    const net = town(12, 0, (n, pipe) => { n.nodes.push({ id: 'R', type: 'reservoir', label: 'R', x: 1300, y: 0, head: 112 }); n.links.push(pipe('PR', 'R', 'J12', 100, 150)); });
    assert.strictEqual(Booster.suggest(net, CR)[0].why, 'shared');
    net.links.push({ id: 'V', type: 'pump', label: 'V', from: 'T', to: 'J1', designFlow: 20, designHead: 8, vfd: true, vfdTarget: 19 }); net.links.shift();
    const r = peak(net); assert(r.warnings.some((w) => /fed by another way/.test(w))); assert.strictEqual(r.linkResults.V.speed, 1);
  },
  'not faster than its full speed, and off where gravity is enough'() {
    const net = town(12, 0), pump = Booster.place(net, Booster.suggest(net, CR)[0]);
    pump.designHead = 5; let r = peak(net); assert(r.linkResults[pump.id].vfd === 'full' && r.linkResults[pump.id].speed === 1 && r.summary.minPressure < 19 && r.warnings.some((w) => /full speed/.test(w)));
    pump.designHead = 10; net.nodes[0].elevation = 125; r = peak(net); const l = r.linkResults[pump.id];
    assert(l.vfd === 'bypass' && l.powerKw === 0 && r.summary.totalPumpPowerKw < 1e-9); close(l.pumpHead, 0, 1e-3); close(r.nodeResults[pump.to].head, 125.3);
  },
  'the design sizes its duty again, unless the user has entered it'() {
    const net = town(12, 0), pump = Booster.place(net, Booster.suggest(net, CR)[0]);
    let d = Design.runWaterDesign(net, { ...CR }); assert(d.allPass && net.links.find((l) => l.id === 'P12').diameter < 200); close(d.results.summary.minPressure, 19, 0.01);
    delete pump.dutyAuto; pump.designHead = 30; d = Design.runWaterDesign(net, { ...CR }); assert(d.allPass && pump.designHead === 30); close(d.results.summary.minPressure, 19, 0.01);
  },
  'the EPANET file has the speed of each hour and comes back as a VFD'() {
    const net = town(12, 0), pump = Booster.place(net, Booster.suggest(net, CR)[0]), day = { pattern: PATTERN, fillHours: '5-12, 13-22' }, speeds = Sim.vfdSpeeds(net, day).get(pump.id);
    assert(speeds.length === 24 && speeds[6] === Math.max(...speeds) && speeds[2] < 0.7);
    const text = Epanet.exportToEPANET(net, PATTERN, day.fillHours, {}), back = Epanet.parseEPANET(text, 'x'), got = (back.network || back).links.find((l) => l.type === 'pump');
    assert(/HEAD PC_1 PATTERN WLVFD_1/.test(text) && text.split('\n').filter((x) => /^WLVFD_1/.test(x)).length === 4);
    assert(got.vfd === true && got.vfdTarget === 19 && got.designHead === pump.designHead && !back.warnings.some((w) => /one speed/.test(w)), JSON.stringify(back.warnings));
    assert(Epanet.parseEPANET(text.replace(/WaterLite VFD:/, 'x'), 'x').warnings.some((w) => /one speed/.test(w)), 'a pattern of another program is still told');
    assert(!/WLVFD/.test(Epanet.exportToEPANET({ ...net, links: net.links.map((l) => ({ ...l, vfd: undefined })) }, PATTERN, day.fillHours, {})));
    const { job } = Gems.jobOf(net, 2.5, day), d = job.devices.find((x) => x.id === pump.id);
    close(d.speed, peak(net).linkResults[pump.id].speed, 1e-9); assert.deepStrictEqual(job.day.speeds[0].list, speeds.map((v) => Number(v.toFixed(6))));
  },
  'a pump has no length: it is no fault of the network'() {
    const Layout = src('engine/common/layout.js'), net = town(12, 0); Booster.place(net, Booster.suggest(net, CR)[0]);
    const found = Object.keys(Layout).filter((k) => /problem|diagnos|check|validate/i.test(k) && typeof Layout[k] === 'function').flatMap((k) => { const r = Layout[k](net); return (Array.isArray(r) ? r : (r && r.problems) || []); });
    assert(!found.some((p) => p.kind === 'zero_len'), JSON.stringify(found)); net.links[0].length = 0;
    assert(Object.keys(Layout).filter((k) => /problem|diagnos|check|validate/i.test(k) && typeof Layout[k] === 'function').some((k) => JSON.stringify(Layout[k](net)).includes('zero_len')), 'a pipe without length still is');
  },
  'in the bypass the flow stays inside the curve that the files have'() {
    const net = town(12, 0), pump = Booster.place(net, Booster.suggest(net, CR)[0]), day = { pattern: PATTERN, fillHours: '5-12, 13-22' };
    net.nodes.filter((n) => n.type === 'tank').forEach((t) => { t.elevation += 13; t.stagingM += 13; });
    const run = Sim.runSimulation(net, { ...day, mode: 'eps', epsHours: 24 }), speeds = Sim.vfdSpeeds(net, day).get(pump.id), h0 = pump.designHead * 4 / 3, end = pump.designFlow * 2;
    speeds.forEach((v, h) => { const r = run.steps[h].res.linkResults[pump.id], s = Number(v.toFixed(6)), lift = h0 * (s * s - (r.flowLps / end) ** 2); assert.strictEqual(r.vfd, 'bypass'); assert(s * end > r.flowLps && lift < 0.002, `${h}: ${lift}`); });
  },
  'the calculation by hand takes the same speed'() {
    const net = town(12, 0, (n, pipe) => n.links.push(pipe('PX', 'J2', 'J6', 500, 150))); Booster.place(net, Booster.suggest(net, CR)[0]);
    const r = Hand.peakHour(net, 2.5); close(r.summary.minPressure, 19);
const h = Hand.solve(net, Hand.supplies(net, r)[0], r, 2.5); assert(h.ok, h.reason);
    assert(h.worstP < 0.02, `${h.worstP} m`);
  }
};
let failed = 0;
Object.entries(tests).forEach(([name, run]) => { try { run(); console.log(`[PASS] ${name}`); } catch (e) { failed++; console.log(`[FAIL] ${name}\n       ${e.stack.split('\n').slice(0, 4).join('\n       ')}`); } });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
