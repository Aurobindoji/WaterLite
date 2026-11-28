/**
 * WaterLite GIS & CAD Exporters
 *  - Export AutoCAD DXF (AC1015 / R2000 compatible) with organized layers, 3D Z elevations,
 *    multi-vertex bent polylines, node/pipe hydraulic labels, and exact real-world UTM coordinates
 *  - Export Google Earth KML (.kml) with color-coded styles, multi-vertex LineStrings,
 *    and rich HTML hydraulic popup cards
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./geo.js'));
  } else {
    root.WaterLiteExport = factory(root.WaterLiteGeo);
  }
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  'use strict';

  function xmlEsc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmt(v, d = 2) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    return Number(v).toFixed(d);
  }

  function getWorldCoord(cx, cy, geo, fallbackGridM) {
    if (geo && geo.enabled && Geo) {
      const g = Geo.canvasToGeo(cx, cy, geo);
      if (g) return { x: g.worldX, y: g.worldY, lat: g.lat, lng: g.lng };
    }
    const scale = (fallbackGridM || 50) / 40.0;
    return { x: cx * scale, y: -cy * scale, lat: null, lng: null };
  }

  /**
   * Export WaterLite network + computed hydraulic results to AutoCAD-compatible ASCII DXF
   */
  function exportToDXF(network, results, geo) {
    const nodes = network.nodes || [];
    const links = network.links || [];
    const gridM = (network.settings && network.settings.gridMeters) || 50;
    const nodeMap = new Map();
    nodes.forEach((n) => nodeMap.set(n.id, n));

    const out = [];
    const push = (code, val) => { out.push(String(code), String(val)); };

    // Compute world bounds for DXF header & text scaling
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const nodeWorld = new Map();
    nodes.forEach((n) => {
      const w = (typeof n.worldX === 'number' && typeof n.worldY === 'number' && (!geo || geo.mode === 'utm'))
        ? { x: n.worldX + (geo?.shiftEasting || 0), y: n.worldY + (geo?.shiftNorthing || 0) }
        : getWorldCoord(n.x, n.y, geo, gridM);
      nodeWorld.set(n.id, w);
      if (w.x < minX) minX = w.x; if (w.x > maxX) maxX = w.x;
      if (w.y < minY) minY = w.y; if (w.y > maxY) maxY = w.y;
    });
    if (!Number.isFinite(minX)) { minX = 0; maxX = 100; minY = 0; maxY = 100; }

    const span = Math.max(maxX - minX, maxY - minY, 20);
    const txtH = Math.min(Math.max(span * 0.004, 0.8), 3.0);
    const nodeR = txtH * 0.65;

    // HEADER Section
    push(0, 'SECTION'); push(2, 'HEADER');
    push(9, '$ACADVER'); push(1, 'AC1015');
    push(9, '$INSUNITS'); push(70, 6); // Meters
    push(9, '$EXTMIN'); push(10, minX.toFixed(3)); push(20, minY.toFixed(3)); push(30, 0);
    push(9, '$EXTMAX'); push(10, maxX.toFixed(3)); push(20, maxY.toFixed(3)); push(30, 0);
    push(0, 'ENDSEC');

    // TABLES Section (Layers)
    const layers = [
      ['WL_PIPES', 5],
      ['WL_PIPE_TEXT', 4],
      ['WL_FLOW_ARROWS', 2],
      ['WL_JUNCTIONS', 3],
      ['WL_SOURCES', 142],
      ['WL_NODE_TEXT', 7],
      ['WL_PUMPS', 30],
      ['WL_VALVES', 6]
    ];
    push(0, 'SECTION'); push(2, 'TABLES');
    push(0, 'TABLE'); push(2, 'LAYER'); push(70, layers.length);
    layers.forEach(([name, aci]) => {
      push(0, 'LAYER');
      push(2, name);
      push(70, 0);
      push(62, aci);
      push(6, 'CONTINUOUS');
    });
    push(0, 'ENDTAB');
    push(0, 'ENDSEC');

    // ENTITIES Section
    push(0, 'SECTION'); push(2, 'ENTITIES');

    function emitText(layer, x, y, text, height, rotDeg = 0, aci = 256) {
      push(0, 'TEXT');
      push(8, layer);
      if (aci !== 256) push(62, aci);
      push(10, x.toFixed(3));
      push(20, y.toFixed(3));
      push(30, '0');
      push(40, height.toFixed(3));
      push(1, String(text));
      if (rotDeg) push(50, rotDeg.toFixed(2));
    }

    // 1. Emit Pipes, Pumps, Valves
    links.forEach((l) => {
      const a = nodeMap.get(l.from);
      const b = nodeMap.get(l.to);
      if (!a || !b) return;
      const lr = results && results.ok ? results.linkResults[l.id] : null;

      let pts;
      if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
        pts = l.vertices.map((v, idx) => {
          if (idx === 0) return nodeWorld.get(l.from);
          if (idx === l.vertices.length - 1) return nodeWorld.get(l.to);
          return getWorldCoord(v.x, v.y, geo, gridM);
        });
      } else {
        pts = [nodeWorld.get(l.from), nodeWorld.get(l.to)];
      }

      const layer = l.type === 'pump' ? 'WL_PUMPS' : l.type === 'valve' ? 'WL_VALVES' : 'WL_PIPES';
      push(0, 'LWPOLYLINE');
      push(8, layer);
      push(90, pts.length);
      push(70, 0);
      pts.forEach((p) => {
        push(10, p.x.toFixed(3));
        push(20, p.y.toFixed(3));
      });

      // Midpoint & angle for pipe label stack & sharp directional flow arrow
      const midIdx = Math.floor((pts.length - 1) / 2);
      const p1 = pts[midIdx];
      const p2 = pts[Math.min(midIdx + 1, pts.length - 1)];
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      const rawRad = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      let deg = (rawRad * 180) / Math.PI;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;

      // Emit sharp barbed directional flow arrow (WL_FLOW_ARROWS) — solved hydraulic flow or gravity/CAD slope
      if (l.type === 'pipe' && l.status !== 'closed') {
        const hasSolvedFlow = Boolean(lr && lr.active && Math.abs(lr.flowLps) > 1e-4);
        let forward = true;
        if (hasSolvedFlow) forward = lr.flowLps >= 0;
        else if (a.il != null && b.il != null && Math.abs(a.il - b.il) > 1e-4) forward = a.il >= b.il;
        else if (Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)) > 1e-4) forward = (a.elevation ?? 0) >= (b.elevation ?? 0);

        const flowRad = forward ? rawRad : rawRad + Math.PI;
        const cA = Math.cos(flowRad), sA = Math.sin(flowRad);
        const aLen = txtH * 1.45;
        const aWing = txtH * 0.72;
        const aNotch = txtH * 0.28;
        const arrowPts = [
          [mx + cA * aLen, my + sA * aLen],
          [mx - cA * (aLen * 0.65) - sA * aWing, my - sA * (aLen * 0.65) + cA * aWing],
          [mx - cA * aNotch, my - sA * aNotch],
          [mx - cA * (aLen * 0.65) + sA * aWing, my - sA * (aLen * 0.65) - cA * aWing]
        ];
        push(0, 'LWPOLYLINE');
        push(8, 'WL_FLOW_ARROWS');
        push(62, 2);
        push(90, arrowPts.length);
        push(70, 1); // Closed sharp arrowhead polygon
        arrowPts.forEach(([ax, ay]) => {
          push(10, ax.toFixed(3));
          push(20, ay.toFixed(3));
        });
      }

      // Emit symbol for pump/valve
      if (l.type === 'pump' || l.type === 'valve') {
        push(0, 'CIRCLE');
        push(8, layer);
        push(10, mx.toFixed(3));
        push(20, my.toFixed(3));
        push(30, '0');
        push(40, (nodeR * 1.4).toFixed(3));
      }

      // Emit clean pipe labels ABOVE (Number + Dia + Material) and BELOW (Length + Flow/Vel) the pipe
      const rad = (deg * Math.PI) / 180;
      const nx = -Math.sin(rad), ny = Math.cos(rad);
      const offAbove = txtH * 1.1;
      const offBelow = txtH * 1.5;
      if (l.type === 'pipe') {
        const effMat = (l.material && String(l.material).trim())
          ? String(l.material).trim()
          : (Number(l.diameter) <= 200 ? 'HDPE' : 'DI');
        const aboveTxt = `${l.label} | D-${l.diameter} mm ${effMat}`;
        const belowTxt = lr && lr.active
          ? `L-${fmt(l.length, 1)} m | Q-${fmt(Math.abs(lr.flowLps), 2)} L/s | V-${fmt(lr.velocity, 2)} m/s`
          : `L-${fmt(l.length, 1)} m`;
        emitText('WL_PIPE_TEXT', mx + nx * offAbove, my + ny * offAbove, aboveTxt, txtH * 0.85, deg);
        emitText('WL_PIPE_TEXT', mx - nx * offBelow, my - ny * offBelow, belowTxt, txtH * 0.82, deg);
      } else if (l.type === 'valve') {
        emitText('WL_PIPE_TEXT', mx + nx * offAbove, my + ny * offAbove, `${l.label} (${l.valveType}-${l.setting}${l.valveType === 'PRV' ? 'm' : 'L/s'})`, txtH * 0.85, deg);
      } else {
        emitText('WL_PIPE_TEXT', mx + nx * offAbove, my + ny * offAbove, `${l.label} (H-${l.designHead}m Q-${l.designFlow}L/s)`, txtH * 0.85, deg);
      }
    });

    // 2. Emit Nodes (3D POINT + CIRCLE + Stacked Text: Label, GL, IL, Pressure)
    nodes.forEach((n) => {
      const w = nodeWorld.get(n.id);
      const z = Number(n.elevation || 0);
      const nr = results && results.ok ? results.nodeResults[n.id] : null;
      const layer = n.type === 'junction' ? 'WL_JUNCTIONS' : 'WL_SOURCES';

      // 3D POINT with actual elevation Z
      push(0, 'POINT');
      push(8, layer);
      push(10, w.x.toFixed(3));
      push(20, w.y.toFixed(3));
      push(30, z.toFixed(3));

      // Visible node CIRCLE
      push(0, 'CIRCLE');
      push(8, layer);
      push(10, w.x.toFixed(3));
      push(20, w.y.toFixed(3));
      push(30, z.toFixed(3));
      push(40, (n.type === 'junction' ? nodeR : nodeR * 1.8).toFixed(3));

      // Stacked node texts
      const txX = w.x + nodeR * 1.4;
      let txY = w.y + txtH * 0.4;
      const step = txtH * 1.3;
      emitText('WL_NODE_TEXT', txX, txY, n.label, txtH);
      txY -= step;
      emitText('WL_NODE_TEXT', txX, txY, `GL-${fmt(z, 2)} m`, txtH * 0.85);
      if (n.il !== null && n.il !== undefined) {
        txY -= step;
        emitText('WL_NODE_TEXT', txX, txY, `IL-${fmt(n.il, 2)} m`, txtH * 0.85);
      }
      if (nr && nr.connected && n.type === 'junction') {
        txY -= step;
        emitText('WL_NODE_TEXT', txX, txY, `P-${fmt(nr.pressure, 2)} m`, txtH * 0.85);
      }
    });

    push(0, 'ENDSEC');
    push(0, 'EOF');
    return out.join('\n');
  }

  /**
   * Export WaterLite network + computed hydraulic results to Google Earth KML (.kml)
   */
  function exportToKML(network, results, geo) {
    const effGeo = geo && geo.enabled ? geo : Geo.createDefaultGeo(network);
    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map();
    const nodeGeo = new Map();

    nodes.forEach((n) => {
      nodeMap.set(n.id, n);
      const g = Geo.canvasToGeo(n.x, n.y, effGeo);
      nodeGeo.set(n.id, g || { lat: 25.3176, lng: 82.9739 });
    });

    const lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<kml xmlns="http://www.opengis.net/kml/2.2">');
    lines.push('<Document>');
    lines.push(`  <name>${xmlEsc(network.name || 'WaterLite Hydraulic Network')}</name>`);
    lines.push('  <description>Exported from WaterLite Hydraulic Network Studio</description>');

    // KML Styles (aabbggrr hex format!)
    const styles = [
      ['nodeOk', 'ff4aa316', 0.7],
      ['nodeWarn', 'ff0b9ef5', 0.75],
      ['nodeErr', 'ff2626dc', 0.8],
      ['nodeSrc', 'ffc78402', 1.0],
      ['pipeOk', 'ff4aa316', 3.0],
      ['pipeLow', 'fff8bd38', 2.5],
      ['pipeHigh', 'ff2626dc', 3.5],
      ['pipePump', 'ff0677d9', 3.5],
      ['pipeValve', 'ffed3a7c', 3.5]
    ];
    styles.forEach(([id, col, scale]) => {
      lines.push(`  <Style id="${id}">`);
      if (id.startsWith('node')) {
        lines.push(`    <IconStyle><color>${col}</color><scale>${scale}</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>`);
        lines.push(`    <LabelStyle><scale>0.75</scale></LabelStyle>`);
      } else {
        lines.push(`    <LineStyle><color>${col}</color><width>${scale}</width></LineStyle>`);
      }
      lines.push('  </Style>');
    });
    lines.push('  <Style id="flowArrowPoly">');
    lines.push('    <LineStyle><color>ff2a170f</color><width>1.5</width></LineStyle>');
    lines.push('    <PolyStyle><color>ee00e5ff</color></PolyStyle>');
    lines.push('  </Style>');

    // Folder 1: Sources (Reservoirs & Tanks)
    lines.push('  <Folder><name>Sources (Reservoirs &amp; Tanks)</name>');
    nodes.filter((n) => n.type !== 'junction').forEach((n) => {
      const g = nodeGeo.get(n.id);
      const nr = results && results.ok ? results.nodeResults[n.id] : null;
      const desc = [
        `<b>Type:</b> ${n.type.toUpperCase()}`,
        `<b>Elevation (GL):</b> ${fmt(n.elevation, 2)} m`,
        n.type === 'reservoir' ? `<b>Total Head:</b> ${fmt(n.head, 2)} m` : `<b>Initial Level:</b> ${fmt(n.initialLevel, 2)} m`,
        nr && nr.connected ? `<b>Net Outflow:</b> ${fmt(-nr.demand, 2)} L/s` : ''
      ].filter(Boolean).join('<br/>');
      lines.push('    <Placemark>');
      lines.push(`      <name>${xmlEsc(n.label)}</name>`);
      lines.push('      <styleUrl>#nodeSrc</styleUrl>');
      lines.push(`      <description><![CDATA[${desc}]]></description>`);
      lines.push(`      <Point><coordinates>${g.lng.toFixed(7)},${g.lat.toFixed(7)},${Number(n.elevation || 0).toFixed(2)}</coordinates></Point>`);
      lines.push('    </Placemark>');
    });
    lines.push('  </Folder>');

    // Folder 2: Junctions
    lines.push('  <Folder><name>Junctions</name>');
    nodes.filter((n) => n.type === 'junction').forEach((n) => {
      const g = nodeGeo.get(n.id);
      const nr = results && results.ok ? results.nodeResults[n.id] : null;
      const st = !nr ? 'nodeOk' : nr.status === 'negative' ? 'nodeErr' : nr.status === 'low' ? 'nodeWarn' : 'nodeOk';
      const desc = [
        `<b>Elevation (GL):</b> ${fmt(n.elevation, 2)} m${n.glSource ? ` (${n.glSource})` : ''}`,
        n.il !== null && n.il !== undefined ? `<b>Invert Level (IL):</b> ${fmt(n.il, 2)} m` : '',
        `<b>Base Demand:</b> ${fmt(n.demand, 2)} L/s`,
        nr && nr.connected ? `<b>HGL:</b> ${fmt(nr.head, 2)} m` : '',
        nr && nr.connected ? `<b>Pressure:</b> ${fmt(nr.pressure, 2)} m (${fmt(nr.pressureKpa, 1)} kPa)` : ''
      ].filter(Boolean).join('<br/>');
      lines.push('    <Placemark>');
      lines.push(`      <name>${xmlEsc(n.label)}</name>`);
      lines.push(`      <styleUrl>#${st}</styleUrl>`);
      lines.push(`      <description><![CDATA[${desc}]]></description>`);
      lines.push(`      <Point><coordinates>${g.lng.toFixed(7)},${g.lat.toFixed(7)},${Number(n.elevation || 0).toFixed(2)}</coordinates></Point>`);
      lines.push('    </Placemark>');
    });
    lines.push('  </Folder>');

    // Folder 3: Pipes, Pumps & Valves
    lines.push('  <Folder><name>Pipes, Pumps &amp; Valves</name>');
    links.forEach((l) => {
      const a = nodeMap.get(l.from);
      const b = nodeMap.get(l.to);
      if (!a || !b) return;
      const lr = results && results.ok ? results.linkResults[l.id] : null;

      let coords;
      if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
        coords = l.vertices.map((v, idx) => {
          const g = idx === 0 ? nodeGeo.get(l.from) : idx === l.vertices.length - 1 ? nodeGeo.get(l.to) : Geo.canvasToGeo(v.x, v.y, effGeo);
          return `${g.lng.toFixed(7)},${g.lat.toFixed(7)},0`;
        });
      } else {
        const ga = nodeGeo.get(l.from);
        const gb = nodeGeo.get(l.to);
        coords = [`${ga.lng.toFixed(7)},${ga.lat.toFixed(7)},0`, `${gb.lng.toFixed(7)},${gb.lat.toFixed(7)},0`];
      }

      let style = 'pipeOk';
      if (l.type === 'pump') style = 'pipePump';
      else if (l.type === 'valve') style = 'pipeValve';
      else if (lr && lr.active) {
        if (lr.status === 'high') style = 'pipeHigh';
        else if (lr.velocity < 0.3) style = 'pipeLow';
      }

      const desc = [
        `<b>From → To:</b> ${xmlEsc(a.label)} → ${xmlEsc(b.label)}`,
        l.type === 'pipe' ? `<b>Length:</b> ${fmt(l.length, 2)} m | <b>Dia:</b> ${l.diameter} mm ${xmlEsc(l.material || '')}` : '',
        l.type === 'pipe' ? `<b>Roughness (C):</b> ${l.roughness ?? 130}` : '',
        l.type === 'valve' ? `<b>Valve:</b> ${l.valveType} (Setting: ${l.setting})` : '',
        l.type === 'pump' ? `<b>Pump:</b> H=${l.designHead} m, Q=${l.designFlow} L/s` : '',
        lr && lr.active ? `<b>Flow:</b> ${fmt(Math.abs(lr.flowLps), 2)} L/s | <b>Velocity:</b> ${fmt(lr.velocity, 2)} m/s` : '',
        lr && lr.active ? `<b>Headloss:</b> ${fmt(lr.headloss, 2)} m` : ''
      ].filter(Boolean).join('<br/>');

      lines.push('    <Placemark>');
      lines.push(`      <name>${xmlEsc(l.label)}</name>`);
      lines.push(`      <styleUrl>#${style}</styleUrl>`);
      lines.push(`      <description><![CDATA[${desc}]]></description>`);
      lines.push(`      <LineString><tessellate>1</tessellate><coordinates>${coords.join(' ')}</coordinates></LineString>`);
      lines.push('    </Placemark>');
    });
    lines.push('  </Folder>');

    // Folder 4: Sharp Directional Flow Arrows (Geo-referenced barbed arrow polygons — 100% offline in Google Earth)
    if (results && results.ok) {
      lines.push('  <Folder><name>Flow Direction Arrows</name>');
      links.forEach((l) => {
        if (l.type !== 'pipe') return;
        const lr = results.linkResults[l.id];
        if (!lr || !lr.active || Math.abs(lr.flowLps) <= 1e-4) return;
        const a = nodeMap.get(l.from);
        const b = nodeMap.get(l.to);
        if (!a || !b) return;
        let ptsGeo;
        if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
          ptsGeo = l.vertices.map((v, idx) => idx === 0 ? nodeGeo.get(l.from) : idx === l.vertices.length - 1 ? nodeGeo.get(l.to) : Geo.canvasToGeo(v.x, v.y, effGeo));
        } else {
          ptsGeo = [nodeGeo.get(l.from), nodeGeo.get(l.to)];
        }
        const midIdx = Math.floor((ptsGeo.length - 1) / 2);
        const g1 = ptsGeo[midIdx];
        const g2 = ptsGeo[Math.min(midIdx + 1, ptsGeo.length - 1)];
        if (!g1 || !g2) return;
        const m1 = Geo.latLngToMercator(g1.lat, g1.lng);
        const m2 = Geo.latLngToMercator(g2.lat, g2.lng);
        const segM = Math.hypot(m2.x - m1.x, m2.y - m1.y);
        if (segM < 0.5) return;
        const mx = (m1.x + m2.x) / 2;
        const my = (m1.y + m2.y) / 2;
        const rawRad = Math.atan2(m2.y - m1.y, m2.x - m1.x);
        const flowRad = lr.flowLps >= 0 ? rawRad : rawRad + Math.PI;
        const cA = Math.cos(flowRad), sA = Math.sin(flowRad);
        const aLen = Math.min(Math.max(segM * 0.14, 2.2), 9.0);
        const aWing = aLen * 0.52;
        const aNotch = aLen * 0.22;
        const ring = [
          [mx + cA * aLen, my + sA * aLen],
          [mx - cA * (aLen * 0.65) - sA * aWing, my - sA * (aLen * 0.65) + cA * aWing],
          [mx - cA * aNotch, my - sA * aNotch],
          [mx - cA * (aLen * 0.65) + sA * aWing, my - sA * (aLen * 0.65) - cA * aWing],
          [mx + cA * aLen, my + sA * aLen]
        ].map(([px, py]) => {
          const ll = Geo.mercatorToLatLng(px, py);
          return `${ll.lng.toFixed(7)},${ll.lat.toFixed(7)},0`;
        });
        const dirText = lr.flowLps >= 0 ? `${a.label} → ${b.label}` : `${b.label} → ${a.label}`;
        lines.push('    <Placemark>');
        lines.push(`      <name>${xmlEsc(l.label)} (${fmt(Math.abs(lr.flowLps), 2)} L/s)</name>`);
        lines.push('      <styleUrl>#flowArrowPoly</styleUrl>');
        lines.push(`      <description><![CDATA[<b>Flow Direction:</b> ${xmlEsc(dirText)}<br/><b>Flow:</b> ${fmt(Math.abs(lr.flowLps), 2)} L/s | <b>Velocity:</b> ${fmt(lr.velocity, 2)} m/s]]></description>`);
        lines.push(`      <Polygon><outerBoundaryIs><LinearRing><coordinates>${ring.join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`);
        lines.push('    </Placemark>');
      });
      lines.push('  </Folder>');
    }

    lines.push('</Document>');
    lines.push('</kml>');
    return lines.join('\n');
  }

  /**
   * Export WaterLite network to EPANET 2.2 / WaterGEMS standard .INP format
   */
  function exportToEPANET(network, geo) {
    const nodes = network.nodes || [];
    const links = network.links || [];
    const settings = network.settings || {};
    const gridM = settings.gridMeters || 50;
    const isDW = settings.formula === 'DW';

    const sanitizeId = (s, fallback) => {
      const clean = String(s || fallback).replace(/\s+/g, '_').replace(/[;]/g, '');
      return clean || fallback;
    };

    const usedIds = new Set();
    const nodeInpId = new Map();
    nodes.forEach((n, idx) => {
      let id = sanitizeId(n.label, n.id || `N${idx + 1}`);
      if (usedIds.has(id)) id = `${id}_${idx + 1}`;
      usedIds.add(id);
      nodeInpId.set(n.id, id);
    });

    const out = [];
    out.push('[TITLE]');
    out.push(network.name || 'WaterLite Hydraulic Network');
    out.push('Exported from WaterLite v2.0');
    out.push('');

    out.push('[JUNCTIONS]');
    out.push(';ID              Elev        Demand      Pattern');
    nodes.filter((n) => n.type === 'junction').forEach((n) => {
      out.push(`${nodeInpId.get(n.id).padEnd(16)} ${fmt(n.elevation ?? 0, 2).padEnd(11)} ${fmt(n.demand ?? 0, 3).padEnd(11)} PAT1 ;`);
    });
    out.push('');

    out.push('[RESERVOIRS]');
    out.push(';ID              Head        Pattern');
    nodes.filter((n) => n.type === 'reservoir').forEach((n) => {
      out.push(`${nodeInpId.get(n.id).padEnd(16)} ${fmt(n.head ?? n.elevation ?? 100, 2).padEnd(11)} ;`);
    });
    out.push('');

    out.push('[TANKS]');
    out.push(';ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol      VolCurve');
    nodes.filter((n) => n.type === 'tank').forEach((n) => {
      out.push(
        `${nodeInpId.get(n.id).padEnd(16)} ${fmt(n.elevation ?? 100, 2).padEnd(11)} ${fmt(n.initialLevel ?? 5, 2).padEnd(11)} ` +
        `${fmt(n.minLevel ?? 1, 2).padEnd(11)} ${fmt(n.maxLevel ?? 8, 2).padEnd(11)} ${fmt(n.diameter ?? 12, 2).padEnd(11)} 0 ;`
      );
    });
    out.push('');

    out.push('[PIPES]');
    out.push(';ID              Node1            Node2            Length      Diameter    Roughness   MinorLoss   Status');
    const linkInpId = new Map();
    const usedLinkIds = new Set();
    links.forEach((l, idx) => {
      let lid = sanitizeId(l.label, l.id || `L${idx + 1}`);
      if (usedLinkIds.has(lid)) lid = `${lid}_${idx + 1}`;
      usedLinkIds.add(lid);
      linkInpId.set(l.id, lid);
    });

    links.filter((l) => l.type === 'pipe').forEach((l) => {
      const n1 = nodeInpId.get(l.from);
      const n2 = nodeInpId.get(l.to);
      if (!n1 || !n2) return;
      const rough = isDW ? (l.roughnessDW ?? 0.1) : (l.roughness ?? 130);
      const st = l.status === 'closed' ? 'Closed' : 'Open';
      out.push(
        `${linkInpId.get(l.id).padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} ` +
        `${fmt(l.length ?? 100, 2).padEnd(11)} ${fmt(l.diameter ?? 150, 1).padEnd(11)} ` +
        `${fmt(rough, 3).padEnd(11)} 0           ${st} ;${l.material ? ' ' + l.material : ''}`
      );
    });
    out.push('');

    const pumps = links.filter((l) => l.type === 'pump');
    out.push('[PUMPS]');
    out.push(';ID              Node1            Node2            Parameters');
    pumps.forEach((l, idx) => {
      const n1 = nodeInpId.get(l.from);
      const n2 = nodeInpId.get(l.to);
      if (!n1 || !n2) return;
      out.push(`${linkInpId.get(l.id).padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} HEAD PC_${idx + 1} ;`);
    });
    out.push('');

    const valves = links.filter((l) => l.type === 'valve');
    out.push('[VALVES]');
    out.push(';ID              Node1            Node2            Diameter    Type        Setting     MinorLoss');
    valves.forEach((l) => {
      const n1 = nodeInpId.get(l.from);
      const n2 = nodeInpId.get(l.to);
      if (!n1 || !n2) return;
      out.push(
        `${linkInpId.get(l.id).padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} ` +
        `${fmt(l.diameter ?? 150, 1).padEnd(11)} ${(l.valveType || 'PRV').padEnd(11)} ${fmt(l.setting ?? 25, 2).padEnd(11)} 0 ;`
      );
    });
    out.push('');

    out.push('[CURVES]');
    out.push(';ID              X-Value     Y-Value');
    pumps.forEach((l, idx) => {
      const hd = Number(l.designHead ?? 35);
      const qd = Number(l.designFlow ?? 40);
      const hs = Number(l.shutoffHead || (hd * 1.33));
      out.push(`PC_${idx + 1}             0           ${fmt(hs, 2)}`);
      out.push(`PC_${idx + 1}             ${fmt(qd, 2).padEnd(11)} ${fmt(hd, 2)}`);
      out.push(`PC_${idx + 1}             ${fmt(qd * 1.8, 2).padEnd(11)} 0`);
    });
    out.push('');

    out.push('[PATTERNS]');
    out.push(';ID              Multipliers');
    const pat = Array.isArray(settings.pattern) && settings.pattern.length === 24
      ? settings.pattern
      : Array(24).fill(1.0);
    for (let i = 0; i < 24; i += 6) {
      out.push(`PAT1             ${pat.slice(i, i + 6).map((v) => fmt(v, 2)).join('  ')}`);
    }
    out.push('');

    out.push('[TIMES]');
    out.push('Duration           24:00');
    out.push('Hydraulic Timestep 1:00');
    out.push('Pattern Timestep   1:00');
    out.push('');

    out.push('[OPTIONS]');
    out.push('Units              LPS');
    out.push(`Headloss           ${isDW ? 'D-W' : 'H-W'}`);
    out.push('Specific Gravity   1.0');
    out.push('Viscosity          1.0');
    out.push('Trials             40');
    out.push('Accuracy           0.001');
    out.push('Pattern            PAT1');
    out.push('');

    out.push('[COORDINATES]');
    out.push(';Node            X-Coord          Y-Coord');
    nodes.forEach((n) => {
      const w = (typeof n.worldX === 'number' && typeof n.worldY === 'number')
        ? { x: n.worldX + (geo?.shiftEasting || 0), y: n.worldY + (geo?.shiftNorthing || 0) }
        : getWorldCoord(n.x, n.y, geo, gridM);
      out.push(`${nodeInpId.get(n.id).padEnd(16)} ${w.x.toFixed(3).padEnd(16)} ${w.y.toFixed(3)}`);
    });
    out.push('');

    out.push('[VERTICES]');
    out.push(';Link            X-Coord          Y-Coord');
    links.forEach((l) => {
      if (!Array.isArray(l.vertices) || l.vertices.length <= 2) return;
      const lid = linkInpId.get(l.id);
      for (let i = 1; i < l.vertices.length - 1; i++) {
        const w = getWorldCoord(l.vertices[i].x, l.vertices[i].y, geo, gridM);
        out.push(`${lid.padEnd(16)} ${w.x.toFixed(3).padEnd(16)} ${w.y.toFixed(3)}`);
      }
    });
    out.push('');
    out.push('[END]');
    return out.join('\n');
  }

  return {
    exportToDXF,
    exportToKML,
    exportToEPANET
  };
});
