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
   * Tessellate DXF ELLIPSE into polyline vertices
   */
  function tessellateEllipse(cx, cy, z, mx, my, ratio, startParam, endParam) {
    const a = Math.hypot(mx, my);
    if (a < 1e-4) return [];
    const rot = Math.atan2(my, mx);
    const b = a * Math.max(Math.abs(ratio || 1), 1e-3);
    let sweep = endParam - startParam;
    if (sweep <= 1e-4) sweep += Math.PI * 2;
    const steps = Math.min(20, Math.max(4, Math.ceil((sweep / (Math.PI * 2)) * 16)));
    const cosR = Math.cos(rot), sinR = Math.sin(rot);
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = startParam + (sweep * i) / steps;
      const lx = a * Math.cos(t);
      const ly = b * Math.sin(t);
      pts.push({
        x: cx + lx * cosR - ly * sinR,
        y: cy + lx * sinR + ly * cosR,
        z: z || 0
      });
    }
    return pts;
  }

  /**
   * Tessellate DXF SPLINE (fit points or control points via Chaikin/B-spline smoothing)
   */
  function tessellateSpline(ctrlPts, fitPts, closed) {
    const src = (fitPts && fitPts.length >= 2) ? fitPts : ctrlPts;
    if (!src || src.length < 2) return [];
    let pts = src.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 }));
    if (closed && pts.length >= 3) {
      pts.push({ x: pts[0].x, y: pts[0].y, z: pts[0].z });
    }
    // For control-point splines (not already dense fit points), 1 pass of Chaikin corner-cutting approximates cubic B-spline smoothly
    if ((!fitPts || fitPts.length < 2) && pts.length >= 3 && pts.length <= 200) {
      const smooth = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i], p1 = pts[i + 1];
        if (i > 0) {
          smooth.push({
            x: 0.75 * p0.x + 0.25 * p1.x,
            y: 0.75 * p0.y + 0.25 * p1.y,
            z: 0.75 * p0.z + 0.25 * p1.z
          });
        }
        if (i < pts.length - 2) {
          smooth.push({
            x: 0.25 * p0.x + 0.75 * p1.x,
            y: 0.25 * p0.y + 0.75 * p1.y,
            z: 0.25 * p0.z + 0.75 * p1.z
          });
        }
      }
      smooth.push(pts[pts.length - 1]);
      pts = smooth;
    }
    return pts;
  }

  /**
   * Extract fallback Pipe Diameter & Material directly from messy CAD Layer Names
   * Examples: PIPE152 -> 150mm, 110_HDPE -> 110mm HDPE, 200MM_DI -> 200mm DI, RCC-300 -> 300mm RCC
   */
  function inferDiaFromLayerName(layerName) {
    const s = String(layerName || '').trim();
    if (!s) return null;
    // Standard Indian CAD layer conventions: PIPE152 (6 inch = 150mm), PIPE200, 110HDPE, 200_DI, DN250, 300MM
    let m = /(?:^|[^0-9])(\d{2,4})\s*(?:mm)?\s*[_-]?\s*(hdpe|hd|upvc|pvc|di|ci|gi|ms|rcc|ac|sw|k7|k9)(?:$|[^a-z0-9])/i.exec(s)
      || /(?:^|[^a-z0-9])(hdpe|hd|upvc|pvc|di|ci|gi|ms|rcc|ac|sw)[_\s-]*(\d{2,4})(?:$|[^0-9])/i.exec(s);
    if (m) {
      const isMatFirst = Number.isNaN(Number(m[1]));
      let dia = parseFloat(isMatFirst ? m[2] : m[1]);
      const mat = normalizeMaterial(isMatFirst ? m[1] : m[2]);
      if (dia === 152) dia = 150;
      else if (dia === 99) dia = 110;
      else if (dia === 126) dia = 140;
      else if (dia === 144) dia = 160;
      if (dia >= 25 && dia <= 3000) return { diameter: dia, material: mat.name, roughness: mat.c };
    }
    m = /(?:pipe|sewer|sever|dia|dn|ø|main|line)[_\s-]*(\d{2,4})(?:mm)?(?:$|[^0-9])/i.exec(s)
      || /(?:^|[^0-9])(\d{2,4})\s*mm(?:$|[^a-z0-9])/i.exec(s);
    if (m) {
      let dia = parseFloat(m[1]);
      if (dia === 152) dia = 150;
      else if (dia === 99) dia = 110;
      else if (dia === 126) dia = 140;
      else if (dia === 144) dia = 160;
      if (dia >= 25 && dia <= 3000) return { diameter: dia, material: '', roughness: null };
    }
    return null;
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
    const points = [];  // { layer, color, x, y, z, kind: 'POINT'|'CIRCLE'|'INSERT', block, rotation, sx, sy, sz, radius, attribs }
    const texts = [];   // { layer, color, x, y, z, text, height, rotation }
    const blocks = new Map(); // blockName -> { baseX, baseY, baseZ, lines: [], points: [], texts: [] }
    const layerStats = new Map();
    const layerTable = new Map(); // layerName -> { color: absAci, isOff: bool, isFrozen: bool }
    let inLayerTable = false;
    let curTblLayer = null;
    let paperSpaceSkipped = 0;
    let splineCount = 0;
    let ellipseCount = 0;
    let blockDefsCount = 0;
    let blockLinesTotal = 0;
    let curBlock = null;
    let curBlockSkip = false;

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
    let inPaperSpace = false;
    let x1 = 0, y1 = 0, z1 = 0;
    let x2 = 0, y2 = 0, z2 = 0;
    let hasX2 = false;
    let elev = 0;
    let flags = 0;
    let radius = 0;
    let startAngle = 0, endAngle = 360;
    let rotation = 0;
    let sx = 1, sy = 1, sz = 1;
    let height = 0;
    let blockName = '';
    let textParts = [];
    let lwVerts = [];
    let curV = null;
    let spCtrlPts = [];
    let spFitPts = [];
    let curSpC = null;
    let curSpF = null;
    let ellRatio = 1, ellStart = 0, ellEnd = Math.PI * 2;

    // Classic POLYLINE / INSERT+ATTRIB state
    let activePolyline = null;
    let activeInsert = null;
    let attribTag = '';

    function getTargets() {
      if (section === 'BLOCKS' && curBlock) {
        return { isBlock: true, lines: curBlock.lines, points: curBlock.points, texts: curBlock.texts };
      }
      return { isBlock: false, lines, points, texts };
    }

    function flushEntity() {
      if (!et) return;
      if (section === 'BLOCKS' && curBlockSkip) return;
      if (section === 'ENTITIES' && inPaperSpace && et !== 'VERTEX' && et !== 'SEQEND' && et !== 'ATTRIB') {
        paperSpaceSkipped++;
        return;
      }

      const tgt = getTargets();

      if (et === 'VERTEX' && activePolyline) {
        activePolyline.pts.push({ x: x1, y: y1, z: z1 || activePolyline.elev || 0, bulge: curV ? curV.bulge : 0 });
        return;
      }
      if (et === 'SEQEND') {
        if (activePolyline) {
          emitPolyline(activePolyline.layer, activePolyline.color, activePolyline.pts, (activePolyline.flags & 1) !== 0, tgt);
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
          if (!tgt.isBlock) {
            const st = getLayerStat(layer);
            st.texts++;
            if (st.sampleTexts.length < 8 && !st.sampleTexts.includes(cleaned)) st.sampleTexts.push(cleaned.slice(0, 60));
          }
          tgt.texts.push({ layer, color, x: x1 || activeInsert.x, y: y1 || activeInsert.y, z: z1 || activeInsert.z, text: cleaned, height, rotation, fromAttrib: attribTag });
        }
        return;
      }

      const st = tgt.isBlock ? null : getLayerStat(layer);

      if (et === 'LINE' || et === '3DLINE') {
        if (st) {
          st.lines++;
          recordColor(st, color);
          if (Math.abs(z1) > 1e-4 || Math.abs(z2) > 1e-4) st.nonzeroZ++;
        } else {
          blockLinesTotal++;
        }
        tgt.lines.push({
          layer,
          color,
          isClosed: false,
          pts: [
            { x: x1, y: y1, z: z1 },
            { x: x2, y: y2, z: z2 }
          ]
        });
      } else if (et === 'LWPOLYLINE') {
        if (curV) lwVerts.push(curV);
        emitPolyline(layer, color, lwVerts.map((v) => ({ x: v.x, y: v.y, z: elev, bulge: v.bulge || 0 })), (flags & 1) !== 0, tgt);
      } else if (et === 'POLYLINE') {
        activePolyline = { layer, color, flags, elev: z1 || elev || 0, pts: [] };
      } else if (et === 'ARC') {
        if (radius > 1e-4) {
          const pts = tessellateArc(x1, y1, z1, radius, startAngle, endAngle);
          if (st) {
            st.lines++;
            recordColor(st, color);
            if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
          } else {
            blockLinesTotal++;
          }
          tgt.lines.push({ layer, color, isClosed: false, pts });
        }
      } else if (et === 'SPLINE') {
        if (curSpC) spCtrlPts.push(curSpC);
        if (curSpF) spFitPts.push(curSpF);
        const pts = tessellateSpline(spCtrlPts, spFitPts, (flags & 1) !== 0);
        if (pts.length >= 2) {
          splineCount++;
          if (st) {
            st.lines++;
            recordColor(st, color);
            if (pts.some((p) => Math.abs(p.z) > 1e-4)) st.nonzeroZ++;
          } else {
            blockLinesTotal++;
          }
          tgt.lines.push({ layer, color, isClosed: (flags & 1) !== 0, fromSpline: true, pts });
        }
      } else if (et === 'ELLIPSE') {
        const pts = tessellateEllipse(x1, y1, z1, x2, y2, ellRatio, ellStart, ellEnd);
        if (pts.length >= 2) {
          ellipseCount++;
          if (st) {
            st.lines++;
            recordColor(st, color);
            if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
          } else {
            blockLinesTotal++;
          }
          tgt.lines.push({ layer, color, isClosed: Math.abs(ellEnd - ellStart) >= Math.PI * 1.99, pts });
        }
      } else if (et === 'POINT') {
        if (st) {
          st.points++;
          recordColor(st, color);
          if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
        }
        tgt.points.push({ layer, color, x: x1, y: y1, z: z1, kind: 'POINT', block: '', rotation: 0, sx: 1, sy: 1, sz: 1, radius: 0, attribs: {} });
      } else if (et === 'CIRCLE') {
        if (st) {
          st.points++;
          recordColor(st, color);
          if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
        }
        tgt.points.push({ layer, color, x: x1, y: y1, z: z1, kind: 'CIRCLE', block: 'CIRCLE', rotation: 0, sx: 1, sy: 1, sz: 1, radius, attribs: {} });
      } else if (et === 'INSERT') {
        if (st) {
          st.blocks++;
          recordColor(st, color);
          if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
          if (blockName && st.sampleBlocks.size < 6) st.sampleBlocks.add(blockName);
        }
        const ins = { layer, color, x: x1, y: y1, z: z1, kind: 'INSERT', block: blockName, rotation, sx: sx || 1, sy: sy || 1, sz: sz || 1, radius: 0, attribs: {} };
        tgt.points.push(ins);
        activeInsert = ins;
      } else if (et === 'TEXT' || et === 'MTEXT') {
        const cleaned = cleanDxfText(textParts.join(''));
        if (cleaned) {
          if (st) {
            st.texts++;
            recordColor(st, color);
            if (Math.abs(z1) > 1e-4) st.nonzeroZ++;
            if (st.sampleTexts.length < 8 && !st.sampleTexts.includes(cleaned)) {
              st.sampleTexts.push(cleaned.replace(/\n/g, ' | ').slice(0, 65));
            }
          }
          const tx = hasX2 && (Math.abs(x2) > 1e-6 || Math.abs(y2) > 1e-6) ? x2 : x1;
          const ty = hasX2 && (Math.abs(x2) > 1e-6 || Math.abs(y2) > 1e-6) ? y2 : y1;
          tgt.texts.push({ layer, color, x: tx, y: ty, z: z1, text: cleaned, height, rotation });
        }
      }
    }

    function emitPolyline(lName, col, rawPts, closed, tgt) {
      if (!rawPts || rawPts.length < 2) return;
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

      if (!tgt.isBlock) {
        const st = getLayerStat(lName);
        st.lines++;
        recordColor(st, col);
        if (pts.some((p) => Math.abs(p.z) > 1e-4)) st.nonzeroZ++;
      } else {
        blockLinesTotal++;
      }
      tgt.lines.push({ layer: lName, color: col, isClosed: Boolean(closed), pts });
    }

    function resetEntity(newType) {
      et = newType;
      layer = '0';
      color = 256;
      inPaperSpace = false;
      x1 = 0; y1 = 0; z1 = 0;
      x2 = 0; y2 = 0; z2 = 0;
      hasX2 = false;
      elev = 0;
      flags = 0;
      radius = 0;
      startAngle = 0; endAngle = 360;
      rotation = 0;
      sx = 1; sy = 1; sz = 1;
      height = 0;
      blockName = '';
      textParts = [];
      lwVerts = [];
      curV = null;
      spCtrlPts = [];
      spFitPts = [];
      curSpC = null;
      curSpF = null;
      ellRatio = 1; ellStart = 0; ellEnd = Math.PI * 2;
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
          curBlock = null;
          curBlockSkip = false;
          continue;
        }
        if (v === 'ENDSEC') {
          if (section === 'ENTITIES' || section === 'BLOCKS') flushEntity();
          if (curTblLayer && curTblLayer.name) {
            layerTable.set(curTblLayer.name, {
              color: Math.abs(curTblLayer.color || 7),
              isOff: curTblLayer.color < 0,
              isFrozen: (curTblLayer.flags & 1) !== 0
            });
          }
          section = null;
          inLayerTable = false;
          curTblLayer = null;
          resetEntity(null);
          activePolyline = null;
          activeInsert = null;
          curBlock = null;
          curBlockSkip = false;
          continue;
        }
        if (section === 'TABLES') {
          if (v === 'TABLE') {
            const c2 = nextLine();
            const v2 = nextLine();
            if (v2 === null) break;
            inLayerTable = v2.trim().toUpperCase() === 'LAYER';
            curTblLayer = null;
            continue;
          }
          if (v === 'ENDTAB') {
            if (curTblLayer && curTblLayer.name) {
              layerTable.set(curTblLayer.name, {
                color: Math.abs(curTblLayer.color || 7),
                isOff: curTblLayer.color < 0,
                isFrozen: (curTblLayer.flags & 1) !== 0
              });
            }
            inLayerTable = false;
            curTblLayer = null;
            continue;
          }
          if (inLayerTable && v === 'LAYER') {
            if (curTblLayer && curTblLayer.name) {
              layerTable.set(curTblLayer.name, {
                color: Math.abs(curTblLayer.color || 7),
                isOff: curTblLayer.color < 0,
                isFrozen: (curTblLayer.flags & 1) !== 0
              });
            }
            curTblLayer = { name: '', color: 7, flags: 0 };
            continue;
          }
          continue;
        }
        if (section === 'BLOCKS') {
          if (v === 'BLOCK') {
            flushEntity();
            curBlock = { name: '', baseX: 0, baseY: 0, baseZ: 0, lines: [], points: [], texts: [] };
            curBlockSkip = false;
            resetEntity('BLOCK_HDR');
            continue;
          }
          if (v === 'ENDBLK') {
            flushEntity();
            if (curBlock && curBlock.name && !curBlockSkip && (curBlock.lines.length > 0 || curBlock.texts.length > 0 || curBlock.points.length > 0)) {
              blocks.set(curBlock.name, curBlock);
              blockDefsCount++;
            }
            curBlock = null;
            curBlockSkip = false;
            resetEntity(null);
            activePolyline = null;
            activeInsert = null;
            continue;
          }
          if (curBlock && !curBlockSkip) {
            if (et !== 'BLOCK_HDR') flushEntity();
            resetEntity(v);
          }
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

      if (section === 'TABLES') {
        if (inLayerTable && curTblLayer) {
          if (code === '2') curTblLayer.name = valStr.trim();
          else if (code === '62') curTblLayer.color = parseInt(valStr.trim(), 10) || 7;
          else if (code === '70') curTblLayer.flags = parseInt(valStr.trim(), 10) || 0;
        }
        continue;
      }

      if (section === 'BLOCKS' && et === 'BLOCK_HDR' && curBlock) {
        if (code === '2') {
          const bName = valStr.trim();
          curBlock.name = bName;
          // Skip paper/model space & anonymous dimension/hatch blocks
          if (/^(\*Model_Space|\*Paper_Space|\*D|\*X|\*T)/i.test(bName)) curBlockSkip = true;
        } else if (code === '10') curBlock.baseX = parseFloat(valStr) || 0;
        else if (code === '20') curBlock.baseY = parseFloat(valStr) || 0;
        else if (code === '30') curBlock.baseZ = parseFloat(valStr) || 0;
        continue;
      }

      if ((section !== 'ENTITIES' && !(section === 'BLOCKS' && curBlock && !curBlockSkip)) || !et || et === 'BLOCK_HDR') continue;

      if (code === '8') layer = valStr.trim();
      else if (code === '62') color = parseInt(valStr.trim(), 10) || 256;
      else if (code === '67') inPaperSpace = parseInt(valStr.trim(), 10) === 1;
      else if (code === '38') elev = parseFloat(valStr) || 0;
      else if (code === '70') flags = parseInt(valStr.trim(), 10) || 0;
      else if (code === '40') { const f = parseFloat(valStr) || 0; radius = f; height = f; ellRatio = f; }
      else if (code === '41') { const f = parseFloat(valStr); if (et === 'INSERT' && Number.isFinite(f)) sx = f; else if (et === 'ELLIPSE' && Number.isFinite(f)) ellStart = f; }
      else if (code === '42') {
        const f = parseFloat(valStr) || 0;
        if (et === 'LWPOLYLINE' && curV) curV.bulge = f;
        else if (et === 'VERTEX') { curV = curV || { bulge: 0 }; curV.bulge = f; }
        else if (et === 'INSERT') sy = f || 1;
        else if (et === 'ELLIPSE') ellEnd = f;
      } else if (code === '43') { const f = parseFloat(valStr); if (et === 'INSERT' && Number.isFinite(f)) sz = f; }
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
        } else if (et === 'SPLINE') {
          if (curSpC) spCtrlPts.push(curSpC);
          curSpC = { x: f, y: 0, z: 0 };
        } else {
          x1 = f;
        }
      } else if (code === '20') {
        const f = parseFloat(valStr) || 0;
        if (et === 'LWPOLYLINE' && curV) curV.y = f;
        else if (et === 'SPLINE' && curSpC) curSpC.y = f;
        else y1 = f;
      } else if (code === '30') {
        const f = parseFloat(valStr) || 0;
        if (et === 'SPLINE' && curSpC) curSpC.z = f;
        else z1 = f;
      } else if (code === '11') {
        const f = parseFloat(valStr) || 0;
        if (et === 'SPLINE') {
          if (curSpF) spFitPts.push(curSpF);
          curSpF = { x: f, y: 0, z: 0 };
        } else { x2 = f; hasX2 = true; }
      } else if (code === '21') {
        const f = parseFloat(valStr) || 0;
        if (et === 'SPLINE' && curSpF) curSpF.y = f;
        else { y2 = f; hasX2 = true; }
      } else if (code === '31') {
        const f = parseFloat(valStr) || 0;
        if (et === 'SPLINE' && curSpF) curSpF.z = f;
        else z2 = f;
      }
    }

    // Auto-classify layers with smart engineering heuristics (respecting AutoCAD OFF / FROZEN layer visibility!)
    const layers = Array.from(layerStats.values()).map((st) => {
      const tblInfo = layerTable.get(st.name);
      const isOff = Boolean(tblInfo && tblInfo.isOff);
      const isFrozen = Boolean(tblInfo && tblInfo.isFrozen);
      const isHidden = isOff || isFrozen;
      const role = isHidden ? 'ignore' : suggestLayerRole(st);
      const topColors = Array.from(st.colors.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([aci, count]) => ({ aci, count, hex: aciToHex(aci === 256 && tblInfo ? tblInfo.color : aci) }));
      return {
        name: st.name,
        lines: st.lines,
        points: st.points,
        blocks: st.blocks,
        texts: st.texts,
        nonzeroZ: st.nonzeroZ,
        total: st.lines + st.points + st.blocks + st.texts,
        isOff,
        isFrozen,
        layerColor: tblInfo ? tblInfo.color : 7,
        colors: topColors,
        sampleTexts: st.sampleTexts,
        sampleBlocks: Array.from(st.sampleBlocks),
        suggestedRole: role
      };
    }).sort((a, b) => {
      // Keep visible layers above OFF/FROZEN hidden layers so active CAD layers are always easy to see!
      const ha = (a.isOff || a.isFrozen) ? 1 : 0;
      const hb = (b.isOff || b.isFrozen) ? 1 : 0;
      if (ha !== hb) return ha - hb;
      return b.total - a.total;
    });

    // If no visible layer was auto-classified as 'pipe', try visible fallback first, then hidden layers as last resort
    const hasPipeLayer = layers.some((l) => l.suggestedRole === 'pipe');
    if (!hasPipeLayer) {
      const visibleLayers = layers.filter((l) => !l.isOff && !l.isFrozen);
      const fallback = visibleLayers.find((l) => /center|propos|main|line/i.test(l.name) && l.lines > 0)
        || visibleLayers.find((l) => l.lines > 0 && !/freme|frame|title|legend|border/i.test(l.name))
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

    const isMessySingleLayer = layers.length <= 2 || (layers[0] && layers[0].name === '0' && layers[0].lines > lines.length * 0.75);

    // Serialize blocks as plain object so it transfers cleanly across Web Worker postMessage!
    const blocksObj = {};
    blocks.forEach((b, k) => { blocksObj[k] = b; });

    return {
      header,
      suggestedScale,
      layers,
      meta: {
        splineCount,
        ellipseCount,
        blockDefsCount,
        blockLinesTotal,
        hiddenLayersCount: layers.filter((l) => l.isOff || l.isFrozen).length,
        paperSpaceSkipped,
        isMessySingleLayer
      },
      raw: { lines, points, texts, blocks: blocksObj }
    };
  }

  /**
   * Auto-suggest role for a DXF layer: 'pipe' | 'node' | 'level' | 'ignore'
   */
  function suggestLayerRole(st) {
    const n = st.name.toLowerCase();
    const txts = st.sampleTexts.join(' ');
    const blks = Array.from(st.sampleBlocks).join(' ').toLowerCase();

    // Strong clutter / non-network layers (including cart tracks & road centerlines that aren't pipe networks)
    if (/^(freme|frame|title|legend|north|sheet|dim|building|school|temple|mosque|tree|well|hp|h\.p\.|electric|transformer|culvert|canal|pond|park|furniture|boundary|boundry|site boundary|house ?holds?|road text|sub division|polygon|tbm|water-dia|box|cl cart track|cart track)$/i.test(n)) {
      return 'ignore';
    }
    if (/(house ?hold|title|legend|freme|frame|building|temple|mosque|school|tree|transformer|north|cart ?track)/i.test(n)) {
      return 'ignore';
    }

    // Explicit Pipe / Sewer / Water line layers (also matches common Indian CAD typos like 'Proposie Line', 'Sever Line', '110HDPE', '200DI')
    if (st.lines > 0 && /(pipe|sewer|sever|water ?line|propos|trunk|damaged|rising|dist|conduit|main|hdpe|upvc|di[-_\s]?\d|pvc)/i.test(n)) {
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

    // Center line fallback (only pure 'center line', NOT 'cl cart track')
    if (st.lines > 0 && /^center ?line$/i.test(n)) {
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
    if (/(node|mh|outfall)/i.test(lowLayer) && /^o[-\s_]\d+$/i.test(s)) {
      return { kind: 'nodeLabel', value: s.toUpperCase(), nodeType: 'junction' };
    }

    // 2. Pipe Label (P-101, CO-9560, PIPE-12, Bentley split P-1634(2), CO-1119(1))
    if (/^(p|co|pipe|ln)[-\s_]\d+([-\s_]\d+)*(\(\d+\))*$/i.test(s)) {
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

    // 6. Combined Diameter + Material (110HD, HD-110, 200DI, DI-200, 160HDPE, 90PVC, 150CI, 250GI, 300MS, 600RCC, 110UPVC, 150 MM HDPE, NP3 300, 6" DI)
    m = /^(?:d|dia|dn|ø)?\s*[-=:\s]?\s*(\d{2,4}(?:\.\d+)?)\s*(?:mm)?\s*[-_\s]?(hdpe|hd|upvc|pvc|di|ci|gi|ms|rcc|ac|sw|k7|k9|np2|np3|np4)\b/i.exec(s)
      || /^(hdpe|hd|upvc|pvc|di|ci|gi|ms|rcc|np2|np3|np4)\s*[-=:\s]?\s*(?:dia|dn|ø)?\s*(\d{2,4}(?:\.\d+)?)\s*(?:mm)?$/i.exec(s);
    if (m) {
      const matFirst = Number.isNaN(Number(m[1]));
      const dia = parseFloat(matFirst ? m[2] : m[1]);
      const mat = normalizeMaterial(matFirst ? m[1] : m[2]);
      if (dia >= 15 && dia <= 3500) {
        return { kind: 'dia', value: dia, material: mat.name, roughness: mat.c };
      }
    }

    // 6b. Imperial Inch diameter (6" DI, 4" PVC, 8 INCH)
    m = /^(\d{1,2}(?:\.\d+)?)\s*(?:"|''|in|inch)\s*(hdpe|hd|upvc|pvc|di|ci|gi|ms|rcc)?$/i.exec(s);
    if (m) {
      const diaMm = Math.round(parseFloat(m[1]) * 25.4);
      const mat = m[2] ? normalizeMaterial(m[2]) : { name: '', c: null };
      if (diaMm >= 20 && diaMm <= 2500) {
        return { kind: 'dia', value: diaMm, material: mat.name, roughness: mat.c };
      }
    }

    // 7. Explicit Diameter in mm (D-200.0 mm, 200.0 mm, 1,400.0 mm, Ø150, DN200, DIA=150, D-110, D-200, 150 Ø)
    m = /^(?:d|dia|dn|ø)\s*[-=:\s]?\s*(\d[\d,]*(?:\.\d+)?)\s*mm$/i.exec(s)
      || /^(\d[\d,]*(?:\.\d+)?)\s*(?:mm|ø)$/i.exec(s)
      || /^(?:dn|ø|dia)\s*[-=:\s]?\s*(\d{2,4}(?:\.\d+)?)$/i.exec(s)
      || /^d\s*[-=:]\s*(\d{2,4})$/i.exec(s);
    if (m) {
      const dia = parseFloat(m[1].replace(/,/g, ''));
      const minDia = /^d\s*[-=:]/i.test(s) && !/mm/i.test(s) ? 25 : 15;
      if (dia >= minDia && dia <= 3500) return { kind: 'dia', value: dia, material: '', roughness: null };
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
    } else if (/^\d+\.\d{1,4}$/.test(s)) {
      // Bare decimal RL candidate on single-layer / Layer 0 CAD (e.g., '79.37', '81.325') — promoted only if >=10 form a tight topographic cluster!
      const val = parseFloat(s);
      if (val >= 5 && val <= 4500) {
        return { kind: 'candSpotLevel', value: val };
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
    if (c === 'RCC' || c === 'NP2' || c === 'NP3' || c === 'NP4') return { name: 'RCC', c: 130 };
    if (c === 'SW') return { name: 'SW', c: 115 };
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
    const dangleMaxLen = Math.max(Number(options.dangleMaxLen ?? Math.max(snapTol * 2.5, 2.0)), 0.2);
    const clipOutliers = options.clipOutliers !== false;
    const explodeBlocks = options.explodeBlocks !== undefined ? Boolean(options.explodeBlocks) : 'auto';
    const filterClosedBoxes = Boolean(options.filterClosedBoxes);
    const bridgeGapTol = Math.max(0, Number(options.bridgeGapTol ?? 0));
    const bridgeComponentsDist = Math.max(0, Number(options.bridgeComponentsDist ?? 0));
    const mergeLineFragments = Boolean(options.mergeLineFragments);
    const scanAllTextLayers = options.scanAllTextLayers !== false;
    const textSearchRadius = Math.max(Number(options.textSearchRadius ?? 12), 1);
    const lengthMode = options.lengthMode || 'auto'; // 'auto' | 'geom' | 'text'
    const defaultDia = Number(options.defaultDia) || 150;
    const defaultRoughness = Number(options.defaultRoughness) || 130;
    const defaultElevation = Number(options.defaultElevation) || 100;
    const defaultDemand = Number(options.defaultDemand) || 0;

    // 1. Filter & scale pipe polylines (+ optional/auto BLOCK explosion for trapped CAD networks!)
    let rawPolys = [];
    let blocksExploded = 0;
    let splinesParsed = 0;
    let boxesFiltered = 0;
    const extraBlockTexts = [];
    const extraBlockPoints = [];

    function pushScaledLine(ln) {
      const pts = ln.pts.map((p) => ({
        x: p.x * unitScale,
        y: p.y * unitScale,
        z: (p.z || 0) * unitScale
      }));
      const clean = [pts[0]];
      for (let j = 1; j < pts.length; j++) {
        if (dist2D(clean[clean.length - 1], pts[j]) > 1e-4) clean.push(pts[j]);
      }
      if (clean.length < 2) return;
      const gLen = polylineLength(clean);
      if (gLen < 0.05) return;
      if (ln.fromSpline) splinesParsed++;
      rawPolys.push({ layer: ln.layer, color: ln.color, isClosed: Boolean(ln.isClosed), fromSpline: Boolean(ln.fromSpline), pts: clean });
    }

    const srcLines = parsed.raw.lines;
    for (let i = 0; i < srcLines.length; i++) {
      const ln = srcLines[i];
      if (!pipeLayers.has(ln.layer)) continue;
      if (allowedColors && !allowedColors.has(ln.color)) continue;
      pushScaledLine(ln);
    }

    // 1A. Explode INSERT Blocks when requested OR automatically if top-level pipe lines are missing (< 5)
    const blocksDict = (parsed.raw && parsed.raw.blocks) || {};
    const shouldExplode = explodeBlocks === true || (explodeBlocks === 'auto' && rawPolys.length < 5 && Object.keys(blocksDict).length > 0);
    if (shouldExplode && Object.keys(blocksDict).length > 0) {
      const MAX_BLOCK_EXPLODE_LINES = 60000;
      const expandInsert = (ins, depth) => {
        if (depth > 4 || rawPolys.length >= MAX_BLOCK_EXPLODE_LINES) return;
        const bDef = blocksDict[ins.block];
        if (!bDef) return;
        // Skip obvious tiny symbol blocks (arrows, manhole icons, north arrows, trees)
        const bLow = String(ins.block || '').toLowerCase();
        if (/(flowarrow|arrow|north|tree|well|pole|lamp|valve|meter|hydrant|mh|manhole|circle|triangle|dot|tick)/i.test(bLow)) return;
        // Compute block local span; skip tiny icon blocks (< 2.5m span) unless it's the only geometry
        let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
        for (let k = 0; k < bDef.lines.length; k++) {
          const bpts = bDef.lines[k].pts;
          for (let j = 0; j < bpts.length; j++) {
            if (bpts[j].x < bMinX) bMinX = bpts[j].x; if (bpts[j].x > bMaxX) bMaxX = bpts[j].x;
            if (bpts[j].y < bMinY) bMinY = bpts[j].y; if (bpts[j].y > bMaxY) bMaxY = bpts[j].y;
          }
        }
        const bSpan = Math.hypot((bMaxX - bMinX) * Math.abs(ins.sx || 1), (bMaxY - bMinY) * Math.abs(ins.sy || 1)) * unitScale;
        if (bDef.lines.length > 0 && bSpan < 2.5 && rawPolys.length >= 5) return;

        const rad = ((ins.rotation || 0) * Math.PI) / 180;
        const cosR = Math.cos(rad), sinR = Math.sin(rad);
        const sX = ins.sx || 1, sY = ins.sy || 1, sZ = ins.sz || 1;
        const xform = (pt) => {
          const lx = ((pt.x || 0) - (bDef.baseX || 0)) * sX;
          const ly = ((pt.y || 0) - (bDef.baseY || 0)) * sY;
          const lz = ((pt.z || 0) - (bDef.baseZ || 0)) * sZ;
          return {
            x: ins.x + lx * cosR - ly * sinR,
            y: ins.y + lx * sinR + ly * cosR,
            z: (ins.z || 0) + lz
          };
        };

        let explodedAny = false;
        for (let k = 0; k < bDef.lines.length && rawPolys.length < MAX_BLOCK_EXPLODE_LINES; k++) {
          const bl = bDef.lines[k];
          const effLayer = (bl.layer && bl.layer !== '0') ? bl.layer : ins.layer;
          const effColor = (bl.color && bl.color !== 0 && bl.color !== 256) ? bl.color : ins.color;
          // Accept if layer matches selected pipe layers OR parent INSERT was on pipe layer OR auto-rescue fallback
          const layerOk = pipeLayers.has(effLayer) || pipeLayers.has(ins.layer) || (explodeBlocks === 'auto' && rawPolys.length < 5);
          if (!layerOk) continue;
          if (allowedColors && !allowedColors.has(effColor)) continue;
          pushScaledLine({
            layer: effLayer,
            color: effColor,
            isClosed: bl.isClosed,
            fromSpline: bl.fromSpline,
            pts: bl.pts.map(xform)
          });
          explodedAny = true;
        }
        for (let k = 0; k < bDef.texts.length; k++) {
          const bt = bDef.texts[k];
          const wp = xform(bt);
          extraBlockTexts.push({
            layer: (bt.layer && bt.layer !== '0') ? bt.layer : ins.layer,
            color: bt.color,
            x: wp.x, y: wp.y, z: wp.z,
            text: bt.text, height: bt.height, rotation: (bt.rotation || 0) + (ins.rotation || 0)
          });
        }
        for (let k = 0; k < bDef.points.length; k++) {
          const bp = bDef.points[k];
          const wp = xform(bp);
          if (bp.kind === 'INSERT') {
            expandInsert(Object.assign({}, bp, {
              x: wp.x, y: wp.y, z: wp.z,
              sx: (bp.sx || 1) * sX, sy: (bp.sy || 1) * sY, sz: (bp.sz || 1) * sZ,
              rotation: (bp.rotation || 0) + (ins.rotation || 0),
              layer: (bp.layer && bp.layer !== '0') ? bp.layer : ins.layer
            }), depth + 1);
          } else {
            extraBlockPoints.push(Object.assign({}, bp, { x: wp.x, y: wp.y, z: wp.z, layer: (bp.layer && bp.layer !== '0') ? bp.layer : ins.layer }));
          }
        }
        if (explodedAny) blocksExploded++;
      };

      const topPts = parsed.raw.points;
      for (let i = 0; i < topPts.length; i++) {
        if (topPts[i].kind === 'INSERT') expandInsert(topPts[i], 0);
      }
    }

    if (rawPolys.length === 0) {
      return {
        ok: false,
        error: 'No valid pipe lines/polylines found on the selected layers/colors.'
      };
    }

    // 1B. Universal CAD Symbol, PDF Thick-Stroke Ribbon, Micro-Spline & Building Box Clutter Filter (for messy single-layer / PDF-imported CAD!)
    let symbolsFiltered = 0;
    if (filterClosedBoxes && rawPolys.length >= 2) {
      let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity;
      for (let i = 0; i < rawPolys.length; i++) {
        const p0 = rawPolys[i].pts[0];
        if (p0.x < gMinX) gMinX = p0.x; if (p0.x > gMaxX) gMaxX = p0.x;
        if (p0.y < gMinY) gMinY = p0.y; if (p0.y > gMaxY) gMaxY = p0.y;
      }
      const globalSpan = Math.hypot(gMaxX - gMinX, gMaxY - gMinY);
      const isSingleLayer = Boolean(parsed.meta && parsed.meta.isMessySingleLayer);
      const microLenThresh = (isSingleLayer ? 1.15 : 0.25) * unitScale;
      const microSplineThresh = 3.0 * unitScale;
      const ribbonWidthThresh = 0.45 * unitScale;
      const kept = [];
      for (let i = 0; i < rawPolys.length; i++) {
        const poly = rawPolys[i];
        const pts = poly.pts;
        const perim = polylineLength(pts);
        // Rule 1: Exploded circular/curved CAD symbol micro-splines (junction dots, valves, trees)
        if (poly.fromSpline && perim < microSplineThresh) {
          boxesFiltered++;
          symbolsFiltered++;
          continue;
        }
        // Rule 2: Micro-ticks / hatch dashes / exploded arrowhead & valve strokes
        if (perim < microLenThresh && (isSingleLayer || pts.length === 2)) {
          boxesFiltered++;
          symbolsFiltered++;
          continue;
        }
        // Rule 3: Closed PDF thin-stroke ribbons (road edges/walls stroked as 0.04-0.3m closed rectangles), compact house/icon/label boxes & sheet frames
        const isLoop = poly.isClosed || (pts.length >= 4 && dist2D(pts[0], pts[pts.length - 1]) <= Math.max(snapTol, 0.25 * unitScale));
        if (isLoop && pts.length >= 3) {
          let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
          let area = 0;
          for (let j = 0; j < pts.length; j++) {
            if (pts[j].x < bx0) bx0 = pts[j].x; if (pts[j].x > bx1) bx1 = pts[j].x;
            if (pts[j].y < by0) by0 = pts[j].y; if (pts[j].y > by1) by1 = pts[j].y;
            if (j < pts.length - 1) area += pts[j].x * pts[j + 1].y - pts[j + 1].x * pts[j].y;
          }
          area = Math.abs(area) * 0.5;
          const bw = bx1 - bx0, bh = by1 - by0;
          const diag = Math.hypot(bw, bh);
          const ribbonW = perim > 1e-4 ? area / (perim * 0.5) : 0;
          const isThinRibbon = ribbonW < ribbonWidthThresh && perim >= 0.3 * unitScale;
          const isSmallHouseOrIcon = pts.length <= 24 && perim < 85 * unitScale && diag < 32 * unitScale;
          const isGiantBorderFrame = globalSpan > 100 && diag > globalSpan * 0.82 && pts.length <= 6;
          if (isThinRibbon || isSmallHouseOrIcon || isGiantBorderFrame || isSingleLayer) {
            boxesFiltered++;
            symbolsFiltered++;
            continue;
          }
        }
        kept.push(poly);
      }
      if (kept.length > 0) rawPolys = kept;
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
          if (segLen < 0.2) continue;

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

    // 4. Optional X-Crossing Splitting (O(N) Spatial Grid accelerated — handles up to 50,000 segments smoothly!)
    let xCrossingSplits = 0;
    if (splitXCrossings && rawPolys.length <= 50000) {
      const segs = [];
      let sumSegLen = 0;
      for (let i = 0; i < rawPolys.length; i++) {
        const pts = rawPolys[i].pts;
        for (let s = 0; s < pts.length - 1; s++) {
          const a = pts[s], b = pts[s + 1];
          const sl = dist2D(a, b);
          sumSegLen += sl;
          segs.push({
            id: segs.length,
            polyIdx: i,
            segIdx: s,
            a, b,
            minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
            minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y)
          });
        }
      }
      const avgLen = segs.length > 0 ? sumSegLen / segs.length : 25;
      const cell = Math.max(10, Math.min(120, avgLen * 1.8));
      const buckets = new Map();
      for (let i = 0; i < segs.length; i++) {
        const sg = segs[i];
        const x0 = Math.floor(sg.minX / cell), x1 = Math.floor(sg.maxX / cell);
        const y0 = Math.floor(sg.minY / cell), y1 = Math.floor(sg.maxY / cell);
        // Guard against single giant diagonal spanning > 400 cells
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue;
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const k = `${cx},${cy}`;
            let arr = buckets.get(k);
            if (!arr) { arr = []; buckets.set(k, arr); }
            arr.push(sg);
          }
        }
      }

      const testedPairs = new Set();
      const polySplits = new Map();
      buckets.forEach((arr) => {
        if (arr.length < 2 || arr.length > 180) return;
        for (let i = 0; i < arr.length; i++) {
          const s1 = arr[i];
          for (let j = i + 1; j < arr.length; j++) {
            const s2 = arr[j];
            if (s1.polyIdx === s2.polyIdx) continue;
            if (s2.maxX < s1.minX || s2.minX > s1.maxX || s2.maxY < s1.minY || s2.minY > s1.maxY) continue;
            const pk = s1.id < s2.id ? `${s1.id}_${s2.id}` : `${s2.id}_${s1.id}`;
            if (testedPairs.has(pk)) continue;
            testedPairs.add(pk);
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
      });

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

    // 4B. Topology-Safe Dead-End Undershoot Extension / Gap Bridging
    //     Bridges broken gaps between DIFFERENT components up to bridgeGapTol, AND tiny collinear road undershoots (<= 1.5m),
    //     while NEVER blindly short-circuiting legitimate cul-de-sac dead-ends into parallel alleys in the same component!
    let gapsBridged = 0;
    if (bridgeGapTol > snapTol && rawPolys.length >= 2 && rawPolys.length <= 50000) {
      // Count endpoint valence & build polyline Union-Find components using snapTol grid
      const tipGrid = new SpatialGrid(Math.max(snapTol * 2, 1));
      const allTips = [];
      const ufParent = new Int32Array(rawPolys.length);
      for (let i = 0; i < rawPolys.length; i++) {
        ufParent[i] = i;
        const pts = rawPolys[i].pts;
        const t0 = { polyIdx: i, end: 0, x: pts[0].x, y: pts[0].y, z: pts[0].z };
        const last = pts[pts.length - 1];
        const t1 = { polyIdx: i, end: 1, x: last.x, y: last.y, z: last.z };
        allTips.push(t0, t1);
        tipGrid.insert(t0.x, t0.y, t0);
        tipGrid.insert(t1.x, t1.y, t1);
      }
      const ufFind = (a) => {
        let r = a;
        while (ufParent[r] !== r) r = ufParent[r];
        let c = a;
        while (c !== r) { const nx = ufParent[c]; ufParent[c] = r; c = nx; }
        return r;
      };
      const ufUnion = (a, b) => {
        const ra = ufFind(a), rb = ufFind(b);
        if (ra === rb) return false;
        ufParent[rb] = ra;
        return true;
      };
      for (let k = 0; k < allTips.length; k++) {
        const tip = allTips[k];
        const nearSame = tipGrid.queryRadius(tip.x, tip.y, snapTol);
        for (let c = 0; c < nearSame.length; c++) {
          if (nearSame[c].item.polyIdx !== tip.polyIdx) ufUnion(tip.polyIdx, nearSame[c].item.polyIdx);
        }
      }

      // Build segment spatial index for projecting dead-end tips onto nearby pipe interiors
      const segGrid = new SpatialGrid(Math.max(bridgeGapTol * 2, 5));
      for (let i = 0; i < rawPolys.length; i++) {
        const pts = rawPolys[i].pts;
        for (let s = 0; s < pts.length - 1; s++) {
          const mx = (pts[s].x + pts[s + 1].x) / 2;
          const my = (pts[s].y + pts[s + 1].y) / 2;
          segGrid.insert(mx, my, { polyIdx: i, segIdx: s, a: pts[s], b: pts[s + 1] });
          segGrid.insert(pts[s].x, pts[s].y, { polyIdx: i, segIdx: s, a: pts[s], b: pts[s + 1] });
        }
      }

      const maxSameCompUndershoot = Math.min(bridgeGapTol, 1.5);
      const targetPipeSplits = new Map();
      const tipExtensions = []; // defer unshift/push until AFTER targetPipeSplits so segment indices stay exact!
      for (let k = 0; k < allTips.length; k++) {
        const tip = allTips[k];
        // Check if this tip is already connected to another polyline within snapTol
        const nearSame = tipGrid.queryRadius(tip.x, tip.y, snapTol);
        let connected = false;
        for (let c = 0; c < nearSame.length; c++) {
          if (nearSame[c].item.polyIdx !== tip.polyIdx) { connected = true; break; }
        }
        if (connected) continue;

        const poly = rawPolys[tip.polyIdx];
        const adjPt = tip.end === 0 ? poly.pts[1] : poly.pts[poly.pts.length - 2];
        const tdx = tip.x - adjPt.x, tdy = tip.y - adjPt.y;
        const tLen = Math.hypot(tdx, tdy) || 1;
        const dirX = tdx / tLen, dirY = tdy / tLen;
        const tipComp = ufFind(tip.polyIdx);

        const isAllowedTarget = (targetPolyIdx, tx, ty, dist) => {
          if (ufFind(targetPolyIdx) !== tipComp) return true; // Bridges two DIFFERENT disconnected components!
          if (dist > maxSameCompUndershoot) return false;
          // Inside the same component, allow ONLY collinear road-continuation undershoots (dot >= 0.65 => within ~49° forward cone)
          const vx = tx - tip.x, vy = ty - tip.y;
          const vLen = Math.hypot(vx, vy) || 1;
          return ((vx / vLen) * dirX + (vy / vLen) * dirY) >= 0.65;
        };

        // 1) Prefer snapping directly to another endpoint within bridgeGapTol
        const nearTips = tipGrid.queryRadius(tip.x, tip.y, bridgeGapTol);
        let bestTip = null, bestTipD = Infinity;
        for (let c = 0; c < nearTips.length; c++) {
          const cand = nearTips[c].item;
          if (cand.polyIdx === tip.polyIdx) continue;
          if (!isAllowedTarget(cand.polyIdx, cand.x, cand.y, nearTips[c].dist)) continue;
          if (nearTips[c].dist < bestTipD) { bestTipD = nearTips[c].dist; bestTip = cand; }
        }

        // 2) Or project onto nearest interior of another pipe segment within bridgeGapTol
        const nearSegs = segGrid.queryRadius(tip.x, tip.y, bridgeGapTol + 15);
        let bestProj = null, bestProjD = Infinity;
        for (let c = 0; c < nearSegs.length; c++) {
          const sg = nearSegs[c].item;
          if (sg.polyIdx === tip.polyIdx) continue;
          const proj = pointOnSegment(tip.x, tip.y, sg.a.x, sg.a.y, sg.b.x, sg.b.y);
          if (proj.dist <= bridgeGapTol && proj.dist < bestProjD && isAllowedTarget(sg.polyIdx, proj.x, proj.y, proj.dist)) {
            bestProjD = proj.dist;
            bestProj = { sg, proj };
          }
        }

        const otherEnd = tip.end === 0 ? poly.pts[poly.pts.length - 1] : poly.pts[0];

        if (bestTip && (!bestProj || bestTipD <= bestProjD + 0.3)) {
          if (dist2D(bestTip, otherEnd) > snapTol) {
            tipExtensions.push({ poly, end: tip.end, pt: { x: bestTip.x, y: bestTip.y, z: bestTip.z } });
            ufUnion(tip.polyIdx, bestTip.polyIdx);
            gapsBridged++;
          }
        } else if (bestProj) {
          const px = bestProj.proj.x, py = bestProj.proj.y;
          const pz = (bestProj.sg.a.z || 0) + bestProj.proj.t * ((bestProj.sg.b.z || 0) - (bestProj.sg.a.z || 0));
          if (dist2D({ x: px, y: py }, otherEnd) > snapTol) {
            tipExtensions.push({ poly, end: tip.end, pt: { x: px, y: py, z: pz } });
            const segLen = dist2D(bestProj.sg.a, bestProj.sg.b);
            if (bestProj.proj.t * segLen > snapTol * 0.5 && (1 - bestProj.proj.t) * segLen > snapTol * 0.5) {
              if (!targetPipeSplits.has(bestProj.sg.polyIdx)) targetPipeSplits.set(bestProj.sg.polyIdx, []);
              targetPipeSplits.get(bestProj.sg.polyIdx).push({ segIdx: bestProj.sg.segIdx, t: bestProj.proj.t, x: px, y: py, z: pz });
            }
            ufUnion(tip.polyIdx, bestProj.sg.polyIdx);
            gapsBridged++;
          }
        }
      }

      // First apply T-splits cleanly on original untouched segment indices, then attach deferred tip extensions
      const extMap = new Map();
      tipExtensions.forEach((ex) => {
        let entry = extMap.get(ex.poly);
        if (!entry) { entry = { start: null, end: null }; extMap.set(ex.poly, entry); }
        if (ex.end === 0) entry.start = ex.pt;
        else entry.end = ex.pt;
      });

      const nextPolys = [];
      for (let i = 0; i < rawPolys.length; i++) {
        const poly = rawPolys[i];
        const splits = targetPipeSplits.get(i);
        const extInfo = extMap.get(poly);
        let pieces = [];
        if (!splits) {
          pieces.push({ layer: poly.layer, color: poly.color, pts: poly.pts.slice() });
        } else {
          splits.sort((u, v) => (u.segIdx - v.segIdx) || (u.t - v.t));
          let curPts = [poly.pts[0]];
          let spCursor = 0;
          for (let s = 0; s < poly.pts.length - 1; s++) {
            while (spCursor < splits.length && splits[spCursor].segIdx === s) {
              const sp = splits[spCursor++];
              if (dist2D(curPts[curPts.length - 1], sp) > snapTol * 0.4) {
                curPts.push({ x: sp.x, y: sp.y, z: sp.z });
                if (polylineLength(curPts) >= 0.05) pieces.push({ layer: poly.layer, color: poly.color, pts: curPts });
                curPts = [{ x: sp.x, y: sp.y, z: sp.z }];
              }
            }
            curPts.push(poly.pts[s + 1]);
          }
          if (curPts.length >= 2 && polylineLength(curPts) >= 0.05) {
            pieces.push({ layer: poly.layer, color: poly.color, pts: curPts });
          }
        }
        if (extInfo && pieces.length > 0) {
          if (extInfo.start) pieces[0].pts.unshift(extInfo.start);
          if (extInfo.end) pieces[pieces.length - 1].pts.push(extInfo.end);
        }
        for (let p = 0; p < pieces.length; p++) nextPolys.push(pieces[p]);
      }
      rawPolys = nextPolys;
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
      // Use coarser midpoint bucket (2*snapTol) so slightly offset double-traced duplicate pipes are cleanly collapsed!
      const dupCell = Math.max(snapTol * 2, 1.0);
      const edgeKey = `${pairKey}_${Math.round(mid.x / dupCell)}_${Math.round(mid.y / dupCell)}`;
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

    // Optional: Iteratively trim overshoot dangles (< dangleMaxLen stubs hanging off junctions)
    let danglesRemoved = 0;
    if (trimTinyDangles) {
      for (let pass = 0; pass < 3; pass++) {
        const deg = new Map();
        links.forEach((l) => {
          deg.set(l.from, (deg.get(l.from) || 0) + 1);
          deg.set(l.to, (deg.get(l.to) || 0) + 1);
        });
        let removedThisPass = 0;
        for (let i = links.length - 1; i >= 0; i--) {
          const l = links[i];
          const dF = deg.get(l.from) || 0;
          const dT = deg.get(l.to) || 0;
          // Trim tiny dead-end overshoot stubs (deg 1 on one side, deg >= 2 on other, length < dangleMaxLen)
          if (l.geomLength < dangleMaxLen && ((dF === 1 && dT >= 2) || (dT === 1 && dF >= 2))) {
            links.splice(i, 1);
            danglesRemoved++;
            removedThisPass++;
          }
        }
        if (removedThisPass === 0) break;
      }
    }

    // 5B-2. Graph-Topology Exploded CAD Symbol Cluster Pruner (runs BEFORE island bridging so pipes never bridge onto trees/poles/handpumps!)
    if (filterClosedBoxes && links.length >= 10) {
      const symAdj = new Map();
      const symNodeMap = new Map();
      nodes.forEach((n) => symNodeMap.set(n.id, n));
      links.forEach((l) => {
        if (!symAdj.has(l.from)) symAdj.set(l.from, []);
        if (!symAdj.has(l.to)) symAdj.set(l.to, []);
        symAdj.get(l.from).push({ to: l.to, link: l });
        symAdj.get(l.to).push({ to: l.from, link: l });
      });
      const symVis = new Set();
      const dropSymLinks = new Set();
      const maxSymDiag = 15 * unitScale;
      const maxSymAvgLen = 3.5 * unitScale;
      symAdj.forEach((_, startId) => {
        if (symVis.has(startId)) return;
        const cNodes = [];
        const cLinks = new Set();
        const q = [startId];
        let head = 0;
        symVis.add(startId);
        while (head < q.length) {
          const u = q[head++];
          const nd = symNodeMap.get(u);
          if (nd) cNodes.push(nd);
          const edges = symAdj.get(u) || [];
          for (let e = 0; e < edges.length; e++) {
            cLinks.add(edges[e].link);
            if (!symVis.has(edges[e].to)) { symVis.add(edges[e].to); q.push(edges[e].to); }
          }
        }
        if (cNodes.length <= 28 && cLinks.size > 0) {
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, sumL = 0;
          for (let i = 0; i < cNodes.length; i++) {
            const cn = cNodes[i];
            if (cn.x < x0) x0 = cn.x; if (cn.x > x1) x1 = cn.x;
            if (cn.y < y0) y0 = cn.y; if (cn.y > y1) y1 = cn.y;
          }
          cLinks.forEach((lk) => { sumL += lk.geomLength; });
          const diag = Math.hypot(x1 - x0, y1 - y0);
          const avgL = sumL / cLinks.size;
          const density = cLinks.size / Math.max(cNodes.length, 1);
          // Compact exploded icon/tree/valve/handpump/staircase cluster (tiny footprint + tiny strokes or high spiderweb density)
          if (diag <= maxSymDiag && (avgL <= maxSymAvgLen || density >= 1.45)) {
            cLinks.forEach((lk) => dropSymLinks.add(lk));
          }
        }
      });
      if (dropSymLinks.size > 0 && dropSymLinks.size < links.length) {
        for (let i = links.length - 1; i >= 0; i--) {
          if (dropSymLinks.has(links[i])) {
            links.splice(i, 1);
            symbolsFiltered++;
            boxesFiltered++;
          }
        }
      }
    }

    // 5C. Component-Only MST Gap & Island Auto-Bridging (Node-to-Node + T-Snap onto other-component pipe interiors!)
    //     Strictly connects DIFFERENT components in shortest-first Kruskal order — zero spurious loops or long chords!
    let islandsBridged = 0;
    if (bridgeComponentsDist > 0 && links.length > 0 && nodes.length <= 50000) {
      const parent = new Map();
      nodes.forEach((n) => parent.set(n.id, n.id));
      const find = (x) => {
        let r = x;
        while (parent.get(r) !== r) r = parent.get(r);
        let c = x;
        while (c !== r) { const nx = parent.get(c); parent.set(c, r); c = nx; }
        return r;
      };
      const union = (a, b) => {
        const ra = find(a), rb = find(b);
        if (ra === rb) return false;
        parent.set(rb, ra);
        return true;
      };
      links.forEach((l) => union(l.from, l.to));

      // Active nodes with degree > 0
      const activeSet = new Set();
      links.forEach((l) => { activeSet.add(l.from); activeSet.add(l.to); });
      const actNodes = nodes.filter((n) => activeSet.has(n.id));
      const bGrid = new SpatialGrid(Math.max(bridgeComponentsDist, 5));
      actNodes.forEach((n) => bGrid.insert(n.x, n.y, n));

      // Iteratively gather & bridge closest inter-component pairs (both node-to-node & T-snap onto pipe interior)
      for (let pass = 0; pass < 3; pass++) {
        // Index link segments for cross-component T-snap (catches dead-ends stopping short of a long main road!)
        const segCell = Math.max(bridgeComponentsDist, 8);
        const lSegGrid = new SpatialGrid(segCell);
        for (let li = 0; li < links.length; li++) {
          const lk = links[li];
          const pts = lk.pts;
          for (let s = 0; s < pts.length - 1; s++) {
            const a = pts[s], b = pts[s + 1];
            const sl = dist2D(a, b);
            const steps = Math.max(1, Math.min(20, Math.ceil(sl / segCell)));
            for (let k = 0; k <= steps; k++) {
              const f = k / steps;
              lSegGrid.insert(a.x + f * (b.x - a.x), a.y + f * (b.y - a.y), { linkIdx: li, segIdx: s, a, b });
            }
          }
        }

        const candBridges = [];
        for (let i = 0; i < actNodes.length; i++) {
          const u = actNodes[i];
          const ru = find(u.id);
          // 1) Nearest node in another component
          const hits = bGrid.queryRadius(u.x, u.y, bridgeComponentsDist);
          let bestNodeCand = null, bestNodeD = Infinity;
          for (let h = 0; h < hits.length; h++) {
            const v = hits[h].item;
            if (v.id === u.id || find(v.id) === ru) continue;
            if (hits[h].dist < bestNodeD) { bestNodeD = hits[h].dist; bestNodeCand = v; }
          }
          if (bestNodeCand && bestNodeD > 1e-4) {
            candBridges.push({ kind: 'node', u, v: bestNodeCand, dist: bestNodeD });
          }

          // 2) Nearest pipe interior in another component (T-snap)
          const sHits = lSegGrid.queryRadius(u.x, u.y, bridgeComponentsDist * 1.35);
          let bestTCand = null, bestTD = bestNodeD - 0.25; // Only beat node-to-node if genuinely closer!
          for (let h = 0; h < sHits.length; h++) {
            const sg = sHits[h].item;
            const lk = links[sg.linkIdx];
            if (!lk || find(lk.from) === ru) continue;
            const proj = pointOnSegment(u.x, u.y, sg.a.x, sg.a.y, sg.b.x, sg.b.y);
            const sl = dist2D(sg.a, sg.b);
            if (proj.dist <= bridgeComponentsDist && proj.dist < bestTD && proj.t * sl > 0.5 && (1 - proj.t) * sl > 0.5) {
              bestTD = proj.dist;
              bestTCand = { linkIdx: sg.linkIdx, segIdx: sg.segIdx, x: proj.x, y: proj.y, z: (sg.a.z || 0) + proj.t * ((sg.b.z || 0) - (sg.a.z || 0)) };
            }
          }
          if (bestTCand && bestTD > 1e-4) {
            candBridges.push({ kind: 'tsnap', u, target: bestTCand, dist: bestTD });
          }
        }

        if (candBridges.length === 0) break;
        candBridges.sort((a, b) => a.dist - b.dist);
        const splitLinkSet = new Set();
        let bridgedPass = 0;
        for (let i = 0; i < candBridges.length; i++) {
          const cb = candBridges[i];
          if (cb.kind === 'node') {
            if (union(cb.u.id, cb.v.id)) {
              const pts = [{ x: cb.u.x, y: cb.u.y, z: cb.u.z || 0 }, { x: cb.v.x, y: cb.v.y, z: cb.v.z || 0 }];
              links.push({
                id: `P${links.length + 1}`,
                label: '',
                type: 'pipe',
                from: cb.u.id,
                to: cb.v.id,
                layer: 'WL_BRIDGED',
                color: 256,
                pts,
                mid: polylineMidpoint(pts),
                geomLength: cb.dist,
                textLength: null,
                length: cb.dist,
                diameter: null,
                material: '',
                roughness: defaultRoughness,
                slope: '',
                status: 'open',
                _bridged: true
              });
              islandsBridged++;
              bridgedPass++;
            }
          } else if (cb.kind === 'tsnap') {
            const lk = links[cb.target.linkIdx];
            if (!lk || splitLinkSet.has(lk.id)) continue;
            if (find(cb.u.id) === find(lk.from)) continue;
            // Create new T-junction on lk, split lk into 2, and bridge u -> tNode
            const tId = `N${nodes.length + 1}`;
            const tNode = {
              id: tId, label: '', type: 'junction',
              x: cb.target.x, y: cb.target.y,
              z: Math.abs(cb.target.z) > 1e-4 ? cb.target.z : null,
              hasZ: Math.abs(cb.target.z) > 1e-4,
              gl: null, il: null, depth: null, glSource: 'none', degree: 0, demand: defaultDemand
            };
            nodes.push(tNode);
            actNodes.push(tNode);
            parent.set(tId, find(lk.from));
            bGrid.insert(tNode.x, tNode.y, tNode);
            union(cb.u.id, tId);
            splitLinkSet.add(lk.id);

            const tPt = { x: tNode.x, y: tNode.y, z: cb.target.z || 0 };
            const pts1 = lk.pts.slice(0, cb.target.segIdx + 1).concat([tPt]);
            const pts2 = [tPt].concat(lk.pts.slice(cb.target.segIdx + 1));
            const len1 = Math.max(0.5, polylineLength(pts1));
            const len2 = Math.max(0.5, polylineLength(pts2));
            const origTo = lk.to;
            lk.to = tId;
            lk.pts = pts1;
            lk.geomLength = len1;
            lk.length = len1;
            lk.mid = polylineMidpoint(pts1);

            links.push({
              id: `P${links.length + 1}`,
              label: lk.label ? `${lk.label}b` : '',
              type: 'pipe',
              from: tId,
              to: origTo,
              layer: lk.layer,
              color: lk.color,
              pts: pts2,
              mid: polylineMidpoint(pts2),
              geomLength: len2,
              textLength: null,
              length: len2,
              diameter: lk.diameter,
              material: lk.material,
              roughness: lk.roughness,
              slope: lk.slope,
              status: 'open'
            });

            const bPts = [{ x: cb.u.x, y: cb.u.y, z: cb.u.z || 0 }, tPt];
            links.push({
              id: `P${links.length + 1}`,
              label: '',
              type: 'pipe',
              from: cb.u.id,
              to: tId,
              layer: 'WL_BRIDGED',
              color: 256,
              pts: bPts,
              mid: polylineMidpoint(bPts),
              geomLength: cb.dist,
              textLength: null,
              length: cb.dist,
              diameter: lk.diameter,
              material: lk.material,
              roughness: lk.roughness || defaultRoughness,
              slope: '',
              status: 'open',
              _bridged: true
            });
            islandsBridged++;
            bridgedPass++;
          }
        }
        if (bridgedPass === 0) break;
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

    // Build segment-sampled spatial grid for fast pipe text/arrow matching (works on ANY pipe length, even 2-vertex 500m mains!)
    const linkGrid = new SpatialGrid(Math.max(textSearchRadius * 2, 10));
    const segSampleStep = Math.max(textSearchRadius * 1.2, 14);
    links.forEach((l) => {
      linkGrid.insert(l.mid.x, l.mid.y, l);
      const pts = l.pts;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        const steps = Math.max(1, Math.min(40, Math.ceil(segLen / segSampleStep)));
        for (let s = 0; s <= steps; s++) {
          const frac = s / steps;
          linkGrid.insert(a.x + (b.x - a.x) * frac, a.y + (b.y - a.y) * frac, l);
        }
      }
    });

    // 6. Match Node Blocks (RESERVOIR, OHT, TRIANGLE, MH, 3D Z) & FLOWARROW blocks
    const spotPoints = []; // { x, y, z } for IDW interpolation
    const srcPoints = extraBlockPoints.length > 0 ? parsed.raw.points.concat(extraBlockPoints) : parsed.raw.points;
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

      // Collect 3D survey POINT entities (NOT arbitrary INSERT CAD symbols whose Z can be random like 44m/273m!) for IDW elevation interpolation
      if (pt.kind === 'POINT' && Math.abs(sz) > 1e-4 && (levelLayers.has(pt.layer) || nodeLayers.has(pt.layer) || pipeLayers.has(pt.layer))) {
        spotPoints.push({ x: sx, y: sy, z: sz });
      }

      // Match node blocks (RESERVOIR / OHT / ELSR / TANK / MH / TRIANGLE) to nearest network node
      const layerLow = (pt.layer || '').toLowerCase();
      const isResBlk = /reservoir/i.test(blkLow) || (pt.kind === 'INSERT' && /^(reservoir|wtp|cwr|sump|ips|headwork|source)/i.test(layerLow));
      const isTankBlk = /(oht|elsr|esr|ohsr|tank)/i.test(blkLow) || (pt.kind === 'INSERT' && /^(oht|elsr|esr|ohsr|tank)/i.test(layerLow));
      const isSrcSymbol = isResBlk || isTankBlk;

      if (isSrcSymbol || nodeLayers.has(pt.layer) || /(two_concentric|filled_circle|triangle)/i.test(blkLow)) {
        const searchR = isSrcSymbol ? Math.max(snapTol * 4, 40) : Math.max(snapTol * 3, 2.5);
        const hit = finalNodeGrid.nearest(sx, sy, searchR);
        if (hit) {
          const nd = hit.item;
          if (isResBlk) nd.type = 'reservoir';
          else if (isTankBlk) nd.type = 'tank';
          if (!isSrcSymbol && pt.kind !== 'INSERT' && Math.abs(sz) > 1e-4 && !nd.hasZ) {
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
    const clutterTextLayerRe = /^(house ?holds?|freme|frame|title|legend|north|tbm|road text|sheet text|building|school|temple|mosque|tree)$/i;
    const srcTexts = extraBlockTexts.length > 0 ? parsed.raw.texts.concat(extraBlockTexts) : parsed.raw.texts;

    const nodeAnchors = [];
    const nodeAttrs = [];
    const pipeAnchors = [];
    const pipeAttrs = [];
    const candSpotPoints = [];

    for (let i = 0; i < srcTexts.length; i++) {
      const tx = srcTexts[i];
      if (!scanAllTextLayers) {
        if (allowedTextLayers.size > 0 && !allowedTextLayers.has(tx.layer) && tx.layer !== '0') continue;
      } else {
        if (clutterTextLayerRe.test(tx.layer || '') && !allowedTextLayers.has(tx.layer)) continue;
      }

      const sx = tx.x * unitScale;
      const sy = tx.y * unitScale;
      const rot = tx.rotation || 0;

      const subLines = tx.text.split(/\n|\|/).map((s) => s.trim()).filter(Boolean);
      for (let sIdx = 0; sIdx < subLines.length; sIdx++) {
        const parsedTok = classifyTextLine(subLines[sIdx], tx.layer);
        if (!parsedTok) continue;

        if (parsedTok.kind === 'spotLevel') {
          if (/(jn_?elev|junction_?elev|node_?elev|^elev|^elevation$|^gl$)/i.test(tx.layer || '')) {
            // Direct junction-elevation layer (e.g. Jn_Elevation): assign directly to nearest node (falls back to spotPoints if far!)
            nodeAttrs.push({ x: sx, y: sy, layer: tx.layer, rot, kind: 'gl', value: parsedTok.value, used: false });
          } else {
            spotPoints.push({ x: sx, y: sy, z: parsedTok.value });
          }
        } else if (parsedTok.kind === 'candSpotLevel') {
          candSpotPoints.push({ x: sx, y: sy, z: parsedTok.value });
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
      const seenLinks = new Set();
      let bestL = null;
      let bestScore = Infinity;
      for (let h = 0; h < hits.length; h++) {
        const l = hits[h].item;
        if (seenLinks.has(l)) continue;
        seenLinks.add(l);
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

    // 7C. Fallback Diameter & Material Recovery from Layer Names (e.g., PIPE152 -> 150mm, 110_HDPE -> 110mm HDPE)
    let layerDiaMatched = 0;
    const layerDiaCache = new Map();
    links.forEach((l) => {
      if (l.diameter !== null) return;
      let inf = layerDiaCache.get(l.layer);
      if (inf === undefined) {
        inf = inferDiaFromLayerName(l.layer);
        layerDiaCache.set(l.layer, inf);
      }
      if (inf) {
        l.diameter = inf.diameter;
        if (inf.material && !l.material) l.material = inf.material;
        if (inf.roughness) l.roughness = inf.roughness;
        l._diaFromLayer = true;
        layerDiaMatched++;
      }
    });

    // 7C-2. Propagate Diameter to T-Split / Short Unlabeled Stubs from Same-Layer Connected Neighbors
    // (When T-junction splitting cuts one labeled pipe into 2-3 pieces, unlabeled pieces inherit their neighbor's real dia instead of a wrong 150mm default!)
    const nodeIncLinks = new Map();
    links.forEach((l) => {
      if (!nodeIncLinks.has(l.from)) nodeIncLinks.set(l.from, []);
      if (!nodeIncLinks.has(l.to)) nodeIncLinks.set(l.to, []);
      nodeIncLinks.get(l.from).push(l);
      nodeIncLinks.get(l.to).push(l);
    });
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        if (l.diameter !== null) continue;
        const inc = (nodeIncLinks.get(l.from) || []).concat(nodeIncLinks.get(l.to) || []);
        const sameLayerMatched = inc.filter((nb) => nb !== l && nb.diameter !== null && nb.layer === l.layer);
        if (sameLayerMatched.length === 0) continue;
        // Prefer exact same diameter if both ends agree, else conservative minimum neighbor diameter (prevents upsizing a side branch into a trunk)
        sameLayerMatched.sort((a, b) => a.diameter - b.diameter);
        const pick = sameLayerMatched[0];
        l.diameter = pick.diameter;
        if (pick.material && !l.material) l.material = pick.material;
        if (pick.roughness) l.roughness = pick.roughness;
        l._diaInherited = true;
        changed = true;
      }
      if (!changed) break;
    }

    // 7D. Optional Degree-2 Exploded Line-Fragment Merging (collapses shattered line-soup into clean continuous pipes!)
    let fragmentsMerged = 0;
    if (mergeLineFragments && links.length >= 2) {
      const incLinks = new Map();
      activeNodes.forEach((n) => incLinks.set(n.id, new Set()));
      links.forEach((l) => {
        if (incLinks.has(l.from)) incLinks.get(l.from).add(l);
        if (incLinks.has(l.to)) incLinks.get(l.to).add(l);
      });

      const removedLinks = new Set();
      const removedNodes = new Set();

      for (let i = 0; i < activeNodes.length; i++) {
        const nd = activeNodes[i];
        if (removedNodes.has(nd.id)) continue;
        // Preserve any true manhole, reservoir, tank, labeled node, or surveyed GL/IL point!
        if (nd.type !== 'junction' || nd.label || nd.gl !== null || nd.il !== null) continue;
        const inc = incLinks.get(nd.id);
        if (!inc || inc.size !== 2) continue;

        const pair = Array.from(inc);
        const l1 = pair[0], l2 = pair[1];
        if (removedLinks.has(l1) || removedLinks.has(l2) || l1 === l2) continue;
        // Only merge compatible segments (same diameter & same layer/material)
        if ((l1.diameter || 0) !== (l2.diameter || 0)) continue;
        if ((l1.material || '') !== (l2.material || '')) continue;
        if (l1.layer !== l2.layer && !l1._bridged && !l2._bridged) continue;

        const other1 = l1.from === nd.id ? l1.to : l1.from;
        const other2 = l2.from === nd.id ? l2.to : l2.from;
        if (other1 === other2) continue; // Don't collapse a 2-edge loop into a self-loop

        // Orient l1 so it ends at nd, and l2 so it starts at nd
        const pts1 = l1.to === nd.id ? l1.pts.slice() : l1.pts.slice().reverse();
        const pts2 = l2.from === nd.id ? l2.pts.slice() : l2.pts.slice().reverse();
        const mergedPts = pts1.concat(pts2.slice(1));

        l1.from = other1;
        l1.to = other2;
        l1.pts = mergedPts;
        l1.geomLength = polylineLength(mergedPts);
        l1.mid = polylineMidpoint(mergedPts);
        if (l1.textLength !== null && l2.textLength !== null) l1.textLength = +(l1.textLength + l2.textLength).toFixed(2);
        else l1.textLength = null;
        if (!l1.label && l2.label) l1.label = l2.label;

        incLinks.get(other2).delete(l2);
        incLinks.get(other2).add(l1);
        incLinks.get(nd.id).clear();
        removedLinks.add(l2);
        removedNodes.add(nd.id);
        fragmentsMerged++;
      }

      if (removedLinks.size > 0) {
        for (let i = links.length - 1; i >= 0; i--) {
          if (removedLinks.has(links[i])) links.splice(i, 1);
        }
        for (let i = activeNodes.length - 1; i >= 0; i--) {
          if (removedNodes.has(activeNodes[i].id)) activeNodes.splice(i, 1);
        }
        // Refresh degrees & nodeById
        nodeById.clear();
        activeNodes.forEach((n) => { n.degree = 0; nodeById.set(n.id, n); });
        links.forEach((l) => {
          const a = nodeById.get(l.from), b = nodeById.get(l.to);
          if (a) a.degree++;
          if (b) b.degree++;
        });
      }
    }

    // 8. Promote tight single-layer decimal RL clusters & run Outlier-Proof Elevation Sanitizer
    let candSpotRecovered = 0;
    if (candSpotPoints.length >= 10) {
      const cVals = candSpotPoints.map((p) => p.z).sort((a, b) => a - b);
      const cQ1 = cVals[Math.floor(cVals.length * 0.25)];
      const cQ3 = cVals[Math.floor(cVals.length * 0.75)];
      const cIqr = cQ3 - cQ1;
      // Topographic RL cluster check: tight spread (IQR <= 25m) and realistic elevation range
      if (cIqr <= 25 && cQ1 >= 5) {
        const cSpread = Math.max(cIqr, 6.0);
        const cLo = cQ1 - 2.5 * cSpread;
        const cHi = cQ3 + 2.5 * cSpread;
        for (let i = 0; i < candSpotPoints.length; i++) {
          const cp = candSpotPoints[i];
          if (cp.z >= cLo && cp.z <= cHi) {
            spotPoints.push(cp);
            candSpotRecovered++;
          }
        }
      }
    }

    // Outlier-Proof Elevation Sanitizer:
    // Rejects CAD near-zero 3D-Z drift (e.g. 0.003m, 0.007m, -0.52m when town GL is ~75m) and extreme spikes/sinkholes (e.g. 423.9m or stray title-block G.L=100.00)
    let glOutliersRejected = 0;
    const refPool = [];
    for (let i = 0; i < activeNodes.length; i++) {
      if (activeNodes[i].gl !== null && Number.isFinite(activeNodes[i].gl)) refPool.push(activeNodes[i].gl);
    }
    for (let i = 0; i < spotPoints.length; i++) {
      if (Number.isFinite(spotPoints[i].z) && Math.abs(spotPoints[i].z) >= 1.0) refPool.push(spotPoints[i].z);
    }
    if (refPool.length < 10) {
      for (let i = 0; i < activeNodes.length; i++) {
        const n = activeNodes[i];
        if (n.hasZ && n.z !== null && Math.abs(n.z) >= 1.0) refPool.push(n.z);
      }
    }
    let hasElevFence = false;
    let elevLo = -Infinity, elevHi = Infinity, glTxtLo = -Infinity, glTxtHi = Infinity, elevMed = 0, rejectNearZeroZ = false;
    if (refPool.length >= 10) {
      refPool.sort((a, b) => a - b);
      const q1 = refPool[Math.floor(refPool.length * 0.25)];
      const med = refPool[Math.floor(refPool.length * 0.50)];
      const q3 = refPool[Math.floor(refPool.length * 0.75)];
      const iqr = Math.max(0, q3 - q1);
      const spread = Math.max(iqr, 8.0);
      elevLo = q1 - 3.0 * spread;
      elevHi = q3 + 3.0 * spread;
      const txtSpread = Math.max(iqr, 10.0);
      glTxtLo = q1 - 4.0 * txtSpread;
      glTxtHi = q3 + 4.0 * txtSpread;
      elevMed = med;
      rejectNearZeroZ = Math.abs(med) > 5.0;
      hasElevFence = true;
    }

    const cleanSpotPoints = [];
    for (let i = 0; i < spotPoints.length; i++) {
      const sp = spotPoints[i];
      if (!Number.isFinite(sp.z)) continue;
      if (hasElevFence && ((rejectNearZeroZ && Math.abs(sp.z) < 1.0) || sp.z < elevLo || sp.z > elevHi)) {
        glOutliersRejected++;
        continue;
      }
      cleanSpotPoints.push(sp);
    }
    spotPoints.length = 0;
    for (let i = 0; i < cleanSpotPoints.length; i++) spotPoints.push(cleanSpotPoints[i]);

    // Precompute raw IDW spot-level estimates and preserve raw CAD observations for interactive Finalize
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

    const rawTextGlCountPre = activeNodes.reduce((acc, n) => acc + (n.gl !== null ? 1 : 0), 0);

    activeNodes.forEach((nd, idx) => {
      if (!nd.label) {
        nd.label = nd.type === 'reservoir' ? `R-${idx + 1}` : nd.type === 'tank' ? `T-${idx + 1}` : `J-${idx + 1}`;
        labelAutoCount++;
      }

      // Sanitize raw GL & raw 3D Z against outlier fence (also catches stray title-block example 'G.L=100.00' when spot levels define real terrain!)
      let rawGlVal = nd.gl;
      if (rawGlVal !== null && hasElevFence) {
        const isLegendPlaceholder = rawTextGlCountPre < 5 && spotPoints.length >= 10 && Math.abs(rawGlVal - elevMed) > 12;
        if (isLegendPlaceholder || (rawTextGlCountPre >= 20 && ((rejectNearZeroZ && Math.abs(rawGlVal) < 1.0) || rawGlVal < glTxtLo || rawGlVal > glTxtHi))) {
          rawGlVal = null;
          glOutliersRejected++;
        }
      }
      let rawZVal = nd.hasZ && nd.z !== null ? Number(nd.z.toFixed(3)) : null;
      if (rawZVal !== null && hasElevFence) {
        if ((rejectNearZeroZ && Math.abs(rawZVal) < 1.0) || rawZVal < elevLo || rawZVal > elevHi) {
          rawZVal = null;
          glOutliersRejected++;
        }
      }

      // Snapshot raw CAD observations before any interpolation/fallback
      nd._rawGl = rawGlVal;
      nd._rawGlSrc = rawGlVal !== null ? nd.glSource : null;
      nd._rawZ = rawZVal;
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

    // Smart default elevation = median of known elevations in this drawing (prefer spotPoints if direct GLs are < 5)
    let smartDefaultGl = defaultElevation;
    if (knownGlValues.length >= 5 || (knownGlValues.length > 0 && spotPoints.length < 5)) {
      knownGlValues.sort((a, b) => a - b);
      smartDefaultGl = Number(knownGlValues[Math.floor(knownGlValues.length / 2)].toFixed(2));
    } else if (spotPoints.length > 0) {
      const sz = spotPoints.map((p) => p.z).sort((a, b) => a - b);
      smartDefaultGl = Number(sz[Math.floor(sz.length / 2)].toFixed(2));
    }

    // Detect consistent non-1:1 PDF/Paper drawing scale from matched pipe length texts (e.g., 1:3.85 PDFIMPORT!)
    let detectedScale = null;
    const scaleRatios = [];
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.textLength !== null && l.textLength >= 3 && l.geomLength >= 1.5) {
        const r = l.textLength / l.geomLength;
        if (r > 0.05 && r < 50) scaleRatios.push(r);
      }
    }
    if (scaleRatios.length >= 15) {
      scaleRatios.sort((a, b) => a - b);
      const rP25 = scaleRatios[Math.floor(scaleRatios.length * 0.25)];
      const rMed = scaleRatios[Math.floor(scaleRatios.length * 0.50)];
      const rP75 = scaleRatios[Math.floor(scaleRatios.length * 0.75)];
      if (rP75 / Math.max(rP25, 1e-4) <= 1.35 && (rMed >= 1.6 || rMed <= 0.6)) {
        detectedScale = {
          factor: Number((unitScale * rMed).toFixed(3)),
          ratio: Number(rMed.toFixed(2)),
          samples: scaleRatios.length
        };
      }
    }

    // Snapshot raw Link observations & finalize lengths
    let diaMatched = 0, lenTextMatched = 0, totalLengthM = 0, slopeMatched = 0, materialMatched = 0;
    const expLenRatio = detectedScale ? detectedScale.ratio : 1.0;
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
        const ratio = l.textLength / Math.max(l.geomLength * expLenRatio, 0.1);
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

    // O(N) inter-component gap audit (up to 50m) so Step 2 can recommend exact 1-click safe gap bridging!
    const nearGapSummary = { count: 0, minM: 0, maxM: 0, suggestedBridgeM: 0 };
    if (components.length > 1 && activeNodes.length <= 50000) {
      const gapMaxM = 50;
      const gGrid = new SpatialGrid(gapMaxM);
      for (let i = 0; i < activeNodes.length; i++) gGrid.insert(activeNodes[i].x, activeNodes[i].y, activeNodes[i]);
      const pairBest = new Map();
      for (let i = 0; i < activeNodes.length; i++) {
        const u = activeNodes[i];
        const cu = u.component;
        const hits = gGrid.queryRadius(u.x, u.y, gapMaxM);
        for (let h = 0; h < hits.length; h++) {
          const v = hits[h].item;
          if (v.component <= cu) continue;
          const pk = `${cu}|${v.component}`;
          const prev = pairBest.get(pk);
          if (prev === undefined || hits[h].dist < prev) pairBest.set(pk, hits[h].dist);
        }
      }
      if (pairBest.size > 0) {
        const dists = Array.from(pairBest.values()).sort((a, b) => a - b);
        const p90 = dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.9))];
        nearGapSummary.count = dists.length;
        nearGapSummary.minM = Number(dists[0].toFixed(1));
        nearGapSummary.maxM = Number(dists[dists.length - 1].toFixed(1));
        nearGapSummary.suggestedBridgeM = Math.min(50, Math.max(5, Math.ceil(p90 + 2)));
      }
    }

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
    // Only auto-drop extra components when they are tiny stray legend/title scraps (< 12 pipes & < 4% of network);
    // NEVER silently drop a real disconnected mohalla / street cluster!
    const secondCompLinks = components.length > 1 ? (components[1].linkCount || 0) : 0;
    const recommended = {
      usePipeInterp: true,
      useIdw: spotPoints.length > 0,
      useIlFallback: ilRawCount > 0,
      fillDefaultGl: true,
      defaultGlValue: smartDefaultGl,
      fillDefaultDia: true,
      defaultDiaValue: defaultDia,
      defaultMaterialMode: 'auto', // 'auto' (<=200mm HDPE, >200mm DI) | 'DI' | 'HDPE' | 'PVC' | 'uPVC' | 'CI' | 'GI' | 'MS' | 'RCC' | 'SW'
      keepLargestComp: components.length > 1 && components[0].linkCount >= links.length * 0.96 && secondCompLinks < 12,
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
        splinesParsed,
        blocksExploded,
        boxesFiltered,
        symbolsFiltered,
        detectedScale,
        gapsBridged,
        islandsBridged,
        fragmentsMerged,
        layerDiaMatched,
        glOutliersRejected,
        candSpotRecovered,
        nearGapSummary,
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

    // 2. Real per-node CAD IL / IL+Depth levels FIRST (must precede pipe interpolation so 1-2 stray GL texts never wipe out thousands of measured IL nodes, and missing T-junctions interpolate cleanly from measured IL neighbors!)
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

    // 3. Pipe-path harmonic interpolation for remaining unknown nodes (>=2 seeds per component)
    if (cfg.usePipeInterp) {
      runPipePathInterpolation(true);
    }

    // 4. IDW Spot-Level Interpolation
    if (cfg.useIdw) {
      nodes.forEach((nd) => {
        if (nd.gl === null && nd._rawIdw !== null) {
          nd.gl = nd._rawIdw;
          nd.glSource = 'idw';
        }
      });
    }

    // 5. Second Pipe-Path pass (bridges any remaining connected nodes where >=1 neighbor now has GL)
    if (cfg.usePipeInterp) {
      runPipePathInterpolation(false);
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
      splinesParsed: meta.splinesParsed || 0,
      blocksExploded: meta.blocksExploded || 0,
      boxesFiltered: meta.boxesFiltered || 0,
      gapsBridged: meta.gapsBridged || 0,
      islandsBridged: meta.islandsBridged || 0,
      fragmentsMerged: meta.fragmentsMerged || 0,
      layerDiaMatched: meta.layerDiaMatched || 0,
      glOutliersRejected: meta.glOutliersRejected || 0,
      candSpotRecovered: meta.candSpotRecovered || 0,
      glFromText: glFromText + glFromIl,
      glFromDirectText: glFromText,
      glFromZ,
      glFromPipeInterp,
      glFromIdw,
      glFromIl,
      glFromDefault,
      glMissing,
      ilCount: meta.ilRawCount,
      isIlOnly: glFromIl > 0 && (glFromText + glFromZ + glFromIdw) < nodes.length * 0.15,
      diaMatched: meta.diaMatched,
      materialMatched: meta.materialMatched,
      slopeMatched: meta.slopeMatched,
      lenTextMatched: meta.lenTextMatched,
      labelAutoCount: meta.labelAutoCount
    };

    // Compute Network Health Score (0-100): connectivity (40) + GL coverage (30) + Dia coverage (20) + Source (10)
    const mainCompFrac = extracted.components.length > 0
      ? extracted.components[0].linkCount / Math.max(links.length, 1)
      : 0;
    const resolvedGlFrac = (nodes.length - (glFromDefault + glMissing)) / Math.max(nodes.length, 1);
    const diaFrac = meta.diaMatched / Math.max(links.length, 1);
    const hasSrcScore = (meta.rawSourcesCount > 0 || cfg.autoAssignSource) ? 10 : 0;
    const healthScore = Math.round(mainCompFrac * 40 + resolvedGlFrac * 30 + diaFrac * 20 + hasSrcScore);
    extracted.stats.healthScore = Math.max(0, Math.min(100, healthScore));

    // Build structured 3-part Audit Report: Found / Missing / Recommended Fixes
    extracted.audit = {
      healthScore: extracted.stats.healthScore,
      isIlOnly: extracted.stats.isIlOnly,
      glOutliersRejected: meta.glOutliersRejected || 0,
      candSpotRecovered: meta.candSpotRecovered || 0,
      symbolsFiltered: meta.symbolsFiltered || 0,
      detectedScale: meta.detectedScale || null,
      nearGapSummary: meta.nearGapSummary || { count: 0, minM: 0, maxM: 0, suggestedBridgeM: 0 },
      found: {
        nodes: nodes.length,
        links: links.length,
        lengthKm: Number((meta.totalLengthM / 1000).toFixed(2)),
        directGl: meta.directGlCount,
        zElev: meta.directZCount,
        spotLevels: meta.spotPointsCount,
        candSpotRecovered: meta.candSpotRecovered || 0,
        glOutliersRejected: meta.glOutliersRejected || 0,
        il: meta.ilRawCount,
        dia: meta.diaMatched,
        layerDia: meta.layerDiaMatched || 0,
        material: meta.materialMatched,
        lenText: meta.lenTextMatched,
        slope: meta.slopeMatched,
        sources: meta.rawSourcesCount,
        tSplits: meta.tJunctionSplits,
        xSplits: meta.xCrossingSplits || 0,
        welds: meta.weldedCount,
        splines: meta.splinesParsed || 0,
        blocksExploded: meta.blocksExploded || 0,
        boxesFiltered: meta.boxesFiltered || 0,
        gapsBridged: meta.gapsBridged || 0,
        islandsBridged: meta.islandsBridged || 0,
        fragmentsMerged: meta.fragmentsMerged || 0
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
    if (extracted.stats.isIlOnly) {
      qaWarnings.push(`IL-only sewer drawing detected (${glFromIl} IL nodes, ${glFromText} GL nodes) — for Water Supply mode, import road Spot-Level CSV in Tab ②.`);
    }
    if ((meta.glOutliersRejected || 0) > 0) {
      qaWarnings.push(`Sanitized ${meta.glOutliersRejected} bogus near-zero 3D-Z / extreme elevation outlier(s).`);
    }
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
      // Pick highest-elevation node INSIDE the largest connected component (#1), preferring street junctions (degree >= 2)
      const mainPool = compFilter > 0 ? selNodes : selNodes.filter((n) => n.component === 1);
      const pool = mainPool.length > 0 ? mainPool : selNodes;
      const junctionPool = pool.filter((n) => (n.degree || 0) >= 2);
      const candPool = junctionPool.length > 0 ? junctionPool : pool;
      let maxGl = -Infinity;
      candPool.forEach((n) => {
        if ((n.gl ?? -Infinity) > maxGl) { maxGl = n.gl ?? -Infinity; highestNodeId = n.id; }
      });
      if (!highestNodeId) highestNodeId = pool[0].id;
    }

    const wlNodes = selNodes.map((n) => {
      let type = n.type;
      const isAutoSrc = n.id === highestNodeId;
      if (isAutoSrc) type = 'reservoir';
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
        base.groundGl = Number(effGl.toFixed(2));
        base.head = Number((effGl + 22).toFixed(2));
        if (isAutoSrc) base.isAutoSource = true;
      } else if (type === 'tank') {
        // Overhead tank staging height (+15m above GL)
        base.groundGl = Number(effGl.toFixed(2));
        base.stagingM = 15;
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
      coordTransform: { minX, maxX, minY, maxY, scale, offsetX: 120, offsetY: 120 },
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
    inferDiaFromLayerName,
    aciToHex,
    cleanDxfText
  };
});
