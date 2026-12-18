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

  function extractWeakSpots(network, res) {
    if (!res || !res.ok) return { lowestHead: [], highestHead: [], fastestPipes: [] };
    const jList = (network.nodes || []).filter((n) => n.type === 'junction').map((n) => {
      const nr = res.nodeResults[n.id];
      return { id: n.id, label: n.label, pressure: nr && nr.connected ? nr.pressure : null, gl: n.elevation };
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
      const D = Math.max(0.05, num(l.diameter, 110) / 1000);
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
      const oz = n.zoneId || 'Z1';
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

  /**
   * Run SSA or Multi-Day EPS (24 / 48 / 72 hours) without mutating design network
   */
  function runSimulation(network, opts) {
    if (!network || !Solver) return { ok: false, error: 'Network or solver missing.' };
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
    const extraLoads = o.extraLoads || [];
    const fireNodes = o.fireNodes || [];

    // Always run 3 standard Design Load Cases (Average, Peak, Night, Fire)
    const runCase = (name, mult, addFire) => {
      const cl = JSON.parse(JSON.stringify(network));
      applyExtraAndFire(cl, mult * stageScale, extraLoads, addFire ? fireNodes : []);
      const r = Solver.solveNetwork(cl);
      return {
        name,
        mult: Number(mult.toFixed(2)),
        ok: r.ok,
        totalLps: r.ok ? Number((r.summary.totalDemandLps ?? r.summary.totalDemand ?? 0).toFixed(2)) : 0,
        minP: r.ok ? Number(r.summary.minPressure.toFixed(2)) : 0,
        maxP: r.ok ? Number(r.summary.maxPressure.toFixed(2)) : 0,
        maxV: r.ok ? Number(r.summary.maxVelocity.toFixed(2)) : 0,
        res: r
      };
    };

    const loadCases = [
      runCase('Average (×1.0)', 1.0, false),
      runCase('Peak (Design)', Math.max(...pattern, 1.8), false),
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
      if (o.ssaLoad === 'peak') mult = Math.max(...pattern, 1.8);
      else if (o.ssaLoad === 'night') mult = Math.min(...pattern, 0.35);
      else if (o.ssaLoad === 'hour') mult = pattern[Math.max(0, Math.min(23, Math.round(num(o.ssaHour, 7))))] || 1.0;
      else if (o.ssaLoad === 'custom') mult = Math.max(0.1, num(o.ssaFactor, 1.5));

      const cl = JSON.parse(JSON.stringify(network));
      applyExtraAndFire(cl, mult * stageScale, extraLoads, fireNodes);
      const res = Solver.solveNetwork(cl);
      return {
        ok: res.ok,
        mode: 'ssa',
        mult,
        steps: [{ hour: 0, mult, res, tanks: [] }],
        loadCases,
        weakSpots: extractWeakSpots(network, res),
        tankSummary: []
      };
    }

    // EPS: 24, 48, or 72 hours with OHT cylindrical continuity + zone-matched filling window inflows
    const totalHours = [24, 48, 72].includes(Number(o.epsHours)) ? Number(o.epsHours) : 24;
    const baseClone = JSON.parse(JSON.stringify(network));
    const avgRes = loadCases[0] && loadCases[0].res && loadCases[0].res.ok ? loadCases[0].res : null;
    const patMean = pattern.reduce((s, v) => s + Math.max(0, num(v, 1)), 0) / 24;
    const totalDailyM3 = (baseClone.nodes || []).filter((n) => n.type === 'junction')
      .reduce((s, n) => s + num(n.demand, 0) * stageScale * 86.4, 0) * (patMean || 1);

    const tanks = (baseClone.nodes || []).filter((n) => n.type === 'tank');
    const zoneDailyMap = new Map();
    (baseClone.nodes || []).forEach((n) => {
      if (n.type !== 'junction' || !n.zoneId) return;
      zoneDailyMap.set(n.zoneId, (zoneDailyMap.get(n.zoneId) || 0) + num(n.demand, 0) * stageScale * 86.4 * (patMean || 1));
    });
    const tankState = tanks.map((t) => {
      const maxLvl = Math.max(2, num(t.maxLevel, 5.0));
      const minLvl = Math.max(0.3, num(t.minLevel, 0.8));
      const dia = Math.max(4, num(t.diameter, 12));
      const areaM2 = Math.PI * dia * dia * 0.25;
      const capM3 = areaM2 * maxLvl;
      const initLvl = Math.min(maxLvl, Math.max(minLvl, num(t.initialLevel, maxLvl * 0.7)));
      // Size each OHT's filling pump inflow to its OWN zone's actual daily outflow (never equal city/N split!)
      const avgNr = avgRes && avgRes.nodeResults ? avgRes.nodeResults[t.id] : null;
      const avgOutLps = avgNr && avgNr.connected ? Math.max(0, -num(avgNr.demand, 0)) : 0;
      const dailyOutM3 = avgOutLps > 0.05
        ? avgOutLps * 86.4 * (patMean || 1)
        : (t.zoneId && zoneDailyMap.get(t.zoneId) > 0 ? zoneDailyMap.get(t.zoneId) : (tanks.length ? totalDailyM3 / tanks.length : 0));
      const inflowPerFillHrM3 = dailyOutM3 / fillCount;
      return {
        id: t.id, label: t.label, dia, areaM2, capM3, minLvl, maxLvl,
        dailyOutM3: Number(dailyOutM3.toFixed(1)),
        inflowPerFillHrM3,
        level: initLvl, minObs: initLvl, maxObs: initLvl,
        overflowHrs: 0, shortageHrs: 0, historyPct: []
      };
    });

    const steps = [];
    for (let h = 0; h < totalHours; h++) {
      const h24 = h % 24;
      const mult = pattern[h24] ?? 1.0;
      const stepNet = JSON.parse(JSON.stringify(network));
      // Apply current tank water levels
      tankState.forEach((ts) => {
        const tn = stepNet.nodes.find((n) => n.id === ts.id);
        if (tn) tn.initialLevel = Number(ts.level.toFixed(2));
      });
      applyExtraAndFire(stepNet, mult * stageScale, extraLoads, h === 0 ? fireNodes : []);
      const res = Solver.solveNetwork(stepNet);

      const snapTanks = tankState.map((ts) => {
        const nr = res.ok && res.nodeResults[ts.id];
        const netOutLps = nr ? Math.max(0, -nr.demand) : (ts.dailyOutM3 / 86.4) * mult;
        const outM3 = netOutLps * 3.6;
        const inM3 = fillHrs[h24] ? ts.inflowPerFillHrM3 : 0;
        let nextLvl = ts.level + (inM3 - outM3) / Math.max(1, ts.areaM2);
        if (nextLvl > ts.maxLvl) { ts.overflowHrs++; nextLvl = ts.maxLvl; }
        if (nextLvl < ts.minLvl) { ts.shortageHrs++; nextLvl = ts.minLvl; }
        ts.level = nextLvl;
        if (nextLvl < ts.minObs) ts.minObs = nextLvl;
        if (nextLvl > ts.maxObs) ts.maxObs = nextLvl;
        const pct = Math.round((nextLvl / ts.maxLvl) * 100);
        ts.historyPct.push(pct);
        return { id: ts.id, label: ts.label, level: Number(nextLvl.toFixed(2)), pct, filling: fillHrs[h24] };
      });

      steps.push({ hour: h, hour24: h24, mult, res, tanks: snapTanks });
    }

    const worstStep = steps.reduce((w, s) => {
      const p = s.res.ok ? s.res.summary.minPressure : 999;
      return p < w.p ? { p, step: s } : w;
    }, { p: Infinity, step: steps[0] }).step;

    return {
      ok: true,
      mode: 'eps',
      totalHours,
      steps,
      loadCases,
      fireScreening,
      weakSpots: extractWeakSpots(network, worstStep.res),
      tankSummary: tankState
    };
  }

  function buildSimChartSVG(simData) {
    if (!simData || !Array.isArray(simData.steps) || simData.steps.length < 2) return '';
    const W = 440, H = 155, pL = 40, pR = 16, pT = 16, pB = 24;
    const plotW = W - pL - pR, plotH = H - pT - pB;
    const n = simData.steps.length;
    const sx = (i) => pL + (i / Math.max(1, n - 1)) * plotW;

    const minPs = simData.steps.map((s) => (s.res.ok ? s.res.summary.minPressure : 0));
    const maxP = Math.max(30, ...minPs) * 1.1;
    const syP = (v) => pT + plotH - (Math.max(0, v) / maxP) * plotH;
    const pPts = minPs.map((p, i) => `${sx(i).toFixed(1)},${syP(p).toFixed(1)}`).join(' ');

    const colors = ['#38bdf8', '#22c55e', '#f97316', '#c084fc'];
    const tankLines = (simData.tankSummary || []).slice(0, 4).map((ts, ti) => {
      const pts = ts.historyPct.map((pct, i) => `${sx(i).toFixed(1)},${(pT + plotH - (pct / 100) * plotH).toFixed(1)}`).join(' ');
      return `<polyline points="${pts}" fill="none" stroke="${colors[ti % colors.length]}" stroke-width="2"/>`;
    }).join('');

    const cpheeoY = syP(17).toFixed(1);
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="background:var(--canvas-bg, #ffffff);border:1px solid var(--border, #cbd5e1);border-radius:7px">
      <line x1="${pL}" y1="${pT + plotH}" x2="${W - pR}" y2="${pT + plotH}" stroke="var(--text-dim, #334155)"/>
      <line x1="${pL}" y1="${cpheeoY}" x2="${W - pR}" y2="${cpheeoY}" stroke="var(--err, #ef4444)" stroke-dasharray="4,3" stroke-width="1"/>
      <text x="${W - pR - 2}" y="${Number(cpheeoY) - 3}" text-anchor="end" font-size="8" fill="var(--err, #dc2626)">17m CPHEEO Min</text>
      <polyline points="${pPts}" fill="none" stroke="var(--text, #0f172a)" stroke-width="2.2" stroke-dasharray="3,2"/>
      ${tankLines}
      <text x="${pL}" y="${H - 6}" font-size="8.5" fill="var(--text-dim, #475569)">0h</text>
      <text x="${W - pR}" y="${H - 6}" text-anchor="end" font-size="8.5" fill="var(--text-dim, #475569)">${n}h</text>
      <text x="${pL + 4}" y="12" font-size="8.5" font-weight="700" fill="var(--text, #0f172a)">Min Pressure (Dashed) • OHT Level % (Solid)</text>
    </svg>`;
  }

  return {
    runSimulation,
    screenFireWeakestPerOZ,
    buildSimChartSVG,
    extractWeakSpots
  };
});
