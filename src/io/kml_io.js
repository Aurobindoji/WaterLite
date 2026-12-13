/**
 * WaterLite v3.0 — Full KML & KMZ Round-Trip Import + Selective 11-Folder KML/KMZ Export
 * Zero-dependency UMD module (Browser + Tauri v2 + Node.js)
 */
(function (root, factory) {
  const Geo = (root.WaterLiteGeo) || (typeof require === 'function' ? require('../core/geo.js') : null);
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('./xlsx_builder.js') : null);
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../core/spatial.js') : null);
  const api = factory(Geo, Xlsx, Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Kml = api;
})(typeof self !== 'undefined' ? self : this, function (Geo, Xlsx, Spatial) {
  'use strict';

  const escXml = Spatial && Spatial.escXml
    ? Spatial.escXml
    : (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function defaultGeo(network) {
    return (network && network.georef && network.georef.enabled)
      ? network.georef
      : { enabled: true, mode: 'anchor', zone: 44, hemisphere: 'N', anchorLat: 25.3176, anchorLng: 82.9739, anchorX: 100, anchorY: 200, metersPerPixel: 1.0 };
  }

  function pipeDiaKmlColor(dia) {
    if (dia <= 110) return 'ff38bdf8';
    if (dia <= 160) return 'ff10b981';
    if (dia <= 250) return 'fff59e0b';
    if (dia <= 350) return 'ffef4444';
    return 'ffa855f7';
  }

  const ALL_FOLDERS = [
    'network', 'junctions', 'tanks', 'tubewells', 'valves',
    'prv', 'zones', 'dma', 'wards', 'barriers', 'arrows'
  ];

  /**
   * Selective 11-Folder KML Export (and optional KMZ via Xlsx.buildZip)
   */
  function exportKML(network, results, zoning, opts) {
    const o = opts || {};
    const folders = new Set(Array.isArray(o.folders) && o.folders.length ? o.folders : ALL_FOLDERS);
    const geo = defaultGeo(network);
    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const toLL = (x, y) => (Geo && Geo.canvasToGeo ? Geo.canvasToGeo(x, y, geo) : { lat: 25.3176 + y * 1e-5, lng: 82.9739 + x * 1e-5 });

    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<kml xmlns="http://www.opengis.net/kml/2.2">');
    out.push('<Document>');
    out.push(`  <name>${escXml(network.name || 'WaterLite v3 Network')}</name>`);

    // Styles
    const lineStyles = [
      ['pipe_s', 'ff38bdf8', 2.4], ['pipe_m', 'ff10b981', 3.0],
      ['pipe_l', 'fff59e0b', 3.6], ['pipe_xl', 'ffef4444', 4.4],
      ['pipe_rm', 'ffec4899', 3.5], ['barrier_st', 'ff2626dc', 4.0],
      ['zone_poly', 'ff0284c7', 2.5], ['ward_poly', 'ff16a34a', 2.0]
    ];
    lineStyles.forEach(([id, col, w]) => {
      out.push(`  <Style id="${id}"><LineStyle><color>${col}</color><width>${w}</width></LineStyle><PolyStyle><color>33${col.slice(2)}</color></PolyStyle></Style>`);
    });
    const showJuncLbl = o.showJunctionLabels !== false;
    const ptStyles = [
      ['pt_junc', 'ff16a34a', 0.55, showJuncLbl ? 0.75 : 0],
      ['pt_oht', 'ff0284c7', 1.15, 0.95],
      ['pt_tw', 'ff9333ea', 1.0, 0.85],
      ['pt_prv', 'ffec4899', 1.0, 0.85]
    ];
    ptStyles.forEach(([id, col, sc, lblSc]) => {
      out.push(`  <Style id="${id}"><IconStyle><color>${col}</color><scale>${sc}</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle><LabelStyle><scale>${lblSc}</scale></LabelStyle></Style>`);
    });

    // 1. Network pipes (size-colored)
    if (folders.has('network')) {
      out.push('  <Folder><name>Network Pipes (Size-Colored)</name>');
      links.filter((l) => l.type === 'pipe').forEach((l) => {
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (!a || !b) return;
        const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b]).map((p) => {
          const g = toLL(p.x, p.y);
          return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`;
        });
        const lr = results && results.linkResults ? results.linkResults[l.id] : null;
        const st = l.diameter <= 110 ? 'pipe_s' : l.diameter <= 160 ? 'pipe_m' : l.diameter <= 250 ? 'pipe_l' : 'pipe_xl';
        const desc = `Ø${l.diameter}mm ${escXml(l.material || '')} • L=${Number(l.length || 0).toFixed(1)}m` +
          (lr ? ` • Q=${Math.abs(lr.flowLps || 0).toFixed(2)} L/s • V=${(lr.velocity || 0).toFixed(2)} m/s` : '');
        out.push(`    <Placemark><name>${escXml(l.label)} (Ø${l.diameter})</name><styleUrl>#${st}</styleUrl><description>${desc}</description><LineString><tessellate>1</tessellate><coordinates>${pts.join(' ')}</coordinates></LineString></Placemark>`);
      });
      out.push('  </Folder>');
    }

    // 2. Junctions / Manholes
    if (folders.has('junctions')) {
      out.push('  <Folder><name>Junctions / Manholes</name>');
      nodes.filter((n) => n.type === 'junction').forEach((n) => {
        const g = toLL(n.x, n.y);
        const nr = results && results.nodeResults ? results.nodeResults[n.id] : null;
        const desc = `GL=${Number(n.elevation || 0).toFixed(2)}m • Demand=${Number(n.demand || 0).toFixed(3)} L/s` +
          (nr && nr.pressure != null ? ` • Pressure=${nr.pressure.toFixed(2)}m` : '');
        out.push(`    <Placemark><name>${escXml(n.label)}</name><styleUrl>#pt_junc</styleUrl><description>${desc}</description><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},${Number(n.elevation || 0).toFixed(2)}</coordinates></Point></Placemark>`);
      });
      out.push('  </Folder>');
    }

    // 3. Tanks / OHT / Reservoirs / STP
    if (folders.has('tanks')) {
      out.push('  <Folder><name>OHT / ESR / Reservoirs / STP</name>');
      nodes.filter((n) => n.type !== 'junction').forEach((n) => {
        const g = toLL(n.x, n.y);
        out.push(`    <Placemark><name>${escXml(n.label)}</name><styleUrl>#pt_oht</styleUrl><description>${escXml(n.type.toUpperCase())} • GL=${Number(n.elevation || 0).toFixed(2)}m</description><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},${Number(n.elevation || 0).toFixed(2)}</coordinates></Point></Placemark>`);
      });
      out.push('  </Folder>');
    }

    // 4. Valves & PRVs
    if (folders.has('valves') || folders.has('prv')) {
      const valves = links.filter((l) => l.type === 'valve' || l.status === 'closed');
      if (valves.length) {
        out.push('  <Folder><name>Valves &amp; PRVs</name>');
        valves.forEach((v) => {
          const a = nodeMap.get(v.from), b = nodeMap.get(v.to);
          if (!a || !b) return;
          const g = toLL((a.x + b.x) / 2, (a.y + b.y) / 2);
          out.push(`    <Placemark><name>${escXml(v.label)} (${v.valveType || 'ISO'})</name><styleUrl>#pt_prv</styleUrl><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},0</coordinates></Point></Placemark>`);
        });
        out.push('  </Folder>');
      }
    }

    // 5. Zones / Zone Loops
    if (folders.has('zones') && Array.isArray(network.zonePolys) && network.zonePolys.length) {
      out.push('  <Folder><name>Operational Zones (OZ)</name>');
      network.zonePolys.forEach((zp) => {
        if (!Array.isArray(zp.points) || zp.points.length < 3) return;
        const ring = zp.points.concat([zp.points[0]]).map((p) => { const g = toLL(p.x, p.y); return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`; }).join(' ');
        out.push(`    <Placemark><name>${escXml(zp.name || zp.id)}</name><styleUrl>#zone_poly</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
      });
      out.push('  </Folder>');
    }

    // 6. Wards
    if (folders.has('wards') && Array.isArray(network.wardsPoly) && network.wardsPoly.length) {
      out.push('  <Folder><name>Wards</name>');
      network.wardsPoly.forEach((wp) => {
        if (!Array.isArray(wp.points) || wp.points.length < 3) return;
        const ring = wp.points.concat([wp.points[0]]).map((p) => { const g = toLL(p.x, p.y); return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`; }).join(' ');
        out.push(`    <Placemark><name>${escXml(wp.name || wp.id)} (Pop ${wp.pop || 0})</name><styleUrl>#ward_poly</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
      });
      out.push('  </Folder>');
    }

    // 7. Barriers
    if (folders.has('barriers') && Array.isArray(network.barriers) && network.barriers.length) {
      out.push('  <Folder><name>Barriers</name>');
      network.barriers.forEach((br) => {
        if (!Array.isArray(br.points) || br.points.length < 2) return;
        const pts = br.points.map((p) => { const g = toLL(p.x, p.y); return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`; }).join(' ');
        out.push(`    <Placemark><name>${escXml(br.name || br.id)}</name><styleUrl>#barrier_st</styleUrl><LineString><coordinates>${pts}</coordinates></LineString></Placemark>`);
      });
      out.push('  </Folder>');
    }

    out.push('</Document></kml>');
    return out.join('\n');
  }

  function exportKMZ(network, results, zoning, opts) {
    const kml = exportKML(network, results, zoning, opts);
    return Xlsx.buildZip([{ name: 'doc.kml', data: kml }]);
  }

  /**
   * Parse KML XML string (or KMZ Uint8Array) into WaterLite map layers:
   * roads[], boundaries[], wardsPoly[], spots[], nodes(OHT/STP)[], barriers[]
   */
  function parseKML(kmlInput, targetGeo) {
    let xmlText = '';
    if (kmlInput instanceof Uint8Array && Xlsx) {
      const entries = Xlsx.readStoredZipEntries(kmlInput);
      for (const [k, v] of entries.entries()) {
        if (k.toLowerCase().endsWith('.kml')) { xmlText = Xlsx.decodeUtf8(v); break; }
      }
    } else {
      xmlText = String(kmlInput || '');
    }

    const placemarks = [];
    const pmRe = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi;
    let m;
    while ((m = pmRe.exec(xmlText)) !== null) {
      const body = m[1];
      const nameM = body.match(/<name>([\s\S]*?)<\/name>/i);
      const name = nameM ? nameM[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
      const descM = body.match(/<description>([\s\S]*?)<\/description>/i);
      const desc = descM ? descM[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
      const coordM = body.match(/<coordinates>([\s\S]*?)<\/coordinates>/i);
      if (!coordM) continue;
      const ptsLL = coordM[1].trim().split(/\s+/).map((tok) => {
        const parts = tok.split(',').map(Number);
        return parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])
          ? { lng: parts[0], lat: parts[1], z: Number.isFinite(parts[2]) ? parts[2] : 0 }
          : null;
      }).filter(Boolean);
      if (!ptsLL.length) continue;
      const geomType = /<Polygon\b/i.test(body) ? 'polygon' : /<LineString\b/i.test(body) ? 'line' : 'point';
      placemarks.push({ name, desc, geomType, ptsLL });
    }

    if (!placemarks.length) return { ok: false, error: 'No valid KML placemarks found', roads: [], wardsPoly: [], spots: [], boundaries: [], barriers: [], sources: [] };

    // Auto anchor from first coordinate if targetGeo not given
    const first = placemarks[0].ptsLL[0];
    const geo = targetGeo && targetGeo.enabled
      ? targetGeo
      : { enabled: true, mode: 'anchor', zone: 44, hemisphere: 'N', anchorLat: first.lat, anchorLng: first.lng, anchorX: 400, anchorY: 280, metersPerPixel: 1.0 };

    const toXY = (pt) => (Geo && Geo.geoToCanvas ? Geo.geoToCanvas(pt.lat, pt.lng, geo) : { x: 400 + (pt.lng - first.lng) * 100000, y: 280 - (pt.lat - first.lat) * 111000 });

    const roads = [], boundaries = [], wardsPoly = [], spots = [], barriers = [], sources = [];

    placemarks.forEach((pm, idx) => {
      const lname = pm.name.toLowerCase();
      const pts = pm.ptsLL.map((p) => { const c = toXY(p); return { x: Number(c.x.toFixed(2)), y: Number(c.y.toFixed(2)), z: p.z }; });

      if (pm.geomType === 'line') {
        if (lname.includes('barrier') || lname.includes('rail') || lname.includes('highway') || lname.includes('canal')) {
          barriers.push({ id: `BR-${idx + 1}`, name: pm.name || `Barrier ${idx + 1}`, points: pts });
        } else {
          roads.push({ id: `RD-${idx + 1}`, name: pm.name || `Road ${idx + 1}`, points: pts });
        }
      } else if (pm.geomType === 'polygon') {
        if (lname.includes('bound')) {
          boundaries.push({ id: `BND-${idx + 1}`, name: pm.name || 'Boundary', points: pts });
        } else {
          const popM = (pm.name + ' ' + pm.desc).match(/(?:pop|population|आबादी)\D{0,6}(\d[\d,]*)/i);
          const popVal = popM ? parseInt(popM[1].replace(/,/g, ''), 10) : 15000;
          wardsPoly.push({ id: `WD-${idx + 1}`, no: wardsPoly.length + 1, name: pm.name || `Ward ${wardsPoly.length + 1}`, pop: popVal, points: pts });
        }
      } else {
        const p0 = pts[0];
        if (lname.includes('oht') || lname.includes('esr') || lname.includes('tank') || lname.includes('stp') || lname.includes('outfall')) {
          sources.push({
            id: `SRC-${idx + 1}`,
            type: lname.includes('tank') ? 'tank' : 'reservoir',
            label: pm.name || `OHT-${sources.length + 1}`,
            x: p0.x, y: p0.y,
            elevation: p0.z || 100,
            head: (p0.z || 100) + 22
          });
        } else {
          const glM = (pm.name + ' ' + pm.desc).match(/(-?\d+(?:\.\d+)?)/);
          const glVal = p0.z > 1 ? p0.z : (glM ? parseFloat(glM[1]) : 100);
          spots.push({ id: `SP-${idx + 1}`, label: pm.name || `GL ${glVal}`, x: p0.x, y: p0.y, gl: Number(glVal.toFixed(2)) });
        }
      }
    });

    return { ok: true, geo, count: placemarks.length, roads, boundaries, wardsPoly, spots, barriers, sources };
  }

  return {
    ALL_FOLDERS,
    exportKML,
    exportKMZ,
    parseKML,
    pipeDiaKmlColor
  };
});
