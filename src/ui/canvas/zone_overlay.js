/**
 * WaterLite v3.1 — Zoning (OZ / DMA & Sewer Basin) Boundary Renderer, Hit-Tester & PravaahForge Rationale Tooltip
 * Draws thick OZ boundaries + tinted fills, dashed DMA boundaries, centroid badges, closed valve ⊗ markers,
 * and powers rich bilingual "Why this zone?" hover tooltips!
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.ZoneOverlay = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function S() { return root.WL.State.store; }
  function Sp() { return root.WL.Spatial; }
  function esc(s) { return Sp().escHtml(s); }

  // Normalize active zoning model across Water (OZ + DMAs) and Sewer (Selected Option Sub-zones)
  function getActiveZoningModel(st) {
    const z = st.zoning;
    if (!z) return null;
    if (st.module === 'sewer') {
      if (!Array.isArray(z.options)) return null;
      const opt = z.options.find((o) => o.id === (st.sewerSelectedOpt || z.recommendedId)) || z.options[0];
      if (!opt || !Array.isArray(opt.subzones)) return null;
      return {
        kind: 'sewer',
        option: opt,
        zones: opt.subzones,
        boundaryValves: []
      };
    }
    if (!Array.isArray(z.zones)) return null;
    return {
      kind: 'water',
      plan: z,
      zones: z.zones,
      boundaryValves: z.boundaryValves || []
    };
  }

  function hexToRgba(hex, alpha) {
    const h = String(hex || '#0284c7').replace('#', '');
    if (h.length !== 6) return `rgba(2, 132, 199, ${alpha})`;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  /**
   * Draw OZ & DMA (or Sewer Sub-zone) boundary polygons, labels & closed boundary valves ⊗
   */
  function drawZoneBoundaries(c, worldToScreen, st) {
    const model = getActiveZoningModel(st);
    if (!model) return;
    const isZonesView = st.viewMode === 'zones';
    const isDesignView = st.viewMode === 'design';
    // Show full rich fills/boundaries in Zones view; show subtle dashed outline in Design view
    if (!isZonesView && !isDesignView) return;

    const hovered = st.hoveredZone;
    const isDark = st.theme === 'dark';

    // 1. Operational Zone (or Sewer Sub-zone) outer boundary polygons
    for (let i = 0; i < model.zones.length; i++) {
      const z = model.zones[i];
      const hull = z.hull;
      if (!Array.isArray(hull) || hull.length < 3) continue;
      const isHov = hovered && hovered.zoneId === z.zoneId;

      c.save();
      c.beginPath();
      for (let k = 0; k < hull.length; k++) {
        const p = worldToScreen(hull[k].x, hull[k].y);
        if (k === 0) c.moveTo(p.x, p.y); else c.lineTo(p.x, p.y);
      }
      c.closePath();

      const fillAlpha = isZonesView ? (isHov ? 0.19 : 0.09) : (isHov ? 0.10 : 0.03);
      c.fillStyle = hexToRgba(z.color, fillAlpha);
      c.fill();

      c.strokeStyle = z.color || '#0284c7';
      c.lineWidth = isZonesView ? (isHov ? 4.2 : 3.0) : 1.6;
      if (!isZonesView) c.setLineDash([8, 6]);
      c.stroke();
      c.setLineDash([]);
      c.restore();

      // 2. DMA Sub-Boundary Polygons inside each Water OZ (dashed inner boundaries!)
      if (isZonesView && Array.isArray(z.dmas) && z.dmas.length > 0) {
        for (let d = 0; d < z.dmas.length; d++) {
          const dma = z.dmas[d];
          if (!Array.isArray(dma.hull) || dma.hull.length < 3) continue;
          const isDmaHov = hovered && hovered.dmaId === dma.dmaId;
          c.save();
          c.beginPath();
          for (let k = 0; k < dma.hull.length; k++) {
            const p = worldToScreen(dma.hull[k].x, dma.hull[k].y);
            if (k === 0) c.moveTo(p.x, p.y); else c.lineTo(p.x, p.y);
          }
          c.closePath();
          if (isDmaHov) {
            c.fillStyle = hexToRgba(z.color, 0.16);
            c.fill();
          }
          c.strokeStyle = z.color || '#0284c7';
          c.lineWidth = isDmaHov ? 2.6 : 1.6;
          c.setLineDash([5, 4]);
          c.stroke();
          c.setLineDash([]);

          // DMA Sub-Label Pill (when an OZ has multiple DMAs or hovered)
          if (dma.labelPt && (z.dmas.length > 1 || isDmaHov)) {
            const dp = worldToScreen(dma.labelPt.x, dma.labelPt.y);
            const shortDma = dma.dmaId.replace(`${z.zoneId}-`, '');
            c.font = 'bold 9.5px Segoe UI';
            const dw = c.measureText(shortDma).width + 10;
            c.fillStyle = isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.88)';
            c.strokeStyle = z.color;
            c.lineWidth = 1;
            c.beginPath();
            c.roundRect ? c.roundRect(dp.x - dw / 2, dp.y + 8, dw, 15, 4) : c.rect(dp.x - dw / 2, dp.y + 8, dw, 15);
            c.fill(); c.stroke();
            c.fillStyle = z.color;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(shortDma, dp.x, dp.y + 15.5);
          }
          c.restore();
        }
      }
    }

    // 3. Closed OZ / DMA Boundary Valve Markers (⊗) in Zones view
    if (isZonesView && model.boundaryValves.length) {
      const valves = model.boundaryValves;
      const maxDraw = Math.min(valves.length, 300);
      c.save();
      c.font = 'bold 11px Segoe UI';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let i = 0; i < maxDraw; i++) {
        const v = valves[i];
        const p = worldToScreen(v.x, v.y);
        c.beginPath();
        c.arc(p.x, p.y, 7, 0, Math.PI * 2);
        c.fillStyle = v.kind === 'OZ' ? '#dc2626' : '#d97706';
        c.fill();
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1.4;
        c.stroke();
        c.fillStyle = '#ffffff';
        c.fillText('×', p.x, p.y + 0.5);
      }
      c.restore();
    }

    // 4. Crisp Floating OZ / Sewer Zone Name + Capacity Badges at Centroids
    if (isZonesView) {
      for (let i = 0; i < model.zones.length; i++) {
        const z = model.zones[i];
        if (!z.labelPt) continue;
        const p = worldToScreen(z.labelPt.x, z.labelPt.y);
        const isHov = hovered && hovered.zoneId === z.zoneId;
        const txt = model.kind === 'water'
          ? `${z.zoneId} • ${z.ohtKl} KL (${z.dmas.length} DMA)`
          : `${z.zoneId} • ${z.outfallType} (${z.maxDepthM}m)`;

        c.save();
        c.font = isHov ? 'bold 11.5px Segoe UI' : 'bold 10.5px Segoe UI';
        const tw = c.measureText(txt).width + 16;
        const th = 20;
        c.fillStyle = isHov ? z.color : (isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)');
        c.strokeStyle = z.color;
        c.lineWidth = isHov ? 2.2 : 1.5;
        c.beginPath();
        if (c.roundRect) c.roundRect(p.x - tw / 2, p.y - th / 2, tw, th, 6);
        else c.rect(p.x - tw / 2, p.y - th / 2, tw, th);
        c.fill();
        c.stroke();

        c.fillStyle = isHov ? '#ffffff' : (isDark ? '#f8fafc' : z.color);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(txt, p.x, p.y + 0.5);
        c.restore();
      }
    }
  }

  /**
   * Hit-test cursor world coordinates (wx, wy) against closed valves, DMAs, and OZ boundaries
   */
  function hitTestZoneHover(wx, wy, zoom, st) {
    const model = getActiveZoningModel(st);
    if (!model) return null;
    if (st.viewMode !== 'zones' && st.viewMode !== 'design') return null;

    // 1. Check boundary valves first (tight 12px screen radius)
    if (st.viewMode === 'zones' && model.boundaryValves.length) {
      const tol = 12 / Math.max(0.002, zoom || 1);
      for (let i = 0; i < model.boundaryValves.length; i++) {
        const v = model.boundaryValves[i];
        if (Math.hypot(v.x - wx, v.y - wy) <= tol) {
          return { kind: 'valve', valve: v, zoneId: null, dmaId: null };
        }
      }
    }

    // 2. Check DMA hulls first (for most specific sub-zone + parent OZ info!)
    if (model.kind === 'water' && st.viewMode === 'zones') {
      for (let i = 0; i < model.zones.length; i++) {
        const z = model.zones[i];
        const dmas = z.dmas || [];
        for (let d = 0; d < dmas.length; d++) {
          const dma = dmas[d];
          if (Array.isArray(dma.hull) && dma.hull.length >= 3 && Sp().pointInPolygon(wx, wy, dma.hull)) {
            return { kind: 'water_zone', zone: z, dma, zoneId: z.zoneId, dmaId: dma.dmaId };
          }
        }
      }
    }

    // 3. Check OZ / Sewer Sub-zone outer hulls
    for (let i = 0; i < model.zones.length; i++) {
      const z = model.zones[i];
      if (Array.isArray(z.hull) && z.hull.length >= 3 && Sp().pointInPolygon(wx, wy, z.hull)) {
        return { kind: model.kind === 'sewer' ? 'sewer_zone' : 'water_zone', zone: z, dma: null, zoneId: z.zoneId, dmaId: null };
      }
    }

    return null;
  }

  /**
   * Build PravaahForge-style rich bilingual HTML tooltip explaining WHY a Zone / DMA was created
   */
  function buildTooltipHtml(hit, lang) {
    if (!hit) return '';
    const isHi = lang === 'hi';

    if (hit.kind === 'valve') {
      const v = hit.valve;
      return `
        <div class="zt-head"><span class="zt-dot" style="background:${v.kind === 'OZ' ? '#dc2626' : '#d97706'}"></span><b>⊗ ${esc(v.label)}</b> <span class="zt-pill">${v.kind} Boundary Valve</span></div>
        <div class="zt-why">${isHi
          ? `<b>बंद सीमा वाल्व (Closed Sluice Valve):</b> ${esc(v.fromLabel)} और ${esc(v.toLabel)} को हाइड्रॉलिक रूप से अलग रखने हेतु बंद पाइप।`
          : `<b>Closed Boundary Valve:</b> Separates ${esc(v.fromLabel)} and ${esc(v.toLabel)} hydraulically (CPHEEO OZ/DMA isolation).`}</div>`;
    }

    if (hit.kind === 'sewer_zone') {
      const z = hit.zone;
      const whyTxt = z.why ? (isHi ? z.why.hi : z.why.en) : '';
      return `
        <div class="zt-head"><span class="zt-dot" style="background:${z.color}"></span><b>${esc(z.zoneId)}</b> <span class="zt-pill">${esc(z.outfallType)}</span></div>
        <div class="zt-why"><b>${isHi ? 'यह ज़ोन क्यों बना:' : 'Why this zone:'}</b> ${esc(whyTxt)}</div>
        <div class="zt-grid">
          <div><span>${isHi ? 'आउटफ़ॉल' : 'Outfall'}</span><b>${esc(z.outfallNode)}</b></div>
          <div><span>${isHi ? 'मैनहोल' : 'Manholes'}</span><b>${z.manholes}</b></div>
          <div><span>${isHi ? 'पीक प्रवाह' : 'Peak Q'}</span><b>${z.flowLps} L/s</b></div>
          <div><span>${isHi ? 'अधिकतम गहराई' : 'Max Depth'}</span><b>${z.maxDepthM} m</b></div>
        </div>`;
    }

    // Water OZ + optional DMA
    const z = hit.zone;
    const dma = hit.dma;
    const whyTxt = z.why ? (isHi ? z.why.hi : z.why.en) : '';
    const dmaWhy = dma ? (isHi ? dma.whyHi : dma.whyEn) : '';
    const warnHtml = (z.warnings && z.warnings.length)
      ? `<div class="zt-warn">⚠ ${z.warnings.map(esc).join(' • ')}</div>` : '';

    return `
      <div class="zt-head">
        <span class="zt-dot" style="background:${z.color}"></span>
        <b>${esc(z.zoneId)}</b>
        ${dma ? `<span class="zt-pill">${esc(dma.dmaId)}</span>` : `<span class="zt-pill">${z.dmas.length} DMA</span>`}
        ${z.areaHa ? `<span class="zt-meta">${z.areaHa} ha</span>` : ''}
      </div>
      <div class="zt-why"><b>${isHi ? 'यह ज़ोन क्यों बना:' : 'Why this zone:'}</b> ${esc(whyTxt)}</div>
      ${dmaWhy ? `<div class="zt-dma-why"><b>${esc(dma.dmaId)}:</b> ${esc(dmaWhy)}</div>` : ''}
      <div class="zt-grid">
        <div><span>${isHi ? 'आबादी' : 'Population'}</span><b>${(z.pop || 0).toLocaleString()}</b></div>
        <div><span>HSC</span><b>${(z.hsc || 0).toLocaleString()}</b></div>
        <div><span>${isHi ? 'माँग' : 'Demand'}</span><b>${z.demandMld} MLD</b></div>
        <div><span>OHT</span><b>${z.ohtKl} KL @${z.stagingM}m</b></div>
        <div><span>CWR</span><b>${z.cwrKl ? z.cwrKl + ' KL' : '—'}</b></div>
        <div><span>${isHi ? 'नलकूप (TW)' : 'Tubewells'}</span><b>${z.workingTw}W + ${z.standbyTw}S</b></div>
        <div><span>GL Range</span><b>${z.minGl}–${z.maxGl}m</b></div>
        <div><span>ΔGL</span><b>${z.glSpread} m</b></div>
      </div>
      ${warnHtml}`;
  }

  return {
    getActiveZoningModel,
    drawZoneBoundaries,
    hitTestZoneHover,
    buildTooltipHtml
  };
});
