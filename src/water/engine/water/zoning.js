/**
 * WaterLite v3.0 — Water Operational Zoning (OZ), 1–4 DMA Partitioning,
 * OHT Mass-Balance Sizing, UPJN CWR Rule (>3 New TWs -> 25% CWR) & Suggested OHTs/TWs
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const Solver = root.WaterLiteSolver || (typeof require === 'function' ? require('./hydraulics.js') : null);
  const Layout = (root.WL && root.WL.Layout) || (typeof require === 'function' ? require('../common/layout.js') : null);
  const ZoneGeom = (root.WL && root.WL.ZoneGeom) || (typeof require === 'function' ? require('../common/zone_geom.js') : null);
  const api = factory(Spatial, Layout, ZoneGeom, Solver);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterZoning = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (Spatial, Layout, ZoneGeom, Solver) {
  'use strict';

  const MLD_TO_LPS = 1000 / 86.4;
  const num = Spatial.num;
  const ZONE_PALETTE = [
    '#0284c7', '#16a34a', '#ea580c', '#9333ea', '#0d9488', '#dc2626',
    '#ca8a04', '#4f46e5', '#db2777', '#059669', '#2563eb', '#b45309',
    '#0891b2', '#65a30d', '#e11d48', '#7c3aed', '#0f766e', '#c2410c'
  ];

  // Parse filling windows like "5-12, 13-22" into 24-hour boolean array
  function parseFillingWindows(str) {
    const hrs = Array(24).fill(false);
    String(str || '5-12, 13-22').split(',').forEach((seg) => {
      const m = seg.trim().match(/(\d+)\s*-\s*(\d+)/);
      if (m) {
        const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        if (a > 24 || b > 24 || a === b) return;
        for (let h = a % 24, n = (b - a + 24) % 24 || 24; n > 0; n--, h = (h + 1) % 24) hrs[h] = true; // "22-5" runs over midnight
      }
    });
    if (!hrs.some(Boolean)) for (let h = 5; h < 21; h++) hrs[h] = true;
    return hrs;
  }

  /** Can the filling hours be read, every part of them? */
  function fillingWindowsOk(str) {
    const parts = String(str || '').split(',').map((s) => s.trim()).filter(Boolean);
    return parts.length > 0 && parts.every((s) => { const m = s.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/); return m && +m[1] <= 24 && +m[2] <= 24 && m[1] !== m[2]; });
  }

  // Mass-balance required storage fraction from draw-off pattern & filling windows
  /** Part of the day's demand that has to stand in the tank: what is drawn off faster than it is filled. */
  function massBalanceShare(fillWindowStr, pattern24) {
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
    return Number((maxC - minC).toFixed(3));
  }
  /**
   * KL a tank has to hold for a day: the balancing storage of the water used, without the fire water, and one third of the fire
   * water (CPHEEO March 2024 Table 2.7 S.No. 12-13). fireInside: the fire water is part of `demandKld`, as in the total demand
   * of the population; the demands on the junctions have none in them.
   */
  const storageNeedKl = (demandKld, fireKld, share, fireInside) => Math.max(0, demandKld - (fireInside === false ? 0 : fireKld)) * share + fireKld / 3;

  const computeMassBalanceShare = (fillWindowStr, pattern24) => Math.max(0.33, massBalanceShare(fillWindowStr, pattern24)); // CPHEEO Table 2.7 min 33%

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

  /** New tube wells of 1500 LPM for so much water a day, beside the existing ones of 1200 LPM; 16 hours of pumping. */
  const newWells = (mld, existingTw) => Math.max(0, Math.ceil((mld - existingTw * 1.152) / 1.44 - 1e-9));
  /** Water (MLD) that people need at the tube wells, with the losses but without that for fires. `b`: { lpcd, floatingPct, lossPct } */
  const waterIn15Years = (people, b) => people * (b.lpcd + b.floatingPct / 100 * 45) / 1e6 * (101 + b.lossPct) / 100;
  /**
   * Machinery is built for 15 years, so the new working tube wells of that year decide on the CWR: more than 3 of them ask for
   * one of 25 % of the tanks. The full DPR counts the same way (sheets T12 and T14).
   */
  function machineryOf(mld15, existingTw, tankKl) {
    const wells15 = newWells(mld15, existingTw);
    return { pumpMld15: Number(mld15.toFixed(4)), wells15, cwrKl: wells15 > 3 ? Math.ceil(tankKl * 0.25 / 25) * 25 : 0 };
  }

  /** Plans made up to 3.9.25 took the wells of the last year for the CWR: count again, with the pump heads that follow from it. */
  function renewMachinery(network, plan, forecast) {
    const old = ((plan && plan.zones) || []).filter((z) => z.wells15 === undefined);
    if (!old.length || !forecast || !(plan.totalPop > 0)) return;
    old.forEach((z) => Object.assign(z, machineryOf(waterIn15Years(num(z.pop) * forecast.designPopInter / plan.totalPop, forecast), num(z.existingTw), num(z.ohtKl) + num(z.extraOhtKl))));
    if (plan.basis) plan.basis.midPop = forecast.designPopInter;
    const cwr = new Map(plan.zones.map((z) => [z.zoneId, num(z.cwrKl)]));
    network.nodes.forEach((n) => { if (n.type !== 'junction') n.cwrKl = cwr.get(n.zone) || 0; });
    currentRisingMains(network, true);
  }

  // Head lost between a tank and its junctions at peak flow, m per km of newly designed pipe: what the app's own designs
  // come to (about 1 to 2 on average, 2 where the pressure is lowest)
  const NEW_PIPE_LOSS = 2;

  // Water depth (m) in a tank of unknown capacity: lowest supply level, usual, full. Pressures are designed for the lowest
  // (CPHEEO 2024 Sec. 12.3.1, p. 681); the upper limit is checked at the usual depth. See tankLevels for the others.
  const DEPTH = { lowest: 0.8, usual: 3.5, full: 5.0 };

  /**
   * The same three depths in the tank that the app designs for a capacity: 4 m of water at 100 KL, 7 m at 2500 KL, counted
   * from the staging level. Usually it is seven tenths full, as in a tank of unknown capacity.
   */
  function tankLevels(kl) {
    if (!(num(kl, 0) > 0)) return DEPTH;
    const full = getPart('Intze', '../intze/intze.js').fullWaterDepth(kl);
    return { lowest: DEPTH.lowest, usual: Number((full * DEPTH.usual / DEPTH.full).toFixed(2)), full };
  }

  // A tube well lifts its water from 24.5 m below the ground (15 m, 5 m seasonal variation, 4.5 m depression while it pumps)
  // to the full tank, with 1 m left at the outlet. The full DPR (rules/dpr_water.json, pump) counts with the same figures.
  const WELL = { waterBelowGl: 24.5, terminal: 1 };
  const groundOfTank = (t) => num(t.groundGl, t.type === 'tank' ? num(t.elevation, 118) - num(t.stagingM, 18) : num(t.elevation, 100));
  const fullDepthOf = (t) => (num(t.maxLevel, 0) > 0 ? num(t.maxLevel) : tankLevels(t.ohtCapKl).full);

  /** Head of a tube well's pump without the friction of its main (m). Where a CWR stands at the tank the well only fills that. */
  function wellStaticHead(tw, tank) {
    const ground = groundOfTank(tank), lift = num(tank.cwrKl, 0) > 0 ? 0 : num(tank.stagingM, 18) + fullDepthOf(tank);
    return Math.max(15, Number((WELL.waterBelowGl + ground - num(tw.gl, ground) + lift + WELL.terminal).toFixed(2)));
  }

  /** Size, head, pump and surge of the rising main between a tube well and its tank. */
  function mainFigures(tw, tank, lengthM) {
    const qLps = Math.max(5, num(tw.dischargeLpm, 1500) / 60), staticM = wellStaticHead(tw, tank); // 1500 LPM = 25 L/s
    const d = getPart('WaterDesign', './design.js').designRisingMainAndSurge(qLps, lengthM, staticM);
    return {
      qLps, staticM, diameterMm: d.diameterMm, material: d.recommendedClass, velocityMs: d.velocityMs, tdhM: d.tdhM, pumpKw: d.pumpKw,
      surgeHeadM: d.surgeHeadM, maxPressureHeadM: d.maxPressureHeadM, protectionDevice: d.protectionDevice || ''
    };
  }

  /** The tank a tube well fills: the one it was placed for, or that of its zone when that one has been placed anew. */
  const tankOfWell = (nodes, tw) => nodes.find((n) => n.id === tw.esrId)
    || nodes.find((n) => (n.type === 'tank' || n.type === 'reservoir') && (n.zone || n.zoneId) === tw.zoneId);

  /**
   * The placed rising mains with the figures that belong to the tanks as they stand now: the design changes the staging after
   * the tube wells were placed. Routes and lengths stay. Returns copies unless `keep` is set, which writes them on the network.
   */
  function currentRisingMains(network, keep) {
    const nodes = (network && network.nodes) || [], wells = new Map(((network && network.tubewells) || []).map((t) => [t.id, t]));
    return ((network && network.risingMains) || []).map((rm) => {
      const tw = wells.get(rm.twId), tank = tw && tankOfWell(nodes, tw);
      return Object.assign(keep ? rm : Object.assign({}, rm), tank ? mainFigures(tw, tank, rm.lengthM) : null);
    });
  }

  /**
   * What flows through the tanks: Map of the tank's id to { inLps: the tube wells that fill it, without the standby ones,
   * outLps: what leaves it, mainMm: the largest main it leaves by }. `linkResults`: those of the design; without it only inLps.
   */
  function tankFlows(network, linkResults) {
    const nodes = (network && network.nodes) || [], flows = new Map();
    nodes.forEach((n) => { if (n.type !== 'junction') flows.set(n.id, { inLps: 0, outLps: 0, mainMm: 0 }); });
    const tanks = nodes.filter((n) => flows.has(n.id));
    ((network && network.tubewells) || []).forEach((tw) => {
      const tank = tw.role !== 'standby' && tankOfWell(tanks, tw);
      if (tank) flows.get(tank.id).inLps += Math.max(0, num(tw.dischargeLpm, 1500)) / 60;
    });
    if (linkResults) {
      ((network && network.links) || []).forEach((l) => {
        const q = num((linkResults[l.id] || {}).flowLps), f = flows.get(q > 0 ? l.from : l.to);
        if (!f || !q) return;
        f.outLps += Math.abs(q);
        if (l.type === 'pipe') f.mainMm = Math.max(f.mainMm, num(l.diameter));
      });
    }
    return flows;
  }

  /** Gives a tank these depths and the diameter that holds its capacity between the lowest and the full one. */
  function setTankLevels(tank, levels) {
    tank.diameter = tankDiameter(tank.ohtCapKl, levels);
    tank.levelsByCapacity = true;
    Object.assign(tank, { initialLevel: levels.usual, minLevel: levels.lowest, maxLevel: levels.full });
  }

  /**
   * Tanks whose depths came from the app, also in projects made when every tank was 5 m deep, get those of their capacity.
   * Tanks that feed the same pipes share one water level: that of the largest. Depths read from another program stay.
   */
  function refreshTankLevels(tanks) {
    const own = tanks.filter((t) => t.type === 'tank' && num(t.ohtCapKl, 0) > 0
      && (t.levelsByCapacity === true || (t.minLevel === DEPTH.lowest && t.maxLevel === DEPTH.full)));
    if (!own.length || own.length < tanks.length) return;
    const levels = tankLevels(Math.max(...own.map((t) => num(t.ohtCapKl))));
    own.forEach((t) => { if (t.maxLevel !== levels.full || t.minLevel !== levels.lowest || t.initialLevel !== levels.usual) setTankLevels(t, levels); });
  }

  /**
   * Lowest supply level (LSL) of a tank that is already built; null for every other start of a zone. The lower one of two on a
   * campus. With `usual` the water level it normally has.
   */
  function builtWaterLevel(roots, usual) {
    const depth = (s) => (usual ? Solver.firstDepth(s) : Math.min(num(s.minLevel, DEPTH.lowest), Solver.firstDepth(s)));
    const levels = roots.filter((s) => s.isExisting === true && s.type !== 'junction')
      .map((s) => (s.type === 'reservoir' ? num(s.head, num(s.elevation, 100)) : num(s.elevation, 100) + depth(s)));
    return levels.length ? Math.min(...levels) : null;
  }

  /**
   * Ground spread (m) that one new tank can serve between `minP` at its lowest level and `maxP` at its usual one, with 2 m left
   * for head loss in the pipes; never less than the target `dGl`. The tank is one of 1500 to 2500 KL, for a zone of the usual
   * size: 7 m deep. 17-40 m -> 16.9 m.
   */
  function groundSpan(minP, maxP, dGl) {
    return Number(Math.max(dGl, Math.max(minP + 4, maxP) - minP - (4.9 - DEPTH.lowest) - 2).toFixed(2));
  }

  // Looked up when used: these scripts load after this one
  const getPart = (name, file) => (typeof self !== 'undefined' && self.WL && self.WL[name]) || (typeof globalThis !== 'undefined' && globalThis.WL && globalThis.WL[name])
    || (typeof require === 'function' ? require(file) : null);

  /**
   * Where in a zone the new tank costs least together with its pipes. Every place gets the tank level the zone needs, so on
   * higher ground the tank is lower; from there the pipes follow the shortest ways to all junctions, each as big as the head
   * left for its longest branch allows. Pipe rates are those of the cost estimate; what the height costs comes from the
   * quantities of the app's own tank design. That is good enough to pick out a few places; between those and the middle of the
   * zone p.design(place, staging) decides, which designs the pipes of the zone in earnest: { low, high, pipes, staging }.
   * p: { js, adj, byId, inZone, lps, centre, kl, minP, maxP, maxStaging, peakFactor, rates, ratePerKl, design, wells }
   * wells = [{ id: nearest junction, lps }]: tube wells that pump to the tank, each through a rising main along the streets.
   * Returns { at, staging, compared, saving } (saving in rupees against the middle), or null when nothing can be compared.
   */
  function chooseTankSite(p) {
    const Intze = getPart('Intze', '../intze/intze.js');
    const sizes = Object.keys(p.rates || {}).map(Number).filter((d) => d > 0).sort((a, b) => a - b);
    if (!Intze || !sizes.length || p.js.length < 12) return null;
    const heightCost = new Map(); // staging -> cost of the tank, 20 m being the one of the rate
    const material = (h) => { const d = Intze.designIntzeTank({ capacityKl: p.kl, stagingM: h }); return [d.totals.totalConcM3, d.totals.totalSteelMT]; };
    const base = material(20);
    const tankCost = (h) => {
      if (!heightCost.has(h)) { const m = material(h); heightCost.set(h, p.kl * p.ratePerKl * (m[0] / base[0] + m[1] / base[1]) / 2); }
      return heightCost.get(h);
    };
    const L = tankLevels(p.kl), glOf = (n) => num(n.elevation, 100), bore = (d) => (d <= 160 ? d * 0.904 : d) / 1000;
    const sizeFor = (lps, slope) => {
      const need = Math.pow(10.67 * Math.pow(lps / 1000, 1.852) / (Math.pow(140, 1.852) * slope), 1 / 4.8704);
      return sizes.find((d) => bore(d) >= need) || sizes[sizes.length - 1];
    };

    // A rising main carries its well's flow at about 1 m/s
    const risingRate = (lps) => p.rates[sizes.find((d) => bore(d) >= Math.sqrt((4 * lps) / 1000 / Math.PI)) || sizes[sizes.length - 1]];
    const known = new Map(), SHORT = 20;
    const price = (at) => {
      if (known.has(at.id)) return known.get(at.id);
      const dist = new Map([[at.id, 0]]), up = new Map(), order = [], done = new Set(), heap = [[0, at.id]];
      while (heap.length) {
        const [d, id] = heap[0], last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < heap.length && heap[l][0] < heap[s][0]) s = l; if (r < heap.length && heap[r][0] < heap[s][0]) s = r; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; }
        }
        if (done.has(id)) continue;
        done.add(id); order.push(id);
        (p.adj.get(id) || []).forEach((e) => {
          if (done.has(e.to) || !p.inZone(e.to) || d + e.w >= (dist.get(e.to) ?? Infinity)) return;
          dist.set(e.to, d + e.w); up.set(e.to, { from: id, w: e.w });
          let i = heap.push([d + e.w, e.to]) - 1;
          while (i > 0) { const u = (i - 1) >> 1; if (heap[u][0] <= heap[i][0]) break; [heap[u], heap[i]] = [heap[i], heap[u]]; i = u; }
        });
      }
      // Junctions that a tank of each height cannot keep between minP and maxP, with the usual loss on the way to them. Of the
      // heights that leave out the fewest: the lowest, the highest and one between
      // Too little pressure counts far more than too much, as in the design: a PRV can take pressure away, nothing adds it.
      const outsideOf = (h) => {
        const level = glOf(at) + h + L.lowest;
        let c = (p.js.length - order.length) * SHORT;
        order.forEach((id) => { const gl = glOf(p.byId.get(id)); if (gl > level - p.minP - 0.3 - NEW_PIPE_LOSS * dist.get(id) / 1000) c += SHORT; else if (gl < level - L.lowest + L.usual - p.maxP + 0.3) c++; });
        return c;
      };
      const heights = Array.from({ length: Math.floor(p.maxStaging) - 11 }, (_, i) => 12 + i), out = heights.map(outsideOf), least = Math.min(...out), good = heights.filter((_, i) => out[i] === least);
      let staging = good[0], cost = Infinity;
      new Set([good[0], good[good.length >> 1], good[good.length - 1]]).forEach((h) => {
        const level = glOf(at) + h + L.lowest, flow = new Map(), slope = new Map();
        let sum = tankCost(h);
        for (let i = order.length - 1; i > 0; i--) {
          const id = order[i], left = level - glOf(p.byId.get(id)) - p.minP, e = up.get(id);
          // Junctions out of reach ask for no bigger pipes: those cannot help them
          const q = (flow.get(id) || 0) + p.lps(id), s = Math.min(slope.get(id) ?? Infinity, left < 0.3 ? Infinity : left / Math.max(20, dist.get(id)), 0.01);
          flow.set(e.from, (flow.get(e.from) || 0) + q);
          slope.set(e.from, Math.min(slope.get(e.from) ?? Infinity, s));
          sum += e.w * p.rates[sizeFor(q * p.peakFactor, s)];
        }
        if (sum < cost) { cost = sum; staging = h; }
      });
      const rising = (p.wells || []).reduce((s, w) => s + (dist.get(w.id) ?? 0) * risingRate(w.lps), 0);
      const r = { at, staging, outside: least, cost: cost + rising, rising };
      known.set(at.id, r);
      return r;
    };
    // A level unlike those around it is probably a slip of the survey or the drawing: no place to build on
    const likeAround = (n) => {
      const seen = new Set([n.id]);
      let ring = [n.id];
      for (let hop = 0; hop < 2; hop++) ring = ring.flatMap((id) => (p.adj.get(id) || []).map((e) => e.to)).filter((id) => !seen.has(id) && p.inZone(id) && p.byId.get(id).type === 'junction' && seen.add(id));
      seen.delete(n.id);
      const g = Array.from(seen, (id) => glOf(p.byId.get(id))).sort((a, b) => a - b);
      return g.length < 3 || Math.abs(glOf(n) - (g[(g.length - 1) >> 1] + g[g.length >> 1]) / 2) <= 1.5;
    };
    // A few junctions more or less within reach are no reason to go elsewhere, a clear difference is
    const few = Math.max(2, p.js.length * 0.01);
    const better = (a, b) => a.outside < b.outside - few || (a.outside <= b.outside + 0.5 && a.cost < b.cost);
    // The centre, the highest ground, and places spread over the zone; then along the pipes from the best of them
    const sure = p.js.filter(likeAround), centre = price(p.centre), tries = sure.slice().sort((a, b) => glOf(b) - glOf(a)).slice(0, 3);
    const far = [p.centre];
    while (far.length < 8) { const next = sure.reduce((b, n) => { const d = Math.min(...far.map((f) => Spatial.dist2D(n.x, n.y, f.x, f.y))); return d > b.d ? { d, n } : b; }, { d: 0, n: null }).n; if (!next) break; far.push(next); }
    let best = tries.concat(far).map(price).reduce((a, b) => (better(b, a) ? b : a), centre);
    for (let step = 0; step < 25; step++) {
      const next = (p.adj.get(best.at.id) || []).filter((e) => p.inZone(e.to) && p.byId.get(e.to).type === 'junction' && likeAround(p.byId.get(e.to))).map((e) => price(p.byId.get(e.to))).reduce((a, b) => (better(b, a) ? b : a), best);
      if (next === best) break;
      best = next;
    }
    // A large zone takes long to design: not where even the rough figures speak for the middle
    if (p.js.length > 1200 && (best === centre || (best.cost > centre.cost * 0.97 && best.outside >= centre.outside - few))) return { at: centre.at, staging: centre.staging, compared: known.size, designed: 0, saving: 0, reach: 0 };
    // The best places that lie apart from each other, against the middle: a real design of each
    const wide = Math.max(...far.map((f) => Spatial.dist2D(f.x, f.y, p.centre.x, p.centre.y))), picks = [];
    [best].concat(Array.from(known.values()).sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0))).forEach((c) => {
      if (picks.length < (p.js.length > 1200 ? 1 : 2) && c !== centre && [centre].concat(picks).every((q) => Spatial.dist2D(q.at.x, q.at.y, c.at.x, c.at.y) > wide * 0.15)) picks.push(c);
    });
    const real = (c, staging) => { const d = p.design(c.at, staging); return d && { at: c.at, staging: d.staging, low: d.low, high: d.high, cost: d.pipes + tankCost(Math.round(d.staging)) + c.rising }; };
    const middle = real(centre, 0);
    if (!middle) return null;
    let pick = middle;
    picks.map((c) => real(c, c.staging)).filter(Boolean).forEach((c) => {
      if (c.low < pick.low || (c.low === pick.low && (c.high < pick.high || (c.high === pick.high && c.cost < pick.cost * 0.99)))) pick = c;
    });
    return { at: pick.at, staging: pick.staging, compared: known.size, designed: picks.length + 1, saving: Math.round(middle.cost - pick.cost), reach: middle.low + middle.high - pick.low - pick.high };
  }

  /**
   * Fixed-tank zoning of ONE barrier-bounded piece of the network.
   * Every tank grows its zone along the pipes at the same time (each junction goes to its nearest tank).
   * What no tank reaches is zoned from one side of the town to the other (oneSide): a zone starts at the outer edge, stops at
   * the people limit or dGl, the next goes on from there, and the last two share their people. All eight sides are tried. Only
   * where that would need at least one tank more, new zones start all over the area at once instead (`way`: 'together'). A zone stops at the
   * people limit (never crossed) or its tank's capacity, and keeps its ground spread within dGl where it can; it may go up
   * to `span`, the spread that still fits the pressure range. What is left over: a large part becomes the next zone, cut the
   * same way; a small pocket joins a neighbour (reported in `pockets`) instead of getting a tank of its own.
   *
   * A tank that is already built (Existing) comes first (CPHEEO 2024 Sec. 12.11.2-3, p. 702-705). Its height is fixed, so its
   * zone is the area to which it can still give `minP` through new pipes: water level - ground - head loss on the way. It gets
   * all of that area up to its capacity and the people limit; new tanks serve the rest. A last pocket may load it up to 5%
   * beyond its capacity (as in the standard mode) rather than need a tank of its own. Small high pockets inside its area, too
   * few people for a new tank, stay with it and get a booster on their branch (Sec. 12.3.2, p. 682; Annexure 12.3, p. 1134).
   * A built tank too low to give that pressure to anyone worth mentioning keeps a zone by its capacity, and the plan says that
   * it needs a booster (Table 2.7 S.No. 10, p. 77).
   */
  const SIDES = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)]);
  function growTankZones(p) {
    const { nodes, adj, sources, extraSeeds, popOf, mldOf, capPop, capMldOf, dGl, span, smallPop, forcedCount, minP, maxP, oneSide } = p;
    const EPS = 1e-6, OVERLOAD = 1.05;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const isJ = (n) => n.type === 'junction';
    const glOf = (n) => num(n.elevation, 100);
    const popSum = (ids) => ids.reduce((a, id) => a + (popOf.get(id) || 0), 0);
    const totalPop = popSum(nodes.map((n) => n.id));

    // A junction whose GL is more than 2 m off its neighbours (two pipes around) is probably a survey or drawing slip:
    // it stays with its neighbours and does not set the ground range of the zone. When more than 2% are like that, nobody can
    // tell which ones are wrong, so every GL counts.
    const odd = new Set();
    nodes.forEach((n) => {
      if (!isJ(n)) return;
      const seen = new Set([n.id]);
      let ring = [n.id];
      for (let hop = 0; hop < 2; hop++) {
        const next = [];
        ring.forEach((id) => (adj.get(id) || []).forEach((e) => { if (byId.has(e.to) && !seen.has(e.to)) { seen.add(e.to); next.push(e.to); } }));
        ring = next;
      }
      seen.delete(n.id);
      const g = Array.from(seen, (id) => byId.get(id)).filter(isJ).map(glOf).sort((a, b) => a - b);
      if (g.length >= 3 && Math.abs(glOf(n) - (g[(g.length - 1) >> 1] + g[g.length >> 1]) / 2) > 2) odd.add(n.id);
    });
    if (odd.size > Math.max(1, nodes.length * 0.02)) odd.clear();

    // Tanks on one campus (within 60 m along the pipes) feed one zone together
    const campuses = [];
    {
      const left = new Set(sources.map((s) => s.id));
      sources.forEach((s) => {
        if (!left.delete(s.id)) return;
        const group = [s], dist = new Map([[s.id, 0]]), queue = [s.id];
        for (let i = 0; i < queue.length; i++) {
          (adj.get(queue[i]) || []).forEach((e) => {
            const d = dist.get(queue[i]) + e.w;
            if (d > 60 || !byId.has(e.to) || d >= (dist.get(e.to) ?? Infinity)) return;
            dist.set(e.to, d);
            queue.push(e.to);
            if (left.delete(e.to)) group.push(byId.get(e.to));
          });
        }
        campuses.push(group);
      });
    }

    // Where to start a zone that has no tank: the middle of the largest group of people living within one dGl of ground
    const bestStart = (ids) => {
      const js = ids.map((id) => byId.get(id)).filter(isJ).sort((a, b) => glOf(a) - glOf(b));
      if (!js.length) return byId.get(ids[0]);
      let lo = 0, sum = 0, best = -1, from = 0, to = 0;
      for (let hi = 0; hi < js.length; hi++) {
        sum += popOf.get(js[hi].id) || 0;
        while (glOf(js[hi]) - glOf(js[lo]) > dGl + EPS) sum -= popOf.get(js[lo++].id) || 0;
        if (sum > best) { best = sum; from = lo; to = hi; }
      }
      const pick = js.slice(from, to + 1);
      const cx = pick.reduce((a, n) => a + n.x, 0) / pick.length, cy = pick.reduce((a, n) => a + n.y, 0) / pick.length;
      return pick.reduce((a, n) => (Spatial.dist2D(n.x, n.y, cx, cy) < Spatial.dist2D(a.x, a.y, cx, cy) ? n : a));
    };

    // starts: [{ roots, w }] - w > 1 makes a zone grow slower, so its neighbours take more of the border.
    // capped = false only measures how many people each start would draw; nothing is left over for people or capacity then.
    // Can a built tank with this water level serve ground `gl`, `metres` of pipe away? Ground a little below the tank's own is
    // always its business: too much pressure there is a matter for a PRV, not for another tank.
    const top = (level, metres) => level - minP - 0.3 - NEW_PIPE_LOSS * metres / 1000;
    const floorOf = (roots, level) => {
      const beside = (adj.get(roots[0].id) || []).map((e) => byId.get(e.to)).find((n) => n && isJ(n));
      return Math.min(builtWaterLevel(roots, true) - maxP, num(roots[0].groundGl, beside ? glOf(beside) : level) - dGl);
    };
    const build = (starts, capped, side = 0) => {
      const owner = new Map(), distOf = new Map(), zones = [], pockets = new Map();
      const fits = (z, n, limit, metres) => !isJ(n) || (
        (!capped || (z.pop + (popOf.get(n.id) || 0) <= z.limit + EPS && z.mld + (mldOf.get(n.id) || 0) <= z.capMld * z.share + EPS))
        && (odd.has(n.id) || (z.level !== null // null: a new tank, or a built one that needs a booster anyway
          ? glOf(n) <= top(z.level, metres) + EPS && glOf(n) >= z.floor - EPS
          : Math.max(z.hi, glOf(n)) - Math.min(z.lo, glOf(n)) <= limit + EPS)));
      const take = (z, n, d) => {
        owner.set(n.id, z);
        distOf.set(n.id, d);
        if (!isJ(n)) return;
        z.pop += popOf.get(n.id) || 0;
        z.mld += mldOf.get(n.id) || 0;
        if (odd.has(n.id)) return;
        z.lo = Math.min(z.lo, glOf(n));
        z.hi = Math.max(z.hi, glOf(n));
      };
      const addZone = (roots, w) => {
        const water = builtWaterLevel(roots), level = tooLow.has(roots[0].id) ? null : water;
        const z = { w: w || 1, limit: capPop, share: 1, root: roots[0], hasTank: !isJ(roots[0]), capMld: capMldOf(roots), pop: 0, mld: 0, lo: Infinity, hi: -Infinity,
          water, usual: builtWaterLevel(roots, true), level, floor: level === null ? 0 : floorOf(roots, level), dry: 0 };
        zones.push(z);
        roots.forEach((n) => take(z, n, 0));
        return z;
      };
      // Nearest first, over all zones that take part. A junction that does not fit now can never fit later at the same limit.
      const grow = (from, limit) => {
        const heap = [];
        const push = (it) => {
          let i = heap.push(it) - 1;
          while (i > 0) {
            const up = (i - 1) >> 1;
            if (heap[up].d <= heap[i].d) break;
            [heap[up], heap[i]] = [heap[i], heap[up]];
            i = up;
          }
        };
        const pop = () => {
          const top = heap[0], last = heap.pop();
          if (heap.length) {
            heap[0] = last;
            for (let i = 0; ;) {
              const l = 2 * i + 1, r = l + 1;
              let s = i;
              if (l < heap.length && heap[l].d < heap[s].d) s = l;
              if (r < heap.length && heap[r].d < heap[s].d) s = r;
              if (s === i) break;
              [heap[s], heap[i]] = [heap[i], heap[s]];
              i = s;
            }
          }
          return top;
        };
        const spread = (id) => (adj.get(id) || []).forEach((e) => {
          if (byId.has(e.to) && !owner.has(e.to)) push({ id: e.to, z: owner.get(id), d: distOf.get(id) + e.w * owner.get(id).w });
        });
        Array.from(owner.keys()).forEach((id) => { if (from.has(owner.get(id))) spread(id); });
        while (heap.length) {
          const it = pop(), n = byId.get(it.id);
          if (owner.has(it.id) || !fits(it.z, n, limit, it.d / it.z.w)) continue;
          take(it.z, n, it.d);
          spread(it.id);
        }
      };
      const leftovers = (among) => {
        const seen = new Set(), out = [];
        (among || nodes).forEach((n) => {
          if (owner.has(n.id) || seen.has(n.id)) return;
          const ids = [n.id];
          seen.add(n.id);
          for (let i = 0; i < ids.length; i++) {
            (adj.get(ids[i]) || []).forEach((e) => {
              if (byId.has(e.to) && !owner.has(e.to) && !seen.has(e.to)) { seen.add(e.to); ids.push(e.to); }
            });
          }
          out.push({ ids, pop: popSum(ids) });
        });
        return out.sort((a, b) => b.pop - a.pop);
      };

      // A full tank would leave the ends of its streets behind as pockets that nobody has room for: then it stops a little earlier
      // and takes those ends in instead
      const shares = new Map();
      for (let round = 0; ; round++) {
        starts.forEach((st) => { if (!owner.has(st.roots[0].id)) { const z = addZone(st.roots, st.w); z.share = shares.get(z.root) || st.share || 1; z.limit = capPop * z.share; } });
        const all = new Set(zones);
        grow(all, dGl);
        grow(all, span);
        if (!capped) return { owner, zones };
        if (!oneSide || forcedCount || !zones.length || round === 12) break;
        const need = new Map();
        leftovers().filter((c) => c.pop <= smallPop).forEach((c) => {
          const near = new Set();
          c.ids.forEach((id) => (adj.get(id) || []).forEach((e) => { if (owner.has(e.to)) near.add(owner.get(e.to)); }));
          const z = Array.from(near).sort((a, b) => a.pop / capPop + a.mld / a.capMld - b.pop / capPop - b.mld / b.capMld)[0];
          if (!z) return;
          const t = need.get(z) || need.set(z, [0, 0]).get(z);
          t[0] += c.pop; t[1] += c.ids.reduce((a, id) => a + (mldOf.get(id) || 0), 0);
        });
        let again = false;
        need.forEach((t, z) => {
          const over = Math.max((z.pop + t[0]) / capPop, (z.mld + t[1]) / (z.capMld * OVERLOAD)) - 1;
          if (over > EPS && z.share > 0.4) { shares.set(z.root, Math.max(0.4, z.share - over - 0.01)); again = true; }
        });
        if (!again) break;
        owner.clear(); distOf.clear(); zones.length = 0;
      }
      zones.forEach((z) => { z.limit = capPop; z.share = 1; });

      // From one side of the town to the other: the zone starts at the outermost junction that is left, takes in what is nearest
      // along the pipes until the people limit or dGl is reached, and the next one goes on from there. A pocket that would be
      // left behind it still belongs to it: the zone stops a little earlier in front and keeps room for that pocket.
      const [sx, sy] = SIDES[side], ahead = (n) => n.x * sx + n.y * sy;
      const undo = (z) => { owner.forEach((o, id) => { if (o === z) { owner.delete(id); distOf.delete(id); } }); zones.splice(zones.indexOf(z), 1); };
      const cutOne = (area, start, limit) => {
        for (let room = 0, round = 0; ; round++) {
          const z = addZone([start]), one = new Set([z]);
          z.limit = Math.max(limit * 0.6, limit - room);
          grow(one, dGl);
          // A larger corner cut off from the rest comes along too when its ground suits the zone; else it becomes a zone itself
          const suits = (c) => {
            const g = c.ids.filter((id) => isJ(byId.get(id)) && !odd.has(id)).map((id) => glOf(byId.get(id)));
            return Math.max(z.hi, ...g) - Math.min(z.lo, ...g) <= span + EPS && c.ids.some((id) => (adj.get(id) || []).some((e) => owner.get(e.to) === z));
          };
          const behind = leftovers(area).filter((c, k) => c.pop <= smallPop || (c.pop <= capPop * 0.35 && (k > 0 || z.pop + c.pop <= limit) && suits(c)));
          const need = behind.reduce((a, c) => a + c.pop, 0);
          z.limit = capPop;
          if (z.pop + need > limit + EPS && round < 12 && room < limit * 0.4) { room += (z.pop + need - limit) * 1.2 + 1; undo(z); continue; }
          behind.forEach((c) => {
            if (z.pop + c.pop <= capPop + EPS && suits(c)) c.ids.forEach((id) => take(z, byId.get(id), 0));
          });
          return z;
        }
      };
      const first = (area) => area.filter((n) => isJ(n) && !odd.has(n.id)).concat(area).reduce((a, n) => (ahead(n) < ahead(a) - EPS && (isJ(n) && !odd.has(n.id)) ? n : a));
      const sweep = (ids) => {
        const area = ids.map((id) => byId.get(id)), cuts = [];
        for (let rest = leftovers(area); rest.length && (rest[0].pop > smallPop || !cuts.length); rest = leftovers(area)) {
          const parts = rest.filter((c) => c.pop > smallPop || !cuts.length).map((c) => first(c.ids.map((id) => byId.get(id))));
          cuts.push(cutOne(area, parts.reduce((a, n) => (ahead(n) < ahead(a) ? n : a)), capPop));
        }
        // The last zone gets what is left. It shares its people evenly with a neighbour, so that it is not a tiny one; so does a
        // corner that was cut off on the way.
        const end = cuts[cuts.length - 1];
        for (const last of cuts.filter((z) => z === end || z.pop < capPop * 0.4).sort((a, b) => a.pop - b.pop)) {
          if (!cuts.includes(last)) continue;
          const touching = new Set();
          owner.forEach((z, id) => { if (z === last) (adj.get(id) || []).forEach((e) => touching.add(owner.get(e.to))); });
          for (const mate of cuts.slice().reverse()) {
            if (mate === last || !touching.has(mate) || mate.pop < last.pop * 1.25) continue;
            const was = new Map(), both = [];
            owner.forEach((z, id) => { if (z === mate || z === last) { was.set(id, [z, distOf.get(id)]); both.push(byId.get(id)); } });
            const half = (mate.pop + last.pop) / 2, wide = (z) => z.hi - z.lo, before = zones.slice();
            undo(mate); undo(last);
            const a = cutOne(both, first(both), half * 1.03), rest = leftovers(both);
            const b = rest.length === 1 && rest[0].pop <= capPop ? addZone([first(rest[0].ids.map((id) => byId.get(id)))]) : null;
            if (b) rest[0].ids.forEach((id) => { if (!owner.has(id)) take(b, byId.get(id), 0); });
            const limit = Math.max(dGl, wide(mate), wide(last)) + EPS;
            if (b && Math.min(a.pop, b.pop) > last.pop * 1.1 && wide(a) <= limit && wide(b) <= limit) { cuts.splice(cuts.indexOf(mate), 1, a); cuts.splice(cuts.indexOf(last), 1, b); break; }
            both.forEach((n) => { const w = was.get(n.id); owner.set(n.id, w[0]); distOf.set(n.id, w[1]); });
            zones.splice(0, zones.length, ...before);
          }
        }
      };

      let small = 0;
      for (let rest = leftovers(); rest.length; rest = leftovers()) {
        if (rest[0].pop > smallPop && !forcedCount) {
          if (oneSide) { sweep(rest[0].ids); continue; }
          const one = new Set([addZone([bestStart(rest[0].ids)])]);
          grow(one, dGl);
          grow(one, span);
          continue;
        }
        let joined = false;
        for (const part of rest) {
          const js = part.ids.map((id) => byId.get(id)).filter(isJ);
          const lo = Math.min(...js.map(glOf)), hi = Math.max(...js.map(glOf));
          const mld = part.ids.reduce((a, id) => a + (mldOf.get(id) || 0), 0);
          const near = new Set();
          part.ids.forEach((id) => (adj.get(id) || []).forEach((e) => { if (owner.has(e.to)) near.add(owner.get(e.to)); }));
          const dryIn = (z) => (z.level === null ? 0 : popSum(js.filter((n) => !odd.has(n.id) && glOf(n) > top(z.level, 0)).map((n) => n.id)));
          let best = null, bestS = Infinity;
          for (const slack of [1, OVERLOAD]) {
            near.forEach((z) => {
              if (!forcedCount && (z.pop + part.pop > capPop + EPS || z.mld + mld > z.capMld * slack + EPS)) return;
              let s = js.length ? Math.max(z.hi, hi) - Math.min(z.lo, lo) : 0;
              if (z.level !== null) {
                const dry = dryIn(z); // a neighbour that can reach them is better; many people need a tank that can
                if (!forcedCount && dry > 0 && z.dry + dry > smallPop) return;
                s = dry > 0 ? 1000 + dry : 0;
              }
              if (s < bestS) { bestS = s; best = z; }
            });
            if (best) break;
          }
          if (!best) continue;
          joined = true;
          best.dry += dryIn(best);
          const { lo: zLo, hi: zHi } = best; // the zone's own ground range stays as it was, so one odd pocket cannot pull in more
          part.ids.forEach((id) => take(best, byId.get(id), 0));
          best.lo = zLo;
          best.hi = zHi;
        }
        if (joined) continue;
        // Every neighbour is full: the pocket needs a zone of its own
        const one = addZone([bestStart(rest[0].ids)]);
        rest[0].ids.forEach((id) => { if (!owner.has(id)) take(one, byId.get(id), 0); });
        small++;
      }
      let misfit = 0; // people outside what their tank can serve; a built tank's low ground only needs a PRV
      owner.forEach((z, id) => {
        const n = byId.get(id);
        if (!isJ(n)) return;
        const low = z.water !== null ? glOf(n) < z.usual - maxP - EPS : glOf(n) < z.hi - span - EPS;
        const high = z.water !== null ? glOf(n) > top(z.water, 0) + EPS : glOf(n) > z.lo + span + EPS;
        if (!low && !high) return;
        pockets.set(id, low ? 'low' : 'high');
        if (z.water === null || (high && z.level !== null)) misfit += popOf.get(id) || 0;
      });
      return { owner, zones, pockets, starts, score: zones.length + small * 2 + misfit / capPop + 2 * unused(owner, zones).reduce((a, v) => a + v, 0) };
    };

    const FULL = 0.97; // a built tank with this share of its load counts as filled
    const loadOf = (z) => Math.max(z.pop / capPop, z.mld / z.capMld);
    // Everything each built tank could give the pressure to, were it alone
    const tooLow = new Set();
    const reach = campuses.map((roots) => {
      const level = builtWaterLevel(roots);
      if (level === null) return null;
      const floor = floorOf(roots, level), dist = new Map(roots.map((s) => [s.id, 0])), done = new Set();
      let ring = roots.map((s) => s.id);
      while (ring.length) { // shortest way by repeated rounds; the ways are short, so a few rounds are enough
        const next = new Set();
        ring.forEach((id) => (adj.get(id) || []).forEach((e) => {
          const n = byId.get(e.to), d = dist.get(id) + e.w;
          if (!n || d >= (dist.get(e.to) ?? Infinity) - EPS) return;
          if (isJ(n) && !odd.has(n.id) && (glOf(n) > top(level, d) + EPS || glOf(n) < floor - EPS)) return;
          dist.set(e.to, d);
          next.add(e.to);
        }));
        ring = Array.from(next);
      }
      dist.forEach((_, id) => { if (isJ(byId.get(id))) done.add(id); });
      const mld = Array.from(done).reduce((a, id) => a + (mldOf.get(id) || 0), 0), all = nodes.filter(isJ);
      const could = Math.min(1, capPop / Math.max(EPS, totalPop), capMldOf(roots) / Math.max(EPS, all.reduce((a, n) => a + (mldOf.get(n.id) || 0), 0)));
      if (popSum(Array.from(done)) >= 0.1 * could * totalPop && mld > 0) return done;
      tooLow.add(roots[0].id);
      return new Set(all.map((n) => n.id));
    });
    // For each built tank: the part of its load that it could take from new tanks and does not (0 = serves all it can)
    const unused = (owner, zones) => {
      const out = [];
      reach.forEach((ids, k) => {
        const z = ids && owner.get(campuses[k][0].id);
        if (!z) return;
        const room = FULL - loadOf(z);
        if (room <= 0) { out.push(0); return; }
        let pop = 0, mld = 0;
        ids.forEach((id) => { const o = owner.get(id); if (o && o.water === null) { pop += popOf.get(id) || 0; mld += mldOf.get(id) || 0; } });
        out.push(Math.min(room, Math.max(pop / capPop, mld / z.capMld)));
      });
      return out;
    };

    const attempt = (count) => {
      const extra = count - campuses.length, tanks = campuses.map((roots) => ({ roots, w: 1 }));
      if (extra <= 0) return share(tanks, 0);
      const spots = !campuses.length && extra === 1 ? [[bestStart(nodes.map((n) => n.id))]] : [extraSeeds(extra)];
      // Beside a built tank it matters on which side the new one stands, so that the rest stays in one piece
      if (extra === 1 && reach.some(Boolean)) extraSeeds(4).slice(1).forEach((n) => spots.push([n]));
      return spots.map((s) => share(tanks.concat(s.map((n) => ({ roots: [n], w: 1 }))), extra)).reduce((a, r) => (r.score < a.score - EPS ? r : a));
    };
    const share = (starts, extra) => {
      const isBuilt = starts.map((_, k) => Boolean(reach[k]));
      const builtFirst = isBuilt.some(Boolean) && !isBuilt.every(Boolean);
      if (starts.length < 2) return build(starts, true);
      // Share people between the starts before the limits are applied: new zones move to the middle of the area they draw,
      // and overloaded ones give up border streets. A tank never moves.
      let best = null, bestResult = null;
      const rounds = nodes.length > 15000 ? 12 : 30;
      for (let i = 0; i < rounds; i++) {
        if (builtFirst) { // judge every step by its real result: the rest should not fall apart into more zones than needed
          const r = build(starts, true);
          if (!bestResult || r.score < bestResult.score - EPS) bestResult = r;
        }
        const { owner, zones } = build(starts, false);
        const load = zones.map(loadOf), left = builtFirst ? unused(owner, zones) : [];
        const over = load.reduce((a, v) => a + Math.max(0, v - 1), 0) + left.reduce((a, v) => a + v, 0);
        if (zones.length === starts.length && (!best || over < best.over - EPS)) best = { over, starts };
        const settle = extra > 0 && (i === 0 || i === 1 || i === 6);
        if (over <= EPS && !settle) break;
        if (zones.length !== starts.length) break;
        if (i === 12 && best) { starts = best.starts; continue; } // finer steps from the best share so far
        if (settle) {
          const mid = new Map(zones.map((z) => [z, { x: 0, y: 0, w: 0 }]));
          owner.forEach((z, id) => { const n = byId.get(id), w = popOf.get(id) || 0, m = mid.get(z); m.x += n.x * w; m.y += n.y * w; m.w += w; });
          const near = new Map();
          owner.forEach((z, id) => {
            const n = byId.get(id), m = mid.get(z);
            if (!isJ(n) || !m.w) return;
            const d = Spatial.dist2D(n.x, n.y, m.x / m.w, m.y / m.w);
            if (!near.has(z) || d < near.get(z).d) near.set(z, { n, d });
          });
          starts = starts.map((st, k) => ({ roots: zones[k].hasTank || !near.has(zones[k]) ? st.roots : [near.get(zones[k]).n], w: 1 }));
          continue;
        }
        const mean = (list) => list.reduce((a, v) => a + v, 0) / list.length || 1;
        const avg = mean(builtFirst ? load.filter((_, k) => !isBuilt[k]) : load);
        const stepBack = 1 + (left.length ? mean(left) : 0) * 3;
        const push = load.map((v, k) => (!builtFirst ? v / avg : isBuilt[k] ? Math.max(1, v) : v / avg * stepBack));
        starts = starts.map((st, k) => ({ roots: st.roots, w: Math.max(0.1, Math.min(10, st.w * Math.pow(Math.max(0.1, push[k]), i < 12 ? 0.5 : 0.2))) }));
      }
      return bestResult || build((best || { starts }).starts, true);
    };

    if (forcedCount) return attempt(Math.max(1, forcedCount));
    const allAtOnce = () => {
      // Fewest zones first; a few more starting points are tried when that leaves pockets nobody has room for
      const mldTotal = nodes.reduce((a, n) => a + (mldOf.get(n.id) || 0), 0), popPerMld = mldTotal > 0 ? totalPop / mldTotal : Infinity;
      const servedByTanks = campuses.reduce((a, g, k) => a + Math.min(capPop, capMldOf(g) * OVERLOAD * popPerMld, reach[k] ? popSum(Array.from(reach[k])) : Infinity), 0);
      const first = Math.max(1, campuses.length + Math.ceil(Math.max(0, totalPop - servedByTanks) / capPop - EPS));
      let best = null;
      if (reach.some(Boolean) && first > campuses.length) best = attempt(campuses.length); // built tanks alone, then the rest
      for (let k = first; k < first + 4; k++) {
        const r = attempt(k);
        if (!best || r.score < best.score - EPS) best = r;
        if (best.score <= k + EPS) break;
      }
      return best;
    };
    if (oneSide) {
      // The zones of the tanks first, then the rest from one side: whichever side of the town leaves the fewest zones and pockets
      const tanks = campuses.map((roots) => ({ roots, w: 1 })), base = tanks.length ? share(tanks, 0) : null;
      if (base && base.zones.length <= tanks.length) return Object.assign(base, { way: 'tanks' });
      // A tank that is only planned may serve fewer people when that saves a zone; a built one is used as far as it goes
      const planned = (base ? base.starts : []).map((st) => !reach[campuses.findIndex((g) => g[0] === st.roots[0])]);
      const from = (planned.some(Boolean) ? [1, 0.85, 0.7] : [1]).map((part) => (base ? base.starts : []).map((st, k) => Object.assign({}, st, { share: planned[k] ? part : 1 })));
      const neat = (r) => r.score + 0.02 * r.zones.reduce((a, z) => a + Math.max(0, z.hi - z.lo), 0) / dGl;
      const side = from.flatMap((st) => SIDES.map((_, k) => build(st, true, k))).reduce((a, r) => (neat(r) < neat(a) - EPS ? r : a));
      side.way = 'side';
      if (side.score <= Math.ceil(totalPop / capPop - EPS) + EPS) return side;
      // Where the ground or the tanks cut the town up, zones that all grow at the same time may need fewer tanks
      const together = allAtOnce();
      return together.score < side.score - 0.9 ? Object.assign(together, { way: 'together' }) : side;
    }
    return allAtOnce();
  }

  /** Whole numbers in proportion to `parts` that add up to `total`: what is left over goes to the largest fractions. */
  function shareOut(parts, total) {
    const sum = parts.reduce((s, v) => s + v, 0);
    if (!(sum > 0)) return parts.map((_, i) => (i ? 0 : total));
    const exact = parts.map((v) => (v * total) / sum), out = exact.map(Math.floor);
    const order = exact.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let i = 0, left = total - out.reduce((s, v) => s + v, 0); i < left; i++) out[order[i % order.length][1]]++;
    return out;
  }

  /**
   * Full CPHEEO Table 2.7 Operational Zoning (OZ) + 1–4 Spanning-Tree DMA Partitioning
   * + Strict Barrier Separation + Strict <=50,000 Pop / <=10,000 HSC Auto-Splitting + OHT/CWR Sizing
   */
  function runWaterZoning(network, opts) {
    const o = opts || {};
    const allNodes = (network && network.nodes) || [];
    const allLinks = (network && network.links) || [];
    // Ignore stale Proposed (isSuggested) OHTs & their feeder connectors from any previous zoning run!
    const staleSuggestedIds = new Set(allNodes.filter((n) => n.isSuggested).map((n) => n.id));
    const nodes = staleSuggestedIds.size ? allNodes.filter((n) => !staleSuggestedIds.has(n.id)) : allNodes;
    const links = staleSuggestedIds.size ? allLinks.filter((l) => !staleSuggestedIds.has(l.from) && !staleSuggestedIds.has(l.to)) : allLinks;
    const junctions = nodes.filter((n) => n.type === 'junction');
    const sources = nodes.filter((n) => n.type !== 'junction');
    if (!junctions.length) return { ok: false, error: 'No junctions in network.' };

    const lpcd = Math.max(40, num(o.lpcd, 135));
    const lossPct = Math.max(0, num(o.lossPct, 10));
    const isHilly = o.terrain === 'hilly';
    const isGroundwater = o.sourceType === 'groundwater';
    const pph = Math.max(3, num(o.personsPerConn, 6));
    const maxElevSpread = Math.max(1, num(o.maxElevSpreadM, 5)); // CPHEEO 2024 Table 2.7 S.No. 18 (p. 84): 5m warning
    // CPHEEO 2024 Sec. 2.8.1.9 & Table 2.7 S.No. 20-21 (p. 28, 84-85): Plains <=50k/10k HSC & 500-3k/DMA; Hilly <=30k/6k HSC & 300-1.5k/DMA
    // User-configurable Max Pop / OZ (default 50,000 plain / 30,000 hilly) + Tolerance % (default 0%)
    const defaultOzCap = isHilly ? Math.min(30000, 6000 * pph) : Math.min(50000, 10000 * pph);
    const rawUserOzCap = Number.isFinite(Number(o.maxOzPop)) && Number(o.maxOzPop) > 0 ? Math.round(Number(o.maxOzPop)) : 0;
    const maxOzPop = (rawUserOzCap > 0 && !(isHilly && rawUserOzCap === 50000)) ? rawUserOzCap : defaultOzCap;
    const ozPopTolPct = Number.isFinite(Number(o.ozPopTolPct)) ? Math.max(0, Math.min(50, Number(o.ozPopTolPct))) : 0;
    const effMaxOzPop = Math.round(maxOzPop * (1 + ozPopTolPct / 100));
    const maxDmaHsc = isHilly ? 1500 : 3000;
    const minDmaPop = (isHilly ? 300 : 500) * pph;
    const minRes = num(o.minPressureM, 17);
    const fillHours = o.ohtFillHours || '5-12, 13-22';
    const gapWarnM = num(o.gapWarnM, 50);
    const storageShare = computeMassBalanceShare(fillHours, o.pattern24);

    const barriers = Array.isArray(network.barriers) ? network.barriers : [];
    const crossings = Array.isArray(network.crossings) ? network.crossings : [];
    const hasBarriers = barriers.length > 0;

    const segCrossesBarrier = (ax, ay, bx, by) => {
      if (!hasBarriers) return false;
      if (Layout && Layout.crossesBarrier) return Layout.crossesBarrier(barriers, crossings, ax, ay, bx, by);
      for (let i = 0; i < barriers.length; i++) {
        if (Spatial.polylineCrossesSeg(barriers[i].points, ax, ay, bx, by)) return true;
      }
      return false;
    };
    // Closed barrier loops (first & last point meet, or nearly meet) fully enclose an area: everything inside is ONE side,
    // even where a concave stretch of the loop blocks the straight line between two inside points.
    const closedLoops = barriers.filter((b) => {
      const p = b && b.points;
      if (!Array.isArray(p) || p.length < 4) return false;
      let per = 0;
      for (let i = 1; i < p.length; i++) per += Spatial.dist2D(p[i - 1].x, p[i - 1].y, p[i].x, p[i].y);
      return Spatial.dist2D(p[0].x, p[0].y, p[p.length - 1].x, p[p.length - 1].y) <= per * 0.05;
    });
    const openBarriers = closedLoops.length ? barriers.filter((b) => !closedLoops.includes(b)) : barriers;
    const segCrossesOpenBarrier = (ax, ay, bx, by) => {
      if (!openBarriers.length) return false;
      if (Layout && Layout.crossesBarrier) return Layout.crossesBarrier(openBarriers, crossings, ax, ay, bx, by);
      return openBarriers.some((b) => Spatial.polylineCrossesSeg(b.points, ax, ay, bx, by));
    };
    // Which closed loops contain these junctions, e.g. "0,2". '' = outside all loops; null = spans a loop (via a crossing).
    const loopSideOf = (juncs) => {
      const inside = [];
      for (let i = 0; i < closedLoops.length; i++) {
        const pts = closedLoops[i].points;
        const first = Spatial.pointInPolygon(juncs[0].x, juncs[0].y, pts);
        for (let k = 1; k < juncs.length; k++) {
          if (Spatial.pointInPolygon(juncs[k].x, juncs[k].y, pts) !== first) return null;
        }
        if (first) inside.push(i);
      }
      return inside.join(',');
    };
    const linkCrossesBarrier = (l, a, b) => {
      if (!hasBarriers) return false;
      const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
      for (let i = 1; i < pts.length; i++) {
        if (segCrossesBarrier(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y)) return true;
      }
      return false;
    };

    // 1. Barrier-filtered adjacency (checks full polyline vertices of every pipe!)
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    const barrierBlocked = [];
    const barrierBlockedEdges = [];
    const barrierBlockedSet = new Set();
    const barrierBorderNodes = new Set();
    links.forEach((l) => {
      if (l.status === 'closed') return;
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      if (linkCrossesBarrier(l, a, b)) {
        barrierBlocked.push(l.id);
        barrierBlockedEdges.push([a.id, b.id]);
        barrierBlockedSet.add(l.id);
        barrierBorderNodes.add(a.id);
        barrierBorderNodes.add(b.id);
        return;
      }
      const w = Math.max(1, num(l.length, 50));
      adj.get(a.id).push({ to: b.id, link: l, w });
      adj.get(b.id).push({ to: a.id, link: l, w });
    });

    // 2. Real Population & Consistent Nodal Demand Weights (NEVER inflated by dummy DXF 0.25 L/s defaults!)
    // loads: { junction: L/s } given out from the population for the zoning alone; without them the demands on the junctions count
    const loads = o.loads || null, loadOf = (j) => Math.max(0, num(loads ? loads[j.id] : j.demand, 0));
    let rawTotalLps = 0;
    for (let i = 0; i < junctions.length; i++) rawTotalLps += loadOf(junctions[i]);
    const rawTotalMld = rawTotalLps / MLD_TO_LPS;
    const explicitPop = Number.isFinite(Number(o.totalPop)) && Number(o.totalPop) > 0 ? Math.round(Number(o.totalPop)) : 0;
    const totalPop = explicitPop || Math.max(1, Math.round((rawTotalMld * 1e6) / lpcd));
    const cityPop = Math.max(totalPop, num(o.cityPop, 0)); // the entire city: its fire demand is shared out by population

    let effTotalMld;
    const demandGiven = Number.isFinite(Number(o.totalDemandMld)) && Number(o.totalDemandMld) > 0, fireInside = demandGiven && o.fireInside !== false;
    if (demandGiven) {
      effTotalMld = Number(o.totalDemandMld);
    } else if (explicitPop > 0) {
      const expectedMld = (totalPop * lpcd * (1 + lossPct / 100)) / 1e6;
      // Preserve allocated nodal demands if consistent with totalPop; otherwise derive cleanly from totalPop & LPCD!
      effTotalMld = (rawTotalMld > 0 && rawTotalMld >= expectedMld * 0.45 && rawTotalMld <= expectedMld * 2.5)
        ? rawTotalMld
        : expectedMld;
    } else {
      effTotalMld = rawTotalMld;
    }

    // Pipes and tube wells are not sized for the fire water: of the demand of a zone this part flows, the rest is only for the tank to hold
    const fireAllKld = fireInside ? getPart('Population', '../common/population.js').fireKld(cityPop) * totalPop / Math.max(1, cityPop) : 0;
    const flowPart = effTotalMld > 0 ? Math.max(0, 1 - fireAllKld / (effTotalMld * 1000)) : 1, flowLps = (id) => (nodeMld.get(id) || 0) * flowPart * MLD_TO_LPS;

    const useRawWeights = rawTotalLps > 1e-6;
    const totalWeight = useRawWeights ? rawTotalLps : junctions.length;
    const nodePop = new Map();
    const nodeMld = new Map();
    for (let i = 0; i < junctions.length; i++) {
      const j = junctions[i];
      const w = useRawWeights ? loadOf(j) : 1;
      const share = totalWeight > 0 ? (w / totalWeight) : (1 / junctions.length);
      nodePop.set(j.id, totalPop * share);
      nodeMld.set(j.id, effTotalMld * share);
    }

    let minAllGl = Infinity, maxAllGl = -Infinity;
    for (let i = 0; i < junctions.length; i++) {
      const g = num(junctions[i].elevation, 100);
      if (g < minAllGl) minAllGl = g;
      if (g > maxAllGl) maxAllGl = g;
    }
    const glSpread = Number(((maxAllGl - minAllGl) || 0).toFixed(2));
    const byPop = Math.ceil(Math.max(1, totalPop) / 50000);
    const byConn = Math.ceil(Math.max(1, totalPop / pph) / 10000);
    const userForcedK = Math.round(num(o.targetZones, 0));

    // Binary Min-Heap helper for fast O(E log V) multi-source Dijkstra (optional per-zone edge weight multipliers for pop-balanced partitioning)
    const runMultiDijkstra = (seedEntries, allowedSet, seedWeights, adjMap) => {
      const dist = new Map();
      const owner = new Map();
      const parent = new Map();
      const heap = [];
      const push = (item) => {
        heap.push(item);
        let i = heap.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (heap[p].d <= heap[i].d) break;
          const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
          i = p;
        }
      };
      const pop = () => {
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
      seedEntries.forEach((se) => {
        dist.set(se.node.id, 0);
        owner.set(se.node.id, se.zId);
        push({ id: se.node.id, d: 0, zId: se.zId });
      });
      while (heap.length) {
        const cur = pop();
        if (cur.d > (dist.get(cur.id) ?? Infinity)) continue;
        const edges = (adjMap || adj).get(cur.id);
        if (!edges) continue;
        for (let i = 0; i < edges.length; i++) {
          const e = edges[i];
          if (allowedSet && !allowedSet.has(e.to)) continue;
          const wMul = (seedWeights && seedWeights.get(cur.zId)) || 1;
          const nd = cur.d + e.w * wMul;
          if (nd < (dist.get(e.to) ?? Infinity)) {
            dist.set(e.to, nd);
            owner.set(e.to, cur.zId);
            parent.set(e.to, { parentId: cur.id, linkId: e.link.id });
            push({ id: e.to, d: nd, zId: cur.zId });
          }
        }
      }
      return { dist, owner, parent };
    };

    // CAD drawings often leave small gaps, so one barrier side can hold many disconnected pipe fragments.
    // Bridge them with virtual edges (used ONLY to share population between zones, never as real pipes) so that
    // balancing can move fragments between zones. Returns the real adjacency untouched if already connected.
    const bridgeFragments = (pNodes, allowedSet, gapPenalty) => {
      const fragOf = new Map();
      let nFrag = 0;
      pNodes.forEach((n) => {
        if (fragOf.has(n.id)) return;
        const f = nFrag++;
        const st = [n.id];
        fragOf.set(n.id, f);
        while (st.length) {
          const es = adj.get(st.pop()) || [];
          for (let i = 0; i < es.length; i++) {
            const v = es[i].to;
            if (allowedSet.has(v) && !fragOf.has(v)) { fragOf.set(v, f); st.push(v); }
          }
        }
      });
      if (nFrag <= 1) return { adjMap: adj, fragOf };

      const adjMap = new Map(pNodes.map((n) => [n.id, (adj.get(n.id) || []).slice()]));
      const addEdge = (a, b, d) => {
        const w = Math.max(1, d * 1.5) + cell * gapPenalty; // > 0 prefers real pipes over jumping a gap
        const link = { id: null };
        adjMap.get(a.id).push({ to: b.id, link, w });
        adjMap.get(b.id).push({ to: a.id, link, w });
      };
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      pNodes.forEach((n) => { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); });
      const cell = Math.max(1e-6, Math.sqrt(Math.max(1e-9, (x1 - x0) * (y1 - y0)) / pNodes.length) * 1.5, Math.max(x1 - x0, y1 - y0) / 400);
      const cols = Math.floor((x1 - x0) / cell) + 1, rows = Math.floor((y1 - y0) / cell) + 1;
      const grid = new Map();
      const cellOf = (n) => [Math.floor((n.x - x0) / cell), Math.floor((n.y - y0) / cell)];
      pNodes.forEach((n) => {
        const [cx, cy] = cellOf(n);
        const k = cy * cols + cx;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(n);
      });
      const uf = Array.from({ length: nFrag }, (_, i) => i);
      const find = (f) => { while (uf[f] !== f) { uf[f] = uf[uf[f]]; f = uf[f]; } return f; };
      const nearestForeign = (n, limit, blocked) => {
        const [cx, cy] = cellOf(n);
        const own = find(fragOf.get(n.id));
        let best = null, bestD = limit;
        for (let r = 0; r <= Math.max(cols, rows) && (r - 1) * cell < bestD; r++) {
          for (let gy = Math.max(0, cy - r); gy <= Math.min(rows - 1, cy + r); gy++) {
            const step = Math.abs(gy - cy) === r ? 1 : Math.max(1, 2 * r);
            for (let gx = cx - r; gx <= cx + r; gx += step) {
              if (gx < 0 || gx >= cols) continue;
              const arr = grid.get(gy * cols + gx);
              if (!arr) continue;
              for (let i = 0; i < arr.length; i++) {
                const m = arr[i];
                if (find(fragOf.get(m.id)) === own) continue;
                const d = Spatial.dist2D(n.x, n.y, m.x, m.y);
                if (d < bestD && !(blocked && blocked(n.x, n.y, m.x, m.y))) { bestD = d; best = m; }
              }
            }
          }
        }
        return best ? { a: n, b: best, d: bestD } : null;
      };
      // Short seam edges along every gap, so a zone boundary can sit anywhere along it
      pNodes.forEach((n) => {
        const e = nearestForeign(n, cell * 1.5, segCrossesBarrier);
        if (e) addEdge(e.a, e.b, e.d);
      });
      // Then join whatever is still apart by its shortest gap (Boruvka). Only if no clear line exists, ignore barriers:
      // these fragments were already established to be on the same side.
      adjMap.forEach((es, id) => es.forEach((e) => { uf[find(fragOf.get(id))] = find(fragOf.get(e.to)); }));
      for (const blocked of [segCrossesBarrier, null]) {
        for (;;) {
          const groups = new Map();
          pNodes.forEach((n) => {
            const g = find(fragOf.get(n.id));
            if (!groups.has(g)) groups.set(g, []);
            groups.get(g).push(n);
          });
          if (groups.size <= 1) return { adjMap, fragOf };
          const order = Array.from(groups.values()).sort((a, b) => a.length - b.length);
          let joined = false;
          for (let g = 0; g < order.length - 1; g++) {
            let best = null;
            for (let i = 0; i < order[g].length; i++) {
              const e = nearestForeign(order[g][i], best ? best.d : Infinity, blocked);
              if (e) best = e;
            }
            if (!best) continue;
            addEdge(best.a, best.b, best.d);
            uf[find(fragOf.get(best.a.id))] = find(fragOf.get(best.b.id));
            joined = true;
          }
          if (!joined) break;
        }
      }
      return { adjMap, fragOf };
    };

    const pickFarthestSeeds = (candJunctions, existingSources, targetCount) => {
      const picked = [];
      for (let i = 0; i < existingSources.length && picked.length < targetCount; i++) picked.push(existingSources[i]);
      if (!picked.length && candJunctions.length) picked.push(candJunctions[0]);
      while (picked.length < targetCount && candJunctions.length > picked.length) {
        let best = null, bestMinD = -1;
        const stride = Math.max(1, Math.floor(candJunctions.length / 1500));
        for (let i = 0; i < candJunctions.length; i += stride) {
          const u = candJunctions[i];
          let minD = Infinity;
          for (let s = 0; s < picked.length; s++) {
            const d = Spatial.dist2D(u.x, u.y, picked[s].x, picked[s].y);
            if (d < minD) minD = d;
          }
          if (minD > bestMinD) { bestMinD = minD; best = u; }
        }
        if (!best || bestMinD <= 1e-6) break;
        picked.push(best);
      }
      return picked;
    };

    // 3. Assign nodes to Operational Zones — either from manual edit map (customNodeZone) or full Auto-Zoning
    const nodeZone = new Map();
    const manualZoneSet = new Set();
    const manualEditZones = new Set(Array.isArray(o.manualEditZones) ? o.manualEditZones : []);
    const zoneRootNode = new Map();
    const isolatedByZone = new Map();
    const barrierSplitZones = new Set();
    const levelZones = new Set(); // zones cut along the ground levels
    const useElevBands = o.zoningMode === 'elevation';
    const bandWidthM = Math.max(2, num(o.glBandM, maxElevSpread));
    const nodeBand = new Map();
    let elevBandMeta = null;
    // Fixed-tank mode: ground spread that still fits minP..maxP
    const useTankMode = o.zoningMode === 'tank';
    const pressureSpanM = groundSpan(minRes, num(o.maxPressureM, 28), maxElevSpread);
    const growWays = new Set(); // 'side' | 'together' | 'tanks': how the fixed-tank mode came to its zones
    const pocketOf = new Map(); // junction -> 'low' | 'high': ground outside what its zone's tank can serve within the pressure range

    if (o.customNodeZone && typeof o.customNodeZone === 'object') {
      const customMap = o.customNodeZone instanceof Map ? o.customNodeZone : new Map(Object.entries(o.customNodeZone));
      const existingZoneNames = new Set();
      nodes.forEach((n) => {
        const z = customMap.get(n.id);
        if (z) { nodeZone.set(n.id, String(z)); existingZoneNames.add(String(z)); }
      });
      // Attach any unmapped node (e.g. newly added node) to its nearest mapped node on same barrier side
      const mappedNodes = nodes.filter((n) => nodeZone.has(n.id));
      const fallbackZ = existingZoneNames.values().next().value || 'OZ-1';
      nodes.forEach((n) => {
        if (nodeZone.has(n.id)) return;
        let bestZ = fallbackZ, bestD = Infinity;
        for (let i = 0; i < mappedNodes.length; i++) {
          const m = mappedNodes[i];
          const d = Spatial.dist2D(n.x, n.y, m.x, m.y);
          if (d < bestD && !segCrossesBarrier(n.x, n.y, m.x, m.y)) {
            bestD = d; bestZ = nodeZone.get(m.id);
          }
        }
        nodeZone.set(n.id, bestZ);
      });
    } else {
    // 3a. Manual Zone Loop polygons first
    const zonePolys = network.zonePolys || [];
    let nextOzNum = 0;
    zonePolys.forEach((zp) => {
      if (!Array.isArray(zp.points) || zp.points.length < 3) return;
      const zName = zp.name || `OZ-${++nextOzNum}`;
      let any = false;
      junctions.forEach((j) => {
        if (!nodeZone.has(j.id) && Spatial.pointInPolygon(j.x, j.y, zp.points)) {
          nodeZone.set(j.id, zName);
          any = true;
        }
      });
      if (any) {
        sources.forEach((s) => {
          if (!nodeZone.has(s.id) && Spatial.pointInPolygon(s.x, s.y, zp.points)) {
            nodeZone.set(s.id, zName);
          }
        });
        manualZoneSet.add(zName);
        if (zp.name) nextOzNum = Math.max(nextOzNum, manualZoneSet.size);
      }
    });

    // 3b. Decompose remaining nodes into STRICT Barrier-Isolated (and optionally GL Contour-Band!) Hydraulic Pieces!
    if (useElevBands && junctions.length >= 4) {
      const sortedGls = junctions.map((j) => num(j.elevation, 100)).sort((a, b) => a - b);
      const p01 = sortedGls[Math.floor(sortedGls.length * 0.01)];
      const p99 = sortedGls[Math.min(sortedGls.length - 1, Math.floor(sortedGls.length * 0.99))];
      const robustSpan = p99 - p01;
      if (robustSpan > bandWidthM * 0.9) {
        const nBands = Math.max(2, Math.min(8, Math.ceil(robustSpan / bandWidthM)));
        const effW = robustSpan / nBands;
        elevBandMeta = { nBands, p01, p99, effW };
        for (let i = 0; i < junctions.length; i++) {
          const g = num(junctions[i].elevation, 100);
          const b = Math.max(0, Math.min(nBands - 1, Math.floor((g - p01) / Math.max(0.1, effW))));
          nodeBand.set(junctions[i].id, b);
        }
        // Assign sources to their connected neighbor's band (or closest band)
        sources.forEach((s) => {
          const es = adj.get(s.id) || [];
          let b = 0;
          for (let i = 0; i < es.length; i++) {
            if (nodeBand.has(es[i].to)) { b = nodeBand.get(es[i].to); break; }
          }
          nodeBand.set(s.id, b);
        });
        // 4 passes of majority-neighbor smoothing over barrier-filtered adj (only within <=3m GL difference so steep drops stay in their true pressure band!)
        const smoothMaxDiffM = Math.min(3.0, bandWidthM * 0.6);
        for (let pass = 0; pass < 4; pass++) {
          const nextBand = new Map(nodeBand);
          for (let i = 0; i < junctions.length; i++) {
            const jn = junctions[i];
            const id = jn.id;
            const myGl = num(jn.elevation, 100);
            const es = adj.get(id);
            if (!es || !es.length) continue;
            const curB = nodeBand.get(id);
            if (es.length === 1) {
              const nbNode = nodeMap.get(es[0].to);
              const nb = nodeBand.get(es[0].to);
              if (nb != null && nb !== curB && nbNode && Math.abs(myGl - num(nbNode.elevation, myGl)) <= smoothMaxDiffM) {
                nextBand.set(id, nb);
              }
              continue;
            }
            const cnt = new Map();
            let bestB = curB, bestC = 0;
            for (let k = 0; k < es.length; k++) {
              const nbNode = nodeMap.get(es[k].to);
              const nb = nodeBand.get(es[k].to);
              if (nb == null || !nbNode || Math.abs(myGl - num(nbNode.elevation, myGl)) > smoothMaxDiffM) continue;
              const c = (cnt.get(nb) || 0) + 1;
              cnt.set(nb, c);
              if (c > bestC) { bestC = c; bestB = nb; }
            }
            if (bestB !== curB && (cnt.get(curB) || 0) === 0 && bestC >= 2) nextBand.set(id, bestB);
          }
          nextBand.forEach((v, k) => nodeBand.set(k, v));
        }
      }
    }

    const unassignedNodes = nodes.filter((n) => !nodeZone.has(n.id));
    const unassignedSet = new Set(unassignedNodes.map((n) => n.id));
    const visited = new Set();
    const rawComps = [];
    for (let i = 0; i < unassignedNodes.length; i++) {
      const start = unassignedNodes[i];
      if (visited.has(start.id)) continue;
      const compNodes = [];
      const compJuncs = [];
      const compSrcs = [];
      let compPop = 0;
      const stack = [start.id];
      visited.add(start.id);
      while (stack.length) {
        const uid = stack.pop();
        const un = nodeMap.get(uid);
        if (!un) continue;
        compNodes.push(un);
        if (un.type === 'junction') { compJuncs.push(un); compPop += (nodePop.get(uid) || 0); }
        else compSrcs.push(un);
        const edges = adj.get(uid);
        if (edges) {
          for (let e = 0; e < edges.length; e++) {
            const vid = edges[e].to;
            if (unassignedSet.has(vid) && !visited.has(vid)) {
              visited.add(vid);
              stack.push(vid);
            }
          }
        }
      }
      if (compJuncs.length > 0) {
        const samples = [];
        const step = Math.max(1, Math.floor(compJuncs.length / 28));
        for (let s = 0; s < compJuncs.length; s += step) samples.push(compJuncs[s]);
        let cMinGl = Infinity, cMaxGl = -Infinity, cSumX = 0, cSumY = 0;
        for (let s = 0; s < compJuncs.length; s++) {
          const g = num(compJuncs[s].elevation, 100);
          if (g < cMinGl) cMinGl = g;
          if (g > cMaxGl) cMaxGl = g;
          cSumX += compJuncs[s].x;
          cSumY += compJuncs[s].y;
        }
        rawComps.push({
          nodes: compNodes, junctions: compJuncs, majorJunctions: compJuncs.slice(), sources: compSrcs,
          pop: compPop, anchor: compJuncs[0], samples,
          cx: cSumX / compJuncs.length, cy: cSumY / compJuncs.length,
          minGl: cMinGl, maxGl: cMaxGl,
          isolatedCount: 0, barrierSeparated: false,
          loopSide: closedLoops.length ? loopSideOf(compJuncs) : ''
        });
      }
    }

    // Sort largest first; merge CAD-disconnected components that share the SAME barrier side!
    rawComps.sort((a, b) => b.junctions.length - a.junctions.length);
    const nodeToRawComp = new Map();
    for (let i = 0; i < rawComps.length; i++) {
      rawComps[i].compId = i;
      rawComps[i].compIds = new Set([i]);
      const ns = rawComps[i].nodes;
      for (let k = 0; k < ns.length; k++) nodeToRawComp.set(ns[k].id, i);
    }
    // Exact pipe-topology proof of barrier separation: if ANY barrier-cut pipe connects comp A <-> comp B,
    // they are strictly on OPPOSITE sides of a user barrier and must NEVER merge around the barrier's open tip!
    const barrierSepPairs = new Set();
    if (hasBarriers && barrierBlockedEdges.length) {
      for (let i = 0; i < barrierBlockedEdges.length; i++) {
        const ca = nodeToRawComp.get(barrierBlockedEdges[i][0]);
        const cb = nodeToRawComp.get(barrierBlockedEdges[i][1]);
        if (ca != null && cb != null && ca !== cb) {
          // A pipe that merely clips a corner of the closed loop holding BOTH ends does not separate them
          const na = nodeMap.get(barrierBlockedEdges[i][0]), nb = nodeMap.get(barrierBlockedEdges[i][1]);
          if (rawComps[ca].loopSide && rawComps[ca].loopSide === rawComps[cb].loopSide
            && !segCrossesOpenBarrier(na.x, na.y, nb.x, nb.y)) continue;
          barrierSepPairs.add(ca < cb ? `${ca}|${cb}` : `${cb}|${ca}`);
        }
      }
    }
    const isCompPairBarrierSeparated = (compId, pieceCompIds) => {
      if (!barrierSepPairs.size) return false;
      for (const pid of pieceCompIds) {
        const k = compId < pid ? `${compId}|${pid}` : `${pid}|${compId}`;
        if (barrierSepPairs.has(k)) return true;
      }
      return false;
    };

    // Separate pipe networks stay separate zones when sources exist: a tank cannot feed pipes it is not joined to.
    // (Small sourceless fragments are CAD gaps and still merge; so does a stray tank stub of a few nodes.)
    // Tankless networks lying near each other, directly or through others in between, form one group (~500 m grid).
    const nearGroup = rawComps.map((_, i) => i);
    const groupRoot = (i) => { while (nearGroup[i] !== i) { nearGroup[i] = nearGroup[nearGroup[i]]; i = nearGroup[i]; } return i; };
    const cellOwner = new Map();
    rawComps.forEach((c, i) => {
      if (c.sources.length) return;
      c.junctions.forEach((j) => {
        const gx = Math.floor(j.x / 500), gy = Math.floor(j.y / 500);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const o = cellOwner.get((gx + dx) + '|' + (gy + dy));
          if (o != null) nearGroup[groupRoot(i)] = groupRoot(o);
        }
        cellOwner.set(gx + '|' + gy, i);
      });
    });
    const isStub = (c) => c.junctions.length <= 10 && c.pop < 1200;
    const areSeparateNetworks = (a, b) => {
      if ((userForcedK > 0 && !useTankMode) || isStub(a) || isStub(b)) return false;
      if (a.sources.length && b.sources.length) return true;
      if (!a.sources.length && !b.sources.length) {
        // Neither has a tank: a short break is a CAD gap, but two sizeable networks far apart each need their own tank
        if (Math.min(a.pop, b.pop) < effMaxOzPop * 0.1) return false;
        return groupRoot(a.compId) !== groupRoot(b.compId);
      }
      return (a.sources.length ? b : a).pop >= effMaxOzPop * 0.1;
    };
    const pieces = [];
    const findNearestSameSidePiece = (comp) => {
      let bestP = null, bestScore = Infinity;
      const cSamps = comp.samples.length > 8
        ? comp.samples.filter((_, idx) => idx % Math.ceil(comp.samples.length / 8) === 0)
        : comp.samples;
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        if (hasBarriers && isCompPairBarrierSeparated(comp.compId, p.compIds)) continue;
        if (areSeparateNetworks(comp, p)) continue;
        if (comp.loopSide != null && p.loopSide != null && comp.loopSide !== p.loopSide) continue;
        // Both inside the same closed barrier loop -> same side; only OTHER (open) barriers may still separate them
        const sameLoop = Boolean(comp.loopSide) && comp.loopSide === p.loopSide;
        const blocked = sameLoop ? segCrossesOpenBarrier : segCrossesBarrier;
        // Test unobstructed line-of-sight across multiple sample pairs (handles curved Ring Roads & L-shaped highways cleanly!)
        let minClearD = Infinity;
        let minAnyD = Infinity;
        for (let a = 0; a < cSamps.length; a++) {
          const ca = cSamps[a];
          for (let k = 0; k < p.samples.length; k++) {
            const pk = p.samples[k];
            const d = Spatial.dist2D(ca.x, ca.y, pk.x, pk.y);
            if (d < minAnyD) minAnyD = d;
            if (d < minClearD && !blocked(ca.x, ca.y, pk.x, pk.y)) {
              minClearD = d;
            }
          }
        }
        if (!Number.isFinite(minClearD)) continue;
        // Reject sneaking around the finite tip of a barrier when the closest approach or centroid line crosses a barrier!
        if (hasBarriers) {
          if (minAnyD < minClearD * 0.72) continue;
          if (blocked(comp.cx, comp.cy, p.cx, p.cy) && minClearD > 200) continue;
        }
        if (minClearD < bestScore) { bestScore = minClearD; bestP = p; }
      }
      return bestP;
    };
    const mergeIntoPiece = (targetP, c) => {
      const n1 = targetP.junctions.length || 1;
      const n2 = c.junctions.length || 1;
      targetP.cx = (targetP.cx * n1 + c.cx * n2) / (n1 + n2);
      targetP.cy = (targetP.cy * n1 + c.cy * n2) / (n1 + n2);
      if (c.compIds) c.compIds.forEach((cid) => targetP.compIds.add(cid));
      for (let k = 0; k < c.nodes.length; k++) targetP.nodes.push(c.nodes[k]);
      for (let k = 0; k < c.junctions.length; k++) targetP.junctions.push(c.junctions[k]);
      // The tank of a stray stub feeds nobody here, so it must not claim a zone of its own
      if (!isStub(c) || isStub(targetP)) for (let k = 0; k < c.sources.length; k++) targetP.sources.push(c.sources[k]);
      targetP.pop += c.pop;
      targetP.isolatedCount += c.junctions.length;
      if (c.minGl < targetP.minGl) targetP.minGl = c.minGl;
      if (c.maxGl > targetP.maxGl) targetP.maxGl = c.maxGl;
      if (targetP.samples.length < 48) targetP.samples.push(c.anchor);
      if (c.junctions.length >= Math.max(25, Math.floor(targetP.junctions.length * 0.03))) {
        for (let k = 0; k < c.junctions.length; k++) targetP.majorJunctions.push(c.junctions[k]);
      }
    };

    for (let i = 0; i < rawComps.length; i++) {
      const c = rawComps[i];
      if (!pieces.length) {
        pieces.push(c);
        continue;
      }
      // Merge ALL same-barrier-side CAD fragments into one hydraulic region (so CAD gaps never explode OZ count!)
      const sameSide = findNearestSameSidePiece(c);
      if (sameSide) {
        mergeIntoPiece(sameSide, c);
      } else {
        if (hasBarriers) c.barrierSeparated = true;
        pieces.push(c);
      }
    }
    // Absorb tiny 1-10 node stray highway-shoulder/median slivers trapped right on a barrier line (< 1,000 pop & <= 80m from a real piece)
    // so WaterLite NEVER creates useless standalone 50 KL OHTs for 2 stray dead-end junctions!
    if (pieces.length > 1) {
      const majorPieces = pieces.filter((p) => p.sources.length > 0 || p.junctions.length > 10 || p.pop >= Math.min(1200, maxOzPop * 0.03));
      if (majorPieces.length > 0 && majorPieces.length < pieces.length) {
        const survivors = majorPieces.slice();
        for (let i = 0; i < pieces.length; i++) {
          const c = pieces[i];
          if (majorPieces.includes(c)) continue;
          let bestSame = null, bestSameD = Infinity;
          let bestAny = null, bestAnyD = Infinity;
          for (let m = 0; m < majorPieces.length; m++) {
            const mp = majorPieces[m];
            const pool = mp.junctions;
            for (let k = 0; k < pool.length; k++) {
              const d = Spatial.dist2D(c.anchor.x, c.anchor.y, pool[k].x, pool[k].y);
              if (d < bestAnyD) { bestAnyD = d; bestAny = mp; }
              if (d < bestSameD && !segCrossesBarrier(c.anchor.x, c.anchor.y, pool[k].x, pool[k].y)) {
                bestSameD = d; bestSame = mp;
              }
            }
          }
          if (bestSame) {
            mergeIntoPiece(bestSame, c);
          } else if (bestAny && bestAnyD <= 120 && c.junctions.length <= 10 && c.pop < 1200) {
            mergeIntoPiece(bestAny, c);
          } else {
            survivors.push(c);
          }
        }
        pieces.length = 0;
        for (let i = 0; i < survivors.length; i++) pieces.push(survivors[i]);
      }
    }
    if (pieces.length > 1 && hasBarriers) {
      pieces.forEach((p) => {
        if (!p.barrierSeparated && p.nodes.some((n) => barrierBorderNodes.has(n.id))) p.barrierSeparated = true;
      });
    }

    // Contour / GL Band mode: cut each piece along the ground levels. A zone is closed off by boundary valves, so it has to be
    // one connected part of the pipes: level areas grow together over their pipes, never across the pipes of another zone.
    if (elevBandMeta) {
      const BIN = 0.25, bins = new Map(junctions.map((j) => [j.id, Math.floor(num(j.elevation, 100) / BIN)]));
      const minZonePop = effMaxOzPop * 0.1;
      // Ground between the lowest and the highest 1 % of the junctions of one area, or of two together
      const spreadOf = (a, b) => {
        const lo = Math.min(a.lo, b ? b.lo : a.lo), hi = Math.max(a.hi, b ? b.hi : a.hi), n = a.count + (b ? b.count : 0), skip = Math.floor(n * 0.01);
        const at = (k) => (a.hist.get(k) || 0) + (b ? b.hist.get(k) || 0 : 0);
        let i = lo, k = hi;
        for (let left = skip; i < hi && left - at(i) >= 0; i++) left -= at(i);
        for (let left = skip; k > i && left - at(k) >= 0; k--) left -= at(k);
        return (k - i) * BIN;
      };
      const cutByLevel = (piece) => {
        const { adjMap, fragOf } = bridgeFragments(piece.nodes, new Set(piece.nodes.map((n) => n.id)), 4);
        // Connected areas of one band each
        const areaOf = new Map(), areas = [];
        piece.nodes.forEach((n) => {
          if (areaOf.has(n.id)) return;
          const a = { nodes: [], sources: 0, pop: 0, count: 0, hist: new Map(), lo: Infinity, hi: -Infinity, next: new Set(), gone: false }, st = [n.id];
          areaOf.set(n.id, a);
          areas.push(a);
          while (st.length) {
            const id = st.pop(), node = nodeMap.get(id);
            a.nodes.push(node);
            if (node.type === 'junction') {
              const b = bins.get(id);
              a.count++; a.pop += nodePop.get(id) || 0; a.hist.set(b, (a.hist.get(b) || 0) + 1); a.lo = Math.min(a.lo, b); a.hi = Math.max(a.hi, b);
            } else a.sources++;
            (adjMap.get(id) || []).forEach((e) => { if (!areaOf.has(e.to) && bins.size && nodeBand.get(e.to) === nodeBand.get(id)) { areaOf.set(e.to, a); st.push(e.to); } });
          }
        });
        if (areas.length < 2) return [piece];
        piece.nodes.forEach((n) => (adjMap.get(n.id) || []).forEach((e) => {
          const a = areaOf.get(n.id), b = areaOf.get(e.to);
          if (b && a !== b) { a.next.add(b); b.next.add(a); }
        }));
        // Where the drawing has gaps no pipe says who is whose neighbour: areas of different fragments are, when they lie no
        // further apart than the smaller of the two fragments is wide
        const boxOf = (ns) => ns.reduce((b, n) => [Math.min(b[0], n.x), Math.min(b[1], n.y), Math.max(b[2], n.x), Math.max(b[3], n.y)], [Infinity, Infinity, -Infinity, -Infinity]);
        const fragNodes = new Map();
        piece.nodes.forEach((n) => { const f = fragOf.get(n.id); if (!fragNodes.has(f)) fragNodes.set(f, []); fragNodes.get(f).push(n); });
        if (fragNodes.size > 1 && areas.length <= 1500) {
          const wide = new Map(Array.from(fragNodes, ([f, ns]) => { const b = boxOf(ns); return [f, Math.hypot(b[2] - b[0], b[3] - b[1])]; }));
          areas.forEach((a) => { a.box = boxOf(a.nodes); a.frag = fragOf.get(a.nodes[0].id); });
          areas.forEach((a, i) => {
            for (let k = i + 1; k < areas.length; k++) {
              const b = areas[k];
              if (a.frag === b.frag) continue;
              const dx = Math.max(0, a.box[0] - b.box[2], b.box[0] - a.box[2]), dy = Math.max(0, a.box[1] - b.box[3], b.box[1] - a.box[3]);
              if (Math.hypot(dx, dy) <= Math.min(wide.get(a.frag), wide.get(b.frag))) { a.next.add(b); b.next.add(a); }
            }
          });
        }
        const join = (a, b) => { // b goes into a
          b.gone = true;
          for (const n of b.nodes) a.nodes.push(n);
          b.hist.forEach((v, k) => a.hist.set(k, (a.hist.get(k) || 0) + v));
          a.sources += b.sources; a.pop += b.pop; a.count += b.count; a.lo = Math.min(a.lo, b.lo); a.hi = Math.max(a.hi, b.hi);
          b.next.forEach((x) => { x.next.delete(b); if (x !== a) { x.next.add(a); a.next.add(x); } });
        };
        // An area with too few people for a tank of its own goes to the neighbour it fits best, the smallest first
        const small = areas.filter((a) => a.pop < minZonePop).sort((a, b) => a.pop - b.pop);
        for (let i = 0; i < small.length; i++) {
          const a = small[i];
          if (a.gone || a.pop >= minZonePop || !a.next.size) continue;
          let best = null, bestSpread = Infinity;
          a.next.forEach((b) => { const s = spreadOf(a, b); if (s < bestSpread || (s === bestSpread && b.pop > best.pop)) { best = b; bestSpread = s; } });
          if (best.pop > a.pop) join(best, a);
          else { join(a, best); if (a.pop < minZonePop) small.push(a); }
        }
        // Neighbours need no boundary between them when they stay level together, or no less level than one of them is alone
        // (on uneven ground a boundary there would only cost another tank), within the people limit
        let live = areas.filter((a) => !a.gone);
        const alone = new Map();
        for (;;) {
          let pa = null, pb = null, best = Infinity;
          live.forEach((a) => { if (!alone.has(a)) alone.set(a, spreadOf(a)); });
          live.forEach((a) => a.next.forEach((b) => {
            if (a.pop + b.pop > effMaxOzPop || (a.sources && b.sources)) return;
            const s = spreadOf(a, b);
            if (s < best && s <= Math.max(bandWidthM, alone.get(a), alone.get(b)) + BIN) { best = s; pa = a; pb = b; }
          }));
          if (!pa) break;
          join(pa, pb);
          alone.delete(pa);
          live = live.filter((a) => !a.gone);
        }
        if (live.length < 2) return [piece];
        return live.filter((a) => a.count).map((a) => {
          const js = a.nodes.filter((n) => n.type === 'junction');
          return Object.assign({}, piece, {
            nodes: a.nodes, junctions: js, majorJunctions: js.slice(), sources: a.nodes.filter((n) => n.type !== 'junction' && piece.sources.includes(n)), pop: a.pop, anchor: js[0],
            cx: js.reduce((s, j) => s + j.x, 0) / js.length, cy: js.reduce((s, j) => s + j.y, 0) / js.length, isolatedCount: 0, byLevel: true
          });
        });
      };
      const cut = pieces.flatMap(cutByLevel);
      pieces.length = 0;
      cut.forEach((p) => pieces.push(p));
    }

    // 3c. Partition each barrier/contour-isolated piece independently & strictly enforce CPHEEO <=50k pop / <=10k HSC!
    const pieceKTargets = new Array(pieces.length).fill(1);
    if (userForcedK > 0) {
      const availK = Math.max(pieces.length, userForcedK - manualZoneSet.size);
      let rem = availK - pieces.length;
      const totPiecePop = pieces.reduce((s, p) => s + Math.max(1, p.pop), 0) || 1;
      for (let i = 0; i < pieces.length && rem > 0; i++) {
        const extra = Math.min(rem, Math.floor((availK - pieces.length) * (pieces[i].pop / totPiecePop)));
        pieceKTargets[i] += extra;
        rem -= extra;
      }
      while (rem > 0) {
        let bestIdx = 0, bestLoad = -1;
        for (let i = 0; i < pieces.length; i++) {
          const ld = pieces[i].pop / pieceKTargets[i];
          if (ld > bestLoad) { bestLoad = ld; bestIdx = i; }
        }
        pieceKTargets[bestIdx]++;
        rem--;
      }
    } else {
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const byPopP = Math.ceil(Math.max(1, p.pop) / effMaxOzPop);
        pieceKTargets[i] = Math.max(1, Math.min(80, Math.max(p.sources.length || 1, byPopP)));
      }
    }

    const allocOzId = () => `OZ-${++nextOzNum}`;

    for (let pi = 0; pi < pieces.length; pi++) {
      const piece = pieces[pi];
      const allowed = new Set(piece.nodes.map((n) => n.id));
      const kP = Math.min(piece.junctions.length, pieceKTargets[pi]);
      const seedPool = (piece.majorJunctions && piece.majorJunctions.length >= kP) ? piece.majorJunctions : piece.junctions;
      if (useTankMode) {
        const { adjMap, fragOf } = bridgeFragments(piece.nodes, allowed, 4);
        const grown = growTankZones({
          nodes: piece.nodes, adj: adjMap, sources: piece.sources, popOf: nodePop, mldOf: nodeMld,
          extraSeeds: (k) => pickFarthestSeeds(seedPool, piece.sources, piece.sources.length + k).slice(piece.sources.length),
          capPop: effMaxOzPop, dGl: maxElevSpread, span: pressureSpanM, smallPop: effMaxOzPop * 0.1,
          // Same capacity rule as the other modes: a tank marked Existing with its KL serves no more than its storage allows
          capMldOf: (roots) => {
            const kl = roots.reduce((a, s) => a + (s.isExisting === true ? num(s.ohtCapKl, 0) : 0), 0);
            return kl > 0 ? kl / Math.max(0.33, storageShare) / 1000 : Infinity;
          },
          forcedCount: userForcedK > 0 ? kP : 0, minP: minRes, maxP: Math.max(minRes + 4, num(o.maxPressureM, 28)), oneSide: o.oneSide !== false
        });
        if (grown.way) growWays.add(grown.way);
        const idOf = new Map(grown.zones.map((z) => [z, allocOzId()]));
        const rootFrags = new Set(grown.zones.map((z) => fragOf.get(z.root.id)));
        idOf.forEach((zId, z) => {
          zoneRootNode.set(zId, z.root.id);
          if (piece.barrierSeparated) barrierSplitZones.add(zId);
        });
        grown.owner.forEach((z, id) => {
          const zId = idOf.get(z);
          nodeZone.set(id, zId);
          if (!rootFrags.has(fragOf.get(id)) && nodeMap.get(id).type === 'junction') isolatedByZone.set(zId, (isolatedByZone.get(zId) || 0) + 1);
        });
        grown.pockets.forEach((side, id) => pocketOf.set(id, side));
        continue;
      }
      const seeds = pickFarthestSeeds(seedPool, piece.sources, kP);
      const pieceSourceIds = new Set(piece.sources.map((s) => s.id));
      const hasCappedExistEsr = piece.sources.some((s) => s.isExisting === true && num(s.ohtCapKl, 0) > 0);
      const seedEntries = seeds.map((s) => {
        const zId = allocOzId();
        zoneRootNode.set(zId, s.id);
        if (piece.barrierSeparated) barrierSplitZones.add(zId);
        if (piece.byLevel) levelZones.add(zId);
        return { node: s, zId };
      });

      let { adjMap: pAdj, fragOf } = bridgeFragments(piece.nodes, allowed, 4);

      const evalPiecePartition = (curSeeds, weights) => {
        const dRes = runMultiDijkstra(curSeeds, allowed, weights, pAdj);
        const locOwner = new Map(dRes.owner);
        const locIso = [];
        const seededFrags = new Set(curSeeds.map((se) => fragOf.get(se.node.id)));
        for (let k = 0; k < piece.nodes.length; k++) {
          const nd = piece.nodes[k];
          if (!locOwner.has(nd.id)) {
            let bestSe = curSeeds[0], bestD = Infinity;
            for (let s = 0; s < curSeeds.length; s++) {
              const se = curSeeds[s];
              const d = Spatial.dist2D(nd.x, nd.y, se.node.x, se.node.y);
              if (d < bestD && !segCrossesBarrier(nd.x, nd.y, se.node.x, se.node.y)) {
                bestD = d; bestSe = se;
              }
            }
            if (bestSe) {
              locOwner.set(nd.id, bestSe.zId);
            }
          }
          if (nd.type === 'junction' && !seededFrags.has(fragOf.get(nd.id))) locIso.push(locOwner.get(nd.id));
        }
        const zPop = new Map();
        const zCnt = new Map();
        curSeeds.forEach((se) => { zPop.set(se.zId, 0); zCnt.set(se.zId, 0); });
        for (let k = 0; k < piece.junctions.length; k++) {
          const j = piece.junctions[k];
          const zId = locOwner.get(j.id);
          if (!zId) continue;
          zPop.set(zId, (zPop.get(zId) || 0) + (nodePop.get(j.id) || 0));
          zCnt.set(zId, (zCnt.get(zId) || 0) + 1);
        }
        let maxPop = 0, minPop = Infinity, minCnt = Infinity;
        zPop.forEach((pv, zId) => {
          if (pv > maxPop) maxPop = pv;
          if (pv < minPop) minPop = pv;
          const c = zCnt.get(zId) || 0;
          if (c < minCnt) minCnt = c;
        });
        if (!Number.isFinite(minPop)) minPop = 0;
        if (!Number.isFinite(minCnt)) minCnt = 0;
        const maxOverflow = Math.max(0, maxPop - effMaxOzPop);
        const spread = maxPop - minPop;
        return { owner: locOwner, iso: locIso, zPop, zCnt, maxPop, minPop, minCnt, maxOverflow, spread, seeds: curSeeds.map((se) => ({ node: se.node, zId: se.zId })) };
      };

      const targetP = piece.pop / Math.max(1, kP);
      const solvePartition = (seedEntries) => {
      let bestPart = evalPiecePartition(seedEntries, null);

      // Population-Balanced Weighted Multi-Source Dijkstra:
      // Prevents uneven geometric corner seeds from pushing one zone > 50,000 and triggering an unnecessary extra OHT split
      // when the sector population fits comfortably inside kP * maxOzPop (e.g. 123,759 <= 3 * 50,000)!
      if (kP >= 2 && !hasCappedExistEsr && (bestPart.maxOverflow > 0.5 || bestPart.spread > targetP * 0.35)) {
        let curSeeds = seedEntries.map((se) => ({ node: se.node, zId: se.zId }));
        let weights = new Map(curSeeds.map((se) => [se.zId, 1.0]));
        let curPart = bestPart;
        const maxIters = bestPart.maxOverflow > 0.5 ? 14 : 6;
        let recentered = false;

        for (let iter = 1; iter <= maxIters; iter++) {
          if (bestPart.maxOverflow <= 0.5 && bestPart.spread <= targetP * 0.22) break;

          // If still overflowing halfway through, recenter non-source seeds to their zone's pop-weighted medoid junction
          if (!recentered && iter === 7 && bestPart.maxOverflow > 0.5) {
            recentered = true;
            const byZ = new Map();
            for (let k = 0; k < piece.junctions.length; k++) {
              const j = piece.junctions[k];
              const zId = bestPart.owner.get(j.id);
              if (!zId) continue;
              let arr = byZ.get(zId);
              if (!arr) { arr = []; byZ.set(zId, arr); }
              arr.push(j);
            }
            curSeeds = bestPart.seeds.map((se) => {
              if (pieceSourceIds.has(se.node.id)) return se;
              const arr = byZ.get(se.zId);
              if (!arr || arr.length < 3) return se;
              let sx = 0, sy = 0, sw = 0;
              for (let k = 0; k < arr.length; k++) {
                const w = Math.max(1, nodePop.get(arr[k].id) || 1);
                sx += arr[k].x * w; sy += arr[k].y * w; sw += w;
              }
              const cx = sx / sw, cy = sy / sw;
              let bestN = arr[0], bestD = Infinity;
              for (let k = 0; k < arr.length; k++) {
                const d = Spatial.dist2D(arr[k].x, arr[k].y, cx, cy);
                if (d < bestD) { bestD = d; bestN = arr[k]; }
              }
              return { node: bestN, zId: se.zId };
            });
            weights = new Map(curSeeds.map((se) => [se.zId, 1.0]));
            curPart = evalPiecePartition(curSeeds, weights);
          } else {
            const exp = iter <= 4 ? 0.65 : 0.45;
            let logSum = 0;
            const rawW = new Map();
            curSeeds.forEach((se) => {
              const prevW = weights.get(se.zId) || 1.0;
              const ratio = Math.max(0.15, (curPart.zPop.get(se.zId) || 1) / Math.max(1, targetP));
              const nw = Math.max(0.12, Math.min(8.5, prevW * Math.pow(ratio, exp)));
              rawW.set(se.zId, nw);
              logSum += Math.log(nw);
            });
            const geomMean = Math.exp(logSum / Math.max(1, curSeeds.length)) || 1.0;
            weights = new Map();
            rawW.forEach((v, zId) => weights.set(zId, Math.max(0.12, Math.min(8.5, v / geomMean))));
            curPart = evalPiecePartition(curSeeds, weights);
          }

          if (curPart.minCnt >= 1) {
            const betterOverflow = curPart.maxOverflow + 0.5 < bestPart.maxOverflow;
            const sameOverflow = Math.abs(curPart.maxOverflow - bestPart.maxOverflow) <= 0.5;
            if (betterOverflow || (sameOverflow && curPart.spread < bestPart.spread)) {
              bestPart = curPart;
            }
          }
        }

        // Connected Boundary Transfer Polish:
        // If total piece pop fits inside kP * effMaxOzPop (e.g. 152,558 <= 3 * 52,500) yet discrete pipe weights left
        // a small residual overflow (e.g. 53,229 vs 52,500), smoothly shift contiguous boundary junctions across shared
        // pipe edges into neighboring under-capacity zones (preserving 100% pipe connectivity & zero barrier crossings!).
        if (bestPart.maxOverflow > 0.5 && piece.pop <= kP * effMaxOzPop + 0.5) {
          const seedIdSet = new Set(bestPart.seeds.map((se) => se.node.id));
          const seedByZ = new Map(bestPart.seeds.map((se) => [se.zId, se.node]));
          const bOwner = new Map(bestPart.owner);
          const bPop = new Map(bestPart.zPop);
          const bCnt = new Map(bestPart.zCnt);
          const collectContiguousTransfer = (jId, zId, hiSeedId) => {
            const es = pAdj.get(jId) || [];
            const sameNbs = [];
            for (let i = 0; i < es.length; i++) {
              const nb = es[i].to;
              if (allowed.has(nb) && bOwner.get(nb) === zId) sameNbs.push(nb);
            }
            if (sameNbs.length <= 1) return [jId];
            // Inspect each same-zone neighbor branch when jId is removed; keep the main body (reaching hiSeed or >40 nodes)
            // and allow moving any small dead-end side-branches together with jId so BOTH zones stay 100% contiguous!
            const visitedGlob = new Set([jId]);
            const smallBranches = [];
            let mainFound = 0;
            for (let b = 0; b < sameNbs.length; b++) {
              const startNb = sameNbs[b];
              if (visitedGlob.has(startNb)) continue;
              const comp = [];
              const q = [startNb];
              visitedGlob.add(startNb);
              let isMain = (startNb === hiSeedId);
              let qi = 0;
              while (qi < q.length) {
                const u = q[qi++];
                comp.push(u);
                if (comp.length > 45 || u === hiSeedId) { isMain = true; break; }
                const ues = pAdj.get(u);
                if (!ues) continue;
                for (let i = 0; i < ues.length; i++) {
                  const v = ues[i].to;
                  if (visitedGlob.has(v) || !allowed.has(v) || bOwner.get(v) !== zId) continue;
                  visitedGlob.add(v);
                  if (v === hiSeedId) { isMain = true; break; }
                  q.push(v);
                }
                if (isMain) break;
              }
              if (isMain) mainFound++;
              else smallBranches.push(comp);
            }
            if (mainFound > 1) return null; // True global cut-vertex splitting 2 large halves -> reject!
            const out = [jId];
            for (let s = 0; s < smallBranches.length; s++) {
              for (let m = 0; m < smallBranches[s].length; m++) out.push(smallBranches[s][m]);
            }
            return out;
          };

          for (let step = 0; step < 300; step++) {
            let hiZ = null, hiPop = effMaxOzPop;
            bPop.forEach((pv, zId) => {
              if (pv > hiPop + 0.5 && (bCnt.get(zId) || 0) > 2) { hiPop = pv; hiZ = zId; }
            });
            if (!hiZ) break;
            const hiSeed = seedByZ.get(hiZ);
            const hiSeedId = hiSeed ? hiSeed.id : null;
            let bestMove = null, bestScore = Infinity;
            for (let k = 0; k < piece.junctions.length; k++) {
              const j = piece.junctions[k];
              if (bOwner.get(j.id) !== hiZ || seedIdSet.has(j.id)) continue;
              const es = pAdj.get(j.id);
              if (!es || !es.length) continue;
              const nbZones = new Set();
              for (let e = 0; e < es.length; e++) {
                const toZ = bOwner.get(es[e].to);
                if (toZ && toZ !== hiZ && bPop.has(toZ)) nbZones.add(toZ);
              }
              if (!nbZones.size) continue;
              const groupIds = collectContiguousTransfer(j.id, hiZ, hiSeedId);
              if (!groupIds || groupIds.some((id) => seedIdSet.has(id))) continue;
              let grpPop = 0, grpJuncCnt = 0;
              for (let g = 0; g < groupIds.length; g++) {
                const gn = nodeMap.get(groupIds[g]);
                if (gn && gn.type === 'junction') { grpPop += (nodePop.get(gn.id) || 0); grpJuncCnt++; }
              }
              if (grpJuncCnt <= 0 || grpJuncCnt >= (bCnt.get(hiZ) || 1) - 1) continue;
              let bestToZ = null, bestToScore = Infinity;
              nbZones.forEach((toZ) => {
                const toPop = bPop.get(toZ) || 0;
                if (toPop + grpPop > effMaxOzPop - 0.5) return;
                const toSeed = seedByZ.get(toZ);
                const dTo = toSeed ? Spatial.dist2D(j.x, j.y, toSeed.x, toSeed.y) : 0;
                const dHi = hiSeed ? Spatial.dist2D(j.x, j.y, hiSeed.x, hiSeed.y) : 0;
                const sc = (dTo - dHi * 0.55) + (toPop / Math.max(1, effMaxOzPop)) * 400 + groupIds.length * 12;
                if (sc < bestToScore) { bestToScore = sc; bestToZ = toZ; }
              });
              if (bestToZ && bestToScore < bestScore) {
                bestScore = bestToScore;
                bestMove = { groupIds, toZ: bestToZ, grpPop, grpJuncCnt };
              }
            }
            if (!bestMove) break;
            for (let g = 0; g < bestMove.groupIds.length; g++) bOwner.set(bestMove.groupIds[g], bestMove.toZ);
            bPop.set(hiZ, (bPop.get(hiZ) || 0) - bestMove.grpPop);
            bPop.set(bestMove.toZ, (bPop.get(bestMove.toZ) || 0) + bestMove.grpPop);
            bCnt.set(hiZ, (bCnt.get(hiZ) || 1) - bestMove.grpJuncCnt);
            bCnt.set(bestMove.toZ, (bCnt.get(bestMove.toZ) || 0) + bestMove.grpJuncCnt);
          }

          let newMax = 0, newMin = Infinity;
          bPop.forEach((pv) => { if (pv > newMax) newMax = pv; if (pv < newMin) newMin = pv; });
          const newOvf = Math.max(0, newMax - effMaxOzPop);
          if (newOvf + 0.5 < bestPart.maxOverflow) {
            bestPart = Object.assign({}, bestPart, { owner: bOwner, zPop: bPop, zCnt: bCnt, maxPop: newMax, minPop: newMin, maxOverflow: newOvf, spread: newMax - newMin });
          }
        }
      }

      return bestPart;
      };

      let bestPart = solvePartition(seedEntries);
      // The piece fits in kP zones but one is still over the cap: retry before paying for an extra OHT, first letting
      // zones cross CAD gaps freely, then from different starting seeds.
      if (kP >= 2 && !hasCappedExistEsr && piece.pop <= kP * effMaxOzPop) {
        const altSeeds = pickFarthestSeeds(seedPool.slice().reverse(), piece.sources, kP);
        const altEntries = altSeeds.length === seedEntries.length
          ? altSeeds.map((node, i) => ({ node, zId: seedEntries[i].zId })) : null;
        const firstAdj = pAdj;
        const freeAdj = pAdj === adj ? null : bridgeFragments(piece.nodes, allowed, 0).adjMap;
        for (const [tryAdj, trySeeds] of [[freeAdj, seedEntries], [freeAdj, altEntries], [firstAdj, altEntries]]) {
          if (bestPart.maxOverflow <= 0.5) break;
          if (!tryAdj || !trySeeds) continue;
          const prevAdj = pAdj;
          pAdj = tryAdj;
          const cand = solvePartition(trySeeds);
          if (cand.minCnt >= 1 && cand.maxOverflow + 0.5 < bestPart.maxOverflow) bestPart = cand;
          else pAdj = prevAdj;
        }
      }

      // Bridged gaps can leave a zone holding a pipe island that is really connected only to a neighbouring zone:
      // hand each such island to a neighbour it shares a real pipe with, whenever that neighbour stays within the cap.
      if (pAdj !== adj && !hasCappedExistEsr) {
        const own = bestPart.owner, zPop = bestPart.zPop;
        const fixed = new Set(bestPart.seeds.map((se) => se.node.id).concat(piece.sources.map((s) => s.id)));
        for (let pass = 0; pass < 4; pass++) {
          const seen = new Set(), groups = new Map();
          piece.nodes.forEach((n) => {
            if (seen.has(n.id)) return;
            const z = own.get(n.id), ids = [n.id], nbZones = new Set();
            let pop = 0, isFixed = false;
            seen.add(n.id);
            for (let q = 0; q < ids.length; q++) {
              pop += nodePop.get(ids[q]) || 0;
              if (fixed.has(ids[q])) isFixed = true;
              (adj.get(ids[q]) || []).forEach((e) => {
                if (!allowed.has(e.to)) return;
                if (own.get(e.to) !== z) nbZones.add(own.get(e.to));
                else if (!seen.has(e.to)) { seen.add(e.to); ids.push(e.to); }
              });
            }
            const key = z + '|' + fragOf.get(n.id);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({ z, ids, nbZones, pop, isFixed });
          });
          let moved = false;
          groups.forEach((isl) => {
            if (isl.length < 2) return;
            isl.sort((a, b) => (b.isFixed - a.isFixed) || (b.pop - a.pop));
            isl.slice(1).forEach((c) => {
              if (c.isFixed) return;
              let to = null;
              c.nbZones.forEach((z) => {
                if (zPop.get(z) + c.pop <= effMaxOzPop && (!to || zPop.get(z) < zPop.get(to))) to = z;
              });
              if (!to) return;
              c.ids.forEach((id) => own.set(id, to));
              zPop.set(to, zPop.get(to) + c.pop);
              zPop.set(c.z, zPop.get(c.z) - c.pop);
              moved = true;
            });
          });
          if (!moved) break;
        }
      }

      // A zone a few people over the limit would be cut into two halves below: a whole tank more, half the size of its full
      // neighbours. Make the piece again with one zone more instead, but never with more zones than the cutting would give.
      if (userForcedK <= 0 && kP >= 2 && !hasCappedExistEsr && bestPart.maxOverflow > 0.5 && !piece.cutInstead) {
        if (!piece.firstK) {
          piece.firstK = kP;
          piece.cutsNeeded = Array.from(bestPart.zPop.values()).filter((v) => v > effMaxOzPop + 0.5).length;
        }
        if (kP < piece.firstK + piece.cutsNeeded && kP < piece.junctions.length) pieceKTargets[pi] = kP + 1;
        else { piece.cutInstead = true; pieceKTargets[pi] = piece.firstK; }
        seedEntries.forEach((se) => { zoneRootNode.delete(se.zId); barrierSplitZones.delete(se.zId); levelZones.delete(se.zId); });
        nextOzNum -= seedEntries.length;
        pi--;
        continue;
      }

      bestPart.owner.forEach((zId, nId) => nodeZone.set(nId, zId));
      bestPart.seeds.forEach((se) => zoneRootNode.set(se.zId, se.node.id));
      bestPart.iso.forEach((zId) => isolatedByZone.set(zId, (isolatedByZone.get(zId) || 0) + 1));

      // Strict Auto-Split Pass: Guarantee EVERY auto-zone obeys <= maxOzPop AND Existing ESR capacity cap (<= ~3x ESR KL)!
      if (userForcedK <= 0) {
        let splitsDone = 0;
        const maxSplits = 60;
        while (splitsDone < maxSplits) {
          const pieceZoneJuncs = new Map();
          const pieceZonePop = new Map();
          const pieceZoneMld = new Map();
          for (let k = 0; k < piece.junctions.length; k++) {
            const j = piece.junctions[k];
            const zId = nodeZone.get(j.id);
            if (!zId) continue;
            let arr = pieceZoneJuncs.get(zId);
            if (!arr) { arr = []; pieceZoneJuncs.set(zId, arr); }
            arr.push(j);
            pieceZonePop.set(zId, (pieceZonePop.get(zId) || 0) + (nodePop.get(j.id) || 0));
            pieceZoneMld.set(zId, (pieceZoneMld.get(zId) || 0) + (nodeMld.get(j.id) || 0));
          }
          // 1) Check Existing ESR capacity overload first (CPHEEO Sec. 12.11.2: cap Existing ESR command to its optimum serving MLD!)
          let worstZ = null, capSplitMode = false, capMaxMld = Infinity;
          let worstRatio = 1.05;
          pieceZoneJuncs.forEach((arr, zId) => {
            if (!arr || arr.length < 2) return;
            const zSrcs = piece.sources.filter((s) => nodeZone.get(s.id) === zId && s.isExisting === true && num(s.ohtCapKl, 0) > 0);
            if (!zSrcs.length) return;
            const existKl = zSrcs.reduce((acc, s) => acc + num(s.ohtCapKl, 0), 0);
            const maxMld = (existKl / Math.max(0.33, storageShare)) / 1000;
            const curMld = pieceZoneMld.get(zId) || 0;
            const ratio = maxMld > 0 ? curMld / maxMld : 0;
            if (ratio > worstRatio) {
              worstRatio = ratio;
              worstZ = zId;
              capSplitMode = true;
              capMaxMld = maxMld;
            }
          });
          // 2) Otherwise find the most population-oversized zone (> effMaxOzPop)
          if (!worstZ) {
            let worstPop = effMaxOzPop;
            pieceZonePop.forEach((pVal, zId) => {
              const arr = pieceZoneJuncs.get(zId);
              if (pVal > worstPop + 0.5 && arr && arr.length >= 2) {
                worstPop = pVal; worstZ = zId;
              }
            });
          }
          if (!worstZ) break;

          const zJuncs = pieceZoneJuncs.get(worstZ);
          const zSrcs = piece.sources.filter((s) => nodeZone.get(s.id) === worstZ);
          const subAllowed = new Set(zJuncs.map((j) => j.id));
          zSrcs.forEach((s) => subAllowed.add(s.id));

          // Existing ESR Capacity-Bounded Split: keep nearest Dijkstra junctions up to capMaxMld in Existing ESR zone,
          // and split outer overflow junctions cleanly into a new Proposed ESR zone!
          if (capSplitMode && zSrcs.length) {
            const existSeed = zSrcs.find((s) => s.isExisting === true && num(s.ohtCapKl, 0) > 0) || zSrcs[0];
            const dFromSrc = runMultiDijkstra([{ node: existSeed, zId: worstZ }], subAllowed);
            const ordered = zJuncs.slice().sort((a, b) => {
              const da = dFromSrc.dist.has(a.id) ? dFromSrc.dist.get(a.id) : Spatial.dist2D(existSeed.x, existSeed.y, a.x, a.y) + 1e6;
              const db = dFromSrc.dist.has(b.id) ? dFromSrc.dist.get(b.id) : Spatial.dist2D(existSeed.x, existSeed.y, b.x, b.y) + 1e6;
              return da - db;
            });
            let accMld = 0, accPop = 0, keepCnt = 0;
            for (let i = 0; i < ordered.length; i++) {
              const j = ordered[i];
              const jm = nodeMld.get(j.id) || 0;
              const jp = nodePop.get(j.id) || 0;
              if (keepCnt === 0 || (accMld + jm <= capMaxMld * 1.02 && accPop + jp <= effMaxOzPop)) {
                accMld += jm;
                accPop += jp;
                keepCnt++;
              } else {
                break;
              }
            }
            if (keepCnt >= 1 && keepCnt < ordered.length) {
              const newZId = allocOzId();
              if (piece.barrierSeparated) barrierSplitZones.add(newZId);
              if (piece.byLevel) levelZones.add(newZId);
              for (let i = 0; i < ordered.length; i++) {
                nodeZone.set(ordered[i].id, i < keepCnt ? worstZ : newZId);
              }
              zoneRootNode.set(worstZ, existSeed.id);
              zoneRootNode.set(newZId, ordered[Math.min(ordered.length - 1, keepCnt + Math.floor((ordered.length - keepCnt) / 2))].id);
              splitsDone++;
              continue;
            }
          }

          // Pick 2 maximally distant seeds inside worstZ (keeping an existing source as seed 1 if present)
          let seedA = zSrcs[0] || zJuncs[0];
          let seedB = zJuncs[0], maxAB = -1;
          for (let i = 0; i < zJuncs.length; i++) {
            const d = Spatial.dist2D(seedA.x, seedA.y, zJuncs[i].x, zJuncs[i].y);
            if (d > maxAB) { maxAB = d; seedB = zJuncs[i]; }
          }
          if (!zSrcs.length) {
            // Re-pick seedA farthest from seedB for symmetric diameter endpoints!
            let maxBA = -1;
            for (let i = 0; i < zJuncs.length; i++) {
              const d = Spatial.dist2D(seedB.x, seedB.y, zJuncs[i].x, zJuncs[i].y);
              if (d > maxBA) { maxBA = d; seedA = zJuncs[i]; }
            }
          }
          if (seedA.id === seedB.id) break;

          const newZId = allocOzId();
          if (piece.barrierSeparated) barrierSplitZones.add(newZId);
          if (piece.byLevel) levelZones.add(newZId);
          const subRes = runMultiDijkstra([
            { node: seedA, zId: worstZ },
            { node: seedB, zId: newZId }
          ], subAllowed, null, pAdj);

          // Check split produced two non-empty halves (fallback to principal-axis spatial bisection if disconnected)
          let cntA = 0, cntB = 0;
          zJuncs.forEach((j) => {
            const oz = subRes.owner.get(j.id);
            if (oz === worstZ) cntA++;
            else if (oz === newZId) cntB++;
          });

          if (cntA >= 1 && cntB >= 1) {
            subAllowed.forEach((id) => {
              const oz = subRes.owner.get(id);
              if (oz) {
                nodeZone.set(id, oz);
              } else {
                const nd = nodeMap.get(id);
                const dA = Spatial.dist2D(nd.x, nd.y, seedA.x, seedA.y);
                const dB = Spatial.dist2D(nd.x, nd.y, seedB.x, seedB.y);
                nodeZone.set(id, dA <= dB ? worstZ : newZId);
              }
            });
          } else {
            // Spatial median cut along seedA -> seedB axis
            const dx = seedB.x - seedA.x, dy = seedB.y - seedA.y;
            const proj = zJuncs.map((j) => ({ j, v: (j.x - seedA.x) * dx + (j.y - seedA.y) * dy })).sort((a, b) => a.v - b.v);
            const half = Math.floor(proj.length / 2);
            for (let i = 0; i < proj.length; i++) nodeZone.set(proj[i].j.id, i < half ? worstZ : newZId);
            seedA = proj[Math.floor(half / 2)].j;
            seedB = proj[Math.min(proj.length - 1, half + Math.floor((proj.length - half) / 2))].j;
          }
          zoneRootNode.set(worstZ, seedA.id);
          zoneRootNode.set(newZId, seedB.id);
          splitsDone++;
        }

        // Same-Piece Adjacent-OZ Coalescing Pass:
        // After auto-splitting, merge any over-fragmented adjacent sub-zones INSIDE THIS SAME BARRIER/CONTOUR PIECE
        // whose combined population stays <= maxOzPop (never merging Existing ESR zones or crossing any barrier!).
        for (let cPass = 0; cPass < 40; cPass++) {
          const zPop = new Map();
          const zHasExist = new Set();
          const zNodes = new Map();
          const zMinG = new Map(), zMaxG = new Map();
          for (let k = 0; k < piece.nodes.length; k++) {
            const nd = piece.nodes[k];
            const zid = nodeZone.get(nd.id);
            if (!zid) continue;
            if (!zNodes.has(zid)) zNodes.set(zid, []);
            zNodes.get(zid).push(nd);
            if (nd.type === 'junction') {
              zPop.set(zid, (zPop.get(zid) || 0) + (nodePop.get(nd.id) || 0));
              const g = num(nd.elevation, 100);
              if (!zMinG.has(zid) || g < zMinG.get(zid)) zMinG.set(zid, g);
              if (!zMaxG.has(zid) || g > zMaxG.get(zid)) zMaxG.set(zid, g);
            } else if (nd.isExisting === true && num(nd.ohtCapKl, 0) > 0) {
              zHasExist.add(zid);
            }
          }
          if (zNodes.size <= 1) break;
          // Find adjacent zone pairs inside this same piece: either sharing a barrier-free pipe edge OR spatially adjacent (<= 300m, unobstructed)
          const adjPairs = new Set();
          for (let k = 0; k < piece.nodes.length; k++) {
            const nd = piece.nodes[k];
            const za = nodeZone.get(nd.id);
            if (!za) continue;
            const es = adj.get(nd.id);
            if (!es) continue;
            for (let e = 0; e < es.length; e++) {
              const zb = nodeZone.get(es[e].to);
              if (!zb || zb === za || !zNodes.has(zb)) continue;
              const pk = za < zb ? `${za}|${zb}` : `${zb}|${za}`;
              adjPairs.add(pk);
            }
          }
          // Also link CAD-disconnected neighboring sub-zones inside the SAME piece (unobstructed <= 350m)
          const zIdList = Array.from(zNodes.keys());
          if (zIdList.length >= 2 && zIdList.length <= 40) {
            const zSamps = new Map();
            zIdList.forEach((zid) => {
              const arr = zNodes.get(zid);
              const step = Math.max(1, Math.floor(arr.length / 20));
              const s = [];
              for (let k = 0; k < arr.length; k += step) s.push(arr[k]);
              zSamps.set(zid, s);
            });
            for (let i = 0; i < zIdList.length; i++) {
              for (let j = i + 1; j < zIdList.length; j++) {
                const za = zIdList[i], zb = zIdList[j];
                const pk = za < zb ? `${za}|${zb}` : `${zb}|${za}`;
                if (adjPairs.has(pk)) continue;
                const sa = zSamps.get(za), sb = zSamps.get(zb);
                let linked = false;
                for (let a = 0; a < sa.length && !linked; a++) {
                  for (let b = 0; b < sb.length; b++) {
                    if (Spatial.dist2D(sa[a].x, sa[a].y, sb[b].x, sb[b].y) <= 350 && !segCrossesBarrier(sa[a].x, sa[a].y, sb[b].x, sb[b].y)) {
                      adjPairs.add(pk);
                      linked = true;
                      break;
                    }
                  }
                }
              }
            }
          }
          // Pick the smallest-combined-population valid adjacent pair (<= maxOzPop)
          let bestA = null, bestB = null, bestSum = Infinity;
          adjPairs.forEach((pk) => {
            const [za, zb] = pk.split('|');
            if (zHasExist.has(za) || zHasExist.has(zb)) return;
            const pa = zPop.get(za) || 0, pb = zPop.get(zb) || 0;
            const sumP = pa + pb;
            if (sumP > effMaxOzPop) return;
            if (elevBandMeta) {
              const sp = Math.max(zMaxG.get(za) ?? 0, zMaxG.get(zb) ?? 0) - Math.min(zMinG.get(za) ?? 0, zMinG.get(zb) ?? 0);
              if (sp > bandWidthM + 2.5) return;
            }
            if (sumP < bestSum) {
              bestSum = sumP;
              bestA = pa >= pb ? za : zb; // keep larger
              bestB = pa >= pb ? zb : za; // fold smaller into larger
            }
          });
          if (!bestA || !bestB) break;
          const bList = zNodes.get(bestB) || [];
          for (let k = 0; k < bList.length; k++) nodeZone.set(bList[k].id, bestA);
          zoneRootNode.delete(bestB);
          barrierSplitZones.delete(bestB);
          levelZones.delete(bestB);
        }
      }
    }

    // A part of a zone that reaches the rest only through another zone gets no water once the valves are shut: it goes to the
    // neighbour it shares most pipes with, within the people limit. Zones drawn by hand stay as they were drawn.
    for (let pass = 0; pass < 10; pass++) {
      const partOf = new Set(), byZ = new Map(), popOfZone = new Map();
      nodes.forEach((n) => {
        if (partOf.has(n.id) || !nodeZone.has(n.id)) return;
        const zId = nodeZone.get(n.id), ids = [n.id], links = new Map();
        let count = 0, people = 0, source = false;
        partOf.add(n.id);
        for (let i = 0; i < ids.length; i++) {
          if (nodeMap.get(ids[i]).type === 'junction') { count++; people += nodePop.get(ids[i]) || 0; } else source = true;
          (adj.get(ids[i]) || []).forEach((e) => {
            const other = nodeZone.get(e.to);
            if (other === zId) { if (!partOf.has(e.to)) { partOf.add(e.to); ids.push(e.to); } } else if (other) links.set(other, (links.get(other) || 0) + 1);
          });
        }
        if (!byZ.has(zId)) byZ.set(zId, []);
        byZ.get(zId).push({ ids, count, people, source, links });
        popOfZone.set(zId, (popOfZone.get(zId) || 0) + people);
      });
      let moved = false;
      byZ.forEach((parts, zId) => {
        if (parts.length < 2 || manualZoneSet.has(zId)) return;
        const main = parts.reduce((a, b) => (Number(b.source) - Number(a.source) || b.count - a.count) > 0 ? b : a);
        parts.forEach((p) => {
          if (p === main || p.source) return;
          const to = Array.from(p.links).filter(([z]) => !manualZoneSet.has(z) && popOfZone.get(z) + p.people <= effMaxOzPop).sort((a, b) => b[1] - a[1])[0];
          if (!to) return;
          p.ids.forEach((id) => nodeZone.set(id, to[0]));
          popOfZone.set(to[0], popOfZone.get(to[0]) + p.people);
          popOfZone.set(zId, popOfZone.get(zId) - p.people);
          moved = true;
        });
      });
      if (!moved) break;
    }

    // Renumber auto-generated OZ IDs cleanly (OZ-1..OZ-K) with zero numbering gaps after coalescing,
    // while strictly preserving user-named manual Zone Loops (e.g. OZ-Loop-1)!
    {
      const seenAuto = [];
      const seenSet = new Set();
      junctions.forEach((j) => {
        const z = nodeZone.get(j.id);
        if (z && !manualZoneSet.has(z) && !seenSet.has(z)) { seenSet.add(z); seenAuto.push(z); }
      });
      if (seenAuto.length) {
        const remap = new Map();
        let seqNum = 1;
        seenAuto.forEach((oldId) => {
          while (manualZoneSet.has(`OZ-${seqNum}`)) seqNum++;
          remap.set(oldId, `OZ-${seqNum++}`);
        });
        const lone = sources.filter((s) => nodeZone.has(s.id) && !remap.has(nodeZone.get(s.id)) && !manualZoneSet.has(nodeZone.get(s.id)));
        nodeZone.forEach((oldId, nid) => { if (remap.has(oldId)) nodeZone.set(nid, remap.get(oldId)); });
        // A source whose zone has no junction belongs to the zone it is joined to, not to whichever gets its old number
        lone.forEach((s) => { const e = (adj.get(s.id) || []).find((x) => nodeMap.get(x.to).type === 'junction'); if (e) nodeZone.set(s.id, nodeZone.get(e.to)); });
        const newRoot = new Map();
        zoneRootNode.forEach((rid, oldId) => { newRoot.set(remap.get(oldId) || oldId, rid); });
        zoneRootNode.clear(); newRoot.forEach((v, k) => zoneRootNode.set(k, v));
        const newIso = new Map();
        isolatedByZone.forEach((cnt, oldId) => {
          const nk = remap.get(oldId) || oldId;
          newIso.set(nk, (newIso.get(nk) || 0) + cnt);
        });
        isolatedByZone.clear(); newIso.forEach((v, k) => isolatedByZone.set(k, v));
        const newBar = new Set();
        barrierSplitZones.forEach((oldId) => { newBar.add(remap.get(oldId) || oldId); });
        barrierSplitZones.clear(); newBar.forEach((v) => barrierSplitZones.add(v));
        const newLevel = Array.from(levelZones, (oldId) => remap.get(oldId) || oldId);
        levelZones.clear(); newLevel.forEach((v) => levelZones.add(v));
      }
    }
    } // end else (auto-zoning vs customNodeZone)

    // 3d. Build clean per-OZ spanning trees strictly within each final OZ (mirrors PravaahForge make_zones!)
    const byZone = new Map();
    junctions.forEach((j) => {
      const z = nodeZone.get(j.id) || 'OZ-1';
      if (!byZone.has(z)) byZone.set(z, []);
      byZone.get(z).push(j);
    });

    // Junctions that reach the rest of their zone only through the pipes of another one: with the boundary valves shut they are
    // cut off. Parts that no pipe joins to the zone at all are gaps of the drawing: counted apart.
    const strayIn = new Map(), apartIn = new Map();
    {
      const partsOf = (sameZone) => {
        const part = new Map();
        let count = 0;
        nodes.forEach((n) => {
          if (part.has(n.id)) return;
          const p = count++, st = [n.id];
          part.set(n.id, p);
          while (st.length) {
            const id = st.pop();
            (adj.get(id) || []).forEach((e) => { if (!part.has(e.to) && nodeMap.has(e.to) && (!sameZone || nodeZone.get(e.to) === nodeZone.get(id))) { part.set(e.to, p); st.push(e.to); } });
          }
        });
        return part;
      };
      const whole = partsOf(false), own = partsOf(true);
      byZone.forEach((jList, zId) => {
        const sizes = new Map(); // network the junction lies in -> size of each part of the zone in it
        jList.forEach((j) => {
          const w = whole.get(j.id), p = own.get(j.id);
          if (!sizes.has(w)) sizes.set(w, new Map());
          sizes.get(w).set(p, (sizes.get(w).get(p) || 0) + 1);
        });
        let stray = 0;
        sizes.forEach((parts) => { const v = Array.from(parts.values()); stray += v.reduce((s, x) => s + x, 0) - Math.max(...v); });
        if (stray) strayIn.set(zId, stray);
        if (sizes.size > 1) {
          const v = Array.from(sizes.values(), (parts) => Array.from(parts.values()).reduce((s, x) => s + x, 0));
          apartIn.set(zId, { parts: v.length - 1, junctions: jList.length - Math.max(...v) });
        }
      });
    }

    const treeParent = new Map();
    const treeKids = new Map();
    const treeLinkIds = new Set();
    byZone.forEach((jList, zId) => {
      const zSources = sources.filter((s) => nodeZone.get(s.id) === zId);
      let rootId = zoneRootNode.get(zId);
      if (!rootId || nodeZone.get(rootId) !== zId) {
        rootId = (zSources[0] || jList[0]).id;
        zoneRootNode.set(zId, rootId);
      }
      const allowedZ = new Set(jList.map((j) => j.id));
      zSources.forEach((s) => allowedZ.add(s.id));
      const rootNode = nodeMap.get(rootId);
      if (rootNode) {
        const sp = runMultiDijkstra([{ node: rootNode, zId }], allowedZ);
        sp.parent.forEach((pr, childId) => {
          treeParent.set(childId, pr);
          let arr = treeKids.get(pr.parentId);
          if (!arr) { arr = []; treeKids.set(pr.parentId, arr); }
          arr.push(childId);
          treeLinkIds.add(pr.linkId);
        });
      }
    });

    // 4. Build Zone Summaries + PravaahForge Spanning-Tree Subtree DMAs (<=3,000 HSC) + Suggested OHTs + Rationale
    const zones = [];
    const suggestedOhts = [];
    const nodeDma = new Map();
    const dmaToOz = {};
    let zIdx = 0;
    // A tank that has become the user's own keeps its name and id; the zones may be numbered differently now, so a new tank that
    // would get the same takes the next free number
    const taken = new Set(sources.flatMap((s) => [s.id, s.label])), clash = (k) => taken.has(`PROP_OHT_${k}`) || taken.has(`Proposed OHT-${k}`);
    let lastNo = 0;
    const tankNo = (k) => {
      if (!clash(k)) return k;
      lastNo = Math.max(lastNo, byZone.size);
      do lastNo++; while (clash(lastNo));
      return lastNo;
    };

    // Everything some source can reach through real pipes
    const watered = new Set(sources.map((s) => s.id));
    for (const st = Array.from(watered); st.length;) {
      (adj.get(st.pop()) || []).forEach((e) => { if (!watered.has(e.to)) { watered.add(e.to); st.push(e.to); } });
    }

    // People and connections of the zones add up to those of the town, and those of the DMAs to their zone
    const rawOfZone = Array.from(byZone, ([, js]) => js.reduce((s, j) => s + (nodePop.get(j.id) || 0), 0));
    const rawTown = rawOfZone.reduce((s, v) => s + v, 0);
    const popOfZones = shareOut(rawOfZone, Math.round(rawTown)), hscOfZones = shareOut(rawOfZone, Math.round(Math.round(rawTown) / pph));

    byZone.forEach((jList, zId) => {
      const color = ZONE_PALETTE[zIdx % ZONE_PALETTE.length];
      zIdx++;
      let no = 0;
      const ownNo = () => no || (no = tankNo(zIdx));
      let zPopRaw = 0, zMld = 0;
      for (let i = 0; i < jList.length; i++) {
        zPopRaw += (nodePop.get(jList[i].id) || 0);
        zMld += (nodeMld.get(jList[i].id) || 0);
      }
      const zPop = popOfZones[zIdx - 1];
      const zLps = zMld * flowPart * MLD_TO_LPS; // what flows out of the tank on average
      const hsc = Math.max(1, hscOfZones[zIdx - 1]);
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

      // W-OHT-1 (CPHEEO March 2024 Table 2.7 S.No. 12–13, p. 79-81):
      // Cities >50k: 100*sqrt(P_k) m3/d; Towns <50k: compute for 50k (707.1 m3/d) & scale proportionately!
      // rounded UP to 50 KL (storageNeedKl)
      const fireKld = getPart('Population', '../common/population.js').fireKld(cityPop) * (zPop / Math.max(1, cityPop));
      const ohtRoundKl = Math.max(25, num(o.ohtCapacityRoundKl, 50)), needKl = storageNeedKl(zMld * 1000, fireKld, storageShare, fireInside);
      const ohtKl = Math.max(50, Math.ceil(needKl / ohtRoundKl) * ohtRoundKl);
      const maxRes = Math.max(minRes + 4, num(o.maxPressureM, 28));
      const maxStg = Math.max(12, num(o.maxStagingM, 25));
      // Tank floor: high enough for minRes at the lowest supply level, low enough for maxRes at the usual one
      const L = tankLevels(ohtKl);
      const needFloor = maxGl + minRes + 2.5 - L.lowest;
      const capFloor = minGl + maxRes - 0.5 - L.usual;
      const cmdLsl = Number((capFloor >= needFloor ? (needFloor + capFloor) * 0.5 : Math.max(needFloor - 1.5, capFloor)).toFixed(1));
      const siteGl = Number((sumGl / jList.length).toFixed(1));
      const stagingM = Math.max(12, Math.min(maxStg, Math.round(cmdLsl - siteGl)));

      const zoneSources = sources.filter((s) => nodeZone.get(s.id) === zId);
      const explicitExistSrcs = zoneSources.filter((s) => s.isExisting === true && num(s.ohtCapKl, 0) > 0);
      const isExistingEsr = explicitExistSrcs.length > 0;
      const existingOhtKl = isExistingEsr ? Math.round(explicitExistSrcs.reduce((acc, s) => acc + num(s.ohtCapKl, 0), 0)) : 0;
      const existingStagingM = isExistingEsr && num(explicitExistSrcs[0].stagingM, 0) > 0 ? Number(num(explicitExistSrcs[0].stagingM, 0).toFixed(1)) : 0;
      const requiredOhtKl = ohtKl;
      const finalOhtKl = isExistingEsr ? existingOhtKl : ohtKl;
      const finalStagingM = (isExistingEsr && existingStagingM > 0) ? existingStagingM : stagingM;

      // W-CWR-1: Existing TWs (1200 LPM × 16h = 1.152 MLD) stay on existing structures;
      // New TWs @ 1500 LPM × 16h = 1.44 MLD/TW; CWR mandatory ONLY when >3 NEW WORKING TWs of 15 years fill an ESR (25% of ESR)!
      const existingTwNodes = (network.nodes || []).filter((n) => nodeZone.get(n.id) === zId && n.isExistingTw).length;
      const existingTwFromSrc = zoneSources.reduce((acc, s) => acc + Math.max(0, Math.round(num(s.existingTw, 0))), 0);
      const existingTw = Math.max(0, Math.round(num(o.existingTwByZone && o.existingTwByZone[zId], existingTwNodes + existingTwFromSrc)));
      // Tube wells also give what is lost on the way to the tank: 1 % more than the network's losses. Without the fire water, as for 15 years on
      const pumpMld = zMld * flowPart * (101 + lossPct) / (100 + lossPct), newWorkingTw = newWells(pumpMld, existingTw);
      const workingTw = newWorkingTw + existingTw;
      const standbyTw = computeStandbyTubewells(newWorkingTw, o);

      // Sub-partition OZ spanning tree into 1..4 balanced Subtree DMAs (<=3,000 HSC plains / <=1,500 HSC hilly!)
      const dmaCount = Math.max(1, Math.min(4, Math.ceil(hsc / maxDmaHsc)));
      const dmas = [];
      const zRoot = zoneRootNode.get(zId) || jList[0].id;

      // Compute spanning-tree subtree cuts (mirrors PravaahForge engine/zoning.py:282-338)
      const cutSet = new Set();
      const collectRegion = (rootId) => {
        const order = [];
        const stack = [rootId];
        while (stack.length) {
          const u = stack.pop();
          order.push(u);
          const ks = treeKids.get(u);
          if (ks) {
            for (let i = 0; i < ks.length; i++) {
              if (!cutSet.has(ks[i])) stack.push(ks[i]);
            }
          }
        }
        return order;
      };
      const nodeWeight = (id) => {
        const nd = nodeMap.get(id);
        return nd && nd.type === 'junction' ? Math.max(0.01, nodePop.get(id) || 1) : 0;
      };
      const splitTree = (rootId, kParts) => {
        if (kParts <= 1) return;
        const reg = collectRegion(rootId);
        if (reg.length <= 2) return;
        const subW = new Map();
        for (let i = reg.length - 1; i >= 0; i--) {
          const u = reg[i];
          let w = nodeWeight(u);
          const ks = treeKids.get(u);
          if (ks) for (let c = 0; c < ks.length; c++) if (!cutSet.has(ks[c])) w += (subW.get(ks[c]) || 0);
          subW.set(u, w);
        }
        const totalW = subW.get(rootId) || 1;
        const k1 = Math.floor(kParts / 2);
        const target = (totalW * k1) / kParts;
        let bestU = null, bestDiff = Infinity;
        for (let i = 1; i < reg.length; i++) {
          const u = reg[i];
          const w = subW.get(u) || 0;
          if (w <= 0) continue;
          const diff = Math.abs(w - target);
          if (diff < bestDiff) { bestDiff = diff; bestU = u; }
        }
        if (!bestU) return;
        cutSet.add(bestU);
        splitTree(bestU, k1);
        splitTree(rootId, kParts - k1);
      };

      if (dmaCount > 1) splitTree(zRoot, dmaCount);
      const dmaRoots = [zRoot].concat(Array.from(cutSet));
      const dmaMembersByIdx = dmaRoots.map((rId) => collectRegion(rId));

      // Any zone junction not reachable on the spanning tree joins its nearest same-barrier-side DMA root
      const assignedInZone = new Set();
      dmaMembersByIdx.forEach((arr, dIdx) => {
        const dmaId = `${zId}-DMA${dIdx + 1}`;
        dmaToOz[dmaId] = zId;
        arr.forEach((id) => { nodeDma.set(id, dmaId); assignedInZone.add(id); });
      });
      const dmaRootNodes = dmaRoots.map((id) => nodeMap.get(id)).filter(Boolean);
      jList.forEach((j) => {
        if (!assignedInZone.has(j.id)) {
          let bIdx = 0, bD = Infinity;
          for (let d = 0; d < dmaRootNodes.length; d++) {
            const dd = Spatial.dist2D(j.x, j.y, dmaRootNodes[d].x, dmaRootNodes[d].y);
            if (dd < bD && !segCrossesBarrier(j.x, j.y, dmaRootNodes[d].x, dmaRootNodes[d].y)) {
              bD = dd; bIdx = d;
            }
          }
          const dmaId = `${zId}-DMA${bIdx + 1}`;
          dmaToOz[dmaId] = zId;
          nodeDma.set(j.id, dmaId);
          dmaMembersByIdx[bIdx].push(j.id);
        }
      });
      zoneSources.forEach((src) => {
        if (!nodeDma.has(src.id)) {
          const dmaId = `${zId}-DMA1`;
          dmaToOz[dmaId] = zId;
          nodeDma.set(src.id, dmaId);
        }
      });

      const actualDmaCount = dmaRoots.length;
      const rawOfDma = dmaMembersByIdx.slice(0, actualDmaCount).map((ids) => ids.reduce((s, id) => s + (nodePop.get(id) || 0), 0));
      const popOfDmas = shareOut(rawOfDma, zPop), hscOfDmas = shareOut(rawOfDma, hsc);
      for (let d = 0; d < actualDmaCount; d++) {
        const dmaId = `${zId}-DMA${d + 1}`;
        const memIds = dmaMembersByIdx[d];
        let jCount = 0;
        for (let k = 0; k < memIds.length; k++) {
          const nd = nodeMap.get(memIds[k]);
          if (nd && nd.type === 'junction') jCount++;
        }
        const dPop = popOfDmas[d], dHsc = hscOfDmas[d];
        const inletPr = d > 0 ? treeParent.get(dmaRoots[d]) : null;
        const dWhyHi = actualDmaCount > 1
          ? `${zId} में कुल ${hsc.toLocaleString()} HSC (> 3,000 CPHEEO सीमा) होने से स्पैनिंग-ट्री सबट्री द्वारा ${actualDmaCount} DMA में बाँटा गया — यह हिस्सा: ${dHsc.toLocaleString()} HSC, आबादी ${dPop.toLocaleString()}`
          : `${zId} में ${hsc.toLocaleString()} HSC (≤ 3,000 CPHEEO सीमा) — 1 एकीकृत DMA पर्याप्त (इनलेट बल्क मीटर + FCV)`;
        const dWhyEn = actualDmaCount > 1
          ? `Partitioned ${zId} (${hsc.toLocaleString()} HSC > 3,000 CPHEEO limit) into ${actualDmaCount} spanning-tree DMAs — this DMA: ${dHsc.toLocaleString()} HSC, pop ${dPop.toLocaleString()}`
          : `${zId} has ${hsc.toLocaleString()} HSC (≤ 3,000 CPHEEO limit) — 1 unified DMA suffices (inlet bulk meter + FCV)`;
        dmas.push({
          dmaId, zoneId: zId, color, junctions: jCount, hsc: dHsc, pop: dPop,
          inletPipeId: inletPr ? inletPr.linkId : null,
          rings: [], hull: [], labelPt: { x: cx, y: cy }, areaHa: 0,
          whyHi: dWhyHi, whyEn: dWhyEn
        });
      }

      // Check if an existing source already sits in this zone
      const hasExistingSrc = zoneSources.length > 0;
      // A tank drawn in the zone but not joined to (most of) its pipes does not serve it
      let dryPop = 0;
      if (hasExistingSrc) jList.forEach((j) => { if (!watered.has(j.id)) dryPop += nodePop.get(j.id) || 0; });
      const srcNotJoined = hasExistingSrc && dryPop > zPopRaw * 0.5;
      if (!hasExistingSrc || srcNotJoined) {
        suggestedOhts.push({
          id: `PROP_OHT_${ownNo()}`,
          label: `Proposed OHT-${ownNo()}`,
          zoneId: zId,
          x: Number(cx.toFixed(1)),
          y: Number(cy.toFixed(1)),
          elevation: siteGl,
          demandLps: Number(zLps.toFixed(2)),
          ohtCapKl: ohtKl,
          stagingM
        });
      }
      // A built tank that is too small keeps its place; a second one beside it, at the same water level, holds the rest
      let extraOhtKl = 0;
      const old = explicitExistSrcs.find((t) => num(t.stagingM, 0) > 0);
      // (a zone that was cut to its tank already has the people the tank can serve)
      const short = useTankMode && builtWaterLevel(zoneSources) !== null ? zMld * 1000 * storageShare > existingOhtKl * 1.08 : requiredOhtKl > existingOhtKl * 1.08;
      if (old && !srcNotJoined && short) {
        extraOhtKl = Math.max(50, Math.ceil((requiredOhtKl - existingOhtKl) / ohtRoundKl) * ohtRoundKl);
        const floor = old.type === 'tank' ? num(old.elevation, 100) : num(old.head, num(old.elevation, 100)) - tankLevels(old.ohtCapKl).usual;
        // A new tank that the user has already put into this zone takes the rest (sizeAutoTanks)
        if (!zoneSources.some((t) => t.isExisting === false && !t.isSuggested)) suggestedOhts.push({
          id: `PROP_OHT_${ownNo()}`, label: `Proposed OHT-${ownNo()}`, zoneId: zId, beside: old.id, levelsOfKl: num(old.ohtCapKl),
          x: Number((num(old.x) + 8).toFixed(1)), y: Number((num(old.y) - 8).toFixed(1)),
          elevation: Number((floor - num(old.stagingM)).toFixed(1)), stagingM: num(old.stagingM),
          demandLps: Number((zLps * extraOhtKl / (existingOhtKl + extraOhtKl)).toFixed(2)), ohtCapKl: extraOhtKl
        });
      }

      const lockedKl = Spatial.lockedKlOf(zoneSources); // the reservoir at the foot follows from the tank that is built
      const machinery = machineryOf(o.basis && o.basis.midPop > 0 ? waterIn15Years(zPop * o.basis.midPop / totalPop, o.basis) : pumpMld, existingTw, lockedKl === null ? finalOhtKl + extraOhtKl : existingOhtKl + lockedKl);

      // Build rich PravaahForge-style Bilingual "Why This Zone" Rationale (100% CPHEEO Table 2.7 authentic!)
      const whyHiParts = [];
      const whyEnParts = [];
      const whyTags = [];
      if (manualEditZones.has(zId)) {
        whyHiParts.push(`यूज़र द्वारा मैनुअल एडिट / मर्ज कर अद्यतन ज़ोन सीमा`);
        whyEnParts.push(`Updated via user manual zone reassignment / merge`);
        whyTags.push('Manual Edit');
      } else if (manualZoneSet.has(zId)) {
        whyHiParts.push(`यूज़र द्वारा खींचे गए Zone लूप "${zId}" के अनुसार अलग ज़ोन बनाया गया`);
        whyEnParts.push(`Formed from user-drawn Zone Loop "${zId}"`);
        whyTags.push('Manual Zone Loop');
      } else if (srcNotJoined) {
        const sNames = zoneSources.map((s) => s.label).join(', ');
        whyHiParts.push(`मौजूदा टंकी (${sNames}) इस ज़ोन के पाइपों से जुड़ी नहीं है — उसे पाइप से जोड़ें, नहीं तो प्रस्तावित Prop-OHT-${ownNo()} (${ohtKl} KL @ ${stagingM}m) लगेगी`);
        whyEnParts.push(`Existing tank (${sNames}) is not joined to this zone's pipes — connect it, or use proposed Prop-OHT-${ownNo()} (${ohtKl} KL @ ${stagingM}m)`);
        whyTags.push('Proposed OHT');
      } else if (hasExistingSrc) {
        const sNames = zoneSources.map((s) => s.label).join(', ');
        whyHiParts.push(`नक्शे पर मौजूद स्रोत (${sNames}) का कमांड क्षेत्र (OZ)`);
        whyEnParts.push(`Command area (OZ) of existing source (${sNames}) on map`);
        whyTags.push('Existing Source');
      } else {
        whyHiParts.push(`इस क्षेत्र में मौजूदा OHT नहीं थी — प्रस्तावित Prop-OHT-${ownNo()} (${ohtKl} KL @ ${stagingM}m) के साथ नया OZ`);
        whyEnParts.push(`No existing OHT in this sector — new OZ served by proposed Prop-OHT-${ownNo()} (${ohtKl} KL @ ${stagingM}m)`);
        whyTags.push('Proposed OHT');
      }
      if (barrierSplitZones.has(zId) || jList.some((j) => barrierBorderNodes.has(j.id))) {
        whyHiParts.push(`बैरियर रेखा (${barrierBlocked.length} अवरुद्ध पाइप) द्वारा हाइड्रॉलिक रूप से पृथक ज़ोन`);
        whyEnParts.push(`Hydraulically isolated by barrier line (${barrierBlocked.length} blocked pipe(s))`);
        whyTags.push('Barrier Split');
      }
      if (levelZones.has(zId)) {
        const gls = jList.map((j) => num(j.elevation, 100)).sort((a, b) => a - b);
        const bLo = gls[Math.floor(gls.length * 0.01)].toFixed(1);
        const bHi = gls[Math.min(gls.length - 1, Math.floor(gls.length * 0.99))].toFixed(1);
        whyHiParts.push(`⛰️ कंटूर / GL बैंड (${bLo}–${bHi} m) के अनुसार पृथक प्रेशर ज़ोन`);
        whyEnParts.push(`⛰️ Separated by Contour / GL Band (${bLo}–${bHi} m)`);
        whyTags.push('Contour GL Band');
      }
      const lowPocket = jList.filter((j) => pocketOf.get(j.id) === 'low').length;
      const highPocket = jList.filter((j) => pocketOf.get(j.id) === 'high').length;
      if (useTankMode && !manualZoneSet.has(zId) && !manualEditZones.has(zId)) {
        const level = builtWaterLevel(zoneSources);
        if (level !== null) {
          const used = isExistingEsr ? Math.round(100 * needKl / existingOhtKl) : 0;
          whyHiParts.push(`पुरानी टंकी (सबसे नीचे का पानी, LSL ${level.toFixed(1)} m) का ज़ोन पहले तय हुआ: नए पाइपों से जहाँ तक ${minRes} m दबाव मिले और क्षमता साथ दे (CPHEEO 2024 Sec. 12.11.3, p. 704)${used ? `; क्षमता का ${used}% काम में` : ''}; ΔGL ${zSpread} m`);
          whyEnParts.push(`The existing tank's zone (lowest supply level ${level.toFixed(1)} m) comes first: as far as it gives ${minRes} m through new pipes and its capacity lasts (CPHEEO 2024 Sec. 12.11.3, p. 704)${used ? `; ${used}% of its capacity used` : ''}; ΔGL ${zSpread} m`);
        } else {
          whyHiParts.push(`टंकी से पाइप के साथ बढ़ाया गया ज़ोन: आबादी सीमा ${effMaxOzPop.toLocaleString()}, ΔGL ${zSpread} m (लक्ष्य ${maxElevSpread} m, दबाव के हिसाब से ${pressureSpanM} m तक)`);
          whyEnParts.push(`Grown along the pipes from its tank: people limit ${effMaxOzPop.toLocaleString()}, ΔGL ${zSpread} m (target ${maxElevSpread} m, up to ${pressureSpanM} m by pressure)`);
        }
        whyTags.push('Fixed Tank');
        if (lowPocket) {
          whyHiParts.push(`${lowPocket} नीचे वाले जंक्शन पर दबाव ज़्यादा हो सकता है — पहले GL जाँचें, फिर नई टंकी से पहले PRV देखें`);
          whyEnParts.push(`${lowPocket} low-lying junction(s) may get too much pressure — check their GL, then a PRV before a new tank`);
        }
        if (highPocket && level !== null) {
          const most = highPocket > jList.length / 2; // the tank as a whole is too low, or only some high plots
          whyHiParts.push(`${highPocket} जंक्शन पर पुरानी टंकी से ${minRes} m दबाव नहीं मिलेगा — ${most ? 'टंकी के निकास पर VFD booster (CPHEEO 2024 Table 2.7 S.No. 10, p. 77; Annexure 12.3, p. 1134) या नई टंकी' : 'उनकी शाखा पर booster (CPHEEO 2024 Sec. 12.3.2, p. 682; Annexure 12.3, p. 1134)'}`);
          whyEnParts.push(`${highPocket} junction(s) will not get ${minRes} m from the existing tank — ${most ? 'a VFD booster at its outlet (CPHEEO 2024 Table 2.7 S.No. 10, p. 77; Annexure 12.3, p. 1134) or a new tank' : 'a booster on their branch (CPHEEO 2024 Sec. 12.3.2, p. 682; Annexure 12.3, p. 1134)'}`);
        } else if (highPocket) {
          whyHiParts.push(`${highPocket} ऊँचे जंक्शन पर दबाव कम रह सकता है — GL जाँचें, फिर staging या बूस्टर देखें`);
          whyEnParts.push(`${highPocket} high-lying junction(s) may get too little pressure — check their GL, then staging or a booster`);
        }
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
        if (byPop > 1) { triggersHi.push(`कुल आबादी ${totalPop.toLocaleString()} > 50,000 सीमा (S.No. 20)`); triggersEn.push(`Total pop ${totalPop.toLocaleString()} > 50,000 limit (S.No. 20)`); whyTags.push('>50k Pop'); }
        if (byConn > 1) { triggersHi.push(`कनेक्शन > 10,000 HSC सीमा (S.No. 20)`); triggersEn.push(`Connections > 10,000 HSC limit (S.No. 20)`); whyTags.push('>10k HSC'); }
        if (triggersHi.length) {
          whyHiParts.push(`CPHEEO Table 2.7 विभाजन कारण: ${triggersHi.join(', ')}`);
          whyEnParts.push(`CPHEEO Table 2.7 split trigger: ${triggersEn.join(', ')}`);
        }
      } else {
        whyHiParts.push(`कुल आबादी ${zPop.toLocaleString()} (≤ 50,000) व ${hsc.toLocaleString()} HSC (≤ 10,000) — 1 OZ पर्याप्त`);
        whyEnParts.push(`Total pop ${zPop.toLocaleString()} (≤ 50,000) & ${hsc.toLocaleString()} HSC (≤ 10,000) — 1 OZ suffices`);
      }

      const warnings = [];
      const ozPopLim = isHilly ? 30000 : 50000;
      const ozHscLim = isHilly ? 6000 : 10000;
      if (zPop > ozPopLim) warnings.push(`Pop ${zPop.toLocaleString()} > ${ozPopLim.toLocaleString()} (CPHEEO 2024 Table 2.7 S.No. 20)`);
      if (hsc > ozHscLim) warnings.push(`HSC ${hsc.toLocaleString()} > ${ozHscLim.toLocaleString()} (CPHEEO 2024 Table 2.7 S.No. 20)`);
      if (zSpread > maxElevSpread) warnings.push(`ΔGL ${zSpread}m > ${maxElevSpread}m (CPHEEO 2024 Table 2.7 S.No. 18, p. 84)`);
      if (strayIn.has(zId)) warnings.push(`${strayIn.get(zId)} junction(s) are joined to the rest of this zone only through another zone — with the boundary valves shut they get no water; move them to that zone or lay a feeder`);
      const builtZone = useTankMode && builtWaterLevel(zoneSources) !== null;
      if (lowPocket) warnings.push(builtZone ? `${lowPocket} junction(s) may get more than ${maxRes} m from the existing tank — check a PRV`
        : `${lowPocket} low-lying junction(s) outside the ${pressureSpanM}m pressure window — check GL, then a PRV`);
      if (highPocket) warnings.push(builtZone ? `${highPocket} junction(s) get less than ${minRes} m from the existing tank — ${highPocket > jList.length / 2 ? 'VFD booster at its outlet or a new tank (CPHEEO 2024 Table 2.7 S.No. 10, p. 77; Annexure 12.3, p. 1134)' : 'booster on their branch (CPHEEO 2024 Sec. 12.3.2, p. 682; Annexure 12.3, p. 1134)'}`
        : `${highPocket} high-lying junction(s) outside the ${pressureSpanM}m pressure window — check GL, then staging or a booster`);
      // Ground that one tank cannot serve whatever the pipes are: above a built tank's reach, or more of it than fits between
      // the least pressure at the lowest water level and the greatest at the usual one
      {
        const gls = jList.filter((j) => !pocketOf.has(j.id)).map((j) => num(j.elevation, 100)).sort((a, b) => a - b), built = builtWaterLevel(zoneSources);
        if (built !== null) {
          const over = gls.filter((g) => g > built - minRes - 0.3).length;
          if (over) warnings.push(`${over} junction(s) lie too high for the existing tank to give ${minRes} m — check their GL, then a booster on their branch`);
        } else {
          const room = maxRes - L.usual + L.lowest - minRes - 0.3;
          let most = 0;
          for (let lo = 0, hi = 0; hi < gls.length; hi++) { while (gls[hi] - gls[lo] > room) lo++; most = Math.max(most, hi - lo + 1); }
          if (gls.length > most) warnings.push(`${gls.length - most} junction(s) lie outside the ${room.toFixed(1)} m of ground one tank can keep between ${minRes} and ${maxRes} m — check their GL, then a PRV or booster, or another zone`);
        }
      }
      if (apartIn.has(zId)) {
        const a = apartIn.get(zId);
        warnings.push(`${a.junctions} junction(s) in ${a.parts} separate part(s) are not joined to the rest of this zone by any pipe — run Auto-Join (Tab 2) or draw the missing pipe, or they get no water`);
      }
      if (isGroundwater && lossPct > 11) warnings.push(`Groundwater loss ${lossPct}% > 11% ceiling (CPHEEO 2024 Table 2.7 S.No. 6, p. 76)`);
      const beyond = isExistingEsr ? zMld * 1000 / (3 * existingOhtKl) - 1 : 0;
      if (builtZone && beyond > 0.005) warnings.push(`Demand is ${(beyond * 100).toFixed(1)}% above three times the existing tank's ${existingOhtKl} KL (CPHEEO 2024 Sec. 12.11.2, p. 703; Annexure 12.1, p. 1129)`);
      if (isExistingEsr && requiredOhtKl > existingOhtKl * 1.08) warnings.push(`Existing ESR ${existingOhtKl} KL < required ${requiredOhtKl} KL — trim command area or supplement`);
      if (isExistingEsr && !builtZone && existingStagingM > 0 && existingStagingM < stagingM - 1) warnings.push(`Existing ESR staging ${existingStagingM}m < required ${stagingM}m — consider booster or lower zone`);

      zones.push({
        zoneId: zId, color, junctions: jList.length, pop: zPop, hsc,
        areaHa: 0, densityPpha: 0,
        demandMld: Number(zMld.toFixed(2)), demandKld: Number((zMld * 1000).toFixed(1)), demandLps: Number(zLps.toFixed(2)),
        minGl: Number(minGl.toFixed(2)), maxGl: Number(maxGl.toFixed(2)), glSpread: zSpread,
        siteGl, cmdLsl, stagingM: finalStagingM, requiredStagingM: stagingM,
        ohtKl: finalOhtKl, requiredOhtKl, isExistingEsr, existingOhtKl, extraOhtKl, existingStagingM,
        fireKld: Number(fireKld.toFixed(1)),
        existingTw, newWorkingTw, ...machinery, workingTw, standbyTw, totalTw: newWorkingTw + standbyTw,
        dmas, hasExistingSrc, warnings,
        rings: [], hull: [], labelPt: { x: cx, y: cy },
        why: {
          hi: whyHiParts.join(' • '),
          en: whyEnParts.join(' • '),
          tags: whyTags
        }
      });
    });

    // 5. Build PravaahForge-Style Guaranteed ZERO-OVERLAP & Barrier-Respecting Planar Regions (DMA fine + Parent OZ union!)
    const nodeDmaObj = Object.fromEntries(nodeDma);
    if (ZoneGeom && ZoneGeom.buildNonOverlappingRegions) {
      const reg = ZoneGeom.buildNonOverlappingRegions(network, nodeDmaObj, dmaToOz);
      zones.forEach((z) => {
        const pz = reg.parent[z.zoneId];
        if (pz && pz.rings && pz.rings.length) {
          z.rings = pz.rings;
          z.hull = pz.hull;
          z.areaHa = pz.areaHa;
          z.labelPt = pz.labelPt;
          z.densityPpha = Math.round(z.pop / Math.max(0.1, z.areaHa));
        }
        z.dmas.forEach((d) => {
          const fd = reg.fine[d.dmaId];
          if (fd && fd.rings && fd.rings.length) {
            d.rings = fd.rings;
            d.hull = fd.hull;
            d.areaHa = fd.areaHa;
            d.labelPt = fd.labelPt;
          }
        });
      });
    }

    // 5b. Snap Proposed OHT coordinates cleanly inside their OZ right beside the central road junction (z.labelPt)!
    const zoneById = new Map(zones.map((z) => [z.zoneId, z]));
    const Dpr = suggestedOhts.length ? getPart('WaterDpr', './dpr_water.js') : null;
    const pipeRates = Dpr ? Dpr.computeWaterDpr(null, null, null, o.sor || {}, '').sor.pipeRates : null; // with the user's own rates
    // The pipes of one zone designed with its tank at a place: junctions short of pressure and above the limit, cost of the pipes.
    // Large networks would keep the user waiting: once this many junctions were designed the tanks stay in the middle.
    let budget = num(o.siteBudget, 15000);
    const designZone = (so, z, jList, at, staging) => {
      const WD = getPart('WaterDesign', './design.js');
      if (!WD || budget < jList.length) return null;
      budget -= jList.length;
      const inside = new Set(jList.map((j) => j.id)), gl = num(at.elevation, 100), maxStg = Math.max(12, num(o.maxStagingM, 25)), plan = { ok: true, zones: [z], nodeZone: {}, nodeDma: {} };
      jList.forEach((j) => { plan.nodeZone[j.id] = so.zoneId; });
      const part = {
        settings: {}, nodes: jList.map((j) => Object.assign({}, j, { demand: flowLps(j.id) })),
        links: (network.links || []).filter((l) => inside.has(l.from) && inside.has(l.to)).map((l) => Object.assign({}, l))
      };
      plan.suggestedOhts = [Object.assign({}, so, { x: at.x + 6, y: at.y - 6, elevation: gl, stagingM: staging || Math.max(12, Math.min(maxStg, Math.round(z.cmdLsl - gl))) })];
      applyZoningToNetwork(part, plan, true);
      const tank = part.nodes.find((n) => n.isSuggested);
      if (!tank) return null;
      // Pieces of the zone that no pipe joins to this place get no water from it: counted, not designed
      const beside = new Map(part.nodes.map((n) => [n.id, []])), reached = new Set([tank.id]), next = [tank.id];
      part.links.forEach((l) => { beside.get(l.from).push(l.to); beside.get(l.to).push(l.from); });
      while (next.length) beside.get(next.pop()).forEach((id) => { if (!reached.has(id)) { reached.add(id); next.push(id); } });
      const dry = part.nodes.length - reached.size;
      part.nodes = part.nodes.filter((n) => reached.has(n.id));
      part.links = part.links.filter((l) => reached.has(l.from));
      const d = WD.runWaterDesign(part, Object.assign({}, o, { enablePrvSuggest: false, mainOutMinHeadM: 0 }), null, { oneRound: true }); // places are only compared
      if (!d.ok) return null;
      return { low: dry + d.shortfallReasons.length, high: d.outside ? d.outside.high : 0, staging: tank.stagingM, pipes: Dpr.computeWaterDpr(part, null, null, o.sor || {}, '').costs.pipeCost };
    };
    suggestedOhts.forEach((so) => {
      if (so.beside) return;
      const z = zoneById.get(so.zoneId);
      const jList = byZone.get(so.zoneId) || [];
      if (!z || !z.labelPt || !jList.length) return;
      let nearJ = jList[0], bestD2 = Infinity, siteHeight = 0;
      for (let i = 0; i < jList.length; i++) {
        const d2 = (jList[i].x - z.labelPt.x) ** 2 + (jList[i].y - z.labelPt.y) ** 2;
        if (d2 < bestD2) { bestD2 = d2; nearJ = jList[i]; }
      }
      if (o.siteByCost !== false && pipeRates && nearJ.type === 'junction') {
        // Tube wells the user has placed in this zone: their rising mains lead to the tank, wherever it stands
        const wells = (network.tubewells || []).filter((t) => !t.isAuto && Number.isFinite(t.x) && Number.isFinite(t.y)).map((t) => ({ t, at: jList.reduce((b, n) => { const d = (n.x - t.x) ** 2 + (n.y - t.y) ** 2; return d < b.d ? { d, n } : b; }, { d: Infinity, n: null }) }))
          .filter(({ t, at }) => at.n && !(network.nodes || []).some((n) => n.type === 'junction' && nodeZone.get(n.id) !== so.zoneId && (n.x - t.x) ** 2 + (n.y - t.y) ** 2 < at.d))
          .map(({ t, at }) => ({ id: at.n.id, lps: Math.max(5, num(t.dischargeLpm, 1500) / 60) }));
        const site = chooseTankSite({
          wells, js: jList, adj, byId: nodeMap, inZone: (id) => nodeZone.get(id) === so.zoneId, lps: flowLps, centre: nearJ, kl: so.ohtCapKl,
          minP: minRes, maxP: Math.max(minRes + 4, num(o.maxPressureM, 28)), maxStaging: Math.max(12, num(o.maxStagingM, 25)), peakFactor: num(o.peakFactor, 0) >= 1 ? num(o.peakFactor) : 2.5,
          rates: pipeRates, ratePerKl: num(o.sor && o.sor.ohtRatePerKl, 24500), design: (at, staging) => designZone(so, z, jList, at, staging)
        });
        if (site) {
          const lakh = (site.saving / 1e5).toFixed(1), gl = num(site.at.elevation, 100).toFixed(1), same = site.at === nearJ;
          so.site = { compared: site.compared, designed: site.designed, savingInr: site.saving, central: same, wells: wells.length };
          z.why.hi += ` • टंकी की जगह: ${site.compared} जगहों की तुलना में ${same ? 'ज़ोन के बीच वाली ही ठीक' : `यह बेहतर, GL ${gl} m, ऊँचाई ${site.staging} m${site.saving > 0 ? `; बीच में रखने से पाइप और टंकी लगभग ₹${lakh} लाख सस्ती` : ''}${site.reach > 0 ? `; ${site.reach} और जंक्शन सही दबाव में` : ''}`}`;
          z.why.en += ` • Site of the tank: ${site.compared} places compared, ${same ? 'the middle of the zone is as good as any' : `this one is better, GL ${gl} m, ${site.staging} m high${site.saving > 0 ? `; pipes and tank about Rs ${lakh} lakh cheaper than in the middle` : ''}${site.reach > 0 ? `; ${site.reach} more junction(s) within the pressure limits` : ''}`}`;
          if (wells.length) { z.why.hi += ` (आपके ${wells.length} ट्यूबवेल की rising main भी गिनी गई)`; z.why.en += ` (the rising mains of your ${wells.length} tube well(s) are counted)`; }
          if (!same) { z.why.hi += '; ज़मीन मिलने की जाँच आप करें'; z.why.en += '; check that the land can be had'; }
          if (!same) { nearJ = site.at; siteHeight = site.staging; }
        }
      }
      const candX = nearJ.x + 6;
      const candY = nearJ.y - 6;
      const useOffset = !segCrossesBarrier(nearJ.x, nearJ.y, candX, candY);
      so.x = Number((useOffset ? candX : nearJ.x).toFixed(1));
      so.y = Number((useOffset ? candY : nearJ.y).toFixed(1));
      so.elevation = Number(num(nearJ.elevation, so.elevation).toFixed(1));
      z.siteGl = so.elevation;
      const maxStg = Math.max(12, num(o.maxStagingM, 25));
      so.stagingM = siteHeight || Math.max(12, Math.min(maxStg, Math.round(z.cmdLsl - so.elevation)));
      z.stagingM = so.stagingM;
      // The reason of the zone was written before the place was known
      const height = (text) => text.replace(/(Prop-OHT-\d+ \([\d.,]+ KL @ )[\d.]+m\)/g, (_, before) => `${before}${so.stagingM}m)`);
      z.why.hi = height(z.why.hi);
      z.why.en = height(z.why.en);
    });

    // 6. Cross-zone & cross-DMA boundary pipes (PravaahForge rule: ONLY non-tree, non-barrier cross pipes get closed valves ⊗!)
    const boundaryPipes = [];
    const boundaryValves = [];
    links.forEach((l) => {
      if (l.status === 'closed') return;
      const z1 = nodeZone.get(l.from), z2 = nodeZone.get(l.to);
      const d1 = nodeDma.get(l.from), d2 = nodeDma.get(l.to);
      const diffOz = z1 && z2 && z1 !== z2;
      const diffDma = !diffOz && d1 && d2 && d1 !== d2 && !treeLinkIds.has(l.id);
      if (diffOz || diffDma) {
        if (diffOz) boundaryPipes.push(l.id);
        if (barrierBlockedSet.has(l.id)) return; // Barrier line itself marks separation cleanly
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
      cityPop,
      loads,
      basis: o.basis || null, // { lpcd, floatingPct, lossPct, mld, midPop (people of the town in 15 years), year }: what the demand was made from, for the capacity statement
      balanceShare: massBalanceShare(fillHours, o.pattern24),
      storageShare,
      fireInside, // is the fire water part of the zones' demand?
      ohtRoundKl: Math.max(25, num(o.ohtCapacityRoundKl, 50)),
      totalDemandMld: Number(effTotalMld.toFixed(2)),
      storageSharePct: Math.round(storageShare * 100),
      zones,
      suggestedOhts,
      nodeZone: Object.fromEntries(nodeZone),
      nodeDma: nodeDmaObj,
      boundaryPipes,
      boundaryValves,
      barrierBlocked,
      nearGaps: qa.nearGaps || [],
      growWay: growWays.has('side') ? (growWays.has('together') ? 'mixed' : 'side') : growWays.has('together') ? 'together' : ''
    };
  }

  /** Diameter whose water between the lowest and the full level is the tank's capacity. */
  const tankDiameter = (kl, levels = tankLevels(kl)) => Number(Math.sqrt((kl / (levels.full - levels.lowest)) * 4 / Math.PI).toFixed(2));

  /** Capacity entered for a tank: its diameter and water depths follow from it. */
  function setTankCapacity(tank, kl) {
    tank.ohtCapKl = kl;
    if (tank.type === 'tank') setTankLevels(tank, tankLevels(kl)); else tank.diameter = tankDiameter(kl);
  }

  /**
   * Existing or proposed, as chosen by the user. Only a tank that zoning itself suggested goes back to being a suggestion
   * (the next zoning run replaces those); a drawn or hand-placed tank stays in the network either way.
   */
  function setTankStatus(tank, existing) {
    if (tank.isSuggested) tank.fromZoning = true;
    tank.isExisting = existing;
    tank.isSuggested = !existing && tank.fromZoning === true;
    tank.label = String(tank.label || '').replace(existing ? /^Proposed\s+/i : /^Existing\s+/i, existing ? 'Existing ' : 'Proposed ');
    // The size of a new tank follows from the demand until the user enters one; that of a built tank is a fact
    tank.capAuto = !existing && !tank.isSuggested;
    delete tank.ownByLock;
    if (existing) Object.values(LOCK_KEY).forEach((k) => delete tank[k]);
  }

  /**
   * Whether the user has fixed this figure of a tank ('staging' or 'capacity'), so that no design and no zoning changes it.
   * The height and the capacity of a built tank are facts and need no lock.
   */
  const LOCK_KEY = { staging: 'lockStaging', capacity: 'lockCapacity' };
  const isTankLocked = (tank, what) => tank[LOCK_KEY[what]] === true;

  /**
   * Locks or frees the height or the capacity of a new tank. The next zoning run replaces the tanks it has suggested, so one with a
   * lock becomes the user's own and stays where it is; without any lock it goes back to being a suggestion. A capacity that is
   * freed follows from the demand again (sizeAutoTanks).
   */
  function setTankLock(tank, what, on) {
    if (on) tank[LOCK_KEY[what]] = true; else delete tank[LOCK_KEY[what]];
    if (tank.isExisting === true) return;
    // ownByLock: a mere lock changes no result, so a design made before it stays up to date (State.designStamp)
    if (on && tank.isSuggested) Object.assign(tank, { fromZoning: true, isSuggested: false, capAuto: true }, tank.isExisting === undefined ? { isExisting: false, ownByLock: true } : null);
    if (what === 'capacity') tank.capAuto = !on && tank.type === 'tank';
    if (!on && tank.fromZoning && !Object.values(LOCK_KEY).some((k) => tank[k])) {
      tank.isSuggested = true;
      if (tank.ownByLock) { delete tank.isExisting; delete tank.ownByLock; }
    }
  }

  /**
   * KL that a zone's tanks lack, counted from the rounded capacity the zone asks for, when `kl` is less than the need itself; else 0.
   * A capacity between the two is enough.
   */
  function shortOfNeed(plan, z, kl) {
    const asked = num(z.requiredOhtKl, num(z.ohtKl)), exact = Number.isFinite(z.demandKld) && Number.isFinite(z.fireKld) && plan.storageShare > 0 ? storageNeedKl(z.demandKld, z.fireKld, plan.storageShare, plan.fireInside) : asked;
    return kl < Math.min(asked, exact) - 0.5 ? Math.round(asked - kl) : 0;
  }

  /** The tanks a zoning plan asks for that do not stand on the map yet. */
  function unplacedTanks(network, plan) {
    const nodes = ((network && network.nodes) || []).filter((n) => n.type !== 'junction');
    return ((plan && plan.suggestedOhts) || []).filter((so) => !nodes.some((n) => n.id === so.id || n.label === so.label));
  }

  /** The junction beside a tank: { node, d } in metres, or null. */
  function nearestJunction(network, tank) {
    let best = null;
    (network.nodes || []).forEach((n) => {
      if (n.type !== 'junction') return;
      const d = Spatial.dist2D(n.x, n.y, tank.x, tank.y);
      if (!best || d < best.d) best = { node: n, d };
    });
    return best;
  }

  /** Tanks that the user put on the map and that no pipe joins to anything. */
  function looseTanks(network) {
    const joined = new Set((network.links || []).flatMap((l) => [l.from, l.to]));
    return (network.nodes || []).filter((n) => (n.type === 'tank' || n.type === 'reservoir') && !joined.has(n.id));
  }

  /** Joins a tank to the junction beside it by a pipe for its peak outflow. Returns { link, node } or null. */
  function joinTank(network, tank) {
    const near = nearestJunction(network, tank);
    if (!near) return null;
    const lps = network.nodes.reduce((q, n) => q + (n.type === 'junction' ? num(n.demand, 0) : 0), 0) / Math.max(1, network.nodes.filter((n) => n.type !== 'junction').length);
    const mm = Math.sqrt((4 * Math.max(5, lps) * 2.5 / 1000) / (Math.PI * 1.4)) * 1000; // at most 1.4 m/s at the peak; the design sizes it again
    const ids = new Set((network.links || []).map((l) => l.id));
    let k = 1;
    while (ids.has(`TJ_${tank.id}_${k}`)) k++;
    const link = {
      id: `TJ_${tank.id}_${k}`, type: 'pipe', label: `OHT-Feed-${String(tank.label || tank.id).replace(/^(Existing|Proposed)\s+/i, '')}`,
      from: tank.id, to: near.node.id, length: Math.max(5, Number(near.d.toFixed(1))),
      diameter: [150, 200, 250, 300, 350, 400, 450, 500, 600].find((d) => d >= mm) || 600, roughness: 140, material: 'DI K-9', status: 'open'
    };
    network.links.push(link);
    return { link, node: near.node };
  }

  /**
   * Capacity of the user's own new tanks (capAuto) from the demand. With a zoning plan: what the tank's zone needs beyond the
   * other tanks in it (built ones and those with an entered capacity), shared equally by the new ones. Without one: the same for
   * the whole network, shared by the demand of the junctions nearest to each. capSpare: the other tanks already hold enough.
   * o: { totalPop, cityPop, fillHours, pattern24, roundKl, scale (demand of the design year / demand on the junctions) }. Returns their number.
   */
  function sizeAutoTanks(network, plan, o) {
    const all = ((network && network.nodes) || []).filter((n) => n.type === 'tank' || n.type === 'reservoir');
    const auto = all.filter((t) => t.capAuto && t.type === 'tank' && t.isExisting !== true);
    if (!auto.length) return 0;
    const opt = o || {}, round = Math.max(25, num(opt.roundKl, 50));
    const set = (t, left, part) => {
      const kl = Math.max(50, Math.ceil(Math.max(0, left) * part / round - 1e-6) * round);
      t.capSpare = left <= 0;
      if (num(t.ohtCapKl) !== kl) setTankCapacity(t, kl);
    };
    const zones = new Map(((plan && plan.zones) || []).map((z) => [z.zoneId, z]));
    const zoneOf = new Map(all.map((t) => {
      const l = (network.links || []).find((q) => q.from === t.id || q.to === t.id), beside = l ? null : nearestJunction(network, t);
      const id = plan && plan.nodeZone ? plan.nodeZone[l ? (l.from === t.id ? l.to : l.from) : beside && beside.node.id] : null;
      return [t, zones.has(id) ? id : null];
    }));
    const held = (list) => list.reduce((q, t) => q + (auto.includes(t) ? 0 : num(t.ohtCapKl, 0)), 0);
    const rest = auto.filter((t) => !zoneOf.get(t));
    new Set(auto.map((t) => zoneOf.get(t)).filter(Boolean)).forEach((id) => {
      const z = zones.get(id), inIt = all.filter((t) => zoneOf.get(t) === id), mine = inIt.filter((t) => auto.includes(t));
      mine.forEach((t) => set(t, num(z.requiredOhtKl, num(z.ohtKl)) - held(inIt), 1 / mine.length));
    });
    if (rest.length) {
      const lps = new Map(rest.map((t) => [t, 0]));
      let total = 0;
      network.nodes.forEach((j) => {
        const q = j.type === 'junction' ? num(j.demand, 0) * num(opt.scale, 1) : 0;
        if (!(q > 0)) return;
        const t = rest.reduce((b, k) => (Spatial.dist2D(k.x, k.y, j.x, j.y) < Spatial.dist2D(b.x, b.y, j.x, j.y) ? k : b), rest[0]);
        lps.set(t, lps.get(t) + q); total += q;
      });
      if (!total) return 0;
      const pop = Math.max(0, num(opt.totalPop)), city = Math.max(1, pop, num(opt.cityPop));
      const fireKld = getPart('Population', '../common/population.js').fireKld(city) * (pop / city);
      const need = storageNeedKl(total * 86.4, fireKld, computeMassBalanceShare(opt.fillHours, opt.pattern24), false) - held(all);
      rest.forEach((t) => set(t, need, lps.get(t) / total));
    }
    return auto.length;
  }

  /**
   * How the capacity of a tank follows from its zone's demand, step by step. tank: a tank of the network, or { zone } for one that
   * is only proposed. Returns { zone, steps: [{ key, hi, en, calc, value, unit, sum }], required, left, mine, given, short } or
   * { missing: 'zoning' | 'basis' | 'zone' } where there is nothing to work it out from.
   */
  function capacityStatement(network, plan, tank) {
    if (!plan || !Array.isArray(plan.zones) || !plan.zones.length) return { missing: 'zoning' };
    const all = ((network && network.nodes) || []).filter((n) => n.type === 'tank' || n.type === 'reservoir');
    const zoneOf = (t) => {
      const l = (network.links || []).find((q) => q.from === t.id || q.to === t.id), beside = l ? null : nearestJunction(network, t);
      return (plan.nodeZone || {})[l ? (l.from === t.id ? l.to : l.from) : beside && beside.node.id];
    };
    const node = all.find((t) => t.id === tank.id), id = node ? zoneOf(node) || node.zone : tank.zone, z = plan.zones.find((q) => q.zoneId === id);
    if (!z) return { missing: 'zone' };
    const b = plan.basis;
    if (!b || !Number.isFinite(z.demandKld)) return { missing: 'basis' };
    const P = getPart('Population', '../common/population.js'), n = (v, d = 0) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: d });
    const home = z.pop * b.lpcd / 1000, visitors = z.pop * b.floatingPct / 100 * 45 / 1000, lost = (home + visitors) * b.lossPct / 100;
    const cityFire = P.fireKld(plan.cityPop), fire = cityFire * z.pop / Math.max(1, plan.cityPop), used = home + visitors + lost, total = used + fire;
    const share = plan.storageShare, balance = used * share, third = fire / 3, need = storageNeedKl(total, fire, share);
    const steps = [
      { key: 'people', hi: `ज़ोन की ${b.floatingIn ? 'स्थायी ' : ''}आबादी, वर्ष ${b.year}`, en: `${b.floatingIn ? 'Resident people' : 'People'} of the zone, ${b.year}`, calc: b.floatingIn ? `${n(z.pop * (1 + b.floatingPct / 100))} ÷ ${n(1 + b.floatingPct / 100, 2)}` : '', value: z.pop, unit: '' },
      { key: 'home', hi: 'घरेलू मांग', en: 'Domestic demand', calc: `${n(z.pop)} × ${n(b.lpcd, 1)} ÷ 1000`, value: home, unit: 'KL/d' },
      { key: 'visitors', hi: `बाहर से आने वाले (${n(b.floatingPct, 1)}%)`, en: `Floating population (${n(b.floatingPct, 1)}%)`, calc: `${n(z.pop)} × ${n(b.floatingPct, 1)}% × 45 ÷ 1000`, value: visitors, unit: 'KL/d' },
      { key: 'lost', hi: `वितरण की हानि (${n(b.lossPct, 1)}%)`, en: `Losses in distribution (${n(b.lossPct, 1)}%)`, calc: `(${n(home)} + ${n(visitors)}) × ${n(b.lossPct, 1)}%`, value: lost, unit: 'KL/d' },
      { key: 'used', hi: 'रोज़ की मांग, आग के पानी के बिना', en: 'Demand of a day without the fire water', calc: '', value: used, unit: 'KL/d', sum: true },
      { key: 'balance', hi: 'संतुलन का पानी', en: 'Balancing storage', calc: `${n(used)} × ${n(share * 100, 1)}%`, value: balance, unit: 'KL' },
      { key: 'fire', hi: 'आग का पानी, ज़ोन का हिस्सा', en: "Fire demand, the zone's share", calc: `${n(cityFire)} × ${n(z.pop)} ÷ ${n(plan.cityPop)}`, value: fire, unit: 'KL/d' },
      { key: 'third', hi: 'आग का भंडार, एक-तिहाई', en: 'Fire storage, one third', calc: `${n(fire)} ÷ 3`, value: third, unit: 'KL' },
      { key: 'need', hi: 'ज़रूरत', en: 'Needed', calc: `${n(balance)} + ${n(third)}`, value: need, unit: 'KL', sum: true },
      { key: 'round', hi: `ज़ोन की क्षमता, ${plan.ohtRoundKl} KL के ऊपरी गुणक में`, en: `Capacity of the zone, rounded up to ${plan.ohtRoundKl} KL`, calc: '', value: num(z.requiredOhtKl), unit: 'KL', sum: true }
    ];
    // What the zone's other tanks hold; the new ones without a capacity of their own share the rest
    const inZone = all.filter((t) => zoneOf(t) === id || (!zoneOf(t) && t.zone === id)), sharing = inZone.filter((t) => t.capAuto && t.isExisting !== true);
    const others = inZone.filter((t) => t !== node && !(node && node.capAuto && sharing.includes(t)));
    others.forEach((t) => steps.push({ key: 'other', hi: `घटाएँ: ${t.label}`, en: `Less: ${t.label}`, calc: '', value: -num(t.ohtCapKl), unit: 'KL' }));
    const left = Math.max(0, num(z.requiredOhtKl) - others.reduce((q, t) => q + num(t.ohtCapKl), 0));
    if (others.length) steps.push({ key: 'left', hi: 'बाकी ज़रूरत', en: 'Still needed', calc: '', value: left, unit: 'KL', sum: true });
    const parts = node && node.capAuto ? Math.max(1, sharing.length) : 1, mine = Math.max(50, Math.ceil(left / parts / plan.ohtRoundKl - 1e-6) * plan.ohtRoundKl);
    if (parts > 1) steps.push({ key: 'part', hi: `${parts} नई टंकियों में बराबर`, en: `Shared by ${parts} new tanks`, calc: `${n(left)} ÷ ${parts}`, value: mine, unit: 'KL', sum: true });
    const due = Math.max(0, need - others.reduce((q, t) => q + num(t.ohtCapKl), 0)) / parts; // before rounding up
    const given = node ? num(node.ohtCapKl) : num(z.isExistingEsr ? z.extraOhtKl : z.ohtKl);
    return {
      zone: id, steps, required: num(z.requiredOhtKl), need, left, mine, given, short: Math.max(0, Math.round(due - given)), due,
      entered: Boolean(node && !node.capAuto && !node.isSuggested && node.isExisting !== true),
      balancePct: plan.balanceShare * 100, sharePct: share * 100,
      outdated: Math.abs(total - z.demandKld) > Math.max(1, 0.005 * total), // other people or rates than the zoning was made with
      // Zones made before the fire water was left out of the balancing storage: their capacity is larger than the need
      oldRule: Math.ceil(need / plan.ohtRoundKl) * plan.ohtRoundKl < num(z.requiredOhtKl) && Math.abs(total * share + third - num(z.requiredOhtKl)) <= plan.ohtRoundKl
    };
  }

  function applyZoningToNetwork(network, plan, placeSuggestedOhts = false) {
    if (!network || !plan || !plan.ok) return;
    const zColor = new Map(plan.zones.map((z) => [z.zoneId, z.color])), zCwr = new Map(plan.zones.map((z) => [z.zoneId, num(z.cwrKl)]));

    // 1. Always remove any stale Proposed (isSuggested) OHTs & their feeder links from previous zoning runs,
    //    and reopen any previously auto-closed OZ boundary isolation valves before applying fresh zoning!
    const staleIds = new Set((network.nodes || []).filter((n) => n.isSuggested).map((n) => n.id));
    if (staleIds.size) {
      network.nodes = network.nodes.filter((n) => !staleIds.has(n.id));
      network.links = (network.links || []).filter((l) => !staleIds.has(l.from) && !staleIds.has(l.to));
    }
    (network.links || []).forEach((l) => {
      if (l._autoOzValve) {
        l.status = 'open';
        delete l._autoOzValve;
      }
    });

    (network.nodes || []).forEach((n) => {
      if (plan.nodeZone[n.id]) {
        n.zone = plan.nodeZone[n.id];
        n.zoneColor = zColor.get(n.zone);
        if (n.type !== 'junction') n.cwrKl = zCwr.get(n.zone) || 0;
      }
      if (plan.nodeDma[n.id]) n.dma = plan.nodeDma[n.id];
    });
    (network.links || []).forEach((l) => {
      const z1 = plan.nodeZone[l.from];
      if (z1) { l.zone = z1; l.zoneColor = zColor.get(z1); }
    });

    // 2. Place Proposed OHTs with flow-sized twin feeder outlets!
    if (placeSuggestedOhts && Array.isArray(plan.suggestedOhts)) {
      const junctions = network.nodes.filter((n) => n.type === 'junction');
      const feederDias = [250, 300, 350, 400, 450, 500, 600];
      // Group junctions by the open pipe network they sit on; note which groups already have a source
      const grpAdj = new Map(network.nodes.map((n) => [n.id, []]));
      network.links.forEach((l) => {
        if (l.status === 'closed' || !grpAdj.has(l.from) || !grpAdj.has(l.to)) return;
        grpAdj.get(l.from).push(l.to); grpAdj.get(l.to).push(l.from);
      });
      const grpOf = new Map(), grpHasSrc = [];
      network.nodes.forEach((n0) => {
        if (grpOf.has(n0.id)) return;
        const g = grpHasSrc.length;
        grpHasSrc.push(false); grpOf.set(n0.id, g);
        const byId = [n0.id];
        while (byId.length) {
          const u = byId.pop();
          grpAdj.get(u).forEach((v) => { if (!grpOf.has(v)) { grpOf.set(v, g); byId.push(v); } });
        }
      });
      network.nodes.forEach((n) => { if (n.type !== 'junction') grpHasSrc[grpOf.get(n.id)] = true; });
      plan.suggestedOhts.forEach((so) => {
        if (!unplacedTanks(network, { suggestedOhts: [so] }).length) return;
        const tankNode = {
          id: so.id, type: 'tank', label: so.label,
          x: so.x, y: so.y,
          elevation: Number((so.elevation + so.stagingM).toFixed(1)),
          groundGl: Number(so.elevation.toFixed(1)),
          demand: 0, zone: so.zoneId, zoneColor: zColor.get(so.zoneId),
          ohtCapKl: so.ohtCapKl, stagingM: so.stagingM, cwrKl: zCwr.get(so.zoneId) || 0, isSuggested: true
        };
        setTankLevels(tankNode, tankLevels(so.levelsOfKl || so.ohtCapKl)); // a second tank beside a built one stands at its water level
        network.nodes.push(tankNode);

        // Pick up to 2 well-spaced nearby junctions in this OZ for twin OHT feeder outlets (cuts exit velocity & headloss in half!)
        const zCands = [];
        for (let i = 0; i < junctions.length; i++) {
          const j = junctions[i];
          if (j.zone !== so.zoneId) continue;
          zCands.push({ j, d: Spatial.dist2D(j.x, j.y, so.x, so.y) });
        }
        zCands.sort((a, b) => a.d - b.d);
        // Feed the zone's largest pipe network that has no source yet, not whichever stub happens to be nearest
        const grpCnt = new Map();
        zCands.forEach((c) => { const g = grpOf.get(c.j.id); if (!grpHasSrc[g]) grpCnt.set(g, (grpCnt.get(g) || 0) + 1); });
        if (grpCnt.size) {
          const mainG = Array.from(grpCnt).sort((a, b) => b[1] - a[1])[0][0];
          const keep = zCands.filter((c) => grpOf.get(c.j.id) === mainG);
          zCands.length = 0;
          keep.forEach((c) => zCands.push(c));
        }
        const feedTargets = [];
        if (zCands.length) {
          feedTargets.push(zCands[0]);
          const maxTwinDist = Math.max(180, zCands[0].d * 2.5);
          for (let k = 1; k < Math.min(zCands.length, 60); k++) {
            if (zCands[k].d > maxTwinDist) break;
            if (Spatial.dist2D(zCands[k].j.x, zCands[k].j.y, zCands[0].j.x, zCands[0].j.y) >= 25) {
              feedTargets.push(zCands[k]);
              break;
            }
          }
        }
        const qPeakM3s = (Math.max(5, num(so.demandLps, 20)) * 2.5) / 1000;
        const perBranchQ = qPeakM3s / Math.max(1, feedTargets.length);
        const reqDmm = Math.sqrt((4 * perBranchQ) / (Math.PI * 1.4)) * 1000; // target <= 1.4 m/s outlet velocity
        const feedDia = feederDias.find((d) => d >= reqDmm) || 500;
        feedTargets.forEach((ft, idx) => {
          network.links.push({
            id: idx === 0 ? `CON_${so.id}` : `CON_${so.id}_${idx + 1}`,
            type: 'pipe',
            label: idx === 0 ? `OHT-Feed-${so.zoneId}` : `OHT-Feed-${so.zoneId}-${idx + 1}`,
            from: tankNode.id, to: ft.j.id, length: Math.max(15, Math.round(ft.d)),
            diameter: feedDia, roughness: 140, material: 'DI K-9', status: 'open',
            zone: so.zoneId, zoneColor: zColor.get(so.zoneId)
          });
        });
      });
    }

    // 3. Safe Hydraulic Isolation of Sourced OZs: close cross-OZ boundary valves so high-GL OHTs never flood low-GL OZs!
    const nodeMap = new Map(network.nodes.map((n) => [n.id, n]));
    const sourcedZones = new Set();
    const sources = [];
    network.nodes.forEach((n) => {
      if (n.type !== 'junction') {
        sources.push(n);
        const z = n.zone || plan.nodeZone[n.id];
        if (z) sourcedZones.add(z);
      }
    });

    if (sourcedZones.size >= 2) {
      const computeReachable = () => {
        const adj = new Map();
        for (let i = 0; i < network.links.length; i++) {
          const l = network.links[i];
          if (l.status === 'closed') continue;
          if (!adj.has(l.from)) adj.set(l.from, []);
          if (!adj.has(l.to)) adj.set(l.to, []);
          adj.get(l.from).push(l.to);
          adj.get(l.to).push(l.from);
        }
        const vis = new Set();
        const stack = [];
        sources.forEach((s) => { vis.add(s.id); stack.push(s.id); });
        while (stack.length) {
          const u = stack.pop();
          const nb = adj.get(u);
          if (!nb) continue;
          for (let i = 0; i < nb.length; i++) {
            if (!vis.has(nb[i])) { vis.add(nb[i]); stack.push(nb[i]); }
          }
        }
        return vis;
      };

      const preReach = computeReachable();
      const closedValves = [];
      network.links.forEach((l) => {
        if (l.status === 'closed') return;
        const n1 = nodeMap.get(l.from), n2 = nodeMap.get(l.to);
        if (!n1 || !n2) return;
        const z1 = n1.zone || plan.nodeZone[n1.id];
        const z2 = n2.zone || plan.nodeZone[n2.id];
        if (z1 && z2 && z1 !== z2 && sourcedZones.has(z1) && sourcedZones.has(z2)) {
          l.status = 'closed';
          l._autoOzValve = true;
          closedValves.push(l);
        }
      });

      // Exact O(E α(V)) Union-Find connectivity safeguard: guarantees 100% of previously-reachable junctions stay watered
      // (essential on tree-like DXF networks!), choosing the best HGL-matching boundary valve whenever a sub-branch must reconnect!
      if (closedValves.length) {
        const ufParent = new Map();
        const find = (x) => {
          let r = x;
          while (ufParent.get(r) !== r) r = ufParent.get(r);
          while (ufParent.get(x) !== r) { const nx = ufParent.get(x); ufParent.set(x, r); x = nx; }
          return r;
        };
        const compHasSrc = new Map();
        const compSrcHgl = new Map();
        const compGlSum = new Map();
        const compGlCnt = new Map();
        const compNeedsWater = new Map();

        network.nodes.forEach((n) => {
          ufParent.set(n.id, n.id);
          const isSrc = n.type !== 'junction';
          compHasSrc.set(n.id, isSrc);
          if (isSrc) {
            const hgl = n.type === 'reservoir'
              ? num(n.head, num(n.elevation, 100) + 20)
              : num(n.elevation, 100) + Solver.firstDepth(n);
            compSrcHgl.set(n.id, hgl);
          } else {
            compGlSum.set(n.id, num(n.elevation, 100));
            compGlCnt.set(n.id, 1);
            compNeedsWater.set(n.id, preReach.has(n.id));
          }
        });

        const unite = (a, b) => {
          const ra = find(a), rb = find(b);
          if (ra === rb) return;
          ufParent.set(rb, ra);
          const srcA = compHasSrc.get(ra), srcB = compHasSrc.get(rb);
          if (srcA || srcB) {
            compHasSrc.set(ra, true);
            if (!srcA && srcB) compSrcHgl.set(ra, compSrcHgl.get(rb));
          }
          compGlSum.set(ra, (compGlSum.get(ra) || 0) + (compGlSum.get(rb) || 0));
          compGlCnt.set(ra, (compGlCnt.get(ra) || 0) + (compGlCnt.get(rb) || 0));
          compNeedsWater.set(ra, Boolean(compNeedsWater.get(ra) || compNeedsWater.get(rb)));
        };

        network.links.forEach((l) => {
          if (l.status !== 'closed' && ufParent.has(l.from) && ufParent.has(l.to)) unite(l.from, l.to);
        });

        // Iteratively reconnect every unsourced sub-branch using the valve whose source HGL best matches the branch's GL (+23.5m ideal!)
        // (Guarantees 100% of previously-reachable junctions stay watered even on pure tree-like DXF networks — never spawns extra OHTs!)
        let progress = true;
        while (progress) {
          progress = false;
          const bestValveForComp = new Map();
          for (let i = 0; i < closedValves.length; i++) {
            const l = closedValves[i];
            if (l.status !== 'closed') continue;
            const r1 = find(l.from), r2 = find(l.to);
            if (r1 === r2) continue;
            const s1 = compHasSrc.get(r1), s2 = compHasSrc.get(r2);
            if (s1 === s2) continue;
            const srcR = s1 ? r1 : r2;
            const dryR = s1 ? r2 : r1;
            const dryAvgGl = (compGlSum.get(dryR) || 0) / Math.max(1, compGlCnt.get(dryR) || 1);
            const srcHgl = compSrcHgl.get(srcR) || (dryAvgGl + 23.5);
            const score = Math.abs((srcHgl - dryAvgGl) - 23.5);
            const prev = bestValveForComp.get(dryR);
            if (!prev || score < prev.score) bestValveForComp.set(dryR, { link: l, score });
          }
          bestValveForComp.forEach(({ link }, dryR) => {
            if (compHasSrc.get(find(dryR))) return;
            const r1 = find(link.from), r2 = find(link.to);
            if (r1 !== r2 && compHasSrc.get(r1) !== compHasSrc.get(r2)) {
              link.status = 'open';
              delete link._autoOzValve;
              unite(link.from, link.to);
              progress = true;
            }
          });
        }
      }
    }
  }

  /**
   * Reassign selected nodes (e.g. from Lasso / Multi-Selection) to an existing OZ or a brand-new OZ ('__NEW__'),
   * recomputing all CPHEEO stats, DMAs, OHT/CWR sizing, and guaranteed zero-overlap boundaries cleanly!
   */
  function reassignNodesToZone(network, prevPlan, nodeIds, targetZoneId, opts) {
    if (!network || !prevPlan || !prevPlan.nodeZone) return { ok: false, error: 'Run zoning first.' };
    const idList = Array.from(nodeIds || []);
    if (!idList.length) return { ok: false, error: 'No nodes selected.' };
    const nextMap = Object.assign({}, prevPlan.nodeZone);
    let destZone = String(targetZoneId || '').trim();
    if (!destZone || destZone === '__NEW__') {
      let maxNum = 0;
      Object.values(nextMap).forEach((z) => {
        const m = String(z).match(/(\d+)$/);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
      });
      destZone = `OZ-${maxNum + 1}`;
    }
    const touched = new Set([destZone]);
    idList.forEach((id) => {
      if (nextMap[id]) touched.add(nextMap[id]);
      nextMap[id] = destZone;
    });
    const res = runWaterZoning(network, Object.assign({}, opts, {
      customNodeZone: nextMap,
      manualEditZones: Array.from(touched),
      totalPop: (opts && opts.totalPop) || prevPlan.totalPop,
      cityPop: (opts && opts.cityPop) || prevPlan.cityPop,
      loads: (opts && opts.loads) || prevPlan.loads,
      basis: (opts && opts.basis) || prevPlan.basis,
      totalDemandMld: (opts && opts.totalDemandMld) || prevPlan.totalDemandMld,
      fireInside: opts && opts.totalDemandMld ? undefined : prevPlan.fireInside
    }));
    if (res.ok) res.editedZoneId = destZone;
    return res;
  }

  /**
   * Merge sourceZoneId into targetZoneId and cleanly fuse their zero-overlap boundaries & hydraulic stats!
   */
  function mergeZones(network, prevPlan, sourceZoneId, targetZoneId, opts) {
    if (!network || !prevPlan || !prevPlan.nodeZone) return { ok: false, error: 'Run zoning first.' };
    if (!sourceZoneId || !targetZoneId || sourceZoneId === targetZoneId) {
      return { ok: false, error: 'Pick two different zones to merge.' };
    }
    const nextMap = Object.assign({}, prevPlan.nodeZone);
    let moved = 0;
    Object.keys(nextMap).forEach((id) => {
      if (nextMap[id] === sourceZoneId) { nextMap[id] = targetZoneId; moved++; }
    });
    if (!moved) return { ok: false, error: `No nodes found in ${sourceZoneId}.` };
    return runWaterZoning(network, Object.assign({}, opts, {
      customNodeZone: nextMap,
      manualEditZones: [targetZoneId],
      totalPop: (opts && opts.totalPop) || prevPlan.totalPop,
      cityPop: (opts && opts.cityPop) || prevPlan.cityPop,
      loads: (opts && opts.loads) || prevPlan.loads,
      basis: (opts && opts.basis) || prevPlan.basis,
      totalDemandMld: (opts && opts.totalDemandMld) || prevPlan.totalDemandMld,
      fireInside: opts && opts.totalDemandMld ? undefined : prevPlan.fireInside
    }));
  }

  /**
   * Shortest street-pipe polyline route from a Tubewell site (twX, twY) to its ESR (esrNode)
   * + Exact Rising Main sizing & Joukowsky Water Hammer calculation!
   */
  function routeAndSizeRisingMain(network, tw, esrNode, adjCache) {
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const nodeMap = adjCache ? adjCache.nodeMap : new Map(nodes.map((n) => [n.id, n]));
    let adj = adjCache ? adjCache.adj : null;
    if (!adj) {
      adj = new Map(nodes.map((n) => [n.id, []]));
      links.forEach((l) => {
        if (adj.has(l.from) && adj.has(l.to)) {
          const w = Math.max(1, num(l.length, 40));
          adj.get(l.from).push({ to: l.to, w });
          adj.get(l.to).push({ to: l.from, w });
        }
      });
    }

    const nearestNode = (px, py) => {
      let best = null, bestD = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const d = Spatial.dist2D(px, py, n.x, n.y);
        if (d < bestD) { bestD = d; best = n; }
      }
      return { node: best, dist: bestD };
    };

    const rawDist = Spatial.dist2D(tw.x, tw.y, esrNode.x, esrNode.y);
    let points = [{ x: tw.x, y: tw.y }, { x: esrNode.x, y: esrNode.y }];
    let lengthM = tw.isCampusTw ? Math.max(15, Math.round(rawDist)) : Math.max(25, Math.round(rawDist * 1.12));

    if (!tw.isCampusTw && rawDist > 25 && nodes.length >= 2) {
      const sStart = nearestNode(tw.x, tw.y);
      const sEnd = nearestNode(esrNode.x, esrNode.y);
      if (sStart.node && sEnd.node && sStart.node.id !== sEnd.node.id && sStart.dist <= 120 && sEnd.dist <= 120) {
        // Dijkstra along existing street pipes for realistic road-routed rising main
        const dist = new Map([[sStart.node.id, 0]]);
        const prev = new Map();
        const heap = [{ id: sStart.node.id, d: 0 }];
        const push = (it) => {
          heap.push(it);
          let i = heap.length - 1;
          while (i > 0) {
            const p = (i - 1) >> 1;
            if (heap[p].d <= heap[i].d) break;
            [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
          }
        };
        const pop = () => {
          const top = heap[0], last = heap.pop();
          if (heap.length) {
            heap[0] = last;
            let i = 0;
            while (true) {
              let s = i, l = (i << 1) + 1, r = l + 1;
              if (l < heap.length && heap[l].d < heap[s].d) s = l;
              if (r < heap.length && heap[r].d < heap[s].d) s = r;
              if (s === i) break;
              [heap[i], heap[s]] = [heap[s], heap[i]]; i = s;
            }
          }
          return top;
        };
        let found = false;
        while (heap.length) {
          const cur = pop();
          if (cur.id === sEnd.node.id) { found = true; break; }
          if (cur.d > (dist.get(cur.id) ?? Infinity)) continue;
          const es = adj.get(cur.id) || [];
          for (let i = 0; i < es.length; i++) {
            const nd = cur.d + es[i].w;
            if (nd < (dist.get(es[i].to) ?? Infinity)) {
              dist.set(es[i].to, nd);
              prev.set(es[i].to, cur.id);
              push({ id: es[i].to, d: nd });
            }
          }
        }
        if (found) {
          const chain = [];
          let curId = sEnd.node.id;
          while (curId) { chain.push(nodeMap.get(curId)); curId = prev.get(curId); }
          chain.reverse();
          const pathPts = [{ x: tw.x, y: tw.y }].concat(chain.map((n) => ({ x: n.x, y: n.y }))).concat([{ x: esrNode.x, y: esrNode.y }]);
          let pLen = 0;
          for (let i = 1; i < pathPts.length; i++) pLen += Spatial.dist2D(pathPts[i - 1].x, pathPts[i - 1].y, pathPts[i].x, pathPts[i].y);
          if (pLen > 10 && pLen <= rawDist * 2.4) {
            points = pathPts;
            lengthM = Math.round(pLen);
          }
        }
      }
    }

    return Object.assign({
      id: `RM_${tw.id}`,
      twId: tw.id,
      esrId: esrNode.id,
      zoneId: tw.zoneId,
      label: `RM-${tw.label}`,
      isCampus: Boolean(tw.isCampusTw),
      lengthM,
      points
    }, mainFigures(tw, esrNode, lengthM));
  }

  /**
   * Auto-Place New Tubewells & Road-Routed Rising Mains for EVERY Operational Zone:
   *  - TW #1 (Working #1): ALWAYS inside the ESR Campus (~10m offset, 15m campus connection)
   *  - TW #2..N (Additional Working + Standby): default twSpacingM (200m) away along zone roads/streets,
   *    respecting barriers & mutual interference spacing (>= 0.85 × twSpacingM)!
   */
  function placeTubewellsAndRisingMains(network, plan, opts) {
    if (!network || !plan || !Array.isArray(plan.zones)) {
      return { ok: false, error: 'Run zoning first.', placedTw: 0, totalRmLengthM: 0 };
    }
    const o = opts || {};
    const spacingM = Math.max(30, num(o.twSpacingM, 200));
    const minMutualM = spacingM * 0.82;
    const dischargeLpm = Math.max(300, num(o.dischargeLpm, 1500));
    const barriers = Array.isArray(network.barriers) ? network.barriers : [];
    const crossings = Array.isArray(network.crossings) ? network.crossings : [];
    const segCrossesBarrier = (ax, ay, bx, by) => {
      if (!barriers.length) return false;
      if (Layout && Layout.crossesBarrier) return Layout.crossesBarrier(barriers, crossings, ax, ay, bx, by);
      for (let i = 0; i < barriers.length; i++) if (Spatial.polylineCrossesSeg(barriers[i].points, ax, ay, bx, by)) return true;
      return false;
    };

    // Keep user-manual tubewells; replace previous auto-placed tubewells & their rising mains cleanly
    const prevManualTw = (network.tubewells || []).filter((t) => !t.isAuto);
    const manualTwIds = new Set(prevManualTw.map((t) => t.id));
    const prevManualRm = (network.risingMains || []).filter((r) => manualTwIds.has(r.twId));

    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    links.forEach((l) => {
      if (adj.has(l.from) && adj.has(l.to)) {
        const w = Math.max(1, num(l.length, 40));
        adj.get(l.from).push({ to: l.to, w });
        adj.get(l.to).push({ to: l.from, w });
      }
    });
    const adjCache = { nodeMap, adj };

    const allPlaced = prevManualTw.slice();
    const newTws = [];
    const newRms = [];

    plan.zones.forEach((z) => {
      const zNodes = nodes.filter((n) => n.zoneId === z.zoneId || (plan.nodeZone && plan.nodeZone[n.id] === z.zoneId));
      const zNodeIds = new Set(zNodes.map((n) => n.id));
      const zJuncs = zNodes.filter((n) => n.type === 'junction');
      let esrNode = zNodes.find((n) => n.type === 'tank' || n.type === 'reservoir');
      if (!esrNode) {
        // Also find any tank/reservoir directly linked to a junction in this zone!
        for (let i = 0; i < links.length; i++) {
          const l = links[i];
          const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
          if (a && b) {
            if ((a.type === 'tank' || a.type === 'reservoir') && zNodeIds.has(b.id)) { esrNode = a; break; }
            if ((b.type === 'tank' || b.type === 'reservoir') && zNodeIds.has(a.id)) { esrNode = b; break; }
          }
        }
      }
      if (!esrNode && z.labelPt) {
        // Fallback: virtual ESR anchor at z.labelPt
        esrNode = {
          id: `VIRTUAL_ESR_${z.zoneId}`,
          label: `ESR-${z.zoneId}`,
          x: z.labelPt.x, y: z.labelPt.y,
          groundGl: z.siteGl || 100,
          stagingM: z.stagingM || 18,
          elevation: (z.siteGl || 100) + (z.stagingM || 18),
          ohtCapKl: z.ohtKl
        };
      }
      if (!esrNode) return;
      esrNode.cwrKl = num(z.cwrKl);

      const nWork = Math.max(0, Math.round(num(z.newWorkingTw, 1)));
      const nSb = Math.max(0, Math.round(num(z.standbyTw, 0)));
      const totalNew = nWork + nSb;
      if (totalNew <= 0) return;

      const esrGl = groundOfTank(esrNode);

      // 1) TW #1 (Working #1): ALWAYS inside the ESR Campus (~10m offset from ESR center!)
      const tw1 = {
        id: `TW_${z.zoneId}_1`,
        label: `${z.zoneId}-TW1 (Campus)`,
        zoneId: z.zoneId,
        esrId: esrNode.id,
        role: 'working',
        isCampusTw: true,
        isAuto: true,
        dischargeLpm,
        x: Number((esrNode.x + 10).toFixed(1)),
        y: Number((esrNode.y + 8).toFixed(1)),
        gl: Number(esrGl.toFixed(2)),
        distFromEsrM: 12.8
      };
      newTws.push(tw1);
      allPlaced.push(tw1);
      newRms.push(routeAndSizeRisingMain(network, tw1, esrNode, adjCache));

      // 2) TW #2..N (Additional Working + Standby): Default spacingM (200m) away inside zone!
      for (let k = 2; k <= totalNew; k++) {
        const isStandby = k > nWork;
        let bestPt = null;
        let bestScore = -Infinity;
        for (let i = 0; i < zJuncs.length; i++) {
          const j = zJuncs[i];
          const dEsr = Spatial.dist2D(esrNode.x, esrNode.y, j.x, j.y);
          if (dEsr < Math.min(40, spacingM * 0.35)) continue;
          if (segCrossesBarrier(esrNode.x, esrNode.y, j.x, j.y)) continue;
          let minPeer = Infinity;
          for (let p = 0; p < allPlaced.length; p++) {
            const dp = Spatial.dist2D(j.x, j.y, allPlaced[p].x, allPlaced[p].y);
            if (dp < minPeer) minPeer = dp;
          }
          // Prefer junctions near target spacingM (200m) with >= minMutualM clearance from every other TW!
          const distPenalty = dEsr >= spacingM ? (dEsr - spacingM) * 0.45 : (spacingM - dEsr) * 2.2;
          const peerPenalty = minPeer < minMutualM ? (minMutualM - minPeer) * 4.5 : 0;
          const sc = 1000 - distPenalty - peerPenalty;
          if (sc > bestScore) {
            bestScore = sc;
            bestPt = { x: j.x + 8, y: j.y - 8, gl: num(j.elevation, esrGl), dEsr };
          }
        }
        // Fallback if compact zone has no junction >= 0.75 * spacingM away: radial placement at exact spacingM!
        if (!bestPt || bestPt.dEsr < spacingM * 0.72) {
          let chosen = null;
          for (let aIdx = 0; aIdx < 12; aIdx++) {
            const ang = ((k - 2) * 1.15 + aIdx * (Math.PI / 6));
            const cx = esrNode.x + Math.cos(ang) * spacingM;
            const cy = esrNode.y + Math.sin(ang) * spacingM;
            if (segCrossesBarrier(esrNode.x, esrNode.y, cx, cy)) continue;
            let minPeer = Infinity;
            for (let p = 0; p < allPlaced.length; p++) {
              const dp = Spatial.dist2D(cx, cy, allPlaced[p].x, allPlaced[p].y);
              if (dp < minPeer) minPeer = dp;
            }
            if (!chosen || minPeer > chosen.minPeer) {
              chosen = { x: cx, y: cy, gl: esrGl, dEsr: spacingM, minPeer };
            }
            if (minPeer >= minMutualM) break;
          }
          if (chosen) bestPt = chosen;
        }
        if (!bestPt) bestPt = { x: esrNode.x + spacingM, y: esrNode.y, gl: esrGl, dEsr: spacingM };

        const twK = {
          id: `TW_${z.zoneId}_${k}`,
          label: `${z.zoneId}-TW${k}${isStandby ? ' (SB)' : ''}`,
          zoneId: z.zoneId,
          esrId: esrNode.id,
          role: isStandby ? 'standby' : 'working',
          isCampusTw: false,
          isAuto: true,
          dischargeLpm,
          x: Number(bestPt.x.toFixed(1)),
          y: Number(bestPt.y.toFixed(1)),
          gl: Number(num(bestPt.gl, esrGl).toFixed(2)),
          distFromEsrM: Math.round(Spatial.dist2D(esrNode.x, esrNode.y, bestPt.x, bestPt.y))
        };
        newTws.push(twK);
        allPlaced.push(twK);
        newRms.push(routeAndSizeRisingMain(network, twK, esrNode, adjCache));
      }
    });

    network.tubewells = prevManualTw.concat(newTws);
    network.risingMains = prevManualRm.concat(newRms);
    const totalRmLengthM = network.risingMains.reduce((s, r) => s + num(r.lengthM, 0), 0);
    return {
      ok: true,
      placedTw: newTws.length,
      campusTw: newTws.filter((t) => t.isCampusTw).length,
      remoteTw: newTws.filter((t) => !t.isCampusTw).length,
      risingMainCount: newRms.length,
      totalRmLengthM: Math.round(totalRmLengthM)
    };
  }

  /**
   * Re-route & re-size a single Tubewell's Rising Main live after the user drags/edits its location on canvas!
   */
  function updateTubewellRisingMain(network, tw) {
    if (!network || !tw) return null;
    const nodes = network.nodes || [];
    const esrNode = tankOfWell(nodes, tw) || nodes.find((n) => n.type === 'tank' || n.type === 'reservoir');
    if (!esrNode) return null;
    tw.distFromEsrM = Math.round(Spatial.dist2D(esrNode.x, esrNode.y, tw.x, tw.y));
    tw.isCampusTw = tw.distFromEsrM <= 25;
    const rm = routeAndSizeRisingMain(network, tw, esrNode, null);
    network.risingMains = network.risingMains || [];
    const idx = network.risingMains.findIndex((r) => r.twId === tw.id);
    if (idx >= 0) network.risingMains[idx] = rm;
    else network.risingMains.push(rm);
    return rm;
  }

  // The zones, tanks and wells of a town do not depend on the order in which its file lists the junctions and pipes
  const ordered = (fn) => (network, ...rest) => {
    const undo = Spatial.fixOrder(network);
    try { return fn(network, ...rest); } finally { undo(); }
  };

  return {
    ZONE_PALETTE,
    parseFillingWindows,
    fillingWindowsOk,
    computeMassBalanceShare,
    storageNeedKl,
    computeStandbyTubewells,
    groundSpan,
    runWaterZoning: ordered(runWaterZoning),
    reassignNodesToZone: ordered(reassignNodesToZone),
    mergeZones: ordered(mergeZones),
    tankDiameter,
    tankLevels,
    refreshTankLevels,
    WELL,
    wellStaticHead,
    currentRisingMains,
    tankFlows,
    renewMachinery,
    setTankCapacity,
    sizeAutoTanks: ordered(sizeAutoTanks),
    capacityStatement,
    nearestJunction,
    looseTanks,
    joinTank,
    setTankStatus,
    isTankLocked,
    setTankLock,
    unplacedTanks,
    shortOfNeed,
    applyZoningToNetwork: ordered(applyZoningToNetwork),
    placeTubewellsAndRisingMains: ordered(placeTubewellsAndRisingMains),
    updateTubewellRisingMain
  };
});
