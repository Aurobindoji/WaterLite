/**
 * WaterLite — What the desktop app's full water DPR needs from a project (written by water_dpr/ in the Python part).
 * Only facts of the project go here: people, zones, pipes, tanks, tube wells and the design's results. The workbook does the sums.
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(root, node ? require : null);
  if (node) module.exports = api;
  root.WL = root.WL || {};
  root.WL.DprFull = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root, req) {
  'use strict';

  const need = (name, path) => (root.WL && root.WL[name]) || req(path);
  const num = (v, f = 0) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : f);
  const CHARS = { core: 'Saturated (Core)', high: 'High (Proximal Developed)', medium: 'Medium (Proximal Developing)', low: 'Low (Far-open)' };
  const DIAS = [90, 110, 140, 160, 200, 250, 300, 350, 400, 450, 500, 600];

  /** The size as the rate tables name it: HDPE up to 160 mm, DI above, K-9 told apart. */
  function sizeOf(diameter, material) {
    const d0 = Math.round(num(diameter, 110)), d = DIAS.find((x) => d0 <= x) || Math.ceil(d0 / 100) * 100;
    return d <= 160 ? `HDPE ${d}` : `DI ${d}${/K-?\s*9/i.test(String(material || '')) ? ' K9' : ''}`;
  }

  /** What the DPR prices as another pipe than the one in the design: 'HDPE 225' for 'DI 250'. '' when they are the same. */
  function pricedAs(diameter, material, size) {
    const kind = (/\b(HDPE|DI|GI|CI|MS|PVC|AC|PSC|RCC)\b/i.exec(String(material || '')) || [])[1], d = Math.round(num(diameter, 110)), [asKind, asD] = size.split(' ');
    return (kind && kind.toUpperCase() !== asKind) || d !== Number(asD) ? `${kind ? `${kind.toUpperCase()} ` : 'Ø'}${d}` : '';
  }

  const CHECK_NAMES = {
    connected: ['कुछ जंक्शन किसी टंकी से जुड़े नहीं', 'junctions cut off from every source'], minP: ['पीक पर सबसे कम दबाव', 'least pressure at the peak'],
    maxP: ['रात का सबसे ज़्यादा दबाव', 'greatest pressure at night'], maxV: ['बहाव की गति', 'velocity'], surge: ['राइज़िंग मेन का झटका', 'surge in the rising main'],
    headloss: ['पाइप में घर्षण हानि', 'headloss in a pipe'], mainOut: ['एक मेन बंद होने पर दबाव', 'pressure with a main closed'], solved: ['गणना पूरी नहीं हुई', 'the hydraulic solution is not complete']
  };

  /** '5-12, 13-22' -> [[5, 12], [13, 22]] */
  function windowsOf(text) {
    const out = String(text || '').split(/[,;]/).map((s) => /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(s)).filter(Boolean)
      .map((m) => [Number(m[1]), Number(m[2])]).filter(([a, b]) => a !== b && a <= 24 && b <= 24);
    return out.length ? out : [[5, 12], [13, 22]];
  }

  /** What stops the DPR: { hi, en } or null. */
  function missing(st) {
    const zones = (st.zoning && st.zoning.zones) || [];
    if (!((st.network && st.network.links) || []).some((l) => l.type === 'pipe')) return { hi: 'नेटवर्क में कोई पाइप नहीं है।', en: 'The network has no pipes.' };
    if (!zones.length) return { hi: 'पहले ज़ोनिंग चलाएँ — DPR ज़ोन के हिसाब से बनती है।', en: 'Run the zoning first — the DPR is made zone by zone.' };
    return null;
  }

  function people(st, pf) {
    const pop = st.population || {}, Town = need('TownWards', '../common/town_wards.js');
    const growing = pf.wardGrowth === 'character';
    const wards = (pf.wards && pf.wards.rows) || [];
    const own = (pop.wards || []);
    const town = pop.town && pop.town.rows && pop.town.rows.length ? {
      city: pop.town.name || '', year: pop.town.year || null,
      rows: pop.town.rows.map((w) => ({
        no: w.no, name: w.name, pop: w.pop, hh: w.households, area: w.areaHa, census: w.census,
        char: CHARS[w.character || Town.characterIn(w, pop.dens)] || ''
      }))
    } : null;
    const balance = growing && pf.chosen && pf.chosen.balance && pf.chosen.balance.factors ? pf.chosen.balance : null;
    const byChar = town ? pf.townPeople : pf.ownPeople;
    return {
      direct: Boolean(pf.isDirectPop), method: pf.selectedKey, baseYear: pf.baseYear, wardYear: pf.wardYear,
      census: (pf.series || []).map((c) => [c.year, c.pop]),
      design: [pf.designPopBase, pf.designPopInter, pf.designPopUlt], city: pf.cityPop.ult, cityKnown: pf.cityKnown,
      wards: wards.map((w, i) => ({
        no: String(w.no), name: w.name, pop: w.pop, cov: num(w.pctCovered, 100) / 100, hh: num(own[i] && own[i].households) || null,
        area: num(own[i] && own[i].areaHa) || null, census: num(own[i] && own[i].census) || null, char: growing ? CHARS[w.character] : '', onMap: Boolean(w.poly)
      })),
      wardTotals: pf.wards ? [pf.wards.totalBase, pf.wards.totalInter, pf.wards.totalUlt] : null,
      factors: growing && pf.chosen ? Object.fromEntries(Object.keys(CHARS).map((k) => [CHARS[k], pf.chosen.factors[k]])) : null,
      farOpen: balance && byChar ? { factors: balance.factors, city: Object.fromEntries(Object.keys(CHARS).map((k) => [CHARS[k], num(byChar[k])])), ratio: pf.chosen.townRatio } : null,
      saturation: num(pop.satDensity) || null, town
    };
  }

  function build(st, state) {
    const net = st.network, plan = st.zoning, cr = st.waterCriteria || {}, sor = st.sor || {};
    const pf = need('Population', '../common/population.js').forecastForState(st);
    const D = need('WaterDpr', './dpr_water.js'), Z = need('WaterZoning', './zoning.js'), Spatial = need('Spatial', '../../core/spatial.js');
    const nodes = new Map((net.nodes || []).map((n) => [n.id, n]));
    const design = state === 'current' && st.design ? st.design : null;
    const res = (design && design.results) || {}, lr = res.linkResults || {}, nr = res.nodeResults || {};
    const zoneOf = (id) => { const n = nodes.get(id); return (plan.nodeZone || {})[id] || (n && (n.zone || n.zoneId)) || ''; };
    const dmaOf = (id) => (plan.nodeDma || {})[id] || (nodes.get(id) && nodes.get(id).dma) || '';
    const label = (x) => String((x && (x.label || x.id)) || '');
    const names = new Set(plan.zones.map((z) => z.zoneId)), cut = new Set(plan.boundaryPipes || []);
    const largest = plan.zones.reduce((a, z) => (num(z.pop) > num(a.pop) ? z : a), plan.zones[0]).zoneId;
    let strayM = 0;
    const other = new Map(); // pipes priced as another size or material
    const pipes = (net.links || []).filter((l) => l.type === 'pipe').map((l) => {
      const r = lr[l.id] || {}, len = Math.max(1, num(l.length, 50));
      let oz = zoneOf(l.from) || zoneOf(l.to) || l.zone || '';
      if (!names.has(oz)) { oz = largest; strayM += len; }
      const size = sizeOf(l.diameter, l.material), own = pricedAs(l.diameter, l.material, size);
      if (own) { const k = `${own}|${size}`, e = other.get(k) || { own, size, count: 0, lengthM: 0 }; e.count++; e.lengthM += len; other.set(k, e); }
      return {
        id: l.id, label: label(l), length: len, size, oz, dma: dmaOf(l.from) || dmaOf(l.to),
        closed: cut.has(l.id) || l.status === 'closed', flow: num(r.flowLps), v: num(r.velocity), hl: num(r.unitHeadloss)
      };
    });
    const byId = new Map(pipes.map((p) => [p.id, p]));
    const touching = new Map();
    (net.links || []).forEach((l) => [l.from, l.to].forEach((id) => { if (!touching.has(id)) touching.set(id, []); touching.get(id).push(l); }));
    const press = {};
    (net.nodes || []).forEach((n) => {
      const p = n.type === 'junction' && !n.cutOf && nr[n.id] && nr[n.id].connected ? nr[n.id].pressure : null, z = zoneOf(n.id);
      const night = num((res.nightPressure || {})[n.id], p), full = num((res.fullPressure || {})[n.id], NaN); // the greatest pressure is that of the night
      if (!Number.isFinite(p) || !z) return;
      const e = press[z] || (press[z] = { min: [p, label(n)], max: [night, label(n)] });
      if (p < e.min[0]) e.min = [p, label(n)];
      if (night > e.max[0]) e.max = [night, label(n)];
      if (Number.isFinite(full) && (!e.full || full > e.full[0])) e.full = [full, label(n)]; // and with the tank full to the top
    });
    const groundOf = (t) => num(t.groundGl, t.type === 'tank' ? num(t.elevation) - num(t.stagingM) : num(t.elevation));
    const flows = Z.tankFlows(net, design ? lr : null), Intze = need('Intze', '../intze/intze.js');
    const zones = plan.zones.map((z) => {
      const tanks = (net.nodes || []).filter((n) => n.type !== 'junction' && zoneOf(n.id) === z.zoneId);
      const tank = tanks.find((n) => n.isExisting === true) || tanks[0];
      const out = tank ? tanks.flatMap((t) => touching.get(t.id) || []).filter((l) => l.type === 'pipe').map((l) => byId.get(l.id)) : [];
      // A new tank as it stands in the design, when it is larger than the zone asks for; a smaller one is told, the need is priced.
      // A capacity the user has locked is built and priced as it is, and what is missing is told
      const built = z.isExistingEsr ? num(z.existingOhtKl) : 0, need = z.isExistingEsr ? built + num(z.extraOhtKl) : num(z.requiredOhtKl, num(z.ohtKl));
      const placedKl = tanks.reduce((s, t) => s + (t.isExisting === false ? Math.max(0, num(t.ohtCapKl)) : 0), 0);
      const mm = (p) => num(/\d+/.exec(p.size)[0]), lockedKl = Spatial.lockedKlOf(tanks);
      // The four pipes of the new tank, the same as on its drawing
      const fresh = tanks.find((t) => t.isExisting !== true), neededKl = lockedKl !== null ? built + lockedKl : Math.max(need, placedKl ? built + placedKl : 0);
      const tp = neededKl > built ? Intze.sizeTankPipes(neededKl - built, fresh ? flows.get(fresh.id) : null) : null;
      return {
        name: z.zoneId, people: num(z.pop), connections: num(z.hsc), demandKld: num(z.demandKld, num(z.demandMld) * 1000), neededKl,
        requiredKl: num(z.requiredOhtKl), placedKl, locked: lockedKl !== null, shortKl: lockedKl !== null ? Z.shortOfNeed(plan, z, built + lockedKl) : 0,
        existingKl: z.isExistingEsr ? num(z.existingOhtKl, num(z.ohtKl)) : 0, cwrKl: num(z.cwrKl), wells: num(z.totalTw), oldWells: num(z.existingTw),
        staging: num(tank && tank.stagingM, num(z.stagingM)), depth: num(tank && tank.maxLevel, 0) || Z.tankLevels(num(z.ohtKl)).full, ground: tank ? groundOf(tank) : num(z.siteGl), minGl: num(z.minGl), maxGl: num(z.maxGl),
        outlet: out.length ? out.reduce((a, p) => (mm(p) > mm(a) ? p : a)).size : null, outflow: out.reduce((s, p) => s + Math.abs(p.flow), 0),
        tankPipes: tp && { inlet: tp.inletMm, outlet: tp.outletMm, overflow: tp.overflowMm, washout: tp.scourMm }, press: press[z.zoneId] || null,
        dmas: (z.dmas || []).map((d) => ({ name: d.dmaId, people: num(d.pop), connections: num(d.hsc), inlet: byId.has(d.inletPipeId) ? byId.get(d.inletPipeId).size : null }))
      };
    });
    const wells = new Map((net.tubewells || []).map((t) => [t.id, t]));
    const mains = Z.currentRisingMains(net).filter((m) => num(m.lengthM) > 0).map((m) => {
      const w = wells.get(m.twId) || {};
      return {
        name: w.label || m.label || m.id, oz: names.has(m.zoneId) ? m.zoneId : largest, length: num(m.lengthM), lps: Math.max(5, num(w.dischargeLpm, 1500) / 60),
        ground: num(w.gl, null), size: sizeOf(Math.max(161, num(m.diameterMm, 200)), 'DI K-7').replace(' K9', ''), k9: /K-?\s*9/i.test(String(m.material || '')),
        v: num(m.velocityMs), head: num(m.tdhM), static: num(m.staticM), kw: num(m.pumpKw), surge: num(m.surgeHeadM), max: num(m.maxPressureHeadM), standby: w.role === 'standby', own: w.isAuto !== true
      };
    });
    // Rates of the project's own; those of the schedule are the workbook's
    const std = D.computeWaterDpr(null, null, null, {}, '').sor.pipeRates, given = sor.pipeRates || {}, pipeRates = {};
    [...new Set(pipes.map((p) => p.size).concat(mains.map((m) => m.size + (m.k9 ? ' K9' : ''))))].forEach((size) => {
      const d = /\d+/.exec(size)[0];
      if (num(given[d]) > 0 && num(given[d]) !== num(std[d])) pipeRates[size] = num(given[d]);
    });
    const base = need('State', '../../core/state.js').defaultSor();
    const unused = ['ohtRatePerKl', 'cwrRatePerKl', 'twUnitRate', 'excavRateM3', 'hscUnitRate', 'roadRestorePerM'].filter((k) => num(sor[k], base[k]) !== base[k]);
    return {
      name: st.projectName || 'Water supply', state,
      // Is the design good, not only up to date? And after a project is opened again its flows and pressures are not there yet
      failed: ((design && design.checks) || []).filter((c) => !c.pass).map((c) => ({ hi: (CHECK_NAMES[c.key] || [c.label])[0], en: (CHECK_NAMES[c.key] || [0, c.label])[1], val: String(c.val) })),
      // Above the limit on the highest pressure, but not so far that the design fails: told, and no draft
      high: ((design && design.checks) || []).filter((c) => c.pass && c.warn).map((c) => ({ val: String(c.val), junctions: num(c.high) }))[0] || null,
      noResults: Boolean(design && !design.results), pricedAs: [...other.values()].sort((a, b) => b.lengthM - a.lengthM).map((e) => Object.assign(e, { lengthM: Math.round(e.lengthM) })), scaleUnknown: Boolean(net.settings && net.settings.scaleUnknown),
      criteria: {
        lpcd: pf.lpcd, lossPct: pf.lossPct, floatingPct: pf.floatingPct, peak: num(cr.peakFactor, 2.5), perConnection: num(cr.personsPerConn, 6),
        minPressure: num(cr.minPressureM, 17), maxPressure: num(cr.maxPressureM, 28), roundKl: Math.max(25, num(cr.ohtCapacityRoundKl, 50)),
        fill: windowsOf(cr.ohtFillHours), standby: cr.useCustomStandbyTw ? (cr.standbyTwTable || []).map((r) => [num(r.maxWorking), num(r.standby)]) : null
      },
      people: people(st, pf), zones, pipes, mains, strayM: Math.round(strayM),
      prvs: (net.links || []).filter((l) => l.type === 'valve' && l.valveType === 'PRV').map((l) => ({ name: label(l), size: sizeOf(l.diameter), pipe: label(l), setting: num(l.setting) })),
      pumps: (net.links || []).filter((l) => l.type === 'pump').length,
      rates: { pipe: pipeRates, gst: num(sor.gstPct, 18) / 100, schedule: sor.schedule || null }, unused
    };
  }

  /** True for a job whose DPR says that it is a draft (water_dpr/adapt.py writes the reasons into the workbook). */
  const isDraft = (job) => job.state !== 'current' || job.scaleUnknown || job.failed.length > 0;

  return { build, missing, isDraft, sizeOf, pricedAs, windowsOf };
});
