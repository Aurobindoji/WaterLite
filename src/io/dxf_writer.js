/**
 * WaterLite v3.0 — Production AutoCAD DXF Writer (Water Plan/Zoning/Design, Sewer Plan & Multi-Trunk L-Section + SVG)
 * Zero-dependency AC1009/R12 DXF with size-colored layers, OZ/DMA boundaries & collision-avoiding pipe labels.
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../core/spatial.js') : null);
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('../core/geo.js') : null);
  const api = factory(Spatial, Geo);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.DxfWriter = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial, Geo) {
  'use strict';

  const num = Spatial ? Spatial.num : (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);
  const fmt = Spatial ? Spatial.fmt : (v, d = 2) => Number(v || 0).toFixed(d);

  function asciiOnly(str) {
    return String(str == null ? '' : str)
      .replace(/Ø/g, 'D')
      .replace(/•/g, '|')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function dxfHeader(layers, insUnits) {
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009'];
    if (insUnits != null) out.push('9', '$INSUNITS', '70', String(insUnits));
    out.push('0', 'ENDSEC');
    out.push('0', 'SECTION', '2', 'TABLES');
    out.push('0', 'TABLE', '2', 'LTYPE', '70', '2');
    out.push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0');
    out.push('0', 'LTYPE', '2', 'DASHED', '70', '0', '3', 'Dashed __ __ __', '72', '65', '73', '2', '40', '12.0', '49', '8.0', '49', '-4.0');
    out.push('0', 'ENDTAB');
    out.push('0', 'TABLE', '2', 'LAYER', '70', String(layers.length));
    layers.forEach(([name, aci, ltype]) => {
      out.push('0', 'LAYER', '2', name, '70', '0', '62', String(aci), '6', ltype || 'CONTINUOUS');
    });
    out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
    return out;
  }

  function dxfLine(out, layer, x1, y1, x2, y2, aci) {
    out.push('0', 'LINE', '8', layer);
    if (aci != null) out.push('62', String(aci));
    out.push('10', x1.toFixed(3), '20', y1.toFixed(3), '30', '0.0', '11', x2.toFixed(3), '21', y2.toFixed(3), '31', '0.0');
  }

  function dxfClosedPoly(out, layer, pts, aci, ltype) {
    if (!Array.isArray(pts) || pts.length < 3) return;
    out.push('0', 'POLYLINE', '8', layer, '66', '1', '70', '1');
    if (aci != null) out.push('62', String(aci));
    if (ltype) out.push('6', ltype);
    out.push('10', '0.0', '20', '0.0', '30', '0.0');
    for (let i = 0; i < pts.length; i++) {
      out.push('0', 'VERTEX', '8', layer, '10', pts[i].x.toFixed(3), '20', pts[i].y.toFixed(3), '30', '0.0');
    }
    out.push('0', 'SEQEND', '8', layer);
  }

  function dxfCircle(out, layer, cx, cy, r, aci) {
    out.push('0', 'CIRCLE', '8', layer);
    if (aci != null) out.push('62', String(aci));
    out.push('10', cx.toFixed(3), '20', cy.toFixed(3), '30', '0.0', '40', r.toFixed(3));
  }

  function dxfText(out, layer, x, y, h, txt, rot = 0, aci) {
    out.push('0', 'TEXT', '8', layer);
    if (aci != null) out.push('62', String(aci));
    out.push('10', x.toFixed(3), '20', y.toFixed(3), '30', '0.0', '40', h.toFixed(3), '1', asciiOnly(txt));
    if (rot) out.push('50', rot.toFixed(1));
  }

  function resolveZoningList(zoning, sewerSelectedOpt) {
    if (!zoning) return { zones: [], valves: [], isSewerZones: false };
    if (Array.isArray(zoning.zones)) {
      return { zones: zoning.zones, valves: zoning.boundaryValves || [], isSewerZones: false };
    }
    if (Array.isArray(zoning.subzones)) {
      return { zones: zoning.subzones, valves: [], isSewerZones: true };
    }
    if (Array.isArray(zoning.options) && zoning.options.length) {
      const opt = zoning.options.find((x) => x.id === (sewerSelectedOpt || zoning.recommendedId)) || zoning.options[0];
      return { zones: (opt && opt.subzones) || [], valves: [], isSewerZones: true };
    }
    return { zones: [], valves: [], isSewerZones: false };
  }

  function dxfEnd(out) {
    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n');
  }

  function sizeLayer(dia, mat, isSewer) {
    const m = String(mat || (isSewer ? 'RCC' : (dia <= 160 ? 'HDPE' : 'DI'))).replace(/[^A-Z0-9]+/gi, '_').toUpperCase();
    const pref = isSewer ? 'S_CONDUIT' : 'W_PIPE';
    const aci = dia <= 110 ? 4 : dia <= 160 ? 3 : dia <= 250 ? 2 : dia <= 350 ? 1 : 6;
    return { name: `${pref}_${m}_${Math.round(dia || 110)}`, aci };
  }

  /**
   * Production Plan / Zoning / Design DXF (Water or Sewer) with:
   * - Size-colored pipe layers
   * - OZ/DMA polygons & Barriers
   * - Collision-avoiding pipe labels with leader lines
   */
  function exportPlanDXF(network, results, opts) {
    const o = opts || {};
    const isSewer = Boolean(o.isSewer);
    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    const layerMap = new Map([
      ['WL_NODES', [3, 'CONTINUOUS']], ['WL_SOURCES', [5, 'CONTINUOUS']], ['WL_VALVES', [6, 'CONTINUOUS']],
      ['WL_LABELS', [7, 'CONTINUOUS']], ['WL_ZONES', [4, 'CONTINUOUS']], ['WL_OZ_BOUNDARY', [4, 'CONTINUOUS']],
      ['WL_DMA_BOUNDARY', [3, 'DASHED']], ['WL_ZONE_LABELS', [2, 'CONTINUOUS']], ['WL_ZONE_VALVES', [1, 'CONTINUOUS']],
      ['WL_BARRIERS', [1, 'CONTINUOUS']], ['WL_LEADERS', [8, 'CONTINUOUS']],
      ['WL_TUBEWELLS', [6, 'CONTINUOUS']], ['WL_RISING_MAIN', [6, 'DASHED']]
    ]);
    links.forEach((l) => {
      if (l.type === 'pipe') {
        const sl = sizeLayer(l.diameter, l.material, isSewer);
        layerMap.set(sl.name, [sl.aci, 'CONTINUOUS']);
      }
    });

    const geo = (network && network.georef && network.georef.enabled) ? network.georef : null;
    const useUtm = Boolean(Geo && geo && (o.georefUtm || geo.locked));
    const utmZone = useUtm ? (geo.zone || 44) : 44;
    const utmHemi = useUtm ? (geo.hemi || 'N') : 'N';
    const toXY = (x, y) => {
      if (useUtm) {
        const gp = Geo.canvasToGeo(x, y, geo);
        if (gp) {
          const u = Geo.latLngToUtm(gp.lat, gp.lng, utmZone);
          return { x: u.easting, y: u.northing };
        }
      }
      return { x, y: -y };
    };

    const layerRows = Array.from(layerMap.entries()).map(([name, val]) => [name, val[0], val[1]]);
    const out = dxfHeader(layerRows, useUtm ? 6 : null);
    const placedBoxes = [];

    const overlaps = (x, y, w, h) => placedBoxes.some((b) => Math.abs(b.x - x) < (b.w + w) * 0.5 && Math.abs(b.y - y) < (b.h + h) * 0.5);

    // 1. Pipes / Conduits with collision-avoiding labels
    links.forEach((l) => {
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
      const sl = l.type === 'pipe' ? sizeLayer(l.diameter, l.material, isSewer) : { name: 'WL_VALVES', aci: 6 };
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = toXY(pts[i].x, pts[i].y), p2 = toXY(pts[i + 1].x, pts[i + 1].y);
        dxfLine(out, sl.name, p1.x, p1.y, p2.x, p2.y, sl.aci);
      }
      const mid = pts[Math.floor(pts.length / 2)];
      const prev = pts[Math.max(0, Math.floor(pts.length / 2) - 1)];
      const m1 = toXY(mid.x, mid.y), m0 = toXY(prev.x, prev.y);
      const mx = (m1.x + m0.x) * 0.5, my = (m1.y + m0.y) * 0.5;
      const lr = results && results.linkResults ? results.linkResults[l.id] : null;
      const lbl = l.type === 'pipe'
        ? `${l.label} D${l.diameter} L${Math.round(l.length || 0)}${lr && lr.velocity != null ? ` V${fmt(lr.velocity, 1)}` : ''}`
        : `${l.label} (${l.valveType || l.type})`;
      let lx = mx, ly = my + 3.5;
      if (overlaps(lx, ly, 26, 4.5)) {
        ly += 8;
        lx += 6;
        dxfLine(out, 'WL_LEADERS', mx, my, lx, ly, 8);
      }
      placedBoxes.push({ x: lx, y: ly, w: 26, h: 4.5 });
      dxfText(out, 'WL_LABELS', lx, ly, 2.4, lbl, 0, 7);
    });

    // 2. Nodes (Junctions/Manholes + OHT/Reservoirs/STP)
    let minOutX = Infinity, minOutY = Infinity;
    nodes.forEach((n) => {
      const pOut = toXY(n.x, n.y);
      const nx = pOut.x, ny = pOut.y;
      if (nx < minOutX) minOutX = nx;
      if (ny < minOutY) minOutY = ny;
      const nr = results && results.nodeResults ? results.nodeResults[n.id] : null;
      if (n.type === 'junction') {
        dxfCircle(out, 'WL_NODES', nx, ny, 2.2, 3);
        const info = isSewer
          ? `${n.label} GL:${fmt(n.elevation, 2)} IL:${fmt(n.il ?? (n.elevation - 1.2), 2)}`
          : `${n.label} GL:${fmt(n.elevation, 1)}${nr && nr.pressure != null ? ` P:${fmt(nr.pressure, 1)}m` : ''}`;
        dxfText(out, 'WL_LABELS', nx + 3, ny + 2, 2.2, info, 0, 7);
      } else {
        dxfCircle(out, 'WL_SOURCES', nx, ny, 5.5, 5);
        dxfCircle(out, 'WL_SOURCES', nx, ny, 3.2, 5);
        dxfText(out, 'WL_SOURCES', nx + 6.5, ny + 2, 3.2, `${n.label} (${n.ohtCapKl ? n.ohtCapKl + ' KL' : n.type.toUpperCase()})`, 0, 5);
      }
    });

    // 2B. Tubewells & Rising Mains (WL_TUBEWELLS / WL_RISING_MAIN)
    (network.risingMains || []).forEach((rm) => {
      const pts = rm.points || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = toXY(pts[i].x, pts[i].y), p2 = toXY(pts[i + 1].x, pts[i + 1].y);
        dxfLine(out, 'WL_RISING_MAIN', p1.x, p1.y, p2.x, p2.y, 6);
      }
      if (pts.length >= 2) {
        const mp = toXY(pts[Math.floor(pts.length / 2)].x, pts[Math.floor(pts.length / 2)].y);
        dxfText(out, 'WL_RISING_MAIN', mp.x + 2, mp.y + 2, 2.2, `RM D${rm.diameterMm || 200} ${rm.material || 'DI'} (${rm.lengthM || 0}m)`, 0, 6);
      }
    });
    (network.tubewells || []).forEach((tw) => {
      const tp = toXY(tw.x, tw.y);
      dxfCircle(out, 'WL_TUBEWELLS', tp.x, tp.y, 3.8, 6);
      dxfCircle(out, 'WL_TUBEWELLS', tp.x, tp.y, 1.8, 6);
      dxfText(out, 'WL_TUBEWELLS', tp.x + 4.5, tp.y + 1.5, 2.5, `${tw.label} (${tw.dischargeLpm || 1500} LPM)`, 0, 6);
    });

    // 3. Auto-Generated OZ / DMA / Sewer Sub-Zone Boundaries, Labels & Closed Boundary Valves
    const zInfo = resolveZoningList(o.zoning, o.sewerSelectedOpt);
    const zAciPalette = [4, 3, 30, 6, 5, 1, 2, 140];
    zInfo.zones.forEach((z, idx) => {
      const aci = zAciPalette[idx % zAciPalette.length];
      const rings = (Array.isArray(z.rings) && z.rings.length) ? z.rings : (Array.isArray(z.hull) && z.hull.length >= 3 ? [z.hull] : []);
      rings.forEach((ring) => {
        const mapped = ring.map((p) => toXY(p.x, p.y));
        dxfClosedPoly(out, 'WL_OZ_BOUNDARY', mapped, aci, 'CONTINUOUS');
      });
      if (z.labelPt) {
        const lp = toXY(z.labelPt.x, z.labelPt.y);
        const zLbl = zInfo.isSewerZones
          ? `${z.zoneId} | ${z.outfallType || 'Basin'} | MaxD ${z.maxDepthM || 0}m`
          : `${z.zoneId} | ${z.ohtKl || 0} KL @${z.stagingM || 18}m | Pop ${z.pop || 0}`;
        let lx = lp.x, ly = lp.y + 15;
        if (overlaps(lx, ly, 48, 7)) ly += 12;
        placedBoxes.push({ x: lx, y: ly, w: 48, h: 7 });
        dxfText(out, 'WL_ZONE_LABELS', lx, ly, 4.2, zLbl, 0, aci);
      }
      if (Array.isArray(z.dmas) && z.dmas.length > 1) {
        z.dmas.forEach((dma) => {
          const dRings = (Array.isArray(dma.rings) && dma.rings.length) ? dma.rings : (Array.isArray(dma.hull) && dma.hull.length >= 3 ? [dma.hull] : []);
          dRings.forEach((ring) => {
            const mapped = ring.map((p) => toXY(p.x, p.y));
            dxfClosedPoly(out, 'WL_DMA_BOUNDARY', mapped, aci, 'DASHED');
          });
          if (dma.labelPt) {
            const dp = toXY(dma.labelPt.x, dma.labelPt.y);
            let dx = dp.x, dy = dp.y - 11;
            if (overlaps(dx, dy, 34, 5.5)) dy -= 9;
            placedBoxes.push({ x: dx, y: dy, w: 34, h: 5.5 });
            dxfText(out, 'WL_ZONE_LABELS', dx, dy, 3.0, `${dma.dmaId} (${dma.hsc || 0} HSC)`, 0, aci);
          }
        });
      }
    });
    zInfo.valves.forEach((v) => {
      const vp = toXY(v.x, v.y);
      const r = 3.2;
      const vAci = v.kind === 'OZ' ? 1 : 30;
      dxfCircle(out, 'WL_ZONE_VALVES', vp.x, vp.y, r, vAci);
      dxfLine(out, 'WL_ZONE_VALVES', vp.x - r * 0.7, vp.y - r * 0.7, vp.x + r * 0.7, vp.y + r * 0.7, vAci);
      dxfLine(out, 'WL_ZONE_VALVES', vp.x - r * 0.7, vp.y + r * 0.7, vp.x + r * 0.7, vp.y - r * 0.7, vAci);
    });

    // 4. Manual Zone Loops & Barriers
    (network.zonePolys || []).forEach((zp) => {
      const pts = zp.points || [];
      if (pts.length >= 3) {
        dxfClosedPoly(out, 'WL_ZONES', pts.map((p) => toXY(p.x, p.y)), 4, 'CONTINUOUS');
      }
    });
    (network.barriers || []).forEach((br) => {
      const pts = br.points || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = toXY(pts[i].x, pts[i].y), p2 = toXY(pts[i + 1].x, pts[i + 1].y);
        dxfLine(out, 'WL_BARRIERS', p1.x, p1.y, p2.x, p2.y, 1);
      }
    });

    if (useUtm && Number.isFinite(minOutX)) {
      dxfText(out, 'WL_LABELS', minOutX, minOutY - 12, 3.2, `CRS: WGS84 / UTM ZONE ${utmZone}${utmHemi} (METERS - GEOREFERENCED BY WATERLITE)`, 0, 4);
    }

    return dxfEnd(out);
  }

  /**
   * Extract Trunk Longitudinal Profile (Water Trunk+HGL or Gravity Sewer GL/IL/Depth/Slope/dD)
   */
  function extractTrunkProfile(network, results, opts) {
    const o = opts || {};
    const isSewer = Boolean(o.isSewer);
    const vExag = Math.max(1, num(o.vExag, 10));
    const nodes = network.nodes || [];
    const links = (network.links || []).filter((l) => l.status !== 'closed');
    if (nodes.length < 2 || !links.length) return { ok: false, error: 'Network needs at least 2 connected nodes.' };

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    links.forEach((l) => {
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, link: l });
        adj.get(l.to).push({ to: l.from, link: l });
      }
    });

    // Pick start node
    let startId = o.startNodeId;
    if (!startId || !nodeMap.has(startId)) {
      if (isSewer) {
        const sorted = nodes.filter((n) => n.type === 'junction').sort((a, b) => num(b.elevation, 0) - num(a.elevation, 0));
        startId = sorted[0] ? sorted[0].id : nodes[0].id;
      } else {
        const src = nodes.find((n) => n.type !== 'junction');
        startId = src ? src.id : nodes[0].id;
      }
    }

    // BFS longest path (or shortest to chosen endId)
    let pathNodes = [];
    let pathLinks = [];
    if (o.endNodeId && nodeMap.has(o.endNodeId) && Spatial && Spatial.dijkstraPath) {
      const dp = Spatial.dijkstraPath(nodes, links, startId, o.endNodeId);
      if (dp) {
        pathNodes = dp.nodeIds.map((id) => nodeMap.get(id));
        const lm = new Map(links.map((l) => [l.id, l]));
        pathLinks = dp.linkIds.map((id) => lm.get(id));
      }
    }

    if (pathNodes.length < 2) {
      const dist = new Map([[startId, 0]]);
      const prev = new Map();
      const q = [startId];
      let farId = startId, farD = 0;
      while (q.length) {
        const u = q.shift();
        const du = dist.get(u);
        if (du > farD) { farD = du; farId = u; }
        (adj.get(u) || []).forEach((e) => {
          if (!dist.has(e.to)) {
            dist.set(e.to, du + Math.max(1, num(e.link.length, 50)));
            prev.set(e.to, { from: u, link: e.link });
            q.push(e.to);
          }
        });
      }
      let c = farId;
      while (c !== undefined) {
        pathNodes.push(nodeMap.get(c));
        const p = prev.get(c);
        if (!p) break;
        pathLinks.push(p.link);
        c = p.from;
      }
      pathNodes.reverse();
      pathLinks.reverse();
    }

    if (pathNodes.length < 2) return { ok: false, error: 'No connected path found.' };

    let ch = 0;
    const stations = [];
    const segments = [];
    for (let i = 0; i < pathNodes.length; i++) {
      const n = pathNodes[i];
      const nr = results && results.nodeResults ? results.nodeResults[n.id] : null;
      const gl = num(n.elevation, 100);
      const il = n.il != null ? num(n.il, gl - 1.2) : (gl - (isSewer ? 1.2 + i * 0.25 : 1.1));
      const depth = Math.max(0.5, gl - il);
      const hgl = !isSewer && nr && Number.isFinite(nr.head) ? nr.head : null;
      const pressure = !isSewer && nr && Number.isFinite(nr.pressure) ? nr.pressure : null;
      if (i > 0) {
        const l = pathLinks[i - 1];
        const len = Math.max(1, num(l.length, 50));
        ch += len;
        const lr = results && results.linkResults ? results.linkResults[l.id] : null;
        const prevSt = stations[i - 1];
        const slope = Math.abs(prevSt.il - il) / len;
        const slopeRatio = slope > 1e-5 ? `1:${Math.round(1 / slope)}` : 'Flat';
        segments.push({
          id: l.id, label: l.label, length: len, diameter: l.diameter || 200,
          material: l.material || (isSewer ? 'RCC NP3' : 'DI'),
          slopeRatio,
          velocity: lr && Number.isFinite(lr.velocity) ? lr.velocity : null,
          depthRatio: lr && Number.isFinite(lr.depthRatio) ? lr.depthRatio : null
        });
      }
      stations.push({ id: n.id, label: n.label, chainage: ch, gl, il, depth, hgl, pressure });
    }

    const allZ = stations.flatMap((s) => [s.gl, s.il, ...(s.hgl != null ? [s.hgl] : [])]);
    const minZ = Math.min(...allZ);
    const maxZ = Math.max(...allZ);
    const datum = Math.floor((minZ - 2) / 5) * 5;
    const maxDepth = Math.max(...stations.map((s) => s.depth));

    return {
      ok: true,
      isSewer,
      vExag,
      datum,
      minZ,
      maxZ,
      maxDepth,
      totalLengthM: Number(ch.toFixed(1)),
      stationCount: stations.length,
      stations,
      segments
    };
  }

  function buildLSectionSVG(prof) {
    if (!prof || !prof.ok) return '';
    const W = 740, H = 250, pL = 56, pR = 24, pT = 18, pB = 46;
    const plotW = W - pL - pR, plotH = H - pT - pB;
    const maxCh = Math.max(1, prof.totalLengthM);
    const minZ = prof.datum, maxZ = Math.max(prof.maxZ + 2, minZ + 5);
    const sx = (c) => pL + (c / maxCh) * plotW;
    const sy = (z) => pT + plotH - ((z - minZ) / (maxZ - minZ)) * plotH;

    const glPts = prof.stations.map((s) => `${sx(s.chainage).toFixed(1)},${sy(s.gl).toFixed(1)}`).join(' ');
    const ilPts = prof.stations.map((s) => `${sx(s.chainage).toFixed(1)},${sy(s.il).toFixed(1)}`).join(' ');
    const hglSts = prof.stations.filter((s) => s.hgl != null);
    const hglPts = hglSts.length >= 2 ? hglSts.map((s) => `${sx(s.chainage).toFixed(1)},${sy(s.hgl).toFixed(1)}`).join(' ') : '';

    const escSvg = (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const verticals = prof.stations.map((s) => `
      <line x1="${sx(s.chainage).toFixed(1)}" y1="${sy(s.gl).toFixed(1)}" x2="${sx(s.chainage).toFixed(1)}" y2="${(pT + plotH).toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="2,2"/>
      <text x="${sx(s.chainage).toFixed(1)}" y="${H - 24}" text-anchor="middle" font-size="8.5" fill="#0f172a">${escSvg(s.label)}</text>
      <text x="${sx(s.chainage).toFixed(1)}" y="${H - 11}" text-anchor="middle" font-size="8" fill="#64748b">${Math.round(s.chainage)}m</text>
    `).join('');

    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:8px">
      <line x1="${pL}" y1="${pT + plotH}" x2="${W - pR}" y2="${pT + plotH}" stroke="#334155"/>
      <line x1="${pL}" y1="${pT}" x2="${pL}" y2="${pT + plotH}" stroke="#334155"/>
      ${verticals}
      <polyline points="${glPts}" fill="none" stroke="#15803d" stroke-width="2.2"/>
      <polyline points="${ilPts}" fill="none" stroke="#dc2626" stroke-width="2.4"/>
      ${hglPts ? `<polyline points="${hglPts}" fill="none" stroke="#0284c7" stroke-width="2" stroke-dasharray="5,3"/>` : ''}
      <text x="${pL - 6}" y="${pT + 6}" text-anchor="end" font-size="8.5" fill="#475569">${maxZ.toFixed(1)}m</text>
      <text x="${pL - 6}" y="${pT + plotH}" text-anchor="end" font-size="8.5" fill="#475569">D:${minZ.toFixed(1)}m</text>
      <text x="${W - pR}" y="12" text-anchor="end" font-size="9" font-weight="700" fill="#0f172a">GL (Green) • IL/Pipe (Red)${hglPts ? ' • HGL (Blue)' : ''}</text>
    </svg>`;
  }

  function exportLSectionDXF(prof) {
    if (!prof || !prof.ok) return '';
    const out = dxfHeader([
      ['LSEC_GL', 3], ['LSEC_PIPE', 1], ['LSEC_HGL', 5],
      ['LSEC_DEEP', 6], ['LSEC_GRID', 8], ['LSEC_TEXT', 7]
    ]);
    const hScale = 1.0, vScale = prof.vExag || 10;
    const xOf = (ch) => ch * hScale;
    const yOf = (z) => (z - prof.datum) * vScale;

    // 7-Row PHE Datum Table below y=0
    const rowLabels = ['STATION / MH', 'CHAINAGE (m)', 'GROUND LEVEL GL', 'INVERT LEVEL IL', 'CUTTING DEPTH', 'PIPE DIA & MAT', prof.isSewer ? 'SLOPE / d/D RATIO' : 'HGL / PRESSURE'];
    const rowH = 12;
    const tableW = Math.max(120, xOf(prof.totalLengthM));
    for (let r = 0; r <= rowLabels.length; r++) {
      dxfLine(out, 'LSEC_GRID', -70, -r * rowH, tableW + 20, -r * rowH, 8);
      if (r < rowLabels.length) dxfText(out, 'LSEC_TEXT', -68, -r * rowH - 8, 2.8, rowLabels[r], 0, 7);
    }

    for (let i = 0; i < prof.stations.length; i++) {
      const s = prof.stations[i];
      const x = xOf(s.chainage);
      dxfLine(out, 'LSEC_GRID', x, -rowLabels.length * rowH, x, yOf(s.gl), 8);
      if (s.depth > 4.5) dxfText(out, 'LSEC_DEEP', x + 1, yOf(s.il) - 4, 2.6, `DEEP ${s.depth.toFixed(1)}m`, 0, 6);
      dxfText(out, 'LSEC_TEXT', x + 1, -8, 2.5, s.label, 0, 7);
      dxfText(out, 'LSEC_TEXT', x + 1, -20, 2.5, s.chainage.toFixed(1), 0, 7);
      dxfText(out, 'LSEC_TEXT', x + 1, -32, 2.5, s.gl.toFixed(2), 0, 3);
      dxfText(out, 'LSEC_TEXT', x + 1, -44, 2.5, s.il.toFixed(2), 0, 1);
      dxfText(out, 'LSEC_TEXT', x + 1, -56, 2.5, s.depth.toFixed(2), 0, 6);
      if (i > 0) {
        const p = prof.stations[i - 1];
        const seg = prof.segments[i - 1];
        dxfLine(out, 'LSEC_GL', xOf(p.chainage), yOf(p.gl), x, yOf(s.gl), 3);
        dxfLine(out, 'LSEC_PIPE', xOf(p.chainage), yOf(p.il), x, yOf(s.il), 1);
        if (p.hgl != null && s.hgl != null) {
          dxfLine(out, 'LSEC_HGL', xOf(p.chainage), yOf(p.hgl), x, yOf(s.hgl), 5);
        }
        const mx = (xOf(p.chainage) + x) * 0.5;
        dxfText(out, 'LSEC_TEXT', mx, -68, 2.4, `D${seg.diameter} ${seg.material}`, 0, 7);
        dxfText(out, 'LSEC_TEXT', mx, -80, 2.4, prof.isSewer ? `${seg.slopeRatio} d/D=${seg.depthRatio ?? '-'}` : `P=${s.pressure != null ? s.pressure.toFixed(1) : '-'}m`, 0, 5);
      }
    }
    return dxfEnd(out);
  }

  return {
    exportPlanDXF,
    extractTrunkProfile,
    buildLSectionSVG,
    exportLSectionDXF
  };
});
