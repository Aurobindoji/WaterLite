/**
 * WaterLite v3.0 — Dedicated Hydraulic Simulation Suite (Tab 6)
 * Supports: SSA (Average / Peak / Night / Hour / Custom), EPS (24 / 48 / 72 h) with OHT Filling Windows,
 * Extra Nodal Loads, Targeted Fire Flow, Design Load Cases, Weak Spots & Live SVG Charts.
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const Solver = root.WaterLiteSolver || (typeof require === 'function' ? require('./hydraulics.js') : null);
  const Zoning = (root.WL && root.WL.WaterZoning) || (typeof require === 'function' ? require('./zoning.js') : null);
  const api = factory(Spatial, Solver, Zoning);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterSim = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, Solver, Zoning) {
  'use strict';

  const num = Spatial.num;
  const zoneOf = (n) => n.zone || n.zoneId; // zoning writes .zone; .zoneId comes from older files

  function applyExtraAndFire(clone, mult, extraLoads, fireNodes) {
    (clone.nodes || []).forEach((n) => {
      if (n.type === 'junction') n.demand = num(n.demand, 0) * mult;
    });
    const map = new Map(clone.nodes.map((n) => [n.id, n]));
    (extraLoads || []).forEach((el) => {
      const nd = map.get(el.nodeId);
      if (nd && nd.type === 'junction') nd.demand += Math.max(0, num(el.lps, 0));
    });
    (fireNodes || []).forEach((fn) => {
      const nd = map.get(fn.nodeId);
      if (nd && nd.type === 'junction') nd.demand += Math.max(0, num(fn.lps, 0));
    });
  }

  /** The hour in which most water is drawn: fire is tested in it */
  const peakHour = (pattern) => pattern.reduce((b, v, i) => (num(v, 0) > num(pattern[b], 0) ? i : b), 0);
  /** The hour of day 1 in which the fire water is taken: the one given, or that in which most water is drawn. */
  const fireHourOf = (pattern, hour) => (Number.isInteger(hour) && hour >= 0 && hour < 24 ? hour : peakHour(pattern));

  const fx2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : 0);

  // The solver's own reason, so a run that cannot be solved is never shown as finished with 0 m everywhere
  const solveError = (res) => (res && Array.isArray(res.errors) && res.errors[0])
    || 'The network could not be solved. Check closed pipes, valves and the link to the OHT.';

  /** The pipes of the run as they were in it: { id: { label, diameter, status } }. */
  const pipesOf = (network) => Object.fromEntries((network.links || []).filter((l) => !l.type || l.type === 'pipe').map((l) => [l.id, { label: l.label || l.id, diameter: l.diameter, status: l.status }]));

  function extractWeakSpots(network, res, opts) {
    const cutAsZero = Boolean(opts && opts.cutAsZero); // hour with an empty OHT: nodes it fed have 0 m, not "no data"
    if (!res || !res.ok) return { lowestHead: [], highestHead: [], fastestPipes: [] };
    const jList = (network.nodes || []).filter((n) => n.type === 'junction').map((n) => {
      const nr = res.nodeResults[n.id];
      return { id: n.id, label: n.label, pressure: nr && nr.connected ? nr.pressure : (cutAsZero ? 0 : null), gl: n.elevation };
    }).filter((x) => x.pressure !== null);

    const lowestHead = jList.slice().sort((a, b) => a.pressure - b.pressure).slice(0, 5);
    const highestHead = jList.slice().sort((a, b) => b.pressure - a.pressure).slice(0, 5);
    const fastestPipes = (network.links || []).filter((l) => l.type === 'pipe').map((l) => {
      const lr = res.linkResults[l.id];
      return { id: l.id, label: l.label, dia: l.diameter, velocity: lr && lr.active ? lr.velocity : 0, flow: lr ? Math.abs(lr.flowLps) : 0 };
    }).sort((a, b) => b.velocity - a.velocity).slice(0, 5);

    return { lowestHead, highestHead, fastestPipes };
  }

  /**
   * W-FIRE-2: All-Junction Fire Screening per OZ
   * Screens EVERY junction in each OZ to identify the true weakest-in-fire junction
   * (not just weakest-at-peak!), then solves top candidates in full with fireLps applied.
   */
  function screenFireWeakestPerOZ(network, fireLps, opts) {
    if (!network || !Solver) return { ok: false, zones: [], worstOverall: null };
    const qFire = Math.max(1, num(fireLps, 15));
    const o = opts || {};
    const baseMult = num(o.baseMult, 1.0);
    const baseClone = JSON.parse(JSON.stringify(network));
    applyExtraAndFire(baseClone, baseMult, o.extraLoads || [], []);
    const baseRes = Solver.solveNetwork(baseClone);
    if (!baseRes.ok) return { ok: false, zones: [], worstOverall: null };

    // Estimate local hydraulic resistance at each junction (1 / sum of connected pipe conductances)
    const condMap = new Map();
    (network.links || []).forEach((l) => {
      if (l.type !== 'pipe' || l.status === 'closed') return;
      const D = Math.max(0.05, Solver.effectivePipeInnerDiaMm(l) / 1000);
      const L = Math.max(1, num(l.length, 50));
      const C = num(l.roughness, 140);
      const gLoc = (Math.pow(C, 1.852) * Math.pow(D, 4.87)) / (10.67 * L);
      condMap.set(l.from, (condMap.get(l.from) || 0) + gLoc);
      condMap.set(l.to, (condMap.get(l.to) || 0) + gLoc);
    });

    const byOz = new Map();
    (network.nodes || []).forEach((n) => {
      if (n.type !== 'junction') return;
      const nr = baseRes.nodeResults[n.id];
      if (!nr || !nr.connected) return;
      const oz = zoneOf(n) || 'Z1';
      if (!byOz.has(oz)) byOz.set(oz, []);
      const gSum = Math.max(1e-9, condMap.get(n.id) || 1e-9);
      const estDrop = Math.pow(qFire / 1000, 1.852) / gSum;
      byOz.get(oz).push({ node: n, baseP: nr.pressure, estFireP: nr.pressure - estDrop });
    });

    const zones = [];
    let worstOverall = null;
    byOz.forEach((list, zoneId) => {
      // Full-solve all junctions for small OZ (<= 14 nodes) or top 5 screened candidates for large OZ
      list.sort((a, b) => a.estFireP - b.estFireP);
      const cands = list.length <= 14 ? list : list.slice(0, 5);
      let bestWeak = null;
      for (let i = 0; i < cands.length; i++) {
        const cn = cands[i].node;
        const cl = JSON.parse(JSON.stringify(network));
        applyExtraAndFire(cl, baseMult, o.extraLoads || [], [{ nodeId: cn.id, lps: qFire }]);
        const fr = Solver.solveNetwork(cl);
        if (!fr.ok || !fr.nodeResults[cn.id]) continue;
        const fireNodeP = Number(fr.nodeResults[cn.id].pressure.toFixed(2));
        const ozMinP = Number(fr.summary.minPressure.toFixed(2));
        if (!bestWeak || fireNodeP < bestWeak.fireNodePressureM) {
          bestWeak = {
            zoneId,
            nodeId: cn.id,
            label: cn.label,
            fireLps: qFire,
            basePressureM: Number(cands[i].baseP.toFixed(2)),
            fireNodePressureM: fireNodeP,
            minNetworkPressureM: ozMinP,
            screenedCount: list.length,
            solvedCandidates: cands.length
          };
        }
      }
      if (bestWeak) {
        zones.push(bestWeak);
        if (!worstOverall || bestWeak.fireNodePressureM < worstOverall.fireNodePressureM) worstOverall = bestWeak;
      }
    });

    return { ok: true, fireLps: qFire, zones, worstOverall };
  }

  /** The parts of the network that open links join: [{ ids, junctions, tanks, reservoirs }]. Water of one part never reaches another. */
  function joinedParts(network) {
    const nodes = network.nodes || [], byId = new Map(nodes.map((n) => [n.id, n])), next = new Map(nodes.map((n) => [n.id, []])), seen = new Set();
    (network.links || []).forEach((l) => { if (l.status !== 'closed' && next.has(l.from) && next.has(l.to)) { next.get(l.from).push(l.to); next.get(l.to).push(l.from); } });
    return nodes.filter((n) => !seen.has(n.id)).map((first) => {
      if (seen.has(first.id)) return null;
      const ids = [first.id]; seen.add(first.id);
      for (let i = 0; i < ids.length; i++) next.get(ids[i]).forEach((id) => { if (!seen.has(id)) { seen.add(id); ids.push(id); } });
      const of = (type) => ids.map((id) => byId.get(id)).filter((n) => n.type === type);
      return { ids: new Set(ids), junctions: of('junction'), tanks: of('tank'), reservoirs: of('reservoir') };
    }).filter(Boolean);
  }

  /** x of a small system of equations m x = b (the matrix of the joined tanks is always regular) */
  function solveSmall(m, b) {
    const a = m.map((row, i) => [...row, b[i]]), n = a.length;
    for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) { const f = a[k][i] / a[i][i]; for (let c = i; c <= n; c++) a[k][c] -= f * a[i][c]; }
    const x = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) x[i] = (a[i][n] - x.reduce((q, v, k) => q + (k > i ? a[i][k] * v : 0), 0)) / a[i][i];
    return x;
  }

  /**
   * What each tank gives in a day, and whether a rising main of its own has to bring it back in the filling hours:
   * Map id -> { dailyOutM3, own }. Tanks that a reservoir (with or without a pump) or another tank feeds through the pipes get
   * their water from the network; the rising mains of the others are not part of it. The tanks of a joined part are filled with
   * what its junctions take, neither more nor less, whatever else is in the file. avgRes: the network at the average demand;
   * extraLoads: demands that flow all day at the same rate (they are in avgRes too).
   */
  function tankFilling(network, pattern, stageScale, avgRes, extraLoads) {
    const daily = 86.4 * (pattern.reduce((s, v) => s + Math.max(0, num(v, 1)), 0) / 24 || 1), extra = new Map(), filling = new Map();
    (extraLoads || []).forEach((x) => extra.set(x.nodeId, (extra.get(x.nodeId) || 0) + Math.max(0, num(x.lps, 0))));
    joinedParts(network).filter((p) => p.tanks.length).forEach(({ junctions, tanks, reservoirs }) => {
      const byZone = new Map();
      let mean = 0, day = 0; // L/s and m3
      junctions.forEach((n) => {
        const own = num(n.demand, 0) * stageScale, more = extra.get(n.id) || 0;
        mean += own + more; day += own * daily + more * 86.4;
        if (zoneOf(n)) byZone.set(zoneOf(n), (byZone.get(zoneOf(n)) || 0) + own + more);
      });
      const flow = tanks.map((t) => { const nr = avgRes && avgRes.nodeResults ? avgRes.nodeResults[t.id] : null; return nr && nr.connected ? -num(nr.demand, 0) : 0; });
      const solved = flow.some((q) => q > 0), share = (t) => (byZone.get(zoneOf(t)) > 0 ? byZone.get(zoneOf(t)) : mean / tanks.length);
      // With no solution to go by, or for a tank that the pipes fill: the demand of its zone, or an even share of this part
      const list = tanks.map((t, i) => {
        const own = !reservoirs.length && flow[i] >= -Math.min(0.05, mean / 1000);
        return { t, own, gives: own && solved ? Math.max(0, flow[i]) : flow[i] > 0 ? flow[i] : share(t) };
      });
      const all = list.reduce((q, x) => q + (x.own ? x.gives : 0), 0);
      list.forEach(({ t, own, gives }) => filling.set(t.id, { own, dailyOutM3: own ? (all > 0 ? day * gives / all : 0) : mean > 0 ? day * gives / mean : 0 }));
    });
    return filling;
  }

  const BYPASS_MORE = 2e-5;
  /** The speed of each VFD pump in the 24 hours of the day, as a share of its full speed: Map id -> [24]. Full speed where the hour has none. */
  function vfdSpeeds(network, opts) {
    const pumps = (network.links || []).filter((l) => l.type === 'pump' && l.vfd === true && l.status !== 'closed');
    if (!pumps.length) return new Map();
    const run = runSimulation(network, Object.assign({}, opts, { mode: 'eps', epsHours: 24, stageScale: 1 }));
    // Not quite nothing: at speed 0 EPANET shuts the pump. In the bypass the water of the hour stands right at the end of the pump's
    // curve, where a rounded digit makes EPANET tell of too much flow: a hair faster lifts a few mm at most and keeps it inside.
    return new Map(pumps.map((l) => [l.id, Array.from({ length: 24 }, (_, h) => {
      const r = run.ok && run.steps[h] && run.steps[h].res.ok && run.steps[h].res.linkResults[l.id];
      return r && r.speed !== undefined ? Math.min(1, Math.max(0.01, r.speed + (r.vfd === 'bypass' ? BYPASS_MORE : 0))) : 1;
    })]));
  }

  /**
   * Run SSA or Multi-Day EPS (24 / 48 / 72 hours) without mutating design network
   */
  function runSimulation(network, opts) {
    if (!network || !Solver) return { ok: false, error: 'Network or solver missing.' };
    // The warnings of the solver go by the limits of the project, not by those an old file brought along
    if (opts && opts.criteria) network = Object.assign({}, network, { settings: Solver.withLimits(network.settings, opts.criteria) });
    const hasSrc = (network.nodes || []).some((n) => n.type === 'tank' || n.type === 'reservoir');
    if (!hasSrc) {
      return {
        ok: false,
        error: 'नेटवर्क में कोई OHT / स्रोत नहीं है — पहले Tab ④ (ज़ोनिंग) में "प्रस्तावित OHT लगाएँ" या Tab ② में स्रोत जोड़ें। (No OHT/Source in network.)'
      };
    }
    const o = opts || {};
    const mode = o.mode || 'eps'; // 'ssa' | 'eps'
    const stageScale = num(o.stageScale, 1.0);
    const pattern = Array.isArray(o.pattern) && o.pattern.length === 24 ? o.pattern : Array(24).fill(1.0);
    const fillHrs = Zoning ? Zoning.parseFillingWindows(o.fillHours || '5-12, 13-22') : Array(24).fill(true);
    const fillCount = Math.max(1, fillHrs.filter(Boolean).length);
    const onJunction = new Set(network.nodes.filter((n) => n.type === 'junction').map((n) => n.id)), lostLoads = [];
    // Water asked for where there is no junction (deleted, or a tank) is in no calculation: the verdict has to say so
    const placed = (list, fire) => (list || []).filter((x) => onJunction.has(x.nodeId) || (lostLoads.push({ fire, label: String(x.label || x.nodeId), lps: num(x.lps, 0) }), false));
    const extraLoads = placed(o.extraLoads, false), fireNodes = placed(o.fireNodes, true);

    // The peak of the design, unless the pattern goes higher
    const peakMult = Math.max(...pattern, num(o.peakFactor, 0) >= 1 ? num(o.peakFactor) : 1.8);

    // Always run 3 standard Design Load Cases (Average, Peak, Night, Fire). The peak has to do with the tanks down at their
    // lowest supply level, as in the design; the others are run at the usual level.
    const runCase = (name, mult, addFire, lowest) => {
      const cl = JSON.parse(JSON.stringify(network));
      if (lowest) cl.nodes.forEach((n) => { if (n.type === 'tank') n.initialLevel = Solver.tankDepths(n).least; });
      applyExtraAndFire(cl, mult * stageScale, extraLoads, addFire ? fireNodes : []);
      const r = Solver.solveNetwork(cl);
      return {
        name,
        mult: Number(mult.toFixed(2)),
        ok: r.ok,
        totalLps: r.ok ? Number((r.summary.totalDemandLps ?? r.summary.totalDemand ?? 0).toFixed(2)) : 0,
        minP: r.ok ? fx2(r.summary.minPressure) : 0,
        maxP: r.ok ? fx2(r.summary.maxPressure) : 0,
        maxV: r.ok ? Number(r.summary.maxVelocity.toFixed(2)) : 0,
        res: r
      };
    };

    const loadCases = [
      runCase('Average (×1.0)', 1.0, false),
      runCase(`Peak (Design, ×${Number(peakMult.toFixed(2))}, tanks at their lowest level)`, peakMult, false, true),
      runCase('Night (Min Hr)', Math.min(...pattern, 0.35), false)
    ];
    let fireScreening = null;
    if (fireNodes.length) {
      loadCases.push(runCase('Targeted Fire', 1.0, true));
    } else if (num(o.autoFireScreenLps, 0) > 0) {
      fireScreening = screenFireWeakestPerOZ(network, num(o.autoFireScreenLps, 15), { baseMult: stageScale, extraLoads });
      if (fireScreening.ok && fireScreening.worstOverall) {
        const cl = JSON.parse(JSON.stringify(network));
        applyExtraAndFire(cl, stageScale, extraLoads, [{ nodeId: fireScreening.worstOverall.nodeId, lps: fireScreening.fireLps }]);
        const r = Solver.solveNetwork(cl);
        loadCases.push({
          name: `Fire Weakest (${fireScreening.worstOverall.label})`,
          mult: 1.0,
          ok: r.ok,
          totalLps: r.ok ? Number((r.summary.totalDemandLps ?? r.summary.totalDemand ?? 0).toFixed(2)) : 0,
          minP: (r.ok && Number.isFinite(Number(r.summary.minPressure))) ? Number(Number(r.summary.minPressure).toFixed(2)) : 0,
          maxP: (r.ok && Number.isFinite(Number(r.summary.maxPressure))) ? Number(Number(r.summary.maxPressure).toFixed(2)) : 0,
          maxV: (r.ok && Number.isFinite(Number(r.summary.maxVelocity))) ? Number(Number(r.summary.maxVelocity).toFixed(2)) : 0,
          res: r
        });
      }
    }

    if (mode === 'ssa') {
      let mult = 1.0;
      if (o.ssaLoad === 'peak') mult = peakMult;
      else if (o.ssaLoad === 'night') mult = Math.min(...pattern, 0.35);
      else if (o.ssaLoad === 'hour') mult = pattern[Math.max(0, Math.min(23, Math.round(num(o.ssaHour, 7))))] || 1.0;
      else if (o.ssaLoad === 'custom') mult = Math.max(0.1, num(o.ssaFactor, 1.5));

      const cl = JSON.parse(JSON.stringify(network));
      applyExtraAndFire(cl, mult * stageScale, extraLoads, fireNodes);
      const res = Solver.solveNetwork(cl);
      if (!res.ok) return { ok: false, error: solveError(res) };
      return {
        ok: true,
        mode: 'ssa',
        mult,
        steps: [{ hour: 0, mult, res, tanks: [], fire: fireNodes.length > 0 }],
        loadCases,
        lostLoads,
        labels: labelsOf(network),
        pipes: pipesOf(network),
        weakSpots: Object.assign(extractWeakSpots(network, res), { fire: fireNodes.length > 0 }),
        tankSummary: []
      };
    }

    // EPS: 24, 48, or 72 hours with OHT cylindrical continuity + zone-matched filling window inflows
    const totalHours = [24, 48, 72].includes(Number(o.epsHours)) ? Number(o.epsHours) : 24;
    const baseClone = JSON.parse(JSON.stringify(network));
    const avgRes = loadCases[0] && loadCases[0].res && loadCases[0].res.ok ? loadCases[0].res : null;
    const tanks = (baseClone.nodes || []).filter((n) => n.type === 'tank');
    const filling = tankFilling(baseClone, pattern, stageScale, avgRes, extraLoads);
    const tankState = tanks.map((t) => {
      // The tank as it is: a larger one taken in its place would hold water that is not there
      const { least: minLvl, first: initLvl, full: maxLvl } = Solver.tankDepths(t), dia = num(t.diameter, 0) > 0 ? num(t.diameter) : 12;
      const areaM2 = Math.PI * dia * dia * 0.25;
      const capM3 = areaM2 * maxLvl;
      const { dailyOutM3, own } = filling.get(t.id), inflowPerFillHrM3 = own ? dailyOutM3 / fillCount : 0;
      return {
        id: t.id, label: t.label, dia, areaM2, capM3, minLvl, maxLvl,
        dailyOutM3: Number(dailyOutM3.toFixed(1)),
        inflowPerFillHrM3,
        level: initLvl, minObs: initLvl, maxObs: initLvl,
        overflowHrs: 0, shortageHrs: 0, shortM3: 0, emptyAt: null, historyPct: [] // emptyAt: hours from the start of the run
      };
    });

    // Where pipes join tanks, or a tank and a reservoir, what a tank gives changes as the levels move: `net` is such a part of
    // the network, to be followed through the hour in short steps. Everywhere else the hour is one step.
    const parts = joinedParts(baseClone).filter((p) => p.tanks.length).map((p) => ({
      tanks: tankState.filter((ts) => p.ids.has(ts.id)), closed: !p.reservoirs.length,
      net: p.tanks.length + p.reservoirs.length < 2 ? null
        : Object.assign({}, network, { nodes: network.nodes.filter((n) => p.ids.has(n.id)), links: network.links.filter((l) => p.ids.has(l.from) && p.ids.has(l.to)) })
    }));

    // Fire is tested in the worst (highest-demand) hour of day 1 unless a start hour is given
    const fireHour = fireHourOf(pattern, o.fireStartHour);

    const steps = [];
    for (let h = 0; h < totalHours; h++) {
      const h24 = h % 24;
      const mult = pattern[h24] ?? 1.0;
      // An OHT that runs down to its minimum level stops supplying, as in EPANET
      const solveStep = (dryIds, of) => {
        const stepNet = JSON.parse(JSON.stringify(of || network));
        tankState.forEach((ts) => {
          const tn = stepNet.nodes.find((n) => n.id === ts.id);
          if (tn) tn.initialLevel = ts.level;
        });
        if (dryIds.size) stepNet.links.forEach((l) => { if (dryIds.has(l.from) || dryIds.has(l.to)) l.status = 'closed'; });
        applyExtraAndFire(stepNet, mult * stageScale, extraLoads, h === fireHour ? fireNodes : []);
        return Solver.solveNetwork(stepNet);
      };
      const inflowM3 = (ts) => (fillHrs[h24] ? ts.inflowPerFillHrM3 : 0);
      const outflowM3 = (r, ts) => {
        const nr = r.ok && r.nodeResults[ts.id];
        return (nr ? Math.max(0, -nr.demand) : (ts.dailyOutM3 / 86.4) * mult) * 3.6;
      };
      // Water that comes back into the tank through the pipes
      const returnM3 = (r, ts) => { const nr = r.ok && r.nodeResults[ts.id]; return nr ? Math.max(0, nr.demand) * 3.6 : 0; };
      const gives = (r, ts) => outflowM3(r, ts) - returnM3(r, ts); // into the pipes in an hour, m3 (minus: it takes water)
      const dry = new Set(), spilt = new Set();
      let res = solveStep(dry), highest = null; // highest: { p, id } within the hour, where levels move in it

      /**
       * Joined tanks through this hour, in steps of a quarter or less: moves ts.level. A tank that runs out goes into `dry` and is
       * cut off until the hour ends; the others go on. One that gets full takes no more than it gives (solveNetwork sees to that).
       * Only this part is solved, so nothing else in the file has a say in it.
       */
      const follow = ({ tanks: of, net, closed }) => {
        const n = of.length, out = (i) => dry.has(of[i].id);
        const state = () => {
          const r = solveStep(dry, net);
          if (r.ok) onJunction.forEach((id) => { const nr = r.nodeResults[id]; if (nr && nr.connected && (!highest || nr.pressure > highest.p)) highest = { p: nr.pressure, id }; });
          return { r, q: of.map((ts) => gives(r, ts)), still: of.map((ts, i) => out(i) || (r.fullTanks || []).includes(ts.id)) }; // still: full and throttled, or cut off
        };
        let { r, q, still } = state(), slope = null, at = [], left = 1, lacking = 0, passed = 0; // q: m3/h; slope: m3/h for each metre of level; left: h; passed: m3/h
        while (left > 1e-9) {
          // How the flows answer to the levels. Without it two tanks would hand the same water to and fro from step to step.
          if (!slope || of.some((ts, i) => Math.abs(ts.level - at[i].level) > 0.1 || still[i] !== at[i].still)) {
            at = of.map((ts, i) => ({ level: ts.level, still: still[i] })); slope = of.map(() => Array(n).fill(0));
            for (let k = 0; k < (closed && !still[n - 1] ? n - 1 : n); k++) {
              if (still[k]) continue;
              const dh = of[k].level + 0.05 > of[k].maxLvl ? -0.05 : 0.05;
              of[k].level += dh; const moved = solveStep(dry, net); of[k].level -= dh;
              if (moved.ok) of.forEach((ts, i) => { if (!still[i]) slope[i][k] = (gives(moved, ts) - q[i]) / dh; });
            }
            if (closed && !still[n - 1]) slope.forEach((row, i) => { if (!still[i]) row[n - 1] = -row.slice(0, n - 1).reduce((x, v) => x + v, 0); }); // all levels up by a metre: the same flows
          }
          // A tank that is empty passes its filling on: the others have that much less to give
          const fills = of.map((ts, i) => (out(i) ? 0 : inflowM3(ts))), draw = q.map((v, i) => (out(i) ? 0 : Math.max(0, v))), sum = draw.reduce((x, v) => x + v, 0);
          const come = of.map((ts, i) => (out(i) ? 0 : fills[i] - q[i] + (sum > 0 ? (passed * draw[i]) / sum : 0)));
          const stepOf = (dt) => {
            // The flows are taken at the middle of the step, or nearer to its end where a level settles within the step: exact for a level that settles evenly
            const z = Math.max(...of.map((ts, i) => (slope[i][i] * dt) / ts.areaM2)), theta = z > 0.01 ? 1 / (1 - Math.exp(-z)) - 1 / z : 0.5, bends = slope.map((row) => row.map((v) => v * theta));
            const full = of.map(() => false); // full and more is coming: the level stays where it is
            const rises = () => solveSmall(bends.map((row, i) => row.map((v, k) => (full[i] ? 0 : v) + (i === k ? of[i].areaM2 / dt : 0))), come.map((v, i) => (full[i] ? 0 : v)));
            let rise = rises();
            for (let more = true; more;) {
              more = false;
              of.forEach((ts, i) => { if (!full[i] && !out(i) && rise[i] > 0 && ts.level > ts.maxLvl - 1e-9) full[i] = more = true; });
              if (more) rise = rises();
            }
            return { dt, full, rise, gave: (i) => q[i] + bends[i].reduce((x, v, k) => x + v * rise[k], 0) }; // gave: in this step, the others having moved
          };
          let step = stepOf(Math.min(left, 0.25));
          const most = Math.max(...step.rise.map(Math.abs));
          if (most > 0.25) step = stepOf((step.dt * 0.25) / most); // no level moves by much more than 0.25 m in a step
          const { rise, full } = step;
          let part = 1, first = -1;
          of.forEach((ts, i) => {
            const has = ts.level - ts.minLvl, room = ts.maxLvl - ts.level;
            if (rise[i] * part > room) { part = room / rise[i]; first = -1; } // the step ends when a tank is full ...
            if (out(i) || (has + rise[i] * part) * ts.areaM2 > -1e-6) return;
            const f = Math.max(0, has) / -rise[i];
            if (f < part) { part = f; first = i; } // ... or empty
          });
          const dt = step.dt * part; left -= dt;
          of.forEach((ts, i) => { ts.level += rise[i] * part; if (ts.level > ts.maxLvl - 1e-9) ts.level = ts.maxLvl; });
          of.forEach((ts, i) => {
            if (!full[i]) return;
            const draws = step.gave(i), over = (fills[i] - draws) * dt;
            if (over < 0) { ts.level += over / ts.areaM2; return; }
            const back = Math.min(over, Math.max(0, -draws * dt)), from = of.map((x, k) => (k === i || out(k) ? 0 : Math.max(0, q[k]))), all = from.reduce((x, v) => x + v, 0);
            if (over - back > 1e-6) spilt.add(ts.id); // what its own filling brought runs over
            // What the pipes would still have brought within the step stays in the tanks it came from
            if (all > 0 && closed) from.forEach((v, k) => {
              const dh = (back * v) / all / of[k].areaM2, room = Math.max(0, of[k].maxLvl - of[k].level);
              of[k].level += Math.min(dh, room);
              if ((dh - room) * of[k].areaM2 > 1e-6) spilt.add(of[k].id); // it was full itself: its own filling runs over
            });
          });
          if (first < 0) { if (left > 1e-9) ({ r, q, still } = state()); continue; }
          const empty = of[first];
          empty.level = empty.minLvl; dry.add(empty.id); if (empty.emptyAt === null) empty.emptyAt = h + 1 - left;
          ({ r, q, still } = state()); slope = null;
          // What the junctions lack from now on, less the filling of the tanks that are empty
          const load = { nodes: JSON.parse(JSON.stringify(net.nodes)) }; applyExtraAndFire(load, mult * stageScale, extraLoads, h === fireHour ? fireNodes : []);
          const without = load.nodes.filter((x) => x.type === 'junction' && !(r.ok && r.nodeResults[x.id] && r.nodeResults[x.id].connected));
          const cut = without.reduce((x, v) => x + num(v.demand, 0) * 3.6, 0), comes = of.reduce((x, ts, i) => x + (out(i) ? inflowM3(ts) : 0), 0), lack = Math.max(0, cut - comes);
          passed = Math.max(0, comes - cut);
          if (lack > lacking) { empty.shortM3 += (lack - lacking) * left; lacking = lack; }
          if (of.every((ts, i) => out(i))) break;
        }
      };

      const start = tankState.map((ts) => ts.level), next = new Map();
      parts.filter((p) => p.net).forEach((p) => { follow(p); p.tanks.forEach((ts) => next.set(ts.id, ts.level)); });
      tankState.forEach((ts, i) => { ts.level = start[i]; });
      // A tank that is alone in its network gives what the junctions take, whatever its level
      parts.filter((p) => !p.net).forEach(({ tanks: [ts] }) => {
        const stored = Math.max(0, ts.level - ts.minLvl) * ts.areaM2, fills = inflowM3(ts), asked = gives(res, ts), short = asked > (stored + fills) * (1 + 1e-6) + 1e-6; // m3; 1 ml or a millionth is what the solution leaves open
        if (short) {
          dry.add(ts.id);
          ts.shortM3 += asked - stored - fills;
          if (ts.emptyAt === null) ts.emptyAt = h + stored / (asked - fills); // it is filled while it empties
        }
        const level = short ? ts.minLvl : ts.level + (fills - asked) / ts.areaM2;
        if (level > ts.maxLvl + 1e-9) spilt.add(ts.id);
        next.set(ts.id, level);
      });
      if (dry.size) res = solveStep(dry);

      const snapTanks = tankState.map((ts) => {
        const isDry = dry.has(ts.id);
        const nextLvl = Math.max(ts.minLvl, Math.min(ts.maxLvl, next.get(ts.id)));
        if (isDry) ts.shortageHrs++;
        if (spilt.has(ts.id)) ts.overflowHrs++;
        ts.level = nextLvl;
        ts.minObs = Math.min(ts.minObs, isDry ? ts.minLvl : nextLvl);
        if (nextLvl > ts.maxObs) ts.maxObs = nextLvl;
        const pct = Math.round((nextLvl / ts.maxLvl) * 100);
        ts.historyPct.push(pct);
        return { id: ts.id, label: ts.label, level: Number(nextLvl.toFixed(2)), pct, filling: fillHrs[h24], dry: isDry, over: spilt.has(ts.id) };
      });

      // Lowest pressure of the hour; 0 when an empty OHT leaves junctions without water
      const cutOff = dry.size > 0 && res.ok && Object.keys(res.nodeResults).some((id) => !res.nodeResults[id].connected);
      const minPressureM = res.ok && !cutOff ? fx2(res.summary.minPressure) : 0;
      steps.push({ hour: h, hour24: h24, mult, res, tanks: snapTanks, cutOff, minPressureM, fire: h === fireHour && fireNodes.length > 0,
        highest: highest && res.ok && highest.p > num(res.summary.maxPressure, 0) + 0.005 ? highest : null }); // when it is above that at the start of the hour
    }

    const failedHours = steps.filter((s) => !s.res.ok).length;
    if (failedHours === steps.length) return { ok: false, error: solveError(steps[0].res) };

    const worstStep = steps.reduce((w, s) => {
      const p = s.res.ok ? s.minPressureM : 999;
      return p < w.p ? { p, step: s } : w;
    }, { p: Infinity, step: steps[0] }).step;

    return {
      ok: true,
      mode: 'eps',
      totalHours,
      steps,
      loadCases,
      lostLoads,
      labels: labelsOf(network),
      pipes: pipesOf(network),
      fireScreening,
      weakSpots: Object.assign(extractWeakSpots(network, worstStep.res, { cutAsZero: worstStep.cutOff }), { fire: Boolean(worstStep.fire) }),
      fireHour: fireNodes.length ? fireHour : null,
      dryHours: steps.filter((s) => s.tanks.some((t) => t.dry)).length,
      failedHours,
      tankSummary: tankState
    };
  }

  /** Names of the junctions, for the verdict */
  const labelsOf = (network) => Object.fromEntries((network.nodes || []).filter((n) => n.type === 'junction').map((n) => [n.id, String(n.label || n.id)]));

  /** 'Peak (Design, ×2.5)' -> 'पीक (×2.5)' */
  function caseHi(name) {
    const n = String(name), x = (/[×x]\s?([\d.]+)/.exec(n) || [])[1];
    const hi = /fire/i.test(n) ? 'आग के समय' : /^average/i.test(n) ? 'औसत मांग' : /^peak/i.test(n) ? 'पीक' : /^night/i.test(n) ? 'रात' : '';
    return hi ? `${hi}${x ? ` (×${x}${/lowest level/.test(n) ? ', टंकी सबसे निचले स्तर पर' : ''})` : ''}` : n;
  }

  const LEAST = 1e-6; // m, what a solution leaves open; no slack on the least pressure
  /** Which tank of the list runs out first and when, and the water missing in all of them: 'T-1 runs out at 04:59, 31 L missing'; named: false leaves the name out. */
  function shortOfWater(tanks, isHi, named = true) {
    const out = (tanks || []).filter((t) => Number.isFinite(t.emptyAt)).sort((a, b) => a.emptyAt - b.emptyAt);
    if (!out.length) return '';
    const min = Math.floor(out[0].emptyAt * 60 + 1e-6), day = Math.floor(min / 1440) + 1, two = (v) => String(v).padStart(2, '0');
    const at = `${two(Math.floor(min / 60) % 24)}:${two(min % 60)}`, m3 = out.reduce((q, t) => q + t.shortM3, 0);
    const water = m3 < 5e-4 ? '' : m3 < 1 ? `${Math.max(1, Math.round(m3 * 1000))} L` : `${m3 < 100 ? Number(m3.toFixed(1)) : Math.round(m3).toLocaleString()} KL`;
    return isHi ? `${named ? `${out[0].label} का ` : ''}पानी ${at} बजे${day > 1 ? ` (दिन ${day})` : ''} ख़त्म${water && `, ${out.length > 1 ? 'सब टंकियों में ' : ''}कुल ${water} कम`}`
      : `${named ? `${out[0].label} ` : ''}runs out at ${at}${day > 1 ? ` (day ${day})` : ''}${water && `, ${water} missing${out.length > 1 ? ' in all tanks' : ''}`}`;
  }

  /** A pressure below `need` as it is shown: never rounded up to what is needed. */
  const short = (p, need) => (fx2(p) < need ? fx2(p) : Math.floor(p * 1000) / 1000);

  /**
   * Is the network good enough in this run? { pass, reasons, warnings: [{ hi, en }] } - limits: { minP, maxP } in m.
   * Too little pressure always fails. Too much is a warning; in the load cases more than 5 m above the limit fails, as in the
   * design. In the hours of the day the water stands above its usual level for a while: they only ever warn.
   */
  function verdict(run, limits) {
    const minP = num(limits && limits.minP, 17), maxP = num(limits && limits.maxP, 28), speed = Solver.velocityLimits({ maxVelocityMs: limits && limits.maxV }), maxV = speed.max, reasons = [], warnings = [];
    (run.lostLoads || []).forEach((x) => reasons.push({ hi: `${x.fire ? 'आग का पानी' : 'अतिरिक्त मांग'} ${x.lps} L/s (${x.label}) हिसाब में नहीं है: वहाँ कोई जंक्शन नहीं है। उसे किसी जंक्शन पर लगाएँ या सूची से हटाएँ`,
      en: `${x.fire ? 'fire water' : 'extra demand'} of ${x.lps} L/s (${x.label}) is not in the calculation: there is no junction there. Put it on a junction or take it off the list` }));
    (run.loadCases || []).forEach((c) => {
      const fire = /fire/i.test(c.name);
      if (!c.ok) reasons.push({ hi: `${caseHi(c.name)}: गणना नहीं हो सकी`, en: `${c.name}: could not be solved` });
      else {
        const low = fire ? 0 : minP, least = c.res && c.res.summary && Number.isFinite(c.res.summary.minPressure) ? c.res.summary.minPressure : c.minP;
        const n = Object.values((c.res && c.res.nodeResults) || {}).filter((r) => r.tankLevel == null && (r.connected === false ? num(r.demand, 0) > 0 : num(r.pressure, 0) < low - LEAST)).length;
        ((c.res && c.res.valvesShort) || []).forEach((v) => reasons.push({ hi: `${caseHi(c.name)}: ${Solver.tightValveText(v, true)}`, en: `${c.name}: ${Solver.tightValveText(v, false)}` }));
        const dry = Object.values((c.res && c.res.nodeResults) || {}).filter((r) => r.connected === false && num(r.demand, 0) > 0).length;
        if (dry) reasons.push({ hi: `${caseHi(c.name)}: ${dry} जंक्शन तक पानी नहीं पहुँचता (किसी टंकी से जुड़े नहीं)`, en: `${c.name}: ${dry} junction(s) get no water, as they are joined to no tank` });
        if (least < -LEAST) reasons.push({ hi: `${caseHi(c.name)}: दबाव ${short(least, 0)} m — ${n || 'कुछ'} जंक्शन पर पानी नहीं पहुँचेगा या सीमा से कम है`, en: `${c.name}: pressure ${short(least, 0)} m, water does not reach or is short at ${n || 'some'} junction(s)` });
        else if (least < low - LEAST) reasons.push({ hi: `${caseHi(c.name)}: सबसे कम दबाव ${short(least, low)} m, चाहिए ${low} m${n ? ` (${n} जंक्शन)` : ''}`, en: `${c.name}: lowest pressure ${short(least, low)} m, ${low} m needed${n ? ` (${n} junctions)` : ''}` });
        if (c.res && c.res.converged === false) reasons.push({ hi: `${caseHi(c.name)}: हल पूरा नहीं हुआ, इसलिए इसके दबाव और बहाव पर भरोसा न करें`, en: `${c.name}: the solution is not complete, so its pressures and flows cannot be relied on` });
        const over = fire ? '' : Solver.overLimit(c.maxP, maxP);
        if (over) (over === 'fail' ? reasons : warnings).push({ hi: `${caseHi(c.name)}: सबसे ज़्यादा दबाव ${c.maxP} m, सीमा ${maxP} m`, en: `${c.name}: highest pressure ${c.maxP} m, limit ${maxP} m` });
        const v = fire || !c.res || !c.res.summary ? 0 : num(c.res.summary.maxVelocity, 0);
        if (v > maxV) warnings.push({ velocity: true, hi: `${caseHi(c.name)}: सबसे तेज़ बहाव ${v.toFixed(2)} m/s, सीमा ${maxV} m/s`, en: `${c.name}: highest velocity ${v.toFixed(2)} m/s, limit ${maxV} m/s` });
      }
    });
    if (run.dryHours) {
      const [hi, en] = [true, false].map((x) => shortOfWater(run.tankSummary, x));
      reasons.push({ hi: `${run.dryHours} ${run.dryHours > 1 ? 'घंटों' : 'घंटे'} में टंकी में पानी कम पड़ा${hi && `: ${hi}`}`, en: `a tank is short of water in ${run.dryHours} h${en && `: ${en}`}` });
    }
    if (run.failedHours) reasons.push({ hi: `${run.failedHours} घंटों की गणना नहीं हो सकी`, en: `${run.failedHours} hour(s) could not be solved` });
    const open = (run.steps || []).filter((s) => s.res && s.res.ok && s.res.converged === false).length;
    if (open) {
      reasons.push(run.mode === 'ssa' ? { hi: 'चलाई गई स्थिति का हल पूरा नहीं हुआ', en: 'the solution of the load you ran is not complete' }
        : { hi: `${open} घंटों का हल पूरा नहीं हुआ`, en: `the solution of ${open} hour(s) is not complete` });
    }
    hoursJudged(run, minP, maxP, reasons, warnings);
    const fast = velocitySpots(run, speed).high;
    if (fast.length) {
      const top = fast[0], at = top.hour24 === null ? '' : `, ${String(top.hour24).padStart(2, '0')}:00`;
      warnings.push({ velocity: true, hi: `${fast.length} पाइप में बहाव ${maxV} m/s की सीमा से तेज़; सबसे तेज़ ${top.velocity.toFixed(2)} m/s, पाइप ${top.label} में${at}`, en: `${fast.length} pipe(s) above the velocity limit of ${maxV} m/s; highest ${top.velocity.toFixed(2)} m/s, in pipe ${top.label}${at}` });
    }
    return { pass: !reasons.length, reasons, warnings };
  }

  /** The hours of the day, or the one moment that was run, against the limits; hours without a full solution are told by verdict(). */
  function hoursJudged(run, minP, maxP, reasons, warnings) {
    const once = run.mode === 'ssa', labelOf = run.labels || {};
    const worst = (s, sign) => {
      let at = null;
      Object.entries(s.res.nodeResults).forEach(([id, r]) => {
        if (r.tankLevel != null || r.head == null || r.connected === false || !Number.isFinite(r.pressure) || !(id in labelOf)) return;
        if (!at || sign * r.pressure > sign * at.p) at = { p: r.pressure, id, s };
      });
      if (at && sign > 0 && s.highest && s.highest.p > at.p) at = { p: s.highest.p, id: s.highest.id, s, within: true }; // a tank got full in this hour, say
      return at;
    };
    const known = (run.steps || []).filter((s) => s.res && s.res.ok && s.res.converged !== false && s.res.nodeResults);
    const tell = (list, need, hi, en) => {
      const top = need === null;
      const at = list.reduce((a, b) => ((top ? b.p > a.p : b.p < a.p) ? b : a)), two = (v) => `${String(v).padStart(2, '0')}:00`, hour = two(num(at.s.hour24, 0)) + (at.within ? `-${two((num(at.s.hour24, 0) + 1) % 24)}` : ''), day = Math.floor(num(at.s.hour, 0) / 24) + 1, p = top || at.p.toFixed(2) < need ? at.p.toFixed(2) : short(at.p, need);
      return { hi: once ? `चलाई गई स्थिति में ${hi} ${p} m, जंक्शन ${labelOf[at.id]} पर`
        : `${run.steps.length} में से ${list.length} घंटों में ${hi} ${p} m, जंक्शन ${labelOf[at.id]} पर, ${hour} बजे${day > 1 ? ` (दिन ${day})` : ''}`,
      en: once ? `the load you ran: ${en} ${p} m, at junction ${labelOf[at.id]}`
        : `${list.length} of ${run.steps.length} hours: ${en} ${p} m, at junction ${labelOf[at.id]}, ${hour}${day > 1 ? ` (day ${day})` : ''}` };
    };
    const high = known.map((s) => worst(s, 1)).filter((x) => x && Solver.overLimit(x.p, maxP));
    if (high.length) warnings.push(tell(high, null, `दबाव ${maxP} m की सीमा से ऊपर; सबसे ज़्यादा`, `pressure above the limit of ${maxP} m; highest`));
    // While fire water is drawn the pressure has to stay above zero; an hour with an empty tank is told as that
    [[false, minP], [true, 0]].forEach(([fire, need]) => {
      const low = known.filter((s) => Boolean(s.fire) === fire && !s.cutOff).map((s) => worst(s, -1)).filter((x) => x && x.p < need - LEAST);
      if (low.length) reasons.push(tell(low, need, `${fire ? 'आग के समय ' : ''}दबाव ${need} m से कम; सबसे कम`, `pressure below ${need} m${fire ? ' while fire water is drawn' : ''}; lowest`));
    });
  }

  /** 'low', 'high' or '' (within the limits). While fire water is drawn the pressure only has to stay above zero, as in verdict(). */
  const pressureSide = (pressure, limits, fire) => Solver.pressureSide(pressure, { minP: num(limits && limits.minP, 17), maxP: num(limits && limits.maxP, 28) }, fire);

  const solvedSteps = (run, part) => ((run && run.steps) || []).filter((s) => s.res && s.res.ok && s.res.converged !== false && s.res[part]);
  /** The hour of a step: its clock time, and its place in the run (of 24, 48 or 72 hours). */
  const hourOf = (run, s) => ({ hour24: run.mode === 'ssa' ? null : num(s.hour24, 0), step: num(s.hour, 0) });

  /**
   * The junctions with the least pressure, each at its worst hour: { below, lowest }, both [{ id, label, pressure, hour24, step, fire }].
   * below: every one that is under the least pressure allowed in any hour (under zero while fire water is drawn). lowest: the five
   * lowest of all, whether good or not; the hour of fire water has a limit of its own and is left out of these.
   */
  function lowPressureSpots(run, limits) {
    const labelOf = (run && run.labels) || {}, below = new Map(), all = new Map();
    const keep = (list, x) => { if (!list.has(x.id) || x.pressure < list.get(x.id).pressure - LEAST) list.set(x.id, x); }; // of equal hours the first
    solvedSteps(run, 'nodeResults').forEach((s) => Object.entries(s.res.nodeResults).forEach(([id, r]) => {
      if (!(id in labelOf) || r.tankLevel != null) return;
      const pressure = r.connected !== false && r.head != null ? r.pressure : s.cutOff ? 0 : NaN; // an empty tank: no water there in this hour
      if (!Number.isFinite(pressure)) return;
      const x = Object.assign({ id, label: labelOf[id], pressure, fire: Boolean(s.fire) }, hourOf(run, s));
      if (pressureSide(pressure, limits, x.fire) === 'low') keep(below, x);
      if (!x.fire || run.mode === 'ssa') keep(all, x);
    }));
    const sorted = (m) => [...m.values()].sort((a, b) => a.pressure - b.pressure);
    return { below: sorted(below), lowest: sorted(all).slice(0, 5) };
  }

  /** The clock time of a step, as written in a file: '07:00', 'day 2, 07:00'; within: reached in the course of that hour. */
  function timeOf(run, s, within) {
    if (run.mode === 'ssa') return 'the one load that was run';
    const two = (h) => `${String(h % 24).padStart(2, '0')}:00`, h = num(s.hour24, 0), day = Math.floor(num(s.hour, 0) / 24) + 1;
    return `${day > 1 ? `day ${day}, ` : ''}${two(h)}${within ? `-${two(h + 1)}` : ''}${s.fire ? ' (fire water)' : ''}`;
  }

  /**
   * The least and the greatest of every junction's pressure and every pipe's velocity in a run of hours, with the time of each:
   * { nodes, links }, both id -> { min, minAt, max, maxAt }. Where an empty tank leaves a junction or an open pipe without water it is 0.
   */
  function dayRange(run) {
    const labelOf = (run && run.labels) || {}, pipes = (run && run.pipes) || {}, nodes = new Map(), links = new Map();
    const take = (map, id, v, s, within) => {
      if (!Number.isFinite(v)) return;
      const x = map.get(id) || { min: Infinity, max: -Infinity };
      if (v < x.min - LEAST && !within) Object.assign(x, { min: v, minAt: timeOf(run, s) });
      if (v > x.max + LEAST) Object.assign(x, { max: v, maxAt: timeOf(run, s, within) });
      map.set(id, x);
    };
    solvedSteps(run, 'nodeResults').forEach((s) => {
      Object.entries(s.res.nodeResults).forEach(([id, r]) => { if (id in labelOf) take(nodes, id, r.connected !== false && r.head != null ? r.pressure : s.cutOff ? 0 : NaN, s); });
      if (s.highest && s.highest.id in labelOf) take(nodes, s.highest.id, s.highest.p, s, true);
      Object.entries(s.res.linkResults || {}).forEach(([id, r]) => { if (id in pipes && pipes[id].status !== 'closed') take(links, id, r.active === false ? 0 : r.velocity, s); });
    });
    return { nodes, links };
  }

  /** Junctions above the highest pressure allowed in any hour of the run, each with its highest: [{ id, label, pressure, hour24, step }], the worst first. */
  function overPressureSpots(run, limits) {
    const labelOf = (run && run.labels) || {}, top = new Map();
    const take = (id, p, s, within = false) => { // within: reached in the course of that hour, as a tank got full
      if (!(id in labelOf) || !Number.isFinite(p) || !Solver.overLimit(p, num(limits && limits.maxP, 28))) return;
      if (!top.has(id) || p > top.get(id).pressure + LEAST) top.set(id, Object.assign({ id, label: labelOf[id], pressure: p, within }, hourOf(run, s)));
    };
    solvedSteps(run, 'nodeResults').forEach((s) => {
      Object.entries(s.res.nodeResults).forEach(([id, r]) => { if (r.tankLevel == null && r.head != null && r.connected !== false) take(id, r.pressure, s); });
      if (s.highest) take(s.highest.id, s.highest.p, s, true);
    });
    return [...top.values()].sort((a, b) => b.pressure - a.pressure);
  }

  /**
   * Pipes outside the velocity limits { min, max }, each at its fastest hour (the hour of fire water left out): { high, low }.
   * low: even then below the least velocity; slow flow in a quiet hour alone is no fault.
   */
  function velocitySpots(run, limits) {
    const pipes = (run && run.pipes) || {}, top = new Map();
    solvedSteps(run, 'linkResults').filter((s) => !s.fire).forEach((s) => {
      Object.entries(s.res.linkResults).forEach(([id, r]) => {
        if (!(id in pipes) || r.active === false || !Number.isFinite(r.velocity)) return;
        if (!top.has(id) || r.velocity > top.get(id).velocity + LEAST) top.set(id, { id, label: pipes[id].label, dia: pipes[id].diameter, velocity: r.velocity, ...hourOf(run, s) });
      });
    });
    const of = (side) => [...top.values()].filter((x) => Solver.velocitySide(pipes[x.id], x.velocity, true, limits) === side);
    return { high: of('high').sort((a, b) => b.velocity - a.velocity), low: of('low').sort((a, b) => a.velocity - b.velocity) };
  }

  function buildSimChartSVG(simData, minPressureM) {
    const limitP = num(minPressureM, 17);
    if (!simData || !Array.isArray(simData.steps) || simData.steps.length < 2) return '';
    const W = 440, H = 155, pL = 40, pR = 16, pT = 16, pB = 24;
    const plotW = W - pL - pR, plotH = H - pT - pB;
    const n = simData.steps.length;
    const sx = (i) => pL + (i / Math.max(1, n - 1)) * plotW;

    const minPs = simData.steps.map((s) => num(s.minPressureM, s.res.ok ? num(s.res.summary.minPressure, 0) : 0));
    const maxP = Math.max(30, limitP, ...minPs) * 1.1, lowP = Math.min(0, ...minPs) * 1.05; // pressures below zero are drawn below zero
    const syP = (v) => pT + plotH - ((v - lowP) / (maxP - lowP)) * plotH;
    const pPts = minPs.map((p, i) => `${sx(i).toFixed(1)},${syP(p).toFixed(1)}`).join(' ');

    const colors = ['#38bdf8', '#22c55e', '#f97316', '#c084fc'];
    const tankLines = (simData.tankSummary || []).slice(0, 4).map((ts, ti) => {
      const pts = ts.historyPct.map((pct, i) => `${sx(i).toFixed(1)},${(pT + plotH - (pct / 100) * plotH).toFixed(1)}`).join(' ');
      return `<polyline points="${pts}" fill="none" stroke="${colors[ti % colors.length]}" stroke-width="2"/>`;
    }).join('');

    const cpheeoY = syP(limitP).toFixed(1);
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="background:var(--canvas-bg, #ffffff);border:1px solid var(--border, #cbd5e1);border-radius:7px">
      <line x1="${pL}" y1="${pT + plotH}" x2="${W - pR}" y2="${pT + plotH}" stroke="var(--text-dim, #334155)"/>
      <line x1="${pL}" y1="${cpheeoY}" x2="${W - pR}" y2="${cpheeoY}" stroke="var(--err, #ef4444)" stroke-dasharray="4,3" stroke-width="1"/>
      <text x="${W - pR - 2}" y="${Number(cpheeoY) - 3}" text-anchor="end" font-size="8" fill="var(--err, #dc2626)">${limitP} m Min</text>
      ${lowP < 0 ? `<line x1="${pL}" y1="${syP(0).toFixed(1)}" x2="${W - pR}" y2="${syP(0).toFixed(1)}" stroke="var(--text-dim, #334155)" stroke-width="0.8"/><text x="${pL - 4}" y="${(syP(0) + 3).toFixed(1)}" text-anchor="end" font-size="8" fill="var(--text-dim, #475569)">0 m</text><text x="${pL - 4}" y="${pT + plotH}" text-anchor="end" font-size="8" fill="var(--err, #dc2626)">${lowP.toFixed(0)}</text>` : ''}
      <polyline points="${pPts}" fill="none" stroke="var(--text, #0f172a)" stroke-width="2.2" stroke-dasharray="3,2"/>
      ${tankLines}
      <text x="${pL}" y="${H - 6}" font-size="8.5" fill="var(--text-dim, #475569)">0h</text>
      <text x="${W - pR}" y="${H - 6}" text-anchor="end" font-size="8.5" fill="var(--text-dim, #475569)">${n}h</text>
      <text x="${pL + 4}" y="12" font-size="8.5" font-weight="700" fill="var(--text, #0f172a)">Min Pressure (Dashed) • OHT Level % (Solid)</text>
    </svg>`;
  }

  return {
    runSimulation,
    vfdSpeeds,
    joinedParts, tankFilling, applyExtraAndFire, peakHour, fireHourOf,
    screenFireWeakestPerOZ,
    buildSimChartSVG,
    caseHi, verdict, shortOfWater, pressureSide, timeOf, dayRange, lowPressureSpots, overPressureSpots, velocitySpots,
    extractWeakSpots
  };
});
