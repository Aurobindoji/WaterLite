/**
 * WaterLite Gravity Sewer / Manning's Equation Hydraulic Solver
 * Designed for municipal sanitary & storm sewer networks (e.g. AMRUT / UPJN CAD DXFs with MH-, GL, IL, Depth, Slope):
 *  - Exact Manning's full & partially-full circular pipe hydraulics:
 *      Q(theta) = (1/n) * A(theta) * R(theta)^(2/3) * S^(1/2)
 *  - Automatic Invert Level (IL) & Slope (S) extraction from node IL / GL-Depth / CAD slope string ("1:200")
 *  - Topological upstream -> downstream cumulative gravity flow routing (with conveyance-weighted split)
 *  - CPHEEO design checks: Self-Cleansing Velocity (>= 0.60 m/s), Scouring Velocity (<= 3.0 m/s),
 *    Max Fill Ratio (d/D <= 0.80), Surcharge (Q > Q_full), Adverse/Flat Slope, & Shallow Cover (< 0.90 m)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerSolver = api;
  root.WaterLiteSewer = api;
  root.WaterLiteSewerSolver = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GRAVITY = 9.80665;
  const WATER_DENSITY = 1000.0;

  const MATERIAL_MANNING_N = {
    HDPE: 0.011,
    PVC: 0.010,
    UPVC: 0.010,
    GRP: 0.011,
    RCC: 0.013,
    NP3: 0.013,
    NP4: 0.013,
    DI: 0.013,
    CI: 0.013,
    GI: 0.013,
    MS: 0.012,
    AC: 0.012,
    SW: 0.015,
    BRICK: 0.015
  };

  function getManningN(link) {
    if (link.manningN !== undefined && link.manningN !== null && Number(link.manningN) > 0) {
      return Number(link.manningN);
    }
    const mat = String(link.material || '').trim().toUpperCase();
    if (MATERIAL_MANNING_N[mat]) return MATERIAL_MANNING_N[mat];
    // Full names such as "RCC NP3", "DWC HDPE", "HDPE DWC SN8", "uPVC PN6", "Stoneware"
    if (/PVC/.test(mat)) return MATERIAL_MANNING_N.PVC;
    if (/HDPE|DWC|\bPE\b|GRP/.test(mat)) return MATERIAL_MANNING_N.HDPE;
    if (/RCC|\bNP/.test(mat)) return MATERIAL_MANNING_N.RCC;
    if (/STONEWARE|\bSW/.test(mat)) return MATERIAL_MANNING_N.SW;
    if (/BRICK/.test(mat)) return MATERIAL_MANNING_N.BRICK;
    if (/\bMS\b|STEEL/.test(mat)) return MATERIAL_MANNING_N.MS;
    if (/\bAC\b|ASBESTOS/.test(mat)) return MATERIAL_MANNING_N.AC;
    return 0.013;
  }

  function parseSlopeString(slopeVal) {
    if (slopeVal === null || slopeVal === undefined || slopeVal === '') return null;
    if (typeof slopeVal === 'number' && Number.isFinite(slopeVal) && slopeVal > 0) {
      return slopeVal > 1 ? 1 / slopeVal : slopeVal;
    }
    const str = String(slopeVal).trim();
    const ratio = /1\s*[:/]\s*(\d+(?:\.\d+)?)/.exec(str);
    if (ratio) {
      const denom = parseFloat(ratio[1]);
      return denom > 0 ? 1 / denom : null;
    }
    const pct = /(\d+(?:\.\d+)?)\s*%/.exec(str);
    if (pct) return parseFloat(pct[1]) / 100;
    const num = parseFloat(str);
    if (Number.isFinite(num) && num > 0) return num > 1 ? 1 / num : num;
    return null;
  }

  function getNodeInvert(node, defaultDepth = 1.5) {
    if (node.il !== null && node.il !== undefined && Number.isFinite(Number(node.il))) {
      return Number(node.il);
    }
    const gl = Number(node.elevation ?? 0);
    const dep = (node.depth !== null && node.depth !== undefined && Number.isFinite(Number(node.depth)))
      ? Number(node.depth)
      : defaultDepth;
    return gl - dep;
  }

  /**
   * Exact circular pipe geometry & Manning discharge for central angle theta in (0, 2*PI]
   */
  function circularManningAtTheta(theta, D, n, S) {
    if (theta <= 1e-7 || S <= 0) {
      return { depthRatio: 0, area: 0, hydRadius: 0, velocity: 0, flowM3s: 0 };
    }
    const th = Math.min(theta, 2 * Math.PI);
    const area = (D * D / 8.0) * (th - Math.sin(th));
    const perim = (D / 2.0) * th;
    const R = area / perim;
    const velocity = (1.0 / n) * Math.pow(R, 2.0 / 3.0) * Math.sqrt(S);
    const flowM3s = area * velocity;
    const depthRatio = (1.0 - Math.cos(th / 2.0)) / 2.0;
    return { depthRatio, area, hydRadius: R, velocity, flowM3s };
  }

  /**
   * Solve circular pipe partial flow for given Q (m3/s), D (m), n, S (m/m).
   * Uses monotonic bisection on theta in [0, 5.278] (where Q peaks at ~1.0757*Q_full, d/D = 0.938).
   */
  function solveCircularPipeManning(Q, D, n, S) {
    const areaFull = (Math.PI * D * D) / 4.0;
    const rFull = D / 4.0;
    if (S <= 0 || D <= 0 || n <= 0) {
      return {
        qFullLps: 0,
        vFull: 0,
        depthRatio: Q > 0 ? 1.0 : 0.0,
        depthMm: Q > 0 ? D * 1000 : 0,
        velocity: Q > 0 ? Q / Math.max(areaFull, 1e-6) : 0,
        shearPa: 0,
        surcharged: Q > 0,
        adverse: S <= 0
      };
    }

    const vFull = (1.0 / n) * Math.pow(rFull, 2.0 / 3.0) * Math.sqrt(S);
    const qFull = areaFull * vFull;
    const qFullLps = qFull * 1000.0;

    if (Q <= 1e-9) {
      return {
        qFullLps,
        vFull,
        depthRatio: 0,
        depthMm: 0,
        velocity: 0,
        shearPa: 0,
        surcharged: false,
        adverse: false
      };
    }

    // Surcharged check: Q > Q_full means pipe is running pressurized/surcharged
    if (Q > qFull) {
      const vActual = Q / areaFull;
      // Required pressurized hydraulic gradient Sf = (vActual * n / R_full^(2/3))^2
      const sf = Math.pow((vActual * n) / Math.pow(rFull, 2.0 / 3.0), 2);
      const shearPa = WATER_DENSITY * GRAVITY * rFull * sf;
      return {
        qFullLps,
        vFull,
        depthRatio: Math.min(2.5, Q / qFull), // > 1.0 indicates surcharge ratio
        depthMm: D * 1000,
        velocity: vActual,
        shearPa,
        surcharged: true,
        adverse: false,
        surchargeSlope: sf
      };
    }

    // Bisection on theta in [0, 5.278 rad] (Q is strictly increasing up to d/D=0.938)
    let lo = 1e-5;
    let hi = 5.278;
    for (let iter = 0; iter < 42; iter++) {
      const mid = 0.5 * (lo + hi);
      const st = circularManningAtTheta(mid, D, n, S);
      if (st.flowM3s < Q) lo = mid;
      else hi = mid;
    }
    const sol = circularManningAtTheta(0.5 * (lo + hi), D, n, S);
    const shearPa = WATER_DENSITY * GRAVITY * sol.hydRadius * S;
    return {
      qFullLps,
      vFull,
      depthRatio: sol.depthRatio,
      depthMm: sol.depthRatio * D * 1000.0,
      velocity: sol.velocity,
      shearPa,
      surcharged: false,
      adverse: false
    };
  }

  // CPHEEO Sewerage Manual Table 3.2: peak factor by the population a sewer collects
  function peakFactorTable32(pop) {
    const p = Math.max(0, Number(pop) || 0);
    if (p <= 20000) return 3.0;
    if (p <= 50000) return 2.5;
    if (p <= 750000) return 2.25;
    return 2.0;
  }

  /**
   * How the average flow (L/s) on the manholes becomes the peak flow of each sewer: how many people stand behind 1 L/s, and
   * the share of it that is infiltration, which has no peak. From the sewage forecast the flows were spread from; without
   * one, from the sewage per person. Kept in network.settings.sewerPeak, so that design and solving agree.
   */
  function sewerPeakBasis(criteria, popForecast) {
    const f = popForecast && popForecast.designPopUlt > 0 && popForecast.ultAvgLps > 0 ? popForecast : null;
    if (f) return { peoplePerLps: f.designPopUlt / f.ultAvgLps, infilShare: Number(f.infilShare) || 0 };
    return { peoplePerLps: 86400 / Math.max(1, Number(criteria && criteria.sewageLpcd) || 108), infilShare: 0 };
  }

  /**
   * Peak flow (L/s) of a sewer collecting avgLps. The table falls in steps (3.0 -> 2.5 at 20,000 people), which would make a
   * sewer just below such a step carry less than the one feeding it: never less than the largest peak coming in.
   */
  function sewerPeakLps(avgLps, basis, largestInLps = 0) {
    const infil = avgLps * basis.infilShare;
    return Math.max((avgLps - infil) * peakFactorTable32(avgLps * basis.peoplePerLps) + infil, largestInLps);
  }

  /**
   * Solve an entire Gravity Sewer network using Manning's Equation & Cumulative Gravity Flow Routing.
   * With settings.sewerPeak the manhole flows are averages and every sewer gets its own peak factor; else they are used as given.
   */
  function solveSewerNetwork(network) {
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const settings = (network && network.settings) || {};

    if (nodes.length === 0) {
      return { ok: false, errors: ['Network has no manholes/nodes.'], warnings: [] };
    }

    const peakBasis = settings.sewerPeak && settings.sewerPeak.peoplePerLps > 0 ? settings.sewerPeak : null;
    const peakFactor = peakBasis ? 1 : Math.max(0.1, Number(settings.sewerPeakFactor ?? 1.0));
    const minSelfCleanVel = Number(settings.minSelfCleanVel ?? 0.60);
    const maxSewerVel = Number(settings.maxSewerVel ?? 3.0);
    const maxFillRatio = Number(settings.maxFillRatio ?? 0.80);
    const minCover = Number(settings.minCover ?? 0.90);

    const nodeMap = new Map();
    const nodeIL = new Map();
    nodes.forEach((n) => {
      nodeMap.set(n.id, n);
      nodeIL.set(n.id, getNodeInvert(n));
    });

    // Orient every open pipe downhill (higher IL -> lower IL) and compute slope & full conveyance
    const outgoing = new Map();
    const incomingCount = new Map();
    nodes.forEach((n) => {
      outgoing.set(n.id, []);
      incomingCount.set(n.id, 0);
    });

    const pipeMeta = new Map(); // link.id -> { upId, downId, reversed, slope, n, D, L, kFull, adverse }
    let adverseCount = 0;

    links.forEach((l) => {
      if (l.status === 'closed') return;
      const a = nodeMap.get(l.from);
      const b = nodeMap.get(l.to);
      if (!a || !b) return;

      const ilA = nodeIL.get(a.id);
      const ilB = nodeIL.get(b.id);
      const L = Math.max(Number(l.length) || 30, 0.5);
      const D = Math.max((Number(l.diameter) || 200) / 1000.0, 0.05);
      const nVal = getManningN(l);
      const parsedCadSlope = parseSlopeString(l.slope);

      let upId = a.id;
      let downId = b.id;
      let reversed = false;
      let slope = (ilA - ilB) / L;
      let adverse = false;

      if (Math.abs(ilA - ilB) > 1e-5) {
        if (ilA > ilB) {
          upId = a.id;
          downId = b.id;
          // A sewer that ends above the invert of its lower manhole (drop manhole) has less slope than the two inverts say
          const fall = Number(l.dropM) > 0 && Number(l.dropM) < ilA - ilB ? Number(l.dropM) : 0;
          slope = (ilA - ilB - fall) / L;
        } else {
          // If node B has higher IL, gravity flows B -> A unless CAD explicitly forces direction with adverse slope
          upId = b.id;
          downId = a.id;
          reversed = true;
          slope = (ilB - ilA) / L;
        }
      } else if (parsedCadSlope && parsedCadSlope > 0) {
        slope = parsedCadSlope;
      } else {
        slope = 0;
        adverse = true;
        adverseCount++;
      }

      // If outfall/reservoir/tank is on the upstream end due to missing IL, keep flow toward outfall
      const nUp = nodeMap.get(upId);
      const nDown = nodeMap.get(downId);
      if (adverse && nUp && nUp.type !== 'junction' && nDown && nDown.type === 'junction') {
        const tmp = upId; upId = downId; downId = tmp;
        reversed = !reversed;
      }

      const areaFull = (Math.PI * D * D) / 4.0;
      const rFull = D / 4.0;
      const kFull = slope > 0
        ? (1.0 / nVal) * areaFull * Math.pow(rFull, 2.0 / 3.0) * Math.sqrt(slope)
        : 1e-6;

      const meta = { link: l, upId, downId, reversed, slope, n: nVal, D, L, kFull, adverse };
      pipeMeta.set(l.id, meta);
      outgoing.get(upId).push(meta);
      incomingCount.set(downId, (incomingCount.get(downId) || 0) + 1);
    });

    // Topological sort (Kahn's algorithm, with high-IL-first fallback for any flat tie/cycle)
    const inDeg = new Map(incomingCount);
    const topoOrder = [];
    const visited = new Set();

    // Sort all nodes descending by Invert Level so tie-breaking always progresses downhill
    const nodesByIlDesc = nodes.slice().sort((a, b) => nodeIL.get(b.id) - nodeIL.get(a.id));
    const queue = [];
    nodesByIlDesc.forEach((n) => {
      if ((inDeg.get(n.id) || 0) === 0) queue.push(n.id);
    });

    let qHead = 0;
    while (topoOrder.length < nodes.length) {
      let curId = null;
      while (qHead < queue.length) {
        const cand = queue[qHead++];
        if (!visited.has(cand)) { curId = cand; break; }
      }
      if (!curId) {
        // Break any flat-slope cycle by picking highest-IL unvisited node
        for (let i = 0; i < nodesByIlDesc.length; i++) {
          if (!visited.has(nodesByIlDesc[i].id)) {
            curId = nodesByIlDesc[i].id;
            break;
          }
        }
      }
      if (!curId) break;
      visited.add(curId);
      topoOrder.push(curId);

      const outs = outgoing.get(curId) || [];
      for (let i = 0; i < outs.length; i++) {
        const dId = outs[i].downId;
        const nextDeg = (inDeg.get(dId) || 0) - 1;
        inDeg.set(dId, nextDeg);
        if (nextDeg <= 0 && !visited.has(dId)) queue.push(dId);
      }
    }

    // Route cumulative sewage flow upstream -> downstream
    const nodeLocalFlow = new Map();
    const nodeCumFlow = new Map();
    nodes.forEach((n) => {
      const localQ = n.type === 'junction' ? Math.max(0, Number(n.demand || 0)) * peakFactor : 0;
      nodeLocalFlow.set(n.id, localQ);
      nodeCumFlow.set(n.id, localQ);
    });

    const pipeFlowLps = new Map();
    const processedNodes = new Set();
    const nodePeakFlow = new Map();  // flow leaving a manhole (peak, when the network has a peak basis)
    const largestIn = new Map();     // largest peak flow arriving at a manhole
    topoOrder.forEach((nid) => {
      processedNodes.add(nid);
      const qTotal = nodeCumFlow.get(nid) || 0;
      const qPeak = peakBasis ? sewerPeakLps(qTotal, peakBasis, largestIn.get(nid)) : qTotal;
      nodePeakFlow.set(nid, qPeak);
      const allOuts = outgoing.get(nid) || [];
      if (allOuts.length === 0) return;
      // Prefer forward (unprocessed) edges to prevent flat-slope cycle mass-loss
      const fwdOuts = allOuts.filter((m) => !processedNodes.has(m.downId));
      const outs = fwdOuts.length > 0 ? fwdOuts : allOuts;

      // Conveyance-weighted split if multiple outgoing pipes leave a manhole
      let sumK = 0;
      for (let i = 0; i < outs.length; i++) sumK += outs[i].kFull;
      for (let i = 0; i < outs.length; i++) {
        const m = outs[i];
        const frac = sumK > 0 ? m.kFull / sumK : 1 / outs.length;
        pipeFlowLps.set(m.link.id, qPeak * frac);
        if (!processedNodes.has(m.downId)) {
          nodeCumFlow.set(m.downId, (nodeCumFlow.get(m.downId) || 0) + qTotal * frac);
          largestIn.set(m.downId, Math.max(largestIn.get(m.downId) || 0, qPeak * frac));
        }
      }
    });

    // Manholes that every sewer around them falls to, though they are piped to an outfall: what arrives there stays there, and the
    // sewers further on look emptier than they are. Judged by given invert levels only. A pumping station is one too: the caller knows them.
    const besideOf = new Map(nodes.map((n) => [n.id, []])), piped = new Set(nodes.filter((n) => n.type !== 'junction').map((n) => n.id));
    pipeMeta.forEach((m) => { besideOf.get(m.upId).push(m.downId); besideOf.get(m.downId).push(m.upId); });
    piped.forEach((id) => besideOf.get(id).forEach((x) => piped.add(x)));
    const levelGiven = (id) => [nodeMap.get(id).il, nodeMap.get(id).depth].some((v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)));
    const deadEnds = nodes.filter((n) => n.type === 'junction' && piped.has(n.id) && !outgoing.get(n.id).length && incomingCount.get(n.id) > 0
      && nodeCumFlow.get(n.id) > 0.01 && [n.id].concat(besideOf.get(n.id)).every(levelGiven))
      .map((n) => ({ id: n.id, label: n.label || n.id, lps: nodePeakFlow.get(n.id) }));

    // Evaluate Manning's hydraulics on every link & check CPHEEO criteria
    const linkResults = {};
    const nodeResults = {};
    const warnings = [];

    let surchargedCount = 0;
    let highFillCount = 0;
    let siltingCount = 0;
    let scourCount = 0;
    let shallowCoverCount = 0;
    let maxVelocity = 0;
    let maxFill = 0;
    let totalInflowLps = 0;
    let totalOutfallLps = 0;
    let minCoverFound = Infinity;

    // Track max pipe diameter entering/leaving each manhole for cover calculation
    const nodeMaxDiaM = new Map();
    links.forEach((l) => {
      const dm = (Number(l.diameter) || 200) / 1000.0;
      nodeMaxDiaM.set(l.from, Math.max(nodeMaxDiaM.get(l.from) || 0, dm));
      nodeMaxDiaM.set(l.to, Math.max(nodeMaxDiaM.get(l.to) || 0, dm));
    });

    links.forEach((l) => {
      if (l.status === 'closed' || !pipeMeta.has(l.id)) {
        linkResults[l.id] = {
          active: false,
          flowLps: 0,
          velocity: 0,
          headloss: 0,
          unitHeadloss: 0,
          depthRatio: 0,
          depthMm: 0,
          qFullLps: 0,
          vFull: 0,
          slope: 0,
          slopeRatio: '—',
          manningN: getManningN(l),
          shearPa: 0,
          status: 'closed'
        };
        return;
      }

      const m = pipeMeta.get(l.id);
      const qAbsLps = pipeFlowLps.get(l.id) || 0;
      // Signed flowLps follows link.from -> link.to convention for canvas flow arrows!
      const signedFlowLps = m.reversed ? -qAbsLps : qAbsLps;
      const man = solveCircularPipeManning(qAbsLps / 1000.0, m.D, m.n, m.slope);

      maxVelocity = Math.max(maxVelocity, man.velocity);
      maxFill = Math.max(maxFill, man.depthRatio);

      let status = 'ok';
      if (m.adverse) {
        status = 'adverse';
      } else if (man.surcharged) {
        status = 'surcharged';
        surchargedCount++;
      } else if (man.depthRatio > maxFillRatio) {
        status = 'high';
        highFillCount++;
      } else if (man.velocity > maxSewerVel) {
        status = 'high';
        scourCount++;
      } else if (qAbsLps > 0.05 && man.velocity < minSelfCleanVel) {
        status = 'low';
        siltingCount++;
      }

      const slopeRatio = m.slope > 1e-6 ? `1:${Math.round(1 / m.slope)}` : 'Flat/0';
      const headDrop = m.slope * m.L;

      linkResults[l.id] = {
        active: true,
        flowLps: signedFlowLps,
        velocity: man.velocity,
        headloss: headDrop,
        unitHeadloss: m.slope * 1000.0, // m/km
        depthRatio: man.depthRatio,
        depthMm: man.depthMm,
        qFullLps: man.qFullLps,
        vFull: man.vFull,
        slope: m.slope,
        slopeRatio,
        manningN: m.n,
        shearPa: man.shearPa,
        surcharged: man.surcharged,
        adverse: m.adverse,
        status
      };
    });

    // Build manhole nodeResults
    nodes.forEach((n) => {
      const gl = Number(n.elevation ?? 0);
      const il = nodeIL.get(n.id);
      const depth = gl - il;
      const pipeD = nodeMaxDiaM.get(n.id) || 0.2;
      const cover = depth - pipeD;
      const localQ = nodeLocalFlow.get(n.id) || 0;
      const cumQ = nodePeakFlow.get(n.id) || 0;
      const outs = outgoing.get(n.id) || [];
      const isOutfall = outs.length === 0 || n.type !== 'junction';

      totalInflowLps += localQ;
      if (isOutfall) totalOutfallLps += cumQ;

      // Compute water surface elevation (HGL) from max depth in incident pipes
      let maxWaterH = il;
      for (let i = 0; i < outs.length; i++) {
        const lr = linkResults[outs[i].link.id];
        if (lr && lr.active) maxWaterH = Math.max(maxWaterH, il + (lr.depthMm / 1000.0));
      }

      if (depth > 0 && cover < minCoverFound) minCoverFound = cover;

      let status = isOutfall ? 'source' : 'ok';
      if (cover < minCover && n.type === 'junction') {
        status = 'low';
        shallowCoverCount++;
      }
      if (depth < 0) {
        status = 'negative';
      }

      nodeResults[n.id] = {
        connected: true,
        isOutfall,
        head: maxWaterH,               // Water surface elevation (m)
        pressure: maxWaterH - il,      // Flow depth above invert (m)
        pressureKpa: (maxWaterH - il) * 9.80665,
        il,
        depth,
        cover,
        localDemand: localQ,
        demand: cumQ,                  // Sewage flow passing through the manhole (L/s), as its outgoing sewer carries it
        tankLevel: null,
        status
      };
    });

    if (deadEnds.length) {
      warnings.push(`Sewage does not get past ${deadEnds.length} manhole(s), whose neighbours all lie higher: ${deadEnds.slice(0, 6).map((x) => `${x.label} (${x.lps.toFixed(1)} L/s)`).join(', ')}.`);
    }
    if (surchargedCount > 0) {
      warnings.push(`${surchargedCount} sewer pipe(s) SURCHARGED (Q > Q_full, d/D > 1.0) — increase diameter or slope.`);
    }
    if (highFillCount > 0) {
      warnings.push(`${highFillCount} sewer pipe(s) exceed max fill ratio (d/D > ${maxFillRatio.toFixed(2)}).`);
    }
    if (siltingCount > 0) {
      warnings.push(`${siltingCount} sewer pipe(s) below self-cleansing velocity (< ${minSelfCleanVel} m/s — silting risk).`);
    }
    if (scourCount > 0) {
      warnings.push(`${scourCount} sewer pipe(s) exceed scouring velocity (> ${maxSewerVel} m/s).`);
    }
    if (adverseCount > 0) {
      warnings.push(`${adverseCount} sewer pipe(s) have flat/zero slope (equal endpoint ILs).`);
    }
    if (shallowCoverCount > 0) {
      warnings.push(`${shallowCoverCount} manhole(s) have shallow soil cover (< ${minCover} m).`);
    }

    return {
      ok: true,
      converged: true,
      iterations: 1,
      formula: 'MANNING',
      demandMultiplier: peakFactor,
      errors: [],
      warnings,
      summary: {
        totalDemandLps: totalInflowLps,   // sum of the manhole flows (averages, with a peak basis)
        totalSupplyLps: totalOutfallLps,  // flow arriving at the outfalls (peak, with a peak basis)
        minPressure: minCoverFound === Infinity ? null : minCoverFound, // Min Cover (m)
        maxPressure: maxFill,                                            // Max d/D ratio
        maxVelocity,
        totalPumpPowerKw: 0,
        maxFillRatio: maxFill,
        surchargedCount,
        siltingCount,
        adverseCount,
        deadEnds                                                         // [{ id, label, lps }], pumping stations among them
      },
      nodeResults,
      linkResults
    };
  }

  return {
    MATERIAL_MANNING_N,
    getManningN,
    parseSlopeString,
    getNodeInvert,
    solveCircularPipeManning,
    peakFactorTable32,
    sewerPeakBasis,
    sewerPeakLps,
    solveSewerNetwork
  };
});
