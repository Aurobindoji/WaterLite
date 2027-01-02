/**
 * WaterLite v3.0 — Zero-Dependency ISO 32000-1 Geospatial Vector PDF (GeoPDF) Exporter
 * Emits a true Vector PDF 1.7, A3 to A0, upright or lying, with embedded /VP + /Measure (/Subtype /GEO, WGS84 UTM /PROJCS /WKT, /GPTS, /LPTS)
 * natively readable by QGIS, Adobe Acrobat, Global Mapper, Avenza Maps & WaterLite PDF Studio.
 */
(function (root, factory) {
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('../core/geo.js') : null);
  const DxfWriter = (root.WL && root.WL.DxfWriter) || (typeof require === 'function' ? require('./dxf_writer.js') : null);
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../core/spatial.js') : null);
  const api = factory(Geo, DxfWriter, Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.PdfWriter = api;
})(typeof self !== 'undefined' ? self : this, function (Geo, DxfWriter, Spatial) {
  'use strict';

  function pdfEsc(str) {
    return String(str == null ? '' : str)
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  function hexToPdfRgb(hex) {
    const h = String(hex || '#0284c7').replace('#', '');
    if (h.length !== 6) return '0.01 0.52 0.78';
    const r = (parseInt(h.slice(0, 2), 16) / 255).toFixed(3);
    const g = (parseInt(h.slice(2, 4), 16) / 255).toFixed(3);
    const b = (parseInt(h.slice(4, 6), 16) / 255).toFixed(3);
    return `${r} ${g} ${b}`;
  }

  const resolvePdfZones = (zoning) => (zoning && Array.isArray(zoning.zones) ? zoning.zones : []);

  const SIZE_RGB = ['0.02 0.52 0.78', '0.06 0.60 0.35', '0.90 0.50 0.02', '0.82 0.10 0.14', '0.45 0.20 0.85', '0.42 0.28 0.14',
    '0.00 0.55 0.58', '0.52 0.60 0.05', '0.10 0.20 0.55', '0.75 0.35 0.45', '0.35 0.35 0.35', '0.00 0.32 0.18'];

  /** The pipe sizes of a network, thin ones first, each with its colour and line width on the map and its total length. */
  function pipeSizes(links) {
    const sizes = new Map();
    links.forEach((l) => {
      if (l.type && l.type !== 'pipe') return;
      const dia = Math.round(Number(l.diameter) || 0), material = String(l.material || '').trim(), key = sizeKey(l);
      if (!sizes.has(key)) sizes.set(key, { dia, name: `${material} ${dia} mm`.trim(), lengthM: 0 });
      sizes.get(key).lengthM += Number(l.length) || 0;
    });
    const rows = [...sizes].sort((a, b) => a[1].dia - b[1].dia || (a[0] < b[0] ? -1 : 1));
    rows.forEach(([, s], i) => { s.rgb = SIZE_RGB[i % SIZE_RGB.length]; s.width = 0.3 + Math.min(0.6, (0.6 * i) / Math.max(4, rows.length - 1)); });
    return new Map(rows);
  }

  // Paper, lying (pt); u = size of frame, title and legend against A3; pen = lines and signs of the map; text = letters at the pipes
  const SHEETS = {
    A3: { w: 1190.55, h: 841.89, u: 1, pen: 1, text: [3.8, 3, 2.3] }, A2: { w: 1683.78, h: 1190.55, u: 1.25, pen: 1.1, text: [4.2, 3.4, 2.6] },
    A1: { w: 2383.94, h: 1683.78, u: 1.6, pen: 1.25, text: [5, 4, 3.2] }, A0: { w: 3370.39, h: 2383.94, u: 2.1, pen: 1.5, text: [6, 5, 4] }
  };

  /** The lines between the DMAs of a zone, each once: two neighbours have the same edge, and dashes drawn twice run together. */
  function dmaLines(z, zoneRings) {
    const name = (p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`, edge = (p, q) => [name(p), name(q)].sort().join(' '), drawn = new Set(), lines = [];
    const around = (ring, each) => { if (Array.isArray(ring) && ring.length > 2) ring.forEach((p, i) => each(p, ring[(i + 1) % ring.length])); };
    zoneRings.forEach((ring) => around(ring, (p, q) => drawn.add(edge(p, q))));
    z.dmas.forEach((dma) => (Array.isArray(dma.rings) && dma.rings.length ? dma.rings : [dma.hull]).forEach((ring) => {
      let line = null;
      around(ring, (p, q) => {
        const e = edge(p, q);
        if (name(p) === name(q)) return;
        if (drawn.has(e)) { line = null; return; }
        drawn.add(e);
        if (line) line.push(q); else lines.push(line = [p, q]);
      });
    }));
    return lines;
  }

  /** Width of a text in Helvetica, letters 1 high; rather too wide than too narrow. */
  const letterW = (c) => (/[ .,:;'|!\/ijlIt()]/.test(c) ? 0.28 : c === '-' ? 0.34 : /[mwMW%@]/.test(c) ? 0.87 : /[A-Z_&]/.test(c) ? 0.72 : 0.56);
  const textW = (text) => [...String(text)].reduce((q, c) => q + letterW(c), 0);

  /** The pieces of a broken line as strokes of their own: some viewers draw a dashed line of a PDF as a full one. pattern: on, off, on, off ... */
  function dashes(line, pattern) {
    const out = [];
    let k = 0, left = pattern[0], piece = [line[0]];
    for (let i = 1; i < line.length; i++) {
      let a = line[i - 1];
      const b = line[i];
      for (let L = Math.hypot(b.x - a.x, b.y - a.y); L > 1e-9;) {
        const step = Math.min(L, left), q = { x: a.x + ((b.x - a.x) * step) / L, y: a.y + ((b.y - a.y) * step) / L };
        if (k % 2 === 0) piece.push(q);
        a = q; L -= step; left -= step;
        if (left > 1e-9) continue;
        if (k % 2 === 0) out.push(piece);
        k = (k + 1) % pattern.length; left = pattern[k]; piece = [q];
      }
    }
    if (k % 2 === 0 && piece.length > 1) out.push(piece);
    return out.map((q) => q.map((v, i) => `${v.x.toFixed(2)} ${v.y.toFixed(2)} ${i ? 'l' : 'm'}`).join(' ')).join('\n');
  }

  const sizeKey = (l) => `${String(l.material || '').trim()}|${Math.round(Number(l.diameter) || 0)}`;

  function buildUtmWkt(zone, hemi) {
    const z = Math.max(1, Math.min(60, Math.round(zone || 44)));
    const isSouth = String(hemi || 'N').toUpperCase() === 'S';
    const cm = (z - 1) * 6 - 180 + 3;
    const fn = isSouth ? 10000000 : 0;
    const epsg = (isSouth ? 32700 : 32600) + z;
    return `PROJCS["WGS 84 / UTM zone ${z}${isSouth ? 'S' : 'N'}",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",${cm}],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",${fn}],UNIT["metre",1],AUTHORITY["EPSG","${epsg}"]]`;
  }

  /**
   * The network as a map on one sheet (Uint8Array). It carries its place on earth (GeoPDF) when that is known; a network
   * without coordinates is drawn as a plain map that says so.
   * opts: sheet 'A3' (default) to 'A0'; turn 'portrait' | 'landscape', else the one with the larger map; pipeNames, lengths: number and
   * length of a pipe beside its size; names, levels, pressures: what stands at the junctions (names: by itself up to 350 nodes); told: takes what had room.
   */
  function exportGeoPDF(network, results, opts) {
    const o = opts || {};
    const title = String(o.title || (network && network.name) || 'WaterLite Georeferenced Network');
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    const geo = Geo.geoOf(network), known = Geo.placeKnown(geo), frame = DxfWriter.planFrame(network || {});

    // Determine UTM Zone from network center
    let sumLat = 0, sumLng = 0, gCnt = 0;
    const sampleStep = Math.max(1, Math.floor(nodes.length / 80));
    for (let i = 0; i < nodes.length; i += sampleStep) {
      const gp = Geo.canvasToGeo(nodes[i].x, nodes[i].y, geo);
      if (gp) { sumLat += gp.lat; sumLng += gp.lng; gCnt++; }
    }
    const avgLat = gCnt ? sumLat / gCnt : (geo.anchorLat || 0);
    const avgLng = gCnt ? sumLng / gCnt : (geo.anchorLng || 0);
    const utmZone = geo.zone || Math.max(1, Math.min(60, Math.floor((avgLng + 180) / 6) + 1));
    const utmHemi = geo.hemi || (avgLat >= 0 ? 'N' : 'S');

    const toUtm = (x, y) => {
      const gp = known ? Geo.canvasToGeo(x, y, geo) : null;
      if (!gp) return { e: x * frame.k, n: -y * frame.k };
      const u = Geo.latLngToUtm(gp.lat, gp.lng, utmZone);
      return { e: u.easting, n: u.northing };
    };
    const at = (p) => { const u = toUtm(p.x, p.y); return { x: toPdfX(u.e), y: toPdfY(u.n) }; };

    // Compute exact bounding box in metres, the tube wells and their mains included
    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    const reach = (u) => { minE = Math.min(minE, u.e); maxE = Math.max(maxE, u.e); minN = Math.min(minN, u.n); maxN = Math.max(maxN, u.n); };
    const nodeUtm = new Map();
    for (let i = 0; i < nodes.length; i++) {
      const u = toUtm(nodes[i].x, nodes[i].y);
      nodeUtm.set(nodes[i].id, u);
      reach(u);
    }
    const wells = (network && network.tubewells) || [], mains = ((network && network.risingMains) || []).filter((m) => (m.points || []).length > 1);
    wells.concat(...mains.map((m) => m.points)).forEach((p) => { if (Number.isFinite(p.x) && Number.isFinite(p.y)) reach(toUtm(p.x, p.y)); });
    if (!Number.isFinite(minE)) { minE = 500000; maxE = 500500; minN = 2800000; maxN = 2800500; }
    resolvePdfZones(o.zoning).forEach((z) => ((z.rings && z.rings.length ? z.rings : [z.hull || []])).forEach((ring) => (ring || []).forEach((p) => { if (Number.isFinite(p.x) && Number.isFinite(p.y)) reach(toUtm(p.x, p.y)); })));
    const spanE = Math.max(20, maxE - minE);
    const spanN = Math.max(20, maxN - minN);
    const padE = spanE * 0.035;
    const padN = spanN * 0.035;
    minE -= padE; maxE += padE; minN -= padN; maxN += padN;

    // Drawn in units of A3 and enlarged with the sheet: PW, PH = the page in these units, m = one point of paper for the map in them
    const sheetName = SHEETS[o.sheet] ? o.sheet : 'A3', sheet = SHEETS[sheetName], U = sheet.u, m = sheet.pen / U;
    const LEGEND_W = 158; // the legend stands beside the map, so that it hides nothing
    const bx0 = 46, by0 = 74;
    const fit = (w, h) => Math.min((w / U - 92 - LEGEND_W) / (maxE - minE), (h / U - 116) / (maxN - minN));
    const upright = o.turn ? o.turn === 'portrait' : fit(sheet.h, sheet.w) > fit(sheet.w, sheet.h);
    const PW = (upright ? sheet.h : sheet.w) / U, PH = (upright ? sheet.w : sheet.h) / U;
    const bx1 = PW - 46 - LEGEND_W, by1 = PH - 42;
    const bw = bx1 - bx0, bh = by1 - by0;

    // Fit UTM extent isotropically inside viewport box [bx0, by0, bx1, by1]
    const scalePtPerM = Math.min(bw / (maxE - minE), bh / (maxN - minN));
    const viewSpanE = bw / scalePtPerM;
    const viewSpanN = bh / scalePtPerM;
    const midE = (minE + maxE) * 0.5;
    const midN = (minN + maxN) * 0.5;
    const vMinE = midE - viewSpanE * 0.5;
    const vMaxE = midE + viewSpanE * 0.5;
    const vMinN = midN - viewSpanN * 0.5;
    const vMaxN = midN + viewSpanN * 0.5;

    const toPdfX = (e) => bx0 + (e - vMinE) * scalePtPerM;
    const toPdfY = (n) => by0 + (n - vMinN) * scalePtPerM;

    // Exact 4 corner geographic coordinates [BL, TL, TR, BR] for ISO 32000-1 /GPTS
    const cBL = Geo ? Geo.utmToLatLng(vMinE, vMinN, utmZone, utmHemi) : { lat: avgLat, lng: avgLng };
    const cTL = Geo ? Geo.utmToLatLng(vMinE, vMaxN, utmZone, utmHemi) : { lat: avgLat, lng: avgLng };
    const cTR = Geo ? Geo.utmToLatLng(vMaxE, vMaxN, utmZone, utmHemi) : { lat: avgLat, lng: avgLng };
    const cBR = Geo ? Geo.utmToLatLng(vMaxE, vMinN, utmZone, utmHemi) : { lat: avgLat, lng: avgLng };

    // Real-world map scale denominator (1 mm on paper = 2.83465 pt)
    const mPerPaperM = (1000 / 0.3527778) / (scalePtPerM * U);
    const scaleDenom = Math.max(10, Math.round(mPerPaperM));

    // Build PDF content stream
    const s = [];
    // Crisp white background & outer frame
    s.push(`${U} 0 0 ${U} 0 0 cm`);
    s.push(`1 1 1 rg 0 0 ${PW.toFixed(2)} ${PH.toFixed(2)} re f`);
    s.push('0.12 0.18 0.28 RG 1.2 w');
    s.push(`18 18 ${(PW - 36).toFixed(2)} ${(PH - 36).toFixed(2)} re S`);
    s.push('0.25 0.32 0.42 RG 0.8 w');
    s.push(`${bx0.toFixed(2)} ${by0.toFixed(2)} ${bw.toFixed(2)} ${bh.toFixed(2)} re S`);

    // Subtle UTM Graticule Grid (4x4 ticks) + Easting / Northing border coordinates
    s.push('0.88 0.91 0.95 RG 0.4 w');
    const gridSteps = 4;
    for (let g = 1; g < gridSteps; g++) {
      const gx = bx0 + (bw * g) / gridSteps;
      const gy = by0 + (bh * g) / gridSteps;
      s.push(`${gx.toFixed(2)} ${by0.toFixed(2)} m ${gx.toFixed(2)} ${by1.toFixed(2)} l S`);
      s.push(`${bx0.toFixed(2)} ${gy.toFixed(2)} m ${bx1.toFixed(2)} ${gy.toFixed(2)} l S`);
    }
    s.push('0.28 0.35 0.45 rg');
    for (let g = 0; known && g <= gridSteps; g++) {
      const eVal = Math.round(vMinE + (viewSpanE * g) / gridSteps);
      const nVal = Math.round(vMinN + (viewSpanN * g) / gridSteps);
      const gx = bx0 + (bw * g) / gridSteps;
      const gy = by0 + (bh * g) / gridSteps;
      s.push(`BT /F1 7 Tf ${(gx - 18).toFixed(2)} ${(by1 + 5).toFixed(2)} Td (${eVal}E) Tj ET`);
      s.push(`BT /F1 5.4 Tf 21 ${(gy - 2).toFixed(2)} Td (${nVal}N) Tj ET`);
    }

    // Clip to map viewport box before drawing network vectors
    s.push(`q ${bx0.toFixed(2)} ${by0.toFixed(2)} ${bw.toFixed(2)} ${bh.toFixed(2)} re W n`);

    // 1. Auto-Generated OZ / DMA Boundaries, Manual Zone Loops & Barriers
    // A DMA boundary: one line of dashes and dots in a colour that no pipe has, so that nobody takes it for one
    const dmaLine = (line) => {
      s.push(`0 J 1 j 0.25 0.27 0.33 RG ${(0.3 * m).toFixed(2)} w [] 0 d\n${dashes(line, [5, 1.6, 1, 1.6].map((v) => v * m))} S`);
    };
    const pdfZones = resolvePdfZones(o.zoning);
    const zoneNames = [], outlines = []; // outlines: every line of the map that is no pipe; nothing is written across them
    const outline = (pts, closed) => { const q = pts.map(at); outlines.push(closed ? q.concat([q[0]]) : q); };
    pdfZones.forEach((z) => {
      const rgb = hexToPdfRgb(z.color);
      const rings = (Array.isArray(z.rings) && z.rings.length) ? z.rings : (Array.isArray(z.hull) && z.hull.length >= 3 ? [z.hull] : []);
      rings.forEach((ring) => {
        if (!Array.isArray(ring) || ring.length < 3) return;
        outline(ring, true);
        s.push(`${rgb} RG ${(0.5 * m).toFixed(2)} w [] 0 d`);
        ring.forEach((p, idx) => {
          const u = toUtm(p.x, p.y);
          s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
        });
        s.push('h S');
      });
      if (Array.isArray(z.dmas) && z.dmas.length > 1) dmaLines(z, rings).forEach((line) => { outline(line, false); dmaLine(line.map(at)); });
      if (z.labelPt) {
        const lu = toUtm(z.labelPt.x, z.labelPt.y);
        const zTxt = z.ohtKl ? `${z.zoneId} (${Spatial.zoneKl(network, z)} KL)` : z.zoneId;
        zoneNames.push([{ x: toPdfX(lu.e), y: toPdfY(lu.n) }, 0, 9, 'F2', rgb, zTxt]);
      }
    });
    (network.zonePolys || []).forEach((zp) => {
      const pts = zp.points || [];
      if (pts.length < 3) return;
      outline(pts, true);
      s.push(`0.68 0.08 0.34 RG ${(0.4 * m).toFixed(2)} w [] 0 d`);
      pts.forEach((p, idx) => {
        const u = toUtm(p.x, p.y);
        s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
      });
      s.push('h S');
    });
    (network.barriers || []).forEach((br) => {
      const pts = br.points || [];
      if (pts.length < 2) return;
      outline(pts, false);
      s.push(`0.86 0.15 0.15 RG ${(0.7 * m).toFixed(2)} w`);
      pts.forEach((p, idx) => {
        const u = toUtm(p.x, p.y);
        s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
      });
      s.push('S');
    });

    // 2. Pipes, each size in its own colour
    const sizes = pipeSizes(links);
    sizes.forEach((z) => { z.width *= m; });
    const placer = DxfWriter.labelPlacer(24), drawn = [], SIGN = 20; // a name rather lies on a pipe than on a sign or another name
    const flowOf = (l) => { const r = results && results.linkResults && results.linkResults[l.id], q = r ? Number(r.flowLps) || 0 : 0; return l.status === 'closed' || Math.abs(q) < 1e-3 ? 0 : Math.sign(q); };
    outlines.forEach((line, i) => line.slice(1).forEach((p, k) => placer.addLine(line[k], p, 1, `outline ${i}`)));
    s.push('[] 0 d 1 J 1 j');
    let totalLenM = 0;
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      totalLenM += Number(l.length) || 0;
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) continue;
      const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
      const size = sizes.get(sizeKey(l)) || { rgb: '0.35 0.35 0.35', width: 0.4 * m }, line = pts.map(at);
      s.push(`${size.rgb} RG ${size.width.toFixed(2)} w`);
      line.forEach((p, k) => s.push(`${p.x.toFixed(2)} ${p.y.toFixed(2)} ${k === 0 ? 'm' : 'l'}`));
      s.push('S');
      line.slice(1).forEach((p, k) => placer.addLine(line[k], p, 1, l.id));
      if (!l.type || l.type === 'pipe') drawn.push({ id: l.id, name: l.label || l.id, size, line, metres: Number(l.length) || 0, flow: flowOf(l) });
    }

    // Rising mains and tube wells
    const RISING = '0.76 0.05 0.55';
    mains.forEach((main) => {
      const line = main.points.map(at);
      s.push(`0 J ${RISING} RG ${(0.8 * m).toFixed(2)} w\n${dashes(line, [6, 2.5])} S 1 J`);
      line.slice(1).forEach((p, k) => placer.addLine(line[k], p, 1, `rising ${main.id}`));
      if (Number(main.diameterMm) > 0) drawn.push({ id: `rising ${main.id}`, name: main.label || '', size: { dia: Math.round(main.diameterMm), rgb: RISING, width: 0.8 * m }, line, metres: Number(main.lengthM) || 0, flow: 0 });
    });

    const placeName = (p, r, size, font, rgb, name) => {
      const text = pdfEsc(name), w = 0.54 * size * String(name).length, places = [];
      for (let far = 0; far < 5; far++) {
        const dx = r + 2 + w / 2 + far * size, dy = r + 1 + size / 2 + far * size;
        [[dx, 0], [-dx, 0], [0, dy], [0, -dy], [dx, dy], [dx, -dy], [-dx, dy], [-dx, -dy]].forEach(([x, y], i) => places.push({ x: p.x + x, y: p.y + y, extra: far * 2 + i * 0.1 }));
      }
      const boxesOf = (q) => [{ x: q.x, y: q.y, w, h: size, rot: 0 }], spot = placer.best(places, boxesOf, null);
      placer.add(boxesOf(spot)[0], SIGN, `name ${name} ${p.x}`);
      s.push(`q 1 1 1 RG 1.6 w 1 j ${rgb} rg BT /${font} ${size} Tf 2 Tr ${(spot.x - w / 2).toFixed(2)} ${(spot.y - size * 0.36).toFixed(2)} Td (${text}) Tj 0 Tr 0 0 Td (${text}) Tj ET Q`);
    };

    const circle = (p, r, op) => {
      const k = r * 0.5523, f = (...v) => v.map((q) => q.toFixed(2)).join(' ');
      return `${f(p.x + r, p.y)} m ${f(p.x + r, p.y + k, p.x + k, p.y + r, p.x, p.y + r)} c ${f(p.x - k, p.y + r, p.x - r, p.y + k, p.x - r, p.y)} c `
        + `${f(p.x - r, p.y - k, p.x - k, p.y - r, p.x, p.y - r)} c ${f(p.x + k, p.y - r, p.x + r, p.y - k, p.x + r, p.y)} c ${op}`;
    };

    // 3. Nodes & Sources
    const dotR = m * (nodes.length > 1500 ? 0.35 : nodes.length > 400 ? 0.42 : 0.9), sources = []; // little more than the line of a pipe
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const u = nodeUtm.get(n.id);
      if (!u) continue;
      const px = toPdfX(u.e), py = toPdfY(u.n);
      placer.add({ x: px, y: py, w: n.type === 'junction' ? dotR * 2 : 9, h: n.type === 'junction' ? dotR * 2 : 9, rot: 0 }, n.type === 'junction' ? 1 : SIGN, `node ${n.id}`);
      if (n.type !== 'junction') sources.push({ n, p: { x: px, y: py } });
      else {
        s.push(`0.08 0.50 0.24 rg ${circle({ x: px, y: py }, dotR, 'f')}`);
      }
    }

    const wellMark = (p, standby) => s.push(`${standby ? '1 1 1' : RISING} rg ${RISING} RG 1.2 w ${circle(p, 3.6, 'B')}`);
    const wellAt = wells.filter((t) => Number.isFinite(t.x) && Number.isFinite(t.y)).map((t) => ({ t, p: at(t) }));
    wellAt.forEach(({ t, p }) => { placer.add({ x: p.x, y: p.y, w: 7.2, h: 7.2, rot: 0 }, SIGN, `well ${t.id || t.label}`); wellMark(p, t.role === 'standby'); });
    const sourceMark = (p) => s.push(`0.02 0.35 0.72 rg 0.08 0.14 0.25 RG 0.8 w ${(p.x - 4.5).toFixed(2)} ${(p.y - 4.5).toFixed(2)} 9 9 re B`);
    sources.forEach(({ p }) => sourceMark(p));
    sources.forEach(({ n, p }) => placeName(p, 5, 7.5, 'F2', '0.05 0.12 0.24', n.label || n.id));
    wellAt.forEach(({ t, p }) => placeName(p, 4, 6, 'F2', RISING, t.label || t.id));
    zoneNames.forEach((z) => placeName(...z));

    // Lengths along a pipe, its bends included
    const runOf = (line) => line.slice(1).reduce((q, p, i) => q + Math.hypot(p.x - line[i].x, p.y - line[i].y), 0);
    const pointAt = (line, d) => {
      for (let i = 1, left = d; i < line.length; i++) {
        const a = line[i - 1], b = line[i], L = Math.hypot(b.x - a.x, b.y - a.y);
        if (left <= L && L) return { x: a.x + ((b.x - a.x) * left) / L, y: a.y + ((b.y - a.y) * left) / L };
        left -= L;
      }
      return line[line.length - 1];
    };
    drawn.forEach((p) => { p.len = runOf(p.line); });

    // The way the water flows: a head on the middle of the pipe, as the results have it
    const headHalf = (size) => Math.max(0.6 * m, size.width / 2 + 0.45 * m), headLen = (size) => 4.4 * headHalf(size), hasHead = (p) => p.flow && p.len >= headLen(p.size) + 2 * dotR + m;
    const arrowHead = (tail, tip, half) => { // slim, its back cut in, dark on the colour of the pipe as on the screen
      const L = Math.hypot(tip.x - tail.x, tip.y - tail.y) || 1, ux = (tip.x - tail.x) / L, uy = (tip.y - tail.y) / L;
      s.push(`0.06 0.09 0.16 rg ${tip.x.toFixed(2)} ${tip.y.toFixed(2)} m ${(tail.x - uy * half).toFixed(2)} ${(tail.y + ux * half).toFixed(2)} l ${(tail.x + ux * L * 0.28).toFixed(2)} ${(tail.y + uy * L * 0.28).toFixed(2)} l ${(tail.x + uy * half).toFixed(2)} ${(tail.y - ux * half).toFixed(2)} l h f`);
    };
    const headed = drawn.filter(hasHead);
    headed.forEach(({ id, size, line, len, flow }) => {
      const half = headHalf(size), long = headLen(size), room = long / 2 + dotR + 0.5 * m;
      const ends = (f) => { const m = Math.max(room, Math.min(len - room, len * f)); return [pointAt(line, m - long / 2), pointAt(line, m + long / 2)]; };
      // In the middle, or on a straight part near it where the middle is a bend
      const [a, b] = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82].map(ends).find(([p, q]) => Math.hypot(q.x - p.x, q.y - p.y) > 0.985 * long) || ends(0.5);
      arrowHead(flow > 0 ? a : b, flow > 0 ? b : a, half);
      placer.add({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: long, h: half * 2, rot: Math.atan2(b.y - a.y, b.x - a.x) }, 1, id);
    });

    // The size beside each pipe that has room for it: the large pipes first, in smaller letters where it is narrow
    const letters = sheet.text.map((q) => q / U), small = [0.8, 0.65].map((q) => q * letters[2]); // small: rather than leaving out what was asked for
    const least = Math.min(...[...sizes.values()].map((z) => z.dia)), named = new Set(), whole = new Set();
    const pipeNames = Boolean(o.pipeNames), full = pipeNames || Boolean(o.lengths);
    drawn.forEach((p) => {
      const length = o.lengths && p.metres > 0 ? `${p.metres < 10 ? p.metres.toFixed(1) : Math.round(p.metres)}m` : '', parts = [pipeNames ? pdfEsc(p.name) : '', p.size.dia, length].filter(Boolean);
      p.rows = [parts.join('/')]; // one line, or two where the pipe is short
      p.twoRows = pipeNames && p.name ? [parts[0], parts.slice(1).join('/')] : p.rows;
    });
    const write = (rows, h, w, tall, x, y, rot, rgb) => {
      const c = Math.cos(rot), d = Math.sin(rot);
      rows.forEach((text, i) => {
        const up = tall / 2 - (rows.length > 1 ? h * (0.8 + 1.1 * i) : h * 0.76), own = h * textW(text), x0 = x - (c * own) / 2 - d * up, y0 = y - (d * own) / 2 + c * up;
        s.push(`${rgb} rg BT /F1 ${h.toFixed(2)} Tf ${c.toFixed(4)} ${d.toFixed(4)} ${(-d).toFixed(4)} ${c.toFixed(4)} ${x0.toFixed(2)} ${y0.toFixed(2)} Tm (${text}) Tj ET`);
      });
    };
    // over: the name may reach a little past the ends of its pipe and across its bends, where nothing else is
    const nameSize = (p, rows, h, over) => {
      const { id, size, line, len, flow } = p, w = h * Math.max(...rows.map(textW)), tall = rows.length > 1 ? h * 1.1 * rows.length : h * 0.8;
      if (!size.dia || named.has(id) || (over ? w > len * 1.5 + 2 * h : len < w + m)) return;
      const half = Math.min(w, len) / 2;
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const mid = Math.max(half, Math.min(len - half, len * f)), a = pointAt(line, mid - half), b = pointAt(line, mid + half), q = pointAt(line, mid), chord = Math.hypot(b.x - a.x, b.y - a.y);
        if (chord < 2 * half * (over ? 0.8 : 0.97)) continue; // a bend under the name
        let rot = Math.atan2(b.y - a.y, b.x - a.x);
        if (rot > Math.PI / 2 + 1e-6 || rot <= -Math.PI / 2 + 1e-6) rot += rot > 0 ? -Math.PI : Math.PI;
        const c = Math.cos(rot), d = Math.sin(rot), gap = (flow ? headHalf(size) : size.width / 2) + 0.3 * m;
        for (const far of over ? [0, 0.5 * h, h] : [0]) {
          for (const side of [1, -1]) {
            const off = side * (tall / 2 + gap + far), x = q.x - d * off, y = q.y + c * off, box = { x, y, w, h: tall, rot };
            if (!placer.isFree(box, over ? null : id)) continue;
            placer.add(box, 1, `size ${id}`);
            named.add(id);
            if (rows !== p.plain) whole.add(id);
            write(rows, h, w, tall, x, y, rot, size.rgb);
            return;
          }
        }
      }
    };
    // Where there is no room beside the thing itself: the next free place, and a fine line from there that crosses nothing. Gives the place
    const aside = (q, from, w, tall, key, own, rgb) => {
      const h = small[0];
      for (let far = 2; far <= 9; far++) {
        for (let i = 0; i < 16; i++) {
          const g = (i * Math.PI) / 8 + 0.2, ux = Math.cos(g), uy = Math.sin(g), a = { x: q.x + ux * from, y: q.y + uy * from }, b = { x: q.x + ux * far * h, y: q.y + uy * far * h };
          const box = { x: b.x + Math.sign(ux) * (w / 2 + 0.2 * h), y: b.y + (Math.sign(uy) * (tall - h * 0.8)) / 2, w, h: tall, rot: 0 }, lead = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: far * h - from, h: 0, rot: g };
          if (!placer.isFree(box, null) || !placer.isFree(lead, own)) continue;
          placer.add(box, 1, key);
          placer.addLine(a, b, 1, `lead ${key}`);
          s.push(`${rgb} RG ${(0.14 * m).toFixed(2)} w ${a.x.toFixed(2)} ${a.y.toFixed(2)} m ${b.x.toFixed(2)} ${b.y.toFixed(2)} l S`);
          return box;
        }
      }
      return null;
    };
    const nameAside = (p) => {
      const h = small[0], w = h * textW(p.rows[0]), tall = h * 0.8;
      if (!p.size.dia || named.has(p.id)) return;
      const box = aside(pointAt(p.line, p.len / 2), 0, w, tall, `size ${p.id}`, p.id, p.size.rgb);
      if (!box) return;
      named.add(p.id); whole.add(p.id);
      write(p.rows, h, w, tall, box.x, box.y, 0, p.size.rgb);
    };
    drawn.sort((a, b) => b.size.dia - a.size.dia);
    const groups = [drawn.filter((p) => p.size.dia > least), drawn.filter((p) => !(p.size.dia > least))];
    drawn.forEach((p) => { p.plain = [String(p.size.dia)]; });
    if (!full) groups.forEach((group) => letters.forEach((h) => group.forEach((p) => nameSize(p, p.plain, h))));
    else {
      groups.forEach((group) => {
        letters.forEach((h) => group.forEach((p) => nameSize(p, p.rows, h)));
        letters.slice(2).concat(small).forEach((h) => group.forEach((p) => { nameSize(p, p.twoRows, h); nameSize(p, p.rows, h); }));
        letters.slice(2).concat(small).forEach((h) => group.forEach((p) => { nameSize(p, p.twoRows, h, true); nameSize(p, p.rows, h, true); }));
      });
    }

    // What was asked for at the junctions, where there is room; the names of a small network always
    const few = nodes.length <= 350, asked = { names: o.names === undefined ? few : o.names, levels: o.levels, pressures: o.pressures && results && results.nodeResults };
    const junctions = nodes.filter((n) => n.type === 'junction' && nodeUtm.has(n.id)), done = new Set();
    let written = 0, restOfJunctions = () => {};
    if (asked.names || asked.levels || asked.pressures) {
      const rowsOf = (n) => {
        const r = asked.pressures ? results.nodeResults[n.id] : null, rows = [];
        if (asked.names) rows.push(String(n.label || n.id));
        if (asked.levels && n.elevation !== '' && Number.isFinite(Number(n.elevation))) rows.push(`GL ${Number(n.elevation).toFixed(1)}`);
        if (r && Number.isFinite(r.pressure)) rows.push(`P ${r.pressure.toFixed(1)}`);
        return rows;
      };
      const writeAt = (n, rows, h, w, tall, spot) => {
        written++;
        done.add(n.id);
        rows.forEach((t, i) => s.push(`0.15 0.22 0.32 rg BT /F1 ${h.toFixed(2)} Tf ${(spot.x - w / 2).toFixed(2)} ${(spot.y + tall / 2 - h * (0.9 + 1.1 * i)).toFixed(2)} Td (${pdfEsc(t)}) Tj ET`));
      };
      (few ? letters : letters.slice(1)).concat(small).forEach((h, turn, all) => junctions.forEach((n) => {
        const rows = done.has(n.id) ? [] : rowsOf(n);
        if (!rows.length) return;
        const p = at(n), w = h * Math.max(...rows.map(textW)), tall = h * 1.1 * rows.length, places = [];
        [0.6 * m, h].forEach((far, k) => {
          const dx = dotR + far + w / 2, dy = dotR + far + tall / 2;
          [[dx, dy], [dx, -dy], [-dx, dy], [-dx, -dy], [dx, 0], [-dx, 0], [0, dy], [0, -dy]].forEach(([x, y], i) => places.push({ x: p.x + x, y: p.y + y, extra: k * 0.4 + i * 0.04 }));
        });
        const boxesOf = (q) => [{ x: q.x, y: q.y, w, h: tall, rot: 0 }], spot = places.find((q) => placer.isFree(boxesOf(q)[0], null)) || (few && asked.names && turn === all.length - 1 ? placer.best(places, boxesOf, null) : null);
        if (!spot) return;
        placer.add(boxesOf(spot)[0], 1, `label ${n.id}`);
        writeAt(n, rows, h, w, tall, spot);
      }));
      restOfJunctions = () => junctions.forEach((n) => {
        const rows = done.has(n.id) ? [] : rowsOf(n), h = small[0], w = h * Math.max(...rows.map(textW)), tall = h * 1.1 * rows.length;
        if (!rows.length) return;
        const spot = aside(at(n), dotR + 0.3 * h, w, tall, `label ${n.id}`, `node ${n.id}`, '0.15 0.22 0.32');
        if (spot) writeAt(n, rows, h, w, tall, spot);
      });
    }
    if (full) {
      drawn.forEach(nameAside);
      restOfJunctions();
      letters.concat(small).forEach((h) => drawn.forEach((p) => nameSize(p, p.plain, h)));
    } else restOfJunctions();
    if (o.told) Object.assign(o.told, { sheet: sheetName, upright, scale: scaleDenom, pipes: drawn.length, sized: named.size, whole: whole.size, junctions: junctions.length, written });
    s.push('Q'); // end viewport clip

    // 4. North Arrow (top-right inside frame)
    const nx = bx1 - 26, ny = by1 - 36;
    s.push('0.10 0.16 0.26 rg 0.10 0.16 0.26 RG 1.0 w');
    s.push(`${nx.toFixed(1)} ${(ny + 22).toFixed(1)} m ${(nx - 6).toFixed(1)} ${(ny + 4).toFixed(1)} l ${nx.toFixed(1)} ${(ny + 9).toFixed(1)} l ${(nx + 6).toFixed(1)} ${(ny + 4).toFixed(1)} l h B`);
    s.push(`BT /F2 9 Tf ${(nx - 3.5).toFixed(1)} ${(ny + 25).toFixed(1)} Td (N) Tj ET`);

    // 5. Legend, beside the map
    const lx = bx1 + 12, km = (m) => `${(m / 1000).toFixed(2)} km`;
    let ly = by1 - 12;
    const say = (text, font, size, x) => s.push(`BT /${font} ${size} Tf ${x.toFixed(2)} ${(ly - size * 0.35).toFixed(2)} Td (${pdfEsc(text)}) Tj ET`);
    const head = (text) => { s.push('0.06 0.12 0.22 rg'); say(text, 'F2', 8, lx); ly -= 14; };
    const row = (draw, text, note) => {
      if (ly < by0 + 10) return;
      draw({ x: lx + 12, y: ly });
      s.push('0.15 0.20 0.30 rg');
      say(text, 'F1', 7.2, lx + 30);
      if (note) say(note, 'F1', 7.2, PW - 46 - 3.7 * note.length);
      ly -= 12;
    };
    const stroke = (rgb, w, dash) => (p) => s.push(`0 J ${rgb} RG ${w.toFixed(2)} w ${dashes([{ x: p.x - 12, y: p.y }, { x: p.x + 12, y: p.y }], dash || [99])} S`);
    head('PIPES (size in mm, length)');
    sizes.forEach((z) => row(stroke(z.rgb, z.width), z.name, km(z.lengthM)));
    if (mains.length) {
      ly -= 5;
      head('RISING MAINS (tube well to tank)');
      const bySize = new Map();
      mains.forEach((r) => { const k = `${r.material || 'DI'} ${Math.round(Number(r.diameterMm) || 0)} mm`; bySize.set(k, (bySize.get(k) || 0) + (Number(r.lengthM) || 0)); });
      bySize.forEach((len, name) => row(stroke(RISING, 0.8 * m, [6, 2.5]), name, km(len)));
    }
    ly -= 5;
    head('SIGNS');
    if (sources.length) row(sourceMark, 'Overhead tank / source');
    if (wellAt.some(({ t }) => t.role !== 'standby')) row((p) => wellMark(p, false), 'Tube well (working)');
    if (wellAt.some(({ t }) => t.role === 'standby')) row((p) => wellMark(p, true), 'Tube well (standby)');
    row((p) => s.push(`0.08 0.50 0.24 rg ${circle(p, 2, 'f')}`), 'Junction');
    if (headed.length) row((p) => { stroke('0.02 0.52 0.78', 0.3 * m)(p); arrowHead({ x: p.x - 3, y: p.y }, { x: p.x + 4, y: p.y }, 1.6); }, 'Flow direction (results shown)');
    if (full) row(() => say([pipeNames && 'P-1', '110', o.lengths && '48m'].filter(Boolean).join('/'), 'F1', 6, lx), [pipeNames && 'Pipe', 'size in mm', o.lengths && 'length'].filter(Boolean).join(' / '));
    if (asked.levels) row(() => say('GL', 'F1', 6, lx + 8), 'Ground level (m)');
    if (asked.pressures) row(() => say('P', 'F1', 6, lx + 10), 'Pressure (m), results shown');
    if (pdfZones.length) row(stroke(hexToPdfRgb(pdfZones[0].color), 0.5 * m), 'Zone boundary (a colour each)');
    if (pdfZones.some((z) => (z.dmas || []).length > 1)) row((p) => dmaLine([{ x: p.x - 12, y: p.y }, { x: p.x + 12, y: p.y }]), 'DMA boundary');
    if ((network.zonePolys || []).length) row(stroke('0.68 0.08 0.34', 0.4 * m), 'Zone drawn by hand');
    if ((network.barriers || []).length) row(stroke('0.86 0.15 0.15', 0.7 * m), 'Drain / railway / barrier');

    // 6. Title Block & CRS Footer Strip
    s.push('0.96 0.98 1.00 rg 0.25 0.32 0.42 RG 0.7 w');
    s.push(`${bx0.toFixed(2)} 24 ${(PW - 92).toFixed(2)} 42 re B`);
    s.push('0.06 0.12 0.22 rg');
    const fitted = (text, size, each, room) => Math.min(size, room / (each * text.length)).toFixed(2); // smaller letters for a long line
    const heading = `${title}  [WATER SUPPLY - ${known ? 'GEOREFERENCED GeoPDF' : 'NOT GEOREFERENCED: PLACE NOT KNOWN'}]`;
    s.push(`BT /F2 ${fitted(heading, 11, 0.64, PW - 112)} Tf ${(bx0 + 10).toFixed(1)} 50 Td (${pdfEsc(heading)}) Tj ET`);
    s.push('0.22 0.30 0.42 rg');
    const place = known ? `CRS: WGS 84 / UTM Zone ${utmZone}${utmHemi} | Center: ${avgLat.toFixed(5)}N, ${avgLng.toFixed(5)}E` : 'No coordinates: give the place in WaterLite (Georef) for a map that knows it';
    const crsInfo = `${place} | ${known || frame.toScale ? `Scale ~ 1:${scaleDenom} on ${sheetName}` : 'Not to scale'} | Nodes: ${nodes.length} | Pipes: ${links.length} (${(totalLenM / 1000).toFixed(2)} km)`;
    s.push(`BT /F1 ${fitted(crsInfo, 8.2, 0.53, PW - 92 - 10 - 200)} Tf ${(bx0 + 10).toFixed(1)} 33 Td (${pdfEsc(crsInfo)}) Tj ET`);
    s.push(`BT /F1 7.5 Tf ${(PW - 46 - 190).toFixed(1)} 33 Td (Generated by WaterLite${known ? ' - ISO 32000-1 GeoPDF' : ''}) Tj ET`);

    const streamStr = s.join('\n');
    const wkt = buildUtmWkt(utmZone, utmHemi);
    const gpts = [
      cBL.lat.toFixed(7), cBL.lng.toFixed(7),
      cTL.lat.toFixed(7), cTL.lng.toFixed(7),
      cTR.lat.toFixed(7), cTR.lng.toFixed(7),
      cBR.lat.toFixed(7), cBR.lng.toFixed(7)
    ].join(' ');

    // Assemble standard PDF 1.7 objects with exact byte-offset xref table
    const objs = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(PW * U).toFixed(2)} ${(PH * U).toFixed(2)}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R${known ? ` /VP [ << /Type /Viewport /Name (WaterLite Georeferenced Map) /BBox [${[bx0, by0, bx1, by1].map((v) => (v * U).toFixed(2)).join(' ')}] /Measure << /Type /Measure /Subtype /GEO /Bounds [0 0 0 1 1 1 1 0] /GCS << /Type /PROJCS /WKT (${pdfEsc(wkt)}) >> /GPTS [${gpts}] /LPTS [0 0 0 1 1 1 1 0] >> >> ]` : ''} >>\nendobj\n`,
      `4 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}\nendstream\nendobj\n`,
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n'
    ];

    let pdf = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [0];
    // Encode with pure 1-byte Latin1 offsets (header comment is 4 bytes after %)
    const parts = ['%PDF-1.7\n%WL30\n'];
    let bytePos = parts[0].length;
    for (let i = 0; i < objs.length; i++) {
      offsets.push(bytePos);
      parts.push(objs[i]);
      bytePos += objs[i].length;
    }
    const xrefPos = bytePos;
    let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
      xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    parts.push(xref);
    pdf = parts.join('');

    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
    return bytes;
  }

  return {
    exportGeoPDF,
    SHEETS: Object.keys(SHEETS),
    buildUtmWkt
  };
});
