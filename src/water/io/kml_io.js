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

  const { escXml } = Spatial;

  function pipeDiaKmlColor(dia) {
    if (dia <= 110) return 'ff38bdf8';
    if (dia <= 160) return 'ff10b981';
    if (dia <= 250) return 'fff59e0b';
    if (dia <= 350) return 'ffef4444';
    return 'ffa855f7';
  }

  function hexToKmlColor(hex, alphaHex) {
    const h = String(hex || '#0284c7').replace('#', '');
    if (h.length !== 6) return `${alphaHex || 'ff'}c78402`;
    const r = h.slice(0, 2), g = h.slice(2, 4), b = h.slice(4, 6);
    return `${alphaHex || 'ff'}${b}${g}${r}`.toLowerCase();
  }

  function resolveKmlZoning(zoning) {
    return zoning && Array.isArray(zoning.zones) ? { zones: zoning.zones, valves: zoning.boundaryValves || [] } : { zones: [], valves: [] };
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
    const geo = Geo.geoOf(network), known = Geo.placeKnown(geo);
    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const toLL = (x, y) => Geo.canvasToGeo(x, y, geo);

    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<kml xmlns="http://www.opengis.net/kml/2.2">');
    out.push('<Document>');
    out.push(`  <name>${escXml(network.name || 'WaterLite v3 Network')}${known ? '' : ' (PLACE NOT KNOWN)'}</name>`);
    if (!known) out.push('  <description>The network has no coordinates of its own. It stands here at an assumed place, not where the town is. Give its place in WaterLite (Georef) and make this file again.</description>');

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
    const zInfo = resolveKmlZoning(zoning);
    // Per-zone dynamic KML styles (ABGR format with subtle translucent fill!)
    zInfo.zones.forEach((z, idx) => {
      const lineCol = hexToKmlColor(z.color, 'ff');
      const fillCol = hexToKmlColor(z.color, '28');
      const dmaLine = hexToKmlColor(z.color, 'cc');
      const dmaFill = hexToKmlColor(z.color, '14');
      out.push(`  <Style id="oz_st_${idx}"><LineStyle><color>${lineCol}</color><width>3.0</width></LineStyle><PolyStyle><color>${fillCol}</color></PolyStyle></Style>`);
      out.push(`  <Style id="dma_st_${idx}"><LineStyle><color>${dmaLine}</color><width>1.6</width></LineStyle><PolyStyle><color>${dmaFill}</color></PolyStyle></Style>`);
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
        out.push(`    <Placemark><name>${escXml(n.label)}</name><styleUrl>#pt_oht</styleUrl><description>${escXml(n.type.toUpperCase())}${n.ohtCapKl ? ` • ${n.ohtCapKl} KL @${n.stagingM || 18}m` : ''} • GL=${Spatial.groundOf(n).toFixed(2)}m</description><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},${Number(n.elevation || 0).toFixed(2)}</coordinates></Point></Placemark>`);
      });
      (network.tubewells || []).forEach((tw) => {
        const g = toLL(tw.x, tw.y);
        out.push(`    <Placemark><name>${escXml(tw.label)}</name><styleUrl>#pt_oht</styleUrl><description>Tubewell (${tw.isCampusTw ? 'ESR Campus' : `${tw.distFromEsrM || 200}m away`}) • ${tw.dischargeLpm || 1500} LPM • GL=${Number(tw.gl || 100).toFixed(2)}m</description><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},${Number(tw.gl || 100).toFixed(2)}</coordinates></Point></Placemark>`);
      });
      (network.risingMains || []).forEach((rm) => {
        const pts = (rm.points || []).map((p) => { const g = toLL(p.x, p.y); return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`; });
        if (pts.length >= 2) {
          out.push(`    <Placemark><name>${escXml(rm.label)} (Ø${rm.diameterMm || 200})</name><styleUrl>#pipe_l</styleUrl><description>Rising Main • ${escXml(rm.material || 'DI')} • L=${rm.lengthM || 0}m • TDH=${rm.tdhM || 0}m • Surge=${rm.maxPressureHeadM || 0}m</description><LineString><tessellate>1</tessellate><coordinates>${pts.join(' ')}</coordinates></LineString></Placemark>`);
        }
      });
      out.push('  </Folder>');
    }

    // 4. Valves, PRVs & Zoning Boundary Isolation Valves
    if (folders.has('valves') || folders.has('prv')) {
      const valves = links.filter((l) => l.type === 'valve' || l.status === 'closed');
      const closedIds = new Set(valves.map((v) => v.id));
      const extraZValves = zInfo.valves.filter((v) => !closedIds.has(v.linkId));
      if (valves.length || extraZValves.length) {
        out.push('  <Folder><name>Valves &amp; PRVs</name>');
        valves.forEach((v) => {
          const a = nodeMap.get(v.from), b = nodeMap.get(v.to);
          if (!a || !b) return;
          const g = toLL((a.x + b.x) / 2, (a.y + b.y) / 2);
          out.push(`    <Placemark><name>${escXml(v.label)} (${v.valveType || 'ISO'})</name><styleUrl>#pt_prv</styleUrl><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},0</coordinates></Point></Placemark>`);
        });
        extraZValves.forEach((v) => {
          const g = toLL(v.x, v.y);
          out.push(`    <Placemark><name>${escXml(v.label)} (${v.kind} Boundary Valve)</name><styleUrl>#pt_prv</styleUrl><description>${escXml(v.fromLabel)} / ${escXml(v.toLabel)}</description><Point><coordinates>${g.lng.toFixed(6)},${g.lat.toFixed(6)},0</coordinates></Point></Placemark>`);
        });
        out.push('  </Folder>');
      }
    }

    // 5. Auto-Generated Operational Zones (OZ) + Manual Zone Loops
    const emitRingsGeom = (rings) => {
      const valid = (rings || []).filter((r) => Array.isArray(r) && r.length >= 3);
      if (!valid.length) return '';
      const polys = valid.map((pts) => {
        const ringStr = pts.concat([pts[0]]).map((p) => {
          const g = toLL(p.x, p.y);
          return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`;
        }).join(' ');
        return `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${ringStr}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
      });
      return polys.length === 1 ? polys[0] : `<MultiGeometry>${polys.join('')}</MultiGeometry>`;
    };

    const hasManualZones = Array.isArray(network.zonePolys) && network.zonePolys.length > 0;
    if (folders.has('zones') && (zInfo.zones.length || hasManualZones)) {
      out.push(`  <Folder><name>Operational Zones (OZ)</name>`);
      zInfo.zones.forEach((z, idx) => {
        const rings = (Array.isArray(z.rings) && z.rings.length) ? z.rings : (Array.isArray(z.hull) && z.hull.length >= 3 ? [z.hull] : []);
        const geom = emitRingsGeom(rings);
        if (!geom) return;
        const desc = `Pop: ${(z.pop || 0).toLocaleString()} • HSC: ${(z.hsc || 0).toLocaleString()} • Demand: ${z.demandMld || 0} MLD • OHT: ${Spatial.zoneKl(network, z)} KL @ ${Spatial.zoneStaging(network, z)}m • CWR: ${z.cwrKl || 0} KL • Area: ${z.areaHa || 0} ha`;
        out.push(`    <Placemark><name>${escXml(z.zoneId)}${z.ohtKl ? ` (${Spatial.zoneKl(network, z)} KL)` : ''}</name><styleUrl>#oz_st_${idx}</styleUrl><description>${desc}</description>${geom}</Placemark>`);
      });
      if (hasManualZones) {
        network.zonePolys.forEach((zp) => {
          if (!Array.isArray(zp.points) || zp.points.length < 3) return;
          const ring = zp.points.concat([zp.points[0]]).map((p) => { const g = toLL(p.x, p.y); return `${g.lng.toFixed(6)},${g.lat.toFixed(6)},0`; }).join(' ');
          out.push(`    <Placemark><name>${escXml(zp.name || zp.id)}</name><styleUrl>#zone_poly</styleUrl><Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
        });
      }
      out.push('  </Folder>');
    }

    // 5b. DMA Sub-Zones Folder
    if (folders.has('dma') && zInfo.zones.length) {
      const dmaItems = [];
      zInfo.zones.forEach((z, idx) => {
        (z.dmas || []).forEach((d) => {
          const rings = (Array.isArray(d.rings) && d.rings.length) ? d.rings : (Array.isArray(d.hull) && d.hull.length >= 3 ? [d.hull] : []);
          const geom = emitRingsGeom(rings);
          if (geom) dmaItems.push({ d, idx, geom });
        });
      });
      if (dmaItems.length) {
        out.push('  <Folder><name>DMA Sub-Zones</name>');
        dmaItems.forEach(({ d, idx, geom }) => {
          const desc = `Zone: ${escXml(d.zoneId)} • Pop: ${(d.pop || 0).toLocaleString()} • HSC: ${(d.hsc || 0).toLocaleString()} • Area: ${d.areaHa || 0} ha`;
          out.push(`    <Placemark><name>${escXml(d.dmaId)}</name><styleUrl>#dma_st_${idx}</styleUrl><description>${desc}</description>${geom}</Placemark>`);
        });
        out.push('  </Folder>');
      }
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

  function pickKmlTextFromZipEntries(entries) {
    if (!entries || !entries.size) return '';
    // Concatenate doc.kml + any nested .kml files inside the KMZ (handles multi-KML NetworkLink archives!)
    const parts = [];
    for (const [k, v] of entries.entries()) {
      const lk = String(k || '').toLowerCase();
      if (!lk.endsWith('.kml')) continue;
      const txt = Xlsx ? Xlsx.decodeUtf8(v) : new TextDecoder('utf-8').decode(v);
      if (lk === 'doc.kml' || lk.endsWith('/doc.kml')) parts.unshift(txt);
      else parts.push(txt);
    }
    return parts.join('\n');
  }

  function looksLikePlainXml(bytes) {
    if (!bytes || bytes.length < 5) return false;
    let i = 0;
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3; // UTF-8 BOM
    while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
    return i < bytes.length && bytes[i] === 0x3c; // '<'
  }

  /** The points of a <coordinates> text; `unread` is told how many of them cannot be read. */
  function parseCoordStr(raw, unread) {
    const all = String(raw || '').trim().split(/\s+/), pts = all.map((tok) => {
      const parts = tok.split(',').map(Number);
      return parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])
        ? { lng: parts[0], lat: parts[1], z: Number.isFinite(parts[2]) ? parts[2] : 0 }
        : null;
    }).filter(Boolean);
    if (unread && all[0] !== '' && pts.length < all.length) unread(all.length - pts.length);
    return pts;
  }

  /**
   * Core KML XML -> WaterLite map layers parser:
   * Handles <MultiGeometry>, <Polygon>, <LineString>, <Point>, <gx:Track>, exact WGS84 UTM/Anchor georef!
   */
  const ZONE_PALETTE = [
    '#0284c7', '#16a34a', '#ea580c', '#9333ea', '#0d9488', '#dc2626',
    '#ca8a04', '#4f46e5', '#db2777', '#059669', '#2563eb', '#b45309'
  ];

  // Parse KML aabbggrr color -> vivid #rrggbb only if genuinely saturated & mid-tone (avoids pale/gray ArcGIS fills!)
  function kmlAbgrToVividHex(abgr) {
    const s = String(abgr || '').trim().replace(/^#/, '');
    if (s.length !== 8 || !/^[0-9a-f]{8}$/i.test(s)) return null;
    const a = parseInt(s.slice(0, 2), 16);
    if (a < 40) return null;
    const b = parseInt(s.slice(2, 4), 16);
    const g = parseInt(s.slice(4, 6), 16);
    const r = parseInt(s.slice(6, 8), 16);
    const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
    const l = (max + min) / 2;
    const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
    // Reject neutral grays, pale pastels & bright yellows (high luminance > 160 fails contrast on white pills!)
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (sat < 0.42 || l > 0.56 || l < 0.16 || lum > 160) return null;
    const hex = (v) => v.toString(16).padStart(2, '0');
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  }

  // The elements <tag ...>inner</tag> of a text, one after the other. Every character is read once: a pattern that looks for the
  // end of each element anew needs minutes on a damaged file in which the ends are missing.
  const OPEN_RE = new Map(), CLOSE_RE = new Map();
  const tagRe = (cache, tag, make) => { if (!cache.has(tag)) cache.set(tag, make()); return cache.get(tag); };
  function elements(text, tag, max = Infinity) {
    const open = tagRe(OPEN_RE, tag, () => new RegExp(`<${tag}\\b([^<>]*)>`, 'gi')), close = tagRe(CLOSE_RE, tag, () => new RegExp(`</${tag}>`, 'gi'));
    const out = [];
    let pos = 0;
    while (out.length < max) {
      open.lastIndex = pos;
      const a = open.exec(text);
      if (!a) break;
      close.lastIndex = open.lastIndex;
      const b = close.exec(text);
      if (!b) break;
      out.push({ attrs: a[1], inner: text.slice(a.index + a[0].length, b.index) });
      pos = b.index + b[0].length;
    }
    return out;
  }
  // Text inside the first <tag>, or null
  const inside = (text, tag) => { const e = elements(text, tag, 1)[0]; return e ? e.inner : null; };
  // The first <color> after a <PolyStyle> or <LineStyle>
  function styleColor(body, tag) {
    const at = body.search(tag === 'PolyStyle' ? /<PolyStyle\b[^<>]*>/i : /<LineStyle\b[^<>]*>/i);
    return at < 0 ? undefined : (body.slice(at).match(/<color>([^<]+)<\/color>/i) || [])[1];
  }

  function extractKmlStyleColors(xmlText) {
    const styleCol = new Map();
    const idOf = (attrs) => (attrs.match(/id=["']([^"']+)["']/i) || [])[1];
    elements(xmlText, 'Style').forEach(({ attrs, inner }) => {
      const id = idOf(attrs), vivid = id && (kmlAbgrToVividHex(styleColor(inner, 'PolyStyle')) || kmlAbgrToVividHex(styleColor(inner, 'LineStyle')));
      if (vivid) styleCol.set(id, vivid);
    });
    elements(xmlText, 'StyleMap').forEach(({ attrs, inner }) => {
      const id = idOf(attrs), at = inner.search(/<key>\s*normal\s*<\/key>/i), url = /<styleUrl>\s*#?([^<\s]+)\s*<\/styleUrl>/i;
      const normM = (at >= 0 && inner.slice(at).match(url)) || inner.match(url);
      if (id && normM && styleCol.has(normM[1])) styleCol.set(id, styleCol.get(normM[1]));
    });
    return styleCol;
  }

  function withoutComments(text) {
    const out = [];
    let pos = 0;
    for (;;) {
      const a = text.indexOf('<!--', pos), b = a < 0 ? -1 : text.indexOf('-->', a + 4);
      if (b < 0) break;
      out.push(text.slice(pos, a));
      pos = b + 3;
    }
    return out.length ? out.join('') + text.slice(pos) : text;
  }

  function parseKMLXml(xmlText, targetGeo, opts) {
    const o = opts || {};
    const text = withoutComments(String(xmlText || ''));
    const styleColors = extractKmlStyleColors(text);
    const cleanTagText = (raw) => Spatial.unescXml(String(raw || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^<>]+>/g, '')).trim();
    const fallbackDocName = String(o.fileName || '').replace(/\.(kml|kmz)$/i, '').trim() || 'KML Layers';

    // Walk <Document> / <Folder> container hierarchy so every Placemark keeps its exact Google Earth layer path!
    const placemarks = [];
    const stack = [];
    let folderSeq = 0;
    let pmSeq = 0;
    const MAX_DEPTH = 60; // folders inside folders; no real file comes near it
    let deeper = 0, morePlacemarks = true;
    const Check = (globalThis.WL && globalThis.WL.ImportCheck) || require('./import_check.js'), notes = []; // what the file has and could not be taken
    const tell = (what, names, hi, en) => { if (names.length) notes.push(Check.note(what, Check.listed(names), null, null, hi(names.length, Check.listed(names)), en(names.length, Check.listed(names)))); };
    const unreadIn = new Map();
    let cutAt = /<kml\b/i.test(text) && !/<\/kml\s*>/i.test(text) ? '' : null; // the file ends before its own end
    const tokRe = /<(Document|Folder)\b[^<>]*>|<\/(Document|Folder)>|<Placemark\b[^<>]*>/gi, pmEndRe = /<\/Placemark>/gi;
    let m;
    while ((m = tokRe.exec(text)) !== null) {
      if (m[1]) {
        if (stack.length >= MAX_DEPTH) { deeper++; continue; }
        const tag = m[1].toLowerCase();
        const afterPos = tokRe.lastIndex;
        // Peek ahead only up to the next nested container / Placemark to read this container's own <name>
        const rest = text.slice(afterPos, afterPos + 1200);
        const stopIdx = rest.search(/<(?:Folder|Document|Placemark)\b|<\/(?:Folder|Document)>/i);
        const headSlice = stopIdx >= 0 ? rest.slice(0, stopIdx) : rest;
        const cname = cleanTagText(inside(headSlice, 'name'));
        stack.push({
          tag,
          name: cname || (tag === 'folder' ? `Folder ${++folderSeq}` : fallbackDocName)
        });
        continue;
      }
      if (m[2]) {
        if (deeper > 0) { deeper--; continue; }
        const closeTag = m[2].toLowerCase();
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].tag === closeTag) { stack.splice(k, 1); break; }
        }
        continue;
      }

      // Matched <Placemark>...</Placemark>
      if (!morePlacemarks) continue;
      pmEndRe.lastIndex = tokRe.lastIndex;
      const pmEnd = pmEndRe.exec(text);
      if (!pmEnd) { morePlacemarks = false; cutAt = cleanTagText(inside(text.slice(tokRe.lastIndex, tokRe.lastIndex + 2000), 'name')) || '?'; continue; } // cut off: nothing after it is a whole one either
      const body = text.slice(tokRe.lastIndex, pmEnd.index);
      tokRe.lastIndex = pmEndRe.lastIndex;
      const name = cleanTagText(inside(body, 'name'));
      const desc = cleanTagText(inside(body, 'description'));
      const stUrlM = body.match(/<styleUrl>\s*#?([^<\s]+)\s*<\/styleUrl>/i);
      const styleHex = kmlAbgrToVividHex(styleColor(body, 'PolyStyle')) || kmlAbgrToVividHex(styleColor(body, 'LineStyle')) || (stUrlM ? styleColors.get(stUrlM[1]) : null) || null;

      const folderParts = stack.filter((s) => s.tag === 'folder').map((s) => s.name).filter(Boolean);
      const docPart = (stack.find((s) => s.tag === 'document') || {}).name || fallbackDocName;
      const folderName = folderParts.length ? folderParts[folderParts.length - 1] : docPart;
      const parentPath = folderParts.length > 1 ? folderParts.slice(0, -1).join(' / ') : (folderParts.length === 1 && docPart && docPart !== folderName ? docPart : '');
      const folderKey = folderParts.length ? folderParts.join(' / ') : docPart;
      const pmKey = ++pmSeq, unread = (n) => unreadIn.set(pmKey, { name: name || `#${pmKey}`, n: ((unreadIn.get(pmKey) || {}).n || 0) + n });

      let foundAny = false;
      // 1. All Polygons (including inside MultiGeometry)
      for (const { inner } of elements(body, 'Polygon')) {
        const outer = inside(inner, 'outerBoundaryIs');
        const cm = inside(outer === null ? inner : outer, 'coordinates');
        if (cm === null) continue;
        const ptsLL = parseCoordStr(cm, unread);
        if (ptsLL.length >= 3) { placemarks.push({ pmKey, folderKey, folderName, parentPath, name, desc, styleHex, geomType: 'polygon', ptsLL }); foundAny = true; }
      }
      // 2. All LineStrings (including inside MultiGeometry)
      for (const { inner } of elements(body, 'LineString')) {
        const cm = inside(inner, 'coordinates');
        if (cm === null) continue;
        const ptsLL = parseCoordStr(cm, unread);
        if (ptsLL.length >= 2) { placemarks.push({ pmKey, folderKey, folderName, parentPath, name, desc, styleHex, geomType: 'line', ptsLL }); foundAny = true; }
      }
      // 3. All gx:Tracks (Google Earth GPS tracks)
      for (const { inner } of elements(body, 'gx:Track')) {
        const ptsLL = [];
        for (const c of elements(inner, 'gx:coord')) {
          const parts = c.inner.trim().split(/\s+/).map(Number);
          if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            ptsLL.push({ lng: parts[0], lat: parts[1], z: Number.isFinite(parts[2]) ? parts[2] : 0 });
          }
        }
        if (ptsLL.length >= 2) { placemarks.push({ pmKey, folderKey, folderName, parentPath, name, desc, styleHex, geomType: 'line', ptsLL }); foundAny = true; }
      }
      // 4. All Points (including inside MultiGeometry)
      for (const { inner } of elements(body, 'Point')) {
        const cm = inside(inner, 'coordinates');
        if (cm === null) continue;
        const ptsLL = parseCoordStr(cm, unread);
        if (ptsLL.length >= 1) { placemarks.push({ pmKey, folderKey, folderName, parentPath, name, desc, styleHex, geomType: 'point', ptsLL }); foundAny = true; }
      }
      // 5. Fallback for bare <LinearRing> or unclassified <coordinates>
      if (!foundAny) {
        const cm = inside(body, 'coordinates');
        if (cm !== null) {
          const ptsLL = parseCoordStr(cm, unreadIn.has(pmKey) ? null : unread);
          if (ptsLL.length) {
            const gType = /<LinearRing\b/i.test(body) && ptsLL.length >= 3 ? 'polygon' : ptsLL.length >= 2 ? 'line' : 'point';
            placemarks.push({ pmKey, folderKey, folderName, parentPath, name, desc, styleHex, geomType: gType, ptsLL });
          }
        }
      }
    }

    if (cutAt !== null) notes.push(Check.note('cut', cutAt, null, null, `फ़ाइल अधूरी है${cutAt ? `: वह "${Check.shown(cutAt)}" के बीच में कट गई है` : ' (आख़िरी हिस्सा नहीं है)'}। उसके आगे का कुछ नहीं आया।`,
      `The file is cut off${cutAt ? ` in the middle of "${Check.shown(cutAt)}"` : ' before its end'}. Nothing after that has come in.`));
    if (unreadIn.size) {
      const all = Array.from(unreadIn.values()), n = all.reduce((s, x) => s + x.n, 0), who = Check.listed(all.map((x) => x.name));
      notes.push(Check.note('points', who, n, null, `${n} बिंदु पढ़े नहीं जा सके और छोड़ दिए गए। वे इनमें थे: ${who}।`, `${n} point(s) could not be read and were left out. They stood in: ${who}.`));
    }
    if (!placemarks.length) {
      return {
        ok: false,
        error: 'KML/KMZ में कोई वैध Placemark (Polygon/Line/Point) नहीं मिला। (No valid KML placemarks found)',
        roads: [], wardsPoly: [], zonePolys: [], spots: [], boundaries: [], barriers: [], sources: [], kmlLayers: []
      };
    }

    // 1. Robust Geographic Median & Spatial Outlier Rejection (prevents stray 0,0 / Indian Ocean coords!)
    const sLats = [];
    const sLngs = [];
    const validLL = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)
      && Math.abs(p.lat) <= 89.5 && Math.abs(p.lng) <= 180
      && !(Math.abs(p.lat) < 1e-4 && Math.abs(p.lng) < 1e-4);
    for (let i = 0; i < placemarks.length; i++) {
      const arr = placemarks[i].ptsLL;
      const step = Math.max(1, Math.floor(arr.length / 6));
      for (let j = 0; j < arr.length; j += step) {
        if (validLL(arr[j])) { sLats.push(arr[j].lat); sLngs.push(arr[j].lng); }
      }
    }
    if (!sLats.length) {
      return {
        ok: false,
        error: 'KML/KMZ में कोई वैध भौगोलिक निर्देशांक (Lat/Lng) नहीं मिला।',
        roads: [], wardsPoly: [], zonePolys: [], spots: [], boundaries: [], barriers: [], sources: [], kmlLayers: []
      };
    }
    sLats.sort((a, b) => a - b);
    sLngs.sort((a, b) => a - b);
    const nS = sLats.length;
    const medLat = sLats[Math.floor(nS * 0.5)];
    const medLng = sLngs[Math.floor(nS * 0.5)];
    const iqrLat = Math.max(0.01, sLats[Math.floor(nS * 0.75)] - sLats[Math.floor(nS * 0.25)]);
    const iqrLng = Math.max(0.01, sLngs[Math.floor(nS * 0.75)] - sLngs[Math.floor(nS * 0.25)]);
    // Keep everything within a generous city/district envelope (~50-280 km), drop distant ocean/corrupt garbage
    const maxDistDeg = Math.max(0.45, Math.min(2.5, Math.max(iqrLat, iqrLng) * 18));
    const isInlierLL = (p) => validLL(p) && Math.abs(p.lat - medLat) <= maxDistDeg && Math.abs(p.lng - medLng) <= maxDistDeg;

    let droppedOutliers = 0;
    const away = [], turned = [], parts = [], turnedFits = (p) => isInlierLL({ lat: p.lng, lng: p.lat });
    const cleanPlacemarks = [];
    for (let i = 0; i < placemarks.length; i++) {
      const pm = placemarks[i];
      const kept = pm.ptsLL.filter(isInlierLL);
      const minNeed = pm.geomType === 'polygon' ? 3 : (pm.geomType === 'line' ? 2 : 1);
      if (kept.length >= minNeed) {
        cleanPlacemarks.push(kept.length === pm.ptsLL.length ? pm : Object.assign({}, pm, { ptsLL: kept }));
        if (kept.length < pm.ptsLL.length) parts.push(pm.name || `#${pm.pmKey}`);
      } else {
        droppedOutliers++;
        (pm.ptsLL.every(turnedFits) ? turned : away).push(pm.name || `#${pm.pmKey}`);
      }
    }
    const activePMs = cleanPlacemarks.length ? cleanPlacemarks : placemarks;
    tell('turned', turned, (n, who) => `${n} आकृति (${who}) छोड़ दी गई: उसमें latitude और longitude की जगह आपस में बदली हुई लगती है।`, (n, who) => `${n} shape(s) (${who}) left out: latitude and longitude seem to be swapped in them.`);
    tell('away', away, (n, who) => `${n} आकृति (${who}) छोड़ दी गई: वह बाकी नक्शे से बहुत दूर है या उसकी जगह हो ही नहीं सकती।`, (n, who) => `${n} shape(s) (${who}) left out: far from the rest of the map, or at a place that cannot be.`);
    tell('parts', parts, (n, who) => `${n} आकृति (${who}) के कुछ बिंदु बाकी नक्शे से बहुत दूर थे और छोड़ दिए गए।`, (n, who) => `Some points of ${n} shape(s) (${who}) lay far from the rest of the map and were left out.`);
    if (Math.abs(medLat) > 66.5) notes.push(Check.note('turned', '', medLat, null, `नक्शा latitude ${medLat.toFixed(2)}° पर पड़ता है, जहाँ शहर नहीं होते। फ़ाइल में latitude और longitude शायद आपस में बदल गए हैं।`, `The map lies at latitude ${medLat.toFixed(2)}°, where there are no towns. Latitude and longitude are perhaps swapped in the file.`));
    const avgLat = medLat;
    const avgLng = medLng;
    const autoUtmZone = Math.max(1, Math.min(60, Math.floor((avgLng + 180) / 6) + 1));
    const autoHemi = avgLat >= 0 ? 'N' : 'S';

    const useExisting = Boolean(targetGeo && targetGeo.enabled && (targetGeo.locked || o.keepExistingGeo));
    const geo = useExisting
      ? targetGeo
      : {
          enabled: true,
          mode: 'anchor',
          zone: autoUtmZone,
          hemi: autoHemi,
          anchorLat: avgLat,
          anchorLng: avgLng,
          canvasOriginX: 400,
          canvasOriginY: 280,
          metersPerCanvasPx: 1.0,
          rotationDeg: 0,
          shiftEasting: 0,
          shiftNorthing: 0,
          locked: true
        };

    const toXY = (pt) => (Geo && Geo.geoToCanvas
      ? Geo.geoToCanvas(pt.lat, pt.lng, geo)
      : { x: 400 + (pt.lng - avgLng) * 100000, y: 280 - (pt.lat - avgLat) * 111000 });

    // 2. Smart Universal Clutter Stripper & Polyline Simplifier (strips CAD text/symbols/hatches/nodes/title frames!)
    const simplifyOn = o.preserveAll !== true;
    const mPerPx = Math.max(0.01, Number(geo.metersPerCanvasPx) || 1.0);
    const polyLenM = (pts) => {
      let s = 0;
      for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      return s * mPerPx;
    };
    const dpSimplify = (pts, tolPx) => {
      if (pts.length <= 2) return pts;
      const tol2 = tolPx * tolPx;
      const keep = new Uint8Array(pts.length);
      keep[0] = 1; keep[pts.length - 1] = 1;
      const stack = [[0, pts.length - 1]];
      while (stack.length) {
        const [a, b] = stack.pop();
        let maxD2 = 0, idx = -1;
        const ax = pts[a].x, ay = pts[a].y, dx = pts[b].x - ax, dy = pts[b].y - ay;
        const len2 = dx * dx + dy * dy;
        for (let i = a + 1; i < b; i++) {
          let t = len2 > 1e-9 ? ((pts[i].x - ax) * dx + (pts[i].y - ay) * dy) / len2 : 0;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const ex = pts[i].x - (ax + t * dx), ey = pts[i].y - (ay + t * dy);
          const d2 = ex * ex + ey * ey;
          if (d2 > maxD2) { maxD2 = d2; idx = i; }
        }
        if (maxD2 > tol2 && idx > a) {
          keep[idx] = 1;
          stack.push([a, idx], [idx, b]);
        }
      }
      const out = [];
      for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
      return out.length >= 2 ? out : [pts[0], pts[pts.length - 1]];
    };

    const rawProjected = activePMs.map((pm) => {
      const pts = pm.ptsLL.map((p) => { const c = toXY(p); return { x: Number(c.x.toFixed(2)), y: Number(c.y.toFixed(2)), z: p.z }; });
      return { pm, pts, lenM: pm.geomType === 'line' ? polyLenM(pts) : 0 };
    });

    let totalLines = 0, totalPolys = 0;
    const lineLayerLens = new Map();
    for (let i = 0; i < rawProjected.length; i++) {
      const rp = rawProjected[i];
      if (rp.pm.geomType === 'line') {
        totalLines++;
        const lk = `${(rp.pm.folderName || '').toLowerCase()}|${(rp.pm.name || '').toLowerCase()}`;
        let arr = lineLayerLens.get(lk);
        if (!arr) { arr = []; lineLayerLens.set(lk, arr); }
        arr.push(rp.lenM);
      } else if (rp.pm.geomType === 'polygon') {
        totalPolys++;
      }
    }

    const JUNK_LAYER_RE = /^(?:text|txt|mtext|label|labels|lbl|anno|annotation|dim|dimension|dims|hatch|ar[-_\s]?hatch|solid|fill|pattern|symbol|symbols|block|blocks|entity[-_\s]?blocks|legend|title|border|frame|north|scale|logo|stamp|node|nodes|node[-_\s]?name|junction[-_\s]?name|tbm|bm|benchmark|gl|rl|spot|spots|point|points|temple|temple[-_\s]?building|mandir|masjid|mosque|church|school|hospital|building|buildings|house|houses|hut|plot|plots|shop|park|tree|trees|pole|poles|transformer|transfermar|handpump|hp|h\.p\.|culvert|well|pond|drain\s*well(?:\s*and\s*pond)?|drain\s*and\s*pond|chamber|arrow|arrows|c)$/i;
    const KEEP_LINE_RE = /\b(pipe|road|street|bitumen|brick|concrete|kachha|kacha|ilr|boe|er|eerr|bt|main|network|zone|bound|boundary|rail|railway|canal|river|nala|highway|nh|sh|elsr|oht|esr|tank)\b/i;

    const junkLineKeys = new Set();
    const denseMode = totalLines >= 100;
    if (simplifyOn && totalLines >= 10) {
      const namedLineLayers = lineLayerLens.size;
      lineLayerLens.forEach((lens, lk) => {
        const pmNm = lk.split('|')[1] || '';
        const folderNm = lk.split('|')[0] || '';
        lens.sort((a, b) => a - b);
        const medL = lens[Math.floor(lens.length * 0.5)] || 0;
        if (JUNK_LAYER_RE.test(pmNm) || JUNK_LAYER_RE.test(folderNm)) {
          junkLineKeys.add(lk);
          return;
        }
        // Generic AutoCAD layer "0" on dense multi-layer CAD exports is mostly symbols/blocks/text
        if ((pmNm === '0' || pmNm === 'defpoints') && namedLineLayers >= 4 && medL < 8.0) {
          junkLineKeys.add(lk);
          return;
        }
        // Micro-stroke layer detector: vectorized text, CAD tick marks, hatches & tiny symbol strokes (medLen < 2.2m)
        if (lens.length >= 15 && medL < 2.2) {
          junkLineKeys.add(lk);
          return;
        }
        // Giant CAD drawing border / title frame (<= 8 lines, each > 2,500m, not a named boundary/rail/road)
        if (lens.length <= 8 && medL > 2500 && !KEEP_LINE_RE.test(pmNm) && !KEEP_LINE_RE.test(folderNm)) {
          junkLineKeys.add(lk);
        }
      });
    }

    const roads = [], boundaries = [], wardsPoly = [], zonePolys = [], spots = [], barriers = [], sources = [];
    const zoneColorByName = new Map();
    const getZoneColor = (nm, styleHex) => {
      const key = String(nm || '').trim().toLowerCase() || `__z_${zoneColorByName.size}`;
      if (zoneColorByName.has(key)) return zoneColorByName.get(key);
      const col = styleHex || ZONE_PALETTE[zoneColorByName.size % ZONE_PALETTE.length];
      zoneColorByName.set(key, col);
      return col;
    };

    const batchId = `${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
    const layerMap = new Map();
    const itemMapByLayer = new Map();
    const expandBounds = (b, pts) => {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (p.x < b.minX) b.minX = p.x; if (p.x > b.maxX) b.maxX = p.x;
        if (p.y < b.minY) b.minY = p.y; if (p.y > b.maxY) b.maxY = p.y;
      }
    };
    const registerLayerFeature = (pm, dispName, col, geomKind, pts) => {
      const fKey = pm.folderKey || fallbackDocName;
      let layer = layerMap.get(fKey);
      if (!layer) {
        const lid = `KMLL_${batchId}_${layerMap.size + 1}`;
        layer = {
          id: lid,
          fileName: o.fileName || '',
          name: pm.folderName || fallbackDocName,
          parentPath: pm.parentPath || '',
          color: col || ZONE_PALETTE[layerMap.size % ZONE_PALETTE.length],
          visible: true,
          expanded: true,
          count: 0,
          bounds: { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
          items: []
        };
        layerMap.set(fKey, layer);
        itemMapByLayer.set(lid, new Map());
      }
      const lItems = itemMapByLayer.get(layer.id);
      const iKey = `${pm.pmKey}|${String(dispName || '').toLowerCase()}`;
      let item = lItems.get(iKey);
      if (!item) {
        item = {
          id: `KMLI_${batchId}_${layer.id.split('_').pop()}_${layer.items.length + 1}`,
          name: dispName || `${geomKind} ${layer.items.length + 1}`,
          kind: geomKind,
          color: col || layer.color,
          visible: true,
          parts: 0,
          bounds: { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
        };
        lItems.set(iKey, item);
        layer.items.push(item);
      }
      item.parts++;
      layer.count++;
      expandBounds(item.bounds, pts);
      expandBounds(layer.bounds, pts);
      return { kmlLayerId: layer.id, kmlItemId: item.id };
    };

    let droppedClutter = 0, droppedMicro = 0, droppedDupes = 0, droppedPoints = 0;
    const seenSegs = denseMode ? new Set() : null;
    const segKey = (a, b) => {
      const ax = Math.round(a.x * 2.5), ay = Math.round(a.y * 2.5);
      const bx = Math.round(b.x * 2.5), by = Math.round(b.y * 2.5);
      return (ax < bx || (ax === bx && ay <= by)) ? `${ax},${ay}|${bx},${by}` : `${bx},${by}|${ax},${ay}`;
    };

    const noLevel = [], fromName = [], noSpot = [], badSpot = [], isLevel = (z) => Check.numberOf(z, Check.RANGE.elevation.min, Check.RANGE.elevation.max) !== null;
    rawProjected.forEach((rp, idx) => {
      const pm = rp.pm;
      const lname = (pm.name || '').toLowerCase();
      const ldesc = (pm.desc || '').toLowerCase();
      const lfolder = (pm.folderName || '').toLowerCase();
      let pts = rp.pts;

      if (pm.geomType === 'line') {
        const lk = `${lfolder}|${lname}`;
        if (junkLineKeys.has(lk)) { droppedClutter++; return; }
        if (simplifyOn && denseMode && rp.lenM < 1.2) { droppedMicro++; return; }
        if (simplifyOn && denseMode && pts.length > 2) {
          pts = dpSimplify(pts, 0.75 / mPerPx);
        }
        if (seenSegs && pts.length === 2) {
          const sk = segKey(pts[0], pts[1]);
          if (seenSegs.has(sk)) { droppedDupes++; return; }
          seenSegs.add(sk);
        }
        if (/\b(barrier|rail|railway|highway|nh|sh|canal|river|nala|nullah|drain)\b/.test(lname) || /\b(barrier|rail|canal|river|nala)\b/.test(lfolder)) {
          const bName = pm.name || `Barrier ${idx + 1}`;
          const tags = registerLayerFeature(pm, bName, pm.styleHex || '#dc2626', 'line', pts);
          barriers.push(Object.assign({ id: `BR-${batchId}-${idx + 1}`, name: bName, color: pm.styleHex || '#dc2626', points: pts }, tags));
        } else {
          const rName = pm.name || `Road ${idx + 1}`;
          const col = pm.styleHex || (denseMode ? getZoneColor(rName, null) : null);
          const tags = registerLayerFeature(pm, rName, col || '#475569', 'line', pts);
          roads.push(Object.assign({ id: `RD-${batchId}-${idx + 1}`, name: rName, color: col, points: pts }, tags));
        }
      } else if (pm.geomType === 'polygon') {
        const labelPt = Spatial && Spatial.polygonVisualCenter ? Spatial.polygonVisualCenter(pts) : null;
        if (/\b(oz|zone|dma)\b|^oz[-_\s]?\d|^sz[-_\s]?\d/.test(lname) || /\b(oz|zone|dma)\b/.test(lfolder)) {
          const zName = pm.name || `OZ-Loop-${zonePolys.length + 1}`;
          const col = getZoneColor(zName, pm.styleHex);
          const tags = registerLayerFeature(pm, zName, col, 'polygon', pts);
          zonePolys.push(Object.assign({ id: `ZP-${batchId}-${idx + 1}`, name: zName, color: col, labelPt, points: pts }, tags));
        } else if (/\b(bound|boundary|limit|town|city|project|municipal|ulb)\b/.test(lname) || /\b(bound|boundary)\b/.test(lfolder)) {
          const bName = pm.name || 'Boundary';
          const tags = registerLayerFeature(pm, bName, pm.styleHex || '#475569', 'polygon', pts);
          boundaries.push(Object.assign({ id: `BND-${batchId}-${idx + 1}`, name: bName, color: pm.styleHex || '#475569', labelPt, points: pts }, tags));
        } else {
          const popM = (pm.name + ' ' + pm.desc).match(/(?:pop|population|आबादी)\D{0,6}(\d[\d,]*)/i);
          const popVal = popM ? parseInt(popM[1].replace(/,/g, ''), 10) : 0;
          const wName = pm.name || `Ward ${wardsPoly.length + 1}`;
          const col = getZoneColor(wName, pm.styleHex);
          const tags = registerLayerFeature(pm, wName, col, 'polygon', pts);
          wardsPoly.push(Object.assign({ id: `WD-${batchId}-${idx + 1}`, no: wardsPoly.length + 1, name: wName, color: col, labelPt, pop: popVal, points: pts }, tags));
        }
      } else {
        const p0 = pts[0];
        const isSource = /\b(oht|esr|elsr|tank|stp|outfall|reservoir|sps|wtp|cwr|tw|tubewell)\b/.test(lname)
          || /\b(oht|esr|tank|reservoir)\b/.test(ldesc)
          || /\b(oht|esr|tank|reservoir|stp)\b/.test(lfolder);
        if (isSource) {
          const sName = pm.name || `OHT-${sources.length + 1}`;
          if (p0.z > 1 && !isLevel(p0.z)) p0.z = 0;
          if (!(p0.z > 1)) noLevel.push(sName);
          const tags = registerLayerFeature(pm, sName, pm.styleHex || '#0284c7', 'point', [p0]);
          sources.push(Object.assign({
            id: `SRC-${batchId}-${idx + 1}`,
            type: /tank|oht|esr|elsr/.test(lname) ? 'tank' : 'reservoir',
            label: sName,
            x: p0.x, y: p0.y,
            elevation: p0.z > 1 ? Number(p0.z.toFixed(2)) : 100,
            head: (p0.z > 1 ? p0.z : 100) + 22,
            initialLevel: 3.5, minLevel: 0.8, maxLevel: 5.0, diameter: 12, demand: 0
          }, tags));
        } else {
          // On network/map KMLs (having lines or polygons), drop clutter nodes/text/symbols/pins cleanly!
          // Keep spots ONLY when importing a dedicated point-only Spot-Level KML (0 lines & 0 polygons).
          if (simplifyOn && (totalLines > 0 || totalPolys > 0)) {
            droppedPoints++;
            return;
          }
          const glM = (pm.name + ' ' + pm.desc).match(/(?:gl|rl|elev|elevation)\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i)
            || (pm.name + ' ' + pm.desc).match(/(-?\d+(?:\.\d+)?)/);
          const glVal = p0.z > 1 ? p0.z : (glM ? parseFloat(glM[1]) : 100);
          const spName = pm.name || `GL ${glVal}`;
          if (!isLevel(glVal)) { badSpot.push(`${spName} = ${glVal} m`); return; }
          if (!(p0.z > 1) && !glM) noSpot.push(spName);
          else if (!(p0.z > 1) && !/gl|rl|elev/i.test(glM[0]) && !/^-?[\d.]+\s*m?$/i.test(`${pm.name} ${pm.desc}`.trim())) fromName.push(`${spName} = ${glVal} m`);
          const tags = registerLayerFeature(pm, spName, pm.styleHex || '#0d9488', 'point', [p0]);
          spots.push(Object.assign({ id: `SP-${batchId}-${idx + 1}`, label: spName, x: p0.x, y: p0.y, gl: Number(glVal.toFixed(2)) }, tags));
        }
      }
    });

    tell('level', noLevel, (n, who) => `${n} टंकी/स्रोत (${who}) का लेवल फ़ाइल में नहीं है। 100 m माना गया है; सही लेवल भरें।`, (n, who) => `${n} tank(s) or source(s) (${who}) have no level in the file. 100 m was taken: enter the right one.`);
    tell('level', noSpot, (n, who) => `${n} बिंदु (${who}) का लेवल फ़ाइल में नहीं है। 100 m माना गया है; सही लेवल भरें या उन्हें हटा दें।`, (n, who) => `${n} spot(s) (${who}) have no level in the file. 100 m was taken: enter the right one or remove them.`);
    tell('level', fromName, (n, who) => `${n} बिंदु का लेवल उसके नाम के अंक से लिया गया है: ${who}। जाँच लें कि वह सच में लेवल है।`, (n, who) => `The level of ${n} spot(s) was taken from the number in the name: ${who}. Check that it is a level.`);
    tell('level', badSpot, (n, who) => `${n} बिंदु का लेवल ठीक नहीं है और उन्हें छोड़ दिया गया: ${who}।`, (n, who) => `${n} spot(s) left out, their level cannot be right: ${who}.`);
    const kmlLayers = Array.from(layerMap.values());
    if (kmlLayers.length > 5) kmlLayers.forEach((l) => { l.expanded = false; });
    const keptCount = roads.length + boundaries.length + wardsPoly.length + zonePolys.length + barriers.length + sources.length + spots.length;

    return {
      ok: true,
      geo,
      count: keptCount,
      rawCount: placemarks.length,
      stats: {
        rawCount: placemarks.length,
        keptCount,
        droppedOutliers,
        droppedClutter,
        droppedMicro,
        droppedDupes,
        droppedPoints,
        droppedTotal: droppedOutliers + droppedClutter + droppedMicro + droppedDupes + droppedPoints
      },
      roads, boundaries, wardsPoly, zonePolys, spots, barriers, sources, kmlLayers, notes
    };
  }

  /**
   * Synchronous KML / STORED-or-Node-DEFLATE KMZ parser (kept for sync tests & Node.js)
   */
  function parseKML(kmlInput, targetGeo, opts) {
    let xmlText = '';
    if (kmlInput instanceof Uint8Array) {
      if (looksLikePlainXml(kmlInput)) {
        xmlText = Xlsx ? Xlsx.decodeUtf8(kmlInput) : new TextDecoder('utf-8').decode(kmlInput);
      } else if (Xlsx) {
        xmlText = pickKmlTextFromZipEntries(Xlsx.readStoredZipEntries(kmlInput));
      }
    } else {
      xmlText = String(kmlInput || '');
    }
    return parseKMLXml(xmlText, targetGeo, opts);
  }

  /**
   * Full Async KML / DEFLATE-KMZ parser (Browser, Tauri WebView2 & Node.js — handles all Google Earth / QGIS KMZ files!)
   */
  async function parseKMLAsync(kmlInput, targetGeo, opts) {
    let xmlText = '';
    if (kmlInput instanceof Uint8Array) {
      if (looksLikePlainXml(kmlInput)) {
        xmlText = Xlsx ? Xlsx.decodeUtf8(kmlInput) : new TextDecoder('utf-8').decode(kmlInput);
      } else if (Xlsx && Xlsx.readZipEntriesAsync) {
        const entries = await Xlsx.readZipEntriesAsync(kmlInput);
        xmlText = pickKmlTextFromZipEntries(entries);
      } else if (Xlsx) {
        xmlText = pickKmlTextFromZipEntries(Xlsx.readStoredZipEntries(kmlInput));
      }
    } else {
      xmlText = String(kmlInput || '');
    }
    return parseKMLXml(xmlText, targetGeo, opts);
  }

  return {
    ALL_FOLDERS,
    exportKML,
    exportKMZ,
    parseKML,
    parseKMLAsync,
    pipeDiaKmlColor
  };
});
