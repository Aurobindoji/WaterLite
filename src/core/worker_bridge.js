/**
 * WaterLite v2 Async Compute Bridge
 * Automatically runs heavy hydraulic solves (> 400 nodes) and large DXF parses in a Web Worker
 * so the UI never freezes, with seamless synchronous fallback on restricted file:// browsers or tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WaterLiteCompute = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  let worker = null;
  let workerUnavailable = false;
  let nextReqId = 1;
  const pending = new Map();

  function getWorker() {
    if (workerUnavailable || typeof Worker === 'undefined') return null;
    if (worker) return worker;
    try {
      worker = new Worker('src/workers/compute.worker.js');
      worker.onmessage = (e) => {
        const { id, ok, result, error } = e.data || {};
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        if (ok) entry.resolve(result);
        else entry.reject(new Error(error || 'Worker compute error'));
      };
      worker.onerror = () => {
        // Gracefully fall back to synchronous main-thread engine if file:// blocks Workers
        workerUnavailable = true;
        if (worker) {
          try { worker.terminate(); } catch (_) {}
          worker = null;
        }
        pending.forEach((entry) => entry.reject(new Error('WORKER_FALLBACK')));
        pending.clear();
      };
      return worker;
    } catch (_) {
      workerUnavailable = true;
      return null;
    }
  }

  function runInWorker(task, payload) {
    return new Promise((resolve, reject) => {
      const w = getWorker();
      if (!w) {
        reject(new Error('WORKER_FALLBACK'));
        return;
      }
      const id = nextReqId++;
      pending.set(id, { resolve, reject });
      try {
        w.postMessage({ id, task, payload });
      } catch (_) {
        pending.delete(id);
        workerUnavailable = true;
        reject(new Error('WORKER_FALLBACK'));
      }
    });
  }

  async function solveNetworkAsync(network, mode = 'steady') {
    const nodeCount = (network && network.nodes) ? network.nodes.length : 0;
    const taskName = mode === 'eps' ? 'solveEPS' : mode === 'sewer' ? 'solveSewer' : 'solveSteady';
    // Small networks (< 400 nodes) solve in < 2ms synchronously; offload large networks to Worker!
    if (nodeCount >= 400 && !workerUnavailable && typeof Worker !== 'undefined') {
      try {
        return await runInWorker(taskName, { network });
      } catch (err) {
        if (err.message !== 'WORKER_FALLBACK') throw err;
      }
    }
    if (mode === 'sewer') {
      return self.WaterLiteSewer.solveSewerNetwork(network);
    }
    return mode === 'eps'
      ? self.WaterLiteSolver.solveEPS(network)
      : self.WaterLiteSolver.solveNetwork(network);
  }

  async function parseDxfAsync(text) {
    if (text && text.length > 500000 && !workerUnavailable && typeof Worker !== 'undefined') {
      try {
        return await runInWorker('parseDXF', { text });
      } catch (err) {
        if (err.message !== 'WORKER_FALLBACK') throw err;
      }
    }
    return self.WaterLiteDXF.parseDXF(text);
  }

  async function buildDxfAsync(parsed, options) {
    const lineCount = parsed && parsed.raw && parsed.raw.lines ? parsed.raw.lines.length : 0;
    if (lineCount > 1500 && !workerUnavailable && typeof Worker !== 'undefined') {
      try {
        return await runInWorker('buildDXF', { parsed, options });
      } catch (err) {
        if (err.message !== 'WORKER_FALLBACK') throw err;
      }
    }
    return self.WaterLiteDXF.buildNetworkFromDXF(parsed, options);
  }

  return {
    solveNetworkAsync,
    parseDxfAsync,
    buildDxfAsync
  };
});
