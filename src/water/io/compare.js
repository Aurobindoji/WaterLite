/**
 * WaterLite — the open network against another source:
 *  1) a revised drawing of the same town: which junctions and pipes are the same, what is new, gone or changed, and the
 *     project carried over to the new drawing (tanks, design, demands and closed valves stay);
 *  2) the next sheet of a network that is drawn on several: where the sheets meet, and both as one network;
 *  3) a pipe table (Excel, CSV or EPANET .inp): which pipes differ in length, diameter, material or ends.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Compare = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const need = (name, file) => (root.WL && root.WL[name]) || (typeof require === 'function' ? require(file) : null);
  const keyOf = (label) => String(label == null ? '' : label).toUpperCase().replace(/[\s_]+/g, '');
  const median = (list) => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  // Ground levels worked out by the app, as against those written in the drawing or measured
  const ESTIMATED_GL = new Set(['pipe-interp', 'il+depth', 'il-only', 'idw', 'default', 'missing', 'none', undefined, null, '']);

  /** Both in true metres: a drawing without a scale takes that of the other one. */
  const noScale = (net) => Boolean(net.settings && net.settings.scaleUnknown);
  function sizeOfNew(old, neu, put) {
    const Geo = need('Geo', '../core/geo.js'), fa = Geo.drawingFrame(old.nodes), fb = Geo.drawingFrame(neu.nodes);
    return noScale(old) !== noScale(neu) && fa && fb ? Math.hypot(put.c, put.s) * fa.k / fb.k : 1;
  }
  function evenScales(old, neu, put) {
    const f = sizeOfNew(old, neu, put);
    if (f === 1) return [old, neu];
    const Geo = need('Geo', '../core/geo.js'), copy = (v) => JSON.parse(JSON.stringify(v)), a = copy(old), b = copy(neu);
    if (noScale(neu)) Geo.scaleNetwork(b, f); else Geo.scaleNetwork(a, 1 / f);
    return [a, b];
  }

  // Has the drawing itself given this pipe its diameter? Where it says nothing the reader fills in the usual one.
  const printedSize = (l) => Number(l.diameter) > 0 && l.diaSource !== 'default';

  /** Items by place: near(x, y, r) gives those within r, closest first. */
  function placeIndex(items, cell) {
    const size = Math.max(cell, 1e-6), grid = new Map(), at = (x, y) => `${Math.floor(x / size)},${Math.floor(y / size)}`;
    items.forEach((it) => { const k = at(it.x, it.y); if (grid.has(k)) grid.get(k).push(it); else grid.set(k, [it]); });
    return (x, y, r) => {
      const out = [], n = Math.ceil(r / size), cx = Math.floor(x / size), cy = Math.floor(y / size);
      for (let i = cx - n; i <= cx + n; i++) {
        for (let j = cy - n; j <= cy + n; j++) {
          (grid.get(`${i},${j}`) || []).forEach((it) => { const d = Math.hypot(it.x - x, it.y - y); if (d <= r) out.push({ it, d }); });
        }
      }
      return out.sort((a, b) => a.d - b.d);
    };
  }

  /** Labels that stand only once: key -> node */
  function singleLabels(nodes) {
    const seen = new Map();
    nodes.forEach((n) => { const k = keyOf(n.label); if (k) seen.set(k, seen.has(k) ? null : n); });
    seen.forEach((n, k) => { if (!n) seen.delete(k); });
    return seen;
  }


  // A placement turns, scales and shifts: x' = c x - s y + dx, y' = s x + c y + dy
  const putAt = (p, x, y) => ({ x: p.c * x - p.s * y + p.dx, y: p.s * x + p.c * y + p.dy });
  const turnOf = (p) => Math.atan2(p.s, p.c) * 180 / Math.PI;

  /** The placement that fits the pairs [{ a, b }] best in the sense of least squares (b -> a), or null. */
  function leastSquares(pairs) {
    const n = pairs.length, m = (f) => pairs.reduce((t, p) => t + f(p), 0) / n;
    const ax = m((p) => p.a.x), ay = m((p) => p.a.y), bx = m((p) => p.b.x), by = m((p) => p.b.y);
    let bb = 0, re = 0, im = 0;
    pairs.forEach((p) => { const x = p.b.x - bx, y = p.b.y - by, u = p.a.x - ax, v = p.a.y - ay; bb += x * x + y * y; re += x * u + y * v; im += x * v - y * u; });
    if (!(bb > 1e-9)) return null;
    const c = re / bb, s = im / bb;
    return Math.hypot(c, s) > 0 ? { c, s, dx: ax - c * bx + s * by, dy: ay - s * bx - c * by } : null;
  }

  /**
   * The placement under which most of the pairs [{ a, b }] (b -> a) fall together within `tol`; wrong pairs do no harm.
   * o.scale: the scale where it is known, met within 3 %; o.upright: no turning. Returns { put, pairs } or null.
   */
  function findPlacement(pairs, tol, o) {
    const n = pairs.length, opt = o || {};
    if (n < 2) return null;
    const step = Math.max(1, Math.floor(n / 400)), sample = pairs.filter((_, i) => i % step === 0);
    let best = null, most = 1;
    const tried = new Set();
    // Far pairs give the turn best; near ones are tried too, as a few wrong pairs may lie everywhere
    [Math.floor(n / 2), Math.floor(n / 3), Math.floor(n / 5), 1, 2, 3, 7].filter((d) => d > 0 && !tried.has(d) && tried.add(d)).forEach((d) => {
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 150))) {
        const j = (i + d) % n, p = pairs[i], q = pairs[j];
        if (i === j || Math.hypot(p.b.x - q.b.x, p.b.y - q.b.y) < 4 * tol) continue;
        const put = leastSquares([p, q]);
        if (!put || (opt.scale && Math.abs(Math.hypot(put.c, put.s) / opt.scale - 1) > 0.03) || (opt.upright && Math.abs(turnOf(put)) > 1)) continue;
        const hits = sample.reduce((k, r) => { const w = putAt(put, r.b.x, r.b.y); return k + (Math.hypot(w.x - r.a.x, w.y - r.a.y) <= tol ? 1 : 0); }, 0);
        if (hits > most) { most = hits; best = put; }
      }
    });
    for (let round = 0; best && round < 3; round++) {
      const inside = pairs.filter((r) => { const w = putAt(best, r.b.x, r.b.y); return Math.hypot(w.x - r.a.x, w.y - r.a.y) <= tol; });
      if (inside.length < 2) return null;
      const put = leastSquares(inside);
      if (!put) return null;
      best = put;
      if (round === 2) return { put: best, pairs: inside };
    }
    return null;
  }

  /**
   * Which nodes and pipes of `neu` are those of `old`. Places are canvas places; the new drawing is laid on the old one first,
   * by its own coordinates or by the junction names both have, whichever agrees better.
   * Returns { ok, share, put, tol, nodes: Map(new id -> old node), links: Map(new id -> old link), report }.
   */
  function matchNetworks(old, neu) {
    const own = (old.nodes || []).filter((n) => !n.isSuggested), fresh = neu.nodes || [];
    const none = { ok: false, share: 0, nodes: new Map(), links: new Map(), report: null };
    if (own.length < 3 || fresh.length < 3) return none;
    const oldById = new Map(old.nodes.map((n) => [n.id, n])), newById = new Map(fresh.map((n) => [n.id, n]));
    const spans = (old.links || []).map((l) => [oldById.get(l.from), oldById.get(l.to)]).filter(([a, b]) => a && b).map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y)).filter((d) => d > 0);
    const usual = median(spans) || 20, tol = usual * 0.25, nearOld = placeIndex(own, usual);

    const singles = singleLabels(own), pairs = [];
    singleLabels(fresh).forEach((n, k) => { if (singles.has(k)) pairs.push({ a: singles.get(k), b: n }); });
    const Geo = need('Geo', '../core/geo.js'), places = [], fa = Geo.drawingFrame(own), fb = Geo.drawingFrame(fresh);
    if (fa && fb) places.push({ c: fb.k / fa.k, s: 0, dx: (fb.x0 - fa.x0) / fa.k, dy: (fa.y0 - fb.y0) / fa.k });
    const byName = findPlacement(pairs, tol);
    if (byName && byName.pairs.length >= 3) places.push(byName.put);
    // Good is a place where a node of the same name lies; without names in common, any node
    const agree = (put) => fresh.reduce((sum, n) => {
      const w = putAt(put, n.x, n.y), hits = nearOld(w.x, w.y, tol);
      return sum + (hits.some((h) => keyOf(h.it.label) === keyOf(n.label)) ? 1 : hits.length ? 0.6 : 0);
    }, 0);
    let put = null, best = 0;
    places.forEach((p) => { const v = agree(p); if (v > best) { best = v; put = p; } });
    if (!put) return none;

    const nodes = new Map(), used = new Set(), moved = [], renamed = [];
    const take = (n, o) => { nodes.set(n.id, o); used.add(o.id); };
    const at = new Map(fresh.map((n) => [n.id, putAt(put, n.x, n.y)]));
    const hitsOf = (n, r) => nearOld(at.get(n.id).x, at.get(n.id).y, r).filter((h) => !used.has(h.it.id));
    fresh.forEach((n) => { const h = hitsOf(n, tol).find((x) => keyOf(x.it.label) === keyOf(n.label)); if (h) take(n, h.it); });
    fresh.filter((n) => !nodes.has(n.id)).map((n) => ({ n, h: hitsOf(n, tol)[0] })).filter((x) => x.h).sort((a, b) => a.h.d - b.h.d).forEach(({ n, h }) => {
      if (used.has(h.it.id)) return;
      take(n, h.it);
      if (keyOf(n.label) !== keyOf(h.it.label)) renamed.push({ node: n, was: h.it });
    });
    fresh.forEach((n) => {
      const o = nodes.has(n.id) ? null : singles.get(keyOf(n.label));
      if (!o || used.has(o.id)) return;
      const d = Math.hypot(o.x - at.get(n.id).x, o.y - at.get(n.id).y);
      if (d <= usual * 3) { take(n, o); moved.push({ node: n, was: o, distM: d * (fa ? fa.k : 1) }); }
    });

    const links = new Map(), usedLinks = new Set(), between = new Map(), ends = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    (old.links || []).forEach((l) => { const k = ends(l.from, l.to); if (between.has(k)) between.get(k).push(l); else between.set(k, [l]); });
    (neu.links || []).forEach((l) => {
      const a = nodes.get(l.from), b = nodes.get(l.to);
      if (!a || !b) return;
      const twins = (between.get(ends(a.id, b.id)) || []).filter((o) => !usedLinks.has(o.id));
      if (!twins.length) return;
      const o = twins.reduce((p, q) => (Math.abs(q.length - l.length) < Math.abs(p.length - l.length) ? q : p));
      usedLinks.add(o.id);
      links.set(l.id, o);
    });

    const handMade = (n) => n.labelSource === undefined && !Number.isFinite(n.worldX);
    const glChanged = [];
    nodes.forEach((o, id) => {
      const n = newById.get(id), was = o.groundGl ?? o.elevation, now = n.groundGl ?? n.elevation;
      if (!ESTIMATED_GL.has(n.glSource) && Math.abs(now - was) > 0.05) glChanged.push({ node: n, was, now });
    });
    const sizeChanged = [], lengthChanged = [], f = sizeOfNew(old, neu, put);
    (neu.links || []).forEach((l) => {
      const o = links.get(l.id);
      if (!o) return;
      if (printedSize(l) && Number(o.diameter) !== Number(l.diameter)) sizeChanged.push({ link: l, was: o.diameter, now: l.diameter });
      if (Math.abs(l.length * f - o.length) > Math.max(1, 0.05 * o.length)) lengthChanged.push({ link: l, was: o.length, now: l.length * f });
    });
    return {
      ok: true, put, turn: turnOf(put), tol, usual, nodes, links, at,
      share: nodes.size / Math.min(own.length, fresh.length),
      report: {
        nodesAdded: fresh.filter((n) => !nodes.has(n.id)),
        nodesGone: own.filter((n) => !used.has(n.id) && !handMade(n)),
        nodesByHand: own.filter((n) => !used.has(n.id) && handMade(n)),
        moved, renamed, glChanged, sizeChanged, lengthChanged,
        linksAdded: (neu.links || []).filter((l) => !links.has(l.id)),
        linksGone: (old.links || []).filter((l) => !usedLinks.has(l.id) && l.labelSource !== undefined)
      }
    };
  }

  // The place in the drawing goes with the place on the canvas, or the plan and the map would not find the node
  const inFrame = (n, f) => { if (f) { n.worldX = Number((f.x0 + f.k * n.x).toFixed(3)); n.worldY = Number((f.y0 - f.k * n.y).toFixed(3)); } else { delete n.worldX; delete n.worldY; } };
  const placed = (pts, put) => (Array.isArray(pts) ? pts.map((v) => { const w = putAt(put, v.x, v.y); return { x: Number(w.x.toFixed(2)), y: Number(w.y.toFixed(2)) }; }) : null);

  /**
   * The project's network brought to the state of the new drawing. Same junctions and pipes keep their id, so that zones and
   * whatever else names them stays right; what the drawing says (place, name, printed level, length) comes from the new one,
   * the rest (tanks, demands, closed valves, and the diameters unless opts.keepDiameters is false) from the project.
   */
  function revise(before, drawing, match, opts) {
    const [old, neu] = evenScales(before, drawing, match.put);
    const keepDia = !opts || opts.keepDiameters !== false, copy = (v) => JSON.parse(JSON.stringify(v));
    const taken = new Set(old.nodes.map((n) => n.id).concat((old.links || []).map((l) => l.id)));
    let next = 1;
    const freshId = (p) => { let id; do { id = `${p}${next++}`; } while (taken.has(id)); taken.add(id); return id; };
    const idOf = new Map(), usualDemand = median(old.nodes.filter((n) => n.type === 'junction').map((n) => Number(n.demand) || 0));
    const frame = need('Geo', '../core/geo.js').drawingFrame(old.nodes);

    const nodes = neu.nodes.map((n) => {
      const o = match.nodes.get(n.id), place = match.at.get(n.id), out = copy(o || n);
      idOf.set(n.id, o ? o.id : freshId('R'));
      out.id = idOf.get(n.id);
      out.x = Number(place.x.toFixed(2));
      out.y = Number(place.y.toFixed(2));
      ['label', 'cadLabel', 'labelSource', 'il', 'depth'].forEach((k) => { if (n[k] !== undefined && n[k] !== null) out[k] = n[k]; });
      inFrame(out, frame);
      if (!o) {
        if (out.type === 'junction') out.demand = usualDemand; // until the population is given out again
        return out;
      }
      if (o.type === 'junction' && n.type !== 'junction' && !n.isAutoSource) return Object.assign(copy(n), { id: out.id, x: out.x, y: out.y });
      if (!ESTIMATED_GL.has(n.glSource)) {
        const now = n.groundGl ?? n.elevation, was = o.groundGl ?? o.elevation;
        out.glSource = n.glSource;
        if (Math.abs(now - was) > 0.005) {
          ['elevation', 'head'].forEach((k) => { if (Number.isFinite(out[k])) out[k] = Number((out[k] + now - was).toFixed(3)); });
          if (Number.isFinite(out.groundGl)) out.groundGl = now;
        }
      }
      if (n.type === 'tank' && Number(n.ohtCapKl) > 0 && !(Number(o.ohtCapKl) > 0)) { ['ohtCapKl', 'diameter', 'initialLevel', 'minLevel', 'maxLevel', 'levelsByCapacity'].forEach((k) => { out[k] = n[k]; }); }
      if (n.isExisting && o.isExisting === undefined) out.isExisting = true;
      return out;
    });

    // Pieces drawn by hand in the app, and tanks the zoning proposed, stay as long as what they hang on is still there
    const kept = new Set(nodes.map((n) => n.id)), gone = new Set(match.report.nodesGone.map((n) => n.id));
    old.nodes.forEach((n) => { if (!kept.has(n.id) && !gone.has(n.id)) nodes.push(copy(n)); });
    const present = new Set(nodes.map((n) => n.id));

    const oldAt = new Map(old.nodes.map((n) => [n.id, n])), middles = [];
    (old.links || []).forEach((l) => {
      const a = oldAt.get(l.from), b = oldAt.get(l.to);
      if (!a || !b) return;
      const pts = [a].concat(l.vertices || [], [b]);
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y), n = Math.max(1, Math.ceil(d / (match.usual * 0.5)));
        for (let k = 0; k <= n; k++) middles.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k / n, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k / n, l });
      }
    });
    const nearPipe = placeIndex(middles, match.usual);
    const links = neu.links.map((l) => {
      const o = match.links.get(l.id), out = copy(o || l);
      out.from = idOf.get(l.from);
      out.to = idOf.get(l.to);
      out.vertices = placed(l.vertices, match.put);
      if (o) {
        ['label', 'cadLabel', 'labelSource', 'length', 'geomLength', 'textLength', 'layer'].forEach((k) => { if (l[k] !== undefined) out[k] = l[k]; });
        if (!keepDia && printedSize(l)) ['diameter', 'material', 'roughness'].forEach((k) => { if (l[k]) out[k] = l[k]; });
        return out;
      }
      out.id = freshId('RP');
      if (keepDia) { // a pipe cut in two by a new junction keeps its size
        const a = match.at.get(l.from), b = match.at.get(l.to), mid = l.vertices && l.vertices.length ? out.vertices[Math.floor(out.vertices.length / 2)] : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const h = nearPipe(mid.x, mid.y, match.usual * 0.3)[0];
        if (h && [a, b].every((p) => nearPipe(p.x, p.y, match.usual * 0.3).some((x) => x.it.l === h.it.l))) ['diameter', 'material', 'roughness'].forEach((k) => { if (h.it.l[k] !== undefined) out[k] = h.it.l[k]; });
      }
      return out;
    });
    const have = new Set(links.map((l) => l.id));
    (old.links || []).forEach((l) => {
      const mine = l.labelSource === undefined || !kept.has(l.from) || !kept.has(l.to); // drawn by hand, or hanging on such a node
      if (!have.has(l.id) && mine && present.has(l.from) && present.has(l.to)) links.push(copy(l));
    });
    const hung = new Set(links.flatMap((l) => [l.from, l.to]));
    return Object.assign(copy(old), { nodes: nodes.filter((n) => !n.isSuggested || hung.has(n.id)), links });
  }

  // --- Sheets of one network -----------------------------------------------------------------------------------------

  /** The chance of k or more hits where lambda are usual (Poisson). */
  function chanceOf(k, lambda) {
    let term = Math.exp(-lambda), below = 0;
    for (let i = 0; i < k; i++) { below += term; term *= lambda / (i + 1); }
    return Math.max(0, 1 - below);
  }

  /**
   * Is `neu` the next sheet of the network `old`? The junctions both sheets show (at the match line) tell where it belongs:
   * same name, same printed level, and all of them in one place at the scale of the two sheets. Names stand on many sheets
   * by chance (every zone has a J-1), so as few as agree by chance do not count. Sheets drawn in the coordinates of one
   * survey need no common junction. Returns { ok, put, turn, at, joints: [{ node, was }], surveyed } or { ok: false }.
   */
  function matchSheet(old, neu) {
    const own = (old.nodes || []).filter((n) => !n.isSuggested), fresh = neu.nodes || [], none = { ok: false };
    if (own.length < 3 || fresh.length < 3) return none;
    const Geo = need('Geo', '../core/geo.js'), fa = Geo.drawingFrame(own), fb = Geo.drawingFrame(fresh), byId = new Map(old.nodes.map((n) => [n.id, n]));
    const spans = (old.links || []).map((l) => [byId.get(l.from), byId.get(l.to)]).filter(([a, b]) => a && b).map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y)).filter((d) => d > 0);
    const usual = median(spans) || 20, box = (list) => { const x = list.map((n) => n.x), y = list.map((n) => n.y); return { x0: x.reduce((a, b) => Math.min(a, b)), x1: x.reduce((a, b) => Math.max(a, b)), y0: y.reduce((a, b) => Math.min(a, b)), y1: y.reduce((a, b) => Math.max(a, b)) }; };
    const A = box(own), size = Math.max(A.x1 - A.x0, A.y1 - A.y0, 1), nearOld = placeIndex(own, usual), scale = fa && fb && !noScale(old) && !noScale(neu) ? fb.k / fa.k : null;
    const tol = Math.min(usual * 0.1, fa ? Math.max(2 / fa.k, usual * 0.02) : usual * 0.1);
    const close = (put, r) => fresh.map((n) => { const w = putAt(put, n.x, n.y); return { n, h: nearOld(w.x, w.y, r)[0] }; }).filter((x) => x.h);
    const result = (put, joints, surveyed) => {
      // Two sheets lie beside each other and meet at a line; one upon the other is another drawing of the same place
      const fewer = Math.min(own.length, fresh.length);
      if (joints.length > 0.6 * fewer || close(put, usual * 0.5).length - joints.length > 0.3 * fewer) return none;
      // Once the place is known, a junction without a level or a name of its own is the one that lies there
      const met = new Set(joints.flatMap((j) => [j.node, j.was])), nameless = (n) => n.labelSource === 'auto' || !keyOf(n.label);
      close(put, tol).forEach(({ n, h }) => {
        if (met.has(n) || met.has(h.it) || !(keyOf(n.label) === keyOf(h.it.label) || nameless(n) || nameless(h.it))) return;
        met.add(n); met.add(h.it);
        joints.push({ node: n, was: h.it });
      });
      return { ok: true, put, turn: turnOf(put), surveyed, joints, at: new Map(fresh.map((n) => [n.id, putAt(put, n.x, n.y)])), usual };
    };

    const surveyed = [old, neu].every((n) => n.georef && n.georef.enabled && n.georef.locked && n.georef.mode === 'utm') && old.georef.zone === neu.georef.zone && old.georef.hemi === neu.georef.hemi;
    if (surveyed && scale) {
      const put = { c: scale, s: 0, dx: (fb.x0 - fa.x0) / fa.k, dy: (fa.y0 - fb.y0) / fa.k }, B = box(fresh.map((n) => putAt(put, n.x, n.y)));
      const apart = Math.max(A.x0 - B.x1, B.x0 - A.x1, A.y0 - B.y1, B.y0 - A.y1, 0);
      if (apart > Math.max(size, B.x1 - B.x0, B.y1 - B.y0)) return none; // another town
      return result(put, close(put, 1 / fa.k).map((x) => ({ node: x.n, was: x.h.it })), true);
    }

    const level = (n) => (ESTIMATED_GL.has(n.glSource) ? null : n.groundGl ?? n.elevation), named = new Map();
    own.forEach((n) => { const k = keyOf(n.label); if (k && n.labelSource !== 'auto') named.set(k, (named.get(k) || []).concat(n)); });
    const pairs = [];
    fresh.forEach((n) => {
      if (n.labelSource === 'auto') return;
      const g = level(n);
      (named.get(keyOf(n.label)) || []).slice(0, 6).forEach((o) => { const h = level(o); if (g === null || h === null || Math.abs(g - h) <= 0.051) pairs.push({ a: o, b: n }); });
    });
    if (pairs.length < 2) return none;
    const area = Math.max((A.x1 - A.x0) * (A.y1 - A.y0), usual * usual), lambda = pairs.length * Math.PI * tol * tol / area, tries = pairs.length * (pairs.length - 1) / 2;
    // The chance that some two wrong pairs suggest a placement the others then happen to follow
    const luck = (k, upright) => tries * (scale ? 0.06 : 1) * (upright ? 2 / 360 : 1) * chanceOf(k - 2, lambda);
    // Streets in a regular grid fit each other in many ways. Of the names that stand once on each sheet, a good part has to
    // mean the same junction, unless the agreement is beyond all chance
    const once = singleLabels(own), both = Array.from(singleLabels(fresh)).filter(([k]) => once.has(k)).map(([k, n]) => [once.get(k), n]);
    const agreeing = (put) => both.filter(([o, n]) => { const w = putAt(put, n.x, n.y); return Math.hypot(w.x - o.x, w.y - o.y) <= tol; }).length;
    let best = null;
    [true, false].forEach((upright) => {
      const f = best ? null : findPlacement(pairs, tol, { scale, upright });
      if (!f) return;
      const chance = luck(f.pairs.length, upright);
      if (chance < 1e-9 || (chance < 0.01 && agreeing(f.put) >= 0.4 * both.length)) best = f;
    });
    return best ? result(best.put, best.pairs.map((p) => ({ node: p.b, was: p.a })), false) : none;
  }

  /** Both sheets as one network: junctions on both become one, pipes drawn on both are taken once, the rest is added. */
  function joinSheet(before, sheet, match) {
    const [old, neu] = evenScales(before, sheet, match.put);
    const copy = (v) => JSON.parse(JSON.stringify(v)), out = copy(old), frame = need('Geo', '../core/geo.js').drawingFrame(old.nodes);
    const taken = new Set(old.nodes.map((n) => n.id).concat((old.links || []).map((l) => l.id)));
    let next = 1;
    const freshId = (p) => { let id; do { id = `${p}${next++}`; } while (taken.has(id)); taken.add(id); return id; };
    const demand = median(old.nodes.filter((n) => n.type === 'junction').map((n) => Number(n.demand) || 0));
    const idOf = new Map(match.joints.map((j) => [j.node.id, j.was.id])), byId = new Map(out.nodes.map((n) => [n.id, n]));
    const fed = out.nodes.some((n) => n.type !== 'junction' && !n.isAutoSource), feeds = neu.nodes.some((n) => n.type !== 'junction' && !n.isAutoSource);
    const plain = (n) => { n.type = 'junction'; n.demand = demand; ['head', 'isAutoSource'].forEach((k) => delete n[k]); return n; };
    // A source the import only assumed gives way to a real one, and one of two is enough
    if (feeds) out.nodes.filter((n) => n.isAutoSource).forEach(plain);
    const assumed = out.nodes.some((n) => n.isAutoSource);
    neu.nodes.forEach((n) => {
      const twin = byId.get(idOf.get(n.id));
      if (twin) {
        if (twin.type === 'junction' && n.type !== 'junction' && !n.isAutoSource) Object.assign(twin, copy(n), { id: twin.id, x: twin.x, y: twin.y, worldX: twin.worldX, worldY: twin.worldY });
        return;
      }
      const m = copy(n), at = match.at.get(n.id);
      m.id = freshId('S');
      idOf.set(n.id, m.id);
      Object.assign(m, { x: Number(at.x.toFixed(2)), y: Number(at.y.toFixed(2)) });
      inFrame(m, frame);
      if (m.isAutoSource && (fed || assumed || feeds)) plain(m);
      else if (m.type === 'junction') m.demand = demand;
      out.nodes.push(m);
    });
    const ends = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`), there = new Map();
    (out.links || []).forEach((l) => there.set(ends(l.from, l.to), (there.get(ends(l.from, l.to)) || []).concat(l)));
    let twice = 0;
    neu.links.forEach((l) => {
      const from = idOf.get(l.from), to = idOf.get(l.to);
      if (from === to) return;
      if ((there.get(ends(from, to)) || []).some((o) => Math.abs(o.length - l.length) <= Math.max(2, 0.1 * o.length))) { twice++; return; }
      out.links.push(Object.assign(copy(l), { id: freshId('SP'), from, to, vertices: placed(l.vertices, match.put) }));
    });
    return { network: out, added: out.nodes.length - old.nodes.length, pipes: out.links.length - (old.links || []).length, twice };
  }

  // --- Pipe tables ---------------------------------------------------------------------------------------------------

  const COLUMNS = [ // first match wins, so the more particular names stand first
    ['from', /^(from|start|begin|u\/?s|upstream|node\s*(1|a)\b|से|स्टार्ट|प्रारंभ)/i],
    ['to', /^(to\b|stop|end|d\/?s|downstream|node\s*(2|b)\b|तक|अंत|एंड)/i],
    ['length', /(length|^len\b|^l\s*(\(|$)|लंबाई|लम्बाई)/i],
    ['diameter', /(dia\b|diam|^d\s*(\(|$)|^od\b|^dn\b|size|व्यास)/i],
    ['roughness', /(rough|^c\s*(\(|$|value)|hazen|h-?w)/i],
    ['material', /(material|^mat\b|pipe\s*type|सामग्री|मटेरियल)/i],
    ['label', /^(pipe|link|label|line|id\b|पाइप|लिंक)/i]
  ];

  // Units as people write them in a heading or beside a number, in metres
  const UNITS = [[0.001, /^(?:mms?|millimet(?:re|er)s?|मिमी|मिलीमीटर)$/i], [0.01, /^(?:cms?|centimet(?:re|er)s?|सेमी|सेंटीमीटर)$/i], [1000, /^(?:kms?|kilomet(?:re|er)s?|किमी|किलोमीटर)$/i],
    [1, /^(?:m|mts?|mtrs?|met(?:re|er)s?|rmt?|मी|मीटर)$/i], [0.0254, /^(?:in|inch(?:es)?|"|\u2033|''|इंच)$/i], [0.3048, /^(?:ft|feet|foot|'|\u2032|फुट|फ़ुट|फीट)$/i]];
  const unitOf = (word) => { const u = UNITS.find(([, re]) => re.test(word)); return u ? u[0] : null; };
  const undot = (t) => t.replace(/\b([a-z])\.\s?([a-z])\b\.?/gi, '$1$2').replace(/(मि|से|कि)\.\s?मी/g, '$1मी'); // M.M., मि.मी.

  /** The unit a heading states, in metres, or null. "in" before another unit is only a word: "Dia in mm". */
  function headingUnit(text) {
    const words = undot(text).split(/[^\p{L}\p{M}"'\u2032\u2033]+/u).filter(Boolean).slice(1), sure = words.filter((w) => !/^in$/i.test(w) && unitOf(w) !== null);
    if (sure.length) return unitOf(sure[0]);
    return /^in$/i.test(words[words.length - 1] || '') || /\(\s*in\.?\s*\)/i.test(text) ? 0.0254 : null;
  }

  /** Which column holds what: { from: 2, … } for a row of headings; at least an end pair or a name, and a value, are needed. */
  function readHeader(row) {
    const cols = {}, unit = {};
    row.forEach((cell, i) => {
      const text = String(cell || '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim(); // dia_mm, DiaMM
      if (!text || text.length > 60) return;
      const hit = COLUMNS.find(([k, re]) => cols[k] === undefined && re.test(text));
      if (!hit) return;
      cols[hit[0]] = i;
      unit[hit[0]] = headingUnit(text);
    });
    const named = cols.label !== undefined || (cols.from !== undefined && cols.to !== undefined);
    const says = ['length', 'diameter', 'material'].some((k) => cols[k] !== undefined);
    return named && says ? { cols, unit } : null;
  }

  const EMPTY = /^(?:[-\u2013\u2014.\s]*|n\.?\/?a\.?|nil|none)$/i; // how a table writes that it has no value
  // Words that may stand before a size, and what may follow a number after a space; anything else and the cell is no plain number.
  // A dash belongs to the word in "DN-250", "Dia- 250", "Dia - 250" and "Dia:- 250"; right before the number it is a sign: "Dia = -250", "DN -250"
  const BEFORE = /^(?:(?:dn|nb|od|id|dia\.?|diameter|hdpe|pe|di|ci|gi|ms|u?pvc|rcc|dwc|approx\.?|say|about|लगभग|व्यास)(?![\p{L}\p{M}])(?:-(?=[\s\d\p{L}])|\s+-(?=\s)|\s*:-(?=\s)|\s*[:=]+)?\s*|[\u00d8\u00f8\u2300\u2205\u03c6\u03a6~]\s*)+/iu;
  const RANGE_WORD = /^(?:to|or|and|upto|से|या|और)(?![\p{L}\p{M}])/iu;
  /** The number of a cell with the unit written beside it, in metres: { n, unit }; null when the cell is empty or holds no plain number ("16O", "100-200", "12,5"). */
  function number(v) {
    let t = String(v == null ? '' : v).replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/(?<![\d.]e)\s*\u2212\s*/gi, ' -').replace(/[\u2010-\u2015\u2212\uff0d]/g, '-').trim(); // U+2212 is a minus, never a dash
    if (t === '') return null;
    if (Number.isFinite(Number(t))) return { n: Number(t), unit: null };
    t = undot(t).replace(BEFORE, '');
    const m = /^(-?(?:\d{1,3}(?:,\d{2,3})*,\d{3}(?!\d)|\d+)(?:\.\d+)?(?:e[+-]?\d+)?|-?\.\d+)(.*)$/i.exec(t.slice(0, 80));
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, '')), word = /^\s*([\p{L}\p{M}]+|"|''|['\u2032\u2033])/u.exec(m[2]), unit = word ? unitOf(word[1]) : null;
    const tail = unit === null ? m[2] : m[2].slice(word[0].length), rest = tail.trim();
    const times = /^[x\u00d7*]\s*(\d+(?:\.\d+)?)/i.exec(rest); // 160 x 6.2 is a size with its wall, 2 x 160 are two pipes
    if (rest && !/^[.*#;,)\]]+$/.test(rest) && !(/^[\s(]/.test(tail) && /^[\p{L}(*\u00d7]/u.test(rest) && !RANGE_WORD.test(rest))) return null;
    return Number.isFinite(n) && !(times && Number(times[1]) > n) ? { n, unit } : null;
  }

  /**
   * Pipes of a sheet given as rows of cells: { rows: [{ label, from, to, length, diameter, material, roughness, line }], has, bad } or
   * null. bad: values that cannot be, [{ line, label, what, given }]; the row has none in their place.
   */
  function pipesOfSheet(sheet) {
    let head = null, start = 0;
    for (let i = 0; i < Math.min(sheet.length, 40) && !head; i++) { head = readHeader(sheet[i]); start = i + 1; }
    if (!head) return null;
    const { cols, unit } = head, cell = (r, k) => (cols[k] === undefined ? '' : String(r[cols[k]] == null ? '' : r[cols[k]]).trim());
    const rows = [], said = [], bare = []; // bare: diameters without a unit, neither in the heading nor beside them
    for (let i = start; i < sheet.length && rows.length < 200000; i++) {
      const r = sheet[i], label = cell(r, 'label'), from = cell(r, 'from'), to = cell(r, 'to');
      const len = number(cell(r, 'length')), dia = number(cell(r, 'diameter')), length = len && len.n * (len.unit || unit.length || 1), inM = dia && (dia.unit || unit.diameter);
      const diameter = dia && (inM ? Number((dia.n * inM * 1000).toFixed(2)) : dia.n), c = number(cell(r, 'roughness'));
      const given = { length: cell(r, 'length'), diameter: cell(r, 'diameter') }, text = [length === null && given.length, diameter === null && given.diameter].some((c) => c && !EMPTY.test(c));
      if ((!label && !(from && to)) || (length === null && diameter === null && !cell(r, 'material') && !text) || (text && readHeader(r))) continue;
      if (/^(total|sum|कुल|योग)/i.test(label || from)) continue;
      said.push(given);
      rows.push({ label, from, to, length: length === null ? null : Number(length.toFixed(3)), diameter, material: cell(r, 'material'), roughness: c && c.n, line: i + 1 });
      if (diameter !== null && !inM) bare.push(rows[rows.length - 1]);
    }
    // No unit given and all of them small: metres
    const sizes = bare.map((r) => r.diameter).filter((d) => d > 0);
    if (sizes.length && Math.max(...sizes.slice(0, 5000)) < 3) bare.forEach((r) => { if (r.diameter) r.diameter = Number((r.diameter * 1000).toFixed(1)); });
    return rows.length ? { rows, has: Object.keys(cols), bad: sift(rows, said) } : null;
  }

  /** Take the values that cannot be out of the rows of a table and return them. said: the cells as they stand in the file. */
  function sift(rows, said) {
    const { length, diameter } = need('ImportCheck', './import_check.js').RANGE, bad = [];
    rows.forEach((r, i) => [['length', Number.MIN_VALUE, length.max], ['diameter', diameter.min, diameter.max]].forEach(([k, min, max]) => {
      const given = said ? said[i][k] : String(r[k] == null ? '' : r[k]);
      if (r[k] === null ? EMPTY.test(given) : r[k] >= min && r[k] <= max) return;
      bad.push({ line: r.line, label: r.label || `${r.from} – ${r.to}`, what: k, given });
      r[k] = null;
    }));
    return bad;
  }

  function unXml(s) {
    return s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
      const named = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()];
      if (named) return named;
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
  }

  /** The elements <name …>…</name> of an XML text in turn: each(attributes, inside). Goes through the text once. */
  function eachElement(xml, name, each) {
    const open = `<${name}`, close = `</${name}>`;
    let at = 0;
    while ((at = xml.indexOf(open, at)) >= 0) {
      const after = xml.charCodeAt(at + open.length), end = xml.indexOf('>', at);
      if (end < 0) return;
      if (after !== 62 && after !== 32 && after !== 47 && after !== 10 && after !== 13 && after !== 9) { at += open.length; continue; }
      if (xml[end - 1] === '/') { each(xml.slice(at + open.length, end - 1), ''); at = end + 1; continue; }
      const stop = xml.indexOf(close, end);
      if (stop < 0) return;
      each(xml.slice(at + open.length, end), xml.slice(end + 1, stop));
      at = stop + close.length;
    }
  }

  const textOf = (xml) => { let s = ''; eachElement(xml, 't', (_, t) => { s += unXml(t); }); return s; };

  /** Sheets of an .xlsx file as rows of texts. */
  async function readXlsx(bytes) {
    const X = need('Xlsx', './xlsx_builder.js'), files = await X.readZipEntriesAsync(bytes);
    const say = (name) => (files.has(name) ? new TextDecoder('utf-8').decode(files.get(name)) : ''), shared = [];
    eachElement(say('xl/sharedStrings.xml'), 'si', (_, inside) => shared.push(textOf(inside)));
    return Array.from(files.keys()).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort().map((name) => {
      const rows = [];
      eachElement(say(name), 'row', (attr, inside) => {
        const nr = /\br="(\d+)"/.exec(attr), row = [];
        eachElement(inside, 'c', (a, c) => {
          const ref = /\br="([A-Z]{1,3})\d+"/.exec(a), kind = /\bt="(\w+)"/.exec(a);
          const col = ref ? ref[1].split('').reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
          let v = '';
          eachElement(c, 'v', (_, t) => { v = unXml(t); });
          if (kind && kind[1] === 's') v = shared[Number(v)] || '';
          else if (kind && kind[1] === 'inlineStr') v = textOf(c);
          if (col < 200) row[col] = v;
        });
        const at = nr ? Number(nr[1]) - 1 : rows.length;
        if (at < 300000) rows[at] = Array.from(row, (v) => v || '');
      });
      return Array.from(rows, (r) => r || []);
    });
  }

  /** The sheets of an .xls, .xlsx or text table as rows of texts. Throws, with 'password' as message where a password is needed. */
  async function readSheets(bytes) {
    if (bytes.length > 3 && bytes[0] === 0xd0 && bytes[1] === 0xcf) return need('Xls', './xls_reader.js').readXls(bytes);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe, text = new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(bytes).replace(/^\ufeff/, '');
    const first = text.slice(0, 4000), sep = ['\t', ';', ','].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
    return [splitTable(text, sep)];
  }

  /** The pipes of a file: { ok, rows, has, bad } or { ok: false, error: 'xls' | 'password' | 'header' }. */
  async function readPipeTable(name, bytes) {
    if (/\.inp$/i.test(name)) {
      const res = need('Epanet', './epanet_io.js').parseEPANET(new TextDecoder('utf-8').decode(bytes), name);
      if (!res.ok) return { ok: false, error: 'header' };
      const label = new Map(res.network.nodes.map((n) => [n.id, n.label || n.id]));
      const got = {
        ok: true, has: ['label', 'from', 'to', 'length', 'diameter', 'roughness'],
        rows: res.network.links.filter((l) => !l.type || l.type === 'pipe').map((l, i) => ({ label: l.label || l.id, from: label.get(l.from), to: label.get(l.to), length: l.length, diameter: l.diameter, material: '', roughness: l.roughness, line: i + 1 }))
      };
      return Object.assign(got, { bad: sift(got.rows) });
    }
    let sheets;
    try { sheets = await readSheets(bytes); } catch (e) { return { ok: false, error: e.message === 'password' ? 'password' : 'xls' }; }
    const found = sheets.map(pipesOfSheet).filter(Boolean).sort((a, b) => b.rows.length - a.rows.length)[0];
    return found ? Object.assign({ ok: true }, found) : { ok: false, error: 'header' };
  }

  function splitTable(text, sep) {
    const rows = [];
    let row = [], cur = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
      } else if (ch === '"' && cur === '') quoted = true;
      else if (ch === sep) { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  /**
   * The rows of a table against the pipes of the network. Names can stand several times in a drawing (once in every zone), so a
   * pipe is found by its name and both ends, then by its ends, then by its name alone where that stands only once.
   * Returns { pairs: [{ row, link, diff: { length, diameter, material, ends } }], onlyInTable, onlyInNetwork }.
   */
  function compareTable(network, rows) {
    const label = new Map(network.nodes.map((n) => [n.id, keyOf(n.label || n.id)]));
    const pipes = network.links.filter((l) => !l.type || l.type === 'pipe'), free = new Set(pipes);
    const ends = (a, b) => (a && b ? (a < b ? `${a}|${b}` : `${b}|${a}`) : ''), linkEnds = (l) => ends(label.get(l.from), label.get(l.to)), rowEnds = (r) => ends(keyOf(r.from), keyOf(r.to));
    const group = (list, key) => { const m = new Map(); list.forEach((x) => { const k = key(x); if (k) { if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); } }); return m; };
    const found = new Map(), take = (r, l) => { found.set(r, l); free.delete(l); };
    const pass = (kr, kl, single) => {
      const left = rows.filter((r) => !found.has(r)), inNet = group(Array.from(free), kl), inRows = single ? group(left, kr) : null;
      left.forEach((r) => {
        const k = kr(r), all = (k && inNet.get(k)) || [], open = all.filter((l) => free.has(l));
        if (!open.length || (single && (all.length !== 1 || inRows.get(k).length !== 1))) return;
        take(r, open.reduce((a, b) => (r.length !== null && Math.abs(b.length - r.length) < Math.abs(a.length - r.length) ? b : a)));
      });
    };
    pass((r) => (rowEnds(r) && r.label ? `${keyOf(r.label)}|${rowEnds(r)}` : ''), (l) => (linkEnds(l) ? `${keyOf(l.label || l.id)}|${linkEnds(l)}` : ''));
    pass(rowEnds, linkEnds);
    pass((r) => keyOf(r.label), (l) => keyOf(l.label || l.id), true);

    // "HDPE" in the table and "HDPE PN6" in the network are no contradiction
    const sameMaterial = (a, b) => { const x = keyOf(a).replace(/PIPES?$/, ''), y = keyOf(b); return !x || x.startsWith(y) || y.startsWith(x); };
    const pairs = [];
    found.forEach((link, row) => {
      const diff = {};
      if (row.length !== null && Math.abs(row.length - link.length) > Math.max(1, 0.05 * Math.max(row.length, link.length))) diff.length = true;
      if (row.diameter > 0 && Math.abs(row.diameter - Number(link.diameter)) > 1) diff.diameter = true;
      if (row.material && !(link.material && sameMaterial(row.material, link.material))) diff.material = true;
      if (rowEnds(row) && rowEnds(row) !== linkEnds(link)) diff.ends = true;
      pairs.push({ row, link, diff });
    });
    return { pairs, onlyInTable: rows.filter((r) => !found.has(r)), onlyInNetwork: Array.from(free) };
  }

  /** Lengths, diameters and materials of the table written into the pipes where they differ. Returns the number of pipes changed. */
  function applyTable(result, what) {
    let changed = 0;
    result.pairs.forEach(({ row, link, diff }) => {
      const before = `${link.length}|${link.diameter}|${link.material}`;
      if (what.length && diff.length && row.length > 0) link.length = Number(row.length.toFixed(2));
      if (what.diameter && diff.diameter) link.diameter = row.diameter;
      if (what.material && diff.material) link.material = row.material;
      if (before !== `${link.length}|${link.diameter}|${link.material}`) changed++;
    });
    return changed;
  }

  return { findPlacement, leastSquares, matchNetworks, revise, matchSheet, joinSheet, readPipeTable, pipesOfSheet, readXlsx, readSheets, compareTable, applyTable };
});
