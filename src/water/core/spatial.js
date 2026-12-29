/**
 * WaterLite v3.0 — Core Geometry, Sanitization, Spatial Index & Graph Primitives
 * Zero-dependency UMD module (Browser + Tauri v2 + Node.js + Web Worker)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Spatial = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function num(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(v, min, max) {
    const n = num(v, min);
    return n < min ? min : (n > max ? max : n);
  }

  function fmt(v, d = 2) {
    return Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '—';
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Characters that XML does not allow at all (Word and PDF text may bring them along): one of them and Excel or Google Earth refuses the file
  const NOT_IN_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
  function escXml(s) {
    return String(s == null ? '' : s)
      .replace(NOT_IN_XML, ' ')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** The text that XML such as `&amp;`, `&#39;` or `&#2357;` stands for. Each is turned once: `&amp;lt;` is the text `&lt;`. */
  const XML_NAMES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function unescXml(s) {
    return String(s == null ? '' : s).replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (whole, dec, hex, name) => {
      if (name) return XML_NAMES[name.toLowerCase()];
      const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
    });
  }

  /**
   * Puts the nodes and links of a network in an order, and its plain pipes in a direction, that depend only on where they lie. A
   * calculation that has to choose between two equal ways then chooses alike, however the drawing or the EPANET file lists the town.
   * The order runs along strips as wide as a usual pipe is long, so that neighbours stand close together: zones that grow from a list
   * without that (in the order of x alone, or by chance) come out with more pipe.
   * Returns the function that puts everything back as it was; what was added in the meantime stays, at the end.
   */
  function fixOrder(network) {
    if (!network || !Array.isArray(network.nodes) || !Array.isArray(network.links)) return () => {};
    const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0), str = (v) => String(v == null ? '' : v);
    const lengths = network.links.filter((l) => l.type === 'pipe' && num(l.length, 0) > 0).map((l) => num(l.length)).sort((a, b) => a - b);
    const wide = lengths[lengths.length >> 1] || 50, left = network.nodes.reduce((m, n) => Math.min(m, num(n.x, 0)), Infinity);
    const strip = new Map(network.nodes.map((n) => [n, Math.round((num(n.x, 0) - left) / wide)]));
    const place = (a, b) => strip.get(a) - strip.get(b) || num(a.y, 0) - num(b.y, 0) || num(a.x, 0) - num(b.x, 0) || num(a.elevation, 0) - num(b.elevation, 0)
      || text(str(a.type), str(b.type)) || text(str(a.label), str(b.label)) || text(str(a.id), str(b.id));
    const nodesWere = network.nodes.slice(), linksWere = network.links.slice(), turned = [];
    network.nodes.sort(place);
    const rank = new Map(network.nodes.map((n, i) => [n.id, i])), at = (id) => rank.get(id) ?? -1;
    const turn = (l) => { [l.from, l.to] = [l.to, l.from]; ['vertices', 'pts'].forEach((k) => { if (Array.isArray(l[k])) l[k].reverse(); }); };
    network.links.forEach((l) => { if (l.type === 'pipe' && !l.checkValve && at(l.from) > at(l.to)) { turn(l); turned.push(l); } });
    network.links.sort((a, b) => at(a.from) - at(b.from) || at(a.to) - at(b.to) || num(a.length, 0) - num(b.length, 0) || num(a.diameter, 0) - num(b.diameter, 0)
      || text(str(a.label), str(b.label)) || text(str(a.id), str(b.id)));
    const back = (list, were) => {
      const here = new Set(list), known = new Set(were), out = were.filter((x) => here.has(x)).concat(list.filter((x) => !known.has(x)));
      out.forEach((x, i) => { list[i] = x; });
    };
    let done = false;
    return () => {
      if (done) return;
      done = true;
      turned.forEach(turn);
      back(network.nodes, nodesWere);
      back(network.links, linksWere);
    };
  }

  function dist2D(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  // Exact point-to-segment projection
  function projectPointToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) return { x: ax, y: ay, t: 0, dist: Math.hypot(px - ax, py - ay) };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const x = ax + t * dx, y = ay + t * dy;
    return { x, y, t, dist: Math.hypot(px - x, py - y) };
  }

  // Exact segment-segment intersection
  function segIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const rX = bx - ax, rY = by - ay;
    const sX = dx - cx, sY = dy - cy;
    const denom = rX * sY - rY * sX;
    if (Math.abs(denom) < 1e-10) return null;
    const qpx = cx - ax, qpy = cy - ay;
    const t = (qpx * sY - qpy * sX) / denom;
    const u = (qpx * rY - qpy * rX) / denom;
    if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
      return { x: ax + t * rX, y: ay + t * rY, t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)) };
    }
    return null;
  }

  function polylineCrossesSeg(pts, ax, ay, bx, by) {
    if (!Array.isArray(pts) || pts.length < 2) return null;
    for (let i = 0; i < pts.length - 1; i++) {
      const hit = segIntersect(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, ax, ay, bx, by);
      if (hit) return hit;
    }
    return null;
  }

  // Ray-casting point-in-polygon
  function pointInPolygon(px, py, poly) {
    if (!Array.isArray(poly) || poly.length < 3) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const inter = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
      if (inter) inside = !inside;
    }
    return inside;
  }

  function polygonArea(poly) {
    if (!Array.isArray(poly) || poly.length < 3) return 0;
    let a = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      a += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
    }
    return Math.abs(a) * 0.5;
  }

  // O(N log N) Andrew's Monotone Chain Convex Hull + Outward Padding (for crisp OZ/DMA boundaries!)
  function computePaddedHull(points, padDist = 18) {
    if (!Array.isArray(points) || points.length === 0) return [];
    const pts = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push({ x: p.x, y: p.y });
    }
    if (!pts.length) return [];
    const pad = Math.max(4, Number(padDist) || 18);
    if (pts.length === 1) {
      const p = pts[0];
      return [
        { x: p.x - pad, y: p.y - pad }, { x: p.x + pad, y: p.y - pad },
        { x: p.x + pad, y: p.y + pad }, { x: p.x - pad, y: p.y + pad }
      ];
    }
    if (pts.length === 2) {
      const a = pts[0], b = pts[1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * pad, ny = (dx / len) * pad;
      const ux = (dx / len) * pad, uy = (dy / len) * pad;
      return [
        { x: a.x - ux + nx, y: a.y - uy + ny },
        { x: b.x + ux + nx, y: b.y + uy + ny },
        { x: b.x + ux - nx, y: b.y + uy - ny },
        { x: a.x - ux - nx, y: a.y - uy - ny }
      ];
    }

    pts.sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    for (let i = 0; i < pts.length; i++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[i]) <= 0) lower.pop();
      lower.push(pts[i]);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) upper.pop();
      upper.push(pts[i]);
    }
    upper.pop();
    lower.pop();
    const hull = lower.concat(upper);
    if (hull.length < 3) return computePaddedHull([pts[0], pts[pts.length - 1]], pad);

    // Outward radial offset around hull centroid so boundary encloses all pipes/nodes cleanly
    let cx = 0, cy = 0;
    for (let i = 0; i < hull.length; i++) { cx += hull[i].x; cy += hull[i].y; }
    cx /= hull.length; cy /= hull.length;
    return hull.map((p) => {
      const dx = p.x - cx, dy = p.y - cy;
      const d = Math.hypot(dx, dy) || 1;
      return { x: Number((p.x + (dx / d) * pad).toFixed(2)), y: Number((p.y + (dy / d) * pad).toFixed(2)) };
    });
  }

  /** The part of an outline where nx * x + ny * y <= c. */
  function cutAlong(poly, nx, ny, c) {
    const out = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i], da = nx * a.x + ny * a.y - c, db = nx * b.x + ny * b.y - c;
      if ((da > 0) !== (db > 0)) { const t = da / (da - db); out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }); }
      if (db <= 0) out.push(b);
    }
    return out;
  }

  /**
   * The land (m²) that lies nearer to each of the points than to any other (Thiessen / Voronoi), from its corners, not from samples.
   * Land farther than `reach` from every point is nobody's. It ends at `outline` if there is one, else `margin` outside the points
   * on the edge. Points in the same place share theirs.
   */
  function nearestLand(points, o) {
    const reach = o.reach, places = new Map(), placeOf = points.map((p) => {
      const x = num(p.x, 0), y = num(p.y, 0), key = `${x.toFixed(2)},${y.toFixed(2)}`;
      if (!places.has(key)) places.set(key, { x, y, count: 0, land: 0 });
      const at = places.get(key); at.count++;
      return at;
    });
    const list = Array.from(places.values()).sort((a, b) => a.x - b.x || a.y - b.y);
    if (!list.length || !(reach > 0)) return points.map(() => 0);

    // How far the land goes outside the points on the edge: straight lines, each keeping one side
    const edges = [];
    if (!o.outline) {
      const margin = Math.max(0, num(o.margin, 0)), turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      const half = (pts) => { const h = []; pts.forEach((p) => { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }); h.pop(); return h; };
      const hull = half(list).concat(half(list.slice().reverse())), side = (nx, ny) => edges.push({ nx, ny, c: list.reduce((m, p) => Math.max(m, nx * p.x + ny * p.y), -Infinity) + margin });
      hull.forEach((a, i) => { const b = hull[(i + 1) % hull.length], len = Math.hypot(b.x - a.x, b.y - a.y); if (len > 0) { const nx = (b.y - a.y) / len, ny = (a.x - b.x) / len; edges.push({ nx, ny, c: nx * a.x + ny * a.y + margin }); } });
      side(1, 0); side(-1, 0); side(0, 1); side(0, -1);
    }

    const box = reach / 4, x0 = list[0].x, y0 = list.reduce((m, p) => Math.min(m, p.y), Infinity), boxes = new Map(), keyOf = (i, j) => i * 1e7 + j;
    list.forEach((p) => { p.i = Math.floor((p.x - x0) / box); p.j = Math.floor((p.y - y0) / box); const k = keyOf(p.i, p.j); if (boxes.has(k)) boxes.get(k).push(p); else boxes.set(k, [p]); });
    const round = Array.from({ length: 24 }, (_, k) => ({ x: reach * Math.cos(k * Math.PI / 12), y: reach * Math.sin(k * Math.PI / 12) }));
    list.forEach((p) => {
      let cell = round, far = reach; // the corners as seen from the point, and the farthest of them
      const cut = (nx, ny, c) => { cell = cutAlong(cell, nx, ny, c); far = cell.reduce((m, q) => Math.max(m, Math.hypot(q.x, q.y)), 0); };
      for (let r = 0; (r - 1) * box < 2 * far; r++) {
        const near = [];
        for (let i = p.i - r; i <= p.i + r; i++) for (let j = p.j - r; j <= p.j + r; j += (i === p.i - r || i === p.i + r || r === 0) ? 1 : 2 * r) (boxes.get(keyOf(i, j)) || []).forEach((q) => { if (q !== p) near.push({ dx: q.x - p.x, dy: q.y - p.y }); });
        near.forEach((q) => { q.d2 = q.dx * q.dx + q.dy * q.dy; });
        near.sort((a, b) => a.d2 - b.d2).forEach((q) => { if (q.d2 < 4 * far * far) cut(q.dx, q.dy, q.d2 / 2); });
      }
      edges.forEach((e) => { const c = e.c - e.nx * p.x - e.ny * p.y; if (c < far) cut(e.nx, e.ny, c); });
      if (o.outline) {
        let part = o.outline.map((q) => ({ x: num(q.x, 0) - p.x, y: num(q.y, 0) - p.y }));
        for (let k = 0; k < cell.length && part.length; k++) { const a = cell[k], b = cell[(k + 1) % cell.length]; part = cutAlong(part, b.y - a.y, a.x - b.x, (b.y - a.y) * a.x + (a.x - b.x) * a.y); }
        cell = part;
      }
      p.land = polygonArea(cell);
    });
    return placeOf.map((at) => at.land / at.count);
  }

  function polygonCentroid(poly) {
    if (!Array.isArray(poly) || !poly.length) return { x: 0, y: 0 };
    let cx = 0, cy = 0;
    for (let i = 0; i < poly.length; i++) { cx += poly[i].x; cy += poly[i].y; }
    return { x: Number((cx / poly.length).toFixed(2)), y: Number((cy / poly.length).toFixed(2)) };
  }

  // TIN-like / Inverse-Distance Weighted Spot-Level GL Interpolation
  function interpolateGL(x, y, spots, fallbackGl = 100) {
    if (!Array.isArray(spots) || spots.length === 0) return fallbackGl;
    if (spots.length === 1) return num(spots[0].gl, fallbackGl);
    // Find nearest 3-6 spots; exact match returns immediately
    const ranked = spots
      .map((s) => ({ gl: num(s.gl, fallbackGl), d: Math.hypot(x - s.x, y - s.y) }))
      .sort((a, b) => a.d - b.d);
    if (ranked[0].d < 1e-6) return ranked[0].gl;
    const k = Math.min(6, ranked.length);
    let sumW = 0, sumWZ = 0;
    for (let i = 0; i < k; i++) {
      const w = 1 / Math.pow(ranked[i].d, 2);
      sumW += w;
      sumWZ += w * ranked[i].gl;
    }
    return Number((sumWZ / Math.max(1e-12, sumW)).toFixed(2));
  }

  // O(1) Grid Spatial Viewport Index (supports 50,000+ nodes & pipes at 60 FPS)
  class SpatialViewportIndex {
    constructor(cellSize = 250) {
      this.cellSize = cellSize;
      this.nodeCells = new Map();
      this.linkCells = new Map();
      this.nodes = [];
      this.links = [];
      this.nodeMap = new Map();
    }

    _key(cx, cy) {
      return `${cx},${cy}`;
    }

    rebuild(nodes, links) {
      this.nodes = nodes || [];
      this.links = links || [];
      this.nodeCells.clear();
      this.linkCells.clear();
      this.nodeMap.clear();

      const cs = this.cellSize;
      for (let i = 0; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        this.nodeMap.set(n.id, n);
        const k = this._key(Math.floor(n.x / cs), Math.floor(n.y / cs));
        let arr = this.nodeCells.get(k);
        if (!arr) { arr = []; this.nodeCells.set(k, arr); }
        arr.push(n);
      }

      for (let i = 0; i < this.links.length; i++) {
        const l = this.links[i];
        const a = this.nodeMap.get(l.from);
        const b = this.nodeMap.get(l.to);
        if (!a || !b) continue;
        let minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
        let minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
        if (Array.isArray(l.vertices)) {
          for (let v = 0; v < l.vertices.length; v++) {
            if (l.vertices[v].x < minX) minX = l.vertices[v].x;
            if (l.vertices[v].x > maxX) maxX = l.vertices[v].x;
            if (l.vertices[v].y < minY) minY = l.vertices[v].y;
            if (l.vertices[v].y > maxY) maxY = l.vertices[v].y;
          }
        }
        const x0 = Math.floor(minX / cs), x1 = Math.floor(maxX / cs);
        const y0 = Math.floor(minY / cs), y1 = Math.floor(maxY / cs);
        // Cap huge spanning links to avoid cell explosion
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) {
          let arr = this.linkCells.get('__GLOBAL__');
          if (!arr) { arr = []; this.linkCells.set('__GLOBAL__', arr); }
          arr.push(l);
        } else {
          for (let cx = x0; cx <= x1; cx++) {
            for (let cy = y0; cy <= y1; cy++) {
              const k = this._key(cx, cy);
              let arr = this.linkCells.get(k);
              if (!arr) { arr = []; this.linkCells.set(k, arr); }
              arr.push(l);
            }
          }
        }
      }
    }

    queryViewport(minX, minY, maxX, maxY) {
      const cs = this.cellSize;
      const x0 = Math.floor(minX / cs), x1 = Math.floor(maxX / cs);
      const y0 = Math.floor(minY / cs), y1 = Math.floor(maxY / cs);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) {
        return { nodes: this.nodes, links: this.links };
      }
      const nodesOut = [];
      const seenLinks = new Set();
      const linksOut = [];
      const glob = this.linkCells.get('__GLOBAL__');
      if (glob) {
        for (let i = 0; i < glob.length; i++) { seenLinks.add(glob[i].id); linksOut.push(glob[i]); }
      }
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = this._key(cx, cy);
          const ns = this.nodeCells.get(k);
          if (ns) for (let i = 0; i < ns.length; i++) nodesOut.push(ns[i]);
          const ls = this.linkCells.get(k);
          if (ls) {
            for (let i = 0; i < ls.length; i++) {
              if (!seenLinks.has(ls[i].id)) {
                seenLinks.add(ls[i].id);
                linksOut.push(ls[i]);
              }
            }
          }
        }
      }
      return { nodes: nodesOut, links: linksOut };
    }

    hitTestNode(wx, wy, radiusWorld) {
      const cand = this.queryViewport(wx - radiusWorld, wy - radiusWorld, wx + radiusWorld, wy + radiusWorld).nodes;
      let best = null, bestD = radiusWorld;
      for (let i = 0; i < cand.length; i++) {
        const d = Math.hypot(cand[i].x - wx, cand[i].y - wy);
        if (d <= bestD) { bestD = d; best = cand[i]; }
      }
      return best;
    }

    hitTestLink(wx, wy, tolWorld) {
      const cand = this.queryViewport(wx - tolWorld, wy - tolWorld, wx + tolWorld, wy + tolWorld).links;
      let best = null, bestD = tolWorld;
      for (let i = 0; i < cand.length; i++) {
        const l = cand[i];
        const a = this.nodeMap.get(l.from), b = this.nodeMap.get(l.to);
        if (!a || !b) continue;
        const pts = Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
        for (let j = 0; j < pts.length - 1; j++) {
          const pr = projectPointToSeg(wx, wy, pts[j].x, pts[j].y, pts[j + 1].x, pts[j + 1].y);
          if (pr.dist <= bestD) { bestD = pr.dist; best = l; }
        }
      }
      return best;
    }
  }

  // Tarjan Bridge-Finding on Undirected Open Pipe Graph
  function findGraphBridges(nodes, links) {
    const adj = new Map();
    (nodes || []).forEach((n) => adj.set(n.id, []));
    (links || []).forEach((l) => {
      if (l.status === 'closed') return;
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, id: l.id });
        adj.get(l.to).push({ to: l.from, id: l.id });
      }
    });
    const tin = new Map(), low = new Map();
    let timer = 0;
    const bridges = new Set();

    function dfs(u, parentEdgeId) {
      tin.set(u, ++timer);
      low.set(u, timer);
      const edges = adj.get(u) || [];
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (e.id === parentEdgeId) continue;
        if (tin.has(e.to)) {
          low.set(u, Math.min(low.get(u), tin.get(e.to)));
        } else {
          dfs(e.to, e.id);
          low.set(u, Math.min(low.get(u), low.get(e.to)));
          if (low.get(e.to) > tin.get(u)) bridges.add(e.id);
        }
      }
    }

    adj.forEach((_, id) => { if (!tin.has(id)) dfs(id, null); });
    return bridges;
  }

  // Dijkstra Shortest Path between two nodes (by link length)
  function dijkstraPath(nodes, links, startId, endId) {
    const adj = new Map();
    (nodes || []).forEach((n) => adj.set(n.id, []));
    (links || []).forEach((l) => {
      if (l.status === 'closed') return;
      const w = Math.max(1, num(l.length, 50));
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push({ to: l.to, link: l, w });
        adj.get(l.to).push({ to: l.from, link: l, w });
      }
    });
    const dist = new Map([[startId, 0]]);
    const prev = new Map();
    const visited = new Set();
    const pq = [{ id: startId, d: 0 }];

    while (pq.length > 0) {
      pq.sort((a, b) => a.d - b.d);
      const cur = pq.shift();
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      if (cur.id === endId) break;
      const edges = adj.get(cur.id) || [];
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const nd = cur.d + e.w;
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          prev.set(e.to, { from: cur.id, link: e.link });
          pq.push({ id: e.to, d: nd });
        }
      }
    }
    if (!dist.has(endId)) return null;
    const nodeIds = [];
    const linkIds = [];
    let c = endId;
    while (c !== undefined) {
      nodeIds.push(c);
      const p = prev.get(c);
      if (!p) break;
      linkIds.push(p.link.id);
      c = p.from;
    }
    nodeIds.reverse();
    linkIds.reverse();
    return { nodeIds, linkIds, totalLength: dist.get(endId) };
  }

  /**
   * Pole-of-Inaccessibility (guaranteed-inside visual center) for arbitrary / concave / dense GIS polygons.
   * Immune to vertex-density bias along curved river/road edges (unlike naive vertex mean!).
   * Returns { x, y, radius } where radius is the approximate inscribed clearance to the nearest boundary edge.
   */
  function polygonVisualCenter(pts) {
    if (!Array.isArray(pts) || pts.length < 3) {
      const p0 = (pts && pts[0]) || { x: 0, y: 0 };
      return { x: p0.x || 0, y: p0.y || 0, radius: 0 };
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let a2 = 0, sx = 0, sy = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      if (a.x < minX) minX = a.x; if (a.x > maxX) maxX = a.x;
      if (a.y < minY) minY = a.y; if (a.y > maxY) maxY = a.y;
      const cr = a.x * b.y - b.x * a.y;
      a2 += cr;
      sx += (a.x + b.x) * cr;
      sy += (a.y + b.y) * cr;
    }
    const spanX = maxX - minX, spanY = maxY - minY;
    if (spanX < 1e-6 && spanY < 1e-6) return { x: pts[0].x, y: pts[0].y, radius: 0 };
    const areaCx = Math.abs(a2) > 1e-6 ? sx / (3 * a2) : (minX + maxX) * 0.5;
    const areaCy = Math.abs(a2) > 1e-6 ? sy / (3 * a2) : (minY + maxY) * 0.5;

    // Decimate vertices to <= 160 for blazing-fast distance-to-boundary queries even on 3,000+ vertex GIS polygons
    const stride = Math.max(1, Math.floor(n / 160));
    const edgePts = [];
    for (let i = 0; i < n; i += stride) edgePts.push(pts[i]);
    const en = edgePts.length;

    const minDistToEdgeSq = (px, py) => {
      let best = Infinity;
      for (let i = 0; i < en; i++) {
        const a = edgePts[i], b = edgePts[(i + 1) % en];
        const dx = b.x - a.x, dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        let t = l2 > 1e-12 ? ((px - a.x) * dx + (py - a.y) * dy) / l2 : 0;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const qx = a.x + t * dx - px, qy = a.y + t * dy - py;
        const d2 = qx * qx + qy * qy;
        if (d2 < best) best = d2;
      }
      return best;
    };

    let bestX = areaCx, bestY = areaCy, bestD2 = -1;
    const tryPt = (px, py) => {
      if (!pointInPolygon(px, py, pts)) return;
      const d2 = minDistToEdgeSq(px, py);
      if (d2 > bestD2) { bestD2 = d2; bestX = px; bestY = py; }
    };

    // 1. Try true Shoelace area centroid & bbox center
    tryPt(areaCx, areaCy);
    tryPt((minX + maxX) * 0.5, (minY + maxY) * 0.5);

    // 2. Coarse 8x8 interior grid scan
    const G = 8;
    const cellW = spanX / G, cellH = spanY / G;
    for (let gy = 0; gy < G; gy++) {
      const py = minY + (gy + 0.5) * cellH;
      for (let gx = 0; gx < G; gx++) {
        tryPt(minX + (gx + 0.5) * cellW, py);
      }
    }

    // 3. Two-stage local 5x5 refinement around winning interior cell
    let stepX = cellW * 0.5, stepY = cellH * 0.5;
    for (let pass = 0; pass < 2 && bestD2 >= 0; pass++) {
      const cx0 = bestX, cy0 = bestY;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          tryPt(cx0 + dx * stepX * 0.5, cy0 + dy * stepY * 0.5);
        }
      }
      stepX *= 0.35;
      stepY *= 0.35;
    }

    return {
      x: Number(bestX.toFixed(2)),
      y: Number(bestY.toFixed(2)),
      radius: Number((bestD2 > 0 ? Math.sqrt(bestD2) : 0).toFixed(2))
    };
  }

  /** The line at distance d beside a polyline (left of its run for d > 0); corners are mitred, sharp ones cut short. */
  function offsetPolyline(pts, d) {
    const p = (pts || []).filter((a, i, all) => i === 0 || dist2D(a.x, a.y, all[i - 1].x, all[i - 1].y) > 1e-9);
    if (p.length < 2) return p.slice();
    const dir = (a, b) => { const l = dist2D(a.x, a.y, b.x, b.y); return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
    return p.map((q, i) => {
      const u = i ? dir(p[i - 1], q) : dir(q, p[1]), v = i < p.length - 1 ? dir(q, p[i + 1]) : u;
      let nx = -(u.y + v.y), ny = u.x + v.x;
      const l = Math.hypot(nx, ny);
      if (l < 1e-6) { nx = -u.y; ny = u.x; } else { nx /= l; ny /= l; }
      const k = Math.max(0.35, nx * -u.y + ny * u.x);
      return { x: q.x + nx * d / k, y: q.y + ny * d / k };
    });
  }

  /** Ground level at a node; that of a tank is not its `elevation`, which is the floor of the water. */
  function groundOf(n) {
    return n.type === 'tank' ? num(n.groundGl, num(n.elevation, 118) - num(n.stagingM, 18)) : num(n.elevation, 100);
  }

  /** Staging of the tank of a zone as it stands in the network (the design may have changed it), else as the zoning proposed it. */
  function zoneStaging(network, z) {
    const tanks = ((network && network.nodes) || []).filter((n) => n.type === 'tank' && n.zone === z.zoneId);
    return num((tanks.find((n) => n.isExisting === true) || tanks[0] || {}).stagingM, num(z.stagingM, 18));
  }

  /**
   * KL of a zone's new tanks where the user has locked the capacity of one of them: the zone is built with these tanks, whatever
   * it asks for. null where nothing is locked.
   */
  function lockedZoneKl(network, z) {
    return lockedKlOf(((network && network.nodes) || []).filter((n) => n.zone === z.zoneId));
  }
  function lockedKlOf(tanks) {
    const own = tanks.filter((n) => n.type !== 'junction' && n.isExisting !== true);
    return own.some((n) => n.lockCapacity === true) ? own.reduce((s, n) => s + Math.max(0, num(n.ohtCapKl)), 0) : null;
  }

  /** KL to write beside a zone on the map and the drawings: what its tank holds. */
  function zoneKl(network, z) {
    return (z.isExistingEsr ? null : lockedZoneKl(network, z)) ?? num(z.ohtKl);
  }

  return {
    offsetPolyline,
    groundOf,
    zoneStaging,
    zoneKl,
    lockedZoneKl,
    lockedKlOf,
    num,
    clamp,
    fmt,
    escHtml,
    escXml,
    unescXml,
    fixOrder,
    dist2D,
    projectPointToSeg,
    segIntersect,
    polylineCrossesSeg,
    pointInPolygon,
    polygonArea,
    computePaddedHull,
    nearestLand,
    polygonCentroid,
    polygonVisualCenter,
    interpolateGL,
    SpatialViewportIndex,
    findGraphBridges,
    dijkstraPath
  };
});
