/**
 * WaterLite Smart DXF-to-Hydraulic-Network Engine
 * Handles real-world & extreme CAD DXF files (up to 50+ MB):
 *  - Entities: LINE, LWPOLYLINE (with bulge arcs & closed flag), POLYLINE/VERTEX, ARC, CIRCLE, POINT, INSERT+ATTRIB, TEXT, MTEXT
 *  - Auto-detection of Pipe, Node/MH, and Level/Text layers + Single-Layer ACI Color filtering
 *  - Spatial Grid Hash O(N) Endpoint Welding, T-Junction Auto-Splitting, optional X-Crossing Splitting, Duplicate/Dangle Cleanup
 *  - Multi-Vertex Bend Preservation (exact geometric length + smooth road curves)
 *  - Multi-format Text/MTEXT/ATTRIB Regex & Spatial Matcher (MH/JN/OHT, GL/EL/E, IL, Depth, Dia+Material->C, Length, Slope, FLOWARROW)
 *  - 4-Level Elevation (GL) Fallback: Text -> 3D Z -> IDW Spot-Level Interpolation -> Default
 *  - Connected Component Analysis, QA Diagnostics, WaterLite Converter, and Nodes/Network CSV & JSON Exporters
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WaterLiteDXF = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Standard AutoCAD ACI Color Palette (common colors for UI chips)
  const ACI_COLORS = {
    1: '#ef4444', 2: '#eab308', 3: '#22c55e', 4: '#06b6d4',
    5: '#3b82f6', 6: '#d946ef', 7: '#1e293b', 8: '#64748b',
    9: '#94a3b8', 30: '#f97316', 40: '#f59e0b', 82: '#16a34a',
    92: '#15803d', 128: '#0d9488', 142: '#0284c7', 178: '#6366f1',
    230: '#ec4899', 254: '#334155', 256: '#475569'
  };

  const INSUNITS_SCALE = {
    0: { name: 'Unitless', scale: 1.0 },
    1: { name: 'Inches', scale: 0.0254 },
    2: { name: 'Feet', scale: 0.3048 },
    4: { name: 'Millimeters', scale: 0.001 },
    5: { name: 'Centimeters', scale: 0.01 },
    6: { name: 'Meters', scale: 1.0 }
  };

  function aciToHex(aci) {
    if (ACI_COLORS[aci]) return ACI_COLORS[aci];
    const hue = ((aci || 7) * 37) % 360;
    return `hsl(${hue}, 65%, 45%)`;
  }

  /**
   * Clean AutoCAD TEXT / MTEXT formatting codes
   */
  function cleanDxfText(raw) {
    if (!raw) return '';
    let s = String(raw);
    s = s.replace(/\\P/g, '\n');
    s = s.replace(/\\[A-Za-z][^;]*;/g, '');
    s = s.replace(/\\[LlOoKk]/g, '');
    s = s.replace(/%%[cC]/g, 'Ø');
    s = s.replace(/%%[dD]/g, '°');
    s = s.replace(/%%[pP]/g, '±');
    s = s.replace(/%%[uUoO]/g, '');
    s = s.replace(/[{}]/g, '');
    return s.trim();
  }

  /**
   * Tessellate DXF bulge arc between p1 and p2 into intermediate points
   */
  function tessellateBulge(p1, p2, bulge, maxSegs = 8) {
    if (!bulge || Math.abs(bulge) < 1e-4) return [];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-6) return [];

    const theta = 4 * Math.atan(bulge);
    const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
    if (!Number.isFinite(radius) || radius > 1e7) return [];

    const sagitta = (chord / 2) * Math.abs(bulge);
    const apothem = radius - sagitta;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const nx = -dy / chord;
    const ny = dx / chord;
    const sign = bulge > 0 ? 1 : -1;
    const cx = mx + sign * apothem * nx;
    const cy = my + sign * apothem * ny;

    const startA = Math.atan2(p1.y - cy, p1.x - cx);
    const steps = Math.min(maxSegs, Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 8))));
    const pts = [];
    for (let i = 1; i < steps; i++) {
      const a = startA + (theta * i) / steps;
      const frac = i / steps;
      pts.push({
        x: cx + radius * Math.cos(a),
        y: cy + radius * Math.sin(a),
        z: p1.z + (p2.z - p1.z) * frac
      });
    }
    return pts;
  }

  /**
   * Tessellate DXF ARC into polyline vertices
   */
  function tessellateArc(cx, cy, z, r, startDeg, endDeg) {
    let sweep = endDeg - startDeg;
    if (sweep <= 0) sweep += 360;
    const steps = Math.min(16, Math.max(3, Math.ceil(sweep / 22.5)));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const rad = ((startDeg + (sweep * i) / steps) * Math.PI) / 180;
      pts.push({ x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad), z: z || 0 });
    }
    return pts;
  }

  /**
   * Fast line-by-line DXF ASCII parser (handles 50 MB+ files efficiently without regex splitting whole file)
   */
  function parseDXF(text) {
    const len = text.length;
    let pos = 0;

    function nextLine() {
      if (pos >= len) return null;
      let end = text.indexOf('\n', pos);
      if (end === -1) end = len;
      let line = text.slice(pos, end);
      pos = end + 1;
      if (line.length > 0 && line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
      }
      return line;
    }

    let section = null;
    let headerVar = null;
    const header = { acadver: '?', insunits: 0 };

    const lines = [];   // { layer, color, pts: [{x,y,z}], isClosed }
    const points = [];  // { layer, color, x, y, z, kind: 'POINT'|'CIRCLE'|'INSERT', block, rotation, radius, attribs }
    const texts = [];   // { layer, color, x, y, z, text, height, rotation }
    const layerStats = new Map();

    function getLayerStat(name) {
      let st = layerStats.get(name);
      if (!st) {
        st = {
          name,
          lines: 0,
          points: 0,
          blocks: 0,
          texts: 0,
          nonzeroZ: 0,
          colors: new Map(),
          sampleTexts: [],
          sampleBlocks: new Set()
        };
        layerStats.set(name, st);
      }
      return st;
    }

    function recordColor(st, col) {
      const c = col === undefined || col === null ? 256 : col;
      st.colors.set(c, (st.colors.get(c) || 0) + 1);
    }

    // Current entity state
    let et = null;
    let layer = '0';
    let color = 256;
    let x1 = 0, y1 = 0, z1 = 0;
    let x2 = 0, y2 = 0, z2 = 0;
    let hasX2 = false;
    let elev = 0;
    let flags = 0;
    let radius = 0;
    let startAngle = 0, endAngle = 360;
    let rotation = 0;
    let height = 0;
    let blockName = '';
    let textParts = [];
    let lwVerts = [];
    let curV = null;

    // Classic POLYLINE / INSERT+ATTRIB state
    let activePolyline = null;
    let activeInsert = null;
    let attribTag = '';

    function flushEntity() {
      if (!et) return;

      if (et === 'VERTEX' && activePolyline) {
        activePolyline.pts.push({ x: x1, y: y1, z: z1 || activePolyline.elev || 0, bulge: curV ? curV.bulge : 0 });
        return;
      }
      if (et === 'SEQEND') {
        if (activePolyline) {
          emitPolyline(activePolyline.layer, activePolyline.color, activePolyline.pts, (activePolyline.flags & 1) !== 0);
          activePolyline = null;
        }
        if (activeInsert) {
          activeInsert = null;
        }
        return;
      }
      if (et === 'ATTRIB' && activeInsert) {
        const cleaned = cleanDxfText(textParts.join(''));
        if (cleaned) {
          activeInsert.attribs[attribTag || 'ATTR'] = cleaned;
          // Also index as a text entity right at the INSERT/ATTRIB position
          const st = getLayerStat(layer);
          st.texts++;
          if (st.sampleTexts.length < 8 && !st.sampleTexts.includes(cleaned)) st.sampleTexts.push(cleaned.slice(0, 60));
          texts.push({ layer, color, x: x1 || activeInsert.x, y: y1 || activeInsert.y, z: z1 || activeInsert.z, text: cleaned, height, rotation, fromAttrib: attribTag });
        }
        return;
      }

      const st = getLayerStat(layer);

      if (et === 'LINE') {
        st.lines++;
        recordColor(st, color);
        if (Math.abs(z1) > 1e-4 || Math.abs(z2) > 1e-4) st.nonzeroZ++;
        lines.push({
          layer,
          color,
          pts: [
            { x: x1, y: y1, z: z1 },
            { x: x2, y: y2, z: z2 }
          ]
        });
      } else if (et === 'LWPOLYLINE') {
        if (curV) lwVerts.push(curV);
        emitPolyline(layer, color, lwVerts.map((v) => ({ x: v.x, y: v.y, z: elev, bulge: v.bulge || 0 })), (flags & 1) !== 0);
      } else if (et === 'POLYLINE') {
        activePolyline = { layer, color, flags, elev: z1 || elev || 0, pts: [] };
      } else if (et === 'ARC') {
        if (radius > 1e-4) {
          const pts = tessellateArc(x1, y1, z1, radius, startAngle, endAngle);
          st.lines++;
          recordColor(st, color);
          if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
          lines.push({ layer, color, pts });
        }
      } else if (et === 'POINT') {
        st.points++;
        recordColor(st, color);
        if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
        points.push({ layer, color, x: x1, y: y1, z: z1, kind: 'POINT', block: '', rotation: 0, radius: 0, attribs: {} });
      } else if (et === 'CIRCLE') {
        st.points++;
        recordColor(st, color);
        if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
        points.push({ layer, color, x: x1, y: y1, z: z1, kind: 'CIRCLE', block: 'CIRCLE', rotation: 0, radius, attribs: {} });
      } else if (et === 'INSERT') {
        st.blocks++;
        recordColor(st, color);
        if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
        if (blockName && st.sampleBlocks.size < 6) st.sampleBlocks.add(blockName);
        const ins = { layer, color, x: x1, y: y1, z: z1, kind: 'INSERT', block: blockName, rotation, radius: 0, attribs: {} };
        points.push(ins);
        activeInsert = ins;
      } else if (et === 'TEXT' || et === 'MTEXT') {
        const cleaned = cleanDxfText(textParts.join(''));
        if (cleaned) {
          st.texts++;
          recordColor(st, color);
          if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
          if (st.sampleTexts.length < 8 && !st.sampleTexts.includes(cleaned)) {
            st.sampleTexts.push(cleaned.replace(/\n/g, ' | ').slice(0, 65));
          }
          // For aligned TEXT, code 11/21 is often the visual anchor if code 72/73 != 0, else 10/20
          const tx = hasX2 && (Math.abs(x2) > 1e-6 || Math.abs(y2) > 1e-6) ? x2 : x1;
          const ty = hasX2 && (Math.abs(x2) > 1e-6 || Math.abs(y2) > 1e-6) ? y2 : y1;
          texts.push({ layer, color, x: tx, y: ty, z: z1, text: cleaned, height, rotation });
        }
      }
    }

    function emitPolyline(lName, col, rawPts, closed) {
      if (!rawPts || rawPts.length < 2) return;
      const st = getLayerStat(lName);
      const pts = [];
      const count = closed ? rawPts.length : rawPts.length - 1;
      for (let i = 0; i < count; i++) {
        const a = rawPts[i];
        const b = rawPts[(i + 1) % rawPts.length];
        pts.push({ x: a.x, y: a.y, z: a.z || 0 });
        if (a.bulge && Math.abs(a.bulge) > 1e-4) {
          const arcPts = tessellateBulge(a, b, a.bulge);
          for (let j = 0; j < arcPts.length; j++) pts.push(arcPts[j]);
        }
      }
      const last = closed ? rawPts[0] : rawPts[rawPts.length - 1];
      pts.push({ x: last.x, y: last.y, z: last.z || 0 });

      st.lines++;
      recordColor(st, col);
      if (pts.some((p) => Math.abs(p.z) > 1e-4)) st.nonzeroZ++;
      lines.push({ layer: lName, color: col, pts });
    }

    function resetEntity(newType) {
      et = newType;
      layer = '0';
      color = 256;
      x1 = 0; y1 = 0; z1 = 0;
      x2 = 0; y2 = 0; z2 = 0;
      hasX2 = false;
      elev = 0;
      flags = 0;
      radius = 0;
      startAngle = 0; endAngle = 360;
      rotation = 0;
      height = 0;
      blockName = '';
      textParts = [];
      lwVerts = [];
      curV = null;
      attribTag = '';
    }

    while (true) {
      const codeStr = nextLine();
      if (codeStr === null) break;
      const valStr = nextLine();
      if (valStr === null) break;
      const code = codeStr.trim();

      if (code === '0') {
        const v = valStr.trim();
        if (v === 'SECTION') {
          const c2 = nextLine();
          const v2 = nextLine();
          if (v2 === null) break;
          section = v2.trim();
          resetEntity(null);
          continue;
        }
        if (v === 'ENDSEC') {
          if (section === 'ENTITIES') flushEntity();
          section = null;
          resetEntity(null);
          activePolyline = null;
          activeInsert = null;
          continue;
        }
        if (section === 'ENTITIES') {
          flushEntity();
          resetEntity(v);
        }
        continue;
      }

      if (section === 'HEADER') {
        if (code === '9') headerVar = valStr.trim();
        else if (headerVar === '$ACADVER' && code === '1') header.acadver = valStr.trim();
        else if (headerVar === '$INSUNITS' && code === '70') header.insunits = parseInt(valStr.trim(), 10) || 0;
        continue;
      }

      if (section !== 'ENTITIES' || !et) continue;

      if (code === '8') layer = valStr.trim();
      else if (code === '62') color = parseInt(valStr.trim(), 10) || 256;
      else if (code === '38') elev = parseFloat(valStr) || 0;
      else if (code === '70') flags = parseInt(valStr.trim(), 10) || 0;
      else if (code === '40') { const f = parseFloat(valStr) || 0; radius = f; height = f; }
      else if (code === '50') { const f = parseFloat(valStr) || 0; rotation = f; startAngle = f; }
      else if (code === '51') endAngle = parseFloat(valStr) || 360;
      else if (code === '2') {
        if (et === 'INSERT') blockName = valStr.trim();
        else if (et === 'ATTRIB') attribTag = valStr.trim().toUpperCase();
      } else if (code === '1' || code === '3') {
        if (et === 'TEXT' || et === 'MTEXT' || et === 'ATTRIB') textParts.push(valStr);
      } else if (code === '10') {
        const f = parseFloat(valStr) || 0;
        if (et === 'LWPOLYLINE') {
          if (curV) lwVerts.push(curV);
          curV = { x: f, y: 0, bulge: 0 };
        } else {
          x1 = f;
        }
      } else if (code === '20') {
        const f = parseFloat(valStr) || 0;
        if (et === 'LWPOLYLINE' && curV) curV.y = f;
        else y1 = f;
      } else if (code === '30') {
        z1 = parseFloat(valStr) || 0;
      } else if (code === '42') {
        const f = parseFloat(valStr) || 0;
        if (et === 'LWPOLYLINE' && curV) curV.bulge = f;
        else if (et === 'VERTEX') { curV = curV || { bulge: 0 }; curV.bulge = f; }
      } else if (code === '11') { x2 = parseFloat(valStr) || 0; hasX2 = true; }
      else if (code === '21') { y2 = parseFloat(valStr) || 0; hasX2 = true; }
      else if (code === '31') z2 = parseFloat(valStr) || 0;
    }

    // Auto-classify layers with smart engineering heuristics
    const layers = Array.from(layerStats.values()).map((st) => {
      const role = suggestLayerRole(st);
      const topColors = Array.from(st.colors.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([aci, count]) => ({ aci, count, hex: aciToHex(aci) }));
      return {
        name: st.name,
        lines: st.lines,
        points: st.points,
        blocks: st.blocks,
        texts: st.texts,
        nonzeroZ: st.nonzeroZ,
        total: st.lines + st.points + st.blocks + st.texts,
        colors: topColors,
        sampleTexts: st.sampleTexts,
        sampleBlocks: Array.from(st.sampleBlocks),
        suggestedRole: role
      };
    }).sort((a, b) => b.total - a.total);

    // If no layer was auto-classified as 'pipe' (e.g., ZONE-4 single-layer 0 or CENTER LINE only), fallback intelligently
    const hasPipeLayer = layers.some((l) => l.suggestedRole === 'pipe');
    if (!hasPipeLayer) {
      const fallback = layers.find((l) => /center|propos|main|line/i.test(l.name) && l.lines > 0)
        || layers.find((l) => l.lines > 0 && !/freme|frame|title|legend|border/i.test(l.name));
      if (fallback) fallback.suggestedRole = 'pipe';
    }

    // Detect likely unit scale (guard against misleading INSUNITS common in CAD drawings!)
    const unitInfo = INSUNITS_SCALE[header.insunits] || INSUNITS_SCALE[0];
    let suggestedScale = unitInfo.scale;
    const pipeLayerNames = new Set(layers.filter((l) => l.suggestedRole === 'pipe').map((l) => l.name));
    const sampleSegLens = [];
    for (let i = 0; i < lines.length && sampleSegLens.length < 500; i++) {
      if (!pipeLayerNames.has(lines[i].layer)) continue;
      const pts = lines[i].pts;
      let segL = 0;
      for (let j = 1; j < pts.length; j++) segL += Math.hypot(pts[j].x - pts[j - 1].x, pts[j].y - pts[j - 1].y);
      if (segL > 1e-4) sampleSegLens.push(segL);
    }
    if (sampleSegLens.length > 0) {
      sampleSegLens.sort((a, b) => a - b);
      const medL = sampleSegLens[Math.floor(sampleSegLens.length / 2)];
      // Only treat as millimeters if median segment length is clearly in mm (> 800 units)
      if (medL > 800) {
        suggestedScale = 0.001;
      } else {
        suggestedScale = 1.0;
      }
    }

    return {
      header,
      suggestedScale,
      layers,
      raw: { lines, points, texts }
    };
  }

  /**
   * Auto-suggest role for a DXF layer: 'pipe' | 'node' | 'level' | 'ignore'
   */
  function suggestLayerRole(st) {
    const n = st.name.toLowerCase();
    const txts = st.sampleTexts.join(' ');
    const blks = Array.from(st.sampleBlocks).join(' ').toLowerCase();

    // Strong clutter / non-network layers
    if (/^(freme|frame|title|legend|north|sheet|dim|building|school|temple|mosque|tree|well|hp|h\.p\.|electric|transformer|culvert|canal|pond|park|furniture|boundary|boundry|site boundary|house ?holds?|road text|sub division|polygon|tbm|water-dia|box)$/i.test(n)) {
      return 'ignore';
    }
    if (/(house ?hold|title|legend|freme|frame|building|temple|mosque|school|tree|transformer|north)/i.test(n)) {
      return 'ignore';
    }

    // Explicit Pipe / Sewer / Water line layers
    if (st.lines > 0 && /(pipe|sewer|sever|water ?line|propos|trunk|damaged|rising|dist|conduit|main)/i.test(n)) {
      return 'pipe';
    }
    if (st.lines > 0 && /flowarrow/i.test(blks)) {
      return 'pipe';
    }

    // Explicit Node / Manhole / Tank / Source layers
    if (/(^node|^mh|manhole|junction|jn|elsr|oht|tank|reservoir|chamber)/i.test(n) && (st.blocks > 0 || st.points > 0 || st.texts > 0)) {
      return 'node';
    }
    if (/(two_concentric|filled_circle|reservoir|triangle)/i.test(blks)) {
      return 'node';
    }

    // Explicit Elevation / Spot Level / Invert Level layers
    if (/(^level|^elev|^gl$|^il$|invert ?level|^rl$|spot|^c$)/i.test(n) && (st.texts > 0 || st.nonzeroZ > 0)) {
      return 'level';
    }
    if (st.lines === 0 && st.texts > 0 && /\b(gl|el|il)\s*[-=:]\s*\d+/i.test(txts)) {
      return 'node';
    }

    // Center line fallback
    if (st.lines > 0 && /center ?line|cl/i.test(n)) {
      return 'pipe';
    }

    // Pure road edges / cart tracks / drains without pipe labels -> ignore by default (user can still check them!)
    if (/^(cc|bt|boe|er|ilr|dr|nala|drain|cart track|cl cart track|road|cc road|road bt|il\.\.)$/i.test(n)) {
      return 'ignore';
    }

    return 'ignore';
  }

  // --- Spatial Grid Hash for O(1) Nearest Neighbor & Endpoint Welding ---
  class SpatialGrid {
    constructor(cellSize) {
      this.cell = Math.max(cellSize || 1, 1e-4);
      this.map = new Map();
    }
    _key(cx, cy) { return `${cx},${cy}`; }
    insert(x, y, item) {
      const cx = Math.floor(x / this.cell);
      const cy = Math.floor(y / this.cell);
      const k = this._key(cx, cy);
      let arr = this.map.get(k);
      if (!arr) { arr = []; this.map.set(k, arr); }
      arr.push({ x, y, item });
    }
    queryRadius(x, y, radius) {
      const rCells = Math.ceil(radius / this.cell);
      const cx0 = Math.floor(x / this.cell);
      const cy0 = Math.floor(y / this.cell);
      const r2 = radius * radius;
      const out = [];
      for (let dx = -rCells; dx <= rCells; dx++) {
        for (let dy = -rCells; dy <= rCells; dy++) {
          const arr = this.map.get(this._key(cx0 + dx, cy0 + dy));
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            const p = arr[i];
            const d2 = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
            if (d2 <= r2) out.push({ item: p.item, dist: Math.sqrt(d2), x: p.x, y: p.y });
          }
        }
      }
      return out;
    }
    nearest(x, y, maxRadius) {
      const hits = this.queryRadius(x, y, maxRadius);
      if (hits.length === 0) return null;
      let best = hits[0];
      for (let i = 1; i < hits.length; i++) {
        if (hits[i].dist < best.dist) best = hits[i];
      }
      return best;
    }
  }

  // --- Geometry Helpers ---
  function dist2D(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function polylineLength(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += dist2D(pts[i - 1], pts[i]);
    return total;
  }

  function pointOnSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) return { t: 0, x: ax, y: ay, dist: Math.hypot(px - ax, py - ay) };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    const x = ax + t * dx;
    const y = ay + t * dy;
    return { t, x, y, dist: Math.hypot(px - x, py - y) };
  }

  function segmentIntersection2D(a, b, c, d) {
    const rX = b.x - a.x, rY = b.y - a.y;
    const sX = d.x - c.x, sY = d.y - c.y;
    const denom = rX * sY - rY * sX;
    if (Math.abs(denom) < 1e-10) return null;
    const qpx = c.x - a.x, qpy = c.y - a.y;
    const t = (qpx * sY - qpy * sX) / denom;
    const u = (qpx * rY - qpy * rX) / denom;
    if (t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99) {
      return {
        t, u,
        x: a.x + t * rX,
        y: a.y + t * rY,
        z: (a.z || 0) + t * ((b.z || 0) - (a.z || 0))
      };
    }
    return null;
  }

  function pointToPolylineInfo(px, py, pts) {
    let bestDist = Infinity;
    let bestAngle = 0;
    for (let i = 1; i < pts.length; i++) {
      const proj = pointOnSegment(px, py, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      if (proj.dist < bestDist) {
        bestDist = proj.dist;
        bestAngle = Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x);
      }
    }
    return { dist: bestDist, angle: bestAngle };
  }

  function polylineMidpoint(pts) {
    const total = polylineLength(pts);
    if (total < 1e-6 || pts.length < 2) return pts[0] || { x: 0, y: 0 };
    const half = total / 2;
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = dist2D(pts[i - 1], pts[i]);
      if (acc + seg >= half && seg > 1e-9) {
        const f = (half - acc) / seg;
        return {
          x: pts[i - 1].x + f * (pts[i].x - pts[i - 1].x),
          y: pts[i - 1].y + f * (pts[i].y - pts[i - 1].y)
        };
      }
      acc += seg;
    }
    return pts[Math.floor(pts.length / 2)];
  }

  // --- Engineering Text Attribute Classifier (Indian + International formats) ---
  function classifyTextLine(rawLine, layerName = '') {
    const s = rawLine.trim();
    if (!s || s.length > 48) return null;
    const lowLayer = (layerName || '').toLowerCase();

    // Ignore obvious road/title/household labels
    if (/^(hh-\d+|tbm|bt|cc|er|boe|rcc|ilr|stone|ct|re|tl|bl|sp|ep|cl|loop|00)$/i.test(s)) return null;

    // 1. Node / Source / Manhole Label
    if (/^(oht|elsr|esr|ohsr|ugr|tank|res|reservoir|sump|wtp|stp|ips)[-\s_]?\d*[a-z]?$/i.test(s)) {
      const isTank = /^(oht|elsr|esr|ohsr|tank)/i.test(s);
      return { kind: 'nodeLabel', value: s.toUpperCase(), nodeType: isTank ? 'tank' : 'reservoir' };
    }
    if (/^(mh|jn|j|n|m|nd|node)[-\s_]\d+([-\s_]\d+)*$/i.test(s)) {
      return { kind: 'nodeLabel', value: s.toUpperCase(), nodeType: 'junction' };
    }

    // 2. Pipe Label (P-101, CO-9560, PIPE-12)
    if (/^(p|co|pipe|ln)[-\s_]\d+([-\s_]\d+)*$/i.test(s)) {
      return { kind: 'pipeLabel', value: s.toUpperCase() };
    }

    // 3. Explicit Invert Level (IL-76.22 m, IL=60.23)
    let m = /^(?:i\.?l\.?|inv(?:ert)?)\s*[-=:\s]\s*(-?\d+(?:\.\d+)?)\s*(?:m|mtr)?$/i.exec(s);
    if (m) return { kind: 'il', value: parseFloat(m[1]) };

    // 4. Explicit Ground Level / Elevation (GL-77.81 m, GL=78.73, G.L=100.00, EL-77.87 m, E-77.31 m, RL 78.4)
    m = /^(?:g\.?l\.?|e\.?l\.?|r\.?l\.?|elev|e)\s*[-=:\s]\s*(-?\d+(?:\.\d+)?)\s*(?:m|mtr)?$/i.exec(s);
    if (m) return { kind: 'gl', value: parseFloat(m[1]) };

    // 5. Explicit Pipe Length (L-3m, L-4.1 m, L=25.5m)
    m = /^l(?:en|ength)?\s*[-=:]\s*(\d[\d,]*(?:\.\d+)?)\s*(?:m|mtr|mtrs)?$/i.exec(s);
    if (m) return { kind: 'length', value: parseFloat(m[1].replace(/,/g, '')) };

    // 6. Combined Diameter + Material (110HD, 200DI, 160HDPE, 90PVC, 150CI, 250GI, 300MS, 600RCC, 110UPVC)
    m = /^(?:d|dia|dn|ø)?\s*[-=:]?\s*(\d{2,4}(?:\.\d+)?)\s*(?:mm)?\s*(hdpe|hd|upvc|pvc|di|ci|gi|ms|rcc|ac|k7|k9)\b/i.exec(s);
    if (m) {
      const dia = parseFloat(m[1]);
      const mat = normalizeMaterial(m[2]);
      if (dia >= 15 && dia <= 3500) {
        return { kind: 'dia', value: dia, material: mat.name, roughness: mat.c };
      }
    }

    // 7. Explicit Diameter in mm (D-200.0 mm, 200.0 mm, 1,400.0 mm, Ø150, DN200)
    m = /^(?:d|dia|dn|ø)\s*[-=:\s]?\s*(\d[\d,]*(?:\.\d+)?)\s*mm$/i.exec(s)
      || /^(\d[\d,]*(?:\.\d+)?)\s*mm$/i.exec(s)
      || /^(?:dn|ø|dia)\s*[-=:\s]?\s*(\d{2,4}(?:\.\d+)?)$/i.exec(s);
    if (m) {
      const dia = parseFloat(m[1].replace(/,/g, ''));
      if (dia >= 15 && dia <= 3500) return { kind: 'dia', value: dia, material: '', roughness: null };
    }

    // 8. Slope (250 1/S, 1,000 1/S, 250.00 H:V, 1:250, 0.4%)
    if (/^(\d[\d,]*(?:\.\d+)?)\s*(?:1\/s|h:v)$/i.test(s) || /^1\s*:\s*\d+/i.test(s) || /^\d+(?:\.\d+)?\s*%$/.test(s)) {
      return { kind: 'slope', value: s };
    }

    // 9. Depth (D-6.09 m, DEP=2.5 m)
    m = /^(?:d|dep|depth)\s*[-=:]\s*(\d+(?:\.\d+)?)\s*m$/i.exec(s);
    if (m) {
      const val = parseFloat(m[1]);
      if (val >= 0 && val <= 35) return { kind: 'depth', value: val };
    }

    // 10. Context-dependent bare numbers with 'm' (e.g. '79.381m' on node layer = GL, '1.20 m' on node = Depth, '18m' / '151.6 m' on pipe layer = Length)
    m = /^(-?\d[\d,]*(?:\.\d+)?)\s*m$/i.exec(s);
    if (m) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (/(node|mh|level|elev|gl)/i.test(lowLayer)) {
        if (val >= 20 && val <= 4000) return { kind: 'gl', value: val };
        if (val > 0 && val < 20) return { kind: 'depth', value: val };
      } else {
        if (val > 0 && val <= 5000) return { kind: 'length', value: val };
      }
    }

    // 11. Bare numeric spot elevation on level/elevation layers (e.g., '77.338', '76.3255')
    if (/(level|elev|spot|^c$|gl|node)/i.test(lowLayer)) {
      m = /^(-?\d+(?:\.\d+)?)$/.exec(s);
      if (m) {
        const val = parseFloat(m[1]);
        if (val >= -50 && val <= 5000 && Math.abs(val) > 0.01) {
          return { kind: 'spotLevel', value: val };
        }
      }
    }

    return null;
  }

  function normalizeMaterial(code) {
    const c = (code || '').toUpperCase();
    if (c === 'HD' || c === 'HDPE') return { name: 'HDPE', c: 145 };
    if (c === 'PVC' || c === 'UPVC') return { name: 'uPVC', c: 145 };
    if (c === 'DI' || c === 'K7' || c === 'K9') return { name: 'DI', c: 130 };
    if (c === 'CI') return { name: 'CI', c: 120 };
    if (c === 'GI') return { name: 'GI', c: 120 };
    if (c === 'MS') return { name: 'MS', c: 125 };
    if (c === 'RCC') return { name: 'RCC', c: 130 };
    if (c === 'AC') return { name: 'AC', c: 130 };
    return { name: c, c: 130 };
  }

  /**
   * Build design-ready topological network from parsed DXF + user options
   */
  function buildNetworkFromDXF(parsed, options = {}) {
    const pipeLayers = new Set(options.pipeLayers || parsed.layers.filter((l) => l.suggestedRole === 'pipe').map((l) => l.name));
    const nodeLayers = new Set(options.nodeLayers || parsed.layers.filter((l) => l.suggestedRole === 'node').map((l) => l.name));
    const levelLayers = new Set(options.levelLayers || parsed.layers.filter((l) => l.suggestedRole === 'level').map((l) => l.name));
    const allowedColors = options.allowedColors && options.allowedColors.length > 0 ? new Set(options.allowedColors) : null;

    const unitScale = Number(options.unitScale) || parsed.suggestedScale || 1.0;
    const snapTol = Math.max(Number(options.snapTol ?? 0.5), 0.01);
    const splitTJunctions = options.splitTJunctions !== false;
    const splitXCrossings = Boolean(options.splitXCrossings);
    const trimTinyDangles = Boolean(options.trimTinyDangles);
    const clipOutliers = options.clipOutliers !== false;
    const textSearchRadius = Math.max(Number(options.textSearchRadius ?? 12), 1);
    const lengthMode = options.lengthMode || 'auto'; // 'auto' | 'geom' | 'text'
    const defaultDia = Number(options.defaultDia) || 150;
    const defaultRoughness = Number(options.defaultRoughness) || 130;
    const defaultElevation = Number(options.defaultElevation) || 100;
    const defaultDemand = Number(options.defaultDemand) || 0;

    // 1. Filter & scale pipe polylines
    let rawPolys = [];
    const srcLines = parsed.raw.lines;
    for (let i = 0; i < srcLines.length; i++) {
      const ln = srcLines[i];
      if (!pipeLayers.has(ln.layer)) continue;
      if (allowedColors && !allowedColors.has(ln.color)) continue;

      const pts = ln.pts.map((p) => ({
        x: p.x * unitScale,
        y: p.y * unitScale,
        z: (p.z || 0) * unitScale
      }));
      // Remove consecutive duplicate vertices
      const clean = [pts[0]];
      for (let j = 1; j < pts.length; j++) {
        if (dist2D(clean[clean.length - 1], pts[j]) > 1e-4) clean.push(pts[j]);
      }
      if (clean.length < 2) continue;
      const gLen = polylineLength(clean);
      if (gLen < 0.05) continue; // Ignore zero-length specks
      rawPolys.push({ layer: ln.layer, color: ln.color, pts: clean });
    }

    if (rawPolys.length === 0) {
      return {
        ok: false,
        error: 'No valid pipe lines/polylines found on the selected layers/colors.'
      };
    }

    // 2. Spatial Outlier / Legend Clipping (IQR fence on pipe midpoints)
    let outliersRemoved = 0;
    if (clipOutliers && rawPolys.length >= 10) {
      const mxs = [], mys = [];
      for (let i = 0; i < rawPolys.length; i++) {
        const m = rawPolys[i].pts[0];
        mxs.push(m.x); mys.push(m.y);
      }
      mxs.sort((a, b) => a - b);
      mys.sort((a, b) => a - b);
      const q1x = mxs[Math.floor(mxs.length * 0.25)], q3x = mxs[Math.floor(mxs.length * 0.75)];
      const q1y = mys[Math.floor(mys.length * 0.25)], q3y = mys[Math.floor(mys.length * 0.75)];
      const iqrx = Math.max(q3x - q1x, 500);
      const iqry = Math.max(q3y - q1y, 500);
      const minX = q1x - 4 * iqrx, maxX = q3x + 4 * iqrx;
      const minY = q1y - 4 * iqry, maxY = q3y + 4 * iqry;

      const kept = [];
      for (let i = 0; i < rawPolys.length; i++) {
        const p0 = rawPolys[i].pts[0];
        if (p0.x >= minX && p0.x <= maxX && p0.y >= minY && p0.y <= maxY) kept.push(rawPolys[i]);
        else outliersRemoved++;
      }
      if (kept.length > 0) rawPolys = kept;
    }

    // 3. T-Junction Auto-Splitting (if an endpoint of one polyline touches the interior of another polyline)
    let tJunctionSplits = 0;
    if (splitTJunctions && rawPolys.length <= 50000) {
      const epGrid = new SpatialGrid(Math.max(snapTol * 4, 2));
      for (let i = 0; i < rawPolys.length; i++) {
        const pts = rawPolys[i].pts;
        epGrid.insert(pts[0].x, pts[0].y, { polyIdx: i, x: pts[0].x, y: pts[0].y, z: pts[0].z });
        const last = pts[pts.length - 1];
        epGrid.insert(last.x, last.y, { polyIdx: i, x: last.x, y: last.y, z: last.z });
      }

      const splitPolys = [];
      for (let i = 0; i < rawPolys.length; i++) {
        const poly = rawPolys[i];
        const pts = poly.pts;
        const splits = []; // { segIdx, t, x, y, z }

        for (let s = 0; s < pts.length - 1; s++) {
          const a = pts[s], b = pts[s + 1];
          const segLen = dist2D(a, b);
          if (segLen < snapTol * 2) continue;

          const minX = Math.min(a.x, b.x) - snapTol;
          const maxX = Math.max(a.x, b.x) + snapTol;
          const minY = Math.min(a.y, b.y) - snapTol;
          const maxY = Math.max(a.y, b.y) + snapTol;
          const midX = (a.x + b.x) / 2;
          const midY = (a.y + b.y) / 2;
          const searchR = segLen / 2 + snapTol;

          const cand = epGrid.queryRadius(midX, midY, searchR);
          for (let c = 0; c < cand.length; c++) {
            const ep = cand[c].item;
            if (ep.polyIdx === i) continue;
            if (ep.x < minX || ep.x > maxX || ep.y < minY || ep.y > maxY) continue;
            // Ignore if already at polyline start or end
            if (dist2D(ep, pts[0]) <= snapTol || dist2D(ep, pts[pts.length - 1]) <= snapTol) continue;

            const proj = pointOnSegment(ep.x, ep.y, a.x, a.y, b.x, b.y);
            if (proj.dist <= snapTol) {
              const distFromA = proj.t * segLen;
              const distFromB = (1 - proj.t) * segLen;
              if (distFromA > snapTol * 0.5 && distFromB > snapTol * 0.5) {
                splits.push({
                  segIdx: s,
                  t: proj.t,
                  x: ep.x,
                  y: ep.y,
                  z: ep.z || (a.z + proj.t * (b.z - a.z))
                });
              }
            }
          }
        }

        if (splits.length === 0) {
          splitPolys.push(poly);
        } else {
          splits.sort((u, v) => (u.segIdx - v.segIdx) || (u.t - v.t));
          let curPts = [pts[0]];
          let spCursor = 0;
          for (let s = 0; s < pts.length - 1; s++) {
            while (spCursor < splits.length && splits[spCursor].segIdx === s) {
              const sp = splits[spCursor++];
              if (dist2D(curPts[curPts.length - 1], sp) > snapTol * 0.4) {
                curPts.push({ x: sp.x, y: sp.y, z: sp.z });
                if (polylineLength(curPts) >= 0.05) {
                  splitPolys.push({ layer: poly.layer, color: poly.color, pts: curPts });
                  tJunctionSplits++;
                }
                curPts = [{ x: sp.x, y: sp.y, z: sp.z }];
              }
            }
            curPts.push(pts[s + 1]);
          }
          if (curPts.length >= 2 && polylineLength(curPts) >= 0.05) {
            splitPolys.push({ layer: poly.layer, color: poly.color, pts: curPts });
          }
        }
      }
      rawPolys = splitPolys;
    }

    // 4. Optional X-Crossing Splitting (for unsplit 2D road-centerline grids)
    let xCrossingSplits = 0;
    if (splitXCrossings && rawPolys.length <= 4000) {
      const segs = [];
      for (let i = 0; i < rawPolys.length; i++) {
        const pts = rawPolys[i].pts;
        for (let s = 0; s < pts.length - 1; s++) {
          segs.push({ polyIdx: i, segIdx: s, a: pts[s], b: pts[s + 1] });
        }
      }
      const polySplits = new Map();
      for (let i = 0; i < segs.length; i++) {
        const s1 = segs[i];
        const minX1 = Math.min(s1.a.x, s1.b.x), maxX1 = Math.max(s1.a.x, s1.b.x);
        const minY1 = Math.min(s1.a.y, s1.b.y), maxY1 = Math.max(s1.a.y, s1.b.y);
        for (let j = i + 1; j < segs.length; j++) {
          const s2 = segs[j];
          if (s1.polyIdx === s2.polyIdx) continue;
          if (Math.max(s2.a.x, s2.b.x) < minX1 || Math.min(s2.a.x, s2.b.x) > maxX1) continue;
          if (Math.max(s2.a.y, s2.b.y) < minY1 || Math.min(s2.a.y, s2.b.y) > maxY1) continue;
          const hit = segmentIntersection2D(s1.a, s1.b, s2.a, s2.b);
          if (hit) {
            if (!polySplits.has(s1.polyIdx)) polySplits.set(s1.polyIdx, []);
            if (!polySplits.has(s2.polyIdx)) polySplits.set(s2.polyIdx, []);
            polySplits.get(s1.polyIdx).push({ segIdx: s1.segIdx, t: hit.t, x: hit.x, y: hit.y, z: hit.z });
            polySplits.get(s2.polyIdx).push({ segIdx: s2.segIdx, t: hit.u, x: hit.x, y: hit.y, z: hit.z });
            xCrossingSplits++;
          }
        }
      }
      if (polySplits.size > 0) {
        const nextPolys = [];
        for (let i = 0; i < rawPolys.length; i++) {
          const poly = rawPolys[i];
          const splits = polySplits.get(i);
          if (!splits) { nextPolys.push(poly); continue; }
          splits.sort((u, v) => (u.segIdx - v.segIdx) || (u.t - v.t));
          let curPts = [poly.pts[0]];
          let spCursor = 0;
          for (let s = 0; s < poly.pts.length - 1; s++) {
            while (spCursor < splits.length && splits[spCursor].segIdx === s) {
              const sp = splits[spCursor++];
              if (dist2D(curPts[curPts.length - 1], sp) > 0.05) {
                curPts.push({ x: sp.x, y: sp.y, z: sp.z });
                nextPolys.push({ layer: poly.layer, color: poly.color, pts: curPts });
                curPts = [{ x: sp.x, y: sp.y, z: sp.z }];
              }
            }
            curPts.push(poly.pts[s + 1]);
          }
          if (curPts.length >= 2 && polylineLength(curPts) >= 0.05) {
            nextPolys.push({ layer: poly.layer, color: poly.color, pts: curPts });
          }
        }
        rawPolys = nextPolys;
      }
    }

    // 5. Endpoint Welding into Unique Topological Nodes
    const nodeGrid = new SpatialGrid(Math.max(snapTol * 2, 1));
    const nodes = [];
    let weldedCount = 0;

    function getOrCreateNode(pt) {
      const hit = nodeGrid.nearest(pt.x, pt.y, snapTol);
      if (hit) {
        const nd = hit.item;
        if (hit.dist > 1e-4) weldedCount++;
        if (!nd.hasZ && Math.abs(pt.z) > 1e-4) {
          nd.z = pt.z;
          nd.hasZ = true;
        }
        return nd;
      }
      const id = `N${nodes.length + 1}`;
      const nd = {
        id,
        label: '',
        type: 'junction',
        x: pt.x,
        y: pt.y,
        z: Math.abs(pt.z) > 1e-4 ? pt.z : null,
        hasZ: Math.abs(pt.z) > 1e-4,
        gl: null,
        il: null,
        depth: null,
        glSource: 'none',
        degree: 0,
        demand: defaultDemand
      };
      nodes.push(nd);
      nodeGrid.insert(nd.x, nd.y, nd);
      return nd;
    }

    // Build links & remove self-loops / exact duplicate links
    const links = [];
    const seenEdgeKeys = new Set();
    let duplicatesRemoved = 0;

    for (let i = 0; i < rawPolys.length; i++) {
      const poly = rawPolys[i];
      const startPt = poly.pts[0];
      const endPt = poly.pts[poly.pts.length - 1];
      const nFrom = getOrCreateNode(startPt);
      const nTo = getOrCreateNode(endPt);
      if (nFrom.id === nTo.id) {
        duplicatesRemoved++;
        continue;
      }

      const geomLen = polylineLength(poly.pts);
      const mid = polylineMidpoint(poly.pts);
      const pairKey = nFrom.id < nTo.id ? `${nFrom.id}_${nTo.id}` : `${nTo.id}_${nFrom.id}`;
      const edgeKey = `${pairKey}_${Math.round(mid.x)}_${Math.round(mid.y)}`;
      if (seenEdgeKeys.has(edgeKey)) {
        duplicatesRemoved++;
        continue;
      }
      seenEdgeKeys.add(edgeKey);

      // Snap exact endpoints to welded node coordinates while preserving interior bends
      const snappedPts = poly.pts.slice();
      snappedPts[0] = { x: nFrom.x, y: nFrom.y, z: startPt.z };
      snappedPts[snappedPts.length - 1] = { x: nTo.x, y: nTo.y, z: endPt.z };

      links.push({
        id: `P${links.length + 1}`,
        label: '',
        type: 'pipe',
        from: nFrom.id,
        to: nTo.id,
        layer: poly.layer,
        color: poly.color,
        pts: snappedPts,
        mid,
        geomLength: geomLen,
        textLength: null,
        length: geomLen,
        diameter: null,
        material: '',
        roughness: defaultRoughness,
        slope: '',
        status: 'open'
      });
    }

    // Optional: Trim tiny overshoot dangles (< 0.5m stubs connected to degree-1 dead-end)
    let danglesRemoved = 0;
    if (trimTinyDangles) {
      const deg = new Map();
      links.forEach((l) => {
        deg.set(l.from, (deg.get(l.from) || 0) + 1);
        deg.set(l.to, (deg.get(l.to) || 0) + 1);
      });
      for (let i = links.length - 1; i >= 0; i--) {
        const l = links[i];
        if (l.geomLength < Math.max(snapTol * 1.5, 0.5) && (deg.get(l.from) === 1 || deg.get(l.to) === 1)) {
          links.splice(i, 1);
          danglesRemoved++;
        }
      }
    }

    // Recompute degrees & drop orphan nodes
    const nodeDeg = new Map();
    links.forEach((l) => {
      nodeDeg.set(l.from, (nodeDeg.get(l.from) || 0) + 1);
      nodeDeg.set(l.to, (nodeDeg.get(l.to) || 0) + 1);
    });
    const activeNodes = nodes.filter((n) => (nodeDeg.get(n.id) || 0) > 0);
    activeNodes.forEach((n) => { n.degree = nodeDeg.get(n.id) || 0; });

    // Rebuild final node spatial grid
    const finalNodeGrid = new SpatialGrid(Math.max(textSearchRadius, 5));
    const nodeById = new Map();
    activeNodes.forEach((n) => {
      nodeById.set(n.id, n);
      finalNodeGrid.insert(n.x, n.y, n);
    });

    // Build link midpoint spatial grid for fast pipe text/arrow matching
    const linkGrid = new SpatialGrid(Math.max(textSearchRadius * 2, 10));
    links.forEach((l) => {
      linkGrid.insert(l.mid.x, l.mid.y, l);
      // For long polylines (> 40m), also index intermediate vertices so texts near ends match!
      if (l.geomLength > 40) {
        for (let k = 1; k < l.pts.length - 1; k += 2) {
          linkGrid.insert(l.pts[k].x, l.pts[k].y, l);
        }
      }
    });

    // 6. Match Node Blocks (RESERVOIR, OHT, TRIANGLE, MH, 3D Z) & FLOWARROW blocks
    const spotPoints = []; // { x, y, z } for IDW interpolation
    const srcPoints = parsed.raw.points;
    for (let i = 0; i < srcPoints.length; i++) {
      const pt = srcPoints[i];
      const sx = pt.x * unitScale;
      const sy = pt.y * unitScale;
      const sz = (pt.z || 0) * unitScale;
      const blkLow = (pt.block || '').toLowerCase();

      // FLOWARROW -> orient nearest pipe's From -> To direction!
      if (blkLow.includes('flowarrow') && pipeLayers.has(pt.layer)) {
        const hits = linkGrid.queryRadius(sx, sy, Math.max(textSearchRadius, 8));
        let bestL = null, bestD = Infinity, bestAng = 0;
        for (let h = 0; h < hits.length; h++) {
          const l = hits[h].item;
          const info = pointToPolylineInfo(sx, sy, l.pts);
          if (info.dist < bestD) { bestD = info.dist; bestL = l; bestAng = info.angle; }
        }
        if (bestL && bestD <= Math.max(snapTol * 4, 3)) {
          const arrowRad = ((pt.rotation || 0) * Math.PI) / 180;
          const dot = Math.cos(arrowRad) * Math.cos(bestAng) + Math.sin(arrowRad) * Math.sin(bestAng);
          if (dot < -0.25) {
            const tmp = bestL.from;
            bestL.from = bestL.to;
            bestL.to = tmp;
            bestL.pts.reverse();
          }
        }
        continue;
      }

      // Collect 3D survey points for IDW elevation interpolation
      if (Math.abs(sz) > 1e-4 && (levelLayers.has(pt.layer) || nodeLayers.has(pt.layer) || pipeLayers.has(pt.layer))) {
        spotPoints.push({ x: sx, y: sy, z: sz });
      }

      // Match node blocks (RESERVOIR / TANK / MH / TRIANGLE) to nearest network node
      if (nodeLayers.has(pt.layer) || /(reservoir|oht|elsr|tank|two_concentric|filled_circle|triangle)/i.test(blkLow)) {
        const hit = finalNodeGrid.nearest(sx, sy, Math.max(snapTol * 3, 2.5));
        if (hit) {
          const nd = hit.item;
          if (/reservoir/i.test(blkLow)) nd.type = 'reservoir';
          else if (/(oht|elsr|tank)/i.test(blkLow)) nd.type = 'tank';
          if (Math.abs(sz) > 1e-4 && !nd.hasZ) {
            nd.z = sz;
            nd.hasZ = true;
          }
          // Extract block ATTRIB values directly if present!
          if (pt.attribs) {
            for (const [tag, val] of Object.entries(pt.attribs)) {
              applyAttribToNode(nd, tag, val);
            }
          }
        }
      }
    }

    // 7. Smart Text-Stack Grouping + Length-Aware Matching
    //    Groups vertically/rotationally stacked CAD labels (e.g. MH-2759 + GL + IL + D; CO-8964 + L-6.5m + D-200mm)
    //    into atomic bundles BEFORE spatial matching so closely-spaced nodes/pipes never steal each other's labels!
    const allowedTextLayers = new Set([...pipeLayers, ...nodeLayers, ...levelLayers]);
    const srcTexts = parsed.raw.texts;

    const nodeAnchors = [];
    const nodeAttrs = [];
    const pipeAnchors = [];
    const pipeAttrs = [];

    for (let i = 0; i < srcTexts.length; i++) {
      const tx = srcTexts[i];
      if (allowedTextLayers.size > 0 && !allowedTextLayers.has(tx.layer) && tx.layer !== '0') continue;

      const sx = tx.x * unitScale;
      const sy = tx.y * unitScale;
      const rot = tx.rotation || 0;

      const subLines = tx.text.split(/\n|\|/).map((s) => s.trim()).filter(Boolean);
      for (let sIdx = 0; sIdx < subLines.length; sIdx++) {
        const parsedTok = classifyTextLine(subLines[sIdx], tx.layer);
        if (!parsedTok) continue;

        if (parsedTok.kind === 'spotLevel') {
          spotPoints.push({ x: sx, y: sy, z: parsedTok.value });
        } else if (parsedTok.kind === 'nodeLabel') {
          nodeAnchors.push({ x: sx, y: sy, layer: tx.layer, rot, label: parsedTok.value, nodeType: parsedTok.nodeType });
        } else if (parsedTok.kind === 'gl' || parsedTok.kind === 'il' || parsedTok.kind === 'depth') {
          nodeAttrs.push({ x: sx, y: sy, layer: tx.layer, rot, kind: parsedTok.kind, value: parsedTok.value, used: false });
        } else if (parsedTok.kind === 'pipeLabel') {
          pipeAnchors.push({ x: sx, y: sy, layer: tx.layer, rot, label: parsedTok.value });
        } else if (parsedTok.kind === 'dia' || parsedTok.kind === 'length' || parsedTok.kind === 'slope') {
          pipeAttrs.push({
            x: sx, y: sy, layer: tx.layer, rot, kind: parsedTok.kind,
            value: parsedTok.value, material: parsedTok.material || '', roughness: parsedTok.roughness || null, used: false
          });
        }
      }
    }

    // 7A. Bundle Node Text Stacks (MH/JN anchor + stacked GL, IL, Depth on same layer)
    const nodeAttrGrid = new SpatialGrid(6);
    for (let i = 0; i < nodeAttrs.length; i++) nodeAttrGrid.insert(nodeAttrs[i].x, nodeAttrs[i].y, nodeAttrs[i]);

    for (let i = 0; i < nodeAnchors.length; i++) {
      const anc = nodeAnchors[i];
      const bundle = { label: anc.label, nodeType: anc.nodeType, gl: null, il: null, depth: null };
      const cands = nodeAttrGrid.queryRadius(anc.x, anc.y, 11);

      // Prefer column-aligned stacked texts (same X within 2.5m, below or near anchor)
      const pickAttr = (kind) => {
        let best = null, bestScore = Infinity;
        for (let c = 0; c < cands.length; c++) {
          const it = cands[c].item;
          if (it.used || it.kind !== kind || it.layer !== anc.layer) continue;
          const dx = Math.abs(it.x - anc.x);
          const dy = it.y - anc.y; // negative = stacked below anchor (standard CAD!)
          if (dx > 3.5 && cands[c].dist > 4.5) continue;
          if (dy > 3.5 || dy < -10.5) continue;
          const score = dx * 3.0 + Math.abs(dy);
          if (score < bestScore) { bestScore = score; best = it; }
        }
        if (best) { best.used = true; return best.value; }
        return null;
      };

      bundle.gl = pickAttr('gl');
      bundle.il = pickAttr('il');
      bundle.depth = pickAttr('depth');

      const hit = finalNodeGrid.nearest(anc.x, anc.y, textSearchRadius);
      if (hit) {
        const nd = hit.item;
        if (!nd.label || hit.dist < (nd._labelDist ?? Infinity)) {
          nd.label = bundle.label;
          nd._labelDist = hit.dist;
          if (bundle.nodeType && bundle.nodeType !== 'junction') nd.type = bundle.nodeType;
          if (bundle.gl !== null) { nd.gl = bundle.gl; nd.glSource = 'text'; nd._glDist = hit.dist; }
          if (bundle.il !== null) { nd.il = bundle.il; nd._ilDist = hit.dist; }
          if (bundle.depth !== null) { nd.depth = bundle.depth; nd._depthDist = hit.dist; }
        }
      } else if (bundle.gl !== null) {
        spotPoints.push({ x: anc.x, y: anc.y, z: bundle.gl });
      }
    }

    // Match any remaining unbundled standalone GL / IL / Depth texts (e.g. drawings without MH labels)
    for (let i = 0; i < nodeAttrs.length; i++) {
      const it = nodeAttrs[i];
      if (it.used) continue;
      const hit = finalNodeGrid.nearest(it.x, it.y, textSearchRadius);
      if (hit) {
        const nd = hit.item;
        if (it.kind === 'gl' && (nd.gl === null || hit.dist < (nd._glDist ?? Infinity))) {
          nd.gl = it.value; nd.glSource = 'text'; nd._glDist = hit.dist;
        } else if (it.kind === 'il' && (nd.il === null || hit.dist < (nd._ilDist ?? Infinity))) {
          nd.il = it.value; nd._ilDist = hit.dist;
        } else if (it.kind === 'depth' && (nd.depth === null || hit.dist < (nd._depthDist ?? Infinity))) {
          nd.depth = it.value; nd._depthDist = hit.dist;
        }
      } else if (it.kind === 'gl') {
        spotPoints.push({ x: it.x, y: it.y, z: it.value });
      }
    }

    // 7B. Bundle Pipe Text Stacks (CO/P anchor + stacked Length, Dia, Slope) + Length-Aware Pipe Matching
    const pipeAttrGrid = new SpatialGrid(8);
    for (let i = 0; i < pipeAttrs.length; i++) pipeAttrGrid.insert(pipeAttrs[i].x, pipeAttrs[i].y, pipeAttrs[i]);

    function findBestPipeForBundle(bx, by, expectedLen, layerName, preferUnlabeled) {
      const hits = linkGrid.queryRadius(bx, by, textSearchRadius * 2.0);
      let bestL = null;
      let bestScore = Infinity;
      for (let h = 0; h < hits.length; h++) {
        const l = hits[h].item;
        const info = pointToPolylineInfo(bx, by, l.pts);
        if (info.dist > textSearchRadius * 1.4) continue;

        let score = info.dist;
        if (layerName && l.layer === layerName) score -= 0.8;
        if (preferUnlabeled && l.label) score += 4.5;

        // Length-aware disambiguation: match L-6.5m to the 6.46m pipe instead of a nearby 25.3m pipe!
        if (expectedLen !== null && expectedLen > 0.1) {
          const relErr = Math.abs(l.geomLength - expectedLen) / Math.max(expectedLen, 1.0);
          if (relErr <= 0.12) score -= 5.0;
          else if (relErr <= 0.25) score -= 2.0;
          else if (relErr > 0.6) score += 14.0;
        }

        if (score < bestScore) { bestScore = score; bestL = l; }
      }
      return { link: bestL, score: bestScore };
    }

    for (let i = 0; i < pipeAnchors.length; i++) {
      const anc = pipeAnchors[i];
      const cands = pipeAttrGrid.queryRadius(anc.x, anc.y, 10);

      const pickPipeAttr = (kind) => {
        let best = null, bestDist = Infinity;
        for (let c = 0; c < cands.length; c++) {
          const it = cands[c].item;
          if (it.used || it.kind !== kind || it.layer !== anc.layer) continue;
          const dRot = Math.abs(((it.rot - anc.rot + 540) % 360) - 180);
          if (dRot > 20 && Math.abs(dRot - 180) > 20 && cands[c].dist > 3.5) continue;
          if (cands[c].dist < bestDist) { bestDist = cands[c].dist; best = it; }
        }
        if (best) { best.used = true; return best; }
        return null;
      };

      const lenTok = pickPipeAttr('length');
      const diaTok = pickPipeAttr('dia');
      const slpTok = pickPipeAttr('slope');

      const match = findBestPipeForBundle(anc.x, anc.y, lenTok ? lenTok.value : null, anc.layer, true);
      const bestL = match.link;
      if (bestL && (!bestL.label || match.score < (bestL._lblD ?? Infinity))) {
        bestL.label = anc.label;
        bestL._lblD = match.score;
        if (diaTok) {
          bestL.diameter = diaTok.value;
          if (diaTok.material) bestL.material = diaTok.material;
          if (diaTok.roughness) bestL.roughness = diaTok.roughness;
          bestL._diaD = match.score;
        }
        if (lenTok) { bestL.textLength = lenTok.value; bestL._lenD = match.score; }
        if (slpTok) { bestL.slope = slpTok.value; bestL._slpD = match.score; }
      }
    }

    // Match any remaining unbundled standalone pipe Dia / Length / Slope texts (e.g. Key Plan without CO- labels!)
    for (let i = 0; i < pipeAttrs.length; i++) {
      const it = pipeAttrs[i];
      if (it.used) continue;
      const match = findBestPipeForBundle(it.x, it.y, it.kind === 'length' ? it.value : null, it.layer, false);
      const bestL = match.link;
      if (!bestL) continue;
      if (it.kind === 'dia' && (bestL.diameter === null || match.score < (bestL._diaD ?? Infinity))) {
        bestL.diameter = it.value;
        if (it.material) bestL.material = it.material;
        if (it.roughness) bestL.roughness = it.roughness;
        bestL._diaD = match.score;
      } else if (it.kind === 'length' && (bestL.textLength === null || match.score < (bestL._lenD ?? Infinity))) {
        bestL.textLength = it.value;
        bestL._lenD = match.score;
      } else if (it.kind === 'slope' && (!bestL.slope || match.score < (bestL._slpD ?? Infinity))) {
        bestL.slope = it.value;
        bestL._slpD = match.score;
      }
    }

    // 8. Precompute raw IDW spot-level estimates and preserve raw CAD observations for interactive Finalize
    const spotGrid = spotPoints.length > 0 ? new SpatialGrid(25) : null;
    if (spotGrid) {
      for (let i = 0; i < spotPoints.length; i++) {
        spotGrid.insert(spotPoints[i].x, spotPoints[i].y, spotPoints[i].z);
      }
    }

    let directGlCount = 0;
    let directZCount = 0;
    let ilRawCount = 0;
    let labelAutoCount = 0;
    const knownGlValues = [];

    activeNodes.forEach((nd, idx) => {
      if (!nd.label) {
        nd.label = nd.type === 'reservoir' ? `R-${idx + 1}` : nd.type === 'tank' ? `T-${idx + 1}` : `J-${idx + 1}`;
        labelAutoCount++;
      }

      // Snapshot raw CAD observations before any interpolation/fallback
      nd._rawGl = nd.gl;
      nd._rawGlSrc = nd.gl !== null ? nd.glSource : null;
      nd._rawZ = nd.hasZ && nd.z !== null ? Number(nd.z.toFixed(3)) : null;
      nd._rawIl = nd.il;
      nd._rawDepth = nd.depth;
      nd._rawType = nd.type;
      nd._rawIdw = null;
      nd._rawIdwDist = Infinity;

      if (nd._rawGl !== null) {
        directGlCount++;
        knownGlValues.push(nd._rawGl);
      } else if (nd._rawZ !== null) {
        directZCount++;
        knownGlValues.push(nd._rawZ);
      }

      if (spotGrid) {
        const near = spotGrid.queryRadius(nd.x, nd.y, 80);
        if (near.length > 0) {
          near.sort((a, b) => a.dist - b.dist);
          nd._rawIdwDist = near[0].dist;
          const topK = near.slice(0, 4);
          if (topK[0].dist < 0.05) {
            nd._rawIdw = Number(topK[0].item.toFixed(3));
          } else {
            let wSum = 0, vSum = 0;
            topK.forEach((p) => {
              const w = 1 / (p.dist * p.dist);
              wSum += w;
              vSum += w * p.item;
            });
            nd._rawIdw = Number((vSum / wSum).toFixed(3));
          }
        }
      }

      if (nd._rawIl !== null) ilRawCount++;
      delete nd._labelDist; delete nd._glDist; delete nd._ilDist; delete nd._depthDist;
    });

    // Smart default elevation = median of known elevations in this drawing (fallback to options.defaultElevation)
    let smartDefaultGl = defaultElevation;
    if (knownGlValues.length > 0) {
      knownGlValues.sort((a, b) => a - b);
      smartDefaultGl = Number(knownGlValues[Math.floor(knownGlValues.length / 2)].toFixed(2));
    } else if (spotPoints.length > 0) {
      const sz = spotPoints.map((p) => p.z).sort((a, b) => a - b);
      smartDefaultGl = Number(sz[Math.floor(sz.length / 2)].toFixed(2));
    }

    // Snapshot raw Link observations & finalize lengths
    let diaMatched = 0, lenTextMatched = 0, totalLengthM = 0, slopeMatched = 0, materialMatched = 0;
    links.forEach((l, idx) => {
      if (!l.label) l.label = `P-${idx + 1}`;
      l._rawDia = l.diameter;
      if (l._rawDia !== null) diaMatched++;
      if (l.material) materialMatched++;
      if (l.slope) slopeMatched++;

      if (l.textLength !== null) lenTextMatched++;
      if (lengthMode === 'text' && l.textLength !== null) {
        l.length = l.textLength;
      } else if (lengthMode === 'auto' && l.textLength !== null) {
        const ratio = l.textLength / Math.max(l.geomLength, 0.1);
        l.length = ratio >= 0.3 && ratio <= 3.0 ? l.textLength : Number(l.geomLength.toFixed(2));
      } else {
        l.length = Number(l.geomLength.toFixed(2));
      }
      totalLengthM += l.length;

      delete l._lblD; delete l._diaD; delete l._lenD; delete l._slpD;
    });

    // 9. Connected Components Analysis (BFS)
    const adj = new Map();
    activeNodes.forEach((n) => adj.set(n.id, []));
    links.forEach((l) => {
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, link: l });
        adj.get(l.to).push({ to: l.from, link: l });
      }
    });

    const visited = new Set();
    const components = [];
    activeNodes.forEach((n) => {
      if (visited.has(n.id)) return;
      const compNodes = [];
      const compLinkSet = new Set();
      const q = [n.id];
      visited.add(n.id);
      while (q.length > 0) {
        const cur = q.shift();
        compNodes.push(nodeById.get(cur));
        const edges = adj.get(cur) || [];
        for (let i = 0; i < edges.length; i++) {
          compLinkSet.add(edges[i].link);
          if (!visited.has(edges[i].to)) {
            visited.add(edges[i].to);
            q.push(edges[i].to);
          }
        }
      }
      const compLinks = Array.from(compLinkSet);
      let cLen = 0;
      compLinks.forEach((l) => { cLen += l.length; });
      components.push({
        index: components.length + 1,
        nodeCount: compNodes.length,
        linkCount: compLinks.length,
        lengthM: cLen,
        nodeIds: new Set(compNodes.map((x) => x.id)),
        hasSource: compNodes.some((x) => x._rawType === 'reservoir' || x._rawType === 'tank')
      });
    });

    components.sort((a, b) => b.linkCount - a.linkCount);
    components.forEach((c, idx) => { c.index = idx + 1; });
    const nodeCompMap = new Map();
    components.forEach((c) => c.nodeIds.forEach((id) => nodeCompMap.set(id, c.index)));
    activeNodes.forEach((n) => { n.component = nodeCompMap.get(n.id) || 1; });
    links.forEach((l) => { l.component = nodeCompMap.get(l.from) || 1; });

    // Compute world bounding box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    activeNodes.forEach((n) => {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    });

    const deadEnds = activeNodes.filter((n) => n.degree === 1).length;
    const rawSourcesCount = activeNodes.filter((n) => n._rawType === 'reservoir' || n._rawType === 'tank').length;

    // Save raw CAD labels & materials so custom prefix renaming & default material can be toggled cleanly
    activeNodes.forEach((n) => { n._rawLabel = n.label; });
    links.forEach((l) => {
      l._rawLabel = l.label;
      l._rawMaterial = l.material || '';
    });

    // Optimal recommended finalize defaults (pre-selected for the user!)
    const recommended = {
      usePipeInterp: true,
      useIdw: spotPoints.length > 0,
      useIlFallback: ilRawCount > 0,
      fillDefaultGl: true,
      defaultGlValue: smartDefaultGl,
      fillDefaultDia: true,
      defaultDiaValue: defaultDia,
      defaultMaterialMode: 'auto', // 'auto' (<=200mm HDPE, >200mm DI) | 'DI' | 'HDPE' | 'PVC' | 'uPVC' | 'CI' | 'GI' | 'MS' | 'RCC' | 'SW'
      keepLargestComp: components.length > 1 && components[0].linkCount >= links.length * 0.6,
      autoAssignSource: rawSourcesCount === 0,
      highlightEstimatedGl: true,
      nodePrefixMode: 'keep',
      nodeCustomPrefix: 'JN-',
      pipePrefixMode: 'keep',
      pipeCustomPrefix: 'P-',
      renameStartNum: 1
    };

    const extracted = {
      ok: true,
      nodes: activeNodes,
      links,
      components,
      bounds: { minX, maxX, minY, maxY },
      _adj: adj,
      _rawMeta: {
        directGlCount,
        directZCount,
        spotPointsCount: spotPoints.length,
        ilRawCount,
        rawSourcesCount,
        diaMatched,
        materialMatched,
        slopeMatched,
        lenTextMatched,
        labelAutoCount,
        totalLengthM,
        deadEnds,
        weldedCount,
        tJunctionSplits,
        xCrossingSplits,
        duplicatesRemoved,
        danglesRemoved,
        outliersRemoved,
        smartDefaultGl,
        defaultDia
      },
      recommended,
      finalizeChoices: Object.assign({}, recommended),
      stats: {},
      audit: null,
      qaWarnings: []
    };

    // Apply optimal default finalize choices right away
    applyFinalizeOptions(extracted, recommended);
    return extracted;
  }

  /**
   * Apply (or re-apply instantaneously) the user's Finalize improvement selections:
   *  - Pipe-Path Linear/Harmonic GL Interpolation along connected pipes (weighted by 1/L)
   *  - IDW Spot-Level GL Interpolation
   *  - IL / IL+Depth GL Fallback
   *  - Smart Median Default GL or Keep Missing
   *  - Default Pipe Diameter Fill
   * Computes crisp Found / Missing / Applied-Fixes Audit summary.
   */
  function applyFinalizeOptions(extracted, choices = {}) {
    const cfg = Object.assign({}, extracted.recommended, choices);
    extracted.finalizeChoices = cfg;
    const nodes = extracted.nodes;
    const links = extracted.links;
    const adj = extracted._adj;
    const meta = extracted._rawMeta;

    // 1. Seed directly observed CAD elevations (text / attrib / 3d-z)
    const isSeeded = new Set();
    nodes.forEach((nd) => {
      nd.type = nd._rawType;
      nd.il = nd._rawIl;
      nd.depth = nd._rawDepth;

      if (nd._rawGl !== null) {
        nd.gl = nd._rawGl;
        nd.glSource = nd._rawGlSrc || 'text';
        isSeeded.add(nd.id);
      } else if (nd._rawZ !== null) {
        nd.gl = nd._rawZ;
        nd.glSource = '3d-z';
        isSeeded.add(nd.id);
      } else {
        nd.gl = null;
        nd.glSource = 'missing';
      }
    });

    // 2. If IDW is enabled and a spot level is very close (< 15m), seed it before or after Pipe-Path?
    // Strategy: Pipe-Path Linear Interpolation first for nodes inside components with >=2 known GLs (exact street grade!),
    // then IDW for nodes near spot levels, then a second Pipe-Path pass to bridge any remaining connected gaps!
    function runPipePathInterpolation(requireTwoSeedsInComp) {
      const compSeedCounts = new Map();
      nodes.forEach((n) => {
        if (n.gl !== null) compSeedCounts.set(n.component, (compSeedCounts.get(n.component) || 0) + 1);
      });

      const unknowns = nodes.filter((n) => {
        if (n.gl !== null) return false;
        const seeds = compSeedCounts.get(n.component) || 0;
        return requireTwoSeedsInComp ? seeds >= 2 : seeds >= 1;
      });
      if (unknowns.length === 0) return;

      // Initialize unknowns to component average known GL for fast convergence
      const compSum = new Map(), compCnt = new Map();
      nodes.forEach((n) => {
        if (n.gl !== null) {
          compSum.set(n.component, (compSum.get(n.component) || 0) + n.gl);
          compCnt.set(n.component, (compCnt.get(n.component) || 0) + 1);
        }
      });

      const workGl = new Map();
      nodes.forEach((n) => {
        if (n.gl !== null) workGl.set(n.id, n.gl);
      });
      unknowns.forEach((n) => {
        workGl.set(n.id, compSum.get(n.component) / compCnt.get(n.component));
      });

      // Gauss-Seidel distance-weighted harmonic relaxation: z_u = sum(z_v / L_k) / sum(1 / L_k)
      // On any pipe chain A --L1-- B --L2-- C, this converges to EXACT linear interpolation by pipe distance!
      const maxSweeps = unknowns.length > 3000 ? 35 : 80;
      for (let sweep = 0; sweep < maxSweeps; sweep++) {
        let maxDiff = 0;
        for (let i = 0; i < unknowns.length; i++) {
          const u = unknowns[i];
          const edges = adj.get(u.id) || [];
          let wSum = 0, vSum = 0;
          for (let e = 0; e < edges.length; e++) {
            const nbGl = workGl.get(edges[e].to);
            if (nbGl === undefined) continue;
            const len = Math.max(edges[e].link.length || edges[e].link.geomLength || 1, 0.1);
            const w = 1.0 / len;
            wSum += w;
            vSum += w * nbGl;
          }
          if (wSum > 0) {
            const nextVal = vSum / wSum;
            const diff = Math.abs(nextVal - workGl.get(u.id));
            if (diff > maxDiff) maxDiff = diff;
            workGl.set(u.id, nextVal);
          }
        }
        if (maxDiff < 1e-4) break;
      }

      unknowns.forEach((u) => {
        // If IDW is also ON and this unknown node is a dead-end with a close spot level (< 15m), prefer IDW over constant extrapolation
        if (cfg.useIdw && u.degree === 1 && u._rawIdw !== null && u._rawIdwDist <= 15) return;
        u.gl = Number(workGl.get(u.id).toFixed(3));
        u.glSource = 'pipe-interp';
      });
    }

    if (cfg.usePipeInterp) {
      runPipePathInterpolation(true);
    }

    // 3. IDW Spot-Level Interpolation
    if (cfg.useIdw) {
      nodes.forEach((nd) => {
        if (nd.gl === null && nd._rawIdw !== null) {
          nd.gl = nd._rawIdw;
          nd.glSource = 'idw';
        }
      });
    }

    // 4. Second Pipe-Path pass (bridges any remaining connected nodes where >=1 neighbor now has GL)
    if (cfg.usePipeInterp) {
      runPipePathInterpolation(false);
    }

    // 5. IL / IL+Depth Fallback
    if (cfg.useIlFallback) {
      nodes.forEach((nd) => {
        if (nd.gl !== null) return;
        if (nd._rawIl !== null && nd._rawDepth !== null) {
          nd.gl = Number((nd._rawIl + nd._rawDepth).toFixed(3));
          nd.glSource = 'il+depth';
        } else if (nd._rawIl !== null) {
          nd.gl = Number(nd._rawIl.toFixed(3));
          nd.glSource = 'il-only';
        }
      });
    }

    // 6. Default GL Fill (or keep explicitly missing)
    const defGl = Number(cfg.defaultGlValue ?? meta.smartDefaultGl ?? 100);
    nodes.forEach((nd) => {
      if (nd.gl === null && cfg.fillDefaultGl) {
        nd.gl = defGl;
        nd.glSource = 'default';
      }
      if (nd.depth === null && nd.gl !== null && nd.il !== null) {
        nd.depth = Number((nd.gl - nd.il).toFixed(3));
      }
    });

    // 7. Pipe Diameter & Material Fill
    const defDia = Number(cfg.defaultDiaValue ?? meta.defaultDia ?? 150);
    const matMode = cfg.defaultMaterialMode || 'auto';
    links.forEach((l) => {
      if (l._rawDia !== null) {
        l.diameter = l._rawDia;
        l.diaSource = 'text';
      } else {
        l.diameter = cfg.fillDefaultDia ? defDia : defDia;
        l.diaSource = 'default';
      }
      if (l._rawMaterial) {
        l.material = l._rawMaterial;
      } else if (matMode === 'auto') {
        l.material = Number(l.diameter) <= 200 ? 'HDPE' : 'DI';
      } else {
        l.material = matMode;
      }
    });

    // 8. Custom Junction & Pipe Naming (Keep CAD or apply JN-, J-, MH-, M-, P-, CO- / Custom prefix)
    const startNum = Math.max(1, parseInt(cfg.renameStartNum, 10) || 1);
    const nMode = cfg.nodePrefixMode || 'keep';
    const nPrefix = nMode === 'custom' ? (cfg.nodeCustomPrefix || 'JN-') : nMode;
    let jSeq = startNum;
    nodes.forEach((nd) => {
      if (nMode === 'keep' || nd.type !== 'junction') {
        if (nd._rawLabel !== undefined) nd.label = nd._rawLabel;
      } else {
        nd.label = `${nPrefix}${jSeq++}`;
      }
    });

    const pMode = cfg.pipePrefixMode || 'keep';
    const pPrefix = pMode === 'custom' ? (cfg.pipeCustomPrefix || 'P-') : pMode;
    let pSeq = startNum;
    links.forEach((l) => {
      if (pMode === 'keep') {
        if (l._rawLabel !== undefined) l.label = l._rawLabel;
      } else {
        l.label = `${pPrefix}${pSeq++}`;
      }
    });

    // Tallies after finalize choices
    let glFromText = 0, glFromZ = 0, glFromPipeInterp = 0, glFromIdw = 0, glFromIl = 0, glFromDefault = 0, glMissing = 0;
    nodes.forEach((n) => {
      if (n.glSource === 'text' || n.glSource === 'attrib') glFromText++;
      else if (n.glSource === '3d-z') glFromZ++;
      else if (n.glSource === 'pipe-interp') glFromPipeInterp++;
      else if (n.glSource === 'idw') glFromIdw++;
      else if (n.glSource === 'il+depth' || n.glSource === 'il-only') glFromIl++;
      else if (n.glSource === 'default') glFromDefault++;
      else glMissing++;
    });

    const missingDirectGl = nodes.length - (meta.directGlCount + meta.directZCount);
    const missingDiaCount = links.length - meta.diaMatched;

    extracted.stats = {
      nodeCount: nodes.length,
      linkCount: links.length,
      totalLengthM: meta.totalLengthM,
      componentCount: extracted.components.length,
      sourcesCount: meta.rawSourcesCount,
      deadEnds: meta.deadEnds,
      weldedCount: meta.weldedCount,
      tJunctionSplits: meta.tJunctionSplits,
      xCrossingSplits: meta.xCrossingSplits,
      duplicatesRemoved: meta.duplicatesRemoved,
      danglesRemoved: meta.danglesRemoved,
      outliersRemoved: meta.outliersRemoved,
      glFromText: glFromText + glFromIl,
      glFromDirectText: glFromText,
      glFromZ,
      glFromPipeInterp,
      glFromIdw,
      glFromIl,
      glFromDefault,
      glMissing,
      ilCount: meta.ilRawCount,
      diaMatched: meta.diaMatched,
      materialMatched: meta.materialMatched,
      slopeMatched: meta.slopeMatched,
      lenTextMatched: meta.lenTextMatched,
      labelAutoCount: meta.labelAutoCount
    };

    // Build structured 3-part Audit Report: Found / Missing / Recommended Fixes
    extracted.audit = {
      found: {
        nodes: nodes.length,
        links: links.length,
        lengthKm: Number((meta.totalLengthM / 1000).toFixed(2)),
        directGl: meta.directGlCount,
        zElev: meta.directZCount,
        spotLevels: meta.spotPointsCount,
        il: meta.ilRawCount,
        dia: meta.diaMatched,
        material: meta.materialMatched,
        lenText: meta.lenTextMatched,
        slope: meta.slopeMatched,
        sources: meta.rawSourcesCount,
        tSplits: meta.tJunctionSplits,
        welds: meta.weldedCount
      },
      missing: {
        directGl: missingDirectGl,
        stillUnresolvedGl: glFromDefault + glMissing,
        dia: missingDiaCount,
        sourcesMissing: meta.rawSourcesCount === 0,
        disconnectedComps: Math.max(0, extracted.components.length - 1),
        deadEnds: meta.deadEnds,
        demandsMissing: true
      }
    };

    const qaWarnings = [];
    if (extracted.components.length > 1) {
      qaWarnings.push(`${extracted.components.length} disconnected sub-networks (largest: #1 with ${extracted.components[0].nodeCount} nodes, ${extracted.components[0].linkCount} pipes).`);
    }
    if (meta.rawSourcesCount === 0) {
      qaWarnings.push(cfg.autoAssignSource
        ? 'No Reservoir/OHT in DXF — highest-elevation node will be auto-assigned as Reservoir on load.'
        : 'No Reservoir/OHT in DXF — add a Reservoir/Tank before running hydraulic Compute.');
    }
    if (glFromDefault + glMissing > 0) {
      qaWarnings.push(`${glFromDefault + glMissing} node(s) still had no GL after interpolation (${cfg.fillDefaultGl ? `default ${defGl} m applied` : 'left missing'}) — highlighted on canvas for review.`);
    }
    if (missingDiaCount > 0) {
      qaWarnings.push(`${missingDiaCount} pipe(s) had no Diameter text — default Ø${defDia} mm applied.`);
    }
    extracted.qaWarnings = qaWarnings;
    return extracted;
  }

  function applyAttribToNode(nd, tag, val) {
    if (/^(mh|node|jn|id|name|label)/i.test(tag)) {
      if (!nd.label) nd.label = val;
    } else if (/^(gl|el|elev|rl|ground)/i.test(tag)) {
      const f = parseFloat(val);
      if (!Number.isNaN(f)) { nd.gl = f; nd.glSource = 'attrib'; }
    } else if (/^(il|inv|invert)/i.test(tag)) {
      const f = parseFloat(val);
      if (!Number.isNaN(f)) nd.il = f;
    } else if (/^(dep|depth)/i.test(tag)) {
      const f = parseFloat(val);
      if (!Number.isNaN(f)) nd.depth = f;
    }
  }

  /**
   * Convert extracted DXF network (all or selected component) into WaterLite native network format
   */
  function toWaterLiteNetwork(extracted, opts = {}) {
    const compFilter = opts.componentIndex || 0; // 0 = all
    const maxNodes = opts.maxNodes || 50000;
    const autoAssignSource = opts.autoAssignSource !== false;

    let selNodes = compFilter > 0
      ? extracted.nodes.filter((n) => n.component === compFilter)
      : extracted.nodes.slice();
    let selLinks = compFilter > 0
      ? extracted.links.filter((l) => l.component === compFilter)
      : extracted.links.slice();

    let truncated = false;
    if (selNodes.length > maxNodes) {
      // Keep BFS neighborhood of maxNodes starting from first node of largest component
      truncated = true;
      const keepIds = new Set(selNodes.slice(0, maxNodes).map((n) => n.id));
      selNodes = selNodes.filter((n) => keepIds.has(n.id));
      selLinks = selLinks.filter((l) => keepIds.has(l.from) && keepIds.has(l.to));
    }

    // Normalize world coordinates into clean canvas coordinates (Y flipped so North is UP!)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    selNodes.forEach((n) => {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    });
    const span = Math.max(maxX - minX, maxY - minY, 10);
    // Scale so network spans ~1400 world canvas pixels cleanly
    const targetSpan = Math.min(Math.max(selNodes.length * 14, 900), 3200);
    const scale = targetSpan / span;
    const mapX = (wx) => 120 + (wx - minX) * scale;
    const mapY = (wy) => 120 + (maxY - wy) * scale; // Flip Y so North is UP!

    const hasSource = selNodes.some((n) => n.type === 'reservoir' || n.type === 'tank');
    let highestNodeId = null;
    if (!hasSource && autoAssignSource && selNodes.length > 0) {
      let maxGl = -Infinity;
      selNodes.forEach((n) => {
        if ((n.gl ?? 0) > maxGl) { maxGl = n.gl ?? 0; highestNodeId = n.id; }
      });
    }

    const wlNodes = selNodes.map((n) => {
      let type = n.type;
      if (n.id === highestNodeId) type = 'reservoir';
      const fallbackElev = Number(extracted.finalizeChoices?.defaultGlValue ?? 100);
      const effGl = n.gl !== null ? n.gl : fallbackElev;
      const base = {
        id: n.id,
        type,
        label: n.label,
        x: Number(mapX(n.x).toFixed(2)),
        y: Number(mapY(n.y).toFixed(2)),
        worldX: Number(n.x.toFixed(3)),
        worldY: Number(n.y.toFixed(3)),
        elevation: Number(effGl.toFixed(2)),
        il: n.il,
        depth: n.depth,
        glSource: n.glSource
      };
      if (type === 'reservoir') {
        base.head = Number((effGl + 22).toFixed(2));
      } else if (type === 'tank') {
        // Overhead tank staging height (+15m above GL)
        base.elevation = Number((effGl + 15).toFixed(2));
        base.initialLevel = 6;
        base.minLevel = 1;
        base.maxLevel = 10;
        base.diameter = 14;
      } else {
        base.demand = Number(n.demand || 0.25);
      }
      return base;
    });

    const wlLinks = selLinks.map((l) => {
      const verts = l.pts.length > 2
        ? l.pts.map((p) => ({ x: Number(mapX(p.x).toFixed(2)), y: Number(mapY(p.y).toFixed(2)) }))
        : null;
      return {
        id: l.id,
        type: 'pipe',
        label: l.label,
        from: l.from,
        to: l.to,
        length: Number(Math.max(l.length, 0.5).toFixed(2)),
        geomLength: Number(l.geomLength.toFixed(2)),
        textLength: l.textLength,
        diameter: l.diameter,
        material: l.material || '',
        roughness: l.roughness || 130,
        roughnessDW: 0.1,
        slope: l.slope || '',
        layer: l.layer,
        status: 'open',
        vertices: verts
      };
    });

    const isUtm = minX > 100000 && maxX < 900000 && minY > 500000 && maxY < 9500000;
    const geoMeta = isUtm
      ? {
          enabled: true,
          mode: 'utm',
          zone: 44,
          hemi: 'N',
          canvasOriginX: 120,
          canvasOriginY: 120,
          worldOriginX: minX,
          worldOriginY: maxY,
          metersPerCanvasPx: 1 / scale,
          shiftEasting: 0,
          shiftNorthing: 0,
          rotationDeg: 0
        }
      : null;

    return {
      truncated,
      network: {
        name: opts.name || 'Imported DXF Network',
        geo: geoMeta,
        settings: {
          formula: 'HW',
          gridMeters: Math.max(5, Math.round(40 / scale)),
          minPressure: 12,
          maxVelocity: 2.5
        },
        nodes: wlNodes,
        links: wlLinks
      }
    };
  }

  /**
   * Export Structured Point/Node Table as CSV
   */
  function exportNodesCSV(extracted, componentIndex = 0) {
    const rows = componentIndex > 0
      ? extracted.nodes.filter((n) => n.component === componentIndex)
      : extracted.nodes;
    const out = ['Node_ID,Label,Type,X,Y,GL_m,IL_m,Depth_m,Degree,Component,GL_Source'];
    for (let i = 0; i < rows.length; i++) {
      const n = rows[i];
      out.push([
        n.id,
        `"${(n.label || '').replace(/"/g, '""')}"`,
        n.type,
        n.x.toFixed(3),
        n.y.toFixed(3),
        n.gl !== null ? n.gl.toFixed(3) : '',
        n.il !== null ? n.il.toFixed(3) : '',
        n.depth !== null ? n.depth.toFixed(3) : '',
        n.degree,
        n.component,
        n.glSource
      ].join(','));
    }
    return out.join('\n');
  }

  /**
   * Export Structured Network Connectivity Table as CSV
   */
  function exportNetworkCSV(extracted, componentIndex = 0) {
    const nodeLabelMap = new Map();
    extracted.nodes.forEach((n) => nodeLabelMap.set(n.id, n.label));
    const rows = componentIndex > 0
      ? extracted.links.filter((l) => l.component === componentIndex)
      : extracted.links;
    const out = ['Pipe_ID,Label,From_Node_ID,From_Label,To_Node_ID,To_Label,Length_Design_m,Length_Geom_m,Length_Text_m,Dia_mm,Material,Roughness_C,Slope,Bends,Component,Layer'];
    for (let i = 0; i < rows.length; i++) {
      const l = rows[i];
      out.push([
        l.id,
        `"${(l.label || '').replace(/"/g, '""')}"`,
        l.from,
        `"${(nodeLabelMap.get(l.from) || l.from).replace(/"/g, '""')}"`,
        l.to,
        `"${(nodeLabelMap.get(l.to) || l.to).replace(/"/g, '""')}"`,
        l.length.toFixed(2),
        l.geomLength.toFixed(2),
        l.textLength !== null ? l.textLength.toFixed(2) : '',
        l.diameter,
        l.material || '',
        l.roughness,
        `"${(l.slope || '').replace(/"/g, '""')}"`,
        Math.max(0, l.pts.length - 2),
        l.component,
        `"${(l.layer || '').replace(/"/g, '""')}"`
      ].join(','));
    }
    return out.join('\n');
  }

  return {
    parseDXF,
    buildNetworkFromDXF,
    applyFinalizeOptions,
    toWaterLiteNetwork,
    exportNodesCSV,
    exportNetworkCSV,
    classifyTextLine,
    aciToHex,
    cleanDxfText
  };
});
