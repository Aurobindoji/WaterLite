/**
 * WaterLite v3.0 — Water Operational Zoning (OZ), 1–4 DMA Partitioning,
 * OHT Mass-Balance Sizing, UPJN CWR Rule (>3 New TWs -> 25% CWR) & Suggested OHTs/TWs
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const Layout = (root.WL && root.WL.Layout) || (typeof require === 'function' ? require('../common/layout.js') : null);
  const api = factory(Spatial, Layout);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterZoning = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, Layout) {
  'use strict';

  const MLD_TO_LPS = 1000 / 86.4;
  const num = Spatial.num;
  const ZONE_PALETTE = ['#0284c7', '#16a34a', '#ea580c', '#9333ea', '#0d9488', '#dc2626', '#ca8a04', '#4f46e5', '#db2777', '#059669', '#2563eb', '#b45309'];

  // Parse filling windows like "5-12, 13-22" into 24-hour boolean array
  function parseFillingWindows(str) {
    const hrs = Array(24).fill(false);
    String(str || '5-12, 13-22').split(',').forEach((seg) => {
      const m = seg.trim().match(/(\d+)\s*-\s*(\d+)/);
      if (m) {
        const a = Math.max(0, Math.min(23, parseInt(m[1], 10)));
        const b = Math.max(0, Math.min(24, parseInt(m[2], 10)));
        for (let h = a; h < b; h++) hrs[h] = true;
      }
    });
    if (!hrs.some(Boolean)) for (let h = 5; h < 21; h++) hrs[h] = true;
    return hrs;
  }

  // Mass-balance required storage fraction from draw-off pattern & filling windows
  function computeMassBalanceShare(fillWindowStr, pattern24) {
    const fillHrs = parseFillingWindows(fillWindowStr);
    const totalFillH = fillHrs.filter(Boolean).length || 16;
    const pat = Array.isArray(pattern24) && pattern24.length === 24 ? pattern24 : Array(24).fill(1);
    const sumP = pat.reduce((a, b) => a + b, 0) || 24;
    let cum = 0, minC = 0, maxC = 0;
    for (let h = 0; h < 24; h++) {
      const inflow = fillHrs[h] ? (1 / totalFillH) : 0;
      const outflow = pat[h] / sumP;
      cum += inflow - outflow;
      if (cum < minC) minC = cum;
      if (cum > maxC) maxC = cum;
    }
    return Math.max(0.33, Number((maxC - minC).toFixed(3))); // CPHEEO Table 2.7 min 33%
  }

  // Standby tubewells per CPHEEO 5.7.5 or user custom threshold table
  function computeStandbyTubewells(workingTw, opts) {
    if (workingTw <= 0) return 0;
    if (opts && opts.useCustomStandbyTw && Array.isArray(opts.standbyTwTable) && opts.standbyTwTable.length) {
      const sorted = opts.standbyTwTable.slice().sort((a, b) => a.maxWorking - b.maxWorking);
      for (let i = 0; i < sorted.length; i++) {
        if (workingTw <= sorted[i].maxWorking) return Math.max(0, Math.round(sorted[i].standby));
      }
      return Math.max(1, Math.ceil(workingTw * 0.35));
    }
    if (workingTw <= 2) return 1;
    if (workingTw <= 5) return 2;
    if (workingTw <= 10) return 3;
    return Math.ceil(workingTw * 0.33);
  }

  /**
   * Full CPHEEO Operational Zoning (OZ) + 1–4 DMA Partitioning + Suggested OHTs & CWR
   */
  function runWaterZoning(network, opts) {
    const o = opts || {};
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const junctions = nodes.filter((n) => n.type === 'junction');
    const sources = nodes.filter((n) => n.type !== 'junction');
    if (!junctions.length) return { ok: false, error: 'No junctions in network.' };

    const lpcd = num(o.lpcd, 135);
    const pph = Math.max(3, num(o.personsPerConn, 6));
    const maxElevSpread = Math.max(5, num(o.maxElevSpreadM, 20));
    const minRes = num(o.minPressureM, 17);
    const fillHours = o.ohtFillHours || '5-12, 13-22';
    const gapWarnM = num(o.gapWarnM, 50);
    const storageShare = computeMassBalanceShare(fillHours, o.pattern24);

    // 1. Barrier-filtered adjacency
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    const barrierBlocked = [];
    links.forEach((l) => {
      if (l.status === 'closed') return;
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      if (Layout && Layout.crossesBarrier(network.barriers, network.crossings, a.x, a.y, b.x, b.y)) {
        barrierBlocked.push(l.id);
        return;
      }
      const w = Math.max(1, num(l.length, 50));
      adj.get(a.id).push({ to: b.id, link: l, w });
      adj.get(b.id).push({ to: a.id, link: l, w });
    });

    // 2. Determine target zone count (Respect manual Zone Loops + Elev spread + CPHEEO 50k/10k limits + targetZones)
    const totalLps = junctions.reduce((s, j) => s + Math.max(0, num(j.demand, 0)), 0);
    const totalMld = totalLps / MLD_TO_LPS;
    const totalPop = num(o.totalPop, Math.round((totalMld * 1e6) / Math.max(50, lpcd)));
    const gls = junctions.map((j) => num(j.elevation, 100));
    const glSpread = Math.max(...gls) - Math.min(...gls);
    const totalPipeKm = links.reduce((s, l) => s + num(l.length, 0), 0) / 1000;

    let kTarget = Math.round(num(o.targetZones, 0));
    if (kTarget <= 0) {
      const byPop = Math.ceil(Math.max(1, totalPop) / 50000);
      const byConn = Math.ceil(Math.max(1, totalPop / pph) / 10000);
      const byElev = Math.ceil(Math.max(1, glSpread) / maxElevSpread);
      const byLen = Math.ceil(Math.max(1, totalPipeKm) / 35);
      kTarget = Math.max(1, Math.min(12, Math.max(sources.length || 1, byPop, byConn, byElev, byLen)));
    }

    // 3. Pick Zone Seeds: first manual Zone Loop polygons, then existing sources, then farthest-point spatial seeds
    const nodeZone = new Map();
    const zonePolys = network.zonePolys || [];
    let polyZoneCount = 0;
    zonePolys.forEach((zp) => {
      if (!Array.isArray(zp.points) || zp.points.length < 3) return;
      const zName = zp.name || `OZ-${++polyZoneCount}`;
      let any = false;
      junctions.forEach((j) => {
        if (!nodeZone.has(j.id) && Spatial.pointInPolygon(j.x, j.y, zp.points)) {
          nodeZone.set(j.id, zName);
          any = true;
        }
      });
      if (any && !zp.name) polyZoneCount = Math.max(polyZoneCount, 1);
    });

    const unassigned = junctions.filter((j) => !nodeZone.has(j.id));
    const autoK = Math.max(1, kTarget - polyZoneCount);
    const seeds = [];
    sources.forEach((s) => { if (seeds.length < autoK) seeds.push(s); });
    if (!seeds.length && unassigned.length) seeds.push(unassigned[0]);
    while (seeds.length < autoK && unassigned.length > seeds.length) {
      let best = null, bestMinD = -1;
      for (let i = 0; i < unassigned.length; i++) {
        const u = unassigned[i];
        let minD = Infinity;
        for (let s = 0; s < seeds.length; s++) {
          const d = Spatial.dist2D(u.x, u.y, seeds[s].x, seeds[s].y);
          if (d < minD) minD = d;
        }
        if (minD > bestMinD) { bestMinD = minD; best = u; }
      }
      if (!best) break;
      seeds.push(best);
    }

    // Multi-source Dijkstra assignment on unassigned junctions
    const dist = new Map();
    const pq = [];
    seeds.forEach((s, idx) => {
      const zId = `OZ-${polyZoneCount + idx + 1}`;
      dist.set(s.id, 0);
      nodeZone.set(s.id, zId);
      pq.push({ id: s.id, d: 0, zId });
    });
    while (pq.length) {
      pq.sort((a, b) => a.d - b.d);
      const cur = pq.shift();
      if (cur.d > (dist.get(cur.id) ?? Infinity)) continue;
      (adj.get(cur.id) || []).forEach((e) => {
        if (nodeZone.has(e.to) && !dist.has(e.to)) return; // inside manual polygon
        const nd = cur.d + e.w;
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          nodeZone.set(e.to, cur.zId);
          pq.push({ id: e.to, d: nd, zId: cur.zId });
        }
      });
    }
    // Nearest-seed fallback for disconnected components
    junctions.forEach((j) => {
      if (!nodeZone.has(j.id) && seeds.length) {
        let bIdx = 0, bD = Infinity;
        seeds.forEach((s, i) => {
          const d = Spatial.dist2D(j.x, j.y, s.x, s.y);
          if (d < bD) { bD = d; bIdx = i; }
        });
        nodeZone.set(j.id, `OZ-${polyZoneCount + bIdx + 1}`);
      }
    });

    // 4. Build Zone Summaries + 1–4 DMAs per OZ (<=3,000 HSC) + Suggested OHTs + UPJN CWR Rule
    const byZone = new Map();
    junctions.forEach((j) => {
      const z = nodeZone.get(j.id) || 'OZ-1';
      if (!byZone.has(z)) byZone.set(z, []);
      byZone.get(z).push(j);
    });

    const zones = [];
    const suggestedOhts = [];
    const nodeDma = new Map();
    let zIdx = 0;

    byZone.forEach((jList, zId) => {
      const color = ZONE_PALETTE[zIdx % ZONE_PALETTE.length];
      zIdx++;
      const zLps = jList.reduce((s, j) => s + Math.max(0, num(j.demand, 0)), 0);
      const zMld = zLps / MLD_TO_LPS;
      const zPop = totalLps > 0 ? Math.round(totalPop * (zLps / totalLps)) : Math.round(totalPop / byZone.size);
      const hsc = Math.max(1, Math.round(zPop / pph));
      const zGls = jList.map((j) => num(j.elevation, 100));
      const minGl = Math.min(...zGls), maxGl = Math.max(...zGls);
      const zSpread = Number((maxGl - minGl).toFixed(2));
      const cx = jList.reduce((s, j) => s + j.x, 0) / jList.length;
      const cy = jList.reduce((s, j) => s + j.y, 0) / jList.length;

      // OHT sizing: max(33%, massBalance) + 1/3 Fire reserve (CPHEEO Table 2.7)
      const fireKld = zPop >= 50000 ? 100 * Math.sqrt(zPop / 1000) : (zPop >= 20000 ? 50 * Math.sqrt(zPop / 1000) : 0);
      const balKl = zMld * 1000 * storageShare;
      const ohtKl = Math.max(50, Math.ceil((balKl + fireKld / 3) / 25) * 25);
      const cmdLsl = Number((maxGl + minRes + 5).toFixed(1));
      const siteGl = Number((jList.reduce((s, j) => s + num(j.elevation, 100), 0) / jList.length).toFixed(1));
      const stagingM = Math.max(12, Math.min(26, Math.ceil((cmdLsl - siteGl) / 2) * 2));

      // Tubewells needed @ 1500 LPM * 16 hr = 1.44 MLD/TW + UPJN CWR rule (>3 new TWs -> 25% CWR)
      const workingTw = Math.max(1, Math.ceil(zMld / 1.44));
      const standbyTw = computeStandbyTubewells(workingTw, o);
      const cwrKl = workingTw > 3 ? Math.ceil((zMld * 1000 * 0.25) / 25) * 25 : 0;

      // Sub-partition into 1..4 DMAs (<=3,000 HSC each)
      const dmaCount = Math.max(1, Math.min(4, Math.ceil(hsc / 3000)));
      const sortedX = jList.slice().sort((a, b) => a.x - b.x);
      const dmas = [];
      for (let d = 0; d < dmaCount; d++) {
        const s0 = Math.floor((d / dmaCount) * sortedX.length);
        const s1 = Math.floor(((d + 1) / dmaCount) * sortedX.length);
        const slice = sortedX.slice(s0, Math.max(s0 + 1, s1));
        const dmaId = `${zId}-DMA${d + 1}`;
        slice.forEach((j) => nodeDma.set(j.id, dmaId));
        dmas.push({ dmaId, junctions: slice.length, hsc: Math.round(hsc / dmaCount), pop: Math.round(zPop / dmaCount) });
      }

      // Check if an existing source already sits in this zone
      const hasExistingSrc = sources.some((s) => nodeZone.get(s.id) === zId);
      if (!hasExistingSrc) {
        suggestedOhts.push({
          id: `PROP_OHT_${zIdx}`,
          label: `Prop-OHT-${zIdx}`,
          zoneId: zId,
          x: Number(cx.toFixed(1)),
          y: Number(cy.toFixed(1)),
          elevation: siteGl,
          ohtCapKl: ohtKl,
          stagingM
        });
      }

      const warnings = [];
      if (zPop > 50000) warnings.push(`Pop ${zPop.toLocaleString()} > 50,000 CPHEEO limit`);
      if (hsc > 10000) warnings.push(`HSC ${hsc.toLocaleString()} > 10,000 CPHEEO limit`);
      if (zSpread > maxElevSpread) warnings.push(`ΔGL ${zSpread}m > ${maxElevSpread}m (use PRV/split)`);

      zones.push({
        zoneId: zId, color, junctions: jList.length, pop: zPop, hsc,
        demandMld: Number(zMld.toFixed(2)), demandLps: Number(zLps.toFixed(2)),
        minGl, maxGl, glSpread: zSpread, siteGl, cmdLsl, stagingM,
        ohtKl, cwrKl, workingTw, standbyTw, totalTw: workingTw + standbyTw,
        dmas, hasExistingSrc, warnings
      });
    });

    // Cross-zone boundary pipes (closed sluice valves)
    const boundaryPipes = [];
    links.forEach((l) => {
      const z1 = nodeZone.get(l.from), z2 = nodeZone.get(l.to);
      if (z1 && z2 && z1 !== z2) boundaryPipes.push(l.id);
    });

    const qa = Layout ? Layout.inspectProblems(network, gapWarnM) : { nearGaps: [] };

    return {
      ok: true,
      zoneCount: zones.length,
      dmaCount: zones.reduce((s, z) => s + z.dmas.length, 0),
      totalPop,
      storageSharePct: Math.round(storageShare * 100),
      zones,
      suggestedOhts,
      nodeZone: Object.fromEntries(nodeZone),
      nodeDma: Object.fromEntries(nodeDma),
      boundaryPipes,
      barrierBlocked,
      nearGaps: qa.nearGaps || []
    };
  }

  function applyZoningToNetwork(network, plan, placeSuggestedOhts = false) {
    if (!network || !plan || !plan.ok) return;
    const zColor = new Map(plan.zones.map((z) => [z.zoneId, z.color]));
    (network.nodes || []).forEach((n) => {
      if (plan.nodeZone[n.id]) {
        n.zone = plan.nodeZone[n.id];
        n.zoneColor = zColor.get(n.zone);
      }
      if (plan.nodeDma[n.id]) n.dma = plan.nodeDma[n.id];
    });
    (network.links || []).forEach((l) => {
      const z1 = plan.nodeZone[l.from];
      if (z1) { l.zone = z1; l.zoneColor = zColor.get(z1); }
    });
    if (placeSuggestedOhts && Array.isArray(plan.suggestedOhts)) {
      const junctions = network.nodes.filter((n) => n.type === 'junction');
      plan.suggestedOhts.forEach((so) => {
        if (network.nodes.some((n) => n.label === so.label)) return;
        const tankNode = {
          id: so.id, type: 'tank', label: so.label,
          x: so.x, y: so.y,
          elevation: Number((so.elevation + so.stagingM).toFixed(1)),
          initialLevel: 3.5, minLevel: 0.8, maxLevel: 5.0,
          diameter: Number(Math.sqrt((so.ohtCapKl / 4.5) * 4 / Math.PI).toFixed(2)),
          demand: 0, zone: so.zoneId, zoneColor: zColor.get(so.zoneId),
          ohtCapKl: so.ohtCapKl, stagingM: so.stagingM, isSuggested: true
        };
        network.nodes.push(tankNode);
        let near = null, bestD = Infinity;
        junctions.forEach((j) => {
          if (j.zone !== so.zoneId) return;
          const d = Spatial.dist2D(j.x, j.y, so.x, so.y);
          if (d < bestD) { bestD = d; near = j; }
        });
        if (near) {
          network.links.push({
            id: `CON_${so.id}`, type: 'pipe', label: `OHT-Feed-${so.zoneId}`,
            from: tankNode.id, to: near.id, length: Math.max(15, Math.round(bestD)),
            diameter: 250, roughness: 140, material: 'DI K-9', status: 'open', zone: so.zoneId, zoneColor: zColor.get(so.zoneId)
          });
        }
      });
    }
  }

  return {
    ZONE_PALETTE,
    parseFillingWindows,
    computeMassBalanceShare,
    computeStandbyTubewells,
    runWaterZoning,
    applyZoningToNetwork
  };
});
