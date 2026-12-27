/* Results that used to be wrong without a word: weak soil, failed tanks, PRV beside its pipe, own demands, simulation, DPR. */
const assert = require('assert');
const State = require('../src/core/state.js'), Samples = require('../src/core/samples.js'), Layout = require('../src/engine/common/layout.js');
const Intze = require('../src/engine/intze/intze.js'), Zoning = require('../src/engine/water/zoning.js'), Sim = require('../src/engine/water/simulate.js');
const Solver = require('../src/engine/water/hydraulics.js'), Dpr = require('../src/engine/water/dpr_water.js'), Design = require('../src/engine/water/design.js');
const tests = {
  'weak soil is designed with its own SBC'() {
    const at = (sbc) => Intze.designIntzeTank({ capacityKl: 1000, stagingM: 20, sbcKpa: sbc, enforceCpheeoSwd: true });
    const d = at(40);
    assert.strictEqual(d.inputs.sbcKpa, 40);
    assert(d.loads.actualBearingKpa <= 40 * 1.02 && d.checks.bearingSafe && d.warnings.some((w) => /SBC 40/.test(w)));
    assert(d.totals.totalConcM3 > at(50).totals.totalConcM3, 'a weaker soil needs a bigger raft');
    assert.throws(() => at(15), /SBC 15/);
  },
  'usual tanks pass, others are said to fail'() {
    [100, 500, 1000, 2000, 3000].forEach((kl) => assert.deepStrictEqual(Intze.failedChecks(Intze.designIntzeTank({ capacityKl: kl, stagingM: 20, sbcKpa: 120, enforceCpheeoSwd: true, autoRaiseFreeboard: true })), [], `${kl} KL`));
    assert(Intze.failedChecks(Intze.designIntzeTank({ capacityKl: 5000, stagingM: 20, sbcKpa: 120, enforceCpheeoSwd: true, autoRaiseFreeboard: true })).includes('wallCrackSafe'));
    const high = Intze.designIntzeTank({ capacityKl: 1000, stagingM: 45, sbcKpa: 120, enforceCpheeoSwd: true });
    assert(Intze.failedChecks(high).includes('inputsAsAsked') && high.warnings.some((w) => /45/.test(w)));
  },
  'a PRV or pump goes into the pipe, which keeps its length'() {
    ['valve', 'pump'].forEach((type) => [false, true].forEach((turned) => {
      const net = Samples.getSample('water_gravity'), p = net.links.find((l) => l.type === 'pipe' && net.nodes.find((n) => n.id === l.from).type === 'junction');
      const len = p.length, count = net.links.length, up = turned ? p.to : p.from, down = turned ? p.from : p.to;
      const total = () => net.links.reduce((s, l) => s + (l.type === 'pipe' ? l.length : 0), 0), before = total();
      const n = Layout.insertInPipe(net, p.id, { id: 'X', type, label: 'X', valveType: 'PRV', setting: 20, diameter: p.diameter, designFlow: 45, designHead: 30 }, down);
      const x = net.links.find((l) => l.id === 'X');
      assert(n && p.length === len && total() === before && net.links.length === count + 1);
      assert.deepStrictEqual([x.from, x.to], type === 'pump' ? [up, n.id] : [n.id, down]);
      assert(!net.links.some((l) => l !== x && [l.from, l.to].includes(up) && [l.from, l.to].includes(down)), 'no way round it');
      assert(Solver.solveNetwork(net).ok);
    }));
  },
  'a suggested PRV brings the pressure below it to its setting'() {
    const net = Samples.getSample('water_gravity'), night = JSON.parse(JSON.stringify(net));
    night.nodes.forEach((n) => { if (n.demand) n.demand *= 0.3; });
    const sug = Design.suggestBridgePRVs(night, Solver.solveNetwork(night), { maxPressureM: 28, minPressureM: 17 })[0];
    assert(sug && sug.downId);
    Layout.insertInPipe(night, sug.linkId, { id: 'V', type: 'valve', label: 'V', valveType: 'PRV', setting: sug.recommendedSettingM, diameter: 150 }, sug.downId);
    const p = Solver.solveNetwork(night).nodeResults[sug.downId].pressure;
    assert(Math.abs(p - sug.recommendedSettingM) < 0.5, `${p} for ${sug.recommendedSettingM}`);
  },
  'own demands are known from those of the population, through undo too'() {
    const st = State.store;
    st.module = 'water'; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity')); State.resetPopulation('sample');
    assert(State.ownLoads() && !State.ownLoads().kept, 'loads that came with the network');
    State.keepOwnLoads(); assert(State.ownLoads().kept);
    State.snapshotNetwork();
    st.network.nodes.forEach((n) => { if (n.type === 'junction') n.demand = 3; }); st.population.loadStage = 'ult'; State.markLoads();
    assert.strictEqual(State.ownLoads(), null);
    st.network.nodes.find((n) => n.type === 'junction').demand = 4; assert(State.ownLoads(), 'one changed by hand');
    State.undo(); assert(State.ownLoads(), 'after undo they are the own ones again');
  },
  'a changed limit makes design and zoning out of date'() {
    const st = State.store;
    State.resetCriteria(); State.setDesign({ ok: true }); State.setZoning({ ok: true, zones: [] });
    assert(!State.designIsStale() && !State.zoningIsStale() && State.waterDesignState() === 'current');
    st.waterCriteria.minPressureM = 22; assert(State.designIsStale() && State.waterDesignState() === 'outdated');
    st.waterCriteria.minPressureM = 17; assert(!State.designIsStale());
    st.waterCriteria.maxOzPop = 20000; assert(State.zoningIsStale() && !State.designIsStale());
    State.setDesign(null); assert.strictEqual(State.waterDesignState(), 'missing');
  },
  'filling hours over midnight'() {
    const h = Zoning.parseFillingWindows('22-5');
    assert.deepStrictEqual(h.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 3, 4, 22, 23]);
    assert.deepStrictEqual(Zoning.parseFillingWindows('5-12, 13-22').filter(Boolean).length, 16);
    assert.strictEqual(Zoning.parseFillingWindows('0-24').filter(Boolean).length, 24);
    assert(Zoning.fillingWindowsOk('22-5') && !Zoning.fillingWindowsOk('night') && !Zoning.fillingWindowsOk('5-12, x'));
  },
  'a simulation says whether it passes'() {
    const run = Sim.runSimulation(Samples.getSample('water_gravity'), { mode: 'eps', epsHours: 24, pattern: State.defaultDrawOffPattern(), peakFactor: 6 });
    const v = Sim.verdict(run, { minP: 17, maxP: 28 });
    assert(run.ok && !v.pass && v.reasons.length && v.reasons.every((r) => r.hi && r.en));
    assert(Sim.verdict({ loadCases: [{ name: 'Average', ok: true, minP: 18, maxP: 25, res: {} }] }, { minP: 17, maxP: 28 }).pass);
    assert(/ m Min</.test(Sim.buildSimChartSVG(run, 22)) && /22 m Min/.test(Sim.buildSimChartSVG(run, 22)));
  },
  'the water DPR says when there is no design'() {
    const net = Samples.getSample('water_gravity'), at = (s) => Dpr.computeWaterDpr(net, null, null, {}, 'T', s);
    assert(/NOT A FINAL COST/.test(at('missing').notes[0].en) && /NOT A FINAL COST/.test(at('outdated').notes[0].en) && at('current').notFinal === 0);
    assert(Dpr.buildWaterDprXlsx(at('missing')).length > 1000);
  }
};
tests['the open work comes back after an update, and no saved project is overwritten'] = () => {
  const mem = new Map(); let room = Infinity;
  global.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), removeItem: (k) => mem.delete(k),
    setItem: (k, v) => { if (String(v).length > room) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } mem.set(k, String(v)); } };
  const st = State.store;
  st.module = 'water'; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity')); st.projectName = 'Town'; State.resetPopulation('sample');
  assert.strictEqual(State.openKept(), null);
  State.saveCurrentProject('Town'); State.markWorkClean();
  const was = st.network.links[0].length; st.network.links[0].length = was + 50; st.activeTab = 'design';
  assert(State.keepForUpdate('1.0.0').ok);
  assert.strictEqual(State.listSavedProjects().Town.network.links[0].length, was, 'the saved project is as it was');
  st.network = State.ensureNetworkArrays({ nodes: [], links: [] }); st.projectName = 'x'; st.activeTab = 'project';
  const kept = State.openKept();
  assert(kept.unsaved && kept.tab === 'design' && kept.from === '1.0.0' && st.projectName === 'Town' && st.network.links[0].length === was + 50);
  State.dropKept(); assert.strictEqual(State.openKept(), null);
  room = 10; assert(!State.keepForUpdate('1.0.0').ok, 'nothing could be kept: the update must not start');
  delete global.localStorage;
};
let failed = 0;
Object.keys(tests).forEach((k) => { try { tests[k](); console.log(`  [PASS] ${k}`); } catch (e) { failed++; console.log(`  [FAIL] ${k}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); } });
process.exit(failed ? 1 : 0);
