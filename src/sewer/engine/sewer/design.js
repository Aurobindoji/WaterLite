/**
 * WaterLite v3.0 — Full CPHEEO 2013 / UPJN Gravity Sewer Auto-Designer & Verifier
 * Implements ALL verified CPHEEO Sewerage Manual rules:
 *  - Exact Table 3.13 Minimum Slopes (150:1/170, 200:1/250, 250:1/360, 300:1/450, 375:1/670, 450:1/830, >=525:1/1000)
 *  - Every sewer at its own peak: average flow x Table 3.2 factor (3.0 / 2.5 / 2.25 / 2.0) of the people it collects from
 *  - Every manhole by the cheapest way to the outfall (length + climb); a loop is cut at a new head manhole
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
  const Population = (root.WL && root.WL.Population) || (typeof require === 'function' ? require('../common/population.js') : null);
  const Rates = (root.WL && root.WL.SewerRates) || (typeof require === 'function' ? require('./rates.js') : null);
  const api = factory(Spatial, SewerSolver, Population, Rates);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerDesign = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, SewerSolver, Population, Rates) {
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
    // The largest tabulated size up to diaMm, with 4 % for a bore a little below its nominal size (more, and 500 would pass for 525); from 525 on 1/1000
    let inv = 170;
    for (let i = 0; i < TABLE_3_13.length; i++) {
      if (TABLE_3_13[i][0] <= diaMm * 1.04) inv = TABLE_3_13[i][1];
    }
    return { slope: 1 / inv, inv };
  }

  // Standard Gravity Sewer Pipe Catalog (CPHEEO Table 3.13 exact min slopes!)
  const SEWER_CATALOG = [150, 200, 250, 300, 350, 400, 450, 500, 600, 750, 900, 1000, 1200].map((dia) => ({
    dia,
    minSlopeInv: minSlopeTable313(dia).inv
  }));

  // Earth over the crown of a sewer: everywhere, and at the manhole where a public sewer starts (CPHEEO Sec. 3.70)
  const MIN_COVER_M = 0.9, HEAD_COVER_M = 1.0;
  // Issues that fail a sewer; the others are notes for the engineer
  const HARD_ISSUES = ['min_dia', 'min_slope', 'max_fill', 'max_vel', 'min_cover', 'max_depth_project'];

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

  const FLUSH_DAYS = 15; // days between two flushings of a manhole when the project does not say
  const flushDays = (v) => (num(v, 0) > 0 ? Math.min(365, num(v, FLUSH_DAYS)) : FLUSH_DAYS);
  const tankerTrips = (litres) => (litres > 0 ? Math.ceil(litres / 6000) : 0);

  // --- Trench, bedding and manholes of every sewer, as built: from the levels on the network ---
  // Wall of RCC NP3 pipes (mm) by inner diameter; a corrugated pipe is about 0.15 D wider than its bore
  const WALL_MM = [[150, 25], [250, 30], [300, 40], [500, 75], [700, 85], [800, 95], [900, 100], [1100, 115], [1200, 120]];
  const isDwc = (material) => /DWC|HDPE/i.test(String(material || ''));
  function outerDiaM(diaMm, material) {
    if (isDwc(material)) return diaMm * 1.15 / 1000;
    const row = WALL_MM.find((r) => diaMm <= r[0]);
    return (diaMm + 2 * (row ? row[1] : diaMm * 0.1)) / 1000;
  }

  // CPHEEO Table 3.23: bedding of rigid pipes by cover (up to 2.5, 3.5, 5, 6 m). B granular, Ab / Ac plain / reinforced concrete cradle
  const TABLE_3_23 = [[400, ['Ab', 'Ab', 'Ab', 'Ac']], [500, ['Ab', 'Ab', 'Ab', 'Ab']], [600, ['B', 'Ab', 'Ab', 'Ab']], [2200, ['B', 'Ab', 'Ab', 'Ac']]];
  function beddingClass(rule, diaMm, coverM, material) {
    if (rule === 'none') return '';
    if (rule === 'granular') return 'B';
    if (rule === 'concrete') return 'Ab';
    // The table begins at 400 mm and is for rigid pipes: granular for the smaller ones and for corrugated pipes
    if (diaMm < 400 || isDwc(material)) return 'B';
    if (coverM > 6) return 'Ac'; // beyond the table: its heaviest cradle
    const row = TABLE_3_23.filter((r) => r[0] <= diaMm).pop()[1];
    return row[coverM <= 2.5 ? 0 : coverM <= 3.5 ? 1 : coverM <= 5 ? 2 : 3];
  }

  // Section of the bedding per CPHEEO Fig. 3.46: { under: m below the barrel, area: m2 } for a trench of this width at the bottom
  function beddingSection(cls, diaMm, outerM, widthM) {
    if (!cls) return { under: 0, area: 0 };
    const r = outerM / 2;
    if (cls === 'B') { // over the width of the trench, up to half of the pipe
      const under = Math.max(0.10, 0.25 * outerM);
      return { under, area: widthM * (under + r) - Math.PI * r * r / 2 };
    }
    const under = Math.max(0.10, 0.25 * diaMm / 1000), h = 0.25 * outerM;
    return { under, area: Math.max(1.25 * outerM, outerM + 0.20) * (under + h) - (r * r * Math.acos(1 - h / r) - (r - h) * Math.sqrt(2 * r * h - h * h)) };
  }

  const GUESSED_DEPTH_M = 1.5; // where no design has given levels yet

  /**
   * What has to be dug, laid and built. The trench is D + 0.6 m wide at the bottom and 0.5 m wider with every slice of 1.5 m
   * above it; its depth is the mean of both ends, down to the underside of the bedding.
   */
  function sewerWorks(network, beddingRule, maxMhSpacingM) {
    const nodes = (network && network.nodes) || [], byId = new Map(nodes.map((n) => [n.id, n])), sewers = [], manholes = [];
    const level = (v) => v !== null && v !== '' && Number.isFinite(Number(v));
    const depthAt = (n) => (n && level(n.elevation) && level(n.il) ? Math.max(0, Number(n.elevation) - Number(n.il)) : null);
    ((network && network.links) || []).forEach((l) => {
      if (l.status === 'closed') return;
      const dia = Math.round(num(l.diameter, 200)), len = Math.max(1, num(l.length, 30)), D = dia / 1000;
      const a = depthAt(byId.get(l.from)), b = depthAt(byId.get(l.to));
      const depth = a === null || b === null ? GUESSED_DEPTH_M : Math.max(0, (a + b - num(l.dropM, 0)) / 2);
      const outer = outerDiaM(dia, l.material), bottomW = D + 0.6, bed = beddingClass(beddingRule || 'manual', dia, depth - D, l.material), sec = beddingSection(bed, dia, outer, bottomW);
      const cut = depth + (outer - D) / 2 + sec.under, n = Math.max(1, Math.ceil(cut / Rates.SLICE_M - 1e-9)), volumes = Rates.SLICES.map(() => 0);
      for (let i = 0; i < n; i++) volumes[Math.min(i, volumes.length - 1)] += (bottomW + 0.5 * (n - 1 - i)) * Math.min(Rates.SLICE_M, cut - Rates.SLICE_M * i) * len;
      const between = l.isTrunk ? 0 : Math.max(0, Math.ceil((len - 0.5) / num(maxMhSpacingM, 30)) - 1);
      for (let i = 0; i < between; i++) manholes.push(depth);
      sewers.push({
        id: l.id, dia, len, dwc: isDwc(l.material), material: l.material || 'RCC NP3', depth, cut, slice: Rates.sliceOf(depth), volumes, between,
        bed, bedM3: sec.area * len, topW: bottomW + 0.5 * (n - 1), timberM2: cut > 1.5 ? Math.min(cut, 3) * len : 0
      });
    });
    nodes.forEach((n) => { if (n.type === 'junction') { const d = depthAt(n); manholes.push(d === null ? GUESSED_DEPTH_M : d); } });
    return { sewers, manholes };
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

  /** Undo the loop cuts of an earlier design: every head manhole it made goes back into the manhole it stands beside. */
  function joinLoopCuts(network) {
    const byId = new Map(network.nodes.map((n) => [n.id, n]));
    const back = new Map(network.nodes.filter((n) => n.cutOf && byId.has(n.cutOf)).map((n) => [n.id, byId.get(n.cutOf)]));
    if (!back.size) return;
    network.links.forEach((l) => {
      ['from', 'to'].forEach((end) => {
        const cut = byId.get(l[end]), orig = back.get(l[end]);
        if (!orig) return;
        l[end] = orig.id;
        if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
          const last = l.vertices.length - 1, d = (p) => Math.hypot(p.x - cut.x, p.y - cut.y);
          l.vertices[d(l.vertices[0]) <= d(l.vertices[last]) ? 0 : last] = { x: orig.x, y: orig.y };
        }
      });
    });
    back.forEach((orig, id) => { orig.demand = num(orig.demand, 0) + num(byId.get(id).demand, 0); });
    network.nodes = network.nodes.filter((n) => !back.has(n.id));
  }

  /**
   * One way to an outfall for every manhole: the least length + rise / minSlope, since each metre a street climbs costs the
   * sewer below it as much depth as that length at its least slope. outfalls: one node or several (outfalls and pumping
   * stations). A manhole leaves its own zone (zoneOf: node id -> zone) only when there is no way inside it. A gravity sewer cannot run in a loop, so every other
   * sewer becomes a branch of its own: it starts at a new head manhole beside its higher end and falls to the lower one.
   * It takes its share (by length) of the flow of the manhole it left. Links are turned to run downstream.
   * Returns { order: manholes, upstream first; parent: id -> { parentId, link }; cuts; undrained: manholes without a way }.
   */
  function routeToOutfall(network, outfalls, minSlope, zoneOf) {
    joinLoopCuts(network);
    const nodeMap = new Map(network.nodes.map((n) => [n.id, n]));
    const gl = (n) => num(n.elevation, 100), len = (l) => Math.max(1, num(l.length, 30));
    const adj = new Map(network.nodes.map((n) => [n.id, []]));
    const open = network.links.filter((l) => l.status !== 'closed' && l.from !== l.to && adj.has(l.from) && adj.has(l.to));
    open.forEach((l) => { adj.get(l.from).push({ to: l.to, link: l }); adj.get(l.to).push({ to: l.from, link: l }); });

    const sinks = new Set([].concat(outfalls).map((n) => n.id));
    const LEAVE_ZONE = 1e9; // far above any real length + climb
    const leaves = (a, b) => { const za = zoneOf && zoneOf(a), zb = zoneOf && zoneOf(b); return za && zb && za !== zb ? LEAVE_ZONE : 0; };
    const parent = new Map(), cost = new Map(Array.from(sinks, (id) => [id, 0])), settled = [], done = new Set();
    const heap = Array.from(sinks, (id) => ({ id, d: 0 }));
    const less = (i, j) => heap[i].d < heap[j].d, swap = (i, j) => { const t = heap[i]; heap[i] = heap[j]; heap[j] = t; };
    const push = (item) => {
      heap.push(item);
      for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (!less(i, p)) break; swap(i, p); i = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let s = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && less(c, s)) s = c;
          if (s === i) break;
          swap(i, s); i = s;
        }
      }
      return top;
    };
    while (heap.length) {
      const { id } = pop();
      if (done.has(id)) continue;
      done.add(id);
      settled.push(id);
      adj.get(id).forEach((e) => { // sewage would flow e.to -> id
        if (done.has(e.to)) return;
        const d = cost.get(id) + len(e.link) + Math.max(0, gl(nodeMap.get(id)) - gl(nodeMap.get(e.to))) / minSlope + leaves(id, e.to);
        if (d < (cost.get(e.to) ?? Infinity)) { cost.set(e.to, d); parent.set(e.to, { parentId: id, link: e.link }); push({ id: e.to, d }); }
      });
    }

    const inTree = new Set(Array.from(parent.values(), (p) => p.link)), cuts = [], heads = [];
    const given = new Map(network.nodes.map((n) => [n.id, num(n.demand, 0)]));
    open.filter((l) => !inTree.has(l) && done.has(l.from)).forEach((l) => {
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      const up = sinks.has(a.id) !== sinks.has(b.id) ? (sinks.has(a.id) ? b : a) : gl(a) > gl(b) || (gl(a) === gl(b) && a.id > b.id) ? a : b;
      const down = up === a ? b : a;
      let k = 1;
      while (nodeMap.has(`${up.id}_C${k}`)) k++;
      const share = given.get(up.id) * len(l) / adj.get(up.id).reduce((s, e) => s + len(e.link), 0);
      // 2 m along the sewer from the manhole it left (drawing units), so that both can be seen and picked
      const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : null;
      const atStart = !pts || Math.hypot(pts[0].x - up.x, pts[0].y - up.y) <= Math.hypot(pts[pts.length - 1].x - up.x, pts[pts.length - 1].y - up.y);
      const next = pts ? pts[atStart ? 1 : pts.length - 2] : down;
      const step = Math.min(0.3, 2 / len(l));
      const head = {
        id: `${up.id}_C${k}`, type: 'junction', label: `${up.label || up.id}-C${k}`, cutOf: up.id, elevation: up.elevation, demand: share,
        x: up.x + (next.x - up.x) * step, y: up.y + (next.y - up.y) * step
      };
      ['zone', 'zoneId', 'zoneColor', 'glSource'].forEach((key) => { if (up[key] !== undefined) head[key] = up[key]; });
      if (up.type === 'junction') up.demand = num(up.demand, 0) - share;
      if (pts) pts[atStart ? 0 : pts.length - 1] = { x: head.x, y: head.y };
      l[up === a ? 'from' : 'to'] = head.id;
      nodeMap.set(head.id, head);
      network.nodes.push(head);
      parent.set(head.id, { parentId: down.id, link: l });
      heads.push(head.id);
      cuts.push({ linkId: l.id, label: l.label, atLabel: up.label || up.id, headId: head.id, headLabel: head.label });
    });

    parent.forEach(({ parentId, link }, id) => {
      if (link.from === id && link.to === parentId) return;
      link.from = id;
      link.to = parentId;
      if (Array.isArray(link.vertices)) link.vertices.reverse();
    });
    return { order: heads.concat(settled.reverse()), parent, cuts, undrained: network.nodes.filter((n) => n.type === 'junction' && !done.has(n.id) && !n.cutOf) };
  }

  // The manholes at which a zoning option puts a pumping station (options saved by older versions only name them)
  function pumpingManholes(network, option) {
    const nodes = network.nodes || [], zoneOf = (id) => ((option.nodeZone || {})[id] || {}).zoneId;
    return ((option && option.subzones) || []).filter((sz) => /^PS/.test(sz.outfallType || ''))
      .map((sz) => ({ zoneId: sz.zoneId, node: nodes.find((n) => n.id === sz.outfallId) || nodes.find((n) => n.label === sz.outfallNode && zoneOf(n.id) === sz.zoneId) }))
      .filter((s) => s.node);
  }

  /** Those of the zoning option in use; for the maps. */
  function stationsOf(network, zoning, selectedId) {
    if (!network || !zoning) return []; // the start page has neither
    const list = zoning.options || [];
    return pumpingManholes(network, zoning.subzones ? zoning : list.find((o) => o.id === (selectedId || zoning.recommendedId)) || list[0] || {});
  }

  /**
   * Ground levels of the manholes that a sewer joins. missing: none is given, or 0 among levels far above it (a level that
   * was never typed); a sewer cannot be designed there. assumed: how many carry the one level the import gave to all without one.
   */
  function groundLevels(network) {
    const used = new Set();
    (network.links || []).forEach((l) => { if (l.status !== 'closed') used.add(l.from).add(l.to); });
    const at = (network.nodes || []).filter((n) => used.has(n.id));
    const given = (n) => n.elevation !== null && n.elevation !== undefined && n.elevation !== '' && Number.isFinite(Number(n.elevation));
    const levels = at.filter((n) => given(n) && Math.abs(Number(n.elevation)) > 0.001).map((n) => Number(n.elevation)).sort((a, b) => a - b);
    const middle = levels.length ? levels[levels.length >> 1] : 0;
    const missing = at.filter((n) => !given(n) || (Math.abs(Number(n.elevation)) <= 0.001 && middle > 10));
    const byLevel = new Map();
    at.forEach((n) => { if (n.glSource === 'default' && given(n)) byLevel.set(Number(n.elevation), (byLevel.get(Number(n.elevation)) || 0) + 1); });
    return { missing: missing.map((n) => n.label || n.id), assumed: Math.max(0, ...byLevel.values()) };
  }

  /** The answer of a design or a comparison that cannot be made for want of ground levels; null when all are there. */
  function groundLevelStop(network) {
    const { missing } = groundLevels(network);
    if (!missing.length) return null;
    const names = `${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ' …' : ''}`;
    return {
      ok: false, missingGl: missing,
      error: `Not designed: ${missing.length} manhole(s) have no ground level (GL), or 0: ${names}. Enter them, or run Auto-Repair in the Network tab.`,
      errorHi: `डिज़ाइन नहीं हुआ: ${missing.length} मैनहोल का ज़मीनी तल (GL) खाली या 0 है: ${names}। GL भरें, या नेटवर्क tab में Auto-Repair चलाएँ।`
    };
  }

  /**
   * opts.zoneOption: the zoning option the user chose; each of its basins with a pumping station drains to that station, whose
   * rising main goes straight to the main outfall (its flow is not added to other sewers).
   * opts.loadStage: the stage whose loads stand on the manholes ('base' | 'inter' | 'ult', the default).
   */
  function runSewerDesign(network, criteria, popForecast, opts) {
    if (!network || !SewerSolver) return { ok: false, error: 'Sewer network or solver missing.' };
    const cr = criteria || {};
    const zoneOption = (opts && opts.zoneOption) || null, loadStage = (opts && opts.loadStage) || 'ult';
    const links = network.links || [];
    if ((network.nodes || []).length < 2 || !links.length) return { ok: false, error: 'Need at least 2 manholes and 1 conduit.' };
    const noGl = groundLevelStop(network);
    if (noGl) return noGl;

    const nVal = num(cr.manningN, 0.013);
    const minDiaMm = Math.max(150, num(cr.minDiameterMm, 200));
    const startDepth = num(cr.startDepthM, 0); // depth of the invert; the covers below decide when it is less
    const minCoverM = Math.max(MIN_COVER_M, num(cr.minCoverM, 0));
    const headCoverM = Math.max(HEAD_COVER_M, minCoverM);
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

    // 1. Identify outfall (STP/reservoir or lowest GL node)
    let outfall = network.nodes.find((n) => n.id === cr.stpNodeId) || network.nodes.find((n) => n.type !== 'junction');
    if (!outfall) outfall = network.nodes.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];

    // Every other outfall takes its share too, and so does every pumping station of the chosen zoning option
    const stations = pumpingManholes(network, zoneOption);
    const outfalls = [outfall].concat(network.nodes.filter((n) => n !== outfall && n.type !== 'junction'));
    const sinks = outfalls.concat(stations.map((s) => s.node).filter((n) => !outfalls.includes(n)));

    // 2. One way to an outfall for every manhole; loops are cut
    const optionZone = (zoneOption && zoneOption.nodeZone) || null;
    const { order: topo, parent: parentLink, cuts: loopCuts, undrained } = routeToOutfall(network, sinks, minSlopeTable313(minDiaMm).slope,
      optionZone && ((id) => optionZone[id] && optionZone[id].zoneId));
    const nodes = network.nodes;
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    // Manhole flows are averages; every sewer is designed for its own peak. Kept with the network for later solves.
    const peakBasis = SewerSolver.sewerPeakBasis(cr, popForecast);
    network.settings = Object.assign(network.settings || {}, { sewerPeak: peakBasis });
    const largestIn = new Map(); // manhole -> largest peak flow arriving
    // Highest invert a sewer of this size may have under ground level g: least cover and start depth
    const shallowestIl = (g, diaMm) => Math.min(g - minCoverM - diaMm / 1000, g - startDepth);
    const cumQ = new Map(); // manhole -> average flow collected (L/s)
    const inCrowns = new Map(); // manhole -> lowest incoming crown elevation (m)
    const inInverts = new Map(); // manhole -> array of { fromId, linkId, il, diaMm }
    const maxUpDia = new Map();  // manhole -> max incoming diameter mm (for no_size_reduction_downstream!)
    const slowSewers = [];
    const dropManholes = [];
    const undersizedLinks = []; // flow exceeds even the largest catalogue sewer
    const arrivesAt = new Map(); // link -> its invert at the lower manhole, which may lie above the one that leaves it

    topo.forEach((id) => {
      const nd = nodeMap.get(id);
      const localQ = nd.type === 'junction' ? Math.max(0, num(nd.demand, 0)) : 0;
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
      const flowLps = SewerSolver.sewerPeakLps(cumQ.get(id), peakBasis, largestIn.get(id));
      cumQ.set(pInfo.parentId, (cumQ.get(pInfo.parentId) || 0) + cumQ.get(id));
      largestIn.set(pInfo.parentId, Math.max(largestIn.get(pInfo.parentId) || 0, flowLps));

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
        const startLimitIl = shallowestIl(gl, diaMm);
        if (!inList.length) return Math.min(startLimitIl, gl - headCoverM - dM);
        const minInCrown = inCrowns.get(id);
        const crownMatchedIl = minInCrown - dM - (applyBendDrop ? bendDropM : 0);
        const minInIl = Math.min(...inList.map((x) => x.il)) - (applyBendDrop ? bendDropM : 0);
        return Math.min(startLimitIl, crownMatchedIl, minInIl);
      };

      const dnGl = num(dn.elevation, gl);
      // The least slope of the size, and more only where the sewer would lose its cover at the lower manhole. A sewer that is
      // already deep does not follow falling ground: that is where it gets its depth back.
      const baseSlope = (diaMm, minSl, il) => Math.max(minSl, (il - shallowestIl(dnGl, diaMm)) / len);
      let chosen = pickPool[0];
      let chosenSlope = 1 / chosen.minSlopeInv;
      let startIl = computeStartIlForDia(chosen.dia);
      let needsFlushing = false;

      if (link.fixed && num(link.diameter, 0) > 0) {
        const fixedDia = num(link.diameter, 200);
        const tbl = minSlopeTable313(fixedDia);
        chosen = { dia: fixedDia, minSlopeInv: tbl.inv };
        startIl = computeStartIlForDia(fixedDia);
        chosenSlope = baseSlope(fixedDia, tbl.slope, startIl);
      } else {
        let fitted = false;
        for (let i = 0; i < pickPool.length; i++) {
          const cand = pickPool[i];
          const minSl = 1 / cand.minSlopeInv;
          const sIl = computeStartIlForDia(cand.dia);
          let trialSlope = baseSlope(cand.dia, minSl, sIl);

          // Check capacity at d/D <= maxFill (0.80) using exact Manning partial-flow solver!
          let pm = partialFlowMetrics(flowLps, cand.dia, trialSlope, nVal);
          if (pm.surcharged || pm.depthRatio > maxFill) continue;

          // Bounded Self-Cleansing Steepening: steepen ONLY if velocity >= minVelDesign is reached
          // with slope <= maxSlopeSteepen (1:100) AND downstream depth <= maxDepthSteepenM (3.0 m)!
          let flushFlag = false;
          if (flowLps > 0.02 && pm.velocity < minVelDesign) {
            // The least slope that brings the velocity. It grows more slowly than sqrt(S), as a steeper sewer runs less deep,
            // so the slope is searched for between the least one of the size and the steepest the depth below allows
            const steepest = Math.min(maxSlopeSteepen, (sIl - dnGl + maxDepthSteepenM) / len);
            const at = (slope) => partialFlowMetrics(flowLps, cand.dia, slope, nVal);
            if (steepest > trialSlope && at(steepest).velocity >= minVelDesign) {
              let lo = trialSlope, hi = steepest;
              for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (at(mid).velocity < minVelDesign) lo = mid; else hi = mid; }
              trialSlope = hi;
              pm = at(hi);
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
          startIl = computeStartIlForDia(chosen.dia);
          chosenSlope = baseSlope(chosen.dia, 1 / chosen.minSlopeInv, startIl);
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
      arrivesAt.set(link, arriveIl);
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
        slowSewers.push({
          manholeId: nd.id,
          label: nd.label,
          linkId: link.id,
          diaMm: chosen.dia,
          slopeInv: Math.round(1 / Math.max(1e-6, chosenSlope)),
          waterLitres: flushingWaterLitres(chosen.dia, chosenSlope)
        });
      }
    });

    // One flushing manhole at the head of every run of slow sewers (CPHEEO Sec. 3.29: at the head of a sewer): its water
    // washes the whole run below, so the slow sewers further down need none of their own
    const slowAt = new Map(slowSewers.map((f) => [f.manholeId, f]));
    const fedBySlow = new Set(slowSewers.map((f) => parentLink.get(f.manholeId).parentId));
    const flushingDetails = slowSewers.filter((f) => !fedBySlow.has(f.manholeId)).map((f) => {
      let runLengthM = 0, runSewers = 0;
      for (let id = f.manholeId; slowAt.has(id); id = parentLink.get(id).parentId) { runSewers++; runLengthM += num(parentLink.get(id).link.length, 0); }
      return Object.assign({ runSewers, runLengthM: Number(runLengthM.toFixed(1)) }, f);
    });

    // Finalize outfall IL & head
    outfalls.forEach((o) => {
      const outIn = inInverts.get(o.id) || [];
      o.il = r3(outIn.length ? Math.min(...outIn.map((x) => x.il)) : (num(o.elevation, 100) - 2.0));
      o.head = o.il;
    });
    const endOf = (n) => ({
      id: n.id, label: n.label || n.id, avgLps: r2(cumQ.get(n.id)),
      peakLps: r2(SewerSolver.sewerPeakLps(cumQ.get(n.id) || 0, peakBasis, largestIn.get(n.id))),
      depthM: r2(num(n.elevation, 100) - num(n.il, 99))
    });
    const collectedLps = sinks.reduce((s, n) => s + (cumQ.get(n.id) || 0), 0);

    // Fall inside the lower manhole (m). Kept with the sewer: its own slope ends there, not at the invert of the manhole
    links.forEach((l) => {
      const end = arrivesAt.has(l) ? nodeMap.get(l.to) : null, fall = end ? r3(arrivesAt.get(l) - num(end.il, 0)) : 0;
      if (fall > 0.005) l.dropM = fall; else delete l.dropM;
    });

    // Solve hydraulics with exact Manning partial-flow solver (Ultimate Peak)
    const res = SewerSolver.solveSewerNetwork(network);

    // Multi-Stage Checks: Base (0 yr), +15 yr (Pump/STP), +30 yr (Sewer Design)
    // relative to the loads this design was made for
    const shares = Population.stageRatios(popForecast, loadStage, { base: 0.62, inter: 0.81 });
    const baseYr = popForecast ? popForecast.baseYear : 2026;
    const pfAdopted = SewerSolver.peakFactorTable32((cumQ.get(outfall.id) || 0) * peakBasis.peoplePerLps); // at the outfall

    const evalStage = (key, label, yr, ratio, minVReq) => {
      const cl = JSON.parse(JSON.stringify(network));
      cl.nodes.forEach((n) => { if (n.type === 'junction') n.demand = num(n.demand, 0) * ratio; });
      const sr = SewerSolver.solveSewerNetwork(cl);
      const lrVals = sr.ok ? Object.values(sr.linkResults || {}) : [];
      // A sewer too slow to clean itself is in order where the design flushes it. The others need flushing while the flow is that small.
      const flushed = new Set(slowSewers.map((f) => f.linkId)), flows = sr.ok ? Object.entries(sr.linkResults || {}).filter(([, r]) => Math.abs(num(r.flowLps, 0)) > 0.02) : [];
      const unflushed = flows.filter(([id]) => !flushed.has(id)).map(([, r]) => num(r.velocity, 0)), slowNow = unflushed.filter((v) => v < minVReq - 0.01).length;
      const minV = unflushed.length ? Math.min(...unflushed) : flows.length ? Math.min(...flows.map(([, r]) => num(r.velocity, 0))) : 0;
      const maxDd = lrVals.length ? Math.max(...lrVals.map((r) => num(r.depthRatio, 0))) : 0;
      return {
        key, label, year: yr, ratio: r2(ratio), designed: key === loadStage,
        peakLps: r2(sr.ok ? sr.summary.totalSupplyLps : 0), // arriving at the outfall
        avgMld: r2((sr.ok ? sr.summary.totalDemandLps : 0) * 0.0864),
        minVelMs: r2(minV),
        maxFillRatio: r2(maxDd),
        flushedCount: flows.length - unflushed.length, slowCount: slowNow, minVelReq: minVReq, fillOk: sr.ok && maxDd <= maxFill + 0.005,
        pass: sr.ok && maxDd <= maxFill + 0.005 && slowNow === 0,
        _res: sr
      };
    };

    const stBase = evalStage('base', 'Base Year', baseYr, shares.base, minVelBase);
    const stInter = evalStage('inter', '+15 Years (Pumps/STP)', baseYr + 15, shares.inter, minVelBase);
    const stUlt = evalStage('ult', '+30 Years (Sewer Design)', baseYr + 30, shares.ult, minVelDesign);

    // S-DES-1: Explicit Per-Conduit CPHEEO 2013 Compliance Checks (NEVER silent!)
    const linkChecks = {};
    let betweenManholes = 0; // manholes needed along sewers longer than the greatest spacing
    let passLinks = 0, failLinks = 0, deepOver6mCount = 0, overProjectDepthCount = 0;
    const bedding = cr.bedding || 'manual', earthworkBands = Object.fromEntries(Rates.SLICES.map((s) => [s, 0]));
    let maxDepthM = 0;

    links.forEach((l) => {
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b || !arrivesAt.has(l)) return; // closed, or without a way to an outfall: not designed
      const dMm = num(l.diameter, 200);
      const len = Math.max(1, num(l.length, 30));
      const d1 = num(a.elevation, 100) - num(a.il, 99);
      const d2 = num(b.elevation, 100) - num(b.il, 99) - num(l.dropM, 0);
      const maxEndD = Math.max(d1, d2);
      if (maxEndD > maxDepthM) maxDepthM = maxEndD;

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
      const need1 = inInverts.has(a.id) ? minCoverM : headCoverM; // a sewer that starts here
      if (cover1 < need1 - 0.005) issues.push({ code: 'min_cover', msg: `Cover ${r2(cover1)}m < ${r2(need1)}m (CPHEEO Sec. 3.70)` });
      else if (cover2 < minCoverM - 0.005) issues.push({ code: 'min_cover', msg: `Cover ${r2(cover2)}m < ${r2(minCoverM)}m (CPHEEO Sec. 3.70)` });
      if (maxEndD > maxDepthCpheeoM) deepOver6mCount++;
      if (maxEndD > maxDepthProjectM) { // the project may set less than the 6 m of the manual
        overProjectDepthCount++;
        issues.push({ code: 'max_depth_project', msg: `Invert depth ${r2(maxEndD)}m > project limit ${maxDepthProjectM}m — new zone + SPS required (no lift stations)` });
      } else if (maxEndD > maxDepthCpheeoM) {
        issues.push({ code: 'deep_over_6m', msg: `Invert depth ${r2(maxEndD)}m > 6.0m CPHEEO Table 3.15 (justify in DPR)` });
      }
      if (!l.isTrunk && l.status !== 'closed' && len > maxMhSpacingM + 0.5) {
        const more = Math.ceil((len - 0.5) / maxMhSpacingM) - 1;
        betweenManholes += more;
        issues.push({ code: 'mh_spacing', msg: `Length ${r2(len)}m > ${maxMhSpacingM}m max MH spacing (Table 3.31): ${more} manhole(s) between` });
      }
      const hasHardFail = issues.some((x) => HARD_ISSUES.includes(x.code));
      if (hasHardFail) failLinks++; else passLinks++;
      linkChecks[l.id] = { pass: !hasHardFail, issues };
    });

    // The same by kind of issue, for the screen: how many sewers, and the first of them by name
    const issueSummary = new Map();
    links.forEach((l) => (linkChecks[l.id] ? linkChecks[l.id].issues : []).forEach(({ code }) => {
      if (!issueSummary.has(code)) issueSummary.set(code, { code, hard: HARD_ISSUES.includes(code), count: 0, labels: [] });
      const s = issueSummary.get(code);
      s.count++;
      if (s.labels.length < 6) s.labels.push(l.label || l.id);
    }));

    sewerWorks(network, bedding, maxMhSpacingM).sewers.forEach((w) => { if (linkChecks[w.id]) w.volumes.forEach((v, i) => { earthworkBands[Rates.SLICES[i]] += v; }); });
    Object.keys(earthworkBands).forEach((k) => { earthworkBands[k] = Number(earthworkBands[k].toFixed(1)); });
    const stages = [stBase, stInter, stUlt].map(({ _res, ...rest }) => rest);

    // Water and 6,000 L tankers (CPHEEO Sec. 3.29) for one round of all flushing manholes; the project sets the days between rounds
    const flushingRoundLitres = flushingDetails.reduce((s, f) => s + f.waterLitres, 0);
    const flushIntervalDays = flushDays(cr.flushIntervalDays);

    return {
      ok: res.ok,
      results: res,
      loadStage,
      outfallLabel: outfall.label,
      outfalls: outfalls.map(endOf),
      pumpingStations: stations.map((s) => Object.assign({ zoneId: s.zoneId }, endOf(s.node))),
      zoneOptionId: zoneOption ? zoneOption.id : null,
      peakFactorTable32: pfAdopted,
      maxDepthM: r2(maxDepthM),
      population: Math.round(collectedLps * peakBasis.peoplePerLps), // behind all outfalls and stations
      flushingDetails,
      flushingRoundLitres,
      flushIntervalDays,
      tankerTripsPerRound: tankerTrips(flushingRoundLitres),
      assumedGl: groundLevels(network).assumed,
      dropManholes,
      undersizedLinks,
      loopCuts,
      undrained: undrained.map((n) => n.label || n.id),
      earthworkBands,
      bedding,
      stages,
      linkChecks,
      issueSummary: Array.from(issueSummary.values()).sort((a, b) => b.hard - a.hard || b.count - a.count),
      betweenManholes,
      limits: { maxDepthM: maxDepthProjectM, maxMhSpacingM, minCoverM, headCoverM },
      checkSummary: {
        totalLinks: Object.keys(linkChecks).length,
        passLinks,
        failLinks,
        flushingCount: flushingDetails.length,
        slowSewerCount: slowSewers.length,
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
    peakFactorTable32: SewerSolver && SewerSolver.peakFactorTable32,
    routeToOutfall,
    flushingWaterLitres,
    flushDays,
    tankerTrips,
    groundLevelStop,
    pumpingManholes, stationsOf,
    beddingClass,
    beddingSection,
    outerDiaM,
    sewerWorks,
    runSewerDesign
  };
});
