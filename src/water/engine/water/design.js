/**
 * WaterLite v3.0 — CPHEEO Multi-Constraint Water Network Optimizer,
 * Economiser, Greedy Bridge PRV Auto-Suggester (>31m),
 * Road-Routed Rising Main + Joukowsky Surge (DI K-7 -> K-9) & Multi-Stage Checker (Base/+15/+30)
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const Solver = root.WaterLiteSolver || (typeof require === 'function' ? require('./hydraulics.js') : null);
  const Population = (root.WL && root.WL.Population) || (typeof require === 'function' ? require('../common/population.js') : null);
  const api = factory(Spatial, Solver, Population);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterDesign = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, Solver, Population) {
  'use strict';

  const num = Spatial.num;
  const above0 = (v, fallback) => (num(v, 0) > 0 ? num(v) : fallback); // an emptied field (0) is not a design value
  const DEFAULT_CATALOG = [110, 140, 160, 200, 250, 300, 350, 400, 450, 500, 600];

  // Sizes automatic design may choose (mm): HDPE by outside diameter, DI by nominal diameter.
  // india: IS 4984 HDPE and IS 8329 DI. HDPE 125 is left out: the app's Indian schedule of rates has no rate for it.
  // global: ISO 4427 HDPE and ISO 2531 DI.
  const PIPE_LIBRARIES = {
    india: {
      hdpe: [63, 75, 90, 110, 140, 160, 180, 200, 225, 250, 280, 315],
      di: [80, 100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 750, 800, 900, 1000, 1100, 1200]
    },
    global: {
      hdpe: [63, 75, 90, 110, 125, 140, 160, 180, 200, 225, 250, 280, 315],
      di: [80, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000, 1100, 1200]
    }
  };

  // HDPE sizes up to the HDPE limit, DI sizes above it, within the min / max diameter
  function pipeCatalog(criteria) {
    const cr = criteria || {};
    const lib = PIPE_LIBRARIES[cr.pipeLibrary] || PIPE_LIBRARIES.india;
    const lo = num(cr.minPipeMm, 110), hi = num(cr.maxPipeMm, 600), split = num(cr.maxHdpeMm, 160);
    return lib.hdpe.filter((d) => d <= split).concat(lib.di.filter((d) => d > split)).filter((d) => d >= lo && d <= hi);
  }

  function pipeMaterialForDia(dia, maxHdpeMm = 160) {
    if (dia <= maxHdpeMm) return { material: 'HDPE', roughness: 145 };
    return { material: dia >= 300 ? 'DI K-9' : 'DI K-7', roughness: 140 };
  }

  // On a diameter change only HDPE / DI pipes (which this tool assigns by size) switch material;
  // a pipe the user made MS, GI, CI, uPVC, AC or custom keeps its own material and roughness.
  function materialAfterResize(p, dia, maxHdpeMm) {
    const m = String((p && p.material) || '').trim();
    if (m && !/HDPE|MDPE|\bPE\b|\bDI\b|DUCTILE/i.test(m)) return {};
    return pipeMaterialForDia(dia, maxHdpeMm);
  }

  /**
   * Greedy Bridge PRV Auto-Suggester (CPHEEO: eliminate >31m over-pressure zones while holding >=17m downstream)
   */
  function suggestBridgePRVs(network, solveRes, opts) {
    if (!network || !solveRes || !solveRes.ok) return [];
    const maxP = num(opts && opts.maxPressureM, 28);
    const minP = num(opts && opts.minPressureM, 17);
    // solveRes is the hour with the highest pressures (night). opts.peakRes: the peak hour, in which the least pressure has to hold
    const peak = opts && opts.peakRes && opts.peakRes.ok ? opts.peakRes : solveRes;
    const bridges = Spatial.findGraphBridges(network.nodes, network.links);
    const nodeMap = new Map(network.nodes.map((n) => [n.id, n]));
    const adj = new Map(network.nodes.map((n) => [n.id, []]));
    network.links.forEach((l) => {
      if (l.status === 'closed') return;
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, id: l.id });
        adj.get(l.to).push({ to: l.from, id: l.id });
      }
    });

    const suggestions = [];
    if (!(solveRes.summary && solveRes.summary.maxPressure > maxP)) return [];
    const linkMap = new Map(network.links.map((x) => [x.id, x]));
    bridges.forEach((linkId) => {
      const l = linkMap.get(linkId);
      if (!l || l.type !== 'pipe') return;
      const lr = peak.linkResults[l.id];
      if (!lr || !lr.active || Math.abs(lr.flowLps) < 0.05) return;
      const downId = lr.flowLps >= 0 ? l.to : l.from;

      // BFS downstream subtree without crossing this bridge
      const sub = [];
      const vis = new Set([downId]);
      const q = [downId];
      while (q.length) {
        const u = q.shift();
        const nd = nodeMap.get(u);
        if (nd && nd.type === 'junction') sub.push(nd);
        (adj.get(u) || []).forEach((e) => {
          if (e.id === linkId || vis.has(e.to)) return;
          vis.add(e.to);
          q.push(e.to);
        });
      }
      if (!sub.length) return;
      const pressureIn = (r, id) => (r.nodeResults[id] ? r.nodeResults[id].pressure : 0);
      const ps = sub.map((n) => pressureIn(solveRes, n.id));
      const maxSubP = Math.max(...ps);
      // The valve holds one outlet pressure all day: at the peak it takes away less, by what the pressure there has already fallen
      const minSubP = Math.min(...sub.map((n) => pressureIn(peak, n.id))) + pressureIn(solveRes, downId) - pressureIn(peak, downId);
      const overCount = ps.filter((p) => p > maxP).length;
      if (overCount >= 1 && minSubP - (maxSubP - maxP) >= minP - 2) {
        const drop = Math.min(maxSubP - maxP, Math.max(0, minSubP - minP));
        const downP = solveRes.nodeResults[downId] ? solveRes.nodeResults[downId].pressure : maxSubP;
        const setting = Math.max(minP, Math.round((downP - drop) * 2) / 2);
        if (drop >= 2.0) {
          suggestions.push({
            linkId: l.id,
            linkLabel: l.label,
            downId,
            downNode: nodeMap.get(downId).label,
            overPressureNodes: overCount,
            maxBeforeM: Number(maxSubP.toFixed(1)),
            recommendedSettingM: setting,
            headDropM: Number(drop.toFixed(1))
          });
        }
      }
    });

    return suggestions.sort((a, b) => b.overPressureNodes - a.overPressureNodes).slice(0, 6);
  }

  // CPHEEO Table 6.9, IS 8329:2000 (DI K-7 / K-9) & IS 4984 / ISO 4427 (HDPE PE100 PN6..PN16)
  const DI_K9_WALL_MM = { 100: 6.1, 150: 6.0, 200: 6.3, 250: 6.8, 300: 7.2, 350: 7.7, 400: 8.1, 450: 8.6, 500: 9.0, 600: 9.9, 700: 10.8, 800: 11.7, 900: 12.6, 1000: 13.5 };
  const DI_K7_WALL_MM = { 100: 5.0, 150: 5.0, 200: 5.0, 250: 5.3, 300: 5.6, 350: 6.0, 400: 6.3, 450: 6.6, 500: 7.0, 600: 7.7, 700: 8.4, 800: 9.1, 900: 9.8, 1000: 10.5 };
  const DI_K7_AOP_M = 81.6;   // 0.80 MPa without surge (IS 8329:2000 Annex E)
  const DI_K7_MOP_M = 127.5;  // 1.25 MPa with surge (IS 8329:2000 Annex E)
  const DI_K9_AOP_M = 163.2;  // 1.60 MPa operating (<=600mm)
  const DI_K9_MOP_M = 204.0;  // 2.00 MPa with surge

  const HDPE_CLASSES = [
    { name: 'HDPE PN6',    matLabel: 'HDPE',        sdr: 21,   aopM: 61.2,  mopM: 73.4  },
    { name: 'HDPE PN8',    matLabel: 'HDPE PN8',    sdr: 17,   aopM: 81.6,  mopM: 97.9  },
    { name: 'HDPE PN10',   matLabel: 'HDPE PN10',   sdr: 13.6, aopM: 102.0, mopM: 122.4 },
    { name: 'HDPE PN12.5', matLabel: 'HDPE PN12.5', sdr: 11,   aopM: 127.5, mopM: 153.0 },
    { name: 'HDPE PN16',   matLabel: 'HDPE PN16',   sdr: 9,    aopM: 163.2, mopM: 195.8 }
  ];

  /**
   * Exact Joukowsky Wave Celerity c = 1425 / sqrt(1 + (K_w * D) / (E * e)) & Pipe Class MOP lookup
   */
  function getPipeSurgeSpec(diameterMm, material, pressureClass) {
    const dMm = Math.max(50, num(diameterMm, 110));
    const tag = `${pressureClass || ''} ${material || ''}`.toUpperCase();
    const K_WATER = 2.10e9; // Pa

    if (/HDPE|PE\s*100|MDPE/.test(tag) || (!/DI|CI|MS|STEEL|PVC|GI/.test(tag) && dMm <= 160)) {
      let cls = HDPE_CLASSES[0];
      if (/PN\s*16/.test(tag)) cls = HDPE_CLASSES[4];
      else if (/PN\s*12\.?5/.test(tag)) cls = HDPE_CLASSES[3];
      else if (/PN\s*10/.test(tag)) cls = HDPE_CLASSES[2];
      else if (/PN\s*8/.test(tag)) cls = HDPE_CLASSES[1];
      const E_HDPE = 1.05e9; // Pa (short-term transient dynamic modulus)
      const ratioDe = Math.max(6, cls.sdr - 2); // D_in / e
      const c = 1425 / Math.sqrt(1 + (K_WATER / E_HDPE) * ratioDe);
      return { family: 'HDPE', pipeClass: cls.name, matLabel: cls.matLabel, waveSpeedMs: c, aopM: cls.aopM, mopM: cls.mopM };
    }

    if (/MS|STEEL/.test(tag)) {
      const E_MS = 205e9;
      const tMm = Math.max(5.0, 0.01 * dMm + 2.0);
      const c = 1425 / Math.sqrt(1 + (K_WATER * dMm) / (E_MS * tMm));
      return { family: 'MS', pipeClass: 'MS', matLabel: 'MS', waveSpeedMs: c, aopM: 163.2, mopM: 204.0 };
    }

    if (/PVC|UPVC/.test(tag)) {
      const E_PVC = 3.0e9;
      const ratioDe = 18;
      const c = 1425 / Math.sqrt(1 + (K_WATER / E_PVC) * ratioDe);
      return { family: 'PVC', pipeClass: 'uPVC PN6', matLabel: 'uPVC', waveSpeedMs: c, aopM: 61.2, mopM: 73.4 };
    }

    // Ductile Iron (DI K-7 vs DI K-9)
    const isK9 = /K[-\s]?9/.test(tag) || dMm >= 300;
    const E_DI = 170e9;
    const tMm = isK9
      ? (DI_K9_WALL_MM[dMm] || Math.max(6.0, 0.015 * dMm + 4.5))
      : (DI_K7_WALL_MM[dMm] || Math.max(5.0, 0.012 * dMm + 3.5));
    const c = 1425 / Math.sqrt(1 + (K_WATER * dMm) / (E_DI * tMm));
    return {
      family: 'DI',
      pipeClass: isK9 ? 'DI K-9' : 'DI K-7',
      matLabel: isK9 ? 'DI K-9' : 'DI K-7',
      waveSpeedMs: c,
      aopM: isK9 ? DI_K9_AOP_M : DI_K7_AOP_M,
      mopM: isK9 ? DI_K9_MOP_M : DI_K7_MOP_M
    };
  }

  /**
   * Evaluate Joukowsky Water Hammer & Downsurge Transient on a single pipe
   * Handles instantaneous pump-trip / rapid slam (Tc >= T_close) and gradual valve closure (Allievi/Michaud).
   */
  function evaluatePipeSurge(pipe, lr, pFrom, pTo, opts) {
    const o = opts || {};
    const vel = Math.abs(num(lr && lr.velocity, 0));
    const opHeadM = Math.max(0, num(pFrom, 0), num(pTo, 0));
    const minOpHeadM = Math.min(num(pFrom, opHeadM), num(pTo, opHeadM));
    const spec = getPipeSurgeSpec(pipe.diameter, pipe.material, pipe.pressureClass);
    const L = Math.max(20, num(pipe.length, 50));
    // Effective wave-reflection trunk length (at least 180m for distribution trunk / actual length if longer)
    const effLenM = Math.max(L, num(o.effTrunkLenM, 180));
    const critTimeS = (2 * effLenM) / Math.max(100, spec.waveSpeedMs);
    const tClose = Math.max(0, num(o.valveCloseSec, 5));
    const isRapid = Boolean(o.isPumpConnected) || tClose <= 0 || tClose <= critTimeS;
    const closureFactor = isRapid ? 1.0 : Math.max(0.35, Math.min(1.0, critTimeS / tClose));
    const joukowskyM = (spec.waveSpeedMs * vel) / 9.81;
    const surgeHeadM = joukowskyM * closureFactor;
    const maxTotalHeadM = opHeadM + surgeHeadM;
    const minTransientHeadM = minOpHeadM - 0.65 * surgeHeadM;
    const hardCap = num(o.surgeSafetyLimitM, 0) > 0 ? Math.min(spec.mopM, num(o.surgeSafetyLimitM, 0)) : spec.mopM;
    const overMop = opHeadM > spec.aopM + 0.1 || maxTotalHeadM > hardCap + 0.1;
    const vacuumRisk = minTransientHeadM < -5.0;

    return {
      linkId: pipe.id,
      label: pipe.label || pipe.id,
      diameterMm: num(pipe.diameter, 110),
      family: spec.family,
      pipeClass: spec.pipeClass,
      waveSpeedMs: Math.round(spec.waveSpeedMs),
      critTimeS: Number(critTimeS.toFixed(2)),
      closureFactor: Number(closureFactor.toFixed(2)),
      velocityMs: Number(vel.toFixed(2)),
      opHeadM: Number(opHeadM.toFixed(1)),
      joukowskyHeadM: Number(joukowskyM.toFixed(1)),
      surgeHeadM: Number(surgeHeadM.toFixed(1)),
      maxTotalHeadM: Number(maxTotalHeadM.toFixed(1)),
      minTransientHeadM: Number(minTransientHeadM.toFixed(1)),
      allowableAopM: spec.aopM,
      allowableMopM: Number(hardCap.toFixed(1)),
      overMop,
      vacuumRisk,
      pass: !overMop && !vacuumRisk
    };
  }

  /**
   * Select minimum safe Pipe Pressure Class for operating + water hammer head (HDPE PN6->PN16, DI K-7->K-9)
   */
  function selectSafePipeClass(pipe, lr, pFrom, pTo, opts) {
    const baseSpec = getPipeSurgeSpec(pipe.diameter, pipe.material, pipe.pressureClass);
    if (baseSpec.family === 'HDPE') {
      // keepClass: not below the class the pipe has
      const least = opts && opts.keepClass ? Math.max(0, HDPE_CLASSES.findIndex((c) => c.name === baseSpec.pipeClass)) : 0;
      for (let i = least; i < HDPE_CLASSES.length; i++) {
        const cls = HDPE_CLASSES[i];
        const trial = evaluatePipeSurge({ ...pipe, material: cls.matLabel, pressureClass: cls.name }, lr, pFrom, pTo, opts);
        if (!trial.overMop) return { upgraded: cls.name !== baseSpec.pipeClass, className: cls.name, matLabel: cls.matLabel, evalRes: trial };
      }
      const top = HDPE_CLASSES[HDPE_CLASSES.length - 1];
      return {
        upgraded: top.name !== baseSpec.pipeClass,
        className: top.name,
        matLabel: top.matLabel,
        evalRes: evaluatePipeSurge({ ...pipe, material: top.matLabel, pressureClass: top.name }, lr, pFrom, pTo, opts)
      };
    }
    if (baseSpec.family === 'DI') {
      const k7 = evaluatePipeSurge({ ...pipe, material: 'DI K-7', pressureClass: 'DI K-7' }, lr, pFrom, pTo, opts);
      if (!k7.overMop && num(pipe.diameter, 200) < 300 && !(opts && opts.keepClass && baseSpec.pipeClass === 'DI K-9')) {
        return { upgraded: false, className: 'DI K-7', matLabel: 'DI K-7', evalRes: k7 };
      }
      const k9 = evaluatePipeSurge({ ...pipe, material: 'DI K-9', pressureClass: 'DI K-9' }, lr, pFrom, pTo, opts);
      return { upgraded: baseSpec.pipeClass !== 'DI K-9', className: 'DI K-9', matLabel: 'DI K-9', evalRes: k9 };
    }
    const ev = evaluatePipeSurge(pipe, lr, pFrom, pTo, opts);
    return { upgraded: false, className: baseSpec.pipeClass, matLabel: pipe.material || baseSpec.matLabel, evalRes: ev };
  }

  /**
   * Mains-Only Surge & Water Hammer Analysis (CPHEEO Sec. 6.16):
   * Evaluates ONLY Pumped / Rising Mains (placed network.risingMains[] + pump-connected transmission pipes).
   * Gravity distribution street pipes (HDPE PN-6 / DI K-7) are NOT over-designed by water hammer!
   * opts.applyUpgrades writes the class each main needs into the network. An HDPE class changes the bore: solve again after it.
   * opts.keepClass: a class goes up only, so that solving and choosing in turn come to an end.
   */
  function analyzeMainsSurge(network, solveRes, opts) {
    const o = opts || {};
    const applyUpgrades = Boolean(o.applyUpgrades);
    const out = {
      scope: 'mains_only',
      evaluatedMains: 0,
      pumpedPipeCount: 0,
      placedRisingMainCount: 0,
      classUpgradedCount: 0,
      upsizedForSurge: 0,
      overMopCount: 0,
      vacuumRiskCount: 0,
      maxWaveSpeedMs: 0,
      maxHammerHeadM: 0,
      maxTotalHeadM: 0,
      minTransientHeadM: null,
      criticalMains: [],
      devices: []
    };
    if (!network) return out;

    // Clear stale surge annotations on non-main distribution pipes
    (network.links || []).forEach((l) => { if (l && l.surge) delete l.surge; });

    const evals = [];

    // 1. Evaluate all placed Tubewell Rising Mains (network.risingMains[])
    const placedRms = Array.isArray(network.risingMains) ? network.risingMains : [];
    for (let i = 0; i < placedRms.length; i++) {
      const rm = placedRms[i];
      const spec = getPipeSurgeSpec(rm.diameterMm || 200, rm.material || 'DI K-7', rm.material);
      const lenM = Math.max(15, num(rm.lengthM, 200));
      const critTimeS = Number(((2 * lenM) / Math.max(100, spec.waveSpeedMs)).toFixed(2));
      const vel = Math.abs(num(rm.velocityMs, 0.9));
      const opHeadM = num(rm.tdhM, 34);
      const surgeHeadM = num(rm.surgeHeadM, Number(((spec.waveSpeedMs * vel) / 9.81).toFixed(1)));
      const maxTotalHeadM = num(rm.maxPressureHeadM, Number((opHeadM + surgeHeadM).toFixed(1)));
      const minTransientHeadM = Number((num(rm.staticM, Math.max(10, opHeadM - 4)) - 0.65 * surgeHeadM).toFixed(1));
      const isK9 = opHeadM > DI_K7_AOP_M || maxTotalHeadM > DI_K7_MOP_M;
      const pipeClass = isK9 ? 'DI K-9' : 'DI K-7';
      const mopM = isK9 ? DI_K9_MOP_M : DI_K7_MOP_M;
      if (applyUpgrades && rm.material !== pipeClass) {
        rm.material = pipeClass;
        out.classUpgradedCount++;
      }
      const overMop = maxTotalHeadM > mopM + 0.1;
      const vacuumRisk = minTransientHeadM < -5.0;
      const rec = {
        kind: 'rising_main',
        id: rm.id,
        linkId: null,
        twId: rm.twId || null,
        label: rm.label || rm.id,
        lengthM: Math.round(lenM),
        diameterMm: num(rm.diameterMm, 200),
        pipeClass,
        waveSpeedMs: Math.round(spec.waveSpeedMs),
        critTimeS,
        velocityMs: Number(vel.toFixed(2)),
        opHeadM: Number(opHeadM.toFixed(1)),
        surgeHeadM: Number(surgeHeadM.toFixed(1)),
        maxTotalHeadM: Number(maxTotalHeadM.toFixed(1)),
        minTransientHeadM,
        allowableMopM: mopM,
        overMop,
        vacuumRisk,
        protectionDevice: rm.protectionDevice || (maxTotalHeadM > 140 ? 'Air Vessel + SAV + Zero-Velocity NRV' : 'Zero-Velocity NRV + Air Valve')
      };
      evals.push(rec);
      out.placedRisingMainCount++;
    }

    // 2. Evaluate Pump-Connected Transmission / Rising Pipes inside network.links[] (instantaneous pump trip!)
    const pumpNodes = new Set();
    (network.links || []).forEach((l) => {
      if (l.type === 'pump' && l.status !== 'closed') { pumpNodes.add(l.from); pumpNodes.add(l.to); }
    });
    if (pumpNodes.size > 0 && solveRes && solveRes.ok && solveRes.linkResults) {
      const pumpedPipes = (network.links || []).filter((l) =>
        l.type === 'pipe' && l.status !== 'closed' && (pumpNodes.has(l.from) || pumpNodes.has(l.to))
      );
      for (let i = 0; i < pumpedPipes.length; i++) {
        const p = pumpedPipes[i];
        const lr = solveRes.linkResults[p.id];
        if (!lr || !lr.active) continue;
        const nrF = solveRes.nodeResults && solveRes.nodeResults[p.from];
        const nrT = solveRes.nodeResults && solveRes.nodeResults[p.to];
        const pF = nrF && Number.isFinite(nrF.pressure) ? nrF.pressure : 0;
        const pT = nrT && Number.isFinite(nrT.pressure) ? nrT.pressure : 0;
        const pOpts = { valveCloseSec: 0, isPumpConnected: true, keepClass: Boolean(o.keepClass) };

        let ev;
        if (applyUpgrades) {
          const picked = selectSafePipeClass(p, lr, pF, pT, pOpts);
          if (picked.upgraded) out.classUpgradedCount++;
          p.pressureClass = picked.className;
          if (picked.matLabel) p.material = picked.matLabel;
          ev = picked.evalRes;
        } else {
          ev = evaluatePipeSurge(p, lr, pF, pT, pOpts);
        }
        p.surge = ev;
        evals.push(Object.assign({ kind: 'pumped_pipe', id: p.id, lengthM: Math.round(num(p.length, 50)) }, ev));
        out.pumpedPipeCount++;
      }
    }

    evals.forEach((ev) => {
      out.evaluatedMains++;
      if (ev.waveSpeedMs > out.maxWaveSpeedMs) out.maxWaveSpeedMs = ev.waveSpeedMs;
      if (ev.surgeHeadM > out.maxHammerHeadM) out.maxHammerHeadM = ev.surgeHeadM;
      if (ev.maxTotalHeadM > out.maxTotalHeadM) out.maxTotalHeadM = ev.maxTotalHeadM;
      if (out.minTransientHeadM === null || ev.minTransientHeadM < out.minTransientHeadM) out.minTransientHeadM = ev.minTransientHeadM;
      if (ev.overMop) out.overMopCount++;
      if (ev.vacuumRisk) out.vacuumRiskCount++;
    });

    out.maxHammerHeadM = Number(out.maxHammerHeadM.toFixed(1));
    out.maxTotalHeadM = Number(out.maxTotalHeadM.toFixed(1));
    if (out.minTransientHeadM !== null) out.minTransientHeadM = Number(out.minTransientHeadM.toFixed(1));

    evals.sort((a, b) =>
      (Number(b.overMop) - Number(a.overMop)) ||
      (b.maxTotalHeadM - a.maxTotalHeadM)
    );
    out.criticalMains = evals.slice(0, 8);

    if (out.evaluatedMains > 0) {
      out.devices.push({
        code: 'zvv_nrv',
        hi: 'पंप डिस्चार्ज पर Zero-Velocity NRV + Air Cushion Valve / Air Vessel (पंप ट्रिप सुरक्षा)',
        en: 'Zero-Velocity Check Valve (NRV) + Air Cushion Valve / Air Vessel at pump discharge'
      });
      if (out.maxTotalHeadM > 120 || out.overMopCount > 0) {
        out.devices.push({
          code: 'sav',
          hi: 'उच्च सर्ज (>120 m) पर Surge Anticipation Valve (SAV) लगाएँ',
          en: 'Install Surge Anticipation Valve (SAV) for >120 m transient surge peaks'
        });
      }
      if (out.vacuumRiskCount > 0 || (out.minTransientHeadM !== null && out.minTransientHeadM < -3.0)) {
        out.devices.push({
          code: 'air_vac',
          hi: 'राइज़िंग मेन के उच्च बिंदुओं पर Double-Acting Air-Vacuum Relief Valve लगाएँ',
          en: 'Install Double-Acting Air-Vacuum Relief Valves at rising main high points'
        });
      }
    }
    return out;
  }

  /**
   * Tubewell Rising Main Economical Diameter (CPHEEO Annexure 6.1, 30-yr lifecycle, MAAR 6.5%, DI ONLY)
   * + Exact Joukowsky Water Hammer Surge Check (CPHEEO 6.16.4 & IS 8329:2000 DI K-7 -> DI K-9)
   */
  function designRisingMainAndSurge(qLps, lengthM, staticHeadM) {
    const qM3s = Math.max(0.002, qLps / 1000);
    const L = Math.max(10, num(lengthM, 600));
    const hs = Math.max(5, num(staticHeadM, 25));
    const dias = [100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000];
    const maar = 0.065;
    const pvf30 = (1 - Math.pow(1 + maar, -30)) / maar; // 13.0587 (CPHEEO Annex 6.1)
    const repl15Factor = Math.pow(1 + maar, -15);       // 0.3888
    let best = null;

    const evalDia = (dMm, force) => {
      const D = dMm / 1000;
      const area = Math.PI * D * D * 0.25;
      const vel = qM3s / area;
      if (!force && (vel > 2.0 || (vel < 0.6 && dMm > 100))) return; // CPHEEO 6.7.2 candidate velocity 0.6–2.0 m/s
      const hf = 10.67 * L * Math.pow(qM3s / 140, 1.852) * Math.pow(D, -4.87);
      const tdh = hs + hf * 1.1; // +10% minor losses (CPHEEO 6.6(vi))
      const kw = (9.81 * qM3s * tdh) / 0.72; // 72% pump efficiency
      const pipeCost = L * (dMm * 14.5) * 1.10; // +10% DI specials
      const pumpCap = kw * 21048 * 1.5;         // ₹21,048/kW + 50% standby
      const pumpLifecycle = pumpCap * (1 + repl15Factor);
      const energy30yr = kw * 16 * 365 * 9.245 * pvf30; // ₹9.245/kWh (8.60 + 7.5% duty)
      const totalLifecycle = pipeCost + pumpLifecycle + energy30yr;

      // Exact Joukowsky surge: c = 1425 / sqrt(1 + (k*d)/(E*t)), k=2.07e8, E_DI=1.7e10 kg/m2 (CPHEEO Table 6.9)
      const tMm = DI_K9_WALL_MM[dMm] || Math.max(6.0, 0.015 * dMm + 4.5);
      const c = 1425 / Math.sqrt(1 + (2.07e8 * dMm) / (1.7e10 * tMm));
      const critTimeS = Number(((2 * L) / c).toFixed(2));
      const surgeHeadM = (c * vel) / 9.81;
      const maxTotalHeadM = tdh + surgeHeadM;
      const minDownsurgeM = Number((hs - 0.65 * surgeHeadM).toFixed(1));
      // IS 8329:2000 Annex E: upgrade DI K-7 -> DI K-9 when TDH > 81.6 m (AOP) OR TDH+Surge > 127.5 m (MOP)
      const pipeClass = (tdh > DI_K7_AOP_M || maxTotalHeadM > DI_K7_MOP_M) ? 'DI K-9' : 'DI K-7';
      const protectionDevice = maxTotalHeadM > 140
        ? 'Air Vessel + Surge Anticipation Valve + Zero-Velocity NRV'
        : (minDownsurgeM < -3 ? 'Air Cushion Valve + Zero-Velocity NRV + Air-Vacuum Valves' : 'Zero-Velocity NRV + Air Valve');

      const cand = {
        diameterMm: dMm, velocityMs: Number(vel.toFixed(2)), hfM: Number(hf.toFixed(2)),
        tdhM: Number(tdh.toFixed(1)), pumpKw: Number(kw.toFixed(1)),
        waveSpeedMs: Math.round(c), critTimeS, surgeHeadM: Number(surgeHeadM.toFixed(1)),
        maxPressureHeadM: Number(maxTotalHeadM.toFixed(1)),
        minDownsurgeM,
        protectionDevice,
        recommendedClass: pipeClass,
        material: 'DI',
        lifecycleLakhs: Number((totalLifecycle / 1e5).toFixed(2))
      };
      if (!best || totalLifecycle < best._cost) best = Object.assign(cand, { _cost: totalLifecycle });
    };
    dias.forEach((d) => evalDia(d, false));
    if (!best) {
      // Flow too large for a single main: report the real figures of the largest pipe and flag it
      evalDia(dias[dias.length - 1], true);
      best.outOfRange = true;
    }
    delete best._cost;
    return best;
  }

  const PRESSURE_MARGIN_M = 0.1;

  /** Is this tank already built? Older project files only say so in the label ("Existing OHT-1"). */
  function isBuiltTank(t) {
    return t.isExisting === true || (t.isExisting === undefined && !t.isSuggested && /^existing/i.test(t.label || ''));
  }

  /** A height the design may not change: that of a built tank, or one the user has locked. */
  const keepsHeight = (t) => isBuiltTank(t) || t.lockStaging === true;

  /**
   * CPHEEO Multi-Constraint Iterative Pipe Sizer (with Peak Factor!) + Batch Economiser
   * + OHT Staging Check (up to Max Staging) + Multi-Stage Check (Base / +15 / +30)
   * opts.loadStage: the stage whose loads stand on the junctions ('base' | 'inter' | 'ult', the default)
   */
  function runWaterDesign(network, criteria, popForecast, opts) {
    if (!network || !Solver) return { ok: false, error: 'Solver or network missing.' };
    const undo = Spatial.fixOrder(network); // the sizes do not depend on the order in which a file lists the town
    try { return designNetwork(network, criteria, popForecast, opts, undo); } finally { undo(); }
  }

  /** undoOrder: puts the network back in the order the user knows; called once the sizes stand, before they are checked. */
  function designNetwork(network, criteria, popForecast, opts, undoOrder) {
    const cr = criteria || {};
    const loadStage = (opts && opts.loadStage) || 'ult';
    const pfMult = Math.max(1.0, above0(cr.peakFactor, 2.5));
    const minP = above0(cr.minPressureM, 17);
    // Sized for a little more than the limit it is checked against: a design at 17.00 m sharp fails with any other solver
    const wantP = minP + PRESSURE_MARGIN_M;
    const maxP = above0(cr.maxPressureM, 28);
    const maxV = above0(cr.maxVelocityMs, 3.0);
    const maxHlPerKm = above0(cr.maxHeadlossPerKm, 10);
    // Kept with the network, so that solving, simulating and exporting the designed network use the same losses
    const minorPct = Math.max(0, num(cr.minorLossPct, 10));
    network.settings = Object.assign(network.settings || {}, { minorLossPct: minorPct, minPressure: minP, maxVelocity: maxV });
    const maxHdpe = num(cr.maxHdpeMm, 160);
    const maxStagingM = Math.max(12, above0(cr.maxStagingM, 25));
    const catalog = pipeCatalog(cr);
    if (!catalog.length) catalog.push(110, 160, 200, 300);

    const nextUp = (d) => catalog.find((x) => x > d) || null;
    const nextDown = (d) => catalog.slice().reverse().find((x) => x < d) || null;
    // Inside diameter pipe p has now, or would have at catalogue size d
    const boreAt = (p, d) => Solver.effectivePipeInnerDiaMm(d === p.diameter ? p : { ...p, diameter: d, ...materialAfterResize(p, d, maxHdpe) });

    // Helper: solve at a given demand multiplier without mutating base nodal demands!
    const junctions = (network.nodes || []).filter((n) => n.type === 'junction');
    const baseDemands = junctions.map((j) => num(j.demand, 0));
    // The least pressure has to hold with the tank down to its lowest supply level (CPHEEO 2024 Sec. 12.3.1, p. 681 and
    // 12.11.3, p. 704), so everything is sized at that level. Only the upper pressure limit is checked at the usual level, and
    // at night: with hardly any flow the pipes take no pressure away, so that is when it is highest.
    const nightMult = Math.min(pfMult, above0(cr.nightFactor, 0.35)); // a quiet hour at night
    const allTanks = (network.nodes || []).filter((n) => n.type === 'tank');
    const usualDepth = Solver.firstDepth;
    const lowestDepth = (t) => Solver.tankDepths(t).least;
    const fullDepth = (t) => Solver.tankDepths(t).full;
    const solveAtFactor = (factor, usualLevel = false) => {
      const levels = allTanks.map((t) => t.initialLevel), depths = allTanks.map(usualLevel === 'full' ? fullDepth : usualLevel ? usualDepth : lowestDepth);
      for (let i = 0; i < junctions.length; i++) junctions[i].demand = baseDemands[i] * factor;
      allTanks.forEach((t, i) => { t.initialLevel = depths[i]; });
      try {
        return Solver.solveNetwork(network);
      } finally {
        for (let i = 0; i < junctions.length; i++) junctions[i].demand = baseDemands[i];
        allTanks.forEach((t, i) => { if (levels[i] === undefined) delete t.initialLevel; else t.initialLevel = levels[i]; });
      }
    };

    const pipes = (network.links || []).filter((l) => l.type === 'pipe' && l.status !== 'closed' && !l.fixed);
    let upsized = 0, downsized = 0, stagingAdjusted = 0;

    // Enforce minimum catalog size & material
    pipes.forEach((p) => {
      if (num(p.diameter, 0) < catalog[0]) {
        p.diameter = catalog[0];
        Object.assign(p, materialAfterResize(p, p.diameter, maxHdpe));
        upsized++;
      }
    });

    const nodeObjMap = new Map((network.nodes || []).map((n) => [n.id, n]));

    // Separate supplies: groups of nodes joined by open pipes. Each is sized on its own, whatever its zone label says.
    const supplyOf = new Map(), supplies = [];
    {
      const openAdj = new Map((network.nodes || []).map((n) => [n.id, []]));
      (network.links || []).forEach((l) => {
        if (l.status === 'closed' || !openAdj.has(l.from) || !openAdj.has(l.to)) return;
        openAdj.get(l.from).push(l.to);
        openAdj.get(l.to).push(l.from);
      });
      (network.nodes || []).forEach((n0) => {
        if (supplyOf.has(n0.id)) return;
        const s = { tanks: [], reservoirs: [], juncs: [], pumped: false }, ids = [n0.id];
        supplyOf.set(n0.id, supplies.length);
        for (let i = 0; i < ids.length; i++) {
          const n = nodeObjMap.get(ids[i]);
          (n.type === 'tank' ? s.tanks : n.type === 'reservoir' ? s.reservoirs : s.juncs).push(n);
          openAdj.get(n.id).forEach((v) => { if (!supplyOf.has(v)) { supplyOf.set(v, supplies.length); ids.push(v); } });
        }
        supplies.push(s);
      });
      (network.links || []).forEach((l) => { if (l.type === 'pump' && l.status !== 'closed' && supplyOf.has(l.from)) supplies[supplyOf.get(l.from)].pumped = true; });
    }
    const G = typeof self !== 'undefined' ? self : globalThis;
    const Zoning = (G.WL && G.WL.WaterZoning) || (typeof require === 'function' ? require('./zoning.js') : null);
    if (Zoning) supplies.forEach((s) => { if (s.tanks.length) Zoning.refreshTankLevels(s.tanks); });
    // A tank that is already built, or whose height the user has locked, keeps its height, whatever the pressures say
    const tankLevel = (t) => num(t.elevation, 100) + lowestDepth(t);
    // The height of a new tank is a result, not an input: whatever was entered, the design starts from the greatest height that
    // keeps the lowest ground within maxP with no flow at all, sizes the pipes for it, and lowers the tank to the least that will do.
    const minStagingM = 10;
    const enteredStaging = new Map(allTanks.map((t) => [t, { elevation: t.elevation, stagingM: t.stagingM }]));
    const setStaging = (t, stg) => {
      const v = Math.max(minStagingM, Math.min(maxStagingM, Number(stg.toFixed(1)))), ground = num(t.elevation, 100) - num(t.stagingM, 18);
      t.stagingM = v;
      t.elevation = Number((ground + v).toFixed(2));
    };
    const freeSupplies = supplies.filter((s) => s.tanks.length && !s.reservoirs.length && s.juncs.length && !s.tanks.some(keepsHeight));
    // Run again with nothing changed, the design goes on from its own result
    const heightKey = [pfMult, wantP, maxP, maxStagingM, baseDemands.reduce((a, b) => a + b, 0).toFixed(3), pipes.length].join('|');
    let raised = false;
    freeSupplies.forEach((s) => {
      if (s.tanks.every((t) => t.designedHeight === `${heightKey}|${usualDepth(t)}|${num(t.stagingM, 18)}`)) return;
      raised = true;
      const lowestGl = s.juncs.reduce((a, j) => Math.min(a, num(j.elevation, 0)), Infinity);
      s.tanks.forEach((t) => setStaging(t, Math.floor((lowestGl + maxP - usualDepth(t) - (num(t.elevation, 100) - num(t.stagingM, 18))) * 2 + 1e-6) / 2));
    });

    // Pass 1: Peak-hour upsizing (velocity > maxV, headloss > maxHlPerKm, or steepest-headloss pipes ONLY in low-pressure zones!)
    let res = solveAtFactor(pfMult);
    // Highest water level feeding a supply that can be counted on; no junction can get more head than this without a pump
    const sourceHead = (s, depth = lowestDepth) => Math.max(-Infinity,
      ...s.tanks.map((t) => num(t.elevation, 100) + depth(t)),
      ...s.reservoirs.map((r) => num(r.head ?? r.elevation, 100)));

    // Pick the pipes to enlarge for every junction below minP: follow the water back to its source and, on that path,
    // take the pipes that give the most head for the least cost until the shortfall is covered.
    const relCost = (d) => Math.pow(d, 1.6);
    const pickForPressure = () => {
      const feed = new Map(); // junction -> its largest inflow { l, up, flow }
      (network.links || []).forEach((l) => {
        const lr = res.linkResults[l.id];
        if (!lr || !lr.active) return;
        const down = lr.flowLps >= 0 ? l.to : l.from, f = Math.abs(lr.flowLps), cur = feed.get(down);
        if (!cur || f > cur.flow) feed.set(down, { l, up: lr.flowLps >= 0 ? l.from : l.to, flow: f });
      });
      const heads = supplies.map((s) => (s.pumped ? Infinity : sourceHead(s)));
      const low = [];
      junctions.forEach((j) => {
        const nr = res.nodeResults[j.id];
        if (!nr || !nr.connected || nr.pressure >= wantP) return;
        // Too high for the tank: bigger pipes cannot help, so do not waste money on them
        if (heads[supplyOf.get(j.id)] - num(j.elevation, 0) < minP + 0.3) return;
        low.push({ j, p: nr.pressure });
      });
      low.sort((a, b) => a.p - b.p);
      const sizeable = new Set(pipes), plan = new Map(); // pipe -> { d, gain, steps }
      const pathOf = (id) => {
        const path = [];
        for (let e = feed.get(id), guard = 0; e && guard < 20000; e = feed.get(e.up), guard++) {
          path.push(e.l);
          if (nodeObjMap.get(e.up).type !== 'junction') break;
        }
        return path;
      };
      low.forEach(({ j, p }) => {
        let need = wantP + 0.1 - p;
        const cands = [];
        for (const l of pathOf(j.id)) {
          const pl = plan.get(l);
          if (pl) need -= pl.gain;
          if (need <= 0) return;
          if (sizeable.has(l) && Math.abs(res.linkResults[l.id].headloss) > 1e-4) cands.push(l);
        }
        const offer = (l) => {
          const pl = plan.get(l) || { d: l.diameter, gain: 0, steps: 0 }, up = pl.steps < 3 ? nextUp(pl.d) : null;
          if (!up) return null;
          const hl = Math.abs(res.linkResults[l.id].headloss);
          const total = hl * (1 - Math.pow(boreAt(l, l.diameter) / boreAt(l, up), 4.87));
          return { l, up, total, add: total - pl.gain, rate: (total - pl.gain) / (Math.max(1, num(l.length, 50)) * (relCost(up) - relCost(pl.d))) };
        };
        const heap = cands.map(offer).filter(Boolean).sort((a, b) => a.rate - b.rate);
        while (need > 0 && heap.length) {
          const o = heap.pop(), pl = plan.get(o.l);
          plan.set(o.l, { d: o.up, gain: o.total, steps: (pl ? pl.steps : 0) + 1 });
          need -= o.add;
          const again = offer(o.l);
          if (again) {
            let lo = 0, hi = heap.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (heap[mid].rate < again.rate) lo = mid + 1; else hi = mid; }
            heap.splice(lo, 0, again);
          }
        }
      });
      return plan;
    };

    const enlarge = (p, d) => {
      p.diameter = d;
      Object.assign(p, materialAfterResize(p, d, maxHdpe));
      if (/HDPE/.test(p.pressureClass || '') && /^DI/.test(p.material || '')) delete p.pressureClass; // the class of the pipe it was
      upsized++;
    };
    const runUpsizePass = (maxIters, forPressure) => {
      for (let iter = 0; iter < maxIters && res.ok; iter++) {
        let changed = false;
        const plan = forPressure && res.summary && res.summary.minPressure < wantP ? pickForPressure() : new Map();
        // Velocity & unit headloss check (strictly eliminates > maxV & > maxHlPerKm)
        pipes.forEach((p) => {
          const lr = res.linkResults[p.id];
          if (!lr || !lr.active) return;
          const hlPerKm = (Math.abs(lr.headloss) / Math.max(1, num(p.length, 50))) * 1000;
          let d = plan.has(p) ? plan.get(p).d : p.diameter;
          if (d === p.diameter && (lr.velocity > maxV || hlPerKm > maxHlPerKm)) d = nextUp(d) || d;
          if (d > p.diameter) { enlarge(p, d); changed = true; }
        });
        if (!changed) break;
        res = solveAtFactor(pfMult);
      }
    };
    const sizeAtStart = new Map(pipes.map((p) => [p, p.diameter])), upsizedAtStart = upsized;

    // Pass 1b: PRV-Free Per-OHT Independent Staging Auto-Tuner!
    // Tunes EACH hydraulically isolated OHT's staging up (for < minP) OR down (for > maxP) independently without PRVs!
    // nightSafe: raise a tank only as far as pressure stays within maxP when hardly any water is drawn (full static head).
    const tuneStaging = (nightSafe) => {
      if (!res.ok || !res.nodeResults) return;
      const hydroComps = supplies.filter((s) => s.tanks.length && !s.reservoirs.length && s.juncs.length);
      for (let tPass = 0; tPass < 2 && hydroComps.length; tPass++) {
        const saved = [];
        const moveTank = (t, delta) => {
          const curStg = num(t.stagingM, 18);
          const nextStg = Math.max(minStagingM, Math.min(maxStagingM, Number((curStg + delta).toFixed(1))));
          const actDelta = Number((nextStg - curStg).toFixed(1));
          if (Math.abs(actDelta) < 0.25) return;
          saved.push({ t, elev: t.elevation, stg: t.stagingM });
          t.stagingM = nextStg;
          t.elevation = Number((num(t.elevation, 100) + actDelta).toFixed(1));
        };
        const usual = solveAtFactor(nightMult, true);
        hydroComps.forEach((comp) => {
          const fixed = comp.tanks.filter(keepsHeight);
          if (fixed.length) {
            // The other tanks on the same pipes take the water level of the one that keeps its height, so that neither empties into the other
            const level = Math.max(...fixed.map(tankLevel));
            comp.tanks.forEach((t) => { if (!keepsHeight(t)) moveTank(t, level - tankLevel(t)); });
            return;
          }
          let cMin = Infinity, cMax = -Infinity;
          for (let i = 0; i < comp.juncs.length; i++) {
            const nr = res.nodeResults[comp.juncs[i].id];
            if (!nr || !nr.connected) continue;
            if (nr.pressure < cMin) cMin = nr.pressure;
            const up = usual.ok ? usual.nodeResults[comp.juncs[i].id].pressure : nr.pressure;
            if (up > cMax) cMax = up;
          }
          if (!Number.isFinite(cMin) || !Number.isFinite(cMax)) return;
          let delta = 0;
          if (cMax > maxP + 0.005 && cMin >= wantP + 0.55) {
            // Lower OHT staging to eliminate > maxP over-pressure WITHOUT PRVs: by whole steps of 0.5 m, as many as are needed
            delta = -Math.min(Math.ceil((cMax - maxP) * 2) / 2, Math.floor((cMin - wantP - 0.05) * 2) / 2);
          } else if (cMin < minP - 0.05 && cMax < maxP - 0.25) {
            // Raise OHT staging to meet >= minP residual head!
            delta = Math.min(minP - cMin + 0.25, maxP - cMax - 0.15);
            if (nightSafe) {
              const lowestGl = comp.juncs.reduce((a, j) => Math.min(a, num(j.elevation, 0)), Infinity);
              delta = Math.max(0, Math.floor(Math.min(delta, maxP - (sourceHead(comp, usualDepth) - lowestGl)) * 2) / 2);
            }
          }
          if (Math.abs(delta) < 0.2) return;
          const roundedDelta = Math.round(delta * 2) / 2; // clean 0.5m increments
          if (Math.abs(roundedDelta) < 0.25) return;
          comp.tanks.forEach((t) => moveTank(t, roundedDelta));
        });
        if (!saved.length) break;
        const trial = solveAtFactor(pfMult);
        if (trial.ok) {
          res = trial;
          stagingAdjusted += saved.length;
        } else {
          saved.forEach(({ t, elev, stg }) => { t.elevation = elev; t.stagingM = stg; });
          break;
        }
      }
    };
    // Per supply: junctions short of minP, then junctions above maxP
    const scoreSupplies = () => {
      const sc = supplies.map(() => ({ low: 0, high: 0, thin: 0 })), usual = solveAtFactor(nightMult, true);
      junctions.forEach((j) => {
        const nr = res.nodeResults[j.id], s = sc[supplyOf.get(j.id)];
        if (!nr || !nr.connected) return;
        if (nr.pressure < minP) s.low++; else if (usual.ok && usual.nodeResults[j.id].pressure > maxP) s.high++;
        if (nr.pressure >= minP && nr.pressure < wantP) s.thin++;
      });
      return sc;
    };
    // Below 0: a is the better one. The margin never costs a junction its limits
    const compare = (a, b) => a.low - b.low || a.high - b.high || a.thin - b.thin;
    const keep = () => ({
      p: pipes.map((p) => [p, { diameter: p.diameter, material: p.material, roughness: p.roughness }]),
      t: supplies.flatMap((s) => s.tanks).map((k) => [k, { elevation: k.elevation, stagingM: k.stagingM }])
    });
    const putBack = (saved, which) => {
      saved.p.forEach(([p, v]) => { if (which(supplyOf.get(p.from))) Object.assign(p, v); });
      saved.t.forEach(([k, v]) => { if (which(supplyOf.get(k.id))) Object.assign(k, v); });
    };
    let start = keep();
    const sizeAll = (nightSafeFirst) => {
      tuneStaging(nightSafeFirst);
      runUpsizePass(40, true);
      tuneStaging(false);
      runUpsizePass(40, true);
    };
    // To the least height, in steps of 0.5 m, that gives every junction of the supply minP at the peak: down as far as it goes,
    // up as far as it must: the least pressure comes first; pressures that are then too great at night are reported
    const toLeastHeight = (upOnly = false) => {
      const before = scoreSupplies(), state = keep(), was = res;
      freeSupplies.forEach((s) => {
        const least = s.juncs.reduce((a, j) => { const nr = res.nodeResults[j.id]; return nr && nr.connected ? Math.min(a, nr.pressure) : a; }, Infinity);
        const spare = Number.isFinite(least) ? Math.floor((least - wantP + 1e-6) * 2) / 2 : 0;
        if ((spare >= 0.5 && !upOnly) || spare < 0) s.tanks.forEach((t) => setStaging(t, num(t.stagingM, 18) - spare));
      });
      if (!state.t.some(([k, v]) => k.elevation !== v.elevation)) return;
      res = solveAtFactor(pfMult);
      const after = res.ok ? scoreSupplies() : null;
      const worse = before.map((a, i) => !after || compare(after[i], a) > 0);
      if (worse.some(Boolean)) { putBack(state, (i) => worse[i]); res = worse.every(Boolean) ? was : solveAtFactor(pfMult); }
    };

    const sizeRound = () => {
      runUpsizePass(32, false);
      start = keep();
      sizeAll(true);
      // Supplies still short of pressure: try again with the tank raised freely first, and keep the better result of each
      const first = res.ok ? scoreSupplies() : [];
      const retry = first.map((s, i) => s.low > 0 && supplies[i].tanks.length > 0 && !supplies[i].tanks.some(keepsHeight) && !supplies[i].reservoirs.length);
      if (retry.some(Boolean)) {
        const firstState = keep(), firstRes = res;
        putBack(start, (i) => retry[i]);
        res = solveAtFactor(pfMult);
        if (res.ok) sizeAll(false);
        const second = res.ok ? scoreSupplies() : null;
        const worse = first.map((a, i) => !second || compare(second[i], a) >= 0);
        if (worse.some(Boolean)) {
          putBack(firstState, (i) => worse[i]);
          res = worse.every(Boolean) ? firstRes : solveAtFactor(pfMult);
        }
      }

      if (res.ok) toLeastHeight(true); // before the savings, so that they use what the raised tank gives

      // Pass 2: Fast Zone-Safe Non-Worsening Batch Economiser —
      // Downsizes oversized >Ø110mm pipes (including Ø140–Ø600mm low-velocity pipes!) even when a single high-GL hilltop
      // in another zone is below minP, while strictly guaranteeing NO passing zone drops below minP and global minP never worsens!
      if (res.ok) {
        // Per supply: lowest pressure, number of junctions short of minP, highest velocity
        const getSupplyState = (solveObj) => {
          const st = supplies.map(() => ({ min: Infinity, low: 0, v: 0 }));
          junctions.forEach((nd) => {
            const nr = solveObj.nodeResults[nd.id], s = st[supplyOf.get(nd.id)];
            if (!nr || !nr.connected) return;
            if (nr.pressure < s.min) s.min = nr.pressure;
            if (nr.pressure < wantP) s.low++;
          });
          pipes.forEach((p) => {
            const lr = solveObj.linkResults[p.id], s = st[supplyOf.get(p.from)];
            if (lr && lr.active && lr.velocity > s.v) s.v = lr.velocity;
          });
          return st;
        };
        const share = supplies.map(() => 1); // part of the candidates still tried in each supply; halved after a refusal

        const tryBatchDownsize = (maxVelThreshold, maxPredVel, allowIdleLowP) => {
          const before = getSupplyState(res);
          let cands = [];
          for (let i = 0; i < pipes.length; i++) {
            const p = pipes[i];
            const dn = nextDown(p.diameter);
            if (!dn) continue;
            const lr = res.linkResults[p.id];
            if (!lr || !lr.active) continue;
            const v = num(lr.velocity, 99);
            const hl = Math.abs(num(lr.headloss, 0));
            const hlPerKm = (hl / Math.max(1, num(p.length, 50))) * 1000;
            const predV = v * Math.pow(boreAt(p, p.diameter) / boreAt(p, dn), 2);
            if (!(v < maxVelThreshold && predV <= maxPredVel && hlPerKm < maxHlPerKm * 0.45)) continue;
            const nrf = res.nodeResults && res.nodeResults[p.from];
            const nrt = res.nodeResults && res.nodeResults[p.to];
            const pMinEnd = Math.min(nrf ? num(nrf.pressure, 99) : 99, nrt ? num(nrt.pressure, 99) : 99);
            // Protect pipes feeding active low-pressure nodes unless the pipe itself is virtually idle (v < 0.22 & hl < 0.15m)
            if (pMinEnd < wantP + 0.35 && !(allowIdleLowP && v < 0.22 && hl < 0.15)) continue;
            cands.push({ p, dn, v, s: supplyOf.get(p.from), oldD: p.diameter, oldMat: p.material, oldR: p.roughness });
          }
          const perSupply = supplies.map(() => []);
          cands.sort((a, b) => a.v - b.v).forEach((c) => perSupply[c.s].push(c));
          cands = perSupply.flatMap((a, s) => (share[s] < 0.03 ? [] : a.slice(0, Math.ceil(a.length * share[s]))));
          if (!cands.length) return 0;
          for (let i = 0; i < cands.length; i++) {
            const c = cands[i];
            c.p.diameter = c.dn;
            Object.assign(c.p, materialAfterResize(c.p, c.dn, maxHdpe));
          }
          const trial = solveAtFactor(pfMult);
          const after = trial.ok ? getSupplyState(trial) : null;
          const refused = supplies.map((_, s) => !after || after[s].v > Math.max(maxV, before[s].v) || after[s].low > before[s].low
            || (before[s].min < wantP && after[s].min < before[s].min - 0.15));
          const back = cands.filter((c) => refused[c.s]);
          back.forEach((c) => { c.p.diameter = c.oldD; c.p.material = c.oldMat; c.p.roughness = c.oldR; });
          new Set(back.map((c) => c.s)).forEach((s) => { share[s] /= 2; });
          if (back.length < cands.length) res = back.length ? solveAtFactor(pfMult) : trial;
          downsized += cands.length - back.length;
          return cands.length;
        };

        // Fast batch passes: each supply keeps its own accepted reductions
        for (let b = 0; b < 16; b++) {
          let moved = tryBatchDownsize(0.45, Math.min(maxV * 0.72, 1.5), true);
          if (!moved) moved = tryBatchDownsize(0.30, Math.min(maxV * 0.65, 1.15), true);
          if (!moved) moved = tryBatchDownsize(0.18, Math.min(maxV * 0.50, 0.85), true);
          if (!moved) break;
        }

        // Fine single-pipe polish on remaining slowest pipes (skip on massive >4k networks if batch already succeeded)
        const polishLimit = pipes.length > 4000 ? 0 : 12;
        if (polishLimit > 0) {
          const slowPipes = pipes
            .map((p) => ({ p, v: res.linkResults[p.id] ? res.linkResults[p.id].velocity : 99 }))
            .filter((x) => x.v < 0.45 && nextDown(x.p.diameter))
            .sort((a, b) => a.v - b.v)
            .slice(0, polishLimit);
          for (let i = 0; i < slowPipes.length; i++) {
            const p = slowPipes[i].p;
            const oldD = p.diameter, oldMat = p.material, oldR = p.roughness;
            const dn = nextDown(oldD);
            if (!dn) continue;
            const s = supplyOf.get(p.from), before = getSupplyState(res)[s];
            p.diameter = dn;
            Object.assign(p, materialAfterResize(p, dn, maxHdpe));
            const trial = solveAtFactor(pfMult);
            const hlPerKm = trial.linkResults[p.id] ? (Math.abs(trial.linkResults[p.id].headloss) / Math.max(1, num(p.length, 50))) * 1000 : 0;
            // Judged by its own supply: another zone that is short anyway must not hide that this one gets short
            const after = trial.ok ? getSupplyState(trial)[s] : null;
            const minOk = after && after.low <= before.low && (before.min >= wantP || after.min >= before.min - 0.02);
            if (trial.ok && minOk && trial.summary.maxVelocity <= maxV && hlPerKm <= maxHlPerKm) {
              res = trial;
              downsized++;
            } else {
              p.diameter = oldD; p.material = oldMat; p.roughness = oldR;
            }
          }
        }
      }

      // Whatever is still a little short after the savings gets one more round, and the round is kept only where it helps
      if (res.ok) {
        const before = scoreSupplies();
        if (before.some((s) => s.low > 0 || s.thin > 0)) {
          const state = keep(), was = res;
          tuneStaging(false);
          runUpsizePass(12, true);
          const after = res.ok ? scoreSupplies() : null;
          const worse = before.map((a, i) => !after || compare(after[i], a) >= 0);
          if (worse.some(Boolean)) {
            putBack(state, (i) => worse[i]);
            res = worse.every(Boolean) ? was : solveAtFactor(pfMult);
          }
        }
      }

      // No pipe is left above the headloss or speed limit while the catalogue still has a larger one
      if (res.ok) runUpsizePass(12, false);
      if (res.ok) toLeastHeight();
    };

    // One round goes on from the sizes the one before it left, and may find a little more to save. So rounds are made until one changes
    // nothing, and the best of them is kept: a second run of the design, with nothing touched, then gives the same sizes again.
    // Better: fewer junctions outside their limits, fewer pipes above theirs, less pipe, lower tanks.
    const rate = () => {
      const sc = scoreSupplies(), sum = (k) => sc.reduce((a, x) => a + x[k], 0);
      const over = pipes.filter((p) => { const lr = res.linkResults[p.id]; return lr && lr.active && nextUp(p.diameter) && (lr.velocity > maxV || Math.abs(lr.headloss) / Math.max(1, num(p.length, 50)) * 1000 > maxHlPerKm); }).length;
      return [sum('low'), sum('high'), over, sum('thin'), Math.round(pipes.reduce((a, p) => a + num(p.length, 50) * relCost(p.diameter), 0)), allTanks.reduce((a, t) => a + num(t.stagingM, 0), 0)];
    };
    const better = (a, b) => { const k = a.findIndex((v, i) => Math.abs(v - b[i]) > 1e-6); return k >= 0 && a[k] < b[k]; };
    const looks = () => pipes.map((p) => p.diameter).concat(allTanks.map((t) => t.elevation)).join();
    if (res.ok) {
      const seen = new Set([looks()]), rounds = opts && opts.oneRound ? 1 : pipes.length > 4000 ? 3 : 8;
      let best = raised || rounds === 1 ? null : { mark: rate(), state: keep(), res, no: 0 };
      for (let no = 1; no <= rounds; no++) {
        sizeRound();
        if (!res.ok) break;
        const mark = rate();
        if (!best || better(mark, best.mark)) best = { mark, state: keep(), res, no };
        if (seen.has(looks())) break;
        seen.add(looks());
      }
      if (best && best.res !== res) { putBack(best.state, () => true); res = solveAtFactor(pfMult); }
    }
    upsized = upsizedAtStart + pipes.filter((p) => p.diameter > sizeAtStart.get(p)).length;
    downsized = pipes.filter((p) => p.diameter < sizeAtStart.get(p)).length;
    freeSupplies.forEach((s) => s.tanks.forEach((t) => { t.designedHeight = `${heightKey}|${usualDepth(t)}|${num(t.stagingM, 18)}`; }));
    // What the design made of the heights that were entered
    const stagingChanges = [...enteredStaging].filter(([t, v]) => Math.abs(num(t.stagingM, 18) - num(v.stagingM, 18)) >= 0.05)
      .map(([t, v]) => ({ id: t.id, label: t.label, from: num(v.stagingM, 18), to: num(t.stagingM, 18) }));
    stagingAdjusted = stagingChanges.length;

    // Pass 2B: Mains-Only Surge & Water Hammer Design Consideration (ONLY Pump-Connected Mains — never over-design gravity street pipes!)
    let upsizedForSurge = 0;
    const hasPumps = (network.links || []).some((l) => l.type === 'pump' && l.status !== 'closed');
    const bores = () => pipes.map((p) => Solver.effectivePipeInnerDiaMm(p)).join();
    // A stronger HDPE class has a thicker wall, so less water gets through: the network is solved again with it, a pipe that is now
    // too small is enlarged, and the classes are looked at once more, until nothing changes. Classes only go up after the first round.
    const settleSurge = (keepClass) => {
      if (!hasPumps) return;
      for (let round = 0; round < 40 && res.ok; round++) {
        const was = bores();
        const sChk = analyzeMainsSurge(network, solveAtFactor(pfMult, true), { applyUpgrades: true, keepClass: keepClass || round > 0 });
        if (sChk.overMopCount) {
          pipes.forEach((p) => {
            const up = p.surge && p.surge.overMop ? nextUp(p.diameter) : null;
            if (!up) return;
            delete p.pressureClass;
            enlarge(p, up);
            upsizedForSurge++;
          });
        }
        if (bores() === was) return;
        res = solveAtFactor(pfMult);
        if (res.ok) runUpsizePass(12, true);
      }
    };
    settleSurge(false);

    // Pass 3 (W-BRK-1 — Optional N-1 Main-Out Resilience Design & Verification, off by default unless mainOutMinHeadM > 0):
    // Tests closing up to 40 highest-peak-flow non-bridge (looped) mains per OZ one at a time;
    // upsizes stressed alternate paths if residual head drops below mainOutMinHeadM, then verifies once more!
    const mainOutMinHeadM = Math.max(0, num(cr.mainOutMinHeadM, 0));
    let mainOutReport = { enabled: false, minHeadTargetM: 0, testedCount: 0, failedCount: 0, minHeadObservedM: null, upsizedForBreak: 0, criticalLinks: [] };
    if (res.ok && mainOutMinHeadM > 0) {
      const bridges = Spatial.findGraphBridges(network.nodes, network.links);
      const nodeZoneMap = new Map((network.nodes || []).map((n) => [n.id, n.zone || n.zoneId || 'Z1']));
      const byOzLooped = new Map();
      pipes.forEach((p) => {
        if (bridges.has(p.id)) return; // bridges have no alternate path
        const lr = res.linkResults[p.id];
        if (!lr || !lr.active || Math.abs(lr.flowLps) < 0.05) return;
        const oz = p.zone || p.zoneId || nodeZoneMap.get(p.from) || 'Z1';
        if (!byOzLooped.has(oz)) byOzLooped.set(oz, []);
        byOzLooped.get(oz).push({ p, flow: Math.abs(lr.flowLps) });
      });
      const testMains = [];
      byOzLooped.forEach((arr) => {
        arr.sort((a, b) => b.flow - a.flow).slice(0, 40).forEach((x) => testMains.push(x.p));
      });

      let upsizedForBreak = 0;
      const runBreakSweep = (allowUpsize) => {
        const failed = [];
        let worstObs = Infinity;
        for (let i = 0; i < testMains.length; i++) {
          const closedPipe = testMains[i];
          const prevStatus = closedPipe.status;
          closedPipe.status = 'closed';
          const br = solveAtFactor(pfMult);
          closedPipe.status = prevStatus;
          if (!br.ok || !br.summary) continue;
          const mp = br.summary.minPressure;
          if (mp < worstObs) worstObs = mp;
          if (mp < mainOutMinHeadM) {
            failed.push({ linkId: closedPipe.id, label: closedPipe.label, minHeadM: Number(mp.toFixed(2)) });
            if (allowUpsize) {
              // Upsize top 2 steepest active alternate-path pipes
              const steepAlt = pipes
                .filter((p) => p.id !== closedPipe.id && br.linkResults[p.id] && br.linkResults[p.id].active && nextUp(p.diameter))
                .sort((a, b) => Math.abs(br.linkResults[b.id].headloss) - Math.abs(br.linkResults[a.id].headloss))
                .slice(0, 2);
              steepAlt.forEach((ap) => {
                const up = nextUp(ap.diameter);
                if (up) {
                  ap.diameter = up;
                  Object.assign(ap, materialAfterResize(ap, up, maxHdpe));
                  upsized++;
                  upsizedForBreak++;
                }
              });
            }
          }
        }
        return { failed, worstObs: Number.isFinite(worstObs) ? Number(worstObs.toFixed(2)) : null };
      };

      for (let pass = 0; pass < 3; pass++) {
        const sw = runBreakSweep(true);
        if (!sw.failed.length) break;
      }
      res = solveAtFactor(pfMult);
      const finalSw = runBreakSweep(false);
      mainOutReport = {
        enabled: true,
        minHeadTargetM: mainOutMinHeadM,
        testedCount: testMains.length,
        failedCount: finalSw.failed.length,
        minHeadObservedM: finalSw.worstObs,
        upsizedForBreak,
        criticalLinks: finalSw.failed.sort((a, b) => a.minHeadM - b.minHeadM).slice(0, 8)
      };
      if (upsizedForBreak) settleSurge(true); // larger pipes carry other flows
    }

    // The booster the app has put in takes the duty these pipes ask for: thinner pipes may have used up what it held over the limit
    const boosters = (network.links || []).filter((l) => l.type === 'pump' && l.vfd === true && l.dutyAuto === true && l.status !== 'closed');
    for (let round = 0; boosters.length && round < 4; round++) {
      const at = solveAtFactor(pfMult);
      if (!at.ok) break;
      let changed = false;
      boosters.forEach((l) => {
        const r = at.linkResults[l.id];
        if (!r || !r.active || r.least === null || r.least === undefined || !(r.flowLps > 0)) return;
        const head = Math.max(1, Math.ceil((r.pumpHead + r.target - r.least) * 2 - 1e-6) / 2), flow = Number(r.flowLps.toFixed(2));
        if (head !== l.designHead || flow !== l.designFlow) { l.designHead = head; l.designFlow = flow; changed = true; }
      });
      if (!changed) break;
    }

    undoOrder();
    if (res.ok) res = solveAtFactor(pfMult);

    // W-DES-1: Every junction below residual head target carries its explicit diagnostic reason!
    const shortfallReasons = [];
    if (res.ok && res.nodeResults) {
      const srcHeads = supplies.map((s) => sourceHead(s)); // each junction is judged against the sources that really feed it
      const pipeByNode = new Map();
      pipes.forEach((p) => {
        if (!pipeByNode.has(p.from)) pipeByNode.set(p.from, []);
        if (!pipeByNode.has(p.to)) pipeByNode.set(p.to, []);
        pipeByNode.get(p.from).push(p);
        pipeByNode.get(p.to).push(p);
      });
      junctions.forEach((j) => {
        const nr = res.nodeResults[j.id];
        if (!nr || !nr.connected) {
          shortfallReasons.push({ nodeId: j.id, label: j.label, pressureM: null, gl: j.elevation, code: 'disconnected', reason: 'Disconnected from active source (closed valve or island)' });
        } else if (nr.pressure < minP - 0.005) { // whatever the check above shows as short is explained
          const gl = num(j.elevation, 0);
          const maxSrcHead = srcHeads[supplyOf.get(j.id)];
          const inc = pipeByNode.get(j.id) || [];
          const allMax = inc.length > 0 && inc.every((p) => p.diameter >= catalog[catalog.length - 1]);
          const valve = nr.pressure < 0 && (res.valvesShort || [])[0];
          let code = 'high-headloss-path';
          let reason = `Peak friction headloss leaves ${nr.pressure.toFixed(2)} m < ${minP} m (raise staging or add feeder)`;
          if (valve) {
            code = 'flow-valve-too-low';
            reason = Solver.tightValveText(valve, false);
          } else if (maxSrcHead - gl < minP + 0.3) {
            code = 'low-staging-vs-high-gl';
            reason = `Static head (${(maxSrcHead - gl).toFixed(1)} m) < target ${minP} m at GL ${gl.toFixed(1)} m (raise OHT staging or booster)`;
          } else if (allMax) {
            code = 'max-pipe-dia-reached';
            reason = `Connected pipes reached max Ø${catalog[catalog.length - 1]} mm; residual ${nr.pressure.toFixed(2)} m < ${minP} m`;
          }
          shortfallReasons.push({ nodeId: j.id, label: j.label, pressureM: Number(nr.pressure.toFixed(2)), gl, code, reason });
        }
      });
    }

    // Tanks whose fixed height leaves junctions outside the pressure range: pipes alone could not solve these.
    // needM: the height at which one locked tank would give every junction its pressure through these pipes
    const heightFor = (s) => {
      const least = s.juncs.reduce((a, j) => { const nr = res.nodeResults[j.id]; return nr && nr.connected ? Math.min(a, nr.pressure) : a; }, Infinity);
      return Math.ceil((num(s.tanks[0].stagingM, 18) + minP - least) * 2 - 1e-6) / 2;
    };
    const builtTankLimits = !res.ok ? [] : scoreSupplies().flatMap((s, i) => (s.low || s.high
      ? supplies[i].tanks.filter(keepsHeight).map((t) => Object.assign({ id: t.id, label: t.label, stagingM: num(t.stagingM, 0), low: s.low, high: s.high },
        isBuiltTank(t) ? null : { locked: true, needM: s.low && supplies[i].tanks.length === 1 && !supplies[i].reservoirs.length ? heightFor(supplies[i]) : null }))
      : []));

    // Multi-Stage Checks: Base (0 yr), Intermediate (+15 yr), Ultimate (+30 yr) — all checked at Peak Factor!
    // relative to the loads this design was made for
    const shares = Population.stageRatios(popForecast, loadStage, { base: 0.65, inter: 0.82 });
    const baseYr = popForecast ? popForecast.baseYear : 2026;
    const avgBaseLps = baseDemands.reduce((s, d) => s + Math.max(0, d), 0);

    // Junctions that receive no water at all must fail the design, not just appear in a list
    const cutOffCount = shortfallReasons.filter((r) => r.code === 'disconnected').length;
    const fx2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : 0);

    const atNight = solveAtFactor(nightMult, true);
    // Shown, not judged: a full tank stands above the level it usually has, for a few hours of the night at most
    const atFull = allTanks.length ? solveAtFactor(nightMult, 'full') : null;
    const fullTank = atFull && atFull.ok ? {
      maxPressureM: fx2(atFull.summary.maxPressure),
      high: junctions.filter((j) => atFull.nodeResults[j.id] && atFull.nodeResults[j.id].pressure > maxP).length
    } : null;
    [['nightPressure', atNight], ['fullPressure', atFull]].forEach(([key, of]) => {
      if (!res.ok || !of || !of.ok) return;
      res[key] = {};
      junctions.forEach((j) => { const nr = of.nodeResults[j.id]; if (nr && nr.connected) res[key][j.id] = fx2(nr.pressure); });
    });
    let steepest = null;
    (network.links || []).forEach((l) => {
      const lr = l.type === 'pipe' && res.ok ? res.linkResults[l.id] : null;
      if (!lr || !lr.active) return;
      const perKm = (Math.abs(lr.headloss) / Math.max(1, num(l.length, 50))) * 1000;
      if (!steepest || perKm > steepest.perKm) steepest = { label: l.label || l.id, perKm };
    });
    const over = atNight.ok ? Solver.overLimit(atNight.summary.maxPressure, maxP) : 'fail';
    const tooHigh = atNight.ok && over ? junctions.filter((j) => atNight.nodeResults[j.id] && atNight.nodeResults[j.id].pressure > maxP).length : 0;
    const evalStage = (key, label, year, ratio) => {
      const sr = ratio === 1.0 ? res : solveAtFactor(ratio * pfMult), top = ratio === 1.0 ? atNight : solveAtFactor(ratio * nightMult, true);
      const above = top.ok ? Solver.overLimit(top.summary.maxPressure, maxP) : 'fail';
      return {
        key, label, year, ratio: Number(ratio.toFixed(2)),
        designed: key === loadStage,
        ok: sr.ok,
        totalMld: Number((avgBaseLps * ratio * 0.0864).toFixed(2)),
        peakMld: Number((avgBaseLps * ratio * pfMult * 0.0864).toFixed(2)),
        minPressureM: sr.ok ? fx2(sr.summary.minPressure) : 0,
        maxPressureM: top.ok ? fx2(top.summary.maxPressure) : 0,
        maxVelocityMs: sr.ok ? Number(sr.summary.maxVelocity.toFixed(2)) : 0,
        pass: sr.ok && cutOffCount === 0 && sr.summary.minPressure >= minP && sr.summary.maxVelocity <= maxV && above !== 'fail',
        high: above === 'warn' // passes, with a warning
      };
    };

    const stages = [
      evalStage('base', 'Base Year', baseYr, shares.base),
      evalStage('inter', '+15 Years', baseYr + 15, shares.inter),
      evalStage('ult', '+30 Years (Design)', baseYr + 30, shares.ult)
    ];

    // Greedy PRV suggestions if enabled
    const prvSuggestions = cr.enablePrvSuggest !== false ? suggestBridgePRVs(network, atNight, { maxPressureM: maxP, minPressureM: minP, peakRes: res }) : [];

    // Rising Main + Surge calculation: use actual placed Rising Mains if present, else daily avg pumping (16 hr)
    if (Zoning) Zoning.currentRisingMains(network, true); // the tanks have their final height and depth only now
    const srcCnt = Math.max(1, (network.nodes || []).filter((n) => n.type !== 'junction').length);
    const pumpLpsPerOht = Math.max(10, (avgBaseLps * (24 / 16)) / srcCnt);
    const placedRms = Array.isArray(network.risingMains) ? network.risingMains : [];
    let risingMain;
    if (placedRms.length > 0) {
      const govRm = placedRms.slice().sort((a, b) => num(b.lengthM, 0) - num(a.lengthM, 0))[0];
      risingMain = designRisingMainAndSurge(num(govRm.qLps, 25), num(govRm.lengthM, 200), num(govRm.staticM, num(govRm.tdhM, 50)));
      risingMain.placedCount = placedRms.length;
      risingMain.totalPlacedLengthM = Math.round(placedRms.reduce((s, r) => s + num(r.lengthM, 0), 0));
      risingMain.governingLabel = govRm.label || govRm.id;
    } else {
      const lifts = Zoning ? allTanks.map((t) => Zoning.wellStaticHead({}, t)) : [];
      risingMain = Object.assign(designRisingMainAndSurge(pumpLpsPerOht, 650, lifts.length ? Math.max(...lifts) : 50), { assumed: true, lengthM: 650 });
    }

    // Mains-Only Surge & Water Hammer Report (Placed Rising Mains + Pump-Connected Transmission Mains ONLY!)
    const surgeReport = analyzeMainsSurge(network, solveAtFactor(pfMult, true), { applyUpgrades: true, keepClass: true });
    surgeReport.upsizedForSurge = upsizedForSurge;

    // Checklist (Surge checked strictly on Rising / Pumped Mains per CPHEEO Sec. 6.16)
    const govSurgeClass = surgeReport.evaluatedMains > 0 && surgeReport.criticalMains[0]
      ? surgeReport.criticalMains[0].pipeClass
      : risingMain.recommendedClass;
    const govSurgePeak = surgeReport.evaluatedMains > 0
      ? `+${surgeReport.maxHammerHeadM}m / ${surgeReport.maxTotalHeadM}m`
      : `Ø${risingMain.diameterMm}mm • ${risingMain.maxPressureHeadM}m`;
    const checks = [
      { key: 'connected', label: 'All junctions connected to a source', val: cutOffCount ? `${cutOffCount} cut off` : 'OK', pass: res.ok && cutOffCount === 0 },
      { key: 'minP', label: `Residual Head ≥ ${minP} m (${pfMult}× Peak${allTanks.length ? ', tank at LSL' : ''}${minorPct ? `, pipe losses +${minorPct}%` : ''})`, val: `${res.ok ? fx2(res.summary.minPressure).toFixed(2) : '-'} m`, pass: res.ok && res.summary.minPressure >= minP },
      { key: 'maxP', label: `Max Pressure ≤ ${maxP} m (night, ${nightMult}× flow)`, val: `${atNight.ok ? fx2(atNight.summary.maxPressure).toFixed(2) : '-'} m`, pass: over !== 'fail', warn: over === 'warn', high: tooHigh },
      { key: 'maxV', label: `Max Velocity ≤ ${maxV} m/s (${pfMult}× Peak)`, val: `${res.ok ? res.summary.maxVelocity.toFixed(2) : '-'} m/s`, pass: res.ok && res.summary.maxVelocity <= maxV },
      { key: 'surge', label: `Rising / Pumped Main Surge (${govSurgeClass})`, val: risingMain.outOfRange ? `${govSurgePeak} • V ${risingMain.velocityMs} m/s > 2` : govSurgePeak, pass: surgeReport.overMopCount === 0 && !risingMain.outOfRange }
    ];
    // With no main on the map there is nothing to judge: the figures are those of an assumed one
    if (risingMain.assumed && !surgeReport.evaluatedMains) Object.assign(checks[checks.length - 1], { label: 'Rising / Pumped Main Surge', val: '-', pass: true, notJudged: true });
    checks.push({ key: 'headloss', label: `Headloss ≤ ${maxHlPerKm} m/km (${pfMult}× Peak)`, val: steepest ? `${steepest.perKm.toFixed(2)} m/km • ${steepest.label}` : '-', pass: res.ok && (!steepest || steepest.perKm <= maxHlPerKm + 0.005) });
    // An unfinished solution is no proof of anything
    if (res.converged === false || atNight.converged === false) checks.push({ key: 'solved', label: 'Hydraulic solution complete', val: `${Math.max(res.iterations || 0, atNight.iterations || 0)} iterations`, pass: false });
    if (mainOutReport.enabled) {
      checks.push({
        key: 'mainOut',
        label: `N-1 Main-Out ≥ ${mainOutMinHeadM} m (${mainOutReport.testedCount} looped mains)`,
        val: mainOutReport.minHeadObservedM != null ? `${mainOutReport.minHeadObservedM} m` : 'OK',
        pass: mainOutReport.failedCount === 0
      });
    }

    return {
      ok: res.ok,
      results: res,
      peakFactor: pfMult,
      loadStage,
      upsized,
      downsized,
      stagingAdjusted,
      stagingChanges,
      fullTank,
      stages,
      checks,
      allPass: checks.every((c) => c.pass),
      prvSuggestions,
      risingMain,
      surgeReport,
      shortfallReasons,
      outside: { low: shortfallReasons.length, high: tooHigh },
      builtTankLimits,
      mainOutReport
    };
  }

  return {
    DEFAULT_CATALOG,
    PIPE_LIBRARIES,
    pipeCatalog, pipeMaterialForDia,
    HDPE_CLASSES,
    getPipeSurgeSpec,
    evaluatePipeSurge,
    analyzeMainsSurge,
    suggestBridgePRVs,
    designRisingMainAndSurge,
    isBuiltTank,
    runWaterDesign
  };
});
