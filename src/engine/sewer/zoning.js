/**
 * WaterLite v3.0 — Gravity Sewer Terrain Watershed Zoning & Multi-Option Cost Comparator
 * Mirrors PravaahForge Sewer Tab 4: compares CURRENT vs Terrain-based PS sub-zone options
 * by Zones, Sub-zones, Depth-Triggered PS count, Max Depth, Pipe Cost & Total Capex+O&M Cost.
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const ZoneGeom = (root.WL && root.WL.ZoneGeom) || (typeof require === 'function' ? require('../common/zone_geom.js') : null);
  const api = factory(Spatial, ZoneGeom);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerZoning = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (Spatial, ZoneGeom) {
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
      const hull = Spatial && Spatial.computePaddedHull ? Spatial.computePaddedHull(slice, 18) : [];
      const labelPt = Spatial && Spatial.polygonCentroid ? Spatial.polygonCentroid(hull) : { x: lowMh.x, y: lowMh.y };
      const areaHa = Spatial && Spatial.polygonArea ? Number(Math.max(0.1, Spatial.polygonArea(hull) / 10000).toFixed(2)) : 0;
      const whyHi = needsPs
        ? `ग्रैविटी सीवर की गहराई अधिकतम सीमा (${maxDepthM.toFixed(1)} m) से अधिक जा रही थी — इसलिए ${lowMh.label} पर Pumping Station (SPS) के साथ अलग सब-ज़ोन बनाया गया (संशोधित गहराई ${estDepth.toFixed(2)} m)`
        : `ज़मीन की प्राकृतिक ढलान के अनुसार सीधे ${stp.label} (STP) तक ग्रैविटी प्रवाह — अधिकतम गहराई ${estDepth.toFixed(2)} m ≤ ${maxDepthM.toFixed(1)} m`;
      const whyEn = needsPs
        ? `Gravity depth exceeded max limit (${maxDepthM.toFixed(1)} m) — separated into a Pumping Station (SPS) sub-zone at ${lowMh.label} (controlled depth ${estDepth.toFixed(2)} m)`
        : `Drains by natural ground slope directly to ${stp.label} (STP) by gravity — max depth ${estDepth.toFixed(2)} m ≤ ${maxDepthM.toFixed(1)} m`;
      subzones.push({
        zoneId: zId,
        color: col,
        outfallType: needsPs ? 'PS (Lift/SPS)' : 'STP (Gravity)',
        outfallNode: needsPs ? lowMh.label : stp.label,
        manholes: slice.length,
        flowLps: Number(subQ.toFixed(2)),
        maxDepthM: Number(estDepth.toFixed(2)),
        minGl: Number(num(lowMh.elevation, 100).toFixed(2)),
        maxGl: Number(num(highMh.elevation, 100).toFixed(2)),
        areaHa,
        rings: hull.length >= 3 ? [hull] : [],
        hull,
        labelPt,
        why: { hi: whyHi, en: whyEn, tags: [needsPs ? 'Depth-Trigger SPS' : 'Gravity Basin'] }
      });
    }

    // Upgrade Sewer sub-zone boundaries to PravaahForge non-overlapping planar rings!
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
