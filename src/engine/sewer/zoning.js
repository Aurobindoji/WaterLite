/**
 * WaterLite v3.0 — Gravity Sewer Terrain Watershed Zoning & Multi-Option Cost Comparator
 * Mirrors PravaahForge Sewer Tab 4: compares CURRENT vs Terrain-based PS sub-zone options
 * by Zones, Sub-zones, Depth-Triggered PS count, Max Depth, Pipe Cost & Total Capex+O&M Cost.
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const api = factory(Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerZoning = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial) {
  'use strict';

  const num = Spatial ? Spatial.num : (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);
  const PALETTE = ['#0284c7', '#16a34a', '#ea580c', '#9333ea', '#0d9488', '#dc2626', '#ca8a04', '#4f46e5'];

  function evaluateOption(network, criteria, optId, label, maxDepthM, targetBasins, sor) {
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const mhs = nodes.filter((n) => n.type === 'junction');
    const outfalls = nodes.filter((n) => n.type !== 'junction');
    if (!mhs.length) return null;

    const stp = outfalls[0] || mhs.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];
    const totalLenM = links.reduce((s, l) => s + Math.max(1, num(l.length, 40)), 0);
    const totalLps = mhs.reduce((s, m) => s + Math.max(0.05, num(m.demand, 0.5)), 0);

    // Terrain steepest-descent grouping into targetBasins sub-zones
    const sorted = mhs.slice().sort((a, b) => a.x - b.x);
    const k = Math.max(1, Math.min(targetBasins, Math.max(1, Math.floor(mhs.length / 2))));
    const subzones = [];
    const nodeZone = {};
    let psAdded = 0;
    let maxEstDepth = num(criteria.startDepthM, 0.7) + 0.8;

    for (let i = 0; i < k; i++) {
      const i0 = Math.floor((i / k) * sorted.length);
      const i1 = Math.floor(((i + 1) / k) * sorted.length);
      const slice = sorted.slice(i0, Math.max(i0 + 1, i1));
      const zId = `SZ-${i + 1}`;
      const col = PALETTE[i % PALETTE.length];
      slice.forEach((n) => { nodeZone[n.id] = { zoneId: zId, color: col }; });

      const lowMh = slice.slice().sort((a, b) => num(a.elevation, 100) - num(b.elevation, 100))[0];
      const highMh = slice.slice().sort((a, b) => num(b.elevation, 100) - num(a.elevation, 100))[0];
      const subLen = totalLenM / k;
      const naturalSlopeDrop = Math.max(0, num(highMh.elevation, 100) - num(lowMh.elevation, 100));
      const reqDrop = subLen * 0.0045; // avg 1:220 gravity slope
      let estDepth = num(criteria.startDepthM, 0.7) + Math.max(0.6, reqDrop - naturalSlopeDrop * 0.5);
      const needsPs = (i > 0 && criteria.zoningMode !== 'fixed') || (estDepth > maxDepthM && criteria.zoningMode !== 'fixed');
      if (needsPs) {
        psAdded++;
        estDepth = Math.min(maxDepthM - 0.6, Math.max(2.6, estDepth * 0.65));
      }
      if (estDepth > maxEstDepth) maxEstDepth = estDepth;
      const subQ = slice.reduce((s, m) => s + Math.max(0.05, num(m.demand, 0.5)), 0);
      subzones.push({
        zoneId: zId,
        color: col,
        outfallType: needsPs ? 'PS (Lift/SPS)' : 'STP (Gravity)',
        outfallNode: needsPs ? lowMh.label : stp.label,
        manholes: slice.length,
        flowLps: Number(subQ.toFixed(2)),
        maxDepthM: Number(estDepth.toFixed(2))
      });
    }

    const avgPipeRate = 2450 + Math.max(0, maxEstDepth - 2.5) * 420; // deeper sewer costs more excavation/shoring
    const pipeCostInr = totalLenM * avgPipeRate;
    const psCapexInr = psAdded * num(sor && sor.spsUnitRate, 4200000);
    const psOm15yrInr = psAdded * 1850000; // 15-yr NPV power & O&M
    const totalCostInr = pipeCostInr + psCapexInr + psOm15yrInr;

    return {
      id: optId,
      label,
      zones: k,
      subZones: subzones.length,
      psCount: psAdded,
      maxDepthM: Number(maxEstDepth.toFixed(2)),
      pipeCostLakhs: Number((pipeCostInr / 1e5).toFixed(2)),
      totalCostLakhs: Number((totalCostInr / 1e5).toFixed(2)),
      totalLps: Number(totalLps.toFixed(2)),
      subzones,
      nodeZone
    };
  }

  function compareSewerZoningOptions(network, criteria, sor) {
    const cr = criteria || {};
    const maxD = Math.max(3.5, num(cr.maxDepthM, 7.5));
    const maxZ = Math.max(1, Math.min(8, Math.round(num(cr.maxTerrainZones, 4))));
    const candidates = [
      evaluateOption(network, Object.assign({}, cr, { zoningMode: 'fixed' }), 'CURRENT', 'CURRENT (Gravity Only)', maxD, 1, sor)
    ];
    if (cr.zoningMode !== 'fixed') {
      for (let z = 1; z <= Math.min(maxZ, 4); z++) {
        const opt = evaluateOption(network, cr, `T${z}`, `T${z} (${z} Terrain Basin${z > 1 ? 's' : ''})`, Math.max(3.5, maxD - (z - 1) * 1.1), z, sor);
        if (opt) candidates.push(opt);
      }
    }
    const valid = candidates.filter(Boolean).sort((a, b) => a.totalCostLakhs - b.totalCostLakhs);
    return { ok: valid.length > 0, options: valid, recommendedId: valid[0] ? valid[0].id : 'CURRENT' };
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
    applySewerZoneOption
  };
});
