/**
 * WaterLite v3.0 — AutoCAD DXF Binary/ASCII Lexer, Geometry Tessellator & Layer Role Classifier
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.DxfReader = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Standard AutoCAD ACI Color Palette (light UI chips) + Dark Model-Space Palette
  const ACI_COLORS = {
    1: '#ef4444', 2: '#eab308', 3: '#22c55e', 4: '#06b6d4',
    5: '#3b82f6', 6: '#d946ef', 7: '#1e293b', 8: '#64748b',
    9: '#94a3b8', 30: '#f97316', 40: '#f59e0b', 82: '#16a34a',
    92: '#15803d', 128: '#0d9488', 142: '#0284c7', 178: '#6366f1',
    230: '#ec4899', 254: '#334155', 256: '#475569'
  };

  const ACI_DARK_COLORS = {
    1: '#ff3b30', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff',
    5: '#4d8dff', 6: '#ff00ff', 7: '#ffffff', 8: '#808080',
    9: '#c0c0c0', 30: '#ff8c00', 40: '#ffc400', 82: '#4ade80',
    92: '#22c55e', 128: '#2dd4bf', 142: '#38bdf8', 178: '#818cf8',
    230: '#f472b6', 254: '#d4d4d4', 256: '#ffffff'
  };

  function aciToDarkHex(aci) {
    const k = Math.abs(Number(aci) || 7);
    if (ACI_DARK_COLORS[k]) return ACI_DARK_COLORS[k];
    const hue = (k * 37) % 360;
    return `hsl(${hue}, 82%, 62%)`;
  }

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
    const dxfFills = []; // { layer, color, ptsList: [[{x,y}, ...]] }
    const blocks = new Map(); // blockName -> { baseX, baseY, baseZ, lines: [], points: [], texts: [], fills: [] }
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
    let x3 = 0, y3 = 0;
    let x4 = 0, y4 = 0;
    let hasX2 = false;
    let hasX3 = false;
    let hasX4 = false;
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
        return { isBlock: true, lines: curBlock.lines, points: curBlock.points, texts: curBlock.texts, fills: curBlock.fills };
      }
      return { isBlock: false, lines, points, texts, fills: dxfFills };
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
      } else if (et === 'SOLID' && hasX2 && hasX3) {
        // DXF SOLID stores corners 0, 1, 2, 3 in bowtie order (perimeter is 0 -> 1 -> 3 -> 2)
        const p0 = { x: x1, y: y1 };
        const p1 = { x: x2, y: y2 };
        const p2 = { x: x3, y: y3 };
        const p3 = hasX4 ? { x: x4, y: y4 } : p2;
        const isQuad = hasX4 && (Math.abs(p3.x - p2.x) > 1e-6 || Math.abs(p3.y - p2.y) > 1e-6);
        const poly = isQuad ? [p0, p1, p3, p2] : [p0, p1, p2];
        if (st) recordColor(st, color);
        tgt.fills.push({ layer, color, ptsList: [poly] });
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
      x3 = 0; y3 = 0;
      x4 = 0; y4 = 0;
      hasX2 = false;
      hasX3 = false;
      hasX4 = false;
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
            curBlock = { name: '', baseX: 0, baseY: 0, baseZ: 0, lines: [], points: [], texts: [], fills: [] };
            curBlockSkip = false;
            resetEntity('BLOCK_HDR');
            continue;
          }
          if (v === 'ENDBLK') {
            flushEntity();
            if (curBlock && curBlock.name && !curBlockSkip && (curBlock.lines.length > 0 || curBlock.texts.length > 0 || curBlock.points.length > 0 || curBlock.fills.length > 0)) {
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
      } else if (code === '12') { x3 = parseFloat(valStr) || 0; hasX3 = true; }
      else if (code === '22') { y3 = parseFloat(valStr) || 0; hasX3 = true; }
      else if (code === '13') { x4 = parseFloat(valStr) || 0; hasX4 = true; }
      else if (code === '23') { y4 = parseFloat(valStr) || 0; hasX4 = true; }
    }

    // Auto-explode Macro / Sub-Drawing INSERT blocks (e.g. AutoCAD "Paste as Block" A$C... or XREF Zone blocks)
    // right into their real inner CAD layers so DXF Studio exposes PIPE, Pipe_Dia, Jn_Elevation, Junction, etc.!
    // Tiny CAD symbol blocks (JUNCTIONS, FLOWARROW, valves, trees, poles, manholes) are NEVER exploded here.
    let macroBlocksExploded = 0;
    if (blocks.size > 0 && points.length > 0) {
      const macroCache = new Map();
      const isMacroBlock = (bName) => {
        if (!bName) return false;
        if (macroCache.has(bName)) return macroCache.get(bName);
        const bDef = blocks.get(bName);
        if (!bDef) { macroCache.set(bName, false); return false; }
        const bLow = bName.toLowerCase();
        if (/(flowarrow|arrow|north|tree|well|pole|lamp|valve|meter|hydrant|junction|manhole|circle|triangle|dot|tick|temple|mosque|school|tbm|cul)/i.test(bLow)) {
          macroCache.set(bName, false);
          return false;
        }
        const innerLayers = new Set();
        for (let k = 0; k < bDef.lines.length; k++) if (bDef.lines[k].layer && bDef.lines[k].layer !== '0') innerLayers.add(bDef.lines[k].layer);
        for (let k = 0; k < bDef.texts.length; k++) if (bDef.texts[k].layer && bDef.texts[k].layer !== '0') innerLayers.add(bDef.texts[k].layer);
        const isMacro = bDef.lines.length >= 25 || (bDef.lines.length + bDef.texts.length) >= 50 || innerLayers.size >= 3;
        macroCache.set(bName, isMacro);
        return isMacro;
      };

      const MAX_MACRO_LINES = 120000;
      const MAX_MACRO_TEXTS = 150000;
      const MAX_MACRO_POINTS = 150000;
      const explodedPoints = [];
      const expandMacroInsert = (ins, depth) => {
        if (depth > 3 || lines.length >= MAX_MACRO_LINES) return false;
        const bDef = blocks.get(ins.block);
        if (!bDef) return false;
        const rad = ((ins.rotation || 0) * Math.PI) / 180;
        const cosR = Math.cos(rad), sinR = Math.sin(rad);
        const sX = ins.sx || 1, sY = ins.sy || 1, sZ = ins.sz || 1;
        const bx = bDef.baseX || 0, by = bDef.baseY || 0, bz = bDef.baseZ || 0;
        const xform = (pt) => {
          const lx = ((pt.x || 0) - bx) * sX;
          const ly = ((pt.y || 0) - by) * sY;
          const lz = ((pt.z || 0) - bz) * sZ;
          return {
            x: ins.x + lx * cosR - ly * sinR,
            y: ins.y + lx * sinR + ly * cosR,
            z: (ins.z || 0) + lz
          };
        };

        for (let k = 0; k < bDef.lines.length && lines.length < MAX_MACRO_LINES; k++) {
          const bl = bDef.lines[k];
          const effLayer = (bl.layer && bl.layer !== '0') ? bl.layer : ins.layer;
          const effColor = (bl.color && bl.color !== 0 && bl.color !== 256) ? bl.color : ins.color;
          const wPts = bl.pts.map(xform);
          const st = getLayerStat(effLayer);
          st.lines++;
          recordColor(st, effColor);
          if (wPts.some((p) => Math.abs(p.z) > 1e-4)) st.nonzeroZ++;
          lines.push({ layer: effLayer, color: effColor, isClosed: Boolean(bl.isClosed), fromSpline: Boolean(bl.fromSpline), pts: wPts });
        }

        for (let k = 0; k < bDef.texts.length && texts.length < MAX_MACRO_TEXTS; k++) {
          const bt = bDef.texts[k];
          const effLayer = (bt.layer && bt.layer !== '0') ? bt.layer : ins.layer;
          const effColor = (bt.color && bt.color !== 0 && bt.color !== 256) ? bt.color : ins.color;
          const wp = xform(bt);
          const st = getLayerStat(effLayer);
          st.texts++;
          recordColor(st, effColor);
          if (Math.abs(wp.z) > 1e-4) st.nonzeroZ++;
          if (bt.text && st.sampleTexts.length < 8 && !st.sampleTexts.includes(bt.text)) {
            st.sampleTexts.push(bt.text.replace(/\n/g, ' | ').slice(0, 65));
          }
          texts.push({ layer: effLayer, color: effColor, x: wp.x, y: wp.y, z: wp.z, text: bt.text, height: (bt.height || 0) * Math.abs(sY), rotation: (bt.rotation || 0) + (ins.rotation || 0) });
        }

        for (let k = 0; k < bDef.points.length && explodedPoints.length < MAX_MACRO_POINTS; k++) {
          const bp = bDef.points[k];
          const effLayer = (bp.layer && bp.layer !== '0') ? bp.layer : ins.layer;
          const effColor = (bp.color && bp.color !== 0 && bp.color !== 256) ? bp.color : ins.color;
          const wp = xform(bp);
          if (bp.kind === 'INSERT' && isMacroBlock(bp.block)) {
            expandMacroInsert(Object.assign({}, bp, {
              layer: effLayer, color: effColor,
              x: wp.x, y: wp.y, z: wp.z,
              sx: (bp.sx || 1) * sX, sy: (bp.sy || 1) * sY, sz: (bp.sz || 1) * sZ,
              rotation: (bp.rotation || 0) + (ins.rotation || 0)
            }), depth + 1);
          } else {
            const st = getLayerStat(effLayer);
            if (bp.kind === 'INSERT') {
              st.blocks++;
              if (bp.block && st.sampleBlocks.size < 6) st.sampleBlocks.add(bp.block);
            } else {
              st.points++;
            }
            recordColor(st, effColor);
            if (Math.abs(wp.z) > 1e-4) st.nonzeroZ++;
            explodedPoints.push(Object.assign({}, bp, {
              layer: effLayer, color: effColor,
              x: wp.x, y: wp.y, z: wp.z,
              sx: (bp.sx || 1) * sX, sy: (bp.sy || 1) * sY, sz: (bp.sz || 1) * sZ,
              rotation: (bp.rotation || 0) + (ins.rotation || 0)
            }));
          }
        }
        macroBlocksExploded++;
        return true;
      };

      const keptPoints = [];
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        if (pt.kind === 'INSERT' && isMacroBlock(pt.block)) {
          const st = layerStats.get(pt.layer);
          if (st && st.blocks > 0) st.blocks--;
          expandMacroInsert(pt, 0);
        } else {
          keptPoints.push(pt);
        }
      }
      if (macroBlocksExploded > 0) {
        points.length = 0;
        for (let i = 0; i < keptPoints.length; i++) points.push(keptPoints[i]);
        for (let i = 0; i < explodedPoints.length; i++) points.push(explodedPoints[i]);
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

    // If drawing already has a clean WaterGEMS/EPANET primary PIPE layer (with Pipe_Dia / Pipe_Length / PIPE_NAME companions),
    // demote draft/reference layers like 'Proposie Line' or 'Proposed Line' so they don't mix unattributed draft strokes into the clean hydraulic network
    // (users can still manually check any layer in DXF Studio!).
    const hasCanonicalPipe = layers.some((l) => !l.isOff && !l.isFrozen && /^pipes?$/i.test(l.name) && l.lines >= 20)
      && layers.some((l) => /^(pipe_?dia|pipe_?length|pipe_?name)$/i.test(l.name) && l.texts >= 20);
    if (hasCanonicalPipe) {
      layers.forEach((l) => {
        if (l.suggestedRole === 'pipe' && !/^pipes?$/i.test(l.name) && /propos/i.test(l.name)) {
          l.suggestedRole = 'ignore';
        }
      });
    }

    // If drawing has multiple explicit diameter-coded pipe layers (e.g. PIPE99, PIPE126, PIPE200, 110_HDPE),
    // prefer those sized layers over generic/ambiguous draft or non-pipe layers ('0', 'NODE', 'LINEPRIMITIVE', 'Proposed Line', 'Center Line').
    const sizedPipeLayers = layers.filter((l) => !l.isOff && !l.isFrozen && l.suggestedRole === 'pipe' && l.lines > 0 && inferDiaFromLayerName(l.name) !== null);
    if (sizedPipeLayers.length >= 2) {
      layers.forEach((l) => {
        if (l.suggestedRole !== 'pipe') return;
        if (inferDiaFromLayerName(l.name) !== null) return;
        if (!/^pipes?$/i.test(l.name)) {
          l.suggestedRole = 'ignore';
        }
      });
    }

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
        macroBlocksExploded,
        hiddenLayersCount: layers.filter((l) => l.isOff || l.isFrozen).length,
        paperSpaceSkipped,
        isMessySingleLayer
      },
      raw: { lines, points, texts, blocks: blocksObj, visual: { fills: dxfFills } }
    };
  }

  /**
   * Auto-suggest role for a DXF layer: 'pipe' | 'node' | 'level' | 'ignore'
   */
  function suggestLayerRole(st) {
    const n = st.name.toLowerCase();
    const txts = st.sampleTexts.join(' ');
    const blks = Array.from(st.sampleBlocks).join(' ').toLowerCase();

    // Strong clutter / non-network layers (including QC Error_* highlight layers, cart tracks, text/primitive layers & road centerlines)
    if (/^(error[_ -]|freme|frame|title|legend|north|sheet|dim|building|school|temple|mosque|tree|well|hp|h\.p\.|electric|transformer|culvert|canal|pond|park|furniture|boundary|boundry|site boundary|house ?holds?|road text|sub division|polygon|tbm|water-dia|box|cl cart track|cart track|lineprimitive|defpoints|akcon|pipe_length|pipe_dia|pipe_name|line_length|water-text|shx_text|sewer-no)/i.test(n) || /^sp$/i.test(n)) {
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

    // Explicit Elevation / Spot Level / Invert Level layers (including WaterGEMS Jn_Elevation)
    if (/(^level|^elev|jn_?elev|^gl$|^il$|invert ?level|^rl$|spot|^c$)/i.test(n) && (st.texts > 0 || st.nonzeroZ > 0)) {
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

  return {
    ACI_COLORS, ACI_DARK_COLORS, INSUNITS_SCALE, aciToHex, aciToDarkHex, cleanDxfText,
    tessellateBulge, tessellateArc, tessellateEllipse, tessellateSpline,
    normalizeMaterial, inferDiaFromLayerName, parseDXF, suggestLayerRole
  };
});
