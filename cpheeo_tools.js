/**
 * WaterLite CPHEEO Engineering Tools Engine
 * Based on CPHEEO Manual on Water Supply and Treatment (Part A — Engineering)
 * Modules:
 *  1. Design & Demand (Tables 2.1, 2.4, 2.5, 2.7, Eq. 2.1 + Live Network CPHEEO Audit)
 *  2. Zoning (Sec 2.8.2.7, 12.2.4, 12.2.5, 12.11.3 — Pressure & Operational Zones)
 *  3. DMA (Sec 2.5, 12.14–12.15, 14.7 — District Metered Areas & NRW Water Audit)
 *  4. CWR (Sec 2.8.1.17, 5.2.6–5.2.7, 5.3 — Clear Water Reservoir & IS 1710 Sump Design)
 *  5. OHT / ESR (Table 2.7 Sl. 10–13, Sec 12.3.1, 12.11.3 — Capacity, SWD & Staging)
 *  6. Tubewell & Rising Main (Sec 2.8.1.17, 4.10.7–4.10.10, 5.4, 5.6.2.8, Ch. 6)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WaterLiteCpheeo = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GRAVITY = 9.80665;
  const MLD_TO_LPS = 1000 / 86.4; // 11.574074074 L/s per MLD
  const COMMERCIAL_DIAS_MM = [80, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 750, 800, 900, 1000, 1200];

  const ZONE_PALETTE = [
    '#0284c7', '#16a34a', '#d97706', '#7c3aed', '#e11d48',
    '#0d9488', '#ea580c', '#2563eb', '#65a30d', '#9333ea',
    '#0891b2', '#ca8a04'
  ];

  // CPHEEO Table 2.4 & Table 2.7 City Class Presets
  const CITY_PRESETS = {
    metro: {
      lpcd: 150,
      minPressure: 17,
      maxTargetPressure: 21,
      peakFactor: 2.5,
      minPipeDia: 100,
      floatingPct: 5,
      semiCommPct: 8
    },
    class12: {
      lpcd: 135,
      minPressure: 17,
      maxTargetPressure: 21,
      peakFactor: 2.5,
      minPipeDia: 100,
      floatingPct: 3,
      semiCommPct: 5
    },
    otherTown: {
      lpcd: 135,
      minPressure: 12,
      maxTargetPressure: 15,
      peakFactor: 2.5,
      minPipeDia: 100,
      floatingPct: 2,
      semiCommPct: 5
    },
    scarcity: {
      lpcd: 100,
      minPressure: 12,
      maxTargetPressure: 15,
      peakFactor: 2.5,
      minPipeDia: 80,
      floatingPct: 2,
      semiCommPct: 5
    },
    rural: {
      lpcd: 70,
      minPressure: 7,
      maxTargetPressure: 12,
      peakFactor: 3.0,
      minPipeDia: 63,
      floatingPct: 1,
      semiCommPct: 0
    }
  };

  function num(v, fallback = 0) {
    const x = Number(v);
    return Number.isFinite(x) ? x : fallback;
  }

  function ceilStep(val, step) {
    if (!Number.isFinite(val) || val <= 0) return step;
    return Math.ceil(val / step) * step;
  }

  function snapCommercialDia(diaMm, minDia = 80) {
    const target = Math.max(num(diaMm, minDia), minDia);
    for (let i = 0; i < COMMERCIAL_DIAS_MM.length; i++) {
      if (COMMERCIAL_DIAS_MM[i] >= target) return COMMERCIAL_DIAS_MM[i];
    }
    return COMMERCIAL_DIAS_MM[COMMERCIAL_DIAS_MM.length - 1];
  }

  function hazenWilliamsHeadloss(flowLps, lengthM, diaMm, cVal = 140) {
    const Q = Math.max(Math.abs(num(flowLps, 0)) / 1000, 0); // m3/s
    const L = Math.max(num(lengthM, 0), 0);
    const D = Math.max(num(diaMm, 100) / 1000, 0.01);
    const C = Math.max(num(cVal, 140), 40);
    if (Q <= 0 || L <= 0) return { hf: 0, velocity: 0, gradMPerKm: 0 };
    const area = (Math.PI * D * D) / 4;
    const velocity = Q / area;
    const hf = (10.67 * L * Math.pow(Q, 1.852)) / (Math.pow(C, 1.852) * Math.pow(D, 4.87));
    const gradMPerKm = L > 0 ? (hf * 1000) / L : 0;
    return { hf, velocity, gradMPerKm };
  }

  function getZoneColor(idx) {
    return ZONE_PALETTE[((idx % ZONE_PALETTE.length) + ZONE_PALETTE.length) % ZONE_PALETTE.length];
  }

  function summarizeNetworkMetrics(network, results) {
    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const junctions = nodes.filter((n) => n.type === 'junction');
    const sources = nodes.filter((n) => n.type === 'reservoir' || n.type === 'tank');
    const pipes = links.filter((l) => l.type === 'pipe');

    let totalDemandLps = 0;
    let minGl = Infinity;
    let maxGl = -Infinity;
    let sumGl = 0;
    let totalPipeLenM = 0;
    let maxHeadlossM = 0;

    for (let i = 0; i < junctions.length; i++) {
      const n = junctions[i];
      totalDemandLps += Math.max(0, num(n.demand, 0));
      const gl = num(n.elevation, 0);
      if (gl < minGl) minGl = gl;
      if (gl > maxGl) maxGl = gl;
      sumGl += gl;
    }
    if (!Number.isFinite(minGl)) { minGl = 0; maxGl = 0; }
    const avgGl = junctions.length > 0 ? sumGl / junctions.length : 0;

    for (let i = 0; i < pipes.length; i++) {
      totalPipeLenM += Math.max(0, num(pipes[i].length, 0));
    }

    let minPressure = Infinity;
    let maxPressure = -Infinity;
    let connectedJunctions = 0;
    let disconnectedJunctions = 0;
    if (results && results.ok && results.nodeResults) {
      let maxSourceHead = -Infinity;
      let minNodeHead = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const nr = results.nodeResults[nodes[i].id];
        if (!nr) continue;
        if (nodes[i].type === 'junction') {
          if (nr.connected) {
            connectedJunctions++;
            if (nr.pressure < minPressure) minPressure = nr.pressure;
            if (nr.pressure > maxPressure) maxPressure = nr.pressure;
            if (nr.head < minNodeHead) minNodeHead = nr.head;
          } else {
            disconnectedJunctions++;
          }
        } else if (nr.connected && nr.head > maxSourceHead) {
          maxSourceHead = nr.head;
        }
      }
      if (Number.isFinite(maxSourceHead) && Number.isFinite(minNodeHead)) {
        maxHeadlossM = Math.max(0, maxSourceHead - minNodeHead);
      }
    }

    return {
      nodeCount: nodes.length,
      junctionCount: junctions.length,
      sourceCount: sources.length,
      pipeCount: pipes.length,
      totalDemandLps,
      totalDemandMld: totalDemandLps / MLD_TO_LPS,
      minGl,
      maxGl,
      avgGl,
      glSpread: Math.max(0, maxGl - minGl),
      totalPipeLenM,
      totalPipeLenKm: totalPipeLenM / 1000,
      minPressure: Number.isFinite(minPressure) ? minPressure : null,
      maxPressure: Number.isFinite(maxPressure) ? maxPressure : null,
      maxHeadlossM,
      connectedJunctions,
      disconnectedJunctions
    };
  }

  // =========================================================================
  // 1. CPHEEO DESIGN & DEMAND + LIVE NETWORK AUDIT
  // =========================================================================
  function computeDesignAndAudit(params, network, results) {
    const p = params || {};
    const cityClass = CITY_PRESETS[p.cityClass] ? p.cityClass : 'class12';
    const preset = CITY_PRESETS[cityClass];

    const ozPop = Math.max(100, num(p.population, 50000));
    const cityPop = Math.max(ozPop, num(p.cityPopulation, ozPop));
    const lpcd = Math.max(40, num(p.lpcd, preset.lpcd));
    const floatingPct = Math.max(0, num(p.floatingPct, preset.floatingPct));
    const floatingLpcd = Math.max(15, num(p.floatingLpcd, 45));
    const semiCommPct = Math.max(0, num(p.semiCommPct, preset.semiCommPct));
    const sourceType = p.sourceType === 'groundwater' ? 'groundwater' : 'surface';
    const terrain = p.terrain === 'hilly' ? 'hilly' : 'plain';
    const peakFactor = Math.max(1.0, num(p.peakFactor, preset.peakFactor));
    const minResidualM = Math.max(5, num(p.minPressure, preset.minPressure));
    const maxResidualM = Math.max(minResidualM + 3, preset.maxTargetPressure);
    const minPipeDiaMm = terrain === 'hilly' ? 80 : preset.minPipeDia;

    // CPHEEO Fig 2.4 & Table 2.7 Sl. 6: Surface <= 15% (1+3+1+10), Groundwater <= 11% (1+10)
    const lossPct = num(p.lossPct, sourceType === 'groundwater' ? 11 : 15);
    const distLossPct = 10;

    // Domestic, Floating, Semi-Commercial (in KLD)
    const domesticKld = (ozPop * lpcd) / 1000;
    const floatingPop = Math.round(ozPop * (floatingPct / 100));
    const floatingKld = (floatingPop * floatingLpcd) / 1000;
    const semiCommKld = domesticKld * (semiCommPct / 100);

    // CPHEEO Eq. 2.1 & Table 2.7 Sl. 13: Fire Demand = 100 * sqrt(P_city_thousands) m3/day (for pop > 50k)
    const cityFireKld = cityPop >= 50000 ? 100 * Math.sqrt(cityPop / 1000) : (cityPop >= 20000 ? 50 * Math.sqrt(cityPop / 1000) : 0);
    const ozFireKld = cityPop > 0 ? cityFireKld * (ozPop / cityPop) : 0;
    const esrFireReserveKl = ozFireKld / 3; // 1/3rd stored at bottom of ESR

    const netDemandKld = domesticKld + floatingKld + semiCommKld;
    // Gross demand with system losses (at source) and distribution-level demand (with 10% UFW)
    const grossWithLossKld = netDemandKld / Math.max(0.5, 1 - lossPct / 100);
    const lossKld = grossWithLossKld - netDemandKld;
    const totalDesignKld = grossWithLossKld + ozFireKld;
    const totalDesignMld = totalDesignKld / 1000;
    const avgFlowLps = totalDesignMld * MLD_TO_LPS;
    const peakFlowLps = avgFlowLps * peakFactor;
    const peakFlowMld = totalDesignMld * peakFactor;

    // CPHEEO Table 2.7 Sl. 7(a): Transmission mains up to ESR designed for 22 hrs/day
    const trans22hrLps = (totalDesignKld * 1000) / (22 * 3600);
    const distGrossMld = (netDemandKld / (1 - distLossPct / 100) + ozFireKld) / 1000;

    // Live CPHEEO Compliance Audit on currently loaded WaterLite network
    const metrics = summarizeNetworkMetrics(network, results);
    const pipes = (network && Array.isArray(network.links)) ? network.links.filter((l) => l.type === 'pipe') : [];
    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];

    let lowPressNodes = 0;
    let negPressNodes = 0;
    let highPressNodes = 0;
    let lowVelPipes = 0;
    let highVelPipes = 0;
    let undersizedPipes = 0;
    let checkedPipes = 0;

    for (let i = 0; i < pipes.length; i++) {
      if (num(pipes[i].diameter, 0) < minPipeDiaMm) undersizedPipes++;
    }

    if (results && results.ok && !results.isSewer) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.type !== 'junction') continue;
        const nr = results.nodeResults[n.id];
        if (!nr || !nr.connected) continue;
        if (nr.pressure < 0) negPressNodes++;
        else if (nr.pressure < minResidualM) lowPressNodes++;
        if (nr.pressure > 60) highPressNodes++;
      }
      for (let i = 0; i < pipes.length; i++) {
        const lr = results.linkResults[pipes[i].id];
        if (!lr || !lr.active) continue;
        checkedPipes++;
        // CPHEEO Sec 12.11: Velocity should not be < 0.3 m/s in pipes > 80/100mm, and <= 2.0 m/s
        if (lr.velocity < 0.3 && num(pipes[i].diameter, 0) > minPipeDiaMm) lowVelPipes++;
        if (lr.velocity > 2.0) highVelPipes++;
      }
    }

    const totalChecks = Math.max(1, metrics.connectedJunctions + checkedPipes + pipes.length);
    const totalViolations = negPressNodes * 2 + lowPressNodes + lowVelPipes + highVelPipes + undersizedPipes + metrics.disconnectedJunctions;
    const complianceScore = Math.max(0, Math.min(100, Math.round(100 * (1 - totalViolations / totalChecks))));

    return {
      cityClass,
      sourceType,
      terrain,
      ozPop,
      cityPop,
      lpcd,
      peakFactor,
      lossPct,
      minResidualM,
      maxResidualM,
      minPipeDiaMm,
      domesticKld,
      floatingPop,
      floatingKld,
      semiCommKld,
      cityFireKld,
      ozFireKld,
      esrFireReserveKl,
      netDemandKld,
      lossKld,
      totalDesignKld,
      totalDesignMld,
      distGrossMld,
      avgFlowLps,
      peakFlowLps,
      peakFlowMld,
      trans22hrLps,
      designPeriods: {
        headworks: 50,
        intermediate: 15, // Tubewells, WTP, CWR, Pumping Machinery
        ultimate: 30      // ESR/OHT, Transmission & Distribution Pipes, Pump House
      },
      audit: {
        hasResults: Boolean(results && results.ok && !results.isSewer),
        connectedJunctions: metrics.connectedJunctions,
        disconnectedJunctions: metrics.disconnectedJunctions,
        minPressure: metrics.minPressure,
        maxPressure: metrics.maxPressure,
        negPressNodes,
        lowPressNodes,
        highPressNodes,
        lowVelPipes,
        highVelPipes,
        undersizedPipes,
        glSpread: metrics.glSpread,
        needsPressureZoning: metrics.glSpread > 20,
        complianceScore
      }
    };
  }

  // =========================================================================
  // 2. CPHEEO ZONING (PRESSURE ZONES & OPERATIONAL ZONES)
  // =========================================================================
  function computeZoningPlan(params, network, results) {
    const p = params || {};
    const maxElevDiff = Math.max(5, num(p.maxElevDiff, 20)); // CPHEEO Sec 12.2.5: 20-25m threshold
    const minResidualM = Math.max(5, num(p.minResidualHead, 17));
    const headlossM = Math.max(1, num(p.headlossAllowance, 5)); // CPHEEO Sec 12.11.3: 5m default
    const method = p.method === 'source' ? 'source' : 'elevation';

    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const metrics = summarizeNetworkMetrics(network, results);

    const nodeZoneMap = new Map(); // nodeId -> zoneIndex (0-based)
    const adj = new Map();
    for (let i = 0; i < nodes.length; i++) adj.set(nodes[i].id, []);
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.status === 'closed') continue;
      if (adj.has(l.from)) adj.get(l.from).push({ to: l.to, link: l });
      if (adj.has(l.to)) adj.get(l.to).push({ to: l.from, link: l });
    }

    const sources = nodes.filter((n) => n.type === 'reservoir' || n.type === 'tank');

    if (method === 'source' && sources.length > 1) {
      // Multi-source BFS: assign each node to nearest hydraulic source (Operational Zone per ESR/Source)
      const queue = [];
      for (let i = 0; i < sources.length; i++) {
        nodeZoneMap.set(sources[i].id, i);
        queue.push(sources[i].id);
      }
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const zIdx = nodeZoneMap.get(cur);
        const nbrs = adj.get(cur) || [];
        for (let k = 0; k < nbrs.length; k++) {
          const nxt = nbrs[k].to;
          if (!nodeZoneMap.has(nxt)) {
            nodeZoneMap.set(nxt, zIdx);
            queue.push(nxt);
          }
        }
      }
      // Assign any disconnected nodes to extra zone
      let extraIdx = sources.length;
      for (let i = 0; i < nodes.length; i++) {
        if (!nodeZoneMap.has(nodes[i].id)) nodeZoneMap.set(nodes[i].id, extraIdx);
      }
    } else {
      // CPHEEO Sec 12.2.5 Elevation Band Pressure Zoning
      const span = Math.max(0.01, metrics.glSpread);
      const bandCount = Math.max(1, Math.min(12, Math.ceil(span / maxElevDiff)));
      const bandStep = span / bandCount;
      for (let i = 0; i < nodes.length; i++) {
        const gl = num(nodes[i].elevation, metrics.minGl);
        let zIdx = Math.floor((gl - metrics.minGl) / Math.max(bandStep, 0.01));
        if (zIdx < 0) zIdx = 0;
        if (zIdx >= bandCount) zIdx = bandCount - 1;
        nodeZoneMap.set(nodes[i].id, zIdx);
      }
    }

    // Aggregate zone statistics & detect cross-connection boundary pipes
    const zoneBuckets = new Map();
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const zIdx = nodeZoneMap.get(n.id) ?? 0;
      if (!zoneBuckets.has(zIdx)) {
        zoneBuckets.set(zIdx, {
          index: zIdx,
          zoneId: `OZ-${zIdx + 1}`,
          color: getZoneColor(zIdx),
          nodes: [],
          junctionCount: 0,
          sourceCount: 0,
          demandLps: 0,
          pipeLenM: 0,
          minGl: Infinity,
          maxGl: -Infinity,
          sumGl: 0
        });
      }
      const b = zoneBuckets.get(zIdx);
      b.nodes.push(n.id);
      const gl = num(n.elevation, 0);
      if (gl < b.minGl) b.minGl = gl;
      if (gl > b.maxGl) b.maxGl = gl;
      b.sumGl += gl;
      if (n.type === 'junction') {
        b.junctionCount++;
        b.demandLps += Math.max(0, num(n.demand, 0));
      } else {
        b.sourceCount++;
      }
    }

    const crossConnections = [];
    const linkZoneMap = new Map();
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const za = nodeZoneMap.get(l.from) ?? 0;
      const zb = nodeZoneMap.get(l.to) ?? 0;
      linkZoneMap.set(l.id, za);
      if (za !== zb) {
        crossConnections.push({
          linkId: l.id,
          label: l.label,
          fromZone: `OZ-${za + 1}`,
          toZone: `OZ-${zb + 1}`,
          diameter: num(l.diameter, 150)
        });
      } else if (zoneBuckets.has(za) && l.type === 'pipe') {
        zoneBuckets.get(za).pipeLenM += Math.max(0, num(l.length, 0));
      }
    }

    const zones = Array.from(zoneBuckets.values())
      .sort((a, b) => a.index - b.index)
      .map((b) => {
        const avgGl = b.nodes.length > 0 ? b.sumGl / b.nodes.length : 0;
        const minGl = Number.isFinite(b.minGl) ? b.minGl : 0;
        const maxGl = Number.isFinite(b.maxGl) ? b.maxGl : 0;
        const glSpread = Math.max(0, maxGl - minGl);
        const demandMld = b.demandLps / MLD_TO_LPS;
        // CPHEEO Sec 12.11.3: Commanding LSL = Max GL in OZ + Min Residual Head + 5m headloss
        const commandingLsl = maxGl + minResidualM + headlossM;
        const suggestedStaging = Math.max(12, Math.round(commandingLsl - avgGl));
        // CPHEEO Table 2.7 Sl. 12: ESR min 33% of OZ daily demand
        const suggestedEsrKl = ceilStep((demandMld * 1000) * 0.33, 50);
        const needsPrvBpt = glSpread > maxElevDiff;
        return {
          index: b.index,
          zoneId: b.zoneId,
          color: b.color,
          nodeCount: b.nodes.length,
          junctionCount: b.junctionCount,
          sourceCount: b.sourceCount,
          demandLps: b.demandLps,
          demandMld,
          pipeLenKm: b.pipeLenM / 1000,
          minGl,
          maxGl,
          avgGl,
          glSpread,
          commandingLsl,
          suggestedStaging,
          suggestedEsrKl,
          needsPrvBpt
        };
      });

    return {
      method,
      maxElevDiff,
      minResidualM,
      headlossM,
      networkGlSpread: metrics.glSpread,
      needsPressureZoning: metrics.glSpread > maxElevDiff,
      zones,
      crossConnections,
      nodeZoneMap,
      linkZoneMap
    };
  }

  // =========================================================================
  // 3. CPHEEO DMA PLANNER & WATER AUDIT (Sec 2.5, 12.14–12.15, 14.7)
  // =========================================================================
  function computeDmaPlan(params, network, results) {
    const p = params || {};
    // CPHEEO Sec 14.7.1: 500 to 3,000 HSC per DMA in plain areas
    const targetHsc = Math.max(100, Math.min(3000, num(p.targetConnections, 1500)));
    const personsPerHh = Math.max(2, num(p.personsPerHH, 5));
    const lpcd = Math.max(40, num(p.lpcd, 135));
    const targetNrwPct = Math.max(0, Math.min(50, num(p.targetNrwPct, 10))); // CPHEEO DMA target <= 10%
    const maxRepairHsc = p.terrain === 'hilly' ? 80 : 250; // CPHEEO Sec 12.2: 250 plain / 80 hilly

    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const metrics = summarizeNetworkMetrics(network, results);

    // Estimate HSC per junction from demand (L/s -> KLD -> Pop -> HH) or fallback 25 HH/junction
    const demandPerHhLps = (personsPerHh * lpcd) / 86400; // L/s per household
    const junctions = nodes.filter((n) => n.type === 'junction');
    const nodeHsc = new Map();
    let totalHsc = 0;
    for (let i = 0; i < junctions.length; i++) {
      const n = junctions[i];
      const dem = Math.max(0, num(n.demand, 0));
      const hsc = dem > 0 ? Math.max(1, Math.round(dem / demandPerHhLps)) : 25;
      nodeHsc.set(n.id, hsc);
      totalHsc += hsc;
    }

    const desiredDmaCount = Math.max(1, Math.min(24, Math.ceil(totalHsc / targetHsc)));
    const targetNodesPerDma = Math.max(1, Math.ceil(junctions.length / desiredDmaCount));

    // Build adjacency list for contiguous graph partitioning
    const adj = new Map();
    for (let i = 0; i < nodes.length; i++) adj.set(nodes[i].id, []);
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.status === 'closed') continue;
      if (adj.has(l.from)) adj.get(l.from).push({ to: l.to, link: l });
      if (adj.has(l.to)) adj.get(l.to).push({ to: l.from, link: l });
    }

    // Order nodes spatially (x + y sweep) for clean, compact, geographically coherent DMAs
    const sortedJunctions = junctions.slice().sort((a, b) => (a.x - b.x) || (a.y - b.y));
    const nodeDmaMap = new Map();
    let currentDmaIdx = 0;

    for (let i = 0; i < sortedJunctions.length; i++) {
      const seed = sortedJunctions[i];
      if (nodeDmaMap.has(seed.id)) continue;

      const dmaIdx = currentDmaIdx++;
      const queue = [seed.id];
      nodeDmaMap.set(seed.id, dmaIdx);
      let dmaHsc = nodeHsc.get(seed.id) || 0;
      let dmaNodeCnt = 1;
      let head = 0;

      while (head < queue.length && (dmaHsc < targetHsc && dmaNodeCnt < targetNodesPerDma * 1.35)) {
        const cur = queue[head++];
        const nbrs = adj.get(cur) || [];
        for (let k = 0; k < nbrs.length; k++) {
          const nxt = nbrs[k].to;
          if (nodeDmaMap.has(nxt) || !nodeHsc.has(nxt)) continue;
          nodeDmaMap.set(nxt, dmaIdx);
          dmaHsc += nodeHsc.get(nxt) || 0;
          dmaNodeCnt++;
          queue.push(nxt);
          if (dmaHsc >= targetHsc && dmaNodeCnt >= Math.max(2, Math.floor(targetNodesPerDma * 0.5))) break;
        }
      }
    }

    // Sources belong to nearest adjacent DMA (or DMA-1)
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (nodeDmaMap.has(n.id)) continue;
      const nbrs = adj.get(n.id) || [];
      let assigned = 0;
      for (let k = 0; k < nbrs.length; k++) {
        if (nodeDmaMap.has(nbrs[k].to)) { assigned = nodeDmaMap.get(nbrs[k].to); break; }
      }
      nodeDmaMap.set(n.id, assigned);
    }

    // Summarize each DMA & count boundary isolation valves + inlets
    const dmaBuckets = new Map();
    for (let i = 0; i < junctions.length; i++) {
      const n = junctions[i];
      const idx = nodeDmaMap.get(n.id) ?? 0;
      if (!dmaBuckets.has(idx)) {
        dmaBuckets.set(idx, {
          index: idx,
          dmaId: `DMA-${idx + 1}`,
          color: getZoneColor(idx),
          junctions: 0,
          hsc: 0,
          demandLps: 0,
          pipeLenM: 0,
          minGl: Infinity,
          maxGl: -Infinity,
          minPressure: Infinity,
          criticalNode: n.label,
          boundaryLinks: []
        });
      }
      const b = dmaBuckets.get(idx);
      b.junctions++;
      b.hsc += nodeHsc.get(n.id) || 0;
      b.demandLps += Math.max(0, num(n.demand, 0));
      const gl = num(n.elevation, 0);
      if (gl < b.minGl) b.minGl = gl;
      if (gl > b.maxGl) b.maxGl = gl;
      if (results && results.ok && results.nodeResults && results.nodeResults[n.id] && results.nodeResults[n.id].connected) {
        const pr = results.nodeResults[n.id].pressure;
        if (pr < b.minPressure) { b.minPressure = pr; b.criticalNode = n.label; }
      }
    }

    const linkDmaMap = new Map();
    const boundaryValves = [];
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const da = nodeDmaMap.get(l.from) ?? 0;
      const db = nodeDmaMap.get(l.to) ?? 0;
      linkDmaMap.set(l.id, da);
      if (da !== db) {
        boundaryValves.push({ linkId: l.id, label: l.label, dmaA: `DMA-${da + 1}`, dmaB: `DMA-${db + 1}` });
        if (dmaBuckets.has(da)) dmaBuckets.get(da).boundaryLinks.push(l.label);
        if (dmaBuckets.has(db)) dmaBuckets.get(db).boundaryLinks.push(l.label);
      } else if (dmaBuckets.has(da) && l.type === 'pipe') {
        dmaBuckets.get(da).pipeLenM += Math.max(0, num(l.length, 0));
      }
    }

    const dmas = Array.from(dmaBuckets.values())
      .sort((a, b) => a.index - b.index)
      .map((b) => {
        const glSpread = Number.isFinite(b.minGl) ? Math.max(0, b.maxGl - b.minGl) : 0;
        const demandMld = b.demandLps / MLD_TO_LPS;
        const population = b.hsc * personsPerHh;
        // 1 metered inlet (Isolation Valve + Bulk Meter + FCV) + remaining boundary links closed for Zero-Pressure Test
        const isolationValvesToClose = Math.max(0, b.boundaryLinks.length - 1);
        const repairValvesNeeded = Math.max(1, Math.ceil(b.hsc / maxRepairHsc));
        const sizeStatus = b.hsc > 3000 ? 'oversize' : b.hsc < 500 ? 'small' : 'optimal';
        return {
          index: b.index,
          dmaId: b.dmaId,
          color: b.color,
          junctions: b.junctions,
          hsc: b.hsc,
          population,
          demandLps: b.demandLps,
          demandMld,
          pipeLenKm: b.pipeLenM / 1000,
          glSpread,
          flatTerrainOk: glSpread <= 5, // CPHEEO Sec 12.14.1: 4–5m ideal
          minPressure: Number.isFinite(b.minPressure) ? b.minPressure : null,
          criticalNode: b.criticalNode,
          inletAssembly: 'Isolation Valve → Bulk Meter → PRV/FCV',
          isolationValvesToClose,
          repairValvesNeeded,
          sizeStatus
        };
      });

    // CPHEEO Eq. 12.16–12.18 NRW Water Audit Calculator (optional live MNF/LNF inputs)
    const dmaInflowMld = Math.max(0, num(p.dmaInflowMld, metrics.totalDemandMld > 0 ? metrics.totalDemandMld : 2.0));
    const billedMld = Math.max(0, num(p.billedConsumptionMld, dmaInflowMld * (1 - targetNrwPct / 100)));
    const totalNrwMld = Math.max(0, dmaInflowMld - billedMld);
    const totalNrwPct = dmaInflowMld > 0 ? (totalNrwMld / dmaInflowMld) * 100 : 0;
    const mnfLps = Math.max(0, num(p.mnfLps, (dmaInflowMld * MLD_TO_LPS) * 0.14));
    const lnfLps = Math.max(0, num(p.lnfLps, (dmaInflowMld * MLD_TO_LPS) * 0.05));
    const nnfLps = Math.max(0, mnfLps - lnfLps); // Eq 12.17: NNF = MNF - LNF (Physical Leakage)
    const physicalLossMld = nnfLps / MLD_TO_LPS;
    const commercialLossMld = Math.max(0, totalNrwMld - physicalLossMld); // Eq 12.18

    return {
      targetHsc,
      targetNrwPct,
      maxRepairHsc,
      totalHsc,
      dmas,
      boundaryValves,
      nodeDmaMap,
      linkDmaMap,
      waterAudit: {
        dmaInflowMld,
        billedMld,
        totalNrwMld,
        totalNrwPct,
        compliant10Pct: totalNrwPct <= 10.01,
        mnfLps,
        lnfLps,
        nnfLps,
        physicalLossMld,
        commercialLossMld
      }
    };
  }

  // =========================================================================
  // 4. CPHEEO CWR & SUCTION SUMP DESIGN (Sec 2.8.1.17, 5.2.7, 5.3)
  // =========================================================================
  function computeCwrDesign(params) {
    const p = params || {};
    const dailyDemandMld = Math.max(0.05, num(p.dailyDemandMld, 5.0));
    const dailyDemandKl = dailyDemandMld * 1000;
    const pumpingHours = Math.max(4, Math.min(24, num(p.pumpingHours, 22))); // CPHEEO 22 hrs transmission
    const rule = p.cwrRule || 'tubewell25esr';
    const esrCapKl = Math.max(50, num(p.esrCapKl, ceilStep(dailyDemandKl * 0.33, 50)));
    const customPct = Math.max(5, Math.min(100, num(p.customPct, 25)));
    const shape = p.shape === 'rectangular' ? 'rectangular' : 'circular';
    const swd = Math.max(2.0, Math.min(6.0, num(p.swd, 4.0)));
    const freeboard = Math.max(0.3, num(p.freeboard, 0.5));
    const tdhM = Math.max(5, num(p.tdhM, 32));
    const pumpEff = Math.max(0.4, Math.min(0.92, num(p.pumpEffPct, 75) / 100));
    const motorEff = Math.max(0.5, Math.min(0.96, num(p.motorEffPct, 90) / 100));
    const pumpConfig = p.pumpConfig === '2W+1S' ? '2W+1S' : '1W+1S';
    const bellMouthDiaMm = Math.max(100, num(p.bellMouthDiaMm, 300));

    // Pump discharge rate for given pumping hours
    const pumpFlowLps = (dailyDemandKl * 1000) / (pumpingHours * 3600);
    const pumpFlowM3Hr = dailyDemandKl / pumpingHours;
    const pumpFlowLpm = pumpFlowLps * 60;

    let rawCapKl = 0;
    let ruleDesc = '';
    if (rule === 'tubewell25esr') {
      // CPHEEO Sec 2.8.1.17 (p.31): 25% of planned ESR capacity
      rawCapKl = 0.25 * esrCapKl;
      ruleDesc = 'CPHEEO Sec 2.8.1.17 (25% of ESR Capacity)';
    } else if (rule === 'suction1_5hr') {
      // CPHEEO Sec 5.3b (p.218): Min 1.5 hours balancing at pump discharge rate
      rawCapKl = pumpFlowM3Hr * 1.5;
      ruleDesc = 'CPHEEO Sec 5.3b (Min 1.5 hr Suction Sump)';
    } else if (rule === 'wtp8hr') {
      // WTP Clear Water Reservoir: 8 hrs (1/3rd daily demand) detention
      rawCapKl = dailyDemandKl / 3;
      ruleDesc = 'CPHEEO WTP CWR (8 hr / 33% Daily Storage)';
    } else {
      rawCapKl = dailyDemandKl * (customPct / 100);
      ruleDesc = `Custom (${customPct}% of Daily Demand)`;
    }

    const designCapKl = ceilStep(rawCapKl, 25);
    const detentionHours = pumpFlowM3Hr > 0 ? designCapKl / pumpFlowM3Hr : 0;

    // Geometry
    const planAreaM2 = designCapKl / swd;
    const circularDiaM = Math.sqrt((4 * planAreaM2) / Math.PI);
    const rectWidthM = Math.sqrt(planAreaM2 / 1.5);
    const rectLenM = rectWidthM * 1.5;
    const totalDepthM = swd + freeboard;

    // CPHEEO Sec 5.2.7 (IS 1710) Pump Sump Hydraulics
    const bellD = bellMouthDiaMm / 1000;
    const approachArea = (shape === 'circular' ? circularDiaM : rectWidthM) * swd;
    const approachVelMs = approachArea > 0 ? (pumpFlowLps / 1000) / approachArea : 0;
    const velocityOk = approachVelMs <= 0.3; // CPHEEO Sec 5.2.7(ix): <= 0.3 m/s

    const workingPumps = pumpConfig === '2W+1S' ? 2 : 1;
    const standbyPumps = 1;
    const qPerPumpLps = pumpFlowLps / workingPumps;
    const qPerPumpLpm = qPerPumpLps * 60;
    const kwPerPump = (1000 * GRAVITY * (qPerPumpLps / 1000) * tdhM) / (1000 * pumpEff * motorEff);
    const hpPerPump = kwPerPump / 0.7457;

    return {
      dailyDemandMld,
      pumpingHours,
      rule,
      ruleDesc,
      rawCapKl,
      designCapKl,
      detentionHours,
      shape,
      swd,
      freeboard,
      totalDepthM,
      planAreaM2,
      circularDiaM,
      rectLenM,
      rectWidthM,
      pumpFlowLps,
      pumpFlowLpm,
      pumpConfig,
      workingPumps,
      standbyPumps,
      qPerPumpLps,
      qPerPumpLpm,
      tdhM,
      kwPerPump,
      hpPerPump,
      is1710: {
        approachVelMs,
        velocityOk,
        floorClearanceM: bellD * 0.5,        // C = D/2
        minSpacingM: bellD * 2.0,            // S = 2.0D - 2.5D
        maxSpacingM: bellD * 2.5,
        rearClearanceMaxM: bellD * 0.75,     // B <= 0.75D
        flatApproachMinM: bellD * 5.0,       // >= 5D
        slabAboveGlMinM: 0.75                // 0.75 - 1.0 m above GL
      }
    };
  }

  // =========================================================================
  // 5. CPHEEO OHT / ESR DESIGN (Table 2.7 Sl. 10–13, Sec 12.3.1, 12.11.3)
  // =========================================================================
  function computeOhtDesign(params, network, results) {
    const p = params || {};
    const metrics = summarizeNetworkMetrics(network, results);

    const dailyDemandMld = Math.max(0.05, num(p.dailyDemandMld, metrics.totalDemandMld > 0 ? metrics.totalDemandMld : 3.0));
    const dailyDemandKl = dailyDemandMld * 1000;
    const schemeType = p.schemeType === 'rural' ? 'rural' : 'urban';
    // CPHEEO Table 2.7 Sl. 12: Urban >= 33%, Rural 50% of ultimate demand
    const storagePct = num(p.storagePct, schemeType === 'rural' ? 50 : 33);
    const ozPop = Math.max(100, num(p.ozPopulation, Math.round((dailyDemandKl * 1000) / 150)));
    const cityPop = Math.max(ozPop, num(p.cityPopulation, ozPop));

    const ohtSiteGl = num(p.ohtSiteGl, metrics.avgGl || 100);
    const maxZoneGl = num(p.maxZoneGl, metrics.maxGl || ohtSiteGl);
    const minResidualM = Math.max(5, num(p.minResidualHead, schemeType === 'rural' ? 12 : 17));
    const headlossM = Math.max(1, num(p.headlossM, metrics.maxHeadlossM > 1 ? Math.min(metrics.maxHeadlossM, 15) : 5));
    const freeboard = Math.max(0.3, num(p.freeboard, 0.3));

    // Balancing storage + 1/3rd OZ Fire Storage (Table 2.7 Sl. 12 & 13)
    const balancingKl = dailyDemandKl * (storagePct / 100);
    const cityFireKld = cityPop >= 50000 ? 100 * Math.sqrt(cityPop / 1000) : 0;
    const ozFireKld = cityPop > 0 ? cityFireKld * (ozPop / cityPop) : 0;
    const fireReserveKl = ozFireKld / 3;

    const rawTotalKl = balancingKl + fireReserveKl;
    const designCapKl = ceilStep(rawTotalKl, 50);

    // CPHEEO Table 2.7 Sl. 12 (p.80) Maximum SWD rule!
    const maxAllowedSwd = designCapKl <= 100 ? 3.0 : designCapKl <= 1000 ? 4.0 : 5.0;
    const swd = Math.min(maxAllowedSwd, Math.max(2.5, num(p.swd, maxAllowedSwd)));
    const tankAreaM2 = designCapKl / swd;
    const tankDiaM = Math.sqrt((4 * tankAreaM2) / Math.PI);
    const fireDepthM = tankAreaM2 > 0 ? fireReserveKl / tankAreaM2 : 0;

    // CPHEEO Sec 12.3.1 & 12.11.3: LSL = Max Zone GL + Min Residual Head + Headloss
    const requiredLsl = maxZoneGl + minResidualM + headlossM;
    const rawStaging = requiredLsl - ohtSiteGl;
    const recommendedStaging = Math.max(12, Math.ceil(rawStaging));
    const fsl = ohtSiteGl + recommendedStaging + swd;
    const vfdAdvisory = rawStaging > 24; // Very tall staging -> consider VFD booster or split OZ

    return {
      dailyDemandMld,
      schemeType,
      storagePct,
      balancingKl,
      ozFireKld,
      fireReserveKl,
      rawTotalKl,
      designCapKl,
      maxAllowedSwd,
      swd,
      freeboard,
      tankDiaM,
      fireDepthM,
      ohtSiteGl,
      maxZoneGl,
      minResidualM,
      headlossM,
      requiredLsl,
      rawStaging,
      recommendedStaging,
      lsl: ohtSiteGl + recommendedStaging,
      fsl,
      vfdAdvisory,
      inletSequence: 'Isolation Valve → Bulk Meter → PRV (if steep) → FCV (Fig. 12.21)'
    };
  }

  // =========================================================================
  // 6. CPHEEO TUBEWELL & RISING MAIN DESIGN (Sec 2.8.1.17, 4.10, 5.4, 5.6, Ch.6)
  // =========================================================================
  function computeTubewellDesign(params) {
    const p = params || {};
    const dailyDemandMld = Math.max(0.05, num(p.dailyDemandMld, 3.0));
    // CPHEEO Sec 2.8.1.17: Groundwater system total loss <= 11%
    const gwLossPct = Math.max(0, Math.min(25, num(p.gwLossPct, 11)));
    const safeYieldLpm = Math.max(100, num(p.safeYieldLpm, 1500));
    const pumpingHours = Math.max(4, Math.min(22, num(p.pumpingHours, 16)));
    const staticWaterDepth = Math.max(1, num(p.staticWaterDepth, 15));
    const seasonalDrop = Math.max(0, num(p.seasonalDrop, 3));
    const drawdown = Math.max(0.5, num(p.drawdown, 6));
    const twGl = num(p.twGl, 80);
    const deliveryGl = num(p.deliveryGl, 82);
    const deliveryHeight = Math.max(0, num(p.deliveryHeight, 20)); // OHT FSL above GL or CWR height
    const terminalHead = Math.max(0, num(p.terminalHead, 2));
    const risingMainLen = Math.max(10, num(p.risingMainLen, 500));
    const hazenC = Math.max(80, num(p.hazenC, 140)); // DI K-9 C=140
    const pumpEff = Math.max(0.4, Math.min(0.9, num(p.pumpEffPct, 72) / 100));
    const motorEff = Math.max(0.5, Math.min(0.95, num(p.motorEffPct, 88) / 100));

    const grossDailyKl = (dailyDemandMld * 1000) / Math.max(0.5, 1 - gwLossPct / 100);
    const yieldPerWellKlDay = (safeYieldLpm * 60 * pumpingHours) / 1000;
    const workingWells = Math.max(1, Math.ceil(grossDailyKl / yieldPerWellKlDay));
    const standbyWells = Math.max(1, Math.ceil(workingWells * 0.25)); // Min +1 standby (25%)
    const totalWells = workingWells + standbyWells;

    // Specific capacity K = Q / h (CPHEEO Eq. 4.3)
    const specificCapacityLpmPerM = safeYieldLpm / drawdown;
    const qPerWellLps = safeYieldLpm / 60;
    const qPerWellM3s = qPerWellLps / 1000;

    // Economical Rising Main Diameter (Lea's formula D = 1.1 * sqrt(Q), checked for V = 0.8–1.8 m/s)
    const rawEcoDiaMm = 1.1 * Math.sqrt(qPerWellM3s) * 1000;
    let risingDiaMm = snapCommercialDia(rawEcoDiaMm, 100);
    let rmHyd = hazenWilliamsHeadloss(qPerWellLps, risingMainLen, risingDiaMm, hazenC);
    // Keep velocity <= 1.8 m/s for pumping economy
    while (rmHyd.velocity > 1.8 && risingDiaMm < 1200) {
      risingDiaMm = snapCommercialDia(risingDiaMm + 1, 100);
      rmHyd = hazenWilliamsHeadloss(qPerWellLps, risingMainLen, risingDiaMm, hazenC);
    }

    const pumpingWaterLevelDepth = staticWaterDepth + seasonalDrop + drawdown;
    const staticLiftM = pumpingWaterLevelDepth + Math.max(0, deliveryGl - twGl) + deliveryHeight;
    const minorLossM = rmHyd.hf * 0.1;
    const tdhM = staticLiftM + rmHyd.hf + minorLossM + terminalHead;

    const kwPerPump = (1000 * GRAVITY * qPerWellM3s * tdhM) / (1000 * pumpEff * motorEff);
    const hpPerPump = kwPerPump / 0.7457;
    // CPHEEO Sec 5.6.2.8: 1-phase 230V up to 2.25 kW, 3-phase 415V >= 0.5 kW
    const powerPhase = kwPerPump <= 2.25 ? '1-Phase 230V / 3-Phase 415V' : '3-Phase 415V';

    // CPHEEO Sec 2.8.1.17: Pump TW -> Common CWR (25% of ESR) -> ESR (never direct to distribution!)
    const plannedEsrKl = ceilStep(grossDailyKl * 0.33, 50);
    const recommendedCwrKl = ceilStep(plannedEsrKl * 0.25, 25);

    return {
      dailyDemandMld,
      gwLossPct,
      grossDailyKl,
      safeYieldLpm,
      qPerWellLps,
      pumpingHours,
      yieldPerWellKlDay,
      workingWells,
      standbyWells,
      totalWells,
      specificCapacityLpmPerM,
      pumpingWaterLevelDepth,
      staticLiftM,
      risingMainLen,
      risingDiaMm,
      risingVelMs: rmHyd.velocity,
      risingHfM: rmHyd.hf,
      risingGradMPerKm: rmHyd.gradMPerKm,
      minorLossM,
      terminalHead,
      tdhM,
      kwPerPump,
      hpPerPump,
      powerPhase,
      recommendedCwrKl,
      pumpHouseCeilingMinM: 5.5, // CPHEEO Sec 5.4: 5–5.5 m
      designLifeYrs: 25          // CPHEEO Sec 4.10.10: >= 25 yrs
    };
  }

  return {
    CITY_PRESETS,
    ZONE_PALETTE,
    getZoneColor,
    summarizeNetworkMetrics,
    computeDesignAndAudit,
    computeZoningPlan,
    computeDmaPlan,
    computeCwrDesign,
    computeOhtDesign,
    computeTubewellDesign
  };
});
