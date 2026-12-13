/**
 * WaterLite v3.0 — Zero-Dependency ISO 32000-1 Geospatial Vector PDF (GeoPDF) Exporter
 * Emits true A3 Landscape Vector PDF 1.7 with embedded /VP + /Measure (/Subtype /GEO, WGS84 UTM /PROJCS /WKT, /GPTS, /LPTS)
 * natively readable by QGIS, Adobe Acrobat, Global Mapper, Avenza Maps & WaterLite PDF Studio.
 */
(function (root, factory) {
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('../core/geo.js') : null);
  const api = factory(Geo);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.PdfWriter = api;
})(typeof self !== 'undefined' ? self : this, function (Geo) {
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

  function resolvePdfZones(zoning, sewerSelectedOpt) {
    if (!zoning) return [];
    if (Array.isArray(zoning.zones)) return zoning.zones;
    if (Array.isArray(zoning.subzones)) return zoning.subzones;
    if (Array.isArray(zoning.options) && zoning.options.length) {
      const opt = zoning.options.find((x) => x.id === (sewerSelectedOpt || zoning.recommendedId)) || zoning.options[0];
      return (opt && opt.subzones) || [];
    }
    return [];
  }

  function pipeDiaRgb(dia) {
    if (dia <= 110) return '0.02 0.52 0.78';
    if (dia <= 160) return '0.06 0.65 0.42';
    if (dia <= 250) return '0.85 0.47 0.02';
    if (dia <= 350) return '0.86 0.15 0.15';
    return '0.58 0.20 0.92';
  }

  function buildUtmWkt(zone, hemi) {
    const z = Math.max(1, Math.min(60, Math.round(zone || 44)));
    const isSouth = String(hemi || 'N').toUpperCase() === 'S';
    const cm = (z - 1) * 6 - 180 + 3;
    const fn = isSouth ? 10000000 : 0;
    const epsg = (isSouth ? 32700 : 32600) + z;
    return `PROJCS["WGS 84 / UTM zone ${z}${isSouth ? 'S' : 'N'}",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",${cm}],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",${fn}],UNIT["metre",1],AUTHORITY["EPSG","${epsg}"]]`;
  }

  /**
   * Export Georeferenced Vector PDF (GeoPDF) as Uint8Array
   */
  function exportGeoPDF(network, results, opts) {
    const o = opts || {};
    const isSewer = Boolean(o.isSewer);
    const title = String(o.title || (network && network.name) || 'WaterLite Georeferenced Network');
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    const geo = (network && network.georef && network.georef.enabled)
      ? network.georef
      : (Geo ? Geo.createDefaultGeo(network) : null);

    // Determine UTM Zone from network center
    let sumLat = 0, sumLng = 0, gCnt = 0;
    const sampleStep = Math.max(1, Math.floor(nodes.length / 80));
    for (let i = 0; i < nodes.length; i += sampleStep) {
      const gp = geo && Geo ? Geo.canvasToGeo(nodes[i].x, nodes[i].y, geo) : null;
      if (gp) { sumLat += gp.lat; sumLng += gp.lng; gCnt++; }
    }
    const avgLat = gCnt ? sumLat / gCnt : ((geo && geo.anchorLat) || 25.3176);
    const avgLng = gCnt ? sumLng / gCnt : ((geo && geo.anchorLng) || 82.9739);
    const utmZone = (geo && geo.zone) || Math.max(1, Math.min(60, Math.floor((avgLng + 180) / 6) + 1));
    const utmHemi = (geo && geo.hemi) || (avgLat >= 0 ? 'N' : 'S');

    const toUtm = (x, y) => {
      if (geo && Geo) {
        const gp = Geo.canvasToGeo(x, y, geo);
        if (gp) {
          const u = Geo.latLngToUtm(gp.lat, gp.lng, utmZone);
          return { e: u.easting, n: u.northing, lat: gp.lat, lng: gp.lng };
        }
      }
      return { e: x, n: -y, lat: avgLat, lng: avgLng };
    };

    // Compute exact UTM bounding box
    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    const nodeUtm = new Map();
    for (let i = 0; i < nodes.length; i++) {
      const u = toUtm(nodes[i].x, nodes[i].y);
      nodeUtm.set(nodes[i].id, u);
      if (u.e < minE) minE = u.e; if (u.e > maxE) maxE = u.e;
      if (u.n < minN) minN = u.n; if (u.n > maxN) maxN = u.n;
    }
    if (!Number.isFinite(minE)) { minE = 500000; maxE = 500500; minN = 2800000; maxN = 2800500; }
    const spanE = Math.max(20, maxE - minE);
    const spanN = Math.max(20, maxN - minN);
    // Add 7% padding around network inside map frame
    const padE = spanE * 0.07;
    const padN = spanN * 0.07;
    minE -= padE; maxE += padE; minN -= padN; maxN += padN;

    // A3 Landscape PDF page dimensions (pt: 1 pt = 1/72 in = 0.352778 mm)
    const PW = 1190.55;
    const PH = 841.89;
    const bx0 = 46, by0 = 74, bx1 = PW - 46, by1 = PH - 42;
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
    const mPerPaperM = (1000 / 0.3527778) / scalePtPerM;
    const scaleDenom = Math.max(10, Math.round(mPerPaperM));

    // Build PDF content stream
    const s = [];
    // Crisp white background & outer frame
    s.push('1 1 1 rg 0 0 1190.55 841.89 re f');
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
    for (let g = 0; g <= gridSteps; g++) {
      const eVal = Math.round(vMinE + (viewSpanE * g) / gridSteps);
      const nVal = Math.round(vMinN + (viewSpanN * g) / gridSteps);
      const gx = bx0 + (bw * g) / gridSteps;
      const gy = by0 + (bh * g) / gridSteps;
      s.push(`BT /F1 7 Tf ${(gx - 18).toFixed(2)} ${(by1 + 5).toFixed(2)} Td (${eVal}E) Tj ET`);
      s.push(`BT /F1 7 Tf 22 ${(gy - 2).toFixed(2)} Td (${nVal}N) Tj ET`);
    }

    // Clip to map viewport box before drawing network vectors
    s.push(`q ${bx0.toFixed(2)} ${by0.toFixed(2)} ${bw.toFixed(2)} ${bh.toFixed(2)} re W n`);

    // 1. Auto-Generated OZ / DMA / Sewer Sub-Zone Boundaries, Manual Zone Loops & Barriers
    const pdfZones = resolvePdfZones(o.zoning, o.sewerSelectedOpt);
    pdfZones.forEach((z) => {
      const rgb = hexToPdfRgb(z.color);
      const rings = (Array.isArray(z.rings) && z.rings.length) ? z.rings : (Array.isArray(z.hull) && z.hull.length >= 3 ? [z.hull] : []);
      rings.forEach((ring) => {
        if (!Array.isArray(ring) || ring.length < 3) return;
        s.push(`${rgb} RG 1.8 w [] 0 d`);
        ring.forEach((p, idx) => {
          const u = toUtm(p.x, p.y);
          s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
        });
        s.push('h S');
      });
      if (Array.isArray(z.dmas) && z.dmas.length > 1) {
        z.dmas.forEach((dma) => {
          const dRings = (Array.isArray(dma.rings) && dma.rings.length) ? dma.rings : (Array.isArray(dma.hull) && dma.hull.length >= 3 ? [dma.hull] : []);
          dRings.forEach((ring) => {
            if (!Array.isArray(ring) || ring.length < 3) return;
            s.push(`${rgb} RG 0.95 w [4 3] 0 d`);
            ring.forEach((p, idx) => {
              const u = toUtm(p.x, p.y);
              s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
            });
            s.push('h S');
          });
        });
        s.push('[] 0 d');
      }
      if (z.labelPt) {
        const lu = toUtm(z.labelPt.x, z.labelPt.y);
        const zTxt = z.ohtKl ? `${z.zoneId} (${z.ohtKl} KL)` : z.zoneId;
        s.push(`${rgb} rg BT /F2 8.5 Tf ${(toPdfX(lu.e) - 18).toFixed(2)} ${(toPdfY(lu.n) + 4).toFixed(2)} Td (${pdfEsc(zTxt)}) Tj ET`);
      }
    });
    (network.zonePolys || []).forEach((zp) => {
      const pts = zp.points || [];
      if (pts.length < 3) return;
      s.push('0.68 0.08 0.34 RG 1.1 w [] 0 d');
      pts.forEach((p, idx) => {
        const u = toUtm(p.x, p.y);
        s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
      });
      s.push('h S');
    });
    (network.barriers || []).forEach((br) => {
      const pts = br.points || [];
      if (pts.length < 2) return;
      s.push('0.86 0.15 0.15 RG 1.4 w');
      pts.forEach((p, idx) => {
        const u = toUtm(p.x, p.y);
        s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
      });
      s.push('S');
    });

    // 2. Pipes / Conduits colored by diameter
    s.push('1 J 1 j');
    let totalLenM = 0;
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      totalLenM += Number(l.length) || 0;
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) continue;
      const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
      const lw = l.diameter >= 300 ? 1.9 : l.diameter >= 200 ? 1.4 : 0.95;
      s.push(`${pipeDiaRgb(l.diameter || 150)} RG ${lw.toFixed(2)} w`);
      for (let k = 0; k < pts.length; k++) {
        const u = toUtm(pts[k].x, pts[k].y);
        s.push(`${toPdfX(u.e).toFixed(2)} ${toPdfY(u.n).toFixed(2)} ${k === 0 ? 'm' : 'l'}`);
      }
      s.push('S');
    }

    // 3. Nodes & Sources
    const dotR = nodes.length > 1500 ? 1.1 : nodes.length > 400 ? 1.8 : 2.6;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const u = nodeUtm.get(n.id);
      if (!u) continue;
      const px = toPdfX(u.e), py = toPdfY(u.n);
      if (n.type === 'reservoir' || n.type === 'tank' || n.type === 'outfall') {
        s.push('0.02 0.35 0.72 rg 0.08 0.14 0.25 RG 0.8 w');
        s.push(`${(px - 4.5).toFixed(2)} ${(py - 4.5).toFixed(2)} 9 9 re B`);
        s.push(`0.05 0.12 0.24 rg BT /F2 7.5 Tf ${(px + 6).toFixed(2)} ${(py + 3).toFixed(2)} Td (${pdfEsc(n.label || n.id)}) Tj ET`);
      } else {
        s.push('0.08 0.50 0.24 rg');
        s.push(`${(px - dotR).toFixed(2)} ${(py - dotR).toFixed(2)} ${(dotR * 2).toFixed(2)} ${(dotR * 2).toFixed(2)} re f`);
      }
    }

    // Labels for small/medium networks (< 350 nodes)
    if (nodes.length <= 350) {
      s.push('0.15 0.22 0.32 rg');
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.type !== 'junction') continue;
        const u = nodeUtm.get(n.id);
        if (!u) continue;
        s.push(`BT /F1 5.5 Tf ${(toPdfX(u.e) + 3).toFixed(2)} ${(toPdfY(u.n) + 2).toFixed(2)} Td (${pdfEsc(n.label || n.id)}) Tj ET`);
      }
    }
    s.push('Q'); // end viewport clip

    // 4. North Arrow (top-right inside frame)
    const nx = bx1 - 26, ny = by1 - 36;
    s.push('0.10 0.16 0.26 rg 0.10 0.16 0.26 RG 1.0 w');
    s.push(`${nx.toFixed(1)} ${(ny + 22).toFixed(1)} m ${(nx - 6).toFixed(1)} ${(ny + 4).toFixed(1)} l ${nx.toFixed(1)} ${(ny + 9).toFixed(1)} l ${(nx + 6).toFixed(1)} ${(ny + 4).toFixed(1)} l h B`);
    s.push(`BT /F2 9 Tf ${(nx - 3.5).toFixed(1)} ${(ny + 25).toFixed(1)} Td (N) Tj ET`);

    // 5. Title Block & CRS Footer Strip
    s.push('0.96 0.98 1.00 rg 0.25 0.32 0.42 RG 0.7 w');
    s.push(`${bx0.toFixed(2)} 24 ${bw.toFixed(2)} 42 re B`);
    s.push('0.06 0.12 0.22 rg');
    s.push(`BT /F2 11 Tf ${(bx0 + 10).toFixed(1)} 50 Td (${pdfEsc(title)}  [${isSewer ? 'GRAVITY SEWER' : 'WATER SUPPLY'} - GEOREFERENCED GeoPDF]) Tj ET`);
    s.push('0.22 0.30 0.42 rg');
    const crsInfo = `CRS: WGS 84 / UTM Zone ${utmZone}${utmHemi} | Center: ${avgLat.toFixed(5)}N, ${avgLng.toFixed(5)}E | Scale ~ 1:${scaleDenom} | Nodes: ${nodes.length} | Pipes: ${links.length} (${(totalLenM / 1000).toFixed(2)} km)`;
    s.push(`BT /F1 8.2 Tf ${(bx0 + 10).toFixed(1)} 33 Td (${pdfEsc(crsInfo)}) Tj ET`);
    s.push(`BT /F1 7.5 Tf ${(bx1 - 210).toFixed(1)} 33 Td (Generated by WaterLite v3.0 - ISO 32000-1 GeoPDF) Tj ET`);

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
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW.toFixed(2)} ${PH.toFixed(2)}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R /VP [ << /Type /Viewport /Name (WaterLite Georeferenced Map) /BBox [${bx0.toFixed(2)} ${by0.toFixed(2)} ${bx1.toFixed(2)} ${by1.toFixed(2)}] /Measure << /Type /Measure /Subtype /GEO /Bounds [0 0 0 1 1 1 1 0] /GCS << /Type /PROJCS /WKT (${pdfEsc(wkt)}) >> /GPTS [${gpts}] /LPTS [0 0 0 1 1 1 1 0] >> >> ] >>\nendobj\n`,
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
    buildUtmWkt
  };
});
