/**
 * WaterLite v3.0 — Unified Background Compute Web Worker
 * Solves, designs and simulates large networks (50,000 nodes) beside the UI thread, so that the window stays alive.
 */
'use strict';

importScripts('../engine/water/hydraulics.js', '../engine/sewer/hydraulics.js');

// Design and simulation need more of the engines; loaded with the first of them
let enginesLoaded = false;
function engines() {
  if (!enginesLoaded) {
    importScripts('../core/spatial.js', '../engine/common/layout.js', '../engine/common/zone_geom.js', '../engine/common/population.js',
      '../engine/water/zoning.js', '../engine/water/design.js', '../engine/water/simulate.js', '../engine/sewer/zoning.js', '../engine/sewer/design.js', '../engine/sewer/dpr_sewer.js',
      // zoning compares the places of a new tank by the cost of pipes and tank
      '../engine/water/dpr_water.js', '../engine/intze/cad_primitives.js', '../engine/intze/bar_schedule.js', '../engine/intze/intze.js');
    enginesLoaded = true;
  }
  return self.WL;
}

const ACTIONS = {
  solve_water: ({ network, opts }) => self.WaterLiteSolver.solveNetwork(network, opts),
  solve_sewer: ({ network, opts }) => self.WaterLiteSewerSolver.solveSewerNetwork(network, opts),
  // A design changes the network it is given, so the network goes back with the result
  design_water: ({ network, args }) => ({ value: engines().WaterDesign.runWaterDesign(network, ...args), network }),
  design_sewer: ({ network, args }) => ({ value: engines().SewerDesign.runSewerDesign(network, ...args), network }),
  zone_sewer: ({ network, args }) => ({ value: engines().SewerZoning.compareSewerZoningOptions(network, ...args) }),
  simulate_water: ({ network, args }) => ({ value: engines().WaterSim.runSimulation(network, ...args) }),
  // Beside the window there is time to compare places in every zone of a large town
  zone_water: ({ network, args: [opts] }) => ({ value: engines().WaterZoning.runWaterZoning(network, Object.assign({}, opts, { siteBudget: 120000 })) })
};

self.onmessage = function (ev) {
  const { id, action, payload } = ev.data || {};
  try {
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) throw new Error(`Unknown worker action: ${action}`);
    self.postMessage({ id, ok: true, result: ACTIONS[action](payload) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
