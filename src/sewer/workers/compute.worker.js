/**
 * WaterLite v3.0 — Unified Background Compute Web Worker
 * Solves, designs and simulates large networks (50,000 nodes) beside the UI thread, so that the window stays alive.
 */
'use strict';

importScripts('../engine/sewer/hydraulics.js');

// Design and simulation need more of the engines; loaded with the first of them
let enginesLoaded = false;
function engines() {
  if (!enginesLoaded) {
    importScripts('../core/spatial.js', '../engine/common/layout.js', '../engine/common/zone_geom.js', '../engine/common/population.js',
      '../engine/sewer/rates.js', '../engine/sewer/zoning.js', '../engine/sewer/design.js', '../engine/sewer/dpr_sewer.js');
    enginesLoaded = true;
  }
  return self.WL;
}

const ACTIONS = {
  solve_sewer: ({ network, opts }) => self.WaterLiteSewerSolver.solveSewerNetwork(network, opts),
  // A design changes the network it is given, so the network goes back with the result
  design_sewer: ({ network, args }) => ({ value: engines().SewerDesign.runSewerDesign(network, ...args), network }),
  zone_sewer: ({ network, args }) => ({ value: engines().SewerZoning.compareSewerZoningOptions(network, ...args) })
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
