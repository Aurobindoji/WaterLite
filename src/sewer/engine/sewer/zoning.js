/**
 * WaterLite v3.0 — Gravity Sewer Terrain-Slope Watershed Zoning & Multi-Option Cost Comparator
 * Partitions manholes using barrier-filtered pipe connectivity & slope-aware multi-source watershed Dijkstra
 * (gravity-downhill capture toward STP / low-GL valley sinks), then builds zero-overlap basin polygons via ZoneGeom.
 * Every option is then really designed and priced on a copy of the network; none is judged by a guess of its depth.
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const Layout = (root.WL && root.WL.Layout) || (typeof require === 'function' ? require('../common/layout.js') : null);
  const ZoneGeom = (root.WL && root.WL.ZoneGeom) || (typeof require === 'function' ? require('../common/zone_geom.js') : null);
  const lazy = (name, file) => () => (root.WL && root.WL[name]) || (typeof require === 'function' ? require(file) : null); // these load after this file
  const api = factory(Spatial, Layout, ZoneGeom, lazy('SewerDesign', './design.js'), lazy('SewerDpr', './dpr_sewer.js'), lazy('Population', '../common/population.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerZoning = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (Spatial, Layout, ZoneGeom, Design, Dpr, Population) {
  'use strict';

  const num = Spatial ? Spatial.num : (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);
  const PALETTE = ['#0284c7', '#16a34a', '#ea580c', '#9333ea', '#0d9488', '#dc2626', '#ca8a04', '#4f46e5'];

  /**
   * The basins of an option. A basin that holds an outfall drains to it by gravity, unless pumpAtOutfall asks for a station at
   * its lowest manhole; every other basin gets a pumping station, unless the criteria allow none (zoningMode 'fixed').
   */
  function basinsOf(network, criteria, optId, label, targetBasins, pumpAtOutfall) {
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const mhs = nodes.filter((n) => n.type === 'junction');
    const outfalls = nodes.filter((n) => n.type !== 'junction');
    if (!mhs.length) return null;

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const barriers = Array.isArray(network.barriers) ? network.barriers : [];
    const crossings = Array.isArray(network.crossings) ? network.crossings : [];
    const hasBarriers = barriers.length > 0;
    const segCrossesBarrier = (ax, ay, bx, by) => {
      if (!hasBarriers) return false;
      if (Layout && Layout.crossesBarrier) return Layout.crossesBarrier(barriers, crossings, ax, ay, bx, by);
      if (!Spatial || !Spatial.polylineCrossesSeg) return false;
      for (let i = 0; i < barriers.length; i++) {
        if (Spatial.polylineCrossesSeg(barriers[i].points, ax, ay, bx, by)) return true;
      }
      return false;
    };

    // Build barrier-filtered conduit graph
    const adj = new Map(nodes.map((n) => [n.id, []]));
    links.forEach((l) => {
      if (l.status === 'closed') return;
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      if (hasBarriers) {
        const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
        let blocked = false;
        for (let i = 1; i < pts.length; i++) {
          if (segCrossesBarrier(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y)) { blocked = true; break; }
        }
        if (blocked) return;
      }
      const len = Math.max(5, num(l.length, Spatial ? Spatial.dist2D(a.x, a.y, b.x, b.y) : 40));
      adj.get(a.id).push({ to: b.id, len });
      adj.get(b.id).push({ to: a.id, len });
    });

    const stp = nodeMap.get(criteria.stpNodeId) || outfalls[0] || mhs.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];
    const totalLps = mhs.reduce((s, m) => s + Math.max(0.05, num(m.demand, 0.5)), 0);

    // 1. Pick k basin drainage sinks: existing outfalls first, then spatially separated low-GL valley manholes
    const k = Math.max(1, Math.min(targetBasins, Math.max(1, Math.floor(mhs.length / 2))));
    const sinks = [];
    sinks.push(stp);
    for (let i = 0; i < outfalls.length && sinks.length < k; i++) if (outfalls[i] !== stp) sinks.push(outfalls[i]);

    let minGlAll = Infinity, maxGlAll = -Infinity, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < mhs.length; i++) {
      const g = num(mhs[i].elevation, 100);
      if (g < minGlAll) minGlAll = g; if (g > maxGlAll) maxGlAll = g;
      if (mhs[i].x < minX) minX = mhs[i].x; if (mhs[i].x > maxX) maxX = mhs[i].x;
      if (mhs[i].y < minY) minY = mhs[i].y; if (mhs[i].y > maxY) maxY = mhs[i].y;
    }
    const glRange = Math.max(0.5, maxGlAll - minGlAll);
    const diagSpan = Math.max(20, Math.hypot(maxX - minX, maxY - minY));

    const sinkIds = new Set(sinks.map((s) => s.id));
    while (sinks.length < k) {
      let bestN = null, bestScore = -Infinity;
      const stride = Math.max(1, Math.floor(mhs.length / 1200));
      for (let i = 0; i < mhs.length; i += stride) {
        const m = mhs[i];
        if (sinkIds.has(m.id)) continue;
        let minD = Infinity;
        for (let s = 0; s < sinks.length; s++) {
          const d = Math.hypot(m.x - sinks[s].x, m.y - sinks[s].y);
          if (d < minD) minD = d;
        }
        // Favor spatially separated low-GL valley sinks (65% spatial spread + 35% low elevation)
        const lowBonus = 1 - (num(m.elevation, minGlAll) - minGlAll) / glRange;
        const score = (minD / diagSpan) * 0.65 + lowBonus * 0.35;
        if (score > bestScore) { bestScore = score; bestN = m; }
      }
      if (!bestN) break;
      sinks.push(bestN);
      sinkIds.add(bestN.id);
    }

    // 2. Slope-aware multi-source watershed Dijkstra (gravity-downhill capture toward each sink!)
    const dist = new Map();
    const ownerIdx = new Map();
    const heap = [];
    const pushH = (item) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].d <= heap[i].d) break;
        const t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p;
      }
    };
    const popH = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0, n = heap.length;
        while (true) {
          let s = i, l = (i << 1) + 1, r = l + 1;
          if (l < n && heap[l].d < heap[s].d) s = l;
          if (r < n && heap[r].d < heap[s].d) s = r;
          if (s === i) break;
          const t = heap[i]; heap[i] = heap[s]; heap[s] = t; i = s;
        }
      }
      return top;
    };

    sinks.forEach((sk, idx) => {
      dist.set(sk.id, 0);
      ownerIdx.set(sk.id, idx);
      pushH({ id: sk.id, d: 0, idx });
    });

    while (heap.length) {
      const cur = popH();
      if (cur.d > (dist.get(cur.id) ?? Infinity)) continue;
      const uNode = nodeMap.get(cur.id);
      const uGl = num(uNode && uNode.elevation, 100);
      const es = adj.get(cur.id) || [];
      for (let i = 0; i < es.length; i++) {
        const e = es[i];
        const vNode = nodeMap.get(e.to);
        if (!vNode) continue;
        const vGl = num(vNode.elevation, uGl);
        // Natural gravity drains v -> u when vGl >= uGl (factor 1.0); penalize adverse uphill capture!
        const adverseDrop = Math.max(0, uGl - vGl);
        const slopePenalty = adverseDrop > 0.05 ? Math.min(4.0, (adverseDrop / Math.max(10, e.len)) * 55) : 0;
        const nd = cur.d + e.len * (1 + slopePenalty);
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          ownerIdx.set(e.to, cur.idx);
          pushH({ id: e.to, d: nd, idx: cur.idx });
        }
      }
    }

    // Attach any disconnected manholes to nearest same-barrier-side sink
    mhs.forEach((m) => {
      if (ownerIdx.has(m.id)) return;
      let bestI = 0, bestD = Infinity;
      for (let i = 0; i < sinks.length; i++) {
        const d = Math.hypot(m.x - sinks[i].x, m.y - sinks[i].y);
        if (d < bestD && !segCrossesBarrier(m.x, m.y, sinks[i].x, sinks[i].y)) { bestD = d; bestI = i; }
      }
      ownerIdx.set(m.id, bestI);
    });

    // Respect manual Zone Loops if drawn
    const manualPolys = Array.isArray(network.zonePolys) ? network.zonePolys : [];
    const byBasin = new Map();
    const nodeZone = {};
    const addToBasin = (zId, col, n) => {
      nodeZone[n.id] = { zoneId: zId, color: col };
      if (!byBasin.has(zId)) byBasin.set(zId, { zId, col, nodes: [], sink: null });
      byBasin.get(zId).nodes.push(n);
    };

    mhs.forEach((m) => {
      let assigned = false;
      for (let p = 0; p < manualPolys.length; p++) {
        const zp = manualPolys[p];
        if (Array.isArray(zp.points) && zp.points.length >= 3 && Spatial && Spatial.pointInPolygon(m.x, m.y, zp.points)) {
          const zId = zp.name || `SZ-Loop-${p + 1}`;
          addToBasin(zId, PALETTE[(sinks.length + p) % PALETTE.length], m);
          assigned = true;
          break;
        }
      }
      if (!assigned) {
        const idx = ownerIdx.get(m.id) ?? 0;
        const zId = `SZ-${idx + 1}`;
        addToBasin(zId, PALETTE[idx % PALETTE.length], m);
        const rec = byBasin.get(zId);
        if (rec && !rec.sink) rec.sink = sinks[idx];
      }
    });
    // Also tag outfalls with their basin so ZoneGeom includes them cleanly
    outfalls.forEach((of) => {
      const idx = ownerIdx.get(of.id) ?? 0;
      const zId = `SZ-${idx + 1}`;
      if (byBasin.has(zId)) nodeZone[of.id] = { zoneId: zId, color: PALETTE[idx % PALETTE.length] };
    });

    const subzones = [];
    let psAdded = 0;

    // Zones drawn by hand may leave no basin with an outfall of its own: then none is singled out for a station
    const byBasinHasOutfall = Array.from(byBasin.values()).some((rec) => rec.sink === stp || rec.nodes.includes(stp) || outfalls.includes(rec.sink));
    byBasin.forEach((rec) => {
      const slice = rec.nodes;
      if (!slice.length) return;
      const zId = rec.zId;
      const col = rec.col;
      const lowMh = slice.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];
      const highMh = slice.slice().sort((a, b) => num(b.elevation, 100) - num(a.elevation, 100))[0];
      const ownOutfall = rec.sink === stp || slice.includes(stp) || outfalls.includes(rec.sink) || !byBasinHasOutfall;
      const needsPs = criteria.zoningMode !== 'fixed' && (!ownOutfall || Boolean(pumpAtOutfall));
      if (needsPs) psAdded++;
      const subQ = slice.reduce((s, m) => s + Math.max(0.05, num(m.demand, 0.5)), 0);
      const hull = Spatial && Spatial.computePaddedHull ? Spatial.computePaddedHull(slice, 18) : [];
      const labelPt = Spatial && Spatial.polygonCentroid ? Spatial.polygonCentroid(hull) : { x: lowMh.x, y: lowMh.y };
      const areaHa = Spatial && Spatial.polygonArea ? Number(Math.max(0.1, Spatial.polygonArea(hull) / 10000).toFixed(2)) : 0;
      subzones.push({
        zoneId: zId,
        color: col,
        outfallType: needsPs ? 'PS (Lift/SPS)' : 'STP (Gravity)',
        outfallNode: needsPs ? lowMh.label : (rec.sink ? rec.sink.label : stp.label),
        outfallId: needsPs ? lowMh.id : (rec.sink ? rec.sink.id : stp.id),
        manholes: slice.length,
        flowLps: Number(subQ.toFixed(2)),
        maxDepthM: 0,
        minGl: Number(num(lowMh.elevation, 100).toFixed(2)),
        maxGl: Number(num(highMh.elevation, 100).toFixed(2)),
        areaHa,
        rings: hull.length >= 3 ? [hull] : [],
        hull,
        labelPt,
        why: null
      });
    });

    // Upgrade Sewer sub-zone boundaries to smooth, zero-overlap, barrier-respecting planar rings!
    if (ZoneGeom && ZoneGeom.buildNonOverlappingRegions) {
      const fineSz = {};
      Object.keys(nodeZone).forEach((id) => { fineSz[id] = nodeZone[id].zoneId; });
      const reg = ZoneGeom.buildNonOverlappingRegions(network, fineSz, null);
      subzones.forEach((sz) => {
        const r = reg.fine[sz.zoneId];
        if (r && r.rings && r.rings.length) {
          sz.rings = r.rings;
          sz.hull = r.hull;
          sz.areaHa = r.areaHa;
          sz.labelPt = r.labelPt;
        }
      });
    }

    return { id: optId, label, zones: subzones.length, subZones: subzones.length, psCount: psAdded, totalLps: Number(totalLps.toFixed(2)), subzones, nodeZone };
  }

  /** The same option after a real design and estimate on a copy of the network: depth, failed sewers and cost are those. */
  function designOption(network, criteria, sor, opt, given) {
    const copy = JSON.parse(JSON.stringify({ name: network.name, settings: network.settings || {}, nodes: network.nodes, links: network.links }));
    if (given.loads) Population().applyNodalDemands(copy, { demands: given.loads });
    const d = Design().runSewerDesign(copy, criteria, given.popForecast || null, { zoneOption: opt, loadStage: given.loadStage });
    if (!d.ok) return null;
    const cost = Dpr().computeSewerDpr(copy, d, opt, sor, '').costs;

    // Depth and failed sewers of every basin; a head manhole made by a loop cut lies in the basin of the manhole it left
    const byId = new Map(copy.nodes.map((n) => [n.id, n])), zoneOf = (n) => (opt.nodeZone[n.cutOf || n.id] || {}).zoneId;
    const deep = new Map(), bad = new Map();
    copy.links.forEach((l) => {
      const a = byId.get(l.from), b = byId.get(l.to);
      if (!a || !b || !d.linkChecks[l.id]) return;
      const z = zoneOf(a) || zoneOf(b);
      const depth = Math.max(num(a.elevation, 0) - num(a.il, 0), num(b.elevation, 0) - num(b.il, 0) - num(l.dropM, 0));
      deep.set(z, Math.max(deep.get(z) || 0, depth));
      if (!d.linkChecks[l.id].pass) bad.set(z, (bad.get(z) || 0) + 1);
    });
    opt.subzones.forEach((sz) => {
      const pumped = /^PS/.test(sz.outfallType), m = (deep.get(sz.zoneId) || 0).toFixed(2), n = bad.get(sz.zoneId) || 0;
      sz.maxDepthM = Number(m);
      sz.failLinks = n;
      sz.why = {
        hi: `${pumped ? `यह हिस्सा ${sz.outfallNode} पर पंपिंग स्टेशन तक बहता है` : `यह हिस्सा अपने ढाल से ${sz.outfallNode} तक बहता है`}; डिज़ाइन में सबसे ज़्यादा गहराई ${m} m${n ? `, ${n} सीवर जाँच में फ़ेल` : ', सभी सीवर पास'}`,
        en: `${pumped ? `Drains to a pumping station at ${sz.outfallNode}` : `Drains by gravity to ${sz.outfallNode}`}; greatest depth as designed ${m} m${n ? `, ${n} sewer(s) fail the checks` : ', every sewer passes'}`,
        tags: [pumped ? 'Watershed SPS' : 'Gravity Watershed']
      };
    });
    return Object.assign(opt, {
      designed: true, maxDepthM: d.maxDepthM, failLinks: d.checkSummary.failLinks, undrained: d.undrained.length,
      capitalLakhs: Number((cost.capitalCrores * 100).toFixed(2)), totalCostLakhs: cost.grandTotalLakhs
    });
  }

  // Fewer failed sewers first, then the lower cost
  const better = (a, b) => a.failLinks - b.failLinks || a.totalCostLakhs - b.totalCostLakhs;

  /**
   * Gravity only (CURRENT) against 1 to maxTerrainZones basins (at most 8) with pumping stations (T1, T2 ...), each designed and priced in full.
   * Recommended is the cheapest of those in which every sewer passes; when none does (noneSound), the one with the fewest failures.
   * given: { popForecast, loadStage, loads }: loads (manhole -> L/s) stand in for the demands on the network, as the design will use them.
   */
  function compareSewerZoningOptions(network, criteria, sor, given) {
    const cr = criteria || {}, g = given || {};
    const stop = network && Design().groundLevelStop(network);
    if (stop) return Object.assign(stop, { options: [], recommendedId: null });
    const maxZ = Math.max(1, Math.min(PALETTE.length, Math.round(num(cr.maxTerrainZones, 4))));
    const run = (opt) => opt && designOption(network, cr, sor, opt, g);
    const options = [run(basinsOf(network, Object.assign({}, cr, { zoningMode: 'fixed' }), 'CURRENT', 'CURRENT (Gravity Only)', 1))];
    if (cr.zoningMode !== 'fixed') {
      for (let z = 1; z <= maxZ; z++) {
        const make = (pump) => run(basinsOf(network, cr, `T${z}`, `T${z} (${z} Terrain Basin${z > 1 ? 's' : ''})`, z, pump));
        let opt = make(false);
        // A station in the basin of the outfall too, where its sewers fail without one
        if (opt && opt.failLinks) { const pumped = make(true); if (pumped && better(pumped, opt) < 0) opt = pumped; }
        if (opt && opt.psCount) options.push(opt); // without a station it is CURRENT again
      }
    }
    const valid = options.filter(Boolean).sort(better);
    if (!valid.length) return { ok: false, options: [], recommendedId: null, error: 'Need at least 2 manholes and 1 conduit.', errorHi: 'कम से कम 2 मैनहोल और 1 सीवर चाहिए।' };
    return { ok: true, options: valid, recommendedId: valid[0].id, noneSound: valid[0].failLinks > 0 };
  }

  /** The option the user works with: the one picked in the zoning tab, else the recommended one. */
  function selectedOption(zoning, selectedId) {
    const list = (zoning && zoning.options) || [];
    return list.find((o) => o.id === (selectedId || zoning.recommendedId)) || null;
  }

  function applySewerZoneOption(network, opt) {
    if (!network || !opt || !opt.nodeZone) return;
    (network.nodes || []).forEach((n) => {
      const z = opt.nodeZone[n.id];
      if (z) { n.zone = z.zoneId; n.zoneColor = z.color; }
    });
    (network.links || []).forEach((l) => {
      const z = opt.nodeZone[l.from] || opt.nodeZone[l.to];
      if (z) { l.zone = z.zoneId; l.zoneColor = z.color; }
    });
  }

  return {
    compareSewerZoningOptions,
    selectedOption,
    applySewerZoneOption
  };
});
