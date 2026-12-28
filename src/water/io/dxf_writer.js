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

  function dxfHeader(layers, insUnits, dash = 1) {
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009'];
    if (insUnits != null) out.push('9', '$INSUNITS', '70', String(insUnits));
    out.push('0', 'ENDSEC');
    out.push('0', 'SECTION', '2', 'TABLES');
    out.push('0', 'TABLE', '2', 'LTYPE', '70', '2');
    out.push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0');
    out.push('0', 'LTYPE', '2', 'DASHED', '70', '0', '3', 'Dashed __ __ __', '72', '65', '73', '2', '40', (12 * dash).toFixed(1), '49', (8 * dash).toFixed(1), '49', (-4 * dash).toFixed(1));
    out.push('0', 'ENDTAB');
    out.push('0', 'TABLE', '2', 'LAYER', '70', String(layers.length));
    layers.forEach(([name, aci, ltype, frozen]) => {
      out.push('0', 'LAYER', '2', name, '70', frozen ? '1' : '0', '62', String(aci), '6', ltype || 'CONTINUOUS');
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

  const CHAR_W = 0.8; // width of a letter in text heights: labels are written with width factor 0.8, and no CAD font is wider than its height

  // One line of text with its middle at (cx, cy), turned by rot (radians)
  function dxfLabel(out, layer, cx, cy, h, txt, rot, aci) {
    const w = CHAR_W * h * txt.length, c = Math.cos(rot), sn = Math.sin(rot);
    out.push('0', 'TEXT', '8', layer);
    if (aci != null) out.push('62', String(aci));
    out.push('10', (cx - (c * w - sn * h) / 2).toFixed(3), '20', (cy - (sn * w + c * h) / 2).toFixed(3), '30', '0.0', '40', h.toFixed(3), '1', txt, '41', String(CHAR_W));
    if (Math.abs(rot) > 1e-3) out.push('50', (rot * 180 / Math.PI).toFixed(1));
    out.push('72', '1', '11', cx.toFixed(3), '21', cy.toFixed(3), '31', '0.0', '73', '2');
  }

  /**
   * Finds free places for labels. Everything drawn is a turned box { x, y, w, h, rot } (x, y = its middle) with a weight:
   * a label takes the first of its places that touches nothing, else the one with the least weight under it.
   * A town plan asks this for some million places, so a place is left as soon as it cannot be the best one any more.
   */
  function labelPlacer(cell) {
    const grid = new Map(), numbers = new Map(); // cell -> boxes; key -> number of the thing drawn
    const counted = []; // number of a thing -> the last place it was counted for
    let turn = 0;
    // Half sizes, direction and half the upright frame of a box
    const shape = (b) => {
      const c = Math.cos(b.rot), s = Math.sin(b.rot), hw = b.w / 2, hh = b.h / 2, ac = Math.abs(c), as = Math.abs(s);
      return { x: b.x, y: b.y, c, s, hw, hh, rx: hw * ac + hh * as, ry: hw * as + hh * ac, id: 0, weight: 0 };
    };
    const at = (v) => Math.floor(v / cell), cellNo = (i, j) => i * 8388608 + j;
    // Two turned boxes are apart when one of their four directions separates them
    const touch = (a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) >= a.rx + b.rx || Math.abs(dy) >= a.ry + b.ry) return false;
      const C = Math.abs(a.c * b.c + a.s * b.s), S = Math.abs(a.s * b.c - a.c * b.s);
      return Math.abs(dx * a.c + dy * a.s) < a.hw + b.hw * C + b.hh * S && Math.abs(dy * a.c - dx * a.s) < a.hh + b.hw * S + b.hh * C
        && Math.abs(dx * b.c + dy * b.s) < b.hw + a.hw * C + a.hh * S && Math.abs(dy * b.c - dx * b.s) < b.hh + a.hw * S + a.hh * C;
    };
    const add = (box, weight, key) => {
      const b = shape(box);
      if (!numbers.has(key)) { numbers.set(key, numbers.size); counted.push(0); }
      b.id = numbers.get(key); b.weight = weight;
      for (let i = at(b.x - b.rx), i1 = at(b.x + b.rx); i <= i1; i++) {
        for (let j = at(b.y - b.ry), j1 = at(b.y + b.ry); j <= j1; j++) {
          const k = cellNo(i, j), list = grid.get(k);
          if (list) list.push(b); else grid.set(k, [b]);
        }
      }
    };
    // Weight of the things under the boxes, each counted once; stops when it reaches `enough`
    const weightUnder = (boxes, ownId, start, enough) => {
      let cost = start;
      turn++;
      for (const box of boxes) {
        const a = shape(box);
        for (let i = at(a.x - a.rx), i1 = at(a.x + a.rx); i <= i1; i++) {
          for (let j = at(a.y - a.ry), j1 = at(a.y + a.ry); j <= j1; j++) {
            const list = grid.get(cellNo(i, j));
            if (!list) continue;
            for (let n = 0; n < list.length; n++) {
              const b = list[n];
              if (b.id === ownId || counted[b.id] === turn || !touch(a, b)) continue;
              counted[b.id] = turn;
              cost += b.weight;
              if (cost >= enough) return cost;
            }
          }
        }
      }
      return cost;
    };
    return {
      add,
      addLine(p, q, weight, key) {
        const L = Math.hypot(q.x - p.x, q.y - p.y), n = Math.max(1, Math.ceil(L / cell)), rot = Math.atan2(q.y - p.y, q.x - p.x);
        for (let i = 0; i < n; i++) add({ x: p.x + (q.x - p.x) * (i + 0.5) / n, y: p.y + (q.y - p.y) * (i + 0.5) / n, w: L / n, h: 0, rot }, weight, key);
      },
      // The best of the places, sorted by { extra: cost of the place itself }; boxesOf(place): its boxes, one a row;
      // own = key of the pipe the label belongs to
      best(places, boxesOf, own) {
        const ownId = numbers.has(own) ? numbers.get(own) : -1;
        let pick = null, least = Infinity;
        for (const pl of places) {
          if (pl.extra >= least) break;
          pl.boxes = boxesOf(pl);
          const cost = weightUnder(pl.boxes, ownId, pl.extra, least);
          if (cost < least) { least = cost; pick = pl; }
        }
        return pick;
      }
    };
  }

  // Which way a sewer flows: +1 from -> to, -1 back, 0 not known
  function sewerFlowDir(l, a, b, results) {
    const lr = results && results.linkResults ? results.linkResults[l.id] : null, q = num(lr && lr.flowLps, 0);
    if (q) return Math.sign(q);
    return a.il != null && b.il != null ? Math.sign(num(a.il, 0) - num(b.il, 0)) : 0;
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
   * How the canvas becomes the plan: { k, x0, y0, toScale: does a measured length agree with the written one? }. A network read
   * from a drawing goes back to the coordinates of that drawing. Otherwise the pipes tell: when their lengths and what is drawn
   * agree, that is the scale; a sketch whose lengths were typed in has none.
   */
  function planFrame(network) {
    const frame = Geo && Geo.drawingFrame ? Geo.drawingFrame(network.nodes) : null;
    const at = new Map((network.nodes || []).map((n) => [n.id, n])), ratios = [];
    (network.links || []).forEach((l) => {
      const a = at.get(l.from), b = at.get(l.to), pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
      if (l.type !== 'pipe' || !a || !b) return;
      const d = pts.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - pts[i].x, q.y - pts[i].y), 0);
      if (d > 0 && l.length > 0) ratios.push(l.length / d);
    });
    ratios.sort((a, b) => a - b);
    const part = (f) => ratios[Math.floor((ratios.length - 1) * f)];
    if ((network.settings || {}).scaleUnknown) return Object.assign(frame || { k: 1, x0: 0, y0: 0 }, { toScale: false, unknown: true });
    if (frame) return Object.assign(frame, { toScale: !ratios.length || Math.abs(part(0.5) / frame.k - 1) <= 0.1 });
    const agree = ratios.length > 0 && part(0.8) <= 1.1 * part(0.2), k = agree ? part(0.5) : 1;
    return { k: Math.abs(k - 1) < 0.02 ? 1 : k, x0: 0, y0: 0, toScale: agree };
  }

  /**
   * Production Plan / Zoning / Design DXF (Water or Sewer) with:
   * - Size-colored pipe layers
   * - OZ/DMA polygons & Barriers
   * - Labels along the pipes (number, size and slope above, length and velocity below) that keep off each other; leader lines
   *   where there is no room at the pipe; arrows the way the sewage flows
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
      ['WL_TUBEWELLS', [6, 'CONTINUOUS']], ['WL_RISING_MAIN', [6, 'DASHED']],
      ['WL_DATA', [8, 'CONTINUOUS', 'frozen']]
    ]);
    if (isSewer) layerMap.set('WL_FLOW', [5, 'CONTINUOUS']);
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

    // The plan is laid out in canvas units, on which the sizes of letters and marks rest, and written in metres
    const frame = useUtm ? { k: 1, x0: 0, y0: 0, toScale: true } : planFrame(network), k = frame.k;
    const X = (x) => frame.x0 + k * x, Y = (y) => frame.y0 + k * y;
    const layerRows = Array.from(layerMap.entries()).map(([name, val]) => [name, ...val]);
    const out = dxfHeader(layerRows, frame.toScale ? 6 : null, k);
    const write = {
      line: (layer, x1, y1, x2, y2, aci) => dxfLine(out, layer, X(x1), Y(y1), X(x2), Y(y2), aci),
      circle: (layer, x, y, r, aci) => dxfCircle(out, layer, X(x), Y(y), k * r, aci),
      poly: (layer, pts, aci, ltype) => dxfClosedPoly(out, layer, pts.map((p) => ({ x: X(p.x), y: Y(p.y) })), aci, ltype),
      text: (layer, x, y, h, txt, rot, aci) => dxfText(out, layer, X(x), Y(y), k * h, txt, rot, aci),
      label: (layer, x, y, h, txt, rot, aci) => dxfLabel(out, layer, X(x), Y(y), k * h, txt, rot, aci)
    };
    // Labels are placed after everything is drawn: job = { rank, layer, aci, h, rows, at(h) -> places, own, from: start of a leader }
    const TEXT = 10, RING = 4, PIPE = 1; // what a label must not lie on, by weight
    const jobs = [];
    const widthOf = (rows, h) => CHAR_W * h * Math.max(...rows.map((r) => r.length));
    // Rows one below the other, beside a point: right, left, above, below and the four corners, near and further off
    const besidePoint = (x, y, r, rows) => (h) => {
      const w = widthOf(rows, h), H = rows.length * 1.4 * h, g = r + 0.4 * h, places = [];
      const put = (dx, dy, extra, leader) => places.push({ x: x + dx, y: y + dy, w, h: H, rot: 0, extra, leader });
      const sides = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
      sides.forEach(([sx, sy]) => put(sx * (g + w / 2), sy * (H / 2 + 0.3 * h), 0));
      [1, -1].forEach((d) => { put(0, d * (g + H / 2), 0); put(d * (g + w / 2), 0, 0); });
      sides.forEach(([sx, sy]) => put(sx * (w / 2 + 0.3 * h), sy * (H / 2 + Math.max(g, 2.4 * h)), 0.1)); // clear of a label under the pipe
      [2, 4, 7].forEach((k) => sides.concat([[0, 1], [0, -1]]).forEach(([sx, sy]) => put(sx * (g + k * h + w / 2), sy * (g + k * h + H / 2), k / 2, true)));
      return places;
    };
    // Rows along a line: half above and half below it (split), or all on one side; as far from its bends as possible
    const alongLine = (pts, rows) => (h) => {
      const w = widthOf(rows, h), H = rows.length * 1.4 * h, places = [];
      const segs = pts.slice(1).map((q, i) => ({ p: pts[i], q, L: Math.hypot(q.x - pts[i].x, q.y - pts[i].y) })).filter((g) => g.L > 0).sort((a, b) => b.L - a.L).slice(0, 2);
      segs.forEach((g, i) => {
        let rot = Math.atan2(g.q.y - g.p.y, g.q.x - g.p.x);
        if (rot > Math.PI / 2 + 1e-6) rot -= Math.PI; else if (rot <= -Math.PI / 2 + 1e-6) rot += Math.PI; // never upside down
        const nx = -Math.sin(rot), ny = Math.cos(rot);
        const put = (t, side, extra, leader) => places.push({ x: g.p.x + (g.q.x - g.p.x) * t + nx * side, y: g.p.y + (g.q.y - g.p.y) * t + ny * side, w, h: side ? H : H + 0.9 * h, rot, split: !side, extra: extra + i * 0.5, leader });
        const tries = [0.5, 0.35, 0.65, 0.2, 0.8].filter((t) => t === 0.5 || g.L > w * 0.6);
        if (rows.length > 1) tries.forEach((t) => put(t, 0, 0));
        [1, -1].forEach((d) => tries.forEach((t) => put(t, d * (H / 2 + 0.45 * h), rows.length > 1 ? 0.2 : 0)));
        [2.2, 3.6, 5].forEach((k) => [1, -1].forEach((d) => tries.forEach((t) => put(t, d * k * H, k * 0.7, true))));
      });
      return places;
    };

    // Pipes / conduits: [number, size, slope] above, [length, velocity] below
    const pipeRows = (l) => {
      const lr = results && results.linkResults ? results.linkResults[l.id] : null;
      if (l.type !== 'pipe') return [asciiOnly(`${l.label} (${l.valveType || l.type})`)];
      // The slope as designed; from the levels where they have been changed since
      const set = /^1:(\d+)$/.exec(String(l.slope || '')), real = lr && lr.slope > 1e-6 ? 1 / lr.slope : 0;
      const slope = !isSewer || !(set || real) ? '' : ` 1:${set && (!real || Math.abs(Number(set[1]) / real - 1) < 0.03) ? set[1] : Math.round(real)}`;
      return [asciiOnly(`${l.label} D${l.diameter}${slope}`), `L${Math.round(l.length || 0)}${lr && lr.velocity != null ? ` V${fmt(lr.velocity, 1)}` : ''}`];
    };
    const drawn = [];
    links.forEach((l) => {
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (!a || !b) return;
      const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b]).map((q) => toXY(q.x, q.y));
      drawn.push({ l, a, b, pts, rows: pipeRows(l), len: pts.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - pts[i].x, q.y - pts[i].y), 0) });
    });
    // One text height for the whole plan: 2.4, smaller where the usual pipe is too short for its label
    const midOf = (v) => (v.length ? v.slice().sort((x, y) => x - y)[Math.floor(v.length / 2)] : 0);
    const textH = drawn.length ? Math.max(1.2, Math.min(2.4, 0.95 * midOf(drawn.map((d) => d.len)) / (CHAR_W * midOf(drawn.map((d) => d.rows[0].length))))) : 2.4;
    const placer = labelPlacer(textH * 12);
    // The ring of a junction: 2.2 beside letters of 2.4, smaller along with them, or it takes the room of the labels
    const ringR = Math.min(2.2, textH * 0.6);

    // Half way along a pipe, and its direction there
    const middleOf = (pts, len) => {
      const step = (k) => Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y);
      let i = 0, left = len / 2;
      while (i < pts.length - 2 && left > step(i)) left -= step(i++);
      const L = step(i) || 1, ux = (pts[i + 1].x - pts[i].x) / L, uy = (pts[i + 1].y - pts[i].y) / L;
      return { x: pts[i].x + ux * left, y: pts[i].y + uy * left, ux, uy };
    };

    // 1. Pipes / Conduits
    drawn.forEach(({ l, a, b, pts, rows, len }) => {
      const sl = l.type === 'pipe' ? sizeLayer(l.diameter, l.material, isSewer) : { name: 'WL_VALVES', aci: 6 };
      for (let i = 0; i < pts.length - 1; i++) {
        write.line(sl.name, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, sl.aci);
        placer.addLine(pts[i], pts[i + 1], PIPE, l.id);
      }
      const dir = isSewer && l.type === 'pipe' ? sewerFlowDir(l, a, b, results) : 0;
      if (dir) { // arrow head in the middle of the sewer
        const { x, y, ux, uy } = middleOf(pts, len), half = Math.min(textH, len * 0.3) * 0.7 * dir;
        const tip = [x + ux * half, y + uy * half], back = [x - ux * half, y - uy * half], e = Math.abs(half) * 0.55;
        const c1 = [back[0] - uy * e, back[1] + ux * e], c2 = [back[0] + uy * e, back[1] - ux * e];
        out.push('0', 'SOLID', '8', 'WL_FLOW', '62', '5');
        [tip, c1, c2, c2].forEach((q, n) => out.push(`1${n}`, X(q[0]).toFixed(3), `2${n}`, Y(q[1]).toFixed(3), `3${n}`, '0.0'));
      }
      const half = middleOf(pts, len);
      write.text('WL_DATA', half.x, half.y, 0.05, `WLP|${l.label || l.id}`, 0, 8);
      jobs.push({ rank: 2, layer: 'WL_LABELS', aci: 7, h: textH, rows, at: alongLine(pts, rows), own: l.id, from: half });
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
        write.circle('WL_NODES', nx, ny, ringR, 3);
        // For reading the plan back: in a crowded place nobody can tell whose a label is, so the name stands here once more
        write.text('WL_DATA', nx, ny, 0.05, `WLN|${n.label || n.id}`, 0, 8);
        placer.add({ x: nx, y: ny, w: 2 * ringR, h: 2 * ringR, rot: 0 }, RING, `ring ${n.id}`);
        const info = isSewer
          ? [n.label, `GL:${fmt(n.elevation, 2)}`, `IL:${fmt(n.il ?? (n.elevation - 1.2), 2)}`]
          : [n.label, `GL:${fmt(n.elevation, 1)}`].concat(nr && nr.pressure != null ? [`P:${fmt(nr.pressure, 1)}m`] : []);
        const rows = info.map(asciiOnly);
        jobs.push({ rank: 3, layer: 'WL_LABELS', aci: 7, h: textH, rows, at: besidePoint(nx, ny, ringR, rows), from: pOut, ring: ringR });
      } else {
        write.circle('WL_SOURCES', nx, ny, 5.5, 5);
        write.circle('WL_SOURCES', nx, ny, 3.2, 5);
        placer.add({ x: nx, y: ny, w: 11, h: 11, rot: 0 }, RING, `ring ${n.id}`);
        const rows = [asciiOnly(`${n.label} (${n.ohtCapKl ? n.ohtCapKl + ' KL' : n.type.toUpperCase()})`)];
        jobs.push({ rank: 0, layer: 'WL_SOURCES', aci: 5, h: 3.2, rows, at: besidePoint(nx, ny, 5.5, rows), from: pOut, ring: 5.5 });
      }
    });

    // 2B. Tubewells & Rising Mains (WL_TUBEWELLS / WL_RISING_MAIN)
    (network.risingMains || []).forEach((rm) => {
      const pts = rm.points || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = toXY(pts[i].x, pts[i].y), p2 = toXY(pts[i + 1].x, pts[i + 1].y);
        write.line('WL_RISING_MAIN', p1.x, p1.y, p2.x, p2.y, 6);
      }
      if (pts.length >= 2) {
        const line = pts.map((q) => toXY(q.x, q.y)), rows = [asciiOnly(`RM D${rm.diameterMm || 200} ${rm.material || 'DI'} (${rm.lengthM || 0}m)`)], own = `rising ${rm.id || jobs.length}`;
        line.slice(1).forEach((q, i) => placer.addLine(line[i], q, PIPE, own));
        jobs.push({ rank: 1, layer: 'WL_RISING_MAIN', aci: 6, h: textH, rows, at: alongLine(line, rows), own, from: line[Math.floor(line.length / 2)] });
      }
    });
    (network.tubewells || []).forEach((tw) => {
      const tp = toXY(tw.x, tw.y);
      write.circle('WL_TUBEWELLS', tp.x, tp.y, 3.8, 6);
      write.circle('WL_TUBEWELLS', tp.x, tp.y, 1.8, 6);
      placer.add({ x: tp.x, y: tp.y, w: 7.6, h: 7.6, rot: 0 }, RING, `ring ${tw.id || tw.label}`);
      const rows = [asciiOnly(`${tw.label} (${tw.dischargeLpm || 1500} LPM)`)];
      jobs.push({ rank: 0, layer: 'WL_TUBEWELLS', aci: 6, h: 2.5, rows, at: besidePoint(tp.x, tp.y, 3.8, rows), from: tp, ring: 3.8 });
    });

    // 3. Auto-Generated OZ / DMA / Sewer Sub-Zone Boundaries, Labels & Closed Boundary Valves
    const zInfo = resolveZoningList(o.zoning, o.sewerSelectedOpt);
    const zAciPalette = [4, 3, 30, 6, 5, 1, 2, 140];
    // The name of a zone: somewhere near the middle of the zone, on open ground if there is any
    const aroundSpot = (x, y, rows) => (h) => {
      const w = widthOf(rows, h), places = [];
      for (let ring = 0; ring <= 6; ring++) {
        for (let k = 0; k < Math.max(1, ring * 6); k++) {
          const t = (2 * Math.PI * k) / Math.max(1, ring * 6);
          places.push({ x: x + ring * 3 * h * 1.6 * Math.cos(t), y: y + ring * 3 * h * Math.sin(t), w, h: 1.4 * h, rot: 0, extra: ring * 0.3 });
        }
      }
      return places;
    };
    zInfo.zones.forEach((z, idx) => {
      const aci = zAciPalette[idx % zAciPalette.length];
      const rings = (Array.isArray(z.rings) && z.rings.length) ? z.rings : (Array.isArray(z.hull) && z.hull.length >= 3 ? [z.hull] : []);
      rings.forEach((ring) => {
        const mapped = ring.map((p) => toXY(p.x, p.y));
        write.poly('WL_OZ_BOUNDARY', mapped, aci, 'CONTINUOUS');
      });
      if (z.labelPt) {
        const lp = toXY(z.labelPt.x, z.labelPt.y);
        const zLbl = zInfo.isSewerZones
          ? `${z.zoneId} | ${z.outfallType || 'Basin'} | MaxD ${z.maxDepthM || 0}m`
          : `${z.zoneId} | ${z.ohtKl || 0} KL @${z.stagingM || 18}m | Pop ${z.pop || 0}`;
        const rows = [asciiOnly(zLbl)];
        jobs.push({ rank: 1, layer: 'WL_ZONE_LABELS', aci, h: 4.2, rows, at: aroundSpot(lp.x, lp.y, rows) });
      }
      if (Array.isArray(z.dmas) && z.dmas.length > 1) {
        z.dmas.forEach((dma) => {
          const dRings = (Array.isArray(dma.rings) && dma.rings.length) ? dma.rings : (Array.isArray(dma.hull) && dma.hull.length >= 3 ? [dma.hull] : []);
          dRings.forEach((ring) => {
            const mapped = ring.map((p) => toXY(p.x, p.y));
            write.poly('WL_DMA_BOUNDARY', mapped, aci, 'DASHED');
          });
          if (dma.labelPt) {
            const dp = toXY(dma.labelPt.x, dma.labelPt.y);
            const rows = [asciiOnly(`${dma.dmaId} (${dma.hsc || 0} HSC)`)];
            jobs.push({ rank: 1, layer: 'WL_ZONE_LABELS', aci, h: 3.0, rows, at: aroundSpot(dp.x, dp.y, rows) });
          }
        });
      }
    });
    zInfo.valves.forEach((v) => {
      const vp = toXY(v.x, v.y);
      const r = 3.2;
      const vAci = v.kind === 'OZ' ? 1 : 30;
      write.circle('WL_ZONE_VALVES', vp.x, vp.y, r, vAci);
      write.line('WL_ZONE_VALVES', vp.x - r * 0.7, vp.y - r * 0.7, vp.x + r * 0.7, vp.y + r * 0.7, vAci);
      write.line('WL_ZONE_VALVES', vp.x - r * 0.7, vp.y + r * 0.7, vp.x + r * 0.7, vp.y - r * 0.7, vAci);
    });

    // 4. Manual Zone Loops & Barriers
    (network.zonePolys || []).forEach((zp) => {
      const pts = zp.points || [];
      if (pts.length >= 3) {
        write.poly('WL_ZONES', pts.map((p) => toXY(p.x, p.y)), 4, 'CONTINUOUS');
      }
    });
    (network.barriers || []).forEach((br) => {
      const pts = br.points || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = toXY(pts[i].x, pts[i].y), p2 = toXY(pts[i + 1].x, pts[i + 1].y);
        write.line('WL_BARRIERS', p1.x, p1.y, p2.x, p2.y, 1);
      }
    });

    // 5. Labels: sources first, then zones and rising mains, pipes and last the junctions, which have the most places to go to
    let textNo = 0;
    jobs.sort((a, b) => a.rank - b.rank).forEach((j) => {
      const n = j.rows.length, places = [];
      // Smaller letters at the thing itself come before a leader line: on a crowded plan leaders cross more than they explain
      (j.rank >= 2 ? [1, 0.75, 0.55, 0.42] : [1]).forEach((f, k) => {
        const h = j.h * f;
        j.at(h).forEach((pl) => { pl.textH = h; pl.extra = (pl.extra || 0) + k + (pl.leader && j.rank >= 2 ? 6 : 0); places.push(pl); });
      });
      const boxesOf = (pl) => {
        const h = pl.textH;
        pl.nx = -Math.sin(pl.rot); pl.ny = Math.cos(pl.rot);
        return j.rows.map((row, i) => {
          const up = ((n - 1) / 2 - i) * 1.4 * h + (pl.split ? (i < n / 2 ? 0.25 : -0.25) * h : 0);
          return { x: pl.x + pl.nx * up, y: pl.y + pl.ny * up, w: CHAR_W * h * row.length, h: 1.3 * h, rot: pl.rot };
        });
      };
      const pl = placer.best(places.sort((a, b) => a.extra - b.extra), boxesOf, j.own);
      if (!pl) return;
      j.rows.forEach((row, i) => {
        write.label(j.layer, pl.boxes[i].x, pl.boxes[i].y, pl.textH, row, pl.rot, j.aci);
        placer.add(pl.boxes[i], TEXT, `text ${textNo++}`);
        const b = pl.boxes[i];
        minOutY = Math.min(minOutY, b.y - (Math.abs(Math.sin(pl.rot)) * b.w + Math.abs(Math.cos(pl.rot)) * b.h) / 2);
      });
      if (pl.leader && j.from) {
        // from the edge of the ring to the middle of the side of the label that faces it
        const side = Math.sign((j.from.x - pl.x) * pl.nx + (j.from.y - pl.y) * pl.ny) || 1;
        const q = { x: pl.x + pl.nx * side * pl.h / 2, y: pl.y + pl.ny * side * pl.h / 2 }, L = Math.hypot(q.x - j.from.x, q.y - j.from.y), f = Math.min(1, (j.ring || 0) / (L || 1));
        write.line('WL_LEADERS', j.from.x + (q.x - j.from.x) * f, j.from.y + (q.y - j.from.y) * f, q.x, q.y, 8);
      }
    });

    if (Number.isFinite(minOutX) && drawn.length) { // below every label
      write.text('WL_LABELS', minOutX, minOutY - 12, 3.2, useUtm ? `CRS: WGS84 / UTM ZONE ${utmZone}${utmHemi} (METERS - GEOREFERENCED BY WATERLITE)`
        : frame.unknown ? 'SCALE NOT KNOWN: NEITHER THE DRAWING NOR THE WRITTEN LENGTHS ARE TRUE METRES'
          : frame.toScale ? 'DRAWN TO THE WRITTEN LENGTHS: 1 UNIT = 1 M' : 'NOT TO SCALE: USE THE WRITTEN LENGTHS', 0, 4);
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
    if (isSewer && !(o.endNodeId && nodeMap.has(o.endNodeId))) {
      // Down the sewers, the way the sewage flows: from the head with the longest way to its outfall (or the given manhole)
      const down = new Map();
      links.forEach((l) => {
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        if (!a || !b || a === b) return;
        const lr = results && results.linkResults ? results.linkResults[l.id] : null, q = num(lr && lr.flowLps, 0);
        const back = sewerFlowDir(l, a, b, results) < 0, from = back ? b.id : a.id, had = down.get(from);
        if (!had || Math.abs(q) > had.q) down.set(from, { to: back ? a.id : b.id, link: l, q: Math.abs(q) });
      });
      const wayFrom = (id) => {
        const way = { ids: [id], links: [], len: 0 }, seen = new Set([id]);
        for (let d = down.get(id); d && !seen.has(d.to); d = down.get(d.to)) { seen.add(d.to); way.ids.push(d.to); way.links.push(d.link); way.len += Math.max(1, num(d.link.length, 50)); }
        return way;
      };
      const fed = new Set(Array.from(down.values(), (d) => d.to));
      let best = o.startNodeId && nodeMap.has(o.startNodeId) ? wayFrom(o.startNodeId) : null;
      if (!best) nodes.forEach((n) => { if (down.has(n.id) && !fed.has(n.id)) { const w = wayFrom(n.id); if (!best || w.len > best.len) best = w; } });
      if (best) { pathNodes = best.ids.map((id) => nodeMap.get(id)); pathLinks = best.links; }
    }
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
        // The sewer may come in above the invert of the manhole (drop): then its own slope counts, not the fall between inverts
        const own = isSewer ? /^1:(\d+)$/.exec(String(l.slope || '')) : null, arriveIl = own ? prevSt.il - len / Number(own[1]) : null;
        const drops = arriveIl != null && arriveIl > il + 0.02;
        const slope = arriveIl != null && arriveIl > il - 0.02 ? 1 / Number(own[1]) : Math.abs(prevSt.il - il) / len;
        const slopeRatio = slope > 1e-5 ? `1:${Math.round(1 / slope)}` : 'Flat';
        segments.push({
          id: l.id, label: l.label, length: len, diameter: l.diameter || 200,
          material: l.material || (isSewer ? 'RCC NP3' : 'DI'),
          slopeRatio,
          endIl: drops ? Number(arriveIl.toFixed(3)) : il,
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
        const endIl = seg.endIl != null ? seg.endIl : s.il;
        dxfLine(out, 'LSEC_PIPE', xOf(p.chainage), yOf(p.il), x, yOf(endIl), 1);
        if (endIl > s.il) dxfLine(out, 'LSEC_PIPE', x, yOf(endIl), x, yOf(s.il), 1); // drop manhole
        if (p.hgl != null && s.hgl != null) {
          dxfLine(out, 'LSEC_HGL', xOf(p.chainage), yOf(p.hgl), x, yOf(s.hgl), 5);
        }
        const mx = (xOf(p.chainage) + x) * 0.5;
        const between = (y, txt, aci) => dxfLabel(out, 'LSEC_TEXT', mx, y, Math.min(2.4, 0.95 * (x - xOf(p.chainage)) / (CHAR_W * txt.length)), txt, 0, aci);
        between(-66.8, asciiOnly(`D${seg.diameter} ${seg.material}`), 7);
        between(-78.8, prof.isSewer ? `${seg.slopeRatio} d/D=${seg.depthRatio != null ? fmt(seg.depthRatio, 2) : '-'}` : `P=${s.pressure != null ? s.pressure.toFixed(1) : '-'}m`, 5);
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
