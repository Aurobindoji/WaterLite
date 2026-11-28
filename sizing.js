/**
 * WaterLite Auto-Diameter / Pipe Sizing Assistant
 * Iteratively selects commercial pipe diameters to keep:
 *  - Pipe velocities within [minVelocity, maxVelocity] (default 0.6 – 2.0 m/s)
 *  - Junction pressures >= targetMinPressure (default 15 m)
 * Works seamlessly with both Hazen-Williams (HW) and Darcy-Weisbach (DW) solvers.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./solver.js'));
  } else {
    root.WaterLiteSizer = factory(root.WaterLiteSolver);
  }
})(typeof self !== 'undefined' ? self : this, function (Solver) {
  'use strict';

  const CATALOG_PRESETS = {
    standard: [50, 63, 75, 90, 110, 125, 140, 150, 160, 180, 200, 225, 250, 280, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000, 1200],
    hdpe_di: [63, 75, 90, 110, 125, 140, 160, 180, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000],
    di_is8329: [80, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 750, 800, 900, 1000, 1100, 1200],
    rural_small: [50, 63, 75, 90, 110, 125, 140, 160, 180, 200, 225, 250, 300]
  };

  function parseCatalog(input, minDia, maxDia) {
    let list;
    if (Array.isArray(input) && input.length > 0) {
      list = input.map(Number);
    } else if (typeof input === 'string' && CATALOG_PRESETS[input]) {
      list = CATALOG_PRESETS[input].slice();
    } else if (typeof input === 'string') {
      list = input.split(/[\s,;]+/).map(Number);
    } else {
      list = CATALOG_PRESETS.standard.slice();
    }
    const clean = Array.from(new Set(list.filter((d) => Number.isFinite(d) && d >= 20 && d <= 3000))).sort((a, b) => a - b);
    const bounded = clean.filter((d) => d >= (minDia || 20) && d <= (maxDia || 3000));
    return bounded.length > 0 ? bounded : (clean.length > 0 ? clean : CATALOG_PRESETS.standard);
  }

  function nearestIndex(catalog, dia) {
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < catalog.length; i++) {
      const diff = Math.abs(catalog[i] - dia);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function smallestDiaForMaxVel(catalog, qM3s, maxVel, minIdx) {
    const reqArea = Math.abs(qM3s) / Math.max(maxVel, 0.1);
    const reqDiaMm = Math.sqrt((4 * reqArea) / Math.PI) * 1000.0;
    for (let i = Math.max(0, minIdx); i < catalog.length; i++) {
      if (catalog[i] >= reqDiaMm) return i;
    }
    return catalog.length - 1;
  }

  function applyAutoMaterial(link) {
    if (Number(link.diameter) <= 200) {
      link.material = 'HDPE';
      link.roughness = 140;
      link.roughnessDW = 0.05;
    } else {
      link.material = 'DI';
      link.roughness = 130;
      link.roughnessDW = 0.1;
    }
  }

  function countViolations(net, res, minP, minV, maxV) {
    let lowP = 0;
    let highV = 0;
    let lowV = 0;
    (net.nodes || []).forEach((n) => {
      if (n.type !== 'junction') return;
      const r = res.nodeResults[n.id];
      if (r && r.connected && r.pressure < minP - 0.05) lowP++;
    });
    (net.links || []).forEach((l) => {
      if (l.type !== 'pipe') return;
      const r = res.linkResults[l.id];
      if (!r || !r.active) return;
      if (r.velocity > maxV + 0.01) highV++;
      else if (Math.abs(r.flowLps) > 0.05 && r.velocity < minV - 0.01) lowV++;
    });
    return { lowP, highV, lowV };
  }

  function summarizeDiameters(links) {
    const map = new Map();
    links.forEach((l) => {
      if (l.type !== 'pipe') return;
      const d = Number(l.diameter) || 0;
      map.set(d, (map.get(d) || 0) + (Number(l.length) || 0));
    });
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([diameter, lengthM]) => ({ diameter, lengthM: +lengthM.toFixed(1) }));
  }

  /**
   * Run iterative Auto-Diameter optimization on a cloned copy of `network`.
   * Never mutates the original network; returns preview + proposed diameters map.
   */
  function autoSizeNetwork(network, opts = {}) {
    if (!network || !Array.isArray(network.links) || network.links.length === 0) {
      return { ok: false, error: 'Network has no pipes to size.' };
    }

    const minVel = Math.max(0.05, Number(opts.minVelocity ?? 0.6));
    const maxVel = Math.max(minVel + 0.1, Number(opts.maxVelocity ?? 2.0));
    const minPress = Number(opts.minPressure ?? network.settings?.minPressure ?? 15);
    const minDia = Math.max(25, Number(opts.minDiameter ?? 75));
    const maxDia = Math.max(minDia, Number(opts.maxDiameter ?? 1000));
    const allowDownsize = opts.allowDownsize !== false;
    const autoMaterial = Boolean(opts.autoMaterial);
    const maxIters = Math.max(2, Math.min(20, Number(opts.maxIterations ?? 12)));
    const catalog = parseCatalog(opts.catalog || 'standard', minDia, maxDia);

    const work = JSON.parse(JSON.stringify(network));
    work.settings = work.settings || {};
    work.settings.minPressure = minPress;
    work.settings.maxVelocity = maxVel;

    const initialRes = Solver.solveNetwork(work);
    if (!initialRes.ok) {
      return { ok: false, error: (initialRes.errors && initialRes.errors[0]) || 'Initial hydraulic solve failed.' };
    }

    const origPipes = new Map();
    work.links.forEach((l) => {
      if (l.type === 'pipe') {
        const lr = initialRes.linkResults[l.id];
        origPipes.set(l.id, {
          diameter: Number(l.diameter) || 150,
          material: l.material || '',
          roughness: l.roughness,
          roughnessDW: l.roughnessDW,
          velocity: lr && lr.active ? lr.velocity : 0,
          flowLps: lr && lr.active ? Math.abs(lr.flowLps) : 0
        });
      }
    });

    const beforeViol = countViolations(work, initialRes, minPress, minVel, maxVel);
    const beforeDiaSummary = summarizeDiameters(work.links);

    // Track per-pipe index in catalog and prevent ping-pong oscillation
    const pipeIdx = new Map();
    const lockedUp = new Set(); // pipes upsized for pressure should not be downsized back!
    const reasonMap = new Map();

    work.links.forEach((l) => {
      if (l.type === 'pipe') {
        pipeIdx.set(l.id, nearestIndex(catalog, Number(l.diameter) || 150));
      }
    });

    // Precompute adjacency for tracing upstream pipes feeding low-pressure nodes
    const nodePipes = new Map();
    work.links.forEach((l) => {
      if (l.type !== 'pipe') return;
      if (!nodePipes.has(l.from)) nodePipes.set(l.from, []);
      if (!nodePipes.has(l.to)) nodePipes.set(l.to, []);
      nodePipes.get(l.from).push(l);
      nodePipes.get(l.to).push(l);
    });

    let curRes = initialRes;
    let itersRun = 0;

    for (let iter = 0; iter < maxIters; iter++) {
      itersRun = iter + 1;
      let changedThisIter = 0;

      const curMinP = curRes.summary.minPressure !== null ? curRes.summary.minPressure : minPress;
      const pressureDeficit = curMinP < minPress - 0.05;

      // Phase 1: Velocity Constraint Pass
      for (let i = 0; i < work.links.length; i++) {
        const l = work.links[i];
        if (l.type !== 'pipe' || l.status === 'closed') continue;
        const lr = curRes.linkResults[l.id];
        if (!lr || !lr.active) continue;

        const qM3s = Math.abs(lr.flowLps) / 1000.0;
        const curI = pipeIdx.get(l.id);

        if (lr.velocity > maxVel + 0.01 && curI < catalog.length - 1) {
          const targetI = Math.max(curI + 1, smallestDiaForMaxVel(catalog, qM3s, maxVel * 0.96, curI + 1));
          pipeIdx.set(l.id, targetI);
          l.diameter = catalog[targetI];
          if (autoMaterial) applyAutoMaterial(l);
          lockedUp.add(l.id);
          reasonMap.set(l.id, 'High velocity (> max V)');
          changedThisIter++;
        } else if (
          allowDownsize &&
          !pressureDeficit &&
          curMinP > minPress + 2.5 &&
          !lockedUp.has(l.id) &&
          curI > 0 &&
          qM3s > 1e-5 &&
          lr.velocity < minVel - 0.02
        ) {
          // Verify that stepping down 1 catalog size won't exceed maxVelocity
          const nextD = catalog[curI - 1] / 1000.0;
          const nextV = qM3s / ((Math.PI * nextD * nextD) / 4);
          if (nextV <= maxVel * 0.92) {
            pipeIdx.set(l.id, curI - 1);
            l.diameter = catalog[curI - 1];
            if (autoMaterial) applyAutoMaterial(l);
            reasonMap.set(l.id, 'Low velocity (economy downsize)');
            changedThisIter++;
          }
        }
      }

      // Phase 2: Pressure Deficit Bottleneck Upsizing Pass
      if (pressureDeficit) {
        // Identify low-pressure junctions and trace upstream along flow direction to find high-headloss bottlenecks
        const lowNodes = new Set();
        work.nodes.forEach((n) => {
          if (n.type !== 'junction') return;
          const nr = curRes.nodeResults[n.id];
          if (nr && nr.connected && nr.pressure < minPress - 0.05) lowNodes.add(n.id);
        });

        // BFS backwards against flow direction from all deficient nodes
        const visited = new Set(lowNodes);
        const queue = Array.from(lowNodes);
        const upstreamPipeSet = new Set();
        let head = 0;
        while (head < queue.length) {
          const u = queue[head++];
          const inc = nodePipes.get(u) || [];
          for (let k = 0; k < inc.length; k++) {
            const l = inc[k];
            const lr = curRes.linkResults[l.id];
            if (!lr || !lr.active || Math.abs(lr.flowLps) < 1e-4) continue;
            // Check if flow enters node u from the other end v
            const flowFromTo = lr.flowLps >= 0;
            const srcNode = flowFromTo ? l.from : l.to;
            const dstNode = flowFromTo ? l.to : l.from;
            if (dstNode === u) {
              upstreamPipeSet.add(l);
              if (!visited.has(srcNode)) {
                visited.add(srcNode);
                queue.push(srcNode);
              }
            }
          }
        }

        // Rank upstream candidate pipes by total headloss (m) & unit headloss (m/km)
        const candidates = Array.from(upstreamPipeSet)
          .filter((l) => pipeIdx.get(l.id) < catalog.length - 1)
          .map((l) => {
            const lr = curRes.linkResults[l.id];
            return {
              link: l,
              score: (lr ? lr.headloss : 0) + (lr ? lr.unitHeadloss * 0.15 : 0)
            };
          })
          .filter((c) => c.score > 0.05)
          .sort((a, b) => b.score - a.score);

        // Upsize top ~25% (at least 1, capped at 30 per pass) bottleneck pipes by +1 commercial step
        const stepCount = Math.min(30, Math.max(1, Math.ceil(candidates.length * 0.25)));
        for (let k = 0; k < Math.min(stepCount, candidates.length); k++) {
          const l = candidates[k].link;
          const curI = pipeIdx.get(l.id);
          if (curI < catalog.length - 1) {
            pipeIdx.set(l.id, curI + 1);
            l.diameter = catalog[curI + 1];
            if (autoMaterial) applyAutoMaterial(l);
            lockedUp.add(l.id);
            reasonMap.set(l.id, 'Low pressure bottleneck');
            changedThisIter++;
          }
        }
      }

      if (changedThisIter === 0) break;

      const nextRes = Solver.solveNetwork(work);
      if (!nextRes.ok) break;
      curRes = nextRes;

      const vNow = countViolations(work, curRes, minPress, minVel, maxVel);
      if (vNow.lowP === 0 && vNow.highV === 0 && (!allowDownsize || vNow.lowV === 0)) {
        break;
      }
    }

    const afterViol = countViolations(work, curRes, minPress, minVel, maxVel);
    const afterDiaSummary = summarizeDiameters(work.links);

    const changes = [];
    let upsized = 0;
    let downsized = 0;
    const proposedByLinkId = {};

    work.links.forEach((l) => {
      if (l.type !== 'pipe') return;
      const orig = origPipes.get(l.id);
      if (!orig) return;
      if (Number(l.diameter) !== orig.diameter) {
        const lr = curRes.linkResults[l.id];
        const isUp = Number(l.diameter) > orig.diameter;
        if (isUp) upsized++; else downsized++;
        proposedByLinkId[l.id] = {
          diameter: l.diameter,
          material: l.material,
          roughness: l.roughness,
          roughnessDW: l.roughnessDW
        };
        changes.push({
          id: l.id,
          label: l.label,
          length: l.length,
          oldDia: orig.diameter,
          newDia: l.diameter,
          oldVel: +orig.velocity.toFixed(2),
          newVel: lr && lr.active ? +lr.velocity.toFixed(2) : 0,
          flowLps: lr && lr.active ? +Math.abs(lr.flowLps).toFixed(2) : 0,
          reason: reasonMap.get(l.id) || (isUp ? 'Upsized' : 'Downsized')
        });
      }
    });

    return {
      ok: true,
      iterations: itersRun,
      constraints: { minVel, maxVel, minPress, minDia, maxDia },
      before: {
        minPressure: initialRes.summary.minPressure,
        maxPressure: initialRes.summary.maxPressure,
        maxVelocity: initialRes.summary.maxVelocity,
        violations: beforeViol,
        diameterSummary: beforeDiaSummary
      },
      after: {
        minPressure: curRes.summary.minPressure,
        maxPressure: curRes.summary.maxPressure,
        maxVelocity: curRes.summary.maxVelocity,
        violations: afterViol,
        diameterSummary: afterDiaSummary
      },
      summary: {
        totalPipes: origPipes.size,
        pipesChanged: changes.length,
        upsized,
        downsized
      },
      changes,
      proposedByLinkId
    };
  }

  function applySizingResult(network, sizingResult) {
    if (!network || !sizingResult || !sizingResult.ok || !sizingResult.proposedByLinkId) return 0;
    let applied = 0;
    network.links.forEach((l) => {
      const prop = sizingResult.proposedByLinkId[l.id];
      if (prop && l.type === 'pipe') {
        l.diameter = prop.diameter;
        if (prop.material) l.material = prop.material;
        if (prop.roughness !== undefined) l.roughness = prop.roughness;
        if (prop.roughnessDW !== undefined) l.roughnessDW = prop.roughnessDW;
        applied++;
      }
    });
    return applied;
  }

  return {
    CATALOG_PRESETS,
    parseCatalog,
    autoSizeNetwork,
    applySizingResult
  };
});
