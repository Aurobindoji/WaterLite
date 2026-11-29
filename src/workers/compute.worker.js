/**
 * WaterLite v3.0 — Unified Background Compute Web Worker
 * Offloads 50,000-node Water GGA & Gravity Sewer solves from the UI thread.
 */
'use strict';

importScripts('../engine/water/hydraulics.js', '../engine/sewer/hydraulics.js');

self.onmessage = function (ev) {
  const { id, action, payload } = ev.data || {};
  try {
    let result;
    if (action === 'solve_water') {
      result = self.WaterLiteSolver.solveNetwork(payload.network, payload.opts);
    } else if (action === 'solve_sewer') {
      result = self.WaterLiteSewerSolver.solveSewerNetwork(payload.network, payload.opts);
    } else {
      throw new Error(`Unknown worker action: ${action}`);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
