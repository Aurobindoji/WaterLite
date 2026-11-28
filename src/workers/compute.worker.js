/**
 * WaterLite v2 Background Compute Worker
 * Runs 50,000-node Hydraulic Solving (Steady / 24h EPS) and 45 MB+ DXF Parsing off the main UI thread!
 */
'use strict';

importScripts('../../solver.js', '../../sewer_solver.js', '../../dxf_importer.js');

self.onmessage = function (e) {
  const { id, task, payload } = e.data || {};
  try {
    let result = null;
    if (task === 'solveSteady') {
      result = self.WaterLiteSolver.solveNetwork(payload.network);
    } else if (task === 'solveEPS') {
      result = self.WaterLiteSolver.solveEPS(payload.network);
    } else if (task === 'solveSewer') {
      result = self.WaterLiteSewer.solveSewerNetwork(payload.network);
    } else if (task === 'parseDXF') {
      result = self.WaterLiteDXF.parseDXF(payload.text);
    } else if (task === 'buildDXF') {
      result = self.WaterLiteDXF.buildNetworkFromDXF(payload.parsed, payload.options);
    } else {
      throw new Error('Unknown worker task: ' + task);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
