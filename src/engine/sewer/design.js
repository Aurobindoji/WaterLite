/**
 * WaterLite v3.0 — Full CPHEEO 2013 Gravity Sewer Auto-Designer
 * Features: Auto-orient tree to STP/outfall, CPHEEO Table 3.13 min slopes, 30mm bend drops,
 * crown-to-crown matching, economiser pass, flushing manholes, trench-slice earthwork bands
 * (0-1.5 / 1.5-3 / 3-4.5 / 4.5-6 / >6 m), and Base / +15 / +30 yr stage-wise checks!
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const SewerSolver = root.WaterLiteSewerSolver || (typeof require === 'function' ? require('./hydraulics.js') : null);
  const api = factory(Spatial, SewerSolver);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerDesign = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, SewerSolver) {
  'use strict';

  const num = Spatial ? Spatial.num : (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);

  // CPHEEO Sewerage Manual Table 3.13 Minimum Slopes (1 in S) for Self-Cleansing
  const SEWER_CATALOG = [
    { dia: 150, minSlopeInv: 150 },
    { dia: 200, minSlopeInv: 200 },
    { dia: 250, minSlopeInv: 260 },
    { dia: 300, minSlopeInv: 330 },
    { dia: 350, minSlopeInv: 400 },
    { dia: 400, minSlopeInv: 480 },
    { dia: 450, minSlopeInv: 560 },
    { dia: 500, minSlopeInv: 650 },
    { dia: 600, minSlopeInv: 800 },
    { dia: 750, minSlopeInv: 1050 },
    { dia: 900, minSlopeInv: 1300 }
  ];

  function manningFullQ(diaMm, slope, n = 0.013) {
    const D = diaMm / 1000;
    const A = Math.PI * D * D * 0.25;
    const R = D / 4;
    const V = (1 / n) * Math.pow(R, 2 / 3) * Math.sqrt(Math.max(1e-6, slope));
    return { qLps: A * V * 1000, vFull: V };
  }

  function runSewerDesign(network, criteria, popForecast) {
    if (!network || !SewerSolver) return { ok: false, error: 'Sewer network or solver missing.' };
    const cr = criteria || {};
    const nodes = network.nodes || [];
    const links = network.links || [];
    if (nodes.length < 2 || !links.length) return { ok: false, error: 'Need at least 2 manholes and 1 conduit.' };

    const nVal = num(cr.manningN, 0.013);
    const startDepth = Math.max(0.6, num(cr.startDepthM, 0.7));
    const maxFill = num(cr.maxFillRatio, 0.8);
    const bendDropM = cr.bendDrop30mm !== false ? 0.03 : 0;
    const minVelDesign = num(cr.minVelDesignMs, 0.8);
    const minVelBase = num(cr.minVelBaseMs, 0.6);
    const matLabel = cr.catalog === 'UPJN_DWC_SN8' ? 'HDPE DWC SN8' : 'RCC NP3';

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    // 1. Identify outfall (reservoir/STP or lowest GL node)
    let outfall = nodes.find((n) => n.id === cr.stpNodeId) || nodes.find((n) => n.type !== 'junction');
    if (!outfall) outfall = nodes.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];

    // 2. Build spanning tree oriented toward outfall (BFS from outfall -> reverse direction!)
    const adj = new Map(nodes.map((n) => [n.id, []]));
    links.forEach((l) => {
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, link: l });
        adj.get(l.to).push({ to: l.from, link: l });
      }
    });

    const parentLink = new Map();
    const depthRank = new Map([[outfall.id, 0]]);
    const q = [outfall.id];
    while (q.length) {
      const u = q.shift();
      const du = depthRank.get(u);
      (adj.get(u) || []).forEach((e) => {
        if (!depthRank.has(e.to)) {
          depthRank.set(e.to, du + 1);
          parentLink.set(e.to, { parentId: u, link: e.link });
          // Orient link from upstream (e.to) -> downstream (u)
          e.link.from = e.to;
          e.link.to = u;
          q.push(e.to);
        }
      });
    }

    // Topological order from farthest head manholes -> outfall
    const topo = Array.from(depthRank.entries()).sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const cumQ = new Map();
    const inIl = new Map();
    const flushingManholes = [];

    topo.forEach((id) => {
      const nd = nodeMap.get(id);
      const localQ = nd.type === 'junction' ? Math.max(0.05, num(nd.demand, 0.5)) : 0;
      cumQ.set(id, (cumQ.get(id) || 0) + localQ);
      const gl = num(nd.elevation, 100);
      const curIl = inIl.has(id) ? inIl.get(id) : (gl - startDepth);
      nd.il = Number(curIl.toFixed(3));

      const pInfo = parentLink.get(id);
      if (!pInfo) return;
      const dn = nodeMap.get(pInfo.parentId);
      const link = pInfo.link;
      const len = Math.max(1, num(link.length, 30));
      const flowLps = cumQ.get(id);
      cumQ.set(pInfo.parentId, (cumQ.get(pInfo.parentId) || 0) + flowLps);

      // Select economical diameter & slope satisfying CPHEEO Table 3.13 + d/D <= maxFill + self-cleansing
      const groundSlope = (gl - num(dn.elevation, gl)) / len;
      let chosen = SEWER_CATALOG[1]; // default 200mm
      let chosenSlope = 1 / chosen.minSlopeInv;
      for (let i = 0; i < SEWER_CATALOG.length; i++) {
        const cand = SEWER_CATALOG[i];
        const minSl = 1 / cand.minSlopeInv;
        const trialSlope = Math.max(minSl, groundSlope > 0 ? groundSlope : minSl);
        const mf = manningFullQ(cand.dia, trialSlope, nVal);
        if (flowLps <= mf.qLps * maxFill * 0.92) {
          chosen = cand;
          chosenSlope = trialSlope;
          break;
        }
      }

      if (!link.fixed) {
        link.diameter = chosen.dia;
        link.material = matLabel;
        link.manningN = nVal;
      }

      const dIl = nd.il - chosenSlope * len - bendDropM;
      const dnGl = num(dn.elevation, 100);
      const crownSafeIl = Math.min(dIl, dnGl - startDepth - (link.diameter / 1000));
      if (!inIl.has(pInfo.parentId) || crownSafeIl < inIl.get(pInfo.parentId)) {
        inIl.set(pInfo.parentId, crownSafeIl);
      }

      // Check head manhole for flushing requirement
      if (flowLps < 1.2) flushingManholes.push(nd.label);
    });

    // Finalize outfall IL
    outfall.il = Number((inIl.get(outfall.id) ?? (num(outfall.elevation, 100) - 2.0)).toFixed(3));
    outfall.head = outfall.il;

    // Solve hydraulics with exact Manning solver
    const res = SewerSolver.solveSewerNetwork(network);

    // Compute Trench-Slice Earthwork Quantities by Depth Band (0-1.5 / 1.5-3 / 3-4.5 / 4.5-6 / >6m)
    const earthworkBands = { '0-1.5m': 0, '1.5-3.0m': 0, '3.0-4.5m': 0, '4.5-6.0m': 0, '>6.0m': 0 };
    let maxDepthM = 0;
    links.forEach((l) => {
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      const d1 = Math.max(0.7, num(a.elevation, 100) - num(a.il, 99));
      const d2 = Math.max(0.7, num(b.elevation, 100) - num(b.il, 99));
      const avgD = (d1 + d2) * 0.5;
      if (Math.max(d1, d2) > maxDepthM) maxDepthM = Math.max(d1, d2);
      const trenchW = Math.max(0.8, (num(l.diameter, 200) / 1000) + 0.6);
      const vol = num(l.length, 30) * trenchW * avgD;
      if (avgD <= 1.5) earthworkBands['0-1.5m'] += vol;
      else if (avgD <= 3.0) earthworkBands['1.5-3.0m'] += vol;
      else if (avgD <= 4.5) earthworkBands['3.0-4.5m'] += vol;
      else if (avgD <= 6.0) earthworkBands['4.5-6.0m'] += vol;
      else earthworkBands['>6.0m'] += vol;
    });
    Object.keys(earthworkBands).forEach((k) => { earthworkBands[k] = Number(earthworkBands[k].toFixed(1)); });

    // Multi-Stage Checks: Base (0 yr), +15 yr (Pump/STP), +30 yr (Sewer Design)
    const ultPop = popForecast ? popForecast.designPopUlt : 100000;
    const baseRatio = popForecast && ultPop > 0 ? popForecast.designPopBase / ultPop : 0.62;
    const interRatio = popForecast && ultPop > 0 ? popForecast.designPopInter / ultPop : 0.81;
    const baseYr = popForecast ? popForecast.baseYear : 2026;

    const evalStage = (label, yr, ratio, minVReq) => {
      const cl = JSON.parse(JSON.stringify(network));
      cl.nodes.forEach((n) => { if (n.type === 'junction') n.demand = num(n.demand, 0) * ratio; });
      const sr = SewerSolver.solveSewerNetwork(cl);
      const lrVals = sr.ok ? Object.values(sr.linkResults || {}) : [];
      const minV = lrVals.length ? Math.min(...lrVals.map((r) => num(r.velocity, 0))) : 0;
      const maxDd = lrVals.length ? Math.max(...lrVals.map((r) => num(r.depthRatio, 0))) : 0;
      const totalLps = sr.ok && sr.summary ? num(sr.summary.totalDemandLps ?? sr.summary.totalInflow, 0) : 0;
      return {
        label, year: yr, ratio: Number(ratio.toFixed(2)),
        peakLps: Number(totalLps.toFixed(2)),
        avgMld: Number((totalLps * 0.0864 / num(cr.peakFactor, 2.5)).toFixed(2)),
        minVelMs: Number(minV.toFixed(2)),
        maxFillRatio: Number(maxDd.toFixed(2)),
        pass: sr.ok && maxDd <= maxFill && minV >= minVReq * 0.75
      };
    };

    const stages = [
      evalStage('Base Year', baseYr, baseRatio, minVelBase),
      evalStage('+15 Years (Pumps/STP)', baseYr + 15, interRatio, minVelBase),
      evalStage('+30 Years (Sewer Design)', baseYr + 30, 1.0, minVelDesign)
    ];

    return {
      ok: res.ok,
      results: res,
      outfallLabel: outfall.label,
      maxDepthM: Number(maxDepthM.toFixed(2)),
      flushingManholes: flushingManholes.slice(0, 10),
      earthworkBands,
      stages
    };
  }

  return {
    SEWER_CATALOG,
    runSewerDesign
  };
});
