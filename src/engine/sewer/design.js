/**
 * WaterLite v3.0 — Full CPHEEO 2013 / UPJN Gravity Sewer Auto-Designer & Verifier
 * Implements ALL verified CPHEEO Sewerage Manual rules:
 *  - Exact Table 3.13 Minimum Slopes (150:1/170, 200:1/250, 250:1/360, 300:1/450, 375:1/670, 450:1/830, >=525:1/1000)
 *  - Exact Table 3.2 Contributory Population Peak Factor (3.0 / 2.5 / 2.25 / 2.0)
 *  - Strict no_size_reduction_downstream (Sec. 3.17.1) & Crown-to-Crown Matching (Sec. 3.20.3)
 *  - 30 mm drop ONLY at turns > 10° (straight_run_tolerance_deg) or multi-inlet junctions
 *  - Drop Manhole detection when invert drop > 0.60 m (Sec. 3.25)
 *  - Bounded Self-Cleansing Steepening (max slope 1:100 & max depth 3.0 m — else Table 3.16 flushing)
 *  - CPHEEO Table 3.16 Flushing Water Volume & 6,000 L Tanker Trips calculation
 *  - Explicit per-conduit CPHEEO checks (S-DES-1 — never silent!), 5 depth-band earthwork & Base/+15/+30 stages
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
  const r2 = (v) => Number(Number(v || 0).toFixed(2));
  const r3 = (v) => Number(Number(v || 0).toFixed(3));

  // CPHEEO Sewerage Manual Table 3.13 (p. 3-31) Exact Minimum Slopes
  const TABLE_3_13 = [
    [150, 170],
    [200, 250],
    [250, 360],
    [300, 450],
    [375, 670],
    [450, 830],
    [525, 1000]
  ];

  function minSlopeTable313(diaMm) {
    // Largest tabulated size <= diaMm * 1.05 (5% tolerance for internal diameters); >=525 stays 1/1000
    let inv = 170;
    for (let i = 0; i < TABLE_3_13.length; i++) {
      if (TABLE_3_13[i][0] <= diaMm * 1.05) inv = TABLE_3_13[i][1];
    }
    return { slope: 1 / inv, inv };
  }

  // Standard Gravity Sewer Pipe Catalog (CPHEEO Table 3.13 exact min slopes!)
  const SEWER_CATALOG = [150, 200, 250, 300, 350, 400, 450, 500, 600, 750, 900, 1000, 1200].map((dia) => ({
    dia,
    minSlopeInv: minSlopeTable313(dia).inv
  }));

  // CPHEEO Table 3.2 Contributory Population Peak Factor
  function peakFactorTable32(pop) {
    const p = Math.max(0, num(pop, 0));
    if (p <= 20000) return 3.0;
    if (p <= 50000) return 2.5;
    if (p <= 750000) return 2.25;
    return 2.0;
  }

  // CPHEEO Table 3.16 (p. 3-56) Flushing Water Needed per Flush (Litres)
  // Flattest tabulated slope is 1 in 200 (flatter slopes use 1 in 200 row per field rule)
  const TABLE_3_16 = {
    200: [[200, 2300], [130, 1500], [100, 1300], [50, 500], [33, 400]],
    250: [[200, 2500], [130, 1800], [100, 1500], [50, 800], [33, 500]],
    300: [[200, 3000], [130, 2300], [100, 2000], [50, 1000], [33, 700]]
  };

  function flushingWaterLitres(diaMm, slope) {
    const dKey = diaMm <= 210 ? 200 : diaMm <= 265 ? 250 : 300;
    const rows = TABLE_3_16[dKey];
    const inv = slope > 1e-6 ? 1 / slope : 999;
    // Choose next flatter tabulated slope (safe side; flatter than 1:200 -> 1:200 row)
    for (let i = rows.length - 1; i >= 0; i--) {
      if (inv <= rows[i][0]) return rows[i][1];
    }
    return rows[0][1];
  }

  // Turn deflection angle (degrees) at node B between incoming A->B and outgoing B->C
  function turnAngleDeg(a, b, c) {
    if (!a || !b || !c) return 0;
    const v1x = b.x - a.x, v1y = b.y - a.y;
    const v2x = c.x - b.x, v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-4 || l2 < 1e-4) return 0;
    const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
    return (Math.acos(cosA) * 180) / Math.PI;
  }

  function manningFullQ(diaMm, slope, n = 0.013) {
    const D = diaMm / 1000;
    const A = Math.PI * D * D * 0.25;
    const R = D / 4;
    const V = (1 / n) * Math.pow(R, 2 / 3) * Math.sqrt(Math.max(1e-6, slope));
    return { qLps: A * V * 1000, vFull: V };
  }

  // Compute partial-flow velocity & d/D for given flow Q (L/s), diameter (mm), slope, Manning n
  function partialFlowMetrics(qLps, diaMm, slope, n) {
    if (SewerSolver && SewerSolver.solveCircularPipeManning) {
      return SewerSolver.solveCircularPipeManning(qLps / 1000, diaMm / 1000, n, slope);
    }
    const mf = manningFullQ(diaMm, slope, n);
    return { qFullLps: mf.qLps, vFull: mf.vFull, velocity: mf.vFull, depthRatio: qLps / Math.max(1e-6, mf.qLps) };
  }

  function runSewerDesign(network, criteria, popForecast) {
    if (!network || !SewerSolver) return { ok: false, error: 'Sewer network or solver missing.' };
    const cr = criteria || {};
    const nodes = network.nodes || [];
    const links = network.links || [];
    if (nodes.length < 2 || !links.length) return { ok: false, error: 'Need at least 2 manholes and 1 conduit.' };

    const nVal = num(cr.manningN, 0.013);
    const minDiaMm = Math.max(150, num(cr.minDiameterMm, 200));
    const startDepth = Math.max(0.7, num(cr.startDepthM, 1.0));
    const minCoverM = Math.max(0.5, num(cr.minCoverM, Math.max(0.5, startDepth - minDiaMm / 1000)));
    const maxFill = num(cr.maxFillRatio, 0.80);
    const bendDropM = cr.bendDrop30mm !== false ? 0.03 : 0;
    const straightTolDeg = num(cr.straightRunTolDeg, 10.0);
    const dropMhThresholdM = num(cr.dropManholeThresholdM, 0.60);
    const noReduce = cr.noSizeReductionDownstream !== false;
    const minVelDesign = num(cr.minVelDesignMs, 0.80);
    const minVelBase = num(cr.minVelBaseMs, 0.60);
    const maxVelMs = num(cr.maxVelocityMs, 3.0);
    const maxSlopeSteepen = num(cr.maxSlopeForSelfCleansing, 0.01);       // 1 in 100 cap
    const maxDepthSteepenM = num(cr.maxDepthForVelocitySteepeningM, 3.0); // 3.0 m high-WT cap
    const maxDepthCpheeoM = num(cr.maxDepthCpheeoM, 6.0);                 // CPHEEO Table 3.15
    const maxDepthProjectM = num(cr.maxDepthM, 10.0);                     // Project limit before PS
    const maxMhSpacingM = num(cr.maxMhSpacingM, 30);
    const matLabel = cr.catalog === 'UPJN_DWC_SN8' ? 'HDPE DWC SN8' : 'RCC NP3';

    const activeCatalog = SEWER_CATALOG.filter((c) => c.dia >= minDiaMm);
    if (!activeCatalog.length) activeCatalog.push(SEWER_CATALOG[1]);

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    // 1. Identify outfall (STP/reservoir or lowest GL node)
    let outfall = nodes.find((n) => n.id === cr.stpNodeId) || nodes.find((n) => n.type !== 'junction');
    if (!outfall) outfall = nodes.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];

    // 2. Build spanning tree oriented toward outfall (BFS from outfall -> upstream -> downstream)
    const adj = new Map(nodes.map((n) => [n.id, []]));
    links.forEach((l) => {
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, link: l });
        adj.get(l.to).push({ to: l.from, link: l });
      }
    });

    const parentLink = new Map();
    const childrenOf = new Map(nodes.map((n) => [n.id, []]));
    const depthRank = new Map([[outfall.id, 0]]);
    const q = [outfall.id];
    while (q.length) {
      const u = q.shift();
      const du = depthRank.get(u);
      (adj.get(u) || []).forEach((e) => {
        if (!depthRank.has(e.to)) {
          depthRank.set(e.to, du + 1);
          parentLink.set(e.to, { parentId: u, link: e.link });
          childrenOf.get(u).push({ childId: e.to, link: e.link });
          e.link.from = e.to;
          e.link.to = u;
          q.push(e.to);
        }
      });
    }

    // Topological order from farthest head manholes -> outfall
    const topo = Array.from(depthRank.entries()).sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const cumQ = new Map();
    const inCrowns = new Map(); // manhole -> lowest incoming crown elevation (m)
    const inInverts = new Map(); // manhole -> array of { fromId, linkId, il, diaMm }
    const maxUpDia = new Map();  // manhole -> max incoming diameter mm (for no_size_reduction_downstream!)
    const flushingManholes = [];
    const flushingDetails = [];
    const dropManholes = [];
    const undersizedLinks = []; // flow exceeds even the largest catalogue sewer

    topo.forEach((id) => {
      const nd = nodeMap.get(id);
      const localQ = nd.type === 'junction' ? Math.max(0.05, num(nd.demand, 0.5)) : 0;
      cumQ.set(id, (cumQ.get(id) || 0) + localQ);
      const gl = num(nd.elevation, 100);

      const pInfo = parentLink.get(id);
      const inList = inInverts.get(id) || [];
      const upMaxDia = maxUpDia.get(id) || 0;

      if (!pInfo) {
        // Outfall / STP manhole
        const lowestIn = inList.length ? Math.min(...inList.map((x) => x.il)) : (gl - Math.max(1.5, startDepth));
        nd.il = r3(lowestIn);
        return;
      }

      const dn = nodeMap.get(pInfo.parentId);
      const link = pInfo.link;
      const len = Math.max(1, num(link.length, 30));
      const flowLps = cumQ.get(id);
      cumQ.set(pInfo.parentId, (cumQ.get(pInfo.parentId) || 0) + flowLps);

      // Determine bend/junction 30 mm drop (CPHEEO Sec. 3.20.3: ONLY at turn > 10° or >=2 incoming sewers!)
      let applyBendDrop = false;
      if (bendDropM > 0 && inList.length > 0) {
        if (inList.length >= 2) {
          applyBendDrop = true;
        } else {
          const prevNd = nodeMap.get(inList[0].fromId);
          if (turnAngleDeg(prevNd, nd, dn) > straightTolDeg) applyBendDrop = true;
        }
      }

      // First determine starting invert for trial diameter (respecting crown match + min cover!)
      const minAllowDia = noReduce ? Math.max(minDiaMm, upMaxDia) : minDiaMm;
      const cands = activeCatalog.filter((c) => c.dia >= minAllowDia);
      const pickPool = cands.length ? cands : [activeCatalog[activeCatalog.length - 1]];

      const computeStartIlForDia = (diaMm) => {
        const dM = diaMm / 1000;
        const coverIl = gl - minCoverM - dM;
        const startLimitIl = Math.min(coverIl, gl - startDepth);
        if (!inList.length) return startLimitIl;
        const minInCrown = inCrowns.get(id);
        const crownMatchedIl = minInCrown - dM - (applyBendDrop ? bendDropM : 0);
        const minInIl = Math.min(...inList.map((x) => x.il)) - (applyBendDrop ? bendDropM : 0);
        return Math.min(startLimitIl, crownMatchedIl, minInIl);
      };

      const dnGl = num(dn.elevation, gl);
      let chosen = pickPool[0];
      let chosenSlope = 1 / chosen.minSlopeInv;
      let startIl = computeStartIlForDia(chosen.dia);
      let needsFlushing = false;

      if (link.fixed && num(link.diameter, 0) > 0) {
        const fixedDia = num(link.diameter, 200);
        const tbl = minSlopeTable313(fixedDia);
        chosen = { dia: fixedDia, minSlopeInv: tbl.inv };
        startIl = computeStartIlForDia(fixedDia);
        const gSl = (gl - dnGl) / len;
        chosenSlope = Math.max(tbl.slope, gSl > 0 ? gSl : tbl.slope);
      } else {
        let fitted = false;
        for (let i = 0; i < pickPool.length; i++) {
          const cand = pickPool[i];
          const minSl = 1 / cand.minSlopeInv;
          const sIl = computeStartIlForDia(cand.dia);
          const gSl = (gl - dnGl) / len;
          let trialSlope = Math.max(minSl, gSl > 0 ? gSl : minSl);

          // Check capacity at d/D <= maxFill (0.80) using exact Manning partial-flow solver!
          let pm = partialFlowMetrics(flowLps, cand.dia, trialSlope, nVal);
          if (pm.surcharged || pm.depthRatio > maxFill) continue;

          // Bounded Self-Cleansing Steepening: steepen ONLY if velocity >= minVelDesign is reached
          // with slope <= maxSlopeSteepen (1:100) AND downstream depth <= maxDepthSteepenM (3.0 m)!
          let flushFlag = false;
          if (flowLps > 0.02 && pm.velocity < minVelDesign) {
            // Find exact slope needed to reach minVelDesign via scaling (V ~ sqrt(S))
            const neededS = trialSlope * Math.pow(minVelDesign / Math.max(0.05, pm.velocity), 2);
            const dnIlIfSteep = sIl - neededS * len;
            const dnDepthIfSteep = dnGl - dnIlIfSteep;
            if (neededS <= maxSlopeSteepen && dnDepthIfSteep <= maxDepthSteepenM) {
              const pmSteep = partialFlowMetrics(flowLps, cand.dia, neededS, nVal);
              if (pmSteep.velocity >= minVelDesign * 0.99 && pmSteep.velocity <= maxVelMs && pmSteep.depthRatio <= maxFill) {
                trialSlope = neededS;
                pm = pmSteep;
              } else {
                flushFlag = true;
              }
            } else {
              // Keep economical base slope (do NOT push downstream deep!) and flag flushing needed!
              flushFlag = true;
            }
          }

          chosen = cand;
          chosenSlope = trialSlope;
          startIl = sIl;
          needsFlushing = flushFlag;
          fitted = true;
          break;
        }
        if (!fitted) {
          // Nothing carries this flow: use the largest size (never the smallest) and report it
          chosen = pickPool[pickPool.length - 1];
          const gSl = (gl - dnGl) / len;
          chosenSlope = Math.max(1 / chosen.minSlopeInv, gSl);
          startIl = computeStartIlForDia(chosen.dia);
          undersizedLinks.push({ linkId: link.id, label: link.label, flowLps: r2(flowLps), diaMm: chosen.dia });
        }
        link.diameter = chosen.dia;
        link.material = matLabel;
        link.manningN = nVal;
      }

      nd.il = r3(startIl);
      link.slope = `1:${Math.round(1 / Math.max(1e-6, chosenSlope))}`;

      // Check Drop Manhole (> 0.60 m difference between any incoming IL and this manhole's outgoing IL)
      inList.forEach((inc) => {
        const dropM = inc.il - nd.il;
        if (dropM > dropMhThresholdM + 1e-4) {
          dropManholes.push({
            manholeId: nd.id,
            label: nd.label,
            fromLinkId: inc.linkId,
            dropM: r2(dropM)
          });
        }
      });

      // Record downstream incoming invert, crown & max upstream diameter
      const arriveIl = startIl - chosenSlope * len;
      const arriveCrown = arriveIl + chosen.dia / 1000;
      if (!inInverts.has(pInfo.parentId)) inInverts.set(pInfo.parentId, []);
      inInverts.get(pInfo.parentId).push({ fromId: id, linkId: link.id, il: arriveIl, diaMm: chosen.dia });
      if (!inCrowns.has(pInfo.parentId) || arriveCrown < inCrowns.get(pInfo.parentId)) {
        inCrowns.set(pInfo.parentId, arriveCrown);
      }
      if (!maxUpDia.has(pInfo.parentId) || chosen.dia > maxUpDia.get(pInfo.parentId)) {
        maxUpDia.set(pInfo.parentId, chosen.dia);
      }

      if (needsFlushing) {
        flushingManholes.push(nd.label);
        flushingDetails.push({
          manholeId: nd.id,
          label: nd.label,
          linkId: link.id,
          diaMm: chosen.dia,
          slopeInv: Math.round(1 / Math.max(1e-6, chosenSlope)),
          waterLitres: flushingWaterLitres(chosen.dia, chosenSlope)
        });
      }
    });

    // Finalize outfall IL & head
    const outIn = inInverts.get(outfall.id) || [];
    outfall.il = r3(outIn.length ? Math.min(...outIn.map((x) => x.il)) : (num(outfall.elevation, 100) - 2.0));
    outfall.head = outfall.il;

    // Solve hydraulics with exact Manning partial-flow solver (Ultimate Peak)
    const res = SewerSolver.solveSewerNetwork(network);

    // Multi-Stage Checks: Base (0 yr), +15 yr (Pump/STP), +30 yr (Sewer Design)
    const ultPop = popForecast ? popForecast.designPopUlt : 100000;
    const baseRatio = popForecast && ultPop > 0 ? popForecast.designPopBase / ultPop : 0.62;
    const interRatio = popForecast && ultPop > 0 ? popForecast.designPopInter / ultPop : 0.81;
    const baseYr = popForecast ? popForecast.baseYear : 2026;
    const pfAdopted = popForecast ? peakFactorTable32(ultPop) : num(cr.peakFactor, 2.5);

    const evalStage = (label, yr, ratio, minVReq) => {
      const cl = JSON.parse(JSON.stringify(network));
      cl.nodes.forEach((n) => { if (n.type === 'junction') n.demand = num(n.demand, 0) * ratio; });
      const sr = SewerSolver.solveSewerNetwork(cl);
      const lrVals = sr.ok ? Object.values(sr.linkResults || {}) : [];
      const minV = lrVals.length ? Math.min(...lrVals.map((r) => num(r.velocity, 0))) : 0;
      const maxDd = lrVals.length ? Math.max(...lrVals.map((r) => num(r.depthRatio, 0))) : 0;
      const totalLps = sr.ok && sr.summary ? num(sr.summary.totalDemandLps ?? sr.summary.totalInflow, 0) : 0;
      return {
        label, year: yr, ratio: r2(ratio),
        peakLps: r2(totalLps),
        avgMld: r2((totalLps * 0.0864) / pfAdopted),
        minVelMs: r2(minV),
        maxFillRatio: r2(maxDd),
        pass: sr.ok && maxDd <= maxFill && minV >= minVReq * 0.75,
        _res: sr
      };
    };

    const stBase = evalStage('Base Year', baseYr, baseRatio, minVelBase);
    const stInter = evalStage('+15 Years (Pumps/STP)', baseYr + 15, interRatio, minVelBase);
    const stUlt = evalStage('+30 Years (Sewer Design)', baseYr + 30, 1.0, minVelDesign);

    // S-DES-1: Explicit Per-Conduit CPHEEO 2013 Compliance Checks (NEVER silent!)
    const linkChecks = {};
    let passLinks = 0, failLinks = 0, deepOver6mCount = 0, overProjectDepthCount = 0;
    const earthworkBands = { '0-1.5m': 0, '1.5-3.0m': 0, '3.0-4.5m': 0, '4.5-6.0m': 0, '>6.0m': 0 };
    let maxDepthM = 0;

    links.forEach((l) => {
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      const dMm = num(l.diameter, 200);
      const len = Math.max(1, num(l.length, 30));
      const d1 = Math.max(0.7, num(a.elevation, 100) - num(a.il, 99));
      const d2 = Math.max(0.7, num(b.elevation, 100) - num(b.il, 99));
      const maxEndD = Math.max(d1, d2);
      const avgD = (d1 + d2) * 0.5;
      if (maxEndD > maxDepthM) maxDepthM = maxEndD;
      const trenchW = Math.max(0.8, dMm / 1000 + 0.6);
      const vol = len * trenchW * avgD;
      if (avgD <= 1.5) earthworkBands['0-1.5m'] += vol;
      else if (avgD <= 3.0) earthworkBands['1.5-3.0m'] += vol;
      else if (avgD <= 4.5) earthworkBands['3.0-4.5m'] += vol;
      else if (avgD <= 6.0) earthworkBands['4.5-6.0m'] += vol;
      else earthworkBands['>6.0m'] += vol;

      const lr = res.ok ? res.linkResults[l.id] : null;
      const lrBase = stBase._res && stBase._res.ok ? stBase._res.linkResults[l.id] : null;
      const issues = [];
      const tbl = minSlopeTable313(dMm);

      if (dMm < minDiaMm) issues.push({ code: 'min_dia', msg: `Dia ${dMm}mm < min ${minDiaMm}mm (CPHEEO p.184)` });
      if (lr && lr.slope < tbl.slope * 0.98) issues.push({ code: 'min_slope', msg: `Slope ${lr.slopeRatio} flatter than Table 3.13 min 1:${tbl.inv}` });
      if (lr && (lr.surcharged || lr.depthRatio > maxFill + 0.005)) issues.push({ code: 'max_fill', msg: `d/D = ${r2(lr.depthRatio)} > ${maxFill} (CPHEEO Sec. 3.15.5)` });
      if (lr && lr.velocity > maxVelMs + 0.01) issues.push({ code: 'max_vel', msg: `Velocity ${r2(lr.velocity)} m/s > ${maxVelMs} m/s (Table 3.9)` });
      if (lr && Math.abs(lr.flowLps) > 0.02 && lr.velocity < minVelDesign - 0.01) issues.push({ code: 'flushing_needed', msg: `Ult Vel ${r2(lr.velocity)} < ${minVelDesign} m/s — Table 3.16 flushing required` });
      if (lrBase && Math.abs(lrBase.flowLps) > 0.02 && lrBase.velocity < minVelBase - 0.01) issues.push({ code: 'init_vel_low', msg: `Init Peak Vel ${r2(lrBase.velocity)} < ${minVelBase} m/s (Table 3.9)` });
      const cover1 = d1 - dMm / 1000, cover2 = d2 - dMm / 1000;
      if (Math.min(cover1, cover2) < minCoverM - 0.02) issues.push({ code: 'min_cover', msg: `Cover ${r2(Math.min(cover1, cover2))}m < ${r2(minCoverM)}m (CPHEEO Sec. 3.70)` });
      if (maxEndD > maxDepthCpheeoM) {
        deepOver6mCount++;
        if (maxEndD > maxDepthProjectM) {
          overProjectDepthCount++;
          issues.push({ code: 'max_depth_project', msg: `Invert depth ${r2(maxEndD)}m > project limit ${maxDepthProjectM}m — new zone + SPS required (no lift stations)` });
        } else {
          issues.push({ code: 'deep_over_6m', msg: `Invert depth ${r2(maxEndD)}m > 6.0m CPHEEO Table 3.15 (justify in DPR)` });
        }
      }
      if (!l.isTrunk && len > maxMhSpacingM + 0.5) {
        issues.push({ code: 'mh_spacing', msg: `Length ${r2(len)}m > ${maxMhSpacingM}m max MH spacing (Table 3.31)` });
      }
      const hasHardFail = issues.some((x) => ['min_dia', 'min_slope', 'max_fill', 'max_vel', 'min_cover', 'max_depth_project'].includes(x.code));
      if (hasHardFail) failLinks++; else passLinks++;
      linkChecks[l.id] = { pass: !hasHardFail, issues };
    });

    Object.keys(earthworkBands).forEach((k) => { earthworkBands[k] = Number(earthworkBands[k].toFixed(1)); });
    const stages = [stBase, stInter, stUlt].map(({ _res, ...rest }) => rest);

    const flushingWaterLpd = flushingDetails.reduce((s, f) => s + f.waterLitres, 0);
    const tankerTripsPerDay = flushingWaterLpd > 0 ? Math.ceil(flushingWaterLpd / 6000) : 0; // CPHEEO Sec. 3.29 6,000 L tanker

    return {
      ok: res.ok,
      results: res,
      outfallLabel: outfall.label,
      peakFactorTable32: pfAdopted,
      maxDepthM: r2(maxDepthM),
      flushingManholes: flushingManholes.slice(0, 20),
      flushingDetails,
      flushingWaterLpd,
      tankerTripsPerDay,
      dropManholes,
      undersizedLinks,
      earthworkBands,
      stages,
      linkChecks,
      checkSummary: {
        totalLinks: links.length,
        passLinks,
        failLinks,
        flushingCount: flushingDetails.length,
        dropManholeCount: dropManholes.length,
        deepOver6mCount,
        overProjectDepthCount
      }
    };
  }

  return {
    SEWER_CATALOG,
    TABLE_3_13,
    minSlopeTable313,
    peakFactorTable32,
    flushingWaterLitres,
    runSewerDesign
  };
});
