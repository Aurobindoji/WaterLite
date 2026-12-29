// Whole towns made up for the tests: streets, people, loads, zones, tanks, wells and the design, worked out as the app does it.
const rng = (seed) => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const shuffled = (list, rnd) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

/** The same town as another file would list it: other ids, another order, half of the pipes drawn from the other end. */
const relisted = (net, seed = 5) => {
  const rnd = rng(seed), id = {};
  shuffled(net.nodes.map((n) => n.id), rnd).forEach((old, i) => { id[old] = `q${i}`; });
  net.nodes.forEach((n) => { n.id = id[n.id]; });
  net.links.forEach((l, i) => { l.from = id[l.from]; l.to = id[l.to]; l.id = `k${(i * 7919) % 99991}`; if (rnd() < 0.5) [l.from, l.to] = [l.to, l.from]; });
  shuffled(net.nodes, rnd); shuffled(net.links, rnd);
};

function streets(o, pipe) {
  const rnd = rng(o.seed), net = { name: 'Mock', settings: {}, nodes: [], links: [] };
  for (let i = 0; i < o.w; i++) for (let j = 0; j < o.h; j++) {
    const id = `n${i}_${j}`, add = (from) => net.links.push(Object.assign({ id: `${from}>${id}`, label: `P${net.links.length + 1}`, type: 'pipe', from, to: id, length: o.step + Math.round(rnd() * 9), status: 'open' }, pipe));
    net.nodes.push({ id, label: `J${i}-${j}`, type: 'junction', x: i * o.step + rnd() * 9, y: j * o.step + rnd() * 9, elevation: Number((o.ground(i, j) + rnd() * 0.3).toFixed(2)), demand: 0 });
    if (i && (j % 4 === 0 || rnd() < 0.7)) add(`n${i - 1}_${j}`);
    if (j) add(`n${i}_${j - 1}`);
  }
  return net;
}

/** o: { w, h, step, relief, pop, seed, noDesign }; change(net) before anything is worked out. */
function water(options, change) {
  const o = Object.assign({ w: 16, h: 12, step: 80, relief: 3, pop: 40000, seed: 7 }, options), at = (f) => require(`../src/water/${f}`);
  const State = at('core/state.js'), Pop = at('engine/common/population.js'), Zoning = at('engine/water/zoning.js'), Design = at('engine/water/design.js');
  o.ground = (i, j) => 100 + o.relief * (0.5 + 0.35 * Math.sin(i / 5) + 0.15 * Math.cos(j / 4));
  const net = streets(o, { diameter: 110, material: 'HDPE', roughness: 145 }), st = State.store;
  if (change) change(net);
  Object.assign(st, { module: 'water', projectName: 'Mock Town', network: State.ensureNetworkArrays(net) });
  State.resetPopulation('sample'); State.resetCriteria();
  Object.assign(st.population, { directUltPop: o.pop, cityUltPop: o.pop, lastForecast: null });
  const pf = Pop.forecastForState(st), cr = st.waterCriteria;
  Pop.applyNodalDemands(st.network, Pop.loadsFor(st.network, st.population, pf).make());
  State.setZoning(Zoning.runWaterZoning(st.network, Object.assign({}, cr, { totalPop: pf.designPopUlt, totalDemandMld: pf.ultMld, cityPop: pf.cityPop.ult,
    basis: { lpcd: pf.lpcd, floatingPct: pf.floatingPct, lossPct: pf.lossPct, mld: pf.ultMld, midPop: pf.designPopInter, year: pf.ultYear } })));
  Zoning.applyZoningToNetwork(st.network, st.zoning, true);
  Zoning.placeTubewellsAndRisingMains(st.network, st.zoning, { twSpacingM: 200 });
  const run = () => { const d = Design.runWaterDesign(st.network, cr, pf, { loadStage: 'ult' }); State.setDesign(d); return d; };
  return { st, net: st.network, pf, cr, run, design: o.noDesign ? null : run(), State, Pop, Zoning, Design };
}

function sewer(options, change) {
  const o = Object.assign({ w: 24, h: 18, step: 45, relief: 6, pop: 60000, seed: 7 }, options), at = (f) => require(`../src/sewer/${f}`);
  const State = at('core/state.js'), Pop = at('engine/common/population.js'), Design = at('engine/sewer/design.js'), Dpr = at('engine/sewer/dpr_sewer.js');
  o.ground = (i, j) => 100 + o.relief * ((o.w - i) / o.w * 0.6 + 0.25 * Math.sin(i / 4) + 0.15 * Math.cos(j / 3));
  const net = streets(o, { diameter: 200, material: 'RCC NP3' }), st = State.store;
  net.nodes.push({ id: 'O', label: 'STP', type: 'outfall', x: o.w * o.step, y: 0, elevation: 99 });
  net.links.push({ id: 'X', label: 'SX', type: 'pipe', from: `n${o.w - 1}_0`, to: 'O', length: o.step, diameter: 200, material: 'RCC NP3', status: 'open' });
  if (change) change(net);
  Object.assign(st, { module: 'sewer', projectName: 'Mock Town', network: State.ensureNetworkArrays(net) });
  State.resetPopulation('sample');
  Object.assign(st.population, { directUltPop: o.pop, cityUltPop: o.pop, lastForecast: null });
  const pf = Pop.forecastForState(st), cr = st.sewerCriteria;
  Pop.applyNodalDemands(st.network, Pop.loadsFor(st.network, st.population, pf, pf.ultMld).make());
  const design = Design.runSewerDesign(st.network, cr, pf, { loadStage: 'ult' });
  State.setDesign ? State.setDesign(design) : (st.design = design);
  return { st, net: st.network, pf, cr, design, State, Pop, Design, Dpr };
}

module.exports = { water, sewer, relisted, rng };
