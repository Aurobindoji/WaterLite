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
    let minAllGl = Infinity, maxAllGl = -Infinity;
    for (let i = 0; i < junctions.length; i++) {
      const g = num(junctions[i].elevation, 100);
      if (g < minAllGl) minAllGl = g;
      if (g > maxAllGl) maxAllGl = g;
    }
    const glSpread = Number(((maxAllGl - minAllGl) || 0).toFixed(2));
    const totalPipeKm = links.reduce((s, l) => s + num(l.length, 0), 0) / 1000;

    const byPop = Math.ceil(Math.max(1, totalPop) / 50000);
    const byConn = Math.ceil(Math.max(1, totalPop / pph) / 10000);
    const byElev = Math.ceil(Math.max(1, glSpread) / maxElevSpread);
    const byLen = Math.ceil(Math.max(1, totalPipeKm) / 35);
    const userForcedK = Math.round(num(o.targetZones, 0));
    let kTarget = userForcedK;
    if (kTarget <= 0) {
      kTarget = Math.max(1, Math.min(12, Math.max(sources.length || 1, byPop, byConn, byElev, byLen)));
    }

    // 3. Pick Zone Seeds: first manual Zone Loop polygons, then existing sources, then farthest-point spatial seeds
    const nodeZone = new Map();
    const manualZoneSet = new Set();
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
      if (any) {
        manualZoneSet.add(zName);
        if (!zp.name) polyZoneCount = Math.max(polyZoneCount, 1);
      }
    });

    const unassigned = junctions.filter((j) => !nodeZone.has(j.id));
    const autoK = Math.max(1, kTarget - polyZoneCount);
    const seeds = [];
    const seedInfo = new Map(); // zId -> { sourceNode, isExistingSource }
    sources.forEach((s) => { if (seeds.length < autoK) seeds.push(s); });
    if (!seeds.length && unassigned.length) seeds.push(unassigned[0]);
    while (seeds.length < autoK && unassigned.length > seeds.length) {
      let best = null, bestMinD = -1;
      // Sub-sample stride on massive 16k+ networks to keep farthest-point seeding < 10ms
      const stride = Math.max(1, Math.floor(unassigned.length / 1500));
      for (let i = 0; i < unassigned.length; i += stride) {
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

    // Fast Binary Min-Heap Multi-source Dijkstra (O((V+E) log V) — scales cleanly to 50,000 nodes!)
    const dist = new Map();
    const heap = [];
    const heapPush = (item) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].d <= heap[i].d) break;
        const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
        i = p;
      }
    };
    const heapPop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        const n = heap.length;
        while (true) {
          let s = i;
          const l = (i << 1) + 1, r = l + 1;
          if (l < n && heap[l].d < heap[s].d) s = l;
          if (r < n && heap[r].d < heap[s].d) s = r;
          if (s === i) break;
          const tmp = heap[i]; heap[i] = heap[s]; heap[s] = tmp;
          i = s;
        }
      }
      return top;
    };

    seeds.forEach((s, idx) => {
      const zId = `OZ-${polyZoneCount + idx + 1}`;
      dist.set(s.id, 0);
      nodeZone.set(s.id, zId);
      seedInfo.set(zId, { sourceNode: s.type !== 'junction' ? s : null, isExistingSource: s.type !== 'junction' });
      heapPush({ id: s.id, d: 0, zId });
    });
    while (heap.length) {
      const cur = heapPop();
      if (cur.d > (dist.get(cur.id) ?? Infinity)) continue;
      const edges = adj.get(cur.id);
      if (!edges) continue;
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (nodeZone.has(e.to) && !dist.has(e.to)) continue; // inside manual polygon
        const nd = cur.d + e.w;
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          nodeZone.set(e.to, cur.zId);
          heapPush({ id: e.to, d: nd, zId: cur.zId });
        }
      }
    }
    // Track disconnected-fallback nodes for rationale reporting
    const isolatedByZone = new Map();
    junctions.forEach((j) => {
      if (!nodeZone.has(j.id) && seeds.length) {
        let bIdx = 0, bD = Infinity;
        seeds.forEach((s, i) => {
          const d = Spatial.dist2D(j.x, j.y, s.x, s.y);
          if (d < bD) { bD = d; bIdx = i; }
        });
        const zId = `OZ-${polyZoneCount + bIdx + 1}`;
        nodeZone.set(j.id, zId);
        isolatedByZone.set(zId, (isolatedByZone.get(zId) || 0) + 1);
      }
    });

    // Compute adaptive hull padding based on network span
    let spanMinX = Infinity, spanMaxX = -Infinity, spanMinY = Infinity, spanMaxY = -Infinity;
    for (let i = 0; i < junctions.length; i++) {
      const j = junctions[i];
      if (j.x < spanMinX) spanMinX = j.x; if (j.x > spanMaxX) spanMaxX = j.x;
      if (j.y < spanMinY) spanMinY = j.y; if (j.y > spanMaxY) spanMaxY = j.y;
    }
    const netSpan = Math.max(80, Math.hypot(spanMaxX - spanMinX, spanMaxY - spanMinY));
    const ozPad = Math.max(12, Math.min(45, netSpan * 0.018));
    const dmaPad = Math.max(8, ozPad * 0.62);

    // 4. Build Zone Summaries + 1–4 DMAs per OZ (<=3,000 HSC) + Boundary Hulls + Bilingual Why Rationale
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
      let minGl = Infinity, maxGl = -Infinity, sumGl = 0, sumX = 0, sumY = 0;
      for (let i = 0; i < jList.length; i++) {
        const g = num(jList[i].elevation, 100);
        if (g < minGl) minGl = g;
        if (g > maxGl) maxGl = g;
        sumGl += g; sumX += jList[i].x; sumY += jList[i].y;
      }
      const zSpread = Number((maxGl - minGl).toFixed(2));
      const cx = sumX / jList.length;
      const cy = sumY / jList.length;

      // OHT sizing: max(33%, massBalance) + 1/3 Fire reserve (CPHEEO Table 2.7)
      const fireKld = zPop >= 50000 ? 100 * Math.sqrt(zPop / 1000) : (zPop >= 20000 ? 50 * Math.sqrt(zPop / 1000) : 0);
      const balKl = zMld * 1000 * storageShare;
      const ohtKl = Math.max(50, Math.ceil((balKl + fireKld / 3) / 25) * 25);
      const cmdLsl = Number((maxGl + minRes + 5).toFixed(1));
      const siteGl = Number((sumGl / jList.length).toFixed(1));
      const stagingM = Math.max(12, Math.min(26, Math.ceil((cmdLsl - siteGl) / 2) * 2));

      // Tubewells needed @ 1500 LPM * 16 hr = 1.44 MLD/TW + UPJN CWR rule (>3 new TWs -> 25% CWR)
      const workingTw = Math.max(1, Math.ceil(zMld / 1.44));
      const standbyTw = computeStandbyTubewells(workingTw, o);
      const cwrKl = workingTw > 3 ? Math.ceil((zMld * 1000 * 0.25) / 25) * 25 : 0;

      // OZ Boundary Hull & Area (include zone's source node if present)
      const zoneSources = sources.filter((s) => nodeZone.get(s.id) === zId);
      const hullPts = zoneSources.length ? jList.concat(zoneSources) : jList;
      const hull = Spatial.computePaddedHull(hullPts, ozPad);
      const labelPt = Spatial.polygonCentroid(hull);
      const areaHa = Number(Math.max(0.1, Spatial.polygonArea(hull) / 10000).toFixed(2));
      const densityPpha = Math.round(zPop / Math.max(0.1, areaHa));

      // Sub-partition into 1..4 DMAs (<=3,000 HSC each) with individual DMA hulls & rationale!
      const dmaCount = Math.max(1, Math.min(4, Math.ceil(hsc / 3000)));
      const sortedX = jList.slice().sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
      const dmas = [];
      for (let d = 0; d < dmaCount; d++) {
        const s0 = Math.floor((d / dmaCount) * sortedX.length);
        const s1 = Math.floor(((d + 1) / dmaCount) * sortedX.length);
        const slice = sortedX.slice(s0, Math.max(s0 + 1, s1));
        const dmaId = `${zId}-DMA${d + 1}`;
        slice.forEach((j) => nodeDma.set(j.id, dmaId));
        const dHsc = Math.max(1, Math.round(hsc / dmaCount));
        const dPop = Math.round(zPop / dmaCount);
        const dHull = Spatial.computePaddedHull(slice, dmaPad);
        const dCenter = Spatial.polygonCentroid(dHull);
        const dWhyHi = dmaCount > 1
          ? `${zId} में कुल ${hsc.toLocaleString()} HSC (> 3,000 CPHEEO सीमा) होने से NRW व दाब नियंत्रण हेतु ${dmaCount} DMA में बाँटा गया — यह हिस्सा: ${dHsc.toLocaleString()} HSC, आबादी ${dPop.toLocaleString()}`
          : `${zId} में ${hsc.toLocaleString()} HSC (≤ 3,000 CPHEEO सीमा) — 1 एकीकृत DMA पर्याप्त (इनलेट बल्क मीटर + FCV)`;
        const dWhyEn = dmaCount > 1
          ? `Split ${zId} (${hsc.toLocaleString()} HSC > 3,000 CPHEEO limit) into ${dmaCount} DMAs for NRW & pressure control — this DMA: ${dHsc.toLocaleString()} HSC, pop ${dPop.toLocaleString()}`
          : `${zId} has ${hsc.toLocaleString()} HSC (≤ 3,000 CPHEEO limit) — 1 unified DMA suffices (inlet bulk meter + FCV)`;
        dmas.push({
          dmaId, zoneId: zId, color, junctions: slice.length, hsc: dHsc, pop: dPop,
          hull: dHull, labelPt: dCenter, whyHi: dWhyHi, whyEn: dWhyEn
        });
      }

      // Check if an existing source already sits in this zone
      const hasExistingSrc = zoneSources.length > 0;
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

      // Build rich PravaahForge-style Bilingual "Why This Zone" Rationale!
      const whyHiParts = [];
      const whyEnParts = [];
      const whyTags = [];
      if (manualZoneSet.has(zId)) {
        whyHiParts.push(`यूज़र द्वारा खींचे गए Zone लूप "${zId}" के अनुसार अलग ज़ोन बनाया गया`);
        whyEnParts.push(`Formed from user-drawn Zone Loop "${zId}"`);
        whyTags.push('Manual Zone Loop');
      } else if (hasExistingSrc) {
        const sNames = zoneSources.map((s) => s.label).join(', ');
        whyHiParts.push(`नक्शे पर मौजूद स्रोत (${sNames}) का कमांड क्षेत्र (OZ)`);
        whyEnParts.push(`Command area (OZ) of existing source (${sNames}) on map`);
        whyTags.push('Existing Source');
      } else {
        whyHiParts.push(`इस क्षेत्र में मौजूदा OHT नहीं थी — प्रस्तावित Prop-OHT-${zIdx} (${ohtKl} KL @ ${stagingM}m) के साथ नया OZ`);
        whyEnParts.push(`No existing OHT in this sector — new OZ served by proposed Prop-OHT-${zIdx} (${ohtKl} KL @ ${stagingM}m)`);
        whyTags.push('Proposed OHT');
      }
      if (barrierBlocked.length > 0) {
        whyHiParts.push(`बैरियर रेखा (${barrierBlocked.length} कटे पाइप) के कारण हाइड्रॉलिक रूप से अलग हिस्सा`);
        whyEnParts.push(`Hydraulically separated by barrier line (${barrierBlocked.length} blocked pipe(s))`);
        whyTags.push('Barrier Split');
      }
      const isoCnt = isolatedByZone.get(zId) || 0;
      if (isoCnt > 0) {
        whyHiParts.push(`${isoCnt} असंबद्ध (disconnected) नोड्स शामिल हैं`);
        whyEnParts.push(`Includes ${isoCnt} disconnected/isolated node(s)`);
        whyTags.push('Isolated Piece');
      }
      if (userForcedK > 0) {
        whyHiParts.push(`यूज़र लक्ष्य (${userForcedK} OZ) के अनुसार विभाजित`);
        whyEnParts.push(`Partitioned to user-requested target (${userForcedK} OZ)`);
      } else if (byZone.size > 1) {
        const triggersHi = [], triggersEn = [];
        if (byPop > 1) { triggersHi.push(`आबादी ${totalPop.toLocaleString()} > 50,000 CPHEEO सीमा`); triggersEn.push(`Pop ${totalPop.toLocaleString()} > 50,000 CPHEEO limit`); whyTags.push('>50k Pop'); }
        if (byConn > 1) { triggersHi.push(`कनेक्शन > 10,000 HSC सीमा`); triggersEn.push(`Connections > 10,000 HSC limit`); whyTags.push('>10k HSC'); }
        if (byElev > 1) { triggersHi.push(`ऊँचाई अंतर ΔGL ${glSpread}m > ${maxElevSpread}m सीमा`); triggersEn.push(`Elevation spread ΔGL ${glSpread}m > ${maxElevSpread}m`); whyTags.push('ΔGL Split'); }
        if (byLen > 1) { triggersHi.push(`पाइप लंबाई ${totalPipeKm.toFixed(1)} km > 35 km/OZ`); triggersEn.push(`Pipe length ${totalPipeKm.toFixed(1)} km > 35 km/OZ`); whyTags.push('>35km Net'); }
        if (triggersHi.length) {
          whyHiParts.push(`CPHEEO Table 2.7 विभाजन कारण: ${triggersHi.join(', ')}`);
          whyEnParts.push(`CPHEEO Table 2.7 split trigger: ${triggersEn.join(', ')}`);
        }
      } else {
        whyHiParts.push(`कुल आबादी ${zPop.toLocaleString()} (≤ 50,000) व ΔGL ${zSpread}m — 1 OZ पर्याप्त`);
        whyEnParts.push(`Total pop ${zPop.toLocaleString()} (≤ 50,000) & ΔGL ${zSpread}m — 1 OZ suffices`);
      }

      const warnings = [];
      if (zPop > 50000) warnings.push(`Pop ${zPop.toLocaleString()} > 50,000 CPHEEO limit`);
      if (hsc > 10000) warnings.push(`HSC ${hsc.toLocaleString()} > 10,000 CPHEEO limit`);
      if (zSpread > maxElevSpread) warnings.push(`ΔGL ${zSpread}m > ${maxElevSpread}m (use PRV/split)`);

      zones.push({
        zoneId: zId, color, junctions: jList.length, pop: zPop, hsc,
        areaHa, densityPpha,
        demandMld: Number(zMld.toFixed(2)), demandLps: Number(zLps.toFixed(2)),
        minGl: Number(minGl.toFixed(2)), maxGl: Number(maxGl.toFixed(2)), glSpread: zSpread,
        siteGl, cmdLsl, stagingM,
        ohtKl, cwrKl, workingTw, standbyTw, totalTw: workingTw + standbyTw,
        dmas, hasExistingSrc, warnings,
        hull, labelPt,
        why: {
          hi: whyHiParts.join(' • '),
          en: whyEnParts.join(' • '),
          tags: whyTags
        }
      });
    });

    // Cross-zone & cross-DMA boundary pipes (closed sluice valves ⊗)
    const boundaryPipes = [];
    const boundaryValves = [];
    links.forEach((l) => {
      const z1 = nodeZone.get(l.from), z2 = nodeZone.get(l.to);
      const d1 = nodeDma.get(l.from), d2 = nodeDma.get(l.to);
      const diffOz = z1 && z2 && z1 !== z2;
      const diffDma = !diffOz && d1 && d2 && d1 !== d2;
      if (diffOz || diffDma) {
        if (diffOz) boundaryPipes.push(l.id);
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (a && b) {
          boundaryValves.push({
            linkId: l.id,
            label: l.label || l.id,
            x: Number(((a.x + b.x) * 0.5).toFixed(2)),
            y: Number(((a.y + b.y) * 0.5).toFixed(2)),
            kind: diffOz ? 'OZ' : 'DMA',
            fromLabel: diffOz ? z1 : d1,
            toLabel: diffOz ? z2 : d2
          });
        }
      }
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
      boundaryValves,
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
