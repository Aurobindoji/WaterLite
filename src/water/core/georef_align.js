/**
 * WaterLite v3.0 — Interactive Visual Georeferencing Engine
 * Supports:
 *  - Auto 1:1 True-Scale Calibration from surveyed CAD pipe lengths (l.length / canvasDist)
 *  - Interactive Move / Rotate / Uniform-Scale / X-Y Stretch Gizmo + Rigid 1:1 Scale Lock
 *  - Multi-Point Ground Control Pins:
 *      1 Pin  -> Exact Translation
 *      2 Pins -> Exact Helmert Similarity (or Rigid 1:1 Rotation+Translation when lockScale=true)
 *      3 Pins -> Exact 6-Parameter Affine Transform
 *      4+ Pins -> Exact Smooth Thin-Plate Spline (TPS) Rubber-Sheeting (0.00m error at all pins!)
 *  - Preserve Original Surveyed Pipe Lengths (default ON) + Live Scale Drift readout
 *  - Permanent Bake into WGS84 Lat/Lng + Locked UTM Easting/Northing for KML / UTM DXF / ISO GeoPDF
 * Zero-dependency UMD module (Browser + Tauri v2 + Node.js)
 */
(function (root, factory) {
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('./geo.js') : null);
  const api = factory(Geo);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.GeorefAlign = api;
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  'use strict';

  const DEG2RAD = Math.PI / 180;

  function computeNetworkBounds(network) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const add = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    };
    const addPolyList = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        if (!it) continue;
        const pts = Array.isArray(it.points) ? it.points : (Array.isArray(it.pts) ? it.pts : null);
        if (pts) { for (let k = 0; k < pts.length; k++) add(pts[k].x, pts[k].y); }
        else if (Number.isFinite(it.x) && Number.isFinite(it.y)) add(it.x, it.y);
      }
    };
    ((network && network.nodes) || []).forEach((n) => add(n.x, n.y));
    ((network && network.links) || []).forEach((l) => {
      if (Array.isArray(l.vertices)) l.vertices.forEach((p) => add(p.x, p.y));
    });
    if (!Number.isFinite(minX) && network) {
      addPolyList(network.roads);
      addPolyList(network.barriers);
      addPolyList(network.boundaries);
      addPolyList(network.zonePolys);
      addPolyList(network.wardsPoly);
      addPolyList(network.spots);
    }
    if (!Number.isFinite(minX)) return { minX: 0, maxX: 200, minY: 0, maxY: 200, cx0: 100, cy0: 100, hx0: 100, hy0: 100 };
    const cx0 = (minX + maxX) * 0.5;
    const cy0 = (minY + maxY) * 0.5;
    const hx0 = Math.max(10, (maxX - minX) * 0.5);
    const hy0 = Math.max(10, (maxY - minY) * 0.5);
    return { minX, maxX, minY, maxY, cx0, cy0, hx0, hy0 };
  }

  /**
   * Auto-calibrate true 1:1 metersPerCanvasPx from median(l.length / canvasGeomLength)
   * so DXF/PDF networks appear at EXACT real-world size over Satellite/Road basemaps immediately!
   */
  function calibrateTrueScale(network) {
    if (!network || !Geo) return null;
    const nodes = network.nodes || [];
    const links = network.links || [];
    if (!network.georef || !network.georef.enabled) {
      const defG = Geo.createDefaultGeo(network);
      network.georef = defG;
      network.geo = defG;
    }
    if (network.georef.locked) return network.georef;

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const ratios = [];
    const step = Math.max(1, Math.floor(links.length / 400));
    for (let i = 0; i < links.length; i += step) {
      const l = links[i];
      const lenM = Number(l.length);
      if (!Number.isFinite(lenM) || lenM < 1.0) continue;
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) continue;
      const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2) ? l.vertices : [a, b];
      let cDist = 0;
      for (let k = 0; k < pts.length - 1; k++) {
        cDist += Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y);
      }
      if (cDist >= 0.5) {
        const r = lenM / cDist;
        if (r >= 0.01 && r <= 200) ratios.push(r);
      }
    }
    if (ratios.length >= 3) {
      ratios.sort((a, b) => a - b);
      const med = ratios[Math.floor(ratios.length / 2)];
      network.georef.metersPerCanvasPx = Number(med.toFixed(6));
      network.geo = network.georef;
    }
    return network.georef;
  }

  // Gaussian elimination with partial pivoting for small dense systems (Ax = b)
  function solveLinearSystem(A, b) {
    const n = b.length;
    const M = A.map((row, i) => row.concat([b[i]]));
    for (let col = 0; col < n; col++) {
      let piv = col, maxAbs = Math.abs(M[col][col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(M[r][col]);
        if (v > maxAbs) { maxAbs = v; piv = r; }
      }
      if (maxAbs < 1e-12) return null;
      if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
      const diag = M[col][col];
      for (let c = col; c <= n; c++) M[col][c] /= diag;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col];
        if (Math.abs(f) < 1e-15) continue;
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    return M.map((row) => row[n]);
  }

  function tpsKernel(r2) {
    if (r2 <= 1e-18) return 0;
    return r2 * Math.log(r2);
  }

  /**
   * Solve exact Ground Control Pin transform:
   *  - 1 Pin  : Pure translation
   *  - 2 Pins : Exact Helmert Similarity (or Rigid 1:1 when lockScale=true)
   *  - 3 Pins : Exact 6-parameter Affine (falls back to Helmert if collinear or lockScale=true)
   *  - 4+ Pins: Exact Smooth Thin-Plate Spline (TPS) Rubber-Sheeting (or Helmert when lockScale=true)
   */
  function solvePinModel(pins, lockScale = false, baseGizmo = null) {
    if (!Array.isArray(pins) || pins.length === 0) return null;
    const k = pins.length;

    // Helper: 1-Pin exact translation PRESERVING any prior Gizmo rotation & scale (never flipping back to 0°!)
    const fitSinglePin = () => {
      const sx = (baseGizmo && !lockScale) ? (baseGizmo.sx || 1) : 1.0;
      const sy = (baseGizmo && !lockScale) ? (baseGizmo.sy || 1) : 1.0;
      const rotDeg = (baseGizmo && Number.isFinite(Number(baseGizmo.rotDeg))) ? Number(baseGizmo.rotDeg) : 0;
      const cx0 = (baseGizmo && Number.isFinite(Number(baseGizmo.cx0))) ? Number(baseGizmo.cx0) : 0;
      const cy0 = (baseGizmo && Number.isFinite(Number(baseGizmo.cy0))) ? Number(baseGizmo.cy0) : 0;
      const rad = rotDeg * DEG2RAD;
      const c = Math.cos(rad), s = Math.sin(rad);
      const rotScale = (x, y) => {
        const ux = (x - cx0) * sx, uy = (y - cy0) * sy;
        return { x: cx0 + (ux * c - uy * s), y: cy0 + (ux * s + uy * c) };
      };
      const p0 = rotScale(pins[0].srcX, pins[0].srcY);
      const dx = pins[0].dstX - p0.x;
      const dy = pins[0].dstY - p0.y;
      return {
        kind: 'translate',
        pinCount: 1,
        scaleAvg: (Math.abs(sx) + Math.abs(sy)) * 0.5,
        rotDeg,
        evalPt: (x, y) => {
          const rp = rotScale(x, y);
          return { x: rp.x + dx, y: rp.y + dy };
        }
      };
    };

    // 1 Pin: exact translation preserving Gizmo rotation & scale
    if (k === 1) {
      return fitSinglePin();
    }

    // Helper: Least-Squares Helmert Similarity / Rigid 1:1 (exact for 2 pins, best-fit rigid for k>=2)
    const fitHelmert = () => {
      let msx = 0, msy = 0, mdx = 0, mdy = 0;
      for (let i = 0; i < k; i++) {
        msx += pins[i].srcX; msy += pins[i].srcY;
        mdx += pins[i].dstX; mdy += pins[i].dstY;
      }
      msx /= k; msy /= k; mdx /= k; mdy /= k;
      let numA = 0, numB = 0, den = 0;
      for (let i = 0; i < k; i++) {
        const sx = pins[i].srcX - msx, sy = pins[i].srcY - msy;
        const dx = pins[i].dstX - mdx, dy = pins[i].dstY - mdy;
        numA += sx * dx + sy * dy;
        numB += sx * dy - sy * dx;
        den += sx * sx + sy * sy;
      }
      if (den < 1e-6) return fitSinglePin();
      let a = numA / den;
      let b = numB / den;
      let sc = Math.hypot(a, b);
      if (lockScale && sc > 1e-9) {
        a /= sc; b /= sc; sc = 1.0;
      }
      const rotDeg = Math.atan2(b, a) * (180 / Math.PI);
      return {
        kind: lockScale ? 'helmert-rigid' : 'helmert',
        pinCount: k,
        scaleAvg: sc,
        rotDeg,
        evalPt: (x, y) => {
          const ux = x - msx, uy = y - msy;
          return { x: mdx + a * ux - b * uy, y: mdy + b * ux + a * uy };
        }
      };
    };

    if (k === 2 || lockScale) {
      return fitHelmert();
    }

    // 3 Pins: exact 6-parameter 2D Affine
    if (k === 3) {
      const A = pins.map((p) => [p.srcX, p.srcY, 1]);
      const cx = solveLinearSystem(A, pins.map((p) => p.dstX));
      const cy = solveLinearSystem(A, pins.map((p) => p.dstY));
      if (!cx || !cy) return fitHelmert();
      const sX = Math.hypot(cx[0], cy[0]);
      const sY = Math.hypot(cx[1], cy[1]);
      const rotDeg = Math.atan2(cy[0], cx[0]) * (180 / Math.PI);
      return {
        kind: 'affine',
        pinCount: 3,
        scaleAvg: (sX + sY) * 0.5,
        rotDeg,
        evalPt: (x, y) => ({
          x: cx[0] * x + cx[1] * y + cx[2],
          y: cy[0] * x + cy[1] * y + cy[2]
        })
      };
    }

    // 4+ Pins: Normalized Thin-Plate Spline (TPS) Rubber-Sheeting
    let mx = 0, my = 0;
    for (let i = 0; i < k; i++) { mx += pins[i].srcX; my += pins[i].srcY; }
    mx /= k; my /= k;
    let rSum = 0;
    for (let i = 0; i < k; i++) rSum += Math.hypot(pins[i].srcX - mx, pins[i].srcY - my);
    const norm = Math.max(1e-3, rSum / k);
    const U = pins.map((p) => (p.srcX - mx) / norm);
    const V = pins.map((p) => (p.srcY - my) / norm);

    const N = k + 3;
    const L = Array.from({ length: N }, () => new Array(N).fill(0));
    const bx = new Array(N).fill(0);
    const by = new Array(N).fill(0);
    const lambda = 1e-6;
    for (let i = 0; i < k; i++) {
      bx[i] = pins[i].dstX;
      by[i] = pins[i].dstY;
      L[i][k] = 1; L[i][k + 1] = U[i]; L[i][k + 2] = V[i];
      L[k][i] = 1; L[k + 1][i] = U[i]; L[k + 2][i] = V[i];
      for (let j = 0; j < k; j++) {
        if (i === j) L[i][j] = lambda;
        else {
          const du = U[i] - U[j], dv = V[i] - V[j];
          L[i][j] = tpsKernel(du * du + dv * dv);
        }
      }
    }
    const wx = solveLinearSystem(L, bx);
    const wy = solveLinearSystem(L, by);
    if (!wx || !wy) return fitHelmert();

    const helm = fitHelmert();
    return {
      kind: 'tps',
      pinCount: k,
      scaleAvg: helm ? helm.scaleAvg : 1.0,
      rotDeg: helm ? helm.rotDeg : 0,
      evalPt: (x, y) => {
        const u = (x - mx) / norm;
        const v = (y - my) / norm;
        let ox = wx[k] + wx[k + 1] * u + wx[k + 2] * v;
        let oy = wy[k] + wy[k + 1] * u + wy[k + 2] * v;
        for (let i = 0; i < k; i++) {
          const du = u - U[i], dv = v - V[i];
          const kr = tpsKernel(du * du + dv * dv);
          ox += wx[i] * kr;
          oy += wy[i] * kr;
        }
        return { x: ox, y: oy };
      }
    };
  }

  function refreshPinModel(al) {
    if (!al) return null;
    al._pinModel = (al.pins && al.pins.length > 0) ? solvePinModel(al.pins, Boolean(al.lockScale), al) : null;
    return al._pinModel;
  }

  function initAlign(network, opts = {}) {
    if (network && opts.autoCalibrate !== false) calibrateTrueScale(network);
    const b = computeNetworkBounds(network);
    return {
      active: true,
      cx0: b.cx0,
      cy0: b.cy0,
      hx0: b.hx0,
      hy0: b.hy0,
      tx: 0,
      ty: 0,
      rotDeg: 0,
      sx: 1.0,
      sy: 1.0,
      lockScale: Boolean(opts.lockScale),
      preserveLengths: opts.preserveLengths !== false, // DEFAULT ON: keep surveyed CAD pipe lengths!
      pinMode: false,
      pendingPinSrc: null, // { srcX, srcY }
      pins: [],            // [{ srcX, srcY, dstX, dstY }]
      pinHistory: [],      // snapshots for Pin Undo (Ctrl+Z / ↩ पिन)
      pinFuture: [],       // snapshots for Pin Redo (Ctrl+Y / ↪)
      _pinModel: null
    };
  }

  function transformPointGizmo(x, y, al) {
    const sx = al.lockScale ? 1.0 : (al.sx || 1);
    const sy = al.lockScale ? 1.0 : (al.sy || 1);
    const ux = (x - al.cx0) * sx;
    const uy = (y - al.cy0) * sy;
    const rad = (al.rotDeg || 0) * DEG2RAD;
    const c = Math.cos(rad), s = Math.sin(rad);
    return {
      x: al.cx0 + (al.tx || 0) + (ux * c - uy * s),
      y: al.cy0 + (al.ty || 0) + (ux * s + uy * c)
    };
  }

  function transformPoint(x, y, al) {
    if (!al) return { x, y };
    if (al.pins && al.pins.length > 0) {
      if (!al._pinModel) refreshPinModel(al);
      if (al._pinModel) return al._pinModel.evalPt(x, y);
    }
    return transformPointGizmo(x, y, al);
  }

  // Inverse maps world point -> local unrotated, stretched coordinates relative to transformed center
  function worldToLocalStretched(wx, wy, al) {
    const cx = al.cx0 + (al.tx || 0);
    const cy = al.cy0 + (al.ty || 0);
    const dx = wx - cx;
    const dy = wy - cy;
    const rad = -(al.rotDeg || 0) * DEG2RAD;
    const c = Math.cos(rad), s = Math.sin(rad);
    return {
      lx: dx * c - dy * s,
      ly: dx * s + dy * c
    };
  }

  // Inverse of current Gizmo transform (used to capture original srcX/srcY when placing a Pin!)
  function inverseGizmoPoint(wx, wy, al) {
    const loc = worldToLocalStretched(wx, wy, al);
    const sx = al.lockScale ? 1.0 : (al.sx || 1);
    const sy = al.lockScale ? 1.0 : (al.sy || 1);
    return {
      x: al.cx0 + loc.lx / (Math.abs(sx) > 1e-6 ? sx : 1),
      y: al.cy0 + loc.ly / (Math.abs(sy) > 1e-6 ? sy : 1)
    };
  }

  function getGizmoGeometry(al, rotKnobOffsetWorld) {
    const cx = al.cx0 + (al.tx || 0);
    const cy = al.cy0 + (al.ty || 0);
    const sx = al.lockScale ? 1.0 : Math.abs(al.sx || 1);
    const sy = al.lockScale ? 1.0 : Math.abs(al.sy || 1);
    const hx = Math.max(4, al.hx0 * sx);
    const hy = Math.max(4, al.hy0 * sy);
    const rad = (al.rotDeg || 0) * DEG2RAD;
    const c = Math.cos(rad), s = Math.sin(rad);
    const pt = (lx, ly) => ({ x: cx + lx * c - ly * s, y: cy + lx * s + ly * c });
    const knobOff = Math.max(rotKnobOffsetWorld || 24, 1);
    return {
      center: { x: cx, y: cy },
      hx, hy,
      corners: { tl: pt(-hx, -hy), tr: pt(hx, -hy), br: pt(hx, hy), bl: pt(-hx, hy) },
      edges: { t: pt(0, -hy), r: pt(hx, 0), b: pt(0, hy), l: pt(-hx, 0) },
      rotKnob: pt(0, -hy - knobOff)
    };
  }

  function jumpToLatLng(network, al, lat, lng) {
    if (!network || !Geo || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const base = (network.georef && network.georef.enabled)
      ? network.georef
      : Geo.createDefaultGeo(network);
    const cx = al ? (al.cx0 + (al.tx || 0)) : computeNetworkBounds(network).cx0;
    const cy = al ? (al.cy0 + (al.ty || 0)) : computeNetworkBounds(network).cy0;
    const zone = Math.max(1, Math.min(60, Math.floor((lng + 180) / 6) + 1));
    const hemi = lat >= 0 ? 'N' : 'S';
    const nextGeo = Object.assign({}, base, {
      enabled: true,
      mode: 'anchor',
      anchorLat: lat,
      anchorLng: lng,
      canvasOriginX: cx,
      canvasOriginY: cy,
      metersPerCanvasPx: base.metersPerCanvasPx || 1.0,
      rotationDeg: 0,
      zone,
      hemi,
      shiftEasting: 0,
      shiftNorthing: 0
    });
    network.georef = nextGeo;
    network.geo = nextGeo;
    return nextGeo;
  }

  function _transformPolyList(list, al) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item) continue;
      if (Array.isArray(item.points)) {
        item.points = item.points.map((p) => {
          const t = transformPoint(p.x, p.y, al);
          return Object.assign({}, p, { x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) });
        });
        item._bb = null;
        item._labelPt = null;
        if (item.labelPt && Number.isFinite(item.labelPt.x) && Number.isFinite(item.labelPt.y)) {
          const lt = transformPoint(item.labelPt.x, item.labelPt.y, al);
          item.labelPt = Object.assign({}, item.labelPt, { x: Number(lt.x.toFixed(3)), y: Number(lt.y.toFixed(3)) });
        }
      } else if (Array.isArray(item.pts)) {
        item.pts = item.pts.map((p) => {
          const t = transformPoint(p.x, p.y, al);
          return Object.assign({}, p, { x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) });
        });
        item._bb = null;
      } else if (Number.isFinite(item.x) && Number.isFinite(item.y)) {
        const t = transformPoint(item.x, item.y, al);
        item.x = Number(t.x.toFixed(3));
        item.y = Number(t.y.toFixed(3));
      }
    }
  }

  /** Moves every point of a plan ({x, y} anywhere inside it), each once: a zone's outline may stand in it under two names. */
  function _transformPoints(o, al, moved) {
    if (!o || typeof o !== 'object' || moved.has(o)) return;
    moved.add(o);
    if (Number.isFinite(o.x) && Number.isFinite(o.y)) {
      const t = transformPoint(o.x, o.y, al);
      o.x = Number(t.x.toFixed(3));
      o.y = Number(t.y.toFixed(3));
    }
    Object.values(o).forEach((v) => _transformPoints(v, al, moved));
  }

  function _transformUnderlay(u, al) {
    if (!u) return;
    if (u.kind === 'raster') {
      if (!Number.isFinite(u.minX) || !Number.isFinite(u.maxX) || !Number.isFinite(u.minY) || !Number.isFinite(u.maxY)) return;
      const p0 = transformPoint(0, 0, al);
      const p1 = transformPoint(1, 0, al);
      const alRotRad = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const cs = [
        transformPoint(u.minX, u.minY, al), transformPoint(u.maxX, u.minY, al),
        transformPoint(u.maxX, u.maxY, al), transformPoint(u.minX, u.maxY, al)
      ];
      u.minX = Math.min(cs[0].x, cs[1].x, cs[2].x, cs[3].x);
      u.maxX = Math.max(cs[0].x, cs[1].x, cs[2].x, cs[3].x);
      u.minY = Math.min(cs[0].y, cs[1].y, cs[2].y, cs[3].y);
      u.maxY = Math.max(cs[0].y, cs[1].y, cs[2].y, cs[3].y);
      u._pipTile = null;
      if (Math.abs(alRotRad) > 1e-3) u._georefRotated = true;
      return;
    }
    if (u.kind !== 'vector') return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const track = (x, y) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    };
    const p0 = transformPoint(0, 0, al);
    const p1 = transformPoint(1, 0, al);
    const alRotRad = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const alScale = Math.max(0.01, Math.hypot(p1.x - p0.x, p1.y - p0.y));

    if (Array.isArray(u.lines)) {
      for (let i = 0; i < u.lines.length; i++) {
        const ln = u.lines[i];
        if (!ln || !Array.isArray(ln.pts)) continue;
        let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity;
        for (let j = 0; j < ln.pts.length; j++) {
          const t = transformPoint(ln.pts[j].x, ln.pts[j].y, al);
          ln.pts[j] = { x: t.x, y: t.y };
          track(t.x, t.y);
          if (t.x < lMinX) lMinX = t.x; if (t.x > lMaxX) lMaxX = t.x;
          if (t.y < lMinY) lMinY = t.y; if (t.y > lMaxY) lMaxY = t.y;
        }
        ln.minX = lMinX; ln.maxX = lMaxX; ln.minY = lMinY; ln.maxY = lMaxY;
        if (ln.lwCanvas > 0) ln.lwCanvas *= alScale;
        if (Array.isArray(ln.dashCanvas)) ln.dashCanvas = ln.dashCanvas.map((d) => d * alScale);
      }
    }
    if (Array.isArray(u.fills)) {
      for (let i = 0; i < u.fills.length; i++) {
        const f = u.fills[i];
        if (!f || !Array.isArray(f.ptsList)) continue;
        let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity;
        for (let r = 0; r < f.ptsList.length; r++) {
          const ring = f.ptsList[r];
          for (let j = 0; j < ring.length; j++) {
            const t = transformPoint(ring[j].x, ring[j].y, al);
            ring[j] = { x: t.x, y: t.y };
            track(t.x, t.y);
            if (t.x < fMinX) fMinX = t.x; if (t.x > fMaxX) fMaxX = t.x;
            if (t.y < fMinY) fMinY = t.y; if (t.y > fMaxY) fMaxY = t.y;
          }
        }
        f.minX = fMinX; f.maxX = fMaxX; f.minY = fMinY; f.maxY = fMaxY;
        if (f.lwCanvas > 0) f.lwCanvas *= alScale;
      }
    }
    if (Array.isArray(u.circles)) {
      for (let i = 0; i < u.circles.length; i++) {
        const c = u.circles[i];
        const t = transformPoint(c.x, c.y, al);
        c.x = t.x; c.y = t.y;
        c.r *= alScale;
        if (c.lwCanvas > 0) c.lwCanvas *= alScale;
        track(c.x - c.r, c.y - c.r);
        track(c.x + c.r, c.y + c.r);
      }
    }
    if (u.pageBox && Number.isFinite(u.pageBox.minX)) {
      const pb = u.pageBox;
      const cs = [
        transformPoint(pb.minX, pb.minY, al), transformPoint(pb.maxX, pb.minY, al),
        transformPoint(pb.maxX, pb.maxY, al), transformPoint(pb.minX, pb.maxY, al)
      ];
      u.pageBox = {
        minX: Math.min(cs[0].x, cs[1].x, cs[2].x, cs[3].x),
        maxX: Math.max(cs[0].x, cs[1].x, cs[2].x, cs[3].x),
        minY: Math.min(cs[0].y, cs[1].y, cs[2].y, cs[3].y),
        maxY: Math.max(cs[0].y, cs[1].y, cs[2].y, cs[3].y)
      };
    }
    if (Array.isArray(u.images)) {
      for (let i = 0; i < u.images.length; i++) {
        const im = u.images[i];
        if (!im || !Number.isFinite(im.minX)) continue;
        const cs = [
          transformPoint(im.minX, im.minY, al), transformPoint(im.maxX, im.minY, al),
          transformPoint(im.maxX, im.maxY, al), transformPoint(im.minX, im.maxY, al)
        ];
        im.minX = Math.min(cs[0].x, cs[1].x, cs[2].x, cs[3].x);
        im.maxX = Math.max(cs[0].x, cs[1].x, cs[2].x, cs[3].x);
        im.minY = Math.min(cs[0].y, cs[1].y, cs[2].y, cs[3].y);
        im.maxY = Math.max(cs[0].y, cs[1].y, cs[2].y, cs[3].y);
        track(im.minX, im.minY);
        track(im.maxX, im.maxY);
      }
    }
    if (Array.isArray(u.texts)) {
      for (let i = 0; i < u.texts.length; i++) {
        const tx = u.texts[i];
        const t = transformPoint(tx.x, tx.y, al);
        tx.x = t.x; tx.y = t.y;
        if (tx.rotCanvas != null) tx.rotCanvas += alRotRad;
        if (tx.canvasH > 0) tx.canvasH *= alScale;
        track(t.x, t.y);
      }
    }
    if (Number.isFinite(minX)) {
      u.minX = minX; u.maxX = maxX; u.minY = minY; u.maxY = maxY;
      const cell = Math.max(8, Math.max(maxX - minX, maxY - minY) / 48);
      u.gridCell = cell;
      const lGrid = new Map();
      const fGrid = new Map();
      const cGrid = new Map();
      const tGrid = new Map();
      const putBbox = (grid, idx, bMinX, bMaxX, bMinY, bMaxY) => {
        const gx0 = Math.floor(bMinX / cell), gx1 = Math.floor(bMaxX / cell);
        const gy0 = Math.floor(bMinY / cell), gy1 = Math.floor(bMaxY / cell);
        if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 64) {
          let a = grid.get('__big'); if (!a) { a = []; grid.set('__big', a); }
          a.push(idx);
        } else {
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
              const k = `${gx},${gy}`;
              let a = grid.get(k); if (!a) { a = []; grid.set(k, a); }
              a.push(idx);
            }
          }
        }
      };
      if (Array.isArray(u.lines)) {
        for (let i = 0; i < u.lines.length; i++) {
          const ln = u.lines[i];
          putBbox(lGrid, i, ln.minX, ln.maxX, ln.minY, ln.maxY);
        }
      }
      if (Array.isArray(u.fills)) {
        for (let i = 0; i < u.fills.length; i++) {
          const f = u.fills[i];
          putBbox(fGrid, i, f.minX, f.maxX, f.minY, f.maxY);
        }
      }
      if (Array.isArray(u.circles)) {
        for (let i = 0; i < u.circles.length; i++) {
          const c = u.circles[i];
          putBbox(cGrid, i, c.x - c.r, c.x + c.r, c.y - c.r, c.y + c.r);
        }
      }
      if (Array.isArray(u.texts)) {
        for (let i = 0; i < u.texts.length; i++) {
          const tx = u.texts[i];
          const k = `${Math.floor(tx.x / cell)},${Math.floor(tx.y / cell)}`;
          let a = tGrid.get(k); if (!a) { a = []; tGrid.set(k, a); }
          a.push(i);
        }
      }
      u.lineGrid = lGrid;
      u.fillGrid = fGrid;
      u.circleGrid = cGrid;
      u.textGrid = tGrid;
    }
  }

  /**
   * Permanently bake Move/Rotate/Stretch OR Multi-Point Pin (Helmert/Affine/TPS) transform into ALL coordinates.
   * Respects al.preserveLengths (DEFAULT ON) so surveyed CAD/hydraulic pipe lengths stay 100% intact!
   * `zoning`: the zoning plan on the map, whose outlines, labels and boundary valves go along.
   */
  function bakeGeorefAlign(network, underlay, al, zoning) {
    if (!network || !al || !Geo) return { ok: false, error: 'Invalid network or alignment state' };
    refreshPinModel(al);
    const preserveLengths = al.preserveLengths !== false;
    const geoBefore = (network.georef && network.georef.enabled)
      ? network.georef
      : Geo.createDefaultGeo(network);

    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map();

    // 1. Transform all nodes & compute true WGS84 Lat/Lng
    let sumLat = 0, sumLng = 0, validGeo = 0;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const t = transformPoint(n.x, n.y, al);
      n.x = Number(t.x.toFixed(3));
      n.y = Number(t.y.toFixed(3));
      nodeMap.set(n.id, n);
      const gPt = Geo.canvasToGeo(n.x, n.y, geoBefore);
      if (gPt) {
        n.lat = Number(gPt.lat.toFixed(7));
        n.lng = Number(gPt.lng.toFixed(7));
        sumLat += gPt.lat;
        sumLng += gPt.lng;
        validGeo++;
      }
    }

    const avgLat = validGeo ? sumLat / validGeo : (geoBefore.anchorLat ?? 25.3176);
    const avgLng = validGeo ? sumLng / validGeo : (geoBefore.anchorLng ?? 82.9739);
    const utmZone = Math.max(1, Math.min(60, Math.floor((avgLng + 180) / 6) + 1));
    const utmHemi = avgLat >= 0 ? 'N' : 'S';

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (Number.isFinite(n.lat) && Number.isFinite(n.lng)) {
        const u = Geo.latLngToUtm(n.lat, n.lng, utmZone);
        n.worldX = Number(u.easting.toFixed(3));
        n.worldY = Number(u.northing.toFixed(3));
      }
    }

    // 2. Transform pipe vertices & measure scale drift (preserve original surveyed l.length when preserveLengths=true!)
    const driftRatios = [];
    const utmLength = (pts) => {
      let len = 0, prevU = null;
      for (let k = 0; k < pts.length; k++) {
        const gp = Geo.canvasToGeo(pts[k].x, pts[k].y, geoBefore);
        if (!gp) continue;
        const curU = Geo.latLngToUtm(gp.lat, gp.lng, utmZone);
        if (prevU) len += Math.hypot(curU.easting - prevU.easting, curU.northing - prevU.northing);
        prevU = curU;
      }
      return len;
    };
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const origLen = Number(l.length);
      if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
        l.vertices = l.vertices.map((p) => {
          const t = transformPoint(p.x, p.y, al);
          return { x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) };
        });
      }
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (a && b) {
        const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2) ? l.vertices : [a, b];
        const utmLen = utmLength(pts);
        if (utmLen >= 0.5) {
          if (Number.isFinite(origLen) && origLen >= 1.0) driftRatios.push(utmLen / origLen);
          if (!preserveLengths) l.length = Number(utmLen.toFixed(2));
        }
      }
    }
    driftRatios.sort((a, b) => a - b);
    const medDrift = driftRatios.length ? driftRatios[Math.floor(driftRatios.length / 2)] : 1.0;
    const scaleDriftPct = Number(((medDrift - 1.0) * 100).toFixed(2));

    // 3. Transform auxiliary layers & underlay
    _transformPolyList(network.roads, al);
    _transformPolyList(network.boundaries, al);
    _transformPolyList(network.wardsPoly, al);
    _transformPolyList(network.spots, al);
    _transformPolyList(network.barriers, al);
    _transformPolyList(network.crossings, al);
    _transformPolyList(network.zonePolys, al);
    _transformPolyList(network.oldPipes, al);
    _transformPolyList(network.tubewells, al);
    (network.risingMains || []).forEach((m) => {
      if (!m || !Array.isArray(m.points) || m.points.length < 2) return;
      const before = utmLength(m.points);
      _transformPolyList([m], al);
      if (!preserveLengths && before > 0 && m.lengthM > 0) m.lengthM = Math.round(m.lengthM * utmLength(m.points) / before);
    });
    if (zoning) _transformPoints(zoning, al, new Set(nodes));
    if (Array.isArray(network.kmlLayers) && network.kmlLayers.length) {
      const txBox = (b) => {
        if (!b || !Number.isFinite(b.minX) || !Number.isFinite(b.maxX)) return;
        const cs = [
          transformPoint(b.minX, b.minY, al), transformPoint(b.maxX, b.minY, al),
          transformPoint(b.maxX, b.maxY, al), transformPoint(b.minX, b.maxY, al)
        ];
        b.minX = Math.min(cs[0].x, cs[1].x, cs[2].x, cs[3].x);
        b.maxX = Math.max(cs[0].x, cs[1].x, cs[2].x, cs[3].x);
        b.minY = Math.min(cs[0].y, cs[1].y, cs[2].y, cs[3].y);
        b.maxY = Math.max(cs[0].y, cs[1].y, cs[2].y, cs[3].y);
      };
      network.kmlLayers.forEach((ly) => {
        if (!ly) return;
        txBox(ly.bounds);
        (ly.items || []).forEach((it) => it && txBox(it.bounds));
      });
    }
    if (underlay) _transformUnderlay(underlay, al);

    // If network has no nodes (e.g. KML-only roads/zones), compute true baked center Lat/Lng from geometry bounds
    let finalLat = avgLat, finalLng = avgLng, finalUtmZone = utmZone, finalUtmHemi = utmHemi;
    if (!validGeo) {
      const bb = computeNetworkBounds(network);
      const cGeo = Geo.canvasToGeo(bb.cx0, bb.cy0, geoBefore);
      if (cGeo && Number.isFinite(cGeo.lat) && Number.isFinite(cGeo.lng)) {
        finalLat = cGeo.lat;
        finalLng = cGeo.lng;
        finalUtmZone = Math.max(1, Math.min(60, Math.floor((finalLng + 180) / 6) + 1));
        finalUtmHemi = finalLat >= 0 ? 'N' : 'S';
      }
    }

    // 4. Lock calibrated Georef WITHOUT switching the active map projection!
    const lockedGeo = Object.assign({}, geoBefore, {
      enabled: true,
      locked: true,
      zone: finalUtmZone,
      hemi: finalUtmHemi
    });
    if (lockedGeo.mode !== 'utm' && lockedGeo.mode !== 'twopoint') {
      lockedGeo.mode = 'anchor';
    }
    network.georef = lockedGeo;
    network.geo = lockedGeo;

    return {
      ok: true,
      georef: lockedGeo,
      method: al._pinModel ? al._pinModel.kind : (al.lockScale ? 'gizmo-rigid' : 'gizmo'),
      pinCount: al.pins ? al.pins.length : 0,
      preserveLengths,
      scaleDriftPct,
      nodeCount: nodes.length,
      linkCount: links.length,
      utmZone: `${finalUtmZone}${finalUtmHemi}`,
      centerLat: Number(finalLat.toFixed(6)),
      centerLng: Number(finalLng.toFixed(6))
    };
  }

  return {
    computeNetworkBounds,
    calibrateTrueScale,
    solvePinModel,
    refreshPinModel,
    initAlign,
    transformPoint,
    worldToLocalStretched,
    inverseGizmoPoint,
    getGizmoGeometry,
    jumpToLatLng,
    bakeGeorefAlign
  };
});
