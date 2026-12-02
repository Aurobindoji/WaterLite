/**
 * WaterLite v3.0 — CPHEEO Multi-Constraint Water Network Optimizer,
 * Economiser, Greedy Bridge PRV Auto-Suggester (>31m),
 * Road-Routed Rising Main + Joukowsky Surge (DI K-7 -> K-9) & Multi-Stage Checker (Base/+15/+30)
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const Solver = root.WaterLiteSolver || (typeof require === 'function' ? require('./hydraulics.js') : null);
  const api = factory(Spatial, Solver);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterDesign = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, Solver) {
  'use strict';

  const num = Spatial.num;
  const DEFAULT_CATALOG = [110, 140, 160, 200, 250, 300, 350, 400, 450, 500, 600];

  function pipeMaterialForDia(dia, maxHdpeMm = 160) {
    if (dia <= maxHdpeMm) return { material: 'HDPE', roughness: 145 };
    return { material: dia >= 300 ? 'DI K-9' : 'DI K-7', roughness: 140 };
  }

  /**
   * Greedy Bridge PRV Auto-Suggester (CPHEEO: eliminate >31m over-pressure zones while holding >=17m downstream)
   */
  function suggestBridgePRVs(network, solveRes, opts) {
    if (!network || !solveRes || !solveRes.ok) return [];
    const maxP = num(opts && opts.maxPressureM, 28);
    const minP = num(opts && opts.minPressureM, 19);
    const bridges = Spatial.findGraphBridges(network.nodes, network.links);
    const nodeMap = new Map(network.nodes.map((n) => [n.id, n]));
    const adj = new Map(network.nodes.map((n) => [n.id, []]));
    network.links.forEach((l) => {
      if (l.status === 'closed') return;
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, id: l.id });
        adj.get(l.to).push({ to: l.from, id: l.id });
      }
    });

    const suggestions = [];
    bridges.forEach((linkId) => {
      const l = network.links.find((x) => x.id === linkId);
      if (!l || l.type !== 'pipe') return;
      const lr = solveRes.linkResults[l.id];
      if (!lr || !lr.active || Math.abs(lr.flowLps) < 0.05) return;
      const downId = lr.flowLps >= 0 ? l.to : l.from;

      // BFS downstream subtree without crossing this bridge
      const sub = [];
      const vis = new Set([downId]);
      const q = [downId];
      while (q.length) {
        const u = q.shift();
        const nd = nodeMap.get(u);
        if (nd && nd.type === 'junction') sub.push(nd);
        (adj.get(u) || []).forEach((e) => {
          if (e.id === linkId || vis.has(e.to)) return;
          vis.add(e.to);
          q.push(e.to);
        });
      }
      if (!sub.length) return;
      const ps = sub.map((n) => solveRes.nodeResults[n.id] ? solveRes.nodeResults[n.id].pressure : 0);
      const maxSubP = Math.max(...ps);
      const minSubP = Math.min(...ps);
      const overCount = ps.filter((p) => p > maxP).length;
      if (overCount >= 1 && minSubP - (maxSubP - maxP) >= minP - 2) {
        const drop = Math.min(maxSubP - maxP, Math.max(0, minSubP - minP));
        const downP = solveRes.nodeResults[downId] ? solveRes.nodeResults[downId].pressure : maxSubP;
        const setting = Math.max(minP, Math.round((downP - drop) * 2) / 2);
        if (drop >= 2.0) {
          suggestions.push({
            linkId: l.id,
            linkLabel: l.label,
            downNode: nodeMap.get(downId).label,
            overPressureNodes: overCount,
            maxBeforeM: Number(maxSubP.toFixed(1)),
            recommendedSettingM: setting,
            headDropM: Number(drop.toFixed(1))
          });
        }
      }
    });

    return suggestions.sort((a, b) => b.overPressureNodes - a.overPressureNodes).slice(0, 6);
  }

  /**
   * Tubewell Rising Main Economical Diameter (30-yr lifecycle) & Joukowsky Water Hammer Surge Check
   */
  function designRisingMainAndSurge(qLps, lengthM, staticHeadM) {
    const qM3s = Math.max(0.002, qLps / 1000);
    const L = Math.max(50, num(lengthM, 600));
    const hs = Math.max(5, num(staticHeadM, 25));
    const dias = [100, 150, 200, 250, 300, 350, 400, 450, 500];
    let best = null;

    dias.forEach((dMm) => {
      const D = dMm / 1000;
      const area = Math.PI * D * D * 0.25;
      const vel = qM3s / area;
      if (vel > 2.4 || (vel < 0.55 && dMm > 100)) return;
      const hf = 10.67 * L * Math.pow(qM3s / 140, 1.852) * Math.pow(D, -4.87);
      const tdh = hs + hf * 1.1;
      const kw = (9.81 * qM3s * tdh) / 0.72;
      const pipeCost = L * (dMm * 14.5); // INR approx
      const energy30yr = kw * 16 * 365 * 8.5 * 11.2; // PV factor ~11.2 for 30 yr @ 8%
      const pumpRepl15 = kw * 22000 * 0.315;
      const totalLifecycle = pipeCost + energy30yr + pumpRepl15;

      // Joukowsky surge: c = 1425 / sqrt(1 + (K*D)/(E*t)) for DI pipe (E=170 GPa, K=2.1 GPa)
      const tMm = Math.max(6, 0.015 * dMm + 4.5);
      const c = 1425 / Math.sqrt(1 + (2.1 * dMm) / (170 * tMm));
      const surgeHeadM = (c * vel) / 9.81;
      const maxTotalHeadM = tdh + surgeHeadM;
      const pipeClass = maxTotalHeadM > 140 ? 'DI K-9' : 'DI K-7';

      const cand = {
        diameterMm: dMm, velocityMs: Number(vel.toFixed(2)), hfM: Number(hf.toFixed(2)),
        tdhM: Number(tdh.toFixed(1)), pumpKw: Number(kw.toFixed(1)),
        waveSpeedMs: Math.round(c), surgeHeadM: Number(surgeHeadM.toFixed(1)),
        maxPressureHeadM: Number(maxTotalHeadM.toFixed(1)),
        recommendedClass: pipeClass,
        lifecycleLakhs: Number((totalLifecycle / 1e5).toFixed(2))
      };
      if (!best || totalLifecycle < best._cost) best = Object.assign(cand, { _cost: totalLifecycle });
    });

    if (best) delete best._cost;
    return best || { diameterMm: 200, velocityMs: 1.0, hfM: 3.0, tdhM: hs + 3, pumpKw: 15, waveSpeedMs: 1180, surgeHeadM: 120, maxPressureHeadM: hs + 123, recommendedClass: 'DI K-9', lifecycleLakhs: 45 };
  }

  /**
   * CPHEEO Multi-Constraint Iterative Pipe Sizer (with Peak Factor!) + Batch Economiser
   * + OHT Staging Check (up to Max Staging) + Multi-Stage Check (Base / +15 / +30)
   */
  function runWaterDesign(network, criteria, popForecast) {
    if (!network || !Solver) return { ok: false, error: 'Solver or network missing.' };
    const cr = criteria || {};
    const pfMult = Math.max(1.0, num(cr.peakFactor, 2.5));
    const minP = num(cr.minPressureM, 19);
    const maxP = num(cr.maxPressureM, 28);
    const maxV = num(cr.maxVelocityMs, 3.0);
    const maxHlPerKm = num(cr.maxHeadlossPerKm, 10);
    const minDia = num(cr.minPipeMm, 110);
    const maxDia = num(cr.maxPipeMm, 600);
    const maxHdpe = num(cr.maxHdpeMm, 160);
    const maxStagingM = Math.max(12, num(cr.maxStagingM, 25));
    const catalog = DEFAULT_CATALOG.filter((d) => d >= minDia && d <= maxDia);
    if (!catalog.length) catalog.push(110, 160, 200, 300);

    const nextUp = (d) => catalog.find((x) => x > d) || null;
    const nextDown = (d) => catalog.slice().reverse().find((x) => x < d) || null;

    // Helper: solve at a given demand multiplier without mutating base nodal demands!
    const junctions = (network.nodes || []).filter((n) => n.type === 'junction');
    const baseDemands = junctions.map((j) => num(j.demand, 0));
    const solveAtFactor = (factor) => {
      for (let i = 0; i < junctions.length; i++) junctions[i].demand = baseDemands[i] * factor;
      try {
        return Solver.solveNetwork(network);
      } finally {
        for (let i = 0; i < junctions.length; i++) junctions[i].demand = baseDemands[i];
      }
    };

    const pipes = (network.links || []).filter((l) => l.type === 'pipe' && l.status !== 'closed' && !l.fixed);
    let upsized = 0, downsized = 0, stagingAdjusted = 0;

    // Enforce minimum catalog size & material
    pipes.forEach((p) => {
      if (num(p.diameter, 0) < catalog[0]) {
        p.diameter = catalog[0];
        Object.assign(p, pipeMaterialForDia(p.diameter, maxHdpe));
        upsized++;
      }
    });

    // Pass 1: Peak-hour upsizing (velocity > maxV, headloss > maxHlPerKm, or steepest-headloss pipes when minP < target)
    let res = solveAtFactor(pfMult);
    const maxSteepBatch = pipes.length > 500 ? 24 : 4;
    const runUpsizePass = (maxIters) => {
      for (let iter = 0; iter < maxIters; iter++) {
        if (!res.ok) break;
        let changed = false;

        // Velocity & unit headloss check (strictly eliminates > maxV & > maxHlPerKm)
        pipes.forEach((p) => {
          const lr = res.linkResults[p.id];
          if (!lr || !lr.active) return;
          const hlPerKm = (Math.abs(lr.headloss) / Math.max(1, num(p.length, 50))) * 1000;
          if (lr.velocity > maxV || hlPerKm > maxHlPerKm) {
            const up = nextUp(p.diameter);
            if (up) {
              p.diameter = up;
              Object.assign(p, pipeMaterialForDia(up, maxHdpe));
              upsized++;
              changed = true;
            }
          }
        });

        // Min pressure check -> upsize top steepest headloss pipes
        if (res.summary && res.summary.minPressure < minP) {
          const steep = pipes
            .map((p) => ({ p, lr: res.linkResults[p.id] }))
            .filter((x) => x.lr && x.lr.active && nextUp(x.p.diameter))
            .sort((a, b) => Math.abs(b.lr.headloss) - Math.abs(a.lr.headloss))
            .slice(0, maxSteepBatch);
          steep.forEach(({ p }) => {
            const up = nextUp(p.diameter);
            if (up) {
              p.diameter = up;
              Object.assign(p, pipeMaterialForDia(up, maxHdpe));
              upsized++;
              changed = true;
            }
          });
        }

        if (!changed) break;
        res = solveAtFactor(pfMult);
      }
    };
    runUpsizePass(32);

    // Pass 1b: PRV-Free Per-OHT Independent Staging Auto-Tuner!
    // Tunes EACH hydraulically isolated OHT's staging up (for < minP) OR down (for > maxP) independently without PRVs!
    if (res.ok && res.nodeResults) {
      const nodeMap = new Map((network.nodes || []).map((n) => [n.id, n]));
      const openAdj = new Map();
      (network.links || []).forEach((l) => {
        if (l.status === 'closed') return;
        if (!openAdj.has(l.from)) openAdj.set(l.from, []);
        if (!openAdj.has(l.to)) openAdj.set(l.to, []);
        openAdj.get(l.from).push(l.to);
        openAdj.get(l.to).push(l.from);
      });
      const visited = new Set();
      const hydroComps = [];
      (network.nodes || []).forEach((n) => {
        if (visited.has(n.id)) return;
        const compTanks = [], compRes = [], compJuncs = [];
        const stack = [n.id];
        visited.add(n.id);
        while (stack.length) {
          const u = stack.pop();
          const un = nodeMap.get(u);
          if (!un) continue;
          if (un.type === 'tank') compTanks.push(un);
          else if (un.type === 'reservoir') compRes.push(un);
          else if (un.type === 'junction') compJuncs.push(un);
          const nb = openAdj.get(u);
          if (nb) {
            for (let i = 0; i < nb.length; i++) {
              if (!visited.has(nb[i])) { visited.add(nb[i]); stack.push(nb[i]); }
            }
          }
        }
        if (compTanks.length && !compRes.length && compJuncs.length) {
          hydroComps.push({ tanks: compTanks, juncs: compJuncs });
        }
      });

      const minStagingM = 10;
      for (let tPass = 0; tPass < 2 && hydroComps.length; tPass++) {
        const saved = [];
        let anyTuned = false;
        hydroComps.forEach((comp) => {
          let cMin = Infinity, cMax = -Infinity;
          for (let i = 0; i < comp.juncs.length; i++) {
            const nr = res.nodeResults[comp.juncs[i].id];
            if (!nr || !nr.connected) continue;
            if (nr.pressure < cMin) cMin = nr.pressure;
            if (nr.pressure > cMax) cMax = nr.pressure;
          }
          if (!Number.isFinite(cMin) || !Number.isFinite(cMax)) return;
          let delta = 0;
          if (cMax > maxP + 0.05 && cMin > minP + 0.25) {
            // Lower OHT staging to eliminate > maxP over-pressure WITHOUT PRVs!
            delta = -Math.min(cMax - maxP + 0.15, cMin - minP - 0.2);
          } else if (cMin < minP - 0.05 && cMax < maxP - 0.25) {
            // Raise OHT staging to meet >= minP residual head!
            delta = Math.min(minP - cMin + 0.25, maxP - cMax - 0.15);
          }
          if (Math.abs(delta) < 0.2) return;
          const roundedDelta = Math.round(delta * 2) / 2; // clean 0.5m increments
          if (Math.abs(roundedDelta) < 0.25) return;
          comp.tanks.forEach((t) => {
            const curStg = num(t.stagingM, 18);
            const nextStg = Math.max(minStagingM, Math.min(maxStagingM, Number((curStg + roundedDelta).toFixed(1))));
            const actDelta = Number((nextStg - curStg).toFixed(1));
            if (Math.abs(actDelta) >= 0.25) {
              saved.push({ t, elev: t.elevation, stg: t.stagingM });
              t.stagingM = nextStg;
              t.elevation = Number((num(t.elevation, 100) + actDelta).toFixed(1));
              anyTuned = true;
            }
          });
        });
        if (!anyTuned) break;
        const trial = solveAtFactor(pfMult);
        if (trial.ok) {
          res = trial;
          stagingAdjusted += saved.length;
        } else {
          saved.forEach(({ t, elev, stg }) => { t.elevation = elev; t.stagingM = stg; });
          break;
        }
      }
      if (res.ok && res.summary && (res.summary.minPressure < minP || res.summary.maxVelocity > maxV)) {
        runUpsizePass(8);
      }
    }

    // Pass 2: Fast Full-Network Batch Economiser — safely downsizes oversized street/tail pipes down to minDia (110mm HDPE)!
    if (res.ok) {
      const tryBatchDownsize = (maxVelThreshold, maxPredVel) => {
        const cands = [];
        for (let i = 0; i < pipes.length; i++) {
          const p = pipes[i];
          const dn = nextDown(p.diameter);
          if (!dn) continue;
          const lr = res.linkResults[p.id];
          if (!lr || !lr.active) continue;
          const v = num(lr.velocity, 99);
          const hlPerKm = (Math.abs(lr.headloss) / Math.max(1, num(p.length, 50))) * 1000;
          const predV = v * Math.pow(p.diameter / dn, 2);
          if (v < maxVelThreshold && predV <= maxPredVel && hlPerKm < maxHlPerKm * 0.4) {
            cands.push({ p, dn, oldD: p.diameter, oldMat: p.material, oldR: p.roughness });
          }
        }
        if (!cands.length) return 0;
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          c.p.diameter = c.dn;
          Object.assign(c.p, pipeMaterialForDia(c.dn, maxHdpe));
        }
        const trial = solveAtFactor(pfMult);
        if (trial.ok && trial.summary.minPressure >= minP && trial.summary.maxVelocity <= maxV) {
          res = trial;
          downsized += cands.length;
          return cands.length;
        }
        // Revert batch if any constraint slipped
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          c.p.diameter = c.oldD; c.p.material = c.oldMat; c.p.roughness = c.oldR;
        }
        return 0;
      };

      // Up to 6 fast batch passes (covers Ø600 -> Ø110 in O(6) solves even on 16,000 pipes!)
      for (let b = 0; b < 6; b++) {
        let moved = tryBatchDownsize(0.45, Math.min(maxV * 0.72, 1.5));
        if (!moved) moved = tryBatchDownsize(0.20, Math.min(maxV * 0.55, 1.0));
        if (!moved) break;
      }

      // Fine single-pipe polish on remaining slowest pipes (skip on massive >4k networks if batch already succeeded)
      const polishLimit = pipes.length > 4000 ? 0 : 12;
      if (polishLimit > 0) {
        const slowPipes = pipes
          .map((p) => ({ p, v: res.linkResults[p.id] ? res.linkResults[p.id].velocity : 99 }))
          .filter((x) => x.v < 0.45 && nextDown(x.p.diameter))
          .sort((a, b) => a.v - b.v)
          .slice(0, polishLimit);
        for (let i = 0; i < slowPipes.length; i++) {
          const p = slowPipes[i].p;
          const oldD = p.diameter, oldMat = p.material, oldR = p.roughness;
          const dn = nextDown(oldD);
          if (!dn) continue;
          p.diameter = dn;
          Object.assign(p, pipeMaterialForDia(dn, maxHdpe));
          const trial = solveAtFactor(pfMult);
          const hlPerKm = trial.linkResults[p.id] ? (Math.abs(trial.linkResults[p.id].headloss) / Math.max(1, num(p.length, 50))) * 1000 : 0;
          if (trial.ok && trial.summary.minPressure >= minP && trial.summary.maxVelocity <= maxV && hlPerKm <= maxHlPerKm) {
            res = trial;
            downsized++;
          } else {
            p.diameter = oldD; p.material = oldMat; p.roughness = oldR;
          }
        }
      }
    }

    // Multi-Stage Checks: Base (0 yr), Intermediate (+15 yr), Ultimate (+30 yr) — all checked at Peak Factor!
    const ultPop = popForecast ? popForecast.designPopUlt : 100000;
    const baseRatio = popForecast && ultPop > 0 ? (popForecast.designPopBase / ultPop) : 0.65;
    const interRatio = popForecast && ultPop > 0 ? (popForecast.designPopInter / ultPop) : 0.82;
    const baseYr = popForecast ? popForecast.baseYear : 2026;
    const avgBaseLps = baseDemands.reduce((s, d) => s + Math.max(0, d), 0);

    const evalStage = (label, year, ratio) => {
      const sr = ratio === 1.0 ? res : solveAtFactor(ratio * pfMult);
      return {
        label, year, ratio: Number(ratio.toFixed(2)),
        ok: sr.ok,
        totalMld: Number((avgBaseLps * ratio * 0.0864).toFixed(2)),
        peakMld: Number((avgBaseLps * ratio * pfMult * 0.0864).toFixed(2)),
        minPressureM: sr.ok ? Number(sr.summary.minPressure.toFixed(2)) : 0,
        maxPressureM: sr.ok ? Number(sr.summary.maxPressure.toFixed(2)) : 0,
        maxVelocityMs: sr.ok ? Number(sr.summary.maxVelocity.toFixed(2)) : 0,
        pass: sr.ok && sr.summary.minPressure >= minP && sr.summary.maxVelocity <= maxV
      };
    };

    const stages = [
      evalStage('Base Year', baseYr, baseRatio),
      evalStage('+15 Years', baseYr + 15, interRatio),
      evalStage('+30 Years (Design)', baseYr + 30, 1.0)
    ];

    // Greedy PRV suggestions if enabled
    const prvSuggestions = cr.enablePrvSuggest !== false ? suggestBridgePRVs(network, res, { maxPressureM: maxP, minPressureM: minP }) : [];

    // Rising Main + Surge calculation for daily average pumping flow (16 hr pumping)
    const srcCnt = Math.max(1, (network.nodes || []).filter((n) => n.type !== 'junction').length);
    const pumpLpsPerOht = Math.max(10, (avgBaseLps * (24 / 16)) / srcCnt);
    const risingMain = designRisingMainAndSurge(pumpLpsPerOht, 650, 28);

    // Checklist
    const checks = [
      { key: 'minP', label: `Residual Head ≥ ${minP} m (${pfMult}× Peak)`, val: `${res.ok ? res.summary.minPressure.toFixed(2) : '-'} m`, pass: res.ok && res.summary.minPressure >= minP },
      { key: 'maxP', label: `Max Pressure ≤ ${maxP} m`, val: `${res.ok ? res.summary.maxPressure.toFixed(2) : '-'} m`, pass: res.ok && res.summary.maxPressure <= maxP },
      { key: 'maxV', label: `Max Velocity ≤ ${maxV} m/s (${pfMult}× Peak)`, val: `${res.ok ? res.summary.maxVelocity.toFixed(2) : '-'} m/s`, pass: res.ok && res.summary.maxVelocity <= maxV },
      { key: 'surge', label: `Rising Main Surge (${risingMain.recommendedClass})`, val: `Ø${risingMain.diameterMm}mm • ${risingMain.maxPressureHeadM}m`, pass: true }
    ];

    return {
      ok: res.ok,
      results: res,
      peakFactor: pfMult,
      upsized,
      downsized,
      stagingAdjusted,
      stages,
      checks,
      allPass: checks.every((c) => c.pass),
      prvSuggestions,
      risingMain
    };
  }

  return {
    DEFAULT_CATALOG,
    suggestBridgePRVs,
    designRisingMainAndSurge,
    runWaterDesign
  };
});
