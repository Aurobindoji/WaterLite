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
  // 2A. 2D GEOMETRY: BARRIER LINES, PIPE CROSSING GATES & ZONE POLYGONS
  // =========================================================================
  function pointToSegDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const rX = bx - ax, rY = by - ay;
    const sX = dx - cx, sY = dy - cy;
    const denom = rX * sY - rY * sX;
    const qpx = cx - ax, qpy = cy - ay;
    if (Math.abs(denom) < 1e-9) return { hit: false };
    const t = (qpx * sY - qpy * sX) / denom;
    const u = (qpx * rY - qpy * rX) / denom;
    if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
      const tc = Math.max(0, Math.min(1, t));
      return { hit: true, x: ax + tc * rX, y: ay + tc * rY, t: tc, u: Math.max(0, Math.min(1, u)) };
    }
    return { hit: false };
  }

  function pointInPolygon(x, y, pts) {
    if (!Array.isArray(pts) || pts.length < 3) return false;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y;
      const xj = pts[j].x, yj = pts[j].y;
      const intersect = ((yi > y) !== (yj > y)) &&
        (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function polygonCentroid(pts) {
    if (!Array.isArray(pts) || pts.length === 0) return { x: 0, y: 0 };
    if (pts.length < 3) {
      let sx = 0, sy = 0;
      for (let i = 0; i < pts.length; i++) { sx += pts[i].x; sy += pts[i].y; }
      return { x: sx / pts.length, y: sy / pts.length };
    }
    let area2 = 0, cx = 0, cy = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const cross = pts[j].x * pts[i].y - pts[i].x * pts[j].y;
      area2 += cross;
      cx += (pts[j].x + pts[i].x) * cross;
      cy += (pts[j].y + pts[i].y) * cross;
    }
    if (Math.abs(area2) < 1e-6) {
      let sx = 0, sy = 0;
      for (let i = 0; i < pts.length; i++) { sx += pts[i].x; sy += pts[i].y; }
      return { x: sx / pts.length, y: sy / pts.length };
    }
    return { x: cx / (3 * area2), y: cy / (3 * area2) };
  }

  function getLinkWorldPoints(link, nodeById) {
    const a = nodeById.get(link.from);
    const b = nodeById.get(link.to);
    if (!a || !b) return null;
    if (Array.isArray(link.vertices) && link.vertices.length >= 2) {
      const pts = link.vertices.slice();
      pts[0] = { x: a.x, y: a.y };
      pts[pts.length - 1] = { x: b.x, y: b.y };
      return pts;
    }
    return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
  }

  function crossingCoversHit(ix, iy, barrierPts, crossing, defaultTol) {
    if (!crossing) return false;
    const width = Math.max(num(crossing.width, 28), defaultTol || 18);
    // 1. Check direct distance from hit point to the crossing corridor line
    const dToGate = pointToSegDist(ix, iy, crossing.x1, crossing.y1, crossing.x2, crossing.y2);
    if (dToGate <= width) {
      // Also verify crossing gate actually intersects or lies close to this barrier
      for (let j = 1; j < barrierPts.length; j++) {
        const bHit = segmentsIntersect(
          crossing.x1, crossing.y1, crossing.x2, crossing.y2,
          barrierPts[j - 1].x, barrierPts[j - 1].y, barrierPts[j].x, barrierPts[j].y
        );
        if (bHit.hit && Math.hypot(ix - bHit.x, iy - bHit.y) <= width * 1.15) {
          return true;
        }
      }
      if (dToGate <= width * 0.75) return true;
    }
    return false;
  }

  function evaluateSegmentAgainstBarriers(pts, barriers, crossings, corridorTol) {
    const blockedHits = [];
    const allowedHits = [];
    if (!Array.isArray(pts) || pts.length < 2 || !Array.isArray(barriers) || barriers.length === 0) {
      return { blocked: false, crossedViaGate: false, blockedHits, allowedHits };
    }
    const cList = Array.isArray(crossings) ? crossings : [];
    const tol = Math.max(10, num(corridorTol, 24));

    for (let s = 1; s < pts.length; s++) {
      const p0 = pts[s - 1];
      const p1 = pts[s];
      for (let bIdx = 0; bIdx < barriers.length; bIdx++) {
        const bar = barriers[bIdx];
        const bPts = bar && Array.isArray(bar.points) ? bar.points : [];
        if (bPts.length < 2) continue;
        for (let k = 1; k < bPts.length; k++) {
          const hit = segmentsIntersect(p0.x, p0.y, p1.x, p1.y, bPts[k - 1].x, bPts[k - 1].y, bPts[k].x, bPts[k].y);
          if (!hit.hit) continue;

          // Check if an approved Crossing Gate allows the pipe to pass at this point
          let matchedCrossing = null;
          for (let cIdx = 0; cIdx < cList.length; cIdx++) {
            if (crossingCoversHit(hit.x, hit.y, bPts, cList[cIdx], tol)) {
              matchedCrossing = cList[cIdx];
              break;
            }
          }
          if (matchedCrossing) {
            allowedHits.push({
              x: hit.x,
              y: hit.y,
              barrierId: bar.id,
              barrierLabel: bar.label || bar.id,
              crossingId: matchedCrossing.id,
              crossingLabel: matchedCrossing.label || matchedCrossing.id
            });
          } else {
            blockedHits.push({
              x: hit.x,
              y: hit.y,
              barrierId: bar.id,
              barrierLabel: bar.label || bar.id
            });
          }
        }
      }
    }

    return {
      blocked: blockedHits.length > 0,
      crossedViaGate: blockedHits.length === 0 && allowedHits.length > 0,
      blockedHits,
      allowedHits
    };
  }

  function syncNetworkBarriers(network, opts) {
    const out = { blockedLinks: [], allowedLinks: [], totalBlocked: 0, totalAllowed: 0 };
    if (!network || !Array.isArray(network.links) || !Array.isArray(network.nodes)) return out;
    const barriers = Array.isArray(network.barriers) ? network.barriers : [];
    const crossings = Array.isArray(network.crossings) ? network.crossings : [];
    const tol = opts && opts.corridorTol ? opts.corridorTol : 24;

    const nodeById = new Map();
    for (let i = 0; i < network.nodes.length; i++) nodeById.set(network.nodes[i].id, network.nodes[i]);

    for (let i = 0; i < network.links.length; i++) {
      const l = network.links[i];
      const pts = getLinkWorldPoints(l, nodeById);
      const ev = pts ? evaluateSegmentAgainstBarriers(pts, barriers, crossings, tol) : { blocked: false, crossedViaGate: false, blockedHits: [], allowedHits: [] };

      if (ev.blocked) {
        l.barrierBlocked = true;
        l.barrierCrossedBy = null;
        l.barrierHits = ev.blockedHits;
        l.barrierAllowedHits = [];
        if (l.status !== 'closed') {
          l.status = 'closed';
          l.closedByBarrier = true;
        }
        out.blockedLinks.push(l.id);
      } else if (ev.crossedViaGate) {
        l.barrierBlocked = false;
        l.barrierCrossedBy = ev.allowedHits[0].crossingId;
        l.barrierHits = [];
        l.barrierAllowedHits = ev.allowedHits;
        if (l.closedByBarrier) {
          l.status = 'open';
          l.closedByBarrier = false;
        }
        out.allowedLinks.push(l.id);
      } else {
        l.barrierBlocked = false;
        l.barrierCrossedBy = null;
        l.barrierHits = [];
        l.barrierAllowedHits = [];
        if (l.closedByBarrier) {
          l.status = 'open';
          l.closedByBarrier = false;
        }
      }
    }

    out.totalBlocked = out.blockedLinks.length;
    out.totalAllowed = out.allowedLinks.length;
    return out;
  }

  // Farthest-point seeding + 2-pass Graph-Connected Voronoi (O(k*N), fast for 50k nodes)
  function partitionComponentGraph(comp, adj, k, nodeById) {
    const assignment = new Map();
    if (!comp || comp.length === 0) return assignment;
    const count = Math.max(1, Math.min(k, comp.length));
    if (count === 1) {
      for (let i = 0; i < comp.length; i++) assignment.set(comp[i].id, 0);
      return assignment;
    }

    const compSet = new Set(comp.map((n) => n.id));
    // Deterministic start seed: westernmost (lowest x, then lowest y)
    let firstIdx = 0;
    for (let i = 1; i < comp.length; i++) {
      if (comp[i].x < comp[firstIdx].x || (comp[i].x === comp[firstIdx].x && comp[i].y < comp[firstIdx].y)) {
        firstIdx = i;
      }
    }

    const seeds = [comp[firstIdx]];
    const minDistSq = new Float64Array(comp.length);
    for (let i = 0; i < comp.length; i++) {
      const dx = comp[i].x - seeds[0].x;
      const dy = comp[i].y - seeds[0].y;
      minDistSq[i] = dx * dx + dy * dy;
    }

    for (let s = 1; s < count; s++) {
      let farIdx = 0;
      let farD = -1;
      for (let i = 0; i < comp.length; i++) {
        if (minDistSq[i] > farD) { farD = minDistSq[i]; farIdx = i; }
      }
      const chosen = comp[farIdx];
      seeds.push(chosen);
      for (let i = 0; i < comp.length; i++) {
        const dx = comp[i].x - chosen.x;
        const dy = comp[i].y - chosen.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minDistSq[i]) minDistSq[i] = d2;
      }
    }

    const runMultiSourceBfs = (seedNodes) => {
      const localMap = new Map();
      const q = [];
      for (let s = 0; s < seedNodes.length; s++) {
        const id = seedNodes[s].id;
        if (!localMap.has(id)) {
          localMap.set(id, s);
          q.push(id);
        }
      }
      let head = 0;
      while (head < q.length) {
        const cur = q[head++];
        const cls = localMap.get(cur);
        const nbrs = adj.get(cur) || [];
        for (let i = 0; i < nbrs.length; i++) {
          const nxt = nbrs[i].to;
          if (compSet.has(nxt) && !localMap.has(nxt)) {
            localMap.set(nxt, cls);
            q.push(nxt);
          }
        }
      }
      // Fallback for any unreached node in comp -> nearest seed by Euclidean distance
      for (let i = 0; i < comp.length; i++) {
        const n = comp[i];
        if (!localMap.has(n.id)) {
          let bestS = 0, bestD = Infinity;
          for (let s = 0; s < seedNodes.length; s++) {
            const d = Math.hypot(n.x - seedNodes[s].x, n.y - seedNodes[s].y);
            if (d < bestD) { bestD = d; bestS = s; }
          }
          localMap.set(n.id, bestS);
        }
      }
      return localMap;
    };

    // 2 Lloyd-style refinement passes over actual pipe graph for compact, balanced zones
    let curSeeds = seeds;
    let curMap = runMultiSourceBfs(curSeeds);
    for (let iter = 0; iter < 2; iter++) {
      const sums = Array.from({ length: count }, () => ({ sx: 0, sy: 0, n: 0, members: [] }));
      for (let i = 0; i < comp.length; i++) {
        const nd = comp[i];
        const cls = curMap.get(nd.id) ?? 0;
        sums[cls].sx += nd.x;
        sums[cls].sy += nd.y;
        sums[cls].n++;
        sums[cls].members.push(nd);
      }
      const nextSeeds = [];
      for (let s = 0; s < count; s++) {
        const st = sums[s];
        if (st.n === 0) { nextSeeds.push(curSeeds[s]); continue; }
        const cx = st.sx / st.n;
        const cy = st.sy / st.n;
        let bestNd = st.members[0];
        let bestD = Infinity;
        for (let j = 0; j < st.members.length; j++) {
          const nd = st.members[j];
          const d = (nd.x - cx) * (nd.x - cx) + (nd.y - cy) * (nd.y - cy);
          if (d < bestD) { bestD = d; bestNd = nd; }
        }
        nextSeeds.push(bestNd);
      }
      curSeeds = nextSeeds;
      curMap = runMultiSourceBfs(curSeeds);
    }

    // Re-index clusters cleanly left-to-right (west-to-east) for intuitive OZ-1, OZ-2... numbering
    const order = Array.from({ length: count }, (_, s) => ({ s, x: curSeeds[s].x, y: curSeeds[s].y }));
    order.sort((a, b) => (Math.abs(a.x - b.x) > 10 ? a.x - b.x : a.y - b.y));
    const remap = new Map();
    order.forEach((o, newIdx) => remap.set(o.s, newIdx));

    curMap.forEach((oldCls, nid) => assignment.set(nid, remap.get(oldCls) ?? 0));
    return assignment;
  }

  // =========================================================================
  // 2. CPHEEO PRE-SOLVER AUTOMATIC ZONING (BARRIERS + POLYGONS + OHT COMMAND + GL)
  // =========================================================================
  function computeZoningPlan(params, network, results) {
    const p = params || {};
    const maxElevDiff = Math.max(5, num(p.maxElevDiff, 20)); // CPHEEO Sec 12.2.5: 20-25m threshold
    const minResidualM = Math.max(5, num(p.minResidualHead, 17));
    const headlossM = Math.max(1, num(p.headlossAllowance, 5)); // CPHEEO Sec 12.11.3: 5m default
    const method = p.method === 'source' ? 'source' : 'elevation';
    const targetZones = Math.max(0, Math.min(20, Math.round(num(p.targetZones, 0)))); // 0 = Auto CPHEEO OHT command sizing
    const maxZonePipeKm = Math.max(2, num(p.maxZonePipeKm, 35)); // ~35 km distribution pipe per OHT OZ
    const maxZoneRadiusM = Math.max(250, num(p.maxZoneRadiusM, 1250)); // ~1.25 km OHT command radius (2.5 km span)
    const maxZoneNodes = Math.max(80, num(p.maxZoneNodes, 2000)); // ~2,000 junctions per OHT OZ

    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const barriers = (network && Array.isArray(network.barriers)) ? network.barriers : [];
    const crossings = (network && Array.isArray(network.crossings)) ? network.crossings : [];
    const zonePolygons = (network && Array.isArray(network.zonePolygons)) ? network.zonePolygons : [];
    const metrics = summarizeNetworkMetrics(network, results);
    const mPerPx = getMetersPerCanvasUnit(network);

    const nodeById = new Map();
    for (let i = 0; i < nodes.length; i++) nodeById.set(nodes[i].id, nodes[i]);

    // Step 0: Evaluate every link against Barrier Lines & Crossing Gates (works BEFORE Design Solver!)
    const blockedLinkIds = new Set();
    const allowedLinkIds = new Set();
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const pts = getLinkWorldPoints(l, nodeById);
      const ev = pts ? evaluateSegmentAgainstBarriers(pts, barriers, crossings, 24) : { blocked: false, crossedViaGate: false };
      if (ev.blocked) blockedLinkIds.add(l.id);
      else if (ev.crossedViaGate) allowedLinkIds.add(l.id);
    }

    const nodeZoneMap = new Map(); // nodeId -> zoneIndex (0-based)
    const zoneMeta = new Map();    // zoneIndex -> { zoneId, name, color, manual, polygonId }
    let nextZoneIdx = 0;

    // Step 1: User-drawn Zone Polygons ("घेरा") — each polygon immediately becomes its own dedicated Zone!
    for (let pi = 0; pi < zonePolygons.length; pi++) {
      const poly = zonePolygons[pi];
      if (!poly || !Array.isArray(poly.points) || poly.points.length < 3) continue;
      const zIdx = nextZoneIdx++;
      const zLabel = (poly.name && String(poly.name).trim()) || poly.label || `OZ-M${pi + 1}`;
      zoneMeta.set(zIdx, {
        zoneId: zLabel,
        name: zLabel,
        color: poly.color || getZoneColor(zIdx),
        manual: true,
        polygonId: poly.id
      });
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!nodeZoneMap.has(n.id) && pointInPolygon(n.x, n.y, poly.points)) {
          nodeZoneMap.set(n.id, zIdx);
        }
      }
    }

    // Step 2: Barrier-Aware Automatic Zoning for all remaining nodes (BEFORE Design Solver!)
    const remainingNodes = nodes.filter((n) => !nodeZoneMap.has(n.id));
    const remSet = new Set(remainingNodes.map((n) => n.id));
    const adj = new Map();
    for (let i = 0; i < remainingNodes.length; i++) adj.set(remainingNodes[i].id, []);
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      // Strictly stop automatic zoning at closed links OR ANY link crossing a Barrier Line
      // (Crossing Gates permit hydraulic pipe flow for the Design Solver, while Zoning still respects the Barrier boundary!)
      if (l.status === 'closed' || blockedLinkIds.has(l.id) || allowedLinkIds.has(l.id)) continue;
      if (!remSet.has(l.from) || !remSet.has(l.to)) continue;
      adj.get(l.from).push({ to: l.to, link: l });
      adj.get(l.to).push({ to: l.from, link: l });
    }

    // Connected components split cleanly at Barrier Lines
    const visited = new Set();
    const components = [];
    for (let i = 0; i < remainingNodes.length; i++) {
      const start = remainingNodes[i];
      if (visited.has(start.id)) continue;
      const comp = [];
      const q = [start.id];
      visited.add(start.id);
      let head = 0;
      while (head < q.length) {
        const cid = q[head++];
        comp.push(nodeById.get(cid));
        const nbrs = adj.get(cid) || [];
        for (let k = 0; k < nbrs.length; k++) {
          const nid = nbrs[k].to;
          if (!visited.has(nid)) {
            visited.add(nid);
            q.push(nid);
          }
        }
      }
      components.push(comp);
    }

    // Sort components deterministically: for large city networks (>=40 nodes), major components first
    // (so tiny 1-2 node DXF scraps never steal OZ-1), then left-to-right west-to-east!
    const largeNet = remainingNodes.length >= 40;
    components.sort((a, b) => {
      if (largeNet) {
        const aMajor = a.length >= 10 ? 1 : 0;
        const bMajor = b.length >= 10 ? 1 : 0;
        if (aMajor !== bMajor) return bMajor - aMajor;
      }
      const ax = a.reduce((s, n) => s + n.x, 0) / Math.max(1, a.length);
      const bx = b.reduce((s, n) => s + n.x, 0) / Math.max(1, b.length);
      if (Math.abs(ax - bx) > 10) return ax - bx;
      const ay = a.reduce((s, n) => s + n.y, 0) / Math.max(1, a.length);
      const by = b.reduce((s, n) => s + n.y, 0) / Math.max(1, b.length);
      return ay - by;
    });

    // Compute per-component pipe length (km) for CPHEEO OHT command sizing
    const nodeCompIdx = new Map();
    components.forEach((comp, ci) => {
      for (let i = 0; i < comp.length; i++) nodeCompIdx.set(comp[i].id, ci);
    });
    const compPipeKmArr = new Float64Array(components.length);
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.type !== 'pipe' || l.status === 'closed' || blockedLinkIds.has(l.id)) continue;
      const ca = nodeCompIdx.get(l.from);
      const cb = nodeCompIdx.get(l.to);
      if (ca !== undefined && ca === cb) {
        compPipeKmArr[ca] += Math.max(0, num(l.length, 0)) / 1000;
      }
    }

    // Allocate targetZones proportionally across major components if user picked an explicit Zone Count (> 0)
    const compTargetK = new Int32Array(components.length);
    if (targetZones > 0 && components.length > 0) {
      const majorIndices = components
        .map((c, idx) => ({ idx, len: c.length }))
        .filter((item) => !largeNet || item.len >= 10);
      const pool = majorIndices.length > 0 ? majorIndices : components.map((c, idx) => ({ idx, len: c.length }));
      const totalMajorNodes = pool.reduce((s, it) => s + it.len, 0) || 1;
      let assigned = 0;
      for (let i = 0; i < pool.length; i++) {
        const it = pool[i];
        const share = Math.max(1, Math.round((it.len / totalMajorNodes) * targetZones));
        compTargetK[it.idx] = share;
        assigned += share;
      }
      // Adjust largest component so total matches targetZones cleanly
      if (pool.length > 0 && assigned !== targetZones) {
        const largest = pool.reduce((best, cur) => (cur.len > best.len ? cur : best), pool[0]);
        compTargetK[largest.idx] = Math.max(1, compTargetK[largest.idx] + (targetZones - assigned));
      }
    }

    let autoZoneCounter = 1;
    const allocAutoZone = () => {
      const idx = nextZoneIdx++;
      const label = `OZ-${autoZoneCounter++}`;
      zoneMeta.set(idx, {
        zoneId: label,
        name: label,
        color: getZoneColor(idx),
        manual: false,
        polygonId: null
      });
      return idx;
    };

    for (let ci = 0; ci < components.length; ci++) {
      const comp = components[ci];
      const compSources = comp.filter((n) => n.type === 'reservoir' || n.type === 'tank');

      // Spatial span & junction elevation range (never let a high-head Reservoir alone spawn an empty 0-junction zone!)
      const compJuncs = comp.filter((n) => n.type === 'junction');
      const glPool = compJuncs.length > 0 ? compJuncs : comp;
      let cMinGl = Infinity, cMaxGl = -Infinity;
      for (let i = 0; i < glPool.length; i++) {
        const gl = num(glPool[i].elevation, 0);
        if (gl < cMinGl) cMinGl = gl;
        if (gl > cMaxGl) cMaxGl = gl;
      }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < comp.length; i++) {
        const n = comp[i];
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const cSpanGl = Math.max(0, cMaxGl - cMinGl);
      const diagM = Math.hypot(maxX - minX, maxY - minY) * mPerPx;
      const compPipeKm = compPipeKmArr[ci] || 0;

      // Explicit target zone count overrides auto heuristics for major components
      if (compTargetK[ci] > 1) {
        const k = Math.min(compTargetK[ci], comp.length);
        const subMap = partitionComponentGraph(comp, adj, k, nodeById);
        const zIds = Array.from({ length: k }, () => allocAutoZone());
        subMap.forEach((subIdx, nid) => nodeZoneMap.set(nid, zIds[subIdx] ?? zIds[0]));
        continue;
      }

      if (method === 'source' && compSources.length > 1) {
        // Multi-source BFS inside this barrier-isolated component
        const localMap = new Map();
        const q = [];
        for (let s = 0; s < compSources.length; s++) {
          const zIdx = allocAutoZone();
          localMap.set(compSources[s].id, zIdx);
          nodeZoneMap.set(compSources[s].id, zIdx);
          q.push(compSources[s].id);
        }
        let head = 0;
        while (head < q.length) {
          const cur = q[head++];
          const zIdx = localMap.get(cur);
          const nbrs = adj.get(cur) || [];
          for (let k = 0; k < nbrs.length; k++) {
            const nxt = nbrs[k].to;
            if (!localMap.has(nxt)) {
              localMap.set(nxt, zIdx);
              nodeZoneMap.set(nxt, zIdx);
              q.push(nxt);
            }
          }
        }
      } else if (cSpanGl > maxElevDiff) {
        // Steep terrain: CPHEEO Sec 12.2.5 Elevation-Band Pressure Zoning
        const bandCount = Math.max(2, Math.min(12, Math.ceil(cSpanGl / maxElevDiff)));
        const bandStep = cSpanGl / bandCount;
        const bands = Array.from({ length: bandCount }, () => []);
        for (let i = 0; i < comp.length; i++) {
          const gl = num(comp[i].elevation, cMinGl);
          let bIdx = Math.floor((gl - cMinGl) / Math.max(bandStep, 0.01));
          if (bIdx < 0) bIdx = 0;
          if (bIdx >= bandCount) bIdx = bandCount - 1;
          bands[bIdx].push(comp[i]);
        }
        for (let b = 0; b < bandCount; b++) {
          if (bands[b].length === 0) continue;
          const bSubK = Math.max(1, Math.min(6, Math.ceil(bands[b].length / maxZoneNodes)));
          if (bSubK > 1) {
            const subMap = partitionComponentGraph(bands[b], adj, bSubK, nodeById);
            const zIds = Array.from({ length: bSubK }, () => allocAutoZone());
            subMap.forEach((subIdx, nid) => nodeZoneMap.set(nid, zIds[subIdx] ?? zIds[0]));
          } else {
            const zIdx = allocAutoZone();
            for (let i = 0; i < bands[b].length; i++) nodeZoneMap.set(bands[b][i].id, zIdx);
          }
        }
      } else {
        // Flat / Moderate Terrain: CPHEEO OHT Operational Command Auto-Subdivision!
        // Ensures large flat-city networks (e.g., after Auto-Join) split into balanced OHT Command Zones
        // instead of collapsing into 1 giant single-color zone!
        const byPipe = Math.ceil(compPipeKm / maxZonePipeKm);
        const byRadius = comp.length >= 40 ? Math.ceil(diagM / (maxZoneRadiusM * 2)) : 1;
        const byNodes = Math.ceil(comp.length / maxZoneNodes);
        const k = Math.max(1, Math.min(16, Math.max(byPipe, byRadius, byNodes)));

        if (k > 1) {
          const subMap = partitionComponentGraph(comp, adj, k, nodeById);
          const zIds = Array.from({ length: k }, () => allocAutoZone());
          subMap.forEach((subIdx, nid) => nodeZoneMap.set(nid, zIds[subIdx] ?? zIds[0]));
        } else {
          const zIdx = allocAutoZone();
          for (let i = 0; i < comp.length; i++) nodeZoneMap.set(comp[i].id, zIdx);
        }
      }
    }

    // Aggregate zone statistics & detect cross-connection boundary pipes
    const zoneBuckets = new Map();
    // Ensure even empty manual polygons appear cleanly in the summary table
    zoneMeta.forEach((meta, zIdx) => {
      if (meta.manual) {
        zoneBuckets.set(zIdx, {
          index: zIdx,
          zoneId: meta.zoneId,
          color: meta.color,
          manual: true,
          polygonId: meta.polygonId,
          nodes: [],
          junctionCount: 0,
          sourceCount: 0,
          demandLps: 0,
          pipeLenM: 0,
          minGl: Infinity,
          maxGl: -Infinity,
          sumGl: 0,
          sumX: 0,
          sumY: 0
        });
      }
    });

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const zIdx = nodeZoneMap.get(n.id) ?? 0;
      const meta = zoneMeta.get(zIdx) || { zoneId: `OZ-${zIdx + 1}`, color: getZoneColor(zIdx), manual: false, polygonId: null };
      if (!zoneBuckets.has(zIdx)) {
        zoneBuckets.set(zIdx, {
          index: zIdx,
          zoneId: meta.zoneId,
          color: meta.color,
          manual: Boolean(meta.manual),
          polygonId: meta.polygonId || null,
          nodes: [],
          junctionCount: 0,
          sourceCount: 0,
          demandLps: 0,
          pipeLenM: 0,
          minGl: Infinity,
          maxGl: -Infinity,
          sumGl: 0,
          sumX: 0,
          sumY: 0
        });
      }
      const b = zoneBuckets.get(zIdx);
      b.nodes.push(n.id);
      b.sumX += n.x;
      b.sumY += n.y;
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
      const ma = zoneMeta.get(za) || { zoneId: `OZ-${za + 1}` };
      const mb = zoneMeta.get(zb) || { zoneId: `OZ-${zb + 1}` };
      if (za !== zb || blockedLinkIds.has(l.id)) {
        crossConnections.push({
          linkId: l.id,
          label: l.label,
          fromZone: ma.zoneId,
          toZone: mb.zoneId,
          diameter: num(l.diameter, 150),
          blockedByBarrier: blockedLinkIds.has(l.id),
          crossedViaGate: allowedLinkIds.has(l.id)
        });
      } else if (zoneBuckets.has(za) && l.type === 'pipe') {
        zoneBuckets.get(za).pipeLenM += Math.max(0, num(l.length, 0));
      }
    }

    const zones = Array.from(zoneBuckets.values())
      .sort((a, b) => a.index - b.index)
      .map((b) => {
        const avgGl = b.nodes.length > 0 ? b.sumGl / b.nodes.length : 0;
        const cx = b.nodes.length > 0 ? b.sumX / b.nodes.length : 0;
        const cy = b.nodes.length > 0 ? b.sumY / b.nodes.length : 0;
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
          manual: b.manual,
          polygonId: b.polygonId,
          cx,
          cy,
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
      preSolverReady: true,
      networkGlSpread: metrics.glSpread,
      needsPressureZoning: metrics.glSpread > maxElevDiff,
      barrierCount: barriers.length,
      polygonCount: zonePolygons.length,
      crossingCount: crossings.length,
      blockedByBarrierCount: blockedLinkIds.size,
      allowedCrossingsCount: allowedLinkIds.size,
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

  // =========================================================================
  // 7. AUTO-JOIN NEARBY PIPES (CUSTOMIZABLE DISTANCE — DEFAULT 50 m)
  // =========================================================================
  function getMetersPerCanvasUnit(network) {
    if (network && network.geo && Number.isFinite(network.geo.metersPerCanvasPx) && network.geo.metersPerCanvasPx > 0) {
      return network.geo.metersPerCanvasPx;
    }
    const gridMeters = (network && network.settings && Number(network.settings.gridMeters)) || 50;
    return gridMeters / 40;
  }

  function projectPointToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) return { x: x1, y: y1, t: 0, dist: Math.hypot(px - x1, py - y1) };
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    const sx = x1 + t * dx;
    const sy = y1 + t * dy;
    return { x: sx, y: sy, t, dist: Math.hypot(px - sx, py - sy) };
  }

  function makePairKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  function previewAutoJoinPipes(network, opts) {
    const o = opts || {};
    const maxDistMeters = Math.max(1, num(o.maxDistMeters, 50));
    const mode = o.mode === 'islands' ? 'islands' : 'allEnds';
    const allowTSnap = o.allowTSnap !== false;
    const respectBarriers = o.respectBarriers !== false;

    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const barriers = (network && Array.isArray(network.barriers)) ? network.barriers : [];
    const crossings = (network && Array.isArray(network.crossings)) ? network.crossings : [];

    const mPerPx = getMetersPerCanvasUnit(network);
    const maxDistPx = maxDistMeters / Math.max(mPerPx, 1e-6);

    if (nodes.length < 2) {
      return {
        maxDistMeters, mode, allowTSnap, respectBarriers, mPerPx,
        joins: [], skippedByBarrier: 0, totalLengthM: 0, nodeToNodeCount: 0, tSnapCount: 0
      };
    }

    const nodeById = new Map();
    const deg = new Map();
    const adj = new Map();
    const parent = new Map();
    const incidentPipe = new Map();

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      nodeById.set(n.id, n);
      deg.set(n.id, 0);
      adj.set(n.id, new Set());
      parent.set(n.id, n.id);
    }

    const find = (id) => {
      let r = id;
      while (parent.get(r) !== r) r = parent.get(r);
      let c = id;
      while (parent.get(c) !== r) {
        const nxt = parent.get(c);
        parent.set(c, r);
        c = nxt;
      }
      return r;
    };
    const union = (a, b) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    const existingPairs = new Set();
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (!nodeById.has(l.from) || !nodeById.has(l.to)) continue;
      existingPairs.add(makePairKey(l.from, l.to));
      deg.set(l.from, (deg.get(l.from) || 0) + 1);
      deg.set(l.to, (deg.get(l.to) || 0) + 1);
      adj.get(l.from).add(l.to);
      adj.get(l.to).add(l.from);
      if (l.status !== 'closed' && !l.barrierBlocked) union(l.from, l.to);
      if (l.type === 'pipe') {
        if (!incidentPipe.has(l.from)) incidentPipe.set(l.from, l);
        if (!incidentPipe.has(l.to)) incidentPipe.set(l.to, l);
      }
    }

    const inheritSpec = (idA, idB) => {
      const p = incidentPipe.get(idA) || incidentPipe.get(idB);
      return {
        diameter: p ? num(p.diameter, 150) : 150,
        material: (p && p.material) ? p.material : 'DI',
        roughness: p ? num(p.roughness, 130) : 130,
        roughnessDW: p ? num(p.roughnessDW, 0.1) : 0.1
      };
    };

    // O(N) Spatial Hash Grid for nodes
    const cellSize = Math.max(1, maxDistPx);
    const grid = new Map();
    const cellKey = (cx, cy) => `${cx},${cy}`;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const cx = Math.floor(n.x / cellSize);
      const cy = Math.floor(n.y / cellSize);
      const k = cellKey(cx, cy);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(n);
    }

    // Phase 1 & 2 Unified: Gather BOTH Node-to-Node AND T-Snap candidates, then greedily apply SHORTEST first!
    // (So a 20m perpendicular T-snap onto a pipe ALWAYS beats a 54m diagonal to a far junction!)
    const candidates = [];
    const seenCand = new Set();
    let skippedByBarrier = 0;

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const dA = deg.get(a.id) || 0;
      const cx = Math.floor(a.x / cellSize);
      const cy = Math.floor(a.y / cellSize);

      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get(cellKey(cx + ox, cy + oy));
          if (!bucket) continue;
          for (let j = 0; j < bucket.length; j++) {
            const b = bucket[j];
            if (a.id === b.id) continue;
            const pk = makePairKey(a.id, b.id);
            if (existingPairs.has(pk) || seenCand.has(pk)) continue;
            seenCand.add(pk);

            const dPx = Math.hypot(b.x - a.x, b.y - a.y);
            if (dPx > maxDistPx || dPx < 1e-3) continue;

            const dB = deg.get(b.id) || 0;
            const diffComp = find(a.id) !== find(b.id);
            if (mode === 'islands' && !diffComp) continue;
            if (mode === 'allEnds' && !diffComp && dA > 1 && dB > 1) continue;

            // Avoid creating a short-circuit chord across a 2-hop bend on the same branch
            if (!diffComp) {
              let sharesNeighbor = false;
              const adjA = adj.get(a.id);
              const adjB = adj.get(b.id);
              if (adjA && adjB) {
                for (const nb of adjA) {
                  if (adjB.has(nb)) { sharesNeighbor = true; break; }
                }
              }
              if (sharesNeighbor) continue;
            }

            if (respectBarriers && barriers.length > 0) {
              const ev = evaluateSegmentAgainstBarriers([{ x: a.x, y: a.y }, { x: b.x, y: b.y }], barriers, crossings, 24);
              if (ev.blocked) {
                skippedByBarrier++;
                continue;
              }
            }

            candidates.push({ kind: 'node-to-node', a, b, dPx, distMeters: dPx * mPerPx });
          }
        }
      }
    }

    if (allowTSnap) {
      const pipeLinks = links.filter((l) => l.type === 'pipe' && l.status !== 'closed' && !l.barrierBlocked);
      const pipeGrid = new Map();
      for (let i = 0; i < pipeLinks.length; i++) {
        const l = pipeLinks[i];
        const a = nodeById.get(l.from), b = nodeById.get(l.to);
        if (!a || !b) continue;
        const minCx = Math.floor(Math.min(a.x, b.x) / cellSize);
        const maxCx = Math.floor(Math.max(a.x, b.x) / cellSize);
        const minCy = Math.floor(Math.min(a.y, b.y) / cellSize);
        const maxCy = Math.floor(Math.max(a.y, b.y) / cellSize);
        if ((maxCx - minCx + 1) * (maxCy - minCy + 1) > 400) continue;
        for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cy = minCy; cy <= maxCy; cy++) {
            const k = cellKey(cx, cy);
            if (!pipeGrid.has(k)) pipeGrid.set(k, []);
            pipeGrid.get(k).push({ link: l, a, b });
          }
        }
      }

      for (let i = 0; i < nodes.length; i++) {
        const nd = nodes[i];
        if ((deg.get(nd.id) || 0) > 1) continue;
        const cx = Math.floor(nd.x / cellSize);
        const cy = Math.floor(nd.y / cellSize);
        const testedLinks = new Set();

        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const bucket = pipeGrid.get(cellKey(cx + ox, cy + oy));
            if (!bucket) continue;
            for (let j = 0; j < bucket.length; j++) {
              const item = bucket[j];
              const l = item.link;
              if (testedLinks.has(l.id)) continue;
              testedLinks.add(l.id);
              if (l.from === nd.id || l.to === nd.id) continue;
              if (mode === 'islands' && find(nd.id) === find(l.from)) continue;

              const proj = projectPointToSeg(nd.x, nd.y, item.a.x, item.a.y, item.b.x, item.b.y);
              if (proj.t <= 0.06 || proj.t >= 0.94) continue;
              if (proj.dist > maxDistPx || proj.dist < 1e-3) continue;

              if (respectBarriers && barriers.length > 0) {
                const ev = evaluateSegmentAgainstBarriers([{ x: nd.x, y: nd.y }, { x: proj.x, y: proj.y }], barriers, crossings, 24);
                if (ev.blocked) {
                  skippedByBarrier++;
                  continue;
                }
              }

              const snapElev = num(item.a.elevation, 100) + proj.t * (num(item.b.elevation, 100) - num(item.a.elevation, 100));
              candidates.push({
                kind: 't-snap',
                a: nd,
                link: l,
                proj,
                snapElev,
                dPx: proj.dist,
                distMeters: proj.dist * mPerPx
              });
            }
          }
        }
      }
    }

    // Strict shortest-distance Kruskal order (perpendicular T-snap at 20m beats diagonal node at 54m!)
    candidates.sort((u, v) => u.dPx - v.dPx);

    const joins = [];
    const connectedOnce = new Set();

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.kind === 't-snap') {
        const dA = deg.get(c.a.id) || 0;
        const diffNow = find(c.a.id) !== find(c.link.from);
        if (mode === 'islands' && !diffNow) continue;
        if (!diffNow && (dA > 1 || connectedOnce.has(c.a.id))) continue;
        if (connectedOnce.has(c.a.id) && dA >= 1 && !diffNow) continue;

        const spec = inheritSpec(c.a.id, c.link.from);
        joins.push({
          type: 't-snap',
          fromId: c.a.id,
          fromLabel: c.a.label || c.a.id,
          toId: null,
          toLabel: `${c.link.label || c.link.id} (T-Split)`,
          targetLinkId: c.link.id,
          targetLinkLabel: c.link.label || c.link.id,
          t: c.proj.t,
          x1: c.a.x,
          y1: c.a.y,
          x2: c.proj.x,
          y2: c.proj.y,
          snapX: c.proj.x,
          snapY: c.proj.y,
          snapElev: Number(c.snapElev.toFixed(2)),
          distMeters: c.distMeters,
          diameter: num(c.link.diameter, spec.diameter),
          material: c.link.material || spec.material,
          roughness: num(c.link.roughness, spec.roughness),
          roughnessDW: num(c.link.roughnessDW, spec.roughnessDW)
        });
        union(c.a.id, c.link.from);
        deg.set(c.a.id, dA + 1);
        connectedOnce.add(c.a.id);
      } else {
        const diffNow = find(c.a.id) !== find(c.b.id);
        const dA = deg.get(c.a.id) || 0;
        const dB = deg.get(c.b.id) || 0;
        const pk = makePairKey(c.a.id, c.b.id);
        if (existingPairs.has(pk)) continue;
        if (mode === 'islands' && !diffNow) continue;
        if (!diffNow && dA > 1 && dB > 1) continue;
        if (!diffNow && (connectedOnce.has(c.a.id) || connectedOnce.has(c.b.id))) continue;

        const spec = inheritSpec(c.a.id, c.b.id);
        joins.push({
          type: 'node-to-node',
          fromId: c.a.id,
          fromLabel: c.a.label || c.a.id,
          toId: c.b.id,
          toLabel: c.b.label || c.b.id,
          x1: c.a.x,
          y1: c.a.y,
          x2: c.b.x,
          y2: c.b.y,
          distMeters: c.distMeters,
          diameter: spec.diameter,
          material: spec.material,
          roughness: spec.roughness,
          roughnessDW: spec.roughnessDW
        });
        union(c.a.id, c.b.id);
        deg.set(c.a.id, dA + 1);
        deg.set(c.b.id, dB + 1);
        existingPairs.add(pk);
        connectedOnce.add(c.a.id);
        connectedOnce.add(c.b.id);
      }
    }

    const totalLengthM = joins.reduce((s, j) => s + j.distMeters, 0);
    const nodeToNodeCount = joins.filter((j) => j.type === 'node-to-node').length;
    const tSnapCount = joins.filter((j) => j.type === 't-snap').length;

    return {
      maxDistMeters,
      mode,
      allowTSnap,
      respectBarriers,
      mPerPx,
      joins,
      skippedByBarrier,
      totalLengthM,
      nodeToNodeCount,
      tSnapCount
    };
  }

  function nextUniqueId(prefix, list) {
    const used = new Set(list.map((it) => it.id));
    let n = list.length + 1;
    while (used.has(`${prefix}${n}`)) n++;
    return { id: `${prefix}${n}`, label: `${prefix}-${n}` };
  }

  function applyAutoJoinPipes(network, preview) {
    if (!network || !preview || !Array.isArray(preview.joins) || preview.joins.length === 0) {
      return { addedPipes: 0, addedTJunctions: 0, totalLengthM: 0 };
    }
    let addedPipes = 0;
    let addedTJunctions = 0;
    let totalLengthM = 0;

    // 1. Apply all node-to-node joins
    const tSnapsByLink = new Map();
    for (let i = 0; i < preview.joins.length; i++) {
      const j = preview.joins[i];
      if (j.type === 't-snap') {
        if (!tSnapsByLink.has(j.targetLinkId)) tSnapsByLink.set(j.targetLinkId, []);
        tSnapsByLink.get(j.targetLinkId).push(j);
        continue;
      }
      const ids = nextUniqueId('P', network.links);
      const lenM = Math.max(1, Math.round(j.distMeters));
      network.links.push({
        id: ids.id,
        type: 'pipe',
        label: ids.label,
        from: j.fromId,
        to: j.toId,
        length: lenM,
        diameter: j.diameter,
        material: j.material,
        roughness: j.roughness,
        roughnessDW: j.roughnessDW,
        status: 'open',
        autoJoined: true
      });
      addedPipes++;
      totalLengthM += lenM;
    }

    // 2. Apply all T-Snap splits (sorted by t along each target pipe!)
    tSnapsByLink.forEach((snaps, linkId) => {
      const idx = network.links.findIndex((l) => l.id === linkId);
      if (idx < 0) return;
      const orig = network.links[idx];
      const origLen = Math.max(2, num(orig.length, 100));
      snaps.sort((u, v) => u.t - v.t);

      // Remove original link and rebuild split chain
      network.links.splice(idx, 1);
      let prevNodeId = orig.from;
      let prevT = 0;

      for (let k = 0; k < snaps.length; k++) {
        const sp = snaps[k];
        const tIds = nextUniqueId('JT', network.nodes);
        const tNode = {
          id: tIds.id,
          type: 'junction',
          label: tIds.label,
          x: Math.round(sp.snapX * 10) / 10,
          y: Math.round(sp.snapY * 10) / 10,
          elevation: sp.snapElev,
          demand: 0
        };
        network.nodes.push(tNode);
        addedTJunctions++;

        // Segment of original pipe up to T-node
        const segIds = nextUniqueId('P', network.links);
        network.links.push({
          id: segIds.id,
          type: 'pipe',
          label: k === 0 ? orig.label : segIds.label,
          from: prevNodeId,
          to: tNode.id,
          length: Math.max(1, Math.round(origLen * Math.max(0.02, sp.t - prevT))),
          diameter: orig.diameter,
          material: orig.material || 'DI',
          roughness: num(orig.roughness, 130),
          roughnessDW: num(orig.roughnessDW, 0.1),
          status: orig.status || 'open'
        });

        // Connecting branch pipe from endpoint to T-node
        const connIds = nextUniqueId('P', network.links);
        const connLen = Math.max(1, Math.round(sp.distMeters));
        network.links.push({
          id: connIds.id,
          type: 'pipe',
          label: connIds.label,
          from: sp.fromId,
          to: tNode.id,
          length: connLen,
          diameter: sp.diameter,
          material: sp.material,
          roughness: sp.roughness,
          roughnessDW: sp.roughnessDW,
          status: 'open',
          autoJoined: true
        });
        addedPipes++;
        totalLengthM += connLen;

        prevNodeId = tNode.id;
        prevT = sp.t;
      }

      // Final tail segment of original pipe to orig.to
      const tailIds = nextUniqueId('P', network.links);
      network.links.push({
        id: tailIds.id,
        type: 'pipe',
        label: tailIds.label,
        from: prevNodeId,
        to: orig.to,
        length: Math.max(1, Math.round(origLen * Math.max(0.02, 1 - prevT))),
        diameter: orig.diameter,
        material: orig.material || 'DI',
        roughness: num(orig.roughness, 130),
        roughnessDW: num(orig.roughnessDW, 0.1),
        status: orig.status || 'open'
      });
    });

    syncNetworkBarriers(network);
    return { addedPipes, addedTJunctions, totalLengthM };
  }

  return {
    CITY_PRESETS,
    ZONE_PALETTE,
    getZoneColor,
    pointToSegDist,
    segmentsIntersect,
    pointInPolygon,
    polygonCentroid,
    getLinkWorldPoints,
    evaluateSegmentAgainstBarriers,
    syncNetworkBarriers,
    getMetersPerCanvasUnit,
    previewAutoJoinPipes,
    applyAutoJoinPipes,
    summarizeNetworkMetrics,
    computeDesignAndAudit,
    computeZoningPlan,
    computeDmaPlan,
    computeCwrDesign,
    computeOhtDesign,
    computeTubewellDesign
  };
});
